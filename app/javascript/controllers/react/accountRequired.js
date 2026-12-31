/**
 * What the anonymous /tryit editor can't do without an account, and what it
 * says about each. The web-editor shows these grayed out, where a signed-in
 * author would use them (its `lockedFeatures` prop and `lockedReason` fields).
 *
 * Only what needs the server belongs here: anything the browser can do by
 * itself, /tryit does.
 */
const requiresAccount = (feature) =>
  `${feature} requires an account. You can create one or log in from the Account menu.`;

/** @type {import("@pretextbook/web-editor").LockedFeatures} */
export const LOCKED_FEATURES = {
  save: requiresAccount("Saving your work"),
  imageUpload: requiresAccount("Uploading an image, or adding one by URL,"),
  fileUpload: requiresAccount("Adding other kinds of files, such as spreadsheets,"),
  sharedDocinfo: requiresAccount("Sharing macros between projects"),
  feedback: requiresAccount("Sending feedback from here"),
};

/** The top bar's "Manage project", which leads to a page only a saved project has. */
export const PROJECT_PAGE_LOCKED = requiresAccount("Managing and building a project");

/** Asymptote and Sage images, which are drawn on the full build server. */
export const SERVER_RENDER_LOCKED = requiresAccount("Previewing this kind of image");

/** Everything pandoc reads, on the lite build server. */
export const PANDOC_LOCKED = requiresAccount("Importing Word, EPUB and web pages, or converting with Pandoc,");
