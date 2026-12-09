/**
 * Turning an imported document's pictures into the project's assets.
 *
 * `@pretextbook/import` hands over divisions that still name their pictures the
 * way the upload did — `<image source="images/plot.png">`, an
 * `\includegraphics`, a Markdown `![…](…)` — beside a list of the files the
 * upload carried, and writes a drawn picture (`<latex-image>`, `<prefigure>`)
 * inline. A project keeps both kinds as assets, placed with a
 * `<plus:image ref="…"/>` placeholder, so this is the step between the two: it
 * rewrites every picture it can account for into a placeholder and says which
 * assets the project then needs.
 *
 *  - A picture naming an uploaded file becomes a placeholder for that file's
 *    asset. Its `<shortdescription>` and whatever else it holds (a
 *    `<description>`) move to the asset, which is where a file asset keeps
 *    them; when a file is placed more than once, the first description found
 *    is the one kept.
 *  - A picture drawn in a generator's language becomes a generated asset.
 *  - Everything else is left exactly as written: a picture naming a file the
 *    upload did not carry, a URL, and a drawn picture a generated asset could
 *    not hold whole (one with a `<description>`, or attributes on its
 *    generator's element), since inline it still builds and nothing is lost.
 *
 * An account has a limited number of assets. Past `assetLimit` a file's
 * placeholder is still written — the reference is then right, and resolves the
 * moment the author uploads the file — but the file itself is reported as
 * skipped, and a drawn picture stays inline, where its source is not lost.
 */
import { generators } from "./generators";
import type { AssetGenerator } from "./generators/types";
import { blankInert, sanitizeXmlId } from "./sectionUtils";
import type { GeneratorId, SourceFormat } from "./types/editor";
import { unescapeAttribute } from "./xmlUtils";

/** A division as the importer wrote it. */
export interface ImportDivisionSource {
  ref: string;
  source: string;
  sourceFormat: SourceFormat;
}

/** A file the upload carried, under the ref the importer gave it. */
export interface ImportFileAsset {
  ref: string;
  /** The file's own name (`plot.png`), which is what a document names it by. */
  fileName: string;
}

/** A file asset the project keeps, with what the document said about it. */
export interface PlacedFileAsset {
  ref: string;
  /** The text of the picture's `<shortdescription>` (or Markdown alt text). */
  shortDescription?: string;
  /** The rest of what the `<image>` held — its `<description>`, usually. */
  source?: string;
}

/** A drawn picture lifted out of a division. */
export interface ImportedGeneratedAsset {
  ref: string;
  sourceFormat: GeneratorId;
  source: string;
  shortDescription?: string;
}

export interface PlacedImportAssets {
  /** Each division's source with its pictures placed, in the order given. */
  sources: string[];
  /** The file assets to create, in the order given. */
  fileAssets: PlacedFileAsset[];
  generatedAssets: ImportedGeneratedAsset[];
  /** Files left out because the limit was reached. */
  skippedFileRefs: string[];
  /** Drawn pictures left inline because the limit was reached. */
  inlineGenerated: number;
}

export interface PlaceImportedAssetsOptions {
  /** How many assets the import may create. Unlimited when absent. */
  assetLimit?: number | null;
}

// ── The pool of assets being built ──────────────────────────────────────────

/**
 * Which file a reference without an extension means, when the upload has the
 * picture in several formats (`plot.svg` beside `plot.pdf`): the one a browser
 * shows best.
 */
const EXTENSION_PREFERENCE = ["svg", "png", "jpg", "jpeg", "gif", "webp", "pdf"];

/** A reference the import does not own: a URL, or nothing at all. */
const isExternalReference = (path: string): boolean =>
  path === "" || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path) || path.startsWith("//");

const extensionRank = (fileName: string): number => {
  const rank = EXTENSION_PREFERENCE.indexOf(fileName.split(".").pop()?.toLowerCase() ?? "");
  return rank === -1 ? EXTENSION_PREFERENCE.length : rank;
};

interface Description {
  shortDescription?: string;
  source?: string;
}

class AssetPlacer {
  private slots: number;
  private readonly refs: Set<string>;
  private readonly byName = new Map<string, ImportFileAsset>();
  private readonly byStem = new Map<string, ImportFileAsset[]>();
  private readonly kept = new Set<string>();
  private readonly skipped = new Set<string>();
  private readonly descriptions = new Map<string, Description>();
  readonly generated: ImportedGeneratedAsset[] = [];
  inlineGenerated = 0;

