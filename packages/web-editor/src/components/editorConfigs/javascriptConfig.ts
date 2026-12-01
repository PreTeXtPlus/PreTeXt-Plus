import type { FormatEditorConfig } from "./types";

/**
 * JavaScript, for an interactive's script. Monaco ships this language with its
 * own highlighting, bracket matching and language service, so there is nothing
 * to register and nothing of ours is added.
 */
export const javascriptConfig: FormatEditorConfig = {
  language: "javascript",
};
