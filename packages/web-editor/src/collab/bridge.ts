/**
 * Two-way sync between the collaborative Y.Doc and the editor's Zustand store.
 *
 * The store remains the editor's authoritative *local* buffer (every component
 * keeps reading it); the doc is the authoritative *shared* state. The bridge
 * keeps them equal:
 *
 * - **local → doc**: EditorsInner calls the `local*` methods from the same
 *   choke points that already update the store (`emitContentChange`, the
 *   `applyDivision*` wrappers, title/docinfo commits). Content strings are
 *   applied to the division's `Y.Text` as a minimal diff, so a whole-string
 *   rewrite (TOC reorder, metadata edit) merges with concurrent remote typing.
 *   Keystrokes in the code editor skip this path entirely — the Monaco binding
 *   writes precise deltas straight into the `Y.Text`, and the debounced
 *   `local*` call that follows becomes a no-op diff.
 *
 * - **doc → store**: observers translate remote transactions into the store's
 *   pure pool actions (`addDivisionToPool`, `setDivisionContent`,
 *   `addAssetToPool`, ...), which never fire host persistence callbacks —
 *   correct, because the remote peer already persisted its own change, and
 *   content persistence in collab mode is read from the doc itself by the host.
 *
 * Origins: every local write is tagged (`localOrigin`, or a registered Monaco
 * binding), and the observers ignore transactions with those origins. Anything
 * else — the transport applying server updates, another tab — is remote.
 *
 * Structural writes that belong together — creating a division and inserting
 * the parent placeholder that points at it, or renaming an xml:id in both
 * places — go through `transact`, so peers never observe the half-applied
 * state in between (a placeholder referring to a division that doesn't exist).
 */
import * as Y from "yjs";
import type { Division } from "../types/sections";
import type { DivisionChanges, EditorStoreInstance } from "../store/editorStore";
import type { Asset, Exercise, ProjectFile, RecordKind, Snippet } from "../types/editor";
import { isValidRef, uniqueRef } from "../sectionUtils";
import type {
  CollabInvariantViolation,
  CollabRecordKind,
  CollabSession,
} from "./types";
import {
  applyAssetFields,
  applyExerciseFields,
  applyFileFields,
  applySnippetFields,
  assetEntryToSnapshot,
  entryToSnapshot,
  getAssetsMap,
  getDeletedMap,
  getDivisionsMap,
  getEntryText,
  getMetaMap,
  getExercisesMap,
  getFilesMap,
  getSnippetsMap,
  makeAssetEntry,
  makeDivisionEntry,
  makeExerciseEntry,
  makeFileEntry,
  makeSnippetEntry,
  makeText,
  markDeleted,
  exerciseEntryToSnapshot,
  fileEntryToSnapshot,
  snippetEntryToSnapshot,
  type CollabDivisionSnapshot,
} from "./schema";
import { diffReplace, stripCarriageReturns } from "./textDiff";
/** Division record derived from a doc entry, for insertion into the store pool. */
const snapshotToRecord = (snapshot: CollabDivisionSnapshot): Division => ({
  id: snapshot.id,
  xmlId: snapshot.xmlId,
  sourceFormat: snapshot.sourceFormat,
  source: snapshot.source,
  // Required on a Division; an entry written without them gets the same
  // defaults the store's load-time normalization gives a host record.
  title: snapshot.title ?? "",
  type: snapshot.type ?? "section",
  ...(snapshot.attrs && { attrs: snapshot.attrs }),
});

export class CollabBridge {
  /** Origin tag for the bridge's own doc transactions. */
  readonly localOrigin: object = { collabBridge: true };

  private readonly doc: Y.Doc;
  private readonly store: EditorStoreInstance;
  private readonly session: CollabSession;
  /** All origins considered "local" (the bridge itself + live Monaco bindings). */
  private readonly localOrigins = new Set<unknown>();
  /** entry key (record id) ↔ current xmlId, both directions. */
  private readonly keyToXmlId = new Map<string, string>();
  private readonly xmlIdToKey = new Map<string, string>();
  /**
   * Asset entry key (record id) ↔ current `ref`, both directions. The doc
   * keys assets by record id; the store's pool keys them by ref, so a
   * remote `ref` rename has to be dispatched as a rename of a *known* old key.
   */
  private readonly keyToAssetRef = new Map<string, string>();
  private readonly assetRefToKey = new Map<string, string>();
  /** Snippet entry key (record id) ↔ current `ref`, both directions. Same reason as assets. */
  private readonly keyToSnippetRef = new Map<string, string>();
  private readonly snippetRefToKey = new Map<string, string>();
  /** Exercise entry key (record id) ↔ current `ref`, both directions. Same reason as assets. */
  private readonly keyToExerciseRef = new Map<string, string>();
  private readonly exerciseRefToKey = new Map<string, string>();
  /** File entry key (record id) ↔ `ref`, both directions. */
  private readonly keyToFileRef = new Map<string, string>();
  private readonly fileRefToKey = new Map<string, string>();
  private attached = false;

  // A tiny external-store handle so React re-renders when the set of doc
  // entries changes outside React's flow (a remote add, or a local one) — the
  // active division's Y.Text is looked up per render, so a render must follow
  // entry creation.
  private version = 0;
  private readonly listeners = new Set<() => void>();
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getVersion = (): number => this.version;
  private bump(): void {
    this.version++;
    this.listeners.forEach((listener) => listener());
  }

  constructor(session: CollabSession, store: EditorStoreInstance) {
    this.session = session;
    this.doc = session.doc;
    this.store = store;
    this.localOrigins.add(this.localOrigin);
  }

  /** Register a Monaco binding (or other local writer) so its transactions aren't echoed back. */
  registerLocalOrigin(origin: unknown): void {
    this.localOrigins.add(origin);
  }
  unregisterLocalOrigin(origin: unknown): void {
    this.localOrigins.delete(origin);
  }

  // ── invariants ─────────────────────────────────────────────────────────────
  //
  // The document accepts any write; the host's rows do not. Two things the rows
  // refuse have reached the document from editors in production — a ref the
  // ref rule rejects, and two divisions with one xml:id — and each froze a
  // project's saved copy until someone repaired it by hand. So the bridge,
  // which every write passes through, is where both are stopped: a bad ref is
  // refused before it is written, and a duplicate is settled the moment it is
  // seen. The host is told either way (see CollabInvariantViolation).

