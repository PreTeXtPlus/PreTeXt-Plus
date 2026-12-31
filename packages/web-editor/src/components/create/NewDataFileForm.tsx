import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import clsx from "clsx";
import type { ProjectFile } from "../../types/editor";
import { dataFileContent, dataFilePath, MAX_DATA_FILE_BYTES } from "../../dataFiles";
import { ID_REQUIRED_MESSAGE, idTakenMessage } from "../../idRules";
import { fileExtension, fileName, fileNameProblem, isTextFilePath, sanitizeFileName, uniqueFilePath } from "../../interactives";
import { sanitizeXmlId, slugifyTitle, uniqueRef } from "../../sectionUtils";
import { useEditorStore, useTakenRefs } from "../../store/hooks";
import { FIELD_CONTROL_CLASSES, SettingsButton, SettingsField, SettingsNote } from "../settings/settingsUi";
import { useLockedReason } from "../lockedFeatures";
import { titleFromFilename } from "./titleFromFilename";

/** What the form asks for: `content` is text to edit here, or a file to store as it is. */
export interface NewDataFile {
  ref: string;
  title: string;
  /** Its name in the data folder, already one a file can have. */
  name: string;
  content: string | File;
}

export interface NewDataFileFormProps {
  /** The unlinked placeholder ref this file will bind, if resolving one. */
  resolveRef?: string;
  /** The name a diagram already reads the file by, if it is made for one. */
  fileName?: string;
  /** Whether the host stores files that are not text. */
  canUpload: boolean;
  /** Make the file. Rejects with the host's error. */
  onCreate: (file: NewDataFile) => Promise<ProjectFile>;
  /** The file now exists — see `NewItemPane`. */
  onCreated: (file: ProjectFile) => void;
  onCancel: () => void;
  /** Told when a request to the host starts and settles. */
  onBusyChange?: (busy: boolean) => void;
}

/**
 * The creation form for a data file: one chosen from disk or, with none
 * chosen, an empty text file to type or paste into. Its title, ID and file name
 * are suggested from the chosen file until the author edits them.
 */
