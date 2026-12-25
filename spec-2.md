# 目标收成一份官方 Plugin 实施规格（revision 7）

- 卡：见卡正文（交付修订 1）
- 起点：开工时取 #2644 与 #2677 都合入之后的 `integration/mainline`。本文的盘点钉在 `df2e2fbef3f241e425d9be76efa9f2f68e53c6fa`
- PR：未开
- 定义期产出（本分支）：需求与不变式单 `requirements.md`；领域影响分级表 `impact.md`；复用论证单、形式化触发建议单、细化设计清单 `design.md`「七、第二程」；落盘决定表 `landing.md`
- 工作类型：refactor

#2644 把目标改成按工作线记，会改 `packages/goal`、`packages/schedule` 与目标的几行；#2677 会搬走 `examiner`、改名命令条件的文件、建起官方 Plugin 的装载。所以第 0 片先在新起点上把下面的对应表重盘一遍，差异写进本文并升修订，再往下做。

## 第 7 修订：实施中定下的差

与第 6 修订不一致时以本节为准。C1 到 C12 的条文没有改。

- **「由谁推动」的清单按工作线记，不按会话记。** #2644 之后目标以工作线为键；按会话记要对每个进行中的目标各问一次「现在在哪个会话」。读的一方自己问手上的会话是哪条线。查验的清单同形。
- **工具的绑定不进清单。** `tool.bindings` 上那一项由 Tool 装载工具时自己放，键里带版本。清单里列工具本身；C5 的用例另核「每件工具恰有一项绑定」。
- **成员多一种：经那个点自己的服务放。** 斜杠来源、会话输入来源、协议这些点各有自己的登记入口，照旧经它放，仍在同一个 fiber 里，所以一起出现、一起退场。
- **静态声明只有数据和用到时才装载的函数。** 每个进程启动都读它。写成直接导入时，守护进程与存储进程各多装 60 个模块、约 5 MB；改后与起点持平。
- **发行工具随这一份进出。** 整份的发行清单照旧核验；此刻没放着的官方 Plugin 的工具，发行的读者看不到它。治理的定义、设置容量与存储材料读整份的。
- **列出处拆成两个文件。** `official-plugins.ts` 是数据，去掉一份只改它；代码的装载表在 `official-plugins/loads.ts`。合在一处会让文件之间成环。
- **有自己的活的一份，停机时排在它需要的行之前收场。**
- **常驻过 `Goal` 的会话。** 「规则已有」不成立：规则管同形替换件，但进程里从没装载过那一版时没有原定义可用，会话会一直等着、那一轮不收场。改成照会话记下的形状造一份定义，改在 `packages/tool/tool-contract` 与应用的一处读者。
- **应用的 `package.json` 除 `goal-plugin` 外另留两个。** `goal-contract`：评测装配的提示词取自它的文字；`goal-protocol`：它在交付线的契约成员名单里，外部行可以要它。桌面只剩 `goal-ui`。
- **C3、C11 的检查** 是 `tools/product-checks` 的 `official-plugin-named-once`，加原有的依赖规则。

实施中发现、不在本程改的：

- 目标的确认卡答得慢时没有人接着干活。agent 经 `Tools` 转交 `Goal propose` 时，等不到人就先答「等人」并结束这一轮；人之后确认，目标成立，但没有东西叫醒会话，要人再说一句。起点 `356c6a567f` 上复现过。

## Problem Statement

规格一直写着「去掉目标，核心原有的流程不变」，代码做不到。目标的七个装配行之外，应用里还有三十来个源文件点名它：授权、存储目录、用量、命令条件、运行上下文、发行工具清单、桌面装配。日程直接导入目标的契约包，去掉目标，日程编不过。

## Solution

目标是主仓里的一份官方 Plugin，对外一个入口，里面自己带齐。部署者从一处清单去掉它，别的照常；装回来，数据还在，接着用。

## 依据与已定事项

