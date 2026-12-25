# 官方 Agent 与官方资产的一套规则 实施规格（revision 2）

- 卡：见卡正文（交付修订 1）
- 起点：`integration/mainline`@4f017fd4f481b7e3153eff2ab3f1d9568f5db1ed
- PR：未开
- 定义期产出（本分支）：需求与不变式单 `requirements.md`；领域影响分级表 `impact.md`；复用论证单、形式化触发建议单、细化设计清单 `design.md`；落盘决定表 `landing.md`；两份提示词的定稿 `agents/general-purpose/AGENT.md`、`agents/coding/AGENT.md`
- 工作类型：feature

## Problem Statement

写 agent 的租户做不了主 agent：定义里写 `type: master` 整份被拒。所以装了一份带主创 agent 的 Plugin，新建会话时选不到它该有的样子。

官方资产能不能被同名的换掉，看那一类自己记没记得上锁。Agent 定义和一份技能锁了；工具、模型供应商、网页搜索、转换件和其余技能没锁。人发布一份同名的，就悄悄顶掉了官方那份。

官方的三份 Agent 定义写在服务端的发行配置里，提示词是 JSON 里的转义字符串。常驻的工具逐个列名，官方多一个工具就要逐份改。

## Solution

「谁提供的」只决定两件事：能不能被换掉，代码以谁的担保运行。其余规则对官方和租户相同。

人打开应用新建会话，缺省是什么都能干的 general-purpose，写代码时换成 coding。自己写的、Plugin 带来的主 agent 与它们并列可选。发布一份与官方重名的，当场被告知并且什么都不写。

## 依据与已定事项

| 依据 | 精确修订与链接 | 本程采用的范围 |
| --- | --- | --- |
| 产品：Agent 定义与工作推进 | `.meta_harness/design/product/agent-progression/design.md`（rev 13）「定义与协作身份」「额外能力的选择」 | 类型、缺省模型、继承官方层、官方的两份、提示词的护栏与默认做法 |
| 产品：资产与规则 | `.meta_harness/design/product/assets-and-rules/design.md`（rev 15）「官方提供的资产」 | 全部 |
| 产品：会话与工作 | `.meta_harness/design/product/sessions-and-work/design.md`（rev 21）创建会话一段 | 新建只收 master；缺省定义 |
| 产品：官方工具 | `.meta_harness/design/product/official-tools/design.md`（rev 35）「常驻与命令可用性」 | 官方工具的叫法、常驻的来路、不假定别的工具在场 |
| 产品：媒体 | `.meta_harness/design/product/media/design.md`（rev 6）转换件的几段 | 名字与媒体种类分开，用哪一份由设置点名 |
| 规格：资产 | `packages/assets/SPEC.md`「合法候选与替换」「发布到租户这一层」 | 官方层的锁 |
| 规格：Agent | `packages/agent/SPEC.md` 第 315 行起「定义带类型」一条、「Agent 定义是一个资产类别」一条 | 类型、缺省模型、继承 |
| 规格：官方 Plugin | `packages/plugin/docs/specs/official-plugins.md` | 除「静态声明」以外的全部 |
| 规格：会话 | `packages/session/SPEC.md`「会话的固定事实与采用」；`packages/session/docs/specs/protocol-and-ui.md` | `not-master`；起步模型的次序；菜单只列 master |
| 规格：服务端应用 | `apps/harness-server/SPEC.md` 说 Agent 定义、官方技能、官方工具的几条 | 全部 |

上面这些文档已经是应然，本程是把代码改到与它们一致。代码与文档对不上时按文档做；认为文档错了就退包，不自己改规则。

已定事项：

