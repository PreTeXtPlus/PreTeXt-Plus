import { createContext, useContext } from "react";

/**
 * Something the editor offers that a host may be unable to provide — a demo
 * with no account behind it, say — and wants shown as such rather than hidden:
 *
 * - `save`: keeping the project. The save state beside the title, and the File
 *   menu's Save & Close row.
 * - `imageUpload`: storing an image file, chosen or fetched from a URL.
 * - `fileUpload`: storing a project file that is not text. Text files need no
 *   storage, so adding those still works.
 * - `sharedDocinfo`: the macros and preamble an author shares between projects.
 * - `feedback`: sending feedback through `onFeedbackSubmit`.
 */
export type LockedFeature = "save" | "imageUpload" | "fileUpload" | "sharedDocinfo" | "feedback";

/** The reason each locked feature is unavailable, as a sentence shown to the author. */
export type LockedFeatures = Partial<Record<LockedFeature, string>>;

/** `Editors` provides its `lockedFeatures` prop; with no provider nothing is locked. */
export const LockedFeaturesContext = createContext<LockedFeatures>({});

/** Why `feature` is locked, or undefined when it isn't. */
export const useLockedReason = (feature: LockedFeature): string | undefined =>
  useContext(LockedFeaturesContext)[feature];
