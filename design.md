# 细化设计：官方 Plugin 与官方 agent

**负责人之后定了：旧库、旧会话、旧定义都可以作废，不写兼容、迁移与过渡。下文说到照顾已有会话的几句以此为准。**

按 `2f41343953` 盘出；规则以已合入的正式文档为准，本文留作开工参考。需求与不变式见 `requirements.md`，分级与总边界见 `impact.md`。

## 领域挑战

| 旅程与步骤 | 问 | 现有模型怎样答 | 差 | 处置 |
| --- | --- | --- | --- | --- |
| J1-2 | 谁在做 | 会话协议不分「人新建」与「脚本新建」 | 分不出，也不该分 | 经协议新建一律判 master；系统内部的入口不经协议 |
| J1-5 | 用户的词 | 作者说明写「type is non-master and can be left out」 | 作者不知道能写 master | 改作者说明与放上去之后的效果说明 |
| J2-5 | 出错与反悔 | 官方候选被过滤后不再上锁 | 官方那份关掉时，租户的同名顶上来 | 官方层的锁不看官方候选有没有被过滤 |
| J2-4 | 节奏 | 被挡的候选在求值里有记录，资产页只对禁用有说法 | 人不知道自己那份没生效 | 资产页与 `OmneExtensions show` 写明 |
| J3-4 | 碰到什么 | 选单换 agent 不带型号，服务端用映射里的型号 | 没有差：不点名型号时本来就用这份定义的缺省 | 只把来源从应用配置换成定义 |
| J3-5 | 并发与重复 | 常驻集合在每个采用点按定义重算，只增不减 | 没有差：官方多一个工具时，新会话有，老会话从下一轮起有 | 继承与引用同一时机展开 |
| J4-2 | 出错 | 引用的常驻工具缺一个，会话不开始 | 拿掉目标后 general-purpose 开不了会话 | `inherit` 按那一刻官方层里有的算，算不出就不会缺 |
| J4-4 | 出错 | 日程直接调目标 | 目标不在时没有答法 | 端口加一种答复 `absent`，安排记受阻并写原因 |
| 没被碰到的 | — | 会话执行类型的「必需身份集合」 | 全部发行配置都是空的，没有一条旅程用它 | 删 |

第二轮没有改概念或边界的发现，结束。

## 一、资产：官方层一律带锁

**规则。** 一个能力标识在官方层有候选时，更具体的层上同标识的另一份永远不胜出。官方候选此刻能用，它胜出；用不了，答没有，不让别人顶上。

求值（纯函数 `evaluate`）的全化表，按一个标识：

| 官方层 | 更具体的层有同标识的另一份 | 答 |
| --- | --- | --- |
| 读不出 | 任意 | `unavailable` |
| 没有 | 任意 | 现行规则不变（组织层的 `immutable` 与替换锁照旧） |
| 有，站得住 | 无 | 官方胜出 |
| 有，站得住 | 有 | 官方胜出；另一份 `blocked`，`by: 'official'` |
| 有，被过滤（禁用或没有资格） | 无 | `none` |
| 有，被过滤 | 有 | `none`；另一份 `blocked`，`by: 'official'` |

「同一份资产在下级继续持有」不算另一份，照旧放行（按 `asset` 比）。

**谁都填不了。** `BroughtDefinition` 的 `item` 从 `HeldItem` 收成 `{ asset, version }`，其余由 `bring` 填。删掉 `officialItem` 的第四个参数、`OfficialSkill.irreplaceable`、`ListedSkill.irreplaceable`。`immutable` 仍是组织与租户层资产自己的声明，不动。

**发布。** `publishStanding` 用的就是同一个 `evaluate`，规则一改就对全部类别生效：预演与发布都答 `irreplaceable-official`，写明类别、名字与哪一层，什么都不写。文案补一句「换一个名字」。

**早先就在持的。** 不迁移、不删。资产页那一行写「没有生效：官方也有一个叫这个名字的」，`OmneExtensions show` 同样写。工作区 `.omne/` 下没发布的同名走同一个求值，说法相同。

**环并进来。** 两个官方环由 Agent 的成员带来，放进环这一类的官方层，于是列得出、重名走同一条规则。删掉正文判定里的名字检查 `isOfficialLoopName`。`resolveLoop` 先答官方环这一段留着：它是 Agent 单独使用时的入口，与资产的规则答案相同。

