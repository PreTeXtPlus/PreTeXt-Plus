# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

`@pretextbook/web-editor` is a **React component library** (not a standalone app) that provides an in-browser editor for [PreTeXt](https://pretextbook.org/) documents. It is published to npm and consumed by host applications — the primary export is the `<Editors />` component.

## Commands

```bash
npm install          # Install dependencies
npm run build        # Build the library (dist/)
npm run lint         # ESLint across all TypeScript/TSX files
npm run typecheck    # tsc -b (covers src/, including tests)
npm run test         # Run the Vitest suite once
npm run test:watch   # Vitest in watch mode
npm run test:coverage # Vitest with a v8 coverage report
```

This package has no demo/dev app — its only real consumer, the PreTeXt-Plus
Rails app, bundles this package's source directly via esbuild (see the root
`package.json`'s `build` script), not the `dist/` build. `npm run build`
exists for a future npm-publishing host.

## Testing

Tests run on **Vitest** and live in `src/__tests__/`. `.github/workflows/test.yml` runs lint, typecheck, test, and the library build on every PR.

- Vitest is configured in `vitest.config.ts`, separate from `vite.config.ts` (tests need only the React plugin, not Tailwind or the library rollup settings).
- The default environment is **node**, since most tests cover pure source-manipulation utilities. Component tests opt into a DOM with a `@vitest-environment jsdom` docblock at the top of the file — see `ErrorBoundary.test.tsx`.
- Globals are **off**; import `describe`/`it`/`expect`/`vi` from `vitest` explicitly.
- `src/__tests__/setup.ts` registers the jest-dom matchers and cleans up React trees between tests.
- `tsconfig.build.json` excludes `src/__tests__`, so tests are type-checked but never emitted into `dist/`.

Coverage is concentrated on the source-manipulation layer (`sectionUtils.ts`, `contentConversion.ts`, `xmlUtils.ts`) and `ErrorBoundary`. Tests deliberately pin down the malformed-XML fallbacks and the per-format isolation of `<plus:* ref>` include parsing, since both are easy to regress silently.

There is no demo app for interactive checks — verify changes via the Vitest suite and, for anything the tests can't cover, the PreTeXt-Plus Rails app's editor/tryit pages.

## Architecture

### Main Component: `Editors` (`src/components/Editors.tsx`)

The root component owns all content state and layout. It:

- Holds `EditorContentState` (includes `pretextSource` or `pretextError`)
- Renders a responsive layout: tabs on screens < 800px, resizable split panels on wider screens (via `react-resizable-panels`)
- Fires `onContentChange(value, meta)` to the host app on every edit
- Conditionally renders `LivePreview` (when `onPreviewRebuild` prop is provided) or `VisualEditor`

### Editing Modes

Two source formats are supported: `"pretext"` (XML) and `"latex"`. Markdown is auto-detected on input but is converted to PreTeXt internally. Auto-detection logic lives in `src/contentConversion.ts`.

Two editing structures exist:

- **Document mode**: one contiguous source string
- **Sectioned mode**: source split into sections managed by `useSectionedEditing` hook (`src/components/useSectionedEditing.ts`). The host is responsible for persisting sections individually via `onSectionsChange` and `onSectionChange` callbacks.

Book projects add a chapter layer: the host passes a `chapters` array, and the editor calls `onChapterSelect`, `onChaptersReorder`, `onChapterContentChange`, etc.

### Sub-editors

- **CodeEditor** (`src/components/CodeEditor.tsx`): Monaco Editor with PreTeXt/LaTeX/Markdown syntax highlighting and completions (`src/components/codeEditorCompletions.ts`)
- **Editor menus** (`TopBar.tsx`, `CodeEditorMenu.tsx`, `MenuDropdown.tsx`, `documentActionMenuEntries.ts`, `editorCommands.ts`, `editorConfigs/snippets.ts`): `TopBar` is the unified ~64px top bar — logo, a title row (with the host-reported `saveStatus`, see `SaveStatusIndicator.tsx`), a File/Edit/Insert/Tools menubar, and the host's optional `primaryAction` button before its account area (`CodeEditorMenu` rendered with a `File` `leadingMenus` entry and `showDocumentActionsInTools={false}`). `CodeEditor` no longer renders its own toolbar; it reports the Monaco-derived reactive state (`canUndo`/`canRedo`/`hasSelection`/the clipboard-select-all-insert actions/find-in-file status) up to `Editors` via `onMenuStateChange`, which `TopBar` renders from. Every format gets the same Edit/Insert/Tools shape — only contents differ — with the format-specific document actions (Format PreTeXt, Import, Clean up LaTeX, Document Settings, New Asset, New Snippet, Display Full Source) built once by `buildDocumentActionEntries` in `documentActionMenuEntries.ts` and placed in File (Tools keeps only the generic Monaco commands). "Convert to PreTeXt" is the one action that changes what the project *is*: it stays a button (in `CodeEditor`, floating next to the source-format badge) rather than being folded into the menu-driven document actions, but Tools also carries it as a plain item for discoverability. It converts the open division in place and keeps the original as an unplaced `<ref>-backup` division (`backupXmlId`). Going back is the general swap: the drawer of any placed division (the root included) offers every unused division of the same type (`getUnusedDivisions`, so one held by another unused division too, but never a commented-out one), and the other way round (`swapPartners` in `toc/divisionActions.ts` → `handleSwapDivisionContents`), so an alternative version of a section written unplaced can be swapped in too. The swap exchanges the two records' body, format, title and attributes and leaves each its xml:id, type and place. Nothing is placed or unplaced, so this works for the root, which the host never lets another division replace, and a second swap switches back. The `<ref>-backup` name only orders the list (a division's own backup comes first); a pair whose unplaced body places the placed division or one above it is left out, since the swap would make a cycle.
- **Import dialog** (`ImportDialog.tsx`, `importConvert.ts`): Tools → Import… (PreTeXt divisions only) converts outside material and hands it back as text to copy — it never writes to the project, so the result reaches undo, collab, and the host as an ordinary paste. Text in the left pane (typed, pasted, or a `.tex`/`.md`/`.ptx` file) goes through this package's own converters, LaTeX clean-up included — or, if the author ticks "Convert with … instead", through the host's alternative engine for that format (`alternateTextEngine`, the same `alternateFor` pick the import wizard offers; pandoc in the Rails app), which receives the cleaned text as an `import.tex`/`import.md` file. The source-format override lists only LaTeX and Markdown: detection settles documents and LaTeX, but ties go to LaTeX, so short Markdown snippets with `$…$` math, blockquotes or pipe tables need it; PreTeXt is only ever a detection result, meaning "nothing to convert". Any other file goes to the host's `importEngines` (falling back to `@pretextbook/import`'s built-in converter) and the left pane shows only its name. Both paths end in `fitImportForDivision`: cut down to the body (an engine returns a whole `<pretext>` document), retarget divisions one rung below the open division, rename ids the project already uses (records *and* in-source `xml:id`s), wrap loose text in `<p>`. The importer's own insert destination is deliberately not used — it treats the whole document as the inserted division, keeping the `<article>` wrapper and pushing its sections two rungs down. Images an engine extracts are reported, not carried: a clipboard holds text only. An engine with an `experimentalNotice` (pandoc; the field and the `experimentalEngines`/`experimentalEngineFor` helpers come from `@pretextbook/import`) has that notice shown under the source pane, and, when the host passes `onImportShare`, an opt-in "Share conversion privately…" checkbox that hands each file that engine converts to the host as a `ConversionShare`, the same payload the import wizard's share button sends (once per file, fire-and-forget). Text sent through "Convert with … instead" is never shared.
- **Imported pictures** (`importAssets.ts`): `placeImportedAssets` is the step between a whole-project import (`@pretextbook/import`, through the host's new-project wizard) and the project's asset pool. The importer leaves a picture the way the upload wrote it and lists the files it found; this rewrites each picture an asset can stand for into its placeholder and reports the assets that takes. An `<image source>` (or `\includegraphics`, or a Markdown image alone on its line) naming an uploaded file — matched by file name, since the upload's directories are gone — becomes a placeholder for that file's asset, with its `<shortdescription>` and other children moved to the asset (first description found wins). An `<image>` holding one generator element (found through the generator registry, never by name) becomes a generated asset, as does a LaTeX `tikzpicture`. Anything it cannot account for whole is left exactly as written — a file the upload lacked, a URL, a drawn picture with a `<description>` or with attributes on its generator element — because inline it still builds. `assetLimit` is the account's room for assets: past it a file's placeholder is still written (the file is reported in `skippedFileRefs`) and a drawn picture stays inline, where its source is not lost. The Import *dialog* above does not use this; it hands back text and creates no records.
  - `editorCommands.ts` holds every Monaco action id in one place, plus the operations Monaco can't serve from a menu. Clipboard actions go through `navigator.clipboard` rather than Monaco's own `clipboardCopyAction` and friends, which copy whatever the *document* selection is — by the time a menu item is clicked that's the menu, not the buffer. Reading the clipboard is the one thing a browser may refuse outright, so `paste` resolves `false` and the menu says so instead of doing nothing. Select All is Monaco's own: the buffer holds only what the author may edit — a division's element is drawn around it, not stored in it — so there is nothing to narrow it to.
  - The Insert menu is **one shared catalog** with per-format bodies, so a construct has the same label in the same group in all three formats and only the inserted text changes. A format omits a key its converter can't handle (Markdown has no table or figure support in `@pretextbook/remark-pretext` yet — a table stays as text and an image becomes a `<TODO>` placeholder — nor directives for `identity`, `heuristic`, `assumption` or `convention`; neither converter can spell an interactive exercise, nor the "Interactives & Media" group — Desmos, GeoGebra, CalcPlot3D, YouTube, a framed web page — so those are PreTeXt-only; the exercises another system serves, MyOpenMath and WeBWorK, are filed with the interactive exercises, and WeBWorK is offered although only a full build draws it). Each group is a **submenu** of Insert (`MenuDropdown`'s `submenu` entry: a flyout from `sm` up, expanded inline below it), with a rule wherever the group's `section` changes; a group a format leaves with one construct is shown as that construct instead. The block groups are PreTeXt's own families (Theorem-like, Axiom-like, …), and a family's members share one body writer per format (`ptxStatement`/`texStatement`/`mdStatement`), keyed by element name. `__tests__/snippets.test.ts` runs every body through the real PreTeXt schema (the development grammar the linter uses — see below) and the real LaTeX/Markdown converters, so the catalog can't drift from what the pipeline accepts; that test is what caught PreTeXt requiring lists and displayed math *inside* a `<p>`, deprecating `<me>` for `<md>`, and `<program>` wanting `<code>` rather than `<input>`. A PreTeXt body is run through `assembleFullProjectSource` before it is validated, exactly as the schema linter does, since a body may contain a `<plus:* ref/>` placeholder (the Figure snippet writes one for its image) that only assembly can expand into something the grammar accepts.
  - The schema linter (`editorConfigs/pretextSchema.ts`) validates against `@pretextbook/schema`'s **development** grammar (`PRETEXT_GRAMMAR_FILE` = `pretext-dev.json`), not the stable `pretext.json`: only the development grammar has Runestone's interactive exercises (true/false, multiple choice, matching, card sort, Parsons, clickable areas, fill-in, short answer), which the preview renders and Insert offers. The schema tests read the grammar through that same constant, so they cannot drift from what authors are linted against.
  - PreTeXt decides legality by parent, so each catalog entry carries a `placement` and `editorConfigs/insertContext.ts` fits the body to the cursor rather than assuming the caret is somewhere the snippet happens to fit. An `in-paragraph` construct (every inline element, lists, displayed math) is written bare and gains its own `<p>` only when the cursor isn't already in one; a `block` construct (paragraph, theorem, figure, table, program) is inserted *after* the enclosing `</p>` when it is, since it can't nest there. Bodies therefore hold no wrapper of their own — `wrapInParagraph` supplies it — and the schema test checks each `in-paragraph` body both ways. Only PreTeXt buffers are gated: a `<p>` in LaTeX or Markdown source would be literal text, not the structure the walk reads it as.
  - Snippets are inserted through Monaco's `snippetController2` so tab stops are live.
  - `editorConfigs/xmlTags.ts` holds the tolerant tag primitives shared by the placement gate and the spell checker's `xmlRegions.ts`: both read half-typed markup, and both must degrade into doing *less* rather than throwing.
- **VisualEditor**: from `@pretextbook/visual-editor` (external package). Only active when source is PreTeXt; read-only otherwise.
- **Spell check** (`src/components/editorConfigs/spellcheck/`): registered from all three configs' `registerMonacoExtensions`, publishing `Info` markers under the `pretext-spellcheck` owner (distinct from `pretext-schema` and the flavor linters' owners, since `setModelMarkers` replaces everything for an owner). The seven scopes in `scopes.ts` deliberately mirror `pretext-tools.spellCheck.checkErrorsInsideScope` in the PreTeXt VS Code extension so authors get identical behavior; keep the vocabulary in step, but do **not** port that extension's ignore regexes, which exist only because cSpell has no PreTeXt grammar. The Hunspell dictionary is fetched at runtime (never imported) — hosts bundle in one esbuild pass with no code splitting, so importing it would weld ~550KB into the main bundle; see `dictionary.ts` and the README.
  - The only per-format part is the `RegionFinder` (`regions.ts`) that says which slices of a source are prose; the dictionary, word extraction, markers and quick fixes are shared, so a new format is taught to spell check by writing one finder. `spellcheck/index.ts` maps format → finder.
  - `xmlRegions.ts` is a purpose-built XML scanner — not a pass over Monaco tokens, because the PreTeXt flavor uses Monaco's *built-in* `xml` grammar whose token names we don't own, and because the scopes that matter are element-shaped (`<m>`, `<latex-image>`) and need an element stack. It emits text runs directly, since XML markup announces itself with `<`.
  - `latexRegions.ts` and `markdownRegions.ts` work the other way round: prose is the default, so they collect what to *hide* and `checkableRegions` complements it. Their structural work is done by `scanDocument` from `@pretextbook/latex-style-pretext` / `@pretextbook/markdown-style-pretext` — the same scanners that back those flavors' completions and lint — which is why they read the math and verbatim environment sets from those packages rather than keeping lists of their own. Scopes map to a flavor's constructs by **what the converter turns them into** (`\begin{program}` → `<program>` → `blockCode`), so one setting behaves the same in all three formats; that rule is what decides the awkward cases (an environment's `[title]` argument is checked, because it becomes a `<title>` element, while an image's alt text follows `tags`, because it becomes an attribute).
  - `editorConfigs/markdownDollars.ts` mirrors the converter's rule for which `$` is math (a price, or the `$` in a URL, stays text; the converter doesn't export the rule, and `__tests__/markdownDollars.test.ts` compares the two). The Monarch grammar reads it directly, and everything built on `scanDocument` — completions, lint (`markdownFlavor`) and `markdownRegions.ts` — reads through `maskProseDollars`, since the scanner pairs every `$` and carries an open one across lines, so a lone `$5` would make the rest of the document math. `$` isn't an auto-closing pair in either TeX-flavored language for the same reason it can't be told apart while typing; a selection is still wrapped by it.
  - `words.ts` judges a word partly by the characters touching it, and consults only those the finder left *inside* a region. That is what lets Markdown's `_term_` be checked while `snake_case` is still skipped: the emphasis delimiters are suppressed as markup, the word-internal underscore is not.
