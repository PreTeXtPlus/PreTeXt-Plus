require "test_helper"

# The pages in a build where an author's script runs -- an interactive's page, or an
# HTML or SVG file of the author's -- on a site anyone may publish. None of them may send
# a reader's tab anywhere: opened on its own such a page is inert, and framed it is
# redirected to the frames origin and sandboxed there. The book's own pages are left
# alone. See ServesBuildFiles and docs/build-targets.md.
class AuthorPagesTest < ActionDispatch::IntegrationTest
  INTERACTIVE = "<html><body><script>top.location = 'https://phish.example/'</script></body></html>".freeze

  setup do
    @project = projects(:two)
    @target = targets(:two_web)
    @build = builds(:two) # the target's current_build
    @target.update!(published: true)
    attach("index.html", "<h1>Chapter One</h1>")
    attach("dots-if.html", INTERACTIVE)
    attach("external/login.html", "<form action='https://phish.example/'><input name='password'></form>")
    attach("external/figure.svg",
      "<svg xmlns='http://www.w3.org/2000/svg'><script>location = 'https://phish.example/'</script></svg>",
      "image/svg+xml")
    Rails.cache.clear

    host! "pub.example.com"
  end

  def attach(path, body, content_type = "text/html")
    file = @build.build_files.find_or_create_by!(relative_path: path)
    file.blob.attach(io: StringIO.new(body), filename: File.basename(path), content_type: content_type)
  end

  def page_url(path, host: "pub.example.com")
    published_file_url(@project, @target.slug, path, host: host)
  end

  # What the browser says it will do with the response.
  def as(destination)
    { "Sec-Fetch-Dest" => destination }
  end

  def with_frames_origin(options)
    config = Rails.application.config.x
    saved = config.frames_url_options
    config.frames_url_options = options
    yield
  ensure
    config.frames_url_options = saved
  end

  # Opened on its own: a link straight to it, the way a phishing email would send one.

  test "an interactive's page opened on its own is shown with nothing running" do
    get page_url("dots-if.html"), headers: as("document")

    assert_response :success
    assert_equal "sandbox", response.headers["Content-Security-Policy"]
    assert_match "top.location", response.body
  end

  test "so is a page of the author's in the external directory, an SVG included" do
    %w[ external/login.html external/figure.svg ].each do |path|
      get page_url(path), headers: as("document")

      assert_response :success, path
      assert_equal "sandbox", response.headers["Content-Security-Policy"], path
    end
    # Sent from here, not storage, which would not send the header.
    assert_equal "image/svg+xml", response.media_type
  end

  test "the book's own pages are untouched" do
    get page_url("index.html"), headers: as("document")

    assert_response :success
    assert_nil response.headers["Content-Security-Policy"]
    assert_no_match "Sec-Fetch-Dest", response.headers["Vary"].to_s
  end

  test "an SVG shown as a picture still comes from storage" do
    get page_url("external/figure.svg"), headers: as("image")

    assert_response :redirect
    assert_match %r{/rails/active_storage/}, response.location
    # The same URL is answered differently in a tab, so a cache must keep them apart.
    assert_match "Sec-Fetch-Dest", response.headers["Vary"]
  end

  test "a script reading an author page gets its text as before" do
    get page_url("external/login.html"), headers: as("empty")

    assert_response :success
    assert_nil response.headers["Content-Security-Policy"]
  end

  # Framed: the interactive in its book page.

  test "a framed interactive is sent to the frames origin, at the same path" do
    get page_url("dots-if.html"), headers: as("iframe")

    assert_redirected_to page_url("dots-if.html", host: "frames.example.com")
    assert_equal "no-store", response.headers["Cache-Control"]
  end

  test "a browser too old to say what it is loading gets the frame's answer" do
    get page_url("dots-if.html")

    assert_redirected_to page_url("dots-if.html", host: "frames.example.com")
  end

  test "the frames origin serves it sandboxed: its own origin, and no way to navigate the reader" do
    host! "frames.example.com"

    get page_url("dots-if.html", host: "frames.example.com"), headers: as("iframe")

    assert_response :success
    assert_match "top.location", response.body
    sandbox = response.headers["Content-Security-Policy"].split
    assert_equal "sandbox", sandbox.first
    assert_includes sandbox, "allow-scripts"
    assert_includes sandbox, "allow-same-origin"
    assert_empty sandbox.grep(/top-navigation/)
    assert_nil response.headers["X-Frame-Options"]
    assert_equal "noindex", response.headers["X-Robots-Tag"]
  end

  test "the frames origin serves what the page loads, as the published origin does" do
    attach("external/dots/main.js", "draw()", "text/javascript")
    host! "frames.example.com"

    get page_url("external/dots/main.js", host: "frames.example.com"), headers: as("script")

    assert_response :redirect
    assert_match %r{/rails/active_storage/}, response.location
  end

  test "opened on its own on the frames origin, an author page is inert there too" do
    host! "frames.example.com"

    get page_url("dots-if.html", host: "frames.example.com"), headers: as("document")

    assert_equal "sandbox", response.headers["Content-Security-Policy"]
  end

  test "nothing else answers on the frames origin" do
    host! "frames.example.com"

    get "/users/sign_in"
    assert_redirected_to "http://example.com/users/sign_in"
  end

  test "a private preview's interactive goes to the frames origin under the same token" do
    token = @build.preview_token
    pub = build_preview_url(@build, token, "dots-if.html")
    frames = build_preview_url(@build, token, "dots-if.html", host: "frames.example.com")

    get pub, headers: as("iframe")
    assert_redirected_to frames

    host! "frames.example.com"
    get frames, headers: as("iframe")

    assert_response :success
    assert_includes response.headers["Content-Security-Policy"].split, "allow-scripts"
    assert_nil response.headers["X-Frame-Options"]
    # The banner is the book page's, not each of its frames'.
    assert_no_match "private preview", response.body
  end

  test "until the frames origin exists, a framed interactive is served as it always was" do
    with_frames_origin(nil) do
      get page_url("dots-if.html"), headers: as("iframe")

      assert_response :success
      assert_nil response.headers["Content-Security-Policy"]

      # Opening one on its own is made inert all the same.
      get page_url("dots-if.html"), headers: as("document")
      assert_equal "sandbox", response.headers["Content-Security-Policy"]
    end
  end
end
