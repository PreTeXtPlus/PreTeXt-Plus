# Owner-facing access to a build's output, addressed by build id. Used by "View" on the
# dashboard, which can reach any of a project's builds -- including superseded ones, so
# an author can check what an older build actually produced. The public route into the
# same files is PublishedController.
#
# This controller decides who may look; it does not show them the output. A build is
# user-authored HTML and JavaScript, and rendered here it would run with the viewer's
# session, so anything a browser would display is handed to the published origin
# instead (BuildPreviewsController).
class BuildFilesController < ApplicationController
  include ServesBuildFiles

  # Deliberately still login-only. Published output has its own public route; keeping
  # exactly one anonymous surface means unpublishing cannot be worked around by
  # addressing the build directly.
  before_action :load_and_authorize_build

  def show
    # Development configures no published origin (Codespaces forwards exactly one host)
    # and serves in place, as the public routes do there.
    origin = Rails.application.config.x.published_url_options.presence

    if origin && requested_disposition == "inline"
      # The token in this URL stands in for the session just checked, so the redirect
      # itself must not outlive it in a cache.
      response.headers["Cache-Control"] = "no-store"
      redirect_to build_preview_url(@build, @build.preview_token, params[:relative_path], **origin),
        status: :found, allow_other_host: true
    else
      # A download is handed over by storage as an attachment and renders nowhere, so it
      # needs no other origin.
      serve_build_file(@build, params[:relative_path], disposition: requested_disposition,
        manage_url: project_path(@build.project))
    end
  end

  # A site's "Download" is the whole output directory, zipped, rather than a single
  # build file -- see #show for that case. Its own action (rather than reusing #show)
  # since the zip is attached directly to the build, not stored as a BuildFile.
  def zip
    raise ActiveRecord::RecordNotFound unless @build.zip.attached?

    redirect_to_cdn_url @build.zip.url(disposition: "attachment")
  end

  private

    # Only "attachment" is honoured, and only as an exact match: anything else falls back
    # to how the file is normally served, so the parameter can never be used to change
    # the content type or disposition of a response into something unexpected.
    def requested_disposition
      params[:disposition] == "attachment" ? "attachment" : "inline"
    end

    # :preview, not :read. Ability grants :read on a published target's current build
    # to everyone, signed in or not, because that is what PublishedController serves;
    # asking for it here would let any account open any published build through this
    # route. No rule names :preview, so only the :manage rules match it -- the project's
    # owner, its collaborators and admins.
    def load_and_authorize_build
      @build = Build.find(params[:build_id])
      authorize! :preview, @build
    end
end
