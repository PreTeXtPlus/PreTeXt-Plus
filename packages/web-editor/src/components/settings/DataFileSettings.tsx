import { useState } from "react";
import clsx from "clsx";
import type { ProjectFile, SourceFormat } from "../../types/editor";
import { dataFilePath, dataFileTitle } from "../../dataFiles";
import { ID_REQUIRED_MESSAGE, idTakenMessage } from "../../idRules";
import { fileName, fileNameProblem, isTextFilePath, sanitizeFileName } from "../../interactives";
import { dataFileEmbedCode, sanitizeXmlId, type DataFileTag } from "../../sectionUtils";
import { useEditorStore, useTakenRefs } from "../../store/hooks";
import { downloadProjectFile } from "../downloadFile";
import {
  CommitField,
  EmbedCode,
  FIELD_CONTROL_CLASSES,
  SettingsActions,
  SettingsField,
  SettingsNote,
  type SettingsAction,
} from "./settingsUi";

/** What can be done to a data file, supplied by `Editors`. Absent for a reader. */
export interface DataFileActions {
  /**
   * Persist an edit to its title, ID or path. `prevRef` is the ID before the
   * edit, so that what names it follows. Rejects with the host's error.
   */
  save: (file: ProjectFile, prevRef: string) => Promise<void>;
  /** Remove it from the project, and from everywhere the document uses it. */
  remove: (file: ProjectFile) => void;
}

export interface DataFileSettingsProps {
  file: ProjectFile;
  /** Default format for the embed-code picker — the root division's. */
  embedFormat: SourceFormat;
  /** Whether the document uses the file. */
  inDocument: boolean;
  /** What the document's placeholders do with it. */
  usedAs?: readonly DataFileTag[];
  actions?: DataFileActions;
}

/**
 * A data file's settings: its title (the text of a link to it), its ID, its
 * file name, the embed code for a link or for a program, and download and
 * removal.
 */
const DataFileSettings = ({ file, embedFormat, inDocument, usedAs = [], actions }: DataFileSettingsProps) => {
  const projectFiles = useEditorStore((s) => s.projectFiles);
  const takenRefs = useTakenRefs();
  const name = fileName(file.path);
  // Opens on what the document does with it, when that is only for a program.
  const [use, setUse] = useState<DataFileTag>(
    usedAs.length === 1 && usedAs[0] === "datafile" ? "datafile" : "dataurl",
  );
  const [hidden, setHidden] = useState(false);
  const isForProgram = use === "datafile";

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
    if (window.confirm(inDocument ? `${what} It will also be taken out everywhere the document uses it.` : what)) {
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
        <SettingsNote>
          The name readers get when they download it
          {file.binary ? "." : ", and the name a program opens it by. If you change it, change it in your programs too."}
        </SettingsNote>
      </SettingsField>
      <SettingsField label="Use as" htmlFor="data-file-settings-use">
        <select
          id="data-file-settings-use"
          className={clsx(FIELD_CONTROL_CLASSES, "max-w-[260px]")}
          value={use}
          onChange={(e) => setUse(e.target.value as DataFileTag)}
        >
          <option value="dataurl">A link to download it</option>
          <option value="datafile">Data for a program</option>
        </select>
      </SettingsField>
      {isForProgram && file.binary ? (
        <SettingsNote tone="warning">
          This file is kept as an upload, and a program can only read a data file kept as text: one with an ending like
          .csv or .txt, in UTF-8, up to 1 MB. If it came from Excel, save it as "CSV UTF-8" and add that.
        </SettingsNote>
      ) : (
        <>
          {isForProgram && (
            <label className="flex items-center gap-1.5 text-[0.78rem] text-slate-700 cursor-pointer">
              <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
              Hide the data on web pages
            </label>
          )}
          <EmbedCode
            codeFor={(format) => dataFileEmbedCode(file.ref, format, use, isForProgram && hidden)}
            defaultFormat={embedFormat}
          />
          {!inDocument && <SettingsNote tone="warning">This file isn't used in the document yet.</SettingsNote>}
          {isForProgram ? (
            <SettingsNote>
              Paste this on the same page as the program, on a line of its own. Then add{" "}
              <code>add-files="{file.ref}"</code> to the <code>{"<program>"}</code>, whose code opens the file by its
              name, as in <code>open("{name}")</code>.
              {embedFormat !== "pretext" && " The program itself has to be written in PreTeXt, in a snippet for example."}
            </SettingsNote>
          ) : (
            <SettingsNote>Paste this in a sentence for a link that downloads the file.</SettingsNote>
          )}
        </>
      )}
      <SettingsActions actions={buttons} />
    </div>
  );
};

export default DataFileSettings;
