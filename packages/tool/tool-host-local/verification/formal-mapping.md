# tool-host-local 形式模型对照

每节一个模型：上表是它检查的性质、守的规则和实现模型动作的源码位置，下表是每个配置的种类与预期的 TLC 结果。正控要求 TLC 完成检查且没有错误；负控只开一处违约，要求 TLC 以点名性质的反例结束；见证是否定命题的反例，只说明那条轨迹可达。模型只证明列出的有限状态和前提，不证明源码精化；源码与模型的对应由本页与所列用例维护。超出有限范围的推广见[证明](proofs/start-fence-and-backoff.md)。

## StartFence

模型 [StartFence.tla](models/StartFence.tla)：一个租户、一个调用、一个 start、一个守卫资源；`clock` 是 host 域的修订顺序。多个 start、多个守卫、`permitRequirements` 的 required 与 unavailable 分支、跨进程不展开。

| 编号 | 性质                              | 守的规则                                                 | 代码位置与守卫                                                                                                                                            |
| ---- | --------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1   | `OneAcceptancePerStart`           | 一个 start 至多一条受理记录，至多一次 launch             | [start-coordinator.ts](../src/start-coordinator.ts) 的 `consume`（受理提交同时删 permit，之后 `progressOf` 认回）；`tests/start-fence-properties.spec.ts` |
| P2   | `FenceHolds`                      | 失效先提交，就围住此前签发的全部 permit                  | `invalidate` 守卫修订加一与 `InvalidationRecord` 同一提交；`consume` 比较 permit 里每个守卫修订；同一用例文件                                             |
| P3   | `NotStartedExcludes`              | inspect 答 not-started 之前签发的 permit，之后不能被受理 | `inspect` 的 `ExclusionRecord` 与删 permit 同一提交                                                                                                       |
| P4   | `ExclusionAndAcceptanceExclusive` | 已排除的调用没有受理；已受理的调用不能被排除             | `exclude` 的调用级 `RejectionRecord`；已有受理答 `conflict`                                                                                               |
| P5   | `GuardAdvancesPerOperation`       | 重送的失效认回首次证据，守卫每个操作只前进一次           | `invalidationKey`                                                                                                                                         |
| P6   | `OneDecision`                     | 一个 start 不能既受理又拒绝                              | `consume` 的决定次序                                                                                                                                      |
| T    | 无（只有守卫）                    | 他租户主体的操作一律 denied，不写记录                    | `tests/start-tenant-isolation.spec.ts`、`tests/start-fence-properties.spec.ts`                                                                            |

P2 的守卫以失效证据返回的那一步作为围栏点，比模型的提交点弱：提交已生效而答复丢失时，守卫不判断。

| 配置                                         | 种类 | 预期                                                               |
| -------------------------------------------- | ---- | ------------------------------------------------------------------ |
| `StartFence.cfg`                             | 正控 | 全部不变式成立                                                     |
| `StartFence-wide.cfg`                        | 正控 | 全部不变式成立（MaxPrepares=3、MaxInvalidations=3、MaxConsumes=6） |
| `StartFence-unsafe-stale-guard.cfg`          | 负控 | 违反 `FenceHolds`                                                  |
| `StartFence-unsafe-double-accept.cfg`        | 负控 | 违反 `OneAcceptancePerStart`                                       |
| `StartFence-unsafe-inspect-keeps-permit.cfg` | 负控 | 违反 `NotStartedExcludes`                                          |
| `StartFence-unsafe-resend-readvances.cfg`    | 负控 | 违反 `GuardAdvancesPerOperation`                                   |
| `StartFence-unsafe-exclude-accepted.cfg`     | 负控 | 违反 `ExclusionAndAcceptanceExclusive`                             |

## StartConsume

模型 [StartConsume.tla](models/start-consume/StartConsume.tla)：permit 与受理在每个调用自己的域，守卫与失效在租户级 `start-guards` 域，两个域没有共同的修订顺序。它检查受理提交断言守卫域修订号是否足以让受理与失效线性化。两个调用，没有公平性，不检查进展。

