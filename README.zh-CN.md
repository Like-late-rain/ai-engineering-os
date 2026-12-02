# AI Engineering OS

[English](README.md)

本地优先、模型无关的 AI 研发交付平台。**M0 已验收**：SQLite、确定性状态规则、科技风 Mock 闭环已通过本地及[Linux/macOS 四格 CI](https://github.com/Like-late-rain/ai-engineering-os/actions/runs/46879065272)。每格 647 项测试、覆盖率、构建、真实 dev/preview 重启验收均通过；[故意失败 PR](https://github.com/Like-late-rain/ai-engineering-os/pull/2)被 CI 拒绝并已关闭。[正向 PR](https://github.com/Like-late-rain/ai-engineering-os/pull/1)保留草稿，main 尚未合并。**当前仍是明确模拟流程，真实 Agent/模型/工具执行属于尚未开始的 M1。** 详见 [M0-06 证据](docs/evidence/M0-06.md)。

## 开发环境与实际命令

见[双语安装与故障定位指南](docs/INSTALL.md)。M0-06 的覆盖率与隔离启动本地检查已通过；远端四格与失败门禁已实际验收，M1 尚未开始。

目标 Node 24.x；当前也接受稳定版 Node 22.16+（限 22.x），env:check 会给出兼容提示。已在当前 macOS arm64 主机验证独立 Node 24.23.0 和新目录空缓存安装；GitHub 新运行环境 Ubuntu 26.04.1 / macOS 15.8.2 的 Node22.16.0、24.22.3 也已通过；Windows 和其他版本仍未验证。固定 pnpm 10.26.2，并需要 Git；不自动修改系统工具链。

仓库规则要求依赖安装和联网先获 Owner 批准。先审阅 package.json，批准后执行：

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm env:check
pnpm dev
```

打开[本地工作台](http://127.0.0.1:3000)，API 为 [127.0.0.1:3100/health](http://127.0.0.1:3100/health)。页面经 Vite 的固定 loopback 代理请求 `/api/health`，显示真实响应版本；失败或结构错误时清除在线状态，3 秒超时，每 5 秒复查。

两端只绑定 127.0.0.1，请使用上述准确地址；localhost 别名与公网绑定覆盖会被拒绝。可参考 `.env.example` 配置 HOST、WEB_PORT、API_PORT；根 dev/start 按需读取 `.env`，已导出的进程变量优先。端口须为 1～65535 的不同整数；占用时明确失败，不停止已有服务。Ctrl+C 同时关闭两端；任一服务意外退出也会关闭同次启动的另一个服务。

前端由 Vite 自动更新；服务端或共享包源码变更后需要重启 `pnpm dev`，暂未实现后端 watch 模式。

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm build
pnpm start
```

`pnpm start` 使用现有构建启动**本地预览**，沿用相同 loopback 端口与代理；请先停止 dev。它不是部署命令。测试包含真实 localhost HTTP 请求，不调用外部模型；受限执行环境需允许 loopback socket。

锁文件生成后的后续安装使用 `pnpm install --frozen-lockfile --ignore-scripts`。如缺少指定 pnpm，应先批准其准备步骤，不静默下载或全局安装。`.npmrc` 默认禁用依赖生命周期脚本，缓存保存在本仓库被忽略的 `.pnpm-store/`。安装时禁用额外 audit 联网，不代表已通过漏洞审计。

| 命令              | 当前实际作用                                                         |
| ----------------- | -------------------------------------------------------------------- |
| pnpm env:check    | 构建并运行本地环境检查，版本不兼容时退出 1                           |
| pnpm lint         | 先构建内部公共类型，再执行 ESLint/Prettier                           |
| pnpm format:check | 只检查格式，保留用户原始方案文件                                     |
| pnpm typecheck    | 检查源码、测试、Vite/Vitest 配置与启动器                             |
| pnpm test         | 离线单元、组件与真实 HTTP 测试；无测试时失败                         |
| pnpm build        | 编译共享包、NestJS 服务端与 React 页面                               |
| pnpm dev          | 构建 domain/shared/db/orchestration/agent-runtimes/server 并启动两端 |
| pnpm start        | build 后启动本地预览，不用于部署                                     |
| pnpm db:migrate   | 经当次批准后，显式迁移仓库 data/ 内的 SQLite                         |

使用 `env:check` 避开 pnpm 自带的 `doctor` 命令。`pnpm test:coverage` 使用 V8 生成 coverage/ 报告并执行门槛；build 后、获批新临时库迁移时，`pnpm verify:local dev` 和 `pnpm verify:local preview` 验证真实启动器、HTTP/代理、模拟流程和重启，不使用默认库或原端口。它们不等同浏览器自动化。目前没有 `test:e2e` 脚本；Linux/macOS 矩阵与失败门禁已实际观察通过；没有配置分支保护强制合并限制。M0 不需要真实模型密钥；当前没有项目导入、真实 Agent/模型执行或正式 Owner 交付报告。

## 本地 SQLite 初始化

每批迁移都需要 Owner 单独批准。审阅嵌入式迁移并获批后执行：

```sh
pnpm db:migrate
```

默认 `DATABASE_URL=file:./data/ai-engineering-os.db`，只接受本仓库 `data/` 内的相对 SQLite 路径。命令读取根 `.env`，已导出的变量优先；所有待执行迁移在一个事务内提交，重复执行不改写迁移历史或业务行。拒绝非本项目库、历史校验和变化、链接与范围外路径；不提供破坏式 down/reset。已应用的迁移不得修改，后续变更使用新版本前向迁移。

`GET /health/database` 就绪返回 200、`status: ready`、`schemaVersion`、`sqliteVersion`；未就绪返回 503 与 `not_initialized`、`migration_required` 或经脱敏的 `unavailable` 错误码。Web 代理 `/api/health/database` 也可访问。读取不初始化缺失的数据库或自动迁移，SQLite 可能维护 WAL/SHM 辅助文件；原 `/health` 保持 API 连接协议。没有 HTTP 任意 SQL 或迁移入口，当前页面尚未展示数据库就绪状态。

数据库使用内置 `node:sqlite`，实测 Node 22.16.0 / SQLite 3.49.1 / @types/node 22.18.6。**Node 22.16.0 的 API 仍为实验状态**，保留实际警告；Node 24.23.0 / SQLite 3.54.1 也已本地复验，其 SQLite API 为候选发布状态，不作稳定生产保证，详见 [ADR-009](docs/decisions/ADR-009-node-sqlite.md)。schema 4 具备六张基础业务表、新增 mock_runs、事件不可改写触发器，以及 Run 控制字段与请求唯一索引。M0-05 已校验实际内联报告字节；通用工件路径和摘要约束不代表已校验磁盘文件内容。

## 状态与审计基础

domain 定义显式动作与角色；orchestration 只依赖领域 Port。SQLite 写事务内核对 expectedVersion，并将快照和事件一并提交。requestId 在 Run 内唯一，相同命令与身份重放返回原事件，换命令复用则返回 409。事件按 afterSeq 分页，limit 为 1～200。取消先保存请求并阻断新工作，系统确认安全停止且 Task 均终态后才标记 CANCELLED；超期或未知副作用不会盲目重放。验收失败后的显式 Run 返工路径见 [ADR-010](docs/decisions/ADR-010-explicit-rework-return.md)。

API 提供 GET /runs/:id、/runs/:id/tasks、/runs/:id/events 和 POST /runs/:id/actions；Web 代理前加 /api。POST 只接受 action、expectedVersion、requestId 与可选 reason。写请求走 Web 同源代理，两层都要求准确本地 Origin、JSON 和窄路径白名单；跨源预检仍只允许读方法。HTTP 身份固定为服务端 local-owner，不能自称 Lead/System/Worker 或提交“验收通过”字段。Owner 可按前置条件执行 plan、pause、block、resume、request_cancel；停止、恢复、验收事实默认拒绝，测试中的模拟通过不代表实际验收引擎已接入。

这些通用工作流接口查询已有 Run；新 Run 只能通过下述专用模拟入口创建，尚无项目导入或通用 Task 写入口。这是本机单用户信任模型，不是防范其他本地进程的登录认证。已校验审批绑定/有效期与重试次数；审批创建/决定界面、自动调度/恢复、完整执行预算和真实验收引擎仍在后续范围。M0-05 已提供 Mock 执行与 SSE；真实 Agent、命令验收和正式 Owner 报告仍未实现。

## 模拟研发闭环（M0-05）

获批迁移到 schema 4 后，打开 **模拟研发**：输入需求并选择正常模拟、开发中断、验证未通过或越权报告被拒。相连阶段和事件时间线只反映服务端已保存状态；可停止模拟、通过 URL 重新打开 Run、查看最近 20 次历史。每个服务最多同时驱动 4 次模拟、保持 4 条 SSE 连接。

独立的 AgentRuntimeAdapter 由 agent-runtimes/mock 实现，编排只使用 domain Port。流程固定一个模拟 Task，不调用模型、Shell，不导入项目或修改文件。固定规则检查明确记录 commandsExecuted=[]、命令退出码为 null。仅内部可信 Lead 能准备模拟报告，Run 完成后才发布；这不代表真实代码交付，也不是正式 Owner 报告。

API 前缀为 /mock-runs（Web 代理加 /api）：POST 创建只接收 goal、scenario、requestId；GET 历史；GET /:id 详情；POST /:id/cancel 只接收 expectedVersion、requestId；GET /:id/stream；GET /:id/report。写请求沿用准确同源 Origin + JSON 边界；POST /:id/report 拒绝本地 Owner，客户端不能自称 Lead/Worker。SSE 通过 afterSeq/Last-Event-ID 补拉已提交事件，不重放副作用，连接关闭释放资源。

模拟报告为 artifacts.kind=mock_report，内容保存于 SQLite 内联 JSON；保存、读取和导出校验实际内容的 SHA-256。相对路径是导出名称，不声称磁盘已有文件；M1 文件工件仍待实现，见 [ADR-011](docs/decisions/ADR-011-mock-runtime-and-inline-report.md)。完成历史重启可查；安全关闭或驱动租约过期时将未完成执行识别为中断，不自动重跑。回退源码时保留数据库和事件。

## 架构与证据

开发前阅读 [AGENTS.md](AGENTS.md)、[完整实施方案](docs/plan/AI_Engineering_OS_实施开发方案_v1.0.md)、[主提示词](docs/plan/CODEX_MASTER_PROMPT.md)、[M0 任务计划](docs/M0_TASK_PLAN.md)与 [ADR](docs/decisions/ADR-001-local-first.md)。实际记录见 [M0-01](docs/evidence/M0-01.md)、[M0-02](docs/evidence/M0-02.md)、[画布重设计](docs/evidence/M0-02-UI.md)、[M0-03](docs/evidence/M0-03.md)、[M0-04](docs/evidence/M0-04.md)与 [M0-05](docs/evidence/M0-05.md)，保留失败修复历史。每个任务验收后复核并创建本地提交；推送和合并另行授权。

domain 不依赖基础设施；ModelProviderAdapter 与 AgentRuntimeAdapter 独立。状态、权限、验证事实和正式 Lead 报告由服务端控制。未来服务只绑定 127.0.0.1；合并、部署和生产动作不自动执行。
