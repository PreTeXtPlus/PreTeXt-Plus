import { Group, Panel, Separator } from "react-resizable-panels";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ForwardedRef,
  type ReactNode,
} from "react";
import clsx from "clsx";

import CodeEditor, {
  type CodeEditorHandle,
  type CodeEditorMenuState,
  type VirtualWrapper,
} from "./CodeEditor";
//import { VisualEditor } from "@pretextbook/visual-editor";
import LivePreview, { type LivePreviewHandle } from "./LivePreview";
import { previewRendererFor } from "./previewRenderer";
import { isLocalPreviewAvailable, type PreviewTheme } from "./wasmPreview";
import {
  buildPreviewLineMap,
  divisionForElementId,
  type PreviewLineMap,
} from "./previewSync";
import ImportDialog from "./ImportDialog";
import LatexCleanDialog from "./LatexCleanDialog";
import type { CleanFinding } from "../cleanFindings";
import ConvertToPretextDialog from "./ConvertToPretextDialog";
import DocinfoEditor from "./DocinfoEditor";
import FullSourceModal from "./FullSourceModal";
import { DialogHostContext } from "./dialogHost";
import { LockedFeaturesContext, type LockedFeatures } from "./lockedFeatures";
import NewItemPane from "./create/NewItemPane";
import type { NewDataFile } from "./create/NewDataFileForm";
import type { DuplicateFields } from "./create/DuplicateForm";
import { NO_DUPLICATE_SUPPORT, copyInteractive, type DuplicateSupport } from "../duplicate";
import EditorTargetBar from "./EditorTargetBar";
import EditorTabs, { type EditorTab } from "./EditorTabs";
import AssetPreview from "./AssetPreview";
import UploadedDataFile from "./UploadedDataFile";
import GeneratedAssetPreview, {
  type GeneratedAssetOutput,
  type GeneratedAssetPreviewHandle,
} from "./GeneratedAssetPreview";
import DataFilePreview from "./DataFilePreview";
import { generatorFor, runtimeFor, type GeneratorRuntimeConfigs } from "../generators";
import { editorConfigs } from "./editorConfigs";
import {
  editorTargetKey,
  resolveEditorTarget,
  type EditorTarget,
} from "./editorTarget";
import TopBar, {
  type TopBarAccountAreaHelpers,
  type TopBarPrimaryAction,
} from "./TopBar";
import type { SaveStatus } from "./SaveStatusIndicator";
import type { MenuEntry } from "./MenuDropdown";
import ProjectExplorer from "./ProjectExplorer";
import { backupXmlId } from "./toc/divisionActions";
import ErrorBoundary from "./ErrorBoundary";
import { applyReplacements } from "./projectFind";
import type { ProjectMatch } from "../types/projectScan";

import { DEFAULT_LANGUAGE } from "../languages";
import { proseFormatOf } from "../types/editor";
import type {
  EditorContentChange,
  EditorDivisionContentChange,
  Asset,
  GeneratorId,
  FeedbackSubmission,
  RecordKind,
  Exercise,
  ProjectFile,
  Snippet,
  SourceFormat,
  SnippetSourceFormat,
  EditorLanguage,
} from "../types/editor";
import type { Division, DivisionType, RootDivisionType } from "../types/sections";
import {
  createDivisionContent,
  parseDivisionRefsWithTypes,
  createDivisionWithId,
  insertDivisionRef,
  isMatterDivisionType,
  wrapDivisionForPreview,
  assembleExercisePreviewSource,
  assembleSnippetPreviewSource,
  snippetPreviewTitle,
  assembleProjectSource,
  assembleFullProjectSource,
  assemblePreviewContextSource,
  divisionToPretext,
  divisionWrapperLines,
  interactiveWrapperLines,
  splitDivisionSource,
  renameDivisionRef,
  renameAssetRef,
  removeAssetRef,
  renameSnippetRef,
  renameExerciseRef,
  renameDataFileRef,
  rewriteProgramFileRefs,
  removeSnippetRef,
  removeExerciseRef,
  removeDataFileRef,
  normalizeDivisionsOnLoad,
  isRootDivisionType,
  findDivisionParent,
} from "../sectionUtils";
import {
  defaultChildDivisionType,
  deriveXmlId,
  TYPE_FULL_LABELS,
  type EditDraft,
} from "./toc/types";
import { assetWrapperLines } from "../assetTransforms";
import ExerciseDesigner, { type ExerciseSourceValue } from "../exerciseDesigner/ExerciseDesigner";
import DoenetEditorPane from "./DoenetEditorPane";
import { effectiveDoenetmlVersion } from "../doenet";
import {
  attrsLoadingFile,
  attrsWithFileMoved,
  fileLanguage,
  fileName,
  fileOwnerRef,
  filesOfInteractive,
  interactiveFolder,
  isAuthoredInteractive,
  isTextFilePath,
  newFileRef,
  filePathInFolder,
  uniqueFilePath,
  type InteractiveTemplateFile,
} from "../interactives";
import {
  createAssemblyFiles,
  dataFilePath,
  dataFileSources,
  dataTextId,
  dataTextPlacements,
  isDataFile,
} from "../dataFiles";
import {
  addFileToAsset,
  assetsUsingFile,
  diagramFileName,
  diagramFiles,
  renameFileInAsset,
  renameFileInPretext,
} from "../diagramFiles";
import { newRecordId } from "../recordId";
import { normalizeLineEndings } from "../lineEndings";
import { projectRefs } from "../idRules";
import type { ConversionShare } from "@pretextbook/import/react";
import { takenImportIds, type EditorImportEngine } from "../importConvert";
import {
  createEditorStore,
  defaultTocCollapsed,
  isNarrowViewport,
  sameOpenItem,
  type CreateRequest,
  type DivisionChanges,
  type EditorCallbacks,
  type EditorStoreHandle,
  type OpenItem,
} from "../store/editorStore";
import { EditorStoreProvider } from "../store/EditorStoreProvider";
import { useEditorStore, useEditorStoreApi } from "../store/hooks";
import { CollabBridge } from "../collab/bridge";
import type { CollabSession } from "../collab/types";
import PresenceAvatars from "../collab/PresenceAvatars";
import { placementUses, type PlacementCheckInput } from "./editorConfigs/placementDiagnostics";
import { writtenIds } from "./editorConfigs/dataFileDiagnostics";
import type { DivisionRefCheckInput } from "./editorConfigs/divisionRefDiagnostics";
import type { InteractiveCheckInput } from "./editorConfigs/interactiveDiagnostics";
import { generatedImageResolver } from "../generators/previewImages";

/**
 * Default wording for the live preview's warning banner.
 *
 * The preview forces PreTeXt's portable-HTML mode and generates no assets, so
 * a real build genuinely can differ from what the author is looking at. The
 * text is a prop because embedders name that difference differently — the VS
 * Code extension talks about the publication file, this one about build
 * settings — but the fact is true for every host, so it is on by default.
 */
const DEFAULT_PREVIEW_BANNER_MESSAGE =
  "This is a quick preview. Your built output may look a little different, " +
  "and some generated images only appear after you build.";

// ── Public prop interface ─────────────────────────────────────────

export interface editorProps {
  /**
   * The docinfo element for a pretext document, which can contain macros and similar
   * document wide information.
   */
  docinfo?: string;
  /**
   * Optional user-level common docinfo/preamble that project docinfo can import.
   */
  commonDocinfo?: string;
  /**
   * Whether this project should use the user's common docinfo/preamble.
   */
  useCommonDocinfo?: boolean;
  /**
   * Called when the project-level "use common docinfo" choice changes.
   */
  onUseCommonDocinfoChange?: (value: boolean) => void;
  /**
   * Called when the user edits their common docinfo from the project dialog.
   */
  onCommonDocinfoChange?: (value: string) => void;
  /**
   * The document's content language (a BCP-47 code, e.g. `"en-US"`), written
   * as `@xml:lang` on the generated root element. Defaults to `"en-US"`.
   */
  language?: string;
  /**
   * Called when the user changes the document language.
   */
  onLanguageChange?: (value: string) => void;
  /**
   * Called whenever content changes — a division edit, a structural reorder
   * (which rewrites a parent division's content), a document-wide docinfo
   * edit, or a snippet's or asset's source typed into the code editor.  A
   * division's {@link EditorContentChange} carries its `xmlId` along with the
   * derived content state; a snippet's or asset's carries `kind`, `id`, `ref`
   * and `source`. Either way it is unsaved content the host persists with the
   * rest of its working copy.
   */
  onContentChange: (change: EditorContentChange) => void;
  /** Document title shown in the menu bar title field. */
  title?: string;
  /** Called when the user edits the title field. */
  onTitleChange?: (value: string) => void;
  /** If provided, a "Save & Close" row is rendered in the File menu. */
  onSaveAndClose?: () => void;
  /** Label for the Save & Close row.  Defaults to `"Save & Close"`. */
  saveAndCloseLabel?: string;
  /** Called when a user submits feedback from any built-in feedback link. */
  onFeedbackSubmit?: (feedback: FeedbackSubmission) => void | Promise<void>;
  /** Optional URL for the current project, included in feedback submissions. */
  projectUrl?: string;
  /** The signed-in user's email, if any — used to silently attach it to feedback submissions instead of asking for one. */
  userEmail?: string;
  /**
   * If provided, `onSave` is called on Ctrl+S in addition to `onSaveAndClose`.
   * Useful when the host wants a keyboard shortcut to trigger saving without
   * necessarily showing an explicit Save button.
   */
  onSave?: () => void;
  /**
   * Server-side preview build handler — **no longer required for a preview**.
   *
   * The full preview now renders in the browser via
   * `@pretextbook/pretext-html` (WebAssembly), so the preview toggle, rebuild
   * button and Ctrl+Enter shortcut are available to every host without any
   * wiring. This prop is the fallback for engines that lack WebAssembly JSPI
   * (currently non-Chromium browsers), where a local render is impossible: if
   * you must support those, keep providing it. It is also the way to get an
   * authoritative build from the real PreTeXt toolchain, which — unlike the
   * WASM renderer — can generate latex-image/sageplot assets.
   *
   * @param source - A standalone PreTeXt fragment document for just the
   * active division: wrapped in a synthetic `<pretext>`/`<book>`/`<article>`
   * root (as needed for the division's type) with `<docinfo>` inserted, but
   * with any `<plus:* ref="..."/>` placeholders inside the division left
   * unexpanded. Not the raw division content, and not the full document.
   * @param title - The current document title.
   * @param postToIframe - Helper to post a message into the preview iframe.
   * @param target - Which conversion this document needs: `"slides"` for a
   *   `<slideshow>` root, `"html"` otherwise. In pretext-html's vocabulary; a
   *   build server that names the deck conversion differently (the PreTeXt CLI
   *   calls it `revealjs`) should be translated to here, not upstream.
   */
  onPreviewRebuild?: (
    source: string,
    title: string,
    postToIframe: (url: string, data: unknown) => void,
    target: "html" | "slides",
  ) => void;
  /**
   * Drive the live preview's light/dark mode from the host's own theme, rather
   * than leaving the rendered page to decide from `localStorage` and
   * `prefers-color-scheme`.
   *
   * Leave unset unless the host actually has a theme to mirror: setting it
   * re-applies that theme on every rebuild, which would undo a choice the
   * author makes in the preview's own readability menu moments later.
   */
  previewTheme?: PreviewTheme;
  /**
   * Text of the dismissible banner across the top of the live preview, warning
   * that it is not a real build. Pass an empty string to suppress it.
   */
  previewBannerMessage?: string;
  /**
   * The project's publication file, as XML, for the live preview to render
   * with: numbering depths, knowls, exercise components and the like then
   * match what a build produces. The host resolves it (a project's build
   * settings may come from several places); the editor only passes it on.
   * Omit to preview with PreTeXt's defaults.
   */
  publication?: string;
  /**
   * URL of the preview render worker, for rendering previews off the main
   * thread so a long division never freezes the editor while it renders.
   * The host bundles this package's `preview-worker` export as an ES-module
   * Web Worker and passes the URL it is served from; see the README. Omit to
   * render on the main thread.
   */
  previewWorkerUrl?: string;
  /**
   * Whether the project builds an output that is not a web page — a PDF, an
   * EPUB, braille, LaTeX — where an `<interactive>` can only be a picture.
   * When true, an interactive with no `@preview` and no `<static>` is noted
   * in the code editor. Omit for a host with no notion of outputs.
   */
  hasStaticOutput?: boolean;
  /**
   * The tag name of this project's root element: `"article"` (default),
   * `"book"` or `"slideshow"`. When `"book"`, the TOC shows a chapter list that
   * expands to show sections. When `"slideshow"`, a preview of a single
   * non-root division is wrapped in `<slideshow>` rather than `<article>`, so
   * the renderer picks the reveal.js conversion with a root it can build.
   *
   * These are element names, not host-side project categories — a host that
   * models the article/book distinction some other way still has to name the
   * tag it wants synthesized.
   */
  projectType?: RootDivisionType;
  // ── Divisions API ────────────────────────────────────────────────────────────
  /**
   * Flat pool of all division records for this project.  The editor's content
   * is always sourced from these divisions.
   */
  divisions: Division[];

  /**
   * The `xmlId` of the root division (book, article, or slideshow).
   * When omitted the editor falls back to the first division with a root
   * type (`"book"`, `"article"`, `"slideshow"`).
   */
  rootDivisionId?: string;

  /**
   * The `xmlId` of the division currently open for editing (controlled).
   * When omitted the editor tracks active division internally (uncontrolled).
   */
  activeDivisionId?: string | null;

  /**
   * Called when the user clicks a division in the TOC to open it.
   * The host should update `activeDivisionId`.
   */
  onDivisionSelect?: (xmlId: string) => void;

  /**
   * Called when the user creates a new division via the TOC UI (including
   * an auto-create triggered by typing a new `<plus:TYPE ref="..."/>`
   * placeholder). `division` is the full local record — including the
   * `xmlId` the editor picked — and should be persisted as-is.
   *
   * The division is added to the local pool synchronously and immediately,
   * before this is called, so persistence never blocks the UI.
   *
   * The division arrives carrying an `id` the **editor** minted (a UUID — see
   * `src/recordId.ts`), and the host should persist the record *under that id*
   * rather than letting its database assign one. That is what lets a new
   * division exist in the shared document in the same tick as the placeholder
   * that references it, instead of appearing to collaborators only after a
   * round trip. It also means the host's create must be an upsert: the same
   * division may be sent more than once (this call, then the session leader's
   * next save), and both must converge on one row.
   *
   * The return value is not used. A host that fails to persist should simply
   * let the promise reject — the division stays in the pool and in the shared
   * doc, and the next save retries it.
   */
  onDivisionAdd?: (
    division: Division,
  ) => void | string | Promise<string | undefined | void>;

  /**
   * Converters the Tools → Import… dialog runs a file through when it is not
   * plain text — Word, EPUB, an archive of LaTeX. Order is precedence: a file
   * goes to the first engine that reads its extension. Omit it and the dialog
   * uses `@pretextbook/import`'s built-in converter alone.
   *
   * They come from the host because a remote converter needs its URL and its
   * credentials; fitting the result to the division being edited is this
   * component's. See `importConvert.ts`.
   *
   * An engine with an `experimentalNotice` has it shown in the dialog, and its
   * conversions are what `onImportShare` receives. One with a `lockedReason`
   * is never called; what it would read is shown grayed out with that reason.
   */
  importEngines?: EditorImportEngine[];

  /**
   * Called with each file an experimental import engine (one with an
   * `experimentalNotice`) converts, and the result or the error, when the
   * author ticks "Share conversion privately…" in the Import dialog. Omit it
   * and that checkbox is not shown. Not awaited; a rejection is logged and
   * otherwise ignored. It takes the same `ConversionShare` as the import
   * wizard's `shareConversion.onShare`, so a host can hand both one function.
   */
  onImportShare?: (share: ConversionShare) => void | Promise<void>;

  /**
   * Called when the user deletes a division via the TOC UI.
   */
  onDivisionRemove?: (xmlId: string) => void;

  /**
   * Called when the user renames, retypes, or changes the `xml:id` of a
   * division via the inline TOC edit form.
   */
  onDivisionUpdate?: (
    xmlId: string,
    changes: {
      title?: string;
      type?: DivisionType;
      xmlId?: string | null;
      sourceFormat?: import("../types/editor").SourceFormat;
      label?: string | null;
    },
  ) => void;

  // ── End divisions API ─────────────────────────────────────────────────────

  /**
   * Assets already associated with this project.  When omitted, the Assets
   * button and modal are hidden entirely.
   */
  projectAssets?: Asset[];
  /**
   * @deprecated Assets are no longer inserted at the cursor — adding an asset
   * now opens it, and the author copies its embed code from the settings
   * drawer. Retained for backward compatibility; it is no longer called. Use
   * the creation hooks (`onAssetUpload`) to learn when an asset enters the
   * project.
   */
  onAssetInsert?: (asset: Asset) => void;
  /**
   * Called when the user uploads an image file, or after `onAssetFetchUrl`
   * fetches an external URL. `title` is the human-readable title the user
   * entered in the modal (may differ from `file.name`) — persist it as the
   * asset's title rather than deriving one from the filename. `ref` is the
   * Reference ID the user chose in that form, checked against every ref the
   * editor knows of; it is absent for a Duplicate or a Replace, which give the
   * asset its ref afterwards, and the host then picks one of its own.
   */
  onAssetUpload?: (file: File, title?: string, ref?: string) => Promise<Asset>;
  /**
   * Called when the user adds an image by URL. Should fetch the URL
   * server-side (to avoid CORS) and return the raw file bytes — it must
   * NOT create a persisted asset. The returned file is then committed via
   * `onAssetUpload`, the same as a local file pick, with the user's entered
   * title passed as `onAssetUpload`'s second argument.
   */
  onAssetFetchUrl?: (url: string) => Promise<File>;
  /**
   * Called when the user creates a new authored (file-less) asset from the
   * "New asset" form's Custom tab, under the `ref` chosen there, and returns
   * the created asset — its `source` is empty until the user fills it in via the
   * code editor.
   */
  onCreateAuthored?: (title: string, ref?: string) => Promise<Asset>;
  /**
   * Called when the user creates a new generated asset (a PreFigure diagram, …)
   * from the "New asset" form's tab for that generator, under the `ref` chosen
   * there. The host persists an authored asset
   * whose source format is `generator` (the Rails host: `source_format`) and
   * whose `source` is the generator's starter source
   * (`generators[generator].starterSource`), and returns it.
   */
  onCreateGenerated?: (generator: GeneratorId, title: string, ref?: string) => Promise<Asset>;
  /**
   * Per-generator browser engines: where the host serves each generator's
   * worker and runtime files. Without an entry for a generator, its assets show
   * their stored picture and render nothing live — builds still generate them.
   * See `GeneratorRuntimeConfigs`.
   */
  generatorRuntimes?: GeneratorRuntimeConfigs;
  /**
   * A generated asset was rendered in the browser from its current source: the
   * host stores `output.svg` as the asset's file together with
   * `output.previewInputDigest`, and may return the asset as persisted: its
   * stored picture's fields (`url`, `thumbnailUrl`, `extension`, `contentType`,
   * `fileRef`, `previewInputDigest`) are taken onto the pool entry, nothing
   * else. Reject if the picture was not stored: the preview shows the error
   * and offers to try again. Fires once per distinct digest per session, plus
   * any retries after a rejection.
   */
  onAssetOutput?: (asset: Asset, output: GeneratedAssetOutput) => Promise<Asset | void> | void;
  /**
   * Where a generated asset's stored picture downloads from, for a host whose
   * `Asset.url` serves it inline or from another origin, where a link's
   * `download` attribute is ignored. Omitted, the link goes to `Asset.url`.
   */
  assetDownloadUrl?: (asset: Asset) => string | undefined;
  /**
   * Called when the user removes an asset from the project. Return a promise
   * if the removal is persisted asynchronously: the Replace flow awaits it
   * before handing the removed asset's `ref` to its replacement.
   */
  onAssetRemove?: (asset: Asset) => Promise<void> | void;
  /**
   * Called when the user saves a metadata edit to an existing asset from its
   * settings, and to give a Duplicate's or Replace's new record its fields.
   * (Source typed into the code editor arrives through `onContentChange`.)
   * The asset is identified by its `id` (stable across renames) and every
   * user-editable field on it may have changed — `ref`, `title` and `source` — so all three
   * must be persisted, not just the authored `source`. `ref` in particular is
   * the name every `<plus:* ref="..."/>` placeholder (and every built
   * `<image source>`) resolves against, so a rename that isn't stored leaves
   * the document pointing at an asset the host can no longer find.
   */
  onAssetUpdate?: (asset: Asset) => Promise<void> | void;
  /** If true, the explorer's Assets view and the "New Asset…" menu item are hidden. */
  hideAssets?: boolean;

