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
import type { Asset, Exercise, ProjectFile, Snippet, SourceFormat } from "./types/editor";
import type { Division } from "./types/sections";
import { assetsUsingFile, DATA_FOLDER, diagramFileName, filesUsedInPretext, isDataFile } from "./diagramFiles";
import { fileName, filePathInFolder, isTextFilePath } from "./interactives";
import { normalizeLineEndings } from "./lineEndings";
import { parseDataFileRefs, parsePlacements, qualifiedIdentifier, type DataFileTag } from "./sectionUtils";

export { DATA_FOLDER, isDataFile };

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

/** Everything in a project a data file may be named in. */
export interface DataFileSources {
  divisions?: readonly Division[];
  snippets?: readonly Snippet[];
  exercises?: readonly Exercise[];
  /** An image's source has no placeholders, but a diagram reads a file by its name. */
  assets?: readonly Asset[];
}

/** One record's text, with what it takes to put it back. */
export interface DataFileSource {
  kind: "division" | "snippet" | "exercise";
  ref: string;
  source: string;
  sourceFormat: SourceFormat;
}

/**
 * The records whose text is markup, in document-pool order. A raw snippet and a
 * Doenet activity are text to the document, so nothing in one is a placeholder.
 */
export function dataFileSources({ divisions, snippets, exercises }: DataFileSources): DataFileSource[] {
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

/** Every placement of a data file's text for a program: the file, and the instance it names. */
export function dataTextPlacements(sources: readonly DataFileSource[]): { ref: string; instance?: string }[] {
  return sources.flatMap(({ source, sourceFormat }) =>
    source.includes("datafile")
      ? parsePlacements(source, sourceFormat).filter((p) => p.tag === "datafile")
      : [],
  );
}

/** The ID a placement of a data file's text has in the document, which a program's `add-files` names. */
export const dataTextId = ({ ref, instance }: { ref: string; instance?: string }): string =>
  instance ? qualifiedIdentifier(ref, instance) : ref;

/**
 * A function from the project's files to the data files assembly needs, which
 * returns the array it returned before for as long as nothing in it changed.
 * The document takes a file's text only where one of `placed` puts it, so the
 * others come without theirs, and typing in one, or in an interactive's
 * script, does not assemble the whole project again.
 */
export function createAssemblyFiles(): (
  files: readonly ProjectFile[] | undefined,
  placed: ReadonlySet<string>,
) => ProjectFile[] {
  let last: ProjectFile[] = [];
  return (files, placed) => {
    const next = (files ?? []).filter(isDataFile).map(({ ref, title, path, binary, source }) => ({
      ref, title, path, binary, source: placed.has(ref) && !binary ? source : "",
    }));
    const same =
      next.length === last.length &&
      next.every((file, i) => {
        const was = last[i];
        return (
          file.ref === was.ref && file.title === was.title && file.path === was.path &&
          file.binary === was.binary && file.source === was.source
        );
      });
    if (!same) last = next;
    return last;
  };
}

/** `linked` and `unused` are files the project has; `unlinked` is a ref that names none. */
export type DataFileStatus = "linked" | "unlinked" | "unused";

/** What a file is used for: what a placeholder says, or `diagram`, whose source names it itself. */
export type DataFileUse = DataFileTag | "diagram";

export interface DataFileRow {
  ref: string;
  file?: ProjectFile;
  /** Whether the document or an image uses it, by a placeholder, its path or its name. */
  inDocument: boolean;
  /** What it is used for, each once. */
  usedAs: DataFileUse[];
  /** The images whose source names it. */
  usedByAssets: Asset[];
  status: DataFileStatus;
}

/**
 * The project's data files and every ref that names one, in a stable order:
 * what the document uses, in document order, then the files it does not.
 * PreTeXt typed by hand names a file by its path (`source="data/budget.xlsx"`),
 * and that counts as use, as does a diagram that reads it.
 */
export function buildDataFileView(
  project: DataFileSources,
  files: readonly ProjectFile[] | undefined,
): DataFileRow[] {
  const dataFiles = (files ?? []).filter(isDataFile);
  const sources = dataFileSources(project);
  const linked = new Map<string, DataFileTag[]>();
  for (const { source, sourceFormat } of sources) {
    for (const { ref, tag } of parseDataFileRefs(source, sourceFormat)) {
      const tags = linked.get(ref) ?? [];
      linked.set(ref, tags.includes(tag) ? tags : [...tags, tag]);
    }
  }

  const inFigures = new Set(
    sources.flatMap((s) => (s.sourceFormat === "pretext" ? filesUsedInPretext(s.source) : [])),
  );
  const byDiagrams = (file: ProjectFile) => {
    const usedByAssets = assetsUsingFile(project.assets, file);
    const isPlotted = usedByAssets.length > 0 || inFigures.has(diagramFileName(file));
    return { usedByAssets, tags: isPlotted ? ["diagram" as const] : [] };
  };

  const rows = Array.from(linked, ([ref, tags]): DataFileRow => {
    const file = dataFiles.find((f) => f.ref === ref);
    if (!file) return { ref, inDocument: true, usedAs: tags, usedByAssets: [], status: "unlinked" };
    const diagrams = byDiagrams(file);
    return {
      ref, file, inDocument: true, usedAs: [...tags, ...diagrams.tags], usedByAssets: diagrams.usedByAssets,
      status: "linked",
    };
  });
  for (const file of dataFiles) {
    if (linked.has(file.ref)) continue;
    const { usedByAssets, tags } = byDiagrams(file);
    const inDocument = tags.length > 0 || sources.some((s) => s.source.includes(file.path));
    rows.push({
      ref: file.ref, file, inDocument, usedAs: tags, usedByAssets, status: inDocument ? "linked" : "unused",
    });
  }
  return rows;
}
