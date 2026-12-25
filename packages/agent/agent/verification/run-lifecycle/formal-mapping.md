# Run 驱动生命周期的有限模型

[RunLifecycle.tla](RunLifecycle.tla) 检查一个 Run 的驱动在一步里怎样发起 Model 调用和 Tool 动作、怎样等待结果、怎样在上限处停下，以及节点提交被确定拒绝时怎样停下。它也检查截断的回复怎样往下走。这些都与崩溃、答复丢失、准入不可用和接收方缺席交错。

模型检查只说明有限范围内的设计性质。它不证明产品实现符合模型。无界推广见[手写证明](proofs/run-lifecycle.md)。没有机读守卫，引擎上的契约测试见本页末尾。

下文的路径：`engine/` 指 `packages/agent/agent/src/engine/`；`loop-record.ts` 指 `packages/agent/agent-contract/src/loop-record.ts`（执行记录的折叠规则）；`journal-loop.ts` 指 `packages/session/session-adapters/src/testing/journal-loop.ts`（执行记录的写入者）；测试路径相对 `packages/`。

## 契约依据与性质

出处是[包组规格](../../../SPEC.md#应然设计)的小节。

| 编号 | 性质（模型名） | 出处 | 违背后果 |
| ---- | -------------- | ---- | -------- |
| P1   | 对外发起至多一次：一步至多一个逻辑主 Model 调用，一个动作至多一次逻辑 Tool 发起；崩溃、答复丢失之后沿已保存身份认回（`P1_AtMostOnce`） | 「可替换的环」的调用与执行记录；「一次调用的一生」；「提交、认回与未知」 | 重复副作用：模型重复计费，工具重复执行 |
| P2   | 步数上限：步数与逻辑主请求数不超过 `maxRunSteps`；拒收与截断之后的新一步计入；guard 终结时步数恰为上限；complete 只在无动作且已准入的回复之后（`P2_StepBound`、`P2_GuardAtLimit`、`P2_CompleteIsFinal`）。环境可以每次都给截断的回复，Run 仍在上限处结束（`L1_RunEnds`） | 「预算与守卫」；「可替换的环」的预算（引擎以调用数为上限，没有步数上限） | 无界循环，费用无界 |
| P3   | 失败不静默、也不占位：驱动停下时恰好报告一次，并让出槽位（`P3_StopVisible`、`P3_ReportedOnce`）。应然（`FailTerminates = TRUE`）：节点失败最终结束 Run（`L3_FailedRunEnds`） | 「终结」；「宿主」的停下计数 | 卡死且无人知道 |
| P4   | 结果保存后等待中的驱动被唤醒（`P4_WakeOnReceive`）；接收方没有登记时结果不丢（`P4_NoResultLost`） | 「等着的时候」；「结果接收」 | 结果已到却停到检查时刻，或结果丢失 |
| P5   | 准入暂时不可用时整批等待，不放行任何动作：没有动作保存意图或发起；不可用的次数有界时准入最终离开等待（`P5_UnavailableReleasesNothing`、`L2_AdmissionResolves`） | 「动作与工具」的整批判断屏障与动作准入；「可替换的环」的一批动作 | 不再去问、停死在准入上；或先允许的动作越过屏障 |
| P6   | 每步提交次数有界：不超过 `CBase + CAct × 动作数 + 崩溃数 + 被拒提交数`，这一步在准入上等过时再加一；等待无进展不提交（`P6_CommitsBounded`） | 「等着的时候」；[证明](proofs/run-lifecycle.md#p6-每步提交次数) | 空转唤醒反复提交，Journal 随等待时长增长 |
| P7   | 截断的回复不是最终回复：带不带动作，Run 都不在它上面以完成收尾（`P7_TruncatedNeverCompletes`） | 「一次主模型调用怎样收场」；「可替换的环」的官方环 | 输出预算截断的半截工作被记成完成 |
| P8   | 截断的回复里半截的工具调用不进这一批：不判、不存意图、不发起（`P8_PartialNeverDispatched`）。同一回复里封好的调用照常走 | 「一次主模型调用怎样收场」；「动作与工具」 | 参数不全的调用被执行 |

## 状态与有限范围

六组记录变量：`d`（驱动位置、checkpoint、步、请求数、回复、动作数、半截的调用、屏障、提交数）、`m`（主 Model 调用）、`acts`（每个动作）、`w`（等待）、`env`（接收方、崩溃、被拒提交、拒收、未知答复）、`run`（运行时槽位与报告）。

正控 `run-is` 与 `run-ought`：MaxSteps 3、MaxRunSteps 2、MaxActions 1、MaxCrashes 1、MaxRefuse 1、MaxRejects 1、MaxTicks 2、MaxUnknown 1、MaxAdmUnavailable 1、CBase 10、CAct 5。前者取 `FailTerminates = FALSE`，后者取应然 TRUE。`run-wide` 放大为 MaxActions 2、MaxRejects 2、MaxUnknown 2、MaxAdmUnavailable 2、MaxTicks 3。`MaxAdmUnavailable` 是准入答不可用的次数上界：环境假定准入在有限次不可用之后给出答复。负控 `bad-commit-on-idle-wake-p6` 取 2，让准入上的空转也能越界。活性正控 `live-ought` 用 `Live`（驱动与环境弱公平），MaxSteps 与 MaxRunSteps 都为 2。

截断的回复没有环境上界：每次模型结果都可以是截断的。所以有限范围来自步数上限，`live-ought` 的 `L1_RunEnds` 检查的就是「每次都截断，Run 也在上限处结束」。

## 模型与代码的对应

| 模型 | 引擎 |
| ---- | ---- |
| `d.node`、`d.ckpt` | 引擎没有对应：引擎没有节点与检查点。每次叫醒 `LoopDrive.step` 经 `loadLoop` 重读记录、`loop-record.ts` 的 `foldLoopRecord` 折叠，`graph-decider.ts` 的 `GraphDecider.wake` 给出下一个调用 |
| `d.step`、`d.requests`、`Decide` 的上限分支 | 引擎没有步数上限，只有调用数上限：`LoopDrive.perform` 在 `call > callLimit` 且请求不是 `finish`、`fail` 时以 `guard`（`limit: 'calls'`）停下；上限取 `src/configuration.ts` 的 `maxLoopCallsOf`。收尾候选只有环问的、故障、取消三种，没有 guard 的三级候选 |
| `m.intent`（`SaveModelIntent`） | `ModelSteps.send`：先 `materials.preserve` 固定请求，再把 `issued` 与效果（引用由 `model-call.ts` 的 `modelPending` 定）同一次提交 |
| `m.sent`、`AdmitModel` | `ModelSteps.stand` 在推进处境下经 `ModelSteps.admit` 调 `models.calls.admit`，用效果里的原调用与原操作：暂时不可用按依赖等待、到检查时刻以同一身份再问；确定拒绝以「模型拒绝」喂回。受理不明时经 `contactMainCall` 问 `models.calls.contact`：拿着或已收场就等；权威地答没受理过，就记一条作废（`voided`，带下一次尝试的 action），调用退回已问，重新准备、以新的尝试号与新身份发出；失联时作废与喂回在同一次提交 |
| `acts[i].intent`、`sent`、`assoc` | `BatchSteps.send` → `CallLife.intend`：`sent` 与只有意图的效果同一次提交；之后 `CallLife.stand` → `handOver` → `invoke` 从固定的请求调 `tools.invoke`，`associate` 写下关联。交出抛出或关联不明时，以同一请求再交 |
| `Admission` | `BatchJudging.judge`：`ask` 遇到准入答不可用就整遍返回等待（`halt` 答 `idle`），这一遍什么也不存；端口答不可用经 `admission-steps.ts` 的 `sourceHalt` 也是等待，答 `denied` 是判不了，`refuse` 整批拒。被拒的动作由 `BatchSteps.next` 填拒绝槽位 |
| `Sleep`、`Wake` | `LoopDrive.run` 在一步答 `idle` 时进 `ChangeWait.until`：听日志的事件流、有呈现中的卡时听卡片变化、到检查时刻问 `CallLife.quiet`，或被 `ChangeWait.poke` 叫醒 |
| `PushModel`、`PushTool`、`ReceiverUp` | 不在引擎：宿主的接收方（`packages/agent/agent-host-local/src/` 的 `reception.ts`、`reception-driver.ts`、`tool-reception.ts`），退避 1 秒起，到 60 秒。结果落盘的那次提交带事件，引擎的 `ChangeWait.until` 由此醒来；引擎按消费身份读结果（`CallLife.stand` 经 `entries.receivedOf`，`model-call.ts` 的 `modelReceived`） |
| `Refuse`、`run.slot`、`run.reported` | 确定拒绝（`invalid`、`conflict`、`unsupported`）：`LoopDrive.unless` → `halt('rejected')`，下一步 `EndSteps.close` 的故障候选写失败收尾。收尾本身也被拒、或答 `denied`、`reclaimed`、时钟失败时答 `lost`，`LoopDrive.run` 结束；`slot.ts` 的 `RuntimeSlot.start` 的出口先空出槽，再报告一次 `LoopRuntimeReports.stopped`；宿主 `loop-routing.ts` 的 `engineReports.stopped` 记一次停下并写警告 |
| `FailTerminates = TRUE` | 节点故障经 `EndSteps.close` 以失败收尾。只有收尾写入本身被确定拒绝时，驱动停下、记录不收尾；同一步停满 `haltLimit` 次之后，宿主对接续答 `invalid`，Session 以有界收束把 Run 记成失败 |
| `Crash`、`Recover` | 活体丢掉；`runtime.ts` 的 `takeUp` 先挂接、再读并折叠记录，按记录里的采用解析环，起新的驱动。结果不知道的提交由 `Writes.recognise` 原样再交 |
| `ReadModel` 的截断一支、`d.reply = "truncated"` | `src/model-result.ts` 的 `consumeModelResult` 把「完成、到上限」的结局收成截断的回复：封好的块进回复，半截的不进；断在半路的回复（暂时性故障，已经有内容）走同一支，另有连着断的次数上限，模型不设这个上限。这一步的提交记下被截断的事实与丢掉的半截块 |
| `Actions` 的 `p`、`d.partial` | 截断的回复里半截的调用。它们不在回复里，所以 `BatchSteps` 定这一批时只看得到封好的调用 |
| `Decide` 里截断的回复 | 截断的回复不是最终回复，官方环再来一步。新的一步是新的模型调用，计入调用数，到上限时 `LoopDrive.perform` 以 `guard`（`limit: 'calls'`）停下 |

`Readable` 表示驱动不等新事实也能前进。引擎里每次叫醒都重读记录：在等的调用由 `CallLife.stand`、`ModelSteps.stand` 按消费身份读已收到的交付（不读整个日志），有就处理，没有就答 `idle`。引擎不写等待提交，W0 与 `exactCursor` 引擎没有对应：等待的说明随发出或关联的那次提交的 `waiting` 事件写下。每次提交带它读到的修订（`Writes.write`），修订变了写入者 `journal-loop.ts` 的 `standing` 答 `changed`，引擎重读再判，不在新修订上重放。读答不可用时 `LoopDrive.unless` 记依赖等待、不写。

## 假设与遗漏

- `Refuse` 只指存储的确定拒绝（例如 `command_limit`），Journal 答确定失败。提交答暂时不可用（`unavailable`）是依赖等待，不经 `Refuse`，驱动不停止。这一路径由[有上限资源下 Run 的活性](../capacity-liveness/formal-mapping.md)检查。
- 不建模：Journal 提交回执丢失（收尾模型与 Journal 车道覆盖）；等待本身的提交被拒（引擎不写等待提交）；参加者协议；模型受理的确定拒绝；压缩；扩展位置；卡片等待；多个 execution 与租户。
- 假定 Model 与 Tool 侧按身份认回同一调用。
- `bad-is-no-terminate-l3` 取 `FailTerminates = FALSE`，演示节点失败不结束 Run 时 `L3_FailedRunEnds` 不成立。
- 截断的回复的几种部件（全部封好、有半截、什么都没有）由 `Actions` 的 n 与 p 覆盖：n 是封好的调用数，p 是半截的调用数，n = p = 0 是没有调用。推理块不建模。
- 假定截断的回复同样经回复准入：准入拒收它时走拒收一支。
- 不建模连续数与累计数。截断与拒收一样记进这两个数，读它们的是循环守卫的阶梯，不在这个模型里。

## 配置的预期

[run-tlc.sh](run-tlc.sh) 跑全部配置，按名字核退出码：正控 0；安全负控与 `reach-*` 12；活性负控 13。正控搜索完成且没有反例。安全负控看 `Invariant <名> is violated`；活性负控只声明一条性质，看 `Temporal properties were violated`。`reach-*` 声明一条路永远不发生，报出违反就说明这条路走得到，这一组性质不是空真。

| 配置                            | 种类           | 退出码 | 预期                                 |
| ------------------------------- | -------------- | ------ | ------------------------------------ |
| `run-is`                        | 正控           | 0      | 无反例                               |
| `run-ought`                     | 正控（应然）   | 0      | 无反例                               |
| `run-wide`                      | 正控，放大范围 | 0      | 无反例                               |
| `live-ought`                    | 活性正控       | 0      | 无反例：L1、L2、L3                   |
| `bad-dispatch-before-intent-p1` | 负控           | 12     | `P1_AtMostOnce` 违反                 |
| `bad-retry-redispatch-p1`       | 负控           | 12     | `P1_AtMostOnce` 违反                 |
| `bad-reject-not-counted-p2`     | 负控           | 12     | `P2_StepBound` 违反                  |
| `bad-driver-swallows-p3`        | 负控           | 12     | `P3_StopVisible` 违反                |
| `bad-no-wake-p4`                | 负控           | 12     | `P4_WakeOnReceive` 违反              |
| `bad-drop-on-absent-p4`         | 负控           | 12     | `P4_NoResultLost` 违反               |
| `bad-release-on-unavailable-p5` | 负控           | 12     | `P5_UnavailableReleasesNothing` 违反 |
| `bad-commit-on-idle-wake-p6`    | 负控           | 12     | `P6_CommitsBounded` 违反             |
| `bad-truncate-completes-p7`     | 负控：截断走「回复不带动作」的去处 | 12 | `P7_TruncatedNeverCompletes` 违反：截断后以完成收尾 |
| `bad-dispatch-partial-p8`       | 负控：半截的调用进了这一批 | 12 | `P8_PartialNeverDispatched` 违反 |
| `bad-truncate-not-counted-p2`   | 负控：截断之后的新调用不计入调用数 | 12 | `P2_StepBound` 违反：同一步里请求数越过上限。环境可以一直截断，所以这就是不终止 |
| `bad-stall-on-unavailable-l2`   | 活性负控       | 13     | `L2_AdmissionResolves` 违反          |
| `bad-is-no-terminate-l3`        | 活性负控       | 13     | `L3_FailedRunEnds` 违反              |
| `reach-step-after-truncation`   | 可达性         | 12     | `W_NoStepAfterTruncation` 违反：截断之后再来一步 |
| `reach-guard-after-truncation`  | 可达性         | 12     | `W_NoGuardAfterTruncation` 违反：截断之后在调用数上限处以 `guard` 收尾 |
| `reach-sealed-beside-partial`   | 可达性         | 12     | `W_NoSealedBesidePartial` 违反：同一回复里封好的调用发起了，半截的没有 |

## 转契约测试的清单

用例跑真实的引擎、Session 与存储。「去掉什么会变红」是读码推出的，没有逐条跑过变异。

| 性质 | 用例 | 断言 | 去掉什么会变红 |
| --- | --- | --- | --- |
| `P1_AtMostOnce` | `agent/agent-host-local/tests/line-through/loop-crash-matrix.spec.ts`「goes on from its record each time: the same record, each call asked once, the execution settles」；`agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「a model call whose acceptance is not known is recognized by the original call, not asked again」；`agent/agent-host-local/tests/line-through/w2-tool-refused.spec.ts`「takes a hand-over that throws as an unknown association, recognised by the same request: no node fault」「recovers a call Tool refuses after a hand-over whose answer was lost: no refusal, the same request again」；`session/session-adapters/tests/journal-loop.spec.ts`「issues a call to the outside only with its effect, and finishes only once every such call is answered or handed over」 | 每次提交之后丢活体，模型与工具各只调一次；受理答复丢了只问联络口、不再受理；交出抛出或答复丢了，以同一请求再交 | `ModelSteps.stand` 去掉 `known === undefined`（受理不明时再受理）；`CallLife.invoke` 不从固定的请求读；`ModelSteps.send`、`CallLife.intend` 不把发出与效果同一次提交。先存意图后发由构造保证：`ModelSteps.send`、`CallLife.intend` 先把意图与效果同一次提交，再交出；在意图提交之后、受理之前丢活体由崩溃矩阵逐个提交点盖住（重启后按原引用查询得没受理，作废并以下一次尝试重发，Model 仍只被问一次） |
| `P2_StepBound`、`P2_GuardAtLimit` | `agent/agent-host-local/tests/line-through/official-loop.spec.ts`「fails as over its budget, saying which, when its calls reach the limit」「finishes past its call limit: the end itself is not a call the limit counts」 | 调用数到上限：以 `guard`（调用数）失败，超出的调用没有发出；收尾不计数 | `LoopDrive.perform` 的上限判断去掉或改成 `>=`；去掉 `finish` 的豁免。拒收后的重试计入上限、`fail` 不计数：`agent/agent-host-local/tests/line-through/loop-run-lifecycle.spec.ts`「counts each model call a rejected reply is sent again by: rejected every time, the execution fails over its call limit after three model calls」「does not count the fail that ends the execution: a loop past its limit fails with its own reason, not over the limit」（跑过：被拒之后重发的调用不计数，30 秒内不结束；`fail` 也计数，变成超限，各红） |
| `P2_CompleteIsFinal` | `agent/agent-host-local/tests/line-through/loop-run-lifecycle.spec.ts`「P2_CompleteIsFinal: completes only after a reply admission let in that proposes no action, not after one with actions or one it rejected」（跑过：官方环在回复被拒后直接收尾，红）；`agent/agent-contract/tests/loop-record.spec.ts`「finishes only with every responsibility handed over, and only as its state allows」；`session/session-adapters/tests/journal-loop.spec.ts`「Session refuses a complete end while it holds an input the loop has not taken」 | 还有义务时完成的收尾答 `obligations-open`；Session 拿着没取的输入时不收完成 | 折叠规则 `finished` 不判 `loopObligations` 与 `finishCalled`。「无动作且回复已准入」归官方环图，与完成的收尾连起来由本格第一条用例守 |
| `P3_StopVisible`、`P3_ReportedOnce` | `agent/agent-host-local/tests/line-through/w2-host-failures.spec.ts`「writes one named warn record through the host log」「settles the ordered stop: the stopped execution is no longer held by the runtime」；`agent/agent-host-local/tests/loop-routing.spec.ts`「warns once per stop and counts the stops at one step against haltLimit; a failed end forgets them」；`agent/agent-host-local/tests/line-through/w2-answers.spec.ts`「a check the clock cannot time stops the drive with the clock failure」 | 收尾写不进：恰好一条停下警告，记录没有收尾；有序停止答已排空，执行不再占槽；时钟失败也停下并警告 | `LoopDrive.unless` 在已停下时不答 `lost`（驱动空转、不报告）；`RuntimeSlot.start` 的出口不空出槽或不报告；`engineReports.stopped` 不警告 |
| `L3_FailedRunEnds` | `agent/agent-host-local/tests/line-through/w2-answers.spec.ts`「a definite refusal of a commit ends the execution failed as a node failure, with no stop」；`agent/agent-host-local/tests/line-through/loop-handover.spec.ts`「stops at the call where the new drive asks otherwise than the record holds」；`agent/agent-host-local/tests/loop-routing.spec.ts`「refuses the resume of a loop execution that stopped the limit of times, with a warn, and asks no runtime」 | 确定拒绝与重放分叉都以节点故障收尾，没有停下；停满次数之后接续答 `invalid` | `LoopDrive.step` 去掉已停下时交 `EndSteps.close` 故障候选那一步；`withLoops` 不问停下计数。收尾本身被拒、停满之后 Run 最终结束的整条链缺端到端测试。端到端（同一步停满上限→接续被拒→Run 失败）在线测世界走不通：接续靠 Session 的恢复扫描，只在启动与维护时跑，停下计数只在进程内，记为圈外发现；链上各段由这一格的用例分别守 |
| `P4_WakeOnReceive` | `agent/agent-host-local/tests/line-through/loop-run-lifecycle.spec.ts`「P4_WakeOnReceive: wakes as the result is saved, long before its check is due」 | 检查间隔设成一小时，结果一保存驱动就醒 | `ChangeWait.until` 不听事件流（跑过，红） |
| `P4_NoResultLost` | `agent/agent-host-local/tests/line-through/w2-received-rollback.spec.ts`「keeps its cost when its first received commit is rolled back: the Model pushes it again」 | 接收的提交回滚之后 Model 重推，费用保留 | 守的是接收方与 Model。经引擎、接收方缺席时结果不丢：`agent/agent-host-local/tests/line-through/loop-run-lifecycle.spec.ts`「P4_NoResultLost: a reply pushed while no receiver takes it is pushed again and read, the Model asked once」（跑过：Model 已收场而结果还没到时当失联放弃，模型被问了三次，红） |
| `P5_UnavailableReleasesNothing` | `agent/agent-host-local/tests/line-through/loop-batch.spec.ts`「saves nothing from that pass: no verdict and no card, and the whole batch is asked again」；`agent/agent-contract/tests/loop-record.spec.ts`「tells the engine which allowed actions the barrier and the order let out now, by the same rule」 | 准入答不可用：这一遍不存结论也不存卡，整批再问（准入被问 0、1、0、1），每个动作只判一次 | `BatchJudging.ask` 遇不可用不返回等待、留空接着问：先问到的放行落盘 |
| `L2_AdmissionResolves` | `agent/agent-host-local/tests/line-through/w2-rounds.spec.ts`「J2 a Tool action whose admission is unavailable waits, and runs once the admission answers」；`agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「asks admission only for the request its record holds, and asks again by the record when admission could not answer」 | 准入答不可用之后再问，动作照样运行，Run 完成 | 等待之后没有检查时刻叫醒（`CallLife.quiet` 在没有被拿着的调用时答真）；`LoopDrive.admit` 把不可用当被拦下 |
| `P6_CommitsBounded` | `agent/agent-host-local/tests/line-through/loop-run-lifecycle.spec.ts`「P6_CommitsBounded: a step commits at most CBase + CAct × its actions」（常数取引擎逐条数出的每步 12、每动作 7：一步自己的 take、ask、模型的两个点、issue、准备与喂回回复、processed、问一批、判它、喂回它、batch ready；一个动作的两个点、sent、accepted、processed、准备与写下它的消息；模型的 10、5 数的是现行环的节点，界是紧的，多一次提交就红）「P6_CommitsBounded: waiting on a call Tool holds commits nothing, however many checks pass」；`agent/agent-host-local/tests/line-through/w2-quiet-wait.spec.ts`「asks Tool again at each check while it waits for a call of a batch, without reading or writing its record」；`agent/agent-host-local/tests/line-through/w2-answers.spec.ts`「a read that answers unavailable once waits on the dependency and goes on, with no stop」；`session/session-adapters/tests/journal-loop.spec.ts`「commits on the revision it expects, recognizes the same write and refuses another under its operation」 | 等工具时每个检查时刻只问 Tool，记录的读写次数不变；读不可用时不提交；修订变了答 `changed` | `ChangeWait.until` 在 `CallLife.quiet` 答真时仍结束等待；`CallLife.quiet` 对拿着的调用答假。每步提交数的量化上界由本格第一条用例守 |
