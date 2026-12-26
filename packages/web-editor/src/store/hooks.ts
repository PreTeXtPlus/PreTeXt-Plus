import { createContext, useContext, useMemo } from "react";
import { useStore } from "zustand";
import type { EditorStoreInstance, EditorStoreState } from "./editorStore";
import { DATA_FOLDER_REF, projectRefs } from "../idRules";

export const EditorStoreContext = createContext<EditorStoreInstance | null>(null);

/**
 * The nearest EditorStoreProvider's store itself, for the rare read that must
 * see writes made earlier in the *same* event — a render-scoped value is a
 * snapshot, and code that flushes a pending edit before acting on the pool has
 * to read what that flush just wrote.
 */
export function useEditorStoreApi(): EditorStoreInstance {
  const store = useContext(EditorStoreContext);
  if (!store) {
    throw new Error(
      "useEditorStoreApi must be used within an EditorStoreProvider",
    );
  }
  return store;
}

/** Hook to read from the nearest EditorStoreProvider. */
export function useEditorStore<T>(selector: (state: EditorStoreState) => T): T {
  const store = useContext(EditorStoreContext);
  if (!store) {
    throw new Error("useEditorStore must be used within an EditorStoreProvider");
  }
  return useStore(store, selector);
}

/**
 * Every ref in the project. Refs are one namespace across divisions, assets,
 * snippets and exercises, so this is what a new record's ref must avoid.
 */
export function useTakenRefs(): ReadonlySet<string> {
  const divisions = useEditorStore((s) => s.divisions);
  const assets = useEditorStore((s) => s.projectAssets);
  const snippets = useEditorStore((s) => s.projectSnippets);
  const exercises = useEditorStore((s) => s.projectExercises);
  const files = useEditorStore((s) => s.projectFiles);
  return useMemo(
    () =>
      projectRefs({
        divisions,
        projectAssets: assets,
        projectSnippets: snippets,
        projectExercises: exercises,
        projectFiles: files,
      }),
    [divisions, assets, snippets, exercises, files],
  );
}

/** {@link useTakenRefs}, for a new or renamed interactive, which has one ref fewer to choose from. */
export function useTakenInteractiveRefs(): ReadonlySet<string> {
  const taken = useTakenRefs();
  return useMemo(() => new Set([...taken, DATA_FOLDER_REF]), [taken]);
}
