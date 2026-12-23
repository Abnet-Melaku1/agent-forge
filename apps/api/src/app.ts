import "reflect-metadata";

import type { Database } from "@agentforge/db";
import type { RunEventBus, RunQueue } from "@agentforge/queue";
import { createDefaultRegistry } from "@agentforge/nodes";
import {
  createAnthropicProvider,
  createOpenAiProvider,
  defaultPrices,
  PriceList,
} from "@agentforge/providers";
import { type DynamicModule, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";

import {
  type AppDependencies,
  DATABASE,
  EVENT_BUS,
  REGISTRY,
  RUN_QUEUE_CLIENT,
  STREAM_OPTIONS,
} from "./dependencies.ts";
import { ErrorFilter } from "./error-filter.ts";
import { HealthController } from "./health.controller.ts";
import { RunEventsGateway } from "./run-events.gateway.ts";
import { RunsController } from "./runs.controller.ts";
import { RunsService } from "./runs.service.ts";
import { WorkflowsController } from "./workflows.controller.ts";
import { WorkflowsService } from "./workflows.service.ts";

@Module({})
class AppModule {
  static with({ db, queue, bus, registry, stream }: AppDependencies): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, WorkflowsController, RunsController],
      providers: [
        { provide: DATABASE, useValue: db },
        { provide: RUN_QUEUE_CLIENT, useValue: queue },
        { provide: EVENT_BUS, useValue: bus },
        { provide: REGISTRY, useValue: registry },
        { provide: STREAM_OPTIONS, useValue: stream },
        WorkflowsService,
        RunsService,
        RunEventsGateway,
      ],
    };
  }
}

export interface AppOptions {
  db: Database;
  queue: RunQueue;
  bus: RunEventBus;
  corsOrigins: string[];
  streamCheckMs?: number;
}

/** Builds the API. The caller owns the database, queue and bus, and closes them. */
export async function createApp(options: AppOptions): Promise<NestExpressApplication> {
  // Used to validate graphs only, so the providers get no keys: this process never calls a model.
  const registry = createDefaultRegistry({
    providers: { anthropic: createAnthropicProvider({}), openai: createOpenAiProvider({}) },
    prices: new PriceList(defaultPrices),
  });
  const { db, queue, bus, corsOrigins } = options;
  const stream = {
    allowedOrigins: new Set(corsOrigins),
    checkMs: options.streamCheckMs ?? 15_000,
  };

  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.with({ db, queue, bus, registry, stream }),
  );
  app.enableCors({ origin: corsOrigins });
  app.useBodyParser("json", { limit: "5mb" });
  app.useGlobalFilters(new ErrorFilter());
  return app;
}
