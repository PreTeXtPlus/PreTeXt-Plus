# What makes a Content a file (kind `project_file`): something kept in the external
# directory and named by its `path` there. Either an interactive loads it -- a
# script, a stylesheet, a GeoGebra applet (`dots/main.js`, which is what the
# interactive's `@source`, `@css` or a slate's `@source` says) -- or it is a data
# file, which the document itself uses (`data/budget.xlsx`; see below).
#
# A text file keeps its text in `source` (as `raw`), so it is edited in the
# code editor and synced like a snippet. Anything else is an uploaded
# attachment. Which one a file is, is whether it has an attachment.
#
# An interactive's file is not placed, so nothing names it by `ref`; it has one
# because every content does, and is given one if it arrives without.
#
# A data file is in the folder `data/`. Its `ref` is the author's, because
# `<plus:dataurl ref/>` links to it and `<plus:datafile ref/>` puts its text in the
# document for a program, and it has a `title`, the text of that link. See
# docs/data-files-plan.md.
#
# By convention an interactive's own files live in a folder named for it
# (`<interactive ref>/<name>`). Nothing here enforces that: a path is free, so
# an interactive can load another's file and an imported project keeps the
# paths it came with. (The editor gives no new interactive the ref `data`, whose
# folder is the data files'.)
module Content::FileBehavior
  extend ActiveSupport::Concern

  # Segments of letters, digits, `.`, `_` and `-`, none starting with a dot --
  # so no `..`, no hidden file, no absolute path.
  PATH_REGEX = %r{\A[A-Za-z0-9_][A-Za-z0-9._-]*(/[A-Za-z0-9_][A-Za-z0-9._-]*)*\z}
  MAX_PATH_LENGTH = 200
  # The folder that makes a file a data file.
  DATA_FOLDER = "data/".freeze
  MAX_UPLOAD_BYTES = 10.megabytes
  MAX_TEXT_BYTES = 1.megabyte

  # What a text file is served as, by extension. Nothing here is a type a
  # browser renders as a page: an HTML or SVG file opened at this app's origin
  # would run its scripts with the reader's session.
  TEXT_CONTENT_TYPES = {
    "js" => "text/javascript",
    "mjs" => "text/javascript",
    "css" => "text/css",
    "json" => "application/json",
    "csv" => "text/csv"
  }.freeze
  # Types an upload is never served as, whatever its blob says.
  UNSAFE_CONTENT_TYPES = %w[ text/html application/xhtml+xml image/svg+xml text/xml application/xml ].freeze

  included do
    before_validation :assign_file_ref, if: :project_file?
    with_options if: :project_file? do
      validates :path, presence: true, format: PATH_REGEX, length: { maximum: MAX_PATH_LENGTH },
        uniqueness: { scope: :project_id }
      validates :source_format, inclusion: { in: %w[ raw ] }
      validate :file_within_size
      validate :path_outside_reserved_folders
    end
  end

  # Whether the file is text kept in `source`, rather than an upload.
  def text_file?
    project_file? && !file_attached?
  end

  def data_file?
    project_file? && path.to_s.start_with?(DATA_FOLDER)
  end

  def path_extension
    File.extname(path.to_s).delete_prefix(".").downcase
  end

  # The bytes and the type to serve them as.
  def file_body
    text_file? ? source.to_s : file.download
  end

  def served_content_type
    return TEXT_CONTENT_TYPES.fetch(path_extension, "text/plain") if text_file?

    type = file_content_type.to_s
    type.blank? || UNSAFE_CONTENT_TYPES.include?(type) ? "application/octet-stream" : type
  end

  def file_byte_size
    text_file? ? source.to_s.bytesize : file.blob.byte_size
  end

  # The MD5 of its contents, in hex. An upload's was worked out when it was stored; nil
  # for one stored without.
  def content_md5
    text_file? ? Digest::MD5.hexdigest(source.to_s) : file.blob.checksum&.unpack1("m")&.unpack1("H*")
  end

  private

  # The two things a file never has to be told: a ref, and that its text is raw.
  def assign_file_ref
    self.ref = "file_#{SecureRandom.hex(6)}" if ref.blank?
    self.source_format = "raw"
  end

  def file_within_size
    if file_attached?
      errors.add(:files, "is larger than #{MAX_UPLOAD_BYTES / 1.megabyte} MB") if file.blob.byte_size > MAX_UPLOAD_BYTES
    elsif source.to_s.bytesize > MAX_TEXT_BYTES
      errors.add(:source, "is larger than #{MAX_TEXT_BYTES / 1.megabyte} MB")
    end
  end

  # A file's folder is, by convention, an interactive's ref, and a reserved ref's folder
  # holds the app's own files in every build (PretextPlusFiles), never an author's.
  # Checked against the path directly, since an imported project brings its own paths.
  def path_outside_reserved_folders
    folder = path.to_s.split("/").first
    return unless path.to_s.include?("/") && RESERVED_REFS.include?(folder)

    errors.add(:path, "can't be in the #{folder} folder, which PreTeXt.Plus reserves")
  end
end
