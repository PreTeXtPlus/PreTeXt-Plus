// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  docinfoNotices,
  applySettingsChanges,
  hasProblems,
  hasSharedSettings,
  macroWarnings,
  mergeSharedSettings,
  readDocumentSettings,
  settingsChanges,
  settingsProblems,
  type DocumentField,
  type DocumentSettings,
} from "../docinfo/documentSettings";
import { dedent, docinfoProblem, repairDocinfo, scanDocinfo } from "../docinfo/docinfoXml";
import { docinfoElementInner } from "../generators";

type Edit = Partial<Record<DocumentField, string>> & Partial<Pick<DocumentSettings, "packages" | "renames">>;

const edited = (settings: DocumentSettings, { packages, renames, ...fields }: Edit): DocumentSettings => ({
  ...settings,
  fields: { ...settings.fields, ...fields },
  packages: packages ?? settings.packages,
  renames: renames ?? settings.renames,
});

/** What saving `edit`, made to `docinfo` in the dialog, leaves. */
const save = (docinfo: string, edit: Edit, onto = docinfo): string => {
  const before = readDocumentSettings(docinfo);
  return applySettingsChanges(onto, settingsChanges(before, edited(before, edit)));
};

const MATRIX = "\\newcommand{\\pair}[2]{\\begin{pmatrix}#1 & #2\\end{pmatrix}}\n\\newcommand{\\less}[2]{#1<#2}";

describe("macros with XML's own characters in them", () => {
  it("are saved as well-formed XML and read back as typed", () => {
    const saved = save("", { macros: MATRIX });
    expect(docinfoProblem(saved)).toBeNull();
    expect(saved).toContain("#1 &amp; #2");
    expect(saved).toContain("#1&lt;#2");
    expect(readDocumentSettings(saved).fields.macros).toBe(MATRIX);
  });

  it("survive being saved again, whether or not they were touched", () => {
    const saved = save("", { macros: MATRIX });
    expect(save(saved, {})).toBe(saved);
    const again = save(saved, { initialism: "TLA" });
    expect(readDocumentSettings(again).fields.macros).toBe(MATRIX);
    expect(docinfoElementInner(again, "macros")).toBe(docinfoElementInner(saved, "macros"));
  });

  it("are recovered from a docinfo the old dialog saved unescaped", () => {
    const broken = `<docinfo>\n  <macros>${MATRIX}</macros>\n  <math-package latex-name="cancel" mathjax-name="cancel"/>\n</docinfo>`;
    expect(docinfoProblem(broken)).not.toBeNull();
    const repaired = repairDocinfo(broken);
    expect(docinfoProblem(repaired)).toBeNull();
    expect(readDocumentSettings(repaired).fields.macros).toBe(MATRIX);
    expect(readDocumentSettings(repaired).packages).toEqual([{ latex: "cancel", mathjax: "cancel" }]);
  });

  it("are escaped only where they need it when repaired", () => {
    const repaired = repairDocinfo(
      "<docinfo><macros>a & b &amp; c<!-- x & y --><![CDATA[p & q]]></macros><latex-image-preamble>u & v</latex-image-preamble></docinfo>",
    );
    expect(repaired).toBe(
      "<docinfo><macros>a &amp; b &amp; c<!-- x & y --><![CDATA[p & q]]></macros><latex-image-preamble>u &amp; v</latex-image-preamble></docinfo>",
    );
  });

  it("are left as they are when escaping does not make the docinfo well formed", () => {
    const hopeless = "<docinfo><macros>a & b</macros><rename></docinfo>";
    expect(repairDocinfo(hopeless)).toBe(hopeless);
  });
});

const AUTHORED = `<docinfo>
    <!-- keep me -->
    <macros>
        \\newcommand{\\R}{\\mathbb{R}}
          \\newcommand{\\Z}{\\mathbb{Z}}
    </macros>
    <latex-image-preamble syntax="PGF">not core's</latex-image-preamble>
    <latex-image-preamble>\\usepackage{pgfplots}</latex-image-preamble>
    <directories external='../ext'/>
    <somethingnew a="1"><b/></somethingnew>
    <defaults>
        <images width="60%"/>
        <programs language="python" linenumbers="yes"/>
    </defaults>
    <rename element="activity" xml:lang="fr-FR">Laboratoire</rename>
</docinfo>`;

