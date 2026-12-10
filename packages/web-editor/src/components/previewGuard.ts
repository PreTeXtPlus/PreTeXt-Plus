/**
 * Keeping an author's markup from running script in the live preview.
 *
 * The preview page is delivered as `srcdoc`, so it shares the editor's origin:
 * a script running in it has the session, the project's API and the editor's
 * DOM in reach. The source it renders is not always the reader's own — a
 * collaborator's division, a project copied from someone else, one an admin
 * was asked to look at. An interactive's page is kept out of that origin by a
 * sandbox (see `iframePages.ts`); the page around it cannot be sandboxed, since
 * the editor reads and patches its DOM.
 *
 * PreTeXt escapes what an author writes, so markup cannot bring a `<script>`
 * or an event handler with it. A URL is the thing an author *can* write, and a
 * `javascript:` URL is a script that runs where the link is. Two places take
 * one:
 *
 * - **Math.** MathJax's `\href{javascript:…}{x}` turns a formula into a link
 *   that runs the script when clicked — measured: one click read the editor
 *   page's CSRF token. MathJax ships the answer, its `safe` extension, which
 *   drops such a link and leaves an `https:` one alone; the guard loads it
 *   whichever way the page configures MathJax (an article's startup helper, a
 *   slideshow's reveal.js plugin), by adding it to the configuration as the
 *   page sets it and again as MathJax reads it.
 * - **Links.** `<url href="javascript:…">` reaches the page as written. It does
 *   nothing today only because PreTeXt gives the link `target="_blank"`, which
 *   browsers open without an opener and so without our origin — nothing we
 *   decided. The guard cancels the activation of any link whose address is a
 *   script, in math or out of it, so the math rule also holds if the extension
 *   fails to load.
 *
 * It is a script of the page's own, first in its `<head>`, so it is in place
 * before anything can be clicked and covers what is patched in later.
 *
 * A page the host's server builds (the fallback for an engine without
 * WebAssembly JSPI) never passes through the editor: it loads straight into
 * the preview frame. If it comes from the host's own origin it needs the same
 * guard, and the host has to add it — a plain blocking `<script>` running
 * {@link PREVIEW_GUARD_SOURCE}, first in the page's `<head>`. This module is
 * exported as `@pretextbook/web-editor/preview-guard` for that. A sandbox is
 * not a substitute there: PreTeXt's own scripts throw on `localStorage` from
 * an opaque origin (measured).
 */

/** Marks the guard's `<script>`, so a page is never given two. */
export const PREVIEW_GUARD_ATTRIBUTE = "data-ptx-preview-guard";

/**
 * The guard, as the text of a classic script. Plain ES5 on purpose: it is
 * written into a page, not bundled, so nothing may transform it.
 */
export const PREVIEW_GUARD_SOURCE = `(function () {
  if (window.__ptxPreviewGuard) { return; }
  window.__ptxPreviewGuard = true;

  // MathJax: load the "safe" extension, however the page configures it.
  function addSafe(config) {
    if (!config || typeof config !== "object") { return; }
    if (!config.loader || typeof config.loader !== "object") { config.loader = {}; }
    if (!Array.isArray(config.loader.load)) { config.loader.load = []; }
    if (config.loader.load.indexOf("ui/safe") === -1) { config.loader.load.push("ui/safe"); }
  }
  var mathjax = window.MathJax;
  addSafe(mathjax);
  Object.defineProperty(window, "MathJax", {
    configurable: true,
    enumerable: true,
    get: function () { return mathjax; },
    set: function (value) {
      // Either the page's configuration, or MathJax taking over the name and
      // keeping the configuration it found there as "config".
      addSafe(value && value.version ? value.config : value);
      mathjax = value;
    }
  });

  // Links: one whose address is a script goes nowhere.
  var SCRIPT_SCHEMES = { "javascript:": true, "vbscript:": true };
  function isScript(address) {
    if (!address) { return false; }
    try {
      // The browser's own reading of the address, so that "java&#9;script:"
      // and the like are judged as they would be followed.
      return SCRIPT_SCHEMES[new URL(address, document.baseURI).protocol] === true;
    } catch (error) {
      return false;
    }
  }
  function guard(event) {
    var node = event.target;
    if (node && node.nodeType !== 1) { node = node.parentElement; }
    var link = node && node.closest ? node.closest("a, area, [data-mjx-href]") : null;
    if (!link) { return; }
    if (
      isScript(link.getAttribute("href")) ||
      isScript(link.getAttribute("xlink:href")) ||
      isScript(link.getAttribute("data-mjx-href"))
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  window.addEventListener("click", guard, true);
  window.addEventListener("auxclick", guard, true);
})();`;

const GUARD_SCRIPT = `<script ${PREVIEW_GUARD_ATTRIBUTE}="">${PREVIEW_GUARD_SOURCE}</script>`;
const HEAD_TAG = /<head\b[^>]*>/i;
const DOCTYPE = /^\s*<!doctype[^>]*>/i;

/**
 * `html` with the guard as the first thing in its `<head>`, so it runs before
 * any other script of the page. A page that already carries it is returned
 * unchanged.
 */
export function guardPreviewPage(html: string): string {
  if (html.includes(PREVIEW_GUARD_ATTRIBUTE)) return html;
  const head = HEAD_TAG.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + GUARD_SCRIPT + html.slice(at);
  }
  // No `<head>` to open: the parser starts one at the first script it meets.
  // After a doctype, never before it — that would put the page in quirks mode.
  const doctype = DOCTYPE.exec(html);
  const at = doctype ? doctype[0].length : 0;
  return html.slice(0, at) + GUARD_SCRIPT + html.slice(at);
}