- **LivePreview** (`src/components/LivePreview.tsx`): iframe-based preview, rendered in the browser by `@pretextbook/pretext-html` (`wasmPreview.ts`) and patched into the page in place between keystrokes; `postToIframe.ts` is the fallback that posts the document to the host's build server when the engine has no WebAssembly JSPI.
  - **Scope** (the store's persisted `previewScope`, chosen from the preview's own toolbar): `"cursor"` (default) renders only the division around the cursor via the renderer's `subtree` option — numbered as in the whole document, with a division that holds divisions shown as a *summary page* linking to them — and `"editor"` renders the open division whole. `Editors` reports the cursor as a line of the rendered text (`previewLineMap.toAssembledNearest`), and `LivePreview` re-renders only when that line leaves the rendered division's extent (`subtreeExtent` / `cursorOutsideSubtree` in `wasmPreview.ts`, read off the source map), on a 300 ms debounce. A click on any `data-ptx-division` link — a summary row, the page's own table of contents, Prev/Up/Next — syncs the editor to that division (opening it, or moving the cursor into it), which a cursor-scoped preview then follows. The whole-document threshold (`WHOLE_DOCUMENT_UP_TO`) is passed only when the root is open: in context mode the renderer would count — and emit — the entire book.
  - **Printouts**: a worksheet/handout division opens in the web view; the "Preview layout" select switches it to paper, and that choice (web or paper) is remembered in localStorage (`PRINT_LAYOUT_KEY`) and applied to the next printout opened. Preview → source clicks translate against `previewSource` (the text the renderer was handed, i.e. the bare fragment in context mode), never the wrapped `previewContent`, whose extra leading lines would offset every click.
  - **The guard** (`previewGuard.ts`): the preview page is `srcdoc`, so it shares the editor's origin, and the source is not always the reader's own (a collaborator's, a copied project's). PreTeXt escapes markup but not the addresses an author writes, and a `javascript:` address is a script: MathJax's `\href{javascript:…}{x}` ran one on a click (measured). `guardPreviewPage` — last in `pageHtml`, on every page — puts a small script first in the `<head>` that adds MathJax's `ui/safe` extension to whatever configuration the page sets (an article's startup helper and a slideshow's reveal.js plugin set it differently, hence a setter on `window.MathJax` rather than a rewrite of either) and cancels the activation of any link whose address is a script. The script is kept as text (`PREVIEW_GUARD_SOURCE`) because it is written into a page; a host that serves a server-built preview from its own origin must give that page the same script, first in its `<head>` as a plain blocking `<script>` (`@pretextbook/web-editor/preview-guard`; the Rails host builds it as `preview_guard.js`). Do not sandbox the page instead: PreTeXt's scripts throw on `localStorage` from an opaque origin.
  - **Interactives** (`iframePages.ts`): PreTeXt draws an `<interactive platform="…">` in a page of its own, framed as `<iframe src="<id>-if.html">`; the renderer returns those pages (`PreviewRender.iframePages`) since it has nowhere to write them. `markIframePages` (on the HTML string, in `pageHtml`) takes the `src` off each such iframe and sandboxes it; `deliverIframePages` (on the live document, after each load or patch) sets the page as `srcdoc`, only when it differs from what that element last got, so typing elsewhere never reloads an interactive. The sandbox is `allow-scripts` with **no** `allow-same-origin`, because the page runs the author's — in a shared project, a collaborator's — JavaScript and the preview shares the editor's origin; never widen it. Every other iframe in the page is sandboxed too: one onto another site (Desmos, YouTube, an `@iframe` URL) keeps its own origin but, like the pages, gets no `allow-top-navigation` (`OUTSIDE_FRAME_SANDBOX`); one onto our origin gets the page sandbox. So nothing framed in the preview can navigate the editor's tab, which the browser enforces whatever the script says — the reason this is a sandbox and not a check on authors' scripts. `IFRAME_TAG` steps over quoted values, since PreTeXt leaves a `>` in an attribute unescaped. GeoGebra's loader cannot run from an opaque origin, so a page that is only one GeoGebra material is framed from geogebra.org's embed page instead (`geogebraMaterialUrl`). See `docs/interactives-plan.md`.
  - **Thread** (`previewRenderer.ts`): a render is a synchronous WASM transform, so on the main thread it freezes the editor for its duration. A host that bundles `src/previewWorker.ts` as an ES-module Web Worker and passes its URL as `previewWorkerUrl` gets every render in that worker, with an inline fallback if the worker cannot start or render. The worker holds the compiled stylesheets, so one renderer is kept per URL for the life of the page. `findEntryForLine` is reimplemented locally for the same reason: the renderer entry's top-level await must never be imported on the main thread of a worker-backed page.

