# AgentForge: current state

What works, what is only a mock-up, and what comes next. Last checked on 2026-12-24.

## What works

The whole path from the canvas to a finished run:

| Part      | Where                                  | What it does                                                                                                                                                |
| --------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts | `packages/schemas`                     | Zod schemas for graphs, node configs, events, and the API. Everything else imports them.                                                                    |
| Engine    | `packages/engine`                      | Compiles graphs, rejects cycles, schedules nodes, handles routers, timeouts, and cancellation. A router passes its inputs on to the branch it selects.      |
| Nodes     | `packages/nodes`, `packages/providers` | Constant, agent (Anthropic, OpenAI), tool (HTTP, mock search), router, output.                                                                              |
| API       | `apps/api`                             | Stores, loads, and publishes workflows, starts and cancels runs, streams run events.                                                                        |
| Worker    | `apps/worker`, `packages/queue`        | Runs one job per node, retries, and recovers from crashes.                                                                                                  |
| Editor    | `apps/web/app/editor`                  | Adds, removes, renames, and connects nodes, edits their settings, undoes changes, saves automatically, runs the workflow, shows live progress, and cancels. |
| Library   | `apps/web/app/page.tsx`                | Lists saved workflows with their run status and cost, creates and deletes them.                                                                             |

## What is still a mock-up

- **All pages except the workflow list and the editor** show sample data from `apps/web/lib/mock`.
- **The search tool** returns a placeholder, because no search provider is configured.
- **Deploy** does nothing yet.

## Known gaps

- The workflow list shows only the newest 100.
- Two tabs editing the same workflow overwrite each other.
- A run cannot be cancelled in the web app after the page is reloaded, and its workflow cannot be deleted until it ends.
- Undo covers the graph, not the workflow's name, and forgets its steps when the page is reloaded.
- HTTP headers, timeouts, retries, and the token limit have no form fields yet.
- There is no login. Do not expose the API publicly.
- Automated tests use simulated model APIs. One run with the real Claude API succeeded on 2026-12-24 (Haiku 5.5). OpenAI has not been tried for real.
- OpenAI reports usage at the end of a response, so a cancelled OpenAI call shows no cost.
- An attempt whose worker crashed shows no cost.
- The code tool is absent until it can run in an isolated sandbox.

## Running it locally

```bash
cp .env.example .env                       # then add your API keys
docker compose up -d
pnpm install
pnpm --filter @agentforge/db migrate
pnpm --filter api dev
pnpm --filter worker dev
pnpm --filter web dev                      # http://localhost:3000/editor
```

The layout comes from Figma (file key `wJDSbp1MTNpTuv7L63Y2Fv`). The charcoal and coral colors replaced the ones in Figma; they live in `packages/ui/styles/tokens.css`.
