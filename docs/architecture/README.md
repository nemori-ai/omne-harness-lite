# 系统架构

本区解释系统的边界、组成、运行、设计理由及符合性。人和 agent 共享正文，按本次问题选择专题。

[项目要求](../requirements.md)说明系统要实现什么、阶段范围和全局约束，本区说明架构如何承接。

本区的设计正文描述系统应当具备的职责、结构、行为和保证，不从当前源码反推设计。

## 系统总览

omne-harness-lite 是服务组织或个人的 agent harness，组织模型、工具、上下文、状态与执行过程。客户端经 SDK 和公开契约使用系统，服务端由领域能力、工作治理、运行时和基础设施提供者组合而成。系统使用 Cordis 装配和管理生命周期，领域模块满足自身依赖后也可独立使用。总体协作图与职责划分见[结构与责任](structure.md)，客户端、接口和服务端的依赖约束见[分层与依赖](layers-and-dependencies.md)。

账号、组织、租户和工作区确定身份与资源范围，资产、设置和权限分别求值。Session 与 Run 承担工作逻辑治理，Agent、Model 和 Tool runtime 各自管理执行生命周期。Runtime Context、一次模型请求的上下文和执行环境分别承担运行数据、请求输入与执行设施的责任，不能相互替代。具体流程和概念沿[运行架构](runtime/README.md)展开。

系统以长期运行与恢复、速度与吞吐、动态演化为优先质量目标，同时守住授权、隔离、数据保护和结果真实性。个人设备上的常驻服务和云端集群共享领域语义，具体装配明确其资源与故障边界。[数据与状态](data-and-state.md)、[安全与隔离](security/README.md)、[部署拓扑](deployment/README.md)说明这些保证由谁承接，[质量与符合性](assurance.md)说明如何论证和验证。这里汇总目标设计。

## 内容地图

