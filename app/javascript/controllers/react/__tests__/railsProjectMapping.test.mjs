import { describe, it, expect } from "vitest";
import {
  importProjectFromFiles,
  projectForImportMode,
  serializeProjectToPlusPayload,
} from "@pretextbook/import";
import {
  placeImportedImages,
  railsToEditorState,
  effectiveDocinfo,
  assembleProjectJson,
  assembleProjectJsonFiles,
  editorDivisionToRails,
  splitImportedDivisions,
  railsSnippetToEditor,
  toEditorSnippet,
  railsFileToEditor,
  toEditorFile,
} from "../railsProjectMapping.js";

/**
 * This module became load-bearing when the server stopped storing the assembled
 * document and started building it on demand: `assembleProjectJson` is what
 * `script/assemble-source.mjs` runs under Node for every full build, and
 * `railsToEditorState` is what the browser renders from. They are the same
 * functions deliberately -- a build has to get the document the author was
 * looking at -- so the thing worth pinning here is the behaviour Ruby cannot
 * see: what this makes of the project JSON before the assembler ever runs.
 *
 * The Ruby side has its own half of this (SourceAssemblerTest asserts that
 * `SourceAssembler#payload` still matches the JSON the editor is served). These
 * are the other half: given that JSON, what comes out.
 */

const project = (overrides = {}) => ({
  title: "A Book",
  docinfo: "<docinfo/>",
  document_type: "book",
  language: "en-US",
  divisions: [
    {
      id: "d-root",
      ref: "root",
      source_format: "pretext",
      is_root: true,
      division_type: "book",
      title: "A Book",
      source: '<plus:chapter ref="ch1"/>',
    },
    {
      id: "d-ch1",
      ref: "ch1",
      source_format: "pretext",
      is_root: false,
      division_type: "chapter",
      title: "One",
      source: "<p>Hello.</p>",
    },
  ],
  assets: [],
  snippets: [],
  ...overrides,
});

describe("railsToEditorState", () => {
  it("keys the root by its xml:id and its record id, which move independently", () => {
    const state = railsToEditorState(project());

    // `rootDivisionId` is the ref, because that is how the editor addresses
    // divisions; `rootDivisionUuid` is the row, which survives a ref rename.
    expect(state.rootDivisionId).toBe("root");
    expect(state.rootDivisionUuid).toBe("d-root");
  });

  it("reads a division's type, title and attributes off its record", () => {
    // The TOC lets an author switch article <-> book on the root's own record;
    // `document_type` never hears about it. Whichever of the two this trusts is
    // the one that decides the assembled document's root element.
    const json = project({ document_type: "article" });
    json.divisions[1] = { ...json.divisions[1], attrs: { component: "x" } };
    const [root, chapter] = railsToEditorState(json).divisions;

    expect(root.type).toBe("book");
    expect(chapter).toMatchObject({
      type: "chapter",
      title: "One",
      attrs: { component: "x" },
      source: "<p>Hello.</p>",
    });
  });

  it("gives a division without a type the one its place implies", () => {
    const json = project();
    json.divisions = json.divisions.map(({ division_type, ...d }) => d);
    const [root, chapter] = railsToEditorState(json).divisions;

    expect(root.type).toBe("book");
    expect(chapter.type).toBe("section");
  });

  it("maps a division back to the attributes Rails accepts, never moving the root", () => {
    const [root] = railsToEditorState(project()).divisions;
    const attributes = editorDivisionToRails(root);

    expect(attributes).toMatchObject({
      id: "d-root",
      ref: "root",
      division_type: "book",
      title: "A Book",
      source: '<plus:chapter ref="ch1"/>',
    });
    expect(attributes).not.toHaveProperty("is_root");
  });

  it("treats an unrecognised document_type as an article rather than as a tag", () => {
    // The value is written into the document as an element name, so a wrong tag
    // is worse than a default one.
    expect(railsToEditorState(project({ document_type: "zzz" })).projectType).toBe("article");
  });

  it("carries what the document settings offer as a description", () => {
    const state = railsToEditorState({ description: "Whippets.", default_blurb: "Starter." });

    expect(state.projectDescription).toBe("Whippets.");
    expect(state.defaultBlurb).toBe("Starter.");
    expect(railsToEditorState({ description: null }).projectDescription).toBe("");
  });

  it("supplies the defaults Rails may send as null", () => {
    const state = railsToEditorState({});

    expect(state.title).toBe("");
    expect(state.docinfo).toBe("");
    expect(state.language).toBe("en-US");
    expect(state.divisions).toEqual([]);
    expect(state.rootDivisionId).toBeUndefined();
  });
});

