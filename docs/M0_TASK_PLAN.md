# M0 任务计划与架构确认

日期：2026-11-30；2026-12-02 更新（Asia/Shanghai）。依据：`AGENTS.md`、`docs/plan/AI_Engineering_OS_实施开发方案_v1.0.md` 全文、`docs/plan/CODEX_MASTER_PROMPT.md` 全文。

## 当前范围与事实

- 最新任务：**M0-06**，本地实现及 Node 22.16.0/独立 Node 24.23.0 复验通过：640 项测试、覆盖率、空缓存安装、dev/preview 真实重启验收。远端 Linux/macOS 矩阵和错误 PR 尚未获发表授权，结果为 PARTIAL；M0 整体未验收，不开始 M1。M0-05 已提交 b4b93b6，M0-04 为 0397477，M0-01～03 基线为 b6778bc。详见 docs/tasks/M0-06.md、docs/evidence/M0-06.md。
- 首次 M0-01 开始时：分支 `main`，HEAD `0c7d7a1`；只有 `.gitignore` 已跟踪。`AGENTS.md`、使用说明及 `docs/plan/` 是用户已有的未跟踪资料，保留原文，不代为提交。
- 工作分支：`codex/m0-01-foundation`。Owner 于 2026-12-01 要求每次任务完成后提交代码：先核对变更与验收结果，再创建本地 Git commit 并报告 SHA；不自动合并或推送。先补交已验收的 M0-01～03 基线，再按任务分别提交。
- 实测环境：macOS / Darwin arm64；Node `22.16.0`；npm `10.9.2`；pnpm `10.26.2`；Corepack `0.32.0`；Git `2.50.1 (Apple Git-155)`。
- 本机没有 Node 24。Node 24 为目标环境；M0-01 暂兼容 Node 22.16+，由 doctor 输出提示，不能据此声称 Node 24 已验证。Node 25 不列入本次支持范围。
- 开始时没有 `package.json`、锁文件、应用、数据库或测试。现有 pnpm 缓存不是一次干净安装的证据。
- 安装依赖、联网、迁移、删除等按实施方案 §7.3 的 L2 规则单独批准；生命周期脚本默认关闭。日常本地源码检查、测试、构建在本次初始化授权范围内。

## 目标结构与依赖方向

这是**逐项落地的目标**，不表示目录或能力已经实现。M0-01 只创建工具链和 `packages/tooling` 环境检查工具；没有为了凑结构而创建空包。

```text
apps/web                 React + Vite（M0-02）
apps/server              NestJS composition root、HTTP + SSE（M0-02）
packages/tooling         内部开发环境诊断（M0-01，不进入应用运行依赖）
packages/domain          纯领域类型、Port、转换规则（M0-04/05）
packages/shared          浏览器安全的 DTO/schema（M0-02 起按需）
packages/db              SQLite、迁移、Repository Port 实现（M0-03）
packages/orchestration   状态转换事务、系统门禁（M0-04/05）
packages/agent-runtimes  Mock AgentRuntimeAdapter（M0-05）
packages/runtime         受限工程工具（M1，不提前创建）
packages/model-providers 模型调用实现（M1，不提前创建）
packages/verification    真实命令验收（M1，不提前创建）
packages/tracing         后续专用审计/脱敏模块，M0 审计随 DB 实现
packages/memory          M1/M2 按阶段启用
packages/evaluation      M1/M2 按阶段启用
docs/decisions           ADR-001～012
docs/evidence            实际检查记录
```

| 模块            | 可以依赖                                                  | 禁止依赖/行为                                                                |
| --------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------- |
| domain          | TypeScript 标准类型、本包纯代码                           | NestJS、SQLite、Node IO、厂商 SDK、具体适配器                                |
| shared          | 浏览器安全的 schema；domain 的公开类型                    | Node IO、DB、密钥、服务端内部代码                                            |
| orchestration   | domain 的 Port；纯 domain/shared                          | 厂商 SDK、具体 DB/Runtime/Provider；直接 Shell                               |
| db              | domain/shared、选定 SQLite 驱动                           | orchestration、Web、厂商 SDK；绕过事务改状态                                 |
| runtime         | domain/shared、受控 OS 工具                               | 编排反向依赖、模型输出的任意 Shell、直接发正式报告                           |
| agent-runtimes  | domain/shared；必要时受控 runtime；版本固定的 Runtime SDK | orchestration、直接写 DB、直接发正式报告；依赖某个 ModelProviderAdapter 实现 |
| model-providers | domain/shared、版本固定的模型 SDK                         | AgentRuntimeAdapter 实现、编排/DB、工作区工具权限                            |
| server          | 组合上述实现并注入 Port                                   | 信任请求体中的 role/actor；把前端字段直接写成状态                            |
| web             | shared、HTTP/SSE                                          | DB、服务器文件系统、密钥、服务端包                                           |