**转换件不再靠同名来换。** 今天转换件的名字就是媒体种类，「一种媒体用哪一份」等于同名求值，锁上之后租户就换不掉官方的语音与 PDF 转换件，而「租户换掉语音的转换件」（J-ME07）是已接受的能力。改成由设置点名：名字自取，正文写明管哪种媒体；媒体自己的一项独立设置按媒体种类写转换件的名字，没点名用官方的。点名先看具体媒体类型，再看模态，与今天的先后相同。点名的一份不在、停用或读不出，答依据不可用，不悄悄换回官方的。

连带要改的说法：技能「可以替换时租户的胜出」、工具词条「各层彼此替代」。模型档案不是资产，它的同名求值归模型领域，不动。

## 二、Agent 定义

正文多两个可选字段，类型可以写 `master`：

```ts
type AgentDefinition = {
  name: string
  type?: 'master' | 'non-master'            // 不写：non-master
  summary: string
  references?: Reference[]
  inherit?: { from: 'official'; categories: ('tool' | 'skill')[]; resident?: boolean }
  defaultModel?: { name: string; reasoningEffort?: string }
  defaultLoop?: string; allowedLoops?: string[]
  instructions?: Section[]; attributes?: Attribute[]; permissionBounds?: Bound[]
}
```

- **类型。** `layout.ts` 的 `typeProblem` 收两种；写别的仍拒。`held-definitions.ts` 去掉「只有部署能带 master」。同一份 `AGENT.md` 走官方或租户的路，得到同一份定义（I-5）。
- **继承。** 是已有概念「能力自动继承」的第一次实现，补上产品正文没有的两样：来源层可以是官方；继承来的可以常驻。这次只收 `from: 'official'`，写别的层拒绝并说明还不支持；不做排除项，没有人要。
- **继承怎样算成名单。** 在每个采用点读官方层里这几类此刻的全部名字，按类别、再按名字排序，接在 `references` 里点名的后面，重复的去掉。算出的名单和点名的常驻走同一条路记进会话。同一份官方清单算出的次序恒定，前缀缓存不受影响。
- **环配不配得上**按算完的名单判。`Agents targets` 与资产页的全貌写「常驻全部官方工具与技能」，不逐个列。
- **缺省型号。** 起步型号依次取：建会话时点名的；定义的 `defaultModel`；部署的缺省（现在 `custom.initialModelSelection`，改名 `initialModelSelection` 放在 `agent-adoptions` 顶上，官方与租户共用）。依据（`basis`）由定义的采用推出，不再手写。型号此刻用不了时不悄悄换，与今天相同：第一条消息时说明并让人选。派发时没点名型号，同样取目标定义的缺省，今天就是这样。
- **必需身份集合删掉。** `requiredIdentities` 从会话的创建、采用与配置里去掉。产品正文「能力进会话靠两处叠加」改成一处：Agent 定义。
- **运行方式。** 三份官方定义与租户那份的 `execution`、`entryContract`、`modes` 今天逐字相同，收成 `agent-adoptions` 的一份缺省，官方与租户共用。

官方定义不再写在 `serve.distribution.json` 里，`examiner` 由目标自己的行带到官方层：映射表从官方层的条目与上面那份缺省算出，`served-definitions`（发过的定义按版本留着）照旧由它喂。

## 三、会话：新建只收 master

- 会话的定义端口多答一项 `type`。`createSession` 在选型号之前判：不是 master 就答 `invalid`，正文 `{ definition: { reason: 'not-master' } }`；取不到答依据不可用。
- `tenant-session-defaults` 答的缺省定义，与日程那一行，读同一处：`agent-adoptions` 的 `defaultDefinition: 'general-purpose'`。两行各自的配置删掉。
- 派发、日程到点、目标的查验、接续交接都直接用会话的管理面，不经这道判断。
- 客户端：选单只列 master，用不了的 master 标灰写原因；「agent 正文」预览不变。命令行把 `not-master` 说成「<名字> 只能被派发，不能直接开会话」。

## 四、官方工具：叫法与互相提起

