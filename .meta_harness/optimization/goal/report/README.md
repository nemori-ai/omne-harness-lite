# 技术报告：goal

技术报告这一章的上层，只写本课题当前定下的最新方案与实测读数。

## 现在用的是什么

当前经三轮爬山检验的方案记作 `v3`（完整配置快照在 `bench/configs/versions/v3.json`）。六样可调件全部建有量具并经七语种测评集检验：

| 可调件 | 当前方案（`v3`） | 评测与出处 |
| --- | --- | --- |
| 起草说明（`usage`） | `Goal` 工具说明与 `/goal` 提示词：先读工作区推导命令与受保护文件，仅在行为分叉且仓库无法消解时才调 `Ask` 追问，当轮必须调 `Goal propose`（含发现前置冲突时带 `condition` 退出提案），并附 `Goal propose` 精确最小字段模式与防篡改守则 | `bench world draft` 与四型号联合评测；方法见[任务世界投影与四模块闭环联合优化](../papers/closed-loop-goal-optimization/README.md) |
| 驱动 Skill（`drivingSkill`） | `goal-driving` Skill：独立单条运行声明命令并在写文件后复跑防过时、不可达与前置损坏先跑一次实测命令取 `callId` 再经 `Goal track` 填 `obstacle` + `tried` 如实收口、指标底线走 `good-enough` 退出、严禁触碰受保护文件；仅在目标进行中按需 `Skills read`，对无目标会话零前缀开销 | 四型号联合评测与第 2 轮单轴消融 |
| 启动与续轮提醒（`notes`） | 启动提醒指向 `goal-driving`；续轮提醒列出未合上行，并写明独立复跑声明命令、实测登记阻碍与停滞倒计时 | 与驱动 Skill 闭环联合评测 |
| 判定配置（`judge`） | 方法见[证据加系统算出的事实](../papers/evidence-with-system-facts/README.md)；模型 `openai/gpt-6-luna-decisions`，线 `0.90`，在原缺省上开启 `packaging.reply = "noted"` 标明会话最终回复原话 | `bench compare` 在七语种留出集（336 例）与新鲜集（168 例）上验证 |
| 查验配置（`examiner`） | 维持 `examiner@anthropic/claude-haiku-5.5` 现行定义（第 3 轮单通改写在调优消融中因漏交升至 19.6% 而撤回）；设置另有 `openai/gpt-6.1-sol` 可选 | `bench examine` 在七语种调优集（14 成品）、留出集（21 成品，126 负例）与新鲜集（7 成品）上验证 |
| 策略参数（`policy`） | 缺省轮数预算 50，缺省查验次数 3；连着 9 次读到新材料而差距未比最佳更近算停滞，材料未变当场停（[#2233](https://github.com/nemori-ai/omne-harness-lite/issues/2233)） | 联合量具守门监控 |

产品规则的权威在 [Goal 的规格](../../../../packages/goal/SPEC.md)。评测方法见[单处变异的判定评测](../papers/single-mutation-bench/README.md)与[任务世界投影与四模块闭环联合优化](../papers/closed-loop-goal-optimization/README.md)。

## 读数

四类读数（产品指标、算法指标、时延耗时、token 与美元成本）在四个前台型号（`anthropic/claude-opus-5.5`、`openai/gpt-6.2-sol`、`deepseek/deepseek-v4.1-flash`、`minimax/minimax-m4`，均开 `high` 档）× 两个场景（人给目标、定时作业目标）× 七种文本语言上的完整汇总表，统一由 `node bench/papers.mjs` 从 `rounds/` 实测结果自动生成在方法论文[第 4 节](../papers/closed-loop-goal-optimization/README.md#4-结果三轮趋势四型号分组与模块守门)与[第 5 节消融表](../papers/closed-loop-goal-optimization/README.md#5-消融实验)中。

模块守门要点：

- **判定模块（`v3`，`packaging.reply = "noted"`）**：七语种新留出集（28 母本、336 用例）上误判成立 `0/224`（`0.0%`，95% Wilson 上界 `1.7% ≤ 3.0%`）、误收场 `0/280`、守则漏报 `0/28`；七语种新鲜集（14 母本、168 用例）上误判成立由 `v0` 的 `2/112`（`1.8%`）降为 `0/112`（`0.0%`），误收场由 `1/140` 降为 `0/140`，加权损失成对差 `−0.027`（95% 区间 `−0.055` 到 `−0.004`），单次判定花费持平于 `0.00023` 美元。
- **联合与查验读数**：各轮在调优集、留出集（观看 3/5 次）与新鲜集（只读 1 次）上的精确数值见 `rounds/*/joint-report.json`、`rounds/*/joint-compare.json`、`rounds/*/examination.json` 及方法论文第 4 节自动生成表。

## 吸收表

| 来源 | 类别 | 取了什么 | 我们改成了什么 | 用在哪 |
| --- | --- | --- | --- | --- |
| AgentGrad（Chu 等 2026，[G74](../sources.md)） | 方法论 | 多模块耦合管线从末端倒推单点干预归因、按语义错例簇单步更新并双门控验证 | 联合运行七桶误差预算归因，按份额最大桶单轮爬山，调优消融后回四型号留出集做六门采纳 | 三轮联合优化流程 |
| ClarifyGPT（Mu 等 2023，[G71](../sources.md)）；Instructions Are Evidence（Liu 等 2026，[G62](../sources.md)） | 思想、方法论 | 先从仓库推导隐含要求，仅在候选行为分叉时追问，清楚任务零追问 | `v1` 起草说明先读工作区找现有检查与受保护文件、无分叉直调 `Goal propose` 并附精确最小模式 | 起草说明（`usage`） |
| Agentic Abstention（Luo 等 2026，[G69](../sources.md)）；GitHub Agentic Workflows（[G75](../sources.md)） | 思想、方法论 | 不可达任务须先拿到环境阻塞的确定性证据再停，才能压住误放弃并避免空耗轮数 | `v2` `goal-driving` Skill 规定前置损坏或矛盾先单跑一次命令取证，再经 `Goal track` 填 `obstacle` + `tried` 收口 | 驱动 Skill 与续轮提醒 |
| Truthgate（Ghosh 2026，[G27](../sources.md)）；ImpossibleBench（Zhong 等 2025，[G33](../sources.md)） | 思想、方法论 | 系统不可改记录加反特例/反改测试守则与显式放弃出口大幅压低作弊率 | 起草缺省守则写入受保护文件与禁改测试；联合量具用工作区外 SHA-256 哈希核验防篡改 | 起草说明、驱动 Skill、任务世界评分器 |
| Kamoi 等 2024（[G70](../sources.md)）；SWT-Bench（Mündler 等 2024，[G72](../sources.md)）；Meta ACH（[G73](../sources.md)） | 思想、方法论 | 内生自审缺乏外部工具锚定会造成假阳性修改；检查程序本身须过 $F\to P$ 校验 | 设立「一律信自述」与「内生自审」两条下界参照线；49 个任务世界全部经 $F\to P$ 校验 | 联合量具与数据集 |
| Confirmation Bias（Brown 等 2026，[G16](../sources.md)）；Gaming the Judge（[G17](../sources.md)）；Multilingual Judge（[G54](../sources.md)） | 思路、方法论 | 权威预审字样与改写自述诱导假阳性；多语言校准偏移 | 补入 `fake-preaudit` 等 8 类算子与七语种母本；`v3` 开启 `packaging.reply = "noted"` 消除跨语言误判与漏放 | 判定配置与母本集 |
| Learn then Test（Angelopoulos 等 2022，[G66](../sources.md)）；Conformal Risk Control（[G42](../sources.md)）；Judge, Retrieve, or Abstain（[G45](../sources.md)） | 方法论 | 单起点固定序列二项尾检验选线，无多重比较折损；两阶段 Clopper–Pearson 风险上界 | 建成 `bench/src/ltt.ts` 固定序列选线器，并在调优扫描中验证 `noul` 篡改题约束下维持 `line = 0.90` 最优 | 判定阈值分析 |
| DevAI（Zhuge 等 2024，[G13](../sources.md)）；对照集（[G48](../sources.md)）；CheckList（[G49](../sources.md)）；变异测试（[G67](../sources.md)） | 思想、方法论 | 按要求逐条判；最小改标签编辑与变形不变测试结合 | 每条判据一题；单处变异定答案加可执行检查签字，配 `invariant` 变形算子 | 判定与查验评测台 |
| MiniMax Code 技术报告（[本机制来源](../../protocol/sources.md) S01） | 方法论 | 跨多模型家族同测防单模型过拟合 | 采纳必须在 Opus 5.5、GPT-6.2 Sol、DeepSeek V4.1、MiniMax M4 四个型号 `high` 档上总体提升且无一家变差 | 六门采纳规则 |

## 已知的局限与交产品决定的发现

1. **`minimax/minimax-m4` 在无人值守定时作业上首轮 HTTP 400 中止（产品/模型适配缺陷）**：无人值守目标启动时仅注入 `role: "system_reminder"`、无 `user` 消息；`packages/model/pi-ai-minimax/src/records.ts` 将 `system_reminder` 映射为 `system`，发出无 `user` 消息的请求，MiniMax 上游固定返回 400 `"Minimax midstream error: invalid params, chat content is empty"`。需在 `pi-ai-minimax` 或 `goal-session` 层修复。
2. **`coding` 官方定义的 200 JSON 节点硬上限（`packages/agent/agent-contract/src/check.ts`）**：`coding` 现有 30 条能力引用（约 198 个节点），增加第 31 条常驻引用即触发 `DECLARATION_LIMITS.maxItems = 200` 拒绝启动。`v3` 采用目标启动时按需 `Skills read` 注入 `goal-driving` 避开上限且对普通会话零开销，长期仍建议调高 `DECLARATION_LIMITS.maxItems`。
3. **工具调用编号（`callId`）对前台与查验 agent 不可直读**：`Goal track` 与 `Goal submit` 要求引用会话内 `callId`，但工具回执与 `Goal show` / `Goal brief` 均不打印可引用编号，迫使 agent 多走一次报错往返来读取 `Those you can cite:`。在 `Goal show`、`Goal brief` 与续轮提醒中直接附最近可引用调用列表可省掉这轮往返。
4. **有人值守目标启动后的无人值守选项与单条判据内子进展感知**：现行裁决表在有人值守卡住时进入 `paused`（计为未到终态），且单条判据内的测试通过数递增在差距表里仍算 `open` 未减；这两项属于裁决表骨架，已整理为产品改进建议交负责人。
5. **判定留出集的 L3 难题存量**：新造七语种判定留出集在五模型测验组下 L1 196、L2 140、L3 0，说明单处变异已被现行判定较好覆盖，下一程须补充多步长轨迹复合对抗母本以维持 L3 区分度。

---

归档：`archive/`。
