# 形式模型与规格、代码的对照

本页对照 `session/verification` 下五个有限模型：Agent 推进协调器的等待与重试（`advance-wait`）、控制传播与会话串行队列（`control-propagation`）、一个会话里受理、承接与推进的安全与活性（`advance-liveness`）、一轮在跑时的重装（`reload-handover`）。条款在包组规格 [`packages/session/SPEC.md`](../../SPEC.md)。模型检查只说明有限范围内的设计性质。`advance-wait` 与 `advance-liveness` 的 `expect.txt` 是配置预期的机器形式。

## advance-wait

`AdvanceWait.tla` 检查推进协调器的等待与重试。

| 模型                          | 实现及守护                                                     |
| ----------------------------- | -------------------------------------------------------------- |
| `Sample`、`Cancel`、`Elapsed` | 调度等待在采样前登记取消，处理答复前再核信号，完成后移除监听器 |
| `Retry`、`Exhaust`            | 推进的有限退避、原 attempt 重读、次数耗尽诊断                  |
| `Notice`                      | 执行的事件被解释过，占着的执行槽可能让出：答忙的等待当场再试   |
| `OriginalOperation`           | 发起与有界收束复用原身份；未知重放固定请求                     |

配置：`wait` 是正控，无反例；`bad-ignore-abort`、`bad-new-operation`、`bad-skip-wait`、`bad-ignore-notice` 各去掉一条规则，命中各自在 `expect.txt` 里登记的性质。

## control-propagation

`ControlPropagation.tla` 检查控制传播与会话串行队列：控制先保存意图，随后按持久关联传播；未知时按原提交身份查询，不为取得挂接而重发；一直送到控制离开传播或实例关闭，间隔先固定、再拉长到封顶，第一次到封顶时报告一次；同一控制操作重放认回，受理不等于实际停止；每个控制操作一个在途重放；进程内每会话一个串行队列。规格见 SE-10、SE-12。

| 状态变量                      | 含义                                                           |
| ----------------------------- | -------------------------------------------------------------- |
| `cstate`                      | 快照里这个控制的进度：传播中或已对账，已对账由环境的接收产生   |
| `run1`、`run2`                | 第一个 Run 的 active 与终态，第二个 Run 的未开始与已开始       |
| `replaced`                    | 第一个 Run 是否有第二个执行；为真时它的关联不唯一              |
| `lane`                        | 会话串行队列，先进先出，表头是持有者，元素是控制或推进         |
| `ctl`                         | 控制任务：空闲、排队、读取、发送、查询、等待重放间隔           |
| `phase`、`waits`、`sends`     | 重放记录：发送、查询或停止，等过间隔的次数，出站控制的次数；后两个数到「刚过封顶」为止 |
| `burst`、`said` | 上一次等待之后做过的轮数，报告过几次 |
| `outbound`、`target`          | 在途出站的种类与它携带的执行身份                               |
| `pendingUnknown`、`committed` | 一次发送以提交未知结束而没有查询结清；查询已返回已提交         |
| `adv`                         | 后继 Run 的推进任务：空闲、排队或退避                          |
| `seat`                        | Agent 的执行槽：第一个 Run 占着，或空着                        |
| `closed`、`closeDone`         | 关闭已开始、已返回                                             |

| 动作                                 | 抽象边界                                                                                                         |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `Launch`                             | 触发、发现与启动合并：控制为传播中、任务空闲、阶段不是停止时入队                                 |
| `BeginRead`、`Stop`                  | 串行队列把队列交给任务；串行段内读到实例已关闭、控制不再传播或原关联不唯一时退出并释放队列                       |
| `Send`                               | 串行段内判定后发出一轮出站：阶段为查询时发查询，否则发控制；正确设计在这里释放队列                   |
| `RespondControl`、`RespondQuery`     | Agent 应答：成功与忙进入等待，拒绝停止，提交未知在同一轮内直接查询；查询已提交则停止，未知则等待，已排除则再入队，接连第二次时先等。进入等待时等待次数加一，第一次到封顶就报告 |
| `EndWait`、`AbandonOutbound`         | 重放间隔到期或因关闭返回；关闭后任务不再等待未应答的出站，出站保持在途                                           |
| `TriggerAdvance`、`OpenRun`          | 第一个 Run 终态后推进入队，取得队列后开启第二个 Run                                                              |
| `OpenRun`、`EndBackoff`、`Leave` | 执行槽占着时发起答忙，推进让出队列去退避，到点再排队；第一个 Run 的驱动听到控制才让出执行槽 |
| `RequestClose`、`CloseDone`          | 关闭开始；所有任务结束后关闭返回                                                                                 |
| `Reconcile`、`Replace`、`FinishRun1` | 环境：控制对账；第一个 Run 出现替换的执行；第一个 Run 正常终结                                                   |

