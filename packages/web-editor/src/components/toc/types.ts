import type { Division, DivisionType } from "../../types/sections";
import type { SnippetSourceFormat, SourceFormat } from "../../types/editor";
import { displayTitle, isMatterDivisionType, slugifyTitle } from "../../sectionUtils";

/** Draft state for the inline division edit form. */
export interface EditDraft {
  title: string;
  type: DivisionType;
  xmlId: string;
  sourceFormat: SourceFormat;
}

export const SOURCE_FORMAT_LABELS: Record<SourceFormat, string> = {
  pretext: "PreTeXt",
  latex: "LaTeX",
  markdown: "Markdown",
};

/** A snippet's formats: the prose ones, plus verbatim text. */
export const SNIPPET_FORMAT_LABELS: Record<SnippetSourceFormat, string> = {
  ...SOURCE_FORMAT_LABELS,
  raw: "Raw text",
};

export const TYPE_LABELS: Record<string, string> = {
  book: "Book",
  article: "Art",
  slideshow: "Slides",
  part: "Part",
  chapter: "Ch",
  introduction: "Intro",
  conclusion: "Conc",
  section: "§",
  worksheet: "WS",
  handout: "HO",
  exercises: "Ex",
  references: "Ref",
  glossary: "Gls",
  solutions: "Sol",
  "reading-questions": "RQ",
  frontmatter: "Front",
  preface: "Pref",
  acknowledgement: "Ack",
  dedication: "Ded",
  biography: "Bio",
  contributors: "Contrib",
  backmatter: "Back",
  appendix: "App",
  index: "Idx",
  colophon: "Coloph",
};

/**
 * Short, lowercase, NCName-safe prefix for a division type, used to seed a
 * brand-new division's `xml:id` (e.g. "ws-my-title" for a worksheet) — see
 * SectionEditForm's title-to-id sync.
 */
export const DIVISION_ID_PREFIXES: Record<DivisionType, string> = {
  book: "bk",
  article: "art",
  slideshow: "slides",
  part: "pt",
  chapter: "ch",
  section: "sec",
  subsection: "subsec",
  subsubsection: "subsubsec",
  introduction: "intro",
  conclusion: "conc",
  worksheet: "ws",
  handout: "ho",
  exercises: "ex",
  references: "ref",
  glossary: "gloss",
  solutions: "sol",
  "reading-questions": "rq",
  paragraphs: "para",
  // A document has one of each, so the type is the whole id (`deriveXmlId`
  // of an untitled division is its prefix) — and the name `pretext new` and
  // an import give the same division.
  frontmatter: "frontmatter",
  preface: "pref",
  acknowledgement: "ack",
  dedication: "ded",
  biography: "bio",
  contributors: "contrib",
  backmatter: "backmatter",
  appendix: "app",
  index: "idx",
  colophon: "coloph",
};

/**
 * The `xml:id` a new division of `type` titled `title` should get:
 * `<type-abbrev>-<title-slug>`, e.g. "ws-my-title" for a worksheet.
 *
 * Shared, rather than private to SectionEditForm, because a new division's
 * draft is seeded with an id before the form is ever rendered — the two have
 * to agree, or the id the author sees jumps the first time they touch Title.
 */
export function deriveXmlId(type: DivisionType, title: string): string {
  const prefix = DIVISION_ID_PREFIXES[type] ?? "sec";
  const slug = slugifyTitle(title);
  return slug ? `${prefix}-${slug}` : prefix;
}

export const TYPE_FULL_LABELS: Record<string, string> = {
  book: "Book",
  article: "Article",
  slideshow: "Slideshow",
  part: "Part",
  chapter: "Chapter",
  section: "Section",
  worksheet: "Worksheet",
  handout: "Handout",
  exercises: "Exercises",
  references: "References",
  glossary: "Glossary",
  solutions: "Solutions",
  "reading-questions": "Reading Questions",
  introduction: "Introduction",
  conclusion: "Conclusion",
  subsection: "Subsection",
  subsubsection: "Subsubsection",
  paragraphs: "Paragraphs",
  frontmatter: "Front Matter",
  preface: "Preface",
  acknowledgement: "Acknowledgement",
  dedication: "Dedication",
  biography: "Biography",
  contributors: "Contributors",
  backmatter: "Back Matter",
  appendix: "Appendix",
  index: "Index",
  colophon: "Colophon",
};

