class ProjectsController < ApplicationController
  allow_unauthenticated_access only: %i[ share preview source content_file project_file content_thumbnail generated_file ]
  require_unauthenticated_access only: %i[ tryit ]
  load_and_authorize_resource except: %i[ index owned shared new tryit preview pandoc github_archive feedback import_share create_from_template create_from_import legacy_content_file ]
  skip_authorize_resource only: %i[ share content_file project_file content_thumbnail generated_file ]
  after_action :allow_iframe, only: :share
  # Rails refuses to answer a plain GET with JavaScript, so that a script tag on
  # another site cannot read a signed-in user's data. A project file is public
  # and is the same for everyone, and being loaded by a script tag is its job.
  skip_after_action :verify_same_origin_request, only: %i[ content_file project_file ]
  rate_limit to: 25, within: 10.minutes, only: :preview,
             with: -> { render plain: "Preview limit reached. Please wait a few minutes and try again, or create an account to continue writing and save your work!", status: :too_many_requests },
             if: -> { !authenticated? }
  # Applies to everyone, unlike #preview above: the import wizard is behind a
  # login, so there is no anonymous tier to single out, and every conversion can
  # occupy a build-server worker for up to its 25s budget.
  rate_limit to: 20, within: 10.minutes, only: :pandoc,
             with: -> { render plain: "Too many conversions in a short time. Please wait a few minutes and try again.", status: :too_many_requests }
  # One share follows each pandoc conversion at most, so the same allowance --
  # counted apart, or every share would spend one of the author's conversions.
  rate_limit to: 20, within: 10.minutes, only: :import_share, name: "import_share",
             with: -> { head :too_many_requests }
  # Each GitHub download is up to 50 MB through this server, so it is metered
  # like a pandoc conversion. JSON, because the wizard shows a proxy's `error`
  # and words any other failure as a bare status.
  rate_limit to: 20, within: 10.minutes, only: :github_archive, name: "github_archive",
             with: -> { render json: { error: "Too many GitHub downloads in a short time. Please wait a few minutes and try again." }, status: :too_many_requests }

  # Conversions the lite build server accepts on #preview. Its own vocabulary,
  # which is the PreTeXt CLI's -- the editor speaks pretext-html's ("slides")
  # and translates in `onPreviewRebuild`.
  PREVIEW_TARGETS = %w[ html revealjs ].freeze

  # Largest upload #pandoc will relay. The build server sets no cap of its own,
  # and its 25s conversion budget is the real ceiling anyway -- a file big
  # enough to matter times out rather than converting -- so this exists to spend
  # neither our bandwidth nor a worker slot on one that was never going to
  # finish. 413 is the status the wizard words as "too large for the service".
  PANDOC_MAX_UPLOAD_BYTES = 10.megabytes

  # Sits above the build server's own 25s conversion limit so that, in the
  # ordinary slow case, its explanatory 504 wins the race and reaches the author
  # instead of our generic one -- and below the wizard's 30s client timeout, so
  # whichever of the two fires still arrives as a real message rather than a
  # bare abort. See DEFAULT_REMOTE_PANDOC_TIMEOUT_MS in @pretextbook/import.
  PANDOC_READ_TIMEOUT = 28

  # What #import_share attaches to its email. Postmark refuses a message over
  # 10MB all told, base64 included, so the two together stay well under it; a
  # file or result past its cap is named in the email instead of attached.
  IMPORT_SHARE_MAX_FILE_BYTES = 4.megabytes
  IMPORT_SHARE_MAX_PRETEXT_BYTES = 2.megabytes

  # GET /projects
  def index
    @query = params[:q].to_s.strip

    if @query.present?
      query = "%#{ActiveRecord::Base.sanitize_sql_like(@query.downcase)}%"
      # A combined search spans both buckets, so unlike the preview below it can't
      # tell from context alone which rows are shared -- :user is eager loaded so
      # _card's per-row access check doesn't add a query per row.
      @results = Project.accessible_to(current_user)
        .includes(:user, targets: [ :current_build, :latest_build ])
        .where("LOWER(title) LIKE :query", query: query)
        .page(params[:page]).per(20)
    else
      # Each row renders a chip per target, and every chip's state reads both build
      # pointers. Without eager loading that is two queries per target per project; with
      # it, and because Target#state touches nothing else, the page is a fixed handful.
      #
      # limit(6), not 5: fetching one extra lets the view tell "more than 5 exist" from
      # the same result set, without a second COUNT query just to decide whether to show
      # the "Show more" link.
      @projects = Project.where(user: current_user).includes(targets: [ :current_build, :latest_build ]).limit(6)
      # Shared projects render the identical row, so they need the identical eager load.
      @shared_projects = current_user.shared_projects.includes(targets: [ :current_build, :latest_build ]).limit(6)
      # The row of collections above the projects: the four most recently touched.
      @collections = current_user.collections.with_projects_count.order(updated_at: :desc).limit(4)
    end
  end

  # GET /projects/owned
  def owned
    @projects = Project.where(user: current_user).includes(targets: [ :current_build, :latest_build ]).page(params[:page]).per(20)
  end

  # GET /projects/shared
  def shared
    @projects = current_user.shared_projects.includes(targets: [ :current_build, :latest_build ]).page(params[:page]).per(20)
  end

  # GET /projects/1 or /projects/1.json
  # Preloaded rather than left to render on @project.targets: index/owned/shared
  # already eager-load current_build/latest_build for the same reason, and the
  # dashboard's bulk-build button (bulk_build_label) needs every row's state anyway to
  # decide whether to show itself. TargetsController#show preloads the same way before
  # rendering this same template from behind the drawer.
  def show
    @targets = @project.targets.includes(:current_build, :latest_build).to_a
  end

  # GET /projects/new
  def new
    @project = Project.new(user: current_user)
    @project.divisions.build(is_root: true, ref: "document")
    # Templates offered in the "Start project from template" modal. Read-only:
    # picking one duplicates it into the current user's account.
    @templates = Project.templates
  end

  # GET /projects/1/edit
  def edit
  end

  # POST /projects
  def create
    @project.user = current_user
    @project.title = "New Project" if @project.title.blank?
    @project.set_default_docinfo
    respond_to do |format|
      if @project.save
        format.html { redirect_to edit_project_path(@project) }
      else
        # The chooser page needs its template list even on a validation re-render,
        # since the `new` action body doesn't run on this path.
        @templates = Project.templates
        format.html { render :new, status: :unprocessable_entity }
      end
    end
  end

  # POST /projects/from_template/:template_id
  # Duplicate a team-curated template into the current user's account.
  def create_from_template
    # Only projects actually flagged as templates are copyable here, regardless
    # of which account owns them.
    template = Project.templates.find(params[:template_id])
    project = template.instantiate_from_template_for(current_user)
    if project.save
      redirect_to edit_project_path(project)
    else
      alert = project.errors.full_messages.to_sentence.presence || "Could not create a project from that template."
      redirect_to new_project_path, alert: alert
    end
  end

  # POST /projects/import
  # Create a project from an @pretextbook/import result (posted as multipart so
  # asset bytes come through as real uploads). Returns the editor URL as JSON;
  # the import wizard redirects the browser there.
  #
  # The wizard is told how many assets the account has room for (see
  # projects/new) and leaves out the files past that itself, still placing them
  # in the source, so an author can upload them later. The limit is enforced
  # again here, since that page may be stale: whatever does not fit is dropped
  # rather than failing the whole import on Content's quota validation, and
  # `skipped_assets` tells the wizard how many that was, so it can say.
  def create_from_import
    attrs = import_params
    skipped = trim_import_assets!(attrs)
    @project = Project.new(attrs)
    @project.user = current_user
    @project.title = "Imported Project" if @project.title.blank?
    @project.set_default_docinfo if @project.docinfo.blank?
    if @project.save
      render json: { project_url: edit_project_path(@project), skipped_assets: skipped }, status: :created
    else
      render json: { errors: @project.errors.full_messages }, status: :unprocessable_entity
    end
  end

  # PATCH/PUT /projects/1 or /projects/1.json
  def update
    # Visibility stays with the owner even though the rest of :update is shared with
    # collaborators (see Ability) -- dropped here rather than in project_params, which
    # load_and_authorize_resource also uses to build a brand-new project on :create,
    # before @project.user is ever assigned.
    params[:project]&.delete(:visibility) if cannot?(:update_visibility, @project)

    # A division's element is built from its record's fields (collab schema
    # version 3), so a tab loaded before that -- which still writes the element
    # into each division's source -- would have every division assembled
    # wrapped twice. Its division writes are refused, and it is told to reload.
    if params.dig(:project, :divisions_attributes).present? && !ProjectDoc.compatible?(params[:schema_version])
      return render json: { error: "This editor is out of date. Reload the page to keep editing.",
                            schema_version: ProjectDoc::SCHEMA_VERSION },
                    status: :conflict
    end

    respond_to do |format|
      if @project.update(project_params)
        format.json { render :show, status: :ok, location: @project }
        format.html { redirect_to @project, notice: "Saved." }
      else
        format.json { render json: @project.errors, status: :unprocessable_entity }
        format.html { redirect_to @project, alert: @project.errors.full_messages.to_sentence }
      end
    end
  rescue ActiveRecord::RecordNotUnique
    # A nested division/asset named a record id that already exists on some
    # *other* project. Project#tolerate_client_minted_ids treats an id this
    # project has never seen as an insert -- which is what lets the editor mint
    # its own uuids -- so an id belonging elsewhere reaches the database as a
    # primary-key conflict. It cannot read or touch that other row, but it can
    # raise here, so answer it as the bad request it is rather than a 500.
    Rails.logger.warn("[projects#update] project #{@project.id}: a nested record id belongs to another project")
    render json: { error: "Something went wrong saving. Please reload the page." },
           status: :unprocessable_entity
  end

  # DELETE /projects/1
  def destroy
    @project.destroy!

    respond_to do |format|
      format.html { redirect_to projects_path, notice: "Project deleted.", status: :see_other }
    end
  end

  # GET /projects/:id/(*)/external/:ref
  #
  # Public: a content's file, by the ref a `<plus:* ref="..."/>` placeholder
  # names it with -- used both by the editor's own full-size previews and by
  # published/shared builds' <image source> resolution, which is why any path
  # may precede `external/`. Looked up across every kind of content, not only
  # assets; one without a file redirects to the not-found image. `?download=1`
  # asks for the file as an attachment instead of inline.
  #
  # A file an interactive loads is named by its path instead, extension and all
  # (`external/main.js`), and is looked for first; see #project_file.
  def content_file
    file = @project.files.find_by(path: [ params[:ref], params[:format] ].compact.join("."))
    return send_project_file(file) if file

    content = @project.contents.find_by!(ref: params[:ref])
    redirect_to_cdn_url params[:download].present? ? content.download_url : content.url
  end

  # GET /projects/:id/(*)/external/*path
  #
  # Public, like `content_file`: a file an interactive loads, by its path in the
  # external directory (`external/dots/main.js`) -- which is where the
  # interactive's page, in the editor's preview or a shared build, asks for it.
  def project_file
    send_project_file(@project.files.find_by!(path: params[:path]))
  end

  # GET /projects/:id/(*)/external/:ref/thumbnail
  #
  # Same lookup as `content_file`, but redirects to a small resized preview
  # instead of the full file -- used by the editor's asset list and the project
  # dashboard's. 404s when there's nothing to preview (no file, or a file type
  # ActiveStorage can't raster a variant of); callers fall back to a generic
  # file icon in that case.
  def content_thumbnail
    url = @project.contents.find_by!(ref: params[:ref]).thumbnail_url
    return head :not_found unless url

    redirect_to_cdn_url url
  end

  # GET /projects/:id/(*)/generated/:element/:ref.svg
  #
  # Public, like `content_file`: a generated asset's stored picture, at the path a
  # PreTeXt renderer gives its output -- `<prefigure label="ref">` becomes
  # `generated/prefigure/ref.svg`. The editor's live preview renders in the browser
  # into a srcdoc iframe, which resolves that against the editor page, so it lands
  # here; a real build generates its own copy and never asks. The picture is the
  # editor's last render of the source, so it can lag behind an edit until the
  # editor renders again. One with no picture yet redirects to the not-found image.
  def generated_file
    asset = @project.contents.find_by!(kind: :authored_asset, ref: params[:ref])
    raise ActiveRecord::RecordNotFound unless asset.generated_element == params[:element]

    redirect_to_cdn_url asset.url
  end

  # GET /share_assets/external/:id
  #
  # Deprecated legacy link (used by old builds to serve up assets), kept
  # working. Owner/collaborator-only and id-scoped -- see `content_file` for the
  # current, project+ref-scoped mechanism used everywhere else. `:id` is the
  # content's, not a project's, so the project resource isn't loaded for it.
  def legacy_content_file
    content = Content.find(params[:id])
    authorize! :read, content
    redirect_to_cdn_url content.url
  end

  # Legacy share link. These URLs are already in the world -- handed to students,
  # possibly printed in syllabi -- so the route stays permanently. Once the project has
  # a published html output, that is the better destination; until then it keeps
  # serving the quick build as before.
  #
  # Found, not Moved Permanently: a browser that cached a 301 would keep redirecting
  # after the target was unpublished.
  def share
    # Public like a published target, so it comes down with the rest when the owner
    # deletes their account (see Ability's Build rule).
    raise ActiveRecord::RecordNotFound if @project.user.pending_deletion?
    noindex_unless_public(@project)

    # A browsable site, not merely something html-derived: redirecting a link handed to
    # students at a SCORM package would be worse than the quick build it replaces.
    published = @project.targets.detect { |t| t.site? && t.published? && t.current_build_id }
    if published
      # Cross-origin in production: the public URL lives on the published origin, which
      # is the point -- this redirect is how legacy same-origin links stop serving user
      # content from the origin that holds sessions.
      return redirect_to helpers.target_public_url(published), status: :found, allow_other_host: true
    end

    # The quick build is user HTML too, so it renders only on the published origin;
    # reached on any other host, this bounces there first (the routes mount this same
    # action on the published host). Development configures no published origin and
    # renders in place, as before.
    origin = Rails.application.config.x.published_url_options.presence
    if origin && request.host != origin[:host]
      return redirect_to share_project_url(@project, **origin), status: :found, allow_other_host: true
    end

    render html: (@project.html_source || "Document not found").html_safe
  end

  # The whole project as a PreTeXt-CLI-compatible zip: source, assets, project.ptx and
  # publication.ptx. The escape hatch -- someone choosing where to keep five years of
  # writing should be able to leave with it.
  def download
    return unless rows_current!

    send_data ProjectArchiveBuilder.new(@project, modular: true).build.read,
              filename: "#{@project.title.parameterize.presence || 'project'}.zip",
              type: "application/zip"
  end

  def source
    respond_to do |format|
      format.html
      format.json
    end
  end

  # POST /projects/:id/backups/:backup_id/restore
  #
  # Always into a new project, never over this one: a collaborative project's live
  # document would merge the replaced content straight back in from any editor
  # still connected. The restorer owns the copy, as with #copy.
  def restore_backup
    backup = @project.backups.find(params[:backup_id])
    restored = backup.full_dup(current_user)
    restored.title = "#{@project.title} (restored from #{backup.backed_up_at.in_time_zone.strftime('%b %-d, %Y %-l:%M %p %Z')})"
    restored.html_source = nil
    restored.visibility = "private"
    if restored.save
      redirect_to restored, notice: "Backup restored as a new project."
    else
      alert = restored.errors.full_messages.to_sentence.presence || "Restore failed. Please try again, or email support@pretext.plus."
      redirect_to @project, alert: alert
    end
  end

  # GET /projects/:project_id/share/copy
  def copy
    return unless rows_current!

    project_copy = @project.full_dup(current_user)
    project_copy.html_source = nil  # don't copy deprecated quick build
    project_copy.visibility = "private"  # don't copy visibility, which may be public
    if project_copy.save
        redirect_to project_copy
    else
      alert = project_copy.errors.full_messages.to_sentence.presence || "Copy failed. Please try again, or email support@pretext.plus."
      redirect_to projects_path, alert: alert
    end
  end

  def preview
    require "uri"
    require "net/http"
    post_params = {
      source: params[:source],
      token: Rails.application.credentials.dig(:preview_build, :token)
    }
    # `target` is optional server-side: absent, the build server detects the
    # conversion from the source, which is the safer default and the only thing
    # /tryit/preview (which shares this action and posts no target) can rely on.
    # So an unrecognised value is dropped rather than forwarded -- sending junk
    # would turn a working detection into a failed build.
    post_params[:target] = params[:target] if PREVIEW_TARGETS.include?(params[:target])
    uri = URI.parse("https://#{Rails.application.credentials.dig(:preview_build, :host)}")
    response = Net::HTTP.start(
      uri.host,
      uri.port,
      use_ssl: uri.scheme == "https",
      open_timeout: 5,
      read_timeout: 15
    ) do |http|
      request = Net::HTTP::Post.new(uri.request_uri)
      request["Content-Type"] = "application/x-www-form-urlencoded"
      request.body = URI.encode_www_form(post_params)
      http.request(request)
    end
    render html: guard_preview_page(response.body).html_safe, status: response.code
  rescue Net::OpenTimeout, Net::ReadTimeout => e
    Rails.logger.error("[preview] #{e.class}: #{e.message}")
    render plain: "The preview took too long. Please try again.", status: :gateway_timeout
  rescue SocketError, EOFError, IOError, Errno::ECONNREFUSED, Errno::EHOSTUNREACH, SystemCallError => e
    Rails.logger.error("[preview] #{e.class}: #{e.message}")
    render plain: "The preview couldn't be made. Please try again.", status: :bad_gateway
  end


  # POST /projects/pandoc
  #
  # Server-side proxy for the lite build server's `/pandoc/` endpoint, which
  # converts Word, OpenOffice, EPUB, HTML, reStructuredText, Org, Typst and
  # friends into PreTeXt for the import wizard.
  #
  # It exists so the shared build token stays on the server. The wizard runs in
  # the browser, so pointing it straight at the build server would ship that
  # token in the JS bundle; `@pretextbook/import` anticipates exactly this --
  # its `token` option is documented "omit when proxying" -- so the client sends
  # only the file and the credential is added here (see react/import.jsx).
  #
  # Statuses are forwarded verbatim (a failure's body is not -- see below), because the wizard words each one
  # differently for the author (`describeRemotePandocFailure`): a 422 carries
  # pandoc's own stderr inside a <pre>, a 504 means the file outran the server's
  # conversion budget, and 401/403/404 say plainly that the fault is this
  # service's rather than their document's. Collapsing them into one status
  # would turn each of those into the same unhelpful sentence.
  def pandoc
    require "uri"
    require "net/http"

    upload = params[:file]
    unless upload.respond_to?(:tempfile)
      return render plain: "Choose a file to upload.", status: :bad_request
    end
    if upload.size > PANDOC_MAX_UPLOAD_BYTES
      return render plain: "That file is too large (max #{PANDOC_MAX_UPLOAD_BYTES / 1.megabyte} MB).",
                    status: :content_too_large
    end

    host = Rails.application.credentials.dig(:preview_build, :host)
    if host.blank?
      Rails.logger.error("[pandoc] no preview_build host configured; check credentials")
      return render plain: "Importing this kind of file isn't available right now.", status: :bad_gateway
    end
    uri = URI.parse("https://#{host}/pandoc/")

    # Rewind before handing the tempfile to `set_form`. Net::HTTP sizes the IO to
    # set Content-Length but streams from wherever its position happens to be, so
    # a handle any earlier reader left mid-file would announce more bytes than it
    # sends -- and the server would then wait for the remainder until one side's
    # timeout fired. Cheap insurance against a whole class of hang.
    upload.tempfile.rewind

    # `from` and `standalone` are passed through rather than validated here: the
    # build server owns the list of formats it will read (and answers 400 with
    # the offending name), and duplicating it would leave two lists to drift.
    form = [
      [ "token", Rails.application.credentials.dig(:preview_build, :token) ],
      [ "file", upload.tempfile, { filename: upload.original_filename, content_type: upload.content_type } ]
    ]
    form << [ "from", params[:from] ] if params[:from].present?
    form << [ "standalone", params[:standalone] ] if params[:standalone].present?

    request = Net::HTTP::Post.new(uri.request_uri)
    request.set_form(form, "multipart/form-data")
    started = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    response = Net::HTTP.start(
      uri.host,
      uri.port,
      use_ssl: uri.scheme == "https",
      open_timeout: 5,
      read_timeout: PANDOC_READ_TIMEOUT
    ) { |http| http.request(request) }

    # Logged on every call, success included. "It timed out" is otherwise
    # indistinguishable from a dozen different failures -- a cold build server, a
    # conversion that outran its budget, a request that never left this host --
    # and the wizard only ever sees the last of them.
    Rails.logger.info(
      "[pandoc] #{uri.host} #{params[:from].presence || 'auto'} " \
      "#{upload.original_filename} (#{upload.size}B) -> #{response.code} " \
      "in #{pandoc_elapsed(started)}s"
    )

    # A failure's body is the build server's own (a 422's is pandoc's stderr in a
    # fragment of HTML), which the wizard would quote to the author verbatim. It
    # goes to the log instead, and the wizard words the status on its own.
    # text/plain either way: a converted document must reach the wizard as
    # characters to parse rather than as markup a browser might render here.
    status = response.code.to_i
    if status >= 400
      Rails.logger.warn("[pandoc] #{status} body: #{response.body.to_s.truncate(2000)}")
      return render plain: "", status: status
    end
    render plain: response.body, status: status
  rescue Net::OpenTimeout, Net::ReadTimeout => e
    Rails.logger.error("[pandoc] #{e.class} after #{pandoc_elapsed(started)}s (read timeout is #{PANDOC_READ_TIMEOUT}s)")
    render plain: "That file took too long to convert.", status: :gateway_timeout
  rescue SocketError, EOFError, IOError, Errno::ECONNREFUSED, Errno::EHOSTUNREACH, SystemCallError => e
    Rails.logger.error("[pandoc] #{e.class}: #{e.message} after #{pandoc_elapsed(started)}s")
    render plain: "We couldn't reach the converter. Please try again later.", status: :bad_gateway
  end

  # GET /tryit
  def tryit
    @project = Project.tryit
  end

  # POST /projects/feedback
  def feedback
    feedback_data = {
      context: params[:context],
      message: params[:message],
      email: params[:email],
      project_url: params[:project_url],
      submitted_at: params[:submitted_at],
      user: current_user
    }

    FeedbackMailer.feedback_submission(feedback_data).deliver_later

    render json: { status: "success" }, status: :accepted
  rescue StandardError => e
    Rails.logger.error("Feedback submission error: #{e.message}")
    render json: { error: "We couldn't send your feedback. Please try again." }, status: :internal_server_error
  end

  # The import wizard's "From GitHub" tab downloads through here, since a page
  # cannot read codeload.github.com itself. The wizard has already turned the
  # author's link into a codeload URL; GithubArchiveFetcher refuses any other.
  # Answers with the ZIP or with `{ error }` for the wizard to show -- the
  # contract of @pretextbook/import's `fetchGithubArchive`. A 404 is passed on
  # with no `error`, because the wizard words that one better than we can: it
  # knows the link, and so when a branch name containing "/" is the likely cause.
  def github_archive
    body = GithubArchiveFetcher.call(params[:url])
    send_data body, type: "application/zip", disposition: "attachment", filename: "github.zip"
  rescue GithubArchiveFetcher::NotFoundError
    head :not_found
  rescue GithubArchiveFetcher::FetchError => e
    render json: { error: e.message }, status: :unprocessable_entity
  end

  # A pandoc conversion an author shared, from the new-project wizard or the
  # editor's Import dialog (see react/importShare.js): the file they chose, and
  # what pandoc made of it or why it failed. Mailed to us, never stored.
  #
  # The bytes are base64 here because the mail goes out from a job, and job
  # arguments are JSON.
  def import_share
    upload = params[:file]
    unless upload.respond_to?(:tempfile)
      return render json: { error: "Choose a file to upload." }, status: :bad_request
    end

    pretext = params[:pretext].to_s
    FeedbackMailer.import_share(
      user: current_user,
      engine: params[:engine],
      context: params[:context].presence,
      error: params[:error].presence,
      project_url: params[:project_url],
      file_name: upload.original_filename.presence || "upload",
      file_type: upload.content_type.presence || "application/octet-stream",
      file_size: upload.size,
      file_data: (upload.size <= IMPORT_SHARE_MAX_FILE_BYTES ? [ upload.read ].pack("m0") : nil),
      pretext: (pretext.bytesize <= IMPORT_SHARE_MAX_PRETEXT_BYTES ? pretext.presence : nil),
      pretext_size: pretext.bytesize
    ).deliver_later

    head :accepted
  end

  private
    # The page the build server made, with the live preview's guard as the first thing
    # in its <head>.
    #
    # This page renders on this origin, inside the editor's preview frame, so a script
    # running in it has the viewer's session in reach -- and the source is not always
    # the viewer's own (a collaborator's, a copied project's, one an admin was asked to
    # look at). PreTeXt escapes an author's markup, but not the addresses they write,
    # and `javascript:` is an address: MathJax's \href{javascript:...} makes a formula
    # that runs it when clicked. The editor writes a guard against exactly that into
    # the previews it renders in the browser; this is the same script
    # (packages/web-editor/src/components/previewGuard.ts, built as preview_guard.js)
    # for the preview it cannot render itself.
    #
    # A plain blocking <script>, not a module and not deferred: it has to run before
    # the page configures MathJax. Not a sandbox, which is the one-header answer:
    # that makes the page's origin opaque, and PreTeXt's own scripts then throw on
    # localStorage.
    def guard_preview_page(html)
      return html if html.blank?

      guard = helpers.javascript_include_tag("preview_guard", "data-ptx-preview-guard": "")
      if (head = html.match(/<head\b[^>]*>/i))
        html.dup.insert(head.end(0), guard)
      else
        # No <head> to open: the parser starts one at the first script it meets. After
        # a doctype, never before it -- that would put the page in quirks mode.
        html.dup.insert(html[/\A\s*<!doctype[^>]*>/i].to_s.length, guard)
      end
    end

    # A file's bytes, from this app rather than by redirect to storage: the page
    # asking is an interactive's, in a sandboxed frame with no origin of its own,
    # so a script's `fetch` of a data file needs the CORS header storage would
    # not send. The type is never one a browser renders as a page (see
    # Content::FileBehavior), and is not to be guessed at.
    def send_project_file(file)
      response.headers["Access-Control-Allow-Origin"] = "*"
      response.headers["X-Content-Type-Options"] = "nosniff"
      expires_in 0, must_revalidate: true
      send_data file.file_body, type: file.served_content_type, filename: File.basename(file.path),
        disposition: params[:download].present? ? "attachment" : "inline"
    end

    # Copies and downloads read the project's rows, which for a collaborative
    # project follow the live document only as closely as the last projection.
    # Builds project first for the same reason (FullBuildJob); so do these, or a
    # copy taken a minute after an edit would be missing it. A projection that
    # fails outright sends the author back to the project with the reason,
    # rather than handing them a copy of something older than what they see in
    # the editor.
    def rows_current!
      ProjectDocProjection.new(@project).apply!
      true
    rescue StandardError => e
      Honeybadger.notify(e, context: { project_id: @project.id, action: action_name })
      Rails.logger.error("[rows_current] project #{@project.id} #{action_name}: #{e.class}: #{e.message}")
      redirect_to @project, alert: "We couldn't get your latest changes ready. Please try again in a minute."
      false
    end

    # Seconds since `started`, or "?" when the failure came before the clock did.
    def pandoc_elapsed(started)
      started ? (Process.clock_gettime(Process::CLOCK_MONOTONIC) - started).round(1) : "?"
    end

    # Only allow a list of trusted parameters through.
    # `document_type` is permitted on create and *only* on create. Whether a project is a
    # deck is fixed when it is made: changing it would mean rewriting the source,
    # invalidating every target, and re-deciding what each division means. Enforcing that
    # here rather than leaning on Project#targets_supported_by_document_type keeps the
    # rule where it can be read, and keeps the model's guard as the backstop it is meant
    # to be. Article-vs-book is deliberately *not* on this axis -- that lives in the root
    # element, where the TOC switches it freely.
    def project_params
      permitted = [
        :title, :docinfo, :use_common_docinfo, :visibility, :language, :description,
        divisions_attributes: [ [ :id, :source, :source_format, :is_root, :ref, :title, :division_type,
                                  { attrs: {} }, :_destroy ] ],
        assets_attributes: [ [ :id, :ref, :kind, :file, :source, :short_description, :description, :title, :source_format, :preview_input_digest, :_destroy ] ],
        snippets_attributes: [ [ :id, :source, :source_format, :ref, :title, :_destroy ] ],
        exercises_attributes: [ [ :id, :kind, :source, :source_format, :ref, :title, { attrs: {} }, :_destroy ] ],
        files_attributes: [ [ :id, :ref, :title, :path, :source, :file, :_destroy ] ]
      ]
      permitted << :document_type if action_name == "create"
      params.expect(project: permitted)
    end

    # The import wizard posts what @pretextbook/import already emits, in this
    # controller's own shape (see react/import.jsx), so there is nothing to
    # rename here. Divisions and assets arrive as brand-new records (no id), so
    # no id/_destroy is permitted.
    #
    # The one thing that can't ride along as JSON is an asset's bytes: they
    # arrive base64-encoded in `file`, and are decoded back into an
    # ActiveStorage attachable below.
    def import_params
      attrs = params.expect(project: [
        :title, :docinfo, :document_type,
        divisions_attributes: [ [ :ref, :source, :source_format, :is_root, :title, :division_type,
                                  { attrs: {} } ] ],
        # `source` is a file asset's `<description>`, or all there is of an
        # authored one; `source_format` says which generator a drawn picture
        # (a `<latex-image>`, a `<prefigure>`) is written for.
        assets_attributes: [ [ :ref, :kind, :title, :short_description, :source, :source_format,
                               { file: [ :filename, :content_type, :data ] } ] ],
        snippets_attributes: [ [ :ref, :source, :source_format, :title ] ],
        exercises_attributes: [ [ :ref, :kind, :source, :source_format, :title, { attrs: {} } ] ],
        files_attributes: [ [ :ref, :title, :path, :source ] ]
      ]).to_h.deep_symbolize_keys

      if attrs[:assets_attributes].present?
        attrs[:assets_attributes] = attrs[:assets_attributes].map { |asset| decode_import_asset(asset) }
      end
      attrs
    end

    # Drop what an import has no room for, and say how many. The pictures the
    # wizard lifted out of the source are kept first, since they exist nowhere
    # else; then the project's files, which interactives do not run without; then
    # as many image files as fit, which can be uploaded again.
    def trim_import_assets!(attrs)
      assets = attrs[:assets_attributes] || []
      files = attrs[:files_attributes] || []
      room = current_user.remaining_asset_quota
      excess = assets.size + files.size - room
      return 0 unless excess.positive?

      images, drawn = assets.partition { |asset| asset[:file].present? }
      drawn = drawn.first(room)
      files = files.first(room - drawn.size)
      images = images.first(room - drawn.size - files.size)
      attrs[:assets_attributes] = drawn + images
      attrs[:files_attributes] = files
      excess
    end

    # Swap an imported asset's base64 `file` object for something ActiveStorage
    # can attach.
    def decode_import_asset(asset)
      file = asset[:file]
      return asset if file.blank?

      asset.merge(file: {
        io: StringIO.new(file[:data].to_s.unpack1("m") || ""),
        filename: file[:filename].presence || asset[:ref].presence || "asset",
        content_type: file[:content_type].presence || "application/octet-stream"
      })
    end
end
