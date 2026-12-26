/**
 * The shared-document schema for collaborative editing.
 *
 * One Y.Doc per project:
 *
 * - `doc.getMap("divisions")`: key → `Y.Map` entry per division, where the key
 *   is the division's record id. Each entry holds the division's record fields
 *   (`xmlId`, `sourceFormat`, `title`, `type`, and `attrs` — the
 *   element's other attributes, as one last-writer-wins object) plus its *body*
 *   as a nested `Y.Text` under `"source"` — the CRDT that makes concurrent
 *   character edits merge. The division's element is never in that text: it
 *   is built from the fields.
 * - `doc.getMap("assets")`: key → `Y.Map` entry per project asset, keyed by the
 *   asset's record id. Its PreTeXt source is a nested `Y.Text` under
 *   `"source"`, exactly like a division's, since it is edited in the same code
 *   editor; the rest (`ref`, `title`, `shortDescription`, `url`,
 *   `thumbnailUrl`, `extension`, `contentType`, `fileRef`, `isFile`) is
 *   last-writer-wins metadata. An asset's *bytes* stay with the host, since the
 *   doc is replicated to every peer and persisted as an append-only update log.
 *   The uploader therefore writes its entry only once the host has stored the
 *   file and handed back a URL; every other peer learns of the asset from this
 *   map rather than from a re-fetch.
 * - `doc.getMap("snippets")`: key → `Y.Map` entry per project snippet, keyed by
 *   the snippet's record id. `ref`, `title` and `sourceFormat` are last-writer-wins; the
 *   source is a nested `Y.Text` under `"source"`, like a division's.
 * - `doc.getMap("exercises")`: key → `Y.Map` entry per project exercise, keyed
 *   by the exercise's record id. `ref`, `title` and `attrs` (the
 *   `<exercise>`'s other attributes, one last-writer-wins object) are fields;
 *   the body is a nested `Y.Text` under `"source"`, like a division's. A
 *   client that predates exercises ignores the map, so adding it needed no
 *   version bump.
 *   An interactive is in this map too, told apart by its `kind` field.
 * - `doc.getMap("files")`: key → `Y.Map` entry per project file (what an
 *   interactive loads), keyed by record id. `ref`, `path`, `binary`, `url`
 *   and `contentType` are fields; a text file's text is a nested `Y.Text`
 *   under `"source"`. A binary file's bytes stay with the host, as an asset's
 *   do. A client that predates files ignores the map.
 * - `doc.getMap("meta")`: document-wide fields — `title`, `docinfo`,
 *   `useCommonDocinfo`, `language` — all last-writer-wins values.
 * - `doc.getMap("deleted")`: tombstones, record id → `"division"` | `"asset"` |
 *   `"snippet"` | `"exercise"` | `"file"`. Removing an entry from a Y.Map is not by itself something the
 *   host can observe later: the peer that removed a division persists that
 *   removal immediately, but if its request never lands, nothing in the doc
 *   would ever ask again and a full reload would resurrect the row. A
 *   tombstone is what lets the session leader re-send the `_destroy` from the
 *   doc (see `docToState`), so the host's delete must be idempotent.
 *
 * Record ids are minted by whichever client creates the record (see
 * `src/recordId.ts`) rather than assigned by the host, so an entry can be
 * created in the same tick as the edit that references it.
 *
 * Division *order* needs no structure of its own: ordering lives in the parent
 * division's source as `<plus:* ref="..."/>` placeholders, which is itself
 * collaborative text.
 *
 * Everything here is exported so hosts can seed a fresh doc from their own
 * records (`seedDocFromState`) and serialize the live doc back into records
 * for persistence (`docToState`) without duplicating the layout.
 */
import * as Y from "yjs";
import { normalizeLineEndings } from "../lineEndings";
import type { DivisionType } from "../types/sections";
import type {
  Asset,
  Exercise,
  ExercisePoolKind,
  ExerciseSourceFormat,
  ProjectFile,
  Snippet,
  SnippetSourceFormat,
  SourceFormat,
} from "../types/editor";

/**
 * The version of the layout above. Bump it whenever a change means a client
 * of one version would misread a doc written by another — as when snippet and
 * asset sources moved from plain strings to nested `Y.Text` (version 2), and
 * when a division's element moved out of its source text into its fields
 * (version 3: a version-2 client would write wrapped source that assembly
 * then wraps a second time). The
 * host's transport must refuse a client speaking any other version, or a tab
 * left open across the change keeps writing the old shape into the doc that
 * replaced it. The PreTeXt-Plus server checks it as
 * `ProjectDoc::SCHEMA_VERSION`; keep the two equal.
 */
