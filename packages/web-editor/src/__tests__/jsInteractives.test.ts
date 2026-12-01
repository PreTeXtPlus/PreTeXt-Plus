/**
 * JavaScript interactives: a record whose source is a script, placed bare as
 * `<interactive platform="javascript">` (see `src/interactives/`). The
 * assembled document is checked against the real PreTeXt schema.
 */
/// <reference types="node" />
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
  assembleExercisePreviewSource,
  assembleFullProjectSource,
  assembleProjectFiles,
  wrapExerciseSource,
} from "../sectionUtils";
import { JS_INTERACTIVE_TEMPLATES, isInteractive, isJsInteractive, isSupportFile, jsInteractiveFiles, jsSurface } from "../interactives";
import { buildProjectAssetView } from "../assetView";
import { buildExerciseGroupView } from "../exerciseView";
import type { Asset, Exercise } from "../types/editor";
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

const SCRIPT = 'const c = document.querySelector("canvas");\nif (1 < 2 && c) c.title = "<plus:image ref=\\"x\\"/>";\n';

const dots: Exercise = {
  ref: "dots",
  title: "Dots",
  sourceFormat: "javascript",
  source: SCRIPT,
  attrs: { surface: "canvas" },
};

const fileAsset = (ref: string, extension: string): Asset => ({
  ref,
  title: ref,
  isFile: true,
  extension,
  fileRef: `${ref}.${extension}`,
});
const library = fileAsset("jsxgraphcore", "js");
const stylesheet = fileAsset("jsxgraph", "css");
const picture = fileAsset("photo", "png");

const quiz: Exercise = { ref: "quiz", source: "<statement><p>Q</p></statement>", attrs: {} };

const root = (source: string): Division => ({
  xmlId: "root",
  type: "article",
  title: "Doc",
  source,
  sourceFormat: "pretext",
});

const assemble = (source: string, exercises: Exercise[] = [dots], assets: Asset[] = []) =>
  assembleFullProjectSource([root(source)], "root", "", assets, undefined, [], exercises);

describe("wrapExerciseSource for a JavaScript interactive", () => {
  it("writes the interactive, a slate of its surface and the script as typed", () => {
    expect(wrapExerciseSource(dots, "interactive")).toBe(
      '<interactive xml:id="dots" label="dots" platform="javascript">\n' +
        '<slate xml:id="dots-slate" surface="canvas"/>\n' +
        `<script><![CDATA[${SCRIPT.trim()}]]></script>\n` +
        "</interactive>",
    );
  });

  it("keeps its own settings off the interactive", () => {
    const xml = wrapExerciseSource(
      { ...dots, attrs: { surface: "div", "script-type": "module", files: "" } },
      "interactive",
    );
    expect(xml).toContain('<interactive xml:id="dots" label="dots" platform="javascript">');
    expect(xml).toContain('<slate xml:id="dots-slate" surface="div"/>');
    expect(xml).toContain('<script type="module">');
  });

  it("states no size, nor a library address, even for a record that stores one", () => {
    const xml = wrapExerciseSource(
      { ...dots, attrs: { surface: "canvas", width: "60%", aspect: "2:1", source: "https://example.org/lib.js", css: "x.css" } },
      "interactive",
    );
    expect(xml).toContain('<interactive xml:id="dots" label="dots" platform="javascript">');
    expect(xml).toContain('<slate xml:id="dots-slate" surface="canvas"/>');
  });

  it("loads the project files it names, scripts as source and stylesheets as css", () => {
    const record = { ...dots, attrs: { surface: "div", files: "jsxgraph jsxgraphcore gone photo" } };
    const xml = wrapExerciseSource(record, "interactive", undefined, [library, stylesheet, picture]);
    expect(xml).toContain('platform="javascript" source="jsxgraphcore.js" css="jsxgraph.css">');
    // Not in the project, and an image: neither is a file to load.
    expect(xml).toContain("<!-- missing file: gone -->");
    expect(xml).toContain("<!-- missing file: photo -->");
    expect(jsInteractiveFiles(record.attrs, [library, stylesheet, picture])).toEqual({
      source: ["jsxgraphcore.js"],
      css: ["jsxgraph.css"],
      missing: ["gone", "photo"],
    });
  });

  it("has no slate when its surface is none, and a canvas when it names none", () => {
    expect(wrapExerciseSource({ ...dots, attrs: { surface: "none" } }, "interactive")).not.toContain("<slate");
    expect(jsSurface(undefined)).toBe("canvas");
    expect(jsSurface({ surface: "hologram" })).toBe("canvas");
  });

  it("splits a ]]> in the script across two CDATA sections", () => {
    const xml = wrapExerciseSource({ ...dots, source: "a[b[0]]>c" }, "interactive");
    expect(xml).toContain("<script><![CDATA[a[b[0]]]]><![CDATA[>c]]></script>");
  });

  it("is placed only as an interactive", () => {
    expect(wrapExerciseSource(dots)).toMatch(/^<!-- dots is a JavaScript interactive/);
    expect(assemble('<plus:exercise ref="dots"/>')).not.toContain("<interactive");
  });
});

