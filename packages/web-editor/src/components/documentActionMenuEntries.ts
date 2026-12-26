import { formatPretext } from "@pretextbook/format";
import { isSourceFormat, type EditorLanguage, type SourceFormat } from "../types/editor";
import type { MenuEntry } from "./MenuDropdown";

/**
 * The docinfo editor is named for what the project's format keeps in it — the
 * project's, not the open buffer's: it edits the one `<docinfo>` whatever is
 * open, so its name must not change between a division and a TikZ asset.
 */
const docinfoNaming = (
  docinfoFormat: SourceFormat,
): { label: string; title: string } =>
  docinfoFormat === "latex"
    ? {
        label: "Edit Preamble…",
        title: "Edit the LaTeX preamble shared by the whole project",
      }
    : {
        label: "Edit Macros…",
        title: "Edit the math macros shared by the whole project",
      };

export interface DocumentActionEntriesArgs {
  /** Current source content; passed to the formatter for "Format PreTeXt". */
  content: string;
  /** What the open buffer is written in; decides the actions that act on it. */
  sourceFormat: EditorLanguage;
  /**
   * The project's format (its root division's), which names the docinfo
   * editor. Defaults to the buffer's, for a buffer that is a document.
   */
  docinfoFormat?: SourceFormat;
  readOnly?: boolean;
  /** Called with the formatted content after a successful format operation. */
  onContentChange: (newContent: string) => void;
  onOpenImport?: () => void;
  onOpenClean?: () => void;
  onOpenDocinfoEditor: () => void;
  onOpenAssets?: () => void;
  hideAssets?: boolean;
  onOpenSnippets?: () => void;
  hideSnippets?: boolean;
  /** Data files are listed with the snippets, and hidden with them. */
  onOpenDataFiles?: () => void;
  onOpenExercises?: () => void;
  onOpenInteractives?: () => void;
  hideExercises?: boolean;
  onShowFullSource: () => void;
}

/**
 * The document-level actions — Format PreTeXt, Import, Clean up LaTeX, Edit
 * Macros/Preamble, Assets, Snippets, Exercises, Data Files, Display Full Source — as opposed to the
 * generic Monaco commands (Go to Line, Toggle Comment, …). Shared between
 * `CodeEditorMenu`'s Tools menu and `TopBar`'s File menu so the two can never
 * drift apart.
 */
export function buildDocumentActionEntries({
  content,
  sourceFormat,
  // A drawing language (TeX, Asymptote, Python) is an asset's; the project is PreTeXt.
  docinfoFormat = isSourceFormat(sourceFormat) ? sourceFormat : "pretext",
  readOnly,
  onContentChange,
  onOpenImport,
  onOpenClean,
  onOpenDocinfoEditor,
  onOpenAssets,
  hideAssets,
  onOpenSnippets,
  hideSnippets,
  onOpenDataFiles,
  onOpenExercises,
  onOpenInteractives,
  hideExercises,
  onShowFullSource,
}: DocumentActionEntriesArgs): MenuEntry[] {
  const entries: MenuEntry[] = [];
  if (!readOnly) {
    if (sourceFormat === "pretext") {
      entries.push({
        kind: "item",
        key: "format",
        label: "Format PreTeXt",
        title: "Tidy the indentation so the source is easier to read",
        onSelect: () => {
          try {
            onContentChange(formatPretext(content));
          } catch (error) {
            console.error("Error formatting:", error);
            alert("Couldn't format this source. Check for a tag that isn't closed, then try again.");
          }
        },
      });
      // Import fits its result to a division (retargeting its sections one rung
      // below it), so it is only offered while one is open.
      if (onOpenImport) {
        entries.push({
          kind: "item",
          key: "import",
          label: "Import…",
          title:
            "Bring in text from LaTeX, Markdown, Word or another document",
          onSelect: onOpenImport,
        });
      }
    }
    if (onOpenClean) {
      entries.push({
        kind: "item",
        key: "clean",
        label: "Clean Up LaTeX…",
        title: "Find and fix LaTeX commands that won't carry over",
        onSelect: onOpenClean,
      });
    }
    entries.push({
      kind: "item",
      key: "docinfo",
      ...docinfoNaming(docinfoFormat),
      onSelect: onOpenDocinfoEditor,
    });
    if (onOpenAssets && !hideAssets) {
      entries.push({
        kind: "item",
        key: "assets",
        label: "New Image…",
        title: "Add an image to the project",
        onSelect: onOpenAssets,
      });
    }
    if (onOpenSnippets && !hideSnippets) {
      entries.push({
        kind: "item",
        key: "snippets",
        label: "New Snippet…",
        title: "Add a block of text you can reuse in several places",
        onSelect: onOpenSnippets,
      });
    }
    if (onOpenExercises && !hideExercises) {
      entries.push({
        kind: "item",
        key: "exercises",
        label: "New Exercise…",
        title: "Add an interactive exercise to the project",
        onSelect: onOpenExercises,
      });
    }
    if (onOpenInteractives && !hideExercises) {
      entries.push({
        kind: "item",
        key: "interactives",
        label: "New Interactive…",
        title: "Add an interactive to the project: a script of yours, or a Doenet activity",
        onSelect: onOpenInteractives,
      });
    }
    if (onOpenDataFiles && !hideSnippets) {
      entries.push({
        kind: "item",
        key: "data-files",
        label: "New Data File…",
        title: "Add a spreadsheet or other file for readers to download",
        onSelect: onOpenDataFiles,
      });
    }
  }
  entries.push({
    kind: "item",
    key: "full-source",
    label: "Display Full Source",
    title: "Show the source of the whole project in one place",
    onSelect: onShowFullSource,
  });
  return entries;
}