export const COLLAB_SCHEMA_VERSION = 3;

/** One division as it crosses the doc boundary (seed input / serialize output). */
export interface CollabDivisionSnapshot {
  /** The entry's key in the divisions map — the division's record id. */
  id: string;
  xmlId: string;
  sourceFormat: SourceFormat;
  source: string;
  title?: string;
  type?: DivisionType;
  attrs?: Record<string, string>;
}

/**
 * One project asset as it crosses the doc boundary. Identical to {@link Asset}
 * except that `id` is required — it is the entry's key in the assets map.
 */
export type CollabAssetSnapshot = Asset & { id: string };

/**
 * One project snippet as it crosses the doc boundary. Identical to
 * {@link Snippet} except that `id` is required — it is the entry's key in the
 * snippets map.
 */
export type CollabSnippetSnapshot = Snippet & { id: string };

/**
 * One project exercise as it crosses the doc boundary. Identical to
 * {@link Exercise} except that `id` is required.
 */
export type CollabExerciseSnapshot = Exercise & { id: string };

/** One project file as it crosses the doc boundary: a {@link ProjectFile} with its `id`. */
export type CollabFileSnapshot = ProjectFile & { id: string };

/** Which collection a tombstone refers to, so the host can route its delete. */
export type CollabDeletedKind = "division" | "asset" | "snippet" | "exercise" | "file";

/** A record removed during the session, kept so the delete can be re-sent. */
export interface CollabDeletion {
  id: string;
  kind: CollabDeletedKind;
}

/** The whole doc as plain data, as a host supplies it to seed a fresh doc. */
export interface CollabDocState {
  title: string;
  docinfo: string;
  useCommonDocinfo?: boolean;
  language?: string;
  divisions: CollabDivisionSnapshot[];
  /** Optional: a project may have no assets, and a host need not seed them. */
  assets?: CollabAssetSnapshot[];
  /** Optional: a project may have no snippets, and a host need not seed them. */
  snippets?: CollabSnippetSnapshot[];
  /** Optional: a project may have no exercises, and a host need not seed them. */
  exercises?: CollabExerciseSnapshot[];
  /** Optional: a project may have no files, and a host need not seed them. */
  files?: CollabFileSnapshot[];
  /**
   * Tombstones. Meaningless in a seed (a fresh doc has deleted nothing) and
   * ignored by {@link seedDocFromState}; always present in `docToState` output.
   */
  deleted?: CollabDeletion[];
}

/** The whole doc as plain data, as `docToState` reads it back out. */
export interface CollabDocSnapshot extends CollabDocState {
  assets: CollabAssetSnapshot[];
  snippets: CollabSnippetSnapshot[];
  exercises: CollabExerciseSnapshot[];
  files: CollabFileSnapshot[];
  deleted: CollabDeletion[];
}

export const getDivisionsMap = (doc: Y.Doc): Y.Map<Y.Map<unknown>> =>
  doc.getMap<Y.Map<unknown>>("divisions");

export const getAssetsMap = (doc: Y.Doc): Y.Map<Y.Map<unknown>> =>
  doc.getMap<Y.Map<unknown>>("assets");

export const getSnippetsMap = (doc: Y.Doc): Y.Map<Y.Map<unknown>> =>
  doc.getMap<Y.Map<unknown>>("snippets");

export const getExercisesMap = (doc: Y.Doc): Y.Map<Y.Map<unknown>> =>
  doc.getMap<Y.Map<unknown>>("exercises");

export const getFilesMap = (doc: Y.Doc): Y.Map<Y.Map<unknown>> =>
  doc.getMap<Y.Map<unknown>>("files");

export const getMetaMap = (doc: Y.Doc): Y.Map<unknown> =>
  doc.getMap<unknown>("meta");

export const getDeletedMap = (doc: Y.Doc): Y.Map<CollabDeletedKind> =>
  doc.getMap<CollabDeletedKind>("deleted");

/** Record a tombstone. Callers are already inside a local transaction. */
export const markDeleted = (
  doc: Y.Doc,
  kind: CollabDeletedKind,
  id: string,
): void => {
  getDeletedMap(doc).set(id, kind);
};

/**
 * Drop tombstones the host has confirmed. A tombstone exists only to make a
 * removal survive a failed request, so once the host reports the record gone it
 * has no further job — and clearing it is what keeps the map from growing for
 * the life of a long session. Safe to call from the host, outside any bridge:
 * the map has no store mirror, so the resulting transaction only travels to
 * peers, where it converges like any other.
 */
