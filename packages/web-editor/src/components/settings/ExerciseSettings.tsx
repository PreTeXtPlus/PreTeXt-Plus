import { useState } from "react";
import clsx from "clsx";
import type { Exercise, SourceFormat } from "../../types/editor";
import {
  EXERCISE_PLACEMENT_TAGS,
  exerciseEmbedCode,
  sanitizeXmlId,
  type ExercisePlacementTag,
} from "../../sectionUtils";
import { effectiveDoenetmlVersion } from "../../doenet";
import {
  INTERACTIVE_PLATFORMS,
  INTERACTIVE_PLATFORM_LABELS,
  isAuthoredInteractive,
  isInteractive,
  missingAttrFiles,
} from "../../interactives";
import InteractiveFiles, { type FileActions } from "./InteractiveFiles";
import { buildProjectExerciseView } from "../../exerciseView";
import { canDuplicateExercise } from "../../duplicate";
import { useEditorStore, useTakenInteractiveRefs, useTakenRefs } from "../../store/hooks";
import { ID_REQUIRED_MESSAGE, idTakenMessage, interactiveIdTakenMessage } from "../../idRules";
import {
  CommitField,
  EmbedCode,
  FIELD_CONTROL_CLASSES,
  SettingsActions,
  SettingsField,
  SettingsNote,
  type SettingsAction,
} from "./settingsUi";

/** How each placement tag is offered in the embed-code picker of a Doenet activity. */
const PLACEMENT_LABELS: Record<ExercisePlacementTag, string> = {
  exercise: "Exercise",
  project: "Project",
  activity: "Activity",
  exploration: "Exploration",
  investigation: "Investigation",
  interactive: "Interactive only (no wrapper)",
};

export interface ExerciseSettingsProps {
  exercise: Exercise;
  /** Default format for the embed-code picker — the root division's. */
  embedFormat: SourceFormat;
  /**
   * Persist a metadata edit (title or ref). `prevRef` is the ref before the
   * edit, so the caller can rewrite placeholders when it changed. Rejects with
   * the host's error, which the field shows.
   */
  onSave: (exercise: Exercise, prevRef: string) => Promise<void>;
  /** What can be done to an interactive's files; absent for a reader. */
  fileActions?: FileActions;
  readOnly?: boolean;
}

/**
 * An exercise's settings: its title (the `<title>` its element is built with),
 * its id (the ref every embed names, and its `xml:id` and `@label`), the embed
 * code, and removal. Its body is the exercise designer itself.
 */
