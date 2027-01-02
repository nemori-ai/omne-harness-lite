# 落地与隔离

**这一卷回答：agent 的动作实际落到哪里，那个地方隔不隔离、存多久、里面有什么本事，
以及一类事实本身存在哪一处。**

收在这里的是**动作的着落点**及其性质，还有**事实的所在**——
这些会话在哪一处、那些治理事实在哪一处，问的同样是「落在哪」，只是落的是数据不是动作。
**谁在发起动作**归 [Agent 运行时闭环](agent-runtime-loop.md)，**能发起哪些动作**归
[能力与构成](capabilities-and-composition.md)，**人从哪一面碰到这些事实**归
[交互与派发](interaction-and-dispatch.md)。

词条格式与准入判据见 [conventions](../conventions.md)。

### UL-execution-environment · 执行环境 · Execution Environment

> **中**：**动作实际落到哪里。**宿主机、沙箱，或别的什么。
> **它永远存在——不存在「没有执行环境」这个状态**，动作总要落在某处。
> **落在哪一个，是每扇门、每一次执行算出来的**：
> **工具定义说的是「执行一条命令」，不写死「在哪执行」**：这次调用可以点名要宿主机，落在哪仍由设置与放行算出，
> 因此换掉它**不需要重建 agent runtime，也不改变动作空间**。
>
> **EN**: **Where an action actually lands** — the host machine, a sandbox, or
> something else. **It always exists; there is no state of "having no execution
> environment"**, since an action must land somewhere. **Which one it is gets computed
> per door and per execution**: **a tool definition says "run a command" and fixes no
> place**; a call may name the host machine, and where it lands is still computed, so replacing it **requires no rebuild of the agent runtime and does not
> change the action space**.

