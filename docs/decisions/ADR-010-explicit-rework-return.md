# ADR-010：验收失败后显式返回 Run 执行态

日期：2026-12-01。状态：M0-04 采用；不增加里程碑范围或数据库迁移。

## 问题与方案

实施方案 §5.2 要求 Task 从 VERIFYING 到 NEEDS_REWORK，再重新 QUEUED；但首版 Run 白名单未列出 VERIFYING/LEAD_REVIEW 返回 RUNNING。若继续要求新执行只能发生在父 Run RUNNING，验收阶段返工就会死锁。

新增显式 Run `rework` 动作：仅从 VERIFYING/LEAD_REVIEW 到 RUNNING，要求受信 LEAD 或 SYSTEM、原因、可信 safeToRetry、至少一个 NEEDS_REWORK/BLOCKED Task、无待决审批。先保存 Task 返工事件，再请求 Run 返回执行态；重启在两动作之间也能识别待返工状态。Run review 额外要求所有 Task 处于 VERIFYING/ACCEPTED，不能把旧 passed 事实用于存在返工 Task 的 Run。

Task 的 verify/accept/rework 允许在父 Run RUNNING/VERIFYING/LEAD_REVIEW 下处理；queue/claim/start/retry 仍须父 Run RUNNING。中止请求继续阻断这些动作。HTTP 固定 Owner 身份不能调用该 Lead/System 动作。

## 替代、影响、验证与回退

不选择在父 Run VERIFYING 时继续执行 Worker：那会掩盖 Run 实际状态。不选择接受任意恢复目标：那会绕过白名单。此变更只补全 §5.2/§4 的返工闭环，不降低角色、CAS、租约或证据门禁。

使用纯规则状态矩阵及真实 SQLite 端到端测试验证：提交→验证→返工拒绝旧 review→Run rework→有限重试→重新验证/接受。回退代码时保留事件，不修改已应用迁移。
