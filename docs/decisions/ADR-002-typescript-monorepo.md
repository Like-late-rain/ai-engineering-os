# ADR-002：TypeScript strict 与 pnpm Workspace

日期：2026-11-30。状态：M0-01 已在本机与新临时目录验证；Node 24/全新操作系统未验证，详见 evidence/M0-01.md。

## 决策

使用 TypeScript strict、pnpm Workspace、ESLint、Prettier、Vitest。暂不引入 Turbo/Nx。根脚本负责检查全部源码与配置，build/typecheck 递归执行每个已创建包的真实命令。首个 workspace 包为内部环境诊断工具 `packages/tooling`；其余包随着对应任务按需建立，不制造空模块。

ESM 为默认；服务端纯 Node 包使用 NodeNext 和显式 .js 导入，未来 Vite 前端单独采用 Bundler 配置。统一开启 noUncheckedIndexedAccess、exactOptionalPropertyTypes、noImplicitOverride、useUnknownInCatchVariables。公开包入口和 manifest 显式声明依赖，不从其他包 src 相对导入。

pnpm 固定 10.26.2（本地已有），开发依赖固定精确版本，批准安装后生成并保留锁文件。`ignore-scripts=true` 默认阻断安装生命周期；未来需要 native/esbuild 等安装动作时核验并逐项批准，不静默放开。

## 环境差异

实施方案优先 Node 24，本机实际为 22.16.0 且未安装 24。M0-01 engines 接受 22.16+ 的 22.x 和稳定 24.x；doctor 对 22 输出兼容性提示，25/其他主版本和预发布拒绝。Node 24 是目标环境，当前未验证；不得擅自安装/切换系统 Node。M0-03 选 SQLite 驱动时重新核验支持范围，必要时以新 ADR 收紧基线。

## 替代、影响、验证与回退

多语言/多仓库增加启动成本；全量脚手架会提前引入不使用的依赖。先用一个实际工具验证安装、单测、类型、构建。验收为根脚本全部真实通过、doctor 支持/拒绝测试及精确依赖/锁文件；干净环境和 Node 24 单独标记。回退仅回退本次配置与源码，不覆盖用户资料、不清理缓存或其他项目。
