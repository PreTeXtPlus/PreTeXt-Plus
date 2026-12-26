/**
 * The project's data files as a PreFigure source names them. A diagram's
 * `<read filename="iris.csv" name="iris"/>` reads a file of the data directory
 * into the variable `iris`, and its `<image source="photo.png"/>` draws one, so a
 * name here is a file's path *inside* `data/` (`src/dataFiles.ts`).
 *
 * Everything here works on the text of a source with regular expressions, so
 * that one that is half typed, or not well formed, still says what it reads.
 */
import { escapeAttribute, unescapeAttribute } from "../../xmlUtils";
import type { DiagramFile, GeneratorDataFiles } from "../types";

/** A start tag: quoted values may hold a `>`. */
const TAG_BODY = `(?:[^>"']|"[^"]*"|'[^']*')*`;
/** What a scan steps over, so that an example or a commented-out line is not read. */
const INERT = "<!--[\\s\\S]*?-->|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>";

/**
 * The files a source reads, by name, each once, in the order they are first
 * read. They are part of what a picture is made from, so Rails finds them too, with
 * the same expressions (`Content::GeneratedAssetBehavior#data_file_names`):
 * change one and the other.
 */
const READ_TAG = new RegExp(`<read(?=[\\s/>])${TAG_BODY}>`, "g");
const FILENAME = /\sfilename\s*=\s*(?:"([^"]*)"|'([^']*)')/;

export function readFileNames(source: string): string[] {
  const names = Array.from(source.replace(/<!--[\s\S]*?-->/g, "").matchAll(READ_TAG), ([tag]) => {
    const match = FILENAME.exec(tag);
    return match?.[1] ?? match?.[2] ?? "";
  });
  return [...new Set(names.filter(Boolean))];
}

/** One element of a source that names a data file, and where its start tag is. */
export interface DataFileElement {
  element: "read" | "image";
  /** The start tag as written. */
  tag: string;
  index: number;
  /** The file it names; empty when it names none. */
  name: string;
}

const NAMING_TAG = `<(read|image)(?=[\\s/>])${TAG_BODY}>`;
const NAME_ATTRIBUTE = { read: "filename", image: "source" } as const;

/** The value of an attribute of a start tag, as XML reads it; undefined when it has none. */
export function tagAttribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  const raw = match?.[1] ?? match?.[2];
  // A tab or a line break typed in a value is a space; one written `&#9;` is itself.
  return raw === undefined ? undefined : unescapeAttribute(raw.replace(/[\t\n\r]/g, " "));
}

/** Every element of a source that names a data file, in order, outside comments and CDATA. */
export function dataFileElements(source: string): DataFileElement[] {
  return Array.from(source.matchAll(new RegExp(`${INERT}|${NAMING_TAG}`, "g"))).flatMap((m) => {
    if (!m[1]) return [];
    const element = m[1] as DataFileElement["element"];
    return [{ element, tag: m[0], index: m.index, name: tagAttribute(m[0], NAME_ATTRIBUTE[element]) ?? "" }];
  });
}

/** Every data file a source uses: what it reads, and the pictures it draws. */
const usedFileNames = (source: string): string[] => [
  ...new Set(dataFileElements(source).map((e) => e.name).filter(Boolean)),
];

/** `source` naming the file `to` wherever it named `from`, in a commented-out line too. */
function renameFile(source: string, from: string, to: string): string {
  return source.replace(new RegExp(NAMING_TAG, "g"), (tag, element: DataFileElement["element"]) => {
    const attribute = NAME_ATTRIBUTE[element];
    if (tagAttribute(tag, attribute) !== from) return tag;
    return tag.replace(
      new RegExp(`(\\s${attribute}\\s*=\\s*)(?:"[^"]*"|'[^']*')`),
      (_, before: string) => `${before}"${escapeAttribute(to)}"`,
    );
  });
}

/**
 * Names a variable must not take. PreFigure keeps an author's variables beside
 * its own functions and modules, so a table called `math` would break every
 * expression after it.
 */
const RESERVED_NAMES: ReadonlySet<string> = new Set(
  (
    // Its functions (`prefig/core/math_utilities.py`, and Python's `math`) and constants.
    "sin cos tan asin acos atan atan2 sinh cosh tanh asinh acosh atanh exp expm1 log log1p log2 log10 sqrt cbrt " +
    "floor ceil degrees radians factorial comb perm fabs fmod frexp ldexp modf hypot dist copysign trunc isclose " +
    "isfinite isinf isnan isqrt gcd lcm pow prod remainder gamma lgamma erf erfc fsum sumprod ulp nextafter exp2 fma " +
    "max min round abs ln sec csc cot dot distance length normalize midpoint angle roll choose append " +
    "chi_oo chi_oc chi_co chi_cc rotate deriv grad zip_lists evaluate_bezier eulers_method filter proj_2d " +
    "line_intersection line_line intersect solve delta perp_bisector perp_through parallel_through median foot " +
    "altitude angle_bisector ex_angle_bisector angle_n_sect centroid circumcenter orthocenter incenter excenter " +
    "inradius circumradius exradius circumcircle incircle excircle line_circle circle_circle e pi tau inf nan bbox " +
    // What its evaluator is written with (`prefig/core/user_namespace.py`).
    "np ast math logging logger math_utilities calculus functions variables define derivative evaluate validate " +
    "validate_node valid_eval transform_eval retrieve enter_namespace enter_function " +
    // Python's own.
    "and as assert async await break class continue def del elif else except finally for from global if import in is " +
    "lambda nonlocal not or pass raise return try while with yield True False None"
  ).split(/\s+/),
);

