/**
 * Front and back matter as divisions.
 *
 * `<frontmatter>` and `<backmatter>` are records like any other division —
 * placed by a `<plus:frontmatter ref/>` in the root, holding their own
 * divisions by placeholder — with three rules of their own, each pinned here:
 * where their placeholder goes (first, last), when their type is offered (to a
 * new division, once per document), and what they start out holding. The last
 * is checked against the real schema, since a starter the grammar rejects
 * would greet every author with an error they did nothing to cause.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import {
  PRETEXT_GRAMMAR_FILE,
  setPretextSchemaUrl,
  validatePretextDocument,
} from "../components/editorConfigs/pretextSchema";
import {
  assembleFullProjectSource,
  createDivisionContent,
  createDivisionWithId,
  divisionToPretext,
  divisionWrapperLines,
  insertDivisionRef,
  isMatterDivisionType,
  wrapDivisionForPreview,
} from "../sectionUtils";
import { canDuplicateDivision } from "../duplicate";
import {
  canContainDivisions,
  deriveXmlId,
  divisionDisplayTitle,
  divisionTypeOptions,
  getSelectableDivisionTypes,
  isTitleOptional,
} from "../components/toc/types";
import { canAddChildDivision } from "../components/toc/divisionActions";
import type { SourceFormat } from "../types/editor";
import type { Division, DivisionType } from "../types/sections";

const division = (
  xmlId: string,
  type: DivisionType,
  title: string,
  source: string,
  sourceFormat: SourceFormat = "pretext",
): Division => ({ xmlId, type, title, source, sourceFormat });

describe("where a frontmatter or backmatter placeholder goes", () => {
  it("puts a frontmatter first", () => {
    expect(
      insertDivisionRef('<plus:chapter ref="a"/>\n<plus:chapter ref="b"/>\n', "fm", "frontmatter", null),
    ).toBe('<plus:frontmatter ref="fm"/>\n<plus:chapter ref="a"/>\n<plus:chapter ref="b"/>\n');
    expect(insertDivisionRef("", "fm", "frontmatter", null)).toBe('<plus:frontmatter ref="fm"/>');
  });

  it("keeps the title group ahead of it", () => {
    // The schema wants <subtitle> before <frontmatter>; the root's <title> is
    // its record's, but a body that still spells one is read the same way.
    expect(
      insertDivisionRef(
        '<subtitle>A <em>second</em> line</subtitle>\n<shorttitle>S</shorttitle>\n\n<plus:chapter ref="a"/>',
        "fm",
        "frontmatter",
        null,
      ),
    ).toBe(
      '<subtitle>A <em>second</em> line</subtitle>\n<shorttitle>S</shorttitle>\n<plus:frontmatter ref="fm"/>\n\n<plus:chapter ref="a"/>',
    );
    expect(insertDivisionRef("<subtitle>Only</subtitle>", "fm", "frontmatter", null)).toBe(
      '<subtitle>Only</subtitle>\n<plus:frontmatter ref="fm"/>',
    );
  });

  it("is not fooled by a commented-out subtitle", () => {
    expect(
      insertDivisionRef("<!-- <subtitle>Old</subtitle> -->\n<p>Intro</p>", "fm", "frontmatter", null),
    ).toBe('<plus:frontmatter ref="fm"/>\n<!-- <subtitle>Old</subtitle> -->\n<p>Intro</p>');
  });

  it("opens a LaTeX or Markdown root with it, set off by a blank line", () => {
    expect(
      insertDivisionRef("Some opening words.\n\n\\plus{section}{a}", "fm", "frontmatter", null, "latex"),
    ).toBe("\\plus{frontmatter}{fm}\n\nSome opening words.\n\n\\plus{section}{a}");
    expect(
      insertDivisionRef('::chapter{ref="a"}', "fm", "frontmatter", null, "markdown"),
    ).toBe('::frontmatter{ref="fm"}\n\n::chapter{ref="a"}');
    expect(insertDivisionRef("", "fm", "frontmatter", null, "latex")).toBe(
      "\\plus{frontmatter}{fm}",
    );
  });

  it("puts a backmatter last, after a conclusion", () => {
    expect(
      insertDivisionRef(
        '<plus:section ref="a"/>\n<plus:conclusion ref="z"/>\n',
        "bm",
        "backmatter",
        null,
      ),
    ).toBe('<plus:section ref="a"/>\n<plus:conclusion ref="z"/>\n<plus:backmatter ref="bm"/>\n');
  });

  it("puts a conclusion ahead of the backmatter, and a section ahead of both", () => {
    const source = '<plus:section ref="a"/>\n<plus:backmatter ref="bm"/>\n';
    const withConclusion = insertDivisionRef(source, "z", "conclusion", null);
    expect(withConclusion).toBe(
      '<plus:section ref="a"/>\n<plus:conclusion ref="z"/>\n<plus:backmatter ref="bm"/>\n',
    );
    expect(insertDivisionRef(withConclusion, "b", "section", null)).toBe(
      '<plus:section ref="a"/>\n<plus:section ref="b"/>\n<plus:conclusion ref="z"/>\n<plus:backmatter ref="bm"/>\n',
    );
  });

  it("still inserts after a named ref when asked to", () => {
    expect(
      insertDivisionRef('<plus:chapter ref="a"/>', "fm", "frontmatter", "a"),
    ).toBe('<plus:chapter ref="a"/>\n<plus:frontmatter ref="fm"/>');
  });
});

describe("when front and back matter are offered", () => {
  const creating = { creating: true } as const;

  it("offers both to a new child of a book or an article, never first", () => {
    for (const root of ["book", "article"] as const) {
      const types = getSelectableDivisionTypes(root, null, creating);
      expect(types, root).toContain("frontmatter");
      expect(types, root).toContain("backmatter");
      expect(isMatterDivisionType(types[0]), root).toBe(false);
    }
    // A deck has a title page and nothing after its slides.
    expect(getSelectableDivisionTypes("slideshow", null, creating)).toEqual([
      "section",
      "frontmatter",
    ]);
  });

  it("offers neither below the root", () => {
    for (const parent of ["part", "chapter", "section", "appendix"] as const) {
      const types = getSelectableDivisionTypes(parent, null, creating);
      expect(types.some(isMatterDivisionType), parent).toBe(false);
    }
  });

  it("offers each once: not when the parent already places one", () => {
    const types = getSelectableDivisionTypes("book", null, {
      creating: true,
      siblingTypes: ["frontmatter", "chapter"],
    });
    expect(types).not.toContain("frontmatter");
    expect(types).toContain("backmatter");
    expect(
      getSelectableDivisionTypes("book", null, {
        creating: true,
        siblingTypes: ["frontmatter", "chapter", "backmatter"],
      }),
    ).toEqual(["chapter", "part"]);
  });

  it("never offers either as a type to switch an existing division to", () => {
    // Its body would be a chapter's, and its placeholder wherever the chapter was.
    expect(getSelectableDivisionTypes("book", "chapter")).toEqual(["chapter", "part"]);
    expect(divisionTypeOptions("section", { parentType: "article" })).not.toContain(
      "frontmatter",
    );
  });

  it("offers an existing frontmatter or backmatter no other type", () => {
    expect(divisionTypeOptions("frontmatter", { parentType: "book" })).toEqual(["frontmatter"]);
    expect(divisionTypeOptions("backmatter", { parentType: "article" })).toEqual(["backmatter"]);
    // Even unplaced, where every regular type would otherwise be on offer.
    expect(divisionTypeOptions("frontmatter", { parentType: null })).toEqual(["frontmatter"]);
  });

  it("gives a book's frontmatter divisions and an article's none", () => {
    expect(canContainDivisions("frontmatter", { rootType: "book" })).toBe(true);
    expect(canContainDivisions("frontmatter", { rootType: "article" })).toBe(false);
    expect(canContainDivisions("frontmatter", { rootType: "slideshow" })).toBe(false);
    expect(getSelectableDivisionTypes("frontmatter", null, { creating: true, rootType: "book" })[0]).toBe(
      "preface",
    );
    // Back matter holds appendices under either.
    for (const rootType of ["book", "article"] as const) {
      expect(canContainDivisions("backmatter", { rootType })).toBe(true);
      expect(
        getSelectableDivisionTypes("backmatter", null, { creating: true, rootType })[0],
      ).toBe("appendix");
    }
  });

  it("shows the Contents [+] on a frontmatter row only where it can hold a division", () => {
    const frontmatter = division("frontmatter", "frontmatter", "", "");
    const placed = { kind: "placed", parentXmlId: "root" } as const;
    expect(canAddChildDivision(frontmatter, placed, "book")).toBe(true);
    expect(canAddChildDivision(frontmatter, placed, "article")).toBe(false);
    // With no root type to go on, nothing is ruled out.
    expect(canAddChildDivision(frontmatter, placed)).toBe(true);
  });

  it("names them for what they are", () => {
    expect(deriveXmlId("frontmatter", "")).toBe("frontmatter");
    expect(deriveXmlId("backmatter", "")).toBe("backmatter");
    expect(divisionDisplayTitle({ type: "frontmatter", title: "" })).toBe("Front Matter");
    expect(divisionDisplayTitle({ type: "backmatter", title: "" })).toBe("Back Matter");
    expect(divisionDisplayTitle({ type: "preface", title: "" })).toBe("Preface");
    expect(divisionDisplayTitle({ type: "preface", title: "To the Student" })).toBe("To the Student");
    // A chapter still has to be told its name.
    expect(divisionDisplayTitle({ type: "chapter", title: "" })).toBe("");
    expect(isTitleOptional("frontmatter")).toBe(true);
    expect(isTitleOptional("appendix")).toBe(false);
  });

  it("is never duplicated", () => {
    expect(canDuplicateDivision(division("frontmatter", "frontmatter", "", "<bibinfo/>"), false)).toBe(false);
    expect(canDuplicateDivision(division("backmatter", "backmatter", "", ""), false)).toBe(false);
    expect(canDuplicateDivision(division("pref", "preface", "", "<p>Hi</p>"), false)).toBe(true);
  });
});

describe("what front and back matter start with", () => {
  const require = createRequire(import.meta.url);
  const GRAMMAR_URL = `https://test.invalid/${PRETEXT_GRAMMAR_FILE}`;
  let realFetch: typeof globalThis.fetch;

  beforeAll(() => {
    const grammar = fs.readFileSync(
      path.join(
        path.dirname(require.resolve("@pretextbook/schema")),
        "assets",
        PRETEXT_GRAMMAR_FILE,
      ),
      "utf8",
    );
    realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: any) => {
      if (String(input) !== GRAMMAR_URL) throw new Error(`unexpected fetch: ${input}`);
      return new Response(grammar, { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    setPretextSchemaUrl(GRAMMAR_URL);
  });

  afterAll(() => {
    globalThis.fetch = realFetch;
  });

  it("gives a frontmatter its bibinfo and title page, and an article's an abstract", () => {
    const book = createDivisionContent("pretext", "frontmatter", "book");
    expect(book).toContain("<bibinfo>");
    expect(book).toContain("<titlepage-items/>");
    expect(book).not.toContain("<abstract>");
    expect(createDivisionContent("pretext", "frontmatter", "article")).toContain("<abstract>");
    // PreTeXt whatever was asked for: neither other format can spell these.
    expect(createDivisionContent("latex", "frontmatter", "book")).toBe(book);
    expect(createDivisionContent("markdown", "backmatter")).toBe("");
    // Everything else starts as it always has.
    expect(createDivisionContent("pretext", "chapter", "book")).toBe("<p>\n\n</p>");
    expect(createDivisionContent("latex", "chapter", "book")).toBe("");
  });

  it("makes the division a placeholder's quick fix creates untitled PreTeXt", () => {
    const created = createDivisionWithId("frontmatter", "frontmatter", "latex");
    expect(created).toMatchObject({ title: "", sourceFormat: "pretext", type: "frontmatter" });
    expect(created.source).toContain("<bibinfo>");
    expect(divisionWrapperLines(created)).toEqual({
      before: ['<frontmatter xml:id="frontmatter" label="frontmatter">'],
      after: ["</frontmatter>"],
    });
  });

  /** A book the way the editor would have built it, front and back matter new. */
  const book = (): Division[] => {
    let root = '<plus:chapter ref="ch-one"/>';
    root = insertDivisionRef(root, "backmatter", "backmatter", null);
    root = insertDivisionRef(root, "frontmatter", "frontmatter", null);
    let front = createDivisionContent("pretext", "frontmatter", "book");
    front = insertDivisionRef(front, "preface", "preface", null);
    const back = insertDivisionRef(
      createDivisionContent("pretext", "backmatter", "book"),
      "app-a",
      "appendix",
      null,
    );
    return [
      division("bk", "book", "A Book", root),
      division("frontmatter", "frontmatter", "", front),
      division("preface", "preface", "", "<p>Welcome.</p>"),
      division("ch-one", "chapter", "One", "<p>Text.</p>"),
      division("backmatter", "backmatter", "", back),
      division("app-a", "appendix", "Extras", "<p>More.</p>"),
    ];
  };

  it("assembles a new book's front and back matter into a valid document", async () => {
    const document = assembleFullProjectSource(book(), "bk", "");
    expect(document.indexOf("<frontmatter")).toBeLessThan(document.indexOf("<chapter"));
    expect(document.indexOf("<chapter")).toBeLessThan(document.indexOf("<backmatter"));
    expect(document).toMatch(/<frontmatter[^>]*>\s*<bibinfo>[\s\S]*<preface[\s\S]*<\/frontmatter>/);
    expect(document).toMatch(/<backmatter[^>]*>\s*<appendix/);
    expect(await validatePretextDocument(document)).toEqual([]);
  });

  it("assembles a new article's front and back matter into a valid document", async () => {
    let root = '<plus:section ref="sec-one"/>';
    root = insertDivisionRef(root, "frontmatter", "frontmatter", null);
    root = insertDivisionRef(root, "backmatter", "backmatter", null);
    const divisions = [
      division("art", "article", "An Article", root),
      division(
        "frontmatter",
        "frontmatter",
        "",
        createDivisionContent("pretext", "frontmatter", "article").replace(
          "<p>\n\n  </p>",
          "<p>In brief.</p>",
        ),
      ),
      division("sec-one", "section", "One", "<p>Text.</p>"),
      division(
        "backmatter",
        "backmatter",
        "",
        insertDivisionRef("", "app-a", "appendix", null),
      ),
      division("app-a", "appendix", "Extras", "<p>More.</p>"),
    ];
    const document = assembleFullProjectSource(divisions, "art", "");
    expect(document).toContain("<abstract>");
    expect(await validatePretextDocument(document)).toEqual([]);
  });

  it("previews a book's frontmatter inside a book", () => {
    const xml = '<frontmatter xml:id="frontmatter"><bibinfo/></frontmatter>';
    expect(wrapDivisionForPreview("frontmatter", xml, "", "T", undefined, "book")).toMatch(
      /<book\b[^>]*>\s*<title>T<\/title>\s*<frontmatter/,
    );
    expect(wrapDivisionForPreview("frontmatter", xml, "", "T", undefined, "article")).toMatch(
      /<article\b[^>]*>\s*<title>T<\/title>\s*<frontmatter/,
    );
    // A chapter says "book" by itself; a section still gets an article.
    expect(wrapDivisionForPreview("section", "<section/>", "", "T", undefined, "book")).toContain(
      "<article",
    );
  });
});

