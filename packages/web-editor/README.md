# PreTeXt Plus Editor

An in-browser editor for PreTeXt documents with visual and code editing modes.

## Installation

```bash
npm install @pretextbook/web-editor
```

## Usage

### Basic Setup

```tsx
import React, { useState } from "react";
import {
  Editors,
  type FeedbackSubmission,
  type PretextProjectCopyRequest,
} from "@pretextbook/web-editor";
import "@pretextbook/web-editor/dist/web-editor.css";

function App() {
  const [source, setSource] = useState("");
  const [sourceFormat, setSourceFormat] = useState<"pretext" | "latex">(
    "pretext",
  );
  const [title, setTitle] = useState("My Document");

  const handleFeedbackSubmit = async (feedback: FeedbackSubmission) => {
    await fetch("/api/editor-feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(feedback),
    });
  };

  const handleCreatePretextProjectCopy = async (
    request: PretextProjectCopyRequest,
  ) => {
    await fetch("/api/projects/create_pretext_copy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
  };

  return (
    <Editors
      source={source}
      sourceFormat={sourceFormat}
      onContentChange={(value, meta) => {
        setSource(value || "");
        setSourceFormat(meta?.sourceFormat || "pretext");
      }}
      title={title}
      onTitleChange={setTitle}
      onSaveButton={() => console.log("Save clicked")}
      saveButtonLabel="Save"
      onCancelButton={() => console.log("Cancel clicked")}
      cancelButtonLabel="Cancel"
      projectUrl={window.location.href}
      onFeedbackSubmit={handleFeedbackSubmit}
      onCreatePretextProjectCopy={handleCreatePretextProjectCopy}
    />
  );
}

export default App;
```

### Styling

**Important:** This package uses Tailwind CSS internally, but **all styles are pre-compiled and bundled** in the CSS file. You don't need to install or configure Tailwind CSS in your project.

Simply import the CSS file:

```tsx
import "@pretextbook/web-editor/dist/web-editor.css";
```

Or in your CSS file:

```css
@import "@pretextbook/web-editor/dist/web-editor.css";
```

All button styles, layout, and MenuBar styling will work automatically without any additional setup.

```css
@import "@pretextbook/web-editor/dist/web-editor.css";
```

## Props

The `Editors` component accepts the following props:

```tsx
type SourceFormat = "pretext" | "latex";

interface FeedbackSubmission {
  context: string;
  email?: string;
  message: string;
  includeCurrentSource: boolean;
  currentSource?: string;
  projectUrl?: string;
  sourceFormat?: SourceFormat;
  title?: string;
  submittedAt: string;
}

interface PretextProjectCopyRequest {
  pretextSource: string;
  title: string;
  projectUrl?: string;
}

interface EditorContentChange {
  source: string;
  sourceFormat: SourceFormat;
  pretextSource?: string;
  pretextError?: string;
  docinfo?: string;
  commonDocinfo?: string;
  useCommonDocinfo?: boolean;
}

interface editorProps {
  source: string; // The canonical source content
  sourceFormat?: SourceFormat; // The canonical source format
  pretextSource?: string; // Optional derived PreTeXt for previewing LaTeX sources
  docinfo?: string; // Project-specific docinfo XML
  commonDocinfo?: string; // User-level common docinfo/preamble XML
  useCommonDocinfo?: boolean; // Use common docinfo for this project
  onUseCommonDocinfoChange?: (value: boolean) => void;
  projectDescription?: string; // Offered as the document's description
  defaultBlurb?: string; // The description a new docinfo starts with
  onContentChange: (
    value: string | undefined,
    meta?: EditorContentChange,
  ) => void;
  title?: string; // Document title
  onTitleChange?: (value: string) => void; // Called when title changes
  onSaveButton?: () => void; // Save button callback
  saveButtonLabel?: string; // Custom save button text
  onCancelButton?: () => void; // Cancel button callback
  cancelButtonLabel?: string; // Custom cancel button text
  onFeedbackSubmit?: (feedback: FeedbackSubmission) => void | Promise<void>;
  projectUrl?: string;
  onCreatePretextProjectCopy?: (
    request: PretextProjectCopyRequest,
  ) => void | Promise<void>;
  onSave?: () => void; // Keyboard save callback
  onPreviewRebuild?: (
    source: string,
    title: string,
    postToIframe: (url: string, data: any) => void,
  ) => void;
}

interface DocumentSettingsValue {
  docinfo: string;
  language: string;
  useCommonDocinfo: boolean;
}

interface DocumentSettingsDialogProps extends DocumentSettingsValue {
  commonDocinfo?: string;
  rootType?: "book" | "article" | "slideshow";
  projectDescription?: string;
  defaultBlurb?: string;
  onSave: (value: DocumentSettingsValue) => void;
  onClose: () => void;
}
```

