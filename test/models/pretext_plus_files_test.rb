require "test_helper"

# The literal paths here are the contract: published pages and every build already
# made refer to them, so a refactor that moves one has to fail here first.
class PretextPlusFilesTest < ActiveSupport::TestCase
  test "each file is addressed from the external directory and from a built site" do
    assert_equal "pretext-plus/icon.svg", PretextPlusFiles.external_path("icon.svg")
    assert_equal "external/pretext-plus/favicon.svg", PretextPlusFiles.served_path("favicon.svg")
    assert_equal PublicationFileBuilder::DEFAULT_BRANDLOGO, PretextPlusFiles.external_path("icon.svg")
  end

  test "a served path is recognized only exactly" do
    assert_equal "icon.svg", PretextPlusFiles.at_served_path("external/pretext-plus/icon.svg")
    assert_nil PretextPlusFiles.at_served_path("pretext-plus/icon.svg")
    assert_nil PretextPlusFiles.at_served_path("external/pretext-plus/other.svg")
  end

  test "every file is a copy of one in public/, and its folder is reserved" do
    PretextPlusFiles::FILES.each_key { |name| assert PretextPlusFiles.public_file(name).file?, name }
    assert_includes RESERVED_REFS, PRETEXT_PLUS_DIR
  end

  test "builds carry only what PreTeXt reads while building" do
    assert_equal %w[ icon.svg ], PretextPlusFiles::BUILT
    assert PretextPlusFiles::BUILT.all? { PretextPlusFiles::FILES.key?(_1) }
  end

  test "an unknown name fails where it is written" do
    assert_raises(KeyError) { PretextPlusFiles.served_path("logo.png") }
  end
end
