# DRB：性质、模型与设计的对应

本页说明 [DrbRelease.tla](models/DrbRelease.tla)、[DrbGraph.tla](models/DrbGraph.tla) 与 [DrbMemberSubscriptions.tla](models/DrbMemberSubscriptions.tla) 守住哪些性质，模型的变量和动作对应[包组规格](../../SPEC.md)里的哪些规则，每份配置预期得到什么。运行与判读由 [check.py](check.py) 按 [models.json](models.json) 做：`TLA2TOOLS_JAR=<jar> python3 check.py`，退出 0 才算每一份都照预期。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 为什么是这三处

一份 DRB 的生命周期乘管理操作，由全化表与契约测试守得住。下面三处守不住：释放与订阅、送达、调用、确认的交错；几份 DRB 同时互相加成员、会话换选择与订阅的交错；成员的订阅写在通知里、意图与生命周期写在 DRB 里，两边各有事务，对账的读与写之间可以插进睡、醒与释放。用例只能挑几条交错。

释放跨 DRB 与通知两个存储的那一步，在这里当作一次提交；拆开之后性质是否还成立，由架构区的模型[释放的接缝](../../../../docs/architecture/verification/drb-release/formal-mapping.md)守。

## `DrbRelease`：一份 DRB 的使用、订阅、送达、调用与释放

| 性质 | 说的是什么 | 违背的后果 | 对应的不变式 |
| --- | --- | --- | --- |
| `NoOrdinaryAfterRelease` | 释放之后不再送普通变化 | 释放后还收到它的变化 | DRB-3 |
| `NoCallAfterRelease` | 释放之后不能经它开始调用 | 释放后还在经它动 | DRB-3 |
| `ConfirmedImpactHolds` | 提交时的影响等于确认时看到的 | 人确认的不是实际发生的 | DRB-11 |
| `NoDeliveryToArchived` | 归档的会话不再收到它的东西 | 归档之后还被叫醒 | DRB-2 |
| `NoSubscriptionsAfterRelease` | 不在用时没有订阅 | 释放后又订上 | DRB-3、DRB-12 |
| `SubscriptionNeedsUse` | 订阅的会话都在用它 | 不用也收到 | DRB-2 |
| `NoticeOnce` | 每个会话至多一条释放通知 | 重复通知 | DRB-3 |
| `NoticeToSubscribersAtCommit` | 收到释放通知的恰好是提交那一刻的订阅者 | 发给了只用不订的，或漏了订了的 | DRB-3 |

| 模型 | 规格里的规则 |
| --- | --- |
| `Use`、`StopUse` | 会话选用与不再用；不再用结束这个会话的订阅（「使用、订阅与接手」） |
| `Subscribe`、`Unsubscribe` | 订阅要 DRB 在用、会话在用它、会话没归档 |
| `Archive` | 会话归档：不再算在用，订阅结束 |
| `Change`、`Deliver` | DRB 只在在用时交出变化；通知送给订阅者 |
| `CallStartGuarded`、`CallEnd` | 经它的操作：先核在用再记经手，与释放按同一行串行（「经它的操作」第 1 步） |
| `Ask`、`Answer`、`Decline`、`AskReleased` | 影响与依据；人确认或拒绝；已释放时幂等 |
| `Commit("released")`、`Commit("deleted")` | 一次提交：依据等于现在的才生效；记下订阅者，各排一条释放通知，清掉没送出的普通变化，结束订阅 |
| `DeleteReleased` | 删除已释放的一份 |

常量 `BasisCheck`、`NoticeTo`、`ClearOnRelease`、`ArchiveCancels`、`SubOpenGuard`、`SubUseGuard`、`CallGuard` 是打开缺陷的开关；通过的配置里它们都取设计的值。

## `DrbGraph`：DRB 套 DRB、会话的选择与订阅

| 性质 | 说的是什么 | 违背的后果 | 对应的不变式 |
| --- | --- | --- | --- |
| `Acyclic` | 成员图不成环 | 推导与变化传递不终止 | DRB-6 |
| `NoCascade` | 释放、删除只动它自己 | 误伤共享的里层 | DRB-5 |
| `SubscriptionsFollowSelection` | 订阅都在所选资源够得着的范围里 | 够不着了还在收 | DRB-12 |
| `NoSubscriptionToClosed` | 不订不在用的 DRB | 释放后还订着 | DRB-12 |

| 模型 | 规格里的规则 |
| --- | --- |
| `Add` | 加成员：无环判断与写入在租户的成员图上一步完成（「调整与成员图」） |
| `CheckAdd`、`CommitAdd` | 只在缺陷配置里出现：判断与写入分两步，模拟只比各自修订号 |
| `Remove` | 移走成员；够不着的订阅随之结束 |
| `Select` | 会话换选择（或不选）；够不着的订阅结束 |
| `Subscribe` | 只订够得着的、在用的 DRB |
| `Release`、`Delete` | 只改它自己的生命周期；不在用的 DRB 不再传递够得着 |

常量 `AtomicAdd`、`Cascade`、`Prune` 是开关；通过的配置里取 `TRUE`、`FALSE`、`TRUE`。

