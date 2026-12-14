require "active_support/core_ext/integer/time"

Rails.application.configure do
  # Settings specified here will take precedence over those in config/application.rb.

  # Code is not reloaded between requests.
  config.enable_reloading = false

  # Eager load code on boot for better performance and memory savings (ignored by Rake tasks).
  config.eager_load = true

  # Full error reports are disabled.
  config.consider_all_requests_local = false

  # Turn on fragment caching in view templates.
  config.action_controller.perform_caching = true

  # Cache assets for far-future expiry since they are all digest stamped.
  config.public_file_server.headers = { "cache-control" => "public, max-age=#{1.year.to_i}" }

  # Enable serving of images, stylesheets, and JavaScripts from an asset server.
  # config.asset_host = "http://assets.example.com"

  # Store uploaded files on the local file system (see config/storage.yml for options).
  config.active_storage.service = :digitalocean

  # DigitalOcean Spaces CDN custom subdomain fronting the digitalocean storage
  # service above. ApplicationController#redirect_to_cdn_url rewrites presigned
  # Spaces origin URLs to this host before redirecting -- see that method for why
  # storage.yml itself still points at the origin rather than this host.
  config.x.spaces_cdn_host = "cdn.pretext.plus"

  # Assume all access to the app is happening through a SSL-terminating reverse proxy.
  # config.assume_ssl = true

  # Force all access to the app over SSL, use Strict-Transport-Security, and use secure cookies.
  config.force_ssl = true

  # Skip http-to-https redirect for the default health check endpoint.
  # config.ssl_options = { redirect: { exclude: ->(request) { request.path == "/up" } } }

  # Log to STDOUT with the current request id as a default log tag.
  config.log_tags = [ :request_id ]
  config.logger   = ActiveSupport::TaggedLogging.logger(STDOUT)

  # Change to "debug" to log everything (including potentially personally-identifiable information!).
  config.log_level = ENV.fetch("RAILS_LOG_LEVEL", "info")

  # Prevent health checks from clogging up the logs.
  config.silence_healthcheck_path = "/up"

  # Don't log any deprecations.
  config.active_support.report_deprecations = false

  # Replace the default in-process memory cache store with a durable alternative.
  config.cache_store = :solid_cache_store

  # Replace the default in-process and non-durable queuing backend for Active Job.
  config.active_job.queue_adapter = :solid_queue
  config.solid_queue.connects_to = { database: { writing: :queue } }

  # Email delivery with Postmark
  config.action_mailer.delivery_method = :postmark
  config.action_mailer.postmark_settings = { api_token: ENV["POSTMARK_API_TOKEN"] }

  # Ignore bad email addresses and do not raise email delivery errors.
  # Set this to true and configure the email server for immediate delivery to raise delivery errors.
  # config.action_mailer.raise_delivery_errors = false

  # Set host to be used by links generated in mailer templates.
  config.action_mailer.default_url_options = { host: "pretext.plus" }

  # Published output -- user-authored HTML and JavaScript -- is served from its own
  # origin so a script in it cannot make credentialed requests against the origin that
  # holds sessions. config/routes.rb constrains the /o/... routes to this host and
  # bounces everything else off it; TargetsHelper#target_public_url generates links
  # with it. Unset in development, where Codespaces forwards exactly one host.
  config.x.published_url_options = { host: "pub.pretext.plus", protocol: "https" }

  # The frames origin: a published page's interactives (and any other page of the
  # author's it frames) are redirected here and served sandboxed, so they cannot send a
  # reader's tab anywhere (see ServesBuildFiles). Left unset until DNS, TLS and the proxy
  # answer for the host; then uncomment this and add the host to config.hosts below.
  # Until then a framed author page is served on the published origin as before, and
  # only opening one on its own is made inert.
  # config.x.frames_url_options = { host: "frames.pretext.plus", protocol: "https" }

  # Specify outgoing SMTP server. Remember to add smtp/* credentials via bin/rails credentials:edit.
  # config.action_mailer.smtp_settings = {
  #   user_name: Rails.application.credentials.dig(:smtp, :user_name),
  #   password: Rails.application.credentials.dig(:smtp, :password),
  #   address: "smtp.example.com",
  #   port: 587,
  #   authentication: :plain
  # }

  # Enable locale fallbacks for I18n (makes lookups for any locale fall back to
  # the I18n.default_locale when a translation cannot be found).
  config.i18n.fallbacks = true

  # Do not dump schema after migrations.
  config.active_record.dump_schema_after_migration = false

  # Only use :id for inspections in production.
  config.active_record.attributes_for_inspect = [ :id ]

  # Enable DNS rebinding protection and other `Host` header attacks. Published output
  # is routed by host (see config/routes.rb), so the app refuses Host headers it does
  # not recognize rather than guessing which origin was meant.
  config.hosts = [ "pretext.plus", "www.pretext.plus", "pub.pretext.plus" ]

  # Skip DNS rebinding protection for the default health check endpoint, which is
  # probed by IP.
  config.host_authorization = { exclude: ->(request) { request.path == "/up" } }
end