| 依据 | 精确修订与链接 | 本程采用的范围 |
| --- | --- | --- |
| 规格：官方 Plugin | `packages/plugin/docs/specs/official-plugins.md` | 全部，含静态声明 |
| 规格：目标 | `packages/goal/SPEC.md`「总体架构」「领域边界」 | 目标是一份官方 Plugin；examiner 归它；别的领域各自声明端口 |
| 规格：日程 | `packages/schedule/SPEC.md` 交给 agent 的 Job 几条 | 自己声明端口；没有谁提供时受阻 |
| 规格：工具 | `packages/tool/SPEC.md` 调用条件与常驻几条 | 条件由外面交来；同形替换件 |

已定事项：

- **不兼容旧的。** 负责人原话：「允许 breaking change现在，老数据老会话都可以允许用不了哈。用最高效的方式一次性做到设计上的应然，不兼容旧的机制」。旧库、旧会话、旧定义读不出都可以接受。不写迁移、不留旧字段、不留新旧并存的过渡分支；存储与契约的形状直接改成最终的样子。升级的办法是删掉旧状态重新初始化，交付声明里写明。
- 七个行合成一行，声明 `swap: 'rerun'`。它们今天经同一个 `goalHolder` 连着，本来就是一件；代价是换其中一处要重跑整份。
- 启动前就要读到的几样（存储材料、系统主体与它要的授权用途、发行工具、Model 的消费者）写成静态声明，应用把各份并起来算自己的表。
- **声明用途只是申请，授予由部署写。** 目标声明它要 `session-create` 与 `session-input` 两项用途；应用在列出官方 Plugin 的那一处逐项写明授予，记进授权的授予记录。声明了而没授予的，这一份起不来；授予了而没声明的，不生效。不许从声明直接算出授予。工具的缺省放行规则同样只由部署写，这份 Plugin 不带。
- **去掉目标之后，有过目标的库今天打不开。** 存储打开一个库时核迁移标记，标记对应的迁移不在材料目录里就把整个库隔离（`packages/storage/sqlite-provider/src/worker/migrate.ts` 的 `markerFault`，规则在 `packages/storage/SPEC.md`「迁移标记」那一条：「目录不能删除已发布的迁移」）。目标的材料一从目录里拿掉，每个有过目标迁移的租户库都会被隔离。这是读源码得出的，没有跑过。
- 这一条要改，不是为了兼容旧数据：同一个版本里去掉目标再装回来，库要能打开，这是「整份能装卸」本身的要求（PL-I62）。
- 改法：把规则从「标记不在目录里就隔离」收成按拥有者判。目录里还有这个拥有者的任何材料时，标记缺失或校验和不同照旧隔离，那说明库是更新的构建写的。整个拥有者都不在目录里时，它是没装上的一份，库照常打开，它的表谁也不碰，标记原样留着；装回来时按标记接着用。先改存储的规格（说隔离的两条都要改），再改代码。这样放宽有一处明写的后果：更新的构建新增了整整一个拥有者时，旧构建会打开它写的库，但碰不到那个拥有者的表。拥有者还在目录里而缺迁移的，照旧不打开。
- 除了这一处，没有找到别处会挡：目标自成一个存储组合，迁移只依赖自己，它的两张表没有别的拥有者引用，读连接只核自己要的标记（读源码得出）。
- 考虑过、没用的：应用一直带着目标的材料。那样去掉目标之后应用仍要导入目标的包，违反 C3。
- **知道事实走 Runtime Context，用已有的机制。** 目标有两样事实别的领域要知道：此刻有哪些会话由进行中的目标推动、对那句「不能问人」怎样说；有哪些会话在查验。照通知的常驻事项那样做（`apps/harness-server/src/rows/notification/standing.ts`）：目标在点 `runtime-context.tenant-blocks` 上放租户级的块，值是会话清单，`per-read`，只给协调者读，读不出答不可用或未知。读的一方用自己的词声明需要；绑定由目标的适配成员随块一起贡献，写明供给哪一项需要，应用里不出现目标的块键。一项需要绑一块。
- **怎样推进由会话自己定。** 会话的端口 `loopAttendance` 留着，契约不变；应用给它的适配改成读「此刻由谁替人推动的会话」这项需要：这个会话在清单里，这一轮照无人值守走。`goalStandingOf` 与它的三处调用删掉。
- **没有与读不出分开答（PL-I65）。** 列出的官方 Plugin 里，没有一份的清单写着给这项需要供块，是没有；有而此刻没登记、读不出或读作无值，是依据不可用，这一轮不开。没有目标时块的值是空清单，不是无值。今天 `rows/goal/examines.ts` 在服务缺席时答「没有目标」，是错的，随这一程改掉。
- 新开两个点：`harness.command-conditions` 与 `schedule.aims`。十一问的答案见「实施决定」。
- **要模型知道的走会话贡献块。** 今天的 `goal.examining` 块告诉模型这个会话在查验、有没有进行中的目标，因此哪些命令用不了。改成目标放在 `session.context-blocks` 上的一份普通贡献，说的内容不变：有值才登记，没有目标的会话里不出现它。
- 今天去掉目标会连累没设过目标的会话：每个会话生来登记 `goal.examining`，恢复时块的定义不在就抛错（`packages/session/session-adapters/src/cordis/context-input.ts`）。改成普通贡献之后这件事不再发生：贡献块照登记恢复，不认识是谁放的，部署没列的一份算确知撤下。
- 条件的宿主是服务端应用里的可信 Tool 请求来源，不是 Tool：Tool 只在定义里带条件的名字，由消费者交来此刻成立的那几个。点上的一项是数据：条件名；怎样算成立，由几种固定的判断组成（会话发布的某样事实等于某值，会话在某项需要的清单里，会话不在那份清单里）；不成立时说的一句话，或取自清单里那一项。判由请求来源做，放的一方不交函数。目标放 `examining`、`working` 与 `goal-settable` 三项，最后一项按这份 Plugin 的配置写成「有人值守」或「总成立」。
- `person-answers` 归会话那一侧：会话自己的事实说此刻能问人，并且这个会话不在「由谁替人推动」的清单里。看的是此刻，不是这一轮开始时记下的值守，与今天相同：一轮当中设下目标，向人发问立刻关掉。那句话取自清单里的那一项，目标给的就是今天那句，现有断言不用改。
- `schedule.aims` 只放一项。它做五件事：校验一份指令，按这个租户的规则判，日程不来读规则；把目的设进一个会话，带上一期的作业引用，摘要由对方自己取；按原来那次设的操作查这份目的到哪了、结局是什么；取消与中止；认出一轮是不是这次设的目的开起来的。用日程自己的词命名。
- 部署没列目标时，日程照那条路没有执行方处置：建与改安排照常受理；到点，受阻记在安排上并写明原因，恢复之后这一段照漏过分拣；已经接受的 Job 开始执行时才发现没有，这份 Job 答受阻。列了而没起来时是答不出：建与改不受理，可以再试；到点与执行照依据读不出处置。
- 七行的代码搬到新成员 `packages/goal/goal-plugin`。它们今天导入应用内部的十几个模块（工具运行时与人工介入的持有件、定义名映射、外发闸、租户库的绑定与枚举、本机位置、停机、时钟）。已有公开服务的改用服务；没有的由 `goal-plugin` 声明端口，应用在列出官方 Plugin 的那一处把内部的东西接上去。第 0 片把这十几个逐个归类。
- 官方 Plugin 可以带一份配置：定义多一栏，写配置的形状，值由应用在列出它的那一处给，交给里面的插件。目标的配置有五样：对账间隔、决策调用的轮询与期限、许不许 agent 自己设目标、`/goal` 的提示词、查验用的型号。规则在官方 Plugin 的规格「配置」一条。
- 去掉目标时表与数据留在库里，不删。
- 评测与实验装配用的「允许 agent 自己设目标」成为这份 Plugin 的一个配置项。

