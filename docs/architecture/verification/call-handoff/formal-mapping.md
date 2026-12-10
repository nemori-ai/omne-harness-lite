# 跨进程的调用交接：性质、模型与设计的对应

本页说明 [CallHandoff.tla](CallHandoff.tla) 守住哪些性质，模型的变量和动作对应[多工作进程的协调](../../deployment/single-machine.md#多工作进程的协调)与[事务域与异步SQLite执行](../../data-and-state.md#事务域与异步sqlite执行)里的哪些规则，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质，不证明源码精化。

## 为什么是这一处

会话单元把一次调用交给另一个工作进程里的执行槽时，两边各写各的事务域，中间隔着会丢、会重复、会乱序的消息，两边都可能崩溃。意图在前、按身份不重复执行、结果只消费一次这几件事，在两个拥有者之间不能靠同一次提交，只能靠交接协议守住；交错的组合用例枚举不完。

人工介入的卡片是同一个形状：卡片是被受理的调用，回答是结局，关卡片是取消。

## 模型

会话事务域记意图、取消与消费；执行槽事务域记受理与结局。进程间的消息算对外效果：意图落盘之后才发受理请求；受理落盘之后才执行；结局落盘之后才交付。会话单元崩溃之后由下一个持有者接手，按原身份重发还开着的调用，这同时就是查结局；执行槽崩溃之后由下一个持有者把已受理没收场的调用记成未知。执行槽收到不认识的调用身份的取消，记一条墓碑。

负对照开关：`NoGate`（受理请求可以先于意图落盘发出）、`NoDedup`（执行槽对重复的受理请求再执行一次）、`ConsumeByArrival`（会话对每个到达的结果都记消费）、`ReexecuteOnRecovery`（执行槽重启后重跑已受理的调用）、`NoTombstone`（先于受理请求到达的取消被丢掉）。

## 性质表

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `IntentBeforeAccept` | 执行槽事务域里有的调用，会话事务域里一定有它的意图 | 一次谁也不认的调用 |
| `AcceptBeforeEffect` | 调用只在受理落盘之后执行 | 崩溃后查不到在执行的调用 |
| `ExecuteOnce` | 一个调用身份至多执行一次，哪怕受理请求重发、乱序、执行槽换了持有者 | 重复付费或重复的工具效果 |
| `StepOnce` | 一步至多执行一个调用身份 | 会话崩溃后换一个新身份把同一步再做一遍 |
| `ConsumedOnce` | 会话对一个结局至多记一次消费 | agent 看到两份同样的结果 |
| `ConsumeIsOutcome` | 会话记下的结局是执行槽事务域里确实有的结局（完成或未知） | 把没有的结局当成结果 |
| `NoLateExec` | 执行槽收到取消之后，这个调用不再开始执行 | 取消之后工具照样开始 |
| `IntendedResolves`（进展） | 每个有意图的调用最终被消费或被取消 | 调用永远挂着 |
| `CancelCloses`（进展） | 每个被取消的调用最终在执行槽事务域里收场 | 卡片或工具在 Run 结束之后仍然开着 |
| `OneIntentCommit` | 一批可同时进行的调用，意图是一次提交 | 批记到一半崩溃，恢复后只认得其中几个 |
| `FedByPosition` | 下一次请求按调用在批里的位置取结局，每个取一次，不按到达次序 | 同一批的结果换个到达次序，模型看到的顺序就不同 |
| `BatchResolves`（进展） | 一批的每个调用都有了记录之后，这一批最终被喂给下一步，或它的 Run 被取消 | 一批里有一个结局迟迟不到，整步永远不往下走 |

## 配置

上界：`safety` 是 1 步、每步至多 2 个身份、会话与执行槽各崩溃 2 次、丢消息 2 次；`safety-wide` 加到 2 步；进展配置 `live` 各崩溃与丢失 1 次，`live-wide` 各 2 次，进展的前提是崩溃与丢失有限多次；负对照各 1 次。扇出的配置（名字带 `fanout`、`fed`、`split`、`replan`）一步里一批 2 或 3 个身份，各崩溃与丢失至多 1 次，上界写在表里。

| 配置 | 预期 |
| --- | --- |
| `safety`、`safety-wide` | 全部安全性质成立 |
| `live`、`live-wide` | `IntendedResolves`、`CancelCloses` 成立 |
| `bad-no-gate` | 违反 `StepOnce` |
| `bad-no-dedup` | 违反 `ExecuteOnce` |
| `bad-consume-by-arrival` | 违反 `ConsumedOnce` |
| `bad-reexecute` | 违反 `ExecuteOnce` |
| `bad-no-tombstone` | 违反 `NoLateExec` |
| `reach-unknown`、`reach-consumed-unknown`、`reach-tombstone`、`reach-stop-after-run`、`reach-consume-after-crashes` | 必须违反：说明结局未知、会话消费未知的结局、墓碑、执行之后被取消、两边都崩溃过之后仍然消费都走得到 |
| `safety-fanout` | 一步里一批 3 个调用身份（部分完成、结局乱序到达、各崩溃与丢失 1 次）：全部安全性质成立，另加 `FedByPosition`、`OneIntentCommit` |
| `live-fanout-reduced` | 一批 2 个身份、各崩溃与丢失 1 次：`IntendedResolves`、`CancelCloses`、`BatchResolves` 成立 |
| `live-fanout` | 一批 3 个身份的同三条进展性质。状态空间大：2026-12-05 两次运行各在一小时左右停下，没有穷尽（第一次到 7,703,788 个不同状态、队列里还有 2,179,156 个，停下之前没有报出违反）。它不在 `run-tlc.sh` 缺省跑完的预期里，结论只到「未穷尽」；3 个身份的进展目前由 2 个身份的那份与 3 个身份的安全性质合起来支撑，不是证明 |
| `bad-feed-by-arrival` | 违反 `FedByPosition`：一批的结局按到达次序喂给下一步 |
| `bad-split-intents` | 违反 `OneIntentCommit`：一批的意图拆成几次提交 |
| `bad-replan-done` | 违反 `StepOnce`：会话恢复之后把已经做完的一批再计划一遍 |
| `reach-fed-after-partial-crash`、`reach-fed-out-of-arrival`、`reach-fed-with-cancelled` | 必须违反：说明一批在部分完成时崩溃过之后仍然喂给下一步、结局不按位置到达、一批里带着被取消的调用都走得到 |

运行：`./run-tlc.sh [日志目录]`。

## 负对照说明的事

- 取消要留墓碑：取消与受理请求走两条消息，取消可能先到。
- 调用身份在意图落盘时固定：身份若在落盘之前就发出，会话崩溃后换一个新身份重做，同一步做两次。
- 去重按调用身份，消费只对还开着的调用记，执行槽重启只记未知不重跑。

## 模型与设计

| 模型 | 设计里的规则 |
| --- | --- |
| `Plan`、`Intend` | 会话单元在一步的写集里记「发哪次调用、调用身份、交给哪个槽」，过闸 |
| `SendOffer` | 受理请求经调用协议发给执行槽；会话接手之后按原身份重发，兼作查询 |
| `Accept` | 执行槽按调用身份受理：已受理的不再开始，已有结局的直接答结局 |
| `Execute`、`Complete` | 执行与收场；收场落盘之后交付 |
| `Redeliver` | 结局保管到会话确认消费，期间可以重复交付。模型里执行槽不放弃结局，会话记下的消费崩溃后还在。实现里执行槽会放弃结局（记「已交接」并清理），所以放弃之前先让会话的消费记录落盘：交接证明成立之后过闸，过不了就不交接 |
| `Consume` | 会话只对还开着的调用记消费 |
| `EndRun`、`SendCancel`、`HandleCancel` | Run 收场或取消：会话事务域先记，再按身份通知；执行槽停下并记收场，不认识的身份记墓碑 |
| `SessCrash`、`SessRestart` | 会话单元所在进程退出，单元被别的进程认领（[工作单元的持有](../unit-ownership/formal-mapping.md)） |
| `SlotCrash`、`SlotRestart` | 执行槽所在进程退出，槽被下一个进程认领，已受理没收场的记未知 |

## 模型与实现

这一节分两栏。「参考实现」是照模型逐条写出的协议两侧，用来把模型接到可运行的代码上，由性质测试驱动；它不在运行的系统里。「运行时」是运行的系统里承担同一个动作的地方：两侧的事实各有拥有者（会话域里是 Agent 的执行记录，执行槽的域里是 Tool 的账），跨进程的调用交付不另建第二套表，只在这两者之间加一段传输。

协议两侧的实现在 `apps/harness-server/src/call-handoff.ts`：`SessionCalls` 是会话一侧，`SlotCalls` 是执行槽一侧，各收一个存储口与一个发消息的函数，消息只有 `offer`、`result`、`cancel` 三种，身份是「步、批内位置」。把调用放到哪个槽由 `src/call-placement.ts` 的 `placeCall` 决定，它是纯函数。

| 模型 | 参考实现 | 运行时 |
| --- | --- | --- |
| `Plan`、`Intend` | `SessionCalls.intend`：一步的一批在一次提交里记下身份、槽与请求；这一步已有记录时原样答回，不换身份、不换槽、不再提交 | Agent 的执行记录：一步的调用意图随这一步的提交落盘（`packages/agent/agent/src/engine/call-life.ts`）。意图里还没有「交给哪个槽」这一项：今天调用恒在会话当时的槽，这一项在打开放置之前补 |
| `SendOffer` | `SessionCalls.offer`：照记录的槽与请求发；重发即查结局 | Agent 调工具运行时的 `invoke`；认回时把保存的请求原样再发。跨进程时由会话的进程经单元口的 `tool.call` 送到执行槽的进程（`apps/harness-server/src/call-crossing.ts`），没拿到答复答「关联未知」，Agent 原样重发 |
| `Accept`、`Execute`、`Complete` | `SlotCalls.receive`（`offer`）：没有记录的先记受理，写答复之后才开始执行；收场记完成或未知再答结局；已有结局的把结局再答一次 | 工具运行时与本机宿主：调用号由租户与消费者算出，重发的受理答「已受理（认回）」而不再开始；受理、执行与收场记在执行槽的域里（`packages/tool/tool`、`packages/tool/tool-host-local`） |
| `Redeliver` | `SlotCalls.redeliver` | 本机宿主的交付驱动：没被存下的结果按退避重推（`tool-host-local/src/result-delivery.ts`、`delivery-pacing.ts`）。本进程的接收方存不下而会话在别的进程时，经 `tool.result` 交给此刻持有会话的进程（`apps/harness-server/src/result-crossing.ts`） |
| `Consume` | `SessionCalls.receive`：只对还开着的调用记消费 | Agent 的结果接收方按交付键存一次，重复的推送答同一份回执（`packages/agent/agent/src/tool-receiving.ts`） |
| `EndRun`、`SendCancel`、`HandleCancel` | `SessionCalls.cancel` 先在一次提交里记取消再通知；`SlotCalls.receive`（`cancel`）停掉在跑的执行并记取消，不认识的身份记墓碑 | Agent 调 `commands.control`；跨进程时同样经 `tool.call`。本机运行时对不认识的调用身份的控制留不留墓碑，这一页没有核过，打开放置之前核 |
| `SlotRestart` | `SlotCalls.recover`：受理了没收场的记未知，不重跑 | 本机宿主启动时的恢复（`tool-host-local` 的 `lost-execution` 一组用例） |
| 喂给下一步 | `SessionCalls.fed`：一批里还有开着的调用时不给；给的时候按批内位置排 | Agent 的一步等齐它的调用再往下走（Agent 自己的规格） |

运行时一栏的证据不由参考实现的性质测试给出，另取：

- 传输：`packages/storage/sqlite-provider/tests/unit-peers.spec.ts`、`unit-holder.spec.ts`（真实的套接字：问到、对方没有这个主题、连不上、答复之前断开）。
- 两端的逻辑：`apps/harness-server/tests/call-crossing.spec.ts`、`result-crossing.spec.ts`（逐格：核持有者、没拿到答复时各操作答什么、结果只在本进程存不下时才转）。
- 接进宿主：`packages/tool/tool-host-local/tests/runtime-composition/crossing.spec.ts`（真实的账、执行与交付）。
- 两个进程连起来，并在途中注入故障：`apps/harness-server/tests/rows/tool-runtime/crossing.spec.ts`（答复丢失后重发的是同一条消息且只执行一次；同一条消息到两次只执行一次；结果的回执丢失后重推只存一次；结果先于受理的答复到）。这里两端的账与接收方是替身，去重本身由各自成员的用例守。
- 模型调用走同一段两端的逻辑（`apps/harness-server/src/port-crossing.ts` 与 `result-crossing.ts` 是两个运行时共用的，`model-crossing.ts` 只给出主题与各操作在没拿到答复时答什么）：`apps/harness-server/tests/model-crossing.spec.ts`；接进模型宿主：`packages/model/model-host-local/tests/runtime-crossing.spec.ts`；两个进程连起来并注入同样四种故障：`apps/harness-server/tests/rows/model-host/crossing.spec.ts`。模型的结果是用调用自己的主体推的，会话从消费者的执行号查执行索引得到，这一段也在最后这份用例里。
- 真实的进程里装上了没有：`apps/harness-server/tests/local/daemon-workers.spec.ts` 起两个工作进程，在每个进程的单元口上问四个主题，各自答的是本主题对「缺了什么」的那一句，问不认识的主题答没有这个主题。它只证明四个主题挂在真实进程的单元口上，不证明一次调用走过去。
- 会话换槽之后认回：新持有者不在本槽重发旧槽受理过的调用。「调用在哪个槽」的逐格用例 `apps/harness-server/tests/call-location.spec.ts`；两个进程连起来、旧槽受理过的调用在新槽不再执行，工具与模型各一组，在上面两份行级用例里。模型的 `Intend` 记下的「交给哪个槽」在运行时里还没有：今天用「问持有过这个会话的每个槽」代替，答案相同，代价是换过槽的会话每次操作多问一次。
- 真实的进程：`apps/harness-server/tests/local/daemon-workers.spec.ts` 杀掉同时有两个单元在干活的工作进程，其中的会话由另一个进程以新纪元认领，存储服务记下两个持有过的名字。崩溃矩阵的第四列（`tests/matrix/crash-run.ts` 的 `process:move`）在模型请求在途时做同一件事，核模型请求与工具效果各不重复、会话落终态。
- 还没有的：把一次新的调用放到别的槽（放置）。

同一个身份上「读记录再写」的一段按身份串行，受理与取消同时到达时不会各自读到「没有记录」。

性质测试 `apps/harness-server/tests/call-handoff.spec.ts` 用随机日程驱动这两个类：消息丢失、重复、乱序，两侧各崩溃至多两次，会话可以恰在提交那一刻崩溃。测试用的存储写答复之后才算记下，读出的次序是最后改动的次序。每个事件之后核 `IntentBeforeAccept`、`AcceptBeforeEffect`、`ExecuteOnce`、`ConsumedOnce`、`ConsumeIsOutcome`、`NoLateExec`、`OneIntentCommit`、`FedByPosition`，另核「已取消的调用不在跑」；日程结束后公平地走几轮，核 `IntendedResolves`、`CancelCloses`。它还断言走到了模型的 `reach-*` 情形：结局未知、会话消费未知的结局、墓碑、执行之后被取消、两侧都崩溃过仍被消费、一批在部分完成时崩溃过仍喂给下一步、结局不按位置到达、重复送达。

模型的负对照在实现上各改坏一处，性质测试必须变红：

| 模型的配置 | 在实现上改坏的地方 | 变红的性质 |
| --- | --- | --- |
| `bad-no-dedup` | 已受理的调用再受理一次 | `ExecuteOnce` |
| `bad-reexecute` | 恢复时把受理了没收场的重跑 | `ExecuteOnce` |
| `bad-consume-by-arrival` | 结局到了就记消费，不看调用是否还开着 | `ConsumedOnce` |
| `bad-no-tombstone` | 不认识的身份收到取消时什么都不记 | `CancelCloses` |
| `bad-feed-by-arrival` | 喂给下一步时不按位置排 | `FedByPosition` |
| `bad-split-intents` | 一批的意图逐个提交 | `OneIntentCommit` |
| `bad-no-gate` | 受理还没写下就开始执行 | `ExecuteOnce` |
| `bad-replan-done` | 这一步已有记录时再计划一遍 | 「一步的调用只记一次」那条用例 |

## 无界情形的论证

以下是手写的归纳论证，不是机器证明。前提：调用身份唯一；执行槽事务域按身份去重；会话事务域里调用的状态只沿「无 → 意图 → 消费或取消」前进；执行槽事务域里只沿「无 → 受理 → 完成、未知或取消」与「无 → 取消（墓碑）」前进。

- `ExecuteOnce`：执行只从「待执行」开始；「待执行」只在执行槽事务域从「无」变成「受理」的那次受理里设上；执行槽事务域不回到「无」；执行槽重启清空内存，把「受理」记成「未知」。所以每个身份至多一次进入「待执行」。
- `StepOnce`：一个身份只在会话事务域里有意图之后才被发出；会话只在这一步没有任何已记录的身份时才分配新身份；意图记下就不消失。所以一步至多一个身份被发出。
- `ConsumedOnce`：消费只在调用还是「意图」时记，记了就变成「已消费」，不回退。
- `NoLateExec`：执行槽处理取消时，已受理的清掉「待执行」并记「取消」，不认识的记墓碑；之后执行槽事务域不回到「无」，受理不会再设「待执行」。
- 进展：崩溃与丢失只有有限多次、各动作弱公平时，最后一次崩溃与丢失之后，会话按身份重发、执行槽受理或答结局、结局重复交付直到被消费、取消重复发送直到被处理。崩溃无限多次时进展不成立，这是前提，不是性质。