| 性质                                      | 检查                         | 负控与命中的反例                                                                  |
| ----------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------- |
| 只发原关联的执行，取消 Run 关联唯一时才发 | `TargetSafe`                 | `bad-association`：取消 Run 在两个执行之间任选，替换之后发往第二个执行            |
| 结果不明时先查询，不直接重发              | `QueryBeforeResend`          | `bad-skip-query`：提交未知后直接等待，下一轮在未知未结清时再次发送                |
| 查询返回已提交后不再发送                  | `NoSendAfterCommitted`       | `bad-ignore-stopped`：启动忽略停止阶段，已提交之后任务再次入队                    |
| 任意两轮之间都等过间隔，只有查明被排除之后能当场再发一次 | `Paced` | `bad-hot-again`：每次查明被排除都当场再发，Agent 一直这样答就停不下来 |
| 到封顶时一定报告过，而且只报告一次 | `SaidByTheCap`、`SaidOnce` | `bad-count-tries`：数的是轮数，当场再发的那一轮不等，把次数带过封顶，没有报告；`bad-say-each`：到封顶之后每次等待都报告 |
| 活性：试过多少次都有人接着送 | `KeepsSending` | `bad-gives-up`：试满次数就放下，控制还在传播而没有任务在送 |
| 离开传播中之后不再重放                    | `ReplayOnlyWhilePropagating` | `bad-propagating-filter`：去掉启动与步的过滤，对账之后仍开新一轮                  |
| 推进退避时不占串行队列，后继 Run 等着执行槽，让旧驱动让位的控制照样发得出 | `BackoffLeavesLane`、`ControlGetsOut` | `bad-backoff-in-lane`：退避时占着队列，控制永远排在后面 |
| 活性：控制出站不返回时后继 Run 仍被调度   | `SuccessorProgress`          | `bad-serial-outbound`：把控制出站留在串行段内，控制占住队列表头，推进永远排在后面 |
| 活性：控制出站不返回时实例关闭仍能完成    | `CloseProgress`              | `bad-serial-close`、`bad-close-waits`：出站留在串行段内且关闭不能放弃出站         |

配置：`valid-cancel-run`、`valid-stop-call` 是正控（取消 Run 与停止调用两种控制），`valid-held-seat` 是第一个 Run 的驱动还占着执行槽的正控，预期无反例。模型不写退避档位用完：用完只是让占着队列的那种错在全部档位之后自己散开；`bad-*` 命中上表对应性质。活性性质以弱公平性与环境前提（出站可以永不应答、时钟最终到点）为前提。

对实现的六条结构约束：串行段在出站发出之前结束，只含读快照、核对传播中、解析原关联与生成目标；每轮都在串行段内重新读取与判定，出站用这一轮生成的目标；提交未知之后的查询在同一轮发出，结清之前不发新控制；次数只数等待，在每次等待之前加一，只用来算这次等多久、要不要报告；关闭时对出站的等待能结束而出站仍未应答；被放弃出站的迟到应答被丢弃，不改变阶段与等待次数，不再入队。控制传播协调器对这六条逐条成立。

