// Pure mappers between Rails' project JSON shape and the web-editor's
// `Division`/`Asset` shapes. Shared by every host that mounts `<Editors>`
// (./editor.jsx for the authenticated editor, ./shared_source.jsx for the
// read-only share view) so they can't silently drift on how the same JSON
// is interpreted.

import {
  assembleFullProjectSource,
  assembleProjectFiles,
  DEFAULT_LANGUAGE,
  isDataFile,
  placeImportedAssets,
  splitDivisionSource,
  withExternalDirectory,
} from "@pretextbook/web-editor";

/** @typedef {import("@pretextbook/web-editor").Asset} Asset */
/** @typedef {import("@pretextbook/web-editor").Division} Division */
/** @typedef {import("@pretextbook/web-editor").Snippet} Snippet */
/** @typedef {import("@pretextbook/web-editor").Exercise} Exercise */
/** @typedef {import("@pretextbook/web-editor").ProjectFile} ProjectFile */

/**
 * A division record as returned by the Rails `divisions` JSON array
 * (`divisions/_division.json.jbuilder`). `source` is the division's body; its
 * element is built from the rest.
 * @typedef {Object} RailsDivision
 * @property {string|number} id
 * @property {string} [ref]
 * @property {string} [source]
 * @property {string} [source_format]
 * @property {boolean} [is_root]
 * @property {string} [title]
 * @property {string} [division_type]
 * @property {Object<string, string>} [attrs]
 */

/**
 * An asset record as returned by Rails' single per-project Asset model
 * (`assets/_asset.json.jbuilder`) -- flat, no nested library/project split.
 * @typedef {Object} RailsAsset
 * @property {string} id
 * @property {string} [ref]
 * @property {"file_asset"|"authored_asset"} kind
 * @property {string} [source_format] - "pretext", or for a generated asset (an authored
 *   one written in a generator's language) the generator's id ("prefigure", "tikz",
 *   "asymptote", "sageplot"), which
 *   decides how the editor treats the source and the element the assembled `<image>`
 *   wraps it in.
 * @property {string} [preview_input_digest] - For a generated asset, the sha256 of the
 *   render input its stored picture was built from (see Content#render_input).
 * @property {string} [title]
 * @property {string} [source]
 * @property {string} [short_description] - Plain-text image alt description; rendered as
 *   `<shortdescription>` in the assembled PreTeXt.
 * @property {string} [path] - Fetchable share URL; present only when a file is attached.
 * @property {string} [extension] - Present only when a file is attached.
 * @property {string} [thumbnail_path] - Fetchable small-preview URL; present only when the
 *   attached file can be thumbnailed (see Asset#thumbnailable?).
 * @property {string} [content_type] - The attached file's MIME type; present only when a
 *   file is attached.
 */

/**
 * A snippet record as returned by Rails' `snippets` JSON array
 * (`snippets/_snippet.json.jbuilder`).
 * @typedef {Object} RailsSnippet
 * @property {string} id
 * @property {string} [ref]
 * @property {string} [title]
 * @property {string} [source]
 * @property {string} [source_format]
 */

/**
 * An exercise record as returned by Rails' `exercises` JSON array
 * (`exercises/_exercise.json.jbuilder`). `source` is the children of its
 * `<exercise>`; the element is built from `ref`, `title` and `attrs`.
 * @typedef {Object} RailsExercise
 * @property {string} id
 * @property {string} [ref]
 * @property {string} [title]
 * @property {string} [source]
 * @property {string} [source_format] - "pretext" (a designer exercise) or "doenetml" (a Doenet activity).
 * @property {Object<string, string>} [attrs]
 */

/**
 * The editor's own working representation of a division -- a {@link Division}
 * with its record id.
 * @typedef {Object} EditorDivision
 * @property {string} id
 * @property {string} xmlId
 * @property {string} source
 * @property {string} sourceFormat
 * @property {string} title
 * @property {string} type
 * @property {Object<string, string>} [attrs]
 */

// Map one Rails division record to the web-editor's Division shape. A
// division's type, title and attributes are its own columns, read
// straight across; only a record without a type (one the server has not yet
// given one) gets the default its place implies -- the project's type for the
// root, a section otherwise.
/**
 * @param {RailsDivision} d
 * @param {"article"|"book"|"slideshow"} projectType
 * @returns {EditorDivision}
 */
