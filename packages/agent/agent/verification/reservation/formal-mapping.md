# 一个 runtime 的执行槽

本模型检查一个 runtime 的执行槽：受理与受理结果未知、驱动的提交与收尾、交接、停用与排空。承诺归 Agent SPEC「受理、恢复与接管」（单槽、受理未知保持预约、停用中不收新受理、停用先等受理中有结局再交接、全部交清才答已排空、驱动停下交回槽位）与「可替换的环」的「其余规则同样成立」（当前这次提交落定之后交出，提交结果未知不交出，正在收尾时拒绝）。引擎里这张表只在 `packages/agent/agent/src/engine/slot.ts` 的 `RuntimeSlot`；`runtime.ts` 只做受理与接续的 I/O，结果交给它定槽。

## 状态与拥有者

| 模型变量                                                      | 含义                                                   | 实现                                                                                                                                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `slot`                                                        | 空、受理中、预约（受理结果未知）、占用，以及槽里的执行 | `RuntimeSlot.held`                                                                                                                                                                               |
| `drives`                                                      | 这个 runtime 里每个执行上活着的驱动数                  | 占用槽里的驱动；驱动结束经 `RuntimeSlot.start` 的出口离开                                                                                                                                        |
| `commit`、`ending`                                            | 驱动当前这次提交落定、在途或结果未知；正在写收尾       | `Writes.pending`；`detach` 遇到已发出的收尾答 `terminal`                                                                                                                                         |
| `asked`                                                       | 一个交接请求在驱动那里等着                             | `Handover`                                                                                                                                                                                       |
| `drain`                                                       | 停用：无、资格检查中、停用中、已排空                   | `RuntimeSlot.checking`、`draining`                                                                                                                                                               |
| `registered`                                                  | 本实例的登记                                           | `RuntimeSlot.quiesce` 排空之后先撤登记（`packages/agent/agent/src/registration.ts` 的 `withdrawRegistration`，经 `src/engine/runtime.ts` 的 `quiesce` 交给它）；撤登记失败如实答，下一次停用再撤 |
| `unknownOpen`、`admittedDraining`、`startedDrained`、`events` | 只用于陈述性质与限定状态空间                           | 幽灵变量                                                                                                                                                                                         |

## 动作与实现

| 动作                                             | 对应的实现步骤                                                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `Admit`                                          | `RuntimeSlot.row` 判出 `admit`，`RuntimeSlot.admit` 在第一个 await 之前把槽置为受理中                                           |
| `AdmitLands`                                     | `runtime.ts` 的 `attemptOpen` 交回日志 `openLoop` 的答复：开启成功起驱动；确定没提交空出槽；结果未知置预约，留着开启记录        |
| `Recognise`                                      | 同一操作同一请求再来：`row` 判出 `retry`，以留着的开启记录重交；停用中也先认回。这次执行在这里由别的接手（恢复、只做收口）驱动、还没认过这个操作时，`row` 判出 `recall`：问日志认回，位子不动，模型里是原地不动的一步 |
| `Resume`                                         | `RuntimeSlot.resume`：停用中答不可用；槽里是同一执行的旧驱动就先停它；别的答忙                                                  |
| `BeginCommit`、`CommitLands`、`CommitRecognised` | 驱动的一次提交与认回（`writes.ts`）；交接在等时驱动在两步之间停下，不开新的                                                     |
| `BeginEnd`、`EndLands`                           | `EndSteps.close` 写下收尾；`run` 以 `ended` 结束，驱动离开槽                                                                    |
| `Stops`、`Throws`                                | `run` 以停下、让出、失联结束或抛出：都经 `RuntimeSlot.start` 的同一个出口离开槽；在等的交接由 `LoopDrive.run` 的 `finally` 答复 |
| `Ask`                                            | `RuntimeSlot.handOver`（会话的重装交接）或停用的排空步，交给驱动的 `handExecutionOver`                                          |
| `HandOver`、`Unhanded`                           | `LoopDrive.handed`：当前提交落定后交出；结果未知答 `commit-unknown`；正在收尾 `detach` 答 `terminal`                            |
| `Quiesce`、`QuiesceChecked`                      | `RuntimeSlot.quiesce`：进资格检查就计入停用中，检查被拒就撤回；同一操作同一原因认回原结果，不同原因冲突，同时只跑一个排空步     |
| `Drained`                                        | 排空步：先等受理中有结局，再请驱动交接并等它离开，槽空才答已排空并记下结果                                                      |