下表是各专题的位置与它回答的问题。本区正文约束后续设计，效力见[本区正文的效力](#本区正文的效力)。复杂专题需要展开时再增加子页。

| 方面 | 位置 | 本页或专题需要回答的问题 |
|---|---|---|
| 架构入口与总览 | 本页 | 从哪里开始读，系统整体是什么样？ |
| 系统边界与外部环境 | [边界与环境](context-and-scope.md) | 系统负责什么，与谁交互，责任和信任边界在哪里？ |
| 架构驱动因素 | [目标与约束](drivers-and-constraints.md) | 哪些质量目标和约束决定架构，依据在哪里？ |
| 总体结构与责任划分 | [结构与责任](structure.md) | 系统主要组成部分怎样协作，职责与所有权归谁，依赖及扩展边界如何组织？ |
| 系统分层、公开契约与 SDK | [分层与依赖](layers-and-dependencies.md) | 客户端如何统一使用 Harness，各部分允许依赖什么，如何检查偏离？ |
| 关键运行过程 | [运行过程](runtime/README.md) | 关键任务怎样完成，失败、并发、取消和恢复如何处理？ |
| 数据与状态架构 | [数据与状态](data-and-state.md) | 数据由谁拥有，一致性和生命周期怎样约束？ |
| 安全与隔离架构 | [安全与隔离](security/README.md) | 哪些访问被允许，隔离和安全责任怎样落实？ |
| 部署与运行拓扑 | [部署拓扑](deployment/README.md) | 单机服务如何扩展为集群，分布式存储与计算怎样组织，Cordis 装配及故障由谁承接？ |
| Cordis集成保证与机械采用 | [集成约定](cordis-integration-conventions.md)、[采用映射](constraints.json) | 共同集成要求是什么，哪些检查有机械覆盖，实际成员怎样兑现？ |
| 系统技术基础与公共设施 | [技术基础](technical-foundations.md) | 运行时、Schema、数据、队列、执行和观测采用什么路线，各机制由谁兑现，哪些条件须复核？ |
| 阶段基础设施选择 | [基础设施采用](deployment/infrastructure-policy.md) | 正式后端、队列优先与当前治理交付范围怎样限定？ |
| 跨系统技术约定 | [跨系统约定](cross-cutting-concepts.md) | 哪些技术约定跨多个部分适用，由谁承接？ |
| 质量论证与符合性 | [质量与符合性](assurance.md) | 如何验证架构目标和实现符合性？ |

## 运行专题范围

[运行架构](runtime/README.md)的总览提供协作图与流程导航，各页拥有自己的详细规则，跨页引用不重复定义。

| 正文 | 必要内容范围 |
|---|---|
| [总览](runtime/README.md) | 代表性主流程、生命周期、并发取消、失败恢复和阅读地图。 |
| [Session 与 Run](runtime/session-and-run.md) | 身份、会话模式、与六个邻域的角色、输入受理、推进权、attempt、终态与多会话边界。 |
| [Agent runtime](runtime/agent-runtime.md) | Loop 主线、回复准入、动作处理、完成与接续。 |
| [Loop extensions](runtime/loop-extensions.md) | 位置的归属与环声明的点、干预力、有序组合、HITL、失效与系统扩展。 |
| [Model runtime](runtime/model-runtime.md) | 输入、真实发出、首内容、重试、失联、结果和独立调用。 |
| [Tool runtime](runtime/tool-runtime.md) | 匹配输入、可用性、排队、前后台、等待、效果和独立调用。 |
| [装配与变化](runtime/assembly-and-change.md) | 多层求值、能力选入、版本采用与 reload 交接。 |
| [Runtime Context](runtime/runtime-context.md) | 消费资格、模式、快照、通知、移除和恢复。 |
| [请求上下文](runtime/request-context.md) | 来源、模态、限额、压缩、输入固定与长期性能。 |
| [执行环境](runtime/execution-environment.md) | 环境选择、资源、隔离、数据责任和故障域。 |
| [流式与消费](runtime/streaming-and-consumption.md) | 到达、观察、收场、持久承接、模型 ACK 与清理。 |
| [控制与恢复](runtime/control-and-recovery.md) | 插队、取消、归档与作用域释放、原调用接续、恢复的发现与收束及关键服务降级。 |
| [时间](runtime/time.md) | 时间起的作用、时间源、与各领域的解耦、四种推进方式、装配、可以由人设置的三样。 |

后续状态机与接口须遵循本区的独立生命周期、可靠交接、权限和真实性要求。

## 部署专题范围

单机与集群共享领域语义，集群在 Harness 服务实例之外增加协调，不强制将三个 runtime 各自拆成服务。

| 正文 | 必要内容范围 |
|---|---|
| [总入口](deployment/README.md) | 职责、整体部署关系、共同语义、阅读路径及后续设计责任。 |
| [单机与常驻服务](deployment/single-machine.md) | 客户端与 daemon、多进程执行、同机扩展及服务生命周期边界。 |
| [集群部署](deployment/cluster.md) | 多实例拓扑、工作路由与协调、节点管理、计算与存储关系及集群化前提。 |
| [分布式存储](deployment/distributed-storage.md) | 数据放置、跨节点访问、一致性、复制、分片迁移及恢复责任。 |
| [分布式计算](deployment/distributed-compute.md) | 服务与计算扩容、位置选择、准入、任务交接、容量及失联恢复。 |
| [Cordis 与生命周期](deployment/cordis-and-lifecycle.md) | 本地装配、内核约束、独立执行拥有者、依赖换代及退出。 |
| [执行与通信](deployment/execution-and-communication.md) | 进程线程、并发背压、跨边界协议、基础设施及资源可达性。 |
| [故障与演进](deployment/resilience-and-evolution.md) | 故障域、原工作恢复、扩缩容、升级与验证义务。 |

## 本区正文的效力

公共 SDK 共用基础契约并保留领域结果；登录入口拒绝租户冲突。

本区正文是全系统架构的唯一准据，约束领域、成员细化及后续实现。旧接受记录不能成为并列架构权威。冲突旧设计不得迁入规范；已迁入的冲突条款须删除或依据本区重新设计。现有实现不符合目标时，偏离记在工单上，不能以成员SPEC或采用限制制造架构例外。尚未判定的细化保持未判定。具体处置归[知识放哪](../../AGENTS.md#知识放哪)。

共同集成保证归[IC约定](cordis-integration-conventions.md)，[constraints](constraints.json)是现行机读采用映射；其状态只声明检查定位，不等于实际行为符合。消费者是否已切换、成员是否满足目标及行为是否经过验证，分别核对。

[系统目标与全局约束](../requirements.md)提供上游依据。领域关系归[领域层](../domains/README.md)，符合上层要求的精确接口、行为及验证资源归各包组与应用的 `SPEC.md` 与源码。信息整合核对唯一正文和必要消费者，不要求所有旧技术设计继续有效。
