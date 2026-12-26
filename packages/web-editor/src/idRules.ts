import type { Asset, Exercise, ProjectFile, Snippet } from "./types/editor";
import type { Division } from "./types/sections";

/**
 * Every ref in the project, plus the reserved ones. Refs are one namespace across divisions, assets,
 * snippets and exercises — the project's records all resolve `<plus:* ref/>`
 * placeholders against it — so a ref, new or renamed, must avoid all of these.
 * A file's ref is in it too: nothing places a file, but the host keeps one
 * namespace for every record.
 */
/**
 * Refs no record may take, in any project: `pretext-plus` names the folder of
 * the build's external directory the host serves its own files from (the
 * PreTeXt.Plus footer's icon), which an interactive's file folder of that name
 * would collide with. The host's REF_REGEX refuses the same list.
 */
export const RESERVED_REFS: ReadonlySet<string> = new Set(["pretext-plus"]);

/**
 * A ref no new interactive may take: its files are kept in a folder named for
 * it, and this one holds the project's data files (`src/dataFiles.ts`). Any
 * other record may have it, and an interactive that already does keeps it.
 */
export const DATA_FOLDER_REF = "data";

export function projectRefs(pools: {
  divisions?: Division[] | null;
  projectAssets?: Asset[] | null;
  projectSnippets?: Snippet[] | null;
  projectExercises?: Exercise[] | null;
  projectFiles?: ProjectFile[] | null;
}): Set<string> {
  return new Set<string>([
    ...RESERVED_REFS,
    ...(pools.divisions ?? []).map((d) => d.xmlId),
    ...(pools.projectAssets ?? []).flatMap((a) => (a.ref ? [a.ref] : [])),
    ...(pools.projectSnippets ?? []).map((s) => s.ref),
    ...(pools.projectExercises ?? []).map((e) => e.ref),
    ...(pools.projectFiles ?? []).map((f) => f.ref),
  ]);
}

// What the author is told about an ID they typed, worded the same in every
// form and settings drawer.
export const ID_REQUIRED_MESSAGE = "ID can't be empty.";
export const idTakenMessage = (id: string) =>
  RESERVED_REFS.has(id)
    ? `"${id}" is reserved by PreTeXt.Plus. Choose a different ID.`
    : `"${id}" is already used in this project. Choose a different ID.`;
/** {@link idTakenMessage}, for an interactive's ID (see {@link DATA_FOLDER_REF}). */
export const interactiveIdTakenMessage = (id: string) =>
  id === DATA_FOLDER_REF
    ? `An interactive can't have the ID "${id}", because data files are kept in a folder with that name. Choose a different ID.`
    : idTakenMessage(id);