describe("effectiveDocinfo", () => {
  const state = (useCommonDocinfo, commonDocinfo) => ({
    docinfo: "<docinfo>own</docinfo>",
    commonDocinfo,
    useCommonDocinfo,
  });

  it("prefers the user's common preamble when the project opts in", () => {
    expect(effectiveDocinfo(state(true, "<docinfo>shared</docinfo>"))).toBe(
      "<docinfo>shared</docinfo>",
    );
  });

  it("uses the project's own when it does not", () => {
    expect(effectiveDocinfo(state(false, "<docinfo>shared</docinfo>"))).toBe(
      "<docinfo>own</docinfo>",
    );
  });

  // Opting in to a preamble that was never written should not blank the
  // document's docinfo -- the build would lose every macro.
  it("uses the project's own when the common one is empty", () => {
    expect(effectiveDocinfo(state(true, ""))).toBe("<docinfo>own</docinfo>");
  });
});

describe("assembleProjectJson", () => {
  it("resolves division placeholders into one standalone document", () => {
    const xml = assembleProjectJson(project());

    expect(xml).toMatch(/^<pretext/);
    expect(xml).toContain('<book xml:id="root" label="root">');
    expect(xml).toContain('<chapter xml:id="ch1" label="ch1">\n<title>One</title>');
    expect(xml).toContain("Hello.");
    expect(xml).not.toContain("plus:chapter");
  });

  it("writes the language as xml:lang on the root element", () => {
    expect(assembleProjectJson(project({ language: "fr-FR" }))).toContain('xml:lang="fr-FR"');
  });

  it("puts the docinfo in effect into the document, not the project's own", () => {
    const xml = assembleProjectJson(
      project({
        docinfo: "<docinfo>own</docinfo>",
        common_docinfo: "<docinfo>shared</docinfo>",
        use_common_docinfo: true,
      }),
    );

    expect(xml).toContain("shared");
    expect(xml).not.toContain("own");
  });

  it("resolves a file-backed image asset to the bare filename the archive writes", () => {
    // `<image source>` names a file inside the archive's external/ directory,
    // which ProjectArchiveBuilder writes as "<ref>.<ext>". A full URL here would
    // be double-prefixed by the build server.
    const xml = assembleProjectJson(
      project({
        divisions: [
          {
            id: "d-root",
            ref: "root",
            source_format: "pretext",
            is_root: true,
            division_type: "book",
            title: "A Book",
            source: '<p><plus:image ref="fig"/></p>',
          },
        ],
        assets: [
          {
            id: "a1",
            ref: "fig",
            kind: "file_asset",
            title: "A Figure",
            short_description: "A figure",
            extension: "png",
            content_type: "image/png",
            path: "/projects/x/external/fig.png",
          },
        ],
      }),
    );

    expect(xml).toContain('<image source="fig.png">');
    expect(xml).toContain("<shortdescription>A figure</shortdescription>");
    expect(xml).not.toContain("/projects/x/external");
  });

  it("leaves a loud comment where a ref names nothing, rather than dropping it", () => {
    const xml = assembleProjectJson(
      project({
        divisions: [
          {
            id: "d-root",
            ref: "root",
            source_format: "pretext",
            is_root: true,
            division_type: "book",
            title: "A Book",
            source: '<plus:chapter ref="gone"/>',
          },
        ],
      }),
    );

    expect(xml).toContain("missing division: gone");
  });

  // "" rather than a throw: it is what the editor's save path produced for a
  // project in this state, and SourceAssembler passes it through as a success.
  it("assembles a project with no root division to nothing", () => {
    expect(assembleProjectJson(project({ divisions: [] }))).toBe("");
  });
});