const ExerciseSettings = ({ exercise, embedFormat, onSave, fileActions, readOnly }: ExerciseSettingsProps) => {
  const divisions = useEditorStore((s) => s.divisions);
  const projectExercises = useEditorStore((s) => s.projectExercises) ?? [];
  const docinfo = useEditorStore((s) => (s.useCommonDocinfo ? s.commonDocinfo : s.docinfo));
  const isDoenet = exercise.sourceFormat === "doenetml";
  const isAuthored = isAuthoredInteractive(exercise);
  const noun = isInteractive(exercise) ? "interactive" : "exercise";
  const row = buildProjectExerciseView(divisions, projectExercises).find(
    (r) => r.ref === exercise.ref,
  );
  const inDocument = row?.inDocument ?? false;
  // A Doenet activity's embed code names the PreTeXt it is wrapped in. It
  // starts as what the document already places it as; one not placed yet is an
  // exercise or a bare interactive by which of the explorer's lists it is being
  // looked at from, which is where it was just made.
  const explorerView = useEditorStore((s) => s.explorerView);
  const [placementTag, setPlacementTag] = useState<ExercisePlacementTag>(
    () => row?.placedAs[0] ?? (explorerView === "interactives" ? "interactive" : "exercise"),
  );
  const exerciseTakenRefs = useTakenRefs();
  const interactiveTakenRefs = useTakenInteractiveRefs();
  const removeExercise = useEditorStore((s) => s.removeExercise);
  const duplicateSupport = useEditorStore((s) => s.duplicateSupport);
  const startDuplicate = useEditorStore((s) => s.startDuplicate);
  const removeExerciseRefFromDocument = useEditorStore((s) => s.removeExerciseRefFromDocument);

  const commitTitle = async (next: string): Promise<void> => {
    const title = next.trim();
    if (title === (exercise.title ?? "")) return;
    await onSave({ ...exercise, title }, exercise.ref);
  };

  const commitRef = async (next: string): Promise<string | void> => {
    const ref = sanitizeXmlId(next);
    if (!ref) {
      return ID_REQUIRED_MESSAGE;
    }
    if (ref === exercise.ref) return;
    if ((isInteractive(exercise) ? interactiveTakenRefs : exerciseTakenRefs).has(ref)) {
      return isInteractive(exercise) ? interactiveIdTakenMessage(ref) : idTakenMessage(ref);
    }
    await onSave({ ...exercise, ref }, exercise.ref);
  };

  /** A Doenet activity's `<interactive>` attribute (its width); blank removes it. */
  const commitAttr = (name: string) => async (next: string): Promise<void> => {
    const value = next.trim();
    const attrs = { ...(exercise.attrs ?? {}) };
    if ((attrs[name] ?? "") === value) return;
    if (value) attrs[name] = value;
    else delete attrs[name];
    await onSave({ ...exercise, attrs }, exercise.ref);
  };

  const projectFiles = useEditorStore((s) => s.projectFiles);
  const missingFiles = isAuthored ? missingAttrFiles(exercise.attrs, projectFiles) : [];
  const platform = exercise.attrs?.platform ?? "";

  const handleRemove = () => {
    if (
      !window.confirm(
        inDocument
          ? `Remove ${noun} "${exercise.ref}" from the project? It will also be taken out of every place the document uses it.`
          : `Remove ${noun} "${exercise.ref}" from the project?`,
      )
    ) {
      return;
    }
    removeExercise(exercise);
    removeExerciseRefFromDocument(exercise.ref);
  };

  const actions: SettingsAction[] = readOnly
    ? []
    : [
      // An interactive's copy gets copies of its files, which its scripts
      // follow (see `copyInteractive`).
      ...(canDuplicateExercise(exercise, projectFiles, duplicateSupport)
        ? [
          {
            label: "Duplicate…",
            onClick: () => startDuplicate({ kind: "exercise", ref: exercise.ref }),
            title: `Make a copy of this ${noun} with a new title and ID`,
          },
        ]
        : []),
      { label: "Remove from project", onClick: handleRemove, danger: true },
    ];

  return (
    <div className="flex flex-col gap-2.5">
      <SettingsField label="Title" htmlFor="exercise-settings-title">
        <CommitField
          id="exercise-settings-title"
          value={exercise.title ?? ""}
          onCommit={commitTitle}
          disabled={readOnly}
          placeholder={noun === "interactive" ? "My interactive" : "My exercise"}
        />
        {isAuthored ? (
          <SettingsNote>Only shown in the editor, not in the document.</SettingsNote>
        ) : (
          <SettingsNote>
            {isDoenet
              ? "Printed where it is placed as an exercise or a project, not where it is placed on its own."
              : "Printed wherever the exercise is placed."}{" "}
            To leave it off one placement, add{" "}
            <code>title="no"</code> to that placement's embed code; <code>title="…"</code> gives it
            a different title there.
          </SettingsNote>
        )}
      </SettingsField>
      <SettingsField label="ID" htmlFor="exercise-settings-ref">
        <CommitField
          id="exercise-settings-ref"
          placeholder={noun === "interactive" ? "my-interactive" : "my-exercise"}
          value={exercise.ref}
          onCommit={commitRef}
          disabled={readOnly}
          mono
        />
      </SettingsField>
      {isDoenet && (
        <>
          <SettingsField label="Width" htmlFor="exercise-settings-width">
            <CommitField
              id="exercise-settings-width"
              placeholder="100%"
              value={exercise.attrs?.width ?? ""}
              onCommit={commitAttr("width")}
              disabled={readOnly}
              mono
            />
            <SettingsNote>
              The frame's width in the page, as PreTeXt's <code>width</code>. Its height follows the
              activity. DoenetML {effectiveDoenetmlVersion(docinfo ?? "")}
              {docinfo && /<doenetml\b/.test(docinfo) ? ", from the docinfo." : ", the default."}
            </SettingsNote>
          </SettingsField>
          <SettingsField label="Place as" htmlFor="exercise-settings-placement">
            <select
              id="exercise-settings-placement"
              className={clsx(FIELD_CONTROL_CLASSES, "max-w-[260px]")}
              value={placementTag}
              onChange={(e) => setPlacementTag(e.target.value as ExercisePlacementTag)}
            >
              {EXERCISE_PLACEMENT_TAGS.map((tag) => (
                <option key={tag} value={tag}>
                  {PLACEMENT_LABELS[tag]}
                </option>
              ))}
            </select>
            <SettingsNote>
              What surrounds the activity where it is placed. "Interactive only" fits a figure, or a
              task inside an exercise you write yourself.
            </SettingsNote>
          </SettingsField>
        </>
      )}
      {isAuthored && (
        <>
          <SettingsField label="Platform" htmlFor="interactive-settings-platform">
            <div className="flex items-start gap-2">
              <select
                id="interactive-settings-platform"
                className={clsx(FIELD_CONTROL_CLASSES, "max-w-[180px]")}
                value={platform}
                onChange={(e) => void commitAttr("platform")(e.target.value)}
                disabled={readOnly}
              >
                {INTERACTIVE_PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {INTERACTIVE_PLATFORM_LABELS[p]}
                  </option>
                ))}
                {!(INTERACTIVE_PLATFORMS as readonly string[]).includes(platform) && (
                  <option value={platform}>{platform || "(none)"}</option>
                )}
              </select>
              {platform === "d3" && (
                <div className="w-[90px]">
                  <CommitField
                    id="interactive-settings-version"
                    placeholder="version"
                    value={exercise.attrs?.version ?? ""}
                    onCommit={commitAttr("version")}
                    disabled={readOnly}
                    mono
                  />
                </div>
              )}
            </div>
            <SettingsNote>
              The library your scripts use, which PreTeXt loads for you. Pick JavaScript if they
              need none.{platform === "d3" ? " The box beside it is the D3 version." : ""}
            </SettingsNote>
          </SettingsField>
          <SettingsField label="Aspect" htmlFor="interactive-settings-aspect">
            <div className="max-w-[120px]">
              <CommitField
                id="interactive-settings-aspect"
                placeholder="1:1"
                value={exercise.attrs?.aspect ?? ""}
                onCommit={commitAttr("aspect")}
                disabled={readOnly}
                mono
              />
            </div>
            <SettingsNote>Its shape, as width:height.</SettingsNote>
          </SettingsField>
          <SettingsField label="Scripts" htmlFor="interactive-settings-source">
            <CommitField
              id="interactive-settings-source"
              placeholder={`${exercise.ref}/main.js`}
              value={exercise.attrs?.source ?? ""}
              onCommit={commitAttr("source")}
              disabled={readOnly}
              mono
            />
            <SettingsNote>
              Files or web addresses, run in this order. Scripts you add below are listed here for
              you.
            </SettingsNote>
          </SettingsField>
          <SettingsField label="Stylesheets" htmlFor="interactive-settings-css">
            <CommitField
              id="interactive-settings-css"
              placeholder={`${exercise.ref}/style.css`}
              value={exercise.attrs?.css ?? ""}
              onCommit={commitAttr("css")}
              disabled={readOnly}
              mono
            />
          </SettingsField>
          {missingFiles.length > 0 && (
            <SettingsNote tone="warning">
              Missing from the project: {missingFiles.join(", ")}. Add {missingFiles.length > 1 ? "them" : "it"} below,
              or fix the name above.
            </SettingsNote>
          )}
          <SettingsField label="Files">
            <InteractiveFiles interactiveRef={exercise.ref} actions={readOnly ? undefined : fileActions} />
          </SettingsField>
        </>
      )}
      <EmbedCode
        codeFor={(format) =>
          exerciseEmbedCode(exercise.ref, format, isAuthored ? "interactive" : isDoenet ? placementTag : "exercise")
        }
        defaultFormat={embedFormat}
      />
      {isAuthored && (
        <SettingsNote>
          To make it narrower, add <code>width="60%"</code> to the embed code. Use it in only one
          place in the document.
        </SettingsNote>
      )}
      {!inDocument && (
        <SettingsNote tone="warning">
          This {noun} isn't used in the document yet. Paste its embed code
          where it should appear.
        </SettingsNote>
      )}
      <SettingsActions actions={actions} />
    </div>
  );
};

export default ExerciseSettings;
