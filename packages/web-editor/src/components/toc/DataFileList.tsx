import clsx from "clsx";
import { buildDataFileView, dataFileTitle, type DataFileRow } from "../../dataFiles";
import { fileName } from "../../interactives";
import { useEditorStore } from "../../store/hooks";
import { DataFileIcon } from "../icons";

export interface DataFileListProps {
  /** Offer to add one, which opens the new-data-file form in the editor pane. */
  canCreate?: boolean;
}

/**
 * The "Data files" group of the explorer's Snippets view: every data file, and
 * every one the document names that doesn't exist. Selecting a file opens it, a text file
 * in the code editor; a missing one opens the form that creates it.
 */
const DataFileList = ({ canCreate }: DataFileListProps) => {
  const divisions = useEditorStore((s) => s.divisions);
  const snippets = useEditorStore((s) => s.projectSnippets);
  const exercises = useEditorStore((s) => s.projectExercises);
  const assets = useEditorStore((s) => s.projectAssets);
  const files = useEditorStore((s) => s.projectFiles);
  const openItem = useEditorStore((s) => s.openItem);
  const openFile = useEditorStore((s) => s.openFile);
  const startCreate = useEditorStore((s) => s.startCreate);

  const rows = buildDataFileView({ divisions, snippets, exercises, assets }, files);
  if (rows.length === 0 && !canCreate) return null;

  const openRow = (row: DataFileRow) => {
    if (row.file) openFile(row.ref);
    else if (canCreate) startCreate({ kind: "file", resolveRef: row.ref });
  };

  return (
    <section data-testid="data-file-list" aria-label="Data files" className="border-t border-[#dde0e6] mt-1">
      <div className="flex items-center gap-1.5 py-2 px-2.5 pb-1.5">
        <span className="text-xs font-bold uppercase tracking-[0.06em] text-[#555]">Data files</span>
        {rows.length > 0 && (
          <span className="text-[0.68rem] font-semibold text-white bg-slate-400 rounded-full px-[5px] py-0 leading-[1.4] shrink-0">
            {rows.length}
          </span>
        )}
        {canCreate && (
          <button
            type="button"
            data-testid="toc-new-data-file-btn"
            className="ml-auto flex items-center justify-center w-6 h-6 p-0 border-none rounded-[3px] bg-transparent text-slate-600 cursor-pointer hover:bg-slate-200 hover:text-slate-800"
            onClick={() => startCreate({ kind: "file" })}
            aria-label="New data file"
            title="New data file"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="m-0 pb-2 px-3 text-slate-400 text-[0.78rem]">
          A file for readers to download, or for a program or a diagram to read.
        </p>
      ) : (
        <ul className="list-none m-0 pt-0 px-0 pb-1">
          {rows.map((row) => {
            const { file } = row;
            const isOpen = openItem.kind === "file" && openItem.ref === row.ref;
            return (
              <li
                key={row.ref}
                data-testid={`data-file-row-${row.ref}`}
                className={clsx(
                  "flex items-center gap-1.5 py-[3px] pr-1.5 pl-4 min-h-7 border-l-[3px]",
                  isOpen ? "bg-[#e0e8ff] border-l-blue-600" : "border-transparent hover:bg-[#e8eaf0]",
                )}
              >
                <span
                  className={clsx(
                    "inline-flex shrink-0 items-center justify-center w-[30px] h-[30px] cursor-pointer text-[0.85rem] rounded bg-[#eef2f7] text-slate-400 [&>svg]:w-5 [&>svg]:h-5",
                    !file && "bg-amber-100 text-amber-700",
                  )}
                  onClick={() => openRow(row)}
                  aria-hidden="true"
                >
                  {file ? <DataFileIcon /> : "⚠"}
                </span>
                <button
                  type="button"
                  className="flex-1 min-w-0 flex flex-col items-start gap-px overflow-hidden border-none bg-transparent p-0 font-[inherit] text-left cursor-pointer"
                  onClick={() => openRow(row)}
                  aria-current={isOpen ? "true" : undefined}
                  title={
                    file
                      ? `Open ${fileName(file.path)}`
                      : `Missing — the document uses this data file, but it doesn't exist yet.${canCreate ? " Click to add it." : ""}`
                  }
                >
                  <span
                    className={clsx(
                      "max-w-full text-[0.78rem] overflow-hidden text-ellipsis whitespace-nowrap",
                      file ? "text-slate-700" : "font-mono text-amber-700",
                      isOpen && "font-semibold",
                    )}
                  >
                    {file ? dataFileTitle(file) : `${row.ref} — missing data file`}
                  </span>
                  {file && (
                    <span className="max-w-full font-mono text-[0.68rem] text-slate-400 overflow-hidden text-ellipsis whitespace-nowrap">
                      {row.status === "unused" ? `${fileName(file.path)} — not used yet` : fileName(file.path)}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default DataFileList;
