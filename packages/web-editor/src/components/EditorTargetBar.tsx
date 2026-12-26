import { useEffect, useMemo, type ReactNode } from "react";
import clsx from "clsx";
import type { Asset, Exercise, Snippet, SourceFormat } from "../types/editor";
import { buildProjectAssetView } from "../assetView";
import { buildProjectSnippetView } from "../snippetView";
import { buildProjectExerciseView } from "../exerciseView";
import { useEditorStore } from "../store/hooks";
import type { EditorTarget } from "./editorTarget";
import { AssetsIcon, CaretIcon, DataFileIcon, ExercisesIcon, GearIcon, InteractivesIcon, SnippetsIcon, TocIcon } from "./icons";
import { fileName, isInteractive } from "../interactives";
import { buildDataFileView, dataFileTitle, isDataFile } from "../dataFiles";
import FileSettings from "./settings/FileSettings";
import DataFileSettings, { type DataFileActions } from "./settings/DataFileSettings";
import type { ImageDataActions } from "./settings/ImageDataFiles";
import type { FileActions } from "./settings/InteractiveFiles";
import { divisionDisplayTitle, TYPE_FULL_LABELS } from "./toc/types";
import { useDivisionActions } from "./toc/useDivisionActions";
import { findDivisionPlacement } from "./toc/divisionActions";
import DivisionSettings from "./settings/DivisionSettings";
import SnippetSettings from "./settings/SnippetSettings";
import ExerciseSettings from "./settings/ExerciseSettings";
import AssetSettings from "./settings/AssetSettings";

export interface EditorTargetBarProps {
  /** What the code editor has open; `null` only for a project with no divisions. */
  target: EditorTarget | null;
  readOnly?: boolean;
  /** Persist a snippet metadata edit — see `SnippetSettings`' `onSave`. */
  onSaveSnippet: (snippet: Snippet, prevRef: string) => Promise<void>;
  /** Persist an exercise metadata edit — see `ExerciseSettings`' `onSave`. */
  onSaveExercise: (exercise: Exercise, prevRef: string) => Promise<void>;
  /** What can be done to the files interactives load; absent for a reader. */
  fileActions?: FileActions;
  /** The same for a data file; absent for a reader. */
  dataFileActions?: DataFileActions;
  /** What can be done about the data an image reads; absent for a reader. */
  imageDataActions?: ImageDataActions;
  /** Persist an asset metadata edit — see `AssetSettings`' `onSave`. */
  onSaveAsset: (asset: Asset, prevRef: string) => Promise<void>;
  /** Offer "Replace image…", which opens the "Replace asset" form. */
  canReplaceAsset?: boolean;
}

const KIND_LABELS: Record<EditorTarget["kind"], string> = {
  division: "Division",
  snippet: "Snippet",
  exercise: "Exercise",
  asset: "Image",
  file: "File",
};

/** The explorer rail's icons, drawn at bar size. */
export const KindIcon = ({
  kind,
  interactive,
  dataFile,
}: {
  kind: EditorTarget["kind"];
  /** The record is an interactive, which the exercise pool also holds. */
  interactive?: boolean;
  /** The file is a data file, rather than an interactive's. */
  dataFile?: boolean;
}) => {
  const Icon =
    kind === "division"
      ? TocIcon
      : kind === "snippet"
        ? SnippetsIcon
        : kind === "exercise"
          ? interactive ? InteractivesIcon : ExercisesIcon
          : kind === "file"
            ? dataFile ? DataFileIcon : InteractivesIcon
            : AssetsIcon;
  return (
    <span
      className="inline-flex shrink-0 text-slate-500 [&>svg]:w-6 [&>svg]:h-6"
      title={interactive ? "Interactive" : dataFile ? "Data file" : KIND_LABELS[kind]}
    >
      <Icon />
    </span>
  );
};

const StatusChip = ({ children }: { children: ReactNode }) => (
  <span className="shrink-0 text-[0.66rem] font-semibold text-amber-800 bg-amber-100 rounded-full px-2 py-px whitespace-nowrap">
    {children}
  </span>
);

/**
 * The bar above the code editor: what is open (a division, snippet or asset),
 * and a drawer under it, pushing the editor down, with that item's settings
 * and actions, toggled by the bar's gear. A snippet's or asset's drawer starts
 * open; a division's starts closed. It replaces the explorer's per-row menus and the old
 * per-item edit dialogs — every item is managed from the one place it is
 * edited.
 */
