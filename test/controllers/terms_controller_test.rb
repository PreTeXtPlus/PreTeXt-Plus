require "test_helper"

class TermsControllerTest < ActionDispatch::IntegrationTest
  setup do
    Term.create!(policy_type: :tos, content: "These are the terms.")
    Term.create!(policy_type: :privacy, content: "This is the privacy policy.")
  end

  test "shows the terms of service" do
    get tos_path
    assert_response :success
    assert_includes response.body, "These are the terms."
  end

  test "shows the privacy policy" do
    get privacy_path
    assert_response :success
    assert_includes response.body, "This is the privacy policy."
  end

  test "renders HTML when another format is requested by extension" do
    get "/tos.txt"
    assert_response :success
    assert_equal "text/html", response.media_type
    assert_includes response.body, "These are the terms."
  end

  test "renders HTML when another format is requested by Accept header" do
    get privacy_path, headers: { "Accept" => "text/plain" }
    assert_response :success
    assert_equal "text/html", response.media_type
  end

  test "redirects home when no policy exists" do
    Term.delete_all
    get tos_path
    assert_redirected_to root_path
  end
end