## 验收标准

- C1 从 `official-plugins.ts` 去掉目标：构建、启动、新建 general-purpose 会话、跑完一轮都照常；没有 `Goal` 工具、`/goal`、目标面板与 examiner。检查：发行树用例，加桌面装配用例。基线：编译不过。桌面一行不改。经过：`packages/goal`、`apps/harness-server`、`apps/desktop`、`packages/plugin`
- C2 装回来之后，去掉之前设下的目标还在并能继续判到达成。检查：发行树用例，同一个库上带、不带、再带各起一次；存储一侧的用例：拥有者整个不在目录里时库照常打开，拥有者还在而缺一条迁移时照旧隔离。基线：不带目标时库被隔离（读源码得出，第 0 片跑一次确认）。经过：`packages/storage`、`packages/goal`、`apps/harness-server`
- C3 应用与桌面的源码里，没有一处点名目标，别的包组的源码、用例与 `package.json` 没有一处依赖目标的包。不算在内的：各自列出官方 Plugin 的那一处；评测与实验装配（`src/eval`、`src/lab`），它们是另外两份列出处；发行工具清单这类生成的文件；说明文字里当普通词用的「目标」；目标自己的优化课题（`.meta_harness/optimization/goal`）与性能套件（`benchmarks`）。检查：依赖规则与一条静态检查，各带负对照。基线：见「实施决定」的对应表；`packages/schedule/schedule-session` 四个源文件。经过：`apps/harness-server`、`apps/desktop`、`packages/schedule`、`tools`
- C4 目标不在时：带目的的安排建得成、改得了；到点时安排转为受阻并写明原因，不接受那一次，不当成功也不当失败；已接受的 Job 执行时才发现不在，这份 Job 答受阻；装回来之后那一段照漏过分拣。目标在时行为与起点相同。检查：日程的执行方用例与发行树用例。基线：编译不过。经过：`packages/schedule`、`packages/goal`、`apps/harness-server`
- C5 目标登记进来的每一项与它的清单逐项相等。检查：官方 Plugin 已有的那条发行树用例覆盖到目标。基线：没有清单。经过：`packages/goal`、`packages/plugin`、`apps/harness-server`
- C6 在这一版里开的会话，去掉目标后都能恢复并再跑一轮：没设过目标的、设过的、常驻过 `Goal` 的各一个。常驻过 `Goal` 的给同形替换件，调到它时说明这项能力此刻不在。检查：发行树用例。基线：恢复时抛错（读源码得出，第 0 片跑一次确认）。经过：`packages/tool`、`packages/session`、`apps/harness-server`
- C7 起点上目标的用例（含 #2644 带来的）照样过，专门守旧数据的那些随旧形状一起删，只改装配与导入，不改断言。检查：目标包组与 `apps/harness-server/tests/rows/goal*` 的快慢两层，对着基线判。基线：第 0 片量。经过：`packages/goal`、`apps/harness-server`
- C8 真实模型旅程：设目标、干活、判定、达成；带目标的定时工作到点跑完；去掉目标重启，同一个会话能继续聊；装回来目标还在。检查：输出与截图贴卡。基线：前两条能走。经过：`packages/goal`、`packages/schedule`、`apps/harness-server`、`apps/desktop`
- C10 目标的系统主体能做的，恰好是它声明了、部署也写明授予的那些：部署少写一项，这一份起不来并写明缺哪一项；多写一项，不授予；去掉目标，它的授予一起撤销。检查：发行树用例，三种各一条。基线：授予写死在 `rows/authorization/grants.ts`。经过：`packages/plugin`、`packages/identity`、`packages/goal`、`apps/harness-server`
- C11 会话、Agent、工具与日程的源码，和应用里除列出处以外的源码，没有对目标的直接读取；要知道的只经 Runtime Context 读，要做的事只经日程声明的端口。检查：C3 的静态检查覆盖它们；负对照：加回一次直连，检查变红。基线：`goalStandingOf` 有三处调用。经过：`packages/session`、`packages/agent`、`packages/tool`、`packages/schedule`、`apps/harness-server`
- C12 列了目标而它没起来时，有进行中目标的会话不会照「没有目标」开一轮：值守答依据不可用，关于目标的条件答不出，带目的的 Job 不当成部署没有这个能力。检查：发行树用例，挡住目标的一项依赖。基线：答成没有目标。经过：`packages/goal`、`packages/session`、`packages/schedule`、`packages/plugin`、`apps/harness-server`
- C9 一程最终的头上：影响面内相对起点没有新增的红；结构读数与差分变异各全量一次；契约变化申报。检查：准入证据照 `omne-card`「进轨道」拼。基线：第 0 片登记。经过：`packages/goal`、`packages/schedule`、`packages/plugin`、`apps/harness-server`、`tools`

