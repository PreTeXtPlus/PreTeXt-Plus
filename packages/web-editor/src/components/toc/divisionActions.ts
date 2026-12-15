import type { Division, DivisionType } from "../../types/sections";
import {
  buildDivisionTree,
  canEmbedDivisionRefs,
  getOrphanRoots,
  getUnusedDivisions,
  isRootDivisionType,
} from "../../sectionUtils";
import { canContainDivisions } from "./types";

/**
 * Where a division sits relative to the document, which decides what can be
 * done to it:
 *
 * - `root` — the document itself.
 * - `placed` — reached from the root through `<plus:* ref/>` placeholders;
 *   `parentXmlId` names the division holding its placeholder.
 * - `unplaced` — not reached from the root. An unplaced division heads its own
 *   dangling subtree (`parentXmlId: null`) or is held by an unplaced division
 *   (`parentXmlId` names it). `commented` marks one the Contents tree shows
 *   in the document's tree because its placeholder there (or one above it) is
 *   commented out; `parentXmlId` then names the division holding that
 *   placeholder. A placeholder commented out inside an unplaced division
 *   changes nothing: what it names is unplaced either way, and listed with
 *   the other unused divisions.
 */
export type DivisionPlacement =
  | { kind: "root" }
  | { kind: "placed"; parentXmlId: string }
  | { kind: "unplaced"; parentXmlId: string | null; commented?: boolean };

/**
 * Locate `xmlId` in the document tree rooted at `rootXmlId`, the way the
 * Contents tree shows it: a commented-out division is found where its
 * placeholder is, not among the unused divisions.
 */
export function findDivisionPlacement(
  divisions: Division[],
  rootXmlId: string | null,
  xmlId: string,
): DivisionPlacement {
  if (!rootXmlId || xmlId === rootXmlId) return { kind: "root" };
  const options = { includeCommented: true };
  const placed = buildDivisionTree(divisions, rootXmlId, options).find(
    (n) => n.division.xmlId === xmlId,
  );
  if (placed) {
    return placed.commented
      ? { kind: "unplaced", parentXmlId: placed.parentXmlId, commented: true }
      : { kind: "placed", parentXmlId: placed.parentXmlId };
  }
  for (const orphan of getOrphanRoots(divisions, rootXmlId, options)) {
    if (orphan.xmlId === xmlId) return { kind: "unplaced", parentXmlId: null };
    const inside = buildDivisionTree(divisions, orphan.xmlId, options).find(
      (n) => n.division.xmlId === xmlId,
    );
    if (inside) return { kind: "unplaced", parentXmlId: inside.parentXmlId };
  }
  return { kind: "unplaced", parentXmlId: null };
}

export interface DivisionAction {
  label: string;
  onClick: () => void;
  danger?: boolean;
}

/**
 * Whether `division` can take a new child where it sits — what the Contents
 * row's [+] is offered for. All three formats can hold a child placeholder
 * today (see canEmbedDivisionRefs); the gate stays for a future leaf-only
 * format. A division whose *type* holds no divisions (an <exercises>, a
 * <glossary>) would have no valid type to offer the new child; the root always
 * can. An unplaced division is offered none: it is not in the document to
 * grow. `rootType` is the project's root type, which decides whether a
 * <frontmatter> holds divisions (a book's does, an article's does not).
 */
export function canAddChildDivision(
  division: Division,
  placement: DivisionPlacement,
  rootType?: DivisionType | null,
): boolean {
  if (!canEmbedDivisionRefs(division.sourceFormat)) return false;
  if (placement.kind === "root") return true;
  return (
    placement.kind === "placed" && canContainDivisions(division.type, { rootType })
  );
}

/** What the structural actions do — see `useDivisionActions`. */
export interface DivisionActionHandlers {
  /** Drop the division's placeholder from `parentXmlId` (the division stays). */
  unplace: (xmlId: string, parentXmlId: string) => void;
  /** Delete the division from the project, and its placeholder from `parentXmlId`. */
  remove: (division: Division, parentXmlId: string | null) => void;
  /** Put an unplaced division's placeholder at the end of the root. */
  placeInDocument: (division: Division) => void;
}

/**
 * Whether an unplaced division may be put under the root by "Place in
 * document": it is unused — heading its own subtree or held by an unused
 * division, which keeps holding it — rather than commented out in the
 * document (uncommenting is how that one goes back), and is not itself a
 * document (an <article>, <book> or <slideshow> goes inside no division; it
 * can only be swapped with the root, see `swapPartners`).
 */
export function canPlaceInDocument(
  division: Division,
  placement: DivisionPlacement,
): boolean {
  return (
    placement.kind === "unplaced" &&
    !placement.commented &&
    !isRootDivisionType(division.type)
  );
}

