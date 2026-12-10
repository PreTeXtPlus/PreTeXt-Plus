/**
 * Interactives: the project records PreTeXt runs in a frame of their own,
 * placed in the document with `<plus:interactive ref="…"/>`.
 *
 * An interactive is **a PreTeXt body plus files**. The record's `source` is the
 * inside of its `<interactive>` — slates, their layout, HTML controls,
 * instructions — and the element itself is built at assembly from the record's
 * fields, as a division's and an exercise's are (`wrapInteractive` in
 * sectionUtils): its `ref` as `xml:id` and `label`, its `attrs` as the
 * `<interactive>`'s own attributes (`platform`, `aspect`, `source`, `css`, …).
 * The scripts and stylesheets those attributes name are files of the project
 * (`./files`), each interactive's own in a folder named for it, and edited in
 * the code editor beside the body.
 *
 * That is the shape PreTeXt's own examples have: the body is what the author
 * lays out, the slate ids are the author's (the script finds its slate by id),
 * and the platform is an attribute rather than a different kind of thing. See
 * `docs/interactives-plan.md` for the reading of the sample article behind it.
 *
 * A Doenet activity (`src/doenet/`) is the one interactive that is not a
 * PreTeXt body: its `source` is DoenetML and its slate is generated.
 *
 * An interactive is a kind of its own to the author and to the host (Rails'
 * `Content#kind`), but here it shares the exercise pool: the placeholders that
 * place an exercise are the ones that place an interactive, one namespace of
 * refs, so one pool resolves them, persists them and syncs them. `kind` on the
 * record says which it is.
 */
import type { Exercise } from "../types/editor";
import { interactiveFolder } from "./files";

export * from "./files";

/**
 * Whether a record is an interactive: something PreTeXt runs in a frame of its
 * own, placed bare with `<plus:interactive>`. A Doenet activity is one that may
 * also be *placed* as an exercise (`<plus:exercise>` and the project-likes wrap
 * it); that is the placement's choice, and the record is the same either way.
 * A DoenetML record is an interactive whatever it says: one stored before the
 * kind existed says nothing.
 */
export const isInteractive = (record: Pick<Exercise, "kind" | "sourceFormat"> | undefined | null): boolean =>
  record?.kind === "interactive" || record?.sourceFormat === "doenetml";

/**
 * An interactive the author writes as PreTeXt: its body is edited as text, in
 * the code editor, with its files beside it. Every interactive but a Doenet
 * activity.
 */
export const isAuthoredInteractive = (record: Pick<Exercise, "kind" | "sourceFormat"> | undefined | null): boolean =>
  isInteractive(record) && record?.sourceFormat !== "doenetml";

/**
 * The attributes of an `<interactive>` a record never supplies, whatever its
 * `attrs` hold: the element's two names are the record's ref.
 */
export const INTERACTIVE_UNSTORED_ATTRS: readonly string[] = ["xml:id", "label"];

/** PreTeXt's `interactive/@platform` values an author writes a body for. */
export const INTERACTIVE_PLATFORMS = ["javascript", "jsxgraph", "d3", "geogebra", "sage"] as const;
export type InteractivePlatform = (typeof INTERACTIVE_PLATFORMS)[number];

export const INTERACTIVE_PLATFORM_LABELS: Record<InteractivePlatform, string> = {
  javascript: "JavaScript",
  jsxgraph: "JSXGraph",
  d3: "D3",
  geogebra: "GeoGebra",
  sage: "Sage",
};

/** One file a template starts an interactive with: its name in the folder, and its text. */
export interface InteractiveTemplateFile {
  name: string;
  source: string;
}

/** What a template makes of a new interactive, given the ref it will have. */
export interface InteractiveDraft {
  attrs: Record<string, string>;
  /** The inside of the `<interactive>`. */
  source: string;
  files: InteractiveTemplateFile[];
}

/** One starting point offered when an interactive is created. */
export interface InteractiveTemplate {
  id: string;
  label: string;
  description: string;
  /**
   * The draft for an interactive named `ref`. The slate ids and the file paths
   * are made from the ref, so they are unique in the document from the start;
   * they are the author's from then on, and a later rename of the interactive
   * does not touch the ids. A template's slate has no `aspect` of its own, so
   * it takes the interactive's: the Aspect setting, or a placement's, reshapes
   * it rather than leaving a slate that overflows its frame.
   */
  build: (ref: string) => InteractiveDraft;
}

const lines = (...parts: string[]): string => parts.join("\n");

