/**
 * Data files: a project file in `data/`, which the document links to with a
 * `dataurl` placeholder (see `src/dataFiles.ts`). The assembled document is
 * checked against the real PreTeXt schema.
 */
/// <reference types="node" />
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import * as Y from "yjs";
import {
  PRETEXT_GRAMMAR_FILE,
  setPretextSchemaUrl,
  validatePretextDocument,
} from "../components/editorConfigs/pretextSchema";
import { findDataFileProblems, writtenIds } from "../components/editorConfigs/dataFileDiagnostics";
import {
  findPlacementProblems,
  placementUses,
  type PlacementCheckInput,
} from "../components/editorConfigs/placementDiagnostics";
import { findRefLinks } from "../components/editorConfigs/refLinks";
import { linkProjectFiles } from "../components/previewFileLinks";
import {
  assembleFullProjectSource,
  assembleProjectFiles,
  assembleSnippetPreviewSource,
  dataFileEmbedCode,
  parseDataFileRefs,
  parseDivisionRefs,
  parsePlacements,
  parseProgramFileRefs,
  removeDataFileRef,
  renameDataFileRef,
  rewriteProgramFileRefs,
  withExternalDirectory,
  type DataFileTag,
} from "../sectionUtils";
import {
  buildDataFileView,
  createAssemblyFiles,
  dataFileContent,
  dataFilePath,
  isDataFile,
  MAX_DATA_TEXT_BYTES,
} from "../dataFiles";
import { docToState, seedDocFromState } from "../collab/schema";
import type { Exercise, ProjectFile, Snippet, SourceFormat } from "../types/editor";
import type { Division } from "../types/sections";

const require = createRequire(import.meta.url);
const GRAMMAR_URL = `https://test.invalid/${PRETEXT_GRAMMAR_FILE}`;
let realFetch: typeof globalThis.fetch;