### Interactives and media

- **Pasting a link** (`src/mediaUrls.ts`, called from `pasteConvert.ts`): a paste that is nothing but a link to a Desmos graph, a GeoGebra material, a YouTube video or a doenet.org activity (`/embed/<id>`) becomes the `<interactive>`/`<video>` that frames it, with the id (and a YouTube start time) read out of the address. A site's embed code — one lone `<iframe>`, which is what doenet.org hands out — is read as the link in its `src`. A doenet.org activity becomes `<interactive iframe="https://doenet.org/embed/<id>" width="100%" resize-behavior="responsive"/>`: its embed page posts `lti.frameResize`, so its height follows the activity as a placed one's does. Only where a block belongs — in running text it stays a link — and under the same switches as LaTeX paste conversion (the Edit menu toggle, Ctrl+Shift+V). An address whose id is not certain is left alone.
- **Lint** (`editorConfigs/interactiveDiagnostics.ts`, `useInteractiveDiagnostics.ts`, owner `pretext-interactives`): what the schema accepts and the author did not mean. `@calcplot3d` without `@variant` is a warning with a quick fix; an interactive with no `@preview` and no `<static>` is a note, only when the host says the project builds something that is not a web page (`Editors`' `hasStaticOutput`). Read from the live buffer, like the placement check.

### Content Conversion (`src/contentConversion.ts`)

- Converts LaTeX → PreTeXt via `@pretextbook/latex-pretext`
- Converts Markdown → PreTeXt via `@pretextbook/remark-pretext`
- Formats output via `@pretextbook/format`
- Auto-detects format from content heuristics (XML tags, LaTeX markers, Markdown headings)

### Section Utilities (`src/sectionUtils.ts`)

Splits and merges PreTeXt documents at section boundaries. Supported section types: `<section>`, `<introduction>`, `<worksheet>`, `<handout>`, `<exercises>`, `<references>`, `<glossary>`, `<solutions>`, `<reading-questions>`, `<conclusion>`.

**A division stores its body; its element is built from its fields.** A `Division`'s `source` holds everything *inside* its element and nothing of the element itself: the type, `xmlId` (its ref, which is also its PreTeXt `@label` — a division has one name), `title` (markup in the division's own format) and any other attributes (`attrs`) are record fields. `divisionHeaderParts` builds the element in the division's own format — a PreTeXt start tag and `<title>`, a LaTeX `\section{…}\label{…}` header, Markdown frontmatter — and `wrapDivisionSource` puts it around the body. That wrapped text is what `divisionToPretext` hands the converters, deliberately: a Markdown division's frontmatter decides more than its wrapper (a slideshow's `##` is a slide; a title shifts every heading down a level), so converting the bare body would be a different document. The record's ref — as both `xml:id` and `label` — and attributes are then written onto the converted element (`setDivisionAttributes`), since neither the LaTeX header nor the frontmatter spells the `@label` (`\label` is the `xml:id`). A LaTeX type with no header command (introduction, conclusion) has its body converted alone and the element built around that. `splitDivisionSource` is the inverse — for importers, and for data stored before the fields existed; a `label` in the source is dropped with a warning — and locates a PreTeXt wrapper with the same tolerant scanner assembly uses rather than parsing and reserializing, so a body comes out byte for byte. Two rules keep it from reading structure into a source that has none: a root's element can only be a root element (`fallback.root`), so a `<section>` or `\section` at the head of a root's source is body — the pre-migration root shape, which the editor wrapped on load — and an element with content beside it (sibling `<section>`s, loose text) is not the wrapper but the first thing in a fragment. Every split also checks itself (`lossless`): the element rebuilt from the fields around the body must read as the source did, in a canonical form blind only to what the split is defined to change, and a source that opens with what is plainly the division's own element (`fallback.ref` as its `xml:id`/`\label`) yet comes back unsplit — not well formed around it — is reported lossy too, since assembly would wrap that element in a copy of itself; the migration that split production data lists every division that fails either check, with the old source kept in `legacy_divisions` for comparison.

**Front and back matter are divisions, placed by rule.** `<frontmatter>` and `<backmatter>` are records like any other division — a body, a `<plus:frontmatter ref/>` in the root, their own divisions (a preface, an appendix) held by placeholder — and whatever in them is not a division (`<bibinfo>`, `<titlepage>`, an article's `<abstract>`) is written in the frontmatter's own body. Three things set them apart, all keyed on `isMatterDivisionType`:

- *Where the placeholder goes.* `insertDivisionRef` puts a frontmatter first (after a leading `<subtitle>`/`<shorttitle>`/`<plaintitle>`, which the schema wants ahead of it) and a backmatter last; `TRAILING_DIVISION_RANK` orders what closes a parent, so a new chapter lands before a conclusion and a conclusion before the backmatter. The Contents tree's draft row follows the same rule.
- *When the type is offered* (`toc/types.ts`, `ChildDivisionContext`). Only to a division being created, under a root, and only until that root places one; an existing division is never switched to or from either. What a frontmatter may hold depends on the root — a book's takes a preface, an article's or a deck's takes no divisions — which is why `canContainDivisions` and friends accept the root's type.
- *What it is made of.* Always PreTeXt and untitled, whatever the draft or the project is in: neither other format can spell `<bibinfo>`, and `\frontmatter`, `\backmatter` and `\appendix` are LaTeX switches that mean something else (hence their place in `LATEX_HEADERLESS_TYPES`). `createDivisionContent` starts a frontmatter with the `<bibinfo>` and `<titlepage>` the schema requires; `__tests__/frontBackMatter.test.ts` assembles a new one into a book and an article and validates both.

The divisions *inside* them can be LaTeX or Markdown, with two repairs in `divisionToPretext` for what the converters do not know: a Markdown `division: preface` comes back a `<chapter>` and is renamed to its record's type, and a Markdown root's `<plus:frontmatter ref/>` is gathered into the leading `<introduction>` with everything else that precedes the first division, so it is lifted back out ahead of it.

**Placeholder attributes pass through to the resolved element.** Every attribute on a `<plus:* ref/>` placeholder except `ref` is copied onto the markup that replaces it during assembly (`applyPlaceholderAttrs`). This is a blanket rule, not a list of known attributes: `@component`, `@width`, `@xml:lang` are all the same kind of fact — a property of *this inclusion*, not of the included record, which is exactly what cannot live on the record when one division/asset/snippet is embedded in more than one place. A `@component` on a division that is included by reference has nowhere else to go at all, since the division's own source is shared by every include of it.

- The copy happens on resolution *output*, never inside resolution: `divisionToPretext` caches per `xml:id`, so attributes baked in earlier would be shared by every reference to that division.
- It lands on each **top-level** element, so a `@component` tags the division and not every paragraph inside it. A snippet is the case that makes the plural necessary — it can resolve to several sibling elements with no single tag to hang the attribute on.
- On a collision the placeholder wins, replacing the value rather than appending (a duplicated attribute is not well-formed XML).
- A LaTeX holder has nowhere inline to write them, so `\plus` takes an optional argument: `\plus[component=teacher]{section}{x}`. Both converters already emit these as real attributes; the helpers here only have to tolerate and preserve the shape. The placeholder *writers* stay on the bare form — the optional argument is the author's to add.
- `renameDivisionRef` rewrites a placeholder in place rather than rebuilding it from type and id, precisely so these attributes survive an `xml:id` rename. Rebuilding drops them silently, which shows up much later as a division that quietly starts appearing in every build.

**A record placed more than once names its other placements.** The one exception to the pass-through rule is `instance` (with `ref`, in `PLACEHOLDER_OWN_ATTRS`): it names *this placement*, and assembly appends it to every `@xml:id` and `@label` inside the resolved markup — and to the `@ref`/`@first`/`@last` inside that pointed at them — so `graph` becomes `graph-ch3` (`qualifyIdentifiers`). PreTeXt reports a repeated `@label` or `@xml:id` as an error, and a generated image's `@label` is its filename, so all but one placement of an image or snippet must carry one; the unnamed placement keeps the record's own identifiers.

- The name is written in the source, never derived from document order or the enclosing division: an identifier must not change because something was placed earlier (Runestone keys student answers by `@label`; HTML filenames and fragments follow it too).
- Generator elements (`OPAQUE_ELEMENTS`: `prefigure`, `latex-image`, …) have their own start tag qualified but not their insides, which are the generator's vocabulary or drawing code.
- LaTeX names it in the optional argument (`\plus[instance=ch3]{image}{graph}`), Markdown in the directive (`::image{ref="graph" instance="ch3"}`); both converters pass it through like any attribute. `parsePlacements`/`addPlacementInstance` read and write all three syntaxes.
- `editorConfigs/placementDiagnostics.ts` (via `usePlacementDiagnostics` in `CodeEditor`) flags, on the open division's or snippet's live text, a second unnamed placement of the same image or snippet anywhere in the project, a repeated instance name, a malformed one, and one whose qualified label would equal another record's ref — with a quick fix that writes a free instance name (seeded from the open record's ref) in that buffer's syntax. `Editors` supplies every other placement and every ref as `placementCheck`.

**Multi-file assembly** (`assembleProjectFiles`) is the same assembly with a sink threaded through `expandRefs`: a placed division becomes `<ref>.ptx` and an `<xi:include href>` (files flat beside `main.ptx`, so an href reads the same from any file), a Doenet activity's source becomes `doenet/<ref>.doenet` included with `parse="text"`, a generated asset's source becomes `<generator>/<ref>.<ext>` inside its generator's element (`AssetGenerator.sourceFile`: `prefigure/graph.xml` as XML in PreFigure's namespace; `tikz/plot.tex`, `asymptote/*.asy`, `sageplot/*.sage` as text, as typed), and the docinfo is `docinfo.ptx`. It is what the Rails host's project download writes; previews and builds use the single file.

