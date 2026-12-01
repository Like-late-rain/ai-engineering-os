# AI Engineering OS

[简体中文](README.zh-CN.md)

Local-first, model-independent software delivery orchestration. **M0-03 locally verified:** SQLite migrations and a read-only database readiness endpoint now complement the NestJS API and dark interactive React canvas. The canvas still shows API connectivity; workflow features remain unavailable. State transitions and Mock Runtime are not implemented. M0 is not complete. See [database evidence](docs/evidence/M0-03.md) and [theme verification](docs/evidence/M0-02-UI-tech.md).

## Development environment

Target Node 24.x; M0-01 also accepts stable Node 22.16+ in the 22.x line and reports a compatibility warning. Node 24 and clean-machine installation must be verified separately. Use pinned pnpm 10.26.2 and Git. Do not change system tooling automatically.

Dependency installation and network access require Owner approval under the repository rules. Review package.json first. After approval, use the pinned package manager:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm env:check
pnpm dev
```

Open [the local workspace](http://127.0.0.1:3000). The API is [127.0.0.1:3100/health](http://127.0.0.1:3100/health). The page requests `/api/health` through Vite's fixed loopback proxy and displays the real response version. Failed or malformed responses clear the online state; requests time out after 3 seconds and repeat every 5 seconds.

Both services bind only to 127.0.0.1. Keep that exact hostname; `localhost` and public binding overrides are rejected. Optional `HOST`, `WEB_PORT` and `API_PORT` settings are shown in `.env.example`; root dev/start reads `.env` if present, with exported variables taking precedence. Ports must be distinct integers from 1 to 65535. Busy ports fail clearly without stopping existing services. Ctrl+C stops both services; an unexpected service exit also closes its sibling.

The frontend updates through Vite. Restart `pnpm dev` after API/shared/db source changes; backend watch mode is not implemented.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm start
```

`pnpm start` serves the existing build as a **local preview**, using the same loopback ports and health proxy. Stop dev before starting preview. This is not a deployment command. Tests run offline, including real localhost HTTP tests, and require loopback socket permission in restricted runners.

After the lockfile exists, subsequent installs use `pnpm install --frozen-lockfile --ignore-scripts`. If pnpm 10.26.2 is unavailable, provision it with Owner approval; do not silently download or globally install a package manager. `.npmrc` disables dependency lifecycle scripts and keeps the store inside this ignored workspace directory. Audit requests are disabled during installation to avoid an additional network action; no vulnerability audit is implied.

`env:check` builds and runs the environment checker (avoiding pnpm's built-in `doctor` command). `lint` checks TS/TSX, scripts and formatting. `typecheck` checks source, tests, Vite/Vitest configuration and the startup script. `test` runs unit, component and real HTTP tests and fails if none exist. `build` compiles shared packages, the NestJS server and the React application.

## Local SQLite initialization

Database migrations require separate Owner approval for each batch. After reviewing the embedded migrations and receiving approval, run:

```sh
pnpm db:migrate
```

The default is `DATABASE_URL=file:./data/ai-engineering-os.db`; only relative SQLite file paths under this repository's `data/` directory are accepted. The command reads root `.env`, preserves exported variables, and applies pending migrations in one transaction. Repeating it leaves migration history and business rows intact. It rejects unrelated databases, changed migration history and linked/out-of-scope paths. No destructive down/reset is provided. Keep applied migrations unchanged; use a new forward migration for later changes.

`GET /health/database` returns 200 with `status: ready`, `schemaVersion` and `sqliteVersion`, or 503 with `not_initialized`, `migration_required` or a sanitized `unavailable` code. It is also available through `/api/health/database` on the Web server. Reads do not initialize a missing database or run migrations; SQLite may maintain WAL/SHM sidecars. `/health` retains its existing API-connectivity protocol. There is no HTTP SQL or migration endpoint. The page does not yet display database readiness.

The DB package uses built-in `node:sqlite`, tested on Node 22.16.0 / SQLite 3.49.1 with @types/node 22.18.6. **The API is experimental on this Node version** and emits its warning; Node 24 is not yet verified. See [ADR-009](docs/decisions/ADR-009-node-sqlite.md). Six business tables and append-only event guards exist; permission enforcement, expiry checks, state transitions/CAS and event production arrive in later tasks. Artifact path/digest constraints do not verify actual file contents.

`pnpm test:e2e` does not exist yet. State/audit transactions arrive in M0-04, the deterministic Mock demo in M0-05 and CI in M0-06. No model keys are needed for M0. No project import, task execution, model integration or formal delivery report is available yet.

## Architecture and evidence

Read [AGENTS.md](AGENTS.md), the [implementation plan](docs/plan/AI_Engineering_OS_实施开发方案_v1.0.md), [master prompt](docs/plan/CODEX_MASTER_PROMPT.md), [M0 task plan](docs/M0_TASK_PLAN.md) and [decisions](docs/decisions/ADR-001-local-first.md). See [M0-01 evidence](docs/evidence/M0-01.md), [M0-02 evidence](docs/evidence/M0-02.md), [the visual redesign](docs/evidence/M0-02-UI.md) and [M0-03 evidence](docs/evidence/M0-03.md) for actual results. The current test suite passes 209 tests.

Domain stays independent of infrastructure. ModelProviderAdapter and AgentRuntimeAdapter remain separate. Server rules own state, permissions, verification facts and formal Lead reports. Future services bind only to 127.0.0.1. No automatic merge, deployment or production actions.
