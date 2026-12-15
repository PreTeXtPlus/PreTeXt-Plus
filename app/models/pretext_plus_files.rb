# The app's own files inside every build: the brand logo the publication file points at,
# and the icon in the PreTeXt.Plus footer. All live in one folder of the external
# directory, PRETEXT_PLUS_DIR, which no author's file can take (RESERVED_REFS) -- so the
# names here are the app's to choose, and each is a copy of a file in public/.
#
# Three ways to refer to one, for three readers:
#   external_path -- relative to the external directory: a publication file's
#                    brandlogo/@source, and (after ProjectArchiveBuilder::EXTERNAL_DIR)
#                    its entry in a build's zip;
#   served_path   -- relative to a built site, where PreTeXt copies the external
#                    directory to external/: what a page links to, and what
#                    ServesBuildFiles answers from public/ ahead of the build's own files;
#   public_file   -- the app's copy.
module PretextPlusFiles
  # name in PRETEXT_PLUS_DIR => name in public/
  FILES = {
    "icon.svg" => "icon.svg",
    "favicon.svg" => "favicon.svg"
  }.freeze

  # The ones a build carries, because PreTeXt reads them while building (the brand logo
  # is copied into the site). The rest are only ever answered by ServesBuildFiles, and a
  # copy in every build would be a stored blob nobody reads.
  BUILT = %w[ icon.svg ].freeze

  SERVED_DIR = "external".freeze

  module_function

  # Raises for a name that isn't one of FILES, so a typo fails where it is written
  # rather than as a missing image in someone's book.
  def external_path(name)
    FILES.fetch(name)
    "#{PRETEXT_PLUS_DIR}/#{name}"
  end

  def served_path(name)
    "#{SERVED_DIR}/#{external_path(name)}"
  end

  def public_file(name)
    Rails.public_path.join(FILES.fetch(name))
  end

  # The name of the file a built site's `relative_path` is, or nil if it is none of ours.
  def at_served_path(relative_path)
    FILES.each_key.find { |name| served_path(name) == relative_path }
  end

  # The BUILT files into a build archive's external directory, `external_dir` being where
  # the archive keeps it.
  def write_to(zip, external_dir)
    BUILT.each do |name|
      zip.put_next_entry("#{external_dir}/#{external_path(name)}")
      zip.write(File.binread(public_file(name)))
    end
  end
end
