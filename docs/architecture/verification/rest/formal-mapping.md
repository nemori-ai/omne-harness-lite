# 歇下与叫醒：性质、模型与设计的对应

本页说明 [RestAndWake.tla](RestAndWake.tla) 守住哪几条性质，模型的变量和动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

一个周期来源是一个循环：找自己的领域保存下来的活，做掉，再找。规则在[歇下的共同契约](../../cross-cutting-concepts.md#歇下的共同契约)：没有活就歇下；醒来只有三种由头（启动、一次可能制造了活的提交之后的叫醒、最早的那件活到期的时刻）；叫醒只是叫醒；没做成的活按退避再做。

模型里只有一个来源。它不含具体的领域，也不含时间的长短：只含「歇着」「等着」「在做一遍」三种处境，和活从提交来、从时刻来两条路。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `AllServed` | 保存下来的每一件活终究被做掉（进展性质，在叫醒、到期、一遍的各步公平发生的前提下） | 一件活落在歇下与叫醒的缝里，永远没人做 |
| `EndsAtRest` | 没有活了，这个来源终究停在歇下，不再挂下一个周期 | 安静的实例一直在读写存储 |

## 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `made`、`done` | 保存下来的活的件数，做掉的件数。`done < made` 就是有活 |
| `later`、`Comes` | 有一件活要到某个时刻才到期；时刻到了它才成为活。到期不是一次提交，所以没有叫醒，只有定时器知道 |
| `phase` | 来源的处境：`down` 进程不在，`running` 在做一遍，`waiting` 挂着一个周期或一个时刻，`resting` 歇下 |
| `Start` | 启动先做一遍。这一遍不靠叫醒，也不靠定时器 |
| `Produce`、`wakes`、`Wake` | 领域的一次提交保存下一件活；它的叫醒是随后的另一步。歇着或等着时叫醒起一遍；一遍在做时记下「再做一遍」 |
| `seen`、`sawLater`、`Read` | 一遍开头读到的：有几件活，有没有稍后才到期的 |
| `Serve`、`failed`、`fails` | 做掉读到的活；或者这一次没做成 |
| `End` | 一遍结束：中间来过叫醒就再做一遍；活没做成或有稍后到期的就等着；否则歇下 |
| `Fire` | 等着的周期、退避或时刻到了 |
| `Crash` | 进程没了：记着的叫醒、「再做一遍」与定时器都丢了 |

## 配置

| 配置 | 改坏了什么 | 预期 |
| --- | --- | --- |
| `positive.cfg` | 无 | 通过 |
| `bad-wake-lost-at-rest.cfg` | 歇着时来的叫醒不起一遍 | 违反 `AllServed` |
| `bad-wake-dropped-in-round.cfg` | 一遍中间来的叫醒被忘掉 | 违反 `AllServed` |
| `bad-rest-while-due-later.cfg` | 读到有稍后到期的，不挂时刻就歇下 | 违反 `AllServed` |
| `bad-rest-while-owed.cfg` | 活没做成，不等着再试就歇下 | 违反 `AllServed` |
| `bad-never-rests.cfg` | 每一遍结束都挂下一个周期 | 违反 `EndsAtRest` |
| `witness-*.cfg` | 无 | 各打破一条「永远不会」：歇下、一遍中间收到叫醒。它们证明上面的性质不是空成立 |

## 模型与实现

成员 `time-source` 的 `rested` 是照这个模型写的循环，一个键一个。发行应用里按租户做事的周期来源用它；别的领域自己的循环照同一份契约写，不要求用它。

| 模型 | `rested` |
| --- | --- |
| `resting` | 这个键既不在做一遍，也没有挂着的等待 |
| `waiting` | 这个键挂着一次等待：一遍答了时刻或间隔，或抛出之后的退避 |
| `running`、`again` | 这个键的一遍在做；`wake` 落在这时只记下「再做一遍」 |
| `Start` | 调用方在启动时对每个键 `wake` 一次 |
| `End` | 一遍的答复：`rest` 歇下，`{ at }` 到那个时刻再来，`{ after }` 隔这么久再来；抛出按退避再来 |
| `Crash` | 进程没了，循环连同它记着的都没了 |

`time-source` 的 `rest.spec.ts` 有一条随机交错的用例，判据就是这两条性质：活都做掉了，最后没有挂着的等待，之后时间再走也不起新的一遍。把循环改成上面五种改坏的任何一种，这份用例变红。

通知的投递与拉取是这个模型的另一个实现，没有用 `rested`：它原来就有自己的轮次（`notification-local` 的 `createTurns` 与 `createWakeUps`），启动那一遍要等到做完（`scan`）。对照如下。

| 模型 | 通知 |
| --- | --- |
| 键 | 租户；投递与拉取各一条 |
| `Start` | 启动时 `scan` 对每个租户各做一遍 |
| `Wake` | 接下发送、收件箱与订阅的写、投递地址的写、目录变化、`NotificationStandingService.changed`、租户归本进程 |
| `running`、`again` | `delivery.advance`：一遍在做时再叫，这一遍结束后再做一遍 |
| `End` 答时刻 | 一遍里挂下的最早时刻（`createWakeUps` 每个租户只留最早的一个）：重试、下一拍、打盹到点 |
| `End` 歇下 | 一遍没有挂任何时刻。下一拍只在那一拍有东西可汇时才挂 |
| 没做成 | 这一遍里有读不出、提交没成或持续事项答不知道的：`createRetries` 隔重试间隔再来，翻倍，封顶八倍 |

守着它的是 `notification-local/tests/time.spec.ts`（安静时不挂任何等待；没做成按间隔再来、翻倍、做成了不再来）、`notification/tests/delivery.spec.ts`「asks to be woken at the next beat only while something would be in it」，与发行应用的安静窗口用例。

日历的供应运行器也是这个模型的一个实现，没有用 `rested`：它在 `calendar-local` 里，领域成员只声明自己要的两种等待，由装配给。对照如下。

| 模型 | 日历的供应运行器 |
| --- | --- |
| 键 | 只有一个：系统范围的供应 |
| `Start` | 提供者起来时 `start` 做一遍 |
| `Wake` | `tick`：经供应提供者来的探测、刷新与种子导入答复之后 |
| `running`、`again` | 一遍在做时来的 `tick` 只记下，这一遍结束后再做一遍 |
| `Read`、`sawLater` | 一遍末尾读供应应用的 `outstanding`：还欠不欠，最早的到期时刻 |
| `End` 答时刻 | 都不欠，等到最早的到期时刻 |
| `End` 歇下 | 都不欠，也没有到期时刻 |
| 没做成 | 一遍没做完、读不出还欠什么、做完还欠着，或供应不归本进程：过重试间隔再来 |

守着它的是 `calendar-local/tests/runner/rest.spec.ts`（歇下之后时间再走不起新的一遍；到期时刻之前不来、到了才来；欠着按重试间隔再来；一遍中间的叫醒补一遍）与 `tests/cordis/wake.spec.ts`。发行应用里日历的供应风险另有一个用 `rested` 的循环（`rows/calendar/context.ts` 的 `supplyRiskWatch`）：供应运行之后叫醒，覆盖按日子跨过一条线的那一刻到点。

模型里活至多两件，进程至多丢一次，至多一次没做成。它不含多个来源，不含叫醒在两个进程之间传递。

运行：

```sh
TLA2TOOLS_JAR=<tla2tools.jar 的路径> docs/architecture/verification/rest/run-tlc.sh
```