export const clearDeletions = (
  doc: Y.Doc,
  deletions: readonly CollabDeletion[],
): void => {
  if (deletions.length === 0) return;
  doc.transact(() => {
    const deleted = getDeletedMap(doc);
    for (const { id } of deletions) deleted.delete(id);
  });
};

/** Build a divisions-map entry (record fields + `Y.Text` source). */
export const makeDivisionEntry = (
  snapshot: Omit<CollabDivisionSnapshot, "id">,
): Y.Map<unknown> => {
  const entry = new Y.Map<unknown>();
  entry.set("xmlId", snapshot.xmlId);
  entry.set("sourceFormat", snapshot.sourceFormat);
  if (snapshot.title !== undefined) entry.set("title", snapshot.title);
  if (snapshot.type !== undefined) entry.set("type", snapshot.type);
  if (snapshot.attrs && Object.keys(snapshot.attrs).length > 0) {
    entry.set("attrs", snapshot.attrs);
  }
  entry.set("source", makeText(snapshot.source));
  return entry;
};

/**
 * The asset fields the doc carries. Everything an {@link Asset} needs to be
 * usable by a peer that never saw the upload, and nothing derived: `contentType`
 * is a local UI hint from the `File` object, so it is deliberately absent.
 */
const ASSET_FIELDS = [
  "ref",
  "title",
  "shortDescription",
  "url",
  "thumbnailUrl",
  "extension",
  "contentType",
  "fileRef",
  "isFile",
  // An asset's source format (a generator's id makes it a generated asset) and
  // the digest its stored preview was built from. The preview's bytes stay with
  // the host like an upload's; a peer that edits the source without an engine
  // simply makes the digest mismatch.
  "sourceFormat",
  "previewInputDigest",
] as const;

/** A fresh `Y.Text` holding `source`, with `\n` line endings (see `lineEndings.ts`). */
export const makeText = (source: string | undefined): Y.Text => {
  const text = new Y.Text();
  if (source) text.insert(0, normalizeLineEndings(source));
  return text;
};

/** The nested `Y.Text` source of an entry in any of the three record maps. */
export const getEntryText = (
  entry: Y.Map<unknown> | undefined,
): Y.Text | undefined => {
  const text = entry?.get("source");
  return text instanceof Y.Text ? text : undefined;
};

/** Build an assets-map entry: last-writer-wins metadata + `Y.Text` source. */
export const makeAssetEntry = (asset: Asset): Y.Map<unknown> => {
  const entry = new Y.Map<unknown>();
  applyAssetFields(entry, asset);
  entry.set("source", makeText(asset.source));
  return entry;
};

/**
 * Write one record field onto an entry, by the rule every record map shares:
 *
 * - `undefined` means "nothing to say about this field" and leaves the entry
 *   as it is. A caller holding a partial record (the settings drawer saving
 *   one field, a host record missing a newer field) must not erase the rest.
 *   Until November 2026 an undefined field *deleted* the key, which is how an
 *   asset was once emptied to `{source: ""}` and froze its project's rows.
 * - `null` clears the field — except `ref`, a record's identity, which is
 *   never removed; clearing it would make the entry unprojectable.
 * - Anything else is written only when it differs from what the entry holds,
 *   so re-saving an unchanged record costs no update and no tombstone.
 */
export const applyField = (
  entry: Y.Map<unknown>,
  field: string,
  value: unknown,
): void => {
  if (value === undefined) return;
  if (value === null) {
    if (field !== "ref" && entry.has(field)) entry.delete(field);
    return;
  }
  const current = entry.get(field);
  const same =
    typeof value === "object"
      ? JSON.stringify(current) === JSON.stringify(value)
      : current === value;
  if (!same) entry.set(field, value);
};

/**
 * Write an asset's metadata fields onto an entry. The source is text, not a
 * field — it changes by diff (see the bridge), never by replacement, so a
 * metadata edit can't clobber concurrent typing. Callers own the transaction.
 * Field by field, per {@link applyField}.
 */
export const applyAssetFields = (entry: Y.Map<unknown>, asset: Asset): void => {
  for (const field of ASSET_FIELDS) applyField(entry, field, asset[field]);
};

/** The snippet metadata fields the doc carries; `source` is a `Y.Text`. */
const SNIPPET_FIELDS = ["ref", "title", "sourceFormat"] as const;

/** Build a snippets-map entry: last-writer-wins metadata + `Y.Text` source. */
export const makeSnippetEntry = (snippet: Snippet): Y.Map<unknown> => {
  const entry = new Y.Map<unknown>();
  applySnippetFields(entry, snippet);
  entry.set("source", makeText(snippet.source));
  return entry;
};

