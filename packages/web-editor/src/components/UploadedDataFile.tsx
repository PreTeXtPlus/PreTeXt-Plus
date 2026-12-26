import type { ProjectFile } from "../types/editor";
import { fileName } from "../interactives";
import { downloadProjectFile } from "./downloadFile";
import { SettingsButton } from "./settings/settingsUi";

/** What the editor pane shows for a data file kept as an upload, which has no text to edit. */
const UploadedDataFile = ({ file }: { file: ProjectFile }) => (
  <div className="flex-1 min-h-0 overflow-y-auto bg-white" data-testid="uploaded-data-file">
    <div className="flex flex-col items-start gap-3 max-w-[640px] py-4 px-4 text-sm text-slate-600">
      <p className="m-0">
        <code>{fileName(file.path)}</code> is kept as it was uploaded, so it can't be edited here. To change it,
        download it, edit it on your computer, then delete this one and add the new one with the same ID.
      </p>
      <SettingsButton onClick={() => downloadProjectFile(file)}>Download</SettingsButton>
    </div>
  </div>
);

export default UploadedDataFile;
