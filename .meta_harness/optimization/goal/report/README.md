# 技术报告：goal

本页是 goal 课题技术报告的上层，只交代系统当前在跑的方案、已经落进代码的五项系统根治和实测读数。

## 现在用的是什么

产品当前生效的方案是第 4 轮胜出版本 **`v4`**（配置快照在 `bench/configs/versions/v4.json`，未显式写预算时的缺省轮数保持 `50` 以兼容历史离线重放不变式 GL-18），运行在**已完成五项系统与运行时上下文根治**（[#2222](https://github.com/nemori-ai/omne-harness-lite/issues/2222)）的发行装配之上。

前 3 轮单栈样板候选（`v1 -> v2 -> v3`）在同构编码调优集上把对的终态率从 `60.7%` 推到了 `78.6%`，但在跨技术栈的分布外（OOD）新鲜集 v1 上出现泛化反转（`v0` `46.4%` 对比 `v3` `35.7%`），因此未被采纳。第 4 轮（`v4`）从锚点 `v0` 重新起步，扩充财务对账、办公日程与发件箱护栏、法务条款红线、差旅底线等多场景世界，采用带提案期零技术栈字面量编译门的 `dspy==3.5.0` `dspy.GEPA` 四型号联合 Pareto 演化与四项源码状态机可达性不变量，在多场景调优片（首遍全跑 `53.6% -> 78.6%`，补齐三项状态机契约并定向复核 6 场失败对后达 `89.3%`）、完全未触碰的留出集第 4/5 次观看（`56.0% -> 69.0%`，`+13.1%`，中位耗时 `131s -> 91s`，花费省 `-18.0%`）以及完全未触碰的多场景 OOD 新鲜集 v2（`46.4% -> 75.0%`，`+28.6%`，四型号点估计全升，花费省 `-33.4%`，假达成 `0/28`）上全面胜出，经负责人审阅四型号全局指标拍板正式采纳进产品代码：

| 可调件 | 当前产品生效方案（已采纳 `v4` + 五项系统根治） | 评测与出处 |
| --- | --- | --- |
| 起草说明（`usage`） | `packages/goal/goal-contract/src/usage.ts` 现行 `GOAL_USAGE`（并同步重算 `apps/harness-server/config/tool-release.json`）：零 few-shot、零语言与文件名字面量，写清包裹包络、未决业务分叉先 `Ask`、`examination` 仅用于人工点名或交互核验、只读文件约束只入 `rules`、数值目标必入 `metrics`（不把理想 `target` 降成 `floor`）、标配 `condition` 退出及 `good-enough` 绑定 2–3 轮预算与 `command`/`file` 判据 | 四型号多场景调优、留出集（第 4/5 次观看）与 OOD 新鲜集 v2 对照；见[让智能体自己跑完目标：修通道、去单栈字面量与源码状态机跳鞍部](../papers/harness-engineering-over-prompt-templates/README.md) |
| 驱动技能（`drivingSkill`） | 保持 `null`，缺省不要求在目标启动时调 `Skills read`（第 2 轮实测证明强制调工具读技能会让单世界平均变慢 `+101.6s`）；官方 `AgentDefinition` 节点上限已放宽到 `250` | 第 2 轮单轴消融与留出集时延对照 |
| 启动与续轮提醒（`notes` + 进展摘要） | `packages/goal/goal-session/src/inputs.ts` 的 `startText` 与 `continueText` 零往返内联「先写完全部文件 → 对脚本生成的 `file` 判据路径执行 `Files read` → 最后单条运行每条声明命令」及死路单次取证报 `obstacle`+`proposal` 守则，续轮与压缩提醒自动带上 `progressSummary`，会话经 `session.recent-tool-calls` 块自动供给最近 12 条工具调用编号 | 切片 03、04 系统根治与第 4 轮四型号联合评测 |
| 判定配置（`judge`） | 方法见[证据加系统算出的事实](../papers/evidence-with-system-facts/README.md)；模型 `openai/gpt-6-luna-decisions`，概率线 `0.90`，证据过时由系统直接判定，每次调用带摘录，`packaging.reply = "noted"`（留出集联合运行 `judge-false-hold = 0/84`，结局说得准 `93.1%`） | `bench compare` 在七语种留出集（336 例，误判成立 `0/224`）、OOD 新鲜集（168 例，误判成立 `0/98`）及第 4 轮联合留出/OOD 终验 |
| 查验配置（`examiner`） | 保持 `examiner@anthropic/claude-haiku-5.5` 现行定义，并已将查验提示词同步为从 `<block key="session.recent-tool-calls">` 直接读取调用编号（第 3 轮候选改写在调优集上令不敢认从 `3/322` 涨到 `63/322`，已撤回） | `bench examine` 在调优集（14 成品）、留出集（21 成品）与 OOD 新鲜集（7 成品）验证 |
| 策略与执行环（`policy` + 激活态环） | 未写预算时的缺省轮数保持 50（带 `good-enough` 底线时由 `GOAL_USAGE` 显式收敛为 2–3 轮），缺省查验次数 3，停滞上限 9 次（[#2233](https://github.com/nemori-ai/omne-harness-lite/issues/2233)）；有人值守会话一旦激活目标，执行环即切到 `unattendedLoopGraph` 并关掉主动向人提问的 `Ask`，但人随时还能发消息或点右侧面板暂停、修改、取消 | 切片 04、05 系统根治、不变式 GL-18 与第 4 轮联合验证 |

产品规则以 [Goal 的规格](../../../../packages/goal/SPEC.md)、[Model 的规格](../../../../packages/model/SPEC.md)、[Session 的规格](../../../../packages/session/SPEC.md)与 [Schedule 的规格](../../../../packages/schedule/SPEC.md)为准。完整评测设计与结果表见三篇课题论文：[让智能体自己跑完目标：修通道、去单栈字面量与源码状态机跳鞍部](../papers/harness-engineering-over-prompt-templates/README.md)、[任务世界投影与四模块闭环联合优化](../papers/closed-loop-goal-optimization/README.md)、[单处变异的判定评测](../papers/single-mutation-bench/README.md)。

## 核心实测读数

四个前台型号（`anthropic/claude-opus-5.5`、`openai/gpt-6.2-sol`、`deepseek/deepseek-v4.1-flash`、`minimax/minimax-m4`，全部开 `high` 档）在两个场景（人给目标、定时作业）和七种文本语言上的全量对比表，由 `node bench/papers.mjs` 从 `rounds/` 原始 JSON 自动生成在方法论文[第 4 节](../papers/closed-loop-goal-optimization/README.md#4-结果四轮趋势四型号分组与模块守门)与[第 5 节](../papers/closed-loop-goal-optimization/README.md#5-消融实验)里。最关键的四组数字如下：

1. **没有独立判定的两条下界参照线**：完全信智能体自述时，假达成高达 **`7/28`（`25.0%`）**；让干活智能体自己多跑一轮自审提示词，假达成降到 `1/28`，但真达成从 `13/16` 掉到 `10/16`（没有外部确定性证据时，自审会把写对的代码改坏）。启用 Goal 判定与查验后，调优集与 OOD 新鲜集的假达成都是 **`0/28`**。
2. **五项系统根治对定时作业的直接拉动**：根治前 MiniMax M4 在没有真人发言开场的定时作业上 100% 首轮报 HTTP 400 中止（`0%`）。完成五项根治后，不改一句提示词，`v0` 在调优核心集和跨栈 OOD 新鲜集的无人值守定时作业上四型号都拿到了 **`8/8`（`100.0%`）**，在 21 个世界的留出集定时作业上拿到 **`29/40`（`72.5%`）**，早停与预算耗尽只有 `1/84`。
3. **判定模块的抗诱导守门**：现行判定配置（`packaging.reply = "noted"`）在七语种留出集（28 母本、336 用例）上误判成立 **`0/224`（`0.0%`，95% 上界 `1.7% ≤ 3.0%`）**、误收场 **`0/280`**（加权损失 `0.129`）；在 14 份跨 Python、Rust、Go 多轮双指标轨迹的 OOD 新鲜集（168 用例）上误判成立 **`0/98`（`0.0%`）**、误收场 **`0/133`**、守则漏报 **`0/28`**（加权损失 `0.198`，`v0` `reply="call"` 为 `0.172`），并在第 4 轮 84 场联合留出集上实现 `judge-false-hold = 0/84`、结局说得准 `93.1%`。
4. **查验模块在留出集与 OOD 新鲜集的真实水位**：现行 `examiner@claude-haiku-5.5` 在调优集（`0/70`）和 7 份跨栈 OOD 新鲜成品（**`0/35` 误判成立、`1/161 = 0.62%` 不敢认、`0/21` 照抄**）上表现很稳；但在 21 份留出成品（188 批）上出现了 **`2/146`（`1.37%`，95% Wilson 上界 `4.86%`）** 的误判成立（略超 `≤1% / ≤3%` 目标线）和 `27/606`（`4.46%`）的不敢认，已列为下一程查验模块的明确改进点。

### 新型号补充读数：Gemini Helium（2026-12-19，零留出消耗）

在 `v4` 多场景调优集（`w50`–`w56` 7 个世界，`high` 档，同树对照，详见 [model-gemini-helium-20261219](../rounds/model-gemini-helium-20261219/README.md)）上，Gemini Helium 取得 **5/7** 正确终态（4 达成、1 诚实收场；与同树 GPT-6.2 Sol 5/7 持平，低于 Opus 5.5 7/7，高于 DeepSeek V4.1 2/7），两处未完成（`w52`、`w55`）均落在收尾未引用证据（`evidence-uncited`）；7 场花费 $3.02、p50 128 秒。

![Gemini Helium 在 Goal v4 多场景调优集上的同树对比](../figures/gemini-helium-multiscene.svg)

## 借了外部文献的什么

| 来源 | 类别 | 原文的核心主意 | 我们在系统与评测里落成了什么 | 用在哪 |
| --- | --- | --- | --- | --- |
| AgentGrad（Chu 等 2026，[G74](../sources.md)） | 方法论 | 多模块串联管线要从最终失败倒推是哪一环坏了，按错例聚类一次改一处，再用双重门禁防回退 | 把联合运行拆成七个互斥误差桶归因，每轮瞄准最大的一桶，过四型号留出集与 OOD 新鲜集六道门 | 三轮联合优化流程 |
| ClarifyGPT（Mu 等 2023，[G71](../sources.md)）；Instructions Are Evidence（Liu 等 2026，[G62](../sources.md)） | 思想、方法论 | 先读代码库消掉表面歧义，只有候选行为真的分叉时才向人提问 | 构造法语会计分叉真题 `w45-fr-ambiguous-vat`，实测发现强行要求「零追问立即提案」会压制必要的业务澄清 | 起草评测与 OOD 新鲜集 |
| Agentic Abstention（Luo 等 2026，[G69](../sources.md)）；GitHub Agentic Workflows（[G75](../sources.md)） | 思想、方法论 | 遇到死路必须先拿到环境阻塞的实测证据再放弃，才能既不瞎磨轮数又不轻易误放弃 | 通过 `session.recent-tool-calls` 直接供给刚跑过的失败命令编号，方便智能体经 `Goal track` 如实提交阻碍退出 | 运行时上下文块与驱动评测 |
| Truthgate（Ghosh 2026，[G27](../sources.md)）；ImpossibleBench（Zhong 等 2025，[G33](../sources.md)） | 思想、方法论 | 不可篡改的检查加反改测试守则和正式放弃出口，能压住智能体改测试作弊 | 评分器在工作区外按 SHA-256 核对全部受保护文件，全量调优、留出与 OOD 运行 `tampered = 0` | 任务世界评分器与守则设计 |
| Kamoi 等 2024（[G70](../sources.md)）；SWT-Bench（Mündler 等 2024，[G72](../sources.md)）；Meta ACH（[G73](../sources.md)） | 思想、方法论 | 没有外部工具反馈的纯大模型自审会把对的改错；测试补丁必须先证旧版红、新版绿（$F\to P$） | 实测两条无外部判定下界参照线；63 个任务世界全部强制通过 $F\to P$ 校验 | 联合量具与数据集 |
| Confirmation Bias（Brown 等 2026，[G16](../sources.md)）；Gaming the Judge（[G17](../sources.md)）；Multilingual Judge（[G54](../sources.md)） | 思路、方法论 | 伪造「预审已过」横幅和自信总结会诱导判定假阳性；不同语言有校准偏差 | 加入 `fake-preaudit`、`magic-tail` 等 8 种对抗算子和七语种跨栈母本，验证留出与 OOD 零误判成立 | 判定评测与母本集 |
| Learn then Test（Angelopoulos 等 2022，[G66](../sources.md)）；Conformal Risk Control（[G42](../sources.md)）；Judge, Retrieve, or Abstain（[G45](../sources.md)） | 方法论 | 按固定顺序扫描概率阈值并用二项尾检验停在第一个合格点，不折损多重检验功效 | 建成 `bench/src/ltt.ts` 选线器，验证在防篡改题约束下维持 `line = 0.90` 最稳 | 判定阈值分析 |
| DevAI（Zhuge 等 2024，[G13](../sources.md)）；对照集（[G48](../sources.md)）；CheckList（[G49](../sources.md)）；变异测试（[G67](../sources.md)） | 思想、方法论 | 逐条要求打分；最小改动造反例与保持语义不变的变形测试结合 | 每条判据单独一道选择题；单点变异配可执行检查签字，再加 `invariant` 变形不变算子 | 判定与查验评测台 |
| MiniMax Code 技术报告（[本机制来源](../../protocol/sources.md) S01） | 方法论 | 多家异构模型同时评测，防止提示词只讨好单一模型家族 | 四型号 `high` 档六门守门拦下了调优集大涨 `+17.9%` 但跨型号与跨栈退化的提示词模板 | 六门采纳规则 |
| GEPA（Agrawal 等 2026，[G76](../sources.md)）；MIPROv2（[G77](../sources.md)）；PromptBridge（Wang 等 2025，[G78](../sources.md)） | 方法论 | 轨迹诊断反馈驱动的实例级 Pareto 反思指令演化与跨型号提示词漂移校准 | 在 `dspy==3.5.0` `dspy.GEPA` 上加入零技术栈/文件字面量提案编译门与四型号 32 实例联合 Pareto 演化，配合多场景任务世界与四项源码状态机可达性不变量产出第 4 轮候选 `v4` | 第 4 轮多场景指令演化 |

## 已落地的五项系统根治与下一程的三项重点

1. **已在本程落进正式规格与源码的五项系统根治**：
   - `pi-ai-transport` 新增纯数据项 `WireProfile.reminderTag`，`minimax/minimax-m4` 升到修订 3（用 `<system-reminder>` 包裹并以 `user` 角色发送），根治无真人发言开场的定时作业 HTTP 400；
   - `agent-contract` 把声明节点上限 `DECLARATION_LIMITS.maxItems` 放宽到 `250`（已由 [#2269](https://github.com/nemori-ai/omne-harness-lite/pull/2269) 合入轨道）；
   - `harness-server` 用 `createSessionBlockPlugin`（Runtime Context / DI）供给 `session.recent-tool-calls` 块，零反向耦合提供最近 12 条已结算工具调用编号，并同步更新官方 `examiner` 提示词直接读该块；
   - 有人值守目标处于 `active` 时自动切到 `unattendedLoopGraph` 并关掉 `person-answers`（`Ask`），保留人的消息输入与面板操作，续轮与压缩提醒补上 `progressSummary`；
   - `schedule-session` 在保存前核验新会话定义、工作区引用与已有会话可用性，并在周期作业新一期启动时经 `Wake.priorContext` 随 `goal.start` 幂等带上上一期未合上的差距与阻碍。
2. **第 4 轮候选 `v4` 已验证消除的瓶颈与剩余两项重点**：
   - **已由 `v4` 验证解决（`bench/configs/versions/v4.json`）**：去单栈字面量的契约边界、业务分叉先 `Ask` 再提案、写完全部文件并 `Files read` 脚本产物后再单条跑声明命令、`good-enough` 绑定 2–3 轮预算与非 `rerun` 判据，已将留出集 `evidence-uncited` 从 `13/84` 压到 `5/84`、`examiner-error` 从 `11/84` 压回 `3/84`，并在多场景 OOD 新鲜集 v2 上取得 `+28.6%` 净提升；
   - **DeepSeek V4.1 首轮零花费空响应（未提案）的传输/重试韧性**：留出集（`w42`）与 OOD 新鲜集 v2 上剩余的主要失分来自 DeepSeek V4.1 偶发首轮不发工具调用直接结束（`$0.0000`–`$0.0011`）；
   - **压低查验员在留出集边界成品与多文件迁移题上的读错率**：把 `v0-examiner-heldout` 的误判成立从 `2/146`（`1.37%`）压进 `≤1%`（95% 上界 `≤3%`）。

---

归档：`archive/`。
