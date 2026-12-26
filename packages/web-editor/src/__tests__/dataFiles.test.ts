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
import { findRefLinks } from "../components/editorConfigs/refLinks";
import { linkProjectFiles } from "../components/previewFileLinks";
import {
  assembleFullProjectSource,
  assembleProjectFiles,
  assembleSnippetPreviewSource,
  dataLinkEmbedCode,
  parseDataLinks,
  parseDivisionRefs,
  removeDataLinkRef,
  renameDataLinkRef,
  withExternalDirectory,
} from "../sectionUtils";
import { buildDataFileView, dataFileContent, dataFilePath, isDataFile, MAX_DATA_TEXT_BYTES } from "../dataFiles";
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
    expect(parseDataLinks('<pre><![CDATA[<plus:dataurl ref="budget"/>]]></pre>', "pretext")).toEqual([]);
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

describe("the placeholder in each format", () => {
  const embeds: [SourceFormat, string][] = [
    ["pretext", '<plus:dataurl ref="budget"/>'],
    ["markdown", ':dataurl{ref="budget"}'],
    ["latex", "\\plus{dataurl}{budget}"],
  ];

  it.each(embeds)("is written, found, renamed and removed in %s", (format, embed) => {
    const text = `Get ${embed} here.`;
    expect(dataLinkEmbedCode("budget", format)).toBe(embed);
    expect(parseDataLinks(text, format)).toEqual([{ ref: "budget", index: 4, length: embed.length }]);
    expect(renameDataLinkRef(text, "budget", "costs")).toBe(text.replace("budget", "costs"));
    expect(renameDataLinkRef(text, "bud", "costs")).toBe(text);
    expect(removeDataLinkRef(text, "budget")).not.toContain("dataurl");
    expect(findRefLinks(text, format)).toEqual([
      { kind: "file", ref: "budget", index: 4, length: embed.length, tooltip: 'Open data file "budget"' },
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
        divisions: [article('<p><plus:dataurl ref="gone"/> <plus:dataurl ref="iris"/> <plus:dataurl ref="iris"/></p>')],
        snippets: [{ ref: "raw", source: '<plus:dataurl ref="budget"/>', sourceFormat: "raw" }],
      },
      files,
    );
    expect(rows.map(({ ref, status }) => [ref, status])).toEqual([
      ["gone", "unlinked"],
      ["iris", "linked"],
      ["budget", "unused"],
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
