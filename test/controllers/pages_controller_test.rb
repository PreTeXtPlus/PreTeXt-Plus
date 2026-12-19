require "test_helper"

class PagesControllerTest < ActionDispatch::IntegrationTest
  test "should get home" do
    get root_path
    assert_response :success
  end

  test "home renders HTML when JSON is requested" do
    get root_path, headers: { "Accept" => "application/json" }
    assert_response :success
    assert_equal "text/html", response.media_type
  end

  test "home banners the flagged announcement by title and links to it" do
    get root_path
    assert_select "#homepage-announcement" do
      assert_select "p", text: /#{Regexp.escape(announcements(:homepage).title)}/
      assert_select "a[href=?]", announcement_path(announcements(:homepage)), text: /Read more/
    end
  end

  test "home does not banner a paid-subscribers-only announcement" do
    announcements(:homepage).destroy
    get root_path
    assert_select "#homepage-announcement", false
    assert_not_includes response.body, announcements(:paid_only_homepage).title
  end

  test "home does not banner an unpublished announcement" do
    announcements(:homepage).destroy
    get root_path
    assert_not_includes response.body, announcements(:unpublished_homepage).title
  end

  test "home has no banner when no announcement is flagged" do
    Announcement.update_all(show_on_homepage: false)
    get root_path
    assert_response :success
    assert_select "#homepage-announcement", false
  end

  test "home banners the next upcoming workshop and links to its sign-up page" do
    get root_path
    assert_select "#homepage-workshop" do
      assert_select "p", text: /#{Regexp.escape(workshops(:upcoming).title)}/
      assert_select "a[href=?]", workshops(:upcoming).link, text: /Sign up/
    end
    assert_not_includes response.body, workshops(:later).title
  end

  test "home banner labels a free workshop as free" do
    get root_path
    assert_select "#homepage-workshop span", text: "free"
  end

  test "home banner does not label a paid workshop as free" do
    workshops(:upcoming).update!(free: false)
    get root_path
    assert_select "#homepage-workshop span", text: "free", count: 0
  end

  test "home has no workshop banner when only past workshops exist" do
    Workshop.upcoming.destroy_all
    get root_path
    assert_select "#homepage-workshop", false
    assert_not_includes response.body, workshops(:past).title
  end

  test "home shows announcement and workshop banners together" do
    get root_path
    assert_select "#homepage-banners" do
      assert_select "#homepage-announcement"
      assert_select "#homepage-workshop"
    end
  end

  test "home has no banner wrapper when there is nothing to banner" do
    Announcement.update_all(show_on_homepage: false)
    Workshop.upcoming.destroy_all
    get root_path
    assert_select "#homepage-banners", false
  end

  test "home shows the .edu domain count callout" do
    User.stub(:cached_confirmed_edu_domain_count, 42) do
      get root_path
    end
    assert_select "#edu-domain-callout", text: /Serving faculty from\s+over 42\s+colleges and universities, including institutional and sustaining subscribers/
  end

  test "home omits the number from the callout when the count is zero" do
    User.stub(:cached_confirmed_edu_domain_count, 0) do
      get root_path
    end
    assert_select "#edu-domain-callout", text: /Serving faculty from\s+colleges and universities/
  end

  test "home renders each institution logo once in the visible carousel group" do
    get root_path
    institutions = Institution.all
    skip "no institution logos present" if institutions.empty?
    assert_select "#institutions .marquee-group:not([aria-hidden]) img", count: institutions.sum { |i| i.logo_dark ? 2 : 1 }
    assert_select "#institutions .marquee-group[aria-hidden=true] a[tabindex='-1']", count: institutions.size
  end

  test "tabs use the simple favicon and shortcuts use the detailed icon" do
    [ root_path, new_user_session_path ].each do |path|
      get path
      assert_select "link[rel=icon]", count: 2
      assert_select "link[rel=icon][href^='/favicon.']", count: 2
      assert_select "link[rel='apple-touch-icon'][href='/icon.png']"
      assert_select "link[rel=manifest][href='/manifest.json']"
    end

    get pwa_manifest_path(format: :json)
    assert_response :success
    assert_equal [ "/icon.png", "/icon.svg" ], response.parsed_body["icons"].pluck("src")
  end
end
