import {
  type CreateWorkflowRequest,
  createWorkflowRequestSchema,
  type Graph,
  graphSchema,
  type ListWorkflowsResponse,
  type PublishResponse,
  type ValidateResponse,
  type WorkflowDetailResponse,
  type WorkflowResponse,
} from "@agentforge/schemas";
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from "@nestjs/common";

import { WorkflowsService } from "./workflows.service.ts";
import { idPipe, ZodPipe } from "./zod-pipe.ts";

@Controller("workflows")
export class WorkflowsController {
  readonly #workflows: WorkflowsService;

  constructor(@Inject(WorkflowsService) workflows: WorkflowsService) {
    this.#workflows = workflows;
  }

  @Post("validate")
  @HttpCode(200)
  validate(@Body(new ZodPipe(graphSchema)) graph: Graph): ValidateResponse {
    return { order: this.#workflows.validate(graph) };
  }

  @Post()
  create(
    @Body(new ZodPipe(createWorkflowRequestSchema)) body: CreateWorkflowRequest,
  ): Promise<WorkflowResponse> {
    return this.#workflows.create(body);
  }

  @Get()
  list(): Promise<ListWorkflowsResponse> {
    return this.#workflows.list();
  }

  @Get(":id")
  get(@Param("id", idPipe) id: string): Promise<WorkflowDetailResponse> {
    return this.#workflows.get(id);
  }

  @Put(":id")
  update(
    @Param("id", idPipe) id: string,
    @Body(new ZodPipe(createWorkflowRequestSchema)) body: CreateWorkflowRequest,
  ): Promise<WorkflowResponse> {
    return this.#workflows.update(id, body);
  }

  @Delete(":id")
  delete(@Param("id", idPipe) id: string): Promise<WorkflowResponse> {
    return this.#workflows.delete(id);
  }

  @Post(":id/versions")
  publish(@Param("id", idPipe) id: string): Promise<PublishResponse> {
    return this.#workflows.publish(id);
  }
}