| 性质                     | 守的规则                                             | 代码位置                                                                                                                                                                                                                                                      |
| ------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AcceptedAtCurrentGuard` | 每条受理记录的 permit 版本等于它提交那一刻的守卫版本 | [start-coordinator.ts](../src/start-coordinator.ts) 的 `consume` 返回 `assertGuards`，受理以 `asserts` 断言 `start-guards` 域修订号提交；[host-domains.ts](../src/host-domains.ts) 生成域名；`tests/start-coordinator.spec.ts` 在读守卫之后、提交之前注入失效 |
| `FenceAfterReturn`       | 失效的答复返回之后，再提交的受理不基于更旧的版本     | `invalidate` 提交之后才回复证据                                                                                                                                                                                                                               |
| `OneAcceptancePerCall`   | 每个调用至多一条受理                                 | 调用域 `start@<call>` 的受理记录                                                                                                                                                                                                                              |

实现比对的是本轮读到的守卫域修订号，并先核了 permit 里每个守卫修订号等于本轮读到的值，所以与模型的比对等价；不相关守卫的失效也会让受理冲突重试，不改变性质。

| 配置                              | 种类 | 预期                          |
| --------------------------------- | ---- | ----------------------------- |
| `StartConsume-positive.cfg`       | 正控 | 全部不变式成立                |
| `StartConsume-drop-assertion.cfg` | 负控 | 违反 `AcceptedAtCurrentGuard` |

## DeliveryBackoff

模型 [DeliveryBackoff.tla](models/DeliveryBackoff.tla)。退避状态只在内存里，模型不含进程重启，假设 `now()` 不后退。模型的 `End` 在转移的那一刻释放表项；源码在 worker 下一次观察到离开时释放，延迟至多一个重试间隔。

| 编号 | 性质                                   | 守的规则                                                                         | 代码位置与守卫                                                                                                                                                                                        |
| ---- | -------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1   | `PushesPaced`                          | 连续第 k 次没有保存的推送不早于前 k−1 次等待之和，不论接收方答的是什么           | [delivery-pacing.ts](../src/delivery-pacing.ts) 的 `pace` 与 `away`；`tests/delivery/backoff-bound.spec.ts`、`tests/delivery/unavailable-receiver.spec.ts`、`tests/delivery/receiver-failure.spec.ts` |
| Q2   | `DelayCapped`                          | 等待不超过 `maxMs`                                                               | `pace`：`delay = last ? min(2·last, maxMs) : initialMs`                                                                                                                                               |
| Q3   | `OwedUntilSaved`                       | unavailable 与确定失败都不结束交付责任                                           | `push` 只在保存后 `settled` 并 `state.save`                                                                                                                                                           |
| Q5   | `WarnPerPacedPush`                     | 每次答 unavailable 的推送写一条具名 warn，带下一次的等待                         | `unavailable` 里的 `input.say`                                                                                                                                                                        |
| Q6   | `WarnPerDefiniteFailure`               | 每次确定失败（denied、invalid、异常）写一条具名 warn，带下一次的等待，交付仍待推 | `failed`；`push` 与 `receiverOf` 的 `try`；`tests/delivery/receiver-failure.spec.ts`                                                                                                                  |
| Q7   | `TableFollowsDelivery`、`TableBounded` | 只有仍待推的交付有表项，表的大小不超过在途交付数                                 | `unpaceCall`（撤权）、`retainPaced`（run 结束）、`release`（执行器放弃）、`paced.clear()`（关闭）；`tests/delivery/receiver-failure.spec.ts`、`tests/executor-retirement.spec.ts`                     |
| L    | 无（只有守卫）                         | 等待结束后的驱动一定推送                                                         | `tests/delivery/backoff-bound.spec.ts`                                                                                                                                                                |

| 配置                                             | 种类 | 预期                                                                  |
| ------------------------------------------------ | ---- | --------------------------------------------------------------------- |
| `DeliveryBackoff.cfg`                            | 正控 | 全部不变式成立（一个交付）                                            |
| `DeliveryBackoff-table.cfg`                      | 正控 | 全部不变式成立，含 `TableFollowsDelivery`、`TableBounded`（两个交付） |
| `DeliveryBackoff-unsafe-hot-loop.cfg`            | 负控 | 违反 `PushesPaced`（推送从不等）                                      |
| `DeliveryBackoff-unsafe-no-cap.cfg`              | 负控 | 违反 `DelayCapped`                                                    |
| `DeliveryBackoff-unsafe-hot-loop-on-failure.cfg` | 负控 | 违反 `PushesPaced`（确定失败之后不等，下一轮驱动立刻再推）            |
| `DeliveryBackoff-unsafe-drop.cfg`                | 负控 | 违反 `OwedUntilSaved`                                                 |
| `DeliveryBackoff-unsafe-drop-on-failure.cfg`     | 负控 | 违反 `OwedUntilSaved`（确定失败结束了交付）                           |
| `DeliveryBackoff-unsafe-silent.cfg`              | 负控 | 违反 `WarnPerPacedPush`                                               |
| `DeliveryBackoff-unsafe-silent-failure.cfg`      | 负控 | 违反 `WarnPerDefiniteFailure`                                         |
| `DeliveryBackoff-unsafe-keep-on-end.cfg`         | 负控 | 违反 `TableBounded`                                                   |
| `DeliveryBackoff-unsafe-keep-on-end-entry.cfg`   | 负控 | 违反 `TableFollowsDelivery`                                           |

## DormantCalls

模型 [DormantCalls.tla](models/DormantCalls.tla)：一个暂停等人的调用与一个进程里的执行器，检查休眠之后怎样被找回。多个调用与容量、控制的提示、进程重启不展开（它们走同一条 `Scan` 路）。

| 性质                 | 守的规则                                  | 代码位置                                                                                                                                                                                                         |
| -------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DecisionTaken`      | 决定出现之后终被调用接受，提示丢失时也是  | [recovery-scans.ts](../src/recovery-scans.ts) 的按租户重扫                                                                                                                                                       |
| `HintIsEnough`       | 提示排入的那一次 run 就接受决定，不等扫描 | [runtime-executor.ts](../src/runtime-executor.ts) 的 `entryOf`（不在表里的调用读恢复，有工作就 `remember`）；休眠的退场在 run 返回之前完成（[instance-host.ts](../src/instance-host.ts) 对同一调用串行地跑 run） |
| `DormantIsNotTicked` | 定时器不重排已离开内存表的调用            | 重试 interval 只对表里未完成、未休眠的条目调 `instances.schedule`                                                                                                                                                |
| `WaitingLeavesTable` | 等人而无事可做的调用离开内存表            | 运行答 `idle` 且 `waitsForPerson` 成立时置 `dormant`，经 `retire` 移出                                                                                                                                           |