export function railsDivisionToEditor(d, projectType = "article") {
  return {
    id: String(d.id),
    xmlId: d.ref ?? "",
    source: d.source ?? "",
    sourceFormat: d.source_format ?? "pretext",
    title: d.title ?? "",
    type: d.division_type || (d.is_root ? projectType : "section"),
    attrs: d.attrs ?? {},
  };
}

// The inverse, as a `divisions_attributes` entry. `is_root` is deliberately
// absent: nothing the editor sends may move which division is the root.
/**
 * @param {EditorDivision} d
 * @returns {Object}
 */
export function editorDivisionToRails(d) {
  return {
    id: d.id,
    ref: d.xmlId,
    source: d.source,
    source_format: d.sourceFormat,
    title: d.title ?? "",
    division_type: d.type,
    attrs: d.attrs ?? {},
  };
}

// An import payload's divisions in the shape Rails stores them. The importer
// (@pretextbook/import's serializeProjectToPlusPayload) writes each division's
// whole source, element and all -- a PreTeXt wrapper, a LaTeX header, Markdown
// frontmatter -- so each is taken apart here into its body and the columns its
// element is built from. A source naming no type of its own gets its place's:
// the project's document type for the root, a section otherwise.
/**
 * @param {{document_type?: string, title?: string, divisions_attributes?: Object[]}} payload
 * @returns {Object} `payload` with its divisions split
 */
export function splitImportedDivisions(payload) {
  if (!payload.divisions_attributes) return payload;
  const rootType = ROOT_ELEMENT_TYPES.includes(payload.document_type)
    ? payload.document_type
    : "article";
  return {
    ...payload,
    divisions_attributes: payload.divisions_attributes.map((d) => {
      const split = splitDivisionSource(d.source ?? "", d.source_format ?? "pretext", {
        type: d.is_root ? rootType : "section",
        title: d.is_root ? payload.title : undefined,
      });
      return {
        ...d,
        source: split.body,
        title: split.title,
        division_type: split.type,
        attrs: split.attrs,
      };
    }),
  };
}

// An import payload's pictures as the project's assets. The importer leaves a
// picture in the source the way the upload wrote it -- an `<image source>`, an
// `\includegraphics`, a drawn `<latex-image>` -- next to a list of the files it
// found; placeImportedAssets rewrites each into the placeholder that places an
// asset, and says which assets that takes. Here those become the payload's:
// the importer's file assets, now carrying what the document said about them,
// and a generated asset for each drawn picture.
//
// `assetLimit` is how many assets the account has room for. A file past it is
// left out of the payload but stays placed in the source, and is counted in
// `skippedAssets` so the author can be told.
//
// The importer describes every file by its name, for want of anything better.
// That was harmless while nothing placed the asset; placed, it would put
// "plot.png" into the document as the picture's alt text, where the source had
// none. So a description that is only the file's name is dropped, and the
// asset is left for its author to describe.
//
// Generated assets go first: Rails trims a payload that is still too long from
// the end (ProjectsController#trim_import_assets!), and a drawn picture's
// source is now nowhere but its asset.
/**
 * @param {{divisions_attributes?: Object[], assets_attributes?: Object[]}} payload
 * @param {{assetLimit?: number|null}} [options]
 * @returns {{payload: Object, skippedAssets: number}}
 */
export function placeImportedImages(payload, { assetLimit } = {}) {
  const divisions = payload.divisions_attributes ?? [];
  const assets = payload.assets_attributes ?? [];
  const placed = placeImportedAssets(
    divisions.map((d) => ({
      ref: d.ref,
      source: d.source ?? "",
      sourceFormat: d.source_format ?? "pretext",
    })),
    assets.map((a) => ({ ref: a.ref, fileName: a.file?.filename ?? a.title ?? a.ref })),
    { assetLimit },
  );
  const byRef = new Map(assets.map((a) => [a.ref, a]));
  return {
    payload: {
      ...payload,
      divisions_attributes: divisions.map((d, i) => ({ ...d, source: placed.sources[i] })),
      assets_attributes: [
        ...placed.generatedAssets.map((g) => ({
          ref: g.ref,
          kind: "authored",
          title: g.ref,
          source_format: g.sourceFormat,
          source: g.source,
          ...(g.shortDescription ? { short_description: g.shortDescription } : {}),
        })),
        ...placed.fileAssets.map((f) => {
          const { short_description: named, ...asset } = byRef.get(f.ref);
          const described = f.shortDescription || (named === asset.file?.filename ? "" : named);
          return {
            ...asset,
            ...(described ? { short_description: described } : {}),
            ...(f.source ? { source: f.source } : {}),
          };
        }),
      ],
    },
    skippedAssets: placed.skippedFileRefs.length,
  };
}