describe("reading", () => {
  it("shows an author's docinfo as settings", () => {
    const { fields, renames, repeated } = readDocumentSettings(AUTHORED);
    expect(fields.macros).toBe("\\newcommand{\\R}{\\mathbb{R}}\n  \\newcommand{\\Z}{\\mathbb{Z}}");
    expect(fields.latexPreamble).toBe("\\usepackage{pgfplots}");
    expect(fields.imageWidth).toBe("60%");
    expect(fields.imageMargins).toBe("");
    expect(fields.programLanguage).toBe("python");
    expect(renames).toEqual([{ element: "activity", lang: "fr-FR", name: "Laboratoire" }]);
    expect(repeated.size).toBe(0);
  });

  it("finds a value where PreTeXt used to keep it", () => {
    const { fields } = readDocumentSettings(
      '<docinfo><cross-references text="global"/><programs language="java"/><parsons language="natural"/><defaults><image-width>40%</image-width></defaults></docinfo>',
    );
    expect(fields).toMatchObject({
      xrefText: "global",
      programLanguage: "java",
      parsonsLanguage: "natural",
      imageWidth: "40%",
    });
  });

  it("reads the former names of the exercise types as the present ones", () => {
    expect(readDocumentSettings('<docinfo><rename element="inlineexercise">Try It</rename></docinfo>').renames).toEqual([
      { element: "exercise-inline", lang: "", name: "Try It" },
    ]);
  });

  it("reports a setting that is there twice", () => {
    const { repeated } = readDocumentSettings(
      '<docinfo><macros component="a">x</macros><macros component="b">y</macros></docinfo>',
    );
    expect([...repeated]).toEqual(["macros"]);
  });

  it("reads PreFigure's preamble as markup, under either spelling of its namespace", () => {
    const inner = '<line endpoints="((0,0),(1,1))"/>';
    for (const open of ['prefigure-preamble xmlns="https://prefigure.org"', 'pf:prefigure-preamble xmlns:pf="https://prefigure.org"']) {
      const docinfo = `<docinfo><${open}>${inner}</${open.split(" ")[0]}></docinfo>`;
      expect(readDocumentSettings(docinfo).fields.prefigurePreamble).toBe(inner);
    }
  });
});

