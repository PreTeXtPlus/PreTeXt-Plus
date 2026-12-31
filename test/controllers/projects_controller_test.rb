require "test_helper"

class ProjectsControllerTest < ActionDispatch::IntegrationTest
  include ActiveJob::TestHelper

  # The <script> ProjectsController#preview adds to a page the build server made.
  PREVIEW_GUARD_TAG = %r{<script [^>]*data-ptx-preview-guard[^>]*></script>}
  setup do
    @project = projects(:one)
    @user = users(:one)
    sign_in @user
  end

  def collab_fixture(name)
    File.binread(Rails.root.join("test/fixtures/files/collab/#{name}.bin"))
  end

  test "the dashboard callout offers student benefits only to users without benefits" do
    get projects_url
    assert_select "a[href=?]", subscriptions_path, text: "or request student benefits"
    assert_not_includes response.body, "You have active student benefits"

    @user.update!(student_benefits_until: 1.month.from_now)
    get projects_url
    assert_select "a", text: "or request student benefits", count: 0
  end

  test "students see the student benefits callout on the dashboard instead of the usual one" do
    @user.update!(student_benefits_until: 1.month.from_now)

    get projects_url

    assert_includes response.body, "You have active student benefits until"
    assert_not_includes response.body, "Thanks for using"
  end

  test "should get index" do
    get projects_url
    assert_response :success
  end

  test "should get owned" do
    get owned_projects_url
    assert_response :success
  end

  test "should get shared" do
    get shared_projects_url
    assert_response :success
  end

  test "index has no show-more link when 5 or fewer owned projects exist" do
    get projects_url
    assert_response :success
    assert_select "a[href=?]", owned_projects_path, count: 0
  end

  test "index shows a show-more link once there are 6 or more owned projects" do
    4.times { |n| Project.create!(user: @user, title: "Extra Owned #{n}") }
    get projects_url
    assert_response :success
    assert_select "a[href=?]", owned_projects_path
  end

  test "index has no show-more link when 5 or fewer shared projects exist" do
    sign_out :user
    sign_in users(:two)
    get projects_url
    assert_response :success
    assert_select "a[href=?]", shared_projects_path, count: 0
  end

  test "index shows a show-more link once there are 6 or more shared projects" do
    sign_out :user
    sign_in users(:two)
    5.times do |n|
      project = Project.create!(user: @user, title: "Extra Shared #{n}")
      project.collaborations.create!(user: users(:two), invited_email: users(:two).email, accepted_at: Time.current)
    end
    get projects_url
    assert_response :success
    assert_select "a[href=?]", shared_projects_path
  end

  test "should get new" do
    get new_project_url
    assert_response :success
  end

  test "the new-project dialog offers both document types, defaulting to document" do
    get new_project_url

    assert_select "input[type=radio][name='project[document_type]'][value=article][checked]"
    assert_select "input[type=radio][name='project[document_type]'][value=slideshow]"
    # Decision: the two axes are independent, so no markup style is gated on the type.
    assert_select "input[name='project[divisions_attributes][0][source_format]']", count: 3
  end

  test "should create project and redirect to editor" do
    stub_build_server do
      assert_difference("Project.count") do
        post projects_url, params: { project: { title: "My New Project" } }
      end
    end

    created = Project.find_by!(title: "My New Project", user: @user)
    assert_redirected_to edit_project_url(created)
  end

  test "should default title when blank on create" do
    stub_build_server do
      assert_difference("Project.count") do
        post projects_url, params: { project: { title: "" } }
      end
    end

    assert_match %r{/projects/[0-9a-f-]+/edit$}, response.location
    assert Project.exists?(title: "New Project", user: @user)
  end

  # The blocker this lifts: project_params permitted no document_type at all, so nothing
  # outside the import wizard could make a deck.
  test "create accepts document_type and builds a slideshow" do
    stub_build_server do
      assert_difference("Project.count") do
        post projects_url, params: { project: { title: "My Deck", document_type: "slideshow" } }
      end
    end

    created = Project.find_by!(title: "My Deck", user: @user)
    assert created.slideshow_document_type?
    assert_equal "revealjs", created.targets.sole.kind
  end

  test "create defaults to a document when no document_type is posted" do
    stub_build_server do
      post projects_url, params: { project: { title: "Plain" } }
    end

    assert Project.find_by!(title: "Plain", user: @user).article_document_type?
  end

  # Write-once: a deck cannot become a document or the reverse, because that would mean
  # rewriting the source and invalidating every target. The parameter is dropped rather
  # than rejected, so an update carrying one still succeeds -- it just does nothing.
  test "update ignores document_type" do
    assert @project.article_document_type?

    patch project_url(@project), params: { project: { title: "Renamed", document_type: "slideshow" } }

    @project.reload
    assert_equal "Renamed", @project.title
    assert @project.article_document_type?
  end

  test "update cannot turn a slideshow into a document" do
    deck = projects(:slides)

    patch project_url(deck), params: { project: { document_type: "article" } }

    assert deck.reload.slideshow_document_type?
  end

  test "should show project" do
    get project_url(@project)
    assert_response :success
  end

  test "show has no legacy quick-preview notice when html_source was never set" do
    get project_url(@project)
    assert_response :success
    assert_select "a[href=?]", share_project_path(@project), count: 0
  end

  test "show has a legacy quick-preview notice when html_source is present" do
    @project.update_column(:html_source, "<h1>quick build</h1>")

    get project_url(@project)

    assert_response :success
    assert_select "a[href=?]", share_project_path(@project)
  end

  # one_instructor and one_print have never been built. Build all is a subscriber
  # feature (see Ability#build_all), so a subscribed owner sees the button...
  test "show offers Build all when the owner is subscribed and a target has never been built" do
    subscription_seats(:one).update!(user: @user)

    get project_url(@project)

    assert_response :success
    assert_match "Build all", response.body
  end

  # ...and an unsubscribed owner sees a Subscribe upsell in its place instead.
  test "show offers a Subscribe upsell instead of Build all when the owner is not subscribed" do
    get project_url(@project)

    assert_response :success
    assert_no_match "Build all", response.body
    assert_match "Subscribe", response.body
  end

  test "show has no bulk button when every target already needs individual attention" do
    sign_in users(:two) # two_web's only build failed -- neither never nor stale

    get project_url(projects(:two))

    assert_response :success
    assert_no_match "Build all", response.body
    assert_no_match "Rebuild changed outputs", response.body
  end

  test "show carries a Shared pill for a collaborator, not for the owner" do
    get project_url(@project)
    assert_response :success
    assert_no_match "Shared", response.body

    sign_in users(:two) # accepted collaborator on @project (see collaborations.yml)
    get project_url(@project)

    assert_response :success
    assert_match "Shared", response.body
  end

  test "a collaborator sees nothing once the project is at its target quota" do
    (@user.target_quota - @project.targets.count).times { |i| @project.targets.create!(name: "Extra #{i}", kind: "website") }

    sign_in users(:two) # accepted collaborator on @project
    get project_url(@project)

    assert_response :success
    assert_no_match "reached", response.body
    assert_no_match "+ Add an output", response.body
  end

  test "should get edit" do
    get edit_project_url(@project)
    assert_response :success
  end

  # ---- download ----
  #
  # The escape hatch: someone choosing where to keep years of writing should be able to
  # leave with a zip that opens in PreTeXt-CLI.

  test "download returns a PreTeXt-CLI project zip" do
    get download_project_url(@project)

    assert_response :success
    assert_equal "application/zip", response.media_type

    entries = {}
    Zip::File.open_buffer(StringIO.new(response.body)) do |zip|
      zip.each { |e| entries[e.name] = e.get_input_stream.read if e.file? }
    end

    assert_includes entries.keys, "project.ptx"
    assert_includes entries.keys, "publication/publication.ptx"
    assert_includes entries.keys, "source/main.ptx"
  end

  # Both read the rows, which for a collaborative project follow the live
  # document only as closely as the last projection. Builds project first for
  # the same reason; a copy or download taken a minute after an edit must not
  # be missing it.
  test "download writes the collaborative document into the rows before reading them" do
    ProjectDoc.seed(@project, collab_fixture("projection_state"))

    get download_project_url(@project)

    assert_response :success
    assert_equal "Projected Title", @project.reload.title
  end

  test "copy writes the collaborative document into the rows before copying them" do
    ProjectDoc.seed(@project, collab_fixture("projection_state"))
    @project.update!(visibility: :public) # copying requires a non-private source
    sign_out :user
    sign_in users(:subscribed)

    stub_build_server do
      post copy_project_url(@project)
    end

    copy = Project.find_by!(title: "Copy of Projected Title", user: users(:subscribed))
    assert_includes copy.divisions.pluck(:ref), "projected-root"
  end

  test "a download whose projection fails outright is refused with the reason, not a 500" do
    ProjectDoc.seed(@project, collab_fixture("projection_state"))
    exploding = Struct.new(:project) { def apply! = raise("stuck") }

    Honeybadger.stub(:notify, ->(*_a, **_k) { }) do
      ProjectDocProjection.stub(:new, ->(project) { exploding.new(project) }) do
        get download_project_url(@project)
      end
    end

    assert_redirected_to project_url(@project)
    assert_match(/couldn't get your latest changes ready/, flash[:alert])
  end

  test "show lists the records the last projection had to leave out" do
    @project.update_columns(projection_issues: [
      { "kind" => "division", "id" => SecureRandom.uuid, "ref" => "sec-chapter 1 ", "reason" => "ref \"sec-chapter 1 \" is invalid" }
    ])

    get project_url(@project)

    assert_response :success
    assert_select "[role=alert]", text: /sec-chapter 1 /
  end

  test "show says nothing about projection issues when there are none" do
    get project_url(@project)

    assert_response :success
    assert_select "[role=alert]", text: /can't be saved/, count: 0
  end

  test "cannot download another user's project" do
    sign_out :user
    # Not users(:two): they collaborate on this project (see collaborations.yml)
    # and so can legitimately download it. This needs someone with no access at all.
    sign_in users(:subscribed)

    get download_project_url(@project)

    assert_redirected_to projects_path
  end

  test "a collaborator can download the project they share" do
    sign_out :user
    sign_in users(:two)

    get download_project_url(@project)

    assert_response :success
  end

  # ---- legacy share links ----
  #
  # These URLs are already in the world, possibly printed in syllabi, so they stay
  # working whether or not the project has a published output.

  test "share still serves the quick build when nothing is published, from the published origin" do
    @project.update_column(:html_source, "<h1>quick build</h1>")

    get share_project_url(@project)

    # The quick build is user HTML too, so even the fallback moves off the session
    # origin: the link keeps working, but what it serves renders on pub.
    assert_redirected_to share_project_url(@project, host: "pub.example.com")
    follow_redirect!

    assert_response :success
    assert_match "quick build", response.body
  end

  test "share keeps an unlisted project's quick build out of search engines" do
    @project.update!(visibility: :unlisted)
    @project.update_column(:html_source, "<h1>quick build</h1>")

    get share_project_url(@project)
    follow_redirect!

    assert_response :success
    assert_equal "noindex", response.headers["X-Robots-Tag"]
  end

  test "share redirects to the published output once there is one" do
    target = @project.targets.first
    build = target.builds.create!
    build.mark!(:success)
    build.build_files.create!(relative_path: "index.html")
      .blob.attach(io: StringIO.new("<html><head></head><body><h1>published</h1></body></html>"), filename: "index.html", content_type: "text/html")
    target.update!(published: true)

    get share_project_url(@project)

    # Absolute, and on the published origin: this redirect is how legacy same-origin
    # share links stop serving user content from the origin that holds sessions.
    assert_redirected_to published_url(@project, target.slug, host: "pub.example.com")
    assert_response :found, "a 301 would still be followed after unpublishing"

    # Follow it all the way through: the old assertion stopped at the redirect, which
    # hid that it pointed at target.name where the route wants target.slug.
    follow_redirect! # to the published origin
    follow_redirect! # to index.html, one level inside the target
    assert_response :success
    assert_match "published", response.body
  end

  test "share falls back to the quick build again after unpublishing" do
    target = @project.targets.first
    target.builds.create!.mark!(:success)
    target.update!(published: true)
    target.update!(published: false)
    @project.update_column(:html_source, "<h1>quick build</h1>")

    get share_project_url(@project)
    follow_redirect! # to the published origin

    assert_response :success
    assert_match "quick build", response.body
  end

  test "should update project" do
    patch project_url(@project), params: { project: { title: @project.title } }, as: :json
    assert_response :ok
  end

  test "update creates a file-backed asset via a multipart assets_attributes upload" do
    upload = fixture_file_upload("test_image.png", "image/png")

    # A new asset is created by omitting `id` (Rails' nested attributes treat an
    # id-less entry as a fresh row and mint the UUID); the client matches it back
    # out of the response by its project-unique `ref`, exactly as onAssetUpload does.
    assert_difference("@project.assets.count", 1) do
      patch project_url(@project, format: :json), params: {
        project: { assets_attributes: [ { ref: "diagram-two", kind: "file", title: "Diagram Two", file: upload } ] }
      }
    end

    assert_response :success
    asset = @project.assets.find_by!(ref: "diagram-two")
    assert asset.file_asset?
    assert asset.file_attached?
    assert_equal "test_image.png", asset.file.filename.to_s

    body = response.parsed_body
    asset_json = body["assets"].find { |a| a["ref"] == "diagram-two" }
    assert_equal asset.id, asset_json["id"]
    assert_equal content_file_project_path(@project, ref: "diagram-two", format: "png"), asset_json["path"]
    assert_equal "png", asset_json["extension"]
    assert_equal "image/png", asset_json["content_type"]
    assert_equal content_thumbnail_project_path(@project, ref: "diagram-two", format: "png"),
      asset_json["thumbnail_path"]
  end

  # ---- content files (external/:ref) ----
  #
  # A content's file and thumbnail, by ref. Public, because published builds'
  # <image source> and the editor's previews both resolve through them.

  test "a file an interactive loads is served by its path, to anyone, as text that is not a page" do
    @project.files.create!(path: "dots/main.js", source: "draw();\n")
    @project.files.create!(path: "top.css", source: "body { margin: 0 }\n")
    @project.files.create!(path: "dots/board.jc", source: "A = point(1, 1);")
    sign_out :user

    get project_file_project_path(@project, path: "dots/main.js")
    assert_response :success
    assert_equal "draw();\n", response.body
    assert_equal "text/javascript", response.media_type
    assert_equal "*", response.headers["Access-Control-Allow-Origin"]
    assert_equal "nosniff", response.headers["X-Content-Type-Options"]

    # One segment is the assets' route, which looks for a file first.
    get "/projects/#{@project.id}/external/top.css"
    assert_response :success
    assert_equal "text/css", response.media_type

    # Any path may precede `external/`, as for an asset.
    get "/projects/#{@project.id}/some/page/external/dots/main.js"
    assert_response :success

    get project_file_project_path(@project, path: "dots/board.jc")
    assert_equal "text/plain", response.media_type

    get project_file_project_path(@project, path: "dots/missing.js")
    assert_response :not_found
  end

  test "files are in the project's JSON and saved through files_attributes" do
    patch project_url(@project), as: :json, params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: {
      exercises_attributes: [ { kind: "interactive", ref: "dots", source: '<slate xml:id="c" surface="canvas"/>',
                                attrs: { platform: "javascript", source: "dots/main.js" } } ],
      files_attributes: [ { ref: "file_abc", path: "dots/main.js", source: "draw();" } ]
    } }
    assert_response :success

    json = response.parsed_body
    file = json["files"].find { |f| f["path"] == "dots/main.js" }
    assert_equal "draw();", file["source"]
    assert file["text"]
    assert_equal project_file_project_path(@project, path: "dots/main.js"), file["url"]
    assert_equal "interactive", json["exercises"].find { |e| e["ref"] == "dots" }["kind"]

    patch project_url(@project), as: :json, params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: {
      files_attributes: [ { id: file["id"], path: "dots/draw.js" } ]
    } }
    assert_equal "dots/draw.js", @project.files.find(file["id"]).path
  end

  test "a data file is uploaded with a title and an ID, and served to download" do
    bytes = file_fixture("test_image.png").binread # any bytes: nothing reads them
    patch project_url(@project, format: :json), params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: {
      files_attributes: { "0" => { ref: "budget", title: "Budget", path: "data/budget.xlsx",
                                   file: fixture_file_upload("test_image.png", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") } }
    } }
    assert_response :success

    file = response.parsed_body["files"].find { |f| f["ref"] == "budget" }
    assert_equal [ "Budget", "data/budget.xlsx", false ], file.values_at("title", "path", "text")

    get project_file_project_path(@project, path: "data/budget.xlsx")
    assert_equal bytes, response.body

    patch project_url(@project), as: :json, params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: {
      files_attributes: [ { id: file["id"], ref: "costs", title: "Costs", path: "data/costs.xlsx" } ]
    } }
    assert_equal %w[ costs Costs data/costs.xlsx ], @project.files.find(file["id"]).values_at(:ref, :title, :path)
  end

  test "content_file redirects to the asset's current file URL when signed in as the owner" do
    asset = contents(:image_one)

    get content_file_project_path(@project, ref: asset.ref, format: "png")

    assert_response :redirect
    assert_match %r{/rails/active_storage/}, response.location
  end

  test "content_file serves the file as a named attachment with ?download, and inline without" do
    asset = contents(:image_one)
    asset.attach_file(io: StringIO.new("<svg xmlns='http://www.w3.org/2000/svg'/>"), filename: "x.svg", content_type: "image/svg+xml")
    asset.save!(validate: false)

    get content_file_project_path(@project, ref: asset.ref, format: "svg", download: 1)
    assert_response :redirect
    follow_redirect!
    assert_response :success
    assert_equal "attachment", response.headers["Content-Disposition"].split(";").first
    assert_includes response.headers["Content-Disposition"], "#{asset.ref}.svg"

    get content_file_project_path(@project, ref: asset.ref, format: "svg")
    follow_redirect!
    assert_equal "inline", response.headers["Content-Disposition"].split(";").first
  end

  test "content_file redirects to the asset's current file URL when signed out entirely" do
    asset = contents(:image_one)

    sign_out users(:one)

    get content_file_project_path(@project, ref: asset.ref, format: "png")

    assert_response :redirect
    assert_match %r{/rails/active_storage/}, response.location
  end

  test "content_file redirects to the asset's current file URL for a signed-in non-owner" do
    asset = contents(:image_one)

    sign_out users(:one)
    sign_in users(:two)

    get content_file_project_path(@project, ref: asset.ref, format: "png")

    assert_response :redirect
    assert_match %r{/rails/active_storage/}, response.location
  end

  test "content_thumbnail redirects to a resized variant URL for the owner" do
    asset = contents(:image_one)

    get content_thumbnail_project_path(@project, ref: asset.ref, format: "png")

    assert_response :redirect
    assert_match %r{/rails/active_storage/}, response.location
  end

  test "content_thumbnail redirects when signed out entirely" do
    asset = contents(:image_one)

    sign_out users(:one)

    get content_thumbnail_project_path(@project, ref: asset.ref, format: "png")

    assert_response :redirect
    assert_match %r{/rails/active_storage/}, response.location
  end

  test "content_thumbnail 404s for an asset with no thumbnailable file" do
    asset = contents(:authored_one)

    get content_thumbnail_project_path(@project, ref: asset.ref)

    assert_response :not_found
  end

  test "legacy_content_file redirects to the asset's current file URL for the owner" do
    asset = contents(:image_one)

    get legacy_content_file_path(asset, format: "png")

    assert_response :redirect
    assert_match %r{/rails/active_storage/}, response.location
  end

  test "legacy_content_file denies access to another user's asset" do
    asset = contents(:image_one)

    sign_out users(:one)
    # The subscribed user neither owns nor collaborates on this asset's
    # project (user two is now a collaborator via fixtures).
    sign_in users(:subscribed)

    get legacy_content_file_path(asset, format: "png")

    # CanCan::AccessDenied is rescued globally (application_controller.rb) into
    # a redirect for non-JSON requests, rather than propagating as an exception.
    assert_redirected_to projects_path
  end

  test "legacy_content_file requires authentication when signed out entirely" do
    asset = contents(:image_one)

    sign_out users(:one)

    get legacy_content_file_path(asset, format: "png")

    assert_response :unauthorized
  end

  # Looked up across every kind of content, not just assets.
  test "content_file and content_thumbnail find a non-asset by its ref" do
    division = contents(:one)

    get content_file_project_path(@project, ref: division.ref)
    assert_redirected_to "/image-not-found.svg"

    get content_thumbnail_project_path(@project, ref: division.ref)
    assert_response :not_found
  end

  test "content_thumbnail serves a non-asset that carries a file" do
    division = contents(:one)
    # Validation keeps attachments to file assets today; serving does not care.
    division.files.attach(io: File.open(Rails.root.join("test/fixtures/files/test_image.png")),
                          filename: "cover.png", content_type: "image/png")
    division.save!(validate: false)

    get content_thumbnail_project_path(@project, ref: division.ref, format: "png")

    assert_response :redirect
    assert_match %r{/rails/active_storage/}, response.location
  end

  test "content_file 404s for a ref the project does not have" do
    get content_file_project_path(@project, ref: "nothing-here")

    assert_response :not_found
  end

  # ---- snippets ----

  test "update creates and retitles a snippet, and the JSON carries its title" do
    patch project_url(@project),
      params: { project: { snippets_attributes: [ { ref: "greeting", title: "A greeting", source: "<p>Hi</p>" } ] } },
      as: :json

    assert_response :success
    snippet = @project.snippets.find_by!(ref: "greeting")
    assert_equal "A greeting", snippet.title
    assert_equal "A greeting", response.parsed_body["snippets"].find { |s| s["ref"] == "greeting" }["title"]

    patch project_url(@project),
      params: { project: { snippets_attributes: [ { id: snippet.id, title: "" } ] } },
      as: :json

    assert_equal "", snippet.reload.title.to_s
  end

  # ---- exercises ----

  test "update creates an exercise with its attributes, and the JSON carries them" do
    patch project_url(@project),
      params: { project: { exercises_attributes: [ {
        ref: "quiz", title: "A quiz", source: "<statement><p>Q</p></statement>",
        attrs: { language: "python", adaptive: "yes" }
      } ] } },
      as: :json

    assert_response :success
    exercise = @project.exercises.find_by!(ref: "quiz")
    assert_equal "A quiz", exercise.title
    assert_equal({ "language" => "python", "adaptive" => "yes" }, exercise.attrs)
    json = response.parsed_body["exercises"].find { |e| e["ref"] == "quiz" }
    assert_equal "<statement><p>Q</p></statement>", json["source"]
    assert_equal "python", json["attrs"]["language"]

    patch project_url(@project),
      params: { project: { exercises_attributes: [ { id: exercise.id, _destroy: true } ] } },
      as: :json

    assert_not Content.exists?(exercise.id)
  end

  test "update creates a Doenet activity, whose format the JSON carries" do
    patch project_url(@project),
      params: { project: { exercises_attributes: [ {
        ref: "drag", title: "Drag it", source: "<p>What is <m>2+2</m>? <answer>4</answer></p>",
        source_format: "doenetml", attrs: { width: "100%", aspect: "4:3" }
      } ] } },
      as: :json

    assert_response :success
    exercise = @project.exercises.find_by!(ref: "drag")
    assert exercise.doenetml_source_format?
    json = response.parsed_body["exercises"].find { |e| e["ref"] == "drag" }
    assert_equal "doenetml", json["source_format"]
    assert_equal "4:3", json["attrs"]["aspect"]
    # A designer exercise reads as PreTeXt, as every record stored before the field did.
    assert_equal "pretext", response.parsed_body["exercises"].find { |e| e["ref"] != "drag" }&.dig("source_format") || "pretext"
  end

  # --- Visibility ---

  test "update changes project visibility via a plain HTML form post" do
    assert @project.private_visibility?
    patch project_url(@project), params: { project: { visibility: "public" } }
    assert_redirected_to project_url(@project)
    assert @project.reload.public_visibility?
  end

  test "non-owner cannot change another user's project visibility" do
    other_project = projects(:two)
    patch project_url(other_project), params: { project: { visibility: "public" } }
    assert_redirected_to projects_path
    assert other_project.reload.private_visibility?
  end

  test "collaborator can update the project but not its visibility" do
    sign_out :user
    sign_in users(:two) # accepted collaborator on @project
    assert @project.private_visibility?

    patch project_url(@project), params: { project: { title: "Edited by collaborator", visibility: "public" } }

    assert_redirected_to project_url(@project)
    @project.reload
    assert_equal "Edited by collaborator", @project.title
    assert @project.private_visibility?
  end

  # --- Divisions (nested attributes; the /divisions endpoint was removed) ---

  test "update creates a non-root division via an id-less divisions_attributes entry" do
    assert_difference("@project.divisions.count", 1) do
      patch project_url(@project),
        params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [ { ref: "newly-added", source_format: "pretext", source: "<section><title>New</title></section>" } ] } },
        as: :json
    end

    assert_response :success
    division = @project.divisions.find_by!(ref: "newly-added")
    # A division added this way must never become a second root.
    assert_not division.is_root?
    assert_equal "<section><title>New</title></section>", division.source

    # The client matches the new row back out of the response by its ref, so the
    # response must carry it with its freshly minted id.
    division_json = response.parsed_body["divisions"].find { |d| d["ref"] == "newly-added" }
    assert_equal division.id, division_json["id"]
  end

  test "update writes a division's element fields to its columns" do
    patch project_url(@project),
      params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [
        { ref: "fielded", source_format: "pretext", source: "<p>Body</p>", title: "Hi <m>x</m>",
          division_type: "worksheet", attrs: { component: "teacher" } }
      ] } },
      as: :json

    assert_response :success
    division = @project.divisions.find_by!(ref: "fielded")
    assert_equal [ "worksheet", "Hi <m>x</m>", { "component" => "teacher" } ],
                 [ division.division_type, division.title, division.attrs ]
    division_json = response.parsed_body["divisions"].find { |d| d["ref"] == "fielded" }
    assert_equal "worksheet", division_json["division_type"]
  end

  # A tab loaded before division elements moved into columns writes each
  # division's element into its source, which assembly would then wrap again.
  test "update refuses division writes from an editor of another schema version" do
    [ {}, { schema_version: ProjectDoc::SCHEMA_VERSION - 1 } ].each do |version|
      assert_no_difference("@project.divisions.count") do
        patch project_url(@project),
          params: version.merge(project: { divisions_attributes: [ { ref: "stale-tab", source: "<section/>" } ] }),
          as: :json
      end

      assert_response :conflict
      assert_equal ProjectDoc::SCHEMA_VERSION, response.parsed_body["schema_version"]
    end
  end

  test "update without divisions needs no schema version" do
    patch project_url(@project), params: { project: { title: "Renamed" } }, as: :json

    assert_response :success
    assert_equal "Renamed", @project.reload.title
  end

  test "creating a division leaves the existing root untouched" do
    root = @project.root_division
    patch project_url(@project),
      params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [ { ref: "sibling", source_format: "pretext", source: "<section/>" } ] } },
      as: :json
    assert_response :success
    assert_equal root.id, @project.reload.root_division.id
    assert_equal 1, @project.divisions.where(is_root: true).count
  end

  test "update edits an existing division via its id without creating a row" do
    division = contents(:one)
    assert_no_difference("@project.divisions.count") do
      patch project_url(@project),
        params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [ { id: division.id, source: "<section><title>Edited</title></section>" } ] } },
        as: :json
    end
    assert_response :success
    assert_equal "<section><title>Edited</title></section>", division.reload.source
  end

  test "update destroys a division via _destroy" do
    division = @project.divisions.create!(ref: "to-remove", source_format: "pretext", source: "<section/>")
    assert_difference("@project.divisions.count", -1) do
      patch project_url(@project),
        params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [ { id: division.id, _destroy: true } ] } },
        as: :json
    end
    assert_response :success
    assert_not Content.exists?(division.id)
  end

  # Nested attributes bypass CanCan, so the controller enforces the Ability's
  # rule itself -- by dropping the _destroy, not failing the save.
  test "update ignores a _destroy for the root division" do
    root = @project.root_division
    assert_no_difference("@project.divisions.count") do
      patch project_url(@project),
        params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [ { id: root.id, _destroy: true } ] } },
        as: :json
    end
    assert_response :success
    assert Content.exists?(root.id)
  end

  # The collaborative editor mints its own uuids and sends the division under
  # one, so a create no longer waits on this request to learn an id.
  test "update creates a division under a client-minted id" do
    id = SecureRandom.uuid
    assert_difference("@project.divisions.count", 1) do
      patch project_url(@project),
        params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [ { id: id, ref: "minted", source_format: "pretext", source: "<section/>" } ] } },
        as: :json
    end
    assert_response :success
    assert_equal "minted", @project.divisions.find(id).ref
  end

  # A removal is re-sent from the shared doc's tombstones until it sticks, so
  # the second attempt must not fail the whole save.
  test "update tolerates a _destroy for a division that is already gone" do
    division = @project.divisions.create!(ref: "twice-removed", source_format: "pretext", source: "<section/>")
    2.times do
      patch project_url(@project),
        params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [ { id: division.id, _destroy: true } ] } },
        as: :json
      assert_response :success
    end
    assert_not Content.exists?(division.id)
  end

  # Tolerating unknown ids means an id belonging to *another* project reaches
  # the database as a primary-key conflict. It cannot touch that row, but it
  # must not surface as a 500 either.
  test "update refuses a nested id that belongs to another project" do
    foreign = contents(:two)
    assert_no_difference("@project.divisions.count") do
      patch project_url(@project),
        params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [ { id: foreign.id, ref: "stolen", source_format: "pretext", source: "<section/>" } ] } },
        as: :json
    end
    assert_response :unprocessable_entity
    assert_equal "document", foreign.reload.ref
  end

  test "update rejects a division whose ref collides with an asset" do
    asset_ref = contents(:authored_one).ref
    assert_no_difference("@project.divisions.count") do
      patch project_url(@project),
        params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [ { ref: asset_ref, source_format: "pretext", source: "<section/>" } ] } },
        as: :json
    end
    assert_response :unprocessable_entity
  end

  test "non-owner cannot add a division to another user's project" do
    other_project = projects(:two)
    assert_no_difference("other_project.divisions.count") do
      patch project_url(other_project),
        params: { schema_version: ProjectDoc::SCHEMA_VERSION, project: { divisions_attributes: [ { ref: "sneaky", source_format: "pretext", source: "<section/>" } ] } },
        as: :json
    end
    assert_response 403
  end

  test "update creates an authored asset via a JSON assets_attributes entry" do
    assert_difference("@project.assets.count", 1) do
      patch project_url(@project),
        params: { project: { assets_attributes: [ { ref: "new-activity", kind: "authored", title: "New Activity", source: "<p>hi</p>" } ] } },
        as: :json
    end

    assert_response :success
    asset = @project.assets.find_by!(ref: "new-activity")
    assert asset.authored_asset?
    assert_equal "<p>hi</p>", asset.source
    assert_not asset.file_attached?

    asset_json = response.parsed_body["assets"].find { |a| a["ref"] == "new-activity" }
    assert_equal asset.id, asset_json["id"]
    assert_nil asset_json["path"]
  end

  test "update edits an existing asset's source via its id" do
    asset = contents(:authored_one)
    patch project_url(@project),
      params: { project: { assets_attributes: [ { id: asset.id, source: "<p>edited</p>" } ] } },
      as: :json

    assert_response :success
    assert_equal "<p>edited</p>", asset.reload.source
    # An id-scoped edit must not create or drop rows.
    assert_equal 1, @project.assets.where(ref: asset.ref).count
  end

  test "update destroys an asset via _destroy" do
    asset = contents(:authored_one)
    assert_difference("@project.assets.count", -1) do
      patch project_url(@project),
        params: { project: { assets_attributes: [ { id: asset.id, _destroy: true } ] } },
        as: :json
    end

    assert_response :success
    assert_not Content.exists?(asset.id)
  end

  test "update rejects an asset whose ref collides with a division" do
    root_ref = @project.root_division.ref
    assert_no_difference("@project.assets.count") do
      patch project_url(@project),
        params: { project: { assets_attributes: [ { ref: root_ref, kind: "authored", title: "Clash" } ] } },
        as: :json
    end
    assert_response :unprocessable_entity
  end

  test "non-owner cannot add an asset to another user's project" do
    other_project = projects(:two)
    assert_no_difference("other_project.assets.count") do
      patch project_url(other_project),
        params: { project: { assets_attributes: [ { ref: "sneaky", kind: "authored", title: "Sneaky" } ] } },
        as: :json
    end
    assert_response 403
  end

  test "project json exposes assets in the shape the editor reads" do
    get project_url(@project, format: :json)
    assert_response :success

    assets_json = response.parsed_body["assets"]
    assert_kind_of Array, assets_json

    authored = assets_json.find { |a| a["ref"] == "my-activity" }
    assert_equal contents(:authored_one).id, authored["id"]
    assert_equal "authored_asset", authored["kind"]
    # A source-only asset carries no file redirect/extension.
    assert_nil authored["path"]
    assert_nil authored["extension"]
  end

  test "should destroy project" do
    assert_difference("Project.count", -1) do
      delete project_url(@project)
    end

    assert_redirected_to projects_url
  end

  test "destroying a project takes its root division with it" do
    root = @project.root_division
    delete project_url(@project)
    assert_not Content.exists?(root.id)
  end

  test "non-owner cannot view project" do
    other_project = projects(:two)
    get project_url(other_project)
    assert_redirected_to projects_path
  end

  test "non-owner cannot edit project" do
    other_project = projects(:two)
    get edit_project_url(other_project)
    assert_redirected_to projects_path
  end

  test "non-owner cannot update project" do
    other_project = projects(:two)
    stub_build_server do
      patch project_url(other_project), params: { project: { title: "Stolen" } }
    end
    assert_redirected_to projects_path
    assert_not_equal "Stolen", other_project.reload.title
  end

  test "non-owner cannot destroy project" do
    other_project = projects(:two)
    assert_no_difference("Project.count") do
      delete project_url(other_project)
    end
    assert_redirected_to projects_path
  end

  test "admin can view any project" do
    @user.update!(admin: true)
    other_project = projects(:two)
    get project_url(other_project)
    assert_response :success
  end

  test "share is publicly accessible without authentication" do
    sign_out :user  # sign out
    get share_project_url(@project)
    follow_redirect! # to the published origin
    assert_response :success
  end

  # ---- read-only source view (share/source) ----

  test "source is viewable by a signed-in non-owner on an unlisted project" do
    @project.update!(visibility: :unlisted)
    sign_out :user
    sign_in users(:subscribed)
    get share_source_project_url(@project)
    assert_response :success
  end

  test "source is viewable by a signed-in non-owner on a public project" do
    @project.update!(visibility: :public)
    sign_out :user
    sign_in users(:subscribed)
    get share_source_project_url(@project)
    assert_response :success
  end

  test "source is denied for a signed-in non-owner on a private project" do
    assert @project.private_visibility?
    sign_out :user
    sign_in users(:subscribed)
    get share_source_project_url(@project)
    assert_redirected_to projects_path
    assert flash[:alert].present?
  end

  test "source is allowed for an anonymous visitor for a non-private project" do
    @project.update!(visibility: :public)
    sign_out :user
    get share_source_project_url(@project)
    assert_response :success
  end

  test "source.json returns the project's title and divisions for a signed-in non-owner on a public project" do
    @project.update!(visibility: :public)
    sign_out :user
    sign_in users(:subscribed)
    get share_source_project_url(@project, format: :json)
    assert_response :success
    json = JSON.parse(response.body)
    assert_equal @project.title, json["title"]
    assert_equal @project.divisions.count, json["divisions"].size
  end

  test "source.json is denied for a signed-in non-owner on a private project" do
    assert @project.private_visibility?
    sign_out :user
    sign_in users(:subscribed)
    get share_source_project_url(@project, format: :json)
    assert_response :forbidden
    json = JSON.parse(response.body)
    assert json["errors"].present?
  end

  test "copy creates a duplicate for subscriber" do
    subbed_user = users(:subscribed)
    @project.update!(visibility: :public) # copy now requires the source to be non-private
    sign_out :user
    sign_in subbed_user
    stub_build_server do
      assert_difference("Project.count") do
        post copy_project_url(@project)
      end
    end
    copy = Project.find_by!(title: "Copy of #{@project.title}", user: subbed_user)
    assert_redirected_to project_path(copy)
  end

  test "copy allows subscribed requester to copy another user's project" do
    requester = users(:subscribed)
    other_project = projects(:one)
    other_project.update!(visibility: :public) # copy now requires the source to be non-private
    sign_out :user
    sign_in requester
    stub_build_server do
      assert_difference("Project.count", 1) do
        post copy_project_url(other_project)
      end
    end
    copied = Project.find_by!(title: "Copy of #{other_project.title}", user: requester)
    assert_redirected_to project_path(copied)
  end

  test "copy duplicates divisions from the source project" do
    subbed_user = users(:subscribed)
    @project.update!(visibility: :public) # copy now requires the source to be non-private
    sign_out :user
    sign_in subbed_user
    stub_build_server do
      post copy_project_url(@project)
    end
    copy = Project.find_by!(title: "Copy of #{@project.title}", user: subbed_user)
    assert_equal @project.divisions.count, copy.divisions.count
  end

  test "copy gives the duplicated project its own independent assets" do
    subbed_user = users(:subscribed)
    @project.update!(visibility: :public) # copy now requires the source to be non-private
    sign_out :user
    sign_in subbed_user
    stub_build_server do
      post copy_project_url(@project)
    end
    copy = Project.find_by!(title: "Copy of #{@project.title}", user: subbed_user)
    assert_equal @project.assets.count, copy.assets.count
    copy.assets.each do |copied_asset|
      original_asset = @project.assets.find_by!(ref: copied_asset.ref)
      assert_not_equal original_asset.id, copied_asset.id
    end
  end

  test "copy allows basic requester when source owner is subscribed" do
    owner = users(:subscribed)
    requester = users(:two)
    other_project = projects(:one)
    other_project.update_column(:user_id, owner.id)
    other_project.update!(visibility: :public) # copy now requires the source to be non-private

    sign_out :user
    sign_in requester

    assert_difference("Project.count", 1) do
      post copy_project_url(other_project)
    end

    copied = Project.find_by!(title: "Copy of #{other_project.title}", user: requester)
    assert_redirected_to project_path(copied)
  end

  test "copy fails gracefully (not a 500) when it would exceed the requester's asset quota" do
    requester = users(:two)
    own_project = projects(:two) # requester's own project, padded up to their quota
    remaining = requester.asset_quota - requester.assets.count
    remaining.times { |n| own_project.assets.create!(ref: "pad-#{n}", kind: :authored_asset, title: "Pad #{n}") }
    @project.update!(visibility: :public) # copy now requires the source to be non-private

    sign_out :user
    sign_in requester

    assert_no_difference("Project.count") do
      post copy_project_url(@project) # projects(:one), carries 2 assets to copy in
    end

    assert_redirected_to projects_path
    assert_match(/asset limit/i, flash[:alert])
  end

  test "copy is denied for a signed-in non-owner, non-collaborator on a private project" do
    assert @project.private_visibility?
    sign_out :user
    sign_in users(:subscribed)

    assert_no_difference("Project.count") do
      post copy_project_url(@project)
    end

    assert_redirected_to projects_path
    assert flash[:alert].present?
  end

  test "preview is accessible without authentication" do
    sign_out :user  # sign out
    stub_preview_server do
      post preview_project_url(@project), params: { source: "<section><title>Test</title></section>", title: "Test" }
    end
    assert_response :success
  end

  test "preview returns build server response body" do
    expected_body = "<html><body><p>Hello World</p></body></html>"
    stub_preview_server(body: expected_body) do
      post preview_project_url(@project), params: { source: "<section/>", title: "Test" }
    end
    assert_response :success
    assert_includes response.body, "Hello World"
  end

  # The build server takes `target` as an *optional* override and otherwise
  # detects the conversion from the source. That makes forwarding junk strictly
  # worse than forwarding nothing, so the action filters rather than passes through.
  test "preview forwards a recognised target to the build server" do
    assert_equal "revealjs",
                 captured_preview_body(target: "revealjs")["target"]
    assert_equal "html", captured_preview_body(target: "html")["target"]
  end

  test "preview drops an unrecognised target instead of forwarding it" do
    assert_nil captured_preview_body(target: "slides")["target"]
    assert_nil captured_preview_body(target: "; rm -rf /")["target"]
  end

  # /tryit/preview shares this action and posts no target, which is the reason
  # the parameter has to stay optional rather than defaulting to "html".
  test "preview omits target entirely when none is posted" do
    body = captured_preview_body
    assert_nil body["target"]
    assert_equal "<section/>", body["source"]
  end

  test "preview with no project_id renders the build server response with no base tag" do
    stub_preview_server(body: "<html><body>stub</body></html>") do
      post preview_project_url(@project), params: { source: "<section/>", title: "Test" }
    end
    assert_response :success
    assert_no_match(/<base\b/, response.body)
    assert_equal "<html><body>stub</body></html>", response.body.sub(PREVIEW_GUARD_TAG, "")
  end

  # The built page renders on this origin, in the editor's preview frame, so nothing an
  # author wrote may get to run script in it -- and a `javascript:` address is a script
  # (MathJax's \href makes a formula that runs one when clicked). The guard that stops
  # it has to be the first script the page runs: it works by being there before the
  # page configures MathJax. See ProjectsController#guard_preview_page.
  test "preview puts the guard first in the built page's head, ahead of its own scripts" do
    built = '<!DOCTYPE html><html lang="en-US"><head xmlns:og="http://ogp.me/ns#"><title>T</title>' \
            '<script type="module">startMathJax({});</script></head><body><p>Hello</p></body></html>'
    stub_preview_server(body: built) do
      post preview_project_url(@project), params: { source: "<section/>", title: "Test" }
    end

    assert_response :success
    guard = response.body[PREVIEW_GUARD_TAG]
    assert guard, "the built page has no guard"
    assert_equal '<!DOCTYPE html><html lang="en-US"><head xmlns:og="http://ogp.me/ns#">',
                 response.body[0, response.body.index(guard)]
    assert_equal built, response.body.sub(guard, "")

    # A file of its own, run as the parser reaches it: a module or a deferred script
    # would run after the page had set MathJax up.
    assert_match %r{\A<script src="/assets/preview_guard-[^"]+\.js"}, guard
    assert_no_match(/defer|async|type=/, guard)
  end

  test "preview guards a page with no head, without pushing a doctype out of first place" do
    stub_preview_server(body: "<!DOCTYPE html><p>Hello</p>") do
      post preview_project_url(@project), params: { source: "<section/>", title: "Test" }
    end
    assert_match(/\A<!DOCTYPE html><script [^>]*data-ptx-preview-guard/, response.body)

    stub_preview_server(body: "<p>Hello</p>") do
      post preview_project_url(@project), params: { source: "<section/>", title: "Test" }
    end
    assert_match(/\A<script [^>]*data-ptx-preview-guard/, response.body)
  end

  # The anonymous editor posts to the same action, and its page is on this origin too.
  # The engines that draw images in the browser need no account, so the anonymous
  # editor is handed the same ones a signed-in author's is.
  test "tryit gives the anonymous editor the browser's image engines" do
    sign_out @user
    get tryit_url

    assert_response :success
    editor = css_select("[data-controller=tryit]").sole
    assert_match(/prefigure_worker/, editor["data-tryit-prefigure-worker-url-value"])
    assert_match(/tikz_worker/, editor["data-tryit-tikz-worker-url-value"])
    assert_equal %w[ prefig_wasm.js prefig_wasm_bg.wasm prefigure_braille.js ],
      JSON.parse(editor["data-tryit-prefigure-asset-urls-value"]).keys
  end

  test "tryit's title is that of the document it opens" do
    project = Project.tryit
    assert_equal project.divisions.find(&:is_root).title, project.title
  end

  test "tryit's preview is guarded as a project's is" do
    sign_out @user
    stub_preview_server(body: "<html><head></head><body>stub</body></html>") do
      post tryit_preview_url, params: { source: "<section/>", title: "Test" }
    end

    assert_response :success
    assert_match PREVIEW_GUARD_TAG, response.body
  end

  test "preview leaves an empty answer from the build server empty" do
    stub_preview_server(body: "") do
      post preview_project_url(@project), params: { source: "<section/>", title: "Test" }
    end

    assert_equal "", response.body
  end

  # "icon" is an ordinary ref now: nothing stands in for a project that has no such asset.
  test "an icon the project does not have is not found" do
    sign_out @user
    get "/projects/#{@project.id}/share/external/icon.svg"

    assert_response :not_found
  end

  test "preview returns bad_gateway when build server connection fails" do
    stub_preview_server(raise_error: Errno::ECONNREFUSED.new) do
      post preview_project_url(@project), params: { source: "<section/>", title: "Test" }
    end
    assert_response :bad_gateway
  end

  test "preview returns gateway_timeout when build server times out" do
    stub_preview_server(raise_error: Net::ReadTimeout.new) do
      post preview_project_url(@project), params: { source: "<section/>", title: "Test" }
    end
    assert_response :gateway_timeout
  end

  # --- Docinfo ---

  test "should update docinfo" do
    custom_docinfo = "<docinfo><macros>\\newcommand{\\N}{\\mathbb{N}}</macros></docinfo>"
    patch project_url(@project), params: { project: { docinfo: custom_docinfo } }, as: :json
    assert_response :ok
    assert_equal custom_docinfo, @project.reload.docinfo
  end

  # --- JSON API (used by the javascript editor) ---

  test "should get project as json" do
    get project_url(@project, format: :json)
    assert_response :success
    json = response.parsed_body
    assert_includes json.keys, "title"
    assert_includes json.keys, "docinfo"
    assert_includes json.keys, "use_common_docinfo"
    assert_includes json.keys, "common_docinfo"
    # The assembled document is deliberately absent: it is derived from the
    # divisions below it, and the server builds it at build time rather than
    # storing a copy the browser keeps overwriting (see SourceAssembler).
    assert_not_includes json.keys, "pretext_source"
  end

  test "json includes docinfo value" do
    expected_docinfo = "<docinfo><macros>\\newcommand{\\R}{\\mathbb{R}}</macros></docinfo>"
    @project.update_column(:docinfo, expected_docinfo)
    get project_url(@project, format: :json)
    json = response.parsed_body
    assert_equal expected_docinfo, json["docinfo"]
  end

  test "should update project via json" do
    stub_build_server do
      patch project_url(@project),
        params: {
          project: {
            title: "API Title",
            docinfo: "<docinfo/>",
            use_common_docinfo: true
          }
        },
        as: :json
    end
    assert_response :success
    json = response.parsed_body
    assert_equal "API Title", json["title"]
    assert_equal "API Title", @project.reload.title
    assert_equal "<docinfo/>", @project.docinfo
    assert_equal true, @project.use_common_docinfo
  end

  test "json includes user common_docinfo and project use_common_docinfo" do
    @project.user.update_column(:common_docinfo, "<docinfo><macros>\\newcommand{\\R}{\\mathbb{R}}</macros></docinfo>")
    @project.update_column(:use_common_docinfo, true)

    get project_url(@project, format: :json)
    json = response.parsed_body

    assert_equal true, json["use_common_docinfo"]
    assert_equal "<docinfo><macros>\\newcommand{\\R}{\\mathbb{R}}</macros></docinfo>", json["common_docinfo"]
  end

  test "non-owner cannot get project json" do
    other_project = projects(:two)
    get project_url(other_project, format: :json)
    assert_response 403
  end

  test "non-owner cannot update project via json" do
    other_project = projects(:two)
    patch project_url(other_project),
      params: { project: { title: "Stolen" } },
      as: :json
    assert_response 403
    assert_not_equal "Stolen", other_project.reload.title
  end

  test "unauthenticated user cannot get project json" do
    sign_out :user
    get project_url(@project, format: :json)
    assert_response :unauthorized
  end

  # --- Templates ---

  test "index lists the current user's template projects, badged as templates" do
    Project.create!(user: @user, title: "A Uniquely Named Template", is_template: true)
    get projects_url
    assert_response :success
    # A template stays in its owner's list so they can still edit it...
    assert_includes response.body, "A Uniquely Named Template"
    # ...but is clearly marked, so they know edits affect what new users start from.
    assert_includes response.body, "Template"
    assert_includes response.body, "Edit with care"
  end

  test "create_from_template duplicates a flagged template into the current user's account" do
    template = projects(:template)

    stub_build_server do
      assert_difference("Project.count", 1) do
        post create_from_template_projects_url(template_id: template.id)
      end
    end

    copy = Project.find_by!(title: "Calc Template (generated from template)", user: @user)
    assert_not copy.is_template?
    assert_equal template.divisions.count, copy.divisions.count
    assert_redirected_to edit_project_url(copy)
  end

  test "a failed empty-document create still renders the chooser with its template list" do
    # An invalid division (blank ref) forces the validation re-render path, which
    # must still set @templates so the template dialog renders without error.
    assert_no_difference("Project.count") do
      post projects_url, params: {
        project: { title: "X", divisions_attributes: { "0" => { is_root: "true", ref: "", source_format: "pretext" } } }
      }
    end
    assert_response :unprocessable_entity
    assert_includes response.body, "Start project from template"
  end

  test "create_from_template refuses a project that is not a template" do
    non_template = projects(:two)
    assert_no_difference("Project.count") do
      post create_from_template_projects_url(template_id: non_template.id)
    end
    assert_response :not_found
  end

  # --- Import ---

  test "create_from_import builds a project from the import payload posted as json" do
    bytes = file_fixture("test_image.png").binread

    assert_difference("Project.count", 1) do
      post create_from_import_projects_url,
        params: {
          project: {
            title: "Imported Book",
            docinfo: "<docinfo/>",
            document_type: "article",
            divisions_attributes: [
              { ref: "document", source_format: "pretext", source: "<article><title>Imported</title></article>", is_root: true }
            ],
            assets_attributes: [
              { ref: "fig-one", kind: "file", title: "fig.png", short_description: "fig.png",
                file: { filename: "fig.png", content_type: "image/png", data: Base64.strict_encode64(bytes) } }
            ]
          }
        },
        as: :json
    end

    assert_response :created
    project = Project.find_by!(title: "Imported Book", user: @user)
    assert project.root_division.present?
    assert_equal "<docinfo/>", project.docinfo

    asset = project.assets.sole
    assert asset.file_attached?
    assert_equal "fig.png", asset.file.filename.to_s
    assert_equal "image/png", asset.file.content_type
    # The base64 round-trip must reproduce the original bytes exactly.
    assert_equal bytes, asset.file.download

    assert_equal edit_project_path(project), response.parsed_body["project_url"]
  end

  test "create_from_import takes a file asset's description and a drawn picture's source" do
    bytes = file_fixture("test_image.png").binread

    post create_from_import_projects_url,
      params: {
        project: {
          title: "Imported Pictures",
          document_type: "article",
          divisions_attributes: [
            { ref: "document", source_format: "pretext", is_root: true, division_type: "article",
              source: '<plus:image ref="axes"/><plus:image ref="plot"/>' }
          ],
          assets_attributes: [
            { ref: "axes", kind: "authored", title: "axes", source_format: "tikz",
              source: "\\begin{tikzpicture}\n  \\draw (0,0) -- (1,0);\n\\end{tikzpicture}",
              short_description: "Two axes." },
            { ref: "plot", kind: "file", title: "plot.png", short_description: "A rising curve.",
              source: "<description><p>The curve rises.</p></description>",
              file: { filename: "plot.png", content_type: "image/png", data: Base64.strict_encode64(bytes) } }
          ]
        }
      },
      as: :json

    assert_response :created
    project = Project.find_by!(title: "Imported Pictures", user: @user)

    drawn = project.assets.find_by!(ref: "axes")
    assert drawn.generated_asset?
    assert_equal "tikz", drawn.source_format
    assert_equal "\\begin{tikzpicture}\n  \\draw (0,0) -- (1,0);\n\\end{tikzpicture}", drawn.source
    assert_equal "Two axes.", drawn.short_description
    assert_not drawn.file_attached?

    file = project.assets.find_by!(ref: "plot")
    assert file.file_asset?
    assert file.file_attached?
    assert_equal "A rising curve.", file.short_description
    assert_equal "<description><p>The curve rises.</p></description>", file.source
    assert_equal 0, response.parsed_body["skipped_assets"]
  end

  test "create_from_import leaves out the assets past the account's limit and says so" do
    bytes = Base64.strict_encode64(file_fixture("test_image.png").binread)
    @user.update!(admin: false)
    room = 2
    filler = @user.projects.create!(title: "Filler")
    (@user.asset_quota - @user.assets.count - room).times do |i|
      filler.assets.create!(kind: "authored_asset", ref: "filler-#{i}", title: "filler", source: "<p/>")
    end
    assert_equal room, @user.remaining_asset_quota

    # Four assets for two places: the wizard's count of the room was stale.
    assert_difference -> { @user.assets.count }, room do
      post create_from_import_projects_url,
        params: {
          project: {
            title: "Crowded",
            document_type: "article",
            divisions_attributes: [
              { ref: "document", source_format: "pretext", is_root: true, division_type: "article",
                source: '<plus:image ref="drawn"/><plus:image ref="a"/><plus:image ref="b"/><plus:image ref="c"/>' }
            ],
            assets_attributes: [
              { ref: "drawn", kind: "authored", title: "drawn", source_format: "tikz", source: "\\draw (0,0);" },
              *%w[ a b c ].map do |ref|
                { ref: ref, kind: "file", title: "#{ref}.png",
                  file: { filename: "#{ref}.png", content_type: "image/png", data: bytes } }
              end
            ]
          }
        },
        as: :json
    end

    assert_response :created
    project = Project.find_by!(title: "Crowded", user: @user)
    # From the front: the drawn picture exists nowhere but its asset.
    assert_equal %w[ a drawn ], project.assets.pluck(:ref).sort
    assert_includes project.root_division.source, '<plus:image ref="c"/>'
    assert_equal 2, response.parsed_body["skipped_assets"]
  end

  test "create_from_import keeps files ahead of uploaded images when there is not room for both" do
    bytes = Base64.strict_encode64(file_fixture("test_image.png").binread)
    @user.update!(admin: false)
    filler = @user.projects.create!(title: "Filler")
    (@user.remaining_asset_quota - 3).times do |i|
      filler.files.create!(path: "filler/part-#{i}.js", source: "")
    end

    post create_from_import_projects_url,
      params: {
        project: {
          title: "Crowded",
          document_type: "article",
          divisions_attributes: [
            { ref: "document", source_format: "pretext", is_root: true, division_type: "article", source: "<p/>" }
          ],
          assets_attributes: [
            { ref: "photo", kind: "file", title: "photo.png",
              file: { filename: "photo.png", content_type: "image/png", data: bytes } },
            { ref: "drawn", kind: "authored", title: "drawn", source_format: "tikz", source: "\\draw (0,0);" }
          ],
          files_attributes: [
            { ref: "iris", title: "Iris", path: "data/iris.csv", source: "a,b\n" },
            { path: "dots/main.js", source: "draw();" }
          ]
        }
      },
      as: :json

    assert_response :created
    project = Project.find_by!(title: "Crowded", user: @user)
    assert_equal %w[ drawn ], project.assets.pluck(:ref)
    assert_equal %w[ data/iris.csv dots/main.js ], project.files.pluck(:path).sort
    assert_equal "Iris", project.files.find_by!(ref: "iris").title
    assert_equal 1, response.parsed_body["skipped_assets"]
  end

  test "the import wizard is told how many assets the account has room for" do
    @user.update!(admin: false)
    get new_project_url
    assert_select "[data-controller=import][data-import-asset-limit-value=?]", @user.remaining_asset_quota.to_s

    @user.update!(admin: true)
    get new_project_url
    assert_select "[data-controller=import]"
    assert_select "[data-import-asset-limit-value]", count: 0
  end

  test "create_from_import handles a multi-division book payload" do
    # Shape produced by @pretextbook/import for a LaTeX book: a root division
    # holding <plus:chapter ref="..."/> placeholders plus one row per chapter.
    assert_difference("Project.count", 1) do
      post create_from_import_projects_url,
        params: {
          project: {
            title: "A Real Book",
            docinfo: "",
            document_type: "book",
            divisions_attributes: [
              { ref: "document", source_format: "pretext", is_root: true,
                source: %(<book xml:id="document"><title>A Real Book</title><plus:chapter ref="ch-01"/><plus:chapter ref="ch-02"/></book>) },
              { ref: "ch-01", source_format: "pretext", is_root: false,
                source: %(<chapter xml:id="ch-01"><title>Alpha</title></chapter>) },
              { ref: "ch-02", source_format: "pretext", is_root: false,
                source: %(<chapter xml:id="ch-02"><title>Beta</title></chapter>) }
            ],
            assets_attributes: []
          }
        },
        as: :json
    end

    assert_response :created
    project = Project.find_by!(title: "A Real Book", user: @user)
    assert project.book_document_type?
    assert_equal 3, project.divisions.count
    assert_equal 1, project.divisions.where(is_root: true).count
    assert_equal "document", project.root_division.ref
    assert_equal %w[ch-01 ch-02], project.divisions.where(is_root: false).order(:ref).pluck(:ref)
    # An empty docinfo from the importer falls back to the app default.
    assert_equal Project.default_docinfo, project.docinfo
  end

  test "create_from_import builds a slideshow project from a slideshow payload" do
    # Shapes produced by @pretextbook/import for a deck, as the import wizard
    # serializes them (app/javascript/controllers/react/importEngines.js): the
    # same deck as PreTeXt, as LaTeX (beamer frames) and as Markdown. The
    # JavaScript half of this is test/javascript/import_slideshow_test.mjs.
    decks = {
      "pretext" => %(<slideshow xml:id="document"><title>Deck</title><slide><title>One</title><p>Hi</p></slide></slideshow>),
      "latex" => "\\slideshow{Deck}\\label{document}\n\\begin{frame}{One}\nHi\n\\end{frame}",
      "markdown" => "---\ndivision: slideshow\nid: document\ntitle: Deck\n---\n\n## One\n\nHi"
    }

    decks.each do |format, source|
      assert_difference("Project.count", 1, format) do
        post create_from_import_projects_url,
          params: {
            project: {
              title: "Deck #{format}",
              docinfo: "",
              document_type: "slideshow",
              divisions_attributes: [
                { ref: "document", source_format: format, is_root: true, source: source }
              ],
              assets_attributes: []
            }
          },
          as: :json
      end

      assert_response :created, format
      project = Project.find_by!(title: "Deck #{format}", user: @user)
      assert project.slideshow_document_type?, format
      assert_equal source, project.root_division.source, format
      assert_equal format, project.root_division.source_format
      assert_equal [ "revealjs" ], project.targets.map(&:kind), "#{format}: a deck's default target is the slides"
    end
  end

  test "create_from_import requires authentication" do
    sign_out :user
    assert_no_difference("Project.count") do
      post create_from_import_projects_url, params: { project: { title: "Nope" } }
    end
    assert_redirected_to new_user_session_path
  end

  # ── #pandoc: proxy to the lite build server's conversion endpoint ──────────
  #
  # The action exists to keep the shared build token off the client, so most of
  # what is worth asserting is about the request that leaves this server and the
  # response that comes back unmangled -- not about pandoc itself.

  test "pandoc sends the build token the client never has" do
    assert_match(/name="token"\r\n\r\ntest-preview-build-token/, captured_pandoc_request)
  end

  test "pandoc forwards the uploaded file under its own name" do
    request = captured_pandoc_request

    assert_match(/name="file"; filename="import_sample.md"/, request)
    assert_includes request, "A Sample Document"
  end

  test "pandoc forwards the reader and standalone flag chosen by the wizard" do
    request = captured_pandoc_request(from: "docx", standalone: "yes")

    assert_match(/name="from"\r\n\r\ndocx/, request)
    assert_match(/name="standalone"\r\n\r\nyes/, request)
  end

  test "pandoc omits from and standalone when the client sends neither" do
    request = captured_pandoc_request

    assert_no_match(/name="from"/, request)
    assert_no_match(/name="standalone"/, request)
  end

  test "pandoc returns the converted source on success" do
    stub_pandoc_server(body: "<pretext><article><p>Hi</p></article></pretext>") do
      post pandoc_projects_url, params: { file: pandoc_upload }
    end

    assert_response :success
    assert_equal "<pretext><article><p>Hi</p></article></pretext>", response.body
  end

  # The wizard words every failure differently for the author
  # (`describeRemotePandocFailure`), so the status may not be flattened on the
  # way back. The body -- pandoc's own stderr, for a 422 -- goes to the log
  # instead, since the wizard would quote it to the author verbatim.
  test "pandoc passes a conversion failure's status through, and logs its stderr" do
    stderr = "<h2>Pandoc conversion failed</h2><pre>Could not parse line 3</pre>"
    stub_pandoc_server(body: stderr, code: "422") do
      post pandoc_projects_url, params: { file: pandoc_upload }
    end

    assert_response :unprocessable_entity
    assert_empty response.body
  end

  test "pandoc passes a missing-writer failure through as 503" do
    stub_pandoc_server(body: "PreTeXt writer unavailable on this server", code: "503") do
      post pandoc_projects_url, params: { file: pandoc_upload }
    end

    assert_response :service_unavailable
  end

  # Whatever the body was upstream, it comes back as characters rather than as
  # markup a browser might render on this origin.
  test "pandoc never returns its response as html" do
    stub_pandoc_server(body: "<script>alert(1)</script>") do
      post pandoc_projects_url, params: { file: pandoc_upload }
    end

    assert_equal "text/plain", response.media_type
  end

  test "pandoc rejects an oversized upload without calling the build server" do
    Tempfile.create([ "oversized", ".md" ]) do |file|
      file.write("#" * (ProjectsController::PANDOC_MAX_UPLOAD_BYTES + 1))
      file.flush

      Net::HTTP.stub(:start, ->(*_args, **_kw) { flunk "should not reach the build server" }) do
        post pandoc_projects_url,
             params: { file: Rack::Test::UploadedFile.new(file.path, "text/markdown") }
      end
    end

    assert_response :content_too_large
  end

  test "pandoc rejects a request with no file" do
    Net::HTTP.stub(:start, ->(*_args, **_kw) { flunk "should not reach the build server" }) do
      post pandoc_projects_url, params: { from: "docx" }
    end

    assert_response :bad_request
  end

  test "pandoc answers 504 when the build server outruns the read timeout" do
    Net::HTTP.stub(:start, ->(*_args, **_kw) { raise Net::ReadTimeout }) do
      post pandoc_projects_url, params: { file: pandoc_upload }
    end

    assert_response :gateway_timeout
  end

  test "pandoc answers 502 when the build server cannot be reached" do
    Net::HTTP.stub(:start, ->(*_args, **_kw) { raise SocketError }) do
      post pandoc_projects_url, params: { file: pandoc_upload }
    end

    assert_response :bad_gateway
  end

  test "pandoc requires authentication" do
    sign_out :user
    Net::HTTP.stub(:start, ->(*_args, **_kw) { flunk "should not reach the build server" }) do
      post pandoc_projects_url, params: { file: pandoc_upload }
    end

    assert_redirected_to new_user_session_path
  end

  # ── #github_archive: proxy for the import wizard's "From GitHub" tab ───────
  #
  # The fetcher has its own tests; these are about the wire format the wizard
  # (@pretextbook/import's `fetchGithubArchive`) reads: a JSON `{ url }` in,
  # the ZIP or a JSON `{ error }` out.

  GITHUB_ARCHIVE_URL = "https://codeload.github.com/PreTeXtBook/pretext/zip/HEAD".freeze

  test "github_archive answers with the downloaded zip" do
    fetched = nil
    fetcher = ->(url) { fetched = url; "PK\x03\x04zip bytes" }
    GithubArchiveFetcher.stub(:call, fetcher) do
      post github_archive_projects_url, params: { url: GITHUB_ARCHIVE_URL }, as: :json
    end

    assert_response :success
    assert_equal GITHUB_ARCHIVE_URL, fetched
    assert_equal "application/zip", response.media_type
    assert_equal "PK\x03\x04zip bytes", response.body
  end

  test "github_archive answers a refused download with an error the wizard shows" do
    post github_archive_projects_url, params: { url: "https://example.com/repo.zip" }, as: :json

    assert_response :unprocessable_entity
    assert_equal "That isn't a GitHub repository download.", response.parsed_body["error"]
  end

  # An `error` here would replace the wizard's own 404 message, which explains
  # how to import a branch whose name contains "/".
  test "github_archive passes on a missing repository as a bare 404" do
    fetcher = ->(*) { raise GithubArchiveFetcher::NotFoundError, GithubArchiveFetcher::NOT_FOUND }
    GithubArchiveFetcher.stub(:call, fetcher) do
      post github_archive_projects_url, params: { url: GITHUB_ARCHIVE_URL }, as: :json
    end

    assert_response :not_found
    assert_empty response.body
  end

  test "github_archive requires authentication" do
    sign_out :user
    GithubArchiveFetcher.stub(:call, ->(*) { flunk "should not download" }) do
      post github_archive_projects_url, params: { url: GITHUB_ARCHIVE_URL }, as: :json
    end

    assert_response :unauthorized
  end

  # ── #import_share: a pandoc conversion the author shared from the editor ───

  test "import_share mails the file and what it converted to" do
    perform_enqueued_jobs do
      post import_share_projects_url, params: {
        file: pandoc_upload,
        engine: "Pandoc",
        context: "Editor import dialog",
        pretext: "<pretext><article><p>Hi</p></article></pretext>",
        project_url: "https://pretext.plus/projects/1"
      }
    end

    assert_response :accepted
    mail = ActionMailer::Base.deliveries.last
    assert_equal [ "feedback@pretext.plus" ], mail.to
    assert_equal "PreTeXt.Plus import conversion: import_sample.md", mail.subject
    original = mail.attachments["import_sample.md"]
    assert_includes original.decoded, "A Sample Document"
    assert_equal "<pretext><article><p>Hi</p></article></pretext>",
                 mail.attachments["import_sample.ptx"].decoded
    assert_includes mail.text_part.decoded, @user.email
    assert_includes mail.text_part.decoded, "https://pretext.plus/projects/1"
    assert_includes mail.text_part.decoded, "Shared from: Editor import dialog"
  end

  # The wizard shares before any project exists, so there is no link to send.
  test "import_share mails a share from the new-project wizard without a project link" do
    perform_enqueued_jobs do
      post import_share_projects_url, params: {
        file: pandoc_upload, engine: "Pandoc", context: "New project import", pretext: "<pretext/>"
      }
    end

    assert_response :accepted
    text = ActionMailer::Base.deliveries.last.text_part.decoded
    assert_includes text, "Shared from: New project import"
    assert_not_includes text, "Project URL"
  end

  test "import_share mails a failed conversion with its error" do
    perform_enqueued_jobs do
      post import_share_projects_url, params: {
        file: pandoc_upload, engine: "Pandoc", error: "Pandoc could not read this file."
      }
    end

    mail = ActionMailer::Base.deliveries.last
    assert_equal "PreTeXt.Plus import failure: import_sample.md", mail.subject
    assert_includes mail.text_part.decoded, "Pandoc could not read this file."
    assert_includes mail.text_part.decoded, "Converted PreTeXt: none"
    assert_nil mail.attachments["import_sample.ptx"]
  end

  test "import_share names a file too large to attach instead of attaching it" do
    Tempfile.create([ "large", ".docx" ]) do |file|
      file.write("x" * (ProjectsController::IMPORT_SHARE_MAX_FILE_BYTES + 1))
      file.flush

      perform_enqueued_jobs do
        post import_share_projects_url, params: {
          file: Rack::Test::UploadedFile.new(file.path, "application/octet-stream"),
          engine: "Pandoc",
          pretext: "<pretext/>"
        }
      end
    end

    mail = ActionMailer::Base.deliveries.last
    assert_match(/too large to attach/, mail.text_part.decoded)
    assert_equal [ ".ptx" ], mail.attachments.reject(&:inline?).map { |a| File.extname(a.filename) }
  end

  test "import_share rejects a request with no file" do
    assert_no_enqueued_emails do
      post import_share_projects_url, params: { engine: "Pandoc", pretext: "<pretext/>" }
    end

    assert_response :bad_request
  end

  test "import_share requires authentication" do
    sign_out :user
    assert_no_enqueued_emails do
      post import_share_projects_url, params: { file: pandoc_upload, pretext: "<pretext/>" }
    end

    assert_redirected_to new_user_session_path
  end


  test "restore_backup creates a new private project owned by the restorer" do
    project = projects(:team)
    sign_in users(:subscribed)
    backup = ProjectBackup.new(project).rotate!

    assert_difference -> { Project.count }, 1 do
      post restore_backup_project_url(project, backup_id: backup.id)
    end
    restored = Project.where(user: users(:subscribed)).find_by("title LIKE ?", "%(restored from%")
    assert_redirected_to project_url(restored)
    assert restored.private_visibility?
    assert_not restored.backup?
    assert_equal backup.divisions.pluck(:ref).sort, restored.divisions.pluck(:ref).sort
  end

  test "restore_backup still works after the owner's subscription lapses" do
    @user.update!(admin: true)
    backup = ProjectBackup.new(@project).rotate!
    @user.update!(admin: false)

    assert_difference -> { Project.count }, 1 do
      post restore_backup_project_url(@project, backup_id: backup.id)
    end
  end

  test "restore_backup is denied to someone without access to the project" do
    project = projects(:team)
    backup = ProjectBackup.new(project).rotate!

    assert_no_difference -> { Project.unscoped.count } do
      post restore_backup_project_url(project, backup_id: backup.id)
    end
  end

  test "a backup cannot be opened as a project" do
    users(:one).update!(admin: true)
    backup = ProjectBackup.new(@project).rotate!
    users(:one).update!(admin: false)

    get project_url(backup)
    assert_response :not_found
  end

  test "dashboard lists backups for subscribers" do
    project = projects(:team)
    sign_in users(:subscribed)
    backup = ProjectBackup.new(project).rotate!

    get project_url(project)
    assert_response :success
    assert_select "form[action=?]", restore_backup_project_path(project, backup_id: backup.id)
  end

  test "dashboard offers backups to an unsubscribed owner" do
    get project_url(@project)
    assert_response :success
    assert_select "p", text: /Subscribe\s+to turn them on\./
  end

  private
    # POST to #preview and return the form body it sent *upstream*, parsed. The
    # shared stub only fakes a response; what matters here is the request, since
    # the whole point of the filter is what does and doesn't leave our server.
    def captured_preview_body(extra_params = {})
      captured = nil
      fake_response = Struct.new(:body).new("<html><body>stub</body></html>")
      fake_response.define_singleton_method(:code) { "200" }
      fake_http = Object.new
      fake_http.define_singleton_method(:request) do |req|
        captured = req.body
        fake_response
      end

      Net::HTTP.stub(:start, proc { |*_args, &blk| blk.call(fake_http) }) do
        post preview_project_url(@project),
             params: { source: "<section/>", title: "Test" }.merge(extra_params)
      end
      assert_response :success
      Rack::Utils.parse_nested_query(captured)
    end

    def pandoc_upload
      fixture_file_upload("import_sample.md", "text/markdown")
    end

    # Stub the build server for a #pandoc call, yielding to the test block.
    def stub_pandoc_server(body: "<pretext/>", code: "200", &test_block)
      response = Struct.new(:body).new(body)
      response.define_singleton_method(:code) { code }
      http = Object.new
      http.define_singleton_method(:request) { |_req| response }

      Net::HTTP.stub(:start, proc { |*_args, &http_block| http_block.call(http) }, &test_block)
    end

    # POST to #pandoc and return the request it actually wrote to the wire.
    #
    # `set_form` in multipart mode holds the fields as data and encodes them
    # only while writing to the socket, so there is no body to read off the
    # request object beforehand. Handing it a StringIO in place of a socket
    # yields the real encoded request -- boundaries, filenames and all -- which
    # is the half worth asserting on here: the build token is added on this side
    # and must never be expected from (or echoed back to) the browser.
    def captured_pandoc_request(extra_params = {})
      wire = StringIO.new
      response = Struct.new(:body).new("<pretext/>")
      response.define_singleton_method(:code) { "200" }
      http = Object.new
      http.define_singleton_method(:request) do |req|
        req.exec(wire, "1.1", "/pandoc/")
        response
      end

      Net::HTTP.stub(:start, proc { |*_args, &http_block| http_block.call(http) }) do
        post pandoc_projects_url, params: { file: pandoc_upload }.merge(extra_params)
      end
      assert_response :success
      wire.string
    end

  # --- Generated assets ---

  test "update creates a generated asset via a JSON assets_attributes entry" do
    assert_difference("@project.assets.count", 1) do
      patch project_url(@project, format: :json),
        params: { project: { assets_attributes: [ { ref: "graph", kind: "authored_asset", source_format: "prefigure",
                                                     title: "Graph", source: "<diagram/>" } ] } },
        as: :json
    end
    assert_response :success

    asset = @project.assets.find_by!(ref: "graph")
    assert asset.generated_asset?
    assert_equal "prefigure", asset.source_format
    json = response.parsed_body["assets"].find { |a| a["ref"] == "graph" }
    assert_equal "prefigure", json["source_format"]
    assert_equal false, json["preview_current"]
  end

  # The editor renders in the browser and hands the picture back with the digest of
  # what it rendered, through the same multipart entry an upload uses.
  test "update stores a generated asset's rendered picture and reports it current" do
    asset = @project.assets.create!(kind: :authored_asset, source_format: "prefigure", ref: "graph", title: "Graph", source: "<diagram/>")
    digest = Digest::SHA256.hexdigest(asset.render_input)

    patch project_url(@project, format: :json), params: {
      project: { assets_attributes: [ {
        id: asset.id,
        preview_input_digest: digest,
        file: fixture_file_upload("test_diagram.svg", "image/svg+xml")
      } ] }
    }
    assert_response :success

    asset.reload
    assert asset.preview_current?
    json = response.parsed_body["assets"].find { |a| a["ref"] == "graph" }
    assert_equal true, json["preview_current"]
    assert_equal "/projects/#{@project.id}/external/graph.svg", json["path"]
  end

  # The live preview renders `<prefigure label="graph">` as an <img> of
  # generated/prefigure/graph.svg, relative to the editor page.
  test "generated_file redirects to a generated asset's stored picture, signed out too" do
    asset = @project.assets.create!(kind: :authored_asset, source_format: "prefigure", ref: "graph", title: "Graph",
                                    source: "<diagram/>", file: fixture_file_upload("test_diagram.svg", "image/svg+xml"))
    sign_out users(:one)

    get "/projects/#{@project.id}/generated/prefigure/graph.svg"

    assert_response :redirect
    assert_match %r{/rails/active_storage/}, response.location
    assert_equal generated_file_project_path(@project, element: "prefigure", ref: asset.ref, format: "svg"),
      "/projects/#{@project.id}/generated/prefigure/graph.svg"
  end

  test "generated_file redirects to the not-found image before the editor has rendered one" do
    @project.assets.create!(kind: :authored_asset, source_format: "prefigure", ref: "graph", title: "Graph", source: "<diagram/>")

    get "/projects/#{@project.id}/generated/prefigure/graph.svg"

    assert_response :redirect
    assert_match %r{/image-not-found\.svg\z}, response.location
  end

  test "generated_file serves a TikZ asset's picture at its latex-image path" do
    @project.assets.create!(kind: :authored_asset, source_format: "tikz", ref: "plot", title: "Plot", source: "\\tikz;",
                            file: fixture_file_upload("test_diagram.svg", "image/svg+xml"))

    get "/projects/#{@project.id}/generated/latex-image/plot.svg"
    assert_response :redirect
    get "/projects/#{@project.id}/generated/prefigure/plot.svg"
    assert_response :not_found
  end

  test "generated_file serves only a generated asset wrapped in that element" do
    @project.assets.create!(kind: :authored_asset, source_format: "prefigure", ref: "graph", title: "Graph", source: "<diagram/>")

    get "/projects/#{@project.id}/generated/latex-image/graph.svg"
    assert_response :not_found
    get "/projects/#{@project.id}/generated/prefigure/#{contents(:image_one).ref}.svg"
    assert_response :not_found
    get "/projects/#{@project.id}/generated/prefigure/#{contents(:authored_one).ref}.svg"
    assert_response :not_found
  end

  # /assets is cached for a year by URL, and a rebuilt engine keeps its filenames, so
  # the editor must be pointed at digested ones.
  test "edit hands the editor a digested URL for each PreFigure engine file, and for braille" do
    get edit_project_url(@project)
    assert_response :success

    urls = JSON.parse(css_select("[data-editor-prefigure-asset-urls-value]").first["data-editor-prefigure-asset-urls-value"])
    assert_equal %w[ prefig_wasm.js prefig_wasm_bg.wasm prefigure_braille.js ], urls.keys
    assert_match %r{\A/assets/prefigure/prefig_wasm-\h+\.js\z}, urls["prefig_wasm.js"]
    assert_match %r{\A/assets/prefigure/prefig_wasm_bg-\h+\.wasm\z}, urls["prefig_wasm_bg.wasm"]
    # The tactile output's braille translation, its own bundle (app/javascript/prefigure_braille.js).
    assert_match %r{\A/assets/prefigure_braille-\h+\.js\z}, urls["prefigure_braille.js"]
  end

  test "edit hands the editor the TikZ worker, and the engine's directory only once it has been fetched" do
    Dir.mktmpdir do |public_path|
      pin = JSON.parse(Rails.root.join("config/tikz_engine.json").read)
      engine = "engines/#{pin["name"]}-#{pin["version"]}/"
      Rails.stub(:public_path, Pathname(public_path)) do
        get edit_project_url(@project)
        assert_response :success
        assert_match %r{\A/assets/tikz_worker-\h+\.js\z}, css_select("[data-editor-tikz-worker-url-value]").first["data-editor-tikz-worker-url-value"]
        assert_equal "", css_select("[data-editor-tikz-engine-url-value]").first["data-editor-tikz-engine-url-value"]

        FileUtils.mkdir_p(File.join(public_path, engine))
        FileUtils.touch(File.join(public_path, engine, "index.js"))
        get edit_project_url(@project)
        assert_equal "/#{engine}", css_select("[data-editor-tikz-engine-url-value]").first["data-editor-tikz-engine-url-value"]
      end
    end
  end

  # The editor's live preview renders with the project's build settings: the account's
  # and the project's, resolved into the publication file a build would get.
  test "the editor's project JSON carries the resolved publication file" do
    user = users(:one)
    project = projects(:one)
    sign_in user
    user.update!(publication_settings: { "knowl_theorem" => "yes" })
    project.update!(publication_settings: { "division_numbering_level" => "0" })

    get project_url(project, format: :json)

    publication = response.parsed_body["publication"]
    assert_match(%r{<knowl theorem="yes"/>}, publication)
    assert_match(%r{<divisions level="0"/>}, publication)
    assert_no_match(/brandlogo/, publication, "the default logo is a file only a build archive holds")
  end

  test "dashboard shows the four most recently updated collections and a link to all" do
    names = %w[A B C D E].map { |n| @user.collections.create!(name: "Collection #{n}") }
    names.first.touch # now the most recent

    get projects_url

    section = "section[aria-labelledby=dashboard-collections-heading]"
    assert_select "#{section} a[href=?]", collections_path, text: "All collections →"
    links = css_select("#{section} a").map { |a| a["href"] } - [ collections_path ]
    assert_equal 4, links.size
    assert_equal collection_path(names.first), links.first
  end

  test "dashboard invites a first collection when there are none" do
    @user.collections.destroy_all
    get projects_url
    assert_select "a[href=?]", new_collection_path, text: "a collection"
  end

  test "project page offers collections to its owner only" do
    get project_url(@project)
    assert_select "form[action=?]", project_collections_path(@project) do
      assert_select "input[type=checkbox][value=?][checked]", collections(:one).id
      assert_select "input[type=checkbox][value=?]:not([checked])", collections(:public_one).id
    end

    sign_in users(:two) # collaborator
    get project_url(@project)
    assert_response :success
    assert_select "form[action=?]", project_collections_path(@project), count: 0
  end
end