// Since Rails collapsed LibraryAsset/ProjectAsset into a single per-project
// `Asset`, its `id` IS the identity the web-editor keys on directly -- no more
// project-asset-vs-library-asset split, and nothing extra to carry alongside it.
//
// An asset still carries three distinct file references, and they must not be
// confused:
//
//  * `url` -- `path`, Rails' `content_file_project_path` redirect. A real,
//    fetchable URL to the full file. Used ONLY for the editor's own UI: the
//    "Manage asset" dialog's live preview, and as a fallback thumbnail when
//    `thumbnailUrl` is unavailable.
//
//  * `thumbnailUrl` -- `thumbnail_path`, Rails' `content_thumbnail_project_path`
//    redirect to a small resized variant. A real, fetchable URL, present only
//    when the file is thumbnailable (see Asset#thumbnailable?). Used for the
//    asset list's `<img src>` in the Asset Manager.
//
//  * `fileRef` -- a bare `<ref>.<ext>` external-asset filename. This is what the
//    web-editor emits as the `<image source="...">` attribute in any assembled
//    PreTeXt (live preview or save). The build server treats that value as a
//    plain external-asset filename and prepends `external/` itself, so a real
//    URL there would double-prefix. See the `<base>` tags in
//    projects_controller.rb / project.rb that make the resulting relative path
//    resolve wherever the build's output is displayed.
//
// `isFile` distinguishes a file-backed asset from one defined purely by its
// authored `source`; read straight from Rails' `kind` column (`file`/
// `authored`), the single source of truth for that distinction.
//
// The bare `<ref>.<ext>` source filename for a file-backed asset, or undefined
// for a non-file asset (which relies entirely on its authored `source`) or one
// with no ref yet.
/**
 * @param {RailsAsset} asset
 * @param {string|undefined} ref
 * @returns {string|undefined}
 */
export function fileRefFor(asset, ref) {
  if (!asset.path || !ref) return undefined;
  return asset.extension ? `${ref}.${asset.extension}` : ref;
}

// Map one Rails asset to the web-editor's Asset shape.
/**
 * @param {RailsAsset} a
 * @returns {Asset}
 */
export function railsAssetToEditor(a) {
  return {
    id: String(a.id),
    ref: a.ref ?? "",
    title: a.title,
    source: a.source ?? undefined,
    shortDescription: a.short_description ?? undefined,
    url: a.path ?? undefined,
    thumbnailUrl: a.thumbnail_path ?? undefined,
    extension: a.extension ?? undefined,
    contentType: a.content_type ?? undefined,
    isFile: a.kind === "file_asset",
    fileRef: fileRefFor(a, a.ref),
    sourceFormat: a.source_format ?? undefined,
    previewInputDigest: a.preview_input_digest ?? undefined,
  };
}

// Strip a host project-asset record down to the bare web-editor Asset shape.
// `url`/`thumbnailUrl` are the real file URLs (asset-manager UI); `fileRef` is
// the bare `<ref>.<ext>` filename the web-editor emits as `<image source>` --
// see railsAssetToEditor for why these must stay distinct.
/**
 * @param {Asset} rec
 * @returns {Asset}
 */
export function toEditorAsset(rec) {
  return {
    id: rec.id,
    ref: rec.ref,
    title: rec.title,
    source: rec.source,
    shortDescription: rec.shortDescription,
    url: rec.url,
    thumbnailUrl: rec.thumbnailUrl,
    extension: rec.extension,
    contentType: rec.contentType,
    fileRef: rec.fileRef,
    // Already correctly set by railsAssetToEditor upstream (from Rails' real
    // `kind` column) for every asset that reaches this function.
    isFile: rec.isFile,
    sourceFormat: rec.sourceFormat,
    previewInputDigest: rec.previewInputDigest,
  };
}

// Map one Rails snippet to the web-editor's Snippet shape. Simpler than an
// asset's mapper -- no file/thumbnail/content-type fields, since a snippet is
// always pure text.
/**
 * @param {RailsSnippet} s
 * @returns {Snippet}
 */
export function railsSnippetToEditor(s) {
  return {
    id: String(s.id),
    ref: s.ref ?? "",
    title: s.title ?? "",
    source: s.source ?? "",
    sourceFormat: s.source_format ?? "pretext",
  };
}

