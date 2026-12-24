import {
  and,
  type Database,
  desc,
  eq,
  inArray,
  max,
  runs,
  sql,
  workflows,
  workflowVersions,
} from "@agentforge/db";
import { type NodeRegistry, validateGraph } from "@agentforge/engine";
import {
  type CreateWorkflowRequest,
  type Graph,
  graphSchema,
  type ListWorkflowsResponse,
  type PublishResponse,
  type WorkflowDetailResponse,
  type WorkflowResponse,
  type WorkflowSummary,
} from "@agentforge/schemas";
import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";

import { DATABASE, REGISTRY } from "./dependencies.ts";

/** There is no paging yet, so older workflows are left out of the list. */
const LIST_LIMIT = 100;

/** Counted by the database, because drafts can be megabytes of prompts. */
const nodeCounts = sql<WorkflowSummary["node_counts"]>`(
  select coalesce(json_object_agg(role, amount), '{}') from (
    select node->>'role' as role, count(*) as amount
    from json_array_elements(${workflows.draft}->'nodes') as node
    group by 1
  ) as counted
)`;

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

  async list(): Promise<ListWorkflowsResponse> {
    const { workflowId } = workflowVersions;
    const ofVersion = eq(workflowVersions.id, runs.workflowVersionId);
    const totals = this.#db
      .select({
        workflowId,
        count: sql`count(*)`.as("run_count"),
        costCents: sql`sum(${runs.costCents})`.as("total_cost"),
      })
      .from(runs)
      .innerJoin(workflowVersions, ofVersion)
      .groupBy(workflowId)
      .as("totals");
    const last = this.#db
      .selectDistinctOn([workflowId], { workflowId, status: runs.status, at: runs.createdAt })
      .from(runs)
      .innerJoin(workflowVersions, ofVersion)
      .orderBy(workflowId, desc(runs.createdAt))
      .as("last");

    const rows = await this.#db
      .select({
        id: workflows.id,
        name: workflows.name,
        createdAt: workflows.createdAt,
        nodeCounts,
        runCount: sql`coalesce(${totals.count}, 0)`.mapWith(Number),
        costCents: sql`coalesce(${totals.costCents}, 0)`.mapWith(Number),
        lastStatus: last.status,
        lastAt: last.at,
      })
      .from(workflows)
      .leftJoin(totals, eq(totals.workflowId, workflows.id))
      .leftJoin(last, eq(last.workflowId, workflows.id))
      .orderBy(desc(workflows.createdAt))
      .limit(LIST_LIMIT);

    return {
      workflows: rows.map((row) => ({
        id: row.id,
        name: row.name,
        created_at: row.createdAt.toISOString(),
        node_counts: row.nodeCounts,
        run_count: row.runCount,
        cost_cents: row.costCents,
        last_run:
          row.lastStatus && row.lastAt
            ? { status: row.lastStatus, created_at: row.lastAt.toISOString() }
            : null,
      })),
    };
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

  /** Deletes a workflow with its versions and runs, unless one of the runs is not over yet. */
  delete(id: string): Promise<WorkflowResponse> {
    return this.#db.transaction(async (tx) => {
      const [active] = await tx
        .select({ id: runs.id })
        .from(runs)
        .innerJoin(workflowVersions, eq(workflowVersions.id, runs.workflowVersionId))
        .where(
          and(eq(workflowVersions.workflowId, id), inArray(runs.status, ["queued", "running"])),
        )
        .limit(1);
      if (active) throw new ConflictException("a run of this workflow is still in progress");
      const deleted = await tx
        .delete(workflows)
        .where(eq(workflows.id, id))
        .returning({ id: workflows.id });
      if (deleted.length === 0) throw new NotFoundException("workflow not found");
      return { id };
    });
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
