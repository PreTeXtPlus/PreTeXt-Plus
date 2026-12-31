/**
 * What the Document Settings dialog edits: a view of the `<docinfo>` as fields,
 * and the changes to those fields written back into it.
 *
 * The XML is the record. A setting that is not there is unset — `""` here — and
 * unsetting one takes its attribute or element out. Only what the author changed
 * is written, into the docinfo as it is by then, so a collaborator's change to
 * something else made while the dialog was open is kept.
 *
 * Every spelling was read off the XSL that consumes it (`$docinfo/…` in
 * pretext-common.xsl and the rest), and where that and the PreTeXt schema differ
 * the XSL wins: a `linenumbers` default is not offered, since nothing reads it;
 * `timeout` is `timelimit`; and `numbering/@equations` is here, though the schema
 * has no such element.
 */
import {
  attributeOf,
  dedent,
  elementsAt,
  escapeContent,
  hasAttributes,
  innerOf,
  insertChild,
  removeElement,
  scanDocinfo,
  setAttribute,
  setInner,
  textOf,
  xmlProblem,
  type DocinfoElement,
} from "./docinfoXml";

interface Place {
  /** Element names below `<docinfo>`. */
  path: readonly string[];
  /** The attribute holding the value; the element's own content when absent. */
  attribute?: string;
}

interface FieldSpec extends Place {
  /** Content kept on lines of its own: TeX, Asymptote or PreFigure. */
  block?: boolean;
  /** Content that is markup, not text, and goes in as it is. */
  markup?: boolean;
  /** Where PreTeXt used to look, and still does: read there, but written at `path`. */
  former?: Place;
}

const PROGRAMS = ["defaults", "programs"];

const FIELDS = {
  blurb: { path: ["blurb"] },
  shelf: { path: ["blurb"], attribute: "shelf" },
  initialism: { path: ["initialism"] },
  documentId: { path: ["document-id"] },
  edition: { path: ["document-id"], attribute: "edition" },
  biographies: { path: ["author-biographies"], attribute: "length" },
  slideAlignment: { path: ["defaults", "slides"], attribute: "valign" },
  macros: { path: ["macros"], block: true },
  numberEquations: { path: ["numbering"], attribute: "equations" },
  imageWidth: {
    path: ["defaults", "images"],
    attribute: "width",
    former: { path: ["defaults", "image-width"] },
  },
  imageMargins: { path: ["defaults", "images"], attribute: "margins" },
  latexPreamble: { path: ["latex-image-preamble"], block: true },
  asymptotePreamble: { path: ["asymptote-preamble"], block: true },
  prefigurePreamble: { path: ["prefigure-preamble"], block: true, markup: true },
  xrefText: {
    path: ["defaults", "xrefs"],
    attribute: "text",
    former: { path: ["cross-references"], attribute: "text" },
  },
  programLanguage: {
    path: PROGRAMS,
    attribute: "language",
    former: { path: ["programs"], attribute: "language" },
  },
  programDownload: {
    path: PROGRAMS,
    attribute: "download",
    former: { path: ["programs"], attribute: "download" },
  },
  programTimeLimit: {
    path: PROGRAMS,
    attribute: "timelimit",
    former: { path: ["programs"], attribute: "timelimit" },
  },
  compilerArgs: {
    path: PROGRAMS,
    attribute: "compiler-args",
    former: { path: ["programs"], attribute: "compiler-args" },
  },
  linkerArgs: {
    path: PROGRAMS,
    attribute: "linker-args",
    former: { path: ["programs"], attribute: "linker-args" },
  },
  interpreterArgs: {
    path: PROGRAMS,
    attribute: "interpreter-args",
    former: { path: ["programs"], attribute: "interpreter-args" },
  },
  parsonsLanguage: {
    path: ["defaults", "parsons"],
    attribute: "language",
    former: { path: ["parsons"], attribute: "language" },
  },
} satisfies Record<string, FieldSpec>;

export type DocumentField = keyof typeof FIELDS;
const FIELD_KEYS = Object.keys(FIELDS) as DocumentField[];
const specOf = (field: DocumentField): FieldSpec => FIELDS[field];

/** A LaTeX package and the MathJax extension that does the same on a web page. */
export interface MathPackage {
  latex: string;
  mathjax: string;
}

/** What the document calls an element, in one language or (without `lang`) in any. */
export interface Rename {
  element: string;
  lang: string;
  name: string;
}

