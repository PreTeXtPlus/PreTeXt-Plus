import clsx from "clsx";
import type { Division, DivisionType } from "../../types/sections";
import type { SourceFormat } from "../../types/editor";
import { divisionRefTag } from "../../sectionUtils";
import { useEditorStore } from "../../store/hooks";
import {
  divisionTypeOptions,
  isTitleOptional,
  TYPE_FULL_LABELS,
} from "../toc/types";
import { useDivisionActions } from "../toc/useDivisionActions";
import {
  backupSwapPartners,
  divisionActionEntries,
  findDivisionPlacement,
} from "../toc/divisionActions";
import { canDuplicateDivision } from "../../duplicate";
import {
  CommitField,
  EmbedCode,
  FIELD_CONTROL_CLASSES,
  SettingsActions,
  SettingsField,
  SettingsNote,
} from "./settingsUi";

export interface DivisionSettingsProps {
  division: Division;
  /** Default format for the embed-code picker — the root division's. */
  embedFormat: SourceFormat;
}

/**
 * A division's settings: its title, type and id — each saved on its own, on
 * Enter or blur (a select on change), like a snippet's or asset's fields — its
 * embed code, and the structural actions its place in the document allows.
 * (A new sub-division is started from the division's Contents row [+].)
 */
const DivisionSettings = ({ division, embedFormat }: DivisionSettingsProps) => {
  const updateDivisionProperties = useEditorStore(
    (s) => s.updateDivisionProperties,
  );
  const canDuplicate = useEditorStore((s) => s.duplicateSupport.division);
  const startDuplicate = useEditorStore((s) => s.startDuplicate);
  const swapDivisionContents = useEditorStore((s) => s.swapDivisionContents);
  const {
    divisions,
    rootDivision,
    handleUnplace,
    handleDelete,
    handlePlaceOrphan,
    getDivisionType,
  } = useDivisionActions();

  const placement = findDivisionPlacement(
    divisions ?? [],
    rootDivision?.xmlId ?? null,
    division.xmlId,
  );

  // Unplaced, "Place in document" puts it directly under the root, so the
  // root's rules are the ones that apply — an article project never offers
  // Part/Chapter.
  const typeOptions = divisionTypeOptions(division.type, {
    isRoot: placement.kind === "root",
    parentType:
      placement.kind === "root"
        ? null
        : getDivisionType(placement.parentXmlId ?? rootDivision?.xmlId ?? null),
    rootType: rootDivision?.type,
  });

  // A preface is a "Preface" without being told so, and front matter prints
  // no heading at all: those may be left (or made) untitled.
  const titleOptional = isTitleOptional(division.type);
  const commitTitle = (next: string): string | void => {
    const title = next.trim();
    if (!title && !titleOptional) {
      return "Enter a title, or press Escape to keep the current one.";
    }
    if (title !== division.title) {
      return updateDivisionProperties(division.xmlId, { title });
    }
  };

  // Only a division with no divisions of its own is copied: a copied body
  // would place every child a second time (see `canDuplicateDivision`).
  const duplicate =
    canDuplicate && canDuplicateDivision(division, placement.kind === "root")
      ? [
        {
          label: "Duplicate…",
          onClick: () => startDuplicate({ kind: "division", ref: division.xmlId }),
        },
      ]
      : [];
  // A converted division and the backup its conversion kept, either way
  // round: swapping exchanges their content, so the author can switch back
  // (and forth again, to compare) — the root included.
  const swapPartners = backupSwapPartners(
    divisions ?? [],
    rootDivision?.xmlId ?? null,
    division,
  );
  const backupOf = placement.kind === "unplaced" ? swapPartners[0] : undefined;
  const swaps = swapPartners.map((partner) => ({
    label:
      partner === backupOf
        ? `Swap with "${partner.xmlId}"`
        : `Swap with backup "${partner.xmlId}"`,
    onClick: () => swapDivisionContents(division.xmlId, partner.xmlId),
  }));
  const actions = [
    ...swaps,
    ...duplicate,
    ...divisionActionEntries(division, placement, {
      unplace: handleUnplace,
      remove: handleDelete,
      placeInDocument: handlePlaceOrphan,
    }),
  ];

  return (
    <div className="flex flex-col gap-2.5">
      <SettingsField label="Title" htmlFor="division-settings-title">
        <CommitField
          id="division-settings-title"
          placeholder={titleOptional ? TYPE_FULL_LABELS[division.type] : "My division"}
          value={division.title}
          onCommit={commitTitle}
          autoSelect
        />
      </SettingsField>
      {/* Type applies to every format: it is a field of the record, from
          which the division's element (or LaTeX header) is built. For the root,
          this switches the document's own wrapper element (e.g. <article> to
          <book>); it doesn't touch any existing children, so their types may
          need a follow-up edit to stay valid under the new root. */}
      <SettingsField label="Type" htmlFor="division-settings-type">
        <select
          id="division-settings-type"
          className={clsx(FIELD_CONTROL_CLASSES, "max-w-[200px]")}
          value={division.type}
          // Nothing to choose: a slideshow root has no legal switch target, so
          // an enabled control would only offer the type it already is.
          disabled={typeOptions.length < 2}
          onChange={(e) =>
            updateDivisionProperties(division.xmlId, {
              type: e.target.value as DivisionType,
            })
          }
        >
          {typeOptions.map((t) => (
            <option key={t} value={t}>
              {TYPE_FULL_LABELS[t]}
            </option>
          ))}
        </select>
      </SettingsField>
      {/* xml:id applies to every format — for LaTeX it's written as the
          header's `\label` — and is the division's PreTeXt @label too. */}
      <SettingsField label="ID" htmlFor="division-settings-id">
        <CommitField
          id="division-settings-id"
          value={division.xmlId}
          onCommit={(next) => updateDivisionProperties(division.xmlId, { xmlId: next })}
          placeholder="my-division"
          mono
        />
      </SettingsField>
      {placement.kind !== "root" && (
        <EmbedCode
          codeFor={(format) =>
            divisionRefTag(division.type, division.xmlId, format)
          }
          defaultFormat={embedFormat}
        />
      )}
      {backupOf ? (
        <SettingsNote>
          A backup of "{backupOf.xmlId}", kept when it was converted. Swap to
          use this version there instead; swap again to switch back.
        </SettingsNote>
      ) : placement.kind === "unplaced" && (
        <SettingsNote tone="warning">
          {placement.commented ? (
            "Commented out: not in the document yet."
          ) : (
            <>
              This division isn't used in the document yet.
              {placement.parentXmlId === null &&
                " Add it at the end of the document, or paste its embed code where it belongs."}
            </>
          )}
        </SettingsNote>
      )}
      <SettingsActions actions={actions} />
    </div>
  );
};

export default DivisionSettings;