源码一侧的守卫是 `tests/runtime-composition/checkpoint.spec.ts` 的休眠用例。

| 配置                                      | 种类 | 预期                                  |
| ----------------------------------------- | ---- | ------------------------------------- |
| `DormantCalls.cfg`                        | 正控 | 全部性质成立（带 `-deadlock`）        |
| `DormantCalls-unsafe-no-rescan.cfg`       | 负控 | 违反 `DecisionTaken`（时序性质）      |
| `DormantCalls-unsafe-no-reentry.cfg`      | 负控 | 违反 `HintIsEnough`（动作性质）       |
| `DormantCalls-unsafe-no-dormant.cfg`      | 负控 | 违反 `WaitingLeavesTable`（时序性质） |
| `DormantCalls-unsafe-leave-after-run.cfg` | 负控 | 违反 `HintIsEnough`（动作性质）       |

## EnvironmentPreparation

模型 [EnvironmentPreparation.tla](models/EnvironmentPreparation.tla)：租户 A 有两项原操作，B 有一项；全局容量检查 1 与 2，每租户在途上限 1；正权重 DRR 抽象为选择任一有容量的租户队首，不证明加权份额或公平进展。原 tenant、call、operation、adoption、摘要、用途、固定请求与获取输入用八元组比较身份。没有公平前提，不检查进展。

外部前提由别的拥有者承担，模型只把它们编码成动作守卫：同一完整原获取键不重复分配；Tool 的 `excluded` 封住此前请求的迟到分配；执行环境的 `notAllocated` 是原键终局，不能翻成 `excluded`；首次采用只签发一次租约；外部 released 与排除回执真实且绑定原操作；资格裁定可信。

