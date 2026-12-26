/**
 * Links to the project's files in the live preview.
 *
 * `<dataurl source="data/budget.xlsx">` links to `external/data/budget.xlsx`,
 * which a build ships beside its pages. The preview is one page, and its
 * renderer takes every link to somewhere else in the output for a link to
 * another division: it drops the address, marks the link disabled and names
 * the "division" in `data-ptx-division`. So a link whose division is one of the
 * project's files is given its address back, and named for the file instead.
 */
import type { ProjectFile } from "../types/editor";
import { fileName } from "../interactives";

/** The attribute a rewritten link names its file by: the file's `path`. */
const FILE_LINK_ATTRIBUTE = "data-ptx-project-file";

const DISABLED_LINK = /<a(?=[\s>])((?:[^>"']|"[^"]*"|'[^']*')*?)\sdata-ptx-division="external\/([^"]*)"((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
/** What the renderer put on the link to say that it goes nowhere. */
const DISABLED_ATTRIBUTES = /\s(?:href|title|style|target|aria-disabled)=(?:"[^"]*"|'[^']*')/gi;

const escapeAttribute = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** `html` with each link to one of `files` made to download it. */
export function linkProjectFiles(html: string, files: readonly ProjectFile[] | undefined): string {
  if (!files?.length) return html;
  // The renderer takes a page's ending off what it thinks is a division's.
  const byName = new Map(files.map((file) => [file.path.replace(/\.html?$/i, ""), file]));
  return html.replace(DISABLED_LINK, (whole, before: string, name: string, after: string) => {
    const file = byName.get(name.replace(/&amp;/g, "&"));
    if (!file) return whole;
    const kept = `${before}${after}`.replace(DISABLED_ATTRIBUTES, "");
    const label = escapeAttribute(fileName(file.path));
    return `<a${kept} href="${escapeAttribute(file.url ?? "#")}" download="${label}" title="Download ${label}" ${FILE_LINK_ATTRIBUTE}="${escapeAttribute(file.path)}">`;
  });
}

/** The path of the project file a click in the preview asks for, if it is on a link to one. */
export function projectFileForClick(target: EventTarget | null): string | undefined {
  const node = target as Node | null;
  const element = node?.nodeType === 1 ? (node as Element) : node?.parentElement;
  return element?.closest(`a[${FILE_LINK_ATTRIBUTE}]`)?.getAttribute(FILE_LINK_ATTRIBUTE) ?? undefined;
}