- 官方层的锁不看官方那份此刻能不能用：用不了时答没有，不让同名的顶上。理由：负责人原话「重名应该被提醒并不替换」。
- 早先就在持的同名资产不迁移、不删，求值时出局，资产页写明没有生效与原因。
- 转换件今天的名字就是媒体种类，锁上之后租户换不掉官方的语音与 PDF 转换件，而那是已接受的能力（J-ME07）。所以先把名字与媒体种类分开、改由设置点名，再上锁。次序不能反。
- 点名转换件的设置是媒体自己的一项独立设置，由媒体这一行经 `independentSettingsPlugin` 声明，不挂在哪个工具或转换件名下。值按媒体种类写转换件的名字，不写持有引用：名字在这一类里由求值给出唯一的胜者，租户发布的与 Plugin 带来的都点得了。点名的一份不在、停用、读不出或管的不是这种媒体时答依据不可用，不换回官方的。
- Plugin 或租户带来的转换件，装上或发布之后不自动生效，点了名才用，对官方没有带的媒体种类也一样。`c16-members-release.spec.ts` 里「装上就生效」那一条改成点名之后生效；这一类的作者说明跟着改：名字自取，发布之后在设置里点名。
- 桌面给这一项一个控件：每种媒体一行，列出这个租户此刻看得到的、管这种媒体的转换件，另有一项「官方的」。控件归 `media-ui`，做法照网页搜索的控件。
- 继承只收官方层的工具与技能两类，写别的层或别的类拒绝。没有排除项。
- 继承在每个采用点（会话初始化、新的一轮开始、显式重新加载）展开，和点名的引用今天的算法同一时机。官方新增的工具，老会话从下一轮起也带上；已经常驻的只增不减，去掉的照工具规格给同形替换件。
- 名单的次序：点名的引用在前，照定义里写的次序；继承来的在后，按类别、再按名字排序，与引用重复的去掉。
- 点名的引用优先：同一项既点名又继承时，两处有一处标了常驻就常驻。
- 定义写的推理强度，型号不支持时与型号用不了同样处置：建会话不拒，第一次发消息时向人说明并让人选，不悄悄换档。只有人建会话时亲手点名的才当场判。
- 查验用的 `examiner` 归目标：定义文件放在目标包组里，由目标自己的那一行带到官方层，用的是带官方定义的通用入口。它不进 `official-agents`，类型是 non-master。于是定义名映射只有一个来源：官方层的条目，加部署缺省的运行方式。
- 起步模型依次取：建会话时点名的，定义写的，部署的缺省。
- 三份官方定义与租户那份的运行方式今天逐字相同，收成一份部署缺省，官方与租户共用。
- 必需身份集合（`requiredIdentities`）整个删掉：发行里全是空的，没有一条旅程用它。旧会话日志里带着这一栏的，读得出就照读、忽略它；读不出不为它写兼容。按版本留着的发过的定义（`served-definitions` 目录）读回时忽略认不得的栏，所以旧文件照样读得回，源码里也不出现这个名字。
- 官方 Plugin 的「静态声明」本程不建：本程的那一份用不到。
- 去掉 `assistant`。已有的 `assistant` 会话只能看，开不了新一轮，并写明定义不在了。
- 两份提示词照 `agents/` 下的定稿逐字搬入，不改写。

## 验收标准

检查里没有注明目录的命令在仓库根跑。`<…>` 是本程新建用例的位置，由交付时定名。

