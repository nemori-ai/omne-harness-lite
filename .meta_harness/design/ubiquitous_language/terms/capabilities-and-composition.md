# 能力与构成

### UL-model-adaptation-binding · 模型适配绑定 · Model Adaptation Binding

> **中**：一次模型调用所持有的适配属性，指明其公共实现、家族规则与模型窄定义的精确版本，以及采用的配置。同一个绑定内的规则和配置不随后续更新变化。
>
> **EN**: The adaptation attribute held by a model invocation, identifying the exact versions of its shared implementation, family rules and narrow model definition, together with the adopted configuration. Rules and configuration in one binding do not change after later updates.

- **形态**：属性
- **出处**：[现行词义](../index.md)
- **别混**：与模型档案的范围身份、凭据以及 Cordis fiber 实例身份不同；不是独立领域对象。

### UL-model-prefix-cache-policy · 模型前缀缓存策略 · Model Prefix Cache Policy

> **中**：模型适配绑定中控制上游请求前缀缓存的配置属性，明确自动或显式方式及适用配置。该配置不代表上游已写入或读取缓存。
>
> **EN**: The configuration attribute of a model adaptation binding that controls upstream prompt-prefix caching, specifying automatic or explicit mode and its applicable configuration. Configuration does not establish that the upstream has written or read a cache.

- **形态**：属性
- **出处**：[现行词义](../index.md)
- **别混**：与完整响应缓存、缓存命中事实和本系统持久化日志不同。

**这一卷回答：agent 由什么构成，以及它因此能做什么。**

收在这里的是**被持有、被组装的那些东西**，以及它们之间的构成关系。
**这些东西怎么在主体之间流动**归[流转与授权](circulation-and-entitlement.md)，
**它们的值怎么被算出来**归[作用域与求值](scope-and-resolution.md)。

词条格式与准入判据见 [conventions](../conventions.md)。

## 三样东西

### UL-asset · 资产 · Asset