const EditorTargetBar = ({
  target,
  readOnly,
  onSaveSnippet,
  onSaveExercise,
  onSaveAsset,
  fileActions,
  dataFileActions,
  imageDataActions,
  canReplaceAsset,
}: EditorTargetBarProps) => {
  const startCreate = useEditorStore((s) => s.startCreate);
  const isOpen = useEditorStore((s) => s.isSettingsDrawerOpen);
  const setSettingsDrawerOpen = useEditorStore((s) => s.setSettingsDrawerOpen);
  const divisions = useEditorStore((s) => s.divisions);
  const projectSnippets = useEditorStore((s) => s.projectSnippets);
  const projectAssets = useEditorStore((s) => s.projectAssets);
  const projectExercises = useEditorStore((s) => s.projectExercises);
  const projectFiles = useEditorStore((s) => s.projectFiles);
  const { rootDivision } = useDivisionActions();
  const embedFormat: SourceFormat = rootDivision?.sourceFormat ?? "pretext";

  // Escape closes the drawer (a field that wants Escape for itself — reverting
  // a half-typed value — stops it from getting here).
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSettingsDrawerOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, setSettingsDrawerOpen]);

  // Whether the open item is reachable from the document. Working that out
  // parses every division's placeholders, so it is redone only when the pools
  // or the open item change — not on every render of the bar.
  const rootXmlId = rootDivision?.xmlId ?? null;
  const dataFileRow = useMemo(() => {
    if (target?.kind !== "file" || !isDataFile(target.file)) return undefined;
    const project = {
      divisions, snippets: projectSnippets, exercises: projectExercises, assets: projectAssets,
    };
    return buildDataFileView(project, projectFiles).find((r) => r.ref === target.file.ref);
  }, [target, divisions, projectSnippets, projectExercises, projectAssets, projectFiles]);
  const notPlaced = useMemo(() => {
    if (!target) return false;
    if (target.kind === "file") return dataFileRow?.status === "unused";
    if (target.kind === "division") {
      return (
        findDivisionPlacement(divisions ?? [], rootXmlId, target.division.xmlId)
          .kind === "unplaced"
      );
    }
    const row =
      target.kind === "snippet"
        ? buildProjectSnippetView(divisions, projectSnippets ?? []).find(
          (r) => r.ref === target.snippet.ref,
        )
        : target.kind === "exercise"
          ? buildProjectExerciseView(divisions, projectExercises ?? []).find(
            (r) => r.ref === target.exercise.ref,
          )
          : buildProjectAssetView(divisions, projectAssets ?? []).find(
          (r) => r.ref === target.asset.ref,
        );
    return !!row && !row.inDocument;
  }, [target, dataFileRow, divisions, rootXmlId, projectSnippets, projectExercises, projectAssets]);

  if (!target) return null;

  // A read-only viewer can't change a division's structure, so there is
  // nothing for its drawer to hold. Snippets and assets still show their
  // (disabled) settings, which carry information — embed code, alt text.
  const canToggleDrawer = !(readOnly && target.kind === "division");
  const showPanel = canToggleDrawer && isOpen;

  const toggle = () => setSettingsDrawerOpen(!isOpen);
  const targetIsDataFile = target.kind === "file" && isDataFile(target.file);
  const targetLabel =
    target.kind === "exercise" && isInteractive(target.exercise)
      ? "Interactive"
      : targetIsDataFile ? "Data file" : KIND_LABELS[target.kind];

  let title: string;
  let id: string;
  let status: string | null = null;
  if (target.kind === "division") {
    const { division } = target;
    title =
      divisionDisplayTitle(division) ||
      `Untitled ${(TYPE_FULL_LABELS[division.type] ?? "division").toLowerCase()}`;
    id = division.xmlId;
    if (notPlaced) status = "not used yet";
  } else if (target.kind === "snippet") {
    const { snippet } = target;
    title = snippet.title || snippet.ref;
    id = snippet.ref;
    if (notPlaced) status = "not used yet";
  } else if (target.kind === "exercise") {
    const { exercise } = target;
    title = exercise.title || exercise.ref;
    id = exercise.ref;
    if (notPlaced) status = "not used yet";
  } else if (target.kind === "file" && targetIsDataFile) {
    title = dataFileTitle(target.file);
    id = target.file.ref;
    if (notPlaced) status = "not used yet";
  } else if (target.kind === "file") {
    title = fileName(target.file.path);
    id = target.file.path;
  } else {
    const { asset } = target;
    title = asset.title || asset.ref || "Untitled image";
    id = asset.ref ?? "";
    if (notPlaced) status = "not used yet";
    else if (!asset.shortDescription?.trim()) status = "needs alt text";
  }

  return (
    <div className="shrink-0">
      <div
        data-testid="editor-target-bar"
        className="flex items-center gap-2 h-9 px-2 bg-[#f5f6f8] border-b border-[#dde0e6] select-none"
      >
        <KindIcon
          kind={target.kind}
          interactive={target.kind === "exercise" && isInteractive(target.exercise)}
          dataFile={targetIsDataFile}
        />
        <span
          data-testid="editor-target-title"
          className={clsx(
            "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[0.85rem] font-semibold text-slate-800",
            target.kind === "snippet" && !target.snippet.title && "font-mono",
            target.kind === "exercise" && !target.exercise.title && "font-mono",
            target.kind === "file" && !(targetIsDataFile && target.file.title) && "font-mono",
          )}
          title={title}
        >
          {title}
        </span>
        {id && id !== title && (
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[0.7rem] font-mono text-slate-400">
            {id}
          </span>
        )}
        {status && <StatusChip>{status}</StatusChip>}
        <span className="flex-1" />
        {canToggleDrawer && (
          <button
            type="button"
            data-testid="settings-drawer-toggle"
            className={clsx(
              "flex items-center gap-0.5 h-7 pl-1.5 pr-1 border rounded-[3px] cursor-pointer",
              isOpen
                ? "text-slate-800 bg-slate-200 border-slate-300"
                : "text-slate-600 bg-white border-slate-300 hover:bg-slate-100",
            )}
            onClick={toggle}
            aria-expanded={isOpen}
            aria-controls="editor-settings-drawer"
            aria-label={isOpen ? "Close settings" : `${targetLabel} settings`}
            title={isOpen ? "Hide settings (Esc)" : `Show ${targetIsDataFile ? "data file" : KIND_LABELS[target.kind].toLowerCase()} settings`}
          >
            <GearIcon />
            <CaretIcon up={isOpen} />
          </button>
        )}
      </div>

      {showPanel && (
        <div
          id="editor-settings-drawer"
          data-testid="settings-drawer"
          role="region"
          aria-label={`${targetLabel} settings`}
          className="flex flex-col max-h-[60vh] bg-[#e9ecf1] border-b border-slate-300 shadow-[inset_0_2px_4px_rgba(15,23,42,0.06)]"
        >
          <div className="min-h-0 overflow-y-auto pt-3 pb-2 px-3">
          <div className="max-w-[640px]">
            {target.kind === "division" && (
              <DivisionSettings
                // Re-seed field drafts when a different division opens. Keyed
                // on the record id, which (unlike the xml:id) survives a rename.
                key={target.division.id ?? target.division.xmlId}
                division={target.division}
                embedFormat={embedFormat}
              />
            )}
            {target.kind === "snippet" && (
              <SnippetSettings
                // Re-seed field drafts when a different snippet opens.
                key={target.snippet.id ?? target.snippet.ref}
                snippet={target.snippet}
                embedFormat={embedFormat}
                onSave={onSaveSnippet}
                readOnly={readOnly}
              />
            )}
            {target.kind === "exercise" && (
              <ExerciseSettings
                key={target.exercise.id ?? target.exercise.ref}
                exercise={target.exercise}
                embedFormat={embedFormat}
                onSave={onSaveExercise}
                fileActions={fileActions}
                readOnly={readOnly}
              />
            )}
            {target.kind === "file" && targetIsDataFile && (
              <DataFileSettings
                key={target.file.id ?? target.file.ref}
                file={target.file}
                embedFormat={embedFormat}
                inDocument={!notPlaced}
                usedAs={dataFileRow?.usedAs}
                usedByAssets={dataFileRow?.usedByAssets}
                actions={dataFileActions}
              />
            )}
            {target.kind === "file" && !targetIsDataFile && (
              <FileSettings
                key={target.file.id ?? target.file.ref}
                file={target.file}
                actions={fileActions}
              />
            )}
            {target.kind === "asset" && (
              <AssetSettings
                key={target.asset.id ?? target.asset.ref}
                asset={target.asset}
                embedFormat={embedFormat}
                onSave={onSaveAsset}
                onReplace={
                  canReplaceAsset
                    ? (asset) => startCreate({ kind: "asset", replaceRef: asset.ref })
                    : undefined
                }
                dataActions={imageDataActions}
                readOnly={readOnly}
              />
            )}
          </div>
          </div>
          <button
            type="button"
            data-testid="settings-drawer-close"
            className="flex items-center justify-center gap-1 w-full h-6 shrink-0 border-0 border-t border-slate-300 bg-[#dfe3ea] text-[0.72rem] text-slate-600 cursor-pointer hover:bg-slate-300 hover:text-slate-800"
            onClick={() => setSettingsDrawerOpen(false)}
            title="Hide settings (Esc)"
          >
            Hide
            <CaretIcon up />
          </button>
        </div>
      )}
    </div>
  );
};

export default EditorTargetBar;