| 性质                                  | 守的规则                                                                 | 代码位置                                                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `LocalRefusalVacates`                 | 本地拒绝完成即无未发送占额                                               | [scheduled-environment.ts](../src/scheduled-environment.ts) 的 `pump` 与 `check` 的拒绝分支（诊断返回前撤回预占） |
| `SentDutyRetained`                    | 已发送而结局未知、已分配与待清理的责任继续占额                           | 同上；释放只在确认关闭后返额                                                                                      |
| `NoInventedExternalFinal`             | 未发送失败不铸造外部终局                                                 | 同上                                                                                                              |
| `OriginalRequestsOnly`                | 原请求的完整身份不改变                                                   | 同上的 `sendPreparation` 与 `queryPreparation`                                                                    |
| `OriginalAdapterAtForward`            | 外层等待恢复后仍沿原适配器转发                                           | `enqueue.dispatch`、`inspectOrRecognize` 与 `inspectPreparation` 在恢复后先核 retired，再同步调 `adoptionGuard`   |
| `QuotaBounds`                         | 总占额与每租户占额不超过边界                                             | `pump`                                                                                                            |
| `InspectNeverAdopts`                  | inspect 不产生首次采用                                                   | `inspectOrRecognize` 只查询                                                                                       |
| `NoColdAdoption`、`NoRetiredAdoption` | 丢了原登记或已退休，不能产生新采用                                       | 退休守卫与原登记核对                                                                                              |
| `ClosedNeverRequeues`                 | 已退休项不重新进入排队与预占                                             | 同上                                                                                                              |
| `EERejectionIsTerminal`               | 执行环境的 `notAllocated` 不重排，不变成首次分配                         | `checkedPreparationProgress`                                                                                      |
| `LocalFailureLeavesBSchedulable`      | A 本地失败后，合法、有容量的 B 队首仍能被调度（`ENABLED`，不是时序进展） | `pump` 按租户取队首                                                                                               |

| 配置                                       | 种类 | 预期                                                                                      |
| ------------------------------------------ | ---- | ----------------------------------------------------------------------------------------- |
| `EnvironmentPreparation.cfg`               | 正控 | 全部不变式成立（全局容量 2）                                                              |
| `EnvironmentPreparation-one-slot.cfg`      | 正控 | 全部不变式成立（全局容量 1）                                                              |
| `EnvironmentPreparation-leak.cfg`          | 负控 | 违反 `LocalRefusalVacates`                                                                |
| `EnvironmentPreparation-inspect.cfg`       | 负控 | 违反 `InspectNeverAdopts`                                                                 |
| `EnvironmentPreparation-cold.cfg`          | 负控 | 违反 `NoColdAdoption`                                                                     |
| `EnvironmentPreparation-retired.cfg`       | 负控 | 违反 `NoRetiredAdoption`                                                                  |
| `EnvironmentPreparation-forward.cfg`       | 负控 | 违反 `OriginalAdapterAtForward`（撤掉转发前的原采用守卫）                                 |
| `EnvironmentPreparation-witness-b.cfg`     | 见证 | `NeverBWhileADiagnosticWaits` 有反例：A 仍等诊断时 B 实际可发送                           |
| `EnvironmentPreparation-witness-quota.cfg` | 见证 | `NeverTwoTenantsWithAQueued` 有反例：A 有第二项排队，同时 A、B 各有一个在途（全局容量 2） |

## EnvironmentDriver

模型 [EnvironmentDriver.tla](models/EnvironmentDriver.tla)：驱动至多两次 step，每次可遇到 allocated、prepared、pending、unknown、unavailable 或身份不符的答复，取消与原采用变化可在等待之间发生。它不证明驱动与宿主的整个组合。

| 性质                                           | 守的规则                         | 代码位置                                                                                                                  |
| ---------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `OneExtraPreparePerStep`                       | 每步追加的 prepare 至多一次      | [driver.ts](../../tool/src/driver.ts) 的 `askEnvironment` 与 `continueAllocation`；`tool/tests/driver-allocation.spec.ts` |
| `OnlyPreparedCached`、`OnlyPreparedExecutable` | 只缓存、只连接 prepared 的环境值 | `prepare` 与 `environmentOf`                                                                                              |
| `OriginalContinuationInput`                    | 接续使用原调用输入               | `continueAllocation`                                                                                                      |

| 配置                          | 种类 | 预期                          |
| ----------------------------- | ---- | ----------------------------- |
| `EnvironmentDriver.cfg`       | 正控 | 全部不变式成立                |
| `EnvironmentDriver-loop.cfg`  | 负控 | 违反 `OneExtraPreparePerStep` |
| `EnvironmentDriver-cache.cfg` | 负控 | 违反 `OnlyPreparedCached`     |

## RetentionScope

模型 [RetentionScope.tla](models/retention-scope/RetentionScope.tla)：一个保留作用域在宿主适配器里的生命周期。预留留在创建它的获取自己的记录里，作用域记录只保存已接手的条目，作用域只有开放与已关闭两个状态，接手是唯一的跨域提交。两个调用、两个资源；提交可以丢失，重启丢弃全部内存视图。安全配置用对称归约，进展配置不用，并要求作用域持有的资源的停止弱公平。