- 「meta tool／元工具」改成「官方工具」：官方承诺提供、持续优化维护的工具。它是归属，不是形状：不意味着多命令，不意味着常驻。`meta-capabilities` 这个产品 topic 改名「官方工具」，删「必需入口、常驻与命令可用性」里必需与必定常驻的两句，权限、命令条件、替换件的规则不动。词条 `UL-meta-capability` 改成 `UL-official-tool`，旧名进弃用。根 `AGENTS.md` 心智模型要点里「元工具能发现的」改成「`Tools` 与 `Skills` 能发现的」。代码里 `entry/meta-capabilities.ts` 改名 `command-conditions.ts`。
- **不假定别的工具在场。** Browser、Computer 与 Screen 已经守着这条，推广到全部官方工具：
  - 每次请求都带的说明（L0）不提别的官方工具。
  - 用法、出错与回执里要提时，写成有条件的话。截短的正文写「没给出的部分以引用 <ref> 保留；有 `Tools` 时用它的 read_result 读，没有就换更窄的范围再取一次」。
  - 静态检查：官方工具的 L0 文本里出现另一个官方工具的名字就红。

## 五、Plugin：官方这一面

一个概念，两面：

| | 官方 | 租户 |
| --- | --- | --- |
| 共用 | 名字、简介、成员清单；整份出现、整份退场；清单是数据，不运行就算得出它带来什么 | 同 |
| 来源 | 主仓的包 | 租户持有的资产包 |
| 谁装 | 装配：一份是发行清单里的一行 | Plugin 的装载回路，按租户 |
| 担保 | 发行方 | 无，代码在受限执行域 |
| 拿到什么 | Cordis 的 `ctx` | 只有口 |
| 作用域 | 整个部署 | 这个租户 |

运维者另装的外部行与「部署层的 plugin」不动：前者归装配，后者是租户这一面的包形状加运维者担保。

纯的部分在 `plugin-protocol`，Cordis 的部分在新成员 `packages/plugin/plugin-official`（只有 `./cordis` 入口）：

```ts
/** 一份官方 Plugin。members 就是它的清单；inside 是它自己的服务，对外的东西不许从里面放。 */
export function officialPlugin(def: {
  name: string                               // 与租户 Plugin 同一个名字空间
  summary: string
  members: readonly OfficialMember[]
  inside?: readonly Plugin.Object[]
}): OfficialPlugin                            // { manifest, plugin }

type OfficialMember =
  | { point: string; key: string; directory: URL }              // 目录型资产：AGENT.md、SKILL.md
  | { point: string; key: string; item(ctx: Context): unknown }  // 点上的一项，由里面的服务造
```

- **装。** 先装 `inside`；`inside` 与成员要的服务都在了，一次把全部成员放上（`tree.put` 一次收一批；落在资产类别点上的经 `bring`）。有一个放不上，整份不放，行起不来，带原因。
- **撤。** 成员先一起取走，再撤 `inside`。带副作用的条目照现有的排空规矩。
- **清单说的就是全部（I-6）。** 发行树用例：装上之后，登记表里由这份 Plugin 的 fiber 及其子孙放的条目，与清单逐项相等。
- **列得出。** 清单放进 `plugin` 这一类的官方层，插件页与 `OmneExtensions` 列得出，标「官方」，没有停用与移除；名字因此保留，租户发布同名的 Plugin 被拒。租户的装载回路跳过官方层的条目：它们由装配装过了。
- **清单在哪。** 应用只有一处：`apps/harness-server/src/official-plugins.ts` 列出这份发行带哪几份。每份变成一行，`swap: 'rerun'`。
- 依赖规则：主仓里除了这一处，谁都不许导入官方 Plugin 的包。

装载的全化表：

| 状态 \ 事件 | 依赖齐了 | 依赖没了 | 成员放不上 | 撤 |
| --- | --- | --- | --- | --- |
| 等依赖 | 放全部成员 → 在 | 幂等 | 整份不留 → 起不来 | → 撤完 |
| 在 | 幂等 | 取走全部成员 → 等依赖 | 不可达：放是一次一批 | 取走全部成员 → 撤完 |
| 起不来 | 不变 | 不变 | 不变 | → 撤完 |

## 六、第一程：官方 agent

包组 `packages/official-agents`，一个成员 `official-agents`：

