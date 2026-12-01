import { useEffect, useRef, useState, type ChangeEvent } from "react";
import clsx from "clsx";
import type { Asset, Exercise, SourceFormat } from "../../types/editor";
import {
  EXERCISE_PLACEMENT_TAGS,
  exerciseEmbedCode,
  sanitizeXmlId,
  slugifyTitle,
  uniqueRef,
  type ExercisePlacementTag,
} from "../../sectionUtils";
import { effectiveDoenetmlVersion } from "../../doenet";
import {
  JS_SURFACES,
  JS_SURFACE_LABELS,
  SUPPORT_FILE_ACCEPT,
  isInteractive,
  isJsInteractive,
  isSupportFile,
  jsInteractiveFileRefs,
  jsSlateId,
  jsSurface,
} from "../../interactives";
import { buildProjectExerciseView } from "../../exerciseView";
import { useEditorStore, useTakenRefs } from "../../store/hooks";
import { ID_REQUIRED_MESSAGE, idTakenMessage } from "../../idRules";
import {
  CommitField,
  EmbedCode,
  FIELD_CONTROL_CLASSES,
  SettingsActions,
  SettingsButton,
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
  /**
   * Store a file a JavaScript interactive loads (a library, a stylesheet) as a
   * file asset of the project, under `ref`, and return it. Without one, an
   * interactive can only use the files the project already has.
   */
  onUploadFile?: (file: File, title: string, ref: string) => Promise<Asset>;
  readOnly?: boolean;
}

/**
 * An exercise's settings: its title (the `<title>` its element is built with),
 * its id (the ref every embed names, and its `xml:id` and `@label`), the embed
 * code, and removal. Its body is the exercise designer itself.
 */