`DocumentSettingsDialog` is what File → Document Settings opens: the project's `<docinfo>` and its language.

For LaTeX-authored documents, the editor derives previewable PreTeXt on the fly. The simple preview remains read-only for the LaTeX source project; visual editing becomes available in the new PreTeXt copy your app creates.

When a document is in LaTeX mode and `onCreatePretextProjectCopy` is provided, the toolbar exposes a Convert to PreTeXt action. Clicking it opens a confirmation dialog and, if confirmed, sends the converted PreTeXt to your callback so your app can create a new project copy.

The current LaTeX project is not replaced by this action.

When `onFeedbackSubmit` is provided, the editor shows Give feedback links in the main menu and LaTeX conversion dialog. The popup collects:

- optional email address
- required feedback message
- optional inclusion of current source
- project URL (when available)

The collected payload is sent to your callback so your app can email it, store it, or route it to another workflow.

### Rails Integration Pattern

```tsx
const handleFeedbackSubmit = async (feedback: FeedbackSubmission) => {
  await fetch("/editor_feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ editor_feedback: feedback }),
  });
};

const handleCreatePretextProjectCopy = async (
  request: PretextProjectCopyRequest,
) => {
  await fetch("/projects/create_pretext_copy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project_copy: request }),
  });
};
```

Typical server behavior:

- Feedback endpoint stores the message and optionally sends an email to support.
- Project-copy endpoint creates a new project with the same title and `pretextSource` as canonical source.
- Original project remains unchanged.

### Persistence recommendation

For consuming apps, the recommended storage model is:

- store one canonical source: `source` plus `sourceFormat`
- optionally store derived `pretextSource` as a cache for LaTeX-authored documents
- do not treat LaTeX and PreTeXt as two independently editable canonical sources

If your product needs an audit trail, keep the original LaTeX and created PreTeXt copy linked in your own persistence layer.

## Features

