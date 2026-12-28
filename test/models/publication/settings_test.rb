require "test_helper"

class Publication::SettingsTest < ActiveSupport::TestCase
  setup do
    @user = users(:one)
    @project = projects(:one)      # an article, owned by :one
    @target = targets(:one_web)    # a website on that project
  end

  # The whole point of the feature: three levels, each overriding the one above it *per
  # option* rather than wholesale.
  test "a level overrides only the options it sets, and inherits the rest" do
    @user.update!(publication_settings: { "theme" => "salem", "division_numbering_level" => "1" })
    @project.update!(publication_settings: { "chunk_level" => "2" })
    @target.update!(publication_settings: { "theme" => "denver" })

    assert_equal({ "theme" => "denver", "division_numbering_level" => "1", "chunk_level" => "2" },
                 Publication::Settings.effective_for(@target))
  end

  test "a project resolves against its owner and stops there" do
    @user.update!(publication_settings: { "theme" => "salem" })
    @project.update!(publication_settings: { "chunk_level" => "1" })
    @target.update!(publication_settings: { "theme" => "denver" })

    assert_equal({ "theme" => "salem", "chunk_level" => "1" },
                 Publication::Settings.effective_for(@project))
  end

  test "nothing set anywhere resolves to nothing, not to a guessed default" do
    assert_empty Publication::Settings.effective_for(@target)
  end

  # "Inherit" is the absence of a key. If a blank were stored it would read as a choice
  # and shadow the level above, which is exactly what clearing an override must not do.
  test "a blank value clears an override rather than storing one" do
    @user.update!(publication_settings: { "theme" => "salem" })
    @target.update!(publication_settings: { "theme" => "denver" })

    @target.update!(publication_settings: { "theme" => "" })

    assert_empty @target.publication_settings
    assert_equal "salem", Publication::Settings.effective_for(@target)["theme"]
  end

  test "keys the catalog does not offer are dropped on write" do
    @project.update!(publication_settings: { "theme" => "salem", "latex_engine" => "xelatex" })

    assert_equal({ "theme" => "salem" }, @project.publication_settings)
  end

  # Values reach a publication file that a build server then runs, so they are checked
  # against the catalog rather than merely escaped on the way out.
  test "a value the catalog does not offer is rejected" do
    @project.publication_settings = { "theme" => "'; drop table projects" }

    assert_not @project.valid?
    assert_match(/theme/, @project.errors.full_messages.to_sentence)
  end

  # The select has to show what the author chose *here*, not what they inherited --
  # otherwise saving anything at all silently converts every inherited value into an
  # override pinned at this level.
  test "own reports only what this level sets" do
    @user.update!(publication_settings: { "theme" => "salem" })
    settings = Publication::Settings.new(@target)

    assert_nil settings.own("theme")
    assert_equal "salem", settings.effective["theme"]
  end

  test "inherited names the value and the nearest level it comes from" do
    @user.update!(publication_settings: { "theme" => "salem" })
    @project.update!(publication_settings: { "theme" => "denver" })

    assert_equal [ "denver", "this project" ], Publication::Settings.new(@target).inherited("theme")
  end

  test "the empty choice reads as the inherited value, labelled the way the option is" do
    @user.update!(publication_settings: { "chunk_level" => "1" })
    option = Publication::Catalog.find("chunk_level")

    label = Publication::Settings.new(@project).blank_choice_label(option)

    assert_equal "Inherit — A page per section (from your account)", label
  end

  test "the empty choice falls back to PreTeXt when no level above sets the option" do
    option = Publication::Catalog.find("theme")

    assert_equal "Inherit — PreTeXt's default",
                 Publication::Settings.new(@project).blank_choice_label(option)
    # The account level has nothing above it, so "inherit" would mean nothing there.
    assert_equal "PreTeXt's default", Publication::Settings.new(@user).blank_choice_label(option)
  end

  # An output shows only what its own format honors: PreTeXt ignores a theme on a PDF,
  # and offering one invites the author to believe otherwise.
  test "an output is offered only the options its format honors" do
    website = Publication::Settings.new(targets(:one_web)).options.map(&:key)
    pdf = Publication::Settings.new(targets(:one_print)).options.map(&:key)

    assert_includes website, "theme"
    assert_not_includes pdf, "theme"
    assert_includes pdf, "latex_sides"
    assert_not_includes website, "latex_sides"
    # General reaches both.
    [ website, pdf ].each { |keys| assert_includes keys, "division_numbering_level" }
  end

  # A journal style is bounded twice over, and by two different things: its family keeps it
  # off a website, and PreTeXt's texstyle stylesheet -- one entry template, matching
  # <article> -- keeps it off a book. Either alone would leave an author a setting that
  # builds nothing.
  test "a journal style is offered to an article's PDF and to nothing else" do
    article_pdf = Publication::Settings.new(targets(:one_print))
    article_web = Publication::Settings.new(targets(:one_web))
    book = Publication::Settings.new(projects(:team))

    assert_includes article_pdf.options.map(&:key), "journal"
    assert_not_includes article_web.options.map(&:key), "journal"
    assert_not_includes book.options.map(&:key), "journal"
    assert_equal "book", book.document_type
  end

  # Every journal PreTeXt knows comes from its own journals.xml, refreshed into
  # config/pretext_journals.yml by `bin/rails pretext:journals`. A picker that had gone
  # empty -- a bad fetch, a moved file -- would take the option out of the modal with no
  # error anywhere, so the codes are checked to be there and to be storable.
  test "the journal codes come from the generated list and are all accepted" do
    option = Publication::Catalog.find("journal")
    codes = YAML.load_file(Rails.root.join("config/pretext_journals.yml")).map { |j| j["code"] }

    assert_predicate codes, :any?
    assert_equal codes.sort, option.values.sort
    codes.each { |code| assert option.permits?(code), "#{code} is not accepted" }
    assert_not option.permits?("not-a-journal")
  end

  # The headings are drawn from the same rows as the choices, so the two can only diverge
  # by mistake -- and the mistake is silent, since a journal under no heading is simply
  # absent from a grouped select. Exactly one heading each is what this pins.
  test "every journal is offered under exactly one heading" do
    option = Publication::Catalog.find("journal")
    grouped = Publication::Settings.new(@user).select_choices_for(option)

    assert_equal [ "Publisher-wide styles", "Individual journals" ], grouped.map(&:first)

    offered = grouped.flat_map { |_, pairs| pairs.map(&:last) }
    assert_equal option.values.sort, offered.sort
    assert_equal offered.uniq, offered
  end

  # Grouping is one option's presentation, not a change to how a list is read. A flat
  # option has to keep handing the select helper flat pairs -- nest them and every choice
  # would come out under a heading named after its own label.
  test "an option with no headings is still offered as a flat list" do
    flat = Publication::Settings.new(@user).select_choices_for(Publication::Catalog.find("theme"))

    assert_not Publication::Catalog.find("theme").grouped_choices?
    assert_includes flat, [ "Salem", "salem" ]
  end

  # The tabs. A project gets every format it could build -- which is the point of showing
  # braille and EPUB to someone who has built neither -- while an output gets General plus
  # its own, and never a tab for a format it is not.
  test "an output drops the tabs its format does not reach" do
    def families_of(owner) = Publication::Settings.new(owner).families.map { |family, _| family.key }

    assert_equal %w[ general html pdf epub braille ], families_of(@project)
    assert_equal %w[ general html ], families_of(targets(:one_web))
    assert_equal %w[ general pdf ], families_of(targets(:one_print))
  end

  # Groups are how a panel stays readable: the handful of settings an author came for sit
  # in the panel, and the long tails go behind a disclosure. The split is by the option's
  # own `group`, so adding one to a group takes it out of the panel and nothing else.
  test "a panel lays out its options and its disclosures in one order" do
    settings = Publication::Settings.new(@project)
    families = settings.families.to_h.transform_keys(&:key)

    html = settings.sections(families["html"])

    assert_equal %w[ theme dark_mode brandlogo brandlogo_url chunk_level embed_button knowls
                     html_navigation html_features ],
                 html.map { |section| section.group? ? section.group.key : section.option.key }
    assert_equal 18, html.find { |section| section.group&.key == "knowls" }.options.size

    general = settings.sections(families["general"]).select(&:group?)

    assert_equal({ "numbering" => 11, "exercise_components" => 20, "printout" => 17 },
                 general.to_h { |section| [ section.group.key, section.options.size ] })
  end

  # A group that elaborates one setting sits under it, not at the foot of the panel: the
  # rest of the numbering options belong where an author is standing when they want them.
  # Groups with no anchor still go last, in catalog order.
  test "an anchored group sits under the option it elaborates" do
    settings = Publication::Settings.new(@project)
    general = settings.families.to_h.transform_keys(&:key)["general"]

    order = settings.sections(general).map { |s| s.group? ? s.group.key : s.option.key }

    assert_equal %w[ division_numbering_level numbering toc_level version
                     exercise_components printout ], order
  end

  # Every grouped option's family is the family its group is declared under. They are two
  # declarations and could disagree, which would put a disclosure on a tab where none of
  # its options belong -- or, worse, split one group across two tabs.
  test "a grouped option sits in its group's family" do
    Publication::Catalog.all.select(&:group).each do |option|
      assert_equal Publication::Catalog::GROUPS.fetch(option.group).family, option.family,
                   option.key
    end
  end

  # The invariant that matters: a group's options and its grids' cells name the same set of
  # keys. An option no cell reaches is one an author can never set, and a cell reaching no
  # option is a hole in a table. Both are what generating options from the grid's own rows
  # and columns is supposed to make impossible.
  test "a group's options are exactly what its grids reach" do
    Publication::Catalog::GROUPS.each_value do |group|
      next unless group.grids?

      cells = group.grids.flat_map do |grid|
        grid.row_list.flat_map do |row_key, _|
          grid.columns.map { |column_key, _| grid.cell_key(row_key, column_key) }
        end
      end
      held = Publication::Catalog.all.select { |option| option.group == group.key }

      assert_equal held.map(&:key).sort,
                   cells.select { |key| Publication::Catalog.find(key) }.sort,
                   group.key
    end
  end

  # The one table that is deliberately ragged. PreTeXt has no numbering/blocks/@distinct --
  # blocks *are* the counter the others share -- and equations and footnotes have counters
  # with nothing to opt out of, so those three cells stay empty rather than offering a
  # switch that would be written into the file and ignored.
  test "the numbering table offers a counter only where PreTeXt has one" do
    grid = Publication::Catalog::GROUPS.fetch("numbering").grids.sole

    distinct = grid.rows.to_h.keys.select do |row|
      Publication::Catalog.find(grid.cell_key(row, "distinct"))
    end

    assert_equal %w[ exercises figures projects openproblems ], distinct
    grid.rows.each do |row, _|
      assert Publication::Catalog.find(grid.cell_key(row, "level")), row
    end
  end

  # A margin is interpolated into \newgeometry{left=...} in LaTeX that a build server then
  # compiles, so the pattern is the whole of what stands between a text field and that
  # command line. The units are the intersection of CSS and TeX, because the same string is
  # also written into a browser's page margins.
  test "a printout margin takes a length and nothing else" do
    option = Publication::Catalog.find("worksheet_top")

    assert option.free_text?
    %w[ 0.75in 2cm 18mm 36pt 1pc 2em 3ex 0in ].each do |value|
      assert option.permits?(value), value
    end
    %w[ 1px 2rem 1 in 0.75 -1in 1in} ].each do |value|
      assert_not option.permits?(value), value
    end
    assert_not option.permits?("1in}\\input{/etc/passwd")
    assert_not option.permits?("#{'1' * 20}in")
  end

  test "a printout margin is rejected on write like any other value" do
    @project.publication_settings = { "worksheet_margin" => "1px" }

    assert_not @project.valid?
    assert_match(/margin on all sides/, @project.errors.full_messages.to_sentence)
  end

  # What an author types and what LaTeX reads are not quite the same language: ".25" and
  # "0.25 IN" are lengths anyone would recognize and neither \newgeometry nor CSS will
  # take. They are stored as the length that was meant rather than refused, since refusing
  # them teaches nothing that writing the value back does not.
  test "a margin is stored as the length an author meant by it" do
    {
      ".25"     => "0.25in",
      "0.25"    => "0.25in",
      "3"       => "3in",
      "0.5 CM"  => "0.5cm",
      "  2mm  " => "2mm",
      "0.75in"  => "0.75in"
    }.each do |typed, stored|
      @project.publication_settings = { "worksheet_margin" => typed }

      assert_equal stored, @project.publication_settings["worksheet_margin"], typed
      assert @project.valid?, typed
    end
  end

  # The unit is the one guess here -- a bare number takes inches, which is the unit
  # PreTeXt's own 0.75in default is in. A unit the author did write and we cannot use is
  # not guessed at: it is refused as typed, so the message quotes what they typed -- and it
  # is never written into the XML, where only the Advanced tab's rules would judge it.
  test "a margin in units neither LaTeX nor CSS shares is refused as typed and not written" do
    %w[ 1px 2rem 1inch -1in ].each do |typed|
      @project.publication_settings = { "worksheet_margin" => typed }

      assert_nil @project.publication_settings["worksheet_margin"]
      assert_not @project.valid?, typed
      assert_match(/“#{Regexp.escape(typed)}”/, @project.errors.full_messages.to_sentence)
    end
  end

  # A modal saves every setting of a level at once, so one value it cannot take is a reason
  # to keep that setting as it was -- not to drop the changes made beside it.
  test "merging settings keeps what it can and answers with what it could not" do
    @project.update!(publication_settings: { "worksheet_margin" => "1in" })

    saved, refused = @project.merge_publication_settings(
      { "worksheet_margin" => "1 furlong", "theme" => "salem" }
    )

    assert saved
    assert_equal [ [ Publication::Catalog.find("worksheet_margin"), "1 furlong" ] ], refused
    assert_equal({ "worksheet_margin" => "1in", "theme" => "salem" },
                 @project.reload.publication_settings)
  end

  # A value the modal could not have written -- typed in the Advanced tab, or kept from
  # before the catalog stopped offering it -- is the author's, and saving something
  # unrelated leaves it where they put it: the modal shows no field for it, so nothing is
  # submitted for it, and only a changed field is ever applied.
  test "merging leaves alone a value in the XML that the modal does not offer" do
    @project.update!(publication_xml: %(<publication><html><css theme="brooklyn"/></html><common><chunking level="1"/></common></publication>))

    saved, refused = @project.reload.merge_publication_settings({ "chunk_level" => "2" })

    assert saved
    assert_empty refused
    assert_equal({ "theme" => "brooklyn", "chunk_level" => "2" }, @project.reload.publication_settings)
    assert Publication::Settings.new(@project).set_elsewhere?(Publication::Catalog.find("theme"))
  end

  # The settings view carries the XML along and submits its fields over it. A field that
  # agrees with that XML writes nothing; one that differs is the author's change.
  test "fields are applied over the XML the form carried, and only where they differ" do
    @project.update!(publication_settings: { "theme" => "salem", "chunk_level" => "1" })

    @project.merge_publication_settings(
      { "theme" => "denver", "chunk_level" => "2" },
      xml: %(<publication><html><css theme="denver"/></html><common><chunking level="1"/></common><latex snapshot="yes"/></publication>)
    )

    assert_equal({ "theme" => "denver", "chunk_level" => "2" }, @project.reload.publication_settings)
    assert_match(/snapshot="yes"/, @project.publication_xml)
  end

  # The XML view submits no fields, which is what keeps settings it cannot see from
  # undoing what was typed there.
  test "XML alone replaces the level's XML" do
    @project.update!(publication_settings: { "theme" => "salem" })

    @project.merge_publication_settings({}, xml: %(<publication><html><css theme="denver"/></html></publication>))

    assert_equal({ "theme" => "denver" }, @project.reload.publication_settings)
  end

  # ---- stored as XML ----

  test "settings are stored as publication XML, and read back out of it" do
    @project.update!(publication_settings: { "theme" => "salem", "latex_paper" => "a4paper",
                                             "latex_page_top" => "1in",
                                             "version" => Publication::Catalog::EMPTY_MARKER })

    xml = @project.reload.publication_xml
    assert_match(%r{<css theme="salem"/>}, xml)
    assert_match(%r{<geometry>a4paper, top=1in</geometry>}, xml)
    assert_match(%r{<version include=""/>}, xml)
    assert_equal({ "theme" => "salem", "latex_paper" => "a4paper", "latex_page_top" => "1in",
                   "version" => Publication::Catalog::EMPTY_MARKER }, @project.publication_settings)
  end

  test "clearing the last setting leaves no XML behind" do
    @project.update!(publication_settings: { "theme" => "salem" })
    @project.update!(publication_settings: {})

    assert_nil @project.reload.publication_xml
  end

  test "writing a setting keeps the rest of the XML, comments included" do
    @project.update!(publication_xml: %(<publication><!-- for the printer --><latex snapshot="yes"/></publication>))
    @project.merge_publication_settings({ "latex_print" => "yes", "theme" => "salem" })

    xml = @project.reload.publication_xml
    assert_match(/<!-- for the printer -->/, xml)
    assert_match(%r{<latex snapshot="yes" print="yes"/>}, xml)
    assert_match(%r{<css theme="salem"/>}, xml)
  end

  # A geometry the modal did not write cannot be read back into paper and margins, so
  # those fields are empty, the modal says what is there, and it is built as written.
  test "geometry an author wrote themselves is left alone until a field replaces it" do
    @project.update!(publication_xml: %(<publication><latex><page><geometry>total={6in,9in}</geometry></page></latex></publication>))
    settings = Publication::Settings.new(@project)

    assert_nil @project.publication_settings["latex_paper"]
    assert_equal "total={6in,9in}", settings.unread_text(Publication::Catalog.find("latex_paper"))
    assert_match(%r{<geometry>total=\{6in,9in\}</geometry>}, settings.file_preview)

    @project.merge_publication_settings({ "theme" => "salem" })
    assert_match(/total=\{6in,9in\}/, @project.reload.publication_xml)

    @project.merge_publication_settings({ "latex_paper" => "a5paper" })
    assert_match(%r{<geometry>a5paper</geometry>}, @project.reload.publication_xml)
  end

  # A header is words an author picks, so it is bounded by a shape rather than a list. The
  # one thing ruled out is angle brackets: they cannot be meant in a page header, and the
  # value passes through an HTML attribute on its way to being printed.
  test "a printout header takes one line of text without angle brackets" do
    option = Publication::Catalog.find("first_page_header_left")

    assert option.permits?("Name: ______  Math 101 & 102")
    assert_not option.permits?("<script>alert(1)</script>")
    assert_not option.permits?("two\nlines")
    assert_not option.permits?("x" * 101)
  end

  # A text field's placeholder answers the same question a select's blank option does, but
  # in the space of a table cell: the value in force if there is one, the shape of a good
  # answer if there is not. The sentence goes on the title.
  test "a text field's placeholder shows what is in force, or the shape of an answer" do
    option = Publication::Catalog.find("worksheet_margin")

    assert_equal "0.75in", Publication::Settings.new(@project).placeholder_for(option)

    @user.update!(publication_settings: { "worksheet_margin" => "1in" })

    assert_equal "1in", Publication::Settings.new(@project.reload).placeholder_for(option)
    assert_equal "Inherit — 1in (from your account)",
                 Publication::Settings.new(@project).blank_choice_label(option)
  end

  # Twenty selects across four columns have no room for "Inherit — Show (from your
  # account)". The compact form drops the provenance and keeps the value, which is the half
  # that changes what a build does; the long form goes on the control's title.
  test "a grouped control's empty choice names the value without the sentence" do
    option = Publication::Catalog.find("exercise_inline_solution")

    assert_equal "Default — Show",
                 Publication::Settings.new(@user).compact_blank_label(option)
    assert_equal "Inherit — Show",
                 Publication::Settings.new(@project).compact_blank_label(option)

    @user.update!(publication_settings: { "exercise_inline_solution" => "no" })

    assert_equal "Inherit — Hide",
                 Publication::Settings.new(@project.reload).compact_blank_label(option)
    assert_equal "Inherit — Hide (from your account)",
                 Publication::Settings.new(@project).blank_choice_label(option)
  end

  # PreTeXt's own default for the embed button is "no" and ours is "yes". Naming PreTeXt as
  # the source would tell an author the opposite of what leaving the field alone does.
  test "an option PreTeXt.Plus defaults says whose default it is" do
    assert_equal "PreTeXt.Plus default (Offer an embed button)",
                 Publication::Settings.new(@user)
                   .blank_choice_label(Publication::Catalog.find("embed_button"))
    assert_equal "PreTeXt's default (Behind a link)",
                 Publication::Settings.new(@user)
                   .blank_choice_label(Publication::Catalog.find("knowl_proof"))
  end

  # Braille and EPUB are worth a tab on a project that has never built either -- an author
  # who does not know PreTeXt.Plus embosses braille will not go looking for the setting.
  # Braille asks for numbers, which need no project to supply, so it always shows.
  test "braille shows on any project, whether or not one has ever been built" do
    keys = Publication::Settings.new(@project).families.to_h.transform_keys(&:key)

    assert_includes keys.keys, "braille"
    assert_equal %w[ braille_page_width braille_page_height ], keys["braille"].map(&:key)
  end

  # An embosser's page is whatever that embosser does, so this is a number to type, not a
  # list to pick from. The range is ours; PreTeXt takes any positive whole number.
  test "a braille page size accepts whole numbers in range and nothing else" do
    option = Publication::Catalog.find("braille_page_width")

    assert option.free_number?
    assert option.permits?("40")
    assert_not option.permits?("0")
    assert_not option.permits?("101")
    assert_not option.permits?("40.5")
    assert_not option.permits?("wide")
  end

  test "a braille page size is rejected on write like any other value" do
    @project.publication_settings = { "braille_page_width" => "0" }

    assert_not @project.valid?
    assert_match(/cells per line/, @project.errors.full_messages.to_sentence)
  end

  # A free number has no list to read a label off, so it carries its unit instead -- the
  # difference between inheriting "40" and inheriting "40 cells".
  test "an inherited page size reads with its unit" do
    @user.update!(publication_settings: { "braille_page_width" => "32" })

    assert_equal "Inherit — 32 cells (from your account)",
                 Publication::Settings.new(@project)
                   .blank_choice_label(Publication::Catalog.find("braille_page_width"))
  end

  # Where PreTeXt's default is a fixed knowable thing, saying it is what makes an empty
  # number field usable. Where it follows the document's structure, we stay vague.
  test "the empty choice names PreTeXt's default only where there is one to name" do
    settings = Publication::Settings.new(@user)

    assert_equal "PreTeXt's default (40 cells)",
                 settings.blank_choice_label(Publication::Catalog.find("braille_page_width"))
    assert_equal "PreTeXt's default",
                 settings.blank_choice_label(Publication::Catalog.find("chunk_level"))
  end

  # ---- the EPUB cover, whose list is the project's own images ----

  # `source` is the fixture file read for bytes; `filename` is what gets recorded
  # on the attachment -- distinct so a caller can simulate an extensionless
  # upload (real png bytes, a filename with no extension) without a second
  # binary fixture.
  def attach_image(asset, source: "test_image.png", filename: source)
    asset.attach_file(io: File.open(Rails.root.join("test/fixtures/files/#{source}")),
                      filename:, content_type: "image/png")
    asset
  end

  # PreTeXt resolves the cover against the external directory, which is where
  # ProjectArchiveBuilder writes assets as "<ref><ext>" -- so the value an author picks is
  # an asset's own filename there, and the two have to agree.
  test "the cover offers the project's images by the name the archive writes them under" do
    asset = contents(:image_one)
    settings = Publication::Settings.new(@project)
    option = Publication::Catalog.find("epub_cover")

    assert_equal [ "#{asset.ref}.png" ], settings.choices_for(option).map(&:first)
    assert_nil settings.unavailable_note(option)
  end

  # Regression test: a pasted-clipboard image's upload has no extension in its
  # filename (see Asset#file_extension), so the cover choice's name has to
  # come from the content type, matching what ProjectArchiveBuilder writes
  # the file as -- not from the upload's own (missing) extension.
  test "the cover offers an extensionless upload by its content-type-derived name" do
    asset = attach_image(contents(:image_one), filename: "pasted-image-1234567890")
    settings = Publication::Settings.new(@project)
    option = Publication::Catalog.find("epub_cover")

    assert_equal [ "#{asset.ref}.png" ], settings.choices_for(option).map(&:first)
  end

  # The tab still earns its place: an author who has never made an EPUB should learn a
  # cover is a thing they can set, and what to do about it.
  test "a project with no images keeps the cover, with what to do about it" do
    settings = Publication::Settings.new(projects(:slides))
    option = Publication::Catalog.find("epub_cover")

    assert settings.offers?(option)
    assert_empty settings.choices_for(option)
    assert_match(/upload an image/i, settings.unavailable_note(option))
  end

  # A cover is a particular image in a particular project, so there is nothing for an
  # account default to mean.
  test "the account level does not offer a cover at all" do
    assert_not_includes Publication::Settings.new(@user).options.map(&:key), "epub_cover"
  end

  # The check that matters on a value written into a file a build server reads: it must be
  # a bare filename in the external directory, with no path in it.
  test "a cover value must be a bare filename" do
    option = Publication::Catalog.find("epub_cover")

    assert option.permits?("cover.png")
    assert_not option.permits?("../../etc/passwd")
    assert_not option.permits?("images/cover.png")
    assert_not option.permits?("cover")
  end

  # Membership is not checked on write: the concern runs on User too, which has no
  # project, and an asset deleted later must not make a project unsaveable.
  test "a cover naming an image the project no longer has still saves, and still reads" do
    @project.update!(publication_settings: { "epub_cover" => "gone.png" })

    assert_equal "gone.png", @project.reload.publication_settings["epub_cover"]
    assert_equal "gone.png",
                 Publication::Settings.new(@project).label_for(Publication::Catalog.find("epub_cover"), "gone.png")
  end

  # ---- what a built site tells search engines ----

  # A target's build follows its project, and so does the XML view's preview of the file.
  test "a build's publication file carries the project's visibility" do
    @project.update!(visibility: :public)
    assert_match(/<html [^>]*visibility="public"/, ProjectArchiveBuilder.new(@project).publication_ptx(@target))
    assert_match(/<html [^>]*visibility="public"/, Publication::Settings.new(@target).file_preview)

    @project.update!(visibility: :private)
    assert_match(/<html [^>]*visibility="unlisted"/, ProjectArchiveBuilder.new(@project).publication_ptx(@project))
    assert_no_match(/visibility/, Publication::Settings.new(@user).file_preview)
  end

  # ---- where the website is published ----

  # What one output's build is told the website's address is.
  def baseurl_of(owner)
    ProjectArchiveBuilder.new(@project.reload).publication_ptx(owner)[/<baseurl href="([^"]*)"/, 1]
  end

  def address_of(target)
    "http://pub.example.com/o/#{target.project_id}/#{target.slug}/"
  end

  test "a website is told its own address, published or not" do
    instructor = targets(:one_instructor)
    @target.update!(published: true)

    assert_equal address_of(@target), baseurl_of(@target)
    assert_equal address_of(instructor), baseurl_of(instructor)
  end

  test "an output that is not a website is told the website's address, not its own" do
    assert_equal address_of(@target), baseurl_of(targets(:one_print))
    scorm = @project.targets.create!(name: "LMS package", kind: "scorm")
    assert_equal address_of(@target), baseurl_of(scorm)
  end

  test "a published website is chosen over one listed before it" do
    targets(:one_instructor).update!(published: true)

    assert_equal address_of(targets(:one_instructor)), baseurl_of(targets(:one_print))
  end

  # A student PDF whose QR codes opened the instructor site would hand out the solutions.
  test "a website with the same version components is chosen over a published one" do
    student = { "version" => Publication::Catalog::EMPTY_MARKER }
    print = targets(:one_print)
    instructor = targets(:one_instructor)
    @target.update!(publication_settings: student)
    print.update!(publication_settings: student)
    instructor.update!(published: true, publication_settings: { "version" => "solutions hints" })
    assert_equal address_of(@target), baseurl_of(print)

    print.update!(publication_settings: { "version" => "hints solutions" })
    @target.update!(published: true)
    assert_equal address_of(instructor), baseurl_of(print)
  end

  # Components often tell print from web, so a difference alone rules nothing out.
  test "a website with other version components is still used when none matches" do
    targets(:one_print).update!(publication_settings: { "version" => "print" })

    assert_equal address_of(@target), baseurl_of(targets(:one_print))
  end

  test "the XML view previews the address a build is given" do
    [ @project, @target, targets(:one_print) ].each do |owner|
      assert_equal ProjectArchiveBuilder.new(@project).publication_ptx(owner),
                   Publication::Settings.new(owner).file_preview
    end
  end

  test "no address is written where there is none to write" do
    assert_nil Publication::Settings.new(@user).baseurl
    assert_nil Publication::Settings.new(targets(:slides_deck)).baseurl
    assert_no_match(/baseurl/, Publication::Settings.new(@user).file_preview)
    assert_no_match(/baseurl/, PublicationFileBuilder.for(@project, build: false).to_xml)
  end

  # Development has no published origin, and a path alone is no use in a QR code.
  test "no address is written without a published origin" do
    configured = Rails.application.config.x.published_url_options
    Rails.application.config.x.published_url_options = nil

    assert_nil baseurl_of(@target)
  ensure
    Rails.application.config.x.published_url_options = configured
  end

  # ---- the brand logo, a subscriber-only pick among the project's images ----

  test "a subscriber's chosen logo reaches the publication file" do
    @user.update!(admin: true)
    @project.update!(publication_settings: { "brandlogo" => "logo.png" })

    assert_equal "logo.png", Publication::Settings.effective_for(@target)["brandlogo"]
    assert_match(/<brandlogo source="logo.png" url="https:\/\/pretext.plus"\/>/, ProjectArchiveBuilder.new(@project).publication_ptx(@target))
  end

  # Dropped rather than refused, so a lapsed subscription keeps what was chosen and the
  # build falls back to the built-in icon.svg in the meantime.
  test "a logo set on a project whose owner is not a subscriber is kept but not built" do
    @project.update!(publication_settings: { "brandlogo" => "logo.png" })

    assert_equal "logo.png", @project.reload.publication_settings["brandlogo"]
    assert_not_includes Publication::Settings.effective_for(@target).keys, "brandlogo"
    assert_match(%r{<brandlogo source="pretext-plus/icon.svg" url="https://pretext.plus"/>}, ProjectArchiveBuilder.new(@project).publication_ptx(@target))
  end

  test "the logo picker is locked for a non-subscriber" do
    option = Publication::Catalog.find("brandlogo")

    assert Publication::Settings.new(@project).subscriber_locked?(option)

    @project.user.update!(admin: true)
    assert_not Publication::Settings.new(@project).subscriber_locked?(option)
  end

  test "the account level does not offer a logo" do
    assert_not_includes Publication::Settings.new(@user).options.map(&:key), "brandlogo"
  end

  test "a subscriber's logo link reaches the publication file" do
    @user.update!(admin: true)
    @project.update!(publication_settings: { "brandlogo_url" => "https://example.edu" })

    assert_match(%r{<brandlogo source="pretext-plus/icon.svg" url="https://example.edu"/>},
                 ProjectArchiveBuilder.new(@project).publication_ptx(@target))
  end

  test "a logo link set on a project whose owner is not a subscriber is kept but not built" do
    @project.update!(publication_settings: { "brandlogo_url" => "https://example.edu" })

    assert_equal "https://example.edu", @project.reload.publication_settings["brandlogo_url"]
    assert_match(%r{url="https://pretext.plus"}, ProjectArchiveBuilder.new(@project).publication_ptx(@target))
  end

  test "a logo link is stored as a web address and refused as anything else" do
    option = Publication::Catalog.find("brandlogo_url")

    assert_equal "https://example.edu", option.normalize("example.edu")
    assert_equal "", option.normalize("")
    assert option.permits?(option.normalize("http://example.edu/book?x=1"))
    assert_not option.permits?(option.normalize("javascript:alert(1)"))
    assert_not option.permits?(option.normalize("ftp://example.edu"))
    assert_not option.permits?(option.normalize('https://example.edu/"onmouseover'))
  end

  test "a logo link left blank inherits rather than being refused" do
    @project.update!(publication_settings: { "brandlogo_url" => "" })

    assert_not @project.reload.publication_settings.key?("brandlogo_url")
  end

  # A link, unlike an image, means the same thing in every project, so a subscriber can
  # set one as their account default.
  test "the account level offers a subscriber the logo link and tells anyone else to subscribe" do
    option = Publication::Catalog.find("brandlogo_url")

    assert_includes Publication::Settings.new(@user).options.map(&:key), "brandlogo_url"
    assert Publication::Settings.new(@user).subscriber_locked?(option)

    @user.update!(admin: true)
    assert_not Publication::Settings.new(@user).subscriber_locked?(option)
  end

  # An option's tab and the outputs it affects are the same declaration, so they cannot
  # drift into saying different things -- which would put a setting under a tab that
  # promises it reaches formats it does not.
  test "every option's formats are its family's" do
    Publication::Catalog.all.each do |option|
      family = option.family_config

      assert_equal family.affects?("pdf"), option.affects?("pdf"), option.key
      assert_equal family.affects?("website"), option.affects?("website"), option.key
    end
  end

  # Chunking is written under <common> but only HTML honors it. The family is declared for
  # exactly this reason: deriving it from where the option lives in the file would put page
  # size on the General tab and promise a PDF author something that will not happen.
  test "an option's tab follows the formats it affects, not where it lives in the file" do
    chunking = Publication::Catalog.find("chunk_level")

    assert_equal %w[ common chunking ], chunking.element
    assert_equal "html", chunking.family
    assert_not chunking.affects?("pdf")
  end

  # An option a document type has nothing to say about is dropped from its family rather
  # than offered and then clamped: a slideshow numbers no divisions and lists no contents,
  # so both level options go, and General is left holding only what a slideshow can honor.
  test "a family drops the options its document type cannot use" do
    general = Publication::Settings.new(projects(:slides)).families.to_h
                                   .transform_keys(&:key)["general"]

    assert_not_includes general.map(&:key), "division_numbering_level"
    assert_not_includes general.map(&:key), "toc_level"
    assert_includes general.map(&:key), "exercise_inline_hint"
  end

  # A reveal.js output gets General -- which every output has, because exercise components
  # are read by pretext-common.xsl and so reach every conversion there is -- and its own
  # Slides (web) tab, and nothing for Beamer, which reads a different element entirely.
  test "a slides output gets General and its own slide format's tab" do
    families = Publication::Settings.new(targets(:slides_deck)).families

    assert_equal %w[ general revealjs ], families.map { |family, _| family.key }
    loose = families.first.last.reject(&:group).map(&:key)
    assert_equal %w[ version ], loose,
                 "a slideshow numbers no divisions and lists no contents, so both " \
                 "structure-bound loose options drop -- but any document can be versioned"
  end

  # Both level options are bounded by the document's own structure: a book numbers one
  # division deeper than an article, and a slideshow numbers none at all.
  test "choices follow the document type" do
    book = Publication::Settings.new(projects(:team))
    article = Publication::Settings.new(projects(:one))

    assert_equal 5, Publication::Catalog.find("division_numbering_level")
      .choices_for(book.document_type).size
    assert_equal 4, Publication::Catalog.find("division_numbering_level")
      .choices_for(article.document_type).size
    assert_empty Publication::Catalog.find("division_numbering_level")
      .choices_for("slideshow")
  end

  # Regression test for a confirmed bug: the numbering options are supposed to differ for
  # articles vs books, but Publication::Settings#document_type was reading the stored
  # Project#document_type column, which the TOC's article<->book switch never updates (it
  # retypes the root division instead). A project switched to "book" kept being
  # offered article-shaped choices.
  test "choices follow a document switched to a book after creation, not the stale column" do
    project = projects(:one)
    assert_equal "article", project.document_type

    project.root_division.update_column(:division_type, "book")

    settings = Publication::Settings.new(project.reload)
    assert_equal "book", settings.document_type
    assert_equal 5, Publication::Catalog.find("division_numbering_level").choices_for(settings.document_type).size
    assert_includes Publication::Catalog.find("division_numbering_level").choices_for(settings.document_type),
                    [ "1", "Number chapters" ]
  end

  # The account modal has no project, so it offers the widest list any document type
  # would. PreTeXt clamps an over-deep level, and the project's own modal will not offer
  # it, so the account default is never a build failure.
  test "the account level offers the widest list, since it has no document type" do
    settings = Publication::Settings.new(@user)

    assert_nil settings.document_type
    assert_equal 5, Publication::Catalog.find("division_numbering_level")
      .choices_for(settings.document_type).size
  end

  # ---- LaTeX covers, which are PDFs ----

  def attach_pdf(asset, filename: "cover.pdf")
    asset.attach_file(io: StringIO.new("%PDF-1.4\n%%EOF\n"), filename:, content_type: "application/pdf")
    asset.save!
    asset
  end

  # \includepdf places the cover, so an image there fails the build -- and a PDF is no use
  # as an EPUB cover. Each picker offers only what its format can use.
  test "the LaTeX covers offer the project's PDFs, and the EPUB cover does not" do
    image = contents(:image_one)
    pdf = attach_pdf(@project.assets.create!(kind: :file_asset, ref: "cover", title: "Cover", source: ""))
    settings = Publication::Settings.new(@project)

    latex = settings.choices_for(Publication::Catalog.find("latex_cover_front")).map(&:first)
    epub = settings.choices_for(Publication::Catalog.find("epub_cover")).map(&:first)

    assert_equal [ pdf.external_filename ], latex
    assert_equal [ image.external_filename ], epub
  end

  test "with no PDFs, a cover says to upload one" do
    note = Publication::Settings.new(projects(:slides)).unavailable_note(Publication::Catalog.find("latex_cover_front"))

    assert_match(/upload a PDF/i, note)
  end

  # ---- the three levels' XML ----

  test "a build merges each level's XML, lower levels winning an attribute at a time" do
    @user.update!(publication_xml: %(<publication><html><css theme="salem" provide-dark-mode="no"/></html></publication>))
    @target.update!(publication_settings: { "theme" => "denver" })

    assert_equal 3, Publication::Settings.new(@target).documents.size
    assert_match(%r{<css theme="denver" provide-dark-mode="no"/>},
                 ProjectArchiveBuilder.new(@project).publication_ptx(@target))
  end

  test "what the Advanced tab sets is what the other tabs show, at every level" do
    @user.update!(publication_xml: %(<publication><html><css theme="salem"/></html></publication>))
    theme = Publication::Catalog.find("theme")

    assert_equal "salem", Publication::Settings.new(@user).own("theme")
    assert_equal [ "salem", "your account" ], Publication::Settings.new(@project).inherited("theme")
    assert_match(/Salem \(from your account\)/, Publication::Settings.new(@project).blank_choice_label(theme))
  end
end
