import { describe, it, expect } from "vitest";
import {
  NO_DUPLICATE_SUPPORT,
  canDuplicateAsset,
  canDuplicateDivision,
  canDuplicateExercise,
  copyInteractive,
  copySource,
  copyTitle,
  projectXmlIds,
  renameInText,
} from "../duplicate";
import type { Division } from "../types/sections";
import type { Exercise, ProjectFile } from "../types/editor";

const ALL = {
  division: true,
  snippet: true,
  exercise: true,
  fileAsset: true,
  authoredAsset: true,
  generatedAsset: true,
  uploadedFile: true,
};

const division = (source: string, sourceFormat: Division["sourceFormat"] = "pretext"): Division => ({
  xmlId: "sec",
  title: "Section",
  type: "section",
  sourceFormat,
  source,
});

describe("copySource", () => {
  it("renames the ids the project already uses, and the references to them", () => {
    const source = '<p>See <xref ref="eq"/>.</p><md><mrow xml:id="eq">x</mrow></md><p xml:id="fresh"/>';
    const { source: copied, renamed } = copySource(source, "pretext", new Set(["eq"]), "sec-2");
    expect(renamed).toEqual([{ from: "eq", to: "eq-2" }]);
    expect(copied).toContain('xml:id="eq-2"');
    expect(copied).toContain('<xref ref="eq-2"/>');
    // Unique ids are the author's, and stay.
    expect(copied).toContain('xml:id="fresh"');
  });

  it("keeps an inner id clear of the copy's own ref", () => {
    const { renamed } = copySource('<p xml:id="sec-2"/>', "pretext", new Set(), "sec-2");
    expect(renamed).toEqual([{ from: "sec-2", to: expect.not.stringMatching(/^sec-2$/) }]);
  });

  it("reads an absent format as PreTeXt", () => {
    expect(copySource('<p xml:id="a"/>', undefined, new Set(["a"]), "x").renamed).toHaveLength(1);
  });

  it("copies other formats as they are", () => {
    const prefigure = '<diagram><point xml:id="a" p="(0,0)"/></diagram>';
    expect(copySource(prefigure, "prefigure", new Set(["a"]), "x")).toEqual({ source: prefigure, renamed: [] });
    const latex = "\\begin{equation}\\label{a}x\\end{equation}";
    expect(copySource(latex, "latex", new Set(["a"]), "x")).toEqual({ source: latex, renamed: [] });
  });
});

describe("copyTitle", () => {
  it("marks a title as a copy, and leaves a blank one blank", () => {
    expect(copyTitle("Graph")).toBe("Graph (copy)");
    expect(copyTitle("  ")).toBe("");
    expect(copyTitle(undefined)).toBe("");
  });
});

describe("canDuplicateDivision", () => {
  it("allows a division with no divisions inside it", () => {
    expect(canDuplicateDivision(division('<p>Hi</p><plus:image ref="fig"/>'), false)).toBe(true);
  });

  it("refuses the root", () => {
    expect(canDuplicateDivision(division("<p>Hi</p>"), true)).toBe(false);
  });

  it("refuses a division that places another, even commented out", () => {
    expect(canDuplicateDivision(division('<plus:subsection ref="a"/>'), false)).toBe(false);
    expect(canDuplicateDivision(division('<!-- <plus:subsection ref="a"/> -->'), false)).toBe(false);
    expect(canDuplicateDivision(division("\\plus{subsection}{a}", "latex"), false)).toBe(false);
  });
});

describe("canDuplicateAsset", () => {
  it("asks for the hooks each kind of asset is made with", () => {
    const generated = { ref: "g", title: "G", sourceFormat: "prefigure" as const };
    const file = { ref: "f", title: "F", isFile: true, url: "https://example.com/f.png" };
    const authored = { ref: "a", title: "A" };
    expect(canDuplicateAsset(generated, ALL)).toBe(true);
    expect(canDuplicateAsset(generated, { ...ALL, generatedAsset: false })).toBe(false);
    expect(canDuplicateAsset(file, ALL)).toBe(true);
    expect(canDuplicateAsset({ ...file, url: undefined }, ALL)).toBe(false);
    expect(canDuplicateAsset(authored, ALL)).toBe(true);
    expect(canDuplicateAsset(authored, NO_DUPLICATE_SUPPORT)).toBe(false);
  });
});

