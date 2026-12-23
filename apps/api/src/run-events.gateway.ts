import type { RunEventBus, Unsubscribe } from "@agentforge/queue";
import {
  isTerminalRunStatus,
  type RunDetailResponse,
  type RunEvent,
  type RunStreamMessage,
} from "@agentforge/schemas";
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { type WebSocket, WebSocketServer } from "ws";
import { z } from "zod";

import { EVENT_BUS, STREAM_OPTIONS, type StreamOptions } from "./dependencies.ts";
import { createEventFilter } from "./event-filter.ts";
import { RunsService } from "./runs.service.ts";

const RUN_NOT_FOUND = 4404;
/** A client this far behind is not reading; keeping its backlog would exhaust memory. */
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

/**
 * Serves `/runs/:id/events`: a snapshot, then live events until the run ends. It handles upgrades
 * itself because Nest's gateways cannot have parameters in their path.
 */
@Injectable()
export class RunEventsGateway implements OnApplicationBootstrap, BeforeApplicationShutdown {
  readonly #logger = new Logger(RunEventsGateway.name);
  readonly #sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  readonly #host: HttpAdapterHost;
  readonly #runs: RunsService;
  readonly #bus: RunEventBus;
  readonly #options: StreamOptions;

  constructor(
    @Inject(HttpAdapterHost) host: HttpAdapterHost,
    @Inject(RunsService) runs: RunsService,
    @Inject(EVENT_BUS) bus: RunEventBus,
    @Inject(STREAM_OPTIONS) options: StreamOptions,
  ) {
    this.#host = host;
    this.#runs = runs;
    this.#bus = bus;
    this.#options = options;
  }

  onApplicationBootstrap(): void {
    const server = this.#host.httpAdapter.getHttpServer() as Server;
    server.on("upgrade", (request, socket, head) => {
      this.#upgrade(request, socket, head);
    });
  }

  beforeApplicationShutdown(): void {
    // Open sockets would keep the HTTP server from closing.
    for (const socket of this.#sockets.clients) socket.close(1001);
    this.#sockets.close();
  }

  #upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const runId = /^\/runs\/([^/?]+)\/events(?:\?|$)/.exec(request.url ?? "")?.[1];
    const { origin } = request.headers;
    if (!z.uuid().safeParse(runId).success || runId === undefined) {
      refuse(socket, "404 Not Found");
    } else if (origin !== undefined && !this.#options.allowedOrigins.has(origin)) {
      // Browsers let any site open a WebSocket. Clients that are not browsers send no origin.
      refuse(socket, "403 Forbidden");
    } else {
      this.#sockets.handleUpgrade(request, socket, head, (client) => {
        this.#stream(client, runId).catch((error: unknown) => {
          this.#logger.error(`event stream for run ${runId} failed: ${String(error)}`);
          client.close(1011);
        });
      });
    }
  }

  async #stream(client: WebSocket, runId: string): Promise<void> {
    let unsubscribe: Unsubscribe | undefined;
    let closed = false;
    const release = (): void => {
      unsubscribe?.().catch((error: unknown) => {
        this.#logger.warn(`could not unsubscribe from run ${runId}: ${String(error)}`);
      });
      unsubscribe = undefined;
    };
    client.on("error", (error) => {
      this.#logger.warn(`socket error for run ${runId}: ${error.message}`);
    });
    client.on("close", () => {
      closed = true;
      release();
    });

    // Subscribing before reading the snapshot leaves no gap between the two.
    const early: RunEvent[] = [];
    let deliver = (event: RunEvent): void => {
      early.push(event);
    };
    unsubscribe = await this.#bus.subscribe(runId, (event) => {
      deliver(event);
    });
    const snapshot = await this.#runs.find(runId);
    // The client may have left in the meantime; its close handler ran too early to unsubscribe.
    if (closed as boolean) {
      release();
      return;
    }
    if (!snapshot) {
      client.close(RUN_NOT_FOUND, "run not found");
      return;
    }
    if (sendSnapshot(client, snapshot)) return;

    const isNews = createEventFilter(snapshot);
    deliver = (event) => {
      if (client.readyState !== client.OPEN || !isNews(event)) return;
      if (event.kind !== "run_finished") {
        send(client, event);
        return;
      }
      deliver = () => undefined;
      this.#finish(client, runId, event).catch((error: unknown) => {
        this.#logger.error(`could not end the stream of run ${runId}: ${String(error)}`);
        client.close(1011);
      });
    };
    early.forEach((event) => {
      deliver(event);
    });

    const timer = setInterval(() => {
      client.ping();
      this.#closeIfFinished(client, runId).catch((error: unknown) => {
        this.#logger.warn(`could not check run ${runId}: ${String(error)}`);
      });
    }, this.#options.checkMs);
    client.on("close", () => {
      clearInterval(timer);
    });
  }

  /** Workers publish independently, so the last events of other nodes may still be on their way. */
  async #finish(client: WebSocket, runId: string, event: RunEvent): Promise<void> {
    const run = await this.#runs.find(runId);
    if (client.readyState !== client.OPEN) return;
    if (run) send(client, { kind: "run_snapshot", run });
    send(client, event);
    client.close(1000);
  }

  /** Pub/sub can lose the final event, which would leave the client waiting forever. */
  async #closeIfFinished(client: WebSocket, runId: string): Promise<void> {
    const status = await this.#runs.status(runId);
    if (status === undefined || !isTerminalRunStatus(status)) return;
    const run = await this.#runs.find(runId);
    if (run && client.readyState === client.OPEN) sendSnapshot(client, run);
  }
}

/** Sends the snapshot. Returns true, closing the socket, when the run is already over. */
function sendSnapshot(client: WebSocket, run: RunDetailResponse): boolean {
  send(client, { kind: "run_snapshot", run });
  const finished = isTerminalRunStatus(run.status);
  if (finished) client.close(1000);
  return finished;
}

function send(client: WebSocket, message: RunStreamMessage): void {
  if (client.bufferedAmount > MAX_BUFFERED_BYTES) client.terminate();
  else client.send(JSON.stringify(message));
}

const refuse = (socket: Duplex, status: string): void => {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
};