  private violate(violation: CollabInvariantViolation): void {
    this.session.onInvariantViolation?.(violation);
  }

  /**
   * Whether `ref` may be written as a record's ref. False refuses the write
   * and reports it, with where it was called from, so the next bad ref names
   * its caller rather than being found a day later in a failed build.
   */
  private acceptRef(
    record: CollabRecordKind,
    id: string,
    ref: string,
    operation: string,
  ): boolean {
    if (isValidRef(ref)) return true;
    this.violate({
      kind: "invalid_ref",
      record,
      id,
      ref,
      operation,
      stack: new Error().stack,
    });
    return false;
  }

  /** Every ref in use, across every kind of record: the one namespace a project has. */
  private takenRefs(): Set<string> {
    const taken = new Set<string>(this.keyToXmlId.values());
    getDivisionsMap(this.doc).forEach((entry) => {
      const xmlId = entry.get("xmlId");
      if (typeof xmlId === "string") taken.add(xmlId);
    });
    const state = this.store.getState();
    for (const d of state.divisions ?? []) taken.add(d.xmlId);
    for (const a of state.projectAssets ?? []) if (a.ref) taken.add(a.ref);
    for (const sn of state.projectSnippets ?? []) taken.add(sn.ref);
    for (const ex of state.projectExercises ?? []) taken.add(ex.ref);
    for (const f of state.projectFiles ?? []) taken.add(f.ref);
    return taken;
  }

  /**
   * Settle which of two divisions keeps an xml:id, when the entry `key` is
   * seen wanting `xmlId` and another entry already holds it. The document
   * cannot refuse the second of two collaborators who name a division the same
   * thing before either sees the other's, so by the time it reaches a bridge
   * both exist — and the editor, which identifies divisions by xml:id, would
   * show one and silently edit either.
   *
   * The entry with the lower record id keeps the xml:id; the other is renamed
   * in the document to the first free `xmlId-2`, `-3`, … so every peer that
   * sees the pair reaches the same answer and the renames converge. The loser
   * keeps its content and shows up as an unplaced division (its placeholder,
   * if one was written, names the winner), which is where its author can
   * place it again or remove it.
   *
   * @returns the xml:id `key` ends up with — `xmlId` when it won or nothing
   *   held it, the renamed one when it lost.
   */
  private settleXmlId(key: string, xmlId: string): string {
    const holder = this.xmlIdToKey.get(xmlId);
    if (holder === undefined || holder === key) return xmlId;

    const loser = key < holder ? holder : key;
    const renamed = uniqueRef(xmlId, this.takenRefs());
    const entry = getDivisionsMap(this.doc).get(loser);
    if (entry) {
      this.doc.transact(() => entry.set("xmlId", renamed), this.localOrigin);
    }
    this.violate({
      kind: "duplicate_ref",
      record: "division",
      id: loser,
      ref: xmlId,
      renamedTo: renamed,
    });
    if (loser === key) return renamed;

    // The record that held the id moves aside, in the index and in the store;
    // `key` takes the id over (its own index entries are the caller's to set).
    this.keyToXmlId.set(holder, renamed);
    this.xmlIdToKey.set(renamed, holder);
    this.xmlIdToKey.delete(xmlId);
    this.store.getState().patchDivision(xmlId, { xmlId: renamed });
    return xmlId;
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    this.session.awareness.setLocalStateField("user", this.session.user);
    getDivisionsMap(this.doc).observeDeep(this.onDivisionsEvents);
    getAssetsMap(this.doc).observeDeep(this.onAssetsEvents);
    getSnippetsMap(this.doc).observeDeep(this.onSnippetsEvents);
    getExercisesMap(this.doc).observeDeep(this.onExercisesEvents);
    getFilesMap(this.doc).observeDeep(this.onFilesEvents);
    getMetaMap(this.doc).observe(this.onMetaEvent);
    this.normalizeLineEndings();
    this.reconcileFromDoc();
  }

  /**
   * Take the `\r` out of every `\r\n` the document's texts hold, before the
   * store is reconciled against them. A document written to before the editor
   * kept to `\n` (see `lineEndings.ts`) may have any number, and the host
   * cannot remove them: it reads the document but does not write it. As a
   * local write, so the observers above leave it to the reconciliation that
   * follows; peers receive it as the deletions it is.
   */
  private normalizeLineEndings(): void {
    this.doc.transact(() => {
      for (const map of [
        getDivisionsMap(this.doc),
        getAssetsMap(this.doc),
        getSnippetsMap(this.doc),
        getExercisesMap(this.doc),
        getFilesMap(this.doc),
      ]) {
        map.forEach((entry) => {
          const text = getEntryText(entry);
          if (text) stripCarriageReturns(text);
        });
      }
    }, this.localOrigin);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    getDivisionsMap(this.doc).unobserveDeep(this.onDivisionsEvents);
    getAssetsMap(this.doc).unobserveDeep(this.onAssetsEvents);
    getSnippetsMap(this.doc).unobserveDeep(this.onSnippetsEvents);
    getExercisesMap(this.doc).unobserveDeep(this.onExercisesEvents);
    getFilesMap(this.doc).unobserveDeep(this.onFilesEvents);
    getMetaMap(this.doc).unobserve(this.onMetaEvent);
  }

  /** The shared text for a division, by the editor's identity (xmlId). */
  getYText(xmlId: string): Y.Text | undefined {
    const key = this.xmlIdToKey.get(xmlId);
    if (!key) return undefined;
    return getEntryText(getDivisionsMap(this.doc).get(key));
  }

  /** The shared text for a project snippet's, exercise's or asset's source, by its `ref`. */
  getRecordText(kind: RecordKind, ref: string): Y.Text | undefined {
    const key =
      kind === "snippet"
        ? this.snippetRefToKey.get(ref)
        : kind === "exercise"
          ? this.exerciseRefToKey.get(ref)
          : kind === "file"
            ? this.fileRefToKey.get(ref)
            : this.assetRefToKey.get(ref);
    if (!key) return undefined;
    const map =
      kind === "snippet"
        ? getSnippetsMap(this.doc)
        : kind === "exercise"
          ? getExercisesMap(this.doc)
          : kind === "file"
            ? getFilesMap(this.doc)
            : getAssetsMap(this.doc);
    return getEntryText(map.get(key));
  }

