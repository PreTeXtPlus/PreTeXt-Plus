# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2026_12_15_120000) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "pg_catalog.plpgsql"
  enable_extension "pgcrypto"

  create_table "active_storage_attachments", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "blob_id", null: false
    t.datetime "created_at", null: false
    t.string "name", null: false
    t.uuid "record_id", null: false
    t.string "record_type", null: false
    t.index ["blob_id"], name: "index_active_storage_attachments_on_blob_id"
    t.index ["record_type", "record_id", "name", "blob_id"], name: "index_active_storage_attachments_uniqueness", unique: true
  end

  create_table "active_storage_blobs", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.bigint "byte_size", null: false
    t.string "checksum"
    t.string "content_type"
    t.datetime "created_at", null: false
    t.string "filename", null: false
    t.string "key", null: false
    t.text "metadata"
    t.string "service_name", null: false
    t.index ["key"], name: "index_active_storage_blobs_on_key", unique: true
  end

  create_table "active_storage_variant_records", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "blob_id", null: false
    t.string "variation_digest", null: false
    t.index ["blob_id", "variation_digest"], name: "index_active_storage_variant_records_uniqueness", unique: true
  end

  create_table "announcements", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.text "body", null: false
    t.datetime "created_at", null: false
    t.boolean "draft", default: true, null: false
    t.boolean "paid_subscribers_only", default: false, null: false
    t.datetime "published_at"
    t.boolean "show_on_homepage", default: false, null: false
    t.string "title", null: false
    t.datetime "updated_at", null: false
  end

  create_table "build_files", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "build_id", null: false
    t.datetime "created_at", null: false
    t.string "relative_path", null: false
    t.datetime "updated_at", null: false
    t.index ["build_id", "relative_path"], name: "index_build_files_on_build_id_and_relative_path", unique: true
    t.index ["build_id"], name: "index_build_files_on_build_id"
  end

  create_table "builds", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.boolean "completed_with_errors", default: false, null: false
    t.datetime "created_at", null: false
    t.string "entry_path"
    t.boolean "errors_accepted", default: false, null: false
    t.text "log"
    t.uuid "project_id", null: false
    t.string "remote_status_url"
    t.integer "status", default: 0, null: false
    t.uuid "target_id", null: false
    t.datetime "updated_at", null: false
    t.index ["project_id"], name: "index_builds_on_project_id"
    t.index ["target_id"], name: "index_builds_on_target_id"
  end

  create_table "collaborations", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "accepted_at"
    t.datetime "created_at", null: false
    t.string "invited_email", null: false
    t.uuid "project_id", null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id"
    t.index ["project_id", "invited_email"], name: "index_collaborations_on_project_id_and_invited_email", unique: true
    t.index ["project_id"], name: "index_collaborations_on_project_id"
    t.index ["user_id"], name: "index_collaborations_on_user_id"
  end

  create_table "collection_memberships", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "collection_id", null: false
    t.uuid "project_id", null: false
    t.integer "position", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["collection_id", "position"], name: "index_collection_memberships_on_collection_id_and_position"
    t.index ["collection_id", "project_id"], name: "index_collection_memberships_on_collection_id_and_project_id", unique: true
    t.index ["project_id"], name: "index_collection_memberships_on_project_id"
  end

  create_table "collections", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "user_id", null: false
    t.string "name", null: false
    t.string "slug", null: false
    t.text "description"
    t.integer "visibility", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["user_id", "slug"], name: "index_collections_on_user_id_and_slug", unique: true
  end

  create_table "contents", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "project_id", null: false
    t.integer "kind", null: false
    t.string "ref", null: false
    t.text "source"
    t.integer "source_format", default: 0, null: false
    t.boolean "is_root", default: false, null: false
    t.text "title"
    t.string "division_type"
    t.jsonb "attrs", default: {}, null: false
    t.string "short_description"
    t.text "description"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "preview_input_digest"
    t.string "path"
    t.index ["project_id", "kind"], name: "index_contents_on_project_id_and_kind"
    t.index ["project_id", "path"], name: "index_contents_on_project_id_and_path", unique: true, where: "(path IS NOT NULL)"
    t.index ["project_id", "ref"], name: "index_contents_on_project_id_and_ref", unique: true
    t.index ["project_id"], name: "index_contents_on_project_id_unique_root", unique: true, where: "is_root"
    t.check_constraint "(kind = 6) = (path IS NOT NULL)", name: "contents_only_a_file_has_a_path"
    t.check_constraint "NOT is_root OR kind = 0", name: "contents_root_is_a_division"
    t.check_constraint "kind <> 0 OR division_type IS NOT NULL", name: "contents_division_has_a_type"
  end

  create_table "legacy_assets", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.text "description"
    t.integer "kind", default: 0, null: false
    t.uuid "project_id", null: false
    t.string "ref"
    t.string "short_description"
    t.text "source"
    t.string "title"
    t.datetime "updated_at", null: false
    t.index ["project_id"], name: "index_legacy_assets_on_project_id"
  end

  create_table "legacy_divisions", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.boolean "is_root", default: false, null: false
    t.uuid "project_id", null: false
    t.string "ref"
    t.text "source"
    t.integer "source_format", default: 0, null: false
    t.datetime "updated_at", null: false
    t.index ["project_id"], name: "index_divisions_on_project_id_unique_root", unique: true, where: "is_root"
    t.index ["project_id"], name: "index_legacy_divisions_on_project_id"
  end

  create_table "legacy_snippets", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "project_id", null: false
    t.string "ref"
    t.text "source"
    t.integer "source_format", default: 0, null: false
    t.datetime "updated_at", null: false
    t.index ["project_id"], name: "index_legacy_snippets_on_project_id"
  end

  create_table "maintenance_windows", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "starts_at", null: false
    t.string "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["starts_at"], name: "index_maintenance_windows_on_starts_at"
  end

  create_table "pay_charges", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.integer "amount", null: false
    t.integer "amount_refunded"
    t.integer "application_fee_amount"
    t.datetime "created_at", null: false
    t.string "currency"
    t.uuid "customer_id", null: false
    t.jsonb "data"
    t.jsonb "metadata"
    t.jsonb "object"
    t.string "processor_id", null: false
    t.string "stripe_account"
    t.uuid "subscription_id"
    t.string "type"
    t.datetime "updated_at", null: false
    t.index ["customer_id", "processor_id"], name: "index_pay_charges_on_customer_id_and_processor_id", unique: true
    t.index ["subscription_id"], name: "index_pay_charges_on_subscription_id"
  end

  create_table "pay_customers", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.jsonb "data"
    t.boolean "default"
    t.datetime "deleted_at", precision: nil
    t.jsonb "object"
    t.uuid "owner_id"
    t.string "owner_type"
    t.string "processor", null: false
    t.string "processor_id"
    t.string "stripe_account"
    t.string "type"
    t.datetime "updated_at", null: false
    t.index ["owner_type", "owner_id", "deleted_at"], name: "pay_customer_owner_index", unique: true
    t.index ["processor", "processor_id"], name: "index_pay_customers_on_processor_and_processor_id", unique: true
  end

  create_table "pay_merchants", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.jsonb "data"
    t.boolean "default"
    t.uuid "owner_id"
    t.string "owner_type"
    t.string "processor", null: false
    t.string "processor_id"
    t.string "type"
    t.datetime "updated_at", null: false
    t.index ["owner_type", "owner_id", "processor"], name: "index_pay_merchants_on_owner_type_and_owner_id_and_processor"
  end

  create_table "pay_payment_methods", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "customer_id", null: false
    t.jsonb "data"
    t.boolean "default"
    t.string "payment_method_type"
    t.string "processor_id", null: false
    t.string "stripe_account"
    t.string "type"
    t.datetime "updated_at", null: false
    t.index ["customer_id", "processor_id"], name: "index_pay_payment_methods_on_customer_id_and_processor_id", unique: true
  end

  create_table "pay_subscriptions", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.decimal "application_fee_percent", precision: 8, scale: 2
    t.datetime "created_at", null: false
    t.datetime "current_period_end", precision: nil
    t.datetime "current_period_start", precision: nil
    t.uuid "customer_id", null: false
    t.jsonb "data"
    t.datetime "ends_at", precision: nil
    t.jsonb "metadata"
    t.boolean "metered"
    t.string "name", null: false
    t.jsonb "object"
    t.string "pause_behavior"
    t.datetime "pause_resumes_at", precision: nil
    t.datetime "pause_starts_at", precision: nil
    t.string "payment_method_id"
    t.string "processor_id", null: false
    t.string "processor_plan", null: false
    t.integer "quantity", default: 1, null: false
    t.string "status", null: false
    t.string "stripe_account"
    t.datetime "trial_ends_at", precision: nil
    t.string "type"
    t.datetime "updated_at", null: false
    t.index ["customer_id", "processor_id"], name: "index_pay_subscriptions_on_customer_id_and_processor_id", unique: true
    t.index ["metered"], name: "index_pay_subscriptions_on_metered"
    t.index ["pause_starts_at"], name: "index_pay_subscriptions_on_pause_starts_at"
  end

  create_table "pay_webhooks", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.jsonb "event"
    t.string "event_type"
    t.string "processor"
    t.datetime "updated_at", null: false
  end

  create_table "projects", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.text "description"
    t.string "dictionary_words", default: [], null: false, array: true
    t.text "docinfo"
    t.integer "document_type", default: 0, null: false
    t.text "html_source"
    t.boolean "is_template", default: false, null: false
    t.integer "language", default: 0, null: false
    t.text "pretext_source"
    t.jsonb "publication_settings", default: {}, null: false
    t.datetime "source_updated_at", default: -> { "CURRENT_TIMESTAMP" }, null: false
    t.text "template_description"
    t.string "title"
    t.datetime "updated_at", null: false
    t.boolean "use_common_docinfo", default: false, null: false
    t.uuid "user_id", null: false
    t.integer "visibility", default: 0, null: false
    t.string "root_element"
    t.uuid "backup_of_id"
    t.integer "backup_tier"
    t.datetime "backed_up_at"
    t.jsonb "projection_issues", default: [], null: false
    t.datetime "projection_checked_at"
    t.text "publication_xml"
    t.index ["backup_of_id", "backup_tier"], name: "index_projects_on_backup_of_id_and_backup_tier", unique: true
    t.index ["is_template"], name: "index_projects_on_is_template"
    t.index ["user_id", "visibility"], name: "index_projects_on_user_id_and_visibility"
    t.index ["user_id"], name: "index_projects_on_user_id"
  end

  create_table "subscription_seats", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "pay_subscription_id", null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.index ["pay_subscription_id"], name: "index_subscription_seats_on_pay_subscription_id"
    t.index ["user_id"], name: "index_subscription_seats_on_user_id"
  end

  create_table "subscription_types", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.text "bulletpoints"
    t.datetime "created_at", null: false
    t.text "description"
    t.boolean "invoiceable"
    t.string "name"
    t.integer "order"
    t.string "stripe_price_id"
    t.integer "trial_days", default: 0, null: false
    t.datetime "updated_at", null: false
  end

  create_table "targets", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "current_build_id"
    t.string "kind", default: "website", null: false
    t.datetime "last_built_at"
    t.uuid "latest_build_id"
    t.string "name", null: false
    t.jsonb "options", default: {}, null: false
    t.integer "position", default: 0, null: false
    t.uuid "project_id", null: false
    t.jsonb "publication_settings", default: {}, null: false
    t.boolean "published", default: false, null: false
    t.string "slug", null: false
    t.datetime "updated_at", null: false
    t.text "publication_xml"
    t.boolean "auto_build", default: false, null: false
    t.datetime "permanent_at"
    t.index ["project_id", "slug"], name: "index_targets_on_project_id_and_slug", unique: true
    t.index ["project_id"], name: "index_targets_on_project_id"
  end

  create_table "terms", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.text "content"
    t.datetime "created_at", null: false
    t.integer "policy_type", default: 0, null: false
    t.datetime "updated_at", null: false
  end

  create_table "users", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.boolean "admin", default: false
    t.text "common_docinfo"
    t.datetime "confirmation_sent_at"
    t.string "confirmation_token"
    t.datetime "confirmed_at"
    t.datetime "created_at", null: false
    t.datetime "current_sign_in_at"
    t.string "current_sign_in_ip"
    t.datetime "deletion_requested_at"
    t.string "email", null: false
    t.string "encrypted_password", null: false
    t.boolean "honor_invoices", default: false
    t.datetime "last_sign_in_at"
    t.string "last_sign_in_ip"
    t.string "name"
    t.uuid "privacy_id"
    t.jsonb "publication_settings", default: {}, null: false
    t.datetime "remember_created_at"
    t.datetime "reset_password_sent_at"
    t.string "reset_password_token"
    t.integer "sign_in_count", default: 0, null: false
    t.boolean "subscription_reminders"
    t.uuid "tos_id"
    t.string "unconfirmed_email"
    t.datetime "updated_at", null: false
    t.string "username"
    t.datetime "student_benefits_until"
    t.text "publication_xml"
    t.index "lower((username)::text)", name: "index_users_on_lower_username", unique: true
    t.index ["confirmation_token"], name: "index_users_on_confirmation_token", unique: true
    t.index ["deletion_requested_at"], name: "index_users_on_deletion_requested_at", where: "(deletion_requested_at IS NOT NULL)"
    t.index ["email"], name: "index_users_on_email", unique: true
    t.index ["privacy_id"], name: "index_users_on_privacy_id"
    t.index ["reset_password_token"], name: "index_users_on_reset_password_token", unique: true
    t.index ["tos_id"], name: "index_users_on_tos_id"
  end

  create_table "workshops", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "title", null: false
    t.datetime "start_time", null: false
    t.string "link", null: false
    t.boolean "free", default: false, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["start_time"], name: "index_workshops_on_start_time"
  end

  create_table "y_document_updates", force: :cascade do |t|
    t.bigint "document_id", null: false
    t.binary "payload", null: false
    t.boolean "pending", default: false, null: false
    t.datetime "created_at", null: false
    t.index ["document_id", "pending"], name: "index_y_document_updates_on_document_id_and_pending"
  end

  create_table "y_documents", force: :cascade do |t|
    t.string "key", null: false
    t.string "record_type"
    t.uuid "record_id"
    t.string "name"
    t.binary "state"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["key"], name: "index_y_documents_on_key", unique: true
    t.index ["record_type", "record_id", "name"], name: "index_y_documents_on_record_and_name", unique: true, where: "(record_type IS NOT NULL)"
  end

  add_foreign_key "active_storage_attachments", "active_storage_blobs", column: "blob_id"
  add_foreign_key "active_storage_variant_records", "active_storage_blobs", column: "blob_id"
  add_foreign_key "build_files", "builds"
  add_foreign_key "builds", "projects"
  add_foreign_key "builds", "targets"
  add_foreign_key "collaborations", "projects"
  add_foreign_key "collaborations", "users"
  add_foreign_key "collection_memberships", "collections"
  add_foreign_key "collection_memberships", "projects"
  add_foreign_key "collections", "users"
  add_foreign_key "contents", "projects"
  add_foreign_key "pay_charges", "pay_customers", column: "customer_id"
  add_foreign_key "pay_charges", "pay_subscriptions", column: "subscription_id"
  add_foreign_key "pay_payment_methods", "pay_customers", column: "customer_id"
  add_foreign_key "pay_subscriptions", "pay_customers", column: "customer_id"
  add_foreign_key "projects", "projects", column: "backup_of_id"
  add_foreign_key "projects", "users"
  add_foreign_key "subscription_seats", "pay_subscriptions"
  add_foreign_key "subscription_seats", "users"
  add_foreign_key "targets", "projects"
  add_foreign_key "y_document_updates", "y_documents", column: "document_id"
end
