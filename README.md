# Agent Forge

Draw an AI workflow, press Run, and watch it work.

Connect Claude and OpenAI models, HTTP tools and routers on a canvas. Each step runs as its own
background job, and the editor shows its progress, tokens, time and cost live.

![The Agent Forge editor after a run, with its log, timeline and cost](docs/screenshot.jpg)

> **Status:** in active development. Building, saving and running workflows works end to end. See
> [Current limits](#current-limits).

## How it works

1. **Draw.** The editor saves the workflow as you edit, with undo and redo. The same Zod schemas
   check it in the browser and in the API.
2. **Compile.** The engine rejects cycles and works out which steps can run at the same time.
3. **Run.** The worker takes one BullMQ job per step. It handles retries, timeouts, cancellation and
   workers that crash halfway.
4. **Watch.** Progress streams to the browser, which reconnects if the connection drops. Cost is
   calculated from the tokens each model reports.

Two decisions worth a look:

- **The scheduler does no I/O.** Replaying the same finished steps always rebuilds the same state,
  which makes it easy to test ([`scheduler.ts`](packages/engine/src/scheduler.ts)).
- **The HTTP tool cannot reach private addresses**, so a workflow can't be used to probe the network
  the worker runs in ([`private-network.ts`](packages/nodes/src/private-network.ts)).

## Stack

TypeScript · NestJS · Next.js · React Flow · BullMQ + Redis · PostgreSQL + Drizzle · Zod · pnpm
workspaces

| Path                                   | Contents                                                        |
| -------------------------------------- | --------------------------------------------------------------- |
| `apps/web`                             | Workflow list and editor                                        |
| `apps/api`                             | Stores workflows, starts and cancels runs, streams their events |
| `apps/worker`                          | Runs the steps                                                  |
| `packages/engine`                      | Compiles graphs and decides what runs next                      |
| `packages/nodes`, `packages/providers` | The step types and the model clients                            |
| `packages/schemas`                     | Contracts shared by everything else                             |

## Run it

Needs Node.js 24, pnpm 10 and Docker.

```bash
pnpm install                              # install everything
cp .env.example .env                      # create local settings, then add ANTHROPIC_API_KEY
docker compose up -d --wait               # start Postgres and Redis
pnpm --filter @agentforge/db migrate      # create the tables

pnpm --filter api dev                     # API on http://localhost:8000
pnpm --filter worker dev                  # worker, in a second terminal
pnpm --filter web dev                     # editor on http://localhost:3000, in a third
```

New agent steps use Claude Haiku, the cheapest Claude model. An OpenAI key is only needed for steps
that use an OpenAI model.

## Tests

```bash
pnpm typecheck && pnpm lint && pnpm test  # types, lint and unit tests
pnpm --filter api test:integration        # API with real databases, needs Docker
pnpm --filter worker test:integration     # worker, needs Docker
pnpm --filter web test:e2e                # the whole system in a browser, needs Docker
```

The tests use stand-ins for the model providers, so they need no keys and cost nothing.

## Current limits

- There are no user accounts. Do not expose the API.
- The search tool returns a placeholder until a search provider is connected.
- The Deploy button does nothing yet, and pages other than the workflow list and the editor show
  sample data.
- Real runs have been tried with Claude, not yet with OpenAI.

[docs/HANDOFF.md](docs/HANDOFF.md) has the full list.
