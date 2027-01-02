# tool 形式模型对照

每节一个模型：上表是它检查的性质、守的规则和实现模型动作的源码位置，下表是每个配置的种类与预期的 TLC 结果。正控要求 TLC 完成检查且没有错误；负控只开一处违约，要求 TLC 以点名性质的反例结束。模型只证明列出的有限状态和前提，不证明实现。

## InvokeRecovery

模型 [InvokeRecovery.tla](models/InvokeRecovery.tla)。进展只在依赖最终恢复、调用者公平重入、来源签发与准入步骤公平执行时成立。

| 性质                    | 守的规则                                                 | 代码位置                                                                                                              |
| ----------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `OneIdentityPerKey`     | 每个完整 tenant/consumer 键只有一个调用身份              | [testing-source.ts](../src/testing-source.ts) 的 `resolve`（核验资格后读唯一键，无 await 的写段分配 reservation）     |
| `ReturnedOriginal`      | 签发或准入结果未知后重入，返回原身份，不换身份           | [testing-source.ts](../src/testing-source.ts) 的 reserved/issued 状态；[runtime.ts](../src/runtime.ts) 的来源结果映射 |
| `ConflictPreserves`     | 同键异输入是冲突，不覆盖原 history 与原固定请求          | [ledger.ts](../src/ledger.ts)（按原 operation 和固定输入认回）                                                        |
| `SettledDoesNotRestart` | 已收场的调用不重新启动；只在首次 admitted 且未启动时启动 | [driver.ts](../src/driver.ts) 的原启动围栏与已接受启动唯一性                                                          |
| `PendingProgress`       | 依赖恢复后，每个 reserved 最终 admitted 或 settled       | [runtime.ts](../src/runtime.ts) 调用原 `admissions.admit`；[ledger.ts](../src/ledger.ts) 按原 operation 认回          |

| 配置                        | 种类 | 预期                                                       |
| --------------------------- | ---- | ---------------------------------------------------------- |
| `InvokeRecovery.cfg`        | 正控 | 全部不变式与 `PendingProgress` 成立                        |
| `InvokeRecovery-unsafe.cfg` | 负控 | 违反 `OneIdentityPerKey`（未知恢复改成再次分配并覆盖原键） |

## FactCustody

模型 [FactCustody.tla](models/FactCustody.tla)。它假设 call 域提交原子、来源只凭有效原 receipt 释放且对同一 receipt 的 ACK 幂等，只检查有限安全性。

