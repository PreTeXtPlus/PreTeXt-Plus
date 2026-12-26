import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Editors,
  configureSpellCheck,
  DashboardIcon,
  DEFAULT_LANGUAGE,
  COLLAB_SCHEMA_VERSION,
  generators,
  GeneratorRenderError,
} from "@pretextbook/web-editor";
import { buildImportEngines } from "./importEngines";
import { buildImportShare } from "./importShare";
import { CollabOutdatedError, YCableProvider } from "./collab/yCableProvider";
import { describeProjectionIssue, sameProjectionIssues } from "./collab/projectionIssues";
import {
  describeInvariantViolation,
  incidentDetailFor,
  incidentKindFor,
} from "./collab/invariantNotices";
import { reportCollabIncident } from "./collab/reportIncident";
import {
  editorDivisionToRails,
  railsAssetToEditor,
  toEditorAsset,
  railsSnippetToEditor,
  toEditorSnippet,
  railsExerciseToEditor,
  toEditorExercise,
  railsFileToEditor,
  toEditorFile,
  railsToEditorState,
} from "./railsProjectMapping";
import AccountArea from "./AccountArea";
import { buildHelpMenu } from "./helpEntries";
import { TOOLS_ENTRIES } from "./toolsEntries";

/** @typedef {import("@pretextbook/web-editor").Asset} Asset */
/** @typedef {import("@pretextbook/web-editor").Division} Division */
/** @typedef {import("@pretextbook/web-editor").Snippet} Snippet */
/** @typedef {import("@pretextbook/web-editor").Exercise} Exercise */
/** @typedef {import("./railsProjectMapping").RailsDivision} RailsDivision */
/** @typedef {import("./railsProjectMapping").RailsAsset} RailsAsset */
/** @typedef {import("./railsProjectMapping").RailsSnippet} RailsSnippet */
/** @typedef {import("./railsProjectMapping").EditorDivision} EditorDivision */

/** @typedef {import("./railsProjectMapping").RailsProjectJson} RailsProjectJson */
/** @typedef {import("./railsProjectMapping").EditorState} EditorState */

// ---------------------------------------------------------------------------
// Architecture
// ---------------------------------------------------------------------------
// React (not the Stimulus controller) now owns the editor's data layer, and
// TanStack Query manages *server state* for us:
//
//   * useQuery   -> the READ.  Loads the project JSON once, exposes
//                   loading/error state, and caches the result.
//   * useMutation -> the WRITE. Wraps the PATCH save, exposing isPending /
//                   error and an awaitable mutateAsync().
//
// What TanStack deliberately does NOT manage is the *live editing buffer* --
// the characters the user is currently typing.  That is client state, and it
// already lives inside the web-editor's own Zustand store.  The host's job is
// only to (a) feed the initial data in, (b) collect changes as they stream out
// via onContentChange, and (c) push the accumulated result back to the server.
//
// So we keep a small mutable "working copy" in a ref, seeded once from the
// query result and updated by the editor callbacks.  The query cache holds the
// last-known *server* snapshot; diffing the working copy against it is our
// dirty check.  Rails remains the source of truth for the data model -- we map
// its `divisions` / `assets` JSON into the shapes the web-editor wants.
//
// Both divisions and assets live directly on Project (Rails has a single
// per-project `Asset` model -- there is no more cross-project asset library,
// and no dedicated REST endpoints for either resource: `divisions_attributes`
// and `assets_attributes` are just nested attributes accepted by the one
// project PATCH). An entry with no `id` in either collection is a pure
// *addition* -- existing rows not mentioned are left untouched -- so we reuse
// that single endpoint for two different rhythms:
//
//   * divisions default to the deferred/autosaved bulk save
//     (editorStateToRailsPayload) -- EXCEPT a brand new division, which is
//     persisted immediately in onDivisionAdd so the web-editor can learn its
//     real server id right away.
//   * snippet/asset *source*, typed into the code editor, is content like a
//     division's: it reaches us through onContentChange, sits in the working
//     copy and goes out with the bulk save.
//   * every other snippet/asset action (create/metadata edit/remove) is
//     persisted immediately, each as its own single-entry PATCH, then
//     invalidates the project query so the `projectAssets`/`projectSnippets`
//     props reconcile to server truth on the next read.
//
// A fresh `projectAssets` array identity is an authoritative reset of the
// editor's pool, so we only ever hand it the query's current data -- with the
// working copy's unsaved sources laid over it -- never a stale-but-new-identity
// array.
//
// ALL OF THE ABOVE IS THE SOLO CASE. When the project has collaborators, the
// buffer moves into a shared Yjs doc the server holds and records every
// keystroke of, and the server writes that doc out into the same rows itself
// (ProjectDocProjection). There is then no bulk save, no dirty check and no
// autosave here: the immediate per-action PATCHes remain as the fast path for
// creates and destroys, but nothing in this module is the thing that makes an
// edit durable. The one request left is `save(true)` asking the server to make
// the rows agree with the doc *now*, because the caller is about to read or
// copy them.
// ---------------------------------------------------------------------------

const AUTOSAVE_MS = 10000;
// The most a `keepalive` save may carry. Browsers allow 64 KiB across every
// keepalive body in flight at once; the margin leaves room for another one.
const KEEPALIVE_MAX_BYTES = 63 * 1024;
// How long leaving the editor waits for the server to record a collaborative
// session's last edits before asking the author whether to leave without them.
const ACK_WAIT_MS = 5000;
// How often the top bar's save status is refreshed from a collaborative
// session's provider.
const COLLAB_STATUS_POLL_MS = 500;

// --- Rails JSON  <->  web-editor shapes ------------------------------------
// The per-record mappers, `railsToEditorState` and the assembly it feeds all
// live in ./railsProjectMapping, shared with ./shared_source.jsx and with the
// Node assembler the server shells out to at build time.

// Slugify arbitrary text into a valid PreTeXt ref (REF_REGEX: a leading letter
// or underscore, then letters/digits/hyphens/underscores).
/**
 * @param {string|undefined} value
 * @returns {string}
 */