describe("writing", () => {
  it("changes only what the author changed, byte for byte", () => {
    const saved = save(AUTHORED, { imageMargins: "5% 15%" });
    expect(saved).toBe(AUTHORED.replace('<images width="60%"/>', '<images width="60%" margins="5% 15%"/>'));
  });

  it("puts a new element on a line of its own, indented like the others", () => {
    expect(save(AUTHORED, { initialism: "TLA" })).toBe(
      AUTHORED.replace("\n</docinfo>", "\n    <initialism>TLA</initialism>\n</docinfo>"),
    );
  });

  it("starts a docinfo where there is none, and leaves nothing behind when the last setting goes", () => {
    const saved = save("", { xrefText: "global" });
    expect(saved).toBe('<docinfo>\n  <defaults>\n    <xrefs text="global"/>\n  </defaults>\n</docinfo>');
    expect(save(saved, { xrefText: "" })).toBe("");
    expect(save("<docinfo/>", { macros: "x" })).toBe("<docinfo>\n  <macros>\nx\n</macros>\n</docinfo>");
  });

  it("keeps an element that still says something, and a comment that is all there is", () => {
    const withBoth = '<docinfo>\n  <blurb shelf="Math">Hi</blurb>\n</docinfo>';
    expect(save(withBoth, { shelf: "" })).toBe("<docinfo>\n  <blurb>Hi</blurb>\n</docinfo>");
    expect(save("<docinfo>\n  <!-- a note -->\n  <initialism>X</initialism>\n</docinfo>", { initialism: "" })).toBe(
      "<docinfo>\n  <!-- a note -->\n</docinfo>",
    );
  });

  it("moves a value it changes to where PreTeXt keeps it now", () => {
    const saved = save('<docinfo>\n  <programs language="java" download="yes"/>\n</docinfo>', { programLanguage: "c" });
    expect(saved).toBe(
      '<docinfo>\n  <programs download="yes"/>\n  <defaults>\n    <programs language="c"/>\n  </defaults>\n</docinfo>',
    );
    expect(save("<docinfo>\n  <defaults>\n    <image-width>40%</image-width>\n  </defaults>\n</docinfo>", { imageWidth: "" })).toBe("");
  });

  it("edits the preamble core reads, not one for another syntax", () => {
    const saved = save(AUTHORED, { latexPreamble: "\\usepackage{chemfig}" });
    expect(saved).toContain('<latex-image-preamble syntax="PGF">not core\'s</latex-image-preamble>');
    expect(docinfoElementInner(saved, "latex-image-preamble").trim()).toBe("\\usepackage{chemfig}");
  });

  it("spells PreFigure's preamble so that the image's render input finds it", () => {
    const saved = save("", { prefigurePreamble: "<line/>" });
    expect(docinfoProblem(saved)).toBeNull();
    expect(docinfoElementInner(saved, "prefigure-preamble").trim()).toBe("<line/>");
    expect(save(saved, { prefigurePreamble: "" })).toBe("");
  });

  it("adds, rewords and removes list entries in place", () => {
    const start = save("", {
      packages: [{ latex: "cancel", mathjax: "cancel" }],
      renames: [{ element: "activity", lang: "", name: "Lab & Co" }],
    });
    expect(start).toBe(
      '<docinfo>\n  <math-package latex-name="cancel" mathjax-name="cancel"/>\n  <rename element="activity">Lab &amp; Co</rename>\n</docinfo>',
    );
    const next = save(start, {
      packages: [{ latex: "xfrac", mathjax: "" }],
      renames: [
        { element: "activity", lang: "", name: "Lab" },
        { element: "task", lang: "", name: "Step" },
      ],
    });
    expect(next).toBe(
      '<docinfo>\n  <rename element="activity">Lab</rename>\n  <rename element="task">Step</rename>\n  <math-package latex-name="xfrac" mathjax-name=""/>\n</docinfo>',
    );
  });

  it("keeps what a collaborator saved while the dialog was open", () => {
    const theirs = save(AUTHORED, { macros: "\\newcommand{\\Q}{\\mathbb{Q}}", renames: [] });
    const both = save(AUTHORED, { imageWidth: "80%" }, theirs);
    expect(readDocumentSettings(both)).toMatchObject({
      fields: { macros: "\\newcommand{\\Q}{\\mathbb{Q}}", imageWidth: "80%" },
      renames: [],
    });
  });

  it("writes every field somewhere it is read back from, and out again", () => {
    for (const field of Object.keys(readDocumentSettings("").fields) as DocumentField[]) {
      const value = field === "prefigurePreamble" ? "<line/>" : "a < b & \"c\"";
      const saved = save("", { [field]: value });
      expect(docinfoProblem(saved), field).toBeNull();
      expect(readDocumentSettings(saved).fields[field], field).toBe(value);
      expect(save(saved, { [field]: "" }), field).toBe("");
    }
  });
});

