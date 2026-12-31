// Main entry point for the npm package
// Import CSS styles - the visual-editor exports its CSS via this path
// This import works in both development and production
//import "@pretextbook/visual-editor/styles";

// Import own styles
import "./index.css";

export { default as Editors } from "./components/Editors";
export type { editorProps, EditorsHandle } from "./components/Editors";
export {
  convertLatexToPretext,
  derivePretextContent,
  detectSourceFormat,
} from "./contentConversion";
export type {
  Asset,
  GeneratorId,
  AssetSourceFormat,
  EditorContentChange,
  EditorContentState,
  EditorDivisionContentChange,
  EditorRecordSourceChange,
  RecordKind,
  Exercise,
  ExercisePoolKind,
  ExerciseSourceFormat,
  ProjectFile,
  FeedbackSubmission,
  Snippet,
  SourceFormat,
} from "./types/editor";
// The same payload the import wizard hands its host, so one handler serves both.
export type { ConversionShare } from "@pretextbook/import/react";
export type {
  Division,
  DivisionType,
  // Deprecated aliases kept for migration compatibility
  /** @deprecated Use `DivisionType` instead. */
  DocumentSectionType,
  /** @deprecated Use `Division` instead. */
  DocumentSection,
  /** @deprecated Chapters are now plain `Division` records with type `"chapter"`. */
  DocumentChapter,
} from "./types/sections";
export type {
  DivisionTreeNode,
  DivisionRefEntry,
  TreeOptions,
  DataFileRefSpan,
  DataFileTag,
  DivisionSourceSplit,
  DivisionSplitFallback,
} from "./sectionUtils";
export { LANGUAGES, DEFAULT_LANGUAGE } from "./languages";
export type { LanguageOption } from "./languages";
export {
  assembleProjectSource,
  assembleFullProjectSource,
  assembleProjectFiles,
  withExternalDirectory,
  // Division ref utilities (new architecture)
  parseDivisionRefs,
  parseDivisionRefEntries,
  divisionRefTag,
  insertDivisionRef,
  isMatterDivisionType,
  removeDivisionRef,
  moveDivisionRef,
  renameDivisionRef,
  findDivisionParent,
  reorderDivisionRefs,
  getOrphanedDivisions,
  getOrphanRoots,
  buildDivisionTree,
  wrapDivisionForPreview,
  assembleSnippetPreviewSource,
  SNIPPET_PREVIEW_TITLE,
  assembleExercisePreviewSource,
  wrapExerciseSource,
  // Division element utilities: a division stores its body only, and its
  // element (type, xml:id, title, label, attributes) is built from its fields.
  splitDivisionSource,
  wrapDivisionSource,
  divisionHeaderParts,
  displayTitle,
  createNewSection,
  createIntroduction,
  createConclusion,
  getSectionAttributes,
  // LaTeX division utilities
  parseLatexDivisionHeader,
  buildLatexDivisionHeader,
  createNewLatexSection,
  createLatexIntroduction,
  createLatexConclusion,
  // Snippet ref utilities
  parseSnippetRefs,
  renameSnippetRef,
  removeSnippetRef,
  snippetEmbedCode,
  uniqueRef,
  // Exercise ref utilities
  parseExerciseRefs,
  renameExerciseRef,
  removeExerciseRef,
  exerciseEmbedCode,
  EXERCISE_PLACEMENT_TAGS,
  EXERCISE_WRAPPER_TAGS,
  isExercisePlacementTag,
  parseDataFileRefs,
  renameDataFileRef,
  removeDataFileRef,
  dataFileEmbedCode,
} from "./sectionUtils";
export type { ExercisePlacementTag } from "./sectionUtils";
// An import's pictures, as the project's assets.
export { placeImportedAssets } from "./importAssets";
export type {
  ImportDivisionSource,
  ImportFileAsset,
  ImportedGeneratedAsset,
  PlacedFileAsset,
  PlacedImportAssets,
  PlaceImportedAssetsOptions,
} from "./importAssets";
// Data files: a project file in `data/`, which the document links to (see docs/data-files-plan.md).
export { DATA_FOLDER, isDataFile, buildDataFileView } from "./dataFiles";
export type { DataFileRow, DataFileStatus, DataFileSources, DataFileUse } from "./dataFiles";
// Doenet activities: an exercise written in DoenetML (see docs/doenet-plan.md).
export {
  DEFAULT_DOENETML_VERSION,
  DOENET_STARTER,
  DOENET_DEFAULT_ATTRS,
  effectiveDoenetmlVersion,
  docinfoDoenetmlVersion,
} from "./doenet";
export {
  buildProjectSnippetView,
  makeUniqueSnippetRef,
} from "./snippetView";
export type { SnippetRow, SnippetStatus } from "./snippetView";
export { buildProjectExerciseView } from "./exerciseView";
export type { ExerciseRow, ExerciseStatus } from "./exerciseView";

