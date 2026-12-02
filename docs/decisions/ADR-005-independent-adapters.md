# ADR-005：ModelProvider 与 AgentRuntime 独立

日期：2026-11-30。状态：架构确定，Mock Port 在 M0-05 实施，真实厂商集成在 M1；当前没有适配器。

## 决策

ModelProviderAdapter 只负责模型列表、能力、模型调用与用量；AgentRuntimeAdapter 负责 probe/start/events/approve/cancel 和会话。Port 属于纯 domain；各实现互不依赖，orchestration 仅依赖 Port，apps/server 注入实现。Codex 只是默认 Lead 选择，不写死在领域状态机。

工具请求必须进入受控 runtime/服务端门禁；适配器不得直接写 DB 或向 Owner 正式报告。模型工具调用能力不等于文件写权限。第三方签名不是方案示例接口的原样映射：集成前查官方文档或安装包类型，固定版本并编写契约测试。

## 替代、影响、验证与回退

统一“万能 Agent”会混淆文本模型与有工具/审批会话的运行时，放大耦合和权限风险，故不采用。M0-05 只实现确定性 Mock，契约覆盖事件、故障、取消和不支持的能力；不承诺真实厂商已接入。M1 每次只接一个经过核验的实现，可通过注入切回 Mock，不修改核心状态机。正式报告仍由服务端 LeadGate 独占。
