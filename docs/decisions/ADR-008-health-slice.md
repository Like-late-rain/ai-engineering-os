# ADR-008：M0-02 健康切片与本地 HTTP 边界

日期：2026-11-30。状态：已实施，通过本机验收；详见 docs/evidence/M0-02.md。

## 决策

本任务只开放真实 NestJS GET /health 与 React 初始化状态页面，不启用工作流、数据库、模型或文件工具。健康响应为 status/service/version/milestone；version=0.0.0 与当前包版本一致，milestone=M0-02 只代表健康切片，不代表完整 M0 就绪。共享包仅含纯 DTO/解析、启动配置与 HTTP 请求校验，无 Node IO 或 SDK。

API /health、Web /api/health 通过固定 loopback 代理连通。两端强制 HOST=127.0.0.1、有效且不同的端口，禁止 CLI 覆盖到公网地址。Host 必须匹配实际本地监听端口；Origin 仅允许配置的 Web/API 精确来源，拒绝 null 来源及 cross-site Fetch Metadata；允许无 Origin 的本地非浏览器读取。拒绝不等于仅隐藏 CORS 响应头，而是在控制器/代理之前实际返回 403。健康 API 当前只允许 GET/HEAD/OPTIONS，写方法返回 405。

浏览器请求不缓存、不携带凭据、不跟随重定向；3 秒超时，5 秒轮询。每次重新检查都使旧在线状态失效，响应必须满足共享协议。卸载/重试取消旧请求，错误不展示原始响应、路径或密钥。当前没有认证；这些措施只保护本阶段的只读开发入口，不能替代后续写操作授权/CSRF 或执行沙箱。

根启动器使用已核验的 Node 子进程 API，不新增 concurrently/tsx 等执行依赖。dev 首先构建 shared/server，再启动真实 API 与 Vite；前端自动更新，API 源码变更需要重启 dev。start 使用现有构建和 Vite preview。端口冲突先失败；任何持久服务意外退出时，只关闭本次启动的兄弟进程。环境配置可用显式进程变量，根命令按需读取本地 .env，不输出环境内容。

## 替代与影响

不采用不受限 host、宽泛 CORS、前端写死成功状态或生产部署脚手架。装饰器仅用于 Nest 应用层，领域层仍不依赖 Nest；React 不导入服务端包。根 lint 对 TSX 生效，Web/shared 源码拒绝 Node 内置模块（包括不带 node: 前缀的导入）。

布局以真实连接状态为核心；本地设计检索两次返回 FAQ 模式，不适用于工程工作台，未持久化或照搬。采用通用可访问性指导与 React 异步清理建议，使用本地字体和 CSS，不增加外部资源请求。窄屏检查记录实际 CSS 像素宽度，不能把浏览器 viewport 请求尺寸当成实际布局尺寸。

## 验证与回退

121 项测试覆盖原有工具链、健康协议、配置/请求负向规则、真实 Nest HTTP、Vite 配置拒绝公网覆盖、请求取消/超时、UI 在线/下线/恢复。浏览器与 HTTP 证据单独保存，组件 Mock 不冒充真实连接。Node 24、全新操作系统、CI 仍未验证。回退按本任务文件清单进行，保留 M0-01 和用户原始资料；不做 git reset/clean、破坏式删除、合并或部署。