/**
 * Division types that need no title of their own: PreTeXt names the division
 * for what it is ("Preface", "Index"), or — an introduction, front and back
 * matter — prints no heading for it at all.
 */
const TITLE_OPTIONAL_TYPES: ReadonlySet<DivisionType> = new Set<DivisionType>([
  "introduction",
  "conclusion",
  "frontmatter",
  "backmatter",
  "preface",
  "acknowledgement",
  "dedication",
  "biography",
  "contributors",
  "index",
  "colophon",
]);

/** Whether a division of `type` may be left untitled. */
export function isTitleOptional(type: DivisionType | null | undefined): boolean {
  return !!type && TITLE_OPTIONAL_TYPES.has(type);
}

/**
 * The name a division is shown under: its title as plain text (markup
 * stripped — see `displayTitle`). An untitled division of a type that needs
 * no title (see {@link isTitleOptional}) shows its type name ("Introduction",
 * "Front Matter") rather than reading as untitled. Empty when there is
 * genuinely no title.
 */
export const divisionDisplayTitle = (
  division: Pick<Division, "title" | "type"> & Partial<Pick<Division, "sourceFormat">>,
): string =>
  displayTitle({ title: division.title ?? "", sourceFormat: division.sourceFormat ?? "pretext" }) ||
  (isTitleOptional(division.type) ? TYPE_FULL_LABELS[division.type] : "");

/**
 * Root document types the author can switch between from the TOC's root
 * "Edit properties" form. Slideshow exists as a division type but isn't
 * offered as a switch target yet.
 */
export const SWITCHABLE_ROOT_TYPES: DivisionType[] = ["article", "book"];

/** Division types that can be freely reordered (not positionally constrained). */
export const REGULAR_DIVISION_TYPES: DivisionType[] = [
  "part",
  "chapter",
  "section",
  "subsection",
  "subsubsection",
  "worksheet",
  "handout",
  "exercises",
  "references",
  "glossary",
  "solutions",
  "reading-questions",
];

/** Returns true for division types that can be freely reordered. */
export function isRegularDivision(type: string): boolean {
  return type !== "introduction" && type !== "conclusion";
}

/**
 * Specialized divisions that may stand in for a subdivision at any level.
 * `paragraphs` is not among them: it's a lightweight block division, not
 * something to create from the TOC. An existing one still shows its own type
 * (see `getSelectableDivisionTypes`); it just isn't offered as a choice.
 */
const FLEXIBLE_DIVISION_TYPES: DivisionType[] = [
  "worksheet",
  "handout",
  "exercises",
  "references",
  "glossary",
  "solutions",
  "reading-questions",
];

/**
 * Which division types may be placed as a direct child of a given parent
 * division type. Deliberately **total** over `DivisionType`: a partial map
 * would silently fall back to "every type is allowed" for any parent left
 * out, which is how invalid choices reached the Type dropdown before. Adding
 * a new `DivisionType` is therefore a type error until its rule is stated
 * here.
 *
 * An empty list means the type holds no divisions at all (its content is
 * leaf material: exercises, bibliography entries, paragraphs, …), so nothing
 * can be nested under it — see `canContainDivisions`.
 *
 * `introduction`/`conclusion` are absent from every list on purpose: they're
 * positionally constrained (first/last within their parent), so they're never
 * offered as a *choice*. A division that already is one keeps its type — see
 * `getSelectableDivisionTypes`.
 *
 * `frontmatter`/`backmatter` are positionally constrained too, but they are
 * listed — last, so they are never the default — because the Contents tree is
 * where one is created. They are offered only for a *new* child, and only
 * until the parent has one: see `getSelectableDivisionTypes`.
 */
export const ALLOWED_CHILD_DIVISION_TYPES: Record<
  DivisionType,
  DivisionType[]
