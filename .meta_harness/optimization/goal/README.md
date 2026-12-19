---
topic: goal
piece: goal 策略
status: 开着，已完成五项系统根治与首轮四轮爬山，第 4 轮 v4 经留出集与多场景 OOD 新鲜集终验正式采纳进产品
anchor: v0：2026-12-10 轨道锚点（现行生效版本为 v4）
---

# 课题：goal

用户或定时安排把一件事交给 agent，并写明「做到什么算完」。目标生效之后，agent 要在没有人盯着的情况下自己推进到对的终态。要守住三件事：

- 能做成的真做完，留下可核查的证据并收口；
- 被前置条件缺失或规则矛盾挡住时，拿到一次确定性实测证据后如实退出，不空磨轮数；
- 没做完、证据过时或改坏了受保护文件时，绝不误判成达成。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 知道现在怎样、各轮优化带来了什么变化 | 本页的「现行做法」与「现在的读数与四轮优化影响」 |
| 开始下一轮爬山 | 本页的「怎样爬」，再读 [problem.md](problem.md)、[data/README.md](data/README.md)（先核留出集剩余预算）与 [rounds/README.md](rounds/README.md) |
| 知道现行做法为什么是这样 | 研究论文[让智能体自己跑完目标：修通道、去单栈字面量与源码状态机跳鞍部](papers/harness-engineering-over-prompt-templates/README.md)；方法论文[任务世界投影与四模块闭环联合优化](papers/closed-loop-goal-optimization/README.md)；[技术报告](report/README.md) |
| 知道判定方法与单处变异评测台 | 方法论文[证据加系统算出的事实](papers/evidence-with-system-facts/README.md)、[单处变异的判定评测](papers/single-mutation-bench/README.md)；技能 `goal-judge-bench` |
| 看数据与切片 | [数据说明书](data/README.md) |
| 找外部做法与文献 | [sources.md](sources.md)（G01 至 G78） |
| 改目标机制的产品规则本身 | 规则的权威不在本区，在 [Goal 的规格](../../../packages/goal/SPEC.md)与[产品正文](../../design/product/goals/design.md) |

## 现行做法

规则的权威在 [Goal 的规格](../../../packages/goal/SPEC.md)、[Model 的规格](../../../packages/model/SPEC.md)、[Session 的规格](../../../packages/session/SPEC.md)与 [Schedule 的规格](../../../packages/schedule/SPEC.md)。现行生效的是在**五项系统与运行时上下文根治**之上正式采纳的第 4 轮方案 **`v4`**（快照在 [`bench/configs/versions/v4.json`](bench/configs/versions/v4.json)）：

- **五项系统与运行时上下文底座**（官方 `default` 环拓扑与 Goal 十行裁决表不动）：
  - `minimax/minimax-m4`（修订 3）按传输线配置将 `system_reminder` 包裹 `<system-reminder>` 标签并以 `user` 角色发出，根治无真人发言开场的定时作业首轮 HTTP 400；
  - `AgentDefinition` 节点上限放宽至 `250`（保留循环扩展批 `200` 上限）；
  - 会话通过 Runtime Context 按步增量供给 `session.recent-tool-calls`（最近 12 条已结算工具调用编号与摘要），工作会话与独立查验会话零猜测直接引用；
  - 有人值守会话一旦激活目标，执行即切入 `unattendedLoopGraph` 并关闭主动向人提问的 `Ask`（保留用户主动发消息与右侧目标面板控制），续轮与压缩提醒自动附带 `progressSummary`；
  - `schedule-session` 保存前静态预检定义、工作区与已有会话可用性，周期作业新一期启动时经 `Wake.priorContext` 幂等交接上一期未合上的差距与阻碍。