  // ── local → doc ──────────────────────────────────────────────────────────

  /**
   * Bring an entry's `Y.Text` source to `source` by minimal diff, so a
   * whole-record write merges with concurrent remote typing instead of
   * replacing it. An entry without text yet gets one. Callers own the
   * transaction.
   */
  private syncEntryText(entry: Y.Map<unknown>, source: string | undefined): void {
    const text = getEntryText(entry);
    if (text) diffReplace(text, source ?? "");
    else entry.set("source", makeText(source));
  }

  /**
   * Run several local doc writes as one transaction, so peers apply them
   * together. Nesting is safe — Yjs collapses inner `transact` calls into the
   * outermost one, and every `local*` method below uses the same origin, so a
   * wrapped call keeps its local tag.
   */
  transact(run: () => void): void {
    this.doc.transact(run, this.localOrigin);
  }

  localContentChange(xmlId: string, content: string): void {
    const ytext = this.getYText(xmlId);
    if (!ytext) return; // not (yet) in the doc — content lands when the entry is created
    this.doc.transact(() => diffReplace(ytext, content), this.localOrigin);
  }

  /** {@link localContentChange} for a project snippet's or asset's source. */
  localRecordSourceChange(kind: RecordKind, ref: string, source: string): void {
    const ytext = this.getRecordText(kind, ref);
    if (!ytext) return;
    this.doc.transact(() => diffReplace(ytext, source), this.localOrigin);
  }

  /**
   * Mirror a locally created division into the doc, synchronously, keyed by the
   * `id` the editor minted for it (see `src/recordId.ts`). Nothing here waits
   * on the host: the entry exists for peers as soon as the transaction leaves,
   * and the host persists the same record under the same id on its own
   * schedule. A host that fails to persist therefore leaves a division in the
   * doc rather than losing it — the session leader's next save retries it,
   * which is what the host's create being an upsert buys.
   */
  localDivisionAdd(division: Division): void {
    if (!division.id) return;
    if (this.xmlIdToKey.has(division.xmlId)) return;
    const divisions = getDivisionsMap(this.doc);
    if (divisions.has(division.id)) return;
    if (!this.acceptRef("division", division.id, division.xmlId, "localDivisionAdd")) return;
    this.doc.transact(() => {
      divisions.set(
        division.id as string,
        makeDivisionEntry({
          xmlId: division.xmlId,
          sourceFormat: division.sourceFormat,
          source: division.source,
          title: division.title,
          type: division.type,
          attrs: division.attrs,
        }),
      );
      // A division created now and removed later in the same session must not
      // be resurrected by a stale tombstone from an earlier record under the
      // same id (host ids are unique, so this only guards re-creation flows).
      getDeletedMap(this.doc).delete(division.id as string);
    }, this.localOrigin);
    this.keyToXmlId.set(division.id, division.xmlId);
    this.xmlIdToKey.set(division.xmlId, division.id);
    this.bump();
  }

  localDivisionRemove(xmlId: string): void {
    const key = this.xmlIdToKey.get(xmlId);
    if (!key) return;
    this.doc.transact(() => {
      getDivisionsMap(this.doc).delete(key);
      markDeleted(this.doc, "division", key);
    }, this.localOrigin);
    this.keyToXmlId.delete(key);
    this.xmlIdToKey.delete(xmlId);
    this.bump();
  }

  localDivisionUpdate(xmlId: string, changes: DivisionChanges): void {
    const key = this.xmlIdToKey.get(xmlId);
    if (!key) return;
    const entry = getDivisionsMap(this.doc).get(key);
    if (!entry) return;
    // A rename to a ref the rows would refuse is dropped and the old id stays;
    // the rest of the edit still lands.
    if (
      changes.xmlId != null &&
      changes.xmlId !== xmlId &&
      !this.acceptRef("division", key, changes.xmlId, "localDivisionUpdate")
    ) {
      changes = { ...changes, xmlId: undefined };
    }
    this.doc.transact(() => {
      if (changes.xmlId != null && changes.xmlId !== xmlId) {
        entry.set("xmlId", changes.xmlId);
      }
      if (changes.sourceFormat !== undefined) {
        entry.set("sourceFormat", changes.sourceFormat);
      }
      if (changes.title !== undefined) entry.set("title", changes.title);
      if (changes.type !== undefined) entry.set("type", changes.type);
      if (changes.attrs !== undefined) entry.set("attrs", changes.attrs);
    }, this.localOrigin);
    if (changes.xmlId != null && changes.xmlId !== xmlId) {
      this.keyToXmlId.set(key, changes.xmlId);
      this.xmlIdToKey.delete(xmlId);
      this.xmlIdToKey.set(changes.xmlId, key);
    }
  }

  /**
   * Mirror a locally added project asset into the doc. Unlike a division this
   * *does* follow the host: an asset's bytes can't ride in the doc, so the
   * uploader waits for the host to store the file and hand back a URL, and only
   * then publishes the finished record here. Peers pick the asset up from this
   * entry — never from a re-fetch of the host, which wouldn't yet know about
   * assets other peers added.
   */
  localAssetAdd(asset: Asset): void {
    if (!asset.id) return;
    if (!this.acceptRef("asset", asset.id, asset.ref ?? "", "localAssetAdd")) return;
    const assets = getAssetsMap(this.doc);
    this.doc.transact(() => {
      const existing = assets.get(asset.id as string);
      if (existing) {
        applyAssetFields(existing, asset);
        this.syncEntryText(existing, asset.source);
      } else assets.set(asset.id as string, makeAssetEntry(asset));
      getDeletedMap(this.doc).delete(asset.id as string);
    }, this.localOrigin);
    this.trackAssetKey(asset.id, asset);
    this.bump();
  }

