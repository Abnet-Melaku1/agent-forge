import type { RunDetailResponse, RunResponse } from "@agentforge/schemas";
import { Controller, Get, HttpCode, Inject, NotFoundException, Param, Post } from "@nestjs/common";

import { RunsService } from "./runs.service.ts";
import { idPipe } from "./zod-pipe.ts";

@Controller()
export class RunsController {
  readonly #runs: RunsService;

  constructor(@Inject(RunsService) runs: RunsService) {
    this.#runs = runs;
  }

  @Post("versions/:id/runs")
  create(@Param("id", idPipe) versionId: string): Promise<RunResponse> {
    return this.#runs.create(versionId);
  }

  @Get("runs/:id")
  async get(@Param("id", idPipe) id: string): Promise<RunDetailResponse> {
    const run = await this.#runs.find(id);
    if (!run) throw new NotFoundException("run not found");
    return run;
  }

  /** Answers with the current status: a running run ends only once its worker has stopped. */
  @Post("runs/:id/cancel")
  @HttpCode(202)
  cancel(@Param("id", idPipe) id: string): Promise<RunResponse> {
    return this.#runs.cancel(id);
  }
}
