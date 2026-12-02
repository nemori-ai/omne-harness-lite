# Agent 定义与工作推进的角色与交接

## 拥有者与输入

Agent 能力拥有定义专有声明、Loop 求值、推进协调和扩展位置协议。共同资产持有、版本、同标识来源与锁定由资产治理提供；共同权限与准入由授权责任提供；装配求值和有效构成切换由 assembly 协调；Session 拥有逻辑工作、推进资格、输入承接及终态。

| 事实 | 拥有者 | Agent 的使用关系 |
| --- | --- | --- |
| AgentDefinition 的类型、依赖、继承声明与工作规则 | Agent 能力 | 校验专有含义，向装配提供可解释声明 |
| 定义的持有、发布版本及替换资格 | 资产治理 | 读取合法版本，不建立第二份资产注册权威 |
| Session、Run、attempt、输入承接及逻辑终态 | Session 治理 | Session 在会话日志上实现 Agent 的 Journal 端口，Agent 执行记录是日志里的条目；会话适配器映射当前资格与输入，Session 按 Agent 公开的读取形状读同一日志里的 Agent 条目 |
| 清单、当前采用值与结构换代 | 装配交接 | 消费已校验依据，交出原进度与等待 |
| Loop 下一步与已采用扩展判断 | Agent 能力 | 保留规则依据及原求值位置 |
| 模型与工具原调用、收场、费用和实际效果 | Model 与 Tool | 发起、等待、可靠承接，不拥有执行寿命 |
| 压缩消费协议与任务接续 | Agent | 以纯端口调用装配注入的服务；内部算法及执行归提供者，完整消息的日志采用归 Session |
| 数据注册、当前 Context、请求输入投影 | Context 两成员及原生产者 | 取得允许输入，固定实际请求，不改写生产者事实 |
| 决策卡片、答复资格和唯一有效答复 | 人工介入与授权责任 | 登记原等待并按原语义继续 |

会话路径的每次逻辑执行关联合法 Session、未终结 Run 与有效 attempt。外部适配器映射到 Agent execution 与 execution attachment，Agent 核心不依赖 Session 的具体治理接口。独立消费由 Agent 条件性结束自身 execution；会话专用提供者把输入受理和终结纳入 Session 的同一权威提交边界。runtime 的寿命不与某个 Run 绑定，执行结束后可回空闲供后续工作复用。定义校验和清单求值可先于 Run；独立模型或工具调用不为此伪造 Run。Agent 为某个 Run 发起的扩展判断和压缩调用必须关联该原工作，不能混入碰巧活跃的其他 Run。

```mermaid
flowchart LR
    Assets[资产、设置与权限] --> Definition[AgentDefinition 专有声明]
    Definition --> Assembly[装配求值与采用交接]
    Assembly --> Agent[Agent 推进者]
    Session[Session 逻辑治理] -->|原工作与有效资格| Agent
    Context[Context 供给与请求组装] --> Agent
    Agent --> Loop[Loop 下一步]
    Loop --> Extensions[规定位置的有序扩展]
    Extensions --> HITL[原卡片与人工决定]
    HITL --> Extensions
    Agent -->|完整当前视图| Compact[注入的压缩服务]
    Compact -->|完整 CompactionMessage| Agent
    Agent -->|独立调用| Model[Model runtime]
    Agent -->|准入后调用| Tool[Tool runtime]
    Model -->|原结果与消费位置| Agent
    Tool -->|原结果与消费位置| Agent
    Agent -->|经 Journal 端口写执行记录| Log[会话日志]
    Session -->|实现 Journal 端口，读 Agent 条目| Log
```

箭头表达输入与结果协作，不规定源码互引或共同寿命。消费者通过公开契约及显式依赖使用能力。Cordis 接入遵循共同 IC，不能用 scope、fiber 或 disposer 代替租户隔离、业务提交或执行取消。


Agent 内部按决定者、引擎和宿主集成分责。决定者是环图引擎对一张环图的解释，是纯函数，只读执行记录交给它的答复；驱动消费 Model/Tool 原调用和交付协议；集成者负责外部工作映射与持久参加者。环是一张写成数据的图，环图的格式、核对与「现在站在哪」都归 Agent。这次执行有没有人可等、取消收口时在途的调用是交保管还是撤回，是协调者交出工作时给的两项事实，Agent 只照做。权限策略、压缩提供者的内部执行、Tool 内部等待和模型内部重试各有原拥有者。完整分类归[对象模型](../../../packages/agent/SPEC.md#领域边界)。
