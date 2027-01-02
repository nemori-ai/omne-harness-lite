# 交互与派发

**这一卷回答：agent 跟人、跟别的 agent 怎么来往，外面的东西怎么进到一个会话里，
以及人从哪一面碰到这个系统。**

收在这里的是**跨主体的往来**及其产物，以及**那些往来发生在哪一面、以什么形式交出去**。
**跟工具怎么来往**归[执行与收场](execution-and-outcome.md)——那是自己的手脚，不是别的主体；
**那一面背后的事实存在哪一处**归[落地与隔离](grounding-and-isolation.md)。

词条格式与准入判据见 [conventions](../conventions.md)。

## 跟别的 agent

### UL-agent-dispatch · agent 派发 · Agent Dispatch

> **中**：**把一件事交给另一个 agent 去做。**三种模式，**五个维度上取值不同**：
>
> | | **`spawn`** | **`delegate`** | **`handoff`** |
> |---|---|---|---|
> | **是不是独立主会话** | 否 | 否 | **是** |
> | **上下文怎么组装** | **从派发者的会话在派发那一刻[分叉](agent-runtime-loop.md#ul-session-fork--会话分叉--session-fork)，加一段 instruction** | 一段 instruction | 一段 handoff 说明 |
> | **派发工作由谁控制** | 派发者可显式撤回工作 | 派发者可显式撤回工作 | **不能凭派发关系撤回** |
> | **派发动作何时结束** | 进[工具等待态](execution-and-outcome.md#ul-tool-wait-state--工具等待态--tool-wait-state)待[报告](#ul-dispatch-report--派发报告--dispatch-report)或失败 | 同左 | **确认会话建没建起来即结束** |
> | **建出的会话[值守](agent-runtime-loop.md#ul-session-attendance--会话值守--session-attendance)吗** | 无人值守 | 无人值守 | **有人值守** |
>
> **EN**: **Handing a piece of work to another agent.** Three modes, differing on
> five dimensions: whether it is an independent primary session, how its context is
> assembled, who may withdraw the dispatched work, when the dispatching action ends, and
> whether a person attends the session it creates.

- **控制边界**：派发者可显式撤回 spawn／delegate 的工作；父 Run 停止不自动停止子会话执行，报告结束派发而不决定子 Run 终态。只有[承载会话](#ul-carrier-session--承载会话--carrier-session)例外：它那一轮被取消时，它派出去的、还在跑的节点一并停下。
- **形态**：过程
- **出处**：[官方工具：派发有三种模式](../../product/official-tools/design.md#三种派发模式)（rev 39）
- **注意 ①**：**两处分水岭，各自只有一条。**`spawn` 与 `delegate` 只差
  「**它带着什么开始干活**」——**一个带副本加交代，一个只带交代**；
  `spawn`/`delegate` 与 `handoff` 只差
  「**是不是独立主会话**」——**另外三个维度全是这一条的后果**
- **注意 ②**：**`handoff` 撤不回。**这不是缺陷，是它的定义——**一个能被撤回的 `handoff`，那是 `delegate`**
- **注意 ③**：**可以派给外部 harness 的 agent**，但那时**权限继承无从谈起、数据出境、
  监管取决于对方、回来的是外部内容**——因此**必须是一项显式授予的权限**
- **注意 ④**：**「是不是独立主会话」这条分水岭还有另一个侧面——谁产生[子 agent](#ul-subagent--子-agent--subagent)。**
  `spawn`/`delegate` 产生，`handoff` 不产生。**这不是第六个维度**，两者在三种模式上取值一一对应
- **注意 ⑥**：**三种方式是一个命令的参数**：工具 `Agents` 只有一个 `dispatch` 命令，方式写在 `mode` 里。**跟谁能[通信](#ul-inter-agent-communication--agent-间通信--inter-agent-communication)不是派发的维度**——同租户未归档的会话之间都通
- **注意 ⑦**：**派发可以嵌套，深度至多 3**：主会话是第 0 层，第 3 层的会话不能再 `spawn` 或 `delegate`；`handoff` 出的主会话从第 0 层算起
- **注意 ⑩**：`spawn` 与 `delegate` 可以点名，让子会话带上几条[沿用许可](#ul-carried-permission--沿用许可--carried-permission)
- **注意 ⑪**：`spawn` 与 `delegate` 可以要一份[隔离副本](scope-and-resolution.md#ul-isolated-copy--隔离副本--isolated-copy)，不写就不要；要了的，合进源之后这次派发才算完成
- **注意 ⑧**：每次派发留下一条[派发记录](#ul-dispatch-record--派发记录--dispatch-record)，那才是有身份的东西
- **注意 ⑨**：三种方式都可以再指名一个[环定义](capabilities-and-composition.md#ul-loop-definition--环定义--loop-definition)；不指名时建出的会话用那份 Agent 定义缺省的环
- **注意 ⑤**：**`spawn` 的子会话是从派发者的会话[分叉](agent-runtime-loop.md#ul-session-fork--会话分叉--session-fork)出来的**
  （[三种派发模式](../../product/official-tools/design.md#三种派发模式)，rev 15）——
  分叉点之前的对话两边按引用共享，**不复制**；**派发之后父这边发生的事，子看不见**

### UL-subagent · 子 agent · Subagent

> **中**：**会话是当前会话之子会话的那个 agent。**[`spawn` 与 `delegate`](#ul-agent-dispatch--agent-派发--agent-dispatch) 派出去的是它；
> **`handoff` 派出去的不是**（那个有独立主会话身份），**第三方 harness 上的会话也不是**。
> **它的会话不因交回[报告](#ul-dispatch-report--派发报告--dispatch-report)而被归档**——
> 报告终结的是**那次派发**。
>
> **EN**: An agent whose session is a **child session** of the current one. `spawn`
> and `delegate` produce one; `handoff` does not — that one holds an independent
> primary session — and neither does a session on a third-party harness. **Its
> session is not archived when it hands back a report**: the report concludes the
> dispatch, not the session.

- **形态**：属性
- **出处**：[官方工具：三种派发模式](../../product/official-tools/design.md#三种派发模式) ·
  [官方工具：一次报告与后续消息](../../product/official-tools/design.md#一次报告与后续消息)（rev 39）
- **别混 ①**：与「**派发出去的 agent**」不是一回事——**后者含 `handoff`，它不含**。
  [agent 间通信](#ul-inter-agent-communication--agent-间通信--inter-agent-communication)对两者一视同仁
- **别混 ②**：**与 [agent 类型](capabilities-and-composition.md#ul-agent-type--agent-类型--agent-type)不是一回事**——
  那是 **Agent 定义的一个属性**（`master` / `non-master`），说的是**人能不能直接用它新建会话**；
  **本条说的是它此刻在派发关系里扮演什么角色**。
  **第二个取值特意不叫 `subagent`，就是为了不与本条撞名**（[C-14](../conflicts.md)）
- **注意 ①**：**它所在的那个会话就是[子会话](agent-runtime-loop.md#ul-child-session--子会话--child-session)**，
  内涵见该词条：由**创建**确立；`spawn` 的子会话从父会话分叉而来，按引用共享分叉点之前的对话，
  `delegate` 的子会话不带父会话的对话。
  **本条只定外延**——哪些算、哪些不算
- **注意 ②**：**它的会话[无人值守](agent-runtime-loop.md#ul-session-attendance--会话值守--session-attendance)**——要人在场的命令不给它；需要人决定的动作先照它的权限处理处置，仍要人决定的被拒绝；它有疑问就给派发它的 agent 发[消息](#ul-inter-agent-communication--agent-间通信--inter-agent-communication)，或写进报告。**它的通信不收窄**：同租户未归档的会话它都能发
- **⚠️ 注意 ③**：**master 对自己全部 subagent 的感知与管理**仍归 **PF-015**

### UL-inter-agent-communication · agent 间通信 · Inter-Agent Communication

> **中**：**一个会话里的 agent 给另一个会话里的 agent 发一条消息。一条规则：**
> **两个会话同属一个租户，接收的会话没有归档，发送方此刻许发，就通。**
> **不要求派发关系**；兄弟与隔代的子 agent 之间也通。
> 消息以**系统提醒**的身份进入接收的会话，写明它来自哪个会话的 agent、那个 agent 用的定义、
> 它与接收会话的关系；**它不成为用户说的话**。
>
> **EN**: **An agent in one session sends a message to an agent in another. One rule:**
> the two sessions belong to the same tenant, the receiving session is not archived, and
> the sender is currently permitted. **No dispatch relationship is required**; sibling and
> grandchild agents can talk too. The message enters the receiving session as a **system
> reminder** that names the sending session, its agent definition and its relation to the
> receiver; **it never becomes something the user said**.

- **归档边界**：接收会话归档期间拒绝新的消息，告知发送方；既有执行的迟到结果和账不丢失，也不作为新任务入队。
- **形态**：规则
- **出处**：[官方工具：双向通信与消息失败](../../product/official-tools/design.md#双向通信与消息失败)（rev 39）
- **注意 ①**：**「没有归档」就是通路存在的条件**——一个会话已被归档的 agent，不是「暂时联系不上」，是这条通路不存在了。
  **没有删除对话的概念；接续交接关上一个会话，不断开这条通路**
- **注意 ②**：**发不出去时要说清是哪一条不满足**：对方不存在或不在本租户（两者答同一句）、对方已归档、发给了自己、此刻不许。
  **拒绝里不带对方的任何内容**
- **注意 ③**：交回报告不结束通信，[报告终结的是派发，不是会话](#ul-dispatch-report--派发报告--dispatch-report)。
  **消息不出报告，不改任何一次派发的状态**
- **注意 ④**：**找一个 agent 就是找一段对话**——收件人写它的[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)标识；谁和我是什么关系，由会话的目录给出
- **别混**：**不是[通知](#ul-notification--通知--notification)**。通知进收件人的收件箱，给谁、多急由收件人的订阅定；
  消息直接进接收会话，成为它的一条输入

### UL-dispatch-report · 派发报告 · Dispatch Report

> **中**：被派发的 agent **交回来的那一次交代**。**一次派发至多一份，它因此由那次派发指认**。
> 它与[消息](#ul-inter-agent-communication--agent-间通信--inter-agent-communication)是两样东西：
>
> | | 报告 | 消息 |
> |---|---|---|
> | 终结什么吗 | **终结这次派发** | **什么都不终结** |
> | 能来几次 | **一次** | 来回多少次都行 |
> | 派发者那边 | 等待态**结束**，工具调用返回 | 不影响任何正在等的东西 |
>
> **EN**: The single account a dispatched agent hands back — **at most one per dispatch,
> and identified by that dispatch**. It differs from a message
> on every count: **a report concludes the dispatch**, a message concludes nothing;
> **a report comes once**, messages any number of times.

- **形态**：对象
- **出处**：[官方工具：报告与消息是两样东西](../../product/official-tools/design.md#一次报告与后续消息)（rev 39）
- **⚠️ 它终结的是这次派发，不是那个会话。**[子 agent](#ul-subagent--子-agent--subagent) 交回报告之后，
  它的会话不会因此归档，也不据此认定子 Run 终态；后续消息仍须满足[当前通信准入](#ul-inter-agent-communication--agent-间通信--inter-agent-communication)。
  **不点破这一条，就会被做成「报告一到就把那个会话收掉」——而且不报错**
- **注意**：**它与[消息](#ul-inter-agent-communication--agent-间通信--inter-agent-communication)是两样东西**，
  子 agent 两样都能用：**干到一半要确认事实、澄清需求，走消息**（什么都不终结，来回多少次都行）；
  **干完了必须交报告**（只有一次，一交这次派发就结束）。
  **混为一谈的代价是两头的**——把消息当报告，派发者以为活已干完；把报告当消息，那次派发永远不返回
- **注意**：**它只交到一处**：派发者那次调用还在等，它就是调用的结果；等待已经结束，它作为一条系统提醒送进派发者的会话。被派发的 agent 没交报告就停了下来（没有在跑的一轮、待处理的输入与后台调用）时，**它最近一轮的最终回复就是报告**；那一轮失败或被取消，这次派发以失败收场
- **注意**：带着[隔离副本](scope-and-resolution.md#ul-isolated-copy--隔离副本--isolated-copy)的派发，交来的报告先记下，那一轮收口时合进源之后才成立，在这之前可以再交一份替换；返工到上限仍没合进去的，报告照样成立并写明原因
- **注意**：发起方可以附上「**我期望报告长什么样**」，但那是**指引，不是校验**——
  写成硬校验，子就会为了通过校验而编造格式

### UL-dispatch-record · 派发记录 · Dispatch Record

> **中**：**一次[派发](#ul-agent-dispatch--agent-派发--agent-dispatch)留下的那条耐久记录**：谁派的、哪种方式、交给了哪个 Agent 定义、
> 建出了哪个会话、现在怎样、[报告](#ul-dispatch-report--派发报告--dispatch-report)是什么、交到了哪里。
> **它有自己的身份，不住在任何一个会话的日志里，也不住在派发者那次工具调用里。**
>
> **EN**: **The durable record one dispatch leaves**: who dispatched, by which mode, to which
> agent definition, which session it created, how it stands now, what the report is and where
> it was handed over. **It has its own identity; it lives neither in a session log nor in the
> dispatching tool call.**

- **形态**：对象
- **出处**：[官方工具：Agents 派发与通信](../../product/official-tools/design.md#agents-派发与通信)（rev 39）
- **身份靠什么**：受理时定下的派发标识；建出的会话的身份由它派生，所以重做认回同一个会话
- **怎么生怎么灭**：受理即生；`spawn`、`delegate` 以报告成立、失败或撤回了结，`handoff` 以会话建成或建不成了结。了结之后仍读得到
- **别混 ①**：**不是[子会话](agent-runtime-loop.md#ul-child-session--子会话--child-session)**。派发了结了，那个会话照旧在
- **别混 ②**：**不是派发者那次工具调用**。调用被取消、被插队，记录与会话都不变

### UL-dynamic-workflow · 动态工作流 · Dynamic Workflow

> **中**：**agent 把一件铺得开的活编排成一张[环图](agent-runtime-loop.md#ul-loop-graph--环图--loop-graph)，一次交出去，在后台跑完，结局回到这段对话。**
> 图里排的是派出去的 agent、单独的模型调用与工具调用。它问不到人；人和发起它的 agent 都能中断它。
>
> **EN**: **An agent arranges a piece of wide work as a loop graph, hands it over in one call,
> lets it run to the end in the background, and gets the outcome back in the conversation.**
> The graph arranges dispatched agents, standalone model calls and tool calls. It cannot ask a
> person; both a person and the launching agent can interrupt it.

- **形态**：过程
- **出处**：[官方工具：DynamicWorkflow 动态工作流](../../product/official-tools/design.md#dynamicworkflow-动态工作流)（rev 39）；负责人 2026-12-02
- **别混 ①**：**不是这个会话换上的环**——发起它的会话照旧用自己的环
- **别混 ②**：**不是 Code 的程序**——程序只编排工具调用，在前台或后台跑，进程丢了不续跑；动态工作流还能派 agent，进程丢了接着走
- **注意 ①**：每一次留下一个[承载会话](#ul-carrier-session--承载会话--carrier-session)与一条[派发记录](#ul-dispatch-record--派发记录--dispatch-record)，那两样才是有身份的东西
- **注意 ②**：跑通的图可以发布成[工作流定义](capabilities-and-composition.md#ul-workflow-definition--工作流定义--workflow-definition)，之后按名字发起

### UL-carrier-session · 承载会话 · Carrier Session

> **中**：**承载一次[动态工作流](#ul-dynamic-workflow--动态工作流--dynamic-workflow)的那个[子会话](agent-runtime-loop.md#ul-child-session--子会话--child-session)。**
> 它[无人值守](agent-runtime-loop.md#ul-session-attendance--会话值守--session-attendance)，只收一份输入，只跑一次；
> 它起初选的环就是交来的那张图；它的[收口处置](agent-runtime-loop.md#ul-closing-disposition--收口处置--closing-disposition)是「撤回」。
> 人可以点进去看这张图、每个节点的交代与结局。
>
> **EN**: **The child session that carries one dynamic workflow.** It is unattended, takes one
> input and runs once; the loop it starts with is the graph that was handed over; its closing
> disposition is "withdraw". A person can open it and see the graph and what each node was
> told and returned.

- **形态**：变体（父：[子会话](agent-runtime-loop.md#ul-child-session--子会话--child-session)）
- **出处**：[官方工具：谁在跑它，人怎样看](../../product/official-tools/design.md#谁在跑它人怎样看)（rev 39）；负责人 2026-12-02
- **别混**：**不是 agent 节点的子会话**——图里一个派 agent 的节点另有它自己的子会话，在承载会话的下一层
- **注意 ①**：它在会话树里占一层
- **注意 ②**：它的那一轮被取消时，它派出去的、还在跑的节点一并停下。别的会话被取消时不替子会话取消

## 跟人

### UL-hitl · 人在回路 · Human in the Loop

> **中**：**一次执行停下来等人输入，人不输入就一直等着。**三个词都要紧：
> **停下来**（不是轮询、不是重试，是真的停在那里）、
> **等人输入**（等的是人，不是等时间，也不是等别的系统）、
> **一直**（**没有上限**）。
>
> **EN**: **An execution pausing to await human input, and waiting indefinitely if
> none comes.** Each part matters: it **actually stops** (no polling, no retrying);
> what it waits for is **a person** — not a timeout, not another system; and it waits
> **indefinitely**, with **no upper bound**.

- **形态**：总称
- **出处**：[PF-008 §4 HITL](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/design.md#hitl)（rev 7）
- **⚠️ 注意**：**不设上限是硬的。**设了上限就必须规定「到点算什么」，
  **那就是系统替人作答**——而**「人没回答」与「人回答了随便」是两回事**
- **注意**：它**不占资源**——问询发生在动手之前，**不花钱的等待没有理由设上限**

### UL-run-wait-state · 运行等待态 · Run Wait State

> **中**：**一个[运行](agent-runtime-loop.md#ul-run--运行--run)停下来等一个输入。**
> 它由**系统自带的那件放行判断**、**或任何一件可否决的[拓展件](capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension)**
> 经 loop 的[等待原语](agent-runtime-loop.md#ul-wait-primitive--等待原语--wait-primitive)引出，**直接把 run 停住**。
> 它与[工具等待态](execution-and-outcome.md#ul-tool-wait-state--工具等待态--tool-wait-state)
> **是两个维度，挂在不同的生命周期上**。
>
> **EN**: **A run pausing to await an input.** It is brought about **by the built-in
> release judgement or by any veto-capable loop extension** through the loop's wait
> primitive, and **stops the run outright**. It is **a dimension distinct from the tool
> wait state**, hanging off a different lifecycle.

- **形态**：状态
- **出处**：[PF-008 §4 等待态的两个维度](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/design.md#等待态的两个维度)（rev 7）
- **⚠️ 别混**：**裸写「等待态」不作数**——它有两个所指，**必须说清是 run 的还是工具的**
- **注意**：`Ask()` 属于**工具**那一列。run 之所以也停住，
  **是因为它恰好是前台调用**——**而不是因为这两个维度是同一件事**
- **注意**：**一个会话同一时刻最多一个 run 在等**——等待期间到达的消息进队列、
  由当前这个 run 在下一步消费，**不会另起一个 run**。
  这与[会话内单活跃](agent-runtime-loop.md#ul-single-active-execution--会话内单活跃--single-active-execution)是同一条
- **注意**：**同一个会话可以同时有别的东西在等**——那些转到后台的工具执行，
  **各等各的，也不影响 run**。等人应答的执行缺省只在前台等；等待声明了能在后台等的，这一格才出现

### UL-decision-card · 决策卡片 · Decision Card

> **中**：**一次需要人输入的请求，带齐让人当场就能判断的全部信息与选项。**
> **「当场」是这个定义的重点**：人**不必回到原来那个会话去翻上下文**，读这张卡片就够了。
> **来源有三种**：agent 发起（[问询](#ul-inquiry--问询--inquiry)）、系统发起（放行判断，选项六档固定，卡上系统说的话由系统按实际动作生成，另带[放行详情](#ul-release-detail--放行详情--release-detail)）、**[拓展件](capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension)发起**（选项集由出卡的拓展件写）；记录里分得出是哪一种、哪一件。工具发起的卡片除了问询还有[表单卡](#ul-form-card--表单卡--form-card)。
>
> **EN**: **One request for human input, carrying everything a person needs to judge it
> on the spot** — options included. **"On the spot" is the point**: they should not
> have to go back to the originating session and read up on the context. **It has three
> sources**: raised by the agent (an inquiry), by the system (the release judgement, with its fixed six
> options, wording the system generates from the actual action, and a release detail), or **by a loop extension** (whose option set the extension writes); the record
> tells which source, and which extension. A tool can raise a form card as well as an inquiry.

- **形态**：对象
- **出处**：[PF-008 §4 决策卡片](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/design.md#决策卡片) · [§6.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/design.md#63-卡片自包含但要留得住溯源的路)（rev 7） · [人在回路：处理系统的放行卡片](../../product/human-intervention/design.md#j-hi03-处理系统的放行卡片)（rev 11）
- **注意 ①**：**一张卡片只能被答一次**，在会话里答还是在[池子](#ul-decision-pool--决策池--decision-pool)里答，或从[绑定的外部账号](subjects-and-ownership.md#ul-bound-outside-account--绑定的外部账号--bound-outside-account)上答那几类写明可以的卡，**都算数**，
  **答完各处一起消失**——**同一张卡片有两套状态，人就再也不信任这个池子了**
- **注意 ②**：**「在会话里答」指的是在会话里那张卡片上答，不是发一条消息**。
  **答复只在卡片上做，消息永远是消息**——这消解了「等待期间用户发来的话是答复还是新交代」这个歧义
- **注意 ③**：**卡片要让人看出「答了它会解除什么」**——同一个会话可能有好几张卡片悬着，
  **而它们解除的东西不一样**
- **注意 ④**：**「不回答」是合法答复**

### UL-release-detail · 放行详情 · Release Detail

> **中**：放行卡片上**讲这一次调用具体要做什么**的那一块内容。它由被调用能力的实现方
> 从这一次调用的生效参数算出，**不由模型写，也不由卡片的系统部分写**。
> 它有两种形态：**条目**（一列「标签：值」，随卡必有，任何交付面都画得出）与
> **带种类的值**（可选；种类由实现方定名，只有认识这个种类的界面模块按自己的画法画）。
>
> **EN**: The part of a release card that **says what this particular call will do**. The
> implementer of the called capability computes it from the effective arguments of the call;
> **neither the model nor the system-written part of the card writes it**. It has two forms:
> **rows** (a list of label and value pairs, always present, renderable on any delivery
> surface) and **a typed value** (optional; the implementer names its kind, and only a UI
> module that knows the kind renders it in its own way).

- **形态**：属性
- **出处**：[人在回路：处理系统的放行卡片](../../product/human-intervention/design.md#j-hi03-处理系统的放行卡片)（rev 11）
- **别混**：不是卡片的选项，也不是卡上说明「谁在问、六档各管多大」的那部分——那些由系统生成，每张放行卡片都一样
- **注意 ①**：**实现方没提供、或这一次给不出时，卡片照常发出**；给不出时卡上写明；详情的毛病不挡问人
- **注意 ②**：**它在问人的那一刻算一次，随卡片保存**；重看同一张卡片看到的是同一份
- **注意 ③**：模型给的东西只出现在**值**的位置并原样显示；**标签不出自模型**

### UL-release-target · 放行目标 · Release Target

> **中**：**一次要放行的动作落在哪里。**它由被调用能力的实现方从这一次调用的生效参数读出；沙箱里的程序要连的，就是那个[出网去处](grounding-and-isolation.md#ul-egress-destination--出网去处--egress-destination)。它
> 是一个可以逐字比较的值，另带一段给人看的文字。例：Browser 的 act 落在标签所在的那个网站。
> 放行判断、放行卡片与动作的执行用的是**同一个值**：判断拿它匹配只管一个目标的持续授权，
> 卡片把它写给人看，执行之前核对它没有变。**读不出就是没有**，不猜一个。
>
> **EN**: **Where an action that asks for release will land.** The implementer of the called
> capability reads it from the effective arguments of this call; for a connection a program in
> a sandbox makes, it is that egress destination. It is a value that is compared
> character for character, with a text for the person. Example: an act of Browser lands on the
> website of its tab. The release judgement, the release card and the execution use **the same
> value**: the judgement matches lasting grants for one target with it, the card shows it, and
> the execution confirms it has not changed. **When it cannot be read there is none**; nothing
> is guessed.

- **形态**：属性
- **出处**：[官方工具：动作放行与环境准入](../../product/official-tools/design.md#动作放行与环境准入)（rev 39） · [人在回路：处理系统的放行卡片](../../product/human-intervention/design.md#j-hi03-处理系统的放行卡片)（rev 11）
- **别混**：不是[放行详情](#ul-release-detail--放行详情--release-detail)——详情讲这一次要做什么，只给人看；放行目标参加判断与核对。也不是[秘密去处](#ul-secret-destination--秘密去处--secret-destination)——去处管一个秘密值可以填进哪里，由消费它的设施另核
- **注意 ①**：**有放行目标不等于持续授权按目标给**：一项权限声明了自己带目标，卡片上有持续效果的四档才只管这个目标
- **注意 ②**：**目标变了，动作不执行**：人作答之后变了，这次不执行；执行到一半变了，后面的步骤不做。这不是再判一次许不许

### UL-card-batch · 一批卡片 · Card Batch

> **中**：**同一次「停下来」产生、因而挂在同一个被阻塞物名下的全部
> [决策卡片](#ul-decision-card--决策卡片--decision-card)。**
> **只有全部了结才算答完**——**「了结」含人明确表示不回答**；
> **少一张，什么都不会发生**。它**算得出来，不另存一份**：
> 还差几张 · 全了 · 作废，都由那些卡片各自的状态定。
> **答完之后可能还有下一轮**：拿着答复回到原处的拓展件可以再出卡，那是新的一批。
>
> **EN**: **All the decision cards produced by one stop, and therefore hanging off the
> same blocked thing.** It counts as answered **only once every card is settled** — and
> *settled* **includes a person explicitly declining to answer**. **One card short and
> nothing happens.** It is **computed, never stored apart**: still-missing, complete and
> void all follow from the states of the cards themselves. **A further round may follow**:
> an extension resuming with the answers may raise cards again, and that is a new batch.

- **形态**：视图
- **出处**：[PF-008 §5.3 一批卡片，与「答完」是什么意思](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/design.md#53-一批卡片与答完是什么意思) ·
  [PF-008 flows §3.2 一批卡片](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/flows.md#32-一批卡片)（rev 7）
- **别混**：与[决策池](#ul-decision-pool--决策池--decision-pool)**分组的依据不同**——
  池子按**租户**把所有等着的卡片摆在一处**给人看**，这一批按**被它阻塞的那一个**收在一起**决定什么时候解除**
- **⚠️ 注意 ①**：**答到一半，什么都不会发生**——已经拿到的那几个答案**不会先送出去**。
  **拿着残缺的前提做出来的东西，看上去和正常的一模一样**
- **注意 ②**：**被阻塞的可能是一次前台工具执行、一次后台工具执行，或一个
  [运行](agent-runtime-loop.md#ul-run--运行--run)**——三种情形在人这一侧一模一样，
  **差别只在解除了什么**
- **注意 ③**：**「作废」有三条来路**：那个运行被中断；**会话被归档**；
  **它等的那次执行已经终局**（据点停机后恢复时落了失败、原因「异常中断」），恢复对账时系统把那些卡片关成「已作废」——
  这不是超时、不是替人作答，卡片上不落任何答案（[PF-008 §6.1 第三条路](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/design.md#61-永远等着系统不替人作答)，§9.1 已按它写成定论）
- **注意 ④**：被阻塞的是后台工具执行那一种，只在等待声明了能在后台等时出现

### UL-decision-pool · 决策池 · Decision Pool

> **中**：**一个租户范围内，所有等着人输入的卡片，陈列在一处。**
> **它是陈列，不是主体**——等的永远是某个会话里的某个 run 或某次工具执行，
> **池子只是把它们摆到一起，让人一眼看见**。
>
> **EN**: **All cards awaiting human input within one tenant, displayed in one place.**
> **It is a display, not an actor** — what waits is always a run or a tool execution
> inside some session; the pool merely gathers them so a person can see them at a
> glance.

- **形态**：视图
- **出处**：[PF-008 §4 决策池](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/design.md#决策池)（rev 7）
- **⚠️ 注意**：**不存在「组织在等什么」这回事。组织不会等，等的永远是某个会话。**
  把池子当成主体，就会做出一个「组织待办中心」——**它会开始有自己的状态、自己的流转、
  自己的归属，而真正在等的那个 run 反倒被隔在一层之外**
- **注意**：在命令行交付形态下，[池子按会话据点各一份](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#619-这里看到的池子是这一处的)——「所有」相对于会话所在之处，一个人用两台机器就有两份；定义不因此改
- **注意**：**租户隔离在池子上成立**

### UL-admission-decision · 放行判断 · Admission Decision

> **中**：**一个函数**，在一个 run 里**拿到一次模型响应之后跑**：既算出**要不要停**，
> 也**写出给人看的那张[卡片](#ul-decision-card--决策卡片--decision-card)**——
> **它既是判官也是撰稿人**。它的输入合起来是：
> **权限设置 + [会话授权上下文](#ul-session-authorization-context--会话授权上下文--session-authorization-context) + 会话运行模式**；模式是 `auto_permission` 时另有[审查结论](#ul-review-conclusion--审查结论--review-conclusion)。沙箱里的程序要连一个去处时，问的也是它。
> **它是系统自带的一件[拓展件](capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension)**，
> 站在「执行动作之前」、干预力可否决，出卡用的是 loop 的[等待原语](agent-runtime-loop.md#ul-wait-primitive--等待原语--wait-primitive)——**自带的不享受特权**，
> 只有往严里走的例外：**它不能被替换、禁用或收窄**。
>
> **EN**: **A function** run inside a run, **after each model response**: it decides
> **whether to stop** and **writes the card the person will read** — **it is both judge
> and drafter**. Its inputs taken together are the permission settings, the
> session authorization context, and the session's operating mode, with a review conclusion
> besides when that mode is `auto_permission`. It is also asked when a program in a sandbox
> wants to reach a destination. **It is a built-in loop
> extension**, sitting at "before an action executes" with veto power and raising its card
> through the loop's wait primitive — **built-in confers no privilege**, the only exceptions
> running towards strictness: **it cannot be replaced, disabled or narrowed**.

- **形态**：过程
- **出处**：[PF-008 §4 放行判断](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/design.md#放行判断) · [§5.2](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/design.md#52-那个判断函数)（rev 7） · [PF-012 §5.8 系统自带的几件](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#系统自带的几件各站在哪) · [系统自带的几件，不可用时各有定法](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#系统自带的几件不可用时各有定法)（rev 25）
- **注意 ①**：**没有任何一样单独说了算。**获批不等于自动放行，有权限设置也不等于不用再问人
- **注意 ⑦**：派发出的子会话另有一样输入：[沿用许可](#ul-carried-permission--沿用许可--carried-permission)
- **注意 ⑤**：**判的是模型实际要执行的动作**——经 `Tools()` 取用一个工具时，判的是被取用的工具与它的参数，不是 `Tools()` 这次调用（[官方工具：动作放行与环境准入](../../product/official-tools/design.md#动作放行与环境准入)（rev 20））
- **注意 ②**：**权限设置里明确禁止的，会话授权翻不了案**——
  否则任何禁止都能靠「让用户在会话里点个同意」绕过去，
  而**会话里坐着的那个人，未必是设权限的那个人**
- **注意 ③**：**拿不准就再问一次**——两个方向的代价不对称：该放的没放只是多问一遍，
  **不该放的放了就是做了没有人批准过的事**
- **注意 ④**：**它的依据一时读不到时，这一步停在那里等，过后从头再判；这个部署对它给不出结论时，这一批动作都被拒绝**——
  两种都不放行、也不出卡问人（[官方工具：动作放行与环境准入](../../product/official-tools/design.md#动作放行与环境准入)（rev 39））；同一动作及判断依据仍有效时不重复出相同的卡片。重装配后已移除或绑定已变的未发起动作不自动执行，交回 agent 重新判断
- **注意 ⑥**：**它只在动作发起时判这一次**（[官方工具：动作放行与环境准入](../../product/official-tools/design.md#动作放行与环境准入)（rev 20））——
  放行之后交给工具，工具做[调用受理](execution-and-outcome.md#ul-call-acceptance--调用受理--call-acceptance)，只核主体资格、推进资格与环境，不再判许不许；
  之后的撤回只影响之后的放行判断，要停一个已经交出的调用用取消

### UL-inquiry · 问询 · Inquiry

> **中**：agent **主动问人一个问题**。每个问题必须带齐三样：
> **问题描述**（人话）+ **候选项**（**文本必需，图解可选**）+ **允许人自由输入自己的答复**。
> **一次可以问多个问题。**
>
> **EN**: The agent **asking a person a question of its own accord**. Every question
> must carry three things: **a plain-language description**, **candidate answers**
> (**text required, a diagram optional**), and **room for the person to write their
> own**. **Several questions may be asked at once.**

- **形态**：过程
- **出处**：[官方工具：`Ask()`](../../product/official-tools/design.md#tool-ask)（rev 39）
- **别混**：与系统发起的放行卡片**问的不是一类事**——
  **问询要的是信息或选择，答复交回 agent 接着想；放行卡片问的是许不许，答复交授权的拥有者，不经 agent**。
  agent 不拿问询向人要授权：人在问询里答的话不产生任何许可
  （[官方工具：`Ask()`](../../product/official-tools/design.md#tool-ask)（rev 20））。
  也不是[表单卡](#ul-form-card--表单卡--form-card)：问询一个问题一张卡、给候选项，表单卡一张卡列几个要填的字段
- **注意 ①**：**自由作答这条路由系统保证，不靠 agent 记得留**——**靠自觉总有忘的时候**
- **注意 ②**：**一次问全。**打断的代价**与问题多少无关，只与打断次数有关**——
  **挤牙膏式连问是产品缺陷**
- **注意 ③**：**候选项只有图、没有文字是不行的**——引用不了、复述不了，**读屏的人直接被挡在门外**

### UL-approval-request · 请示 · Approval Request

> **中**：**已弃用。**它原指 agent 就一件要动手的事请人准不准。现行规则下 agent 不向人要授权：
> 一个动作许不许做，由[放行判断](#ul-admission-decision--放行判断--admission-decision)对真正的动作决定；
> 需要人点头时，由系统出放行卡片。
>
> **EN**: **Retired.** It used to mean the agent asking leave before doing something. Under
> the current rules the agent does not ask a person for authorization: whether an action may
> run is decided by the release judgement on the actual action, and when a person's decision
> is needed the system raises the release card.

- **形态**：过程
- **出处**：[官方工具：`Ask()`](../../product/official-tools/design.md#tool-ask)（rev 39）
- **别混**：agent 主动问人的有[问询](#ul-inquiry--问询--inquiry)与[表单卡](#ul-form-card--表单卡--form-card)，都不产生许可

### UL-session-authorization-context · 会话授权上下文 · Session Authorization Context

> **中**：一条[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)承载的、作用域为这一次或本会话的授权表达，按先后顺序保存的流水。「本会话」指用户看到的那一段对话，接续交接不改变它。
> **它是流水，不是结论**——给出是一笔，**撤回也是往后再记一笔**，
> **只追加，不回头改**。「此刻这个动作准不准」不写在里面，
> 是**按这份流水实时算出来的**，算的时候连同
> [权限设置](capabilities-and-composition.md#ul-permission--权限--permission)与会话运行模式一起判。
>
> **EN**: The ledger, kept by a work thread, of authorization expressions scoped to this action or
> this session, in the order they were expressed. "This session" means the whole conversation the person
> sees; a continuity handoff does not change it. It is **a ledger, not a verdict** — granting is one entry, **and so is
> revoking**; entries are **only ever appended**. Whether a given action is permitted right
> now is **not stored there but computed from it**, together with the permission settings and
> the session's run mode.

- **形态**：对象
- **出处**：[官方工具：会话授权上下文](../../product/official-tools/design.md#会话授权上下文)（rev 39）
- **注意 ①**：**流水里的每一笔是一次[授权表达](#ul-authorization-expression--授权表达--authorization-expression)**，
  **三个维度**——**来源**（结构化：界面上对着条目操作 / **语义化：用嘴说**）、
  **方向**（给出 / 撤回）、**作用域**（这一次 / 本会话 / **全局，即本租户下未来所有会话**）。
  **⚠️ 作用域为「全局」的那一笔不在这份流水里**——
  [具备资格的主体按规则将其写入租户层权限设置](../../product/official-tools/design.md#会话授权上下文)，表达与写入成功分别判断
- **注意 ②**：**它不挑来源。**放行卡片上点的档位算，
  放行卡片上自由作答里写的算，
  **agent 压根没问、用户主动说的也算**
- **注意 ③**：**作用域是用户表达出来的，不是系统替他归的类**——
  系统只负责**准确理解**。**替他作主不允许**；
  **他没说清的时候，按最窄的那一档算**（[授权意图明确而作用域含糊时取最窄范围](../../product/official-tools/design.md#会话授权上下文)）
- **注意 ④**：**表达得出，不等于生效。**一个作用域能不能真落地，
  仍按[他自己的身份与权限](scope-and-resolution.md#ul-scope-layer--作用域层--scope-layer)判——
  **会话里坐着的那个人，未必是设权限的那个人**
- **注意 ⑤**：**它是数据，不是活物。**
  **[会话被归档它不丢](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#67-归档不动授权)**，
  撤销归档之后原样还在——**「工作被取消」推不出「授权也没了」**
- **注意 ⑥**：**授权不能建立在记忆上**——不给它名字，「用户刚才同意过」就只能活在
  agent 的上下文里，**而上下文会被裁剪**

### UL-authorization-expression · 授权表达 · Authorization Expression

> **中**：**用户就授权表达出来的、一笔一笔数得清的那一笔意思。**
> 每一笔有**来源**（结构化：界面上对着条目操作 / 语义化：用嘴说）、
> **方向**（给出 / 撤回）与**作用域**（这一次 / 本会话 / 全局），
> **有先后**，**分得出是哪一笔**。
> **「这一次」与「本会话」两档追加进
> [会话授权上下文](#ul-session-authorization-context--会话授权上下文--session-authorization-context)那份流水，
> 只追加、不回头改**；全局表达由具备资格的主体按规则写入租户层权限设置，表达不等于设置已经生效。
>
> **EN**: **One countable expression of what a user means about authorization.** Each carries
> a **source** (structured: acting on a specific entry in the interface / semantic: said in
> words), a **direction** (granting / revoking) and a **scope** (this time / this session /
> global); they **have an order** and **are individually identifiable**. Those scoped to
> **this time** or **this session** are **appended** to the session authorization context —
> appended only, never rewritten. Global expressions require an authorized actor to
> write the tenant-level permission setting; an expression alone does not establish
> that the setting is effective.

- **形态**：对象
- **出处**：[官方工具：一笔授权表达有三个维度](../../product/official-tools/design.md#会话授权上下文)（rev 39）
- **别混**：**不是[会话授权上下文](#ul-session-authorization-context--会话授权上下文--session-authorization-context)**——
  那是流水**整份**，这是流水里的**一笔**
- **注意 ①**：**撤回也是一笔**——**不是把先前那笔擦掉**，是往后再记一笔
- **注意 ③**：**权限的动作有[放行目标](#ul-release-target--放行目标--release-target)时，「本会话」与「全局」两档只管一个目标**；读不出目标的动作用不上它们
- **注意 ②**：**[放行判断的第 ③ 步拿它算](../../product/official-tools/design.md#动作放行与环境准入)**：
  权限结果为「问一下」时，按本会话流水（本会话 ＋ 这一次）判断这次动作是否已获准。
  由全局那一档落成的租户层权限值不在这一步，它在第 ① 步随权限设置一起求值
- **注意 ④**：**作用域是「这一次」的那一笔给出，叫单次授权。**它绑定一个动作的操作、目标与生效参数摘要，至多用一次（[身份规格：许可与消费](../../../../packages/identity/SPEC.md#许可与消费)）。人在放行卡上按「本次放行」，就追加这一笔；「始终放行」没有写成租户设置时，也按它处理。「本次放行」是卡上选项的名字，「单次授权」是记下的那一笔，不混用
- **弃用**：~~「决策记录」~~——**撞[记录条目](record-and-context.md#ul-record-entry--记录条目--record-entry)**，过不了取名那一关

### UL-carried-permission · 沿用许可 · Carried Permission

> **中**：派发时带给子会话的一条引用，由派发者点名，或因派发带着[隔离副本](scope-and-resolution.md#ul-isolated-copy--隔离副本--isolated-copy)而自动带上，指明派发者那条[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)、一项权限与它的一个[放行目标](#ul-release-target--放行目标--release-target)。子会话每次动作时，看派发者此刻在这一项、这个目标上放不放得行：放得行，子会话也放得行；放不行，这一条就不算数。派发者换过会话，照样这样算。它可以用很多次，随子会话创建固定，之后不增。
>
> **EN**: One reference that a dispatch gives to the child session, named by the dispatcher or added because the dispatch comes with an isolated copy. It names the work thread of the dispatcher, one permission and one release target of it. At each action of the child, it counts only if the dispatcher could be released on that permission and target at that moment; a continuity handoff on the dispatching side changes nothing. It can be used many times. It is fixed when the child session is created and none is added later.

- **形态**：属性
- **出处**：[官方工具：派发有三种模式](../../product/official-tools/design.md#三种派发模式)（rev 39）
- **别混**：不是[单次授权](#ul-authorization-expression--授权表达--authorization-expression)，那绑定一个动作、只用一次；也不是[授权引用](#ul-grant-reference--授权引用--grant-reference)，那是放行之后记下凭的是哪一份


### UL-let-through-request · 免问请求 · Let-through Request

> **中**：一份 [Agent 定义](capabilities-and-composition.md#ul-agent-definition--agent-定义--agent-definition)里写的一条请求：用这份定义时，某一项权限（带目标的另写一个[放行目标](#ul-release-target--放行目标--release-target)）想不再问人。它只是请求；人在这份定义的设置里把它打开，才成为人在租户这一层限定到这份定义的[权限挑选](scope-and-resolution.md#ul-permission-pick--权限挑选--permission-pick)。
>
> **EN**: One request written in an agent definition: while this definition is used, one permission, and for a targeted permission one release target, should no longer ask the person. It is only a request. When the person opens it in the settings of the definition, it becomes a permission pick of the person at the tenant layer, limited to this definition.

- **形态**：属性
- **出处**：[Agent 定义与工作推进：Agent 带来的规则](../../product/agent-progression/design.md#agent-带来的规则)（rev 22）
- **别混**：不是[沿用许可](#ul-carried-permission--沿用许可--carried-permission)，那是派发者把自己放得行的带给子会话；也不是授权，没打开时它什么都不改变

### UL-grant-reference · 授权引用 · Grant Reference

> **中**：一次放行用来点名它凭的那一份授权的值。它写明三样：授权在哪一层（全局，或本会话）；
> 归哪个对象（租户，或[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)）；是哪一笔[授权表达](#ul-authorization-expression--授权表达--authorization-expression)、
> 哪一次运行模式的设定，或哪一次权限裁定。凭审查放行的，点名的是运行模式的那次设定，另带那次[动作审查](#ul-action-review--动作审查--action-review)。它由[放行判断](#ul-admission-decision--放行判断--admission-decision)在放行时给出。
> 那份授权仍由它那一层保存，引用只指向它，寿命跟着那一层。
> 它和放行的结论一起记在这次放行判断的记录里，只记这一处：不交给执行动作的工具，也不复制进别的领域。
>
> **EN**: The value a release carries to name the one authorization the release rests on.
> It states three things: the layer of that authorization (global, or this session); the
> object that keeps it (the tenant, or the work thread); and which authorization expression,
> run-mode setting or permission verdict it is. A release after a review names the run-mode
> setting, together with that action review. The admission decision produces it when it
> releases an action. The authorization stays where its layer keeps it. The reference only
> points to it and lives as long as that layer. It is recorded once, with the release verdict,
> in the record of that admission decision: it is not handed to the tool that runs the action,
> and no other domain copies it.

- **形态**：属性
- **出处**：[官方工具：动作放行与环境准入](../../product/official-tools/design.md#动作放行与环境准入)（rev 39）
- **别混**：**不是[放行详情](#ul-release-detail--放行详情--release-detail)**——
  放行详情讲这次调用要做什么，写给人看；授权引用讲这次放行凭什么，记在放行判断的记录里
- **别混**：**不是一次工具调用的引用**——调用引用点名一次调用，授权引用点名一份授权；
  调用的记录会被清理，授权引用不指向它
- **别混**：**不是条目的创建者**——日程、订阅这类由动作创建的条目记的是创建者，不记授权引用
- **注意 ①**：**凭的那一份授权只管一个[放行目标](#ul-release-target--放行目标--release-target)时，引用带上这个目标**
- **注意 ③**：子会话凭[沿用许可](#ul-carried-permission--沿用许可--carried-permission)放行时，引用指到派发者那一笔，不另立一笔
- **注意 ②**：**放行不凭任何授权时没有它**——经 `Tools()` 转调时，`Tools()` 这次调用只核了没被禁止，
  它的放行不带授权引用；被转调的那个动作自己放行时才带

### UL-action-review · 动作审查 · Action Review

> **中**：[会话运行模式](agent-runtime-loop.md#ul-session-run-mode--会话运行模式--session-run-mode)是 `auto_permission` 时，对一件本该问人的事做的一次独立判断：凭[人的原话](#ul-persons-own-words--人的原话--persons-own-words)与程序查出的事实，答一个[审查结论](#ul-review-conclusion--审查结论--review-conclusion)。被审的可以是 agent 要做的一个动作，也可以是沙箱里的程序要连的一个去处。同一份工作、同一次提出、同一件事、同一组事实、人的同一句最后的话，是同一次审查。
>
> **EN**: One independent judgment, made while the session run mode is `auto_permission`, of something a person would otherwise be asked about. From the person's own words and facts the program finds, it gives one review conclusion. What is reviewed is an action the agent is about to take, or a destination a program in a sandbox wants to reach. The same work, the same asking, the same thing, the same facts and the same last words of the person make the same review.

- **形态**：对象
- **出处**：[自动安全审查](../../product/guardian/design.md)（rev 3）
- **别混**：**不是[放行判断](#ul-admission-decision--放行判断--admission-decision)**——放行判断是规则，决定要不要先审、审完怎么办；审查只说这件事放得放不得，不授权
- **别混**：不是[目标判定](agent-runtime-loop.md#ul-goal-judgment--目标判定--goal-judgment)：那是判一份工作做完没有，它判一个动作该不该做
- **注意**：它不看 agent 的理由。它也不替人答[卡片](#ul-decision-card--决策卡片--decision-card)，只决定要不要出这张卡

### UL-action-reviewer · 动作审查者 · Action Reviewer

> **中**：放在[放行判断](#ul-admission-decision--放行判断--admission-decision)旁边的一个位子上、替它看一件本该问人的事的那一方。它做[动作审查](#ul-action-review--动作审查--action-review)，交回[审查结论](#ul-review-conclusion--审查结论--review-conclusion)。这个位子至多有一个；没有时，`auto_permission` 就是请求人工判断。
>
> **EN**: The party in the one place beside the admission decision that looks, for it, at something a person would otherwise be asked about. It carries out action reviews and gives back their conclusions. There is at most one in that place; where there is none, `auto_permission` is asking a person.

- **形态**：属性
- **出处**：[身份与授权：模块角色与事实归属](../../../../docs/domains/identity-and-authorization/README.md#模块角色与事实归属)
- **别混**：不是批准人。它不授权，也不答卡片

### UL-review-conclusion · 审查结论 · Review Conclusion

> **中**：一次[动作审查](#ul-action-review--动作审查--action-review)得出的答案，恰四种：放、不放、交给人、没审成。前三种由风险与依据照一张固定的表得出；没审成是没有得到可用的答案，**不当成放**。
>
> **EN**: The answer of one action review, exactly one of four: pass, hold, to a person, not reviewed. The first three follow from risk and footing by a fixed table. Not reviewed means that no usable answer came, and it **never counts as a pass**.

- **形态**：属性
- **出处**：[自动安全审查：它怎样判](../../product/guardian/design.md#它怎样判)（rev 3）
- **注意**：「放」只对这一次提出有效；「不放」按内容认，人没说新的话之前，原样再提不重审，交给人

### UL-persons-own-words · 人的原话 · Person's Own Words

> **中**：一份工作里人亲手输入的话，加上由人写下的作业目的。agent 写的、程序替人送的、网页与文件里自称是人说的，都不算。由派发而来的会话，另加沿着派发往上、最初那段对话里人说过的话。作业的目的由 agent 起草的，标明是 agent 起草的，另附起草它的那段对话里人说过的话。
>
> **EN**: What a person typed into the work with their own hands, and the purpose of a job that a person wrote. What an agent wrote, what a program sent in a person's name, and what a page or a file claims a person said are not. In a session an agent dispatched, the words said in the first conversation up the chain of dispatches count as well. A purpose an agent drafted is marked as drafted, and comes with what the person had said in the conversation it was drafted in.

- **形态**：视图
- **出处**：[自动安全审查：它看什么](../../product/guardian/design.md#它看什么)（rev 3）
- **别混**：不是「作者角色是用户的输入」。拓展件的代码能以登录者的身份送话进会话，那些话角色是用户，但不是人的原话

## 外面怎么进来

### UL-inbound-arrival · 入站到达 · Inbound Arrival

> **中**：**外面要送进一条[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)、会成为会话消息的一件事，
> 被受理之后成为的那条事实。**受理**是一个动作，不是一个通道**——
> 东西送到了不等于被受理；**受理以完整持久提交为准**，受理事实与待处理资格一起成立。这一步叫输入受理。回执未知不表示未受理。
> 它**归属于恰好一条工作线**、**有一个来源**，而且**受理了就不会凭空消失**：
> 要么被消费，要么被明确关掉，**两种都留痕**。
> 卡片答复与控制指令不是入站到达：答复回到原卡片，控制指令交控制处理方。
>
> **EN**: **A thing from outside that is destined for one work thread and is to become a message there, as it exists
> once it has been admitted.** Admission is **an action, not a channel** — something reaching the
> system is not yet admitted. Admission requires a complete durable commit: the admission fact and pending eligibility take effect together.
> This step is called Intake. A missing acknowledgement does not mean admission failed. It **belongs to exactly one work thread**, **carries a source**, and **once
> admitted never vanishes silently**: it is either consumed or explicitly closed out,
> and **both leave a trace**. A card reply and a control command are not inbound arrivals: the reply goes back to its card, and the command goes to whoever handles the control.

- **形态**：对象
- **出处**：[会话与工作「提交输入后，知道系统是否已经接下工作」](../../product/sessions-and-work/design.md#提交输入后知道系统是否已经接下工作)（rev 30）
- **别混 ①**：**它不是[消息](record-and-context.md#ul-message--消息--message)本身。**
  消息回答**谁在说话**；入站到达回答**外面送进来了一件什么事**。
  受理之后它进[待处理消息队列](agent-runtime-loop.md#ul-pending-message-queue--待处理消息队列--pending-message-queue)，等着被承接
- **别混 ②**：**与[增量到达](record-and-context.md#ul-incremental-arrival--增量到达--incremental-arrival)是两回事。**
  那条说的是**一条消息的内容分几次到齐**，这条说的是**一件事从外面进到会话里**。
  **裸写「到达」不作数**，两处都要带限定
- **注意**：**「从哪个通道进来」是它的一个属性，不是它的种类**——
  交付面、连接件送达、定时到点、别的会话捎话，**同一套受理规矩，差别只在取值**；
  **斜杠命令不是来源取值**：绑定提示词或 Skill 的，是经交付面进来的到达在受理时被认出的内容标注；
  系统命令交给对应的操作去做，不成为会话消息，所以不是入站到达
- **注意**：输入受理只有这一种含义，范围的裁定见 [C-89](../conflicts.md#c-89入站到达与输入受理的范围)


### UL-background-result-eligibility · 后台结果投递资格 · Background Result Eligibility

> **中**：**一次转了后台的工具执行，它的真实结局还能不能作为一条[入站到达](#ul-inbound-arrival--入站到达--inbound-arrival)进入它的[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)。**
> 它随原调用成立。**工作线被归档**，它就撤销；**关上发起它的会话、单独停止这一次调用、取消原来那一轮 Run，都不撤销它**。
> 撤销之后，结局照样保存、照样查得到，只是不再成为输入。
>
> **EN**: **Whether the real outcome of a backgrounded tool execution can still enter its
> work thread as an inbound arrival.** It starts with the original call. Archiving the
> work thread revokes it. Closing the session that issued the call does not revoke it, nor does
> stopping that one call or cancelling the original run. After revocation the outcome is still kept and can still be read,
> but it does not become an input.

- **形态**：属性
- **出处**：[会话与工作「一次工作可以等待、恢复和并行调用」](../../product/sessions-and-work/design.md#一次工作可以等待恢复和并行调用)（rev 30）
- **别混**：**它不是工具结果的交付。**交付是 Tool 把结果推给受理时冻结的消费位置，有没有这项资格都照推；
  这项资格只管结局能不能成为工作线的一条输入
- **注意 ①**：裸写「投递资格」只在讲后台结局的一段里作数；跨 topic 引用写正式名
- **注意 ②**：资格在不等于会叫醒。被单独停止过的调用，结局是[不叫醒的输入](#ul-non-waking-input--不叫醒的输入--non-waking-input)

### UL-non-waking-input · 不叫醒的输入 · Non-waking Input

> **中**：**一条已经受理、但不能单独使会话开始一轮工作的[入站到达](#ul-inbound-arrival--入站到达--inbound-arrival)。**
> 会话有未终结的 Run 时，它照常由该 Run 承接；没有时，它留在待处理里，由下一次工作一并承接。
> 现有两种：用户停止一项后台工具时的停止提醒，与被单独停止过的调用的结局。
>
> **EN**: **An inbound arrival that is admitted but cannot, by itself, make the session start
> a run.** When the session has a run that has not ended, that run takes it as usual. When
> there is none, it stays pending and the next run takes it with its first batch. There are
> two kinds now: the stop notice for a background tool that a user stopped, and the outcome
> of a call that was stopped by itself.

- **形态**：变体（父：[入站到达](#ul-inbound-arrival--入站到达--inbound-arrival)）
- **出处**：[会话与工作「一次工作可以等待、恢复和并行调用」](../../product/sessions-and-work/design.md#一次工作可以等待恢复和并行调用)（rev 30）
- **别混**：**它不是被留存的结局。**被留存的结局不成为输入，模型读不到；不叫醒的输入是输入，模型在下一次承接时读到
- **注意**：一条输入叫不叫醒由它的[输入来源](#ul-input-source--输入来源--input-source)决定，在受理时定下，之后不改


### UL-input-source · 输入来源 · Input Source

> **中**：**一个业务向会话登记的、说明「这类输入是谁、凭什么送来」的那份声明。**
> 登记之后这个业务就能给会话送输入，会话不认识它是谁；卸下之后新的输入送不进来，已经受理的不受影响。
> 声明写：名字、给人看的名字、接受哪一类主体、送来的输入能不能单独引起一轮工作。
> 它不写作者角色：一条输入是用户消息还是系统提醒，由送它的主体是不是用户本人决定。
> 登记不等于许可：许不许往某个会话送，每一次受理另外核对。
>
> **EN**: **The declaration a business registers with sessions, stating who sends this kind of
> input and on what grounds.** Once registered, the business can submit inputs and sessions do not
> know who it is. Once withdrawn, new inputs are not admitted and admitted ones are unaffected. The
> declaration gives a name, a label for people, the kind of principal it accepts, and whether its
> inputs can start a run by themselves. It does not give the author role: an input is a user
> message only when the principal that sent it is the user in person. Registration is not
> permission; whether a submission to one session is allowed is checked at every intake.

- **形态**：对象
- **出处**：[会话与工作「别的业务也能把事情交给会话」](../../product/sessions-and-work/design.md#别的业务也能把事情交给会话)（rev 30）
- **别混 ①**：不是[来源标记](record-and-context.md#ul-source-tag--来源标记--source-tag)。来源标记是一条输入身上记着的那个值；输入来源是登记的那份声明，标记的值取自它的名字
- **别混 ②**：不是[通知来源](#ul-notification-source--通知来源--notification-source)。通知来源向通知登记，说的是谁在发事件；输入来源向会话登记，说的是谁在送输入
- **注意**：身份是它的名字，`<领域>.<名字>`。同名的第二份登记失败，不覆盖


### UL-input-fate · 输入的去向 · Input Fate

> **中**：**一条已受理的输入现在在哪一步：还在待处理、被哪一轮工作接下了、那一轮怎样结束、或者它随取消与归档了结了。**
> [接续交接](agent-runtime-loop.md#ul-continuity-handoff--接续交接--continuity-handoff)之后，随工作带走的输入跟着「接着做」那条输入走：那条有什么结局，它就有什么结局。
> 它只从[工作线日志](record-and-context.md#ul-work-thread-log--工作线日志--work-thread-log)算出，中间换没换过会话，答法一样，任一时刻恰有一个答案。会话里最新的一条回复不是它。
>
> **EN**: **Where one admitted input stands now: still pending, taken by which run, how that run
> ended, or closed out by a cancellation or an archive.** After a continuity handoff, an input that
> the work carries along shares the fate of the input that tells the next session to go on. It is
> computed only from the work thread log, in the same way whether or not a handoff took place, and has exactly one answer at any time. The latest reply in the
> session is not it.

- **形态**：视图
- **出处**：[会话与工作「别的业务也能把事情交给会话」](../../product/sessions-and-work/design.md#别的业务也能把事情交给会话)（rev 30）
- **别混**：不是提交的结局。结局答「这一次送，会话接下了没有」；去向答「接下之后它怎样了」


### UL-history-search · 搜历史 · History Search

> **中**：**在一个租户的全部会话历史里，按范围、类型与内容找出具体的消息。**
> 内容条件是一段自己的话（最像的在前，不保证列全）、一个或几个词，或一条正则表达式。每个命中指到一条消息，可以从它往前往后读上下文。
> 它如实说明找全了没有：来不及找完时写明没有找全，不说成没有。
>
> **EN**: **Finding specific messages in all session histories of one tenant by scope, type and
> content.** The content condition is a text of one's own words (the closest messages first, without a
> promise to list all), one or more words, or one regular expression. Each hit points at one message,
> and the history can be read forward and backward from it. It states whether the search was complete:
> when it could not finish, the answer says so and does not say there is none.

- **形态**：过程
- **出处**：[会话与工作「在全部会话里找到说过的话」](../../product/sessions-and-work/design.md#在全部会话里找到说过的话)（rev 30）
- **别混**：不是搜会话。搜会话按标题找会话；搜历史按消息里的字（话、思考与工具调用都算）找到具体的那条消息


### UL-history-index · 历史索引 · History Index

> **中**：**为[搜历史](#ul-history-search--搜历史--history-search)加速的那份索引。**
> 它从各条工作线与各个会话的日志算出，丢了能重算，可以落后于日志。它缩小要看的范围，答一个词有多少条消息含着，并带着从日志抄来的原文：一条消息算不算命中，以这条消息写进日志时的原文为准。
>
> **EN**: **The index that speeds up history search.** It is computed from the work thread logs and the session logs, can be
> rebuilt when lost, and may lag behind the logs. It narrows what has to be looked at, says how many messages hold
> a word, and carries the original text copied from the log: whether a message is a hit is decided by the text it was written to the log with.

- **形态**：视图
- **出处**：[会话与工作「在全部会话里找到说过的话」](../../product/sessions-and-work/design.md#在全部会话里找到说过的话)（rev 30）
- **别混**：不是会话日志。它不保存任何别处没有的事实


### UL-background-call-number · 后台调用短号 · Background Call Number

> **中**：**[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)给一项[后台执行](execution-and-outcome.md#ul-background-execution--后台执行--background-execution)的编号：`b` 加它在这条工作线里转后台的先后。**
> 它在这次调用转后台时定下，工作线内唯一，不复用，重放与接续交接之后不变。人和 agent 用它指认一项后台执行；
> 它不是调用的身份，出了这条工作线没有意义。
>
> **EN**: **The number that a work thread gives to one background execution: `b` and the order in
> which the call moved to the background in this work thread.** It is fixed when the call moves to
> the background. It is unique in the work thread, is not used again, and does not change on
> replay or after a continuity handoff. People and agents use it to point at one background execution. It is not the
> identity of the call and has no meaning outside this work thread.

- **形态**：属性
- **出处**：[工具执行「前台和后台是等待与交付方式」](../../product/tool-execution/design.md#前台和后台是等待与交付方式)（rev 20）
- **别混**：**它不是调用引用。**调用引用是 Tool 认得的身份，跨会话有效；短号只在一条工作线里指认一项

### UL-inbound-target · 投递目标 · Inbound Target

> **中**：**[连接件](capabilities-and-composition.md#ul-connector--连接件--connector)的一项[落点与身份类](capabilities-and-composition.md#ul-setting-category--设置项类别--setting-category)设置：它送进来的外部消息进哪个[会话](agent-runtime-loop.md#ul-session--会话--session)。**
> **它是连接件[两种投递方式](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#两种投递方式动作主体不同)里 ①「已有的会话开口接收」那一路的配置，本版只指一个已有的会话**——走这一路送进来的都落进那一个；按对面的线程分进不同会话，本版没有。
> **连接件的事件经受理开出一个新会话是另一种方式（②）**，它的配置是触发会话的默认运行模式，不是这一项；受理怎么开那个新会话归 PF-014，新会话怎么建归 PF-015。
> 各层按持有配值，**工作区那一级配不了它**。
>
> **EN**: **A placement-and-identity setting on a connector: which session the external messages it
> brings in go to.** **It configures mode ① of the connector's two delivery modes — an existing session
> opening itself to receive — and in this version names exactly one existing session**; everything delivered
> that way lands there, and splitting the far side's threads across sessions does not exist in this version.
> **A connector event opening a new session through intake is the other mode (②)**, configured by the default
> run mode for triggered sessions, not by this entry; how intake opens that session belongs to PF-014 and how
> the session is created to PF-015. Layers assign it through their holdings; **the workspace level cannot set
> it**.

- **产品状态**：随连接件存在性讨论搁置，保留为条件性定义，不构成当前交付承诺。
- **形态**：属性
- **出处**：[PF-002 §4 Connector](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#connector) · [两种投递方式](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#两种投递方式动作主体不同) ·
  [§5.2 设置项分四类](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#设置项分四类资产声明每一项时必须标类别)（rev 32） ·
  [PF-014 §5.7 穷举一](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-014-inbound-intake-and-queueing/design.md#57-穷举一什么会让队列从空变成非空)（rev 14）
- **别混 ①**：**不是[交付面](#ul-delivery-surface--交付面--delivery-surface)**（Delivery Surface）——那是人碰到这个系统的那一面，这里是连接件把外面的消息送往哪里
- **别混 ②**：**不是[连接目标](capabilities-and-composition.md#ul-connection-target--连接目标--connection-target)**——那是 MCP 接入点往外连到哪，方向相反
- **注意**：送进来的消息**受理之后怎么走**，归[入站到达](#ul-inbound-arrival--入站到达--inbound-arrival)那一套，与它无关

### UL-business-flow-extension-point · 业务流程拓展点 · Business Flow Extension Point

> **中**：**业务流程上一个开放的位置，挂在那里的东西可以拦住一次请求，
> 但不改变任何已经落定的事实。**它产出的是**业务流程上的增量价值**，
> **不是[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)上的增量**——
> **对会话日志不产生任何持久化影响**，这是它的定义性质，不是实现细节。
>
> **EN**: **An open position on a business flow, where what is attached may hold up a
> request without altering any fact already committed.** What it produces is **added value
> in the business flow**, not an increment to the session log: **it leaves no persistent
> mark on that log at all** — a defining property, not an implementation detail.

- **形态**：位置
- **出处**：[PF-015 §4 业务流程拓展点](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#业务流程拓展点) · [§6.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#66-跑题只提醒不阻拦)（rev 21）
- **⚠️ 别混**：**它不是 [Loop 拓展点](agent-runtime-loop.md#ul-loop-extension-point--loop-拓展点--loop-extension-point)**——
  **那一类只能靠改会话日志起作用**，这一类恰恰一个字都不能改。
  两者是**并列的两类拓展点**，不是同一类的两个位置
- **注意 ①**：**被拦下的东西，系统不持有。**它没有被
  [受理](#ul-inbound-arrival--入站到达--inbound-arrival)，
  **请求就地返回给发起方，到此为止**；用户若再来，那是**全新的一次请求**
- **注意 ②**：**因此「一直不确认」没有后果**——没有待办、没有草稿、没有超时，什么都没留下
- **注意 ③**：**这一类拓展点归会话一侧拥有**：消息持久化归会话，所以消息持久化前后对输入的处理，例如斜杠命令的展开、脱敏与否决，挂在这一类拓展点上，不挂在 [Loop 拓展点](agent-runtime-loop.md#ul-loop-extension-point--loop-拓展点--loop-extension-point)上。已有实例是[会话跑题的提醒](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#66-跑题只提醒不阻拦)。归属的裁定见 [C-61](../conflicts.md#c-61斜杠命令受理依赖已移除的位置)
- **注意 ④**：它是[拓展点](architecture-core-and-extension.md#ul-extension-point--拓展点--extension-point)的一种，宿主是会话

### UL-control-command · 控制指令 · Control Command

> **中**：**用户对正在发生的事、或对[待处理消息队列](agent-runtime-loop.md#ul-pending-message-queue--待处理消息队列--pending-message-queue)本身的一次直接处置。**
> 三条性质合起来才是它：**它不是内容**（不进 agent 的上下文去被理解，
> 它改的是执行权或队列本身）、**它不排队**（排队的意思是「等一个合适的时候」，
> 而它要的恰恰是现在）、**它的语义归定义那个动作的 topic**。
> 它交给控制处理方，不经输入受理；控制的意图记进会话日志，重试认回原来的那一条。
>
> **EN**: **A user's direct disposition of what is happening, or of the pending message
> queue itself.** Three properties together constitute it: it is **not content** (it
> never enters the agent's context to be interpreted; it changes execution rights or
> the queue), it **does not queue** (queueing means waiting for a suitable moment, and
> what it wants is precisely *now*), and **its meaning belongs to whichever topic
> defines that action**. It goes to whoever handles the control and does not pass through Intake. Its intent is recorded
> in the session log, and a retry finds the original command again.

- **形态**：对象
- **出处**：[会话与工作「插队、取消工作和归档有不同影响范围」](../../product/sessions-and-work/design.md#插队取消工作和归档有不同影响范围)（rev 30） ·
  [提交输入后，知道系统是否已经接下工作](../../product/sessions-and-work/design.md#提交输入后知道系统是否已经接下工作) ·
  [在协作历史中看清发生过什么](../../product/sessions-and-work/design.md#在协作历史中看清发生过什么)（日志记录控制意图与实际结局） ·
  [J-SW06 插队或停止指定范围的工作](../../product/sessions-and-work/design.md#j-sw06-插队或停止指定范围的工作)（控制重试认回原事实）（rev 30）
- **别混 ①**：**与[斜杠命令](capabilities-and-composition.md#ul-slash-command--斜杠命令--slash-command)不是一回事。**
  绑定提示词或 skill 的斜杠命令是**内容**——它要 agent 去做一件事，因此进队列；
  绑定系统业务流程的那种不进队列，但它触发的是一条业务流程、留一条记录，也不是处置；
  控制指令是**处置**。**判据是问一句：它是内容还是处置？**
- **别混 ②**：**「敲键盘」不是一类到达**，它是**发出一条控制指令的一种敲法**——
  同一条指令可以敲键盘发、点按钮发、调接口发
- **别混 ③**：**不是[入站到达](#ul-inbound-arrival--入站到达--inbound-arrival)。**到达会成为会话消息，控制指令不会
- **注意**：**本条只定这三条共同性质，不发明任何一条具体指令。**
  [取消与强制停止](agent-runtime-loop.md#ul-forced-stop--强制停止--forced-stop)、[插队](#ul-queue-jump--插队--queue-jump)各有各的拥有者

### UL-queue-jump · 插队 · Queue Jump

> **中**：用户发出的一条[控制指令](#ul-control-command--控制指令--control-command)，
> 意思是**「这句话我要现在就被看到」**。它做**三件事，要么一起成立、要么都不成立**：
> 按**最大程度保留**的原则处置 loop 正停着的那一步、
> 把用户这句话（它是一条普通的[入站到达](#ul-inbound-arrival--入站到达--inbound-arrival)）放到[待处理消息队列](agent-runtime-loop.md#ul-pending-message-queue--待处理消息队列--pending-message-queue)的**队首**、
> 落下相应的占位与提醒**让 agent 知道刚才发生了什么、为什么**。
>
> **EN**: A user's control command meaning **"I want this seen right now."** It does
> **three things, all or none**: it disposes of whatever step the loop is stopped at,
> under the principle of **preserving as much as possible**; it puts the user's
> sentence, which is an ordinary inbound arrival, **at the head** of the pending message queue; and it records the
> corresponding placeholders and reminders so **the agent knows what just happened and
> why**.

- **形态**：变体（父：[控制指令](#ul-control-command--控制指令--control-command)）
- **出处**：[会话与工作「插队、取消工作和归档有不同影响范围」](../../product/sessions-and-work/design.md#插队取消工作和归档有不同影响范围)（rev 30）
- **别混 ①**：**它不终止[运行](agent-runtime-loop.md#ul-run--运行--run)。**
  这是它与**取消**最要紧的差别：取消让运行落终态，
  **插队只是把运行推到下一次取消息那一点**，运行一直活着
- **别混 ②**：**名字容易误导：它插的不是别人的位置，是时间。**
  队首那一项是它的落脚处，**不是它的目的**——两条路最终都走到同一个地方（取一批消息），
  插队只是**把中间那段间隔压到最短**
- **注意 ①**：**它是系统唯一的加急通道**，[不设第二种优先级](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#先到先处理只有一个例外)
- **注意 ②**：**它会解除 loop 里各种等待态**，其中悬着的[决策卡片](#ul-decision-card--决策卡片--decision-card)
  按「**人明确拒绝回复**」处置——**取消视作拒绝是无副作用可逆的，反过来不是**
- **注意 ③**：**被它中断的模型回复不交出动作**——参数已经收齐、还没执行的工具调用也不执行，
  留在那条被中断的消息里，agent 读完新话自己决定要不要重新发起（[PF-014 §5.4](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-014-inbound-intake-and-queueing/design.md#54-插队停在哪就怎么办)）

## 人从哪一面碰到它

### UL-delivery-surface · 交付面 · Delivery Surface

> **中**：系统把[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)与[工作线日志](record-and-context.md#ul-work-thread-log--工作线日志--work-thread-log)**投影给人看**、
> 并把**人做的事送进[受理](#ul-inbound-arrival--入站到达--inbound-arrival)**的那一面的总称。
> **两条性质缺一不可**：**它不持有任何领域事实**——屏上的每一条都指得回日志里的一条，
> 它提交的每一件事都成为一条[入站到达](#ul-inbound-arrival--入站到达--inbound-arrival)、
> 一条卡片答复或一条[控制指令](#ul-control-command--控制指令--control-command)；
> **它也没有自己的领域语义**——凡是在它上面能做的事，**都是别处已经定义过的动作**，它不新开任何通路。
> **有两种：装在用户自己机器上的命令行应用，以及桌面应用。**
>
> **EN**: The class of surfaces through which the system **projects the session log and the work thread log to a
> person** and **feeds what that person does into intake**. **Two properties, both
> required**: it **holds no domain fact of its own** — every line on screen points back to
> an entry in the log, and everything it submits becomes an inbound arrival, a card answer
> or a control command; and it **has no domain semantics of its own** — every action
> available on it **is one defined elsewhere**, and it opens no new path. **There are two
> kinds: a command-line application installed on the user's own machine, and the desktop
> application.**

- **形态**：总称
- **出处**：[PF-016 §4 交付面](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#交付面) ·
  [§5.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#53-屏上的每一条都指得回日志里的一条) ·
  [§5.4](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#54-人做的每一件事走的都是已有的路)（rev 13） ·
  [桌面应用「产品需求描述」](../../product/desktop-application/design.md#产品需求描述)（rev 24）
- **⚠️ 别混**：**不是[会话据点](grounding-and-isolation.md#ul-session-base--会话据点--session-base)。**
  据点是这些会话事实**所在的那一处**，交付面**什么都不持有**；
  同一处据点上**可以同时开着好几处**在用它
- **注意**：**「一次使用」不是一个有身份的东西**——各自的滚动位置、打了一半的草稿，**退出即消失**，
  产品不给它们任何身份；要说的一切都挂在[登录状态](subjects-and-ownership.md#ul-login-state--登录状态--login-state)与会话据点上

### UL-presentation-form · 呈现形式 · Presentation Form

> **中**：[交付面](#ul-delivery-surface--交付面--delivery-surface)把**同一份事实交给读者的形式**，
> **恰有两种**：**人读**——排版、着色、可以原地更新的那一份，给坐在屏前的人；
> **机读**——逐条、可被解析的那一份，给脚本、CI 或另一个程序。
> 两种形式消费的是**同一份[会话日志投影](record-and-context.md#ul-session-log-projection--会话日志投影--session-log-projection)、
> 走的是同一条受理**，差别只在怎么交出去：**同一个场景用两种形式各跑一遍，
> 日志上留下的[记录条目](record-and-context.md#ul-record-entry--记录条目--record-entry)序列必须一样。**
>
> **EN**: The form in which a delivery surface hands **the same facts** to its reader.
> **Exactly two**: **human-readable** — laid out, coloured and updatable in place, for the
> person at the screen; and **machine-readable** — line by line and parseable, for a script,
> a CI job or another program. Both consume **the same session-log projection and go through
> the same intake**, differing only in how the facts are handed over: **running one scenario
> once in each form must leave the identical sequence of record entries in the log.**

- **形态**：状态
- **出处**：[PF-016 §4 呈现形式](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#呈现形式) ·
  [§5.5](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#55-两种呈现形式同一份事实)（rev 13）
- **⚠️ 别混**：**不是[会话运行模式](agent-runtime-loop.md#ul-session-run-mode--会话运行模式--session-run-mode)。**
  那是「**本该问人的那一刻改怎么办**」，是会话的事，**改变领域行为**；
  这一条是「**这份事实交给谁读**」，是交付面的事，**一个字都不改**
- **注意**：**它不是「两个功能」**，是同一个东西的两种读法。做成两个，两边迟早对不上——
  而对不上的那一天，**脚本跑出来的「成功」与人看到的「失败」会同时成立**

### UL-look-and-feel-preference · 观感偏好 · Look-and-Feel Preference

> **中**：[交付面](#ul-delivery-surface--交付面--delivery-surface)上那些
> **只影响「看起来怎么样、用起来顺不顺手」的选择**——配色与主题、键位、一屏保留几轮、
> 要不要去掉装饰只给线性文本。**判据只有一条**：
> **在 [agent loop](agent-runtime-loop.md#ul-agent-loop--agent-loop--agent-loop) 内，
> 模型、工具、拓展点这三个角色没有一个消费它。**
> **因此改它不改变任何领域行为**：同一个场景换一种配置跑，记录条目序列一模一样。
> **它是[个人 context](scope-and-resolution.md#ul-personal-context--个人-context--personal-context) 的一部分，由账号承载、跟着人走。**
>
> **EN**: The choices on a delivery surface that **only affect how it looks and how it feels
> to use** — colour scheme and theme, key bindings, how many turns stay on screen, whether
> decoration is dropped in favour of plain linear text. **One criterion decides membership**:
> **inside the agent loop, none of the three roles — the model, the tools, the extensions —
> consumes it.** **Changing it therefore changes no domain behaviour**: the same scenario
> leaves the identical sequence of record entries either way. **It is part of the personal
> context, carried by the account and travelling with the person.**

- **形态**：属性
- **出处**：[PF-016 §4 观感偏好](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#观感偏好) ·
  [§6.12](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#612-观感偏好不改变任何领域行为)（rev 13）
- **⚠️ 别混**：**不是[元 runtime context](scope-and-resolution.md#ul-meta-runtime-context--元-runtime-context--meta-runtime-context)
  必需感知里的「账号偏好」**（语言 · 时区 · 地区 · 明暗风格一类）——
  **那些是要被 agent 感知的**，[已经是每个会话必带的一项](../../product/runtime-context/design.md#3-必需感知按内容及消费者供给)，
  **不在这里，也不由这里定**；两者同样由账号承载（[C-26 的处置](../conflicts.md#现有冲突)），但一个进会话、一个不进
- **注意**：[宿主不是词条的字段](../conventions.md#形态这个词指的是哪一类东西)——「由账号承载」写进定义，
  是因为[PF-016 明文把它归进个人 context](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#观感偏好)，
  那是所指的一部分，不是架构分解的结论

---

### UL-public-observation · 公开观察 · Public Observation

> **中**：**[公开协议](architecture-core-and-extension.md#ul-public-protocol--公开协议--public-protocol)里的一类成员，与操作并列。**
> 客户端发一次调用建立它，之后服务端按顺序一帧一帧送出某项状态的进行中投影，直到带着原因结束。
> 它不另存一份：断了就重新建立，内容从上游重新算出。客户端发给服务端的一切仍然走操作。
>
> **EN**: **One kind of member of a public protocol, beside operations.** The client establishes
> it with one call. The server then sends, frame by frame and in order, the live projection of
> some state, until the observation ends with a reason. It keeps no copy: after a disconnect the
> client establishes it again, and the content is computed again from its source. Everything from
> the client to the server still goes through operations.

- **形态**：视图
- **出处**：[RFC-0015「概念」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0015-access-dynamic-registration.md#1-概念) ·
  [「观察中枢」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0015-access-dynamic-registration.md#观察中枢)（revision 1，PanQiWei 2026-11-12 采用）
- **别混 ①**：不是[工程遥测](record-and-context.md#ul-engineering-telemetry--工程遥测--engineering-telemetry)。
  工程遥测是给工程诊断留的记录；公开观察是给客户端看的进行中状态。
- **别混 ②**：观察者收到一帧，不表示业务已经消费了这一帧里的内容。
- **别混 ③**：不是实时媒体的通道。观察送的是事实，每一帧都要有着落；通道送的是媒体，晚到就丢。

---

### UL-app-shell · 界面外壳 · App Shell

> **中**：**一种应用形态自己的那部分界面代码**：窗口、导航，以及它声明的
> [界面插入位置](#ul-ui-slot--界面插入位置--ui-slot)。它是承载[界面模块](#ul-ui-module--界面模块--ui-module)的一方，
> 不含任何领域的代码。去掉一个领域的界面模块，外壳照常运行。
>
> **EN**: **The part of the user interface code that belongs to one application form**: the
> window, the navigation, and the UI slots that it declares. It is the host of UI modules and
> contains no code of any domain. When the UI module of a domain is removed, the shell still runs.

- **形态**：属性
- **出处**：[RFC-0015「概念」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0015-access-dynamic-registration.md#1-概念) ·
  [「外壳与界面模块」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0015-access-dynamic-registration.md#外壳与界面模块)（revision 1，PanQiWei 2026-11-12 采用）
- **别混**：不是执行环境里的 shell，也不是名叫 Shell 的工具。英文正式名带 `App`。

---

### UL-ui-module · 界面模块 · UI Module

> **中**：**一个领域在客户端的界面部分**，是客户端装配树上的一个 Cordis 插件。
> 它声明自己依赖哪些[公开协议](architecture-core-and-extension.md#ul-public-protocol--公开协议--public-protocol)的客户端，
> 并往[界面插入位置](#ul-ui-slot--界面插入位置--ui-slot)里放东西。它依赖的协议在
> [协议可用性](reach-and-availability.md#ul-protocol-availability--协议可用性--protocol-availability)里出现时它加载，
> 消失时它卸载，它放的东西随之撤掉。
>
> **EN**: **The user interface part of one domain on the client**, a Cordis plugin on the client
> assembly tree. It declares which public protocol clients it depends on, and it puts content into
> UI slots. It loads when the protocols it depends on appear in the protocol availability, and it
> unloads when they disappear. What it put into the slots is removed with it.

- **形态**：属性
- **出处**：[RFC-0015「概念」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0015-access-dynamic-registration.md#1-概念) ·
  [「外壳与界面模块」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0015-access-dynamic-registration.md#外壳与界面模块)（revision 1，PanQiWei 2026-11-12 采用）
- **别混**：不是协议客户端。协议客户端是一个协议在客户端的一组方法；界面模块是用这些方法画界面的那部分。

---

### UL-ui-slot · 界面插入位置 · UI Slot

> **中**：**[界面外壳](#ul-app-shell--界面外壳--app-shell)声明的、[界面模块](#ul-ui-module--界面模块--ui-module)可以往里放东西的一个具名位点。**
> 它由外壳的契约在设计时列出，不在运行期创建。种类是「只放一个」或「放一列」。
>
> **EN**: **A named point that an app shell declares, where UI modules can put content.** The
> shell contract lists the slots at design time; they are not created at run time. A slot holds
> either one item or a list of items.

- **形态**：位置
- **出处**：[RFC-0015「概念」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0015-access-dynamic-registration.md#1-概念) ·
  [「外壳与界面模块」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0015-access-dynamic-registration.md#外壳与界面模块)（revision 1，PanQiWei 2026-11-12 采用）
- **别混**：不是 [Loop 拓展点](agent-runtime-loop.md#ul-loop-extension-point--loop-拓展点--loop-extension-point)。
  Loop 拓展点在 agent loop 的运行流程上；界面插入位置在客户端的界面上。
- **注意**：它是[拓展点](architecture-core-and-extension.md#ul-extension-point--拓展点--extension-point)的一种，宿主是界面外壳，放进来的一项来自界面模块。

---

### UL-ui-part · 界面部位 · UI Part

> **中**：**界面上一种有名字、可以被指认的东西**，由画它的[界面模块](#ul-ui-module--界面模块--ui-module)声明：
> 名字、给人看的叫法、一句说明、它可以出现在哪些界面部位里。
> 同一种界面部位可以同时在屏幕上画好几处。人指的、agent 改的，按这个名字说。
>
> **EN**: **A named kind of thing on the user interface that can be pointed at**, declared by the
> UI module that draws it: a name, a label for people, a one-line summary, and the UI parts it can
> appear in. One UI part can be drawn in several places on the screen at once. What a person points
> at and what the agent changes are named by this name.

- **形态**：位置
- **出处**：[桌面应用：开发模式](../../product/desktop-application/design.md#开发模式)（rev 24）
- **别混**：不是[界面插入位置](#ul-ui-slot--界面插入位置--ui-slot)。界面插入位置是界面模块往里放东西的地方；界面部位是画出来、能被指认的东西。
- **注意**：屏幕上的一处是它此刻的一个实例，没有名字，也没有跨时间的身份。一个没有声明名字的页面元素不是界面部位。

---

### UL-interface-inspection · 界面检视 · Interface Inspection

> **中**：**agent 向一个连着的客户端问界面长什么样的那一次问答：点名的一页在点名的模式下会是什么样，或人此刻在这个客户端上看到的是什么样。**
> 答案是一张图、这一刻的结构（画着的部位与每一处的字、框），或两样都有。模式是明暗、字号档、皮肤与内容区的宽高。
> 它没有效果：人正在看的页面、焦点、输入框里的字与本机记着的选择都不变。没有客户端连着时，答案是客户端不在。
>
> **EN**: **One question an agent puts to a connected client about how its interface looks: how the named page would look in the named mode, or what the person sees on that client now.**
> The answer is one image, the structure at that moment (the UI parts drawn and the text and box of each place), or both. The mode is the theme, the type scale, the skin, and the width and height of the content area.
> It has no effect: the page the person is looking at, the focus, the text in the input and the choices kept on the device do not change. With no client connected, the answer is that no client is there.

- **形态**：过程
- **出处**：[桌面应用：agent 给应用加东西](../../product/desktop-application/design.md#agent-给应用加东西)、[开发模式](../../product/desktop-application/design.md#开发模式)（rev 24）
- **别混**：不是执行环境的屏幕截取（那是服务端那台机器的屏幕）；「此刻」只看人用的那扇窗，不看整块屏幕；不是[界面开发模式](#ul-ui-developer-mode--界面开发模式--ui-developer-mode)里人的选取，也不在人的屏幕上标东西。

---

### UL-interface-tryout · 界面试用 · Interface Tryout

> **中**：**agent 在一个连着的客户端上、在这个租户自己持有的 plugin 画的那一块界面里做几个动作的那一次问答：点一下、输入字、按键。**
> 答案是做完之后这一块的样子，或这一块里的代码出错的原因。动作在另画的那一页上做，人正在看的页面、焦点与输入框里的字都不变；
> 这一块里的代码照常运行，它引起的事真的发生。别的界面不在它的范围里：那些只能[检视](#ul-interface-inspection--界面检视--interface-inspection)。
> 没有客户端连着、或那一块没有画出来时，答案是做不了与原因。
>
> **EN**: **One exchange in which an agent does a few actions on a connected client, inside the part of the interface
> drawn by a plugin that this tenant holds: a click, typed text, a key press.**
> The answer is how that part looks after the actions, or the reason when the code in that part failed. The actions run on a
> page that is drawn separately. The page the person is looking at, the focus and the text in the input do not change.
> The code in that part runs as usual, and what it causes does occur. No other interface is in scope: an agent can only
> [inspect](#ul-interface-inspection--界面检视--interface-inspection) those. With no client connected, or when that part is not
> drawn, the answer is that the tryout cannot be done, with the reason.

- **形态**：过程
- **出处**：[桌面应用：agent 给应用加东西](../../product/desktop-application/design.md#agent-给应用加东西)（rev 24）
- **别混 ①**：不是[界面检视](#ul-interface-inspection--界面检视--interface-inspection)。检视没有效果；试用里 plugin 的代码照常运行，它存的、发出的都真的发生
- **别混 ②**：不是外壳的动作（命令、按键与面板里的一项）。外壳的动作是人能点名的一条命令；界面试用是 agent 在一块界面里做的点、输入与按键

### UL-ui-developer-mode · 界面开发模式 · UI Developer Mode

> **中**：**一个图形[交付面](#ul-delivery-surface--交付面--delivery-surface)上的开关。**
> 开着时，人可以在界面上选取[界面部位](#ul-ui-part--界面部位--ui-part)，把选中的随消息交给 agent。
> 关着时，交付面的行为与没有这个开关时相同。正文里没有歧义时简称「开发模式」。
>
> **EN**: **A switch on a graphical delivery surface.** While it is on, a person can pick UI parts
> on the interface and hand the picks to the agent with a message. While it is off, the surface
> behaves as if the switch did not exist.

- **形态**：状态
- **出处**：[桌面应用：开发模式](../../product/desktop-application/design.md#开发模式)（rev 24）
- **别混**：不是应用的开发构建，也不是给开发者调试用的检查器。它是给使用者的。

---

### UL-ui-selection · 界面选择 · UI Selection

> **中**：**一条输入里的一部分：人在一个[交付面](#ul-delivery-surface--交付面--delivery-surface)上选中的一组[界面部位](#ul-ui-part--界面部位--ui-part)的各一处，每处带一个序号。**
> 它记下每一处是哪个界面部位、是同类里的第几处、画的是什么。输入被受理之后它不变。
>
> **EN**: **A part of one input: the places of UI parts that a person picked on one delivery
> surface, each with a number.** For each place it records which UI part it is, which one of its
> kind it is, and what it draws. It does not change after the input is accepted.

- **形态**：属性
- **出处**：[桌面应用：开发模式](../../product/desktop-application/design.md#开发模式)（rev 24）
- **别混**：不是人写的字里的引用。它和人写的字分开，标题与搜索不含它。
- **注意**：它是选中那一刻的记录。之后界面变了，它不变。还没随消息发出去的那一份只在交付面里，不是输入的一部分。

---

### UL-asset-page · 资产页 · Asset Page

> **中**：**桌面应用里人管理本租户各类资产的那一部分。**
> 它按资产的类别分开，每一类在左边的一条栏里占一行。它自己只有页标题与这条栏；选中一行，右边是那一类的[资产类别页面](#ul-asset-category-page--资产类别页面--asset-category-page)。
> 一份资产自己的设置在这里改，不在「设置」那一部分。
>
> **EN**: **The part of the desktop application where a person manages the assets of the tenant.**
> It is divided by asset category, and each category has one row in a rail on the left. The page
> itself has only a title and this rail. When a row is selected, the asset category page of that
> category shows on the right. A person changes the
> settings of an asset here, not in the Settings part.

- **形态**：位置
- **出处**：[桌面应用「资产」](../../product/desktop-application/design.md#资产)（rev 24）
- **别混**：不是「设置」那一部分：设置只放不属于任何一份资产的设置项。
  不是[界面插入位置](#ul-ui-slot--界面插入位置--ui-slot)：它是资产的界面模块放进外壳「页面」这个位置里的一项。

---

### UL-asset-category-page · 资产类别页面 · Asset Category Page

> **中**：**一类资产在[资产页](#ul-asset-page--资产页--asset-page)里自己的那一页。**
> 它由这一类资产的[界面模块](#ul-ui-module--界面模块--ui-module)带来，画什么、怎样排由这一类自己定。
> 这一类没有带来时用通用的页面：列出这个租户这一类正持有的资产，点开一份看它的[资产简介](capabilities-and-composition.md#ul-asset-summary--资产简介--asset-summary)、内容与设置项，这一类给[资产全貌](capabilities-and-composition.md#ul-asset-portrait--资产全貌--asset-portrait)时还看它的全貌，并在这里新建、禁用、启用、移除；一份 plugin 带来的这一类条目也列在这里，标着来自哪份 plugin，只能看，回到那份 plugin 的页去改。同一类至多一页。简称类别页面。
>
> **EN**: **The page that one asset category has inside the asset page.** The UI module of that
> category brings the page, and the category decides what the page shows and how. When the
> category brings no page, a general page is used. The general page lists the assets of that
> category that the tenant holds. A person opens one asset to see its asset summary, its content
> and its setting entries, and its asset portrait when the category gives one, and creates, disables, enables and removes assets there. The entries of
> that category that a plugin brought are listed there too, marked with the plugin they came from;
> they can only be looked at, and are changed on the page of that plugin. One category has at most
> one page.

- **形态**：视图
- **出处**：[桌面应用「资产」](../../product/desktop-application/design.md#资产)（rev 24）
- **别混**：不是资产本身，也不存任何事实：页面上的每个值取自服务端此刻的答复。
  有没有这一页只说明这次部署装没装这一类的界面，不说明这个人许不许用这一类资产。
- **注意**：它是放进资产页的[拓展点](architecture-core-and-extension.md#ul-extension-point--拓展点--extension-point)的一项[拓展贡献](architecture-core-and-extension.md#ul-extension-contribution--拓展贡献--extension-contribution)。

---

### UL-asset-governance-port · 资产治理口 · Asset Governance Port

> **中**：**资产的界面模块交给一类资产的界面模块的一个口。**
> 经它拿得到：这一类资产在一个租户下有哪些份，每一份的[资产简介](capabilities-and-composition.md#ul-asset-summary--资产简介--asset-summary)、内容、设置项与它们此刻的值，改与清除这些值的操作，新建、启用、禁用、移除一份资产的操作，以及现成的默认部件。
> 类别的界面模块声明自己要的形状，资产的界面模块来适配，应用的装配把它交过去；两个界面模块互不导入。
>
> **EN**: **A port that the UI module of assets gives to the UI module of one asset category.**
> Through it the category gets the assets of that category in one tenant, the asset summary, the
> content and the setting entries of each asset with their current values, the operations that
> change or clear those values, the operations that create, enable, disable and remove an asset,
> and ready-made default parts. The UI module of the category declares the shape that it needs. The
> assets UI module adapts to that shape, and the application assembly passes the port on. The
> two UI modules do not import each other.

- **形态**：位置
- **出处**：[跨系统技术约定「拓展点的共同契约」](../../../../docs/architecture/cross-cutting-concepts.md#拓展点的共同契约)（PanQiWei 2026-11-17 交办定义，卡 #1332）
- **别混**：不是[公开协议](architecture-core-and-extension.md#ul-public-protocol--公开协议--public-protocol)：它不隔着网络，在客户端的同一棵插件树上。
  不是[拓展点](architecture-core-and-extension.md#ul-extension-point--拓展点--extension-point)：拓展点让贡献流向宿主，它让宿主的能力流向贡献方。
  规则不由它判：一项能不能改、秘密给不给，都由服务端的答复说。

---

### UL-agent-figure · Agent 形 · Agent Figure

> **中**：**桌面应用里代表 agent 的那一个墨圆**：一支毛笔写出，留一个口。
> 屏幕上同一时刻只有一个。它在窗口里坐在[形座位](#ul-figure-seat--形座位--figure-seat)上，用自己的笔画说出它代表的会话此刻在做什么，并在口外写出[待答数](#ul-awaiting-answer-count--待答数--awaiting-answer-count)。
> 人可以把它拿起来；拿出窗口放下，它留在桌面上，画在[桌面层](#ul-desk-layer--桌面层--desk-layer)里，仍然是这一个。
> 人看着某个会话时，它代表这个会话的 agent；人没在看任何会话时，它代表这个租户的全部会话。
> 它不存任何事实：它的样子每次从会话报出的状态与待答数算出。简称形。
> 一套[皮肤](capabilities-and-composition.md#ul-skin--皮肤--skin)可以换它看起来的样子；它是哪一个、坐在哪、代表谁、在做什么时怎样表示，都不因此改变。
>
> **EN**: **The one ink circle that stands for the agent in the desktop application.** One brush
> stroke writes it, and it has an open gap. The screen shows exactly one at a time. In the window it
> sits on a figure seat. Its own strokes show what the session it stands for is doing now. It writes
> the awaiting-answer count outside its gap. A person can lift it. When the person drops it outside
> the window, it stays on the desktop. The desk layer draws it there, and it is still the same one. When the person looks at a session, it stands for the agent
> of that session. When the person looks at no session, it stands for all sessions of the tenant.
> It keeps no facts. Each time, the application computes its look from the state that sessions
> report and from the awaiting-answer count.
> A [skin](capabilities-and-composition.md#ul-skin--皮肤--skin) can change how it looks. Which figure it is, where it sits, what it
> stands for and what it shows of the work stay the same.

- **形态**：视图
- **出处**：[桌面应用「Agent 在屏幕上的形」](../../product/desktop-application/design.md#agent-在屏幕上的形)（rev 24）
- **别混**：不是图标、头像或产品标志。不是 agent 本身：形只是 agent 在桌面应用里的样子，不带 agent 的任何事实。
  在桌面上的形不是另一个东西：它离开的座位空着，回去时还是坐那个座位。

---

### UL-figure-seat · 形座位 · Figure Seat

> **中**：**界面里给 [Agent 形](#ul-agent-figure--agent-形--agent-figure)留出的一处固定位置。**
> 座位自己不画任何东西，只给出一个中点。桌面应用的登录门与[正面](#ul-application-face--应用的面--application-face)上有四个：登录门的上方（门）、正面侧栏的左上角（家）、正面对话页的头部（对话头）、对话页通话舞台的正中（通话舞台，通话中人打开专注时才有）。
> 人在反面时，形坐在反面上的座位上，那个座位由[画布](#ul-canvas--画布--canvas)放在纸的中间。收起的那一面不给形座位。
> 几个座位同时看得见时，形坐优先级最高的那一个；形离开的座位上什么都不留。
>
> **EN**: **A fixed place in the interface for the agent figure.** A seat draws nothing
> itself and only gives a centre point. The sign-in gate and the front face of the desktop
> application have four seats. The gate is above the sign-in gate. Home is the top-left corner of
> the sidebar on the front face. The conversation header is in the header of the conversation page
> on the front face. The call stage is the centre of the call stage of the conversation page, and
> is there only while the person has focus open in a call. When the person is on the back face, the figure sits on the seat of the back
> face, which the canvas puts in the middle of its sheet. The hidden face gives the figure no seat.
> When several seats are visible, the figure sits on the one with the highest priority. A seat that
> the figure left shows nothing.

- **形态**：位置
- **出处**：[桌面应用「Agent 在屏幕上的形」](../../product/desktop-application/design.md#agent-在屏幕上的形) · [「两面与翻面」](../../product/desktop-application/design.md#两面与翻面)（rev 24） ·
  [画布「应用的两面」](../../product/canvas/design.md#应用的两面)（rev 2）
- **别混 ①**：不是[界面插入位置](#ul-ui-slot--界面插入位置--ui-slot)：插入位置里放的是界面模块的一项；座位上只坐形。
- **别混 ②**：画布中间的座位不叫家。家只指正面侧栏左上角的那一个座位。

---

### UL-figure-port · 形口 · Figure Port

> **中**：**[界面外壳](#ul-app-shell--界面外壳--app-shell)交给[界面模块](#ul-ui-module--界面模块--ui-module)的一个口**：
> 界面模块经它报出它代表的会话此刻在做什么，以及它算出的[待答数](#ul-awaiting-answer-count--待答数--awaiting-answer-count)；外壳把各个模块的报告合起来，画出 [Agent 形](#ul-agent-figure--agent-形--agent-figure)。
> 报告绑在报告方的作用域上，报告方卸载时撤掉。报告只交数据，没有结果。
>
> **EN**: **A port that the app shell gives to UI modules.** Through it, a UI module reports what
> the session it stands for is doing now. It also reports the awaiting-answer count that it
> computed. The shell
> combines the reports of all modules and draws the agent figure. A report is bound to the scope of
> the module that made it and is withdrawn when that module unloads. A report hands over data only
> and has no result.

- **形态**：位置
- **出处**：[桌面应用「Agent 在屏幕上的形」](../../product/desktop-application/design.md#agent-在屏幕上的形)（rev 24）
- **别混**：不是[资产治理口](#ul-asset-governance-port--资产治理口--asset-governance-port)：那个口让宿主的事实与操作流向贡献方；形口让贡献方的数据流向外壳。
  报了一条不表示人看到了。
- **注意**：它是[宿主交给贡献方的口](../../../../docs/architecture/cross-cutting-concepts.md#宿主交给贡献方的口)的一个，宿主是界面外壳。

---

### UL-awaiting-answer-count · 待答数 · Awaiting-Answer Count

> **中**：**一个租户的[决策池](#ul-decision-pool--决策池--decision-pool)里此刻等着人回答的[决策卡片](#ul-decision-card--决策卡片--decision-card)的张数**，即待答的问询与放行。
> 桌面应用把它用琥珀色写在 [Agent 形](#ul-agent-figure--agent-形--agent-figure)的口外，导航里「待你决定」后面是同一个数。
> 没了结的[通知](#ul-notification--通知--notification)与[告知笺](#ul-told-note--告知笺--told-note)都不算进去。
>
> **EN**: **The number of decision cards that wait for an answer in the decision pool of one tenant
> now**: the open inquiries and release cards. The desktop application writes it in amber outside
> the gap of the agent figure, and the same number follows the decision page in the navigation.
> Unresolved notifications and told notes do not count.

- **形态**：视图
- **出处**：[桌面应用「Agent 在屏幕上的形」](../../product/desktop-application/design.md#agent-在屏幕上的形)（rev 24）
- **别混**：不是通知的未了结条数：那个数不要人回答，界面上用中性的样子显示。

---

### UL-ink-bubble · 墨框 · Ink Bubble

> **中**：**[Agent 形](#ul-agent-figure--agent-形--agent-figure)展开给人看的内容外面的那一圈墨边。**
> 边从形的口写出，边合上之后内容才出现；收起时内容先走，墨沿来路卷回口里。内容长了在边里面滚，边不动。
> 墨有浓淡两种：浓的用在一两句话，淡的用在一大块内容。
>
> **EN**: **The ink edge around content that the agent figure unfolds for the person.** The figure
> writes the edge out of its gap, and the content appears only after the edge closes. On
> close, the content leaves first and the ink rolls back into the gap along its path. Long content
> scrolls inside the edge, and the edge does not move. The ink has two strengths: full for one or
> two sentences, light for a large block of content.

- **形态**：视图
- **出处**：[桌面应用「Agent 在屏幕上的形」](../../product/desktop-application/design.md#agent-在屏幕上的形)（rev 24）
- **别混**：应用自己的菜单、下拉、提示、确认与常驻在版面里的东西都不是墨框，它们用应用的平样式。

---

### UL-told-note · 告知笺 · Told Note

> **中**：**一个界面部分要临时告诉人一件事时，[Agent 形](#ul-agent-figure--agent-形--agent-figure)在自己身边用浓墨的[墨框](#ul-ink-bubble--墨框--ink-bubble)写出的一句话**，最多三行。
> 形在哪它就写在哪：正面的家旁，反面的座位旁，或桌面上的形身边。同一条只写在一处。形在别的座位上、正被拿着、正在走，或坐在家而侧栏折着时不写。
> 同一时刻只有最新的一条。人点它就去它指的那一处；人去了那一处或点掉它，它收回。它不按时间消失。
> 它不存任何东西：写过一条不表示人看到了，关掉窗口它就没有了。
>
> **EN**: **One sentence that the agent figure writes next to itself in a full-ink ink bubble.** A
> part of the interface uses it to tell the person something for a moment. It has at most three
> lines. The figure writes it where the figure is: next to home on the front face, next to its seat
> on the back face, or next to the figure on the desktop. One told note is written in one place
> only. It is not written when the figure sits on another seat, is held, is on its way, or sits at
> home while the sidebar is folded. Only the newest one shows at a time. When the person presses it, the application goes to the place it points to. When the person
> goes there or dismisses it, it folds back. It does not disappear on a timer. It keeps nothing: a
> told note written does not mean that the person saw it, and closing the window removes it.

- **形态**：视图
- **出处**：[桌面应用「Agent 在屏幕上的形」](../../product/desktop-application/design.md#agent-在屏幕上的形)（rev 24）
- **别混**：不是[通知](#ul-notification--通知--notification)：通知在收件箱里有记录，告知笺只是一次提醒的样子。

---

### UL-companion-entry · 随身入口 · Companion Entry

> **中**：**浮在桌面应用整个窗口之上的一处，人在哪一面、哪一页都能按它对 agent 说一句话**：按它，它身边写出[说话笺](#ul-say-note--说话笺--say-note)。
> 它浮在两个[应用的面](#ul-application-face--应用的面--application-face)之上，翻面时它不动。
> 人可以把它拖到窗口里任何地方，它留在人放下的地方。它说的话和对话页输入框发的是同一件事。
> 它默认的样子是[墨点](#ul-ink-motes--墨点--ink-motes)，人可以用 plugin 把样子换掉。
>
> **EN**: **A place that floats over the whole window of the desktop application, where a person
> can say a sentence to the agent from any face and any page.** It floats over both application
> faces and does not move when the face turns. When the person presses it, it writes the say note
> next to itself. The person can drag it anywhere in the window, and it stays where it was dropped.
> A sentence said through it is the same thing as one sent from the composer of the conversation
> page. Its default look is the ink motes, and a plugin can replace the look.

- **形态**：视图
- **出处**：[桌面应用「随身入口」](../../product/desktop-application/design.md#随身入口)（rev 24）
- **别混**：不是 [Agent 形](#ul-agent-figure--agent-形--agent-figure)：形是 agent 本身，屏幕上只有一个；随身入口是人对 agent 说话的地方，不坐[形座位](#ul-figure-seat--形座位--figure-seat)，不写[待答数](#ul-awaiting-answer-count--待答数--awaiting-answer-count)。

---

### UL-ink-motes · 墨点 · Ink Motes

> **中**：**[随身入口](#ul-companion-entry--随身入口--companion-entry)默认的样子：同一支毛笔点出来的几粒墨，落在一个不画出来的圆上。**
> 圆的口和 [Agent 形](#ul-agent-figure--agent-形--agent-figure)的口开在同一处，人看得出一个圆，纸上没有圆。
> 它只会点与干：没事时静着；打开着的会话在做事时一粒粒重点；被拖起来时只留一粒。
>
> **EN**: **The default look of the companion entry: a few dabs of ink from one brush, set on a
> circle that is never drawn.** The gap of that circle is where the gap of the agent figure is, so
> a person reads a circle though none is on the paper. It only dabs and dries. It is still when
> nothing happens. While the open session is working, the dabs are written again one after another.
> While it is dragged, one dab stays.

- **形态**：视图
- **出处**：[桌面应用「随身入口」](../../product/desktop-application/design.md#随身入口)（rev 24）
- **别混**：不是 [Agent 形](#ul-agent-figure--agent-形--agent-figure)：没有那一笔圆，不算进「屏幕上只有一个形」。不是活动标记：活动标记说某一处在加载，墨点说这里可以对 agent 说话。

---

### UL-desk-layer · 桌面层 · Desk Layer

> **中**：**桌面应用在自己的窗口之外的一块画面**：透明，在所有窗口之上，铺满一块屏，形身边之外的地方点得穿。
> [Agent 形](#ul-agent-figure--agent-形--agent-figure)被拿出窗口时画在它里面，形身边的签、它写出的[说话笺](#ul-say-note--说话笺--say-note)、[告知笺](#ul-told-note--告知笺--told-note)与[观测框](#ul-observation-frame--观测框--observation-frame)也画在它里面。
> 它不存任何事实，也不含任何领域的界面：它只画[界面外壳](#ul-app-shell--界面外壳--app-shell)交给它的东西，穿着[皮肤](capabilities-and-composition.md#ul-skin--皮肤--skin)时它里面的样子和窗口里是同一套。它没了，形回到座位上。
>
> **EN**: **A surface of the desktop application outside its own window.** It is transparent, above
> all windows, and covers one screen. Pointer input passes through it except near the figure. It
> draws the agent figure when a person takes the figure out of the window. It also draws the label
> next to the figure, and the say note, the told note and the observation frame that the figure
> writes next to itself. It keeps no
> facts and holds no UI of any domain. It draws only what the app shell hands to it. When a skin is
> in use, the look in it is the same as the look in the window. When it goes away, the figure
> returns to its seat.

- **形态**：位置
- **出处**：[桌面应用「把形拿出窗口」](../../product/desktop-application/design.md#把形拿出窗口)（rev 24）
- **别混 ①**：不是[界面插入位置](#ul-ui-slot--界面插入位置--ui-slot)：界面模块不能往它里面放东西。皮肤与 plugin 改的样子到得了它，那是外壳把同一份样子交给了它。
- **别混 ②**：不是[应用的面](#ul-application-face--应用的面--application-face)，也不是[画布](#ul-canvas--画布--canvas)。两面都在应用的窗口里。
- **别混 ③**：不是截图时盖住屏幕的遮罩。遮罩只在人框选的那一会儿在，接走整块屏的指针。

---

### UL-desktop-widget · 桌面小组件 · Desktop Widget

> **中**：**一份 [plugin](capabilities-and-composition.md#ul-plugin--插件--plugin) 放在桌面上的一块常驻小窗口**：它在所有窗口之上，标题栏由应用画并写明来自哪份 plugin，里面画的是这份 plugin 给的画法，数据与操作经服务端。
> 一块小组件由放它的 plugin 与它的名字认出；只有持有这份 plugin 的租户看得到。plugin 放上它，它就有了；plugin 撤下它、被禁用或移除，它就没了。
> 一台设备上的那块窗口是它在这台设备上的样子：在哪、贴没贴边、被人关没关掉，只记在这台设备上，不是它的事实。人关掉那块窗口，小组件仍在。
>
> **EN**: **A small window that stays on the desktop and that a plugin puts there.** It is above all
> windows. The application draws its title bar, and the title bar shows which plugin it comes from.
> Inside, it shows the drawing that the plugin gives. Its data and operations go through the server.
> The plugin and the widget name identify one widget. Only the tenant that holds the plugin sees it.
> It exists while the plugin puts it. It stops when the plugin removes it, or when a person disables
> or removes the plugin. The window on one device is how the widget shows on that device. Its
> position, its edge, and whether a person closed it are kept only on that device. They are not facts
> of the widget. When a person closes the window, the widget still exists.

- **形态**：对象
- **出处**：[桌面应用「桌面小组件」](../../product/desktop-application/design.md#桌面小组件)（rev 24）
- **别混 ①**：不是[桌面层](#ul-desk-layer--桌面层--desk-layer)：桌面层只画被拿出窗口的形，界面模块与 plugin 放不进东西；小组件是 plugin 放的。
- **别混 ②**：不是 macOS 系统的小组件中心里的小组件：那些由系统画，不运行应用的代码。

---

### UL-say-note · 说话笺 · Say Note

> **中**：**人要对 agent 说一句话时，[随身入口](#ul-companion-entry--随身入口--companion-entry)或桌面上的 [Agent 形](#ul-agent-figure--agent-形--agent-figure)在身边用[墨框](#ul-ink-bubble--墨框--ink-bubble)写出的一张笺。**
> 人在里面选说给一个新会话还是某个已有的会话，写一句话，发出去；结局如实写在笺里，受理之后 agent 回的话也写在笺里。让形看过的窗口的图也先放进这张笺，人看过再发。
> 应用里只有这一张：窗口里它从随身入口写出，桌面上它从形写出，同一刻至多开着一处。
> 它说的话和对话页输入框发的是同一件事。它在桌面上开着时，人正在用的应用不变。
>
> **EN**: **A note that the companion entry, or the agent figure on the desktop, writes next to
> itself in an ink bubble when a person wants to say a sentence to the agent.** In the note, the
> person chooses a new session or an existing one, writes a sentence and sends it. The note reports
> the outcome. After the sentence is accepted, the note also shows the words that the agent says in
> reply. The pictures of a window that the figure looked at go into this note first, and the person
> sees them before sending. The application has one such note. In the window the companion entry
> writes it, and on the desktop the figure writes it. At most one of the two places shows it at a
> time. A sentence said through it is the same thing as one sent from the composer of the
> conversation page. While it is open on the desktop, the application that the person works in
> stays in front.

- **形态**：视图
- **出处**：[桌面应用「随身入口」](../../product/desktop-application/design.md#随身入口)（rev 24）
- **别混 ①**：不是[告知笺](#ul-told-note--告知笺--told-note)。告知笺是界面告诉人一件事；说话笺是人对 agent 说话。
- **别混 ②**：不是随身入口。随身入口是窗口里人按的那一处，一直在窗口里；说话笺是写出来的那张笺。在桌面上，笺由形写出，不由随身入口写出。

---

### UL-observation-frame · 观测框 · Observation Frame

> **中**：**人拿着 [Agent 形](#ul-agent-figure--agent-形--agent-figure)、按住 ⌘ 时，围住光标下那个别的应用的窗口的一笔带口的墨。**
> 它说的是「松手，形看的就是这一个」：框住的是哪个窗口，读的就是哪个；没有框就什么都不读。
> 被别的窗口挡住的地方不画。旁边的一张签写应用名与窗口标题。
>
> **EN**: **One ink stroke with a gap around the window of another application under the cursor,
> shown while a person holds the agent figure and presses the Command key.** It says that on release
> the figure looks at this window. The window in the frame is the window that is read. With no
> frame, nothing is read. The stroke is not drawn where another window covers this one. A label
> next to it gives the application name and the window title.

- **形态**：视图
- **出处**：[桌面应用「把形拿出窗口」](../../product/desktop-application/design.md#把形拿出窗口)（rev 24）
- **别混 ①**：不是[界面选择](#ul-ui-selection--界面选择--ui-selection)。界面选择选的是应用自己界面上的部位；观测框围的是别的应用的窗口。
- **别混 ②**：不是 agent 自己看屏幕。读是人松手的那一下做的，图由人发给自己的会话。

---

### UL-size-tier · 字号档 · Size Tier

> **中**：**桌面应用里整个界面的字与尺寸一起放大、缩小的档位**，恰有四档：小楷、中楷、大楷、老花，缺省是中楷。
> 换一档，版式不变，[Agent 形](#ul-agent-figure--agent-形--agent-figure)的大小跟着变。人选的那一档是一项[观感偏好](#ul-look-and-feel-preference--观感偏好--look-and-feel-preference)。
>
> **EN**: **The level at which all text and sizes of the desktop application interface grow or
> shrink together.** There are exactly four: 小楷, 中楷, 大楷 and 老花, and 中楷 is the default.
> A change of level keeps the layout and changes the size of the agent figure with it. The level
> that the person chose is a look-and-feel preference.

- **形态**：属性
- **出处**：[桌面应用「观感」](../../product/desktop-application/design.md#观感)（rev 24）
- **别混**：不是窗口或浏览器的缩放：那会把整页当一张图放大，形与版式的规则都不再成立。

---

### UL-application-face · 应用的面 · Application Face

> **中**：**桌面应用登录之后的两面之一：正面或反面。**正面是会话管理、对话、资产、设置与用量这几部分所在的那一面；反面是[画布](#ul-canvas--画布--canvas)。
> 登录之后两面一直都在，同一时刻只露着一面。人**翻面**只换露着的那一面，不改变服务端的任何事实。
> 收起的那一面保持原来的样子，不接指针与键盘，不给 [Agent 形](#ul-agent-figure--agent-形--agent-figure)座位。
> 部署没有开放画布时，应用只有正面。没有登录时没有面，只有登录门。
>
> **EN**: **One of the two faces that the desktop application has after sign-in: the front face or
> the back face.** The front face holds the session management, conversation, asset, settings and
> usage parts. The back face is the canvas. After sign-in both faces exist the whole time, and one
> face is exposed at a time. **Turning the face** changes only which face is exposed. It changes no
> fact on the server. The hidden face keeps its state, takes no pointer or keyboard input, and gives
> the agent figure no seat. When the deployment does not open the canvas, the application has only
> the front face. Before sign-in there is no face, only the sign-in gate.

- **形态**：位置
- **出处**：[桌面应用「产品需求描述」](../../product/desktop-application/design.md#产品需求描述) · [「两面与翻面」](../../product/desktop-application/design.md#两面与翻面)（rev 24） ·
  [画布「应用的两面」](../../product/canvas/design.md#应用的两面)（rev 2）
- **别混 ①**：不是[交付面](#ul-delivery-surface--交付面--delivery-surface)。交付面是桌面应用、命令行应用这一类东西本身；应用的面是桌面应用窗口里的一面。
- **别混 ②**：不是[共用界面件](../../../../packages/frontend/SPEC.md#纸的面)里的「纸面」。纸面是一张可以平移、缩放的纸，画布用它画出反面上的那张纸。
- **别混 ③**：翻面不是换页。各部分的页都在正面，正面的导航里没有画布；人在反面要去某一页时，应用先翻回正面，再到那一页。
- **注意**：人最后停在哪一面，是这台设备上的[观感偏好](#ul-look-and-feel-preference--观感偏好--look-and-feel-preference)，存在本机，不分租户。它和观感偏好词条的承载说法对不上，见 [C-97](../conflicts.md#c-97观感偏好由谁承载)。

---

### UL-file-view · 文件画法 · File View

> **中**：把一个[文件来源](#ul-file-source--文件来源--file-source)画给人看的一种做法，说明自己认得哪些文件名、扩展名或媒体类型，要整份内容还是能分段读，能不能改。官方的与 Plugin 带来的登记在同一处。同一类文件可以有几种，由人选用哪个。
>
> **EN**: A way to draw a file source for a person. It states which file names, extensions or media types it recognises, whether it needs the whole content or can read parts, and whether it can edit. Official ones and those that a Plugin brings are registered in the same place. One kind of file can have several, and the person chooses which one to use.

- **形态**：对象
- **出处**：[文件画法：产品需求描述](../../product/file-views/design.md#产品需求描述)（rev 2）
- **别混**：不是[可画布渲染](reach-and-availability.md#ul-canvas-renderable--可画布渲染--canvas-renderable)。那说一类东西能摆上纸；文件画法说一个文件怎样打开。

### UL-file-source · 文件来源 · File Source

> **中**：交给文件画法的一份内容：它的名字、大小、版本、怎样读，以及能不能保存。工作区里的文件、交付的版本与附件各是一种来源。画法不知道它来自哪里。
>
> **EN**: The content that a file view is given: its name, size and version, how to read it, and whether it can be saved. A file in a workspace, a delivered version and an attachment are each a source. A file view does not know where a source comes from.

- **形态**：视图
- **出处**：[文件画法：产品需求描述](../../product/file-views/design.md#产品需求描述)（rev 2）
- **别混**：不是工作区来源。工作区来源是 `.omne` 里的资产与设置材料。

### UL-canvas · 画布 · Canvas

> **中**：**一个[租户](subjects-and-ownership.md#ul-tenant--租户--tenant)的一张有边的纸，人和 agent 共用。**
> 每个租户恰有一张，一开始是空的；纸的大小与网格的疏密由部署配置。
> 它只记哪些对象摆在纸上、各怎样摆，也就是它上面的[画布项](#ul-canvas-item--画布项--canvas-item)与[一叠](#ul-canvas-pile--一叠--canvas-pile)。
> 它不保存、不复制被摆上的对象，也不判断它们在不在、谁能看。
> 只有这个租户的人，和在这个租户的会话里工作的 agent，能看、能改它；人和 agent 用同一组操作。
> 在桌面应用里，它露在[反面](#ul-application-face--应用的面--application-face)上。
>
> **EN**: **The one bounded sheet of one tenant, shared by the people of the tenant and the agent.**
> Each tenant has exactly one canvas, and it starts empty. The deployment configures the size of the
> sheet and the spacing of its grid. The canvas records only which objects lie on the sheet and how:
> its canvas items and piles. It does not store or copy the objects, and it does not decide whether
> they exist or who can see them. Only the people of the tenant and the agent that works in a session
> of the tenant can read or change it, and both use the same set of operations. In the desktop
> application it shows on the back face.

- **形态**：对象
- **出处**：[画布「产品需求描述」](../../product/canvas/design.md#产品需求描述) · [「画布、画布项与一叠」](../../product/canvas/design.md#画布画布项与一叠) ·
  [「人和 agent 用同一组操作」](../../product/canvas/design.md#人和-agent-用同一组操作)（rev 2）
- **别混 ①**：不是[应用的面](#ul-application-face--应用的面--application-face)。反面是桌面应用窗口里的一个位置，画布是一个租户的对象。正文说「画布是应用的反面」，指反面上露出的是它：换一台设备，反面是那台设备上的，画布还是同一张。
- **别混 ②**：不是浏览器里画图用的 canvas 元素。共用界面件画墨迹时用到那种元素，它的[上游说明](../../../../packages/frontend/ui-kit/UPSTREAM.md)里也叫「画布」。
- **注意**：它不是[形态](../conventions.md#形态这个词指的是哪一类东西)意义上的视图。[摆法](#ul-canvas-arrangement--摆法--canvas-arrangement)是画布自己的事实，只有它写，丢了不能从别处算回来。

---

### UL-canvas-item · 画布项 · Canvas Item

> **中**：**[画布](#ul-canvas--画布--canvas)上的一条记录：指着别处的一个对象，带着这个对象在画布上的[摆法](#ul-canvas-arrangement--摆法--canvas-arrangement)。**
> 被指着的对象归拥有它的领域，画布项不含它的内容。
> 同一个对象在一张画布上至多有一个画布项，所以一张画布加一个被指着的对象，认出一个画布项。
> 画布项要么摆着，要么拿走过。**拿走**只让它离开纸面，记录留在「拿走过的」清单里；再摆上同一个对象就是**放回**。
> 这份清单有上限，超出时最早拿走的那一条从清单里消失。
>
> **EN**: **One record on a canvas: it points to one object elsewhere and carries the arrangement of
> that object on the canvas.** The object belongs to the domain that owns it, and the canvas item
> holds none of its content. One object has at most one canvas item on one canvas, so a canvas and
> the object that the item points to identify the item. A canvas item is either placed or taken
> away. **Taking it away** only removes it from the sheet. Its record stays in the list of items
> taken away, and placing the same object again **puts it back**. The list has a limit. When the
> list is over the limit, the record taken away first leaves the list.

- **形态**：对象
- **出处**：[画布「画布、画布项与一叠」](../../product/canvas/design.md#画布画布项与一叠) · [「拿走与放回」](../../product/canvas/design.md#拿走与放回) ·
  [「锁定」](../../product/canvas/design.md#锁定)（rev 2）
- **别混 ①**：拿走不是删除。画布上没有删除：拿走之后，被指着的对象照旧在原来的地方，仍然能被重新摆上来。要删掉那个对象，到拥有它的领域去删。
- **别混 ②**：画布项「锁着」不是设置项的「被上层锁定」。锁没锁是摆法里的一项：只有摆着、不在一叠里的画布项锁得上；锁着的画布项谁也挪不动、改不了大小、拿不走、叠不进一叠、放不到最上面，人和 agent 一样。人点锁的记号解开它。agent 解不开，是因为「锁」这一项权限缺省禁止。
- **注意**：画布项上「最近是谁摆的」是来历，不是权限。人摆的画布项 agent 照样能挪，agent 摆的人也照样能挪。

---

### UL-canvas-arrangement · 摆法 · Canvas Arrangement

> **中**：**一个[画布项](#ul-canvas-item--画布项--canvas-item)摆在[画布](#ul-canvas--画布--canvas)上的样子：在哪里、多大、压在谁上面、在不在一叠里、锁没锁，以及最近是谁摆的。**
> 摆法是画布的事实，记在服务端，只有画布写它；换一台设备、另开一个窗口，看到的是同一份。
> 人拖动画布项时，跟着指针走的那一下是预览，不是摆法；松手之后，屏幕上是服务端答复的摆法。
>
> **EN**: **How one canvas item lies on the canvas: where it is, how large it is, which items it
> covers, whether it is in a pile, whether it is locked, and who placed it last.** The arrangement
> is a fact of the canvas. The server keeps it, and only the canvas writes it. Another device or
> another window shows the same arrangement. While a person drags an item, the item that follows the
> pointer is a preview, not the arrangement. After the release, the screen shows the arrangement
> that the server answered.

- **形态**：属性
- **出处**：[画布「画布、画布项与一叠」](../../product/canvas/design.md#画布画布项与一叠)（rev 2）
- **别混 ①**：不是[落点](grounding-and-isolation.md#ul-placement--落点--placement)。英文 Placement 归落点，摆法的英文是 Canvas Arrangement。
- **别混 ②**：不是界面外壳与用量面板里的「布局」。
- **别混 ③**：看着画布的哪一块、放多大、磁吸开没开，是这台设备上的[观感偏好](#ul-look-and-feel-preference--观感偏好--look-and-feel-preference)，不是摆法。磁吸只影响人这一次手势落在哪里，不改已有的摆法。
- **注意**：拿走过的画布项不在纸上、不在任何一叠里、不锁；它记着拿走之前的位置，放回时没给位置就回到那里。说「画布的摆法」时，指一张画布上全部画布项的摆法合在一起。

---

### UL-canvas-pile · 一叠 · Canvas Pile

> **中**：**[画布](#ul-canvas--画布--canvas)上叠在一起的几个[画布项](#ul-canvas-item--画布项--canvas-item)，只由「叠成一叠」这个操作产生。**
> 它有自己的位置，可以有名字，里面至少有一项。一个画布项至多在一叠里；拿走过的画布项与锁着的画布项都不在一叠里。
> 最后一项离开时，这一叠就没有了，画布上不会留下空的一叠。散开一叠时，里面的画布项各自落到它旁边的空处。
>
> **EN**: **Several canvas items stacked together on a canvas. Only the operation that stacks items
> into a pile creates one.** A pile has its own position, may have a name, and holds at least one
> item. A canvas item is in at most one pile. An item that was taken away and a locked item are in no
> pile. When the last item leaves, the pile no longer exists, and no empty pile stays on the canvas.
> When a pile is scattered, each of its items lands in free space next to it.

- **形态**：对象
- **出处**：[画布「画布、画布项与一叠」](../../product/canvas/design.md#画布画布项与一叠) · [「一叠」](../../product/canvas/design.md#一叠)（rev 2）
- **别混 ①**：压着不是一叠。一个画布项盖在另一个上面只是压着，后来的在上面。
- **别混 ②**：不是[共用界面件](../../../../packages/frontend/SPEC.md#纸的面)里画出来的「一叠」。那是几页叠在一起的画法；哪几项在一叠里，由画布定。
- **注意**：正文里的「这一叠」「那一叠」「哪一叠」都指它；「叠成一叠」是产生它的那个操作的名字。

---

### UL-notification · 通知 · Notification

> **中**：一个收件人的收件箱里的一条。它是一个被接下的通知事件为这个收件人留下的记录，带着接下那一刻定下的强度、缘由与备注，以及收件人对它的处置标记。一次发送对一个收件人至多留下一条。
>
> **EN**: One entry in one recipient's inbox. It is the record that an accepted notification event left for that recipient. It carries the level, cause and note that were fixed when the event was accepted, and the marks that the recipient put on it. One send leaves at most one notification for one recipient.

- **形态**：对象
- **出处**：[通知：几样东西分别成立](../../product/notifications/design.md#model)（rev 10）
- **别混**：不是会话规格里指「提交之后的唤醒」的那个通知；不是运行时 context 给模型的变化提醒；不是[复制通知](circulation-and-entitlement.md#ul-copy-notice--复制通知--copy-notice)。
- **注意**：它在收件箱里就是已送达。往界面、会话或外面推的结果不改这一点。


### UL-notification-source · 通知来源 · Notification Source

> **中**：一个会产生通知事件的东西，在通知这里登记过。它声明自己的名字和一组通知事件类型。登记是这次部署的事实，不分租户，也不给任何主体发送的资格。
>
> **EN**: Something that produces notification events and is registered with the notification domain. It declares its name and a set of notification event types. The registration is a fact of the deployment. It is not per tenant, and it gives no principal the right to send.

- **形态**：对象
- **出处**：[通知：一件事发生了](../../product/notifications/design.md#j-no01)（rev 10）
- **别混**：不是会话的输入来源。输入来源说一条输入是谁送进会话的；通知来源说一件事是哪里发生的。
- **注意**：系统里的领域、agent、通知自己都可以是通知来源；MCP 接入点（经适配）与 Plugin 带来的也是。[连接件](capabilities-and-composition.md#ul-connector--连接件--connector)不恢复。


### UL-notification-event-type · 通知事件类型 · Notification Event Type

> **中**：一个通知来源声明的一类事。分两种：一次性事件由来源发过来；持续事项由来源发布成运行数据，不经发送。声明里写许哪种收件人订阅、能不能点名收件人、对每种收件人的缺省强度、内容是不是来自系统外面。
>
> **EN**: One kind of occurrence that a notification source declares. There are two kinds. A one-off event is sent by the source. A standing item is published by the source as runtime data and is never sent. The declaration says which recipient kinds can subscribe, whether a recipient can be named, the default level for each recipient kind, and whether the content comes from outside the system.

- **形态**：属性
- **出处**：[通知：一件事发生了](../../product/notifications/design.md#j-no01)（rev 10）
- **别混**：[连接件事件类型](capabilities-and-composition.md#ul-connector-event-type--连接件事件类型--connector-event-type)是连接件这一种来源的事件类型。


### UL-notification-event · 通知事件 · Notification Event

> **中**：一个通知来源交来的一次性事件的一次发生。它的身份是租户、来源与来源给的事件标识；同一个身份再交一次得到原来的结果。它带事件类型、它关于来源里的哪一样或哪几样对象、时刻与内容。
>
> **EN**: One occurrence of a one-off event that a notification source hands over. Its identity is the tenant, the source and the event id that the source gives. A second send with the same identity returns the first result. It carries the event type, the subject or subjects in the source that it is about, the time and the content.

- **形态**：对象
- **出处**：[通知：一件事发生了](../../product/notifications/design.md#j-no01)（rev 10）
- **别混**：不是内核总线上的事件，也不是会话日志里发生的事。「事件」裸用不是术语，见[冲突 C-11](../conflicts.md)。


### UL-standing-item · 持续事项 · Standing Item

> **中**：一个通知来源那边一件还没了结、要收件人处理的事，例如一张等人决定的卡、一条被挡住的安排。它开着还是了结了只有来源说了算。来源把现在还开着的事项发布出来，通知读它来提醒，不保存它。
>
> **EN**: Something on a notification source's side that is still open and needs the recipient, for example a card that waits for a decision or a blocked schedule. Only the source decides whether it is open or closed. The source publishes the items that are open now. The notification domain reads them to remind the recipient and does not store them.

- **形态**：视图
- **出处**：[通知：还开着的事](../../product/notifications/design.md#j-no08)（rev 10）
- **别混**：不是[通知](#ul-notification--通知--notification)。它不进收件箱，收件人不能划掉它；了结它要在来源那里把事办了。


### UL-notification-recipient · 通知收件人 · Notification Recipient

> **中**：通知交给的一方。有两种：一个人，就是租户本身；或一个受托的 agent。受托的 agent 在通知这里只是一个不透明的引用，由能投到它的投递渠道认。收件人只在一个租户之内。
>
> **EN**: The party that notifications are given to. There are two kinds: a person, which is the tenant itself, or an entrusted agent. To the notification domain an entrusted agent is an opaque reference that only the delivery channel able to reach it understands. A recipient exists within one tenant.

- **形态**：对象
- **出处**：[通知：agent 订阅一类事件](../../product/notifications/design.md#j-no05)（rev 10）
- **注意**：两种收件人用同一套通知订阅、收件箱、强度与注意力策略。


### UL-notification-inbox · 收件箱 · Notification Inbox

> **中**：一个通知收件人的全部通知。人的收件箱在界面上按[通知归处](#ul-notice-place--通知归处--notice-place)分块画在通知面板里，和还开着的事同在一块。
>
> **EN**: All notifications of one notification recipient. For a person, the panel in the interface shows it in blocks by notice place, together with the matters still open there.

- **形态**：视图
- **出处**：[通知：回来之后，在一个面板上看和处置](../../product/notifications/design.md#j-no02)（rev 10）
- **别混**：不是人工介入规格里「原等待的答复箱」，见冲突 C-88。


### UL-notification-subscription · 通知订阅 · Notification Subscription

> **中**：一个通知收件人对一类通知事件、在一个范围里的选择：不收、弱或强。它还带一句备注、一个期限，以及它的创建者：user、agent 或 system，agent 时带它所在的会话与那一次工具调用。范围是全部、对象等于某个引用，或对象以某一段开头；它还可以带按来源声明的属性筛的条件，筛只收窄。越具体越优先：先比范围，再比有没有条件；一件事关于几样对象时，每个收件人在全部对象上取最具体的一条。agent 的订阅许不许，在 agent 发起时由放行判断判过，订阅不另记同意。
>
> **EN**: The choice that one notification recipient makes for one notification event type within a scope: off, weak or strong. It also carries a note, a term and its creator: user, agent or system; for an agent, the session it runs in and the tool call that made it. The scope is everything, a subject equal to a reference, or a subject that starts with a prefix. It may also carry a filter on attributes that the source declares; a filter only narrows. The most specific one wins: scope first, then whether it has a filter. When an event is about several subjects, each recipient takes the most specific subscription across all of them. Whether an agent may subscribe is judged by the admission decision when the agent starts the action; the subscription records no consent of its own.

- **形态**：对象
- **出处**：[通知：我定哪些要收](../../product/notifications/design.md#j-no03)（rev 10）
- **别混**：[事件订阅](capabilities-and-composition.md#ul-event-subscription--事件订阅--event-subscription)是连接件持有上的设置，定哪几种外部事件进系统，agent 不在运行时改它。通知订阅定进来之后谁收，agent 可以为自己订。
- **别混**：[日程订阅](execution-and-outcome.md#ul-schedule-subscription--日程订阅--schedule-subscription)订的是系统提供的定时功能，不是事件。


### UL-notification-level · 通知强度 · Notification Level

> **中**：通知订阅的取值，也是一条通知上定下的值。强与弱各在什么时候提醒，由收件人的[注意力策略](#ul-attention-strategy--注意力策略--attention-strategy)定；缺省的策略里，强的入箱之后立刻投递，弱的不单独投递，等节拍。不收只是订阅的取值：这类事件不为这个收件人留下通知。
>
> **EN**: The value of a notification subscription, and the value fixed on a notification. When strong and weak notifications are brought up is decided by the recipient's attention strategy. In the default strategy a strong notification is delivered immediately after it enters the inbox, and a weak one is not delivered by itself and waits for the beat. Off is a subscription value only: no notification is left for this recipient.

- **形态**：属性
- **出处**：[通知：我定哪些要收](../../product/notifications/design.md#j-no03)（rev 10）
- **注意**：来源只给缺省强度，之后归收件人。被点名的收件人选了不收时按弱。


### UL-delivery-destination · 投递去处 · Delivery Destination

> **中**：一个通知收件人的一个接收点：一个投递渠道、这个渠道认得的地址、它最低收哪种强度、启用与否。同一条通知推到收件人每个启用的去处，各有各的结果。
>
> **EN**: One place where a notification recipient receives deliveries: a delivery channel, an address that the channel understands, the lowest level it takes, and whether it is enabled. One notification is delivered to every enabled destination of the recipient, and each delivery has its own result.

- **形态**：对象
- **出处**：[通知：同一条通知同时到几个地方](../../product/notifications/design.md#j-no04)（rev 10）
- **别混**：连接件的[投递目标](#ul-inbound-target--投递目标--inbound-target)说外部事件送进哪个会话，见冲突 C-87。


### UL-delivery-channel · 投递渠道 · Delivery Channel

> **中**：一种把通知推给收件人的办法，在通知这里登记过。它声明认哪种地址、出不出本系统，并承诺同一次投递再做一遍不产生第二份效果。应用内与会话输入两种是系统自带的；出本系统的由连接（一份 Plugin 或一个接入点）带来。
>
> **EN**: A way to deliver notifications to a recipient, registered with the notification domain. It declares which addresses it understands and whether it leaves the system. It promises that a repeated delivery with the same identity has no second effect. The in-app and session-input channels come with the system; channels that leave the system are brought by a connection (a Plugin or an MCP endpoint).

- **形态**：对象
- **出处**：[通知：同一条通知同时到几个地方](../../product/notifications/design.md#j-no04)（rev 10）


### UL-delivery-unit · 投递单元 · Delivery Unit

> **中**：一次投递的单位：为一个投递去处定下的一组通知。什么时候形成单元、带哪些，由收件人的注意力策略定，宿主守提醒上界与叫醒上界；缺省的策略里，强通知按最小间隔合成单元，节拍把当时该提醒的合成单元。单元的成员与内容在形成时定下，之后每次重投都是同一个单元。
>
> **EN**: The unit of one delivery: a set of notifications fixed for one delivery destination. The recipient's attention strategy decides when a unit is formed and what it holds, while the host keeps the reminder bound and the wake ceiling. In the default strategy strong notifications are grouped into units under the minimum interval, and a beat groups everything that needs a reminder at that time. The members and content of a unit are fixed when it is formed, and every retry delivers the same unit.

- **形态**：对象
- **出处**：[通知：agent 把事攒着](../../product/notifications/design.md#j-no06)（rev 10）


### UL-notification-delivered · 通知送达 · Notification Delivered

> **中**：一条通知在收件人的收件箱里，收件人随时取得回。它在通知事件被接下的同一刻成立。往任何去处投递的结果都不改它。
>
> **EN**: A notification is in the recipient's inbox and the recipient can retrieve it at any time. This holds from the moment the notification event is accepted. No delivery result to any destination changes it.

- **形态**：状态
- **出处**：[通知：几样东西分别成立](../../product/notifications/design.md#model)（rev 10）
- **别混**：不是已投递、看过或了结；也不是模型与工具的[交付责任解除](execution-and-outcome.md#ul-delivery-release--交付责任解除--delivery-release)。


### UL-replace-key · 替换键 · Replace Key

> **中**：发送通知事件时可带的一个键。同一收件人、同一来源、同一个键的新通知入箱时，旧的那些被标成被它顶替，不能再恢复。顶替时缺省不再投递。
>
> **EN**: A key that a send can carry. When a new notification with the same recipient, source and key enters the inbox, the earlier ones are marked as superseded by it and cannot be restored. By default the superseding notification is not delivered again.

- **形态**：属性
- **出处**：[通知：agent 写一条给人看](../../product/notifications/design.md#j-no07)（rev 10）


### UL-notification-beat · 通知节拍 · Notification Beat

> **中**：缺省[注意力策略](#ul-attention-strategy--注意力策略--attention-strategy)里的那一个[通知批](#ul-notification-batch--通知批--notification-batch)：一个收件人按固定间隔的定时点。到点时收件箱里有该提醒的，就把它们合成一份摘要投递一次；没有就什么都不做。
>
> **EN**: The one notification batch in the default attention strategy: a recurring point in time, at a fixed interval, of one notification recipient. When it comes and the inbox has something that needs a reminder, those notifications are composed into one digest and delivered once. Otherwise nothing happens.

- **形态**：属性
- **出处**：[通知：agent 把事攒着](../../product/notifications/design.md#j-no06)（rev 10）
- **别混**：节拍只提醒已有的通知，不带任何工作。定期要 agent 做一件事归日程。

### UL-attention-strategy · 注意力策略 · Attention Strategy

> **中**：一个通知收件人的一份设定，决定命中它的通知什么时候、怎样提醒：一个[注意力策略种类](#ul-attention-strategy-kind--注意力策略种类--attention-strategy-kind)加这一种的参数，带修订号；没配过的收件人用缺省策略。它只管提醒，不管收不收：命中订阅的通知一定入箱。它是机械的，不调模型，也不按内容的意思判。
>
> **EN**: One setting of a notification recipient that decides when and how the notifications that match it are brought to its attention: an attention strategy kind plus that kind's parameters, with a revision number. A recipient that never set one uses the default strategy. It decides only on reminders, never on receipt: a notification that matches a subscription always enters the inbox. It is mechanical: it calls no model and does not judge content by meaning.

- **形态**：属性
- **出处**：[通知：定自己怎样被打扰](../../product/notifications/design.md#j-no11)（rev 10）
- **别混**：不是[通知订阅](#ul-notification-subscription--通知订阅--notification-subscription)。订阅定「收不收、强还是弱」，策略定「强的、弱的各在什么时候提醒」。
- **注意**：不论策略怎样定，宿主守三条：每一条在它的[提醒上界](#ul-reminder-bound--提醒上界--reminder-bound)内被提醒（或已被顶替、了结）；agent 不被叫醒超过它的[叫醒上界](#ul-wake-ceiling--叫醒上界--wake-ceiling)；每次提醒捎带在下一次许可之前就会到期的。


### UL-attention-strategy-kind · 注意力策略种类 · Attention Strategy Kind

> **中**：一类注意力策略的做法，是拓展点 `notification.strategies` 上的一项，身份是它在这个点上的键，随放它的那份贡献挂上与撤下。它交参数的形状、核参数的规则，与一个纯的「此刻提醒哪些、下一次什么时候再看」。官方带一种「分级与分批」；一份 Plugin 可以带来别的。
>
> **EN**: One way of doing attention strategies: one item on the extension point `notification.strategies`. Its identity is its key on that point, and it appears and disappears with the contribution that carries it. It provides the shape of its parameters, the rule that checks them, and a pure decision of which notifications to remind now and when to look again. The official one is "tiered and batched"; a Plugin can bring others.

- **形态**：对象
- **出处**：[通知：定自己怎样被打扰](../../product/notifications/design.md#j-no11)（rev 10）
- **注意**：一种出错、超时或被撤下时，用它的收件人按缺省策略提醒，不丢、不停。


### UL-notification-batch · 通知批 · Notification Batch

> **中**：官方「分级与分批」策略里的一组通知：有名字、一张时刻表（星期几的几点）与一个提醒上界。归进这一批的弱通知（或写明进批的强通知）攒着，到时刻表上的点合成一份摘要提醒一次；没有该提醒的就不提醒。
>
> **EN**: A group of notifications in the official "tiered and batched" strategy. It has a name, a timetable (which days, at what times) and a reminder bound. The weak notifications routed into it (and strong ones routed into it on purpose) wait, and at each point of the timetable they are composed into one digest and brought up once. When nothing needs a reminder, nothing is brought up.

- **形态**：属性
- **出处**：[通知：定自己怎样被打扰](../../product/notifications/design.md#j-no11)（rev 10）
- **别混**：不是[投递单元](#ul-delivery-unit--投递单元--delivery-unit)。批是一项设定；单元是到点那一次实际形成、去投递的那一份。


### UL-reminder-bound · 提醒上界 · Reminder Bound

> **中**：一条待提醒的通知最晚什么时候必须被提醒：从它入箱（或收件人换策略）那一刻起，再过它所在批的这段时长。到了就提醒，不再等时刻表、安静时段或忙闲。它不小于叫醒上界的窗口。
>
> **EN**: The latest time by which a pending notification must be brought up: the duration set for its batch, counted from when it entered the inbox (or when the recipient switched strategy). When it is reached the notification is brought up, without waiting any longer for the timetable, quiet hours or busy state. It is never shorter than the window of the wake ceiling.

- **形态**：属性
- **出处**：[通知：定自己怎样被打扰](../../product/notifications/design.md#j-no11)（rev 10）


### UL-wake-ceiling · 叫醒上界 · Wake Ceiling

> **中**：owner 给一个受托 agent 收件人定的上限：一个窗口里至多被提醒几次。agent 自己配的策略越不过它。
>
> **EN**: The limit that the owner sets for an entrusted agent recipient: at most so many reminders within one window. A strategy that the agent sets for itself cannot go beyond it.

- **形态**：属性
- **出处**：[通知：定自己怎样被打扰](../../product/notifications/design.md#j-no11)（rev 10）


### UL-quiet-hours · 安静时段 · Quiet Hours

> **中**：注意力策略里的一段时间（星期几、从几点到几点）。段内只有点名的通知与写明能突破的事件类型立刻提醒，其余攒到段末一起提醒。
>
> **EN**: A span of time in an attention strategy (which days, from when to when). Inside it only notifications addressed by name and event types marked as able to break through are brought up at once; the rest wait and are brought up together when the span ends.

- **形态**：属性
- **出处**：[通知：定自己怎样被打扰](../../product/notifications/design.md#j-no11)（rev 10）


### UL-snooze · 稍后再提醒 · Snooze

> **中**：收件人对收件箱里的一条说「到某个时刻再提醒我」。到那时之前这一条不进任何投递单元，到时照常提醒。它是收件人的处置：这一条仍在收件箱里，不算了结。
>
> **EN**: A recipient's request on one notification in its inbox: bring this up again at a given time. Until then the notification is in no delivery unit; at that time it is brought up as usual. It is a disposition by the recipient: the notification stays in the inbox and is not settled.

- **形态**：过程
- **出处**：[通知：回来之后，在一个面板上看和处置](../../product/notifications/design.md#j-no02)（rev 10）


### UL-command-name · 全名与短名 · Command Name

> **中**：[入口项](reach-and-availability.md#ul-command-entry--入口项--command-entry)的名字有两种写法。全名是「空间:名字」，空间由交出它的[入口来源](reach-and-availability.md#ul-command-entry-source--入口来源--command-entry-source)声明，全名永不相撞；`omne-official` 是保留空间。短名是不带空间的那一段，按它写在哪里解析：在开头，系统命令先于提示词命令先于 Skill；在句中，只认 Skill。
>
> **EN**: The two spellings of a command entry's name. The full name is "namespace:name"; the namespace is declared by the command entry source that hands the entry over, and full names never collide; `omne-official` is reserved. The short name is the part without the namespace and is resolved by where it is written: at the start, a system command wins over a prompt command, which wins over a skill; inside a sentence, only skills count.

- **形态**：属性
- **出处**：[Slash Command 名字](../../product/slash-commands/design.md#名字)（rev 5）
- **别混**：不是[能力标识](scope-and-resolution.md#ul-capability-identifier--能力标识--capability-identifier)：同一份 Skill 的能力标识是「类别加名字」，它的全名是「空间:名字」，空间不是类别
- **注意**：拿掉一项可能让一个短名改绑到另一项，所以「少一项不会多出引用」不成立；看得见的标记与[发送方所见](#ul-sender-view--发送方所见--sender-view)守住这一点

### UL-slash-reference · 斜杠引用 · Slash Reference

> **中**：一句话里认出来的、绑到一份引用型[入口项](reach-and-availability.md#ul-command-entry--入口项--command-entry)的一处 `/名字`。它不改写人的话：受理时人的话原样一块，被引用的那份 Skill 的正文另成一块，块上带[来路标记](record-and-context.md#ul-origin-tag--来路标记--origin-tag)。同一份被引用几次只带一次。
>
> **EN**: A `/name` recognized in a sentence and bound to a reference-kind command entry. It does not rewrite what the person wrote: at intake the person's words stay one block as written, and the referenced skill's body becomes a separate block carrying an origin tag. A skill referenced several times is carried once.

- **形态**：属性
- **出处**：[Slash Command 用户的话不被改写](../../product/slash-commands/design.md#用户的话不被改写) · [J-SC04](../../product/slash-commands/design.md#j-sc04-在一句话里引用一份-skill)（rev 5）
- **别混**：不是 agent 调读取工具读一份 Skill，那是一次工具调用；引用走受理，不运行脚本，不放宽读取权。也不是「按引用找它」里那个泛称的引用，跨 topic 写全称

### UL-sender-view · 发送方所见 · Sender View

> **中**：一次提交里交付面随输入带上的识别结果：开头是哪条命令或没有，引用了哪几份入口项（全名，去重，按第一次出现的次序）。受理侧按当下的清单再认一遍，结果不等于它就整条不受理，写明哪一项变了。
>
> **EN**: The recognition result a delivery surface sends along with an input: which command is at the start, if any, and which entries are referenced (full names, without duplicates, in order of first appearance). Intake recognizes the input again against the list as it is now; if the result differs, the whole input is not accepted and the reply says which item changed.

- **形态**：属性
- **出处**：[Slash Command 看到的就是受理的](../../product/slash-commands/design.md#看到的就是受理的)（rev 5）
- **注意**：只比绑到了哪些名字，不比版本；没带所见的提交照受理侧认出的受理，回执写明绑定了什么

### UL-mention · 点名 · Mention

> **中**：人在输入框里把一个对象指给 agent 的一处标记，例如 `@cart.ts:9-12`。它记着三样：由哪个[点名来源](#ul-mention-source--点名来源--mention-source)交出，这个对象的身份（工作区里的文件是实例加相对路径），点名那一刻的版本；还可以带行范围与人选中的那段原文。交给模型的是指针，不是对象的全文。它不放宽读取权，也不把没挂上的工作区挂上。
>
> **EN**: One mark in the composer with which a person points the agent at an object, such as `@cart.ts:9-12`. It records which mention source handed it over, the identity of the object (for a file in a workspace, the instance and the relative path) and the version at that moment. It can also carry a line range and the text that the person selected. The model receives a pointer, not the whole object. A mention widens no read permission and attaches no workspace.

- **形态**：属性
- **出处**：[会话与工作：在话里指给 agent 看](../../product/sessions-and-work/design.md#在话里指给-agent-看)（rev 30）
- **别混 ①**：不是[斜杠引用](#ul-slash-reference--斜杠引用--slash-reference)。`/` 点的是方法，受理时把正文装进来；`@` 点的是对象，只给指针。
- **别混 ②**：不是[附件](execution-and-outcome.md#ul-attachment--附件--attachment)。附件是上传后不变的一份拷贝，点名指向会变的对象。
- **注意**：动词「点名」的意思是写出名字指定某一样，别处照常用。说这一处标记时用名词「点名」或「一枚点名」，说敲 `/名字` 用斜杠引用，见 [C-101](../conflicts.md#c-101点名这个动词与点名这个词)。
- **弃用**：~~「提及」~~、~~「文件引用」~~

### UL-mention-source · 点名来源 · Mention Source

> **中**：另一个领域在与[点名](#ul-mention--点名--mention)的关系里扮演的角色：它登记一种点得到的对象，按人打的片段在这个会话此刻够得着的范围里搜，受理时核一枚点名指的东西还在不在、许不许、变没变，并把它写成交给模型的那一小段。会话不认识任何一种。官方有哪几份见[点名的规格](../../../../packages/session/docs/specs/pointing-at-things.md#点名来源)。
>
> **EN**: The role another domain plays toward mentions: it registers one kind of object that can be pointed at, searches for the typed fragment among what this session can reach at that moment, checks at intake whether the object of a mention still exists, is allowed and has changed, and writes the short passage that the model receives. The session knows none of these kinds. The specification of mentions lists the official sources.

- **形态**：属性
- **出处**：[会话与工作：在话里指给 agent 看](../../product/sessions-and-work/design.md#在话里指给-agent-看)（rev 30）
- **别混 ①**：不是[入口来源](reach-and-availability.md#ul-command-entry-source--入口来源--command-entry-source)，那是对 `/` 的同一种角色，一次把全部项交全；点名来源按片段搜，一页一页给。
- **别混 ②**：不是[文件来源](#ul-file-source--文件来源--file-source)，那是交给文件画法的一份内容。
- **注意**：一个来源此刻搜不了，写明是哪一个，不当成没有找到。

### UL-shell-action · 外壳动作 · Shell Action

> **中**：客户端外壳的动作表里按名字登记的一件事：名字、标题、此刻能不能用及原因、怎样执行。按键、命令面板、按钮、系统菜单都只引用它的名字，可用性只在它这里算一处。它由某个界面模块登记，随那个模块的作用域挂上与撤下。对在跑的一轮的控制与界面自己的动作都是外壳动作；控制执行时点名界面此刻看到的那一轮或那一次调用。
>
> **EN**: One thing registered by name in the client shell's action table: a name, a title, whether it can be done now and why not, and how to do it. Keys, the command palette, buttons and the system menu refer to it only by name, and its availability is computed in this one place. A UI module registers it, and it is added and removed with that module's scope. Controls over a running run and the interface's own actions are both shell actions; a control names the run or call the interface sees at that moment.

- **形态**：对象
- **出处**：[Slash Command 同一条命令的四种触发](../../product/slash-commands/design.md#同一条命令的四种触发)（rev 5）
- **别混**：不是 agent 的[动作空间](capabilities-and-composition.md#ul-action-space--动作空间--action-space)里的动作，那是模型能发起的；外壳动作只由人触发，模型看不到。裸写「动作」不作术语
- **注意**：外壳不认识任何一个动作的含义，含义归登记它的界面模块。它是一种[拓展贡献](architecture-core-and-extension.md#ul-extension-contribution--拓展贡献--extension-contribution)：身份是动作表里的名字，随登记它的模块挂上与撤下

### UL-key-binding · 键位绑定 · Key Binding

> **中**：「在哪一层按哪个键，执行哪个[外壳动作](#ul-shell-action--外壳动作--shell-action)」的一条对应。层从里到外是浮层、输入框或当前页、全局，按键时先查最里面的一层。缺省的一套随应用发；人改过的跟着账号存，换一个客户端登录读到同一份。只能绑到控制与界面动作上。
>
> **EN**: One mapping of "in this layer, this key performs this shell action". Layers run from the innermost outwards: overlay, composer or current page, global; a key press looks in the innermost layer first. A default set ships with the application; the person's changes are kept with the account, so another client signed in to the same account reads the same set. Keys bind only to controls and interface actions.

- **形态**：属性
- **出处**：[Slash Command 同一条命令的四种触发](../../product/slash-commands/design.md#同一条命令的四种触发)（rev 5）
- **注意**：不是某个租户的设置；它是账号的偏好，切换租户不变

---

## 通话

### UL-live-call · 通话 · Live Call

> **中**：**人和一个会话的 agent 用声音实时说话的一段**：从接通到收场，两边可以同时说。
> 它由一次 `live` 类型的模型调用承载，由这个会话的[通话前台](#ul-live-front--通话前台--live-front)发起；同一个会话同一时刻至多一通。
>
> **EN**: **A stretch in which a person and the agent of one session talk by voice in real
> time**, from connection to its end; both sides may speak at once. One model call of kind
> `live` carries it, in the run the session makes after it selects the loop for calls. A session has at most one at a time.

- **形态**：对象
- **出处**：[通话：在任何会话里通话](../../product/live/design.md#在任何会话里通话) · [通话里办事](../../product/live/design.md#通话里办事)（rev 5）
- **别混**：**不是另一个会话，也不是会话的一个状态字段**。打电话时会话换的是它选的环；打完电话接着打字的还是同一个会话、同一份日志。
  也不是[一次模型调用](execution-and-outcome.md#ul-model-call--一次模型调用--model-call)的一份回复：它进行中两边一直在送内容，没有「完整的一份回复」。
  **也不是和另一个对象说话**：人面对的仍是这个会话，`live` 类型的模型在前台实时应答，这个会话的 agent 照常办事。
- **注意**：通话的声音不保存；留在会话里的是说过的话的文字。

### UL-call-leg · 接听 · Call Leg

> **中**：**一台设备对一通[通话](#ul-live-call--通话--live-call)的一次接入**：从人在这台设备上按下通话，到这台设备收线。
> 它只在运行期存在，不留耐久记录；它没了，这台设备就收线，通话的结局不由它定。
>
> **EN**: **One attachment of one device to one live call**, from the moment a person presses
> call on that device until the device hangs up. It exists at run time only and leaves no
> durable record. When it is gone the device hangs up; it does not decide how the call ended.

- **形态**：对象
- **出处**：[通话：接听](../../product/live/design.md#接听)（rev 5）
- **别混**：**不是通话本身**。通话怎样收场、花了多少，是那次模型调用的事实；接听只说「哪台设备的麦克风接着它」。

### UL-live-delegation · 通话委托 · Live Delegation

> **中**：**通话中，`live` 类型的模型把一件它凭手里的上下文答不了或办不了的事交出来的一次交出**。
> 每一件有自己的编号；[通话前台](#ul-live-front--通话前台--live-front)把它转给所接的会话，由那个会话的 agent 办，答复点名这个编号说回通话。
>
> **EN**: **One handing-over, during a live call, of something that the `live` model cannot
> answer or do with the context it holds.** Each has its own identifier. The live
> front passes it to the session it stands in front of, the agent of that session does it, and the
> answer goes back into the call under that identifier.

- **形态**：对象
- **出处**：[通话：通话里办事](../../product/live/design.md#通话里办事)（rev 5）
- **别混**：**不是 [agent 派发](#ul-agent-dispatch--agent-派发--agent-dispatch)的 `delegate` 模式**。派发建一个会话；通话委托是 `live` 类型的模型发出的一件事，不建会话，交给人正在用的这个会话。

### UL-live-front · 通话前台 · Live Front

> **中**：**一通[通话](#ul-live-call--通话--live-call)里替人和一个会话传话的那个子会话**：人按下通话时建成，跑通话的环，
> 只听、说、转交，不办事，没有工具；一通一个，通话收场就归档。它所接的会话照常工作，不因通话改变。
>
> **EN**: **The child session that carries words between a person and a session during one live call.**
> It is created when the person presses call and runs the loop of calls. It only listens, speaks
> and passes on; it does no work and has no tools. A call has exactly one, archived when the call
> ends. The session behind it goes on working as before.

- **形态**：属性
- **出处**：[通话：接得上之前说的](../../product/live/design.md#接得上之前说的)（rev 5）
- **别混**：**不是人面对的那个会话**。人面对的会话只有一个，办事的也是它；前台不出现在会话列表里。

### UL-live-intake-source · 通话输入来源 · Live Intake Source

> **中**：**往一通开着的[通话](#ul-live-call--通话--live-call)里添内容的一项登记**：通话开着且人开了它时，它按自己的节奏交条目，
> 每条有给通话用的模型的文字，与零到几份给会话的 agent 的原件。文字当场到；原件跟着下一件通话委托到 agent，
> 除非来源把这一条标成要 agent 现在就看。例：共享屏幕，文字是这句话期间屏幕上有什么，原件是那一屏的图。
>
> **EN**: **A registered item that adds content to an open live call.** While the call is open
> and the person has turned it on, it gives entries at its own pace; each entry has text for
> the model of the call and zero or more originals for the agent of the session. The text arrives
> at once; the originals go to the agent with the next live delegation, unless the source marks
> the entry as one the agent must see now. Example: screen sharing, where the text says what was
> on the screen during a sentence and the original is the picture of that screen.

- **形态**：对象
- **出处**：[通话：通话的输入来源](../../product/live/design.md#通话的输入来源)（rev 5）
- **别混**：**不是[输入来源](#ul-input-source--输入来源--input-source)的一个变体**：它交来的条目经 Live 成为会话的输入，那条输入的输入来源是 Live 登记的同一个。

### UL-speech-span · 说话段 · Speech Span

> **中**：**一通[通话](#ul-live-call--通话--live-call)里，人的设备听到一方在说的一段**：是谁在说，从何时到何时。起止取这台设备自己的钟，
> 由声音的大小判出，不取通话用的模型给的时刻。
>
> **EN**: **A stretch of a live call during which the person's device heard one side speaking**: who spoke, from when to when.
> The device takes both times from its own clock and judges them from the loudness of the sound, not from the times
> the model of the call reports.

- **形态**：属性
- **出处**：[桌面应用：通话](../../product/desktop-application/design.md#通话)（rev 24）
- **别混**：不是转写里的一句话，那是通话用的模型切出来的，带的是它自己的音频钟上的时刻；说话段没有字
- **注意**：它只在这台设备上，用来把设备上别的事（屏幕上是哪一屏、指针在哪）对到一句话上

### UL-page-handoff · 页面交接 · Page Handoff

> **中**：把一个[浏览器标签](grounding-and-isolation.md#ul-browser-tab--浏览器标签--browser-tab)交给人操作，人做完再还给 agent 的那件事。它由 agent 的 `handoff` 命令发起，并出一张[决策卡片](#ul-decision-card--决策卡片--decision-card)。它由两次[标签归属](grounding-and-isolation.md#ul-tab-holder--标签归属--tab-holder)的翻转组成：交出时归人，人答复卡片后归 agent。还回来时设施重读页面，原调用带着页面的新状态继续。
>
> **EN**: Giving one browser tab to the person to operate, and getting it back when the person is done. It is two flips of the tab holder: to the person when it is given, back to the agent after the person answers the card. The agent starts it with the `handoff` command, which raises a decision card. When the tab comes back, the facility reads the page again and the original call continues with the page's new state.

- **形态**：过程
- **出处**：[官方工具：Browser() 页面操作](../../product/official-tools/design.md#tool-browser)（rev 39）
- **别混**：不是 [agent 派发](#ul-agent-dispatch--agent-派发--agent-dispatch)的 `handoff` 方式，那是把工作交给另一个主会话。也不是会话单元在工作进程之间的单元交接，或研发流程里的交接信息包。**正文裸写「交接」不指它**
- **注意 ①**：人答「交回」只表示人认为做完了。页面实际是什么状态，以设施重读的为准
- **注意 ②**：人自己[接管](#ul-take-over--接管--take-over)一个标签再还回来，不出卡片，不是页面交接，只是标签归属的翻转
- **注意 ③**：卡片因工作结束或满了时限而关掉时没有第二次翻转：标签留在人手里，没有锁时到 agent 下一次用到它就收回

### UL-take-over · 接管 · Take Over

> **中**：人按下专门的按钮，把一个[浏览器标签](grounding-and-isolation.md#ul-browser-tab--浏览器标签--browser-tab)或一个应用窗口拿到自己手里，在它的画面里操作。agent 正在操作它时，手上那一下做完就停，并被告知。agent 已经把它交给人时，人同样要按过接管才能动手。在画面上点或滚不算接管。
>
> **EN**: The person presses a dedicated button to take one browser tab or one application window into their own hands and operate it in its picture. If the agent is operating it, the agent stops after the input already on its way and is told. If the agent has already given it to the person, the person still presses take over before they can operate it. Clicking or scrolling on the picture is not a take over.

- **形态**：过程
- **出处**：[官方工具：Browser() 页面操作](../../product/official-tools/design.md#tool-browser)（rev 39）；[官方工具：Computer() 图形界面操作](../../product/official-tools/design.md#tool-computer)（rev 39）
- **别混**：不是[页面交接](#ul-page-handoff--页面交接--page-handoff)或[窗口交接](#ul-window-handoff--窗口交接--window-handoff)，那由 agent 发起并出卡片；也不是工作进程之间接管一个会话单元

### UL-breaker · 熔断 · Breaker

> **中**：人发现 agent 在一处失控时按下的按钮。这一处是一个[浏览器标签](grounding-and-isolation.md#ul-browser-tab--浏览器标签--browser-tab)、一个应用窗口、一个应用，或这台机器上的全部应用。它当场上锁（[标签锁](grounding-and-isolation.md#ul-tab-lock--标签锁--tab-lock)或[桌面锁](grounding-and-isolation.md#ul-desktop-lock--桌面锁--desktop-lock)），agent 正在等的那一步被打断，并收到系统的说明。这一轮工作不取消，别处不受影响。
>
> **EN**: The button the person presses when the agent is out of control in one place: one browser tab, one application window, one application, or every application on this machine. That place is locked at once, by a tab lock or a desktop lock. The step the agent is waiting on is interrupted, and the system tells the agent what happened. The run is not cancelled, and other places are not affected.

- **形态**：过程
- **出处**：[官方工具：Browser() 页面操作](../../product/official-tools/design.md#tool-browser)（rev 39）；[官方工具：Computer() 图形界面操作](../../product/official-tools/design.md#tool-computer)（rev 39）
- **别混**：不是取消一轮工作，也不是调用外部服务时按失败率断开的那种熔断

### UL-window-handoff · 窗口交接 · Window Handoff

> **中**：把一样东西交给人操作，人做完再还给 agent 的那件事。这样东西有三种：一个应用窗口，一个应用的全部窗口，或系统弹出的一个框。它由 agent 的 `handoff` 命令发起，并出一张[决策卡片](#ul-decision-card--决策卡片--decision-card)。交的是应用窗口时，它由[窗口归属](grounding-and-isolation.md#ul-window-holder--窗口归属--window-holder)的两次翻转组成：交出时归人，人答复卡片后归还给原来的会话。系统的框不归任何会话，没有翻转，只等人答复。还回来之后，交出之前看到的内容与引用全部作废，agent 先重新看。
>
> **EN**: Giving one thing to the person to operate: one application window, all windows of one application, or one dialog of the system, and getting it back when the person is done. The agent starts it with the `handoff` command, which raises a decision card. For application windows it is two flips of the window holder: to the person when they are given, back to the session after the person answers the card. A dialog of the system is held by no session, so nothing flips. After it comes back, everything the agent saw before and every reference from then is void, and the agent looks again first.

- **形态**：过程
- **出处**：[官方工具：Computer() 图形界面操作](../../product/official-tools/design.md#tool-computer)（rev 39）
- **别混**：不是[页面交接](#ul-page-handoff--页面交接--page-handoff)，那交的是 agent 自己浏览器里的一个标签。**正文裸写「交接」不指它**
- **注意 ①**：人不等卡片、自己[接管](#ul-take-over--接管--take-over)一个窗口再还回来，只是窗口归属的翻转，不是窗口交接
- **注意 ②**：卡片因工作结束而作废时没有第二次翻转：窗口留在人手里，到 agent 下一次用到它时收回，人也可以自己还

### UL-form-card · 表单卡 · Form Card

> **中**：一种[决策卡片](#ul-decision-card--决策卡片--decision-card)：出卡的工具一次列出几个要人填的字段，人在卡上逐项填写后提交。每个字段有名字、说明与种类；字段可以是[加密字段](#ul-secret-field--加密字段--secret-field)。它的答复逐字段给出值、[秘密引用](#ul-secret-reference--秘密引用--secret-reference)或没填。和别的卡片一样，人可以不填而只提交自由文字，或明确表示不答。
>
> **EN**: A kind of decision card. The tool that raises it lists several fields for a person to fill in at once, and the person fills them in on the card and submits. Each field has a name, a description and a kind, and a field can be a secret field. Its answer gives, for each field, a value, a secret reference, or nothing. As with any other card, the person can submit free text instead, or decline.

- **形态**：变体（父：[决策卡片](#ul-decision-card--决策卡片--decision-card)）
- **出处**：[人在回路：在卡片上填一张表](../../product/human-intervention/design.md#j-hi10-在卡片上填一张表)（rev 11）
- **别混**：不是[问询](#ul-inquiry--问询--inquiry)。问询一个问题一张卡，给候选项；表单卡一张卡多个字段，可以带加密字段

### UL-secret-field · 加密字段 · Secret Field

> **中**：[表单卡](#ul-form-card--表单卡--form-card)上的一个字段带的标记：它的值交给秘密保管，不进卡片的答复、会话历史与给模型的内容，答复里只留一个[秘密引用](#ul-secret-reference--秘密引用--secret-reference)。出卡方可以标，人也可以把没标的字段标上；出卡方标了的，人不能去掉。
>
> **EN**: A mark on one field of a form card. The field's value goes to the secret custody. It does not enter the card's answer, the session history, or anything given to the model, and the answer keeps only a secret reference. The card's issuer can set the mark, and the person can set it on a field the issuer left unmarked. The person cannot remove a mark the issuer set.

- **形态**：属性
- **出处**：[人在回路：在卡片上填一张表](../../product/human-intervention/design.md#j-hi10-在卡片上填一张表)（rev 11）
- **注意**：有加密字段的表单卡必须写明[秘密去处](#ul-secret-destination--秘密去处--secret-destination)

### UL-secret-reference · 秘密引用 · Secret Reference

> **中**：代替一个秘密值出现在答复与工具参数里的不透明记号。它指到秘密保管里的一个值：要么是一张[表单卡](#ul-form-card--表单卡--form-card)的一次提交里一个[加密字段](#ul-secret-field--加密字段--secret-field)的值，要么是租户名下记住的一个值。拿到它的一方读不出值；值只在它的[秘密去处](#ul-secret-destination--秘密去处--secret-destination)被消费它的设施取用。
>
> **EN**: An opaque token that stands in for a secret value in answers and tool parameters. It points to one value in the secret custody: the value of one secret field in one submission of a form card, or a value kept under the tenant. Whoever holds the token cannot read the value. Only the facility that consumes it takes the value, and only at its secret destination.

- **形态**：属性
- **出处**：[人在回路：在卡片上填一张表](../../product/human-intervention/design.md#j-hi10-在卡片上填一张表)（rev 11）
- **注意**：指到一次提交的那一种只在卡片所属的那项工作还在时有效，工作结束后值被删除，引用失效
- **别混**：不是[模型凭据](capabilities-and-composition.md#ul-model-credential--模型凭据--model-credential)或 MCP 凭据。那两样是秘密设置项，由人在设置里配（[资产与规则：配置资产的行为](../../product/assets-and-rules/design.md#配置资产的行为同时守住权限上界)（rev 16））

### UL-secret-destination · 秘密去处 · Secret Destination

> **中**：一个秘密值可以被用在哪里。它在[表单卡](#ul-form-card--表单卡--form-card)登记时定下并写在卡上，人在填之前看得见。[秘密引用](#ul-secret-reference--秘密引用--secret-reference)只能在它的去处被取用，去处对不上时取用被拒绝。去处的种类是封闭的：浏览器里的一个网站来源。
>
> **EN**: Where a secret value may be used. It is fixed when the form card is registered and written on the card, so the person sees it before filling the card in. A secret reference can be taken only at its destination, and a mismatch is refused. The kinds of destination are a closed set: one website origin in the browser.

- **形态**：属性
- **出处**：[人在回路：在卡片上填一张表](../../product/human-intervention/design.md#j-hi10-在卡片上填一张表)（rev 11）
- **注意**：去处只收紧秘密能去的地方。一次动作许不许，仍由放行判断在发起点判

### UL-result-view · 结果界面 · Result View

> **中**：对话里跟在一次工具调用那一行下面、用一种现成样子显示它那份结果的界面，例如一张表、一份清单、一幅图。它记下用哪种样子、哪个字段放在哪里，不抄结果里的值；画的时候值仍从同一份结果里取。它只给人看，给模型的内容里没有它。没有它时，结果照旧是文字。
>
> **EN**: A view in the conversation, below the line of one tool call, that shows the result of that call in a ready-made form such as a table, a list or a chart. It records which form is used and which field goes where, and does not copy the values: they are still read from the same result when it is drawn. It is for the person only; nothing given to the model holds it. Without one, the result stays text.

- **形态**：属性
- **出处**：[结果界面](../../../../packages/session/docs/specs/result-view.md)
- **别混 ①**：不是[决策卡片](#ul-decision-card--决策卡片--decision-card)。卡片等人拿主意，结果界面只是看的
- **别混 ②**：不是工具自带的画法。自带的由工具的作者画，结果界面由装了的 Plugin 从现成的样子里配；工具有自带画法时不用它
- **弃用说法**：~~结果卡片~~、~~智能渲染~~

### UL-notice-place · 通知归处 · Notice Place

> **中**：来源给一条通知或一件持续事项标上的、它归在哪一处的引用，可以没有。同一归处的在面板上收成一块。通知只存、只答，不解释它，也不核它在不在。
>
> **EN**: The reference a source puts on a notification or a standing matter to say where it belongs; it may be absent. Those with the same place are shown as one block on the panel. Notification stores and returns it, and neither interprets it nor checks that it exists.

- **形态**：属性
- **出处**：[回来之后，在一个面板上看和处置](../../product/notifications/design.md#j-no02)（rev 10）
- **别混**：不是通知的对象。对象说这条关于什么，订阅的范围按它判；归处只管摆在哪一块，不影响送给谁、多急

### UL-im-exchange · IM 往来 · IM Exchange

> **中**：一个人的助理在公司 IM 上与同事谈的一件事：一个话题，一个人的私聊，或没有话题的群里同一个人说的、互相引用的那一串。由租户、[IM 账号](#ul-im-account--im-账号--im-account)、在哪、哪一段这四样指明；它有自己的状态（它在谈、你接手、停了、谈完了），同一时刻至多由一段对话来答。
>
> **EN**: One matter that a person's assistant talks over with colleagues on the company's IM platform: a topic, a private talk with one person, or, in a group without topics, the run of messages that quote one another or come from one person. Tenant, IM account, place and run name it. It has a state of its own (talking, taken over, stopped, over), and at most one session answers in it at a time.

- **形态**：对象
- **出处**：[一段往来](../../product/im/design.md#exchange)（rev 2）
- **别混**：不是[会话](agent-runtime-loop.md#ul-session--会话--session)。往来在平台上，会话在系统里；换人接手、谈完再来，往来还是那一段

### UL-im-reply-brief · 代答说明 · Reply Brief

> **中**：人写给助理的一份说明，管 IM 上的一个群或一个人：来找时能说什么、不能说什么，给它看哪个工作区，另外能替人查哪几样。没有它，助理不替人答话。
>
> **EN**: What a person writes for the assistant about one group or one person on the IM platform: what may and may not be said when they come, which workspace it may read, and which few look-ups it may make for them. Without one, the assistant does not answer in the person's name.

- **形态**：对象
- **出处**：[代答说明](../../product/im/design.md#reply-brief)（rev 2）
- **别混**：不是权限。「这个群可以自己回」是一条带目标的权限取值，不写在它里面；它写的「先问我」只是给 agent 看的话。也不是[通话委托](#ul-live-delegation--通话委托--live-delegation)

### UL-im-account · IM 账号 · IM Account

> **中**：租户持有的一份资产，写明助理在一家 IM 平台上用哪个应用的身份收发：由哪个[IM 收发](#ul-im-provider--im-收发--im-provider)去连、它要的选项、要人填的密钥叫什么。
>
> **EN**: An asset a tenant holds that says under which application identity the assistant sends and receives on one IM platform: which IM provider connects, the options it takes, and the names of the secrets a person fills in.

- **形态**：对象
- **出处**：[公司接什么](../../product/im/design.md#connect)（rev 2）
- **别混**：不是[绑定的外部账号](subjects-and-ownership.md#ul-bound-outside-account--绑定的外部账号--bound-outside-account)。那一个说平台上的谁是本人，这一个是助理自己的身份

### UL-im-provider · IM 收发 · IM Provider

> **中**：把一家 IM 平台的消息翻成统一的形状、把要发的话交给那家平台的一份实现，放在 `im.providers` 上，附一张能力表说自己做得了什么。
>
> **EN**: An implementation, placed on `im.providers`, that turns the messages of one IM platform into the common shape and gives that platform what is to be sent, with a table of what it is able to do.

- **形态**：对象
- **出处**：[各家差得很大](../../product/im/design.md#capabilities)（rev 2）
- **别混**：不是通知的投递渠道。渠道单向往外送；它收也发，还答得出一条发没发出去

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)