describe("front and back matter beside LaTeX and Markdown", () => {
  it("places a frontmatter ahead of a Markdown root's introduction, not in it", () => {
    // The converter gathers what precedes the first division into an
    // <introduction> -- the frontmatter's placeholder with it.
    const alone = divisionToPretext(
      division("r-alone", "book", "T", '::frontmatter{ref="fm"}\n\n::chapter{ref="c1"}', "markdown"),
    );
    expect(alone).not.toContain("<introduction>");
    expect(alone).toMatch(/<\/title>\s*<plus:frontmatter ref="fm"\/>\s*<plus:chapter ref="c1"\/>/);

    const withIntro = divisionToPretext(
      division(
        "r-intro",
        "article",
        "T",
        '::frontmatter{ref="fm"}\n\nSome opening words.\n\n::section{ref="s1"}',
        "markdown",
      ),
    );
    expect(withIntro).toMatch(
      /<\/title>\s*<plus:frontmatter ref="fm"\/>\s*<introduction>\s*<p>\s*Some opening words\.\s*<\/p>\s*<\/introduction>\s*<plus:section ref="s1"\/>/,
    );
  });

  it("leaves a Markdown root with no frontmatter exactly as converted", () => {
    const xml = divisionToPretext(
      division("r-plain", "article", "T", 'Opening.\n\n::section{ref="s1"}', "markdown"),
    );
    expect(xml).toMatch(/<introduction>\s*<p>\s*Opening\.\s*<\/p>\s*<\/introduction>/);
  });

  it("gives a one-paragraph LaTeX introduction its paragraph", () => {
    // The converter returns a lone paragraph's content bare (fine for a
    // title); around a division's body that left text straight in the element.
    for (const [source, inner] of [
      ["Hello $x$.", "Hello <m>x</m>."],
      ["$x$", "<m>x</m>"],
    ]) {
      const xml = divisionToPretext(division(`intro-${inner.length}`, "introduction", "", source, "latex"));
      expect(xml.replace(/\s+/g, "")).toBe(
        `<introductionxml:id="intro-${inner.length}"label="intro-${inner.length}"><p>${inner.replace(/\s+/g, "")}</p></introduction>`,
      );
    }
    // Several paragraphs, or a block, are already what a division holds.
    const blocks = divisionToPretext(
      division("intro-blocks", "introduction", "", "One.\n\nTwo.\n\n\\plus{section}{s}", "latex"),
    );
    expect(blocks.match(/<p>/g)).toHaveLength(2);
    expect(blocks).toMatch(/<\/p>\s*<plus:section ref="s"\/>\s*<\/introduction>/);
    const theorem = divisionToPretext(
      division("intro-thm", "introduction", "", "\\begin{theorem}T\\end{theorem}", "latex"),
    );
    expect(theorem).toMatch(/<introduction[^>]*>\s*<theorem>/);
  });

  it("keeps a LaTeX root's frontmatter placeholder where it was written", () => {
    const xml = divisionToPretext(
      division("r-tex", "book", "T", "\\plus{frontmatter}{fm}\n\n\\plus{chapter}{c1}", "latex"),
    );
    expect(xml).toMatch(/<\/title>\s*<plus:frontmatter ref="fm"\/>\s*<plus:chapter ref="c1"\/>/);
  });

  it.each(["preface", "acknowledgement", "dedication", "biography", "colophon", "appendix"] as const)(
    "writes a Markdown %s as that element",
    (type) => {
      const xml = divisionToPretext(division(`md-${type}`, type, "A Title", "Hello.", "markdown"));
      expect(xml).toMatch(new RegExp(`^<${type} xml:id="md-${type}" label="md-${type}">`));
      expect(xml.trimEnd().endsWith(`</${type}>`)).toBe(true);
      expect(xml).toContain("<title>A Title</title>");
    },
  );

  it.each(["preface", "acknowledgement", "appendix"] as const)(
    "writes a LaTeX %s as that element, title and all",
    (type) => {
      const xml = divisionToPretext(division(`tex-${type}`, type, "A Title", "Hello $x$.", "latex"));
      expect(xml).toMatch(new RegExp(`^<${type} xml:id="tex-${type}" label="tex-${type}">`));
      expect(xml).toMatch(/<title>\s*A Title\s*<\/title>/);
      expect(xml).toMatch(/<p>\s*Hello <m>x<\/m>\.\s*<\/p>/);
      // The title is the title, not a paragraph of its own.
      expect(xml.match(/A Title/g)).toHaveLength(1);
    },
  );
});
