# 记录与上下文

**这一卷回答：留下了什么，以及怎么把它组装给读的人或模型。**

```text
              会话日志（全都在，只增不改）
                        │
            ┌───────────┴───────────┐
            ↓                       ↓
     组装给人的那份           组装给模型的那份
```

**两侧地位相同**——**不存在一份特殊的「上下文」凌驾于另一份之上**。
收在这里的是**留下来的东西本身，以及从它派生出来的那两份**。

> **不限于一段协作。**租户里多了一名成员、一个沙箱被换到别的机器上——
> **这些不属于任何一次协作，但它们同样要留下记录**。

词条格式与准入判据见 [conventions](../conventions.md)。

## 留下了什么

### UL-occurrence · 发生的事 · Occurrence

> **中**：**一件真实发生过的事，在系统为它留下任何记录之前的那个东西。**
> 它自己不是[记录条目](#ul-record-entry--记录条目--record-entry)，也不带任何标记。
> **系统对它只做一个判断——要不要为它留下至少一条记录条目。**
>
> **EN**: **Something that actually happened, taken before the system records anything
> about it.** It is not a record entry and carries no marks of its own. The system asks
> it exactly one question — **must this leave at least one record entry?**

- **形态**：总称
- **出处**：[PF-000 §4 发生的事](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-000-occurrences-and-record-entries/design.md#发生的事)（rev 1）
- **别混**：**不是「事件」**——[「事件」在本系统不作为术语](../conflicts.md)，裸用时是白话
- **⚠️ 注意 ①**：**判断打在它身上，不打在条目上。**
  设计者手上拿到的永远是「刚发生了一件事」，那时他还没有条目可标
- **注意 ②**：**「零条」是合法答案。**纯派生的动作——比如一次
  [层级求值](scope-and-resolution.md)、一次[组装](#ul-context-assembly--上下文组装--context-assembly)——
  **重算即得，不产生任何条目**

### UL-record-entry · 记录条目 · Record Entry

> **中**：**系统为一件[发生的事](#ul-occurrence--发生的事--occurrence)留下的一条不可变条目。**
> 一件发生的事产出**零条、一条或多条**。条目一旦写下就不再改变——
> **要改变，靠追加新的条目。**
>
> **EN**: **One immutable entry the system writes for an occurrence.** An occurrence
> yields zero, one, or many. An entry never changes once written — **change is expressed
> by appending**.

- **形态**：对象
- **出处**：[PF-000 §4 记录条目](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-000-occurrences-and-record-entries/design.md#记录条目) ·
  [§5.4](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-000-occurrences-and-record-entries/design.md#54-一件事什么时候产出不止一条条目)（rev 1）
- **⚠️ 注意 ①**：**产出多条只有两个原因**——**干预点先于它的结果**，或**增量先于成品**。
  **「既要持久又要实时」不是原因**：一条持久条目照样能实时送达，
  **那是同一条条目的一次投递，不是第二条条目**
- **注意 ②**：**[会话日志](#ul-session-log--会话日志--session-log)是它们的一个家，不是唯一的家**——
  租户级的事不属于任何一段协作
- **注意 ③**：每条都要声明[**效力**](#ul-entry-standing--条目效力--entry-standing) ·
  **寿命宿主** · **租户身份** · **出处** · **因果先后** · **外部效果的确定性**；
  **「给谁看」不在其中**，那归[块标注](#ul-block-annotation--块标注--block-annotation)

### UL-entry-standing · 条目效力 · Entry Standing

> **中**：**一条[记录条目](#ul-record-entry--记录条目--record-entry)丢了会怎样。**三档：
> **依据**——下一步算不出来了；**留痕**——下一步照常，但解释不了发生过什么；
> **瞬态**——两样都不影响。
> **只有「依据」进[状态转移方程](agent-runtime-loop.md#ul-run--运行--run)的定义域。**
>
> **EN**: **What is lost when a record entry is lost.** Three grades: **`Deciding`** —
> the next step can no longer be computed; **`Explaining`** — the next step is unaffected
> but what happened can no longer be accounted for; **`Transient`** — neither suffers.
> **Only `Deciding` entries enter the domain of the state-transition function.**

- **形态**：属性
- **出处**：[PF-000 §4 条目效力](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-000-occurrences-and-record-entries/design.md#条目效力--entry-standing) ·
  [§5.2](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-000-occurrences-and-record-entries/design.md#52-那个判断两条独立充分条件)（rev 1）
- **⚠️ 注意 ①**：**它不是可见性。**留下来的东西**绝大多数模型根本不看**——
  给谁看归[块标注](#ul-block-annotation--块标注--block-annotation)，**两者互不决定**
- **注意 ②**：**它不是保留期。**一条条目的效力**不因为它被清理得早而改变**
- **注意 ③**：**干预力只在「瞬态」这一档上才有取值**——
  已提交的条目不干预任何事，**干预发生在它成为条目之前**

### UL-session-log · 会话日志 · Session Log

> **中**：**一份只增不改的流水账**，记录一个[会话](agent-runtime-loop.md#ul-session--会话--session)里发生过的事。
> **[消息](#ul-message--消息--message)是某一类事实记录里的字段，日志里其余条目不是消息**——
> 每次工具执行的账、一次尝试开始这个事实，**它们不会在组装时变成消息**。
> **它记的是发生了什么，不是模型该看什么。**
>
> **EN**: **An append-only ledger** of what happened within one session. **A message is a
> field inside one kind of fact record**; the other entries are not messages — the account
> of each tool execution, the fact that an attempt began — **and none of them turn into
> messages at assembly time**. **It records what happened, not what the model ought to
> see.**

- **形态**：对象
- **出处**：[PF-012 §4 会话日志](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#会话日志) ·
  [§5.11 外面进来的事，怎么到 agent 眼前](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#511-外面进来的事怎么到-agent-眼前)（rev 25）
- **别混**：**日志不等于「拿去用的那一份」**——**日志是一份，拿去用的有两份**
- **⚠️ 注意 ①**：**只增不改没有例外。**[压缩](#ul-context-compaction--上下文压缩--context-compaction)不是例外
  （**它只往后追加一条[压缩记录](#ul-compaction-record--压缩记录--compaction-record)**，摘要是内容，
  覆盖范围和保留名单它自己带着；**前面的消息一个字没改，标注也一位没翻**），
  [结果卸载](execution-and-outcome.md#ul-result-offloading--结果卸载--result-offloading)也不是
  （**原始结果从来没进过日志**），agent 取回全文是**往后追加两条**
- **注意 ②**：**它归[会话](agent-runtime-loop.md#ul-session--会话--session)，不归[运行](agent-runtime-loop.md#ul-run--运行--run)**
- **注意 ③**：**从外面进来的普通消息，作为事实记录里的消息字段落进[工作线日志](#ul-work-thread-log--工作线日志--work-thread-log)**，被取走时会话日志记送达——
  **受理事实与待处理资格一起持久成立**；卡片答复、控制指令及结算事实不作为普通消息入队。**不存在「先收着，组装时再做成消息」这一步**。
  **一处不在此列**：[会话空闲时 runtime context 的生产方推来的变更一律丢弃](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-014-inbound-intake-and-queueing/design.md#610-注入的上下文变了没有运行在跑时什么都不做)，
  **它根本不成为一条到达，也就不落日志**
- **注意 ④**：**日志里那些不是消息的事具体有哪些，本版不展开**，归 [PF-012](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/README.md)

### UL-work-thread-log · 工作线日志 · Work Thread Log

> **中**：一份只增不改的流水账，记录一条[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)该怎样：受理了什么输入、它们各有什么去处，人设了什么、许了什么，归没归档，当前走到第几个会话。它与各个会话的[会话日志](#ul-session-log--会话日志--session-log)写在同一条序列里，按条目的种类分归属，需要时在同一次提交里成立。
>
> **EN**: An append-only record of how a work thread stands: which inputs were accepted and what became of each, what the person set and allowed, whether it is archived, and which session it is at. It is written in one sequence with the logs of its sessions; the kind of an entry tells which of them it belongs to, and entries of both can stand in one commit when needed.

- **形态**：对象
- **出处**：[会话与工作：在协作历史中看清发生过什么](../../product/sessions-and-work/design.md#在协作历史中看清发生过什么)（rev 30）
- **别混**：不是[会话日志](#ul-session-log--会话日志--session-log)。会话日志记那一段里发生过什么：每一轮、每次调用、模型的每条回复

### UL-session-log-projection · 会话日志投影 · Session Log Projection

> **中**：**从[会话日志](#ul-session-log--会话日志--session-log)或[工作线日志](#ul-work-thread-log--工作线日志--work-thread-log)派生出来的视图**，**不是第二份权威**——
> **拿日志从头重算一遍，一定得到同一个答案**。
> 它是**每次现算**还是**落盘增量维护**，是各个投影自己的取舍，**不改变它是什么**。
>
> **EN**: **A view derived from the [session log](#ul-session-log--会话日志--session-log) or the work thread log**,
> **never a second source of truth** — **recomputing it from the log always yields the same
> answer**. Whether it is computed on demand or maintained incrementally in storage is each
> projection's own tradeoff, **and does not change what it is**.

- **形态**：视图
- **出处**：[PF-015 §5.8](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#58-存储要守住的两件事)（rev 21）·
  [PF-013 §4 模态投影](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#模态投影)（rev 17）**给出了第一个实例**
- **⚠️ 别混**：**不是 [runtime context](scope-and-resolution.md#ul-runtime-context--运行时-context--runtime-context)。**
  runtime context 是**会话内那三个角色**消费的；**投影多半是给会话外的服务用的**。
  两者有交集但不重合，[判据在 PF-015 §5.5](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#55-哪些算-meta-runtime-context)
- **⚠️ 注意 ①**：**它只能从日志算得出来。**
  要是算它还得用上日志里没有的东西，**那它就不是投影**，是另一份自己的状态
- **注意 ②**：**已有两个实例，形态不同**——
  [模态投影](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#模态投影)**落盘增量维护**（要答得快），
  [待处理消息队列](agent-runtime-loop.md#ul-pending-message-queue--待处理消息队列--pending-message-queue)**由日志派生，可持久化以直接读取**。
  **现算的那些不需要存储那一套**
- **注意 ③**：**加一个新投影，不该动已有的任何一个**——这是[那套协议要兑现的事](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#58-存储要守住的两件事)

### UL-message · 消息 · Message

> **中**：**消息是事实记录里的一个字段。七种，按「谁在说话」分**；**除 `SystemMessage` 之外，承载它的事实记录都落在日志里：从外面受理进来的落在[工作线日志](#ul-work-thread-log--工作线日志--work-thread-log)，其余落在[会话日志](#ul-session-log--会话日志--session-log)**，
> `SystemMessage` 不落日志、每次组装时现算：
>
> | 谁在说 | 这一种 | 说的是什么 |
> |---|---|---|
> | **系统**，在开头 | `SystemMessage` | 你是谁、你该怎么做 |
> | **人** | `UserMessage` | 我要你做什么 |
> | **模型** | `AssistantMessage` | 我的回答，以及我要调哪些工具 |
> | **工具**，说**结果** | `ToolMessage` | 跑完了，结果是这样 |
> | **工具**，说**过程** | `ToolInternalMessage` | 我正在干什么，干到哪儿了 |
> | **系统**，在中途 | `SystemReminderMessage` | 外面有信息进来了，你得知道 |
> | **系统**，回头看 | `CompactionMessage` | 前面那一大段，概括起来是这样 |
>
> **前四种各家模型供应商都有，后三种是我们加的。**
> 六种日志角色由 `packages/common/message` 发布。`SystemMessage` 由请求组装发布，不是日志字段。
>
> **EN**: **A message is a field of a fact record. Seven kinds, divided by who is
> speaking**; **for every kind except `SystemMessage`, the fact record that carries it
> lives in a log: the work thread log for messages admitted from outside, the session log for the rest**. `SystemMessage` is never written to either and is computed
> afresh at every assembly. The first four exist at
> every model vendor; the last three (`ToolInternalMessage`, `SystemReminderMessage`,
> `CompactionMessage`) are ours. `packages/common/message` publishes the six log roles.
> Request assembly publishes `SystemMessage`. It is not a log field.

- **形态**：对象
- **出处**：[PF-009 §4 消息](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#消息) · [七种消息](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#七种消息按谁在说话分)（rev 9）
- **注意 ①**：**说话的有四个，消息却有七种**——因为**有的说话者要说不止一类话**
- **注意 ②**：`ToolInternalMessage` 是工具说过程的那一种，**一次工具执行恰好一条**；
  [执行帧](execution-and-outcome.md#ul-execution-frame--执行帧--execution-frame)是**它的到达增量**。
  **给人看，agent 看不到**
- **注意 ③**：`SystemReminderMessage` **不是「一条带标记的用户消息」**——
  它得是一种类型，**记录里才分得开，adapter 才认得出**

### UL-interruption-reminder · 中断提醒 · Interruption Reminder

> **中**：**一次模型调用的回复流断在半路之后，系统补给 agent 的那条 `SystemReminderMessage`，告诉它「刚才发生了一次中断」。**
> 不分情形都补——用户叫停的、出错断的，**哪怕什么内容都没留下**；它说清刚才是怎么断的。
> 首 token 之后因故障断流时，**它本身就充当那一跳交给 agent 的上交条目**，不另立一条；
> 它说清封好的部分留下了，或一点都没留下、哪些工具调用因为只到了半截而没有执行。
>
> **EN**: **The `SystemReminderMessage` the system adds for the agent after a model call's reply
> stream breaks off, telling it "an interruption just happened".** It is added in every case —
> stopped by the user or broken by an error — **even when no content was left behind**, and says
> how the stream ended. When a fault breaks the stream after the first
> token, **it serves as the escalation entry for that hop to the agent**; no separate entry is made.
> It then states that the complete parts were kept, or that nothing was, and which tool calls were
> not executed because they were partial.

- **形态**：变体（父：[消息](#ul-message--消息--message)）
- **出处**：[PF-009 §5.6 中断这件事本身，要让 agent 知道](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#中断这件事本身要让-agent-知道) ·
  [§6.13](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#613-只要发生了中断就补一条提醒)（rev 9） ·
  [PF-013 §5.5](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#55-上交交给谁看模型说没说出话)（rev 17）；
  [Agent 规格：一次主模型调用怎样收场](../../../../packages/agent/SPEC.md#一次主模型调用怎样收场)（PanQiWei 2026-12-25 认可设计）
- **注意 ①**：系统为已经发生的中断追补的提醒[本身不取得待处理资格](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-014-inbound-intake-and-queueing/design.md#57-穷举一什么会让队列从空变成非空)（PF-014 rev 14），不因此重开工作；Trigger 是推进通知，不能把这条提醒变成新输入。
- **注意 ②**：**它管的是模型回复那一路。**工具执行没走完就收场的，交代原因的是那次调用位置上的[占位消息](#ul-placeholder-message--占位消息--placeholder-message)，不是它
- **别混**：**不是[截断提醒](#ul-truncation-reminder--截断提醒--truncation-reminder)**——回复停在上限处是正常收尾，不是断在半路，见[模型调用：每次真实发出和失败](../../product/model-invocation/design.md#每次真实发出和失败)（rev 15）与 [C-99](../conflicts.md#c-99到上限截断的回复算不算中断)

### UL-truncation-reminder · 截断提醒 · Truncation Reminder

> **中**：**一次模型回复成为[截断的回复](execution-and-outcome.md#ul-truncated-reply--截断的回复--truncated-reply)之后，Agent 写进会话历史、给模型看的那条 `SystemReminderMessage`。**
> 它说清上一次回复停在了上限处、封好的部分留没留下、哪些工具调用因为半截而没有执行，并建议把长内容分几次写进文件。
> Agent 在记下「被截断」这件事之后、这一轮的下一次主模型调用之前写它，位置在这次回复封好的块与这一批工具调用的结果之后。
>
> **EN**: **The `SystemReminderMessage` that Agent writes into the session history for the model
> after a model reply becomes a truncated reply.** It states that the previous reply stopped at a
> limit, whether its complete parts were kept, and which tool calls were not executed because they
> were partial, and it suggests writing long content to a file in parts. Agent writes it after it records the truncation and before the
> next main model call of the Run. Its position is after the sealed blocks of that reply and after
> the results of the tool calls of that reply.

- **形态**：变体（父：[消息](#ul-message--消息--message)）
- **出处**：[模型调用：每次真实发出和失败](../../product/model-invocation/design.md#每次真实发出和失败) · [J-MD04](../../product/model-invocation/design.md#j-md04)（rev 17）；[Agent 规格：一次主模型调用怎样收场](../../../../packages/agent/SPEC.md#一次主模型调用怎样收场)（PanQiWei 2026-12-17 认可设计）
- **别混**：**不是[中断提醒](#ul-interruption-reminder--中断提醒--interruption-reminder)**——中断提醒说回复流断在了半路；截断提醒说回复收尾了，只是停在上限处

### UL-placeholder-message · 占位消息 · Placeholder Message

> **中**：**一次工具调用此刻交不出真实结果时，系统放在那次调用位置上的一条 `ToolMessage`。**
> 它是一条正常的工具返回，意思是「这里现在没有结果，因为……」，**必须写明[占位原因](#ul-placeholder-reason--占位原因--placeholder-reason)**：
> 执行被中断、转了后台、发起时就在后台、会话被归档、停机之后找不到它，都落这样一条。
> 转了后台的，真实结果日后以 `SystemReminderMessage` 到达——**占位那一条不动，也不被换掉**。
>
> **EN**: **The `ToolMessage` the system places at a tool call's position when that call cannot
> hand back a real result now.** It is an ordinary tool return meaning "there is no result here now,
> because…", and **must state its placeholder reason**: an interrupted execution, one moved to the
> background or started there, one caught by session archival, one that cannot be found after a
> crash — each leaves one. For a backgrounded execution the real result later arrives as a
> `SystemReminderMessage`; **the placeholder itself stays as it is and is never replaced**.

- **形态**：变体（父：[消息](#ul-message--消息--message)）
- **出处**：[PF-006 §6.7 用户可以中断，而中断不是失败](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#67-用户可以中断而中断不是失败) ·
  [占位消息一律要说清原因](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#占位消息一律要说清原因) ·
  [§6.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#66-前台后台-与-等待态是两个维度)（rev 24） ·
  [PF-009 §4 SystemReminderMessage](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#systemremindermessage)（rev 9）
- **别混**：**不是[结果卸载](execution-and-outcome.md#ul-result-offloading--结果卸载--result-offloading)留下的那条**——正文也管它叫「占位」，但那一条装着真实结果的摘要与取全文的办法，**它就是那次调用的结果**；占位消息里没有结果
- **注意**：**它不是失败。**agent 按原因读它——**失败是「这事没成」，中断是「这事不做了」**，把两者读混，agent 会去重试用户刚叫停的事
- **注意 ②**：**一次执行的真实结果落成哪种消息，只看那个位置上有没有占位**：没有，结果填成 `ToolMessage`；已经有，结果以提醒到达

### UL-placeholder-reason · 占位原因 · Placeholder Reason

> **中**：**[占位消息](#ul-placeholder-message--占位消息--placeholder-message)上必须写明的「为什么此刻没有结果」。**
> 取值：用户手动中断 · 转后台 · 发起时就在后台 · 因插队转后台 · 因插队被中断 · 人拒绝回复 ·
> 运行被取消 · 前台超时 · 会话被归档 · 工具执行异常中断。
> **它是原因，不是收场**——这些取值都落在[六种收场](execution-and-outcome.md#ul-execution-outcome--执行收场--execution-outcome)里的转后台、被中断、失败三格上。
>
> **EN**: **The "why there is no result now" a placeholder message must state.** Its values: user
> interrupt, moved to background, started in background, moved to background by a queue jump,
> interrupted by a queue jump, person declined to reply, run cancelled, foreground timeout, session
> archived, tool execution lost. **It is a reason, not an outcome** — every value falls on one of three
> of the six outcomes: moved to background, interrupted, or failed.

- **形态**：属性
- **出处**：[PF-006 §6.7 占位消息一律要说清原因](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#占位消息一律要说清原因)（rev 24）
- **注意 ①**：**「工具执行异常中断」落在失败，不在被中断**——没有任何人叫停它，agent 该自己判断要不要再调
- **注意 ②**：**「被 agent 停掉」不是它的取值**——后台那一段被 agent 自己掐掉时，原因写在那段执行收场的提醒里；那次调用的占位早在转后台时就放下了
- **注意 ③**：**「运行被取消」不借「用户手动中断」**——取消的可能不是用户，而且停的是这一步，不是这一次执行

### UL-source-tag · 来源标记 · Source Tag

> **中**：**一条[入站到达](interaction-and-dispatch.md#ul-inbound-arrival--入站到达--inbound-arrival)、以及系统据以落下的那条 `SystemReminderMessage` 身上记着的「这是谁捎来的」**——
> 用户敲的、连接件送的、定时到点的、另一个会话里的 agent、自己派出去的 subagent、一次后台工具执行、环境、系统自己。
> **来源是一个属性，不是另一种消息、也不是另一类到达**：同一套受理与处理规矩对所有来源成立，差别只在这个取值。
> agent 主要靠正文读懂是什么事；它是额外的一份确凿信息，给排查的人用，也给要回话给捎信那一方的 agent 用。
>
> **EN**: **The "who brought this in" recorded on an inbound arrival, and on the
> `SystemReminderMessage` the system writes from it** — typed by the user, sent through a connector,
> fired by a schedule, an agent in another session, a subagent this one dispatched, a background tool
> execution, the environment, the system itself. **The source is an attribute, not another kind of
> message or another class of arrival**: one set of intake and handling rules holds for every source,
> differing only in this value. The agent understands what happened mainly from the body; this is an
> extra piece of hard fact, for whoever investigates and for an agent that wants to reply to the sender.

- **形态**：属性
- **出处**：[PF-009 §6.5 来源是一个属性，不是另一种消息](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#65-来源是一个属性不是另一种消息) ·
  [§4 SystemReminderMessage](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#systemremindermessage)（rev 9） ·
  [PF-014 §4 入站到达](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-014-inbound-intake-and-queueing/design.md#入站到达)（rev 14）
- **别混 ①**：**不是[资产来源](circulation-and-entitlement.md#ul-asset-origin--资产来源--asset-origin)**（official / customized）——那个词条已写明裸写「来源」不作数；**这里的正式名是「来源标记」**
- **⚠️ 别混 ②**：**不是[来路标记](#ul-origin-tag--来路标记--origin-tag)**——那是**一块文本**身上「这段字从哪条路来」（斜杠命令的留痕、展开物、附带的参数），挂在块上；来源标记挂在到达与消息那一层，答的是「谁捎来的」。人敲一条斜杠命令，**来源仍是用户，来路才是命令**——同一条消息上两者可以都有
- **弃用**：~~「来源属性」~~（正文的叙述说法，指的就是它）

### UL-origin-tag · 来路标记 · Origin Tag

> **中**：**一块文字身上记着的「这段字不是人打的，它来自哪一份」**：受理时随[斜杠引用](interaction-and-dispatch.md#ul-slash-reference--斜杠引用--slash-reference)装进来的 Skill 正文，记着那份 Skill 的全名、来源层、版本与包摘要。
> **它是[内容块](#ul-content-block--内容块--content-block)上的一项属性，不是另一类块**：人的话与装进来的正文在同一条消息里各成一块，靠它分得出哪块是哪个。
> 它只说出处——不说这块给谁看，也不代表任何资格已经判过。只有受理时解析人的话的那一步能写它，发送方带来的拒收。
>
> **EN**: **The mark on a text block recording "this text was not typed by the person; it comes from this item"**: the skill body brought in at intake by a slash reference carries the skill's full name, source layer, version and package digest. **It is an attribute of a content block, not another kind of block**: the person's words and the brought-in body sit in one message as separate blocks, and this mark tells them apart. It states provenance only — nothing about who reads the block, and no entitlement is implied by it. Only the step of intake that resolves the person's words may write it; a sender that brings one is refused.

- **形态**：属性
- **出处**：[Slash Command 用户的话不被改写](../../product/slash-commands/design.md#用户的话不被改写) · [J-SC04](../../product/slash-commands/design.md#j-sc04-在一句话里引用一份-skill)（rev 5）
- **⚠️ 别混 ①**：**不是[来源标记](#ul-source-tag--来源标记--source-tag)**——那是入站到达与提醒上的「谁捎来的」，挂在到达与消息那一层；来路标记挂在一块文字上，说的是这段字怎么来的
- **别混 ②**：**不是[块标注](#ul-block-annotation--块标注--block-annotation)**——标注答「给人看吗、给模型看吗」；来路标记不改变标注
- **别混 ③**：**不是[资产来源](circulation-and-entitlement.md#ul-asset-origin--资产来源--asset-origin)**（official / customized）
- **注意**：给模型看时，请求上下文按它加一行固定的标头，存着的正文逐字不变

### UL-content-block · 内容块 · Content Block

> **中**：**一条消息装的是若干个块，不是一段文本。**块分八类：
> **文本 · 思考 · 语音 · 图 · 文件 · 工具调用 · 工具结果 · [推理续接状态](#ul-reasoning-state--推理续接状态--reasoning-state)**
> （工具结果**自己又是一串块**，所以工具也能返回图）。
> 工具调用、工具结果和推理续接状态也是内容块的种类，不是块之外的另一层东西。
> 代码里的类型名 `ToolCallPart`、`ToolResultPart` 与 `ReasoningStatePart` 只与这三种块对照，没有别的含义。
> 哪个包发布哪几种块，见 [Common 规格的内容块](../../../../packages/common/SPEC.md#内容块)。
>
> **EN**: **A message holds a number of blocks, not a span of text.** The kinds are
> text, thinking, voice, image, file, tool call, tool result and reasoning state — **a tool result being
> itself a series of blocks**, which is how a tool can return an image.
> Tool call, tool result and reasoning state are kinds of content block, not a separate layer outside the blocks.
> The code type names `ToolCallPart`, `ToolResultPart` and `ReasoningStatePart` only correspond to these three kinds and carry no other meaning.
> For which package publishes which kinds, see [the content-block section of the Common spec](../../../../packages/common/SPEC.md#内容块).

- **形态**：对象
- **出处**：[PF-009 §4 消息的内容是一串块](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#消息的内容是一串块不是一段文本)（rev 9） ·
  [模型调用：推理状态的续接](../../product/model-invocation/design.md#推理状态的续接)（rev 17）
- **别混**：**裸写「块」不作数**——那个词到处都是
- **注意**：**为什么不能是一段文本**——一条消息里可能既有文字又有图；
  **模型的思考与它的回答是两回事，混在一起就再也分不开**；
  工具调用的参数是结构化的，**压成文本就要靠解析捞回来，而解析会错**
- **注意**：**语音、图、文件块可以是引用式的：装的是指向一个[媒体对象](#ul-media-object--媒体对象--media-object)的引用，不是内容本身**；
  **视频没有自己的块类型，装在文件块里**，它的[模态](#ul-modality--模态--modality)由块的媒体类型决定
- **注意**：引用式的块上可挂由[转换件](capabilities-and-composition.md#ul-modality-converter--模态转换件--modality-converter)做出的
  [派生表示](#ul-derived-rendering--派生表示--derived-rendering)与 [transcript](#ul-transcript--transcript--transcript)，记在块上的[表示快照](#ul-representation-snapshot--表示快照--representation-snapshot)里，进入会话日志之前写好、之后不变
- **待裁决**：Common 规格把已封闭的内容块写成五种，工具调用与工具结果不算内容块，与本条的八类不一致，见 [C-90](../conflicts.md#c-90内容块是八类还是五种)

### UL-reasoning-state · 推理续接状态 · Reasoning State

> **中**：**模型回复里供应商为续接推理附带的、可读推理文字以外的那部分，单独成为一个内容块，只出现在模型的回复里。**
> 它只装上游续接所需的残余：签名、加密段、各项的身份、格式与切分。它原样保存，存成一个 JSON 值，不是一段 JSON 文本字符串。
> 它不给人看，系统不解读它的内容。同一段推理的可读文字只在与它配对的思考块里。
> 回放时，Model 按格式把它与配对思考块里的文字组装成上游要的原生推理项，与当初收到的逐字节相同，这个模型的推理才接得上。
>
> **EN**: **The part of a model reply that the supplier attaches so that its reasoning can continue,
> other than the readable reasoning text. It is its own content block and is found only in a model's
> reply.** It holds only the residue that the upstream needs to continue: signatures, encrypted
> segments, the identity of each item, and its format and segmentation. It is kept verbatim as a
> JSON value, not as a JSON text string. No person reads it and the system does not interpret it.
> The readable text of the same reasoning is only in the thinking block paired with it. On replay,
> Model assembles it with the text of the paired thinking block, by format, into the native reasoning
> items that the upstream expects. These items are byte-identical to the ones received, so the
> model's reasoning continues.

- **形态**：变体（父：[内容块](#ul-content-block--内容块--content-block)）
- **出处**：[模型调用：推理状态的续接](../../product/model-invocation/design.md#推理状态的续接)（rev 17）；[Common 规格：消息](../../../../packages/common/SPEC.md#消息)（PanQiWei 2026-12-17 认可设计）
- **别混**：**不是思考块**——思考块装可读的推理文字，可以给人看；推理续接状态装上游续接要的残余，不重复可读文字，只给能消费它的模型
- **注意 ①**：只有与配对思考块里那段逐字节相同的文字，才不在它里面再存一份。上游给的文字与可读来源不是同一份时（例如摘要与全文不同），那段照原样留在它里面
- **注意 ②**：哪些模型能消费它，看它所在回复的[推理回放范围](#ul-reasoning-replay-scope--推理回放范围--reasoning-replay-scope)；形状与受理规则归 [message 成员](../../../../packages/common/SPEC.md#消息)

### UL-reasoning-replay · 推理回放 · Reasoning Replay

> **中**：**每次真实发出时，把历史回复里的推理续接状态原样交给能消费它的那一家，其余的略去并留下诊断。**
> 判断按这一次的实际供应商做，历史本身不改；换回原模型，原模型的推理状态照常带回。
>
> **EN**: **On each real dispatch, handing the reasoning states in earlier replies verbatim to the supplier
> that can consume them, and leaving out the rest with a diagnostic.** The judgment is made for the supplier
> of that dispatch and the history is not changed; after a switch back to the original model, its reasoning
> states are carried again.

- **形态**：过程
- **出处**：[模型调用：推理状态的续接](../../product/model-invocation/design.md#推理状态的续接)（rev 17）
- **别混**：**不是 Agent 接续时的[回放](agent-runtime-loop.md#ul-replay--回放--replay)**——那是把挂起中的拓展件按日志重跑到停处；推理回放只决定一次请求带上哪些推理状态。两者都可能简称「回放」，跨 topic 时写全名
- **注意**：一块推理状态只交给能用它的那一家：认得它的范围与格式、在这条请求链上没表示过不认它、按前缀绑定时它前面实际发出的内容未变。上游拒绝或报告丢掉的那几块沿请求链记下，之后不再带；被拒绝时立即再发一次。原消费者可以对一次请求关闭推理回放。精确规则归 [Model 规格的推理回放](../../../../packages/model/SPEC.md#推理回放)

### UL-reasoning-replay-scope · 推理回放范围 · Reasoning Replay Scope

> **中**：**一条模型回复上标明「它的推理续接状态可以交给哪些模型」的那个值。**
> 值本身不透明，由产出这条回复的供应商决定；模型档案为每个允许供应商声明它产出哪个范围、能消费哪些范围。
> 没有声明时，范围就是同一接收方的同一模型。
>
> **EN**: **The value on a model reply that says which models may receive its reasoning states.** The value
> is opaque and set by the supplier that produced the reply. A model profile declares, for each allowed
> supplier, the scope it produces and the scopes it can consume. Without a declaration the scope is the
> same model at the same recipient.

- **形态**：属性
- **出处**：[模型调用：推理状态的续接](../../product/model-invocation/design.md#推理状态的续接)（rev 17）
- **别混**：**不是[租户](subjects-and-ownership.md#ul-tenant--租户--tenant)或账户的范围**——它只说哪些模型认得这段状态，不授予任何访问资格；凭据换了账户，状态仍可能被上游拒绝
- **注意**：消息上的键名是 `replay.scope`；档案上的声明归 [Model 规格](../../../../packages/model/SPEC.md#推理回放)

### UL-derived-rendering · 派生表示 · Derived Rendering

> **中**：**[转换件](capabilities-and-composition.md#ul-modality-converter--模态转换件--modality-converter)从一个[内容块](#ul-content-block--内容块--content-block)所指的原件做出、挂在那个原块上的一组别的[模态](#ul-modality--模态--modality)的内容块**——
> 比如一张图的一段文字描述。**原块不动**，派生表示是它的属性，不是消息里另外的块；**不能是文件块**。
> 人发的媒体在上传完成之后、消息接纳之前做出；工具产出的媒体只在当前有效模型原生读不了它时，由采用工具结果的一方在采用时做出，随结果记入历史。
> **两种都在进入会话日志之前写好，之后不变。**一次转换转出来了，也可以没有派生表示、只有 [transcript](#ul-transcript--transcript--transcript)。
> 组装时按有效模型的模态取对应的一份，取不到再用 transcript。
>
> **EN**: **A set of content blocks in other modalities that a converter makes from the original
> that one content block references, and that hang on that original block** — a text description
> of an image, say. **The original is untouched.** Derived renderings are an attribute of it, not
> further blocks in the message, and **never a file block**. For media that a person sends, they are
> made after the upload completes and before the message is accepted. For media that a tool
> produces, they are made only when the current effective model cannot read it natively, by the
> party that adopts the tool result, at adoption, and they go into the history with the result.
> **In both cases they are written before the block enters the session log and never change.** A
> successful conversion can yield a transcript and no derived rendering. At assembly the rendering
> that matches the effective model's modality is taken. Failing that, the transcript is taken.

- **形态**：属性
- **出处**：[媒体：为它准备别的表示](../../product/media/design.md#为它准备别的表示) ·
  [agent 拿到的媒体](../../product/media/design.md#agent-拿到的媒体)（rev 6） ·
  [模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 17）
- **别混**：**不是[结果卸载](execution-and-outcome.md#ul-result-offloading--结果卸载--result-offloading)的占位**——占位替换了原件，派生表示与原件并存；**也不是[请求版本](#ul-request-version--请求版本--request-version)**——请求版本与原件同一种模态，仍算原件这一级
- **注意**：**取哪一份不需要选择规则**——看模型收得下什么、直接取对应的那份

### UL-transcript · transcript · Transcript

> **中**：**[转换件](capabilities-and-composition.md#ul-modality-converter--模态转换件--modality-converter)为一个[内容块](#ul-content-block--内容块--content-block)所指的原件做出的那段纯文本，作最后兜底**：
> 哪一份[派生表示](#ul-derived-rendering--派生表示--derived-rendering)都取不到时，给模型看的就是它。
> **一次转换转出来了，就至少有它**；没有生效的转换件、或这份内容本身转不出时，没有它。
> 人发的媒体在上传完成之后、消息接纳之前做出；工具产出的媒体只在当前有效模型原生读不了它时，由采用工具结果的一方在采用时做出。
> 它挂在原块上，**在进入会话日志之前写好，之后不变**；**有它的块不再把任何模型挡在合法目标之外**。
> 正文直接写 transcript，不另起中文名。
>
> **EN**: **The plain-text rendering that a converter makes for the original that one content
> block references, as the last-resort fallback**: when no derived rendering fits, this is what
> the model sees. **A successful conversion always yields one.** There is none when no converter is
> in effect or when the content itself cannot be converted. For media that a person sends, it is
> made after the upload completes and before the message is accepted. For media that a tool
> produces, it is made only when the current effective model cannot read it natively, by the party
> that adopts the tool result, at adoption. It hangs on the original block, **is written before the
> block enters the session log and never changes**. **A block that has one no longer keeps any model
> out of the legal-target set.**

- **形态**：属性
- **出处**：[媒体：为它准备别的表示](../../product/media/design.md#为它准备别的表示) ·
  [agent 拿到的媒体](../../product/media/design.md#agent-拿到的媒体)（rev 6） ·
  [模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 17） ·
  [PF-013 §5.11](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#511-有-transcript-的块不再把任何模型挡在外面)（rev 17）
- **别混**：**不专指语音转写**——图、视频、文件的兜底文本都叫它
- **弃用说法**：~~文本那一份~~ ~~块上的文本字段~~

### UL-modality · 模态 · Modality

> **中**：**一类内容的形态：文本 · 图 · 语音 · 视频，恰四种。**
> 它写在两处，**两处必须对得上**：[模型档案](capabilities-and-composition.md#ul-model-profile--模型档案--model-profile)上写这个模型**收得下**文本、图、语音中的哪几种，**给得出**哪几种；
> [内容块](#ul-content-block--内容块--content-block)上写这一块**是**哪一种。视频块对模型的要求是收图。
> **差一点就是它、但不是它：块的类型。**思考与工具调用是文本的**用途**，不是形态；
> **块上的模态由它的媒体类型决定**：文件块装的是视频，它就是视频模态；
> 媒体类型不在四种之列的（比如一份 PDF）**不是一种模态**。档案另写明原生读得了哪些这样的文件类型，那也不是模态。
>
> **EN**: **The form a piece of content takes: text, image, voice or video — exactly
> four.** It is written in two places that **must agree**: on a model profile, which of text,
> image and voice the model **takes in**, and which kinds it **gives out**; on a content block,
> which kind **this block is**. A video block asks the model to take images.
> **Close but not it: the block type.** Thinking and tool calls are *uses* of text, not
> forms. **A block's modality follows its media type**: if a file block holds a video, the
> block's modality is video. A media type outside the four (a PDF, say) **is not a modality**.
> A profile also lists the file types of this kind that the model reads natively, and those
> are not modalities either.

- **形态**：属性
- **出处**：[PF-013 §4 模态](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#模态)（rev 17） ·
  [模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 17）
- **⚠️ 别混**：**八类块 ≠ 四种模态**——块的类型归 [PF-009](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#消息的内容是一串块不是一段文本)，模态归 PF-013
- **注意 ①**：两处对不上时**挡在算合法目标那一刻**，不是挡在出门那一刻
- **注意 ②**：**档案的「收得下」里没有视频**——模型看视频靠[视频读取](#ul-video-read--视频读取--video-read)，读出的帧是图、声音是语音，所以收图的模型都能看视频；供应商接口有没有原生的视频读取写法，只决定线上怎样写，见[模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 15）

### UL-video-read · 视频读取 · Video Read

> **中**：**模型为看一份视频而发出的一次请求：要这份视频的元数据，或要某一段的帧与声音。**
> 一次视频读取是用 Files 打开这份视频的一次普通工具调用：不给时间段时要元数据，给一段时间时要这一段的帧与声音。读出来的帧与声音存成[媒体切片](#ul-media-slice--媒体切片--media-slice)，作为工具结果记进历史。
> 请求里只交出视频是哪一份，不交出视频的字节。所有模型发出的视频读取是同一种调用；供应商接口的原生视频读取写法只是它在那家接口上的写法。
>
> **EN**: **A request that a model makes to look at a video: for the video's metadata, or for
> the frames and sound of one interval.** A video read is an ordinary tool call that opens the
> video with Files. Without an interval it asks for the metadata. With an interval it asks for the
> frames and sound of that interval. The frames and sound it reads are stored as media slices and
> recorded in the history as the tool result. The request names which video it is and does not
> carry the video's bytes. Every model makes the same kind of video read. A provider's native
> video-read format is only how one interface writes it.

- **形态**：对象
- **出处**：[模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 17） ·
  [媒体：看视频](../../product/media/design.md#看视频)（rev 6）
- **别混**：**不是[派生表示](#ul-derived-rendering--派生表示--derived-rendering)**——派生表示在消息接纳前由转换件做好、挂在原块上；视频读取是模型在回复途中按需发出的，结果是一条工具结果
- **注意**：读出的帧与声音只受图与语音的限额管；视频原件不进模型请求

- **弃用说法**：~~原生读视频的模型发出的读取~~、~~`Video` 工具的调用~~

### UL-media-type · 媒体类型 · Media Type

> **中**：**一个[内容块](#ul-content-block--内容块--content-block)所装内容的具体格式**——一段视频、一张 PNG 图、一份 PDF 各是一种。
> **块是哪种[模态](#ul-modality--模态--modality)，看它的媒体类型**：落在四种模态之一，它就是那一种；
> 落在四种之外（一份 PDF、一个压缩包），它就**不属于任何一种模态**。
> **这样的文件，只有[档案](capabilities-and-composition.md#ul-model-profile--模型档案--model-profile)写明原生读得了这种文件类型的模型才拿到原件**；别的模型读它的[派生表示](#ul-derived-rendering--派生表示--derived-rendering)或 [transcript](#ul-transcript--transcript--transcript)，都没有就读不了它。只有一个引用，不算模型读懂了它。
> [转换件定义](capabilities-and-composition.md#ul-converter-definition--转换件定义--converter-definition)用它写明自己管哪种媒体。
>
> **EN**: **The specific format of what a content block holds** — a video, a PNG image, a PDF
> are each one. **A block's modality follows from its media type**: a media type within one of the
> four modalities makes the block that modality. One outside them (a PDF, an archive) **belongs to
> no modality**. **Such a file goes as the original only to a model whose profile lists that file
> type as natively readable.** Other models read its derived rendering or its transcript, and
> cannot read it when it has neither. A reference alone does not mean that the model understood the
> file. A media type is also one way to write the name of a converter definition.

- **形态**：属性
- **出处**：[PF-009 §4 消息的内容是一串块](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#消息的内容是一串块不是一段文本)（rev 9） ·
  [模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 17） ·
  [媒体：模型读哪一份](../../product/media/design.md#模型读哪一份)（rev 6）
- **别混**：**不是块的类型**——块的类型是载体（八类），媒体类型是载体里那样东西的格式；**视频没有自己的块类型，靠媒体类型认出来**
- **注意**：一个文件**同时命中「模态」与「具体媒体类型」两份转换件定义时，具体媒体类型那一份生效**——更具体的压过更一般的

### UL-modality-projection · 模态投影 · Modality Projection

> **中**：**这个会话的历史里，人发来的、[标着给模型看](#ul-block-annotation--块标注--block-annotation)的块中，出现过哪几种「只有原件、没有 [transcript](#ul-transcript--transcript--transcript)」的[模态](#ul-modality--模态--modality)，以及哪几种这样的、不属于任何模态的文件的[媒体类型](#ul-media-type--媒体类型--media-type)。**
> **只给人看的块不算**。它从[会话日志](#ul-session-log--会话日志--session-log)派生，**重算一遍必得同一个答案**；
> **只增不减**；是[合法目标集合](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#510-合法目标集合与展示列表是两件事)的一个输入，
> **不是模型档案的属性**。
> **它不是「历史里出现过哪几种模态」**——那是它的上界，差的正是只给人看的块，与[转换件](capabilities-and-composition.md#ul-modality-converter--模态转换件--modality-converter)转出了 transcript 的那些。
>
> **EN**: **Which modalities, and which media types of files outside every modality, have
> appeared among the blocks that a person sent in this session's history and that are marked for
> the model, with only their original and no transcript.** Blocks marked only for people do not count. Derived from the
> session log — **recomputing yields the same answer**. It **only grows**. It is one input to the
> legal-target set, **not a property of any profile**. **Not "every modality that ever appeared"**:
> that is its upper bound, and the gap is the people-only blocks plus the blocks that a converter
> gave a transcript.

- **形态**：视图
- **出处**：[PF-013 §4 模态投影](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#模态投影) ·
  [§6.18](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#618-模态投影要答得快而且是增量维护出来的)（rev 17） ·
  [模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 17）
- **别混 ①**：**不是「这一次请求里带了哪些模态」**——那随压缩与筛选变；投影说的是整个会话曾经有过什么
- **别混 ②**：**不是「当前模型收得下哪些模态」**——那是档案说的能力；投影说的是历史
- **注意 ①**：**一段视频对模型的要求是收图**；工具交回的媒体**不进投影**，[媒体切片](#ul-media-slice--媒体切片--media-slice)也是，它们取不到表示时总有[媒体说明](#ul-media-note--媒体说明--media-note)
- **注意 ②**：它是[会话要维护的一项状态，却不是 runtime context](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#55-哪些算-meta-runtime-context)——会话内三个角色都不消费它

### UL-media-object · 媒体对象 · Media Object

> **中**：**一份不可变的非文字内容：一张图片、一段语音或一个文件；一段视频也是一个文件。**原件由媒体保管，永不改写。
> 它恰好属于一个[租户](subjects-and-ownership.md#ul-tenant--租户--tenant)；上传的内容属于上传它的租户。别的租户读不到它、引用不了它，也无从知道它存在。
> 会话日志与工具结果里只放指向它的引用，不放它的字节；**凭同一个引用取到的始终是当初那一份**。
>
> **EN**: **One immutable piece of non-text content: an image, a voice recording or a file. A video is
> also a file.** Media
> keeps the original and never rewrites it. It belongs to exactly one tenant. Uploaded content
> belongs to the tenant that uploaded it. Other tenants cannot read it, cannot reference it and
> cannot find out that it exists. The session log and tool results hold only a reference to it,
> never its bytes. **The same reference always returns the same original.**

- **形态**：对象
- **出处**：[媒体：发出去](../../product/media/design.md#发出去) ·
  [为它准备别的表示](../../product/media/design.md#为它准备别的表示) ·
  [能力定义](../../product/media/design.md#能力定义)（rev 6）
- **别混 ①**：**不是[附件](execution-and-outcome.md#ul-attachment--附件--attachment)**——附件在消息里只成为地址文本，不进媒体读取与模态约束；媒体对象经内容块里的引用交给模型读
- **别混 ②**：**不是[内容块](#ul-content-block--内容块--content-block)**——块是消息里的一项，引用式的块指向一个媒体对象
- **注意**：它的两个状态见[媒体暂存](#ul-media-staging--媒体暂存--media-staging)与[媒体持有](#ul-media-hold--媒体持有--media-hold)；字节存在哪里由部署决定，换存放的地方不改变已有的引用

### UL-media-staging · 媒体暂存 · Media Staging

> **中**：**[媒体对象](#ul-media-object--媒体对象--media-object)的一个状态：上传已经完成，还没有任何消息或工具结果引用它。**
> 处在这个状态的媒体对象过一段时间自动清掉。一旦有引用方[持有](#ul-media-hold--媒体持有--media-hold)它，它就离开这个状态，不再到期。
>
> **EN**: **A state of a media object: the upload is complete, and no message or tool result
> references the object yet.** An object in this state is removed automatically after a period.
> When a referencing party holds it, the object leaves this state and no longer expires.

- **形态**：状态
- **出处**：[媒体：存在哪里](../../product/media/design.md#存在哪里) ·
  [能力定义](../../product/media/design.md#能力定义)（rev 6）
- **别混**：**不是[资产上传](capabilities-and-composition.md#ul-asset-upload--资产上传--asset-upload)**——那是目录型资产发布之前分段送到服务端的内容

### UL-media-hold · 媒体持有 · Media Hold

> **中**：**一个引用方对一个[媒体对象](#ul-media-object--媒体对象--media-object)的声明：它自己的事实里引用了这个对象。**
> 被至少一个引用方持有的媒体对象不会到期清掉。持有挂在媒体对象上，记的是哪个引用方持有，自己没有身份。
>
> **EN**: **A declaration by a referencing party on a media object: the party's own facts reference
> that object.** A media object that at least one party holds does not expire. A hold hangs on the
> media object and records which party holds it. It has no identity of its own.

- **形态**：属性
- **出处**：[媒体：存在哪里](../../product/media/design.md#存在哪里) ·
  [能力定义](../../product/media/design.md#能力定义)（rev 6）
- **别混 ①**：**不是[资产持有](circulation-and-entitlement.md#ul-asset-holding--资产持有--asset-holding)**——那是一个范围与一份资产之间的关系，是配值资格的来源；媒体持有只决定这份内容留不留
- **别混 ②**：**不改变归属**——媒体对象始终属于它的租户，谁持有它都一样
- **注意 ①**：引用方先持有，再把引用写进自己的事实，见[媒体领域的协作](../../../../docs/domains/media/README.md#协作)
- **注意 ②**：被持有的媒体什么时候可以删，产品未裁；裁定之前一直保留，见[媒体：回收](../../product/media/design.md#回收)

### UL-media-slice · 媒体切片 · Media Slice

> **中**：**从另一个[媒体对象](#ul-media-object--媒体对象--media-object)按一段时间切出来的媒体对象，记着它切自哪一个、哪一段。**
> 时间以秒计，写起与止；一帧的起与止相同。一次[视频读取](#ul-video-read--视频读取--video-read)读出的每一帧、那一段声音，都是一份媒体切片。
> 它记着来源与区间，能照原样再切一次。
>
> **EN**: **A media object cut from another media object by an interval of time, which records
> the object it was cut from and the interval.** Time is in seconds, as a start and an end. A
> single frame has the same start and end. Each frame and the sound that one video read gives are
> media slices. Because it records its source and interval, it can be cut again in the same way.

- **形态**：变体（父：[媒体对象](#ul-media-object--媒体对象--media-object)）
- **出处**：[媒体：读出来的切片](../../product/media/design.md#读出来的切片)（rev 6） ·
  [模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 17）
- **别混 ①**：**不是[派生表示](#ul-derived-rendering--派生表示--derived-rendering)**——派生表示是转换件为同一份内容做的另一种模态，挂在原块上；媒体切片是切出来的一部分，是一个独立的媒体对象
- **别混 ②**：**不是[请求版本](#ul-request-version--请求版本--request-version)**——请求版本是整份图片缩小的一版；媒体切片是原内容的一段
- **注意**：区间是它的属性，由切它的一方写下；人发来的内容不是媒体切片

### UL-media-note · 媒体说明 · Media Note

> **中**：**一次模型请求里代替一块工具交回的媒体的一行文字：指出它是什么，说明这个模型为什么没拿到它。**
> 原因有三种：这个模型收不了它的[模态](#ul-modality--模态--modality)、它也没有这个模型收得了的表示；或者它是一份[媒体切片](#ul-media-slice--媒体切片--media-slice)，会话压缩之后模型已经回应过它；或者它是工具交回的一段声音，有证据表明模型已经听过它。是媒体切片时，这行文字还指出它切自哪个媒体对象、哪一段，并说明可以再读；是听过的声音时，这行文字保留它的内容引用，并说明点名这个引用就能再听。
> 每次组装时从块现算，不另存，不进会话日志。
>
> **EN**: **One line of text that stands for one piece of tool-returned media in one model request:
> it says what the media is and why this model did not get it.** There are three reasons. The
> model does not take the media's modality and the media has no representation that the model
> takes. Or the media is a media slice, the session was compacted, and the model already answered
> after the slice. Or the media is a sound that a tool returned, and evidence shows that the model
> already heard it. For a media slice, the line also names the media object and the interval the
> slice was cut from, and says that it can be read again. For a sound already heard, the line keeps
> its content reference and says that naming the reference hears it again. Assembly computes the line from the block
> each time. It is not stored and does not go into the session log.

- **形态**：视图
- **出处**：[媒体：agent 拿到的媒体](../../product/media/design.md#agent-拿到的媒体) ·
  [读出来的切片](../../product/media/design.md#读出来的切片)（rev 6） ·
  [模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 17）
- **别混 ①**：**不是[结果卸载](execution-and-outcome.md#ul-result-offloading--结果卸载--result-offloading)的占位**——卸载的占位写进日志、代替原件；媒体说明只在一次请求里，日志里的媒体不动，人在历史里仍看得到它
- **别混 ②**：**人发来的内容不用它**——人发的内容取不到表示时，这次请求如实失败并点名
- **注意 ①**：「工具交回的媒体」包括模型自己产出的媒体：凡不是人发来的，都按它处理
- **注意 ②**：模型刚读完、还没回应的切片不换成说明
- **弃用说法**：~~媒体切片说明~~

### UL-representation-snapshot · 表示快照 · Representation Snapshot

> **中**：**一个带内容引用的块进入会话日志时，写在这一块上的、这份媒体当时的表示**：有哪些[派生表示](#ul-derived-rendering--派生表示--derived-rendering)与 [transcript](#ul-transcript--transcript--transcript)，或者这份内容转不出。
> 人发的随消息受理时写下；工具产出的随结果被采用时写下。**写下之后不变**：转换件后来换了、升级了，已有的消息不重做。
> 请求只从会话日志读它，组装时不另外去问媒体。
>
> **EN**: **The representations that one piece of media had at the moment a block that references it
> entered the session log, written on that block**: which derived renderings and transcript exist,
> or that the content cannot be converted. For media that a person sends, it is written when the
> message is accepted. For media that a tool produces, it is written when the result is adopted.
> **It never changes after it is written.** A later change or upgrade of a converter does not redo
> existing messages. A request reads it only from the session log and does not ask Media again at
> assembly.

- **形态**：属性
- **出处**：[运行感知与一次模型请求 §6](../../product/runtime-context/design.md#6-一次模型请求采用合法完整输入)（rev 19） ·
  [媒体：为它准备别的表示](../../product/media/design.md#为它准备别的表示)（rev 6）
- **别混**：**不是[上下文快照提醒](#ul-context-snapshot-reminder--上下文快照提醒--context-snapshot-reminder)**——那是 runtime context 块的完整值，写成一条提醒
- **注意**：它的形状归 [Common 规格的内容块](../../../../packages/common/SPEC.md#内容块)

### UL-request-version · 请求版本 · Request Version

> **中**：**同一种[模态](#ul-modality--模态--modality)下，为一个模型的限额从原件做出的一份适配版**，例如把超过模型大小限制的图片缩小。
> 它仍算原件这一级，不算[派生表示](#ul-derived-rendering--派生表示--derived-rendering)。它可以从原件按同样的限额重新做出，不是另一份事实。
>
> **EN**: **A version adapted from the original for the limits of one model, in the same
> modality**, for example a smaller copy of an image that is over the model's size limit. It still
> counts as the original level, not as a derived rendering. It can be made again from the original
> for the same limits, and it is not a separate fact.

- **形态**：视图
- **出处**：[媒体：模型读哪一份](../../product/media/design.md#模型读哪一份)（rev 6）
- **别混**：**不是[资产版本](capabilities-and-composition.md#ul-asset-version--资产版本--asset-version)**——那是资产一次发布定下的内容
- **注意**：消息上标出模型这一次读的是哪一份时，读请求版本标为「缩小的图」

### UL-block-annotation · 块标注 · Block Annotation

> **中**：**每个[内容块](#ul-content-block--内容块--content-block)上的两个标注：给人看吗、给模型看吗。**
> **两个互不决定**，四种组合都成立。**标注在块上，不在消息上**——
> 因为**同一条消息里，各个块的去向可能不同**。
> **它只说「取不取」，不说「长什么样」。**
>
> **EN**: **Two marks on every content block: is this for people, is this for the
> model.** **They are independent** — all four combinations occur. **The marks sit on
> the block, not on the message**, because **blocks within one message may go different
> ways**. They say **whether to take it, never how to present it**.

- **形态**：属性
- **出处**：[PF-009 §4 每个块带两个标注](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#每个块带两个标注给人看吗给模型看吗)（rev 9）
- **注意 ①**：**这是那一侧的中枢机制**——两份组装都是拿它从同一份日志里筛
- **注意 ②**：**四种组合各有实例**：绝大多数两边都给；
  工具执行过程**只给人**；给模型的设定**只给模型**；
  **没长完的工具调用两边都不给**——**留在[会话日志](#ul-session-log--会话日志--session-log)里备查**
- **注意 ③**：**它是[压缩](#ul-context-compaction--上下文压缩--context-compaction)能成立的前提**——
  **压缩要先知道哪些块是给谁的，才谈得上压谁、留谁**。
  **但压缩不翻这一位**：它另带一份[保留名单](#ul-retained-set--保留名单--retained-set)，
  块标注和最近一条[压缩记录](#ul-compaction-record--压缩记录--compaction-record)合起来才算得出此刻模型看到什么

### UL-incremental-arrival · 增量到达 · Incremental Arrival

> **中**：**一条消息是分次到达的。**追加片段地一点点长出来的只有四样——
> **文本 · 思考 · 工具调用的参数 · 语音**；其余的**要么没有，要么整个有**——
> 但整个交出来可以不止一次：一个整体替换的块每次填给整个新内容，图、文件也能这样刷新。
> 两条硬性质：**半条消息不是消息**；**组装出来的，必须与一次性拿到的一模一样**。
>
> **EN**: **A message arrives in instalments.** Only four things grow piece by piece by
> appending — **text, thinking, tool-call arguments, and voice**; everything else is
> **either absent or present whole** — though "whole" may be handed over more than once:
> a replace-mode block takes a complete new content on every fill, so an image or a file
> can be refreshed that way too. Two hard properties: **half a message is not a message**,
> and **what is assembled from the instalments must be identical to what would have
> arrived in one piece**.

- **形态**：过程
- **出处**：[PF-009 §5.5](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#55-一条消息是分次到达的) · [§5.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#56-流断在半路)（rev 9）
- **注意 ①**：**流断在半路有四种收场。**其中**没收齐参数的工具调用块**
  **记下来，但两边都不给看**——**参数收齐了才算数**，
  拿半截参数去调用，**比什么都不做危险得多**
- **注意 ②**：**中断这件事本身要让 agent 知道**
- **注意 ③**：**用户看见了的，[会话日志](#ul-session-log--会话日志--session-log)里必须有**
- **注意 ④**：**「填」有两种模式**——说事的**追加片段**，说状态的**整体替换**（封口时是最后那一次填的内容）；
  **说明给在开块那一下**，此后这一块怎么填就定了。
  **[工具执行的帧走的也是这一套](execution-and-outcome.md#ul-execution-frame--执行帧--execution-frame)**
- **注意 ⑤**：收尾之前拼到一半的那份是[在途状态](#ul-in-flight-arrival--在途状态--in-flight-arrival)，不是消息、不进日志
- **注意 ⑥**：**一段一段到的只有两路：模型的回复、工具的帧**——
  [用户说的话整条到达](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#本版的语音是普通的输入与输出不是全双工)，语音也一样

### UL-in-flight-arrival · 在途状态 · In-Flight Arrival

> **中**：**一次[模型调用](execution-and-outcome.md#ul-model-call--一次模型调用--model-call)或一次
> [工具执行](execution-and-outcome.md#ul-tool-execution--工具执行--tool-execution)身上的一项属性**：
> 它那条正在[分次到达](#ul-incremental-arrival--增量到达--incremental-arrival)的消息，**在收尾之前已经到了的全部内容**——
> 已封口的块、开着的追加片段块里已经到了的片段、开着的整体替换块最后一次填进去的内容。**由运行时持有，不进[会话日志](#ul-session-log--会话日志--session-log)，也不是一条消息**；
> 中途重进的观察者先拿它再续收增量；收尾时那条消息一次落盘，它随之作废；运行时失去连续性它就没了。
>
> **EN**: An attribute of one **model call** or one **tool execution**: **everything that
> has arrived so far** of the message that is arriving in instalments, before it is closed
> out — the blocks already closed, the fragments already received in any open append-mode
> block, and the latest fill of any open replace-mode block. **Held by the runtime, never
> written to the session log, and not itself a message**; an observer joining mid-way reads
> it first and then continues with the increments; when the message is closed out and
> written once, this state is discarded, and it is lost whenever the runtime loses continuity.

- **形态**：属性
- **出处**：[PF-009 §9.2 收尾之前，拼到一半的那份是在途状态](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#收尾之前拼到一半的那份是在途状态不是日志不是消息)（rev 9）
- **别混 ①**：**不是[会话日志投影](#ul-session-log-projection--会话日志投影--session-log-projection)**——投影从日志算出来，这一份日志里根本没有
- **别混 ②**：**「这次模型调用已经开口了」不在这里**——那是[调用账目](execution-and-outcome.md#ul-call-account--调用账目--call-account)里的一笔，落日志；**在途的只是内容**
- **注意 ①**：它丢了不靠恢复：那正是「停了就不重来」的情形，收场另行追补
- **注意 ②**：**它只带内容，不带此前被砍过什么**——砍了多少、为什么砍，收尾时一并交代

### UL-arrival-grammar · 到达语法 · Arrival Grammar

> **中**：**一条消息分次到达时必须守的那套先后**：开一个块，同时说明这块怎么填（追加片段 / 整体替换）→ 往里填 →
> 封上这个块，交出完整的一块 → ……→ 记一次账 → 收尾。
> 三条硬性质：**封口时交出的是完整的那一块**；**一条流必须有结局**；**账只记一次**。
> 模型的回复与工具的[执行帧](execution-and-outcome.md#ul-execution-frame--执行帧--execution-frame)走的是同一套。
>
> **EN**: **The order a message arriving in instalments must keep**: open a block, stating how it
> will be filled (append fragments / replace whole) → fill it → close it, handing over the complete
> block → … → record the account once → close out. Three hard properties: **closing a block hands over
> the whole block**; **every stream must have an ending**; **the account is recorded exactly once**. A
> model reply and a tool's execution frames follow the same grammar.

- **形态**：规则
- **出处**：[PF-009 §5.5 到达的过程有它自己的语法](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#到达的过程有它自己的语法) ·
  [「填」有两种模式](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#填有两种模式开块的时候说明是哪一种)（rev 9） ·
  [PF-006 §4 发帧](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#发帧)（rev 24）
- **别混**：与[增量到达](#ul-incremental-arrival--增量到达--incremental-arrival)——那一条说「一条消息是分次到达的」这件事，**这一条说那件事必须按什么先后走**
- **注意**：**两种填法只管「填」这一步**，开块、封口、记账、收尾一样不少；取代只发生在一个块里，不跨块

### UL-arrival-assembly · 到达装配 · Arrival Assembly

> **中**：**把一条正在分次到达的消息的增量，照[到达语法](#ul-arrival-grammar--到达语法--arrival-grammar)拼起来的那件事**——
> 每封一个块拼成完整的一块，收尾时拼成完整的一条消息落盘。拼到一半的那份就是[在途状态](#ul-in-flight-arrival--在途状态--in-flight-arrival)，由运行时持有。
> **拼出来的必须与一次性拿到的一模一样**；消费的一方可以自己再拼，但不必——封口交出的已经是完整的一块。
>
> **EN**: **Putting together the increments of a message that is arriving in instalments, following
> the arrival grammar** — into a complete block each time one is closed, and into one complete message,
> written once, at close-out. The half-assembled state is the in-flight arrival, held by the runtime.
> **The result must be identical to what would have arrived in one piece**; a consumer may assemble
> again for itself but need not, since each closed block is already handed over whole.

- **形态**：过程
- **出处**：[PF-009 §5.5 到达的过程有它自己的语法](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#到达的过程有它自己的语法) ·
  [组装出来的，必须与一次性拿到的一模一样](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#组装出来的必须与一次性拿到的一模一样) ·
  [§9.2 收尾之前，拼到一半的那份是在途状态](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#收尾之前拼到一半的那份是在途状态不是日志不是消息)（rev 9）
- **⚠️ 别混**：**不是 [Agent 装配](agent-runtime-loop.md#ul-agent-assembly--agent-装配--agent-assembly)**（把定义求值成一份清单），**也不是[上下文组装](#ul-context-assembly--上下文组装--context-assembly)**（从日志拼出给某一方看的那份）。
  **PF-009 §5.5 那一节标题里的「组装」指的是它**，不是上下文组装（[C-29](../conflicts.md#现有冲突)）
- **弃用**：~~「流装配器」~~、~~「装配器」~~——指做这件事的那一方，与 Agent 装配字面相撞；这里只立这件事本身

### UL-increment-throttling · 增量节流 · Increment Throttling

> **中**：**对分次到达的增量的节制**：可以把相邻的增量合并，**不许默默丢弃**；砍了多少、为什么砍，都要让人看得出来。
> 对模型的回复与对工具的执行帧是同一条。
>
> **EN**: **Restraint on increments arriving in instalments**: adjacent increments may be merged,
> **never silently dropped**; how much was cut and why must be visible. The same rule covers model
> replies and tool execution frames.

- **形态**：规则
- **出处**：[PF-009 §6.16 砍了要说，不许默默丢](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#616-砍了要说不许默默丢) ·
  [§5.8 帧多了要节流](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#帧多了要节流规则就是-616-那一条)（rev 9）
- **注意**：[在途状态](#ul-in-flight-arrival--在途状态--in-flight-arrival)**只带内容，不带此前被砍过什么**——砍了多少、为什么砍，收尾时一并交代
- **别混**：**裸写「节流」不作数**——上游的限流、网络的流控都叫这个词，与这里无关

### UL-todo-item · 待办条目 · Todo Item

> **中**：**agent 记给自己看的一条待办。**它**有自己的身份**——在一条
> [工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)内分得出这一条与那一条，
> 否则「去掉」与「标成做完」都指不准。它**归一条工作线，不跨工作线继承**；
> [接续交接](agent-runtime-loop.md#ul-continuity-handoff--接续交接--continuity-handoff)之后还是原来那一条；
> **做完了还留着，不做了才去掉**——两者必须分得出。
> **加一条不会让系统去做它。**
>
> **EN**: **One item of outstanding work an agent notes down for itself.** It **has an
> identity of its own** — within one work thread one item is tellable from another, or
> neither removing nor completing it could point straight. It **belongs to one
> work thread and carries over to no other**; after a continuity handoff it is still the same item; **completing it leaves it on the list, dropping it
> takes it off** — the two must stay distinguishable. **Adding one never makes the system
> go and do it.**

- **形态**：对象
- **出处**：[官方工具：`TodoItems()`](../../product/official-tools/design.md#tool-todo)（rev 39）·
  [PF-015 §5.6 第 13 项](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#56-十四项-meta-runtime-context)（rev 21）
- **别混**：**与「目标」不是一回事**——目标另有完成的判定，
  [官方工具：明写它不装在这扇门后面，而设计链里还没有它的家](../../product/official-tools/design.md#tool-todo)
- **⚠️ 注意 ①**：**它是给 agent 自己看的，不是给系统执行的**——
  **一份条目清单，不是一份计划文档**
- **注意 ②**：**未完成的那些是一项
  [meta runtime context](scope-and-resolution.md#ul-meta-runtime-context--元-runtime-context--meta-runtime-context)**（第 13 项）
- **注意 ③**：**写是逐条的，不是整份覆盖**——失手的代价不同：
  错一条只错一条，**整份覆盖会连带改写或丢掉其余几条，而且不容易发现**

### UL-body-chunk · 正文分片 · Body Chunk

> **中**：**一份大内容为了让每条存储命令的字节与内容大小无关而切成的一片。**
> 各片分一次或几次提交写进存储。引用这份内容的记录，在它的全部分片都已在存储里的那一次提交里才写下，所以已提交的记录引用的内容总是完整的。
> 一片的身份是它所属的内容加序号；按内容共用的分片，身份是它自己的内容摘要。
> 还没有记录引用的分片不长期留着，由它所在领域的清扫删掉。
>
> **EN**: **One piece of a large content, cut so that the size of each storage command does not
> depend on the size of the content.** The pieces go into the store in one or more commits. The
> record that refers to the content is written only in the commit in which all its pieces are
> already in the store, so a committed record always refers to complete content. A piece is
> identified by the content it belongs to plus a sequence number. A piece shared by content is
> identified by its own content digest. Pieces that no record refers to yet do not stay for long:
> the owning domain's sweep deletes them.

- **形态**：对象
- **出处**：[Model 规格：受理与调用身份](../../../../packages/model/SPEC.md#受理与调用身份) · [不变式 MD-18](../../../../packages/model/SPEC.md#不变式)；[跨系统技术约定「存一次，寿命跟着用途」](../../../../docs/architecture/cross-cutting-concepts.md#存一次寿命跟着用途)（PanQiWei 2026-12-17 认可设计）
- **别混 ①**：**不是[内容块](#ul-content-block--内容块--content-block)**——内容块是消息里按含义分的块；正文分片按字节切，一片可能只是一个内容块的一段
- **别混 ②**：**不是[媒体切片](#ul-media-slice--媒体切片--media-slice)**——那是按一段时间切出来的另一个媒体对象；也不是分布式存储按键把数据分到不同位置的那种分片
- **别混 ③**：**不是媒体上传的分片**——那是客户端经协议逐段交来的一段，大小由入口的消息体上限定；正文分片是一个领域写自己存储时切的一片
- **弃用**：~~正文块~~——Model 规格对请求正文分片的旧叫法；裸写「块」与内容块撞，见 [C-100](../conflicts.md#c-100大内容切成的一片叫什么)

## 拿去用的那两份

### UL-context-assembly · 上下文组装 · Context Assembly

> **中**：**从[会话日志](#ul-session-log--会话日志--session-log)里取出一部分，拼成一份给某一方看的上下文。**
> **两侧各有一份，地位相同。**
> **组装不写日志——它只读；同一份日志组装十次，结果一样。**
>
> **EN**: **Taking part of the session log and composing it into a context for one
> audience.** **There is one for each side, and neither outranks the other.**
> **Assembly does not write to the log — it only reads; ten assemblies of the same log
> give the same result.**

- **形态**：过程
- **出处**：[PF-010 §4 组装](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#组装) · [§6.1](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#61-组装只读日志不写日志)（rev 8）
- **别混**：**裸写「上下文」不作数**——它另有[运行时 context](scope-and-resolution.md#ul-runtime-context--运行时-context--runtime-context) 与
  `Cordis Context` 两个所指，[已记为冲突](../conflicts.md#现有冲突)
- **注意**：**两侧形状不一样，根子是「人有记忆，模型没有」**
- **注意 ②**：**给模型那一份开头的[系统提示词](#ul-system-prompt--系统提示词--system-prompt)不是从日志里取的**——
  它不落日志，[每次组装时按装配时定下的成分现算](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#57-一份会话日志两种组装)；从日志里取的是其余部分

### UL-user-facing-context · 给用户看的上下文 · User-Facing Context

> **中**：组装给人的那一份。**两个动作，方向相反、锚点不同**：
>
> | | **往回要历史** | **一直收着新的** |
> |---|---|---|
> | 方向 | 往更早 | 往更新 |
> | 谁发起 | **用户这边要** | **不用要**，有新的自己就到 |
> | 锚在哪 | **当前已拿到的最早那一条** | 当前已拿到的最新那一条 |
> | 拿到之后 | **接在前面**（prepend） | 接在后面 |
>
> **切进一个会话时永远是先拿一段最近的，不是全量。**
>
> **EN**: The side assembled for people. **Two actions, opposite in direction and
> anchored differently**: reaching **back** for history (requested by the user, anchored
> at the earliest entry already held, prepended on arrival), and **receiving** what is
> new (unrequested, appended). **Entering a session always loads a recent stretch
> first, never everything.**

- **形态**：视图
- **出处**：[PF-010 §4 给用户那一侧](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#给用户那一侧两个动作方向相反) · [§6.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#66-给用户那一侧往回要与往后收是两个动作)（rev 8）
- **⚠️ 注意**：**用户往上翻不是「再来一次刚才那个动作」**——
  那一次锚在「最近」，这一次锚在**当前已加载的最早点位**，**再往前多取一段接上去**。
  **锚点不同，所以是两回事**

### UL-model-facing-context · 给模型看的上下文 · Model-Facing Context

> **中**：组装给模型的那一份，**分两块、分别组装**：
>
> | 块 | 是什么 | 什么时候变 |
> |---|---|---|
> | **[系统提示词](#ul-system-prompt--系统提示词--system-prompt)** | 你是谁、你有什么能用 | **按当前合法输入逐请求生成，压缩不改写** |
> | **会话上下文** | 这场对话到目前为止 | **每一轮都在长** |
>
> **只有第二块压得动。**
>
> **EN**: The side assembled for the model, **composed as two blocks, separately**: the
> **system prompt** (who you are, what you have — **assembled per request from current lawful inputs**) and the **conversation context** (the exchange so far — **growing every
> turn**). **Only the second can be compacted.**

- **形态**：视图
- **出处**：[PF-010 §4 给模型那一侧](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#给模型那一侧两块分别组装) · [§5.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#53-给模型的那一份两块各自的名字里就写着要求)（rev 8）
- **⚠️ 注意 ①**：**混成一块，就会长出「把系统提示词也收走一段」这种东西**——
  **那等于把 agent 的身份和能力清单压没了**
- **注意 ②**：**[五条要求](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#54-组装必须满足的五条要求)**：
  [尽可能最大化前缀一致](#ul-prefix-consistency--前缀一致--prefix-consistency) ·
  **成分必须是明确标了给模型读的**（**默认拒绝**）·
  **有[压缩记录](#ul-compaction-record--压缩记录--compaction-record)时边界由它定** ·
  **先落盘再组装** ·
  **输入里必须有当下生效的那份[模型档案](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#模型档案)**
- **注意 ③**：**没有明确标了「给模型读」的，不进这一份**——**默认是拒绝，不是放行**

### UL-system-prompt · 系统提示词 · System Prompt

> **中**：[给模型看的上下文](#ul-model-facing-context--给模型看的上下文--model-facing-context)里的第一块：
> **你是谁、你有什么能用。**它的组合规则在[装配](agent-runtime-loop.md#ul-agent-assembly--agent-装配--agent-assembly)时确定，能力描述与 schema 取当前合法采用数据，
> 但**每次请求时才组装出来**；**按当前合法输入逐请求生成，压缩不改写**。**压缩碰不到它。**
> **它不落[会话日志](#ul-session-log--会话日志--session-log)**；**本版只含文本**。
>
> **EN**: The first of the two blocks: **who you are and what you have to work with**.
> Composition rules are captured at assembly; capability data is adopted per request and **the text is composed at request time**. **Compaction
> cannot touch it.** **It is never written to the session log**, and **in this version it
> holds text only**.

- **形态**：视图
- **出处**：[PF-010 §4 给模型那一侧](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#给模型那一侧两块分别组装)（rev 8）·
  [PF-004 §5.4](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#54-为什么系统提示词必须落在第三列)（rev 20）
- **注意**：走遍所有[官方工具](capabilities-and-composition.md#ul-official-tool--官方工具--official-tool)，
  取用动作本身不改写它；另行发生的合法能力数据更新可改变后续请求，不要求更换 Agent runtime

### UL-prefix-consistency · 前缀一致 · Prefix Consistency

> **中**：这一次组装出来的上下文，**开头那一段与上一次逐字相同**。
> **产品要求是「尽可能最大化」它**，而它同时**也是给[压缩](#ul-context-compaction--上下文压缩--context-compaction)的要求之一**。
>
> **EN**: The opening stretch of this assembly being **byte-for-byte what it was last
> time**. The product requirement is to **maximise it as far as possible** — and it is
> **equally a requirement on compaction**.

- **形态**：规则
- **出处**：[PF-010 §5.4 要求一](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#要求一尽可能最大化前缀一致) · [§6.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#63-前缀尽量与上一次逐字相同)（rev 8）
- **注意**：**它与「保信息」「降长度」两两相冲**，见[压缩的三个联合目标](#ul-context-compaction--上下文压缩--context-compaction)

### UL-request-context · 请求 context · Request Context

> **中**：一次模型请求输入的**派生计算与装入保证**。输入全是别人拥有的事实：历史读取依据、工具定义与绑定、模型档案与限制、[提示词贡献](#ul-prompt-contribution--提示词贡献--prompt-contribution)、当前条件。输出是一份[请求候选](#ul-request-candidate--请求候选--request-candidate)和一个[装入裁定](#ul-fit-verdict--装入裁定--fit-verdict)。它不拥有事实，不发请求，不固定采用，不写历史。
>
> **EN**: The **derived computation and fit guarantee** for the input of one model request. Every input is a fact someone else owns: the evidence for reading history, tool definitions and bindings, the model profile and its limits, prompt contributions, and current conditions. The output is one request candidate and one fit verdict. It owns no fact, sends no request, fixes no adoption and writes no history.

- **形态**：总称
- **出处**：[运行感知与一次模型请求 §6.1](../../product/runtime-context/design.md#61-request-context-的派生计算)（rev 19）
- **别混 ①**：不是 [runtime context](scope-and-resolution.md#ul-runtime-context--运行时-context--runtime-context)——那是被读的块，这是读了之后算出请求的那一步。两者同在一个产品 topic，**正文里不再用「Context」泛指两者**
- **别混 ②**：不是[上下文组装](#ul-context-assembly--上下文组装--context-assembly)这个过程本身——组装是它做的事之一；它还裁装不装得下、给覆盖证据
- **注意**：中文名沿「运行时 context」的写法，`context` 不译

### UL-request-candidate · 请求候选 · Request Candidate

> **中**：Request Context 对一组组装输入算出的那份可以交给模型的输入：系统提示词、工具声明、历史投影、提醒与表示决定都已就位，并带着[覆盖证据](#ul-coverage-evidence--覆盖证据--coverage-evidence)。它的身份是候选编号加输入摘要；同一组输入再算一次给的是同一份候选。它活到被协调者固定成请求、被新候选取代或被丢弃。
>
> **EN**: The model input Request Context computes from one set of assembly inputs: system prompt, tool declarations, history projection, reminders and representation choices are in place, and coverage evidence travels with it. Its identity is the candidate id plus the input digest. Computing the same inputs again yields the same candidate. It lives until the coordinator fixes it as a request, a new candidate replaces it, or it is discarded.

- **形态**：对象
- **出处**：[运行感知与一次模型请求 §6.1](../../product/runtime-context/design.md#61-request-context-的派生计算)（rev 19）
- **别混**：不是固定下来的最终请求。固定与记录归协调者；候选装得下才成立，装不下的不是候选

### UL-coverage-evidence · 覆盖证据 · Coverage Evidence

> **中**：随[请求候选](#ul-request-candidate--请求候选--request-candidate)一起给出、逐项记录这次用了哪些输入及其修订的那份清单：历史范围、有效压缩记录、提示词各段来源、档案与参数、工具声明摘要、表示决定摘要、预算报告摘要、前缀为什么变化。它让「历史投影」与「模型实际看到的」可以对账。
>
> **EN**: The list given with a request candidate that records, item by item, which inputs and revisions this assembly used: the history range, the effective compaction records, the source of each prompt section, the profile and parameters, a digest of tool declarations, a digest of representation choices, a digest of the budget report, and why the prefix changed. It makes the history projection and what the model actually saw reconcilable.

- **形态**：属性
- **出处**：[运行感知与一次模型请求 §6.1](../../product/runtime-context/design.md#61-request-context-的派生计算)（rev 19）
- **别混**：不是[压缩覆盖范围](#ul-compacted-range--压缩覆盖范围--compacted-range)。覆盖范围记一次压缩摘要了哪段历史；覆盖证据记一次组装读了哪些输入

### UL-fit-verdict · 装入裁定 · Fit Verdict

> **中**：Request Context 对一份候选输入与模型限制比较后的结论，四选一：装得下、固定部分超限、需要压缩、限额未知。限额未知**不是失败**，候选照常成立，由发送方按真实能力再判。
>
> **EN**: The conclusion Request Context reaches after comparing a candidate input with the model's limits, one of four: fits, fixed part over the limit, needs compaction, or limit unknown. Limit unknown is **not a failure**. The candidate stands and the sender judges against real capability.

- **形态**：状态
- **出处**：[运行感知与一次模型请求 §6.1](../../product/runtime-context/design.md#61-request-context-的派生计算)（rev 19）
- **注意**：阈值比较与取整在这里做；计量数字由模型侧报告

### UL-representation-choice · 表示决定 · Representation Choice

> **中**：对候选里每个内容块，按实际收件模型的能力做出的选择，依次试：用原件，用[派生表示](#ul-derived-rendering--派生表示--derived-rendering)，用 [transcript](#ul-transcript--transcript--transcript)。
> 模型的能力是档案的输入模态加原生读得了的文件类型；原件可以是一份[请求版本](#ul-request-version--请求版本--request-version)。
> 带内容引用的块有哪些表示，读自块上的[表示快照](#ul-representation-snapshot--表示快照--representation-snapshot)，组装时不另外去问媒体。
> 工具交回的块多一样：前三样都取不到时用[媒体说明](#ul-media-note--媒体说明--media-note)，所以工具交回的块总取得到；[媒体切片](#ul-media-slice--媒体切片--media-slice)在会话压缩之后模型已经回应过它时，也用媒体说明。
> 人发来的块三样都取不到时，这份候选不能用，并点名是哪一块，不跳过它。它带证据，随候选存在，不读字节。
>
> **EN**: The choice made for each content block in a candidate from the receiving model's
> capability, tried in order: the original, a derived rendering, the transcript. The model's
> capability is the profile's input modalities plus the file types it reads natively. The original
> can be a request version. For a block that carries a content reference, the available
> representations come from the representation snapshot on the block. Assembly does not ask Media
> again. A block that a tool returned has a fourth option: when none of the three fits, the media
> note is used, so such a block always has a choice. A media slice also gets the media note when
> the session was compacted and the model already answered after it. When none of the three fits a
> block that a person sent, the candidate cannot be used, and the choice names the block instead
> of skipping it. The choice carries evidence, lives with the candidate, and
> reads no bytes.

- **形态**：属性
- **出处**：[运行感知与一次模型请求 §6](../../product/runtime-context/design.md#6-一次模型请求采用合法完整输入) ·
  [§6.1](../../product/runtime-context/design.md#61-request-context-的派生计算)（rev 19） ·
  [媒体：模型读哪一份](../../product/media/design.md#模型读哪一份) ·
  [agent 拿到的媒体](../../product/media/design.md#agent-拿到的媒体) ·
  [读出来的切片](../../product/media/design.md#读出来的切片)（rev 6）
- **别混**：不是[块标注](#ul-block-annotation--块标注--block-annotation)。标注说能不能给模型看；表示决定说给模型看哪一种表示

### UL-prompt-contribution · 提示词贡献 · Prompt Contribution

> **中**：一个贡献者登记进[系统提示词](#ul-system-prompt--系统提示词--system-prompt)组装的一条材料，只有两类：**有序段**（一段文本与它的顺序）或**变量**（模板里一个名字的值）。它的身份是名字加作用域；同层重名拒绝，作用域里的遮蔽全局的；它随贡献者的寿命存在。会随请求变化的事实不走它，走 runtime context 块。
>
> **EN**: One item a contributor registers into system-prompt assembly, of exactly two kinds: an **ordered section** (a text and its order) or a **variable** (the value of one template name). Its identity is the name plus the scope. A duplicate name at the same level is rejected, and a scoped contribution shadows a global one. It lives as long as its contributor. Facts that change per request do not go through it. They go through runtime context blocks.

- **形态**：对象
- **出处**：[运行感知与一次模型请求 §6.1](../../product/runtime-context/design.md#61-request-context-的派生计算)（rev 19）
- **别混**：不是[提示词槽位](capabilities-and-composition.md#ul-prompt-slot--提示词槽位--prompt-slot)。槽位是提示词里一个恒定的位置；贡献是填进去的一条材料
- **注意**：它是[拓展贡献](architecture-core-and-extension.md#ul-extension-contribution--拓展贡献--extension-contribution)的一种，放在系统提示词的组装这个拓展点里
- **弃用**：~~「动态事实段」~~——那一类不存在，动态事实走块

### UL-context-snapshot-reminder · 上下文快照提醒 · Context Snapshot Reminder

> **中**：作用域持有者写进会话日志的那条提醒：当前允许模型读的全部 runtime context 块的完整值。模型在当前这段历史里还没有被告知时写：会话的第一次模型请求之前，压缩之后的第一次模型请求之前，以及持有者丢了「已经告知到哪里」的记录之后。写入之后位置不变。
>
> **EN**: The reminder the scope holder writes into the session log: the complete values of every runtime context block the model may read. It is written when the model has not yet been told in the current stretch of history: before the first model request of the session, before the first model request after a compaction, and after the holder lost its record of what was already told. Its position does not change after it is written.

- **形态**：视图
- **出处**：[运行感知与一次模型请求 §5.1](../../product/runtime-context/design.md#51-快照与变化都写进历史)（rev 19）
- **别混**：不是变化提醒。快照说全部块的当前值；变化提醒由[变化材料](scope-and-resolution.md#ul-change-material--变化材料--change-material)生成，只说一块从什么变成什么。两者都追加进历史
- **弃用**：~~「快照锚点」~~、~~「尾部易变提醒」~~——提醒只经会话日志到达模型，请求里没有历史之外的位置

## 压缩

### UL-context-compaction · 上下文压缩 · Context Compaction

> **中**：把[给模型看的上下文](#ul-model-facing-context--给模型看的上下文--model-facing-context)的**会话那一块**变小。
> 它**在三个联合目标之间取平衡**：**保前缀 · 保信息 · 降长度**——
> **三者两两相冲，押住任意两个，第三个必然吃亏**，所以**不存在「最优的压缩」**。
>
> **一次压缩做三件事，交出同一条[压缩记录](#ul-compaction-record--压缩记录--compaction-record)：**
> 定下一段[压缩覆盖范围](#ul-compacted-range--压缩覆盖范围--compacted-range)，
> 为这段范围**生成一段摘要**，并从范围里点名一份[保留名单](#ul-retained-set--保留名单--retained-set)。
> **它不能做三件事**：从持久化的记录中擦除一条消息；把上一次模型请求之后新来的消息放进覆盖范围而不保留；把还在等的工作的占位摘要掉。
>
> **EN**: Shrinking the conversation block of the model-facing context. It **balances
> three joint goals: preserving the prefix, preserving information, and reducing length.
> They conflict pairwise**. Hold any two and the third suffers, so **there is no optimal
> compaction**. One compaction fixes a compacted range, summarises that range, and names a
> retained set inside it. All three travel in **one compaction record**. It **may not**
> erase any message from the durable record. It may not cover a message that arrived after
> the last model request without retaining it. It may not summarise away the placeholder
> of a card still unanswered or of a call whose outcome is still being waited for.

- **形态**：过程
- **出处**：[PF-010 §5.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-010-context-management-and-assembly/design.md#56-压缩是一个闭包它的调子是三个联合目标)（rev 8） ·
  [运行感知与一次模型请求 §7](../../product/runtime-context/design.md#7-压缩保留历史与未完工作) ·
  [RC-J07](../../product/runtime-context/design.md#rc-j07-长期工作接近窗口限制保留未完事项再继续)（rev 19）
- **⚠️ 注意 ①**：**它不回头去翻[块上那一位](#ul-block-annotation--块标注--block-annotation)。**
  那一位由产生这个块的人在落盘那一刻写下，**之后不再变**。
  压缩之后模型看到什么，由块标注和最近一条压缩记录共同算出，见[压缩记录](#ul-compaction-record--压缩记录--compaction-record)
- **注意 ②**：**「不给模型看」不等于「可以删」。**
  被摘要的消息对模型只剩摘要，**但它对人、对排查、对回溯一直都在**。
  **[会话日志 append only](#ul-session-log--会话日志--session-log) 这条，压缩不是例外**
- **注意 ③**：**模型还没看过的东西不能先替它压掉。**上界是「**上一次模型请求**」，**不是「现在」**。
  这类消息要么进保留名单，要么留在覆盖范围之后。
  **下界不是死的**：已有的摘要可以被再次收走
- **注意 ④**：**还在等的工作，占位不许被摘要**：没答完的卡片，有节点在等结局的调用。
  它们的占位要么进保留名单，要么留在覆盖范围之后。转了后台、没有节点在等的执行不在此列，它的占位就是它的应答，可以摘要；
  没结束的那几项由[会话贡献块](scope-and-resolution.md#ul-contributed-session-block--会话贡献块--contributed-session-block)在压缩之后重新告诉模型
- **注意 ⑤**：**取哪个平衡是策略，不是产品设计的事**
- **注意 ⑥**：可交接的主会话多次压缩后逼近单会话保真上限、这一轮又没有还在等的工作时（转到后台的不算），压缩服务不再追加新的压缩记录，而是建议[接续交接](agent-runtime-loop.md#ul-continuity-handoff--接续交接--continuity-handoff)并交出[接续交接棒](#ul-handoff-baton--接续交接棒--handoff-baton)。交接的次数用完时，服务答放不下并写明原因，不交棒

### UL-compaction-record · 压缩记录 · Compaction Record

> **中**：压缩留下的那条消息（类型名 `CompactionMessage`）：**前面那一段，概括起来是这样。**
> 它的块是摘要，另带[压缩覆盖范围](#ul-compacted-range--压缩覆盖范围--compacted-range)和[保留名单](#ul-retained-set--保留名单--retained-set)。
> 它**追加进日志，前面一个字不动**。
> 有它时，[给模型看的上下文](#ul-model-facing-context--给模型看的上下文--model-facing-context)的会话那一块依次是：
> 保留名单里的消息（按原顺序）、这条压缩记录、排在覆盖范围之后的全部模型可读消息。
>
> **EN**: The message compaction leaves behind (type name `CompactionMessage`): *this is
> what that stretch amounts to*. Its blocks are the summary. It also carries a compacted
> range and a retained set, and it is **appended to the log, changing nothing before it**.
> When present, the conversation block of the model-facing context is the retained messages
> in original order, then this record, then every model-readable message after the
> compacted range.

- **形态**：变体（父：[消息](#ul-message--消息--message)）
- **出处**：[PF-009 §4 CompactionMessage](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-009-context-message-types/design.md#compactionmessage)（rev 9） ·
  [运行感知与一次模型请求 §7](../../product/runtime-context/design.md#7-压缩保留历史与未完工作)（rev 19）
- **⚠️ 注意**：**边界不是一条截断线。**覆盖范围之前仍要原样给模型看的消息，靠保留名单留下，
  所以模型看到的旧消息可能落在压缩记录之前。保留名单以**消息**为单位，在压缩时固定，之后不变
- **弃用**：~~「排除名单」~~（现在用[保留名单](#ul-retained-set--保留名单--retained-set)表达同一次压缩的结果）

### UL-handoff-baton · 接续交接棒 · Handoff Baton

> **中**：压缩服务在建议[接续交接](agent-runtime-loop.md#ul-continuity-handoff--接续交接--continuity-handoff)时交出的那份交接材料：在目标模型预算内汇集用户最近的要求与历来说过的话、改动过什么与什么没做成、停下来的那一步，以及查前面各个会话的检索坐标。它不进入旧会话的模型视图，而是新会话的开篇，从新会话成立起就在；缺省全文搜索不索引它，以免跨代搜索命中交接目录自身。
>
> **EN**: The handoff material returned by the compaction service when it advises a continuity
> handoff. Measured within the target model budget, it consolidates the user's latest requests and
> what the user said before, what was changed or failed, the step where the work stopped, and
> retrieval coordinates into the earlier sessions of the work thread. It does not enter the model view of
> the old session. It is the opening of the new session and is there from the moment that session exists.
> Default full-text search skips it so multi-generation searches hit original records rather than the baton index.

- **形态**：属性
- **出处**：[运行感知与一次模型请求 §7.1](../../product/runtime-context/design.md#71-可替换的上下文压缩服务)（rev 19） ·
  [会话与工作：管理主子关系和自动归档](../../product/sessions-and-work/design.md#管理主子关系和自动归档)（rev 30）
- **别混**：**不是[压缩记录](#ul-compaction-record--压缩记录--compaction-record)**——压缩记录追加在原会话日志里，使原会话同一轮继续；接续交接棒是新会话的开篇，使它从干净窗口起步

### UL-compacted-range · 压缩覆盖范围 · Compacted Range

> **中**：一条压缩记录摘要的那段历史：从会话日志起点开始、在压缩点之前某条条目结束的一个连续区间，用起止两条[记录条目](#ul-record-entry--记录条目--record-entry)的引用表示。
> 范围终点可以早于压缩点前一条，范围之后、压缩点之前的消息照常给模型。
> 范围内没有进保留名单的模型可读消息，之后只以摘要出现。上一条压缩记录和它的保留项落在新范围内。
>
> **EN**: The stretch of history one compaction record summarises: a contiguous interval
> that starts at the beginning of the session log and ends at some entry before the
> compaction point, given by references to its first and last record entries. The range may
> end earlier than the entry just before the compaction point. Messages after the range and
> before the compaction point still reach the model. Model-readable messages in the range that are not
> retained appear afterwards only through the summary. An earlier compaction record and its
> retained messages fall inside the new range.

- **形态**：属性
- **出处**：[运行感知与一次模型请求 §7](../../product/runtime-context/design.md#7-压缩保留历史与未完工作)（rev 19）
- **别混**：与 Request Context 覆盖证据里的 `coverage` 不是一回事。`coverage` 记一次组装读了哪些输入，覆盖范围记一次压缩摘要了哪段历史

### UL-retained-set · 保留名单 · Retained Set

> **中**：一条压缩记录在自己的覆盖范围内点名、仍原样交给模型的消息引用，按原日志顺序排列，在压缩时固定。
> 名单只能引用范围内模型可读的消息，不能引用标注或控制条目。工具调用和它的结果都在范围内时，一起在名单里或一起不在；结果在范围之后时，调用一侧必须在名单里。
>
> **EN**: The message references a compaction record names inside its compacted range, which
> the model still receives verbatim. They keep original log order and are fixed at
> compaction time. The set may reference only model-readable messages inside the range, never
> annotations or control entries. When a tool call and its result are both inside the range,
> they are either both in the set or both out. When the result lies after the range, the call
> must be in the set.

- **形态**：属性
- **出处**：[运行感知与一次模型请求 §7](../../product/runtime-context/design.md#7-压缩保留历史与未完工作) ·
  [RC-J07](../../product/runtime-context/design.md#rc-j07-长期工作接近窗口限制保留未完事项再继续)（rev 19）
- **别混**：与[块标注](#ul-block-annotation--块标注--block-annotation)的「给模型看吗」不是一回事。块标注在块落盘时写下，之后不变；保留名单是压缩记录的属性，不改任何块的标注
- **注意**：上一次模型请求之后新来的输入，与这一轮还在等的工作的占位（转到后台、没有节点在等的不算），是名单的下界：它们在覆盖范围内时必须进名单
- **弃用**：~~「排除名单」~~

### UL-compaction-plan · 压缩计划 · Compaction Plan

> **中**：压缩服务提供者内部用来组织一次压缩的计划，由提供者自己的计划身份识别，规定内部步骤及其上界。它不是 Agent 消费的压缩服务契约；提供者可以不使用计划。
>
> **EN**: A provider-owned plan for one compaction, identified by that provider and defining its internal steps and bounds. It is not the service contract consumed by Agent. A provider need not use a plan.

- **形态**：对象
- **出处**：[运行感知与一次模型请求 §7.1](../../product/runtime-context/design.md#71-压缩计划与步骤)（rev 19）

### UL-compaction-plan-progress · 压缩计划进度 · Compaction Plan Progress

> **中**：采用压缩计划的提供者对该计划执行位置的记录，由提供者保管和恢复，不要求调用该服务的 Agent 保存内部步骤。
>
> **EN**: The execution position of a provider-owned compaction plan. The provider retains and recovers it. Agent does not have to store the service’s internal steps.

- **形态**：属性
- **出处**：[运行感知与一次模型请求 §7.1](../../product/runtime-context/design.md#71-压缩计划与步骤)（rev 19）

### UL-compaction-step-request · 压缩步请求 · Compaction Step Request

> **中**：采用压缩计划的提供者对一个内部步骤的请求，由该计划与步骤序号识别。它不是压缩服务向 Agent 发出的待执行请求。
>
> **EN**: A request for an internal step of a provider-owned compaction plan, identified by the plan and step number. It is not a request for Agent to execute on behalf of the service.

- **形态**：属性
- **出处**：[运行感知与一次模型请求 §7.1](../../product/runtime-context/design.md#71-压缩计划与步骤)（rev 19）

### UL-pruning-step · 修剪步 · Pruning Step

> **中**：压缩提供者内部缩短摘要材料的一步，不调用模型，不改原始历史或模型视图。只有采用修剪的算法才有此步骤。
>
> **EN**: An internal compaction step that shortens material for summarization without calling a model or changing the original history or model view. Only algorithms that use pruning have this step.

- **形态**：状态
- **出处**：[运行感知与一次模型请求 §7.1](../../product/runtime-context/design.md#71-压缩计划与步骤)（rev 19）

### UL-summary-step · 摘要步 · Summary Step

> **中**：压缩提供者内部调用模型生成摘要的一步。提供者拥有这次调用、结果、费用与恢复；它的结果不是主流程回复。
>
> **EN**: An internal compaction step that calls a model to produce a summary. The provider owns the call, result, cost, and recovery. Its result is not a main-loop reply.

- **形态**：状态
- **出处**：[运行感知与一次模型请求 §7.1](../../product/runtime-context/design.md#71-压缩计划与步骤)（rev 19）

### UL-business-calendar · 业务日历 · Business Calendar

> **中**：具有明确适用范围、可被指认与选用的一份日期分类知识，逐日回答工作日、假日等问题，由可追溯的业务日历版本承载。
>
> **EN**: An identifiable and selectable body of date-classification knowledge with a stated applicability scope, supplied through traceable versions to answer questions such as whether a date is a working day or holiday.

- **形态**：对象
- **出处**：[日历：身份与不可变版本](../../product/calendars/design.md#calendar-model)（rev 4）
- **别混**：一个国家可有不同适用范围的日历；美国联邦假日不等于全国统一放假。

### UL-business-calendar-version · 业务日历版本 · Business Calendar Version

> **中**：某份业务日历经过校验发布的一份不可变数据，带可区分的版本、覆盖范围、信息截至时点与权威出处；修订通过新版本表达。
>
> **EN**: An immutable, distinguishable publication of validated business-calendar data, carrying its coverage interval, knowledge-as-of time and authoritative provenance. Corrections are expressed as new versions.

- **形态**：对象
- **出处**：[日历：身份与不可变版本](../../product/calendars/design.md#calendar-model)（rev 4）
- **别混**：覆盖日期与信息截至时点是两个不同维度，更新失败不产生有效的新版本。

## 工程遥测留下的记录

本节的词描述运行状态，供工程人员与运维者诊断。它们不是协作事实，不替代上面的记录条目与会话日志。

### UL-engineering-telemetry · 工程遥测 · Engineering Telemetry

> **中**：**系统为工程诊断留下的运行记录的总称**，包括工程日志、链路与指标。
> 它说明一个部件受理了什么、工作走到哪个阶段、在哪里失败、用了多少时间、丢弃了多少记录，
> 供工程人员与运维者追踪和定位问题。它不承担业务账目、授权依据或恢复事实。
> 普通记录可以被采样或丢弃，丢弃本身要计数并且可见。
>
> **EN**: **The collective name for the run-time records that the system keeps for engineering
> diagnosis**: engineering logs, traces and metrics. They show what a component accepted, which
> stage the work reached, where it failed, how long it took and how many records were dropped.
> Engineers and operators use them to trace and locate faults. Engineering telemetry is not a
> business account, an authorization basis or a recovery fact. An ordinary record can be sampled
> out or dropped, and each drop is counted and visible.

- **形态**：总称
- **出处**：[跨系统技术约定 消息、记录与流](../../../../docs/architecture/cross-cutting-concepts.md#消息记录与流) · [观测与遥测](../../../../docs/architecture/cross-cutting-concepts.md#观测与遥测)；[项目要求 SYS-OBSERVABILITY](../../../../docs/requirements.md#全链路可观测可遥测与日志完备sys-observability)；名词由 chenyize 于 2026-11-05 采用（[#1140 的决定记录](https://github.com/nemori-ai/omne-harness-lite/issues/1140#issuecomment-6663579066)，D01）
- **别混 ①**：**不是面向用户的观察。**[接入的会话观察](../../../../packages/access/SPEC.md#会话观察)（`observe-session`、`observation-frame`）把会话的流式内容交给获准的调用者；工程遥测给工程人员与运维者看，不承载会话正文。本系统里的 observation 只指前者
- **别混 ②**：**不是[会话日志](#ul-session-log--会话日志--session-log)或[记录条目](#ul-record-entry--记录条目--record-entry)。**那两样是协作事实，丢了会影响接续或解释；工程遥测丢了只影响诊断
- **注意**：开启工程遥测不授予外传用户数据的资格。采集不含正文与秘密，导出按接收方再核，见[观测与遥测](../../../../docs/architecture/cross-cutting-concepts.md#观测与遥测)
- **弃用**：~~observation~~、~~「观察」~~（用作这一类记录、它的服务或成员的名字时）

### UL-telemetry-record · 遥测记录 · Telemetry Record

> **中**：**部件交给工程遥测端口的一条记录的总称**，分三种：一条事件、一个指标测量值、一个[遥测段](#ul-telemetry-segment--遥测段--telemetry-segment)的开始或结束。
> 每条记录带一个作用域（某个租户，或系统）和发出它的部件名，可以再带工作、尝试、调用等关联引用。
> 字段只取声明过的枚举、布尔值、有界数与不透明引用。
> 端口对每条记录立即答一次本地准入结果：准入，或带原因的丢弃。准入不是送达。
>
> **EN**: **The collective name for one record that a component hands to the engineering-telemetry
> port.** There are three kinds: an event, a metric measurement, and the start or the end of a
> telemetry segment. Each record carries a scope (one tenant, or the system) and the name of the
> component that emits it. It can also carry references to the work, the attempt and the call. Its
> fields take only declared enum, boolean, bounded-number and opaque-reference values. For each
> record the port returns one local admission result at once: admitted, or dropped with a reason.
> Admission is not delivery.

- **形态**：总称
- **出处**：[跨系统技术约定 观测与遥测](../../../../docs/architecture/cross-cutting-concepts.md#观测与遥测)；[#1140 的决定记录](https://github.com/nemori-ai/omne-harness-lite/issues/1140#issuecomment-6663579066)（chenyize 2026-11-05，D01 的配套词条）；记录形状见审议中的 [RFC-0013 公共契约形状](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0013-engineering-telemetry.md#公共契约形状)（status `review`，未采用）
- **别混**：**不是[记录条目](#ul-record-entry--记录条目--record-entry)。**记录条目为一件发生的事写下、不可变、带效力；遥测记录可以被采样或丢弃，不进状态转移方程，也不替代任何一条记录条目
- **注意 ①**：**单条遥测记录没有系统身份**，系统不单独引用某一条。需要被指认、被链接的是遥测段
- **注意 ②**：**作用域说的是记录的事实属于谁**，不说调用方知不知道租户。属于某个租户工作的记录，拿不到租户就被丢弃并计数；部件自身的事实用系统作用域，写明部件名，不带任何租户标识

### UL-telemetry-segment · 遥测段 · Telemetry Segment

> **中**：**工程遥测里一段有开始、有结束的工作记录。**一次会话操作、一次 Agent pass、一次模型派发各是一段。
> 段有自己的链路身份（trace 与 span），别的段可以经因果链接引用它。段开始之后可以挂事件；
> 结束时可以带结局 `ok`、`failure` 或 `unknown`；超过时限的段被截断并计数。
> 长工作用多个短段，跨等待、恢复和扇出时用链接相连，不让一段保持数日。
>
> **EN**: **A record of one stretch of work with a start and an end in engineering telemetry.** One
> session operation, one Agent pass and one model dispatch are each one segment. A segment has its
> own trace identity (trace and span), and other segments can refer to it through causal links.
> Events can attach to a segment after it starts. When it ends, it can carry the outcome `ok`,
> `failure` or `unknown`. A segment that exceeds its time limit is truncated and counted. Long work
> uses many short segments that are linked across waits, recovery and fan-out. No segment stays
> open for days.

- **形态**：未定
- **出处**：[#1140 的决定记录](https://github.com/nemori-ai/omne-harness-lite/issues/1140#issuecomment-6663579066)（chenyize 2026-11-05，D01 的配套词条）；形状见审议中的 [RFC-0013 公共契约形状](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0013-engineering-telemetry.md#公共契约形状)（status `review`，未采用）；长工作用短段的要求见[跨系统技术约定 观测与遥测](../../../../docs/architecture/cross-cutting-concepts.md#观测与遥测)
- **别混 ①**：**不是[运行](agent-runtime-loop.md#ul-run--运行--run)、[工具执行](execution-and-outcome.md#ul-tool-execution--工具执行--tool-execution)或[一次模型调用](execution-and-outcome.md#ul-model-call--一次模型调用--model-call)本身。**段是对这些工作的一段工程投影，一项工作可以对应几段。段丢了，业务事实不受影响
- **别混 ②**：**段的结局不是业务终态。**`ok` 不证明工作完成，`unknown` 也不改变原工作的结局
- **注意**：Node 提供者可以把段映射为 OTel span。span 是输出端的表示，不是本词的定义
- **待裁决**：它是不是领域对象还没有人裁过，见 [C-73](../conflicts.md#c-73遥测段是不是对象)

## 跨拥有者的诊断读取

本节的词描述从多个拥有者的记录组合出来的只读视图。它们不拥有事实，也不是工程遥测。

### UL-session-diagnostics-projection · 会话诊断投影 · Session Diagnostics Projection

> **中**：**一个会话的只读组合视图，回答这个会话的工作在哪里失败、为什么失败、用了多少时间与用量。**
> 它以[会话日志](#ul-session-log--会话日志--session-log)里的运行与调用登记为骨架，
> 再按调用方的授权读各拥有者公开的只读记录：Agent 给出运行怎样结束，模型与工具给出每次调用实际发生了什么。
> 每次读取时现算，不另存一份，不改变任何状态，不重新执行任何动作。
> 某个来源拒绝、不可用或不支持读取时，视图写一条带来源与原因的缺口，不推断那件事没有发生。
>
> **EN**: **A read-only composed view of one session. It answers where the work of the session
> failed, why it failed, and how much time and usage it took.** The runs and the call
> registrations in the [session log](#ul-session-log--会话日志--session-log) give its frame. The
> view then reads the public read-only records of each owner, under the caller's authorization: the
> Agent tells how a run ended, and the model and the tools tell what happened in each call. The view
> is computed on each read. It keeps no copy, changes no state and repeats no action. When a source
> refuses the read, is unavailable or does not support the read, the view writes a gap with the
> source and the reason. It does not infer that the thing did not happen.

- **形态**：视图
- **出处**：[#1140 的范围变更记录](https://github.com/nemori-ai/omne-harness-lite/issues/1140#issuecomment-6665535851)（chenyize 2026-11-05，A 线）；组合规则见审议中的 [RFC-0013 A 线](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0013-engineering-telemetry.md#a-线会话日志诊断投影)（status `review`，未采用）
- **别混 ①**：**不是[会话日志投影](#ul-session-log-projection--会话日志投影--session-log-projection)。**会话日志投影只从日志算出；本视图还读 Agent、模型与工具各自保管的记录，只用会话日志重算不出它
- **别混 ②**：**不是[工程遥测](#ul-engineering-telemetry--工程遥测--engineering-telemetry)。**工程遥测是运行中留下、可以被丢弃的工程记录；本视图读的是拥有者保管的事实，读不到时写缺口
- **注意**：读取按调用方的租户授权，每个来源各自核资格。一个来源的拒绝只成为缺口，不改变其他来源的结果

### UL-session-observation · 会话观察 · Session Observation

> **中**：**一条[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)的进行中视图，以[公开观察](interaction-and-dispatch.md#ul-public-observation--公开观察--public-observation)的形式送给获准的观察者。**
> 它给出四样：当前是哪一轮，历史到了哪个修订，
> 正在进行的模型调用处在什么阶段，以及这次模型输出的快照与增量。
> 它从日志和模型的公共流现算，不另存；接续交接时观察不断开。已经提交的内容不从它来，从读历史来。
>
> **EN**: **The live view of one work thread, delivered to a permitted observer as a public
> observation.** It gives four things: which run is current, which revision the history has
> reached, which phase the model call in progress is in, and the snapshot and deltas of that model
> output. It is computed from the logs and the public stream of the model, and it keeps no
> copy. A continuity handoff does not interrupt it. Committed content does not come from it. Committed content comes from reading the history.

- **形态**：视图
- **出处**：[RFC-0015「会话观察」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0015-access-dynamic-registration.md#会话观察)（revision 1，PanQiWei 2026-11-12 采用）
- **别混 ①**：不是[会话日志投影](#ul-session-log-projection--会话日志投影--session-log-projection)。
  会话日志投影只从日志算出；会话观察还读模型的公共流，送的是还没提交的那一段。
- **别混 ②**：不是[会话诊断投影](#ul-session-diagnostics-projection--会话诊断投影--session-diagnostics-projection)。
  诊断投影回答一次工作在哪里失败、用了多少；会话观察回答现在正在发生什么。
- **注意**：历史是权威。观察断了重新建立，观察者按修订号判断要不要重新读历史。

### UL-drb-record · DRB 经手记录 · DRB Record

> **中**：一份 [DRB](capabilities-and-composition.md#ul-drb--drb--drb) 留下的一条只追加的记录：谁（人，或 agent 与它所在的会话）、什么时候、做了什么。做了什么是这几类之一：建立、调整、参考新建、经它的一次操作、一次接手、一条反馈、一个会话开始用或不再用它、睡与醒、释放与删除。身份是这份 DRB 加上一个递增的序号；写下就不改。经它的操作只记指向哪一次调用，结局以那次调用为准。
>
> **EN**: One append-only entry that a DRB keeps: who (a person, or an agent and its session), when, and what was done. What was done is one of: creation, adjustment, derivation, one operation through the DRB, one handoff, one piece of feedback, a session starting or stopping its use of the DRB, sleeping and waking, release and deletion. Its identity is the DRB plus an increasing sequence number. Once written, it never changes. An operation entry records only which call it points to; the outcome is whatever that call says.

- **形态**：对象
- **出处**：[DRB：经手记录](../../product/drb/design.md#经手记录)（rev 5）
- **别混 ①**：不是[会话日志](#ul-session-log--会话日志--session-log)。会话日志是一个会话的唯一事实源；DRB 经手记录只说这份 DRB 经手过什么，不复制会话里的内容。
- **别混 ②**：不是当前谁在用它的权威。当前谁在用以会话的所选资源为准；经手记录只答历史。
- **注意**：释放时还没收场的操作各记一条「释放时结局不知道」，之后这份 DRB 的记录不再读进新的结局。

### UL-live-call-opening-view · 通话开场视图 · Live Call Opening View

> **中**：**接通一通[通话](interaction-and-dispatch.md#ul-live-call--通话--live-call)时为 `live` 类型的模型准备的那一份上下文**：
> 这份 Agent 定义的指令（定义写明通话里不带的段除外），加这个会话给模型看的历史；只含文字，照上游自己的数法不超过这个型号的上限；历史装不下时是一段系统算出的短交接加最近的原话。
> 它在接通时算一次，随这通调用的请求固定下来，之后不变；算它不改会话的历史。
>
> **EN**: **The context prepared for the `live` model when a live call connects**: the
> instructions of the agent definition, without the parts the definition says a call leaves out,
> and the session history the model may read. It is text
> only and within the limits of that model; when the history does not fit, a short handover
> that the system computes stands before the most recent words. It is computed once at connection, fixed with the request of that
> call, and does not change afterwards. Computing it does not change the session history.

- **形态**：视图
- **出处**：[运行感知与一次模型请求：6.2 通话的开场视图与通话留下的历史](../../product/runtime-context/design.md#62-通话的开场视图与通话留下的历史)（rev 19）
- **别混**：**不是 `live` 类型的模型自己的上下文**。那是它在通话里的工作副本，会自己丢掉旧的，系统不回读它；会话里的事实只在会话日志里。

### UL-base-file · 底本 · Base File

> **中**：交付一份文件时，它是从哪一份改来的那一份，精确到那一版的字节。系统拿两份来比，看改动是不是都在写明的几处之内。新做的文件没有底本。
>
> **EN**: When a file is handed over, the file it was made from, down to the bytes of that version. The two are compared to see whether every change is where it was meant to be. A file made afresh has none.

- **形态**：属性
- **出处**：[交付时比一遍](../../product/office-files/design.md#compared)（rev 1）
- **别混**：不是媒体里说的原件。原件与转出来的文字是同一份内容的几级表示；底本与交付的那一份是两份内容。照模板做出来的，底本就是那份模板

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)