const CANVAS_SCRIPT = (slateId: string): string => `// The canvas is the slate in this interactive's PreTeXt, found by its id.
const canvas = document.getElementById("${slateId}");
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

const JSXGRAPH_SCRIPT = (slateId: string): string => `// PreTeXt loads JSXGraph for this interactive (its platform is "jsxgraph").
// The board is the slate in the interactive's PreTeXt, found by its id.
const board = JXG.JSXGraph.initBoard("${slateId}", {
  boundingbox: [-5, 5, 5, -5],
  axis: true,
  showCopyright: false,
});

const a = board.create("slider", [[-4, 4], [0, 4], [-3, 1, 3]], { name: "a" });
board.create("functiongraph", [(x) => a.Value() * x * x], { strokeWidth: 2 });
`;

const D3_SCRIPT = (slateId: string): string => `// PreTeXt loads D3 for this interactive (its platform is "d3", version 7).
// The drawing goes in the slate of the interactive's PreTeXt, found by its id.
const box = document.getElementById("${slateId}");
const { width, height } = box.getBoundingClientRect();
// display: block keeps the drawing exactly the slate's size (no gap below it).
const svg = d3.select(box).append("svg")
  .attr("width", width)
  .attr("height", height)
  .style("display", "block");

const r = 10;
const points = d3.range(12).map(() => ({
  x: r + Math.random() * (width - 2 * r),
  y: r + Math.random() * (height - 2 * r),
}));

svg.selectAll("circle")
  .data(points)
  .join("circle")
  .attr("cx", (d) => d.x)
  .attr("cy", (d) => d.y)
  .attr("r", r)
  .attr("fill", "#1d4ed8")
  .call(d3.drag().on("drag", function (event, d) {
    d.x = event.x;
    d.y = event.y;
    d3.select(this).attr("cx", d.x).attr("cy", d.y);
  }));
`;

const BLANK_SCRIPT = `// This script runs on the interactive's own page, after its slates are drawn.
`;

/** The Canvas template around a script of the author's own: what an uploaded `.js` starts as. */
export function canvasInteractiveDraft(ref: string, script?: string): InteractiveDraft {
  const slate = `${ref}-canvas`;
  return {
    attrs: { platform: "javascript", aspect: "2:1", source: `${interactiveFolder(ref)}main.js` },
    source: lines(
      `<slate xml:id="${slate}" surface="canvas"/>`,
      "<instructions>",
      "  <p>Click anywhere to move the point.</p>",
      "</instructions>",
    ),
    files: [{ name: "main.js", source: script ?? CANVAS_SCRIPT(slate) }],
  };
}

export const INTERACTIVE_TEMPLATES: readonly InteractiveTemplate[] = [
  {
    id: "canvas",
    label: "Canvas",
    description: "Draw with plain JavaScript.",
    build: (ref) => canvasInteractiveDraft(ref),
  },
  {
    id: "jsxgraph",
    label: "JSXGraph",
    description: "Graphs and sliders with JSXGraph.",
    build: (ref) => {
      const slate = `${ref}-board`;
      return {
        attrs: { platform: "jsxgraph", aspect: "1:1", source: `${interactiveFolder(ref)}main.js` },
        source: lines(
          `<slate xml:id="${slate}" surface="jsxboard"/>`,
          "<instructions>",
          "  <p>Drag the slider to change the parabola.</p>",
          "</instructions>",
        ),
        files: [{ name: "main.js", source: JSXGRAPH_SCRIPT(slate) }],
      };
    },
  },
  {
    id: "d3",
    label: "D3",
    description: "Drawings and charts with D3.",
    build: (ref) => {
      const slate = `${ref}-chart`;
      return {
        attrs: { platform: "d3", version: "7", aspect: "2:1", source: `${interactiveFolder(ref)}main.js` },
        source: lines(
          `<slate xml:id="${slate}" surface="div"/>`,
          "<instructions>",
          "  <p>Drag the circles.</p>",
          "</instructions>",
        ),
        files: [{ name: "main.js", source: D3_SCRIPT(slate) }],
      };
    },
  },
  {
    id: "blank",
    label: "Blank",
    description: "An empty script, to start from scratch.",
    build: (ref) => ({
      attrs: { platform: "javascript", aspect: "2:1", source: `${interactiveFolder(ref)}main.js` },
      source: `<slate xml:id="${ref}-slate" surface="div"/>`,
      files: [{ name: "main.js", source: BLANK_SCRIPT }],
    }),
  },
];
