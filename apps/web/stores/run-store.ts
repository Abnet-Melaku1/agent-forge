import {
  type CreateWorkflowRequest,
  isTerminalRunStatus,
  runStreamMessageSchema,
} from "@agentforge/schemas";
import { create } from "zustand";

import { cancelRun, createRun, publishWorkflow, runStreamUrl } from "@/lib/api";
import { addLine, applyMessage, emptyView, type Moment, type RunView } from "@/lib/run-view";

interface RunState extends RunView {
  /** Set once the backend has accepted the run. */
  runId: string | null;
  /** Publishes the graph and runs it, replacing the run shown so far. */
  startRun: (name: string, graph: CreateWorkflowRequest["draft"]) => Promise<void>;
  cancelRun: () => Promise<void>;
  reset: () => void;
}

const RECONNECT_MS = 1000;
const MAX_RECONNECTS = 5;

/** The run being followed. Replaced by the next one, so late answers can be told apart. */
interface Session {
  startedAt: number;
  socket?: WebSocket;
  timer?: ReturnType<typeof setTimeout>;
}
let session: Session | null = null;

function leave(): void {
  clearTimeout(session?.timer);
  session?.socket?.close();
  session = null;
}

const moment = ({ startedAt }: Session): Moment => ({
  elapsed: Date.now() - startedAt,
  time: new Date().toTimeString().slice(0, 8),
});
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const useRunStore = create<RunState>((set, get) => {
  const log = (current: Session, text: string, level?: "error"): void =>
    set((state) => addLine(state, moment(current), "SYSTEM", text, level));

  /** Follows a run until it ends. Every connection begins with a snapshot, so none is missed. */
  const follow = (current: Session, runId: string, reconnects = 0): void => {
    let left = reconnects;
    const socket = new WebSocket(runStreamUrl(runId));
    current.socket = socket;

    socket.onmessage = ({ data }: MessageEvent<string>) => {
      if (session !== current) return;
      left = 0;
      const message = runStreamMessageSchema.parse(JSON.parse(data));
      set((state) => applyMessage(state, message, moment(current)));
      const over =
        message.kind === "run_finished" ||
        (message.kind === "run_snapshot" && isTerminalRunStatus(message.run.status));
      if (over) leave();
    };
    socket.onclose = () => {
      if (session !== current) return;
      if (left >= MAX_RECONNECTS) {
        log(current, "Connection lost. The run may still be going.", "error");
        set({ phase: "disconnected" });
        leave();
        return;
      }
      current.timer = setTimeout(() => follow(current, runId, left + 1), RECONNECT_MS);
    };
  };

  return {
    ...emptyView,
    runId: null,

    startRun: async (name, graph) => {
      leave();
      const current: Session = { startedAt: Date.now() };
      session = current;
      set({ ...emptyView, runId: null, phase: "running" });
      try {
        log(current, "Publishing workflow...");
        const runId = await createRun(await publishWorkflow({ name, draft: graph }));
        if (session !== current) return;
        log(current, `Run queued: ${runId}`);
        set({ runId });
        follow(current, runId);
      } catch (error) {
        if (session !== current) return;
        log(current, messageOf(error), "error");
        set({ phase: "failed" });
        leave();
      }
    },

    cancelRun: async () => {
      const current = session;
      const { runId, phase } = get();
      if (!current || !runId || phase !== "running") return;
      set({ phase: "cancelling" });
      try {
        await cancelRun(runId);
      } catch (error) {
        if (session !== current) return;
        log(current, `Could not cancel: ${messageOf(error)}`, "error");
        set({ phase: "running" });
      }
    },

    reset: () => {
      leave();
      set({ ...emptyView, runId: null });
    },
  };
});