  constructor(
    private readonly files: readonly ImportFileAsset[],
    takenRefs: Iterable<string>,
    assetLimit: number | null | undefined,
  ) {
    this.slots = assetLimit == null ? Infinity : Math.max(0, assetLimit);
    this.refs = new Set(takenRefs);
    for (const file of files) {
      this.refs.add(file.ref);
      // The first file with a given name wins it, as in the importer's own
      // routing: that is what an unqualified reference most likely means.
      if (!this.byName.has(file.fileName)) this.byName.set(file.fileName, file);
      const stem = file.fileName.replace(/\.[^.]+$/, "");
      this.byStem.set(stem, [...(this.byStem.get(stem) ?? []), file]);
    }
  }

  /**
   * The uploaded file a document's reference names. Matched by file name
   * rather than by path, since the document's path is relative to a directory
   * the upload's layout no longer has; a reference without an extension
   * (`\includegraphics{plot}`, PreTeXt's `source="plot"`) takes the best
   * format the upload has.
   */
  findFile(reference: string): ImportFileAsset | undefined {
    const path = reference.trim().split(/[?#]/)[0];
    if (isExternalReference(path)) return undefined;
    for (const candidate of new Set([path, safeDecode(path)])) {
      const name = candidate.split(/[\\/]/).pop() ?? "";
      const exact = this.byName.get(name);
      if (exact) return exact;
      const sameStem = this.byStem.get(name);
      if (sameStem) {
        return [...sameStem].sort((a, b) => extensionRank(a.fileName) - extensionRank(b.fileName))[0];
      }
    }
    return undefined;
  }

  /** Place `file`, keeping it if there is room, and note what was said about it. */
  placeFile(file: ImportFileAsset, description: Description = {}): string {
    this.claimSlotFor(file);
    const known = this.descriptions.get(file.ref) ?? {};
    this.descriptions.set(file.ref, {
      shortDescription: known.shortDescription || description.shortDescription,
      source: known.source || description.source,
    });
    return file.ref;
  }

  /**
   * Make a generated asset, or return undefined when there is no room for one
   * and the picture should stay where it is.
   */
  placeGenerated(
    preferredRef: string,
    sourceFormat: GeneratorId,
    source: string,
    shortDescription?: string,
  ): string | undefined {
    if (this.slots <= 0) {
      this.inlineGenerated += 1;
      return undefined;
    }
    this.slots -= 1;
    const ref = this.claimRef(preferredRef);
    this.generated.push({ ref, sourceFormat, source, ...(shortDescription ? { shortDescription } : {}) });
    return ref;
  }

  /** The files to create and those left out, once every division is placed. */
  finish(): { fileAssets: PlacedFileAsset[]; skippedFileRefs: string[] } {
    // A file no division names is still imported, as it always was, but only
    // into room the document's own pictures did not need.
    for (const file of this.files) this.claimSlotFor(file);
    const fileAssets = this.files
      .filter((file) => this.kept.has(file.ref))
      .map((file) => {
        const { shortDescription, source } = this.descriptions.get(file.ref) ?? {};
        return {
          ref: file.ref,
          ...(shortDescription ? { shortDescription } : {}),
          ...(source ? { source } : {}),
        };
      });
    return {
      fileAssets,
      skippedFileRefs: this.files.filter((file) => this.skipped.has(file.ref)).map((file) => file.ref),
    };
  }

  private claimSlotFor(file: ImportFileAsset): void {
    if (this.kept.has(file.ref) || this.skipped.has(file.ref)) return;
    if (this.slots > 0) {
      this.slots -= 1;
      this.kept.add(file.ref);
    } else {
      this.skipped.add(file.ref);
    }
  }

  private claimRef(preferred: string): string {
    const base = sanitizeXmlId(preferred) || "image";
    let candidate = base;
    for (let n = 2; this.refs.has(candidate); n += 1) candidate = `${base}-${n}`;
    this.refs.add(candidate);
    return candidate;
  }
}

function safeDecode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Strip the indentation every line of `text` shares, and the blank lines around it. */
function dedent(text: string): string {
  const lines = text.replace(/^(?:[ \t]*\n)+/, "").replace(/\s+$/, "").split("\n");
  const indents = lines.filter((line) => line.trim() !== "").map((line) => /^[ \t]*/.exec(line)![0].length);
  const shared = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((line) => line.slice(Math.min(shared, /^[ \t]*/.exec(line)![0].length))).join("\n");
}

/**
 * {@link dedent} for an element cut out of its line: the first line starts at
 * the tag, so the indentation to strip is what the lines after it share.
 */
function dedentElement(raw: string): string {
  const newline = raw.indexOf("\n");
  if (newline === -1) return raw;
  const first = raw.slice(0, newline);
  const marker = "\u0000";
  // A stand-in first line, indented like the element's last, carries the
  // element's own indentation into the shared measure.
  const lastIndent = /(?:^|\n)([ \t]*)[^\n]*$/.exec(raw)![1];
  return dedent(`${lastIndent}${marker}\n${raw.slice(newline + 1)}`).replace(marker, first);
}

// ── PreTeXt ─────────────────────────────────────────────────────────────────

const ATTRIBUTES = String.raw`(?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*`;
const IMAGE_OPEN = new RegExp(String.raw`<image\b(${ATTRIBUTES})\s*(\/?)>`, "g");
const CHILD_OPEN = new RegExp(String.raw`<([A-Za-z][\w:.-]*)(${ATTRIBUTES})\s*(\/?)>`, "y");
const IMAGE_CLOSE = "</image>";

interface Attribute {
  name: string;
  /** As written between the quotes, entities and all. */
  raw: string;
  quote: string;
}

function parseAttributes(attrs: string): Attribute[] {
  const found: Attribute[] = [];
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrs)) !== null) {
    found.push({ name: m[1], raw: m[2] ?? m[3] ?? "", quote: m[2] !== undefined ? '"' : "'" });
  }
  return found;
}

