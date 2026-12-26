/**
 * The data files a diagram reads, written into it.
 *
 * PreFigure's browser engine has no disk, so a `<read filename="iris.csv"
 * name="iris"/>` finds nothing there, and it draws the diagram with no data in it and
 * says nothing. Until the engine can ask the page for a file, as it already asks
 * for typeset labels, this gives it the table instead: each `<read>` becomes the
 * `<definition>` it amounts to, `iris = {'a': [1, 2], 'b': [3, 4]}`.
 * **Remove this module when the engine can ask.**
 *
 * What a file holds is read as the engine *builds* use reads it (PreFigure's
 * Python, `prefig/core/read.py`, on Python's `csv` and `float`), not as the
 * browser's engine would, because the two differ: a picture that looks right here and
 * comes out blank in a build would be worse than an error. Where a build would
 * stop, this throws and says why; where it would go wrong quietly, it adds a note.
 */
import { escapeText } from "../../../xmlUtils";
import type { DiagramFile } from "../../types";
import { dataFileElements, tagAttribute } from "../dataFiles";

/** A row of a csv file, and the line of the file it starts on. */
interface Row {
  line: number;
  cells: string[];
}

/** `source` with the data it reads written in, and what the author should know about that data. */
export function writeInDataFiles(
  source: string,
  files: readonly DiagramFile[],
): { source: string; notes: string[] } {
  const elements = dataFileElements(source);
  if (elements.length === 0) return { source, notes: [] };
  const notes: string[] = [];
  let written = "";
  let from = 0;
  for (const { element, tag, index, name } of elements) {
    let end = index + tag.length;
    if (!tag.endsWith("/>")) {
      const close = new RegExp(`^\\s*</${element}\\s*>`).exec(source.slice(end));
      // An `<image>` may hold drawing of its own, which is left as it is.
      if (!close) continue;
      end += close[0].length;
    }
    let replacement = "";
    if (element === "read") {
      replacement = definitionOf(tag, name, files, notes);
    } else {
      notes.push(`${name || "A picture"} is left out of this preview. It will be in the diagram when you build.`);
    }
    // Lines keep their numbers, which are how the engine says where an error is.
    const newlines = source.slice(index, end).replace(/[^\n]/g, "");
    written += source.slice(from, index) + replacement + newlines;
    from = end;
  }
  return { source: written + source.slice(from), notes };
}

function definitionOf(tag: string, name: string, files: readonly DiagramFile[], notes: string[]): string {
  if (!name) throw new Error("A <read> has to say which file to read: filename=\"…\".");
  const variable = tagAttribute(tag, "name") ?? "";
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable)) {
    throw new Error(
      `The <read> of ${name} needs a name for the data, made of letters, digits and underscores: name="df".`,
    );
  }
  if ((tagAttribute(tag, "type") ?? "csv") !== "csv") {
    throw new Error(`PreFigure can only read ${name} as a csv file. Take the type off the <read>.`);
  }
  const file = files.find((f) => f.name === name);
  if (!file) throw new Error(`This diagram reads ${name}, but the project has no data file with that name.`);
  if (file.text === undefined) {
    throw new Error(
      `${name} can't be read here. It is kept as an upload, and this preview only has the data files kept as text: ` +
        `one with an ending like .csv, in UTF-8, up to 1 MB.`,
    );
  }

  const delimiter = oneCharacter(tag, name, "delimiter", ",");
  const quote = oneCharacter(tag, name, "quotechar", "'");
  const asText = new Set(stringList(tagAttribute(tag, "string-columns") ?? "[]"));
  const [header, ...rows] = parseCsv(file.text, name, delimiter, quote);
  if (!header) throw new Error(`${name} is empty.`);
  if (rows.length === 0) throw new Error(`${name} has only one line. PreFigure takes that as the names of the columns.`);

  const columns = new Map<string, { value: string; line: number }[]>();
  for (const { cells, line } of [header, ...rows]) {
    if (cells.length === 0) {
      throw new Error(`Line ${line} of ${name} is blank, and PreFigure can't read a file with a blank line in it.`);
    }
    if (cells.length < header.cells.length) {
      throw new Error(
        `Line ${line} of ${name} has ${cells.length} ${cells.length === 1 ? "value" : "values"}, ` +
          `but the first line names ${header.cells.length} columns.`,
      );
    }
  }
  // As in Python, two columns with one name are one column, taking its values in turn.
  for (const { cells, line } of rows) {
    header.cells.forEach((column, i) => {
      const values = columns.get(column) ?? [];
      values.push({ value: cells[i], line });
      columns.set(column, values);
    });
  }

  const table = Array.from(columns, ([column, cells]) => {
    if (column !== column.trim()) {
      notes.push(`There is a space at the ${column.startsWith(" ") ? "start" : "end"} of the column name “${column}” in ${name}, and it is part of the name.`);
    }
    return `${stringLiteral(column)}: [${columnValues(column, cells, asText.has(column), name, notes).join(", ")}]`;
  });
  // `substitution="no"`: a `^` in the data is a `^`, not a power.
  return `<definition substitution="no">${escapeText(`${variable} = {${table.join(", ")}}`)}</definition>`;
}

