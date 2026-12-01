/**
 * Interactives: the project records PreTeXt runs in a frame of their own. Which
 * variant one is, is its `sourceFormat` ({@link INTERACTIVE_FORMATS}): a Doenet
 * activity (see `src/doenet/`), or a script the author wrote, which is most of
 * this file — a record whose `source` is the script, placed in the document
 * with `<plus:interactive ref="…"/>` as PreTeXt's
 * `<interactive platform="javascript">`. See `docs/interactives-plan.md`.
 *
 * An interactive is a kind of its own to the author and to the host (Rails'
 * `Content#kind`), but here it shares the exercise pool: the placeholders that
 * place an exercise are the ones that place an interactive, one namespace of
 * refs, so one pool resolves them, persists them and syncs them. The explorer
 * lists interactives under Interactives; one placed as an exercise is listed
 * with the exercises too. Its `attrs` are the `<interactive>`'s, plus the
 * {@link JS_INTERACTIVE_OWN_ATTRS} that describe the rest of the element.
 *
 * How large it is drawn is not the record's to say: `width` and `aspect` are
 * written where it is placed (`<plus:interactive ref="…" width="60%"
 * aspect="4:3"/>`), as an image's width is, so one interactive can be placed
 * at different sizes.
 *
 * Anything the script needs beside itself — a library, a stylesheet — is a
 * file asset of the project ({@link isSupportFile}), uploaded and stored as an
 * image is, and named by the record's `files`. Assembly writes those as the
 * interactive's `@source` and `@css`, which PreTeXt reads from the external
 * directory, where every file asset already goes.
 *
 * The script is written into the document — inside the interactive's
 * `<script>`, which PreTeXt puts at the end of the interactive's own page —
 * rather than kept as a file named by `@source`: the document then builds and
 * previews with nothing beside it, and the preview shows the script as typed.
 */
import type { Asset, Exercise } from "../types/editor";

/** What an interactive's script draws on: PreTeXt's `slate/@surface`, or no slate at all. */
export const JS_SURFACES = ["canvas", "div", "svg", "none"] as const;
export type JsSurface = (typeof JS_SURFACES)[number];

export const JS_SURFACE_LABELS: Record<JsSurface, string> = {
  canvas: "Canvas",
  div: "Div (an empty box)",
  svg: "SVG",
  none: "None (the script builds its own page)",
};

/**
 * The entries of a JavaScript interactive's `attrs` that are not attributes of
 * its `<interactive>`: `surface` is its slate's ({@link JsSurface}),
 * `script-type` its `<script>`'s `@type` (`module` for an ES module), and
 * `files` the refs of the file assets loaded before the script
 * ({@link jsInteractiveFileRefs}).
 */
export const JS_INTERACTIVE_OWN_ATTRS: readonly string[] = ["surface", "script-type", "files"];

/**
 * Attributes of the `<interactive>` that a record never supplies, whatever its
 * `attrs` hold: the size belongs to each placement, and `source`/`css` are
 * built from the record's `files`.
 */
export const JS_INTERACTIVE_UNSTORED_ATTRS: readonly string[] = ["platform", "width", "aspect", "source", "css"];

/** The refs of the file assets an interactive loads, in the order it loads them. */
export const jsInteractiveFileRefs = (attrs: Record<string, string> | undefined): string[] =>
  (attrs?.files ?? "").split(/[\s,]+/).filter(Boolean);

/** The extensions of a file an interactive can load: scripts, then stylesheets. */
const SCRIPT_FILE_EXTENSIONS: readonly string[] = ["js", "mjs"];
const STYLE_FILE_EXTENSIONS: readonly string[] = ["css"];

/** What `<input type="file">` offers for a support file. */
export const SUPPORT_FILE_ACCEPT = ".js,.mjs,.css,text/javascript,application/javascript,text/css";

const fileExtension = (asset: Pick<Asset, "extension" | "fileRef">): string =>
  (asset.extension || /\.([^.]+)$/.exec(asset.fileRef ?? "")?.[1] || "").toLowerCase();