  /**
   * Mirror an edit to an asset's fields. `previousRef` names the ref the asset
   * had before this edit, when the edit renames it — the store pool keys on
   * ref, so the bridge has to move its own index along with the doc.
   */
  localAssetUpdate(asset: Asset, previousRef?: string): void {
    const key = asset.id ?? this.assetRefToKey.get(previousRef ?? asset.ref ?? "");
    if (!key) return;
    // `ref: undefined` leaves the entry's ref alone (see applyField); only a
    // ref that would be written is checked.
    if (asset.ref !== undefined && !this.acceptRef("asset", key, asset.ref, "localAssetUpdate")) {
      return;
    }
    const assets = getAssetsMap(this.doc);
    this.doc.transact(() => {
      const entry = assets.get(key);
      if (entry) {
        applyAssetFields(entry, asset);
        this.syncEntryText(entry, asset.source);
      } else assets.set(key, makeAssetEntry(asset));
    }, this.localOrigin);
    // `previousRef` located the entry above; retiring the old `ref` index is
    // trackAssetKey's job, and it only does so when this key still owns it.
    this.trackAssetKey(key, asset);
    this.bump();
  }

  localAssetRemove(asset: Asset): void {
    const key = asset.id ?? this.assetRefToKey.get(asset.ref ?? "");
    if (!key) return;
    this.doc.transact(() => {
      getAssetsMap(this.doc).delete(key);
      markDeleted(this.doc, "asset", key);
    }, this.localOrigin);
    this.untrackAssetKey(key);
    this.bump();
  }

  private trackAssetKey(key: string, asset: Asset): void {
    this.untrackAssetKey(key);
    const current = asset.ref ?? "";
    this.keyToAssetRef.set(key, current);
    this.assetRefToKey.set(current, key);
  }

  /**
   * Forget an asset key, returning the `ref` it held — but only if it
   * still held it. Two records can briefly share a ref (Replace hands the
   * replacement the old asset's ref before the old one is dropped), and the
   * loser of that overlap must not tear down the winner's mapping, nor be
   * reported to the pool as owning a ref that has moved on.
   */
  private untrackAssetKey(key: string): string | undefined {
    const previous = this.keyToAssetRef.get(key);
    this.keyToAssetRef.delete(key);
    if (previous === undefined) return undefined;
    if (this.assetRefToKey.get(previous) !== key) return undefined;
    this.assetRefToKey.delete(previous);
    return previous;
  }

  /**
   * Mirror a locally created project snippet into the doc, synchronously —
   * unlike an asset, a snippet has no bytes waiting on the host, so it's
   * published the moment it's created, the same as a division.
   */
  localSnippetAdd(snippet: Snippet): void {
    if (!snippet.id) return;
    if (!this.acceptRef("snippet", snippet.id, snippet.ref ?? "", "localSnippetAdd")) return;
    const snippets = getSnippetsMap(this.doc);
    this.doc.transact(() => {
      const existing = snippets.get(snippet.id as string);
      if (existing) {
        applySnippetFields(existing, snippet);
        this.syncEntryText(existing, snippet.source);
      } else snippets.set(snippet.id as string, makeSnippetEntry(snippet));
      getDeletedMap(this.doc).delete(snippet.id as string);
    }, this.localOrigin);
    this.trackSnippetKey(snippet.id, snippet);
    this.bump();
  }

  /**
   * Mirror an edit to a snippet's fields. `previousRef` names the ref the
   * snippet had before this edit, when the edit renames it.
   */
  localSnippetUpdate(snippet: Snippet, previousRef?: string): void {
    const key =
      snippet.id ?? this.snippetRefToKey.get(previousRef ?? snippet.ref ?? "");
    if (!key) return;
    if (
      snippet.ref !== undefined &&
      !this.acceptRef("snippet", key, snippet.ref, "localSnippetUpdate")
    ) {
      return;
    }
    const snippets = getSnippetsMap(this.doc);
    this.doc.transact(() => {
      const entry = snippets.get(key);
      if (entry) {
        applySnippetFields(entry, snippet);
        this.syncEntryText(entry, snippet.source);
      } else snippets.set(key, makeSnippetEntry(snippet));
    }, this.localOrigin);
    this.trackSnippetKey(key, snippet);
    this.bump();
  }

  localSnippetRemove(snippet: Snippet): void {
    const key = snippet.id ?? this.snippetRefToKey.get(snippet.ref ?? "");
    if (!key) return;
    this.doc.transact(() => {
      getSnippetsMap(this.doc).delete(key);
      markDeleted(this.doc, "snippet", key);
    }, this.localOrigin);
    this.untrackSnippetKey(key);
    this.bump();
  }

  private trackSnippetKey(key: string, snippet: Snippet): void {
    this.untrackSnippetKey(key);
    const current = snippet.ref ?? "";
    this.keyToSnippetRef.set(key, current);
    this.snippetRefToKey.set(current, key);
  }

  /** Mirrors {@link untrackAssetKey} — see there for why the ownership check matters. */
  private untrackSnippetKey(key: string): string | undefined {
    const previous = this.keyToSnippetRef.get(key);
    this.keyToSnippetRef.delete(key);
    if (previous === undefined) return undefined;
    if (this.snippetRefToKey.get(previous) !== key) return undefined;
    this.snippetRefToKey.delete(previous);
    return previous;
  }

  /**
   * Mirror a locally created project exercise into the doc, synchronously,
   * as {@link localSnippetAdd} does a snippet.
   */
  localExerciseAdd(exercise: Exercise): void {
    if (!exercise.id) return;
    if (!this.acceptRef("exercise", exercise.id, exercise.ref, "localExerciseAdd")) return;
    const exercises = getExercisesMap(this.doc);
    this.doc.transact(() => {
      const existing = exercises.get(exercise.id as string);
      if (existing) {
        applyExerciseFields(existing, exercise);
        this.syncEntryText(existing, exercise.source);
      } else exercises.set(exercise.id as string, makeExerciseEntry(exercise));
      getDeletedMap(this.doc).delete(exercise.id as string);
    }, this.localOrigin);
    this.trackExerciseKey(exercise.id, exercise);
    this.bump();
  }