describe("data files", () => {
  const budget = {
    id: "f1", ref: "budget", title: "Budget", path: "data/budget.xlsx", text: false, url: "/projects/x/external/data/budget.xlsx",
  };
  const script = { id: "f2", ref: "file_a", title: null, path: "dots/main.js", text: true, source: "draw();" };
  const linking = project({ docinfo: '<docinfo><directories data="mine"/></docinfo>' });
  linking.divisions[1] = { ...linking.divisions[1], source: '<p>Get <plus:dataurl ref="budget"/>.</p>' };

  it("carry their title both ways", () => {
    expect(railsFileToEditor(budget)).toMatchObject({ ref: "budget", title: "Budget", binary: true });
    expect(toEditorFile(railsFileToEditor(budget))).toEqual(railsFileToEditor(budget));
    expect(railsFileToEditor(script).title).toBeUndefined();
  });

  it("are linked to where the archive puts them, in a declared data directory", () => {
    const xml = assembleProjectJson({ ...linking, files: [budget, script] });
    expect(xml).toContain('<p>Get <dataurl source="data/budget.xlsx">Budget</dataurl>.</p>');
    expect(xml).toContain('<directories data="../assets/data" external="../assets"/>');

    const files = assembleProjectJsonFiles({ ...linking, files: [budget, script] });
    expect(files.find((f) => f.path === "ch1.ptx").content).toContain('<dataurl source="data/budget.xlsx">');
    expect(files.find((f) => f.path === "docinfo.ptx").content).toContain('data="../assets/data"');
  });

  it("are read by a program from the document, and in the download from the archive's one copy", () => {
    const iris = { id: "f3", ref: "iris", path: "data/iris.csv", text: true, source: "a,b\n" };
    const reading = project();
    reading.divisions[1] = { ...reading.divisions[1], source: '<plus:datafile ref="iris"/>' };

    expect(assembleProjectJson({ ...reading, files: [iris] })).toContain('filename="iris.csv"><pre>a,b\n</pre></datafile>');
    const chapter = assembleProjectJsonFiles({ ...reading, files: [iris] }).find((f) => f.path === "ch1.ptx");
    expect(chapter.content).toContain('<pre><xi:include href="../assets/data/iris.csv" parse="text"/></pre>');
  });

  // The CLI keeps a diagram until its source changes, so the source has to say which
  // version of the file it plots: in the one file a build gets, and in the download.
  it("have their digest noted in a diagram that plots them", () => {
    const iris = { id: "f3", ref: "iris", path: "data/iris.csv", text: true, source: "a,b\n1,2\n", digest: "md5 0cc1" };
    const plot = {
      id: "a1", kind: "authored_asset", ref: "plot", title: "Plot", source_format: "prefigure",
      source: '<diagram dimensions="(9,9)" margins="0"><read filename="iris.csv" name="iris"/></diagram>',
    };
    const plotting = project({ assets: [plot], files: [iris] });
    plotting.divisions[1] = { ...plotting.divisions[1], source: '<plus:image ref="plot"/>' };

    expect(assembleProjectJson(plotting)).toMatch(/<diagram[^>]*>\s*<!-- iris\.csv: md5 0cc1\./);
    const diagram = assembleProjectJsonFiles(plotting).find((f) => f.path === "prefigure/plot.xml");
    expect(diagram.content).toMatch(/<diagram[^>]*>\s*<!-- iris\.csv: md5 0cc1\./);
  });

  it("leave no data directory declared when there are none", () => {
    const xml = assembleProjectJson({ ...linking, files: [script] });
    expect(xml).toContain('<directories external="../assets"/>');
    expect(xml).toContain("<!-- missing data file: budget -->");
  });
});

