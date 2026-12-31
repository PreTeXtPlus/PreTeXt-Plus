/**
 * Pointing the live document preview at generated assets' stored pictures.
 *
 * PreTeXt's HTML refers to a generated image as `generated/<element>/<label>.svg`,
 * a file a real build writes and the browser preview never has. The preview
 * page would resolve that against the host page (the Rails host routes the plain
 * `<label>` to the stored picture), but a placement named by an `instance`
 * carries a qualified label (`graph-ch3`, see `qualifyIdentifiers`) nothing
 * serves, and a URL that never changes is one a browser may keep showing after
 * the picture has. So the preview's HTML is rewritten to the asset's own URL,
 * versioned by the digest the picture was rendered from.
 */
import type { Asset } from "../types/editor";
import { generatorFor, generators } from "./index";
import type { GeneratorRuntimeConfigs } from "./types";

/** Resolves a generated image's element and label to a URL, or undefined to leave it. */
export type GeneratedImageResolver = (element: string, label: string) => string | undefined;

const GENERATED_IMAGE_PATH = /(=\s*["'])generated\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\.svg(["'])/g;

/**
 * An Asymptote figure as pretext-html writes it: not an `<img>` but an iframe
 * onto the `.html` page `asy` makes, in a box whose padding keeps the aspect
 * ratio read off that page (`image[asymptote]` in pretext-html.xsl). The
 * preview has no such page — the stored picture is the SVG lifted out of it —
 * so the whole box becomes the `<img>` a sageplot gets. Tolerant of the
 * serializer's whitespace and of a self-closed iframe.
 */
const ASYMPTOTE_BOX =
  /<div class="asymptote-box"[^>]*>\s*<iframe\b([^>]*?)\s*\/?>(?:\s*<\/iframe>)?\s*<\/div>/g;
const ASYMPTOTE_SRC = /\bsrc=["']generated\/asymptote\/([A-Za-z0-9_-]+)\.html["']/;
const IFRAME_TITLE = /\btitle=("[^"]*"|'[^']*')/;

/** `html` with every generated-image reference `resolve` knows replaced by its URL. */
export function rewriteGeneratedImages(html: string, resolve: GeneratedImageResolver): string {
  return html
    .replace(ASYMPTOTE_BOX, (whole, attributes: string) => {
      const label = ASYMPTOTE_SRC.exec(attributes)?.[1];
      const url = label && resolve("asymptote", label);
      if (!url) return whole;
      const title = IFRAME_TITLE.exec(attributes)?.[1];
      return `<img src="${url}" role="img" class="contained"${title ? ` alt=${title}` : ""}>`;
    })
    .replace(GENERATED_IMAGE_PATH, (whole, open: string, element: string, label: string, close: string) => {
      const url = resolve(element, label);
      return url ? `${open}${url}${close}` : whole;
    });
}

const NOTE_LINE_LENGTH = 48;
const NOTE_LINE_HEIGHT = 22;

/**
 * A picture that says `text`, as a `data:` URL, to stand where a figure would.
 * Escaped to sit in an attribute under either kind of quote.
 */
function notePicture(text: string): string {
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + word.length < NOTE_LINE_LENGTH) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const height = (lines.length + 2) * NOTE_LINE_HEIGHT;
  const escape = (line: string) => line.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="${height}" viewBox="0 0 420 ${height}">` +
    `<rect x="1" y="1" width="418" height="${height - 2}" rx="6" fill="#f1f5f9" stroke="#cbd5e1" stroke-dasharray="6 4"/>` +
    `<g font-family="sans-serif" font-size="15" fill="#475569" text-anchor="middle">` +
    lines.map((line, i) => `<text x="210" y="${(i + 1.75) * NOTE_LINE_HEIGHT}">${escape(line)}</text>`).join("") +
    `</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27")}`;
}

/**
 * The resolver for `assets`: the generated asset, wrapped in `element`, whose
 * ref the label is — or which the label extends with `-<instance>`. Refs and
 * instance names may both contain `-`, so the longest such ref wins; the
 * placement check keeps a qualified label from equalling another record's ref,
 * which is what makes that the placement's own record. Only an asset with a
 * stored picture resolves, unless the host has locked its generator
 * (`lockedReason` in `runtimes`): no picture is ever coming, for an asset or
 * for a figure typed into the text, so the reason is shown in its place.
 */
export function generatedImageResolver(
  assets: readonly Asset[],
  runtimes?: GeneratorRuntimeConfigs,
): GeneratedImageResolver {
  const lockedNotes = new Map<string, string>();
  for (const generator of Object.values(generators)) {
    const reason = runtimes?.[generator.id]?.lockedReason;
    if (reason) lockedNotes.set(generator.element, notePicture(reason));
  }
  return (element, label) => {
    let match: Asset | undefined;
    for (const asset of assets) {
      const ref = asset.ref;
      if (!ref || !asset.url || generatorFor(asset.sourceFormat)?.element !== element) continue;
      if (label !== ref && !label.startsWith(`${ref}-`)) continue;
      if (!match || ref.length > (match.ref ?? "").length) match = asset;
    }
    if (!match?.url) return lockedNotes.get(element);
    const digest = match.previewInputDigest;
    // A picture a host keeps in the page is a new blob: URL each time it is
    // rendered, and one names nothing at all with a query on the end.
    if (!digest || match.url.startsWith("blob:")) return match.url;
    return `${match.url}${match.url.includes("?") ? "&" : "?"}v=${digest.slice(0, 16)}`;
  };
}