| 性质                           | 守的规则                             | 代码位置                                                                                                                                                           |
| ------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SourceReleaseRequiresCustody` | 源释放前已有完整保管                 | [driver-facts.ts](../src/driver-facts.ts) 的 `createFactDriver`（只为已保存原 receipt 的批次经原 live/recover 发送 receipt）                                       |
| `DutyRetained`                 | 保存后仍有 pending 或 confirmed 责任 | [ledger-facts.ts](../src/ledger-facts.ts) 的 `decideReceiveFacts` 与 `commitBatch`；[ledger-fact-ack.ts](../src/ledger-fact-ack.ts) 的 `decideFactAcknowledgement` |
| `OriginalReceiptRetained`      | 原 receipt 不丢失、不替换            | [ledger-facts.ts](../src/ledger-facts.ts) 的 `decideReceiveFacts`                                                                                                  |
| `ConflictingEventNotSaved`     | 同一事件的异值不保存                 | [ledger-facts.ts](../src/ledger-facts.ts) 的 `decideReceiveFacts`                                                                                                  |
| `ConfirmedIsNotPending`        | 重投不复活已确认的责任               | [ledger-fact-ack.ts](../src/ledger-fact-ack.ts) 的 `decideFactAcknowledgement`（确认、操作回执与任务删除同一提交）                                                 |
| `CursorHasCustody`             | cursor 只越过已保管的批次            | [ledger-facts.ts](../src/ledger-facts.ts) 的 `commitBatch`；[ledger.ts](../src/ledger.ts) 的 `transact`                                                            |

| 配置                     | 种类 | 预期                                                  |
| ------------------------ | ---- | ----------------------------------------------------- |
| `FactCustody.cfg`        | 正控 | 全部不变式成立                                        |
| `FactCustody-unsafe.cfg` | 负控 | 违反 `SourceReleaseRequiresCustody`（未保管就源释放） |

## SettlementRelease

模型 [SettlementRelease.tla](models/SettlementRelease.tla)。它假设 custody、call、queue 三个域各自 CAS 原子、彼此没有共同事务，已存 final 的真实性是输入前提。

| 性质                             | 守的规则                                                       | 代码位置                                                                                                                                                                |
| -------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ResultRequiresConfirmedCustody` | 原结果提交前已有确认的独立保管；已应用但丢答不算确认           | [ledger.ts](../src/ledger.ts) 的 `preserveResult`；[ledger-settlement.ts](../src/ledger-settlement.ts) 的原 final 与稳定 retain 身份                                    |
| `OneOriginal`                    | 原版本与 delivery 只有一个赢家，竞争或重试不新增               | [ledger-settlement.ts](../src/ledger-settlement.ts) 的 `checkSettlement`                                                                                                |
| `CallDutyRetained`               | call 成立后 queue 责任留存，直到确认 queue 释放                | [ledger.ts](../src/ledger.ts) 的 `releaseQueue`；[ledger-start.ts](../src/ledger-start.ts) 的 `decideCloseQueueTask`                                                    |
| `ReleaseRequiresBasis`           | 只凭调用域已记录的释放依据删除条目                             | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueRelease`、`releaseBasisOf` 与 `decideLedgerRejected`（[ledger.ts](../src/ledger.ts) 的 `settleRejected` 调用） |
| `NoResurrection`                 | 释放后该调用没有条目；迟到的创建提交因断言调用域修订号而落不下 | [ledger.ts](../src/ledger.ts) 的 `order`；[ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueOrder`（队列提交以 `asserts` 断言调用域修订号）                      |
| `NoDoubleHold`                   | 原条目与同 key 下一个调用的名额不并存                          | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueHold`                                                                                                          |
| `QueueHoldsOnlyLive`             | 队列域只有计数器与活调用的条目；释放只删除条目                 | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueRelease`                                                                                                       |
| `CloseRequiresQueueConfirmation` | 关闭 call 责任前已有确认的 queue 释放                          | [ledger.ts](../src/ledger.ts) 的 `releaseQueue`；[ledger-start.ts](../src/ledger-start.ts) 的 `decideCloseQueueTask`                                                    |

| 配置                                          | 种类 | 预期                                                |
| --------------------------------------------- | ---- | --------------------------------------------------- |
| `SettlementRelease.cfg`                       | 正控 | 全部不变式成立                                      |
| `SettlementRelease-unsafe-custody.cfg`        | 负控 | 违反 `ResultRequiresConfirmedCustody`               |
| `SettlementRelease-unsafe-queue.cfg`          | 负控 | 违反 `CloseRequiresQueueConfirmation`               |
| `SettlementRelease-create-without-assert.cfg` | 负控 | 违反 `NoResurrection`（创建提交不断言调用域修订号） |
| `SettlementRelease-queue-before-call.cfg`     | 负控 | 违反 `NoResurrection`（调用域记录依据之前删除条目） |

## SuspendedSlots

模型 [SuspendedSlots.tla](models/SuspendedSlots.tla)。它是 3 个调用、名额 1、容量 2 的有界实例，不建模 FIFO 次序，释放依据只分 `physical-end` 与 `suspended-exclusion`，受理时的容量检查当作一笔原子提交。