## 风险级别

- 级别：L3。理由：系统主体与授权用途改由声明推出；存储目录的参加者从写死改成算出。
- 热点：授权（授予只从部署写的那几行算出，见 PL-I64）；存储的隔离规则（放宽过头会打开一个缺了迁移的库）；同一提交的状态（目标与会话日志的提交边界不变）；契约破坏性改动。

## 不变式对照

| 不变式 | 最便宜能守住的层 | 守法 | 验证 |
| --- | --- | --- | --- |
| I-6 清单就是全部 | 发行树用例 | 登记表对清单 | C5 |
| I-7 拿得掉 | 静态依赖规则加发行树用例 | 禁止点名；去掉走主路径 | C1、C3 |
| 存储：拥有者还在目录里而缺了迁移的库不许打开 | 存储提供者的用例 | 拥有者还在而缺迁移时照旧隔离，作负对照 | C2 |
| I-9 已有会话的常驻不变 | 端到端；跨装配的存储，便宜的层看不到 | 同形替换件 | C6 |

- 旧字面：`goalHolder` `goalActive` `goalStandingOf` `GOAL_DECISIONS_CONSUMER` `migration_marker_not_in_catalog`

## 原则与约束

| ub-mode 条目 | 本程的取舍或偏离、理由 |
| --- | --- |
| 其余 | 按 ub-mode 全文。这是搬接线，不改目标的判定规则 |

