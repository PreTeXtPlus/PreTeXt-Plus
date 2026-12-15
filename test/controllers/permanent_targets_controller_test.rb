require "test_helper"

class PermanentTargetsControllerTest < ActionDispatch::IntegrationTest
  setup do
    @project = projects(:public_project)
    @target = targets(:public_project_web)
    @build = @target.builds.create!(status: :success, created_at: 1.day.ago)
    file = @build.build_files.create!(relative_path: "index.html")
    file.blob.attach(io: StringIO.new("<h1>Chapter One</h1>"), filename: "index.html", content_type: "text/html")
    @target.reload
    Rails.cache.clear
  end

  test "a subscribed owner can make a published output permanent" do
    sign_in users(:subscribed)

    patch make_permanent_project_target_url(@project, @target)

    assert_redirected_to project_target_url(@project, @target)
    assert @target.reload.permanent?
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

  test "published pages of a permanent output carry the dated badge" do
    host! "pub.example.com"
    get published_file_url(@project, @target.slug, "index.html")
    assert_no_match "ptxplus-permanent", response.body

    @target.make_permanent!
    get published_file_url(@project, @target.slug, "index.html")

    assert_response :success
    assert_match "Chapter One", response.body
    assert_match "ptxplus-permanent", response.body
    assert_match "published permanently on PreTeXt.Plus on #{Date.current.to_fs(:long)}", response.body
  end
end
