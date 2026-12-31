/**
 * The parts of MathJax's font that it loads when a formula first needs them, such
 * as the letters of `\mathbb` and `\mathcal`.
 *
 * MathJax loads them asynchronously, but PreFigure needs each label at once: a label
 * that had to wait was left out of the diagram. So they are bundled. These are
 * the ones for mathematics; the rest are alphabets, several megabytes more. The
 * PreFigure playground does the same (its `src/worker/math-fonts.ts`).
 */
import { mathjax } from "@mathjax/src/mjs/mathjax.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/accents.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/arrows.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/calligraphic.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/double-struck.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/fraktur.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/math.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/monospace.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/sans-serif.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/script.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/shapes.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/symbols.js";
import "@mathjax/mathjax-newcm-font/mjs/svg/dynamic/variants.js";

// Importing a part readies it, so when MathJax asks for one there is nothing left
// to do. A character from any other part is drawn in the browser's own font.
mathjax.asyncLoad = () => {};
mathjax.asyncIsSynchronous = true;
