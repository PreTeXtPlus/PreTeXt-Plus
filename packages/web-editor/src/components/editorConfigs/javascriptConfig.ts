import type { FormatEditorConfig } from "./types";

/**
 * The languages of the files an interactive loads. Monaco ships each with its
 * own highlighting, bracket matching and language service, so there is nothing
 * to register and nothing of ours is added.
 */
export const javascriptConfig: FormatEditorConfig = {
  language: "javascript",
};

export const cssConfig: FormatEditorConfig = {
  language: "css",
};

export const jsonConfig: FormatEditorConfig = {
  language: "json",
};
