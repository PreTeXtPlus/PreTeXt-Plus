// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  guardPreviewPage,
  PREVIEW_GUARD_ATTRIBUTE,
  PREVIEW_GUARD_SOURCE,
} from "../components/previewGuard";

const PAGE =
  '<!DOCTYPE html>\n<html lang="en-US">\n<!--* a comment *-->\n' +
  '<head xmlns:og="http://ogp.me/ns#"><title>T</title>' +
  '<script type="module">startMathJax({});</script></head><body><p>Hi</p></body></html>';

describe("guardPreviewPage", () => {
  it("puts the guard first in the head, ahead of every other script", () => {
    const guarded = guardPreviewPage(PAGE);
    const head = guarded.indexOf("<head");
    const guard = guarded.indexOf(`<script ${PREVIEW_GUARD_ATTRIBUTE}`);
    expect(guard).toBeGreaterThan(head);
    expect(guarded.slice(head, guard)).toBe('<head xmlns:og="http://ogp.me/ns#">');
    expect(guard).toBeLessThan(guarded.indexOf("startMathJax"));
    // Nothing else moved.
    expect(guarded.replace(/<script data-ptx-preview-guard="">[\s\S]*?<\/script>/, "")).toBe(PAGE);
  });

  it("guards a page once, however often it is asked", () => {
    const once = guardPreviewPage(PAGE);
    expect(guardPreviewPage(once)).toBe(once);
    expect(once.split(PREVIEW_GUARD_ATTRIBUTE).length).toBe(2);
  });

  it("keeps a doctype first when there is no head to open", () => {
    const guarded = guardPreviewPage("<!DOCTYPE html><p>Hi</p>");
    expect(guarded.startsWith(`<!DOCTYPE html><script ${PREVIEW_GUARD_ATTRIBUTE}`)).toBe(true);
    expect(guardPreviewPage("<p>Hi</p>").startsWith("<script")).toBe(true);
  });

  it("cannot be closed early by its own text", () => {
    // The script's text is written into HTML as is.
    expect(PREVIEW_GUARD_SOURCE).not.toMatch(/<\/script/i);
    expect(PREVIEW_GUARD_SOURCE).not.toContain("<!--");
  });
});

/** Run the guard in this (jsdom) window as a page would. */
function installGuard() {
  (0, eval)(PREVIEW_GUARD_SOURCE);
}

type Loose = Record<string, unknown>;
const win = window as unknown as Loose & { MathJax?: Loose };

describe("the guard in a page", () => {
  // One window for the whole file, and the guard installs once per window —
  // which is itself part of what is being tested.
  installGuard();

  afterEach(() => {
    document.body.innerHTML = "";
  });

  /**
   * Click `selector`; report whether the click got as far as the page. A
   * blocked one must be both cancelled (the browser follows nothing) and
   * stopped short of any handler of the page's own, since MathJax follows its
   * links from one.
   */
  function followed(html: string, selector: string, type = "click"): boolean {
    document.body.innerHTML = html;
    const target = document.querySelector(selector)!;
    let reached = false;
    let cancelledOnArrival = false;
    const listener = (event: Event) => {
      reached = true;
      cancelledOnArrival = event.defaultPrevented;
      // jsdom cannot navigate, and says so on every followed link.
      event.preventDefault();
    };
    target.addEventListener(type, listener);
    const uncancelled = target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    target.removeEventListener(type, listener);
    if (!reached) {
      expect(uncancelled).toBe(false);
      return false;
    }
    expect(cancelledOnArrival).toBe(false);
    return true;
  }

  it("adds the safe extension to a configuration the page sets", () => {
    win.MathJax = { loader: { load: ["input/asciimath"] } };
    expect(win.MathJax).toEqual({ loader: { load: ["input/asciimath", "ui/safe"] } });

    win.MathJax = { tex: { inlineMath: [] } };
    expect(win.MathJax).toEqual({ tex: { inlineMath: [] }, loader: { load: ["ui/safe"] } });
  });

  it("adds it once", () => {
    const config = { loader: { load: ["ui/safe"] } };
    win.MathJax = config;
    win.MathJax = config;
    expect(config.loader.load).toEqual(["ui/safe"]);
  });

  it("adds it again when MathJax takes the name over, in case the page replaced its loader", () => {
    const config: Loose = { loader: { load: ["a"] } };
    win.MathJax = config;
    config.loader = { load: ["b"] };
    // What MathJax's own start-up does with a configuration it finds.
    const library = { version: "4.1.3", _: {}, config: win.MathJax };
    win.MathJax = library;
    expect(win.MathJax).toBe(library);
    expect(config.loader).toEqual({ load: ["b", "ui/safe"] });
    // The library object itself is left alone.
    expect(Object.keys(library)).toEqual(["version", "_", "config"]);
  });

  it("installs once per window", () => {
    const library = { version: "4.1.3", _: {}, config: {} };
    win.MathJax = library;
    installGuard();
    expect(win.MathJax).toBe(library);
  });

  it("stops a link whose address is a script", () => {
    expect(followed('<a href="javascript:alert(1)">x</a>', "a")).toBe(false);
    expect(followed('<a href="vbscript:msgbox(1)">x</a>', "a")).toBe(false);
    expect(followed('<a href="javascript:alert(1)"><b>deep</b></a>', "b")).toBe(false);
    expect(followed('<a href="javascript:alert(1)">x</a>', "a", "auxclick")).toBe(false);
  });

  it("reads the address as a browser would follow it", () => {
    expect(followed('<a href="  JavaScript:alert(1)">x</a>', "a")).toBe(false);
    expect(followed('<a href="java&#9;script:alert(1)">x</a>', "a")).toBe(false);
    expect(followed('<a href="java&#10;script:alert(1)">x</a>', "a")).toBe(false);
    expect(followed('<a href="&#1;javascript:alert(1)">x</a>', "a")).toBe(false);
  });

  it("stops MathJax's own kind of link", () => {
    const math = (href: string) =>
      `<mjx-container><a data-mjx-href="${href}"><mjx-mi>x</mjx-mi></a></mjx-container>`;
    expect(followed(math("javascript:alert(1)"), "mjx-mi")).toBe(false);
    expect(followed(math("https://example.com/"), "mjx-mi")).toBe(true);
  });

  it("stops a link inside a drawing", () => {
    const svg = (attribute: string) =>
      `<svg xmlns:xlink="http://www.w3.org/1999/xlink"><a ${attribute}="javascript:alert(1)"><text>t</text></a></svg>`;
    expect(followed(svg("href"), "text")).toBe(false);
    expect(followed(svg("xlink:href"), "text")).toBe(false);
  });

  it("leaves every other link and click alone", () => {
    expect(followed('<a href="https://example.com/">x</a>', "a")).toBe(true);
    expect(followed('<a href="chapter-2.html#sec">x</a>', "a")).toBe(true);
    expect(followed('<a href="mailto:a@example.com">x</a>', "a")).toBe(true);
    expect(followed('<a href="#javascript:">x</a>', "a")).toBe(true);
    expect(followed('<a href="notes/javascript:intro.html">x</a>', "a")).toBe(true);
    expect(followed("<a>no address</a>", "a")).toBe(true);
    expect(followed("<p>text</p>", "p")).toBe(true);
  });
});