| 性质                     | 守的规则                                                      | 代码位置                                                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CapacityBound`          | 持有名额的条目数不超过上限                                    | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueHold`                                                                                                                       |
| `RunningImpliesHeld`     | 正在运行的调用一定持有名额；停泊只停自己持有者的名额          | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueHold`（含 `keep` 分支）与 `decideQueuePark`；[ledger-record-start.ts](../src/ledger-record-start.ts) 的 `decideRecordStart` |
| `ParkedImpliesSuspended` | 停泊的条目对应的调用已提交暂停                                | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueuePark`                                                                                                                       |
| `OutstandingBound`       | 未终局条目（ready、held、parked）数不超过容量；停泊条目仍计入 | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueOrder`                                                                                                                      |
| `ReleaseRequiresBasis`   | 条目只凭调用域的释放依据删除                                  | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueRelease` 与 `releaseBasisOf`                                                                                                |
| `NoResurrection`         | 删除的条目不再出现：迟到的停泊或重新排队不重建它              | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueuePark` 与 `decideQueueRequeue`                                                                                               |
| `NoStrandedEntry`        | 收场的调用最终删除条目                                        | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueRelease`                                                                                                                    |
| `SuspendedReleasesSlot`  | 暂停且持有名额的调用最终释放名额                              | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueuePark`                                                                                                                       |
| `ReadyProgresses`        | 就绪的调用最终恢复运行或收场                                  | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueRequeue` 与 `decideQueueHold`；[ledger.ts](../src/ledger.ts) 的 `acceptDecision`                                            |

| 配置                                      | 种类 | 预期                                     |
| ----------------------------------------- | ---- | ---------------------------------------- |
| `SuspendedSlots.cfg`                      | 正控 | 全部不变式与时序性质成立（关闭死锁检查） |
| `SuspendedSlots-unsafe-early.cfg`         | 负控 | 违反 `ParkedImpliesSuspended`            |
| `SuspendedSlots-unsafe-skiphold.cfg`      | 负控 | 违反 `RunningImpliesHeld`                |
| `SuspendedSlots-unsafe-parkfree.cfg`      | 负控 | 违反 `OutstandingBound`                  |
| `SuspendedSlots-unsafe-norelease.cfg`     | 负控 | 违反 `NoStrandedEntry`（时序性质）       |
| `SuspendedSlots-unsafe-parkdelete.cfg`    | 负控 | 违反 `NoResurrection`（动作性质）        |
| `SuspendedSlots-unsafe-parkanyholder.cfg` | 负控 | 违反 `RunningImpliesHeld`                |

## BackgroundWaits

模型 [BackgroundWaits.tla](models/BackgroundWaits.tla)。它是 2 个调用、名额 1 的有界实例，只看一次调用的前后台关系、暂停时等的那种 Ask、控制、收场与名额；等待被答与被关竞争同一次提交，交付的细节（占位与 final 怎样送到消费者）只数份数。契约不声明能在后台等的 Ask 记作 `askFg`，例如 `Ask` 工具的提问与动作放行；声明了的记作 `askBg`，例如等另一个 agent 的报告，与 `human-intervention-tool` 的 `hitlBackgroundWait`（作者声明了能在后台等人）。