  /**
   * Mirror an edit to a exercise's fields. `previousRef` names the ref the
   * exercise had before this edit, when the edit renames it.
   */
  localExerciseUpdate(exercise: Exercise, previousRef?: string): void {
    const key =
      exercise.id ?? this.exerciseRefToKey.get(previousRef ?? exercise.ref ?? "");
    if (!key) return;
    if (
      exercise.ref !== undefined &&
      !this.acceptRef("exercise", key, exercise.ref, "localExerciseUpdate")
    ) {
      return;
    }
    const exercises = getExercisesMap(this.doc);
    this.doc.transact(() => {
      const entry = exercises.get(key);
      if (entry) {
        applyExerciseFields(entry, exercise);
        this.syncEntryText(entry, exercise.source);
      } else exercises.set(key, makeExerciseEntry(exercise));
    }, this.localOrigin);
    this.trackExerciseKey(key, exercise);
    this.bump();
  }

  localExerciseRemove(exercise: Exercise): void {
    const key = exercise.id ?? this.exerciseRefToKey.get(exercise.ref ?? "");
    if (!key) return;
    this.doc.transact(() => {
      getExercisesMap(this.doc).delete(key);
      markDeleted(this.doc, "exercise", key);
    }, this.localOrigin);
    this.untrackExerciseKey(key);
    this.bump();
  }

  private trackExerciseKey(key: string, exercise: Exercise): void {
    this.untrackExerciseKey(key);
    const current = exercise.ref;
    this.keyToExerciseRef.set(key, current);
    this.exerciseRefToKey.set(current, key);
  }

  /** Mirrors {@link untrackAssetKey} — see there for why the ownership check matters. */
  private untrackExerciseKey(key: string): string | undefined {
    const previous = this.keyToExerciseRef.get(key);
    this.keyToExerciseRef.delete(key);
    if (previous === undefined) return undefined;
    if (this.exerciseRefToKey.get(previous) !== key) return undefined;
    this.exerciseRefToKey.delete(previous);
    return previous;
  }

  /**
   * Mirror a locally created project file into the doc, as
   * {@link localSnippetAdd} does a snippet. A binary file is published once
   * the host has its bytes, as an asset is.
   */
  localFileAdd(file: ProjectFile): void {
    if (!file.id) return;
    if (!this.acceptRef("file", file.id, file.ref, "localFileAdd")) return;
    const files = getFilesMap(this.doc);
    this.doc.transact(() => {
      const existing = files.get(file.id as string);
      if (existing) {
        applyFileFields(existing, file);
        if (!file.binary) this.syncEntryText(existing, file.source);
      } else files.set(file.id as string, makeFileEntry(file));
      getDeletedMap(this.doc).delete(file.id as string);
    }, this.localOrigin);
    this.trackFileKey(file.id, file);
    this.bump();
  }

  /**
   * Mirror an edit to a file's fields. `previousRef` names the ref the
   * file had before this edit, when the edit renames it.
   */
  localFileUpdate(file: ProjectFile, previousRef?: string): void {
    const key =
      file.id ?? this.fileRefToKey.get(previousRef ?? file.ref ?? "");
    if (!key) return;
    if (
      file.ref !== undefined &&
      !this.acceptRef("file", key, file.ref, "localFileUpdate")
    ) {
      return;
    }
    const files = getFilesMap(this.doc);
    this.doc.transact(() => {
      const entry = files.get(key);
      if (entry) {
        applyFileFields(entry, file);
        if (!file.binary) this.syncEntryText(entry, file.source);
      } else files.set(key, makeFileEntry(file));
    }, this.localOrigin);
    this.trackFileKey(key, file);
    this.bump();
  }

  localFileRemove(file: ProjectFile): void {
    const key = file.id ?? this.fileRefToKey.get(file.ref ?? "");
    if (!key) return;
    this.doc.transact(() => {
      getFilesMap(this.doc).delete(key);
      markDeleted(this.doc, "file", key);
    }, this.localOrigin);
    this.untrackFileKey(key);
    this.bump();
  }

  private trackFileKey(key: string, file: ProjectFile): void {
    this.untrackFileKey(key);
    const current = file.ref;
    this.keyToFileRef.set(key, current);
    this.fileRefToKey.set(current, key);
  }

  /** Mirrors {@link untrackAssetKey} — see there for why the ownership check matters. */
  private untrackFileKey(key: string): string | undefined {
    const previous = this.keyToFileRef.get(key);
    this.keyToFileRef.delete(key);
    if (previous === undefined) return undefined;
    if (this.fileRefToKey.get(previous) !== key) return undefined;
    this.fileRefToKey.delete(previous);
    return previous;
  }

  localTitleChange(title: string): void {
    this.doc.transact(() => {
      getMetaMap(this.doc).set("title", title);
    }, this.localOrigin);
  }

  localLanguageChange(language: string): void {
    this.doc.transact(() => {
      getMetaMap(this.doc).set("language", language);
    }, this.localOrigin);
  }

  localDocinfoChange(docinfo: string, useCommonDocinfo?: boolean): void {
    this.doc.transact(() => {
      const meta = getMetaMap(this.doc);
      meta.set("docinfo", docinfo);
      if (useCommonDocinfo !== undefined) {
        meta.set("useCommonDocinfo", useCommonDocinfo);
      }
    }, this.localOrigin);
  }

  // ── doc → store ──────────────────────────────────────────────────────────

  private isLocal(transaction: Y.Transaction): boolean {
    return this.localOrigins.has(transaction.origin);
  }

