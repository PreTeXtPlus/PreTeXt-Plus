/**
 * The real PreFigure engine (vendor/prefigure in the Rails app, the wasm build
 * this worker loads in the browser) driven through the worker handler with a
 * stub host, so a vendored build that no longer matches the handler's
 * expectations — a renamed export, a changed result shape, a different
 * version — fails here rather than in an author's browser. Skipped when the
 * engine is not vendored.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it, expect, beforeAll } from "vitest";
import {
  handlePrefigureWorkerRequest,
  resetPrefigureEngineForTests,
  type PrefigHostApi,
  type PrefigWasmModule,
} from "../generators/prefigure/worker/handler";
import { PREFIG_WASM_BINARY, PREFIG_WASM_GLUE, PREFIG_WASM_VERSION, type PrefigureWorkerResponse } from "../generators/prefigure/worker/protocol";
import { PREFIGURE_STARTER_SOURCE } from "../generators/prefigure/definition";
import type { BrailleTranslator } from "../generators/prefigure/braille";

const vendor = resolve(__dirname, "../../../../vendor/prefigure");
const glue = resolve(vendor, PREFIG_WASM_GLUE);
const binary = resolve(vendor, PREFIG_WASM_BINARY);

/**
 * What the engine asks for, answered with made-up but well-formed values —
 * except text braille, which goes through the real translator once the worker
 * has handed it over (math braille needs MathJax's MathML, which this stub has not).
 */
const stubHost: PrefigHostApi & { math: string[]; brailleMath: string[]; braille: BrailleTranslator | null } = {
  math: [],
  brailleMath: [],
  braille: null,
  measure_text: (text) => [6 * text.length, 8, 2],
  translate_text(text) {
    if (!this.braille) throw new Error("no braille");
    return this.braille.text(text);
  },
  processMath(expression) {
    this.math.push(expression);
    return '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><text>m</text></svg>';
  },
  processBraille(expression) {
    this.brailleMath.push(expression);
    return "⠭";
  },
  setMacros() {},
  setBraille(braille) {
    this.braille = braille;
  },
};

const run = async (request: Parameters<typeof handlePrefigureWorkerRequest>[0]) => {
  const responses: PrefigureWorkerResponse[] = [];
  await handlePrefigureWorkerRequest(request, (r) => responses.push(r), {
    importGlue: async () => {
      const mod = (await import(/* @vite-ignore */ pathToFileURL(glue).href)) as PrefigWasmModule;
      // Node has no fetch for file URLs: hand the glue the bytes instead of the URL.
      return { ...mod, default: () => mod.default({ module_or_path: readFileSync(binary) }) };
    },
    createHostApi: async () => stubHost,
    importBraille: () => import("../prefigureBraille"),
  });
  return responses;
};

