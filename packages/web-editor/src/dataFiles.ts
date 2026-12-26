/**
 * Data files: a spreadsheet readers download, a csv a program reads. Each is a
 * project file (see `interactives/files.ts`) kept in the folder `data/` of the
 * external directory, which is all that makes it one. Unlike an interactive's
 * files it is named by the document, so its `ref` is an ID the author chose
 * and it has a title. See `docs/data-files-plan.md`.
 *
 * This module also joins the files with where the document uses them, as
 * `snippetView.ts` does for snippets.
 */
import type { Exercise, ProjectFile, Snippet, SourceFormat } from "./types/editor";
import type { Division } from "./types/sections";
import { fileName, filePathInFolder, isTextFilePath } from "./interactives";
import { normalizeLineEndings } from "./lineEndings";
import { parseDataLinks } from "./sectionUtils";

/** The folder data files are in, with its trailing slash. */
export const DATA_FOLDER = "data/";

export const isDataFile = (file: Pick<ProjectFile, "path"> | undefined | null): boolean =>
  !!file?.path.startsWith(DATA_FOLDER);

/** What a data file is called in lists and in the document: its title, or its file name. */
export const dataFileTitle = (file: Pick<ProjectFile, "path" | "title">): string =>
  file.title?.trim() || fileName(file.path);

/** Where a data file named `name` is kept; empty when nothing of the name is usable. */
export const dataFilePath = (name: string): string => filePathInFolder(DATA_FOLDER, name);

/** The largest file the form takes. The host has the same limit. */
export const MAX_DATA_FILE_BYTES = 10 * 1024 * 1024;
/** The most text a file may hold and still be edited here. The host has the same limit. */
export const MAX_DATA_TEXT_BYTES = 1024 * 1024;

/**
 * What to store for a chosen file: its text, when it is a text file that can be
 * edited here, or else the file as it is. One that is not UTF-8 is kept as it
 * is: decoding it as though it were would change its contents for good.
 */
export async function dataFileContent(file: File): Promise<string | File> {
  if (!isTextFilePath(file.name) || file.size > MAX_DATA_TEXT_BYTES) return file;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return file;
  }
  return text.includes("\u0000") ? file : normalizeLineEndings(text);
}

/** Everything in a project a link to a data file may be written in. */
export interface DataLinkSources {
  divisions?: readonly Division[];
  snippets?: readonly Snippet[];
  exercises?: readonly Exercise[];
}

/** One record's text, with what it takes to put it back. */
export interface DataLinkSource {
  kind: "division" | "snippet" | "exercise";
  ref: string;
  source: string;
  sourceFormat: SourceFormat;
}

/**
 * The records whose text is markup, in document-pool order. A raw snippet and a
 * Doenet activity are text to the document, so nothing in one is a placeholder.
 */
export function dataLinkSources({ divisions, snippets, exercises }: DataLinkSources): DataLinkSource[] {
  return [
    ...(divisions ?? []).map((d) => ({
      kind: "division" as const, ref: d.xmlId, source: d.source ?? "", sourceFormat: d.sourceFormat,
    })),
    ...(snippets ?? []).flatMap((s) =>
      s.sourceFormat === "raw"
        ? []
        : [{ kind: "snippet" as const, ref: s.ref, source: s.source ?? "", sourceFormat: s.sourceFormat }],
    ),
    ...(exercises ?? []).flatMap((e) =>
      e.sourceFormat === "doenetml"
        ? []
        : [{ kind: "exercise" as const, ref: e.ref, source: e.source ?? "", sourceFormat: "pretext" as const }],
    ),
  ];
}

/** `linked` and `unused` are files the project has; `unlinked` is a ref that names none. */
export type DataFileStatus = "linked" | "unlinked" | "unused";

export interface DataFileRow {
  ref: string;
  file?: ProjectFile;
  /** Whether the document uses it, by a placeholder or by its path. */
  inDocument: boolean;
  status: DataFileStatus;
}

/**
 * The project's data files and every link to one, in a stable order: links in
 * document order, then the files nothing links to. PreTeXt typed by hand names
 * a file by its path (`source="data/budget.xlsx"`), and that counts as use.
 */
export function buildDataFileView(
  project: DataLinkSources,
  files: readonly ProjectFile[] | undefined,
): DataFileRow[] {
  const dataFiles = (files ?? []).filter(isDataFile);
  const sources = dataLinkSources(project);
  const linked = new Set(sources.flatMap((s) => parseDataLinks(s.source, s.sourceFormat).map((l) => l.ref)));

  const rows = Array.from(linked, (ref): DataFileRow => {
    const file = dataFiles.find((f) => f.ref === ref);
    return { ref, file, inDocument: true, status: file ? "linked" : "unlinked" };
  });
  for (const file of dataFiles) {
    if (linked.has(file.ref)) continue;
    const inDocument = sources.some((s) => s.source.includes(file.path));
    rows.push({ ref: file.ref, file, inDocument, status: inDocument ? "linked" : "unused" });
  }
  return rows;
}
