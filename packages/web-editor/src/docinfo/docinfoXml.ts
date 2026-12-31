/**
 * Reading and editing a `<docinfo>` as text.
 *
 * Every edit is a splice at the element it concerns, never a parse and
 * reserialize: what the author wrote around it — comments, elements this editor
 * knows nothing about, their indentation — comes through byte for byte. That
 * also keeps a generated image's render input the same when the edit was not to
 * its preamble or macros (`generators/renderInput.ts` digests the raw text).
 */
import { nextTag } from "../sectionUtils";
import { escapeAttribute, unescapeAttribute } from "../xmlUtils";

/** An element of a docinfo, by its offsets in the text. */
export interface DocinfoElement {
  /** As written, so with any namespace prefix. */
  name: string;
  /** Index of the start tag's `<`. */
  open: number;
  /** Where the content starts and ends; the same place for `<foo/>`. */
  innerStart: number;
  innerEnd: number;
  /** Index just past the element. */
  close: number;
  selfClosing: boolean;
  children: DocinfoElement[];
}

/** `prefigure-preamble` for `pf:prefigure-preamble`. */
const localName = (name: string): string => name.slice(name.indexOf(":") + 1);

/**
 * The `<docinfo>` element and everything in it, or undefined when the text is not
 * one element whose tags pair off.
 */
export function scanDocinfo(docinfo: string): DocinfoElement | undefined {
  const stack: DocinfoElement[] = [];
  for (let i = 0; ; ) {
    const tag = nextTag(docinfo, i);
    if (!tag) return undefined;
    i = tag.close;
    if (tag.closing) {
      const element = stack.pop();
      if (!element || element.name !== tag.name) return undefined;
      element.innerEnd = tag.open;
      element.close = tag.close;
      if (stack.length === 0) return element.name === "docinfo" ? element : undefined;
      continue;
    }
    const element: DocinfoElement = {
      name: tag.name,
      open: tag.open,
      innerStart: tag.close,
      innerEnd: tag.close,
      close: tag.close,
      selfClosing: tag.selfClosing,
      children: [],
    };
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(element);
    if (!tag.selfClosing) stack.push(element);
    else if (!parent) return element.name === "docinfo" ? element : undefined;
  }
}

/** The elements at `path` below the docinfo, in document order. */
export function elementsAt(root: DocinfoElement, path: readonly string[]): DocinfoElement[] {
  return path.reduce<DocinfoElement[]>(
    (level, name) => level.flatMap((el) => el.children.filter((child) => localName(child.name) === name)),
    [root],
  );
}

const ATTRIBUTE = /\s([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const startTag = (docinfo: string, el: DocinfoElement): string => docinfo.slice(el.open, el.innerStart);

const matchAttribute = (tag: string, name: string): RegExpExecArray | undefined => {
  ATTRIBUTE.lastIndex = 0;
  for (let m = ATTRIBUTE.exec(tag); m; m = ATTRIBUTE.exec(tag)) if (m[1] === name) return m;
  return undefined;
};

/** The value of `el`'s attribute, or undefined when it has none by that name. */
export function attributeOf(docinfo: string, el: DocinfoElement, name: string): string | undefined {
  const m = matchAttribute(startTag(docinfo, el), name);
  return m && unescapeAttribute(m[2] ?? m[3] ?? "");
}

export const hasAttributes = (docinfo: string, el: DocinfoElement): boolean =>
  new RegExp(ATTRIBUTE.source).test(startTag(docinfo, el));

const COMMENT_OR_CDATA = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>/g;

/** What a parser would give as the text of `raw`: entities read, CDATA unwrapped, comments gone. */
export function textOf(raw: string): string {
  let out = "";
  let last = 0;
  for (const m of raw.matchAll(COMMENT_OR_CDATA)) {
    out += unescapeAttribute(raw.slice(last, m.index)) + (m[1] ?? "");
    last = m.index + m[0].length;
  }
  return out + unescapeAttribute(raw.slice(last));
}

export const innerOf = (docinfo: string, el: DocinfoElement): string => docinfo.slice(el.innerStart, el.innerEnd);

/**
 * `text` as element content. A `>` is left alone, where XML allows one, so that
 * the source view shows TeX as it was typed wherever it can.
 */
export const escapeContent = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\]\]>/g, "]]&gt;");

/**
 * `text` without the blank lines around it and the indentation its lines share.
 * A first line written right after the start tag has none, and says nothing
 * about the others'.
 */
export function dedent(text: string): string {
  const lf = text.replace(/\r\n?/g, "\n");
  const lines = lf.replace(/^(?:[ \t]*\n)+/, "").trimEnd().split("\n");
  const indented = /^[ \t]*\n/.test(lf) ? lines : lines.slice(1);
  const indents = indented.filter((line) => line.trim()).map((line) => /^[ \t]*/.exec(line)![0].length);
  const common = indents.length ? Math.min(...indents) : 0;
  if (indented !== lines) lines[0] = lines[0].trimStart();
  return lines
    .map((line, i) => (i === 0 && indented !== lines ? line : line.trim() ? line.slice(common) : ""))
    .join("\n");
}

const splice = (text: string, from: number, to: number, insert: string): string =>
  text.slice(0, from) + insert + text.slice(to);