/**
 * A column's values, as an expression writes them. One value that is not a number
 * makes the whole column text in a build (a numpy array is all one type), so it does here.
 */
function columnValues(
  column: string,
  cells: { value: string; line: number }[],
  asText: boolean,
  file: string,
  notes: string[],
): string[] {
  if (asText) return cells.map(({ value }) => stringLiteral(value));
  const numbers = cells.map(({ value }) => pythonFloat(value));
  const odd = numbers.indexOf(undefined);
  if (odd < 0) return numbers.map((n) => numberLiteral(n as number));
  // A column of words may have a number or two in it. A column of numbers with a gap is a mistake.
  if (numbers.filter((n) => n !== undefined).length * 2 > numbers.length) {
    const { value, line } = cells[odd];
    notes.push(
      `The “${column}” column of ${file} is read as text, not numbers, because of line ${line}, where it ` +
        `${value.trim() ? `says “${value}”` : "is blank"}.`,
    );
  }
  return cells.map(({ value }, i) => stringLiteral(numbers[i] === undefined ? value : pythonRepr(numbers[i])));
}

function oneCharacter(tag: string, file: string, attribute: string, otherwise: string): string {
  const value = tagAttribute(tag, attribute) ?? otherwise;
  if (Array.from(value).length === 1) return value;
  const hint = value === "\\t" ? ` For a tab, write ${attribute}="&#9;".` : "";
  throw new Error(`The ${attribute} in the <read> of ${file} has to be a single character.${hint}`);
}

/** The strings in a list such as `['species', 'site']`. */
const stringList = (list: string): string[] =>
  Array.from(list.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g), (m) => (m[1] ?? m[2]).replace(/\\(.)/g, "$1"));

/**
 * Python's `csv.reader`: a quotation mark means something only at the start of a
 * value, a doubled one inside is one of them, and a blank line is a row of nothing.
 */
function parseCsv(text: string, file: string, delimiter: string, quote: string): Row[] {
  const rows: Row[] = [];
  let row: Row = { line: 1, cells: [] };
  let cell = "";
  let line = 1;
  let state: "start" | "plain" | "quoted" | "closed" = "start";
  let quotedFrom = 0;
  const endCell = () => {
    row.cells.push(cell);
    cell = "";
    state = "start";
  };
  const endRow = () => {
    // Nothing at all on the line, not even an empty value.
    if (state !== "start" || row.cells.length > 0) endCell();
    rows.push(row);
    row = { line: line + 1, cells: [] };
  };
  for (const c of text.replace(/\r\n?/g, "\n")) {
    if (state === "quoted") {
      if (c === quote) state = "closed";
      else cell += c;
      if (c === "\n") line += 1;
      continue;
    }
    if (state === "closed" && c === quote) {
      cell += c;
      state = "quoted";
    } else if (c === "\n") {
      endRow();
      line += 1;
    } else if (c === delimiter) {
      endCell();
    } else if (state === "start" && c === quote) {
      state = "quoted";
      quotedFrom = line;
    } else {
      cell += c;
      state = "plain";
    }
  }
  if (state === "quoted") {
    throw new Error(
      `A quotation mark (${quote}) opens a value on line ${quotedFrom} of ${file} and is never closed. ` +
        `If that is not what it is there for, name another with quotechar on the <read>.`,
    );
  }
  if (state !== "start" || row.cells.length > 0) endRow();
  return rows;
}

const DIGITS = "\\d(?:_?\\d)*";
const PYTHON_FLOAT = new RegExp(`^[+-]?(?:${DIGITS}\\.?(?:${DIGITS})?|\\.${DIGITS})(?:e[+-]?${DIGITS})?$`, "i");

/** What Python's `float` makes of a value; undefined where it would refuse it. */
function pythonFloat(value: string): number | undefined {
  const text = value.trim();
  if (PYTHON_FLOAT.test(text)) return Number(text.replace(/_/g, ""));
  const word = /^([+-]?)(?:(inf|infinity)|nan)$/i.exec(text);
  if (!word) return undefined;
  if (!word[2]) return NaN;
  return word[1] === "-" ? -Infinity : Infinity;
}

/** A number as an expression says it. The engine has no name for "not a number". */
function numberLiteral(n: number): string {
  if (Number.isNaN(n)) return "inf-inf";
  if (!Number.isFinite(n)) return n < 0 ? "-inf" : "inf";
  return String(n);
}

/** A number as Python prints it, which is how it reads in a column of text: `5.0`. */
function pythonRepr(n: number): string {
  if (Number.isNaN(n)) return "nan";
  if (!Number.isFinite(n)) return n < 0 ? "-inf" : "inf";
  const size = Math.abs(n);
  if (size !== 0 && (size < 1e-4 || size >= 1e16)) {
    return n.toExponential().replace(/e([+-])(\d)$/, "e$10$2");
  }
  return Number.isInteger(n) ? n.toFixed(1) : String(n);
}

/**
 * A string as an expression says it. The engine splits a definition at every
 * `=`, one inside a string too, and has no escape for it, so it is written as
 * the wide form of the same sign.
 */
function stringLiteral(value: string): string {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t")
    .replace(/=/g, "＝");
  return `'${escaped}'`;
}
