class ApplicationController < ActionController::Base
  include ActiveStorage::SetCurrent
  before_action :authenticate_user!
  # An account awaiting deletion can sign in, but only to reactivate it: everything
  # else answers with AccountDeletionsController#show. Devise's own controllers are
  # left alone so signing out (and resetting a forgotten password) still work.
  before_action :redirect_pending_deletion, unless: :devise_controller?
  around_action :set_time_zone
  # Every authenticated page shows account-specific content, so opt it out of the
  # browser's back/forward cache (bfcache) -- otherwise switching accounts (log out,
  # log in as someone else) can show a stale bfcache-restored page from the previous
  # session without ever hitting the network. Chrome only excludes a page from bfcache
  # when it sees "no-store"; "private, must-revalidate" alone (Rails' default here)
  # isn't enough.
  after_action :prevent_caching, if: :user_signed_in?

  rescue_from CanCan::AccessDenied do |exception|
    if request.format.json?
      render json: { errors: [ "You don't have access to that page." ] }, status: :forbidden
    else
      redirect_to projects_path, alert: "You don't have access to that page."
    end
  end

  # Only allow modern browsers supporting webp images, web push, badges, import maps, CSS nesting, and CSS :has.
  allow_browser versions: :modern

  def self.allow_unauthenticated_access(**options)
    skip_before_action :authenticate_user!, **options
  end

  def self.require_unauthenticated_access(**options)
    skip_before_action :authenticate_user!, **options
    before_action :redirect_authenticated_user, **options
  end

  def after_sign_in_path_for(resource)
    stored_location_for(resource) || projects_path
  end

  def after_sign_out_path_for(_resource_or_scope)
    new_user_session_path
  end

  def redirect_to_cdn_url(url)
    response.headers["Cache-Control"] = "no-store, private"
    redirect_to cdn_asset_url(url), allow_other_host: true
  end

  private

  def prevent_caching
    response.headers["Cache-Control"] = "no-store"
  end

  # Swaps a DigitalOcean Spaces origin host for the Spaces CDN's custom
  # subdomain, leaving path and query (which carries the presigned signature)
  # untouched -- DO's CDN forwards presigned requests to the origin and
  # validates them there, as long as the URL is virtual-hosted-style (which
  # storage.yml already produces, since force_path_style is never set). A
  # no-op when spaces_cdn_host isn't configured, or the URL isn't a Spaces
  # origin URL (e.g. the local "/image-not-found.svg" fallback path).
  def cdn_asset_url(url)
    cdn_host = Rails.application.config.x.spaces_cdn_host.presence
    return url unless cdn_host

    uri = URI.parse(url)
    return url unless uri.host&.end_with?(".digitaloceanspaces.com")

    uri.host = cdn_host
    uri.to_s
  end

  def authenticated?
    user_signed_in?
  end

  def redirect_authenticated_user
    redirect_to projects_path if user_signed_in?
  end

  def redirect_pending_deletion
    return unless user_signed_in? && current_user.pending_deletion?

    if request.format.html?
      redirect_to account_deletion_path
    else
      head :forbidden
    end
  end

  def allow_iframe
    response.headers.except! "X-Frame-Options"
  end

  # Unlisted means "anyone with the link", not "anyone with a search engine": a link
  # posted somewhere a crawler can reach would otherwise put the page in search results.
  # A header rather than a <meta> tag, since it also covers non-HTML responses and
  # user-authored pages we don't control the <head> of.
  def noindex_unless_public(record)
    response.headers["X-Robots-Tag"] = "noindex" unless record.public_visibility?
  end

  def require_admin
    authorize! :manage, :admin
  end

  def require_confirmed_email
    return if current_user.confirmed?
    redirect_to projects_path, alert: "Please confirm your email address before subscribing."
  end

  # Reads the "tz" cookie set client-side (see app/javascript/application.js) so
  # local_time_tag can server-render already-localized times. Time.zone is a
  # thread-global, not request-scoped, so Time.use_zone sets it for this request
  # only and restores it afterward (threads are reused across requests).
  def set_time_zone(&block)
    zone = ActiveSupport::TimeZone[cookies[:tz]] if cookies[:tz]
    Time.use_zone(zone || Time.zone, &block)
  end
end