  /**
   * One-time doc → store reconciliation at attach. The doc may already be
   * ahead of the records the store was seeded from (another client edited
   * between the host's data fetch and the doc sync), and updates may have been
   * applied before the observers registered. The doc wins. Store records the
   * doc lacks entirely are pushed *into* the doc when they carry a stable id —
   * key collisions are harmless since both writers would write the same
   * content and Y.Map converges per key.
   *
   * Assets follow the same rule, with one addition: an asset the doc *knows to
   * have been deleted* is dropped from the pool. The `projectAssets` prop is a
   * snapshot of the host taken before this client joined, so it can easily
   * still list an asset a peer removed minutes ago.
   */
  private reconcileFromDoc(): void {
    const state = this.store.getState();
    const divisions = getDivisionsMap(this.doc);

    divisions.forEach((entry, key) => {
      const read = entryToSnapshot(key, entry);
      // Two entries with one xml:id (see settleXmlId): the document may have
      // been holding the pair since before this client joined.
      const snapshot = { ...read, xmlId: this.settleXmlId(key, read.xmlId) };
      this.keyToXmlId.set(key, snapshot.xmlId);
      this.xmlIdToKey.set(snapshot.xmlId, key);
      const existing = state.divisions?.find((d) => d.xmlId === snapshot.xmlId);
      if (!existing) {
        state.addDivisionToPool(snapshotToRecord(snapshot));
      } else {
        if (existing.source !== snapshot.source) {
          state.setDivisionContent(snapshot.xmlId, snapshot.source);
        }
        if (
          snapshot.sourceFormat !== existing.sourceFormat ||
          (snapshot.title !== undefined && snapshot.title !== existing.title) ||
          (snapshot.type !== undefined && snapshot.type !== existing.type)
        ) {
          state.patchDivision(snapshot.xmlId, {
            sourceFormat: snapshot.sourceFormat,
            title: snapshot.title,
            type: snapshot.type,
          });
        }
      }
    });

    const deleted = getDeletedMap(this.doc);

    for (const division of [...(this.store.getState().divisions ?? [])]) {
      if (!division.id || this.xmlIdToKey.has(division.xmlId)) continue;
      // A division the doc knows was deleted must not be pushed back in: the
      // `divisions` prop is a snapshot of the host taken before this client
      // joined, so it can still list one a peer removed minutes ago.
      if (deleted.get(division.id) === "division") {
        state.removeDivisionFromPool(division.xmlId);
        continue;
      }
      this.localDivisionAdd(division);
    }

    const assets = getAssetsMap(this.doc);
    assets.forEach((entry, key) => {
      const snapshot = assetEntryToSnapshot(key, entry);
      this.trackAssetKey(key, snapshot);
      // Match the pool entry by record id, not by ref: a peer may have
      // renamed the ref since the prop we were seeded from was read, and
      // updating under the new ref alone would leave the old one behind as a
      // duplicate.
      const pooled = this.store
        .getState()
        .projectAssets?.find((a) => a.id === key);
      if (pooled && pooled.ref !== snapshot.ref) {
        state.renameAssetInPool(pooled.ref ?? "", snapshot);
      } else {
        state.updateAssetInPool(snapshot);
      }
    });

    for (const asset of [...(this.store.getState().projectAssets ?? [])]) {
      if (!asset.id) continue;
      if (deleted.get(asset.id) === "asset") state.removeAssetFromPool(asset);
      else if (!assets.has(asset.id)) this.localAssetAdd(asset);
    }

    const snippets = getSnippetsMap(this.doc);
    snippets.forEach((entry, key) => {
      const snapshot = snippetEntryToSnapshot(key, entry);
      this.trackSnippetKey(key, snapshot);
      const pooled = this.store
        .getState()
        .projectSnippets?.find((s) => s.id === key);
      if (pooled && pooled.ref !== snapshot.ref) {
        state.renameSnippetInPool(pooled.ref, snapshot);
      } else {
        state.updateSnippetInPool(snapshot);
      }
    });

    for (const snippet of [...(this.store.getState().projectSnippets ?? [])]) {
      if (!snippet.id) continue;
      if (deleted.get(snippet.id) === "snippet") {
        state.removeSnippetFromPool(snippet);
      } else if (!snippets.has(snippet.id)) {
        this.localSnippetAdd(snippet);
      }
    }

    const exercises = getExercisesMap(this.doc);
    exercises.forEach((entry, key) => {
      const snapshot = exerciseEntryToSnapshot(key, entry);
      this.trackExerciseKey(key, snapshot);
      const pooled = this.store
        .getState()
        .projectExercises?.find((s) => s.id === key);
      if (pooled && pooled.ref !== snapshot.ref) {
        state.renameExerciseInPool(pooled.ref, snapshot);
      } else {
        state.updateExerciseInPool(snapshot);
      }
    });

    for (const exercise of [...(this.store.getState().projectExercises ?? [])]) {
      if (!exercise.id) continue;
      if (deleted.get(exercise.id) === "exercise") {
        state.removeExerciseFromPool(exercise);
      } else if (!exercises.has(exercise.id)) {
        this.localExerciseAdd(exercise);
      }
    }

    const files = getFilesMap(this.doc);
    files.forEach((entry, key) => {
      const snapshot = fileEntryToSnapshot(key, entry);
      this.trackFileKey(key, snapshot);
      const pooled = this.store
        .getState()
        .projectFiles?.find((s) => s.id === key);
      if (pooled && pooled.ref !== snapshot.ref) {
        state.renameFileInPool(pooled.ref, snapshot);
      } else {
        state.updateFileInPool(snapshot);
      }
    });

    for (const file of [...(this.store.getState().projectFiles ?? [])]) {
      if (!file.id) continue;
      if (deleted.get(file.id) === "file") {
        state.removeFileFromPool(file);
      } else if (!files.has(file.id)) {
        this.localFileAdd(file);
      }
    }

    const meta = getMetaMap(this.doc);
    const title = meta.get("title");
    if (typeof title === "string" && title !== state.title) {
      state.setTitle(title);
    }
    const docinfo = meta.get("docinfo");
    const useCommon = meta.get("useCommonDocinfo");
    if (
      (typeof docinfo === "string" && docinfo !== state.docinfo) ||
      (typeof useCommon === "boolean" && useCommon !== state.useCommonDocinfo)
    ) {
      state.setDocinfo({
        docinfo: typeof docinfo === "string" ? docinfo : state.docinfo,
        commonDocinfo: state.commonDocinfo,
        useCommonDocinfo:
          typeof useCommon === "boolean" ? useCommon : state.useCommonDocinfo,
      });
    }
    const language = meta.get("language");
    if (typeof language === "string" && language !== state.language) {
      state.setLanguage(language);
    }
    this.bump();
  }