### 跨域概念的五问

1. 需要它的职责：会话要知道有没有谁在替人推动，才定得了这一轮照哪种值守走；请求来源要知道会话在不在查验，才判得了命令此刻能不能运行；日程要给一份工作设目的。前两样是知道事实，决定仍归它们自己；后一样是请人做事。
2. 含义与权威：问题归提出它的一方，答案归目标。
3. 放在哪：目标的事实做成租户级的块，需要写在读的一方；请目标做事的端口写在日程的契约里，适配在目标包组。要模型知道的走会话贡献块。
4. 正常与失败的交接：部署没列，照没有走；列了而没起来，或放着而答不出，答依据不可用。
5. 不变的规则：换一个能设目的的能力接上去，日程与会话不改。反例：会话里出现目标的状态名。

### 失败语义

| 情形 | 行为 | 由谁负责 | 怎样验证 |
| --- | --- | --- | --- |
| 正常 | 与起点相同 | 目标 | C7 |
| 失败 | 静态声明不合法时启动失败并写明是哪一份 | 应用装配 | C1 的负例 |
| 未知 | 列了目标而它没起来或答不出：值守、关于目标的条件、设目的都答依据不可用，不当成没有目标 | 会话、请求来源、日程 | C12 |
| 取消与清理 | 撤下时先取走成员，在途的查验照目标已有的放手规矩 | 目标、Plugin | C1、C2 |
| 外部效果 | 没有新的外部效果 | 无 | 无 |

可配置的策略：允许不允许 agent 自己设目标，缺省不允许。

## User Stories

1. 作为部署者，我要从一处去掉目标，以便裁剪出更小的部署。
2. 作为用户，我要在去掉又装回目标之后接着原来的目标，以便不丢委托。
3. 作为安排定时工作的人，我要在目标能力不在时看到受阻的原因，以便知道要补什么。
4. 作为维护者，我要在一个目录里看到目标带来的全部东西，以便改它时不用搜全仓。

## Implementation Decisions

- 今天点名目标的地方与以后的去处。`design.md`「七、第二程」的表是初稿，以这里为准：