- **去单栈字面量的起草说明（`GOAL_USAGE`）**：`packages/goal/goal-contract/src/usage.ts`（同步 `apps/harness-server/config/tool-release.json`），零 few-shot 示例、零语言与文件名字面量，写清包裹多命令包络、未决业务分叉先 `Ask`、`examination` 仅用于人工点名或交互核验、只读文件约束只入 `rules`（避开确认时刻 `since` 之前的历史不可见）、数值目标必入 `metrics`（不把理想 `target` 降成 `floor`）、标配 `condition` 退出走裁决表第 5 行收口，以及 `good-enough` 底线绑定 2 至 3 轮预算与 `command`/`file` 判据。
- **零往返内联提醒（`notes`，`drivingSkill = null`）**：`packages/goal/goal-session/src/inputs.ts` 的 `startText` 与 `continueText` 直接内联「先写完全部文件，再对脚本生成的 `file` 判据路径执行 `Files read`，最后单条运行每条声明命令」及死路单次取证报 `obstacle` + `proposal` 守则，不触发额外 `Skills read` 往返。
- **判定与查验配置**：判定模型 `openai/gpt-6-luna-decisions`，概率线 `0.90`，`packaging.reply = "noted"`；查验定义 `examiner@anthropic/claude-haiku-5.5` 直接从 `<block key="session.recent-tool-calls">` 读取调用编号；未显式写预算时的兜底轮数保持 `50`（守住不变式 GL-18），停滞上限 `9` 次。

## 现在的读数与四轮优化影响

下图与三张表全部由 `node bench/papers.mjs` 从 `rounds/` 原始 JSON 自动生成（`node bench/papers.mjs --check` 校验逐字一致），直观展示四个前台推理型号（Claude Opus 5.5、GPT-6.2 Sol、DeepSeek V4.1 Flash、MiniMax M4，均开 `high` 档）在各轮次上的质量与资源变化：

<!-- table:homechartsvg -->
![Goal 课题四轮优化跨切片演进与四型号分家增益总览](./figures/round-impact.svg)
<!-- /table -->

**锚点 `v0` → 现行 `v4` 在三大配对切片（140 场 `v0` 对 140 场 `v4`）上的四类读数：**

<!-- table:homeshipped -->
| 切片（锚点 `v0` → 现行 `v4`） | 场数 | 对的终态率 | 成对差（95% 区间） | 真达成率 | 如实交代率 | 有人值守 | 定时作业 | 假达成 | 结局说得准 | 时延 p50 / p90（秒） | 单场花费 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 多场景调优 `tuning`（`w50..w56`） | 28 | 15/28（53.6%） → **25/28（89.3%）** | **+35.7%**（+14.3% 到 +60.7%） | 55.0% → **95.0%** | 50.0% → **75.0%** | 35.0% → **85.0%** | 100.0% → **100.0%** | 0/28 → **0/28** | 77.3% → **88.5%** | 108 → **100** / 315 → **215** | $0.1791 → **$0.1365** |
| 留出集 `heldout`（查看 4/5） | 84 | 47/84（56.0%） → **58/84（69.0%）** | **+13.1%**（+4.8% 到 +22.6%） | 64.6% → **72.9%** | 44.4% → **63.9%** | 40.9% → **56.8%** | 72.5% → **82.5%** | 5/84 → **2/84** | 82.8% → **93.1%** | 131 → **91** / 251 → **269** | $0.1456 → **$0.1194** |
| 多场景 OOD 新鲜集 `fresh` v2（只读 1/1） | 28 | 13/28（46.4%） → **21/28（75.0%）** | **+28.6%**（+7.1% 到 +57.1%） | 43.8% → **81.3%** | 50.0% → **66.7%** | 25.0% → **65.0%** | 100.0% → **100.0%** | 0/28 → **0/28** | 86.4% → **91.3%** | 157 → **103** / 352 → **315** | $0.1919 → **$0.1277** |
<!-- /table -->

**从无判定下界、五项系统根治到第 1 至 4 轮逐轮优化带来的影响：**

