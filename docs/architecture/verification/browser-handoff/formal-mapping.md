# 页面交接：性质、模型与设计的对应

本页说明 [BrowserHandoff.tla](BrowserHandoff.tla) 守住哪五条性质，模型里的变量与动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

agent 的浏览器里的一个标签，任一时刻归 agent 或归人。归人有两个原因：agent 发起了页面交接并出了卡片，或人自己把标签拿了过去。标签的窗口要么收着，要么显示。

卡片与等它的那次调用是耐久的。标签与窗口是活体，持有浏览器的进程倒下时一起消失。这两种寿命不同的东西合在一起，是这个模型要查的地方。

产品规则写在 [Browser() 的「交给人操作」](../../../../.meta_harness/design/product/meta-capabilities/design.md#交给人操作)与[浏览器设施](../../../../.meta_harness/design/product/execution-environments/design.md#浏览器设施)。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `NoActWhileHeld` | 标签归人期间，agent 的动作一次也没有落到它上面 | 人正在页面上操作，agent 同时点了别处 |
| `WindowOnlyForPerson` | 窗口显示时，标签开着并且归人 | agent 在一个显示着的窗口里操作，抢了人的前台 |
| `CardHoldEnds` | 标签因卡片归人时，那项工作还在，卡片待答或已答 | 工作已经结束，标签却一直留在人手里，没有人能再用它 |
| `ReturnedBeforeResume` | 原调用继续之前，因这张卡片归人的标签已经还给 agent | agent 接着做，头一步就被「标签在人手里」拒绝 |
| `Answered` | 卡片已答而调用还在等，最终调用不再等 | 人答了，agent 一直不动 |

## 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `tab` | 标签开着，或随持有浏览器的进程消失 |
| `holder`、`reason` | 标签归属；归人的原因是卡片还是人自己拿的 |
| `window` | 窗口收着或显示 |
| `card`、`call`、`work` | 交接的卡片；等它的那次调用；卡片所属的工作 |
| `AgentAct`、`GuardHeld` | agent 的任何命令；设施拒绝落在归人的标签上的动作 |
| `AgentHandoff` | `handoff`：登记卡片，标签从这一刻起归人 |
| `PersonShow`、`ShowOnlyHeld` | 人要看窗口；显示之前标签先归人 |
| `PersonRelease` | 人把自己拿的标签还回去；卡片待答时不能这样还 |
| `PersonAnswer` | 人答卡片；工作结束后的答复被人工介入拒绝 |
| `Consume`、`ReturnOnAnswer` | 调用消费答复；标签还给 agent、窗口收起之后调用才继续 |
| `WorkEnds`、`ReclaimOnEnd` | 工作被取消、完成或归档；待答的卡片作废，因它归人的标签收回 |
| `Crash`、`Reconcile`、`Reopen` | 持有浏览器的进程倒下；等着的调用认回后收场、卡片作废；agent 重新打开 |
| `actedWhileHeld`、`resumedHeld` | 历史变量：是否发生过不该发生的事 |

## 配置

`run-tlc.sh` 逐份运行本目录的全部配置并核对结果：`bad-*` 必须报违反（TLC 退出 12），`design` 必须通过（退出 0）。

| 配置 | 改了什么 | 预期 |
| --- | --- | --- |
| `design` | 四条规则都在；工作换 1 次，倒下 1 次 | 五条性质都成立 |
| `bad-no-guard` | 设施不拒绝归人的标签上的动作 | 违反 `NoActWhileHeld` |
| `bad-show-anytime` | 显示窗口不先把标签交给人 | 违反 `WindowOnlyForPerson` |
| `bad-no-return` | 消费答复时不把标签还回去 | 违反 `ReturnedBeforeResume` |
| `bad-no-reclaim` | 工作结束时不收回因卡片归人的标签 | 违反 `CardHoldEnds` |

运行：`./run-tlc.sh [日志目录]`。

## 负对照说明的事

- 拒绝要落在设施上，不落在工具上：工具一侧的判断拦不住程序调用与别的入口，`bad-no-guard` 里任何一条没拦住的路径都会违反。
- 显示窗口与交出标签是同一个动作的两半。分开做（`bad-show-anytime`），就有一刻窗口显示着而 agent 还能操作。
- 标签因卡片归人这件事要跟着卡片所属的工作收场（`bad-no-reclaim`）。卡片作废只是耐久那一侧的收场，活体那一侧要另收。

## 没有说明的事

- 源码是否精化这个模型。归属与窗口是持有者进程里的一个纯状态机，由以本模型为判据的性质测试守。
- 多个标签：每个标签各有一份归属，互不影响，模型只放一个。
- 窗口显示在哪台机器上、人在不在那台机器前：模型里 `PersonShow` 总能做。人不在时显示被拒绝，状态不变。
- 人在归自己的标签里做了什么：模型不看页面内容。还回来之后页面是什么状态，以设施重读的为准。
- 浏览器进程不随持有它的进程一起退出的情形：这是对平台的假设，由后端的契约用例守。