> = {
  // Chapter first: it's a book's usual child, and the head of each list is
  // what a newly added child defaults to (`defaultChildDivisionType`).
  book: ["chapter", "part", "frontmatter", "backmatter"],
  article: ["section", ...FLEXIBLE_DIVISION_TYPES, "frontmatter", "backmatter"],
  // A deck has the title page an article does, and nothing after its slides.
  slideshow: ["section", "frontmatter"],
  part: ["chapter"],
  chapter: ["section", ...FLEXIBLE_DIVISION_TYPES],
  section: ["subsection", ...FLEXIBLE_DIVISION_TYPES],
  subsection: ["subsubsection", ...FLEXIBLE_DIVISION_TYPES],
  subsubsection: [...FLEXIBLE_DIVISION_TYPES],
  // A worksheet/handout divides into <page>s, which aren't a `DivisionType`,
  // and `paragraphs` is no longer offered anywhere — so there's nothing left
  // to nest under either.
  worksheet: [],
  handout: [],
  introduction: [],
  conclusion: [],
  exercises: [],
  references: [],
  glossary: [],
  solutions: [],
  "reading-questions": [],
  paragraphs: [],
  // What front and back matter hold. These are a book's lists: an article's
  // frontmatter holds no divisions at all (its abstract is written in the
  // frontmatter's own body), which `allowedChildTypes` accounts for.
  // (`contributors` is a preface's, not the frontmatter's own.)
  frontmatter: [
    "preface",
    "acknowledgement",
    "dedication",
    "biography",
    "colophon",
  ],
  backmatter: [
    "appendix",
    "solutions",
    "references",
    "glossary",
    "index",
    "colophon",
  ],
  // An appendix divides like a chapter does.
  appendix: ["section", ...FLEXIBLE_DIVISION_TYPES],
  // The rest hold prose, not divisions.
  preface: [],
  acknowledgement: [],
  dedication: [],
  biography: [],
  contributors: [],
  index: [],
  colophon: [],
};

/**
 * What a type alone cannot say about which children a division may take:
 * where the division sits, and what it already holds. Every field is optional
 * and an omitted one restricts nothing, so a caller that knows only the type
 * gets the type's own rule.
 */
export interface ChildDivisionContext {
  /**
   * The type of the project's root. Decides what a `<frontmatter>` holds: a
   * book's has prefaces and the like, an article's or a slideshow's nothing
   * but its own body.
   */
  rootType?: DivisionType | null;
  /**
   * The types of the divisions the parent already places. A document has one
   * `<frontmatter>` and one `<backmatter>`, so a parent holding either is not
   * offered a second.
   */
  siblingTypes?: readonly DivisionType[];
  /**
   * True while choosing the type of a division that does not exist yet — the
   * only time front or back matter is offered. An existing division is never
   * turned into one (its body would be a chapter's), nor one into anything
   * else.
   */
  creating?: boolean;
}

/**
 * The nesting rule for `type`, or `null` when there is none to apply: a
 * division whose type the host never supplied (it's derived from the source,
 * and LaTeX carries none) or one tagged with something outside
 * `DivisionType`. Callers treat `null` as "no restriction known" — the
 * unrestricted behaviour that predates these rules — rather than as "nothing
 * is allowed".
 */
function allowedChildTypes(
  type: DivisionType | null | undefined,
  { rootType }: ChildDivisionContext = {},
): DivisionType[] | null {
  if (!type) return null;
  if (type === "frontmatter" && (rootType === "article" || rootType === "slideshow")) {
    return [];
  }
  return ALLOWED_CHILD_DIVISION_TYPES[type] ?? null;
}

/**
 * The types a *new* child of `parentType` may be given, in the order they are
 * offered: the parent's rule, less a `<frontmatter>` or `<backmatter>` it
 * already has. `null` when there is no rule to apply (see `allowedChildTypes`).
 */
