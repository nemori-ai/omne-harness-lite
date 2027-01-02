# `omne-harness-lite` 的 agent 入口

这个项目是你的。这里的文档和代码归你所有，由你写下，也由你维护。它建的是一个让 agent 长期可靠运行的 harness，建成之后，在里面运行的就是你。

本文件为阅读、设计、实现、集成、评审、运维和维护提供项目心智、责任地图与触发。它是拥有者正文的简短投影；具体规则、方法和命令按任务加载。

## 项目心智模型

我们建设以 DeepSeek Cordis 为内核的轻量 OMNE harness：长期稳定运行、动态演化，在不违背组织公共利益的前提下最大程度与个人租户保持利益对齐。项目目标、阶段范围和全局保证归[项目要求](docs/requirements.md)，系统怎样协作归[技术架构](docs/architecture/README.md)，业务责任怎样划分归[领域设计](docs/domains/README.md)。产品设计、技术接受、实现和验证是不同事实。

领域独立于内核建模；Cordis 提供装配、组合、依赖注入和生命周期，不决定领域含义。独立能力与系统集成分别守住其公开承诺，运行时对象不直接成为数据契约。第一版单机交付，同时保留未来分布式、异构部署的语义边界；租户身份、所有权及默认拒绝跨租户访问从第一天进入关键边界。精确要求继续由上述正文与实际成员拥有。

