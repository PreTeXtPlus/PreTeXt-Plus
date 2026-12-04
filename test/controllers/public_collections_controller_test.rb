require "test_helper"

class PublicCollectionsControllerTest < ActionDispatch::IntegrationTest
  setup do
    @owner = users(:subscribed)
    @collection = collections(:subscribed_public)
  end

  test "a public collection renders for a signed-out visitor" do
    @collection.collection_memberships.create!(project: projects(:public_project))
    get public_collection_path(@owner.username, @collection.slug)

    assert_response :success
    assert_select "h1", text: "Subscribed Shelf"
    assert_includes response.body, "Things worth reading."
    assert_select "a[href=?]", user_profile_path(@owner.username)
    assert_select "#collection-projects h3", text: projects(:public_project).title
    assert_select "div", text: /isn't public yet/, count: 0
  end

  test "an unlisted collection renders for anyone with the link" do
    @collection.update!(visibility: :unlisted)
    get public_collection_path(@owner.username, @collection.slug)
    assert_response :success
    assert_equal "noindex", response.headers["X-Robots-Tag"]
  end

  test "a public collection may be indexed" do
    get public_collection_path(@owner.username, @collection.slug)
    assert_response :success
    assert_nil response.headers["X-Robots-Tag"]
  end

  test "username and slug match regardless of case" do
    get public_collection_path(@owner.username.upcase, @collection.slug.upcase)
    assert_response :success
  end

  test "a private collection is a 404, even for its owner" do
    @collection.update!(visibility: :private)
    get public_collection_path(@owner.username, @collection.slug)
    assert_response :not_found

    sign_in @owner
    get public_collection_path(@owner.username, @collection.slug)
    assert_response :not_found
  end

  test "an unknown username or slug is a 404, as is another user's slug" do
    get public_collection_path("no-such-user", @collection.slug)
    assert_response :not_found
    get public_collection_path(@owner.username, "no-such-collection")
    assert_response :not_found
    get public_collection_path(@owner.username, collections(:public_one).slug)
    assert_response :not_found
  end

  test "shows the collection's public and unlisted projects in order, never private ones" do
    unlisted = projects(:public_project_unbuilt)
    unlisted.update!(visibility: :unlisted)
    hidden = projects(:team) # private
    @collection.collection_memberships.create!(project: unlisted)
    @collection.collection_memberships.create!(project: hidden)
    @collection.collection_memberships.create!(project: projects(:public_project))

    get public_collection_path(@owner.username, @collection.slug)
    assert_response :success
    titles = css_select("#collection-projects h3").map { |h| h.text.strip }
    assert_equal [ unlisted.title, projects(:public_project).title ], titles
    assert_not_includes response.body, hidden.title
  end

  test "a non-subscriber's shared collection is a 404 for others but visible to its owner" do
    collection = collections(:public_one) # user one, not subscribed
    get public_collection_path(users(:one).username, collection.slug)
    assert_response :not_found

    sign_in users(:two)
    get public_collection_path(users(:one).username, collection.slug)
    assert_response :not_found

    sign_in users(:one)
    get public_collection_path(users(:one).username, collection.slug)
    assert_response :success
    assert_select "div", text: /isn't public yet/
  end

  test "an owner pending deletion takes the page down" do
    @owner.update!(deletion_requested_at: Time.current)
    get public_collection_path(@owner.username, @collection.slug)
    assert_response :not_found
  end
end
