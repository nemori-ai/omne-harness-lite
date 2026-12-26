# 图形界面设施：性质、模型与设计的对应

本页说明三个模型各守哪些性质，模型里的变量与动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化，也不证明操作系统真的按这样送键。

## 这个结构是什么

一台机器上有几个 agent 和一个人。每个应用只有一份键盘焦点。发事件的是一个原生助手，记账的是一个持有者，两者都可能倒下。产品规则写在[图形界面设施](../../../../../.meta_harness/design/product/execution-environments/design.md#图形界面设施)与[人的座位与各自的键鼠](../../../../../.meta_harness/design/product/execution-environments/design.md#人的座位与各自的键鼠)。

| 模型                         | 问什么                                                                      |
| ---------------------------- | --------------------------------------------------------------------------- |
| [AppLane](AppLane.tla)       | 一个应用里两个 agent 轮流打字，人随时走进来：字会不会写错地方，会不会漏给人 |
| [ModalLanes](ModalLanes.tla) | 应用停在对话框上，拿着它的 agent 去用别的应用：会不会互相等死               |
| [Stop](Stop.tla)             | 人叫停时 agent 那一轮还活着：之后还有没有键出去                             |

## 性质

| 性质                           | 说的是什么                                         | 违背的后果                   |
| ------------------------------ | -------------------------------------------------- | ---------------------------- |
| `RightWindow`                  | 一个 agent 的字不落进另一个 agent 的窗口           | 改错文档                     |
| `NoTurnIsCutByAnAgent`         | 一批没打完，键盘不被另一个 agent 拿走              | 字断成两截                   |
| `NotWhilePerson`               | 知道人在这个应用里时不发新键                       | 和人抢键盘                   |
| `AtMostOneKeyReachesThePerson` | 人走进应用的那一刻，至多有一个键漏给人             | 人的文档里多出一串字         |
| `Lifts`                        | 按下的键最终都松开，助手倒下也一样                 | 键一直重复，只能重启         |
| `NoCircle`                     | 两个 agent 不会互相等对方手里的应用                | 两件工作都停住               |
| `OneInAnApp`                   | 停着对话框的应用一定归某个 agent                   | 没人去处理那个框             |
| `EveryAskIsAnswered`           | 要用一个应用的请求最终得到答复                     | 一直排队                     |
| `NothingAfterAStop`            | 人叫停之后，到人说继续之前，没有键出去             | 停不下来                     |

对外的承诺是一个键也不漏给人，即 `NoKeyReachesThePerson`。`AppLane.bad-claims-zero` 说明：键只送给应用、由应用按键盘焦点交给窗口时，它守不住，人走进来与最后一个键之间总有一刻谁也看不见。所以这种送法不许用，字与键要送给点名的窗口与控件；`AtMostOneKeyReachesThePerson` 只说明多一道核对最好能做到哪里，不是承诺。

## 模型与设计

| 模型                                      | 设计里的含义                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| `AppLane.lane`、`left`                    | 这个应用此刻轮到谁；这一批还剩几个键                                     |
| `AppLane.key`、`person`                   | 键盘焦点在谁的窗口；人在不在这个应用里                                   |
| `AppLane.wire`、`pressed`                 | 发出去还没被应用取走的键；按着没松的键                                   |
| `AppLane.Press`                           | 发一个键；`Verify` 是发之前核对焦点与人，`Pace` 是上一个被取走才发下一个 |
| `AppLane.Drain`、`Heal`                   | 换人之前先排空；新助手照前任留下的账松开按着的键                         |
| `ModalLanes.dialog`、`NoWaitWhileKeeping` | 应用停在对话框上；拿着对话框的一方要别的应用时，空着就用，占着就当场答忙 |
| `Stop.stopped`、`Remember`                | 叫停留下的状态，之后每次操作先碰到它                                     |

## 配置

`run-tlc.sh` 逐份运行本目录的全部配置并核对结果：名字里带 `bad-` 的必须报违反，其余必须通过。

| 配置                                              | 改了什么                                     | 预期                                                     |
| ------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------- |
| `AppLane.design`                                  | 五条规则都在；三批、人进出两次、助手倒下一次 | 全部成立                                                 |
| `AppLane.bad-window-lane`                         | 只占窗口，不占应用                           | 违反 `NoTurnIsCutByAnAgent`                              |
| `AppLane.bad-no-verify`                           | 发键前不核对人在不在                         | 违反 `NotWhilePerson`                                    |
| `AppLane.bad-no-drain`                            | 没排空就换人，也不等上一个键被取走           | 违反 `RightWindow`                                       |
| `AppLane.bad-no-pace`                             | 不等上一个键被取走                           | 违反 `AtMostOneKeyReachesThePerson`                      |
| `AppLane.bad-no-heal`                             | 新助手不看前任留的账                         | 违反 `Lifts`                                             |
| `AppLane.bad-claims-zero`                         | 声称一个键也不漏给人                         | 违反 `NoKeyReachesThePerson`                             |
| `ModalLanes.design`                               | 拿着对话框的一方可以用空着的应用，不排队     | 全部成立                                                 |
| `ModalLanes.alt-stay`                             | 对照：拿着对话框的一方只许用那个应用         | 全部成立                                                 |
| `ModalLanes.alt-limit`                            | 对照：占着对话框有时限                       | `OneInAnApp`、`EveryAskIsAnswered` 成立；不查 `NoCircle` |
| `ModalLanes.bad-roams`、`bad-roams-waits-forever` | 什么都不管                                   | 违反 `NoCircle`、`EveryAskIsAnswered`                    |
| `Stop.design`                                     | 叫停留下状态                                 | 成立                                                     |
| `Stop.bad-forgets`                                | 只停正在做的那一批                           | 违反 `NothingAfterAStop`                                 |

运行：`./run-tlc.sh [日志目录]`。

## 没有说明的事

- 源码是否精化这些模型。归属、轮次与叫停是持有者里的纯状态机，由直接导入源码的有界检查与以模型为判据的性质测试守。
- 模型只放两个 agent、两个应用、一次倒下。
- 别家软件同时操作这张桌面：它们不认这把锁。
- 键是不是真的被应用取走了。取不取走看不出来时，`AtMostOneKeyReachesThePerson` 不能声称，那一步的结局不高于「发了没证据」。
- 键盘焦点怎样换到目标窗口：模型里是一步，对不对由发键前的核对守。
