# 只读标记：性质、模型与设计的对应

本页说明这个目录里的四份模型守住什么，每个量与动作对应 [DRB 的规格](../../../../packages/drb/SPEC.md#文件范围与只读)、[会话的规格](../../../../packages/session/SPEC.md)与[工作线](../../../../packages/session/docs/specs/work-thread.md)里的哪一句，每份配置预期得到什么。运行：`./run-tlc.sh [日志目录] [配置名…]`，读数由它给出。

模型只说明有限范围内的设计性质，不证明源码精化。源码这一侧由[性质测试](../../../../apps/harness-server/tests/rows/drb-session/readonly.property.spec.ts)守：它对着真的步前动作、真的 DRB 服务，按同样三句判，判据只按时间记账，不看实现用的字段。

## 为什么要模型

标记写在 DRB 的存储里，会话带着哪几枚、人放开了哪几枚写在会话的日志里，日程和派发又在受理的那一刻抄走一份。agent 能随意挂、拿、换、删、派发、排日程，人的一次放开是两次提交，中间能断电，也能插进别的操作。漏一种次序，就漏一条写得进只读目录的路。

## 四份模型

| 模型 | 管什么 |
| --- | --- |
| [ReadOnly](ReadOnly.tla) | 两份 DRB（一份能套进另一份）、两个会话（一个由另一个派发，或由它排的日程开出）：标、挂、拿、换、删、改链接、派发、放开，任意交错 |
| [Copy](Copy.tla) | 隔离副本点名不许写它的源：副本拿掉之后还算数，源自己被点名挂上就让开 |
| [Hand](Hand.tla) | 接续交接重试时带的内容变了：先建成的那一个算数 |
| [Idle](Idle.tla) | 没人用的一份怎样收：睡下、不列，不释放 |

## ReadOnly 的变量

| 变量 | 是什么 | 在哪 |
| --- | --- | --- |
| `def`、`gen` | 每份 DRB 里几样目录各是能写、只读、拿掉了仍只读；第几次标的 | DRB 的定义 |
| `spare` | 标的那一刻里面的子目录就能写，或人后来许了 | 标记自己记着的例外 |
| `nest`、`kept` | 里层挂着没有；拿掉时留下的那一刻里面的几枚 | 「拿掉了、仍算数的」一列 |
| `gone`、`moved` | 删掉的；变成链接的 | DRB 的存储；磁盘 |
| `sel`、`win`、`K`、`at` | 选着什么；上一步之后换过哪几次、各放开了哪几枚；上一步的块带着哪几枚、那时选着什么 | 会话日志 |
| `plan` | 安排了还没建的会话要在哪里做 | 派发或日程 |
| `ask` | 人的一次放开走到哪 | 客户端与服务端之间 |
| `hist`、`shut`、`rels`、`xs`、`tw`、`just` | 对照物：只按时间记谁见过哪几枚、人放开过哪几枚 | 观察用，不是系统里的字段 |

`Now` 是「此刻开始一步会带着哪几枚」，`Written` 是由它算出的写的范围。实现里也只有这一处：步前动作、派发与查验、接续交接、日程和给人看的那一列都用它。

## 动作

| 动作 | 规则 | 规格里的哪一句 |
| --- | --- | --- |
| `AgentAttach`、`AgentDetach`、`AgentNest`、`AgentUnnest`、`AgentSelect` | agent 拿掉的只读挪到「仍算数」，挂回来仍只读 | [文件范围与只读](../../../../packages/drb/SPEC.md#文件范围与只读) |
| `Mark` | 标上是新的一枚，记下当时就能写的子目录 | 同上 |
| `Close` | 释放与删除不放开 | 同上 |
| `Relink` | 路径上出现链接就用不了，不跟过去 | [管理类型](../../../../packages/workspace/SPEC.md#管理类型) |
| `Arrange`、`Create` | 受理的那一刻带上来源此刻的标记，写明了别的地方也带 | [派发](../../../../packages/dispatch/SPEC.md)、[日程](../../../../packages/schedule/SPEC.md#执行意图与承接) |
| `PageFree`、`PageSub`、`PageUnnest` | 人在 DRB 上做的：一次提交，每个用着它的会话下一步读到 | [会话挂着的工作区](../../../../packages/drb/SPEC.md#会话挂着的工作区) |
| `Click`、`ToSession`、`ToDrb`、`Drop` | 人在会话里放开：点的时候记下看到的几枚；先写会话日志，再写 DRB；哪里都能断。整份换走放开的，重新选上那份 DRB 时清掉 | 同上 |
| `Step` | 一步开始时算一次，和范围一起提交；换选走过一次就一定重写块 | [会话的规格](../../../../packages/session/SPEC.md)的工作目录块 |

## 性质

| 性质 | 说的是什么 | 违背的后果 | 对应的不变式 |
| --- | --- | --- | --- |
| `NeverWritesReadonly` | 会话见过的标记，人没放开之前写不进 | 当参考用的仓库被 agent 改了 | DRB-31 |
| `OnlyWhatWasNamed` | 写得到的不超出有人点名挂着的 | 链接把写引到别处 | DRB-31 |
| `FreedIsFree` | 答了放开，下一步就写得了 | 人点了放开还写不了 | DRB-31 |
| `NeverTooStrict` | 多挡的只有换走之后、下一步之前标上的 | 写不了又说不清为什么 | DRB-31 |
| `NeverPastTheCopy`、`NamingIsEnough` | 挂着副本或拿掉之后没人点名源，写不进源；点名了就写得了 | 绕过副本直接改源 | DRB-31 |
| `FirstOneStands`、`GetsThere` | 后继建成一个，重试认得回 | 交接卡住，工作停在那里 | [工作线](../../../../packages/session/docs/specs/work-thread.md) |
| `NothingDangles`、`AwakeWhenUsed`、`ListedWhenUsed`、`HiddenWhenUnused` | 选着的那一份还在、有人用就醒着、选着就列得出，没人用就不列 | 会话指着一份没有了的；或列表越积越长 | DRB-33 |

## 配置

`*bad-*` 各去掉一条规则，应当红；`*witness*` 说一件事走得到，也以红表示；其余应当过。

| 配置 | 去掉了什么 | 预期 |
| --- | --- | --- |
| `holds` | 没有；全部动作，四次操作 | 过 |
| `holds-long` | 没有；一个会话，标、换、放开、断电，八次操作 | 过 |
| `holds-nest` | 没有；里层套进、拿掉、套回，七次操作 | 过 |
| `holds-random` | 没有；九次操作，全部动作，随机走三万条，不是穷尽 | 没有反例 |
| `bad-out` | agent 拿掉时标记留在定义里 | `NeverWritesReadonly` 不成立 |
| `bad-forgets` | 块带着上一步的标记 | 同上 |
| `bad-window` | 上一步之后选过又换走的也看 | 同上 |
| `bad-deepest` | 子目录只有标之前的与人许的才算 | 同上 |
| `bad-no-inherit`、`bad-inherit-block`、`bad-inherit-named` | 新会话带上来源的；带的是此刻算出的；写明了地方的也带 | 同上 |
| `bad-by-state` | 放开只由人写下 | 同上 |
| `bad-by-place` | 放开的是人看到的那几枚，不是送到时那里的全部 | 同上 |
| `bad-comes-back` | 会话重新选上一份 DRB 时，整份换走放开的里面那几枚重新算 | 同上 |
| `bad-same` | 再选一次已经选着的那份，只放开没挂着的 | 同上 |
| `bad-direct` | 直接选着一个工作区时也减 | 同上 |
| `bad-unmark` | agent 不能把只读改回能写 | 同上 |
| `bad-delete` | 删除时留着标记 | 同上 |
| `bad-follow` | 遇到链接答用不了 | `OnlyWhatWasNamed` 不成立 |
| `bad-drb-first` | 先写会话日志，再写 DRB | `FreedIsFree` 不成立 |
| `bad-unchanged` | DRB 里已经能写、会话还带着时照样放开 | 同上 |
| `bad-no-route` | 标记的身份里带成员路径 | 同上 |
| `bad-nest-live` | 里层拿掉时只留那一刻里面的几枚 | `NeverTooStrict` 不成立 |
| `bad-not-consumed` | 换选走过一次就重写块 | 同上 |
| `bad-unnumbered` | 重新标一次是新的一枚 | 同上 |
| `witness-detached`、`witness-halfway` | 走得到：没挂着但仍减着；会话写了、DRB 还没写 | 走得到 |
| `copy-holds` | 没有 | 过 |
| `copy-bad-gone`、`copy-bad-any-named` | 拿掉副本后那一条留着；盖住源的大目录不算点名 | `NeverPastTheCopy` 不成立 |
| `copy-bad-person-only` | agent 点名源也算 | `NamingIsEnough` 不成立 |
| `copy-witness` | 走得到：副本拿掉后仍写不了源 | 走得到 |
| `hand-holds` | 没有 | 过 |
| `hand-bad-conflict` | 答冲突时认回已建成的后继 | `GetsThere` 不成立 |
| `idle-holds` | 没有 | 过 |
| `idle-bad-release` | 睡下，换成系统释放 | `NothingDangles` 不成立 |
| `idle-bad-unasked` | 睡下的提交核经手从读到现在没动过 | `AwakeWhenUsed` 不成立 |
| `idle-bad-listed` | 没人用的不列 | `HiddenWhenUnused` 不成立 |
| `idle-witness` | 走得到：真的会不列 | 走得到 |

## 不能从这里得出的

- 真实的文件系统、读的范围、命令自己写到哪里，不在模型里。
- 只读的那一处只有一个名字。「同一个目录从两份 DRB、两个实例名下来的，一次点完」「几枚标记互相盖住」由性质测试与用例查。
- 新建一份 DRB 时放开的几枚跟着待办走，待办怎样了结归[挂着的工作区跨停机](../attached-workspaces/formal-mapping.md)。
- 人改了日程在哪里做、带着的标记清掉，由日程的用例查。
- DRB 的一次读是同一刻的；一步里标记与范围同一次提交；会话的提交落了盘才算数。这三条是前提。
