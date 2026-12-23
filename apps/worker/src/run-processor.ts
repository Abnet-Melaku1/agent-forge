import { executeAttempt, type NodeOutcome, type NodeRegistry } from "@agentforge/engine";
import type { JobHandlers, NodeJob, NodeQueue, RunEventBus, RunQueue } from "@agentforge/queue";
import type { RunEvent } from "@agentforge/schemas";
import { Inject, Injectable, Logger } from "@nestjs/common";

import { EVENT_BUS, NODE_QUEUE_CLIENT, REGISTRY, RUN_QUEUE_CLIENT } from "./dependencies.ts";
import { type AttemptResult, type Changes, RunStore } from "./run-store.ts";

/** Handles jobs. All of its methods may be called repeatedly, in any order, by many workers. */
@Injectable()
export class RunProcessor implements JobHandlers {
  readonly #logger = new Logger(RunProcessor.name);
  readonly #store: RunStore;
  readonly #registry: NodeRegistry;
  readonly #nodes: NodeQueue;
  readonly #runs: RunQueue;
  readonly #bus: RunEventBus;
  /** Cancels the attempts this process is working on, by run. */
  readonly #active = new Map<string, Set<AbortController>>();
  #eventsFailing = false;

  constructor(
    @Inject(RunStore) store: RunStore,
    @Inject(REGISTRY) registry: NodeRegistry,
    @Inject(NODE_QUEUE_CLIENT) nodes: NodeQueue,
    @Inject(RUN_QUEUE_CLIENT) runs: RunQueue,
    @Inject(EVENT_BUS) bus: RunEventBus,
  ) {
    this.#store = store;
    this.#registry = registry;
    this.#nodes = nodes;
    this.#runs = runs;
    this.#bus = bus;
  }

  async startRun(runId: string): Promise<void> {
    await this.#apply(runId, await this.#store.start(runId));
  }

  async runNode(job: NodeJob, lost: AbortSignal): Promise<void> {
    // Registered before claiming, so that no cancellation falls in between.
    const cancel = this.#track(job.runId);
    try {
      const { work, ...changes } = await this.#store.claim(job);
      await this.#apply(job.runId, changes);
      if (!work) return;

      const { node, downstream } = work.node;
      const signal = AbortSignal.any([cancel.signal, lost]);
      const attempt = executeAttempt(
        { node, inputs: work.inputs, downstream, registry: this.#registry, signal },
        job.attempt,
      );
      const { result, outcome } = await this.#follow(job.runId, attempt);
      // Whoever has the job now decides what happens to the attempt.
      if (lost.aborted) throw toError(lost.reason);
      const retryable = outcome.status === "failed" && outcome.retryable;
      await this.#apply(job.runId, await this.#store.finish(job, result, retryable));
    } finally {
      this.#untrack(job.runId, cancel);
    }
  }

  /** Stops this process's work on a cancelled run, and ends the run if nobody works on it. */
  async cancelRun(runId: string): Promise<void> {
    for (const controller of this.#active.get(runId) ?? []) controller.abort();
    await this.#apply(runId, await this.#store.settle(runId));
  }

  /** Finds cancellations whose message was lost. */
  async checkCancelled(): Promise<void> {
    const cancelled = await this.#store.cancelRequested([...this.#active.keys()]);
    for (const runId of cancelled) await this.cancelRun(runId);
  }

  /** Queues work that Redis has lost. Work it still holds is not affected. */
  async sweep(): Promise<void> {
    for (const { id, status } of await this.#store.unfinished()) {
      try {
        if (status === "queued") await this.#runs.startRun(id);
        else await this.#apply(id, await this.#store.settle(id, { includeRunning: true }));
      } catch (error) {
        this.#logger.error(`could not check run ${id}: ${String(error)}`);
      }
    }
  }

  /** Publishes events as they happen, except for the result, which must be stored first. */
  async #follow(
    runId: string,
    attempt: AsyncGenerator<RunEvent, NodeOutcome>,
  ): Promise<{ result: AttemptResult; outcome: NodeOutcome }> {
    let result: AttemptResult | undefined;
    for (;;) {
      const next = await attempt.next();
      if (next.done) {
        if (!result) throw new Error("the attempt ended without a result");
        return { result, outcome: next.value };
      }
      const event = next.value;
      if (event.kind === "node_finished" && event.status !== "skipped") {
        result = { ...event, status: event.status };
      } else {
        this.#publish(runId, event);
      }
    }
  }

  async #apply(runId: string, { events, jobs }: Changes): Promise<void> {
    for (const event of events) this.#publish(runId, event);
    await Promise.all(
      jobs.map(({ job, at }) =>
        this.#nodes.enqueue(job, at ? Math.max(0, at.getTime() - Date.now()) : 0),
      ),
    );
  }

  /** Not awaited: events keep their order, and a slow Redis must not hold up the work. */
  #publish(runId: string, event: RunEvent): void {
    this.#bus.publish(runId, event).then(
      () => {
        this.#eventsFailing = false;
      },
      (error: unknown) => {
        // Once per outage; every token would fail otherwise.
        if (!this.#eventsFailing) this.#logger.warn(`could not publish events: ${String(error)}`);
        this.#eventsFailing = true;
      },
    );
  }

  #track(runId: string): AbortController {
    const controller = new AbortController();
    const controllers = this.#active.get(runId) ?? new Set();
    this.#active.set(runId, controllers.add(controller));
    return controller;
  }

  #untrack(runId: string, controller: AbortController): void {
    const controllers = this.#active.get(runId);
    controllers?.delete(controller);
    if (controllers?.size === 0) this.#active.delete(runId);
  }
}

const toError = (reason: unknown): Error =>
  reason instanceof Error ? reason : new Error(String(reason));
