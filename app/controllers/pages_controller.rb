class PagesController < ApplicationController
  allow_unauthenticated_access
  def home
    @start_writing_path = tryit_path
    if current_user.present?
      @start_writing_path = projects_path
    end
    @subscription_types = SubscriptionType.order(:order)
    @homepage_announcement = Announcement.homepage_banner
    @next_workshop = Workshop.next_upcoming
    # Dev databases have few .edu users; mock a number for layout work.
    @edu_domain_count = (Rails.env.development? && User.cached_confirmed_edu_domain_count==0) ? 9000 : User.cached_confirmed_edu_domain_count
    @institutions = Institution.all
    render layout: false
  end
end
