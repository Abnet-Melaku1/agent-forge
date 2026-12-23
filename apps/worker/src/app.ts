import "reflect-metadata";

import type { Database } from "@agentforge/db";
import type { NodeRegistry } from "@agentforge/engine";
import type { NodeQueue, RunEventBusClient, RunQueue } from "@agentforge/queue";
import { type DynamicModule, type INestApplicationContext, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

import { Consumer, type ConsumerOptions } from "./consumer.ts";
import {
  CONSUMER_OPTIONS,
  DATABASE,
  EVENT_BUS,
  NODE_QUEUE_CLIENT,
  REGISTRY,
  RUN_QUEUE_CLIENT,
} from "./dependencies.ts";
import { RunProcessor } from "./run-processor.ts";
import { RunStore } from "./run-store.ts";

export interface WorkerDependencies {
  db: Database;
  registry: NodeRegistry;
  nodeQueue: NodeQueue;
  runQueue: RunQueue;
  bus: RunEventBusClient;
  consumer: ConsumerOptions;
}

@Module({})
class WorkerModule {
  static with(dependencies: WorkerDependencies): DynamicModule {
    const { db, registry, nodeQueue, runQueue, bus, consumer } = dependencies;
    return {
      module: WorkerModule,
      providers: [
        { provide: DATABASE, useValue: db },
        { provide: REGISTRY, useValue: registry },
        { provide: NODE_QUEUE_CLIENT, useValue: nodeQueue },
        { provide: RUN_QUEUE_CLIENT, useValue: runQueue },
        { provide: EVENT_BUS, useValue: bus },
        { provide: CONSUMER_OPTIONS, useValue: consumer },
        RunStore,
        RunProcessor,
        Consumer,
      ],
    };
  }
}

/** Starts working on jobs. The caller owns the dependencies and closes them after the worker. */
export function startWorker(dependencies: WorkerDependencies): Promise<INestApplicationContext> {
  return NestFactory.createApplicationContext(WorkerModule.with(dependencies));
}
