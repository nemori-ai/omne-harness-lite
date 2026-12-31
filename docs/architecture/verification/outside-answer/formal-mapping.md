# 从外面答一张卡：性质、模型与设计的对应

本页说明 [OutsideAnswer.tla](OutsideAnswer.tla) 守住哪些性质，模型里的变量与动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

人不在电脑前，从自己在另一个平台上的账号答一张卡。系统要认出那个账号是他的，还要认出他按的是哪一张。

绑定从应用里起头：要一个码，从那个平台私聊发回来。平台来的消息可能迟到、可能来两遍，也可能是别人发的。人随时会解绑；稿子随时会重写，换一张新卡；应用里也能答同一张卡。

产品规则写在[绑定的外部账号](../../../../.meta_harness/design/product/identity-and-authorization/design.md#bound-account)与[在 IM 里点头](../../../../.meta_harness/design/product/im/design.md#answer-in-im)。绑定归[身份](../../../../packages/identity/SPEC.md#绑定的外部账号)，收不收归[人工介入](../../../../packages/human-intervention/SPEC.md#从外面答卡)。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `OnlyMe` | 绑上的、答成的都是本人 | 同事替人点了头 |
| `NoLateCode` | 过时的码绑不上 | 码留在屏幕上，被旁人拿去用 |
| `NeverInPublic` | 群里发的码、群里按的钮都不算 | 群里一句「同意」就成了授权 |
| `OnlyWhatIsListed` | 没写明可以在外面答的卡，外面答不了 | 丢了手机，删文件的卡也被点了 |
| `TheCardISaw` | 按的是哪一稿就只管哪一稿 | 旧稿上的一下，放行了新稿 |
| `DecidedOnce` | 一张卡至多成立一次答复 | 应用里不放行，IM 里又放行了 |
| `NothingAfterTakingOff` | 解绑之后来的答复不算 | 解了绑还能点 |

## 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `code`、`sawCode` | 码的状态；谁知道它。开着的只有本人看得到，过时与用过的当作人人都知道 |
| `bound`、`everBound` | 此刻绑着的账号；曾经绑过的 |
| `presses` | 平台上按下的一下，还没到。留着不拿走，表示平台会再送一遍 |
| `card`、`renewed` | 卡的状态；第一张卡换过一次稿 |
| `Listed` | 出卡方有没有写明可以在外面答。模型里一张写了，一张没写 |
| `Counts` | 这一下算不算数，要过的全部条件 |
| `InTheApp` | 在应用里答同一张卡 |

## 配置

`run-tlc.sh` 逐份运行本目录的全部配置并核对结果：`bad-*` 必须报违反（TLC 退出 12 或 13），`design` 必须通过（退出 0）。

| 配置 | 改了什么 | 预期 |
| --- | --- | --- |
| `design` | 规则都在；要两次码，解绑一次，换稿一次 | 全部成立 |
| `bad-late-code` | 过时的码照样绑 | 违反 `OnlyMe` 或 `NoLateCode` |
| `bad-code-again` | 用过的码还能再绑 | 违反 `OnlyMe` |
| `bad-in-public` | 群里的也算 | 违反 `NeverInPublic` |
| `bad-bound-once` | 出卡时绑着就算 | 违反 `NothingAfterTakingOff` |
| `bad-any-card` | 不看出卡方写没写明 | 违反 `OnlyWhatIsListed` |
| `bad-old-card` | 按钮不认稿 | 违反 `TheCardISaw` |
| `bad-decides-twice` | 答过了还收 | 违反 `DecidedOnce` |

运行：`./run-tlc.sh [日志目录]`。

## 没有说明的事

- 源码是否精化这个模型。
- 平台说的「谁按的」是不是真的：信的是平台与我们之间那条验过的连接。所以只有整个部署那一层带来的收发能交绑定码与答复。
- 本人的平台账号被别人拿走：绑定防不住，靠解绑与「只收写明的几类」把损失圈住。