| 性质                            | 守的规则                                                                  | 代码位置                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `NeverReopen`                   | 曾关闭的作用域始终处于已关闭                                              | [environment-state.ts](../src/environment-state.ts) 的 `closeRetention` 与 `takeDecision`（作用域已关闭答 `closed`） |
| `StopAnswer`                    | 已确认停止的保留进程的停止查询答 `confirmed`；从未被接手的键答 `notFound` | `stopRetained` 在同一次作用域提交里写 `ended/<key>`；`readEnded`                                                     |
| `CreatorStopAlwaysRecorded`     | 创建者对自己未被接手的预留记停止从不被拒绝，无论作用域是否已关闭          | `stopOwn` 经 `update` 写自己的记录，不读作用域是否关闭                                                               |
| `NoDoubleOwner`                 | 一个资源不能既被作用域持有又被创建者停止；每个资源至多一次接手写入        | `takeOver` 的 `commitScope` 断言创建者获取域修订号                                                                   |
| `ClosedAcquisitionNotTakenOver` | 已关闭的获取的预留不被接手                                                | `takeDecision` 核对创建者仍开放                                                                                      |
| `ScopeHoldsOnlyTakenOver`       | 作用域记录只保存已接手的条目，每条对应创建者记录里一条未停止的预留        | `RetentionState` 与 `withHandovers`                                                                                  |
| `EventuallyRemoved`             | 被接手的条目在其进程停止后最终离开作用域记录                              | `stopRetained`                                                                                                       |

| 配置                                             | 种类 | 预期                                                   |
| ------------------------------------------------ | ---- | ------------------------------------------------------ |
| `RetentionScope-positive.cfg`                    | 正控 | 前六条不变式成立                                       |
| `RetentionScope-progress.cfg`                    | 正控 | `EventuallyRemoved` 成立                               |
| `RetentionScope-reservation-in-scope.cfg`        | 负控 | 违反 `CreatorStopAlwaysRecorded`（预留写进作用域记录） |
| `RetentionScope-take-without-creator-assert.cfg` | 负控 | 违反 `NoDoubleOwner`                                   |
| `RetentionScope-reopen-after-close.cfg`          | 负控 | 违反 `NeverReopen`                                     |
| `RetentionScope-forget-end-fact.cfg`             | 负控 | 违反 `StopAnswer`                                      |

## Telling 与 Scope

两个模型在 [models/roots/](models/roots/)，一起看一次调用带几个工作区时的两件事。运行：`models/roots/run-tlc.sh [日志目录]`，读数由它给出。

### Telling

模型 [Telling.tla](models/roots/Telling.tla)：一次调用改了什么，怎样到每个实例的改动记录与会话。它有两个结果版本（停下时先出的一版、真正收场的一版）、断电一次、停用租户、实例换掉、改动记录的拥有者时有时无。`truth` 是真的发生过什么，`touches` 是结果里写着的，`owed` 是账本里的 `file-changes` 待办，`told` 是宿主内存里已告诉到的，`recs`、`ids`、`gaps` 是工作区那边的记录、标识与空位。