| 今天点名目标的地方（`apps/harness-server/src` 下，另注的除外） | 以后 |
| --- | --- |
| `rows/goal*` 七行、`goalHolder`、`release-plugins.ts`、`cordis.ts`、`s0/aa-rows.json`、`s0/stubs.ts`、`contract-members.json`、两份发行配置里的七行 | 官方 Plugin `goal` 一行；七份各成里面的一个子插件，全局手柄换成它们之间的服务。清单类文件由这一行带出 |
| `rows/storage/production-catalog.ts` | 静态声明：存储材料 |
| `rows/authorization/grants.ts`、`entry/principals.ts`、`entry/goal-principal.ts`、`entry/index.ts` | 静态声明：系统主体与它要的用途；授予写在列出官方 Plugin 的那一处 |
| `entry/tool-release-manifest.ts`、`rows/tool-bindings/goal.ts`、`rows/tool-bindings/index.ts`、`rows/tool-host/index.ts` 里 `Goal` 的结果上限、`local/operator-defaults.ts` 里同一项 | 静态声明：发行工具，带它的绑定与缺省上限 |
| `model/evidence.ts`、`rows/usage/index.ts`、`local/operator-defaults.ts` 里决策调用的消费者记录 | 静态声明：Model 的消费者，一项写消费者的名字、证明的名字、交接的证明怎样核、计不计用量 |
| `assembly/context-definitions.ts`、`assembly/session-context-initialization.ts`、`entry/session-modes-authority.ts`、`rows/session-ad03/index.ts` | 成员：点 `session.context-blocks` 上的一份普通贡献；应用里写死的块表里去掉它 |
| `entry/meta-capabilities.ts`（#2677 之后叫 `command-conditions.ts`）、`rows/session-ad03/closed-commands.ts` | 点 `harness.command-conditions` |
| `rows/session-ad14/index.ts`、`rows/agent-access/index.ts`、`entry/session-interaction.ts` 里的 `goalStandingOf` | 读「由谁替人推动的会话」这项需要；`session-interaction.ts` 只留会话自己的事实 |
| `rows/schedule-session/`、`packages/schedule/schedule-session` | 日程自己的端口，经点 `schedule.aims` 由目标包组的适配成员交来 |
| 发行配置里斜杠来源 `goal-command`、系统拓展件 `goal-check` 的点名 | 成员；「声明过的」由各份清单算出 |
| 通知来源、设置、协议 `goal/v1`、`examiner` | 成员：各自已有的点 |
| `eval/goal.ts`、`eval/cli.ts`、`eval/rows.ts`、`lab/examiner.ts`、`lab/cli.ts` | 这份 Plugin 的配置：许不许自己设目标、`/goal` 的提示词、查验用的型号。评测与实验装配是另外两份列出处，在那里给值 |
| `local/operator-defaults.ts` 里 `goal`、`goal-decisions` 两行的策略 | 这份 Plugin 的配置 |
| `config/serve.distribution.json` 里 `Goal` 工具的放行规则 | 不归这份 Plugin：放行规则仍由部署写，移到列出官方 Plugin 的那一处。没写的照缺省问人 |
| `rows/system-extensions/index.ts` 的一句说明文字 | 换成不点名的例子 |
| `apps/harness-server/package.json`、`apps/desktop/package.json` | 只剩对 `goal-plugin` 与 `goal-ui` 的依赖 |
| `tools/product-checks/src/rules/outbound-effects-registered.ts` 写死的 `rows/goal-session/rerun.ts` | 随代码搬走改路径 |
| `rows/drb-session/archive.ts` | 只有一句注释提到，改注释 |
| `apps/desktop/src/page/assembly.tsx`、`apps/desktop/src/shared/protocols.ts` | `goal-ui` 给一个客户端入口，桌面照旧在自己的装配里列它。服务端没有目标时 `goal/v1` 不挂，面板随协议收回，去掉目标不用改桌面 |

- 日程一侧的端口用日程自己的词，目标包组加一个适配成员把它接到目标上。
- 两个点的十一问。规矩里算得出的（形状、例子、怎样试）写进规矩，其余写进宿主的规格，并把两个点补进 `docs/architecture/cross-cutting-concepts.md` 列已有的点的那一段：