describe("splitImportedDivisions", () => {
  // What @pretextbook/import emits: each division's whole source, element and all.
  const payload = {
    title: "Imported",
    document_type: "book",
    divisions_attributes: [
      {
        ref: "root",
        is_root: true,
        source_format: "pretext",
        source: '<book xml:id="root"><title>A Book</title>\n<plus:chapter ref="ch1"/>\n</book>',
      },
      {
        ref: "ch1",
        source_format: "latex",
        source: "\\chapter{One $x$}\\label{ch1}\n\nHello.",
      },
      {
        ref: "md",
        source_format: "markdown",
        source: '---\ndivision: section\nid: md\ntitle: "Hi"\ncomponent: teacher\n---\n\nBody.',
      },
    ],
  };

  it("takes each division's element apart into the columns it is built from", () => {
    const [root, chapter, md] = splitImportedDivisions(payload).divisions_attributes;

    expect(root).toMatchObject({ division_type: "book", title: "A Book", source: '<plus:chapter ref="ch1"/>' });
    expect(chapter).toMatchObject({ division_type: "chapter", title: "One $x$", source: "Hello." });
    expect(md).toMatchObject({ division_type: "section", title: "Hi", attrs: { component: "teacher" }, source: "Body." });
  });

  it("gives a root with no element of its own the project's type and title", () => {
    const [root] = splitImportedDivisions({
      ...payload,
      divisions_attributes: [{ ref: "root", is_root: true, source_format: "latex", source: "Just prose." }],
    }).divisions_attributes;

    expect(root).toMatchObject({ division_type: "book", title: "Imported", source: "Just prose." });
  });

  it("leaves a payload without divisions alone", () => {
    expect(splitImportedDivisions({ title: "x" })).toEqual({ title: "x" });
  });
});

describe("railsSnippetToEditor", () => {
  it("carries a snippet's title, defaulting to none", () => {
    const titled = railsSnippetToEditor({ id: 1, ref: "s", title: "A note", source: "x", source_format: "latex" });
    expect(titled).toEqual({ id: "1", ref: "s", title: "A note", source: "x", sourceFormat: "latex" });
    expect(toEditorSnippet(titled).title).toBe("A note");

    expect(railsSnippetToEditor({ id: 2, ref: "t" }).title).toBe("");
  });
  describe("projection issues", () => {
    it("carries the server's list through unchanged", () => {
      const issues = [{ kind: "division", id: "d1", ref: "sec 1", reason: "ref is invalid" }];
      expect(railsToEditorState(project({ projection_issues: issues })).projectionIssues).toEqual(issues);
    });

    it("is an empty list when the server says nothing (a solo project, or an older server)", () => {
      expect(railsToEditorState(project()).projectionIssues).toEqual([]);
      expect(railsToEditorState(project({ projection_issues: null })).projectionIssues).toEqual([]);
    });
  });

});