- The invariant is that processing the includes gives back `assembleFullProjectSource`'s document; `__tests__/sourceFiles.test.ts` expands and compares for every case.
- A file is a *placement*: placeholder attributes are written into it, and a placement with an `instance` is `<ref>-<instance>.ptx` with everything beneath it inline, since `qualifyIdentifiers` cannot reach into an included file.
- Anything that is not exactly one element (a resolution-failure comment, a snippet's siblings), a ref that is no filename, or a name already holding different content stays inline. Snippets and designer exercises are always inline. Every placement of a generated asset or activity includes the one file, instance or not: only the wrapper is qualified.
- A file gets `xmlns:xi` on its element only when it includes something.
- `withExternalDirectory(docinfo, dir)` writes `<directories external>` into a docinfo — where PreTeXt reads the external directory from since 2026-07-30. It is exported for the host and not part of assembly: where uploads sit beside the source is the host's layout (the Rails host adds `../assets` to every document bound for an archive, never to the preview's).

### Project Explorer (`src/components/ProjectExplorer.tsx` + `src/components/toc/`)

The left sidebar is an always-visible icon rail plus a panel for the selected
view. The store's `explorerView` names the view and `isTocCollapsed` whether the
panel is shown; `selectExplorerView` is the rail click (clicking the open view's
icon collapses to the rail, and that choice is remembered), `showExplorerView` is
for code that needs a view on screen (Tools → Find in Project) and never
collapses. Explorer rows have **no menus**: selecting a division, snippet or
asset opens it in the code editor, and everything else about it lives in the
settings drawer under the editor's title bar (see below).

- **Contents** (`toc/ArticleToc.tsx`): the document's tree, root down through
  every placed `<plus:* ref/>`, then an "Unused divisions" block listing every
  division the document doesn't reach, flat (`getUnusedDivisions`: each
  dangling subtree's head, then the unreached divisions under it, depth first).
  It does not nest: a division the document places is already in the tree, and
  one only an unused division holds has its own row. Every unused division can
  be placed ("Place in document", which puts it at the end of the root and
  leaves it inside any unused division holding it) or swapped
  (`canPlaceInDocument`, `swapPartners`); a commented-out one goes back by
  being uncommented. An unused document element (`<article>`, `<book>`,
  `<slideshow>`) is never offered "Place in document" or an embed code; it can
  only be swapped with the root. A row's
  [+] (shown on hover, focus, or the open row) starts a sub-division. The
  structural handlers and the root lookup live in `toc/useDivisionActions.ts`;
  which of them a division is offered is decided by its place in
  the document (`toc/divisionActions.ts`: `findDivisionPlacement` →
  `divisionActionEntries`). The tree's shape lives in the store, not the
  component, because switching views unmounts it: `tocExpansion` holds only the
  rows the author has toggled (anything else defaults to shut, bar the root),
  `isTocOrphansCollapsed` folds the unplaced block, and `tocRevealedId` records
  which open division's ancestors were last opened, so the tree follows the open
  division (opening the rows above it, and its own row one level) without
  re-opening a branch the author shut when it remounts. The first two are also
  saved to localStorage per project, keyed by the host's `projectUrl` (no URL,
  no persistence).
- **Snippets** / **Assets** (`toc/SnippetList.tsx`, with the data files below it in
  `toc/DataFileList.tsx`; `toc/AssetList.tsx`); hidden
  along with their rail icons by `hideSnippets` / `hideAssets`. A placeholder
  with no record behind it (`unlinked`) has no source to open, so its row opens
  the "Link" creation form instead (see "Creating things" below). There are no
  manager or per-item edit modals.
- **Find** (`toc/FindReplacePanel.tsx`): project-wide find/replace. Escape
  collapses it; its inputs persist in the store's `findPanelState`.
- Rail icons are inline SVG components in `icons.tsx` that stroke
  with `currentColor`, so the button's text color styles them.
- Any explorer action that rewrites a division's source computes it from the pool,
  and the code editor reports typing on a 500 ms debounce — so it must call
  `settledDivisions()` (flush the pending keystroke, then re-read the store)
  rather than this render's `divisions`. Skipping that lets the late delivery
  land on top of the structural write and undo it; see
  `__tests__/pendingEditFlush.test.tsx`.

### The open item, title bar and settings drawer

The code editor edits one thing at a time, and it may be a division, a project
snippet or a project asset. The store's `openItem` (`{ kind, ref }`, always set;
a division's `ref` is its `xmlId`) says which — it replaced `activeDivisionId`.
Read the open division through `selectOpenDivisionId`, which is `null` while a
snippet or asset is open; the host-facing `activeDivisionId` prop and
`onDivisionSelect` still speak only of divisions. Opening a different item
switches to that item's drawer state (see below) and abandons any creation form; removing the open item (or a
peer removing it) closes its tab (see below), and renames carry it along.

- **Tabs** (`EditorTabs.tsx`, the store's `openTabs`): the author can step
  aside from a division to a snippet or asset and come back. `openTabs` is an
  ordered list of `OpenItem`s of which `openItem` is the active one; a tab is
  *only* that entry — the one code editor and one preview show the active tab,
  so a tab holds no buffer, model or iframe of its own. The rule
  (`openTabsAfterOpening`): an item that already has a tab is activated; a
  division opened while a division is active *replaces* that tab in place, so
  walking the TOC never accumulates tabs (that is what opening a division always
  did); anything else — a snippet or asset, or a division opened from one — gets
  a new tab right after the active one. Closing a tab (`closeTab`, the ×,
  middle-click, Delete on a focused tab) lands on its left neighbour (its
  right one, from the first); closing the only tab opens the root. Removing an
  item closes its tab the same way (so losing an open snippet falls back to the
  division it was opened beside, not the root), and renames carry tabs along.
  The strip above the title bar renders only with two or more tabs — one would
  just repeat the bar — and a tab whose item no longer resolves is simply not
  drawn. Picking a division's tab notifies the host like an explorer click.
  `CodeEditor`'s `bufferKey` (the `editorTargetKey`) is what makes a tab feel
  kept: the editor saves Monaco's view state (cursor, selection, scroll,
  folds) under the key being left and restores the new key's, so returning to
  a division lands where the author was; a buffer not seen before starts at the
  top. The map is capped (`MAX_VIEW_STATES`), and a restore reports the cursor
  line so the preview follows it.
