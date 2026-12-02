# M0-02-UI-tech — 科技主题验收

日期：2026-12-01。结果：**PASS（本机范围）**。

## Goal / Changes

按用户明确要求，将现有节点画布改为深色科技主题：深蓝黑背景、青蓝连接光效、半透明节点、API 中心场线、技术字体与暗色说明面板。没有改变画布操作、健康请求或能力边界。

实际改动：apps/web/src/styles.css、apps/web/src/App.tsx、apps/web/src/ConnectionCanvas.tsx、apps/web/index.html；另更新任务计划、README 和本记录。SVG 场线仅为装饰，不是工作流执行或实时业务数据。无新依赖、外网请求、迁移、提交、合并或部署。

## Tests

Node 22.16.0、pnpm 10.26.2、macOS arm64。所有命令设置 COREPACK_ENABLE_NETWORK=0，真实 HTTP 测试仅使用本机 loopback。

| 命令           | 退出码 | 实际结果                                            |
| -------------- | ------ | --------------------------------------------------- |
| pnpm lint      | 0      | ESLint / Prettier 通过                              |
| pnpm typecheck | 0      | 全工作区通过                                        |
| pnpm test      | 0      | 9 个文件、126 项通过、0 跳过                        |
| pnpm build     | 0      | 35 模块；JS 209.99 kB / gzip 66.85 kB；CSS 16.37 kB |

[完整命令输出](M0-02-UI-tech-checks.json)。纯视觉变更未新增镜像配色的单元测试，原有健康、权限与画布交互回归完整执行。

## Evidence

- 浏览器实际 color-scheme 为 dark，根背景为 rgb(7, 13, 24)，API 版本仍为真实响应 0.0.0。
- 暗色节点说明可打开/关闭，规划节点仍显示“未启用”。
- 实际 374 CSS 像素窄屏下 scrollWidth 与 innerWidth 相等，无页面横向溢出；临时 viewport 已复位。
- 七组关键配色的计算对比度为 5.21～14.24:1，均超过 4.5:1。仅验证指定色对与代表性背景，不声称完整 WCAG 或屏幕阅读器认证。
- [浏览器事实](M0-02-UI-tech-browser.json)、[配色计算](M0-02-UI-tech-contrast.json)、[窄屏截图](M0-02-UI-tech-mobile.jpg)。

![科技主题实际页面](M0-02-UI-tech.jpg)

## Risks / Next step

本次只是 M0-02 视觉调整；数据库、AI 员工、工具执行与交付报告仍未实现，规划区域没有被改为可执行功能。Node 24、其他平台/CI 未新增实测。后续界面细化沿用这套科技主题；本次不进入 M0-03 或后续阶段。