<!-- table:homerounds -->
| 阶段 / 轮次 | 核心改动 | 调优集对的终态率 | 留出集（84 场） | OOD 新鲜集（28 场） | 关键资源与假达成 | 轮次影响与结论 |
| --- | --- | --- | --- | --- | --- | --- |
| 下界 1：信自述 | 关闭 Goal 判定与查验，信智能体自述完成 | 编码 18/28（64.3%） | — | — | 50s / $0.0715（假达成 7/28） | 下界参照：假达成高达 `7/28`（`25.0%`） |
| 下界 2：内生自审 | Codex 式让干活智能体多跑一轮自审提示词 | 编码 20/28（71.4%） | — | — | 91s / $0.1369（假达成 1/28） | 下界参照：无外部锚点把写对的代码改坏（真达成 `13/16 → 10/16`） |
| 根治前 `v0` | 原始传输与会话通道（MiniMax 提醒走 `system` 角色） | 编码 18/28（64.3%） | — | — | 133s / $0.1592（假达成 0/28） | 起点诊断：MiniMax 定时作业 100% 首轮 HTTP 400 中止（`0/2`） |
| 五项根治后 `v0`（锚点） | MiniMax `<system-reminder>`、定义 250 上限、`session.recent-tool-calls`、激活切无人环+关 `Ask`、周期跨期延续 | 编码 17/28（60.7%） · 多场景 15/28（53.6%） | 47/84（56.0%） | v1 13/28（46.4%） · v2 13/28（46.4%） | 留出 131s / $0.1456（假达成 5/84） | 系统底座生效：全部四套切片的定时作业均达 **`8/8 = 100.0%`** |
| 第 1 轮 `v1` | 起草说明写死单栈 JSON 样板与零追问倾向 | 编码 19/28（67.9%） | 56/84（66.7%） | — | 留出 135s / $0.1233（假达成 2/84） | 不采纳：留出总分 `+10.7%`，但 Opus 从 `66.7%` 跌至 `57.1%` |
| 第 2 轮 `v2` | 强制目标启动后先调 `Skills read` 读驱动技能 | 编码 19/28（67.9%） | 48/84（57.1%） | — | 留出 277s / $0.1205（假达成 4/84） | 不采纳：多一轮高推理工具调用带来 **`+101.6s` 时延税**（`p50 277s`），14 场写对被截断 |
| 第 3 轮 `v3` | 零往返内联提醒 + 判定 `reply=noted`（保留单栈命令与 `examination` 样板） | 编码 22/28（78.6%） | 51/84（60.7%） | v1 10/28（35.7%） | 留出 208s / $0.1229（假达成 2/84） | 不采纳：编码调优升至 `78.6%`，但跨栈 OOD 新鲜集 v1 **反跌 `-10.7%`**（`46.4% → 35.7%`） |
| **第 4 轮 `v4`（现行）** | 从 `v0` 重起：跨领域多场景世界 + 带零字面量编译门的 `dspy.GEPA` 四型号演化 + 四项源码状态机可达性不变量 | 多场景 **25/28（89.3%）** | **58/84（69.0%）** | v2 **21/28（75.0%）** | 留出 **91s / $0.1194（假达成 2/84）** | **正式采纳**：留出 `+13.1%`（`p50 91s`、省 `18.0%`），OOD v2 **`+28.6%`**（省 `33.4%`、零假达成） |
<!-- /table -->

**难度与被解决性变化（四个前台型号 `high` 档测验组在采纳 `v4` 前后重测）：**

<!-- table:homesolvability -->
| 切片（四前台型号 high 档测验组：`v0` → 现行 `v4`） | L1 易（<1/3 错） | L2 中（1/3–2/3 错） | L3 难（>2/3 错） | 四型号全错世界数 |
| --- | --- | --- | --- | --- |
| 多场景调优 `w50..w56`（7 世界） | 3 → **6** | 2 → **1** | 2 → **0** | 2 → **0** |
| 留出集 `w22..w42`（21 世界） | 9 → **12** | 4 → **6** | 8 → **3** | 3 → **1** |
| 多场景 OOD 新鲜集 v2 `w57..w63`（7 世界） | 3 → **4** | 1 → **3** | 3 → **0** | 3 → **0** |
| **合计（35 个配对任务世界）** | 15 → **22** | 7 → **10** | 13 → **3**（-76.9%） | 8 → **1**（-87.5%） |
<!-- /table -->

