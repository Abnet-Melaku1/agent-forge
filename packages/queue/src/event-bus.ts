import { type RunEvent, runEventSchema } from "@agentforge/schemas";
import { Redis } from "ioredis";

import type { RedisClientOptions } from "./run-queue.ts";

export type Unsubscribe = () => Promise<void>;

/** Live run events. Delivery is best effort; the database holds the truth. */
export interface RunEventBus {
  publish(runId: string, event: RunEvent): Promise<void>;
  /** Resolves once every later event is guaranteed to reach the listener. */
  subscribe(runId: string, listener: (event: RunEvent) => void): Promise<Unsubscribe>;
  requestCancel(runId: string): Promise<void>;
}

export interface RunEventBusClient extends RunEventBus {
  /** Hears about every cancelled run, whichever process is working on it. */
  onCancel(listener: (runId: string) => void): Promise<Unsubscribe>;
  close: () => Promise<void>;
}

const CANCEL_CHANNEL = "run-cancel";
const eventChannel = (runId: string): string => `run:${runId}`;

export function createRunEventBus(
  redisUrl: string,
  { onError }: RedisClientOptions,
): RunEventBusClient {
  const publisher = new Redis(redisUrl);
  // A subscribed connection cannot send other commands, so all subscriptions share a second one.
  const subscriber = new Redis(redisUrl);
  publisher.on("error", onError);
  subscriber.on("error", onError);

  const listeners = new Map<string, Set<(message: string) => void>>();
  subscriber.on("message", (channel: string, message: string) => {
    for (const listener of listeners.get(channel) ?? []) listener(message);
  });

  const listen = async (
    channel: string,
    listener: (message: string) => void,
  ): Promise<Unsubscribe> => {
    const existing = listeners.get(channel) ?? new Set();
    listeners.set(channel, existing.add(listener));
    const stop: Unsubscribe = async () => {
      const current = listeners.get(channel);
      if (!current?.delete(listener) || current.size > 0) return;
      listeners.delete(channel);
      await subscriber.unsubscribe(channel);
    };
    try {
      await subscriber.subscribe(channel);
    } catch (error) {
      listeners.get(channel)?.delete(listener);
      throw error;
    }
    return stop;
  };

  return {
    async publish(runId, event) {
      await publisher.publish(eventChannel(runId), JSON.stringify(event));
    },
    subscribe: (runId, listener) =>
      listen(eventChannel(runId), (message) => {
        try {
          listener(runEventSchema.parse(JSON.parse(message)));
        } catch (error) {
          onError(new Error(`invalid event for run ${runId}`, { cause: error }));
        }
      }),
    async requestCancel(runId) {
      await publisher.publish(CANCEL_CHANNEL, runId);
    },
    onCancel: (listener) => listen(CANCEL_CHANNEL, listener),
    close: async () => {
      await Promise.all([publisher.quit(), subscriber.quit()]);
    },
  };
}
