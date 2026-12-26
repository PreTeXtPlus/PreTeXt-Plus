/** The format of the source content being edited. */
export type SourceFormat = "pretext" | "latex" | "markdown";

/**
 * What the code editor treats a buffer as: a prose {@link SourceFormat}, or a
 * drawing language — TeX, Asymptote, Python (Sage) — of a generated asset whose
 * source is not PreTeXt, or the language of a file an interactive loads
 * (JavaScript, CSS, JSON; any other is `raw`, plain text). Only the code editor
 * and its menus deal in this; everything else is about a record's format.
 */
export type EditorLanguage = SnippetSourceFormat | "tex" | "asymptote" | "python" | "javascript" | "css" | "json";

/**
 * The format of a snippet's source: a prose {@link SourceFormat}, or `raw` --
 * verbatim text with no highlighting, inserted into the assembled document as
 * CDATA so nothing in it needs escaping. Divisions are never raw.
 */
export type SnippetSourceFormat = SourceFormat | "raw";

/**
 * The prose format to treat a snippet's buffer as wherever one is needed (the
 * syntax of embed code, menus): its own, or PreTeXt for raw text, which has
 * none of its own.
 */
export const proseFormatOf = (format: SnippetSourceFormat): SourceFormat =>
  format === "raw" ? "pretext" : format;

export const SOURCE_FORMATS: readonly SourceFormat[] = ["pretext", "latex", "markdown"];

/** Whether a buffer's language is a prose format, as against a generator's drawing code. */
export const isSourceFormat = (language: EditorLanguage): language is SourceFormat =>
  (SOURCE_FORMATS as readonly string[]).includes(language);

/**
 * A tool that turns an asset's authored `source` into a picture — see
 * `src/generators`. One id per registry entry. The id is also the asset's
 * {@link AssetSourceFormat}: the language its source is in.
 */
export type GeneratorId = "prefigure" | "tikz" | "asymptote" | "sageplot";

/**
 * The format of an asset's `source`: PreTeXt (the inside of its `<image>`), or
 * a generator's own language, which makes it a *generated* asset. Kept apart
 * from {@link SourceFormat}, the prose formats divisions and snippets are
 * written and converted in.
 */
export type AssetSourceFormat = "pretext" | GeneratorId;