  /**
   * Snippets already associated with this project. When omitted, the
   * Snippets button and modal are hidden entirely.
   */
  projectSnippets?: Snippet[];
  /**
   * Called when the user creates a new snippet from the "New snippet" form.
   * Host derives the record from `ref` (which the user typed directly, unlike
   * an asset's derived-from-title ref), the chosen `sourceFormat` (omitted
   * by callers predating it — treat as `"pretext"`) and an optional display
   * `title` (`""` for none), and returns the created snippet — its `source` is
   * empty until the user fills it in via the code editor.
   */
  onCreateSnippet?: (
    ref: string,
    sourceFormat?: SnippetSourceFormat,
    title?: string,
  ) => Promise<Snippet>;
  /**
   * Called when the user removes a snippet from the project.
   */
  onSnippetRemove?: (snippet: Snippet) => Promise<void> | void;
  /**
   * Called when the user saves a metadata edit to an existing snippet from its
   * settings, or duplicates one. (Source typed into the code editor arrives
   * through `onContentChange`.) The snippet is identified by its `id` (stable
   * across renames); `ref`, `source`, and `sourceFormat` may all have changed,
   * so all three must be persisted.
   */
  onSnippetUpdate?: (snippet: Snippet) => Promise<void> | void;
  /** If true, the explorer's Snippets view and the "New Snippet…" menu item are hidden. */
  hideSnippets?: boolean;

  /**
   * Interactive exercises already associated with this project. When omitted,
   * the Exercises view and the "New Exercise…" menu item are hidden.
   */
  projectExercises?: Exercise[];
  /**
   * Called when the user creates an exercise from the "New exercise" form,
   * with its ref, title and a blank body of the chosen type. The host persists
   * it and returns the created record (with its `id`).
   */
  onCreateExercise?: (exercise: Exercise) => Promise<Exercise>;
  /** Called when the user removes an exercise from the project. */
  onExerciseRemove?: (exercise: Exercise) => Promise<void> | void;
  /**
   * Called when an exercise's metadata changes: its title or ref from its
   * settings, or its `attrs` from the designer. (Its body arrives through
   * `onContentChange`, like a snippet's source.) Identified by `id`.
   */
  onExerciseUpdate?: (exercise: Exercise) => Promise<void> | void;
  /** If true, the explorer's Exercises view and the "New Exercise…" menu item are hidden. */
  hideExercises?: boolean;

  /**
   * The project's files: what its interactives load, and its data files (see
   * {@link ProjectFile}). Without the hooks below an interactive can be written
   * but has no files, and data files are listed but none can be added.
   */
  projectFiles?: ProjectFile[];
  /**
   * Called to create a text file — from a template, or one the author names —
   * with the `ref`, `path` and text it is to have, and a data file's `title`. The host persists it and
   * returns the created record (with its `id`).
   */
  onCreateFile?: (file: ProjectFile) => Promise<ProjectFile>;
  /**
   * Called to store an uploaded file that is not text (a GeoGebra applet, an
   * image, a spreadsheet) at `path`, under `ref`, with a data file's `title`.
   * The host returns the record, `binary`, with the `url` it serves the bytes at.
   */
  onFileUpload?: (file: File, path: string, ref: string, title?: string) => Promise<ProjectFile>;
  /**
   * Called when a file's `path` changes, or a data file's `ref` or `title`. (A text file's text arrives through
   * `onContentChange`, like a snippet's source.) Identified by `id`.
   */
  onFileUpdate?: (file: ProjectFile) => Promise<void> | void;
  /** Called when a file is removed from the project. */
  onFileRemove?: (file: ProjectFile) => Promise<void> | void;

  /**
   * The unified top bar: logo, then a title/language row above a
   * File/Edit/Insert/Tools/Help menu row, with the host's Account content
   * flush right. The host supplies the host-specific slots this
   * host-agnostic package cannot build itself.
   */
  topBar: {
    /** Rendered at the far left of the bar. Falls back to a plain "✏️" when omitted. */
    logo?: ReactNode;
    /**
     * Rendered flush right, spanning the bar's full height — e.g. the host's
     * Account dropdown menu. Omit to render no flush-right content. See
     * `TopBarProps.accountArea` for how it should fit compact viewports.
     */
    accountArea?: ReactNode;
    /**
     * Builds a "Help"/"Help & Feedback" menu rendered inline with
     * File/Edit/Insert/Tools/Language. Called with helpers (e.g.
     * `onGiveFeedback`) so the host's Help entries can trigger the feedback
     * dialog this package owns. Omit for no Help menu.
     */
    helpMenu?: (
      helpers: TopBarAccountAreaHelpers,
    ) => { label: string; entries: MenuEntry[] };
    /**
     * Host entries appended to the end of the Tools menu, below a separator —
     * e.g. links to the host's companion tools.
     */
    toolsEntries?: MenuEntry[];
    /**
     * Renders in place of the editable title control when set, for a host whose
     * reader can't rename the document (a read-only shared view).
     */
    titleOverride?: ReactNode;
    /**
     * The project's save state, shown beside the title. While it is `unsaved`
     * or `error` it offers to save now, which calls `onSave`. Omit to show
     * none.
     */
    saveStatus?: SaveStatus;
    /**
     * A labeled button at the right of the bar, before the account area —
     * the host's main way on from the editor, e.g. "Manage project" to its
     * project page.
     */
    primaryAction?: TopBarPrimaryAction;
  };

  /**
   * Real-time collaboration session. When provided, the editor binds its
   * buffers to the session's Y.Doc (per the schema in `src/collab/schema.ts`),
   * renders collaborator presence (avatar chips, remote cursors), and treats
   * the doc as the shared source of truth: remote structural changes flow into
   * the editor automatically, and local ones are mirrored into the doc. The
   * host owns the transport — creating, seeding, and syncing the doc — see
   * {@link CollabSession}. When omitted, nothing collaborative is loaded and
   * behavior is identical to previous versions.
   */
  collaboration?: CollabSession;

  /**
   * If true, the editor is read-only: Monaco is non-editable, the code-editor
   * toolbar shows only "Display Full Source", and TOC structural actions
   * (add/remove/edit/place a division) are hidden. Intended for a share view
   * where the viewer is not the document's author.
   */
  readOnly?: boolean;

  /**
   * Features this host can't offer but wants the author to know about, each
   * with the reason as a sentence ("Uploading images requires an account.").
   * They stay where they would be, grayed out, with the reason beside them or
   * on hover and focus. Things the host itself supplies carry a `lockedReason`
   * of their own instead: `topBar.primaryAction`, menu entries,
   * `importEngines` and `generatorRuntimes`.
   */
  lockedFeatures?: LockedFeatures;
}

const NOTHING_LOCKED: LockedFeatures = {};

// ── Helper: find the root division for a divisions pool ─────────────────────

const findRootDivision = (
  divisions: Division[],
  rootDivisionId?: string,
): Division | null =>
  divisions.find((d) =>
    rootDivisionId
      ? d.xmlId === rootDivisionId
      : d.type === "book" || d.type === "article" || d.type === "slideshow",
  ) ??
  divisions[0] ??
  null;

/** Whether two attribute maps hold the same pairs, in any order. */
const sameAttrs = (a: Record<string, string>, b: Record<string, string>): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

// ── Outer component: creates store + provides it ───────────────────────────

/**
 * Top-level editor component.  Creates the per-instance Zustand store and
 * wraps the inner component in the store's Context provider.
 */
/** What a host can ask of a mounted `Editors` through its `ref`. */
export interface EditorsHandle {
  /**
   * Deliver any edit the code editor is still holding to `onContentChange`,
   * synchronously. Typing reaches the host 500 ms late (the code editor
   * debounces it), so a host must call this before it saves, or before it
   * decides there is nothing to save — e.g. as the page unloads.
   */
  flushPendingEdits: () => void;
}

type RecordOf<K extends RecordKind> = K extends "snippet"
  ? Snippet
  : K extends "exercise"
    ? Exercise
    : K extends "file"
      ? ProjectFile
      : Asset;

/** A file that could not be added to an interactive, and what the host said. */
interface FileFailure {
  name: string;
  err: unknown;
}

/** Tell the author which files an interactive was made without; nothing if it has them all. */
const reportFileFailures = (done: string, failures: readonly FileFailure[]) => {
  if (failures.length === 0) return;
  const names = failures.map((f) => f.name).join(", ");
  const { err } = failures[0];
  window.alert(`${done}, but without ${names}. ${err instanceof Error ? err.message : ""}`.trim());
};

/** The store, doc and host operations `Editors` applies to one kind of record. */
interface RecordOps<T extends Snippet | Exercise | Asset | ProjectFile> {
  /** The live pool, read at call time. */
  pool: () => T[] | undefined;
  update: (record: T) => void;
  rename: (prevRef: string, record: T) => void;
  /** Rewrite every placeholder naming `from` to name `to`. */
  renameRefs: (from: string, to: string) => void;
  /** Write a metadata edit to the host. */
  persist?: (record: T) => Promise<void> | void;
  /** Mirror a metadata edit into the shared doc. */
  mirror: (record: T, prevRef?: string) => void;
}

const Editors = forwardRef(function Editors(
  props: editorProps,
  ref: ForwardedRef<EditorsHandle>,
) {
  // Store + bindCallbacks are created once per mount via lazy useState.
  // bindCallbacks is a plain function (not a React ref), so passing it during
  // render does not trigger the react-hooks/refs lint rule.
  const [handle] = useState<EditorStoreHandle>(() => {
    const initRootDivision = findRootDivision(
      props.divisions,
      props.rootDivisionId,
    );
    // A host need not have stored every division's type; fill in defaults
    // before seeding the store.
    const normalizedDivisions = normalizeDivisionsOnLoad(
      props.divisions,
      initRootDivision?.xmlId,
      props.projectType,
    );
    const normalizedRoot =
      normalizedDivisions.find((d) => d.xmlId === initRootDivision?.xmlId) ??
      initRootDivision;
    const initActiveId =
      props.activeDivisionId ?? normalizedRoot?.xmlId ?? null;
    const initActive =
      normalizedDivisions.find((d) => d.xmlId === initActiveId) ??
      normalizedRoot;

    return createEditorStore({
      source: initActive?.source ?? "",
      sourceFormat: initActive?.sourceFormat ?? "pretext",
      title: props.title || normalizedRoot?.title || "Document title",
      docinfo: props.docinfo ?? "",
      commonDocinfo: props.commonDocinfo ?? "",
      useCommonDocinfo: props.useCommonDocinfo ?? false,
      language: props.language || DEFAULT_LANGUAGE,
      divisions: normalizedDivisions,
      activeDivisionId: initActiveId,
      projectAssets: props.projectAssets,
      projectSnippets: props.projectSnippets,
      projectExercises: props.projectExercises,
      projectFiles: props.projectFiles,
      projectUrl: props.projectUrl,
    });
  });

  // The collaboration bridge lives beside the store for the whole mount (the
  // session is expected to be stable — hosts construct doc/awareness before
  // mounting). Attached in an effect so observers are torn down on unmount.
  const [bridge] = useState<CollabBridge | null>(() =>
    props.collaboration
      ? new CollabBridge(props.collaboration, handle.store)
      : null,
  );
  useEffect(() => {
    if (!bridge) return;
    bridge.attach();
    return () => bridge.detach();
  }, [bridge]);

  return (
    <EditorStoreProvider store={handle.store}>
      <LockedFeaturesContext.Provider value={props.lockedFeatures ?? NOTHING_LOCKED}>
        <EditorsInner
          {...props}
          bindCallbacks={handle.bindCallbacks}
          bridge={bridge}
          handleRef={ref}
        />
      </LockedFeaturesContext.Provider>
    </EditorStoreProvider>
  );
});

// ── Inner component: all editing logic ────────────────────────────────────

interface EditorsInnerProps extends editorProps {
  bindCallbacks: (cbs: EditorCallbacks) => void;
  bridge: CollabBridge | null;
  handleRef: ForwardedRef<EditorsHandle>;
}

