# 接续交接与工作线：性质、模型与设计的对应

本页说明 [CompactionHandoff.tla](CompactionHandoff.tla) 守住哪些性质，模型里的变量与动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化或性能上界。

## 这个结构是什么

一段可交接的主会话（`main` 或 `handoff`）在连续多轮上下文压缩后逼近单会话无损容量上限时，内层压缩服务返回 `handoff-advised` 与交接棒（`CompactionBaton`）。Agent 在共同提交中向原会话写下交接任务，原会话当前这一轮随后收场，不问工作做没做完。Session 跨事务域创建后继主会话（`relation: { kind: 'handoff', origin, basis }`），把原会话没取走的输入送过去，再核销任务。后继可以在上一次交接核销之前自己再交接。这样连起来的几段会话是一条工作线，没有交接过的那一段是它的头。

每段会话有自己的耐久事务域。人在原会话里说话；别的领域的系统发送方也把输入送到登记的那段会话，交接之后仍从那里开始。这个模型验证：交接、送输入、归档与第二次交接任意交错时，每条输入恰好在一段会话里处理。

产品规则写在[运行感知与一次模型请求的「可替换的上下文压缩服务」](../../../../.meta_harness/design/product/runtime-context/design.md#71-可替换的上下文压缩服务)与[会话与工作的「管理主子关系和自动归档」](../../../../.meta_harness/design/product/sessions-and-work/design.md#管理主子关系和自动归档)；领域规则写在 [Context 的规格「压缩」](../../../../packages/context/SPEC.md#压缩)、[Agent 的规格「请求准备与压缩」](../../../../packages/agent/SPEC.md#请求准备与压缩)与 [Session 的「接续交接与工作线」](../../../../packages/session/docs/specs/work-line.md)。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `NoHandoffWithOpenWork` | 子会话，以及存在未结后台工作或覆盖屏障的会话，永不交接 | 父会话持有的子会话身份与级联归档脱钩，或在途后台工具结果投回旧会话无人承接 |
| `OneHeadPerLine` | 一条线上至多一段会话没有交接过；两次提交之间后继还没建好时，一段也没有 | 同一件工作有两段会话同时往前推 |
| `EachInputInOneSession` | 一条输入只在一段会话里等着或被取走，也只以一个身份 | 同一句话被两段会话各答一遍 |
| `NoDroppedPendingInputs` | 交接任务核销时，后继已经建好，这次交接带走的输入都已被线上的某一段收下 | 人刚发出的话遗落在已收尾的原会话里无人回应 |
| `NoInputLeftBehind` | 交接的那一轮收场时，原会话里不留还没取走的输入 | 留下的输入让原会话再开一轮，与后继同时往前推 |
| `OnlyPersonsWakeAfterHandoff` | 交接的那一轮收场之后，能让这段会话再开一轮的只有人在这段会话里说的话 | 系统的输入或转发来的输入把已交接的会话叫醒 |
| `NothingRefusedOnTheLine` | 原会话交接过，就没有发送方得到「没人收」的答复：后继还没建好、原会话已归档都一样 | 欠账被当成了结，输入丢失 |
| `DoneWhenStill` | 没有任何进程还有步可走时，每次交接都已了结，每条送出的输入都已处理或被明确拒绝 | 半交接态停在那里，没有人再推 |
| `EventuallyHandedOff`、`EventuallyProcessed` | 在公平推进下，每次交接最终了结，每条输入最终处理或被明确拒绝 | 进程重启后会话卡在半交接态断流 |

人在已交接的会话里说的话开普通的一轮，那一轮不再交接：由 `OneHeadPerLine` 与规则 `one-handoff` 守。

## 模型与设计

规则写在常量 `Off` 之外就是守住的；`Off` 点名的规则被放开。

| 模型 | 设计里的含义 |
| --- | --- |
| `Sessions`、`created`、`succ` | 一条线上的各段；已建好的；`session.handed-off` 写下、不再移除的 `continuedBy` |
| `barred`、`guard-open-work` | 原会话是子会话，或有未结工作与屏障（`protected`、`barriers`）；`session-adapters` 算出并随 `CompactionInput` 冻结的交接准入 |
| `one-handoff` | 已有 `continuedBy` 的会话 `canHandoff` 为假，`handoff-advised` 的结局被拒 |
| `<<输入, via>>` | 一条输入与它的受理操作身份：`via = 0` 是发送方派生的，`via = s` 是第 `s` 段的交接任务派生的 |
| `pending`、`handed`、`taken`、`captured` | 已受理未取走的输入（`WorkSnapshot.pending`）；其中已递交给这一轮的（`WorkSnapshot.handed`）；被取走的（`run.batch-taken`）；随交接离开的（任务的 `forwarded`） |
| `Speak`、`StartRun`、`HandOver`、`Take`、`Complete` | 人在原会话里说话；会话开一轮、递交、取走、普通完成。「这一轮之后」的输入等同于递交了而一直没取走：都留到这一轮收场 |
| `HandOff` | Agent `CompactSteps` 经 `endCompaction` 共同提交写下 `session.handed-off` 与 `RecoveryTask(continuity-handoff)`；没递交给这一轮的输入此刻离开 |
| `EndHandedOffRun`、`forward-at-end` | 交接的那一轮收场（Agent `EndSteps.close` 的 `handoff` 候选，不走「收尾之前」；会话的 `run.terminal`）：此刻还等着的输入都并进 `forwarded`，交接提交之后才受理的也在内 |
| `CreateSuccessor`、`derive-successor` | 交接驱动按任务里定好的会话标识与操作号创建后继；交接棒随创建写入并叫醒它的第一轮，所以创建与交接棒在模型里是一步 |
| `Deliver`、`from-the-address` | 沿线送的一跳（`sendAlongLine`）：总从登记的地址开始，答 `continued` 就按下一段派生身份再送 |
| `Answer` | 一段会话受理输入的次序：认回同一操作（`recall-first`）→ 已交接，答 `continued`（`answer-continued`、`continued-before-archived`）→ 归档拒绝 → 收下。人在这段会话里说的话不经这里 |
| `forward-along-line` | 转发也走沿线送，人的输入也一样：中间一段已经交接时答 `continued` |
| `ahead`、`wait-for-successor` | 走到的后继还没建好：答「现在还不行」，发送方的欠账留着 |
| `Lose`、`at`、`told` | 发送方或驱动的进程倒下，或答复没有回来：只丢内存里走到哪、听到什么，从头再来。`MaxLosses` 限次数 |
| `Settle`、`settle-after-read`、`settle-after-run` | 后继已建好、带走的输入都已收下，并且交接的那一轮已收场，才经 `reconciliation.receive` 核销任务 |
| `Archive` | 原会话空闲且没有等着的输入时被归档，交接之前或之后都可以 |

模型不含：归档一段正在跑的会话、撤销归档、归档后继、待办与标题的携带、输入之间的次序、直接送给后继的输入。

## 配置与预期

各份配置都是一条系统输入、一条人的输入、至多丢一次。除 `live.cfg` 是两段会话外，都是三段会话，够第二次交接先于第一次核销。

| 配置 | 放开哪条规则 | 预期结局 |
| --- | --- | --- |
| `design.cfg` | 全部守住，核各条不变式（149639 个不同状态，深度 27） | 通过（TLC 退出 `0`） |
| `live.cfg` | 全部守住，核两条时序性质（5968 个不同状态，深度 19） | 通过（TLC 退出 `0`） |
| `bad-no-openwork-guard.cfg` | `guard-open-work` | 违反 `NoHandoffWithOpenWork`（TLC 退出 `12`） |
| `bad-random-successor.cfg` | `derive-successor` | 违反 `OneHeadPerLine`（TLC 退出 `12`） |
| `bad-second-handoff.cfg` | `one-handoff` | 违反 `OneHeadPerLine`（TLC 退出 `12`） |
| `bad-never-forwarded.cfg` | `forward-pending` | 违反 `DoneWhenStill`（TLC 退出 `12`） |
| `bad-no-forward-pending.cfg` | `forward-pending`、`settle-after-read` | 违反 `NoDroppedPendingInputs`（TLC 退出 `12`） |
| `bad-left-behind.cfg` | `forward-at-end` | 违反 `NoInputLeftBehind`（TLC 退出 `12`） |
| `bad-settle-early.cfg` | `settle-after-read` | 违反 `NoDroppedPendingInputs`（TLC 退出 `12`） |
| `bad-settle-before-run-ends.cfg` | `settle-after-run` | 违反 `NoDroppedPendingInputs`（TLC 退出 `12`） |
| `bad-origin-takes-system-input.cfg` | `answer-continued` | 违反 `OnlyPersonsWakeAfterHandoff`（TLC 退出 `12`） |
| `bad-forward-wakes-middle.cfg` | `forward-along-line` | 违反 `OnlyPersonsWakeAfterHandoff`（TLC 退出 `12`） |
| `bad-continued-before-recall.cfg` | `recall-first` | 违反 `EachInputInOneSession`（TLC 退出 `12`） |
| `bad-send-to-head.cfg` | `from-the-address` | 违反 `EachInputInOneSession`（TLC 退出 `12`） |
| `bad-archived-first.cfg` | `continued-before-archived` | 违反 `NothingRefusedOnTheLine`（TLC 退出 `12`） |
| `bad-refused-ahead.cfg` | `wait-for-successor` | 违反 `NothingRefusedOnTheLine`（TLC 退出 `12`） |