/** An asset owned by a single project. */
export interface Asset {
  /**
   * Stable server-assigned identifier (hidden from users). Assets are
   * persisted through the project's nested `assets_attributes`, so a
   * freshly-created asset has **no** `id` until the project is saved and the
   * server mints one — the *absence* of an `id` is the signal that an asset is
   * new. The editor keys asset identity on `ref` (never `id`), so an id-less
   * asset is fully usable the instant it's added.
   */
  id?: string;
  /** Human-readable display title shown in the library UI. */
  title: string;
  /** Short reference used when authoring references, e.g. `"euler-painting"`.
   * Authors write e.g. `<plus:image ref="euler-painting"/>` and the build system
   * resolves it to the necessary core PreTeXt markup for that image.
   */
  ref?: string;
  /**
   * User-authored inner XML for the asset's `<image>` element — e.g. a
   * `<description>...</description>` block. Inserted verbatim as the children
   * of the generated element, after any auto-generated `<shortdescription>`
   * (see {@link shortDescription}).
   */
  source?: string;
  /**
   * Plain-text alt description for the image, rendered as a `<shortdescription>`
   * element that's auto-generated (and XML-escaped) as the first child of the
   * `<image>` element — distinct from {@link source}, which is raw,
   * user-authored XML.
   */
  shortDescription?: string;
  /**
   * Whether this asset is backed by an uploaded/fetched file rather than
   * being defined purely by `source`. File-based assets emit a `source`
   * attribute on the generated `<image>` element built from this asset's
   * {@link ref} plus a file extension (e.g. `ref="euler-painting"` with a PNG
   * upload emits `source="euler-painting.png"`); non-file assets carry no
   * `source` attribute and rely entirely on their authored `source` content.
   * Mirrors a host's own storage-origin distinction — e.g. this app's Rails
   * `Asset#kind` (`file`/`authored`) — rather than being derived by the
   * web-editor itself.
   */
  isFile?: boolean;
  /**
   * The language `source` is written in; absent means `"pretext"`. Chosen when
   * the asset is created, never inferred from the source, since it decides how
   * the asset is edited and previewed. A generator's id (`"prefigure"`) makes
   * this a *generated* asset (see `generatorFor`): `source` is that generator's
   * input, the document carries it wrapped in the generator's element
   * (`<prefigure>`, `<latex-image>`), and builds generate the picture from that; the browser's
   * render is stored with the asset like an upload, as a preview.
   */
  sourceFormat?: AssetSourceFormat;
  /**
   * For a generated asset: the sha256 of the render input (see
   * `generators/renderInput.ts`) the stored preview picture was built from.
   * Compared to the digest of the *current* source to decide whether the
   * picture is stale; never trusted as a boolean on its own.
   */
  previewInputDigest?: string;
  /**
   * Publicly accessible URL for the asset's full file, used for the "edit
   * asset" preview (`<img src={url}>`) and as the fallback thumbnail source
   * when {@link thumbnailUrl} isn't available. Its filename extension (if
   * any) is also used, as a fallback after {@link fileRef}, to determine the
   * extension appended to `ref` for the generated `<image source="...">`
   * attribute. The URL itself (e.g. a UUID-based storage key) is never
   * written into the document.
   */
  url?: string;
  /**
   * A small resized preview of the file, distinct from {@link url} (the full
   * file). Used for the asset rows' `<img src>` in the explorer's Assets
   * view. Undefined when no preview is possible (no file, or a
   * file type that can't be rastered) — callers should fall back to
   * {@link url} or a generic icon.
   */
  thumbnailUrl?: string;
  /**
   * The server-assigned storage filename for a file-backed asset (e.g. a
   * UUID-based key). Its extension, if present, is used to build the
   * `source` attribute of the generated `<image>` element as
   * `"{ref}.{extension}"` — the rest of this value (e.g. the UUID itself)
   * is never written into the document.
   *
   * Only meaningful when {@link isFile} is true.
   */
  fileRef?: string;
  /**
   * The bare filename extension of the attached file (no leading dot, e.g.
   * `"png"`), or undefined for a non-file asset. Shown alongside
   * {@link contentType} in the asset list as a quick-glance filetype hint.
   */
  extension?: string;
  /**
   * The attached file's MIME type (e.g. `"image/png"`), or undefined for a
   * non-file asset. Shown alongside {@link extension} in the asset list.
   */
  contentType?: string;
}

/**
 * A reusable source fragment owned by a single project, spliced into division
 * content wherever it's referenced by `<plus:snippet ref="..."/>` (which may
 * be repeated across, or within, divisions).
 */
export interface Snippet {
  /**
   * Stable server-assigned identifier (hidden from users). Snippets are
   * persisted through the project's nested `snippets_attributes`, so a
   * freshly-created snippet has **no** `id` until the project is saved and
   * the server mints one — the *absence* of an `id` is the signal that a
   * snippet is new. The editor keys snippet identity on `ref` (never `id`),
   * so an id-less snippet is fully usable the instant it's added.
   */
  id?: string;
  /**
   * Short reference used when authoring references, e.g. `"euler-formula"`.
   * Authors write e.g. `<plus:snippet ref="euler-formula"/>` and the build
   * system splices in this snippet's resolved `source`. Unique across every
   * Division, Asset, and Snippet in the project.
   */
  ref: string;
  /**
   * A plain-text name for the snippet, shown in the editor's lists and title
   * bar. Display only -- a snippet is spliced into its parent with no element
   * of its own, so nothing is built from it. Empty or absent means untitled,
   * and the `ref` is shown instead.
   */
  title?: string;
  /** The snippet's own source content, in `sourceFormat`. */
  source: string;
  /** The source format `source` is authored in. */
  sourceFormat: SnippetSourceFormat;
}

/**
 * What a record of the exercise pool is written in. `pretext` (or absent, as
 * on every record stored before the field) is the children of its element: an
 * `<exercise>`'s, written by the exercise designer, or an `<interactive>`'s,
 * written in the code editor. `doenetml` is a Doenet activity, edited in
 * Doenet's editor (`src/doenet/`), which is always an interactive.
 */
