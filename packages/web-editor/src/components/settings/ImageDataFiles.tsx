import type { ChangeEvent } from "react";
import clsx from "clsx";
import type { Asset, ProjectFile } from "../../types/editor";
import { dataFileTitle } from "../../dataFiles";
import { diagramFileName, filesUsedBy, isDataFile } from "../../diagramFiles";
import { useEditorStore } from "../../store/hooks";
import { FIELD_CONTROL_CLASSES, SettingsNote } from "./settingsUi";

/** What can be done about the data an image reads, supplied by `Editors`. Absent for a reader. */
export interface ImageDataActions {
  /**
   * Write what reads the file into the image's source. False when the source
   * has nowhere to put it.
   */
  read: (asset: Asset, file: ProjectFile) => boolean;
  /** Open the new-data-file form for the image: for any file, or for one its source names that doesn't exist. */
  create?: (asset: Asset, missing?: string) => void;
}

const NEW_FILE = "\u0000new";

/**
 * The data files a generated image reads, in its settings: open one, add one
 * the source names and the project lacks, or have the source read another.
 */
const ImageDataFiles = ({ asset, actions }: { asset: Asset; actions?: ImageDataActions }) => {
  const projectFiles = useEditorStore((s) => s.projectFiles);
  const openFile = useEditorStore((s) => s.openFile);
  const names = filesUsedBy(asset);
  const dataFiles = (projectFiles ?? []).filter(isDataFile);
  const rows = names.map((name) => ({ name, file: dataFiles.find((f) => diagramFileName(f) === name) }));
  // An upload is not offered: a diagram reads text.
  const readable = dataFiles.filter((f) => !f.binary && !names.includes(diagramFileName(f)));
  const canAdd = !!actions && (readable.length > 0 || !!actions.create);

  const handleAdd = (e: ChangeEvent<HTMLSelectElement>) => {
    const { value } = e.target;
    if (!actions || !value) return;
    if (value === NEW_FILE) {
      actions.create?.(asset);
      return;
    }
    const file = readable.find((f) => f.ref === value);
    if (file && !actions.read(asset, file)) {
      window.alert("There is no <diagram> in this image's source to read the data in.");
    }
  };

  return (
    <div className="flex flex-col gap-1.5" data-testid="image-data-files">
      {rows.length === 0 ? (
        <SettingsNote>This image doesn't read a data file. Add one to plot what is in it.</SettingsNote>
      ) : (
        <ul className="list-none m-0 p-0 flex flex-col gap-0.5">
          {rows.map(({ name, file }) => (
            <li
              key={name}
              data-testid={`image-data-file-${name}`}
              className="flex items-center gap-2 text-[0.78rem] text-slate-700"
            >
              {file ? (
                <button
                  type="button"
                  className="bg-transparent border-none p-0 font-mono text-[0.78rem] text-blue-700 cursor-pointer hover:underline overflow-hidden text-ellipsis whitespace-nowrap"
                  onClick={() => openFile(file.ref)}
                  title={`Open ${dataFileTitle(file)}`}
                >
                  {name}
                </button>
              ) : (
                <>
                  <span className="font-mono text-amber-700">{name}</span>
                  <span className="text-[0.7rem] text-amber-800">not in the project</span>
                  {actions?.create && (
                    <button
                      type="button"
                      className="bg-transparent border-none p-0 font-[inherit] text-[0.72rem] text-blue-700 cursor-pointer hover:underline"
                      onClick={() => actions.create?.(asset, name)}
                    >
                      Add it…
                    </button>
                  )}
                </>
              )}
              {file?.binary && <span className="text-[0.7rem] text-slate-400">uploaded</span>}
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <select
          aria-label="Add data"
          className={clsx(FIELD_CONTROL_CLASSES, "max-w-[260px]")}
          value=""
          onChange={handleAdd}
        >
          <option value="">Add data…</option>
          {readable.map((file) => (
            <option key={file.ref} value={file.ref}>
              {diagramFileName(file)}
            </option>
          ))}
          {actions?.create && <option value={NEW_FILE}>New data file…</option>}
        </select>
      )}
    </div>
  );
};

export default ImageDataFiles;
