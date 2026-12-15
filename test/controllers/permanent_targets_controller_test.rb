require "test_helper"

class PermanentTargetsControllerTest < ActionDispatch::IntegrationTest
  setup do
    @project = projects(:public_project)
    @target = targets(:public_project_web)
    @build = @target.builds.create!(status: :success, created_at: 1.day.ago)
    file = @build.build_files.create!(relative_path: "index.html")
    file.blob.attach(io: StringIO.new("<html><head></head><body><h1>Chapter One</h1></body></html>"), filename: "index.html", content_type: "text/html")
    @target.reload
    Rails.cache.clear
  end

  test "a subscribed owner can make a published output permanent" do
    sign_in users(:subscribed)

    patch make_permanent_project_target_url(@project, @target), params: { from: "drawer" }

    assert_redirected_to project_target_url(@project, @target)
    assert @target.reload.permanent?
  end

  test "making it permanent from the row lands back on the dashboard" do
    sign_in users(:subscribed)

    patch make_permanent_project_target_url(@project, @target)

    assert_redirected_to project_url(@project)
    assert @target.reload.permanent?
  end

  test "the row offers Make permanent when the owner is subscribed, and drops it once permanent" do
    sign_in users(:subscribed)
    row = "##{ActionView::RecordIdentifier.dom_id(@target)}"

    get project_url(@project)
    assert_select "#{row} button", text: "Make permanent"

    @target.make_permanent!
    get project_url(@project)
    assert_select "#{row} button", text: "Make permanent", count: 0
    assert_select "#{row} button", text: "Unpublish", count: 0
  end

  test "the row doesn't offer Make permanent when the owner isn't subscribed" do
    users(:subscribed).subscription_seats.destroy_all
    sign_in users(:subscribed)

    get project_url(@project)
    assert_select "##{ActionView::RecordIdentifier.dom_id(@target)} button", text: "Make permanent", count: 0
  end

  test "an owner who isn't subscribed can't" do
    owner = users(:subscribed)
    owner.subscription_seats.destroy_all
    assert_not owner.reload.subscribed?
    sign_in owner

    patch make_permanent_project_target_url(@project, @target)

    assert_not @target.reload.permanent?
  end

  test "a collaborator can't, even on a subscriber's project" do
    Collaboration.create!(project: @project, user: users(:two), invited_email: users(:two).email,
                          accepted_at: Time.current)
    sign_in users(:two)

    patch make_permanent_project_target_url(@project, @target)

    assert_not @target.reload.permanent?
  end

  test "an unpublished output is refused" do
    @target.update!(published: false)
    sign_in users(:subscribed)

    patch make_permanent_project_target_url(@project, @target)

    assert_match(/published output/, flash[:alert])
    assert_not @target.reload.permanent?
  end

  test "a permanent output can't be unpublished, restored, rebuilt or reconfigured" do
    @target.make_permanent!
    sign_in users(:subscribed)

    patch publish_project_target_url(@project, @target), params: { published: false }
    assert @target.reload.published?

    assert_no_difference -> { Build.count } do
      post project_target_builds_url(@project, @target)
    end
    assert_match(/permanent/, flash[:alert])

    delete project_build_url(@project, @build)
    assert Build.exists?(@build.id)

    patch project_target_publication_settings_url(@project, @target)
    assert_match(/permanent/, flash[:alert])
  end

  test "the drawer offers Make permanent to a subscribed owner only" do
    sign_in users(:subscribed)
    get project_target_url(@project, @target)
    assert_select "button", text: "Make permanent"

    users(:subscribed).subscription_seats.destroy_all
    get project_target_url(@project, @target)
    assert_select "button", text: "Make permanent", count: 0
    assert_match "Subscribers can make a published output permanent", response.body
  end

  test "the drawer and row drop the actions a permanent output no longer has" do
    @target.make_permanent!
    sign_in users(:subscribed)

    get project_target_url(@project, @target)

    assert_response :success
    assert_match "Published permanently on", response.body
    assert_select "form[action=?]", project_target_builds_path(@project, @target), false
    assert_select "input[value=?]", "Unpublish", false
    assert_select "button", text: "Unpublish", count: 0
    assert_select "option[value=private][disabled]"
  end

  # What pretext-html.xsl's file-wrap emits around every page, trimmed to the parts the
  # footer splicing has to find its way through: a nested div and an svg inside the footer.
  PRETEXT_PAGE = '<!DOCTYPE html><html lang="en-US"><head><title>Ch 1</title></head>' \
                 '<body class="pretext"><main><h1>Chapter One</h1></main>' \
                 '<div id="ptx-page-footer" class="ptx-page-footer">' \
                 '<a class="pretext-link" href="https://pretextbook.org"><div class="logo"><svg></svg></div></a>' \
                 "</div><script>window.after = true</script></body></html>"

  def serve_pretext_page
    @build.build_files.find_by!(relative_path: "index.html").blob
          .attach(io: StringIO.new(PRETEXT_PAGE), filename: "index.html", content_type: "text/html")
    Rails.cache.clear
    host! "pub.example.com"
    get published_file_url(@project, @target.slug, "index.html")
    assert_response :success
  end

  test "published PreTeXt pages carry the PreTeXt.Plus footer and generator meta" do
    serve_pretext_page

    assert_select "head meta[name=generator][content=?]", "PreTeXt.Plus"
    assert_select "head link[rel=icon][type=?][href=?]", "image/svg+xml", "external/pretext-plus/favicon.svg"
    assert_select "#ptx-page-footer + style + .ptxplus-footer", 1
    assert_select ".ptxplus-footer a[href=?]", "mailto:abuse@pretext.plus", text: "Report abuse"
    assert_select ".ptxplus-footer img[src=?]", "external/pretext-plus/favicon.svg"
    assert_match "This document was authored using", response.body
    assert_no_match "permanently published", response.body
    # PreTeXt's own footer, and what follows it, are untouched.
    assert_select "#ptx-page-footer .logo svg"
    assert_match "</div><style>", response.body
    assert_match "<script>window.after = true</script></body>", response.body
  end

  test "pages below the build's root are left alone" do
    file = @build.build_files.create!(relative_path: "generated/one.html")
    file.blob.attach(io: StringIO.new(PRETEXT_PAGE), filename: "one.html", content_type: "text/html")
    host! "pub.example.com"

    get published_file_url(@project, @target.slug, "generated/one.html")

    assert_response :success
    assert_equal PRETEXT_PAGE, response.body
  end

  test "the favicon is served from inside the build's URL space" do
    host! "pub.example.com"

    get published_file_url(@project, @target.slug, "external/pretext-plus/favicon.svg")

    assert_response :success
    assert_equal "image/svg+xml", response.media_type
    assert_equal File.binread(Rails.public_path.join("favicon.svg")), response.body
  end

  test "the brand logo is answered by the app too, for builds made before it was added" do
    host! "pub.example.com"

    get published_file_url(@project, @target.slug, "external/pretext-plus/icon.svg")

    assert_response :success
    assert_equal File.binread(Rails.public_path.join("icon.svg")), response.body
  end

  test "the favicon is only served where the build itself would be" do
    @target.update!(published: false)
    host! "pub.example.com"

    get published_file_url(@project, @target.slug, "external/pretext-plus/favicon.svg")

    assert_response :not_found
  end

  test "a page that names its own icon keeps it" do
    page = PRETEXT_PAGE.sub("<title>", '<link rel="icon" type="image/png" href="external/favicon/favicon-32x32.png"><title>')
    @build.build_files.find_by!(relative_path: "index.html").blob
          .attach(io: StringIO.new(page), filename: "index.html", content_type: "text/html")
    host! "pub.example.com"

    get published_file_url(@project, @target.slug, "index.html")

    assert_select "head link[rel=icon]", 1
    assert_select "head link[rel=icon][href=?]", "external/favicon/favicon-32x32.png"
    assert_select "head meta[name=generator]"
  end

  test "a permanent output's footer dates the freeze" do
    @target.make_permanent!
    serve_pretext_page

    assert_match "PreTeXt.Plus</a> and permanently published on #{Date.current.to_fs(:long)}.",
                 response.body
  end

  test "HTML without PreTeXt's footer is served untouched" do
    host! "pub.example.com"
    get published_file_url(@project, @target.slug, "index.html")

    assert_equal "<html><head></head><body><h1>Chapter One</h1></body></html>", response.body
  end
end
