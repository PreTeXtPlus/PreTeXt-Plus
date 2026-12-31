/**
 * The records a project gains while it exists only in this tab: what the
 * anonymous /tryit editor (./tryit.jsx) hands the web-editor in place of the
 * requests ./editor.jsx makes.
 *
 * The web-editor owns the live pools and every later edit to them, so making a
 * record is all a host without a server has to do. Nothing here is stored: a
 * reload starts over.
 */
import { generators, newRecordId } from "@pretextbook/web-editor";

/** @typedef {import("@pretextbook/web-editor").Asset} Asset */
/** @typedef {import("@pretextbook/web-editor").Snippet} Snippet */
/** @typedef {import("@pretextbook/web-editor").Exercise} Exercise */
/** @typedef {import("@pretextbook/web-editor").ProjectFile} ProjectFile */
/** @typedef {import("@pretextbook/web-editor").GeneratorId} GeneratorId */
/** @typedef {import("@pretextbook/web-editor").GeneratedAssetOutput} GeneratedAssetOutput */

// How long a picture outlives the render that replaced it, so that nothing
// still loading it finds it gone.
const REVOKE_AFTER_MS = 10_000;

/**
 * An image written as PreTeXt.
 * @param {string} title
 * @param {string} [ref]
 * @returns {Promise<Asset>}
 */
export async function createAuthoredAsset(title, ref) {
  return { id: newRecordId(), ref, title, source: "", sourceFormat: "pretext", isFile: false };
}

/**
 * An image drawn from source (PreFigure, TikZ, ...), opening with the
 * generator's starter source.
 * @param {GeneratorId} format
 * @param {string} title
 * @param {string} [ref]
 * @returns {Promise<Asset>}
 */
export async function createGeneratedAsset(format, title, ref) {
  return {
    id: newRecordId(),
    ref,
    title,
    source: generators[format]?.starterSource ?? "",
    sourceFormat: format,
    isFile: false,
  };
}

/**
 * Keep the picture the browser drew of a generated image, so the document's
 * preview and the image list can show it. It goes in a blob: URL, where a
 * signed-in project's goes to storage.
 * @param {Asset} asset
 * @param {GeneratedAssetOutput} output
 * @returns {Promise<Asset>}
 */
export async function keepAssetOutput(asset, { svg, previewInputDigest }) {
  const replaced = asset.url;
  if (replaced?.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(replaced), REVOKE_AFTER_MS);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  return {
    ...asset,
    url,
    thumbnailUrl: url,
    extension: "svg",
    contentType: "image/svg+xml",
    previewInputDigest,
  };
}

/**
 * @param {string} ref
 * @param {Snippet["sourceFormat"]} [sourceFormat]
 * @param {string} [title]
 * @returns {Promise<Snippet>}
 */
export async function createSnippet(ref, sourceFormat = "pretext", title = "") {
  return { id: newRecordId(), ref, title, source: "", sourceFormat };
}

/**
 * @param {Exercise} exercise
 * @returns {Promise<Exercise>}
 */
export async function createExercise(exercise) {
  return { ...exercise, id: newRecordId() };
}

/**
 * A text file, an interactive's or a data file. A file that isn't text needs
 * storage to be served from, so there is no upload to go with this.
 * @param {ProjectFile} file
 * @returns {Promise<ProjectFile>}
 */
export async function createFile(file) {
  return { ...file, id: file.id ?? newRecordId() };
}