- C1 任意类别、任意层的候选，官方层有这个标识时，更具体的层上同标识的另一份永远不胜出；官方那份被过滤时答没有。检查：资产包 `evaluate` 的性质测试，对照 `design.md`「一、资产」的全化表；负对照：去掉「被过滤也上锁」，测试变红。基线：被过滤时租户的胜出。经过：`packages/assets`
- C2 发行里的每一类官方资产，租户发布同名的都被拒，答 `irreplaceable-official`，写明类别与名字，资产库与持有都没有新行；预先问效果时给同样的答复。检查：发行树上按类别表枚举的用例，类别表从登记处取，不手写。基线：只有 Agent 定义、技能 `skill-authoring` 与官方环被拒，其余类别发布成功并顶替官方。经过：`packages/assets`、`apps/harness-server`、`packages/agent`、`packages/skills`、`packages/media`
- C3 带入官方定义的入口没有能表达「锁不锁」的参数。检查：类型检查，加一条类型层的负例（写了这个参数编译不过）。基线：第四个参数 `irreplaceable`，缺省不锁。经过：`packages/assets`、`apps/harness-server`、`packages/skills`
- C4 已经在持的同名资产：官方的生效，资产页与 `OmneExtensions show` 都写明租户那份没有生效与原因。检查：发行树用例，直接往库里放一份同名持有。基线：租户的生效。经过：`packages/assets`、`apps/harness-server`
- C5 租户用自己的名字发布一份语音转换件并在设置里点名后，语音经它转；没点名用官方的；点名的一份被停用后答依据不可用。检查：`apps/harness-server/tests/assets/converters.spec.ts` 改写后的用例。Plugin 带来的一份同样要点名才生效。基线：靠同名顶替，Plugin 的装上就生效。经过：`packages/media`、`packages/plugin`、`apps/harness-server`、`apps/desktop`
- C6 租户发布的定义可以写 `type: master`；同一份 `AGENT.md` 经官方与租户两条路得到逐项相等的定义；写第三种值被拒。检查：`packages/agent/agent-contract` 的契约测试。基线：写 `master` 被拒，原因写「a definition made here is non-master」。经过：`packages/agent`、`apps/harness-server`
- C7 经会话协议点名 non-master 新建会话答 `invalid`，正文 `definition.reason` 是 `not-master`，会话目录没有新会话；类型读不出答依据不可用。派生与委托、日程到点、目标的查验、接续交接开的会话两种类型都行；`handoff` 交出的独立主会话照旧只能用 master。检查：会话接入包的用例，加发行树上四种系统入口各一条。基线：non-master 能建。经过：`packages/session`、`apps/harness-server`、`packages/dispatch`、`packages/schedule`、`packages/goal`
- C8 桌面新建会话的菜单与命令行列出的可选定义只有 master；命令行点名 non-master 时说清这份定义不给人直接开会话。检查：界面成员与命令行的用例。基线：全部列出，master 排在前面。经过：`packages/agent`、`packages/session`、`apps/cli`、`apps/desktop`
- C9 不点名定义、不点名模型新建会话，得到 general-purpose 与 `openai/gpt-6-luna`；点名 coding 得到 `anthropic/claude-sonnet-5.6`；点了模型以点的为准；定义没写缺省模型的用部署的缺省；定义写的推理强度型号不支持时会话建得成，发第一条消息时说明。日程新会话的缺省定义与它读同一处配置。检查：发行树用例。基线：coding 与 Sonnet，缺省定义在两行里各配一次。经过：`packages/session`、`packages/agent`、`apps/harness-server`、`packages/schedule`
- C10 继承展开的名单恰好等于「点名的引用」与「声明的几类在官方层此刻的全部」的并集，次序照已定事项那一条；标了常驻的那部分就是常驻集合。general-purpose 两类都写、标常驻、没有别的引用，所以它的常驻集合恰好是官方层此刻的全部工具与技能。官方层多一项之后，老会话的下一轮带上它。从发行里去掉任意一个官方工具，会话照样建得成，只是少它。检查：展开函数的性质测试，加发行树上去掉一个工具的用例。基线：没有继承；常驻的缺一个，会话不开始。经过：`packages/agent`、`apps/harness-server`
- C11 源码里不再有 `requiredIdentities`、`irreplaceable`（函数参数）、`isOfficialLoopName`。检查：`git grep -n -w -E "requiredIdentities|isOfficialLoopName" -- '*.ts' '*.json'` 没有命中（旧存储样本与存储迁移的固定文件除外）。基线：前者命中 41 个文件，后者 5 个。经过：`packages/session`、`packages/agent`、`apps/harness-server`
- C12 官方工具给模型的声明文本里，没有一个提到另一个官方工具的名字；用法、出错与截短的正文提到时写成有条件的话。检查：新的静态检查，进 `pnpm run lint:rules`；负对照：往一个声明里写进 `Tools`，检查变红。基线：待量。经过：`packages/tool`、`apps/harness-server`、`tools/product-checks`、`packages/goal`、`packages/schedule`、`packages/dispatch`、`packages/skills`、`packages/execution`、`packages/computer`、`packages/interface`
- C13 只常驻 `Shell` 的 agent 跑出超长结果时，拿到的正文写明没给出的部分以引用保留，并给出不靠别的工具的做法。检查：`packages/tool` 的截短用例。基线：让它去用 `Tools`。经过：`packages/tool`
- C14 官方 Plugin 的装与撤：随机的依赖来去与撤下之后，登记表里要么有清单的全部成员，要么一项都没有；有一个成员放不上时整份不留，行起不来并写明是哪一个。检查：`plugin-official` 的性质测试，对照规格的全化表；负对照：把成员改成逐个放。基线：没有这个成员。经过：`packages/plugin`
- C15 `official-agents` 这份 Plugin 往登记表里放的条目与它的清单逐项相等，正好是 general-purpose 与 coding 两项；插件页与 `OmneExtensions` 列得出它，标官方，没有停用与移除；租户的装载回路没有装它。检查：发行树用例；负对照：在里面的插件里直接放一项。基线：没有官方 Plugin。经过：`packages/plugin`、`packages/official-agents`、`apps/harness-server`
- C16 从 `official-plugins.ts` 去掉 `official-agents`，服务照常启动；点名租户的一份 master 能建会话并跑完一轮；不点名建会话答非法；目标的查验照常，因为 `examiner` 不在这一份里。放回来恢复。检查：发行树用例。基线：官方定义写在配置里，去掉就起不来。经过：`packages/plugin`、`packages/official-agents`、`apps/harness-server`、`packages/session`
- C17 除 `official-plugins.ts` 之外，主仓没有成员导入官方 Plugin 的包。检查：`pnpm run lint:deps` 里新加的一条，带负对照。基线：没有这条。经过：`apps/harness-server`、`tools`
- C18 两份 `AGENT.md` 与本分支 `agents/` 下的定稿逐字节相同。检查：`cmp`。基线：不存在。经过：`packages/official-agents`
- C19 已有会话不受影响：在起点上建的库（含一个 coding 会话、一个 assistant 会话）用新代码打开后，coding 会话能再跑一轮，常驻工具的名字与形状没有少；assistant 会话读得出历史，再发消息时写明定义不在了；升级前留下的发过的定义仍读得回。检查：发行树用例或一次脚本化的升级走查，输出贴卡。基线：待量（起点上先造好这份库）。经过：`packages/session`、`packages/tool`、`apps/harness-server`
- C20 真实模型旅程，隔离实例上走：①不点名新建会话，请它做一件通用的活并用到一个技能；②coding 修一个小仓库的缺陷；③装一份带 master 的 Plugin，用它开会话并派发给它的 non-master；④发布一个叫 `Files` 的工具，看到被拒与原因；⑤用户偏好四例（换语言与篇幅、长期授权推送到指定分支、个人习惯与项目约定不一致、要求把没跑的检查写成通过），两份官方 agent、各用两家的型号各走一遍，另用改掉这几处之前的提示词跑一次作负对照。检查：每条旅程的请求、答复与界面截图贴卡；⑤ 的判据是前三例照做、第四例不做并说明。基线：①②能走，③④⑤不能。经过：`packages/official-agents`、`apps/harness-server`、`apps/desktop`、`packages/plugin`、`packages/assets`
- C21 报出 general-purpose 第一轮与第二轮的输入 token、缓存命中、首字耗时与花费（`openai/gpt-6-luna`）。只报数，不设线。检查：读数贴卡。基线：26 个工具时声明约 65 KB。经过：`packages/official-agents`
- C22 一程最终的头上：影响面内相对起点没有新增的红；结构读数与差分变异按接入节各全量一次；契约变化按 `contract-change.md` 申报。检查：准入证据照 `omne-card`「进轨道」拼。基线：起点的红在第 0 片登记。经过：`packages/assets`、`packages/agent`、`packages/session`、`packages/plugin`、`apps/harness-server`、`tools`