const attributeValue = (attrs: Attribute[], name: string): string | undefined => {
  const attr = attrs.find((a) => a.name === name);
  return attr && unescapeAttribute(attr.raw);
};

/**
 * The placeholder for an `<image>`, carrying every attribute the image had but
 * `source`: assembly copies a placeholder's attributes onto the `<image>` it
 * resolves to, so the picture keeps its `@width`, `@margins` and `xml:id`.
 */
function pretextPlaceholder(ref: string, attrs: Attribute[]): string {
  const kept = attrs
    .filter((a) => a.name !== "source" && a.name !== "ref")
    .map((a) => ` ${a.name}=${a.quote}${a.raw}${a.quote}`)
    .join("");
  return `<plus:image ref="${ref}"${kept}/>`;
}

interface ImageChild {
  name: string;
  attrs: Attribute[];
  body: string;
  raw: string;
}

/**
 * The elements directly inside an `<image>`, comments dropped, or undefined
 * when it holds something this cannot account for (loose text, an element
 * left open), in which case the image is one to leave alone.
 */
function imageChildren(inner: string): ImageChild[] | undefined {
  const children: ImageChild[] = [];
  let i = 0;
  while (i < inner.length) {
    if (/\s/.test(inner[i])) {
      i += 1;
      continue;
    }
    if (inner.startsWith("<!--", i)) {
      const end = inner.indexOf("-->", i + 4);
      if (end === -1) return undefined;
      i = end + 3;
      continue;
    }
    CHILD_OPEN.lastIndex = i;
    const open = CHILD_OPEN.exec(inner);
    if (!open) return undefined;
    const [tag, name, attrs, selfClosing] = open;
    if (selfClosing) {
      children.push({ name, attrs: parseAttributes(attrs), body: "", raw: tag });
      i += tag.length;
      continue;
    }
    const closeTag = `</${name}>`;
    const close = inner.indexOf(closeTag, i + tag.length);
    if (close === -1) return undefined;
    children.push({
      name,
      attrs: parseAttributes(attrs),
      body: inner.slice(i + tag.length, close),
      raw: inner.slice(i, close + closeTag.length),
    });
    i = close + closeTag.length;
  }
  return children;
}