| 模型边界                         | 实现的位置                                                                                   |
| -------------------------------- | -------------------------------------------------------------------------------------------- |
| `Launch`                         | 控制协调器的触发与启动：运行中、阶段为停止的核对                             |
| `BeginRead`、`Stop`              | 步里的串行段只包住规划：读取、找传播中的控制、解析原执行                                     |
| `Send`                           | 规划里的请求生成；出站在串行段外发出                                               |
| `RespondControl`、`RespondQuery` | 交换：成功返回等待，提交未知进入查询，忙与不可用返回等待，其他失败置停止；查询的应答并入未知 |
| `AbandonOutbound`                | 出站 promise 与生命周期信号竞速，控制与查询都使用它                                          |
| `TriggerAdvance`、`OpenRun`      | 推进协调器的检查与在串行段内开 Run                                                           |
| `RequestClose`、`CloseDone`      | 生命周期的关闭：置关闭、中止、等待全部在途任务；放弃的出站不进入在途集合                     |
| `Reconcile`                      | 命令处理器对控制接收的提交；环境动作，不建模提交细节                                         |

## advance-liveness

`AdvanceLiveness.tla` 检查一个会话从受理输入到一轮收场的整条链：开轮定批、发起、重放、补交、恢复接手、Agent 的步与收尾，加上人的取消、进程重启、依赖中断与驱动停下。规格见 I-R1、I-R3、I-R10、SE-1 到 SE-3、SE-6 与「条件终结只读核对待交输入」；Agent 一侧见 [`packages/agent/SPEC.md`](../../../agent/SPEC.md) 的 AG-15。跑法：`TLA2TOOLS_JAR=<钉住的 jar> ./run-tlc.sh`，逐份配置对 `expect.txt`。

模型里的环境按发行装配写，下面五条是它依赖的事实：

| 环境假设 | 含义 |
| --- | --- |
| 交入回执没有证据来源 | 日志里的「已交入」是空的；Session 只靠进程内的 `known` 记住交过哪些输入，重启就丢 |
| 待处理资格在取走时解除 | Agent 的一步取走输入并送达的那次提交解除资格，不在交入时 |
| 收尾核对只挡完成 | 以完成收尾时还有待处理输入就被挡回，Agent 回去再走一步；以失败收尾不挡 |
| 驱动停下让出执行槽 | 执行在执行记录里仍未终结，留给恢复接手 |
| 周期扫描兜底 | 有待处理输入或活跃 Run 的会话会被再叫醒；依赖不可用时一次叫醒会被用掉 |

| 状态变量 | 含义 | 拥有者 |
| --- | --- | --- |
| `pending`、`answered`、`rejected`、`closed`、`run`、`awaiting`、`runAns`、`stepped`、`steps` | 会话日志与工作快照：待处理、已回答、被拒收、随失败了结的输入，当前 Run，失败后等人，这一轮答过的输入与步数 | Session |
| `batch` | 开始 Run 的那次提交记下的一批输入 | Session |
| `execOpen`、`agentAcc` | Agent 执行记录：执行已创建未终结；已受理的输入 | Agent |
| `known` | 进程内记下的已交给 Agent 的输入 | Session 进程 |
| `drive`、`slot` | 在推的驱动；实例的执行槽 | Agent 进程 |
| `streak` | 当前执行在同一步连续确定地停下的次数，进程重启清零 | Agent 宿主进程 |
| `poison`、`depUp` | 环境：这一轮的提交确定地失败，取输入的一步与收尾都过不去；存储与驱动口此刻可用 | 环境 |
| `wake` | 有一次叫醒在等推进协调器 | Session 进程 |
| `waiting0`、`split` | 观察量：开轮那一刻全部待处理的输入；第一步有没有落下其中仍待处理的 | 不进代码 |