const EditorsInner = (props: EditorsInnerProps) => {
  const { bindCallbacks, bridge } = props;

  // Re-render when the set of shared-doc entries changes outside React's flow
  // (a remote division or asset add/remove, or a local one) — the active
  // division's Y.Text is looked up per render.
  useSyncExternalStore(
    bridge?.subscribe ?? (() => () => {}),
    bridge?.getVersion ?? (() => 0),
  );

  /**
   * Group several local edits into one shared-document transaction, so peers
   * apply them together and never observe the intermediate state. A no-op
   * passthrough when collaboration is off.
   */
  const collabTransact = (run: () => void) => {
    if (bridge) bridge.transact(run);
    else run();
  };

  // ── Store reads (UI state owned by the store) ───────────────────────────
  const showLivePreview = useEditorStore((s) => s.showLivePreview);
  const previewScope = useEditorStore((s) => s.previewScope);
  const setPreviewScope = useEditorStore((s) => s.setPreviewScope);
  const isNarrowScreen = useEditorStore((s) => s.isNarrowScreen);
  const setIsNarrowScreen = useEditorStore((s) => s.setIsNarrowScreen);
  const activeTab = useEditorStore((s) => s.activeTab);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);
  const pasteAutoConvert = useEditorStore((s) => s.pasteAutoConvert);
  const togglePasteAutoConvert = useEditorStore(
    (s) => s.togglePasteAutoConvert,
  );
  const setIsTocCollapsed = useEditorStore((s) => s.setIsTocCollapsed);
  const showExplorerView = useEditorStore((s) => s.showExplorerView);
  const isImportDialogOpen = useEditorStore((s) => s.isImportDialogOpen);
  const isCleanDialogOpen = useEditorStore((s) => s.isCleanDialogOpen);
  const isConvertDialogOpen = useEditorStore((s) => s.isConvertDialogOpen);
  const isDocinfoEditorOpen = useEditorStore((s) => s.isDocinfoEditorOpen);
  const isFullSourceOpen = useEditorStore((s) => s.isFullSourceOpen);
  const openItem = useEditorStore((s) => s.openItem);
  const openDivision = useEditorStore((s) => s.openDivision);
  const openAsset = useEditorStore((s) => s.openAsset);
  const openSnippet = useEditorStore((s) => s.openSnippet);
  const openExercise = useEditorStore((s) => s.openExercise);
  const setOpenItem = useEditorStore((s) => s.setOpenItem);
  const openTabs = useEditorStore((s) => s.openTabs);
  const closeTab = useEditorStore((s) => s.closeTab);
  const creating = useEditorStore((s) => s.creating);
  const startCreate = useEditorStore((s) => s.startCreate);
  const openModal = useEditorStore((s) => s.openModal);
  const closeModal = useEditorStore((s) => s.closeModal);
  const syncState = useEditorStore((s) => s.syncState);

  // The project-asset pool is read from the store (authoritative), not props —
  // so an asset just uploaded/created is resolvable for editing immediately,
  // without waiting for the host to echo it back as a new `projectAssets` prop.
  const projectAssets = useEditorStore((s) => s.projectAssets);
  const addAssetToPool = useEditorStore((s) => s.addAssetToPool);
  const updateAssetInPool = useEditorStore((s) => s.updateAssetInPool);
  const renameAssetInPool = useEditorStore((s) => s.renameAssetInPool);
  const removeAssetFromPool = useEditorStore((s) => s.removeAssetFromPool);

  // Same rationale as `projectAssets`, for snippets.
  const projectSnippets = useEditorStore((s) => s.projectSnippets);
  const addSnippetToPool = useEditorStore((s) => s.addSnippetToPool);
  const updateSnippetInPool = useEditorStore((s) => s.updateSnippetInPool);
  const renameSnippetInPool = useEditorStore((s) => s.renameSnippetInPool);
  const removeSnippetFromPool = useEditorStore((s) => s.removeSnippetFromPool);

  // And for exercises.
  const projectExercises = useEditorStore((s) => s.projectExercises);
  const addExerciseToPool = useEditorStore((s) => s.addExerciseToPool);
  const updateExerciseInPool = useEditorStore((s) => s.updateExerciseInPool);
  const renameExerciseInPool = useEditorStore((s) => s.renameExerciseInPool);
  const removeExerciseFromPool = useEditorStore((s) => s.removeExerciseFromPool);
  // And for the project's files.
  const projectFiles = useEditorStore((s) => s.projectFiles);
  const addFileToPool = useEditorStore((s) => s.addFileToPool);
  const updateFileInPool = useEditorStore((s) => s.updateFileInPool);
  const renameFileInPool = useEditorStore((s) => s.renameFileInPool);
  const removeFileFromPool = useEditorStore((s) => s.removeFileFromPool);
  const openFile = useEditorStore((s) => s.openFile);

  // ── Authoritative editing buffer (read from the store, not props) ─────────
  // The store owns the live edit after the initial seed.  Reading these here
  // means a local edit displays immediately without the host having to echo
  // anything back as new props.
  const divisionsRaw = useEditorStore((s) => s.divisions);
  const divisions = useMemo(() => divisionsRaw ?? [], [divisionsRaw]);
  const storeApi = useEditorStoreApi();
  const title = useEditorStore((s) => s.title);
  const docinfo = useEditorStore((s) => s.docinfo);
  const commonDocinfo = useEditorStore((s) => s.commonDocinfo);
  const useCommonDocinfo = useEditorStore((s) => s.useCommonDocinfo);
  const language = useEditorStore((s) => s.language);

  // Editing-buffer mutators (optimistic; host callbacks fire as notifications).
  const applyExternalUpdate = useEditorStore((s) => s.applyExternalUpdate);
  const setDivisionContent = useEditorStore((s) => s.setDivisionContent);
  const patchDivision = useEditorStore((s) => s.patchDivision);
  const addDivisionToPool = useEditorStore((s) => s.addDivisionToPool);
  const removeDivisionFromPool = useEditorStore(
    (s) => s.removeDivisionFromPool,
  );
  const setTitle = useEditorStore((s) => s.setTitle);
  const setLanguage = useEditorStore((s) => s.setLanguage);
  const setDocinfo = useEditorStore((s) => s.setDocinfo);
  const startNewDivision = useEditorStore((s) => s.startNewDivision);

  const livePreviewRef = useRef<LivePreviewHandle>(null);
  const generatedPreviewRef = useRef<GeneratedAssetPreviewHandle>(null);
  const codeEditorRef = useRef<CodeEditorHandle>(null);
  useImperativeHandle(
    props.handleRef,
    () => ({
      flushPendingEdits: () => codeEditorRef.current?.flushPendingChange(),
    }),
    [],
  );
  // Monaco-derived state (undo/redo/selection/find-in-file + actions), lifted
  // from CodeEditor so TopBar can render the Edit/Insert/Tools toolbar
  // outside the code-editor panel. Null until CodeEditor's first report.
  const [codeEditorMenuState, setCodeEditorMenuState] =
    useState<CodeEditorMenuState | null>(null);
  // The root element below, where a dialog opened from the top bar portals
  // its overlay so it covers the whole editor (see `DialogHostContext`).
  const [dialogHost, setDialogHost] = useState<HTMLDivElement | null>(null);

  /**
   * Settle the code editor's debounced buffer into the pool, then read the pool
   * back from the store.
   *
   * A structural rewrite computes a division's next source from its current one
   * (append a `<plus:* ref/>`, rename the one already there), so it has to start
   * from what the author has actually typed. For the 500 ms the code editor's
   * debounce is holding a keystroke, `divisions` — this render's snapshot — is
   * not that: the rewrite would be computed from superseded text, and the
   * pending delivery would then land on top and undo it. Flushing first makes
   * the buffer the starting point; re-reading from the store is what makes the
   * flush visible here, since this render's `divisions` cannot change mid-event.
   */
  const settledDivisions = (): Division[] => {
    codeEditorRef.current?.flushPendingChange();
    return storeApi.getState().divisions ?? divisions;
  };

  // Source-cleanup findings for the review dialog. Local UI state, and read
  // from the code editor rather than derived from `divisionActiveSource`: the
  // store's copy of the source lags the model by the editor's 500ms debounce,
  // and a list that predates the author's last keystroke would offer fixes at
  // offsets that have already moved.
  const [cleanFindings, setCleanFindings] = useState<CleanFinding[]>([]);
  const refreshCleanFindings = () => {
    setCleanFindings(codeEditorRef.current?.getCleanFindings() ?? []);
  };
  const handleOpenCleanDialog = () => {
    refreshCleanFindings();
    openModal("isCleanDialogOpen");
  };
  // Recomputed after every apply, so fixed rows disappear and any finding the
  // fixes newly exposed shows up (rewrites cascade: `{\bf x}` becomes
  // `\textbf{x}`, which is then flagged as presentational).
  const handleApplyClean = (ruleIds?: string[]) => {
    codeEditorRef.current?.applyCleanFixes(ruleIds);
    refreshCleanFindings();
  };

  // ── What the code editor has open (derived from the store's pools) ───────
  const rootDivision = findRootDivision(divisions, props.rootDivisionId);

  // A division, a snippet or an asset — see `OpenItem`. Every division-only
  // feature below (preview, conversion, structural sync) reads
  // `activeDivision`, which is null while a snippet or asset is open.
  const editorTarget: EditorTarget | null = useMemo(
    () =>
      resolveEditorTarget(
        openItem,
        divisions,
        projectSnippets,
        projectAssets,
        rootDivision,
        projectExercises,
        projectFiles,
      ),
    [openItem, divisions, projectSnippets, projectAssets, rootDivision, projectExercises, projectFiles],
  );
  const editorKey = editorTargetKey(editorTarget);

  // The tab strip's entries. A tab whose item no longer resolves — its
  // record went with a pool the host replaced — is simply not shown; the
  // active one is drawn as whatever `editorTarget` fell back to.
  const editorTabs: EditorTab[] = useMemo(() => {
    const tabs: EditorTab[] = [];
    for (const item of openTabs) {
      const target = resolveEditorTarget(
        item,
        divisions,
        projectSnippets,
        projectAssets,
        null,
        projectExercises,
        projectFiles,
      );
      if (target && (target.kind === item.kind || sameOpenItem(item, openItem))) {
        tabs.push({ item: { kind: item.kind, ref: item.ref }, target });
      }
    }
    return tabs;
  }, [openTabs, openItem, divisions, projectSnippets, projectAssets, projectExercises, projectFiles]);

  const activeDivision =
    editorTarget?.kind === "division" ? editorTarget.division : null;

  const activeDivisionFormat = activeDivision?.sourceFormat ?? "pretext";

  // The code editor now shows (and edits) the division's full source,
  // wrapper tag included, rather than a stripped-down body — the wrapper
  // (with its xml:id/label attributes and title) is the source of truth.
  const divisionActiveSource = activeDivision?.source ?? "";

  // The buffer itself, whichever kind it is. An asset's source is PreTeXt
  // (it lands inside the generated `<image>`).
  const editorContent =
    editorTarget?.kind === "snippet"
      ? editorTarget.snippet.source
      : editorTarget?.kind === "asset"
        ? (editorTarget.asset.source ?? "")
        : editorTarget?.kind === "exercise"
          ? editorTarget.exercise.source
          : editorTarget?.kind === "file"
            ? editorTarget.file.source
            : divisionActiveSource;
  // An asset's source is only the inside of its generated `<image>`; the code
  // editor draws that wrapper, locked, around it (edited from Asset settings).
  // Keyed on the fields the wrapper reads, not the asset itself — the asset is
  // replaced on every source edit, which would redraw the wrapper each time.
  const editedAsset = editorTarget?.kind === "asset" ? editorTarget.asset : null;
  const isAssetOpen = editedAsset !== null;
  const assetWrapper: VirtualWrapper | undefined = useMemo(
    () =>
      editedAsset
        ? {
            ...assetWrapperLines(editedAsset),
            hoverMessage:
              "This markup is generated from the image — edit it from Image settings.",
          }
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isAssetOpen,
      editedAsset?.ref,
      editedAsset?.isFile,
      editedAsset?.fileRef,
      editedAsset?.shortDescription,
      editedAsset?.sourceFormat,
    ],
  );
  // An interactive's `<interactive>` is drawn around its body the same way,
  // from its ref and attributes (edited from Interactive settings).
  const editedInteractive =
    editorTarget?.kind === "exercise" && isAuthoredInteractive(editorTarget.exercise)
      ? editorTarget.exercise
      : null;
  const interactiveWrapper: VirtualWrapper | undefined = useMemo(
    () =>
      editedInteractive
        ? {
            ...interactiveWrapperLines(editedInteractive),
            hoverMessage:
              "This markup is generated from the interactive — edit it from Interactive settings.",
          }
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editedInteractive?.ref, editedInteractive?.attrs],
  );
  // A division's element — its type, id, title and label — is likewise drawn
  // around its body from its record (see `divisionWrapperLines`).
  const divisionWrapper: VirtualWrapper | undefined = useMemo(
    () =>
      editorTarget?.kind === "division" && activeDivision
        ? {
            ...divisionWrapperLines(activeDivision),
            hoverMessage:
              "This markup is generated from the division — edit it from Division settings.",
          }
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      editorTarget?.kind,
      activeDivision?.type,
      activeDivision?.xmlId,
      activeDivision?.title,
      activeDivision?.attrs,
      activeDivision?.sourceFormat,
    ],
  );
  const editorFormat: SourceFormat =
    editorTarget?.kind === "snippet"
      ? proseFormatOf(editorTarget.snippet.sourceFormat)
      : editorTarget?.kind === "asset" || editorTarget?.kind === "exercise" || editorTarget?.kind === "file"
        ? "pretext"
        : activeDivisionFormat;
  // What the open buffer is written in, for the code editor and its menus. Every
  // asset counts as PreTeXt to the project, but a generator's source may not be;
  // a raw snippet is plain text.
  const editorLanguage: EditorLanguage =
    (editorTarget?.kind === "asset" ? generatorFor(editorTarget.asset.sourceFormat)?.language : undefined) ??
    (editorTarget?.kind === "snippet" && editorTarget.snippet.sourceFormat === "raw" ? "raw" : undefined) ??
    // A file an interactive loads is whatever its name says it is.
    (editorTarget?.kind === "file" ? fileLanguage(editorTarget.file.path) : undefined) ??
    editorFormat;

  // ── Cross-division preview sync ──────────────────────────────────────────
  // Clicking inside a child division's content opens that division. Its line
  // cannot be revealed in the same tick: the editor is still holding the
  // previous division's source, and only picks up the new one on the next
  // render. Park the target and apply it once the switch has landed.
  const pendingRevealRef = useRef<{ xmlId: string; line: number } | null>(null);

  // The cursor's line in the open division, for the preview to follow (see
  // LivePreview's `cursorLine`). Reported by the code editor on every move —
  // except the moves *we* make with `revealLine`, which it keeps quiet about
  // so the preview is not scrolled back to where it was just clicked; those
  // are recorded here by hand. Tagged with its division so a stale line is
  // simply not read after a switch, rather than reset by an effect.
  const [cursorReport, setCursorReport] = useState<{
    xmlId: string;
    line: number;
  }>();
  const setPreviewCursorLine = (line: number) => {
    if (activeDivision) setCursorReport({ xmlId: activeDivision.xmlId, line });
  };
  const previewCursorLine =
    cursorReport && cursorReport.xmlId === activeDivision?.xmlId
      ? cursorReport.line
      : undefined;

  useEffect(() => {
    const pending = pendingRevealRef.current;
    if (!pending || activeDivision?.xmlId !== pending.xmlId) return;
    // CodeEditor's own content effect has already run (child effects fire
    // before their parent's), so its model holds this division's source.
    pendingRevealRef.current = null;
    codeEditorRef.current?.revealLine(pending.line);
    setCursorReport({ xmlId: pending.xmlId, line: pending.line });
  }, [activeDivision?.xmlId, divisionActiveSource]);

  // ── Cross-division find-result jump ──────────────────────────────────────
  // Mirrors pendingRevealRef above, for a click in the project-wide Find panel:
  // that click names a span (not just a line), and the target division may not
  // be the one currently open.
  const pendingFindRevealRef = useRef<{
    xmlId: string;
    range: ProjectMatch["range"];
  } | null>(null);

  useEffect(() => {
    const pending = pendingFindRevealRef.current;
    if (!pending || activeDivision?.xmlId !== pending.xmlId) return;
    pendingFindRevealRef.current = null;
    const { range } = pending;
    codeEditorRef.current?.revealRange(
      range.startLine,
      range.startCol,
      range.endLine,
      range.endCol,
    );
  }, [activeDivision?.xmlId, divisionActiveSource]);

  // Per-division line maps for the text currently rendered. Built lazily —
  // only a click needs them, and only a cross-division click needs more than
  // one — and discarded whenever the rendered text changes. Keyed on and built
  // against `previewSource`, the text the renderer was handed, because that is
  // what the source map's lines count from: for a division in context that is
  // the bare fragment, not the wrapped document, and building against the
  // wrapper put every click as many lines out as the `<pretext>`, docinfo and
  // `<article>` lines in front of it.
  const divisionMapCacheRef = useRef<{
    key: string;
    maps: Map<string, PreviewLineMap>;
  }>({ key: "", maps: new Map() });

  // ── Content-change emitter ───────────────────────────────────────────────
  // Single channel for every content change: a division edit, a structural
  // reorder, or a docinfo edit.  Always carries the affected division's xmlId.
  // Updates the store's pool optimistically first (so the edit displays without
  // the host echoing it back), then notifies the host.
  const emitContentChange = (
    xmlId: string,
    content: string,
    format: SourceFormat,
    extra?: Partial<EditorDivisionContentChange>,
  ) => {
    setDivisionContent(xmlId, content);
    // Mirror into the shared doc as a minimal diff. For Monaco keystrokes the
    // binding already wrote the precise delta, making this a no-op; for
    // whole-string rewrites (TOC reorder, metadata edits, conversions) this is
    // the write-through.
    bridge?.localContentChange(xmlId, content);
    props.onContentChange({
      xmlId,
      source: content,
      sourceFormat: format,
      pretextSource: format === "pretext" ? content : undefined,
      ...extra,
    });
  };

  // The remaining structural mutations follow the same pattern: update the
  // store's authoritative pool optimistically, then fire the (optional) host
  // callback as a persistence notification.
  const applyDivisionUpdate = (xmlId: string, changes: DivisionChanges) => {
    patchDivision(xmlId, changes);
    bridge?.localDivisionUpdate(xmlId, changes);
    props.onDivisionUpdate?.(xmlId, changes);
  };

  // Keep every `<plus:TYPE ref="..."/>` placeholder for a division in sync when
  // the division changes its own `xml:id` or type, so it stays placed in the
  // tree and each placeholder keeps naming what it actually references.
  //
  // Every division but the renamed one is rewritten, not just its parent: a
  // placeholder the author has commented out, to place the division later, has
  // no parent to find, and `renameDivisionRef` reaches into comments precisely
  // so that uncommenting it still resolves. A second placement elsewhere is
  // kept in step the same way. `renameDivisionRef` matches only the holder's own
  // syntax outside verbatim spans and writes the rewrite in that syntax, which
  // need not match the child's.
  //
  // The renamed division's own body is never touched: a stray
  // `\plus{handout}{self}` pasted into it is malformed markup, not a placement,
  // and rewriting it would clobber the child's freshly rewritten header.
  const syncParentDivisionRef = (
    oldXmlId: string,
    newXmlId: string,
    newType: DivisionType,
    // The pool to resolve the parent in. Defaults to this render's snapshot;
    // `applyDivisionMetadataEdit` passes the settled one, having flushed the
    // editor buffer before it started rewriting sources.
    pool: Division[] = divisions,
  ) => {
    for (const holder of pool) {
      if (holder.xmlId === oldXmlId) continue;
      const newContent = renameDivisionRef(
        holder.source,
        oldXmlId,
        newXmlId,
        newType,
        holder.sourceFormat,
      );
      if (newContent !== holder.source) {
        emitContentChange(holder.xmlId, newContent, holder.sourceFormat);
      }
    }
  };

  // Metadata edits from the settings drawer (and a new division's form). A
  // division's type, title, `xml:id` and label are fields of its record, never
  // part of its source, so an edit is a record patch — plus, for an id or type
  // change, keeping the parent's `<plus:* ref="..."/>` placeholder in sync.
  // This is the single validated, atomic place an `xml:id` rename happens.
  const applyDivisionMetadataEdit = (
    xmlId: string,
    changes: DivisionChanges,
  ) => {
    // The parent's source is about to be rewritten from what the pool holds,
    // so the author's un-delivered keystrokes have to be in the pool first —
    // otherwise the rewrite is computed from stale text and the debounce
    // reinstates it a moment later, leaving the parent pointing at the
    // pre-rename xml:id.
    const pool = settledDivisions();
    const division = pool.find((d) => d.xmlId === xmlId);
    if (!division) {
      applyDivisionUpdate(xmlId, changes);
      return;
    }

    const newXmlId = changes.xmlId || division.xmlId;
    const newType = changes.type ?? division.type;
    // Switching format is only offered for a brand-new, not-yet-saved division
    // (see SectionEditForm's `isNew`), so there's no existing body to
    // translate — start over from that format's blank template.
    const newSource =
      changes.sourceFormat !== undefined &&
      changes.sourceFormat !== division.sourceFormat
        ? createDivisionContent(changes.sourceFormat)
        : undefined;

    // One edit as far as the document is concerned: the record and the
    // parent's ref placeholder name the same xml:id, and a peer that observed
    // only one of them would see a placeholder pointing at neither the old id
    // nor the new one.
    collabTransact(() => {
      if (newSource !== undefined) {
        // Emit keyed on the OLD id — before the record is renamed below.
        emitContentChange(division.xmlId, newSource, changes.sourceFormat!);
      }
      applyDivisionUpdate(xmlId, { ...changes, xmlId: newXmlId });
      if (newXmlId !== division.xmlId || newType !== division.type) {
        syncParentDivisionRef(division.xmlId, newXmlId, newType, pool);
      }
    });

    // Follow an id rename so the user stays on the same division.
    if (newXmlId !== division.xmlId) {
      applyDivisionSelect(newXmlId);
    }
  };

  // Switch an unplaced division in for a placed one of the same type (a
  // conversion's backup, or an alternative version): each takes the other's body, format, title and attributes, and keeps its own
  // xml:id, type and place, so the document's structure is untouched and the
  // root can be switched like any other division. Swapping again switches
  // back. Children are placed by the bodies, so a child added to one version
  // only is unplaced while the other is in use.
  const handleSwapDivisionContents = (aXmlId: string, bXmlId: string) => {
    // Both bodies are about to be rewritten from the pool, so the open
    // buffer's undelivered typing has to be in it first.
    const pool = settledDivisions();
    const a = pool.find((d) => d.xmlId === aXmlId);
    const b = pool.find((d) => d.xmlId === bXmlId);
    if (!a || !b || a === b) return;
    collabTransact(() => {
      for (const [into, from] of [
        [a, b],
        [b, a],
      ] as const) {
        emitContentChange(into.xmlId, from.source, from.sourceFormat);
        applyDivisionUpdate(into.xmlId, {
          sourceFormat: from.sourceFormat,
          title: from.title,
          attrs: from.attrs ?? {},
        });
      }
    });
  };

  const applyDivisionAdd = (division: Division) => {
    // The record id is minted here rather than asked of the host. Creation
    // helpers set `id` to the xml:id (a display identity, and renameable), so
    // it is always replaced: `id` is the *record*'s identity, stable across
    // xml:id renames, and it is what keys the division in the shared document.
    // Having it up front is what lets the doc entry and the parent placeholder
    // that refers to it land in the same transaction — see handleDivisionAdd.
    const newDivision: Division = { ...division, id: newRecordId() };
    addDivisionToPool(newDivision);
    bridge?.localDivisionAdd(newDivision);
    // Nothing waits on the host: it persists under the id we just minted, and
    // a failure leaves the division in the doc for the next save to retry.
    void Promise.resolve(props.onDivisionAdd?.(newDivision)).catch(() => {
      /* host reports its own create failures */
    });
  };

  const applyDivisionRemove = (xmlId: string) => {
    removeDivisionFromPool(xmlId);
    bridge?.localDivisionRemove(xmlId);
    props.onDivisionRemove?.(xmlId);
  };

  // Push a type named by a parent's `<plus:TYPE ref="..."/>` placeholder onto
  // the division it points at. The mirror of `syncParentDivisionRef`, for when
  // the author edited the placeholder rather than the child. No recursion is
  // possible between the two: this only ever writes to a division other than
  // the one being edited, and the child→parent sync runs only for the division
  // whose editor produced the change.
  const applyDivisionRetype = (division: Division, type: DivisionType) => {
    applyDivisionUpdate(division.xmlId, { type });
  };

  const applyDivisionSelect = (xmlId: string) => {
    openDivision(xmlId);
    props.onDivisionSelect?.(xmlId);
  };

  // ── Editor tabs ──────────────────────────────────────────────────────────
  // Picking a tab is opening its item; the host hears of a division the same
  // way it would from the explorer. Closing one may land on another tab's
  // division, which the host is told about too.
  const handleTabSelect = (item: OpenItem) => {
    if (item.kind === "division") applyDivisionSelect(item.ref);
    else setOpenItem(item);
    codeEditorRef.current?.focus();
  };
  const handleTabClose = (item: OpenItem) => {
    const before = storeApi.getState().openItem;
    closeTab(item);
    const after = storeApi.getState().openItem;
    if (after !== before && after.kind === "division") {
      props.onDivisionSelect?.(after.ref);
    }
  };

  // ── Project-wide find/replace ────────────────────────────────────────────
  const handleJumpToMatch = (match: ProjectMatch) => {
    if (match.divisionId === activeDivision?.xmlId) {
      codeEditorRef.current?.revealRange(
        match.range.startLine,
        match.range.startCol,
        match.range.endLine,
        match.range.endCol,
      );
      return;
    }
    pendingFindRevealRef.current = { xmlId: match.divisionId, range: match.range };
    applyDivisionSelect(match.divisionId);
  };

  // Replace every one of `matches` with `replacement`, grouped by division so
  // each division's source is spliced once and emitted as a single content
  // change — mirrors `renameAssetRefEverywhere`'s "loop divisions, rewrite,
  // emit if changed" shape.
  const handleReplaceMatches = (matches: ProjectMatch[], replacement: string) => {
    const byDivision = new Map<string, ProjectMatch[]>();
    for (const match of matches) {
      const list = byDivision.get(match.divisionId) ?? [];
      list.push(match);
      byDivision.set(match.divisionId, list);
    }
    for (const [xmlId, divisionMatches] of byDivision) {
      const division = divisions.find((d) => d.xmlId === xmlId);
      if (!division) continue;

      // The open division has a live Monaco model: route the replacement
      // through it (an ordinary, undoable model edit — the onChange this
      // fires carries it into the store exactly like typing would) rather
      // than overwriting the pool directly. A division that isn't open has
      // no buffer to undo, so it falls back to the direct rewrite below —
      // the same "loop divisions, rewrite, emit if changed" shape as
      // renameAssetRefEverywhere.
      if (xmlId === activeDivision?.xmlId) {
        const applied = codeEditorRef.current?.applyEdits(
          divisionMatches.map((m) => ({
            startLine: m.range.startLine,
            startCol: m.range.startCol,
            endLine: m.range.endLine,
            endCol: m.range.endCol,
            text: replacement,
          })),
        );
        if (applied) continue;
      }

      const next = applyReplacements(division.source, divisionMatches, replacement);
      if (next !== division.source) {
        emitContentChange(xmlId, next, division.sourceFormat);
      }
    }
  };

  const handleOpenFindPanel = () => showExplorerView("find");

  // The active division converted to a complete, correctly-typed PreTeXt
  // element (see `divisionToPretext`). `undefined` when the division is PreTeXt
  // (no conversion) or conversion fails (so the convert action is disabled and
  // the preview falls back).
  const divisionConvertedPretext = useMemo(() => {
    if (!activeDivision || activeDivisionFormat === "pretext") return undefined;
    const xml = divisionToPretext({
      ...activeDivision,
      source: divisionActiveSource,
    });
    return /^<!-- conversion error/.test(xml.trim()) ? undefined : xml;
  }, [activeDivision, activeDivisionFormat, divisionActiveSource]);

  const handleDivisionContentChange = (newContent: string | undefined) => {
    if (!activeDivision) return;
    // The buffer is the division's body: its element — type, title, xml:id —
    // is drawn around it read-only and edited from the settings drawer, so
    // nothing typed here can rename or retype the division.
    const body = newContent || "";
    if (body === activeDivision.source) return;
    emitContentChange(activeDivision.xmlId, body, activeDivisionFormat);

    // Reconcile this division's child placeholders against the pool: a
    // `<plus:TYPE ref="id"/>` naming a type its target disagrees with retypes
    // the target.
    // The placeholder's tag is a mirror of the child's own type — the assembled
    // document ignores it entirely and uses the child's own element — so the two
    // must be kept equal from whichever side the author edited.
    const pool = new Map(divisions.map((d) => [d.xmlId, d]));
    for (const { xmlId, type, generic } of parseDivisionRefsWithTypes(
      body,
      activeDivisionFormat,
    )) {
      const child = pool.get(xmlId);
      // A placeholder naming no division is only flagged, with a quick fix to
      // create it (`handleCreateDivisionFromRef`). Creating it here, as the
      // author typed, made one stray division per keystroke of a ref being
      // edited to point somewhere else.
      if (!child) continue;
      // `generic` means the author wrote the untyped `division` alias, so `type`
      // is a default rather than a choice — never push it onto the child.
      if (generic || child.type === type) continue;
      // A placeholder pointing at the division that holds it is malformed
      // markup, not a placement (the assembler renders it as a circular
      // reference); acting on it would retype the division from a line inside
      // its own body. The root is likewise never retyped from a placeholder —
      // an `<article>` demoted to `<section>` has no valid document left.
      if (xmlId === activeDivision.xmlId) continue;
      if (rootDivision && xmlId === rootDivision.xmlId) continue;
      applyDivisionRetype(child, type);
      pool.set(xmlId, { ...child, type });
    }
  };

  // The quick fix on a placeholder naming no division (see
  // `editorConfigs/divisionRefDiagnostics.ts`): create it, in the open
  // division's format, with the type the placeholder's tag names. The
  // placeholder is already in place, so nothing else is written.
  const handleCreateDivisionFromRef = (xmlId: string, type: DivisionType) => {
    if (!activeDivision) return;
    if (divisions.some((d) => d.xmlId === xmlId)) return;
    applyDivisionAdd(createDivisionWithId(xmlId, type, activeDivisionFormat));
  };

  // Ctrl/Cmd+click on a `<plus:* ref/>` placeholder (see
  // `editorConfigs/refLinks.ts`): open what it names, as its explorer row
  // would. A ref naming nothing opens nothing; a division's placeholder already
  // carries the warning and quick fix for that.
  const handleOpenRef = (kind: OpenItem["kind"], ref: string) => {
    const exists =
      kind === "division"
        ? divisions.some((d) => d.xmlId === ref)
        : kind === "snippet"
          ? (projectSnippets ?? []).some((s) => s.ref === ref)
          : kind === "exercise"
            ? (projectExercises ?? []).some((e) => e.ref === ref)
            : kind === "file"
              ? (projectFiles ?? []).some((f) => f.ref === ref)
              : (projectAssets ?? []).some((a) => a.ref === ref);
    if (exists) handleTabSelect({ kind, ref });
  };

  const handleDivisionSelect = (xmlId: string) => {
    applyDivisionSelect(xmlId);
  };

  // Clicking the locked wrapper line in the code editor opens the division's
  // properties form in the settings drawer under the editor's title bar.
  // Clicking a locked wrapper line opens the open item's settings drawer, where
  // the properties those lines show are edited: a division's title/type/id,
  // an asset's alt text.
  const setSettingsDrawerOpen = useEditorStore((s) => s.setSettingsDrawerOpen);
  const handleRequestWrapperEdit = () => setSettingsDrawerOpen(true);

  // Opens a properties form for a new child of `parentXmlId` (or an unplaced
  // division, if `null`). Nothing is created here — the draft lives in the form
  // until the author saves it, so Cancel leaves the project exactly as it was
  // and the division is born with the id, type and format they chose rather
  // than a generated one that then has to be renamed everywhere.
  const handleDivisionAdd = (parentXmlId: string | null) => {
    const parent = parentXmlId
      ? divisions.find((d) => d.xmlId === parentXmlId)
      : undefined;
    // Start it out as a type the parent actually allows — a `<section>` under a
    // `<book>` is not a valid choice to be offering as the default.
    const type = defaultChildDivisionType(parent?.type ?? null);
    const title = `New ${TYPE_FULL_LABELS[type] ?? "Section"}`;
    // Write it in the parent's format, so an author working in LaTeX or
    // Markdown stays there without reaching for the Format dropdown. Front and
    // back matter are PreTeXt whatever the project is written in, so a preface
    // or appendix takes the root's format instead; so does an unplaced
    // division, which has no parent to follow.
    const formatSource =
      parent && !isMatterDivisionType(parent.type) ? parent : rootDivision;
    startNewDivision(parentXmlId, {
      title,
      type,
      xmlId: deriveXmlId(type, title),
      sourceFormat: formatSource?.sourceFormat ?? "pretext",
    });
  };

  // Creates the division a saved draft describes and places it under
  // `parentXmlId`. This is the only moment a new division is written: the
  // record, the parent's `<plus:* ref/>` placeholder and the host notification
  // all happen here, once, naming the id the author settled on.
  const handleDivisionCreate = (
    parentXmlId: string | null,
    draft: EditDraft,
  ) => {
    // The placeholder is appended to the parent's source, so that source has to
    // include whatever the author typed into it in the last 500 ms — otherwise
    // the pending keystroke lands afterwards and takes the placeholder back
    // out, orphaning the division being created.
    const parent = parentXmlId
      ? settledDivisions().find((d) => d.xmlId === parentXmlId)
      : undefined;
    // Front and back matter are PreTeXt and untitled whatever the draft
    // says, and start with what they must hold rather than a paragraph (see
    // `createDivisionContent`).
    const isMatter = isMatterDivisionType(draft.type);
    const sourceFormat = isMatter ? "pretext" : draft.sourceFormat;
    const newDiv: Division = {
      id: draft.xmlId,
      xmlId: draft.xmlId,
      title: isMatter ? "" : draft.title,
      type: draft.type,
      sourceFormat,
      source: createDivisionContent(
        sourceFormat,
        draft.type,
        rootDivision?.type,
      ),
    };
    // One transaction: the division's entry and the parent's `<plus:* ref/>`
    // placeholder pointing at it must reach peers together, or they briefly
    // render a reference to a division they don't have.
    collabTransact(() => {
      applyDivisionAdd(newDiv);
      if (parent) {
        emitContentChange(
          parent.xmlId,
          insertDivisionRef(
            parent.source,
            newDiv.xmlId,
            newDiv.type,
            null,
            parent.sourceFormat,
          ),
          parent.sourceFormat,
        );
      }
    });
    openDivision(newDiv.xmlId);
    // Drop focus straight into the code editor so the author can start typing
    // the body without an extra click. Only on create: cancelling a draft
    // leaves them where they were. Not now, though: the editor is still hidden
    // under the creation form, and a hidden element can't take focus. The
    // effect below does it once the form has gone.
    focusEditorWhenShownRef.current = true;
  };
  const focusEditorWhenShownRef = useRef(false);
  useEffect(() => {
    if (creating || !focusEditorWhenShownRef.current) return;
    focusEditorWhenShownRef.current = false;
    codeEditorRef.current?.focus();
  }, [creating]);

  // ── Asset embedding ─────────────────────────────────────────────────────
  // Assets are no longer inserted at the Monaco cursor (which silently fails
  // inside a division's locked header). Instead a newly added asset is dropped
  // into the project pool and opened (see `handleAssetCreated`), and the author
  // copies its embed code from the settings drawer to paste it where it belongs.
  const handleAssetAdded = (asset: Asset) => {
    // Add to the authoritative pool optimistically so it's editable immediately,
    // even before the host echoes it back as an updated `projectAssets` prop.
    // The host already learns of the asset through the creation hook that
    // produced it (`onAssetUpload`), so the deprecated `onAssetInsert` is no
    // longer fired here.
    addAssetToPool(asset);
    // Publishing to the shared doc is how *other* collaborators learn of it:
    // by the time this runs the host has already stored the file and handed
    // back a URL, so the entry carries everything a peer needs.
    bridge?.localAssetAdd(asset);
  };

  /**
   * A browser render of a generated asset, for the host to store. Nothing is
   * written until the host has stored it, so a failed upload leaves the asset
   * describing the picture it really has; the rejection goes back to the
   * preview, which reports it. Once stored, only the stored picture's fields —
   * its `url` and the digest it was rendered from — are laid onto the asset *as
   * it is now*: typing may have overtaken the render, so every other field,
   * the source above all, is newer than the record the render started from.
   * Hence the flush, as in `settledDivisions`: a keystroke the code editor's
   * debounce still holds is otherwise only in the buffer, and writing the
   * pool's older source to the doc would undo it. Peers learn the digest and
   * URL through the doc, the bytes through the host.
   */
  const handleAssetOutput = async (asset: Asset, output: GeneratedAssetOutput): Promise<void> => {
    if (!props.onAssetOutput) return;
    const persisted = await props.onAssetOutput(asset, output);
    codeEditorRef.current?.flushPendingChange();
    const current = storeApi
      .getState()
      .projectAssets?.find((a) => (asset.id ? a.id === asset.id : a.ref === asset.ref));
    if (!current) return;
    const updated: Asset = persisted
      ? {
        ...current,
        url: persisted.url,
        thumbnailUrl: persisted.thumbnailUrl,
        extension: persisted.extension,
        contentType: persisted.contentType,
        fileRef: persisted.fileRef,
        previewInputDigest: persisted.previewInputDigest ?? output.previewInputDigest,
      }
      : { ...current, previewInputDigest: output.previewInputDigest };
    updateAssetInPool(updated);
    bridge?.localAssetUpdate(updated);
  };

  const handleAssetRemove = (asset: Asset) => {
    // Optimistically drop it from the pool, then notify the host to persist.
    removeAssetFromPool(asset);
    bridge?.localAssetRemove(asset);
    props.onAssetRemove?.(asset);
  };

  // Replace swaps in a chosen/created asset and drops the old one, so it needs
  // a removal hook plus an upload source for the replacement.
  const canReplaceAsset = !!(props.onAssetRemove && props.onAssetUpload);

  /**
   * Replace an asset with the user's freshly created `newAsset` (from the
   * "Replace asset" form), then drop the old one. The new asset adopts the old
   * ref/title/source (`onAssetUpdate`) so the document's references don't move,
   * and it's safe because each asset owns its own file.
   */
  const handleAssetReplaceCommit = async (oldAsset: Asset, newAsset: Asset) => {
    const replaced: Asset = {
      ...newAsset,
      ref: oldAsset.ref,
      title: oldAsset.title,
      source: oldAsset.source,
      shortDescription: oldAsset.shortDescription,
    };
    // Drop the old asset *before* handing its ref to the replacement, and do
    // both against the host before touching the pool. Two reasons, one per
    // side of that ordering:
    //
    //  - A ref identifies an asset within its project, so a host that enforces
    //    that (ours does) rejects the rename while the old record still holds
    //    the ref. Removing first is what makes the rename land in the database
    //    rather than failing there and leaving the replacement under whatever
    //    ref its upload was given.
    //  - The pool is keyed by ref, and after the swap both assets share one,
    //    so the replacement simply takes the old asset's place there. Removing
    //    the old one from the pool instead would also close it in the editor
    //    (the open asset is matched by ref), sending the author to the root.
    await props.onAssetRemove?.(oldAsset);
    await props.onAssetUpdate?.(replaced);
    updateAssetInPool(replaced);
    // The replacement keeps the old ref, so peers see one asset swap its file
    // rather than a removal followed by an unrelated addition.
    collabTransact(() => {
      bridge?.localAssetAdd(replaced);
      bridge?.localAssetRemove(oldAsset);
    });
  };

  /**
   * Rewrite every `<plus:image ref="oldRef"/>` placeholder across all divisions
   * to `newRef`, routing each affected division through the unified
   * content-change channel so the edit is persisted and survives locked
   * regions. Used when an asset's ref is renamed or an unresolved placeholder
   * is linked to an asset whose ref differs.
   */
  const renameAssetRefEverywhere = (oldRef: string, newRef: string) => {
    if (oldRef === newRef) return;
    for (const division of divisions) {
      const next = renameAssetRef(division.source, oldRef, newRef);
      if (next !== division.source) {
        emitContentChange(division.xmlId, next, division.sourceFormat);
      }
    }
  };

  /** Delete every `<plus:image ref="ref"/>` placeholder for an unresolved ref. */
  const removeAssetRefEverywhere = (ref: string) => {
    for (const division of divisions) {
      const next = removeAssetRef(division.source, ref);
      if (next !== division.source) {
        emitContentChange(division.xmlId, next, division.sourceFormat);
      }
    }
  };

  // ── Snippet embedding ─────────────────────────────────────────────────────
  // Mirrors "Asset embedding" above: a newly added snippet is dropped into the
  // project pool and opened (see `handleSnippetCreated`), and the author copies
  // its embed code from the settings drawer to paste it where it belongs.
  const handleSnippetAdded = (snippet: Snippet) => {
    addSnippetToPool(snippet);
    bridge?.localSnippetAdd(snippet);
  };

  const handleSnippetRemove = (snippet: Snippet) => {
    removeSnippetFromPool(snippet);
    bridge?.localSnippetRemove(snippet);
    props.onSnippetRemove?.(snippet);
  };

  /**
   * Rewrite every `<plus:snippet ref="oldRef"/>` placeholder across all
   * divisions to `newRef`. Mirrors `renameAssetRefEverywhere`.
   */
  const renameSnippetRefEverywhere = (oldRef: string, newRef: string) => {
    if (oldRef === newRef) return;
    for (const division of divisions) {
      const next = renameSnippetRef(division.source, oldRef, newRef);
      if (next !== division.source) {
        emitContentChange(division.xmlId, next, division.sourceFormat);
      }
    }
  };

  /** Delete every `<plus:snippet ref="ref"/>` placeholder for an unresolved ref. */
  const removeSnippetRefEverywhere = (ref: string) => {
    for (const division of divisions) {
      const next = removeSnippetRef(division.source, ref);
      if (next !== division.source) {
        emitContentChange(division.xmlId, next, division.sourceFormat);
      }
    }
  };

  // ── Exercises ─────────────────────────────────────────────────────────────
  // Handled like snippets: a new exercise joins the pool and the doc, and its
  // placeholders are renamed or removed across every division with it.
  const handleExerciseAdded = (exercise: Exercise) => {
    addExerciseToPool(exercise);
    bridge?.localExerciseAdd(exercise);
  };

  const handleExerciseRemove = (exercise: Exercise) => {
    // An interactive's own files go with it.
    if (isAuthoredInteractive(exercise)) {
      for (const file of filesOfInteractive(exercise.ref, storeApi.getState().projectFiles)) {
        handleFileRemove(file);
      }
    }
    removeExerciseFromPool(exercise);
    bridge?.localExerciseRemove(exercise);
    props.onExerciseRemove?.(exercise);
  };

  // ── Files (what interactives load) ────────────────────────────────────────
  // A text file is handled like a snippet: it joins the pool and the doc, and
  // its text is typed in the code editor. A binary one is like an asset: the
  // host has its bytes before anyone hears of it.
  const handleFileAdded = (file: ProjectFile) => {
    addFileToPool(file);
    bridge?.localFileAdd(file);
  };

  const handleFileRemove = (file: ProjectFile) => {
    removeFileFromPool(file);
    bridge?.localFileRemove(file);
    void props.onFileRemove?.(file);
  };

  /** A path in `folder` for a file named `name`, that no file has yet. */
  const freeFilePath = (folder: string, name: string): string => {
    const state = storeApi.getState();
    return uniqueFilePath(
      filePathInFolder(folder, name) || `${folder}file`,
      new Set((state.projectFiles ?? []).map((f) => f.path)),
    );
  };

  /**
   * Make a file at `path`: a text file from `content` when it is a string, an
   * upload otherwise. Throws what the host throws, for the form that asked. A
   * data file has the ref and title its author gave it.
   */
  const createFile = async (
    path: string,
    content: string | File,
    named?: { ref: string; title: string },
  ): Promise<ProjectFile> => {
    const ref = named?.ref ?? newFileRef(projectRefs(storeApi.getState()));
    let created: ProjectFile;
    if (typeof content === "string") {
      const draft: ProjectFile = {
        id: newRecordId(), ref, path, source: content, ...(named && { title: named.title }),
      };
      created = props.onCreateFile ? await props.onCreateFile(draft) : draft;
    } else {
      if (!props.onFileUpload) throw new Error("Uploading files is not supported here.");
      created = await props.onFileUpload(content, path, ref, named?.title);
    }
    handleFileAdded(created);
    return created;
  };

  /**
   * Add a file to an interactive's folder — typed (`content` a string, possibly
   * empty), or chosen from disk — and have the interactive load it when it is
   * a script or a stylesheet. A chosen text file is read here, so it is edited
   * from then on like one that was typed.
   */
  const addInteractiveFile = async (interactiveRef: string, name: string, content: string | File) => {
    const path = freeFilePath(interactiveFolder(interactiveRef), name);
    const body =
      typeof content !== "string" && isTextFilePath(path)
        ? normalizeLineEndings(await content.text())
        : content;
    const file = await createFile(path, body);
    const interactive = storeApi.getState().projectExercises?.find((e) => e.ref === interactiveRef);
    if (interactive) {
      const attrs = attrsLoadingFile(interactive.attrs, file.path);
      if (attrs !== (interactive.attrs ?? {})) await saveRecord("exercise", { ...interactive, attrs }, interactive.ref);
    }
    return file;
  };

  /** Every interactive that names `path` in its attributes is told it is now `to` (or gone). */
  const moveFileInInteractives = async (path: string, to?: string) => {
    for (const record of storeApi.getState().projectExercises ?? []) {
      if (!isAuthoredInteractive(record)) continue;
      const attrs = attrsWithFileMoved(record.attrs, path, to);
      if (JSON.stringify(attrs) !== JSON.stringify(record.attrs ?? {})) {
        await saveRecord("exercise", { ...record, attrs }, record.ref);
      }
    }
  };

  /** Give a file a new name in its folder; the interactives loading it follow. */
  const renameFile = async (file: ProjectFile, name: string) => {
    const folder = file.path.slice(0, file.path.lastIndexOf("/") + 1);
    const wanted = filePathInFolder(folder, name);
    if (!wanted || wanted === file.path) return;
    const path = freeFilePath(folder, name);
    const current = storeApi.getState().projectFiles?.find((f) => f.ref === file.ref) ?? file;
    await saveRecord("file", { ...current, path }, current.ref);
    await moveFileInInteractives(file.path, path);
  };

  /** Remove a file from the project, and from every interactive that loads it. */
  const removeFile = async (file: ProjectFile) => {
    handleFileRemove(file);
    await moveFileInInteractives(file.path);
  };

  /**
   * Save an edit to an exercise-pool record's fields. An interactive that is
   * renamed takes its folder with it: its files move to the new folder and its
   * attributes name them there. The slate ids in its body are the author's
   * and stay as they are.
   */
  const saveExercise = async (exercise: Exercise, prevRef: string) => {
    if (!isAuthoredInteractive(exercise) || exercise.ref === prevRef) {
      await saveRecord("exercise", exercise, prevRef);
      return;
    }
    const from = interactiveFolder(prevRef);
    const moves = filesOfInteractive(prevRef, storeApi.getState().projectFiles).map((file) => ({
      ref: file.ref,
      from: file.path,
      to: `${interactiveFolder(exercise.ref)}${file.path.slice(from.length)}`,
    }));
    let attrs = exercise.attrs;
    for (const move of moves) attrs = attrsWithFileMoved(attrs, move.from, move.to);
    await saveRecord("exercise", { ...exercise, attrs }, prevRef);
    for (const move of moves) {
      const file = storeApi.getState().projectFiles?.find((f) => f.ref === move.ref);
      if (file) await saveRecord("file", { ...file, path: move.to }, file.ref);
    }
  };

  // ── Data files (see `src/dataFiles.ts`) ───────────────────────────────────
  /**
   * Follow a data file's new ID, or its removal (`newRef` null), wherever the
   * document may name it: in the placeholders of a division, a snippet or an
   * exercise, and in the `add-files` of a program, which names the ID of a
   * placement. Starts from what the author has typed, as every rewrite of a
   * source must (see `settledDivisions`).
   */
  const rewriteDataFileRefs = (oldRef: string, newRef: string | null) => {
    if (oldRef === newRef) return;
    settledDivisions();
    const state = storeApi.getState();
    const sources = dataFileSources({
      divisions: state.divisions,
      snippets: state.projectSnippets,
      exercises: state.projectExercises,
    });
    const ids = new Map<string, string | null>([[oldRef, newRef]]);
    for (const placement of dataTextPlacements(sources)) {
      if (placement.ref === oldRef) {
        ids.set(dataTextId(placement), newRef && dataTextId({ ...placement, ref: newRef }));
      }
    }
    const renameId = (id: string) => ids.get(id) ?? (ids.has(id) ? null : id);
    for (const { kind, ref, source, sourceFormat } of sources) {
      const placeholders =
        newRef === null ? removeDataFileRef(source, oldRef) : renameDataFileRef(source, oldRef, newRef);
      const next = sourceFormat === "pretext" ? rewriteProgramFileRefs(placeholders, renameId) : placeholders;
      if (next === source) continue;
      if (kind === "division") emitContentChange(ref, next, sourceFormat);
      else applyRecordSourceChange(kind, ref, next);
    }
  };
  const removeDataFileRefs = (ref: string) => rewriteDataFileRefs(ref, null);

  const createDataFile = ({ ref, title, name, content }: NewDataFile) =>
    createFile(dataFilePath(name), content, { ref, title });

  /**
   * Follow a data file's new file name wherever a diagram reads it, which it
   * does by that name: in an image's source, and in a figure written out in a
   * division, a snippet or an exercise.
   */
  const renameFileInDiagrams = (from: string, to: string) => {
    settledDivisions();
    const state = storeApi.getState();
    for (const asset of state.projectAssets ?? []) {
      if (asset.ref) applyRecordSourceChange("asset", asset.ref, renameFileInAsset(asset, from, to));
    }
    const sources = dataFileSources({
      divisions: state.divisions, snippets: state.projectSnippets, exercises: state.projectExercises,
    });
    for (const { kind, ref, source, sourceFormat } of sources) {
      const next = sourceFormat === "pretext" ? renameFileInPretext(source, from, to) : source;
      if (next === source) continue;
      if (kind === "division") emitContentChange(ref, next, sourceFormat);
      else applyRecordSourceChange(kind, ref, next);
    }
  };

  /** Save a data file's title, ID or path. Its text may have been typed since the drawer was drawn. */
  const saveDataFile = async (file: ProjectFile, prevRef: string) => {
    settledDivisions();
    const current = storeApi.getState().projectFiles?.find((f) => f.ref === prevRef);
    await saveRecord("file", { ...file, source: current?.source ?? file.source }, prevRef);
    if (current && current.path !== file.path) {
      collabTransact(() => renameFileInDiagrams(diagramFileName(current), diagramFileName(file)));
    }
  };

  /** Have a diagram read a data file. False when its source has nowhere to say so. */
  const readFileInAsset = (asset: Asset, file: ProjectFile): boolean => {
    settledDivisions();
    const current = storeApi.getState().projectAssets?.find((a) => a.ref === asset.ref);
    const next = current && addFileToAsset(current, file);
    if (!next || !asset.ref) return false;
    applyRecordSourceChange("asset", asset.ref, next);
    return true;
  };

  const removeDataFile = (file: ProjectFile) =>
    collabTransact(() => {
      removeDataFileRefs(file.ref);
      handleFileRemove(file);
    });

  /** {@link renameSnippetRefEverywhere}, for `<plus:exercise ref/>` placeholders. */
  const renameExerciseRefEverywhere = (oldRef: string, newRef: string) => {
    if (oldRef === newRef) return;
    for (const division of divisions) {
      const next = renameExerciseRef(division.source, oldRef, newRef);
      if (next !== division.source) {
        emitContentChange(division.xmlId, next, division.sourceFormat);
      }
    }
  };

  /** Delete every `<plus:exercise ref="ref"/>` placeholder for an unresolved ref. */
  const removeExerciseRefEverywhere = (ref: string) => {
    for (const division of divisions) {
      const next = removeExerciseRef(division.source, ref);
      if (next !== division.source) {
        emitContentChange(division.xmlId, next, division.sourceFormat);
      }
    }
  };

  // ── Creation form results ────────────────────────────────────────────────
  // What the "New snippet" / "New asset" forms (`create/NewItemPane.tsx`) do
  // with the record the host created: add it to the project, bind the
  // placeholder it was created for or take over the asset it replaces, and
  // open it in the editor.
  //
  // A host request can't be called back, so a result that arrives after its
  // form was abandoned (the author opened another item mid-upload) is
  // dropped: the author is no longer waiting for it, and for "Replace image…"
  // acting on it would delete the asset they decided to keep. The host's own
  // record stays, and reaches the pool as an unused one on its next refetch.
  const isCurrentRequest = (request: CreateRequest) =>
    storeApi.getState().creating === request;

  const handleSnippetCreated = (
    snippet: Snippet,
    request: CreateRequest & { kind: "snippet" },
  ) => {
    if (!isCurrentRequest(request)) return;
    handleSnippetAdded(snippet);
    if (request.resolveRef) {
      renameSnippetRefEverywhere(request.resolveRef, snippet.ref);
    }
    openSnippet(snippet.ref);
  };

  const handleExerciseCreated = (
    exercise: Exercise,
    request: CreateRequest & { kind: "exercise" },
  ) => {
    if (!isCurrentRequest(request)) return;
    handleExerciseAdded(exercise);
    if (request.resolveRef) {
      renameExerciseRefEverywhere(request.resolveRef, exercise.ref);
    }
    openExercise(exercise.ref);
    // An interactive opens on its body; show its embed code this once.
    if (isAuthoredInteractive(exercise)) setSettingsDrawerOpen(true);
  };

  /**
   * An interactive was created from a template: make the files the template
   * starts it with, in its folder. The record already names them in its
   * attributes, so nothing else changes. A file that cannot be made (the
   * account may have no room for it) is reported and the rest still are: the
   * interactive exists either way.
   */
  const createInteractiveFiles = async (exercise: Exercise, files: InteractiveTemplateFile[]) => {
    const failures: FileFailure[] = [];
    for (const file of files) {
      try {
        await createFile(`${interactiveFolder(exercise.ref)}${file.name}`, file.source);
      } catch (err) {
        console.error(`Could not create ${file.name} for interactive ${exercise.ref}`, err);
        failures.push({ name: file.name, err });
      }
    }
    reportFileFailures("The interactive was created", failures);
  };

  const handleDataFileCreated = (file: ProjectFile, request: CreateRequest & { kind: "file" }) => {
    if (!isCurrentRequest(request)) return;
    if (request.resolveRef) rewriteDataFileRefs(request.resolveRef, file.ref);
    const image = request.forAsset && storeApi.getState().projectAssets?.find((a) => a.ref === request.forAsset);
    if (image && image.ref) {
      if (!request.missingName) readFileInAsset(image, file);
      else if (request.missingName !== diagramFileName(file)) {
        applyRecordSourceChange(
          "asset", image.ref, renameFileInAsset(image, request.missingName, diagramFileName(file)),
        );
      }
      // Back to the diagram, unless there is still the data to type.
      if (file.binary || file.source) {
        openAsset(image.ref);
        return;
      }
    }
    openFile(file.ref);
    // Its embed code is what the author needs next.
    setSettingsDrawerOpen(true);
  };

  const handleAssetCreated = async (
    asset: Asset,
    request: CreateRequest & { kind: "asset" },
  ) => {
    if (!isCurrentRequest(request)) return;
    if (request.replaceRef) {
      const old = projectAssets?.find((a) => a.ref === request.replaceRef);
      if (old) {
        // Close the form first: the swap below awaits the host, and the
        // replacement opens under the old ref once it lands.
        openAsset(request.replaceRef);
        await handleAssetReplaceCommit(old, asset);
      }
      return;
    }
    handleAssetAdded(asset);
    if (!asset.ref) return;
    if (request.resolveRef) {
      renameAssetRefEverywhere(request.resolveRef, asset.ref);
    }
    openAsset(asset.ref);
    // A new asset shows its settings — its embed code is what the author
    // needs next — even an authored one, whose drawer is otherwise shut.
    setSettingsDrawerOpen(true);
  };

  // ── Duplicate ────────────────────────────────────────────────────────────
  // A copy is a new record made with the kind's own creation hook, then given
  // the original's source (and whatever else the hook can't take) — so a host
  // needs nothing duplicate-specific, only the hooks below for each kind.
  const duplicateSupport: DuplicateSupport = props.readOnly
    ? NO_DUPLICATE_SUPPORT
    : {
      division: true,
      snippet: !!(props.onCreateSnippet && props.onSnippetUpdate),
      exercise: !!props.onCreateExercise,
      fileAsset: !!(props.onAssetUpload && props.onAssetFetchUrl && props.onAssetUpdate),
      authoredAsset: !!(props.onCreateAuthored && props.onAssetUpdate),
      generatedAsset: !!(props.onCreateGenerated && props.onAssetUpdate),
      uploadedFile: !!(props.onFileUpload && props.onAssetFetchUrl),
    };

  /**
   * Make the copy the "Duplicate" form describes: a new record of the
   * original's kind, type and format under the author's ref and title, with
   * `source` (the original's, its inner ids made unique — see `copySource`).
   * A division is placed right after the original; anything else is left
   * unused, like any new snippet or asset, for its embed code to be pasted.
   *
   * The copy joins the pool and the doc even if the author has left the form
   * meanwhile — the host has made it either way — but is opened only if they
   * are still waiting on it.
   */
  const handleDuplicate = async (
    request: CreateRequest & { kind: "duplicate" },
    { ref, title, source, renamed }: DuplicateFields,
  ): Promise<void> => {
    const { of } = request;
    const state = storeApi.getState();
    const missing = () => new Error(`"${of.ref}" no longer exists, so there is nothing to copy.`);
    const unsupported = () => new Error("This project can't make copies of that.");

    if (of.kind === "division") {
      const all = settledDivisions();
      const original = all.find((d) => d.xmlId === of.ref);
      if (!original) throw missing();
      const parent = findDivisionParent(all, original.xmlId);
      const copy: Division = {
        id: ref,
        xmlId: ref,
        title,
        type: original.type,
        sourceFormat: original.sourceFormat,
        source,
        ...(original.attrs && { attrs: { ...original.attrs } }),
      };
      // As with a new division: the record and the placeholder that places it
      // reach peers together.
      collabTransact(() => {
        applyDivisionAdd(copy);
        if (parent) {
          emitContentChange(
            parent.xmlId,
            insertDivisionRef(parent.source, ref, copy.type, original.xmlId, parent.sourceFormat),
            parent.sourceFormat,
          );
        }
      });
      openDivision(ref);
      return;
    }

    if (of.kind === "snippet") {
      const original = state.projectSnippets?.find((s) => s.ref === of.ref);
      if (!original) throw missing();
      if (!props.onCreateSnippet || !props.onSnippetUpdate) throw unsupported();
      const created = await props.onCreateSnippet(ref, original.sourceFormat, title);
      const copy: Snippet = { ...created, ref, title, source, sourceFormat: original.sourceFormat };
      await props.onSnippetUpdate(copy);
      handleSnippetAdded(copy);
      if (isCurrentRequest(request)) openSnippet(ref);
      return;
    }

    if (of.kind === "exercise") {
      const original = state.projectExercises?.find((e) => e.ref === of.ref);
      if (!original) throw missing();
      if (!props.onCreateExercise) throw unsupported();
      // An interactive's copy has its own folder of files; its attributes, body
      // and scripts name those, and the ids renamed in its body.
      const interactive = isAuthoredInteractive(original)
        ? copyInteractive(original, source, renamed, ref, state.projectFiles)
        : null;
      // The exercise hook takes a whole record, so one request makes the copy.
      const created = await props.onCreateExercise({
        ...(original.kind && { kind: original.kind }),
        ref,
        title,
        source: interactive?.source ?? source,
        ...(original.sourceFormat && { sourceFormat: original.sourceFormat }),
        attrs: interactive?.attrs ?? { ...(original.attrs ?? {}) },
      });
      // Its files are made before it is opened, so its preview finds them. A
      // file that cannot be copied is reported and the rest still are, as when
      // an interactive is made from a template: the copy exists either way.
      const failures: FileFailure[] = [];
      for (const file of interactive?.files ?? []) {
        try {
          if (file.source !== undefined) {
            await createFile(file.path, file.source);
          } else {
            if (!props.onAssetFetchUrl || !file.original.url) throw unsupported();
            const fetched = await props.onAssetFetchUrl(file.original.url);
            await createFile(file.path, new File([fetched], fileName(file.path), { type: fetched.type }));
          }
        } catch (err) {
          console.error(`Could not copy ${file.original.path} to ${file.path}`, err);
          failures.push({ name: fileName(file.path), err });
        }
      }
      reportFileFailures("The copy was made", failures);
      handleExerciseAdded(created);
      if (isCurrentRequest(request)) {
        openExercise(created.ref);
        // As for a new interactive: its drawer is otherwise shut.
        if (interactive) setSettingsDrawerOpen(true);
      }
      return;
    }

    const original = state.projectAssets?.find((a) => a.ref === of.ref);
    if (!original) throw missing();
    if (!props.onAssetUpdate) throw unsupported();
    let created: Asset;
    if (generatorFor(original.sourceFormat)) {
      // No picture is copied: the copy's is drawn from its own source, the
      // same way any new diagram's is.
      if (!props.onCreateGenerated) throw unsupported();
      created = await props.onCreateGenerated(original.sourceFormat as GeneratorId, title, ref);
    } else if (original.isFile) {
      if (!props.onAssetUpload || !props.onAssetFetchUrl || !original.url) throw unsupported();
      const file = await props.onAssetFetchUrl(original.url);
      // The fetched name comes from the URL — often an opaque storage key — so
      // the upload is named after the copy, keeping the file's extension.
      const extension = /\.[^./\\]+$/.exec(file.name)?.[0] ?? "";
      const renamed = new File([file], `${ref}${extension}`, { type: file.type });
      created = await props.onAssetUpload(renamed, title, ref);
    } else {
      if (!props.onCreateAuthored) throw unsupported();
      created = await props.onCreateAuthored(title, ref);
    }
    const copy: Asset = {
      ...created,
      ref,
      title,
      source,
      shortDescription: original.shortDescription,
    };
    await props.onAssetUpdate(copy);
    handleAssetAdded(copy);
    if (isCurrentRequest(request)) {
      openAsset(ref);
      setSettingsDrawerOpen(true); // as for a new asset, see handleAssetCreated
    }
  };

  // ── Snippet / asset buffers ──────────────────────────────────────────────
  // A snippet's or asset's source is edited in the same code editor as a
  // division, and travels the same way: the pool is updated optimistically, the
  // shared doc by minimal diff (a no-op while the Monaco binding owns the
  // text), and the host hears it through `onContentChange` — the same channel
  // as division content, so it lands in the host's working copy, dirty check
  // and save. Metadata edits are different: they go to the host first (see
  // `saveRecord`), since only the host can settle a rename.
  //
  // Snippets and assets are handled alike; `recordOps` holds the per-kind
  // store, doc and host operations, so each step below is written once.
  const recordOps: { [K in RecordKind]: RecordOps<RecordOf<K>> } = {
    snippet: {
      pool: () => storeApi.getState().projectSnippets,
      update: updateSnippetInPool,
      rename: renameSnippetInPool,
      renameRefs: renameSnippetRefEverywhere,
      persist: props.onSnippetUpdate,
      mirror: (snippet, prevRef) => bridge?.localSnippetUpdate(snippet, prevRef),
    },
    exercise: {
      pool: () => storeApi.getState().projectExercises,
      update: updateExerciseInPool,
      rename: renameExerciseInPool,
      renameRefs: renameExerciseRefEverywhere,
      persist: props.onExerciseUpdate,
      mirror: (exercise, prevRef) => bridge?.localExerciseUpdate(exercise, prevRef),
    },
    file: {
      pool: () => storeApi.getState().projectFiles,
      update: updateFileInPool,
      rename: renameFileInPool,
      // Only a data file is named in the document, and only it is ever renamed.
      renameRefs: rewriteDataFileRefs,
      persist: props.onFileUpdate,
      mirror: (file, prevRef) => bridge?.localFileUpdate(file, prevRef),
    },
    asset: {
      pool: () => storeApi.getState().projectAssets,
      update: updateAssetInPool,
      rename: renameAssetInPool,
      renameRefs: renameAssetRefEverywhere,
      persist: props.onAssetUpdate,
      mirror: (asset, prevRef) => bridge?.localAssetUpdate(asset, prevRef),
    },
  };

  const applyRecordSourceChange = <K extends RecordKind>(
    kind: K,
    ref: string,
    content: string | undefined,
  ) => {
    const ops: RecordOps<RecordOf<K>> = recordOps[kind];
    const current = ops.pool()?.find((r) => r.ref === ref);
    const source = content ?? "";
    if (!current || (current.source ?? "") === source) return;
    ops.update({ ...current, source });
    bridge?.localRecordSourceChange(kind, ref, source);
    props.onContentChange({ kind, id: current.id, ref, source });
  };

  /**
   * Persist a snippet's or asset's metadata edit from its settings (a
   * snippet's ref or source format; an asset's title, ref or short
   * description). The host goes first: a ref has to be unique across the whole
   * project, which is more than the settings can check against their own pool
   * (a division can hold the name too), so the host is the only place a rename
   * is truly settled. Letting it fail first means the error is reported with
   * the document still intact, rather than every placeholder rewritten to a
   * ref nothing owns.
   */
  const saveRecord = async <K extends RecordKind>(
    kind: K,
    record: RecordOf<K>,
    prevRef: string,
  ) => {
    const ops: RecordOps<RecordOf<K>> = recordOps[kind];
    await ops.persist?.(record);
    // A ref rename also rewrites every placeholder that names it, so the whole
    // edit goes to peers as one transaction — otherwise they would briefly
    // hold placeholders pointing at neither ref.
    collabTransact(() => {
      if (record.ref && record.ref !== prevRef) {
        ops.renameRefs(prevRef, record.ref);
        ops.rename(prevRef, record);
        ops.mirror(record, prevRef);
      } else {
        ops.update(record);
        ops.mirror(record);
      }
    });
  };

  /**
   * An edit in the exercise designer. Its body travels like a snippet's typed
   * source (see `applyRecordSourceChange`); its attributes are fields of the
   * record, so a change to them is saved as metadata.
   */
  const applyExerciseDesignChange = (ref: string, next: ExerciseSourceValue) => {
    applyRecordSourceChange("exercise", ref, next.source);
    const current = storeApi.getState().projectExercises?.find((e) => e.ref === ref);
    if (!current || sameAttrs(current.attrs ?? {}, next.attrs)) return;
    const updated = { ...current, attrs: next.attrs };
    updateExerciseInPool(updated);
    bridge?.localExerciseUpdate(updated);
    void props.onExerciseUpdate?.(updated);
  };

  // ── Resize listener ──────────────────────────────────────────────────────
  // The TOC follows the same narrow/wide breakpoint as the tabs-vs-split
  // layout: collapsed on narrow screens, back to the author's remembered
  // choice once the viewport crosses to wide. It only snaps on an actual
  // crossing (not every resize event), so a manual toggle made while on one
  // side of the breakpoint survives until the layout itself would change.
  // Tracked via a ref (rather than the reactive `isNarrowScreen` value) so the
  // listener never needs to be torn down and re-added as that value changes.
  const wasNarrowScreenRef = useRef(isNarrowScreen);
  useEffect(() => {
    const handleResize = () => {
      const narrow = isNarrowViewport();
      if (narrow !== wasNarrowScreenRef.current) {
        wasNarrowScreenRef.current = narrow;
        setIsNarrowScreen(narrow);
        setIsTocCollapsed(defaultTocCollapsed());
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [setIsNarrowScreen, setIsTocCollapsed]);

  const isNonPretextDoc = activeDivisionFormat !== "pretext";

  // ── Bind callbacks after every render ────────────────────────────────────
  // Store actions call through the internal bag so they always invoke the
  // latest callbacks (which close over the current render's state/props)
  // without requiring stable identities for any of the callback functions.
  useLayoutEffect(() => {
    bindCallbacks({
      selectDivision: handleDivisionSelect,
      addDivision: (parentXmlId) => handleDivisionAdd(parentXmlId),
      createDivision: (parentXmlId, draft) =>
        handleDivisionCreate(parentXmlId, draft),
      removeDivision: (xmlId) => applyDivisionRemove(xmlId),
      updateDivision: (xmlId, changes) =>
        applyDivisionMetadataEdit(xmlId, changes),
      swapDivisionContents: handleSwapDivisionContents,
      // Structural reorders rewrite a parent division's content; route them
      // through the same unified content-change channel as direct edits.
      divisionContentChange: (xmlId, content) => {
        const division = divisions.find((d) => d.xmlId === xmlId);
        emitContentChange(xmlId, content, division?.sourceFormat ?? "pretext");
      },
      handleDivisionContentChange,
      assetInsert: handleAssetAdded,
      assetRemove: handleAssetRemove,
      assetRefRemove: removeAssetRefEverywhere,
      snippetInsert: handleSnippetAdded,
      snippetRemove: handleSnippetRemove,
      snippetRefRemove: removeSnippetRefEverywhere,
      exerciseRemove: handleExerciseRemove,
      exerciseRefRemove: removeExerciseRefEverywhere,
      fileRemove: (file) => void removeFile(file),
      fileRefRemove: removeDataFileRefs,
      insertContentAtCursor: (content) =>
        codeEditorRef.current?.insertAtCursor(content),
      flushPendingEdit: () => codeEditorRef.current?.flushPendingChange(),
      updateTitle: (value) => {
        setTitle(value);
        bridge?.localTitleChange(value);
        props.onTitleChange?.(value);
      },
      updateLanguage: (value) => {
        setLanguage(value);
        bridge?.localLanguageChange(value);
        props.onLanguageChange?.(value);
      },
      feedbackSubmit: props.onFeedbackSubmit,
    });
  });

  // ── Sync derived/config state into store ─────────────────────────────────
  // Only fields that are NEVER edited locally are mirrored from props/derived
  // values on every render — the editing buffer itself (divisions, title,
  // docinfo, openItem) is owned by the store and handled separately
  // (optimistic edits above + external-update detection below).  `source` /
  // `sourceFormat` track the open buffer (read by the feedback link).
  useEffect(() => {
    syncState({
      source: editorContent,
      sourceFormat: editorFormat,
      projectUrl: props.projectUrl,
      userEmail: props.userEmail,
      rootDivisionId: rootDivision?.xmlId,
      canConvertToPretext: divisionConvertedPretext !== undefined,
      activeEditorSource: editorContent,
      hasFeedback: props.onFeedbackSubmit !== undefined,
      duplicateSupport,
    });
  });

  // ── Detect genuine external updates from the host ────────────────────────
  // The store owns the live editing buffer, so we must NOT clobber it with a
  // stale prop the host simply never updated.  A buffer field is pushed into
  // the store only when its controlled prop actually *changed* since the last
  // render (host-initiated) — which is how a real reset (e.g. reconciling
  // server-assigned ids after a save, or switching projects) wins, while a
  // host that ignores the change callbacks keeps its local edits.  The
  // project-asset pool follows the exact same rule: a stale `projectAssets`
  // prop (e.g. one the host re-supplies on an unrelated content change before
  // it has persisted a just-uploaded asset) won't drop the optimistic addition.
  const externalRef = useRef({
    divisions: props.divisions,
    projectAssets: props.projectAssets,
    projectSnippets: props.projectSnippets,
    projectExercises: props.projectExercises,
    projectFiles: props.projectFiles,
    title: props.title,
    docinfo: props.docinfo,
    commonDocinfo: props.commonDocinfo,
    useCommonDocinfo: props.useCommonDocinfo,
    language: props.language,
    activeDivisionId: props.activeDivisionId,
  });
  useEffect(() => {
    const prev = externalRef.current;
    const update: Parameters<typeof applyExternalUpdate>[0] = {};
    let changed = false;

    // Under collaboration the shared doc — not the host — is authoritative for
    // the asset pool, and a fresh prop is by definition a snapshot of the host
    // taken before the peers' latest additions reached it. Honoring it as a
    // reset would delete, from every client, whatever this one hadn't yet
    // fetched. The doc's own asset map keeps the pool current instead.
    //
    // Solo, the host builds a reset from its working copy, which every source
    // edit has reached through `onContentChange` — every edit but the
    // keystrokes the code editor still holds on its debounce. Deliver those
    // first, then keep the open record's local source: solo, its buffer is the
    // one place newer text for it can come from. Metadata still comes from the
    // incoming record.
    const resetsAssets =
      !bridge &&
      props.projectAssets !== undefined &&
      props.projectAssets !== prev.projectAssets;
    const resetsSnippets =
      !bridge &&
      props.projectSnippets !== undefined &&
      props.projectSnippets !== prev.projectSnippets;
    const resetsExercises =
      !bridge &&
      props.projectExercises !== undefined &&
      props.projectExercises !== prev.projectExercises;
    const resetsFiles =
      !bridge &&
      props.projectFiles !== undefined &&
      props.projectFiles !== prev.projectFiles;
    const { openItem } = storeApi.getState();
    if (
      (resetsAssets && openItem.kind === "asset") ||
      (resetsSnippets && openItem.kind === "snippet") ||
      // An interactive's body is typed in the code editor, as a snippet is.
      (resetsExercises && openItem.kind === "exercise") ||
      (resetsFiles && openItem.kind === "file")
    ) {
      codeEditorRef.current?.flushPendingChange();
    }
    const keepOpenSource = <T extends { id?: string; ref?: string; source?: string }>(
      kind: "snippet" | "exercise" | "asset" | "file",
      incoming: T[],
      local: T[] | undefined,
    ): T[] => {
      if (openItem.kind !== kind) return incoming;
      const open = local?.find((l) => l.ref === openItem.ref);
      if (!open) return incoming;
      return incoming.map((record) =>
        (open.id ? record.id === open.id : record.ref === open.ref) &&
        record.source !== open.source
          ? { ...record, source: open.source }
          : record,
      );
    };
    if (resetsAssets && props.projectAssets) {
      update.projectAssets = keepOpenSource(
        "asset",
        props.projectAssets,
        storeApi.getState().projectAssets,
      );
      changed = true;
    }

    // Same reasoning as the asset pool above, for snippets.
    if (resetsSnippets && props.projectSnippets) {
      update.projectSnippets = keepOpenSource(
        "snippet",
        props.projectSnippets,
        storeApi.getState().projectSnippets,
      );
      changed = true;
    }

    // And for exercises. The designer writes on every change, with no debounce
    // to flush, but the open exercise's local body is still the newest.
    if (resetsExercises && props.projectExercises) {
      update.projectExercises = keepOpenSource(
        "exercise",
        props.projectExercises,
        storeApi.getState().projectExercises,
      );
      changed = true;
    }

    // And for files.
    if (resetsFiles && props.projectFiles) {
      update.projectFiles = keepOpenSource(
        "file",
        props.projectFiles,
        storeApi.getState().projectFiles,
      );
      changed = true;
    }

    if (props.divisions !== prev.divisions) {
      const newRoot = findRootDivision(props.divisions, props.rootDivisionId);
      const normalizedDivisions = normalizeDivisionsOnLoad(
        props.divisions,
        newRoot?.xmlId,
        props.projectType,
      );
      update.divisions = normalizedDivisions;
      const normalizedRoot =
        normalizedDivisions.find((d) => d.xmlId === newRoot?.xmlId) ?? newRoot;
      // If the open division no longer exists in the incoming pool, fall back
      // to the root so the editor never points at a missing division. An open
      // snippet or asset isn't affected by a new division pool.
      if (
        openItem.kind === "division" &&
        !props.divisions.some((d) => d.xmlId === openItem.ref)
      ) {
        update.activeDivisionId = normalizedRoot?.xmlId ?? null;
      }
      // Hosts that don't persist a title separately rely on the root
      // division's own <title> for it; re-derive whenever a fresh divisions
      // pool arrives and the host isn't supplying an explicit title of its own.
      if (!props.title && normalizedRoot?.title) {
        update.title = normalizedRoot.title;
      }
      changed = true;
    }
    if (props.title !== undefined && props.title !== prev.title) {
      update.title = props.title;
      changed = true;
    }
    if (props.docinfo !== undefined && props.docinfo !== prev.docinfo) {
      update.docinfo = props.docinfo;
      changed = true;
    }
    if (
      props.commonDocinfo !== undefined &&
      props.commonDocinfo !== prev.commonDocinfo
    ) {
      update.commonDocinfo = props.commonDocinfo;
      changed = true;
    }
    if (
      props.useCommonDocinfo !== undefined &&
      props.useCommonDocinfo !== prev.useCommonDocinfo
    ) {
      update.useCommonDocinfo = props.useCommonDocinfo;
      changed = true;
    }
    if (props.language !== undefined && props.language !== prev.language) {
      update.language = props.language;
      changed = true;
    }
    if (
      props.activeDivisionId !== undefined &&
      props.activeDivisionId !== prev.activeDivisionId
    ) {
      update.activeDivisionId = props.activeDivisionId;
      changed = true;
    }

    if (changed) applyExternalUpdate(update);

    externalRef.current = {
      divisions: props.divisions,
      projectAssets: props.projectAssets,
      projectSnippets: props.projectSnippets,
      projectExercises: props.projectExercises,
      projectFiles: props.projectFiles,
      title: props.title,
      docinfo: props.docinfo,
      commonDocinfo: props.commonDocinfo,
      useCommonDocinfo: props.useCommonDocinfo,
      language: props.language,
      activeDivisionId: props.activeDivisionId,
    };
  });

  // ── Preview content ──────────────────────────────────────────────────────
  // The docinfo that actually governs rendering: the user's common
  // docinfo/preamble when opted in, otherwise the project's own.  Read from the
  // store's authoritative buffer.
  const effectiveDocinfo = useCommonDocinfo ? commonDocinfo : docinfo;

  // The data files the document may name, with the text of those whose text it
  // takes: an array that stays the same while anything else is typed.
  const placedDataText = useMemo(
    () =>
      new Set(
        dataTextPlacements(
          dataFileSources({ divisions, snippets: projectSnippets, exercises: projectExercises }),
        ).map((p) => p.ref),
      ),
    [divisions, projectSnippets, projectExercises],
  );
  // Every one of them with its text, for a diagram, which reads a file by itself.
  const plottableFiles = useMemo(() => diagramFiles(projectFiles), [projectFiles]);
  const [assemblyFiles] = useState(createAssemblyFiles);
  const dataFiles = assemblyFiles(projectFiles, placedDataText);

  // The full assembled PreTeXt source for the whole project — every division
  // resolved and `<plus:* ref="..."/>` placeholder expanded, wrapped in the
  // outer `<pretext>`/`<docinfo>` shell. Computed only while the modal is open
  // (it walks the entire divisions tree) and guarded so a malformed fragment
  // can never crash the editor.
  const fullProjectSource = useMemo(() => {
    if (!isFullSourceOpen || !rootDivision) return "";
    try {
      return assembleFullProjectSource(
        divisions,
        rootDivision.xmlId,
        effectiveDocinfo,
        projectAssets ?? [],
        language,
        projectSnippets ?? [],
        projectExercises ?? [],
        dataFiles,
      );
    } catch (error) {
      return `<!-- Unable to assemble document source: ${
        error instanceof Error ? error.message : String(error)
      } -->`;
    }
  }, [
    isFullSourceOpen,
    rootDivision,
    divisions,
    effectiveDocinfo,
    projectAssets,
    projectSnippets,
    projectExercises,
    dataFiles,
    language,
  ]);

  // The active division's own tagged XML (outer element included), with any
  // `<plus:* ref="..."/>` placeholder expanded against the full divisions
  // pool — the real build server has no notion of that placeholder syntax,
  // so previewing a division that still contains unresolved refs (to child
  // divisions or to assets like `<plus:image ref="...">`) produces invalid
  // PreTeXt and a build failure. `assembleProjectSource` handles the
  // LaTeX/Markdown -> PreTeXt conversion internally before resolving refs, so
  // this is correct for every source format, not just PreTeXt.
  //
  // Memoised because it is not free: for a LaTeX or Markdown division it runs
  // the converter, ~25ms on a large one. Uncached in the render body it paid
  // that on every render — a cursor move, a hover — rather than once per edit.
  const divisionTaggedXml = useMemo(
    () =>
      activeDivision
        ? assembleProjectSource(
            divisions,
            activeDivision.xmlId,
            projectAssets,
            projectSnippets,
            projectExercises,
            dataFiles,
          )
        : undefined,
    [activeDivision, divisions, projectAssets, projectSnippets, projectExercises, dataFiles],
  );

  // The root division's own tag wins over `props.projectType`: the source is
  // authoritative for which root element this document actually has, and a host
  // that let the author switch article↔book in the TOC may not have echoed the
  // prop back yet. The prop is the fallback for a root that hasn't been
  // synthesized yet.
  const previewRootType: RootDivisionType | undefined = isRootDivisionType(
    rootDivision?.type,
  )
    ? rootDivision.type
    : props.projectType;

  const previewContent = useMemo(
    () =>
      activeDivision && divisionTaggedXml !== undefined
        ? wrapDivisionForPreview(
            activeDivision.type,
            divisionTaggedXml,
            effectiveDocinfo,
            activeDivision.title,
            language,
            previewRootType,
          )
        : undefined,
    [
      activeDivision,
      divisionTaggedXml,
      effectiveDocinfo,
      language,
      previewRootType,
    ],
  );

  // Is the division on screen the whole document? Then it *is* its own
  // context: there is nothing around it to number it against, and it is
  // already a complete `<pretext>` document rather than a fragment.
  const previewingWholeDocument =
    !!activeDivision &&
    !!rootDivision &&
    activeDivision.xmlId === rootDivision.xmlId;

  // The surrounding document a division is previewed inside of, which is what
  // makes its numbering match the built book ("Theorem 3.2.1", not
  // "Theorem 1.1") and resolves the `<xref>`s that leave it. The renderer
  // matches it against the fragment by `@xml:id` and falls back to a
  // standalone wrapper when it finds no match — a division the author has just
  // created and not yet linked into the document, say — so an unresolvable
  // context degrades to exactly the previous behaviour rather than failing.
  //
  // This is the same assembly the "full source" modal shows, but it is *not*
  // shared with it: that one is computed only while the modal is open, and
  // this one only while the preview is. Both walk the whole divisions tree,
  // and neither should pay for the other being closed.
  const previewContextSource = useMemo(() => {
    if (
      !showLivePreview ||
      !activeDivision ||
      !rootDivision ||
      previewingWholeDocument
    ) {
      return undefined;
    }
    try {
      // Everything but the open division's own text, which the renderer takes
      // from the fragment: the string then stays the same from one keystroke
      // to the next, and the renderer does not parse the whole project again.
      return assemblePreviewContextSource(
        divisions,
        rootDivision.xmlId,
        activeDivision.xmlId,
        effectiveDocinfo,
        projectAssets ?? [],
        language,
        projectSnippets ?? [],
        projectExercises ?? [],
        dataFiles,
      );
    } catch {
      // A malformed sibling division must not take the preview down with it;
      // rendering standalone is still useful.
      return undefined;
    }
  }, [
    showLivePreview,
    activeDivision,
    rootDivision,
    previewingWholeDocument,
    divisions,
    effectiveDocinfo,
    projectAssets,
    projectSnippets,
    projectExercises,
    dataFiles,
    language,
  ]);

  // What the renderer is actually given. A whole document goes as-is; a
  // division goes as a bare fragment, so the renderer can splice it into
  // `previewContextSource` in place of the division it stands for.
  const previewSource = previewingWholeDocument
    ? previewContent
    : divisionTaggedXml;

  // The same assembled document also feeds PreTeXt schema linting, which
  // cannot validate the raw buffer — it is one division, full of
  // `<plus:* ref/>` placeholders in an undeclared namespace. See
  // `editorConfigs/pretextDiagnostics.ts`.
  //
  // Memoised on the two strings so the object identity only changes when the
  // text does: `CodeEditor` debounces on that identity, and a fresh object
  // every render would postpone the lint forever.
  const pretextValidation = useMemo(
    () =>
      activeDivisionFormat === "pretext" &&
      divisionActiveSource &&
      previewContent
        ? { editorSource: divisionActiveSource, assembledDocument: previewContent }
        : undefined,
    [activeDivisionFormat, divisionActiveSource, previewContent],
  );

  // A generated asset in the document preview shows its stored picture, under
  // whichever label its placement gave it (see generators/previewImages.ts).
  const generatedImageUrl = useMemo(
    () => generatedImageResolver(projectAssets ?? [], props.generatorRuntimes),
    [projectAssets, props.generatorRuntimes],
  );

  // The open division's or snippet's placeholders are checked against every
  // other placement in the project, so a record placed twice without an
  // instance name is flagged where it is placed (see placementDiagnostics.ts).
  // The open record's own placements come from its live buffer, not from here.
  const placementTarget =
    editorTarget?.kind === "division"
      ? { kind: "division" as const, ref: editorTarget.division.xmlId, format: editorTarget.division.sourceFormat }
      : editorTarget?.kind === "snippet" && editorTarget.snippet.sourceFormat !== "raw"
        ? { kind: "snippet" as const, ref: editorTarget.snippet.ref, format: editorTarget.snippet.sourceFormat }
        : null;
  // A division's buffer is checked for placeholders naming no division. Only a
  // division's: it is the one place a division is placed from.
  const divisionRefCheck = useMemo((): DivisionRefCheckInput | undefined => {
    if (editorTarget?.kind !== "division") return undefined;
    const otherRefs = new Map<string, string>([
      ...(projectSnippets ?? []).map((sn): [string, string] => [sn.ref, "a snippet"]),
      ...(projectExercises ?? []).map((ex): [string, string] => [ex.ref, "an exercise"]),
      ...(projectAssets ?? []).flatMap((a): [string, string][] => (a.ref ? [[a.ref, "an asset"]] : [])),
      ...dataFiles.map((f): [string, string] => [f.ref, "a data file"]),
    ]);
    return {
      sourceFormat: editorTarget.division.sourceFormat,
      divisionIds: new Set(divisions.map((d) => d.xmlId)),
      otherRefs,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorTarget?.kind, editorTarget?.kind === "division" ? editorTarget.division.sourceFormat : null, divisions, projectSnippets, projectExercises, projectAssets, dataFiles]);
  const interactiveCheck = useMemo(
    (): InteractiveCheckInput => ({ hasStaticOutput: props.hasStaticOutput === true }),
    [props.hasStaticOutput],
  );
  const placementCheck = useMemo((): PlacementCheckInput | undefined => {
    if (!placementTarget) return undefined;
    const isOpen = (kind: "division" | "snippet", ref: string | undefined) =>
      kind === placementTarget.kind && ref === placementTarget.ref;
    const elsewhere = placementUses([
      ...divisions
        .filter((d) => !isOpen("division", d.xmlId))
        .map((d) => ({ name: d.title?.trim() || d.xmlId, source: d.source ?? "", sourceFormat: d.sourceFormat })),
      // A raw snippet's text is never markup, so it places nothing.
      ...(projectSnippets ?? [])
        .filter((sn) => !isOpen("snippet", sn.ref))
        .flatMap((sn) =>
          sn.sourceFormat === "raw"
            ? []
            : [{ name: sn.title?.trim() || sn.ref, source: sn.source ?? "", sourceFormat: sn.sourceFormat }],
        ),
    ]);
    const knownRefs = new Set<string>([
      ...divisions.map((d) => d.xmlId),
      ...(projectSnippets ?? []).map((sn) => sn.ref),
      ...(projectExercises ?? []).map((ex) => ex.ref),
      ...(projectAssets ?? []).flatMap((a) => (a.ref ? [a.ref] : [])),
      ...dataFiles.map((f) => f.ref),
    ]);
    // What a program's `add-files` may name: a division, an exercise, or
    // anything given an ID in a source.
    const idsElsewhere = new Set<string>([
      ...divisions.map((d) => d.xmlId),
      ...(projectExercises ?? []).map((ex) => ex.ref),
      ...dataFileSources({ divisions, snippets: projectSnippets, exercises: projectExercises })
        .filter((s) => !(s.kind === placementTarget.kind && s.ref === placementTarget.ref))
        .flatMap((s) => writtenIds(s.source, s.sourceFormat)),
    ]);
    return {
      sourceFormat: placementTarget.format, recordRef: placementTarget.ref, elsewhere, knownRefs, dataFiles, idsElsewhere,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placementTarget?.kind, placementTarget?.ref, placementTarget?.format, divisions, projectSnippets, projectExercises, projectAssets, dataFiles]);

  // A snippet previews on its own: resolved as an embed of it would be, inside
  // a plain article (see `assembleSnippetPreviewSource`). Only while the
  // preview is open — it walks the snippet's nested refs, and runs the
  // converter for a LaTeX or Markdown snippet.
  const activeSnippet =
    editorTarget?.kind === "snippet" ? editorTarget.snippet : null;
  const snippetPreviewContent = useMemo(
    () =>
      showLivePreview && activeSnippet
        ? assembleSnippetPreviewSource(
            activeSnippet.ref,
            divisions,
            projectSnippets ?? [],
            projectAssets ?? [],
            effectiveDocinfo,
            language,
            projectExercises ?? [],
            dataFiles,
          )
        : undefined,
    [
      showLivePreview,
      activeSnippet,
      divisions,
      projectSnippets,
      projectAssets,
      projectExercises,
      dataFiles,
      effectiveDocinfo,
      language,
    ],
  );

  // An exercise previews the same way: placed on its own in a plain article
  // (see `assembleExercisePreviewSource`). Not a Doenet activity, though:
  // Doenet's editor shows its own viewer, and the preview panel is withdrawn
  // while one is open (see the layout below).
  const activeExercise =
    editorTarget?.kind === "exercise" ? editorTarget.exercise : null;
  const isDoenetOpen = activeExercise?.sourceFormat === "doenetml";
  // An interactive the author writes is edited as text, in the code editor,
  // and previewed like an exercise: on its own in a plain article.
  const isAuthoredInteractiveOpen = isAuthoredInteractive(activeExercise);
  // One of its files previews as the interactive does: that is what the file
  // is for, and the preview is where an edit to it shows.
  const activeFile = editorTarget?.kind === "file" ? editorTarget.file : null;
  const activeDataFile = isDataFile(activeFile) ? activeFile : null;
  // An upload has no text to edit: the pane says what it is instead.
  const uploadedDataFile = activeDataFile?.binary ? activeDataFile : null;
  const activeFileOwnerRef = activeFile ? fileOwnerRef(activeFile.path) : undefined;
  const activeFileOwner =
    (activeFileOwnerRef !== undefined &&
      projectExercises?.find((e) => e.ref === activeFileOwnerRef && isAuthoredInteractive(e))) ||
    null;
  const previewedExercise = activeExercise ?? activeFileOwner;
  const exercisePreviewContent = useMemo(
    () =>
      showLivePreview && previewedExercise && !isDoenetOpen
        ? assembleExercisePreviewSource(
            previewedExercise.ref,
            {
              divisions,
              snippets: projectSnippets ?? [],
              assets: projectAssets ?? [],
              exercises: projectExercises ?? [],
              files: dataFiles,
            },
            effectiveDocinfo,
            language,
          )
        : undefined,
    [
      showLivePreview,
      previewedExercise,
      isDoenetOpen,
      divisions,
      projectSnippets,
      projectAssets,
      projectExercises,
      dataFiles,
      effectiveDocinfo,
      language,
    ],
  );

  // ── Preview rebuild helpers ──────────────────────────────────────────────
  // The full preview no longer needs a host-provided build server: when the
  // browser supports WebAssembly JSPI it renders in-page via
  // `@pretextbook/pretext-html`. `onPreviewRebuild` remains the fallback for
  // engines without JSPI, so a host that must support those should keep
  // providing it.
  const canPreview =
    isLocalPreviewAvailable() || props.onPreviewRebuild !== undefined;

  // ── Two-way sync ─────────────────────────────────────────────────────────
  // Correspondence between the Monaco buffer (one division's own source) and
  // the assembled document the preview renders. See previewSync.ts for why
  // these differ and how the mapping is recovered.
  //
  // Memoised on the two strings themselves — they are recomputed every render
  // but compare by value, so an unchanged edit costs nothing — and skipped
  // entirely while the preview is closed, since nothing can ask for it then.
  //
  // Note the map describes the *current* buffer, while the page on screen is
  // from the last rebuild (previews rebuild on save, not on every keystroke).
  // Between the two, a lookup can land on an element that has since moved or
  // gone; it resolves by id, so the usual outcome is a slightly stale target
  // or no scroll at all, and the next rebuild restores exactness.
  //
  // Built against `previewSource` — what the renderer was actually handed —
  // rather than the wrapped document, because the source map's line numbers
  // are in that text's coordinates. For a division that is now the bare
  // fragment, which is also the closer match to the buffer: no `<pretext>`
  // wrapper or `<docinfo>` sits between them to be walked past.
  const previewLineMap = useMemo(
    () =>
      showLivePreview && canPreview && previewSource
        ? buildPreviewLineMap(divisionActiveSource, previewSource)
        : null,
    [showLivePreview, canPreview, previewSource, divisionActiveSource],
  );

  // Source → preview. Lines with no counterpart (a `<plus:.../>` placeholder,
  // or anything in a non-PreTeXt buffer whose assembled form is a conversion)
  // simply do not scroll.
  const handleCursorLineChange = (editorLine: number) => {
    setPreviewCursorLine(editorLine);
    const assembledLine = previewLineMap?.toAssembled(editorLine);
    if (assembledLine !== undefined) {
      livePreviewRef.current?.scrollToAssembledLine(assembledLine);
    }
  };

  // The cursor in the rendered text's own lines, for a cursor-scoped preview
  // to pick its division by. Nearest mapped line rather than exact: a cursor
  // on a `<plus:* ref/>` placeholder is still *in* the enclosing division.
  // Undefined before the first report (the preview then starts from the top
  // of the text) and for a converted buffer, whose lines map nowhere — the
  // preview then shows the open division whole, as the other scope would.
  const previewCursorAssembledLine =
    previewCursorLine === undefined
      ? undefined
      : previewLineMap?.toAssembledNearest(previewCursorLine);

  // Preview → source. Previewing a parent renders its children inline, so the
  // click may belong to a different division record entirely. Which one is
  // read off the element's id, which encodes its authoring division; the line
  // within that division is then recovered by matching only *that* division's
  // source, never a search across the pool.
  const handleSyncToSource = ({
    assembledLine,
    elementId,
  }: {
    assembledLine: number;
    elementId: string;
  }) => {
    if (!previewSource) return;

    const owner = divisionForElementId(elementId, (xmlId) =>
      divisions.some((d) => d.xmlId === xmlId),
    );
    // Unattributable (page chrome, or an authored xml:id that is not a
    // division): stay put rather than guess at another division.
    const targetId = owner ?? activeDivision?.xmlId;
    if (!targetId) return;

    if (divisionMapCacheRef.current.key !== previewSource) {
      divisionMapCacheRef.current = { key: previewSource, maps: new Map() };
    }
    let map = divisionMapCacheRef.current.maps.get(targetId);
    if (!map) {
      const source = divisions.find((d) => d.xmlId === targetId)?.source ?? "";
      map = buildPreviewLineMap(source, previewSource);
      divisionMapCacheRef.current.maps.set(targetId, map);
    }
    // A converted division (LaTeX, Markdown) shares no lines with its rendered
    // form, so there is no line to land on — but opening it is still right.
    const line = map.toEditor(assembledLine);

    if (targetId === activeDivision?.xmlId) {
      if (line !== undefined) {
        codeEditorRef.current?.revealLine(line);
        setPreviewCursorLine(line);
      }
      return;
    }
    pendingRevealRef.current =
      line === undefined ? null : { xmlId: targetId, line };
    applyDivisionSelect(targetId);
  };

  // A generated asset rendered on request (Asymptote, Sage): Ctrl+Enter and the
  // rebuild key render it, as they rebuild a division's preview.
  const manualAssetOpen =
    editorTarget?.kind === "asset" &&
    generatorFor(editorTarget.asset.sourceFormat)?.renderTrigger === "manual";
  const triggerRebuild = () => {
    if (manualAssetOpen) generatedPreviewRef.current?.render();
    else livePreviewRef.current?.rebuild();
  };
  const triggerSaveAndRebuild = () => {
    props.onSave?.();
    triggerRebuild();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const isCtrl = e.ctrlKey || e.metaKey;
    if (isCtrl && e.key === "Enter" && (canPreview || manualAssetOpen)) {
      e.preventDefault();
      triggerRebuild();
    } else if (isCtrl && e.key === "s") {
      e.preventDefault();
      triggerSaveAndRebuild();
    }
  };

  const handleConvertToPretext = () => {
    if (!activeDivision || !divisionConvertedPretext) return;
    // Keep the original (still in its own source format) as an unplaced
    // backup, `<id>-backup`. Like any unplaced division of the same type, the
    // settings drawer offers to swap its content back in (`swapPartners`,
    // which lists it first), and that works for the root too, since nothing
    // is moved in the document.
    const copyId = backupXmlId(
      activeDivision.xmlId,
      new Set(divisions.map((d) => d.xmlId)),
    );
    applyDivisionAdd({ ...activeDivision, id: copyId, xmlId: copyId });

    // Replace the current division's body with the converted PreTeXt one, and
    // its fields with what the conversion made of them — a LaTeX `$x$` title
    // is `<m>x</m>` now; the `@label` it carries is the ref again, and is
    // dropped — keeping its xml:id but flipping its format so the
    // rest of the UI (code editor language, visual editor, TOC) treats it as
    // PreTeXt going forward.
    const converted = splitDivisionSource(divisionConvertedPretext, "pretext", {
      type: activeDivision.type,
    });
    collabTransact(() => {
      emitContentChange(activeDivision.xmlId, converted.body, "pretext");
      applyDivisionUpdate(activeDivision.xmlId, {
        sourceFormat: "pretext",
        title: converted.title,
        attrs: converted.attrs,
      });
    });
  };

  // Which buffer each collaborator is looking at (drives presence detail): a
  // division's xmlId, or `snippet:<id>` / `asset:<id>`.
  useEffect(() => {
    if (!props.collaboration) return;
    props.collaboration.awareness.setLocalStateField(
      "division",
      editorKey || null,
    );
  }, [props.collaboration, editorKey]);

  // The open buffer's shared text, when collaboration is on and the record has
  // reached the doc (a just-created one lands after its host id resolves — the
  // bridge version subscription re-renders us then).
  const openRecord =
    editorTarget?.kind === "snippet"
      ? { kind: "snippet" as const, ref: editorTarget.snippet.ref }
      : editorTarget?.kind === "asset"
        ? { kind: "asset" as const, ref: editorTarget.asset.ref ?? "" }
        : editorTarget?.kind === "exercise" && isAuthoredInteractive(editorTarget.exercise)
          ? { kind: "exercise" as const, ref: editorTarget.exercise.ref }
          : editorTarget?.kind === "file" && !editorTarget.file.binary
            ? { kind: "file" as const, ref: editorTarget.file.ref }
            : null;
  const activeCollabText = !bridge || !editorTarget
    ? undefined
    : openRecord
      ? bridge.getRecordText(openRecord.kind, openRecord.ref)
      : editorTarget.kind === "division"
        ? bridge.getYText(editorTarget.division.xmlId)
        : undefined;

  // Where the code editor's edits go, by what is open. Re-created per render
  // and closing over *this* render's target, so a delivery the code editor is
  // still holding when the author switches away lands on the record that was
  // open when it was typed — not on whatever `openItem` says by then.
  const handleEditorChange = (content: string | undefined) => {
    // An exercise is edited in the designer; the code editor, hidden behind
    // it, has nothing of the exercise's to deliver. (An interactive's body
    // is an `openRecord`, typed here.) Nor has an uploaded data file any text.
    if ((editorTarget?.kind === "exercise" || editorTarget?.kind === "file") && !openRecord) return;
    if (openRecord) applyRecordSourceChange(openRecord.kind, openRecord.ref, content);
    else handleDivisionContentChange(content);
  };
  const isDivisionOpen = editorTarget?.kind === "division";

  // ── Code editor menu wiring (shared between the code editor's keyboard
  // shortcuts and TopBar's File/Edit/Insert/Tools toolbar) ────────────────
  // Import fits its result to the open division, so it needs one.
  const onOpenImport = isDivisionOpen
    ? () => openModal("isImportDialogOpen")
    : undefined;
  const onOpenDocinfoEditor = () => openModal("isDocinfoEditorOpen");
  const onOpenConvertToPretext =
    isNonPretextDoc && divisionConvertedPretext !== undefined
      ? () => openModal("isConvertDialogOpen")
      : undefined;
  const canConvertToPretext = divisionConvertedPretext !== undefined;
  const onOpenAssets =
    props.projectAssets !== undefined && editorFormat === "pretext"
      ? () => startCreate({ kind: "asset" })
      : undefined;
  const onOpenSnippets =
    props.projectSnippets !== undefined && editorFormat === "pretext"
      ? () => startCreate({ kind: "snippet" })
      : undefined;
  const onOpenExercises =
    props.projectExercises !== undefined && editorFormat === "pretext"
      ? () => startCreate({ kind: "exercise" })
      : undefined;
  const onOpenInteractives =
    props.projectExercises !== undefined && editorFormat === "pretext"
      ? () => startCreate({ kind: "exercise", interactive: true })
      : undefined;
  const canCreateDataFiles =
    !props.readOnly && props.projectFiles !== undefined && props.onCreateFile !== undefined;
  const onOpenDataFiles = canCreateDataFiles ? () => startCreate({ kind: "file" }) : undefined;
  const onShowFullSource = () => openModal("isFullSourceOpen");

  // ── Code editor ──────────────────────────────────────────────────────────
  const codeEditor = (
    <CodeEditor
      ref={codeEditorRef}
      content={editorContent}
      bufferKey={editorKey}
      sourceFormat={editorLanguage}
      // Only a division's buffer can be schema-checked: the linter validates
      // the assembled document, which a snippet or asset fragment isn't.
      pretextValidation={isDivisionOpen ? pretextValidation : undefined}
      placementCheck={placementCheck}
      divisionRefCheck={divisionRefCheck}
      onCreateDivisionFromRef={handleCreateDivisionFromRef}
      onOpenRef={handleOpenRef}
      interactiveCheck={interactiveCheck}
      virtualWrapper={assetWrapper ?? interactiveWrapper ?? divisionWrapper}
      collab={
        props.collaboration && bridge && activeCollabText && editorKey
          ? {
              ytext: activeCollabText,
              awareness: props.collaboration.awareness,
              user: props.collaboration.user,
              bufferKey: editorKey,
              registerLocalOrigin: (origin) =>
                bridge.registerLocalOrigin(origin),
              unregisterLocalOrigin: (origin) =>
                bridge.unregisterLocalOrigin(origin),
            }
          : undefined
      }
      onChange={handleEditorChange}
      onRebuild={
        (canPreview && (isDivisionOpen || activeSnippet || isAuthoredInteractiveOpen || activeFileOwner)) || manualAssetOpen
          ? triggerRebuild
          : undefined
      }
      onSave={triggerSaveAndRebuild}
      onCursorLineChange={isDivisionOpen ? handleCursorLineChange : undefined}
      onOpenFindInProject={handleOpenFindPanel}
      // Every format locks a division's structural lines (the PreTeXt wrapper
      // tag + title, the Markdown frontmatter, the LaTeX `\section` header) and
      // a single click on them opens the division's properties form in the
      // settings drawer. The code editor only fires this when a locked leading
      // line is actually present, so it's safe to wire up for all formats.
      // Suppressed when read-only, where the drawer holds no form.
      onRequestWrapperEdit={
        props.readOnly
          ? undefined
          : isDivisionOpen || editorTarget?.kind === "asset"
            ? handleRequestWrapperEdit
            : undefined
      }
      readOnly={props.readOnly}
      pasteAutoConvert={pasteAutoConvert}
      onMenuStateChange={setCodeEditorMenuState}
      presence={
        props.collaboration ? (
          <PresenceAvatars awareness={props.collaboration.awareness} />
        ) : undefined
      }
      onConvertToPretext={onOpenConvertToPretext}
      canConvertToPretext={canConvertToPretext}
    />
  );

  // The code editor under its title bar, whose drawer holds the open item's
  // settings and actions (pushing the editor down). While the author is
  // creating something, the creation form takes the pane instead; the editor
  // stays mounted underneath (hidden), so its buffer, undo history and any
  // collaboration binding are untouched when the form goes away.
  const editorPane = (
    <div className="flex flex-col flex-1 h-full min-h-0">
      <EditorTabs
        tabs={editorTabs}
        active={openItem}
        onSelect={handleTabSelect}
        onClose={handleTabClose}
      />
      {creating && (
        <NewItemPane
          onCreateSnippet={props.onCreateSnippet}
          onCreateExercise={props.onCreateExercise}
          onUploadAsset={props.onAssetUpload}
          onFetchAssetUrl={props.onAssetFetchUrl}
          onCreateAuthoredAsset={props.onCreateAuthored}
          onCreateGeneratedAsset={props.onCreateGenerated}
          onSnippetCreated={handleSnippetCreated}
          onExerciseCreated={handleExerciseCreated}
          onInteractiveFiles={createInteractiveFiles}
          onAssetCreated={(asset, request) => void handleAssetCreated(asset, request)}
          onCreateDataFile={createDataFile}
          canUploadFiles={!!props.onFileUpload}
          onDataFileCreated={handleDataFileCreated}
          onDuplicate={handleDuplicate}
        />
      )}
      <div
        className={clsx("flex flex-col flex-1 min-h-0", creating && "hidden")}
        data-testid="editor-pane-main"
      >
        <EditorTargetBar
          target={editorTarget}
          readOnly={props.readOnly}
          onSaveSnippet={(snippet, prevRef) => saveRecord("snippet", snippet, prevRef)}
          onSaveExercise={saveExercise}
          onSaveAsset={(asset, prevRef) => saveRecord("asset", asset, prevRef)}
          fileActions={
            props.readOnly
              ? undefined
              : {
                  add: addInteractiveFile,
                  rename: renameFile,
                  remove: removeFile,
                  open: openFile,
                  canUpload: !!props.onFileUpload,
                }
          }
          dataFileActions={props.readOnly ? undefined : { save: saveDataFile, remove: removeDataFile }}
          imageDataActions={
            props.readOnly
              ? undefined
              : {
                  read: readFileInAsset,
                  create: canCreateDataFiles
                    ? (asset, missingName) => startCreate({ kind: "file", forAsset: asset.ref, missingName })
                    : undefined,
                }
          }
          canReplaceAsset={canReplaceAsset}
        />
        {uploadedDataFile && <UploadedDataFile file={uploadedDataFile} />}
        {/* An exercise is edited in the designer, not as text — or, for a
            Doenet activity, in Doenet's own editor. The code editor stays
            mounted (hidden) beneath it, as under a creation form, so
            returning to a division finds its buffer intact. */}
        {activeExercise && !isAuthoredInteractiveOpen &&
          (activeExercise.sourceFormat === "doenetml" ? (
            <DoenetEditorPane
              key={editorKey}
              source={activeExercise.source}
              version={effectiveDoenetmlVersion(effectiveDocinfo ?? "")}
              onChange={(source) => applyRecordSourceChange("exercise", activeExercise.ref, source)}
              readOnly={props.readOnly}
              theme={props.previewTheme ?? "light"}
            />
          ) : (
            <ExerciseDesigner
              key={editorKey}
              exerciseRef={activeExercise.ref}
              value={{ source: activeExercise.source, attrs: activeExercise.attrs ?? {} }}
              onChange={(next) => applyExerciseDesignChange(activeExercise.ref, next)}
              readOnly={props.readOnly}
            />
          ))}
        <div className={clsx("flex flex-col flex-1 min-h-0 relative", ((activeExercise && !isAuthoredInteractiveOpen) || uploadedDataFile) && "hidden")}>
          {codeEditor}
        </div>
      </div>
    </div>
  );

  // ── Preview panel ─────────────────────────────────────────────────────────
  let preview: ReactNode;
  const assetGenerator = editorTarget?.kind === "asset" ? generatorFor(editorTarget.asset.sourceFormat) : undefined;
  if (showLivePreview && editorTarget?.kind === "asset" && assetGenerator) {
    // A generated asset renders in its own engine, not the document renderer.
    preview = (
      <GeneratedAssetPreview
        key={editorKey}
        ref={generatedPreviewRef}
        asset={editorTarget.asset}
        docinfo={effectiveDocinfo ?? ""}
        files={plottableFiles}
        runtime={runtimeFor(assetGenerator.id, props.generatorRuntimes)}
        lockedReason={props.generatorRuntimes?.[assetGenerator.id]?.lockedReason}
        onOutput={handleAssetOutput}
        downloadUrlFor={props.assetDownloadUrl}
        readOnly={props.readOnly}
      />
    );
  } else if (showLivePreview && editorTarget?.kind === "asset") {
    // A stored image needs no renderer, so this doesn't wait on `canPreview`.
    preview = <AssetPreview asset={editorTarget.asset} />;
  } else if (showLivePreview && activeDataFile && !activeFileOwner) {
    preview = (
      <DataFilePreview
        key={editorKey}
        assets={assetsUsingFile(projectAssets, activeDataFile)}
        docinfo={effectiveDocinfo ?? ""}
        files={plottableFiles}
        runtimes={props.generatorRuntimes}
        onOutput={handleAssetOutput}
        downloadUrlFor={props.assetDownloadUrl}
        readOnly={props.readOnly}
      />
    );
  } else if (showLivePreview && canPreview) {
    // A snippet renders as a standalone document, so there is no surrounding
    // project to number it against and no division for either sync direction
    // to translate through. Its `divisionId` is only the key LivePreview
    // rebuilds on when the open item changes — not an xml:id.
    const target = previewedExercise
      ? {
          content: exercisePreviewContent || "",
          serverContent: exercisePreviewContent || "",
          title: previewedExercise.title?.trim() || previewedExercise.ref,
          documentTarget: "html" as const,
          onSyncToSource: undefined,
          divisionId: `exercise:${previewedExercise.ref}`,
          previewLineMap: null,
          fragment: false,
          contextSource: undefined,
          scope: "editor" as const,
          cursorLine: undefined,
          onScopeChange: undefined,
        }
      : activeSnippet
      ? {
          content: snippetPreviewContent || "",
          serverContent: snippetPreviewContent || "",
          title: snippetPreviewTitle(activeSnippet),
          documentTarget: "html" as const,
          onSyncToSource: undefined,
          divisionId: `snippet:${activeSnippet.ref}`,
          previewLineMap: null,
          fragment: false,
          contextSource: undefined,
          scope: "editor" as const,
          cursorLine: undefined,
          onScopeChange: undefined,
        }
      : {
          content: previewSource || "",
          serverContent: previewContent || "",
          title,
          documentTarget:
            previewRootType === "slideshow" ? ("slides" as const) : ("html" as const),
          onSyncToSource: handleSyncToSource,
          divisionId: activeDivision?.xmlId,
          previewLineMap,
          fragment: !previewingWholeDocument,
          contextSource: previewContextSource,
          scope: previewScope,
          cursorLine: previewCursorAssembledLine,
          onScopeChange: setPreviewScope,
        };
    preview = (
      <LivePreview
        ref={livePreviewRef}
        {...target}
        onRebuild={props.onPreviewRebuild}
        renderer={previewRendererFor(props.previewWorkerUrl)}
        generatedImageUrl={generatedImageUrl}
        projectFiles={projectFiles}
        docinfo={effectiveDocinfo}
        publication={props.publication}
        theme={props.previewTheme}
        bannerMessage={
          props.previewBannerMessage ?? DEFAULT_PREVIEW_BANNER_MESSAGE
        }
      />
    );
    // For now, we disable the visual editor.  This might come back in a later version:
    //} else {
    //  const canEditVisually = activeDivisionFormat === "pretext";
    //  const editDisabledReason =
    //    activeDivisionFormat === "markdown"
    //      ? "Visual editing is not available for Markdown documents."
    //      : activeDivisionFormat === "latex"
    //      ? "Visual editing is not available for LaTeX documents."
    //      : "";
    //  preview = (
    //    <VisualEditor
    //      content={divisionActiveSource}
    //      canEdit={canEditVisually}
    //      editDisabledReason={editDisabledReason}
    //      onChange={(content) => handleDivisionContentChange(content)}
    //    />
    //  );
  }

  // ── Project explorer sidebar ─────────────────────────────────────────────
  // Deep data + callbacks come from the store. Always rendered: collapsed, it
  // is still the thin icon rail.
  const explorerSidebar = (
    <ProjectExplorer
      hideAssets={props.hideAssets}
      readOnly={props.readOnly}
      canCreateAssets={props.projectAssets !== undefined}
      hideSnippets={props.hideSnippets}
      canCreateSnippets={props.projectSnippets !== undefined}
      canCreateDataFiles={canCreateDataFiles}
      hideExercises={props.hideExercises || props.projectExercises === undefined}
      canCreateExercises={props.projectExercises !== undefined}
      onJumpToMatch={handleJumpToMatch}
      onReplaceMatches={handleReplaceMatches}
    />
  );

  // ── Layout ────────────────────────────────────────────────────────────────
  const editorTabId = "pretext-plus-tab-editor";
  const previewTabId = "pretext-plus-tab-preview";
  const tabPanelId = "pretext-plus-tabpanel";

  let editorDisplays: ReactNode;
  if (isDoenetOpen) {
    // A Doenet activity is edited in Doenet's editor, which has a viewer of
    // its own; a second rendering of it in the preview panel would only
    // compete with that one, so the panel is withdrawn and the editor pane
    // takes the width, in both layouts.
    editorDisplays = (
      <div className="h-full w-full flex flex-row overflow-hidden isolate" data-testid="doenet-layout">
        {explorerSidebar}
        <div className="flex flex-col flex-1 min-w-0 h-full relative z-[1]">{editorPane}</div>
      </div>
    );
  } else if (isNarrowScreen) {
    // `isolate` keeps every z-index in the workspace (the editor title bar and
    // drawer, the preview's overlays) below TopBar's open menus.
    editorDisplays = (
      <div className="h-full w-full flex flex-row overflow-hidden isolate">
        {explorerSidebar}
        <div className="flex flex-col flex-1 min-w-0 h-full">
          <div className="flex border-b border-[#ddd] bg-[#f8f8f8]" role="tablist">
            <button
              type="button"
              id={editorTabId}
              role="tab"
              aria-controls={tabPanelId}
              aria-selected={activeTab === "editor"}
              tabIndex={activeTab === "editor" ? 0 : -1}
              className={clsx(
                "border-none border-b-2 border-transparent bg-transparent py-[0.6rem] px-[0.9rem] cursor-pointer",
                activeTab === "editor" && "border-b-blue-600 font-semibold",
              )}
              onClick={() => setActiveTab("editor")}
            >
              Editor
            </button>
            <button
              type="button"
              id={previewTabId}
              role="tab"
              aria-controls={tabPanelId}
              aria-selected={activeTab === "preview"}
              tabIndex={activeTab === "preview" ? 0 : -1}
              className={clsx(
                "border-none border-b-2 border-transparent bg-transparent py-[0.6rem] px-[0.9rem] cursor-pointer",
                activeTab === "preview" && "border-b-blue-600 font-semibold",
              )}
              onClick={() => setActiveTab("preview")}
              // Switching tabs would unmount the creation form, taking a
              // picked file with it.
              disabled={!!creating}
              title={creating ? "Finish or cancel the form first" : undefined}
            >
              Preview
            </button>
          </div>
          <div
            id={tabPanelId}
            className="flex-1 min-h-0"
            role="tabpanel"
            aria-labelledby={
              activeTab === "editor" ? editorTabId : previewTabId
            }
          >
            <div style={{ height: "100%" }}>
              {activeTab === "editor" ? editorPane : preview}
            </div>
          </div>
        </div>
      </div>
    );
  } else {
    editorDisplays = (
      <div className="flex flex-row w-full h-full overflow-hidden isolate">
        {explorerSidebar}
        <Group orientation="horizontal" className="h-full w-full">
          <Panel
            className="flex flex-col min-h-0 relative overflow-visible z-[1]"
            style={{ overflow: "hidden" }}
          >
            {editorPane}
          </Panel>
          <Separator className="group bg-[#f0f0f0] cursor-col-resize w-2 flex items-center justify-center border-l border-r border-[#ddd] transition-colors duration-200 ease-in-out hover:bg-[#e0e0e0] active:bg-[#d0d0d0]">
            <div className="flex flex-col gap-1 items-center justify-center h-full px-[0.5px] bg-[#dde0e6]">
              <span className="h-0.5 w-0.5 rounded-full bg-[#999] group-hover:bg-[#333]" />
              <span className="h-0.5 w-0.5 rounded-full bg-[#999] group-hover:bg-[#333]" />
            </div>
          </Separator>
          <Panel className="flex flex-col min-h-0">{preview}</Panel>
        </Group>
      </div>
    );
  }

  return (
    <DialogHostContext.Provider value={dialogHost}>
    <div
      ref={setDialogHost}
      className="flex flex-col w-full h-full flex-1 min-h-0 relative overflow-x-hidden"
      onKeyDown={handleKeyDown}
    >
      <TopBar
        logo={props.topBar.logo}
        accountArea={props.topBar.accountArea}
        helpMenu={props.topBar.helpMenu}
        toolsEntries={props.topBar.toolsEntries}
        titleOverride={props.topBar.titleOverride}
        saveStatus={props.topBar.saveStatus}
        onSaveNow={props.onSave}
        primaryAction={props.topBar.primaryAction}
        readOnly={props.readOnly}
        onSaveAndClose={props.onSaveAndClose}
        saveAndCloseLabel={props.saveAndCloseLabel}
        content={editorContent}
        sourceFormat={editorLanguage}
        docinfoFormat={rootDivision?.sourceFormat ?? activeDivisionFormat}
        rootType={previewRootType}
        onContentChange={handleEditorChange}
        onOpenImport={onOpenImport}
        onOpenClean={editorConfigs[editorLanguage].clean ? handleOpenCleanDialog : undefined}
        onOpenDocinfoEditor={onOpenDocinfoEditor}
        onOpenConvertToPretext={onOpenConvertToPretext}
        canConvertToPretext={canConvertToPretext}
        onOpenAssets={onOpenAssets}
        onOpenSnippets={onOpenSnippets}
        onOpenExercises={onOpenExercises}
        onOpenInteractives={onOpenInteractives}
        onOpenDataFiles={onOpenDataFiles}
        onShowFullSource={onShowFullSource}
        onOpenFindInProject={handleOpenFindPanel}
        hideAssets={props.hideAssets}
        hideSnippets={props.hideSnippets}
        hideExercises={props.hideExercises}
        pasteAutoConvert={pasteAutoConvert}
        onTogglePasteAutoConvert={togglePasteAutoConvert}
        menuState={codeEditorMenuState}
      />
      <div className="flex flex-1 min-h-0 flex-col relative">
        <ErrorBoundary resetKeys={[editorContent, editorKey]}>
          {editorDisplays}
        </ErrorBoundary>
        {isImportDialogOpen ? (
          <ImportDialog
            engines={props.importEngines}
            onShare={props.onImportShare}
            parentType={activeDivision?.type}
            takenIds={takenImportIds(divisions, projectAssets, [
              ...(projectSnippets ?? []),
              ...(projectExercises ?? []),
            ])}
            onClose={() => closeModal("isImportDialogOpen")}
          />
        ) : null}
        {isCleanDialogOpen ? (
          <LatexCleanDialog
            findings={cleanFindings}
            onApply={() => handleApplyClean()}
            onApplyRule={(ruleId) => handleApplyClean([ruleId])}
            onClose={() => closeModal("isCleanDialogOpen")}
          />
        ) : null}
        {isConvertDialogOpen && activeDivision && divisionConvertedPretext ? (
          <ConvertToPretextDialog
            source={divisionActiveSource}
            sourceFormat={activeDivisionFormat}
            pretextSource={divisionConvertedPretext}
            onConfirm={handleConvertToPretext}
            onClose={() => closeModal("isConvertDialogOpen")}
          />
        ) : null}
        {isDocinfoEditorOpen ? (
          <DocinfoEditor
            docinfo={docinfo}
            showCommonDocinfoControls
            commonDocinfo={commonDocinfo}
            initialUseCommonDocinfo={useCommonDocinfo}
            onClose={(value) => {
              closeModal("isDocinfoEditorOpen");
              if (value !== undefined) {
                setDocinfo({
                  docinfo: value.docinfo,
                  commonDocinfo: value.commonDocinfo,
                  useCommonDocinfo: value.useCommonDocinfo,
                });
                bridge?.localDocinfoChange(
                  value.docinfo,
                  value.useCommonDocinfo,
                );
                props.onCommonDocinfoChange?.(value.commonDocinfo);
                props.onUseCommonDocinfoChange?.(value.useCommonDocinfo);
                // Docinfo is document-wide: report it against the root
                // division through the unified content-change channel.
                const docinfoTarget = rootDivision ?? activeDivision;
                emitContentChange(
                  docinfoTarget?.xmlId ?? "",
                  docinfoTarget?.source ?? "",
                  docinfoTarget?.sourceFormat ?? "pretext",
                  {
                    docinfo: value.docinfo,
                    commonDocinfo: value.commonDocinfo,
                    useCommonDocinfo: value.useCommonDocinfo,
                  },
                );
              }
            }}
          />
        ) : null}
        {isFullSourceOpen ? (
          <FullSourceModal
            source={fullProjectSource}
            onClose={() => closeModal("isFullSourceOpen")}
          />
        ) : null}
      </div>
    </div>
    </DialogHostContext.Provider>
  );
};

export default Editors;