describe.skipIf(!existsSync(binary))("the vendored PreFigure engine", () => {
  beforeAll(async () => {
    resetPrefigureEngineForTests();
    const responses = await run({ type: "load", token: 1, glueUrl: glue, wasmUrl: binary, brailleUrl: "braille.js" });
    expect(responses[responses.length - 1]).toEqual({ type: "loaded", token: 1 });
  });

  it("is the version the worker expects", async () => {
    const mod = (await import(/* @vite-ignore */ pathToFileURL(glue).href)) as PrefigWasmModule;
    expect(mod.version()).toBe(PREFIG_WASM_VERSION);
  });

  it("renders the starter diagram, asking the host to typeset its label", async () => {
    const [response] = await run({ type: "render", token: 2, source: PREFIGURE_STARTER_SOURCE, macros: "" });
    expect(response.type).toBe("rendered");
    if (response.type !== "rendered") return;
    expect(response.svg).toMatch(/^<svg/);
    expect(response.svg).toContain("<path");
    expect(stubHost.math).toContain("(1, f(1))");
  });

  it("applies a color palette named on the diagram", async () => {
    const source = `<diagram dimensions="(300,300)" palette="okabe-ito">
  <coordinates bbox="(-4,-4,4,4)"><line p1="(0,0)" p2="(1,2)" stroke="blue"/></coordinates>
</diagram>`;
    const [response] = await run({ type: "render", token: 5, source, macros: "" });
    expect(response.type).toBe("rendered");
    if (response.type !== "rendered") return;
    expect(response.svg).toContain('stroke="#0072B2"');
    expect(response.svg).not.toContain('stroke="blue"');
  });

  it("renders a tactile diagram, with braille labels", async () => {
    const source = `<diagram dimensions="(300,300)" margins="5">
  <coordinates bbox="(-4,-4,4,4)">
    <axes/>
    <label anchor="(1,1)">the peak</label>
    <label anchor="(-1,-1)"><m>x^2</m></label>
  </coordinates>
</diagram>`;
    const responses = await run({ type: "render", token: 4, source, macros: "", tactile: true });
    const response = responses[responses.length - 1];
    expect(response.type).toBe("rendered");
    if (response.type !== "rendered") return;
    expect(responses).toContainEqual({ type: "progress", token: 4, message: "Loading braille translation…" });
    // "the peak" in contracted UEB: "the" and "ea" are one cell each.
    expect(response.svg).toContain("&#10286;&#10240;&#10255;&#10242;&#10245;"); // ⠮⠀⠏⠂⠅
    expect(stubHost.brailleMath).toContain("x^2");
    expect(stubHost.math).not.toContain("x^2");
  }, 30_000); // Loading the braille tables takes seconds, and more on a busy machine.

  const plot = (reads: string) => `<diagram dimensions="(300,300)" margins="5">
  ${reads}
  <coordinates bbox="(0,0,8,8)">
    <scatter data="iris" x="petal length" y="petal width" filter="('species', 'Iris-setosa')"/>
    <rectangle at="after" lower-left="(5,5)" dimensions="(1,1)"/>
  </coordinates>
</diagram>`;
  const readIris = `<read filename="iris.csv" name="iris" string-columns="['species']"/>`;

  it("plots a data file it asks for", async () => {
    const text = "petal length,petal width,species\n1.4,0.2,Iris-setosa\n1.3,3,Iris-setosa\n4.7,1.4,Iris-versicolor\n";
    const source = plot(readIris);
    const [response] = await run({ type: "render", token: 6, source, macros: "", files: [{ name: "iris.csv", text }] });
    expect(response.type).toBe("rendered");
    if (response.type !== "rendered") return;
    expect(response.svg.match(/<circle/g)).toHaveLength(2);
    expect(response.notes).toBeUndefined();
  });

  it("draws the rest of a diagram whose file is missing, and passes on what it says", async () => {
    const [missing] = await run({ type: "render", token: 7, source: plot(readIris), macros: "" });
    expect(missing).toMatchObject({ type: "rendered", svg: expect.stringContaining("after") });
    if (missing.type !== "rendered") return;
    expect(missing.svg).not.toContain("<circle");
    expect(missing.notes).toContain("Unable to read the data file iris.csv");
    expect(new Set(missing.notes).size).toBe(missing.notes!.length);
  });

  it("says that a build will have what is kept as an upload", async () => {
    const source = plot(readIris);
    const [response] = await run({ type: "render", token: 8, source, macros: "", files: [{ name: "iris.csv" }] });
    expect(response).toMatchObject({
      type: "rendered",
      notes: expect.arrayContaining([
        "iris.csv is left out of this preview. It will be in the diagram when you build.",
      ]),
    });
  });

  it("leaves out a picture, and says that a build will have it", async () => {
    const source = `<diagram dimensions="(300,300)"><coordinates bbox="(0,0,8,8)">
  <image source="photo.png" lower-left="(1,1)" dimensions="(1,1)"><circle center="(0,0)" radius="1"/></image>
  <rectangle at="after" lower-left="(5,5)" dimensions="(1,1)"/>
</coordinates></diagram>`;
    const [response] = await run({ type: "render", token: 9, source, macros: "" });
    expect(response).toMatchObject({
      type: "rendered",
      svg: expect.stringContaining("after"),
      notes: ["photo.png is left out of this preview. It will be in the diagram when you build."],
    });
  });

  it("reports a malformed diagram as the engine's own message", async () => {
    const [response] = await run({ type: "render", token: 3, source: "<diagram", macros: "" });
    expect(response.type).toBe("failed");
    if (response.type === "failed") expect(response.message).not.toBe("");
  });
});