  private onDivisionsEvents = (
    events: Y.YEvent<any>[],
    transaction: Y.Transaction,
  ): void => {
    if (this.isLocal(transaction)) return;
    const state = this.store.getState();
    const divisions = getDivisionsMap(this.doc);
    let structureChanged = false;

    for (const event of events) {
      if (event.target === divisions) {
        // Top level: entries added/removed.
        event.changes.keys.forEach((change, key) => {
          if (change.action === "add") {
            const entry = divisions.get(key);
            if (!entry) return;
            const read = entryToSnapshot(key, entry);
            // A peer created a division under an xml:id one of ours already
            // holds: settle it now, so both stay visible (see settleXmlId).
            const snapshot = { ...read, xmlId: this.settleXmlId(key, read.xmlId) };
            this.keyToXmlId.set(key, snapshot.xmlId);
            this.xmlIdToKey.set(snapshot.xmlId, key);
            state.addDivisionToPool(snapshotToRecord(snapshot));
            structureChanged = true;
          } else if (change.action === "delete") {
            const xmlId = this.keyToXmlId.get(key);
            this.keyToXmlId.delete(key);
            if (xmlId === undefined) return;
            this.xmlIdToKey.delete(xmlId);
            // Also moves the editor off it if it was open (see the store).
            state.removeDivisionFromPool(xmlId);
            structureChanged = true;
          }
        });
      } else if (event.target instanceof Y.Text) {
        // A division's source text changed. Path is [entryKey, "source"].
        const key = String(event.path[0]);
        const xmlId = this.keyToXmlId.get(key);
        if (xmlId === undefined) continue;
        state.setDivisionContent(xmlId, event.target.toString());
      } else if (event.target instanceof Y.Map && event.path.length === 1) {
        // Record fields on one entry changed (rename, retype, format switch).
        const key = String(event.path[0]);
        const oldXmlId = this.keyToXmlId.get(key);
        const entry = divisions.get(key);
        if (oldXmlId === undefined || !entry) continue;
        const snapshot = entryToSnapshot(key, entry);
        const changes: DivisionChanges = {};
        event.changes.keys.forEach((_, field) => {
          if (field === "xmlId") changes.xmlId = snapshot.xmlId;
          if (field === "sourceFormat") changes.sourceFormat = snapshot.sourceFormat;
          if (field === "title" && snapshot.title !== undefined) {
            changes.title = snapshot.title;
          }
          if (field === "type" && snapshot.type !== undefined) {
            changes.type = snapshot.type;
          }
          if (field === "attrs") changes.attrs = snapshot.attrs ?? {};
        });
        if (Object.keys(changes).length === 0) continue;
        if (changes.xmlId != null && changes.xmlId !== oldXmlId) {
          // A peer renamed a division onto an xml:id another division holds.
          changes.xmlId = this.settleXmlId(key, changes.xmlId);
        }
        state.patchDivision(oldXmlId, changes);
        if (changes.xmlId != null && changes.xmlId !== oldXmlId) {
          this.keyToXmlId.set(key, changes.xmlId);
          this.xmlIdToKey.delete(oldXmlId);
          this.xmlIdToKey.set(changes.xmlId, key);
          // patchDivision has already moved an open division to its new id.
          structureChanged = true;
        }
      }
    }

    if (structureChanged) this.bump();
  };

  /**
   * Remote asset changes → the store's pool. The pool keys on ref while
   * the doc keys on record id, so a field change that moved `ref` has to be
   * replayed as a rename from the ref this bridge last saw for that key.
   */
  private onAssetsEvents = (
    events: Y.YEvent<any>[],
    transaction: Y.Transaction,
  ): void => {
    if (this.isLocal(transaction)) return;
    const state = this.store.getState();
    const assets = getAssetsMap(this.doc);
    // As for divisions, only a change to which text a ref names re-renders
    // the editor (see `bump`) — not every keystroke a peer types.
    let structureChanged = false;

    for (const event of events) {
      if (event.target === assets) {
        event.changes.keys.forEach((change, key) => {
          if (change.action === "delete") {
            // Undefined when this record no longer owns the ref — another
            // record took it over (Replace), and dropping that ref from the
            // pool now would remove the wrong asset.
            const previous = this.untrackAssetKey(key);
            if (previous === undefined) return;
            state.removeAssetFromPool({ id: key, ref: previous, title: "" });
            structureChanged = true;
            return;
          }
          const entry = assets.get(key);
          if (!entry) return;
          this.applyRemoteAsset(key, assetEntryToSnapshot(key, entry));
          structureChanged = true;
        });
      } else if (
        // Record fields on one entry (path [key]), or its source text
        // (path [key, "source"]) — either way the entry's snapshot is current.
        (event.target instanceof Y.Map && event.path.length === 1) ||
        event.target instanceof Y.Text
      ) {
        const key = String(event.path[0]);
        const entry = assets.get(key);
        if (!entry) continue;
        if (this.applyRemoteAsset(key, assetEntryToSnapshot(key, entry))) {
          structureChanged = true;
        }
      }
    }

    if (structureChanged) this.bump();
  };

  /** Returns whether the record's ref changed (or it is newly tracked). */
  private applyRemoteAsset(key: string, asset: Asset): boolean {
    const state = this.store.getState();
    const previous = this.keyToAssetRef.get(key);
    const current = asset.ref ?? "";
    // Rename only when this record still owns the ref it is moving away from;
    // otherwise the pool entry under that ref belongs to someone else.
    if (
      previous !== undefined &&
      previous !== current &&
      this.assetRefToKey.get(previous) === key
    ) {
      state.renameAssetInPool(previous, asset);
    } else {
      state.updateAssetInPool(asset);
    }
    this.trackAssetKey(key, asset);
    return previous !== current;
  }

