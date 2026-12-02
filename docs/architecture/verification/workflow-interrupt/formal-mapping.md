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
| `Interrupt` | 取消 `W` 的那一轮。三个入口都是它 |
| `caused[n]`、`RecordCause` | 父的执行记录里那条因果：这次取消要停下它 |
| `Withdraw` | Agent 的收口对这个在途调用发的撤回；派发登记里撤回成立，被派发的那一轮收到取消请求 |
| `ToStop(p)`、`InFlight(p)` | 要撤的名单，由「还要负责的调用」从记录算出 |
| `ChildStops` | 被撤回的节点收场。它自己派出去的都有了结局才算停下 |
| `FeedReport`、`FeedWithdrawn` | 节点的结局喂给父：报告，或被撤回 |
| `CloseRoot` | `W` 以「已中断」收场，结局里列出做完了的节点 |
| `Lose`、`Takeover` | 承载会话的活体丢了；接手 |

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
| `CascadeKnowsAll` | 故障注入：级联撤到一半丢活体，接手之后剩下的节点仍被撤回，已经记了因果的不重复记 | 把要撤的名单放进活体的内存 |
| `NoLaunchAfterInterrupt` | 取消生效之后，环图引擎不再被叫醒，没有新的节点被派出 | 取消之后仍把到达的答复喂给引擎 |
| `DoneIsListed`、`OutcomeMatches` | 「已中断」的结局列出做完的与被停下的节点；发起方的那次调用得到同一个结局，只有一个 | 结局在节点全部有结局之前写下 |
