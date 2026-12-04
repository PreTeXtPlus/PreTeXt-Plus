# A public or unlisted collection as anyone may see it, at /@username/slug. The
# owner manages it through CollectionsController; this is the page they share.
class PublicCollectionsController < ApplicationController
  allow_unauthenticated_access only: :show

  # GET /@:username/:slug
  # NotFound rather than Forbidden throughout, as on the profile, so a private
  # collection doesn't confirm to a stranger that it exists.
  def show
    @owner = User.find_by_username(params[:username])
    @collection = @owner&.collections&.find_by(slug: params[:slug].to_s.downcase)
    # The private check is explicit because the owner (and an admin) can :read a
    # private collection too; it has no public page, even for them.
    unless @collection && !@collection.private_visibility? &&
        can?(:read, @collection) && @owner.profile_visible_to?(current_user)
      raise ActiveRecord::RecordNotFound
    end
    noindex_unless_public(@collection)

    # A visible collection can still hold private projects; those stay hidden.
    # Unlisted ones show, since the collection's link is how readers find them.
    @projects = @collection.projects.where.not(visibility: :private).includes(:targets)
  end
end