/** Write a snippet's metadata fields onto an entry. See {@link applyAssetFields}. */
export const applySnippetFields = (
  entry: Y.Map<unknown>,
  snippet: Snippet,
): void => {
  for (const field of SNIPPET_FIELDS) applyField(entry, field, snippet[field]);
};

/** Build an exercises-map entry: last-writer-wins fields + `Y.Text` body. */
export const makeExerciseEntry = (exercise: Exercise): Y.Map<unknown> => {
  const entry = new Y.Map<unknown>();
  applyExerciseFields(entry, exercise);
  entry.set("source", makeText(exercise.source));
  return entry;
};

/** Write an exercise's fields onto an entry. See {@link applyAssetFields}. */
export const applyExerciseFields = (
  entry: Y.Map<unknown>,
  exercise: Exercise,
): void => {
  applyField(entry, "ref", exercise.ref);
  applyField(entry, "kind", exercise.kind);
  applyField(entry, "title", exercise.title);
  applyField(entry, "sourceFormat", exercise.sourceFormat);
  // An exercise's attributes are a whole: an empty object means "no
  // attributes", so it clears the field, where only `undefined` leaves it.
  if (exercise.attrs === undefined) return;
  applyField(entry, "attrs", Object.keys(exercise.attrs).length > 0 ? exercise.attrs : null);
};

/**
 * Build a files-map entry: last-writer-wins fields + `Y.Text` body. A binary
 * file has a text too, empty, so every entry reads alike; its bytes stay with
 * the host, as an asset's do.
 */
export const makeFileEntry = (file: ProjectFile): Y.Map<unknown> => {
  const entry = new Y.Map<unknown>();
  applyFileFields(entry, file);
  entry.set("source", makeText(file.binary ? "" : file.source));
  return entry;
};

/** Write a file's fields onto an entry. See {@link applyAssetFields}. */
export const applyFileFields = (entry: Y.Map<unknown>, file: ProjectFile): void => {
  applyField(entry, "ref", file.ref);
  applyField(entry, "title", file.title);
  applyField(entry, "path", file.path);
  applyField(entry, "binary", file.binary);
  applyField(entry, "url", file.url);
  applyField(entry, "contentType", file.contentType);
};

/** The `Y.Text` holding a division's source, or undefined if absent. */
export const getDivisionText = (
  doc: Y.Doc,
  id: string,
): Y.Text | undefined =>
  getEntryText(getDivisionsMap(doc).get(id));

/** The `Y.Text` holding a snippet's source, by record id. */
export const getSnippetText = (doc: Y.Doc, id: string): Y.Text | undefined =>
  getEntryText(getSnippetsMap(doc).get(id));

/** The `Y.Text` holding an asset's source, by record id. */
export const getAssetText = (doc: Y.Doc, id: string): Y.Text | undefined =>
  getEntryText(getAssetsMap(doc).get(id));

/** Read one divisions-map entry back into plain data. */
export const entryToSnapshot = (
  id: string,
  entry: Y.Map<unknown>,
): CollabDivisionSnapshot => {
  const source = entry.get("source");
  return {
    id,
    xmlId: String(entry.get("xmlId") ?? ""),
    sourceFormat: (entry.get("sourceFormat") ?? "pretext") as SourceFormat,
    source: source instanceof Y.Text ? source.toString() : "",
    title: entry.get("title") as string | undefined,
    type: entry.get("type") as DivisionType | undefined,
    attrs: entry.get("attrs") as Record<string, string> | undefined,
  };
};

/** Read one assets-map entry back into plain data. */
export const assetEntryToSnapshot = (
  id: string,
  entry: Y.Map<unknown>,
): CollabAssetSnapshot => ({
  id,
  ref: entry.get("ref") as string | undefined,
  title: String(entry.get("title") ?? ""),
  source: getEntryText(entry)?.toString(),
  shortDescription: entry.get("shortDescription") as string | undefined,
  url: entry.get("url") as string | undefined,
  thumbnailUrl: entry.get("thumbnailUrl") as string | undefined,
  extension: entry.get("extension") as string | undefined,
  contentType: entry.get("contentType") as string | undefined,
  fileRef: entry.get("fileRef") as string | undefined,
  isFile: entry.get("isFile") as boolean | undefined,
  sourceFormat: entry.get("sourceFormat") as CollabAssetSnapshot["sourceFormat"],
  previewInputDigest: entry.get("previewInputDigest") as string | undefined,
});