export interface DocumentSettings {
  fields: Record<DocumentField, string>;
  packages: MathPackage[];
  renames: Rename[];
  /** Fields written more than once, which only the XML can show for what they are. */
  repeated: ReadonlySet<DocumentField>;
}

/** What PreTeXt called the types of exercise until 2026-09, and still accepts. */
const FORMER_RENAME_ELEMENTS: Record<string, string> = {
  inlineexercise: "exercise-inline",
  divisionalexercise: "exercise-divisional",
  worksheetexercise: "exercise-worksheet",
  readingquestion: "exercise-reading",
};

/**
 * The elements a field's value is in now. An image preamble with `@syntax` is
 * another program's, and core passes over it too.
 */
function holdersOf(docinfo: string, root: DocinfoElement, place: Place): DocinfoElement[] {
  return elementsAt(root, place.path).filter((el) =>
    place.attribute
      ? attributeOf(docinfo, el, place.attribute) !== undefined
      : attributeOf(docinfo, el, "syntax") === undefined,
  );
}

const valueIn = (docinfo: string, el: DocinfoElement, place: Place, spec: FieldSpec): string => {
  if (place.attribute) return attributeOf(docinfo, el, place.attribute) ?? "";
  const inner = innerOf(docinfo, el);
  return dedent(spec.markup ? inner : textOf(inner));
};

const packagesIn = (docinfo: string, root: DocinfoElement) =>
  elementsAt(root, ["math-package"]).map((el) => ({
    el,
    latex: (attributeOf(docinfo, el, "latex-name") ?? "").trim(),
    mathjax: (attributeOf(docinfo, el, "mathjax-name") ?? "").trim(),
  }));

const renamesIn = (docinfo: string, root: DocinfoElement) =>
  elementsAt(root, ["rename"]).map((el) => {
    const element = (attributeOf(docinfo, el, "element") ?? "").trim();
    return {
      el,
      element: FORMER_RENAME_ELEMENTS[element] ?? element,
      lang: attributeOf(docinfo, el, "xml:lang") ?? "",
      name: textOf(innerOf(docinfo, el)).trim(),
    };
  });

/** The settings in `docinfo`; every one unset when it is empty or cannot be read. */
export function readDocumentSettings(docinfo: string): DocumentSettings {
  const root = scanDocinfo(docinfo);
  const repeated = new Set<DocumentField>();
  const fields = Object.fromEntries(
    FIELD_KEYS.map((field) => {
      const spec = specOf(field);
      if (!root) return [field, ""];
      const places: Place[] = spec.former ? [spec, spec.former] : [spec];
      for (const place of places) {
        const holders = holdersOf(docinfo, root, place);
        if (holders.length > 1) repeated.add(field);
        if (holders.length > 0) return [field, valueIn(docinfo, holders[0], place, spec)];
      }
      return [field, ""];
    }),
  ) as Record<DocumentField, string>;
  return {
    fields,
    packages: root ? packagesIn(docinfo, root).map(({ latex, mathjax }) => ({ latex, mathjax })) : [],
    renames: root ? renamesIn(docinfo, root).map(({ element, lang, name }) => ({ element, lang, name })) : [],
    repeated,
  };
}

/** What the author changed: the fields' new values, and the lists' comings and goings. */
export interface DocumentSettingsChanges {
  fields: Partial<Record<DocumentField, string>>;
  packagesRemoved: MathPackage[];
  packagesAdded: MathPackage[];
  renamesRemoved: Rename[];
  /** New names, and new wordings of ones that are there. */
  renamesSet: Rename[];
}

const samePackage = (a: MathPackage, b: MathPackage) => a.latex === b.latex && a.mathjax === b.mathjax;
const sameRename = (a: Rename, b: Rename) => a.element === b.element && a.lang === b.lang;

export function settingsChanges(before: DocumentSettings, after: DocumentSettings): DocumentSettingsChanges {
  const fields: DocumentSettingsChanges["fields"] = {};
  for (const field of FIELD_KEYS) {
    if (before.fields[field] !== after.fields[field]) fields[field] = after.fields[field];
  }
  return {
    fields,
    packagesRemoved: before.packages.filter((p) => !after.packages.some((q) => samePackage(p, q))),
    packagesAdded: after.packages.filter((p) => !before.packages.some((q) => samePackage(p, q))),
    renamesRemoved: before.renames.filter((r) => !after.renames.some((s) => sameRename(r, s))),
    renamesSet: after.renames.filter((r) => !before.renames.some((s) => sameRename(r, s) && r.name === s.name)),
  };
}