```text
packages/official-agents/
├── SPEC.md
└── official-agents/
    ├── agents/general-purpose/AGENT.md
    ├── agents/coding/AGENT.md
    └── src/cordis.ts        # officialPlugin({ name: 'official-agents', members: 两份目录 })
```

| | general-purpose | coding |
| --- | --- | --- |
| 类型 | master，新会话的缺省 | master |
| 常驻 | 继承官方层全部工具与技能 | Files、Shell、Code、BkgToolCalls、Tools |
| 缺省型号 | `openai/gpt-6-luna` | `anthropic/claude-sonnet-5.6` |
| 提示词 | 5,858 字节，初稿见 `agents/general-purpose/AGENT.md` | 5,531 字节：跑出 62.1% 的那版，改了四处让用户的偏好优先，重写了「工具与技能」一节 |
| 禁用 | 无 | 无（评测的 11 个工具禁用项拿掉） |

general-purpose 的提示词从课题的 `general` 出发，骨架与 coding 同一套，八节里只有「理解任务」「做事」「核对」换成通用工作的说法。去掉的几样与理由：

- 环境一节（提醒的键、目录可达范围）：harness 自己会告诉它，工具拒绝时也会说。
- 「不同型号都能跑这份提示词」、四个固定的状态词、报告里要列哪几项：对强模型是多余的规定，改成说清要什么。
- 逐个工具怎样用：课题的结论就是工具自己讲清楚。

加上的三样：会变的事实当场查来源；要将来做、反复做、改应用自己的事，用应用给的能力去做；付钱、预订、代人同意条款要人点头。

**工具与技能。** 这一节两份提示词逐字相同，只讲怎样配合，各自的用法归工具与技能自己的说明。三条是新的：工具做一步，技能是一类活的方法；做有自己方法的活之前先找技能，读了再动手；用户或项目带来的技能就是他们想要的做法，排在 agent 自己的习惯前面（与「偏好让给用户」同一条）。coding 不常驻 `Skills`，经 `Tools` 搜得到，所以提示词要让它知道有技能；举的例子都是有现成方法的活，普通改代码不会引它去白搜一次。

**偏好让给用户。** master 直接和用户打交道，用户会用自己的提示词、斜杠命令、长期指令与记忆带来偏好。所以这两份提示词里每一句只属于两类之一：

| 类 | 有哪些 | 能不能被用户的偏好换掉 |
| --- | --- | --- |
| 护栏 | 只报看到的；不可逆与对外的动作要用户点头；不外泄秘密 | 不能。用户的长期授权算点头，范围是它写明的那件事 |
| 默认做法 | 其余全部：语言、篇幅、汇报的样子与频率、主动到什么程度、先问还是先做、核对到多深、改动的风格、临时文件怎么处理 | 能，不需要理由，也不当成冲突来问 |

落在四处：开头写明这两类；冲突时的次序里加上用户的长期偏好，管「怎样和我合作」，项目的指令文件管「写进项目的东西」；「沟通」一节写成「在知道用户喜欢怎样之前」；同意可以来自长期指令。这是写官方 master 提示词的规则，落进 `packages/official-agents/SPEC.md`。它不替偏好从哪来做设计：命令已经作为用户的消息进来；长期指令与记忆以后由各自的领域供给，到时提示词不用再改。

62.1% 是改之前那版的成绩。之后改了偏好的四处与「工具与技能」一节，没有重测，引用时照实写。

**删掉 `assistant`。** 它没有工具，能做的 general-purpose 都能做。拿它当轻便定义用的测试改用测试自己带的一份。已有的 `assistant` 会话历史照样看得到，但开不了新一轮：定义的名字不在了（`adoption-sources/sources.ts` 的 `notAdopted`），会话写明原因。0.1.0 之前不为旧会话写兼容。已有的 `coding` 会话下一轮起用新的提示词，常驻工具不减。

**两处跟着走的仓库。** omne-gym：评测用的定义从官方 `coding` 的正文生成，只加禁用项，不再另存一份提示词。`omne-av-creation-plugin`：分支 `panqiwei/av-editor-master` 在宿主放开后重出、跑检查、合入。

## 七、第二程：goal 官方 Plugin