describe("assembly", () => {
  it("places the interactive where its placeholder is, script untouched", () => {
    const doc = assemble('<figure xml:id="fig"><caption>Dots.</caption><plus:interactive ref="dots"/></figure>');
    expect(doc).toContain(`<script><![CDATA[${SCRIPT.trim()}]]></script>`);
    // The placeholder-looking text inside the script is script, not a placement.
    expect(doc).not.toContain("missing");
  });

  it("is sized by its placement and, with an instance, has its own identifiers", () => {
    const doc = assemble(
      '<plus:interactive ref="dots"/>\n<plus:interactive ref="dots" instance="two" width="30%" aspect="4:3"/>',
    );
    expect(doc).toContain('<interactive xml:id="dots" label="dots" platform="javascript">');
    expect(doc).toContain('<interactive xml:id="dots-two" label="dots-two" platform="javascript" width="30%" aspect="4:3">');
    // The slate states no aspect, so it takes the interactive's.
    expect(doc).toContain('<slate xml:id="dots-slate-two" surface="canvas"/>');
    expect(doc.split(SCRIPT.trim()).length).toBe(3);
  });

  it("names its files where it is placed in the document", () => {
    const record = { ...dots, attrs: { surface: "div", files: "jsxgraphcore jsxgraph" } };
    const doc = assemble('<plus:interactive ref="dots" width="50%"/>', [record], [library, stylesheet]);
    expect(doc).toContain('platform="javascript" source="jsxgraphcore.js" css="jsxgraph.css" width="50%">');
  });

  it("is valid PreTeXt, for every template", async () => {
    const records = JS_INTERACTIVE_TEMPLATES.map(
      (t): Exercise => ({ ref: `i-${t.id}`, sourceFormat: "javascript", source: t.source, attrs: { ...t.attrs } }),
    );
    const body = records
      .map((r) => `<figure xml:id="fig-${r.ref}"><caption>One.</caption><plus:interactive ref="${r.ref}"/></figure>`)
      .join("\n");
    const loading = { ...dots, attrs: { surface: "div", files: "jsxgraphcore jsxgraph" } };
    const doc = assemble(
      `<p>Intro.</p>\n${body}\n<plus:interactive ref="dots" width="60%" aspect="2:1"/>`,
      [loading, ...records],
      [library, stylesheet],
    );
    expect((await validatePretextDocument(doc)).map((d) => d.message)).toEqual([]);
  });

  it("previews on its own as the bare interactive", () => {
    const doc = assembleExercisePreviewSource(
      "dots",
      { divisions: [], snippets: [], assets: [], exercises: [dots] },
      "",
    );
    expect(doc).toContain('<interactive xml:id="dots"');
    expect(doc).not.toContain("<exercise");
  });

  it("keeps the script in a file of its own in a multi-file project", () => {
    const files = assembleProjectFiles(
      [root('<plus:interactive ref="dots"/>')], "root", "", [], undefined, [], [dots],
    );
    const map = new Map(files.map((f) => [f.path, f.content]));
    expect(map.get("interactives/dots.js")).toBe(SCRIPT.trim());
    expect(map.get("main.ptx")).toContain(
      '<script><xi:include href="interactives/dots.js" parse="text"/></script>',
    );
    expect(map.get("main.ptx")).not.toContain("CDATA");
  });
});

describe("the explorer's lists", () => {
  const drag: Exercise = { ref: "drag", sourceFormat: "doenetml", source: "<p>Hi</p>", attrs: {} };
  const refs = (source: string, group: "exercises" | "interactives", pool: Exercise[] = [dots, quiz, drag]) =>
    buildExerciseGroupView([root(source)], pool, group).map((r) => r.ref);

  it("shows interactives apart from exercises, whatever their variant", () => {
    const source = '<plus:interactive ref="dots"/><plus:exercise ref="quiz"/><plus:exercise ref="gone"/>';
    expect(refs(source, "interactives")).toEqual(["dots", "drag"]);
    expect(refs(source, "exercises")).toEqual(["quiz", "gone"]);
    expect(isInteractive(dots)).toBe(true);
    expect(isInteractive(drag)).toBe(true);
    expect(isJsInteractive(drag)).toBe(false);
    expect(isInteractive(quiz)).toBe(false);
  });

  it("lists a Doenet activity with the exercises too once it is placed as one", () => {
    expect(refs('<plus:interactive ref="drag"/>', "exercises")).toEqual(["quiz"]);
    expect(refs('<plus:project ref="drag"/>', "exercises")).toEqual(["drag", "quiz"]);
    expect(refs('<plus:project ref="drag"/>', "interactives")).toEqual(["drag", "dots"]);
    // Placed both ways, it is one row in each list, knowing both tags.
    const both = '<plus:interactive ref="drag"/>\n<plus:exercise ref="drag"/>';
    expect(refs(both, "exercises")).toEqual(["drag", "quiz"]);
    expect(buildExerciseGroupView([root(both)], [drag], "interactives")[0].placedAs).toEqual(["interactive", "exercise"]);
  });

  it("lists a placeholder with no record by what it asks for", () => {
    const source = '<plus:interactive ref="lost"/><plus:activity ref="gone"/>';
    expect(refs(source, "interactives", [])).toEqual(["lost"]);
    expect(refs(source, "exercises", [])).toEqual(["gone"]);
  });

  it("keeps the files an interactive loads out of Images", () => {
    expect(buildProjectAssetView([], [library, stylesheet, picture]).map((r) => r.ref)).toEqual(["photo"]);
    expect(isSupportFile(picture)).toBe(false);
    // An authored asset has no file, whatever its ref looks like.
    expect(isSupportFile({ fileRef: "lib.js" })).toBe(false);
  });
});