// Strip a host project-snippet record down to the bare web-editor Snippet
// shape. Mirrors `toEditorAsset`.
/**
 * @param {Snippet} rec
 * @returns {Snippet}
 */
export function toEditorSnippet(rec) {
  return {
    id: rec.id,
    ref: rec.ref,
    title: rec.title,
    source: rec.source,
    sourceFormat: rec.sourceFormat,
  };
}

// Map one Rails exercise to the web-editor's Exercise shape.
/**
 * @param {RailsExercise} e
 * @returns {Exercise}
 */
export function railsExerciseToEditor(e) {
  return {
    id: String(e.id),
    ref: e.ref ?? "",
    title: e.title ?? "",
    source: e.source ?? "",
    // "exercise" or "interactive": the two travel in one collection.
    kind: e.kind ?? "exercise",
    attrs: e.attrs ?? {},
    // "pretext" for an exercise's or an interactive's body, "doenetml" for a Doenet activity.
    sourceFormat: e.source_format ?? "pretext",
  };
}

// Strip a host project-exercise record down to the bare web-editor Exercise
// shape. Mirrors `toEditorSnippet`.
/**
 * @param {Exercise} rec
 * @returns {Exercise}
 */
export function toEditorExercise(rec) {
  return {
    id: rec.id,
    ref: rec.ref,
    kind: rec.kind,
    title: rec.title,
    source: rec.source,
    attrs: rec.attrs,
    sourceFormat: rec.sourceFormat,
  };
}

// Map one Rails file (`files/_file.json.jbuilder`: something an interactive
// loads from the external directory, or a data file, which has a title) to the
// web-editor's ProjectFile shape. A
// text file carries its text; an upload only where the host serves it.
/**
 * @typedef {Object} RailsFile
 * @property {string} id
 * @property {string} ref
 * @property {string} [title]
 * @property {string} path
 * @property {boolean} [text]
 * @property {string} [source]
 * @property {string} [content_type]
 * @property {string} [url]
 * @property {string} [digest] - What tells this version of a data file from another; sent only to
 *   the assembler, for a build to notice that a file a diagram plots has changed.
 */

/**
 * @param {RailsFile} f
 * @returns {import("@pretextbook/web-editor").ProjectFile}
 */
export function railsFileToEditor(f) {
  return {
    id: String(f.id),
    ref: f.ref ?? "",
    title: f.title ?? undefined,
    path: f.path ?? "",
    source: f.text ? (f.source ?? "") : "",
    binary: f.text ? undefined : true,
    url: f.url ?? undefined,
    contentType: f.content_type ?? undefined,
    digest: f.digest ?? undefined,
  };
}

// Strip a host file record down to the bare web-editor shape. Mirrors `toEditorSnippet`.
/**
 * @param {import("@pretextbook/web-editor").ProjectFile} rec
 * @returns {import("@pretextbook/web-editor").ProjectFile}
 */
export function toEditorFile(rec) {
  return {
    id: rec.id,
    ref: rec.ref,
    title: rec.title,
    path: rec.path,
    source: rec.source,
    binary: rec.binary,
    url: rec.url,
    contentType: rec.contentType,
    digest: rec.digest,
  };
}

// ---------------------------------------------------------------------------
// Whole-project mapping and assembly
// ---------------------------------------------------------------------------
//
// Below this line the module stops being per-record mappers and becomes the
// one definition of "Rails project JSON -> the assembled PreTeXt document".
// Three hosts share it: the authenticated editor (./editor.jsx), the read-only
// share view (./shared_source.jsx), and -- since the server took over building
// the document a real `pretext build` consumes -- the Node assembler that
// SourceAssembler shells out to (../../../script/assemble-source.mjs).
//
// That last one is the reason this lives here rather than in editor.jsx. The
// server's assembled source has to be the same document the browser would have
// produced from the same project, byte for byte; the only way to guarantee that
// is for both to run this code rather than two readings of it.

/**
 * The full project JSON returned by the editor-state endpoint
 * (`projects/_project.json.jbuilder`).
 * @typedef {Object} RailsProjectJson
 * @property {string} [title]
 * @property {string} [docinfo]
 * @property {string} [common_docinfo]
 * @property {boolean} [use_common_docinfo]
 * @property {string|null} [description]
 * @property {string} [default_blurb]
 * @property {string} [publication]
 * @property {string} [document_type]
 * @property {string} [language]
 * @property {RailsDivision[]} [divisions]
 * @property {RailsAsset[]} [assets]
 * @property {RailsSnippet[]} [snippets]
 * @property {RailsExercise[]} [exercises]
 * @property {RailsFile[]} [files]
 */