/** A file asset that is a stylesheet. */
export const isStyleFile = (asset: Pick<Asset, "isFile" | "extension" | "fileRef">): boolean =>
  !!asset.isFile && STYLE_FILE_EXTENSIONS.includes(fileExtension(asset));

/**
 * A file asset that is not an image but a file an interactive loads — a script
 * or a stylesheet. The explorer keeps these out of Images; an interactive's
 * settings list them.
 */
export const isSupportFile = (asset: Pick<Asset, "isFile" | "extension" | "fileRef">): boolean =>
  !!asset.isFile &&
  (SCRIPT_FILE_EXTENSIONS.includes(fileExtension(asset)) || isStyleFile(asset));

/**
 * The `source` and `css` of an interactive's `<interactive>`: the external
 * filenames of the file assets its record names, scripts in one and
 * stylesheets in the other, each in the order named. `missing` are the refs
 * with no such file in the project.
 */
export function jsInteractiveFiles(
  attrs: Record<string, string> | undefined,
  assets: readonly Asset[],
): { source: string[]; css: string[]; missing: string[] } {
  const out = { source: [] as string[], css: [] as string[], missing: [] as string[] };
  for (const ref of jsInteractiveFileRefs(attrs)) {
    const asset = assets.find((a) => a.ref === ref);
    if (!asset || !isSupportFile(asset) || !asset.fileRef) out.missing.push(ref);
    else (isStyleFile(asset) ? out.css : out.source).push(asset.fileRef);
  }
  return out;
}

/**
 * The source formats that make a record of the exercise pool an interactive
 * rather than an exercise — the variants of an interactive. The host stores
 * such a record as a kind of its own (`interactive`), told from this.
 */
export const INTERACTIVE_FORMATS = ["javascript", "doenetml"] as const;
export type InteractiveFormat = (typeof INTERACTIVE_FORMATS)[number];

/** What each variant is called where an author chooses or reads one. */
export const INTERACTIVE_FORMAT_LABELS: Record<InteractiveFormat, string> = {
  javascript: "JavaScript",
  doenetml: "Doenet activity",
};

/**
 * Whether a record is an interactive: something PreTeXt runs in a frame of its
 * own, placed bare with `<plus:interactive>`. A Doenet activity is one that may
 * also be *placed* as an exercise (`<plus:exercise>` and the project-likes wrap
 * it); that is the placement's choice, and the record is the same either way.
 */
export const isInteractive = (record: Pick<Exercise, "sourceFormat"> | undefined | null): boolean =>
  (INTERACTIVE_FORMATS as readonly string[]).includes(record?.sourceFormat ?? "");

/** An interactive written in JavaScript: the variant edited as text, in the code editor. */
export const isJsInteractive = (record: Pick<Exercise, "sourceFormat"> | undefined | null): boolean =>
  record?.sourceFormat === "javascript";

/** The record's slate surface; a canvas when it names none (or one unknown here). */
export function jsSurface(attrs: Record<string, string> | undefined): JsSurface {
  const surface = attrs?.surface;
  return (JS_SURFACES as readonly string[]).includes(surface ?? "") ? (surface as JsSurface) : "canvas";
}

/** The `xml:id` of the slate — the HTML `id` of the element the script draws on. */
export const jsSlateId = (ref: string): string => `${ref}-slate`;

/** The directory (beside the main file) holding one `.js` file per interactive. */
export const INTERACTIVE_SOURCE_DIR = "interactives";

/** A script as the content of `<script>`: one CDATA section, as {@link toCdata} in sectionUtils. */
export const scriptCdata = (source: string): string =>
  `<![CDATA[${source.replace(/\]\]>/g, "]]]]><![CDATA[>")}]]>`;

/** One starting point offered when an interactive is created. */
export interface JsInteractiveTemplate {
  id: string;
  label: string;
  description: string;
  attrs: Record<string, string>;
  source: string;
}

// The version PreTeXt's own `platform="jsxgraph"` loads.
const JSXGRAPH = "https://cdn.jsdelivr.net/npm/jsxgraph@1.8.0/distrib";
const D3_MODULE = "https://cdn.jsdelivr.net/npm/d3@7/+esm";

