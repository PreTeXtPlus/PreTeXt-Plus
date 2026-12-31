import { useState } from "react";
import type { Asset } from "../types/editor";
import { generatorFor, runtimeFor, type GeneratorRuntimeConfigs } from "../generators";
import GeneratedAssetPreview, { type GeneratedAssetPreviewProps } from "./GeneratedAssetPreview";
import { FIELD_CONTROL_CLASSES } from "./settings/settingsUi";

export interface DataFilePreviewProps
  extends Pick<GeneratedAssetPreviewProps, "docinfo" | "files" | "onOutput" | "downloadUrlFor" | "readOnly"> {
  /** The images whose source reads the file. */
  assets: readonly Asset[];
  runtimes?: GeneratorRuntimeConfigs;
}

/**
 * The preview panel while a data file is open. A file has no look of its own,
 * but a diagram that plots it does: that is drawn as the data is edited, and
 * stored, which is what keeps the picture in the document's preview up to date.
 * One at a time, since they share an engine; the author says which when several
 * read the file.
 */
const DataFilePreview = ({ assets, runtimes, ...pane }: DataFilePreviewProps) => {
  const [chosenRef, setChosenRef] = useState<string | null>(null);
  const asset = assets.find((a) => a.ref === chosenRef) ?? assets[0];
  const generator = generatorFor(asset?.sourceFormat);

  if (!asset || !generator) {
    return (
      <p className="m-0 p-4 text-sm text-slate-500" data-testid="data-file-preview">
        A data file has no preview of its own. Open the text that uses it to see it there.
      </p>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col" data-testid="data-file-preview">
      <div className="flex flex-none items-center gap-2 border-b border-slate-200 bg-white px-3 py-1.5 text-[0.8rem] text-slate-600">
        <label htmlFor="data-file-preview-image" className="flex-none">
          Read by
        </label>
        {assets.length > 1 ? (
          <select
            id="data-file-preview-image"
            className={FIELD_CONTROL_CLASSES}
            value={asset.ref}
            onChange={(e) => setChosenRef(e.target.value)}
          >
            {assets.map((a) => (
              <option key={a.ref} value={a.ref}>
                {a.title || a.ref}
              </option>
            ))}
          </select>
        ) : (
          <span id="data-file-preview-image">{asset.title || asset.ref}</span>
        )}
      </div>
      <GeneratedAssetPreview
        key={asset.ref}
        asset={asset}
        runtime={runtimeFor(generator.id, runtimes)}
        lockedReason={runtimes?.[generator.id]?.lockedReason}
        {...pane}
      />
    </div>
  );
};

export default DataFilePreview;
