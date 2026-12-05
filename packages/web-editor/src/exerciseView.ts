/**
 * The unified project-exercise view: a single join of the two things the
 * editor tracks for exercises, which can otherwise drift apart —
 *
 *   1. `<plus:exercise ref="..."/>` placeholders parsed out of division content
 *      (what the document *references*), and
 *   2. the DB-backed project-exercise pool (what actually *exists*).
 *
 * Mirrors `snippetView.ts` — see `assetView.ts` for the reasoning behind the
 * joined-row shape.
 */
import type { Exercise } from "./types/editor";
import type { Division } from "./types/sections";
import { parseExercisePlacements, type ExercisePlacementTag } from "./sectionUtils";
import { isInteractive } from "./interactives";

/**
 * The reconciliation state of one exercise reference:
 *   - `linked`   — referenced in the document *and* backed by a project exercise.
 *   - `unlinked` — referenced in the document but with no backing exercise.
 *   - `unused`   — a project exercise not referenced anywhere in the document yet.
 */
export type ExerciseStatus = "linked" | "unlinked" | "unused";

/** One row of the joined project-exercise view, keyed by `ref`. */
export interface ExerciseRow {
  ref: string;
  /** The backing project exercise, when one exists (`linked` / `unused`). */
  exercise?: Exercise;
  /** Whether a `<plus:exercise ref/>` placeholder for this row exists in source. */
  inDocument: boolean;
  /** The tags the document places it under, each once, in document order. */
  placedAs: ExercisePlacementTag[];
  status: ExerciseStatus;
}

/**
 * Build the joined exercise view for a project: the union of every placeholder
 * referenced across all divisions and every exercise in the project pool, keyed
 * by `ref`, in a stable order (document references first in document order,
 * then any remaining unused exercises).
 */
export function buildProjectExerciseView(
  divisions: Division[] | undefined,
  projectExercises: Exercise[] | undefined,
): ExerciseRow[] {
  const exercises = projectExercises ?? [];
  const findExercise = (ref: string) => exercises.find((s) => s.ref === ref);

  const rows: ExerciseRow[] = [];
  const seen = new Set<string>();

  const rowsByRef = new Map<string, ExerciseRow>();
  for (const division of divisions ?? []) {
    for (const { ref, tag } of parseExercisePlacements(division.source, division.sourceFormat)) {
      const placed = rowsByRef.get(ref);
      if (placed) {
        if (!placed.placedAs.includes(tag)) placed.placedAs.push(tag);
        continue;
      }
      seen.add(ref);
      const exercise = findExercise(ref);
      const row: ExerciseRow = {
        ref,
        exercise,
        inDocument: true,
        placedAs: [tag],
        status: exercise ? "linked" : "unlinked",
      };
      rowsByRef.set(ref, row);
      rows.push(row);
    }
  }

  for (const exercise of exercises) {
    if (!exercise.ref) continue;
    if (seen.has(exercise.ref)) continue;
    seen.add(exercise.ref);
    rows.push({
      ref: exercise.ref,
      exercise,
      inDocument: false,
      placedAs: [],
      status: "unused",
    });
  }

  return rows;
}

/**
 * The explorer's two lists over the one pool: the exercises, and the
 * interactives (see `src/interactives/`).
 */
export type ExerciseRowGroup = "exercises" | "interactives";

/**
 * Whether a row belongs in a list. An interactive is always among the
 * interactives, and among the exercises too when the document places it as one
 * (a Doenet activity under `<plus:exercise>` or a project-like): to the reader
 * that placement *is* an exercise. A placeholder with no record behind it is
 * listed by what it asks for: a bare `<plus:interactive>` is a missing
 * interactive, anything else a missing exercise.
 */
export function exerciseRowInGroup(row: ExerciseRow, group: ExerciseRowGroup): boolean {
  const bareOnly = row.placedAs.length > 0 && row.placedAs.every((tag) => tag === "interactive");
  const wrapped = row.placedAs.some((tag) => tag !== "interactive");
  if (!row.exercise) return group === "interactives" ? bareOnly : !bareOnly;
  if (!isInteractive(row.exercise)) return group === "exercises";
  return group === "interactives" || wrapped;
}

/** {@link buildProjectExerciseView}, narrowed to one explorer list. */
export const buildExerciseGroupView = (
  divisions: Division[] | undefined,
  projectExercises: Exercise[] | undefined,
  group: ExerciseRowGroup,
): ExerciseRow[] =>
  buildProjectExerciseView(divisions, projectExercises).filter((row) => exerciseRowInGroup(row, group));