| 性质                                            | 守的规则                                                                               | 代码位置                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `BackgroundWaitsOnlyWhereDeclared`              | 后台在等的只会是契约声明能在后台等的 Ask                                               | [ledger-background.ts](../src/ledger-background.ts) 的 `mayWaitInBackground`；[ledger-facts.ts](../src/ledger-facts.ts) 的 `refuseOrder`；[ledger-suspension.ts](../src/ledger-suspension.ts) 的 `runningCall`                                                                                                                                   |
| `ForegroundAskStaysForeground`                  | 契约没有声明能在后台等的 Ask 永远在前台                                                | 同上：`human-intervention-tool` 的 `hitlDecisionWait` 不声明 `background`，缺省是 `never`；转后台的判定是 [ledger-background.ts](../src/ledger-background.ts) 的 `backgroundCell`，它看当前等待的契约，不看状态里登记完没有                                                                                                                      |
| `PlaceholderOnlyBackground`                     | 占位只给转了后台的调用，至多一份；占位不撤，所以它也守住「后台不回前台」               | [ledger-decider.ts](../src/ledger-decider.ts) 的 `launchedPlaceholder` 与 `acceptedRelation`；暂停、恢复与收场不改关系：[ledger-state.ts](../src/ledger-state.ts) 的 `keptRelation` 与 `resumePlanningBody`，[ledger-suspension.ts](../src/ledger-suspension.ts)、[ledger-resumption.ts](../src/ledger-resumption.ts) 里用 `keptRelation` 的四处 |
| `OneFinal`                                      | final 恰好一份，只在收场之后                                                           | [ledger-control.ts](../src/ledger-control.ts) 的 `decideSuspendedControl`；[ledger-settlement.ts](../src/ledger-settlement.ts)                                                                                                                                                                                                                   |
| `RunCancelNeverEndsBackground`                  | 原 Run 取消（`withdraw` 的 `foreground-and-unadmitted`）够不到后台调用，暂停中的也一样 | [ledger-control.ts](../src/ledger-control.ts) 的 `decideControl` 与 `outOfReach`                                                                                                                                                                                                                                                                 |
| `SuspendedHoldsNoSlot`                          | 暂停（不论前后台）不持有名额                                                           | 暂停的关系由 [ledger-state.ts](../src/ledger-state.ts) 的 `keptRelation` 保持，停泊照 `SuspendedSlots` 的路径走                                                                                                                                                                                                                                  |
| `SlotsWithinLimit`                              | 持有名额的调用数不超过上限                                                             | [ledger-start.ts](../src/ledger-start.ts) 的 `decideQueueHold`                                                                                                                                                                                                                                                                                   |
| `StopOutlivesSuspension`、`StoppedNeverResumes` | 运行中受理的停止，这一段以暂停退出时由收场兑现，中途不恢复（TL-91）                    | [driver.ts](../src/driver.ts) 的第一条职责；[ledger-control-ends.ts](../src/ledger-control-ends.ts) 的 `standingEnd`；[ledger-control.ts](../src/ledger-control.ts) 的 `decideStandingEnd`                                                                                                                                                       |
| `MoveKeepsWait`                                 | 正等着的调用转后台时，等待原样留着，不重开、不收场                                     | [ledger-background.ts](../src/ledger-background.ts) 的 `backgroundCell`；[ledger-control.ts](../src/ledger-control.ts) 的 `moveToBackground`                                                                                                                                                                                                     |

| 配置                                      | 种类 | 预期                                                 |
| ----------------------------------------- | ---- | ---------------------------------------------------- |
| `BackgroundWaits.cfg`                     | 正控 | 全部不变式与时序性质成立（关闭死锁检查，660 个状态） |
| `BackgroundWaits-unsafe-bganywait.cfg`    | 负控 | 违反 `BackgroundWaitsOnlyWhereDeclared`              |
| `BackgroundWaits-unsafe-movesanywait.cfg` | 负控 | 违反 `BackgroundWaitsOnlyWhereDeclared`              |
| `BackgroundWaits-unsafe-runcancel.cfg`    | 负控 | 违反 `RunCancelNeverEndsBackground`                  |
| `BackgroundWaits-unsafe-waitslot.cfg`     | 负控 | 违反 `SuspendedHoldsNoSlot`                          |
| `BackgroundWaits-unsafe-stoplost.cfg`     | 负控 | 违反 `StopOutlivesSuspension`（时序性质）            |

## RefusedRuns

模型 [RefusedRuns.tla](models/RefusedRuns.tla)。它是一次调用、至多两段（首次启动与一次恢复）的有界实例。环境、启动守卫与启动的权威合成一个答复，因为它们的拒绝走同一条规则；名额一时不够算答不出；环境的准备与丢失不建模。答复的一方可以说不准、之后又说得准，反过来也一样；说不准时手边那份看上去可能和受理时的不同。首次启动按受理时的入口判，看上去不同就算拒绝：一段也没跑过。