| 性质                         | 守的规则                                                                                                                                               | 代码位置与守卫                                                                                                                                                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Remembered`                 | 执行的结局一落账，改过的每个文件就记上了、占了空位，或账本里还欠着                                                                                     | [ledger-file-changes.ts](../../tool/src/ledger-file-changes.ts) 的 `owedFileChanges`，收场（[ledger-settlement.ts](../../tool/src/ledger-settlement.ts)）与丢失（[ledger-lost.ts](../../tool/src/ledger-lost.ts) 的两条路）在同一次提交里写；`tool` 的 `tests/ledger-file-changes.spec.ts` |
| `RightOwner`、`Exactly`      | 一个文件记在它所在的实例名下，看见而且放得下的照原样记                                                                                                 | `tool-contract` 的 `ownerOf`；[file-touches.ts](../src/file-touches.ts)；`tests/environment-adapter/file-touches.spec.ts`                                                                                                                                                                  |
| `Once`                       | 再告诉一次，认回的是同一条                                                                                                                             | 标识带调用与实例：`apps/harness-server/src/rows/workspace/tool-changes.ts`；`apps/harness-server/tests/rows/workspace/tool-changes.spec.ts`                                                                                                                                                |
| `FewGaps`、`NoGapForNothing` | 没有改动就没有空位。模型里只有一个进程在还，空位只在它断过时多占一个；几个进程同时还同一笔，或告诉到了而答复未知时，也会多占，多占的只让读的人多比一次 | [change-telling.ts](../src/change-telling.ts) 记着已经告诉到的那几样；`tests/change-telling.spec.ts`                                                                                                                                                                                       |
| `SessionKnows`               | 会话收到的是整列                                                                                                                                       | `session-adapters` 的 `sessionFileTouches`，一个事实带一列                                                                                                                                                                                                                                 |
| `NobodyWaits`                | 推结果从不等改动记录；只剩这笔待办的调用不占执行器的名额，别的调用也不等它                                                                             | [runtime-executor.ts](../src/runtime-executor.ts) 的退役与扫描、[call-dormancy.ts](../src/call-dormancy.ts) 的 `hasPendingTask`；`tests/runtime-composition/file-changes.spec.ts`                                                                                                          |
| `PaidAtLast`                 | 欠着的，拥有者在就最终还清，不看那个租户的资格                                                                                                         | `change-telling.ts` 的退避与 [recovery-scans.ts](../src/recovery-scans.ts)；同一用例文件；`apps/harness-server/tests/rows/workspace-access/changes-owed-release.spec.ts`                                                                                                                   |

模型里 `PaidAtLast` 的配置不含断电；断电之后由启动扫描捡到，靠用例验。执行还没落账而租户已停用的，正在写的与断电在写到一半的都算：账本要等租户恢复才收得下结局，模型不要求它在那之前有着落。

| 配置                                                 | 种类 | 预期                                              |
| ---------------------------------------------------- | ---- | ------------------------------------------------- |
| `Telling.cfg`                                        | 正控 | 除 `PaidAtLast` 之外的性质都成立                  |
| `Telling-pays.cfg`                                   | 正控 | `PaidAtLast` 成立                                 |
| `Telling-unsafe-outermost.cfg`                       | 负控 | 归给最外层的实例，违反 `RightOwner`               |
| `Telling-unsafe-owner-by-attached.cfg`               | 负控 | 按挂着的目录而不按实例的根归属，违反 `Remembered` |
| `Telling-unsafe-drop-unsure.cfg`                     | 负控 | 说不准的写不留痕，违反 `Remembered`               |
| `Telling-unsafe-cannot-place-means-none.cfg`         | 负控 | 定不下来在哪就当不在哪个里，违反 `Remembered`     |
| `Telling-unsafe-gap-at-first.cfg`                    | 负控 | 停下时就占空位，违反 `Remembered`                 |
| `Telling-unsafe-no-word-after-a-stop.cfg`            | 负控 | 停过的调用丢了就不再写待办，违反 `Remembered`     |
| `Telling-unsafe-forget-lost.cfg`                     | 负控 | 执行丢了不写待办，违反 `Remembered`               |
| `Telling-unsafe-tell-from-memory.cfg`                | 负控 | 落账前从内存说一次，违反 `Remembered`             |
| `Telling-unsafe-old-name-only.cfg`                   | 负控 | 实例换了只记在旧名下，违反 `Remembered`           |
| `Telling-unsafe-one-id.cfg`                          | 负控 | 标识不带实例，违反 `Exactly`                      |
| `Telling-unsafe-no-id.cfg`                           | 负控 | 不按标识认回，违反 `Once`                         |
| `Telling-unsafe-record-leaves-a-gap.cfg`             | 负控 | 没记成就占空位，违反 `FewGaps`                    |
| `Telling-unsafe-session-by-share.cfg`                | 负控 | 逐个实例各告诉会话一次，违反 `SessionKnows`       |
| `Telling-unsafe-told-before-pushed.cfg`              | 负控 | 先告诉记录再推结果，违反 `NobodyWaits`            |
| `Telling-unsafe-holds-its-place.cfg`                 | 负控 | 还欠着就一直占着名额，违反 `NobodyWaits`          |
| `Telling-unsafe-asks-the-standing-of-the-caller.cfg` | 负控 | 告诉之前核调用方的资格，违反 `PaidAtLast`         |
| `Telling-witness-late-gap.cfg`                       | 见证 | 停下之后丢了，仍占到空位                          |
| `Telling-witness-two-records.cfg`                    | 见证 | 一次调用记进两个实例                              |
| `Telling-witness-without-standing.cfg`               | 见证 | 租户停用着，照样还清                              |

### Scope

模型 [Scope.tla](models/roots/Scope.tla)：一次取用之前逐个根核资格，由一个纯函数算出收窄的文件范围，照执行环境契约里两侧、除外与还回的写法。五个根：两样同处的、套两层的、只挂子目录的，配上只读、设置与每一种核验结果。

固定请求此刻至多填一个根，答复只有全许与什么都不许，对应 `OneRoot`：`apps/harness-server/src/rows/tool-runtime/environment.ts` 的 `admittedDirectory` 逐个根核，有一个没过就围到空；`apps/harness-server/tests/rows/tool-runtime/pinned-directory.spec.ts`。其余性质是填几个根时那个收窄的函数要守的，它还没有实现。

| 性质              | 守的规则                                                   |
| ----------------- | ---------------------------------------------------------- |
| `SaysTheRule`     | 算出的范围和规则一格不差：不多许，也不多挡                 |
| `TurnedInBetween` | 围栏判完、路上的目录换了指向，打开的那一刻仍照同一份范围判 |
| `WholeTrees`      | 整棵的操作，底下有一处不许就整个不做                       |
| `ReadOnlyKept`    | 只读的目录写不进去，它没了资格也一样                       |
| `AllHold`         | 以上四条，加上不比钉住的宽，加上只有一个根时照旧           |

| 配置                                        | 种类 | 预期                                           |
| ------------------------------------------- | ---- | ---------------------------------------------- |
| `Scope.cfg`                                 | 正控 | `AllHold` 成立                                 |
| `Scope-unsafe-asks-one-only.cfg`            | 负控 | 几个根时不逐个问，违反 `SaysTheRule`           |
| `Scope-unsafe-reached-from-outside.cfg`     | 负控 | 没站住的目录没有除外，违反 `SaysTheRule`       |
| `Scope-unsafe-keeps-its-setting.cfg`        | 负控 | 没站住的根带来的许可还算数，违反 `SaysTheRule` |
| `Scope-unsafe-read-not-given-back.cfg`      | 负控 | 里层站得住的没有还回来，违反 `SaysTheRule`     |
| `Scope-unsafe-forget-readonly.cfg`          | 负控 | 写的一侧忘了只读，违反 `ReadOnlyKept`          |
| `Scope-unsafe-placed-by-ceiling.cfg`        | 负控 | 落点用上限而不用收窄的，违反 `WholeTrees`      |
| `Scope-unsafe-placed-by-ceiling-turned.cfg` | 负控 | 同上，违反 `TurnedInBetween`                   |
| `Scope-witness-inside-one-left-out.cfg`     | 见证 | 外层没站住，里层站得住的照样能写               |

硬链接、路径大小写、写到一半的成批写不在两个模型里，由真文件系统的用例验。

## WebSearch

[WebSearch.tla](models/web-search/WebSearch.tla) 检查一次 Web 搜索从获准、领取外发位置到发送与认回的安全性质。两个租户各有两个可选地址、三个配置修订和两个适配器代际。一份原调用归其中一个租户，预算允许一个或两个外发位置。每个位置代表宿主向供应商提交的一份协议请求。托管服务内部可能执行多次检索。上游检索次数、金额、时限和来源质量由适配器与服务的契约另行验证。

| 性质                                        | 实现须对应的事实与原子边界                                                                                                                                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ExactTarget`                               | 放行依据含租户、资产持有与修订、引擎代际、获准目的地、凭据引用与请求摘要。模型把其中的可变部分抽象成目标印记。领取与断言原依据仍有效必须线性化。领取后发送只使用冻结的请求和原代际的有效借用。                   |
| `Once`、`UnknownNeverResends`               | 每个位置从原租户与调用派生身份。发送前在 Tool 原调用内原子领取并登记责任。重复交付、并发恢复和宿主重启都认回该位置。领取后丢失发送结局时，仅接收原位置的可靠证据。传输层的自动重试、重定向也须受到外发边界约束。 |
| `ReceiptBeforeContinuation`、`WithinBudget` | 只有供应商协议定义的暂停回执允许创建后继。回执须来自原响应并可归属到原调用、原位置和原目标。认回检查点时，校验预算、领取唯一后继并记下其原回执是一项原子决定。原回执是受控数据，续接只能走声明的路线。           |