/** An element's text: its markup dropped, its entities read, its space collapsed. */
const plainText = (markup: string): string =>
  unescapeAttribute(markup.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

const generatorsByElement = new Map<string, AssetGenerator>(
  Object.values(generators).map((generator) => [generator.element, generator]),
);

/** The attributes of a generator's element an asset supplies itself. */
const GENERATOR_ELEMENT_ATTRIBUTES = new Set(["label", "xmlns"]);

/**
 * The text a `<latex-image>` (or another generator written in text) holds, as
 * its author would type it: CDATA sections opened, entities read. Undefined
 * when it holds markup, which no text source can stand for.
 */
function textSourceOf(body: string): string | undefined {
  let text = "";
  let copied = 0;
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
  const escaped = (chunk: string): string | undefined => {
    const bare = chunk.replace(/<!--[\s\S]*?-->/g, "");
    return bare.includes("<") ? undefined : unescapeAttribute(bare);
  };
  let m: RegExpExecArray | null;
  while ((m = cdata.exec(body)) !== null) {
    const before = escaped(body.slice(copied, m.index));
    if (before === undefined) return undefined;
    text += before + m[1];
    copied = m.index + m[0].length;
  }
  const rest = escaped(body.slice(copied));
  return rest === undefined ? undefined : text + rest;
}

/** A generator element's source as its asset keeps it, or undefined to leave it inline. */
function generatedSourceOf(generator: AssetGenerator, child: ImageChild): string | undefined {
  if (child.attrs.some((a) => !GENERATOR_ELEMENT_ATTRIBUTES.has(a.name))) return undefined;
  const raw = generator.sourceFile.parse === "text" ? textSourceOf(child.body) : child.body;
  if (raw === undefined || raw.includes("<xi:include")) return undefined;
  const source = dedent(raw);
  return source.trim() === "" ? undefined : source;
}

/** What replaces one `<image>`, or undefined to leave it as written. */
function placePretextImage(
  attrs: Attribute[],
  inner: string,
  divisionRef: string,
  placer: AssetPlacer,
): string | undefined {
  const children = imageChildren(inner);
  if (!children) return undefined;
  const short = children.find((child) => child.name === "shortdescription");
  const shortDescription = short ? plainText(short.body) : undefined;
  const drawn = children.filter((child) => generatorsByElement.has(child.name));
  const others = children.filter((child) => child !== short && !drawn.includes(child));

  const source = attributeValue(attrs, "source");
  if (source !== undefined) {
    const file = drawn.length === 0 ? placer.findFile(source) : undefined;
    if (!file) return undefined;
    const rest = others.map((child) => dedentElement(child.raw)).join("\n");
    return pretextPlaceholder(placer.placeFile(file, { shortDescription, source: rest }), attrs);
  }

  // A drawn picture: one generator's element, and nothing else an asset has
  // nowhere to keep.
  if (drawn.length !== 1 || others.length > 0) return undefined;
  const generator = generatorsByElement.get(drawn[0].name)!;
  const generatedSource = generatedSourceOf(generator, drawn[0]);
  if (generatedSource === undefined) return undefined;
  const preferredRef =
    attributeValue(drawn[0].attrs, "label") || attributeValue(attrs, "xml:id") || `${divisionRef}-image`;
  const ref = placer.placeGenerated(preferredRef, generator.id, generatedSource, shortDescription);
  return ref === undefined ? undefined : pretextPlaceholder(ref, attrs);
}

function placePretextImages(source: string, divisionRef: string, placer: AssetPlacer): string {
  // Scanned with comments and verbatim spans blanked, so an `<image>` in a code
  // sample is left alone. That blanks a drawn picture's own element too, which
  // is what makes the next `</image>` the right one whatever the drawing says.
  const scanned = blankInert(source, "pretext");
  let out = "";
  let copied = 0;
  IMAGE_OPEN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IMAGE_OPEN.exec(scanned)) !== null) {
    const openEnd = m.index + m[0].length;
    let end = openEnd;
    let inner = "";
    if (!m[2]) {
      const close = scanned.indexOf(IMAGE_CLOSE, openEnd);
      // An image left open, or one that seems to hold another: not ours to guess at.
      if (close === -1 || scanned.slice(openEnd, close).includes("<image")) continue;
      inner = source.slice(openEnd, close);
      end = close + IMAGE_CLOSE.length;
    }
    const placed = placePretextImage(parseAttributes(m[1]), inner, divisionRef, placer);
    IMAGE_OPEN.lastIndex = end;
    if (placed === undefined) continue;
    out += source.slice(copied, m.index) + placed;
    copied = end;
  }
  return out + source.slice(copied);
}

// ── LaTeX ───────────────────────────────────────────────────────────────────

const LATEX_PICTURE =
  /\\includegraphics\*?\s*(?:\[([^\]]*)\])?\s*\{([^{}]+)\}|\\begin\{tikzpicture\}[\s\S]*?\\end\{tikzpicture\}/g;

/**
 * `\includegraphics`'s width as a placeholder's: only a share of the text
 * width carries over, as the percentage PreTeXt measures a picture in.
 */