| 性质                   | 守的规则                                                                                 | 代码位置                                                                                                                                                                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NothingRanIsTrue`     | 说「没有执行」的，真的一段也没被受理过                                                   | [ledger-suspended-end.ts](../src/ledger-suspended-end.ts) 的 `endAtCheckpoint`（效果一律未知）；[ledger-record-start.ts](../src/ledger-record-start.ts) 的 `decideRecordStart` 按启动的种类分两路                                                                                         |
| `OnlyTrueRefusalEnds`  | 等过的只在它要的东西真没了时以拒绝收场，说不准的照旧等                                   | [command-standing.ts](../../tool-host-local/src/command-standing.ts) 的 `commandStanding`；[target-policy.ts](../../../../apps/harness-server/src/rows/tool-runtime/target-policy.ts) 的 `standingTarget`；[refusal.ts](../src/refusal.ts) 的 `refusalIn`                                 |
| `NoAnswerEndsNothing`  | 答不出的不收场，首次启动也一样                                                           | [driver-environment.ts](../src/driver-environment.ts) 的 `createEnvironmentAsking`；[driver.ts](../src/driver.ts) 的 `refusedEnvironment`；[driver-binding.ts](../src/driver-binding.ts) 的 `invoke`                                                                                      |
| `AnswerGoesToWhoAsked` | 人的答复与存下的状态只交给当初问的那一方，而且放行所读的事实都没变                       | [command-standing.ts](../../tool-host-local/src/command-standing.ts) 的 `termsOf`；[target-policy.ts](../../../../apps/harness-server/src/rows/tool-runtime/target-policy.ts) 的 `inSource`（当场再列一次）；[entry-sources.ts](../../tool-host-local/src/entry-sources.ts) 的 `selected` |
| `RefusedWasNotTaken`   | 启动意图已记下的，由权威排除之后才收场                                                   | [driver.ts](../src/driver.ts) 的 `refuseResumeStart`、`rejectUnstarted`                                                                                                                                                                                                                   |
| `UnusedAnswerIsTold`   | 恢复被拒时，结局里说出答复没用上                                                         | [ledger-refused-resume.ts](../src/ledger-refused-resume.ts) 的 `refusedResumeWrites`                                                                                                                                                                                                      |
| `StopEndsByName`       | 已受理的停止算数：恢复被拒时仍以停止的名义收场                                           | 同上：`standingEnd` 先于拒绝                                                                                                                                                                                                                                                              |
| `RefusalEnds`          | 确定的拒绝不无限等（时序性质，要求推进公平）                                             | [driver.ts](../src/driver.ts) 的 `refuseResume`；[driver-resumption.ts](../src/driver-resumption.ts) 的 `refuse`；[ledger-refused-resume.ts](../src/ledger-refused-resume.ts) 的 `decideRefusedResume`                                                                                    |
| `UnclearGoesOn`        | 说不准不把调用困住：总还有说得准的时候，要的东西一直在，等到答复的调用接着跑（时序性质） | [entry-sources.ts](../../tool-host-local/src/entry-sources.ts) 的 `look`（当场请来源列一次）；[driver.ts](../src/driver.ts) 的 `scheduleLater`                                                                                                                                            |

| 配置                                   | 种类 | 预期                                                 |
| -------------------------------------- | ---- | ---------------------------------------------------- |
| `RefusedRuns.cfg`                      | 正控 | 全部不变式与时序性质成立（关闭死锁检查，194 个状态） |
| `RefusedRuns-unsafe-refusedwaits.cfg`  | 负控 | 违反 `RefusalEnds`（时序性质；旧行为）               |
| `RefusedRuns-unsafe-asunstarted.cfg`   | 负控 | 违反 `NothingRanIsTrue`（旧行为）                    |
| `RefusedRuns-unsafe-noneends.cfg`      | 负控 | 违反 `NoAnswerEndsNothing`                           |
| `RefusedRuns-unsafe-differsends.cfg`   | 负控 | 违反 `OnlyTrueRefusalEnds`（旧行为）                 |
| `RefusedRuns-unsafe-partialterms.cfg`  | 负控 | 违反 `AnswerGoesToWhoAsked`（旧行为）                |
| `RefusedRuns-unsafe-stalelisting.cfg`  | 负控 | 违反 `AnswerGoesToWhoAsked`                          |
| `RefusedRuns-unsafe-blindrefusal.cfg`  | 负控 | 违反 `RefusedWasNotTaken`                            |
| `RefusedRuns-unsafe-answerdropped.cfg` | 负控 | 违反 `UnusedAnswerIsTold`                            |
| `RefusedRuns-unsafe-stopforgotten.cfg` | 负控 | 违反 `StopEndsByName`                                |

## CallLifecycle

模型 [CallLifecycle.tla](models/call-lifecycle/CallLifecycle.tla)。它假设消费者先保存再确认、保存后不重发，`ack-before-save` 与 `consumer-resends-after-save` 是这两条前提的负控；清扫删除与并发写入的竞争不建模。

| 性质                    | 守的规则                                             | 代码位置                                                                                                                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AtMostOnce`            | 同一标识的函数至多执行一次                           | [ledger-decider.ts](../src/ledger-decider.ts) 的 `ADMITTED_NOT_DUE`（受理撤销到期项）与 `decideRelease`（只在确认后排期删除）                                                                                                                              |
| `RemovedOnlyAfterSaved` | 调用域只在消费者保存结果之后删除                     | [ledger-decider.ts](../src/ledger-decider.ts) 的 `decideRelease`；[ledger-sweep.ts](../src/ledger-sweep.ts) 的 `removeCall`                                                                                                                                |
| `NoOrphanDue`           | 没有记录的域没有到期项                               | [ledger-store.ts](../src/ledger-store.ts) 的 `drop` 写（删除整个域及其到期项）                                                                                                                                                                             |
| `IdleIsScheduled`       | 不再被写的域有删除时刻；迟到操作写下的排除记录也排期 | [ledger-decider.ts](../src/ledger-decider.ts) 的 `removalInstant`；[ledger.ts](../src/ledger.ts) 的 `fenced`（空域排 `now + G`）                                                                                                                           |
| `BodyKept`              | 卸载正文在保存期限内可读                             | [ledger-decider.ts](../src/ledger-decider.ts) 的 `removalInstant`（不早于各正文期限）；[ledger.ts](../src/ledger.ts) 的 `releaseDelivery`                                                                                                                  |
| `NoOrphanBytes`         | 域删除后正文存储里不留它的字节                       | [ledger-sweep.ts](../src/ledger-sweep.ts) 的 `sweep`（`body:` 到期项排在 [ledger-store.ts](../src/ledger-store.ts) 的 `CALL_DUE_KEY` 之前）                                                                                                                |
| `NotRemovedWhileBusy`   | 有待办或宿主记录仍被引用时不删除                     | [ledger-sweep.ts](../src/ledger-sweep.ts) 的 `quiet` 与 `postpone`；[call-records.ts](../../tool-host-local/src/call-records.ts) 的 `createLocalCallRecords`；[environment-state.ts](../../tool-host-local/src/environment-state.ts) 的 `callAcquisitions` |
| `RemovalNotEarly`       | 带正文的调用不早于正文期限删除                       | [ledger-decider.ts](../src/ledger-decider.ts) 的 `removalInstant`                                                                                                                                                                                          |
| `EventuallyAcked`       | 已保存的结果会被确认                                 | [ledger-decider.ts](../src/ledger-decider.ts) 的 `decideRelease`                                                                                                                                                                                           |
| `EventuallyRemoved`     | 已排期的域到点后不再停留                             | [ledger-sweep.ts](../src/ledger-sweep.ts) 的 `sweep`、`postpone` 与 `removeCall`                                                                                                                                                                           |

