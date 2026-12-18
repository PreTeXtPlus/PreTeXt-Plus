import React, { useCallback, useMemo } from "react";
import ReactDOM from "react-dom/client";
import { ImportWizard, createGithubArchiveSource } from "@pretextbook/import/react";
import {
  projectForImportMode,
  serializeProjectToPlusPayload,
} from "@pretextbook/import";
import { buildImportEngines } from "./importEngines";
import { placeImportedImages, splitImportedDivisions } from "./railsProjectMapping";
import { buildImportShare } from "./importShare";
import "@pretextbook/import/react.css";

/** @typedef {import("@pretextbook/import").ImportedProjectSuccess} ImportedProjectSuccess */
/** @typedef {import("@pretextbook/import").ImportMode} ImportMode */

/**
 * @typedef {Object} ImportConfig
 * @property {string} createUrl - POST target that creates the project (projects#create_from_import).
 * @property {string} pandocUrl - POST target that proxies pandoc conversions (projects#pandoc).
 * @property {string} [githubArchiveUrl] - POST target that proxies GitHub archive downloads (projects#github_archive).
 * @property {string} [csrfToken]
 * @property {number} [assetLimit] - How many assets the account has room for; absent when unlimited.
 */

/**
 * What an author is told when an import had more pictures than the account has
 * room for assets.
 * @param {number} count
 * @returns {string}
 */
function skippedAssetsMessage(count) {
  const why = "because this account has reached its limit on assets.";
  return count === 1
    ? `1 image was not imported, ${why} It is still placed in the source: ` +
        "upload it as an asset once there is room, and it will appear where it belongs."
    : `${count} images were not imported, ${why} They are still placed in the source: ` +
        "upload them as assets once there is room, and they will appear where they belong.";
}

/**
 * @param {{ config: ImportConfig }} props
 * @returns {JSX.Element}
 */
function ImportApp({ config }) {
  const { createUrl, csrfToken, assetLimit, githubArchiveUrl } = config;

  // Shared with the editor's Tools → Import…, so both read the same formats —
  // see `importEngines.js`.
  //
  // No `importOptions`: passing any, even `{}`, hides the wizard's "Document
  // kind" dropdown, and that is the only way to import as a slideshow a source
  // that does not announce itself as one (Markdown without `division:
  // slideshow` frontmatter, chiefly). Left on "Auto detect" it detects, as
  // before. The choice reaches the engines as `options.documentKind`.
  //
  // It unhides the review step's "Split into files" control too, which is the
  // price: that control re-splits the converted result, so a reader can still
  // land on a depth shallower than `importEngines.js` would pick. The engines
  // set the default they arrive at, which is the one that matters.
  const engines = useMemo(() => buildImportEngines(config), [config]);

  // A "Share conversion" button beside a pandoc result or failure — the
  // engine's `experimentalNotice` decides which conversions qualify. Unlike the
  // editor's checkbox it comes after the fact, so the author decides having
  // seen what came out. There is no project yet, so no project link.
  const shareConversion = useMemo(
    () => ({
      label: "Share conversion",
      description:
        "Share this file and its conversion privately with pretext.plus " +
        "developers to improve the service.",
      onShare: buildImportShare({ context: "New project import", csrfToken }),
    }),
    [csrfToken],
  );

  // A "From GitHub" tab beside the upload drop zone. The wizard reads the
  // author's link (a repository, a branch, or a folder of one), downloads its
  // ZIP, and strips GitHub's wrapper folder; the result then goes through the
  // same ZIP route as an upload. Our part is only the download itself:
  // codeload.github.com cannot be read cross-origin, so it goes through
  // `projects#github_archive`. Offered only when that proxy is wired, as with
  // pandoc in `importEngines.js`.
  const sources = useMemo(
    () =>
      githubArchiveUrl
        ? [
            createGithubArchiveSource({
              proxyUrl: githubArchiveUrl,
              headers: { "X-CSRF-Token": csrfToken },
              credentials: "same-origin",
            }),
          ]
        : [],
    [githubArchiveUrl, csrfToken],
  );

  // `defaultImportMode` opens the review step on "Keep as LaTeX" (or Markdown)
  // rather than the wizard's own "Convert to PreTeXt" default: plus edits those
  // sources natively, so the less destructive choice is to keep what was
  // uploaded and let the reader opt into the conversion, not the other way
  // round. The chooser is still shown — this sets which radio starts selected.
  //
  // A PreTeXt upload has no native alternative, and the wizard resolves that
  // itself: it hides the chooser and hands `onConfirm` "converted" regardless of
  // this preference.
  //
  // projectForImportMode picks the division pool matching the user's choice at
  // the review step: the native LaTeX/Markdown pool when they keep the source
  // format, the converted PreTeXt pool otherwise (and for PreTeXt input, which
  // has no native projection).
  //
  // serializeProjectToPlusPayload then emits the Rails shape -- snake_case keys
  // matching ProjectsController's permitted `divisions_attributes` /
  // `assets_attributes`, with asset bytes base64-encoded -- except that it
  // writes each division's element into its source, which Rails keeps in
  // columns instead; splitImportedDivisions takes them apart.
  //
  // placeImportedImages then turns the pictures the source still names by file
  // (or draws inline) into placed assets, leaving out the files the account has
  // no room for.
  const onConfirm = useCallback(
    /**
     * @param {ImportedProjectSuccess} result
     * @param {ImportMode} mode
     */
    async (result, mode) => {
      try {
        const { payload, skippedAssets } = placeImportedImages(
          splitImportedDivisions(
            serializeProjectToPlusPayload(projectForImportMode(result, mode)),
          ),
          { assetLimit },
        );
        const res = await fetch(createUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-CSRF-Token": csrfToken,
          },
          body: JSON.stringify({ project: payload }),
        });
        if (!res.ok) {
          let message = `Import failed: ${res.status}`;
          try {
            const err = await res.json();
            message = err.errors?.join(", ") || err.error || message;
          } catch {
            /* non-JSON error body */
          }
          throw new Error(message);
        }
        const { project_url, skipped_assets } = await res.json();
        // Said here rather than left for the editor to discover: the project
        // opens with these pictures placed but missing.
        const skipped = skippedAssets + (skipped_assets ?? 0);
        if (skipped > 0) alert(skippedAssetsMessage(skipped));
        window.location.href = project_url;
      } catch (error) {
        console.error("Error importing project:", error);
        alert(
          "We couldn't create a project from this file. Please try again, " +
            "or email support@pretext.plus with the file.",
        );
      }
    },
    [createUrl, csrfToken, assetLimit],
  );

  return (
    <ImportWizard
      onConfirm={onConfirm}
      defaultImportMode="native"
      engines={engines}
      sources={sources}
      shareConversion={shareConversion}
    />
  );
}

// --- Imperative mount/unmount interface used by the Stimulus controller ----

/** @type {import("react-dom/client").Root|null} */
let root = null;

/**
 * @param {Element} node
 * @param {ImportConfig} config
 * @returns {void}
 */
function render(node, config) {
  root = ReactDOM.createRoot(node);
  root.render(<ImportApp config={config} />);
}

/** @returns {void} */
function destroy() {
  root?.unmount();
  root = null;
}

export { destroy, render };
