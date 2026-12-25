# 取用与可用性

**这一卷回答：一样能力此刻够不够得着、做不做得了。**

收在这里的是**能力的当下状态**，以及决定这个状态的那些机制。
**agent 由什么构成**是另一个问题，归[能力与构成](capabilities-and-composition.md)；
**够到之后怎么跑**归[执行与收场](execution-and-outcome.md)。

词条格式与准入判据见 [conventions](../conventions.md)。

## 三层正交，这是本卷的地基

**「agent 不会用这个工具」此前永远查不出原因，因为三件事混作一谈。**分开之后：

| 层 | 回答什么 | 由谁决定 | 什么时候变 | 归哪 |
|---|---|---|---|---|
| **[动作空间](capabilities-and-composition.md#ul-action-space--动作空间--action-space)** | 我**能做**什么 | [agent 构成](capabilities-and-composition.md#ul-agent-constitution--agent-构成--agent-constitution) | 装配时；运行中自己追加 | 能力与构成 |
| **呈现方式** | 哪些**直接占[槽位](capabilities-and-composition.md#ul-prompt-slot--提示词槽位--prompt-slot)**，哪些**经取用入口够得着** | **[常驻标记](#ul-residency--常驻--residency)** | 装配时 | **本卷** |
| **[当下可用性](#ul-current-availability--当下可用性--current-availability)** | 现在**做不做得了** | **[依赖](#ul-dependency-declaration--依赖声明--dependency-declaration)解析** | **每次 run 开始前重算** | **本卷** |

> **三层互不牵连。**一个工具可以「**在动作空间里 + 不占槽位 + 当下不可用**」——
> **三个取值各说各的**。

- **出处**：[PF-006 §4 三层](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#三层能做什么--怎么够得着--现在做不做得了) · [§5.1](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#51-三层正交)（rev 24）

## 怎么够得着

### UL-residency · 常驻 · Residency

> **中**：**一个工具或技能的能力身份始终对 agent 可见**，不必经取用入口去找。
> 它由**标在「装配它」这条引用上的一项[设置](capabilities-and-composition.md#ul-setting--设置--setting)**决定——
> **不是工具或技能自身的属性**；同一个工具，在一个 agent 的清单里可以常驻，在另一个里可以不常驻。
> **它标的是「看不看得见」，不是「看见的是什么」**：可见时呈现成什么是装配时的策略——
> 技能是 name 与说明进系统提示词，工具由各模型的适配按供应商的方式呈现。
> **没标常驻的不是「不能用」，是「不占位置」**——它照样在动作空间里，经取用入口够得着。
> 常驻的可以是工具、Skill 的简介，以及标了常驻的 [MCP](capabilities-and-composition.md#ul-mcp--mcp--mcp) 接入点；后者在采用点成为一条常驻工具。
> 标记在 Agent 定义上：在它的引用里，或在它的[能力自动继承](capabilities-and-composition.md#ul-capability-auto-inheritance--能力自动继承--capability-auto-inheritance)声明里。
>
> **EN**: **A tool's or skill's capability identity is always visible to the agent**, with
> no need to go through the discovery entry. It is decided by **a setting on the reference
> that assembles it** — **not by any property of the tool or skill itself**; the same tool
> may be resident in one agent's manifest and not in another's. **It says whether the thing
> is seen, not what is seen**: how a resident item is rendered is assembly policy — a skill
> contributes its name and description to the system prompt, a tool is rendered by each
> model adapter in its provider's way. **Not being resident does not mean unusable; it means
> not occupying a slot** — it remains in the action space, reachable through the discovery entry.
> What can be resident is a tool, a skill's summary, or an MCP access point marked resident,
> which becomes one resident tool at the adoption point. The mark sits in the Agent
> Definition, either on a reference or on its capability auto-inheritance declaration.

- **形态**：属性
- **出处**：[PF-006 §4 常驻](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#常驻)（rev 24） · [工具执行产品页 定义、已知能力与一次执行](../../product/tool-execution/design.md#定义已知能力与一次执行)（rev 18） · [Skill 产品 J-SK02](../../product/skills/design.md#j-sk02-找到方法并理解当下能否使用)（rev 12） · [MCP 产品需求描述](../../product/mcp/design.md#产品需求描述)（rev 8）
- **别混**：**它是那份 Agent Definition 或 Plugin 上的一项设置**（引用条目长在那里），
  归[偏好类](capabilities-and-composition.md#ul-setting-category--设置项类别--setting-category)，由持有它的各层配值——**不是工具或技能自己的设置**
- **注意**：**上下文预算是装配方的问题，工具作者根本不知道**——这就是标记挂在引用上而非资产上的理由
- **注意 ②**：一个会话里的常驻工具组成[常驻工具集合](#ul-resident-tool-set--常驻工具集合--resident-tool-set)。集合只增不减，每一项的名字与参数形状在会话内不变，依据见 [RFC-0012 会话常驻集合的规则](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#会话常驻集合的规则r1r5)

### UL-residency-holder · 常驻持有者 · Residency Holder

> **中**：已有对象在保存常驻工具首次定义的 shape，并在采用点供给该 shape 及承担对应引用保留义务时扮演的角色。会话是一种常驻持有者。这个角色不另建身份或生命周期。
>
> **EN**: The role of an existing object that preserves each resident tool's initial shape and supplies it at adoption points. It also carries the corresponding reference-retention duties. A session can hold this role. The role adds no identity or lifecycle.

- **形态**：属性
- **出处**：[常驻持有者的现行定义](../index.md#ul-d-04-常驻持有者)，PanQiWei 2026-10-24 的 D-04 裁决。
- **别混**：[常驻工具集合](#ul-resident-tool-set--常驻工具集合--resident-tool-set)是从首次纳入事实得到的视图。常驻持有者是保存这些事实并消费该视图的已有对象所扮演的角色。

### UL-resident-tool-set · 常驻工具集合 · Resident Tool Set

> **中**：一个[常驻持有者](#ul-residency-holder--常驻持有者--residency-holder)的全部[常驻](#ul-residency--常驻--residency)工具，连同每一项首次采用时的[工具定义](execution-and-outcome.md#ul-tool-definition--工具定义--tool-definition)形状。
> 持有者初始化时确定这个集合。此后集合只增不减。持有者只在[采用点](agent-runtime-loop.md#ul-adoption-point--采用点--adoption-point)加入此前未装载的常驻工具，Run 中途不加入。
> 集合里每一项的名字与参数形状在持有者存续期间不变：实现可以换，但新定义必须与首次采用的定义[同形](#ul-same-shape--同形--same-shape)。
> 某一项被卸载或暂时不可用时，持有者用同形的[替换件](#ul-stand-in--替换件--stand-in)占住它。
> 持有者为每一项保存一条首次采用的事实，集合从这些事实算出；当前记下的登记键从采用依据派生。会话路径上，它从 Run 的[采用依据](agent-runtime-loop.md#ul-adoption-basis--采用依据--adoption-basis)算出，不另存。
>
> **EN**: All tools admitted as resident by one residency holder, with their initial definition shapes.
> The set only grows after initialization. The holder adds items at adoption points.
> Each item's name and argument shape remain fixed for that holder.
> A replacement implementation must have the same shape.
> An unavailable item keeps its place through a stand-in of the same shape.
> The set is derived from the holder's first-admission facts.
> Registration keys come from adoption evidence and are not separate holder facts.

- **形态**：视图
- **出处**：[常驻持有者的现行定义](../index.md#ul-d-04-常驻持有者)，PanQiWei 2026-10-24 的 D-04 裁决；会话路径依据[工具执行产品页 定义、已知能力与一次执行](../../product/tool-execution/design.md#resident-tools)（rev 18）；已采用的 [RFC-0012 会话常驻集合的规则](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#会话常驻集合的规则r1r5)（R1–R4）；[PF-006 §4 常驻](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#常驻)（rev 24）
- **别混 ①**：不是会话产品页里主会话的「常驻」。那个标记让主会话免于自动归档，与工具无关
- **别混 ②**：非常驻工具不受这些规则约束。Run 中途新装载的工具经 `Tools()` 够到，不进这个集合。MCP 动作一般不常驻，不在这些规则的范围内；标了常驻的 MCP 接入点在采用点成为一条常驻工具，适用这些规则
- **注意**：RFC-0012 简称它「常驻集合」。跨 topic 引用时写全称，避免与主会话的「常驻」混淆

### UL-tool-entry · 工具条目 · Tool Entry

> **中**：工具入口里可被发现、查看用法和调用的一项：一个工具，带它的名字、定义，以及此刻能不能调。
> 它是视图，按调用主体此刻的事实现算，来自工具登记表或某个[工具条目来源](#ul-tool-entry-source--工具条目来源--tool-entry-source)；事实一变，下一次发现就不同。
> 一个 [MCP](capabilities-and-composition.md#ul-mcp--mcp--mcp) 接入点在工具入口里是一个工具条目，它的动作是这个工具的命令。
>
> **EN**: One item in the tool entry point that can be discovered, inspected for usage and called:
> a tool, with its name, its definition and whether it can be called right now. It is a view,
> computed from the calling subject's facts at that moment, and it comes from the tool registry or
> from a tool entry source; when the facts change, the next discovery differs. One MCP access
> point is one tool entry, and its actions are the commands of that tool.

- **形态**：视图
- **出处**：[工具执行产品页 定义、已知能力与一次执行](../../product/tool-execution/design.md#定义已知能力与一次执行)（rev 18） · [官方工具 Tools()](../../product/official-tools/design.md#tool-tools)（rev 36） · [MCP 产品需求描述](../../product/mcp/design.md#产品需求描述)（rev 8）
- **别混 ①**：**不是[工具定义](execution-and-outcome.md#ul-tool-definition--工具定义--tool-definition)**——定义是条目带着的那份内容；条目是这份内容此刻在入口里的那一项
- **别混 ②**：**不是[动作空间](capabilities-and-composition.md#ul-action-space--动作空间--action-space)里会话已知的那一项**——那一项按会话合法纳入的能力投影、在会话内只增不减；工具条目按主体此刻的事实现算。两者的关系见 [C-79](../conflicts.md#c-79能发现的范围与会话已知能力)
- **注意**：主体此刻没有使用资格的不出现；有资格但此刻调不动的，以不可用呈现并说明原因。调一个条目就是一次工具调用

### UL-tool-entry-source · 工具条目来源 · Tool Entry Source

> **中**：另一个领域在与工具入口的关系里扮演的角色：它向工具入口登记，被问到时按调用主体此刻的事实交出一批[工具条目](#ul-tool-entry--工具条目--tool-entry)。
> 它交出的是视图，不把工具登记进工具入口。调它交出的条目就是一次普通的工具调用，[受理](execution-and-outcome.md#ul-call-acceptance--调用受理--call-acceptance)、结果保管、等待与取消归工具执行。
> [MCP](capabilities-and-composition.md#ul-mcp--mcp--mcp) 是一个工具条目来源，交出它的接入点，一个接入点一个工具条目。
>
> **EN**: The role another domain plays toward the tool entry point: it registers with the tool
> entry point and, when asked, hands over a set of tool entries computed from the calling subject's
> facts at that moment. What it hands over is a view; it does not register tools into the entry
> point. Calling an entry it hands over is an ordinary tool call, whose acceptance, result custody,
> waiting and cancellation belong to tool execution. MCP is one tool entry source. It hands over
> its access points, one tool entry for each access point.

- **形态**：属性
- **出处**：[工具执行产品页 定义、已知能力与一次执行](../../product/tool-execution/design.md#定义已知能力与一次执行)（rev 18） · [MCP 产品需求描述](../../product/mcp/design.md#产品需求描述)（rev 8）
- **别混**：**不是工具登记表里的一份贡献**——那是一个工具实现登记进去，由登记键区分；来源不登记工具，只在被问时交出条目。也不是[接入贡献](architecture-core-and-extension.md#ul-access-contribution--接入贡献--access-contribution)，那是接入层入口登记表上的一包协议处理
- **注意**：来源只交出条目，不替工具执行决定受理、结局或结果怎样保管

### UL-current-availability · 当下可用性 · Current Availability

> **中**：一个工具、技能或 MCP 能力当下能不能使用的求值结果：当前选入和治理条件允许，且必要实现及依赖成立，才可用。每次发现、每次尝试开始都按当下事实求值，并在后续使用时遵守已经生效的变化；常驻条目不可用时不删除它的身份。
>
> **EN**: The evaluated usability of a tool, skill or MCP capability: current selection and governance must permit it, and required implementations and dependencies must hold. It is evaluated from the facts at the moment on each discovery and at each attempt start, and subsequent use respects effective changes. An unavailable resident entry keeps its identity.

- **形态**：视图
- **出处**：[Skill 产品 J-SK02](../../product/skills/design.md#j-sk02-找到方法并理解当下能否使用)（rev 12） · [官方工具 Tools()](../../product/official-tools/design.md#tool-tools)（rev 36） · [PF-006 §4 可用性](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#可用性) · [§6.2](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#62-可用性在每次-run-开始前重算)（rev 24）
- **别混**：禁用是治理输入，当下可用性是求值结果；禁用可使已知条目不可用，不能使主体此刻没有使用资格的条目凭空可见。一次动作许不许仍由[放行判断](interaction-and-dispatch.md#ul-admission-decision--放行判断--admission-decision)单独判。
- **注意**：封存的 PF-006 把它限定为「已纳入会话的」能力。现行产品里发现不经纳入，见 [C-79](../conflicts.md#c-79能发现的范围与会话已知能力)。

### UL-stand-in · 替换件 · Stand-in

> **中**：**一个工具或技能[当下不可用](#ul-current-availability--当下可用性--current-availability)时，
> 占在它原位上的那份同形呈现。**它与原件**同形**——工具的名字与调用参数一致，技能的名字一致——
> 被替换的是[常驻工具](#ul-resident-tool-set--常驻工具集合--resident-tool-set)时，形状取会话首次采用它的那份定义；其余情形，取会话最后合法采用的定义形状。
> 与那份形状相比，**只有说明被换掉**，换成讲清「这个现在用不了，原因是什么」。
> **被调用时它不做原来那件事**：不论怎么调，**都必定给出「不可用」这一种
> [收场](execution-and-outcome.md#ul-execution-outcome--执行收场--execution-outcome)**，带着原因，**正常返回，不是报错**。
> **它没有自己的身份**——身份仍是[动作空间](capabilities-and-composition.md#ul-action-space--动作空间--action-space)里原来那个条目的。
>
> **EN**: **What occupies a tool's or skill's own place, in the same shape, while it is
> unavailable.** It matches the original in shape — same name, and for a tool the same
> argument schema. For a resident tool the reference shape is the definition that the session
> first adopted; otherwise it is the last lawfully adopted definition. Relative to that shape
> **only its description is replaced**, stating that this cannot be
> used right now and why. **Called, it never does the original work**: whatever the
> arguments, it **always yields the "unavailable" outcome**, carrying the reason, **returned
> normally, not raised as an error**. **It has no identity of its own** — the identity
> remains that of the original entry in the action space.

- **形态**：视图
- **出处**：[PF-006 §4 替换件](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#替换件) · [§6.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#63-不可用时装的是同名替换件不是不装)（rev 24）
- **别混**：**它不是另一个条目**——动作空间里的条目一个没多、一个没少，变的只有那一条的说明与应答
- **注意 ①**：**不可用时装的是它，不是「不装」**——**藏起来 agent 会以为自己没这个能力，而实际只是暂时用不了**
- **注意 ②**：**说明不是闸**，agent 读到了照样可能调它——所以它的行为只有一种。
  读到「不可用」该**绕路，不该重试**
- **注意 ③**：常驻工具被卸载、暂时缺席、状态未知或被撤权时，会话都用它替代，不进入[会话冻结](agent-runtime-loop.md#ul-session-freeze--会话冻结--session-freeze)。RFC-0012 与 Tool 契约把它写作「同形不可用件」，指的就是它；依据见 [RFC-0012 会话常驻集合的规则](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#会话常驻集合的规则r1r5)（R3）

### UL-same-shape · 同形 · Same Shape

> **中**：两份[工具定义](execution-and-outcome.md#ul-tool-definition--工具定义--tool-definition)之间的一种相等：名字、工具种类、参数契约与命令表都相等。
> 参数契约按 schema 的规范 JSON，以及词汇表的拥有者、名称与摘要比较。命令表先按命令名排序，再逐个比较各命令的参数契约或「由执行者拥有」标记。
> 说明、参数说明、命令摘要、返回声明、其余声明、采用版本与执行者都不参与比较。
>
> **EN**: An equality between two tool definitions: the name, the tool kind, the argument
> contract and the command table are all equal. The argument contract is compared by the
> canonical JSON of its schema and by the owner, name and digest of its vocabulary. The command
> table is sorted by command name, and then each command's argument contract or its
> executor-owned mark is compared. Descriptions, argument descriptions, command summaries,
> return declarations, other declarations, the adopted version and the executor take no part
> in the comparison.

- **形态**：规则
- **出处**：[工具执行产品页 定义、已知能力与一次执行](../../product/tool-execution/design.md#resident-tools)（rev 18）；比较的字段见已采用的 [RFC-0012 会话常驻集合的规则](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#会话常驻集合的规则r1r5)
- **别混**：不是「同一个能力身份」。同一个能力身份下，不同层的资产可以派生出不同形的定义
- **注意**：比较按文本规范化进行。语义等价但文本不同的两份 schema 判为不同形，这时会话留在原版本，不会因此误判冻结

### UL-dependency-declaration · 依赖声明 · Dependency Declaration

> **中**：**一个工具或技能列出「我要成立，必须在场的东西」——一串名字。**
> 每一项指一样**可以在场、也可以不在场**的东西，**用抽象的名字指，不指具体某份[资产](capabilities-and-composition.md#ul-asset--资产--asset)**：
> [能力标识](scope-and-resolution.md#ul-capability-identifier--能力标识--capability-identifier)、外部服务、
> 执行环境的[设施](grounding-and-isolation.md#ul-environment-facility--环境设施--environment-facility)、存储、
> 这一次生效的那个模型的模态能力都是名字的例子，**种类不限**。
> **谁生效在那个名字上，谁就满足它。**
> **只有且，只有必需**——「或」由抽象的名字消化（同一个名字底下可以有不止一个候选提供者），
> **可有可无的东西不进声明，用的时候现探**。
>
> **EN**: **A tool or skill listing what must be present for it to hold — a list of names.**
> Each item names something that **may or may not be present**, and **names it abstractly
> rather than pointing at a specific asset**: capability identifiers, external services,
> execution-environment facilities, storages, and the modality capabilities of the effective
> model are all examples of such names, and **the kinds are not closed**. **Whoever is in
> effect under that name satisfies it.** It is **conjunctive and required-only** — disjunction
> is absorbed by the abstract name (one name may have more than one candidate provider), and
> **anything a tool can do without stays out of the declaration and is probed at use**.

- **形态**：属性
- **出处**：[PF-006 §4 依赖](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#依赖) · [§6.4](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#64-依赖声明与解析)（rev 24）
- **别混**：这里的「**外部服务**」**不是 [PF-002 排除掉的那个 Service](capabilities-and-composition.md#ul-asset--资产--asset)**——
  那条排除的是 Cordis 的运行时概念。**指前者时必须写全 `Cordis service`**
- **注意**：**声明不是免费的**——每多一项就多一个可能不被满足的前提，
  它决定的是[当下可用性](#ul-current-availability--当下可用性--current-availability)，而不是那一次执行成不成
- **别混**：与[资产组合](capabilities-and-composition.md#ul-asset-composition--资产组合--asset-composition)不同——
  组合说的是**由什么构成**，依赖说的是**还需要什么在场**
- **注意**：**表达不出「或」就只能按最严的算**，好用的东西会被无谓地判成不可用
- **注意**：**技能的依赖声明不管脚本的运行设施**。技能目录里的脚本由 Shell 运行，那一次 Shell 调用的环境与设施按执行环境的规则取得。技能的必需依赖缺席时，它的正文仍读得到，缺什么写在搜索结果与读取结果里。依据是 [Skill 产品 J-SK05](../../product/skills/design.md#j-sk05-运行方法携带的脚本) 与 [J-SK03](../../product/skills/design.md#j-sk03-按需读取正文或指定资源)（rev 3），见 [C-81](../conflicts.md#c-81skill-的脚本由谁执行)

### UL-session-asset-registry · 会话资产注册表 · Session Asset Registry

> **中**：会话保存并向消费者提供某类资产当前采用结果的视图。Tool、Skill、MCP 的已知身份保留；当前定义数据、实现选择与不可用原因可更新。常驻工具例外：它的名字与参数形状在会话内不变，定义与实现只在采用点、且只向同形的新定义更新。reload 更新所指定来源的采用结果，不清空已知能力身份。人的斜杠命令入口仍按自己的可见性与撤权规则更新，不继承能力身份单调性。
>
> **EN**: A session view exposing the adopted result for an asset category. Known Tool, Skill and MCP identities are retained while current definition data, implementation selection and unavailability reasons may change. Resident tools are the exception: their name and argument shape stay fixed for the session, and their definition and implementation change only at an adoption point and only to a definition of the same shape. Reload updates its selected sources without erasing known capability identities. Human slash-command entry points retain their own visibility and revocation rules rather than capability-identity monotonicity.

- **形态**：视图
- **出处**：[PF-002 §4 会话认得哪些命令，什么时候变](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#会话认得哪些命令什么时候变) ·
  [§4「谁可以使用它」是各类资产共用的一项权限](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#谁可以使用它是各类资产共用的一项权限)（rev 32） ·
  [PF-016 §5.7 人要做的事分三族](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#57-人要做的事分三族)（rev 13）；常驻工具的例外见已采用的 [RFC-0012 会话常驻集合的规则](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#会话常驻集合的规则r1r5)（R1、R5）
- **别混**：不是历史装配清单，不是资产所有权目录；保留历史可见身份不授予继续使用的权利。

### UL-governance-center-health-check · 治理中心体检 · Governance Center Health Check

> **中**：[治理中心](grounding-and-isolation.md#ul-governance-center--治理中心--governance-center)关于「我此刻在不在、能不能答」的自述，
> 从部署事实现算、不另存。**公开部分恰三样**——在不在、[治理中心标识](grounding-and-isolation.md#ul-governance-center-identifier--治理中心标识--governance-center-identifier)、版本——
> 任何够得到中心的人**登录之前就能看，且不受版本核对那一关挡**；完整部分（起来的时刻、数据所在够不够得着、
> [部署密钥](grounding-and-isolation.md#ul-deployment-key--部署密钥--deployment-key)在不在完整不完整、时钟正不正常、
> 每一项[部署参数](grounding-and-isolation.md#ul-deployment-parameter--部署参数--deployment-parameter)的值）
> 只有[运维者](subjects-and-ownership.md#ul-deployment-operator--运维者--deployment-operator)在中心所在的机器上看得到。
> **两部分都不含任何治理事实，不含任何秘密的值。**正文简称「中心体检」。
>
> **EN**: A governance center's own statement of "am I up, can I answer", computed from deployment
> facts and not stored separately. **The public part is exactly three things** — up or not, the
> governance center identifier, the version — readable **before login** by anyone who can reach the
> center and **not blocked by the version check**; the full part (when it started, whether its data
> is reachable, whether the deployment key is present and complete, whether the clock is sane, the
> value of each deployment parameter) is visible only to the deployment operator on the center's own
> machine. **Neither part carries any governance fact or any secret value.** Product text shortens
> it to "center health check".

- **形态**：视图
- **出处**：[PF-017 §4 中心体检](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#中心体检) ·
  [§6.17](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#617-体检只说部署不说里面有谁)（rev 8）
- **⚠️ 别混**：与 [PF-016 本机族的「体检」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#57-人要做的事分三族)是**同一个词的两头**：
  那边是客户端自查「能不能连上中心」，这边是中心自述「我在不在」；**取同一个词是有意的**，两头合起来才是「这条路通不通」
- **注意**：不是[当下可用性](#ul-current-availability--当下可用性--current-availability)——那是一份能力的依赖解析结果，这是一次部署的自述

### UL-governance-center-reachability · 治理中心可达性 · Governance Center Reachability

> **中**：一处[会话据点](grounding-and-isolation.md#ul-session-base--会话据点--session-base)对它所属的
> [治理中心](grounding-and-isolation.md#ul-governance-center--治理中心--governance-center)**此刻在不在应答**的观察：
> 最近一次与中心的往来拿到了中心的一份答复，就是可达；落在「问不到」——没有拿到中心的答复——就是不可达。
> **答复说了什么不影响它**：中心答「不认你这个登录状态」「这件事此刻答不了」，照样是可达。
> **它只是一个观察，不作任何准入依据**：可达不说明成员资格有效、登录状态作数，不可达也不说明它们无效；
> 中心不可达时，已经执行的 Run 继续；新 Run 开始前仍须确认登录有效。
>
> **EN**: A session base's observation of **whether the governance center it belongs to is answering
> right now**: reachable when the latest exchange with the center brought back an answer from it,
> unreachable when the latest exchange ended in "could not ask" — no answer from the center came back.
> **What the answer said does not matter**: a center replying "that login state is not accepted" or
> "this cannot be answered now" is reachable. **It is an observation only and admits nothing**: being
> reachable does not mean a membership is valid or a login state still counts, and being unreachable does
> not mean they are invalid; a run already under way can continue while the center is unreachable. A new run still requires confirmation of a valid login before it starts.

- **形态**：属性
- **出处**：[PF-016 §6.17](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#617-治理中心不可达已经开着的会话照常干活) ·
  [§5.6 哪几件事必须现读](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#哪几件事必须现读)（rev 13） ·
  [PF-017 §4 中心体检](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-017-governance-center-as-deployable-application/design.md#中心体检)（rev 8）
- **⚠️ 别混 ①**：**不是[治理中心体检](#ul-governance-center-health-check--治理中心体检--governance-center-health-check)**——
  体检是中心自述「我在不在、能不能答」；这一条是据点这一头的观察。体检答「数据所在够不着」，中心照样在应答，照样可达
- **别混 ②**：**裸写「可达性」不作数**——形式检查里的可达性说的是某个状态走不走得到，
  [当下可用性](#ul-current-availability--当下可用性--current-availability)说的是一样能力此刻用不用得了，都与这一条无关
- **注意 ①**：**它变了不让任何东西停下**——中心问不到不是让据点上任何在途工作停的理由；
  再连上之后，那几件必须现读的事按新读到的重新算（[PF-016 §6.17](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-016-cli-tui-delivery-surface/design.md#617-治理中心不可达已经开着的会话照常干活)）
- **注意 ②**：规格层（`capability.center-connection` v2，本能力在规格里叫「中心连接」）把它分成三态：
  多出的「尚未判定」是据点这一侧起来之后还没有任何一次往来有结果——**既不当可达，也不当不可达**

### UL-protocol-availability · 协议可用性 · Protocol Availability

> **中**：**一个部署此刻挂着哪些[公开协议](architecture-core-and-extension.md#ul-public-protocol--公开协议--public-protocol)的集合，
> 加一个只增不减的修订号。**它是服务端入口登记表的投影，对每个订阅者都相同，和调用者是谁无关，
> 不需要登录就能订阅。它只回答协议存在不存在，不回答某个调用者允不允许用。
>
> **EN**: **The set of public protocols that are mounted in one deployment at this moment, plus a
> revision number that only increases.** It is a projection of the registry of the server entry.
> It is the same for every subscriber, does not depend on the caller, and needs no login. It tells
> only whether a protocol exists. It does not tell whether a caller is allowed to use it.

- **形态**：视图
- **出处**：[RFC-0015「内置协议与可用性」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0015-access-dynamic-registration.md#内置协议与可用性)（revision 1，PanQiWei 2026-11-12 采用）
- **别混 ①**：不是[当下可用性](#ul-current-availability--当下可用性--current-availability)。
  当下可用性是一样能力在一次执行尝试开始前的依赖解析结果；协议可用性只说一个协议挂没挂着。
- **别混 ②**：不是许可。允不允许用，由领域与授权在每次调用时回答。
- **注意**：领域的提供者暂时不在，不改变协议可用性。协议仍然挂着，调用得到「依据不可用」。

### UL-invocation-condition · 调用条件 · Invocation Condition

> **中**：**一个命令在自己的定义里声明的、它所在的会话此刻必须成立的事实**，例如另一头有人可以答复、本会话是被派发的。
> 条件不成立的命令照样在这个会话的 agent 看得到的命令表里，调到它时不运行，并得到原因；一个工具的命令全不成立时，这个工具照样在。
>
> **EN**: **A fact that a command declares, in its own definition, must hold for the session it
> runs in** — for example that a person can answer, or that the session was dispatched. A command
> whose condition does not hold stays in the command list that session's agent sees. A call to it does
> not run, and answers why. A tool with no command that holds stays there too.

- **形态**：属性
- **出处**：[官方工具：常驻与命令可用性](../../product/official-tools/design.md#常驻与命令可用性)（rev 36）
- **别混 ①**：**不是权限。**权限答「许不许」，由治理定；条件答「这里成不成立」，由会话的事实定，对同一种会话人人相同
- **别混 ②**：**不是[当下可用性](#ul-current-availability--当下可用性--current-availability)里的依赖缺失**——那是设施在不在，这是会话是哪一种
- **注意**：条件写在命令的定义里，**装配不按入口或命令的名字判断**；一轮当中变得不成立时，调到它的调用不运行并得到原因

### UL-canvas-renderable · 可画布渲染 · Canvas-Renderable

> **中**：**一类对象的一项性质：拥有这一类的领域此刻声明着它，这一类的对象才摆得上[画布](interaction-and-dispatch.md#ul-canvas--画布--canvas)。**
> 声明写明这一类叫什么、一句话说明它是什么、怎样指明这一类里的一个对象，并带来这一类在画布上的画法；拥有者还可以要求每个对象摆上之前先核一下。
> 它是「一类」的性质，不是某一个对象的。声明撤下时，例如拥有它的领域没有开放，这一类就不再可画布渲染：
> 已经摆着的[画布项](interaction-and-dispatch.md#ul-canvas-item--画布项--canvas-item)留着，摆法不变，画成写明「这一类现在没有声明」的一页。
>
> **EN**: **A property of one class of objects: objects of the class can be placed on a canvas only
> while the domain that owns the class declares it.** The declaration gives the name of the class,
> one sentence about what it is, how to identify one object of the class, and how the class is
> drawn on the canvas. The owner can also require a check of each object before it is placed. The
> property belongs to the class, not to one object. When the declaration is withdrawn, for example
> because the owning domain is not open, the class is no longer canvas-renderable. Canvas items that
> are already placed stay with the same arrangement, and each shows a page that says the class is
> not declared now.

- **形态**：属性
- **出处**：[画布「能摆什么」](../../product/canvas/design.md#能摆什么) · [「画不出来的时候」](../../product/canvas/design.md#画不出来的时候)（rev 2）
- **别混 ①**：不是允许。一类可画布渲染，不表示这一类的每个对象都摆得上：拥有者可以不接受某一个对象。它也不表示这个人能看某一个对象，那由这一类的画法说。
- **别混 ②**：不是「能从查找里挑」。一类要出现在查找里，拥有者还要另外提供挑法。
- **注意**：画布不认识任何一类，多一类是拥有它的领域多一份声明。产品要求三类可画布渲染：[媒体对象](record-and-context.md#ul-media-object--媒体对象--media-object)、[会话](agent-runtime-loop.md#ul-session--会话--session)与[画布小应用](capabilities-and-composition.md#ul-canvas-app--画布小应用--canvas-app)；画布小应用这一类由画布自己声明。

## MCP 对端够不够得着

### UL-mcp-connection · MCP 连接 · MCP Connection

> **中**：**一个 [MCP](capabilities-and-composition.md#ul-mcp--mcp--mcp) 接入点为一个[租户](subjects-and-ownership.md#ul-tenant--租户--tenant)、以一个对端账号与对端建立起来的接通。**
> 对端账号是这个租户那份持有上的 [MCP 凭据](capabilities-and-composition.md#ul-mcp-credential--mcp-凭据--mcp-credential)让对端认出的账号。
> 建立时核验对端身份，并与对端协商协议版本与能力。
> MCP 连接按租户、对端账号与接入点分开：两个租户、两个对端账号不共用同一条 MCP 连接。
> MCP 连接是与对端协商得到的一组结果，不带进程。
> 它供给发现与调用的条件，不拥有任何一次调用的结果。
>
> **EN**: **The link that one MCP access point establishes with its far side for one tenant, under
> one far-side account.** The far-side account is the account that the far side recognises from
> the MCP credential on that tenant's holding. Establishing the link verifies the far side's
> identity and negotiates the protocol version and capabilities with the far side. MCP connections
> are separate per tenant, far-side account and access point: two tenants or two far-side accounts
> never share one MCP connection. An MCP connection is a set of results negotiated with the far
> side and includes no process. It supplies the conditions for discovery and calls. It does not
> own the result of any call.

- **形态**：对象
- **出处**：[MCP 产品页 产品需求描述](../../product/mcp/design.md#产品需求描述) · [J-MC01](../../product/mcp/design.md#j-mc01-采用接入点并取得合法连接条件) · [J-MC06](../../product/mcp/design.md#j-mc06-断线后恢复连接和原工作)（rev 8）；按租户与凭据账号分开见已接受的 [MCP 领域页 模块角色与事实归属](../../../../docs/domains/mcp/README.md#模块角色与事实归属)
- **⚠️ 别混 ①**：**不是[连接件](capabilities-and-composition.md#ul-connector--连接件--connector)**。连接件把外部消息送进来，方向相反
- **别混 ②**：**不是[连接目标](capabilities-and-composition.md#ul-connection-target--连接目标--connection-target)**。连接目标是接入点上的一项设置，说连到对端的哪里；MCP 连接是按这项设置实际接通的结果
- **别混 ③**：**不是接入点本身**。接入点是资产，身份是它的 name；同一个接入点可以同时有几条 MCP 连接，分属不同租户或不同对端账号
- **注意 ①**：连接时限与调用时限各自独立。MCP 连接恢复不说明原调用没有发生，也不重发原调用
- **注意 ②**：MCP 产品页与领域页在 MCP 语境里裸写「连接」指它；跨 topic 引用写全称

### UL-mcp-action-catalog · MCP 动作清单 · MCP Action Catalog

> **中**：**一个 MCP 接入点的一份[持有](circulation-and-entitlement.md#ul-asset-holding--资产持有--asset-holding)在一个租户、一个对端账号之下最近一次合法取得并采用的对端动作集合。**
> 它按租户、对端账号与接入点持有分开保存：一个租户看不到按另一个对端账号取得的清单。
> 只有合法发现取得的结果才能把新动作加进来。对端不再提供某个动作时，这个动作从清单里消失。
> 清单整份更新，不出现一半新一半旧的清单。
>
> **EN**: **The set of far-side actions that one holding of an MCP access point most recently obtained
> lawfully and adopted for one tenant under one far-side account.** It is kept separate per tenant,
> far-side account and access point holding: one tenant cannot see a catalog obtained under another
> far-side account. Only a result obtained by lawful discovery can add a new action. When the far
> side no longer offers an action, that action leaves the catalog. The catalog is updated as a
> whole. A catalog that is part new and part old never occurs.

- **形态**：对象
- **出处**：[MCP 产品页 产品需求描述](../../product/mcp/design.md#产品需求描述) · [J-MC02](../../product/mcp/design.md#j-mc02-发现合法动作并理解不可用) · [J-MC03](../../product/mcp/design.md#j-mc03-刷新后续采用且保护原调用)（rev 8）；按租户与凭据账号分开见已接受的 [MCP 领域页 模块角色与事实归属](../../../../docs/domains/mcp/README.md#模块角色与事实归属)。键里的「接入点持有」来自 Skill 与 MCP 领域的候选技术设计，产品正文与已接受的领域页未述
- **⚠️ 别混 ①**：**不是[动作空间](capabilities-and-composition.md#ul-action-space--动作空间--action-space)**。动作空间属于一个会话；MCP 动作清单属于租户、对端账号与接入点持有，不随会话结束
- **别混 ②**：**不是[装配清单](agent-runtime-loop.md#ul-assembly-manifest--装配清单--assembly-manifest)**，与一次装配无关
- **注意**：发现或刷新失败时保持原清单并说明原因，不当成空清单。产品正文称它「合法清单」「最近合法清单」时，指的就是它

### UL-mcp-known-action · MCP 已知动作 · MCP Known Action

> **中**：**[MCP 动作清单](#ul-mcp-action-catalog--mcp-动作清单--mcp-action-catalog)里由合法发现取得的一个对端动作。**
> 它带着自己的身份，以及最近一次合法发现取得的定义形状。
> 从未由合法发现取得的动作不是 MCP 已知动作，也不凭猜测为它生成定义。
> 断线、撤权、禁用或必需依赖缺席时，不可用在接入点这一级说明，不逐个动作说明。
> 在工具入口里，它是它的接入点那一个[工具条目](#ul-tool-entry--工具条目--tool-entry)的一个命令。
>
> **EN**: **One far-side action in an MCP action catalog that a lawful discovery obtained.** It
> carries its identity and the definition shape from its latest lawful discovery. An action that no
> lawful discovery obtained is not an MCP known action, and no definition is generated for it by
> guess. When the connection is down, or on revocation, disablement or a missing required
> dependency, unavailability is stated at the level of the access point, not per action. In the
> tool entry point it is one command of the single tool entry of its access point.

- **形态**：对象
- **出处**：[MCP 产品页 产品需求描述](../../product/mcp/design.md#产品需求描述) · [J-MC02](../../product/mcp/design.md#j-mc02-发现合法动作并理解不可用)（rev 8）
- **别混 ①**：**不是[替换件](#ul-stand-in--替换件--stand-in)**。常驻接入点整个用不了时，按[常驻工具](#ul-resident-tool-set--常驻工具集合--resident-tool-set)的规则有记下定义的替换件占在原位，它的单个动作用不了时，那一条命令答不可用；不常驻接入点的动作没有替换件。MCP 已知动作是清单里的那一项
- **别混 ②**：**不是资产**。对端动作随接入点一起被持有、授权与治理，见 [MCP](capabilities-and-composition.md#ul-mcp--mcp--mcp)
- **注意**：裸写「已知动作」不作术语，跨 topic 写全称

### UL-mcp-event-type · MCP 事件类型 · MCP Event Type

> **中**：**一个 [MCP](capabilities-and-composition.md#ul-mcp--mcp--mcp) 接入点的对端声明的、它会发生的一类事件。**
> 它有一个类型名、一段说明、订阅参数的形状与事件内容的形状。
> 它由合法发现取得，按租户、对端账号与接入点持有保存。对端不再声明它时，它消失。
> 说明与形状是对端写的，是外部内容。
>
> **EN**: **One kind of event that the far side of an MCP access point declares it can produce.** It
> has a type name, a description, the shape of the subscription arguments and the shape of the event
> content. A lawful discovery obtains it. It is kept per tenant, far-side account and access point
> holding. It disappears when the far side no longer declares it. The far side wrote the description
> and the shapes; they are external content.

- **形态**：对象
- **出处**：[MCP 产品页 J-MC09](../../product/mcp/design.md#j-mc09-订阅并接收对端的事件)（rev 8）
- **别混 ①**：**不是[连接件事件类型](capabilities-and-composition.md#ul-connector-event-type--连接件事件类型--connector-event-type)**。那一种由连接件的作者写在连接件正文里，事件由外面送进来。MCP 事件类型由对端在连接上声明，事件由本系统去订、去收
- **别混 ②**：**不是[通知事件类型](interaction-and-dispatch.md#ul-notification-event-type--通知事件类型--notification-event-type)**。那是通知来源在通知这里声明的一类事
- **注意**：裸写「事件类型」不作术语，跨 topic 写全称

### UL-mcp-event-subscription · MCP 事件订阅 · MCP Event Subscription

> **中**：**本系统向一个 MCP 接入点的对端要一类事件的一条耐久记录。**
> 租户、接入点持有、对端账号、[MCP 事件类型](#ul-mcp-event-type--mcp-事件类型--mcp-event-type)的名字与订阅参数合起来确定它。
> 它带着已经收到的位置与一个状态。正本在本系统：对端那边的订阅由它重建。
> 没有订阅者时，它不存在。
>
> **EN**: **A durable record that this system asks the far side of an MCP access point for one kind
> of event.** The tenant, the access point holding, the far-side account, the name of the MCP event
> type and the subscription arguments together identify it. It carries the position received so far
> and a state. This system holds the authoritative copy: the subscription on the far side is rebuilt
> from it. It does not exist when it has no subscriber.

- **形态**：对象
- **出处**：[MCP 产品页 J-MC09](../../product/mcp/design.md#j-mc09-订阅并接收对端的事件)（rev 8）
- **⚠️ 别混 ①**：**不是[事件订阅](capabilities-and-composition.md#ul-event-subscription--事件订阅--event-subscription)**。那是连接件持有上的一项偏好类设置，取值是连接件事件目录的子集。两者范围重叠的地方见 [C-98](../conflicts.md#c-98连接件的事件目录与-mcp-事件类型)
- **别混 ②**：**不是[通知订阅](interaction-and-dispatch.md#ul-notification-subscription--通知订阅--notification-subscription)**。通知订阅是一个收件人对一类通知事件的选择，定给谁、多急。MCP 事件订阅只定本系统向对端要哪一类事件
- **注意**：裸写「订阅」「事件订阅」都不指它，跨 topic 写全称

### UL-mcp-skill · MCP 技能 · MCP Skill

> **中**：**一个 MCP 接入点的对端经连接提供的一个技能。**
> 它有名称、说明、`SKILL.md` 正文，以及一份列出每个文件的路径、大小与摘要的清单。
> 它由合法发现取得，随接入点的持有、配置与授权来去。
> 它不是资产：没有自己的持有，不参加版本求值，也不发布。
> 在 `Skills` 入口里，它的名字带接入点的前缀。
>
> **EN**: **One skill that the far side of an MCP access point provides over the connection.** It
> has a name, a description, a `SKILL.md` body and a manifest that lists the path, size and digest of
> each file. A lawful discovery obtains it. It comes and goes with the holding, configuration and
> authorization of the access point. It is not an asset: it has no holding of its own, it takes no
> part in version resolution, and it is not published. In the `Skills` entry point its name carries
> the prefix of its access point.

- **形态**：对象
- **出处**：[MCP 产品页 J-MC10](../../product/mcp/design.md#j-mc10-发现并读取随连接来的技能)（rev 8）
- **⚠️ 别混**：**不是[技能](capabilities-and-composition.md#ul-skill--技能--skill)**。技能是一类资产，有持有、版本与发布，可以常驻，可以有本机目录。MCP 技能这几样都没有
- **注意**：它的内容是外部内容。它声明的工具许可不生效

### UL-skill-entry-source · 技能条目来源 · Skill Entry Source

> **中**：另一个领域在与 `Skills` 入口的关系里扮演的角色：它向 `Skills` 入口登记，被问到时按发问主体此刻的事实交出一批不在资产里的技能，并按需交出它们的正文与文件。
> 它交出的名字都带它独占的前缀，不参加资产里同名[技能](capabilities-and-composition.md#ul-skill--技能--skill)的求值。
> [MCP](capabilities-and-composition.md#ul-mcp--mcp--mcp) 是一个技能条目来源，交出 [MCP 技能](#ul-mcp-skill--mcp-技能--mcp-skill)。
>
> **EN**: The role another domain plays toward the `Skills` entry point: it registers with the entry
> point and, when asked, hands over a set of skills that are not assets, computed from the asking
> subject's facts at that moment. On request it also hands over their bodies and files. Every name
> it hands over carries a prefix that belongs to this source only, and takes no part in the
> resolution of asset skills of the same name. MCP is one skill entry source. It hands over MCP
> skills.

- **形态**：属性
- **出处**：[MCP 产品页 J-MC10](../../product/mcp/design.md#j-mc10-发现并读取随连接来的技能)（rev 8） · [Skill 产品：产品需求描述](../../product/skills/design.md#产品需求描述)（rev 12）
- **别混 ①**：**不是[工具条目来源](#ul-tool-entry-source--工具条目来源--tool-entry-source)**。那一个向工具入口交出工具条目
- **别混 ②**：**不是[入口来源](#ul-command-entry-source--入口来源--command-entry-source)**。Skill 是命令的一个入口来源，把自己的目录交给人点名。技能条目来源方向相反：别的领域把技能交给 `Skills` 入口

### UL-command-entry · 入口项 · Command Entry

> **中**：一个会话此刻能用一个名字点名的一件事，是这个会话的清单里的一项。入口项恰有三种：引用型（一份 Skill，写在一句话的任何位置）、提示词命令与系统命令（这两种只写在开头）。能写在哪里由种类决定。每一项带着它的[全名与短名](interaction-and-dispatch.md#ul-command-name--全名与短名--command-name)、给人看的一句话、此刻能不能用及原因。清单按发问的那个租户、主体与会话此刻的事实现算，不存。
>
> **EN**: One thing a session can name right now, as one item of that session's list. A command entry is one of exactly three kinds: a reference (a skill, written anywhere in a sentence), a prompt command, or a system command (these two are written only at the start). The kind decides where it may be written. Each item carries its full and short name, one line for people, and whether it can be used now and why not. The list is computed from the facts of the asking tenant, subject and session at that moment; it is not stored.

- **形态**：视图
- **出处**：[Slash Command 入口项与它的位置](../../product/slash-commands/design.md#入口项与它的位置) · [J-SC06](../../product/slash-commands/design.md#j-sc06-清单跟着事实走不等刷新)（rev 5）
- **别混**：不是[斜杠命令](capabilities-and-composition.md#ul-slash-command--斜杠命令--slash-command)这一类资产——提示词命令是资产，Skill 与系统命令不是；入口项是它们在一个会话里能被点名的那一面。也不是[工具条目](#ul-tool-entry--工具条目--tool-entry)：工具条目给 agent 调，入口项给人点名
- **注意**：客户端的控制与界面动作不在服务端的清单里，它们是[外壳动作](interaction-and-dispatch.md#ul-shell-action--外壳动作--shell-action)

### UL-command-entry-source · 入口来源 · Command Entry Source

> **中**：另一个领域在与命令的关系里扮演的角色：它向命令登记，被问到时按发问的租户、主体与会话此刻的事实交出一批[入口项](#ul-command-entry--入口项--command-entry)，被点名时连人敲的参数一起收到，交出这一项的内容、一个操作请求（哪个协议的哪个操作、带哪些字段）或「参数不对」；还可以答一个参数此刻的[参数候选](capabilities-and-composition.md#ul-argument-candidate--参数候选--argument-candidate)。Skill 领域是一个来源，交出可取用的 Skill；资产交出提示词命令；各流程的拥有者交出自己的系统命令。一个来源一个名字空间。
>
> **EN**: The role another domain plays toward commands: it registers with them and, when asked, hands over a set of command entries computed from the asking tenant's, subject's and session's facts at that moment; when one of its entries is named, it receives the arguments the person typed and hands over that entry's content, an operation request (which operation of which protocol, with which fields) or "the arguments are wrong"; it may also answer the argument candidates of a parameter. The skill domain is one source and hands over the skills that can be used; assets hand over prompt commands; each flow owner hands over its own system commands. One source has one namespace.

- **形态**：属性
- **出处**：[Slash Command 入口项与它的位置](../../product/slash-commands/design.md#入口项与它的位置)（rev 5）
- **别混**：不是[工具条目来源](#ul-tool-entry-source--工具条目来源--tool-entry-source)，那是对工具入口的同一种角色；两者同构，各归各的入口。来源不把任何东西存进命令，命令也不认识来源是谁
- **注意**：一个来源此刻答不出，清单里只有它那一部分写明无法判断，不当成空

### UL-device-port · 设备口 · Device Port

> **中**：**桌面应用借给一份 [Plugin](capabilities-and-composition.md#ul-plugin--插件--plugin) 的界面代码的一样设备能力**，例如连续看一个窗口。它由应用提供，
> Plugin 在清单里点名要它，自己造不出来；应用不认识拿它的是哪一份 Plugin。
>
> **EN**: **A capability of the device that the desktop application lends to the interface code of a plugin**,
> for example watching one window continuously. The application supplies it; a plugin names it in its
> manifest and cannot make one itself. The application does not know which plugin holds it.

- **形态**：对象
- **出处**：[桌面应用：agent 给应用加东西](../../product/desktop-application/design.md#agent-给应用加东西)（rev 22）
- **别混**：不是服务端借给 Plugin 的口，那些口进的是一个领域的入口，以调用的那个人的名义行事；设备口进的是这台设备，由人当面指定对象。不是协议：协议是 Plugin 的界面向服务端发的调用

### UL-observation-lend · 观测出借 · Observation Lend

> **中**：**一份「此刻让一份 Plugin 的界面连续看这台设备上的一个目标」的许可**。目标是一个窗口、一块屏或屏上的一块，只由人在应用的选择框里指定。
> 它活着时，目标外沿一直有应用画的标记；人可以让它先别看或不看了。目标没了、系统不许读屏幕了、拿着它的界面没了，它就结束。
>
> **EN**: **A grant that lets the interface of one plugin watch one target on this device continuously, for now.**
> The target is a window, a screen or a region of a screen, and only the person chooses it, in the application's
> own picker. While the grant lives, the application draws a mark around the target; the person can pause it
> or end it. It ends when the target is gone, when the system no longer permits screen reading, or when the
> interface that holds it is gone.

- **形态**：对象
- **出处**：[桌面应用：agent 给应用加东西](../../product/desktop-application/design.md#agent-给应用加东西)（rev 22）
- **别混**：不是[观测框](interaction-and-dispatch.md#ul-observation-frame--观测框--observation-frame)，那是人拿着形按住 ⌘ 时围住一个窗口的框，读的是一次。不是屏幕截图的工具调用，那是 agent 自己发起的一次
- **注意**：它的寿命不跟着通话。通话结束时由拿着它的 Plugin 自己放掉

### UL-isolated-page · 隔离页 · Isolated Page

> **中**：**桌面应用借给一份 Plugin 的界面代码的一个框，用来画一段不是它自己写的 HTML**。里面的 HTML 可以一边写一边画，写完之后脚本才跑。它的样子和应用一致。它读不到应用的页面、登录与别的画，也够不着这台电脑上的服务。它能对外说的只有一样：交给这份 Plugin 一个值，值上带着「是不是人刚刚动过」。
>
> **EN**: **A frame that the desktop application lends to the interface code of one plugin, to draw HTML that the
> plugin did not write itself.** The HTML can be drawn while it is still being written; its scripts run only
> when it is whole. It looks like the application. It cannot read the page of the application, the login or
> another isolated page, and it cannot reach a service on this computer. The one thing it can say to the
> outside is a value it hands to the plugin, marked with whether a person has just acted in it.

- **形态**：对象
- **出处**：[桌面应用：agent 给应用加东西](../../product/desktop-application/design.md#agent-给应用加东西)（rev 22）
- **别混**：不是[设备口](#ul-device-port--设备口--device-port)，那给的是这台设备的一样能力。不是会话右栏的网页预览，那是窗口里单独的一个视图，同一时刻只有一个；隔离页是页面里的一个框，可以有许多。不是沙箱，那是 agent 的动作在哪里跑
- **注意**：里面交出来的值是不可信的数据。「是不是人刚刚动过」由应用写，里面的脚本改不了

返回[统一语言入口](../README.md) · [全部词条索引](../index.md)