export const hasChanges = (changes: DocumentSettingsChanges): boolean =>
  Object.keys(changes.fields).length > 0 ||
  changes.packagesRemoved.length > 0 ||
  changes.packagesAdded.length > 0 ||
  changes.renamesRemoved.length > 0 ||
  changes.renamesSet.length > 0;

/** `edit` applied to a fresh scan of `docinfo`, since an edit moves every offset after it. */
const editing = (docinfo: string, edit: (root: DocinfoElement) => string | undefined): string => {
  const root = scanDocinfo(docinfo);
  return (root && edit(root)) ?? docinfo;
};

const isBare = (docinfo: string, el: DocinfoElement): boolean =>
  innerOf(docinfo, el).trim() === "" && (!hasAttributes(docinfo, el) || el.name.endsWith("prefigure-preamble"));

/** Takes out the element at `path` if an edit left it saying nothing, then the one it was in. */
function prune(docinfo: string, path: readonly string[]): string {
  let out = docinfo;
  for (let depth = path.length; depth > 0; depth--) {
    out = editing(out, (root) => {
      const bare = elementsAt(root, path.slice(0, depth)).find((el) => isBare(out, el));
      return bare && removeElement(out, bare);
    });
  }
  return out;
}

/** PreFigure's preamble is in PreFigure's namespace, spelled so that `docinfoElementInner` finds it. */
const START_TAG_EXTRA: Record<string, string> = { "prefigure-preamble": ' xmlns="https://prefigure.org"' };

/** `docinfo` with an element at `path`, made where there is none. */
function ensureElement(docinfo: string, path: readonly string[], wanted: (el: DocinfoElement, xml: string) => boolean): string {
  let out = docinfo;
  for (let depth = 1; depth <= path.length; depth++) {
    const here = path.slice(0, depth);
    const isLast = depth === path.length;
    out = editing(out, (root) => {
      if (elementsAt(root, here).some((el) => !isLast || wanted(el, out))) return undefined;
      const parent = depth === 1 ? root : elementsAt(root, path.slice(0, depth - 1))[0];
      const name = here[depth - 1];
      return insertChild(out, parent, `<${name}${START_TAG_EXTRA[name] ?? ""}/>`);
    });
  }
  return out;
}

function clearPlace(docinfo: string, place: Place): string {
  const cleared = editing(docinfo, (root) => {
    const el = holdersOf(docinfo, root, place)[0];
    if (!el) return undefined;
    return place.attribute ? setAttribute(docinfo, el, place.attribute, undefined) : setInner(docinfo, el, "");
  });
  return cleared === docinfo ? docinfo : prune(cleared, place.path);
}

function writeField(docinfo: string, field: DocumentField, value: string): string {
  const spec = specOf(field);
  const out = spec.former ? clearPlace(docinfo, spec.former) : docinfo;
  if (!value.trim()) return clearPlace(out, spec);
  // The one holding the value already; else, for an attribute, any element there.
  const isHome = (el: DocinfoElement, xml: string) =>
    spec.attribute !== undefined || attributeOf(xml, el, "syntax") === undefined;
  const ready = ensureElement(out, spec.path, isHome);
  return editing(ready, (root) => {
    const el = holdersOf(ready, root, spec)[0] ?? elementsAt(root, spec.path).find((e) => isHome(e, ready));
    if (!el) return undefined;
    if (spec.attribute) return setAttribute(ready, el, spec.attribute, value.trim());
    const content = spec.markup ? value.trim() : escapeContent(value.trim());
    return setInner(ready, el, spec.block ? `\n${content}\n` : content);
  });
}

const attribute = (name: string, value: string): string => ` ${name}="${escapeContent(value).replace(/"/g, "&quot;")}"`;