**下文有三处以 `spec-2.md` 与 `architecture-check.md` 为准：** 目标的事实做成租户级的块，由会话与请求来源来读；新点只有 `harness.command-conditions` 与 `schedule.aims`；用途由 Plugin 申请、由部署授予；不为已有数据照顾。

起点按 #2644 与第一程都合入之后的轨道头重取；对应表以 `spec-2.md`「实施决定」为准，下表是初稿，按 `2f41343953` 盘出，开工时先重盘一遍。

官方 Plugin 的定义多一段**静态声明**：启动之前就要读到、不能等代码跑起来的东西。应用把 `official-plugins.ts` 里各份的声明并起来，算出自己的几张表，不再点名任何一份。

```ts
declares?: {
  storage?: SqlMaterials                      // 表、迁移、读处理件
  actors?: { component: string; purposes: SystemPurpose[] }[]
  tools?: ToolReleaseItem[]                   // 发行清单里的一条，连同它的绑定
  contextBlocks?: ContextBlockDefinition[]
  usageConsumers?: string[]
}
```

| 今天点名 goal 的地方 | 以后 |
| --- | --- |
| `rows/goal`、`goal-session`、`goal-check`、`goal-decisions`、`goal-command`、`goal-access`、`goal-notification` 七行与 `goalHolder` | 一行 `goal`；七份各成 `inside` 的一个子插件，`goalHolder` 这个全局手柄换成它们之间的服务 |
| `storage/production-catalog.ts` | `declares.storage` |
| `authorization/grants.ts`、`row-grants.ts`、`entry/principals.ts`、`entry/goal-principal.ts` | `declares.actors`；授权随这一行在不在而生效，规则已有 |
| `tool-release-manifest.ts`、`tool-bindings/goal.ts`、`tool-bindings/index.ts`、`operator-defaults.ts` | `declares.tools` |
| `agent-adoptions` 配置里的 `examiner` | 成员：`agent.definitions` / `examiner` |
| `slash-command` 配置的 `declaredSources` | 成员：入口来源的点；「声明过的来源」由各份清单算出 |
| `system-extensions` 配置的 `declared` | 成员：`harness.system-extensions` / `goal-check`；同上 |
| 通知来源、设置、协议 `goal/v1` | 成员：各自已有的点 |
| `context-definitions.ts`、`session-context-initialization.ts`、`session-modes-authority.ts` | `declares.contextBlocks` |
| `rows/usage/index.ts` | `declares.usageConsumers` |
| `entry/command-conditions.ts` 里的 `goal-settable`、`examining`、`working`、`goalActive` | 新点 `tool.command-conditions`：一项是一个条件名、怎样判、缺了怎样说。会话自己的条件由会话那一侧放 |
| `session-ad14`、`agent-access`、`session-interaction.ts` 里「目标进行中就照无人值守推导」 | 新点 `session.drivers`：此刻有没有谁在替人推动这个会话。会话只问「有没有」，不认识目标。任一项答不出，整个答依据不可用 |
| `schedule-session` 直接用 `goal-contract` 与 `goal` | 日程声明端口 `JobAim`（设、读、停、取结局），用自己的词；目标那一侧加适配成员 `goal-schedule`，经点 `schedule.aims` 交来。没有人交时答 `absent`，安排记受阻 |
| `eval/goal.ts`、`lab/examiner.ts` | 官方 Plugin 的一个配置项 `agentSets`；评测装配照旧传它 |
| 桌面 `assembly.tsx`、`shared/protocols.ts` | `goal-ui` 给一个客户端入口；应用的界面清单与 `official-plugins.ts` 对应 |

**换代的粒度。** 七行合成一行，声明 `swap: 'rerun'`，与今天的 `goal` 行相同；其余六行今天能单独换实现，合并后不能。理由：六行都经同一个 `goalHolder` 连着，本来就是一件东西；代价是换其中一处要重跑整份目标。

**拿掉之后。** 目标的表与数据留在库里，不删；装回来接着用。老会话里常驻过的 `Goal` 给同形替换件，规则已有。

## 关系模型与依赖方向

```mermaid
flowchart BT
  oa["official-agents"] --> po["plugin-official"]
  gp["goal/goal-plugin"] --> po
  gp --> gd["goal 的各成员"]
  gs["goal/goal-schedule"] --> sc["schedule 的契约"]
  po --> pp["plugin-protocol"]
  po --> ac["assets-cordis-contract"]
  app["harness-server：official-plugins.ts"] --> oa
  app --> gp
```

