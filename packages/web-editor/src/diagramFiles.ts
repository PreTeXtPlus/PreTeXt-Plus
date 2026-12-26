/**
 * Data files and the pictures made from them: a PreFigure diagram's
 * `<read filename="iris.csv"/>` plots a file of the project's `data/` folder.
 *
 * How a source names a file is its generator's business (`AssetGenerator.dataFiles`);
 * this joins that with the project's files and assets. It is apart from
 * `dataFiles.ts`, which is about the document's own placeholders, because
 * assembly (`sectionUtils.ts`) needs it and that module is built on assembly's.
 */
import type { Asset, ProjectFile } from "./types/editor";
import { generatorFor, generators, type DiagramFile } from "./generators";

/** The folder data files are in, with its trailing slash. */
export const DATA_FOLDER = "data/";

export const isDataFile = (file: Pick<ProjectFile, "path"> | undefined | null): boolean =>
  !!file?.path.startsWith(DATA_FOLDER);

/** A data file's name in the data directory, which is what a diagram calls it: `iris.csv`. */
export const diagramFileName = (file: Pick<ProjectFile, "path">): string => file.path.slice(DATA_FOLDER.length);

/** The project's data files as a generator is given them. */
export const diagramFiles = (files: readonly ProjectFile[] | undefined): DiagramFile[] =>
  (files ?? []).filter(isDataFile).map((file) => ({
    name: diagramFileName(file),
    ...(file.binary ? {} : { text: file.source }),
    ...(file.digest ? { digest: file.digest } : {}),
  }));

/** The generators whose source can name a data file. */
const readers = Object.values(generators).flatMap((g) =>
  g.dataFiles ? [{ id: g.id, element: g.element, ...g.dataFiles }] : [],
);

/**
 * How a diagram reads a file, for an author to copy: the label of the generator
 * whose source it goes in, and what to write there.
 */
export function readInDiagram(file: Pick<ProjectFile, "path" | "source">): { label: string; code: string } | undefined {
  const reader = Object.values(generators).find((g) => g.dataFiles);
  const code = reader?.dataFiles?.code(diagramFileName(file), file.source);
  return reader && code ? { label: reader.label, code } : undefined;
}

/** An image's source with what reads the file written into it; undefined when it has nowhere to go. */
export const addFileToAsset = (
  asset: Pick<Asset, "source" | "sourceFormat">,
  file: Pick<ProjectFile, "path" | "source">,
): string | undefined =>
  generatorFor(asset.sourceFormat)?.dataFiles?.add(asset.source ?? "", diagramFileName(file), file.source);

/** The data files an image's source names, by name; none for one no generator draws. */
export const filesUsedBy = (asset: Pick<Asset, "source" | "sourceFormat">): string[] =>
  generatorFor(asset.sourceFormat)?.dataFiles?.used(asset.source ?? "") ?? [];

/** The images whose source names a file. */
export const assetsUsingFile = (assets: readonly Asset[] | undefined, file: Pick<ProjectFile, "path">): Asset[] =>
  (assets ?? []).filter((asset) => filesUsedBy(asset).includes(diagramFileName(file)));

/** An image's source, naming `to` wherever it named the file `from`. */
export const renameFileInAsset = (asset: Pick<Asset, "source" | "sourceFormat">, from: string, to: string): string =>
  generatorFor(asset.sourceFormat)?.dataFiles?.rename(asset.source ?? "", from, to) ?? asset.source ?? "";

/**
 * `xml` with each figure of `reader`'s that is written out in it changed by
 * `change`. Only there: outside one, `<image source>` is PreTeXt's own.
 */
function changeFigures(
  xml: string,
  { element }: { element: string },
  change: (figure: string) => string,
): string {
  if (!xml.includes(`<${element}`)) return xml;
  const figure = new RegExp(
    `<!--[\\s\\S]*?-->|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<(${element})(?=[\\s>])[\\s\\S]*?</${element}>`,
    "g",
  );
  return xml.replace(figure, (match, isFigure?: string) => (isFigure ? change(match) : match));
}

/** The data files named in the figures written out in a piece of PreTeXt, by name. */
export function filesUsedInPretext(source: string): string[] {
  const names = new Set<string>();
  for (const reader of readers) {
    changeFigures(source, reader, (figure) => {
      reader.used(figure).forEach((name) => names.add(name));
      return figure;
    });
  }
  return [...names];
}

/** A piece of PreTeXt whose figures name `to` wherever they named the file `from`. */
export const renameFileInPretext = (source: string, from: string, to: string): string =>
  readers.reduce((text, g) => changeFigures(text, g, (figure) => g.rename(figure, from, to)), source);

/**
 * Assembled PreTeXt with a note, in each figure that uses a data file, of what is in that
 * file, so that a build notices when it changes (`GeneratorDataFiles.note`). Only a
 * host that gives its files a `digest` gets notes: the document a preview
 * shows has no need of any. `path` is where a multi-file project keeps `xml`; a
 * figure's own file is in the folder named for its generator.
 */
export function noteDiagramFiles(xml: string, files: readonly ProjectFile[], path = ""): string {
  const noted = diagramFiles(files).filter((file) => file.digest);
  if (noted.length === 0) return xml;
  return readers.reduce(
    (text, g) =>
      path.startsWith(`${g.id}/`) ? g.note(text, noted) : changeFigures(text, g, (figure) => g.note(figure, noted)),
    xml,
  );
}