直连模式的实现契约由三处共同验证。发行准入把目的地和印记放进原问题，回答时读回同一个问题。Web 宿主取得原代际租约，按租户、稳定持有和地址取得凭据。SDK 与发行出口共用 SQL 发送位置，以原租户与调用标识唯一领取；两次核对印记后只向冻结的地址发送。实现测试用两个受控接收端观察查询次数，在领取后、接收后各终止一个子进程，再打开原数据库认回同一位置。[发行准入](../../../../apps/harness-server/tests/rows/authorization/admission-asking.spec.ts) · [实际 HTTP 协议](../tests/web/direct-search.spec.ts) · [SQL 竞争与进程重启](../../tool-storage-sql/tests/web-search-position.spec.ts) [人工放行与接收计数](../../../../apps/harness-server/tests/rows/web-search/released-destination.spec.ts) · [SDK 同步屏障与提交回执丢失](../tests/web/bound-search.spec.ts)。

模型把一次物理外发当作原子事件。配置修订、适配器代际和领取身份在生命周期内不复用。已知回执可以与发送丢失交错。模型将领取后已无可靠证据抽象为 `Lose`，`Recover` 只结束本地推进，未知效果仍保留。模型没有保证进展。实际多进程竞争、秘密保管、HTTP 客户端与服务端之间的行为须在真实实现上验证。

