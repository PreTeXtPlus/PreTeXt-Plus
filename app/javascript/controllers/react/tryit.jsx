import React, { useCallback, useMemo, useRef } from "react";
import ReactDOM from "react-dom/client";
import { configureSpellCheck, DashboardIcon, Editors } from "@pretextbook/web-editor";
import AccountArea from "./AccountArea";
import {
  LOCKED_FEATURES,
  PANDOC_LOCKED,
  PROJECT_PAGE_LOCKED,
  SERVER_RENDER_LOCKED,
} from "./accountRequired";
import { browserRuntimes } from "./generatorRuntimes";
import { buildImportEngines } from "./importEngines";
import {
  createAuthoredAsset,
  createExercise,
  createFile,
  createGeneratedAsset,
  createSnippet,
  keepAssetOutput,
} from "./localRecords";
import { railsAssetToEditor, railsDivisionToEditor } from "./railsProjectMapping";
import { buildHelpMenu } from "./helpEntries";
import { TOOLS_ENTRIES } from "./toolsEntries";

/** @typedef {import("./railsProjectMapping").RailsAsset} RailsAsset */
/** @typedef {import("./railsProjectMapping").RailsDivision} RailsDivision */

// The anonymous demo of the editor. The project lives in the web-editor's own
// store and nowhere else: what a signed-in author's editor (./editor.jsx) asks
// the server to create is made here in the page (./localRecords.js), and what
// only the server can do is shown grayed out (./accountRequired.js). A feature
// added to editor.jsx belongs here too, one way or the other.

/**
 * The engine URLs are those of EditorConfig in ./editor.jsx.
 * @typedef {Object} TryItConfig
 * @property {{title?: string, docinfo?: string, divisions?: RailsDivision[], assets?: RailsAsset[]}} project
 * @property {string} [csrfToken]
 * @property {string} [rootPath]
 * @property {string} [newUserPath]
 * @property {string} [newSessionPath]
 * @property {string} [previewWorkerUrl]
 * @property {string} [prefigureWorkerUrl]
 * @property {Object<string, string>} [prefigureAssetUrls]
 * @property {string} [tikzWorkerUrl]
 * @property {string} [tikzEngineUrl]
 */

// A new array in one of these props replaces the editor's pool, so each is one
// array for the life of the page.
const NO_RECORDS = [];

const noop = () => {};
const noopAsync = async () => {};

const IMPORT_ENGINES = buildImportEngines({ pandocLockedReason: PANDOC_LOCKED });

/**
 * @param {{ config: TryItConfig }} props
 * @returns {JSX.Element}
 */
function TryItApp({ config }) {
  const { project, csrfToken, rootPath, newUserPath, newSessionPath } = config;
  const { prefigureWorkerUrl, prefigureAssetUrls, tikzWorkerUrl, tikzEngineUrl } = config;

  const initial = useRef(null);
  if (!initial.current) {
    const divisions = (project.divisions ?? []).map((d) => ({
      ...railsDivisionToEditor(d),
      // Try-it divisions are never saved, so they have no record id of their own.
      id: String(d.id ?? d.ref),
    }));
    initial.current = {
      title: project.title ?? "",
      docinfo: project.docinfo ?? "",
      divisions,
      assets: (project.assets ?? []).map(railsAssetToEditor),
      rootDivisionId: (project.divisions ?? []).find((d) => d.is_root)?.ref ?? divisions[0]?.xmlId ?? "",
    };
    // The checker reads its words again each time it registers (on mount, and
    // on a format switch), so they are kept here for as long as the page is.
    const words = [];
    configureSpellCheck({ userWordStore: { load: () => words, add: (word) => void words.push(word) } });
  }

  const onPreviewRebuild = useCallback((source, title, postToIframe) => {
    postToIframe("/tryit/preview", { source, title, authenticity_token: csrfToken });
  }, [csrfToken]);

  const generatorRuntimes = useMemo(
    () => ({
      ...browserRuntimes({ prefigureWorkerUrl, prefigureAssetUrls, tikzWorkerUrl, tikzEngineUrl }),
      asymptote: { lockedReason: SERVER_RENDER_LOCKED },
      sageplot: { lockedReason: SERVER_RENDER_LOCKED },
    }),
    [prefigureWorkerUrl, prefigureAssetUrls, tikzWorkerUrl, tikzEngineUrl],
  );

  const logo = (
    <a href={rootPath} className="flex items-center">
      <img src="/icon.svg" className="h-14" alt="PreTeXt.Plus" />
    </a>
  );

  const state = initial.current;
  return (
    <Editors
      title={state.title}
      docinfo={state.docinfo}
      projectType="article"
      divisions={state.divisions}
      rootDivisionId={state.rootDivisionId}
      projectAssets={state.assets}
      projectSnippets={NO_RECORDS}
      projectExercises={NO_RECORDS}
      projectFiles={NO_RECORDS}
      lockedFeatures={LOCKED_FEATURES}
      onContentChange={noop}
      onCreateAuthored={createAuthoredAsset}
      onCreateGenerated={createGeneratedAsset}
      onAssetOutput={keepAssetOutput}
      onCreateSnippet={createSnippet}
      onCreateExercise={createExercise}
      onCreateFile={createFile}
      // With nothing to write to, these say only that a copy can be edited,
      // which is what has the editor offer Duplicate.
      onAssetUpdate={noopAsync}
      onSnippetUpdate={noopAsync}
      importEngines={IMPORT_ENGINES}
      generatorRuntimes={generatorRuntimes}
      onPreviewRebuild={onPreviewRebuild}
      previewWorkerUrl={config.previewWorkerUrl}
      saveAndCloseLabel="Manage Project"
      topBar={{
        logo,
        accountArea: (
          <AccountArea
            signedIn={false}
            newUserPath={newUserPath}
            newSessionPath={newSessionPath}
          />
        ),
        primaryAction: {
          label: "Manage project",
          icon: <DashboardIcon />,
          lockedReason: PROJECT_PAGE_LOCKED,
        },
        helpMenu: () => buildHelpMenu({ feedbackLockedReason: LOCKED_FEATURES.feedback }),
        toolsEntries: TOOLS_ENTRIES,
      }}
    />
  );
}

/** @type {import("react-dom/client").Root|null} */
let root = null;

/**
 * @param {Element} node - Mount point provided by the Stimulus controller.
 * @param {TryItConfig} config
 * @returns {void}
 */
function render(node, config) {
  root = ReactDOM.createRoot(node);
  root.render(<TryItApp config={config} />);
}

/** @returns {void} */
function destroy() {
  root?.unmount();
  root = null;
}

export { destroy, render };