export type ExerciseSourceFormat = "pretext" | "doenetml";

/**
 * Which of the exercise pool's two kinds a record is. Absent means an
 * exercise, unless its format is DoenetML (see `isInteractive` in
 * `src/interactives/`). The host stores the two as kinds of their own.
 */
export type ExercisePoolKind = "exercise" | "interactive";

/**
 * A record of the exercise pool: an exercise, or an interactive (by its
 * {@link ExerciseSourceFormat}). The two share a pool, and so this type,
 * because the same placeholders resolve against both.
 *
 * An exercise is owned by a single project and placed wherever it's
 * referenced by `<plus:exercise ref="..."/>`. Stored like a {@link Division}:
 * `source` is the exercise's *body* -- the children of its `<exercise>` -- and
 * the element itself is built from the record's fields when the project is
 * assembled (`ref` as its `xml:id` and `label`, `title` as its `<title>`,
 * `attrs` as its other attributes). Edited with the exercise designer, never
 * as text, so its source is always PreTeXt.
 *
 * An interactive (`kind: "interactive"`) is stored the same way around its own
 * element: `source` is the inside of its `<interactive>` — slates, their
 * layout, instructions — written as PreTeXt in the code editor, and `attrs`
 * are the `<interactive>`'s attributes (`platform`, `aspect`, `source`, `css`,
 * …). The files those name are {@link ProjectFile}s. See `src/interactives/`.
 *
 * A Doenet activity (`sourceFormat: "doenetml"`) differs in what `source` and
 * `attrs` are: `source` is DoenetML, and `attrs` are the attributes of the
 * `<interactive platform="doenetml">` assembly builds from it (`width`, …),
 * not of the `<exercise>` — the wrapper the placement chooses
 * (`<plus:exercise>`, `<plus:project>`, a bare `<plus:interactive>`) needs
 * nothing of its own beyond the ref and title.
 */
export interface Exercise {
  /** See {@link ExercisePoolKind}. */
  kind?: ExercisePoolKind;
  /** Stable server-assigned identifier; see {@link Snippet.id}. */
  id?: string;
  /**
   * The exercise's one name: its placeholder's `ref`, and its `xml:id` and
   * `@label` (which Runestone keys student answers on). Unique across every
   * record in the project.
   */
  ref: string;
  /** The exercise's `<title>`, as PreTeXt inline markup. Empty means untitled. */
  title?: string;
  /** The children of the exercise's `<exercise>` element, as PreTeXt. */
  source: string;
  /**
   * The `<exercise>` element's attributes other than `xml:id` and `label`
   * (a Parsons problem's `language`, a free response's `attachment`, ...); for
   * a Doenet activity, the `<interactive>`'s.
   */
  attrs?: Record<string, string>;
  /** See {@link ExerciseSourceFormat}; absent means `"pretext"`. */
  sourceFormat?: ExerciseSourceFormat;
}

/** Payload emitted when a user submits feedback from the editor UI. */
export interface FeedbackSubmission {
  /** Location where feedback was submitted (for example, "main-editor"). */
  context: string;
  /** Optional email provided by the user when they want a response. */
  email?: string;
  /** Free-form feedback message. */
  message: string;
  /** Whether `currentSource` was included in this submission. */
  includeCurrentSource: boolean;
  /** Current source content when the user opted in. */
  currentSource?: string;
  /** Project URL associated with this feedback, when available. */
  projectUrl?: string;
  /** Optional source format metadata for routing/debugging. */
  sourceFormat?: SourceFormat;
  /** Optional title metadata for routing/debugging. */
  title?: string;
  /** Client-side timestamp of submission. */
  submittedAt: string;
}

/**
 * Represents the full content state of the editor at any point in time.
 * When `sourceFormat` is `"pretext"`, `pretextSource` mirrors `source`.
 * When `sourceFormat` is `"latex"`, `pretextSource` holds the result of
 * converting the LaTeX source, or `pretextError` holds a description of why
 * conversion failed.
 * In both cases, `docinfo` contains the pretext docinfo element, which will
 * be inserted into the pretext source when building the preview.  Consumers can use this to store macros
 * and similar document-wide information that may be needed for previewing or other derived state.
 */
