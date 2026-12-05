import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import clsx from "clsx";
import type { Exercise } from "../../types/editor";
import { sanitizeXmlId, slugifyTitle, uniqueRef } from "../../sectionUtils";
import { normalizeLineEndings } from "../../lineEndings";
import { useTakenRefs } from "../../store/hooks";
import { ID_REQUIRED_MESSAGE, idTakenMessage } from "../../idRules";
import {
  INTERACTIVE_TEMPLATES,
  canvasInteractiveDraft,
  type InteractiveDraft,
  type InteractiveTemplateFile,
} from "../../interactives";
import { DOENET_DEFAULT_ATTRS, DOENET_STARTER } from "../../doenet";
import {
  FIELD_CONTROL_CLASSES,
  SettingsButton,
  SettingsField,
  SettingsNote,
} from "../settings/settingsUi";

export interface NewInteractiveFormProps {
  /**
   * Persist the new interactive; the host returns the created record and has
   * the final say on ref uniqueness. Without one, it is created locally.
   */
  onCreate?: (exercise: Exercise) => Promise<Exercise>;
  /**
   * Make the files a template starts the new interactive with, in its folder.
   * Awaited before the interactive is opened, so its preview finds them.
   */
  onFiles?: (exercise: Exercise, files: InteractiveTemplateFile[]) => Promise<void>;
  /** The interactive now exists — see `NewItemPane`. */
  onCreated: (exercise: Exercise) => void;
  onCancel: () => void;
  /** Told when a request to the host starts and settles. */
  onBusyChange?: (busy: boolean) => void;
}

/** See `localExerciseId` in `NewExerciseForm`. */
function localInteractiveId(): string {
  return `interactive-${Date.now()}`;
}

/** A script larger than this is refused: it is kept, and synced, as the record's text. */
const MAX_SCRIPT_BYTES = 512 * 1024;

/** `dots.min.js` → `dots`: the name a file suggests for its title. */
const titleFromFilename = (name: string): string =>
  name.replace(/\.(min\.)?(m?js)$/i, "").replace(/[-_.]+/g, " ").trim();

/** What the Type picker offers: an interactive written as PreTeXt, or a Doenet activity. */
type NewInteractiveType = "pretext" | "doenetml";

/**
 * The creation form for an interactive: a title, an id and which type it is.
 * One written as PreTeXt starts from a template — a body with its slate, and a
 * script in the interactive's folder — or from a `.js` file of the author's,
 * which becomes that script. A Doenet activity starts from Doenet's starter
 * and opens in Doenet's editor.
 */