M0-01 配置 ESLint 限制核心包之间的错误导入；后续每次新增包时，必须注册其允许依赖、公开入口和契约测试。TypeScript strict、禁止跨包相对路径导入。SSE 为首版事件通道，HTTP POST 为控制通道。

## 首批 SQLite 迁移（M0-03，已本地验收）

默认库位于被忽略的 `data/` 下。M0-03 已核对官方文档/安装类型并使用内置 node:sqlite，不新增第三方驱动；Drizzle 暂缓，决策与实验状态见 ADR-009。Node 22.16.0 / SQLite 3.49.1 本地实测，Node 24 尚未验证。获批后对新建默认库应用迁移 1、2，重复执行无新增版本；表中约束已经实现，动作级业务校验由后续任务承担。

| 表                | 首批字段与约束                                                                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| schema_migrations | version PK、checksum、applied_at；迁移有序、校验和一致、重复执行无改动                                                                                   |
| projects          | id PK、name、root_path、base_ref、created_at、updated_at；M0 仅测试数据，不实现真实导入授权                                                              |
| runs              | id PK、project_id FK、goal、status、budget_json、version、created_at、updated_at；version 非负                                                           |
| tasks             | id PK、run_id FK、assignee_id（M0 可空）、status、version、lease_expires_at、retry_count、created_at、updated_at；索引 (run_id,status)、lease_expires_at |
| workflow_events   | id PK、run_id FK、task_id nullable、seq、type、actor_json、payload_json、aggregate_version、created_at；UNIQUE(run_id,seq)；触发器拒绝 UPDATE/DELETE     |
| approvals         | id PK、run_id FK、action、decision、decided_by、expires_at、created_at、updated_at；批准绑定动作摘要、过期不可复用                                       |
| artifacts         | id PK、run_id FK、task_id nullable、kind、path、sha256、metadata_json、created_at、updated_at；path 只能是工件根目录内的相对路径                         |

`workflow_events` 是实施方案中 events 的规范物理表名，不另建重复 `events` 表。不可变事件只有 created_at，无可变 updated_at；这是对“所有表创建/更新时间”与 append-only 冲突的明确取舍，见 ADR-003/004。迁移禁止破坏式 down，回滚采用新临时库或另行批准的数据恢复。建表、外键、索引、CHECK、审计不可变、失败事务均需真实 SQLite 集成测试。

M0-04 将行版本 CAS 更新与事件 seq 分配放在同一写事务；同一版本只有一个成功者，冲突返回 409；事务失败不留快照/事件半写。SSE 只在提交后发出，断线按 seq 从 DB 补拉。M0-05 的模拟报告保存为 `artifacts.kind=mock_report`，不是 M1 的真实 `run_reports`。providers/agent_profiles/task_edges/tool_executions/run_reports/model_usage/project_decisions 按后续实际任务新增，不提前铺表。

## Run/Task 状态转换（M0-04）

下表是首版显式白名单。未列出的边一律拒绝；状态名称来自方案 §5，Task 的 BLOCKED/FAILED/CANCELLED 终态补全及恢复规则见 ADR-004。每次动作校验服务端 actor、expectedVersion、前置条件，并原子追加事件。请求体中的角色、自然语言“已完成”、前端缓存不能作为授权/验收依据。