function latexWidthOption(options: string | undefined): string {
  const width = /(?:^|,)\s*width\s*=\s*(\d*\.?\d*)\s*\\(?:textwidth|linewidth|columnwidth|hsize)\b/.exec(
    options ?? "",
  );
  if (!width) return "";
  const share = width[1] === "" ? 1 : Number(width[1]);
  if (!Number.isFinite(share) || share <= 0) return "";
  return `[width=${Math.min(100, Math.max(1, Math.round(share * 100)))}\\%]`;
}

function placeLatexImages(source: string, divisionRef: string, placer: AssetPlacer): string {
  const scanned = blankInert(source, "latex");
  let out = "";
  let copied = 0;
  LATEX_PICTURE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LATEX_PICTURE.exec(scanned)) !== null) {
    const written = source.slice(m.index, m.index + m[0].length);
    let placed: string | undefined;
    if (m[2] !== undefined) {
      const file = placer.findFile(m[2]);
      if (file) placed = `\\plus${latexWidthOption(m[1])}{image}{${placer.placeFile(file)}}`;
    } else if (m[0].indexOf("\\begin{tikzpicture}", 1) === -1) {
      // A picture holding another ends at the inner one's `\end`; left alone.
      const ref = placer.placeGenerated(`${divisionRef}-image`, "tikz", dedent(written));
      if (ref !== undefined) placed = `\\plus{image}{${ref}}`;
    }
    if (placed === undefined) continue;
    out += source.slice(copied, m.index) + placed;
    copied = m.index + m[0].length;
  }
  return out + source.slice(copied);
}

// ── Markdown ────────────────────────────────────────────────────────────────

/**
 * An image alone on its line. The placeholder is a leaf directive, which is a
 * block of its own, so an image in the middle of a sentence has no placeholder
 * to become and is left as written.
 */
const MARKDOWN_IMAGE =
  /^([ \t]{0,3})!\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)(?:\{([^}\n]*)\})?[ \t]*$/gm;

function placeMarkdownImages(source: string, placer: AssetPlacer): string {
  const scanned = blankInert(source, "markdown");
  let out = "";
  let copied = 0;
  MARKDOWN_IMAGE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MARKDOWN_IMAGE.exec(scanned)) !== null) {
    const [whole, indent, alt, bracketed, bare, attributes] = m;
    const file = placer.findFile(bracketed ?? bare ?? "");
    if (!file) continue;
    const ref = placer.placeFile(file, { shortDescription: alt.trim() });
    const width = /(?:^|\s)width\s*=\s*"?(\d+(?:\.\d+)?%)"?/.exec(attributes ?? "");
    const directive = `${indent}::image{ref="${ref}"${width ? ` width="${width[1]}"` : ""}}`;
    // Set off by blank lines, so it is a block of its own and not a line of
    // the paragraph the image was written in.
    const end = m.index + whole.length;
    const before = source.slice(0, m.index);
    const after = source.slice(end);
    const opensBlock = before === "" || /\n[ \t]*\n$/.test(before) || /^[ \t]*\n$/.test(before);
    const closesBlock = after === "" || /^\n[ \t]*(?:\n|$)/.test(after);
    out += source.slice(copied, m.index) + (opensBlock ? "" : "\n") + directive + (closesBlock ? "" : "\n");
    copied = end;
  }
  return out + source.slice(copied);
}

// ── The whole import ────────────────────────────────────────────────────────

/**
 * Place every picture in `divisions` that an asset can stand for, and report
 * the assets that takes. Divisions are read in the order given, which decides
 * both whose description of a shared file is kept and which pictures get an
 * asset when there is not room for all of them.
 */
export function placeImportedAssets(
  divisions: readonly ImportDivisionSource[],
  files: readonly ImportFileAsset[],
  options: PlaceImportedAssetsOptions = {},
): PlacedImportAssets {
  const placer = new AssetPlacer(
    files,
    divisions.map((division) => division.ref),
    options.assetLimit,
  );
  const sources = divisions.map(({ ref, source, sourceFormat }) => {
    if (sourceFormat === "latex") return placeLatexImages(source, ref, placer);
    if (sourceFormat === "markdown") return placeMarkdownImages(source, placer);
    return placePretextImages(source, ref, placer);
  });
  return {
    sources,
    ...placer.finish(),
    generatedAssets: placer.generated,
    inlineGenerated: placer.inlineGenerated,
  };
}
