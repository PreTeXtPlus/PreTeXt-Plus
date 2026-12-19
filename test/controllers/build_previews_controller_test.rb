require "test_helper"

# An author's private preview, on the published origin. Nobody is signed in there -- the
# session cookie never travels to it -- so everything here turns on the token in the
# path: what it opens, and what happens when it does not.
class BuildPreviewsControllerTest < ActionDispatch::IntegrationTest
  setup do
    @build = builds(:two)
    attach(@build, "index.html", "<html><head></head><body><h1>Chapter One</h1></body></html>")
    Rails.cache.clear

    host! "pub.example.com"
  end

  def attach(build, path, body, content_type = "text/html")
    file = build.build_files.find_or_create_by!(relative_path: path)
    file.blob.attach(io: StringIO.new(body), filename: File.basename(path), content_type: content_type)
    file
  end

  def app_origin_url(build, path)
    build_file_url(build, path, host: "example.com")
  end

  test "a token opens the build it was issued for, with no session at all" do
    get build_preview_url(@build, @build.preview_token, "index.html")

    assert_response :success
    assert_match "Chapter One", response.body
  end

  # The page is somebody's unpublished work: it says so, links back to the project on
  # the app origin (a relative link would land on this one), and stays out of search
  # results whatever the project's visibility.
  test "the page is marked as a private preview" do
    @build.project.update!(visibility: :public)

    get build_preview_url(@build, @build.preview_token, "index.html")

    assert_match "This private preview", response.body
    assert_select "a[href=?]", project_url(@build.project, host: "example.com"), text: "[Manage project]"
    assert_equal "noindex", response.headers["X-Robots-Tag"]
  end

  # Everything a page pulls in resolves under the same token, and anything that is not
  # html goes to storage as it does for a published site.
  test "the page's own files are served under the same token" do
    attach(@build, "external/figure.png", "PNG", "image/png")

    get build_preview_url(@build, @build.preview_token, "external/figure.png")

    assert_response :redirect
    follow_redirect!
    # Test-only hop: the Disk service's URLs are on whichever host asked, and this one
    # sends everything but its own routes to the app. Production storage is elsewhere.
    follow_redirect! if response.redirect?
    assert_response :success
    assert_equal "image/png", response.media_type
  end

  test "a file the build does not have is not found" do
    get build_preview_url(@build, @build.preview_token, "missing.html")

    assert_response :not_found
  end

  # The token is short-lived because it works for whoever holds the link. Once it has
  # run out the link is only as good as the session of whoever follows it: back to the
  # app origin, which checks that.
  test "an expired token goes back to the app origin to be checked again" do
    url = build_preview_url(@build, @build.preview_token, "index.html")

    travel Build::PREVIEW_TOKEN_TTL + 1.minute do
      get url
    end

    assert_redirected_to app_origin_url(@build, "index.html")
    assert_no_match "Chapter One", response.body
  end

  test "an author whose token expired gets a fresh one and lands on the same page" do
    url = build_preview_url(@build, @build.preview_token, "index.html")

    travel Build::PREVIEW_TOKEN_TTL + 1.minute do
      get url
      assert_redirected_to app_origin_url(@build, "index.html")

      # Signed in for the app origin's request only, which is where the session lives.
      sign_in users(:two)
      follow_redirect!
      assert_response :found
      assert_not_equal url, response.location, "the app origin must issue a new token, not send the old one back"

      follow_redirect!
      assert_response :success
      assert_equal "pub.example.com", request.host
      assert_match "Chapter One", response.body
    end
  end

  # Without this check one token would open every build: the path's build id is not
  # signed, only the token's is.
  test "a token does not open another build" do
    other = builds(:one)
    attach(other, "index.html", "<h1>Someone Else's Chapter</h1>")

    get build_preview_url(other, @build.preview_token, "index.html")

    assert_redirected_to app_origin_url(other, "index.html")
    assert_no_match "Someone Else", response.body
  end

  test "a token that was tampered with, or never was one, opens nothing" do
    token = @build.preview_token

    [ token.sub(/.\z/) { |last| last == "0" ? "1" : "0" }, "not-a-token" ].each do |forged|
      get build_preview_url(@build, forged, "index.html")

      assert_redirected_to app_origin_url(@build, "index.html")
      assert_no_match "Chapter One", response.body
    end
  end

  # signed_id is one verifier for the whole app. The purpose is what keeps a signed id
  # issued for something else from doubling as a preview link.
  test "a signed id issued for another purpose is not a preview token" do
    get build_preview_url(@build, @build.signed_id(expires_in: 1.hour), "index.html")

    assert_redirected_to app_origin_url(@build, "index.html")
  end

  # The other half of the boundary: the preview is not also reachable where sessions are.
  test "the preview route does not answer on the app origin" do
    host! "www.example.com"
    sign_in users(:two)

    get "/p/#{@build.id}/#{@build.preview_token}/index.html"

    assert_response :not_found
    assert_no_match "Chapter One", response.body
  end
end
