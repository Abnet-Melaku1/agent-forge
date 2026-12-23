/** Injection tokens. Everything is injected explicitly, so no type metadata is needed. */
export const DATABASE = Symbol("DATABASE");
export const REGISTRY = Symbol("REGISTRY");
export const NODE_QUEUE_CLIENT = Symbol("NODE_QUEUE_CLIENT");
export const RUN_QUEUE_CLIENT = Symbol("RUN_QUEUE_CLIENT");
export const EVENT_BUS = Symbol("EVENT_BUS");
export const CONSUMER_OPTIONS = Symbol("CONSUMER_OPTIONS");
