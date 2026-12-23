import {
  type CreateWorkflowRequest,
  createWorkflowRequestSchema,
  type Graph,
  graphSchema,
  type PublishResponse,
  type ValidateResponse,
  type WorkflowResponse,
} from "@agentforge/schemas";
import { Body, Controller, HttpCode, Inject, Param, Post } from "@nestjs/common";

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

  @Post(":id/versions")
  publish(@Param("id", idPipe) id: string): Promise<PublishResponse> {
    return this.#workflows.publish(id);
  }
}
