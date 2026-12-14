Rails.application.routes.draw do
  # Public output.
  #
  # Built PreTeXt links between its pages relatively ("chapter-1.html"), so the page a
  # visitor lands on must sit one level *inside* the target, or every internal link
  # resolves a directory too high. Rails normalizes trailing slashes away during route
  # recognition -- "/o/x/website" and "/o/x/website/" are indistinguishable by the time a
  # controller sees them -- so rather than depend on the raw path, both bare forms
  # redirect to an explicit index.html and the file route requires a path segment.
  #
  # format: false keeps ".html" in the path instead of being parsed as a response format.
  #
  # Published output is user-authored HTML *and JavaScript* (interactive figures are a
  # PreTeXt feature), so where a published origin is configured it is served from that
  # origin and only there: a script in a published page must not run on the origin that
  # holds sessions. This block is first because routes match top-down -- every
  # unconstrained route below would otherwise answer on the published origin too.
  # Development configures no published origin (Codespaces forwards exactly one host),
  # so the same routes mount on the app's own origin there. See docs/build-targets.md.
  # .presence, not a nil check: config.x never returns nil -- reading an unset key
  # auto-vivifies an empty OrderedOptions, which is truthy. Without it, development
  # (which deliberately configures no published origin) takes this branch with a nil
  # host and the app loses its routes.
  published_origin = Rails.application.config.x.published_url_options.presence
  if published_origin
    # The frames origin: where a published page's interactives, and any other page of
    # the author's it frames, are served from, sandboxed, so that their scripts can
    # neither reach the book page nor send the reader's tab anywhere. The published
    # origin redirects a frame's request here (ServesBuildFiles#serve_framed_author_page),
    # so the same build is served under the same paths. Unset until its DNS exists.
    frames_origin = Rails.application.config.x.frames_url_options.presence
    if frames_origin
      constraints host: frames_origin[:host] do
        get "o/:project_id/:target_slug/*relative_path" => "published#show", format: false
        get "p/:build_id/:token(/*relative_path)" => "build_previews#show", format: false

        frames_app_host = Rails.application.config.action_mailer.default_url_options[:host]
        get "/", to: redirect(host: frames_app_host)
        match "*path", via: :all, format: false, to: redirect(host: frames_app_host)
      end
    end

    constraints host: published_origin[:host] do
      get "o/:project_id/:target_slug" => "published#redirect_to_index", as: :published
      get "o/:project_id/:target_slug/*relative_path" => "published#show",
          as: :published_file, format: false

      # The quick build (legacy share) is user HTML too, so it renders on this origin
      # as well: ProjectsController#share on the app origin bounces here first, which
      # is what keeps share links already in the world working while moving what they
      # serve off the session origin. Unnamed -- URL generation uses the
      # share_project_* helpers from the resources block below, with an explicit host.
      get "projects/:id/share" => "projects#share"

      # An author's private preview of a build. Build output is user HTML and JavaScript
      # like everything else here, so the app origin never renders it either:
      # BuildFilesController checks the session there, then redirects here with a
      # short-lived signed token, which stands in for a session on an origin that has
      # none (see BuildPreviewsController). The token is in the path rather than the
      # query so the built page's relative links carry it along.
      get "p/:build_id/:token(/*relative_path)" => "build_previews#show",
          as: :build_preview, format: false

      # Nothing else answers on the published origin -- the login form above all, since
      # a page that can set or send a session cookie must never render on the origin
      # user scripts run on. Everything else bounces to the app origin (the mailer
      # host, the one canonical hostname the app already relies on).
      app_host = Rails.application.config.action_mailer.default_url_options[:host]
      get "/", to: redirect(host: app_host)
      match "*path", via: :all, format: false, to: redirect(host: app_host)
    end

    # A published link pasted against the app origin still lands somewhere useful.
    # Shaped like the real routes rather than a bare glob so a stray /o path 404s
    # instead of bouncing between the two origins forever.
    get "o/:project_id/:target_slug(/*relative_path)",
        to: redirect(published_origin.to_h), format: false
  else
    get "o/:project_id/:target_slug" => "published#redirect_to_index", as: :published
    get "o/:project_id/:target_slug/*relative_path" => "published#show",
        as: :published_file, format: false
  end

  namespace :admin do
    root "dashboard#show"
    resources :users, only: %i[index show] do
      member do
        post :confirm
        post :reset_password
        patch :update_email
        patch :toggle_honor_invoices
      end
      resources :subscriptions, only: [ :create ], controller: "subscriptions" do
        member do
          patch :update_seats
          post :mark_invoice_paid
        end
      end
    end
    resources :projects, only: %i[show update]
    resources :terms, only: %i[new create]
    resources :announcements do
      member do
        post :publish
      end
    end
    resources :workshops, except: :show
    resources :maintenance_windows, except: :show
  end

  devise_for :users, skip: [ :registrations ], controllers: {
    sessions: "users/sessions",
    passwords: "users/passwords",
    confirmations: "users/confirmations"
  }
  devise_scope :user do
    # The emailed link (GET users/confirmation) only shows a button; this is
    # what it submits. See Users::ConfirmationsController#show.
    post "users/confirmation/confirm", to: "users/confirmations#confirm", as: :confirm_user_confirmation
  end
  resources :users, only: [ :new, :create, :edit, :update ] do
    # Publisher options an author sets once and every project of theirs inherits. Nested
    # under the user for the same route shape as the project and target versions -- one
    # controller serves all three -- though like users#edit it always edits the signed-in
    # account, whatever id the path carries.
    resource :publication_settings, only: [ :edit, :update ] do
      # See the project route below.
      post :check
      patch :switch
    end
  end
  # Deleting your own account (create) and reactivating it within the grace period
  # (destroy). Singular/no id: it always acts on current_user, like users#edit.
  resource :account_deletion, only: %i[ new create show destroy ], path: "account/deletion"
  # The leading "@" keeps this off the plain top-level namespace (no bare
  # "/:username" to collide with "/tos", "/subscriptions", etc.) while reading as a
  # public handle, the way it does on most other sites.
  get "@:username" => "users#show", as: :user_profile
  # A public or unlisted collection, under its owner's handle.
  get "@:username/:slug" => "public_collections#show", as: :public_collection

  get "tos" => "terms#tos", as: "tos"
  get "privacy" => "terms#privacy", as: "privacy"
  resources :subscriptions, only: [ :index, :show ] do
    member do
      post "seat" => "subscriptions#seat", as: "seat"
    end
  end
  # Toggles the current user's subscription_reminders override; see
  # SubscriptionExtensions#reminders_enabled?. Singular/no id: it always acts on
  # current_user, like users#edit.
  resource :subscription_reminders, only: :update
  resource :student_benefits, only: %i[ new create ], path: "students", path_names: { new: "" }
  resources :subscription_types do
    member do
      get "checkout" => "subscription_types#checkout", as: "checkout"
      get "invoice" => "subscription_types#new_invoice", as: "new_invoice"
      post "invoice" => "subscription_types#invoice", as: "invoice"
    end
  end
  # Named, ordered groups of an author's own projects. Memberships are what the
  # collection page adds, removes and reorders.
  resources :collections do
    resources :memberships, only: %i[ create destroy ], controller: "collection_memberships" do
      member do
        patch :move
      end
    end
  end

  resources :projects do
    # Which of the owner's collections hold this project, set from its dashboard.
    resource :collections, only: :update, controller: "project_collections"
    member do
      get "download" => "projects#download", as: "download"
    end
    resources :collaborations, only: [ :create, :destroy ] do
      collection do
        post "bulk" => "collaborations#bulk_create", as: "bulk"
      end
      member do
        patch "transfer_ownership" => "collaborations#transfer_ownership", as: "transfer_ownership"
      end
    end
    # Words the editor's spell checker has been taught. Written one at a time as
    # the author adds them; they are read back with the project itself (show.json).
    resources :dictionary_words, only: [ :create ]
    # Publisher options for every output of this project, overriding the owner's account
    # defaults; the one on a target below overrides these in turn.
    resource :publication_settings, only: [ :edit, :update ] do
      # Validates hand-written XML and previews the file it would make, without saving.
      post :check
      patch :switch
    end
    resources :targets, only: [ :show, :create, :update, :destroy ] do
      member do
        patch "publish" => "targets#publish", as: "publish"
        patch "revert" => "targets#revert", as: "revert"
      end
      resource :publication_settings, only: [ :edit, :update ] do
        # Validates hand-written XML and previews the file it would make, without saving.
        post :check
        patch :switch
      end
      # Builds are always attempts at a target, so that is where they are created.
      resources :builds, only: [ :create ]
    end
    # The editor's server-side render of a generated asset the browser cannot draw
    # (AssetRendersController): submit, then poll with the signed claim it returns.
    resources :asset_renders, only: [ :create ] do
      collection do
        get "status" => "asset_renders#status", as: "status"
      end
    end
    # Kept nested under project rather than target: full_callback's absolute URL is
    # baked into in-flight submissions by FullBuildJob, so moving it would drop the
    # webhook for every build already running at deploy time.
    resources :builds, only: [ :show, :destroy ] do
      # Async status webhook from the full build server; authenticated by HMAC
      # signature, not login (see BuildCallbacksController).
      member do
        post "full_callback" => "build_callbacks#create", as: "full_callback"
        post "check_status" => "builds#check_status", as: "check_status"
        post "cancel" => "builds#cancel", as: "cancel"
        # The author opting output from a build that reported errors into being what
        # readers see; nothing serves it until they do (see Build.live_candidates).
        patch "accept" => "builds#accept", as: "accept"
      end
      # The dashboard's one bulk action. Project-scoped, not target-scoped -- unlike
      # every other build trigger, this one doesn't start from a single target.
      collection do
        post "build_all" => "builds#build_all", as: "build_all"
      end
    end
    collection do
      get "owned"
      get "shared"
      post "from_template/:template_id" => "projects#create_from_template", as: "create_from_template"
      post "import" => "projects#create_from_import", as: "create_from_import"
      # Proxy to the lite build server's pandoc endpoint, used by the import
      # wizard. On the collection, not a member: no project exists yet.
      post "pandoc" => "projects#pandoc", as: "pandoc"
      post "feedback" => "projects#feedback", as: "feedback"
      # The editor's Import dialog mails us a pandoc conversion here when the
      # author opts in to sharing it.
      post "import_share" => "projects#import_share", as: "import_share"
      get "lunr-pretext-search-index.js", to: redirect("/ptx-search.js")
      get "*_/lunr-pretext-search-index.js", to: redirect("/ptx-search.js")
      get ":id/*_.html", to: redirect("/projects/%{id}/share")
    end
    member do
      # First-time seeding of the collaborative doc, and the one point at which a
      # client asks for it to be written out to the project's rows *now* rather
      # than on ProjectDocProjectionJob's own schedule. Everything else about
      # the doc -- joining, catching up, compaction -- is ProjectDocChannel's
      # sync protocol.
      post "doc/seed" => "project_docs#seed", as: "seed_doc"
      post "doc/flush" => "project_docs#flush", as: "flush_doc"
      get "doc/version" => "project_docs#version", as: "doc_version"
      get "share" => "projects#share", as: "share"
      get "source" => "projects#source", as: "share_source"
      get "share/source" => "projects#source", to: redirect("/projects/%{id}/source")
      post "share/copy" => "projects#copy", as: "copy"
      # Automatic backups are restored into a new project; see ProjectBackup.
      post "backups/:backup_id/restore" => "projects#restore_backup", as: "restore_backup"
      get "(*_)/external/:ref" => "projects#content_file", as: "content_file"
      get "(*_)/external/:ref/thumbnail" => "projects#content_thumbnail", as: "content_thumbnail"
      get "(*_)/generated/:element/:ref" => "projects#generated_file", as: "generated_file",
        constraints: { format: "svg" }
      post "preview" => "projects#preview", as: "preview"
      get "*/lunr-pretext-search-index.js", to: redirect("/ptx-search.js")
    end
  end
  resources :announcements, only: %i[index show]

  # Deprecated asset share link (used by old builds to serve up assets).
  get "share_assets/external/:id" => "projects#legacy_content_file", as: "legacy_content_file"
  get "builds/:build_id/files(/*relative_path)", to: "build_files#show", as: "build_file", format: false
  get "builds/:build_id/zip", to: "build_files#zip", as: "build_zip"
  resources :asset_fetches, only: :create
  get "tryit" => "projects#tryit"
  post "tryit/preview" => "projects#preview", as: "tryit_preview"

  # Where the editor reports collaboration failures only the browser can see.
  resources :collab_incidents, only: :create

  get "up" => "rails/health#show", as: :rails_health_check
  # Deliberately *not* folded into /up: this one can fail while the app is
  # perfectly healthy, and restarting the app over it would be the worse outage.
  # Point a monitor at it and alert on it. See CableHealthController.
  get "up/cable" => "cable_health#show", as: :cable_health_check

  root "pages#home"

  # Web app manifest: supplies the icon for installed apps and desktop shortcuts
  get "manifest" => "rails/pwa#manifest", as: :pwa_manifest
end