| 配置                                                         | 种类 | 预期                                                 |
| ------------------------------------------------------------ | ---- | ---------------------------------------------------- |
| [WebSearch.cfg](models/web-search/WebSearch.cfg)             | 正控 | 五条安全性质成立                                     |
| [Rebind.cfg](models/web-search/Rebind.cfg)                   | 负控 | 发送时改读现址，违反 `SameDestination`               |
| [Replay.cfg](models/web-search/Replay.cfg)                   | 负控 | 恢复后又领取原位置，违反 `Once`                      |
| [Unreceipted.cfg](models/web-search/Unreceipted.cfg)         | 负控 | 未获上游回执就续接，违反 `ReceiptBeforeContinuation` |
| [OverBudget.cfg](models/web-search/OverBudget.cfg)           | 负控 | 一个位置的预算发出两个位置，违反 `WithinBudget`      |
| [ContinueWitness.cfg](models/web-search/ContinueWitness.cfg) | 见证 | 合法续接违反否定命题 `NoContinuation`                |

## 迟到的结局

守 [TL-98](../../SPEC.md#不变式)：经 `Tools` 转发的调用，结局恰好回来一次。这一节不用 TLC：[late-outcomes-world.ts](late-outcomes-world.ts) 是一台状态机，三处判定（父调用离开前做什么、收下结局的一方做什么、叫不叫醒）与请求号直接导入 [late-outcome-judgments.ts](../src/late-outcome-judgments.ts)，由 `pnpm run check:model` 穷举。

| 性质                           | 说什么                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------- |
| `invOneWayOnly`、`invToldOnce` | 父调用带回与送进会话不会都发生；送进会话的只有一条                               |
| `invNotWokenOnceRead`          | agent 按引用读到之后，这个结局不再叫醒会话                                       |
| `invStoppedWakesNobody`        | 被停下又没有人答过的，不叫醒                                                     |
| `invNobodyMissedAtRest`        | 没有人还欠着一步时，结局已带回、已在会话里，或会话已归档                         |
| `isEnded` 引到 `_isHeardOf`    | 目标收场之后终会送到；该叫醒的，终会开一轮。前提是系统自己的步子只要走得动就会走 |

| 文件                                     | 种类 | 预期                                                    |
| ---------------------------------------- | ---- | ------------------------------------------------------- |
| `late-outcomes.tla.ts`                   | 正控 | 全部不变式成立；重启、答复丢失各至多一次                |
| `late-outcomes-heard.tla.ts`             | 正控 | 终会送到成立；上界相同，不含 agent 去读、人插话与换会话 |
| `bad-late-outcomes-mark-unseen.tla.ts`   | 负控 | 收下时不看「已离开」写在其间，结局没有人知道            |
| `bad-late-outcomes-missed.tla.ts`        | 负控 | 断了的父调用不替自己离开，结局没有人知道                |
| `bad-late-outcomes-told-twice.tla.ts`    | 负控 | 每次交出换一个请求号，会话里有两条                      |
| `bad-late-outcomes-read-first.tla.ts`    | 负控 | 先收下再交出，读到之后又被叫醒                          |
| `bad-late-outcomes-stopped-wakes.tla.ts` | 负控 | 不看停没停，被停下的叫醒了会话                          |

没有覆盖：账本读不到或写不进时的重试；端口一时不在；会话怎样认回同一个请求号、怎样由一条输入开一轮（归会话的规格）；一个父调用转发多次（转发位只有一个）。前三样由 `tests/late-outcomes.spec.ts` 与发行树的用例守。