const ExerciseSettings = ({ exercise, embedFormat, onSave, onUploadFile, readOnly }: ExerciseSettingsProps) => {
  const divisions = useEditorStore((s) => s.divisions);
  const projectExercises = useEditorStore((s) => s.projectExercises) ?? [];
  const docinfo = useEditorStore((s) => (s.useCommonDocinfo ? s.commonDocinfo : s.docinfo));
  const isDoenet = exercise.sourceFormat === "doenetml";
  const isJs = isJsInteractive(exercise);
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
  const takenRefs = useTakenRefs();
  const removeExercise = useEditorStore((s) => s.removeExercise);
  const canDuplicate = useEditorStore((s) => s.duplicateSupport.exercise);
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
    if (takenRefs.has(ref)) {
      return idTakenMessage(ref);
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

  // ── The files a JavaScript interactive loads ────────────────────────────
  const projectAssets = useEditorStore((s) => s.projectAssets) ?? [];
  const removeAsset = useEditorStore((s) => s.removeAsset);
  const supportFiles = isJs ? projectAssets.filter(isSupportFile) : [];
  const loadedRefs = jsInteractiveFileRefs(exercise.attrs);
  const missingRefs = loadedRefs.filter((ref) => !supportFiles.some((a) => a.ref === ref));
  const fileInput = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  // The list as last known: the record's, or the one a change made here has
  // just asked for. An upload finishes long after the render it started in, and
  // a second can start before the first is saved; each must add to the list as
  // it is by then, not as it was when the file was chosen.
  const filesAttr = exercise.attrs?.files;
  const latestRefs = useRef(loadedRefs);
  useEffect(() => {
    latestRefs.current = jsInteractiveFileRefs({ files: filesAttr ?? "" });
  }, [filesAttr]);
  const currentRefs = () => latestRefs.current;

  const commitFiles = async (refs: string[]) => {
    const before = latestRefs.current;
    latestRefs.current = refs;
    try {
      const attrs = { ...(exercise.attrs ?? {}) };
      if (refs.length) attrs.files = refs.join(" ");
      else delete attrs.files;
      await onSave({ ...exercise, attrs }, exercise.ref);
    } catch (err) {
      if (latestRefs.current === refs) latestRefs.current = before;
      throw err;
    }
  };

  const toggleFile = (ref: string, load: boolean) => {
    const rest = currentRefs().filter((r) => r !== ref);
    return commitFiles(load ? [...rest, ref] : rest);
  };

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !onUploadFile || isUploading) return;
    if (!/\.(m?js|css)$/i.test(file.name)) {
      setFileError(`${file.name} is not a .js or .css file.`);
      return;
    }
    setFileError(null);
    setIsUploading(true);
    try {
      const ref = uniqueRef(slugifyTitle(file.name.replace(/\.[^.]+$/, "")) || "file", takenRefs);
      const asset = await onUploadFile(file, file.name, ref);
      if (!isSupportFile(asset)) {
        setFileError(`${file.name} was stored, but not as a script or stylesheet, so it cannot be loaded.`);
      } else if (asset.ref) {
        await toggleFile(asset.ref, true);
      }
    } catch (err) {
      setFileError(err instanceof Error ? err.message : "The file could not be uploaded.");
    } finally {
      setIsUploading(false);
    }
  };

  const deleteFile = (asset: Asset) => {
    if (
      !window.confirm(
        `Delete ${asset.fileRef ?? asset.ref} from the project? Any interactive that loads it will stop working.`,
      )
    ) {
      return;
    }
    if (asset.ref && currentRefs().includes(asset.ref)) void toggleFile(asset.ref, false);
    removeAsset(asset);
  };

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
      ...(canDuplicate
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
        {isJs ? (
          <SettingsNote>A name for the editor's lists. It is not printed in the document.</SettingsNote>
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
      {isJs && (
        <>
          <SettingsField label="Draws on" htmlFor="interactive-settings-surface">
            <select
              id="interactive-settings-surface"
              className={clsx(FIELD_CONTROL_CLASSES, "max-w-[300px]")}
              value={jsSurface(exercise.attrs)}
              onChange={(e) => void commitAttr("surface")(e.target.value)}
              disabled={readOnly}
            >
              {JS_SURFACES.map((surface) => (
                <option key={surface} value={surface}>
                  {JS_SURFACE_LABELS[surface]}
                </option>
              ))}
            </select>
            {jsSurface(exercise.attrs) !== "none" && (
              <SettingsNote>
                The element PreTeXt puts on the interactive's page for the script, with the id{" "}
                <code>{jsSlateId(exercise.ref)}</code>.
              </SettingsNote>
            )}
          </SettingsField>
          <SettingsField label="Files">
            {supportFiles.length === 0 && missingRefs.length === 0 ? (
              <SettingsNote>
                None. A library or stylesheet the script needs is uploaded here, kept with the
                project, and loaded before the script runs.
              </SettingsNote>
            ) : (
              <ul className="list-none m-0 p-0 flex flex-col gap-1" data-testid="interactive-files">
                {supportFiles.map((asset) => (
                  <li key={asset.ref} className="flex items-center gap-2 text-[0.78rem] text-slate-700">
                    <label className="flex items-center gap-1.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={!!asset.ref && loadedRefs.includes(asset.ref)}
                        onChange={(e) => asset.ref && void toggleFile(asset.ref, e.target.checked)}
                        disabled={readOnly}
                      />
                      <span className="font-mono overflow-hidden text-ellipsis whitespace-nowrap">
                        {asset.fileRef ?? asset.ref}
                      </span>
                    </label>
                    {!readOnly && (
                      <button
                        type="button"
                        className="bg-transparent border-none p-0 font-[inherit] text-[0.72rem] text-slate-500 cursor-pointer hover:text-red-700 hover:underline"
                        onClick={() => deleteFile(asset)}
                        title="Delete this file from the project"
                      >
                        Delete
                      </button>
                    )}
                  </li>
                ))}
                {missingRefs.map((ref) => (
                  <li key={ref} className="flex items-center gap-2 text-[0.78rem] text-amber-700">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked
                        onChange={() => void toggleFile(ref, false)}
                        disabled={readOnly}
                      />
                      <span className="font-mono">{ref}</span>
                    </label>
                    <span>is no longer in the project</span>
                  </li>
                ))}
              </ul>
            )}
            {supportFiles.length > 0 && (
              <SettingsNote>
                The ticked files are loaded before the script, in the order they were ticked. The
                project's .js and .css files are shared by all its interactives.
              </SettingsNote>
            )}
            {onUploadFile && !readOnly && (
              <div>
                <SettingsButton onClick={() => fileInput.current?.click()} disabled={isUploading}>
                  {isUploading ? "Uploading…" : "Upload a .js or .css file…"}
                </SettingsButton>
                <input
                  ref={fileInput}
                  type="file"
                  accept={SUPPORT_FILE_ACCEPT}
                  className="hidden"
                  data-testid="interactive-file-input"
                  onChange={(e) => void handleFile(e)}
                />
              </div>
            )}
            {fileError && (
              <div role="alert">
                <SettingsNote tone="error">{fileError}</SettingsNote>
              </div>
            )}
          </SettingsField>
          <label className="flex items-center gap-1.5 text-[0.78rem] text-slate-700">
            <input
              type="checkbox"
              checked={exercise.attrs?.["script-type"] === "module"}
              onChange={(e) => void commitAttr("script-type")(e.target.checked ? "module" : "")}
              disabled={readOnly}
            />
            The script is an ES module (it may use <code>import</code>)
          </label>
        </>
      )}
      <EmbedCode
        codeFor={(format) =>
          exerciseEmbedCode(exercise.ref, format, isJs ? "interactive" : isDoenet ? placementTag : "exercise")
        }
        defaultFormat={embedFormat}
      />
      {isJs && (
        <SettingsNote>
          Its size is set where it is placed: add <code>width="60%"</code> and{" "}
          <code>aspect="4:3"</code> (width:height) to the embed code. Without them it is the full
          width and square.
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
