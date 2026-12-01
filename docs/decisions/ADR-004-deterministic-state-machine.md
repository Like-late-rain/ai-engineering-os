# ADR-004：服务端确定性状态机与审计

日期：2026-11-30；2026-12-01 更新。状态：M0-04 已实现并通过本地状态/事务测试，完整证据见 docs/evidence/M0-04.md；Mock Runtime 和真实执行门禁尚未实现。

## 决策

domain 定义显式 Run/Task 状态与转换约束；orchestration 接收受信 actor 和 expectedVersion，经服务端权限、门禁、预算校验后调用 Repository Port。DB 以 CAS 和事务完成快照更新、seq 分配和 append-only 事件写入。Runtime 的文本/事件只是输入，不能直接更新状态或验收结果。事务提交后才能发 SSE，重连读取持久事件。

M0-04 已采用同步 WorkflowStore Port：BEGIN IMMEDIATE 后读取当前快照和版本，再由纯 domain 规则决策，CAS 更新与事件追加同事务提交。seq 在事务中按 Run 分配；requestId 在 Run 内唯一，相同命令/身份重放返回原事件，复用为不同命令返回 REQUEST_CONFLICT。HTTP 版本冲突与非法转换为 409，权限拒绝 403，参数 400，缺失 404，存储不可用 503。SSE 仍留待 M0-05。

运行门禁由可信服务端 WorkflowGuards Port 提供，默认无证据即拒绝；HTTP 不接收 gate/actor/role/目标状态。M0-04 测试中的 passed/simulated 注入仅为测试夹具，不是实际验收引擎或 Runtime。已实现 maxRetries 计数约束，费用/时间/工具预算随 M1 执行层实现。

转换表见 M0_TASK_PLAN.md。方案 §5.2 未完整枚举 Task 的取消终态，补充 CANCELLED 与已提及的 BLOCKED/FAILED，并禁止终态改写；这是恢复与取消要求的显式细化。暂不增加 CANCELING 状态：先记录 cancellation_requested 并阻断新工作，实际停止确认后才写 CANCELLED。审批、阻塞、暂停的恢复只能回到服务端保存且重新校验的安全状态，不能接受客户端任意指定状态。

迁移 3 仅追加 runs.resume_status、cancellation_requested 及请求唯一索引；不改迁移 1/2 或既有事件。WAITING_APPROVAL 的绑定保存在进入该状态的事件中，恢复时核对事件 aggregateVersion、审批 ID/摘要/Run/decision/期限，Task 还需匹配有效租约。审批创建/决定入口未在本任务开放。

租约由 SYSTEM 发放，Worker 只能以匹配身份在租约内开始、提交或请求/恢复审批。过期 CLAIMED 只有确认未开始副作用且未超重试预算时可重新排队；RUNNING/未知副作用进入 BLOCKED，不自动重放。Run 取消必须先请求，系统确认安全停止且所有 Task 终态后才 CANCELLED。暂停/恢复需要可信停止/恢复事实。

失败终态也不能绕过停止确认：Task FAILED 需可信 failureConfirmed/safeToStop，Run FAILED 还需全部 Task 终态。未知副作用应 BLOCKED；不能先把父 Run 置为终态，留下无法继续清理的活动 Task。显式验收返工返回 RUNNING 的补全见 ADR-010。

HTTP 仅为单用户本地 Owner 提供 plan/pause/block/resume/request_cancel 等符合规则的动作，固定身份 local-owner；准确本地 Origin、JSON 和窄路径白名单由 API 与 Vite 双层执行。跨源预检仍只允许读方法；Web 写请求走同源代理。没有 HTTP Worker/Lead/System 身份或任意 Task 写入口，不提供 Run 创建/项目导入。Origin 规则不是登录认证：同权限本地进程仍在 OS 信任边界内；多用户/远程场景必须重设计认证。

## 替代、影响、验证与回退

LLM 决定状态、前端直接更新或“最后写入获胜”都会丢失确定性/证据，因此拒绝。M0 固定 Mock 顺序不等于 M2 通用 DAG。M0-04 必须测非法边、终态、版本冲突、事务失败无半写、唯一 seq；M0-05 测 Mock 停止与故障，真实子进程/未知副作用恢复留到 M1。拒绝历史事件就地编辑；回退应用逻辑时保留审计证据。
