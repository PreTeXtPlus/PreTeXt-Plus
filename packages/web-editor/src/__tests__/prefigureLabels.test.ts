/**
 * The TeX labels of a PreFigure diagram, typeset by the host object the engine is
 * given (`generators/prefigure/worker/compat-api.ts`) with the real MathJax.
 */
import { describe, it, expect } from "vitest";
import { PrefigBrowserApi } from "../generators/prefigure/worker/compat-api";

const api = new PrefigBrowserApi();

describe("a diagram's TeX label", () => {
  // MathJax keeps these outside the main part of its font, and would load them too late.
  it.each(["\\mathbb{R}", "\\mathcal{F}", "\\mathfrak{g}", "\\mathsf{x}"])("can be written with %s", (tex) => {
    const svg = api.processMath(tex);
    expect(svg).toMatch(/<path [^>]*d="[^"]/);
    expect(svg).not.toMatch(/merror|<text/);
  });

  it("has a character that is not in the font as text", () => {
    expect(api.processMath("\\text{Ж}")).toMatch(/<text[^>]*>Ж/);
  });
});
