# Run 取消与单调用中断的有限模型

[Cancellation.tla](Cancellation.tla) 检查取消与模型请求、工具动作和结果接收之间的交错。模型检查只说明给定抽象和有限范围内的性质。它不证明产品实现符合模型，也不证明外部服务最终响应。

## 采用与边界

| 契约拥有者                                                                             | 本模型采用的承诺                                                                                                    |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Agent 的四种控制及其六个阶段                                                           | 取消停止 execution 的新推进。单调用中断不终结 execution，也不取消其他调用。受理、撤权、生产者确认和物理停止分别表达 |
| Agent 的取消判断与路线                                                                 | 取消沿受信判断和唯一终态出口完成。已发生内容、费用和未交清责任保持原归属                                            |
| [Session 的终态与控制](../../../../session/SPEC.md#终态控制与取消)        | 取消生效时同次记录 Run 终态并撤销新发起资格。终态至多一次。迟到结果可以保存                                         |
| [PA-08](../../../../session/SPEC.md#终态控制与取消) | 按权威顺序处理取消与正常终结的竞争。Agent 已结束但 Session 尚未解释时，取消仍可先成为 Run 终态                      |
| [Session C3](../../../../session/SPEC.md#协调器与调度器)                    | 保存取消意图之后，沿原关联传播。传播完成不等于生产者已停止                                                          |

本模型补上派发、取消和接收的组合交错。现有 [Finishing 模型](../../../agent-contract/verification/models/Finishing.tla) 继续负责候选、判断、责任清单、原操作认回和条件终结的细节。Model reception 模型 继续负责接收共同提交与资格核验。本资源不替换这两份模型，也没有证明三个模型之间的精化关系。单个调用从意图到结局的一生（只有意图、受理不明、交保管、取消之后可收的写入、落定）归 [call-life 模型](../call-life/formal-mapping.md)。

## 状态、范围和动作

每个配置包含一个 Run、一个 execution 和一至两个具名的前台调用。正控分别使用一个模型调用加一个工具调用、两个模型调用。调用身份不复用。每个调用最多产生一份部分内容和一份收场内容，各自附带一个费用事实。内容与费用可以分别到达。费用 token 表示应保留的费用事实，不表示数值加总正确。

| 状态变量                                     | 含义与拥有者                                                                     |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| `run`、`terminalWrites`                      | Session 的 active/completed/cancelled 与终态提交次数                             |
| `cancel`                                     | 控制意图的 none/requested/revoked/rejected。requested 可以与正常完成竞争         |
| `eligible`                                   | 当前新推进资格。Session 取消生效和正常终态都撤销它                               |
| `fenced`、`confirmed`                        | Agent 已应用取消围栏，以及对停止新派发的确认。确认不表示物理停止                 |
| `agentEnd`、`handedOff`                      | Agent 的结束结论，以及交给持续接收方的原调用责任集合                             |
| `phase`、`outcome`                           | 每调用的 idle/prepared/running/finished，以及 none/complete/interrupted 收场结果 |
| `interrupted`、`cancelStops`、`singleTarget` | 单调用中断请求、Run 取消的前台中断请求，以及唯一单调用控制的原目标               |
| `produced`、`content`、`costs`               | 生产者保管的事实，以及接收方已保存的内容和费用                                   |
| `everContent`、`everCosts`                   | 观察用历史集合，只增不减。产品动作不读取它们                                     |
| `dispatchSafe`、`isolationSafe`              | 观察用布尔值，记录是否出现确认后派发或单调用控制越界。产品动作不读取它们         |

| 动作                                    | 状态变化与抽象边界                                                                                         |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `Prepare(c)`                            | 保存一次动作准备。取消可以发生在准备之后、派发之前                                                         |
| `Dispatch(c)`                           | 重新核对资格和围栏后派发。它表示原请求进入生产者排序域的线性化点，不表示网络包发送的时间                   |
| `RequestCancel`                         | 保存取消意图。它允许已有准备、派发和接收继续交错                                                           |
| `Revoke`                                | 同一原子动作撤销新推进资格、记录取消生效，并将 Run 终态设为 cancelled                                      |
| `RejectCancel`                          | 正常 Run 终态先成立时，将尚未生效的取消意图标为拒绝                                                        |
| `ApplyCancel`、`ConfirmCancel`          | Agent 应用围栏并对当前前台调用请求中断，随后确认。两步之间仍允许生产者完成和接收                           |
| `Interrupt(c)`                          | 只对目标调用发送中断请求，不改 Run、推进资格或 Run 取消状态                                                |
| `EmitPartial(c)`、`Complete(c, result)` | 生产者可在控制前后产生事实。已请求中断的调用仍可正常收场，也可报告 interrupted。中断请求本身不创建收场事实 |
| `ReceiveContent(t)`、`ReceiveCost(t)`   | 沿原身份保存事实。它们不要求 Run 或 Agent 仍活跃，也不要求对方事实先到达                                   |
| `Handoff`                               | 持续接收方接管已发调用的责任。它不清空生产者材料，不冒充生产者完成                                         |
| `FinishAgent`                           | 正常路径要求本有限工作集合已结束并完成接收。取消路径要求确认及原调用责任已交接，不要求生产者物理停止       |
| `InterpretComplete`                     | Session 将 Agent 正常结束解释为 Run completed。已有 cancelled 终态时不能覆盖                               |

`Next` 枚举上述动作的任意交错。没有状态裁剪、最大步数约束或对称性缩减。`CHECK_DEADLOCK FALSE` 允许完成后的合法静止，`NoInternalDeadlock` 另行检查：只有所有必要责任都完成的状态可以没有下一动作。合法 stuttering 不等于进展，进展由时序性质检查。

## 性质与负控

| 要求                | 检查                                                          | 负控与预期反例                                                                             |
| ------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| P1 确认后不发新动作 | `NoDispatchAfterConfirmation`                                 | `bad-model-fence`、`bad-tool-fence` 删除 `Dispatch` 的围栏核对。已准备动作在确认之后才派发 |
| P2 保留已有内容     | `RetainContent`                                               | `bad-content` 清空接收方已存内容，历史集合仍保留该事实                                     |
| P2 保留已有费用     | `RetainCosts`                                                 | `bad-cost` 清空接收方已存费用，历史集合仍保留该事实                                        |
| P3 单调用隔离       | `SingleCallIsolation`、`OtherCallsProgress`                   | `bad-interrupt` 将中断目标扩展到全部 running 调用。两个模型调用同时在途时违反隔离          |
| P4 接收有进展       | `EventualReception`                                           | `bad-reception` 删除内容接收动作。生产者已产生内容，公平调度仍不能保存它                   |
| P4 终结有进展       | `EventualTermination`、`CancelProgress`、`NoInternalDeadlock` | `bad-finish` 删除 Agent 完成动作，产生永久未结束的时序反例                                 |

正控还检查 `TypeOK`、`TerminalUnique` 和 `ConfirmationFenced`。`OtherCallsProgress` 要求单调用中断后，其他已发调用最终收场。Run 的继续由不变的推进资格、未改变的 Run 状态和 `EventualTermination` 共同检查。另一次显式 Run 取消仍可合法终结该 Run。

负控各自只改变具名故障开关，不改性质。两个时序负控的 cfg 各只选择一个时序性质，因为 TLC 的时序失败消息不包含性质名。运行器同时核对 cfg、退出码和反例标记，语法错误、工具失败和超时均不算检出。

## 公平性与环境前提

两个常规正控对内部推进、控制传播、责任交接、内容与费用接收使用逐动作弱公平性。动作持续可用时，调度器最终会执行它。用户取消、单调用中断和部分内容产生没有公平性要求，因而取消可以不发生，也可以发生在任意可用时刻。

常规 `Spec` 另假定每个已发调用最终沿 `FinishCall` 收场。这是外部响应前提，可以包含正常完成或中断完成。模型没有设置完成的时间上限，也没有假定取消请求立刻使生产者停止。

`valid-no-response` 使用 `CancelWithoutResponse`，撤掉生产者响应公平性，增加取消请求的弱公平性。它只检查逻辑终结、已产生事实的接收和取消推进，不检查外部调用最终停止。此配置检查逻辑取消能否在生产者永久不响应时完成。正常终态先成立仍是合法竞争结果。

所有进展结论还以前台工作集合有限、当前访问资格可用、受信取消判断最终允许收束、责任接收方持续可用为前提。`FinishAgent` 抽象已经满足的 Finishing 条件，不重新证明政策判断或责任转移提供者。永久拒绝、未知提交、依赖永久消失和无限新输入不在本模型的进展承诺内。这些条件不限制本模型要检查的取消、派发、生产者完成和接收之间的交错。

## 源码映射

下文的路径：`engine/` 指 `packages/agent/agent/src/engine/`；`journal-loop.ts` 指 `packages/session/session-adapters/src/testing/journal-loop.ts`（执行记录的写入者）；测试路径相对 `packages/`。

| 模型边界 | 实际入口 | 对应与验证边界 |
| --- | --- | --- |
| 取消与中断控制 | [ExecutionControl、ControlStage、ControlRecord](../../../agent-contract/src/execution.ts) | 公开形状区分六个控制阶段。本模型的 confirmed 仅指派发围栏确认，不能直接写成 `physically-stopped`。引擎从执行记录读控制（`LoopRecordRead.controls`） |
| Session 意图及 Run 终态 | [decideCancelRun、decideStopCall](../../../../session/session-contract/src/decide-control.ts)，[Session SPEC](../../../../session/SPEC.md#协调器与调度器) | `Revoke`、`RejectCancel`、`InterpretComplete` 归 Session。推进资格撤销之后，写入者 `journal-loop.ts` 的 `standing` 对推进类提交答 `stale-advance`，只收 `closesCancel` 认得的了结取消的提交；Session 由写入者的 `intent` 把记录里的 `finished` 读成结束意图 |
| 控制入口 | 宿主 `packages/agent/agent-host-local/src/host.ts` 的 `control`，外面包 `loop-routing.ts` 的 `withLoopControls` | 入口先经日志的 `control` 保存命令，引擎在下一步从记录读到它：`ControlSteps.forward` 推进单调用控制，`ControlSteps.cancel` 推进取消。引擎自己的 `control` 句柄（`engine/runtime.ts` 的 `handleOf`）答 `unsupported`。任何一步失败时，入口把失败原样返回；调用方用同一 operation 重试，已保存的阶段按原操作认回 |
| `Prepare(c)` | `LoopDrive.ask` 写 `asked`；模型经 `ModelSteps.issue` 准备；工具经 `LoopDrive.admit`（程序的调用）或 `BatchJudging.judge`（一批）判过，请求由 `materials.preserve` 固定 | 准备了不等于已发出 |
| `Dispatch(c)`：模型 | `ModelSteps.send` 把 `issued` 与效果同一次提交（经 `Writes.write`，带推进资格）；之后 `ModelSteps.stand` 只在推进处境下经 `ModelSteps.admit` 调 `models.calls.admit` | 线性化点是那一次提交：取消生效之后写入者 `standing` 不收它；`LoopDrive.step` 先读取消，不再走到 `ModelSteps.issue`；取消之后处境是收口（`LoopDrive.closing`），Model 答没受理过时不再交出 |
| `Dispatch(c)`：工具 | `CallLife.intend`（程序的调用从 `LoopDrive.admit` 来，一批里的动作从 `BatchSteps.send` 来）把 `issued` 或 `sent` 与只有意图的效果同一次提交；之后 `CallLife.stand` → `handOver` → `invoke` 读固定的请求交给 `tools.invoke` | 线性化点是意图的那一次提交。之后的 `invoke` 以完整原请求交出或认回，不是新的派发；收口时只有意图的调用照样以原请求认回（规格「一次调用的一生」）。核对与 invoke 之间没有另一个窗口 |
| 关联提交 | `CallLife.associate` 经 `LoopDrive.keep` 写下 Tool 返回的引用 | 它记录 `Dispatch(c)` 已经发生的事实，不是新的派发。取消之后写入者 `effectsOf` 与 `closesCancel` 的 `recognised` 照收认回的关联。迟到的结果按原引用接收，对应 `ReceiveContent`、`ReceiveCost` |
| `ApplyCancel`、`ConfirmCancel` | `ControlSteps.cancel`：先 `establishCancellation`（`intent-established`、`qualification-revoked`），再经私有的 `ask` 对每个已关联、还在等的调用经 `journal.control` 写一次「不再持有」（`cancelInterrupt` 得出 `interrupt-model` 或 `withdraw-tool`） | 围栏是 `LoopDrive.step` 的取消分支加写入者 `standing`。引擎先确立取消，再逐调用送控制。没有引用的意图不发控制，由 `CallLife` 以原请求认回 |
| `Interrupt(c)` | 宿主控制入口；`ControlSteps.forward` 经 `advanceModelControl`、`advanceToolControl`（`packages/agent/agent/src/control.ts`）推进 | 只作用于记录里那个目标调用，不改 Run 与推进资格 |
| `EmitPartial(c)`、`Complete(c, result)` | 引擎没有对应 | 这是生产者（Model、Tool）的动作 |
| `ReceiveContent(t)`、`ReceiveCost(t)` | `packages/agent/agent/src/receiving.ts` 的 `createAgentModelReceiver`、`tool-receiving.ts` 的 `createAgentToolReceiver`；写入者 `packages/session/session-adapters/src/testing/journal-receiving.ts` 的 `createJournalReceiving` | 接收不要求 Run 或 execution 仍活跃。引擎只读：`entries.receivedOf`、`model-call.ts` 的 `modelReceived`。共同提交和原操作认回另由 reception 模型覆盖 |
| `Handoff` | `EndSteps.close` 的取消候选（私有的 `cancelled`）：经 `fateOf` 调 `CallLife.stand`（收口处境），结果到了、转后台或被拿着的写 `custody`（`cancel`）；压缩先 `CompactSteps.cancel`；开着的卡按取消关闭 | 写入者 `closesCancel` 只收这些条目；折叠规则对 `custody`（`cancel`）要求记录已取消。本模型只记录接收责任交接，不证明 U-29 的 Rh 保管、磁盘耐久或跨进程恢复 |
| `FinishAgent` | 取消路线：`EndSteps.close` 的取消候选交清之后写 `finished`（`cancelled`）；有说不清的调用就不写。正常路线：`EndSteps.close` 的脚本候选 | `finished` 只由 `EndSteps` 写；折叠规则 `finished` 要求义务为空。Agent 结束不等生产者物理停止 |
| 唯一终态出口 | `EndSteps.close` 收三种候选（脚本、故障、取消） | Journal 的 `commitSettlement`、`tryFinish` 引擎没有对应：新机制由日志的 `appendLoop` 收 `finished`，Session 再读结束意图 |

跨进程消息被抽象成可任意延迟的独立动作。权威撤权与生产者新受理必须在同一排序依据上核对，本模型用 `eligible` 表示该依据。实现应验证远端旧快照、缓存许可、失联和重新挂接时的围栏，本模型没有假定进程内布尔值能够提供这些保证。

本模型没有展开租户身份、后台 Tool、暂停、停用、单调用重复控制、多个 execution、模型重试、工具建议准入、完整取消判断或消息丢失后的重传。不得由本模型推导这些行为。尚未裁定的 prefixes、authority 主体类别和登记表缺席语义不进入模型。

## 转契约测试的清单

用例跑真实的引擎、Session 与存储。「去掉什么会变红」是读码推出的，没有逐条跑过变异。

| 性质 | 用例 | 断言 | 去掉什么会变红 |
| --- | --- | --- | --- |
| `NoDispatchAfterConfirmation` | `agent/agent-host-local/tests/line-through/w2-answers.spec.ts`「a cancel after the request is fixed, before the commit that sends it: that commit does not land, the call is not sent」；`agent/agent-host-local/tests/line-through/w2-control.spec.ts`「J3 cancels from Session: the Run ends cancelled, the intent is established, nothing new is sent」；`agent/agent-host-local/tests/line-through/loop-cancel.spec.ts`「answers a model call the Model never took once the cancel stands, and does not send it again」；`agent/agent-contract/tests/loop-record.spec.ts`「opens no call and no pass once cancelled, and takes nothing once finished」 | 发出那次提交不落地、模型没被调；取消之后没有新的模型请求与工具调用；Model 答没受理过时不再交出；记录不收取消之后开的调用 | 写入者 `standing` 不核推进资格；`ModelSteps.stand` 在收口处境下照样 `admit`；折叠规则 `open` 去掉 `after-cancel` |
| `RetainContent` | `agent/agent-host-local/tests/line-through/loop-cancel.spec.ts`「ends cancelled without waking its decider again; what it dispatched is not cancelled, and its result goes to the custodian」；`agent/agent-host-local/tests/line-through/w2-background.spec.ts`「a backgrounded call that ends after its Run ended still hands its outcome back」；`agent/agent-contract/tests/loop-record.spec.ts`「feeds a call once, also one handed over to the background; after a cancel it still records an answer」 | 取消之后到的结果照收，交给保管方 | 接收要求 execution 仍活跃；`EndSteps.close` 的取消候选不写 `custody` |
| `RetainCosts` | `agent/agent-host-local/tests/line-through/w2-received-rollback.spec.ts`「keeps its cost when its first received commit is rolled back: the Model pushes it again」；`agent/agent-host-local/tests/line-through/w2-control.spec.ts`「J3 cancels from Session: the Run ends cancelled, the intent is established, nothing new is sent」 | 取消之后费用照样保存，第一次保存回滚之后 Model 重推再保存 | `receiving.ts` 的接收拒绝已取消的 execution |
| `SingleCallIsolation`、`OtherCallsProgress` | `agent/agent-host-local/tests/line-through/w2-control.spec.ts`「J4 interrupts the Model call and the Run goes on with the next request」「J4 answers not-found for a Tool target the session does not hold, the same as a Model target, and leaves the Run alone」 | 单调用中断到达生产者确认，Run 仍在进行，发出下一次请求；不在手里的目标答 not-found，Run 不受影响。两个调用同时在途时只中断一个，另一个照常拿到结果、这次执行完成：`agent/agent-host-local/tests/line-through/loop-control.spec.ts`「SingleCallIsolation, OtherCallsProgress: Tool is told about the named call alone, the other is answered as it ends, and the execution completes」（跑过：`ControlSteps.forward` 把控制也发给其余在等的调用，Tool 收到两条，红） | `LoopDrive.step` 选取消的条件放宽到别的控制；`ControlSteps.forward` 对目标之外的调用施控制 |
| `EventualReception` | 同 `RetainContent`、`RetainCosts` 的用例 | 结果与费用最终保存 | 接收者不重试、不按原操作认回 |
| `EventualTermination`、`CancelProgress` | `agent/agent-host-local/tests/line-through/w2-cancel-end.spec.ts`「each Run cancelled by cancel-run ends, the second one of a session like the first」「the Run an archive cancels ends too」；`agent/agent-host-local/tests/line-through/loop-cancel.spec.ts`「recognises a tool call whose association is not known before it hands the call over: the execution settles」「answers an intent Tool refuses when it is recognised after the cancel: no custody waits on it」 | 每次取消的 execution 都以取消收尾、落定 | `EndSteps.close` 的取消候选不写 `finished`；`fateOf` 把被拿着的调用当说不清 |
| `NoInternalDeadlock` | `agent/agent-host-local/tests/line-through/loop-cancel.spec.ts`「NoInternalDeadlock: it settles all the same: the record ends cancelled, each call is handed to the custodian and each result is saved」 | 两个调用在途、一个被中断、这一轮被取消：记录照样以已取消收尾，两个调用都交保管，两个结果都保存 | `EndSteps` 的取消收尾不写 `finished`（跑过，红） |
| `TerminalUnique` | `agent/agent-host-local/tests/line-through/loop-cancel.spec.ts`「leaves one end when a cancel stands while the end is being written: the record and the Run both say cancelled」；`agent/agent-contract/tests/loop-record.spec.ts`「is cancelled once」 | 只有一条 `finished`，是取消；第二条 `cancelled` 答 `already-cancelled` | 写入者 `closesCancel` 收任意 `finished`；折叠规则 `cancelled` 不判已取消 |
| `ConfirmationFenced` | `agent/agent-host-local/tests/line-through/w2-control.spec.ts`「J3 cancels from Session: the Run ends cancelled, the intent is established, nothing new is sent」 | 取消意图确立，Run 以取消结束，之后没有新发出 | `ControlSteps.cancel` 不调 `establishCancellation` |

结果不知道的调用挡住取消收尾（`loop-cancel.spec.ts`「does not end while a model call it waits for was taken or not is unknown, though the Run is cancelled」）：Run 的取消终态照样成立，execution 不结束。这在本模型 `CancelProgress` 的前提之外，归 [call-life 模型](../call-life/formal-mapping.md)。