describe("projectXmlIds", () => {
  it("holds every ref and every xml:id written in any record", () => {
    const ids = projectXmlIds({
      divisions: [division('<p xml:id="in-div"/>')],
      projectSnippets: [{ ref: "snip", source: "<p xml:id='in-snip'/>" }],
      projectExercises: [{ ref: "ex", source: '<task xml:id="in-ex"/>' }],
      projectAssets: [{ ref: "img", title: "Img" }],
    });
    expect([...ids].sort()).toEqual(["ex", "img", "in-div", "in-ex", "in-snip", "sec", "snip"]);
  });
});

describe("renameInText", () => {
  it("renames whole names only, all in one pass", () => {
    const text = [
      'const canvas = document.getElementById("dots-canvas");',
      "#dots-canvas.active { color: red; }",
      'other("dots-canvas-2", "my-dots-canvas");',
      'fetch("dots/data.json"); fetch("x/dots/data.json");',
    ].join("\n");
    expect(
      renameInText(text, [
        { from: "dots-canvas", to: "dots-canvas-2" },
        { from: "dots/data.json", to: "copy/data.json" },
      ]),
    ).toBe(
      [
        'const canvas = document.getElementById("dots-canvas-2");',
        "#dots-canvas-2.active { color: red; }",
        'other("dots-canvas-2", "my-dots-canvas");',
        'fetch("copy/data.json"); fetch("x/dots/data.json");',
      ].join("\n"),
    );
  });

  it("leaves text alone with nothing to rename, and reads names literally", () => {
    expect(renameInText("a.b axb", [])).toBe("a.b axb");
    expect(renameInText("a.b axb", [{ from: "a.b", to: "c" }])).toBe("c axb");
  });
});

describe("interactives", () => {
  const dots: Exercise = {
    kind: "interactive",
    ref: "dots",
    title: "Dots",
    source: '<slate xml:id="dots-canvas" surface="canvas" source="dots/data.json"/>',
    attrs: { platform: "javascript", aspect: "2:1", source: "lib/shared.js dots/main.js", css: "dots/look.css" },
  };
  const files: ProjectFile[] = [
    { ref: "f1", path: "dots/main.js", source: 'document.getElementById("dots-canvas"); fetch("dots/data.json");' },
    { ref: "f2", path: "dots/look.css", source: "#dots-canvas { border: 1px solid; }" },
    { ref: "f3", path: "dots/data.json", source: "[1, 2]" },
    { ref: "f4", path: "dots/photo.png", source: "", binary: true, url: "/external/dots/photo.png" },
    { ref: "f5", path: "lib/shared.js", source: "// shared" },
    { ref: "f6", path: "dotsy/main.js", source: "// another interactive's" },
  ];

  it("copies every file in the folder, and moves what names them", () => {
    const body = '<slate xml:id="dots-canvas-2" surface="canvas" source="dots/data.json"/>';
    const copy = copyInteractive(dots, body, [{ from: "dots-canvas", to: "dots-canvas-2" }], "dots-2", files);
    expect(copy.source).toBe('<slate xml:id="dots-canvas-2" surface="canvas" source="dots-2/data.json"/>');
    expect(copy.attrs).toEqual({
      platform: "javascript",
      aspect: "2:1",
      source: "lib/shared.js dots-2/main.js",
      css: "dots-2/look.css",
    });
    expect(copy.files.map((f) => [f.original.ref, f.path, f.source])).toEqual([
      ["f3", "dots-2/data.json", "[1, 2]"],
      ["f2", "dots-2/look.css", "#dots-canvas-2 { border: 1px solid; }"],
      ["f1", "dots-2/main.js", 'document.getElementById("dots-canvas-2"); fetch("dots-2/data.json");'],
      ["f4", "dots-2/photo.png", undefined],
    ]);
  });

  it("offers a copy of one holding an upload only when uploads can be copied", () => {
    expect(canDuplicateExercise(dots, files, ALL)).toBe(true);
    expect(canDuplicateExercise(dots, files, { ...ALL, uploadedFile: false })).toBe(false);
    expect(canDuplicateExercise(dots, files.filter((f) => !f.binary), { ...ALL, uploadedFile: false })).toBe(true);
    expect(canDuplicateExercise(dots, files, { ...ALL, exercise: false })).toBe(false);
    const exercise: Exercise = { ref: "ex", source: "<statement/>" };
    expect(canDuplicateExercise(exercise, files, { ...ALL, uploadedFile: false })).toBe(true);
  });
});
