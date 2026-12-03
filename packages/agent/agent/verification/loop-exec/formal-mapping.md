# 新机制的一次 execution：决定者只读记录、不绕过、效果不做两遍

AG-34、AG-35、AG-36：新机制的决定者每次叫醒从头算，只读执行记录；环的点、没有成员的经过与收尾的否决都作为答复进记录；每个效果调用都先过「调用之前」与准入；拓展件成员的效果只经记过账的调用。规则在 [Agent 的规格](../../../SPEC.md#可替换的环)。

## 状态与对应

下文的路径：`engine/` 指 `packages/agent/agent/src/engine/`；`loop-record.ts` 指 `packages/agent/agent-contract/src/loop-record.ts`（执行记录的折叠规则）；测试路径相对 `packages/`。

| 模型 | 实现 |
| --- | --- |
| `Want(Known)` | 决定者：环图引擎，`engine/graph-decider.ts` 的 `GraphDecider.wake` 在 `LoopDrive.step` 的末尾折进记录新喂的答复、给出下一个调用，`LoopDrive.perform` 执行它要的第一个新调用。模型里固定为 `model`、`extend(P)`、按结论选 `tool(main)` 或 `tool(alt)`、`finish`，被否决时再 `model`、`finish` |
| `rec` | 新机制的执行记录：只增的序列；`loop-record.ts` 的 `foldLoopRecord` 折叠 |
| `mem` | 活体内存：`LoopDrive` 与它的步骤对象，只放本进程的提示；只有坏的实现会把决定依据留在这里 |
| `asked` | 条目 `asked`：`LoopDrive.perform` 经 `LoopDrive.ask` 在准入之前写下调用 k 的目标与请求 |
| `before` | 条目 `agent-pass`、`agent-member`、`agent-passed`：`LoopDrive.pass` 在调用 k 名下走「调用之前」，不另占编号；没有成员时 `agent-pass` 与 `agent-passed`（`go`）同一次提交 |
| `issued`、`blocked`、`reply` | 条目 `issued`（与效果同一次提交，工具经 `CallLife.intend`）、`blocked`（`LoopDrive.admit` 的 `blocked`，写明拦下的一方）、`fed` |
| `chain`、`verdict` | 环的点：`PointSteps.open` 写 `pass-opened`（`chain` 是这一刻读到的链），`PointSteps.next` 经 `PassRun.next` 逐个写 `member`，最后一个与经过的结论 `fed` 同一次提交 |
| `cap` | 成员经注入能力做的事由拓展件运行时按绑定记账。引擎这一半：丢活体之后以重放模式再调成员（`passes.ts` 的 `concludeMember` 的 `mode`；`PassRun` 记本进程请求过哪个成员） |
| `terminal` | 条目 `finished`：只有 `EndSteps.close` 写；收尾被否决时 `EndSteps.vetoed` 把否决作为答复写进 `fed` |
| `tenant` | 租户此刻启用的拓展件：Agent 的点经 `passes.ts` 的 `chainMembers` 读，环的点经 `enabledExtensions.readPoint` 读，只在开经过时读一次 |
| `Flush` | 引擎把没有成员的经过的「原样通过」与开经过写在同一次提交（Agent 的点：`agent-pass` 与 `agent-passed`；环的点：`pass-opened` 与 `fed`），不晚于任何依赖它的调用 |

## 性质

- `Justified`：记录里每个由决定者发起的调用，都能由它之前的记录算出来；每个经过至多一个结论。
- `NoDup`：每个效果至多一次，含成员的效果。
- `NoBypass`：每个「已发出」的效果调用，之前在同一个调用下有「调用之前」的结论且是通过，并且问过准入。
- `AskedFirst`：每个发出或拦下的效果调用，之前都记下了同一个请求；治理核对的就是这一条。

## 负控与见证

| 配置 | 改坏了什么 | 违反 |
| --- | --- | --- |
| `bad-empty-unrecorded.cfg` | 没有成员的经过不写进记录 | `Justified` |
| `bad-finish-unrecorded.cfg` | 收尾的否决只在内存 | `Justified` |
| `bad-bypass.cfg` | 环的点答 go 就当放行 | `NoBypass` |
| `bad-direct-effect.cfg` | 成员直接动外界，不经注入能力 | `NoDup` |
| `bad-unasked.cfg` | 不记下请求就问准入并发出 | `AskedFirst` |
| `bad-skip-before.cfg` | 不过「调用之前」就问准入并发出 | `NoBypass` |

`witness-*.cfg` 各打破一条「永远不会」：「调用之前」否决、环的点否决、收尾被否决、被拦下、结束、成员在活体丢了之后重放时认回原来的效果。

模型只有一次 execution，不含调用树与取消收尾，它们在 `loop-tree`。

从仓库根运行，输出目录须不存在：

```sh
node scripts/with-test-slot.mjs --want 1 --min 1 python3 packages/model/tokenizer-tiktoken/verification/run_tlc.py packages/agent/agent/verification/loop-exec tmp/formal-agent-loop-exec --jar "$TLA2TOOLS_JAR"
```

## 证明到契约测试

「去掉什么会变红」指到代码位置，是读码推出的，没有逐条跑过变异。

| 性质 | 测试断言 | 用例 | 去掉什么会变红 |
| --- | --- | --- | --- |
| `Justified` | 环的点上没有成员：记录里有「原样通过」；中途启用一件会否决的拓展件，重放不改已记的答复与已发的调用 | `agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「records a pass with no members as passed; a vetoing member enabled midway leaves the recorded answer and the issued call as they are」 | `PointSteps.open` 对空链不写 `fed`（「原样通过」不落盘） |
| `Justified` | 收尾被否决，环接着走、再收尾；重算出的调用与记录不同时在第 k 个停下 | `agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「a finish vetoed before_terminal is answered to the loop, which goes on and finishes again」；`agent/agent-host-local/tests/line-through/loop-handover.spec.ts`「stops at the call where the new drive asks otherwise than the record holds」；`agent/agent/tests/graph-decider.spec.ts`「answers the same for the same record every time it starts afresh, and waits while its call is out」「says where the record holds another call than the graph asks, also for a call it asked before the record held it」 | `EndSteps.vetoed` 不把否决写进 `fed`（否决不落盘） |
| `NoDup` | 成员在途时丢活体：接管之后以重放调用，不再全新调用 | `agent/agent-host-local/tests/line-through/position-pass.spec.ts`「FreshOnce: the call in flight when the drive was lost is made again in replay, never fresh」 | `PassRun.next` 不看本进程请求过没有，一律全新调用。成员经注入能力做的事在重放时由拓展件运行时认回、不做第二次，这一半由 `agent/agent-host-local/tests/line-through/position-pass.spec.ts`「NoDup: a member that acted outside through its capability before the drive was lost is replayed, and the act is not done again」守（跑过：`pass-run.ts` 每次都按全新调用，外面那件事做了两次，红） |
| `NoBypass` | 程序的工具调用被准入拒绝时答「被拦下」，工具没被调用。环的点答 go 之后再发的工具调用照样问准入：`agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「NoBypass: a tool call made after the point answered go still asks admission; denied, it is answered blocked and Tool is not asked」（跑过：`LoopDrive.admit` 见环的点答过 go 就跳过准入，红） | `agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「a call admission denies is answered blocked by admission, and Tool is not asked」 | `LoopDrive.admit` 不经 `admitAsking` 就 `CallLife.intend`（让 go 跳过准入） |
| `NoBypass` | 工具调用的「调用之前」：租户拓展件否决时答「被拦下」，准入没被问，工具没被调用；成员改写参数后，准入看到的是改写后的参数；成员按链序运行；记录只在「调用之前」放行、成员都有结论之后收发出 | `agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「runs before_action ahead of admission: a tenant extension that vetoes blocks the call, admission is not asked and the tool does not run」「admission judges the arguments a before_action member rewrote」「runs the members of a pass in chain order: the tenant member rewrites, the system member after it hears that and admission judges the rewrite」；`agent/agent-contract/tests/loop-record.spec.ts`「let a call out only after its before-call pass went on with every member concluded」 | `LoopDrive.admit` 不调 `LoopDrive.pass`（`before_action`）就问准入；折叠不判调用 k 名下「调用之前」的结论 |
| `AskedFirst` | 程序的工具调用问准入时，记录里已有调用 k 的「已请求」；准入答不了时照记录再问；记录只收与调用 k 记下的请求相同的发出或拦下 | `agent/agent-host-local/tests/line-through/loop-engine.spec.ts`「asks admission only for the request its record holds, and asks again by the record when admission could not answer」；`agent/agent-contract/tests/loop-record.spec.ts`「issues or blocks a call to the outside only as admission answers the request recorded under its number」 | `LoopDrive.perform` 的 `tool` 分支不经 `LoopDrive.ask` 写 `asked` 就问准入（先问准入后记请求） |
