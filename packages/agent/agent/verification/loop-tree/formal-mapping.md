# 新机制的调用树：责任闭合、取消与保管

AG-35、AG-37、AG-38、AG-39：新机制里一次 execution 结束只要责任交清，不等它调用的一方收场；取消往下传的是一句「不再持有」，消费责任交给保管方；结果不知道的调用挡住结束；一次 execution 只读一份采用依据。规则在 [Agent 的规格](../../../SPEC.md#可替换的环)。

## 状态与对应

下文的路径：`engine/` 指 `packages/agent/agent/src/engine/`；`loop-record.ts` 指 `packages/agent/agent-contract/src/loop-record.ts`（执行记录的折叠规则）；`journal-loop.ts` 指 `packages/session/session-adapters/src/testing/journal-loop.ts`（执行记录的写入者）；测试路径相对 `packages/`。

| 模型 | 实现 |
| --- | --- |
| 有孩子的节点 | 一次新机制的 execution；它的孩子是它发出的调用。孩子也有孩子时，那个调用是一次派发，另一头是另一个会话里的 execution |
| 没孩子的节点 | 一次模型或工具调用 |
| `rec[n]` | 执行记录里「已发出」的调用：模型调用的条目 `issued`（`ModelSteps.send`）、一批里动作的条目 `sent`（`CallLife.intend`），都与效果同一次提交；写入者 `journal-loop.ts` 的 `unpairedEffect` 不收不带效果的发出 |
| `mem[n]` | 活体内存：`LoopDrive` 与它的步骤对象，随活体丢；下一个驱动由 `runtime.ts` 的 `takeUp` 经 `loadLoop` 从记录接着走 |
| `resp[c]` 的 `caller`、`custodian` | 调用的消费责任在发出它的 execution（`loop-record.ts` 的 `loopObligations` 里），或在保管方（条目 `custody`：转后台写 `background`，取消写 `cancel`） |
| `settled[c]` | 结果已被 execution 喂给决定者（条目 `fed`），或已被保管方收下（Session 的落定谓词 `session-adapters/src/journal/view.ts` 的 `loopCustodyKept`） |
| `Background`、`Notify` | 转后台：`LoopDrive.background` 写 `custody`（`background`）并喂回已转后台。取消：`ControlSteps.cancel` 对每个在等的调用送「不再持有」，`EndSteps.close` 的取消候选对每个还在等的调用写 `custody`（`cancel`） |
| `Closed(n)` | `loop-record.ts` 的 `loopObligations` 为空；折叠规则 `finished` 在它不为空时答 `obligations-open` |
| `runEnd` | Run 的终态，归 Session |
| `inbox`、`Tell`、`Take` | 别的会话递来的话进 Session 的待处理输入；环的 `take` 由 `LoopDrive.take` 经 `journal.inputs` 取走，条目 `taken` 与输入取走的事件同一次提交 |
| `seen[n]`、`Adopt` | 记录的第一条 `adopted`：开启时 `runtime.ts` 的 `openingOf` 读一次会话的选择并解析；接续时 `takeUp` 按 `adopted` 的名字解析，版本不同就以 `rejected` 停下，不读会话此刻的选择。会话改选只影响之后开启的 execution |

## 性质

- `NoDup`：每个调用至多被启动一次，活体丢多少次都一样。
- `PinnedOnce`：一次 execution 的每次重算读同一份采用依据。
- `NoOrphan`：发出而答复没被收下的调用，恰有一方负责：还开着的 execution，或保管方。
- `UnknownHolds`：结果不知道的调用一旦发出，发出它的 execution 结束不了。
- `NoLostMessage`：递来的话要么在待处理里，要么被取走。
- `CancelQuiet`：取消生效之后不再发出调用（历史量上的不变式）。
- `CanEndAfterCancel`：根被取消、责任交清时，取消收尾就能走，不等它派出去的 execution 收场。

## 负控与见证

| 配置 | 改坏了什么 | 违反 |
| --- | --- | --- |
| `bad-volatile.cfg` | 「已发出」只记在内存 | `NoDup` |
| `bad-read-adopted.cfg` | 重算时读会话此刻的选择 | `PinnedOnce` |
| `bad-end-held.cfg` | 结束时不要求责任交清 | `NoOrphan` |
| `bad-issue-after-cancel.cfg` | 取消之后还发 | `CancelQuiet` |
| `bad-wait-for-child.cfg` | 取消收尾要等孩子都收场 | `CanEndAfterCancel` |
| `bad-drop-late.cfg` | 调用方结束之后递来的话丢掉 | `NoLostMessage` |

`witness-*.cfg` 各打破一条「永远不会」：根完成、根取消、有调用在保管方、结果到时调用方已结束、话被取走、Run 已取消而 execution 还开着。

`pinned.cfg` 与 `bad-read-adopted.cfg` 带两个版本，另加约束 `NoTell`，不探索递话，免得超出单线程两分钟的时限；递话由 `bad-drop-late.cfg` 与见证查。

树是三层四个节点：根，它派出去的 execution，根的一个叶子，那个 execution 的一个叶子。模型不含经过、收尾的否决与准入，它们在 `loop-exec`。「根终究会结束」是活性，仓库的跑法只认不变式，它在设计期用八个工作线程的完整模型查过，不在这里。

从仓库根运行，输出目录须不存在：

```sh
node scripts/with-test-slot.mjs --want 1 --min 1 python3 packages/model/tokenizer-tiktoken/verification/run_tlc.py packages/agent/agent/verification/loop-tree tmp/formal-agent-loop-tree --jar "$TLA2TOOLS_JAR"
```

## 证明到契约测试

「去掉什么会变红」指到代码位置，是读码推出的，没有逐条跑过变异。

| 性质 | 测试断言 | 用例 | 去掉什么会变红 |
| --- | --- | --- | --- |
| `NoDup` | 每次提交之后丢活体，再叫醒：记录与不丢时相同，每个调用只问一次；进程丢了之后新驱动接着走，什么也不问第二次；写入者不收不带效果的发出 | `agent/agent-host-local/tests/line-through/loop-crash-matrix.spec.ts`「goes on from its record each time: the same record, each call asked once, the execution settles」；`agent/agent-host-local/tests/line-through/loop-resume.spec.ts`「goes on from its record in the next process: Session takes it back, a new drive resumes it, nothing is asked twice」；`session/session-adapters/tests/journal-loop.spec.ts`「issues a call to the outside only with its effect, and finishes only once every such call is answered or handed over」 | `ModelSteps.send` 或 `CallLife.intend` 不把「已发出」与效果同一次提交；写入者 `unpairedEffect` 不核对成对 |
| `NoOrphan`、`CanEndAfterCancel` | 取消时派发出去的调用还在：这次 execution 以已取消结束，不再叫醒决定者，派发的会话没被取消，它的结果之后由保管方收下；记录只在取消之后收 `custody`（`cancel`），责任交清才收收尾 | `agent/agent-host-local/tests/line-through/loop-cancel.spec.ts`「ends cancelled without waking its decider again; what it dispatched is not cancelled, and its result goes to the custodian」；`agent/agent-contract/tests/loop-record.spec.ts`「hands to the custodian only an open call to the outside, for the cancel only once cancelled」「finishes only with every responsibility handed over, and only as its state allows」 | `EndSteps.close` 的取消候选（`fateOf`）对被调用方还拿着的调用不交保管、等它收场；折叠规则 `finished` 不判 `loopObligations` |
| `UnknownHolds` | 一个模型调用受理未知时取消：Run 的取消终态成立，execution 不结束；记录里结果不知道的调用既不喂回也不交保管，收尾不成立 | `agent/agent-host-local/tests/line-through/loop-cancel.spec.ts`「does not end while a model call it waits for was taken or not is unknown, though the Run is cancelled」；`agent/agent-contract/tests/loop-record.spec.ts`「keep a call whose result is not known: it is neither fed nor handed over, so nothing ends」 | `EndSteps.close` 的取消候选把 `fateOf` 答 `unknown` 的调用写成 `custody` |
| `PinnedOnce` | 一轮当中会话改选：在途的 execution 照旧，下一次用新的；记录只在开头收一次采用 | `agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「a session that chooses another loop mid-run: the execution under way keeps its loop, the next takes the new one」；`agent/agent-contract/tests/loop-record.spec.ts`「starts with the adoption and holds it once」 | `runtime.ts` 的 `takeUp` 改读会话此刻的选择，不按记录里的 `adopted` |
| `CancelQuiet` | 取消之后没有新的「已发出」与经过，决定者不再被叫醒；记录不收取消之后开的调用与经过 | `agent/agent-host-local/tests/line-through/loop-cancel.spec.ts`「ends cancelled without waking its decider again; what it dispatched is not cancelled, and its result goes to the custodian」；`agent/agent-contract/tests/loop-record.spec.ts`「opens no call and no pass once cancelled, and takes nothing once finished」 | `LoopDrive.step` 把读取消的分支挪到叫醒决定者（`wake`）之后；折叠规则 `open` 去掉 `after-cancel` |
| `NoLostMessage` | execution 结束之后递来的话，下一次 execution 取得到；Session 拿着没取的输入时，环问的收尾先取它 | `agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「words that come after an execution ended are taken by the next one」；`agent/agent-host-local/tests/line-through/official-loop.spec.ts`「does not end with an input Session handed to it and it did not take: it takes it and answers it first」 | Session 在 execution 结束之后丢掉递来的话（会话侧）；`EndSteps.close` 的环问的候选不经 `journal.inputs` 查还没取的输入 |
