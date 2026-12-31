/**
 * The engines that draw generated images in the browser, shared by `editor.jsx`
 * and `tryit.jsx`: each only when the page was given its worker and engine
 * files (see `EditorConfig` in ./editor.jsx).
 *
 * @param {Object} config
 * @param {string} [config.prefigureWorkerUrl]
 * @param {Object<string, string>} [config.prefigureAssetUrls]
 * @param {string} [config.tikzWorkerUrl]
 * @param {string} [config.tikzEngineUrl]
 * @returns {import("@pretextbook/web-editor").GeneratorRuntimeConfigs}
 */
export function browserRuntimes({ prefigureWorkerUrl, prefigureAssetUrls, tikzWorkerUrl, tikzEngineUrl }) {
  return {
    ...(prefigureWorkerUrl && prefigureAssetUrls && Object.keys(prefigureAssetUrls).length
      ? { prefigure: { workerUrl: prefigureWorkerUrl, assetUrls: prefigureAssetUrls } }
      : {}),
    ...(tikzWorkerUrl && tikzEngineUrl
      ? { tikz: { workerUrl: tikzWorkerUrl, baseUrl: tikzEngineUrl } }
      : {}),
  };
}
