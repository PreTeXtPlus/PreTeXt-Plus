require "test_helper"

class UsersControllerTest < ActionDispatch::IntegrationTest
  test "new renders sign-up form" do
    get new_user_path
    assert_response :success
  end

  test "new redirects authenticated users away" do
    sign_in users(:one)
    get new_user_path
    assert_redirected_to projects_path
  end

  test "create with valid params creates user and redirects to projects path" do
    assert_difference("User.count") do
      post users_path, params: { user: { email: "new@example.com", password: "secret123", name: "New User" } }
    end
    assert_redirected_to projects_path
  end

  test "create tells the new user that unconfirmed, empty accounts are deleted" do
    post users_path, params: { user: { email: "new@example.com", password: "secret123", name: "New User" } }
    assert_match(/deleted after 7 days/, flash[:notice])
  end

  test "new hides a honeypot field" do
    get new_user_path
    assert_select "input[name=company_website][tabindex='-1']"
  end

  test "create with the honeypot filled in creates nothing and sends no email" do
    assert_no_difference("User.count") do
      assert_no_enqueued_emails do
        post users_path, params: {
          company_website: "https://spam.example",
          user: { email: "bot@example.com", password: "secret123", name: "user5x4gdddz432ds" }
        }
      end
    end
    assert_redirected_to new_user_path
  end

  test "create with invalid params re-renders form" do
    assert_no_difference("User.count") do
      post users_path, params: { user: { email: "valid@example.com", password: "" } }
    end
    assert_response :unprocessable_entity
  end

  test "create with duplicate email re-renders form" do
    assert_no_difference("User.count") do
      post users_path, params: { user: { email: users(:one).email, password: "password" } }
    end
    assert_response :unprocessable_entity
  end

  test "update changes user name" do
    sign_in users(:one)
    patch user_path(users(:one)), params: { user: { name: "Updated Name" } }
    assert_redirected_to edit_user_path(users(:one))
    assert_equal "Updated Name", users(:one).reload.name
  end

  test "update changes user common_docinfo" do
    sign_in users(:one)
    docinfo = "<docinfo><macros>\\newcommand{\\Q}{\\mathbb{Q}}</macros></docinfo>"

    patch user_path(users(:one)), params: { user: { common_docinfo: docinfo } }

    assert_redirected_to edit_user_path(users(:one))
    assert_equal docinfo, users(:one).reload.common_docinfo
  end

  test "update changes username" do
    sign_in users(:one)
    patch user_path(users(:one)), params: { user: { username: "brand-new-name" } }
    assert_redirected_to edit_user_path(users(:one))
    assert_equal "brand-new-name", users(:one).reload.username
  end

  test "update sets an explicit subscription_reminders choice" do
    sign_in users(:one)
    patch user_path(users(:one)), params: { user: { subscription_reminders: "true" } }
    assert_redirected_to edit_user_path(users(:one))
    assert_equal true, users(:one).reload.subscription_reminders

    patch user_path(users(:one)), params: { user: { subscription_reminders: "false" } }
    assert_equal false, users(:one).reload.subscription_reminders
  end

  test "update clears subscription_reminders back to the plan default" do
    users(:one).update!(subscription_reminders: true)
    sign_in users(:one)

    patch user_path(users(:one)), params: { user: { subscription_reminders: "" } }

    assert_nil users(:one).reload.subscription_reminders
  end

  test "update rejects a username already taken by another user" do
    sign_in users(:one)
    patch user_path(users(:one)), params: { user: { username: users(:two).username } }
    assert_response :unprocessable_entity
    assert_not_equal users(:two).username, users(:one).reload.username
  end

  test "profile is visible to its own owner even when not a subscriber" do
    sign_in users(:one)
    get user_profile_path(users(:one).username)
    assert_response :success
    assert_select "div", text: /isn't public yet/
  end

  test "profile 404s for a stranger when the owner is not a subscriber" do
    sign_in users(:two)
    get user_profile_path(users(:one).username)
    assert_response :not_found
  end

  test "profile 404s for an unauthenticated visitor when the owner is not a subscriber" do
    get user_profile_path(users(:one).username)
    assert_response :not_found
  end

  test "profile 404s for an unknown username" do
    get user_profile_path("no-such-user")
    assert_response :not_found
  end

  test "profile is visible to anyone when the owner is a subscriber" do
    get user_profile_path(users(:subscribed).username)
    assert_response :success
    assert_select "h3", text: projects(:public_project).title
    assert_select "div", text: /isn't public yet/, count: 0
  end

  test "profile lists only the owner's public-visibility projects" do
    sign_in users(:subscribed)
    get user_profile_path(users(:subscribed).username)
    assert_response :success
    assert_select "h3", text: projects(:public_project).title
  end

  test "profile links each published target to its public build, not the quick-build share page" do
    get user_profile_path(users(:subscribed).username)
    assert_response :success

    target = targets(:public_project_web)
    assert_select "a[href=?]", published_url(projects(:public_project), target.slug, host: "pub.example.com"),
      text: target.name
    assert_select "a[href=?]", share_project_path(projects(:public_project)), count: 0
  end

  test "profile shows an empty-state note for a public project with no published targets" do
    get user_profile_path(users(:subscribed).username)
    assert_response :success
    assert_select "p", text: "No published outputs yet."
  end

  test "profile lists only the owner's public collections, linked to their public pages" do
    subscriber = users(:subscribed)
    subscriber.collections.create!(name: "Unlisted Shelf", visibility: :unlisted)
    subscriber.collections.create!(name: "Private Shelf")

    get user_profile_path(subscriber.username)
    assert_response :success
    assert_select "#public-collections a[href=?]",
      public_collection_path(subscriber.username, "subscribed-shelf"), text: /Subscribed Shelf/
    assert_select "#public-collections", text: /Unlisted Shelf/, count: 0
    assert_select "#public-collections", text: /Private Shelf/, count: 0
  end

  test "profile has no collections section without public collections" do
    sign_in users(:two)
    get user_profile_path(users(:two).username)
    assert_response :success
    assert_select "#public-collections", count: 0
  end
end
