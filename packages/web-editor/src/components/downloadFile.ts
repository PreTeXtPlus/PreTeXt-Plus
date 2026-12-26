import type { ProjectFile } from "../types/editor";
import { fileName } from "../interactives";

/**
 * Save a copy of `file` to the author's computer. A text file is saved as it is
 * in the editor, unsaved edits included; an upload comes from the host.
 */
export function downloadProjectFile(file: ProjectFile): void {
  const blobUrl = file.binary ? null : URL.createObjectURL(new Blob([file.source], { type: "text/plain" }));
  const url = blobUrl ?? file.url;
  if (!url) return;
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName(file.path);
  document.body.append(link);
  link.click();
  link.remove();
  if (blobUrl) setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
}
