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
  /** Stores the graph unless it is stored already. Returns the workflow's id. */
  save: () => Promise<string>;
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

/** The graph the backend has, or the untouched sample. */
let stored: CanvasGraph = sampleGraph;
let saving: Promise<string> | null = null;
/** Counts calls to `load`, so that a late answer cannot replace a newer one. */
let opening = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const isStored = ({ nodes, edges }: CanvasGraph): boolean =>
  nodes === stored.nodes && edges === stored.edges;
const isMissing = (error: unknown): boolean => error instanceof ApiError && error.status === 404;
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const useWorkflowStore = create<WorkflowState>((set, get) => {
  const show = (graph: CanvasGraph): void => {
    stored = graph;
    useCanvasStore.getState().load(graph);
  };

  const write = async (graph: CanvasGraph): Promise<string> => {
    const { id, name } = get();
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

  const store = async (graph: CanvasGraph): Promise<string> => {
    set({ saveState: "saving" });
    try {
      const id = await write(graph);
      stored = graph;
      localStorage.setItem(STORAGE_KEY, id);
      const current = isStored(useCanvasStore.getState());
      set({ id, saveState: current ? "saved" : "unsaved", error: null });
      return id;
    } catch (error) {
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
        show(found ? fromGraph(found.draft) : sampleGraph);
        if (found) {
          localStorage.setItem(STORAGE_KEY, found.id);
          set({ id: found.id, name: found.name, saveState: "saved" });
        }
        set({ status: "ready" });
      } catch (error) {
        if (call !== opening) return;
        if (!requested && isMissing(error)) {
          show(sampleGraph);
          set({ status: "ready" });
        } else set({ status: "failed", error: messageOf(error) });
      }
    },

    save: async () => {
      clearTimeout(timer);
      // One at a time, so that an older graph never overwrites a newer one.
      while (saving) await saving.catch(() => undefined);
      const { nodes, edges } = useCanvasStore.getState();
      const { id } = get();
      if (id && isStored({ nodes, edges })) return id;
      saving = store({ nodes, edges });
      return saving;
    },

    reset: () => {
      clearTimeout(timer);
      opening += 1;
      saving = null;
      set(EMPTY);
      show(sampleGraph);
    },
  };
});

useCanvasStore.subscribe((graph, previous) => {
  if (graph.nodes === previous.nodes && graph.edges === previous.edges) return;
  if (useWorkflowStore.getState().status !== "ready" || isStored(graph)) return;
  useWorkflowStore.setState({ saveState: "unsaved" });
  clearTimeout(timer);
  // A failure is shown by the save state, and the next edit tries again.
  timer = setTimeout(() => {
    useWorkflowStore
      .getState()
      .save()
      .catch(() => undefined);
  }, AUTOSAVE_MS);
});
