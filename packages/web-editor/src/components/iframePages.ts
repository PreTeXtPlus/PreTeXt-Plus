/**
 * Showing an interactive's iframe page in the live preview.
 *
 * PreTeXt draws an `<interactive platform="…">` (JSXGraph, GeoGebra, D3, Sage,
 * DoenetML, plain JavaScript) in a page of its own, framed from the document
 * as `<iframe src="<id>-if.html">`. The preview renderer has no file to write
 * that page to, so it returns the pages beside the HTML (`iframePages`), and
 * the iframes in the HTML name files that do not exist.
 *
 * Two steps put them on screen, split so that typing does not reload them:
 *
 * 1. {@link markIframePages}, on the HTML string before it is delivered: each
 *    such iframe loses its `src` — nothing must ever request it — and gains
 *    the page's name and a sandbox. The page's *text* is deliberately kept out
 *    of the HTML, so the live patcher sees an iframe that did not change when
 *    only something around it did, and leaves it running.
 * 2. {@link deliverIframePages}, on the live document after each delivery or
 *    patch: every marked iframe gets its page as `srcdoc`, but only when that
 *    differs from what the same element was last given.
 *
 * **The sandbox is the point.** An iframe page runs JavaScript the author
 * wrote, and in a shared project that is a collaborator's script. The preview
 * is same-origin with the editor, and an unsandboxed `srcdoc` frame inside it
 * would be too — with the session, the project's API and the editor's DOM in
 * reach. `allow-scripts` without `allow-same-origin` gives the page an opaque
 * origin: it runs, and can reach nothing of ours.
 *
 * Nor can it send the editor's tab anywhere. A sandbox without
 * `allow-top-navigation` makes the browser refuse every navigation of the
 * editor or the preview from inside the frame, however the script is written,
 * after a click, by a link or form aimed at `_top`, or from a script fetched
 * at run time (measured in Chromium). That is why this is not done by reading
 * the author's script for `top.location`: a check on the text is undone by
 * `window["to"+"p"]` or a script from elsewhere, and trips on D3's
 * `margin.top`. Every other iframe in the preview is sandboxed too, frames
 * onto another site included ({@link OUTSIDE_FRAME_SANDBOX}): unsandboxed,
 * such a page can navigate the editor's tab once the author clicks inside it.
 *
 * **GeoGebra cannot run there.** Its loader (GWT) starts by writing into a
 * child frame's document, which an opaque origin may not do — measured, not
 * guessed: the applet stays on its loading picture. So an interactive that is
 * nothing but a GeoGebra material (`<interactive geogebra="ID"/>`, by far the
 * usual one) is framed from geogebra.org's own embed page instead, like a
 * Desmos graph: {@link geogebraMaterialUrl}. A GeoGebra interactive with more
 * to it (a local `.ggb`, a script of the author's) still gets its sandboxed
 * page, and will not load until pages can be served from an origin of their
 * own.
 */
import type { IframePages } from "@pretextbook/pretext-html/iframe-pages";
import { rewriteGeneratedImages, type GeneratedImageResolver } from "../generators/previewImages";
import type { ProjectFile } from "../types/editor";

export type { IframePages };

/**
 * The sandbox every iframe page runs in. Never add `allow-same-origin`: with
 * `allow-scripts` beside it the page could remove its own sandbox. A platform
 * that cannot work from an opaque origin needs its pages served from another
 * origin, not a wider sandbox here.
 */
export const IFRAME_PAGE_SANDBOX = "allow-scripts";

/**
 * The sandbox an iframe onto another site runs in: Desmos, YouTube, a
 * GeoGebra material, MyOpenMath, an author's `@iframe="https://…"`. It keeps
 * its own origin, which those services need for their storage and their
 * messages, and that is safe only because the origin is not ours: a frame on
 * another site cannot reach into the preview to take its sandbox off. What it
 * lacks is `allow-top-navigation`. Popups are allowed, so an "Open in Desmos"
 * link works, and escape the sandbox, so the site opens as itself; a popup
 * cannot navigate the editor either (measured).
 */
export const OUTSIDE_FRAME_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation";

/** The attribute a marked iframe carries: the name of the page it shows. */
export const IFRAME_PAGE_ATTRIBUTE = "data-ptx-iframe-page";

/**
 * An iframe's start tag. Quoted values are stepped over whole, as the
 * browser's tokenizer does: PreTeXt leaves a `>` in an attribute unescaped, so
 * `@iframe="https://x.test/?a>b"` must not end the tag early, or the sandbox
 * written after it would land inside the `src`.
 */