| 配置                                            | 种类 | 预期                                                        |
| ----------------------------------------------- | ---- | ----------------------------------------------------------- |
| `CallLifecycle-positive.cfg`                    | 正控 | 全部不变式成立                                              |
| `CallLifecycle-progress.cfg`                    | 正控 | `EventuallyAcked` 与 `EventuallyRemoved` 成立（`FairSpec`） |
| `CallLifecycle-reclaim-before-ack.cfg`          | 负控 | 违反 `RemovedOnlyAfterSaved`                                |
| `CallLifecycle-ack-before-save.cfg`             | 负控 | 违反 `RemovedOnlyAfterSaved`                                |
| `CallLifecycle-consumer-resends-after-save.cfg` | 负控 | 违反 `AtMostOnce`                                           |
| `CallLifecycle-release-ignores-body.cfg`        | 负控 | 违反 `BodyKept`                                             |
| `CallLifecycle-sweep-before-due.cfg`            | 负控 | 违反 `BodyKept`                                             |
| `CallLifecycle-delete-without-unschedule.cfg`   | 负控 | 违反 `NoOrphanDue`                                          |
| `CallLifecycle-exclusion-without-due.cfg`       | 负控 | 违反 `IdleIsScheduled`                                      |
| `CallLifecycle-drop-before-body-bytes.cfg`      | 负控 | 违反 `NoOrphanBytes`                                        |
| `CallLifecycle-drop-while-busy.cfg`             | 负控 | 违反 `NotRemovedWhileBusy`                                  |

