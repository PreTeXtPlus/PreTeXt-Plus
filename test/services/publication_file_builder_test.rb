require "test_helper"

class PublicationFileBuilderTest < ActiveSupport::TestCase
  def xml(settings)
    PublicationFileBuilder.new(settings).to_xml
  end

  # These elements are not the author's to choose and not the catalog's to offer:
  # source/directories is where generated images go, html/resources is
  # what makes a built site load PreTeXt's JavaScript, and html/brandlogo points every
  # build at the archive's icon. A file missing any of these builds wrong.
  test "the elements a build depends on are in every file" do
    [ {}, { "theme" => "salem" } ].each do |settings|
      assert_match(%r{<directories generated="\.\./generated-assets"/>}, xml(settings))
      assert_match(/<resources host="cdn"\/>/, xml(settings))
      assert_match(%r{<brandlogo source="pretext-plus/icon.svg" url="https://pretext.plus"/>}, xml(settings))
    end
  end

  # Every spelling here was read off publisher-variables.xsl in @pretextbook/pretext-html,
  # which is the code that consumes them. A wrong element name is not an error -- PreTeXt
  # silently uses its default -- so these are the assertions that would catch a bad rename.
  test "each option lands at the path PreTeXt reads it from" do
    result = xml("theme" => "salem", "chunk_level" => "2", "division_numbering_level" => "1",
                 "toc_level" => "2", "dark_mode" => "no",
                 "latex_print" => "yes", "latex_sides" => "two")

    assert_match(%r{<css theme="salem" provide-dark-mode="no"/>}, result)
    assert_match(%r{<chunking level="2"/>}, result)
    assert_match(%r{<tableofcontents level="2"/>}, result)
    assert_match(%r{<numbering>\s*<divisions level="1"/>\s*</numbering>}, result)
    # <latex> carries its options as attributes on itself, not on a child.
    assert_match(%r{<latex print="yes" sides="two"/>}, result)
  end

  # $journal-name reads common/journal/@name -- under <common>, not under <latex>, even
  # though only the LaTeX conversion acts on it. PreTeXt's script resolves the code into a
  # texstyle file, so a wrong path here is a PDF that quietly builds in the default style.
  test "a journal style lands under common, beside the other common options" do
    result = xml("journal" => "trans-ams", "chunk_level" => "1")

    assert_match(%r{<common>\s*<journal name="trans-ams"/>\s*<chunking level="1"/>\s*</common>}, result)
  end

  # $components-fenced reads source/version/@include and splits it on spaces.
  test "version components land under source" do
    assert_match(%r{<version include="instructor solutions"/>},
                 xml("version" => "instructor solutions"))
  end

  # The marker exists because these are three different builds, and the middle one cannot
  # be stored as an empty value: a blank setting is how a level says "inherit". PreTeXt
  # reads an absent @include as "keep every marked part" and an empty one as "keep none",
  # so writing the marker through as its own text would silently mean the wrong document.
  test "the empty marker is written as an empty attribute, not as itself" do
    assert_match(%r{<version include=""/>}, xml("version" => Publication::Catalog::EMPTY_MARKER))
    assert_no_match(/none/, xml("version" => Publication::Catalog::EMPTY_MARKER))
    assert_no_match(/<version/, xml({}))
  end

  test "the epub and braille options land at their own paths" do
    result = xml("epub_cover" => "front.png",
                 "braille_page_width" => "32", "braille_page_height" => "28")

    assert_match(%r{<epub>\s*<cover front="front.png"/>\s*</epub>}, result)
    assert_match(%r{<braille>\s*<page width="32" height="28"/>\s*</braille>}, result)
  end

  # Two options can share an ancestor. Emitting two <html> elements would leave PreTeXt
  # reading only the first, so the theme or the CDN resources would go missing depending
  # on the order they happened to be written in.
  test "options sharing an ancestor are nested under one element" do
    result = xml("theme" => "salem")

    assert_equal 1, result.scan("<html ").length
    assert_match(
      %r{<html [^>]*>\s*<resources host="cdn"/>\s*<brandlogo source="pretext-plus/icon.svg" url="https://pretext.plus"/>\s*<css theme="salem"/>\s*</html>},
      result
    )
  end

  # Same hazard one level down: theme and dark mode are two attributes of one <css>, and
  # two <css> elements would leave PreTeXt reading only the first.
  test "options sharing an element become attributes of one element" do
    result = xml("theme" => "salem", "dark_mode" => "no")

    assert_equal 1, result.scan("<css ").length
  end

  test "an empty set of settings is the file every build starts from" do
    assert_equal <<~XML, xml({})
      <?xml version="1.0" encoding="UTF-8"?>
      <publication>
        <source>
          <directories generated="../generated-assets"/>
        </source>
        <html embed-button="yes">
          <resources host="cdn"/>
          <brandlogo source="pretext-plus/icon.svg" url="https://pretext.plus"/>
        </html>
      </publication>
    XML
  end

  # PreTeXt ships the embed button off; PreTeXt.Plus writes it on. It goes in as an
  # ordinary attribute rather than as part of BASE precisely so that an author's own
  # setting, merging next, can take it back off -- and the second assertion is the whole
  # reason for the distinction.
  test "an option PreTeXt.Plus defaults is written, and an author can override it" do
    assert_match(/<html embed-button="yes">/, xml({}))
    assert_match(/<html embed-button="no">/, xml("embed_button" => "no"))
  end

  # The two long tails. Every knowl is an attribute of one <html><knowl>, and every
  # exercise component an attribute of a per-type element under <common> -- so a family of
  # settings that shared an element and got written as several would silently lose all but
  # the first, which is the hazard the nesting exists for.
  test "knowl options become attributes of one element" do
    result = xml("knowl_theorem" => "yes", "knowl_proof" => "no", "knowl_figure" => "yes")

    assert_equal 1, result.scan("<knowl ").length
    assert_match(%r{<knowl theorem="yes" proof="no" figure="yes"/>}, result)
  end

  # Every numbered family is its own child of <numbering>, alongside <divisions>, and the
  # two attributes of one family land on one element. A family's level and its counter are
  # separate options in the catalog and must not come out as separate elements.
  test "numbering options join divisions under one numbering element" do
    result = xml("division_numbering_level" => "2", "numbering_blocks_level" => "1",
                 "numbering_figures_level" => "0", "numbering_figures_distinct" => "yes")

    assert_equal 1, result.scan("<numbering>").length
    assert_match(%r{<divisions level="2"/>}, result)
    assert_match(%r{<blocks level="1"/>}, result)
    assert_match(%r{<figures level="0" distinct="yes"/>}, result)
  end

  # The margins are attributes of <worksheet> itself; each header band is a child of it.
  # Two levels of nesting under one element that also carries attributes of its own, which
  # is the case most likely to come out as two <worksheet> elements.
  test "printout margins and headers nest under one worksheet element" do
    result = xml("worksheet_margin" => "1in", "worksheet_top" => "0.5in",
                 "first_page_header_left" => "Name:",
                 "running_footer_right" => "Math 101")

    assert_equal 1, result.scan("<worksheet ").length
    assert_match(%r{<worksheet margin="1in" top="0\.5in">}, result)
    assert_match(%r{<first-page-header left="Name:"/>}, result)
    assert_match(%r{<running-footer right="Math 101"/>}, result)
  end

  test "exercise component visibility lands under common, one element per exercise kind" do
    result = xml("exercise_inline_hint" => "no", "exercise_inline_solution" => "no",
                 "exercise_divisional_answer" => "no", "exercise_project_statement" => "no")

    assert_match(%r{<exercise-inline hint="no" solution="no"/>}, result)
    assert_match(%r{<exercise-divisional answer="no"/>}, result)
    assert_match(%r{<exercise-project statement="no"/>}, result)
  end

  # HasPublicationSettings validates values against the catalog, so this cannot come from
  # the interface -- but the file is handed to a build server, and escaping it here means
  # that stays true however a value gets into the column.
  test "values are escaped" do
    assert_match(/theme="a&quot;b"/, xml("theme" => 'a"b'))
  end

  # A key from an option the catalog has since retired is data we can no longer place, and
  # dropping it beats writing an element named after a guess.
  test "a key the catalog no longer knows is ignored" do
    assert_equal xml({}), xml("retired_option" => "whatever")
  end

  test "symbol keys resolve the same as string ones" do
    assert_equal xml("theme" => "salem"), xml(theme: "salem")
  end

  # ---- options written as an element's text ----

  # One level per argument, from the account down: a hash of settings, or XML as written.
  def layered(*levels)
    PublicationFileBuilder.new(levels.map do |level|
      level.is_a?(Hash) ? PublicationFileBuilder.document_for(level) : Publication::Document.new(level)
    end).to_xml
  end

  # $latex-page-geometry reads latex/page/geometry's *text*, and pours it into \geometry{}.
  test "paper size alone keeps PreTeXt's text block and changes the sheet" do
    assert_match(%r{<page>\s*<geometry>a4paper</geometry>\s*</page>}, xml("latex_paper" => "a4paper"))
  end

  # PreTeXt sets \geometry{letterpaper,total={...}} first, and margins on top of a fixed
  # text block over-constrain the page -- so any margin resets geometry, and puts back the
  # letterpaper the reset forgets.
  test "a margin resets geometry and writes the paper size back" do
    assert_match(%r{<geometry>reset, letterpaper, margin=1in, inner=1.25in</geometry>},
                 xml("latex_page_margin" => "1in", "latex_page_inner" => "1.25in"))
    assert_match(%r{<geometry>reset, a5paper, top=2cm</geometry>},
                 xml("latex_paper" => "a5paper", "latex_page_top" => "2cm"))
  end

  test "geometry parts set at different levels are written together" do
    assert_match(%r{<geometry>reset, a4paper, top=1in</geometry>},
                 layered({ "latex_paper" => "a4paper" }, { "latex_page_top" => "1in" }))
  end

  test "the new PDF options land where PreTeXt reads them" do
    result = xml("latex_font_size" => "12", "latex_right_alignment" => "ragged",
                 "latex_bottom_alignment" => "flush", "latex_crop_marks" => "a4",
                 "latex_open_odd" => "add-blanks", "latex_draft" => "yes",
                 "latex_link_highlight" => "underline", "latex_pageref" => "no",
                 "latex_cover_front" => "front.pdf", "latex_cover_back" => "back.pdf",
                 "latex_worksheet_formatted" => "no")

    assert_match(%r{<latex font-size="12" open-odd="add-blanks" draft="yes" link-highlight="underline" pageref="no">}, result)
    assert_match(%r{<page right-alignment="ragged" bottom-alignment="flush" crop-marks="a4"/>}, result)
    assert_match(%r{<cover front="front.pdf" back="back.pdf"/>}, result)
    assert_match(%r{<worksheet formatted="no"/>}, result)
  end

  test "the new HTML and slide options land where PreTeXt reads them" do
    result = xml("html_navigation_logic" => "tree", "html_navigation_upbutton" => "no",
                 "html_toc_focused" => "yes", "html_calculator" => "geogebra-graphing",
                 "html_annotation" => "hypothesis", "html_read_aloud" => "no",
                 "html_xref_knowled" => "never", "html_interactives_resize" => "responsive",
                 "revealjs_theme" => "night", "revealjs_controls_layout" => "edges",
                 "beamer_theme" => "Madrid", "beamer_aspect_ratio" => "4:3")

    assert_match(%r{<navigation logic="tree" upbutton="no"/>}, result)
    assert_match(%r{<tableofcontents focused="yes"/>}, result)
    assert_match(%r{<calculator model="geogebra-graphing"/>}, result)
    assert_match(%r{<annotation platform="hypothesis"/>}, result)
    assert_match(%r{<html [^>]*read-aloud="no"}, result)
    assert_match(%r{<cross-references knowled="never"/>}, result)
    assert_match(%r{<interactives resize-behavior="responsive"/>}, result)
    assert_match(%r{<revealjs>\s*<appearance theme="night"/>\s*<controls layout="edges"/>\s*</revealjs>}, result)
    assert_match(%r{<beamer>\s*<appearance theme="Madrid"/>\s*<page aspect-ratio="4:3"/>\s*</beamer>}, result)
  end

  # ---- the levels' XML ----

  test "a lower level wins over a higher one, an attribute at a time" do
    result = layered(%(<publication><html><css theme="salem" provide-dark-mode="no"/></html></publication>),
                     { "theme" => "denver" })

    assert_match(%r{<css theme="denver" provide-dark-mode="no"/>}, result)
  end

  test "XML carries what the modal does not offer, beside what it does" do
    result = layered(%(<publication><latex print="yes" snapshot="yes"><fonts><main regular="Lato"/></fonts></latex></publication>))

    assert_match(%r{<latex print="yes" snapshot="yes">}, result)
    assert_match(%r{<fonts>\s*<main regular="Lato"/>\s*</fonts>}, result)
  end

  # Text made only of paper and margins is the modal's own spelling, whoever typed it, and
  # is composed like the modal's. Anything else is the author's and goes through as written
  # -- replacing what the levels above had gathered.
  test "geometry is composed from parts, and passed through when it is anything else" do
    assert_match(%r{<geometry>reset, a5paper, margin=2cm</geometry>},
                 layered(%(<publication><latex><page><geometry>a5paper, margin=2cm</geometry></page></latex></publication>)))
    assert_match(%r{<geometry>total=\{6in,9in\}</geometry>},
                 layered({ "latex_paper" => "a4paper" },
                         %(<publication><latex><page><geometry>total={6in,9in}</geometry></page></latex></publication>)))
  end

  # The document strips these already; the builder re-asserts them anyway, because they are
  # what every build depends on.
  test "nothing a level writes moves the managed paths" do
    result = layered(%(<publication><html><resources host="local"/></html><source><directories generated="/x"/></source></publication>))

    assert_match(%r{<directories generated="\.\./generated-assets"/>}, result)
    assert_match(/<resources host="cdn"\/>/, result)
  end

  # BASE's logo is a default, not a managed path: re-asserting it would undo a
  # subscriber's own.
  test "a subscriber's logo survives the managed paths going back on" do
    assert_match(%r{<brandlogo source="mine.png"}, xml("brandlogo" => "mine.png"))
  end

  test "comments and processing instructions in a level's XML do not reach the file" do
    result = layered(%(<publication><!-- secret --><?php x ?><latex print="yes"/></publication>))

    assert_no_match(/secret|php/, result)
    assert_match(%r{<latex print="yes"/>}, result)
  end

  # The default logo is a file only a build's archive holds, so a render without one --
  # the live preview -- is given a file that does not point at it.
  test "the default logo can be left out, and a chosen one stays" do
    plain = PublicationFileBuilder.new({ "theme" => "salem" }, build: false).to_xml
    chosen = PublicationFileBuilder.new({ "brandlogo" => "mine.png" }, build: false).to_xml

    assert_no_match(/brandlogo/, plain)
    assert_match(%r{<css theme="salem"/>}, plain)
    assert_match(%r{<brandlogo source="mine.png"/>}, chosen)
  end

  # ---- what a built site tells search engines ----

  # PreTeXt has only public and unlisted; a private project must not be indexed either.
  test "the project's visibility lands on html, with private written as unlisted" do
    { "public" => "public", "unlisted" => "unlisted", "private" => "unlisted" }.each do |project, written|
      assert_match(/<html [^>]*visibility="#{written}"/,
                   PublicationFileBuilder.new({}, visibility: project).to_xml)
    end
  end

  # An account's defaults belong to no project, so there is nothing to say.
  test "no visibility is written without a project" do
    assert_no_match(/visibility/, xml({}))
  end

  # ---- where the website is published ----

  # $baseurl reads publication/html/baseurl/@href, for every format and not only HTML.
  test "the website's address lands at html/baseurl" do
    result = PublicationFileBuilder.new({ "theme" => "salem" }, baseurl: "https://pub.example.com/o/1/web/").to_xml

    assert_match(%r{<baseurl href="https://pub.example.com/o/1/web/"/>}, result)
    assert_equal 1, result.scan("<html ").length + result.scan("<html>").length
    assert_no_match(/baseurl/, xml({}))
  end

  # An author who hosts the site elsewhere says so in the XML view, at any level.
  test "a baseurl an author wrote wins over the website's address" do
    own = Publication::Document.new(%(<publication><html><baseurl href="https://example.edu/book/"/></html></publication>))
    result = PublicationFileBuilder.new([ own, nil ], baseurl: "https://pub.example.com/o/1/web/").to_xml

    assert_match(%r{<baseurl href="https://example.edu/book/"/>}, result)
    assert_no_match(/pub\.example\.com/, result)
  end

  # ---- where the theme's CSS comes from ----

  # The CDN has each built-in theme as shipped, so choosing one is not a customization:
  # building it locally would only slow the build down.
  test "a theme that is only chosen comes from the CDN" do
    [ {}, { "theme" => "salem" } ].each do |settings|
      assert_no_match(/css-host/, xml(settings))
    end
    assert_no_match(/css-host/, layered(%(<publication><html><css style="wide"/></html></publication>)))
  end

  # A theme from the CDN ignores every other html/css attribute, so a build that sets one
  # must build its theme locally -- while its JavaScript still comes from the CDN.
  test "a customized theme is built locally" do
    assert_match(%r{<resources host="cdn" css-host="local"/>}, xml("theme" => "salem", "dark_mode" => "no"))
    assert_match(%r{<resources host="cdn" css-host="local"/>},
                 layered(%(<publication><html><css palette="ocean"/></html></publication>)))
    assert_match(%r{<resources host="cdn" css-host="local"/>},
                 layered(%(<publication><html><css theme="custom"/></html></publication>)))
  end

  # The CSS is decided from what the levels chose together, not from one level alone.
  test "a customization at any level builds the theme locally" do
    assert_match(/css-host="local"/,
                 layered(%(<publication><html><css primary-color="#123456"/></html></publication>),
                         { "theme" => "denver" }))
  end

  test "an author cannot set where the theme's CSS comes from" do
    assert_no_match(/css-host/, layered(%(<publication><html><resources css-host="local"/></html></publication>)))
  end

  # The live preview has no locally built theme to link to.
  test "the live preview keeps the CDN theme even when it is customized" do
    assert_no_match(/css-host/, PublicationFileBuilder.new({ "dark_mode" => "no" }, build: false).to_xml)
  end
end