const CANVAS_STARTER = `// The canvas PreTeXt makes for this interactive. It is the only canvas on the
// interactive's page, which is a page of its own inside the document.
const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("2d");

function resize() {
  canvas.width = canvas.clientWidth;
  canvas.height = canvas.clientHeight;
}

let point = { x: 0.5, y: 0.5 };

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#1d4ed8";
  ctx.beginPath();
  ctx.arc(point.x * canvas.width, point.y * canvas.height, 12, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = "#111827";
  ctx.font = "16px sans-serif";
  ctx.fillText("Click anywhere to move the point.", 12, 24);
}

canvas.addEventListener("click", (event) => {
  const box = canvas.getBoundingClientRect();
  point = { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  draw();
});

window.addEventListener("resize", () => { resize(); draw(); });
resize();
draw();
`;

const JSXGRAPH_STARTER = `// This script is an ES module (see the settings), so it can import JSXGraph
// from the web. To ship the library with your project instead, upload it
// under Files in the settings and use the global JXG.
import JXG from "${JSXGRAPH}/jsxgraphcore.mjs";

const stylesheet = document.createElement("link");
stylesheet.rel = "stylesheet";
stylesheet.href = "${JSXGRAPH}/jsxgraph.css";
document.head.appendChild(stylesheet);

const box = document.querySelector("div[id$='-slate']");
box.classList.add("jxgbox");

const board = JXG.JSXGraph.initBoard(box.id, {
  boundingbox: [-5, 5, 5, -5],
  axis: true,
  showCopyright: false,
});

const a = board.create("slider", [[-4, 4], [0, 4], [-3, 1, 3]], { name: "a" });
board.create("functiongraph", [(x) => a.Value() * x * x], { strokeWidth: 2 });
`;

const D3_STARTER = `// This script is an ES module (see the settings), so it can import D3 from the
// web. To ship the library with your project instead, upload it under Files
// in the settings and use the global d3.
import * as d3 from "${D3_MODULE}";

const svg = d3.select("svg");
const { width, height } = svg.node().getBoundingClientRect();

const points = d3.range(12).map(() => ({ x: Math.random() * width, y: Math.random() * height }));

svg.selectAll("circle")
  .data(points)
  .join("circle")
  .attr("cx", (d) => d.x)
  .attr("cy", (d) => d.y)
  .attr("r", 10)
  .attr("fill", "#1d4ed8")
  .call(d3.drag().on("drag", function (event, d) {
    d.x = event.x;
    d.y = event.y;
    d3.select(this).attr("cx", d.x).attr("cy", d.y);
  }));
`;

const BLANK_STARTER = `// This script runs at the end of the interactive's own page.
const message = document.createElement("p");
message.textContent = "Hello from JavaScript.";
document.body.appendChild(message);
`;

export const JS_INTERACTIVE_TEMPLATES: readonly JsInteractiveTemplate[] = [
  {
    id: "canvas",
    label: "Canvas",
    description: "Plain JavaScript drawing on an HTML canvas.",
    attrs: { surface: "canvas" },
    source: CANVAS_STARTER,
  },
  {
    id: "jsxgraph",
    label: "JSXGraph",
    description: "A JSXGraph board. The script imports the library from the web.",
    attrs: { surface: "div", "script-type": "module" },
    source: JSXGRAPH_STARTER,
  },
  {
    id: "d3",
    label: "D3",
    description: "D3 drawing in an SVG. The script imports the library from the web.",
    attrs: { surface: "svg", "script-type": "module" },
    source: D3_STARTER,
  },
  {
    id: "blank",
    label: "Blank page",
    description: "No slate: the script builds everything on the page itself.",
    attrs: { surface: "none" },
    source: BLANK_STARTER,
  },
];

/** The attributes an uploaded script starts with: the Canvas template's. */
export const JS_INTERACTIVE_DEFAULT_ATTRS: Readonly<Record<string, string>> = JS_INTERACTIVE_TEMPLATES[0].attrs;
