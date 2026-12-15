class Ability
  include CanCan::Ability

  def initialize(user)
    # Anyone may read the build a published target currently points at. The
    # current_build_id clause is what makes unpublishing effective and keeps superseded
    # builds private: without it, any build URL would stay readable forever once its
    # target had been published even once. An owner who has asked for their account to
    # be deleted has asked for this to come down, so it does, right away -- and comes
    # back untouched if they reactivate within the grace period.
    can :read, Build do |build|
      build.target.published? && build.target.current_build_id == build.id &&
        !build.project.user.pending_deletion?
    end

    can :read, Announcement do |announcement|
      if !announcement.published?
        false
      elsif announcement.paid_subscribers_only? && !user&.paid_subscriber?
        false
      else
        true
      end
    end
    can :unsubscribe, Announcement
    can :read, Workshop

    can [ :source ], Project do |project|
      !project.private_visibility? && !project.user.pending_deletion?
    end

    # A collection that isn't private is readable by anyone, on the same terms as a
    # project's source. That says nothing about the projects inside it: whatever
    # renders a collection must still check each project on its own. Hash conditions
    # (not a block) so Collection.accessible_by can list them.
    can :read, Collection, visibility: %w[unlisted public], user: { deletion_requested_at: nil }

    return if user.nil?

    if user.admin?
      can :manage, :all
      return
    end

    # Manage projects
    can :manage, Project, user_id: user.id
    # Shared projects: a collaborator is a co-author, so they get everything the owner
    # has except destroying the project or changing its visibility — those stay with
    # whoever owns it.
    can [
      :read,
      :update,
      :download,
      :editor_state,
      :update_editor_state,
      :restore_backup
      ], Project, collaborations: { user_id: user.id }
    # Copying and viewing source is allowed provided the project is not private.
    can [ :copy ], Project do |project|
      !project.private_visibility? && !project.user.pending_deletion?
    end

    # Build all is a paid convenience, not a cost bound like max_concurrent_builds -- it
    # triggers the same per-target builds a user could start one row at a time, still
    # capped by the existing concurrency limit either way. Shared with collaborators the
    # same way target_quota is: what a project may do follows the OWNER's plan, not
    # whoever clicks the button. The `cannot` is required, same reason as the Target
    # quota rule below: a block returning false doesn't *match*, so without it CanCan
    # would fall back to :manage and let the owner through unconditionally.
    cannot :build_all, Project
    can :build_all, Project do |project|
      project.editable_by?(user) && project.user.subscribed?
    end

    # Divisions, snippets and assets belonging to own projects (hash condition
    # enables accessible_by scoping)
    can :manage, Content, project: { user_id: user.id }
    can :manage, Content, project: { collaborations: { user_id: user.id } }

    # Only the owner manages who collaborates, including handing ownership to
    # one of them; a collaborator may remove (only) their own row to leave
    # the project.
    can [ :create, :destroy, :transfer_ownership ], Collaboration, project: { user_id: user.id }
    can :destroy, Collaboration, user_id: user.id
    # Inviting a whole list at once is a subscriber feature.
    can :bulk_create, Collaboration do |collaboration|
      collaboration.project.user == user && user.subscribed?
    end

    # Targets and builds belonging to own projects. Build volume is bounded by the rate
    # limit and concurrency cap in BuildsController rather than by who is signed in.
    can :manage, Target, project: { user_id: user.id }
    # Collaborators get the same build pipeline: a co-author who can rewrite every
    # division but cannot build the result could never check their own work. Must
    # precede the `cannot :create` below, or it would re-grant :create unquota'd.
    can :manage, Target, project: { collaborations: { user_id: user.id } }
    # Creating one more is additionally bounded by quota. The `cannot` is required: a
    # block that returns false does not *match*, so without it CanCan would fall back to
    # the broader :manage rule above and allow the create anyway.
    cannot :create, Target
    can :create, Target do |target|
      project = target.project
      # Quota follows the OWNER's plan, exactly like collaborator_limit: what a
      # project may cost belongs to whoever owns it, and a collaborator's own
      # subscription says nothing about someone else's project.
      project.present? && project.editable_by?(user) &&
        project.targets.count < project.user.target_quota
    end
    # Freezing an output is irreversible and binds the project's visibility for as long as
    # it exists, so it is the owner's call alone, not a collaborator's. A subscriber
    # feature, following the OWNER's plan like target_quota. The `cannot` is required for
    # the same reason as on :create above: :manage would otherwise grant it.
    cannot :make_permanent, Target
    can :make_permanent, Target do |target|
      target.project.user_id == user.id && user.subscribed?
    end

    can :manage, Build, project: { user_id: user.id }
    can :manage, Build, project: { collaborations: { user_id: user.id } }

    # Collections: an owner manages their own, and files only projects they own
    # themselves -- collaborating on a project is not enough (CollectionMembership
    # validates the same).
    can :manage, Collection, user_id: user.id
    can :manage, CollectionMembership, collection: { user_id: user.id }, project: { user_id: user.id }

    can :subscribe, Announcement

    # Subscriptions
    can [ :show, :seat ], Pay::Stripe::Subscription do |subscription|
      subscription.user == user
    end
  end
end