  /** Mirrors {@link onAssetsEvents} — see there for the ref-keyed-pool reasoning. */
  private onSnippetsEvents = (
    events: Y.YEvent<any>[],
    transaction: Y.Transaction,
  ): void => {
    if (this.isLocal(transaction)) return;
    const state = this.store.getState();
    const snippets = getSnippetsMap(this.doc);
    let structureChanged = false;

    for (const event of events) {
      if (event.target === snippets) {
        event.changes.keys.forEach((change, key) => {
          if (change.action === "delete") {
            const previous = this.untrackSnippetKey(key);
            if (previous === undefined) return;
            state.removeSnippetFromPool({
              id: key,
              ref: previous,
              source: "",
              sourceFormat: "pretext",
            });
            structureChanged = true;
            return;
          }
          const entry = snippets.get(key);
          if (!entry) return;
          this.applyRemoteSnippet(key, snippetEntryToSnapshot(key, entry));
          structureChanged = true;
        });
      } else if (
        (event.target instanceof Y.Map && event.path.length === 1) ||
        event.target instanceof Y.Text
      ) {
        const key = String(event.path[0]);
        const entry = snippets.get(key);
        if (!entry) continue;
        if (this.applyRemoteSnippet(key, snippetEntryToSnapshot(key, entry))) {
          structureChanged = true;
        }
      }
    }

    if (structureChanged) this.bump();
  };

  /** Returns whether the record's ref changed (or it is newly tracked). */
  private applyRemoteSnippet(key: string, snippet: Snippet): boolean {
    const state = this.store.getState();
    const previous = this.keyToSnippetRef.get(key);
    const current = snippet.ref ?? "";
    if (
      previous !== undefined &&
      previous !== current &&
      this.snippetRefToKey.get(previous) === key
    ) {
      state.renameSnippetInPool(previous, snippet);
    } else {
      state.updateSnippetInPool(snippet);
    }
    this.trackSnippetKey(key, snippet);
    return previous !== current;
  }

  /** Mirrors {@link onAssetsEvents} — see there for the ref-keyed-pool reasoning. */
  private onExercisesEvents = (
    events: Y.YEvent<any>[],
    transaction: Y.Transaction,
  ): void => {
    if (this.isLocal(transaction)) return;
    const state = this.store.getState();
    const exercises = getExercisesMap(this.doc);
    let structureChanged = false;

    for (const event of events) {
      if (event.target === exercises) {
        event.changes.keys.forEach((change, key) => {
          if (change.action === "delete") {
            const previous = this.untrackExerciseKey(key);
            if (previous === undefined) return;
            state.removeExerciseFromPool({
              id: key,
              ref: previous,
              source: "",
            });
            structureChanged = true;
            return;
          }
          const entry = exercises.get(key);
          if (!entry) return;
          this.applyRemoteExercise(key, exerciseEntryToSnapshot(key, entry));
          structureChanged = true;
        });
      } else if (
        (event.target instanceof Y.Map && event.path.length === 1) ||
        event.target instanceof Y.Text
      ) {
        const key = String(event.path[0]);
        const entry = exercises.get(key);
        if (!entry) continue;
        if (this.applyRemoteExercise(key, exerciseEntryToSnapshot(key, entry))) {
          structureChanged = true;
        }
      }
    }

    if (structureChanged) this.bump();
  };

  /** Returns whether the record's ref changed (or it is newly tracked). */
  private applyRemoteExercise(key: string, exercise: Exercise): boolean {
    const state = this.store.getState();
    const previous = this.keyToExerciseRef.get(key);
    const current = exercise.ref;
    if (
      previous !== undefined &&
      previous !== current &&
      this.exerciseRefToKey.get(previous) === key
    ) {
      state.renameExerciseInPool(previous, exercise);
    } else {
      state.updateExerciseInPool(exercise);
    }
    this.trackExerciseKey(key, exercise);
    return previous !== current;
  }

  private onFilesEvents = (
    events: Y.YEvent<any>[],
    transaction: Y.Transaction,
  ): void => {
    if (this.isLocal(transaction)) return;
    const state = this.store.getState();
    const files = getFilesMap(this.doc);
    let structureChanged = false;

    for (const event of events) {
      if (event.target === files) {
        event.changes.keys.forEach((change, key) => {
          if (change.action === "delete") {
            const previous = this.untrackFileKey(key);
            if (previous === undefined) return;
            state.removeFileFromPool({
              id: key,
              ref: previous,
              path: "",
              source: "",
            });
            structureChanged = true;
            return;
          }
          const entry = files.get(key);
          if (!entry) return;
          this.applyRemoteFile(key, fileEntryToSnapshot(key, entry));
          structureChanged = true;
        });
      } else if (
        (event.target instanceof Y.Map && event.path.length === 1) ||
        event.target instanceof Y.Text
      ) {
        const key = String(event.path[0]);
        const entry = files.get(key);
        if (!entry) continue;
        if (this.applyRemoteFile(key, fileEntryToSnapshot(key, entry))) {
          structureChanged = true;
        }
      }
    }

    if (structureChanged) this.bump();
  };

  /** Returns whether the record's ref changed (or it is newly tracked). */
  private applyRemoteFile(key: string, file: ProjectFile): boolean {
    const state = this.store.getState();
    const previous = this.keyToFileRef.get(key);
    const current = file.ref;
    if (
      previous !== undefined &&
      previous !== current &&
      this.fileRefToKey.get(previous) === key
    ) {
      state.renameFileInPool(previous, file);
    } else {
      state.updateFileInPool(file);
    }
    this.trackFileKey(key, file);
    return previous !== current;
  }

  private onMetaEvent = (
    event: Y.YMapEvent<unknown>,
    transaction: Y.Transaction,
  ): void => {
    if (this.isLocal(transaction)) return;
    const state = this.store.getState();
    const meta = getMetaMap(this.doc);
    event.changes.keys.forEach((_, key) => {
      if (key === "title") {
        const title = meta.get("title");
        if (typeof title === "string") state.setTitle(title);
      } else if (key === "language") {
        const language = meta.get("language");
        if (typeof language === "string") state.setLanguage(language);
      } else if (key === "docinfo" || key === "useCommonDocinfo") {
        const docinfo = meta.get("docinfo");
        const useCommon = meta.get("useCommonDocinfo");
        const current = this.store.getState();
        current.setDocinfo({
          docinfo: typeof docinfo === "string" ? docinfo : current.docinfo,
          commonDocinfo: current.commonDocinfo,
          useCommonDocinfo:
            typeof useCommon === "boolean"
              ? useCommon
              : current.useCommonDocinfo,
        });
      }
    });
  };
}
