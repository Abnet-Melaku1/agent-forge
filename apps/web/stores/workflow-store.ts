import { create } from "zustand";

import { ApiError, createWorkflow, getWorkflow, updateWorkflow } from "@/lib/api";
import { type CanvasGraph, fromGraph, sampleGraph, toGraph, WORKFLOW_NAME } from "@/lib/workflow";
import { useCanvasStore } from "@/stores/canvas-store";
import { useRunStore } from "@/stores/run-store";

/** The workflow as the backend stores it. The canvas store holds the graph being edited. */
interface WorkflowState {
  /** Null until the workflow is saved for the first time. */
  id: string | null;
  name: string;
  status: "idle" | "loading" | "ready" | "failed";
  /** Null while the untouched sample is shown, which is not stored. */
  saveState: "unsaved" | "saving" | "saved" | "failed" | null;
  /** Why loading or saving failed. */
  error: string | null;
  /** Opens a workflow. Without an id, the one last edited in this browser, or the sample. */
  load: (id?: string | null) => Promise<void>;
  /** Does nothing if the name is blank. */
  rename: (name: string) => void;
  /** Stores the workflow unless it is stored already. Returns the workflow's id. */
  save: () => Promise<string>;
  /** Closes a deleted workflow, so that it is neither shown nor saved again. */
  close: (id: string) => Promise<void>;
  reset: () => void;
}

export const AUTOSAVE_MS = 800;
const STORAGE_KEY = "agentforge.workflow";
const EMPTY = {
  id: null,
  name: WORKFLOW_NAME,
  status: "idle",
  saveState: null,
  error: null,
} as const;

/** What the backend has, or the untouched sample. Null if a failed save left that unclear. */
let stored: (CanvasGraph & { name: string }) | null = { ...sampleGraph, name: WORKFLOW_NAME };
let saving: Promise<string> | null = null;
/** Counts calls to `load`, so that a late answer cannot replace a newer one. */
let opening = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const isStored = (): boolean => {
  const { nodes, edges } = useCanvasStore.getState();
  const { name } = useWorkflowStore.getState();
  return nodes === stored?.nodes && edges === stored.edges && name === stored.name;
};
const isMissing = (error: unknown): boolean => error instanceof ApiError && error.status === 404;
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const useWorkflowStore = create<WorkflowState>((set, get) => {
  const show = (graph: CanvasGraph, name: string): void => {
    stored = { ...graph, name };
    set({ name });
    useCanvasStore.getState().load(graph);
  };

  const write = async (graph: CanvasGraph, name: string): Promise<string> => {
    const { id } = get();
    const workflow = { name, draft: toGraph(graph) };
    if (id) {
      try {
        await updateWorkflow(id, workflow);
        return id;
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
    return createWorkflow(workflow);
  };

  const store = async (): Promise<string> => {
    const { nodes, edges } = useCanvasStore.getState();
    const { name } = get();
    set({ saveState: "saving" });
    try {
      const id = await write({ nodes, edges }, name);
      stored = { nodes, edges, name };
      localStorage.setItem(STORAGE_KEY, id);
      set({ id, saveState: isStored() ? "saved" : "unsaved", error: null });
      return id;
    } catch (error) {
      // The backend may have stored the change even though its answer was lost.
      if (get().id) stored = null;
      set({ saveState: "failed", error: messageOf(error) });
      throw error;
    } finally {
      saving = null;
    }
  };

  return {
    ...EMPTY,

    load: async (requested) => {
      const { id: open, status, saveState } = get();
      const isOpen = status === "ready" || saveState !== null;
      opening += 1;
      if (isOpen && (!requested || requested === open)) {
        set({ status: "ready" });
        return;
      }
      const call = opening;
      const id = requested ?? localStorage.getItem(STORAGE_KEY);
      set({ status: "loading", error: null });
      try {
        if (saveState && saveState !== "saved") await get().save();
        const found = id ? await getWorkflow(id) : null;
        if (call !== opening) return;
        useRunStore.getState().reset();
        if (found) {
          show(fromGraph(found.draft), found.name);
          localStorage.setItem(STORAGE_KEY, found.id);
          set({ id: found.id, saveState: "saved" });
        } else show(sampleGraph, WORKFLOW_NAME);
        set({ status: "ready" });
      } catch (error) {
        if (call !== opening) return;
        if (!requested && isMissing(error)) {
          show(sampleGraph, WORKFLOW_NAME);
          set({ status: "ready" });
        } else set({ status: "failed", error: messageOf(error) });
      }
    },

    rename: (text) => {
      const name = text.trim();
      if (get().status !== "ready" || !name || name === get().name) return;
      set({ name });
      scheduleSave();
    },

    save: async () => {
      clearTimeout(timer);
      // One at a time, so that an older graph never overwrites a newer one.
      while (saving) await saving.catch(() => undefined);
      const { id } = get();
      if (id && isStored()) {
        set({ saveState: "saved", error: null });
        return id;
      }
      saving = store();
      return saving;
    },

    close: async (id) => {
      if (get().id === id) {
        clearTimeout(timer);
        await saving?.catch(() => undefined);
        useRunStore.getState().reset();
        get().reset();
      }
      if (localStorage.getItem(STORAGE_KEY) === id) localStorage.removeItem(STORAGE_KEY);
    },

    reset: () => {
      clearTimeout(timer);
      opening += 1;
      saving = null;
      set(EMPTY);
      show(sampleGraph, WORKFLOW_NAME);
    },
  };
});

/** Saves once edits pause. */
function scheduleSave(): void {
  useWorkflowStore.setState({ saveState: "unsaved" });
  clearTimeout(timer);
  // A failure is shown by the save state, and the next edit tries again.
  timer = setTimeout(() => {
    useWorkflowStore
      .getState()
      .save()
      .catch(() => undefined);
  }, AUTOSAVE_MS);
}

useCanvasStore.subscribe((graph, previous) => {
  if (graph.nodes === previous.nodes && graph.edges === previous.edges) return;
  const { id, status } = useWorkflowStore.getState();
  if (status !== "ready") return;
  // A save under way is about to replace what is stored.
  if (saving || !isStored()) {
    scheduleSave();
    return;
  }
  // Undo led back to what is stored.
  clearTimeout(timer);
  useWorkflowStore.setState({ saveState: id ? "saved" : null, error: null });
});