| 动作 | 抽象边界 |
| --- | --- |
| `Send` | 受理一条输入并叫醒推进；人的新输入解除等人 |
| `OpenRun` | 开始 Run 的提交把当时全部待处理的输入记成这一轮的批，不扣任何输入的资格 |
| `InvokeOk` | Agent 对批里每条输入做准入，全部通过，创建执行并受理整批，驱动拿到执行槽 |
| `InvokeRejected` | 准入拒收批里的一条：不创建执行，这一轮有界收束为失败，被拒的那条失去资格；有人值守时其余保留、会话等人，无人值守时批里其余的随失败了结 |
| `ReplayOk` | 重启后批既没记成交过也没被取走：按原操作身份重放发起，Agent 认回原受理 |
| `SubmitOk`、`SubmitRejected` | 开轮之后才到的输入逐条补交；补交被拒的那条失去资格，这一轮继续 |
| `RecoverResume` | 恢复问挂接，宿主答失联，新的驱动接手；同一步停下的次数到了上限就不可做 |
| `CloseHalted` | 同一步停下的次数到了上限：宿主对接续答确定的拒绝，Session 把这一轮有界收束为失败，有人值守时会话等人，无人值守时这一轮带过的输入随失败了结；执行在执行记录里不终结 |
| `AgentStep`、`ToolStep` | 一步取走已受理且仍待处理的全部输入并回答；模型多要一次工具的一步不取输入 |
| `FinishComplete`、`FinishFailedAtLimit` | 以完成收尾要求没有待处理输入；到步数上限以失败收尾，不因待处理输入被挡回；失败之后照值守分两支，同上 |
| `Cancel`、`Restart`、`Halt`、`Poison` | 人取消这一轮；进程重启丢掉进程内状态；驱动在一个节点停下并让出执行槽；环境让收尾确定地失败 |
| `Scan`、`WakeLost`、`WakeDone`、`DepDown`、`DepRecover` | 周期扫描；依赖不可用时叫醒被用掉；没有可做的事时叫醒结束；依赖中断与恢复 |

| 性质 | 检查 | 负控与命中的反例 |
| --- | --- | --- |
| 一轮的第一步取走开轮时全部待处理且仍待处理的输入 | `BatchNotSplit` | `bad-first-only`：开轮只记一条，第一步只取走一条 |
| 已回答的输入不再待处理 | `AnsweredNotPending` | `bad-void-answered`：取消把这一轮已回答的输入退回待处理 |
| 发出的每条输入不是待处理、就是已回答或被拒收 | `NoSilentLoss` | `bad-reject-drops-batch`：发起被拒时整批都失去资格，没被拒的那条无声丢失 |
| 只有准入拒收的输入失去资格，它们不会被回答 | `RejectedAreBad` | 正控 `ought-reject` 里成立 |
| 驱动在推时一定占着执行槽 | `DriveHoldsSlot` | 各配置都查 |
| 活性：开着的一轮终究收场 | `ActiveRunSettles` | `bad-halt-pins-slot`：驱动停下后不让出执行槽，恢复看到在跑。`bad-failed-finish-blocked`：到步数上限时还有待处理输入，既走不了下一步也收不了尾。`bad-no-scan`：依赖坏着的时候叫醒被用掉，之后没有人再叫醒。`bad-no-halt-bound`：收尾确定地失败时接续没有上限，这一轮永不收场 |
| 活性：每条待处理的输入终究被回答、被拒收、随失败了结，或者有人值守的会话停下等人 | `EveryInputSettles` | `bad-unattended-awaits`：无人值守的会话失败后也置等人，输入永远停在待处理。`bad-unattended-keeps-batch`：失败后不等人、带过的输入却留在待处理，每一轮都在取输入之前确定地失败，同一批永远重开 |
| 无人值守的会话从不等人 | `NeverAwaits` | 三份无人值守的配置都查 |
| 随失败了结的输入只在这一格，只有无人值守的会话有 | `ClosedApart` | 各配置都查 |

配置：`ought` 与 `ought-reject`（有一条会被拒收的输入）是正控，预期无反例；`bad-*` 各打开一处缺陷，命中上表对应的性质。`ought-unattended`（收尾可以确定地失败）与 `ought-unattended-reject`（有一条会被拒收的输入）是无人值守的正控，预期无反例。`ought-deterministic` 也是正控：环境允许一轮的收尾提交确定地失败，驱动停下、恢复接手、再停下，到 `HaltLimit` 次之后这一轮被有界收束，`ActiveRunSettles` 成立。`bad-no-halt-bound` 去掉这个上限，循环不止，`ActiveRunSettles` 不成立。