export interface EditorContentState {
  /** The raw source string as typed/loaded by the user. */
  source: string;
  /** The format of `source`. */
  sourceFormat: SourceFormat;
  /**
   * The PreTeXt XML derived from `source`.
   * Present when conversion succeeded (or when the source is already PreTeXt).
   */
  pretextSource?: string;
  /**
   * Human-readable error message set when conversion from a non-PreTeXt
   * format fails.  When present, `pretextSource` will be undefined.
   */
  pretextError?: string;
  /** The docinfo element for a pretext document, which can contain macros and similar
   * document wide information.
   */
  docinfo?: string;
  /** The user-level common docinfo/preamble XML. */
  commonDocinfo?: string;
  /** Whether project rendering should use a user-level common docinfo/preamble. */
  useCommonDocinfo?: boolean;
}

/**
 * A division's change, as passed to `onContentChange`.  Extends
 * {@link EditorContentState} with the `xmlId` of the division the change
 * applies to, so it can describe a division content edit, a structural reorder
 * (which rewrites a parent division's content), or a document-wide docinfo
 * edit (reported against the root/document division).
 */
export interface EditorDivisionContentChange extends EditorContentState {
  kind?: "division";
  /**
   * The `xml:id` of the division whose content changed.  For document-wide
   * changes such as docinfo edits, this is the root/document division.
   */
  xmlId: string;
}

/**
 * A file in the external directory, named by its `path` there. Either an
 * interactive loads it — a script, a stylesheet, a GeoGebra applet
 * (`dots/main.js`), which is what the interactive's `source`, `css` or a
 * slate's `source` attribute says; by convention an interactive's own files are
 * in a folder named for it (`<ref>/<name>`), see `src/interactives/files.ts` —
 * or it is a data file, which the document uses (`data/budget.xlsx`), see
 * `src/dataFiles.ts`.
 *
 * A text file keeps its text in `source` and is edited in the code editor,
 * like a snippet. Anything else is `binary`: uploaded to the host, which
 * serves it at `url`, with nothing here to edit.
 */
export interface ProjectFile {
  /** Stable identifier; see {@link Snippet.id}. */
  id?: string;
  /**
   * The name the editor's own machinery knows the file by (its tab, its
   * collaborative text). An interactive's file is not placed, so nothing in
   * the document uses its ref, which never changes, where `path` may. A data
   * file's is the author's: `<plus:dataurl ref/>` names it.
   */
  ref: string;
  /** A data file's name in lists, and the text of a link to it. Plain text. */
  title?: string;
  /** Where the file is in the external directory, e.g. `dots/main.js`. */
  path: string;
  /** The file's text; empty for a binary file. */
  source: string;
  /** An uploaded file, whose bytes are with the host. */
  binary?: boolean;
  /** Where the host serves the file. */
  url?: string;
  contentType?: string;
  /**
   * What tells this version of the file from another, given only by a host
   * assembling a document to build: see `noteDiagramFiles`.
   */
  digest?: string;
}

/**
 * The kinds of project record the code editor opens besides a division: the
 * three a division embeds by `ref`, and a file an interactive loads.
 */
export type RecordKind = "snippet" | "exercise" | "asset" | "file";

/**
 * A project snippet's or asset's source, as typed into the code editor (or an
 * exercise's body, as written by the exercise designer) and passed to
 * `onContentChange`. The host keeps it with the rest of its unsaved
 * content and persists it the same way; `onSnippetUpdate`/`onAssetUpdate` are
 * for metadata edits only.
 */
export interface EditorRecordSourceChange {
  kind: RecordKind;
  /** The record's id (stable across renames), when the host gave it one. */
  id?: string;
  ref: string;
  source: string;
}

/**
 * The value passed to `onContentChange`: a division's change, or a snippet's
 * or asset's source. Narrow on `kind`.
 */
export type EditorContentChange =
  | EditorDivisionContentChange
  | EditorRecordSourceChange;