> **中**：**约束 agent 由什么组装而成、从哪里被触达、以及推进时在哪些位置插手**的那一类对象。
> 它是三样东西里**唯一独立存在的对象**；
> [设置](#ul-setting--设置--setting)与[权限](#ul-permission--权限--permission)是它的**两种属性**。
> **目录保留[八个列项](#八类资产)，Connector 的资产存在性搁置，其余七类继续成立；[模型供应商](#ul-model-provider--模型供应商--model-provider)、[转换件定义](#ul-converter-definition--转换件定义--converter-definition)与 [Web 搜索配置](#ul-web-search-configuration--web-搜索配置--web-search-configuration)也有各自的资产类别。**
>
> **EN**: The class of objects that **constrains what an agent is assembled from**,
> **through which channels it can be reached**, and **where things may be inserted as
> its loop advances**. It is the only one of the three that exists as an object in
> its own right; settings and permissions are two kinds of **attribute on** it.
> **The catalog retains eight entries; Connector is on hold pending a decision on whether it remains an asset, while the other seven remain in scope. Model providers, converter definitions and Web search configurations each have their own asset category.**

- **目录状态**：Connector 的资产存在性及相关设计搁置，其余七类继续成立；保留的 Connector 列项不是当前交付承诺。[模型供应商](#ul-model-provider--模型供应商--model-provider)不在八个列项里，归[资产与规则的类别清单](../../product/assets-and-rules/design.md#产品需求描述)（rev 10）。[转换件定义](#ul-converter-definition--转换件定义--converter-definition)也不在八个列项里，归[媒体：转换件可以换](../../product/media/design.md#转换件可以换)（rev 2）。Web 搜索配置归[工具执行：选择 Web 搜索引擎](../../product/tool-execution/design.md#web-search)（rev 20）。
- **形态**：对象
- **出处**：[PF-001 §4 设置、权限、资产](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-001-identity-scope-and-agent-constraints/design.md#设置权限资产)（rev 26） · [资产的种类](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-001-identity-scope-and-agent-constraints/design.md#资产的种类)（rev 26）
- **别混**：知识、经验、报告、附件与文件**都不是资产**——它们是 agent **读写的对象**，**不参与组装**
- **注意 ①**：判据是**它在 agent definition 里（或经 agent 所用的工具、模型档案引用）被声明、被持有、被授权、按层级求值**——**这四件事**，不是「它提供动作」
- **注意 ②**：**规格里的「资产记录」指的是同一个[能力标识](scope-and-resolution.md#ul-capability-identifier--能力标识--capability-identifier)下的一份具体资产**——所有者、来源、草稿与版本线都挂在它身上；它是本条身份的下层，**不另立词条**。**草稿是它身上还没发布的那份内容**，[不是版本](#ul-asset-version--资产版本--asset-version)，也不另立

### UL-setting · 设置 · Setting

> **中**：由功能拥有者声明、用于决定该功能怎样工作的可配置事项。设置可以独立使用，也可以作为资产声明的一部分组合使用。定义规定含义及合法值；配值受其配置目标的管理资格、来源和生命周期约束，求值不授予动作许可。
>
> **EN**: A configurable aspect of how a capability works, declared by its owner. A setting can be used independently or composed into an asset definition. Its declaration defines meaning and valid values. Assignments follow the management authority, sources and lifetime of their target; evaluation does not authorize an action.

- **形态**：属性
- **出处**：[资产与规则：设置独立使用与资产组合](../../product/assets-and-rules/design.md#settings-composition)（rev 20）
- **注意 ①**：资产设置的配值依附合法持有；独立设置不要求创建资产或持有。两者复用设置契约，不复用未经采用的资格或来源链。
- **注意 ②**：资产声明哪些部分可配置。未声明部分仍按资产编辑与发布规则维护；配值不改写已发布定义。
- **注意 ③**：属性锁、持有替换锁和定义的不可替换声明分别处理；不得因同名而合并。
- **注意 ④**：设置项类别规定允许来源，专有含义及采用时点由功能拥有者维护。
- **注意 ⑤**：资产替换不转移原资产配值和秘密；持久配值不随运行提供者撤除而删除。

### UL-experimental-setting · 实验项 · Experimental Setting

> **中**：一项声明为尚未定型的[设置](#ul-setting--设置--setting)。它的缺省值等于没有这项能力时的行为，声明里写明风险、负责人与复核版本；到复核版本时，它转正、撤掉，或写明理由延期。
>
> **EN**: A setting that is declared as not yet settled. Its default equals the behavior without the capability. Its declaration states the risk, the owner and the release at which it is reviewed. At that release it graduates, is withdrawn, or is extended with a stated reason.

- **形态**：属性
- **出处**：[资产与规则：能力还没定型时，先当实验项给用户选](../../product/assets-and-rules/design.md#experimental-settings)（rev 20）
- **别混 ①**：不是项目的研发阶段政策。那说的是整个项目处在什么阶段，这说的是一项能力让不让用户选
- **别混 ②**：不是权限。打开一项实验不授予任何动作的许可

### UL-settings-target · 设置目标 · Settings Target

> **中**：**一组[设置](#ul-setting--设置--setting)配在其上的那个东西。**
> 有两种：跟着一份[资产持有](circulation-and-entitlement.md#ul-asset-holding--资产持有--asset-holding)的，它的当前事实取自这份持有；
> 独立的，由受信的拥有者开通与退役，和任何资产无关。
> 一项设置在界面上归「资产」还是归「设置」，只看它的设置目标是哪一种。
>
> **EN**: **The thing that a group of settings is configured on.** There are two kinds. One kind
> follows an asset holding and takes its current facts from that holding. The other kind is
> independent: a trusted owner opens it and retires it, and it is not related to an asset.
> Whether the interface shows a setting entry under Assets or under Settings depends only on
> the kind of its settings target.

- **形态**：对象
- **出处**：[资产包组规格「设置：目标拥有者与来源」](../../../../packages/assets/SPEC.md#设置目标拥有者与来源)（PanQiWei 2026-11-17 交办定义，卡 #1332）
- **别混**：不是设置项：设置项是目标上的一项。不是配值的来源：来源说的是一项的值由哪一层给出。
- **注意**：一个设置目标由它的完整身份认出，配值与操作历史挂在这个身份上；退役的独立目标不能以同一完整身份再开通。

### UL-setting-category · 设置项类别 · Setting Category

> **中**：功能拥有者声明一项[设置](#ul-setting--设置--setting)时**必须标上的那个类别**，
> 取值恰为四个：**偏好**（改错顶多难用）、**绑定**（指向本系统内另一份资产或一个位置）、
> **落点与身份**（东西在哪执行、连到哪、送到哪、以谁的名义、用哪把凭据）、**治理**（管别的设置与权限怎么起作用：禁用、`immutable`、连接件的触发会话的默认运行模式）。
> 类别参与确定允许来源。对资产设置，落点与身份类、以及治理类里除禁用之外的项，
> [工作区](scope-and-resolution.md#ul-workspace--工作区--workspace)那一级一概配不了，加载时与权限一起滤掉。
> 判一项归哪类问两句：**改了会不会换掉这次运行要过的那道权限门、或改变一道已放行的权限实际放出去的是什么——会，就是落点与身份**；
> **改的若是那道门自己怎么判**（锁不锁得住、「本该问人」的那一刻是拒、是算、还是放）**——就是治理**。
>
> **EN**: The class a capability owner **must assign to each setting entry it declares**, drawn from
> exactly four values: **preference** (a wrong value is at worst inconvenient), **binding**
> (points at another asset or a position inside this system), **placement and identity**
> (where something runs, connects or delivers, on whose behalf, with which credential), and
> **governance** (how other settings and permissions take effect: disable, `immutable`, a
> connector's default run mode for triggered sessions). The category constrains permitted sources.
> For asset settings, placement-and-identity entries and every governance entry other
> than disable can never be set by the workspace level; they are filtered at load time together
> with permissions. Two tests classify an entry: **would changing it change which permission
> gate this run passes through, or what an already-granted permission actually lets out — if so,
> placement and identity**; **does it change how that gate itself decides** (whether a lock
> holds, what happens at the moment a person should be asked) **— if so, governance**.

- **形态**：属性
- **出处**：[资产与规则：设置组合](../../product/assets-and-rules/design.md#settings-composition)（rev 20）；[PF-002 §5.2 设置项分四类](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#设置项分四类资产声明每一项时必须标类别)（rev 32）
- **别混**：与[能力标识](scope-and-resolution.md#ul-capability-identifier--能力标识--capability-identifier)里的「类别」不是一回事——
  那是**资产**的类别（工具、技能、模型供应商……），这是**设置项**的四类之一；正文里裸写「类别」指前者
- **注意**：工作区**自己带来的**资产，其落点类声明随资产一起来——这条限定挡的是**改别人资产的落点**。独立设置按其目标策略确定来源，不自动继承资产层序。

### UL-permission · 权限 · Permission

> **中**：[资产](#ul-asset--资产--asset)的一种属性，约束 agent **能执行什么动作、边界在哪**。
> 每一层对它能做两件事之一：**锁下一个允许集合**（一道界），或**不锁、只挑一个值**。
> 各层的界按[收窄](scope-and-resolution.md#ul-scope-composition-semantics--作用域合成语义--scope-composition-semantics)取交集，
> **更外层锁下的界，更具体的一层突破不了**；界内取哪一个，由最具体的、挑在界内的那一层定。
> **配成「禁止」的，锁不锁都是界。**
>
> **EN**: A kind of attribute on an asset, constraining **which actions the agent may
> perform and where the boundary lies**. Each layer may do one of two things with it:
> **lock a set of permitted values** (a bound), or **pick a single value without locking**.
> Bounds combine by **narrowing** — their intersection across layers — so **a bound locked
> further out cannot be broken by a more specific layer**; within the bound, the value is
> the one picked by the most specific layer whose pick falls inside it. **Setting "forbid"
> is a bound whether locked or not.**

- **形态**：属性
- **出处**：[PF-001 §4 设置、权限、资产](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-001-identity-scope-and-agent-constraints/design.md#设置权限资产)（rev 26） · [§6.2](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-001-identity-scope-and-agent-constraints/design.md#62-三种合成语义)（rev 26） · [PF-002 §5.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#53-两个例子两种合成)（rev 32）
- **别混**：**不是[租户角色](subjects-and-ownership.md#ul-tenant-role--租户角色--tenant-role)**——角色是**身份**的属性，权限是**资产**的属性
- **注意 ①**：**执行权限取值变化本身不改变[动作空间](#ul-action-space--动作空间--action-space)**；已知能力失去使用资格时保留不可用条目，未曾纳入的能力继续按资格筛选
- **注意 ②**：**不锁的配值不是界**——组织配「问一下」而不锁，成员挑「自动」就生效；组织要守的边界必须锁（「禁止」除外）
- **注意 ③**：**同标识替换之后，外层为这个身份锁下的界照样管着替换它的那一份**；那一份少声明了锁住的某一项，那一项按最严算（[PF-002 §5.5](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#替换是一条路径不是一扇后门)）
- **注意 ④**：**权限项有哪几项由资产的类别定，作者不能自加**；[「谁可以使用它」](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#谁可以使用它是各类资产共用的一项权限)是各类共用的一项

## 八类资产

### UL-skill · 技能 · Skill

> **中**：**一段可复用的工作方法**——告诉 agent「遇到这类事情该怎么做」。
> 主体是**可读的指引正文**，可以带上所需的资源文件。
> **读取一个 skill 不等于运行它带的脚本**，也不自动装载它的全部附件。
>
> **EN**: **A reusable way of working** — telling the agent how to handle a class of
> situations. Its substance is **readable guidance text**, optionally accompanied by
> resource files. **Reading a skill is not running the scripts it carries**, nor does
> it automatically load all of its attachments.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[Skill 产品：产品需求描述](../../product/skills/design.md#产品需求描述)（rev 13）
- **别混**：Skill 说**怎么做**，[Tool](#ul-tool--工具--tool) 是**做的那个动作**。「代码审查该看哪些地方」是 skill，「读文件」是 tool
- **别混 ②**：**不是 [MCP 技能](reach-and-availability.md#ul-mcp-skill--mcp-技能--mcp-skill)**。MCP 技能由 MCP 接入点的对端经连接提供，不是资产，没有持有、版本与发布
- **注意**：它的**说明**是触发与路由的依据——[常驻](reach-and-availability.md#ul-residency--常驻--residency)时进系统提示词的是 name 与说明，`Skills().search` 按它找，替换件换掉的也是它；正文与资源按需取
- **能组合**：Tool

### UL-meta-skill · 元技能 · Meta Skill

> **中**：官方层发行的、教 agent 怎样写 [Skill](#ul-skill--技能--skill) 的那份 Skill。
> 它是一份普通的 Skill，没有特殊机制，按普通 Skill 发现、读取与治理。
> 与别的官方资产一样，不能被同名的 Skill 盖住。
>
> **EN**: The Skill, shipped at the official layer, that teaches the agent how to write a Skill.
> It is an ordinary Skill with no special mechanism, and it is discovered, read and governed like
> any other Skill. Like every official asset, it cannot be shadowed by a Skill of the same name.

- **形态**：变体（父：[技能](#ul-skill--技能--skill)）
- **出处**：[Skill 产品：元技能](../../product/skills/design.md#元技能)（rev 13）
- **别混**：租户自己写的、同样教人写 Skill 的 Skill 不是元技能

### UL-tool · 工具 · Tool

> **中**：**一个可被调用的动作。**它的身份是**这一类里的那个 name**。工具资产只带身份、治理声明与实现引用。参数形状、说明、返回形状由资产引用的实现提供。系统装载实现时，把资产与实现合成[工具定义](execution-and-outcome.md#ul-tool-definition--工具定义--tool-definition)。
> 同一个 name 下，组织、租户、工作区各层可以各持有一份资产，按[来源层](scope-and-resolution.md#ul-source-layer--来源层--source-layer)的层序彼此替代；官方有的 name，别的层替代不了。各份资产可以引用不同的实现，参数形状也可以不同。
> 一个 tool 可以是**多命令**的，而**整套命令在组装时只占一个[槽位](#ul-prompt-slot--提示词槽位--prompt-slot)**。
>
> **EN**: **One invocable action.** Its identity is **its name within this kind**. A tool asset carries
> only the identity, the governance declarations and a reference to an implementation. The
> referenced implementation supplies the argument shape, the description and the result shape.
> When the system loads the implementation, it derives the tool definition from the asset and
> the implementation. Under one name, the organization, tenant and workspace layers may each hold
> an asset, and these stand in for one another by source-layer order. A name that the official
> layer has cannot be taken over by another layer. Each asset
> may reference a different implementation, with a different argument shape. A tool may be
> **multi-command**, and **the whole command set occupies a single slot** at assembly time.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[PF-002 §4 Tool](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#tool)（rev 32）；资产、实现与定义的分工见已采用的 [RFC-0012 对象链](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#对象链)
- **别混**：**子命令是 tool 的内部结构，不是独立资产**——随这个 tool 一起被持有、配置与授权
- **⚠️ 别混**：**「工具」这个词指三样东西，寿命各不相同**——
  [工具定义](execution-and-outcome.md#ul-tool-definition--工具定义--tool-definition)（装载时派生）、
  动作空间里的那个条目（会话已知能力，供各次 agent runtime 使用；条目是常驻工具时，它的名字与参数形状在会话内不变，见[常驻工具集合](reach-and-availability.md#ul-resident-tool-set--常驻工具集合--resident-tool-set)）、
  [工具执行](execution-and-outcome.md#ul-tool-execution--工具执行--tool-execution)（计算资源，**绑会话**）。
  **本条说的是它作为一类资产**
- **注意**：本系统把 Tool 定为**顶层资产**，与前身 `omne-next` 把它归为「组件」**有意相反**
- **能组合**：Skill

### UL-mcp · MCP · MCP

> **中**：**一个外部工具来源的接入点。**接进来之后，它提供的动作可被 agent 使用。
> **接入点本身是资产，它带来的那些动作不单独成为资产**——随它一起被持有、授权与治理。
> **对端的可用性与版本不由本系统掌握**：它提供的动作可能今天有明天没有，**而这不是故障**。
> **一个接入点在工具入口里是一个[工具条目](reach-and-availability.md#ul-tool-entry--工具条目--tool-entry)：一个多命令工具，对端的每一个动作是它的一个命令**，经 MCP 登记的[工具条目来源](reach-and-availability.md#ul-tool-entry-source--工具条目来源--tool-entry-source)交出。
> 动作一般不常驻，经取用入口发现；**例外是标了[常驻](reach-and-availability.md#ul-residency--常驻--residency)的接入点，它在采用点成为一条常驻工具，命令是它此刻的动作**。
> 动作集**按当下事实现算，清单变了下一次发现就不同；每一次[执行尝试](agent-runtime-loop.md#ul-run-attempt--执行尝试--run-attempt)开始前同样与可用性一起重算；合法显式刷新可更新后续采用值，已知身份保留、单次调用输入固定**。
> 对端服务在本系统之外运行，本系统只按地址与它通信。
>
> **EN**: **An access point to an external source of tools.** Once connected, the
> actions it offers become usable by the agent. **The access point is the asset; the
> actions it brings are not assets of their own** — they are held, authorized and
> governed along with it. **Availability and versioning on the far side lie outside
> this system's control**, so an action present today may be gone tomorrow — **and
> that is not a fault**. **One access point is one tool entry in the tool entry point: a
> multi-command tool, and each action on the far side is one of its commands.** The tool
> entry source that MCP registers hands it over. Actions are
> normally not resident and are found through the discovery entry; **the exception is an
> access point marked resident, which becomes one resident tool at the adoption point, its commands
> being the actions it offers then**.
> The action set is **computed from the facts at the moment, so a changed catalog shows at
> the next discovery; it is also recomputed before each run attempt together with availability;
> lawful explicit refresh may update later uses while known identities remain and each started call keeps its inputs**.
> The far-side service runs outside this system, which talks to it only by its address.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[PF-001 §4 资产的种类](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-001-identity-scope-and-agent-constraints/design.md#资产的种类)（rev 26） · [PF-002 §4 MCP](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#mcp)（rev 32） · [PF-006 §6.13](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#613-mcp-接入点带来的动作)（rev 24） · [MCP 产品需求描述](../../product/mcp/design.md#产品需求描述)（rev 9）
- **别混**：Tool 是**一个动作**，MCP 是**一批动作的来源**——**MCP 本身不可被调用**
- **注意**：它连对端用的是 [MCP 凭据](#ul-mcp-credential--mcp-凭据--mcp-credential)，挂在持有上，不是[模型凭据](#ul-model-credential--模型凭据--model-credential)
- **注意 ③**：接入点还可以带来 [MCP 事件类型](reach-and-availability.md#ul-mcp-event-type--mcp-事件类型--mcp-event-type)与 [MCP 技能](reach-and-availability.md#ul-mcp-skill--mcp-技能--mcp-skill)。它们和动作一样不单独成为资产，随接入点一起被持有、授权与治理
- **注意 ②**：正文里的「接入点」「MCP 接入点」指的就是本条。命令型（stdio）接入不在 `0.0.0 → 0.1.0` 阶段，见出处
- **弃用**：~~「端点」~~、~~Endpoint~~（指本条时；指对端地址时不是术语）
- **能组合**：**不组合任何资产**

### UL-connection-target · 连接目标 · Connection Target

> **中**：**[MCP](#ul-mcp--mcp--mcp) 接入点的一项[落点与身份类](#ul-setting-category--设置项类别--setting-category)设置：这个接入点连到对端的哪里。**
> 它与 [MCP 凭据](#ul-mcp-credential--mcp-凭据--mcp-credential)一起决定这个接入点接的是哪一处、以哪个账号进门；
> 各层按持有配值，**工作区那一级配不了它**。**它不是接入点的身份**——身份是接入点的 name。
>
> **EN**: **A placement-and-identity setting on an MCP access point: where on the far side the access
> point connects.** Together with the MCP credential it decides which endpoint the access point reaches
> and under which account it gets in; layers assign it through their holdings, and **the workspace level
> cannot set it**. **It is not the access point's identity** — that is the access point's name.

- **形态**：属性
- **出处**：[PF-002 §4 MCP](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#mcp) ·
  [§5.2 设置项分四类](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#设置项分四类资产声明每一项时必须标类别)（rev 32）
- **别混**：**不是[投递目标](interaction-and-dispatch.md#ul-inbound-target--投递目标--inbound-target)**——那是连接件把外面的消息送进哪个会话，方向相反
- **注意**：连不上（含凭据还没取或已失效），这个接入点带来的动作[一律不可用](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#接入点连不上它的动作就是不可用)（PF-006 rev 23）

### UL-connector · 连接件 · Connector

> **中**：**一个外部消息来源的接入件**，把外部的消息送进来。
> **八类里只有它回答「agent 从哪里被触达」**——另外六类回答「agent 能做什么、怎么做」，
> [拓展件](#ul-loop-extension--拓展件--loop-extension)回答「推进的时候在哪些位置插手」。
> **只能送消息进来**——没有数据读取面，也没有管理面。
> **它带身份鉴权**：接对面服务的哪个账号（鉴权绑定），是持有上的一项[落点与身份类设置](#ul-setting-category--设置项类别--setting-category)，
> **只在租户那一层配**，随租户身份不同而不同。它的权限只有一项：**能不能安装**。
> **它声明一份事件目录**——它会送进来的每一种[连接件事件类型](#ul-connector-event-type--连接件事件类型--connector-event-type)；每条送进来的消息恰属其中一种，持有上以[事件订阅](#ul-event-subscription--事件订阅--event-subscription)选其中哪几种真的送进来，目录外与未订阅的受理时拒绝、看得见。
> **外部的事进到会话里有两种投递方式，动作主体不同**：① **已有的会话开口接收**——它这一侧的配置是[投递目标](interaction-and-dispatch.md#ul-inbound-target--投递目标--inbound-target)（送进哪一个已有的会话）；② **它送来的事件经受理开出一个新会话**——它这一侧的配置是**触发会话的默认运行模式**（持有上必配的一项[治理类设置](#ul-setting-category--设置项类别--setting-category)，哪一层都没给过的开不出新会话，作者默认不算），新会话怎么建归会话那一块。
> **送进来的消息以谁的身份处理，不是权限，是一条固定规则**：按它落进的那个会话创建那一刻捕获的租户身份，对面那个账号只作来源留在消息上；两种投递方式都照这一条。**外部内容只说得出自己是目录里的哪一种**，进哪个会话、开不开新会话、以谁的身份、按什么运行模式它一样都选不了。
>
> **EN**: **An inbound attachment for an external message source**, delivering outside
> messages into the system. **Of the eight, only this one answers how the agent can
> be reached**: six answer what an agent can do and how, and a loop extension answers
> where to intervene as the agent proceeds. It can **only deliver messages inward** — it
> exposes no data-read surface and no management surface. **It carries identity
> authentication**: which account on the far side it binds to (the authentication binding) is a
> placement-and-identity setting on the holding, **configured at the tenant layer only**, differing
> per tenant identity. Its one permission is **whether it may be installed**. **It declares an event
> catalog** — every connector event type it can deliver; each delivered message belongs to exactly one,
> the holding's event subscription picks which of them are actually delivered, and anything outside the
> catalog or unsubscribed is refused at intake, visibly. **There are two delivery modes, with different
> acting subjects**: ① **an existing session opens itself to receive** — the connector-side configuration
> is the inbound target (which existing session); ② **an event it delivers opens a new session through
> intake** — the connector-side configuration is the **default run mode for triggered sessions** (a
> governance setting the holding must supply; a connector no layer has ever given it to cannot open a
> session, and the author's default does not count), while how that session is created belongs to the
> session topic. **Whose identity an incoming message is handled under is not a permission but a fixed
> rule**: the tenant identity the receiving session captured at creation; the far-side account is kept on
> the message as its source only; both modes follow it. **External content can only say which catalog
> type it is** — never which session, whether to open one, under whose identity or in which run mode.

- **产品状态**：搁置，不恢复（2026-11-30，[C-87](../conflicts.md#c-87连接件的投递方式与投递去处)、[C-98](../conflicts.md#c-98连接件的事件目录与-mcp-事件类型)）：外面的事经 MCP 接入点与[通知来源](interaction-and-dispatch.md#ul-notification-source--通知来源--notification-source)进来。本条及关联的事件目录、订阅、投递与创建入口只留作读旧文档时查词，不构成交付承诺。
- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[PF-001 §4 资产的种类](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-001-identity-scope-and-agent-constraints/design.md#资产的种类)（rev 26） · [PF-002 §4 Connector](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#connector) · [两种投递方式](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#两种投递方式动作主体不同) · [触发会话的默认运行模式](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#触发会话的默认运行模式)（rev 32）
- **注意 ①**：**一人多账户不立新对象**——同一租户身份要接同一服务的两个账号，就是两份 name 不同的连接件
- **注意 ②**：「能不能安装」的取值与其余「谁可以……」[同一种](circulation-and-entitlement.md#ul-usable-by--谁可以使用它--usable-by)：一组租户角色，外加一个「自己」
- **别混**：MCP 是**我出去调它**，Connector 是**它进来找我**
- **能组合**：**不组合任何资产**
- **注意 ③**：**事件目录不是它的身份**——身份仍是 name，换一份实现目录可以不同；消息包整份随信封进来（厚信封），只送一个标识回头去拉本版不支持
- **注意 ④**：**② 那一路本 topic 只定它存在与它这一侧的配置**——受理怎么开新会话、同一件事来两次怎么办归 [PF-014](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-014-inbound-intake-and-queueing/design.md#57-穷举一什么会让队列从空变成非空)（rev 14）；新会话以哪个 agent definition、哪个租户身份建归 PF-015；同一份连接件的一条事件走哪一路由什么决定，PF-002 记为待裁（D-6）
- **注意 ⑤**：触发会话的默认运行模式**只管此后开出来的新会话**，与 ① 那一路无关；租户可调，组织的值与锁照默认与强制那一套管着；工作区配不了

### UL-connector-event-type · 连接件事件类型 · Connector Event Type

> **中**：**一份[连接件](#ul-connector--连接件--connector)在正文里声明的、它会送进来的一种外部事件：一个类型名、一段说明、一个消息包形状。**
> 目录由作者定、随正文走；**每条送进来的外部消息恰属于其中一种**，不在目录里的类型受理时拒绝。
> 说明是给模型读的：被订阅的那几种，说明进组合了这份连接件的 agent 的上下文。
>
> **EN**: **One kind of external event a connector declares in its body that it can deliver: a type name,
> a description and a payload shape.** The catalog is authored and travels with the body; **every
> delivered message belongs to exactly one declared type**, and an undeclared type is refused at intake.
> The description is for the model: for the subscribed types it enters the context of any agent that
> composes this connector.

- **形态**：属性（连接件正文的一项声明；与工具定义里的命令表同一种东西）
- **出处**：[PF-002 §4 事件目录与事件订阅](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#事件目录与事件订阅)（rev 32）
- **别混**：不是[入站到达](interaction-and-dispatch.md#ul-inbound-arrival--入站到达--inbound-arrival)——到达是一次事实，类型是它属于哪一类
- **注意 ①**：消息包**整份随信封进来**（厚信封）；连接件没有读取面，接收方无处回拉
- **注意 ②**：**目录不是连接件的身份**——换一份实现，目录可以不同；目录是结构化的，说明给模型读、形状给受理对

### UL-event-subscription · 事件订阅 · Event Subscription

> **中**：**一份连接件持有上的一项设置：目录里哪几种[连接件事件类型](#ul-connector-event-type--连接件事件类型--connector-event-type)真的送进来。**
> 取值是目录的子集；作者可给默认，组织层与租户层各配各的，**只在持有那一侧求值**——工作区与会话那两级没有它的值；**agent 不在运行时改它**——它是持有它的那几层配的值，不是 agent 的动作。
> 类别是**偏好**。
>
> **EN**: **A setting on a connector holding: which of the declared connector event types are actually
> delivered.** Its value is a subset of the catalog; the author may give a default, and the organization
> and tenant layers each configure their own, **evaluated on the holding side only** — the workspace and
> session levels carry no value for it. **An agent never changes it at run time** — it is a value assigned
> by the layers holding the connector, not an agent action. Its category is **preference**.

- **形态**：属性（一项[设置](#ul-setting--设置--setting)）
- **出处**：[PF-002 §4 事件目录与事件订阅](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#事件目录与事件订阅) · [§5.2 设置项分四类](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#设置项分四类资产声明每一项时必须标类别)（rev 32）
- **注意 ①**：未订阅的类型送来，受理拒绝，不是静默丢弃
- **注意 ②**：组合了这份连接件的 agent，上下文里**只带被订阅的那几种**的说明——怎么带归 PF-010

### UL-loop-definition · 环定义 · Loop Definition

> **中**：一份 [Agent Loop](agent-runtime-loop.md#ul-agent-loop--agent-loop--agent-loop) 的**资产**：一张[环图](agent-runtime-loop.md#ul-loop-graph--环图--loop-graph)、一句说明，
> 加上它声明的 [Loop 拓展点](agent-runtime-loop.md#ul-loop-extension-point--loop-拓展点--loop-extension-point)。
> **发布出不可变的版本**；一个会话选了它，之后开始的每一次 [Agent 执行](agent-runtime-loop.md#ul-agent-execution--agent-执行--agent-execution)在开始时钉住当时的那一版。
>
> **EN**: An **asset** that holds one agent loop: a loop graph, a one-line summary, and the loop
> extension points it declares. **It is published as immutable versions**; once a session
> selects it, each agent execution that starts afterwards pins the version current at its start.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[产品页 可替换的环](../../product/agent-progression/design.md#可替换的环)（rev 22）；负责人 2026-11-26、2026-11-28、2026-12-02
- **⚠️ 别混 ①**：**它不是 [Agent 定义](#ul-agent-definition--agent-定义--agent-definition)**——
  Agent 定义说这个 agent 是谁、能用什么；环定义说一次执行怎样往前推。同一个 Agent 定义可以跑在不同的环上，
  同一个环可以被几份 Agent 定义用；Agent 定义写缺省的环与许用的范围
- **⚠️ 别混 ②**：**它不是[工作流定义](#ul-workflow-definition--工作流定义--workflow-definition)**——两者装的是同一种环图；
  环定义被会话选来推进它的每一次执行，工作流定义被按名字发起、跑一次、交回一个结局
- **注意**：会话选了哪个环，是会话的事实；一次执行用的是哪一版，是那次执行的事实。两者分开查
- **弃用**：~~环的脚本~~。环的内容是数据，不是一段要运行的程序

### UL-workflow-definition · 工作流定义 · Workflow Definition

> **中**：一份可以按名字发起的[动态工作流](interaction-and-dispatch.md#ul-dynamic-workflow--动态工作流--dynamic-workflow)的**资产**：
> 一张[环图](agent-runtime-loop.md#ul-loop-graph--环图--loop-graph)，加上输入的形状与结局的形状。**发布出不可变的版本**；每次发起钉住当时的那一版。
>
> **EN**: An **asset** that holds one dynamic workflow that can be launched by name: a loop
> graph plus the shape of its input and the shape of its outcome. **It is published as
> immutable versions**; each launch pins the version current at that moment.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[官方工具：存下来再用](../../product/official-tools/design.md#存下来再用)（rev 39）
- **别混**：**不是[环定义](#ul-loop-definition--环定义--loop-definition)**——它不被会话选，也不声明拓展点；
  它的环图里没有对话那一组节点，也没有[到人的节点](agent-runtime-loop.md#ul-person-node--到人的节点--person-node)
- **注意**：当场交出去跑的一张图与存下来的这一份是同一种数据，差别只在有没有人持有它

### UL-loop-extension · 拓展件 · Loop Extension

> **中**：挂在某个 [Loop 拓展点](agent-runtime-loop.md#ul-loop-extension-point--loop-拓展点--loop-extension-point)上的**一段判断或动作**。
> 它声明自己**挂在哪个位置**、**管哪些情形**，以及自己的**[干预力](agent-runtime-loop.md#ul-intervention-power--干预力--intervention-power)**——
> 只观察 / 可改写 / 可否决——**没有「放宽」一档**，拓展件不能把「问一下」变成放行。
> **可否决那一档含「落一张[决策卡片](interaction-and-dispatch.md#ul-decision-card--决策卡片--decision-card)等人」**：拓展件用的是 loop 自己等外部应答的那个原语，与主流程共用。
> **它是 opt-in 的可插拔服务**：不可用（它依赖的服务用不了、它自己起不来）时，**按它的[拓展件不可用处置](agent-runtime-loop.md#ul-extension-unavailability-policy--拓展件不可用处置--extension-unavailability-policy)办**——
> 租户挂上的默认跳过（视作已卸载，这一次这个位置没有它），注册时可声明为否决；系统自带的由预先声明的指定挂件顶上；哪一种都在日志里看得见。
> 可用却运行时报错，按它那一类的处置策略办，「可否决挂了当否决」是可否决一档的默认策略。
> **同一个位置可以挂多个拓展件，各干各的；先后由[一次经过](agent-runtime-loop.md#ul-extension-point-pass--一次经过--extension-point-pass)开始时确定的那条链决定。**
>
> **EN**: **A piece of judgement or action** attached to one loop extension point. It
> declares **which position it sits at**, **which cases it covers**, and its own
> **intervention power** — observe, rewrite, or veto; **there is no "relax" level**, an
> extension cannot turn "ask" into "allow". **Veto includes "drop a decision card and wait
> for a person"**: the extension uses the loop's own primitive for awaiting an external
> reply, shared with the main flow. **It is an opt-in pluggable service**: when unavailable
> (a service it depends on is down, or it fails to start) **its extension unavailability policy
> applies** — tenant-installed ones default to skip (treated as unloaded, absent from that position
> this time) and may declare veto at registration; system-provided ones are replaced by a
> pre-declared fallback extension; either way it is visible in the log. When available but failing
> at run time, it is handled by the policy for its kind, "a failed veto-capable extension counts as
> a veto" being that level's default. **Several extensions may sit at the same position, each doing
> its own thing; their order is the order of the chain fixed when one pass begins.**

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[PF-002 §4 Loop Extension](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#loop-extension) · [不可用处置是这一件自己的声明](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#不可用处置是这一件自己的声明)（rev 32） ·
  [PF-012 §4 拓展件](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#拓展件) · [§5.8](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#58-loop-拓展点)（rev 25）
- **注意 ④**：**不可用处置是这一件自己的一项声明，不是设置，也不是权限**——持有它的各层不给它配值、也收窄不了它；取值与谁能用哪一种归 PF-012。声明了否决，也要干预力求出来是可否决才算数
- **注意 ③**：**外来 hook**（Claude Code / Codex 格式）导入为拓展件时按其声明的输出能力定档；**工作区带来的一律只观察**
- **⚠️ 别混**：**它不是[拓展点](agent-runtime-loop.md#ul-loop-extension-point--loop-拓展点--loop-extension-point)**——
  **拓展点是位置，拓展件是挂上去的东西**。位置由[状态点](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#53-改日志的动作与纯派生的动作)推出、数目有限；**挂什么没有上限**
- **注意 ①**：**干预力是它的[权限](#ul-permission--权限--permission)，不是[设置](#ul-setting--设置--setting)**——
  **装一个拓展件、却只给它「只观察」，是成立的配法**
- **注意 ②**：**它只能靠改[会话日志](record-and-context.md#ul-session-log--会话日志--session-log)起作用**，不能不留痕地改变下一步
- **注意 ⑤**：**持有不等于运行**——每件拓展件有一项「运行」设置，缺省为关；这项设置为开且这份持有合法可用时，它才进入该租户的执行，见[产品页 扩展检查与权限](../../product/agent-progression/design.md#扩展检查与权限)（rev 6）
- **注意 ⑥**：**租户启用的拓展件不进模型上下文，所以它的变化不等[采用点](agent-runtime-loop.md#ul-adoption-point--采用点--adoption-point)**——从下一次经过起生效；Agent 定义组合的拓展件仍在采用点确定，出处同上
- **能组合**：**不组合任何资产**（同 [MCP](#ul-mcp--mcp--mcp) 与[连接件](#ul-connector--连接件--connector)）

### UL-modality-converter · 模态转换件 · Modality Converter

> **中**：**媒体把一份非文字内容转成别的表示的那套机制，由两样组成：一份[转换件定义](#ul-converter-definition--转换件定义--converter-definition)与它指名的[转换引擎](#ul-converter-engine--转换引擎--converter-engine)。**
> 定义是资产，写明处理哪种媒体、用哪个引擎、给什么参数、内容送到哪里；引擎是做转换的部件。
> **输入一个[内容块](record-and-context.md#ul-content-block--内容块--content-block)所指的原件，产出挂在原块上：一段纯文本 [transcript](record-and-context.md#ul-transcript--transcript--transcript)，另可有别的模态的[派生表示](record-and-context.md#ul-derived-rendering--派生表示--derived-rendering)（不能是文件块）。**
> 原块不动，不新增块，不另立对象。
> **什么时候转**：人发的媒体在上传完成之后、消息接纳之前转，不看当前模型。工具产出的媒体只在当前有效模型原生读不了它、而这种媒体有生效的转换件时转，由采用工具结果的一方在采用时转，表示随结果记入历史。Model 发送时不转。
> **一次转换的结局恰有四种**：
> 没有生效的转换件，原件照常保存，没有 transcript，这不算失败；
> 转出来了，至少有 transcript；
> 这份内容本身转不出（例如没有文字层的扫描件），原件照常保存，没有 transcript；
> 转换失败，即定义生效而引擎不可用、出错、超时或结果不合契约。
> **失败不冒充前三种**，也不用空白或捏造的文字冒充结果。
> 它不站在任何 Loop 拓展点上，不归 Model。它**不判断这次要不要转**、**不承诺无损**；内容可以被送出本机去转。正文在没有歧义处简称**转换件**。
>
> **EN**: **The mechanism by which Media turns one piece of non-text content into other
> representations. It has two parts: a converter definition and the converter engine that the
> definition names.** The definition is an asset. It states which kind of media it handles, which
> engine to use, which parameters to pass and where the content goes. The engine is the part that
> does the conversion. **The input is the original that a content block references. The outputs
> hang on the original block: one plain-text transcript, and optionally derived renderings in other
> modalities, never a file block.** The original block does not change. No block is added and no
> separate object is created. **When it converts**: media that a person sends is converted after the
> upload completes and before the message is accepted, whatever the current model is. Media that a
> tool produces is converted only when the current effective model cannot read it natively and a
> converter for that kind of media is in effect. The party that adopts the tool result does the
> conversion at adoption, and the representations go into the history with the result. Model does
> not convert at send time. **A conversion has exactly four outcomes**:
>
> - No converter is in effect. The original is kept with no transcript. This is not a failure.
> - Converted. There is at least a transcript.
> - The content itself cannot be converted, for example a scan with no text layer. The original is
>   kept with no transcript.
> - Conversion failed. The definition is in effect, but the engine is unavailable, returns an
>   error, times out or returns a result that breaks the contract.
>
> **A failure never passes as one of the other three**, and no blank or invented text stands in for
> a result. It stands at no loop extension point and does not belong to Model. It does **not**
> decide whether to convert this time, and it does **not** promise a lossless result. It can send
> the content off this machine for conversion. Short form in running text: *converter*.

- **形态**：总称
- **出处**：[媒体：为它准备别的表示](../../product/media/design.md#为它准备别的表示) ·
  [agent 拿到的媒体](../../product/media/design.md#agent-拿到的媒体) ·
  [转换件可以换](../../product/media/design.md#转换件可以换)（rev 6） ·
  [模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 17）
- **⚠️ 别混 ①**：**不是[结果卸载](execution-and-outcome.md#ul-result-offloading--结果卸载--result-offloading)**——
  那是把**太大**的工具结果换成占位、原件离开消息；转换件处理的是**读不懂**，**原件一步没动**
- **⚠️ 别混 ②**：**不是[拓展件](#ul-loop-extension--拓展件--loop-extension)**——它不挂在任何 Loop 拓展点上，Agent 只看到已经带着表示的消息
- **注意 ①**：**裸写「转换件」时看语境**：讲持有、替换、禁用时指[转换件定义](#ul-converter-definition--转换件定义--converter-definition)，讲做转换、可不可用时指整套机制；要精确时写全名
- **注意 ②**：**转换失败时，人发的那份内容暂时不能随消息发出，人可以重试**；工具结果不能成为消息的后果按[消息准入](agent-runtime-loop.md#ul-message-admission--消息准入--message-admission)的来源特定规则处理，本词条不重述
- **注意 ③**：**人发来的、没有 transcript 的块进[模态投影](record-and-context.md#ul-modality-projection--模态投影--modality-projection)**，把原生读不了它的模型挡在合法目标之外——这是有意的兜底方向
- **注意 ④**：**发行版带语音与 PDF 两份定义，部署能解码视频时另带视频一份，不带图片的**；换模型时是否为挡路的内容补做转换、是否自带图片的转换件，产品都未裁，见[媒体：未决问题](../../product/media/design.md#未决问题与待定事项)

### UL-converter-definition · 转换件定义 · Converter Definition

> **中**：**一份资产，写明一种媒体怎样转：处理哪种媒体、用哪个[转换引擎](#ul-converter-engine--转换引擎--converter-engine)、给引擎什么参数、内容会被送到哪里。**
> 资产类别是 `converter`，名字自取。它处理的媒体种类写在正文里：一种[模态](record-and-context.md#ul-modality--模态--modality)，或一个具体的[媒体类型](record-and-context.md#ul-media-type--媒体类型--media-type)。
> 官方、组织与租户都能提供；同一种媒体用哪一份由一项设置点名，没点名用官方的；一个文件同时命中模态与具体媒体类型时，照具体媒体类型的点名。
> 换了或禁用之后，只影响此后上传的内容。
>
> **EN**: **An asset that states how one kind of media is converted: which kind of media it handles,
> which converter engine to use, which parameters to pass to the engine and where the content will
> be sent.** Its asset category is `converter`, and its name is free. Its body states the kind of media it handles: a
> modality or one specific media type. The official layer, an organization and a tenant can each
> provide one. A setting names the definition that each kind of media uses; without it, the official
> one is used. When a file matches both a modality and a specific media type, the choice for the
> specific media type applies. A replacement or a disable affects only content uploaded after
> it.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[媒体：转换件可以换](../../product/media/design.md#转换件可以换)（rev 6） ·
  [模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换)（rev 17）
- **别混**：**不是[转换引擎](#ul-converter-engine--转换引擎--converter-engine)**——定义是数据，引擎是做事的部件；定义生效而它指名的引擎此刻不在时，这种媒体的转换答不可用，不当成没有转换件
- **注意 ①**：发行版自带语音与 PDF 两份
- **注意 ②**：内容要送出本机时，界面在转换之前说明去向；是否要组织或租户先许可，产品未裁，见[媒体：按租户许可内容外传](../../product/media/design.md#按租户许可内容外传)

### UL-converter-engine · 转换引擎 · Converter Engine

> **中**：**可以装上、卸下的部件，把一份媒体的原件转成别的表示。**
> 它交回三者之一：转出来了（一段 transcript，另可有别的模态的表示）；这份内容本身转不出；失败。
> [转换件定义](#ul-converter-definition--转换件定义--converter-definition)指名用哪个引擎；它可以在本机转，也可以把内容送到别处转。
> **一份生效的定义指名的引擎此刻不在时，这种媒体的转换答不可用**：系统不退到别的引擎，也不当成没有转换件。
>
> **EN**: **A part that can be installed and removed, and that turns the original of one piece of
> media into other representations.** It returns one of three results: converted (a transcript, and
> optionally representations in other modalities), the content itself cannot be converted, or
> failed. A converter definition names the engine to use. The engine can convert on this machine, or
> send the content elsewhere for conversion. **When the engine that an effective definition names is
> not present, conversion for that kind of media answers unavailable.** The system does not fall
> back to another engine and does not treat the case as having no converter.

- **形态**：对象
- **出处**：[媒体：转换件可以换](../../product/media/design.md#转换件可以换)（rev 6）
- **别混**：**不是[拓展件](#ul-loop-extension--拓展件--loop-extension)**——它不挂在 Loop 拓展点上，登记进的是媒体
- **注意**：精确的声明与登记规则归 [Media 规格的转换件：定义与引擎](../../../../packages/media/SPEC.md#转换件定义与引擎)

### UL-web-search-configuration · Web 搜索配置 · Web Search Configuration

> **中**：Web 设置页中可按名字选用的一份资产。它指定 Web 搜索适配器，声明搜索参数、服务地址及所需秘密项。两份配置可以指定同一个适配器，各有自己的持有和配值。
>
> **EN**: A named asset that a tenant can select for Web search. It identifies the search adapter and declares the service address, search options and any required secret settings. Two configurations can use the same adapter and have separate holdings and settings.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[工具执行：选择 Web 搜索引擎](../../product/tool-execution/design.md#web-search)（rev 20）

### UL-web-search-adapter · Web 搜索适配器 · Web Search Adapter

> **中**：可按实现标识装卸的部件。它把 Web 查询编码成某个搜索服务的原生请求，并解释该服务的结果和续接回执。宿主把每次调用绑到一代实现。
>
> **EN**: An installable component identified by its implementation key. It encodes a Web query for a search service and interprets that service's results and continuation receipts. The host binds each search to one generation of the component.

- **形态**：对象
- **出处**：[工具执行：选择 Web 搜索引擎](../../product/tool-execution/design.md#web-search)（rev 20）

### UL-slash-command · 斜杠命令 · Slash Command

> **中**：**人在交付面写 `/名字` 点名一个[入口项](reach-and-availability.md#ul-command-entry--入口项--command-entry)的那种写法，以及这样点名的总称。**写在开头的是命令（提示词命令或系统命令），后面整段是它的参数；写在一句话任何位置的是[斜杠引用](interaction-and-dispatch.md#ul-slash-reference--斜杠引用--slash-reference)，只能绑到 Skill。只对人：模型不调用它，只有成员本人经交付面发的输入才这样识别。**命令本身不是做事的东西，它是指路牌。**
>
> **EN**: **The spelling `/name` with which a person names a command entry on a delivery surface, and the general term for naming things this way.** Written at the start it is a command (a prompt command or a system command), and everything after it is the command's argument; written anywhere in a sentence it is a slash reference, which binds only to a skill. It is for people only: the model never invokes it, and only input a member sends through a delivery surface is recognized this way. **The command is not the doing; it is a signpost.**

- **形态**：总称
- **出处**：[Slash Command 入口项与它的位置](../../product/slash-commands/design.md#入口项与它的位置) · [斜杠怎样被认出来](../../product/slash-commands/design.md#斜杠怎样被认出来)（rev 5）
- **别混**：Skill 是方法本身，斜杠引用是**点名它的一种写法**；Skill 不需要谁为它创作命令，可取用的就自动是入口项
- **注意 ①**：**名字**——见[全名与短名](interaction-and-dispatch.md#ul-command-name--全名与短名--command-name)；系统命令在保留空间 `omne-official` 下，提示词命令与 Skill 不能占用它
- **注意 ②**：一个会话认得哪些，是它的[会话斜杠命令集](#ul-session-slash-command-set--会话斜杠命令集--session-slash-command-set)——**没有权限用的，对这个会话就不存在**
- **注意 ③**：按键、命令面板、按钮是同一条命令的别的触发；键只绑[外壳动作](interaction-and-dispatch.md#ul-shell-action--外壳动作--shell-action)
- **能组合**：Skill（引用）

### UL-command-parameter-declaration · 命令参数声明 · Command Parameter Declaration

> **中**：**一条命令型[入口项](reach-and-availability.md#ul-command-entry--入口项--command-entry)可选带的那份参数说明：有几个参数，每个的名字（也是给人看的提示），能不能省，有没有[参数候选](#ul-argument-candidate--参数候选--argument-candidate)。**
> 它是这条命令本身的一部分，**不是设置**——不随持有它的那一层配出不同的值。
> **声明了的，按声明解析**，解析不通过就当场明说哪里不对、不发送；**没声明的，命令名之后的整段文本作一个自由参数**。
>
> **EN**: **The optional description of a command-kind entry's parameters: how many there are, the name of
> each (also the hint for the person typing it), whether it may be left out, and whether it has argument candidates.** It is part of the command itself, **not a setting** — no holding layer can give
> it a different value. **Where declared, input is parsed against it**, and a failed parse is reported on
> the spot, saying what is wrong, and nothing is sent; **where not, everything after the command name is
> one free-form argument**.

- **形态**：属性
- **出处**：[Slash Command J-SC01](../../product/slash-commands/design.md#j-sc01-发布一条提示词命令) · [J-SC02](../../product/slash-commands/design.md#j-sc02-在输入框里找到能点名的东西)（rev 5）
- **别混**：**不是工具调用的参数**——那是模型给出、按工具定义收齐之后才解析的；这里解析的是人敲进交付面的那一行
- **注意**：斜杠引用没有参数；引用所在的整句话原样是人的消息


### UL-argument-candidate · 参数候选 · Argument Candidate

> **中**：**一条命令型[入口项](reach-and-availability.md#ul-command-entry--入口项--command-entry)的某个参数此刻能填的一个值**：由交出这条命令的[入口来源](reach-and-availability.md#ul-command-entry-source--入口来源--command-entry-source)按发问的租户、主体与会话现算，带给人看的一句话，正在用的那个带标记。它只帮人打对，**不是许可**：候选里没有的值照样可以发出去，由受理与那个操作自己判；候选取不到不是「没有可选的」。
>
> **EN**: **One value a parameter of a command-kind entry can take right now**: computed by the command entry source that hands over the command, for the asking tenant, subject and session, with one line for people; the value in use is marked. It only helps the person type correctly and **is not a permission**: a value outside the candidates can still be sent, and intake and the operation itself decide; candidates that cannot be read are not "nothing to choose".

- **形态**：视图
- **出处**：[Slash Command J-SC02](../../product/slash-commands/design.md#j-sc02-在输入框里找到能点名的东西)（rev 5）
- **别混**：不是[已校验装配候选](scope-and-resolution.md#ul-validated-assembly-candidate--已校验装配候选--validated-assembly-candidate)，也不是[请求候选](record-and-context.md#ul-request-candidate--请求候选--request-candidate)：那两个是采用与模型请求一侧的「候选」。裸写「候选」在跨 topic 的正文里不作这个术语
- **注意**：参数有没有候选写在[命令参数声明](#ul-command-parameter-declaration--命令参数声明--command-parameter-declaration)里；候选不存，每次问现算

### UL-prompt-command · 提示词命令 · Prompt Command

> **中**：**资产的一个类别：一个名字、给人看的一句话、一段提示词与可选的[参数声明](#ul-command-parameter-declaration--命令参数声明--command-parameter-declaration)。**人在开头敲 `/名字 参数`，提示词代入参数之后作为一块带来路标记的文字，接在人敲的那一行之后。它在名字空间 `prompt` 下，不能占用保留空间。
>
> **EN**: **One category of asset: a name, one line for people, a prompt and an optional parameter declaration.** A person types `/name arguments` at the start; the arguments are put into the prompt, and the result follows the line the person typed as one text block with an origin tag. It lives in the namespace `prompt` and cannot take the reserved namespace.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[Slash Command J-SC01](../../product/slash-commands/design.md#j-sc01-发布一条提示词命令) · [J-SC03](../../product/slash-commands/design.md#j-sc03-用提示词命令发出一条消息)（rev 5）
- **别混**：不是系统提示词，也不是 Agent 定义里的提示词；它展开成的是人的一条消息
- **注意**：同名替换、持有与锁定照资产的规则；改它是一次修订，不是设置

### UL-plugin · 插件 · Plugin

> **中**：**一份定义：它列出若干成员，每个成员是某个[拓展点](architecture-core-and-extension.md#ul-extension-point--拓展点--extension-point)上的一项。**
> 成员可以是另一类资产，也可以是不单独持有的东西：界面的样子与画法、一份对客户端开放的协议。
> 装一个 plugin，它的成员一起出现；停用它，全部一起退场。
> 它有两面：官方的一份随部署提供，装不装由部署方定；租户的一份由租户持有与启用。
> 唯一的例外是标了可选、落在别的 plugin 声明的拓展点上的成员：那个拓展点不在或不收它时，只有它不出现。
> **内含成员不取得独立的顶层生命周期**——不能单独卸载 plugin 里的某一个成员。
>
> **EN**: **A definition that lists members, each one item on an extension point.**
> A member may be an asset of another category, or something that is not held on its own:
> a look or a drawing of the interface, a protocol open to clients.
> Loading one brings its members up together; disabling it withdraws them all.
> It has two sides: an official one ships with the deployment, whose operator decides whether it is
> there; a tenant one is held and enabled by a tenant.
> The one exception is a member marked optional on a point another plugin declares:
> while that point is absent or does not take it, only that member is not there.
> **Its members have no independent top-level lifecycle** — one cannot unload a
> single member out of a plugin.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[资产与规则：把资产加入使用范围，并看清为什么采用这份实现](../../product/assets-and-rules/design.md#把资产加入使用范围并看清为什么采用这份实现)（rev 20）
- **别混 ①**：Plugin 是定义，是数据；它装上之后由一个 Cordis fiber 承载，那是它的活体。指运行时的代码装载单元本身时仍**写全 `Cordis plugin`**
- **别混 ②**：Plugin 组合出来的**还是资产**，可以继续被组合；[Agent Definition](#ul-agent-definition--agent-定义--agent-definition) 组合出来的是**一个能跑的 agent**
- **别混 ③**：把 Skill、Agent、Hook 打包在一起的那种 plugin 是它的一种：成员都落在这几类资产的拓展点上
- **别混 ④**：它与[工作区](scope-and-resolution.md#ul-workspace--工作区--workspace)正交，互不认识：工作区是一处来源，Plugin 是租户持有的一份组合，工作区带不来它。工作区里带得来的 Claude Code、Codex 的 plugin 是那两家的东西，在这里是兼容来源，说它们时写全名
- **能组合**：Skill、Tool、Slash Command、MCP、Connector、[拓展件](#ul-loop-extension--拓展件--loop-extension)，以及 Rules 这类声明性成员；界面的令牌、样式、画法与布局；对客户端开放的协议

### UL-skin · 皮肤 · Skin

> **中**：**一份只改界面样子的 [plugin](#ul-plugin--插件--plugin)：它在清单里写明自己是皮肤，成员都在客户端一侧。**
> 一个租户可以持有并启用几套，界面同一时刻至多用其中一套；换一套时界面各处一起换，应用画在窗口之外的东西也在内。
> 皮肤在资产里自成一类，不列在 plugin 那一类里。
>
> **EN**: **A [plugin](#ul-plugin--插件--plugin) that changes only how the interface looks: its manifest
> says that it is a skin, and all its members are on the client side.**
> A tenant can hold and enable more than one. The interface uses at most one of them at a time,
> and every place of the interface changes together when the skin changes. This includes what the
> application draws outside its window.
> Skins are a category of their own among the assets. They are not listed with the plugins.

- **形态**：变体（父：[插件](#ul-plugin--插件--plugin)）
- **出处**：[桌面应用：皮肤](../../product/desktop-application/design.md#皮肤)（rev 24）
- **别混 ①**：不是主题。主题是浅色、深色、跟随系统三选一，由应用自带；皮肤是持有的资产，一套皮肤自己要顾到浅色与深色
- **别混 ②**：启用不等于在用。启用是这一套装着、可以用；界面此刻用哪一套是人在这台设备上的[观感偏好](interaction-and-dispatch.md#ul-look-and-feel-preference--观感偏好--look-and-feel-preference)
- **别混 ③**：一份只改几处样子的普通 plugin 不是皮肤：它没有在清单里写明，不进皮肤这一类，也不受「至多用一套」的约束

### UL-plugin-exemplar · Plugin 范例 · Plugin Exemplar

> **中**：**登记在拓展点 `plugin.exemplars` 上的一项：一整份装得上的 [plugin](#ul-plugin--插件--plugin) 的文件，只供作者照着改。**
> 它是数据，不是在持的资产：不在任何一层的持有里，不参加求值，装载方不装它。它的名字是这个点上的键；带来它的一方撤下，它就没有了。
> 给 agent 的工具从它的清单算出它用到哪些拓展点、口与协议；作者可以把它取到工作区，改了之后发布成自己的一份。
>
> **EN**: **One item on the extension point `plugin.exemplars`: the files of a complete
> [plugin](#ul-plugin--插件--plugin) that loads as it is, kept only for authors to copy and change.**
> It is data, not a held asset: it is in no layer of holdings, it takes no part in evaluation, and the
> loader does not load it. Its name is the key on this point. It is gone when the party that brought it
> withdraws. The tools for agents compute from its manifest which extension points, ports and protocols
> it uses. An author can export it into the workspace, change it, and publish it as a plugin of their own.

- **形态**：对象
- **出处**：[plugin 的规格「范例」](../../../../packages/plugin/SPEC.md#范例)（PanQiWei 2026-12-15 认可设计）
- **别混 ①**：不是规矩里那个照抄的成员。照抄的成员是一个拓展点上的一项；范例是一整份 plugin，把几个点、口与协议拼在一起
- **别混 ②**：不是一份 [plugin](#ul-plugin--插件--plugin)。plugin 是资产，被持有、启用、装上；范例只是能照着写出一份 plugin 的文件

### UL-canvas-app · 画布小应用 · Canvas App

> **中**：**agent 做的、只管画的一段界面：它是一份 [plugin](#ul-plugin--插件--plugin) 的一个成员，按名字被摆上[画布](interaction-and-dispatch.md#ul-canvas--画布--canvas)。**
> [画布项](interaction-and-dispatch.md#ul-canvas-item--画布项--canvas-item)按名字指着它。它只能用 plugin 交给界面代码的那些能力，没有自己去取数据的办法；它要显示的内容，在 agent 做它的时候写进去。
> agent 改了它再发布，画布上那一项换成新的样子，位置不变。发布它的 plugin 被禁用或移除时，那一项写着「这个小应用现在不在」，画布项留着。
> 两份 plugin 带了同名的画布小应用时，这个名字画不出来。
>
> **EN**: **A piece of interface that the agent makes and that only draws. It is one member of a
> plugin, and it is placed on a canvas by its name.** A canvas item points to it by name. It can
> use only the abilities that a plugin gives to interface code, and it has no way to fetch data
> itself. The agent writes the content that it shows when the agent makes it. When the agent
> changes it and publishes it again, the canvas item shows the new look in the same position. When
> the plugin that published it is disabled or removed, the canvas item stays and says that the app
> is not there now. When two plugins bring a canvas app with the same name, that name cannot be
> drawn.

- **形态**：属性
- **出处**：[画布「画布小应用」](../../product/canvas/design.md#画布小应用) · [「能摆什么」](../../product/canvas/design.md#能摆什么)（rev 2）
- **别混 ①**：不是[皮肤](#ul-skin--皮肤--skin)。皮肤换整个界面的样子；画布小应用只画画布上的一项。
- **别混 ②**：画布项指着的是画布小应用的名字，不是发布它的那份 plugin。
- **注意**：人不直接做画布小应用，人要一个就对 agent 说。画布小应用这一类由画布自己声明[可画布渲染](reach-and-availability.md#ul-canvas-renderable--可画布渲染--canvas-renderable)。

### UL-agent-definition · Agent 定义 · Agent Definition

> **中**：一个 agent 的数据定义，描述它由什么装配而成、以什么面貌工作。会话固定所选定义的身份；同身份内容可以发布新有效版本，并在运行装配边界热重载。定义不是会话或运行中的协程，已发生执行的采用版本不随定义更新改写。
>
> **EN**: An agent's data definition, describing its composition and working behavior. A session fixes the definition identity while newer valid content of that identity may be adopted at run assembly boundaries. The definition is neither a session nor a live coroutine; updates do not rewrite the versions used by past executions.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[PF-001 §4 资产的种类](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-001-identity-scope-and-agent-constraints/design.md#资产的种类)（rev 26） · [PF-002 §4 Agent Definition](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#agent-definition)（rev 32）
- **注意**：身份固定不等于内容永远固定；普通恢复保留当前已采用版本；新 Run 或同一 Run 内显式 reload 的安全交接可以采用同身份新版，具体边界由 [PF-004 §6.2](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#62-装配)（rev 20）明确。
- **能组合**：**全部八类**（含其他 Agent Definition 作为 sub-agent）——**它是唯一能组合全部八类的**
- **注意 ②**：定义的显式能力要求与[能力自动继承](#ul-capability-auto-inheritance--能力自动继承--capability-auto-inheritance)声明参与装配；定义不是完整装配结果。
- **注意 ③**：官方提供的定义不能被同名的替换，与别的官方资产相同，见[官方提供的资产](../../product/assets-and-rules/design.md#官方提供的资产)（rev 16）

### UL-capability-auto-inheritance · 能力自动继承 · Capability Auto-Inheritance

> **中**：Agent Definition 对装配时选入额外 Skill、Tool、MCP 能力标识的声明：是否自动继承、从哪个来源层选入，选入的是否常驻，以及排除哪些继承项。范围为官方、组织、租户含组织、工作区含租户及组织；排除项不作用于定义显式引用的能力。选入的是采用点那一刻那一层里的全部，不是写定义时的名单。范围限制能力名单，不限制所选能力的具体实现来源。开关缺省为 false；声明随生效的 Agent Definition，不作为各层独立配值的设置合并。
>
> **EN**: An Agent Definition's declaration of whether assembly selects additional Skill, Tool, and MCP capability identifiers, which source layer contributes identifiers, whether the selected ones are resident, and which inherited capabilities it excludes. The scope is official, organization, tenant including organization, or workspace including tenant and organization. Exclusions do not remove capabilities that the definition references explicitly. The selection is everything in that layer at the adoption point, not a list fixed when the definition was written. This scope limits capability selection, not the source of implementations bound to the selected capabilities. The switch defaults to false. The declaration belongs to the effective Agent Definition, rather than being merged from independent per-layer settings.

- **形态**：属性
- **出处**：[PF-004 §4 能力自动继承](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#能力自动继承)（rev 20）
- **别混**：不是执行权限，也不是父子会话间的历史继承；声明没有独立身份。
- **注意 ①**：同名不同类别仍是不同能力；MCP 按接入点资产选择，其动作不因此成为独立资产。
- **注意 ②**：可以继承官方层，或租户层连同它的组织；别的层与排除项的规则保留为目标，见 [Agent 定义与工作推进：额外能力的选择](../../product/agent-progression/design.md#额外能力的选择)（rev 22）

### UL-agent-type · agent 类型 · Agent Type

> **中**：一份 [Agent 定义](#ul-agent-definition--agent-定义--agent-definition)写明人能不能直接用它新建[会话](agent-runtime-loop.md#ul-session--会话--session)的一项属性，只有两个取值：
> **`master`**，人新建会话可以选它；**`non-master`**，只由系统为派发、日程、查验这些工作开会话，没写就是它。
> 它由定义自己写：官方、组织、租户与 Plugin 都可以提供 master；工作区带不来 master，它自带的定义只能是 `non-master`。
>
> **EN**: A property of an agent definition that says whether a person can open a session with it directly.
> It has two values: **`master`**, which a person can choose for a new session, and **`non-master`**, which
> only the system uses, for work such as dispatches, schedules and examinations, and is the value when nothing is written. The definition itself writes it.
> The deployment, an organization, a tenant and a plugin can each provide a master. A workspace cannot: a
> definition that it carries is only ever `non-master`.

- **形态**：属性
- **出处**：[Agent 定义与工作推进：产品规则](../../product/agent-progression/design.md#定义与协作身份)（rev 22）
- **⚠️ 别混**：**`non-master` 不是[子 agent](interaction-and-dispatch.md#ul-subagent--子-agent--subagent)。**后者说的是它在派发关系里的角色。一份 master 也可以被派发，这时它是子 agent（[C-14](../conflicts.md)）
- **派发准入**：spawn 与 delegate 可选 master 或 non-master，仍产生子会话；handoff 选 master 并产生独立主会话
- **注意**：它不决定这个 agent 能做什么，[动作空间](#ul-action-space--动作空间--action-space)只由构成与授权决定

### UL-master-category · master 类目 · Master Category

> **中**：**已弃用：现行规则里没有这项属性。**它原指一份 master 定义主要用来干什么，五类，只由出厂增补。
> 现在一份定义适合做什么由它给模型看的那句说明回答，谁能提供 master 见 [agent 类型](#ul-agent-type--agent-类型--agent-type)。
>
> **EN**: **Retired: no current rule has this property.** It meant what a master definition was mainly for,
> in five kinds that only the product could add. The summary of a definition now says what it is fit for.

- **形态**：属性
- **出处**：[Agent 定义与工作推进：产品规则](../../product/agent-progression/design.md#定义与协作身份)（rev 22）
- **弃用**：~~master 类目~~。现在看 [agent 类型](#ul-agent-type--agent-类型--agent-type)与定义的说明

## 一份资产的版本

### UL-asset-version · 资产版本 · Asset Version

> **中**：**一个[资产](#ul-asset--资产--asset)在某一次发布时定下的那一份内容。**
> **已发布的版本不可变**——要改，只能在它之上再发一个新的。
> 每一份资产有**自己独立的一条版本线**，从 v1 起各数各的：
> 一份[复制](circulation-and-entitlement.md#ul-asset-copy--资产复制--asset-copy)过去的资产
> **落在目标侧自己的线上**，源侧的 v7 在那边可能是 v2。
>
> **EN**: **The content of an asset as fixed by one release of it.** **A published
> version is immutable**: changing anything means publishing a new one on top of it.
> Every asset has **a version line of its own**, counted from v1 independently of
> everyone else's — an asset copied elsewhere **lands on the receiving side's own
> line**, so the source's v7 may be v2 over there.

- **形态**：对象
- **出处**：[PF-002 flows §3.3 一个资产定义的版本](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/flows.md#33-一个资产定义的版本)（rev 32） ·
  [PF-003 §6.4 可复制的对象](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-003-asset-transfer-and-sharing/design.md#64-可复制的对象)（rev 6）
- **别混 ①**：**不是[版本选用](circulation-and-entitlement.md#ul-version-selection--版本选用--version-selection)**——
  那说的是**某个范围当前选了哪一个**，是一条关系；这一条说的是**被选的那个东西**
- **别混 ②**：**草稿不是版本**——它还在变，**复制与分享都只认已发布的**
- **注意**：**发现有新版本不静默替换已选用的那个**——选哪一版是消费方的决定；持有选了「追随当前版」的，新版一发布就用上，那是持有上写明的选择，不算静默替换
- **例外**：已有会话的[常驻工具](reach-and-availability.md#ul-resident-tool-set--常驻工具集合--resident-tool-set)只在[采用点](agent-runtime-loop.md#ul-adoption-point--采用点--adoption-point)跟随新版本，而且新版本派生的定义必须与会话首次采用的定义[同形](reach-and-availability.md#ul-same-shape--同形--same-shape)。不同形时，原实现仍装载且可用就留在原实现；没有同形可用实现、原实现耐久地不可装载时，会话进入[冻结](agent-runtime-loop.md#ul-session-freeze--会话冻结--session-freeze)。依据见 [RFC-0012 会话常驻集合的规则](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/docs/rfcs/RFC-0012-tool-dynamics.md#会话常驻集合的规则r1r5)

### UL-package-manifest · 包的清单 · Package Manifest

> **中**：正文是一个目录的[资产版本](#ul-asset-version--资产版本--asset-version)所带的文件清单：目录里每个文件一行，写它在目录里的路径、大小与摘要。
> 它是这个版本的记录的一部分，版本发布时定下，之后不变。读内容的一方靠它知道包里有什么，并逐个文件核对读到的字节。
>
> **EN**: The file list carried by an asset version whose body is a directory: one line per file,
> giving the file's path inside the directory, its size and its digest. It is part of that
> version's record, fixed when the version is published and never changed afterwards. A reader
> uses it to know what the package holds and to check the bytes of each file it reads.

- **形态**：属性
- **出处**：[资产与规则：已发布的内容由资产存放，类别经读口读取](../../product/assets-and-rules/design.md#content-storage)（rev 20）
- **别混**：**不是[装配清单](agent-runtime-loop.md#ul-assembly-manifest--装配清单--assembly-manifest)**——那是「当时那个 agent 是什么样」；这一条只列一个版本里的文件。也不是 MCP 对端的动作清单
- **注意**：清单在记录里，字节在内容存放处；两边靠摘要对上，对不上答材料不可用
- **注意**：Skill 这一侧对应的值是 [Skill 包快照](#ul-package-snapshot--skill-包快照--skill-package-snapshot)。读已发布版本时，快照由包的清单封出，两者列的是同一批文件

### UL-package-reader · 包的读口 · Package Reader

> **中**：资产按（层、[能力标识](scope-and-resolution.md#ul-capability-identifier--能力标识--capability-identifier)、版本）交给类别领域的读取入口，用来读一个已发布版本的内容。
> 它只做两件事：给出这个版本的[包的清单](#ul-package-manifest--包的清单--package-manifest)；按清单里的一个路径与摘要读出那个文件的字节。
> 它不给宿主机上的路径，读不出清单之外的东西，也不交出与摘要对不上的字节。
>
> **EN**: The reading entry that the asset domain hands to a category domain for one (layer,
> capability identifier, version), used to read the content of one published version. It does two
> things only: it returns that version's package manifest, and it reads the bytes of one file named
> by a path and digest in the manifest. It never exposes a host path, cannot read anything outside
> the manifest, and never hands over bytes that do not match the digest.

- **形态**：视图
- **出处**：[资产与规则：已发布的内容由资产存放，类别经读口读取](../../product/assets-and-rules/design.md#content-storage)（rev 20）
- **别混**：**不是[绑定读者](scope-and-resolution.md#ul-bound-reader--绑定读者--bound-reader)**——那是 Runtime Context 里按读取资格建立、带游标的读取入口；这一条读的是一份不变的已发布内容，没有游标，丢了按同一组（层、能力标识、版本）再取一个即可
- **注意**：「许不许读」不由它回答。主体能不能读一份 Skill，仍由使用资格与授权每次判断
- **注意**：它不给路径，这一条不变。「这份目录加载到本机之后在哪」是另一件事：单机装配下它是一个事实，`Skills` 把它告诉 agent，供 Shell 使用
- **注意**：Skill 这一侧声明的需要是 [Skill 包来源](grounding-and-isolation.md#ul-package-source--skill-包来源--skill-package-source)。已发布版本由包的读口经适配担任 Skill 包来源

### UL-asset-summary · 资产简介 · Asset Summary

> **中**：**一个[资产版本](#ul-asset-version--资产版本--asset-version)给人看的那几样：一个标题，一句说明，若干条「名字加文本」的事实。**
> 它由这一类资产自己的算法从这个版本的内容算出，在发布时定下，随这个版本不变。
> 它只供显示：里面的文本只当文本，不是内容本身，也不参与求值、采用与授权。
> 一类资产没有交这个算法时，这一类的版本没有资产简介，界面只显示资产的名字。
>
> **EN**: **What one asset version shows to a person: a title, one sentence of description, and
> some facts, each a name with a text.** The algorithm of the asset category computes it from the
> content of that version. It is fixed when the version is published and does not change. It is
> for display only: its texts are shown as text, it is not the content, and it has no part in
> evaluation, adoption or authorization. When a category supplies no algorithm, its versions have
> no asset summary and the interface shows only the name of the asset.

- **形态**：属性
- **出处**：[桌面应用「资产」](../../product/desktop-application/design.md#资产)（rev 24）
- **别混**：不是类别的显示声明：那是一类资产的名字与说明，这一条说的是一份资产的一个版本。不是[包的清单](#ul-package-manifest--包的清单--package-manifest)：清单列文件，简介是给人看的摘要


### UL-asset-portrait · 资产全貌 · Asset Portrait

> **中**：**一份持有的资产，由它所属的那一类资产的拥有者，按这个租户此刻的事实算出来、给人看的全貌。**
> 它包括这一类自己说的几条事实与结构、这一份连着的其他资产，以及这一份的[上下文足迹](#ul-context-footprint--上下文足迹--context-footprint)。
> 人看的时候才算，不存；它只供显示，读它不改变任何资产、设置、会话或 agent 的行为。
> 一类资产不给全貌时，这一类的每一份都没有全貌。
>
> **EN**: **What the owner of an asset category computes for one held asset of a tenant, from the
> facts of that tenant at that moment, for a person to look at.** It holds the facts and the
> structure that the category tells, the other assets that this one is linked to, and the context
> footprint of this asset. It is computed when a person looks at it and is not stored. It is for
> display only: reading it changes no asset, setting, session or agent behaviour. When a category
> gives no portrait, no asset of that category has one.

- **形态**：视图
- **出处**：[桌面应用「资产」](../../product/desktop-application/design.md#资产)（rev 24）
- **别混**：不是[资产简介](#ul-asset-summary--资产简介--asset-summary)：简介在发布时随一个版本定下，全貌按租户此刻的事实现算，会随别的资产与定义变。不是资产的内容：全貌是这一类对内容的说明，不是内容本身

### UL-context-footprint · 上下文足迹 · Context Footprint

> **中**：**一份资产让 agent 在哪些时机收到哪些原文，以及每段原文有多大。**
> 时机分六种：每一轮都带、发现时、读取时、用到时、出错时、被人点名时。
> 原文与 agent 在那个时机收到的逐字相同，说的是按现在的定义开始的下一轮。
>
> **EN**: **The texts an agent receives because of one asset, at which moments, and how large each
> text is.** There are six moments: every round, on discovery, on read, on use, on error, and when a
> person names the asset. Each text is the same, byte for byte, as what the agent receives at that
> moment in the next round under the current definitions.

- **形态**：视图（[资产全貌](#ul-asset-portrait--资产全貌--asset-portrait)的一部分）
- **出处**：[桌面应用「资产」](../../product/desktop-application/design.md#资产)（rev 24）
- **别混**：不是[系统提示词](record-and-context.md#ul-system-prompt--系统提示词--system-prompt)或一次请求的输入：那是许多资产与事实合起来的一次请求，足迹只看一份资产带来的那几段。不是已有会话里定下的那一份：已有会话留着它采用时的版本，足迹说的是下一轮
### UL-asset-upload · 资产上传 · Asset Upload

> **中**：**一个内容是目录的资产，在被发布之前由客户端分段送到服务端、暂时放着的那一份文件。**
> 它由一个租户的一次新建操作开始，开始时申报要送的每个文件的路径与大小；文件按申报收齐之后，才能提交成一个[资产版本](#ul-asset-version--资产版本--asset-version)。
> 提交之前它不是资产：列出、读取、求值都看不到它，别的租户也看不到它。
> 提交成功、放置过久或被清理之后它就不在了；不在了只需要重新送，不丢任何已发布的事实。
>
> **EN**: **The files of a directory-content asset that a client sends to the server in parts and
> that wait there before publication.** One create operation of one tenant starts it and declares
> the path and size of each file to send. Only after all declared files have arrived can it be
> committed as an asset version. Before the commit it is not an asset: listing, reading and
> evaluation do not see it, and other tenants do not see it. It ceases to exist after a
> successful commit, after it stays idle too long, or after a cleanup. Losing it only means
> sending the files again; no published fact is lost.

- **形态**：对象
- **出处**：[桌面应用「资产」](../../product/desktop-application/design.md#资产)（rev 24） · [资产包组规格「资产上传」](../../../../packages/assets/SPEC.md#资产上传)
- **别混**：不是[资产版本](#ul-asset-version--资产版本--asset-version)，也不是草稿：它没有版本线，不能被持有或选用。不是发布流程内部的暂存：那是发布自己换入之前的落脚处

### UL-skill-package · Skill 包 · Skill Package

> **中**：一个[技能](#ul-skill--技能--skill)的一份完整内容所取的形式：以 `SKILL.md` 为根的一棵目录树。
> `SKILL.md` 带这个技能的名称、说明与指引正文。可选的 `.omne/skill.json` 带本系统认的声明。
> 树中其余文件是这个技能的资源，按需读取。
> 这棵树以外的路径不属于这个包。包内的格式规则归技能这一类别。
>
> **EN**: The form that one complete content of a skill takes: a directory tree rooted at
> `SKILL.md`. `SKILL.md` carries the skill's name, description and guidance text. An optional
> `.omne/skill.json` carries the declarations that this system reads. The other files in the tree
> are the skill's resources, read on demand. A path outside the tree is not part of the package.
> The format rules inside the package belong to the skill kind.

- **形态**：属性
- **出处**：[Skill 产品页 J-SK01](../../product/skills/design.md#j-sk01-将合法方法来源交给消费者) · [J-SK03](../../product/skills/design.md#j-sk03-按需读取正文或指定资源)（rev 13） · [工作区产品页 J-WS04](../../product/workspaces/design.md#j-ws04-从共享与实例本地来源取得可解释的材料)（rev 14）
- **别混 ①**：**不是技能的身份**。身份是[能力标识](scope-and-resolution.md#ul-capability-identifier--能力标识--capability-identifier)（类别 ＋ name）。同一个身份下，不同层、不同版本的内容可以是不同的 Skill 包
- **别混 ②**：**不是[资产版本](#ul-asset-version--资产版本--asset-version)**。资产版本说的是哪一次发布定下的内容；Skill 包说的是技能内容的形式
- **别混 ③**：**不是[插件](#ul-plugin--插件--plugin)，也不是代码仓库里的成员包**（例如 `packages/skills` 下的成员）。插件打包分发若干资产；一个 Skill 包只是一个技能的内容
- **注意**：读取包中的正文不等于运行包中的脚本，也不自动读取包中的全部资源，见[技能](#ul-skill--技能--skill)

### UL-package-snapshot · Skill 包快照 · Skill Package Snapshot

> **中**：一个 [Skill 包](#ul-skill-package--skill-包--skill-package)在某一时刻的全部条目的清单，
> 以及由这份清单算出的一个内容摘要。每个条目记下它的包内路径、它是文本还是二进制、它的大小，以及它自己的内容摘要。
> 快照算出之后不再改变。包中任一条目改变后，算出的是另一个快照，内容摘要也不同。
> 内容摘要相同的两个快照指同一份内容，所以引用一个快照只需要它的内容摘要。
>
> **EN**: The list of all entries of a Skill package at one point in time, together with one
> content digest computed from that list. Each entry records its path inside the package,
> whether it is text or binary, its size and its own content digest. A snapshot does not change
> after it is computed. When any entry of the package changes, the result is a different snapshot
> with a different content digest. Two snapshots with the same content digest denote the same
> content, so a reference to a snapshot needs only its content digest.

- **形态**：属性
- **出处**：缺产品原文。[Skill 产品页 J-SK03](../../product/skills/design.md#j-sk03-按需读取正文或指定资源)（rev 13）只要求一次读取对应一个可成立的版本和范围，不把旧正文与新资源拼成成功。条目清单与内容摘要的做法来自 Skill 与 MCP 领域的候选技术设计，那不是本词表的合法出处。出处缺口由产品负责人闭合：在 Skill 产品页写出 Skill 包快照，或裁定它只是技术概念并在[现行词义](../index.md#现行词义)记下裁决。已发布版本一侧的文件清单见[资产与规则：已发布的内容由资产存放，类别经读口读取](../../product/assets-and-rules/design.md#content-storage)（rev 20），那是[包的清单](#ul-package-manifest--包的清单--package-manifest)的出处
- **别混 ①**：**不是[资产版本](#ul-asset-version--资产版本--asset-version)**。资产版本按发布计数，内容摘要按内容计算。工作区目录中的技能没有发布，也有 Skill 包快照
- **别混 ②**：**不是[上下文快照提醒](record-and-context.md#ul-context-snapshot-reminder--上下文快照提醒--context-snapshot-reminder)**，与 runtime context 的快照无关
- **注意 ①**：**这里的「内容摘要」指按内容算出的散列值（digest），不是文字摘要**。不要裸写「摘要」指它，见 [C-82](../conflicts.md#c-82摘要的两种意思)
- **注意 ②**：[采用依据](agent-runtime-loop.md#ul-adoption-basis--采用依据--adoption-basis)与读取结果引用一个 Skill 包时，记的是它的 Skill 包快照的内容摘要
- **注意 ③**：已发布版本的文件清单是资产这一侧的[包的清单](#ul-package-manifest--包的清单--package-manifest)。Skill 包快照是 Skill 这一侧的值，工作区目录没有发布版本也有。读已发布版本时，快照由包的清单封出，两者列的是同一批文件

### UL-material-basis · Skill 材料依据 · Skill Material Basis

> **中**：调用方手里的一个值，指明它此前读到的一份具体 Skill 材料。这个值只含四项：
> 这个[技能](#ul-skill--技能--skill)的[能力标识](scope-and-resolution.md#ul-capability-identifier--能力标识--capability-identifier)、
> 那份材料的[来源层](scope-and-resolution.md#ul-source-layer--来源层--source-layer)、
> 一个[资产版本](#ul-asset-version--资产版本--asset-version)，以及那份材料的 [Skill 包快照](#ul-package-snapshot--skill-包快照--skill-package-snapshot)的内容摘要。
> 来源层为工作区时，资产版本可以缺省。其他三项总是存在。
> 读取 Skill 材料的结果把它交给调用方。调用方在后续读取时带回它，要求读到同一份材料。
> 它不含包的位置。它不授予访问：带着它的读取，仍按读取当时的条件核对读取权。
> 能力标识、来源层与内容摘要都相同的两个 Skill 材料依据，指同一份材料。
>
> **EN**: A value in the caller's hands that identifies one specific Skill material that the
> caller read before. The value holds only four items: the skill's capability identifier, the
> source layer of that material, an asset version, and the content digest of that material's
> package snapshot. When the source layer is the workspace, the asset version can be absent. The
> other three items are always present. A result that reads Skill material gives it to the caller.
> The caller brings it back in a later read to ask for the same material. It holds no package
> location. It grants no access: a read that carries it still checks the right to read under the
> conditions at the time of that read. Two material bases with the same capability identifier,
> source layer and content digest identify the same material.

- **形态**：属性
- **出处**：缺产品原文。[Skill 产品页 J-SK03](../../product/skills/design.md#j-sk03-按需读取正文或指定资源)（rev 13）只要求读取返回实际取得内容的来源、版本及范围，并要求「历史可见性不授予新的访问」。把版本写成能力标识、来源层、资产版本与内容摘要四项，并交给调用方带回，这一做法来自 Skill 组的技术设计，那不是本词表的合法出处。工作区来源的资产版本可以缺省，这一点是负责人对 [C-83](../conflicts.md#c-83工作区目录技能的-skill-材料依据中的资产版本) 的裁定（2026-11-03）。出处缺口由产品负责人闭合：在 Skill 产品页写出 Skill 材料依据，或裁定它只是技术概念并在[现行词义](../index.md#现行词义)记下裁决
- **⚠️ 别混 ①**：**不是[采用依据](agent-runtime-loop.md#ul-adoption-basis--采用依据--adoption-basis)**。采用依据是一次执行在采用时实际取用了什么的记录，由系统保留。Skill 材料依据是一次读取交给调用方的值，由调用方保管与带回
- **别混 ②**：**不是 [Skill 包快照](#ul-package-snapshot--skill-包快照--skill-package-snapshot)本身**。Skill 包快照是全部条目的清单；Skill 材料依据只带它的内容摘要，另带能力标识、来源层与资产版本
- **别混 ③**：**不是 Skill 包的位置**。位置不在 Skill 材料依据里，调用方不能用它指定从哪里读取
- **注意 ①**：「内容摘要」指散列值，不是文字摘要，见 [C-82](../conflicts.md#c-82摘要的两种意思)

## 构成关系

### UL-asset-composition · 资产组合 · Asset Composition

> **中**：资产之间、资产与 agent 之间、属性与资产之间的**同一种关系**，不是几种。
> 三条规则：**引用指向[能力标识](scope-and-resolution.md#ul-capability-identifier--能力标识--capability-identifier)**、
> **组合图不得成环**、**组合不转移[定义所有权](circulation-and-entitlement.md#ul-definition-ownership--定义所有权--definition-ownership)**。
>
> **EN**: **One and the same relation** holding between assets, between assets and an
> agent, and between attributes and assets — not several mechanisms. Three rules:
> **references point at capability identifiers**, **the composition graph must be
> acyclic**, and **composition transfers no definition ownership**.

- **形态**：属性
- **出处**：[PF-002 §5.1](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#51-组合是一种关系不是几种)（rev 32）
- **别混**：与[作用域合成语义](scope-and-resolution.md#ul-scope-composition-semantics--作用域合成语义--scope-composition-semantics)不是一回事——**裸写「组合」不作数**
- **注意 ①**：这一节在 PF-002 里标着「**PM 推导，待产品负责人确认**」
- **注意 ②**：**「环」指沿引用展开会回到自己、展开不完的那一种**；[Skill 与 Tool 互相引用不算](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#谁能组合谁)——两边各装一份就完

### UL-agent-constitution · agent 构成 · Agent Constitution

> **中**：装配清单记录的 agent 组成：采用的 AgentDefinition、Loop 与 extensions、提示词组合规则及会话能力访问关系。清单记录当次采用依据，不把会话能力条目的后续数据、实现和可用性冻结在一个 Agent runtime 的存活期。替换 runtime 自身捕获的组成不更换会话固定的 agent 身份。
>
> **EN**: The agent composition recorded in an assembly manifest: the adopted AgentDefinition, loop and extensions, prompt composition rules and access to session capabilities. The manifest records adoption inputs; it does not freeze later capability data, implementations or availability for the lifetime of an Agent runtime. Replacing the runtime’s own captured composition preserves the session’s fixed agent identity.

- **形态**：属性
- **出处**：[PF-004 §4 注入](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#注入)（rev 20） · [§5.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#53-三个时刻)（rev 20）
- **弃用的说法**：**「agent 构成 / Instance Constitution」**——
  2026-09-20 之前的名字，主语是已退役的「运行实例」，见 [现行词义](../index.md)
- **别混**：构成记录、会话能力的当前采用值和单次调用的实际输入是不同时间粒度；能力条目变化本身不等于 runtime 的直接依赖变化。

### UL-action-space · 动作空间 · Action Space

> **中**：一个会话中 agent 能识别并尝试发起的动作集合。它有两个来路：装进上下文的常驻条目，是采用点上定下的记录，会话内只增不减；经取用入口能发现的条目，按主体此刻的事实现算，不是存下来的集合。常驻条目遇到定义变更、禁用、卸载或撤权时变成不可用，不删除该身份。可尝试发起不等于获准执行；不可用时由替换件返回原因。
>
> **EN**: The actions an agent can recognize and attempt in a session. It has two sources: resident entries placed in the context, which are a record fixed at the adoption point and only grow within a session; and entries discoverable through the access entry point, computed from the subject's facts at that moment and never stored as a set. A resident entry becomes unavailable, and keeps its identity, when its definition changes or it is disabled, unloaded or revoked. An attempt is not execution authorization; an unavailable entry returns its reason through a stand-in.

- **形态**：视图
- **出处**：[工具执行产品页 定义、已知能力与一次执行](../../product/tool-execution/design.md#定义已知能力与一次执行)（rev 20） · [官方工具 Tools()](../../product/official-tools/design.md#tool-tools)（rev 39） · [PF-004 §4 动作空间](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#动作空间) · [§6.3 三类变化背后只有一条判据](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#三类变化背后只有一条判据系统提示词的成分会不会变) · [§6.5](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-004-agent-definition-and-assembly/design.md#65-权限变化动作空间不变)（rev 20）
- **别混**：能力身份可见不等于定义内容、实现绑定或可执行集合不变；也不要求每次提示词包含全部已知能力。能发现的那部分就是[工具条目](reach-and-availability.md#ul-tool-entry--工具条目--tool-entry)与此刻合法可用的 Skill，主体此刻没有使用资格的不出现。
- **注意**：封存的 PF-004 把它写成「由合法纳入会话的能力条目投影、整体单调增加」。现行产品里只有常驻那部分是这样，见 [C-79](../conflicts.md#c-79能发现的范围与会话已知能力)。

### UL-session-slash-command-set · 会话斜杠命令集 · Session Slash-Command Set

> **中**：**一个会话此刻能点名的全部[入口项](reach-and-availability.md#ul-command-entry--入口项--command-entry)**：按发问的租户、主体与会话，向每个[入口来源](reach-and-availability.md#ul-command-entry-source--入口来源--command-entry-source)现问得到的那些。交付面与受理都只按它识别——**不在里面的名字，对这个会话就是不存在**，不论它在别处有没有、这个人为什么用不了。它不存：资产或 Skill 一变，下一次读就是新的；某个来源此刻答不出，只有它那一部分写明无法判断。
>
> **EN**: **All the command entries a session can name right now**: those obtained by asking every command entry source, at that moment, on behalf of the asking tenant, subject and session. The delivery surface and intake recognize names against this set alone — **a name outside it does not exist for this session**, whether or not it exists elsewhere and whatever the reason the person cannot use it. It is not stored: when an asset or a skill changes, the next read is the new one; when a source cannot answer now, only its part is marked as undecidable.

- **形态**：视图
- **出处**：[Slash Command J-SC06](../../product/slash-commands/design.md#j-sc06-清单跟着事实走不等刷新) · [J-SC02](../../product/slash-commands/design.md#j-sc02-在输入框里找到能点名的东西)（rev 5）
- **别混**：[动作空间](#ul-action-space--动作空间--action-space)在权限变了时**不变**，agent 因此知道「存在，只是不许」；
  会话斜杠命令集**恰好相反**——无权使用的**就不在里面**，人得到的回答是「没有这个命令」
- **注意**：收窄与放宽都从下一次读起生效，不等重新加载，也不重新装配 agent

### UL-official-tool · 官方工具 · Official Tool

> **中**：官方承诺提供、并持续优化与维护的[工具](#ul-tool--工具--tool)。它随部署提供，带 official 标志，不能被同名的工具替换。
> 「官方」说的是谁提供，不说它有几个命令，也不说它是否[常驻](reach-and-availability.md#ul-residency--常驻--residency)：一个 agent 带哪些由它的 [Agent 定义](#ul-agent-definition--agent-定义--agent-definition)决定，可以一个都不带。
>
> **EN**: A tool that the project commits to provide, and keeps improving and maintaining. It ships with
> the deployment, carries the official mark, and cannot be replaced by a tool of the same name.
> "Official" says who provides it. It does not say how many commands the tool has, or whether it is
> resident: the agent definition decides which tools an agent carries, and may carry none.

- **形态**：变体（父：[工具](#ul-tool--工具--tool)）
- **出处**：[官方工具：常驻与命令可用性](../../product/official-tools/design.md#常驻与命令可用性)（rev 39） · [官方提供的资产](../../product/assets-and-rules/design.md#官方提供的资产)（rev 20）
- **弃用**：~~meta 能力~~（~~Meta Capability~~）、~~meta tool~~、~~元工具~~、~~元能力~~——它们把「谁提供的」「多命令」「必定常驻」「不可禁用」四件事捆成一个概念，而「多命令」「常驻」「禁用」各有自己的规则
- **别混**：具体的工具（`Tools()`、`Shell()` 等）是它的实例，词表不为每一个各立一条
- **注意 ①**：权限作用在命令这一级，不改变工具常驻与否。命令可以声明[调用条件](reach-and-availability.md#ul-invocation-condition--调用条件--invocation-condition)，条件不成立时命令照样在表里，调到时不运行并说明原因
- **注意 ②**：Run 中途新装载的工具不进[常驻工具集合](reach-and-availability.md#ul-resident-tool-set--常驻工具集合--resident-tool-set)，agent 经 `Tools()` 够到它们

### UL-prompt-slot · 提示词槽位 · Prompt Slot

> **中**：**agent 始终直接看见的一个条目**——正文说「在系统提示词里」指的就是这种始终可见的呈现，不限定它落在一次模型请求的哪个位置。
> 标了[常驻](reach-and-availability.md#ul-residency--常驻--residency)的占一个，没标的不占；
> **多命令工具整套只占一个**，因此常驻预算的正确用法是
> **把钱花在入口上，不是花在具体动作上**。
>
> **EN**: **One entry the agent always sees directly** — "in the system prompt" in the product text means this always-visible rendering, wherever it lands in a request. Whatever is
> marked resident takes one; whatever is not takes none. **A multi-command tool
> takes a single slot for its whole command set**, so the right way to spend a
> resident budget is **on entry points, not on individual actions**.

- **形态**：视图
- **出处**：[PF-006 §4 槽位](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-006-tools-and-skills/design.md#槽位)（rev 24） · [官方工具：产品规则](../../product/official-tools/design.md#常驻与命令可用性)（rev 39）
- **别混**：**裸写「槽位」不作数**——它专指系统提示词里的那种占位
- **注意**：**不占槽位不等于不在[动作空间](#ul-action-space--动作空间--action-space)里**——见[三层正交](reach-and-availability.md#三层正交这是本卷的地基)

## 拿哪个模型去做

### UL-model-profile · 模型档案 · Model Profile

> **中**：**关于一个可被调用的模型的全部事实**——上游认哪个名字、能走哪几家供应商、
> 收得下和给得出哪几种模态、原生读得了哪些不属于任何模态的文件类型、一次能吃多少吐多少、送进去之前还有什么限制、随它带上哪些[请求参数](#ul-model-request-parameters--模型请求参数--model-request-parameters)。
> **上游输入限制的事实与本档案实际提供的有限输入范围分别声明；上游限制可明确未知，未知不等于无限制。**
> 输入 token 的发前限额检查可以采用有依据的估算与明确配置的余量；**通过检查不保证上游实际 token 必然不超限**。
> 字节与图片数量仍按实际值精确检查；上游实际用量与费用独立记录，不用估算替代。
> **它是数据，不是[资产](#ul-asset--资产--asset)**：「用哪个模型」是某份
> [Agent 定义](#ul-agent-definition--agent-定义--agent-definition)的一项[设置](#ul-setting--设置--setting)，
> **那项设置记的是一个路由名，名字背后必须是一条档案**——档案自己独立存在、读得出来。
> **一条档案是哪一条，看它所在的范围（出厂默认、某个组织或某个租户）、它的[模型类型](#ul-model-kind--模型类型--model-kind)加它的路由名**：
> 同一个范围、同一种模型类型里一个路由名只对应一条（在册的、已撤回的都算），不同范围里可以各有一条同名的；
> **路由名一旦定下不可改**，改了就是另一条档案。
> **同名的几条按层覆盖**：一个会话用到这个名字时，在它所在的范围链上取最具体一格的那一条（租户 > 组织 > 官方），
> 先滤掉已撤回的与这个范围不允许的，模态对不上的与缺凭据的不滤；**用哪一条由层序定，不由引用它的人挑**。
>
> **EN**: **Everything the system holds about one callable model** — the name upstream
> answers to, which providers it may go through and in what order, which modalities it
> takes in and gives out, which file types outside every modality it reads natively, how much it reads and writes in one go, what else must
> hold before a request goes out, and which **request parameters** travel with it. **Upstream input-limit facts
> and this profile’s finite supplied input range are declared separately; an upstream limit may be explicitly
> unknown, which does not mean unlimited.** Pre-send input-token limit checks may use a supported
> estimate with an explicitly configured margin; **passing does not guarantee that the upstream's
> actual token count stays within the limit**. Bytes and image counts are still checked exactly;
> actual upstream usage and cost are recorded separately, never replaced by estimates.
> **It is data, not an asset**: "which model" is a
> setting on an agent definition, and **that setting records a routing name behind which
> there must be one profile**, which exists in its own right and can be read back. **Which profile it is
> follows from its scope (factory default, one organization or one tenant), its model kind and its
> routing name**: within one scope and one model kind a routing name maps to exactly one profile (listed or
> withdrawn), while different scopes may each hold one under the same name; **the routing
> name never changes** — change it and it is a different profile. **Same-named profiles override
> by layer**: when a session uses the name, the most specific slot on its scope chain wins
> (tenant > organization > official), after withdrawn profiles and those this scope does not allow
> are filtered out — modality mismatch and a missing credential do not filter; **which one is used is
> decided by the layer order, never picked by whoever references it**.

- **形态**：对象
- **出处**：[PF-013 §4 模型档案](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#模型档案) ·
  [上游限制与档案提供的上限](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#上游限制与档案提供的上限) ·
  [档案的身份：所在范围加路由名](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#档案的身份所在范围加路由名) ·
  [PF-013 flows §3.1 一条模型档案](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/flows.md#31-一条模型档案)（rev 17） ·
  [模型调用：多模态内容及转换](../../product/model-invocation/design.md#多模态内容及转换) ·
  [档案、选择与实际调用](../../product/model-invocation/design.md#档案选择与实际调用)（rev 17）
- **⚠️ 别混 ①**：**官方档案 / 自建档案**（谁建的、落在哪一层）**不是
  [官方件](circulation-and-entitlement.md#ul-official-asset--官方件--official-asset) /
  [自定义件](circulation-and-entitlement.md#ul-customized-asset--自定义件--customized-asset)**——
  后一对说的是**资产**的来源，而档案不是资产。**两套词各有各的对象，不能互相套用**
- **别混 ②**：**不是[一次模型调用](execution-and-outcome.md#ul-model-call--一次模型调用--model-call)**——
  那是有头有尾的计算资源，档案是长期的数据；**也不是上游那个模型本身**——
  **档案是我们对它的记载**，记载会过期，而模型不因为我们改了档案就变
- **注意 ①**：**建档 → 在册 ⇄ 已撤回**，**没有终态，而那一行永远保留**——
  已撤回的能[恢复在册](#ul-profile-listing-status--档案在册状态--profile-listing-status)，恢复的还是原来那一条；
  删了行，还指着它的会话就只说得出「未知模型」，而不是「已下架」，也再恢复不了它
- **注意 ②**：**「已撤回」与「这个范围不允许它」是两件事**——
  后者那条档案照样在册，只是在这个范围[求值](scope-and-resolution.md#ul-scope-evaluation--作用域求值--scope-evaluation)算不出来
- **注意 ③**：**同一个路由名在[展示列表](scope-and-resolution.md#ul-model-display-list--模型展示列表--model-display-list)里能选的只有一行**——胜出的那一条；被盖住的同名条目照列、带来源、标「被某层同名档案覆盖」，选不了。
  「用哪个模型」那项设置记的是路由名，不是某一层的某一行；它落到哪一行每次用到时按层序现算——同一个名字在两个成员的会话里可以落到不同层的两行
- **注意 ④**：**「已下架」说的是一个名字**——链上同名的每一条都撤回了才说；最具体那一条撤回而链上另有同名在册的，调用照发、用那一条，不是替用户改选
- **注意 ⑤**：**组织的锁锁的是名字**——锁得住名字锁不住实现：成员在自己那层建一条同名的，供应商与参数就是他的了；组织建了与官方同名的自建档案，没配自己凭据的成员这个名字就用不了

### UL-model-kind · 模型类型 · Model Kind

> **中**：**一条[模型档案](#ul-model-profile--模型档案--model-profile)按调用的方式属于的那一类，取 `llm`、`decisions`、`live`、`generation`、`embedding`、`rerank` 六者之一。**
> `llm` 是一问一答，回复一段一段到达。`decisions` 是对一份材料答一组固定题型的题，一次交回全部答案。
> `live` 是一通持续的实时会话，进行中双方都在送内容。
> `generation` 是按一组参数提交一次，产出一份或几份整份的图、视频或音频；上游可能把它排成作业，几分钟后才完成。
> `embedding` 把一组内容各变成向量，意思相近的向量也相近。`rerank` 拿一句问话，给一组内容排出先后。
> **它说的是怎样调用，不是收发什么**：一条档案收发哪些[模态](record-and-context.md#ul-modality--模态--modality)另外写明，两者互不决定。
> 同一个上游型号在一家[模型供应商](#ul-model-provider--模型供应商--model-provider)下可以有两条模型类型不同的档案。
>
> **EN**: **The class that a model profile belongs to by the way it is called, one of `llm`, `decisions`,
> `live`, `generation`, `embedding` and `rerank`.** An `llm` call is one request, and its reply arrives in parts. A `decisions` call puts a fixed
> set of typed questions to one material and returns all answers at one time. A `live` call is one
> continuous real-time session, and both sides send content while it runs. A `generation` call submits one
> set of parameters one time and gives one or more whole images, videos or audio items. The upstream can
> queue it as a job that takes minutes to finish. An `embedding` call turns each of a list of items into a vector,
> and vectors of close meaning are close. A `rerank` call puts a list of items in order by one query. **The kind states how the model
> is called, not what it takes and gives**: a profile states its modalities separately, and neither decides
> the other. One upstream model can have two profiles of different kinds under the same model provider.

- **形态**：属性（[模型档案](#ul-model-profile--模型档案--model-profile)身份的一部分）
- **出处**：[模型调用：档案、选择与实际调用](../../product/model-invocation/design.md#档案选择与实际调用)（rev 17）
- **别混**：**不是[模态](record-and-context.md#ul-modality--模态--modality)**——模态说进出的是文字、图片还是语音；一个 `llm` 型号可以输出图片，它仍是 `llm`
- **别混 ②**：**不是型号的家族或厂商**——同一个型号经两种接口提供时属于两类

### UL-official-model-profile · 官方档案 · Official Model Profile

> **中**：**随系统发布、位于出厂默认层的那种[模型档案](#ul-model-profile--模型档案--model-profile)。**
> 它自己**不含凭据**——没有自带凭据的租户用它时，取的是所用[模型供应商](#ul-model-provider--模型供应商--model-provider)凭据项的官方层，那一层只由部署写入，产品里的设置操作改不了它；
> 它与自建档案**在同一份列表里**展示；**自建档案与它同路由名时，自建的按层覆盖它**。
> 每条官方档案对应一家官方供应商的[供应商模型目录](#ul-provider-model-catalog--供应商模型目录--provider-model-catalog)里的一个型号，路由名就是那个型号在这家的名字。
>
> **EN**: **A model profile that ships with the system and sits at the factory-default layer.** It
> **carries no credential** of its own — a tenant without its own credential uses the official layer of
> the credential items of the model provider it sends to, which only the deployment writes and no
> setting operation in the product can change; it is shown **in the same single list**
> as custom profiles, and **a custom profile under the same routing name overrides it by layer**.
> Each official profile matches one model in the provider model catalog of an official provider, and its
> routing name is the name that provider gives the model.

- **形态**：变体（父：[模型档案](#ul-model-profile--模型档案--model-profile)）
- **出处**：[PF-013 §4 官方档案 / 自建档案](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#官方档案--自建档案) ·
  [§5.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#56-凭据挂在范围上不挂在档案上) ·
  [§6.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#63-官方与自建在同一份列表里)（rev 17） ·
  [模型调用：档案、选择与实际调用](../../product/model-invocation/design.md#档案选择与实际调用)（rev 17）
- **⚠️ 别混**：**不是[官方件](circulation-and-entitlement.md#ul-official-asset--官方件--official-asset)**——官方件说的是资产的来源，而档案不是资产；**所以这里叫「档案」不叫「件」**

### UL-custom-model-profile · 自建档案 · Custom Model Profile

> **中**：**组织的超级管理员或租户在自己那一层建的[模型档案](#ul-model-profile--模型档案--model-profile)。**
> 它自己**不存凭据**，调用时取**发起调用的那个租户自己这一层的**[模型凭据](#ul-model-credential--模型凭据--model-credential)——
> 建在组织层的也一样，成员调它用的是成员自己这一层的；
> 在册期间可以修订，**路由名与来源除外**——换路由名就是另建一条。它的身份含所在范围：
> 组织层与租户层各建一条同名的、或与官方档案同名，都成立；**同名时按层覆盖**——租户层的盖组织层的，自建的盖官方的。
>
> **EN**: **A model profile that an organization's super administrator, or a tenant, creates at their
> own layer.** It **stores no credential** and at call time uses **the calling tenant's own model
> credential** — one created at the organization layer included: a member calling it uses that
> member's own; while listed it may be revised, **except for its routing name and origin** — a new
> routing name means a new profile. Its identity includes its scope: one at the organization layer
> and one at the tenant layer under the same name, or one sharing a name with an official profile,
> are all valid; **same-named profiles override by layer** — tenant over organization, custom over official.

- **形态**：变体（父：[模型档案](#ul-model-profile--模型档案--model-profile)）
- **出处**：[PF-013 §4 官方档案 / 自建档案](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#官方档案--自建档案) ·
  [§5.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#56-凭据挂在范围上不挂在档案上)（rev 17） ·
  [flows §四 角色与操作](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/flows.md#四角色与操作)（rev 17）
- **⚠️ 别混**：**不是[自定义件](circulation-and-entitlement.md#ul-customized-asset--自定义件--customized-asset)**——理由同上
- **注意**：**组织层建的档案，成员在自己这一层配上凭据之前用不上**——列表上标明缺的是什么；组织那一层给不了他兜底的凭据

### UL-profile-listing-status · 档案在册状态 · Profile Listing Status

> **中**：**一条[模型档案](#ul-model-profile--模型档案--model-profile)是「在册」还是「已撤回」。**
> 在册的能被新选中；已撤回的不能，**但行还在、读得出来**。
> **「已下架」说的是一个名字，不是一行**：会话用的那个名字在链上同名的每一条都撤回了，才说「已下架」而不是「未知模型」；
> 最具体那一条撤回了、链上另有同名在册的，名字落到那一条，调用照发。
> **已撤回的可以恢复在册**：恢复的还是原来那一条（同一个范围、同一个路由名），谁撤得了它谁就恢复得了它；
> 还指着它的会话不用换就接得上。**两个取值之间来回都走得通，没有终态。**
>
> **EN**: **Whether a model profile is listed or withdrawn.** A listed profile can be newly selected;
> a withdrawn one cannot, **yet its row remains and can still be read**. **"Withdrawn" as a status
> shown to a session is said of a name, not a row**: only when every same-named profile on the session's
> scope chain is withdrawn does the session say "withdrawn" rather than "unknown model"; if the most
> specific one is withdrawn but another same-named profile on the chain is listed, the name falls to that
> one and calls go out as usual. **A withdrawn profile can be relisted**: what comes back is the very same
> profile (same scope, same routing name), relistable by whoever could withdraw it, and a session still
> pointing at it reconnects without switching. **Both transitions are open; neither value is terminal.**

- **形态**：状态
- **出处**：[PF-013 §4 在册 / 已撤回](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#在册--已撤回) ·
  [§6.4](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#64-撤回不删行会话指向被撤回的档案时说已下架)（rev 17） ·
  [flows §3.1](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/flows.md#31-一条模型档案)（rev 17）
- **别混**：**「这个范围不允许它」不是这里的取值**——那是求值的结果，档案照样在册；两者要用户做的事不同：已下架要换一个，不被允许要去找管理员
- **注意**：**同一个范围里想再用一个已撤回档案的路由名，走的是「恢复在册」，不是「建档」**——那个名字在这个范围里只对应这一条

### UL-allowed-providers · 允许的供应商 · Allowed Providers

> **中**：**[模型档案](#ul-model-profile--模型档案--model-profile)上的一项属性：这条档案允许走哪几家[供应商](#ul-model-provider--模型供应商--model-provider)、按什么次序。**
> 有序、非空；**顺序就是重试挂件逐家去试的顺序**，每一次发出只走其中一家。建档时给，可改。
>
> **EN**: **An attribute of a model profile: which [providers](#ul-model-provider--模型供应商--model-provider)
> the profile may go through, and in what order.** Ordered and non-empty; **the order is the order in which
> the retry extension tries them**, each send going through exactly one. Set when the profile is created; may be changed.

- **形态**：属性
- **出处**：[PF-013 §4 模型档案](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#模型档案) ·
  [§5.12 系统自带一件默认的](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#系统自带一件默认的所以开箱就有重试)（rev 17） ·
  [模型调用：凭据的范围](../../product/model-invocation/design.md#凭据的范围)（rev 17）
- **注意**：它是[试尽](execution-and-outcome.md#ul-retry-exhaustion--试尽--retry-exhaustion)这个判断的**输入**，不是试尽的定义
- **别混**：**列表里的每一项是对一家[模型供应商](#ul-model-provider--模型供应商--model-provider)的引用，不是模型供应商本身**——
  模型供应商是一份资产，档案不是资产、只引用它；[模型凭据](#ul-model-credential--模型凭据--model-credential)按模型供应商与层配置，不挂在档案或这一项上

### UL-provider-fallback · 供应商回退 · Provider Fallback

> **中**：**[模型档案](#ul-model-profile--模型档案--model-profile)上的一项是 / 否属性：第一家不行时，允不允许往后换一家。**
> 允许时，默认的重试件顺着[次序](#ul-allowed-providers--允许的供应商--allowed-providers)每家至多试一次；
> 不允许时，**同一家退避之后至多再试一次**——不许的是换家，不是再试。建档时给，可改。
>
> **EN**: **A yes/no attribute of a model profile: whether, when the first provider fails, the call may
> move on to the next.** If allowed, the default retry extension tries each provider in order at most
> once; if not, **it retries the same provider at most once after back-off** — what is forbidden is
> switching provider, not retrying. Set when the profile is created; may be changed.

- **形态**：属性
- **出处**：[PF-013 §4 模型档案](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#模型档案) ·
  [§5.12 系统自带一件默认的](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#系统自带一件默认的所以开箱就有重试)（rev 17）
- **注意**：它同样只是[试尽](execution-and-outcome.md#ul-retry-exhaustion--试尽--retry-exhaustion)的输入；租户换掉默认重试件之后，怎么读它由那一件定

### UL-model-provider · 模型供应商 · Model Provider

> **中**：**模型请求真实到达的那一家上游服务。**它是资产类别 `model-provider` 的一份[资产](#ul-asset--资产--asset)，
> 正文说明它用哪些协议、每种协议的端点在哪里、怎样计费，以及它需要哪些凭据项。
> 每个凭据项是它声明的一项秘密[设置](#ul-setting--设置--setting)，某一层为这一项配上的值是[模型凭据](#ul-model-credential--模型凭据--model-credential)；
> 一家可以声明多个凭据项，也可以一个都不声明。
> 正文还带它的[供应商模型目录](#ul-provider-model-catalog--供应商模型目录--provider-model-catalog)；它另声明两项普通设置，各型号的[模型启用](#ul-model-enablement--模型启用--model-enablement)与[缺省推理强度](#ul-default-reasoning-effort--缺省推理强度--default-reasoning-effort)。
> 它的身份按资产的规则确定：能力标识是「`model-provider` ＋ name」，同一个能力标识下可以有不同的具体资产，
> 分得出这一家与那一家靠的是具体资产。官方供应商对每个合法租户视为已持有。
>
> **EN**: **The upstream service that a model request actually reaches.** It is one asset of the asset
> category `model-provider`. Its body states which protocols it speaks, where the endpoint for each protocol is,
> how it charges, and which credential items it needs. Each credential item is a secret setting that the provider declares,
> and the value set for that item at one layer is a model credential. A provider may declare several
> credential items, or none. The body also carries its provider model catalog. The provider also declares two
> ordinary settings: the model enablement and the default reasoning effort of each model.
> Its identity follows the asset rules: the capability identifier is
> "`model-provider` + name", one capability identifier can have different concrete assets, and the concrete
> asset tells one provider apart from another. An official provider counts as held by every legitimate tenant.

- **形态**：变体（父：[资产](#ul-asset--资产--asset)）
- **出处**：[模型调用：凭据的范围](../../product/model-invocation/design.md#凭据的范围)（rev 17） ·
  [资产与规则：让共同能力可治理，也让具体资产独立发展](../../product/assets-and-rules/design.md#让共同能力可治理也让具体资产独立发展)（rev 20）
- **别混 ①**：**不是[允许的供应商](#ul-allowed-providers--允许的供应商--allowed-providers)里的一项**——那一项是档案对它的引用；档案不是资产，模型供应商是
- **别混 ②**：**不是 [Cordis 服务提供者](architecture-core-and-extension.md#ul-cordis-service-provider--cordis-服务提供者--cordis-service-provider)、
  [环境提供者](grounding-and-isolation.md#ul-environment-provider--环境提供者--environment-provider)这类「提供者」**——那些是系统里兑现一项能力的角色；
  模型供应商在系统之外，是模型请求的目的地。英文都叫 provider，跨 topic 引用写全名
- **注意**：代码里档案供应商条目指向它的字段是 `provider`，取值是它的 name

### UL-model-credential · 模型凭据 · Model Credential

> **中**：**一家[模型供应商](#ul-model-provider--模型供应商--model-provider)声明的一项秘密设置（凭据项），在某一层配上的那一份值。**
> 层是租户层或官方层。租户在自己这一层配置、更换和清除；官方层由部署提供，即正文所说的部署默认，产品操作改不了它。
> 供应商声明几个凭据项，就要几项凭据；一项都不声明的供应商不需要凭据。
> 一次调用的每个供应商条目在受理时选定一层，这次调用里这一条目只用这一层的凭据，不在两层之间逐项拼用；
> 选哪一层由模型调用的选层规则决定。
> 能看到的是每一层各自有没有配置、能不能用和配置时间，看不到秘密值。
>
> **EN**: **The value set at one layer for one secret setting, a credential item, that a model provider
> declares.** The layer is the tenant layer or the official layer. A tenant sets, replaces and clears
> values at its own layer. The deployment supplies the official layer, which the product text calls the
> deployment default, and no product operation can change it. A provider needs one credential for each
> credential item it declares, and a provider that declares none needs no credential. For each provider
> entry of a call, one layer is chosen when the call is accepted, and for the whole call that entry uses
> only that layer's credentials, never mixing items from the two layers. The layer-selection rule of model
> invocation decides which layer. A user can see, for each layer, whether a value is set, whether it is
> usable and when it was set, but never the secret value.

- **形态**：属性
- **出处**：[模型调用：凭据的范围](../../product/model-invocation/design.md#凭据的范围)（rev 17） ·
  [资产与规则：设置组合](../../product/assets-and-rules/design.md#settings-composition)（rev 20）
- **⚠️ 别混 ①**：**不在档案上**——[档案](#ul-model-profile--模型档案--model-profile)不是资产，自身不存凭据；
  凭据是模型供应商这份资产的设置值，依附对它的持有
- **别混 ②**：**裸写「凭据」不作数**——账号的登录凭据、[连接件](#ul-connector--连接件--connector)的接入凭据、
  [MCP 凭据](#ul-mcp-credential--mcp-凭据--mcp-credential)都叫凭据，**正式名一律带「模型」**
- **注意 ①**：**组织那一层不持有它**——本域不提供组织持有凭据、供成员共用的操作；组织层建的档案，成员在自己这一层配上凭据之前用不上
- **注意 ②**：清除后按缺失处理，不翻改已经发出的事实；实际用量与费用归真实调用及其租户
- **弃用说法**：~~BYOK~~——OpenRouter 响应里的 `is_byok` 是上游字段，说的是**上游那一侧**用了谁的 key，与本词条不是一回事，正文不用这个缩写

### UL-provider-model-catalog · 供应商模型目录 · Provider Model Catalog

> **中**：**一家[模型供应商](#ul-model-provider--模型供应商--model-provider)正文里列出的、这家适配的全部型号。**
> 每一项先说它属于哪种[模型类型](#ul-model-kind--模型类型--model-kind)，再说这家怎样称呼这个型号、它收发哪些[模态](record-and-context.md#ul-modality--模态--modality)、发行时缺省开不开，
> 以及这一类给人看的事实：`llm` 的是输入窗口多大、能选哪几档[推理强度](#ul-reasoning-effort--推理强度--reasoning-effort)；`generation` 的是产出图、视频还是音频；`live` 的是有哪些音色、接通时能带多少之前的对话、一次能交给它多长的一段话。
> 一项由模型类型加称呼识别，对应一条同模型类型、同名的[官方档案](#ul-official-model-profile--官方档案--official-model-profile)。
>
> **EN**: **The list of all models that a model provider adapts, as its body states it.** Each entry
> states its model kind, the name the provider gives the model, the modalities it takes and gives, whether
> the release enables it by default, and the facts of its kind that a person reads: for `llm`, the input
> window and the reasoning efforts a user can choose; for `generation`, whether it gives images, videos or
> audio; for `live`, its voices, how much earlier conversation a call can start with, and how long one
> passage given to it can be. The model kind and the name identify an entry. Each
> entry matches one official model profile with the same model kind and the same routing name.

- **形态**：属性（挂在模型供应商的正文上）
- **出处**：[模型调用：档案、选择与实际调用](../../product/model-invocation/design.md#档案选择与实际调用) · [凭据的范围](../../product/model-invocation/design.md#凭据的范围)（rev 17）
- **别混**：**不是[允许的供应商](#ul-allowed-providers--允许的供应商--allowed-providers)**——那是档案指向供应商；目录是供应商列出它的型号
- **别混 ②**：**不是设置的「目录」**——资产设置里按目标列出设置项的那份也叫目录，跨 topic 引用写全名

### UL-upstream-model · 型号 · Upstream Model

> **中**：**厂商发布的一个具体的模型。**它在系统外面；我们经一家[模型供应商](#ul-model-provider--模型供应商--model-provider)、用那家对它的称呼叫到它，这个称呼叫型号名。
> 同一个型号可以由几家供应商提供，也可以在一家供应商那里按几种[模型类型](#ul-model-kind--模型类型--model-kind)提供；每一种提供各有自己的[型号记录](#ul-model-record--型号记录--model-record)与[模型档案](#ul-model-profile--模型档案--model-profile)。
>
> **EN**: **One specific model that a vendor releases.** It is outside the system. The system reaches it
> through a model provider and by the name that the provider gives it, which is its model name. More than
> one provider can serve the same upstream model, and one provider can serve it as more than one model kind.
> Each such offer has its own model record and its own model profile.

- **形态**：属性
- **出处**：[模型调用：档案、选择与实际调用](../../product/model-invocation/design.md#档案选择与实际调用)（rev 17）；[Model 规格：传输与家族](../../../../packages/model/SPEC.md#传输与家族)
- **别混 ①**：**不是[模型档案](#ul-model-profile--模型档案--model-profile)**——档案是我们对它的记载
- **别混 ②**：**不是厂商，也不是家族**——家族是一组型号记录连同它们的规则与计量，由一个包带来；一个家族里有许多型号
- **别混 ③**：**不是[模型供应商](#ul-model-provider--模型供应商--model-provider)**——供应商是请求到达的那一家，厂商是做出模型的那一家，两者可以不是一家
- **注意**：系统里没有单独存着的「型号」：型号记录与模型档案各写明自己说的是哪一个

### UL-model-record · 型号记录 · Model Record

> **中**：**写明一家[模型供应商](#ul-model-provider--模型供应商--model-provider)经一种接口提供的一个[型号](#ul-upstream-model--型号--upstream-model)怎样收发的一份纯数据。**
> 它写线上的写法、参数怎样编、用量怎样数，走哪一份[引擎](#ul-model-engine--模型引擎--model-engine)，以及每条事实的依据。
> 一条记录是哪一条，看供应商、[模型类型](#ul-model-kind--模型类型--model-kind)与型号名。它带修订；内容变了就升修订、换掉旧的，旧的不留。
> 一次请求采用的是哪一份，由所有者、名字、修订与整条记录的摘要四项点名，发送时四项都相等才用。
>
> **EN**: **Plain data that states how to exchange requests and replies with one upstream model that one
> model provider serves on one interface.** It states the wire form, how to encode the parameters, how to
> count usage, which engine it uses, and the evidence for each fact. The provider, the model kind and the
> model name identify a record. A record has a revision: when its content changes, a new revision replaces
> the old one, and the old one is not kept. A request adopts a record by four items: the owner, the name,
> the revision and the digest of the whole record. The send uses a record only when all four are equal.

- **形态**：对象
- **出处**：[Model 规格：传输与家族](../../../../packages/model/SPEC.md#传输与家族)
- **别混 ①**：**不是[模型档案](#ul-model-profile--模型档案--model-profile)**——档案说这个模型能不能用、收什么、有多大，给选模型的一方读；型号记录说线上怎样写、怎样数，给请求的计量与发送用
- **别混 ②**：**不是[模型适配绑定](#ul-model-adaptation-binding--模型适配绑定--model-adaptation-binding)**——绑定是一次调用持有的那一份采用，记录是被采用的数据
- **注意**：型号记录由各家族的包带来，装配时合成一张家族表
- **弃用**：~~「家族记录」~~（同一样东西的另一个叫法）

### UL-model-engine · 模型引擎 · Model Engine

> **中**：**Model 里照一种接口收发的那部分代码**：把一次模型请求编成那种接口的线上写法，把上游的应答读成系统的事实。
> 一份引擎管一种接口，或相近的几种；一次发出走哪一份由[型号记录](#ul-model-record--型号记录--model-record)写明。引擎不认识任何供应商、厂商或型号家族：它们之间的差别只写在型号记录里，或写成带修订名的规则。
>
> **EN**: **The code in Model that sends and receives on an interface.** It encodes a model request in the
> wire form of that interface and decodes the upstream reply into facts of the system. An engine is for
> one interface, or for a few that are close. The model record states which engine to use. An engine knows no provider, vendor or
> model family. Their differences are in the model records, or in rules that have a revision name.

- **形态**：总称
- **出处**：[Model 规格：传输与家族](../../../../packages/model/SPEC.md#传输与家族)
- **别混**：**不是[转换引擎](#ul-converter-engine--转换引擎--converter-engine)**——那是媒体里可以装上、卸下的部件；讲 Model 的正文里可以简称「引擎」，别处写全名

### UL-model-enablement · 模型启用 · Model Enablement

> **中**：**租户对一家[模型供应商](#ul-model-provider--模型供应商--model-provider)的[供应商模型目录](#ul-provider-model-catalog--供应商模型目录--provider-model-catalog)里一项定的开或关。**
> 一项是一种[模型类型](#ul-model-kind--模型类型--model-kind)下的一个型号；同一个型号属于两类时，两项各自开关。
> 它是这家供应商声明的一项普通[设置](#ul-setting--设置--setting)在租户层的值；没有配过的项按目录里的发行缺省。
> 关着的那一项对应的官方档案，在这个租户的同名求值里算被配置排除。
>
> **EN**: **The on or off that a tenant sets for one entry in the provider model catalog of a model
> provider.** An entry is one model under one model kind. When a model has two kinds, the tenant sets each
> entry separately. The value is the tenant-layer value of an ordinary setting that the provider declares.
> An entry without a value uses the release default in the catalog. When an entry is off, its official
> profile counts as excluded by configuration in the same-name resolution for that tenant.

- **形态**：属性（挂在租户对这家供应商的持有上）
- **出处**：[模型调用：档案、选择与实际调用](../../product/model-invocation/design.md#档案选择与实际调用) · [用户看到的列表与切换](../../product/model-invocation/design.md#用户看到的列表与切换) · [凭据的范围](../../product/model-invocation/design.md#凭据的范围)（rev 17）
- **别混**：**不是资产的启禁**——资产的启禁作用于整份资产，官方资产不能禁用；模型启用作用于目录里的一个型号
- **别混 ②**：**不是[模型切换](#ul-model-switch--模型切换--model-switch)**——切换是会话换选中模型；启用决定一个型号能不能被选

### UL-reasoning-effort · 推理强度 · Reasoning Effort

> **中**：**用户为一次模型请求选的推理深浅，取 low、medium、high、xhigh、max 五档之一。**
> 一个型号支持哪几档，写在它的档案里；选哪一档就发出同名的一档，写进哪个请求参数归各家的适配。
>
> **EN**: **How deeply a user wants the model to reason for a request, one of the five levels low,
> medium, high, xhigh and max.** The profile of a model states which levels it supports. The level sent
> has the name of the level chosen; which request parameter carries it belongs to the adapter of the provider.

- **形态**：属性（[模型请求参数](#ul-model-request-parameters--模型请求参数--model-request-parameters)里的一项）
- **出处**：[模型调用：档案、选择与实际调用](../../product/model-invocation/design.md#档案选择与实际调用)（rev 17）
- **弃用**：~~「推理档位」~~

### UL-default-reasoning-effort · 缺省推理强度 · Default Reasoning Effort

> **中**：**租户给[供应商模型目录](#ul-provider-model-catalog--供应商模型目录--provider-model-catalog)里一个型号定的[推理强度](#ul-reasoning-effort--推理强度--reasoning-effort)，会话没有显式选择时采用。**
> 它只能是这个型号支持的一档；型号后来不再支持存下的那一档时，按没有设处理。
> 它是这家供应商声明的一项普通设置在租户层的值。
>
> **EN**: **The reasoning effort that a tenant sets for one model in a provider model catalog, used when the
> session has no explicit choice.** It can only be a level that the model supports. When the model stops
> supporting the stored level, the system treats the value as not set. It is the tenant-layer value of an
> ordinary setting that the provider declares.

- **形态**：属性（挂在租户对这家供应商的持有上）
- **出处**：[模型调用：档案、选择与实际调用](../../product/model-invocation/design.md#档案选择与实际调用) · [用户看到的列表与切换](../../product/model-invocation/design.md#用户看到的列表与切换)（rev 17）
- **别混**：**不是供应商自己的默认**——两者都没有时，请求不带推理强度，由供应商按它的默认处理

### UL-model-request-parameters · 模型请求参数 · Model Request Parameters

> **中**：[模型档案](#ul-model-profile--模型档案--model-profile)**身上的一项属性**：**发请求时随档案带上的那一组常用参数**——推理强度、temperature、seed 这一类——
> **名字与取值由系统统一定一份，各家 adapter 自己解析处理**；上游不认的项**不静默丢，留痕**。
> 一次请求实际带了什么，记在那次请求的可追溯组成里；「调模型之前」的拓展件可以只为这一次改掉它们。
>
> **EN**: An attribute of a **model profile**: **the set of common parameters that travel
> with the profile on every request** — reasoning effort, temperature, seed and the like —
> **named and typed once by the system, translated by each adapter on its own**; an item
> the upstream does not recognise is **never dropped silently but recorded**. What a given
> request actually carried is kept in that request's traceable composition; an extension
> at "before the model call" may override them for that one request.

- **形态**：属性
- **出处**：[PF-013 §4 模型档案](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#模型档案)（rev 17）
- **别混**：**不是[模型凭据](#ul-model-credential--模型凭据--model-credential)**——凭据是模型供应商声明的秘密设置在某一层的值，档案不存；参数挂档案、一档案一组
- **注意**：词表里有哪些参数、各取什么值，归规格，不归产品正文

### UL-mcp-credential · MCP 凭据 · MCP Credential

> **中**：一个 [MCP](#ul-mcp--mcp--mcp) 接入点**连对端时出示的那一份凭据**，
> 是这个接入点**挂在[租户](subjects-and-ownership.md#ul-tenant--租户--tenant)那一层**的一份[持有](circulation-and-entitlement.md#ul-asset-holding--资产持有--asset-holding)上的一项
> [落点与身份类](#ul-setting-category--设置项类别--setting-category)[设置](#ul-setting--设置--setting)：**一份持有一份值**，
> 决定对端**以哪个账号**认这个接入点。**组织那一层不持有它**——组织接入的接入点，由每个成员在自己的租户层取；工作区那一级取不了。
> 值有两种来路——**直接配上的一个静态值**，
> 或**经 OAuth、由人到对端点同意后取得的那一份**；两种来路是同一项设置。
> 经 OAuth 取得的那一份**续期不算换值**，续出来的仍归同一份持有。
>
> **EN**: The credential an **MCP** access point presents to its far side — a
> placement-and-identity **setting** on one **holding** of that access point **at the tenant
> layer**, **one value per holding**, deciding **which far-side account** the access point is
> recognised as. **The organization layer holds none** — for an access point the organization
> connected, each member obtains one at their own tenant layer; the workspace level cannot obtain
> one. The value arrives by one of two routes: **a static value set directly**, or **one
> obtained through OAuth after a person consents on the far side**; both are the same
> setting. Renewing an OAuth-obtained value **is not a change of value**, and what it
> renews into stays with the same holding.

- **形态**：属性
- **出处**：[PF-002 §4 MCP](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#mcp) ·
  [MCP 凭据：一份持有一份](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#mcp-凭据一份持有一份静态的或经-oauth-取得的) ·
  [§5.2 设置项分四类](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-002-assets-settings-and-permissions/design.md#设置项分四类资产声明每一项时必须标类别)（rev 32）
- **⚠️ 别混**：**不是[模型凭据](#ul-model-credential--模型凭据--model-credential)**——两者都是资产持有上的设置值，但挂在不同类别的资产上：
  模型凭据是[模型供应商](#ul-model-provider--模型供应商--model-provider)声明的凭据项在租户层或官方层的值；
  MCP 凭据是 **MCP 接入点持有**上的一项落点与身份类设置、一份持有一份。**两者同一条路：组织那一层都不持有**
- **别混 ②**：[连接件](#ul-connector--连接件--connector)的**鉴权绑定**方向相反（对面进来找我），不是这一项；它同样只在租户那一层配
- **注意**：经 OAuth 取得的那一步，正文**不裸写「授权」**（撞使用权与[授权表达](interaction-and-dispatch.md#ul-authorization-expression--授权表达--authorization-expression)），
  也不写「OAuth 登录」（撞[登录状态](subjects-and-ownership.md#ul-login-state--登录状态--login-state)）；写「经 OAuth 取得」

### UL-selected-model · 选中模型 · Selected Model

> **中**：**一条[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)当前指向的那个[模型档案](#ul-model-profile--模型档案--model-profile)路由名。**
> 它是一个**被记下来的取值**，**记的是路由名，不是某一层的某一行**——这个名字落到哪一条档案，每次用到时按层覆盖现算；
> **只因一次[模型切换](#ul-model-switch--模型切换--model-switch)而变**，[接续交接](agent-runtime-loop.md#ul-continuity-handoff--接续交接--continuity-handoff)不改变它；它摆在那儿，不会算不出来。
> **从没切换过时，它取「用哪个模型」这项设置沿层级求值出来的那个名字**——这就是它的初值。
> **它不是这一次请求实际用的那条**——那是[有效模型](#ul-effective-model--有效模型--effective-model)。
>
> **EN**: **The model-profile routing name a work thread currently points at** — a **recorded value**
> that **records a name, not a row at some layer** (which profile the name resolves to is computed by
> layer override each time it is used), and **changes only through a model switch**, not through a continuity handoff; it is always simply
> there. **Until the first switch, it is the name that the "which model" setting evaluates
> to across the layers** — that is its initial value. **Not the profile a given request actually goes out
> with**: that is the effective model.

- **形态**：属性
- **出处**：[PF-013 §4 选中模型 与 有效模型](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#选中模型-与-有效模型) ·
  [档案的身份：所在范围加路由名](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#档案的身份所在范围加路由名) ·
  [§5.9](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#59-换模型一条事实一个生效点零个新分支)（rev 17）
- **⚠️ 别混**：用户界面上「你正在用 X」说的是它；**「刚才那句话是 X 说的」说的是另一件事**，两者完全可以不是同一个答案
- **注意**：它是「用哪个模型」这项[设置](#ul-setting--设置--setting)在**会话那一格**的值；切换就是改这一格，**从没切换过时那一格没有值**，所以初值取沿层级求值的那一条
- **注意 ②**：**它的每一次改变，都先是工作线日志里的一条[切换](#ul-model-switch--模型切换--model-switch)事实**——[条目落盘即改变](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/flows.md#33-一个会话的选中模型)（PF-013 rev 12），没有「自动从 A 变成别的」这条转移
- **注意 ③**：**最具体那一条撤回了、链上另有同名在册的，它没变**——变的是这个名字落到哪一条，那不是改选；[§6.1](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#61-档案是一个对象那项设置的取值是对它的引用)（rev 16）标题里的「引用」指名字背后必须有一条档案，不指某一行

### UL-effective-model · 有效模型 · Effective Model

> **中**：**这一次请求实际用的那条[模型档案](#ul-model-profile--模型档案--model-profile)。**
> 它是**一次求值的结果，每次请求现算**：从[选中模型](#ul-selected-model--选中模型--selected-model)出发，
> 经[层级求值](scope-and-resolution.md#ul-scope-evaluation--作用域求值--scope-evaluation)（上层[锁死](scope-and-resolution.md#ul-immutable-marker--不可覆盖标记--immutable-marker)的压过它）得到一个路由名，
> 这个名字在范围链上按层覆盖落到一条档案，
> 再经「调模型之前」位置上的[拓展件](#ul-loop-extension--拓展件--loop-extension)可能的改写得出；
> **可以与选中模型不同**；**算不出来是一件非常态**。
> **不是「上一条回复是哪个模型生成的」**——那是留痕，是上一次求值的历史答案。
>
> **EN**: **The model profile one request actually goes out with** — **the result of an
> evaluation, computed afresh per request**: starting from the selected model, through
> scope evaluation (an upper level's lock wins) to a routing name, which resolves by layer
> override on the scope chain to one profile, then through whatever an extension at the
> "before the model call" position rewrites. It **may differ from the selected model**,
> and **failing to compute it is an off-nominal**. **Not "which model produced the last
> reply"** — that is a trace, the answer of an earlier evaluation.

- **形态**：视图
- **出处**：[PF-013 §4 选中模型 与 有效模型](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#选中模型-与-有效模型) ·
  [§5.10](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#510-合法目标集合与展示列表是两件事) ·
  [§6.9](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#69-合法目标算不出来时不替用户改选)（rev 17）
- **注意**：拓展件改掉它**不是静默的**——它[必须留下结论](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-012-agent-loop-and-run/design.md#610-能干预的拓展件必须留下结论)
- **注意 ②**：**出门之前核的是它，不是选中模型**——上层锁死了另一条，请求就用锁定的那条照常发出，不算失败；
  [只有它算不出来、或不是合法目标，这一次才失败](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#69-合法目标算不出来时不替用户改选)

### UL-model-switch · 模型切换 · Model Switch

> **中**：**用户把一条[工作线](agent-runtime-loop.md#ul-work-line--工作线--work-thread)的[选中模型](#ul-selected-model--选中模型--selected-model)换成另一个[合法目标](scope-and-resolution.md#ul-legal-target-set--合法目标集合--legal-target-set)路由名的那个动作。**
> 它先是一条落进[工作线日志](record-and-context.md#ul-work-thread-log--工作线日志--work-thread-log)的事实——**条目一落盘，切换就已经发生**，之后走不走得通不回头推翻它；
> **切换事实记的是路由名**，这个名字落到哪一条档案由按层覆盖定，切换改的是名字、不是某一行。
> **生效点在收到那条事实之后、下一次模型请求之前**：正在进行的那次调用照常跑完，仍用原来那条。
> 用户选了合法目标，切换就发生，**没有第二种结果**；它不给 loop 添任何分支。
>
> **EN**: **The act by which a user changes a work thread's selected model to another legal-target routing
> name.** It is first a fact written to the work thread log — **once the entry is written, the switch has
> happened**, and whatever follows does not undo it; **the switch fact records a routing name** — which
> profile the name resolves to is decided by layer override, so a switch changes the name, not a row.
> **It takes effect after that fact and before the next model request**, so a call already under way runs
> to its end on the old profile. Choosing a legal target always succeeds — **there is no second outcome**;
> the switch adds no branch to the loop.

- **形态**：过程
- **出处**：[PF-013 §5.9 换模型](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#59-换模型一条事实一个生效点零个新分支) ·
  [§6.5](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#65-切换是用户的直接命令合法目标不得拒绝) ·
  [§6.6](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#66-切换先是一条要被记录的事实) ·
  [§6.7](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/design.md#67-生效点收到那条事实之后下一次模型请求之前)（rev 17） ·
  [flows §3.3](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/flows.md#33-一个会话的选中模型)（rev 17）
- **别混 ①**：**选中模型变了，不等于[有效模型](#ul-effective-model--有效模型--effective-model)变了**——上层锁死过，求值出来的可能仍是别的
- **别混 ②**：**不是[当前租户身份](subjects-and-ownership.md#ul-current-tenant-identity--当前租户身份--current-tenant-identity)的切换**。裸写「切换」不作数
- **注意 ①**：**窗口更小、看着更「差」都不构成拒绝**——装不装得下，下一次请求前照常量、照常压缩
- **注意 ②**：**agent 可以代用户执行一条明确的切换指令，但不能为了绕开一次失败自己换**——[换模型不是模型调用那一层的手段](https://github.com/nemori-ai/omne-harness-lite/blob/1bbd0d6d6439441235da873e4a73b174f04fa3a0/.meta_harness/design/product.0.0.1.legacy/PF-013-model-profiles-and-invocation/flows.md#四角色与操作)
- **弃用**：~~「切换事实」~~作为概念名——那是这个动作落下的那条[记录条目](record-and-context.md#ul-record-entry--记录条目--record-entry)，不另立


### UL-scheduling-capability · 日程能力 · Scheduling Capability

> **中**：创建和管理跨时间工作安排、调度到期工作并触发对应执行或通知动作的可插拔能力，供系统安排自身机械工作，也供 harness agent 与用户推进短、中、长期事务与目标。
>
> **EN**: A pluggable capability for creating and managing work arranged over time, scheduling due work, and triggering execution or notification actions, supporting the system’s own mechanical work as well as short-, medium-, and long-term undertakings for harness agents and users.

- **形态**：总称
- **出处**：[日程与作业：产品需求](../../product/schedules-and-jobs/design.md#产品需求描述)（rev 10）
- **别混**：能力本身不同于一份 Schedule。

### UL-routine · 工作例程 · Routine

> **中**：一份日程内描述各次定时作业共同工作要求的数据属性，说明机械操作或 agent 工作目标以及适用的通知内容与目标租户；不含时间规则，也不承载单次作业的进度与成果，无独立身份或生命周期。出厂形式是供填入该属性的预置描述数据。
>
> **EN**: The work-description data held within a schedule, specifying the mechanical action or agent objective and applicable notification content and target tenant for its jobs. It excludes timing rules and per-job progress or results, and has no independent identity or lifecycle. Factory-provided forms are preset descriptions used to populate this data.

- **形态**：属性
- **出处**：[日程与作业：产品需求](../../product/schedules-and-jobs/design.md#产品需求描述)（rev 10）
- **别混**：各次 Job 共用工作定义，不共享执行状态；不同 Schedule 不共同引用一个可变 Routine 对象。

### UL-calendar-service · 日历服务 · Calendar Service

> **中**：供应业务日历及不可变版本、维护数据并提供日期知识与计算的独立能力统称。消费者选择由设置拥有者保存，日历按获授权的选择解析依据。
>
> **EN**: The independent capability that supplies business calendars and immutable versions, maintains their data, and provides date knowledge and calculations. Settings owners retain consumer selections; the calendar resolves authorized selections.

- **形态**：总称
- **出处**：[日历：产品需求](../../product/calendars/design.md#产品需求描述)（rev 4）
- **别混**：独立能力不表示必须独立部署。日历不拥有用户环境设置、Schedule 或 Job。

### UL-notification-capability · 通知能力 · Notification Capability

> **中**：让一个收件人知道一件已经发生的事的能力。来源交出事件，通知按收件人的通知订阅决定给谁、多急，放进收件人的收件箱，再推到它的投递去处。收件人是人或受托的 agent。
>
> **EN**: The capability that lets a recipient know about something that has happened. A source hands over an event. The notification domain uses the recipient's notification subscriptions to decide who gets it and how urgently, puts it in the recipient's inbox, and then delivers it to the recipient's destinations. A recipient is a person or an entrusted agent.

- **形态**：总称
- **出处**：[通知：产品需求](../../product/notifications/design.md#产品需求描述)（rev 10）
- **别混**：不是成果上报、普通会话回复或复制通知邀约本身。要一个人做决定归人在回路；交出一份要验收的工作归日程与作业。


### UL-system-schedule-definition · 系统日程定义 · System Schedule Definition

> **中**：系统提供的一项定期产品功能的版本化定义，说明工作模板、时间规则、可控性、参数默认值及适用人群。用户通过日程订阅采用它，各次工作按订阅独立展开。
>
> **EN**: A versioned definition of a recurring product feature, specifying its work template, timing, controllability, parameter defaults, and applicability. Schedule subscriptions adopt the definition and produce work independently.

- **形态**：对象
- **出处**：[日程与作业：系统功能订阅](../../product/schedules-and-jobs/design.md#subscriptions)（rev 10）
- **别混**：它不是平台机械维护的系统日程，也不是某份 Schedule 内无独立身份的 Routine 属性。

### UL-drb · DRB · DRB

> **中**：用户为一件事放在一起的几样资源，连同每样在这件事里的用途与范围，作为一个有自己身份的东西。全称 dynamic resource bundle。它属于一个租户；身份由系统分配，不复用，名字不是身份。会话可以选它作[所选资源](scope-and-resolution.md#ul-selected-resource--所选资源--selected-resource)，几个会话可以同时选同一份；没有会话选它时它照样在，只有系统替一个会话放在一起、还没有起名的那一份例外：没有谁再用时它睡下，不再列出。它只拥有自己的说明、[成员](#ul-drb-member--drb-成员--drb-member)、生命周期与[经手记录](record-and-context.md#ul-drb-record--drb-经手记录--drb-record)；成员的内容、能做什么、看得见什么，归那样资源的原拥有者。生命周期分在用、已释放、已删除三种，在用的又分醒着与睡着；已释放与已删除都不回到在用。
>
> **EN**: A set of resources that a user puts together for one piece of work, together with the purpose and scope of each, kept as one thing with its own identity. The full name is dynamic resource bundle. It belongs to one tenant. The system assigns its identity and never reuses it; its title is not its identity. A session can choose it as its selected resource, and several sessions can choose the same DRB at once. It exists when no session has chosen it, except for the one that the system put together for a single session and that has no title yet: the system releases it when nobody uses it any more. It owns only its description, its members, its life and its record. The content of a member, what can be done with it and what can be observed about it stay with the original owner of that resource. Its life is open, released or deleted; an open DRB is awake or asleep. A released or deleted DRB never becomes open again.

- **形态**：对象
- **出处**：[DRB：产品需求描述](../../product/drb/design.md#产品需求描述)（rev 5）
- **别混 ①**：不是[工作区](scope-and-resolution.md#ul-workspace--工作区--workspace)。工作区是一处登记了治理的物理资源；DRB 不保存内容，一个工作区可以是它的一样成员，两份 DRB 也可以都放同一个工作区。
- **别混 ②**：不是[资产组合](#ul-asset-composition--资产组合--asset-composition)。资产组合是资产之间、资产与 agent 之间的关系；DRB 是用户为一件事持有的东西，一份资产可以是它的一样成员。
- **注意**：一份 DRB 可以把别的 DRB 放进来当成员，成员关系不成环。释放、删除或让一份睡眠，不改变它的成员（包括里层的 DRB）的生命周期。


### UL-drb-member · DRB 成员 · DRB Member

> **中**：一份 [DRB](#ul-drb--drb--drb) 里的一样资源：指向哪一样（[资源种类](#ul-drb-resource-kind--drb-资源种类--drb-resource-kind)、那一种自己的标识、那一种自己读的范围），加上它在这件事里的角色（一个名字与一句用途）和是不是只读。身份是这份 DRB 加上成员标识；成员标识在这份 DRB 里稳定，移走之后再加进来的是新的一样。成员有次序。把一样东西放成成员不转移它的所有权，也不复制它。
>
> **EN**: One resource in a DRB: which resource it points to (its resource kind, the identity that kind gives it, and the scope that kind reads), together with its role in this piece of work (a name and a one-line purpose) and whether it is read-only. Its identity is the DRB plus a member id. The member id is stable within the DRB; a resource that is removed and then added again is a new member. Members are ordered. Making something a member neither transfers its ownership nor copies it.

- **形态**：对象
- **出处**：[DRB：DRB、成员与资源种类](../../product/drb/design.md#drb成员与资源种类)（rev 5）
- **别混**：不是那样资源本身。同一个目录可以是两份 DRB 的成员，用途与范围各不相同；从一份 DRB 里移走它，目录照旧在。


### UL-drb-resource-kind · DRB 资源种类 · DRB Resource Kind

> **中**：能放进 [DRB](#ul-drb--drb--drb) 当成员的一类资源。拥有这类资源的领域往 DRB 的拓展点 `drb.resources` 上放一项，就有了这一种；身份是它在这个拓展点上的键，随放它的那份贡献挂上与撤下。这一项回答：怎样认出这类里的一样，它此刻能不能用，在这件事里能做哪些操作，能不能订它的变化，给选了这份 DRB 的会话带来什么（工作目录的根、所选资源层的候选），睡、醒、释放、删除时要收什么尾。答不了的照实答不支持。DRB 不认识任何一种具体的资源种类。
>
> **EN**: A class of resources that can be a member of a DRB. A domain that owns such resources gets this kind by contributing one item to the DRB extension point `drb.resources`. Its identity is its key on that point, and it appears and disappears with the contribution that carries it. The item answers: how to recognise a resource of this class, whether it can be used now, which operations it offers in this piece of work, whether its changes can be subscribed to, what it brings to a session that chose the DRB (working-directory roots and candidates for the selected resource layer), and what to wind up when the DRB sleeps, wakes, is released or is deleted. What it cannot do, it says it does not support. The DRB domain knows no concrete resource kind.

- **形态**：对象
- **出处**：[DRB：DRB、成员与资源种类](../../product/drb/design.md#drb成员与资源种类)（rev 5）
- **别混**：不是[受管资源](grounding-and-isolation.md#ul-managed-resource--受管资源--managed-resource)。受管资源是可能跨进程存活、要进账本的进程、终端与文件批次。
- **注意**：工作区、资产、画布的一叠与 DRB 自己各是一种。一份 Plugin 也可以带来一种。


### UL-drb-derivation · DRB 的参考新建 · DRB Derivation

> **中**：参考一份已有的 [DRB](#ul-drb--drb--drb) 建一份新的：新的一份有新身份，记下参考的是哪一份的哪一个修订；每样成员由人或 agent 逐样选沿用、引用或新建。被参考的那一份可以在用，也可以已释放。新的一份不继承原来那一份在途的调用、订阅、确认与使用它的会话。
>
> **EN**: Creating a new DRB with an existing DRB as the reference. The new DRB has a new identity and records which DRB and which revision it was derived from. A person or an agent decides, member by member, whether to keep, refer to or newly create it. The reference DRB may be open or released. The new DRB does not inherit the in-flight calls, subscriptions, confirmations or using sessions of the reference DRB.

- **形态**：过程
- **出处**：[DRB：收场](../../product/drb/design.md#收场不用睡眠释放参考新建与删除)（rev 5）
- **别混**：不是选用。选用已有的一份保留原身份；参考新建得到另一份。


返回[统一语言入口](../README.md) · [全部词条索引](../index.md)