## 性质

| 性质                       | 含义                                                      |
| -------------------------- | --------------------------------------------------------- |
| `OneDrive`                 | 一个 runtime 任何时刻至多一个驱动，它推进的就是槽里的执行 |
| `UnknownKeepsSlot`         | 受理结果未知时槽不空，留给原操作认回                      |
| `NoAdmissionWhileDraining` | 停用中（含资格检查中）不收新受理                          |
| `NoRetiredWork`            | 已排空之后没有驱动、槽空、登记已撤                        |
| `ReportTruthful`           | 观察报空闲时槽确实空（受理中报预约）                      |
| `HandoverAnswered`         | 每个交接请求都有答复（时序，`LiveSpec`）                  |

## 配置与反例

| 配置                          | 改了什么                    | 期望                            |
| ----------------------------- | --------------------------- | ------------------------------- |
| `reservation`                 | 无（MaxEvents 5）           | 通过                            |
| `live`                        | 无，带公平性（MaxEvents 4） | 通过                            |
| `bad-many-slots`              | 别的执行占着也受理          | 违反 `OneDrive`                 |
| `bad-forget-unknown`          | 受理结果未知就空出槽        | 违反 `UnknownKeepsSlot`         |
| `bad-late-drain-flag`         | 停用标志在资格检查之后才置  | 违反 `NoAdmissionWhileDraining` |
| `bad-drain-ignores-admitting` | 排空不等受理中              | 违反 `NoRetiredWork`            |
| `bad-hide-admitting`          | 受理中报空闲                | 违反 `ReportTruthful`           |
| `bad-throw-unanswered`        | 驱动抛出时不答交接          | 违反 `HandoverAnswered`（时序） |

从这个目录运行 `TLA2TOOLS_JAR=<钉住的 tla2tools.jar> ./run-tlc.sh [日志目录]`，逐份对照 `expect.txt`。

## 转契约测试的清单

| 性质                       | 测试                                                                                                                                                                                                                                                  | 去掉什么会变红                                                           |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `OneDrive`                 | `tests/runtime-slot.spec.ts`「OneDrive」                                                                                                                                                                                                              | 槽不空时照样受理                                                         |
| `UnknownKeepsSlot`         | 同文件「UnknownKeepsSlot」                                                                                                                                                                                                                            | 受理未知空出槽                                                           |
| `NoAdmissionWhileDraining` | 同文件「NoAdmissionWhileDraining」                                                                                                                                                                                                                    | 资格检查期间不计入停用中                                                 |
| `NoRetiredWork`            | 同文件「NoRetiredWork」；登记已撤的一半：`packages/agent/agent-host-local/tests/loop-routing.spec.ts`「quiesces the engine, which withdraws the registration of the instance; an invoke after it meets a draining runtime」守排空时引擎自己撤登记 | 排空不等受理中；`withLoops` 的 `quiesce` 不等引擎答已排空就交给 provider |
| `ReportTruthful`           | 同文件「ReportTruthful」                                                                                                                                                                                                                              | 受理中报空闲                                                             |
| `HandoverAnswered`         | `packages/agent/agent-host-local/tests/line-through/loop-handover.spec.ts`「still answers the handover waiting on it」                                                                                                                                | `LoopDrive.run` 抛出时不答交接                                           |

另有两条不在模型里的规则由同一份用例守：认回的挂接属于别的实例时不在这里起驱动（规格「受理、恢复与接管」的认回）；驱动交不出（提交结果未知）时停用答未解决并报出执行。

## 有限范围与不能声称的事

两个执行、一个槽，事件上界 5（时序 4）；在 8 与 7 上复跑仍通过。模型不含：重装交接与停用的交接同时在等时各自的位置；接续时同一执行还有旧驱动的处置；撤登记本身的失败；跨进程的接管与失联判断。有限探索不是源码的精化证明。
