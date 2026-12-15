/**
 * Project files: what interactives load from the external directory. A file is
 * named by its `path` there, which is what an `<interactive>`'s `source` and
 * `css`, a slate's `source`, or the script itself says.
 *
 * **A folder per interactive.** An interactive's own files are at
 * `<ref>/<name>`: they are listed with it, move with it when it is renamed and
 * go when it is removed. Nothing but that convention ties a file to an
 * interactive, so one can name a file in another's folder, and a project
 * brought in from elsewhere keeps paths such as `code/austin/figures.js`.
 */
import type { EditorLanguage, ProjectFile } from "../types/editor";

/** The folder an interactive's own files are in, with its trailing slash. */
export const interactiveFolder = (ref: string): string => `${ref}/`;

/** The files in an interactive's folder, in path order. */
export const filesOfInteractive = (ref: string, files: readonly ProjectFile[] | undefined): ProjectFile[] =>
  (files ?? [])
    .filter((file) => file.path.startsWith(interactiveFolder(ref)))
    .sort((a, b) => a.path.localeCompare(b.path));

/**
 * The interactive a file belongs to — the ref its path's first segment names —
 * or undefined for a file in no folder.
 */
export const fileOwnerRef = (path: string): string | undefined =>
  path.includes("/") ? path.slice(0, path.indexOf("/")) : undefined;

/** `dots/main.js` → `main.js`. */
export const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** `dots/main.min.js` → `js`; none → `""`. */
export const fileExtension = (path: string): string => {
  const name = fileName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/** The extensions kept as text, edited here; anything else is an upload. */
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  "js", "mjs", "css", "json", "jc", "txt", "csv", "tsv", "md", "sage", "py",
]);

export const isTextFilePath = (path: string): boolean => TEXT_EXTENSIONS.has(fileExtension(path));

/** The code editor's language for a file, by its extension. */
export function fileLanguage(path: string): EditorLanguage {
  switch (fileExtension(path)) {
    case "js":
    case "mjs":
      return "javascript";
    case "css":
      return "css";
    case "json":
      return "json";
    case "py":
    case "sage":
      return "python";
    default:
      return "raw";
  }
}

/** Which attribute of its `<interactive>` loads a file, if either does. */
export function fileLoadAttr(path: string): "source" | "css" | undefined {
  const extension = fileExtension(path);
  if (extension === "js" || extension === "mjs") return "source";
  if (extension === "css") return "css";
  return undefined;
}

/** One segment of a path: letters, digits, `.`, `_`, `-`, not starting with a dot. */
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
export const MAX_FILE_PATH_LENGTH = 200;

/** Why `path` cannot be a file's path, or null when it can. The host has the same rule. */
export function filePathProblem(path: string): string | null {
  if (!path) return "A file needs a name.";
  if (path.length > MAX_FILE_PATH_LENGTH) return "That name is too long.";
  if (!path.split("/").every((segment) => SEGMENT.test(segment))) {
    return "Use letters, numbers, dots, - and _ in a file name, and no spaces.";
  }
  return null;
}

/**
 * Why `name` — what an author typed, before `sanitizeFileName` — cannot name a
 * file, or null when it can. A name is never a path: the folder is the
 * interactive's, and the editor puts it there, so a `/` is refused outright
 * rather than quietly turned into `-`.
 */
export function fileNameProblem(name: string): string | null {
  if (name.includes("/")) return "A file name can't contain /.";
  return filePathProblem(sanitizeFileName(name));
}

/** A name a file can have, from one it was uploaded or typed with: `My Script (2).js` → `My-Script-2.js`. */
export function sanitizeFileName(name: string): string {
  return name
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|-+$/g, "")
    .replace(/-\./g, ".");
}

/**
 * The path a file named `name` is stored at in `folder` (with its trailing
 * slash, or "" for none). The one place a typed or uploaded name becomes a
 * path, so a name is always sanitized first and never carries a `/` of its
 * own — whatever a form let through, the folder is the only one there is.
 * Empty when nothing of the name survives.
 */
export const filePathInFolder = (folder: string, name: string): string => {
  const cleaned = sanitizeFileName(name);
  return cleaned ? `${folder}${cleaned}` : "";
};

/** `path`, or with `-2`, `-3`, … before its extension until no file has it. */
export function uniqueFilePath(path: string, taken: ReadonlySet<string>): string {
  if (!taken.has(path)) return path;
  const name = fileName(path);
  const dot = name.lastIndexOf(".");
  const stem = path.slice(0, path.length - name.length) + (dot > 0 ? name.slice(0, dot) : name);
  const extension = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; ; n++) {
    const candidate = `${stem}-${n}${extension}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** A fresh `ref` for a file: opaque, valid as a ref, and not one in use. */
export function newFileRef(taken: ReadonlySet<string>): string {
  for (;;) {
    const ref = `file_${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;
    if (!taken.has(ref)) return ref;
  }
}

/** The entries of a `source` or `css` attribute, in order: paths and URLs. */
export const attrEntries = (value: string | undefined): string[] =>
  (value ?? "").split(/[\s,]+/).filter(Boolean);

const isUrl = (entry: string): boolean => /^https?:/i.test(entry);

/**
 * `attrs` with `path` loaded: appended to `source` for a script, to `css` for a
 * stylesheet, unless it is there already. Any other file is not loaded by an
 * attribute (a slate names it, or the script fetches it) and `attrs` come back
 * as they were.
 */
export function attrsLoadingFile(attrs: Record<string, string> | undefined, path: string): Record<string, string> {
  const current = attrs ?? {};
  const attr = fileLoadAttr(path);
  if (!attr) return current;
  const entries = attrEntries(current[attr]);
  if (entries.includes(path)) return current;
  return { ...current, [attr]: [...entries, path].join(" ") };
}

/** `attrs` with every mention of `path` in `source`, `css` and `preview` rewritten (or, with no `to`, removed). */
export function attrsWithFileMoved(
  attrs: Record<string, string> | undefined,
  from: string,
  to?: string,
): Record<string, string> {
  const next: Record<string, string> = { ...(attrs ?? {}) };
  for (const attr of ["source", "css", "preview"]) {
    if (next[attr] === undefined) continue;
    const entries = attrEntries(next[attr]);
    if (!entries.includes(from)) continue;
    const moved = entries.flatMap((entry) => (entry === from ? (to ? [to] : []) : [entry]));
    if (moved.length) next[attr] = moved.join(" ");
    else delete next[attr];
  }
  return next;
}

/** The files `attrs` name that the project does not have: local paths only, never a URL. */
export function missingAttrFiles(
  attrs: Record<string, string> | undefined,
  files: readonly ProjectFile[] | undefined,
): string[] {
  const paths = new Set((files ?? []).map((file) => file.path));
  return ["source", "css"]
    .flatMap((attr) => attrEntries(attrs?.[attr]))
    .filter((entry) => !isUrl(entry) && !paths.has(entry));
}