const IFRAME_TAG = /<iframe(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

interface Attribute {
  /** Lower case, as the browser reads it. */
  name: string;
  /** Still encoded; undefined for a bare attribute. */
  value?: string;
  /** As written, to be written back unchanged. */
  text: string;
}

function readAttributes(text: string): Attribute[] {
  return Array.from(text.matchAll(ATTRIBUTE), (m) => ({
    name: m[1].toLowerCase(),
    value: m[2] ?? m[3] ?? m[4],
    text: m[0],
  }));
}

function iframeTag(attributes: Attribute[], extra: string): string {
  return `<iframe${attributes.map((attribute) => ` ${attribute.text}`).join("")}${extra}>`;
}

/**
 * The sandbox for an iframe that shows `src` (decoded) rather than a page of
 * the render: {@link OUTSIDE_FRAME_SANDBOX} for a web address on another
 * origin than `baseUrl`'s, else the page sandbox. Anything else would share
 * our origin (a relative path, a `blob:`), or has none worth keeping.
 */
function sandboxFor(src: string | undefined, baseUrl: string | undefined): string {
  if (src === undefined) return IFRAME_PAGE_SANDBOX;
  try {
    const url = new URL(src, baseUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return IFRAME_PAGE_SANDBOX;
    if (baseUrl !== undefined && url.origin === new URL(baseUrl).origin) return IFRAME_PAGE_SANDBOX;
    return OUTSIDE_FRAME_SANDBOX;
  } catch {
    return IFRAME_PAGE_SANDBOX;
  }
}

/**
 * A GeoGebra applet's parameters as PreTeXt writes them when a material id is
 * all there is: no file, no base64, no `appletOnLoad` of the author's.
 */
const GEOGEBRA_MATERIAL_ONLY =
  /_params = \{\s*material_id:"([A-Za-z0-9]+)",\s*width:\d+,\s*height:\d+,?\s*\};/;

/**
 * geogebra.org's embed page for the material `page` shows, when showing that
 * one material is all the page does — else undefined. The embed fits itself
 * to whatever frame it is given, as the applet in PreTeXt's page does.
 */
export function geogebraMaterialUrl(page: string): string | undefined {
  if (!page.includes("deployggb.js")) return undefined;
  if (page.split("new GGBApplet(").length !== 2) return undefined;
  // Anything of the author's beyond the applet: leave it to the sandboxed page.
  const body = page.slice(Math.max(page.indexOf("<body"), 0));
  if ((body.match(/<script\b/g) ?? []).length !== 1) return undefined;
  const id = GEOGEBRA_MATERIAL_ONLY.exec(page)?.[1];
  return id ? `https://www.geogebra.org/material/iframe/id/${id}` : undefined;
}

function decodeAttribute(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function encodeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export interface MarkIframePagesOptions {
  /**
   * The editor page's URL, which the preview's relative URLs resolve against
   * (as {@link PrepareIframePagesOptions.baseUrl}): an iframe onto its origin
   * is not another site, and gets the page sandbox.
   */
  baseUrl?: string;
}

/**
 * `html` with every iframe sandboxed, replacing any sandbox the markup
 * carried. One whose `src` names one of `pages` is marked for
 * {@link deliverIframePages}: the `src` removed, the name moved to
 * {@link IFRAME_PAGE_ATTRIBUTE}, and {@link IFRAME_PAGE_SANDBOX} set — unless
 * the page is a bare GeoGebra material, framed from geogebra.org instead. An
 * iframe onto another site (Desmos, YouTube) keeps its `src` and gets
 * {@link OUTSIDE_FRAME_SANDBOX}; anything else gets the page sandbox.
 */
export function markIframePages(
  html: string,
  pages: IframePages,
  { baseUrl }: MarkIframePagesOptions = {},
): string {
  return html.replace(IFRAME_TAG, (_whole, text: string) => {
    const attributes = readAttributes(text).filter(
      (attribute) => attribute.name !== "sandbox" && attribute.name !== IFRAME_PAGE_ATTRIBUTE,
    );
    // The browser reads the first of a repeated attribute, and so does this.
    const srcValue = attributes.find((attribute) => attribute.name === "src")?.value;
    const src = srcValue === undefined ? undefined : decodeAttribute(srcValue);
    if (src !== undefined && Object.prototype.hasOwnProperty.call(pages, src)) {
      const service = geogebraMaterialUrl(pages[src]);
      if (service) {
        const framed = attributes.map((attribute) =>
          attribute.name === "src" ? { ...attribute, text: `src="${encodeAttribute(service)}"` } : attribute,
        );
        return iframeTag(framed, ` sandbox="${OUTSIDE_FRAME_SANDBOX}"`);
      }
      return iframeTag(
        attributes.filter((attribute) => attribute.name !== "src" && attribute.name !== "srcdoc"),
        ` ${IFRAME_PAGE_ATTRIBUTE}="${encodeAttribute(src)}" sandbox="${IFRAME_PAGE_SANDBOX}"`,
      );
    }
    // A `srcdoc` wins over any `src`, and its document would be ours.
    const sandbox = attributes.some((attribute) => attribute.name === "srcdoc")
      ? IFRAME_PAGE_SANDBOX
      : sandboxFor(src, baseUrl);
    return iframeTag(attributes, ` sandbox="${sandbox}"`);
  });
}

export interface PrepareIframePagesOptions {
  /**
   * What the pages' relative URLs (`external/…`) resolve against. A `srcdoc`
   * frame inherits its embedder's base URL, which here is already the right
   * one; stating it keeps that true wherever the page ends up framed.
   */
  baseUrl?: string;
  /** As for the main page: where a generated asset's stored picture is. */
  generatedImageUrl?: GeneratedImageResolver;
  /**
   * The project's files, to give a page the text of the ones it loads (see
   * {@link inlineProjectFiles}).
   */
  files?: readonly ProjectFile[];
}

const SCRIPT_FROM_EXTERNAL = /<script\b([^>]*?)\ssrc="external\/([^"]+)"([^>]*)>\s*<\/script>/gi;
const STYLESHEET_FROM_EXTERNAL = /<link\b[^>]*?\shref="external\/([^"]+)"[^>]*>/gi;