function slugifyRef(value) {
  const slug = (value ?? "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return /^[a-z_]/.test(slug) ? slug : `asset-${slug}`.replace(/-+$/, "");
}

// Build the PATCH body Rails expects.  Only the fields permitted by
// project_params are sent.  We omit is_root so updates never toggle the root.
//
// Every division carries the UUID the *editor* minted for it (see
// `onDivisionAdd`), which Rails inserts under if it has never seen it and
// updates otherwise -- Project#tolerate_client_minted_ids makes that entry an
// upsert.  So this one payload both creates and updates, and re-sending a
// division is harmless: the id is stable from the moment the editor created it
// and survives later xml:id (ref) renames.
//
// `deletes` are records the session removed, as `{id, kind}` -- the shared
// doc's tombstones.  Each becomes a `_destroy` marker in the matching
// collection.  Re-sending one is likewise harmless (Rails drops a `_destroy`
// naming a row that is already gone), which is what makes a removal survive the
// acting client's own request failing or its tab closing mid-flight.
//
// Asset/snippet *source* rides along, but only for records whose source
// differs from `baseline` (the last-saved snapshot): those are the only ones
// with anything to say, and naming a record the server no longer has would be
// read as an insert (see Project#tolerate_client_minted_ids) missing its ref.
// Their metadata is not here -- the asset/snippet callbacks write it straight
// through. In a collaborative session their source is shared text in the doc,
// which ProjectDocProjection writes to the rows exactly as it does division
// content.
//
// Neither is the assembled document. The browser used to send it as
// `pretext_source`, which is how an idle collaborator's tab came to overwrite
// source a build had just consumed. Nothing reads that column now: the server
// assembles the document from these rows when a build asks for it
// (SourceAssembler), so what a build gets can no longer be older than what the
// author last typed.
/**
 * @param {EditorState} state
 * @param {{id: string, kind: "division"|"asset"|"snippet"|"exercise"}[]} [deletes] - Records to destroy.
 * @param {EditorState|null} [baseline] - The last-saved state; snippet/asset
 *   sources that differ from it are sent.
 * @returns {{project: Object}}
 */
function editorStateToRailsPayload(state, deletes = [], baseline = null) {
  const project = {
    title: state.title,
    docinfo: state.docinfo,
    use_common_docinfo: state.useCommonDocinfo,
    language: state.language,
    divisions_attributes: [
      ...state.divisions.map(editorDivisionToRails),
      ...deletes
        .filter((d) => d.kind === "division")
        .map(({ id }) => ({ id, _destroy: true })),
    ],
  };
  for (const kind of RECORD_KINDS) {
    const entries = [
      ...changedRecordSources(state, baseline, kind),
      ...deletes
        .filter((d) => d.kind === kind)
        .map(({ id }) => ({ id, _destroy: true })),
    ];
    if (entries.length) project[`${kind}s_attributes`] = entries;
  }
  return withSchemaVersion({ project });
}

// Every PATCH that can carry divisions says which layout of a division it
// speaks. A division's element moved out of its source into fields (collab
// schema version 3), and a tab loaded before that would send whole wrapped
// sources the server would then wrap a second time -- so the server refuses
// division writes that don't name the current version (ProjectsController),
// and this tab is told to reload instead.
/**
 * @param {{project: Object}} body
 * @returns {{project: Object, schema_version: number}}
 */
function withSchemaVersion(body) {
  return { ...body, schema_version: COLLAB_SCHEMA_VERSION };
}

// --- Snippet/asset records in the working copy ------------------------------
// `working` and `serverSnapshot` each hold the project's snippets and assets
// (`projectSnippets`/`projectAssets`), so typed source is unsaved work like a
// division's. Records are matched by `id`, the identity persistence uses.

const RECORD_POOLS = {
  snippet: "projectSnippets",
  exercise: "projectExercises",
  asset: "projectAssets",
  file: "projectFiles",
};
const RECORD_KINDS = Object.keys(RECORD_POOLS);

/**
 * Add `record` to `state`'s pool of `kind`, or merge it into the entry with its id.
 * @param {EditorState|null} state
 * @param {"snippet"|"exercise"|"asset"} kind
 * @param {Snippet|Exercise|Asset} record
 */
function upsertRecord(state, kind, record) {
  if (!state || !record?.id) return;
  const key = RECORD_POOLS[kind];
  const pool = (state[key] ??= []);
  const index = pool.findIndex((r) => r.id === record.id);
  if (index === -1) pool.push({ ...record });
  else pool[index] = { ...pool[index], ...record };
}

/**
 * @param {EditorState|null} state
 * @param {"snippet"|"exercise"|"asset"} kind
 * @param {string} id
 */
function removeRecord(state, kind, id) {
  if (!state) return;
  const key = RECORD_POOLS[kind];
  state[key] = (state[key] ?? []).filter((r) => r.id !== id);
}

/**
 * `{id, source}` for each record of `kind` whose source differs from `baseline`'s.
 * A record the baseline doesn't have was never persisted, so it isn't sent.
 * @param {EditorState} state
 * @param {EditorState|null} baseline
 * @param {"snippet"|"exercise"|"asset"} kind
 * @returns {{id: string, source: string}[]}
 */
function changedRecordSources(state, baseline, kind) {
  const key = RECORD_POOLS[kind];
  const saved = new Map((baseline?.[key] ?? []).map((r) => [r.id, r.source ?? ""]));
  return (state[key] ?? [])
    .filter((r) => saved.has(r.id) && saved.get(r.id) !== (r.source ?? ""))
    .map((r) => ({ id: r.id, source: r.source ?? "" }));
}

/**
 * `pool` with each record's source replaced by the working copy's, where the
 * working copy has the record.
 * @template {Snippet|Exercise|Asset} T
 * @param {T[]} pool
 * @param {T[]|undefined} workingPool
 * @returns {T[]}
 */
function withWorkingSources(pool, workingPool) {
  if (!workingPool?.length) return pool;
  const sources = new Map(workingPool.map((r) => [r.id, r.source]));
  return pool.map((r) => (sources.has(r.id) ? { ...r, source: sources.get(r.id) } : r));
}

/**
 * Whether any snippet/asset source in `state` would be sent by a save against `baseline`.
 * @param {EditorState} state
 * @param {EditorState} baseline
 * @returns {boolean}
 */
function hasUnsavedRecordSources(state, baseline) {
  return RECORD_KINDS.some(
    (kind) => changedRecordSources(state, baseline, kind).length > 0,
  );
}

// The subset of working state that actually persists — used for dirty checks so
// we don't autosave on changes the server doesn't store.
/**
 * @param {EditorState} state
 * @returns {string} A JSON string suitable for equality comparison.
 */
function persistableShape(state) {
  return JSON.stringify({
    title: state.title,
    docinfo: state.docinfo,
    useCommonDocinfo: state.useCommonDocinfo,
    language: state.language,
    divisions: state.divisions.map((d) => ({
      id: d.id,
      xmlId: d.xmlId,
      source: d.source,
      sourceFormat: d.sourceFormat,
      title: d.title,
      type: d.type,
      attrs: d.attrs ?? {},
    })),
    // Tombstones count as unsaved work: a removal whose own PATCH failed is
    // only ever retried because the next dirty check still sees it here.
    deletes: (state.deletes ?? []).map((d) => `${d.kind}:${d.id}`).sort(),
    // Snippet/asset sources are compared separately (hasUnsavedRecordSources),
    // by the same rule the save uses to pick what to send.
  });
}

// --- Collaboration helpers -------------------------------------------------

// Deterministic per-user cursor/avatar color (same palette every session, so
// a collaborator keeps their color across visits).
const COLLAB_COLORS = [
  "#0e639c", "#b45309", "#15803d", "#7c3aed",
  "#be123c", "#0f766e", "#a16207", "#4338ca",
];

/**
 * @param {string|undefined} id
 * @returns {string}
 */
function colorForUser(id) {
  let hash = 0;
  for (const char of String(id ?? "")) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return COLLAB_COLORS[hash % COLLAB_COLORS.length];
}

// The CollabDocState used to seed a brand-new shared doc, from the project
// state we already loaded. Only runs for the one client that wins the seed
// race (see YCableProvider.loadOrSeed).
//
// Assets are seeded too: from here on the doc, not this endpoint, is where
// collaborators learn about each other's assets, so anything the project
// already has must be in it. Only their metadata travels -- the bytes stay in
// ActiveStorage, reachable through the `url` each record carries.
/**
 * @param {EditorState} state
 * @returns {import("@pretextbook/web-editor").CollabDocState}
 */
function editorStateToCollabSeed(state) {
  return {
    title: state.title,
    docinfo: state.docinfo,
    useCommonDocinfo: state.useCommonDocinfo,
    language: state.language,
    divisions: state.divisions.map((d) => ({
      id: d.id,
      xmlId: d.xmlId,
      sourceFormat: d.sourceFormat,
      source: d.source,
      title: d.title,
      type: d.type,
      attrs: d.attrs,
    })),
    assets: (state.projectAssets ?? []).filter((a) => a.id).map(toEditorAsset),
    snippets: (state.projectSnippets ?? []).filter((s) => s.id).map(toEditorSnippet),
    exercises: (state.projectExercises ?? []).filter((e) => e.id).map(toEditorExercise),
    files: (state.projectFiles ?? []).filter((f) => f.id).map(toEditorFile),
  };
}

// --- The editor app --------------------------------------------------------

/**
 * @typedef {Object} EditorConfig
 * @property {string} projectId
 * @property {string} apiBase - The editor-state endpoint URL (`editorStateUrl`).
 * @property {string} [pandocUrl] - POST target that proxies pandoc conversions (projects#pandoc).
 * @property {string} [csrfToken]
 * @property {string} [prefigureWorkerUrl] - Where the PreFigure engine worker bundle
 *   (app/javascript/prefigure_worker.js) is served from. Omitted, PreFigure assets
 *   show their stored picture and render nothing live.
 * @property {Object<string, string>} [prefigureAssetUrls] - The digested URL of each
 *   file of the PreFigure wasm engine, by filename (vendor/prefigure, copied into
 *   app/assets/builds/prefigure by script/copy-static-assets.js).
 * @property {string} [tikzWorkerUrl] - Where the TikZ engine worker bundle
 *   (app/javascript/tikz_worker.js) is served from.
 * @property {string} [tikzEngineUrl] - The directory the TikZ engine is served from
 *   (public/engines, filled by script/fetch-tikz-engine.js). Omitted, or without the
 *   worker, TikZ assets show their stored picture and render nothing live.
 * @property {boolean} [hasStaticOutput] - The project has a target that is not a web
 *   page (PDF, EPUB, ...), so the editor notes interactives with no static picture.
 * @property {string} [previewWorkerUrl] - Where the preview render worker bundle
 *   (app/javascript/preview_worker.js) is served from; previews render off the
 *   main thread when set.
 * @property {string} [assetRenderUrl] - Where a generated asset no browser renders
 *   (Asymptote, Sage) is rendered on the full build server (AssetRendersController).
 *   Omitted -- no build server configured -- those assets show their stored picture
 *   and offer no render.
 */

/**
 * @param {{ config: EditorConfig }} props
 * @returns {JSX.Element}
 */
function EditorApp({ config }) {
  const {
    projectId,
    apiBase,
    pandocUrl,
    csrfToken,
    rootPath,
    userEmail,
    hasProfilePage,
    profilePath,
    settingsPath,
    subscriptionsPath,
    signOutPath,
    previewWorkerUrl,
    hasStaticOutput,
    prefigureWorkerUrl,
    prefigureAssetUrls,
    tikzWorkerUrl,
    tikzEngineUrl,
    assetRenderUrl,
  } = config;

  // Rails routes the React side needs.  Kept here (rather than in many data
  // attributes) since they're derivable from the project id.
  const projectUrl = `/projects/${projectId}`;
  // Absolute variant for contexts like the feedback email, which is read
  // outside the app and needs a link that resolves without an origin.
  const feedbackProjectUrl = `${window.location.origin}${projectUrl}`;
  const previewUrl = `/projects/${projectId}/preview`;
  const copyUrl = `/projects/${projectId}/copy_conversion`;
  // Asks the server to write the collaborative doc out into the project's rows
  // and wait for it. Only collab mode uses it, and only on an explicit save --
  // see `save`.
  const flushDocUrl = `/projects/${projectId}/doc/flush`;
  // Feedback is a collection route, not a member one: the action doesn't load a
  // project, it just mails what the form sends (the project is identified by the
  // `project_url` in the body).
  const feedbackUrl = "/projects/feedback";
  // Fetches the bytes of a remote image server-side (CORS workaround only --
  // does not persist anything; see onAssetFetchUrl below).
  const assetFetchUrl = "/asset_fetches";
  // Division/asset creation, edits, and removal all persist through `apiBase`
  // itself now -- Rails accepts `divisions_attributes`/`assets_attributes` as
  // nested attributes on the one project PATCH; there are no dedicated
  // `/divisions` or `/project_assets` REST endpoints anymore.

  // Lets the asset callbacks invalidate cached server state after a mutation.
  const queryClient = useQueryClient();

  // ----- READ: load the project JSON via TanStack Query --------------------
  // queryKey uniquely identifies this cache entry; queryFn does the fetch and
  // returns the already-transformed editor state.
  const projectQuery = useQuery({
    queryKey: ["project", projectId],
    queryFn: async () => {
      const res = await fetch(apiBase, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`Failed to load editor state: ${res.status}`);
      return railsToEditorState(await res.json());
    },
  });

  // ----- The live working copy + last-saved server snapshot ----------------
  // `working` is the buffer we mutate as edits stream in.  `serverSnapshot` is
  // what we last successfully saved (or first loaded); diffing the two is the
  // dirty check.  Both are refs because edits should not trigger React re-renders
  // here — the web-editor re-renders itself from its own store.
  const working = useRef(null);
  const serverSnapshot = useRef(null);
  // The initial data handed to <Editors>.  Captured exactly once so the props
  // stay stable for the whole session; pushing fresh `divisions` mid-edit would
  // fight the user's cursor.  Subsequent edits flow out via onContentChange.
  const initial = useRef(null);
  // Server-truth project assets, mirrored from the live query into a ref so the
  // document save can resolve each <plus:* ref="..."/> placeholder without
  // re-rendering.  The web-editor owns the live asset pool, so unlike divisions
  // we keep no asset working copy here -- this is just the latest server snapshot,
  // refreshed whenever an asset mutation invalidates the project query.
  const serverAssets = useRef([]);
  // Same as `serverAssets`, for snippets.
  const serverSnippets = useRef([]);
  // And for exercises.
  const serverExercises = useRef([]);
  // And for the files interactives load.
  const serverFiles = useRef([]);
  // The project's spell-check dictionary, mirrored the same way: the checker
  // reads it whenever it registers (on mount, and again on a format switch), so
  // going through a ref is what lets a later registration see words a
  // collaborator added and a refetch has since brought in.
  const dictionaryWords = useRef([]);

  if (projectQuery.data && !initial.current) {
    initial.current = projectQuery.data;
    working.current = structuredClone(projectQuery.data);
    serverSnapshot.current = structuredClone(projectQuery.data);
    configureSpellCheck({
      // Words the author teaches the checker belong to the book, so they persist
      // on the project and every collaborator sees them. The `add` is
      // fire-and-forget by design: the editor has already accepted the word
      // locally, and a failed write costs persistence only.
      //
      // Configured here rather than in an effect because <Editors> is not
      // rendered until this branch has run, so the settings are always in place
      // before Monaco mounts and the checker reads them.
      userWordStore: {
        load: () => dictionaryWords.current,
        add: (word) =>
          fetch(`/projects/${projectId}/dictionary_words`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-CSRF-Token": csrfToken,
            },
            body: JSON.stringify({ word }),
          }),
      },
    });
  }
  if (projectQuery.data) {
    serverAssets.current = projectQuery.data.projectAssets;
    serverSnippets.current = projectQuery.data.projectSnippets;
    serverExercises.current = projectQuery.data.projectExercises;
    serverFiles.current = projectQuery.data.projectFiles;
    dictionaryWords.current = projectQuery.data.dictionaryWords;
  }

  // ----- Real-time collaboration ------------------------------------------
  // When the project has collaborators, the buffer sync moves to a shared Yjs
  // doc carried over ActionCable (YCableProvider) — and so does persistence.
  // The server holds that doc and writes it out to the project's rows itself
  // (ProjectDocProjection), so this module stops being the persistence layer
  // for a collaborative session: there is nothing here to save that the server
  // does not already have, durably, from the moment each keystroke reached it.
  //
  // What that removed: the doc-derived save payload, the dirty-check baseline
  // it was compared against, and the leader election that decided which of N
  // tabs got to write. The last of those is what made an idle collaborator's
  // window able to overwrite source a build had just consumed.
  //
  // Solo projects are untouched — providerRef stays null, and every path below
  // takes the same branch it always did.
  const providerRef = useRef(null);
  const [collabStatus, setCollabStatus] = useState("off"); // off|connecting|ready|error
  // Whether live relay is currently flowing. Separate from collabStatus: the
  // session is joined and fully usable, it just isn't hearing peers in real time
  // (see YCableProvider.startWatchdog), so this warns rather than blocks.
  const [relayStalled, setRelayStalled] = useState(false);
  // The server holds a newer layout of the shared document -- or, solo, of a
  // division record -- than this tab's editor writes (a deploy changed it), so
  // it refuses this tab's writes. Nothing typed here can be saved until the
  // page is reloaded.
  const [collabOutdated, setCollabOutdated] = useState(false);
  // Records the shared document holds that the saved project does not (the
  // server could not write them: see collab/projectionIssues.js). The editor
  // shows the author their edits regardless, so this is the only way they
  // learn a build or copy will leave one out. Loaded with the project, and
  // refreshed by every flush. A dismissal lasts until the list changes.
  const [projectionIssues, setProjectionIssues] = useState([]);
  const [dismissedIssues, setDismissedIssues] = useState(null);
  const noteProjectionIssues = useCallback((issues) => {
    setProjectionIssues((current) =>
      sameProjectionIssues(current, issues) ? current : issues,
    );
  }, []);
  useEffect(() => {
    if (projectQuery.data) noteProjectionIssues(projectQuery.data.projectionIssues ?? []);
  }, [projectQuery.data, noteProjectionIssues]);

  // What the editor's write boundary refused or repaired (the web-editor's
  // CollabInvariantViolation). Every one is reported, because each names the
  // code path that produced a record the rows would have refused -- the thing
  // the November 2026 incidents never had. A repair that moved one of the
  // author's records is also shown to them, since the Contents panel has just
  // changed under them; a refused write changed nothing they can see.
  const [invariantNotices, setInvariantNotices] = useState([]);
  const onInvariantViolation = useCallback(
    (violation) => {
      console.warn("Collaborative write boundary:", violation);
      reportCollabIncident({
        kind: incidentKindFor(violation),
        projectId,
        csrfToken,
        detail: incidentDetailFor(violation),
      });
      const notice = describeInvariantViolation(violation);
      if (notice) setInvariantNotices((current) => [...current, notice]);
    },
    [projectId, csrfToken],
  );

  useEffect(() => {
    const data = projectQuery.data;
    if (!data?.collaborative || providerRef.current) return;
    const provider = new YCableProvider({
      projectId,
      csrfToken,
      user: {
        name: data.editorUser?.name || "Anonymous",
        color: colorForUser(data.editorUser?.id),
      },
      onRelayStatusChange: (status) => setRelayStalled(status === "stalled"),
      onOutdated: () => setCollabOutdated(true),
    });
    providerRef.current = provider;
    setCollabStatus("connecting");
    provider
      .connect(() => editorStateToCollabSeed(data))
      .then(() => setCollabStatus("ready"))
      .catch((error) => {
        // Expected after a deploy, not an incident: the page just needs
        // reloading, and the notice says so.
        if (error instanceof CollabOutdatedError) {
          setCollabOutdated(true);
          return;
        }
        console.error("Failed to join collaborative session:", error);
        setCollabStatus("error");
        // The user sees a "please reload" screen and will usually just reload,
        // so without this the only record of a session nobody could join is a
        // message in a console nobody is reading.
        reportCollabIncident({
          kind: "join_failed",
          projectId,
          csrfToken,
          detail: error?.message ?? String(error),
        });
      });
  }, [projectQuery.data, projectId, csrfToken]);

  useEffect(() => () => providerRef.current?.destroy(), []);

  // ----- WRITE: save via TanStack mutation ---------------------------------
  const saveMutation = useMutation({
    mutationFn: async ({ state, deletes, baseline, keepalive = false }) => {
      const body = JSON.stringify(editorStateToRailsPayload(state, deletes, baseline));
      const res = await fetch(apiBase, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body,
        // `keepalive` lets the request outlive the page, for a save started as
        // the author leaves. Browsers refuse a keepalive body over 64 KiB
        // outright, so a bigger project goes as an ordinary request, which a
        // departing page may cancel -- the unsaved-changes prompt covers that.
        keepalive: keepalive && new Blob([body]).size <= KEEPALIVE_MAX_BYTES,
      });
      if (res.status === 409) setCollabOutdated(true);
      if (!res.ok) throw new Error(`Save failed: ${res.status}`);
      return state;
    },
  });

  // Whether this client is holding edits the server does not have. In a
  // collaborative session it never is: every keystroke went into the shared doc
  // and the server recorded it before acking. "Unsaved" is a property of a
  // working copy, and in that mode there isn't one to be behind.
  const isDirty = useCallback(() => {
    if (providerRef.current) return false;
    if (!working.current || !serverSnapshot.current) return false;
    return (
      persistableShape(working.current) !== persistableShape(serverSnapshot.current) ||
      hasUnsavedRecordSources(working.current, serverSnapshot.current)
    );
  }, []);

  // What the top bar shows beside the title (see the web-editor's SaveStatus).
  // A solo session reports it from `save` below and marks edits with
  // `noteEdit`; a collaborative one derives it from the provider (see the
  // effect after the autosave). An error stays up through later edits, until a
  // save succeeds, since those edits are no safer than the ones that failed.
  const [saveStatus, setSaveStatus] = useState("saved");
  const noteEdit = useCallback(() => {
    if (providerRef.current) return;
    setSaveStatus((status) => (status === "error" ? status : "unsaved"));
  }, []);

  // The solo save currently on the wire, if any, so a save started as the page
  // is hidden or closed does not send the same payload a second time.
  const inFlightSave = useRef(null);

  // The mounted <Editors>. Typing reaches `onContentChange` on a 500ms
  // debounce, so anything that reads the working copy to save it, or to decide
  // there is nothing to save, first has the editor hand over what it holds.
  const editorsRef = useRef(null);
  const flushPendingEdits = useCallback(() => editorsRef.current?.flushPendingEdits(), []);

  // Save the current document.  `hard` saves even when not dirty (used by
  // the Save button and before copy-conversion).  Snapshots the buffer up
  // front so edits made *during* the in-flight save aren't mistakenly marked
  // saved.  `keepalive` is for a save started as the author leaves (see the
  // mutation).
  //
  // In collab mode there is nothing here to persist: the shared doc is already
  // on the server, durably, and the server writes it out to the project's rows
  // itself. What an explicit save means there is "make those rows agree with
  // the doc before I look at them" -- which is the flush endpoint, and which
  // matters because the two callers of `save(true)` are about to read the rows
  // (navigate to the project page) or copy them (copy_conversion). It waits for
  // the server to record this client's last keystrokes first, or the flush
  // would write out a doc without them. A soft save asks for nothing:
  // ProjectDocProjectionJob is already doing it on a timer.
  const save = useCallback(
    async (hard = false, { keepalive = false } = {}) => {
      flushPendingEdits();
      const provider = providerRef.current;
      if (provider) {
        if (!hard) return true;
        try {
          if (!(await provider.whenAcknowledged(ACK_WAIT_MS))) {
            throw new Error("Timed out waiting for the server to record edits");
          }
          const res = await fetch(flushDocUrl, {
            method: "POST",
            headers: { Accept: "application/json", "X-CSRF-Token": csrfToken },
          });
          if (res.status === 422) {
            // The server could not write the document out at all. The edits
            // are safe -- they are in the shared document -- but whatever the
            // caller is about to read or copy is older than what this tab
            // shows, and that is the author's call to make.
            const { error } = await res.json().catch(() => ({}));
            console.error("Flush refused:", error);
            return window.confirm(
              "Your latest edits are safe, but haven't reached the project page yet. " +
                "Builds and copies will use the older version. Continue anyway?",
            );
          }
          if (!res.ok) throw new Error(`Flush failed: ${res.status}`);
          const { projection_issues: issues } = await res.json().catch(() => ({}));
          if (Array.isArray(issues)) noteProjectionIssues(issues);
          return true;
        } catch (error) {
          console.error("Error saving:", error);
          alert("We couldn't save your latest changes. Check your connection and try again.");
          return false;
        }
      }

      if (!working.current) return false;
      if (!hard && !isDirty()) {
        setSaveStatus("saved");
        return true;
      }
      const snapshot = structuredClone(working.current);
      const request = saveMutation.mutateAsync({
        state: snapshot,
        deletes: [],
        baseline: serverSnapshot.current,
        keepalive,
      });
      inFlightSave.current = request;
      setSaveStatus("saving");
      try {
        await request;
        serverSnapshot.current = snapshot;
        setSaveStatus(isDirty() ? "unsaved" : "saved");
        return true;
      } catch (error) {
        console.error("Error saving:", error);
        setSaveStatus("error");
        if (hard) alert("We couldn't save your latest changes. Check your connection and try again.");
        return false;
      } finally {
        if (inFlightSave.current === request) inFlightSave.current = null;
      }
    },
    [isDirty, saveMutation, flushDocUrl, csrfToken, flushPendingEdits, noteProjectionIssues],
  );

  // ----- Autosave: fire `save` every AUTOSAVE_MS, only when dirty ----------
  // Effectively solo-only: a soft save returns immediately in a collaborative
  // session, because the server already has every keystroke and is writing the
  // rows itself. The timer is left running rather than gated on the mode so
  // there is one path through `save` and one place that decides what a soft
  // save means.
  //
  // We hold `save` in a ref so the interval (set up once) always calls the
  // latest closure without resetting the timer.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const id = setInterval(() => {
      if (!saveMutation.isPending) saveRef.current(false);
    }, AUTOSAVE_MS);
    return () => clearInterval(id);
  }, [saveMutation.isPending]);

  // ----- Save status in a collaborative session -----------------------------
  // Nothing here saves -- every keystroke goes to the server over the socket --
  // so the status is read off the provider: an edit it holds unacknowledged is
  // still only in this tab, and a dropped socket holds every edit until it
  // reconnects. yrby-client emits no event for an ack, so this polls; both
  // reads are plain getters.
  useEffect(() => {
    if (collabStatus !== "ready") return;
    const provider = providerRef.current;
    const update = () =>
      setSaveStatus(
        !provider.isConnected ? "offline" : provider.hasPending ? "saving" : "saved",
      );
    update();
    const id = setInterval(update, COLLAB_STATUS_POLL_MS);
    return () => clearInterval(id);
  }, [collabStatus]);

  // ----- Editor callbacks: update the working copy in place ----------------
  const onContentChange = useCallback((change) => {
    const w = working.current;
    if (!w) return;
    // A snippet's or asset's source, typed into the code editor, or an
    // exercise's body, written by the exercise designer.
    if (change.kind in RECORD_POOLS) {
      const record = (w[RECORD_POOLS[change.kind]] ?? []).find((r) =>
        change.id ? r.id === change.id : r.ref === change.ref,
      );
      if (record && (record.source ?? "") !== change.source) {
        record.source = change.source;
        noteEdit();
      }
      return;
    }
    // The editor also reports content it already had (a division opening, a
    // re-derivation), which must not read as an unsaved edit.
    let edited = false;
    const division = w.divisions.find((d) => d.xmlId === change.xmlId);
    if (division) {
      if (change.source !== undefined && change.source !== division.source) {
        division.source = change.source;
        edited = true;
      }
      if (change.sourceFormat !== undefined && change.sourceFormat !== division.sourceFormat) {
        division.sourceFormat = change.sourceFormat;
        edited = true;
      }
    }
    // Document-wide docinfo edits arrive against the root division.
    if (change.docinfo !== undefined && change.docinfo !== w.docinfo) {
      w.docinfo = change.docinfo;
      edited = true;
    }
    if (edited) noteEdit();
  }, [noteEdit]);

  // Converters for the code editor's Tools → Import…. Shared with the
  // new-project dialog so both read the same formats.
  const importEngines = useMemo(
    () => buildImportEngines({ pandocUrl, csrfToken }),
    [pandocUrl, csrfToken],
  );

  // ----- Shared PATCH helpers ------------------------------------------------
  // Every division/asset mutation below goes through the same `apiBase`
  // endpoint used for load + bulk save. Rails' `accepts_nested_attributes_for`
  // treats a `divisions_attributes`/`assets_attributes` entry with no `id` as a
  // pure addition, so a single-item array here can't disturb the rest of that
  // collection, and any top-level field left out of `project` (title, docinfo,
  // ...) is left alone server-side -- these are safe to fire independently of
  // the deferred bulk save.

  const handlePatchResponse = useCallback(async (res, fallbackMessage) => {
    if (res.status === 409) setCollabOutdated(true);
    if (!res.ok) {
      let message = fallbackMessage;
      try {
        const err = await res.json();
        message = err.error || Object.values(err).flat().join(", ") || message;
      } catch {
        /* non-JSON error body */
      }
      throw new Error(message);
    }
    return res.json();
  }, []);

  // PATCH the project with a JSON-encoded partial payload and return the full,
  // updated Rails project JSON (`{ ...project, divisions: [...], assets: [...] }`).
  const patchProjectJson = useCallback(
    async (project) => {
      const res = await fetch(apiBase, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify(withSchemaVersion({ project })),
      });
      return handlePatchResponse(res, `Request failed: ${res.status}`);
    },
    [apiBase, csrfToken, handlePatchResponse],
  );

  // Same, but multipart -- the only way to hand Rails a real file upload for a
  // new file-backed asset (`assets_attributes[][file]` needs an actual
  // uploaded file, not a JSON string). `fields` becomes a single new entry at
  // `assets_attributes[0]` -- or of `files_attributes`, for a file an
  // interactive loads.
  const patchProjectUpload = useCallback(
    async (collection, fields) => {
      const form = new FormData();
      Object.entries(fields).forEach(([key, value]) => {
        if (value !== undefined) form.append(`project[${collection}][0][${key}]`, value);
      });
      const res = await fetch(apiBase, {
        method: "PATCH",
        headers: { Accept: "application/json", "X-CSRF-Token": csrfToken },
        body: form,
      });
      return handlePatchResponse(res, `Upload failed: ${res.status}`);
    },
    [apiBase, csrfToken, handlePatchResponse],
  );
  const patchProjectAssetUpload = useCallback(
    (fields) => patchProjectUpload("assets_attributes", fields),
    [patchProjectUpload],
  );

  // ----- Structural division changes: keep the working pool in sync --------
  // These fire for create/remove/rename of whole division records (vs.
  // onContentChange, which only edits an existing one).  All three are keyed by
  // the division's xmlId; the Rails UUID PK is the host's stable identity.
  //
  // onDivisionAdd fires for every new division -- manually added via the TOC,
  // converted from latex/markdown, or auto-created from a typed
  // <plus:TYPE ref="..."/> placeholder -- and the web-editor has already added
  // it to its own pool, and to the shared doc, before calling us.
  //
  // The division arrives carrying the UUID the *editor* minted for it, and we
  // insert under that id rather than let Rails assign one. That inversion is
  // the point: the record exists for collaborators the instant it is created
  // rather than only after this round trip, so the parent's
  // <plus:* ref="..."/> placeholder is never briefly pointing at nothing.
  // Rails takes the unfamiliar id as an insert (see
  // Project#tolerate_client_minted_ids), which also makes re-sending it later
  // -- as the bulk save does -- an update rather than a duplicate.
  //
  // We still persist immediately rather than waiting for the next bulk save, so
  // a division survives the tab closing right after it is created. But nothing
  // depends on this call succeeding any more: the division is already in the
  // doc and in `working`, the next save re-sends it, and the editor ignores our
  // return value. So a failure is logged, not thrown.
  const onDivisionAdd = useCallback(
    async (division) => {
      const w = working.current;
      if (!w) return;
      if (w.divisions.some((d) => d.xmlId === division.xmlId)) return;
      const record = {
        id: division.id,
        xmlId: division.xmlId,
        source: division.source ?? "",
        sourceFormat: division.sourceFormat ?? "pretext",
        title: division.title ?? "",
        type: division.type,
        attrs: division.attrs ?? {},
      };
      w.divisions.push(record);
      noteEdit();
      try {
        await patchProjectJson({ divisions_attributes: [ editorDivisionToRails(record) ] });
        // Now persisted, so mirror it into the server snapshot too: otherwise
        // it looks unsaved, and removing it before the next bulk save would
        // skip the _destroy (see onDivisionRemove) and orphan the row on the
        // server. A distinct object per pool keeps the working copy and
        // snapshot from aliasing.
        serverSnapshot.current?.divisions.push({ ...record });
      } catch (error) {
        // Deliberately left out of serverSnapshot: the division stays dirty, so
        // the next bulk save carries it -- and in a collaborative session that
        // save may run on any client, since the doc holds the division too.
        console.error("Error creating division:", error);
      }
    },
    [patchProjectJson, noteEdit],
  );

  // Division removal persists immediately (like every asset mutation), rather
  // than being left to whatever writes the rows next: in collab mode that is
  // the server's own projection, and a projection derives the rows from the
  // document rather than from this client. What carries the removal there is
  // the shared doc's tombstone, which every projection replays as a _destroy
  // until it sticks — so this immediate request is the fast path, not the only
  // one.
  //
  // The destroy is sent unconditionally now. Rails drops a _destroy naming a row
  // it doesn't have (Project#tolerate_client_minted_ids), so a division the
  // editor created and removed before its create landed costs one harmless
  // request rather than needing to be recognized here.
  const onDivisionRemove = useCallback(
    (xmlId) => {
      const w = working.current;
      if (!w) return;
      const index = w.divisions.findIndex((d) => d.xmlId === xmlId);
      if (index === -1) return;
      const [removed] = w.divisions.splice(index, 1);
      if (serverSnapshot.current) {
        serverSnapshot.current.divisions = serverSnapshot.current.divisions.filter(
          (d) => d.id !== removed.id,
        );
      }
      patchProjectJson({ divisions_attributes: [ { id: removed.id, _destroy: true } ] })
        .catch((error) => {
          console.error("Error removing division:", error);
          // In a collaborative session the doc's tombstone outlives this
          // request, and the next projection -- scheduled, or on the next save
          // or build -- re-sends the destroy. Only a solo editor is left with
          // nothing to fall back on and needs telling.
          if (!providerRef.current) {
            alert("We couldn't remove this division. Please try again.");
          }
        });
    },
    [patchProjectJson],
  );

  const onDivisionUpdate = useCallback((xmlId, changes) => {
    const w = working.current;
    if (!w) return;
    const division = w.divisions.find((d) => d.xmlId === xmlId);
    if (!division) return;
    // A division's element is built from these fields, so each is part of
    // the record the next save sends.
    if (changes.sourceFormat !== undefined) division.sourceFormat = changes.sourceFormat;
    if (changes.title !== undefined) division.title = changes.title;
    if (changes.type !== undefined) division.type = changes.type;
    if (changes.attrs !== undefined) division.attrs = changes.attrs;
    // An xml:id rename: update the ref, and if this is the root division keep
    // rootDivisionId (used to assemble/preview the doc) pointing at it.
    if (changes.xmlId !== undefined) {
      const newXmlId = changes.xmlId ?? "";
      if (w.rootDivisionId === division.xmlId) w.rootDivisionId = newXmlId;
      division.xmlId = newXmlId;
    }
    noteEdit();
  }, [noteEdit]);

  // ----- Assets ------------------------------------------------------------
  // The web-editor owns the live project-asset pool (seeded from the
  // `projectAssets` prop, mutated optimistically on its own), so these callbacks
  // are pure persistence: each writes through to Rails immediately -- as its
  // own single-entry `assets_attributes` PATCH to the project endpoint, there
  // being no dedicated asset REST resource anymore -- and then invalidates the
  // project query, so the prop reconciles to server truth on the next fetch.
  // An asset's `id` is now the one stable identity Rails and the client both
  // use; there's no separate join-row PK, and (since Asset now belongs
  // directly to a project, with no cross-project join) no asset library to
  // pick an existing upload from -- every project's assets are its own.

  // A record the server has just created is persisted as it stands: it joins
  // both the working copy and the snapshot, so it starts out saved.
  const recordCreated = useCallback((kind, record) => {
    upsertRecord(working.current, kind, record);
    upsertRecord(serverSnapshot.current, kind, record);
  }, []);

  // A metadata write carries the record's every field, its source included,
  // so the working copy takes it at once and the snapshot once it lands.
  // Typing that arrives while the write is in flight lands in the working
  // copy afterwards, and stays unsaved.
  const writeRecord = useCallback(async (kind, record, write) => {
    upsertRecord(working.current, kind, record);
    await write();
    upsertRecord(serverSnapshot.current, kind, record);
  }, []);

  // The working copy's entry for a record, to patch fields onto in place
  // (`upsertRecord` would do too, but this makes "which fields" explicit).
  const workingRecord = useCallback(
    (kind, id) => (working.current?.[RECORD_POOLS[kind]] ?? []).find((r) => r.id === id),
    [],
  );

  // A removed record leaves both, or a later save would name an id the server
  // has dropped -- which it would read as an insert.
  const recordRemoved = useCallback((kind, id) => {
    removeRecord(working.current, kind, id);
    removeRecord(serverSnapshot.current, kind, id);
  }, []);

  // Invalidate the project query (whose `assets` drive the `projectAssets`
  // prop) after a mutation settles.
  const invalidateAssetQueries = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["project", projectId] });
  }, [queryClient, projectId]);

  // Pick a project-unique ref from a desired slug.  A ref must be unique among
  // the project's divisions, assets, snippets AND exercises (one unique index
  // across all of a project's contents), so we dedupe against every live pool, suffixing `-2`, `-3`,
  // ... on collision.  Read from refs at call time, so no deps.
  const uniqueRef = useCallback((desired) => {
    const base = slugifyRef(desired) || "asset";
    const taken = new Set([
      ...(working.current?.divisions ?? []).map((d) => d.xmlId),
      ...(serverAssets.current ?? []).map((p) => p.ref),
      ...(serverSnippets.current ?? []).map((p) => p.ref),
      ...(serverExercises.current ?? []).map((p) => p.ref),
      ...(serverFiles.current ?? []).map((p) => p.ref),
    ]);
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(`${base}-${n}`)) n += 1;
    return `${base}-${n}`;
  }, []);

  // The tag is inserted into the active division by the editor itself; the text
  // reaches us through onContentChange, so there's nothing to record here.
  const onAssetInsert = useCallback(() => {}, []);

  const onAssetUpload = useCallback(
    async (file, title, chosenRef) => {
      title = title || "New image";
      // A Duplicate or a Replace names no ref; the form always does.
      const ref = chosenRef ?? uniqueRef(slugifyRef(title.replace(/\.[^.]+$/, "")));
      const json = await patchProjectAssetUpload({ ref, kind: "file_asset", title, file });
      const created = toEditorAsset(
        railsAssetToEditor((json.assets ?? []).find((a) => a.ref === ref)),
      );
      recordCreated("asset", created);
      invalidateAssetQueries();
      // contentType comes off the File itself -- a UI hint the server doesn't echo.
      return { ...created, contentType: file.type || undefined };
    },
    [uniqueRef, patchProjectAssetUpload, invalidateAssetQueries, recordCreated],
  );

  // Creates a file-less "authored" asset -- unlike onAssetUpload there's no
  // file to multipart-upload, so this goes through patchProjectJson (like
  // onDivisionAdd) instead of patchProjectAssetUpload. `title` and the ref come
  // from the editor's "New asset" form. `source` starts
  // empty and is filled in afterward through onAssetUpdate, the same as any
  // other edit.
  const onCreateAuthored = useCallback(
    async (title, chosenRef) => {
      const ref = chosenRef ?? uniqueRef(slugifyRef(title));
      const json = await patchProjectJson({
        assets_attributes: [ { ref, kind: "authored_asset", title, source: "" } ],
      });
      const created = toEditorAsset(
        railsAssetToEditor((json.assets ?? []).find((a) => a.ref === ref)),
      );
      recordCreated("asset", created);
      invalidateAssetQueries();
      return created;
    },
    [uniqueRef, patchProjectJson, invalidateAssetQueries, recordCreated],
  );

  // A generated asset (a PreFigure diagram, a TikZ picture, an Asymptote figure, a Sage plot): an authored asset
  // whose source format is the generator's, created with the generator's starter source so a
  // peer or a reload opens the same diagram and there is something for the first
  // render's digest to be current against.
  const onCreateGenerated = useCallback(
    async (format, title, chosenRef) => {
      const ref = chosenRef ?? uniqueRef(slugifyRef(title));
      const json = await patchProjectJson({
        assets_attributes: [ {
          ref, kind: "authored_asset", source_format: format, title,
          source: generators[format]?.starterSource ?? "",
        } ],
      });
      const created = toEditorAsset(
        railsAssetToEditor((json.assets ?? []).find((a) => a.ref === ref)),
      );
      recordCreated("asset", created);
      invalidateAssetQueries();
      return created;
    },
    [uniqueRef, patchProjectJson, invalidateAssetQueries, recordCreated],
  );

  // The editor rendered a generated asset in the browser: store the picture as
  // the asset's file, together with the digest of the source it was rendered
  // from -- the same multipart entry an upload uses, keyed by `id`. Not folded
  // into the bulk save: in a collaborative session there is no bulk save, and
  // the picture has to reach the host either way. The response's record (its
  // new `url`) goes back to the editor, which takes only the stored picture's
  // fields from it; the working copy likewise keeps its own source, which may be
  // newer than the row's. A failed upload rejects, and the editor says so.
  const onAssetOutput = useCallback(
    async (asset, output) => {
      if (!asset.id) return;
      const file = new File([output.svg], `${asset.ref}.svg`, { type: "image/svg+xml" });
      const json = await patchProjectAssetUpload({ id: asset.id, preview_input_digest: output.previewInputDigest, file });
      const saved = (json.assets ?? []).find((a) => String(a.id) === String(asset.id));
      if (!saved) return undefined;
      const record = toEditorAsset(railsAssetToEditor(saved));
      const working = workingRecord("asset", asset.id);
      if (working) Object.assign(working, { url: record.url, thumbnailUrl: record.thumbnailUrl,
        previewInputDigest: record.previewInputDigest,
        extension: record.extension, contentType: record.contentType, fileRef: record.fileRef });
      return record;
    },
    [patchProjectAssetUpload, workingRecord],
  );

  // An asset's `url` is `content_file`, which redirects to storage and shows the
  // file inline; this is the same route asking for it as an attachment.
  const assetDownloadUrl = useCallback((asset) => asset.url && `${asset.url}?download=1`, []);

  // Fetches the image bytes server-side and hands back a File -- it does not
  // create a persisted asset. The editor commits the file (possibly after
  // letting the user edit it) through onAssetUpload, the same path used for
  // local file picks.
  const onAssetFetchUrl = useCallback(
    async (url) => {
      // Same-origin/relative URLs -- e.g. our own asset thumbnails, which the
      // Duplicate flow re-fetches -- must NOT go through the server-side proxy:
      // they have no scheme (SsrfFilter::InvalidUriScheme) and, once resolved,
      // point back at this app, which the SSRF filter also rejects (a private
      // IP in development). Fetch them directly in the browser instead; the
      // session cookie authorizes the owner-only redirect. The proxy exists
      // only to fetch arbitrary cross-origin URLs without hitting CORS.
      const absolute = new URL(url, window.location.origin);
      const sameOrigin = absolute.origin === window.location.origin;

      let blob;
      if (sameOrigin) {
        const res = await fetch(absolute, { credentials: "same-origin" });
        if (!res.ok) {
          console.error(`Fetching image ${absolute} failed: ${res.status}`);
          throw new Error("We couldn't download that image.");
        }
        blob = await res.blob();
      } else {
        const res = await fetch(assetFetchUrl, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
          },
          body: JSON.stringify({ url }),
        });
        if (!res.ok) {
          console.error(`Fetching image ${url} failed: ${res.status}`);
          let message = "We couldn't download that image.";
          try {
            const err = await res.json();
            message = err.error || message;
          } catch {
            /* non-JSON error body */
          }
          throw new Error(message);
        }
        blob = await res.blob();
      }
      const filename = url.split("/").pop()?.split("?")[0] || "image";
      return new File([ blob ], filename, { type: blob.type });
    },
    [assetFetchUrl, csrfToken],
  );

  // Persists an edit to an existing asset made in the web-editor -- its
  // `ref`, `title` and `short_description` (an image's plain-text alt
  // description, auto-rendered as <shortdescription>) from its settings.
  // Also the commit step of Duplicate and Replace, which upload a file first
  // and then give the resulting asset its real ref/title/source/
  // short_description. (Source typed into the code editor is not sent from
  // here: it arrives through onContentChange and goes with the bulk save.)
  //
  // All fields go every time, keyed by `id` (the UUID, stable across
  // renames -- never `ref`, which is the thing being changed).  `ref`
  // especially: it is the name `<plus:* ref="..."/>` placeholders resolve
  // against, the `<image source="ref.ext">` the assembled pretext_source
  // carries, and the segment `/projects/:id/external/:ref` serves the file
  // from.  Leaving it here -- as this callback used to, sending only `source`
  // -- meant a rename showed correctly in the editor while every build and
  // published page still looked the asset up under its old name.
  //
  // `source`/`short_description` fall back to "" (rather than being left
  // `undefined`, which JSON.stringify would drop) so clearing either field in
  // the editor persists the blank value instead of leaving the column
  // untouched.
  const onAssetUpdate = useCallback(
    async (asset) => {
      await writeRecord("asset", toEditorAsset(asset), () =>
        patchProjectJson({
          assets_attributes: [ {
            id: asset.id,
            ref: asset.ref,
            title: asset.title,
            source: asset.source ?? "",
            short_description: asset.shortDescription ?? "",
          } ],
        }),
      );
      invalidateAssetQueries();
    },
    [patchProjectJson, invalidateAssetQueries, writeRecord],
  );

  // Drop this asset from the project entirely (Asset belongs to exactly one
  // project now, so there's no separate "remove membership vs. delete" -- this
  // destroys the row). The editor has already removed it from its pool; this is
  // fire-and-forget persistence, then a reconcile via invalidate.
  //
  // In a collaborative session the editor has also written a tombstone into the
  // shared doc, so this request failing is recoverable: the next projection
  // re-sends the _destroy, and peers have already dropped the asset from their
  // pools regardless.
  //
  // The promise is returned so Replace can await it: the replacement takes over
  // this asset's ref, and Asset validates ref uniqueness within a project, so
  // that rename only succeeds once this row is gone.  It still resolves rather
  // than rejects on failure (the alert below is the report) -- a Replace whose
  // removal failed then fails again, visibly, on the rename.
  const onAssetRemove = useCallback(
    (asset) => {
      recordRemoved("asset", asset.id);
      return patchProjectJson({ assets_attributes: [{ id: asset.id, _destroy: true }] })
        .then(() => invalidateAssetQueries())
        .catch((error) => {
          console.error("Error removing asset:", error);
          if (!providerRef.current) {
            alert("We couldn't remove this image. Please try again.");
          }
        });
    },
    [patchProjectJson, invalidateAssetQueries, recordRemoved],
  );

  // The Asset Manager calls this when it opens; the editor overwrites its pool
  // with the result, so it must return *server-fresh* data -- re-fetch the
  // project query so assets associated earlier this session are included.
  // Depend on `.refetch` itself, not the query result object: TanStack Query
  // returns a new result object every render, so depending on the whole object
  // (as this used to) gave this callback a new identity every render too. The
  // web-editor's asset modal re-runs its load-on-open effect whenever
  // onLoadAssets changes identity, so that churn turned into an infinite
  // refetch loop the instant the modal opened (see asset_modal_loop_test.rb).
  // `.refetch` is stable across renders for a given query key, so this keeps
  // the callback stable.
  const onLoadAssets = useCallback(async () => {
    const { data } = await projectQuery.refetch();
    return (data?.projectAssets ?? []).map(toEditorAsset);
  }, [projectQuery.refetch]);

  // ----- Snippets ------------------------------------------------------------
  // Mirrors "Assets" above: the web-editor owns the live project-snippet pool,
  // so these callbacks are pure persistence, each its own single-entry
  // `snippets_attributes` PATCH, followed by invalidating the project query so
  // the `projectSnippets` prop reconciles to server truth.

  const invalidateSnippetQueries = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["project", projectId] });
  }, [queryClient, projectId]);

  // Unlike an asset (whose ref is derived from a title), a snippet's ref is
  // typed directly by the user in the "New snippet" form -- already sanitized
  // and checked against the live pools there -- along with its source format.
  // The server (Content's ref uniqueness) is still the final authority; a collision
  // surfaces as a normal rejected PATCH.
  const onCreateSnippet = useCallback(
    async (ref, sourceFormat = "pretext", title = "") => {
      const json = await patchProjectJson({
        snippets_attributes: [ { ref, title, source: "", source_format: sourceFormat } ],
      });
      const created = toEditorSnippet(
        railsSnippetToEditor((json.snippets ?? []).find((s) => s.ref === ref)),
      );
      recordCreated("snippet", created);
      invalidateSnippetQueries();
      return created;
    },
    [patchProjectJson, invalidateSnippetQueries, recordCreated],
  );

  // Persists an edit to an existing snippet -- its `ref`, `title`, `source`,
  // and `source_format` -- keyed by `id` (stable across renames), mirroring
  // onAssetUpdate. The editor calls this for metadata edits made in its
  // settings, and for a Duplicate's new record. Typed source arrives through
  // onContentChange instead; the refetch this triggers can't undo it, since
  // the `projectSnippets` prop lays the working copy's sources over the
  // server's.
  const onSnippetUpdate = useCallback(
    async (snippet) => {
      await writeRecord("snippet", toEditorSnippet(snippet), () =>
        patchProjectJson({
          snippets_attributes: [ {
            id: snippet.id,
            ref: snippet.ref,
            title: snippet.title ?? "",
            source: snippet.source ?? "",
            source_format: snippet.sourceFormat,
          } ],
        }),
      );
      invalidateSnippetQueries();
    },
    [patchProjectJson, invalidateSnippetQueries, writeRecord],
  );

  // Drop this snippet from the project entirely. Mirrors onAssetRemove: the
  // editor has already removed it from its pool, so this is fire-and-forget
  // persistence, then a reconcile via invalidate.
  const onSnippetRemove = useCallback(
    (snippet) => {
      recordRemoved("snippet", snippet.id);
      return patchProjectJson({ snippets_attributes: [{ id: snippet.id, _destroy: true }] })
        .then(() => invalidateSnippetQueries())
        .catch((error) => {
          console.error("Error removing snippet:", error);
          if (!providerRef.current) {
            alert("We couldn't remove this snippet. Please try again.");
          }
        });
    },
    [patchProjectJson, invalidateSnippetQueries, recordRemoved],
  );

  // ----- Files (what interactives load) ---------------------------------------
  // A text file mirrors a snippet: the editor hands over its ref, path and
  // text, and its later typing arrives through onContentChange. An upload
  // mirrors an asset: the bytes go first, as multipart, and the record that
  // comes back says where they are served.

  const onCreateFile = useCallback(
    async (file) => {
      const json = await patchProjectJson({
        files_attributes: [ { ref: file.ref, title: file.title, path: file.path, source: file.source ?? "" } ],
      });
      const created = toEditorFile(
        railsFileToEditor((json.files ?? []).find((f) => f.ref === file.ref)),
      );
      recordCreated("file", created);
      invalidateSnippetQueries();
      return created;
    },
    [patchProjectJson, invalidateSnippetQueries, recordCreated],
  );

  const onFileUpload = useCallback(
    async (upload, path, ref, title) => {
      const json = await patchProjectUpload("files_attributes", { ref, title, path, file: upload });
      const created = toEditorFile(
        railsFileToEditor((json.files ?? []).find((f) => f.ref === ref)),
      );
      recordCreated("file", created);
      invalidateSnippetQueries();
      return created;
    },
    [patchProjectUpload, invalidateSnippetQueries, recordCreated],
  );

  // A file's path, and a data file's ref and title, keyed by `id`. A text file's text is sent too, since a
  // metadata write carries every field (see writeRecord); an upload has none.
  const onFileUpdate = useCallback(
    async (file) => {
      await writeRecord("file", toEditorFile(file), () =>
        patchProjectJson({
          files_attributes: [ {
            id: file.id,
            ref: file.ref,
            title: file.title,
            path: file.path,
            ...(file.binary ? {} : { source: file.source ?? "" }),
          } ],
        }),
      );
      invalidateSnippetQueries();
    },
    [patchProjectJson, invalidateSnippetQueries, writeRecord],
  );

  const onFileRemove = useCallback(
    (file) => {
      recordRemoved("file", file.id);
      return patchProjectJson({ files_attributes: [{ id: file.id, _destroy: true }] })
        .then(() => invalidateSnippetQueries())
        .catch((error) => {
          console.error("Error removing file:", error);
          if (!providerRef.current) {
            alert("We couldn't remove this file. Please try again.");
          }
        });
    },
    [patchProjectJson, invalidateSnippetQueries, recordRemoved],
  );

  // ----- Exercises -----------------------------------------------------------
  // Mirrors "Snippets" above. The editor hands over a whole new exercise -- its
  // ref, title, and the blank body and attributes of the type the author chose
  // -- so create writes all of it.

  const onCreateExercise = useCallback(
    async (exercise) => {
      const json = await patchProjectJson({
        exercises_attributes: [ {
          ref: exercise.ref,
          kind: exercise.kind ?? "exercise",
          title: exercise.title ?? "",
          source: exercise.source ?? "",
          source_format: exercise.sourceFormat ?? "pretext",
          attrs: exercise.attrs ?? {},
        } ],
      });
      const created = toEditorExercise(
        railsExerciseToEditor((json.exercises ?? []).find((e) => e.ref === exercise.ref)),
      );
      recordCreated("exercise", created);
      invalidateSnippetQueries();
      return created;
    },
    [patchProjectJson, invalidateSnippetQueries, recordCreated],
  );

  // Persists an exercise's metadata -- `ref`, `title`, and the `attrs` its
  // designer sets -- keyed by `id`. Its body arrives through onContentChange,
  // as a snippet's typed source does, but is sent here too since a metadata
  // write carries every field (see writeRecord).
  const onExerciseUpdate = useCallback(
    async (exercise) => {
      await writeRecord("exercise", toEditorExercise(exercise), () =>
        patchProjectJson({
          exercises_attributes: [ {
            id: exercise.id,
            ref: exercise.ref,
            kind: exercise.kind ?? "exercise",
            title: exercise.title ?? "",
            source: exercise.source ?? "",
            source_format: exercise.sourceFormat ?? "pretext",
            attrs: exercise.attrs ?? {},
          } ],
        }),
      );
      invalidateSnippetQueries();
    },
    [patchProjectJson, invalidateSnippetQueries, writeRecord],
  );

  const onExerciseRemove = useCallback(
    (exercise) => {
      recordRemoved("exercise", exercise.id);
      return patchProjectJson({ exercises_attributes: [{ id: exercise.id, _destroy: true }] })
        .then(() => invalidateSnippetQueries())
        .catch((error) => {
          console.error("Error removing exercise:", error);
          if (!providerRef.current) {
            alert("We couldn't remove this exercise. Please try again.");
          }
        });
    },
    [patchProjectJson, invalidateSnippetQueries, recordRemoved],
  );

  const onTitleChange = useCallback((value) => {
    const w = working.current;
    if (!w) return;
    w.title = value ?? "";
    // Keep a latex/markdown root's own `title` field in sync: that's the one
    // case where assembleProjectSource reads the title off the division
    // itself rather than off the (nonexistent) XML.
    const root = w.divisions.find((d) => d.xmlId === w.rootDivisionId);
    if (root && root.sourceFormat !== "pretext") root.title = w.title;
    noteEdit();
  }, [noteEdit]);

  const onLanguageChange = useCallback((value) => {
    if (!working.current) return;
    working.current.language = value || DEFAULT_LANGUAGE;
    noteEdit();
  }, [noteEdit]);

  const onUseCommonDocinfoChange = useCallback(
    (value) => {
      if (working.current) working.current.useCommonDocinfo = value === true;
      save();
    },
    [save],
  );

  const onCommonDocinfoChange = useCallback((value) => {
    // NOTE: common_docinfo is a user-level field and is not yet persisted by the
    // project PATCH (it isn't in project_params).  Tracked here for the editor's
    // UI; persisting it will need a dedicated user endpoint (future work).
    if (working.current) working.current.commonDocinfo = value ?? "";
  }, []);

  // ----- Leaving the editor --------------------------------------------------
  // Whether this tab holds edits the server does not: a solo working copy ahead
  // of its last save (one still in flight counts, since the snapshot advances
  // only once it lands), or a collaborative edit not yet acknowledged.
  const hasUnsavedWork = useCallback(() => {
    flushPendingEdits();
    const provider = providerRef.current;
    return provider ? provider.hasPending : isDirty();
  }, [isDirty, flushPendingEdits]);

  // Resolves to whether everything this tab holds has reached the server. A
  // solo session waits out any save already in flight, then saves what is left.
  const flushEdits = useCallback(async () => {
    const provider = providerRef.current;
    if (provider) return provider.whenAcknowledged(ACK_WAIT_MS);
    await inFlightSave.current?.catch(() => {});
    return save();
  }, [save]);

  // Set once the author has chosen to leave with edits unsaved, so the
  // browser's own prompt does not ask them a second time.
  const leavingAnyway = useRef(false);

  // Every way out the editor itself offers -- the logo, the Account menu, Sign
  // out -- comes through here, to save first and to ask before leaving
  // anything behind.
  const leave = useCallback(
    async (go) => {
      if (!(await flushEdits())) {
        const confirmed = window.confirm(
          "Your latest changes couldn't be saved. Leave anyway and lose them?",
        );
        if (!confirmed) return;
        leavingAnyway.current = true;
      }
      go();
    },
    [flushEdits],
  );
  const leaveTo = useCallback(
    (url) =>
      leave(() => {
        window.location.href = url;
      }),
    [leave],
  );

  // The browser's own ways out -- closing the tab, reloading, Back, a typed URL
  // -- cannot wait for a save, so they get the next best thing. Hiding the page
  // (switching tabs, and the first step of closing one on a phone, where
  // `beforeunload` is unreliable) starts a save. Unloading with edits unsaved
  // starts one too, as a keepalive request that can outlive the page when the
  // project is small enough, and has the browser ask the author to confirm: one
  // who stays sees it finish, one who leaves has been warned.
  useEffect(() => {
    const saveOnTheWayOut = () => {
      if (!inFlightSave.current) saveRef.current(false, { keepalive: true });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") saveOnTheWayOut();
    };
    const onBeforeUnload = (event) => {
      if (leavingAnyway.current || !hasUnsavedWork()) return;
      saveOnTheWayOut();
      event.preventDefault();
      // For browsers that predate preventDefault() here (Chrome/Edge < 119).
      event.returnValue = true;
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [hasUnsavedWork]);

  // The top bar's "Manage project" and File → Manage Project. A hard save
  // rather than `leave`, because the project page reads the rows (see `save`).
  const openProjectPage = useCallback(async () => {
    if (await save(true)) window.location.href = projectUrl;
  }, [save, projectUrl]);

  // Submitted from the Account menu's "Log out" entry (see signOutFormRef
  // below). A real form POST with `_method=delete` mirrors what Rails'
  // `button_to method: :delete` generates, rather than relying on Turbo's
  // click interception — which the editor's mount root opts out of via
  // `data-turbo="false"` on `_form.html.erb`, so a plain link would send a
  // GET instead of the DELETE `destroy_user_session_path` requires.
  const signOutFormRef = useRef(null);
  const onSignOut = useCallback(
    () => leave(() => signOutFormRef.current?.requestSubmit()),
    [leave],
  );

  // Still a real link, so a modified or middle click opens a new tab as usual
  // (leaving nothing); a plain click goes through `leaveTo` to save first.
  const onLogoClick = useCallback(
    (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      leaveTo(event.currentTarget.href);
    },
    [leaveTo],
  );

  const logo = (
    <a href={rootPath} className="flex items-center" onClick={onLogoClick}>
      <img src="/icon.svg" className="h-14" alt="PreTeXt.Plus" />
    </a>
  );

  // The web-editor hands us a standalone PreTeXt fragment scoped to whichever
  // division is currently open (the whole document only when that's the root)
  // plus a helper to post into the preview iframe. The fragment is already
  // build-ready -- the web-editor emits `<image source>` from each asset's
  // `fileRef` (the bare `<ref>.<ext>` filename), so nothing here needs fixing.
  // `project_id` lets ProjectsController#preview scope the `<base>` tag it
  // prepends to this project's own preview/external/:ref route (see
  // routes.rb) -- unlike the anonymous /tryit demo, which posts no
  // project_id and never has external assets to resolve.
  // `target` arrives in pretext-html's vocabulary ("slides"), and the lite build
  // server speaks the PreTeXt CLI's ("revealjs"). Translating here rather than
  // upstream keeps the editor package independent of which build server a host
  // happens to run.
  const onPreviewRebuild = useCallback(
    (source, title, postToIframe, target) => {
      postToIframe(previewUrl, {
        source,
        title,
        target: target === "slides" ? "revealjs" : "html",
        project_id: projectId,
        authenticity_token: csrfToken,
      });
    },
    [previewUrl, projectId, csrfToken],
  );

  const onCreatePretextProjectCopy = useCallback(async () => {
    try {
      if (!(await save(true))) throw new Error("Failed to save current project");
      const res = await fetch(copyUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-CSRF-Token": csrfToken,
        },
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || `Converted copy failed: ${res.status}`);
      }
      const result = await res.json();
      window.location.href = result.project_url;
    } catch (error) {
      console.error("Error creating converted copy:", error);
      alert("We couldn't make the converted copy. Please try again.");
    }
  }, [save, copyUrl, csrfToken]);

  const onFeedbackSubmit = useCallback(
    async (feedback) => {
      try {
        const res = await fetch(feedbackUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-CSRF-Token": csrfToken,
          },
          body: JSON.stringify({
            context: feedback.context,
            message: feedback.message,
            email: feedback.email,
            project_url: feedback.projectUrl,
            current_source: feedback.currentSource,
            source_format: feedback.sourceFormat,
            title: feedback.title,
            submitted_at: feedback.submittedAt,
          }),
        });
        if (!res.ok) {
          const error = await res.json();
          throw new Error(error.error || `Failed to submit feedback: ${res.status}`);
        }
      } catch (error) {
        console.error("Error submitting feedback:", error);
        alert("We couldn't send your feedback. Please try again.");
      }
    },
    [feedbackUrl, csrfToken],
  );

  // A pandoc conversion from Tools → Import… that the author ticked "Share
  // conversion privately…" for. The dialog does not wait on it and only logs a
  // failure; the wizard shares through the same function (see importShare.js).
  const onImportShare = useMemo(
    () =>
      buildImportShare({
        context: "Editor import dialog",
        csrfToken,
        projectUrl: feedbackProjectUrl,
      }),
    [csrfToken, feedbackProjectUrl],
  );

  // The `projectAssets` prop seeds the editor's pool on mount and acts as an
  // external reset channel thereafter: a new array *identity* is treated as
  // authoritative and overwrites the editor's working pool.  So we memoize on
  // the query data itself -- the identity changes only when an asset mutation
  // invalidates the project query and a refetch lands fresh server truth, never
  // on an unrelated re-render (which would feed a stale-but-new-identity array).
  //
  // Server truth is not the whole truth for a source, though: typing the next
  // save hasn't sent yet lives only in the working copy, and a refetch landing
  // in between would otherwise hand the editor the last-saved text. So each
  // record's source comes from the working copy.
  const projectAssets = useMemo(
    () =>
      withWorkingSources(
        projectQuery.data?.projectAssets ?? [],
        working.current?.projectAssets,
      ).map(toEditorAsset),
    [projectQuery.data],
  );

  // Same reasoning as `projectAssets`, for snippets.
  const projectSnippets = useMemo(
    () =>
      withWorkingSources(
        projectQuery.data?.projectSnippets ?? [],
        working.current?.projectSnippets,
      ).map(toEditorSnippet),
    [projectQuery.data],
  );

  // And for exercises.
  const projectExercises = useMemo(
    () =>
      withWorkingSources(
        projectQuery.data?.projectExercises ?? [],
        working.current?.projectExercises,
      ).map(toEditorExercise),
    [projectQuery.data],
  );

  // And for the files interactives load.
  const projectFiles = useMemo(
    () =>
      withWorkingSources(
        projectQuery.data?.projectFiles ?? [],
        working.current?.projectFiles,
      ).map(toEditorFile),
    [projectQuery.data],
  );

  // A generated asset no browser renders (Asymptote, Sage), rendered on the full
  // build server through AssetRendersController: submit the source as typed, then
  // poll the signed URL it answers with until the job is done. The server is
  // asynchronous (a container starts per render), so the poll begins quickly and
  // slows down; the editor shows each status word as progress. The result is the
  // picture, which the editor stores through onAssetOutput like a browser render;
  // a failure carries the CLI's log for the pane to fold under the message.
  const renderAssetOnServer = useCallback(
    async ({ ref, source, onProgress }) => {
      const headers = { Accept: "application/json", "X-CSRF-Token": csrfToken };
      const submitted = await fetch(assetRenderUrl, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ref, source }),
      });
      const started = await submitted.json().catch(() => ({}));
      if (!submitted.ok) throw new Error(started.error || "The preview couldn't be started. Please try again.");

      const startedAt = Date.now();
      // Past the build server's own job limit (120 s) plus a generous queue wait.
      const giveUpAfterMs = 5 * 60 * 1000;
      for (let attempt = 0; ; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, attempt < 10 ? 1500 : 3000));
        const polled = await fetch(started.poll_url, { headers });
        const data = await polled.json().catch(() => ({}));
        if (!polled.ok) throw new Error(data.error || "We lost track of this preview. Please try again.");
        if (data.status === "success") return { svg: data.svg };
        if (data.status === "failed") throw new GeneratorRenderError(data.message || "The preview couldn't be made.", data.log);
        onProgress?.(data.message === "queued" ? "Waiting in line…" : "Making preview…");
        if (Date.now() - startedAt > giveUpAfterMs) throw new Error("This preview took too long to make. Please try again.");
      }
    },
    [assetRenderUrl, csrfToken],
  );

  // Engines for generated assets, keyed by generator: in the browser, each only
  // when the page was given its worker and engine files; on the build server,
  // only when the page was given the render endpoint. Without one, that
  // generator's assets show their stored picture and render nothing.
  const generatorRuntimes = useMemo(
    () => ({
      ...(prefigureWorkerUrl && prefigureAssetUrls && Object.keys(prefigureAssetUrls).length
        ? { prefigure: { workerUrl: prefigureWorkerUrl, assetUrls: prefigureAssetUrls } }
        : {}),
      ...(tikzWorkerUrl && tikzEngineUrl
        ? { tikz: { workerUrl: tikzWorkerUrl, baseUrl: tikzEngineUrl } }
        : {}),
      ...(assetRenderUrl
        ? { asymptote: { render: renderAssetOnServer }, sageplot: { render: renderAssetOnServer } }
        : {}),
    }),
    [prefigureWorkerUrl, prefigureAssetUrls, tikzWorkerUrl, tikzEngineUrl, assetRenderUrl, renderAssetOnServer],
  );

  // ----- Render ------------------------------------------------------------
  if (projectQuery.isPending) {
    return <div className="flex h-full items-center justify-center">
      <div className="mx-5 text-center text-lg">Loading editor…</div>
    </div>;
  }
  if (projectQuery.isError) {
    return <div className="flex h-full items-center justify-center">
      <div className="mx-5 text-center">Error loading editor state. Please reload the page.</div>
    </div>;
  }
  // A collaborative project's editor waits for the shared doc: mounting before
  // it arrives would show (and let the user edit) state the session may have
  // long since moved past.
  // Blocking, on joining or mid-session alike: an edit made now would sit in
  // this tab with nowhere to go.
  if (collabOutdated) {
    return (
      <div
        role="alertdialog"
        aria-labelledby="collab-outdated-title"
        data-testid="collab-outdated"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      >
        <div className="mx-5 max-w-md rounded-md bg-white p-6 text-center shadow-lg">
          <h2 id="collab-outdated-title" className="mb-2 text-lg font-semibold">
            Please reload the page
          </h2>
          <p className="mb-4 text-sm text-slate-700">
            PreTeXt.Plus has been updated, and this tab can no longer save to the
            shared document. Reload to keep editing. Anything typed in the last
            few moments may not have been saved.
          </p>
          <button
            type="button"
            className="rounded bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            onClick={() => {
              // What this tab still holds can't be saved now, so the
              // unsaved-changes prompt would only be in the way.
              leavingAnyway.current = true;
              window.location.reload();
            }}
          >
            Reload
          </button>
        </div>
      </div>
    );
  }

  if (projectQuery.data?.collaborative && collabStatus !== "ready") {
    if (collabStatus === "error") {
      return (
        <div class="flex h-full items-center justify-center"><div class="mx-5 text-center">
          We couldn't connect to the shared editing session. Please reload the page.
        </div></div>
      );
    }
    return (
      <div class="flex h-full items-center justify-center"><div class="mx-5 text-center">
        Connecting…
      </div></div>
    );
  }

  const state = initial.current;
  const provider = providerRef.current;
  return (
    <>
      {/* Positioned rather than laid out, so a banner that appears mid-session
          cannot reflow the editor under the user's cursor. Reassuring on
          purpose: their work is safe and still being saved -- what they have
          lost is only the *live* view of collaborators, and telling them that
          plainly is better than letting them discover it by contradiction. */}
      {relayStalled && (
        <div class="fixed top-2 left-1/2 z-50 -translate-x-1/2 rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 shadow-md">
          Live collaboration is interrupted — your work is still being saved, and
          collaborators’ changes will now take a few seconds to appear.
        </div>
      )}
      {/* Same treatment, below the relay notice so both can show. Specific on
          purpose: it names each record and why, since the fix is the author's
          to make (usually a reference ID that isn't valid or is already used). */}
      {invariantNotices.length > 0 && (
        <div
          role="alert"
          class="fixed top-14 left-1/2 z-50 w-[36rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 shadow-md"
        >
          <div class="flex items-start justify-between gap-3">
            <ul class="list-disc pl-5">
              {invariantNotices.map((notice, i) => (
                <li key={i}>{notice}</li>
              ))}
            </ul>
            <button
              type="button"
              class="shrink-0 cursor-pointer leading-none"
              aria-label="Dismiss"
              onClick={() => setInvariantNotices([])}
            >
              ×
            </button>
          </div>
        </div>
      )}
      {projectionIssues.length > 0 && !sameProjectionIssues(dismissedIssues, projectionIssues) && (
        <div
          role="alert"
          class="fixed top-14 left-1/2 z-50 w-[36rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 shadow-md"
        >
          <div class="flex items-start justify-between gap-3">
            <p class="font-semibold">
              {projectionIssues.length === 1
                ? "1 item can't be saved, so it'll be missing from builds, copies and downloads."
                : `${projectionIssues.length} items can't be saved, so they'll be missing from builds, copies and downloads.`}
            </p>
            <button
              type="button"
              class="shrink-0 cursor-pointer leading-none"
              aria-label="Dismiss"
              onClick={() => setDismissedIssues(projectionIssues)}
            >
              ×
            </button>
          </div>
          <ul class="mt-1 list-disc pl-5">
            {projectionIssues.map((issue) => (
              <li key={`${issue.kind}:${issue.id}`}>{describeProjectionIssue(issue)}</li>
            ))}
          </ul>
          <p class="mt-1 text-amber-800">
            To fix this, open each one and correct it — usually by giving it a unique ID.
          </p>
        </div>
      )}
      <Editors
        ref={editorsRef}
        title={state.title}
        docinfo={state.docinfo}
        commonDocinfo={state.commonDocinfo}
        useCommonDocinfo={state.useCommonDocinfo}
        publication={state.publication || undefined}
        language={state.language}
        projectType={state.projectType}
        divisions={state.divisions}
        rootDivisionId={state.rootDivisionId}
        collaboration={
          provider
            ? {
                doc: provider.doc,
                awareness: provider.awareness,
                user: provider.user,
                onInvariantViolation,
              }
            : undefined
        }
        projectAssets={projectAssets}
        projectSnippets={projectSnippets}
        projectExercises={projectExercises}
        projectUrl={feedbackProjectUrl}
        userEmail={userEmail}
        topBar={{
          logo,
          accountArea: (
            <AccountArea
              signedIn
              userEmail={userEmail}
              projectsPath={rootPath}
              hasProfilePage={hasProfilePage}
              profilePath={profilePath}
              settingsPath={settingsPath}
              subscriptionsPath={subscriptionsPath}
              onSignOut={onSignOut}
              navigate={leaveTo}
            />
          ),
          saveStatus,
          primaryAction: {
            label: "Manage project",
            title: "Save and go to the project page",
            icon: <DashboardIcon />,
            onSelect: openProjectPage,
          },
          helpMenu: (helpers) =>
            buildHelpMenu({ onGiveFeedback: helpers.onGiveFeedback }),
          toolsEntries: TOOLS_ENTRIES,
        }}
        onContentChange={onContentChange}
        importEngines={importEngines}
        onImportShare={onImportShare}
        onDivisionAdd={onDivisionAdd}
        onDivisionRemove={onDivisionRemove}
        onDivisionUpdate={onDivisionUpdate}
        onAssetInsert={onAssetInsert}
        onAssetUpload={onAssetUpload}
        onAssetFetchUrl={onAssetFetchUrl}
        onCreateAuthored={onCreateAuthored}
        onCreateGenerated={onCreateGenerated}
        onAssetOutput={onAssetOutput}
        assetDownloadUrl={assetDownloadUrl}
        generatorRuntimes={generatorRuntimes}
        onAssetUpdate={onAssetUpdate}
        onAssetRemove={onAssetRemove}
        onLoadAssets={onLoadAssets}
        onCreateSnippet={onCreateSnippet}
        onSnippetUpdate={onSnippetUpdate}
        onSnippetRemove={onSnippetRemove}
        projectFiles={projectFiles}
        onCreateFile={onCreateFile}
        onFileUpload={onFileUpload}
        onFileUpdate={onFileUpdate}
        onFileRemove={onFileRemove}
        onCreateExercise={onCreateExercise}
        onExerciseUpdate={onExerciseUpdate}
        onExerciseRemove={onExerciseRemove}
        onTitleChange={onTitleChange}
        onLanguageChange={onLanguageChange}
        onUseCommonDocinfoChange={onUseCommonDocinfoChange}
        onCommonDocinfoChange={onCommonDocinfoChange}
        onSave={() => save()}
        onSaveAndClose={openProjectPage}
        saveAndCloseLabel="Manage Project"
        onPreviewRebuild={onPreviewRebuild}
        previewWorkerUrl={previewWorkerUrl}
        hasStaticOutput={hasStaticOutput}
        onCreatePretextProjectCopy={onCreatePretextProjectCopy}
        onFeedbackSubmit={onFeedbackSubmit}
      />
      <form
        ref={signOutFormRef}
        method="post"
        action={signOutPath}
        className="hidden"
      >
        <input type="hidden" name="_method" value="delete" />
        <input type="hidden" name="authenticity_token" value={csrfToken} />
      </form>
    </>

  );
}

// --- Imperative mount/unmount interface used by the Stimulus controller ----

/** @type {import("react-dom/client").Root|null} */
let root = null;

/**
 * @param {Element} node - Mount point provided by the Stimulus controller.
 * @param {EditorConfig} config
 * @returns {void}
 */
function render(node, config) {
  // One QueryClient per mounted editor.  refetchOnWindowFocus is disabled: the
  // working copy is the live buffer, so we don't want a background refetch to
  // overwrite in-progress edits.
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { refetchOnWindowFocus: false, retry: 1 },
    },
  });
  root = ReactDOM.createRoot(node);
  root.render(
    <QueryClientProvider client={queryClient}>
      <EditorApp config={config} />
    </QueryClientProvider>,
  );
}

/** @returns {void} */
function destroy() {
  root?.unmount();
  root = null;
}

export { destroy, render };
