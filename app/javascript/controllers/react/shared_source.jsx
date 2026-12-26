import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Editors } from "@pretextbook/web-editor";
import {
  railsDivisionToEditor,
  railsAssetToEditor,
  railsSnippetToEditor,
  railsExerciseToEditor,
  railsFileToEditor,
} from "./railsProjectMapping";
import { buildHelpMenu } from "./helpEntries";
import { TOOLS_ENTRIES } from "./toolsEntries";

/** @typedef {import("./railsProjectMapping").RailsDivision} RailsDivision */
/** @typedef {import("./railsProjectMapping").RailsAsset} RailsAsset */
/** @typedef {import("./railsProjectMapping").RailsSnippet} RailsSnippet */

/**
 * The full project JSON returned by the `source.json` endpoint -- same shape
 * as the editor-state endpoint (see ./editor.jsx), read-only here.
 * @typedef {Object} RailsProjectJson
 * @property {string} [title]
 * @property {string} [docinfo]
 * @property {string} [common_docinfo]
 * @property {boolean} [use_common_docinfo]
 * @property {string} [document_type]
 * @property {string} [language]
 * @property {RailsDivision[]} [divisions]
 * @property {RailsAsset[]} [assets]
 * @property {RailsSnippet[]} [snippets]
 * @property {import("./railsProjectMapping").RailsExercise[]} [exercises]
 * @property {import("./railsProjectMapping").RailsFile[]} [files]
 */

// This host never saves anything, so unlike ./editor.jsx there's no working
// copy / server snapshot split, no collaboration, and no autosave -- just a
// one-time transform of the loaded JSON into <Editors>'s prop shape.
/**
 * @param {RailsProjectJson} json
 */
function railsToReadOnlyState(json) {
  const root = (json.divisions ?? []).find((d) => d.is_root);
  const title = json.title ?? "";
  const projectType = ["book", "slideshow"].includes(json.document_type)
    ? json.document_type
    : "article";
  return {
    title,
    docinfo: json.docinfo ?? "",
    commonDocinfo: json.common_docinfo ?? "",
    useCommonDocinfo: json.use_common_docinfo ?? false,
    language: json.language,
    projectType,
    divisions: (json.divisions ?? []).map((d) => railsDivisionToEditor(d, projectType)),
    projectAssets: (json.assets ?? []).map(railsAssetToEditor),
    projectSnippets: (json.snippets ?? []).map(railsSnippetToEditor),
    projectExercises: (json.exercises ?? []).map(railsExerciseToEditor),
    projectFiles: (json.files ?? []).map(railsFileToEditor),
    rootDivisionId: root ? (root.ref ?? "") : undefined,
  };
}

/**
 * @typedef {Object} SharedSourceConfig
 * @property {string} projectId
 * @property {string} sourceUrl - The `source.json` endpoint URL.
 * @property {string} rootPath
 */

/**
 * @param {{ config: SharedSourceConfig }} props
 * @returns {JSX.Element}
 */
function SharedSourceApp({ config }) {
  const { projectId, sourceUrl, rootPath } = config;

  const query = useQuery({
    queryKey: ["shared-source", projectId],
    queryFn: async () => {
      const res = await fetch(sourceUrl, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`Failed to load: ${res.status}`);
      return railsToReadOnlyState(await res.json());
    },
  });

  if (query.isPending) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="mx-5 text-center">Loading…</div>
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="mx-5 text-center">We couldn't load this project. Please reload the page.</div>
      </div>
    );
  }

  const logo = (
    <a href={rootPath} className="flex items-center">
      <img src="/icon.svg" className="h-14" alt="PreTeXt.Plus" />
    </a>
  );

  const state = query.data;
  return (
    <Editors
      readOnly
      title={state.title}
      docinfo={state.docinfo}
      commonDocinfo={state.commonDocinfo}
      useCommonDocinfo={state.useCommonDocinfo}
      language={state.language}
      projectType={state.projectType}
      divisions={state.divisions}
      rootDivisionId={state.rootDivisionId}
      projectAssets={state.projectAssets}
      hideAssets
      projectSnippets={state.projectSnippets}
      hideSnippets
      projectExercises={state.projectExercises}
      hideExercises
      projectFiles={state.projectFiles}
      onContentChange={() => {}}
      topBar={{
        logo,
        helpMenu: () => buildHelpMenu(),
        toolsEntries: TOOLS_ENTRIES,
        titleOverride: `${state.title} (Shared source)`,
      }}
    />
  );
}

// --- Imperative mount/unmount interface used by the Stimulus controller ----

/** @type {import("react-dom/client").Root|null} */
let root = null;

/**
 * @param {Element} node - Mount point provided by the Stimulus controller.
 * @param {SharedSourceConfig} config
 * @returns {void}
 */
function render(node, config) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
  });
  root = ReactDOM.createRoot(node);
  root.render(
    <QueryClientProvider client={queryClient}>
      <SharedSourceApp config={config} />
    </QueryClientProvider>,
  );
}

/** @returns {void} */
function destroy() {
  root?.unmount();
  root = null;
}

export { destroy, render };