const NewInteractiveForm = ({ onCreate, onFiles, onCreated, onCancel, onBusyChange }: NewInteractiveFormProps) => {
  const takenRefs = useTakenRefs();

  const [title, setTitle] = useState("");
  const [editedRef, setEditedRef] = useState<string | null>(null);
  const ref = editedRef ?? (title.trim() ? uniqueRef(slugifyTitle(title) || "interactive", takenRefs) : "");
  const [type, setType] = useState<NewInteractiveType>("pretext");
  const isAuthored = type === "pretext";
  const [templateId, setTemplateId] = useState(INTERACTIVE_TEMPLATES[0].id);
  const [upload, setUpload] = useState<{ name: string; source: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const fieldId = useId();

  useEffect(() => {
    onBusyChange?.(isCreating);
  }, [isCreating, onBusyChange]);

  const template = INTERACTIVE_TEMPLATES.find((t) => t.id === templateId) ?? INTERACTIVE_TEMPLATES[0];

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_SCRIPT_BYTES) {
      setError(`${file.name} is larger than ${MAX_SCRIPT_BYTES / 1024} KB. Load a library that size from a URL instead (Libraries, in the interactive's settings).`);
      return;
    }
    const source = normalizeLineEndings(await file.text());
    if (source.includes("\u0000")) {
      setError(`${file.name} does not look like a text file.`);
      return;
    }
    setError(null);
    setUpload({ name: file.name, source });
    if (!title.trim()) setTitle(titleFromFilename(file.name));
  };

  const handleCreate = async () => {
    if (isCreating) return;
    const sanitized = sanitizeXmlId(ref);
    if (!sanitized) {
      setError(ID_REQUIRED_MESSAGE);
      return;
    }
    if (takenRefs.has(sanitized)) {
      setError(idTakenMessage(sanitized));
      return;
    }
    setError(null);
    const draft: InteractiveDraft | null = !isAuthored
      ? null
      : upload
        ? canvasInteractiveDraft(sanitized, upload.source)
        : template.build(sanitized);
    const exercise: Exercise = draft
      ? {
          kind: "interactive",
          ref: sanitized,
          title: title.trim(),
          source: draft.source,
          attrs: { ...draft.attrs },
        }
      : {
          kind: "interactive",
          ref: sanitized,
          title: title.trim(),
          sourceFormat: "doenetml",
          source: DOENET_STARTER,
          attrs: { ...DOENET_DEFAULT_ATTRS },
        };
    setIsCreating(true);
    try {
      const created = onCreate ? await onCreate(exercise) : { id: localInteractiveId(), ...exercise };
      if (draft) await onFiles?.(created, draft.files);
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create interactive.");
      setIsCreating(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") void handleCreate();
  };

  return (
    <div className="flex flex-col gap-2.5" data-testid="new-interactive-form">
      <SettingsField label="Type" htmlFor={`${fieldId}-type`}>
        <select
          id={`${fieldId}-type`}
          className={clsx(FIELD_CONTROL_CLASSES, "max-w-[260px]")}
          value={type}
          onChange={(e) => setType(e.target.value as NewInteractiveType)}
          disabled={isCreating}
          data-testid="new-interactive-type"
        >
          <option value="pretext">PreTeXt interactive (with scripts)</option>
          <option value="doenetml">Doenet activity</option>
        </select>
        <SettingsNote>
          {isAuthored
            ? "You write the inside of a PreTeXt <interactive>: its slates, their layout and instructions. Its scripts and stylesheets are files kept with it."
            : "Written in DoenetML, in Doenet's editor. It can be placed on its own, or as an exercise or a project."}
        </SettingsNote>
      </SettingsField>
      <SettingsField label="Title" htmlFor={`${fieldId}-title`}>
        <input
          id={`${fieldId}-title`}
          className={FIELD_CONTROL_CLASSES}
          type="text"
          value={title}
          placeholder="My interactive"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isCreating}
          autoFocus
        />
      </SettingsField>
      <SettingsField label="ID" htmlFor={`${fieldId}-ref`}>
        <input
          id={`${fieldId}-ref`}
          className={clsx(FIELD_CONTROL_CLASSES, "font-mono")}
          type="text"
          value={ref}
          placeholder="my-interactive"
          onChange={(e) => setEditedRef(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isCreating}
        />
      </SettingsField>
      {isAuthored && (
      <SettingsField label="Start from" htmlFor={`${fieldId}-template`}>
        {upload ? (
          <div className="flex items-center gap-2">
            <span className="font-mono text-[0.78rem] text-slate-700" data-testid="new-interactive-file">
              {upload.name}
            </span>
            <SettingsButton onClick={() => setUpload(null)} disabled={isCreating}>
              Use a template instead
            </SettingsButton>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 flex-wrap">
              <select
                id={`${fieldId}-template`}
                className={clsx(FIELD_CONTROL_CLASSES, "max-w-[200px]")}
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                disabled={isCreating}
              >
                {INTERACTIVE_TEMPLATES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
              <span className="text-[0.78rem] text-slate-500">or</span>
              <SettingsButton onClick={() => fileInput.current?.click()} disabled={isCreating}>
                Upload a .js file…
              </SettingsButton>
            </div>
            <SettingsNote>{template.description}</SettingsNote>
          </>
        )}
        <input
          ref={fileInput}
          type="file"
          accept=".js,.mjs,text/javascript,application/javascript"
          className="hidden"
          data-testid="new-interactive-file-input"
          onChange={(e) => void handleFile(e)}
        />
      </SettingsField>
      )}
      {error && (
        <div role="alert">
          <SettingsNote tone="error">{error}</SettingsNote>
        </div>
      )}
      <div className="flex gap-1.5">
        <SettingsButton variant="primary" onClick={() => void handleCreate()} disabled={isCreating}>
          {isCreating ? "Creating…" : "Create"}
        </SettingsButton>
        <SettingsButton onClick={onCancel} disabled={isCreating}>
          Cancel
        </SettingsButton>
      </div>
    </div>
  );
};

export default NewInteractiveForm;
