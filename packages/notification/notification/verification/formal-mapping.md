# 形式模型与规格的对应

模型 `models/handoff/NotificationHandoff.tla` 守 [Notification 规格](../../SPEC.md#不变式)里能用有限状态穷举的那几条。跑法：`TLA2TOOLS_JAR=<钉住的 tla2tools.jar> python3 check.py`。范围与没有覆盖的东西写在 `models.json` 的 `scope`。

三个正例：`one-recipient`（两个事件共用一个替换键，都强）、`no-replace-key`（没有替换键，两条通知可以同时没了结）、`two-recipients`（两个收件人互不干扰）。八个变异各改模型里的一处，只查它对应的那条不变式，必须变红。

| 模型里的不变式 | 规格里的不变式 | 变异：改掉什么它应当变红 |
| --- | --- | --- |
| `OneNotificationPerRecipient` | INV-NO03 | 去掉认回 |
| `AcceptedIsBoxed` | INV-NO02 | 入箱不在接下的那次提交里 |
| `OneLivePerKey` | INV-NO06 | 顶替时只标没了结的旧通知 |
| `OneInputPerUnit` | INV-NO14 | 重投时换一个提交标识 |
| `OneUnitPerStrong` | INV-NO14、INV-NO30 | 不记一条强通知进过哪个单元 |
| `BeatCarriesAllLive` | INV-NO18 | 节拍只带上一拍之后新来的 |
| `NoEmptyBeat` | INV-NO17 | 箱空也形成单元 |
| `StrongPaced` | INV-NO19 | 去掉最小间隔的判断 |
| `DeliveredIsReal` | 投递记成功时会话里确有那条输入 | 没有变异 |

模型里的名字与规格的对应：`accepted` 是已接下的发送；`count` 是一个收件人箱里这次发送留下的通知数；`resolved` 与 `superseded` 是通知的了结与被顶替标记；`units` 是投递单元；`log` 是会话日志里由本组送进的输入，`sub` 是提交标识；`lastStrong` 是一个去处上一个强单元形成的时刻；`beat` 是下一拍的序号。

模型没有覆盖：通知订阅与收件人的选择；资格；一个收件人有几个去处；退避重投与「投递受阻」；持续事项；「强通知最终被投」这类活性。这些只有文字与实现时的用例守。

## `AttentionHost`：注意力策略的宿主

[MCAttentionHost.tla](models/attention/MCAttentionHost.tla) 扩展 [AttentionHost.tla](models/attention/AttentionHost.tla)，守包组规格「注意力策略」一节的宿主规则。策略种类是对手：任意时刻提醒任意一部分待提醒的，或都压着，所以 Plugin 带来的种类怎样答都在覆盖之内。

| 性质 | 说的是什么 | 违背的后果 | 对应的不变式 |
| --- | --- | --- | --- |
| `DeadlineFeasible` | 有一条到了截止时，宿主一定能形成单元（叫醒上界许可） | 截止到了却叫不醒，事情过期 | INV-NO32 |
| `Bounded` | 时间走过之后，没有一条待提醒的过了截止 | 配错的策略让事情永远不提醒 | INV-NO32 |
| `CapRespected` | 任何窗口里的单元数不超过叫醒上界 | 花费失控 | INV-NO33 |
| `Promised` | 待提醒的截止不晚于当前策略从入箱或换策略起许下的 | 换成更急的策略，旧的还按慢的走 | INV-NO32 |

| 模型 | 规格里的规则 |
| --- | --- |
| `Arrive` | 入箱：截止等于入箱时刻加所在批的提醒上界 |
| `Handle` | 了结、划掉、被顶替：不再是待提醒的 |
| `StrategyUnit(S)` | 种类答提醒 S：叫醒上界许可时形成单元，并捎带在下一次许可之前就会到期的 |
| `ForcedUnit` | 到截止，宿主不问种类形成单元，同样捎带 |
| `Switch` | 换策略：从这一刻按新策略重算待提醒的截止 |
| `Tick` | 时间走；只在宿主能做而该做的时候等它 |

常量 `Piggyback`、`Force`、`Rebase` 是打开缺陷的开关，通过的配置里都取 `TRUE`；`mcShort` 是一个上界小于窗口的配置，用来证明校验必须有。

| 配置 | 范围 | 预期 | 违反的性质 |
| --- | --- | --- | --- |
| `attention-holds` | 3 条、2 个批，窗口 2、上界 1 次，时间 0..7，换一次策略 | 通过 | 无 |
| `attention-holds-cap2` | 窗口 3、上界 2 次，时间 0..8 | 通过 | 无 |
| `attention-no-take-along` | 不捎带 | 违反 | `DeadlineFeasible` |
| `attention-no-force` | 不在截止强制 | 违反 | `Bounded` |
| `attention-bound-under-window` | 一个批的上界小于窗口 | 违反 | `DeadlineFeasible` |
| `attention-no-rebase` | 换策略不重算 | 违反 | `Promised` |

没有建模的：渠道失败与重投、摘要内容、持续事项、稍后再提醒（它只是把一条的截止挪到它的时刻，等于一次入箱）。