/** The variable a file's table is given: its name without the ending, as an expression can say it. */
export function tableName(fileName: string): string {
  const stem = fileName.slice(fileName.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "");
  const name = stem.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!name) return "data";
  if (/^\d/.test(name)) return `data_${name}`;
  return RESERVED_NAMES.has(name) ? `${name}_data` : name;
}

/**
 * The `<read>` for a file. PreFigure takes a comma for the separator and an
 * apostrophe for the quotation mark unless told otherwise, so a file whose first
 * line shows it is written another way is read with the attributes that say so.
 */
function readElement(name: string, text = "", variable = tableName(name)): string {
  // The separator is whichever the first line has most of, outside quotation marks.
  const header = text.slice(0, text.search(/\n|$/)).replace(/"[^"]*"/g, "");
  const count = (c: string) => header.split(c).length;
  const separator = [",", "\t", ";", "|"].reduce((best, c) => (count(c) > count(best) ? c : best));
  const attributes = [`filename="${escapeAttribute(name)}"`, `name="${variable}"`];
  if (separator !== ",") attributes.push(`delimiter="${separator === "\t" ? "&#9;" : separator}"`);
  if (text.split("\n").some((line) => line.split(separator).some((cell) => cell.startsWith('"')))) {
    attributes.push(`quotechar='"'`);
  }
  return `<read ${attributes.join(" ")}/>`;
}

/**
 * `source` with a `<read>` of the file: after the last one it has, or else
 * first in the `<diagram>`, since a variable has to be there before what uses
 * it. Undefined when the source has no `<diagram>` to put it in.
 */
function addRead(source: string, name: string, text?: string): string | undefined {
  const reads = dataFileElements(source).filter((e) => e.element === "read" && e.tag.endsWith("/>"));
  const after = reads[reads.length - 1] ?? diagramTag(source);
  if (!after) return undefined;

  const taken = new Set(reads.map((e) => tagAttribute(e.tag, "name")));
  const base = tableName(name);
  let variable = base;
  for (let n = 2; taken.has(variable); n++) variable = `${base}_${n}`;

  const end = after.index + after.tag.length;
  const rest = source.slice(end);
  const ownIndent = /[ \t]*$/.exec(source.slice(0, after.index))?.[0] ?? "";
  const indent = reads.length ? ownIndent : (/^[ \t]*\n([ \t]*)(?!<\/)\S/.exec(rest)?.[1] ?? `${ownIndent}  `);
  const line = `\n${indent}${readElement(name, text, variable)}`;
  // What followed on the same line goes on one of its own.
  return source.slice(0, end) + line + (/^[ \t]*(\n|$)/.test(rest) ? rest : `\n${indent}${rest.trimStart()}`);
}

function diagramTag(source: string): { tag: string; index: number } | undefined {
  for (const m of source.matchAll(new RegExp(`${INERT}|<(diagram)(?=[\\s/>])${TAG_BODY}>`, "g"))) {
    if (m[1]) return m[0].endsWith("/>") ? undefined : { tag: m[0], index: m.index };
  }
  return undefined;
}

/**
 * `source` with a note, before each element that names one of `files`, of what
 * that file holds. The PreTeXt CLI keeps a diagram it has drawn for as long as
 * the diagram's own source is the same, and a changed csv does not change it;
 * the note does. It has to be inside the `<diagram>`, as it is here: that is all
 * PreTeXt hands PreFigure.
 */
export function noteDataFiles(source: string, files: readonly DiagramFile[]): string {
  let noted = "";
  let from = 0;
  for (const { name, index } of dataFileElements(source)) {
    const digest = files.find((file) => file.name === name)?.digest;
    if (!digest) continue;
    // No comment may hold two hyphens in a row, which a file's name may.
    const what = `${name}: ${digest}`.replace(/-(?=-)/g, "- ");
    // On a line of its own where the element has one: an author who downloads the project reads this.
    const indent = /\n[ \t]*$/.exec(source.slice(0, index))?.[0] ?? "";
    noted +=
      source.slice(from, index) +
      `<!-- ${what}. PreTeXt redraws a diagram only when its source changes, so if you edit that file, edit this note too. -->` +
      indent;
    from = index;
  }
  return noted + source.slice(from);
}

export const prefigureDataFiles: GeneratorDataFiles = {
  inputs: readFileNames,
  used: usedFileNames,
  rename: renameFile,
  code: readElement,
  add: addRead,
  note: noteDataFiles,
};
