import type {
  NodeExecutionResponse,
  NodeStatus,
  RunStreamMessage,
  TerminalRunStatus,
} from "@agentforge/schemas";
import { isTerminalRunStatus } from "@agentforge/schemas";

/** `disconnected` means the outcome is unknown: the run may still be going. */
export type RunPhase = "idle" | "running" | "cancelling" | "disconnected" | TerminalRunStatus;

/** One entry in the terminal execution log. `node` is a node id or "SYSTEM". */
export interface LogLine {
  time: string;
  node: string;
  text: string;
  level?: "ok" | "error";
  /** Text still being streamed: further tokens are added to this line. */
  streaming?: boolean;
}

/** Offsets in ms from the start of the run. */
export interface TimelineBar {
  start: number;
  end: number | null;
}

export interface RunView {
  phase: RunPhase;
  log: LogLine[];
  nodeStatus: Record<string, NodeStatus>;
  timeline: Record<string, TimelineBar>;
  totals: { tokens: number; costCents: number; latencyMs: number };
}

export const emptyView: RunView = {
  phase: "idle",
  log: [],
  nodeStatus: {},
  timeline: {},
  totals: { tokens: 0, costCents: 0, latencyMs: 0 },
};

export interface Moment {
  /** Ms since the run was started. */
  elapsed: number;
  /** Wall clock, for the log. */
  time: string;
}

type NodeResult = Pick<
  NodeExecutionResponse,
  "node_id" | "status" | "output" | "error" | "latency_ms"
>;

/** Works out what to show after a message from the run stream. */
export function applyMessage(view: RunView, message: RunStreamMessage, now: Moment): RunView {
  switch (message.kind) {
    case "run_snapshot": {
      const { run } = message;
      const next = run.nodes.reduce((current, node) => applyNode(current, node, now), view);
      const totals = {
        tokens: run.tokens_in + run.tokens_out,
        costCents: run.cost_cents,
        latencyMs: isTerminalRunStatus(run.status) ? run.latency_ms : now.elapsed,
      };
      return isTerminalRunStatus(run.status)
        ? finish({ ...next, totals }, run.status, now)
        : { ...next, totals };
    }
    case "run_started":
      return addLine(view, now, "SYSTEM", "Run started");
    case "node_started": {
      const { node_id, attempt } = message;
      const retry = attempt > 1 ? ` (attempt ${attempt})` : "";
      return addLine(begin(view, node_id, now.elapsed), now, node_id, `Started${retry}`);
    }
    case "node_token":
      return addToken(view, message.node_id, message.text, now);
    case "node_finished": {
      const { tokens, costCents } = view.totals;
      return applyNode(
        {
          ...view,
          totals: {
            tokens: tokens + message.tokens_in + message.tokens_out,
            costCents: costCents + message.cost_cents,
            latencyMs: now.elapsed,
          },
        },
        message,
        now,
      );
    }
    case "run_finished":
      return finish(view, message.status, now);
  }
}

export function addLine(
  view: RunView,
  { time }: Moment,
  node: string,
  text: string,
  level?: LogLine["level"],
): RunView {
  // A new line from a node ends the text it was streaming.
  const log = view.log.map((line) =>
    line.streaming && line.node === node ? { ...line, streaming: false } : line,
  );
  return { ...view, log: [...log, { time, node, text, ...(level && { level }) }] };
}

function addToken(view: RunView, node: string, text: string, { time }: Moment): RunView {
  const index = view.log.findLastIndex((line) => line.streaming && line.node === node);
  const line = view.log[index];
  const log = line
    ? view.log.with(index, { ...line, text: line.text + text })
    : [...view.log, { time, node, text, streaming: true }];
  return { ...view, log };
}

const begin = (view: RunView, nodeId: string, start: number): RunView => ({
  ...view,
  nodeStatus: { ...view.nodeStatus, [nodeId]: "running" },
  timeline: { ...view.timeline, [nodeId]: { start, end: null } },
});

/** Applies a node's stored or reported state. Does nothing if it is already shown. */
function applyNode(view: RunView, node: NodeResult, now: Moment): RunView {
  const { node_id: id, status } = node;
  if (view.nodeStatus[id] === status) return view;
  if (status === "running") return begin(view, id, now.elapsed);

  const next = { ...view, nodeStatus: { ...view.nodeStatus, [id]: status } };
  if (status === "skipped") return addLine(next, now, id, "Skipped");
  const start = view.timeline[id]?.start ?? Math.max(0, now.elapsed - node.latency_ms);
  next.timeline = { ...view.timeline, [id]: { start, end: now.elapsed } };
  if (status === "failed") {
    return addLine(next, now, id, `Failed: ${node.error ?? "unknown error"}`, "error");
  }
  if (status === "cancelled") return addLine(next, now, id, "Cancelled");
  return addLine(next, now, id, `Succeeded: ${JSON.stringify(node.output)}`, "ok");
}

function finish(view: RunView, status: TerminalRunStatus, now: Moment): RunView {
  if (view.phase === status) return view;
  const level = status === "succeeded" ? "ok" : status === "failed" ? "error" : undefined;
  return { ...addLine(view, now, "SYSTEM", `Run ${status}`, level), phase: status };
}
