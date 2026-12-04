import type { ProjectFile } from "../../types/editor";
import { fileName, fileOwnerRef, filePathProblem, isAuthoredInteractive, sanitizeFileName } from "../../interactives";
import { useEditorStore } from "../../store/hooks";
import { CommitField, SettingsActions, SettingsButton, SettingsField, SettingsNote, type SettingsAction } from "./settingsUi";
import type { FileActions } from "./InteractiveFiles";

export interface FileSettingsProps {
  file: ProjectFile;
  actions?: FileActions;
}

/**
 * A file's settings: its name in its folder, the interactive it belongs to,
 * and removal. Its text is the buffer beneath.
 */
const FileSettings = ({ file, actions }: FileSettingsProps) => {
  const projectExercises = useEditorStore((s) => s.projectExercises);
  const projectFiles = useEditorStore((s) => s.projectFiles);
  const openExercise = useEditorStore((s) => s.openExercise);
  const ownerRef = fileOwnerRef(file.path);
  const owner = projectExercises?.find((e) => e.ref === ownerRef && isAuthoredInteractive(e));

  const commitName = async (next: string): Promise<string | void> => {
    const name = sanitizeFileName(next);
    if (name === fileName(file.path)) return;
    const problem = filePathProblem(name);
    if (problem) return problem;
    const path = `${file.path.slice(0, file.path.lastIndexOf("/") + 1)}${name}`;
    if (projectFiles?.some((f) => f.path === path)) return `There is already a file named ${name} here.`;
    await actions?.rename(file, name);
  };

  const fileActions: SettingsAction[] = actions
    ? [
        {
          label: "Delete file",
          danger: true,
          onClick: () => {
            if (window.confirm(`Delete ${file.path} from the project?`)) void actions.remove(file);
          },
        },
      ]
    : [];

  return (
    <div className="flex flex-col gap-2.5">
      <SettingsField label="Name" htmlFor="file-settings-name">
        <CommitField
          id="file-settings-name"
          value={fileName(file.path)}
          onCommit={commitName}
          disabled={!actions}
          mono
        />
        <SettingsNote>
          In the document's external directory it is <code>{file.path}</code>, which is how an
          interactive's <code>source</code> or <code>css</code> names it.
        </SettingsNote>
      </SettingsField>
      {owner && (
        <SettingsField label="Belongs to">
          <div className="flex items-center gap-2">
            <span className="text-[0.78rem] text-slate-700">{owner.title || owner.ref}</span>
            <SettingsButton onClick={() => openExercise(owner.ref)}>Open the interactive</SettingsButton>
          </div>
        </SettingsField>
      )}
      <SettingsActions actions={fileActions} />
    </div>
  );
};

export default FileSettings;