| Run 来源                                     | 可到达                          | 服务端条件                                                                           |
| -------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------ |
| CREATED                                      | PLANNING                        | Owner 发起，本次需求已持久化                                                         |
| PLANNING                                     | READY                           | 拆分结果通过结构校验                                                                 |
| READY                                        | RUNNING                         | 任务已就绪，无待决审批                                                               |
| RUNNING                                      | VERIFYING                       | 必须任务已提交；M0 明确标记 simulated                                                |
| VERIFYING                                    | LEAD_REVIEW                     | 门禁证据齐备；模拟证据不冒充真实命令                                                 |
| VERIFYING/LEAD_REVIEW                        | RUNNING                         | Lead/System 显式 rework，存在需返工 Task、可信安全重试、原因与无待决审批；见 ADR-010 |
| LEAD_REVIEW                                  | COMPLETED                       | 系统门禁 + Lead 评审通过；M0 完成仅指模拟流程                                        |
| PLANNING/READY/RUNNING/VERIFYING/LEAD_REVIEW | WAITING_APPROVAL/BLOCKED/PAUSED | 分别是待决批准、不可自动恢复的阻塞、安全停稳；有副作用时不能立即宣称已暂停           |
| WAITING_APPROVAL/BLOCKED/PAUSED              | 已记录的安全恢复状态            | 审批/人工处理完成；绑定原动作和版本，重启不得盲目重放                                |
| 任意非终态                                   | FAILED                          | 系统确认不可重试错误/超限，记录证据                                                  |
| 任意非终态                                   | CANCELLED                       | Owner 请求且服务端确认活动执行已安全停止/无副作用                                    |
| COMPLETED/FAILED/CANCELLED                   | 无                              | 终态不可改写，重试创建新 Run                                                         |

| Task 来源                 | 可到达           | 服务端条件                                 |
| ------------------------- | ---------------- | ------------------------------------------ |
| PENDING                   | QUEUED           | 前置任务满足，M0 固定顺序，M2 才做通用 DAG |
| QUEUED                    | CLAIMED          | CAS + 有效租约，同一 Task 至多一个持有人   |
| CLAIMED                   | RUNNING          | 持有人匹配且租约有效                       |
| RUNNING                   | SUBMITTED        | 接受提交但不代表已验收                     |
| SUBMITTED                 | VERIFYING        | 系统触发证据检查                           |
| VERIFYING                 | ACCEPTED         | 客观门禁 + Lead 评审通过，Mock 仅模拟通过  |
| RUNNING/VERIFYING         | NEEDS_REWORK     | 可返工失败，附证据                         |
| NEEDS_REWORK              | QUEUED           | 未超重试预算                               |
| RUNNING                   | WAITING_APPROVAL | 工具动作尚未执行、审批请求已保存           |
| WAITING_APPROVAL          | RUNNING          | 批准未过期且动作/租约/版本匹配             |
| 任意非终态                | BLOCKED/FAILED   | 未知副作用、权限拒绝或重试超限；原因分型   |
| BLOCKED                   | QUEUED           | Owner 处理，明确安全重试且未超限           |
| CLAIMED                   | QUEUED           | 租约过期且确认未开始副作用；否则 BLOCKED   |
| 任意非终态                | CANCELLED        | 安全停止已确认，与 Run 取消一致            |
| ACCEPTED/FAILED/CANCELLED | 无               | 终态不可改写                               |

取消请求先保存 `cancellation_requested` 事件并阻断新任务，保持当前活动状态，收到停止结果才落 CANCELLED；不得用 UI 点击直接宣告取消。涉及真实子进程的取消/重启恢复在 M1 验证；M0-05 只验证确定性 Mock。

## M0-01 — Monorepo 与可运行工具链（已完成本地验收）

- **Goal / DoD**：精确固定 pnpm 和开发依赖；strict TS；真实执行 lint/typecheck/test/build；环境诊断能拒绝不支持的 Node/pnpm，输出不包含密钥；保留用户原有资料。
- **改动文件**：根 package.json、pnpm-workspace.yaml、pnpm-lock.yaml（批准安装后）、tsconfig.base.json、ESLint/Prettier/Vitest 配置、.npmrc、.gitignore、README 双语、packages/tooling/\*\*、本计划、ADR、证据报告。
- **先定义的验收**：`pnpm install --ignore-scripts`；随后 `pnpm install --offline --frozen-lockfile --ignore-scripts` 验证缓存重装路径；`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build`、`pnpm env:check`。安装命令均需 L2 批准。环境规则覆盖支持/拒绝、最低版本、预发布、伪造/缺失版本；测试不能配置 passWithNoTests。env:check 避免与 pnpm 内置 doctor 命令重名。
- **风险**：安装需联网或缓存；Node 24 尚不可用；精确包版本在安装前核验，不能宣称无安全漏洞；配置规则尚不替代未来服务端安全测试。
- **回滚**：保留用户原始文件；按变更清单回退本次新增源码/配置以及 .gitignore 增量。删除生成目录前另行批准，不使用 reset --hard/clean。
- **状态**：本机 Node 22.16.0 与新目录离线冻结安装验收通过：lint/typecheck/test/build/env:check 均退出 0，41 项测试通过。Node 24、全新操作系统与 CI 未验证。以 docs/evidence/M0-01.md 的真实记录为准；M0 整体未完成。