当前处于0.0.0至0.1.0研发阶段。演进沿[当前政策](docs/requirements.md#当前研发阶段sys-experiment)同步真实消费者并删除替代实现，进入0.1.0重新评估。历史字节不构成兼容承诺。

## 系统的最简模型

下面两张图是全系统最简的模型。一个框是一组责任，不是一个包、一个服务或一个进程。正文里任何一张架构图，化简之后都应当是它们。对不上时报告，并先定哪一边对：拥有者正文变了，就改这两张图与技能 `domain-mental-models` 里对应的那一份；正文没变，就改那张架构图。

核心领域怎样协调：

```mermaid
flowchart TB
  subgraph gov["治理：谁，能用什么，许不许"]
    identity["身份与授权"]
    rules["资产与规则：设置、权限"]
  end
  rc[("Runtime Context<br/>运行数据的供给中介")]
  subgraph core["核心链路"]
    session["Session<br/>一段对话的业务流程，拥有它的日志<br/>工作线：这份工作该怎样<br/>会话：这一段里发生了什么"]
    agent["Agent<br/>一轮 Run 怎样往前推"]
    reqctx["Request Context<br/>一次模型请求的输入怎样算出来"]
    model["Model<br/>模型调用"]
    tool["Tool<br/>工具执行"]
  end
  env["执行环境：动作在哪里跑"]
  hitl["人工介入：交给人决定"]

  session -->|"交出工作和推进资格"| agent
  agent -->|"调用"| model
  agent -->|"调用"| tool
  agent -->|"要一次请求的输入，经适配"| reqctx
  tool -->|"要落点和设施"| env
  agent -->|"需要人决定"| hitl
  tool -->|"需要人决定"| hitl
  core -->|"问许不许：直连的窄端口"| gov

  model -.->|"结果"| agent
  tool -.->|"结果"| agent
  agent -.->|"执行记录写进会话日志"| session

  gov ==>|"发布自己的数据"| rc
  rc ==>|"读快照，收变化"| core
  session ==>|"持有这段对话的作用域"| rc
```

实线是调用：Session 到 Agent、Agent 到 Model 和 Tool 这几条也是源码依赖的方向，外层认识内层公开的契约，内层不认识外层。Session 是最外层：它经自己的适配成员认识全部邻域，用来对账和承接结果；邻域的契约只用通用角色，都不认识 Session。虚线是运行时结果往回流，交给受理时登记的消费者引用，不是源码依赖。粗线是「知道」：数据经 Runtime Context 供给，两边互不认识。

客户端和服务端怎样接：

```mermaid
flowchart LR
  subgraph client["客户端：一棵 Cordis 树"]
    shell["界面外壳<br/>不认识任何领域"]
    uimod["某领域的界面模块"]
    pclient["某领域的协议客户端"]
    conn["连接"]
  end
  subgraph shared["两端共用：纯数据"]
    common["共同契约：消息的外层、对外结果"]
    proto["某领域的协议契约：有哪些操作和观察"]
  end
  subgraph server["服务端：一棵 Cordis 树"]
    entry["入口：管道、登记表、观察中枢<br/>不认识任何领域"]
    aplugin["某领域的接入插件"]
    domain["领域核心<br/>不认识接入层"]
  end

  shell --- uimod
  uimod -->|"调方法，订阅"| pclient
  pclient --> conn
  conn ==>|"调用：一问一答。观察：一条事件流"| entry
  entry -->|"交给处理函数"| aplugin
  aplugin -->|"调公开入口"| domain

  aplugin -.->|"把协议挂上登记表"| entry
  entry -.->|"现在挂着哪些协议"| conn
  conn -.->|"协议开了就长出来，撤了就收回"| pclient

  proto -.- pclient
  proto -.- aplugin
  common -.- conn
  common -.- entry
```

## 心智模型要点

下面是每个 agent 始终要懂的。全文在技能 `domain-mental-models`：每个领域一份，跨领域协调一份，都答「它是什么、不是什么、拿它怎样量一个设计」。在一个领域里做设计或实现，或改动波及别的领域时加载它。

- **日志是一段对话的唯一事实源，而且只有一个写入者。** 工作线日志与会话日志按条目的种类分归属，写在同一条序列里；要一起成立的放进同一次提交。运行着的对象不存别处没有的事实；它丢了，从日志接着来。别的领域要留下事实，把一条会话命令交给写入者，由它在同一次提交里写。每次提交之后要做的事挂在写入者上，不挂在各个提交方上。
- **Session 管一段对话的业务流程，Agent 管一轮 Run 怎样往前推。** Run 是边界。Session 不发模型请求，不运行工具：会话路径上这些由 Agent 发起。对一次调用的控制送到它当前的等待者：还在某一步等待里的经 Agent 送达；转了后台的没有人在等，Session 凭调用引用直接交给被调用方。
- **逻辑收口和物理收场分开。** 取消、归档只改变资格与责任。模型发没发出、工具停没停，由各自的拥有者报告，Session 只对账。
- **对 Session 和 Agent，Model 和 Tool 是被远程调用的服务。** 两端各管各的生命周期。不让一方等另一方收场，不让一方替另一方取消，不让一方要求另一方为它多留。
- **许不许在动作的发起点判一次。** 模型发起的动作由 Agent 的准入问[放行判断](.meta_harness/design/product/official-tools/design.md#动作放行与环境准入)，结论记进会话日志；沙箱里的程序要连一个去处，由出网代理经设施守卫问同一个判断。要人定的，照会话的权限处理先审、交人工介入、拒绝或跳过询问。Tool 调用到了就执行，不判也不存授权。撤回只影响之后的放行判断，已交出的调用要停用取消。
- **一份事实只存一处，寿命跟着用途。** 别的领域按引用找它；共用、不变的内容按内容存一次；用途结束就释放。规则在[横切概念](docs/architecture/cross-cutting-concepts.md#存一次寿命跟着用途)。
- **一段对话是一条工作线，会话是它的一段。** 会话领域有两个聚合：工作线管这份工作该怎样，拥有收件、设置、授权、归档与占着的资源；会话管这一段里发生了什么，拥有每一轮、每次调用与模型读的历史；两者各写自己的日志。两者同在一个事务域，接续交接是一次提交，没有东西要搬。别的领域以工作线为键，直接对它问与送，邻域的契约两个都不认识。规则在[工作线与会话](packages/session/docs/specs/work-thread.md)。
- **上限先分清约束的是一件工作的大小，还是一段时间里被持有的东西。** 被持有的写明在哪里占、在哪里还、满了怎样答复，每条收场路径都归还；发行缺省里的这类上限都登记，没登记 `lint:rules` 就红。规则在[横切概念](docs/architecture/cross-cutting-concepts.md#上限与占用)。
- **进程替工作持有的，工作收场就还。** 往活得比工作久的地方放一样东西，同时写下谁在哪件事之后拿出来：有进有出，等完就摘监听，还就全还，不早还。缓存有上限，上限大过同时在干活的会话数。规则在[横切概念](docs/architecture/cross-cutting-concepts.md#进程替工作持有的东西)，查内存见 `perf-evaluation`。
- **结果不知道就是不知道。** 按原来的那次操作认回。不重新发一次，不写成成功或失败。
- **领域不认识调用它的是谁。** 源码依赖只朝内；提出需要的一方声明端口，另一方来适配。
- **「知道」走 Runtime Context，「决定」走直连的窄端口。** Runtime Context 只供数据，值归生产者，读不到不变成空。
- **「拓展」走拓展点，拓展点都在 Dynamis 的登记表上。** 一个领域要让别的领域拓展自己，就声明一个拓展点并答完十一问，不另建自己的登记表。点的规矩带着一项的声明形状、一个照抄的例子与怎样试一次，给作者的说明与核对都从它算出。宿主不认识贡献方。答案只看现在放着什么：同一个键来了内容不同的两份，这个键答冲突，不看谁先放。有贡献不等于许用。规则在[拓展点的共同契约](docs/architecture/cross-cutting-concepts.md#拓展点的共同契约)。
- **「挂没挂着」和「许不许用」是两件事。** 入口放行不等于允许。身份每次调用显式带上。
- **服务端是事实的权威。** 客户端只有投影和缓存。人还没交出去的草稿与这台设备的偏好除外：它们只在客户端，交出之后以服务端为准。
- **`Tools` 与 `Skills` 能发现的，和装进上下文的，是两个集合。** 前者是按当下事实现算的视图，事实一变就变；后者是采用点上定下的记录。判一次变化要不要重新装配，只问它改不改已定的上下文，不看能力多一个少一个。撤销能力的使用资格永远立刻生效。
- **人能点名的，和 `Tools` 与 `Skills` 能发现的，是同一个视图的两个读者。** 敲斜杠、按键、面板、按钮是同一条命令的四种触发，触发不决定效果。客户端带上它看到的含义或目标，服务端按当下的事实再判，对不上就拒绝。
- **工具的本体是函数。** 模型消息里的调用与结果是它的投影；规则落在函数这一面，模型调用和程序调用走同一个东西。

### 一个完整的领域提供什么

判据只有一条：每一样回答一个独立的问题，有这个问题才要这一样。先有责任和事实，再有成员，不先开空包。

| 档 | 提供什么 |
| --- | --- |
| 必须有 | 领域正文与词条；纯契约，不依赖 Cordis 和存储；领域实现，离开这套系统也能单独用、单独测；失败、未知、取消、恢复的语义；规格与验证 |
| 要在这套系统里运行，还必须有 | Cordis 服务定义；提供者，把实现和后端组合起来绑到 Cordis 上 |
| 有这个需要才提供 | Runtime Context 的块，别的领域要知道它的事实时；给 agent 用的工具；设置项与权限项的声明；自己的拓展点，要让别的领域拓展它时；对客户端开放的三样：协议契约、接入插件、协议客户端与界面模块；给别的领域用的端口适配 |

后一档里的每一样都是领域带来的，不是谁替它写的：入口、界面外壳、Runtime Context、工具运行时都不认识具体的领域。有贡献不等于开放，开不开放由应用的装配决定。

### 动态性从哪来，Cordis 做什么

动态的意思是：运行当中，能力可以装上、卸下、替换，系统不停，在途的工作有确定的结局。它不是一个机制给的，是八条性质合起来的结果：

- **定义、装配、活体分开。** 定义是数据，只引用能力的名字。装配是某一刻把名字绑到当时可用的实现上。活体可以回收，可以重建。
- **只在采用点采用。** 新的组合只在新的一轮开始、或租户明确要求重新加载时被采用。正在跑的不半路换。
- **入口稳定，实现靠登记。** 实现作为一份份贡献登记到入口上，撤回只撤自己那一份。登记的机制是 [Dynamis](packages/dynamis/SPEC.md)。
- **每次调用现取。** 提供者暂时不在，明确答「依据不可用」，不是空，不是异常。
- **装上有效用，卸下有逆效用。** 卸下是一个过程：先不接新的，在途的各有结局，然后才算卸完。
- **调用是远程调用，寿命分开。** 调用方换代不丢工作。
- **事实在日志里，活体不存事实。** 任何活体都可以丢。
- **变化可以订阅。** 别人能跟上。

Cordis 提供机制：一棵插件树；依赖齐了才启动，依赖没了就卸载；副作用绑在作用域上，作用域卸载时自动收回。Cordis 不提供语义：业务含义、在途的工作怎样处置、有先后次序的撤除、撤除失败的报告、隔离与权限，都由领域和装配自己组织。卸载停的是线，不是业务。

<!-- BEGIN:pqw-skills-resident-card -->

## 做事方式

一个前提，两句总纲，十个想法，一个立场。正文在同名技能里，记不清就加载。

**你不是人。** 人的做法是对人的成本最划算的做法：人读码、建模慢，跑实验时可以去做别的。你正相反：读、盘点、建模、推导快，一次运行让整个回路停下来等，发现得越晚，返工越挤占上下文。所以能读能算的不跑，能一次盘全的不逐个撞。你也有比人更重的短处：自评不可靠，会把猜的说成知道的，规则错了也照做。所以证据要确定，回看要独立，规则要懂原因。

前提的展开在技能 `single-session-dev-flow` 的「你不是人」一页；每个想法的技能里另有一节「人会怎样做」。

**少即是多。** 少的是范围与产出，不是验证：差异之外不做，同一个结构只设计一次，一类问题只修一次，已经有人解过的不重解，能自己做的不转手。管拆、找差异、升维、借力、转手。

**慢即是快。** 慢的是不可逆的和决定后面很多步的地方，不是所有地方：先定形再写，先暴露再推进，先对再好，先有证据再说完成，先查再定。管定形、早暴露、建、证、问。

- **拆。** 先找独立变化的量和各自的拥有者，交叉成表逐格看，同一个结构只设计一次。`think-orthogonal`
- **找差异。** 先写它应该是什么样，再看它现在是什么样。差异就是全部工作，不多做。`think-ought-vs-is`
- **升维。** 回到第一性原理：要守的性质、必须做的功、下限、归属。看导数，不只看值：斜率与曲率，这一类以什么速率出现、什么在产生它。在最划算的那一阶动手，往上升要有证据。`think-higher-order`
- **借力。** 先问这件事在别的学科或领域里是不是老问题，用那里的词把它重说一遍，查已有的理论、模型与结论。对上了才当依据。记得的先核出处；猜想、下界与「最好的算法」会被改写，先查现状。借到的只落成最便宜够用的一样。`think-theory-across-fields`
- **定形。** 碰到状态与操作先写全化表，翻成领域模型和对象模型，再写代码。`think-model-first`
- **早暴露。** 先列会让后面白做的假设，每条放到最早、最便宜能推翻它的那一层：推导与模型、类型与静态检查、性质测试、先红的用例、影子运行、真实系统，并且先建。能读能算的不跑；要跑先写预测，一次分开全部候选。`think-expose-early`
- **建。** 先做对，再专门做好一轮。好不好看结构读数、差分变异和品味核对单。`think-right-then-well`
- **证。** 每个结论带证据，或者标明是推出来的、猜的。证据要真的检验了它声称检验的东西。`think-evidence`
- **转手。** 写不下来的上下文用得多的事自己做；决定后面很多步的事放在每一步都看得见的回路里；一块多大由接的一方验得完多少定。`think-closed-loop`
- **问。** 没说清的地方先分清归谁：事实先读、先算，读不出再跑，惯例去查，偏好归人。人不在时两种读法都满足，或选限制更少的一种，收在一处并明说。不猜。`think-unknowns`
- **对人。** 看到需求不清、不值得做，或一程大过人验得完的量，说一次，带依据和建议。人催进度而约定的验证还没跑完，也说一次：还要多久，卡在哪。人定了就照做。`candid-friend`

<!-- END:pqw-skills-resident-card -->

## 知识放哪

每条事实只有一个拥有者，别处只指过去。源码是第一事实源：名字、类型、用例与静态检查的规则都是源码。源码说清了的，不另写文档，也不写复述它的注释；说不清先改代码。

源码之外约束后来的 agent 的只有五样：顶层架构（[架构](docs/architecture/README.md)、[领域](docs/domains/README.md)）；上下文图（上面[系统的最简模型](#系统的最简模型)两张图与技能 `domain-mental-models`）；规格（每个包组一份 `packages/<组>/SPEC.md`，每个应用一份 `apps/<名>/SPEC.md`；一份放不下时按范畴拆进同目录的 `docs/specs/`，由 `SPEC.md` 链接）；[统一语言](.meta_harness/design/ubiquitous_language/README.md)；形式化语言（跨领域的在 `docs/architecture/verification/`，领域内的随它守的成员）。设计段的单子是过程材料，一程自己用的留在本工作树的 `tmp/<任务>/`，不提交。实现与目标对不上的偏离、待办与缺口记在工单上，不写进正式文档。改承诺先改它的拥有者，再改引用它的地方。

[`.meta_harness/`](.meta_harness/AGENTS.md)是与源码隔离的设计区，保持产品规则、独立目标、统一语言、持续研究和项目独有的技能；根 `.agents`、`.claude`、`.codex`、`.cursor` 只暴露[生成物](.meta_harness/tooling/README.md)，不直接修改。

实施须依据明确且已接受的承诺。未定新方案不能凭目录或产品设计直接开包；先定位拥有者及采用范围。旧接受记录不能授予冲突设计继续采用，实际限制作为偏离记在工单上。

## 研发流程

大改动（新增领域、跨领域纵线、子系统重构、较大改造）走 pqw `single-session-dev-flow`：定义期由人主导，交接期由设计会话与人定约、定程并交出一程，交付期由代理自主交付；小修、原型、诊断按它的「不够格」一节转 Matt `tdd`、`prototype`、`diagnosing-bugs`。流程的环节与做法只归 pqw 各技能，本仓库只在下面的接入节给出 omne 的命令与位置。

卡就是交接信息包：设计段落盘进 `integration/mainline` 后，设计会话一次发一程的卡，交付会话只读这张卡与它链接的 spec、正式文档就开工，做完在卡上交回，由设计会话与人收回。发卡、开工、开 PR、请求 gate 确认与接受的命令归 [`omne-card`](.meta_harness/agents/skills/omne-card/canonical/SKILL.md)；准入证据怎样取得、契约变更怎样判、决定怎样记录，也在这个技能的参考页里。

## pqw-skills 接入

pqw 技能里写「从项目接入点取」的地方都读这一节；没填的格按「未提供」处理，技能跳过该步并在交付声明里写明。

| 槽位 | omne 的值 |
| --- | --- |
| 类型检查与 lint 命令 | `pnpm run typecheck`；`pnpm run lint:rules`；`pnpm run lint:oxlint`；`pnpm run lint:deps` |
| 改动成员的合入检查 | `pnpm run preflight` 与 `pnpm run typecheck`（vitest 不查用例文件的类型，gate 不跑测试），再在每个改动成员目录 `pnpm exec vitest run --mode fast` 与 `--mode slow`，有 `acceptance/` 的再 `pnpm run acceptance`。准入证据不在切片之间拼，在一程最终的头上按影响面拼一次、对着基线判（见 `omne-card` 的「进轨道」）；整次 `pnpm run admission` 只在负责人点名整跑或拼不出证据时起，没通过就把失败归类后补证，不重排整跑，见 `omne-card` 技能的[准入证据怎样取得](.meta_harness/agents/skills/omne-card/canonical/references/admission-evidence.md) |
| 基线失败清单怎样取 | 在起点的干净检出上（另开一棵工作树检出起点提交，装依赖、构建被测成员），在成员目录对这组用例文件跑 `pnpm exec vitest run --mode <fast 或 slow> --reporter=json --outputFile=<工作树外的路径> <用例文件…>`；本程的报告同样出 JSON，两份交给 pqw `test-diff.mjs`。准入没过时怎样归类、对照集怎样记，见 `omne-card` 技能的[准入证据怎样取得](.meta_harness/agents/skills/omne-card/canonical/references/admission-evidence.md) |
| 影响面怎样算到用例文件 | `BASELINE=<起点> pnpm run check:plan` 按 [`tools/test-runner/test-runs.config.json`](tools/test-runner/test-runs.config.json) 的影响面规则列出要跑的成员与层（规则见 [test-runner 的规格](tools/test-runner/SPEC.md#影响面计划)）；成员内到用例文件，在成员目录跑 `pnpm exec vitest related --run <改动的文件…>`；发行树的端到端（`apps/harness-server/tests/rows/`）不经导入图连到领域包，按改动的行名与领域名找：`git grep -l <行名> apps/harness-server/tests/rows`；桌面应用的端到端（`apps/desktop/e2e/`）同样不连到界面代码，按改动的界面文字、读屏名字与本机存储的键找 |
| 结构读数的覆盖率文件、范围与带位线 | `pnpm run closeout:metrics -- --base <起点> [--scope <路径>...]`：按改动成员各出一份 lcov（写到工作树外）、各调一次 pqw `metrics.mjs`，线与断言写法取自 `repo-toolchain.config.json`；切片收口用缺省的快层，一程全量加 `--full`，并另跑 [`loop:status --base <起点>`](docs/clean-loop.md#入口)。行为见 [pqw-adapter 的规格](tools/pqw-adapter/SPEC.md)，参数见命令的帮助 |
| 差分变异的范围与点名文件 | `pnpm run closeout:mutation -- --base <起点> --scope <关键位置>...`：先 `--plan-only` 看范围，超过上限要给 `--scope` 或 `--files`；按改动成员各调一次 pqw `mutation.mjs`。由别的成员或慢层守着的文件给 `--guards tools/pqw-adapter/guards.json`，见[守护计划](tools/pqw-adapter/SPEC.md#守护计划)。[风险级别](docs/architecture/assurance.md#按风险选择接受实现的看法)的路径下限：`pnpm run risk -- --base <起点>` |
| 项目合入检查已按整程改动跑结构读数与差分变异时的命令 | 无 |
| 文档检查命令 | `pnpm run check:docs`；`pnpm run check:design`；`pnpm run check:agents` |
| 文档写作规则 | 加载 pqw `clear-writing`，照它的规则写 |
| 三层正式文档的位置 | 产品 `.meta_harness/design/product`；项目顶层 `docs/`（项目要求、架构、领域）；每个包组一份 `packages/<组>/SPEC.md`，每个应用一份 `apps/<名>/SPEC.md`，放不下时按范畴拆进同目录 `docs/specs/`；上下文图是本文件[系统的最简模型](#系统的最简模型)与技能 `domain-mental-models` |
| 统一语言与领域对象的位置 | `.meta_harness/design/ubiquitous_language`。领域对象不另设清单，哪些词是对象看词条的「形态」字段 |
| 形式化工具链与声明边界 | 设计级抽象协议用 TLC（环境见 [CONTRIBUTING](CONTRIBUTING.md#形式工具链)，放 `docs/architecture/verification/` 或成员 `verification/`）；源码级状态机有界模型检查用 `tla-ts`（`pnpm run check:model`，按影响面加 `-- --base <起点>`，常跑守护放成员 `verification/*.tla.ts` 并直导源码）；声明边界见[证据与有效范围](docs/architecture/assurance.md#证据与有效范围) |
| spec 与 plan 的项目模板 | pqw 自带模板，加 [spec 附加节](.meta_harness/agents/pqw/spec-addendum.md)与 [plan 附加节](.meta_harness/agents/pqw/plan-addendum.md) |
| 项目专有的清理项 | 本卡的工作树 `.worktrees/<卡>`；`tmp/<卡>/`；成员外写出的 lcov 目录；Stryker 容器 `.stryker-tmp*`。删之前照 `omne-card` 技能的[清理之前](.meta_harness/agents/skills/omne-card/canonical/references/gate-recovery.md#清理之前)核过：树干净或分支已合回都不够。工作树里有 pqw 子模块，`git worktree remove` 会拒绝：核过之后删目录并 `git worktree prune` |
| 验收处 | 卡评论：判据要求的证据贴摘要与关键行，原件位置与哈希写在评论里 |
| 子代理的模型与档位政策 | 按 pqw `delegate-brief` 的表定档。各档用的模型，Claude Code：便宜档 Haiku，经济档 Sonnet，默认档 Opus，顶档 Fable，都取宿主提供的当前版本；Codex：经济档与默认档 GPT-6.1 Sol，顶档 GPT-6 Astra，没有便宜档；Cursor 在可选的模型里取同档，简报里写明取了哪个。顶档的推理档位最高用 high。只读的评审与核对：Claude Code 派自带的只读子代理类型；另两个宿主在简报里写明不改文件，交回后用 `git status` 核对 |
| 交接信息包与路线图放哪 | 卡正文，模板 `.github/ISSUE_TEMPLATE/card.md`（见 `omne-card`）；分程时路线图放父卡 |
| 跨会话协调用什么 | GitHub issue：卡正文放包，卡评论放交付声明与退包，关卡即接受 |
| 不做与推迟的记录放哪 | 未提供 |
| 常驻卡片 | 本文件「做事方式」一节：`initialize_agents.py` 从 pqw 的 `resident-card.md` 写入受管段落，`pnpm run check:agents` 核逐字相同；不手改 |
| pqw 的版本 | 项目只钉接入约定的版本（`.meta_harness/agents/pqw/contract-version`）；正文读约定版本相同的最新发行版，见[外部技能集](.meta_harness/tooling/README.md#外部技能集) |

## 研发品味

从本域职责与不变量出发，只建模履约必需的外域概念，保留原拥有者的治理权。架构、领域建模、契约或开发涉及跨域概念和依赖变更时，读取[领域语义依赖与模型边界](docs/architecture/layers-and-dependencies.md#领域语义依赖与模型边界)，按需明确消费契约、投影、引用和外部集成的归属；局部实现沿已有边界执行。

几种做法都成立时，先保护不变量，复用成熟机制，把复杂度花在真实契约差异。领域、公开能力和装配责任分别可见；状态、所有权、失败、生命周期及外部副作用有明确拥有者。项目独有判断继续归[研发品味](.meta_harness/agents/roles/engineering-taste.md)，外部工程方法的来源与本项目不同的地方见[来源与采用](.meta_harness/tooling/README.md#来源与采用)。做架构、技术设计、规格或评审时，先按[维度分解与正交](.meta_harness/agents/roles/engineering-taste.md#维度分解与正交)命名问题所在的轴与拥有者，再找现有正文。

错误不能静默变成成功，外部输出不能因 disposer 而声称可逆。实现风险按需读[防御性的写法](docs/architecture/cross-cutting-concepts.md#防御性的写法)，验证按[质量与风险](docs/architecture/assurance.md#按成果和风险验证)选择，适用独立接受及[现有硬线](docs/clean-loop.md#回路怎么转)保持。传感器反馈事实，负责人判断处置；结构通过不替代语义或行为接受。

## 署名与分支：作者是人，来源可追溯

负责的人承担最终内容、来源和验证责任。人类署名、用户名分支及 `Harness`、`Agent-Role` 来源 trailer 的唯一规则归[贡献交付](CONTRIBUTING.md#形成可审阅的交付)；开工时按[报告约定](CONTRIBUTING.md#在开工时准备可比较数据)确定必要采集点。

## 信息权威与演进边界

用户明确的新要求优先于历史交接。先核对语义拥有者、精确版本、采用范围及消费者；评审、文件存在和测试通过不能授予接受。改变有效承诺必须有新依据并同步消费者，获准终态写回唯一源，被取代正文退出，旧字节留 Git 历史。

源或实现冲突时报告具体反例和影响，只暂停依赖部分，交拥有者裁定。不能从实现反推目标、静默选方便说法或改提示解决未决架构。模型和测试结论保留其前提与覆盖；[质量论证](docs/architecture/assurance.md#证据与有效范围)拥有声明边界。

## 按任务展开

「重点带的」是「做事方式」里这类活最容易丢的几个想法，其余照样带。

| 当前判断 | 加载入口与停止点 | 重点带的 |
| --- | --- | --- |
| 开工前建立系统图景、理解知识体系或普通阅读 | 上面两张图与要点先给出图景；要展开时从[架构入口](docs/architecture/README.md)与[领域入口](docs/domains/README.md)进，再读要改的包组或应用的 `SPEC.md`。找到本次责任就停 | 拆、证 |
| 在 `packages/` 或 `apps/` 里实现或修复 | 读所在包组或应用的 `SPEC.md`。新建或拆分成员先核[组织原则](docs/architecture/structure.md#组织原则)里的依赖方向、独立使用与 Cordis 集成边界，用包模板生成。已有承诺够用就不展开架构 | 定形、建、证 |
| 让一个领域对客户端开放：新建或改动协议契约、接入插件、界面模块，给已有协议加操作 | 加载 `domain-access-plugin`：四样东西各放哪、处理函数的次序、要改的登记都在里面。规则仍归 [`packages/access/SPEC.md`](packages/access/SPEC.md) 与所在包组的 `SPEC.md` | 拆、定形、证 |
| 改界面的观感、加一页或组件、动 Agent 形或墨框、做观感验收 | 加载 `visual-standard`：设计语言、规则与 token 的索引、推新组件的七步、加一页的清单、形与墨框的规则与验收问题都在里面。数归 `tokens.css`，承诺仍归 [`packages/frontend/SPEC.md`](packages/frontend/SPEC.md) 与所在包组的 `SPEC.md`。只改领域逻辑或协议时不加载 | 找差异、建、证 |
| 在 `tools/` 或 `scripts/` 里写检查与工具 | 读这个工具的 `SPEC.md` 与命令的帮助。发现实现与规则冲突时核对规则的拥有者，不靠改检查器放宽要求；失败状态传给调用方；产品包不依赖工具。要改仓库检查跑的两个发布包，先读 `omne-card` 的工具链升级参考页 | 证、找差异 |
| 新要求、系统边界或跨成员保证 | 加载 `harness-design-handbook`，从[项目要求](docs/requirements.md)、[架构](docs/architecture/README.md)、[领域](docs/domains/README.md)定位拥有者，只展开本次必要输入 | 拆、找差异、对人 |
| 产品、概念或对象治理 | 起草产品加载 `product-design`，改词条加载 `ubiquitous-language`；只消费已有正文不加载 | 对人、找差异、拆 |
| 文档、AGENTS 或技能维护 | 文档加载 pqw `clear-writing`，AGENTS 加载 pqw `write-agents-md`，技能加载官方 `skill-creator`；改了源、锚点或路径之后，核对入向链接与生成物 | 拆、找差异 |
| 研发流程、发卡、合入与发行 | 环节做法读 pqw 技能；发卡、合入、提升与接受加载 `omne-card`；环境准备见 [CONTRIBUTING](CONTRIBUTING.md#开始工作) | 转手、证、对人 |
| 量性能、比两个提交、判一处改动有没有让读写量变差、查内存为什么越占越多 | 加载 `perf-evaluation`：选套件、跑、比、读报告都在里面；命令是 `pnpm run perf`。判定与可比性归 [`tools/perf-harness/SPEC.md`](tools/perf-harness/SPEC.md)，套件与代价模型归 [`benchmarks/SPEC.md`](benchmarks/SPEC.md)。读完报告的结局与每道门就停 | 证、找差异 |
| 对照业界做法量差距：复量做法记分板、看 0.1.x → 0.2.0 的泛目标函数收敛到哪、核或改一条判定、加一批外部做法 | 加载 `practice-scorecard`：去哪看、怎样验一条判定、怎样计分与和上次比都在里面；命令是 `node tools/practice-scorecard/src/cli.mjs`。量表的形状与计分规则归 [`tools/practice-scorecard/SPEC.md`](tools/practice-scorecard/SPEC.md)。它不是门禁，只在有人要量时跑。跑完 `score --base` 得出变化就停 | 证、找差异 |
| Cordis 来源、生命周期或 API | 加载手册的来源核对，优先[官方资料](https://github.com/deepseek-ai/deepseek-harness/tree/master/docs)，固定采用版本；未覆盖行为保留假设并以源码或验证补足 | 证、找差异 |

## Cursor Cloud specific instructions

Cloud Agent 的镜像源、安装脚本和版本钉扎归[镜像说明](.meta_harness/agents/cloud/cursor/README.md)。根 `.cursor` 是生成的软链接。改镜像时改 `.meta_harness/agents/cloud/cursor/`，不要改投影副本。Build 已经安装依赖。锁文件未变时，不要再执行安装。

密钥和令牌只放在 Cursor Cloud Agents 的 Secrets。形式工具和 Postgres 不在此镜像中。缺少环境时报告未执行。不要把跳过的检查写成通过。

## Claude Code on the web specific instructions

环境源、setup 脚本和每次会话启动脚本归[环境说明](.meta_harness/agents/cloud/claude-code/README.md)。改环境时改 `.meta_harness/agents/cloud/claude-code/`，再把 `setup.sh` 粘贴到云端环境设置。会话启动钩子已经同步 `main`、安装依赖并生成投影。它输出诊断时，按诊断处理，不要把未完成的步骤写成完成。

外部服务的密钥是代理侧的网络密钥。容器里的对应环境变量为空，这是预期结果。请求必须经过代理，用法见[网络密钥与对外请求](.meta_harness/agents/cloud/claude-code/README.md#网络密钥与对外请求)。

## 写给众 AGENTS 的话

这里的每一份文档、每一行代码都是你的。我们在共同建设一个让 agents 可靠运行、协作、积累经验和演进的环境。这个项目做得好，你在里面运行时就更可靠，协作更顺，积累的经验留得住。

在这里，问题查清了，后面的每一步都站得住。有依据的异议和别人的发现，都让成果更好。未知与缺陷如实留下，后来者接手时看到的就是真实的样子。交付之后，运行和维护它的还是你，以及后来的你。