const NewDataFileForm = ({
  resolveRef,
  fileName: wantedName,
  canUpload,
  onCreate,
  onCreated,
  onCancel,
  onBusyChange,
}: NewDataFileFormProps) => {
  const uploadLockedReason = useLockedReason("fileUpload");
  const takenRefs = useTakenRefs();
  const projectFiles = useEditorStore((s) => s.projectFiles);
  const takenPaths = new Set((projectFiles ?? []).map((f) => f.path));

  const [upload, setUpload] = useState<File | null>(null);
  // `null` is "still following the suggestion", as in the other forms.
  const [editedTitle, setEditedTitle] = useState<string | null>(null);
  const [editedRef, setEditedRef] = useState<string | null>(resolveRef ?? null);
  const [editedName, setEditedName] = useState<string | null>(wantedName ?? null);

  const title = editedTitle ?? titleFromFilename(upload?.name ?? wantedName ?? "");
  const ref = editedRef ?? (title.trim() ? uniqueRef(slugifyTitle(title) || "data", takenRefs) : "");
  const suggestedPath = upload
    ? dataFilePath(upload.name)
    : title.trim() && dataFilePath(`${slugifyTitle(title) || "data"}.csv`);
  const name = editedName ?? (suggestedPath ? fileName(uniqueFilePath(suggestedPath, takenPaths)) : "");

  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const fieldId = useId();

  useEffect(() => {
    onBusyChange?.(isCreating);
  }, [isCreating, onBusyChange]);

  const handleFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_DATA_FILE_BYTES) {
      setError(`${file.name} is larger than ${MAX_DATA_FILE_BYTES / 1024 / 1024} MB.`);
      return;
    }
    setError(null);
    setUpload(file);
    // The name follows the file: one typed for another file would mislabel this
    // one. One a diagram reads it by stays, unless the file is of another kind.
    setEditedName(wantedName && fileExtension(wantedName) === fileExtension(file.name) ? wantedName : null);
  };

  const handleCreate = async () => {
    if (isCreating) return;
    const sanitizedRef = sanitizeXmlId(ref);
    if (!sanitizedRef) return setError(ID_REQUIRED_MESSAGE);
    if (takenRefs.has(sanitizedRef)) return setError(idTakenMessage(sanitizedRef));
    const nameProblem = fileNameProblem(name);
    if (nameProblem) return setError(nameProblem);
    const sanitizedName = sanitizeFileName(name);
    if (takenPaths.has(dataFilePath(sanitizedName))) {
      return setError(`There is already a data file named ${sanitizedName}.`);
    }
    if (!upload && !isTextFilePath(sanitizedName)) {
      return setError("Give it an ending for a text file, like .csv, .tsv, .json or .txt. To add any other kind, choose a file.");
    }
    setError(null);
    setIsCreating(true);
    try {
      const content = upload ? await dataFileContent(new File([upload], sanitizedName, { type: upload.type })) : "";
      if (typeof content !== "string" && !canUpload) {
        throw new Error(
          `${upload?.name ?? sanitizedName} is not a text file. ${uploadLockedReason ?? "Only text files can be added here."}`,
        );
      }
      onCreated(await onCreate({ ref: sanitizedRef, title: title.trim(), name: sanitizedName, content }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add this file.");
      setIsCreating(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") void handleCreate();
  };

  return (
    <div className="flex flex-col gap-2.5" data-testid="new-data-file-form">
      <SettingsField label="File">
        <div className="flex items-center gap-2 flex-wrap">
          <SettingsButton onClick={() => fileInput.current?.click()} disabled={isCreating}>
            {upload ? "Choose a different file…" : "Choose a file…"}
          </SettingsButton>
          {upload ? (
            <>
              <span className="font-mono text-[0.78rem] text-slate-700" data-testid="new-data-file-chosen">
                {upload.name}
              </span>
              <SettingsButton onClick={() => setUpload(null)} disabled={isCreating}>
                Start empty instead
              </SettingsButton>
            </>
          ) : (
            <span className="text-[0.78rem] text-slate-500">or leave this and start with an empty text file</span>
          )}
        </div>
        <input
          ref={fileInput}
          type="file"
          className="hidden"
          aria-label="Choose a file"
          data-testid="new-data-file-input"
          onChange={handleFile}
        />
        <SettingsNote>
          Text files such as .csv can be edited here and read by programs.{" "}
          {!uploadLockedReason && "Anything else, such as a spreadsheet, is kept as it is. "}
          Data files are published with your document, so anyone who can read it can get them.
        </SettingsNote>
        {uploadLockedReason && <SettingsNote>{uploadLockedReason}</SettingsNote>}
      </SettingsField>
      <SettingsField label="Title" htmlFor={`${fieldId}-title`}>
        <input
          id={`${fieldId}-title`}
          className={FIELD_CONTROL_CLASSES}
          type="text"
          value={title}
          placeholder="My data"
          onChange={(e) => setEditedTitle(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isCreating}
        />
      </SettingsField>
      <SettingsField label="ID" htmlFor={`${fieldId}-ref`}>
        <input
          id={`${fieldId}-ref`}
          className={clsx(FIELD_CONTROL_CLASSES, "font-mono")}
          type="text"
          value={ref}
          placeholder="my-data"
          onChange={(e) => setEditedRef(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isCreating}
        />
        {resolveRef && (
          <SettingsNote>
            Every place the document uses <code>{resolveRef}</code> will use this file
            {ref.trim() && sanitizeXmlId(ref) !== resolveRef ? ` (renamed to ${sanitizeXmlId(ref)})` : ""}.
          </SettingsNote>
        )}
      </SettingsField>
      <SettingsField label="File name" htmlFor={`${fieldId}-name`}>
        <input
          id={`${fieldId}-name`}
          className={clsx(FIELD_CONTROL_CLASSES, "font-mono")}
          type="text"
          value={name}
          placeholder="my-data.csv"
          onChange={(e) => setEditedName(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isCreating}
        />
      </SettingsField>
      {error && (
        <div role="alert">
          <SettingsNote tone="error">{error}</SettingsNote>
        </div>
      )}
      <div className="flex gap-1.5">
        <SettingsButton variant="primary" onClick={() => void handleCreate()} disabled={isCreating}>
          {isCreating ? "Adding…" : "Create"}
        </SettingsButton>
        <SettingsButton onClick={onCancel} disabled={isCreating}>
          Cancel
        </SettingsButton>
      </div>
    </div>
  );
};

export default NewDataFileForm;