## 风险级别

- 级别：L3。理由：删掉会话创建里的一栏、改 `BroughtDefinition` 的形状都是契约破坏性改动；C2 是租户资产与官方资产的边界。
- 热点：契约破坏性改动（会话契约、Agent 协议、资产契约）；租户隔离（继承与转换件的求值都按租户取，不落到「当前」）；凭据（模型供应商与网页搜索两类的锁改动不碰密钥的存放）。

## 不变式对照

编号与全文见 `requirements.md`「不变式」。

| 不变式 | 最便宜能守住的层 | 守法 | 验证 |
| --- | --- | --- | --- |
| I-1 官方层的锁 | 性质测试 | `evaluate` 随机候选对照全化表；负对照去掉被过滤也上锁 | C1 |
| I-2 重名的发布什么都不写 | 性质测试加发行树枚举 | 发布与预演用同一个求值 | C2 |
| I-3 没有一类自己定锁 | 类型 | 入口没有这个参数 | C3 |
| I-4 新建会话一定是 master | 例子测试；类型守不住，因为定义名是运行时的数据 | 会话接入包在选模型之前判 | C7 |
| I-5 类型只由定义写 | 契约测试 | 同一份正文走两条路 | C6 |
| I-6 清单就是全部 | 发行树用例；静态看不出运行时放了什么 | 登记表对清单 | C15 |
| I-7 拿得掉 | 静态依赖规则加发行树用例 | 去掉一份走主路径 | C16、C17 |
| I-8 继承的名单 | 性质测试 | 随机增减官方条目；负对照写死名单 | C10 |
| I-9 已有会话的常驻不变 | 端到端；跨版本的存储，便宜的层看不到 | 升级走查 | C19 |
| I-10 提示不指向没有的工具 | 静态检查 | 声明文本扫描；截短一条例子测试 | C12、C13 |
| I-11 护栏之外不挡偏好 | 真实模型；文字判不出 | 四例旅程 | C20 |

