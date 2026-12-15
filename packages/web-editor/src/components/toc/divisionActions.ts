import type { Division, DivisionType } from "../../types/sections";
import {
  buildDivisionTree,
  canEmbedDivisionRefs,
  getOrphanRoots,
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
 *   dangling subtree (`parentXmlId: null`) or sits inside one. `commented`
 *   marks one the Contents tree shows in place because its placeholder (or
 *   one above it) is commented out; `parentXmlId` then names the division
 *   holding that placeholder.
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
    if (inside) {
      return {
        kind: "unplaced",
        parentXmlId: inside.parentXmlId,
        ...(inside.commented && { commented: true }),
      };
    }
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
 * The structural actions offered in a division's settings drawer, by where it
 * sits. The root has none (it grows from its Contents row's [+], see
 * `canAddChildDivision`); a placed division can be taken out of the document
 * or deleted; an unplaced one can be deleted, and — when it heads its own
 * subtree — put back under the root.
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
        ...(placement.parentXmlId === null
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

// ── Conversion backups ───────────────────────────────────────────────────────
//
// Converting a LaTeX/Markdown division to PreTeXt rewrites it in place and
// keeps what it was as an unplaced division named `<id>-backup` (`-backup-2`,
// … if taken). The two are linked by that name alone, so the link needs no
// field on the record. Going back is a *swap* of the two records' content —
// body, format, title and attributes — rather than a swap of placements: each
// record keeps its xml:id, type and place, which is what lets the root (a
// fixed record the host never replaces) be switched back too, and swapping
// again switches forward, so the two versions can be compared.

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
 * The divisions `division`'s content can be swapped with: for a backup (an
 * unplaced division named `<id>-backup…` heading its own subtree), the
 * division it is the backup of; for any other division, its backups. Usually
 * none, or one.
 */
export function backupSwapPartners(
  divisions: Division[],
  rootXmlId: string | null,
  division: Division,
): Division[] {
  const isBackup = (d: Division) => {
    if (!BACKUP_ID_RE.test(d.xmlId)) return false;
    const placement = findDivisionPlacement(divisions, rootXmlId, d.xmlId);
    return placement.kind === "unplaced" && placement.parentXmlId === null;
  };
  const ofId = BACKUP_ID_RE.exec(division.xmlId)?.[1];
  if (ofId && isBackup(division)) {
    const original = divisions.find((d) => d.xmlId === ofId);
    if (original) return [original];
  }
  return divisions.filter(
    (d) =>
      d !== division &&
      BACKUP_ID_RE.exec(d.xmlId)?.[1] === division.xmlId &&
      isBackup(d),
  );
}
