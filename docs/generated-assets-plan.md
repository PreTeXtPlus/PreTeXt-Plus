# Generated assets

Plan of record for assets whose picture is *computed from source* — PreFigure first,
then TikZ and other `latex-image`s — where the author writes the generator's source in the editor and
watches the picture render, the document carries that source as ordinary PreTeXt, and
builds generate the picture from it like any other PreTeXt asset.

**Status:** decided 2026-10-19, revised 2026-10-27 after three things changed under it:
the Content model (#480), the full build server's own asset cache and `/generate`
route, and the PreFigure maintainer's advice to use the repo's rust-wasm build. The
first version of this plan shipped the browser's picture to the build server with a
`--keep-generated` flag so builds would not rerun the generator; that is gone — the
build server caches generated assets per project itself, so nothing here is a build
input. **The browser render is a preview.** Revised again 2026-10-29: a generated asset
is no longer a kind of its own but an authored asset whose `source_format` is a
generator's (Decision 1). Extended 2026-10-29 with TikZ as the second generator with a
browser preview (Part 7), after a survey of browser TeX engines. Built 2026-10-30, all but
its spike: see "Where the spike stands" in 7.3. Extended 2026-11-10 with Asymptote and
Sage (Part 8), the first generators rendered by the build server's `/generate` rather than
in the browser.

## What exists (2026-10-27)

On the `generated-assets-plan` branch, rebased onto #480's head, verified in a headless
Chromium against the dev server: a PreFigure asset is created from its tab, the wasm
engine starts when the asset opens, the diagram renders with MathJax labels as the
author types, the SVG is stored with the asset and the server reads it as current.

| Part | State |
| --- | --- |
| 1 Rails model / JSON | Done. An `authored_asset` with `source_format: prefigure (3)`; `preview_input_digest`, `render_input`, `preview_current?`, `generated_element` (`Content::GeneratedAssetBehavior`); the picture is the content's one file. |
| 2 registry + assembly | Done. `packages/web-editor/src/generators/`; generated assets always assemble to the source form; `prefigure` is verbatim for ref scanning and code for spell check. |
| 3 create/edit UI | Done. PreFigure tab, generator shown in settings, Replace/Duplicate hidden, Download SVG. |
| 4 browser engine + pane | Done for SVG. PreFigure's `prefig-wasm` (MathJax variant, 1.3 MB) vendored under `vendor/prefigure`, MathJax 4 in the worker with the docinfo `<macros>` in scope. **No tactile/braille**, **no diagcess iframe** (the pane shows the SVG as an image). |
| 4.3 document preview | Done for stored pictures: `generated/:element/:ref.svg` serves the asset's stored picture, which is where pretext-html's `<img>` points. A render not yet stored is not shown there. |
| 5 browser-rendered save | Done, as a multipart PATCH per render (`onAssetOutput`): the SVG as `file` + the digest. |
| 6 `latex-image` via `/generate` | Not started. |
| 7 TikZ | Built. The maintainer tried it in a browser on 2026-10-30 and it worked well; the spike's checks are still owed (7.3). |
| 8 Asymptote, Sage via `/generate` | Built 2026-11-10 for 2D (8.3.1–11). Not yet tried against the real build server: the first end-to-end check in 8.3 is owed. |

## Context

A `Content` that is an asset ([content.rb](../app/models/content.rb)) is one of three things:

| kind | what it is | how it is assembled |
| --- | --- | --- |
| `file_asset` | uploaded bytes | `<image source="ref.ext">`; the bytes land in `assets/ref.ext` |
| `authored_asset`, `source_format: pretext` | raw PreTeXt in `source` (a hand-written `<latex-image>`, say) | `<image>` + the source, verbatim |
| `authored_asset`, a generator's `source_format` (`prefigure`) — a *generated asset* | the generator's input in `source`, plus the picture rendered from it as the file | `<image>` + `wrapSource(source, ref)`: `<prefigure label="ref">…</prefigure>` |

The picture of a generated asset is what the asset list thumbnails, what a peer without
an engine or a reload sees, and the "current / stale" line in the preview pane. The
archive ships nothing for it: the build server generates the asset from the document's
source and keeps it in the project's cache (below).

### PreFigure's wasm engine (2026-10-27)

- **Repo:** <https://github.com/davidaustinm/prefigure>, a monorepo. `packages/prefig-wasm`
  compiles the Rust port (`packages/prefig-rust`) to WebAssembly; the playground offers
  it beside Pyodide. The maintainer's advice is to use it; it tracks the Python package
  (0.8.1), with every handler ported except `<circuit>` (`prefig-rust/PORTING.md`).
- **API** (`prefig-wasm/src/lib.rs`): `default(init)`, `set_host_api(api)`, `version()`,
  `build_from_string("svg" | "tactile", source) → { svg, annotations | null }`. The
  `environment` is fixed to `"pyodide"` (random id prefix, annotations invented when the
  author wrote none); neither matters for a preview.
- **Two variants, one API.** *MathJax* (`pkg-web`, default): the host's `processMath`
  typesets labels — what a real build does too, so labels look alike; 1.3 MB. *RaTeX*
  (`--features ratex`): math rendered in-module, KaTeX-styled, no MathJax; 4.4 MB. We
  vendor the MathJax variant. Both still ask the host for `measure_text` (canvas) and,
  for tactile only, `translate_text`/`processBraille`.
- **Not published.** No npm package, no GitHub release: the playground's CI builds it
  with `wasm-pack` and bundles it. `script/build-prefig-wasm.sh` clones the repo at a
  pinned commit and writes `vendor/prefigure/` (needs `cargo` with the
  `wasm32-unknown-unknown` target and `wasm-pack`; the devcontainer provides both).
  `npm run update:prefigure` moves to the tip of PreFigure's `main`.
- **Macros.** The wasm host path ignores `add_macros`, so the worker puts the docinfo
  `<macros>` in scope itself by prepending them to every expression MathJax typesets
  (`compat-api.ts`). That is why `render_input` includes the macros: they are an input.
- **Licenses:** PreFigure is GPL-3.0; this app is AGPL-3.0.

### The full build server (pretext-plus-build-full, 2026-10-22)

- **Per-project asset cache.** A build names its `project_id` (sent since #478) and the
  server bind-mounts that project's persistent cache over the CLI's `.cache/<type>`
  dirs, so an asset generated by an earlier build is copied, not regenerated.
- **`POST /generate`.** Same archive as `/builds`; runs `pretext generate <types> -t
  <target>` on its own quick queue and returns the CLI's `.cache/` (md5-keyed files),
  harvesting them into the project's cache too. This is the producer for generators
  that cannot run in the browser (Part 6) — a previewed figure is then already cached
  when the full build runs.
- Nothing in this app needs to ship generated files or pass flags; both ideas from the
  first plan are retired.

### How PreTeXt consumes it (unchanged)

- Authored form: `<image><prefigure xmlns="https://prefigure.org" label="ref"><diagram>…</diagram></prefigure></image>`.
  `@label` is the output basename; our `REF_REGEX` is a valid label, so **the asset's
  ref is the label**.
- Annotated diagrams in HTML are not an `<img>`: core emits a `ChemAccess-element` div
  reading `-diagcess.svg` and `-annotations.xml`. Builds make those; the preview does not.

### How PreTeXt builds a `latex-image` (2026-10-29)

- `extract-latex-image.xsl` writes one document per image: `\documentclass[<font-size>]{article}`
  with `geometry`; `\usepackage{amsmath,amssymb}`; the first `<latex-image-preamble>`
  *without `@syntax`*; `\ifdefined\tikzset \tikzset{ampersand replacement = \amp}\fi`; the
  docinfo `<macros>`; then the image's text in `\resizebox{\width}{\height}{…}` on an
  empty page.
- The CLI compiles it with the project's `latex-engine`, **xelatex unless one is set**,
  crops the PDF (pdfCropMargins) and converts it with PyMuPDF, which writes glyphs as
  paths (`individual_latex_image_conversion` in core's `pretext.py`). Under xelatex the
  text font is Latin Modern; math is Computer Modern either way.
- `@label` on `<latex-image>` is the output basename, as for PreFigure
  (`image-source-basename` in pretext-common.xsl); pretext-html refers to
  `generated/latex-image/<label>.svg`.
- Our assembly puts `\usepackage{tikz, pgf}` (`DEFAULT_LATEX_IMAGE_PREAMBLE`) first in that
  preamble for every build, adding the element when there is none.

### TikZ in the browser (surveyed 2026-10-29)

| Engine | What runs | Text in the SVG | Packages | First load | Status |
| --- | --- | --- | --- | --- | --- |
| [mp-tikz-wasm](https://github.com/jmckalex/mp-tikz-wasm) 0.5.0 | pdfTeX 1.40.27 (TeX Live 2025, DVI mode) + dvisvgm 3.4.3, both wasm; real kpathsea | Glyph paths (woff2 optional): self-contained | Any preamble its bundles satisfy: every PGF library, pgfplots, tikz-cd, circuitikz, chemfig, tikz-3dplot, amsmath, mathtools, xcolor… | ≈4.7 MB; ≈60 MB of bundles on the server, fetched per file | LGPL-3.0 library, GPL engines. Created 2026-09-13, seven releases, one author, not on npm |
| [@drgrice1/tikzjax](https://github.com/drgrice1/tikzjax) 1.0.0-beta24 | web2js e-TeX from a frozen memory image (`standalone`, `xcolor[svgnames]`, TikZ preloaded) → DVI → dvi2html | `<text font-family="cmr10">` against BaKoMa webfonts | 171 bundled files: amsmath/amssymb, pgfplots, tikz-cd, tikz-3dplot, xparse, every TikZ library; no circuitikz | ≈6.5 MB (core.dump.gz 5.9 MB) + packages per file | GPL-3.0+. npm 2025-01; repo dependency updates 2026-06. What Labs uses |
| rod2ik/tikzjax, isomorphic-tikzjax | The TikZJax engine | As TikZJax | Adds circuitikz, chemfig | Similar | Forks; worker quirks |
| [rust-tikz](https://github.com/siefkenj/rust-tikzjax) 0.1.0 | The TikZJax engine (`tex.wasm` and `core.dump` byte-identical to node-tikzjax's) inside `wasmi`, an interpreter itself compiled to wasm | `<text font-family="cmr10">`, no fonts embedded | 213 bundled files: amsmath/amssymb, pgfplots, tikz-cd, circuitikz, chemfig, tikz-3dplot; no mathtools | 5.2 MB gzipped, 75 MB uncompressed; the Typst plugin is the only prebuilt wasm | MIT crate, bundled TeX under its own licenses (node-tikzjax is LPPL-1.3c). Jason Siefken; one release, last push 2025-05. Tested 2026-10-30: not viable as it stands |
| BusyTeX, SwiftLaTeX, Siglum + mupdf.js | Full TeX Live → PDF | Via PDF → SVG | Everything | 30–400 MB, or a TeX Live server, or cross-origin isolation for the whole page | Too heavy for a preview |

- **mp-tikz-wasm** claims output byte-identical to native `latex` + `dvisvgm` (its golden
  corpora, the whole PGF manual) and, on Apple silicon, about 120 ms a TikZ figure and
  270 ms a pgfplots axis. It runs in a Web Worker by default, reads files with synchronous
  XHR there, and kills a run that stalls. Its files must keep their names (they are TeX's
  lookups), and its README warns that `\special{dvisvgm:raw …}` puts arbitrary markup in
  the SVG.
- **TikZJax**'s `tikzjax.js` is only a page loader that watches for
  `<script type="text/tikz">`; the worker behind it (`run-tex.js`, exposing
  `load(urlRoot)` and `texify(input, dataset)`) can be driven directly. A file outside the
  bundle, or an option clash with the preloaded `xcolor`, fails the run; adding a file
  means rebuilding against a local TeX Live. A file it does not bundle falls back to
  `fetch(filename)` — any URL the TeX names.
- **rust-tikz** (tested 2026-10-30, running its prebuilt wasm and then the same
  `tex.wasm` and `core.dump` directly, both in Node's V8 on a 2-core container, so the
  ratios matter more than the times). It suits a host with no wasm of its own, like
  Typst; a browser is already a wasm runtime, so the interpreter buys nothing there.
  - *Speed.* `wasmi` costs about 40–60×: axes and a plot 17 s against 0.39 s direct,
    tikz-cd 19 s against 0.44 s, circuitikz 52 s against 0.96 s, pgfplots 69 s against
    1.2 s. Later direct runs were faster (0.27, 0.31, 0.77 and 1.1 s); later rust-tikz
    runs were not. Its times include startup and the SVG; the direct times stop at DVI.
  - *Fonts.* `\textbf`, `\small` and anything under `amsmath` stop with "Metric (TFM)
    file not found", and PreTeXt's image document always loads `amsmath`. The cause is
    the host, not TeX: it must strip the `TeXfonts:` prefix, serve `.tfm` data (as
    TikZJax's host does from dvi2html's table) and report end of file only after a read
    past the end. With those three changes, our 7.1.3 document compiled to DVI in
    0.05–1.2 s: bold, `\mathbb`, font sizes, tikz-cd with `\amp`, pgfplots, circuitikz,
    shadings and patterns. That covers TeX's run only; those pictures were never drawn.
  - *Text.* Math comes out wrong without BaKoMa-encoded fonts, and an `<img>` cannot load
    any: `\alpha` is `®`, `\int` is `R`, `\sum` is `P`, `\infty` is `1`. Read from the
    SVG, not viewed in a browser.
  - *Limits of the engine itself.* The memory image dates from LaTeX 2020-02-02;
    `\usepackage[dvipsnames]{xcolor}` clashes with the preloaded copy, and `mathtools`
    is not bundled. PGF's raw markup reaches the SVG unchanged, so 7.1.4 still applies.
  - *What it would take.* The three host fixes (small), a browser build without `wasmi`
    (medium), glyphs as paths in the SVG (large), and a rebuilt `core.dump` (toolchain
    work). Together they roughly recreate what mp-tikz-wasm claims today.
  - *Not measured.* mp-tikz-wasm itself, and any real browser. The direct figures are for
    node-tikzjax's files, not @drgrice1's build. Those files are about 4.7 MB gzipped
    without the interpreter.

### PreTeXt-Plus-Labs' TikZ applet (2026-10-28)

Steven's "TikZ Image" applet (PreTeXtPlus/PreTeXt-Plus-Labs#1, `src/applets/latex-image/`)
runs TikZJax through its page loader: it puts a `<script type="text/tikz">` in a
container, watches for the SVG or the broken-image placeholder, and reads the TeX
transcript off `console.log`; one compile at a time, 600 ms debounce. A form holds the
environment (`tikzpicture` or `tikzcd`), its options and body, packages from TikZJax's
list, libraries and extra preamble, and emits a `<latex-image label>` plus the `<docinfo>`
preamble the image needs. Export inlines the woff2 faces the SVG names as data URIs and
rasterizes that to a 300 DPI PNG. Worth taking: the TeX error excerpt (the first `!` line
and what follows) and splitting a pasted environment. Not: the page loader, or a preamble
per image — PreTeXt has one per document.

---

## Decisions

1. **A generated asset is an `authored_asset` whose `source_format` is a generator's,
   with one file.** `source` holds the generator's input (for PreFigure the `<diagram>`
   element, never the `<image>`/`<prefigure>` wrapper). The picture is the content's
   single attachment, so `url`, `thumbnail_url`, the asset list, `external/:ref` and
   `Project#full_dup` work unchanged. `attachments_fit_kind` admits it; it must be SVG.
   - *Why `source_format`:* it already means "the language `source` is written in", and
     for divisions and snippets it already decides the editor's language, completions
     and conversion — the same switch a generated asset needs for its preview engine and
     tooling. Divisions set the precedent: `kind: division` plus `division_type` and
     `source_format`, not a kind per division type. Divisions and snippets accept only
     the prose formats; file assets only `pretext`.
   - *Why not a kind per type* (`prefigure_asset`, `tikz_asset`, …): `kind` is the storage
     role (bytes attached or not, how it is assembled); a type change would be a kind
     change, and every kind check would grow. Types are not even one-to-one with PreTeXt
     elements — TikZ is written inside `<latex-image>` — so a future `tikz` format can
     wrap in `<latex-image>` and still get its own preview and completions.
   - *Why not infer it from the source* (`<prefigure>` present ⇒ PreFigure): the format
     decides the preview engine and the editor's tooling, which must not flicker while a
     tag is half typed or switch when one is deleted. It is chosen at creation; changing
     it is a deliberate act (for `pretext` ↔ a generator, wrapping or unwrapping the
     generator's element).

2. **The document always carries the source form.** `transformImageAsset` emits
   `<image>` + `<shortdescription/>` + `wrapSource(source, ref)` for every generated
   asset, for every target, for the preview. A downloaded project is ordinary PreTeXt.

3. **The picture is a preview, with a currency claim.** `preview_input_digest` is the
   sha256 of `render_input` (source + the docinfo elements the generator reads) the
   picture was built from; `preview_current?` compares it to the input as it is now. A
   digest, not a copy, because every use is an equality check: it is fixed-size, it
   rides the collab doc (replicated, append-only) cheaply, and it cannot be mistaken for
   a second source.
   Nothing reads a boolean off the row. A peer who edits the source without an engine
   simply makes the digest mismatch.

4. **Builds regenerate; the build server's cache makes that cheap.** No archive
   shipping, no flags, no CLI change.

5. **The browser engine is PreFigure's wasm build, MathJax variant, in a Web Worker we
   own,** ported from the playground's worker: the glue and binary served by the asset
   pipeline from `app/assets/builds/prefigure/` under digested names (a rebuilt engine
   keeps its filenames, and `/assets` is cached for a year), MathJax 4 bundled in the
   worker, one shared runtime per
   page, started when a generated asset's pane mounts (it is a few megabytes, so no
   "load" button). Never on page load.

6. **The generator abstraction is a registry, like `editorConfigs`.** One
   `AssetGenerator` per generator: id, label, Monaco language, starter source,
   `wrapSource`, `docinfoInputElements`, optional `createRuntime`. Nothing outside the
   registry names a generator.

7. **The picture rides the existing upload pipeline.** `onAssetOutput` sends
   `assets_attributes[0]` with `id`, `file` (the SVG) and `preview_input_digest` through
   `patchProjectAssetUpload`, once per distinct digest, only for a render of the source
   as it is now.

---

## Part 1 — Model (Rails) — done

Migration on `contents`: `preview_input_digest`. `source_format` gains `prefigure: 3`
(additive; integer enums are never renumbered), allowed only on an authored asset.
`Content::GeneratedAssetBehavior`: `ELEMENTS` (format → the element its source is
wrapped in, also its `generated/` directory), `DOCINFO_INPUT_ELEMENTS`
(`prefigure → macros, prefigure-preamble`), `generated_asset?`, `generated_element`,
`render_input`, `docinfo_element_inner` (regex, not Nokogiri, so the browser produces the
same bytes), `preview_current?`, SVG-only validation. JSON carries every asset's
`source_format`, and a generated asset's `preview_input_digest` and `preview_current`.
`GET (*)/generated/:element/:ref.svg` serves the stored picture (Part 4.3). **The render
input is defined twice, in Ruby and TypeScript; one fixture hex pins both**
(`content_test.rb`, `generators.test.ts`).

## Part 2 — Registry and assembly (web-editor) — done

`src/generators/`: `types.ts`, `index.ts` (`generators`, `runtimeFor`), `renderInput.ts`,
`prefigure/definition.ts`. `VERBATIM_SOURCES` and the spell checker's `latexImage` scope
list `prefigure`.

## Part 3 — Creating and editing — done

`NewAssetForm` grows one tab per registry entry → `onCreateGenerated(generator, title)`;
the host persists an `authored_asset` with `source_format` = the generator and its
starter source. In the editor, `Asset.sourceFormat` (`AssetSourceFormat`, apart from the
prose `SourceFormat`) carries it, and `generatorFor(asset.sourceFormat)` is the one test
for a generated asset.
Settings show the generator; Replace and Duplicate are hidden; the preview pane has Download SVG.

## Part 4 — Engine and pane — done for SVG

`prefigure/runtime.ts` (main thread: load once, latest-wins render queue),
`prefigure/worker/` (`protocol.ts` pins the engine's filenames and version;
`handler.ts` imports the glue from the host's URL, `init`s the binary, `set_host_api`;
`compat-api.ts` is the host: MathJax, canvas text metrics, macros). The host bundles
`src/prefigureWorker.ts` as `app/javascript/prefigure_worker.js` and passes
`prefigureWorkerUrl` + `prefigureAssetUrls` (each engine file's digested URL).
`GeneratedAssetPreview.tsx`: stored picture and whether it matches, auto-start,
debounced render, error strip, retry on a failed load or a failed store. `__tests__/prefigureWasm.test.ts` drives the real vendored engine through the
handler with a stub host in Node.

### 4.3 Document preview

The live preview's HTML references `generated/prefigure/<label>.svg`. The editor rewrites
those references to the asset's stored picture, versioned by its digest so a newly
stored picture replaces the old one (`generators/previewImages.ts`); that also covers a
placement's qualified label (`graph-ch3`, see "Ref is label is basename" below), which
nothing else serves. Unrewritten, the srcdoc iframe resolves the path against the editor
page and `ProjectsController#generated_file` answers for the plain label (the not-found
image before the first render). One gap remains: a render not yet stored is not shown
there.

## Part 6 — `latex-image` via `/generate`

A `latex-image` in general cannot run in the browser (TikZ can, Part 7), so it has no
`createRuntime`. A `GenerateAssetJob` builds a one-figure archive with the project's real
docinfo and publication, POSTs `/generate` with `assets=latex-image`, `target=web`, the
`project_id` and a callback, and on success attaches the returned SVG as the asset's
file with `preview_input_digest` computed **at enqueue time** (so a source edit during
the render leaves the result stale rather than wrongly current). `wrapSource` is
`<latex-image label="ref">` around the source escaped as XML text (7.1);
`docinfoInputElements` is `macros` + `latex-image-preamble`. The full build then finds
the figure already in the project's cache. It is a `latex_image` `source_format`; `tikz`
shares its wrapper and uses this job as its server render (7.4). Existing `pretext`
authored assets that are a bare `<latex-image>` can be converted by unwrapping and
setting the format; a rake task or an author's action, not part of this plan.

## Part 7 — TikZ

An `authored_asset` with `source_format: tikz`, wrapped in `<latex-image>`, previewed in
the browser by a TeX engine in a Web Worker. Parts 1–5 carry over unchanged; this is
what is new.

### 7.1 Decisions

1. **`source` is TeX: the text of the `<latex-image>`,** usually one `tikzpicture`.
   `wrapSource` escapes it as XML text (`&`, `<`, `>`) inside
   `<latex-image label="ref">`. PreFigure's source is XML and goes in verbatim; TeX is
   not, and an author typing `x < y` or a `tikzcd` row should not have to write entities.
   The document still carries ordinary PreTeXt, and the locked wrapper lines
   (`generatorWrapperLines`) still show the `<latex-image>` tags around the buffer.
2. **The preamble is the document's.** `DOCINFO_INPUT_ELEMENTS["tikz"]` is
   `macros latex-image-preamble`. Packages and `\usetikzlibrary` lines live in the
   docinfo's `<latex-image-preamble>`, which the DocinfoEditor already edits; the asset
   has no preamble of its own (unlike the Labs applet). When TeX reports a missing library
   or command, the pane can offer to add the line there. A preamble edit makes every TikZ
   asset stale, which is true of the build too.
3. **The browser compiles the document PreTeXt compiles.** The worker builds it:
   `amsmath,amssymb`; `\usepackage{tikz, pgf}` and then the preamble; core's guarded
   `\tikzset{ampersand replacement=\amp}`; the macros; the source. It uses `standalone`
   instead of `article` + crop + `\resizebox`, which gives the same picture with one
   conversion fewer. So the preview fails where the build would (an `&` that wants `\amp`,
   a macro the preamble lacks) and not where it would not. The engine is fixed to pdfTeX,
   never its `auto`, which picks LuaTeX for `\directlua`; a build has no LuaTeX.
   - *`border=2pt`, with dvisvgm's `--bbox=papersize`, not "no border" as first planned.*
     PGF leaves classic arrow tips (`>=latex`, `stealth`) out of its bounding box, so a
     tight page cuts off what core's crop-to-ink keeps (the note in mp-tikz-wasm's
     `figures.js`, which does the same). The preview has a 2pt margin the build does not.
4. **The SVG is sanitized before it is shown or stored.** PGF's SVG driver uses
   `\special{dvisvgm:raw …}`, so TeX can put `<script>`, event handlers and `javascript:`
   links in the SVG, and a collaborator's source compiles in my browser. DOMPurify with
   its SVG profile, keeping only same-document references, runs on the main thread
   (it needs a DOM) before the pane shows the SVG or `onAssetOutput` sends it. `<style>` is
   forbidden as well: of 36 real figures only the one with `fonts: 'woff2'` had one, and
   the worker asks for paths. An `<a>` loses its target and keeps its drawing. The DOM is
   written out with `XMLSerializer`, since DOMPurify's own output is HTML and an `<img>`
   reads the file as XML.
5. **The engine sits behind `GeneratorRuntime` and the worker;** nothing else knows which
   TeX it is, so changing engines (7.3) is a worker change. It runs in-process in our
   worker (`worker: false`) rather than starting its own, which leaves one worker to stop.
   The stall watchdog therefore lives in `workerRuntime.ts`, on the main thread: 20 s with
   no message from the worker (the library's own default), or 120 s in any case, for a
   loop that keeps printing. A stopped worker leaves the status alone, or the pane would
   render the same source and hang again; the next edit starts a new one.
6. **Engine files are served from a versioned directory, not as digested assets.** Either
   engine fetches hundreds of files by name (TeX's own lookups), which a per-file
   `assetUrls` map cannot carry. They live in `public/engines/<engine>-<version>/`
   (gitignored); a new version is a new directory, so long caching is safe. The host
   passes the worker's URL and that base URL (`GeneratorRuntimeOptions` grows an optional
   `baseUrl`), the base URL only once the engine is there; otherwise the pane says live
   rendering isn't available.
   - *`script/fetch-tikz-engine.js` puts it there, not `copy-static-assets.js` as first
     planned.* `npm run build` runs in watch mode all through development and must not
     depend on the network (see the README on journals), and copying 3,700 files on each
     start buys nothing. `bin/setup` runs the script, and `assets:precompile` does on every
     deploy (`lib/tasks/tikz_engine.rake`), failing the deploy if it cannot. Hatchbox builds
     each release in a fresh directory, so that is a download every time.
     `config/tikz_engine.json` is the one pin, read by the script and by Rails.
   - *The deployed copy is 65 MB, not about 60 MB plus the opt-ins.* The default bundles
     less `luatex`; none of the opt-in bundles. `classico` above all, whose licence forbids
     commercial redistribution.

### 7.2 Work

All of this is done but 6, with these notes:

- 3 uncovered that `AssetGenerator.language` was never read, every asset being `"pretext"`
  to the code editor. `EditorLanguage` (`SourceFormat | "tex"`) now reaches `CodeEditor`
  and its menus; everything about records keeps `SourceFormat`. In a TeX buffer Insert is
  disabled, and File offers neither Format PreTeXt nor Clean up LaTeX. The latter was
  offered in every format until now. It also uncovered a bug in the LaTeX Monarch grammar,
  whose `\begin` rule threw on every `\begin{…}` line, in LaTeX divisions too.
- 7.1.2's offer to add a missing library to the preamble is not built; 7.2 did not list it.

1. **Rails.** `source_format` gains `tikz: 4`; `ELEMENTS["tikz"] = "latex-image"`;
   `DOCINFO_INPUT_ELEMENTS["tikz"]`; a TikZ fixture hex beside PreFigure's in
   `content_test.rb` and `generators.test.ts`. `generated_file` and its route already
   accept `latex-image`.
2. **Registry.** `GeneratorId` gains `"tikz"`; `generators/tikz/definition.ts` (label
   "TikZ"; starter: axes, a plotted function, a labelled point, like PreFigure's).
   `VERBATIM_SOURCES` and the spell checker's `latexImage` scope already list
   `latex-image`. The create tab, the settings and Download SVG follow from the registry.
3. **Editor language.** `AssetGenerator.language` is a prose `SourceFormat`, and `latex`
   is LaTeX-flavoured PreTeXt, whose cleanup diagnostics (`\vspace` and friends) and
   conversions are wrong for TikZ. Add a plain TeX language (highlighting, bracket
   matching; TikZ completions later) and widen the type.
4. **Runtime.** Lift the engine-independent half of `prefigure/runtime.ts` (worker
   lifecycle, status and progress, the latest-wins queue) into a helper both use. Widen
   `RenderOptions` from `macros` to the docinfo inputs by element. `src/tikzWorker.ts` is
   bundled as `app/javascript/tikz_worker.js`; host props `tikzWorkerUrl` and the
   engine's base URL are wired like PreFigure's through `editor_controller.js` and
   `editor.jsx`.
5. **Pane.** `GeneratedAssetPreview` already takes any runtime. Add the TeX log under the
   error strip (the excerpt from the first `!` line; the full transcript collapsed) and a
   first-load note (a few megabytes).
6. **Later.** "Convert to TikZ" on a `pretext` authored asset whose source is one bare
   `<latex-image>` (unwrap, unescape, set the format), and back. Part 6's `/generate` as
   "Render on the server" (7.4).

### 7.3 Engine: mp-tikz-wasm, after a spike

Recommendation: **mp-tikz-wasm**, with @drgrice1/tikzjax as the fallback.

- **Any preamble works.** Authors write the preamble freely, and it applies to every TikZ
  asset. With TikZJax, one package outside its 171 files, or a
  `\usepackage[dvipsnames]{xcolor}` clashing with the preloaded one, breaks the preview of
  every TikZ asset in the project.
- **Closest to the build.** Real pdfTeX and dvisvgm from TeX Live 2025; what remains
  different is xelatex's Latin Modern text.
- **Self-contained SVG.** Glyphs are paths, so the stored picture shows the same as an
  `<img>` with no font-inlining step.
- **Smaller first load:** about 4.7 MB against about 6.5 MB.

The risk is its age: six weeks old, one author, not on npm. A pinned release cannot
disappear on us, the picture is a preview (no build depends on it), and 7.1.5 limits a
switch to TikZJax to the worker. Its default bundles add about 60 MB to the deployed
image.

**Spike** (half a day, before 7.2.4), in our own worker:
- Compile the starter, a `tikzcd` with `\amp` and one with `&`, a pgfplots axis, a
  circuitikz figure, and real `latex-image-preamble`s from production projects.
- Measure cold and warm render times in Chromium and Firefox, and the first-load
  transfer.
- Try running it in our worker against letting it start its own (its stall watchdog needs
  a worker it can terminate).
- Compare against the same figures from `pretext generate latex-image`.
- Check that sanitizing keeps shadings, patterns, opacity and clipping, and that TeX can
  read nothing outside the bundle directory.

If it fails: TikZJax, driving `run-tex.js` directly, inlining fonts as Labs does, and
listing the bundled packages in the pane.

#### Where the spike stands (2026-10-30)

The worker was written from the release's `dist/index.js`, `dist/core.js` and type
declarations, without running the engine: code fetched from outside the repo needs the
maintainer's say-so, which that session did not have. The maintainer then tried it in a
browser and it worked well. Nothing below has been measured or checked against it.

Verified without the engine, in Chromium against the dev server, with a stand-in module at
the engine's URL answering from real SVG: the worker bundle starts as an ES module and
imports from `/engines/…`; nothing is fetched before a TikZ asset opens; a render shows,
stores through the upload pipeline and reappears after a reload; the document preview's
`generated/latex-image/<label>.svg` resolves to the stored picture; a failed run shows its
excerpt with lines counted from the source, the log folded and the old picture up; injected
`<script>` and `onload` are gone before showing; a real hang is stopped at about 20 s, is
not retried on its own, and the next edit recovers; with no engine the pane says so.
Sanitizing was checked against the 36 real figures in the release's `guide.html`, drawn
through `<img>` before and after: 35 are pixel-identical (shadings, patterns and clips
among them), and the other is the `woff2` figure, whose `<style>` goes on purpose.
TeX reading outside the bundle was checked by reading the code only: a lazy file exists
only for a manifest entry, so `\input{https://…}` has nothing to fetch.

Still owed, in order:

1. `node script/fetch-tikz-engine.js`, then `RUN_TIKZ_ENGINE=1 npx vitest run tikzEngine` in
   `packages/web-editor`: the figures above and the sandbox, through the worker's handler,
   in Node. It is skipped otherwise, and **has never been run**, so expect to fix it too.
2. The same in a browser: the sync XHR path, cold and warm times in Chromium and Firefox,
   the first-load transfer (Thruster's gzip was assumed, not measured, for `.wasm` and the
   TeX tree), and whether `snapshot: 'auto'` earns its 5.8 MB. Left at the library's
   browser default, `none`.
3. The side-by-side with `pretext generate latex-image`. This container has no TeX Live.
4. Whether `\rotatebox` and `\scalebox` need `\usepackage[dvisvgm]{graphicx}`: under
   graphicx's default dvips driver they are PostScript, which the library skips with a
   warning, and the pane shows warnings nowhere.

rust-tikz is not a third option for the preview: it is TikZJax's engine, 40–60× slower
(see the survey). It did show a simpler form of the fallback, though. A host of about 120
lines ran `tex.wasm` and `core.dump` directly in the 2026-10-30 test, and with file
lookups kept in memory it has no `fetch(filename)`. It would replace `run-tex.js`, but
still needs a DVI-to-SVG step and fonts, and must provide the three host fixes.

### 7.4 The server render

Neither engine is TeX Live as the build runs it. Part 6's `/generate` job serves `tikz`
unchanged (same wrapper) and covers xelatex-only preambles (`fontspec`), packages outside
the bundle and the exact final picture. It is offered when a browser render fails on a
missing file, and as an explicit action.

---

## Part 8 — Asymptote and Sage, rendered by the build server

Two generators no browser runs: `<asymptote>` (the `asy` executable, 2–3 s a figure) and
`<sageplot>` (a Sage process, under a second once the container is up). Parts 1–5 carry
over as they did for TikZ; what is new is a `GeneratorRuntime` whose engine is the full
build server's `/generate`, reached through this app. This is Part 6's design, built for
these two first because TikZ covers the `latex-image` case in the browser.

### 8.1 What the build server does today (read 2026-11-10)

- `POST /generate` (multipart: `archive`, `target` default `web`, `assets` repeatable,
  `project_id`, `callback_url`; bearer token) runs `pretext generate <assets> -t <target>`
  in the warm image on the `generate` queue (its own worker, 1 CPU / 1 GB / 120 s), with
  **no network**: `asy` and `sage` are local, and the warm-image smoke test generates one
  asymptote and one sageplot before an image is promoted.
- The artifact is the CLI's cache, `.cache/<type>/<md5>.<ext>`, listed in `files` on
  `GET /generate/:id` and in the callback; one file is fetched with
  `GET /generate/:id/files/<path>`. With a `project_id` the files are **harvested into
  that project's persistent cache**, which a later `/builds` job for the same `project_id`
  bind-mounts, so the build copies the figure instead of running `asy` or `sage` again.
- For `target=web` (`ASSET_FORMATS["html"]` in the CLI): asymptote makes **`.html`** — for
  a 2D figure, a page whose body is one inline `<svg>` (pretext-html reads
  `html/body/svg:svg` off it for the aspect ratio); for a 3D one, a `<canvas>` with WebGL
  — and sageplot makes **`.svg`** for a 2D plot or `.html` (three.js, from a CDN) for
  `@variant="3d"`, never both, since the extraction writes only the legal combination.
- **The cache key is the md5 of the extracted source file**, which for asymptote is
  `usepackage("amsmath");` + the docinfo `<asymptote-preamble>` + `texpreamble("<macros>")`
  + the body, and for sageplot is the body split at its last line into preamble and plot,
  plus `<plot>.save('<label>.<format>')`. So the key depends on the docinfo for asymptote
  and not for sageplot, and **on the `@label` for sageplot** and not for asymptote
  (extract-sageplot.xsl writes `$filebase` into the file; extract-asymptote.xsl does not).

### 8.2 Decisions

1. **A preview render is the full build's render, so the build never repeats it.** The
   worry that every asset is built twice — once for the pane, once for the build — is
   answered by the build server already: a `/generate` job sent with the `project_id`
   leaves its file in the project's cache, and the build copies it. That holds exactly
   when the extracted source is byte-identical, which is a property of *our archive*: the
   one-figure document must carry the docinfo the full build's document carries, down to
   the byte. It is therefore assembled by the same code (8.3.2), and a test compares the
   two docinfos. The one gap is sageplot under a named placement: `graph-ch3` is a
   different `.sage` file from `graph`, so that copy is a cache miss the build pays for;
   not worth working around (it is one Sage call per extra placement).
2. **The client asks for a render of the source it holds, and stores the result itself.**
   The runtime contract is `render(source, { docinfo }) → RenderResult`, the same as
   PreFigure's and TikZ's, so `GeneratedAssetPreview`, `onAssetOutput`, the digest over
   exactly the source rendered, the collab doc's `previewInputDigest`, Download SVG and the
   document preview's rewrite all work unchanged. The server render is stateless with
   respect to the row: it takes the generator, the ref (which is the label) and the source
   as typed, and renders that against the project's docinfo as it is now. The alternative —
   the job attaching the file to the row itself — saves one upload of the picture and costs
   new plumbing on every side (a second path onto the pool, a server write that peers learn
   of out of band, a digest computed at enqueue from a row that may lag the buffer).
3. **Explicit, not on a debounce.** A browser engine renders a second after typing stops; a
   server render starts a container and occupies the one `generate` worker for seconds, so
   the pane renders on a **Render** button (and Ctrl+Enter while the asset is open, the
   preview's own rebuild key), never on its own, not even for an asset with no picture yet.
   `AssetGenerator` says which with `renderTrigger: "live" | "manual"`; the status line
   says what is on screen and whether it is current, as it does today.
4. **One job per render, one figure per job.** The README's advice: with one asset in the
   archive, the single file under `<element>/` *is* the result, and nothing has to
   recompute the CLI's md5 to find it.
5. **The Rails side is a thin, polled proxy, not a job.** `POST` builds the archive and
   submits it (an upload of a few KB; the build server answers 202 at once), returning a
   poll URL; `GET` relays the build server's status and, on success, fetches the one file
   and returns the picture inline, or the CLI's log on failure. No Solid Queue job, no
   callback, no table: a signed token (`message_verifier`) carries the build server's job
   id, the project id, the element and the extension, so a poll can only read the job the
   project started. A row (history, per-user quotas) can come later if the traffic
   warrants it; `BuildsController` already rate-limits builds per user and this endpoint
   gets the same treatment.
6. **2D first; 3D is its own part.** A 2D asymptote's picture is the `<svg>` taken out of
   its `.html` (Nokogiri, on the server, so the client contract stays "a render is SVG");
   a 2D sageplot's is the `.svg`. Both go through TikZ's `sanitizeSvg` on the main thread
   before they are shown or stored — `asy` writes the SVG from user code too. A 3D figure
   (asymptote with `import three`, `<sageplot variant="3d">`) is an HTML page with
   JavaScript, which an `<img>` cannot show and this app should not serve inline from its
   origin: it needs the stored picture to be allowed to be HTML (`preview_is_svg`, the
   `generated_file` route's `format: "svg"`, `previewImages.ts`'s `.svg` pattern), an
   iframe with a sandbox in the pane and in the document preview, and storage that serves
   `text/html` inline from another origin. Phase 1 renders a 3D source as far as the build
   server will and reports the result it cannot show ("This is a 3D figure; the build
   makes it"), rather than guessing from the source whether it is 3D.
7. **No `attrs` yet.** `@variant` and `@aspect` on `<sageplot>`, `@aspect` on
   `<asymptote>`, belong on the placement or the record, not in the source. Assets have an
   `attrs` column (unused for them so far) — the right home when 3D arrives; until then the
   wrapper writes only `@label`.
8. **The docinfo elements are the ones the extraction reads.** `asymptote` →
   `macros asymptote-preamble`; `sageplot` → none (its render input is the source alone).
   Rails and the registry each pin a fixture hex, as for PreFigure and TikZ.
9. **The editor languages are stand-ins.** Sage is Python: Monaco's built-in `python`
   tokenizer. Asymptote is C-like with no Monaco grammar: a small Monarch grammar of our
   own (`asy` keywords, `//` and `/* */` comments, strings, numbers, brackets) beats
   borrowing `cpp`, which would colour `int`, `string` and `path` but also flag things
   that are fine in Asymptote. Neither gets completions.

### 8.3 Work

1. **Rails model.** `source_format` gains `asymptote: 5, sageplot: 6`; `ELEMENTS` gains
   both (element = format name, which is also the `generated/` directory);
   `DOCINFO_INPUT_ELEMENTS` per 8.2.8; `content_test.rb` flips its "asymptote is invalid"
   assertion to the opposite and adds the two fixture hexes. The JSON partial and
   `generated_file` already serve any element.
2. **The one-figure archive.** `GenerateArchiveBuilder` (or a mode of
   `ProjectArchiveBuilder`): `project.ptx` with one `web` target (`format="html"`, the
   same `generated`/`output-dir` attributes as a real one); the project's publication file
   from `ProjectArchiveBuilder#publication_ptx` (it decides the `generated` directory and
   nothing else the extraction reads, but a real one keeps the key honest); `source/main.ptx`
   from `SourceAssembler` run on a **synthetic payload**: the project's `docinfo`,
   `common_docinfo`, `use_common_docinfo` and `language` as they are, `document_type:
   "article"`, one root division whose body is `<p><plus:image ref="<ref>"/></p>`, and the
   one asset with the source the client sent in place of the row's. That is what makes the
   docinfo — `withDefaultLatexImagePreamble`, the common-docinfo substitution, whatever the
   assembler does next — identical to a build's without a second implementation of any of
   it. `GenerateArchiveBuilderTest` asserts the `<docinfo>` of this document equals the
   `<docinfo>` of `ProjectArchiveBuilder`'s for the same project, and that the `<image>`
   holds `<asymptote label="ref">` with the source as XML text.
3. **`FullBuildServer.post_form(path, fields)`** for multipart, which `FullBuildJob` can
   then use instead of its own `Net::HTTP`; `/generate` is submitted with `archive`,
   `target=web`, `assets=<element>`, `project_id` and no callback.
4. **`AssetRendersController`** under the project, `authorize! :update`, rate-limited like
   builds. `create` takes `source_format`, `ref`, `source`; refuses a format that is not a
   server-rendered generator (`createRuntime` is the editor's word for it; Rails keeps its
   own list, `SERVER_RENDERED_FORMATS`) or a ref that is not one of the project's; builds
   the archive, submits, and answers `{ poll_url }` with the signed token. `show` verifies
   the token, `GET`s the build server's status: `queued`/`started` → `{ status }`;
   `failed` → `{ status: "failed", message, log }`, the log from `log_url` when the tail
   is truncated; `success` → the one `files` entry under `<element>/` with the expected
   extension (`.html` for asymptote, `.svg` for sageplot; none → "no picture", a 3D
   `.html` from sageplot likewise), fetched via `/files/`, asymptote's `<svg>` lifted out
   of the page with Nokogiri (a body with `<canvas>` instead is the 3D case of 8.2.6), and
   `{ status: "success", svg }`. Tests with WebMock against the build server's shapes
   (status JSON, a 2D asymptote `.html`, a failed job's log); the controller never calls
   `SourceAssembler` in tests that do not need it (stub the builder).
5. **Registry.** `GeneratorId` gains `"asymptote" | "sageplot"`; `generators/asymptote/`
   and `generators/sageplot/` definitions: labels "Asymptote" and "Sage"; starters (a unit
   circle with axes and a TeX label; `plot(sin(x), (x, -pi, pi))` with a second curve);
   `wrapSource` escapes `&`, `<`, `>` as TikZ's does (both are code, not XML);
   `docinfoInputElements`; `renderTrigger: "manual"`; `createRuntime` →
   `createServerRuntime`. `generators.test.ts` gets the wraps and the fixture hexes.
6. **`serverRuntime.ts`.** A `GeneratorRuntime` over a host function: `load()` resolves at
   once (status `ready`); `render` is latest-wins like the worker queue's — lift that queue
   out of `workerRuntime.ts` into a shared helper rather than copying it — calls
   `options.render({ generator, ref, source, docinfo })`, runs `finishSvg` (`sanitizeSvg`)
   and resolves a `RenderResult`; a rejection carries the CLI's log as
   `GeneratorRenderError.log`. `GeneratorRuntimeOptions` becomes a union: the worker shape
   it has now, or `{ render }` for a server runtime — a host that passes neither for a
   generator gets today's "Live rendering isn't available here". `RenderOptions` grows
   `onProgress?(message)` so the pane can say "Queued on the build server…" / "Rendering…"
   from the poll; `GeneratorRuntime.progress` stays a load-time thing.
7. **Pane.** `GeneratedAssetPreview` reads `generator.renderTrigger`: `manual` replaces the
   debounce effect with a Render button (disabled while a render is in flight or read-only,
   labelled with the generator), elapsed seconds beside the progress message, and the
   render-overtaken-by-typing rule unchanged. Ctrl+Enter in the asset's editor triggers it
   (`Editors` already owns that key for the preview). The failed-render strip and folded
   log already fit a CLI log. Tests: the button renders and stores; typing does not; a
   failure shows the log.
8. **Editor languages.** `EditorLanguage` gains `"python" | "asymptote"`; `editorConfigs`
   gets `pythonConfig` (Monaco's built-in id, no registration) and `asymptoteConfig`
   (Monarch grammar, `registerMonacoExtensions`); `FORMAT_LABELS`, `snippets.ts`'s
   `BODIES` and `insertContext.ts` follow the `Record<EditorLanguage, …>` types.
   `documentActionMenuEntries.ts` maps any non-prose language to the `pretext` docinfo
   actions the way it maps `tex` today — make that `isProseFormat(language)` rather than
   a second `=== "tex"`. The spell checker's `latexImage` scope gains `asymptote` and
   `sageplot`; `VERBATIM_SOURCES` and `OPAQUE_ELEMENTS` already list both.
9. **Host.** `editor.jsx`'s `generatorRuntimes` gains `asymptote` and `sageplot` entries
   with one `render` function: `POST` to `asset_renders`, then poll `poll_url` every 1.5 s
   (then 3 s after the first 15) until a terminal status, up to the server's 120 s limit
   plus queueing, reporting `onProgress`; resolve the SVG or throw with the log. Both
   entries exist only when the page carries `data-editor-asset-render-url-value`, which
   the view sets only when `FullBuildServer.host` is configured, so a development machine
   without credentials shows the stored picture and the "not available here" line.
10. **Assembly.** `transformImageAsset` already emits `wrapSource` for any generator; the
    `SourceAssemblerTest` gets one case per new generator mirroring the TikZ one (source as
    XML text under the right element).
11. **Docs.** The web-editor `CLAUDE.md`'s "Generated assets" section gains the server
    runtime and `renderTrigger`; this doc's status table; the README's line about what the
    browser renderer cannot generate.

Order: 1 → 2 → 3 → 4 (Rails, testable with WebMock and a real `SourceAssembler`), then
5 → 6 → 7 → 8 (editor, testable in Vitest), then 9 → 10 → 11. First end-to-end check:
a Sage plot rendered from the pane, then a full build of the same project whose log shows
the sageplot copied from the cache rather than generated.

### 8.4 Later

- **3D** (8.2.6): HTML pictures, sandboxed iframes, `attrs` for `@variant`/`@aspect`.
- **TikZ on the server** (7.4) is this runtime with `assets=latex-image`, `.svg` as the
  file, and `renderTrigger: "live"` kept for the browser engine: the pane offers the
  server render as a second button when the browser's fails.
- **Mermaid** is not this shape. For HTML output core emits `<pre class="mermaid">` and
  loads mermaid.js from a CDN in the page, so the document preview already renders it live
  and a build generates nothing for the web; only `pdf`/`latex` run `pretext generate
  mermaid` (to PNG, via mermaid-cli, which the warm image may not have). As a generated
  asset it would be a browser-runtime generator like PreFigure — mermaid.js needs a DOM,
  so an offscreen iframe or the main thread, not a worker — whose stored picture nothing
  in the HTML build references (no `generated/mermaid/<label>.svg` to serve or rewrite),
  the picture serving only the asset list and a build's print output. Worth doing, small,
  and separate from this part.

---

## Open questions

| Question | Blocks | Suggested answer |
| --- | --- | --- |
| Build `vendor/prefigure` from source or take the playground's deploy? | — | From source via `script/build-prefig-wasm.sh` (the devcontainer now has the toolchain); `vendor/prefigure/BUILD` records the commit. |
| MathJax or RaTeX variant? | — | MathJax: labels look like a build's and MathJax is already in the worker. RaTeX drops MathJax (smaller worker bundle, bigger wasm) at the cost of KaTeX-styled labels. |
| Should a docinfo macros edit re-render every PreFigure asset? | — | Only the open one renders; the rest show "source changed" until opened. Fine. |
| Is `diagcess` redistribution acceptable for an annotated preview? | 4 | Load PreTeXt's shipped copy; ask Volker Sorge before vendoring. |
| Should `tryit` get PreFigure? | 4 | Decided: yes, and TikZ (2026-12-31). The picture is kept in the page as a `blob:` URL instead of being saved. Asymptote and Sage can be written there but not drawn, since that needs the build server. |
| Does a literal `&` in a `tikzcd` survive core's `ampersand replacement=\amp`? | — | Not on TikZJax's engine (2026-10-30): "Undefined control sequence" at the `&`, from PGF's matrix code, so the build probably fails too. Confirm in the spike against `pretext generate`. The pane's error already names `\amp` when a failed `tikzcd` has an `&`; Labs' `tikzcd` sample uses `&`. |
| Send Jason Siefken the rust-tikz font fixes? | — | Yes, whichever engine we pick: the three host fixes (see the survey) probably explain the bold limitation in its README. Nothing has been sent yet. |
| Commit the mp-tikz-wasm release, or fetch it at build? | — | Decided: a pinned version with a checksum (`config/tikz_engine.json`), fetched by its own script, not by the build (7.1.6). |
| Load `lmodern` in the preview to match xelatex's text font? | — | Decide from the spike's side-by-side; it is one line in the worker's document. |
| Is a separate `latex_image` format (Part 6) still wanted? | 6 | Only for non-TikZ LaTeX pictures no browser engine runs; `tikz` covers the common case. |
| Should a server render be limited per user, and how? | 8 | Start with `rate_limit` on the controller, as builds are; a table with per-user counts only if the one `generate` worker proves contended. Scaling the worker (`--scale generate-worker=N`) is the build server's knob. |
| Does the warm image's `asy` write 2D output as an inline `<svg>`, as pretext-html expects? | 8 | Check on the first real render; pretext-html's `image[asymptote]` reads `html/body/svg:svg`, so a build would already be degraded if not. |

## Traps

- **`preview_input_digest` is a claim, not a fact.** Compare to `sha256(render_input)` at
  the moment of use; never read a boolean off the row.
- **`render_input` is defined twice, in Ruby and TypeScript.** Pin both to one fixture hex.
  Trim nothing, normalize nothing in one place that the other does not.
- **Macros are an input.** The worker prepends them to every label; a change to them is a
  change to the picture, and the digest says so.
- **Ref is label is basename.** Embedding one asset twice would put the same `@label` in
  the document twice, which PreTeXt reports as an error. Every placement but one names an
  `instance` (`<plus:image ref="graph" instance="ch3"/>`), and assembly qualifies the
  identifiers inside it (`graph-ch3`); the editor flags an unnamed second placement and
  offers a name. The name is written down, not derived from order, so labels never move.
  Builds generate one file per label; the CLI's content-keyed cache makes the copies hits.
- **Assembly is synchronous.** Keep the digest on the pool entry, never hash inside
  `transformImageAsset`.
- **Never auto-load the engine on page load** — only when a generated asset's pane mounts.
- **Esbuild has no code splitting here.** MathJax rides in the worker bundle; the wasm is a
  runtime fetch; neither belongs in `application.js`.
- **`VERBATIM_SOURCES` must include `prefigure`** or a `<plus:` string in a label is
  mis-parsed as a placeholder.
- **The vendored engine and `PREFIG_WASM_VERSION` move together.** The handler warns on
  a mismatch; `prefigureWasm.test.ts` fails on one.
- **TikZ: `wrapSource` escapes; the worker does not.** The buffer is TeX; only the
  document's copy is XML. Escape exactly `&`, `<` and `>`, so converting `pretext` ↔ `tikz`
  round-trips.
- **The docinfo pieces are XML, and the worker needs TeX.** Unescape the preamble and macros
  before compiling; the digest stays over their raw inner text.
- **Core reads the first `<latex-image-preamble>` without `@syntax`; so does
  `docinfoElementInner`.** Both languages have the rule in their regex, and the TikZ fixture
  hex is computed over a docinfo with an `@syntax` one first.
- **The default `\usepackage{tikz, pgf}` is assembly's, not the docinfo's.** The render
  input digests the stored docinfo; the worker adds the line itself, as assembly does for
  builds.
- **No network from TeX.** TikZJax fetches a file it does not bundle by its name as a URL,
  so `\input{https://…}` in a collaborator's source would make every viewer's browser
  fetch it. Remove that fallback if TikZJax is the engine.
- **`TIKZ_BUNDLES` and `config/tikz_engine.json` move together.** The worker fails to start
  on a bundle the fetch script left out; `tikzDocument.test.ts` compares the two.
- **`index.js` under `public/engines` is how Rails knows the engine is there.** A file left
  at that path makes every TikZ asset try to load it.
- **The one-figure archive's docinfo must be the build's docinfo, byte for byte.** The
  build server's cache key is the md5 of the extracted source, and for asymptote that
  includes the `<asymptote-preamble>` and `<macros>`. Assemble it with `SourceAssembler`,
  never by hand; the test that compares the two documents' `<docinfo>` is what keeps a
  preview from being a build the full build then repeats.
- **The one-figure archive must carry every directory its publication file declares.**
  The CLI refuses a project whose declared `external` directory is missing; the first
  render against the real build server failed on exactly that. `GenerateArchiveBuilder`
  writes the brand logo there as `ProjectArchiveBuilder` does.
- **pretext-html embeds an Asymptote figure as an iframe, not an `<img>`.** The page
  refers to `generated/asymptote/<label>.html` inside a `div.asymptote-box`, which the
  `.svg` rewrite never sees; `previewImages.ts` rewrites the whole box to an `<img>` of
  the stored SVG. The first end-to-end test found this: the pane and the full build were
  right and the document preview showed nothing.
- **A sageplot's cache key includes its label.** A placement with an `instance` is a
  different `.sage` file from the preview's; expected, not a bug.
- **A server render is a build-server job per click.** Nothing may trigger it on a
  debounce, on open, or on a docinfo change; `renderTrigger: "manual"` is the rule, and the
  pane's debounce effect must not run for such a generator.
- **An asymptote `.html` is not always a picture.** A 3D figure's page has a `<canvas>`,
  not an `<svg>`; the server reports that rather than storing the page (8.2.6).