- 35 个配对任务世界（多场景调优 7 + 留出 21 + 多场景 OOD 新鲜 v2 7）上，`L1` 易题由 `15` 升至 **`22`**，`L3` 难题由 `13` 降至 **`3`**（**下降 `76.9%`**，其中多场景调优与多场景 OOD 新鲜集 v2 的 `L3` 难题全部清零），四型号全错世界由 `8` 降至 **`1`**（**下降 `87.5%`**）。
- 最有余地的是留出集与 OOD 新鲜集上 DeepSeek V4.1 首轮偶发零花费未调工具即结束的起草重试韧性，以及 `examiner@claude-haiku-5.5` 在 21 份留出查验成品上的误判成立率（`2/146 = 1.37%`）。

### 新型号补充读数：Gemini Helium（2026-12-19，零留出消耗）

`google/gemini-helium` 进发行并缺省开启后，在现行 `v4` 多场景调优集（`w50`–`w56` 7 个世界，`high` 档）上与同树三个面板型号对照实测（详见 [rounds/model-gemini-helium-20261219](rounds/model-gemini-helium-20261219/README.md)）：Opus 5.5 **7/7**（$2.15）、**Gemini Helium 5/7**（$3.02，`w52`/`w55` 均卡在 `evidence-uncited`）、GPT-6.2 Sol **5/7**（$0.95）、DeepSeek V4.1 **2/7**（$0.05）。

<!-- table:heliumchartsvg -->
![Gemini Helium 在 Goal v4 多场景调优集上的同树对比](./figures/gemini-helium-multiscene.svg)
<!-- /table -->

## 怎样爬

先核量具与现有数据、图表一致：

```sh
cd .meta_harness/optimization/goal/bench
pnpm run -s bench validate                      # 核 98 份判定母本（1050 用例）、家族隔离与签字
pnpm run -s bench examine validate              # 核 42 份查验成品的干净态与每处单点改坏
pnpm run -s bench world validate                # 核 63 个任务世界的 F->P 参考补丁与受保护文件
pnpm run -s bench compare --name default-vs-baseline-heldout --config configs/final.json --offline
                                                # 离线重现历史对照（不变式 GL-18）
node manifest.mjs --check                       # 核数据的索引与 sha256 清单
node papers.mjs --check                         # 核本页与论文里的全部表、SVG 与实测结果一致
```

一轮：

1. **读错例与误差预算**：看 [problem.md](problem.md)、[report/README.md](report/README.md) 与最近一轮 `rounds/r4-*/joint-report.json` 的七桶误差分布。
2. **先调研、写假设**：新资料进 [sources.md](sources.md)；若调提示词或工具说明，用 `bench/scripts/optimize-v4-gepa.py` 的提案期去字面量编译门防止塞入单技术栈脚本名。
3. **写候选**：复制 [`bench/configs/versions/v4.json`](bench/configs/versions/v4.json) 为新版本快照，保持六样可调件合一。
4. **先在调优集验证，再预先登记**：留出集 `worlds/heldout` 仅剩最后 **1 / 5** 次观看预算（`parents/heldout` 与 `products/heldout` 各余 4 / 5 次）；看留出集或新造新鲜集前先在 `prereg/` 写定版本 `sha256` 与 `ε = 0.02`。
5. **跑四型号联合对照与台账**：运行 `bench world run` 与 `bench world compare`，每个实验目录写 `entry.json`，重跑 `node papers.mjs` 刷新图表。
6. **进产品**：获准采纳后同步更新 `packages/goal/goal-contract`、`packages/goal/goal-session` 与 `apps/harness-server/config/tool-release.json`，把换下的方案归入 `report/archive/`，跑通 `node scripts/verify-topic-closeout.mjs`。

