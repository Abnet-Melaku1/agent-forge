import {
  createWorkers,
  type RunEventBusClient,
  type Unsubscribe,
  type Workers,
} from "@agentforge/queue";
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from "@nestjs/common";

import { CONSUMER_OPTIONS, EVENT_BUS } from "./dependencies.ts";
import { RunProcessor } from "./run-processor.ts";

export interface ConsumerOptions {
  redisUrl: string;
  concurrency: number;
  onError: (error: Error) => void;
  /** How long until the work of a crashed worker is taken over. */
  lockMs?: number;
  sweepMs?: number;
  cancelCheckMs?: number;
}

/** Feeds the processor: jobs, cancel requests, and regular checks for anything that got lost. */
@Injectable()
export class Consumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  readonly #logger = new Logger(Consumer.name);
  readonly #processor: RunProcessor;
  readonly #bus: RunEventBusClient;
  readonly #options: ConsumerOptions;
  readonly #timers: NodeJS.Timeout[] = [];
  #workers: Workers | undefined;
  #stopListening: Unsubscribe | undefined;

  constructor(
    @Inject(RunProcessor) processor: RunProcessor,
    @Inject(EVENT_BUS) bus: RunEventBusClient,
    @Inject(CONSUMER_OPTIONS) options: ConsumerOptions,
  ) {
    this.#processor = processor;
    this.#bus = bus;
    this.#options = options;
  }

  async onApplicationBootstrap(): Promise<void> {
    const { redisUrl, sweepMs = 30_000, cancelCheckMs = 5000, ...options } = this.#options;
    this.#stopListening = await this.#bus.onCancel((runId) => {
      this.#attempt("cancel a run", () => this.#processor.cancelRun(runId));
    });
    this.#workers = createWorkers(redisUrl, this.#processor, options);
    this.#every(cancelCheckMs, "check for cancelled runs", () => this.#processor.checkCancelled());
    this.#every(sweepMs, "look for lost work", () => this.#processor.sweep());
    this.#attempt("look for lost work", () => this.#processor.sweep());
  }

  /** Waits for the nodes in progress, which can still be cancelled meanwhile. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.#workers?.close();
    this.#timers.forEach(clearInterval);
    await this.#stopListening?.();
  }

  /** Repeats an action, leaving out a turn while the previous one is still busy. */
  #every(ms: number, label: string, action: () => Promise<void>): void {
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      busy = true;
      this.#attempt(label, () =>
        action().finally(() => {
          busy = false;
        }),
      );
    }, ms);
    this.#timers.push(timer);
  }

  #attempt(label: string, action: () => Promise<void>): void {
    action().catch((error: unknown) => {
      this.#logger.error(`could not ${label}: ${String(error)}`);
    });
  }
}
