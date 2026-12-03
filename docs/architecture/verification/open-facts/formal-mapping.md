# 活体丢了之后谁收场：性质、模型与设计的对应

本页说明 [OpenFactsClose.tla](OpenFactsClose.tla) 守住哪几条性质，模型的变量和动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

一次 execution 的执行记录是耐久的；推进它的驱动是进程里的活体，会丢。会话的一轮与执行记录各有自己的终结，而且不同时：

- 取消生效时，这一轮立刻成为终态；执行记录还要做完取消收束才结清。
- 收尾写下时，这一轮成为终态；执行记录还欠一次「收尾之后」的观察才结清。

所以有一段时间，这一轮已经结束，而执行记录还开着。这段时间里活体丢了，接着收场的一方不能靠「这一轮还在跑」认出它。规则在三处：[Agent 的规格](../../../../packages/agent/SPEC.md#可替换的环)的「终态之后的接手」，[Session 的规格](../../../../packages/session/SPEC.md#接手与恢复)，[控制、取消与故障恢复](../../runtime/control-and-recovery.md#恢复扫描)。

同形的另一处在结果接收：交给保管的调用结果，接收的提交结果不知道时由宿主的维护驱动接着做。维护答了拒绝，这份接收仍然欠着（[Agent 的规格](../../../../packages/agent/SPEC.md#宿主)）。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `NeverAbandoned` | 执行记录没结清时，要么有活体，要么持久的待办理由成立 | 取消之后或收尾之后丢了活体，这次执行永远开着 |
| `EventuallySettled` | 执行记录终究结清（进展性质，在接手与接收公平发生的前提下） | 会话悬着，或被当成空闲 |
| `NoAttemptAfterTerminal` | 这一轮成为终态之后，执行尝试数不再增加 | 接手破坏了「终态之后不新增执行尝试」 |
| `SettledMeansReceived` | 结清时没有欠着的接收 | 结果还没收进来，记录已经被回收 |

## 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `run` | 会话的一轮：在跑，或已有终态 |
| `exec` | 执行记录：在跑；`cancelling` 是有取消、没收尾；`observing` 是已收尾、欠「收尾之后」的观察；`settled` 是结清 |
| `live` | 有没有挂着的驱动 |
| `Lose` | 活体丢了：进程退出、换代，或驱动把一句不该有的「已结束」当成结束而退出 |
| `Due` | 恢复扫描的待办理由：这一轮在跑，或执行记录没结清 |
| `Takeover` | 接手。这一轮在跑时是一次新的执行尝试；这一轮已有终态时只做收口，不新增执行尝试 |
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
| `witness-*.cfg` | 无 | 各打破一条「永远不会」：取消之后丢活体、欠观察时丢活体、结清。它们证明上面的性质不是空成立 |

模型只有一次 execution、一份欠着的接收。它不含多个会话，不含扫描的周期与退避，不含「停下的次数」的上限。

运行：

```sh
TLA2TOOLS_JAR=<tla2tools.jar 的路径> docs/architecture/verification/open-facts/run-tlc.sh
```

## 证明到契约测试

| 性质 | 测试断言 | 去掉什么会变红 |
| --- | --- | --- |
| `NeverAbandoned`、`EventuallySettled` | 故障注入：取消生效之后、收束之前丢活体；收尾写下之后、观察之前丢活体。两处都核执行记录终究结清（`packages/agent/agent-host-local/tests/line-through/loop-crash-matrix.spec.ts` 的「AG-55」两条）。待办理由本身：`packages/session/session-storage-sql/tests/adoption.spec.ts`「a session is pending for an execution record that is not settled」 | 待办理由里去掉「执行记录没结清」（`session-storage-sql` 的 `worker/read-pending.ts`） |
| `NoAttemptAfterTerminal` | 同上两处，核接手的进程没有做过挂接；只做收口的接手不经 `claim`（`packages/session/session/tests/scan.spec.ts`「a session whose execution record is not settled after its Run ended」、`packages/session/session-adapters/tests/agent-drive.spec.ts`「close」、`packages/agent/agent/tests/engine-runtime-surface.spec.ts`「closing an execution out without taking it up」） | 让接手走「开始一次执行尝试」那条路 |
| `NeverAbandoned` | 还没结清的 execution，每个读端口的答复都带着还开着的责任，不答「已结束」（「AG-55」第二条里，收尾之后、观察之前读记录得到的是带着结束的记录） | 一个读端口在结清之前答「已结束」 |
| `EventuallySettled`（接收） | 维护答一次拒绝之后，同一个 execution 的接收仍在待办里，下一次维护把它收进来（`packages/agent/agent-host-local/tests/reception.spec.ts`「goes on driving an execution whose maintenance is denied」） | 维护遇到拒绝就结束这个 execution 的驱动（`agent-host-local` 的 `reception-driver.ts`） |