- **Visual Editor**: Intuitive WYSIWYG editor for PreTeXt documents via `@pretextbook/visual-editor`
- **Code Editor**: Monaco-powered code editor with syntax highlighting
- **Spell Checking**: format-aware spell check for PreTeXt, LaTeX-style and Markdown-style source, skipping math, code, and markup — see [Spell checking](#spell-checking)
- **Full Preview**: Full-page preview of your document
- **Synchronized Editing**: Changes in one editor instantly reflect in the other
- **Split View**: View code and visual editor side-by-side
- **Math Support**: KaTeX support for rendering mathematical expressions
- **Keyboard Shortcuts**: Intuitive keyboard navigation and commands

## Peer Dependencies

This package requires:

- `react` >= 16.8.0
- `react-dom` >= 16.8.0

These must be installed separately in your project.

## Full preview (in-browser builds)

The full preview renders PreTeXt to HTML **in the browser**, using the official
PreTeXt XSLT stylesheets compiled to WebAssembly
(`@pretextbook/pretext-html`). There is no build server to run and no token to
configure: a preview costs roughly 400ms the first time in a session and ~90ms
after that.

### Bundler configuration (required)

`@pretextbook/libxslt-wasm` locates its WebAssembly binary relative to its own
module URL. Bundlers that pre-bundle dependencies move that URL and break the
lookup, so exclude the package. With Vite:

```js
// vite.config.js
export default defineConfig({
  optimizeDeps: {
    exclude: ["@pretextbook/libxslt-wasm"],
  },
});
```

The renderer itself is loaded with a dynamic `import()` only when a preview is
first opened, so apps that never show one pay nothing for it.

### Rendering off the main thread (recommended)

A render is a WebAssembly transform that does not yield, so on the main thread
it freezes the editor for as long as it takes — fine for a section, not for a
long chapter. Bundle this package's `preview-worker` entry as an ES-module Web
Worker and tell the editor where it is served from:

```js
// A second bundler entry point, e.g. preview-worker.js:
import "@pretextbook/web-editor/preview-worker";
```

```jsx
<Editors previewWorkerUrl="/assets/preview-worker.js" {...props} />
```

The worker finds the WASM binary next to its own script, exactly as the main
bundle does (see the bundler note above), and fetches the stylesheets itself.
Without `previewWorkerUrl` — or if the worker cannot start — previews render on
the main thread as before.

### How much is rendered

The preview's toolbar offers two scopes, remembered across sessions:

- **At cursor** (default): only the division around the cursor, numbered and
  cross-referenced as the whole document numbers it. A division that contains
  divisions is shown as a summary page — its own content, then links to the
  divisions inside it. Clicking any link to a division not on the page — a
  summary row, the preview's own table of contents, Prev/Up/Next — opens that
  division in the editor. A short document
  (at most 1500 elements) is rendered whole regardless. This is what keeps a
  large book previewable as you type.
- **Everything**: the open division whole, every division inside it included.

### Fallback for browsers without JSPI

Local rendering needs WebAssembly JSPI (stack switching), which Chromium-based
browsers ship and some others do not. The editor feature-detects it:

- **JSPI available** — renders locally; no host wiring needed.
- **JSPI unavailable** — falls back to the `onPreviewRebuild` prop, if you
  provide one. Without it, the preview toggle is hidden on those browsers.

Keep `onPreviewRebuild` wired if you need to support non-Chromium browsers, or
if you want authoritative builds from the real PreTeXt toolchain — the WASM
renderer cannot generate `latex-image`/`asymptote`/`sageplot` assets, which
require the Python toolchain. (A generated asset's own preview is another
matter: see `generatorRuntimes`, which renders PreFigure and TikZ in the
browser and hands Asymptote and Sage to a host's build server.)

**If the page you post back comes from your app's own origin, guard it.** It
loads straight into the preview frame, where a script has your user's session
in reach, and a document can carry one: MathJax's `\href{javascript:…}{x}` is a
formula that runs script when clicked. The editor writes a guard against that
into every page it renders itself; a page your server builds never passes
through the editor, so your server has to add it. Bundle
`@pretextbook/web-editor/preview-guard` as a script of its own that runs
`PREVIEW_GUARD_SOURCE`, and put a plain `<script src>` for it — not a module,
not deferred — first in the page's `<head>`, so it runs before the page
configures MathJax. A page served from another origin cannot reach your app and
needs nothing.

When a render fails (most often because the document is not yet well-formed
mid-edit), the last successful preview stays on screen and a dismissible
banner reports the problem.

### Two-way sync

Clicking in the preview moves the cursor to the matching source line, and
moving the cursor scrolls the preview to the matching element. Both are
automatic — there is nothing for a host to wire up.

Sync works off a source map the renderer produces alongside the HTML, so it
follows the document's structure rather than guessing from scroll offsets. Two
consequences worth knowing:

- **The editor buffer and the rendered document are not the same text.** The
  preview renders the division with its `<plus:* ref="..."/>` placeholders
  expanded and a `<pretext>` wrapper added, so line numbers differ. The
  correspondence is recovered by matching line content (`previewSync.ts`).
  Lines with no counterpart — a placeholder, or any buffer whose rendered form
  is a conversion, as with LaTeX and Markdown divisions — simply do not sync.
- **Clicking content from an expanded child division opens that division** and
  lands the cursor on the matching line of its own source. Which division owns
  a click is read from the clicked element's rendered id: PreTeXt builds ids so
  that an authored `xml:id` resets the chain, so every id begins with the
  division that authored it (`sec-markdown-2-2-4` → `sec-markdown`). A click
  whose id belongs to no known division — page chrome, say — leaves the editor
  where it is rather than guessing.

Previews rebuild on save rather than on every keystroke, so between an edit and
the next rebuild a sync can land slightly off; the next rebuild restores it.
Switching to a different division *does* rebuild immediately — the preview has
to be showing the same division the editor is, or sync would be translating
between two unrelated documents.

Line-level sync covers PreTeXt divisions. A LaTeX or Markdown division is
converted to PreTeXt before rendering, and the conversion carries no source
map, so there is no line to land on and the cursor stays put. Clicking a
PreTeXt subsection *nested inside* such a division still opens that subsection,
since which division owns a click does not depend on line matching.

### Preview theme

The preview starts in light mode, matching the editor, which ships no dark mode
of its own. Authors can switch it from the preview's own readability menu, and
that choice persists across rebuilds — PreTeXt handles both, so there is nothing
to wire up.

One host-visible side effect: the preview iframe uses `srcdoc` and therefore
shares your page's origin, so PreTeXt reads and writes its theme setting in
**your app's `localStorage`, under the key `theme`**. If your app uses that same
key, the two will fight; namespace yours to avoid it.

## Spell checking

The code editor spell checks prose and offers corrections, "Add to
dictionary", and "Ignore this session" as quick fixes on each misspelling
(Ctrl+. / the lightbulb). Misspellings are published as `Info` markers under the
`pretext-spellcheck` owner, so they never collide with the schema diagnostics
(`pretext-schema`) or the LaTeX/Markdown flavor linters.

All three source formats are checked — PreTeXt, LaTeX-style and Markdown-style —
under one set of settings. See [Scopes across the three
formats](#scopes-across-the-three-formats) for what each scope covers in each.

### Serving the dictionary (required)

The Hunspell dictionary is **fetched at runtime, not bundled** — it is ~550KB of
word list that would otherwise sit in your main bundle and be parsed on every
page load, whether or not anyone checks a document. Copy the two files into your
asset root at build time:

```js
// dictionary-en exports only its root, so locate the data files relative to it
const dir = path.dirname(require.resolve("dictionary-en"));
fs.copyFileSync(path.join(dir, "index.aff"), "public/assets/dictionaries/en.aff");
fs.copyFileSync(path.join(dir, "index.dic"), "public/assets/dictionaries/en.dic");
```

Those are the default paths. If you serve them elsewhere, say so via
`dictionarySource`. **Without this step spell checking silently does nothing** —
the editor logs one console warning and carries on with no markers, rather than
failing to load.

### Configuration

Call `configureSpellCheck` once, before mounting the editor:

```ts
import { configureSpellCheck } from "@pretextbook/web-editor";

configureSpellCheck({
  enabled: true,
  // Which PreTeXt constructs to look inside. These names, values and defaults
  // deliberately mirror `pretext-tools.spellCheck.checkErrorsInsideScope` in
  // the PreTeXt VS Code extension, so authors get the same behavior in both.
  // They apply to LaTeX- and Markdown-style divisions too — see the table below.
  scopes: {
    comments: "Check",
    inlineMath: "Ignore",   // <m>
    displayMath: "Ignore",  // <me>, <men>, <md>, <mdn>
    inlineCode: "Ignore",   // <c>
    blockCode: "Ignore",    // <program>, <sage>, <pre>
    latexImage: "Ignore",   // <latex-image>
    tags: "Ignore",         // prose-bearing attribute values (alt, title, description)
  },
  dictionarySource: {
    affUrl: "/assets/dictionaries/en.aff",
    dicUrl: "/assets/dictionaries/en.dic",
  },
  // Optional. Without a store, added words last only for the session.
  userWordStore: {
    load: () => fetch("/api/dictionary").then((r) => r.json()),
    add: (word) =>
      fetch("/api/dictionary", { method: "POST", body: JSON.stringify({ word }) }),
  },
});
```

A `userWordStore` is worth wiring up early: a textbook is full of correct words
no general dictionary carries — technical vocabulary, author names, notation —
and without persistence the author re-adds them every session.

Unlike the VS Code extension, which can only hand cSpell regexes that strip
whole tags, scopes here resolve against a real scan of the source: element
nesting is tracked, CDATA is never checked, a `>` inside an attribute value
doesn't end a tag, and `tags: "Check"` checks prose-bearing attribute *values*
without ever flagging tag or attribute names.

### Scopes across the three formats

The settings are written in PreTeXt's vocabulary, and a LaTeX or Markdown
division answers to them through **what its constructs convert into**: a
`\begin{program}` becomes a `<program>`, so it obeys `blockCode`; `$…$` becomes
an `<m>`, so it obeys `inlineMath`. One setting therefore behaves the same way
whichever format a division happens to be written in.

| Scope | PreTeXt | LaTeX-style | Markdown-style |
| --- | --- | --- | --- |
| `comments` | `<!-- … -->` | `% …` | `<!-- … -->` |
| `inlineMath` | `<m>` | `$…$`, `\(…\)` | `$…$`, `\(…\)` |
| `displayMath` | `<me>`, `<men>`, `<md>`, `<mdn>` | `$$…$$`, `\[…\]`, `equation`, `align`, … | `$$…$$`, `\[…\]` |
| `inlineCode` | `<c>` | `\code`, `\texttt`, `\lstinline`, `\kbd`, `\verb\|…\|` | `` `…` `` |
| `blockCode` | `<program>`, `<sage>`, `<pre>` | `program`, `sage`, `console`, `verbatim`, `lstlisting`, `minted`, `code` | ` ``` ` and `~~~` fences |
| `latexImage` | `<latex-image>` | `latex-image`, `tikzpicture`, `tikzcd` | — (diagrams are *included*, not written inline) |
| `tags` | prose-bearing attribute values (`alt`, `title`, `description`) | — (LaTeX carries no prose inside a marker) | image alt text, `![alt](src)` |

The math and verbatim environment lists come from `@pretextbook/latex-style-pretext`
itself, so an environment the converter learns about is honoured here at the same
time.

Two things are hidden in every format regardless of the scopes, because nothing
in them could be misspelled or corrected from a dictionary: **markup names**
(tag names, `\macro` and environment names, directive names) and **identifiers,
paths and URLs** — `xml:id="…"`, `\label{…}`, `\ref{…}`, `\includegraphics{…}`,
`{#sec-intro}`, a link's destination, YAML frontmatter.

Everything else is prose and is checked. In particular a **title is checked by
default** in all three formats — `<title>`, `\begin{theorem}[Pythagorean
Theorem]`, `:::theorem[Pythagorean Theorem]` — since all three become a `<title>`
element, while a link's or an image's *destination* never is:
`\href{https://example.org}{the guide}` and `[the guide](https://example.org)`
check "the guide" and nothing else.

## Browser Support

This package requires a modern browser with ES2020 support. The full preview
additionally requires WebAssembly JSPI; see above for the fallback.

## Development

For development setup:

```bash
npm install
npm run dev
```

To build the library:

```bash
npm run build
```

To build the demo application:

```bash
npm run build:demo
```

## Publishing

See [PUBLISHING.md](./PUBLISHING.md) for instructions on publishing to npm.

## License

MIT