没有一条从核心领域指向官方 Plugin 的箭头。

## 仓储

第一程不加存储。第二程不改表，只改材料从哪里登记。

## 不变式落点

| 不变式 | 落点 |
| --- | --- |
| I-1、I-2 | `packages/assets/assets/src/evaluate.ts`、`publishing.ts` |
| I-3 | `BroughtDefinition` 的类型 |
| I-4 | `create-session.ts` |
| I-5 | `agent-contract` 的 `layout.ts` 与 `body-contract.ts` |
| I-6、I-7 | `plugin-official`、依赖规则、发行树用例 |
| I-8 | 采用点把 `inherit` 展开成名单的那一个纯函数 |
| I-9 | 不改常驻规则 |
| I-10 | 静态检查 |

## 形式化

命中一类：官方 Plugin 的装与撤是生命周期。**建议不做模型检查**：状态三个、事件四个，上面的全化表已经穷尽，放成员是登记表的一次原子批，没有交错可查。做成便宜的检查：

| 性质 | 检查 | 负对照 |
| --- | --- | --- |
| 官方层的锁 | `evaluate` 的性质测试，随机各层候选、禁用、资格、锁，对照上面的全化表 | 去掉「被过滤也上锁」 |
| 继承的名单 | 随机官方条目与点名引用，断言恰好等于并集且次序恒定 | 换成写死名单 |
| 装与撤 | 随机依赖来去，断言登记表里要么是整份清单、要么一项没有 | 成员逐个放 |

## 复用论证

全部直接复用本仓已有的机制：资产的求值与层、`bring`、Dynamis 的一次一批与锁、装配的行、Plugin 的清单与点的判法。不引入依赖。新写的只有 `plugin-official` 一个成员。

考虑过、没用的：

| 做法 | 为什么不用 |
| --- | --- |
| 官方 Plugin 也打成 `plugin.json` 包，走租户的装载回路 | 那条路按租户各装一份、代码只拿到口；目标要系统主体、自己的表与终态前的检查 |
| 用 Plugin 清单已有的受信部分（`operator.rows`） | 至多 4 项、只拿到对外部行公开的服务、要人在界面上同意；它是给第三方的 |
| 官方 agent 仍留在发行配置里 | 提示词成了 JSON 里的转义字符串，改与评审都难；官方与租户两套格式 |

## 方案论证

- 应然：「谁提供的」只决定能不能被换掉、代码以谁的担保跑；别的规则对两边相同。一份官方能力在一处列出，它对外的东西都在自己的清单里。
- 实然：「谁提供的」还决定了能不能是 master；锁由六处各填；目标散在应用的二十来个文件里。
- 差异：上面七节。现状里要删的：`requiredIdentities`、`irreplaceable`、两处 `defaultDefinition`、环的名字检查、`assistant`、三份重复的运行方式、`goalHolder`。
- 走一遍：J1 走 `layout` → `evaluate` → 目录 → `createSession`；J2 走 `check` → `publishRefusal`；J3 走缺省定义 → `defaultModel` → `inherit` 展开；J4 走 `official-plugins.ts` 去掉一项 → 各表重算 → `inherit` 展开时没有 `Goal`。每一步都有落点。
- 比一次：继承用声明还是把名单写死。写死更简单，但官方清单一变要改定义，目标一拿掉会话开不起来（J4-2），违反 I-7，所以用声明。
- 没验证的：
  - 去掉一个存储参加者之后，旧库能不能照常打开。读源码的结论是不能：存储会因为迁移标记不在目录里把库隔离。改法见 `spec-2.md`「已定事项」，第二程头两片做。
  - general-purpose 带着全部工具的声明（课题在 26 个工具时量得约 65 KB，现在 29 个），在 GPT Luna 上第一轮多慢、多少钱。第一程真实旅程里量，照实报。

## 代价

每次求值多一次比较，常数。`inherit` 展开在会话初始化时读一遍内存里的登记表，与官方条目数成正比（工具 29 个、技能 9 份），不进热路径。general-purpose 每次请求的固定前缀是全部工具的声明（约 65 KB 起）加技能简介，靠前缀缓存摊。
