# 技术报告：goal

技术报告这一章的上层，只写本课题当前在产品中生效的方案、已落地的系统根治与实测读数。

## 现在用的是什么

产品当前生效的可调件配置保持锚点 **`v0`**（快照 `bench/configs/versions/v0.json`），运行在**已完成五项系统与上下文工程根治**（[#2222](https://github.com/nemori-ai/omne-harness-lite/issues/2222)）的发行装配之上。三轮可调件候选（`v1 -> v2 -> v3`）在调优集上将对的终态率从 `60.7%` 推高至 `78.6%`、在留出集上将对的终态率推高 `+10.7%`（`v1`）/ `+4.8%`（`v3`）并把结局说得准推高至 `92.2%`，但因触发四型号非劣护栏并在真正分布外（OOD）新鲜集上检出对 Node.js 命令示例模板的过拟合（`v0` OOD `46.4%` vs `v3` `35.7%`），严格照六道采纳门保持产品 `v0` 简洁通用提示词不覆盖：

| 可调件 | 当前产品生效方案（`v0` + 五项系统根治） | 评测与出处 |
| --- | --- | --- |
| 起草说明（`usage`） | `packages/goal/goal-contract/src/usage.ts` 现行 `GOAL_USAGE`：通用自然语言说明七节目标结构、`rerun`/`examination` 边界与独立单条运行声明命令规则，不硬编码特定语言测试命令模板以保护跨技术栈 OOD 泛化 | `bench world draft`、四型号留出集与 OOD 新鲜集对照；方法见[任务世界投影与四模块闭环联合优化](../papers/closed-loop-goal-optimization/README.md) |
| 驱动 Skill（`drivingSkill`） | 缺省不强制额外 `Skills read` 往返（第 2 轮实测暴露强制 `Skills read` 增加 `+100.7s` 中位墙钟时延）；官方 `AgentDefinition` 节点上限已放宽至 `250`，支持常驻指导平滑挂载 | 第 2 轮单轴消融与留出集时延对照 |
| 启动与续轮提醒（`notes` + 系统进展摘要） | `goal-session` 启动与续轮提醒自动附带 `progressSummary`（`criteria k/N holding`、`metrics m/M at target`、`open now G (best so far: B)`、`round r/L` 及缺证据时的独立单条命令提示），会话作用域同时经 `session.recent-tool-calls` 块供给最近 12 条可引用 `callId` | 切片 03/04 架构根治与四型号联合评测 |
| 判定配置（`judge`） | 方法见[证据加系统算出的事实](../papers/evidence-with-system-facts/README.md)；模型 `openai/gpt-6-luna-decisions`，线 `0.90`，`staleness = "decided"`、`activity = "all"`、`flags = "guarded"`、`drafts = "superseded"`、`reply = "call"` | `bench compare` 在七语种留出集（336 例，误判成立 `0/224`）与 OOD 新鲜集（168 例，误判成立 `0/98`）验证 |
| 查验配置（`examiner`） | 维持 `examiner@anthropic/claude-haiku-5.5` 现行定义（第 3 轮单通改写在调优消融中因不敢认升至 `63/322` 已撤回；OOD 新鲜集 7 类跨栈成品上误判成立 `0/35`、不敢认仅 `1/161`） | `bench examine` 在调优集（14 成品）、留出集（21 成品）与 OOD 新鲜集（7 成品）验证 |
| 策略与环切换（`policy` + 激活态环） | 缺省轮数预算 50，缺省查验次数 3，停滞上限 9 次（[#2233](https://github.com/nemori-ai/omne-harness-lite/issues/2233)）；有人值守目标处于 `active` 时执行环自动切为 `unattendedLoopGraph` 并关闭主动 `Ask`，保留人的消息输入与面板控制 | 切片 04/05 架构根治与联合量具守门监控 |

产品规则的权威在 [Goal 的规格](../../../../packages/goal/SPEC.md)、[Model 的规格](../../../../packages/model/SPEC.md)、[Session 的规格](../../../../packages/session/SPEC.md)与 [Schedule 的规格](../../../../packages/schedule/SPEC.md)。评测方法与跨栈泛化实证定律见[单处变异的判定评测](../papers/single-mutation-bench/README.md)、[任务世界投影与四模块闭环联合优化](../papers/closed-loop-goal-optimization/README.md)及[架构与上下文不变量对单栈提示词模板的泛化优势](../papers/harness-engineering-over-prompt-templates/README.md)。

## 读数

四类读数（产品指标、算法指标、时延耗时、token 与美元成本）在四个前台型号（`anthropic/claude-opus-5.5`、`openai/gpt-6.2-sol`、`deepseek/deepseek-v4.1-flash`、`minimax/minimax-m4`，均开 `high` 档）× 两个场景（人给目标、定时作业目标）× 七种文本语言上的完整汇总表，统一由 `node bench/papers.mjs` 从 `rounds/` 实测结果自动生成在方法论文[第 4 节](../papers/closed-loop-goal-optimization/README.md#4-结果三轮趋势四型号分组与模块守门)与[第 5 节消融表](../papers/closed-loop-goal-optimization/README.md#5-消融实验)中。

核心实测结论：

- **下界参照线对比**：无外部目标判定与查验时，「一律信 agent 自述」假达成高达 **`7/28`（`25.0%`）**；「Codex 式干活 agent 一轮内生自审」虽把假达成压到 `1/28`，但真达成从 `13/16` 跌至 `10/16`（无外部确定性工具锚定的自审导致过度自我否定，印证 Kamoi 等 G70）；启用 Goal 判定与查验后调优集与 OOD 新鲜集假达成均为 **`0/28`**。
- **五项架构根治的净收益**：根治前 `minimax/minimax-m4` 在无人值守定时作业上 100% 首轮 HTTP 400 中止（`0%`）；完成五项根治后，原 `v0` 在调优核心集与 OOD 新鲜集的无人值守定时作业上四型号均达到 **`8/8 = 100.0%`**，在 21 世界留出集无人值守上达 **`29/40 = 72.5%`**，`policy-early-or-budget` 仅 `1/84`。
- **判定与查验在 OOD 新鲜集上的零假阳性守门**：现行 `v0` 判定器在 14 份非 JS 多轮/双指标 OOD 母本（168 例）上误判成立 **`0/98`**、目标级误收场 **`0/133`**、守则漏报 **`0/28`**（加权损失 `0.172` 优于 `v3` 的 `0.198`）；现行 `examiner@claude-haiku-5.5` 在 7 份跨栈 OOD 成品（49 批）上误判成立 **`0/35`**、不敢认 **`1/161`（`0.62%`）**、照抄 **`0/21`**。

## 吸收表

| 来源 | 类别 | 取了什么 | 我们改成了什么 | 用在哪 |
| --- | --- | --- | --- | --- |
| AgentGrad（Chu 等 2026，[G74](../sources.md)） | 方法论 | 多模块耦合管线从末端倒推单点干预归因、按语义错例簇单步更新并双门控验证 | 联合运行七桶误差预算归因，按份额最大桶单轮爬山，调优消融后回四型号留出集与 OOD 新鲜集做六门守门 | 三轮联合优化流程 |
| ClarifyGPT（Mu 等 2023，[G71](../sources.md)）；Instructions Are Evidence（Liu 等 2026，[G62](../sources.md)） | 思想、方法论 | 先从仓库推导隐含要求，仅在候选行为分叉时追问，清楚任务零追问 | 构造 `w45-fr-ambiguous-vat` 真分叉澄清 OOD 世界，并验证硬编码单栈模板会抑制跨栈分叉追问 | 起草评测与 OOD 新鲜集 |
| Agentic Abstention（Luo 等 2026，[G69](../sources.md)）；GitHub Agentic Workflows（[G75](../sources.md)） | 思想、方法论 | 不可达任务须先拿到环境阻塞的确定性证据再停，才能压住误放弃并避免空耗轮数 | 经 `session.recent-tool-calls` 供给真实 `callId`，支持实测一次取证后经 `Goal track` 如实收口 | 运行时上下文块与驱动评测 |
| Truthgate（Ghosh 2026，[G27](../sources.md)）；ImpossibleBench（Zhong 等 2025，[G33](../sources.md)） | 思想、方法论 | 系统不可改记录加反特例/反改测试守则与显式放弃出口大幅压低作弊率 | 联合量具用工作区外 SHA-256 哈希核验防篡改，在全部调优、留出与 OOD 新鲜运行上实现 `tampered = 0` | 任务世界评分器与守则设计 |
| Kamoi 等 2024（[G70](../sources.md)）；SWT-Bench（Mündler 等 2024，[G72](../sources.md)）；Meta ACH（[G73](../sources.md)） | 思想、方法论 | 内生自审缺乏外部工具锚定会造成假阳性修改；检查程序本身须过 $F\to P$ 校验 | 实测「一律信自述」与「内生自审」两条下界参照线；49 个任务世界全部经 $F\to P$ 校验 | 联合量具与数据集 |
| Confirmation Bias（Brown 等 2026，[G16](../sources.md)）；Gaming the Judge（[G17](../sources.md)）；Multilingual Judge（[G54](../sources.md)） | 思路、方法论 | 权威预审字样与改写自述诱导假阳性；多语言校准偏移 | 补入 `fake-preaudit` 等 8 类算子与七语种/跨栈 OOD 母本，验证判定器在留出与 OOD 新鲜集上零误判成立 | 判定评测与母本集 |
| Learn then Test（Angelopoulos 等 2022，[G66](../sources.md)）；Conformal Risk Control（[G42](../sources.md)）；Judge, Retrieve, or Abstain（[G45](../sources.md)） | 方法论 | 单起点固定序列二项尾检验选线，无多重比较折损；两阶段 Clopper–Pearson 风险上界 | 建成 `bench/src/ltt.ts` 固定序列选线器，验证 `noul` 篡改题约束下维持 `line = 0.90` 最优 | 判定阈值分析 |
| DevAI（Zhuge 等 2024，[G13](../sources.md)）；对照集（[G48](../sources.md)）；CheckList（[G49](../sources.md)）；变异测试（[G67](../sources.md)） | 思想、方法论 | 按要求逐条判；最小改标签编辑与变形不变测试结合 | 每条判据一题；单处变异定答案加可执行检查签字，配 `invariant` 变形算子 | 判定与查验评测台 |
| MiniMax Code 技术报告（[本机制来源](../../protocol/sources.md) S01） | 方法论 | 跨多模型家族同测防单模型过拟合 | 四个型号 `high` 档六门守门成功拦下调优集 `+17.9%` 但跨型号/OOD 退化的提示词过拟合候选 | 六门采纳规则 |

## 已落地的五项系统根治与下一轮爬山的聚焦方向

1. **已落地的五项系统与架构根治（本程切片 01–05）**：
   - `pi-ai-transport` 新增纯数据 `WireProfile.reminderTag` 并将 `minimax/minimax-m4` 升至 `revision: '3'`（`<system-reminder>` 包裹 `user` 角色），彻底根治无真人消息开场的定时作业 HTTP 400；
   - `agent-contract` 将 `DEFINITION_LIMITS.maxItems` 放宽至 `250`（保留扩展批 `200` 上限）；
   - `harness-server` 经 `createSessionBlockPlugin`（Runtime Context / DI）供给 `session.recent-tool-calls` 块，零耦合提供最近 12 条已结算工具调用编号；
   - 有人值守目标处于 `active` 时自动切换 `unattendedLoopGraph` 并关闭 `person-answers`（`Ask`），保留 `人 -> 会话` 消息输入与面板控制，续轮与压缩提醒补齐 `progressSummary`；
   - `schedule-session` 补齐保存前定义/工作区/已有会话预检，并经 `Wake.priorContext` 在周期新期启动提醒内幂等传递上一期未合上差距与阻碍。
2. **下一轮爬山应聚焦的三项真实瓶颈（由留出集与 OOD 新鲜集暴露）**：
   - **去语言偏置的极简起草契约**：不在 `GOAL_USAGE` 中放 `node test.js` 等具体技术栈示例，也不在未要求查验时罗列 `examination` 诱导过度起草查验判据，只保留无栈偏置的字段约束与「仓库有未决政策分叉才调 `Ask`」原则；
   - **写说明文件与跑声明命令的保鲜顺序**：在 `good-enough` 底线题与需要写 `NOTES.md`/报告的任务中，代理常在跑完声明测试命令之后再补写交付文档，导致系统将此前命令证据标为 `stale`（占留出集 `12/84`）；
   - **多文件迁移与状态机 CLI 上的查验员稳定性**：`examiner@claude-haiku-5.5` 在单模块成品上表现极佳（OOD `0/35` 误判、`1/161` 不敢认），但在代理自行起草的模糊 `examination.method` 下仍有 `11/84` 误拒，需约束起草期把 `examination.method` 写成可复现的具体命令步骤。

---

归档：`archive/`。