/**
 * The client-side working/server-snapshot state mirrored from Rails and fed
 * to (or read back from) the `<Editors>` component.
 * @typedef {Object} EditorState
 * @property {string} title
 * @property {string} docinfo
 * @property {string} commonDocinfo
 * @property {string} publication The project's resolved publication file, for the live preview.
 * @property {boolean} useCommonDocinfo
 * @property {string} projectDescription - the project page's description, offered as the document's
 * @property {string|undefined} defaultBlurb - the `<blurb>` every new project starts with
 * @property {string} language
 * @property {"article"|"book"|"slideshow"} projectType
 * @property {EditorDivision[]} divisions
 * @property {Asset[]} [projectAssets]
 * @property {Snippet[]} [projectSnippets]
 * @property {Exercise[]} [projectExercises]
 * @property {string} [rootDivisionId]
 */

// Root element tag names the editor understands, which is also exactly the set
// of `Project#document_type` values -- see railsToEditorState for why the two
// vocabularies are deliberately the same.
const ROOT_ELEMENT_TYPES = [ "article", "book", "slideshow" ];

// Transform the full project JSON into the state the editor renders from.
/**
 * @param {RailsProjectJson} json
 * @returns {EditorState}
 */
export function railsToEditorState(json) {
  const root = (json.divisions ?? []).find((d) => d.is_root);
  const title = json.title ?? "";
  // `document_type` and the editor's `projectType` are the same vocabulary --
  // root element tag names -- so this is an identity map with a fallback, not a
  // translation. That is deliberate: it is the type a root with none of its own
  // is given, so it has to be a real tag name. Anything unrecognised becomes an
  // article, since a wrong tag is worse than a default one.
  const projectType = ROOT_ELEMENT_TYPES.includes(json.document_type)
    ? json.document_type
    : "article";
  return {
    title,
    docinfo: json.docinfo ?? "",
    commonDocinfo: json.common_docinfo ?? "",
    useCommonDocinfo: json.use_common_docinfo ?? false,
    projectDescription: json.description ?? "",
    defaultBlurb: json.default_blurb,
    publication: json.publication ?? "",
    language: json.language ?? DEFAULT_LANGUAGE,
    projectType,
    divisions: (json.divisions ?? []).map((d) => railsDivisionToEditor(d, projectType)),
    projectAssets: (json.assets ?? []).map(railsAssetToEditor),
    projectSnippets: (json.snippets ?? []).map(railsSnippetToEditor),
    projectExercises: (json.exercises ?? []).map(railsExerciseToEditor),
    projectFiles: (json.files ?? []).map(railsFileToEditor),
    // rootDivisionId is the root division's *xmlId* (its ref), which is how the
    // web-editor identifies divisions, not the database id.
    rootDivisionId: root ? (root.ref ?? "") : undefined,
    // The root's *database* id: stable across xml:id renames, which is how the
    // collab save path re-finds the root in doc-derived state.
    rootDivisionUuid: root ? String(root.id) : undefined,
    // Real-time collaboration flag + the identity shown on remote cursors.
    collaborative: json.collaborative === true,
    editorUser: json.editor_user ?? null,
    // Records the collaborative document holds that the saved project does
    // not (see collab/projectionIssues.js). Always empty for a solo project.
    projectionIssues: Array.isArray(json.projection_issues) ? json.projection_issues : [],
    // Words the spell checker has been taught on this project. Read-only here,
    // like the two fields above: additions go straight to their own endpoint.
    dictionaryWords: json.dictionary_words ?? [],
  };
}

// The docinfo actually in effect: the user's common docinfo when the project
// is opted in to it (and one is set), otherwise the project's own docinfo.
/**
 * @param {EditorState} state
 * @returns {string}
 */
export function effectiveDocinfo(state) {
  return state.useCommonDocinfo && state.commonDocinfo ? state.commonDocinfo : state.docinfo;
}