/** `docinfo` with `inner`, which is markup, as the content of `el`. */
export function setInner(docinfo: string, el: DocinfoElement, inner: string): string {
  if (!el.selfClosing) return splice(docinfo, el.innerStart, el.innerEnd, inner);
  const tag = startTag(docinfo, el).replace(/\s*\/>$/, ">");
  return splice(docinfo, el.open, el.close, `${tag}${inner}</${el.name}>`);
}

/** `docinfo` with `el`'s attribute set to `value`, or taken off when that is undefined. */
export function setAttribute(docinfo: string, el: DocinfoElement, name: string, value: string | undefined): string {
  const tag = startTag(docinfo, el);
  const m = matchAttribute(tag, name);
  if (m) {
    const from = el.open + m.index;
    return splice(docinfo, from, from + m[0].length, value === undefined ? "" : ` ${name}="${escapeAttribute(value)}"`);
  }
  if (value === undefined) return docinfo;
  const at = el.innerStart - (/\s*\/?>$/.exec(tag)?.[0].length ?? 1);
  return splice(docinfo, at, at, ` ${name}="${escapeAttribute(value)}"`);
}

/** The start of the line `at` is on, when nothing but indentation comes before it there. */
const lineStart = (text: string, at: number): number | undefined => {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  return text.slice(start, at).trim() === "" ? start : undefined;
};

/** `docinfo` without `el`, and without the line it was on when it had one to itself. */
export function removeElement(docinfo: string, el: DocinfoElement): string {
  const start = lineStart(docinfo, el.open);
  const rest = /^[ \t]*\r?\n/.exec(docinfo.slice(el.close));
  return start !== undefined && rest
    ? splice(docinfo, start, el.close + rest[0].length, "")
    : splice(docinfo, el.open, el.close, "");
}

/** The indentation the children of `parent` have, or should. */
const childIndent = (docinfo: string, parent: DocinfoElement): string => {
  const first = parent.children[0];
  const firstLine = first && lineStart(docinfo, first.open);
  if (first && firstLine !== undefined) return docinfo.slice(firstLine, first.open);
  const own = lineStart(docinfo, parent.open);
  return `${own === undefined ? "" : docinfo.slice(own, parent.open)}  `;
};

/**
 * `docinfo` with `markup` as a child of `parent`, on a line of its own: after the
 * child `after`, or last.
 */
export function insertChild(docinfo: string, parent: DocinfoElement, markup: string, after?: DocinfoElement): string {
  const indent = childIndent(docinfo, parent);
  if (after) return splice(docinfo, after.close, after.close, `\n${indent}${markup}`);
  const own = lineStart(docinfo, parent.open);
  const outer = own === undefined ? "" : docinfo.slice(own, parent.open);
  const inner = innerOf(docinfo, parent).trimEnd();
  return setInner(docinfo, parent, `${inner}\n${indent}${markup}\n${outer}`);
}

/** Why `xml` is not well formed, in the parser's words, or null when it is. */
export function xmlProblem(xml: string): string | null {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const error = doc.getElementsByTagName("parsererror")[0];
  if (!error) return null;
  // Browsers wrap the message in advice about the page it would have been.
  const text = (error.textContent ?? "").replace(/\s+/g, " ").trim();
  return /error on line .*?(?= Below is a rendering|$)/.exec(text)?.[0].trim() ?? (text || "The XML is not well formed.");
}

/** Why `docinfo` cannot be saved as one, or null when it can. An empty one can. */
export function docinfoProblem(docinfo: string): string | null {
  if (!docinfo.trim()) return null;
  if (/<!DOCTYPE/i.test(docinfo)) return "Take out the DOCTYPE: these settings can't have one.";
  const problem = xmlProblem(docinfo);
  if (problem) return problem;
  return scanDocinfo(docinfo) ? null : "Everything has to be inside one <docinfo> element.";
}

/** The elements that hold TeX or Asymptote and no markup, so any `<` in them is a character. */
const VERBATIM = ["macros", "latex-image-preamble", "asymptote-preamble"];

/**
 * `docinfo` with the `&`s and `<`s of its macros and preambles written as XML
 * needs them, if that is all it takes to make it well formed; otherwise as it
 * was. The dialog this editor had before saved them bare, which stopped the
 * build and, the next time it was opened, showed the author an empty box.
 */
export function repairDocinfo(docinfo: string): string {
  if (docinfoProblem(docinfo) === null) return docinfo;
  let repaired = docinfo;
  for (const name of VERBATIM) {
    repaired = repaired.replace(
      new RegExp(`(<${name}(?:\\s[^>]*)?>)([\\s\\S]*?)(</${name}>)`, "g"),
      (_all, open: string, inner: string, close: string) => {
        let out = "";
        let last = 0;
        const escapeBare = (text: string) =>
          text.replace(/&(?!(?:#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);)/g, "&amp;").replace(/</g, "&lt;");
        for (const m of inner.matchAll(COMMENT_OR_CDATA)) {
          out += escapeBare(inner.slice(last, m.index)) + m[0];
          last = m.index + m[0].length;
        }
        return open + out + escapeBare(inner.slice(last)) + close;
      },
    );
  }
  return docinfoProblem(repaired) === null ? repaired : docinfo;
}