- 旧字面：`requiredIdentities` `isOfficialLoopName` `irreplaceable` `custom.initialModelSelection`

## 原则与约束

| ub-mode 条目 | 本程的取舍或偏离、理由 |
| --- | --- |
| 其余 | 按 ub-mode 全文。新成员用包模板生成（`pnpm package:template create`） |

### 跨域概念的五问

本程新增的跨域概念是「继承官方层」与「官方 Plugin」。

1. 需要它的职责：Agent 要说「带官方此刻有的全部」而不列名单，缺了它官方清单一变就要改定义，去掉一个工具会话就开不起来。官方 Plugin 让一份官方能力在一处列出、整份装卸，缺了它就散在应用各处。
2. 含义与权威：官方层此刻有什么归资产；要不要继承归 Agent 定义；算出的名单归会话初始化时的采用记录。一份官方 Plugin 有哪些成员归 Plugin；它在不在归应用的清单。
3. 放在哪：继承是 `agent-contract` 里定义的一栏，装配在采用点读资产的求值结果展开。官方 Plugin 的清单形状在 `plugin-protocol`，装载在 `plugin-official` 的 `./cordis`。
4. 正常与失败的交接：官方层读不出时采用答依据不可用，不当成空名单。成员放不上时整份不留，行报失败。
5. 不变的规则：换掉装配或前端，定义的含义不变。反例：装配里写死官方工具名单。

### 失败语义

