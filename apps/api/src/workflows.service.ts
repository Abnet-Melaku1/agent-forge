import { type Database, eq, max, workflows, workflowVersions } from "@agentforge/db";
import { type NodeRegistry, validateGraph } from "@agentforge/engine";
import {
  type CreateWorkflowRequest,
  type Graph,
  graphSchema,
  type PublishResponse,
  type WorkflowDetailResponse,
  type WorkflowResponse,
} from "@agentforge/schemas";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";

import { DATABASE, REGISTRY } from "./dependencies.ts";

@Injectable()
export class WorkflowsService {
  readonly #db: Database;
  readonly #registry: NodeRegistry;

  constructor(@Inject(DATABASE) db: Database, @Inject(REGISTRY) registry: NodeRegistry) {
    this.#db = db;
    this.#registry = registry;
  }

  /** Returns the execution order. Throws a GraphError if the graph cannot run. */
  validate(graph: Graph): string[] {
    return [...validateGraph(graph, this.#registry).order];
  }

  /** Drafts are saved even when they cannot run yet. */
  async create({ name, draft }: CreateWorkflowRequest): Promise<WorkflowResponse> {
    const id = crypto.randomUUID();
    await this.#db.insert(workflows).values({ id, name, draft });
    return { id };
  }

  async get(id: string): Promise<WorkflowDetailResponse> {
    const [workflow] = await this.#db
      .select({ name: workflows.name, draft: workflows.draft })
      .from(workflows)
      .where(eq(workflows.id, id));
    if (!workflow?.draft) throw new NotFoundException("workflow not found");
    return { id, name: workflow.name, draft: workflow.draft };
  }

  /** Replaces the draft. Published versions keep their own copy. */
  async update(id: string, { name, draft }: CreateWorkflowRequest): Promise<WorkflowResponse> {
    const updated = await this.#db
      .update(workflows)
      .set({ name, draft })
      .where(eq(workflows.id, id))
      .returning({ id: workflows.id });
    if (updated.length === 0) throw new NotFoundException("workflow not found");
    return { id };
  }

  /** Validates the draft and freezes it as the next version. */
  publish(workflowId: string): Promise<PublishResponse> {
    return this.#db.transaction(async (tx) => {
      // Locking the workflow makes concurrent publishes take turns numbering their versions.
      const [workflow] = await tx
        .select({ draft: workflows.draft })
        .from(workflows)
        .where(eq(workflows.id, workflowId))
        .for("update");
      if (!workflow?.draft) throw new NotFoundException("workflow or draft not found");

      const graph = graphSchema.parse(workflow.draft);
      const order = this.validate(graph);
      const [latest] = await tx
        .select({ version: max(workflowVersions.version) })
        .from(workflowVersions)
        .where(eq(workflowVersions.workflowId, workflowId));
      const id = crypto.randomUUID();
      const version = (latest?.version ?? 0) + 1;
      await tx.insert(workflowVersions).values({ id, workflowId, version, graph });
      return { version_id: id, order };
    });
  }
}