## `DrbMemberSubscriptions`：成员的订阅跟着意图与生命周期

一份 DRB 的一样成员、两个会话。`life`、`intent`、`work` 是 DRB 的存储记下的；`subs` 是通知里成员来源上的订阅；`events` 是成员自己的来源交出、还没到的事件。环境前提：成员的生灭与 DRB 无关，DRB 睡着、释放之后它照样报变化；对账读 DRB 的状态与写通知不是一个原子步，中间可以插进别的提交。

| 性质 | 说的是什么 | 违背的后果 | 对应的不变式 |
| --- | --- | --- | --- |
| `MaterialIsIntent` | 没有在途的待办时，通知里经 DRB 写下的订阅恰等于醒着的 DRB 上的意图 | 订了没写上，或撤了还留着 | DRB-19 |
| `NoneWhileAway` | 睡着或已释放、待办交完之后，没有成员的订阅 | 睡着时还被叫醒 | DRB-19 |
| `NothingAfterNotice` | 会话收到释放通知之后，没有成员的事件经这份 DRB 的订阅到它 | 释放之后还收到成员的变化 | DRB-3 |

| 模型 | 规格里的规则 |
| --- | --- |
| `Subscribe`、`Unsubscribe` | 写与撤意图，同一个事务里往发件箱写一条对账的待办（「使用、订阅与接手」） |
| `Sleep`、`Wake` | 睡与醒各带一条对账的待办；睡着时成员的订阅都撤掉 |
| `Release` | 释放的提交清空意图，往发件箱先写「撤成员订阅」，再写「来源已关」 |
| `Read`、`Apply` | 对账：先读意图与生命周期算出该有的，再把差集写进通知；一个租户一个工人按提交的次序交待办，一条没交完时同一份 DRB 后面的不交 |
| `Unsub`、`Closed` | 工人交「撤成员订阅」与「来源已关」；后一条在通知里排释放通知 |
| `Emit`、`Arrive` | 成员自己的来源交出事件，到通知时送给此刻的订阅者 |

常量 `UnsubOnRelease`、`SleepDrops`、`Serial` 是打开缺陷的开关，通过的配置里都取 `TRUE`。模型逼出的一条：对账的写不能被同一份 DRB 后面的待办超车，所以对账不在提交方的调用里直接做，而是作为发件箱的一条待办由同一个工人按次序做。

## 配置预期

| 配置 | 范围 | 预期 | 打开的缺陷 | 违反的性质 |
| --- | --- | --- | --- | --- |
| `release-holds` | 2 个会话，至多 2 次变化、1 个调用 | 通过 | 无 | 无 |
| `release-holds-3s` | 3 个会话，同上 | 通过 | 无 | 无 |
| `release-bad-no-basis` | 同 `release-holds` | 违反 | 提交时不核依据 | `ConfirmedImpactHolds` |
| `release-bad-notice-uses` | 同上 | 违反 | 通知发给使用者 | `NoticeToSubscribersAtCommit` |
| `release-bad-keep-queue` | 同上 | 违反 | 提交时不清没送出的变化 | `NoOrdinaryAfterRelease` |
| `release-bad-archive-keeps` | 同上 | 违反 | 归档不结束订阅 | `NoDeliveryToArchived` |
| `release-bad-sub-after-release` | 同上 | 违反 | 释放之后还能订 | `NoSubscriptionsAfterRelease` |
| `release-bad-sub-without-use` | 同上 | 违反 | 不用也能订 | `SubscriptionNeedsUse` |
| `release-bad-call-unguarded` | 同上 | 违反 | 调用不核在用 | `NoCallAfterRelease` |
| `graph-holds` | 3 份 DRB、1 个会话 | 通过 | 无 | 无 |
| `graph-holds-2s` | 3 份 DRB、2 个会话 | 通过 | 无 | 无 |
| `graph-bad-racy-add` | 同 `graph-holds` | 违反 | 无环判断与写入分两步 | `Acyclic` |
| `graph-bad-cascade` | 同上 | 违反 | 释放外层也释放里层 | `NoCascade` |
| `graph-bad-no-prune` | 同上 | 违反 | 够不着了不结束订阅 | `SubscriptionsFollowSelection` |
| `member-holds` | 2 个会话、至多 2 件事件、4 次操作 | 通过 | 无 | 无 |
| `member-bad-no-unsub` | 同上 | 违反 | 释放只交「来源已关」，成员的订阅留给之后的对账 | `NothingAfterNotice` |
| `member-bad-sleep-keeps` | 同上 | 违反 | 对账不看睡没睡 | `NoneWhileAway` |
| `member-bad-unserialized` | 同上 | 违反 | 对账的写可以被后面的待办超车 | `MaterialIsIntent` |

## 没有说明的

成员订阅的模型里没有套娃与多样成员：每样成员、每个收件人各自独立，由 `deriveSubscriptions` 的性质测试守。参考新建、经手记录、请求键、资源种类的答复与所选资源层的次序不在模型里，由全化表转成的契约测试与 `drb-contract` 的性质测试守。通知送不到时的重试归通知，模型只看「排进了队」。只检查安全性质，不说明每一次释放都终将送达。
