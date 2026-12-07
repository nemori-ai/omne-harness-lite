# 动态工作流的中断级联：性质、模型与设计的对应

本页说明 [WorkflowInterrupt.tla](WorkflowInterrupt.tla) 守住哪几条性质，模型的变量和动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

承载一次动态工作流的会话 `W` 派出节点 `A`、`B`；`A` 自己又是一个承载会话，派出 `G`。每个节点是另一个会话里的一次 execution。人或发起它的 agent 中断 `W`，落成同一件事：取消 `W` 的那一轮。承载会话的收口处置是「撤回」，所以：

1. 中断之后不再派新节点。
2. 还在途的节点都停下：承载会话只跑一次，没有以后的轮次来接迟到的结局。
3. 先记因果，再去停。
4. 被撤回的节点若又是承载会话，照同一条规则往下。
5. 撤回与报告按派发登记的提交次序裁定，先到的成立。
6. `W` 的结局是「已中断」，带上哪些节点做完了；全部在途节点都有了结局才落下。

三个领域各做一段：Session 把取消落成事实并交出收口处置，Agent 的收口逐个撤回在途的调用，Dispatch 的撤回请求取消被派发的那一轮。规则在 [Agent 的规格](../../../../packages/agent/SPEC.md#可替换的环)的「收口处置」，[Dispatch 的规格](../../../../packages/dispatch/SPEC.md#动态工作流)，[控制、取消与故障恢复](../../runtime/control-and-recovery.md#取消与归档)。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `CauseBeforeStop` | 一个节点被撤回时，父的记录里已经写下要停它 | 节点停了，记录里找不到为什么；撤到一半丢了活体，分不清哪些已经撤过 |
| `NoOrphanAfterEnd` | `W` 收场时，没有还在跑的后代 | 节点在没人要的情况下接着跑、接着花钱 |
| `NoLaunchAfterInterrupt` | 中断之后不再派新节点 | 叫停之后又多出新的节点 |
| `CascadeKnowsAll` | 承载会话在中断中而且有活体时，每个在途的孩子都在它要停的名单里 | 要停的名单存在内存里，丢了活体之后漏掉一部分 |
| `DoneIsListed` | 做完了的节点都在「已中断」的结局里 | 结局说不清哪些已经做了 |
| `OutcomeMatches`、`OneOutcomePerNode` | 交给发起方的结局与执行的终结对得上，只有一个；一个节点的报告与撤回不同时成立 | 发起方拿到两个结局，或拿到的与实际不符 |
| `InterruptEnds`、`Ends` | 中断终究收场；整体终究收场（进展性质，在各步公平发生的前提下） | 叫停之后永远停不下来 |

## 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `exec[n]` | 会话 `n` 的那一次 execution：没开始、在跑、中断中、正常结束、被中断而结束 |
| `disp[n]` | 派发登记里这次派发的状态：`started`、`reported`、`withdrawn` |
| `Interrupt` | 取消 `W` 的那一轮。三个入口都是它。取「撤回」时 Agent 先在环记录上写 `cancelled`（`agent/src/engine/control-steps.ts` 的 `ask`） |
| `caused[n]`、`RecordCause` | 父的执行记录里那条因果：环记录的 `stopping` 条目。折叠只在取消之后、对还要负责的调用收它，同一个只收一次（`agent-contract` 的 `loop-record.ts`，规则 `stopping-before-cancel`、`stopping-again`、`settled`） |
| `Withdraw` | Agent 的收口对这个在途调用发的撤回：带 `reach:'all'` 的 `withdraw-tool`（`agent/src/call-interrupts.ts` 的 `withdrawalInterrupt`）。会话的写入者只在记录上已有它的因果时收下（`session-adapters` 的 `causedTarget`）。派发登记里撤回成立，被派发的那一轮收到取消请求 |
| `ToStop(p)`、`InFlight(p)` | 要撤的名单：`agent-contract` 的 `loopObligations`，每一步从记录重算，驱动里没有另存的集合 |
| `ChildStops` | 被撤回的节点收场。它自己派出去的都有了结局才算停下 |
| `FeedReport`、`FeedWithdrawn` | 节点的结局喂给父：报告，或被撤回 |
| `CloseRoot` | `W` 以「已中断」收场，结局里列出做完了的节点。Agent 一侧是取消收尾（`agent/src/engine/end-steps.ts` 的 `cancelled`）：取「撤回」时站位是 `withdrawing`，每个调用有了结局才写 `finished`，折叠拒绝还有要负责的调用时收尾（规则 `obligations-open`） |
| `Lose`、`Takeover` | 承载会话的活体丢了；接手。接手的驱动从采用条目读收口处置，从记录算名单；对已转后台和被调用方拿着的工具调用先问 Tool，因为 Tool 只在被问到时接回丢了活体的调用 |

## 配置

| 配置 | 改坏了什么 | 预期 |
| --- | --- | --- |
| `positive.cfg`、`positive-no-loss.cfg` | 无；活体至多丢 2 次与 0 次 | 通过 |
| `bad-no-cascade.cfg` | 取消不撤派出去的节点，`W` 直接收场 | 违反 `NoOrphanAfterEnd` |
| `bad-stop-before-cause.cfg` | 不记因果就去停 | 违反 `CauseBeforeStop` |
| `bad-volatile-cascade.cfg` | 要停哪些节点只记在活体的内存里 | 违反 `CascadeKnowsAll` |
| `bad-launch-after-interrupt.cfg` | 中断之后还派新节点 | 违反 `NoLaunchAfterInterrupt` |
| `witness-*.cfg` | 无 | 各打破一条「永远不会」：以「已中断」收场、报告先于撤回成立、孙节点被停下、正常完成。它们证明上面的性质不是空成立 |

模型有四个会话、两层承载。它不含模型节点与工具节点的停止（它们是单个调用的控制，见 Agent 的 `loop-tree`），不含结果不知道的撤回，不含三层以上的嵌套。

运行：

```sh
TLA2TOOLS_JAR=<tla2tools.jar 的路径> docs/architecture/verification/workflow-interrupt/run-tlc.sh
```

## 证明到契约测试

| 性质 | 测试断言 | 去掉什么会变红 |
| --- | --- | --- |
| `NoOrphanAfterEnd`、`CauseBeforeStop` | 发行树的端到端：中断一个有孙节点的工作流，核执行记录里每个节点的因果先于对它的撤回，收场时没有在跑的后代 | 承载会话的收口处置换成「交保管」 |
| `NoOrphanAfterEnd`（`FeedWithdrawn` 的前提） | 登记这一层的例子测试（`dispatch/tests/dispatching.spec.ts`「confirms the stop of a workflow only once every dispatch its session waits on has stopped」）：`W` 的收场对应派发的停止证实，被撤回的节点停下对应它那次派发的停止证实；承载会话派出去的派发还有一个没停，`W` 的停止不证实 | 证实停止之前不读承载会话派出去的派发 |
| `CauseBeforeStop`、`CascadeKnowsAll`、`NoLaunchAfterInterrupt`、`NoOrphanAfterEnd` | 记录这一层的性质测试（`agent-contract/tests/withdraw-cascade.property.spec.ts`）：模型动作序列随机生成，任何前缀上「还要负责的调用」等于模型的在途集合；中断之后的发出、还有在途时的收尾、中断之前的因果，都在那一步写的第一条上被拒 | 各对着一个 `Bad*` 开关：去掉 `asked` 上的 `after-cancel`、去掉 `obligations-open`、名单漏掉已记因果的调用、去掉 `stopping-before-cancel` |
| `CauseBeforeStop` | 写入者这一层的性质测试（`session-adapters/tests/withdrawal-cause.property.spec.ts`）：一到三个在途调用，记因果与撤回任意交错，写入者收下撤回当且仅当因果已在记录上 | 写入者不查因果 |
| `CascadeKnowsAll`、`NoOrphanAfterEnd`、`NoLaunchAfterInterrupt` | 故障注入（`agent-host-local/tests/line-through/loop-withdraw.spec.ts` 的 AG-55 那张表）：丢活体的时刻（取消、因果、撤回确认之后）× 接手时 Tool 的情形（结果已在、被问到就接回收场、先答不了再收场、答没受理过）；每格只有一条因果，还该发的撤回才发，取消之后不发新调用，调用有了结局才以取消收尾 | 把要撤的名单放进活体的内存；接手重记因果；收尾不问 Tool 就等结果 |
| `NoLaunchAfterInterrupt` | 取消生效之后，环图引擎不再被叫醒，没有新的节点被派出 | 取消之后仍把到达的答复喂给引擎 |
| `DoneIsListed`、`OutcomeMatches` | 「已中断」的结局列出做完的与被停下的节点；发起方的那次调用得到同一个结局，只有一个 | 结局在节点全部有结局之前写下 |
