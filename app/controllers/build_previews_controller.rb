# An author's private preview of a build, on the published origin:
# /p/:build_id/:token/...
#
# A build's output is user-authored HTML and JavaScript, so it must not render on the
# origin that holds sessions -- and the author's own preview is no exception. The script
# in it may be a collaborator's, or belong to a project an admin was asked to look at,
# and on the app origin it would run with the viewer's session: read their projects,
# change their email. See PublishedController and docs/build-targets.md.
#
# This origin has no session to say who is asking, though. So BuildFilesController, on
# the app origin, answers that and redirects here with a signed token that expires
# (Build#preview_token); the token is the whole of the authorization. For as long as it
# lasts it works for anyone who has the link, which is why it is short-lived.
#
# A token that has expired, or was issued for another build, goes back to the app
# origin, which asks the session again and issues a fresh one -- so a preview left open
# past the token's life picks up at the next click instead of dead-ending. That cannot
# loop: the app origin either issues a token that verifies here or refuses outright.
class BuildPreviewsController < ApplicationController
  include ServesBuildFiles

  allow_unauthenticated_access

  def show
    build = Build.find_by_preview_token(params[:token])
    return redirect_to_app_origin unless build && build.id == params[:build_id]

    # A preview is not the published site, whatever the project's visibility.
    response.headers["X-Robots-Tag"] = "noindex"
    serve_build_file(build, params[:relative_path], manage_url: project_url(build.project, host: app_host))
  end

  private

    def redirect_to_app_origin
      redirect_to build_file_url(params[:build_id], params[:relative_path], host: app_host),
        status: :found, allow_other_host: true
    end

    # The mailer host is the one canonical hostname the app already relies on; the
    # routes send everything else on this origin there too.
    def app_host
      Rails.application.config.action_mailer.default_url_options[:host]
    end
end
