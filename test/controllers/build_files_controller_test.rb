require "test_helper"

# Owner-facing access to a build's output. Two things matter here. A build is
# user-authored HTML and JavaScript, so this origin -- the one that holds sessions --
# decides who may look and then hands the page to the published origin rather than
# rendering it (see BuildPreviewsController, and docs/build-targets.md). And a
# single-file output has to be downloadable *as itself*, since a PDF or a SCORM package
# is the artifact rather than a directory to browse.
class BuildFilesControllerTest < ActionDispatch::IntegrationTest
  setup do
    @user = users(:two)
    @build = builds(:two)
    sign_in @user
    Rails.cache.clear
  end

  def attach(path, body, content_type)
    file = @build.build_files.find_or_create_by!(relative_path: path)
    file.blob.attach(io: StringIO.new(body), filename: File.basename(path), content_type: content_type)
    file
  end

  # Asks this origin for a file the way the dashboard's links do, and follows it to
  # where the file is actually shown.
  def preview(path, **params)
    get build_file_url(@build, path, **params)
    assert_response :redirect
    follow_redirect!
  end

  # The security boundary. An author's script in a build must never run where the
  # session is, so the page is not in this response at all: only a redirect to the
  # published origin, carrying a token that stands in for the session just checked.
  test "html is handed to the published origin, never rendered on this one" do
    attach("index.html", "<html><head></head><body><h1>Chapter One</h1><script>window.authored = true</script></body></html>", "text/html")

    get build_file_url(@build, "index.html")

    assert_response :found
    assert_no_match "Chapter One", response.body
    location = URI.parse(response.location)
    assert_equal "pub.example.com", location.host
    assert_match %r{\A/p/#{@build.id}/[^/]+/index\.html\z}, location.path
    assert_equal "no-store", response.headers["Cache-Control"]

    follow_redirect!

    assert_response :success
    assert_equal "pub.example.com", request.host
    assert_match "Chapter One", response.body
  end

  test "a page deeper in the site keeps its path, so its relative links still resolve" do
    attach("chapters/one.html", "<html><head></head><body><h1>Chapter One</h1></body></html>", "text/html")

    get build_file_url(@build, "chapters/one.html")

    assert_match %r{\A/p/#{@build.id}/[^/]+/chapters/one\.html\z}, URI.parse(response.location).path
    follow_redirect!
    assert_match "Chapter One", response.body
  end

  # The private route is reached by author-only links, but the served page itself
  # carries no such indication -- so it has to say so, in case the tab is shared or
  # revisited later once the build is stale or the target is unpublished.
  test "html served privately carries a banner marking it a preview" do
    attach("index.html", "<html><head></head><body><h1>Chapter One</h1></body></html>", "text/html")

    preview "index.html"

    assert_response :success
    assert_match "Chapter One", response.body
    assert_match "This private preview", response.body
  end

  # The attribution is on every PreTeXt page served, not only public ones, and sits
  # alongside the preview banner rather than replacing it.
  test "a private preview of a PreTeXt page carries both the banner and the footer" do
    attach("index.html", "<html><head></head><body><h1>Chapter One</h1>" \
                         '<div id="ptx-page-footer" class="ptx-page-footer"></div></body></html>', "text/html")

    preview "index.html"

    assert_response :success
    assert_match "This private preview", response.body
    assert_match "This document was authored using", response.body
    assert_no_match "permanently published", response.body
  end

  # Development configures no published origin (Codespaces forwards exactly one host),
  # so there the page is served in place, as the public routes are.
  test "with no published origin configured, html is served in place" do
    attach("index.html", "<html><head></head><body><h1>Chapter One</h1></body></html>", "text/html")
    configured = Rails.application.config.x.published_url_options
    Rails.application.config.x.published_url_options = nil

    get build_file_url(@build, "index.html")

    assert_response :success
    assert_match "Chapter One", response.body
    assert_match "This private preview", response.body
  ensure
    Rails.application.config.x.published_url_options = configured
  end

  # What the dashboard's "Download" links to for anything that is not a site. Routed
  # through here rather than at the blob so rendering a row costs no extra query.
  test "an explicit attachment disposition hands over the file itself" do
    attach("print.pdf", "%PDF-1.4", "application/pdf")

    get build_file_url(@build, "print.pdf", disposition: "attachment")
    assert_response :redirect

    follow_redirect!

    assert_response :success
    assert_match(/\Aattachment/, response.headers["Content-Disposition"])
  end

  # An html artifact -- a reveal.js deck, or a page inside a package -- must still
  # download when asked, rather than taking the inline branch.
  test "attachment wins over the inline path for html" do
    attach("deck.html", "<html><head></head><body><h1>Slides</h1></body></html>", "text/html")

    get build_file_url(@build, "deck.html", disposition: "attachment")
    assert_response :redirect

    follow_redirect!

    assert_response :success
    assert_match(/\Aattachment/, response.headers["Content-Disposition"])
  end

  # The parameter selects between two fixed behaviours and is never passed through, so it
  # cannot be used to talk the app into an unexpected content type or disposition.
  test "an unrecognized disposition falls back to how the file is normally served" do
    attach("index.html", "<html><head></head><body><h1>Chapter One</h1></body></html>", "text/html")

    preview "index.html", disposition: "inline; filename=evil"

    assert_response :success
    assert_equal "text/html", response.media_type
    assert_match(/\Ainline\z/, response.headers["Content-Disposition"])
    assert_match "Chapter One", response.body
  end

  # An SVG referenced as an <img> inside built output (a diagram, a figure) has to
  # display, not download -- see ServesBuildFiles::INLINE_OVERRIDE_CONTENT_TYPES.
  test "svg is served inline so it displays as an image" do
    attach("figure.svg", File.read(Rails.root.join("test/fixtures/files/test_image.svg")), "image/svg+xml")

    preview "figure.svg"
    assert_response :redirect

    follow_redirect!
    # Test-only hop: the Disk service's URLs are on whichever host asked, and the
    # published origin sends everything but its own routes to the app. Production
    # storage is elsewhere.
    follow_redirect! if response.redirect?

    assert_response :success
    assert_equal "image/svg+xml", response.media_type
    assert_match(/\Ainline/, response.headers["Content-Disposition"])
  end

  test "a build's files stay login-only even when the target is published" do
    attach("index.html", "<html><head></head><body><h1>Chapter One</h1></body></html>", "text/html")
    targets(:two_web).update!(published: true)
    sign_out @user

    get build_file_url(@build, "index.html")

    assert_redirected_to new_user_session_url
    assert_no_match "Chapter One", response.body
  end

  # Ability lets everyone read a published target's current build, because that is what
  # the public route serves. This route is the authors' own, and must not inherit that:
  # it would let any account open any published build here, and it issues links that
  # outlive an unpublish by the life of their token.
  test "a published build is still not open to an account outside the project" do
    attach("index.html", "<html><head></head><body><h1>Chapter One</h1></body></html>", "text/html")
    targets(:two_web).update!(published: true)
    sign_out @user
    sign_in users(:one)

    get build_file_url(@build, "index.html")
    assert_redirected_to projects_url
    assert_no_match "Chapter One", response.body

    get build_zip_url(@build)
    assert_redirected_to projects_url
  end

  # A co-author can build, so they have to be able to look at what they built.
  test "a collaborator can preview the project's builds" do
    build = builds(:one) # project one, which user two collaborates on
    file = build.build_files.find_or_create_by!(relative_path: "index.html")
    file.blob.attach(io: StringIO.new("<html><head></head><body><h1>Shared Chapter</h1></body></html>"), filename: "index.html", content_type: "text/html")

    get build_file_url(build, "index.html")
    assert_response :found
    follow_redirect!

    assert_response :success
    assert_match "Shared Chapter", response.body
  end

  # What a site's "Download" links to: the whole output directory, zipped, rather than
  # a single build file.
  test "zip hands over the build's attached zip as an attachment" do
    @build.zip.attach(io: StringIO.new("PK\x03\x04"), filename: "site.zip", content_type: "application/zip")

    get build_zip_url(@build)
    assert_response :redirect

    follow_redirect!

    assert_response :success
    assert_match(/\Aattachment/, response.headers["Content-Disposition"])
  end

  test "zip 404s when the build has no zip attached" do
    get build_zip_url(@build)

    assert_response :not_found
  end
end
