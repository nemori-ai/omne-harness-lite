# 页面交接：性质、模型与设计的对应

本页说明 [BrowserHandoff.tla](BrowserHandoff.tla) 守住哪些性质，模型里的变量与动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

agent 的浏览器里的一个标签有两个量：归 agent 还是归人，锁没锁。归人有两个原因：agent 请人帮忙并出了卡片，或人自己按了接管。锁着的标签谁都碰不了。锁一个 agent 正在用的标签就是熔断；锁一个在人手里的标签，是人离开时让它停在原处。

agent 的一次 `act` 有好几步，一步是一条写进通道的命令。人可以在任意两步之间接管或锁住，这时已经写出去的命令还在路上。

卡片、等它的调用、要告诉 agent 的那条消息是耐久的。标签、归属与锁是活体，持有浏览器的进程倒下时一起消失。

产品规则写在[「交给人操作」](../../../../.meta_harness/design/product/meta-capabilities/design.md#交给人操作)与[浏览器设施](../../../../.meta_harness/design/product/execution-environments/design.md#浏览器设施)。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `NothingAfterStop` | 对人说了「已停下」之后，没有一条 agent 的命令落到页面 | 人开始操作了，agent 的下一下点在别处 |
| `CutOffForGood` | 被切断的一次 `act` 再也不往下做，标签还回来也不做 | 人改好了页面交还，旧的那一串动作接着把它改乱 |
| `LockOutlastsTime` | 锁着时，时限不关卡片 | 人锁上离开，回来发现 agent 已经接着做了 |
| `OnlyPersonUnlocks` | 锁只由人的操作解开 | 熔断被 agent 的交接、时限或作废的卡片绕过 |
| `NotBlockedByDeadCard` | 没锁的标签，agent 从不因为一张已经不等人的卡片被拒绝 | 工作已经结束，标签却一直留在人手里 |
| `ReturnedBeforeResume` | 原调用继续之前，标签已经还给 agent | agent 接着做，头一步就被拒绝 |
| `Answered` | 卡片已答而调用还在等，最终调用不再等 | 人答了，agent 一直不动 |
| `Stops` | 接管或锁住之后，最终答「已停下」 | 人按了按钮，界面一直等 |
| `Told` | 要告诉 agent 的消息最终送到，或工作先结束 | agent 不知道人动过这一页 |

## 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `holder`、`reason`、`locked` | 归属、归人的原因、锁 |
| `Barred` | agent 不许碰：归人，或锁着 |
| `doing`、`wire` | 这次 `act` 还剩几步；已经写进通道、还没落到页面的命令 |
| `CheckEachStep`、`AgentSends` | 闸：每写一条命令之前同步查一次，不许就不写 |
| `cut`、`CutStaysCut` | 归属或锁每变一次，标签的代加一；这次 `act` 开始时记下的代对不上就停 |
| `AckAfterFlight`、`SaysStopped` | 接管与锁住的答复等在途的命令都有回音 |
| `PersonTakes`、`PersonLocks`、`PersonUnlocks`、`PersonReleases` | 接管、锁住或熔断、解锁、交还 |
| `PersonGivesBack`、`PersonCannot` | 交还就是答卡：做完了，或做不了 |
| `TimeIsUp`、`TimerMindsLock` | 有卡片时没人动满了时限：系统关掉等人的那次调用，不替人答 |
| `OwnTimeIsUp` | 没有卡片时没人动满了时限：标签还给 agent，并告诉它 |
| `ReclaimOnUse`、`ReclaimMindsLock` | 卡片作废之后，agent 下一次用到时收回标签；锁着时不收 |
| `GiveKeepsLock` | agent 把一个锁着的标签交给人，锁还在 |
| `note` | 浏览器这个系统部件送进会话的一条系统消息 |
| `Consume`、`ReturnOnAnswer` | 调用取走答复；标签先还给 agent，调用才继续 |
| `Crash`、`Reconcile`、`Reopen` | 持有浏览器的进程倒下；答过的调用以环境已销毁收场；agent 重新打开 |

## 配置

`run-tlc.sh` 逐份运行本目录的全部配置并核对结果：`bad-*` 必须报违反（TLC 退出 12 或 13），`design` 必须通过（退出 0）。

| 配置 | 改了什么 | 预期 |
| --- | --- | --- |
| `design` | 规则都在；工作换 1 次，倒下 1 次，接管与锁住合起来 2 次 | 全部成立 |
| `bad-check-once` | 一次 `act` 只在开头查一次 | 违反 `CutOffForGood` 或 `NothingAfterStop` |
| `bad-ack-early` | 不等在途的命令就答「已停下」 | 违反 `NothingAfterStop` |
| `bad-cut-goes-on` | 标签还回来之后，被切断的 `act` 接着做 | 违反 `CutOffForGood` |
| `bad-timer-ignores-lock` | 时限不看锁 | 违反 `LockOutlastsTime` |
| `bad-reclaim-ignores-lock` | 收回不看锁 | 违反 `OnlyPersonUnlocks` |
| `bad-give-unlocks` | agent 的交接把锁解开 | 违反 `OnlyPersonUnlocks` |
| `bad-no-return` | 取走答复时不还标签 | 违反 `ReturnedBeforeResume` |
| `bad-no-reclaim` | 用到因一张不等人的卡片而归人的标签时不收回 | 违反 `NotBlockedByDeadCard` |

运行：`./run-tlc.sh [日志目录]`。

## 负对照说明的事

- 闸要落在写通道的那一处。只在一次 `act` 的开头查，人按下接管之后还会有好几步落到页面上。
- 「已停下」是对在途命令的承诺，不是对归属的承诺：归属当场就变，答复要等。
- 只查「现在许不许」不够。人接管又交还得快，旧的 `act` 会看见一个许可的标签，所以要记代。
- 锁不归时限、不归卡片、不归 agent 管：三处各有一份负对照，少一处都解得开。

## 没有说明的事

- 源码是否精化这个模型。归属与锁是一个纯状态机，由源码级模型检查与以本模型为判据的性质测试守；闸由驱动的性质测试与真机用例守。
- 多个标签：每个标签各有一份归属与锁，互不影响，模型只放一个。
- 多久算没人动：模型里到时随时可能发生。人操作一次就重新计时，由实例的用例守。
- 送消息的人会不会先崩：消息的身份是定的，没确认就再送，会话按身份只收一次。模型里送达是一步。
- 问人工介入而问不出的情形：规则是问不出时按卡片还在等，不收回。
- 人在归自己的标签里做了什么：还回来之后页面是什么状态，以设施重读的为准。
- 浏览器进程不随持有它的进程一起退出的情形：这是对平台的假设，由后端的契约用例守。

## 源码级守护

上面的模型说明设计。`packages/execution/browser/verification/` 下的 `tla-ts` 模型直接导入实现的纯函数，在小上界里穷举，由 `pnpm run check:model` 运行；同名的 `bad-*` 各改坏一条规则，必须报违反。

| 模型 | 导入的源码 | 守的是什么 | 改坏的那一份 |
| --- | --- | --- | --- |
| `hold` | `hold.ts` 的全部转移 | 只有人能解锁；没按过接管就不能操作；到时不动锁着的 | 交接顺手把锁解开 |
| `gate` | `epochAfter`、`inHand` | 一条命令放行，当且仅当标签此刻归 agent，而且这一轮里从没离开过它 | 只看此刻归谁 |
| `batches` | `heardWith` | 几个窗口各送各的，答复丢了重送，一批恰好做一次 | 只记最近一个窗口 |
| `word` | `cutWord`、`heardWord`、`backWord` | 话都说完之后，标签已经还回来的 agent 不会还在等 | 确认听到过接管才说还回来 |

跨 `await` 的部分不在这几份里：等在途命令、计时与送达由以上面模型为判据的性质测试和端到端用例守。
