# Model 结果接收协议的有限模型

本目录检查 Agent 宿主接收 Model 交付时的安全性质：材料与 `received` 条目共同可见、原操作认回、排除后不复活，以及实例分离和接收组件重建后保留责任。

[Reception.tla](Reception.tla) 定义有限状态模型，[配置文件](valid.cfg)选择实例规模与故障开关，[run.py](run.py) 调用 TLC 并保存执行证据。有限模型的结论只适用于所列状态、动作和配置。它不证明产品实现符合模型，也不替代实际提供者及宿主的验证。证据的声明边界见[证据能支持什么](../../../../../docs/architecture/assurance.md#证据能支持什么)。

## 契约依据

| 拥有者条款                                                       | 模型检查的责任                                                                         |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Agent 结果接收，J02                                              | 宿主持有接收责任；每次 push 先检查当前资格和 Model 原交付，再认回 saved                |
| Agent 接收共同提交                                               | 材料、received 条目与原回执共同发布；unknown 沿原 operation 查询；权威排除阻止迟到发布 |
| Model [结果推送与保存](../../../../model/SPEC.md#结果推送与保存) | 每次 push 的核验顺序、原 key 认回和未知保存责任                                        |

这些条款拥有产品行为。模型中的简化和有限参数不改变条款，也不增加产品保证。

## 状态与有限范围

两个租户各有一个同名 execution。每个 execution 有两个 delivery，每个 delivery 依次最多有两个操作可用（`Operations`）。身份包含租户、execution 和本地 delivery 编号，因而相同文本可以在两个租户内并存。

`records` 按租户与 delivery 索引，保存以下状态：

- 权威提交状态：absent、pending、committed 或 excluded。
- 材料与条目的可见性、原 operation、receipt、saved 和发布次数。
- 宿主已知的提交结果。
- 是否曾被排除的历史位。

`attached` 表示每个租户的 Agent 实例是否挂接。`receiverGeneration` 在两个值之间切换，用于表示接收组件重建。重建次数和重试次数没有步数上限；状态图中的环表示重复动作。

两个正控分别将每租户逻辑容量设为 2 和 1。模型枚举这些有限身份内允许的动作交错，单个 `Publish` 是一个原子动作。配置没有另加 TLC 状态约束或公平性条件。

## 动作

| 动作               | 状态变化与限制                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Push`             | 按 actor 租户、当前 access、Model authority、同 key 内容、原记录、容量的顺序处理。新交付开始原 operation；重复交付认回原结果。每次调用均重新检查，包括 cached saved |
| `Publish`          | 从 pending 一次建立材料、条目和 receipt，并记录一次发布。响应可以使宿主知道 committed，也可以保持 unknown                                                           |
| `Query`            | 核验当前访问后读取原操作。可返回已知 committed/excluded，也可持续不可读或 unknown；查询不创建排除依据                                                               |
| `Exclude`          | 在 pending 时建立权威排除。这个操作此后不再发布；之后的 `Push` 换到后一个操作，用完时照旧答排除                                                                                                                |
| `Detach`、`Attach` | 只改变实例挂接状态。迟到的提交与接收不依赖 attached                                                                                                                 |
| `Rebuild`          | 改变接收组件代次，保留宿主记录，包括 unknown 与原身份                                                                                                               |

`access` 的 allowed/denied/unavailable 与 `authority` 的 valid/invalid/unavailable 是每次调用的环境输入。Model 的原受理、admission、consumer 和完整 dispatch 集合检查合并为 authority 输入。它不表示模型验证了 Model 的内部算法。

`Next` 对会产生相同状态和返回类别的输入组合取代表值。例如，跨租户已经在第一步拒绝时，不再枚举后续 authority 的所有值。资格和权威核验属于单个 Push 动作；模型不展开核验内部的并发时序。

## 被检查的性质

| 名称                         | 表达方式与判据                                                                                        |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `AtomicVisibility`           | 状态不变量。材料可见当且仅当条目可见；条目要求 committed、原 receipt 和一次发布；committed 必须有条目 |
| `ExcludedNeverRevives`       | 历史集合 `excluded`。被排除的操作不再在途，也不是任何回执的操作；停在排除上时材料与条目均不可见         |
| `SuccessorAfterExclusion`    | 状态不变量。换到后一个操作时，排在它前面的每一个都已被排除                                              |
| `IdentityStable`             | 状态与动作监视位。没被排除的 operation 保持原身份，返回的 saved 引用原 receipt                              |
| `TenantIsolation`            | 状态与动作监视位。局部动作不改变其他键；无权动作不改变记录；operation 和 receipt 的租户与记录一致     |
| `DetachPreservesSaved`       | 动作监视位。Detach 前后的完整宿主记录相同，包含 unknown、材料、回执和待办                             |
| `FreshValidationBeforeSaved` | 动作监视位。每次返回 saved 都要求本次 access=allowed 且 authority=valid                               |
| `CapacityBound`              | 状态不变量。每租户 pending/committed 的逻辑记录数不超过配置容量                                       |
| `TypeOK`                     | 检查提交、宿主知情、出站、挂接、代次和发布次数的取值范围                                              |

动作监视位比较实际前后状态或本次返回分支。它们初始为 TRUE，首次违反后保持 FALSE。历史位在对应事件发生时设置，后续不清除。这些辅助变量将跨步骤的约束转换成 TLC 可直接检查的不变量。

## 配置与负控

| 配置名         | 规模或故障                                  | 预期判读                                         |
| -------------- | ------------------------------------------- | ------------------------------------------------ |
| `valid`        | 2 租户 × 2 delivery，每租户容量 2           | 全部性质成立，完整搜索结束                       |
| `capacity-one` | 相同身份空间，每租户容量 1                  | 全部性质成立，完整搜索结束；容量不足时拒绝新接管 |
| `bad-split`    | `SplitPublish` 使发布先公开材料，再公开条目 | 命中 `AtomicVisibility`                          |
| `bad-early-successor` | `EarlySuccessor` 使结果还不知道时就换操作再交 | 命中 `AtomicVisibility`：两次写都落下，同一份交付有两次发布 |

`FinishSplit` 只用于拆分发布负控。故障开关在两个正控中均关闭。负控证明判据能检出指定错误，不证明判据覆盖所有错误。

## 假设、遗漏与实现对照

- 模型只检查安全性。没有公平性假设或进展定理；永久 unknown、永久拒绝或永不调度时，不保证完成。
- 每项 delivery 代表一份材料。多个 dispatch、乱序修订、resultVersion 关联和材料字节需要实现验证。
- `Held` 只计算 pending/committed，不计算 excluded。实际产品保留原 identity 或完整失败输入时，仍可能需要计算其资源占用。`CapacityBound` 不证明排除后应释放资源、实际释放正确或系统能够继续接纳。实际 in-flight 槽、bytes、attachments、取消和暂存回收没有进入模型。
- receiver 使用确定性 operation。直接调用共同提供者时，另一 operation 对同一 delivery 的别名认回，以及普通 Journal 命令占用 operation 的冲突，需要按 Agent 接收共同提交条款另验。
- 两个租户均作为合法标识进入模型。未铸造标识、畸形输入、公开失败字段、完整输入冻结、副本防篡改和序列化没有展开。
- 发布点表示同一提供者的一次权威原子发布。它不为跨越发布点的两次独立读取提供共同快照。真实 Journal 与材料视图必须验证共同可见，不能从这个原子动作反推实现具有原子性。
- 宿主状态在同进程内保留。存储故障、跨进程恢复、磁盘耐久、Model ACK、Cordis 装配和 loop 推进不由此模型证明。
- 接收目标的查询规则（Model 与 Tool 的接收目标、路由 denied）和 ACK 证据核验不在模型内。模型检查的性质所依据的条款没有变。

实现对照应从公开入口观察：发布前后的材料与条目、重复提交的原 receipt 和 revision、未知查询的原 operation、排除后的迟到提交、核验失败时的缓存拒绝，以及 detach/rebuild 后的宿主状态。保留模型与实现之间尚未覆盖的映射，不把模型运行替代这些场景。

## 转契约测试的清单

本模型不指向 Agent Loop：接收归 `packages/agent/agent/src/receiving.ts` 的 `createAgentModelReceiver`，写入者是 `packages/session/session-adapters/src/testing/journal-receiving.ts` 的 `createJournalReceiving`，引擎只按消费身份读结果。Model 一侧的接收用例（`agent/agent/tests/model-receiver.spec.ts` 直接组装 `createAgentModelReceiver`，宿主 `agent/agent-host-local/tests/reception.spec.ts` 经 `currentRuntime`）不经推进；经引擎（官方环）的用例在 `agent/agent-host-local/tests/line-through/loop-reception.spec.ts`，覆盖六条，写在 Model 一列的最前面。`ExcludedNeverRevives` 在引擎上对应作废：作废之后那次尝试的调用在会话里出局（`loop-model-call.spec.ts`「voids the intent the Model took no call of and sends it again under a new identity」，会话的 `call-voided.spec.ts`），迟到的回复不被认领的经引擎用例没写。下表另列不依赖 Agent Loop 的用例：契约的共同接收套件，和与 Model 同形的 Tool 接收。测试路径相对 `packages/`；「去掉什么会变红」除注明跑过的，是读码推出的。

| 性质                         | 不依赖 Agent Loop 的用例                                                                                                                                                                                                                                                                                                                 | Model 一侧、场景要换的用例                                                                                                                                                                                                                                                                                                                                                                                                                       | 去掉什么会变红                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `AtomicVisibility`           | `agent/agent-contract/tests/receiving.spec.ts`「runs the required profile and all original entry cases against one shared provider」「detects material exposed before joint publication through the public read」；`agent/agent/tests/tool-receiver.spec.ts`「never reports saved for a definite failure before the common publication」 | 经引擎：`agent/agent-host-local/tests/line-through/loop-reception.spec.ts`「AtomicVisibility: the reply is saved with its entry and its material at once: before the commit nothing of it reads, after it the entry names a material that reads back」（推：在写入者里把收到的回复拆成两次提交会红；跑过的变异打在内存材料那一层，没红）；`model-receiver.spec.ts`「jointly saves complete material and recalls it after detach and reassembly」 | `journal-receiving.ts` 的共同提交先公开材料、再公开条目 |
| `ExcludedNeverRevives`       | `agent/agent/tests/tool-receiver.spec.ts`「retains the original operation through %s unknown and reassembly」                                                                                                                                                                                                                            | `model-receiver.spec.ts`「retains original operation after %s unknown and never sends premature saved」                                                                                                                                                                                                                                                                                                                                          | 排除之后的迟到提交照样发布                              |
| `IdentityStable`             | `agent/agent-contract/tests/receiving.spec.ts`「detects rewriting the original receipt operation on a duplicate」「detects minting a new revision for retry」；`agent/agent/tests/tool-receiver.spec.ts`「recovers saved results from the same journal by query, and a repeated push is recognised」                                     | 经引擎：`agent/agent-host-local/tests/line-through/loop-reception.spec.ts`「IdentityStable: pushed again, the saved reply is recognised under its original operation with the receipt it was saved with, and no second entry is written」（跑过：每次推送用新操作，红）；—                                                                                                                                                                       | 重复推送换操作或换修订                                  |
| `TenantIsolation`            | `agent/agent-contract/tests/receiving.spec.ts`「fails the tenant case when another tenant gets an answer other than missing」；`agent/agent/tests/tool-receiver.spec.ts`「cannot name another tenant in a delivery reference」                                                                                                           | 经引擎：`agent/agent-host-local/tests/line-through/loop-reception.spec.ts`「TenantIsolation: pushed by another tenant, the saved reply is refused and its record keeps its one entry」（推：接收方与 Session 写入者两层都核租户，两层都去掉才红）；`model-receiver.spec.ts`「refuses a non-original admission, result relation, tenant, and authoritative not-accepted before saving」                                                           | 接收不先核推送方的租户                                  |
| `DetachPreservesSaved`       | `agent/agent/tests/tool-receiver.spec.ts`「receives a late result after detach and receiver reassembly with the original host state」                                                                                                                                                                                                    | 经引擎：`agent/agent-host-local/tests/line-through/loop-reception.spec.ts`「DetachPreservesSaved: once the engine hands its execution over, a receiver assembled again over the host state recognises the saved reply with its original receipt」（推：交出之后接收目标端口丢了这个调用会红，没跑）；`model-receiver.spec.ts`「jointly saves complete material and recalls it after detach and reassembly」                                      | 接收方重建时不交回同一份宿主状态                        |
| `FreshValidationBeforeSaved` | `agent/agent/tests/tool-receiver.spec.ts`「rechecks current qualification even for a saved key and preserves facts on refusal」                                                                                                                                                                                                          | 经引擎：`agent/agent-host-local/tests/line-through/loop-reception.spec.ts`「FreshValidationBeforeSaved: pushed again, the saved reply is checked anew: with receiving revoked it is refused, not answered from what was saved」（跑过：拒绝也放行，红）；`model-receiver.spec.ts`「rechecks authorization and full dispatch authority before returning cached saved」                                                                            | `receiving.ts` 对已保存的键直接答 saved，不再核资格     |
| `CapacityBound`              | `agent/agent/tests/tool-receiver.spec.ts`「retains actual in-flight work after wait cancellation and saves once」（只有在途数）                                                                                                                                                                                                          | 经引擎：`agent/agent-host-local/tests/line-through/loop-reception.spec.ts`「CapacityBound: a reply larger than the bytes the receiver may keep is refused as backpressured and nothing is saved; with room it is pushed again, saved and read」（跑过：去掉字节上限，红）；`model-receiver.spec.ts`「takes a custody that fills the bytes exactly, and refuses one byte more」                                                                   | 接收不按容量拒绝新的接管                                |