## ProgramChildren

模型 [ProgramChildren.tla](models/program-children/ProgramChildren.tla)。它是 3 个位置的有界实例。父调用域与每个子调用域各自原子提交，两者之间没有共同事务；子调用的启动与屏障在同一个启动排序域里排先后。它假设放行判断在取消生效之后不再放行；人可能永远不答，所以进展只在屏障成立之后承诺。不建模名额与结果的内容。动作名对应父调用域的登记、交出、排除、承接与关闭这几种提交。

| 性质                       | 守的规则                                                 |
| -------------------------- | -------------------------------------------------------- |
| `StartAtMostOnce`          | 同一位置的函数至多执行一次                               |
| `NoLateRegistration`       | 关闭之后没有新的位置被登记                               |
| `NoStartBehindFence`       | 屏障范围之内的子调用不在屏障之后首次启动                 |
| `CompletedMeansSettled`    | 报完成时每个位置已排除或已承接，被承接的子调用已真实收场 |
| `ClosedKeepsCause`         | 关闭过的程序不报完成，结局就是关闭的原因                 |
| `NoOrphanChild`            | 每个被受理的子调用都在位置表里，不会被记成已排除         |
| `WithdrawSparesBackground` | 撤回前台与未受理不停屏障成立时已在后台的子调用           |
| `AdmittedOnlyIfAllowed`    | 没有放行就没有子调用                                     |
| `ClosedSettles`            | 屏障成立之后每个位置最终都有交代（`FairSpec`）           |

| 配置                                            | 种类 | 预期                                               |
| ----------------------------------------------- | ---- | -------------------------------------------------- |
| `ProgramChildren-positive.cfg`                  | 正控 | 全部不变式成立                                     |
| `ProgramChildren-progress.cfg`                  | 正控 | `ClosedSettles` 成立（`FairSpec`）                 |
| `ProgramChildren-register-after-close.cfg`      | 负控 | 违反 `NoLateRegistration`（关闭之后仍接受登记）    |
| `ProgramChildren-start-after-close.cfg`         | 负控 | 违反 `NoStartBehindFence`（启动不核屏障）          |
| `ProgramChildren-finish-early.cfg`              | 负控 | 违反 `CompletedMeansSettled`（正文返回就报完成）   |
| `ProgramChildren-withdraw-stops-background.cfg` | 负控 | 违反 `WithdrawSparesBackground`（撤回时不看范围）  |
| `ProgramChildren-exclude-without-fence.cfg`     | 负控 | 违反 `NoOrphanChild`（记排除而不排除受理操作）     |
| `ProgramChildren-redeliver.cfg`                 | 负控 | 违反 `StartAtMostOnce`（重送建出新的执行）         |
| `ProgramChildren-no-close-exclude.cfg`          | 负控 | 违反 `ClosedSettles`（关闭之后不处置已登记的位置） |

## ProgramBackground

