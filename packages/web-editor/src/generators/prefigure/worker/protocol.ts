/**
 * Messages between the PreFigure runtime (main thread, `../runtime.ts`) and its
 * worker (`./handler.ts`). Plain data only.
 */

import type { GeneratorWorkerResponse } from "../../workerProtocol";

/**
 * The PreFigure release the vendored engine was built from (`vendor/prefigure`
 * in the Rails app, which `script/build-prefig-wasm.sh` produces). The worker
 * checks the loaded engine reports it, so a stale vendored build is noticed.
 */
export const PREFIG_WASM_VERSION = "0.8.2";

/**
 * The engine's files, keyed so in the host's `assetUrls`: wasm-pack's `--target web` output
 * for the prefigure repo's `packages/prefig-wasm` crate — the JS glue, which
 * loads the binary and exposes `build_from_string`, and the binary itself.
 */
export const PREFIG_WASM_GLUE = "prefig_wasm.js";
export const PREFIG_WASM_BINARY = "prefig_wasm_bg.wasm";

/**
 * Braille translation for tactile output (`@pretextbook/web-editor/prefigure-braille`,
 * bundled by the host), keyed so in `assetUrls` too. Optional: without it a
 * tactile render fails saying so, and visual renders are unaffected.
 */
export const PREFIG_BRAILLE_MODULE = "prefigure_braille.js";

export type PrefigureWorkerRequest =
  | { type: "load"; token: number; glueUrl: string; wasmUrl: string; brailleUrl?: string }
  /**
   * `tactile`: PreFigure's tactile output — braille labels, sized for embossing.
   * `files`: the data files the source reads, by the name it reads them by; one
   * kept as an upload has no `text`.
   */
  | {
      type: "render";
      token: number;
      source: string;
      macros: string;
      tactile?: boolean;
      files?: readonly { name: string; text?: string }[];
    };

export type PrefigureWorkerResponse = GeneratorWorkerResponse;