/**
 * `page` with each script and stylesheet it loads from the external directory
 * written into it, when that is a text file of the project: `<script
 * src="external/dots/main.js">` becomes the script's text, and a stylesheet
 * `<link>` a `<style>`.
 *
 * The preview renders from the editor's own pool, so this is what makes an
 * edit to a file show as it is typed, before anything is saved — the host
 * would serve the text it last stored. A file the project does not hold as
 * text (an upload, a web address, a path nothing has) is left to be fetched.
 * So is whatever a script fetches for itself.
 */
export function inlineProjectFiles(page: string, files: readonly ProjectFile[]): string {
  const text = new Map<string, string>();
  for (const file of files) if (!file.binary) text.set(file.path, file.source);
  if (text.size === 0) return page;
  return page
    .replace(SCRIPT_FROM_EXTERNAL, (whole, before: string, path: string, after: string) => {
      const source = text.get(decodeAttribute(path));
      if (source === undefined) return whole;
      // Text that would end the element early, or open a comment that swallows it.
      const safe = source.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
      return `<script${before}${after} data-ptx-file="${path}">\n${safe}\n</script>`;
    })
    .replace(STYLESHEET_FROM_EXTERNAL, (whole, path: string) => {
      const source = text.get(decodeAttribute(path));
      if (source === undefined || !/\srel="stylesheet"/i.test(whole)) return whole;
      return `<style data-ptx-file="${path}">\n${source.replace(/<\/(style)/gi, "<\\/$1")}\n</style>`;
    });
}

/**
 * The pages as they should be delivered: each with a `<base>`, with its
 * `generated/…` references pointed at the stored pictures, as the main page's
 * are, and with the project's text files it loads written into it. Returns `pages` itself when there is nothing to do, so an unchanged
 * render keeps its identity.
 */
export function prepareIframePages(
  pages: IframePages,
  { baseUrl, generatedImageUrl, files }: PrepareIframePagesOptions = {},
): IframePages {
  const names = Object.keys(pages);
  if (names.length === 0 || (!baseUrl && !generatedImageUrl && !files?.length)) return pages;
  const prepared: IframePages = {};
  for (const name of names) {
    let page = pages[name];
    if (generatedImageUrl) page = rewriteGeneratedImages(page, generatedImageUrl);
    if (files?.length) page = inlineProjectFiles(page, files);
    if (baseUrl) {
      // First thing in the head, so it governs every URL after it. A page
      // with no head (never PreTeXt's) is left to inherit.
      page = page.replace(/<head\b[^>]*>/, (head) => `${head}<base href="${encodeAttribute(baseUrl)}">`);
    }
    prepared[name] = page;
  }
  return prepared;
}

/**
 * What each live iframe was last given, so an unchanged page is not reloaded.
 * Keyed by element: an iframe the patcher replaced is a new element with no
 * entry, and gets its page; one it left alone keeps running.
 */
export type DeliveredIframePages = WeakMap<Element, string>;

/**
 * Give every marked iframe in `doc` its page as `srcdoc`, skipping those that
 * already show exactly that text. An iframe naming a page the render no longer
 * has is left as it is. Returns how many were (re)loaded.
 *
 * The sandbox is reasserted before the page is set, in case anything dropped
 * it: an iframe without one would run the page with the editor's origin.
 */
export function deliverIframePages(
  doc: Document,
  pages: IframePages,
  delivered: DeliveredIframePages,
): number {
  let loaded = 0;
  for (const iframe of Array.from(doc.querySelectorAll(`iframe[${IFRAME_PAGE_ATTRIBUTE}]`))) {
    const name = iframe.getAttribute(IFRAME_PAGE_ATTRIBUTE) ?? "";
    if (!Object.prototype.hasOwnProperty.call(pages, name)) continue;
    const page = pages[name];
    if (delivered.get(iframe) === page) continue;
    if (iframe.getAttribute("sandbox") !== IFRAME_PAGE_SANDBOX) {
      iframe.setAttribute("sandbox", IFRAME_PAGE_SANDBOX);
    }
    iframe.removeAttribute("src");
    iframe.setAttribute("srcdoc", page);
    delivered.set(iframe, page);
    loaded += 1;
  }
  return loaded;
}