## M0-02 — API/Web 健康切片（本次已完成本地验收）

- **Goal / DoD**：NestJS GET /health 返回真实在线状态和版本；React 显示 API 在线/离线与版本，断线不能保持旧成功状态；两端只监听 127.0.0.1。
- **文件**：apps/server/**、apps/web/**、按需 shared DTO、根 scripts.dev；新增依赖前核验官方文档/安装类型并锁版本。
- **验收命令**：保留四项检查；增加真实 `pnpm dev`；本地 GET /health 断言、API 下线 UI 测试、Host/CORS 负向测试；浏览器检查真实连接。新增脚本实现后才在 README 标记可用。
- **风险**：端口占用、跨源策略、本地服务遭恶意网页访问。Vite 代理 + 严格来源策略，不做真实文件/模型工具 API。
- **回滚**：停止进程，回退此任务的应用和依赖改动；不影响 M0-01 工具链。
- **状态**：121 项测试及 lint/typecheck/build 通过，真实浏览器在线/下线/恢复、loopback 监听、非法 Host/Origin 拒绝、端口冲突与进程收尾已验证；证据见 docs/evidence/M0-02.md。Node 24/全新 OS/CI 未验证。

## M0-03 — SQLite 基础持久化（已完成本地验收）

- **Goal / DoD**：上述初始表在新临时数据库从 0 创建，重复迁移无损，重开连接仍能读取；迁移校验和漂移明确失败。
- **文件**：packages/db/\*\*、服务端 DB 组合配置、.env.example、根 scripts.db:migrate。
- **验收命令**：四项检查 + 本任务新增的 `pnpm db:migrate`；临时库迁移/重跑/回滚事务/外键/事件不可变/重开连接测试。对用户库执行迁移需批准。
- **风险**：驱动兼容 Node 22/24、native 构建、误操作用户数据库；先查 SDK/types，使用临时库，不擅自切换环境或降低约束。
- **回滚**：回退应用变更；保留用户 DB，不删除、不运行破坏式 down。
- **状态**：新增 packages/db、显式 CLI、只读 GET /health/database；所有四项检查退出 0，209 项测试通过。默认库首次 appliedVersions=[1,2]、再次=[]，主库摘要一致；实际 API 与 Web 代理返回 ready。六张业务表无演示数据。Node 24/其他 OS/CI 未验证，实验驱动与文件系统竞态限制见 ADR-009、docs/evidence/M0-03.md。

## M0-04 — 状态机、乐观锁与审计（已完成本地验收）

- **Goal / DoD**：显式状态白名单；非法转换清晰拒绝；CAS 事务至多一个赢家；状态与审计同生共死；seq 单调唯一。
- **文件**：packages/domain/**、packages/orchestration/**、db Repository 实现、server 路由/错误映射；必要的新迁移。
- **验收命令**：四项检查；真实 SQLite 并发/竞争集成测试；非法边、终态改写、重复动作、角色伪造、事务失败、超期租约测试；所有拒绝均有明确错误且无半写。
- **风险**：SQLite 单写者、恢复边误放行、客户端伪造 actor；服务端受信上下文，不接收任意 setStatus。
- **回滚**：回退代码，保留事件；必要时前向迁移，禁止修改历史事件。
- **实现**：domain/orchestration 独立内部包，db 的同步 WorkflowStore Port；迁移 3 追加 Run 恢复/取消字段和 requestId 唯一索引。固定服务端 Owner 的有限 HTTP 动作，400/403/404/409/503 错误映射；没有创建 Run、Task 写入口或正式报告。
- **边界**：验证/安全停止/恢复事实默认拒绝；测试注入的 simulated 门禁不等于真实执行。审批创建/决定、自动调度/恢复、完整执行预算、SSE、Mock 和真实 Runtime 尚未实现。

## M0-05 — 明确标识的 Mock Runtime 闭环（已完成本地验收）

- **Goal / DoD**：固定场景从需求到模拟报告在 UI 可见，事件真实入库、重启可查；故障注入阻断成功。Mock 与运行时 Port 契约一致，Provider Port 保持独立。
- **文件**：packages/agent-runtimes/src/mock/\*\*、domain Runtime Port、orchestration Mock 流程、server HTTP/SSE、web 时间线/模拟报告。
- **验收命令**：四项检查；离线 Runtime 契约测试（事件、取消、故障）；API/SQLite 重启持久性测试；序号断线补拉无重复；Worker 不能提交正式报告的服务端拒绝测试；本地浏览器演示。未新增第三方包或浏览器依赖。
- **风险**：把模拟测试误称真实验收；UI 和 artifact 明示 simulated，不伪造命令 exit code；Mock 无 Shell、无模型、无真实工作区写操作。M1 才做真实 LeadGate 与工具证据。
- **回滚**：禁用 Mock 启动入口，保留既有事件/工件，回退本任务代码。
- **状态**：lint/typecheck/test/build 退出 0，636 项测试/23 个文件通过。默认库迁移 4 后重跑无新增；浏览器成功 22 条事件、验证失败 19 条、停止 6 条，全部保留。模拟报告真实内联存储并校验导出字节摘要；375/690/1600 CSS 像素无横向溢出。独立包契约、SQLite/HTTP 重启、并发驱动、越权拒绝与 SSE 补拉均已验证，见 docs/evidence/M0-05.md。Node 24、全新环境和远端 CI 仍未验证。

## M0-06 — CI、覆盖与干净安装文档（进行中，未验收）

- **Goal / DoD**：Linux/macOS matrix 同样执行冻结安装、lint/typecheck/test/build；关键负向用例纳入 CI；新环境可按双语说明启动。必须实际观察远端 CI 后才声称 CI 通过。
- **文件**：.github/workflows/ci.yml、README 双语、测试覆盖配置、安装/故障说明和 M0 验收记录。
- **验收命令**：完整四项检查、经批准的干净环境冻结安装、`pnpm dev`、Mock 创建/持久/恢复完整复验；CI 失败样例在隔离分支验证，不向主分支提交故意错误。
- **风险**：远端 CI 未授权、平台可选依赖、浏览器下载；本地通过与 CI 通过分别记录；覆盖率不替代安全用例。
- **回滚**：回退 CI/文档；不降低本地质量门禁。
- **当前进展（2026-12-02）**：固定 SHA 的四格 CI、覆盖率、真实 launcher 验收和安装指南已实现。官方核验、安装与新临时库批次已获批准，本地 Node 22/24 全部正向检查退出 0，640 项测试通过，故意失败/不足覆盖均预期退出 1。新目录下载 341 包、复用 0。没有发表远端变更；远端仍运行数 0、main 未保护。先提交本地代码，再申请具体 PR/CI 验收授权，M0 状态仍为 PARTIAL。

## 当前脚本与最终验收门槛

当前 package.json 提供已实现命令：`dev`、`start`、`env:check`、`lint`、`format:check`、`typecheck`、`test`、`test:coverage`、`build`、`db:migrate`、`verify:local`。dev 构建 domain/shared/db/orchestration/agent-runtimes/server 并启动 API 与 Vite，start 在 build 后启动本地预览；服务端或包源码更改需要重启，前端由 Vite 更新。db:migrate 只在当次获批后显式执行，服务启动不自动迁移；verify:local 只在明确获批后使用新建 UUID 测试库执行现有迁移和真实进程验收，不使用默认库。`test:e2e` 尚未实现，不创建 echo 成功的占位命令。

只有干净环境安装/启动、前后端/SQLite 联通、Mock 流程 UI 可见、事件重启可查、非法转换拒绝、四项检查全部通过，才能标记 **M0 完成**。任一任务 PARTIAL 不推进下一任务。M0 未验收前不开始 M1；M1 未验收前不开始 M2。
