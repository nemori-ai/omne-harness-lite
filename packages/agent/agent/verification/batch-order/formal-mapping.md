# 一批获准动作的发起次序

AG-33：同一批获准动作的先后由 Agent 掌握。一个动作可以发起，当且仅当排在它前面的每个获准动作都满足其一：槽位已经填满；它与这个动作都可以同时进行。

下文的路径：`engine/` 指 `packages/agent/agent/src/engine/`；`loop-record.ts` 指 `packages/agent/agent-contract/src/loop-record.ts`（执行记录的折叠规则，引擎与写入者用同一份）；测试路径相对 `packages/`。

## 状态与对应

| 模型 | 实现 |
| --- | --- |
| `beside[i]` | 获准判断 `LoopVerdict` 的 `concurrent`：`BatchJudging.chained` 取自可信请求来源 `toolRequests.describe` 答的 `concurrent`，随条目 `judged` 进记录；`loop-record.ts` 的 `concurrent` 读它 |
| `verdict[i]` | 条目 `judged` 的 `verdict`：`allowed` 或 `denied`；折叠进 `LoopAct.verdict` |
| `slot[i]` 的 `none`、`dispatched` | `LoopAct.sent` 为假；`LoopAct.sent` 为真而 `LoopAct.slot` 为空 |
| `slot[i]` 的 `final`、`background`、`denied` | `LoopAct.slot` 的 `received`（工具的结果，「执行动作之后」经过之后写）或 `refused`（不会有结果）、`background`（转后台的占位）、`denied`（拒绝槽位） |
| `Sendable(i)` | `loop-record.ts` 的 `loopSendable`：屏障打开（`barrierOpen`），动作获准而没发出，且 `waitsOnEarlier` 为假 |
| `Passed(j)`、`MayRunBeside(i, j)` | `waitsOnEarlier`：排在前面的获准动作已发出，且槽位不为空，或两个动作的 `concurrent` 都为真 |
| `Send` | `BatchSteps.next` 取 `loopSendable` 的第一个，`BatchSteps.send` 经 `CallLife.intend` 把条目 `sent` 与效果同一次提交。折叠规则 `sent` 用同一个 `waitsOnEarlier` 判，越序的答 `out-of-order`，写入者不收 |
| `Fill` | `BatchSteps.settle`：`CallLife.stand` 答结果到了写 `received`，答占位写 `background`；`BatchSteps.unanswered` 对不会有结果的调用写 `refused` |

引擎比模型严一处：排在前面的获准动作还没发出时，后面的一律不发（`waitsOnEarlier` 里的 `!item.sent`），模型允许两个都可以同时进行的动作越序发出。这只收窄可达的发出次序，三条性质照样成立：没有动作在发起中时，排在最前、获准而没发出的那个总可以发。

## 性质

- `ExclusiveAfterEarlier`：有效果的动作在发起中时，排在它前面的每个获准动作的槽位都已填满。
- `SharedAfterEarlierExclusive`：只读的动作在发起中时，排在它前面的每个有效果的获准动作的槽位都已填满。
- `EveryAllowedIsSent`：没有动作在发起中而还有获准动作没发起时，至少有一个可以发起。它是不停住的安全性表述，不是公平性证明：槽位总会被填满这一点由 Tool 的交付保证，不在本模型里。

## 负控

| 配置 | 改坏了什么 | 违反 |
| --- | --- | --- |
| `bad-eager.cfg` | 一口气全发 | `ExclusiveAfterEarlier` |
| `bad-shared-overtakes.cfg` | 只读的动作不等排在它前面的有效果的动作 | `SharedAfterEarlierExclusive` |
| `bad-background-blocks.cfg` | 把后台占位当成没有结果 | `EveryAllowedIsSent` |

四个动作、每个动作两种标记与两种判断的全部组合都探索到。模型不含取消、换挂接与嵌套动作；取消与屏障在 `loop-batch` 模型里，换挂接与嵌套动作由引擎的用例守。

从仓库根运行，输出目录须不存在：

```sh
node scripts/with-test-slot.mjs --want 1 --min 1 python3 packages/model/tokenizer-tiktoken/verification/run_tlc.py packages/agent/agent/verification/batch-order tmp/formal-agent-batch-order --jar "$TLA2TOOLS_JAR"
```

## 证明到契约测试

「去掉什么会变红」是读码推出的，没有逐条跑过变异。

| 性质 | 测试断言 | 用例 | 去掉什么会变红 |
| --- | --- | --- | --- |
| `ExclusiveAfterEarlier` | 前一个只读、后一个有效果：前一个发出而没有槽位时，后一个的 `sent` 答 `out-of-order`；两个都有效果时，第二个在第一个有槽位之前不发，两者不同时运行 | `agent/agent-contract/tests/loop-record.spec.ts`「sends the allowed actions in the order they were named, an exclusive one only after the earlier ended」；`agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「sends the second action of a batch only once the first has its slot, neither running beside the other」 | 规则 `sent` 与 `loopSendable` 不调 `waitsOnEarlier`（一口气全发） |
| `SharedAfterEarlierExclusive` | 前一个有效果、后一个只读：前一个发出而没有槽位时，后一个的 `sent` 答 `out-of-order` | `agent/agent-contract/tests/loop-record.spec.ts`「sends the allowed actions in the order they were named, an exclusive one only after the earlier ended」 | `waitsOnEarlier` 只看后一个动作的 `concurrent`，不看前一个的 |
| `EveryAllowedIsSent` | 前一个有了结果或后台占位之后，后一个可以发出；`loopSendable` 在前一个有槽位之后答出后一个，前一个被拒时直接答出后一个 | `agent/agent-contract/tests/loop-record.spec.ts`「sends the allowed actions in the order they were named, an exclusive one only after the earlier ended」「tells the engine which allowed actions the barrier and the order let out now, by the same rule」 | `waitsOnEarlier` 只把 `received` 当填满，不认 `background`；或把被拒的动作也算作要等的 |