- **形态**：对象
- **出处**：[PF-004 §4 执行环境](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#执行环境)（rev 20） · [PF-005 §4](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#执行环境)（rev 9） · [PF-005 §6.1](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#61-宿主机始终在场沙箱实现装配时可选装配)（rev 9）
- **注意 ①**：**它的存活与 agent runtime 无关**——可能短得多（一次工具调用就结束），也可能长得多（绑定在租户）
- **⚠️ 注意 ②**：**它不是一个被注入的取值。**装配留下的是
  「需要哪几类环境」与「装进来哪些[沙箱实现](#ul-sandbox-implementation--沙箱实现--sandbox-implementation)」两样，
  **落点每扇门每次执行现算**

### UL-sandbox · 沙箱 · Sandbox

> **中**：**与宿主机相互隔离的一种执行环境。**
> **它不是执行环境的上位概念**——它是执行环境中**「隔离」的那些**，
> 而[宿主机](#ul-host-machine--宿主机--host-machine)是其中**「不隔离」的那一个**。
> 两者**在同一个抽象下，因此可以互换**——这正是「按安全策略在运行时热替换执行环境
> 而 agent 无感」能成立的前提。
>
> **EN**: **An execution environment isolated from the host machine.** **It is not a
> supertype of "execution environment"** — it is **those execution environments that
> isolate**, while the host machine is **the one that does not**. Both sit under the
> same abstraction **and are therefore interchangeable** — which is exactly what makes
> "hot-swap the execution environment per security policy, invisibly to the agent"
> possible.

- **形态**：变体（父：[执行环境](#ul-execution-environment--执行环境--execution-environment)）
- **出处**：[PF-005 §4 沙箱](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#沙箱)（rev 9）
- **别混**：与[沙箱实现](#ul-sandbox-implementation--沙箱实现--sandbox-implementation)不是一回事——**后者是装配进来的那个提供者**，前者是**这次执行落进去的那个隔离环境**
- **注意**：**沙箱不是资产**

### UL-sandbox-implementation · 沙箱实现 · Sandbox Implementation

> **中**：**装配时可以装进来的一个隔离环境提供者。**
> **全部沙箱实现遵循同一套契约与协议**，并各自声明两件事：
> **提供哪几种[设施](#ul-environment-facility--环境设施--environment-facility)**、
> **可以绑定在哪几个层级**（一次调用 · 一个会话 · 一个租户）。
> **装不装、装哪一个，是装配方的选择**；
> [宿主机](#ul-host-machine--宿主机--host-machine)不在此列——它不需要被装配。
>
> **EN**: **A provider of isolated environments that assembly may plug in.** **All sandbox
> implementations follow one and the same contract and protocol**, and each declares two
> things: **which facilities it offers** and **which binding levels it supports** (one call,
> one session, one tenant). **Whether to plug one in, and which one, is assembly's choice**;
> the host machine is not among them — it needs no plugging in.

- **形态**：对象
- **出处**：[PF-005 §4 沙箱实现](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#沙箱实现)（rev 9） · [§6.1](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#61-宿主机始终在场沙箱实现装配时可选装配)（rev 9）
- **别混**：**不是[沙箱](#ul-sandbox--沙箱--sandbox)本身**——一个沙箱实现可以起出很多个沙箱
- **注意 ①**：**它不是资产**——[理由与沙箱那条一样](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#67-沙箱不是资产)：资产约束 agent 由什么组装而成，它提供的是动作落地的地方
- **注意 ②**：**这次执行要落隔离环境时，拿设施与层级去匹配已装配的这些；
  [匹配不上就拒绝](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#69-落点不可用就是拒绝不降级)，不回退宿主机**

### UL-host-machine · 宿主机 · Host Machine

> **中**：**[agent runtime](agent-runtime-loop.md#ul-agent-runtime--agent-runtime--agent-runtime)
> 本身所在的地方，也是唯一不隔离的执行环境。**
> **它始终在场**——agent runtime 本身就跑在它上面，**不存在「宿主机不可用」**；
> **只要[执行环境权限](#ul-execution-environment-permission--执行环境权限--execution-environment-permission)允许，它就可用**。
> 它的特殊还有一处，而这一处很要紧：**宿主机不提供租户隔离**——
> 一个租户的 agent 在上面写下的东西，另一个租户的 agent 看得见；
> 因此**作用能不能直接落在它上面，必须被显式允许**。
>
> **EN**: **Where the agent runtime itself lives, and the only execution environment
> that does not isolate.** **It is always there** — the agent runtime runs on it, so
> **there is no such state as "the host machine is unavailable"**; **it is available
> whenever the execution-environment permission allows it.** It is special in one
> further way, and that way matters: **the host machine provides no tenant isolation** —
> what one tenant's agent writes there, another tenant's agent can see — so **whether
> an effect may land directly on it must be explicitly permitted**.

- **形态**：变体（父：[执行环境](#ul-execution-environment--执行环境--execution-environment)）
- **出处**：[PF-005 §4 宿主机](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#宿主机)（rev 9） · [§6.1](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#61-宿主机始终在场沙箱实现装配时可选装配)（rev 9） · [§6.2](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#62-宿主机不提供租户隔离因此必须被显式允许)（rev 9）
- **⚠️ 别混 ①**：**不是[会话据点](#ul-session-base--会话据点--session-base)。**命令行交付形态下两者恰好是同一台机器（[PF-016](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#会话据点)），但宿主机回答「一次工具执行的作用落在哪」、每次执行现算，据点回答「这些会话的事实存在哪」
- **⚠️ 别混 ②**：**裸写「宿主」不是它**——词表里「宿主」指承载一个协程或一段执行、它没了那一段就跟着没了的那一方（agent runtime、会话；见[取消跟着宿主走](agent-runtime-loop.md#ul-cancellation-follows-host--取消跟着宿主走--cancellation-follows-host)）；hooks 来自的第三方 agent 产品（Claude Code、Codex）也不是宿主，规格里另有称呼。这几个所指都不是宿主机
- **注意 ①**：**它不被装配**——要装配的是[沙箱实现](#ul-sandbox-implementation--沙箱实现--sandbox-implementation)，而且是可选的
- **注意 ②**：**沙箱创建失败不得退回宿主机**——那等于绕过安全判断
- **注意 ③**：**[工作区实例](scope-and-resolution.md#ul-workspace-instance--工作区实例--workspace-instance)的本地目录不是它上面的边界**——
  作用允许落宿主机，范围就是整台宿主机，[目录内外走同一条放行判断](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#工作区的承载目录不是宿主机上的边界)

### UL-stateless-sandbox · 无状态沙箱 · Stateless Sandbox

> **中**：**效用不持久**的隔离执行环境：**它只活一次工具调用**——
> 调用一结束，它连同里面的东西一起没了，**本来就没有该留的**。
>
> **EN**: An isolated execution environment whose **effects do not persist**: **it lives
> for exactly one tool call**, and when that call ends it goes and everything inside
> goes with it — there was never anything meant to be kept.

- **形态**：对象
- **出处**：[PF-005 §5.1 四种执行环境](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#51-四种执行环境)（rev 9）
- **别混**：它「不绑定」是因为**用完就扔**；宿主机「不绑定」是因为**大家共用**。
  **两个「不绑定」含义相反**，这正是分类必须拆成两维的原因
- **注意**：在它里面开的终端、留下的后台程序，明确留给这份工作之后跟着这份工作活，原来怎样关着，之后还怎样关着；别的调用接上的是那个终端，不是这份沙箱（[执行环境：绑定层说寿命，连续性说此刻](../../product/execution-environments/design.md#绑定层说寿命连续性说此刻)（rev 12））

### UL-session-sandbox · 会话级沙箱 · Session-Scoped Sandbox

> **中**：效用**活到一次会话**的隔离执行环境：**绑定在一段对话上，也就是它的[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)**，接续交接不重建它，
> 且有**最大连续存活时间**——**到点直接销毁，数据不留存，这是刻意的**；
> 那段对话下次还要用，**重建一个新的、重新计时**。
>
> **EN**: An isolated execution environment whose effects **live for one session**: it
> is **bound to one conversation, that is, to its work thread**, survives a continuity handoff, and has a **maximum continuous lifetime**. **When that time
> is up it is destroyed outright and nothing is retained — deliberately so**; should
> the conversation need one again, **a fresh one is built and the clock starts over**.

- **形态**：对象
- **出处**：[PF-005 §5.1 四种执行环境](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#51-四种执行环境)（rev 9） ·
  [§6.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#63-会话级沙箱到点销毁数据不留存)（rev 9）
- **注意**：**同一个执行环境里的终端会话会一起消失**——环境是它们的宿主，agent **必须被告知**
- **注意 ②**：寿命类名沿产品词；在执行环境的[绑定层](#ul-environment-binding--绑定层--environment-binding)里，它的归属字段是不透明的[作用域引用](scope-and-resolution.md#ul-scope-ref--作用域引用--scope-reference)，执行环境不解释它是不是会话

### UL-tenant-sandbox · 租户级沙箱 · Tenant-Scoped Sandbox

> **中**：效用**活到租户**的隔离执行环境，是一个**共享的工作空间**——
> 该租户的全部会话与全部 agent 在同一个空间里做事。
> **本体的存活并不是无限的**：允许停机、允许换一个物理节点。
> **三类沙箱里只有它对内部数据有持久要求**：必须**可备份、可迁移**，
> 需要和租户生命周期一样长。
>
> **EN**: An isolated execution environment whose effects **live as long as the
> tenant** — a **shared execution space** in which all of that tenant's sessions and agents
> work. **The box itself is not guaranteed to stay up**: it may be stopped and moved to
> another physical node. **Of the three kinds of sandbox, only this one places a
> durability requirement on the data inside it**: that data must be **backupable and
> migratable**, lasting as long as the tenant does.

- **形态**：对象
- **出处**：[PF-005 §5.2](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#52-租户级沙箱本体的存活与数据的存活是两件事)（rev 9） · [§6.4](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#64-租户级沙箱共享的工作空间)（rev 9）

### UL-sandbox-data · 沙箱数据 · Sandbox Data

> **中**：**与沙箱本体分开的一个东西。**三类沙箱里都有数据，但**只有租户级那一类
> 对它有持久要求**。把本体与数据分开，是为了让那一行成立——
> **只有分开之后，「云主机允许停机换节点」和「攒下来的东西不能丢」才可能同时满足。**
>
> **EN**: **Something kept separate from the sandbox itself.** All three kinds hold
> data, but **only the tenant-scoped kind places a durability requirement on it.**
> Separating the two is what makes that row possible: **only once they are separate
> can "the cloud host may stop and move nodes" and "what has been accumulated must not
> be lost" both hold.**

- **形态**：对象
- **出处**：[PF-005 §4 沙箱内的数据](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#沙箱内的数据)（rev 9） · [§5.2](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#52-租户级沙箱本体的存活与数据的存活是两件事)（rev 9）

### UL-environment-facility · 环境设施 · Environment Facility

> **中**：**一个执行环境提供哪几种做事的手段。**浏览器是一种，命令行是一种，文件系统是一种。
> **每一个具体的执行环境都要声明自己提供哪几种——包括宿主机，它不是例外。**
> **它与「活多久、谁看得见」那两个维度正交**：两个同为会话级沙箱的环境，
> 提供的设施可以完全不同。
>
> **EN**: **Which kinds of means an execution environment offers for getting things
> done** — a browser is one, a command line is one, a file system is one. **Every
> concrete execution environment must declare its own, the host machine included; it
> is no exception.** **It is orthogonal to the "how long it lives / who can see it"
> dimensions**: two environments both scoped to a session may offer entirely different
> facilities.

- **形态**：属性
- **出处**：[PF-005 §4 设施](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#设施)（rev 9）
- **别混**：**裸写「设施」不作数**——它专指执行环境声明的这一层；某一种设施的协议是[设施声明](#ul-facility-descriptor--设施声明--facility-descriptor)，不是这一条
- **注意**：**环境声明自己提供什么**归这里；**工具声明自己需要什么怎么声明**归工具那一块；
  [匹配不上的后果归 PF-005](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#69-落点不可用就是拒绝不降级)
- **注意**：**设施给不了时不降级、不绕道**
- **注意 ③**：正文里的「命令行设施」是旧说法，它包括 `command` 与 `terminal` 两个独立的设施键；[终端会话](#ul-terminal-session--终端会话--terminal-session)开在 `terminal` 设施里

### UL-terminal-session · 终端会话 · Terminal Session

> **中**：在一个执行环境的**命令行设施**里开出来、**会持续存在**的一条命令行会话——
> 后一条命令基于前一条的结果。**可以同时有多个**；
> **它活在那个执行环境里**，因此环境一没，**里面的终端会话全部一起没**。
>
> **EN**: A **persistent** command-line session opened inside an execution
> environment's command-line facility, where each command builds on the results of
> the last. **Several may exist at once**; **they live inside that execution
> environment**, so when it goes, **all of them go with it**.

- **形态**：对象
- **出处**：[官方工具：`Shell()`](../../product/official-tools/design.md#tool-shell)（rev 39） · [PF-005 §6.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#63-会话级沙箱到点销毁数据不留存)（rev 9）
- **⚠️ 别混**：**不是[会话](agent-runtime-loop.md#ul-session--会话--session)。**
  两者**毫无关系**——一个是协作的归属边界，一个是执行环境里的一条命令行。
  **`Shell()` 的命令名 `create_session` / `close_session` 不改**（那是接口），
  **但叙述一律写「终端会话」**。改名依据见 [现行词义](../index.md)
- **注意**：**状态的寿命是显式的**——只有显式开终端会话才保留可复用的终端会话状态；一次性执行的文件、外部效果、结果和账目不因此消失；
  给一个不存在的标识**必须明确失败**，不得悄悄降级成一次性执行

### UL-screen · 屏幕 · Screen

> **中**：**一个图形环境里的一块显示区域，可以被截图。**一个图形环境可以有多块屏幕，其中恰有一块是主屏。
> 每块屏幕有在这个环境里稳定的标识，以及名字、像素尺寸、缩放与它在桌面里的位置。
> 截图指明截哪块屏幕，不指明时取主屏；**指明的屏幕不存在时明确拒绝，不退到主屏**。
> 每张截图带着它所属屏幕的几何与截取的时刻，图上的一点可以换算成屏幕坐标。
>
> **EN**: **One display area in a graphical environment that can be captured in a screenshot.** A graphical environment can have several screens, and exactly one of them
> is the primary screen. Each screen has an identifier that is stable within the environment, plus
> a name, a pixel size, a scale and its position on the desktop. A screenshot names the screen to
> capture. Without a name it captures the primary screen. **When the named screen does not exist,
> the screenshot is refused and does not fall back to the primary screen.** Each screenshot carries
> the geometry of its screen and the time of capture, so a point on the image converts to screen
> coordinates.

- **形态**：对象
- **出处**：[执行环境：屏幕设施](../../product/execution-environments/design.md#屏幕设施)（rev 12）
- **注意**：列出屏幕与截屏由一个独立的只读工具提供；那是一个工具，不另立词条
- **别混**：**不是交付面上的一个页面**——屏幕在执行环境里，是 agent 观察的对象，操作的对象是应用窗口；它不是人看会话的那一面

### UL-execution-environment-permission · 执行环境权限 · Execution Environment Permission

> **中**：**按工具逐个授予的一项权限，管的是「这个工具的作用能不能直接落在
> [宿主机](#ul-host-machine--宿主机--host-machine)上」。****恰三态**：
> `always-allow`——准它直接落宿主机，不进沙箱；
> `auto_place`——**由系统算出合适的执行环境**：有沙箱就落沙箱；这次调用点名要宿主机并获准，或这台机器没有沙箱时，才落宿主机；
> `never-allow`——**绝不落宿主机**。
> 授权在**组织级与租户级**授予，**每个工具各配各的、互不牵连**；会话可保存和切换现行授权范围内的当前策略值。
> **它只决定作用落在哪，不决定动作准不准。**
>
> **EN**: **A per-tool permission governing whether that tool's effects may land directly
> on the host machine.** Exactly three: `always-allow`; `auto_place` — **the system picks a
> fitting execution environment**: a sandbox where there is one, the host machine only when the call asks for it by name and is let, or when the machine has no sandbox; `never-allow` — **never the host machine**. Granted at the
> organization and tenant levels, **each tool configured on its own**. **It decides where an
> effect lands, never whether the action is permitted.**

- **形态**：属性
- **出处**：[PF-005 §4 执行环境权限](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#执行环境权限) ·
  [§6.8](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#68-执行环境权限每个工具各配各的)（rev 9）
- **⚠️ 别混**：**不是[会话运行模式](agent-runtime-loop.md#ul-session-run-mode--会话运行模式--session-run-mode)。**
  **两者都是三态、都曾各有一个 `auto`**，但**一个决定「准不准」，一个决定「落在哪」**，
  而且**会在同一次执行里一前一后出现**。**两个名字特意分开取**：`auto_permission` 对 `auto_place`
- **⚠️ 注意 ①**：**粒度是「门」这一级，不是命令级。**执行环境是配给一扇门的，
  门后命令共同受该工具的落点策略约束，每次调用仍按设施及当前条件选择合法环境，不保证历次调用落在同一实例；而[「能不能做」本来就是一条一条命令的事](../../product/official-tools/design.md#常驻与命令可用性)
- **⚠️ 注意 ②**：**[落点不可用就是拒绝，不降级](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#69-落点不可用就是拒绝不降级)。**
  `auto_place` 算出该进容器而容器起不来，**这次执行被拒**，**不回退宿主机**
- **注意 ③**：[官方工具](capabilities-and-composition.md#ul-official-tool--官方工具--official-tool)一样受它管。
  给 `Shell()` 配 `never-allow` 不是停用它，只是规定它的作用落在隔离环境里
- **注意 ④**：**[工作区那一级不参与](scope-and-resolution.md#ul-workspace--工作区--workspace)**——
  授权与权限相关的配置，**加载时就把工作区来的滤掉了**
- **注意 ⑤**：**没声明要用执行环境的工具，这一维对它不适用。**
  那是**实现时的契约**，**不是「默认取哪一档」**
- **注意 ⑥**：**它答「这个工具能不能用[宿主机](#ul-host-machine--宿主机--host-machine)」，不答「这一次在宿主机上执行许不许」**——
  后一问由动作自己的权限项答，例如 `Shell` 的[在宿主机上执行](../../product/official-tools/design.md#tool-shell)。不是 `never-allow` 只表示该项策略未禁止宿主机；`auto_place` 的实际选择、设施及隔离条件仍须满足
- **注意 ⑦**：**三个策略词在执行环境之外求值**：发起协调者求出这项权限的有效值，工具宿主把它与工具声明的[目标环境](#ul-target-environment--目标环境--target-environment)翻译成一份有序的[绑定层](#ul-environment-binding--绑定层--environment-binding)清单；执行环境只在清单内匹配，不认识这三个词
- **弃用**：~~「执行安全策略」~~（指的是**把这一项配成 `never-allow`** 那件事，是同一项权限的配值） ·
  ~~「使用宿主机的资格」~~（＝**这一项不是 `never-allow`**）

### UL-target-environment · 目标环境 · Target Environment

> **中**：**工具的一项[落点与身份类](capabilities-and-composition.md#ul-setting-category--设置项类别--setting-category)设置：这个工具的执行需要一个什么样的[执行环境](#ul-execution-environment--执行环境--execution-environment)**，
> 形状是「绑定在哪一层 × 要哪几种[设施](#ul-environment-facility--环境设施--environment-facility)」。
> 默认值是工具作者的判断；持有它的组织、租户可以在自己那一层改，**工作区改不了**。
> **求值出来的那一份就是这次执行的要求**，运行时按它自动匹配；**满足不了，这个工具就不可用——绝不降级满足**。
>
> **EN**: **A placement-and-identity setting on a tool: what kind of execution environment its executions
> require**, shaped as "bound at which level × needing which facilities". The default is the tool author's
> judgement; holding organizations and tenants may change it at their own level, **the workspace may not**.
> **The evaluated value is this execution's requirement**, matched automatically at run time; **if it cannot
> be met, the tool is unavailable — never satisfied by a lesser environment**.

- **形态**：属性
- **出处**：[PF-006 §6.8 工具怎么提执行环境的要求](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#68-工具怎么提执行环境的要求) ·
  [§5.3 其中两项声明的是设置项](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#其中两项声明的是设置项)（rev 24） ·
  [PF-002 §4 Tool](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#tool)（rev 32）
- **别混**：**它说的是「要什么」**；[执行环境权限](#ul-execution-environment-permission--执行环境权限--execution-environment-permission)说的是「许落在哪」；
  这次执行实际落在哪，是按两者**每次现算**出来的——执行环境权限改了，下一次执行按新值现算，不必重建任何东西
- **注意**：**不声明就是没有特殊要求**——它是工具定义里那项「需要什么样的执行环境」声明落成的设置

### UL-environment-binding · 绑定层 · Environment Binding

> **中**：一个[执行环境](#ul-execution-environment--执行环境--execution-environment)的效用跟着谁活：四种——[宿主机](#ul-host-machine--宿主机--host-machine)；[无状态沙箱](#ul-stateless-sandbox--无状态沙箱--stateless-sandbox)，随一个作用域里的一次原调用；[会话级沙箱](#ul-session-sandbox--会话级沙箱--session-scoped-sandbox)，随一个作用域；[租户级沙箱](#ul-tenant-sandbox--租户级沙箱--tenant-scoped-sandbox)，随一个租户。种类加归属就是它的值。归属用不透明的[作用域引用](scope-and-resolution.md#ul-scope-ref--作用域引用--scope-reference)或租户身份表示，执行环境不解释作用域指什么。
>
> **EN**: What the effects of an execution environment live with, one of four kinds: the host machine; a stateless sandbox, living with one original call inside a scope; a session-scoped sandbox, living with one scope; a tenant-scoped sandbox, living with one tenant. The kind plus the owner is its value. The owner is an opaque scope reference or a tenant identity, and the execution environment does not interpret what the scope is.

- **形态**：属性
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **别混**：不是[执行环境权限](#ul-execution-environment-permission--执行环境权限--execution-environment-permission)的三个策略词。策略词在执行环境之外求值，翻译成一份有序的绑定层清单后才交给执行环境
- **注意**：寿命类名沿产品词「会话级沙箱」，归属字段是作用域引用，不是会话身份

### UL-environment-continuity · 连续性 · Environment Continuity

> **中**：一个执行环境**这一刻还能不能接着用**：不保证、连续（带数据身份与修订）、已丢失（带前一个身份）三选一。它由提供者在每次描述或租约时给出。它不是寿命，寿命由[绑定层](#ul-environment-binding--绑定层--environment-binding)说。
>
> **EN**: Whether an execution environment **can still be continued at this moment**: not guaranteed, continuous (with a data identity and revision), or lost (with the previous identity). The provider states it on every description or lease. It is not a lifetime. The lifetime is stated by the binding.

- **形态**：状态
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **别混**：不是[沙箱数据](#ul-sandbox-data--沙箱数据--sandbox-data)的保存承诺。连续说的是实例还接得上，不说数据会保存多久

### UL-environment-requirement · 环境要求 · Environment Requirement

> **中**：集成方为一次获取翻译出来的三样：一份**有序**的允许[绑定层](#ul-environment-binding--绑定层--environment-binding)清单、需要的设施键集合、需要确认的[隔离断言](#ul-isolation-claim--隔离断言--isolation-claim)集合。执行环境不会选清单外的层；清单内的顺序是集成方的偏好。
>
> **EN**: The three things an integrator translates for one acquisition: an **ordered** list of allowed bindings, the set of facility keys needed, and the set of isolation claims to confirm. The execution environment never selects a binding outside the list. The order inside the list is the integrator's preference.

- **形态**：属性
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **别混**：不是[目标环境](#ul-target-environment--目标环境--target-environment)。目标环境是工具声明的一项设置，说工具要什么。被求值的是[执行环境权限](#ul-execution-environment-permission--执行环境权限--execution-environment-permission)：发起协调者求出它的有效值（三个策略词之一），工具宿主把这个值与工具声明的目标环境翻译成允许清单。环境要求是翻译之后交给执行环境的结果。目标环境词条的旧出处另有说法，见 [conflicts C-68](../conflicts.md#c-68目标环境的求值结果是不是这次执行的要求)

### UL-facility-descriptor · 设施声明 · Facility Descriptor

> **中**：一种[环境设施](#ul-environment-facility--环境设施--environment-facility)的协议说明，由这种设施的拥有者发布：键、操作名单、其中哪些操作须逐操作授权。全系统一个键只有一份声明；提供者只能声明它提供已有声明的键；未登记的键取不到设施。它的身份是键，登记到撤除。
>
> **EN**: The protocol statement of one kind of environment facility, published by that facility's owner: the key, the list of operations, and which of them require per-operation authorization. One key has exactly one descriptor in the whole system. A provider can only declare keys that have a descriptor. An unregistered key yields no facility. Its identity is the key. It lives from registration to withdrawal.

- **形态**：对象
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **别混**：不是[环境设施](#ul-environment-facility--环境设施--environment-facility)。环境设施是「一个环境提供哪几种手段」那一维；设施声明是其中一种手段的协议
- **注意**：声明只提供词汇，不安装设施，也不授权操作

### UL-facility-request · 设施请求 · Facility Request

> **中**：对一个设施发起的一次操作所带的身份：请求身份、访问身份（主体加租户）、原调用、[绑定层](#ul-environment-binding--绑定层--environment-binding)，加该操作自己的参数。同一请求身份只有一种确认：完成、未找到对象、拒绝（带原因）、未知。后一次操作即使参数相同也是另一个请求。
>
> **EN**: The identity carried by one operation on a facility: the request id, the access identity (principal plus tenant), the original call, the binding, plus the operation's own parameters. One request id has exactly one confirmation: done, unresolved, rejected (with a reason), or unknown. A later operation with the same parameters is another request.

- **形态**：属性
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **注意**：完成只表示这次请求确认的那一项成功：读取完成不表示写入完成；启动被接纳不表示进程已启动

### UL-placement · 落点 · Placement

> **中**：在[环境要求](#ul-environment-requirement--环境要求--environment-requirement)的允许清单内选中的那一个绑定层与提供者。它不授设施也不授资源；解析落点与[获取](#ul-environment-acquisition--获取--environment-acquisition)不是一个原子动作，获取时重新核对。
>
> **EN**: The binding and provider selected inside the allowed list of an environment requirement. It grants neither facilities nor resources. Resolving a placement and acquiring are not one atomic action. Acquisition checks again.

- **形态**：属性
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **别混**：不是[执行环境](#ul-execution-environment--执行环境--execution-environment)本身。落点是选择结果；执行环境是选中后实际在跑的那一个

### UL-environment-acquisition · 获取 · Environment Acquisition

> **中**：集成方按一个[落点](#ul-placement--落点--placement)向执行环境要一份[租约](#ul-environment-lease--租约--environment-lease)的那一次事务。它以集成方给的幂等键识别：同键重复请求返回同一状态，不重新分配。它从落点成立起，经提供者临时回执、执行环境核验、签发[采用记录](#ul-environment-adoption--采用记录--environment-adoption)，到释放确认为止；状态归集成方的耐久账本保存。
>
> **EN**: The transaction in which an integrator asks the execution environment for a lease at one placement. It is identified by the idempotency key the integrator supplies: a repeated request with the same key returns the same state and allocates nothing new. It runs from the placement, through the provider's provisional receipt, the execution environment's verification and the issue of an adoption record, to confirmed release. Its state is kept in the caller's durable ledger.

- **形态**：对象
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **注意**：提供者回执是临时的，核验通过才交付；核验失败尝试释放，释放待处置则保留在原提供者登记上

### UL-environment-adoption · 采用记录 · Environment Adoption

> **中**：执行环境在一次[获取](#ul-environment-acquisition--获取--environment-acquisition)核验通过后签发的那份记录：落点、提供者名与代、实例身份与代、[连续性](#ul-environment-continuity--连续性--environment-continuity)、提供者证据。它由集成方随自己的准备记录持久保存。提供者证据不是提供者自签的权限。
>
> **EN**: The record the execution environment issues after one acquisition passes verification: the placement, the provider's name and generation, the instance identity and generation, the continuity, and the provider's evidence. The integrator persists it with its own preparation record. The provider's evidence is not a permission the provider signed for itself.

- **形态**：属性
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **别混**：不是[租约](#ul-environment-lease--租约--environment-lease)。租约是活的使用入口；采用记录是可以持久保存的事实

### UL-environment-lease · 租约 · Environment Lease

> **中**：一次[获取](#ul-environment-acquisition--获取--environment-acquisition)交给集成方的使用入口：只暴露[环境要求](#ul-environment-requirement--环境要求--environment-requirement)里的设施键，每次操作先过[设施守卫](#ul-facility-guard--设施守卫--facility-guard)；带实例身份与代、连续性；失效可观察。释放只对本次获取，结果是已释放，或待处置并列出未停的[受管资源](#ul-managed-resource--受管资源--managed-resource)。它的身份是获取加实例代。
>
> **EN**: The usage entry one acquisition hands to the integrator: it exposes only the facility keys in the environment requirement, every operation passes the facility guard first, it carries the instance identity and generation and the continuity, and invalidation is observable. Release applies to this acquisition only and ends as released, or as pending with the managed resources not yet stopped. Its identity is the acquisition plus the instance generation.

- **形态**：对象
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **注意**：丢掉引用不是释放；共享环境不因一次释放而销毁

### UL-managed-resource · 受管资源 · Managed Resource

> **中**：执行环境里**可能跨进程寿命存活**、因此要在集成方耐久账本里登记的东西：一个进程、一条终端、一个文件批次。它的值是键、提供者与一份 JSON 引用；引用用于恢复时认回，不是活句柄或裸进程号。它从计划、许可、（接续）、运行到已停，已停分确认与未确认，未确认不写成已停。
>
> **EN**: Something inside an execution environment that **may outlive the process** and is therefore recorded in the caller's durable ledger: a process, a terminal, a file batch. Its value is a key, the provider, and a JSON reference. The reference is for recognition during recovery. It is not a live handle or a bare process id. It moves from planned, permitted, optionally adopted, running, to stopped. Stopped is either confirmed or unconfirmed, and unconfirmed is never written as stopped.

- **形态**：对象
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **别混**：单项文件操作不是受管资源；批次是

### UL-resource-ledger · 资源账本 · Resource Ledger

> **中**：执行环境向集成方要的一项耐久承诺：每个[受管资源](#ul-managed-resource--受管资源--managed-resource)先计划、再取得许可，许可确认之后才发出首个外部效果；停止分别确认；账本关闭后不再发新许可。终局与许可写在同一耐久顺序里。账本由集成方实现，执行环境只调用。
>
> **EN**: A durable commitment the execution environment requires from the integrator: every managed resource is planned, then permitted, and the first external effect is issued only after the permit is confirmed. Stops are confirmed separately. A closed ledger issues no new permit. Finality and permits are written in the same durable order. The integrator implements the ledger. The execution environment only calls it.

- **形态**：规则
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **注意**：独立调用者可以提供非耐久替身，后果自负；账本关闭不撤销已经发生的效果

### UL-facility-guard · 设施守卫 · Facility Guard

> **中**：执行环境向集成方要的逐操作授权：每次须授权的设施操作发出前，先问「这次操作现在还允许吗」，答案是允许、不允许或不可用。沙箱里的程序要连一个[出网去处](#ul-egress-destination--出网去处--egress-destination)，也是一次这样的操作。守卫由集成方按当前授权实现；执行环境不知道依据，只按答案放行或拒绝。
>
> **EN**: The per-operation authorization the execution environment requires from the integrator: before every guarded facility operation is issued, it asks whether this operation is still allowed now, and gets authorized, not authorized, or unavailable. A program in a sandbox that wants to reach an egress destination is such an operation too. The integrator implements the guard from current authorization. The execution environment does not know the basis and only passes or rejects by the answer.

- **形态**：规则
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **别混**：不是动作准入。准入在发起前判一次动作准不准；守卫在每次设施操作时再判一次

### UL-egress-destination · 出网去处 · Egress Destination

> **中**：[沙箱](#ul-sandbox--沙箱--sandbox)里的程序要连的一个地方：一个主机名或地址，加一个端口，写法归一之后逐字可比。同一主机的两个端口是两个去处；一个主机名的子域名是另一个去处。它不含网址的路径、参数与内容。
>
> **EN**: One place a program in a sandbox wants to connect to: one host name or address and one port, compared literally after its spelling is normalized. Two ports of one host are two destinations, and a subdomain is another destination. It holds no path, parameter or content of a request.

- **形态**：属性
- **出处**：[执行环境：命令能连到哪里](../../product/execution-environments/design.md#命令能连到哪里)（rev 12）
- **别混**：不是[投递去处](interaction-and-dispatch.md#ul-delivery-destination--投递去处--delivery-destination)，那是通知送到哪；不是[秘密去处](interaction-and-dispatch.md#ul-secret-destination--秘密去处--secret-destination)，那是一个秘密值能用在哪
- **注意**：去处放行，不等于传过去的内容放行

### UL-egress-proxy · 出网代理 · Egress Proxy

> **中**：[沙箱](#ul-sandbox--沙箱--sandbox)通往外面的唯一一个口。沙箱里的每个连接都从它走；没有答过通的[出网去处](#ul-egress-destination--出网去处--egress-destination)，它先把连接停住去问，答了通才放；通之前先记下。它只照答复开门关门，不知道为什么许、为什么不许。
>
> **EN**: The only way out of a sandbox. Every connection from the sandbox goes through it. For a destination nobody has opened yet, it holds the connection, asks, and lets it through only when the answer is open. It writes the connection down before it passes. It opens and shuts by the answer and does not know the reason.

- **形态**：对象
- **出处**：[执行环境：命令能连到哪里](../../product/execution-environments/design.md#命令能连到哪里)（rev 12）
- **别混**：不是用户自己电脑上的代理软件；沙箱连不到那一个
- **注意**：它不解开加密的连接，看得到去哪，看不到传了什么

### UL-confinement-report · 隔离回执 · Confinement Report

> **中**：一次在[沙箱](#ul-sandbox--沙箱--sandbox)里的执行，结果里附的一份说明：连到过哪些[去处](#ul-egress-destination--出网去处--egress-destination)，拦了哪些、为什么、可以怎样做，系统拒绝过哪些路径。看不全的那一项写明看不全。
>
> **EN**: What the result of one confined execution says about its confinement: which destinations it reached, which were refused and why and what can be done, and which paths the system refused. A part that could not be fully observed says so.

- **形态**：属性
- **出处**：[执行环境：命令能连到哪里](../../product/execution-environments/design.md#命令能连到哪里)（rev 12）
- **别混**：不是命令自己的输出；命令报的错常常看不出是沙箱拦的

### UL-recovery-authority · 恢复授权 · Recovery Authority

> **中**：集成方的维护拥有者签发、独立于用户访问的那份授权，用来在作用域释放或故障后停止、认回、结算该作用域的[受管资源](#ul-managed-resource--受管资源--managed-resource)。它不能用来获取环境或发起新执行。用户撤权或退出不阻断系统凭它回收。它是不可序列化的原对象。
>
> **EN**: The authority the integrator's maintenance owner issues, independent of user access, to stop, recognise and settle the managed resources of a scope after the scope is released or after a failure. It cannot be used to acquire an environment or to start new execution. A user's revocation or departure does not block recovery under it. It is a non-serializable original object.

- **形态**：属性
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **注意**：作用域级释放由应用装配层的协调者以维护者身份、凭恢复授权发起，不由执行环境从任何逻辑状态推断作用域已结束

### UL-isolation-claim · 隔离断言 · Isolation Claim

> **中**：一个提供者声明自己能确认的隔离种类：进程隔离、文件系统根、无网络、受限 JS 等，集合开放，由拥有者增补。[环境要求](#ul-environment-requirement--环境要求--environment-requirement)点名要确认哪些；提供者确认不了的，这次获取拒绝，不写成已隔离。
>
> **EN**: A kind of isolation a provider declares it can confirm: process isolation, filesystem root, no network, restricted JS, and so on. The set is open and owners extend it. An environment requirement names which ones to confirm. If the provider cannot confirm one, the acquisition is rejected and is never written as isolated.

- **形态**：属性
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **别混**：不是[沙箱实现](#ul-sandbox-implementation--沙箱实现--sandbox-implementation)。名称本身不证明隔离

### UL-environment-provider · 环境提供者 · Environment Provider

> **中**：向执行环境登记、实际造出并掌管环境实例的那一方：宿主机提供者或某种[沙箱实现](#ul-sandbox-implementation--沙箱实现--sandbox-implementation)。它声明自己支持的[绑定层](#ul-environment-binding--绑定层--environment-binding)、[连续性](#ul-environment-continuity--连续性--environment-continuity)、设施键与[隔离断言](#ul-isolation-claim--隔离断言--isolation-claim)；它描述、获取、恢复、退役。它的身份是名加代；退役先拒新租约再排空，清理未完或耐久责任无人承接时不报完成。
>
> **EN**: The party that registers with the execution environment and actually creates and controls environment instances: the host-machine provider or one sandbox implementation. It declares the bindings, continuity, facility keys and isolation claims it supports. It describes, acquires, recovers and retires. Its identity is a name plus a generation. Retirement first refuses new leases and then drains, and it never reports completion while cleanup is unfinished or durable responsibility has no taker.

- **形态**：对象
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **别混**：不是 Cordis 服务提供者。它是向本域登记表登记的一方；沙箱实现是它的一种

### UL-platform-backend · 平台后端 · Platform Backend

> **中**：[环境提供者](#ul-environment-provider--环境提供者--environment-provider)内部，在一种操作系统上兑现一种[设施](#ul-environment-facility--环境设施--environment-facility)的那份平台手段。它答三件事：这个系统上每样动作怎样做；这个[落点](#ul-placement--落点--placement)做不做得到；做的时候出了哪一种已知的错。它的身份是设施加操作系统。同一种设施的各个平台后端守同一份契约，提供者在所在的系统上只用其中一个；所在的系统没有平台后端时，这种设施不提供。
>
> **EN**: The part inside an environment provider that carries out one facility on one operating system. It answers three questions: how each action is done on this system, whether this placement can do it, and which known error occurred. Its identity is the facility plus the operating system. All platform backends of one facility keep the same contract, and a provider uses only the one for the system it runs on. When there is none for that system, the facility is not offered.

- **形态**：对象
- **出处**：[执行环境：浏览器设施](../../product/execution-environments/design.md#浏览器设施) · [图形界面设施](../../product/execution-environments/design.md#图形界面设施)（rev 12）
- **别混**：不是[环境提供者](#ul-environment-provider--环境提供者--environment-provider)。提供者向登记表登记，出现在落点里；平台后端不登记，也不出现在落点里，使用设施的一方不知道有几个。它也不定策略：什么算撞上、另存留多久、答哪个词，各平台共用一份
- **注意**：在执行环境的正文里简称「后端」；别处的「后端」（存储后端、与界面相对的服务端）不是它

### UL-file-batch · 文件批次 · File Batch

> **中**：文件设施里一次多路径写入：全批预检每个目标，暂存后逐路径发布，每个路径有自己的发布收据；暂存不是提交，收据丢失即未知并停止后续发布。它是一个[受管资源](#ul-managed-resource--受管资源--managed-resource)，身份是批次编号加代；恢复时只读原清单、目标与收据，识别为完整、部分、中断、冲突或待确认，不续发布也不回滚。
>
> **EN**: One multi-path write in the file facility: every target is pre-checked for the whole batch, then staged and published path by path, each path with its own publication receipt. Staging is not commit. A lost receipt means unknown and stops further publication. It is a managed resource whose identity is the batch id plus a generation. Recovery only reads the original manifest, the targets and the receipts, and recognises the batch as complete, partial, interrupted, conflicting or pending. It neither resumes publication nor rolls back.

- **形态**：对象
- **出处**：[执行环境：环境、落点与资源的概念](../../product/execution-environments/design.md#环境落点与资源的概念)（rev 12）
- **注意**：不承诺多路径原子提交或外部读写隔离；当前字节与暂存一致不等于有收据

### UL-session-working-directory · 会话工作目录 · Session Working Directory

> **中**：一个[会话](agent-runtime-loop.md#ul-session--会话--session)在当前这一步里，文件与命令类工具默认使用的目录。它在每一步开始之前由会话当时的选择与对所选实例的核验得出，一步之内不变：会话附着了[工作区](scope-and-resolution.md#ul-workspace--工作区--workspace)且所选[实例](scope-and-resolution.md#ul-workspace-instance--工作区实例--workspace-instance)可用时，是实例的根目录；没有附着工作区时，是部署给出的默认目录；附着了但实例不可用或租户失去参与资格时，没有目录，依赖它的动作明确失败。会话更换工作区之后，它从下一步起变化，已经发出的动作留在原目录。

> **EN**: The directory that file and command tools of one session use by default during the current step. Before each step, the system derives it from the session's selection at that time and from the verification of the selected instance. It does not change during the step. When the session has attached a workspace and the selected instance is available, it is the root directory of the instance. When the session has not attached a workspace, it is the default directory of the deployment. When the session has attached a workspace but the instance is unavailable or the tenant no longer has the participation right, there is no directory, and an action that depends on it fails explicitly. After the session changes its workspace, the directory changes from the next step, and actions already issued stay in the earlier directory.

- **形态**：视图
- **出处**：[工作区：J-WS06](../../product/workspaces/design.md#j-ws06-更换选择或显式采用新的来源)（rev 14）
- **别混**：不是[落点](#ul-placement--落点--placement)。落点回答一次执行落在哪个环境，本词回答这个会话的工具默认在哪个目录。知道目录不构成许可。也不是留着的终端当前所在的目录：那个目录随终端里的命令变。

### UL-files-scope · 文件范围 · Files Scope

> **中**：一次工具调用的文件请求读可以到哪、写可以到哪：一个读的根，一个写的根，缺哪一侧，哪一侧不限。它在每一步开始之前随[会话工作目录](#ul-session-working-directory--会话工作目录--session-working-directory)一起得出，一步之内不变；调用受理时照这一步的那一份钉住，之后不变。附着了[工作区](scope-and-resolution.md#ul-workspace--工作区--workspace)的会话里，它由所选[实例](scope-and-resolution.md#ul-workspace-instance--工作区实例--workspace-instance)的范围与用户为「工作区之外的文件」配的那一档算出；没有附着工作区的会话里，读与写都不限。

> **EN**: Where the file requests of one tool call may read and where they may write: one root for reading and one root for writing. A side with no root is not limited. Before each step, the system derives it together with the session working directory, and it does not change during the step. When a call is accepted, the system pins the value of that step to the call. It does not change afterwards. In a session with an attached workspace, the system computes it from the range of the selected instance and from the level that the user set for files outside the workspace. In a session without a workspace, it limits neither reading nor writing.

- **形态**：属性
- **出处**：[工作区：J-WS06](../../product/workspaces/design.md#j-ws06-更换选择或显式采用新的来源)（rev 14）
- **别混**：不是[会话工作目录](#ul-session-working-directory--会话工作目录--session-working-directory)。会话工作目录回答工具默认在哪个目录干活，本词回答文件请求能碰到哪里；一个会话可以在工作区里干活而被许可读别处。也不是隔离：文件工具的请求由围栏照它执行；命令在启动之前照它核明着写出的路径，关在[沙箱](#ul-sandbox--沙箱--sandbox)里时由操作系统照它关住，直接在宿主机上跑时程序自己去读写的地方它管不到。

### UL-session-base · 会话据点 · Session Base

> **中**：一个[账号](subjects-and-ownership.md#ul-account--账号--account)的[会话](agent-runtime-loop.md#ul-session--会话--session)、
> [会话日志](record-and-context.md#ul-session-log--会话日志--session-log)、等着他答的[决策卡片](interaction-and-dispatch.md#ul-decision-card--决策卡片--decision-card)，
> 以及跑他那些[运行](agent-runtime-loop.md#ul-run--运行--run)的
> [agent runtime](agent-runtime-loop.md#ul-agent-runtime--agent-runtime--agent-runtime)，**实际所在的那一处**。
> 身份是**（哪一处 · 哪个[治理中心](#ul-governance-center--治理中心--governance-center) · 哪个账号）**这一组合；
> 「一处」是位置概念，**命令行交付形态把它落成一台机器**。
> **它不是一个进程**——「此刻有没有一个进程在服务它」与「它在不在」是两件事；
> 它也**不随任何一次使用生灭**，**没人开着屏的时候照常发生事**。**治理事实不在它里面**：
> 据点上可以留一份用于呈现的副本，**那份副本不作准入依据**。
>
> **EN**: The one place where an account's sessions, session logs, decision cards awaiting
> their answer, and the agent runtimes running their runs **actually reside**. Its identity
> is the combination **(which place · which governance center · which account)**; "place" is
> a locational notion, which **the command-line delivery form realises as one machine**. **It is
> not a process** — whether some process is serving it at this moment is a different
> question from whether it exists — it does not come and go with any single use, and
> **things keep happening there while nobody has a screen open**.
> **Governance facts are not in it**: a copy may be kept there for display, but **that copy
> admits nothing**.

- **形态**：对象
- **出处**：[PF-016 §4 会话据点](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#会话据点) ·
  [§5.2](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#52-一个账号在一处怎么被装起来) ·
  [§5.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#56-哪些东西在中心一侧哪些在据点一侧) ·
  [§6.16](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#616-没人开着屏这一处照常发生事)（rev 13）
- **⚠️ 别混**：**不是[宿主机](#ul-host-machine--宿主机--host-machine)。**
  本交付形态下两者**恰好是同一台机器**，但**回答的问题不同**：
  宿主机回答「一次[工具执行](execution-and-outcome.md#ul-tool-execution--工具执行--tool-execution)的作用**落在哪**」，
  **每次执行现算**；据点回答「这些会话的事实**存在哪**」，**不现算**
- **注意**：身份里**有意不带**[登录状态](subjects-and-ownership.md#ul-login-state--登录状态--login-state)与[租户](subjects-and-ownership.md#ul-tenant--租户--tenant)——
  同一个账号在这台机器上登录两次，看到的是**同一批会话**；一个账号的多个租户身份**共用这一份据点**，
  [租户之间的隔离照 PF-001 在里面成立](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-001-identity-scope-and-agent-constraints/design.md#64-隔离)

### UL-governance-center · 治理中心 · Governance Center

> **中**：[账号](subjects-and-ownership.md#ul-account--账号--account)、[组织](subjects-and-ownership.md#ul-organization--组织--organization)、
> [租户](subjects-and-ownership.md#ul-tenant--租户--tenant)与[成员资格效力](subjects-and-ownership.md#ul-membership-standing--成员资格效力--membership-standing)、
> [租户角色](subjects-and-ownership.md#ul-tenant-role--租户角色--tenant-role)、[邀约](subjects-and-ownership.md#ul-offer--邀约--offer)，
> 以及挂在组织层与租户层的那些[范围化对象](scope-and-resolution.md#ul-scoped-object--范围化对象--scoped-object)，
> 以及租户—工作区关系等治理事实**所在的那一处，独立于任何人的机器**。**一次部署就是一个治理中心；它的身份不是它的地址**——
> 地址只是够到它的方式，可以变——
> [登录标识「部署内唯一」](subjects-and-ownership.md#ul-login-identifier--登录标识--login-identifier)里的那个「部署」就是它，
> **两个治理中心上的同名标识是两个账号，互不相通**。**它不知道任何会话**；
> 而「这个租户此刻算不算数」「这一层配的是什么值」**只有它答得准**，
> 别处的副本**只能用来显示，不作现读判定的依据**。
>
> **EN**: The one place, independent of anybody's machine, where accounts, organizations,
> tenants and their membership standing, tenant roles, offers, and the scoped objects held
> at the organization and tenant layers, together with governance facts such as tenant–workspace relations, **reside**. **One deployment is one governance
> center; its identity is not its address** — the address is merely how it is reached and
> may change. It is the "deployment" in which a login identifier is unique, so **the same
> identifier on two governance centers denotes two accounts** with nothing in common.
> **It knows of no session**; and for "does this tenant count right now" and "what value is
> configured at this layer" **only it answers authoritatively** — copies held elsewhere may
> be displayed but **never serve as the basis for a live check**.

- **形态**：对象
- **出处**：[PF-016 §4 治理中心](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#治理中心) ·
  [§5.1](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#51-三处地方各自拥有什么) ·
  [§5.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#56-哪些东西在中心一侧哪些在据点一侧)（rev 13）
- **⚠️ 别混**：**不是[会话据点](#ul-session-base--会话据点--session-base)。**
  中心拥有治理事实，据点拥有会话事实；工作区实例独立于会话并可跨租户共用，不因物理位置在据点机器上而成为会话私有内容。
- **注意**：本版承诺的部署形态只有「一个组织统一部署一个中心」；
  [个人自托管一个中心不是产品形态](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#二目标与非目标)，
  研发用的夹具不在这个词的承诺范围里——**但夹具起来的那个仍然是一个治理中心**，所指不变

### UL-deployment-key · 部署密钥 · Deployment Key

> **中**：只有这一次[治理中心](#ul-governance-center--治理中心--governance-center)部署持有的一套秘密，
> 用来让「只有这个中心自己能说出的话」不可伪造。由[运维者](subjects-and-ownership.md#ul-deployment-operator--运维者--deployment-operator)
> 在立中心时生成一次、放在中心的数据之外自己保管，**中心永不显示它**；缺了或不完整，中心不起来。
> **它不加密任何东西**，所以换掉它什么都不丢。
>
> **EN**: The one set of secrets held only by this governance-center deployment, used to make
> "things only this center itself can say" unforgeable. The deployment operator generates it
> once when standing the center up and keeps it outside the center's data; **the center never
> shows it**; missing or incomplete, the center does not start. **It encrypts nothing**, so
> replacing it loses nothing.

- **形态**：属性
- **出处**：[PF-017 §4 部署密钥](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#部署密钥) ·
  [§6.11](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#611-部署密钥运维者生成一次自己保管中心永不显示它)（rev 8）
- **⚠️ 别混**：不是账号的凭据、不是[模型凭据](capabilities-and-composition.md#ul-model-credential--模型凭据--model-credential)、
  不是[登录状态](subjects-and-ownership.md#ul-login-state--登录状态--login-state)——那三样各归各的拥有者。
  也不是[治理中心标识](#ul-governance-center-identifier--治理中心标识--governance-center-identifier)：一个是秘密、可换，一个是名字、不换
- **注意**：它具体给哪几句话背书归技术设计；本条以技术侧采用需要部署级秘密的路为前提
  （[PF-017 decisions §二](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md)），改路则复核

### UL-governance-center-identifier · 治理中心标识 · Governance Center Identifier

> **中**：一个[治理中心](#ul-governance-center--治理中心--governance-center)用来指认自己的那个名字：
> 第一次启动成功那一刻由中心自己定下、此后不变、跟着它的数据走、对任何够得到中心的人**在登录之前就可读**。
> **不是地址，不是秘密**；两个地址后面是不是同一个中心，比的就是它——相同是搬家，不同是另一个中心。
> 正文简称「中心标识」。
>
> **EN**: The name a governance center uses to identify itself: fixed by the center at its first
> successful start, never changing, travelling with its data, and **readable before login** by
> anyone who can reach the center. **Neither an address nor a secret**; whether two addresses lead
> to the same center is decided by comparing it — the same means the center moved, different means
> another center. Product text shortens it to "center identifier".

- **形态**：属性
- **出处**：[PF-017 §4 中心标识](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#中心标识) ·
  [§6.12](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#612-同一个中心换了地址还是它另一个中心必须被认出来)（rev 8）
- **注意**：首次启动成功后，正常重启、操作系统崩溃与断电都保留已确定的标识；灾备从同一份数据恢复仍是原中心，从零重立才是另一个中心（[§6.12](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#612-同一个中心换了地址还是它另一个中心必须被认出来)，rev 7）。
- **⚠️ 别混**：不是地址（地址可变，它不变）；不是[部署密钥](#ul-deployment-key--部署密钥--deployment-key)；
  与[登录标识](subjects-and-ownership.md#ul-login-identifier--登录标识--login-identifier)同一取名模式，所指不同——一个指认中心，一个指认账号
- **注意**：它只管「是不是同一个」，不证明「真的是它」——防冒充归传输那一层
  （[PF-017 §8](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#八边界与依赖)）；
  同一份数据被拷贝后两处同时活着，它分不出，那是运维错误（[§6.12](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#612-同一个中心换了地址还是它另一个中心必须被认出来)）

### UL-deployment-parameter · 部署参数 · Deployment Parameter

> **中**：产品正文写着「按部署配置」、对整个[治理中心](#ul-governance-center--治理中心--governance-center)上所有人一律生效、
> 且不属于任何组织或租户的那些值的**统称**。每一项各归定义它的 topic（本版五项：未激活记录的留存期限；
> 加入组织的邀请与隶属请求、待确认的复制通知与分享邀请各自的默认时长）；每一项由
> [运维者](subjects-and-ownership.md#ul-deployment-operator--运维者--deployment-operator)给值、中心启动时读、缺一不可、不出厂默认；
> 改了只影响此后的判定——**唯一例外是邀约类业务动作**：一份邀约的时效在发出那一刻定下（填了用填的，没填用那一刻的默认值），此后不随参数变。
> **它不是[范围化对象](scope-and-resolution.md#ul-scoped-object--范围化对象--scoped-object)**，不挂在任何一层、不参与求值。
>
> **EN**: The collective name for the values the product text marks "configured per deployment":
> in force for everyone on a governance center and belonging to no organization or tenant. Each
> item is owned by the topic that defines it (five in this version: the retention period of
> unactivated records, and the default periods of organization invitations, affiliation requests,
> pending copy notices and sharing invitations); each is set by the deployment operator, read at
> start, required with no factory default, and a change affects only later judgements — with one
> exception: an offer's validity period is fixed at the moment it is issued (the issuer's own value
> if given, otherwise that moment's default) and does not follow later parameter changes.
> **Not a scoped object** — it hangs on no layer and takes no part in evaluation.

- **形态**：总称
- **出处**：[PF-017 §4 部署参数](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#部署参数) ·
  [§6.15](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#615-部署参数由运维者给值起动时读缺一不可)（rev 8）
- **⚠️ 别混**：不是范围化对象，也不是[设置](capabilities-and-composition.md#ul-asset--资产--asset)——设置挂在层上、按范围求值，它对全中心一律生效
- **注意**：「统称」不是一张表——每一项各自有值、各归自己的 topic；本 topic 只说谁给、何时生效、改了怎么算

### UL-credential-custodian · 凭据保管方 · Credential Custodian

> **中**：**拿着凭据本体——那个秘密的值——的那一方。**凭据在别处只以引用或「配没配」出现，
> 要值只能向它取；**它只按条件交出**：值只交给凭着这把凭据所属的那个[租户](subjects-and-ownership.md#ul-tenant--租户--tenant)
> 或那份[持有](circulation-and-entitlement.md#ul-asset-holding--资产持有--asset-holding)来取的一方，
> **条件不成立就不交，不拿别的租户、别的范围那一把顶上**。本体落在它之外的任何持久介质上，**只以加密形式存在**。
> **它只保管，不决定配哪一把**：配上、换一把、解绑，都不经它判。
>
> **EN**: **The party that holds a credential's body — the secret value itself.** Everywhere else a
> credential appears only as a reference or as whether one is configured; the value can be obtained
> from the custodian alone, and **it hands the value over only on conditions**: only to a caller asking
> on behalf of the tenant or the holding the credential belongs to — **when the conditions fail it hands
> nothing over, never substituting another tenant's or another scope's credential**. Wherever the value
> rests on durable storage outside the custodian, **it rests encrypted**. **It keeps credentials; it does
> not decide which one is configured** — setting, replacing or unbinding one is not its call.

- **形态**：属性
- **出处**：[现行词义](../index.md)（依据 D-063 R-1，定义由 PM 起草）
- **⚠️ 别混**：**不是[模型凭据](capabilities-and-composition.md#ul-model-credential--模型凭据--model-credential)，
  也不是 [MCP 凭据](capabilities-and-composition.md#ul-mcp-credential--mcp-凭据--mcp-credential)**——
  那两样说的是「配的是哪一把」，是持有上的一项设置值；这一条说的是**那一把的值放在谁手里、谁取得到**
- **注意 ①**：**本版只有[会话据点](#ul-session-base--会话据点--session-base)这一侧有它**：每个据点一份，
  保管这个据点上各租户模型凭据的副本——[离线时用的就是手上这份](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#620-每台机器上只有自己那一把凭据)——
  和经 OAuth 取得的 MCP 凭据；中心那一侧的保管不在本版（`capability.credential-custodian` v2）
- **注意 ②**：**它不判这把凭据在上游还算不算数**——据点上的副本是写下时的那一把，
  中心上换过、撤过，要等这台机器再连上中心、重写副本才知道
- **注意 ③**：**加密挡的是没有密钥的拷贝与备份，以及另一个据点**；同一台机器上以同一个操作系统身份跑、
  密钥与密文都够得着的进程，它不挡——[宿主机那一层不隔离](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#64-一台机器上账号之间互不可见但宿主机那一层不隔离)

### UL-subprocess-environment-allowlist · 子进程环境变量名单 · Subprocess Environment Allowlist

> **中**：从父进程环境里向子进程传递变量时，允许传递的变量名集合。只传集合内且父进程实际具有的变量，不自动继承集合外的变量；名单不赋予读取凭据或落到宿主机的权限。
>
> **EN**: The set of variable names allowed to pass from a parent process environment to a child. Only listed variables actually present in the parent are copied; unlisted variables are never inherited automatically. The list grants neither credential access nor permission to run on the host.

- **形态**：规则
- **出处**：[PF-005 §6.10](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-005-execution-environments-and-sandboxes/design.md#610-hooks-子进程与环境变量传递)（rev 9）
- **别混**：不是凭据配置；不同消费者可各配一份名单，名单的含义相同。

### UL-package-source · Skill 包来源 · Skill Package Source

> **中**：**按内容摘要交出 [Skill 包](capabilities-and-composition.md#ul-skill-package--skill-包--skill-package)字节的那一方。**
> 给它一个包的位置，它给出这个包的 [Skill 包快照](capabilities-and-composition.md#ul-package-snapshot--skill-包快照--skill-package-snapshot)。
> 给它一个内容摘要和一个包内路径，它交出那个条目的字节。
> 云端的内容存储与本机的工作区目录都可以担任它。
> **它只交字节**：用哪一层的哪一份包、谁可以读，都不由它判定。
>
> **EN**: **The party that hands over the bytes of a Skill package by content digest.** Given the
> location of a package, it gives the package snapshot of that package. Given a content digest and
> a path inside the package, it hands over the bytes of that entry. A cloud content store and a
> local workspace directory can each take this role. **It only hands over bytes**: it does not
> decide which package from which layer to use, or who may read it.

- **形态**：属性
- **出处**：缺产品原文。[Skill 产品页 J-SK01](../../product/skills/design.md#j-sk01-将合法方法来源交给消费者)（rev 13）只要求来源不可读时报告具体失败，不当作空方法。按内容摘要交字节的这一方来自 Skill 与 MCP 领域的候选技术设计，那不是本词表的合法出处。出处缺口由产品负责人闭合：在 Skill 产品页写出它，或裁定它只是技术概念并在[现行词义](../index.md#现行词义)记下裁决
- **⚠️ 别混 ①**：**不是[资产来源](circulation-and-entitlement.md#ul-asset-origin--资产来源--asset-origin)**（official 还是 customized），
  **也不是[来源层](scope-and-resolution.md#ul-source-layer--来源层--source-layer)**。用哪一层的哪一份，由资产求值与装配决定；Skill 包来源只按给定的内容摘要交出字节
- **别混 ②**：产品正文说方法「来源」时，指的是方法从哪个工作区、哪种格式、哪一层来，是给人看的出处，不是这一方。**正文裸写「来源」不指它**
- **注意**：资产这一侧给已发布版本的读取入口是[包的读口](capabilities-and-composition.md#ul-package-reader--包的读口--package-reader)。Skill 包来源是 Skill 这一侧声明的需要。已发布版本由包的读口经适配担任 Skill 包来源，工作区目录由本机目录担任

### UL-human-seat · 人的座位 · Human Seat

> **中**：一台机器上只有一份、由坐在它前面的人使用的那些东西的总称：鼠标指针、键盘焦点与输入法、系统剪贴板、哪个应用在前台与人看得见的窗口的叠放、系统的应用列表与切换，以及人此刻正在用的窗口：前台应用里有键盘焦点的那一个，与人刚操作过、还没停手够久的那几个。agent 的动作不改变其中任何一样，叫不占座；改变了任何一样，哪怕立刻复原，也叫占座。
>
> **EN**: The collective name for what exists once on a machine and belongs to the person who sits at it: the mouse pointer, the keyboard focus and input method, the system clipboard, which application is frontmost and how the windows the person can see are stacked, the system's list of applications and its switcher, and the windows the person is using at this moment: the one with the keyboard focus in the frontmost application, and those the person touched a moment ago. An agent action that changes none of them does not take the seat. An action that changes any of them takes the seat, even when it is put back at once.

- **形态**：总称
- **出处**：[执行环境：人的座位与各自的键鼠](../../product/execution-environments/design.md#人的座位与各自的键鼠)（rev 12）
- **别混**：不是[落点](#ul-placement--落点--placement)。落点说一个动作跑在哪个环境里；人的座位说那台机器上哪些东西归人。占不占座也不是 agent 等不等一次工具调用：那是工具执行的前台与后台。也不是[形座位](interaction-and-dispatch.md#ul-figure-seat--形座位--figure-seat)，那是界面里给 Agent 形留的位置
- **注意 ①**：磁盘上的文件、网站服务端的记录不在其中。它们常常正是任务要改的对象，人与 agent 都会碰到
- **注意 ②**：人自己请出来的窗口不算占座：标签或窗口归人时由人这一侧的动作显示的那个窗口，是人在用自己的座位
- **注意 ③**：人开着但此刻没在用的应用，经人允许后 agent 可以操作
- **注意 ④**：起动一个经人允许的应用使应用列表多出一项，agent 新开的窗口排在人看得见的窗口全部后面，都不算占座；盖住了人看得见的任何一扇窗就算
- **弃用**：~~「前台模式」「后台模式」~~。说占座、不占座。~~「首试」~~：做法不分头一回与用惯了的，每一步都盯着座位，碰到就停用。~~「座位借用」「借座位」~~：座位不借；人与每个 agent 各用各的键盘和鼠标

### UL-window-holder · 窗口归属 · Window Holder

> **中**：图形界面设施里一个应用窗口此刻归谁：一个会话，或人。任一时刻至多归一方，没人拿着时谁也不归。归一个会话时，别的会话可以看，不能动它。归人只指人接手了它，或 agent 把它交给了人；归人时，agent 对它的看与动都被拒绝。
>
> **EN**: Who holds one application window in the graphical-interface facility at this moment: a session or the person. At most one of them holds it at any time, and it may be held by nobody. While a session holds it, other sessions can look at it and cannot act on it. The person holds it only after taking it over or after the agent handed it over. While the person holds it, the agent can neither look at it nor act on it.

- **形态**：属性
- **出处**：[执行环境：图形界面设施](../../product/execution-environments/design.md#图形界面设施)（rev 12）
- **注意 ①**：人正在用一个窗口，不等于它归人：那时 agent 不拿也不动它，可以看
- **注意 ②**：归一个会话，说的是归它的[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)，接续交接不改变它
- **别混**：不是[标签归属](#ul-tab-holder--标签归属--tab-holder)，那说的是 agent 自己浏览器里的标签；人归着标签时 agent 只是不能操作，窗口归人时连看也不行

### UL-graphical-interface-facility · 图形界面设施 · Graphical-Interface Facility

> **中**：让一次调用读取和操作这台机器上真实应用的窗口的那一种[环境设施](#ul-environment-facility--环境设施--environment-facility)。它操作的是人的登录会话里的应用，用的是人已经登录的账号。它的键是 `desktop`。
>
> **EN**: The environment facility that lets one call read and operate the windows of real applications on this machine. It works in the person's login session and with the accounts the person is signed in to. Its key is `desktop`.

- **形态**：属性
- **出处**：[执行环境：图形界面设施](../../product/execution-environments/design.md#图形界面设施)（rev 12）
- **别混**：不是工具 `Computer`，工具是 agent 调用它的入口；也不是桌面客户端，那是人用本系统的界面
- **弃用**：~~「桌面操作」~~


### UL-agent-display · agent 屏 · Agent Display

> **中**：在人的登录会话里为 agent 多接的一块虚拟显示器，放 agent 正在用、又没有窗口露在人的屏幕上的应用，几个 agent 合用一块。有 agent 用到时才有，都用完了就撤。它不另有一份指针、键盘焦点与剪贴板，所以窗口在上面不等于不占[座](#ul-human-seat--人的座位--human-seat)。它由这台机器确定。
>
> **EN**: An extra virtual monitor attached to the person's login session for the agents. It holds the applications that agents are using and that show no window on the person's displays, and several agents share the one. It exists while an agent needs it. It has no pointer, keyboard focus or clipboard of its own, so a window on it can still take the seat. It is identified by the machine.

- **形态**：对象
- **出处**：[执行环境：agent 屏](../../product/execution-environments/design.md#agent-屏)（rev 12）
- **别混**：不是虚拟机，也不是另一个登录会话；不是 [Agent 形](interaction-and-dispatch.md#ul-agent-figure--agent-形--agent-figure)
- **注意**：它也是一块[屏幕](#ul-screen--屏幕--screen)，但不会是主屏

### UL-application-exclusion-list · 应用禁用名单 · Application Exclusion List

> **中**：图形界面设施不许看也不许动的应用的名单。每一项点名一个应用或一类应用，带给出它的一方。项由装配这个系统的一方或租户给出。装配给的项可以另带一句给 agent 看的话：为什么不许用，改用什么；租户能放开它。
>
> **EN**: The list of applications that the graphical-interface facility may neither look at nor act on. Each entry names one application or one kind of application and says who gave it. Entries come from the party that assembles the system or from the tenant. An entry of the assembling party can also carry one sentence for the agent: why it may not be used and what to use instead. The tenant can lift such an entry.

- **形态**：属性
- **出处**：[执行环境：图形界面设施](../../product/execution-environments/design.md#图形界面设施)（rev 12）
- **别混**：不是权限设置里的「始终禁止」，那是对一项权限的一个目标作出的决定，由授权判；名单由设施守，放行越不过它。也不是终端、密码管理器这类应用的固有限制，那几样谁也放不开

### UL-browser-identity · 浏览器身份 · Browser Identity

> **中**：浏览器设施里的一组登录状态与站点存储。范围是一个会话或一个租户。会话的那一份归它所在的[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)，只在内存里，归档工作线时销毁；租户的那一份由这个租户的各个会话共用，其中的 cookie 与有界的每源本地存储快照落盘，会话存储与 IndexedDB 不落盘。一个标签在哪一份里，在它打开时定下。两份身份互相读不到对方的登录状态。它的身份是范围加范围里的那个会话或租户。
>
> **EN**: One set of sign-in state and site storage in the browser facility. Its scope is one session or one tenant. The session one lives in memory only and belongs to the work thread of that session, and is destroyed when that thread is archived. The tenant one is shared by the sessions of that tenant; its cookies and a bounded per-origin local-storage snapshot are kept on disk, while session storage and IndexedDB are not. A tab is in one of them from the moment it opens. Two browser identities cannot read each other's sign-in state. It is identified by its scope and the session or tenant inside that scope.

- **形态**：对象
- **出处**：[执行环境：浏览器设施](../../product/execution-environments/design.md#浏览器设施)（rev 12）
- **别混**：不是[当前租户身份](subjects-and-ownership.md#ul-current-tenant-identity--当前租户身份--current-tenant-identity)，也不是账号。它不代表谁，只是浏览器里的一份状态
- **注意 ①**：用哪一种范围是 Browser 工具的一项设置，缺省是会话（[官方工具：Browser() 页面操作](../../product/official-tools/design.md#tool-browser)（rev 30））
- **注意 ②**：落盘的 cookie 与本地存储快照只交秘密保管存；浏览器实例自己不往盘上留登录状态

### UL-browser-tab · 浏览器标签 · Browser Tab

> **中**：浏览器设施里的一个页面。它归打开它的那次调用所在的[作用域](scope-and-resolution.md#ul-scope-ref--作用域引用--scope-reference)。同一个作用域里之后的调用可以接着用它，别的作用域不能引用它。它在一份[浏览器身份](#ul-browser-identity--浏览器身份--browser-identity)下打开。它从被打开时存在，到被关闭、所属的作用域被释放或持有浏览器的进程结束时消失。它不落盘。
>
> **EN**: One page in the browser facility. It belongs to the scope of the call that opened it. Later calls in the same scope can use it, and no other scope can refer to it. It is opened under one browser identity. It exists from the moment it is opened until it is closed, its scope is released, or the process that holds the browser ends. It is not kept on disk.

- **形态**：对象
- **出处**：[执行环境：浏览器设施](../../product/execution-environments/design.md#浏览器设施)（rev 12）
- **别混**：不是人自己浏览器里的标签页。agent 的浏览器与人的浏览器是两个实例

### UL-tab-holder · 标签归属 · Tab Holder

> **中**：一个[浏览器标签](#ul-browser-tab--浏览器标签--browser-tab)此刻归谁：agent，或人。任一时刻只归其中之一。归人期间，agent 对这个标签的每个操作都被拒绝，读取也一样。
>
> **EN**: Who holds one browser tab at this moment: the agent or the person. It is held by exactly one of them at any time. While the person holds it, every operation of the agent on that tab is refused, reading included.

- **形态**：属性
- **出处**：[执行环境：浏览器设施](../../product/execution-environments/design.md#浏览器设施)（rev 12）
- **别混**：不是标签属于哪个作用域。那一条从创建起不变；归属会来回翻
- **注意 ①**：因为卡片归人的标签，在卡片不再等人之后不会自己翻回去；没有锁时 agent 下一次用到它就收回，人也可以自己还回去
- **注意 ②**：归人不等于人能动手：人还要按过[接管](interaction-and-dispatch.md#ul-take-over--接管--take-over)，并且没有[标签锁](#ul-tab-lock--标签锁--tab-lock)

### UL-tab-lock · 标签锁 · Tab Lock

> **中**：人加在一个[浏览器标签](#ul-browser-tab--浏览器标签--browser-tab)上的一把锁。锁着时 agent 和人都不能操作这个标签，它也不会被收回。只有人能上锁、能解锁。标签归 agent 时上锁就是[熔断](interaction-and-dispatch.md#ul-breaker--熔断--breaker)；归人时上锁，是人离开之前让它停在原处。
>
> **EN**: A lock the person puts on one browser tab. While it is on, neither the agent nor the person can operate the tab, and the tab is not taken back. Only the person puts it on and takes it off. Locking a tab the agent holds is the breaker. Locking a tab the person holds keeps it as it is while they are away.

- **形态**：属性
- **出处**：[执行环境：浏览器设施](../../product/execution-environments/design.md#浏览器设施)（rev 12）
- **别混**：不是[标签归属](#ul-tab-holder--标签归属--tab-holder)：归属说归谁，锁说此刻谁都不能动。也不是并发控制里的锁

### UL-desktop-lock · 桌面锁 · Desktop Lock

> **中**：人加在这台机器的应用上的一把锁，有三档：一个应用窗口，一个应用这一次运行的全部窗口，或全部应用。锁着时 agent 在锁住的范围里看与动都被拒绝；人照常用自己的应用。只有人能上锁、能解锁。窗口归 agent 时上锁就是[熔断](interaction-and-dispatch.md#ul-breaker--熔断--breaker)；归人时锁住那个窗口，是人离开之前让它留在自己手里，不会到时自动归还。
>
> **EN**: A lock the person puts on the applications of this machine, at one of three widths: one application window, all windows of one run of an application, or every application. Within the locked range the agent can neither look nor act, and the person uses their applications as usual. Only the person puts it on and takes it off. Locking while the agent holds the window is the breaker. Locking a window the person holds keeps it with them while they are away, so that it does not go back by itself.

- **形态**：属性
- **出处**：[官方工具：Computer() 图形界面操作](../../product/official-tools/design.md#tool-computer)（rev 39）
- **别混**：不是[窗口归属](#ul-window-holder--窗口归属--window-holder)：归属说归谁，锁说 agent 此刻不能碰；也不是[标签锁](#ul-tab-lock--标签锁--tab-lock)，标签锁上之后人也不能操作它；也不是操作系统的锁屏

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)
