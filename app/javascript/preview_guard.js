// The live preview's guard, as a script file of its own.
//
// The editor renders its preview in the browser and writes this guard into the
// page as it does (packages/web-editor/src/components/previewGuard.ts, which
// says what it guards against). A browser without WebAssembly JSPI gets a page
// built by the server instead, which the editor never holds: it loads straight
// into the preview frame, on this app's origin. ProjectsController#preview
// puts a <script> for this file first in that page's <head>, so both kinds of
// preview run the one guard.
//
// Bundled as its own entry because `npm run build` globs `app/javascript/*.*`.
// The guard is kept as the text of a script, since writing it into a page is
// its main use; here that text is run where it is loaded.
import { PREVIEW_GUARD_SOURCE } from "@pretextbook/web-editor/preview-guard";

(0, eval)(PREVIEW_GUARD_SOURCE);
