/**
 * The live preview shows a generated asset's stored picture wherever the page
 * refers to `generated/<element>/<label>.svg`, under any placement's label.
 */
import { describe, it, expect } from "vitest";
import { generatedImageResolver, rewriteGeneratedImages } from "../generators/previewImages";
import type { Asset } from "../types/editor";

const assets: Asset[] = [
  { ref: "graph", title: "Graph", sourceFormat: "prefigure", url: "/p/external/graph.svg", previewInputDigest: "0123456789abcdef0123" },
  { ref: "graph-two", title: "Graph two", sourceFormat: "prefigure", url: "/p/external/graph-two.svg" },
  { ref: "unrendered", title: "Not yet", sourceFormat: "prefigure" },
  { ref: "photo", title: "Photo", url: "/p/external/photo.png" },
  { ref: "circle", title: "Circle", sourceFormat: "asymptote", url: "/p/external/circle.svg", previewInputDigest: "fedcba9876543210fedc" },
  { ref: "knot", title: "Knot", sourceFormat: "asymptote" },
];
const resolve = generatedImageResolver(assets);

describe("generatedImageResolver", () => {
  it("resolves a plain label, and a placement's qualified one, to the asset's versioned URL", () => {
    expect(resolve("prefigure", "graph")).toBe("/p/external/graph.svg?v=0123456789abcdef");
    expect(resolve("prefigure", "graph-ch3")).toBe("/p/external/graph.svg?v=0123456789abcdef");
  });

  it("prefers the longest ref the label extends", () => {
    expect(resolve("prefigure", "graph-two")).toBe("/p/external/graph-two.svg");
    expect(resolve("prefigure", "graph-two-ch3")).toBe("/p/external/graph-two.svg");
  });

  it("leaves what it cannot place: no stored picture, another element, not a generated asset", () => {
    expect(resolve("prefigure", "unrendered")).toBeUndefined();
    expect(resolve("latex-image", "graph")).toBeUndefined();
    expect(resolve("prefigure", "photo")).toBeUndefined();
  });
});

describe("a picture kept in the page", () => {
  it("is named exactly as it is, since a blob: URL with a query names nothing", () => {
    const kept = generatedImageResolver([
      { id: "b", ref: "kept", title: "", sourceFormat: "prefigure", url: "blob:http://x/1", previewInputDigest: "ab".repeat(32) },
    ]);
    expect(kept("prefigure", "kept")).toBe("blob:http://x/1");
  });
});

describe("a generator the host has locked", () => {
  const locked = generatedImageResolver(
    [{ id: "k", ref: "knot", title: "", sourceFormat: "asymptote", source: "draw();" }],
    { asymptote: { lockedReason: "It's <not> for \"guests\" & needs an account." } },
  );
  const noteIn = (url: string | undefined) => decodeURIComponent(url!.replace("data:image/svg+xml,", ""));

  it("shows the reason where the picture would be, for an asset or a figure typed into the text", () => {
    expect(noteIn(locked("asymptote", "knot"))).toContain("&lt;not> for");
    expect(noteIn(locked("asymptote", "typed-in-place"))).toContain("needs an account.");
    expect(locked("prefigure", "graph")).toBeUndefined();
  });

  it("writes it so no quote or bracket ends the attribute it sits in", () => {
    expect(locked("asymptote", "knot")).not.toMatch(/["'<>&]/);
    const html = '<div class="asymptote-box"><iframe src="generated/asymptote/knot.html" class="asymptote"></iframe></div>';
    expect(rewriteGeneratedImages(html, locked)).toMatch(/^<img src="data:image\/svg\+xml,[^"]+" role="img" class="contained">$/);
  });

  it("still prefers a stored picture", () => {
    const stored = generatedImageResolver(
      [{ id: "k", ref: "knot", title: "", sourceFormat: "asymptote", url: "/knot.svg" }],
      { asymptote: { lockedReason: "Needs an account." } },
    );
    expect(stored("asymptote", "knot")).toBe("/knot.svg");
  });
});

describe("rewriteGeneratedImages", () => {
  it("rewrites the generated paths it can resolve and leaves everything else", () => {
    const html =
      '<img src="generated/prefigure/graph-ch3.svg" alt="x">' +
      '<img src="generated/prefigure/unrendered.svg">' +
      '<img src="external/photo.png">';
    expect(rewriteGeneratedImages(html, resolve)).toBe(
      '<img src="/p/external/graph.svg?v=0123456789abcdef" alt="x">' +
        '<img src="generated/prefigure/unrendered.svg">' +
        '<img src="external/photo.png">',
    );
  });

  // pretext-html puts an Asymptote figure in an iframe onto the .html page asy
  // makes, which the preview never has; its stored picture is that page's SVG.
  it("turns an Asymptote figure's iframe box into an img of the stored picture", () => {
    const html = [
      '<div class="asymptote-box" style="padding-top: 100%">',
      '  <iframe src="generated/asymptote/circle-ch2.html" class="asymptote" title="A unit circle"></iframe>',
      "</div>",
    ].join("\n");
    expect(rewriteGeneratedImages(html, resolve)).toBe(
      '<img src="/p/external/circle.svg?v=fedcba9876543210" role="img" class="contained" alt="A unit circle">',
    );
    // A self-closed iframe, no title.
    expect(
      rewriteGeneratedImages('<div class="asymptote-box"><iframe src="generated/asymptote/circle.html" class="asymptote"/></div>', resolve),
    ).toBe('<img src="/p/external/circle.svg?v=fedcba9876543210" role="img" class="contained">');
  });

  it("leaves an Asymptote figure with no stored picture as it is", () => {
    const html = '<div class="asymptote-box"><iframe src="generated/asymptote/knot.html" class="asymptote"></iframe></div>';
    expect(rewriteGeneratedImages(html, resolve)).toBe(html);
  });
});