- **Ctrl/Cmd+click on a placeholder** (`editorConfigs/refLinks.ts`,
  `useRefLinks.ts`) opens what a `<plus:* ref/>` names — division, snippet,
  exercise or asset, in any of the three syntaxes — as its explorer row would
  (`handleOpenRef` → `handleTabSelect`). Each placeholder is a Monaco link
  whose URL is a `command:` URI naming a command the editor registered for
  itself, so the link runs in the editor that drew it and no global opener is
  needed. Every live placeholder is a link and the ref is resolved at click
  time: Monaco recomputes links only when the text changes, so a link withheld
  from a ref that didn't resolve yet would stay missing after the
  missing-division quick fix creates its target.
- `components/editorTarget.ts` resolves `openItem` against the pools.
  `Editors.tsx` derives the buffer from it: a division's body (schema lint,
  preview, Y.Text binding), a snippet's source in its own format, or an
  asset's PreTeXt source — the last two with no schema lint. Division-only
  features read `activeDivision`, which is null while a snippet or asset is
  open. What is generated around a buffer — a division's element
  (`divisionWrapperLines`), an asset's `<image>` — is drawn around it as
  read-only Monaco view zones (`virtualWrapper`), so the model — and its
  Y.Text binding — holds only the stored text, and every line of it is the
  author's to edit. The
  preview renders a snippet on its own inside a plain article
  (`assembleSnippetPreviewSource`), and shows an asset's uploaded image and
  file type (`AssetPreview.tsx`).
- Snippet/asset source edits update the pool and the doc's text, and reach
  the host through `onContentChange` like a division's: `EditorContentChange`
  is a union, and a snippet's or asset's change is `{ kind, id, ref, source }`
  (narrow on `kind`). So typed source is part of the host's working copy, dirty
  check and save. There is no editor-side save for it; `onSnippetUpdate`/
  `onAssetUpdate` are for metadata edits, Duplicate and Replace. A host that
  answers a metadata write by re-fetching hands back a fresh pool prop — a
  reset — and must build it with its unsaved sources laid over (the Rails host
  does). The one gap a host can't cover is the code editor's 500 ms debounce, so
  before a solo reset the editor flushes it and keeps the *open* record's local
  source; solo, that buffer is the only place newer text for it can come from.
