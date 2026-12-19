# 压缩越界自适应交接：性质、模型与设计的对应

本页说明 [CompactionHandoff.tla](CompactionHandoff.tla) 守住哪七条性质，模型里的变量与动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化或性能上界。

## 这个结构是什么

一段可交接的主会话（`main` 或 `handoff`）在连续多轮上下文压缩后逼近单会话无损容量上限时，内层压缩服务返回 `handoff-advised` 与交接棒（`CompactionBaton`），Agent 在共同提交中向原会话写下交接任务，原会话当前这一轮随后收场；这一轮已被递交、到收场还没取走的输入也随交接转走。Session 跨事务域创建独立的后继主会话（`relation: { kind: 'handoff', origin, basis }`），把交接棒与原会话尚未取走的普通待处理输入送进后继会话继续运行。

原会话与后继会话各有自己的耐久事务域。驱动它们的进程可能在任意两次提交之间倒下或收到未知答复。这个模型验证这两种寿命和两个事务域合在一起时的安全与进展性质。

产品规则写在[运行感知与一次模型请求的「可替换的上下文压缩服务」](../../../../.meta_harness/design/product/runtime-context/design.md#71-可替换的上下文压缩服务)与[会话与工作的「管理主子关系和自动归档」](../../../../.meta_harness/design/product/sessions-and-work/design.md#管理主子关系和自动归档)；领域规则写在 [Context 的规格「压缩」](../../../../packages/context/SPEC.md#压缩)、[Agent 的规格「请求准备与压缩」](../../../../packages/agent/SPEC.md#请求准备与压缩)与 [Session 的规格「压缩采用与有效历史」](../../../../packages/session/SPEC.md#压缩采用与有效历史)。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `NoHandoffWithOpenWork` | 子会话，以及存在未结后台工作或覆盖屏障的会话，永不进入跨会话交接 | 父会话持有的子会话身份与级联归档脱钩，或在途后台工具结果投回旧会话无人承接 |
| `AtMostOneSuccessor` | 无论进程崩溃或重试多少次，一次交接任务至多创建一个后继会话 | 同一段工作分叉出两个并跑的后继主会话 |
| `BatonAnchoredToOrigin` | 每个已创建的后继会话都持有来自原会话的交接棒并处于可唤醒状态 | 后继会话空窗启动，丢掉原会话的目标、约束与祖先链坐标 |
| `NoDroppedPendingInputs` | 原会话的交接恢复任务结清时，后继会话已创建并收下了原会话捕获的全部未取走普通输入 | 用户在压缩期间刚发出的补充话语遗落在已收尾的原会话里无人回应 |
| `NoInputTwice` | 原会话那一轮取走的输入，不再送进后继会话 | 同一句话被原会话与后继会话各答一遍 |
| `NoInputLeftBehind` | 交接结清且那一轮已收场时，原会话里不再留有交接之前受理的输入 | 留下的输入让原会话再开一轮，又交接出第二个后继会话 |
| `EventuallyHandedOff` | 在有界崩溃与公平重试下，`handoff-advised` 最终必使原会话当前轮完成、交接任务结清且唯一后继会话就绪 | 进程重启后会话卡在半交接态断流 |

## 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `standing`、`openWork` | 会话的关系（`main`、`handoff`、`child`）与是否存在未结工作或屏障（`protected`、`barriers`） |
| `CanHandoff`、`GuardOpenWork` | `session-adapters` 计算并随 `CompactionInput` 冻结的交接准入围栏 |
| `pendingS0`、`captured` | 原会话已受理但尚未被 Agent 取走的待处理普通输入（`WorkSnapshot.pending`），以及交接任务的待转发集合（任务的 `forwarded`） |
| `handedS0`、`takenS0`、`HandOver`、`TakeInput` | 已递交给原会话这一轮、还没取走的输入（`WorkSnapshot.handed`，交接时记进任务的 `held`），与这一轮取走的输入（`run.batch-taken`） |
| `AdviseHandoff`、`CompactInSession` | `context-compaction` 在线退化传感器返回 `handoff-advised` 或留在原会话返回 `completed` |
| `RecordHandoffTask` | Agent `CompactSteps` 经 `endCompaction` 共同提交写下 `session.handed-off` 与 `RecoveryTask(handoff)`；没递交给这一轮的输入此刻离开原会话 |
| `EndHandedOffRun`、`ForwardStillHeld` | 交接的那一轮收场（`run.terminal`），归约 `forwardStillHeld` 把它仍握着的输入并进任务的 `forwarded`，并移出原会话 |
| `DriveCreateSuccessor`、`DeriveSuccessorId` | Session 交接驱动器按由原任务确定性派生的 `SessionId` 与操作号幂等创建 `relation: 'handoff'` 后继主会话并注入交接棒起始输入 |
| `DriveForwardInput`、`ForwardPending` | 驱动器按派生操作号将 `captured` 中的未取走输入幂等送入后继会话 |
| `SettleHandoffTask`、`SettleAfterRead`、`SettleAfterRunEnds` | 驱动器读回后继会话已成立且待转发输入已全部受理后，经 `reconciliation.receive` 核销原会话的交接恢复任务；任务的 `held` 不为空时受理答 `invalid`，驱动器先建后继会话，等这一轮收场再转发与核销 |

## 配置与预期

| 配置 | 放开哪条规则 | 预期结局 |
| --- | --- | --- |
| `design.cfg` | 全部守住（含公平性 `FairSpec`、`MaxInputs = 2`、`MaxDrives = 3`、`MaxCrashes = 2`） | 通过（TLC 退出 `0`） |
| `bad-left-behind.cfg` | `ForwardStillHeld = FALSE` | 违反 `NoInputLeftBehind`（TLC 退出 `12`） |
| `bad-settle-before-run-ends.cfg` | `SettleAfterRunEnds = FALSE` | 违反 `NoDroppedPendingInputs`（TLC 退出 `12`） |
| `bad-no-openwork-guard.cfg` | `GuardOpenWork = FALSE` | 违反 `NoHandoffWithOpenWork`（TLC 退出 `12`） |
| `bad-random-successor.cfg` | `DeriveSuccessorId = FALSE` | 违反 `AtMostOneSuccessor`（TLC 退出 `12`） |
| `bad-no-forward-pending.cfg` | `ForwardPending = FALSE`、`SettleAfterRead = FALSE` | 违反 `NoDroppedPendingInputs`（TLC 退出 `12`） |
| `bad-settle-early.cfg` | `SettleAfterRead = FALSE` | 违反 `NoDroppedPendingInputs`（TLC 退出 `12`） |
