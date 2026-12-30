# Harness 组件的持续优化

这里存长期优化 harness 组件要继续用的东西，按课题放：每个课题一个目录，课题的测评集、评测脚本、轮次记录、来源、方法论文与技术报告的那一章都在里面。负责人定的规矩与路线在 [#2222](https://github.com/nemori-ai/omne-harness-lite/issues/2222)。

## 调什么，不调什么

模型的权重和两个官方环（`default`、`live`）的拓扑不动。在这副骨架里长期调七样，本区把它们合称**可调件**：

| 可调件 | 归谁 |
| --- | --- |
| Agent 定义 | 发行带的官方 [Agent 定义](../design/ubiquitous_language/terms/capabilities-and-composition.md#ul-agent-definition--agent-定义--agent-definition) |
| 工具 | Tool 组与各官方工具 |
| Skill | skills 组与官方 Skill |
| goal 策略 | goal 组的[目标判定](../design/ubiquitous_language/terms/agent-runtime-loop.md#ul-goal-judgment--目标判定--goal-judgment)与[目标查验](../design/ubiquitous_language/terms/agent-runtime-loop.md#ul-goal-examination--目标查验--goal-examination)，`Goal` 工具的用法说明，目标下干活用的 Skill |
| compaction 策略 | Context 组定什么时候压，压缩服务的提供者定怎样压 |
| live 挂断策略 | agent 组的 `live` 环，model 组传输的分段与静默 |
| live 委托策略 | agent 组的 `live` 环与开场交代，loop-extension 的 `live.before_open`，model 组传输往通话里写入的时序 |

前三样是[官方件](../design/ubiquitous_language/terms/circulation-and-entitlement.md#ul-official-asset--官方件--official-asset)，即出厂层的资产；后四样是成员代码里的策略。

「可调件」「课题」「被解决性」这些词说的是我们怎样调这个系统，不是系统里的概念，所以只在本区用，不进统一语言。

## 课题

| 课题 | 可调件 | 状态 |
| --- | --- | --- |
| [live 挂断](live-hangup/README.md) | live 挂断策略 | 开着，已完成十六轮单课题爬山与五轮双课题联合爬山：全库扩至 17 套 1,015 通（新增 180 通十语种高难与欲挂又止对抗集及 40 通 L3 难题），联合定稿 `jr05` 经 `j10hold(1/5)` 与 `j10fresh(1/1)` 终验及负责人拍板已采纳进产品 |
| [live 委托](live-delegation/README.md) | live 委托策略 | 开着，已完成单课题五轮爬山与 `live-delegation × live-hangup` 五轮双课题联合爬山（`$194.12 / $300.00`）：联合定稿 `jr05` 经 `holdout(2/5)` 终验（准确率 `93.8%`，中位时延 `1,132 ms` / 均值 `-1,098 ms`）已采纳进产品，联合评测器与方法论文齐备 |
| [compaction](compaction/README.md) | compaction 策略 | 开着，现行版本 2026-12-24 更新并重新量过：真实模型长会话 10 次压缩、0 次摘要调用，按生产配置答题与改之前分不出高低，真实长会话答对 95.8%（[读数](compaction/rounds/readings-20261224-production/README.md)）。此前已完成 `r02` 百万窗口 + `Sessions` 查回七轮爬山（封存留出 `96.25%`）及 `r03` 系统性升级：确立单会话 `K ≥ 10` 无损目标、三墙率失真安全上限 $K_{\max}$ 模型与内核 `Session` 领域服务自适应 Handoff 无限流机制，钉扎 Dataset v3（`f2fbdd3899`，1,350 条，新增 24 条经零泄漏脱敏与同工作线家族隔离的本机 Claude Code `1.01M`–`12.65M` token 多次压缩与跨会话接续轨迹，单题最高 18–39 轮真实链式压缩） |
| [goal](goal/README.md) | goal 策略：起草说明、驱动 Skill、续轮提醒、判定配置、查验配置、策略参数 | 开着，已完成五项系统根治与首轮四轮爬山：七语种 63 个多场景任务世界、98 份母本与 42 份成品、四模块与联合量具、新研究论文与技术报告齐备，第 4 轮多场景 + `dspy.GEPA` 方案 `v4` 已通过留出集与新 OOD 新鲜集终验进产品 |
| [official-tools-use](official-tools-use/README.md) | 工具：名字与用途、菜单与签名、help、出错与未知/部分结果回执、同构 `params.anyOf` 类型契约、常驻与发现、组合与推理档位单调性 | 开着，已完成首轮八轮爬山与四次独立 `opus` 反过拟合盲审（`0 OVERFIT`）：七语种 2,546 条数据（`229ddf96a3`）、26 个官方工具确定性量具、5 幅全切面图表、两篇方法论文与技术报告齐备，锁定版本 `v8` 已通过封存留出集（View `2/5`）与全新七语种多轮 OOD 新鲜集（View `1/1`）全五档推理盲测终验；2026-12-27 加「工具之间怎样挑」一轮，`Web` 与 `Shell` 的说明各加一句 |
| [browser-use](browser-use/README.md) | 工具（`Browser`）、观察与驱动策略（含执行环境原生零拷贝 Rust 算子 Port 与 Decisions API 窄端口）、配套官方 `browser-use` Skill（与 `official-tools-use` 及 `Code`/`Shell`/`Web` 联动） | 开着。`r01`–`r15` 已进产品；2026-12-24 审计（r16）换掉了外部榜的量具、撤掉了版本不对的公开对照，完整榜单还没有在产品上跑过 |
| [computer-use](computer-use/README.md) | 工具（`Computer`）、执行环境的图形界面设施与它的策略、官方技能 `computer-use` | 立起来了，第一轮没有跑：问题定义、量具与七个子集 2,458 条数据齐备；产品还没建，没有读数 |
| [history-search](history-search/README.md) | 工具：`Sessions` 的 `search`，与人的搜索页共用的检索和补词 | 开着，已完成三轮：没看过的 1,323 题、二十种语言，前十命中从 64.2% 到 77.2%，打开「按意思找」90.1%；四批 4,309 题钉在私有仓库；会不会拖慢 agent 干活还没量准 |
| [deep-research](deep-research/README.md) | 官方调研 Plugin：两份 Skill、工作流、Agent 定义、命令 | 开着，第 2 轮进行中 |

别的可调件开不开课题、什么时候开，由负责人定。

## 怎样读

| 你要做什么 | 读什么 |
| --- | --- |
| 接手一个课题 | [AGENTS.md](AGENTS.md)，再读那个课题的 README，照它的阅读地图只读这次要的文件；不读别的课题的目录 |
| 只想知道系统现在用的是什么 | 各课题的 README 与 `report/README.md`（技术报告的上层）；不读 `report/archive/` |
| 开一个新课题 | 先问负责人；同意后照[课题的模板](.templates/topic/README.md)建目录 |
| 改这套机制本身 | [protocol/](protocol/README.md)：本机制的方法论文与它的[来源](protocol/sources.md) |

## 目录

```text
optimization/
├── AGENTS.md            进本区先读：规矩与读法
├── README.md            本页
├── protocol/            本机制自己：优化协议（它的方法论文）、来源、跨课题的工具
├── .templates/topic/    课题的模板，形状与课题目录相同
├── live-hangup/         一个课题一个目录
│   ├── README.md        课题的入口、阅读地图与怎样爬
│   ├── problem.md       问题定义
│   ├── sources.md       课题的来源登记
│   ├── data/            测评集：数据集卡、清单、条目（待迁到数据仓库；新课题只放 data-pin.json）
│   ├── bench/           评测脚本
│   ├── rounds/          台账与每轮的结果
│   ├── prereg/          预先登记
│   ├── papers/          方法论文，一个方法一篇
│   └── report/          技术报告的这一章；archive/ 归档换下的方法
├── compaction/          形状同上；数据钉在 `data-pin.json`，含 `bench/`、`papers/`、`prereg/`、`report/` 与 `rounds/`
├── goal/                形状同上；`bench/` 是工作区成员 `@omne-harness/goal-bench`
├── official-tools-use/  形状同上；数据钉在 `data-pin.json`，含 `bench/`、`figures/`、`papers/`、`prereg/`、`report/` 与 `rounds/`
├── browser-use/         形状同上；数据钉在 `data-pin.json`，含 `strategy.md`、`bench/`、`figures/`、`papers/`、`prereg/`、`report/` 与 `rounds/`
├── computer-use/        形状同上；数据钉在 `data-pin.json`；`bench/` 是工作区成员 `@omne-harness/computer-bench`
└── history-search/      形状同上；数据钉在 `data-pin.json`，含 `bench/`、`papers/`、`prereg/`、`report/` 与 `rounds/`
```

课题的目录在有了第一份真实内容时再建，不先建空目录。

整份技术报告是各课题那一章拼起来的视图，不另存一份。讲各课题合起来的全系统一章，等有了第二个课题再放在本区的根上。

返回 [Meta Harness](../README.md)。
