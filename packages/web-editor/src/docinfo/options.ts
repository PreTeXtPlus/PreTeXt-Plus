/**
 * What the Document Settings dialog offers to choose from.
 */
export interface Choice {
  value: string;
  label: string;
}

/**
 * What a document may call by another name: the `@element` of a `<rename>`,
 * labelled with what PreTeXt prints for it in English (`localizations/en-US.xml`,
 * whose string-ids these are). The four types of exercise are one element told
 * apart by where it is.
 */
export const RENAMEABLE: readonly { group: string; choices: readonly Choice[] }[] = [
  {
    group: "Exercises",
    choices: [
      { value: "exercise-inline", label: "Checkpoint (an exercise in a section)" },
      { value: "exercise-divisional", label: "Exercise (in an Exercises division)" },
      { value: "exercise-worksheet", label: "Worksheet Exercise" },
      { value: "exercise-reading", label: "Reading Question" },
      { value: "exercisegroup", label: "Exercise Group" },
      { value: "hint", label: "Hint" },
      { value: "answer", label: "Answer" },
      { value: "solution", label: "Solution" },
    ],
  },
  {
    group: "Projects",
    choices: [
      { value: "activity", label: "Activity" },
      { value: "exploration", label: "Exploration" },
      { value: "investigation", label: "Investigation" },
      { value: "project", label: "Project" },
      { value: "task", label: "Task" },
    ],
  },
  {
    group: "Examples",
    choices: [
      { value: "example", label: "Example" },
      { value: "question", label: "Question" },
      { value: "problem", label: "Problem" },
    ],
  },
  {
    group: "Theorems and definitions",
    choices: [
      { value: "theorem", label: "Theorem" },
      { value: "corollary", label: "Corollary" },
      { value: "lemma", label: "Lemma" },
      { value: "algorithm", label: "Algorithm" },
      { value: "proposition", label: "Proposition" },
      { value: "claim", label: "Claim" },
      { value: "fact", label: "Fact" },
      { value: "identity", label: "Identity" },
      { value: "proof", label: "Proof" },
      { value: "axiom", label: "Axiom" },
      { value: "conjecture", label: "Conjecture" },
      { value: "principle", label: "Principle" },
      { value: "heuristic", label: "Heuristic" },
      { value: "hypothesis", label: "Hypothesis" },
      { value: "assumption", label: "Assumption" },
      { value: "definition", label: "Definition" },
    ],
  },
  {
    group: "Remarks and asides",
    choices: [
      { value: "remark", label: "Remark" },
      { value: "convention", label: "Convention" },
      { value: "note", label: "Note" },
      { value: "observation", label: "Observation" },
      { value: "warning", label: "Warning" },
      { value: "insight", label: "Insight" },
      { value: "computation", label: "Computation" },
      { value: "technology", label: "Technology" },
      { value: "data", label: "Data" },
      { value: "aside", label: "Aside" },
      { value: "biographical", label: "Biographical Aside" },
      { value: "historical", label: "Historical Aside" },
      { value: "assemblage", label: "Assemblage" },
    ],
  },
  {
    group: "Figures and lists",
    choices: [
      { value: "figure", label: "Figure" },
      { value: "table", label: "Table" },
      { value: "listing", label: "Listing" },
      { value: "list", label: "List" },
    ],
  },
  {
    group: "Divisions",
    choices: [
      { value: "part", label: "Part" },
      { value: "chapter", label: "Chapter" },
      { value: "section", label: "Section" },
      { value: "subsection", label: "Subsection" },
      { value: "subsubsection", label: "Subsubsection" },
      { value: "appendix", label: "Appendix" },
      { value: "exercises", label: "Exercises" },
      { value: "worksheet", label: "Worksheet" },
      { value: "handout", label: "Handout" },
      { value: "reading-questions", label: "Reading Questions" },
      { value: "solutions", label: "Solutions" },
      { value: "glossary", label: "Glossary" },
      { value: "references", label: "References" },
      { value: "objectives", label: "Objectives" },
      { value: "outcomes", label: "Outcomes" },
    ],
  },
];

/**
 * `defaults/xrefs/@text`, each shown as what a reader sees where Section 6 cites
 * Theorem 5.2, "Euclid". `custom` is left out: as a default it leaves every
 * cross-reference without text of its own blank.
 */
export const XREF_STYLES: readonly Choice[] = [
  { value: "type-global", label: "Theorem 5.2" },
  { value: "type-local", label: "Theorem 2" },
  { value: "type-hybrid", label: "Theorem 2 within its section, Theorem 5.2 elsewhere" },
  { value: "global", label: "5.2" },
  { value: "local", label: "2" },
  { value: "hybrid", label: "2 within its section, 5.2 elsewhere" },
  { value: "type-global-title", label: "Theorem 5.2 Euclid" },
  { value: "type-local-title", label: "Theorem 2 Euclid" },
  { value: "phrase-global", label: "Theorem 2 of Section 5" },
  { value: "phrase-hybrid", label: "Theorem 2 within its section, Theorem 2 of Section 5 elsewhere" },
  { value: "title", label: "Euclid (blank if there is no title)" },
];

/** The languages PreTeXt knows a `<program>` by (`programming-language-key` in pretext-common.xsl). */
export const PROGRAM_LANGUAGES: readonly Choice[] = [
  { value: "basic", label: "BASIC" },
  { value: "c", label: "C" },
  { value: "cpp", label: "C++" },
  { value: "clojure", label: "Clojure" },
  { value: "clisp", label: "Common Lisp" },
  { value: "css", label: "CSS" },
  { value: "elisp", label: "Emacs Lisp" },
  { value: "fsharp", label: "F#" },
  { value: "gdscript", label: "GDScript" },
  { value: "go", label: "Go" },
  { value: "html", label: "HTML" },
  { value: "java", label: "Java" },
  { value: "javascript", label: "JavaScript" },
  { value: "kotlin", label: "Kotlin" },
  { value: "latex", label: "LaTeX" },
  { value: "lisp", label: "Lisp" },
  { value: "llvm", label: "LLVM" },
  { value: "lua", label: "Lua" },
  { value: "matlab", label: "MATLAB" },
  { value: "ml", label: "ML" },
  { value: "ocaml", label: "OCaml" },
  { value: "octave", label: "Octave" },
  { value: "pascal", label: "Pascal" },
  { value: "perl", label: "Perl" },
  { value: "python", label: "Python" },
  { value: "python3", label: "Python 3 (with more libraries, on Runestone)" },
  { value: "r", label: "R" },
  { value: "racket", label: "Racket" },
  { value: "s", label: "S" },
  { value: "splus", label: "S-PLUS" },
  { value: "sage", label: "Sage" },
  { value: "sas", label: "SAS" },
  { value: "scheme", label: "Scheme" },
  { value: "sql", label: "SQL" },
  { value: "tex", label: "TeX" },
  { value: "vbscript", label: "VBScript" },
  { value: "vbasic", label: "Visual Basic" },
  { value: "xml", label: "XML" },
  { value: "xslt", label: "XSLT" },
];

/** Packages whose LaTeX and MathJax versions go by one name, offered as an author types. */
export const KNOWN_PACKAGES: readonly string[] = [
  "braket",
  "cancel",
  "cases",
  "empheq",
  "extpfeil",
  "gensymb",
  "mathtools",
  "mhchem",
  "physics",
  "upgreek",
];