beforeAll(() => {
  const grammar = fs.readFileSync(
    path.join(path.dirname(require.resolve("@pretextbook/schema")), "assets", PRETEXT_GRAMMAR_FILE),
    "utf8",
  );
  realFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: unknown) => {
    if (String(input) !== GRAMMAR_URL) throw new Error(`unexpected fetch: ${input}`);
    return new Response(grammar, { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  setPretextSchemaUrl(GRAMMAR_URL);
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

const budget: ProjectFile = {
  id: "f1", ref: "budget", title: "Budget & plan", path: "data/budget.xlsx", source: "", binary: true, url: "/external/data/budget.xlsx",
};
const iris: ProjectFile = { id: "f2", ref: "iris", path: "data/iris.csv", source: "a,b\n1,2\n" };
const script: ProjectFile = { id: "f3", ref: "file_x", path: "dots/main.js", source: "draw();" };
const files = [budget, iris, script];

const division = (xmlId: string, source: string, sourceFormat: SourceFormat = "pretext", type: Division["type"] = "section"): Division => ({
  id: xmlId, xmlId, type, title: xmlId, source, sourceFormat,
});
const article = (source: string, sourceFormat: SourceFormat = "pretext") => division("doc", source, sourceFormat, "article");

const assemble = (source: string, sourceFormat: SourceFormat = "pretext", snippets: Snippet[] = [], exercises: Exercise[] = []) =>
  assembleFullProjectSource([article(source, sourceFormat)], "doc", "", [], undefined, snippets, exercises, files);

const LINK = '<dataurl source="data/budget.xlsx">Budget &amp; plan</dataurl>';

describe("a link to a data file", () => {
  it("becomes a dataurl named by the file's title, in a sentence of any format", () => {
    expect(assemble('<p>Get the <plus:dataurl ref="budget"/>.</p>')).toContain(`<p>Get the ${LINK}.</p>`);
    expect(assemble('Get the :dataurl{ref="budget"}.', "markdown").replace(/\s+/g, " ")).toContain(`Get the ${LINK}.`);
    expect(assemble("Get the \\plus{dataurl}{budget}.", "latex").replace(/\s+/g, " ")).toContain(`Get the ${LINK}.`);
  });

  // Each converter would otherwise leave it as text or end the paragraph there.
  it("stays in its sentence wherever the text around it is", () => {
    const flat = (source: string, format: SourceFormat) => assemble(source, format).replace(/\s+/g, " ");
    for (const [format, embed, list] of [
      ["latex", "\\plus{dataurl}{budget}", (item: string) => `\\begin{itemize}\n\\item ${item}\n\\end{itemize}`],
      ["markdown", ':dataurl{ref="budget"}', (item: string) => `- ${item}`],
    ] as const) {
      const out = flat(`First, ${embed}, and ${embed}.\n\nThen:\n\n${list(`get ${embed} now`)}`, format);
      expect(out).toContain(`First, ${LINK}, and ${LINK}.`);
      expect(out).toContain(`get ${LINK} now`);
    }
  });

  it("falls back to the file's name when it has no title", () => {
    expect(assemble('<p><plus:dataurl ref="iris"/></p>')).toContain('<dataurl source="data/iris.csv">iris.csv</dataurl>');
  });

  it("says what the placement's title says instead", () => {
    const link = '<dataurl source="data/budget.xlsx">the sheet</dataurl>';
    expect(assemble('<p><plus:dataurl ref="budget" title="the sheet"/></p>')).toContain(link);
    expect(assemble('See :dataurl{ref="budget" title="the sheet"} now.', "markdown")).toContain(link);
    expect(assemble('See :dataurl[the sheet]{ref="budget"} now.', "markdown")).toContain(link);
    expect(assemble("See \\plus[title=the sheet]{dataurl}{budget} now.", "latex")).toContain(link);
    expect(assemble("See \\plus[title={rows, cells \\& all}, component=web]{dataurl}{budget} now.", "latex")).toContain(
      '<dataurl source="data/budget.xlsx" component="web">rows, cells &amp; all</dataurl>',
    );
  });

  it("gets a paragraph of its own where only blocks may go, and nowhere else", () => {
    expect(assemble('<p>One.</p>\n<plus:dataurl ref="budget"/>\n<p>Two.</p>')).toContain(`<p>${LINK}</p>`);
    for (const alone of ["\\plus{dataurl}{budget}", 'One.\n\n:dataurl{ref="budget"}\n\nTwo.', '::dataurl{ref="budget"}']) {
      const out = assemble(alone, alone.startsWith("\\") ? "latex" : "markdown").replace(/\s*\n\s*/g, "");
      expect(out).toContain(`<p>${LINK}</p>`);
      expect(out).not.toContain("<p><p>");
    }
    expect(assemble('<figure><caption><plus:dataurl ref="budget"/></caption></figure>')).toContain(`<caption>${LINK}</caption>`);
  });

  it("is resolved in a snippet and an exercise too, as many times as it is placed", () => {
    const snippet: Snippet = { ref: "sn", source: 'Take :dataurl{ref="budget"} home.', sourceFormat: "markdown" };
    const exercise: Exercise = { ref: "ex", source: '<statement><p><plus:dataurl ref="budget"/></p></statement>', attrs: {} };
    const out = assemble('<plus:snippet ref="sn"/>\n<plus:exercise ref="ex"/>', "pretext", [snippet], [exercise]);
    expect(out.split(LINK)).toHaveLength(3);
    expect(assembleSnippetPreviewSource("sn", [], [snippet], [], "", undefined, [], files)).toContain(LINK);
  });

  it("leaves a note, not a broken paragraph, for a file that is not there", () => {
    const out = assemble('<p>One.</p>\n<plus:dataurl ref="gone"/>');
    expect(out).toContain("<!-- missing data file: gone -->");
    expect(out).not.toContain("<p><!--");
  });

  it("is left as written in code, in any format", () => {
    expect(assemble('Write `:dataurl{ref="budget"}` for it.', "markdown")).not.toContain("<dataurl");
    expect(assemble('```\n:dataurl{ref="budget"}\n```', "markdown")).not.toContain("<dataurl");
    expect(parseDataFileRefs('<pre><![CDATA[<plus:dataurl ref="budget"/>]]></pre>', "pretext")).toEqual([]);
  });

  it("is valid PreTeXt", async () => {
    const problems = await validatePretextDocument(
      assemble('<p>Get the <plus:dataurl ref="budget"/>.</p>\n<plus:dataurl ref="iris"/>'),
    );
    expect(problems).toEqual([]);
  });

  it("reads the same from a multi-file project", () => {
    const divisions = [article('<plus:section ref="one"/>'), division("one", '<p>Get <plus:dataurl ref="budget"/>.</p>')];
    const out = assembleProjectFiles(divisions, "doc", "", [], undefined, [], [], files);
    expect(out.find((f) => f.path === "one.ptx")?.content).toContain(`<p>Get ${LINK}.</p>`);
  });

  it("is not mistaken for a division", () => {
    expect(parseDivisionRefs('<p><plus:dataurl ref="budget"/></p>', "pretext")).toEqual([]);
  });
});

const DATA = '<datafile xml:id="iris" label="iris" filename="iris.csv"><pre>a,b\n1,2\n</pre></datafile>';
const program = (attrs: string) => `<program language="python" interactive="activecode"${attrs}><code>\nopen("iris.csv")\n</code></program>`;

describe("a data file given to a program", () => {
  it("is put in the document with its text, from any format", () => {
    expect(assemble('<plus:datafile ref="iris"/>')).toContain(DATA);
    expect(assemble('One.\n\n::datafile{ref="iris"}\n\nTwo.', "markdown")).toContain(DATA);
    expect(assemble("One.\n\n\\plus{datafile}{iris}\n\nTwo.", "latex")).toContain(DATA);
  });

  it("takes the placement's attributes, and its instance", () => {
    for (const [format, embed] of [
      ["pretext", '<plus:datafile ref="iris" hide="yes" rows="5" instance="two"/>'],
      ["markdown", '::datafile{ref="iris" hide="yes" rows="5" instance="two"}'],
      ["latex", "\\plus[hide=yes, rows=5, instance=two]{datafile}{iris}"],
    ] as const) {
      expect(assemble(embed, format)).toContain(
        '<datafile xml:id="iris-two" label="iris-two" filename="iris.csv" hide="yes" rows="5"><pre>',
      );
    }
  });

  it("holds any text, escaped, without the characters XML cannot", () => {
    const odd: ProjectFile = { ref: "odd", path: "data/odd.txt", source: '<b> & "q" ]]>\f\t<plus:snippet ref="sn"/>\n' };
    const out = assembleFullProjectSource([article('<plus:datafile ref="odd"/>')], "doc", "", [], undefined, [], [], [odd]);
    expect(out).toContain('<pre>&lt;b&gt; &amp; "q" ]]&gt;\t&lt;plus:snippet ref="sn"/&gt;\n</pre>');
  });

  it("is a note, not an element, for an upload or a file that is not there", () => {
    expect(assemble('<plus:datafile ref="budget"/>')).toContain("<!-- budget is not a text file");
    expect(assemble('<plus:datafile ref="gone"/>')).toContain("<!-- missing data file: gone -->");
    expect(assemble('<plus:datafile ref="budget"/><plus:datafile ref="gone"/>')).not.toContain("<datafile");
  });

  it("is valid PreTeXt beside the program that names it", async () => {
    const statement = '<exercise><statement><p>Read it.</p><plus:datafile ref="iris" instance="ex" hide="yes"/></statement></exercise>';
    const source = `<plus:datafile ref="iris"/>${program(' add-files="iris"')}${statement}`;
    expect(await validatePretextDocument(assemble(source))).toEqual([]);
  });

  it("stays with its program in a snippet placed twice", () => {
    const snippet: Snippet = {
      ref: "sn", source: `<plus:datafile ref="iris"/>${program(' add-files="iris other"')}`, sourceFormat: "pretext",
    };
    const out = assemble('<plus:snippet ref="sn"/><plus:snippet ref="sn" instance="two"/>', "pretext", [snippet]);
    expect(out).toContain('<datafile xml:id="iris-two" label="iris-two"');
    expect(out).toContain('add-files="iris other"');
    expect(out).toContain('add-files="iris-two other"');
  });

  it("is included in a multi-file project from where the host keeps the file", () => {
    const divisions = [article('<plus:section ref="one"/>'), division("one", '<plus:datafile ref="iris"/>')];
    const section = (directory?: string, pool = files) =>
      assembleProjectFiles(divisions, "doc", "", [], undefined, [], [], pool, directory).find((f) => f.path === "one.ptx")!.content;

    expect(section("../assets")).toContain('<pre><xi:include href="../assets/data/iris.csv" parse="text"/></pre>');
    expect(section("../assets")).toContain('<section xml:id="one" label="one" xmlns:xi="http://www.w3.org/2001/XInclude">');
    expect(section()).toContain(DATA);
    // An include of a file XML cannot hold would stop the build.
    expect(section("../assets", [{ ...iris, source: "a\f\n" }])).toContain("<pre>a\n</pre>");
  });

  it("is a placement, not a division, and opens its file from the source", () => {
    const text = '<plus:datafile ref="iris" instance="two"/>';
    expect(parsePlacements(text, "pretext")).toEqual([
      { tag: "datafile", ref: "iris", instance: "two", index: 0, length: text.length },
    ]);
    expect(parseDivisionRefs(text, "pretext")).toEqual([]);
    expect(findRefLinks(text, "pretext")).toEqual([
      { kind: "file", ref: "iris", index: 0, length: text.length, tooltip: 'Open data file "iris"' },
    ]);
  });
});

describe("a program's add-files", () => {
  it("is read from live programs only", () => {
    const text = `${program(' add-files="iris, setup"')}<!-- ${program(' add-files="old"')} --><p add-files="no"/>` +
      `<pre><![CDATA[${program(' add-files="example"')}]]></pre>`;
    expect(parseProgramFileRefs(text).map(({ id, index, length }) => [id, text.slice(index, index + length)])).toEqual([
      ["iris", "iris"], ["setup", "setup"],
    ]);
  });

  it("follows a renamed ID, whole, and loses a removed one", () => {
    const rename = (id: string) => (id === "iris" ? "flowers" : id);
    const drop = (id: string) => (id === "iris" ? null : id);
    expect(rewriteProgramFileRefs(program(' add-files="iris, iris2"'), rename)).toBe(program(' add-files="flowers, iris2"'));
    expect(rewriteProgramFileRefs(program(" add-files='a iris'"), drop)).toBe(program(" add-files='a'"));
    expect(rewriteProgramFileRefs(program(' add-files="iris" codelens="no"'), drop)).toBe(program(' codelens="no"'));
    const untouched = program(' add-files="a,b"');
    expect(rewriteProgramFileRefs(untouched, rename)).toBe(untouched);
  });
});

describe("the check on what a program is given", () => {
  const input = (overrides: Partial<PlacementCheckInput> = {}): PlacementCheckInput => ({
    sourceFormat: "pretext", recordRef: "one", elsewhere: [], knownRefs: new Set(), dataFiles: files, idsElsewhere: new Set(), ...overrides,
  });
  const messages = (text: string, overrides?: Partial<PlacementCheckInput>) =>
    findDataFileProblems(text, input(overrides)).map((p) => p.message);

  it("finds a data file the document does not have, at its ID", () => {
    const text = program(' add-files="iris"');
    const [problem, ...rest] = findDataFileProblems(text, input());
    expect(rest).toEqual([]);
    expect(problem).toMatchObject({ severity: "error", index: text.indexOf("iris"), length: 4 });
    expect(problem.message).toContain('Put <plus:datafile ref="iris"/> on the same page');
  });

  it("is satisfied by a placement here or elsewhere, by its instance's ID, and by any other ID there is", () => {
    expect(messages(`<plus:datafile ref="iris"/>${program(' add-files="iris"')}`)).toEqual([]);
    const elsewhere = placementUses([{ name: "Two", source: "\\plus[instance=b]{datafile}{iris}", sourceFormat: "latex" }]);
    expect(messages(program(' add-files="iris-b"'), { elsewhere })).toEqual([]);
    expect(messages(program(' add-files="iris"'), { elsewhere })).toHaveLength(1);
    expect(messages(`${program(' xml:id="setup"')}${program(' add-files="setup"')}`)).toEqual([]);
    expect(messages(program(' add-files="setup"'), { idsElsewhere: new Set(["setup"]) })).toEqual([]);
    // A program inside a snippet that is placed as `b`.
    expect(messages(program(' add-files="setup-b"'), { elsewhere, idsElsewhere: new Set(["setup"]) })).toEqual([]);
  });

  it("says what to write for a file name, and that nothing has an unknown ID", () => {
    expect(messages(program(' add-files="iris.csv nosuch"'))).toEqual([
      expect.stringContaining('not its file name. Use "iris".'),
      expect.stringContaining('Nothing in the project has the ID "nosuch"'),
    ]);
  });

  it("says that an upload cannot be read, where it is placed and where it is named", () => {
    expect(messages(`<plus:datafile ref="budget"/>${program(' add-files="budget"')}`)).toEqual([
      expect.stringContaining("budget.xlsx is kept as an upload"),
      expect.stringContaining("budget.xlsx is kept as an upload"),
    ]);
    expect(messages('::datafile{ref="budget"}', { sourceFormat: "markdown" })).toHaveLength(1);
  });

  it("knows IDs written in each format, but not in a comment", () => {
    const source = `<p xml:id="a"/><!-- <p xml:id="b"/> -->${program(' xml:id="c"')}<pre><![CDATA[<p xml:id="d"/>]]></pre>`;
    expect(writtenIds(source, "pretext")).toEqual(["a", "c"]);
    expect(writtenIds("\\begin{program}\\label{c}\\end{program}", "latex")).toEqual(["c"]);
  });

  it("leaves a second copy without an instance name to the placement check", () => {
    const [first] = findPlacementProblems('<plus:datafile ref="iris"/><plus:datafile ref="iris"/>', input());
    expect(first.message).toContain('The data file "iris" is used more than once here');
    expect(first.suggestedInstance).toBe("one");
  });
});

describe("the files assembly is given", () => {
  it("have their text only where it is used, and stay the same array until something in them changes", () => {
    const pick = createAssemblyFiles();
    const none = new Set<string>();
    const first = pick(files, none);
    expect(first.map(({ ref, source }) => [ref, source])).toEqual([["budget", ""], ["iris", ""]]);
    expect(pick([budget, { ...iris, source: "typed" }, { ...script, source: "typed" }], none)).toBe(first);

    const placed = new Set(["iris"]);
    const withText = pick(files, placed);
    expect(withText[1].source).toBe(iris.source);
    expect(pick([budget, { ...iris }, script], new Set(placed))).toBe(withText);
    expect(pick([budget, { ...iris, source: "typed" }, script], placed)[1].source).toBe("typed");
  });
});

describe("the placeholder in each format", () => {
  const embeds: [SourceFormat, DataFileTag, string][] = [
    ["pretext", "dataurl", '<plus:dataurl ref="budget"/>'],
    ["markdown", "dataurl", ':dataurl{ref="budget"}'],
    ["latex", "dataurl", "\\plus{dataurl}{budget}"],
    ["pretext", "datafile", '<plus:datafile ref="budget"/>'],
    ["markdown", "datafile", '::datafile{ref="budget"}'],
    ["latex", "datafile", "\\plus{datafile}{budget}"],
  ];

  it.each(embeds)("is written, found, renamed and removed in %s, as a %s", (format, tag, embed) => {
    const text = `Get ${embed} here.`;
    expect(dataFileEmbedCode("budget", format, tag)).toBe(embed);
    expect(parseDataFileRefs(text, format)).toEqual([{ tag, ref: "budget", index: 4, length: embed.length }]);
    expect(renameDataFileRef(text, "budget", "costs")).toBe(text.replace("budget", "costs"));
    expect(renameDataFileRef(text, "bud", "costs")).toBe(text);
    expect(removeDataFileRef(text, "budget")).toBe("Get  here.");
    expect(findRefLinks(text, format)).toEqual([
      { kind: "file", ref: "budget", index: 4, length: embed.length, tooltip: 'Open data file "budget"' },
    ]);
  });
});

describe("the embed code that hides the data", () => {
  it("does so in each format", () => {
    expect(["pretext", "markdown", "latex"].map((f) => dataFileEmbedCode("iris", f as SourceFormat, "datafile", true))).toEqual([
      '<plus:datafile ref="iris" hide="yes"/>', '::datafile{ref="iris" hide="yes"}', "\\plus[hide=yes]{datafile}{iris}",
    ]);
  });
});

describe("the archive's directories", () => {
  it("are declared together when there are data files", () => {
    expect(withExternalDirectory("", "../assets", "../assets/data")).toContain(
      '<directories external="../assets" data="../assets/data"/>',
    );
    expect(withExternalDirectory('<docinfo><directories data="mine" external="x"/></docinfo>', "../assets", "../assets/data")).toBe(
      '<docinfo><directories data="../assets/data" external="../assets"/></docinfo>',
    );
  });
});

describe("the list of data files", () => {
  it("holds what the document uses, then what it does not, and what is missing", () => {
    const rows = buildDataFileView(
      {
        divisions: [article('<p><plus:dataurl ref="gone"/> <plus:dataurl ref="iris"/></p><plus:datafile ref="iris"/>')],
        snippets: [{ ref: "raw", source: '<plus:dataurl ref="budget"/>', sourceFormat: "raw" }],
      },
      files,
    );
    expect(rows.map(({ ref, status, usedAs }) => [ref, status, usedAs])).toEqual([
      ["gone", "unlinked", ["dataurl"]],
      ["iris", "linked", ["dataurl", "datafile"]],
      ["budget", "unused", []],
    ]);
  });

  it("counts a file named by its path as used", () => {
    const [row] = buildDataFileView({ divisions: [article('<p><dataurl source="data/budget.xlsx"/></p>')] }, [budget]);
    expect(row).toMatchObject({ ref: "budget", status: "linked", inDocument: true });
  });

  it("takes no interactive's file for one", () => {
    expect(files.filter(isDataFile)).toEqual([budget, iris]);
  });
});

describe("what is stored for a chosen file", () => {
  const chosen = (name: string, content: BlobPart) => new File([content], name);

  it("is its text for a text file, with this editor's line endings", async () => {
    expect(await dataFileContent(chosen("a.csv", "x,y\r\n1,é\r\n"))).toBe("x,y\n1,é\n");
  });

  it("is the file itself when it is not text that can be edited here", async () => {
    const latin1 = chosen("a.csv", new Uint8Array([0x65, 0xe9, 0x0a]));
    const zeros = chosen("a.csv", new Uint8Array([0x61, 0x00, 0x62]));
    const long = chosen("a.csv", "x".repeat(MAX_DATA_TEXT_BYTES + 1));
    const sheet = chosen("a.xlsx", "PK");
    for (const file of [latin1, zeros, long, sheet]) expect(await dataFileContent(file)).toBe(file);
  });

  it("is kept in the data folder under a name that is safe there", () => {
    expect(dataFilePath("My budget (2).xlsx")).toBe("data/My-budget-2.xlsx");
  });
});

describe("a link in the live preview", () => {
  // As pretext-html 0.20 writes one.
  const disabled = (name: string) =>
    `<p>Get <a class="external" target="_blank" title="This live preview shows a single division, so links…" aria-disabled="true" style="cursor:default" data-ptx-division="external/${name}">Budget</a>.</p>`;

  it("downloads the project's file", () => {
    expect(linkProjectFiles(disabled("data/budget.xlsx"), files)).toBe(
      '<p>Get <a class="external" href="/external/data/budget.xlsx" download="budget.xlsx" title="Download budget.xlsx" data-ptx-project-file="data/budget.xlsx">Budget</a>.</p>',
    );
  });

  it("is left alone when it names no file, or a division", () => {
    const other = '<a data-ptx-division="sec-one" href="#">One</a>';
    expect(linkProjectFiles(disabled("data/gone.csv") + other, files)).toBe(disabled("data/gone.csv") + other);
  });

  it("finds a file whose ending the renderer took off", () => {
    const page: ProjectFile = { ref: "page", path: "data/page.html", source: "", binary: true, url: "/p" };
    expect(linkProjectFiles(disabled("data/page"), [page])).toContain('data-ptx-project-file="data/page.html"');
  });
});

describe("the collaborative document", () => {
  it("carries a file's title", () => {
    const doc = new Y.Doc();
    seedDocFromState(doc, { title: "T", docinfo: "", divisions: [], files: [budget as ProjectFile & { id: string }] });
    expect(docToState(doc).files).toMatchObject([{ ref: "budget", title: "Budget & plan", path: "data/budget.xlsx" }]);
  });
});
