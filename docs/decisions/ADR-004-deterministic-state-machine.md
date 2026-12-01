# ADR-004：服务端确定性状态机与审计

日期：2026-11-30。状态：架构确定，M0-04 实施；当前未实现状态转换服务。

## 决策

domain 定义显式 Run/Task 状态与转换约束；orchestration 接收受信 actor 和 expectedVersion，经服务端权限、门禁、预算校验后调用 Repository Port。DB 以 CAS 和事务完成快照更新、seq 分配和 append-only 事件写入。Runtime 的文本/事件只是输入，不能直接更新状态或验收结果。事务提交后才能发 SSE，重连读取持久事件。

转换表见 M0_TASK_PLAN.md。方案 §5.2 未完整枚举 Task 的取消终态，补充 CANCELLED 与已提及的 BLOCKED/FAILED，并禁止终态改写；这是恢复与取消要求的显式细化。暂不增加 CANCELING 状态：先记录 cancellation_requested 并阻断新工作，实际停止确认后才写 CANCELLED。审批、阻塞、暂停的恢复只能回到服务端保存且重新校验的安全状态，不能接受客户端任意指定状态。

## 替代、影响、验证与回退

LLM 决定状态、前端直接更新或“最后写入获胜”都会丢失确定性/证据，因此拒绝。M0 固定 Mock 顺序不等于 M2 通用 DAG。M0-04 必须测非法边、终态、版本冲突、事务失败无半写、唯一 seq；M0-05 测 Mock 停止与故障，真实子进程/未知副作用恢复留到 M1。拒绝历史事件就地编辑；回退应用逻辑时保留审计证据。