// Assemble the full, standalone PreTeXt document a build consumes.  The
// web-editor owns this entirely: `assembleFullProjectSource` resolves every
// <plus:* ref="..."/> placeholder, converts any latex/markdown divisions to
// PreTeXt, wraps the result in the outer <pretext> with the docinfo we pass
// inserted as a sibling, and guarantees the root element carries a label/xml:id
// so the build server knows which file to return.
//
// The only thing Rails contributes is *which* docinfo is in effect (the user's
// common preamble vs. the project's own) -- the rest of the document shape is
// not reshaped here.
// `projectAssets` are passed in rather than read off `state` so the editor can
// hand over its live asset pool: it owns that pool and keeps no working copy on
// `state`. The document only needs the assets to resolve each
// <plus:image ref="..."/> placeholder it emits.
/**
 * @param {EditorState} state
 * @param {Asset[]} projectAssets
 * @param {Snippet[]} projectSnippets
 * @param {Exercise[]} [projectExercises]
 * @param {ProjectFile[]} [projectFiles]
 * @returns {string}
 */
export function assembleFullPretextSource(
  state,
  projectAssets,
  projectSnippets,
  projectExercises = [],
  projectFiles = [],
) {
  if (!state.rootDivisionId) return "";
  return assembleFullProjectSource(
    state.divisions,
    state.rootDivisionId,
    effectiveDocinfo(state),
    projectAssets.map(toEditorAsset),
    state.language,
    projectSnippets.map(toEditorSnippet),
    projectExercises.map(toEditorExercise),
    projectFiles.map(toEditorFile),
  );
}

// Where a project archive keeps uploaded files, relative to source/main.ptx:
// assets/, beside source/ (ProjectArchiveBuilder::EXTERNAL_DIR in Rails).
export const ARCHIVE_EXTERNAL_DIRECTORY = "../assets";

// The docinfo of a document bound for a project archive -- a build, a download,
// a generated-asset render: the one in effect, declaring where the archive puts
// uploaded files. PreTeXt reads the external directory from the docinfo
// (`directories/@external`, since 2026-07-30), not the publication file. Only
// the server's assembly adds it; the editor's preview has no directory to name.
//
// Data files are in a folder of that directory, which is declared as the data
// directory too: PreTeXt reads a `<dataurl>` from the one and a PreFigure
// diagram's data from the other. Only when there are any, since a build stops at
// a declared directory that is not there. See docs/data-files-plan.md.
/**
 * @param {EditorState} state
 * @returns {string}
 */
export function archiveDocinfo(state) {
  return withExternalDirectory(
    effectiveDocinfo(state) ?? "",
    ARCHIVE_EXTERNAL_DIRECTORY,
    state.projectFiles.some(isDataFile) ? `${ARCHIVE_EXTERNAL_DIRECTORY}/data` : undefined,
  );
}

/**
 * The same project as {@link assembleFullPretextSource} assembles, as the files
 * of a PreTeXt project an author can edit by hand: `main.ptx`, `docinfo.ptx`,
 * a file per placed division and per Doenet activity, joined by `xi:include`
 * (see `assembleProjectFiles` in the web-editor). Paths are relative to the
 * source directory. A project with no root division is one empty `main.ptx`.
 * A data file a program reads is included from the archive's own copy of it, so
 * an author who edits that file has edited the document.
 *
 * @param {RailsProjectJson} json
 * @returns {{ path: string, content: string }[]}
 */
export function assembleProjectJsonFiles(json) {
  const state = railsToEditorState(json);
  if (!state.rootDivisionId) return [{ path: "main.ptx", content: "" }];
  return assembleProjectFiles(
    state.divisions,
    state.rootDivisionId,
    archiveDocinfo(state),
    state.projectAssets.map(toEditorAsset),
    state.language,
    state.projectSnippets.map(toEditorSnippet),
    state.projectExercises.map(toEditorExercise),
    state.projectFiles.map(toEditorFile),
    ARCHIVE_EXTERNAL_DIRECTORY,
  );
}

/**
 * Rails project JSON straight through to the assembled document, for a host
 * that has no editor session to read state from -- the Node assembler. Equal by
 * construction to what a browser editing that same project would produce, which
 * is the property the server-side build path depends on.
 *
 * Returns `""` for a project with no root division, exactly as the editor's own
 * save path does: there is no document to assemble yet, and an empty string is
 * what the column held in that case.
 *
 * @param {RailsProjectJson} json
 * @returns {string}
 */
export function assembleProjectJson(json) {
  const state = railsToEditorState(json);
  return assembleFullPretextSource(
    { ...state, docinfo: archiveDocinfo(state), useCommonDocinfo: false },
    state.projectAssets,
    state.projectSnippets,
    state.projectExercises,
    state.projectFiles,
  );
}