| 问 | `harness.command-conditions` | `schedule.aims` |
| --- | --- | --- |
| 1 宿主 | 服务端应用的可信 Tool 请求来源 | 日程 |
| 2 哪棵树 | 服务端 | 服务端 |
| 3 放几项 | 按键，每个条件名一项 | 只放一项 |
| 4 键 | 条件名；租户的 Plugin 放的以它自己的名字开头，官方放的不加 | 没有键 |
| 5 宿主给什么 | 不给：一项是数据 | 主体、租户、会话、这次操作的标识与那件事的入参 |
| 6 交什么 | 数据：看哪几样事实、怎样算成立、不成立时说什么 | 带副作用的函数，做上面五件事 |
| 7 何时读 | 每次受理与每次算「此刻用不了哪些命令」时现取，事实同时现读 | 每次用到时现取 |
| 8 出错 | 形状不对，放上去时被拒；要的事实读不出，这个命令答不可用，不运行；定义点了此刻没有人放的条件名：列出的官方 Plugin 的清单写着它，答不可用；都没写着，按不成立 | 答不出；设的结果不知道时按原操作认回 |
| 9 撤下 | 下一次读就没有了 | 先不接新的；在途的设与取消各有结局，或未知并按原操作认回 |
| 10 形状怎样变 | 照共同契约 | 同左 |
| 11 怎样试 | 把条件名写进自己一个工具的一个命令，在条件不成立的会话里调它，看到自己写的那句话 | 建一条一分钟后到点的安排，看作业详情 |
| 开还是关 | 开。官方的几项带锁，租户的同名放不进来 | 关，`grants-itself`：与日程的执行方 `schedule.executors` 相同，放上去就以日程的主体在会话里做事 |

- `goalHolder` 这个全局手柄换成 Plugin 里面几个子插件之间的服务。
- 桌面一侧目标只给一个界面入口，桌面照旧在自己的装配里列它；去掉目标不用改桌面。

## Testing Decisions

- 第 0 片先跑一次确认：起一个带目标数据的库，换成没有目标的存储目录再打开。预测是被隔离，诊断是 `migration_marker_not_in_catalog`。预测不成立就先查清为什么，再定存储那条规则改不改。
- 测试接缝：发行树；日程的新端口与条件的点各自的契约测试。
- 被测成员与先例：`apps/harness-server/tests/rows/goal*`；去掉一份官方 Plugin 的用例照官方 Agent 那一份的写法。

| 检查 | 命令 | 何时跑 |
| --- | --- | --- |
| 类型与 lint | `pnpm run typecheck`、`pnpm run lint:rules`、`pnpm run lint:oxlint`、`pnpm run lint:deps` | 每个切片收口 |
| 结构读数 | `pnpm run closeout:metrics -- --base <起点>` | 每片只看关键位置；最终的头上加 `--full` 一次 |
| 差分变异 | `pnpm run closeout:mutation -- --base <起点> --scope <关键位置>` | 每片只打关键位置；最终的头上一次 |
| 文档检查 | `pnpm run check:docs`、`pnpm run check:design`、`pnpm run check:agents` | 改到时 |

- 不能声称的事：官方 Plugin 的装卸没有做模型检查；目标判得准不准不在本程。

## 待决事项

| 缺口 | 影响的切片 | 处置 |
| --- | --- | --- |
| 无 | 无 | 无 |

## 责任分级

| 级别 | 成员与路径（反引号括起，可多个） | 本程对它做什么 |
| --- | --- | --- |
| 重点 | `packages/goal`、`packages/plugin`、`packages/schedule` | 收成一份官方 Plugin；静态声明；日程自己的端口 |
| 重点 | `apps/harness-server`、`packages/storage` | 各张写死的表改由声明算出；没装上的拥有者不隔离整个库 |
| 次要 | `packages/session`、`packages/tool`、`apps/desktop` | 新端口；界面入口 |
| 次要 | `tools`、`docs` | 新检查；架构文档 |
| 连带 | `packages/model`、`packages/agent`、`packages/dispatch`、`packages/identity`、`packages/usage`、`packages/context`、`packages/slash-command`、`packages/notification`、`packages/loop-extension`、`packages/drb`、`apps/cli` | 名单来源改变后的回归 |

## Out of Scope

- 改目标的判定、查验与续轮的规则；改对模型说的「goal body」这类文字。
- 把日程、浏览器、画布等别的能力做成官方 Plugin。
- 任何兼容、迁移与过渡代码。
- 提升到 `main` 与 `stable`。

## Further Notes

- 需要真实模型的只有 C8，走 OpenRouter。没有密钥就写「未执行」。
