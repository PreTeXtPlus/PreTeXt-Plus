require "test_helper"

class UserTest < ActiveSupport::TestCase
  test "confirmed_edu_domain_count counts distinct confirmed .edu domains" do
    before = User.confirmed_edu_domain_count
    password = "password123"
    User.create!(email: "a@edu-test-one.edu", username: "edu-a", password:, confirmed_at: Time.current)
    User.create!(email: "b@edu-test-one.edu", username: "edu-b", password:, confirmed_at: Time.current)
    User.create!(email: "c@edu-test-two.edu", username: "edu-c", password:, confirmed_at: Time.current)
    User.create!(email: "d@edu-test-three.edu", username: "edu-d", password:, confirmed_at: nil)
    User.create!(email: "e@edu-test.org", username: "edu-e", password:, confirmed_at: Time.current)
    assert_equal before + 2, User.confirmed_edu_domain_count
  end

  test "downcases and strips email" do
    user = User.new(email: " DOWNCASED@EXAMPLE.COM ")
    assert_equal("downcased@example.com", user.email)
  end

  test "asset_quota is unlimited for admin" do
    user = users(:one)
    user.admin = true
    assert_equal Float::INFINITY, user.asset_quota
  end

  test "asset_quota is 100 for unsubscribed user" do
    user = users(:one)
    user.admin = false
    assert_not user.subscribed?
    assert_equal 100, user.asset_quota
  end

  test "asset_quota is unlimited for subscribed user" do
    user = users(:subscribed)
    assert_equal Float::INFINITY, user.asset_quota
  end

  test "asset_quota is doubled for a student" do
    user = users(:one)
    user.student_benefits_until = 1.day.from_now
    assert_equal 200, user.asset_quota
  end

  test "asset_quota stays unlimited for a paid subscriber with student benefits" do
    user = users(:subscribed)
    user.student_benefits_until = 1.day.from_now
    assert_equal Float::INFINITY, user.asset_quota
  end

  test "remaining_asset_quota is the room left under the limit, and never negative" do
    user = users(:one)
    user.admin = false
    assert_equal 100 - user.assets.count, user.remaining_asset_quota

    projects(:one).files.create!(path: "data/iris.csv", source: "a,b\n")
    assert_equal 99 - user.assets.count, user.remaining_asset_quota, "files count too"

    user.define_singleton_method(:asset_quota) { 0 }
    assert_equal 0, user.remaining_asset_quota

    assert_equal Float::INFINITY, users(:subscribed).remaining_asset_quota
  end

  test "student benefits grant other subscriber limits without being a paid subscription" do
    user = users(:one)
    user.grant_student_benefits!

    assert user.subscribed?
    assert user.has_subscriber_benefits?
    assert_not user.paid_subscriber?
    assert_equal 12, user.target_quota
    assert_equal 5, user.max_concurrent_builds
    assert user.trial_eligible?
  end

  test "student benefits expire" do
    user = users(:one)
    user.student_benefits_until = 1.second.ago

    assert_not user.student_benefits?
    assert_not user.subscribed?
    assert_equal 100, user.asset_quota
  end

  test "grant_student_benefits! lasts one year" do
    user = users(:one)
    freeze_time do
      user.grant_student_benefits!
      assert_equal 1.year.from_now, user.student_benefits_until
    end
  end

  test "student_benefits_available? only without active benefits or a paid subscription" do
    free = users(:one)
    assert free.student_benefits_available?

    free.student_benefits_until = 1.day.from_now
    assert_not free.student_benefits_available?

    free.student_benefits_until = 1.day.ago
    assert free.student_benefits_available?

    assert_not users(:subscribed).student_benefits_available?
  end

  test "with_student_benefits only includes unexpired benefits" do
    users(:one).update!(student_benefits_until: 1.day.from_now)
    users(:subscribed).update!(student_benefits_until: 1.day.ago)

    assert_equal [ users(:one) ], User.with_student_benefits.to_a
  end

  test "trial_eligible? is true for a user who has never subscribed" do
    assert users(:one).trial_eligible?
  end

  test "trial_eligible? is false for a user with a subscription" do
    assert_not users(:subscribed).trial_eligible?
  end

  test "trial_eligible? stays false after the subscription is canceled" do
    pay_subscriptions(:one).update_columns(status: "canceled", ends_at: 1.day.ago)

    assert_not users(:subscribed).trial_eligible?
  end

  test "owns_remindable_subscription? is true for a subscriber" do
    assert users(:subscribed).owns_remindable_subscription?
  end

  test "owns_remindable_subscription? is false with no subscription" do
    assert_not users(:one).owns_remindable_subscription?
  end

  test "owns_remindable_subscription? is false for an invoiced subscription" do
    pay_subscriptions(:one).update_columns(object: { "collection_method" => "send_invoice", "latest_invoice" => { "status" => "paid" } })
    assert_not users(:subscribed).owns_remindable_subscription?
  end

  test "owns_remindable_subscription? is false for a cancelled subscription" do
    pay_subscriptions(:one).update_columns(ends_at: 1.day.ago)
    assert_not users(:subscribed).owns_remindable_subscription?
  end

  test "subscription_reminders_effective? is off by default for a monthly fixture subscription" do
    assert_not users(:subscribed).subscription_reminders_effective?
  end

  test "subscription_reminders_effective? is on once the user opts in explicitly" do
    users(:subscribed).update!(subscription_reminders: true)
    assert users(:subscribed).subscription_reminders_effective?
  end

  test "subscription_reminders_effective? is on by default for an annual plan" do
    fake_type = Struct.new(:recurrence).new("year")
    SubscriptionType.stub(:find_by, fake_type) do
      assert users(:subscribed).subscription_reminders_effective?
    end
  end

  test "subscription_reminders_effective? honors an explicit opt-out on an annual plan" do
    users(:subscribed).update!(subscription_reminders: false)
    fake_type = Struct.new(:recurrence).new("year")
    SubscriptionType.stub(:find_by, fake_type) do
      assert_not users(:subscribed).subscription_reminders_effective?
    end
  end

  test "has_subscriber_benefits? is true for admin" do
    user = users(:one)
    user.admin = true
    assert user.has_subscriber_benefits?
  end

  test "has_subscriber_benefits? is true for subscriber" do
    user = users(:subscribed)
    user.admin = false
    assert user.has_subscriber_benefits?
  end

  test "has_subscriber_benefits? is false for unsubscribed user" do
    user = users(:one)
    user.admin = false
    assert_not user.has_subscriber_benefits?
  end

  test "max_concurrent_builds is 1 for an unsubscribed user" do
    user = users(:one)
    user.admin = false
    assert_equal 1, user.max_concurrent_builds
  end

  test "max_concurrent_builds is 5 for a subscribed user" do
    assert_equal 5, users(:subscribed).max_concurrent_builds
  end

  test "max_concurrent_builds is 5 for an admin" do
    user = users(:one)
    user.admin = true
    assert_equal 5, user.max_concurrent_builds
  end

  test "name_with_email returns formatted string when name present" do
    user = users(:one)
    user.name = "Alice"
    user.email = "alice@example.com"
    assert_equal "Alice <alice@example.com>", user.name_with_email
  end

  test "name_with_email returns just email when name blank" do
    user = users(:one)
    user.name = nil
    assert_equal user.email, user.name_with_email
  end

  test "username is optional" do
    user = User.new(email: "nousername@example.com", password: "secret123")
    assert user.valid?
  end

  test "username is stripped but keeps its casing" do
    user = users(:one)
    user.username = "  MixedCase  "
    assert_equal "MixedCase", user.username
  end

  test "blank username normalizes to nil" do
    user = users(:one)
    user.username = "   "
    assert_nil user.username
  end

  test "username must be unique case-insensitively" do
    user = User.new(email: "dupe@example.com", password: "secret123", username: users(:one).username.upcase)
    assert_not user.valid?
    assert_includes user.errors[:username], "has already been taken"
  end

  test "username rejects invalid characters" do
    user = User.new(email: "bad@example.com", password: "secret123", username: "not valid!")
    assert_not user.valid?
    assert_includes user.errors[:username], "must start with a letter or number, and may only contain letters, numbers, underscores, and hyphens"
  end

  test "username accepts uppercase letters" do
    user = User.new(email: "cased@example.com", password: "secret123", username: "CoolName")
    assert user.valid?
  end

  test "find_by_username finds a user regardless of the casing looked up" do
    user = users(:one)
    assert_equal user, User.find_by_username(user.username.upcase)
    assert_equal user, User.find_by_username(user.username.downcase)
  end

  test "find_by_username returns nil for an unknown username" do
    assert_nil User.find_by_username("no-such-user")
  end

  test "username rejects too-short values" do
    user = User.new(email: "short@example.com", password: "secret123", username: "ab")
    assert_not user.valid?
    assert_includes user.errors[:username], "is too short (minimum is 3 characters)"
  end

  test "new users get default common_docinfo" do
    user = User.create!(
      email: "defaults@example.com",
      password: "secret123"
    )

    assert_equal Project.default_docinfo.squish, user.reload.common_docinfo.squish
  end

  test "registering claims pending project invitations, without waiting for confirmation" do
    assert_not collaborations(:pending).accepted?

    user = User.create!(
      name: "Invited Person",
      email: "invited@example.com", # matches fixture collaborations(:pending)
      password: "secret123"
    )

    assert_nil user.confirmed_at, "the point of this test is an unconfirmed account"
    collaboration = collaborations(:pending).reload
    assert_equal user, collaboration.user
    assert collaboration.accepted?
    assert_includes user.shared_projects, projects(:team)
  end

  test "confirming a changed email claims invitations addressed to the new address" do
    # `reconfirmable` keeps the old address as `email` until the new one is
    # confirmed, so this invitation cannot be claimed at registration time --
    # the confirmation hook is the only thing that can catch it.
    user = users(:one)
    invitation = projects(:team).collaborations.create!(invited_email: "moved@example.com")
    assert_not invitation.accepted?

    user.update!(email: "moved@example.com")
    assert_equal "moved@example.com", user.unconfirmed_email
    user.confirm

    assert_equal user, invitation.reload.user
    assert invitation.accepted?
  end
end