describe("problems", () => {
  const none = readDocumentSettings("");
  const problemsOf = (edit: Edit, before = none) => settingsProblems(before, edited(before, edit));

  it("are found in what the author entered", () => {
    expect(problemsOf({ imageWidth: "60" }).fields.imageWidth).toMatch(/percentage/);
    expect(problemsOf({ imageWidth: "60%", imageMargins: "5% 15%" }).fields).toEqual({});
    expect(problemsOf({ imageMargins: "5 15" }).fields.imageMargins).toBeDefined();
    expect(problemsOf({ documentId: "my book" }).fields.documentId).toBeDefined();
    expect(problemsOf({ shelf: "Math" }).fields.blurb).toBeDefined();
    expect(problemsOf({ edition: "2" }).fields.documentId).toBeDefined();
    expect(problemsOf({ prefigurePreamble: "<line>" }).fields.prefigurePreamble).toBeDefined();
    expect(problemsOf({ prefigurePreamble: "<pf:line/>" }).fields).toEqual({});
  });

  it("are not found in what was there already", () => {
    const before = readDocumentSettings('<docinfo><defaults><images width="3in"/></defaults></docinfo>');
    expect(hasProblems(problemsOf({ initialism: "X" }, before))).toBe(false);
  });

  it("name the list row they are about", () => {
    const { packages, renames } = problemsOf({
      packages: [{ latex: "", mathjax: "" }, { latex: "a}b", mathjax: "" }, { latex: "cancel", mathjax: "cancel" }],
      renames: [
        { element: "task", lang: "", name: "Step" },
        { element: "task", lang: "", name: "Stage" },
        { element: "task", lang: "fr-FR", name: "Pas" },
        { element: "hint", lang: "", name: " " },
      ],
    });
    expect(Object.keys(packages)).toEqual(["0", "1"]);
    expect(Object.keys(renames)).toEqual(["1", "3"]);
  });
});

describe("advice", () => {
  it("points out macros a web page will choke on", () => {
    expect(macroWarnings("\\newcommand{\\R}{\\mathbb{R}} % \\def\\old{}\n\\newcommand{\\half}[1]{#1/2}")).toEqual([]);
    expect(macroWarnings("\\newcommand{\\R2}{\\mathbb{R}^2}")[0]).toContain("\\R2");
    expect(macroWarnings("\\def\\R{x}\n\\usepackage{cancel}")).toHaveLength(2);
  });

  it("says what has no effect in a docinfo", () => {
    const notices = docinfoNotices('<docinfo><brandlogo source="x"/><directories external="y"/><macros>z</macros></docinfo>');
    expect(notices).toHaveLength(2);
    expect(notices[0]).toMatch(/^<brandlogo> .*build settings/);
  });
});

describe("shared settings", () => {
  const shared = readDocumentSettings(
    '<docinfo><blurb>Theirs</blurb><macros>\\newcommand{\\Q}{q}</macros><defaults><images width="50%"/><xrefs text="global"/></defaults><rename element="task">Step</rename></docinfo>',
  );

  it("fill in what the document lacks, and are added to its macros", () => {
    const merged = mergeSharedSettings(readDocumentSettings(AUTHORED), shared);
    expect(merged.fields.macros.endsWith("\\newcommand{\\Z}{\\mathbb{Z}}\n\\newcommand{\\Q}{q}")).toBe(true);
    expect(merged.fields).toMatchObject({ imageWidth: "60%", xrefText: "global", blurb: "" });
    expect(merged.renames.map((r) => r.element)).toEqual(["activity", "task"]);
    expect(mergeSharedSettings(merged, shared)).toEqual(merged);
  });

  it("count for nothing when all they hold is about some other document", () => {
    expect(hasSharedSettings(shared)).toBe(true);
    expect(hasSharedSettings(readDocumentSettings("<docinfo><blurb>Theirs</blurb></docinfo>"))).toBe(false);
  });
});

describe("the text of a docinfo", () => {
  it("is one element", () => {
    expect(scanDocinfo("<docinfo><a><b/></a></docinfo>")?.children[0].children).toHaveLength(1);
    expect(scanDocinfo("<docinfo><a></docinfo>")).toBeUndefined();
    expect(docinfoProblem("")).toBeNull();
    expect(docinfoProblem("<macros>x</macros>")).toMatch(/<docinfo>/);
    expect(docinfoProblem("<docinfo>a & b</docinfo>")).not.toBeNull();
    expect(docinfoProblem("<!DOCTYPE x><docinfo/>")).toMatch(/DOCTYPE/);
  });

  it("loses the indentation its lines share", () => {
    expect(dedent("\n    a\n      b\n\n    c\n  ")).toBe("a\n  b\n\nc");
    expect(dedent("a\n    b\n    c\n")).toBe("a\nb\nc");
  });
});