/** `docinfo` with the changes made to it, and `""` when they leave nothing in it. */
export function applySettingsChanges(docinfo: string, changes: DocumentSettingsChanges): string {
  if (!hasChanges(changes)) return docinfo;
  let out = docinfo.trim() ? docinfo : "<docinfo>\n</docinfo>";
  for (const field of FIELD_KEYS) {
    const value = changes.fields[field];
    if (value !== undefined) out = writeField(out, field, value);
  }
  const edit = (step: (root: DocinfoElement) => string | undefined) => {
    out = editing(out, step);
  };
  for (const gone of changes.packagesRemoved) {
    edit((root) => {
      const found = packagesIn(out, root).find((p) => samePackage(p, gone));
      return found && removeElement(out, found.el);
    });
  }
  for (const added of changes.packagesAdded) {
    edit((root) => {
      const present = packagesIn(out, root);
      if (present.some((p) => samePackage(p, added))) return undefined;
      const markup = `<math-package${attribute("latex-name", added.latex)}${attribute("mathjax-name", added.mathjax)}/>`;
      return insertChild(out, root, markup, present[present.length - 1]?.el);
    });
  }
  for (const gone of changes.renamesRemoved) {
    // All of them: PreTeXt runs the names of a repeated one together.
    while (scanDocinfo(out) && renamesIn(out, scanDocinfo(out)!).some((r) => sameRename(r, gone))) {
      edit((root) => removeElement(out, renamesIn(out, root).find((r) => sameRename(r, gone))!.el));
    }
  }
  for (const set of changes.renamesSet) {
    edit((root) => {
      const present = renamesIn(out, root);
      const found = present.find((r) => sameRename(r, set));
      if (found) return setInner(out, found.el, escapeContent(set.name));
      const lang = set.lang ? attribute("xml:lang", set.lang) : "";
      const markup = `<rename${attribute("element", set.element)}${lang}>${escapeContent(set.name)}</rename>`;
      return insertChild(out, root, markup, present[present.length - 1]?.el);
    });
  }
  const root = scanDocinfo(out);
  return root && !hasAttributes(out, root) && innerOf(out, root).trim() === "" ? "" : out;
}

/** What is wrong with the settings, by the field or list row it is about. */
export interface SettingsProblems {
  fields: Partial<Record<DocumentField, string>>;
  packages: Record<number, string>;
  renames: Record<number, string>;
}

export const hasProblems = (problems: SettingsProblems): boolean =>
  Object.keys(problems.fields).length + Object.keys(problems.packages).length + Object.keys(problems.renames).length > 0;

const PERCENT = String.raw`(?:100(?:\.0+)?|\d{1,2}(?:\.\d+)?)%`;
const FIELD_RULES: Partial<Record<DocumentField, [RegExp, string]>> = {
  imageWidth: [new RegExp(`^${PERCENT}$`), "Use a percentage, such as 60%."],
  imageMargins: [
    new RegExp(`^(?:auto|${PERCENT}(?:\\s+${PERCENT})?)$`),
    "Use one percentage for both sides (10%), two for left and right (5% 15%), or auto.",
  ],
  documentId: [/^\S+$/, "Leave out spaces: this is an identifier, such as fauna-guide."],
  programTimeLimit: [/^\d+$/, "Use a whole number of milliseconds, such as 25000."],
};

/**
 * What stops these settings from being saved. A value that was there before is
 * not the author's to fix on the way to changing something else, so only what
 * differs from `before` is judged.
 */
export function settingsProblems(before: DocumentSettings, after: DocumentSettings): SettingsProblems {
  const problems: SettingsProblems = { fields: {}, packages: {}, renames: {} };
  const { fields } = after;
  const changed = (field: DocumentField) => before.fields[field] !== fields[field];
  for (const [field, [pattern, message]] of Object.entries(FIELD_RULES) as [DocumentField, [RegExp, string]][]) {
    if (changed(field) && fields[field].trim() && !pattern.test(fields[field].trim())) problems.fields[field] = message;
  }
  if ((changed("shelf") || changed("blurb")) && fields.shelf.trim() && !fields.blurb.trim()) {
    problems.fields.blurb = "Write a description too: a shelf is only read along with one.";
  }
  if ((changed("edition") || changed("documentId")) && fields.edition.trim() && !fields.documentId.trim()) {
    problems.fields.documentId = "Give the document an ID too: an edition is only read along with one.";
  }
  if (changed("prefigurePreamble") && fields.prefigurePreamble.trim()) {
    const problem = xmlProblem(`<preamble xmlns:pf="https://prefigure.org">${fields.prefigurePreamble}</preamble>`);
    if (problem) problems.fields.prefigurePreamble = `This is not well-formed XML: ${problem}`;
  }
  after.packages.forEach((pkg, i) => {
    if (before.packages.some((p) => samePackage(p, pkg))) return;
    if (!pkg.latex && !pkg.mathjax) problems.packages[i] = "Name the package, or remove this row.";
    else if (!/^[A-Za-z0-9-]*$/.test(pkg.latex + pkg.mathjax)) {
      problems.packages[i] = "A package name has only letters, digits and hyphens.";
    } else if (after.packages.findIndex((p) => samePackage(p, pkg)) !== i) {
      problems.packages[i] = "This package is already listed.";
    }
  });
  after.renames.forEach((rename, i) => {
    if (before.renames.some((r) => sameRename(r, rename) && r.name === rename.name)) return;
    if (!rename.element) problems.renames[i] = "Choose what to rename, or remove this row.";
    else if (!rename.name.trim()) problems.renames[i] = "Type the new name, or remove this row.";
    else if (after.renames.findIndex((r) => sameRename(r, rename)) !== i) {
      problems.renames[i] = "This one is already renamed above.";
    }
  });
  return problems;
}

