class User < ApplicationRecord
  # The top of the publisher-options chain: an author's defaults for every project they
  # own. See Publication::Settings for how the three levels resolve.
  include HasPublicationSettings

  devise :database_authenticatable, :recoverable, :rememberable, :validatable,
         :confirmable, :trackable

  has_many :projects, dependent: :destroy
  has_many :assets, through: :projects
  # What the asset limit counts, which is more than the assets: see #asset_quota.
  has_many :contents_counted_as_assets, -> { merge(Content.counted_as_assets) }, through: :projects, source: :contents

  # Projects this user collaborates on (owned by someone else). A collaboration
  # row with a user_id is accepted by definition -- pending invites have no
  # user yet -- so no scoping is needed here. Destroying the rows on account
  # deletion just removes this user from those projects.
  has_many :collaborations, dependent: :destroy
  has_many :shared_projects, through: :collaborations, source: :project

  # Named, ordered groups of this user's own projects. See Collection.
  has_many :collections, dependent: :destroy

  belongs_to :tos, class_name: "Term", required: false
  belongs_to :privacy, class_name: "Term", required: false

  pay_customer stripe_attributes: ->(pay_customer) { { metadata: { user_id: pay_customer.owner_id } } },
    default_payment_processor: :stripe
  # dependent: the seat rows have a foreign key to users, so without this an account
  # holding a seat could never be deleted. The subscription itself is untouched.
  has_many :subscription_seats, dependent: :destroy

  # How long a deleted account can still be reactivated before AccountPurgeJob removes
  # it, and every project it owns, for good.
  DELETION_GRACE_PERIOD = 7.days

  scope :due_for_purge, -> { where(deletion_requested_at: ..DELETION_GRACE_PERIOD.ago) }

  # How long a sign-up may sit without its email address being confirmed before
  # UnconfirmedAccountCleanupJob removes it. Devise stops letting an unconfirmed account
  # sign in after allow_unconfirmed_access_for (3 days), so by now it is already unusable.
  UNCONFIRMED_RETENTION = 7.days

  # Sign-ups nobody ever claimed: the address was never confirmed and the account holds
  # nothing. Mostly bots filling in the form with other people's addresses, which we
  # have no business keeping. Anything that suggests a real person is behind the
  # account keeps it out: a project (backups included, hence raw SQL rather than the
  # default-scoped association), a place on someone else's project (an unconfirmed
  # account can be added as a collaborator -- see CollaborationsController#invite), a
  # subscription seat, or a billing record.
  scope :stale_unconfirmed, -> {
    where(confirmed_at: nil, deletion_requested_at: nil)
      .where(admin: [ false, nil ])
      .where(created_at: ..UNCONFIRMED_RETENTION.ago)
      .where("NOT EXISTS (SELECT 1 FROM projects WHERE projects.user_id = users.id)")
      .where("NOT EXISTS (SELECT 1 FROM collaborations WHERE collaborations.user_id = users.id)")
      .where("NOT EXISTS (SELECT 1 FROM subscription_seats WHERE subscription_seats.user_id = users.id)")
      .where("NOT EXISTS (SELECT 1 FROM pay_customers WHERE pay_customers.owner_type = 'User' AND pay_customers.owner_id = users.id)")
  }

  normalizes :email, with: ->(e) { e.strip.downcase }
  # Casing is kept (a vanity name is part of the point) -- blank -> nil rather than
  # "": an empty string would still trip the uniqueness index the moment a second
  # user left the field blank.
  normalizes :username, with: ->(u) { u.strip.presence }

  # case_sensitive: false so "Alice" and "alice" collide despite both being kept
  # verbatim; index_users_on_lower_username backs this at the database level too,
  # since the app-level check alone would race under concurrent signups.
  validates :username,
    uniqueness: { case_sensitive: false },
    length: { minimum: 3, maximum: 30 },
    format: { with: /\A[a-zA-Z0-9][a-zA-Z0-9_-]*\z/,
              message: "must start with a letter or number, and may only contain letters, numbers, underscores, and hyphens" },
    allow_nil: true

  before_create :set_common_docinfo
  after_create :claim_project_invitations

  FREE_ASSET_QUOTA = 100
  STUDENT_ASSET_QUOTA = 200
  STUDENT_BENEFITS_TERM = 1.year

  scope :with_student_benefits, -> { where(student_benefits_until: Time.current..) }

  # Distinct .edu email domains among confirmed accounts. Shown live on the
  # admin dashboard; the public home page uses the cached variant.
  def self.confirmed_edu_domain_count
    where.not(confirmed_at: nil)
      .where("email ILIKE ?", "%.edu")
      .count("DISTINCT split_part(email, '@', 2)")
  end

  def self.cached_confirmed_edu_domain_count
    Rails.cache.fetch("stats/confirmed_edu_domain_count", expires_in: 1.day) do
      confirmed_edu_domain_count
    end
  end

  # Case-insensitive counterpart to find_by(username:) -- a profile URL should
  # resolve regardless of how the visitor cased it, matching the uniqueness rule
  # above and the lower(username) index it relies on.
  def self.find_by_username(username)
    find_by("lower(username) = ?", username.to_s.strip.downcase)
  end

  # Has subscriber benefits by paying or by student attestation. Use paid_subscriber?
  # where the distinction matters.
  def subscribed?
    paid_subscriber? || student_benefits?
  end

  def paid_subscriber?
    self.subscription_seats.any? { |s| s.grants_privileges? }
  end

  def student_benefits?
    student_benefits_until&.future? || false
  end

  # Not while benefits are active, so a term can't be extended before it ends.
  def student_benefits_available?
    !paid_subscriber? && !student_benefits?
  end

  def grant_student_benefits!(name: self.name)
    update!(name: name, student_benefits_until: STUDENT_BENEFITS_TERM.from_now)
  end

  def subscribed_until
    active_seats = self.subscription_seats.select { |s| s.grants_privileges? }
    return nil if active_seats.empty?
    active_seats.map { |s| s.subscription.current_period_end }.max
  end

  def name_with_email
    if self.name.present?
      "#{self.name} <#{self.email}>"
    else
      self.email
    end
  end

  # Outputs per project. Unlike asset_quota this is a cost bound rather than a plan
  # feature: every target is something an author can ask the build server to run.
  def target_quota
    return 12 if has_subscriber_benefits?
    3
  end

  # Total assets across every project the user owns -- a single pool for the
  # whole account, not per-project, since assets are the actual storage cost.
  # Project files (an interactive's scripts, a data file) count as assets do.
  def asset_quota
    return Float::INFINITY if paid_subscriber? || admin
    student_benefits? ? STUDENT_ASSET_QUOTA : FREE_ASSET_QUOTA
  end

  # How many more assets this account has room for: what an import may create
  # before it has to start leaving pictures out. Never negative -- an account
  # over its limit (a lapsed subscription) simply has no room.
  def remaining_asset_quota
    return Float::INFINITY if asset_quota.infinite?
    [ asset_quota - contents_counted_as_assets.count, 0 ].max
  end

  # How many builds this user may have actually running at once, across every project
  # they own or collaborate on -- see Build.slot_available?. A container on the build
  # server is a real, per-minute cost, so this is a cost bound like target_quota rather
  # than a plan feature.
  def max_concurrent_builds
    has_subscriber_benefits? ? 5 : 1
  end

  def has_subscriber_benefits?
    subscribed? || admin
  end

  # Stripe has no one-trial-per-customer rule, so a trial is only offered to users who
  # have never had a subscription of their own (any status, any customer record) --
  # otherwise cancelling and re-subscribing would restart it. Being seated on someone
  # else's subscription doesn't count.
  def trial_eligible?
    pay_subscriptions.none?
  end

  # Subscriptions that would otherwise auto-charge: not invoiced (Stripe emails those
  # itself and Pay skips them) and not already cancelled. Trialing counts, so the
  # reminders banner appears before the first real charge too.
  def remindable_subscriptions
    pay_subscriptions.select { |s| s.grants_privileges? && !s.invoiced? && !s.canceled? }
  end

  def owns_remindable_subscription?
    remindable_subscriptions.any?
  end

  # Aggregate for the subscriptions-index banner, where a user's several plans could
  # otherwise disagree; the toggle itself is a single user-level override, so "on" here
  # means every one of them would get a reminder.
  def subscription_reminders_effective?
    remindable_subscriptions.all?(&:reminders_enabled?)
  end

  def has_profile_page?
    username.present?
  end

  def update_terms
    update(tos: Term.current(:tos), privacy: Term.current(:privacy))
  end

  # Account deletion is two-step: requesting it takes the account's public face
  # offline at once (profile, published outputs, source pages -- see Ability) and
  # starts the grace period; AccountPurgeJob destroys the user, and with it every
  # project they own, once that has run out. Signing back in before then lands on
  # AccountDeletionsController#show, where it can be undone.
  def pending_deletion?
    deletion_requested_at.present?
  end

  # Whether `viewer` (nil for a signed-out visitor) may see this user's public face:
  # the profile page and the public collection pages under it. An unsubscribed
  # owner can still see their own (to preview it before subscribing), but no one
  # else can.
  def profile_visible_to?(viewer)
    return false if pending_deletion?
    viewer == self || has_subscriber_benefits?
  end

  def purge_at
    deletion_requested_at && deletion_requested_at + DELETION_GRACE_PERIOD
  end

  def request_deletion!
    update!(deletion_requested_at: Time.current)
  end

  def cancel_deletion!
    update!(deletion_requested_at: nil)
  end

  # Subscriptions this user pays for that will charge again. Deletion is refused while
  # any exist: purging would cancel them outright (Pay cancels every active
  # subscription when its owner is destroyed), and someone who has already been
  # charged for a year should decide that for themselves, on the subscriptions page,
  # rather than find out from a deletion. Invoiced plans count too -- they renew by
  # invoice instead of by card.
  def renewing_subscriptions
    pay_subscriptions.select { |s| s.active? && !s.canceled? }
  end

  private

  # Registering is enough to pick up invitations already addressed to you: a
  # collaborator only has to be a registered user, not a confirmed one (see
  # CollaborationsController#create). Without this, an invite sent *before*
  # someone signed up would strand them until they confirmed, which is the same
  # inconsistency from the other direction.
  def claim_project_invitations
    Collaboration.claim_for(self)
  end

  # Devise (confirmable) hook: runs whenever this user confirms an email address.
  # Still needed alongside the create hook because `reconfirmable` means a
  # *changed* address only becomes this user's `email` once confirmed, so an
  # invitation sent to the new address can only be claimed here.
  def after_confirmation
    super
    claim_project_invitations
  end

  def set_common_docinfo
    self.common_docinfo = Project.default_docinfo if self.common_docinfo.blank?
  end
end