// Collaboration: the shared-doc schema (hosts seed/serialize through these)
// and the session types the `collaboration` prop expects. The host owns the
// transport (creating, seeding, and syncing the Y.Doc with its server).
export {
  COLLAB_SCHEMA_VERSION,
  seedDocFromState,
  docToState,
  clearDeletions,
  getDivisionsMap,
  getAssetsMap,
  getSnippetsMap,
  getExercisesMap,
  getMetaMap,
  getDeletedMap,
  getDivisionText,
  getSnippetText,
  getAssetText,
} from "./collab/schema";
export type {
  CollabAssetSnapshot,
  CollabSnippetSnapshot,
  CollabExerciseSnapshot,
  CollabDeletedKind,
  CollabDeletion,
  CollabDivisionSnapshot,
  CollabDocSnapshot,
  CollabDocState,
} from "./collab/schema";
export type { CollabSession, CollabUser } from "./collab/types";
// Generated assets: the generator registry a host may inspect, the runtime
// configuration it passes as `generatorRuntimes`, and the output it receives
// through `onAssetOutput`. The workers a host bundles are the
// `./prefigure-worker` and `./tikz-worker` exports.
export { generators, generatorIds, GeneratorRenderError } from "./generators";
export type {
  AssetGenerator,
  GeneratorRuntimeConfigs,
  GeneratorRuntimeOptions,
  RenderResult,
  ServerRender,
  ServerRenderRequest,
} from "./generators";
export type { GeneratedAssetOutput } from "./components/GeneratedAssetPreview";

// Record ids are minted client-side (see `onDivisionAdd`); exported so a host
// can mint one for a record it creates outside the editor's own flows.
export { newRecordId } from "./recordId";

// Spell checking: hosts configure it once at startup (dictionary location,
// which PreTeXt constructs to look inside, where "Add to dictionary" persists).
// Serving the Hunspell files is the host's job — see the README.
export {
  configureSpellCheck,
  DEFAULT_SPELL_CHECK_SCOPES,
  DEFAULT_DICTIONARY_SOURCE,
} from "./components/editorConfigs/spellcheck";
export type {
  SpellCheckSettings,
  SpellCheckScope,
  SpellCheckScopeSetting,
  DictionarySource,
  UserWordStore,
} from "./components/editorConfigs/spellcheck";

// Export components
export { default as CodeEditor } from "./components/CodeEditor";
// A generic, host-agnostic "button that opens a panel of entries" primitive —
// exported so a host can build menus (e.g. Help/Account) that are pixel- and
// keyboard-identical to the editor's own File/Edit/Insert/Tools menus.
export { default as MenuDropdown } from "./components/MenuDropdown";
export type {
  MenuDropdownProps,
  MenuEntry,
  MenuLeafEntry,
} from "./components/MenuDropdown";
// The editor's shared icon set, for host-built controls in the top bar.
export { DashboardIcon, UserIcon } from "./components/icons";
export type { TopBarPrimaryAction } from "./components/TopBar";
export type { SaveStatus } from "./components/SaveStatusIndicator";
export type { LockedFeature, LockedFeatures } from "./components/lockedFeatures";
export type { EditorImportEngine } from "./importConvert";
//export { VisualEditor } from "@pretextbook/visual-editor";
export { default as LivePreview } from "./components/LivePreview";
export { default as FeedbackLink } from "./components/FeedbackLink";
export { default as DocinfoEditor } from "./components/DocinfoEditor";
export type {
  DocinfoEditorProps,
  DocinfoEditorCloseValue,
} from "./components/DocinfoEditor";
export { postToIframe } from "./components/postToIframe";
// PreTeXt diagnostics fetch their RELAX NG grammar from jsDelivr by default;
// a host that needs to self-host (offline use, a strict CSP) redirects it.
export { setPretextSchemaUrl } from "./components/editorConfigs/pretextSchema";