/**
 * The structural actions offered in a division's settings drawer, by where it
 * sits. The root has none (it grows from its Contents row's [+], see
 * `canAddChildDivision`); a placed division can be taken out of the document
 * or deleted; an unplaced one can be deleted, and — when it is unused rather
 * than commented out, and not a document itself — put under the root.
 */
export function divisionActionEntries(
  division: Division,
  placement: DivisionPlacement,
  handlers: DivisionActionHandlers,
): DivisionAction[] {
  switch (placement.kind) {
    case "root":
      return [];
    case "placed":
      return [
        {
          label: "Remove from document",
          onClick: () => handlers.unplace(division.xmlId, placement.parentXmlId),
        },
        {
          label: "Delete from project",
          onClick: () => handlers.remove(division, placement.parentXmlId),
          danger: true,
        },
      ];
    case "unplaced":
      return [
        ...(canPlaceInDocument(division, placement)
          ? [
            {
              label: "Place in document",
              onClick: () => handlers.placeInDocument(division),
            },
          ]
          : []),
        {
          label: "Delete from project",
          onClick: () => handlers.remove(division, placement.parentXmlId),
          danger: true,
        },
      ];
  }
}

// ── Swapping content ─────────────────────────────────────────────────────────
//
// An unplaced division can stand in for a placed one of the same type: a
// *swap* exchanges the two records' content — body, format, title and
// attributes — rather than their placements. Each record keeps its xml:id,
// type and place, which is what lets the root (a fixed record the host never
// replaces) be switched too, and swapping again switches back, so two versions
// can be compared. Converting a LaTeX/Markdown division to PreTeXt is one
// source of such a pair: it rewrites the division in place and keeps what it
// was as an unplaced `<id>-backup` (`-backup-2`, … if taken). Writing an
// alternative version of a section as an unplaced section is another.

const BACKUP_ID_RE = /^(.+)-backup(?:-\d+)?$/;

/** The xml:id for a new backup of `xmlId`: the first of `<id>-backup`, `<id>-backup-2`, … not in `taken`. */
export function backupXmlId(xmlId: string, taken: ReadonlySet<string>): string {
  const base = `${xmlId}-backup`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }
}

/**
 * The divisions `division`'s content can be swapped with, all of its type:
 * for a division in the document (the root included), every unused division
 * (`getUnusedDivisions`: heading its own subtree or held by an unused one);
 * for an unused division, every division in the document. A commented-out
 * division is neither. A pair is left out when the unused one's body places
 * the placed one or a division above it, which the swap would make a cycle.
 * A division's own backup (`<id>-backup…`, or the other way round) comes
 * first; the rest keep document (or Contents) order.
 */
export function swapPartners(
  divisions: Division[],
  rootXmlId: string | null,
  division: Division,
): Division[] {
  // A record that arrived with no type matches nothing.
  if (!rootXmlId || !division.type) return [];
  const options = { includeCommented: true };
  const tree = buildDivisionTree(divisions, rootXmlId, options).filter(
    (n) => !n.commented,
  );
  const root = divisions.find((d) => d.xmlId === rootXmlId);
  const placed = [...(root ? [root] : []), ...tree.map((n) => n.division)];
  const unplaced = getUnusedDivisions(divisions, rootXmlId, options);
  const has = (list: Division[], xmlId: string) =>
    list.some((d) => d.xmlId === xmlId);

  const isPlaced = has(placed, division.xmlId);
  if (!isPlaced && !has(unplaced, division.xmlId)) return [];
  const candidates = (isPlaced ? unplaced : placed).filter(
    (d) => d.type === division.type && d.xmlId !== division.xmlId,
  );

  // The placed division and every division above it, up to the root.
  const parentOf = new Map(tree.map((n) => [n.division.xmlId, n.parentXmlId]));
  const lineage = (xmlId: string) => {
    const ids = new Set<string>();
    for (let id: string | undefined = xmlId; id; id = parentOf.get(id)) {
      ids.add(id);
    }
    return ids;
  };
  const wouldCycle = (placedId: string, unplacedId: string) => {
    const above = lineage(placedId);
    return buildDivisionTree(divisions, unplacedId).some((n) =>
      above.has(n.division.xmlId),
    );
  };

  const backupOf = (xmlId: string) => BACKUP_ID_RE.exec(xmlId)?.[1];
  const related = (d: Division) =>
    backupOf(d.xmlId) === division.xmlId || backupOf(division.xmlId) === d.xmlId;
  const fitting = candidates.filter((d) =>
    isPlaced
      ? !wouldCycle(division.xmlId, d.xmlId)
      : !wouldCycle(d.xmlId, division.xmlId),
  );
  return [...fitting.filter(related), ...fitting.filter((d) => !related(d))];
}
