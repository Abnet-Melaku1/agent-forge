# AgentForge: current state

What works, what is only a mock-up, and what comes next. Last checked on 2026-12-24.

## What works

The whole path from the canvas to a finished run:

| Part      | Where                                  | What it does                                                                                                                                           |
| --------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Contracts | `packages/schemas`                     | Zod schemas for graphs, node configs, events, and the API. Everything else imports them.                                                               |
| Engine    | `packages/engine`                      | Compiles graphs, rejects cycles, schedules nodes, handles routers, timeouts, and cancellation. A router passes its inputs on to the branch it selects. |
| Nodes     | `packages/nodes`, `packages/providers` | Constant, agent (Anthropic, OpenAI), tool (HTTP, mock search), router, output.                                                                         |
| API       | `apps/api`                             | Stores, loads, and publishes workflows, starts and cancels runs, streams run events.                                                                   |
| Worker    | `apps/worker`, `packages/queue`        | Runs one job per node, retries, and recovers from crashes.                                                                                             |
| Editor    | `apps/web/app/editor`                  | Adds, removes, renames, and connects nodes, edits their settings, saves automatically, runs the workflow, shows live progress, and cancels.            |

## What is still a mock-up

- **All pages except the editor** show sample data from `apps/web/lib/mock`.
- **The search tool** returns a placeholder, because no search provider is configured.
- **Deploy** does nothing yet.

## Known gaps

- The editor opens the workflow last edited in that browser. There is no list of saved workflows, and no way to start a second one.
- There is no undo, and two tabs editing the same workflow overwrite each other.
- HTTP headers, timeouts, retries, and the token limit have no form fields yet.
- There is no login. Do not expose the API publicly.
- Agents have been tested against simulated model APIs only.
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

The visual design comes from Figma (file key `wJDSbp1MTNpTuv7L63Y2Fv`).