function creatableChildTypes(
  parentType: DivisionType | null | undefined,
  context: ChildDivisionContext = {},
): DivisionType[] | null {
  const allowed = allowedChildTypes(parentType, context);
  if (!allowed) return null;
  const placed = context.siblingTypes ?? [];
  return allowed.filter((t) => !isMatterDivisionType(t) || !placed.includes(t));
}

/**
 * True when divisions may be nested inside a division of this type — when
 * there is at least one type a new child of it could be given.
 */
export function canContainDivisions(
  type: DivisionType | null | undefined,
  context: ChildDivisionContext = {},
): boolean {
  const creatable = creatableChildTypes(type, context);
  return creatable === null || creatable.length > 0;
}

/**
 * The type a newly created child of `parentType` should get — the first type
 * the parent actually allows, so a new division is valid the moment it's
 * added (a new child of a `<book>` is a chapter, not a section). Falls back to
 * `"section"` when the parent is unknown or holds no divisions at all.
 */
export function defaultChildDivisionType(
  parentType: DivisionType | null | undefined,
  context: ChildDivisionContext = {},
): DivisionType {
  return creatableChildTypes(parentType, context)?.[0] ?? "section";
}

/**
 * Returns the division types that should be offered in the "Type" dropdown
 * for a division nested under `parentType`. When there's no rule to apply —
 * no parent at all, or a parent whose type is unknown (see
 * `allowedChildTypes`) — every regular type stays selectable.
 *
 * `currentType` — the type the division actually has — is always included,
 * even when the parent doesn't allow it (an `<introduction>`, or a child left
 * stranded by an edit to its parent's type). The dropdown is what the form
 * displays *and* what Save persists, so a type missing from the list would be
 * shown as some other type and silently rewritten on save.
 *
 * Front and back matter are the exception in both directions. They are
 * offered only to a division being created (`context.creating`), and only
 * while the parent has none (`context.siblingTypes`); and a division that
 * already is one is offered nothing else, since neither its body nor its place
 * in the document would suit any other type.
 */
export function getSelectableDivisionTypes(
  parentType: DivisionType | null | undefined,
  currentType?: DivisionType | null,
  context: ChildDivisionContext = {},
): DivisionType[] {
  if (!context.creating && isMatterDivisionType(currentType)) return [currentType];
  const allowed = (
    (context.creating
      ? creatableChildTypes(parentType, context)
      : allowedChildTypes(parentType, context)) ?? REGULAR_DIVISION_TYPES
  ).filter((t) => context.creating || !isMatterDivisionType(t));
  if (!currentType || allowed.includes(currentType)) return allowed;
  return [currentType, ...allowed];
}

/**
 * The Type dropdown's options for a division of type `currentType`.
 *
 * A root offers article/book, the two root elements that can be freely
 * swapped: they hold the same children, so switching leaves the document
 * valid. A root type outside that set (a slideshow) is offered as the *only*
 * option, not prepended to the switchable ones. Article and slideshow do not
 * hold the same children — a deck's <slide>s are illegal in an article, and a
 * slideshow's build targets stop existing — so converting is a rewrite of the
 * document, not a change of one tag. The list still always contains the stored
 * type, which is the guarantee `getSelectableDivisionTypes` gives every other
 * division.
 */
export function divisionTypeOptions(
  currentType: DivisionType,
  { isRoot = false, parentType = null, ...context }: {
    isRoot?: boolean;
    parentType?: DivisionType | null;
  } & ChildDivisionContext,
): DivisionType[] {
  if (!isRoot) return getSelectableDivisionTypes(parentType, currentType, context);
  return SWITCHABLE_ROOT_TYPES.includes(currentType)
    ? SWITCHABLE_ROOT_TYPES
    : [currentType];
}

/** Introduction must be first, conclusion must be last within a parent. */
export function validateDivisionOrder(divisions: Division[]): boolean {
  const introIdx = divisions.findIndex((d) => d.type === "introduction");
  const conclusionIdx = divisions.findIndex((d) => d.type === "conclusion");
  return (
    (introIdx === -1 || introIdx === 0) &&
    (conclusionIdx === -1 || conclusionIdx === divisions.length - 1)
  );
}