/** Read one snippets-map entry back into plain data. */
export const snippetEntryToSnapshot = (
  id: string,
  entry: Y.Map<unknown>,
): CollabSnippetSnapshot => ({
  id,
  ref: String(entry.get("ref") ?? ""),
  title: entry.get("title") as string | undefined,
  source: getEntryText(entry)?.toString() ?? "",
  sourceFormat: (entry.get("sourceFormat") ?? "pretext") as SnippetSourceFormat,
});

/** Read one exercises-map entry back into plain data. */
export const exerciseEntryToSnapshot = (
  id: string,
  entry: Y.Map<unknown>,
): CollabExerciseSnapshot => ({
  id,
  ref: String(entry.get("ref") ?? ""),
  title: entry.get("title") as string | undefined,
  source: getEntryText(entry)?.toString() ?? "",
  kind: entry.get("kind") as ExercisePoolKind | undefined,
  attrs: entry.get("attrs") as Record<string, string> | undefined,
  sourceFormat: entry.get("sourceFormat") as ExerciseSourceFormat | undefined,
});

/** Read one files-map entry back into plain data. */
export const fileEntryToSnapshot = (id: string, entry: Y.Map<unknown>): CollabFileSnapshot => ({
  id,
  ref: String(entry.get("ref") ?? ""),
  title: entry.get("title") as string | undefined,
  path: String(entry.get("path") ?? ""),
  source: getEntryText(entry)?.toString() ?? "",
  binary: (entry.get("binary") as boolean | undefined) || undefined,
  url: entry.get("url") as string | undefined,
  contentType: entry.get("contentType") as string | undefined,
});

/**
 * Populate an empty doc from host records, in a single transaction. Must only
 * ever run once per project (hosts guard this server-side): two clients each
 * seeding an empty doc and then syncing would duplicate every division's text,
 * since the CRDT rightly treats the two seeds as independent concurrent inserts.
 */
export const seedDocFromState = (doc: Y.Doc, state: CollabDocState): void => {
  doc.transact(() => {
    const meta = getMetaMap(doc);
    meta.set("title", state.title);
    meta.set("docinfo", state.docinfo);
    if (state.useCommonDocinfo !== undefined) {
      meta.set("useCommonDocinfo", state.useCommonDocinfo);
    }
    if (state.language !== undefined) {
      meta.set("language", state.language);
    }
    const divisions = getDivisionsMap(doc);
    for (const division of state.divisions) {
      divisions.set(division.id, makeDivisionEntry(division));
    }
    const assets = getAssetsMap(doc);
    for (const asset of state.assets ?? []) {
      assets.set(asset.id, makeAssetEntry(asset));
    }
    const snippets = getSnippetsMap(doc);
    for (const snippet of state.snippets ?? []) {
      snippets.set(snippet.id, makeSnippetEntry(snippet));
    }
    const exercises = getExercisesMap(doc);
    for (const exercise of state.exercises ?? []) {
      exercises.set(exercise.id, makeExerciseEntry(exercise));
    }
    const files = getFilesMap(doc);
    for (const file of state.files ?? []) {
      files.set(file.id, makeFileEntry(file));
    }
  });
};

/** Serialize the live doc into plain records (host persistence reads this). */
export const docToState = (doc: Y.Doc): CollabDocSnapshot => {
  const meta = getMetaMap(doc);
  const divisions: CollabDivisionSnapshot[] = [];
  getDivisionsMap(doc).forEach((entry, id) => {
    divisions.push(entryToSnapshot(id, entry));
  });
  const assets: CollabAssetSnapshot[] = [];
  getAssetsMap(doc).forEach((entry, id) => {
    assets.push(assetEntryToSnapshot(id, entry));
  });
  const snippets: CollabSnippetSnapshot[] = [];
  getSnippetsMap(doc).forEach((entry, id) => {
    snippets.push(snippetEntryToSnapshot(id, entry));
  });
  const exercises: CollabExerciseSnapshot[] = [];
  getExercisesMap(doc).forEach((entry, id) => {
    exercises.push(exerciseEntryToSnapshot(id, entry));
  });
  const files: CollabFileSnapshot[] = [];
  getFilesMap(doc).forEach((entry, id) => {
    files.push(fileEntryToSnapshot(id, entry));
  });
  const deleted: CollabDeletion[] = [];
  getDeletedMap(doc).forEach((kind, id) => {
    deleted.push({ id, kind });
  });
  return {
    title: String(meta.get("title") ?? ""),
    docinfo: String(meta.get("docinfo") ?? ""),
    useCommonDocinfo: meta.get("useCommonDocinfo") as boolean | undefined,
    language: meta.get("language") as string | undefined,
    divisions,
    assets,
    snippets,
    exercises,
    files,
    deleted,
  };
};