模型 [ProgramBackground.tla](models/program-background/ProgramBackground.tla)。它在 `ProgramChildren` 上加了父调用自己的前后台关系，是 2 个位置的有界实例；`ProgramChildren` 是父调用一直在前台的 3 个位置的实例，原样保留。初态里父调用在前台与在后台都取，所以发起即后台与执行中转后台是同一个变量的两个初值。它另建模位置在等人：准入在等人答复，或子调用暂停在等人的等待上。它还建模发问方发问时带的关系，与发起父调用的那一方还在不在：发问方被告知之后才改口，所以它带的关系可能落后；父调用转了后台，发起它的那一方就可以结束。它假设子调用最终收场，后台的回答者的依赖最终可用；人可能永远不答，所以前台不承诺每个位置都有结论。不建模名额、结果的内容与回答者之间的消息丢失。「问」与「在位置表提交结论」在模型里是一步。

| 性质                     | 守的规则                                                                         |
| ------------------------ | -------------------------------------------------------------------------------- |
| `BackgroundAsksNoOne`    | 父调用在后台时，名下没有任何位置在等人                                           |
| `HostFollowsRelation`    | 结论由父调用当时的等待者给出：前台是还在等它的那一方，后台是不依附那一方的回答者 |
| `OneConclusion`          | 回答者换手不给同一个位置两个结论                                                 |
| `WithdrawOnlyForeground` | 撤回前台与未受理只关得掉当时还在前台的父调用                                     |
| `BackgroundJudges`       | 父调用在后台时，每个已登记的位置一定有结论或被排除（`FairSpec`）                 |
| `BackgroundEnds`         | 正文返回了的后台父调用一定收场（`FairSpec`）                                     |
| `SaidFollowsRelation`    | 发问方带「后台」发问时，父调用确实在后台                                         |
| `ForegroundHasItsStep`   | 父调用还在前台时，发起它的那一方一定还在                                         |
| `ProgramChildren` 的九条 | 加了关系之后原样成立                                                             |

| 配置                                                                                                                                            | 种类 | 预期                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------- |
| `ProgramBackground-positive.cfg`                                                                                                                | 正控 | 全部不变式成立                                                                                              |
| `ProgramBackground-progress.cfg`                                                                                                                | 正控 | `ClosedSettles`、`BackgroundJudges`、`BackgroundEnds` 成立（`FairSpec`）                                    |
| `ProgramBackground-foreground-waits.cfg`                                                                                                        | 负控 | 违反 `ForegroundJudges`：前台有一张没人答的卡时位置没有结论，所以进展只对后台承诺                           |
| `ProgramBackground-no-answer-after-run.cfg`                                                                                                     | 负控 | 违反 `BackgroundJudges`：只有发起父调用的那一方能告知改问时，它结束之后发问方一直带着「前台」，位置没有结论 |
| `ProgramBackground-transfer-while-asking.cfg`                                                                                                   | 负控 | 违反 `BackgroundAsksNoOne`（有位置在等人时也转后台）                                                        |
| `ProgramBackground-ask-in-background.cfg`                                                                                                       | 负控 | 违反 `BackgroundAsksNoOne`（后台的准入也等人）                                                              |
| `ProgramBackground-child-asks-in-background.cfg`                                                                                                | 负控 | 违反 `BackgroundAsksNoOne`（后台的父调用名下子调用还能开等人的等待）                                        |
| `ProgramBackground-step-judges-background.cfg`                                                                                                  | 负控 | 违反 `HostFollowsRelation`（父调用在后台了仍由前台的那一方判）                                              |
| `ProgramBackground-rejudge.cfg`                                                                                                                 | 负控 | 违反 `OneConclusion`（对已有结论的位置再判一次）                                                            |
| `ProgramBackground-withdraw-reaches-background.cfg`                                                                                             | 负控 | 违反 `WithdrawOnlyForeground`（撤回前台够得着后台的父调用）                                                 |
| `ProgramBackground-register-after-close.cfg`、`-start-after-close.cfg`、`-finish-early.cfg`、`-withdraw-stops-background.cfg`、`-redeliver.cfg` | 负控 | 各违反 `ProgramChildren` 里同名配置违反的那一条                                                             |