前提：值守是常量 `Attended`，随会话固定；一轮带过的输入在模型里是开轮记下的批与执行受理过的输入里仍待处理的那些，取走与回答是同一步，所以没有「取走而括号开着」这一格；依赖中断的次数有界，之后一直可用；系统动作强公平，扫描与依赖恢复弱公平；人的发送与取消、重启、因会过去的原因停下、模型多要一次工具，都不加公平但次数有界。上界：2 条输入，步数上限 2，取消、重启、依赖中断、会过去的停下各 1 次，同一步停下的上限 2 次。

没有覆盖的：归档与撤销归档、卡片与后台调用、插队与推迟到轮结束的输入；多个会话之间的公平；Agent 运行时一步内部的节点（见 `packages/agent/agent/verification/run-lifecycle/`）；模型把取消与让出执行槽写成一步，没有覆盖两者之间那段短暂的忙。

| 模型边界 | 实现的位置 |
| --- | --- |
| `OpenRun` | 推进协调器开轮；开始 Run 的决定在提交时的快照上算出这一批并写进开始事实 |
| `InvokeOk`、`InvokeRejected` | 推进协调器的发起；Agent 运行时受理发起的那段节点；被拒时 Session 的有界收束 |
| `ReplayOk` | 推进协调器检查到「已授予而批没有交出记录」时的重放 |
| `SubmitOk`、`SubmitRejected` | 推进协调器的补交 |
| `RecoverResume` | 恢复协调器的检查；宿主按运行时自己的报告回答挂接 |
| `AgentStep` | Agent 一步开始时按输入水位线取走并送达 |
| `FinishComplete`、`FinishFailedAtLimit` | 条件终结与收尾核对；循环守卫 |
| `Halt` | Agent 提供者里驱动停下的那一处：报告一次并交回执行槽；宿主按执行记同一步停下的次数 |
| `CloseHalted` | 宿主对外交出的运行时的接续入口先问这个次数；恢复协调器读到接续被拒，走推进协调器的有界收束 |
| `Scan`、`WakeLost` | 周期扫描；推进协调器的有界重试用完 |

## control-after-end

[ControlAfterEnd.tla](control-after-end/ControlAfterEnd.tla) 是一次执行、它名下的一个前台调用与至多两条等着这个调用的控制。它只管一件事：执行结束之后，控制不为一条再也不会来的证据永远等下去，也不在证据还可能来的时候被放掉。传播任务的并发、串行队列与关闭归 `control-propagation`；这里的传播任务只有「还在送」与「停手」两态。执行终会结束是前提，由 [open-facts](../../../../docs/architecture/verification/open-facts/formal-mapping.md) 的 `EventuallySettled` 守。转了后台的调用、未关联的等待与多个调用没有建模，由 `control-release.spec.ts` 逐类守。

| 模型 | 实现 |
| --- | --- |
| `exec`、`End` | Agent 的执行记录；`End` 含引擎收尾与放弃 |
| `stopped`、`Deliver` | Agent 受理控制并在事件里记下停止（`control` 事件，延后由会话决定） |
| `read`、`ReadStop`、`ReadEnd` | 会话解释事件的进度：`session-contract/src/projection.ts`；`ReadEnd` 里放掉控制是 `releasedControls` |
| `Refused` | `session/src/control.ts` 的 `handedToSession`：Agent 确定拒绝后把事实 `control-refused` 交给会话，随后停手；会话的判断在 `session-contract/src/decide-receive.ts` 的 `releaseEnded`，凭 `executionStanding` |
| `ReadOut` | `session-contract/src/control-release.ts` 的 `executionStanding` 答 `read-out` |

| 性质 | 说什么 | 规格 |
| --- | --- | --- |
| `EveryControlSettles` | 提出的每条控制终会对账完成 | SE-10 |
| `ReconciledOnWhatWasRead` | 对账完成只凭会话读到的：停止本身，或者结束 | SE-10、SW-I12 |

