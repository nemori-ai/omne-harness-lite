# 活体丢了之后谁收场：性质、模型与设计的对应

本页说明 [OpenFactsClose.tla](OpenFactsClose.tla) 守住哪几条性质，模型的变量和动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

一次 execution 的执行记录是耐久的；推进它的驱动是进程里的活体，会丢。会话的一轮与执行记录各有自己的终结，而且不同时：

- 取消生效时，这一轮立刻成为终态；执行记录还要做完取消收束才结清。
- 收尾写下时，这一轮成为终态；执行记录还欠一次「收尾之后」的观察才结清。
- 接续被 Agent 确定拒绝时，这一轮被有界收束为失败；执行记录原样开着，既没有取消也没有收尾。

所以有一段时间，这一轮已经结束，而执行记录还开着。这段时间里活体丢了，接着收场的一方不能靠「这一轮还在跑」认出它。

前两种由引擎收口。引擎收不动的记录，和第三种，由 Agent 放弃：不经引擎，在执行这一层把记录结束。放弃只在这一轮已有终态之后。规则在三处：[Agent 的规格](../../../../packages/agent/SPEC.md#可替换的环)的「终态之后的接手」，[Session 的规格](../../../../packages/session/SPEC.md#接手与恢复)，[控制、取消与故障恢复](../../runtime/control-and-recovery.md#恢复扫描)。

同形的另一处在结果接收：交给保管的调用结果，接收的提交结果不知道时由宿主的维护驱动接着做。维护答了拒绝，这份接收仍然欠着（[Agent 的规格](../../../../packages/agent/SPEC.md#宿主)）。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `NeverAbandoned` | 执行记录没结清时，要么有活体，要么持久的待办理由成立 | 取消之后或收尾之后丢了活体，这次执行永远开着 |
| `EventuallySettled` | 执行记录终究结清（进展性质，在接手与接收公平发生的前提下） | 会话悬着，或被当成空闲 |
| `NoAttemptAfterTerminal` | 这一轮成为终态之后，执行尝试数不再增加 | 接手破坏了「终态之后不新增执行尝试」 |
| `SettledMeansReceived` | 结清时没有欠着的接收 | 结果还没收进来，记录已经被回收 |
| `SettledMeansTerminal` | 记录结清时，这一轮已有终态 | 还在跑的一轮被放弃，工作丢了 |
| `StuckOnlyUnclosable` | 在收口的记录只有引擎收不动才被放弃 | 引擎收得动的记录没有收口就被结束，卡与在途调用没人收 |

## 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `run` | 会话的一轮：在跑，或已有终态 |
| `exec` | 执行记录：在跑；`cancelling` 是有取消、没收尾；`observing` 是已收尾、欠「收尾之后」的观察；`settled` 是结清 |
| `live` | 有没有挂着的驱动 |
| `able` | 引擎推不推得动这条记录，分往前推与收口两面；一条记录一生不变 |
| `halts`、`chalts` | 宿主记的停下次数：往前推时的，收口时的。只记在进程里，活体丢了从零数起 |
| `Halt` | 驱动在同一步停下，宿主记一次 |
| `Bound` | 往前推停到上限，接续被拒，会话把这一轮有界收束为失败；执行记录原样开着 |
| `Abandon`、`abandoned` | 放弃。`open`：这一轮已有终态而记录原样开着，只做收口的接手问到它时放弃。`stuck`：记录在收口而收口停到上限时放弃 |
| `Lose` | 活体丢了：进程退出、换代，或驱动把一句不该有的「已结束」当成结束而退出 |
| `Due` | 恢复扫描的待办理由：这一轮在跑，或执行记录没结清 |
| `Takeover`、`CloseOnly` | 接手。这一轮在跑时是一次新的执行尝试；这一轮已有终态时只做收口，不新增执行尝试 |
| `CancelClose`、`Observe` | 接手之后做完取消收束、「收尾之后」的观察 |
| `recv`、`Receive`、`Denied` | 一份提交结果不知道的接收；维护把它收进来，或这一次被拒绝 |

## 配置

| 配置 | 改坏了什么 | 预期 |
| --- | --- | --- |
| `positive.cfg`、`positive-many-losses.cfg` | 无；活体至多丢 2 次与 5 次 | 通过 |
| `bad-scan-only-active.cfg` | 扫描只认「这一轮还在跑」 | 违反 `NeverAbandoned` |
| `bad-scan-only-active-liveness.cfg` | 同上，只查进展 | 违反 `EventuallySettled` |
| `bad-drop-on-denied.cfg` | 接收维护遇到拒绝就丢下这个执行 | 违反 `EventuallySettled` |
| `bad-takeover-attempts.cfg` | 终态之后的接手也新增执行尝试 | 违反 `NoAttemptAfterTerminal` |
| `bad-open-ignored.cfg` | 这一轮已有终态而记录原样开着时，接手什么都不做 | 违反 `EventuallySettled` |
| `bad-no-abandon.cfg` | 收口收不动的记录没有人放弃 | 违反 `EventuallySettled` |
| `bad-abandon-active.cfg` | 这一轮还在跑就放弃 | 违反 `SettledMeansTerminal` |
| `witness-*.cfg` | 无 | 各打破一条「永远不会」：取消之后丢活体、欠观察时丢活体、结清、有界收束之后记录开着、两种放弃。它们证明上面的性质不是空成立 |

模型只有一次 execution、一份欠着的接收。它不含多个会话，不含扫描的周期与退避。停下次数的上限在模型里取 2。

运行：

```sh
TLA2TOOLS_JAR=<tla2tools.jar 的路径> docs/architecture/verification/open-facts/run-tlc.sh
```

## 证明到契约测试

| 性质 | 测试断言 | 去掉什么会变红 |
| --- | --- | --- |
| `NeverAbandoned`、`EventuallySettled` | 故障注入：取消生效之后、收束之前丢活体；收尾写下之后、观察之前丢活体。两处都核执行记录终究结清（`loop-crash-matrix.spec.ts` 的「AG-55」两条）。待办理由本身：`adoption.spec.ts`「a session is pending for an execution record that is not settled」 | 待办理由里去掉「执行记录没结清」（`session-storage-sql` 读待办的那一步） |
| `NoAttemptAfterTerminal` | 同上两处，核接手的进程没有做过挂接；只做收口的接手不经 `claim`（`scan.spec.ts`「a session whose execution record is not settled after its Run ended」、`agent-drive.spec.ts`「close」、`engine-runtime-surface.spec.ts`「closing an execution out without taking it up」） | 让接手走「开始一次执行尝试」那条路 |
| `NeverAbandoned` | 还没结清的 execution，每个读端口的答复都带着还开着的责任，不答「已结束」（「AG-55」第二条里，收尾之后、观察之前读记录得到的是带着结束的记录） | 一个读端口在结清之前答「已结束」 |
| `EventuallySettled`（放弃） | 这一轮已有终态而记录原样开着：放弃把记录结束为失败，会话收讫后结清，终态不变（`execution-abandon.spec.ts` 第二条）。记录已收尾、欠着观察：放弃结掉观察，记录结清（同一文件第三条）。收口的处境判定：开着且没有取消就放弃，不取环；折叠不出来的放弃（`engine-runtime-surface.spec.ts`「closing an execution out without taking it up」一组） | 收口对「开着、没有取消」答拒绝（`agent` 引擎的 `closeOut`） |
| `SettledMeansTerminal` | 这一轮还在跑时放弃被拒，记录的修订不变（`execution-abandon.spec.ts` 第一条） | 存储线程对「放弃」的会话检查（`session-storage-sql` 的 `check.ts`） |
| `StuckOnlyUnclosable` | 宿主的账本把收口时的停下与往前推时的停下分开计；只有收口停到上限，宿主才在收口时交给引擎（`halt-ledger.spec.ts`、`loop-routing.spec.ts`「hands the engine, with a close」）；引擎没被告知停到上限时照常起收口的驱动（`engine-runtime-surface.spec.ts`「drives an end whose observation is open」） | 账本不分处境；或引擎不看宿主交来的这句话 |
| `EventuallySettled`（接收） | 维护答一次拒绝之后，同一个 execution 的接收仍在待办里，下一次维护把它收进来（`reception.spec.ts`「goes on driving an execution whose maintenance is denied」） | 维护遇到拒绝就结束这个 execution 的驱动（`agent-host-local` 的接收驱动） |

## 对方已经不在了：结束之后各方怎样放手

[GoneCounterparty.tla](GoneCounterparty.tla) 接着上面的模型往后说。上面的模型说一条执行记录怎样结束；这一份说它结束之后，别人为它留着的三样东西怎样各自放手：会话名下登记着的一次调用，被调用方欠着的一份交付，Agent 为它排着的接收维护。上面的模型假设欠着的结果终究会收进来（`Receive` 带强公平）；这一份去掉这个假设：被调用方手里可以根本没有这次调用。

### 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `Settles` | 结束了的执行终究结清，被调用方永远不答也一样 | 记录永远开着，恢复扫描每一轮都来问一遍；会话永远判不成空闲 |
| `SettledHoldsNothing` | 结清的执行，会话名下不留它的调用 | 会话确认了一次它还在等结果的执行 |
| `ClosedKeepsLive` | 环自己收的口，不作废被调用方手里还有的调用 | 转后台的调用、晚到的结果被丢掉 |
| `DeliveryReleased` | 欠给它的交付终究放手 | 被调用方对一个已结清的执行永远重试 |
| `MaintenanceEnds` | 为它排着的接收维护终究摘掉 | 维护对一个早已结清的执行永远重排 |

### 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `has` | 被调用方手里有没有这次调用。有：它终究做完并交付。没有：没受理、失联或宿主重启丢了，它永远不答 |
| `call` | 会话名下这次调用的登记：`out` 还在外，`resulted` 结果收下了，`voided` 作废了 |
| `EngineVoids` | 活着的环问到被调用方权威地没有这次调用，把它作废 |
| `LoopCloses` | 环自己收口。被调用方手里有的调用可以还在外：它的结果晚到照样收 |
| `Abandon` | 放弃。不问被调用方；名下还在外的调用作废，依据是等它的环已经没了 |
| `Settle` | 会话名下不再留着这次执行的调用，才确认到结束；确认到了，记录结清并留下墓碑 |
| `deliv`、`Deliver`、`tomb` | 被调用方做完后欠着的交付。记录没结清就收下；结清了，认到结清而放手 |
| `Sweep` | 下一代写入者清掉墓碑。它什么时候来不由这次执行定，可以赶在交付与维护之前 |
| `Known` | 认得出已结清：墓碑在；墓碑清掉之后，记录里没有这次执行的行、而会话日志里它的那一轮已经结束 |
| `maint`、`Maintain` | 接收维护读到已结清就摘掉 |

### 配置

| 配置 | 改坏了什么 | 预期 |
| --- | --- | --- |
| `gone-positive.cfg` | 无 | 通过 |
| `gone-bad-call-kept.cfg` | 放弃不作废名下的调用 | 违反 `Settles` |
| `gone-bad-void-on-any-end.cfg` | 环自己收口时也把没结果的调用作废 | 违反 `ClosedKeepsLive` |
| `gone-bad-maint-keeps.cfg` | 维护读到已结清仍然排着 | 违反 `MaintenanceEnds` |
| `gone-bad-sweep-forgets.cfg` | 墓碑清掉之后结清就认不出来 | 违反 `DeliveryReleased` 与 `MaintenanceEnds` |
| `gone-bad-ended-as-swept.cfg` | 只看日志里那一轮结束了就当已结清，不看记录的行还在不在 | 违反 `Settles`：交付被放手而没有收下，调用永远在外 |
| `gone-witness-*.cfg` | 无 | 各打破一条「永远不会」：有调用被作废、环收口之后结果晚到、作废之后交付认到墓碑、墓碑清掉时交付还欠着而维护还排着 |

模型里一次执行只有一次调用、一份交付。它不含转后台的调用：那种调用由会话另外引用着，放弃不作废它。它也不含还没开环的执行：那时记录里同样没有它的行，但日志里它的那一轮还没有结束。

### 模型与实现

| 规则 | 实现 | 用例 |
| --- | --- | --- |
| 放弃作废名下还在外的调用 | `session-adapters` 的 `runEndOf` 在环没有收完时给结束带上 `abandoned`；`session-contract` 的 `endedEntries` 据此为 `unansweredCalls` 各写一条作废 | `session-adapters/tests/execution-settlement.spec.ts`「an abandoned execution and the calls still out under its name」；`session-contract/tests/call-settlement.spec.ts`「the calls an abandoned end voids」 |
| 环自己收的口不作废 | 同一处：没有 `abandoned` 就不写 | 把判据改成「任何结束都作废」，`session-adapters` 的两条结清用例变红 |
| 维护读到已结清就摘掉 | `agent` 的两个接收方：`targets.forExecution` 答 `terminal` 时维护答没有待办 | `agent/tests/tool-receiver.spec.ts`、`model-receiver.spec.ts`「whose record is settled has nothing pending」 |
| 墓碑清掉之后照样认得出已结清 | `session-storage-sql` 的读 `session.execution-run-end` 从会话日志答这次执行的那一轮结束没有，凭据是结束它的那条条目；`session-adapters` 的 `settledAt` 在记录里没有这一行时问它，`resolve` 答结清，`forExecution` 答 `terminal` | `session-adapters/tests/execution-settlement.spec.ts`「after the next writer generation swept the tombstone」；`session-storage-sql/tests/execution-index.spec.ts`「the end of the Run that started an execution」 |
| 记录的行还在时不这样读 | `settledAt` 只在事件读答没有这一行时才问日志 | 同一份用例「a record that still stands is not read as swept」；去掉这个条件，它变红 |
