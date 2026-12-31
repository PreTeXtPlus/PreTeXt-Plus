import { useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import clsx from "clsx";
import type { ProjectFile } from "../../types/editor";
import {
  fileName,
  fileNameProblem,
  filePathProblem,
  filesOfInteractive,
  isTextFilePath,
  sanitizeFileName,
} from "../../interactives";
import { useEditorStore } from "../../store/hooks";
import { useLockedReason } from "../lockedFeatures";
import { FIELD_CONTROL_CLASSES, SettingsButton, SettingsNote } from "./settingsUi";

/**
 * What can be done to the files interactives load, supplied by `Editors`
 * (which owns the pool, the shared doc and the host). Absent for a reader.
 */
export interface FileActions {
  /**
   * Add a file to an interactive's folder: typed (`content` a string, possibly
   * empty) or chosen from disk. The interactive is made to load a script or a
   * stylesheet. Rejects with the host's error.
   */
  add: (interactiveRef: string, name: string, content: string | File) => Promise<ProjectFile>;
  /** Give a file a new name in its folder. */
  rename: (file: ProjectFile, name: string) => Promise<void>;
  /** Remove a file from the project, and from every interactive loading it. */
  remove: (file: ProjectFile) => Promise<void>;
  /** Open a text file in the code editor. */
  open: (ref: string) => void;
  /** Whether the host stores files that are not text. */
  canUpload: boolean;
}

/** An upload larger than this is refused here; the host has its own, larger limit. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * The files in one interactive's folder: open a text file, remove one, start a
 * new one by name, or bring one in from disk. A chosen text file is read and
 * becomes text to edit; anything else is stored as it is.
 */
const InteractiveFiles = ({
  interactiveRef,
  actions,
}: {
  interactiveRef: string;
  actions?: FileActions;
}) => {
  const projectFiles = useEditorStore((s) => s.projectFiles);
  const openItem = useEditorStore((s) => s.openItem);
  const files = filesOfInteractive(interactiveRef, projectFiles);
  const uploadLockedReason = useLockedReason("fileUpload");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  };

  const addNamed = () => {
    if (!actions) return;
    const problem = fileNameProblem(newName);
    const name = sanitizeFileName(newName);
    if (problem) {
      setError(problem);
      return;
    }
    if (!isTextFilePath(name)) {
      setError("Give it an ending like .js, .css or .json. To add an image or other file, upload it.");
      return;
    }
    void run(async () => {
      const file = await actions.add(interactiveRef, name, "");
      setNewName("");
      actions.open(file.ref);
    });
  };

  const handleUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const chosen = e.target.files?.[0];
    e.target.value = "";
    if (!chosen || !actions) return;
    const name = sanitizeFileName(chosen.name);
    if (filePathProblem(name)) {
      setError(`${chosen.name} cannot be used as a file name.`);
      return;
    }
    if (chosen.size > MAX_FILE_BYTES) {
      setError(`${chosen.name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
      return;
    }
    if (!isTextFilePath(name) && !actions.canUpload) {
      setError(`${chosen.name} is not a text file. ${uploadLockedReason ?? "Only text files can be added here."}`);
      return;
    }
    void run(() => actions.add(interactiveRef, name, chosen));
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addNamed();
    }
  };

  return (
    <div className="flex flex-col gap-1.5" data-testid="interactive-files">
      {files.length === 0 ? (
        <SettingsNote>None yet.</SettingsNote>
      ) : (
        <ul className="list-none m-0 p-0 flex flex-col gap-0.5">
          {files.map((file) => {
            const isOpen = openItem.kind === "file" && openItem.ref === file.ref;
            return (
              <li
                key={file.ref}
                data-testid={`interactive-file-${fileName(file.path)}`}
                className="flex items-center gap-2 text-[0.78rem] text-slate-700"
              >
                {file.binary ? (
                  <span className="font-mono overflow-hidden text-ellipsis whitespace-nowrap" title={file.path}>
                    {fileName(file.path)}
                  </span>
                ) : (
                  <button
                    type="button"
                    className={clsx(
                      "bg-transparent border-none p-0 font-mono text-[0.78rem] text-blue-700 cursor-pointer hover:underline overflow-hidden text-ellipsis whitespace-nowrap",
                      isOpen && "font-semibold",
                    )}
                    onClick={() => actions?.open(file.ref)}
                    title={`Open ${file.path}`}
                    disabled={!actions}
                  >
                    {fileName(file.path)}
                  </button>
                )}
                {file.binary && <span className="text-[0.7rem] text-slate-400">uploaded</span>}
                {actions && (
                  <button
                    type="button"
                    className="bg-transparent border-none p-0 font-[inherit] text-[0.72rem] text-slate-500 cursor-pointer hover:text-red-700 hover:underline"
                    onClick={() => {
                      if (window.confirm(`Delete ${file.path} from the project?`)) void run(() => actions.remove(file));
                    }}
                    title="Delete this file from the project"
                    disabled={busy}
                  >
                    Delete
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {actions && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <input
            className={clsx(FIELD_CONTROL_CLASSES, "font-mono max-w-[180px]")}
            type="text"
            value={newName}
            placeholder="helpers.js"
            aria-label="Name of a new file"
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={busy}
            data-testid="interactive-new-file-name"
          />
          <SettingsButton onClick={addNamed} disabled={busy || !newName.trim()}>
            New file
          </SettingsButton>
          <span className="text-[0.78rem] text-slate-500">or</span>
          <SettingsButton onClick={() => fileInput.current?.click()} disabled={busy}>
            {busy ? "Working…" : "Upload a file…"}
          </SettingsButton>
          <input
            ref={fileInput}
            type="file"
            className="hidden"
            data-testid="interactive-file-input"
            onChange={handleUpload}
          />
        </div>
      )}
      {actions && uploadLockedReason && <SettingsNote>{uploadLockedReason}</SettingsNote>}
      {error && (
        <div role="alert">
          <SettingsNote tone="error">{error}</SettingsNote>
        </div>
      )}
    </div>
  );
};

export default InteractiveFiles;