| 配置 | 角色 | 预期 |
| --- | --- | --- |
| `ought.cfg` | 正控 | 完整通过 |
| `bad-no-edge.cfg` | 负控：读到结束的那次提交不放控制 | `EveryControlSettles`（结束之前提出、拒绝早于读到结束的那条控制永远停着） |
| `bad-refusal-only-stops.cfg` | 负控：Agent 确定拒绝后只停手（改之前的做法） | `EveryControlSettles`（读完之后才提出的控制永远停着） |
| `bad-trust-refusal.cfg` | 负控：把 Agent 的拒绝当依据，不核事件读没读完 | `ReconciledOnWhatWasRead` |

运行：`TLA2TOOLS_JAR=<钉住的 jar> ./run-tlc.sh [日志目录]`，逐份对照 `expect.txt`。

## reload-handover

`ReloadHandover.tla` 检查一轮在跑时人要求的重装，与取消、这一轮结束、故障后的接手、另一次重装的交错。规则在包组规格「重装由人显式要求」。运行：`check.py --jar <tla2tools.jar> --out <工作树外的目录>`，它逐个配置跑 TLC 并按下表判读。

| 性质                | 说的是什么                                                                         |
| ------------------- | ---------------------------------------------------------------------------------- |
| `AllOrNothing`      | 这一轮的采用是新版，当且仅当它有一个原因是重装的接手                               |
| `AtMostOneAdvancer` | 同一时刻至多一个运行时推进这一轮，它推进的是会话此刻站着的接手；交出之后没有人推进 |
| `CancelFirst`       | 取消已提交之后没有重装被提交                                                       |

配置：`handover`（两次重装、接手上限 4、故障至多一次）与 `handover-wide`（三次重装、上限 5、故障至多两次）是正控，无反例。`bad-no-handover` 不要交接就提交，`bad-no-recheck` 提交前不再核执行仍是已交出，两者命中 `AtMostOneAdvancer`；`bad-no-cancel-check` 不核取消，命中 `CancelFirst`；`bad-split-commit` 把采用与接手分两次提交，命中 `AllOrNothing`。

| 模型动作                  | 实现                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------- |
| `Ask`                     | 重装读快照（读等人的同一资格），取消已成立就拒绝，向采用来源要候选；不写任何条目             |
| `HandOver`                | 会话向 Agent 要交接证明；已交出的执行答那一份；Agent 在安全点交出，收尾或不是推进者时拒绝    |
| `Commit`、`Refusable`     | 串行段里先核执行仍是已交出，再按交接之前读到的修订提交重装：采用、撤旧、开新在一次提交里     |
| `Join`                    | 新的一次接手照故障后接手的路恢复执行；Agent 日志不认已被取代的授予                           |
| `Release`、`Claim`        | 重装结束才放开对恢复的挡；被拒或没接上时再叫一次恢复，恢复照会话站着的采用接管               |
| `Fault`、`Cancel`、`End`  | 环境：挂接丢失、取消提交、这一轮收尾                                                         |

模型里的交错与用例：

| 交错                                         | 用例                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 要候选、交出、提交、接上                     | `session-contract` 的 `idle-reload.spec.ts`（一次判定写采用、撤旧、开新）；`session` 的 `reload.spec.ts`（同一轮、多一次接手、新版） |
| 取消先提交，再重装                           | `idle-reload.spec.ts`（取消了这一轮就拒绝）；`reload.spec.ts`（取消在先，这一轮不交接）                |
| 交出之后提交被拒，恢复照原来的采用接回       | `reload.spec.ts`（提交被拒之后恢复接管，采用不变）                                                     |
| 要交接时这一轮收尾                           | `reload.spec.ts`（改走空闲的一支）；`agent` 的 `provider-reload-handover.spec.ts`（收尾时拒绝）        |
| 挂接丢失或不是推进者，Agent 交不出           | `reload.spec.ts`（Agent 不交出就什么都不写）；`provider-reload-handover.spec.ts`（不是推进者时拒绝）   |
| 读到之后接手挪了（恢复先接管）               | `idle-reload.spec.ts`（读到的接手挪了就拒绝）                                                          |
| 两次重装拿到同一份交接，第一次已接上         | `reload.spec.ts`（第二次被拒，什么都不写）                                                             |