- `EditorTargetBar.tsx` sits above the code editor: kind icon, title, id, a
  status chip, and a gear toggling a settings drawer under it that pushes the
  editor down (Escape closes it; the store's `isSettingsDrawerOpen`). Each tab
  remembers whether its drawer was open (`OpenTab.drawerOpen`, written as the
  author leaves the tab), so switching back finds it as they left it; an item
  opened without a tab — or whose tab another division replaced — starts at
  its kind's default: open for a snippet, exercise or file image; closed for a
  division or an authored image (PreTeXt or a generator's source), except
  right after one is created or duplicated, when its embed code is next. A creation form leaves the drawer alone. The drawer is `settings/DivisionSettings.tsx`,
  `settings/SnippetSettings.tsx` or `settings/AssetSettings.tsx`, all built
  from `settings/settingsUi.tsx` and all saving **per field**: a text field
  (`CommitField`) commits on Enter/blur and Escape reverts it (a second Escape
  closes the drawer), a select commits on change, and the drawer stays open.
  A division's fields go through the store's `updateDivisionProperties`, which
  validates an xml:id and returns the refusal to show inline. (A new item's
  form is not in the drawer — see "Creating things".)
  Snippet/asset metadata edits go to the host *first* — ref uniqueness is only
  settled there — then rename placeholders and update the doc in one
  `collabTransact`. Clicking a virtual wrapper line (a division's element, or
  an asset's `<image>` lines) opens the drawer.

### Creating things (`src/components/create/`)

Divisions, snippets and assets are all created the same way: the store's
`creating` (a `CreateRequest`) is set, and `Editors`' editor pane shows
`create/NewItemPane.tsx` — a header like the title bar plus the kind's form —
in place of the title bar and code editor. The code editor stays mounted
underneath, hidden, so its buffer, pending debounced edit, undo history and
collab binding survive. **Nothing exists until the form is submitted**: no
record, no placeholder, nothing sent to the host, so Cancel / ✕ / Escape mean
cancel. The author opening any item (even the current one — clicking its row is
how they get back) abandons the form; the host restating the open division or
a peer removing the open item does not (`openItemState`'s `byAuthor`).

- **Division** (`startNewDivision`, from the [+] on a Contents row — the root
  or a placed division whose type holds divisions, `canAddChildDivision` — via
  `addSection` → `handleDivisionAdd`): `editDraft` holds the fields
  of `toc/SectionEditForm.tsx`; the TOC shows `toc/NewDivisionRow.tsx` where the
  division will land. Create runs `commitSectionEdit` → `handleDivisionCreate`,
  which writes the record, the parent's `<plus:* ref/>` and the host
  notification in one go — under the id the author chose, so a new division is
  never renamed, which is why only *existing* divisions reach
  `syncParentDivisionRef`.
- **Snippet** (`create/NewSnippetForm.tsx`): an optional title, ref (suggested
  from the title until edited, as an asset's is; checked against every ref in
  the project, `useTakenRefs`) and source format →
  `onCreateSnippet(ref, sourceFormat, title)`. A snippet's title is a
  plain-text display name only — it is spliced into its parent with no element
  of its own — so lists and the title bar fall back to the ref without one, and
  its preview article is titled after it (`snippetPreviewTitle`).
- **Asset** (`create/NewAssetForm.tsx`): Upload / URL / one tab per generator / Custom PreTeXt →
  `onAssetUpload` / `onAssetFetchUrl` + `onAssetUpload` / `onCreateAuthored`,
  each handed the title and ref. Both are suggested until the author edits
  them: the title from the file or URL's name, the ref from the title
  (`uniqueRef` against `useTakenRefs`). A replacement keeps the old ref, so
  that form has no ref field.
- A request may carry `resolveRef` (an `unlinked` explorer row: the new record
  binds that placeholder, renaming it when the ref differs) or, for assets,
  `replaceRef` ("Replace image…" in the asset drawer: only image sources, and
  `handleAssetReplaceCommit` hands the replacement the old ref).
- `handleSnippetCreated` / `handleAssetCreated` in `Editors.tsx` add the host's
  record to the pool and doc, bind any `resolveRef`, and open it; the author
  copies its embed code from the settings drawer, and nothing writes to the
  clipboard on their behalf. Entry points: a Contents row's [+], the [+] button in the
  Snippets/Assets panel header, File → New Asset… / New Snippet…, unlinked
  rows, Replace image….
- **Duplicate** (`create/DuplicateForm.tsx`, `src/duplicate.ts`): "Duplicate…"
  in a drawer starts a `{ kind: "duplicate", of }` request (`startDuplicate`
  flushes the code editor's debounce first, so the form copies what was last
  typed). The form takes only a title and ID; `handleDuplicate` in `Editors.tsx`
  makes the copy through the kind's ordinary creation hook (a file asset's
  bytes re-fetched and re-uploaded, a generated asset through
  `onCreateGenerated`) and gives it the original's source, attributes and alt
  text. `copySource` renames `xml:id`s inside a PreTeXt source that the project
  already uses (`dedupeXmlIds`, as Import does), and the form lists them first.
  A division copy is placed right after the original; anything else is left
  unused. A division that places other divisions is not offered Duplicate
  (`canDuplicateDivision`), since its copy would place each child twice.

### Generated assets (`src/generators/`)

A *generated* asset is an authored asset whose `sourceFormat` is a generator's
id (`AssetSourceFormat` = `"pretext"` or a `GeneratorId`; the Rails host's
`source_format`) — source that a generator turns into a picture: PreFigure or TikZ in the browser,
Asymptote or Sage on the host's build server. The format is chosen when the asset is created and never inferred from
the source: it decides the preview engine and, in time, the editor tooling, so
it must not flicker as the author types. `generatorFor(asset.sourceFormat)` is
the one test for "is this a generated asset". The registry
(`generators/index.ts`) is the one place generators are named: each
entry says how its source is wrapped into PreTeXt (`wrapSource`: the
`<prefigure label="ref">` the document always carries — a generated asset is
never emitted as `<image source>`; builds generate it from that source), what a
new asset opens with, which docinfo elements its render depends on
(`renderInput.ts`; Rails' `Content#render_input` digests the identical string,
pinned by a shared fixture hex in both test suites), and an optional browser
runtime. The browser's picture is stored with the asset as a preview — never a
build input.

- `workerRuntime.ts` is the main-thread side of any engine in a worker:
  lifecycle, status and progress, the latest-wins render queue, and an optional
  watchdog. `RenderOptions.docinfo` carries the raw `docinfoInputElements` by
  element. A failed render rejects with `GeneratorRenderError`, whose `log` is
  the engine's transcript when it keeps one.
- `prefigure/runtime.ts` is PreFigure's use of it: a Web Worker
  (`src/prefigureWorker.ts`, bundled by the host like the preview worker) that
  loads PreFigure's wasm build (the prefigure repo's `prefig-wasm` crate,
  MathJax variant; glue + binary at the URLs the host gives per file in
  `generatorRuntimes.prefigure.assetUrls`, digested so a long cache can't serve
  a stale engine), with MathJax 4 answering the
  engine's host API for TeX labels and the docinfo `<macros>` in scope
  (`worker/compat-api.ts`, ported from the PreFigure playground — see the NOTICE
  there). It also makes PreFigure's tactile diagram (`AssetGenerator.tactile`,
  asked for with `RenderOptions.tactile`): braille labels — contracted UEB from
  liblouis, Nemeth from Speech Rule Engine — come from `prefigure/braille/`, a
  separate few-megabyte bundle (`@pretextbook/web-editor/prefigure-braille`) the
  worker imports by URL (`assetUrls["prefigure_braille.js"]`; without it a
  tactile render fails saying so) on the first tactile render only. The render
  queue keeps tactile and visual jobs apart (`createRenderQueue`'s `kindOf`), so
  neither answers for the other. One runtime per generator per page
  (`runtimeFor`), started when a generated asset's pane mounts; renders are
  latest-wins. `__tests__/prefigureWasm.test.ts` drives the real engine through
  the worker handler with a stub host.
- **PreFigure's engine has no disk**, and draws an empty plot rather than report a missing
  file. `RenderOptions.files` carries the data files the source reads, and
  `prefigure/worker/readData.ts` writes each `<read>` as a `<definition>` before the engine
  sees it. It reads a csv as a build's *Python* PreFigure does, which is not how the browser's
  engine would: it throws where a build would stop, and returns a note
  (`RenderResult.notes`, shown under the picture) where one would go wrong quietly. It is to
  be removed once the engine can ask the page for a file. The files are part of the render
  input (`fileInputsFor`), after the docinfo elements; the expressions that find them are
  repeated in Rails' `GeneratedAssetBehavior` and must match.
- `tikz/` is TeX, the text of a `<latex-image>`, in a buffer of the `tex`
  `EditorLanguage` (highlighting and brackets only; `AssetGenerator.language`
  decides, and `Editors` hands it to `CodeEditor` and the menus while every
  record-level decision keeps `SourceFormat`). `wrapSource` escapes exactly `&`,
  `<` and `>`: the buffer is TeX and only the document's copy is XML. The worker
  (`src/tikzWorker.ts`, `tikz/worker/`) runs mp-tikz-wasm in-process, importing it
  from `generatorRuntimes.tikz.baseUrl`, a versioned directory, since TeX's lookups
  are too many for `assetUrls`; `tikz/document.ts` writes the document core writes,
  turning the docinfo's XML into TeX; `tikz/texLog.ts` cuts the transcript down to
  the first error, with lines counted from the source. TeX can hang, so its renders
  have the watchdog: a stopped worker leaves the status alone so the pane does not
  render the same source again, and the next edit starts a new one. Raw specials
  put any markup in the SVG, so `tikz/sanitizeSvg.ts` (DOMPurify, on the main thread)
  runs on every picture before anything shows or stores it. `__tests__/tikzEngine.test.ts`
  is the real engine, opt-in with `RUN_TIKZ_ENGINE=1`; see the plan on what it owes.
- `asymptote/` and `sageplot/` are generators no browser runs: their runtime is
  `serverRuntime.ts`, a `GeneratorRuntime` over the host's `render` call
  (`GeneratorRuntimeOptions.render`, a `ServerRender`), ready at once, one host
  call per render, the picture through TikZ's `sanitizeSvg`. The Rails host's
  render posts the source to its `asset_renders` endpoint, which ships a
  one-figure archive to the full build server's `/generate` and polls it; the
  figure it makes also lands in the project's cache there, so the next full
  build copies it rather than running `asy` or `sage` again. Each render is a
  job on a shared queue, so these generators have `renderTrigger: "manual"`
  (PreFigure and TikZ are `"live"`): the pane renders on its Preview (later Refresh) button or
  Ctrl+Enter, never on a debounce. Asymptote's buffer is the `asymptote`
  `EditorLanguage` (a small Monarch grammar, `editorConfigs/asymptoteConfig.ts`),
  Sage's is Monaco's own `python`; `isSourceFormat` tells the prose formats from
  these. Both runtimes share `renderQueue.ts`, the latest-wins queue the worker
  runtime uses too.
- `GeneratedAssetPreview.tsx` replaces `AssetPreview` for a generated asset:
  the stored picture and whether it matches the current source, live renders a
  second after typing stops (or, for a `manual` generator, on Preview/Refresh — with the
  server's progress and elapsed seconds — which `Editors` also triggers from
  Ctrl+Enter through the pane's `GeneratedAssetPreviewHandle`), and
  `onAssetOutput` to the host with the SVG and the digest of exactly the source
  rendered. A render that typing overtook is
  shown but not sent; a failed store is shown with a retry. A failed render
  shows its message, with any transcript folded under it. A generator with a
  tactile output gets a Visual / Tactile switch: the tactile view renders live
  the same way, but its picture is only shown and downloadable
  (`<ref>-tactile.svg`) — never stored, since the asset's picture is visual. The picture on screen
  can be downloaded as `<ref>.svg`: a render from its blob, a stored picture from
  the host's `assetDownloadUrl` (the Rails host's `content_file?download=1`, an
  attachment redirect, since `download` is ignored once a redirect leaves the
  origin). The pane holds a rendered picture, so `Editors` keys it by asset. `Editors` writes
  nothing until the host has stored the picture, then lays only the stored
  picture's fields onto the asset as it is *now* (after flushing the debounce),
  never the record the render started from — that would undo the typing.
- The document preview's `generated/<element>/<label>.svg` references are rewritten to the asset's stored picture, versioned by its digest (`generators/previewImages.ts`, applied in `LivePreview`'s `pageHtml`), under a placement's qualified label as well as the plain one. An Asymptote figure is not an `<img>` in pretext-html's output but an iframe onto the `.html` page `asy` makes, in an `.asymptote-box`; the preview has no such page, so that whole box is rewritten to an `<img>` of the stored SVG.
- `NewAssetForm` grows one tab per registry entry → `onCreateGenerated`.
  `VERBATIM_SOURCES` and the spell checker's `latexImage` scope both list
  `prefigure`. The collab doc carries `sourceFormat` and `previewInputDigest`
  (the sha256 of the render input the stored preview was built from); bytes
  stay with the host.

### Doenet activities (`src/doenet/`, `DoenetEditorPane.tsx`)

A record of the exercise pool whose `sourceFormat` is `"doenetml"` (`ExerciseSourceFormat`;
absent means `"pretext"`, so every older record and collab entry reads as before) is an
interactive (see "Interactives" below) of a shape of its own: it
holds DoenetML in `source`, and its `attrs` are the `<interactive>`'s (`width`), not
an `<exercise>`'s. See `docs/doenet-plan.md`.

- **Placement names the wrapper.** `EXERCISE_PLACEMENT_TAGS`: `<plus:exercise>`,
  `<plus:project>`/`activity`/`exploration`/`investigation` wrap the activity in
  that element; `<plus:interactive>` emits the bare `<interactive>` (for a figure,
  or a `<task>` the author writes). `parseExerciseRefs`/`renameExerciseRef`/
  `removeExerciseRef` and `parsePlacements` see every tag; `expandRefs` dispatches
  them before its division fallback, which would otherwise read `plus:project` as
  a division. A designer exercise resolves only under `exercise` (a comment
  otherwise). `exerciseEmbedCode(ref, format, tag)` writes the three syntaxes;
  `ExerciseSettings` offers the tag in a "Place as" picker, with the width.
- **The placement decides the title.** A `title` attribute on any exercise placement
  (designer or Doenet) replaces the record's title there: `title="no"` (or empty)
  omits the `<title>`, any other value is the title. `expandRefs` consumes it rather
  than passing it through, and `placementDiagnostics` compares exercise placements
  by record, not tag, since every wrapper tag writes the same identifiers.
- **Assembly** (`wrapExerciseSource(exercise, tag)`): `<interactive platform="doenetml"
  resize-behavior="responsive">` (any stored `aspect` dropped: Doenet reports its
  height and PreTeXt's resizer applies it; `responsive` keeps the frame inside its
  box — `doenetInteractiveAttrs`) named `<ref>-doenet` under a wrapper (the ref itself
  when bare). Under every wrapper it is a *dual* exercise: `<dynamic><statement>`
  holds the interactive and `<static>` `DOENET_STATIC_FALLBACK` (a note that the
  activity is online, until Doenet supplies a static rendering) — the shape a
  Runestone manifest picks up. The development schema admits dual for `<exercise>`
  only so far; `doenet.test.ts` pins what it says about the project-likes, which the
  live lint does not draw (it falls inside the expansion). The interactive has a
  `<slate surface="doenetml">` holding the source verbatim in a CDATA section
  (`doenetmlCdata`; a `]]>` in the source is split across two sections) — PreTeXt
  writes it back raw into the page's `<script type="text/doenetml">`. The activity's
  wrap is never run through `expandRefs`: nothing inside the CDATA is a placeholder.
  `slate` is in `OPAQUE_ELEMENTS`. `wrapInPretextDocument` adds
  `<doenetml version="DEFAULT_DOENETML_VERSION"/>` to the docinfo whenever the body
  has a DoenetML interactive and the docinfo names none, so a build never runs
  `@latest`; the editor frame loads the same version (`effectiveDoenetmlVersion`).
- **Editing** is Doenet's own editor in a sandboxed iframe (`allow-scripts` only,
  never widened: a collaborator's DoenetML runs there), shown in place of the code
  editor as the designer is. `doenet/editorPage.ts` builds the page (the standalone
  package from jsdelivr at the document's version) and its `postMessage` bridge:
  ready, change (Doenet's debounced callback), set (an outside change, applied by
  re-creating the editor, since its `doenetML` prop is initial only). The pane
  accepts only messages from its own frame's window, and sends a set only for a
  source the frame did not itself report. Edits reach the project through
  `applyRecordSourceChange` (working copy, collab `diffReplace`, autosave), never
  the designer's per-edit `onExerciseUpdate`. While an activity is open the
  preview panel is withdrawn in both layouts (`isDoenetOpen` in `Editors`) —
  Doenet's editor has its own viewer — and the editor pane takes the width. The
  frame's light/dark mode is the host's `previewTheme`, light by default (Doenet's
  `ThemeSetting` has the same values; its editor would otherwise follow the
  browser). A placed activity still previews from its division: pretext-html
  0.20.0 returns the interactive's page and `iframePages.ts` frames it — Doenet's
  viewer runs in that sandbox (measured).
- `NewExerciseForm`'s type picker has "Doenet activity" (`DOENET_STARTER`,
  `DOENET_DEFAULT_ATTRS`); Insert → Interactives & Media has a DoenetML activity
  typed in place. `__tests__/doenet.test.ts` runs every wrapper through the schema.

### Interactives (`src/interactives/`)

An interactive is **a PreTeXt body plus files**, placed with `<plus:interactive ref/>`.
The why (a reading of every `<interactive>` in PreTeXt's sample article) and the status
are in `docs/interactives-plan.md`.

- **The record** is in the exercise pool (`projectExercises`, the collab `exercises` map,
  the `onCreateExercise`/… hooks), because `<plus:exercise>` and `<plus:interactive>`
  resolve against the same refs and a Doenet activity is placed by either. Its `kind` is
  `"interactive"` (`isInteractive`; a DoenetML record counts whatever it says); the host
  stores it as a kind of its own. `isAuthoredInteractive` is every interactive but a
  Doenet activity (`src/doenet/`), which keeps its own shape.
- **Body and element.** `source` is the *inside* of the `<interactive>` — slates, their
  layout, instructions — and `attrs` are the element's own attributes (`platform`,
  `aspect`, `source`, `css`, `version`, …). `wrapInteractive` builds the element around
  the body with the ref as `xml:id` and `label`; `interactiveWrapperLines` is what the
  code editor draws, locked, around the buffer. The slate ids are the author's: scripts
  find slates by id, so nothing generates or renames them. Placed only by
  `<plus:interactive>`; a placement's attributes (usually `width`) override the record's.
  The body goes through `expandRefs` like an exercise's, and stays inline in multi-file
  assembly.
- **Files** (`interactives/files.ts`, `ProjectFile`, the store's `projectFiles`, the
  collab `files` map, `RecordKind` `"file"`): what `source`/`css`, a slate's `source` or
  the script itself names, by `path` in the external directory. An interactive's own are
  in its folder, `<ref>/<name>` (`filesOfInteractive`); nothing but that convention ties
  a file to an interactive. A text file's text is its `source`, edited in the code editor
  through `applyRecordSourceChange` and a `Y.Text` like a snippet's, in the language its
  ending names (`fileLanguage`: `javascript`, `css`, `json`, `python`, else `raw`). A
  `binary` file is an upload the host serves at `url`, listed but never opened. A file's
  `ref` is opaque (`file_…`), never its path: tabs and the collab index key on it, so a
  rename of the path moves nothing else.
- **Keeping attributes and files in step** is `Editors`' job: `addInteractiveFile`
  appends a new `.js`/`.css` to `source`/`css` (`attrsLoadingFile`), `renameFile` and
  `removeFile` rewrite every interactive naming the path (`attrsWithFileMoved`),
  `saveExercise` moves the folder when an interactive's ref changes, and removing an
  interactive removes its folder. `ExerciseSettings` gets these as `fileActions`.
- **Preview.** An open interactive — or one of its files — previews as
  `assembleExercisePreviewSource` (the bare interactive in a plain article), under the
  same preview key, so stepping between body and script keeps the page. PreTeXt's page
  loads `external/<path>`; `inlineProjectFiles` (in `prepareIframePages`) replaces each
  such `<script src>`/stylesheet `<link>` with the text from the pool, which is what
  makes an unsaved edit run. Uploads, URLs and whatever a script fetches itself still
  come from the host (`external/*path`).
- **Explorer and drawers.** `exerciseView.ts` splits the pool (`exerciseRowInGroup`, from
  each row's `placedAs` tags): Interactives lists every interactive, with its files as
  rows beneath it (`ExerciseList`); Exercises lists exercises plus any interactive the
  document places under a wrapper tag. `ExerciseSettings` holds platform, aspect,
  scripts, stylesheets and `settings/InteractiveFiles.tsx`; a file's drawer is
  `settings/FileSettings.tsx`. Both start closed except right after creation or
  duplication.
- **Duplicate** (`copyInteractive` in `src/duplicate.ts`): the copy gets a copy of every
  file in the original's folder, in its own folder (an upload re-fetched and re-uploaded,
  as a file asset's is; `canDuplicateExercise` refuses one holding an upload when the
  host can't). The ids `copySource` renames in the body (`dots-canvas` → `dots-canvas-2`)
  are renamed in the copied files' text too, since a script finds its slate by id, and the
  moved paths in the attributes, body and text (`renameInText`: whole names only). A file
  outside the folder stays shared.
- **Creating** (`create/NewInteractiveForm.tsx`, a `{ kind: "exercise", interactive: true }`
  request): a Doenet activity, or a PreTeXt interactive from `INTERACTIVE_TEMPLATES`
  (Canvas, JSXGraph and D3 on PreTeXt's own platforms, Blank) or a `.js` upload as the
  canvas template's script. A template builds the body, attributes and files from the
  ref; the form creates the record, then `onFiles` (`createInteractiveFiles`) its files,
  then opens it. `__tests__/interactives.test.ts` runs every template through the schema.

### Data files (`src/dataFiles.ts`)

A data file is a project file kept in the folder `data/` (`isDataFile`), which is all
that sets it apart from an interactive's file in the pool, the collab map and the host's
hooks. The document names it, so its `ref` is an ID the author chose and it has a `title`.
See `docs/data-files-plan.md` for the why.

- **The link**: `<plus:dataurl ref/>`, `\plus{dataurl}{ref}`, `:dataurl{ref="…"}` →
  `<dataurl source="data/…">`, whose text is the placement's `title` (or Markdown `[text]`),
  the file's title, or its file name. It is the one placeholder that belongs in a sentence,
  and neither converter leaves one there (Markdown's keeps an inline directive as text;
  LaTeX's ends the paragraph at a `\plus`), so `convertRecordSource` carries each through
  as a word. Where only blocks may go, `expandRefs` gives it a `<p>` (`needsOwnParagraph`).
  It has no `xml:id`, so it is placed any number of times with no `instance` and is not in
  `parsePlacements`; `parseDataFileRefs` finds it, and the next one.
- **Data for a program**: `<plus:datafile ref/>`, a block in every format, → `<datafile
  xml:id label filename><pre>…</pre></datafile>` with the file's text (`resolveDataText`). It
  is a placement like an image's, `instance` and all. Never `<pre source>`: the preview draws
  it empty, and the CLI caches it by the source alone, so an edited csv went unnoticed.
  `assembleProjectFiles` includes the text from `externalDirectory` when the host names one.
  An upload resolves to a comment.
- **`files` is a parameter of every assembly function.** `Editors` passes `dataFiles`, from
  `createAssemblyFiles`: the data files, with the text of those the document takes text
  from, as an array that keeps its identity while anything else is typed.
- **`add-files`** on a `<program>` names the ID of a placement, and a build stops at one the
  document lacks. `rewriteDataFileRefs` therefore takes a renamed or removed file's ID
  through placeholders *and* `add-files` (each instance's ID too), in divisions, snippets and
  exercises; `editorConfigs/dataFileDiagnostics.ts`, published with the placement markers,
  reports a missing one, and must stay silent when unsure. Scans of a `<program>`'s own
  attributes need `blankInert(…, { startTags: true })`, which otherwise blanks them.
- **Data for a diagram** (`diagramFiles.ts`): a PreFigure `<read filename="iris.csv"/>`
  names the file by its path inside `data/`, so there is no placeholder, and it is a change
  of *file name* that has to be followed (`renameFileInDiagrams` in `Editors`), in images and
  in figures written out in the document. What a generator's source does with files is its
  registry entry's `dataFiles` (`GeneratorDataFiles`; only PreFigure's has one). Assembly
  puts a note with the file's digest inside each `<diagram>` that reads one
  (`noteDiagramFiles`), because the CLI redraws a diagram only when its source changes; the
  digest comes from the host (`ProjectFile.digest`), which sends it only for assembly.
- A path typed by hand is not followed by a rename, but counts as use (`buildDataFileView`).
- **Text or upload** is decided by `dataFileContent`: a text ending, valid UTF-8, no NUL,
  at most 1 MB. An upload opens too (its drawer has the embed code), with
  `UploadedDataFile` in place of the code editor.
- **Preview**: the renderer takes a link to `external/…` for one to another division and
  disables it; `previewFileLinks.ts` gives it back, and a click downloads the file as it is
  in the editor.
- **`data` is reserved** as the ID of a new interactive, whose files would land in the same
  folder (`DATA_FOLDER_REF`, `useTakenInteractiveRefs`); one that already has it keeps it.
- `withExternalDirectory(docinfo, external, data?)` declares the data directory only when
  told to, and drops an author's own otherwise: a build stops at a declared directory that
  is missing.
- UI: `toc/DataFileList.tsx` under the snippets, `create/NewDataFileForm.tsx`,
  `settings/DataFileSettings.tsx`, `settings/ImageDataFiles.tsx` (an image's "Data"), and
  `DataFilePreview.tsx`, the pane of an open file, which draws a diagram that reads it. Shown
  only when the host passes `projectFiles`.

### Document settings (`src/docinfo/`, `src/components/documentSettings/`)

File → Document Settings edits the project's `<docinfo>`, and its language, which is not in the
docinfo but is as document-wide. See `docs/document-settings.md` for what is offered and why.

- **The XML is the truth and is spliced, never reserialized** (`docinfoXml.ts`): a save writes
  the settings that changed and leaves every other byte alone. Comments and elements the
  dialog has no control for survive, a collaborator's save made while the dialog was open is
  kept, and the inner text of a generator's docinfo elements stays as it was — it is part of
  the render input, so rewriting it would make every stored picture stale.
- **`FIELDS`** (`documentSettings.ts`) is the catalog: one entry per plain setting, with its
  place in the docinfo and any older place PreTeXt still reads. Packages and renames are lists
  and are handled beside it. `options.ts` has the choices. What an entry says PreTeXt does was
  checked by rendering, not read off the schema: `<programs line-numbers>` is documented and
  does nothing, so it is not offered.
- **Escaping**: controls hold text, the docinfo holds XML. `escapeContent` escapes exactly
  `&`, `<` and `]]>`. `docinfoProblem` is what stands between typed XML and a save.
  `repairDocinfo` mends what the dialog before this one wrote (macros with a bare `&` or `<`),
  only when that makes the whole well formed.
- **Shared settings** (`commonDocinfo`) are read-only here, since a host has nowhere to save
  them yet: a project uses them in place of its own, or copies them in (`mergeSharedSettings`).

### Collaboration (`src/collab/`)

Optional real-time co-editing via Yjs, activated by passing a `collaboration` prop (`{ doc, awareness, user }`) to `Editors`. The **host owns the transport** — it creates, seeds (`seedDocFromState`), and syncs the `Y.Doc` with its server; the editor only binds to it. `yjs` and `y-protocols` are **peer dependencies** so host and editor share one instance.

- `schema.ts` — doc layout (version 3, `COLLAB_SCHEMA_VERSION`): `divisions` map (key = record id → entry with `xmlId`/`sourceFormat`/`title`/`type`/`attrs` + `Y.Text` body — never the division's element, which is built from those fields), `assets` map (key = record id → LWW metadata + `Y.Text` source — an asset's *bytes* stay with the host, since the doc is replicated to every peer and persisted as an append-only log), `snippets` map (key = record id → LWW `ref`/`title`/`sourceFormat` + `Y.Text` source), `exercises` map (exercises and interactives, the latter with a `kind` field), `files` map (what interactives load: LWW `ref`/`path`/`binary`/`url` + `Y.Text` text), `meta` map (`title`, `docinfo`, `useCommonDocinfo`, all LWW), and `deleted` map (tombstones, record id → `"division" | "asset"`). Division *order* lives in parent sources as `<plus:* ref/>` placeholders, so it needs no structure. `seedDocFromState`/`docToState`/`clearDeletions` are exported for hosts.
- Tombstones exist because removing an entry from a Y.Map leaves nothing a later save can act on: the peer that removed a record persists that immediately, but if the request never lands, a full reload from the host would resurrect the row. The session leader replays each tombstone as a `_destroy` until the host confirms it, then calls `clearDeletions`. This requires the host's delete to be idempotent — as its create must be, since the same record can be sent by both the acting client and the next bulk save.
- `bridge.ts` — `CollabBridge` keeps doc ↔ Zustand store equal. Local writes flow through the same `EditorsInner` choke points that update the store (`emitContentChange`, `applyDivision*`, the asset add/update/remove handlers, title/docinfo commits); remote transactions are translated into pure store pool actions (which never fire host persistence callbacks). Origin tags distinguish the two — anything not registered as local is remote. The doc keys assets by record id while the store pool keys them by kind+ref, so the bridge maintains its own index between the two and replays a remote `ref` change as a pool *rename*.
- `bridge.transact(fn)` (via `collabTransact` in `Editors.tsx`) groups writes that belong together into one update — creating a division and inserting the parent `<plus:* ref/>` that points at it, or renaming an xml:id across division, record, and parent — so peers never observe a placeholder referring to a division they don't have.
- `monacoBinding.ts` — Monaco ↔ `Y.Text` binding, reimplemented instead of using `y-monaco` because y-monaco imports the `monaco-editor` npm package while this library gets Monaco from `@monaco-editor/react`'s CDN loader. Also publishes/renders cursor presence via relative positions in awareness.
- `PresenceAvatars.tsx` — avatar chips in the menu bar, driven by awareness.
- In collab mode, `CodeEditor` skips the `content`-prop → model sync (the binding owns the model).
- **Source has `\n` line endings only** (`src/lineEndings.ts`). The LaTeX converter reads `\r\n` as a blank line — a paragraph per line — and Monaco rewrites inserted text to its model's ending, so a `\r` in a `Y.Text` that a peer's model lacks puts every later edit one character out. Monaco gives a buffer with no line break the platform's ending (`\r\n` on Windows), so `CodeEditor` sets the model to LF at mount and after every `setValue` (`ensureLfModel`); the binding and `onChange` ignore the resulting `isEolChange` event. Text is normalized where it comes in (`convertImportText`, `convertPastedSnippet`, `makeText`, `diffReplace`), and `CollabBridge.attach` deletes the `\r` of each `\r\n` an older document holds (`stripCarriageReturns`: deletions only, so every joining peer may do it). The Rails host normalizes on write too (`Content.normalize_line_endings`).
- Record ids are minted by the editor (`src/recordId.ts`), not asked of the host. A new division therefore reaches the doc **synchronously**, in the same transaction as the placeholder referencing it, and the host persists it under the id it was given (`onDivisionAdd`'s return value is unused). Assets are the exception in one direction only: their bytes must reach the host first, so the uploader publishes the finished record — with the host's URL on it — once the upload returns. Peers learn of an asset from the doc, never from re-fetching the host, so the `projectAssets` prop's "new identity = authoritative reset" behavior is suppressed whenever a bridge is attached.

### Public API (`src/index.ts`)

Only exports meant for consumers should be added here. `Editors` takes a `ref` (`EditorsHandle`) whose `flushPendingEdits()` hands the host any typing still held by the code editor's 500 ms debounce; a host calls it before it saves, or decides there is nothing to save. Exported types include `EditorContentChange`, `FeedbackSubmission`, `PretextProjectCopyRequest`, `DocumentSection`, `DocumentChapter`, `DocumentSettingsDialogProps`, and the collaboration surface (`CollabSession`, `CollabUser`, `CollabDocState`, `CollabDocSnapshot`, `seedDocFromState`, `docToState`, `clearDeletions`, `newRecordId`).

## Coding Conventions

- All TypeScript; prefer typed over `any`.
- Function components with hooks only.
- Styling is inline Tailwind CSS v4 utility classes in JSX `className` props — no per-component CSS files. Conditional/variant classes use `clsx`. Shared dialog chrome lives in reusable subcomponents (`src/components/Dialog.tsx`: `DialogOverlay`, `Dialog`, `DialogHeader`, `DialogButton`, etc.) rather than repeated className strings. Elements queried by tests carry a `data-testid` (see `src/components/toc/SectionItem.tsx`) instead of being selected by class name. The only literal CSS left in the package is `src/index.css` (the `@import "tailwindcss";` entry point, plus two rules that style Monaco's own internally-generated DOM and can't be expressed as a React `className`) and `src/App.css` (three demo-only selectors for `html`/`body`/`#root`, which are outside any JSX this package renders).
- Visual-editor behavior and PreTeXt-tag support belong in `@pretextbook/visual-editor`, not here.
- Tailwind CSS v4 is used internally; it is **pre-compiled** into `dist/web-editor.css`. Consumers import the CSS file and do not need Tailwind installed.

## Build Output

`npm run build` produces:

- `dist/index.js` — CommonJS bundle
- `dist/index.es.js` — ES module bundle
- `dist/index.d.ts` — TypeScript declarations
- `dist/web-editor.css` — all styles (Tailwind-generated)

Publishing is handled by `.github/workflows/publish.yml` (manual trigger, choose patch/minor/major bump).
