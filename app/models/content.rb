# One piece of a project's content: a division of the document, a snippet, an
# exercise, an interactive, an asset, or a file (what an interactive loads, or a
# data file the document uses). `kind` says which.
#
# They share a table because they share almost everything that matters: every
# one is named by a `ref` that a `<plus:* ref="..."/>` placeholder elsewhere in
# the project resolves against, in a single namespace (the placeholder's tag,
# not the ref, says which kind it expects), so refs are unique per project
# across all kinds -- one unique index rather than three tables checking each
# other by hand. Each carries a `source` in some format, and a build consumes
# all of them.
#
# A record's metadata lives in columns, never in its source. In particular a
# division's `source` is its *body*: its element -- type, title, xml:id and
# label (both its ref) and any other attributes -- is built from the columns when the
# project is assembled (see the web-editor's `wrapDivisionSource`), in all three
# markup styles.
#
# Kind-specific rules live in Content::DivisionBehavior, Content::AssetBehavior,
# Content::FileBehavior and Content::GeneratedAssetBehavior (an authored asset in a generator's
# format), each applying only to its own records; serving attached files is
# Content::AttachedFiles, for every kind.
class Content < ApplicationRecord
  include Content::AttachedFiles
  include Content::DivisionBehavior
  include Content::AssetBehavior
  include Content::GeneratedAssetBehavior
  include Content::FileBehavior

  # touch: bumps source_updated_at *and* updated_at on the project. The editor
  # saves content through nested attributes, which leaves the projects row itself
  # unchanged, so without this neither "last edited" nor build staleness has a
  # timestamp to trust.
  belongs_to :project, touch: :source_updated_at

  # Any content may carry attachments, served by Content::AttachedFiles; only
  # assets use them so far, and only one each: a file asset's upload, a generated
  # asset's preview picture (see Content::AssetBehavior).
  has_many_attached :files

  # The file/authored distinction an asset used to keep in a column of its own
  # is part of `kind` itself, so one enum says everything about what a record is.
  #
  # scopes: false because the generated scopes would be singular (`division`,
  # `file_asset`); the plural ones below read better at every call site and
  # include the one grouping the enum cannot express, `assets`.
  enum :kind, { division: 0, snippet: 1, file_asset: 2, authored_asset: 3, exercise: 4, interactive: 5, project_file: 6 },
    scopes: false, validate: true

  # `project_file` and not `file`: that word is taken, as the old spelling of
  # `file_asset` (Content::AssetBehavior::LEGACY_ASSET_KINDS).
  ASSET_KINDS = %w[ file_asset authored_asset ].freeze
  # What an account's asset limit counts (User#asset_quota): its assets, and every
  # project file. See docs/data-files-plan.md, Decision 1.
  ASSET_QUOTA_KINDS = [ *ASSET_KINDS, "project_file" ].freeze
  # The kinds an exercise-like placeholder (<plus:exercise>, <plus:project>,
  # <plus:interactive>, ...) resolves against. They travel together, as the
  # two asset kinds do: one collection in the editor, in the project's JSON and
  # in the collaborative document, where both are "exercise".
  EXERCISE_POOL_KINDS = %w[ exercise interactive ].freeze

  scope :divisions, -> { where(kind: :division) }
  scope :snippets, -> { where(kind: :snippet) }
  scope :exercises, -> { where(kind: :exercise) }
  scope :interactives, -> { where(kind: :interactive) }
  scope :exercise_pool, -> { where(kind: EXERCISE_POOL_KINDS) }
  scope :project_files, -> { where(kind: :project_file) }
  scope :assets, -> { where(kind: ASSET_KINDS) }
  scope :counted_as_assets, -> { where(kind: ASSET_QUOTA_KINDS) }

  # The format of `source`, which decides how it is edited and how it reaches the
  # assembled document. Divisions and snippets are prose in one of three markup
  # styles. An asset's source is the inside of its <image>: PreTeXt, except that
  # an authored asset may instead be written in a generator's own language, which
  # makes it a generated asset (Content::GeneratedAssetBehavior::FORMATS). A key
  # added for a generator is the web-editor's id for it. A snippet may also be
  # `raw`: verbatim text, inserted into the assembled document as CDATA.
  # `doenetml` is a Doenet activity (see INTERACTIVE_FORMATS). A file's text is `raw`.
  enum :source_format, { pretext: 0, latex: 1, markdown: 2, prefigure: 3, tikz: 4, asymptote: 5, sageplot: 6, doenetml: 7, raw: 8 },
    default: :pretext, suffix: true, validate: true

  # Every line of a source ends in a single "\n", whatever it was written or
  # imported with. Windows' "\r\n" is not just untidy: the LaTeX converter
  # counts "\r" and "\n" as a line end each, so a CRLF source came out with a
  # paragraph per line. XML reads all three endings as "\n" anyway, so nothing
  # is lost by settling on it here, where every write passes -- the editor's
  # save, the collaborative document's projection, an import.
  #
  # The editor keeps its own buffers to the same rule (the web-editor's
  # `normalizeLineEndings`); this is what makes it true of the rows no matter
  # which client, or which version of one, wrote them.
  def self.normalize_line_endings(text)
    text.include?("\r") ? text.gsub(/\r\n?/, "\n") : text
  end

  normalizes :source, with: ->(source) { normalize_line_endings(source) }

  PROSE_FORMATS = %w[ pretext latex markdown ].freeze
  SNIPPET_FORMATS = [ *PROSE_FORMATS, "raw" ].freeze

  validates :ref, format: REF_REGEX, presence: true, uniqueness: { scope: :project_id }
  validates :path, absence: true, unless: :project_file?
  validates :source_format, inclusion: { in: PROSE_FORMATS }, if: :division?
  validates :source_format, inclusion: { in: SNIPPET_FORMATS }, if: :snippet?
  validates :source_format, inclusion: { in: %w[ pretext ] }, if: :file_asset?
  # An exercise is stored like a division: `source` is its body -- the children
  # of its <exercise> -- and the element itself (xml:id and label from `ref`,
  # <title> from `title`, the rest from `attrs`) is built when the project is
  # assembled. The designer that edits it writes PreTeXt only.
  EXERCISE_FORMATS = %w[ pretext ].freeze
  validates :source_format, inclusion: { in: EXERCISE_FORMATS }, if: :exercise?

  # An interactive is something PreTeXt runs in a frame of its own, placed by
  # <plus:interactive>. It is stored as an exercise is: `source` is the *inside*
  # of its <interactive> -- slates, their layout, instructions, a <script> -- as
  # PreTeXt, and the element is built at assembly from `ref` and `attrs`, which
  # are the <interactive>'s own attributes (`platform`, `aspect`, `source`,
  # `css`, ...). The files those name are content of their own
  # (Content::FileBehavior). See docs/interactives-plan.md.
  #
  # A Doenet activity is the one that is not PreTeXt: its `source` is DoenetML,
  # edited in Doenet's editor, and its slate is generated (docs/doenet-plan.md).
  #
  # An interactive is not an exercise, though one may be *placed* as one: a
  # <plus:exercise> naming a Doenet activity wraps it in an <exercise>, and a
  # <plus:interactive> places it bare. That is the placement's choice, so the
  # record is the same either way.
  INTERACTIVE_FORMATS = %w[ pretext doenetml ].freeze
  validates :source_format, inclusion: { in: INTERACTIVE_FORMATS }, if: :interactive?

  # Whoever writes a record of the exercise pool says which of the two kinds it
  # is, except for DoenetML, which is never an exercise: a client from before
  # interactives were a kind (a tab left open, an old collaborative document, an
  # import) still sends a Doenet activity as an exercise, and it is stored as
  # the interactive it is.
  before_validation :keep_doenet_an_interactive, if: :exercise?

  def asset?
    file_asset? || authored_asset?
  end

  def counted_as_asset?
    ASSET_QUOTA_KINDS.include?(kind)
  end

  private

  def keep_doenet_an_interactive
    self.kind = "interactive" if doenetml_source_format?
  end
end