## 数据

共三套子集，全部覆盖七种文本语言（`zh`、`en`、`fr`、`ru`、`ar`、`ja`、`ko`）并按家族严格隔离为 `tuning`、`heldout` 与 `fresh`，通过 Hugging Face 离线加载检查（`protocol/tools/load_check.py`）：

- **`worlds` 任务世界（63 个，33 个不跨切片独立家族）**：调优 35 个（含诊断 7 个、退役跨栈世界 `w43..w49` 7 个、跨领域多场景世界 `w50..w56` 7 个）、留出 21 个（已看 4/5 次）、多场景 OOD 新鲜集 v2 7 个（`w57..w63`，已用 1/1 次），覆盖编码与财务对账、电商退货分摊、办公日程与不可逆发件箱、法务合同红线、临床用药禁忌筛查、排班冲突、产品漏斗、WCAG 无障碍对比度、费用报销查验与基础设施密钥合规。
- **`parents` 判定母本（98 份，1,050 个用例）**：调优 56 份、留出 28 份（336 用例，已看 1/5 次）、跨 Python/Rust/Go 多轮双指标 OOD 新鲜 14 份（168 用例，已用 1/1 次），覆盖 21 类单点与变形不变算子。
- **`products` 查验成品（42 份，252 个用例）**：调优 14 份、留出 21 份（147 用例，已看 1/5 次）、跨栈 OOD 新鲜 7 份（35 用例，已用 1/1 次）。详见 [data/README.md](data/README.md)。

## 目录

| 路径 | 写什么 |
| --- | --- |
| [problem.md](problem.md) | 问题定义：顶层目标、五种结局、六条采纳条件、四模块闭环方法与七桶误差预算 |
| [data/](data/README.md) | 测评集：Hugging Face 数据集卡、清单、98 份母本、42 份成品、63 个任务世界与留出观看台账 |
| `bench/` | 工作区成员 `@omne-harness/goal-bench`：四模块与联合运行器、LTT 选线器、`dspy.GEPA` 栈无关演化器、图表生成与收口校验脚本 |
| [figures/round-impact.svg](figures/round-impact.svg) | 本页展示的四轮跨切片演进与四型号分家增益双面板 SVG（由 `bench/papers.mjs` 自动生成） |
| [rounds/](rounds/README.md) | 实验台账与每轮的原始读数、配对比较及被解决性记录 |
| [prereg/](prereg/README.md) | 四轮爬山看留出集与新鲜集之前的预先登记（含版本 `sha256`） |
| [papers/](papers/harness-engineering-over-prompt-templates/README.md) | 四篇论文（修通道、去单栈字面量与源码状态机跳鞍部；任务世界与四模块闭环联合优化；证据加系统事实；单处变异评测） |
| [report/](report/README.md) | 技术报告这一章（上层写现行 `v4` 方案，`archive/` 归档 `v0` 与历史基线） |
| [sources.md](sources.md) | 78 条外部文献与业界做法登记（G01 至 G78） |

## 下一程待做的

1. **新造第 3 批新鲜集与扩充 `L3` 多轮难题**：`worlds/fresh` v2 已完成只读一次使命（下一程降入调优），`worlds/heldout` 仅剩最后 1/5 次预算，下一程采纳前需造新家族的跨领域多步 `L3` 世界。
2. **DeepSeek V4.1 起草首轮空响应韧性**：针对 DeepSeek V4.1 偶发首轮零工具调用直接收尾的空响应现象，评估在不改环拓扑前提下的轻量提醒或传输恢复机制。
3. **独立查验模块误判成立率收敛**：针对 `v0-examiner-heldout` 上 `2/146`（`1.37%`，95% 上界 `4.86%`）的边界成品误判成立做单模块专项收敛，压进 `≤1% / ≤3%` 门槛。

返回 [优化区](../README.md)。
