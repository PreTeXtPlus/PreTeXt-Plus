import type { DocumentField, SettingsProblems } from "../../docinfo/documentSettings";

/** Which panel each field is on, to take the author to a problem. */
export const PANEL_FIELDS = {
  general: ["blurb", "shelf", "initialism", "documentId", "edition", "biographies", "slideAlignment"],
  math: ["macros", "numberEquations"],
  images: ["imageWidth", "imageMargins", "latexPreamble", "asymptotePreamble", "prefigurePreamble"],
  names: ["xrefText"],
  code: [
    "programLanguage", "parsonsLanguage", "programDownload", "programTimeLimit",
    "compilerArgs", "linkerArgs", "interpreterArgs",
  ],
} satisfies Record<string, DocumentField[]>;

export type PanelId = keyof typeof PANEL_FIELDS;

/** How many problems a panel has something to show for. */
export const problemsOn = (panel: PanelId, problems: SettingsProblems): number =>
  PANEL_FIELDS[panel].filter((field: DocumentField) => problems.fields[field]).length +
  (panel === "math" ? Object.keys(problems.packages).length : 0) +
  (panel === "names" ? Object.keys(problems.renames).length : 0);
