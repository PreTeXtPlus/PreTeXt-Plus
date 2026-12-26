import type { ProjectFile, SourceFormat } from "../../types/editor";
import { dataFilePath, dataFileTitle } from "../../dataFiles";
import { ID_REQUIRED_MESSAGE, idTakenMessage } from "../../idRules";
import { fileName, fileNameProblem, isTextFilePath, sanitizeFileName } from "../../interactives";
import { dataLinkEmbedCode, sanitizeXmlId } from "../../sectionUtils";
import { useEditorStore, useTakenRefs } from "../../store/hooks";
import { downloadProjectFile } from "../downloadFile";
import {
  CommitField,
  EmbedCode,
  SettingsActions,
  SettingsField,
  SettingsNote,
  type SettingsAction,
} from "./settingsUi";

/** What can be done to a data file, supplied by `Editors`. Absent for a reader. */
export interface DataFileActions {
  /**
   * Persist an edit to its title, ID or path. `prevRef` is the ID before the
   * edit, so that links to it follow. Rejects with the host's error.
   */
  save: (file: ProjectFile, prevRef: string) => Promise<void>;
  /** Remove it from the project, along with every link to it. */
  remove: (file: ProjectFile) => void;
}

export interface DataFileSettingsProps {
  file: ProjectFile;
  /** Default format for the embed-code picker — the root division's. */
  embedFormat: SourceFormat;
  /** Whether the document uses the file. */
  inDocument: boolean;
  actions?: DataFileActions;
}

/**
 * A data file's settings: its title (the text of a link to it), its ID, its
 * file name, the embed code, and download and removal.
 */
const DataFileSettings = ({ file, embedFormat, inDocument, actions }: DataFileSettingsProps) => {
  const projectFiles = useEditorStore((s) => s.projectFiles);
  const takenRefs = useTakenRefs();
  const name = fileName(file.path);

  const commitTitle = async (next: string): Promise<void> => {
    const title = next.trim();
    if (title === (file.title ?? "")) return;
    await actions?.save({ ...file, title }, file.ref);
  };

  const commitRef = async (next: string): Promise<string | void> => {
    const ref = sanitizeXmlId(next);
    if (!ref) return ID_REQUIRED_MESSAGE;
    if (ref === file.ref) return;
    if (takenRefs.has(ref)) return idTakenMessage(ref);
    await actions?.save({ ...file, ref }, file.ref);
  };

  const commitName = async (next: string): Promise<string | void> => {
    const problem = fileNameProblem(next);
    if (problem) return problem;
    const wanted = sanitizeFileName(next);
    if (wanted === name) return;
    // Its ending is how the editor and the document know what a file holds.
    if (!file.binary && !isTextFilePath(wanted)) {
      return "Give it an ending for a text file, like .csv, .tsv, .json or .txt.";
    }
    const path = dataFilePath(wanted);
    if (projectFiles?.some((f) => f.path === path)) return `There is already a data file named ${wanted}.`;
    await actions?.save({ ...file, path }, file.ref);
  };

  const handleRemove = () => {
    const what = `Delete ${name} from the project?`;
    if (window.confirm(inDocument ? `${what} Every link to it will also be taken out of the document.` : what)) {
      actions?.remove(file);
    }
  };

  const buttons: SettingsAction[] = [
    { label: "Download", onClick: () => downloadProjectFile(file), title: `Save a copy of ${name}` },
    ...(actions ? [{ label: "Delete file", danger: true, onClick: handleRemove }] : []),
  ];

  return (
    <div className="flex flex-col gap-2.5" data-testid="data-file-settings">
      <SettingsField label="Title" htmlFor="data-file-settings-title">
        <CommitField
          id="data-file-settings-title"
          value={file.title ?? ""}
          onCommit={commitTitle}
          disabled={!actions}
          placeholder={name}
        />
        <SettingsNote>The text of a link to it: “{dataFileTitle(file)}”.</SettingsNote>
      </SettingsField>
      <SettingsField label="ID" htmlFor="data-file-settings-ref">
        <CommitField
          id="data-file-settings-ref"
          value={file.ref}
          onCommit={commitRef}
          disabled={!actions}
          placeholder="my-data"
          mono
        />
      </SettingsField>
      <SettingsField label="File name" htmlFor="data-file-settings-name">
        <CommitField
          id="data-file-settings-name"
          value={name}
          onCommit={commitName}
          disabled={!actions}
          mono
        />
        <SettingsNote>The name readers get when they download it.</SettingsNote>
      </SettingsField>
      <EmbedCode codeFor={(format) => dataLinkEmbedCode(file.ref, format)} defaultFormat={embedFormat} />
      {inDocument ? (
        <SettingsNote>Paste this in a sentence for a link that downloads the file.</SettingsNote>
      ) : (
        <SettingsNote tone="warning">
          This file isn't used in the document yet. Paste its embed code in a sentence for a link that downloads it.
        </SettingsNote>
      )}
      <SettingsActions actions={buttons} />
    </div>
  );
};

export default DataFileSettings;
