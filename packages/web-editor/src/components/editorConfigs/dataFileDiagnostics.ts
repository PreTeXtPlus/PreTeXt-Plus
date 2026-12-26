/**
 * Checks what a program is given to read: the IDs in a `<program>`'s
 * `add-files`, and the data files placed for it with `<plus:datafile ref/>`.
 *
 * PreTeXt stops a build at an `add-files` ID that nothing in the document has,
 * so the easy mistake (naming a data file and never placing it) costs a whole
 * build to find. This finds it as the author types.
 *
 * Published with the placement markers (see `usePlacementDiagnostics.ts`), whose
 * input it shares. Where it cannot be sure that an ID is missing it says nothing.
 */

import { fileName } from "../../interactives";
import {
  blankInert,
  parsePlacements,
  parseProgramFileRefs,
  qualifiedIdentifier,
} from "../../sectionUtils";
import type { ProjectFile, SourceFormat } from "../../types/editor";
import type { PlacementCheckInput, PlacementProblem } from "./placementDiagnostics";

/** Where each format writes an identifier: `xml:id="x"`, `\label{x}`, `{#x}`. */
const WRITTEN_ID_RE = /(?:\bxml:id\s*=\s*["']|\\label\{|\{#)([A-Za-z0-9_-]+)/g;

/** Every identifier written in `source`, leaving out comments and verbatim text. */
export function writtenIds(source: string, sourceFormat: SourceFormat): string[] {
  const scanned = blankInert(source, sourceFormat, { startTags: true });
  return Array.from(scanned.matchAll(WRITTEN_ID_RE), (m) => m[1]);
}

/** What is wrong with what the programs in `text`, the open buffer's live source, are given. */
export function findDataFileProblems(text: string, input: PlacementCheckInput): PlacementProblem[] {
  const files: readonly ProjectFile[] = input.dataFiles ?? [];
  const here = parsePlacements(text, input.sourceFormat);
  const problems: PlacementProblem[] = [];

  for (const { tag, ref, index, length } of here) {
    const file = tag === "datafile" ? files.find((f) => f.ref === ref) : undefined;
    if (!file?.binary) continue;
    problems.push({
      index,
      length,
      severity: "warning",
      message:
        `${fileName(file.path)} is kept as an upload, and a program can only read a data file kept as text. ` +
        `Nothing will be put here.`,
    });
  }

  const programFiles = input.sourceFormat === "pretext" ? parseProgramFileRefs(text) : [];
  if (programFiles.length === 0) return problems;

  const placements = [...input.elsewhere, ...here];
  const known = new Set([...(input.idsElsewhere ?? []), ...writtenIds(text, input.sourceFormat)]);
  for (const { tag, ref, instance } of placements) {
    if (tag !== "datafile" || !files.some((f) => f.ref === ref && !f.binary)) continue;
    known.add(instance ? qualifiedIdentifier(ref, instance) : ref);
  }
  // Something inside a record placed under an instance has that name on its ID.
  const instances = [...new Set(placements.flatMap((p) => (p.instance ? [p.instance] : [])))];
  const isKnown = (id: string) =>
    known.has(id) ||
    instances.some((name) => id.endsWith(`-${name}`) && known.has(id.slice(0, -name.length - 1)));

  for (const { id, index, length } of programFiles) {
    if (isKnown(id)) continue;
    const byRef = files.find((f) => f.ref === id);
    const byName = files.find((f) => fileName(f.path) === id);
    const message = byRef?.binary
      ? `${fileName(byRef.path)} is kept as an upload, and a program can only read a data file kept as text. A build will stop here.`
      : byRef
        ? `The data file "${id}" isn't in the document, so a build will stop here. ` +
          `Put <plus:datafile ref="${id}"/> on the same page as this program.`
        : byName
          ? `A build will stop here: add-files takes a data file's ID, not its file name. Use "${byName.ref}".`
          : `Nothing in the project has the ID "${id}", so a build will stop here.`;
    problems.push({ index, length, severity: "error", message });
  }
  return problems;
}