// Driven through the real importer, as the new-project wizard does, because
// what this has to fit is what that package actually emits: where it leaves a
// picture's `@source`, and what it calls the files an upload carried.
describe("placeImportedImages", () => {
  const PROJECT = `<?xml version="1.0" encoding="utf-8"?>
<project ptx-version="2"><targets><target name="web" format="html"/></targets></project>`;
  const MAIN = `<?xml version="1.0" encoding="utf-8"?>
<pretext xmlns:xi="http://www.w3.org/2001/XInclude">
  <docinfo><macros>\\newcommand{\\R}{\\mathbb R}</macros></docinfo>
  <book xml:id="my-book">
    <title>My Book</title>
    <xi:include href="ch-one.ptx"/>
  </book>
</pretext>`;
  const CHAPTER = `<?xml version="1.0" encoding="utf-8"?>
<chapter xml:id="ch-one">
  <title>One</title>
  <section xml:id="sec-a">
    <title>A</title>
    <figure xml:id="fig-plot">
      <caption>A plot</caption>
      <image source="images/plot.png" width="60%">
        <shortdescription>A rising curve.</shortdescription>
        <description><p>The curve rises.</p></description>
      </image>
    </figure>
    <image width="40%">
      <latex-image label="axes">
        \\begin{tikzpicture}
          \\draw[-&gt;] (0,0) -- (1,0);
        \\end{tikzpicture}
      </latex-image>
    </image>
    <image source="images/diagram"/>
    <image source="images/never-uploaded.png"/>
  </section>
</chapter>`;
  const bytes = new Uint8Array([137, 80, 78, 71]);

  /** The wizard's payload for a PreTeXt project, before its pictures are placed. */
  const imported = () => {
    const result = importProjectFromFiles(
      { "project.ptx": PROJECT, "source/main.ptx": MAIN, "source/ch-one.ptx": CHAPTER },
      {
        assets: {
          "assets/images/plot.png": bytes,
          "assets/images/diagram.svg": bytes,
          "assets/images/unused.jpg": bytes,
        },
        splitLevel: 2,
      },
    );
    expect(result.pretextError).toBeUndefined();
    return splitImportedDivisions(serializeProjectToPlusPayload(projectForImportMode(result, "converted")));
  };
  const sectionOf = (payload) => payload.divisions_attributes.find((d) => d.ref === "sec-a").source;

  it("places a project's pictures and lists the assets they are", () => {
    const { payload, skippedAssets } = placeImportedImages(imported());

    const section = sectionOf(payload);
    expect(section).toContain('<plus:image ref="plot" width="60%"/>');
    expect(section).toContain('<plus:image ref="axes" width="40%"/>');
    expect(section).toContain('<plus:image ref="diagram"/>');
    // A file the upload did not carry is left exactly as the author wrote it.
    expect(section).toContain('<image source="images/never-uploaded.png"/>');
    expect(section).not.toContain("<latex-image");
    expect(section).not.toContain("<shortdescription");

    expect(skippedAssets).toBe(0);
    expect(payload.assets_attributes.map((a) => [a.ref, a.kind])).toEqual([
      ["axes", "authored"],
      ["plot", "file"],
      ["diagram", "file"],
      ["unused", "file"],
    ]);
    const [axes, plot, diagram] = payload.assets_attributes;
    expect(axes).toEqual({
      ref: "axes",
      kind: "authored",
      title: "axes",
      source_format: "tikz",
      source: "\\begin{tikzpicture}\n  \\draw[->] (0,0) -- (1,0);\n\\end{tikzpicture}",
    });
    expect(plot.short_description).toBe("A rising curve.");
    expect(plot.source).toMatch(/^<description>\s*<p>\s*The curve rises\.\s*<\/p>\s*<\/description>$/);
    expect(plot.file.filename).toBe("plot.png");
    // Its name is not a description of it.
    expect(diagram).not.toHaveProperty("short_description");
    expect(diagram).not.toHaveProperty("source");
  });

  it("leaves out the files past the limit, still placed, and keeps a drawing inline", () => {
    const { payload, skippedAssets } = placeImportedImages(imported(), { assetLimit: 1 });

    const section = sectionOf(payload);
    expect(section).toContain('<plus:image ref="plot" width="60%"/>');
    expect(section).toContain('<plus:image ref="diagram"/>');
    expect(section).toContain('<latex-image label="axes">');
    expect(payload.assets_attributes.map((a) => a.ref)).toEqual(["plot"]);
    expect(skippedAssets).toBe(2);
  });

  it("passes a payload with no pictures through", () => {
    const payload = {
      title: "Plain",
      divisions_attributes: [{ ref: "root", is_root: true, source_format: "pretext", source: "<p>Hi.</p>" }],
    };
    expect(placeImportedImages(payload)).toEqual({
      payload: { ...payload, assets_attributes: [] },
      skippedAssets: 0,
    });
  });
});