/**
 * What to tell the author about their macros. None of it stops a save: TeX is
 * not something a few expressions can judge.
 */
export function macroWarnings(macros: string): string[] {
  const code = macros.replace(/(^|[^\\])%.*$/gm, "$1");
  const warnings: string[] = [];
  const numbered = [
    ...code.matchAll(
      /\\(?:(?:re)?newcommand|providecommand|DeclareMathOperator)\*?\s*\{\s*(\\[A-Za-z]+\d[A-Za-z\d]*)\s*\}/g,
    ),
  ].map((m) => m[1]);
  if (numbered.length > 0) {
    warnings.push(
      `A macro's name can't have a digit in it (${numbered.join(", ")}). On a web page, that can stop every macro after it from working.`,
    );
  }
  if (/\\def\b/.test(code)) warnings.push("Use \\newcommand rather than \\def, so the macro works in every format.");
  if (/\\(?:usepackage|RequirePackage)\b/.test(code)) {
    warnings.push("\\usepackage doesn't work here. Add the package to the list below instead.");
  }
  return warnings;
}

const NOW_IN_BUILD_SETTINGS = "is set in the project's build settings now, not here.";
const NOTICES: Record<string, string> = {
  analytics: NOW_IN_BUILD_SETTINGS,
  brandlogo: NOW_IN_BUILD_SETTINGS,
  covers: NOW_IN_BUILD_SETTINGS,
  feedback: NOW_IN_BUILD_SETTINGS,
  html: NOW_IN_BUILD_SETTINGS,
  images: NOW_IN_BUILD_SETTINGS,
  "latex-output": NOW_IN_BUILD_SETTINGS,
  search: NOW_IN_BUILD_SETTINGS,
  directories: "is written for you in every build, and one written here is replaced.",
  event: "belongs in the <bibinfo> of the front matter now.",
  "latex-preamble": "is no longer read. List each package as a <math-package> instead.",
};

/** What in `docinfo` has no effect, or has moved, for the XML view to say so. */
export function docinfoNotices(docinfo: string): string[] {
  const names = new Set(scanDocinfo(docinfo)?.children.map((el) => el.name));
  return [...names].filter((name) => name in NOTICES).map((name) => `<${name}> ${NOTICES[name]}`);
}

/** Fields that are about one document, and so never come from the shared settings. */
const OWN_FIELDS: ReadonlySet<DocumentField> = new Set([
  "blurb", "shelf", "initialism", "documentId", "edition", "biographies", "slideAlignment",
]);
/** Fields whose shared lines go after the document's own rather than give way to them. */
const ADDITIVE_FIELDS: ReadonlySet<DocumentField> = new Set([
  "macros", "latexPreamble", "asymptotePreamble", "prefigurePreamble",
]);

const mergeLines = (own: string, shared: string): string => {
  if (!own.trim() || shared.includes(own.trim())) return shared;
  return own.includes(shared) ? own : `${own.trimEnd()}\n${shared}`;
};

/** `own` with what it lacks filled in from `shared`. */
export function mergeSharedSettings(own: DocumentSettings, shared: DocumentSettings): DocumentSettings {
  const fields = { ...own.fields };
  for (const field of FIELD_KEYS) {
    const theirs = shared.fields[field].trim();
    if (!theirs || OWN_FIELDS.has(field) || own.repeated.has(field)) continue;
    if (ADDITIVE_FIELDS.has(field)) fields[field] = mergeLines(fields[field], theirs);
    else if (!fields[field].trim()) fields[field] = theirs;
  }
  return {
    ...own,
    fields,
    packages: [...own.packages, ...shared.packages.filter((p) => !own.packages.some((q) => samePackage(p, q)))],
    renames: [...own.renames, ...shared.renames.filter((r) => !own.renames.some((s) => sameRename(r, s)))],
  };
}

/** Whether `shared` holds anything {@link mergeSharedSettings} would bring in. */
export const hasSharedSettings = (shared: DocumentSettings): boolean =>
  shared.packages.length > 0 ||
  shared.renames.length > 0 ||
  FIELD_KEYS.some((field) => !OWN_FIELDS.has(field) && shared.fields[field].trim() !== "");
