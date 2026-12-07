# 同一个会话里文字与通话的接续：性质、模型与设计的对应

本页说明 [LiveTalk.tla](LiveTalk.tla) 守住哪几条性质，模型的变量和动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

一个会话里有两个持有上下文的：会话日志是事实，会话的模型每一回合都读它；通话用的 `live` 模型只在通话里活着，它的上下文是工作副本。两者之间有三条线：

1. 接通时，日志的末尾交给 `live` 模型作开场。
2. 通话中，上游的转写与委托一帧一帧回来，进日志。帧可以迟到、重投、丢失；丢了留缺口。
3. 会话的模型办完事，答复写进日志，通话还开着时另交给 `live` 模型。

四个领域各做一段。Session 决定接听这条输入引起哪一轮、帧怎样受理与认回，规则在 [Session 的规格](../../../../packages/session/SPEC.md#受理与输入)。Agent 的通话环决定什么叫醒它、答复交到哪，规则在 [Agent 的规格](../../../../packages/agent/SPEC.md#可替换的环)的「官方的通话环」。Model 的传输决定委托什么时候交出，规则在 [Model 的规格](../../../../packages/model/SPEC.md#live-调用)。Request Context 算开场，规则在 [Context 的规格](../../../../packages/context/SPEC.md#通话的开场视图)。

一通调用自身的发出、事件交付与收场由 Model 的 `live-call` 模型守，这里当成已知。接听的状态由 [Live 的规格](../../../../packages/live/SPEC.md#接听的状态与操作)的全化表守，这里只用到「人按通话就交来一条输入」。

## 性质

| 性质 | 说的是什么 | 违背的后果 | 规格 |
| --- | --- | --- | --- |
| `CallOnlyInCallRun` | 通话只开在采用通话环的那一轮里 | 别的环拿到一条它接不了的接听 | SE-48 |
| `CallNeedsRun` | 通话开着，这一轮就在 | 通话留在没有轮的会话里，事件没有人收 | Agent 的节点表：通话是这次 execution 的义务 |
| `SeedIsTail` | 接通时 `live` 模型拿到日志的末尾 | 通话接不上之前的对话 | AG-65、CX-50 |
| `NothingSaidIsLost` | 上游给过转写的每一段话在日志里、还在路上，或被一条缺口盖着 | 说过的话无声消失 | SE-49、MD-58 |
| `NoDuplicate` | 同一段话、同一件委托不进日志两次；一件委托至多办一回 | 历史重复，一件事办两遍 | SE-49 |
| `AnswerNotLost` | 接下的委托有答复、在办，或被人停了 | 挂断让一件事消失 | AG-64 |
| `TypedAnswered` | 成员本人的输入不论有没有通话都有一回合 | 通话中打的字没有人答 | AG-64 |
| `HeardBeforeAsked` | 办一件委托时，它问的那一段已经在依据里，除非是等不到才交出的 | 答的不是人问的那句 | MD-72 |
| `SpokenOnlyInOwnCall` | 说给人听的答复只属于接下的委托 | 一句没有人问的话被念出来 | AG-64 |

## 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `log` | 会话日志里进模型视图的条目，按取走的次序 |
| `pend` | 已受理而没有被取走的输入 |
| `accepted` | 受理按请求身份认回：帧的输入号由调用与序号算出 |
| `run`、`kind` | 有没有未终结的一轮；开始它的提交记下的环：`call` 或会话的选择 |
| `call`、`callNo` | 这次 execution 有没有开着的通话；第几通 |
| `brain`、`work` | 会话的模型是不是在一回合里；这一回合要答的委托与输入 |
| `voice` | `live` 模型此刻知道的内容 |
| `lag`、`wire`、`held` | 说了还没转写的；交付路上的帧；传输里留着等问话的委托 |
| `OfferLeg` | 人按通话，Live 交来一条指名了通话环的输入 |
| `StartRun` | 开一轮：环取自初始批里第一条能叫醒的输入 |
| `Take`、`FoldIn` | 通话环的取输入与步间取输入。通话开着时只有转写不叫醒它 |
| `BrainDone` | 回复不带动作：答复进日志，通话开着时 `live_say` |
| `Finish` | 收尾：通话不开着才行 |
| `Stop` | 取消：这一轮、通话与手上的事一起停 |
| `Hangup` | 通话正常结束，不取消这一轮 |
| `Deliver`、`DeliverNoAck` | Model 按序号交付；没得到已保存就原样重投 |
| `Release`、`TimeoutRelease` | 传输交出等齐了问话的委托；等到期限仍没等齐也交出并标明 |
| `Drop` | 缓冲满了放掉一段，原位留缺口 |

## 配置

| 配置 | 改坏了什么 | 预期 |
| --- | --- | --- |
| `positive.cfg` | 无 | 通过 |
| `bad-seed-empty.cfg` | 开场什么也不给 | 违反 `SeedIsTail` |
| `bad-silent-drop.cfg` | 丢了不留缺口 | 违反 `NothingSaidIsLost` |
| `bad-no-dedupe.cfg` | 重投的帧再受理一次 | 违反 `NoDuplicate` |
| `bad-drop-answer-on-hangup.cfg` | 通话没了就丢掉委托的答复 | 违反 `AnswerNotLost` |
| `bad-typed-swallowed-in-call.cfg` | 通话中成员的输入不交给模型 | 违反 `TypedAnswered` |
| `bad-ask-before-heard.cfg` | 委托不等问话 | 违反 `HeardBeforeAsked` |
| `bad-call-outlives-run.cfg` | 通话开着也收尾 | 违反 `CallNeedsRun` |
| `bad-leg-into-text-run.cfg` | 别的环的轮也接接听 | 违反 `CallOnlyInCallRun` |
| `witness-*.cfg` 十一份 | 无；各断言一种情形到不了 | 各被打破：这种情形到得了 |

十一种到得了的情形：开场不空；通话之后的文字回合读得到通话里说的话（通话已收场的回合、别的环的轮里的回合两种）；文字的轮之后开出的通话开场里有之前的内容；别的环的轮在跑时有一条接听在等；委托的答复只写成文字；委托的答复被说出来；第二通的开场里有第一通说过的话；通话中的输入得到一回合；日志里出现缺口；有委托是等不到才交出的。

上界：至多三段话或输入、一件委托、两通通话、开场取末尾两条、丢一次、重投一次、取消一次。模型只查安全性质，不查进展。模型把开场抽象成日志末尾的几条，不含摘要；模型不含提醒的文字形状与开场的预算，那两样由各自成员的性质测试守。`SpokenOnlyInOwnCall` 没有配负控。

运行：`TLA2TOOLS_JAR=<tla2tools.jar> ./run-tlc.sh [<日志目录>]`。预期退出码：`positive` 为 0，`bad-*` 与 `witness-*` 为 12（违反安全性质），并且只违反点名的那一条。
