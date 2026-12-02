# ADR-009：M0-03 使用 Node 内置 SQLite 与显式迁移

日期：2026-12-01。状态：采用，M0-03 本地验收通过；仅限当前受检环境，不是稳定生产承诺。

## 决策 / 原因

本机 Node 22.16.0 已能加载 node:sqlite，实测 SQLite 3.49.1。使用 DatabaseSync 的基础 exec/prepare/get/all/run/close 与只读选项，不增加 native npm 安装脚本；通过 packages/db 隔离驱动，公开接口只暴露受范围限制的迁移与就绪检查，不向 domain/Web 泄漏 SQLite 类型。

SQL 迁移按版本嵌入源码，事务内校验账本及 checksum 后执行，API 不自动迁移。本次获 Owner 明确批准后，在原先不存在的 data/ai-engineering-os.db 应用迁移 1、2；六张业务表保持空表。未来迁移仍属方案 §7.3 L2，需各次批准。默认文件被 Git 忽略，拒绝未知数据库和范围外路径。

## 替代与权衡

Drizzle 为方案建议而非强制要求，当前表结构与事务验证不需要 ORM，延后引入不会改变 SQLite 约束或领域 Port；未来需要 ORM 时新增版本化契约测试。better-sqlite3 需要额外 native 包/安装步骤；sql.js 引入 WASM 文件持久化管理；当前均非最小切片。

node:sqlite 在实际 Node 22.16 仍明确输出 ExperimentalWarning，不能当作稳定生产集成；接受其作为本地 M0 基线的限制，记录精确 Node/SQLite/@types 版本并保留驱动/迁移契约测试。Node 24 未实测，不静默安装系统运行时。若测试发现不兼容，停下并记录替代方案，不靠 Mock 掩盖。

## 验证 / 回退

先核对安装类型和目标版本官方文档，再在临时数据库验证 DDL/外键/回滚/审计/重复迁移/重新连接，最后对获准的新本地库运行 CLI 并从真实 HTTP 只读接口查询。迁移之外不增加状态机或任务执行。回退保留数据，以前向修复迁移代替破坏式 down；不修改已经应用的 SQL。

已核验 [Node 22.16 SQLite API](https://nodejs.org/download/release/v22.16.0/docs/api/sqlite.html)、SQLite 官方 [事务](https://www.sqlite.org/lang_transaction.html)、[触发器](https://www.sqlite.org/lang_createtrigger.html)、[外键](https://www.sqlite.org/foreignkeys.html)，及安装的 @types/node 22.18.6；不使用较新版本才加入的 API。209 项测试及 lint/typecheck/build 退出 0，默认库重复执行无新增迁移且主文件摘要一致，真实 API 就绪。详见 `docs/evidence/M0-03.md`。

边界：就绪检查核对迁移历史摘要、必需对象和外键一致性，不等于对整个物理 schema 的防篡改证明；本机文件所有者仍可绕过应用。路径检查存在文件系统并发替换的限制，不构成 OS 沙箱。只读连接不执行写 SQL或自动建库，SQLite 仍可能维护 WAL/SHM 辅助文件。

## M0-06 补充（2026-12-02）

在同一 macOS arm64 主机的新目录/空依赖缓存上，独立 Node 24.23.0 / SQLite 3.54.1 的 640 项测试、覆盖率、构建及真实启动/重启验收通过；系统 Node 仍为 22.16.0，没有更改其安装。Node24 发行包已核对官方 SHA256；源码与固定 @types/node 22.18.6 的已有 API 子集保持兼容。目标版本[官方 SQLite 文档](https://github.com/nodejs/node/blob/v24.23.0/doc/api/sqlite.md)将其列为 Stability 1.2（release candidate），不宣称稳定生产 API。远端 Linux/macOS 尚未运行，具体证据见 [M0-06](../evidence/M0-06.md)。

## M0-06 远端并发缺陷修复（2026-12-02）

负向 CI 的 macOS/Node22 除指定失败断言外，额外发现并发初始化在 `PRAGMA journal_mode=WAL` 返回 SQLITE_BUSY（errcode=5），原 busy_timeout 并未等待。仅对迁移 DDL 之前的幂等 journal/synchronous 配置增加最多 5 秒的有界 BUSY 等待；每次 SQLite 等待不超过剩余预算，最终恢复常规 5 秒 busy_timeout。非 BUSY 错误原样失败，不重放迁移或业务 SQL，不改变既有迁移及所有权校验顺序。新增立即 BUSY、真实读锁超时、I/O 错误与预算限制回归，并将双进程迁移用例重复为四轮；原负向分支仍只包含指定失败文件。