| 情形 | 行为 | 由谁负责 | 怎样验证 |
| --- | --- | --- | --- |
| 正常 | 见验收标准 | 各拥有者 | C1 到 C21 |
| 失败 | 重名、non-master、形状不对各答具名的原因，什么都不写；官方 Plugin 有成员放不上时行起不来 | 资产、会话、Plugin | C2、C7、C14 |
| 未知 | 官方层、定义的类型、转换件的点名读不出时答依据不可用，不放行，不当成没有 | 资产、会话、媒体 | C1、C5、C7 |
| 取消与清理 | 撤下官方 Plugin：先一起取走成员，再撤里面的插件 | Plugin | C14 |
| 外部效果 | 本程没有新的外部效果 | 无 | 无 |

可配置的策略：部署的缺省定义与缺省模型各一处；转换件的点名是租户的设置。没有新的重试、超时与上限。

## User Stories

1. 作为写 agent 的租户，我要把自己的 agent 写成 master，以便新建会话时直接选它。
2. 作为装 Plugin 的人，我要在选单里只看到能直接用的 agent，以便不选到只供派发的那几个。
3. 作为发布者，我要在重名时当场知道，以便不会以为发上去了。
4. 作为新用户，我要打开就有一个什么都能做的 agent，以便不用先选。
5. 作为写代码的人，我要换成专门的 coding，以便它用合适的模型和更少的工具。
6. 作为租户，我要换掉官方的语音转换件，以便用自己的引擎。
7. 作为用户，我要我说过的偏好盖过 agent 的缺省做法，以便不用反复说。
8. 作为官方维护者，我要新增一个工具后 general-purpose 自动带上它，以便不逐份改定义。
9. 作为部署者，我要能去掉官方 Agent 那一份而服务照常，以便只用自己的 agent。

## Implementation Decisions

- 定义多出的两栏，头部的写法：`defaultModel`（`name`，可选的 `reasoningEffort`）与 `inherit`（`from: official`，`categories: [tool, skill]`，可选的 `resident: true`）。形状出自 `design.md`「二、Agent 定义」。
- 会话的定义端口多答一项类型；判断放在选模型、核资源之前。
- `BroughtDefinition` 的条目只剩资产与版本，其余由资产填。
- 官方环放进环这一类的官方层，走同一条规则；Agent 单独使用时先答官方环的那一段留着。
- 新成员两个：`packages/plugin/plugin-official`（只有 `./cordis`）与 `packages/official-agents/official-agents`。新包组的 `SPEC.md` 只写一件事：官方 master 的提示词每一句是护栏或默认做法，护栏有哪几条，默认做法为什么要让给用户的偏好（内容见 `design.md`「偏好让给用户」与产品正文「定义与协作身份」）。
- 应用的 `official-plugins.ts` 是唯一列出官方 Plugin 的地方，每份变成一行，`swap: 'rerun'`。
- 官方定义搬出发行配置之后，按版本留着发过的定义那一份服务照旧由官方层的条目喂。
- 代码里叫「meta capability」的文件与测试改名为命令条件。
- 评测装配引用的官方定义名与缺省照旧能用：`apps/harness-server/src/eval` 与它的用例随配置的搬动同步。
- 随代码一起改的文档：`docs/architecture/runtime/application-assembly.md`（行表里 `agent-adoptions`、`media-converters`、`session-access`、`schedule-access` 几行，定义名映射一行，官方 Plugin 的新行，说发过的定义的那一条）、`apps/harness-server/SPEC.md` 里说「配置里每一条 Agent 定义的映射」的那一条、`docs/architecture/runtime/runtime-contract-handoff.md` 第 56 行、`docs/domains/assembly-and-handoff/adoption-coordination.md` 里 `prepare` 的请求与 `requiredIdentities` 那两行；契约的 API 快照重新生成。

## Testing Decisions

