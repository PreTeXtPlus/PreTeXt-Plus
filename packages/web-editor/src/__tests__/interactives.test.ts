/**
 * Interactives: a record whose source is the inside of an `<interactive>`,
 * with the files it loads in a folder of its own (see `src/interactives/`).
 * The assembled document is checked against the real PreTeXt schema.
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
  interactiveWrapperLines,
  wrapExerciseSource,
} from "../sectionUtils";
import {
  INTERACTIVE_TEMPLATES,
  attrsLoadingFile,
  attrsWithFileMoved,
  canvasInteractiveDraft,
  fileLanguage,
  fileOwnerRef,
  filePathProblem,
  fileNameProblem,
  filePathInFolder,
  filesOfInteractive,
  isAuthoredInteractive,
  isInteractive,
  isTextFilePath,
  missingAttrFiles,
  sanitizeFileName,
  uniqueFilePath,
} from "../interactives";
import { inlineProjectFiles } from "../components/iframePages";
import { buildExerciseGroupView } from "../exerciseView";
import type { Exercise, ProjectFile } from "../types/editor";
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

const BODY = [
  '<slate xml:id="dots-canvas" surface="canvas" aspect="2:1"/>',
  "<instructions>",
  "  <p>Click to move the point.</p>",
  "</instructions>",
].join("\n");

const dots: Exercise = {
  kind: "interactive",
  ref: "dots",
  title: "Dots",
  source: BODY,
  attrs: { platform: "javascript", aspect: "2:1", source: "dots/main.js", css: "dots/look.css" },
};

const quiz: Exercise = { ref: "quiz", source: "<statement><p>Q</p></statement>", attrs: {} };
const drag: Exercise = { ref: "drag", sourceFormat: "doenetml", source: "<p>Hi</p>", attrs: {} };

const file = (path: string, source = "", extra: Partial<ProjectFile> = {}): ProjectFile => ({
  ref: `file_${path.replace(/\W/g, "")}`,
  path,
  source,
  ...extra,
});

const root = (source: string): Division => ({
  xmlId: "root",
  type: "article",
  title: "Doc",
  source,
  sourceFormat: "pretext",
});

const assemble = (source: string, exercises: Exercise[] = [dots]) =>
  assembleFullProjectSource([root(source)], "root", "", [], undefined, [], exercises);

describe("what an interactive is", () => {
  it("is told from an exercise by its kind, and a Doenet activity by its format", () => {
    expect(isInteractive(dots)).toBe(true);
    expect(isAuthoredInteractive(dots)).toBe(true);
    expect(isInteractive(drag)).toBe(true);
    expect(isAuthoredInteractive(drag)).toBe(false);
    expect(isInteractive(quiz)).toBe(false);
    expect(isInteractive(undefined)).toBe(false);
  });
});

describe("wrapExerciseSource for an interactive", () => {
  it("builds the element from the record around the body as written", () => {
    expect(wrapExerciseSource(dots, "interactive")).toBe(
      '<interactive xml:id="dots" label="dots" platform="javascript" aspect="2:1" source="dots/main.js" css="dots/look.css">\n' +
        `${BODY}\n` +
        "</interactive>",
    );
  });

  it("names it by its ref whatever its attributes say, and drops blank ones", () => {
    const xml = wrapExerciseSource(
      { ...dots, attrs: { "xml:id": "other", label: "other", platform: "d3", version: "7", css: " " } },
      "interactive",
    );
    expect(xml.split("\n")[0]).toBe('<interactive xml:id="dots" label="dots" platform="d3" version="7">');
  });

  it("is an empty element with no body", () => {
    expect(wrapExerciseSource({ ...dots, source: "  \n", attrs: { platform: "javascript" } }, "interactive")).toBe(
      '<interactive xml:id="dots" label="dots" platform="javascript"/>',
    );
  });

  it("is placed only as an interactive", () => {
    expect(wrapExerciseSource(dots)).toMatch(/^<!-- dots is an interactive/);
    expect(assemble('<plus:exercise ref="dots"/>')).not.toContain("<interactive");
  });

  it("shows the editor the element it draws around the body", () => {
    expect(interactiveWrapperLines(dots)).toEqual({
      before: ['<interactive xml:id="dots" label="dots" platform="javascript" aspect="2:1" source="dots/main.js" css="dots/look.css">'],
      after: ["</interactive>"],
    });
  });
});

describe("assembly", () => {
  it("places the interactive where its placeholder is, slate ids untouched", () => {
    const doc = assemble('<figure xml:id="fig"><caption>Dots.</caption><plus:interactive ref="dots"/></figure>');
    expect(doc).toContain('<slate xml:id="dots-canvas" surface="canvas" aspect="2:1"/>');
    expect(doc).not.toContain("missing");
  });

  it("lets a placement set the width and override the aspect", () => {
    const doc = assemble('<plus:interactive ref="dots" width="60%" aspect="3:1"/>');
    expect(doc).toContain(
      '<interactive xml:id="dots" label="dots" platform="javascript" aspect="3:1" source="dots/main.js" css="dots/look.css" width="60%">',
    );
    // The slate's own aspect is the author's.
    expect(doc).toContain('<slate xml:id="dots-canvas" surface="canvas" aspect="2:1"/>');
  });

  it("expands a placeholder inside the body, as in an exercise", () => {
    const withStatic = { ...dots, source: `${BODY}\n<static><plus:image ref="shot"/></static>` };
    const doc = assembleFullProjectSource(
      [root('<plus:interactive ref="dots"/>')], "root", "",
      [{ ref: "shot", title: "Shot", isFile: true, fileRef: "shot.png" }], undefined, [], [withStatic],
    );
    expect(doc).toContain('<static><image source="shot.png"/></static>');
  });

  it("is valid PreTeXt, for every template", async () => {
    const records = INTERACTIVE_TEMPLATES.map((t): Exercise => {
      const draft = t.build(`i-${t.id}`);
      return { kind: "interactive", ref: `i-${t.id}`, source: draft.source, attrs: draft.attrs };
    });
    const body = records
      .map((r) => `<figure xml:id="fig-${r.ref}"><caption>One.</caption><plus:interactive ref="${r.ref}"/></figure>`)
      .join("\n");
    const doc = assemble(`<p>Intro.</p>\n${body}\n<plus:interactive ref="dots" width="60%"/>`, [dots, ...records]);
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

  it("keeps the body inline in a multi-file project", () => {
    const files = assembleProjectFiles(
      [root('<plus:interactive ref="dots"/>')], "root", "", [], undefined, [], [dots],
    );
    const main = new Map(files.map((f) => [f.path, f.content])).get("main.ptx");
    expect(main).toContain('<slate xml:id="dots-canvas"');
  });
});

describe("templates", () => {
  it("start an interactive with a slate, and a script in its folder that finds the slate by id", () => {
    for (const template of INTERACTIVE_TEMPLATES) {
      const draft = template.build("wave");
      expect(draft.attrs.source).toBe("wave/main.js");
      expect(draft.files.map((f) => f.name)).toEqual(["main.js"]);
      const slateId = /<slate xml:id="([^"]+)"/.exec(draft.source)?.[1];
      expect(slateId).toMatch(/^wave-/);
      if (template.id !== "blank") expect(draft.files[0].source).toContain(`"${slateId}"`);
    }
  });

  it("use PreTeXt's own platforms for JSXGraph and D3, which load the library", () => {
    const platform = (id: string) => INTERACTIVE_TEMPLATES.find((t) => t.id === id)?.build("x").attrs;
    expect(platform("jsxgraph")).toMatchObject({ platform: "jsxgraph" });
    expect(platform("d3")).toMatchObject({ platform: "d3", version: "7" });
    expect(JSON.stringify(INTERACTIVE_TEMPLATES.map((t) => t.build("x")))).not.toContain("http");
  });

  it("take an uploaded script as the canvas template's", () => {
    const draft = canvasInteractiveDraft("spiral", "draw();\n");
    expect(draft.files).toEqual([{ name: "main.js", source: "draw();\n" }]);
    expect(draft.attrs.platform).toBe("javascript");
  });
});

describe("files", () => {
  const files = [file("dots/main.js"), file("dots/look.css"), file("other/main.js"), file("shared.js"), file("dotsy/x.js")];

  it("belong to the interactive whose folder they are in", () => {
    expect(filesOfInteractive("dots", files).map((f) => f.path)).toEqual(["dots/look.css", "dots/main.js"]);
    expect(fileOwnerRef("dots/main.js")).toBe("dots");
    expect(fileOwnerRef("code/austin/figures.js")).toBe("code");
    expect(fileOwnerRef("shared.js")).toBeUndefined();
  });

  it("are text or not, and edited in a language, by their ending", () => {
    expect(["a.js", "a.mjs", "a.css", "a.json", "a.jc"].every(isTextFilePath)).toBe(true);
    expect(["a.ggb", "a.png", "noending"].some(isTextFilePath)).toBe(false);
    expect(fileLanguage("x/a.js")).toBe("javascript");
    expect(fileLanguage("x/a.css")).toBe("css");
    expect(fileLanguage("x/a.json")).toBe("json");
    expect(fileLanguage("x/a.jc")).toBe("raw");
  });

  it("have a path the host will accept", () => {
    expect(filePathProblem("dots/main.js")).toBeNull();
    expect(filePathProblem("code/austin/figures.min.js")).toBeNull();
    for (const bad of ["", "/abs.js", "../up.js", "a/../b.js", "a//b.js", ".hidden", "sp ace.js", "a/"]) {
      expect(filePathProblem(bad)).not.toBeNull();
    }
    expect(sanitizeFileName(" My Script (2).js ")).toBe("My-Script-2.js");
    expect(sanitizeFileName("..secret")).toBe("secret");
    expect(uniqueFilePath("dots/main.js", new Set(["dots/main.js", "dots/main-2.js"]))).toBe("dots/main-3.js");
    expect(uniqueFilePath("dots/new.js", new Set(["dots/main.js"]))).toBe("dots/new.js");
  });

  it("are loaded by the attribute their ending says, once", () => {
    const attrs = { platform: "javascript", source: "https://example.org/lib.js dots/main.js" };
    expect(attrsLoadingFile(attrs, "dots/helpers.js").source).toBe("https://example.org/lib.js dots/main.js dots/helpers.js");
    expect(attrsLoadingFile(attrs, "dots/look.css").css).toBe("dots/look.css");
    expect(attrsLoadingFile(attrs, "dots/main.js")).toBe(attrs);
    expect(attrsLoadingFile(attrs, "dots/data.json")).toBe(attrs);
  });

  it("are followed by the attributes when they move or go", () => {
    const attrs = { source: "lib.js dots/main.js", css: "dots/look.css", preview: "dots/shot.png" };
    expect(attrsWithFileMoved(attrs, "dots/main.js", "spots/main.js").source).toBe("lib.js spots/main.js");
    expect(attrsWithFileMoved(attrs, "dots/look.css")).toEqual({ source: "lib.js dots/main.js", preview: "dots/shot.png" });
    expect(attrsWithFileMoved(attrs, "dots/shot.png", "spots/shot.png").preview).toBe("spots/shot.png");
    expect(attrsWithFileMoved(attrs, "nothing.js")).toEqual(attrs);
  });

  it("are reported when an interactive names one the project lacks", () => {
    expect(missingAttrFiles(dots.attrs, [file("dots/main.js")])).toEqual(["dots/look.css"]);
    expect(missingAttrFiles({ source: "https://example.org/lib.js dots/main.js" }, [file("dots/main.js")])).toEqual([]);
  });
});

describe("the preview's copy of an interactive's page", () => {
  const page =
    '<html><head><link rel="stylesheet" type="text/css" href="external/dots/look.css">' +
    '<script src="https://example.org/lib.js"></script></head><body><canvas id="dots-canvas"></canvas>' +
    '<script src="external/dots/main.js"></script><script src="external/dots/applet.js"></script>' +
    '<script src="external/gone.js"></script></body></html>';
  const pool = [
    file("dots/main.js", 'document.title = "</script><!-- typed -->";'),
    file("dots/look.css", "canvas { border: 1px solid; }"),
    file("dots/applet.js", "", { binary: true }),
  ];

  it("has the project's text files written into it, so an edit shows unsaved", () => {
    const out = inlineProjectFiles(page, pool);
    expect(out).toContain('<style data-ptx-file="dots/look.css">\ncanvas { border: 1px solid; }\n</style>');
    expect(out).toContain('<script data-ptx-file="dots/main.js">\ndocument.title = "<\\/script><\\!-- typed -->";\n</script>');
    expect(out).not.toContain('src="external/dots/main.js"');
  });

  it("leaves an upload, a web address and a file the project lacks to be fetched", () => {
    const out = inlineProjectFiles(page, pool);
    expect(out).toContain('<script src="external/dots/applet.js"></script>');
    expect(out).toContain('<script src="https://example.org/lib.js"></script>');
    expect(out).toContain('<script src="external/gone.js"></script>');
    expect(inlineProjectFiles(page, [])).toBe(page);
  });
});

describe("the explorer's lists", () => {
  const refs = (source: string, group: "exercises" | "interactives", pool: Exercise[] = [dots, quiz, drag]) =>
    buildExerciseGroupView([root(source)], pool, group).map((r) => r.ref);

  it("shows interactives apart from exercises, whatever they are written in", () => {
    const source = '<plus:interactive ref="dots"/><plus:exercise ref="quiz"/><plus:exercise ref="gone"/>';
    expect(refs(source, "interactives")).toEqual(["dots", "drag"]);
    expect(refs(source, "exercises")).toEqual(["quiz", "gone"]);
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
});

describe("fileNameProblem", () => {
  it("refuses a slash in a typed name rather than turning it into a dash", () => {
    expect(fileNameProblem("lib/main.js")).toBe("A file name can't contain /.");
  });

  it("checks the rest as a path would, after sanitizing", () => {
    expect(fileNameProblem("My Script.js")).toBeNull();
    expect(fileNameProblem("")).toBe("A file needs a name.");
  });
});

describe("filePathInFolder", () => {
  it("never stores a slash from the name itself", () => {
    expect(filePathInFolder("dots/", "lib/main.js")).toBe("dots/lib-main.js");
    expect(filePathInFolder("dots/", "../../etc/passwd")).toBe("dots/etc-passwd");
  });

  it("puts a clean name in the folder, and gives nothing for a name with nothing left", () => {
    expect(filePathInFolder("dots/", "main.js")).toBe("dots/main.js");
    expect(filePathInFolder("", "main.js")).toBe("main.js");
    expect(filePathInFolder("dots/", "///")).toBe("");
  });
});
