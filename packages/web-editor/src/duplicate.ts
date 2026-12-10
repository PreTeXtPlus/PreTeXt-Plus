/**
 * Duplicating a record: a new division, snippet, exercise or asset that starts
 * as a copy of an existing one, under a ref and title the author chooses (see
 * `create/DuplicateForm.tsx`). The pure parts live here; the host requests and
 * pool writes are `handleDuplicate` in `Editors.tsx`.
 */
import { dedupeXmlIds, type XmlIdRename } from "@pretextbook/import";
import type { Asset, Exercise, ProjectFile } from "./types/editor";
import type { Division } from "./types/sections";
import { generatorFor } from "./generators";
import { isMatterDivisionType, parseDivisionRefEntries } from "./sectionUtils";
import { attrsWithFileMoved, filesOfInteractive, interactiveFolder, isAuthoredInteractive } from "./interactives";

/**
 * Which kinds of record the host can duplicate — each needs the host's
 * creation hook for its kind, and most an update hook to give the new record
 * its source. An asset counts three ways because each is created differently:
 * a file asset re-uploads the original's bytes, an authored one is created
 * empty, a generated one is created in its generator's format. An
 * interactive's uploaded file (`uploadedFile`) is copied as a file asset is:
 * its bytes fetched from its URL and uploaded again.
 */
export interface DuplicateSupport {
  division: boolean;
  snippet: boolean;
  exercise: boolean;
  fileAsset: boolean;
  authoredAsset: boolean;
  generatedAsset: boolean;
  uploadedFile: boolean;
}

export const NO_DUPLICATE_SUPPORT: DuplicateSupport = {
  division: false,
  snippet: false,
  exercise: false,
  fileAsset: false,
  authoredAsset: false,
  generatedAsset: false,
  uploadedFile: false,
};

/** Whether `asset` can be duplicated, by how an asset of its kind is created. */
export function canDuplicateAsset(asset: Asset, support: DuplicateSupport): boolean {
  if (!asset.ref) return false;
  if (generatorFor(asset.sourceFormat)) return support.generatedAsset;
  // A file asset's copy is made from its bytes, fetched from its URL.
  if (asset.isFile) return support.fileAsset && !!asset.url;
  return support.authoredAsset;
}

/**
 * Whether an exercise-pool record can be duplicated. An interactive's copy
 * gets a copy of every file in its folder, so one holding an upload needs a
 * host that can copy uploads.
 */
export function canDuplicateExercise(
  exercise: Exercise,
  files: readonly ProjectFile[] | undefined,
  support: DuplicateSupport,
): boolean {
  if (!support.exercise) return false;
  if (!isAuthoredInteractive(exercise) || support.uploadedFile) return true;
  return !filesOfInteractive(exercise.ref, files).some((file) => file.binary);
}

/**
 * Whether `division` can be duplicated: not the root, and holding no child
 * divisions. A child is placed by a `<plus:* ref/>` in its parent's body, so
 * a copied body would place every child a second time, under the same ids —
 * copying a whole subtree is a different operation. A commented-out child
 * counts too: uncommenting it in the copy would do the same. Nor front or
 * back matter, of which a document has one.
 */
export function canDuplicateDivision(division: Division, isRoot: boolean): boolean {
  if (isRoot || isMatterDivisionType(division.type)) return false;
  return parseDivisionRefEntries(division.source, division.sourceFormat).length === 0;
}

/** The title a copy is offered: the original's, marked as a copy. */
export function copyTitle(title: string | undefined): string {
  const trimmed = (title ?? "").trim();
  return trimmed ? `${trimmed} (copy)` : "";
}

export interface CopiedSource {
  source: string;
  /** The `xml:id`s inside the source renamed to keep them unique. */
  renamed: XmlIdRename[];
}

/**
 * The source a copy starts with. A PreTeXt source may name things inside it
 * (`<task xml:id>`, a labelled equation) and a copy would repeat every one of
 * those names, which PreTeXt reports once both are in the document — so those
 * the project already uses are renamed, with the cross-references inside the
 * copy that point at them (the same pass the Import dialog makes). Other
 * formats are copied as they are: a generator's source is its own vocabulary,
 * and LaTeX and Markdown name things in syntax this pass doesn't read.
 *
 * `format` is the record's source format; `undefined` is PreTeXt, as it is for
 * an asset or exercise that predates the field.
 */
