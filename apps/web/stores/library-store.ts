import type { WorkflowSummary } from "@agentforge/schemas";
import { create } from "zustand";

import { createWorkflow, deleteWorkflow, listWorkflows } from "@/lib/api";
import { useWorkflowStore } from "@/stores/workflow-store";

/** Workflows stored by the backend. */
interface LibraryState {
  /** Null until they have been loaded once. */
  workflows: WorkflowSummary[] | null;
  /** When they were loaded. */
  loadedAt: number;
  /** Why the latest request failed. Workflows loaded before stay available. */
  error: string | null;
  load: () => Promise<void>;
  /** Stores an empty workflow. Returns its id, or null if that failed. */
  create: () => Promise<string | null>;
  /** Deletes a workflow with its history. */
  remove: (id: string) => Promise<void>;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const useLibraryStore = create<LibraryState>((set, get) => ({
  workflows: null,
  loadedAt: 0,
  error: null,
  load: async () => {
    try {
      set({ workflows: await listWorkflows(), loadedAt: Date.now(), error: null });
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },
  create: async () => {
    const number = (get().workflows?.length ?? 0) + 1;
    try {
      const draft = { nodes: [], edges: [] };
      return await createWorkflow({ name: `WORKFLOW_${number}`, draft });
    } catch (error) {
      set({ error: messageOf(error) });
      return null;
    }
  },
  remove: async (id) => {
    try {
      await deleteWorkflow(id);
      await useWorkflowStore.getState().close(id);
      set({ error: null, workflows: get().workflows?.filter((other) => other.id !== id) ?? null });
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },
}));