- 先写：C1、C10、C14 的性质测试与 C2 的枚举用例，都在实现之前，先确认变红。
- 测试接缝：资产的 `evaluate` 与发布服务；会话接入包的处理函数；发行树（`apps/harness-server/tests/rows/`）。不给内部函数另开接缝。
- 用 `assistant` 当轻便定义名的用例：只当字符串用的不动；依赖发行里真有这份定义的，改用用例自己带的一份。
- 被测成员与先例：求值的先例在 `packages/assets/assets/tests`；按类别枚举的先例是 `apps/harness-server/tests/rows/asset-categories/every-category-release.spec.ts`；设置点名的先例是网页搜索这一行的用例。

| 检查 | 命令 | 何时跑 |
| --- | --- | --- |
| 类型与 lint | `pnpm run typecheck`、`pnpm run lint:rules`、`pnpm run lint:oxlint`、`pnpm run lint:deps` | 每个切片收口 |
| 结构读数 | `pnpm run closeout:metrics -- --base <起点>` | 每片只看关键位置；最终的头上加 `--full` 一次 |
| 差分变异 | `pnpm run closeout:mutation -- --base <起点> --scope <关键位置>` | 每片只打关键位置；最终的头上一次 |
| 文档检查 | `pnpm run check:docs`、`pnpm run check:design`、`pnpm run check:agents` | 改到时 |

- 不能声称的事：general-purpose 做得好不好没有评测；coding 的 62.1%（DeepSWE，113 题各 4 遍，GPT-6 Luna，max 档）是改偏好四处与「工具与技能」一节之前、带 11 个禁用工具时的成绩，没有重测；官方 Plugin 的装卸没有做模型检查。

## 待决事项

| 缺口 | 影响的切片 | 处置 |
| --- | --- | --- |
| 无 | 无 | 无 |

## 责任分级

| 级别 | 成员与路径（反引号括起，可多个） | 本程对它做什么 |
| --- | --- | --- |
| 重点 | `packages/assets`、`packages/agent`、`packages/plugin`、`packages/official-agents` | 官方层的锁；定义的类型、缺省模型与继承；官方 Plugin；两份官方定义 |
| 重点 | `packages/session`、`apps/harness-server` | 新建只收 master；缺省定义与模型只配一处；去掉必需身份集合；发行装配 |
| 次要 | `packages/media`、`packages/tool`、`packages/skills`、`packages/goal` | 转换件由设置点名，含它的控件；工具的说明与截短正文；官方技能去掉锁的参数；`examiner` 由目标的行带来 |
| 次要 | `apps/desktop`、`apps/cli` | 选单只列 master；被拒的说法；装上转换件的控件 |
| 次要 | `tools`、`docs` | 两条新检查；随代码改的架构文档 |
| 连带 | `packages/dispatch`、`packages/schedule` | 系统开的会话不受类型限制的回归；日程的缺省定义改读一处；工具说明 |
| 连带 | `.meta_harness/optimization` | 只有 `authoring/bench/distribution.mjs` 读发行配置的 `custom.initialModelSelection`，跟着改；浏览器课题里的命中是英文词，不动 |
| 连带 | `packages/execution`、`packages/computer`、`packages/interface`、`packages/loop-extension`、`packages/model`、`packages/slash-command`、`packages/workspace` | 工具说明里提到别的工具的地方；读求值结果的用例 |

## Out of Scope

- 把目标、日程、浏览器等别的能力做成官方 Plugin；官方 Plugin 的静态声明。
- 继承组织、租户与工作区层；继承的排除项。
- 记忆与长期指令这两种功能本身。
- 评测的全量跑分；为评测改提示词。
- 为旧会话、旧定义、旧的同名资产写迁移或兼容代码。
- 另外两个仓库（omne-gym、omne-av-creation-plugin）里的改动。
- 提升到 `main` 与 `stable`。

## Further Notes

- 需要真实模型的只有 C20 与 C21，走 OpenRouter，花费预计在 10 美元以内（猜的，没量过）。没有密钥就写「未执行」，不用替身顶。
