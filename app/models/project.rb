class Project < ApplicationRecord
  # The assembled source a build used to read, kept in the table as a rollback path
  # (see AddRootElementToProjects) but read and written by nothing. Ignored so every
  # project query stops loading a whole book it will not look at -- the dashboard
  # lists projects by the dozen -- and so the eventual migration dropping it cannot
  # break a process still running with the column in its cached schema.
  self.ignored_columns += [ "pretext_source" ]
  # The root division's element type, stored here while it lived only in that
  # division's source. It is the division's own `division_type` column now (see
  # #structural_document_type); kept, unread, until a migration drops it.
  self.ignored_columns += [ "root_element" ]

  # Publisher options for every output of this project, overriding the owner's account
  # defaults and overridden in turn by any one output. See Publication::Settings.
  include HasPublicationSettings

  belongs_to :user

  # Collaborators (and pending invitations) die with the project; the users
  # themselves are of course untouched.
  has_many :collaborations, dependent: :destroy
  has_many :collaborators, -> { merge(Collaboration.accepted) },
    through: :collaborations, source: :user

  # The shared Yjs document backing real-time collaborative editing lives in
  # yrby's store rather than in an association here, because it is addressed by
  # an opaque key and the server -- not this record -- is what integrates its
  # updates. See ProjectDoc, #collaborative? and #reset_collaborative_doc!.

  # Everything the document is made of: its divisions, snippets, exercises, interactives and assets
  # (see Content). dependent: :destroy so deleting a project drops all of it,
  # attached files included -- none of it has a life outside its project. Only
  # this association cascades; the per-kind ones below are views of it.
  has_many :contents, dependent: :destroy

  # Each kind as a collection of its own, which is how the editor sends them
  # (`divisions_attributes`, ...) and how nearly everything reads them. A record
  # built through `divisions` or `snippets` takes its kind from the scope; an
  # asset says which kind of asset it is itself.
  has_many :divisions, -> { divisions }, class_name: "Content", inverse_of: :project
  has_many :snippets, -> { snippets }, class_name: "Content", inverse_of: :project
  # Exercises and interactives together (Content::EXERCISE_POOL_KINDS), as
  # `assets` is both kinds of asset: the editor keeps them in one pool, because
  # the same placeholders resolve against both. A record built here starts as
  # an exercise unless it says it is an interactive (see #exercises_attributes=).
  has_many :exercises, -> { exercise_pool.create_with(kind: :exercise) }, class_name: "Content", inverse_of: :project
  has_many :interactives, -> { interactives }, class_name: "Content", inverse_of: :project
  # What interactives load from the external directory, and data files (Content::FileBehavior).
  has_many :files, -> { project_files }, class_name: "Content", inverse_of: :project
  has_many :assets, -> { assets }, class_name: "Content", inverse_of: :project
  # allow_destroy lets the editor remove a record by sending `_destroy: true`.
  accepts_nested_attributes_for :divisions, :snippets, :exercises, :assets, :files, allow_destroy: true

  has_many :targets, dependent: :destroy
  has_many :builds, dependent: :destroy

  # The owner's collections this project is filed in. Only the owner files a
  # project, so a change of owner takes it out of all of them; see
  # #leave_collections.
  has_many :collection_memberships, dependent: :destroy
  has_many :collections, through: :collection_memberships

  # Every nested collection accepts ids the editor minted itself; see
  # #tolerate_client_minted_ids for why, and for what these overrides do.
  # Divisions additionally never lose their root this way; see #keep_root_division.
  def divisions_attributes=(attributes)
    super(keep_root_division(tolerate_client_minted_ids(divisions, attributes)))
  end

  def assets_attributes=(attributes)
    super(tolerate_client_minted_ids(assets, attributes))
  end

  def snippets_attributes=(attributes)
    super(tolerate_client_minted_ids(snippets, attributes))
  end

  # An entry may say which kind of the pool it is; any other `kind` is not this
  # collection's to set, and is dropped.
  def exercises_attributes=(attributes)
    entries = tolerate_client_minted_ids(exercises, attributes)
    if entries.is_a?(Array)
      entries = entries.map do |entry|
        kind = entry[:kind] || entry["kind"]
        Content::EXERCISE_POOL_KINDS.include?(kind.to_s) ? entry : entry.except(:kind, "kind")
      end
    end
    super(entries)
  end

  def files_attributes=(attributes)
    super(tolerate_client_minted_ids(files, attributes))
  end

  enum :document_type, { article: 0, book: 1, slideshow: 2 }, default: :article, suffix: true, validate: true

  # The document's content language, written to the generated PreTeXt root
  # element's @xml:lang. Keys are the literal BCP-47 codes so `language`
  # itself is the attribute value -- no separate code lookup needed. Keep in
  # sync with packages/web-editor/src/languages.ts, which drives the dropdown.
  enum :language, {
    "en-US": 0, "af-ZA": 1, "bg-BG": 2, "ca-ES": 3, "cs-CZ": 4, "de-DE": 5,
    "es-ES": 6, "fi-FI": 7, "fr-CA": 8, "fr-FR": 9, "hu-HU": 10, "it-IT": 11,
    "pt-BR": 12, "pt-PT": 13
  }, default: "en-US", validate: true

  # Gates listing on the owner's /users/:username profile page only -- it does not
  # change who can open the project itself (see Ability). unlisted exists for a link
  # an author wants to hand out without appearing in their public index.
  enum :visibility, { private: 0, unlisted: 1, public: 2 }, default: :private, suffix: true, validate: true

  scope :publicly_listed, -> { where(visibility: :public) }

  # Templates are curated projects the PreTeXt.Plus team flags (via the admin
  # UI) as starting points; picking one duplicates it into the chooser's account.
  # A template is otherwise an ordinary project for its owner: it still appears
  # in their project list (badged, so they know edits affect what new users
  # start from) and still counts against their quota.
  scope :templates, -> { where(is_template: true) }

  scope :accessible_to, ->(user) {
    where(user: user).or(where(id: user.shared_projects.select(:id)))
  }

  # Automatic backups (see ProjectBackup) are Project rows too, so that restoring
  # one is just a full_dup, but they are not projects anyone should ever meet as
  # such: not on a dashboard, not in search, not behind a /projects/:id URL. Hiding
  # them here rather than at each call site is what makes that hold for every
  # query that already exists and every one written later. Reach them only
  # through #backups (Project.unscoped), from the project they back up.
  default_scope { where(backup_of_id: nil).order(updated_at: :desc) }

  # A backup's slot in the rotation, and how old the backup in that slot may get
  # before the next one down is promoted over it. Ordered youngest first.
  BACKUP_TIERS = {
    recent: 10.minutes,
    hourly: 1.hour,
    three_hourly: 3.hours,
    daily: 1.day
  }.freeze
  enum :backup_tier, BACKUP_TIERS.keys.each_with_index.to_h, prefix: :backup

  # Attributes a build actually consumes. Changing any of them makes every built target
  # stale; changing `visibility` or `description` does not. Contents bump the same
  # timestamp from their own `belongs_to ... touch:`.
  SOURCE_ATTRIBUTES = %w[ title language docinfo use_common_docinfo document_type publication_xml ].freeze

  # Slug omitted deliberately: Target derives "website" from this name like it does for
  # every other output, so there is one rule rather than one rule and an exception.
  DEFAULT_TARGET = { name: "Website", kind: "website" }.freeze

  # A website is a legal output for a slideshow, but it is not what someone who just
  # asked for slides wants waiting for them on the dashboard.
  DEFAULT_SLIDESHOW_TARGET = { name: "Slides", kind: "revealjs" }.freeze

  # The mirror of Target's own check, and the one that is easy to miss: Rails does not
  # re-validate children when the parent changes, so without this, converting a slideshow
  # to an article would silently leave a reveal.js target behind to fail at the build
  # server for reasons the author cannot see from the dashboard.
  validate :targets_supported_by_document_type, if: :document_type_changed?

  before_validation :stamp_source_updated_at, if: -> { (changed & SOURCE_ATTRIBUTES).any? }
  before_validation(on: :create) { self.source_updated_at ||= Time.current }
  # Every project starts with exactly one root division; Content keeps it that
  # way from then on.
  before_validation :build_root_division, on: :create
  validate :exactly_one_root_division, on: :create
  # Built (not created) so it saves in the same transaction as the project. Skipped when
  # targets are already present, which is how full_dup carries a project's own set over.
  before_create :build_default_target
  # The collaborative document is addressed by key rather than held through an
  # association, so nothing cascades to it on its own.
  after_destroy { ProjectDoc.reset!(self) }
  # The user's `has_many :projects, dependent: :destroy` goes through the default
  # scope and so never sees a backup; backups go with the project they belong to.
  before_destroy { backups.destroy_all }

  # "Private" is supposed to mean nothing here is publicly reachable, so it has to take
  # every published target down with it, not just stop listing the project. update_all
  # because these are denormalized flags, not a change worth a callback chain per row
  # (mirrors Target#sync_from_builds! using update_columns for the same reason).
  after_update :unpublish_targets_if_private, if: :saved_change_to_visibility?
  # ...which a permanent output promised never to be. Refused rather than escalated: the
  # author removes those outputs on purpose, or the project stays reachable.
  validate :permanent_targets_block_private, if: :will_save_change_to_visibility?
  # Collections belong to the previous owner, who no longer owns this project.
  after_update :leave_collections, if: :saved_change_to_user_id?

  def backup?
    backup_of_id.present?
  end

  # A method rather than a has_many: the association's `backup_of_id = ?` and the
  # default scope's `backup_of_id IS NULL` would otherwise both apply.
  def backups
    Project.unscoped.where(backup_of_id: id).order(:backup_tier)
  end

  def root_division
    divisions.find_by(is_root: true)
  end

  # The root elements a document can open with -- the same vocabulary as
  # document_type, deliberately (see railsToEditorState).
  ROOT_ELEMENT_TYPES = %w[ article book slideshow ].freeze

  # document_type as it should read for anything keyed to the document's actual
  # structure -- Publication::Catalog's article/book-specific numbering options,
  # chiefly. The `document_type` column alone cannot answer that: the TOC lets an
  # author switch a document between article and book freely, by design, and that
  # choice never reaches this row (ProjectsController#project_params excludes
  # document_type from :update on purpose -- it also carries the deck axis, which
  # *is* fixed at creation).
  #
  # What the author switched is the root division's own type -- its
  # `division_type`, the element its document is assembled with -- so that is
  # what this reads.
  #
  # Falls back to `document_type` for a root without one of the root elements,
  # which validation keeps from being saved but which a record still being built
  # may be.
  def structural_document_type
    root_division&.division_type.presence_in(ROOT_ELEMENT_TYPES) || document_type
  end

  # Until this moment every owner gets the subscriber (unlimited) cap as a
  # feature preview; from it on, free owners are back to 1. Nothing needs
  # deploying when it passes.
  #
  # COLLAB PREVIEW CLEANUP (after Nov 1, 2026): delete this comment, the
  # constant, and self.collaboration_preview? below. Every other spot to
  # clean up carries this same tag -- `grep -rn "COLLAB PREVIEW CLEANUP" app test`.
  COLLABORATION_PREVIEW_ENDS = Time.find_zone("Pacific Time (US & Canada)").local(2026, 11, 1)

  def self.collaboration_preview?
    Time.current < COLLABORATION_PREVIEW_ENDS
  end

  # How many collaborators (accepted + pending invites) this project may have.
  # Keyed to the OWNER's standing, not the inviter's or invitee's. Enforced
  # only when adding (see Collaboration#within_collaborator_limit), so a lapsed
  # subscription -- or the end of the preview -- grandfathers existing
  # collaborators rather than evicting them.
  #
  # COLLAB PREVIEW CLEANUP (after Nov 1, 2026): drop
  # `|| Project.collaboration_preview?` below, and "-- or the end of the
  # preview --" from the comment above.
  def collaborator_limit
    return Float::INFINITY if user.has_subscriber_benefits? || Project.collaboration_preview?
    1
  end

  # Words the authors have taught the editor's spell checker ("Add to
  # dictionary"). They live on the project, not on the browser or the user, for
  # the same reason the source does: a co-author has to see the same book. A
  # textbook is full of correct words no general dictionary carries -- notation,
  # place and person names, the vocabulary of the field -- and without this the
  # squiggles are noise by chapter two.
  MAX_DICTIONARY_WORDS = 5000
  MAX_DICTIONARY_WORD_LENGTH = 64
  # A letter followed by letters, combining marks, apostrophes or hyphens.
  # Anything else reaching this endpoint is a stray selection, not a word an
  # author means to declare correct.
  DICTIONARY_WORD_FORMAT = /\A\p{L}[\p{L}\p{M}'’-]*\z/

  # Adds one word, idempotently. Returns false only if the word itself is
  # unusable -- an addition dropped for already being there, or for the cap, is
  # the outcome the caller wanted either way.
  #
  # The append happens in SQL rather than as a read-modify-write, because two
  # collaborators (or one author in two tabs) adding words in the same moment
  # would otherwise each save an array that omits the other's word. For the same
  # reason the duplicate check is part of that statement instead of a Ruby-side
  # `include?`.
  #
  # update_all, so no callbacks and no updated_at bump: teaching the checker a
  # word is not an edit to the book, and must not restack the dashboard or make
  # every built target look stale. It also leaves the in-memory record alone,
  # which is what we want -- writing the attribute back would mark it dirty, and
  # the next save of an unrelated change would push that now-stale array over
  # whatever the other collaborators have added since.
  def add_dictionary_word(word)
    word = word.to_s.strip
    return false unless word.length.between?(1, MAX_DICTIONARY_WORD_LENGTH)
    return false unless word.match?(DICTIONARY_WORD_FORMAT)

    # unscoped: `update_all` on the default ordered scope would carry an ORDER BY
    # into an UPDATE, which Postgres rejects.
    self.class.unscoped.where(id: id)
      .where("cardinality(dictionary_words) < ?", MAX_DICTIONARY_WORDS)
      .where.not(
        "EXISTS (SELECT 1 FROM unnest(dictionary_words) AS existing WHERE lower(existing) = lower(?))",
        word
      )
      .update_all([ "dictionary_words = array_append(dictionary_words, ?)", word ])
    true
  end

  def editable_by?(other_user)
    return false if other_user.nil?
    other_user == user || collaborators.include?(other_user)
  end

  # How `user` relates to this project, for display purposes -- nil if they have
  # no access at all (editable_by? is the authorization question; this is "which
  # label do we show them").
  def access(user)
    return nil if user.nil?
    return :owned if user_id == user.id
    :shared if collaborators.include?(user)
  end

  # Hands the project to `new_owner`, an existing accepted collaborator, and
  # folds the previous owner into the roster in their place. Available
  # regardless of the new owner's subscription tier -- benefits already follow
  # whoever owns the project (collaborator_limit, target_quota, ...), so a
  # transfer just moves whose plan the project runs on. skip_limit_check keeps
  # the swap from tripping the new owner's own limit: the collaborator count
  # never actually grows.
  def transfer_ownership_to!(new_owner)
    previous_owner = user
    return false if new_owner == previous_owner

    transaction do
      collaborations.find_by!(user: new_owner).destroy!
      update!(user: new_owner)
      # Backups belong to whoever owns the project, so they don't hold a foreign
      # key on an account that has nothing to do with it any more.
      backups.update_all(user_id: new_owner.id)
      collaborations.create!(
        user: previous_owner, invited_email: previous_owner.email,
        accepted_at: Time.current, skip_limit_check: true
      )
    end
    true
  rescue ActiveRecord::RecordInvalid, ActiveRecord::RecordNotFound
    false
  end

  # Real-time collaborative editing is on whenever anyone besides the owner
  # holds (or is invited to) edit access. The editor also runs collaboratively
  # for the owner's own solo sessions on such a project, so the shared doc
  # never falls behind the divisions materialized from it.
  def collaborative?
    collaborations.any?
  end

  # Drop the shared doc and its update log. Called when the last collaboration
  # is removed: from then on the owner edits solo (non-collaborative autosave
  # writes divisions directly, leaving a persisted doc stale), so the doc is
  # reseeded from the divisions if collaboration ever starts again.
  def reset_collaborative_doc!
    ProjectDoc.reset!(self)
  end

  def effective_docinfo
    if use_common_docinfo? && user&.common_docinfo.present?
      user.common_docinfo
    else
      docinfo
    end
  end

  def self.default_docinfo
    DEFAULT_DOCINFO
  end

  def set_default_docinfo
    self.docinfo = DEFAULT_DOCINFO
  end

  def common_docinfo
    user.common_docinfo
  end

  def tryit_json
    {
      title: self.title,
      docinfo: self.docinfo,
      divisions: self.divisions.map { |d|
        {
          id: d.id || d.ref, ref: d.ref, is_root: d.is_root, source: d.source, source_format: d.source_format,
          title: d.title, division_type: d.division_type, attrs: d.attrs
        }
      },
      # Shaped as assets/_asset.json.jbuilder does, but with no row to serve a
      # picture from: each image's is a static file named after its ref.
      assets: self.assets.map { |a|
        picture = ActionController::Base.helpers.image_path("tryit/#{a.ref}.svg")
        {
          id: a.id || a.ref, ref: a.ref, kind: a.kind, source: a.source, source_format: a.source_format,
          title: a.title, short_description: a.short_description, preview_input_digest: a.preview_input_digest,
          path: picture, thumbnail_path: picture, extension: "svg", content_type: "image/svg+xml"
        }
      }
    }.to_json
  end

  DEFAULT_DOCINFO = File.read Rails.root.join("app", "default_docs", "docinfo.xml")

  TRYIT_DOCINFO = File.read Rails.root.join("app", "default_docs", "tryit", "docinfo.xml")
  TRYIT_ROOT_SOURCE = File.read Rails.root.join("app", "default_docs", "tryit", "root.tex")
  TRYIT_PRETEXT_SOURCE = File.read Rails.root.join("app", "default_docs", "tryit", "pretext.xml")
  TRYIT_MARKDOWN_SOURCE = File.read Rails.root.join("app", "default_docs", "tryit", "markdown.md")
  TRYIT_PREFIGURE_SOURCE = File.read(Rails.root.join("app", "default_docs", "tryit", "my-prefigure.xml")).chomp
  # What app/assets/images/tryit/my-prefigure.svg was drawn from (Content#render_input):
  # the source above and the macros in the docinfo. After changing either, draw it again
  # by opening the image at /tryit and choosing Download SVG, and put the digest that
  # test/models/project_test.rb asks for here.
  TRYIT_PREFIGURE_DIGEST = "1447abd5f4971339c2d7d46644eeba81d2e51c8b67790cc3d3806ef4f7a07862"

  def full_dup(new_owner = nil)
    duplicate = Project.build(self.dup.attributes)
    if new_owner.present?
      duplicate.user = new_owner
    end
    duplicate.title = "Copy of #{title}"
    duplicate.is_template = false
    # A copy of a backup (which is what restoring one is) is an ordinary project;
    # ProjectBackup sets these again on the copies it means to keep as backups.
    duplicate.backup_of_id = duplicate.backup_tier = duplicate.backed_up_at = nil
    # Carry the target *configuration* but none of its build history, and never the
    # published flag or permanence -- a copy is not entitled to the original's public URLs. All three
    # denormalized build pointers have to go: leaving latest_build_id behind (as this
    # once did) points a fresh, build-less target at the *original* project's build --
    # cancel, the log page, and every other build-scoped route then 404 for it, because
    # that build's project_id is the original's, not the copy's. Auto-build is left
    # off too: it follows the owner's plan, and whoever owns the copy opts in themselves.
    targets.each do |target|
      duplicate.targets.build(
        target.dup.attributes.except("current_build_id", "latest_build_id", "last_built_at",
                                     "published", "permanent_at", "auto_build")
      )
    end
    # Each record is owned directly by its project, so a duplicate needs a
    # genuinely independent row: copy its attributes (dup clears `id`, so this
    # gets a fresh one) and re-attach the SAME file blobs -- no bytes are
    # re-uploaded, only new active_storage_attachments rows are created once
    # `duplicate` saves. Built through the per-kind collections, which are what
    # the root-division checks below read.
    [ [ divisions, duplicate.divisions ], [ snippets, duplicate.snippets ], [ exercises, duplicate.exercises ],
      [ assets, duplicate.assets ], [ files, duplicate.files ] ].each do |originals, copies|
      originals.each do |content|
        copy = copies.build(content.dup.attributes)
        copy.files = content.files.blobs if content.files.attached?
      end
    end
    duplicate
  end

  # Build a user's own project from this template: a deep copy (divisions,
  # assets, docinfo) via full_dup, but stripped of its template identity and
  # keeping the template's own title rather than "Copy of ...".
  def instantiate_from_template_for(new_owner)
    copy = full_dup(new_owner)
    copy.title = "#{title} (generated from template)"
    copy.template_description = nil
    copy
  end

  def self.tryit
    project = self.new(title: "Try PreTeXt.Plus!")
    project.docinfo = TRYIT_DOCINFO
    project.divisions.build(ref: "tryit", is_root: true, division_type: "article", title: "Try PreTeXt.Plus!",
      source_format: :latex, source: TRYIT_ROOT_SOURCE)
    project.divisions.build(ref: "tryit-xml", division_type: "section", title: "Classic PreTeXt XML",
      source_format: :pretext, source: TRYIT_PRETEXT_SOURCE)
    project.divisions.build(ref: "tryit-markdown", division_type: "section", title: "Markdown-style PreTeXt",
      source_format: :markdown, source: TRYIT_MARKDOWN_SOURCE)
    project.assets.build(ref: "my-prefigure", kind: :authored_asset, title: "My PreFigure",
      short_description: "Graph of f(x) = e^(x/3) cos(x) on a grid, with the point (1, f(1)) marked.",
      source_format: :prefigure, source: TRYIT_PREFIGURE_SOURCE, preview_input_digest: TRYIT_PREFIGURE_DIGEST)
    project
  end

  private

    # Rails' nested attributes assume every id it is handed came from the
    # database: an entry whose id names no row raises RecordNotFound, and so
    # does a `_destroy` for a row that is already gone. Neither assumption
    # survives collaborative editing, where the editor mints record ids itself
    # (both tables use uuid primary keys, so it can) and any number of peers
    # may send the same create, or the same destroy, at once.
    #
    # Relaxing exactly those two cases is what turns a create into an upsert
    # and a destroy into something safe to retry:
    #
    #   * an unknown id is *built* under that id, so the entry inserts a row
    #     rather than raising -- which is how a division/asset the editor
    #     created reaches the database at all now that it no longer asks the
    #     server for an id first;
    #   * a `_destroy` naming an unknown id is dropped, since the row being
    #     gone is the outcome the caller wanted. A collaborator who removes a
    #     division persists that removal immediately, and the session leader's
    #     next bulk save re-sends it from the doc's tombstones; without this,
    #     the second of those two requests would fail and take the whole save
    #     down with it.
    #
    # Everything else is passed through untouched, so solo editing (where every
    # id really did come from the database) behaves exactly as before.
    #
    # `load_target` (rather than `load`) because it is the association itself,
    # not the relation wrapping it, that has to come back loaded: Rails only
    # consults the in-memory target to decide whether an id exists when
    # `association.loaded?` is true, and otherwise re-queries the table, where
    # the records built here do not yet exist.
    def tolerate_client_minted_ids(association, attributes)
      entries = nested_attribute_entries(attributes)
      return attributes if entries.empty?

      association.load_target
      known = association.filter_map { |record| record.id&.to_s }.to_set
      # Ids this project holds as some *other* kind of content. One of those
      # can't be built here -- the row exists -- nor updated through this
      # collection, which doesn't hold it; a client naming one is confused, and
      # the entry is dropped rather than failing the save on a primary key.
      elsewhere = contents.where.not(id: known.to_a).pluck(:id).map(&:to_s).to_set

      entries.filter_map do |entry|
        id = (entry[:id] || entry["id"]).presence&.to_s
        next entry if id.nil? || known.include?(id)
        next nil if elsewhere.include?(id)
        next nil if ActiveModel::Type::Boolean.new.cast(entry[:_destroy] || entry["_destroy"])

        association.build(id: id)
        known << id
        entry
      end
    end

    # The root division is the document itself, so it goes only with its project
    # (through `dependent: :destroy`), never through a nested `_destroy`.
    # Content refuses the destroy itself (see Content::DivisionBehavior#keep_root), but from here
    # that refusal would raise out of the save; the `_destroy` is dropped instead,
    # since the editor re-sends tombstones until they stick (see
    # #tolerate_client_minted_ids) and would otherwise block every later save.
    #
    # Runs after #tolerate_client_minted_ids, which has already loaded the target.
    def keep_root_division(attributes)
      entries = nested_attribute_entries(attributes)
      return attributes if entries.empty?

      root_ids = divisions.select(&:is_root?).filter_map { |division| division.id&.to_s }
      return attributes if root_ids.empty?

      entries.map do |entry|
        id = (entry[:id] || entry["id"]).presence&.to_s
        root_ids.include?(id) ? entry.except(:_destroy, "_destroy") : entry
      end
    end

    # A caller that supplied no root (POST /projects with only a title) gets the
    # default one, exactly as #new offers it.
    def build_root_division
      return if divisions.any?(&:is_root?)

      divisions.build(is_root: true, ref: "document", division_type: document_type)
    end

    def exactly_one_root_division
      roots = divisions.reject(&:marked_for_destruction?).count(&:is_root?)
      errors.add(:divisions, "must include exactly one root division") unless roots == 1
    end

    # Nested attributes reach a model either as an array of entries or as the
    # index-keyed hash a multipart form produces (`[assets_attributes][0][ref]`,
    # which is how an asset upload carries its file). Normalize to an array --
    # Rails accepts either shape back.
    def nested_attribute_entries(attributes)
      return attributes if attributes.is_a?(Array)
      return [] unless attributes.respond_to?(:each_pair)

      [].tap { |entries| attributes.each_pair { |_index, entry| entries << entry } }
    end

    def stamp_source_updated_at
      self.source_updated_at = Time.current
    end

    # Note this runs after validation, so what it builds is never checked against
    # Target#kind_available_for_document_type. That is safe only because the kind is
    # derived from the document type rather than taken from the caller -- this hook is
    # not the place to trust user input, now or later.
    def build_default_target
      return if backup? || targets.any?

      targets.build(**(slideshow_document_type? ? DEFAULT_SLIDESHOW_TARGET : DEFAULT_TARGET))
    end

    def leave_collections
      collection_memberships.destroy_all
    end

    def permanent_targets_block_private
      return unless private_visibility?
      return unless targets.any?(&:permanent?)

      errors.add(:visibility, "can't be Private while this project has permanent outputs. Remove them first")
    end

    def unpublish_targets_if_private
      return unless private_visibility?

      targets.where(published: true).update_all(published: false)
    end

    # Names the targets standing in the way rather than just refusing, because the author
    # has to go delete them and the dashboard will not tell them which.
    def targets_supported_by_document_type
      blocked = targets.reject { |target| target.kind_config&.available_for?(document_type) }
      return if blocked.empty?

      errors.add(:document_type,
                 "cannot change to #{document_type} while this project has " \
                 "#{blocked.map(&:name).to_sentence} — remove #{blocked.one? ? 'it' : 'them'} first")
    end
end
