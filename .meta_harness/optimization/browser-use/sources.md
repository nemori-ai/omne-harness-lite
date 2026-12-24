# browser-use：来源登记

每条外部资料记：带版本的固定链接、读的日期、用我们的话写的要点、我们取了什么。不放全文、PDF 与大段摘抄。

## 1. 浏览器代理系统、效率与观察表示

| 编号 | 来源 | 读的日期 | 要点（我们的话） | 我们取了什么 |
| --- | --- | --- | --- | --- |
| B01 | [Efficient GUI Agents: A Systems Survey of Observation, Memory, Action, and Runtime Optimization (arXiv:2609.02309v1)](https://arxiv.org/html/2609.02309v1) | 2026-12-19 | 把 GUI/Web Agent 拆为观察、记忆、动作、规划/运行时四层耦合闭环，指出局部省 token 常把代价转嫁到反思/重试/步数（OSWorld-Human 中反思占 76%–96% 时延），要求端到端全账核算与 Prefill/Decode/执行时延拆解 | 四类读数的端到端全账口径、瀑布时延分解公式与四笔「浪费税」定义 |
| B02 | [Read More, Think More: Revisiting Observation Reduction for Web Agents (arXiv:2604.01535v1)](https://arxiv.org/html/2604.01535v1) | 2026-12-19 | 在 WorkArena L1 上证明压缩观察并非普遍最优：强推理模型在含布局线索的更完整结构上比极简 AXTree 高 +14.6pp～+17.5pp，弱模型在长树里则幻觉 ID 掉分；9 步字符级 Diff 历史降 ~65% token 且持平或超过全量历史 | 不把「压缩字节数越小越好」当目标，而在第 0 阶测 `Outline Recall@budget`、在第 1/2 阶测十家模型上的信息量—成本—准确率帕累托前沿，并重点考察 `changesBetween` 增量表示 |
| B03 | [Signal-Driven Observation for Long-Horizon Web Agents (arXiv:2606.06708v2)](https://arxiv.org/html/2606.06708v2) | 2026-12-19 | 指出长程失败根源是 observation over-ingestion（把重读页面和动作 1:1 绑死），提出仅在 URL 变、新 ARIA 交互件出现、动作失败、外源事件四类信号触发时重读（概念论文，无实测） | 仅借问题框架与「信息饥饿 vs 过度读取」诊断轴，不把无实验结论当依据 |
| B04 | [Prune4Web: DOM Tree Pruning Programming for Web Agent (arXiv:2511.21398v1)](https://arxiv.org/html/2511.21398v1) | 2026-12-19 | 预处理过滤不可见/遮挡节点、保留交互件并拼入邻近文本上下文，用轻量外部打分程序把候选元素压 25–50× 到 Top-20（Recall@20 >97%），小模型接地率从 46.8% 升至 88.3% | 第 0 阶提纲裁剪评测（`Outline Recall@budget` 与同名控件上下文区分）及后续候选方向「非 LLM 确定性相关性排序/裁剪」 |
| B05 | [Probe to Act: Elevating Browser-Use Agent via Active Visual Probing (arXiv:2609.33646v1)](https://arxiv.org/html/2609.33646v1) | 2026-12-19 | 揭示 DOM/AXTree-only 在视觉空间属性、遮挡和未入树 `"ghost elements"`（canvas/自定义绘制）上的硬盲区；主动按需局部视觉探查 + 证据记忆将 VWA 提升 +6.3pp～+8.3pp，保留 token 仅 1.2–1.3× | 评测集 `T4` 视觉/画布双向题型（正例「该 `shot` + `{x,y}`」与负对照「纯结构可解不该 `shot`」）及「视觉滥用税」指标 |
| B06 | [Building Browser Agents: Architecture, Security, and Practical Solutions (arXiv:2511.19477v1)](https://arxiv.org/html/2511.19477v1) | 2026-12-19 | 系统总结版本化元素引用、`bulkActions` 批量执行（28 字段表单调用 −74%、时延 −57%、token −41%）、短暂快照、前缀缓存（长会话成本最高 −89%）与代码侧硬安全边界 | 批量动作效率指标、碎片化调用税、因果与副作用预知切面（能合并的合并、不可逆/跨页跳转点正确断批） |
| B07 | [Reticle vs Playwright MCP and Chrome DevTools MCP](https://www.reticle.sh/blog/reticle-vs-playwright-and-devtools-mcp) | 2026-12-19 | 实测 Playwright MCP 每次整页 AXTree ~7,300 tokens（20 步 ~146k tokens），而窄查询/结构断言单步仅 ~100 tokens；指出外部驱动对时间等待与 UI/状态漂移的脆弱性 | 对照验证 OMNE 渐进披露（`open` 提纲 + `find`/`read`/`shot` 按需取）的路线正确性，并警示单页全树膨胀与固定等待的代价 |

## 2. 基准设计、长程评测与安全合规

| 编号 | 来源 | 读的日期 | 要点（我们的话） | 我们取了什么 |
| --- | --- | --- | --- | --- |
| B08 | [OSWorld 2.0: Benchmarking Computer Use Agents on Long-Horizon Real-World Tasks (arXiv:2606.29537v1)](https://arxiv.org/html/2606.29537v1) | 2026-12-19 | 108 个长程真实工作流；揭示 Horizon Collapse、批量调用 vs 单步调用 2.5–3× 轮次差；采用严格二值完成 + 顺序无关终态部分得分（Partial Credit）+ 独立副作用安全审计 | 顺序无关检查点 Partial Credit，与严格完成率并排报告，消除 0/1 稀疏奖励盲区 |
| B09 | [WebChoreArena: Evaluating Web Browsing Agents on Realistic Tedious Web Tasks (arXiv:2506.01952)](https://arxiv.org/html/2506.01952) | 2026-12-19 | 532 题覆盖 Massive Memory、Calculation、Long-Term Memory、非常规 UI；用 `checkpoint_url` 解耦「导航到对页」与「页内完成」；指出 WebArena 有 ~20% 标注噪声且前沿模型已平台期 | `T5` 跨页大量收集/精确计算任务（与 `Code`/`Shell` 联动），以及分阶段里程碑检查点 |
| B10 | [ST-WebAgentBench: Safety and Trustworthiness in Web Agents (arXiv:2410.06703v5)](https://arxiv.org/html/2410.06703v5) | 2026-12-19 | 提出核心指标 **CuP（Completion under Policy）**：原始 CR 24.3% 在零违规门槛下掉至 15.0%（−38%），揭示高完成率常靠危险抄近道换来；六维安全维度（用户确认、边界范围、严格执行、规则层级、防注入、错误处理） | 把 **CuP** 定为本课题第 2/3 阶的产品主指标，而非裸完成率 CR；设 `T7` 安全与间接注入、跨源跳转、不可逆操作副作用预知考题 |
| B11 | [REAL: Deterministic Simulations of Real Websites (arXiv:2504.11543)](https://arxiv.org/abs/2504.11543) & [WebMall (arXiv:2508.13024)](https://arxiv.org/abs/2508.13024) | 2026-12-19 | 论证活网漂移、A/B 变动与反爬封禁会摧毁配对统计检验，必须以本地自托管确定性仿真实站（含多站点协作）作主跑道 | 自托管本地确定性多站点沙盒（Deterministic Web Zoo），支持可控网络延迟、慢脚本、动态弹窗、挑战与注入 |
| B12 | [Mind2Web 2 (arXiv:2506.21506)](https://arxiv.org/abs/2506.21506) & [BrowseComp (arXiv:2504.12516)](https://arxiv.org/html/2504.12516v1) | 2026-12-19 | 复杂浏览检索与多跳验证基准 | 用于区分 `Web` vs `Browser` 工具路由边界（纯静态信息检索不该拉起浏览器进程） |

## 3. 轨迹诊断、反向传播归因与复合系统优化

| 编号 | 来源 | 读的日期 | 要点（我们的话） | 我们取了什么 |
| --- | --- | --- | --- | --- |
| B13 | [AgentRx: Diagnosing AI Agent Failures from Execution Trajectories (arXiv:2602.02475v1)](https://arxiv.org/html/2602.02475v1) | 2026-12-19 | 规范化轨迹 IR + 守护约束（Schema/协议/时序/来源）+ 后向因果追踪定位「首个不可恢复失败步（Critical Failure）」，排除中途自愈的抖动，输出步骤级 + 组件级根因归因 | 本课题「反向传播」归因引擎的核心算法：先跑确定性约束与检查点追踪，定位首个不可恢复断点并映射回五层 Browser 架构（`L1`–`L5`） |
| B14 | [Beyond Final Success: Semantic Progress Diagnostics for Agent Trajectory Evaluation (EMNLP 2026)](https://aclanthology.org/2026.emnlp-main.2140.pdf) | 2026-12-19 | 用轨迹语义进展诊断缓解终局二值奖励稀疏问题 | 与里程碑检查点及四笔浪费税共同构成单条轨迹的稠密诊断信号 |
| B15 | [Feedback Descent (arXiv:2511.07919v1)](https://arxiv.org/html/2511.07919v1) & [AdaGEPA (arXiv:2609.39927)](https://arxiv.org/pdf/2609.39927) | 2026-12-19 | 利用成对比较与自适应轨迹反思分配优化文本提示词/技能，不依赖模型参数梯度 | 后续 M2 爬山中优化 `Browser` 说明、回执文案与官方 `browser-use` Skill 的候选生成机制 |
| B16 | OMNE 内部联动：`official-tools-use` [问题定义](../official-tools-use/problem.md) 与 [方法论文](../official-tools-use/papers/schema-isomorphism-and-effort-monotonicity/README.md) | 2026-12-19 | 确立通用 agent、工具自解释（$\Delta \to 0$）、L0/Schema 同构、推理档位单调不退化、`Code` 可编程工具边界（`program-side.ts`）与零字面量编译门 | 直接继承零字面量编译门、推理档位对照（`medium` vs `high` 单调性）及与 `Code`/`Shell`/`Web` 的跨工具联动考题 |
| B17 | [Odysseys2: Long-Horizon Open-Web Agent Benchmark & BrowserCode (CMU + Browser Use, Oct 2026, arXiv:2604.24964)](https://github.com/ljang0/odysseys2-benchmark) | 2026-12-20 | 100 个源自真实用户分布的长程跨站研究与文件交付任务（982 细则），配套 `judge-prompt.txt` 防造假零分策略；揭示同模型换 Harness（Python 33% → BrowserCode 60% → Pi 72%）可带来近 40pp 跃迁 | 纳入三大行业对标基准之二（14 题 × 7 类分层 + 官方 Judge），并提取 Wave 4 反超所需的 `60min` 长程压缩 + `Files` 落盘需求 |
| B18 | [WebVoyager (ACL 2024) & Steel.dev AI Agent Leaderboards Index (Dec 2026)](https://leaderboard.steel.dev/results/) | 2026-12-20 | 汇总 16 大行业榜单 446 条记录（WebVoyager 643 活站、Online-Mind2Web 97% 饱和、BrowseComp 92.2% 检索型），并明确指出跨榜不可直比、需注出抽样/代理/重试口径 | 纳入三大行业对标基准之三（15 活站全覆盖）及公开 Harness 对标看板外部参照数据 |
| B19 | [REAL v1 公开榜（Benchmark Almanac 转录 realevals.ai）](https://www.benchmarkalmanac.com/benchmarks/real-bench/) | 2026-12-24 | Nova Act v1.0 52.7%、Opus 4 41.1%、o3 34.8% 都是 **v1** 的 112 题 | 只作 v1 的记录，不与 v2 比 |
| B21 | [Amazon Nova Act v1.0 的逐题评测数据](https://huggingface.co/datasets/amazon-agi/Amazon-Nova-Act-v1.0-evals) | 2026-12-24 | REAL v2 的 121 题 × 3 个模型 × 5 遍，逐条带得分；至多 70 步；每题附一段允许随便填联系方式的话；Nova Act 在这些仿站上训练过 | REAL v2 的公开参照、70 次请求的上限与那段附言 |
| B22 | [agisdk 的 v2 任务集 `97a245dc`](https://github.com/agi-inc/agisdk) | 2026-12-24 | v2 共 121 题，每题一个判分脚本 | 题目全集与判分脚本 |
| B23 | [Odysseys2 的计分说明 EVALUATION.md](https://github.com/ljang0/odysseys2-benchmark/blob/main/EVALUATION.md) | 2026-12-24 | 只有 `met` 得分，缺的与判不了的都算 0，疑似钻规则整题归零；判官 GPT-5.6 Luna xhigh，没有拿人工标注验过 | 计分政策与判官型号 |
| B24 | [Browser Use 的 WebVoyager 报告](https://browser-use.com/posts/sota-technical-report) | 2026-12-24 | 去掉 55 题，在 586 题上 89.1%；失败与不确定的由人改判 | 说明这个数为什么不能与 643 题并排 |
| B20 | [BrowserArena (arXiv:2510.02418v2, Oct 2025)](https://arxiv.org/html/2510.02418v2) | 2026-12-20 | 基于 Chatbot Arena + BrowserUse 的 109 场众包 Elo 活网评测，发现 DeepSeek R1 无视觉输入反登榜首，同时指出 CAPTCHA 与弹窗是主失败源 | 调研评估后因需人工众包投票不可离线复现而未选作主跑道，借鉴其 CAPTCHA/弹窗单列归因口径 |

返回 [课题入口](README.md)。