export function copySource(
  source: string,
  format: string | undefined,
  takenIds: ReadonlySet<string>,
  newRef: string,
): CopiedSource {
  if ((format ?? "pretext") !== "pretext" || !source.includes("xml:id")) {
    return { source, renamed: [] };
  }
  const result = dedupeXmlIds(source, {
    takenIds: new Set([...takenIds, newRef]),
    fragmentRef: newRef,
  });
  return { source: result.source, renamed: result.renamed };
}

const XML_ID = /\bxml:id\s*=\s*(["'])([^"']+)\1/g;

/**
 * Every name a new `xml:id` must avoid: every record's ref, and every
 * `xml:id` written inside any record's source.
 */
export function projectXmlIds(pools: {
  divisions?: readonly Division[] | null;
  projectAssets?: readonly Asset[] | null;
  projectSnippets?: readonly { ref: string; source: string }[] | null;
  projectExercises?: readonly { ref: string; source: string }[] | null;
}): Set<string> {
  const ids = new Set<string>();
  const add = (ref: string | undefined, source: string | undefined) => {
    if (ref) ids.add(ref);
    for (const match of (source ?? "").matchAll(XML_ID)) ids.add(match[2]);
  };
  for (const d of pools.divisions ?? []) add(d.xmlId, d.source);
  for (const a of pools.projectAssets ?? []) add(a.ref, a.source);
  for (const s of pools.projectSnippets ?? []) add(s.ref, s.source);
  for (const e of pools.projectExercises ?? []) add(e.ref, e.source);
  return ids;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `text` with each `from` replaced by its `to`, wherever it stands as a whole
 * name: not inside a longer id or path (`dots-canvas` is not touched in
 * `dots-canvas-2` or `my-dots-canvas`). Every name is replaced in one pass, so
 * a `to` is never itself renamed again.
 */
export function renameInText(text: string, renames: readonly XmlIdRename[]): string {
  const map = new Map(renames.filter((r) => r.from && r.from !== r.to).map((r) => [r.from, r.to]));
  if (map.size === 0) return text;
  const names = [...map.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  const pattern = new RegExp(`(?<![\\w/-])(?:${names.join("|")})(?![\\w-])`, "g");
  return text.replace(pattern, (name) => map.get(name) ?? name);
}

/** One file of an interactive's copy: the original, and where its copy goes. */
export interface CopiedFile {
  original: ProjectFile;
  path: string;
  /** A text file's text, with the names it uses updated; none for an upload. */
  source?: string;
}

export interface InteractiveCopy {
  source: string;
  attrs: Record<string, string>;
  files: CopiedFile[];
}

/**
 * What an authored interactive's copy is made of, besides its title and ref.
 * Every file in the original's folder is copied into the copy's, and whatever
 * named those files follows: the attributes (`source`, `css`, `preview`), the
 * body, and the text of the copied files. The ids `copySource` renamed in the
 * body are renamed in that text too, since a script finds its slate by id.
 * A file outside the folder (a library several interactives share) is not
 * copied, and the copy goes on naming it.
 *
 * `source` is the body `copySource` returned; `renamed` is what it renamed.
 */
export function copyInteractive(
  original: Exercise,
  source: string,
  renamed: readonly XmlIdRename[],
  newRef: string,
  projectFiles: readonly ProjectFile[] | undefined,
): InteractiveCopy {
  const from = interactiveFolder(original.ref);
  const moves = filesOfInteractive(original.ref, projectFiles).map((file) => ({
    file,
    path: `${interactiveFolder(newRef)}${file.path.slice(from.length)}`,
  }));
  let attrs: Record<string, string> = { ...(original.attrs ?? {}) };
  for (const move of moves) attrs = attrsWithFileMoved(attrs, move.file.path, move.path);
  const pathRenames = moves.map((move) => ({ from: move.file.path, to: move.path }));
  const textRenames = [...renamed, ...pathRenames];
  return {
    source: renameInText(source, pathRenames),
    attrs,
    files: moves.map(({ file, path }) => ({
      original: file,
      path,
      ...(!file.binary && { source: renameInText(file.source ?? "", textRenames) }),
    })),
  };
}
