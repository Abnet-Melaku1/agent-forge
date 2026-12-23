import type { RunDetailResponse, RunEvent } from "@agentforge/schemas";

/**
 * Decides which events are news to a client that has received the given snapshot. Events are
 * published after their state is stored, so some that arrive later are already part of it.
 */
export function createEventFilter(snapshot: RunDetailResponse): (event: RunEvent) => boolean {
  const nodes = new Map(
    snapshot.nodes.map((node) => [
      node.node_id,
      { attempt: node.attempt, running: node.status === "running" },
    ]),
  );

  return (event) => {
    switch (event.kind) {
      case "run_started":
        return snapshot.status === "queued";
      case "run_finished":
        return true;
      case "node_started": {
        const known = nodes.get(event.node_id);
        if (known && known.attempt >= event.attempt) return false;
        nodes.set(event.node_id, { attempt: event.attempt, running: true });
        return true;
      }
      case "node_token":
        return nodes.get(event.node_id)?.running ?? false;
      case "node_finished": {
        const known = nodes.get(event.node_id);
        if (known && (known.attempt > event.attempt || !known.running)) return false;
        nodes.set(event.node_id, { attempt: event.attempt, running: false });
        return true;
      }
    }
  };
}
