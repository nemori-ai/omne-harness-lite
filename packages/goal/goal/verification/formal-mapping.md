# 形式模型与规格的对应

模型 `models/Goal.tla` 守 [Goal 规格](../../SPEC.md#不变式)里能用有限状态穷举的那几条。跑法：`TLA2TOOLS_JAR=<钉住的 tla2tools.jar> python3 check.py`。范围与没有覆盖的东西写在 `models.json` 的 `scope` 里。

变量 `seg` 是工作现在所在的会话是线上的第几个，动作 `HandOff` 是这一轮以接续交接收尾，目标的状态一样都不改。正例 `handed-on-attended`、`handed-on-unattended`、`handed-on-examined` 许一次交接，别的正例只有一个会话。`stray` 是旧会话里再开的一轮，`StrayEnd` 是它收场：没有目标可判。会话关上之后开不了这样的一轮，模型多留它，查的是真有也不记到目标上。最后一次写文件的位置是一对：`wseg` 是哪个会话写的，`epoch` 是那个会话里的第几次，每个会话从 1 数起，因为有的供应商按对话给调用编号。

两个正例：`attended`（目标的主人是会话里的人）、`unattended`（主人是建立者，由它设、取消、中止；无人值守的会话里的目标，与建立者在有人值守的会话里设下的作业目标，都是这一例）。常量 `Attended` 说的是目标为谁而立，不是会话里有没有人。负控各经常量 `Faults` 打开模型里的一处毛病，只查它对应的那条不变式，必须变红。

常量 `AgentSets` 说的是装配许不许会话里的 agent 设自己的目标。上面两个正例与下面两个带查验的正例里它为假：`NeverByAgent` 查的是没有一次状态变化来自 agent 的工具调用。正例 `unattended-agent-sets`、`examined-unattended-agent-sets` 是无人值守的那两例把它取真：动作 `AgentSet` 让 agent 在没有目标、或上一个目标已收场时设下一个目标，`NeverByAgent` 查的是来自 agent 工具调用的状态变化只有这一步。`agentStrayed` 记有没有出现过这一步之外的；它在 `Next` 上按每一步前后的状态算，不看这一步是哪个动作走的。有人值守时 `AgentSet` 走不了，所以没有「有人值守、`AgentSets` 为真」的正例。模型不要求 agent 设的时候那一轮活着，它许的时刻比工具多。

另两个正例 `examined-attended`、`examined-unattended`：正文里有一条要等的判据。`epoch` 是干活的 agent 写文件的次数，对应规格里「最后一次写文件的位置」；`batch` 是交给查验一方的那一批，带着它交出去时的目标、修订号与 `epoch`；`exam` 是交回的读数，带着查验的一方当时看的是哪一批；`exams` 是用掉的查验次数。查验一方的读数取它交回那一刻的真相，或「判不了」：模型管的是批的更替、写文件、修订与交回之间的先后，不管查验的一方查得准不准。这两个正例只开一个目标、一次修订。

一次修订碰没碰到那条要等的判据，两种都走：碰到了，读数与在外面的那一批当场没了，判据要的东西也可能变得成立或不成立；没碰到，两样都留着，照旧算数。`old` 标着一份读数或一批说的是改之前的判据，实现里没有这个标记，因为碰到的那一刻就清掉了；只有负控才留下它。

预算用完时，有人值守就停下，`pauseBy` 是 `budget`：恢复走不通，只有写明加预算的修订让它接着做，用掉的轮数与查验次数从那一次修订起重新数；也可以照那条退出收场或取消。实现里轮数不清零，加的是上限；模型里上限是常量，所以换成清零，两者剩下的数相同。

| 模型里的不变式 | 规格里的不变式 | 负控：打开什么毛病它应当变红 |
| --- | --- | --- |
| `SettledOnce`、`OutcomeMatches` | GL-2 | `settle-twice`：已收场的目标还能再取消 |
| `AchievedIsFresh` | GL-3 | `stale-revision`：落结局时不核修订号 |
| `NoSilentPass` | GL-5 | `stale-pass`：观察过期时放行这一轮 |
| `CountedOnce` | GL-6 | `replayed-round`：记一轮时不核轮数；`duplicate-reminder`：会话对同一个身份的提醒不去重 |
| `RoundsBounded` | GL-7 | `no-budget`：不算预算 |
| `BudgetAsks` | GL-30 | `budget-settles`：有人在也照预算那条退出自己收场 |
| `NoPauseUnattended` | GL-8 | `pause-unattended`：没有人的会话里判定也暂停 |
| `NeverByAgent` | GL-9 | `agent-pause`：给 agent 一个暂停命令，`AgentSets` 为假；`agent-pause-agent-sets`：同一处毛病，无人值守、`AgentSets` 为真 |
| `CardIsCurrent` | GL-10 | `stale-card`：确认卡片不核起草时的修订号 |
| `ExamBeforeAchieve` | GL-13 | `skip-exam`：不等查验就落达成；`stale-exam`：写过文件之后旧的读数还算数；`keep-touched`：修订碰到了判据，它的读数还留着；`stale-submit`：不是在等的那一批也算数；`no-epoch-check`：落结局时不核最后一次写文件的位置 |
| `BatchOnce` | GL-14 | `resend`：那一批已经交出去了还再交一次 |
| `ExamsBounded` | GL-15 | `no-exam-budget`：不算查验的次数 |
| `OnlyExaminerReads` | GL-16 | `worker-submit`：给干活的 agent 一条交读数的命令 |
| `ExamBeforeAchieve` | GL-13、GL-22 | `bare-position`：比位置时不看是哪个会话写的 |
| `OneLivePerLine` | GL-1 | `by-session`：目标按会话记，后继看不见它，再设一个 |
| `OnlyHeadCounts` | GL-21 | `stray-counts`：已经交接的会话里的一轮也计轮 |

模型里的名字与规格的对应：`state` 是目标的状态；`gen` 是这条工作线的第几个目标，`rev` 是修订号，`round` 是已用的轮数；`obs` 是一次在途的观察，带着它开始时的目标、修订号与轮数；`lastObs` 与动作 `Replay` 是扩展调用在崩溃之后的重放；`reserved` 是本组记下的轮，`accepted` 是会话受理过的提醒；`card` 是一张确认卡片；`runAlive`、`runDied` 是那一轮；`cause` 是最近一次状态变化是谁引起的。`AgentSets` 是权限口答不答应 agent 的「设」，由装配定；`AgentSet` 是 `propose` 在没有人值守时走的那次直接写入，起草者记 agent。

要等的判据在实现里的名字（都在 `goal-contract`）：`epoch` 是观察与一批的身份里的 `written`，取工作线上最后一次写文件的那次调用的名字 `s<k>:<编号>`，`k` 对应 `wseg`；`batch` 是记录里的 `examination.batch`，身份 `BatchKey` 是修订号与 `written`，目标由记录自己定；`exam` 是 `examination.read` 里每条判据最后一次读数与它的身份，`awaitedReading` 把它读成规格那张读数表；`exams` 是 `examination.used`。`Verdicts` 的 `wait` 与 `examine` 是 `rule` 的第 2 行，`hand` 为空是等、不为空是交出这一批；`ObsCurrent` 是转移表里观察那一格的四项比较；`ExaminerSubmit` 是 `evidence`。前七个负控在实现上各改一处都要变红：`skip-exam`、`resend`、`no-exam-budget` 改在 `verdict.ts`，`stale-exam` 改在 `awaited.ts`，`stale-submit` 改在 `observe.ts`，`no-epoch-check` 改在 `transition.ts`，`worker-submit` 改在工具的命令表。

模型没有覆盖：一批里有几条判据；查验会话与它的花费；复跑的程序；正文的内容与校验；指标、读数与差距表；退出的种类与算成功还是失败（GL-4）；进展清单；决策调用与它的失败；停滞的计数；一轮中断之后隔多久再来、几次之后停下（归源码级模型 [goal-goes-on](../../goal-contract/verification/goal-goes-on.tla.ts)，守 GL-27）；卡片的创建；提醒怎样由工作线受理、换会话时怎样不丢（归会话的模型 [WorkThread](../../../../docs/architecture/verification/work-thread/formal-mapping.md)）。判定的结论取自观察开始那一刻的真相，所以模型不说明判定判得准不准，那归评测台。没有查活性，也没有到实现的精化证明。
