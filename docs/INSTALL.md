# Local installation / 本地安装与故障定位

M0-06 reproduction guide; local Node 22.16.0/24.23.0 checks passed on macOS arm64. Remote Ubuntu26.04.1/macOS15.8.2 × Node22.16.0/24.22.3 checks also passed with647 tests; see M0-06 evidence. The repository contains a **simulated** workflow. Real model, Shell, project import and formal Owner reports are not implemented.

M0-06 本地 macOS arm64 / Node 22.16.0、24.23.0 已复验，远端 Ubuntu26.04.1/macOS15.8.2 × Node22.16.0/24.22.3 的647项测试等检查也已通过。当前仅有**模拟**研发闭环，不包含真实模型、Shell、项目导入或正式 Owner 报告。

## Prerequisites / 环境

- Node 24.x is the target; Node 22.16+ in the 22.x line is compatible with a warning. Only actually observed versions/platforms may be marked verified in the task evidence.
- pnpm **10.26.2**, Git and a modern browser. Provision missing tools only after approval; do not overwrite system Node or silently download pnpm.
- 所有安装、外网访问、显式迁移按实施方案 §7.3 获得本批次批准；依赖生命周期脚本保持禁用。Node 22 的 node:sqlite 实验警告不是测试通过证明，不能隐藏。
- No model keys, Docker or browser download is required for the current offline test suite. macOS/Linux are CI targets; Windows/WSL2 remain unverified until observed.

## First run / 首次启动

From a reviewed source checkout with its package.json and lockfile, after installation approval:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm env:check
```

Review the existing migrations and obtain approval for the target local database before running:

```sh
pnpm db:migrate
pnpm dev
```

Open http://127.0.0.1:3000 and select 模拟研发. Enter a goal, run 正常模拟, and inspect the committed stages, events and simulated report. Failed verification and stopped runs must not publish a successful report. Restart dev and select the saved history; it must remain queryable.

打开 http://127.0.0.1:3000 的“模拟研发”，输入目标并观察状态、事件与模拟报告。失败或取消不得发布成功报告；重启后历史可查。默认库为本仓库 data/ai-engineering-os.db；不自动迁移、不接受仓库范围外路径。使用准确的 127.0.0.1，localhost 别名和公网绑定会被拒绝。

Root dev/start reads an optional .env; exported values take precedence. Copy .env.example only when customization is needed, and keep .env untracked. Ctrl+C closes both services started by this launcher. Backend/shared package source changes require a restart; Vite updates frontend source automatically.

## Checks / 检查

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm build
```

Lint first builds public Workspace declarations so it also works immediately after a clean install. Tests use no external model calls. Restricted runners need permission to bind/connect to loopback. Coverage reports include unexecuted source files; global source thresholds are 80% lines/statements/functions and 75% branches. Domain state rules, DB paths, local HTTP boundary and Mock Runtime each require 90% lines/statements/functions and 85% branches. Vitest checks the critical glob groups in addition to the global thresholds, which include those files. The all-files report records overall measured percentages.

覆盖率只是补充门槛，不替代权限、CAS、路径、报告、取消和恢复的负向用例。报告保存在被忽略的 coverage/；未运行覆盖率命令时不得声称其通过。pnpm test:e2e 尚未实现；下列验收脚本是实际 HTTP/进程验收，不冒充浏览器自动化。

## Isolated launcher acceptance / 隔离启动验收

After build, and approval for this invocation's newly created test database/migrations:

```sh
pnpm verify:local dev
pnpm verify:local preview
```

Each invocation selects two free loopback ports and a new data/m0-06-UUID/smoke.db. It applies existing migrations to that new file only, verifies a repeated migration, starts the actual dev/preview launcher, and asserts health/proxy/page responses, simulated success/failure/cancel, report bytes/SHA-256, SSE replay, rejected report/Origin requests and history after a real restart. It stops only its own launcher and retains result.json/startup.log and the database. It does not use or modify the default database or stop the user's existing workspace. Review retained evidence under the printed database path; do not delete it without approval.

脚本仅为本项目开发验收工具，不是 M1 的任意命令执行器。dev 模式包含实际后端编译，preview 使用已有 build；HTTP 页面断言不能替代浏览器视觉验收。该任务中已有工作台可继续运行，隔离验收不会占用其 3000/3100 端口。

## Troubleshooting / 故障定位

| Symptom / 现象                   | Action / 处理                                                                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Unsupported Node or pnpm         | Read env:check; provision the pinned tool with approval. Do not disable engine-strict.                                                     |
| Frozen lockfile mismatch         | Check branch/source/lockfile consistency. Do not silently regenerate the lockfile on CI.                                                   |
| Offline install missing packages | Cache reuse is not a clean installation proof. Request a bounded online install; preserve --ignore-scripts.                                |
| Port is busy                     | Stop your own prior launcher or use distinct WEB_PORT/API_PORT. Do not kill unknown processes.                                             |
| Local request rejected / 403     | Use exact 127.0.0.1 and the same-origin Web proxy. Do not weaken Host/Origin guards.                                                       |
| Mock service not ready / 503     | Check /api/health/database; review and explicitly approve missing migrations. Starting the service does not initialize a missing database. |
| Changed migration checksum       | Keep the database and history; investigate the source version. Never edit an applied migration or use reset/down.                          |
| node:sqlite ExperimentalWarning  | Record Node/SQLite versions; retain the warning and DB contract tests. It is not a silent stable-production guarantee.                     |
| Coverage below threshold         | Read uncovered paths, add meaningful tests or report the gap. Do not hide files or lower thresholds just to pass.                          |
| CI is not visible                | Local commits do not trigger remote CI. Push/PR authorization and observed job URLs are required before claiming remote success.           |

## Verification status / 验证状态

See the M0-06 task/evidence for actual commands and exit codes. A new directory with an empty store on this host is distinct from a new operating system. A workflow file alone is distinct from observed Linux/macOS jobs and a rejected failing PR. The required M0 evidence has now been observed and recorded; M1 has not started. Later changes still need their own actual verification.
