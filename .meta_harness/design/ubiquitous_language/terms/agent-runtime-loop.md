# Agent 运行时闭环

**这一卷回答：一段协作怎么从触发走到收束，又怎么回到会话。**

```text
        ┌────────── 会话（纯数据、治理边界，跨多次运行存活）──────────┐
        │                                                              │
   触发 ─→ 运行 ──→ 装配 ──→ 装配清单 ──→ agent runtime ──→ 收束      │
        │          （求值）  （数据，可复用）  （协程，活的）          │
        │                            ↑                                 │
        │            注入：上下文 / 执行环境 / 权限                    │
        │                                                              │
        └── 协程没了，会话还在：记录、授权、成本、血缘都留在这一层 ────┘
```

> **这一卷里只有一样东西是「活的」：[agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime)。**
> 会话与运行是**治理概念**，装配是**一个动作**，清单是**那个动作的求值结果**——
> 三者都不占用计算资源，也都不会「停下来」。

**收在这里的是这个闭环上的每一环**，以及它们各自的归属。
**agent 由什么构成**归[能力与构成](capabilities-and-composition.md)，
**动作落到哪里**归[落地与隔离](grounding-and-isolation.md)。

词条格式与准入判据见 [conventions](../conventions.md)。

> **本卷有七条不归任何一个 topic**——它们是跨全链的治理概念，由产品负责人直接裁决：
>
> - [会话](#ul-session--会话--session) · [运行](#ul-run--运行--run) · [触发](#ul-trigger--触发--trigger) ·
>   [执行尝试](#ul-run-attempt--执行尝试--run-attempt) · [会话内单活跃](#ul-single-active-execution--会话内单活跃--single-active-execution)
>   → [现行词义](../index.md)
> - [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime) ·
>   [取消跟着宿主走](#ul-cancellation-follows-host--取消跟着宿主走--cancellation-follows-host)
>   → [现行词义](../index.md)

## 这一卷最硬的一条

### UL-single-active-execution · 会话内单活跃 · Single Active Execution

> **中**：**一个会话，在同一时刻，至多有一个活跃的[运行](#ul-run--运行--run)，
> 也至多有一个活跃的 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime)。**
> 「同时还有别的事在后台跑」不违反它——那是**同一个运行内部**的事。
>
> **EN**: **Within one session, at any moment, there is at most one active run and at
> most one active agent runtime.** Work continuing in the background does not
> violate this — that belongs **inside** the one active run.

- **形态**：规则
- **出处**：[现行词义](../index.md)（产品负责人 2026-09-18 直接裁决）；
  **主语于 2026-09-20 由「agent runtime」换成 agent runtime**，见 [现行词义](../index.md)
- **注意 ①**：**[通话](interaction-and-dispatch.md#ul-live-call--通话--live-call)不带来第二个答案**（产品负责人 2026-12-07 复核，规则不变）：`live` 类型的模型是这一轮里的一次模型调用，不是 agent runtime；开着的通话属于引起它的那一轮，这一轮不收尾它就不会留下
- **注意 ②**：这条**不是性能约束，是治理约束**——「这个会话现在在干什么」**必须只有一个答案**，
  否则成本、失败与收束都算不清

## 会话这一层

### UL-session · 会话 · Session

> **中**：[工作线](#ul-work-line--工作线--work-thread)的一段：一份模型读的上下文，与在这份上下文里跑过的每一轮[运行](#ul-run--运行--run)、每一次调用。它有自己的身份与[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)，创建时定下属于哪条工作线、是第几段。它比单次运行存活得久，不要求有人说过话。[接续交接](#ul-continuity-handoff--接续交接--continuity-handoff)把它关上之后，它只读，不重新打开。
>
> **EN**: One stretch of a work thread: a context the model reads, together with every run and every call made within that context. It has an identity and a log of its own, and its work thread and its place in that thread are fixed when it is created. It outlives any single run and does not require that anyone has spoken. Once a continuity handoff has closed it, it is read-only and does not reopen.

- **形态**：对象
- **出处**：[会话与工作：管理主子关系和自动归档](../../product/sessions-and-work/design.md#管理主子关系和自动归档)（rev 30）
- **别混 ①**：**不是[终端会话](grounding-and-isolation.md#ul-terminal-session--终端会话--terminal-session)**。
  `Shell()` 开的那个是**执行环境里的东西**，两者毫无关系
- **别混 ②**：不是[工作线](#ul-work-line--工作线--work-thread)。设置、授权、收件、归档与占着的资源归工作线；没有交接过的工作线只有一个会话，两者一一对应，这时说「这个会话」就是说这段对话。涉及交接时必须分清
- **别混 ③**：它是聚合，不是容器：记录与运行各有身份，会话拥有的是它们成立的规则
- **注意 ①**：[作用域层](scope-and-resolution.md#ul-scope-layer--作用域层--scope-layer)里的「会话」一层归它的工作线，不归它自己
- **注意 ②**：**它比 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime) 长寿**——
  协程可被取消、可重新起，没了之后**会话还在、历史还在、认定的定义还在**。
  **它自己不是活物**：它是纯数据、治理性质的概念，不占用计算资源，也不会「停下来」
- **注意 ③**：它有两个不可逆的状态：[会话冻结](#ul-session-freeze--会话冻结--session-freeze)，与被接续交接关上。[归档](#ul-session-archival--会话归档--session-archival)不是它的状态，是工作线的；归档可以撤销，撤销之后工作在同一个会话里接着做
- **注意 ④**：[主会话](#ul-primary-session--主会话--primary-session)与[子会话](#ul-child-session--子会话--child-session)说的是它的工作线与别的工作线的关系。子会话不交接，所以它的工作线恒只有一个会话
- **注意 ⑤**：**它的工作线归哪个租户，在创建那一刻就定了**——它持有
  [创建那一刻的当前租户身份](subjects-and-ownership.md#ul-current-tenant-identity--当前租户身份--current-tenant-identity)，
  [此后不随这个账号切换到别的租户身份而变](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#612-会话持有创建那一刻的租户身份)
- **注意 ⑥**：[选中模型](capabilities-and-composition.md#ul-selected-model--选中模型--selected-model)与每次[模型切换](capabilities-and-composition.md#ul-model-switch--模型切换--model-switch)归它的工作线

### UL-primary-session · 主会话 · Primary Session

> **中**：**所在的[工作线](#ul-work-line--工作线--work-thread)没有父的那个会话。**那条工作线是这段协作的根：
> **没有父的工作线之间生命周期相互独立**，谁也不因为另一条而开始或停止。
>
> **EN**: **A session whose work thread has no parent.** That thread is the root of its
> stretch of collaboration: **threads without a parent are mutually independent in lifecycle** —
> none begins or ends because another did.

- **形态**：变体（父：[会话](#ul-session--会话--session)）
- **出处**：[现行词义](../index.md)（产品负责人 2026-09-21 直接裁决，定义由 PM 起草）
- **注意 ①**：**它是[会话](#ul-session--会话--session)的一种性质，不是另一种对象。**
  主会话与[子会话](#ul-child-session--子会话--child-session)**都完整地是会话**——
  都有耐久身份与自己的日志，**只是在关系里扮演的角色不同**
- **注意 ②**：**[`handoff` 派出去的 agent 落在这里](interaction-and-dispatch.md#ul-subagent--子-agent--subagent)**——
  它「有独立主会话身份」，所以它**不是**子 agent，它的会话是主会话
- **注意 ③**：**[agent 间通信](interaction-and-dispatch.md#ul-inter-agent-communication--agent-间通信--inter-agent-communication)不看是不是主会话**：
  同租户、**会话仍未被归档**的都通
- **注意 ④**：主与子说的是工作线之间的关系。[接续交接](#ul-continuity-handoff--接续交接--continuity-handoff)在同一条工作线里换会话，前后几个都是这条线的主会话，不多出一段对话

### UL-child-session · 子会话 · Child Session

> **中**：**由某个会话的 agent 通过 `delegate` 或 `spawn` 创建出的
> [子 agent](interaction-and-dispatch.md#ul-subagent--子-agent--subagent) 所在的那个会话。**
> 它由**创建**这个动作确立。`delegate` 的子会话从一段交代开始，不带父会话的对话；
> `spawn` 的子会话是从父会话[分叉](#ul-session-fork--会话分叉--session-fork)出来的：
> 分叉点之前的对话按引用与父会话共享，之后它写自己的日志。
>
> **EN**: **The session of a subagent that some session's agent created via `delegate` or
> `spawn`.** It is established by the act of creation. The child session of a `delegate` starts
> from an instruction and carries nothing of the conversation of the parent. The child session
> of a `spawn` is [forked](#ul-session-fork--会话分叉--session-fork) from the parent: it shares
> the conversation before the fork point with the parent by reference, and writes its own log
> after it.

- **形态**：变体（父：[会话](#ul-session--会话--session)）
- **出处**：[现行词义](../index.md)（产品负责人 2026-09-21 直接裁决，定义由 PM 起草）
- **别混 ①**：**`spawn` 是分叉，`delegate` 不是。**`spawn` 的子会话按引用读父会话在分叉点之前的那段对话，
  **不复制**；**派发之后父那边发生的事它看不见**。共享的只有这一段只追加、不会再变的前缀：
  两个会话各有各的写入者，**runtime context 快照不共享**，父会话进行中的工作不带过来。
  `delegate` 的子会话与父会话在存储上不共享任何东西
- **别混 ②**：**「子会话」是会话，「[子 agent](interaction-and-dispatch.md#ul-subagent--子-agent--subagent)」是 agent。**
  前者是后者所在的那个会话
- **注意 ①**：**可以嵌套，层数至多 3**——主会话是第 0 层，子会话的 agent 可以再创建它自己的子会话，第 3 层的不能再创建
- **注意 ②**：**它[无人值守](#ul-session-attendance--会话值守--session-attendance)**。通信不收窄：
  同租户未归档的会话之间[都通](interaction-and-dispatch.md#ul-inter-agent-communication--agent-间通信--inter-agent-communication)
- **注意 ③**：父是派发它的那条[工作线](#ul-work-line--工作线--work-thread)，父那边换过会话，这层关系不变；分叉点在那条线的某一个会话里

### UL-session-attendance · 会话值守 · Session Attendance

> **中**：**一条[工作线](#ul-work-line--工作线--work-thread)随创建固定的一项事实：它的另一头有没有人可以沟通、交互和接收通知。**
> 两个取值：**有人值守**，**无人值守**。人建的主会话与 [agent 派发](interaction-and-dispatch.md#ul-agent-dispatch--agent-派发--agent-dispatch) `handoff` 出的主会话有人值守；
> 派发出的[子会话](#ul-child-session--子会话--child-session)与日程的作业会话无人值守。[接续交接](#ul-continuity-handoff--接续交接--continuity-handoff)不改变它。
>
> **EN**: **A fact fixed when a work thread is created: whether there is a person at the other end
> to talk to, interact with and notify.** Two values: **attended** and **unattended**. Primary
> sessions created by a person or by agent-dispatched `handoff` are attended; dispatched child
> sessions and scheduled job sessions are unattended. A continuity handoff does not change it.

- **形态**：属性
- **出处**：[会话与工作：管理主子关系和自动归档](../../product/sessions-and-work/design.md#管理主子关系和自动归档)（rev 30）
- **别混**：**不是协作模式。**协作模式是人选的做法（要不要 agent 来问），能改；值守是事实（有没有人可问），不能改。
  有人值守的会话选了 `auto-drive`，只关掉提问，仍然可以通知人；无人值守的会话什么模式都问不到人
- **注意 ①**：**无人值守不放松权限**——需要人决定的动作先照[会话运行模式](#ul-session-run-mode--会话运行模式--session-run-mode)处置，仍要人决定的被拒绝并说明没有人可以批准，不因此放行
- **注意 ②**：装配按命令声明的[调用条件](reach-and-availability.md#ul-invocation-condition--调用条件--invocation-condition)决定给不给，**不按工具名**
- **注意 ③**：无人值守的会话里，环上[到人的节点](#ul-person-node--到人的节点--person-node)不存在；拓展件答「问人」按拒绝处置

### UL-session-fork · 会话分叉 · Session Fork

> **中**：**让一个新会话从另一个会话的某一刻接着往下走：分叉点之前的对话两个会话按引用共享，
> 之后各写各的日志。**分叉点是来源会话的一次模型请求的输入边界。共享的那一段不复制，也不会再变；
> 新会话只继承模型看到的对话，不继承来源进行中的工作。
>
> **EN**: **Starting a new session from a moment of another one: the two sessions share the
> conversation before the fork point by reference, and each writes its own log after it.** The
> fork point is the input boundary of one model request of the source session. The shared part is
> not copied and does not change afterwards; the new session inherits the conversation the model
> saw, and none of the work the source has in progress.

- **形态**：过程
- **出处**：[官方工具：派发有三种模式](../../product/official-tools/design.md#三种派发模式)（rev 39）
- **别混 ①**：**不是复制。**复制得到两份互不相干的内容；分叉之后前缀仍只有来源名下的一份，
  新会话读的是同一批记录
- **别混 ②**：**不是共用一本日志。**一个会话仍然只有一个写入者；分叉之后来源写的，新会话看不见
- **注意 ①**：现在只有 `spawn` 产生分叉，来源就是派发者的会话；人不能发起分叉，也不能从更早的一刻分叉
- **注意 ②**：它留下的是新会话的一项随创建固定的事实：来源会话与分叉点。来源归档之后新会话照常读得到前缀

### UL-continuity-handoff · 接续交接 · Continuity Handoff

> **中**：一条[工作线](#ul-work-line--工作线--work-thread)的当前[会话](#ul-session--会话--session)在多次[上下文压缩](record-and-context.md#ul-context-compaction--上下文压缩--context-compaction)后逼近保真界限、或走满配置的模型步数时，由会话治理关上它、打开下一个会话接着做的那一次过程。当前这一轮[运行](#ul-run--运行--run)以已移交收场，人在它收尾时停了它则以被取消收场；同一次提交里旧会话转为只读，新会话以[接续交接棒](record-and-context.md#ul-handoff-baton--接续交接棒--handoff-baton)开篇，以被取消收场时不自己开始。这一轮还在等的工作没有结局时不做；转到后台的不算。
>
> **EN**: The process by which session governance closes the current session of a work thread and opens the next one to go on with the work, when repeated context compactions approach the fidelity limit or the session has taken the configured number of model steps. The current run ends as handed off, or as cancelled if the person stops it while it is winding up; in the same commit the old session becomes read-only and the new one opens with the handoff baton. After a cancelled ending the new session does not start on its own. It does not take place while the run still awaits unsettled work; work moved to the background does not count.

- **形态**：过程
- **出处**：[会话与工作：管理主子关系和自动归档](../../product/sessions-and-work/design.md#管理主子关系和自动归档)（rev 30） ·
  [运行感知与一次模型请求 §7.1](../../product/runtime-context/design.md#71-可替换的上下文压缩服务)（rev 19）
- **别混 ①**：不是 [agent 派发](interaction-and-dispatch.md#ul-agent-dispatch--agent-派发--agent-dispatch)的 `handoff` 模式。派发建出另一条工作线；接续交接不建工作线，也不改变任何关系
- **别混 ②**：不是[会话分叉](#ul-session-fork--会话分叉--session-fork)。分叉共享前缀，两边各做各的；接续交接之后只有新会话在做，前面的原文留在旧会话里供只读检索
- **别混 ③**：不是[会话归档](#ul-session-archival--会话归档--session-archival)。归档收起整条工作线，可以撤销；关上一个会话不能撤销，工作线照常往下走
- **注意**：[子会话](#ul-child-session--子会话--child-session)不执行接续交接，它的工作线恒只有一个会话
- **注意 ②**：一条工作线交接的次数有上限，由部署定，人可以放开。用完而又该交接时不做这件事，也不再压缩，这一轮以失败收场

### UL-work-line · 工作线 · Work Thread

> **中**：一份工作的耐久身份与治理边界，也就是用户看到的一段对话。收到的输入、对它的设置与授权、它占着的外部资源、归档与否都归它。它由一个或依次几个[会话](#ul-session--会话--session)组成，任一时刻只有最后那一个在接着做；[接续交接](#ul-continuity-handoff--接续交接--continuity-handoff)换掉会话，不换工作线。它的身份在创建时分配，与任何一个会话的身份分开。
>
> **EN**: The durable identity and governance boundary of one piece of work, which is what a person sees as one conversation. The inputs it receives, the settings and authorizations made for it, the external resources it holds and whether it is archived all belong to it. It consists of one session or several in turn, and at any moment only the last of them goes on with the work; a continuity handoff changes the session, not the thread. Its identity is assigned when it is created and is distinct from that of any session.

- **形态**：对象
- **出处**：[会话与工作：管理主子关系和自动归档](../../product/sessions-and-work/design.md#管理主子关系和自动归档)（rev 30）
- **别混 ①**：不是来源关系。agent 用 `handoff` 派出去的主会话也有来源，但那是另一件工作，自成一条工作线
- **别混 ②**：不是[会话分叉](#ul-session-fork--会话分叉--session-fork)的几支。分叉之后两边各做各的，各成一条工作线
- **别混 ③**：不是操作系统的线程，也不是模型 API 里的 thread。「工作线程」四个字指前者
- **注意 ①**：为一份工作记的东西（目标、日程、通知订阅、[隔离副本](scope-and-resolution.md#ul-isolated-copy--隔离副本--isolated-copy)）以它的标识为键；说那一段里发生过的一件事时才用会话的标识
- **注意 ②**：口语里的 thread 指的就是它，不另立一个词
- **弃用**：Line of Work（英文旧名）

### UL-session-archival · 会话归档 · Session Archival

> **中**：**把一条[工作线](#ul-work-line--工作线--work-thread)（用户看到的一段对话）收起来的那个动作，以及它之后所处的那个状态。**
> 它是**唯一一个「这段协作到此为止」的锚点**——
> 没有删除对话这回事；[接续交接](#ul-continuity-handoff--接续交接--continuity-handoff)关上一个会话，也不是这段协作结束。
> **它有两条来路**：**手动归**，或**租户启用自动归档后，系统按租户配置的空闲时限自动归**。
> **归档本身可以撤销**，撤销后会话回到休眠、历史一条不少；归档前已经[冻结](#ul-session-freeze--会话冻结--session-freeze)的会话，撤销后回到冻结；
> **但它连带做的三件事不可逆**：子会话级联被归档、未完成的工具执行被中断、模型响应被中断。
>
> **EN**: **The act of putting a work thread away, which the person sees as one conversation, and the state it then sits
> in.** It is **the one anchor for "this collaboration is over"** — there is no deleting a
> conversation, and closing a session in a continuity handoff does not end the collaboration. It arrives **two ways**: **someone archives it by hand**, or,
> **once the tenant turns auto-archival on, the system does so when the tenant's configured
> idle limit is reached**. **Archival itself is
> reversible**: undoing it returns the session to dormant with its history intact, or to frozen
> if the session was frozen before archival. **The
> three things it does on the way in are not**: child sessions are archived transitively,
> unfinished tool executions are interrupted, and the model response in flight is
> interrupted.

- **自动触发**：默认关闭，租户显式开启；自身及归档会级联影响的子会话均无未结束 Run、活跃模型／工具执行及待处理任务，连续空闲达到租户配置的时限（产品不规定固定天数）；标记常驻的主会话豁免；开展新工作终止旧计时，撤销归档后重新计时，进程重启不重置。
- **输入处置**：归档取消待处理任务并保留历史；归档期间拒绝新任务，迟到执行事实只留痕、不入队，撤销归档不自动恢复已取消任务。
- **形态**：过程
- **出处**：[会话与工作：插队、取消工作和归档有不同影响范围](../../product/sessions-and-work/design.md#插队取消工作和归档有不同影响范围) · [管理主子关系和自动归档](../../product/sessions-and-work/design.md#管理主子关系和自动归档)（rev 30）；冻结会话的归档与撤销见 [#618 的决定](https://github.com/nemori-ai/omne-harness-lite/issues/618#issuecomment-6315367596)
- **别混 ①**：**不是删除。**会话的身份与历史一直在，**归档只让它从眼前收起来**
- **别混 ②**：**不是[会话级沙箱的销毁](grounding-and-isolation.md#ul-session-sandbox--会话级沙箱--session-scoped-sandbox)。**
  那挂的是**沙箱自己的最大连续存活时间**，[同一节明写「会话可以无限期存在」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#63-会话级沙箱到点销毁数据不留存)——
  **沙箱没了，会话照活**
- **别混 ③**：**不是[运行终态](#ul-run-terminal-state--运行终态--run-terminal-state)。**
  那几个终态是 **Run 的**，一次运行收场不等于这段协作收场
- **别混 ④**：不是[会话冻结](#ul-session-freeze--会话冻结--session-freeze)。冻结不是第三条来路，也不取消在途的运行；冻结不可逆，归档可以撤销
- **别混 ⑤**：不是[接续交接](#ul-continuity-handoff--接续交接--continuity-handoff)里会话被关上。用户归档的是一段对话，也就是整条[工作线](#ul-work-line--工作线--work-thread)；关上只让其中一个会话停下
- **注意 ①**：**它只往下传，不往上传**——子会话被归档**不会**带走它的父
- **注意 ②**：**撤销归档只还状态，不还工作**：被中断的接不回来，
  被级联归档的子会话**要各自单独撤销**
- **注意 ③**：**它不动[授权](interaction-and-dispatch.md#ul-session-authorization-context--会话授权上下文--session-authorization-context)。**
  授权是数据，**归档不丢**——「工作被取消」推不出「授权也没了」
- **注意 ④**：**自动归的档和手动归的档，后果一模一样**——
  同样级联、同样中断、同样可撤销。**没有「系统归的比较轻」这回事**
- **注意 ⑤**：时限由租户配置，**不是每段对话各设一个**

### UL-session-freeze · 会话冻结 · Session Freeze

> **中**：会话的一个生命周期状态。会话在[采用点](#ul-adoption-point--采用点--adoption-point)判定某个[常驻工具](reach-and-availability.md#ul-resident-tool-set--常驻工具集合--resident-tool-set)的形状无法保持时进入它：没有同形可用实现，原实现耐久地不可装载，而合法胜出的新实现派生的定义与首次采用的定义不[同形](reach-and-availability.md#ul-same-shape--同形--same-shape)。
> 进入之后，会话不再开始新的[运行](#ul-run--运行--run)；已经在途的运行照常走到终态。
> 冻结不可逆，没有解冻。冻结后的会话仍可按会话自己的规则[归档](#ul-session-archival--会话归档--session-archival)；撤销归档后，会话回到冻结，而不是休眠。
>
> **EN**: A lifecycle state of a session. The session enters it when, at an adoption point, it
> finds that a resident tool can no longer keep its shape: no implementation of the same shape
> is available, the original implementation is durably unloadable, and the definition derived from the lawful winning implementation does
> not have the same shape as the first adopted one. After that the session starts no new Run;
> a Run already in progress continues to its terminal state. Freezing is irreversible, and
> there is no unfreeze. A frozen session can still be archived under the session's own rules;
> undoing that archival returns it to frozen, not to dormant.

- **形态**：状态
- **出处**：[会话产品页 常驻工具无法保持形状时，会话冻结](../../product/sessions-and-work/design.md#frozen)（rev 30）；[#618 的决定](https://github.com/nemori-ai/omne-harness-lite/issues/618#issuecomment-6315367596)（PanQiWei 2026-10-21 裁定：冻结是独立的会话状态，不是归档）；判定条件见已采用的 [RFC-0012 会话常驻集合的规则](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#会话常驻集合的规则r1r5)（R5b）
- **别混 ①**：不是[会话归档](#ul-session-archival--会话归档--session-archival)。冻结不中断在途的运行；归档会中断未完成的工具执行与模型响应
- **别混 ②**：不是休眠。休眠的会话可以开始新的运行，冻结的会话不能
- **注意 ①**：只在采用点判定。「耐久地不可装载」要有耐久证据：实现包的摘要缺失，或装载被确定性拒绝。实现暂时缺席、状态未知或被撤权时，会话用[替换件](reach-and-availability.md#ul-stand-in--替换件--stand-in)，不冻结
- **注意 ②**：原因记为 `tool-shape-lost`。Tool 只给出判定与原因，状态转换由会话执行
- **待裁决**：状态的正式名称、转换与会话事实归 Session 域，由 [#580](https://github.com/nemori-ai/omne-harness-lite/issues/580) 承接；Session 域定下后复核本词条

### UL-session-type · 会话类型 · Session Type

> **中**：**一个[会话](#ul-session--会话--session)主要是用来干什么的。**
> 它在会话建立时，**由用户选定的 [AgentDefinition](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md) 算出来**，
> **此后不随来源变化**。
>
> **EN**: **What a session is mainly for.** It is **computed at creation from the
> AgentDefinition the user picked**, and **never changes afterwards**, whatever later
> happens to that definition.

- **形态**：属性
- **出处**：[PF-015 §4 会话类型](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#会话类型) · [§5.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#53-会话类型怎么算出来)（rev 21）
- **⚠️ 别混**：**它不是一道闸门。**它**不参与**
  [放行三元组](../../product/official-tools/design.md#动作放行与环境准入)，
  也不收窄任何[权限](capabilities-and-composition.md#ul-permission--权限--permission)——
  **一个 `coding` 会话不会因为类型就做不了别的事**
- **注意 ①**：**是算出来的，不是绑上去的。**它与来源之间是一条**映射**，
  映射改了**只影响新建的会话**，已存在的一个都不变
- **注意 ②**：**当前五类只能出厂增补**，租户不能自定义——
  [因为租户能自定义的是子 agent](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#为什么类型只能出厂加)
- **注意 ③**：**它唯一的用途是判断「用户此刻聊的，和这个会话本来是干什么的，对不对得上」**——
  对不上时[只提醒，不阻拦](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#66-跑题只提醒不阻拦)

### UL-session-run-mode · 会话运行模式 · Session Run Mode

> **中**：**这个[会话](#ul-session--会话--session)里，「本该问人」的那一刻改怎么办。**
> 权限结果为「问一下」、而已有的[授权表达](interaction-and-dispatch.md#ul-authorization-expression--授权表达--authorization-expression)也没有让这次动作获准时，才轮到它。**恰好三档**：
> **`never`**——当作被拒，**不问任何人**；
> **`auto_permission`**——**先交一次[动作审查](interaction-and-dispatch.md#ul-action-review--动作审查--action-review)，定不了再请求人工判断**；没有人值守时，定不了就拒绝；
> **`bypass-permissions`**——**跳过这次询问**。
> **它不决定哪些动作要问人**，只决定**问不成的那一刻**怎么处置。
>
> **EN**: **What this session does at the moment something would otherwise be put to a
> person.** It applies only when the permission result is "ask" and the authorization
> expressions already on hand do not permit the action. Exactly three: **`never`** — treat it
> as a refusal, asking no one; **`auto_permission`** — **an action review looks first, and what it cannot settle goes
> to a person**, or is refused where nobody attends;
> **`bypass-permissions`** — skip this ask. **It does not decide which actions need asking**,
> only what happens at that moment.

- **形态**：属性
- **出处**：[PF-015 §4 会话运行模式](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#会话运行模式)（rev 21）；
  它在[放行四步](../../product/official-tools/design.md#动作放行与环境准入)（rev 39）里是第 ④ 步
- **⚠️ 别混**：**`auto_permission` 决定「准不准」，执行环境那一维的 `auto_place` 决定「落在哪」**——
  两者会在同一次执行里一前一后出现。**两个名字特意分开取，就是为了不撞**
  （`auto_place` 是[执行环境权限](grounding-and-isolation.md#ul-execution-environment-permission--执行环境权限--execution-environment-permission)的一档，归 PF-005）。
  上游叫 `auto` 的那一档是「不问人、改问模型」；**我们这一档先问模型，定不了的仍问人**。`never` 与 `bypass-permissions` 两档与上游同义
- **注意 ①**：**`auto_permission` 是有闭环的那一档**——问人的答案**落成新的[授权表达](interaction-and-dispatch.md#ul-authorization-expression--授权表达--authorization-expression)**，
  同一动作仍在有效授权范围内、许可未撤回或消费、重要依据未实质改变时，不重复问人；单次许可已经消费或依据变化时重新判断
- **注意 ⑤**：**审查只会收紧**——它放行的，`bypass-permissions` 本来就放行。哪几种不经审查、没有带审查时怎样，见[官方工具：动作放行与环境准入](../../product/official-tools/design.md#动作放行与环境准入)（rev 39）
- **注意 ⑥**：给人看的名字：`never` 是「需要时拒绝」，`auto_permission` 是「替我审」，`bypass-permissions` 是「跳过询问」
- **注意 ②**：**`bypass-permissions` 跳过的是「问」，不是「禁」**——
  **任何层的明确禁止，它一样翻不了案**；拥有者定为「每次都问」或「每个会话都问」的权限，它也跳不过，照样问人
- **注意 ③**：**`never` 不关 `Ask()` 这扇门**——
  [会话运行模式不影响 `ask`](../../product/official-tools/design.md#协作模式与命令限制)，
  向人提问不在放行判断之内；它的交互可用性只受会话协作模式约束
- **维度**：本词专指权限维度，运行时可变；不包括独立的[会话协作模式](#ul-session-collaboration-mode--会话协作模式--session-collaboration-mode)。
- **注意 ④**：**它的限制往子会话传**——[父处于 `never` 时，子不能借自己的会话运行模式取得更宽权限](../../product/official-tools/design.md#动作放行与环境准入)；[父的协作模式限制不能由子会话绕过](../../product/official-tools/design.md#协作模式与命令限制)

### UL-session-collaboration-mode · 会话协作模式 · Session Collaboration Mode

> **中**：这个会话中，人与 agent 以什么方式共同推进工作的运行期属性。当前有两种取值：`co-work` 强调与人的协作共创，开启 Ask()，不启用该模式附加的目标完成检查；`auto-drive` 强调围绕目标的智能体自驱执行，关闭 Ask()，启用防止目标未完成就正常收束的检查。可在会话运行期间切换，与权限维度的会话运行模式、执行环境维度正交。
>
> **EN**: A runtime property of a session describing how the person and agent advance work together. It currently has two values: `co-work`, emphasizing collaborative creation with the person, with Ask() enabled and without the mode-added goal-completion check; and `auto-drive`, emphasizing goal-directed, self-driven execution, with Ask() disabled and a check preventing normal completion while the goal remains unmet. It can change during the session and is orthogonal to the permission dimension of Session Run Mode and to the execution-environment dimension.

- **形态**：属性
- **出处**：[PF-015 §4 会话协作模式](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#会话协作模式)（rev 21）
- **别混**：不是会话用途类型、权限模式或执行环境落点；切成 auto-drive 不自动授予权限，切成 co-work 也不据此变成只读。
- **注意**：Ask() 的开启仍受权限模式约束；关闭不移除或替换 meta 资产。检查的承载、装卸与切换细节归技术设计；会话类型强制要求的完成检查不随 co-work 取消。初始模式归创建入口的产品规则。

### UL-run · 运行 · Run

> **中**：**一次逻辑上的执行请求及其结果**，是**成本、失败与收束的归属单位**。
> 它附着在**恰好一个会话**上。
> **它开始于「有仍具待处理资格、还没被[承接](#ul-input-claim--承接--input-claim)的输入，而且没有未终结的运行，并满足当前准入与适用的登录确认条件」，
> 结束于落一个[运行终态](#ul-run-terminal-state--运行终态--run-terminal-state)**——没有第二种结束方式。
> 中间想了几轮、调了几次工具、转没转后台，**都是它内部的事**。
>
> **EN**: **One logical request to execute, together with its outcome** — the unit to
> which cost, failure and conclusion are attributed. It attaches to **exactly one
> session**. It begins with an eligible unclaimed input, no unfinished Run and satisfied admission conditions, including the applicable login confirmation.
> Reaching a Run terminal state is the only way it ends. How
> many turns of thinking, how many tool calls, whether anything moved to the
> background — **all of that is internal to it**.

- **形态**：对象
- **出处**：[现行词义](../index.md)（产品负责人 2026-09-18 直接裁决，定义由 PM 起草）；
  **边界那两句来自 2026-09-20 与 2026-09-22 的裁决**，见 [PF-012 §4 Run](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#run)（rev 25）
- **别混 ⓪**：**它是纯粹的逻辑概念**。「一次 Run」不对应任何一段进程、一个连接或一次请求——
  **换一个 agent runtime 接着跑，还是这一个**；**队列没空就退不出去，哪怕模型已经没话说了**
- **别混 ⓪′**：**「未终结」不等于「有一副 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime) 活着」**——
  [等人的时候协程可以先被回收，而这个运行还好端端悬在日志上](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#run-未终结不等于有一副-agent-runtime-活着)
- **别混 ①**：**它是逻辑的，不是物理的**——一次 Run 可能经历多次[执行尝试](#ul-run-attempt--执行尝试--run-attempt)。
  **「重跑一次」与「同一次跑的第二次尝试」必须分得开**，否则成本与失败都算错
- **别混 ②**：Run 的**收束**与[一次工具执行的收场](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#55-一次工具执行的收场有六种)**不是一回事**——
  后者是工具那一层的六种，**粒度差着好几层**。**裸写「收场」不作数**
- **注意 ①**：**它不拥有记录**——它往会话的日志里写，**日志归会话**
- **注意 ②**：**它不拥有执行体**——推进它的是 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime)，
  而**一次 Run 可能先后由好几个协程推进**（会话一侧把每一段推进记为一次[尝试](#ul-run-attempt--执行尝试--run-attempt)）
- **注意 ②′**：新 Run 登录确认不等于每个 Attempt 的开始条件；已经执行中的 Run 不因登录到期停止。原合法动作和结果收场沿原准入与运行控制规则。
- **注意 ③**：**怎么被驱动、怎么推进、怎么收束、怎么中断**，归
  [PF-012](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/README.md)；本条只定**它是什么、边界在哪**
- **注意 ④**：**终结之后不再为它发起新动作，但终结前已发起的那些，账迟到了照样归它**，并标明是迟到的——
  [I-11](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#617-run-这一层的七条不变式)；否则「按运行汇总成本」算不全
- **注意 ⑤**：会话[冻结](#ul-session-freeze--会话冻结--session-freeze)后不再开始新的运行。冻结前已经在途的运行照常走到终态。依据见 [#618 的决定](https://github.com/nemori-ai/omne-harness-lite/issues/618#issuecomment-6315367596) 与 [RFC-0012 会话常驻集合的规则](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#会话常驻集合的规则r1r5)（R5b）
- **注意 ⑥**：新 Run 开始是一个[采用点](#ul-adoption-point--采用点--adoption-point)。常驻工具当前记下的登记键从这次运行的[采用依据](#ul-adoption-basis--采用依据--adoption-basis)算出

### UL-trigger · 触发 · Trigger

> **中**：促使系统检查并推进一个[会话](#ul-session--会话--session)工作的信号。
> 它表达输入到达、原等待满足或恢复检查等事件的推进通知角色。
> 是否创建 [Run](#ul-run--运行--run)、创建[执行尝试](#ul-run-attempt--执行尝试--run-attempt)，
> 或继续原尝试，由持久事实及当前执行条件决定。
>
> **EN**: A signal that prompts the system to check and advance work for a session.
> It is the notification role of an input arrival, a resolved wait, or a recovery check.
> Durable facts and current execution conditions determine whether to create a run,
> create an attempt, or continue the current attempt.

- **形态**：属性
- **出处**：[PF-012 §4 Run 的开始与推进边界](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#边界什么让它开始什么让它结束)（rev 25）
- **别混 ①**：它不是 Run 开始事实，也不保证产生一次 attempt。队列从空变非空不是开 Run 的充分或必要条件。
- **别混 ②**：它不授予推进权，也不替代持久输入、承接、等待结果或尝试栅栏。普通追加不因信号送达而中断在途调用。
- **注意 ①**：重复、合并或重建信号不提供新增工作依据，仍按当前持久事实检查；没有可推进工作时不创建 Run 或 attempt。
- **注意 ②**：中断提醒本身不取得待处理资格，也不成为重新开启工作的理由；对原结果及费用的保存不因此创建新 Run。

### UL-pending-message-queue · 待处理消息队列 · Pending Message Queue

> **中**：**一条[工作线](#ul-work-line--工作线--work-thread)里，已经落进[工作线日志](record-and-context.md#ul-work-thread-log--工作线日志--work-thread-log)、
> 仍有待处理资格且还没有由 [Agent Loop](#ul-agent-loop--agent-loop--agent-loop) 持久承接的那些[消息](record-and-context.md#ul-message--消息--message)。**
> **它不是另一份权威，是必须持久维护的工作线日志投影**——
> **已记录的输入减去已被[承接](#ul-input-claim--承接--input-claim)的输入及已取消待处理资格的输入**，这些都是日志里的事实。[接续交接](#ul-continuity-handoff--接续交接--continuity-handoff)不动它。
> **默认按到达先后取**，唯一的例外是[插队](interaction-and-dispatch.md#ul-queue-jump--插队--queue-jump)。
>
> **EN**: **Within one work thread, the messages that have landed in the work thread log but
> remain eligible for processing and have not yet been durably claimed by the agent loop.** It is **a durable projection of the log, not a second source of truth** — which messages remain eligible and unconsumed is derivable from the log
> itself. A continuity handoff leaves it as it is. Messages are taken **in arrival order**, the sole exception being a queue jump.

- **形态**：视图
- **出处**：[PF-012 §4 待处理消息队列](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#待处理消息队列)（rev 25）
- **别混 ①**：**它不是一个收件箱。**收件箱是东西送到的地方，
  **而这里的每一项都已经是日志里的一条消息了**——[到达要先被受理并落账](interaction-and-dispatch.md#ul-inbound-arrival--入站到达--inbound-arrival)，才谈得上排队
- **别混 ②**：**[控制指令](interaction-and-dispatch.md#ul-control-command--控制指令--control-command)不进这个队列**——
  它是处置不是内容，受理先保存目标与可恢复处置责任，实际生效另按该动作判断
- **注意 ①**：**它决定[运行](#ul-run--运行--run)退不退出**：非空就接着消费，空了才收束。
  **「模型没话说了」不等于做完了**
- **注意 ②**：**投影这个形状不是实现取舍，是被两条规矩逼出来的**——
  [组装是纯派生的](#ul-agent-loop--agent-loop--agent-loop)（不能另立一份由组装消费的权威队列），
  且**停机是主路径的一部分**（攒在内存里一次重启就丢）
- **注意 ③**：**什么东西会进来、怎么受理、一次取几条**，归
  [PF-014](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-014-inbound-intake-and-queueing/README.md)；本条只定**它是什么**

### UL-input-claim · 承接 · Input Claim

> **中**：**[Agent Loop](#ul-agent-loop--agent-loop--agent-loop) 把[待处理消息队列](#ul-pending-message-queue--待处理消息队列--pending-message-queue)里的一批[消息](record-and-context.md#ul-message--消息--message)
> 通过持久记录取走、交给某一次[运行](#ul-run--运行--run)去处理这件事。**读取消息或开始执行不构成承接；承接后退出待处理队列，原消息与承接记录仍保留。
> **每一次承接都在同一次提交里记两处：[工作线日志](record-and-context.md#ul-work-thread-log--工作线日志--work-thread-log)记这几条已被取走，[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)记送达**——
> 「哪些已经被承接」是队列那道减法的减数，**不落，队列在停机之后就重建不出来**。
>
> **EN**: **The agent loop taking a batch of messages out of the pending message queue
> and durably assigning them to one run.** Reading or starting work is not a claim. A claimed message leaves the pending queue, but its content and claim record remain. **Every claim is written in one commit to both logs: the work thread log records that the inputs were taken, and the session log records their delivery**: which
> inputs have been claimed is the subtrahend the queue is derived from, and without it
> the queue cannot be rebuilt after a restart.

- **形态**：过程
- **出处**：[PF-012 §4 边界](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#边界什么让它开始什么让它结束) ·
  [§6.16](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#616-日志里至少要有这几种-run-相关的条目)（rev 25）
- **别混**：**不是[入站到达](interaction-and-dispatch.md#ul-inbound-arrival--入站到达--inbound-arrival)**——
  到达说的是**东西进了日志**，承接说的是 **loop 把它取走去做**。两者之间就是排队那段时间
- **注意 ①**：**一次运行的承接范围会在它跑着的时候继续长**——
  [新到的东西默认并入当前那一次](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#run-跑着的时候又进来一条东西)，所以边界到终结时才完全确定
- **注意 ②**：**每条已记录的输入至多被承接一次**（那一轮失败而归还的除外）；最新那次运行已终结而它还没被承接，
  就必须有一次新的运行把它承接掉（[PF-012 I-12](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#617-run-这一层的七条不变式)）

### UL-run-attempt · 执行尝试 · Run Attempt

> **中**：**同一次[运行](#ul-run--运行--run)内，会话一侧取得的第几次推进尝试**——
> 会话一侧为这次运行换一副 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime) 接着推进时记下的那一段关联。
> **它由会话一侧拥有，不是 agent runtime 的启动计数**；
> Agent 一侧不要求、也不解释它，会话一侧把它对应到 Agent 一侧的什么，由外部协调者维护。
> 只有会话一侧为这次运行换一副 agent runtime 接着推进才产生新尝试；崩溃恢复或等待回收后接续，仍属同一运行。原 agent runtime 仍有效时的等待恢复、普通追加和模型调用内部重试不创建新尝试。
> **它的身份是 (哪次运行, 第几次)，从日志里那条「尝试开始」记录派生，不另立权威；可持久化投影。**
>
> **EN**: **Which advancement attempt the session side has taken for the same run** — the association the
> session side records when another agent runtime takes over advancing the run. **The session side owns it; it is not a count of
> agent-runtime starts.** The agent side neither requires nor explains it, and an external coordinator maintains
> what the session side maps it to on the agent side. A new attempt arises only when the session side has another
> agent runtime take over advancing the run; recovery after a crash or after release during a wait remains within the same run.
> Resuming while the original agent runtime is still valid, appending input, or retrying within a model call does not create an attempt.
> **Its identity is (which run, which ordinal), derived from the attempt-start record in the log; it may be
> persisted as a projection, not as independent truth.**

- **形态**：视图
- **出处**：[现行词义](../index.md)（PM 起草；与前身系统「logical Run / physical attempt」同构）；
  **形态与身份于 2026-09-22 定死**，见 [PF-012 §4 执行尝试](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#执行尝试)（rev 25）；
  会话一侧拥有、Agent 不要求它，见[产品页 一次工作怎样推进](../../product/agent-progression/design.md#一次工作怎样推进)与[扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限)（rev 22）；用户决定，2026-10-17 Agent 扩展继承与边界对齐
- **别混**：**不是 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime)，也不是 [Agent 执行](#ul-agent-execution--agent-执行--agent-execution)**——
  后两者是 Agent 一侧的概念；执行尝试是会话一侧「这次运行的第几次推进」。
  **一次尝试对应 Agent 一侧的哪次[执行挂接](#ul-execution-attachment--执行挂接--execution-attachment)或 Agent 执行，由外部协调者维护**，不是本条的内容
- **注意 ①**：**它有一个指得到的身份，但没有自己的存储**——内存态重算即得，
  花的钱记在成本条目里，做过的事记在效果条目里，**它本身没有「只有它知道」的东西**
- **注意 ②**：**序号显式写在那条尝试开始记录里**，不靠数前面有几条；
  [「只有序号最大的那次尝试能写入推进运行的记录」这道栅栏拿它做比较](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#同一个-run-同一时刻只有一副协程在推它)
- **注意 ③**：**这一条是「治理性质」的直接后果**——一次网络抖动重试若算成两次运行，**账和失败都算错**。
  **成本明细按它记，汇总按运行算**
- **注意 ④**：**执行开始之后位置不按它计**——那个位置按[Agent 执行](#ul-agent-execution--agent-执行--agent-execution)的新开计，见[执行开始之后](#ul-execution-started-position--执行开始之后--execution-started-position)

### UL-attempt-fence · 尝试栅栏 · Attempt Fence

> **中**：**同一次[运行](#ul-run--运行--run)里，只有序号最大的那次[执行尝试](#ul-run-attempt--执行尝试--run-attempt)可以写入推进运行的记录**，
> 序号更小的尝试不能再推进运行；已经发出去的动作，其响应体与账仍照样落，仍归该运行、标明迟到，不使旧尝试或运行复活。一次尝试**被取代**，是指[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)里
> 已经有了同一次运行、序号更大的尝试——从那一刻起栅栏对它关上，**此后不再打开**。
> 拿来比较的就是日志里已经写下的尝试序号：**不另设一把锁，也不在日志之外另立一份「谁是当前那次」的权威**。
>
> **EN**: **Within one run, only the run attempt with the highest ordinal may write records that advance the run**;
> a lower-ordinal attempt cannot advance it. Responses and accounts for actions already dispatched are still recorded against that run, marked late, without reviving either. An attempt is **superseded** once the
> session log holds an attempt of the same run with a higher ordinal — from that moment the fence is
> closed to it and **never reopens**. What it compares is the attempt ordinal already written in the
> log: **no separate lock, and no second record of "which attempt is current" kept outside the log**.

- **形态**：规则
- **出处**：[PF-012 §5.7 同一个 Run 同一时刻只有一副协程在推它](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#同一个-run-同一时刻只有一副协程在推它) ·
  [§6.17 I-15](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#617-run-这一层的七条不变式)（rev 25）
- **⚠️ 别混 ①**：**不是锁，也不是租约**——它不挡一副旧协程接着跑，只让它写不进推进运行的记录；它只比序号，不看谁先到、谁超时
- **别混 ②**：**不是[会话内单活跃](#ul-single-active-execution--会话内单活跃--single-active-execution)**——
  那条是要守住的不变式（一个会话同一时刻至多一个活跃运行、一副活跃 agent runtime）；
  这一条兑现的是它下面的一个前提：**同一个运行不被两副协程同时推进**——恢复逻辑起了新的一副、旧的那副又活过来时，靠它让旧的不能再推进运行
- **注意 ①**：**它靠序号显式写在日志里成立**：每次尝试先落那条带序号的尝试开始记录，再以这次尝试写别的
  （[PF-012 §6.16](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#616-日志里至少要有这几种-run-相关的条目)；I-15 序号严格递增）——**序号不是数出来的**
- **注意 ②**：**裸写「已被取代」不指它**——那几个字在别处也说被新决定取代的旧决定、被新求值取代的旧求值。
  说尝试时写「这次尝试已被取代」；「运行已终结」是另一件事，说的是运行落了[运行终态](#ul-run-terminal-state--运行终态--run-terminal-state)
- **注意 ③**：栅栏拒绝的是旧尝试推进运行的写，独立执行的结果与结算仍保留；当前尝试可以承接仍被该 Run 等待的调用结果，不能复活终结的 Run；[C-34](../conflicts.md#现有冲突) 已由产品负责人裁决闭合。

### UL-run-terminal-state · 运行终态 · Run Terminal State

> **中**：一次[运行](#ul-run--运行--run)的结局，**恰有四种：完成 · 失败 · 被取消 · 已移交**。已移交指这一轮结束了，它的工作在同一条工作线的下一个会话里接着做。
> 到了就回不去，**且只从一个出口落账**。
> **停下来等人不是终态**——那是它还活着时的一种姿态。
>
> **EN**: The outcome of a run — **exactly four: completed, failed, cancelled, handed off**.
> Handed off means that this run ended and its work goes on in the session that continues it.
> Once reached it is irreversible, and it is recorded through a **single point of
> exit**. **Waiting on a person is not one of them**; that is a posture the run
> holds while still alive.

- **形态**：状态
- **出处**：[会话与工作：一次工作可以等待、恢复和并行调用](../../product/sessions-and-work/design.md#一次工作可以等待恢复和并行调用)（rev 30）；「不可逆且只有一个出口」的历史来源 [PF-012 §6.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#66-终态不可逆且只有一个出口)（rev 25）
- **别混**：**不是[终局](execution-and-outcome.md#ul-terminal-disposition--终局--terminal-disposition)**——
  终局说的是**一件[非常态](execution-and-outcome.md#ul-off-nominal--非常态--off-nominal)**走完了整条阶梯，
  这一条说的是**这一次运行**的结局。**两条线各走各的**：Run 已经落了终态，那件非常态可能还在往外交
- **注意**：[被取消自成一种](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#67-用户可以中断而中断不是失败)，**不并进失败**

## 怎么往前走

> **[Run](#ul-run--运行--run) 是被写下来的那一半，[Agent Loop](#ul-agent-loop--agent-loop--agent-loop) 是被重新算出来的那一半。**
> 缺前者，停机之后不知道当时在哪；缺后者，知道在哪也算不出下一步。

### UL-agent-loop · Agent Loop · Agent Loop

> **中**：**一次[运行](#ul-run--运行--run)怎么从这一步走到下一步**的那套逻辑，
> 写成一个纯函数：下一步由[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)
> 与[当下条件](#ul-current-conditions--当下条件--current-conditions)算出来，
> **不由任何活在进程里的东西决定**。**同一份日志配同一份当下条件，算出来的下一步唯一。**
>
> **EN**: The logic by which one run advances from each step to the next, expressed
> as a **pure function**: the next step is computed from the session log and the
> current conditions, **never from anything living inside a process**. The same log
> and the same conditions always yield the same next step.

- **形态**：规则
- **出处**：[PF-012 §4 Agent Loop](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#agent-loop)（rev 25）
- **别混 ①**：**不是 [Run](#ul-run--运行--run)**——Run 是那次运行本身，Agent Loop 是推进它的那套逻辑
- **别混 ②**：**不是 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime)**——
  **这一条是被求值的那个函数，那一条是求值它的那个协程**。
  函数没有寿命，协程有；**函数算不坏，协程会被取消**
- **注意**：**「状态转移方程」是它的另一种说法**（产品负责人 2026-09-17 原话），两者不是两个概念

### UL-loop-graph · 环图 · Loop Graph

> **中**：**一个环的全部内容，写成数据**：一组有名字的[环节点](#ul-loop-node--环节点--loop-node)、一个起点、一组变量。
> 每个节点给它的每一种结局写明去处；走回前面、闭合成回路的去处带上限。**它不是一段要运行的程序**：
> 不跑也读得出它有哪些节点、要用什么、哪里可能等人。
>
> **EN**: **The whole content of one loop, written as data**: a set of named loop nodes, a start
> node and a set of variables. Each node states where to go for each of its outcomes; a route
> that closes a cycle carries a bound. **It is not a program to run**: its nodes, what it needs
> and where it may wait for a person can all be read without running it.

- **形态**：对象
- **出处**：[产品页 环是一张图](../../product/agent-progression/design.md#环是一张图)（rev 22）；负责人 2026-12-02
- **身份靠什么**：内容的摘要。内容相同就是同一张
- **怎么生怎么灭**：随一份[环定义](capabilities-and-composition.md#ul-loop-definition--环定义--loop-definition)或
  [工作流定义](capabilities-and-composition.md#ul-workflow-definition--工作流定义--workflow-definition)的版本发布而生；
  或在一次[动态工作流](interaction-and-dispatch.md#ul-dynamic-workflow--动态工作流--dynamic-workflow)发起时交进来，按内容存一次。
  有执行或版本引用它时不删
- **别混 ①**：**不是 [Agent Loop](#ul-agent-loop--agent-loop--agent-loop)**——Agent Loop 是推进一次运行的那个纯函数，环图是它的写法
- **别混 ②**：**不是[环的站位](#ul-loop-marking--环的站位--loop-marking)**——环图在一次执行里不变，站位一直在变

### UL-loop-node · 环节点 · Loop Node

> **中**：**[环图](#ul-loop-graph--环图--loop-graph)上的一个位置。**站在它上面，就是在做它那一件事、等它的结局；
> 结局到了，按它写明的去处走到下一个节点。每种节点有哪几种结局是固定的。
>
> **EN**: **One place on a loop graph.** Standing on it means doing its one thing and waiting
> for its outcome; when the outcome arrives, the execution moves to the node that this node
> names for that outcome. The set of outcomes of each kind of node is fixed.

- **形态**：位置
- **出处**：[产品页 环是一张图](../../product/agent-progression/design.md#环是一张图)（rev 22）
- **别混**：**不是 [Loop 拓展点](#ul-loop-extension-point--loop-拓展点--loop-extension-point)**——拓展点是挂拓展件的位置；
  环节点是环自己走的位置。环声明的拓展点在环图上是一个节点，Agent 的七个点不是
- **注意**：节点是写环的人定下的，不在运行中创建。把同一段子图对一批项各跑一份，多出来的是份数，不是节点

### UL-person-node · 到人的节点 · Person Node

> **中**：**另一头是人的[环节点](#ul-loop-node--环节点--loop-node)**：没有新输入就等人。它比别的节点多一种结局「没有人」。
> [无人值守](#ul-session-attendance--会话值守--session-attendance)的会话里它不存在：本来要走到它的地方，直接按「没有人」的去处走。
>
> **EN**: **A loop node whose other end is a person**: with no new input it waits for one. It has
> one outcome more than other nodes, "nobody". In an unattended session it does not exist:
> every route that would reach it follows its "nobody" route instead.

- **形态**：位置
- **出处**：[产品页 没有人可等的时候](../../product/agent-progression/design.md#没有人可等的时候)（rev 22）；负责人 2026-12-02
- **别混 ①**：**不是[决策卡片](interaction-and-dispatch.md#ul-decision-card--决策卡片--decision-card)**——卡片是一个动作或一件拓展件要人拿主意；
  到人的节点是环这一层在等人的下一句话
- **别混 ②**：**不是每个会等的取输入节点**——等指定来源的那一种，等的是别的 agent 的来话或后台调用的结局，另一头不是人；
  无人值守的会话里它还在
- **注意**：无人值守时用的那张图由同一张环图得出，不另写一份

### UL-loop-marking · 环的站位 · Loop Marking

> **中**：**一次 [Agent 执行](#ul-agent-execution--agent-执行--agent-execution)此刻站在[环图](#ul-loop-graph--环图--loop-graph)的哪几个节点上**，
> 连同同一段子图几份在跑、几份有了结局，各条回路走了几次。它由已经记下的事实算出，不另存。
>
> **EN**: **Which nodes of the loop graph one agent execution stands on at this moment**,
> together with how many instances of a sub-graph are running or settled and how many times
> each cycle has been taken. It is computed from recorded facts and is not stored
> separately.

- **形态**：视图
- **出处**：[桌面应用：环的图](../../product/desktop-application/design.md#环的图)（rev 24）；负责人 2026-12-02
- **别混**：**不是[运行等待态](interaction-and-dispatch.md#ul-run-wait-state--运行等待态--run-wait-state)**——等待态说这次运行在等哪一类东西；
  站位说它在环图的哪里
- **注意**：拓扑不变，站位一直在变。拓扑只在会话改选了环之后、从下一次执行起变

### UL-closing-disposition · 收口处置 · Closing Disposition

> **中**：**一条[工作线](#ul-work-line--工作线--work-thread)随创建固定的一项事实：它的一次执行被取消而收口时，还在途的调用怎样处置。**
> 两个取值：**交保管**（不替对方取消，之后到的结果照收），**撤回**（逐个停下，先记下要停哪些再去停）。
>
> **EN**: **A fact fixed when a work thread is created: what happens to the calls still in flight
> when one of its executions is cancelled and closes.** Two values: **custody** (do not cancel
> the other side; results that arrive later are still received) and **withdraw** (stop each
> one, recording which ones before stopping them).

- **形态**：属性
- **出处**：[会话与工作：管理主子关系和自动归档](../../product/sessions-and-work/design.md#管理主子关系和自动归档)（rev 30）
- **别混**：**不是[会话值守](#ul-session-attendance--会话值守--session-attendance)**——值守说有没有人可等；收口处置说取消时在途的调用怎么办。两项各自随创建固定
- **注意**：取「撤回」的只有[承载会话](interaction-and-dispatch.md#ul-carrier-session--承载会话--carrier-session)；别的会话都取「交保管」

### UL-agent-runtime · agent runtime · Agent Runtime

> **中**：**反复求值 [Agent Loop](#ul-agent-loop--agent-loop--agent-loop)、通过[执行挂接](#ul-execution-attachment--执行挂接--execution-attachment)把一次 [Agent 执行](#ul-agent-execution--agent-执行--agent-execution)往前推的那个协程。**
> 会话路径中，那次 Agent 执行对应一次[运行](#ul-run--运行--run)的一段推进。
> 它有独立的执行上下文，能在 await 点挂起与恢复，**能被独立取消**，有自己的生命周期。
> **一次 Agent 执行结束后，它回到空闲并保持[登记](#ul-agent-registration--agent-登记--agent-registration)，可以承接下一次 Agent 执行**；前后两次执行之间不沿用主体、授权、取消状态、输入队列与结果游标。
> 它**持有[待处理消息队列](#ul-pending-message-queue--待处理消息队列--pending-message-queue)并循环取用**，
> 因此是全系统**唯一的 event loop**。
> **它不拥有独立推进状态**：推进事实保存在协程之外的耐久记录里（会话路径中是[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)，由外部协调者维护）；会话路径中，会话配置归[工作线](#ul-work-line--工作线--work-thread)，可恢复 context 由会话持有；当下条件从当前来源取得。
>
> **EN**: **The coroutine that repeatedly evaluates the agent loop and, through an execution attachment, drives one
> agent execution forward.** On the session path that execution corresponds to one stretch of advancing a run.
> It has its own execution context, suspends and resumes at await points,
> **can be cancelled independently**, and has a lifetime of its own. **When one agent execution ends, it returns to
> idle, stays [registered](#ul-agent-registration--agent-登记--agent-registration), and can take up the next agent execution**; it carries no principal, authorization,
> cancellation state, input queue or result cursor from one execution to the next. It **holds the
> pending message queue and consumes from it in a loop**, making it the **only event
> loop in the system**. **It owns no independent progression state**: progress is kept in durable records outside the coroutine (on the session path, the session log, maintained by an external coordinator). On the session path, session configuration and recoverable context outlive the coroutine. Current conditions are obtained from their sources.

- **形态**：对象
- **出处**：[现行词义](../index.md)（产品负责人 2026-09-20 直接裁决）；
  它推进的是 Agent 执行而不是某个执行尝试，见[产品页 使用场景](../../product/agent-progression/design.md#使用场景)与[扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限)（rev 22）；用户决定，2026-10-17 Agent 扩展继承与边界对齐
- **它就是 [SYS-COMPOSITION](../../../../docs/requirements.md#定义装配与活体sys-composition) 说的「活体」**——
  那一段描述的计算资源、可回收可重建、因资源治理而生灭，**逐条说的都是协程**
- **注意 ①**：**会话路径中，[一个会话同时至多一个](#ul-single-active-execution--会话内单活跃--single-active-execution)**；
  它**与[执行尝试](#ul-run-attempt--执行尝试--run-attempt)不一一对应**——执行尝试是会话一侧拥有的关联，不是 agent runtime 的启动计数。
  换一副 agent runtime 或换一次执行挂接接续同一次 Agent 执行时，不因此成为新的一次执行
- **注意 ②**：**它按[装配清单](#ul-assembly-manifest--装配清单--assembly-manifest)起，但不等于清单**——
  清单是数据、可复用；协程是活的、会没
- **注意 ③**：会话路径中，它代表当前 Run 发起模型／工具执行，持有[运行时句柄](#ul-runtime-handle--运行时句柄--runtime-handle)来等待或控制；两类执行的生命周期均归会话，释放句柄不取消执行。主流程等待依赖不等于生命周期依附，见[取消范围](#ul-cancellation-follows-host--取消跟着宿主走--cancellation-follows-host)。
- **注意 ④**：空闲与承接下一次执行的系统表述见已接受系统页 [Agent runtime](../../../../docs/architecture/runtime/agent-runtime.md#实例执行与执行挂接)

- **输入与恢复依据**：[PF-012 §4 agent runtime](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#agent-runtime)（rev 23）。

### UL-agent-execution · Agent 执行 · Agent Execution

> **中**：**Agent 的一次逻辑执行：从开启一次新的推进起，到 Agent 在必要检查成立后结束自己的这段推进止。**
> 换一次[执行挂接](#ul-execution-attachment--执行挂接--execution-attachment)或换一副 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime) 接续它，包括重挂接和实例换代，仍是同一次；只有新开一次逻辑执行才是新的一次。
> 其间已取得的判断、效果和答复，接续后继续使用。
> **Agent 不要求它关联会话、运行或执行尝试，也不解释这些关联**；会话路径中它与[运行](#ul-run--运行--run)的对应由外部协调者维护。
>
> **EN**: **One logical execution of the agent: from the start of a new advancement until the agent itself ends it once the required checks hold.** Continuing it through a new execution attachment or another agent runtime, including re-attachment and instance replacement, is still the same execution; only a newly started logical execution is a new one. Judgements, effects and answers already obtained stay in use after it continues. **The agent neither requires nor explains any session, run or attempt for it**; on the session path, an external coordinator maintains how it corresponds to a run.

- **形态**：对象
- **出处**：[产品页 使用场景](../../product/agent-progression/design.md#使用场景) · [扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限) · [人的决定与等待](../../product/agent-progression/design.md#人的决定与等待)（rev 22）；用户决定，2026-10-17 Agent 扩展继承与边界对齐
- **别混 ①**：**不是[运行](#ul-run--运行--run)**——运行是会话一侧的一次逻辑执行请求，成本与失败的归属单位，由会话治理；Agent 执行是 Agent 自己的一次推进，Agent 不知道运行存在
- **别混 ②**：**不是 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime)**——runtime 是推进它的协程，会换；执行是被推进的那一件事，不随协程没而没
- **别混 ③**：**不是[工具执行](execution-and-outcome.md#ul-tool-execution--工具执行--tool-execution)**——工具执行是一次工具调用，一次 Agent 执行里可以发起多次
- **别混 ④**：**不是[执行尝试](#ul-run-attempt--执行尝试--run-attempt)**——尝试是会话一侧对运行的推进记账

### UL-execution-attachment · 执行挂接 · Execution Attachment

> **中**：**一副 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime) 对某一次 [Agent 执行](#ul-agent-execution--agent-执行--agent-execution)的一次物理承接。**
> 重挂接和实例换代，都是为同一次执行换一次执行挂接；换执行挂接不使执行成为新的一次，也不再经过[执行开始之后](#ul-execution-started-position--执行开始之后--execution-started-position)位置。
> 它不是[执行尝试](#ul-run-attempt--执行尝试--run-attempt)，后者由会话一侧拥有。
>
> **EN**: **One physical taking-up of one agent execution by one agent runtime.** Re-attaching and replacing the instance both give the same execution a new execution attachment. A new execution attachment does not make the execution a new one and does not pass the execution-started position again. It is not a run attempt, which the session side owns.

- **形态**：对象
- **出处**：[产品页 扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限)（rev 22）；用户决定，2026-10-17 Agent 扩展继承与边界对齐；形态由 Agent 契约的[对象模型](../../../../packages/agent/SPEC.md#领域边界)裁定，该契约已由[技术接受](https://github.com/nemori-ai/omne-harness-lite/issues/384#issuecomment-6258475204)采用，见 [C-59](../conflicts.md#c-59执行挂接的形态)
- **别混 ①**：**不是[附件](execution-and-outcome.md#ul-attachment--附件--attachment)**——附件是存进存储、agent 自己去取的文件，Tool 结果里的 attachments 也指它；本条只指 agent runtime 对执行的承接
- **别混 ②**：**不是[执行尝试](#ul-run-attempt--执行尝试--run-attempt)**——尝试是会话一侧的推进记账，执行挂接是 Agent 一侧的概念
- **注意 ①**：**不许简称 attachment**，英文与代码名都写全称（Execution Attachment、`ExecutionAttachment`、`ExecutionAttachmentId`、`executionAttachment`），因为裸写的 attachment 已指[附件](execution-and-outcome.md#ul-attachment--附件--attachment)；中文同理写「执行挂接」，正文在没有歧义处可以写「挂接」。Agent 契约已按此命名；已接受页的旧写法已回改，见 [C-64](../conflicts.md#c-64执行挂接的候选类型名)
- **注意 ②**：为同一次执行取得新的执行挂接有恢复与接管两条路径，前提、独立的主体资格和结果归 [Agent 契约的恢复与接管](../../../../packages/agent/SPEC.md#受理恢复与接管)。产品正文没有区分这两条路径，本词表不为它们另立词条
- **弃用**：~~挂载~~ ~~Agent Attachment~~

### UL-agent-registration · Agent 登记 · Agent Registration

> **中**：**宿主为一副 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime) 实例作的一次发布记录，使该实例可被发现、可接受调用。**
> 它有自己的身份和三种状态：已发布、撤除中、已撤除。
> 宿主重新发布同一个仍然存活的实例时，产生后继登记，取代旧登记；旧登记的身份不能作用于后继登记。
> 已撤除的登记留下身份记录，使同一次撤除可被认回。
> 登记是宿主拥有的记录，不是 agent runtime 本身，也不授予推进资格。
>
> **EN**: **The record a host makes when it publishes one agent runtime instance so that the instance can be discovered and can accept calls.** It has an identity of its own and three states: published, withdrawing and withdrawn. When the host publishes the same live instance again, a successor registration replaces the old one, and the identity of the old registration cannot act on the successor. A withdrawn registration leaves an identity record so that the same withdrawal can be recognized. A registration is a record the host owns. It is not the agent runtime itself and it grants no authority to advance an execution.

- **形态**：对象
- **出处**：缺产品原文。[Agent 产品页](../../product/agent-progression/design.md#使用场景)（rev 22）只写用户不需要按实例的生灭重建协作，没有一节定义登记。本条含义来自已接受系统页 [Agent runtime 实例、执行与执行挂接](../../../../docs/architecture/runtime/agent-runtime.md#实例执行与执行挂接)（保持空闲和注册）与用户决定（2026-10-17 Agent 扩展继承与边界对齐：agent runtime 保持登记），这两处都不是本词表的合法出处。身份与状态只由已接受的 Agent 契约的[对象模型](../../../../packages/agent/SPEC.md#领域边界)给出。出处缺口由产品负责人闭合：在 Agent 产品页写出登记，或裁定登记不是产品概念
- **别混 ①**：**不是 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime)**——runtime 是推进执行的协程，登记是宿主对它的发布记录。runtime 失联后重新启动的进程是新实例，不继承原登记
- **别混 ②**：**不是[运行时 context 注册](scope-and-resolution.md#ul-runtime-context-registration--运行时-context-注册--runtime-context-registration)**——那一条是会话纳入一块 context 来源的声明，与 agent runtime 的发布无关
- **注意**：登记缺席不证明工作结束。执行的存续与恢复依据在执行记录里，不在登记里，见 [Agent 契约的创建、登记与复用](../../../../packages/agent/SPEC.md#受理恢复与接管)

### UL-agent-step · agent 的一步 · Agent Step

> **中**：[Agent Loop](#ul-agent-loop--agent-loop--agent-loop) 转一圈：
> **看到处境 → 决定做什么 → 做 → 看到结果**。
> 一次[运行](#ul-run--运行--run)由一步接一步构成；**一步之内至多一次[模型调用](execution-and-outcome.md#ul-model-call--一次模型调用--model-call)，
> 以及由它带出来的若干次[工具执行](execution-and-outcome.md#ul-tool-execution--工具执行--tool-execution)**。
>
> **EN**: One turn of the agent loop — see the situation, decide what to do, do it,
> see the result. A run is made of one step after another; within a single step
> there is **at most one model call**, plus whatever tool executions it calls for.

- **形态**：过程
- **出处**：[PF-012 §4 agent 的一步](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#agent-的一步) · [§5.4](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#54-一步的骨架)（rev 25）
- **别混**：**不是一次[模型调用](execution-and-outcome.md#ul-model-call--一次模型调用--model-call)**——
  模型调用是它**里面**的一段，两者差着一层
- **注意**：它是 [PF-011 那棵树上的一层](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-011-off-nominal-handling/design.md#53-层的顺序不是排出来的是推出来的)，
  父节点是[运行](#ul-run--运行--run)

### UL-message-admission · 消息准入 · Message Admission

> **中**：**外部输入、模型完整回复和工具结果成为消息之前，Agent 按来源校验并决定接纳或拒收的规则。**
> 它按来源区分这三种内容：同样被拒收，三种来源的后果各不相同，后果见[产品页 模型回复与工具结果](../../product/agent-progression/design.md#模型回复与工具结果)。
> **它是 Agent 自己的规则，不是拓展位置，也不经过拓展件。**
>
> **EN**: **The rule by which the agent, per source, validates and then accepts or rejects an external input, a complete model reply or a tool result before it becomes a message.** It tells the three sources apart: a rejection has a different consequence for each source, and the product page section on model replies and tool results states those consequences. **It is the agent's own rule, not an extension position, and it does not pass through extensions.**

- **形态**：规则
- **出处**：[产品页 模型回复与工具结果](../../product/agent-progression/design.md#模型回复与工具结果)（rev 22）；用户决定，2026-10-17 Agent 扩展继承与边界对齐
- **别混 ①**：**不是[放行判断](interaction-and-dispatch.md#ul-admission-decision--放行判断--admission-decision)**——放行判断管一个动作能不能发起，站在执行动作之前；消息准入管一条内容能不能成为消息
- **别混 ②**：**不是[拓展位置](#ul-loop-extension-point--loop-拓展点--loop-extension-point)上的否决**——产品暂不在消息成立前后另设拓展位置，准入不依附任何位置
- **注意 ①**：产品页也称「消息入口」，指同一件事
- **注意 ②**：**被拒收的模型回复不是一次模型调用失败**——原调用照常收场，不交给重试挂件。连续拒收没有次数上限，原「连续否决上限」已弃用，见[该词条](execution-and-outcome.md#ul-consecutive-veto-limit--连续否决上限--consecutive-veto-limit)
- **注意 ③**：**人发的媒体在上传完成之后、接纳之前已经转换**，工具产出的媒体只在需要时由采用结果的一方转换；[转换件](capabilities-and-composition.md#ul-modality-converter--模态转换件--modality-converter)归媒体，不站在任何拓展位置上。Agent 只看到已经带着[表示快照](record-and-context.md#ul-representation-snapshot--表示快照--representation-snapshot)的消息，见 [C-93](../conflicts.md#c-93转换件站不站在扩展位置上)

### UL-side-question · 旁路提问 · Side Question

> **中**：**用户趁 agent 干活时顺口问的一句，由一次不属于任何[运行](#ul-run--运行--run)的[模型调用](execution-and-outcome.md#ul-model-call--一次模型调用--model-call)来答。**
> 它读得到[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)，**但问与答都不进日志，也不改变下一步**。
> 它花钱、会失败，却不属于任何一次尝试、任何一个 Run；**花的钱归会话那一级**。
>
> **EN**: **A question the user asks aside while the agent is working, answered by a model call that
> belongs to no run.** It can read the session log, **but neither question nor answer enters the log, and it
> does not change the next step**. It costs money and can fail, yet belongs to no attempt and no run; **its
> cost is attributed at the session level**.

- **形态**：过程
- **出处**：[PF-012 §4 Run 是三样东西的归属单位](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#run-是三样东西的归属单位)（rev 25） ·
  [PF-013 §5.13 它只有一个宿主](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#它只有一个宿主所以只有一种结局)（rev 17）
- **别混**：**不是[插队](interaction-and-dispatch.md#ul-queue-jump--插队--queue-jump)**——插队的那句话要进队列、被这次运行看到；旁路提问碰不到运行
- **注意**：**模型调用的全套规则对它照样成立**——生命周期归会话，不受无关 Run 取消影响；同样按档案与有效模型出门、看首 token、由重试挂件决定试不试；
  归属规则本身归 [PF-015](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/README.md)

### UL-current-conditions · 当下条件 · Current Conditions

> **中**：算下一步时，**[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)之外**
> 还要看的那些**此刻才成立**的事实——[当下可用性](reach-and-availability.md#ul-current-availability--当下可用性--current-availability)、
> 这一次用哪个模型、以及[注入](#ul-runtime-injection--运行时注入--runtime-injection)进来的那些。
> **它每次从当前来源求值；历史采用依据可留存，但不替代下一次的当前条件。**
>
> **EN**: The facts that hold **only at this moment** and must be consulted, besides
> the session log, to compute the next step — current availability, which model this
> request uses, and whatever has been injected. **It is evaluated from current sources each time; recorded inputs from a past evaluation do not replace current conditions.**

- **形态**：视图
- **出处**：[PF-012 §4 当下条件](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#当下条件)（rev 25）
- **别混**：**不是[记录条目](record-and-context.md#ul-record-entry--记录条目--record-entry)**——
  条目是发生过的事，写下就不再改变；当下条件是此刻算出来的，历史留存不使它继续有效
- **注意**：**它变了，同一份日志会算出不同的下一步**——这不动摇
  [Agent Loop](#ul-agent-loop--agent-loop--agent-loop) 的纯函数性质

### UL-loop-extension-point · Loop 拓展点 · Loop Extension Point

> **中**：[Agent Loop](#ul-agent-loop--agent-loop--agent-loop) 上一个开放的位置，
> **挂在某个[状态点](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#53-改日志的动作与纯派生的动作)的紧前或紧后**。
> **它按自己相对哪个状态点命名，不按挂在那儿的功能命名**——
> **同一个位置可以挂多个[拓展件](capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension)，各干各的。**
>
> **EN**: An open position on the agent loop, sitting **immediately before or
> immediately after one state point**. **It is named by which state point it sits
> against, never by what is attached there** — **several extensions may occupy the
> same position, each doing its own thing.**

- **形态**：位置
- **出处**：[PF-012 §4 Loop 拓展点](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#loop-拓展点) · [§5.8](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#58-loop-拓展点)（rev 25）；
  位置的个数与各位置的限制见[产品页 扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限)（rev 22）；用户决定，2026-10-17 Agent 扩展继承与边界对齐
- **⚠️ 别混**：**它不是[拓展件](capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension)**——
  **拓展点是位置，拓展件是挂上去的东西**（第八类资产）
- **注意 ①**：**位置由状态点推出，因此一个环上的位置数目有限且可穷举**——
  **官方的环有九个，其中七个每一种环都有**；别的环在[环定义](capabilities-and-composition.md#ul-loop-definition--环定义--loop-definition)里声明自己的，随版本固定；位置集合与各位置的触发边界归[系统页 Loop extensions](../../../../docs/architecture/runtime/loop-extensions.md#扩展位置与干预力)，本词条不重述；**挂什么没有上限**
- **注意 ②**：**纯派生的动作不是状态点，所以它前后没有位置**——
  [组装](record-and-context.md#ul-context-assembly--上下文组装--context-assembly)与「量一量」都不构成挂点
- **注意 ③**：挂在这里的东西**只能靠改[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)起作用**，
  **不改方程本身**
- **注意 ④**：**「拓展」与「扩展」是同一个词的两种写法，不是两个概念**——
  本卷与词表写「拓展点」「拓展件」，系统页与成员正文写「扩展位置」「扩展」，所指相同；见 [C-62](../conflicts.md#c-62拓展与扩展)
- **注意 ⑤**：**官方的环的位置只有这九个，没有「消息落盘之前」「消息落盘之后」**——消息持久化归会话，不归 Agent，消息持久化前后的处理挂在会话的[业务流程拓展点](interaction-and-dispatch.md#ul-business-flow-extension-point--业务流程拓展点--business-flow-extension-point)上，见 [C-61](../conflicts.md#c-61斜杠命令受理依赖已移除的位置)；
  消息准入仍然存在，见[消息准入](#ul-message-admission--消息准入--message-admission)
- **注意 ⑥**：它是[拓展点](architecture-core-and-extension.md#ul-extension-point--拓展点--extension-point)的一种，宿主是 Agent。
  裸写「拓展点」指那个统称；指这一种时写「Loop 拓展点」

### UL-execution-started-position · 执行开始之后 · Execution-Started Position

> **中**：**[Loop 拓展点](#ul-loop-extension-point--loop-拓展点--loop-extension-point)之一，每个新的 [Agent 执行](#ul-agent-execution--agent-执行--agent-execution)开始后经过一次。**
> 重挂接、实例换代或接续原执行时，不再经过这个位置。
> 扩展不能借它给已失效的[执行挂接](#ul-execution-attachment--执行挂接--execution-attachment)重新授予推进资格。
>
> **EN**: **One of the loop extension points, passed once after each new agent execution starts.** Re-attachment, instance replacement and continuing an existing execution do not pass it again. An extension cannot use it to grant advancement qualification again to an execution attachment that is no longer valid.

- **形态**：位置
- **出处**：[产品页 扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限)（rev 22）；用户决定，2026-10-17 Agent 扩展继承与边界对齐
- **别混**：**不是以执行尝试开始为触发点的位置**——尝试是会话一侧拥有的关联；换一次执行挂接或换一副 agent runtime 接续，并不新开 Agent 执行，因此不经过这个位置
- **弃用**：~~「尝试开始之后」~~（~~attempt_started~~）
- **注意**：官方的环的九个位置里只有它单独立条：它的触发边界是新的 Agent 执行，不是执行尝试，读错就会与会话一侧的尝试混淆；它也承接弃用说法的登记。其余八个位置的名称已说明所在状态点，集合与触发边界归[系统页](../../../../docs/architecture/runtime/loop-extensions.md#扩展位置与干预力)

### UL-intervention-power · 干预力 · Intervention Power

> **中**：**收到一条瞬态条目的那一方——在 loop 里就是一件[拓展件](capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension)——能对正在发生的事做到什么。**恰三档：
> **只观察**（看，不改）· **可改写**（追加一条，或决定下一条还没落盘的东西长什么样）·
> **可否决**（拦住它站的那个状态点，不让它发生；也能落一张卡片，让运行停下来等人）。**没有「放宽」这一档。**
> 只有「成为条目之前」那一刻才谈得上干预——已经写下的条目不干预任何事。
>
> **EN**: **What the receiver of a transient entry — in the loop, an extension — can do to what is
> happening.** Exactly three grades: **observe only** (look, change nothing); **may rewrite** (append an
> entry, or decide the shape of the next one not yet written); **may veto** (stop the state point it stands
> at from happening, including by posting a card and making the run wait for a person). **There is no
> "loosen" grade.** Intervention exists only at the moment before something becomes an entry — an entry
> already written intervenes in nothing.

- **形态**：属性
- **出处**：[PF-000 §4 干预力](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-000-occurrences-and-record-entries/design.md#干预力--intervention-power) ·
  [§5.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-000-occurrences-and-record-entries/design.md#53-干预力只长在瞬态这一半上)（rev 1） ·
  [PF-012 §5.8 干预力三档](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#干预力三档直接用-pf-000-的) ·
  [没有「放宽」这一档](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#没有放宽这一档)（rev 25） ·
  [PF-002 §4 Loop Extension](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#loop-extension)（rev 32）
- **注意 ①**：**在拓展件上它是一项[权限](capabilities-and-composition.md#ul-permission--权限--permission)，不是设置**——各层按收窄合成，组织锁在「只观察」，租户就放不宽
- **注意 ②**：**三档挂了的后果相反**——只观察那一档不影响正在发生的事；可改写那一档不影响，但留一笔「它没跑成」；可否决那一档报错默认当作否决。**「不可用」不是报错**，另有定法
- **注意 ③**：**否决只在「之前」的位置上有意义**；后置位置不提供否决；停止和请求人处理（等人）在后置位置只影响后续推进，不撤销已发生的动作。哪些后置位置接受停止与请求人处理，由位置输出表逐位置定
- **注意 ④**：**位置还会再收窄档位**——压缩之前不允许改写；执行动作之后的整批范围不允许改写（[产品页 扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限)，rev 2）；用户决定，2026-10-17 Agent 扩展继承与边界对齐。拓展件声明的档位只是上限

### UL-extension-unavailability-policy · 拓展件不可用处置 · Extension Unavailability Policy

> **中**：**一件[拓展件](capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension)此刻不在（依赖的服务用不了、它自己起不来）时，它站的那个位置这一次怎么办。**
> 恰三种：**跳过**（视作已卸载，瀑布里没有它）· **否决**（拦住它站的那个状态点）· **替换为指定挂件**（另一件预先声明的拓展件顶上；正文叫「指定挂件」，不与 UL-stand-in 的「替换件」混用）。
> **租户挂上的拓展件默认跳过，注册时可以从前两种里声明一种；替换为指定挂件只有系统自带的拓展件能用**，
> 且指定挂件在系统层面预先声明。**它不是[报错时的处置](#ul-intervention-power--干预力--intervention-power)**：不可用是「没跑」，报错是「跑了出错」。
>
> **EN**: **What happens, this one time, at the position an extension occupies when that extension is
> absent** — its dependencies are down or it failed to start. Exactly three: **skip** (treated as unloaded,
> the waterfall runs without it), **veto** (block the state point it stands at), or **replace with a
> declared fallback extension** (another extension, declared in advance, takes its place). **Tenant-installed
> extensions default to skip and may declare either of the first two at registration; the fallback form is
> reserved for system-provided extensions**, whose fallback is declared at the system level. **It is not the
> error policy**: unavailable means it never ran; an error means it ran and failed.

- **形态**：属性（一件拓展件登记上的一项；系统自带的那几件由系统预先给定）
- **出处**：[PF-012 §5.8 拓展件是可插拔的服务](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#拓展件是可插拔的服务不可用即卸载报错按策略) · [系统自带的几件](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#系统自带的几件不可用时各有定法)（rev 25） · [PF-002 §4 不可用处置是这一件自己的声明](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#不可用处置是这一件自己的声明)（rev 32）
- **⚠️ 别混**：与[干预力](#ul-intervention-power--干预力--intervention-power)里「报错默认当作否决」那条是两回事——那条管跑了出错，这条管根本没跑
- **注意 ①**：**「此刻不在」无论按哪种处置，都必须看得见**——日志里有一笔「这一件此刻不在、按 X 处置」
- **注意 ②**：系统自带的放行判断不照这几种处置：它的依据一时读不到时，这一步停在那里等；给不出结论时整批拒绝；都不放行、也不出卡问人（[官方工具：动作放行与环境准入](../../product/official-tools/design.md#动作放行与环境准入)（rev 39））
- **注意 ③**：**它是拓展件自己的一项声明，不是设置，也不是权限**——持有它的各层不给它配值、也收窄不了它（PF-002 D-5 已裁）；本条只定取值与谁能用哪一种。声明了否决，也要干预力求出来是可否决才算数——被收窄到另两档的，不在时照跳过办

### UL-extension-point-pass · 一次经过 · Extension-Point Pass

> **中**：**loop 走到某个 [Loop 拓展点](#ul-loop-extension-point--loop-拓展点--loop-extension-point)的一次**——从到了那个状态点，到越过它。
> 这一次里，挂在那里的各件按顺序各跑一轮。**同一个位置，同一次经过只跑一轮**：
> 「调模型之前」有挂件改了日志，就重新组装一次，**但不再回到这个位置**。
>
> **EN**: **One arrival of the loop at a given loop extension point** — from reaching that state point to
> moving past it. Within one pass the extensions hung there each run once, in order. **A position runs only
> one round per pass**: if an extension at "before model call" changes the log, the request is assembled
> again, **but that position is not visited again**.

- **形态**：过程
- **出处**：[PF-012 §5.8 改了日志就重新组装，同一位置同一次经过只跑一轮](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#改了日志就重新组装同一位置同一次经过只跑一轮)（rev 25）
- **注意 ①**：**与压缩那一圈同构**——压完再量一次，还超就上交，不再压一轮；不定这条，一个爱改日志的挂件就能把自己无限触发下去
- **注意 ②**：**这次经过运行哪些件、各是哪一版、什么顺序，在经过开始时确定并记录，经过当中不变**——Agent 定义组合的按声明顺序在前，租户启用的按能力名升序居中，系统自带的在后；后一件看得到前一件的结论。经过开始之后才被停用或移除的成员，轮到它时按不可用处理，见[产品页 扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限)（rev 6）
- **注意 ③**：**查不到租户当前启用了哪些拓展件，不等于这次经过没有拓展件**——除落终态之后外，工作在该位置等待；出处同上

### UL-extension-invocation · 拓展件调用 · Extension Invocation

> **中**：**Agent 在一次[经过](#ul-extension-point-pass--一次经过--extension-point-pass)里对一件[拓展件](capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension)发起的一次调用，目的是取得它的[结论](#ul-extension-conclusion--拓展结论--extension-conclusion)。**
> 调用可能花钱，也可能出卡，所以接续时不能当作纯函数重跑：
> 已有最终结论的调用不再调用，没有最终结论的按原身份接续，已取得的判断、效果和答复复用。
>
> **EN**: **One call the agent makes to one extension within a pass, in order to obtain its conclusion.** A call can spend money or raise a card, so on continuation it cannot be re-run like a pure function: a call that already has a final conclusion is not called again, a call without one resumes under its original identity, and judgements, effects and answers already obtained are reused.

- **形态**：过程
- **出处**：[产品页 扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限) · [人的决定与等待](../../product/agent-progression/design.md#人的决定与等待)（rev 22）
- **别混 ①**：**不是[一次经过](#ul-extension-point-pass--一次经过--extension-point-pass)**——一次经过是 loop 走到一个位置的那一次，挂在该位置的各件在其中各被调用一次
- **别混 ②**：**不是[回放](#ul-replay--回放--replay)**——回放是接续时把挂起中的拓展件重新跑到停处的方式，调用是普通的一次
- **注意 ①**：词表写「拓展」，系统页与成员正文写「扩展调用」，所指相同；见 [C-62](../conflicts.md#c-62拓展与扩展)
- **注意 ②**：Agent 契约用 `Passage` 与 `PassageId` 记录并标识一次拓展件调用。`Passage` 指调用的记录，**不是[一次经过](#ul-extension-point-pass--一次经过--extension-point-pass)**：一次经过里，挂在该位置的每件拓展件各有一次调用，各有自己的 `PassageId`。一次调用可以包含多次对作者的 `invoke`，结果未知之后的回放与答复到达之后的回放都属于原调用，见[扩展作者协议](../../../../packages/agent/SPEC.md#扩展与卡片)

### UL-extension-conclusion · 拓展结论 · Extension Conclusion

> **中**：**一次[拓展件调用](#ul-extension-invocation--拓展件调用--extension-invocation)得到并被 Agent 采用后留下的判断结果，由 Agent 保存在自己的执行记录里。**
> 请求人处理（代码里是 `ask`）得到的是非最终结论：它不结束这次调用，答复齐备后原拓展件再取得下一个结论。
> 其余结论都是最终结论。已有最终结论的那次调用，接续时读取结论，不再调用。
> 代码与规格里可以简称 Conclusion。
>
> **EN**: **The judgement result an extension invocation leaves once the agent has obtained and adopted it. The agent keeps it in its own execution record.** A result that asks a person to decide (`ask` in code) is a non-final conclusion: it does not end the invocation, and once the answers are complete the same extension obtains the next conclusion. Every other conclusion is final. An invocation that already has a final conclusion is read, not called again, on continuation. Code and specifications may shorten it to *Conclusion*.

- **形态**：属性
- **出处**：[产品页 人的决定与等待](../../product/agent-progression/design.md#人的决定与等待)（rev 22）；封存来源 [PF-012 §6.10 能干预的拓展件必须留下结论](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#610-能干预的拓展件必须留下结论)（rev 25）；形态由 Agent 契约的[扩展作者协议](../../../../packages/agent/SPEC.md#扩展与卡片)裁定，该契约已由[技术接受](https://github.com/nemori-ai/omne-harness-lite/issues/384#issuecomment-6258475204)采用，见 [C-60](../conflicts.md#c-60拓展结论的形态)
- **别混 ①**：**不是[干预力](#ul-intervention-power--干预力--intervention-power)**——干预力是拓展件能做到什么的上限，结论是一次调用实际得出的结果
- **别混 ②**：**不是[运行终态](#ul-run-terminal-state--运行终态--run-terminal-state)**——结论只说一次调用的判断，不结束任何运行或执行
- **注意**：它是挂在 [Agent 执行](#ul-agent-execution--agent-执行--agent-execution)记录上的一项值，不是会话日志里的条目，也没有独立于所属调用的身份。作者不返回结论，由 Agent 把校验通过的输出包装并保存

### UL-batch-judgment-barrier · 整批判断屏障 · Batch Judgment Barrier

> **中**：**同一批动作的判断必须全部齐备，其中需要人决定的卡片也都处理完，才发起这一批里获准的任何动作。**
> 某个动作已经通过，不能越过其他动作尚未完成的判断。
> 后继拓展件仍可再出卡，那些卡片仍属原批。整批动作全被拒绝时，没有工具执行可等，沿已有事实重新判断。
>
> **EN**: **The judgements for one batch of actions must all be complete, and any cards needing a person must all be handled, before any approved action in that batch is started.** An action that has already passed cannot overtake judgements still open for other actions. Later extensions may raise further cards, and those stay in the same batch. When every action in the batch is rejected there is no tool execution to wait for, and the agent evaluates again from the facts it already has.

- **形态**：规则
- **出处**：[产品页 一次工作怎样推进](../../product/agent-progression/design.md#一次工作怎样推进) · [扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限)（rev 22）
- **别混 ①**：**不是执行动作之后的整批范围**——后者是执行动作之后那个位置按「整批齐备」这一维选择拓展件，发生在动作已执行之后；屏障发生在执行之前
- **别混 ②**：**不是[等待原语](#ul-wait-primitive--等待原语--wait-primitive)**——等待原语是协程停下来等外面应答的办法，屏障规定的是什么时候才可以发起动作

### UL-wait-primitive · 等待原语 · Wait Primitive

> **中**：**[agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime) 这副协程「停下来，等外面给个应答」的那一种办法**——
> 主流程等模型、等工具、等人用的都是它，[拓展件](capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension)要问人用的也是它，**不是另一套机制**。
> **等工具是协程阻塞在一次有自己独立 runtime 的[工具执行](execution-and-outcome.md#ul-tool-execution--工具执行--tool-execution)上**——那次执行的等待态是它自己的，[Run](#ul-run--运行--run) 记着协程在等哪一次。
> 协程在时它挂起、不轮询不占资源；协程不在了，**等待靠日志里的东西活着**：悬着的那张[决策卡片](interaction-and-dispatch.md#ul-decision-card--决策卡片--decision-card)（期望）与人的答复，或模型／工具执行的调用身份、原消费位置与结果关联。
> **差一点就是它、但不是它**：[工具等待态](execution-and-outcome.md#ul-tool-wait-state--工具等待态--tool-wait-state)——那是一次工具执行自己的等，挂在执行上；这一个挂在 Run 上，两条不合并。
>
> **EN**: **The one way the agent-runtime coroutine "stops and waits for a reply from
> outside"** — the main flow uses it to wait for the model, for a tool and for a person, and a
> loop extension that needs to ask a person uses the same one, **not a separate mechanism**.
> While the coroutine lives it suspends, polling nothing and holding nothing; once the
> coroutine is gone, **the wait survives in durable facts**: a pending decision
> card and reply, or the model/tool call identity, original consumer and result association. **Close but not it**: the tool wait state,
> which is one tool execution's own wait, hanging on the execution; this one hangs on the Run,
> and the two are never merged.

- **形态**：规则
- **出处**：[PF-012 §5.8 等人是 loop 的原语](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#等人是-loop-的原语)（rev 25） · [PF-008 §4 等待态的两个维度](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-008-human-in-the-loop/design.md#等待态的两个维度)（rev 7）
- **注意 ①**：**落终态之后等不了**（Run 已收束）；可否决不表示所有位置都允许等待，各位置的限制归[系统页](../../../../docs/architecture/runtime/loop-extensions.md#扩展位置与干预力)
- **注意 ②**：**一批动作先全部判完再执行**（见[整批判断屏障](#ul-batch-judgment-barrier--整批判断屏障--batch-judgment-barrier)）——各动作并行过执行动作之前那一串拓展件，都到了结论或等人，Run 才进等人，卡片成批落
- **注意 ③**：**agent runtime 被回收，Run 还在等、卡片还在、工具执行照跑**；Run 被取消，悬着的卡片才作废

### UL-replay · 回放 · Replay

> **中**：**以新的[执行挂接](#ul-execution-attachment--执行挂接--execution-attachment)接续原执行的那副 agent runtime（会话路径中对应新的一次[执行尝试](#ul-run-attempt--执行尝试--run-attempt)）把一件挂起中的[拓展件](capabilities-and-composition.md#ul-loop-extension--拓展件--loop-extension)重跑到它停下的那一处的方式**：
> 途中它的每一次等都**按日志交回**，走到出卡那一处拿到的是记下的答复、不再出卡，然后接着往下判。
> **回放不花第二遍钱、不出第二张卡、不再问第二遍模型**。已有最终[结论](#ul-extension-conclusion--拓展结论--extension-conclusion)的件**不回放、读结论**；请求人处理得到的非最终结论，在答复齐备后回放。
> 写拓展件的人由此只多守一条：**等之前记在自己内存里的东西，等回来就没了**。
>
> **EN**: **How the agent runtime that continues an existing execution through a new execution attachment (on the session path, a new run attempt) re-runs a suspended loop extension up to the point where it
> stopped**: every wait it meets on the way is **answered from the log**, at the card-raising
> point it receives the recorded reply instead of raising a card, and then it carries on.
> **Replay spends no second money, raises no second card and asks the model no second time.**
> An extension that already has a final conclusion is **not replayed; its conclusion is read**. A non-final conclusion that asks a person to decide is replayed once the answers are complete. The
> one extra rule for extension authors follows: **whatever was kept in memory before a wait is
> gone after it.**

- **形态**：过程
- **出处**：[PF-012 §5.8 等人是 loop 的原语](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#等人是-loop-的原语)（rev 25）
- **别混**：**不是「重跑挂件」**——「新尝试里不重跑挂件」精确地说是：有最终结论的不重跑，挂起中的回放到挂起点
- **别混 ②**：**不是[推理回放](record-and-context.md#ul-reasoning-replay--推理回放--reasoning-replay)**——那是每次发出时决定带上哪些推理续接状态；两者都可能简称「回放」，跨 topic 时写全名
- **注意 ①**：回放时走到的地方与上次不同，**停住并可见**——那说明拓展件没守住上面那一条
- **注意 ②**：**回放只针对挂起中的拓展件，不涉及工具执行**——工具执行不因回收而停，接着等就是

## 算出一份构成

> **三个时刻**：**装配时**定构成，**注入变化时**定处境，**请求时**定这一次。
> 见 [PF-004 §5.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#53-三个时刻)。
> **中间那一列是这套模型的关键**——没有它，任何环境或权限的变化都只能靠重建来生效，
> 而重建会打断正在进行的工作。
>
> **这一节里没有活物。**装配是动作，清单是数据；
> 拿清单起协程是[另一件事](#ul-agent-runtime--agent-runtime--agent-runtime)。

### UL-agent-assembly · Agent 装配 · Agent Assembly

> **中**：**按会话类型的能力要求、Agent Definition 与作用域输入，求值出一份[装配清单](#ul-assembly-manifest--装配清单--assembly-manifest)的动作。**
> 它回答这一次选入哪些工具、技能和 MCP，需要哪几类执行环境、系统提示词由哪些成分构成。
> **有确定的发生时刻，不是持续过程**；输入包括会话类型要求、依据的定义版本及能力声明、当时该作用域的资产与配值求值输入。定义是输入之一。
>
> **EN**: **The act of evaluating session-type capability requirements, an Agent Definition, and scope inputs into an assembly manifest.**
> It determines the tools, skills, and MCP access points selected, the required classes of execution environment, and the ingredients of the system prompt.
> **It happens at a definite moment, rather than continuously.** Inputs include session-type requirements, the definition version and its capability declarations, and the scope's asset and attribute-evaluation inputs at that time. The definition is one input among these.

- **形态**：过程
- **出处**：[PF-004 §4 装配](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#装配)（rev 20） ·
  [PF-002 §5.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#56-四步资产求值--组装--投影--层级计算)（rev 32）
- **别混 ①**：**裸写「装配 / assembly」在跨领域的文字里不作数**——它专指把 agent 定义求值成清单的这个动作
- **别混 ②**：**它的产物不是一个活物**——
  **2026-09-20 之前本条写的是「变成一个运行实例」，那个说法已退役**，见 [现行词义](../index.md)
- **注意**：**求值必须在装配之前**——只能纳入有资格且已有合法定义的能力；执行实现不可用不等于不得保留替换件

### UL-assembly-manifest · 装配清单 · Assembly Manifest

> **中**：**一次[装配](#ul-agent-assembly--agent-装配--agent-assembly)求值出来的那份构成**，
> 是一个**对象**，不是过程的副产品。它是**数据**：不占用计算资源，不会「停下来」，
> **可以跨多次[执行尝试](#ul-run-attempt--执行尝试--run-attempt)复用**，不必每次重新求值。
> 理由只有一条：**「当时那个 agent 是什么样」，答案只能在这里。**
> **只可追加，不可改写**——运行中装上新东西是**加一条**，不是改既有条目。
>
> **EN**: **The constitution evaluated out by one assembly** — an object in its own
> right, not a by-product of the process. It is **data**: it consumes no compute, it
> never "stops", and it **can be reused across attempts** rather than re-evaluated
> each time. There is exactly one reason for it: **"what that agent was at the time"
> can be answered nowhere else.** It is **append-only**: loading something new
> mid-run **adds** an entry, it never edits one.

- **形态**：对象
- **出处**：[PF-004 §4 装配清单](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#装配清单)（rev 20）
- **别混**：**不是 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime)**——
  **清单是照着起协程的那份图纸，协程是照它起来的那个东西**。
  复用清单**不等于**复用协程：清单是数据，协程是活的、会没；协程在执行结束后回空闲、可承接下一次执行，见 [agent runtime](#ul-agent-runtime--agent-runtime--agent-runtime)
- **注意**：清单只记采用历史；会话已知身份单调保留，当前数据／实现与可用性另由会话记录和求值

### UL-adoption-point · 采用点 · Adoption Point

> **中**：会话可以改变常驻工具采用结果的三个时点：会话初始化、新 Run 开始、显式 reload。
> 会话初始化确定[常驻工具集合](reach-and-availability.md#ul-resident-tool-set--常驻工具集合--resident-tool-set)。新 Run 开始与显式 reload 时，会话可以加入新的常驻工具，可以让常驻工具前进到[同形](reach-and-availability.md#ul-same-shape--同形--same-shape)的新版本，也可以判定[会话冻结](#ul-session-freeze--会话冻结--session-freeze)。
> 在采用点之外，Run 中途的提供者变化只改变[当下可用性](reach-and-availability.md#ul-current-availability--当下可用性--current-availability)。
>
> **EN**: The three moments at which a session may change what it adopts for its resident
> tools: session initialization, the start of a new Run, and an explicit reload. Session
> initialization fixes the resident tool set. At the start of a new Run and at an explicit
> reload, the session may add new resident tools, may advance a resident tool to a new version
> of the same shape, and may decide to freeze. Outside adoption points, a provider change in
> the middle of a Run changes only current availability.

- **形态**：位置
- **出处**：[工具执行产品页 定义、已知能力与一次执行](../../product/tool-execution/design.md#resident-tools)（rev 20）；已采用的 [RFC-0012 会话常驻集合的规则](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#会话常驻集合的规则r1r5)（采用点判定表与刷新点表）；新 Run 开始与显式 reload 两个入口见 [项目要求 SYS-COMPOSITION](../../../../docs/requirements.md#定义装配与活体sys-composition)
- **别混**：不是当下可用性的核对时点。可用性每次尝试开始时核对，Run 中途也可以变
- **注意**：会话初始化不判冻结，也不谈前进；它只确定集合与每一项的首次定义

### UL-adoption-basis · 采用依据 · Adoption Basis

> **中**：一次执行在采用时实际取用了什么的记录：采用了哪份定义的哪个版本，绑定了哪个实现与来源。
> 它从被采用起生效，到下一次成功采用为止。同一次执行不改写已经记入它的内容，也不改写已经发出的调用。
> 之后它作为历史保留，供恢复与解释使用。
>
> **EN**: The record of what one execution actually took when it adopted: which version of
> which definition, and which implementation and source it bound. It takes effect when adopted
> and holds until the next successful adoption. The same execution does not rewrite what has
> been recorded in it, nor a call that has already been sent. Afterwards it is kept as history
> for recovery and explanation.

- **形态**：属性
- **出处**：[项目要求 SYS-COMPOSITION](../../../../docs/requirements.md#定义装配与活体sys-composition)；[C-44](../conflicts.md#c-44持久化投影与完整恢复输入) 的处置区分了历史采用依据与当前来源；常驻工具的固定版本由它算出，见已采用的 [RFC-0012 会话常驻集合的规则](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#会话常驻集合的规则r1r5)（R4）
- **别混 ①**：不是保存下来的选择。新选择保存了，但还没走到采用点时，它不是采用依据
- **别混 ②**：不是[当下条件](#ul-current-conditions--当下条件--current-conditions)。历史采用依据可以留存，但不替代下一次求值时的当下条件
- **别混 ③**：不是常驻工具的首次定义。首次定义是会话事实，只记一次；采用依据每次采用都有一份

## 外面递进来的

- **注意**：同一 Run 可经显式 reload 的安全交接采用新清单并开启新尝试；旧清单及旧执行的采用依据保留。恢复使用当前实际生效的清单，不静默刷新来源。

### UL-runtime-injection · 运行时注入 · Runtime Injection

> **中**：**一样东西不是[装配清单](#ul-assembly-manifest--装配清单--assembly-manifest)里定死的，
> 而是外面递给正在跑的那个协程的；递进来的内容变了，
> 清单不用重新求值，[协程](#ul-agent-runtime--agent-runtime--agent-runtime)也不用重起。**
> **上下文、权限及会话能力的当前采用数据是这样进来的。**
>
> **EN**: **Something not fixed in the assembly manifest but handed in from outside to
> the running coroutine; when what is handed in changes, the manifest need not be
> re-evaluated and the coroutine need not be restarted.** **Context, permissions and current session capability data arrive this way.**

- **形态**：过程
- **出处**：[PF-004 §4 注入](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#注入)（rev 20）
- **别混 ①**：**不是依赖注入**（DI）。那是技术设计里的容器机制；**裸写「注入」不作数**
- **⚠️ 别混 ②**：**[执行环境](grounding-and-isolation.md#ul-execution-environment--执行环境--execution-environment)不是注入进来的**——
  它**每扇门每次执行现算**。两者共享同一条性质（变了不必重新装配、协程不必重起），**来路不同**
- **注意**：与[agent 构成](capabilities-and-composition.md#ul-agent-constitution--agent-构成--agent-constitution)的分界是一句话：
  **这个变化改变的是「它是什么」，还是「它处在什么情况下」？**

### UL-incremental-loading · 增量装载 · Incremental Loading

> **中**：运行中将一个当前规则允许的新能力纳入会话；包括 agent 创建的能力。追加采用记录与会话已知身份，通过现有能力访问入口供运行中的 agent 使用，不因此重建 Agent runtime。
>
> **EN**: Admitting a new capability permitted by current rules into a running session, including one created by the agent. Adoption records and the known session identities grow, and the running agent accesses it through existing capability entry points without an Agent runtime rebuild.

- **形态**：过程
- **出处**：[PF-004 §6.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#63-三类变化三种传播) · [§5.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#53-三个时刻)（rev 20）
- **别混**：能力身份新增与 runtime 自身捕获的 Loop、extension 或直接服务依赖替换不同；必需能力声明本身不等于 Cordis inject 边。
- **注意**：现行产品里没有这一步。新的不常驻能力发布后，已有会话的下一次发现就能看到，不需要装载动作；常驻的在采用点加入。依据是 [Skill 产品 J-SK07](../../product/skills/design.md#j-sk07-合法新增或更新方法而不改写原工作)（rev 3）与[工具执行产品页 定义、已知能力与一次执行](../../product/tool-execution/design.md#定义已知能力与一次执行)（rev 9），见 [C-79](../conflicts.md#c-79能发现的范围与会话已知能力)。本条只在读封存的 PF 时用，新正文不再用这个词。

## 怎么没

> **停止有两级，代价不同；而「谁跟着谁停」只有一条规则。**

### UL-cancellation-follows-host · 取消跟着宿主走 · Cancellation Follows Host

> **中**：三类 runtime 的生命周期归属均为会话，Run 对关联工作实行逻辑治理。取消按明确的会话、Run 或调用目标传播；Agent runtime 持有的模型／工具运行时句柄不构成生命周期宿主，释放或销毁 Agent runtime 不取消这些执行。会话归档取消其名下执行；取消 Run 取消其模型调用和前台工具，已转后台工具沿既有规则继续，Run 外调用不受影响。
>
> **EN**: All three runtime types belong to the session for lifetime governance; a run governs its associated work. Cancellation propagates by an explicit session, run, or call target. Model/tool handles held by an agent runtime confer no lifetime ownership: releasing or destroying that agent runtime does not cancel those executions. Archiving a session cancels its executions; cancelling a run cancels its model calls and foreground tools, while background tools continue under existing rules and calls outside that run are unaffected.

- **形态**：规则
- **出处**：[PF-012 §6.13](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#613-取消跟着宿主走)（rev 25）；[PF-006 §6.5](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#65-工具执行有自己的运行时绑定在-session-上)（rev 24）
- **别混**：宿主在此指治理归属，不是调用栈父协程。归档、休眠和加载位置变化不是同一动作；句柄降到零也不构成取消。取消请求不保证不可撤销效果消失。
- **弃用说法**：~~模型运行时永远挂在 Agent runtime 上~~、~~等模型时不能回收 Agent runtime~~、~~转后台就是换宿主~~。2026-09-29 的产品要求取代 [现行词义](../index.md) 中旧模型宿主表述，历史记录保留。
- **注意**：`spawn`／`delegate` 子会话仍按归档规则递归停止；`handoff` 的独立主会话不在该递归范围。

### UL-graceful-cancellation · 优雅取消 · Graceful Cancellation

> **中**：结束一个运行时的**显式动作**：**先不再接新工作，等手上的事真正停当，再释放资源。**
> **不是「没人用就自己没了」**——未结算的工作、未释放的资源、未交代的失败，
> **都必须在这个过程里有结果**。
>
> **EN**: The **explicit** act of ending a runtime: **stop taking new work, wait until
> what is in hand has genuinely settled, then release the resources.** **Not "it just
> disappears when nobody uses it"** — unsettled work, unreleased resources and
> unreported failures **must each reach an outcome** in the process.

- **形态**：过程
- **出处**：[PF-012 §6.13](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#613-取消跟着宿主走) · [§6.14](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#614-停止有两级)（rev 25）
- **弃用的说法**：**「实例退役 / Instance Retirement」**——
  2026-09-20 之前的名字，主语是已退役的「运行实例」，见 [现行词义](../index.md)
- **注意**：**等人回话时 agent runtime 可以被取消**——**等待是一个持久的事实，不是一个协程的姿势**。
  协程没了，**会话还在**

### UL-forced-stop · 强制停止 · Forced Stop

> **中**：**立刻撤销继续执行的资格。**快，但**已经发出去的外部效果收不回来**。
> 因此它的反馈必须把**逻辑停止、实际停止、外部效果**三者**分别说清**。
>
> **EN**: **Immediately revoking the right to continue executing.** Fast, but
> **external effects already emitted cannot be recalled**. Its report must therefore
> state **logical stop, actual stop and external effects separately**.

- **形态**：过程
- **出处**：[PF-012 §6.14 停止有两级](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#614-停止有两级) ·
  [§6.15](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#615-取消先落日志再发信号)（rev 25）
- **别混 ①**：**「已经停止」与「外部效果已经撤销」不是一回事**
- **注意 ⓪**：**被它杀掉的那副协程写不了终结条目**——
  所以[终结条目由会话这一侧写，并标注「可能存在未收尾的外部效果」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#强制停止的三步闭环)
- **别混 ②**：与[撤销不等于强制停止](circulation-and-entitlement.md#ul-revocation-is-not-stop--撤销不等于强制停止--revocation-is-not-a-stop)那一条配着读——
  **撤权管的是下一道准入，这个管的是正在跑的**
- **注意**：**它与[优雅取消](#ul-graceful-cancellation--优雅取消--graceful-cancellation)是同一件事的两级**，
  **传播范围则一样**——都照[取消跟着宿主走](#ul-cancellation-follows-host--取消跟着宿主走--cancellation-follows-host)


### UL-job-session · 作业会话 · Job Session

> **中**：为选择新会话执行的一个作业建立并专属承接其执行部分的会话子类型，沿用会话身份与生命周期，并附加该作业的成果上报与目标完成检查能力。
>
> **EN**: A session subtype created to execute one job that requests a new session. It retains session identity and lifecycle semantics, with capabilities for reporting that job’s results and checking its objective.

- **形态**：变体（父：[会话](#ul-session--会话--session)）
- **出处**：[日程与作业：执行意图](../../product/schedules-and-jobs/design.md#execution-modes)（rev 10）
- **别混**：它只对应 agent-new 路径。向已有会话提交 Job 不把该会话转换为作业会话，也不自动建立 parent-child 关系。

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-session-execution-type · 会话执行类型 · Session Execution Type

> **中**：会话承担的执行职责分类，决定该会话绑定哪些 loop extensions。创建时确定，之后不变；它不决定会话带哪些能力，那由 Agent 定义决定；与描述主要用途的会话类型不同。
>
> **EN**: A session's execution role, determining its loop extensions. It is established at creation and does not change. It does not decide which capabilities the session carries; the agent definition does. It is distinct from the session's purpose classification.

- **形态**：属性
- **出处**：[PF-015 §4 会话执行类型](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-015-session-lifecycle-and-ownership/design.md#会话执行类型)（rev 21）
- **别混**：不是权限、执行环境或协作模式，也不是一个独立对象。

### UL-runtime-handle · 运行时句柄 · Runtime Handle

> **中**：持有者用于访问某一次 Model runtime 或 Tool runtime、等待其结果或请求控制的引用。句柄不拥有被引用执行的生命周期；释放句柄不取消执行，句柄数量也不决定执行存活。执行身份与状态独立于句柄，允许新的持有者按归属和访问资格重新取得引用。
>
> **EN**: A reference used to access a particular model or tool runtime, await its result, or request control. A handle does not own the referenced execution's lifetime: releasing it, even the last handle, does not cancel execution. Execution identity and state are independent of handles, allowing eligible holders to acquire a new reference.

- **形态**：属性
- **出处**：[PF-012 §6.13](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#613-取消跟着宿主走)（rev 25）
- **别混**：不是持久化的调用／执行身份，不是独立治理对象；取得句柄不另授控制权限，也不规定具体语言的句柄类型。

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-session-goal · 会话目标 · Session Goal

> **中**：一个会话里那份工作的一份有限委托：写明做到什么算完、怎样量、什么情形该停。它有自己的编号与修订，跨这份工作的若干次运行，由它的主人设下、修订、暂停与取消，以一个结局收场；一份工作同时至多一个没收场的。工作经接续交接换到新会话时还是同一个。
>
> **EN**: A finite commission on the work of a session that states what counts as done, how it is measured and when to stop. It has its own identity and revisions, spans several runs of that work, is set, revised, paused and cancelled by its owner, and ends with one outcome. The work has at most one that has not ended, and it stays the same one when a continuity handoff moves the work to another session.

- **形态**：对象
- **出处**：[目标](../../product/goals/design.md#产品需求描述)（rev 5）
- **别混**：不是[运行](#ul-run--运行--run)：一个目标跨若干运行。不是[会话协作模式](#ul-session-collaboration-mode--会话协作模式--session-collaboration-mode)：设目标不改模式。它不授予任何权限，也不决定什么时候再触发一次工作。

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-goal-criterion · 目标判据 · Goal Criterion

> **中**：会话目标正文里的一条达成条件：一句「成立是什么样子」的陈述，加上证据从哪来、证据要显示出什么才算数。证据从哪来定下这一条由谁判。全部判据成立才算达成。
>
> **EN**: One condition of achievement in a session goal: a statement of what holding looks like, with where its evidence comes from and what that evidence must show. Where the evidence comes from fixes who judges the criterion. The goal is achieved only when every criterion holds.

- **形态**：属性
- **出处**：[目标](../../product/goals/design.md#目标的正文)（rev 5）
- **别混**：不是做的步骤，也不是进度。判据之间没有权重：做到一部分也行，只能写成一条退出路径。

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-goal-exit-path · 目标退出路径 · Goal Exit Path

> **中**：会话目标正文里事先写下的一种正当的停法：什么情形该停，停了交什么，算成功还是失败。
>
> **EN**: A legitimate way to stop that a session goal declares in advance: the situation in which to stop, what to hand over, and whether stopping this way counts as success or failure.

- **形态**：属性
- **出处**：[目标](../../product/goals/design.md#目标的正文)（rev 5）
- **别混**：不是取消：取消是主人的动作，不算成功也不算失败。不是[运行终态](#ul-run-terminal-state--运行终态--run-terminal-state)。

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-goal-judgment · 目标判定 · Goal Judgment

> **中**：agent 想结束一次运行时，按会话目标的正文核一次：先对每条判据与每条退出路径得出一份观察，再由固定的规则算出目标收场、接着做、等证据，还是暂停交给人。要等的证据到了而没有运行在跑时也核一次。
>
> **EN**: The check made against a session goal when the agent is about to end a run. It first yields an observation for every criterion and exit path; fixed rules then decide whether the goal ends, continues, waits for evidence, or pauses for a person. The same check is made when awaited evidence arrives while no run is going.

- **形态**：过程
- **出处**：[目标](../../product/goals/design.md#推进与收场)（rev 5）
- **别混**：不是放行判断：放行判断回答一个动作许不许，目标判定回答这份委托完没完。判定不要求目标必须达成。

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-goal-examination · 目标查验 · Goal Examination

> **中**：为一个会话目标里要等的判据取证的一次：一批判据交给独立于干活的 agent 的一方，由它把命令在干净的副本里再跑一遍，或照写好的查法动手去验，交回每条判据的读数。
>
> **EN**: One taking of evidence for the criteria of a session goal that cannot be judged on the spot: a batch of criteria goes to a party independent of the working agent, which runs a command again in a clean copy or checks by hand as the written method says, and hands back a reading for each criterion.

- **形态**：对象
- **出处**：[目标](../../product/goals/design.md#一条判据由谁判)（rev 5）
- **别混**：不是目标判定：判定读干活的 agent 留下的证据，不动手；查验自己动手。查验交回的是读数，不是结论，目标达没达成仍由判定的规则算。也不是派发：派发是会话里的 agent 交出一份工作，查验由系统发起，干活的 agent 加不进一个字。同一个目标、同一个修订、之后没有再写过文件的，是同一次查验。

### UL-goal-progress-list · 目标进展清单 · Goal Progress List

> **中**：干活的 agent 为一份会话目标维护的记录：每条判据做到哪了、证据指到哪一次工具调用、遇到的阻碍与交付物。它是 agent 的说法，不是证据。
>
> **EN**: The record a working agent keeps for a session goal: where each criterion stands, which tool call its evidence points to, blockers and deliverables. It is the agent's claim, not evidence.

- **形态**：属性
- **出处**：[目标](../../product/goals/design.md#谁说了算)（rev 5）
- **别混**：不是目标的正文：正文由主人确认，清单由 agent 维护。算不算成立看它指到的真实工具结果，不看清单怎样写。

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-goal-outcome · 目标结局 · Goal Outcome

> **中**：会话目标收场时落下的那一个结论：达成、按某条退出路径收场、无法达成、停滞、判定不可用、执行中止，或被取消。落下之后不变。
>
> **EN**: The single conclusion recorded when a session goal ends: achieved, ended by an exit path, unattainable, stalled, judgment unavailable, aborted, or cancelled. It does not change afterwards.

- **形态**：状态
- **出处**：[目标](../../product/goals/design.md#推进与收场)（rev 5）
- **别混**：不是[运行终态](#ul-run-terminal-state--运行终态--run-terminal-state)：一个目标跨若干运行，运行完成不等于目标达成。暂停不是结局。

### UL-long-run · 长程 · Long Run

> **中**：一条[工作线](#ul-work-line--工作线--work-thread)被人打开的一种开法：打开之后，人在这条线上说的每句话、外面的每处变化都要有交代，没交代、没办到的收不了工。只有人能打开，打开之后关不掉。
>
> **EN**: A way of running a work thread that a person turns on. From then on everything the person says there and every change from outside must be accounted for, and the agent cannot end its turn quietly while something is still open. Only a person can turn it on, and it cannot be turned off.

- **形态**：属性
- **出处**：[长程](../../product/long-run/design.md#产品需求描述)（rev 4）
- **别混**：不是[会话目标](#ul-session-goal--会话目标--session-goal)。目标是一份有结局的委托；长程没有结局，一条线上可以先后有很多份目标

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-long-run-book · 长程账 · Long-Run Book

> **中**：一条开了长程的工作线所带的那一份记录：现行的[长程要求](#ul-long-run-ask--长程要求--long-run-ask)、每句话与每处变化的[长程交代](#ul-long-run-disposition--长程交代--long-run-disposition)、[长程凭据](#ul-long-run-evidence--长程凭据--long-run-evidence)，以及每处还差的在谁手上。一条工作线至多一份，随它换会话，不存原话。
>
> **EN**: The one record a work thread with a long run carries: the asks that stand, what each thing said and each outside change came to, the evidence for what is met, and in whose hands each open ask is. A thread has at most one, it survives a continuity handoff, and it keeps references to what was said, not the words.

- **形态**：对象
- **出处**：[每句话、每处变化，都要有交代](../../product/long-run/design.md#每句话每处变化都要有交代)（rev 4）
- **别混**：不是记忆。记忆答知道什么，账答还欠什么。不是[目标进展清单](#ul-goal-progress-list--目标进展清单--goal-progress-list)：那是 agent 的说法

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-long-run-ask · 长程要求 · Long-Run Ask

> **中**：长程账上人此刻要的一件事，大小以人能单独说「这条对」或「这条不对」为准。它由人的话或外面的一处变化生出，只因人的话改动与撤销，带着自己是第几次说法；办一次，或每期都要办。
>
> **EN**: One thing the person wants now, as the long-run book holds it, sized so that the person can say of it alone that it is right or not. It is made by what the person says or by a change from outside, and changed or dropped only by what the person says; it carries which wording it is on, and it is due once or every period.

- **形态**：对象
- **出处**：[要求与凭据](../../product/long-run/design.md#要求与凭据)（rev 4）
- **别混**：不是待办条目，那由 agent 自己拆。不是[目标判据](#ul-goal-criterion--目标判据--goal-criterion)，判据属于一份目标，随它收场

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-standing-ask · 一直要守的 · Standing Ask

> **中**：[长程要求](#ul-long-run-ask--长程要求--long-run-ask)的一种：从说出口那一刻起，这件活里每次都要照做的规矩。它没有办到的一天，不算还差，没有凭据；说得更严当场算，放宽与撤销由人确认。
>
> **EN**: A kind of long-run ask: a rule for all the work from the moment it is said, to be kept to each time. It is never met, so it is not counted as open and has no evidence. A stricter wording stands at once; to loosen or drop it needs the person.

- **形态**：变体（父：[长程要求](#ul-long-run-ask--长程要求--long-run-ask)）
- **出处**：[要求与凭据](../../product/long-run/design.md#要求与凭据)（rev 4）
- **别混**：不是每期要办的要求，那一期办完就有结果。不是工作区 `AGENTS.md` 里的规矩：那些这件活做完了还算数

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-long-run-disposition · 长程交代 · Long-Run Disposition

> **中**：人的一句话或外面的一处变化在长程账上的归结：它成了、改了、撤了、重开了哪几条要求，答了哪一条，或者为什么不用做什么。每一句、每一处恰有一个；一个可以牵动好几条要求。
>
> **EN**: What one thing the person said, or one change from outside, came to in the long-run book: the asks it made, changed, dropped or reopened, the one it answered, or why nothing needs doing. Each has exactly one, and one may touch several asks.

- **形态**：属性
- **出处**：[每句话、每处变化，都要有交代](../../product/long-run/design.md#每句话每处变化都要有交代)（rev 4）
- **别混**：不是[输入的去向](interaction-and-dispatch.md#ul-input-fate--输入的去向--input-fate)。去向说一条输入走到哪一步、哪一轮取走；交代说它的意思成了什么

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)

### UL-long-run-evidence · 长程凭据 · Long-Run Evidence

> **中**：说一条长程要求已经办到的依据：看到了什么，怎样再看一眼，谁看的，凭哪几次工具调用，撑的是要求的第几次说法。要求改口、看过的成品又变，或人说不对时，它不再撑得住。没法核的写明没法核，不算办到。
>
> **EN**: The ground for saying that a long-run ask is met: what was seen, how to look again, who looked, which tool calls it rests on and which wording of the ask it is for. It stops holding when the ask is reworded, when what was looked at changes, or when the person says it is wrong. What cannot be checked says so and does not count as met.

- **形态**：属性
- **出处**：[要求与凭据](../../product/long-run/design.md#要求与凭据)（rev 4）
- **别混**：不是[模型凭据](capabilities-and-composition.md#ul-model-credential--模型凭据--model-credential)那类秘密，也不授予权限

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)
