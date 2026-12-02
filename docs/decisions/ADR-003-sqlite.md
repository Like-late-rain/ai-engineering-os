# ADR-003：SQLite 本地持久化

日期：2026-11-30；2026-12-01 更新。状态：SQLite 基础持久化已在 M0-03 本地验收；驱动决策见 ADR-009，状态机事务与 CAS 留待 M0-04。

## 决策

M0/M1 使用 SQLite，首批 schema 与约束见 M0_TASK_PLAN.md。迁移有序、带校验和、事务执行，重复执行无破坏；外键开启、busy timeout=5000ms。M0-03 使用隔离在 packages/db 内的 node:sqlite（实验 API，Node 22.16/SQLite 3.49.1 实测），Drizzle 暂缓，依据与限制见 ADR-009。运行状态与事件同事务更新是 M0-04 要实现的要求，当前尚未提供状态更新接口。

迁移元数据使用 schema_migrations；审计物理表统一 workflow_events。普通可变表有 created_at/updated_at；不可变事件只保留 created_at，以数据库触发器拒绝 UPDATE/DELETE。此处明确协调方案 §8.1 的通用更新时间要求与 append-only 不变式，不能为更新时间原地修改事件。

## 替代、影响、验证与回退

PostgreSQL/Redis 增加初次部署成本，暂不引入。SQLite 单写者要求短事务和明确并发冲突；数据库不是权限边界，访问权限仍由服务端控制。测试使用临时库验证迁移、重跑、外键、触发器、CAS 事务以及断开/重连持久性。用户库迁移每次批准，不做破坏式 down、删除或自动修复历史；保留数据并通过后续前向迁移回退应用影响。
