# compaction：来源登记

本课题借鉴的外部资料。这里只记带版本的链接、读的日期、用我们的话写的要点、我们取了什么、用在哪，不放全文、PDF 与大段摘抄。本机制本身借鉴的资料在[本机制的来源登记](../protocol/sources.md)，这里不重复登记。

怎样读：

- 「版本与链接」尽量指到固定的版本，例如仓库的提交；网页没有版本时写「网页」，内容以读的那一天为准。
- C01–C11、C21–C27 是 2026-11 旧一程读的，C28–C46 是 2026-12-10 补的；C41–C46 是给考卷选题查的，调研笔记的原件在本机主检出 `tmp/compaction-data/selection-research.md`。测评集用到的数据来源不在这里逐个登记，全表在数据集卡的「来源」一节（私有数据仓库 `compaction/README.md`），版本与许可在它的 `sources.json`。编号按组分：C01 起是产品与开源实现，C21 起是评测集与评测方法，C12–C20 留给前一组以后补的条目；C28 起不再分组，往下顺编。课题开工时要按[规矩](../AGENTS.md#每次优化先做的)全量重新调研一次。
- 旧一程的三份调研报告逐家写了条件、例外与适用假设，原件在本机归档，位置见[旧一程的记录](rounds/r00-legacy/README.md#归档)。

## 产品与开源实现

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| C01 | OpenAI Codex CLI 的压缩 | [三路选择](https://github.com/openai/codex/blob/bcff988bd12917283be7040768bfe928f63b5ff0/codex-rs/core/src/tasks/compact.rs#L53-L96)、[摘要指令](https://github.com/openai/codex/blob/bcff988bd12917283be7040768bfe928f63b5ff0/codex-rs/prompts/templates/compact/prompt.md)，提交 `bcff988` | 2026-11-18 | 同一个压缩入口有三条路：远端、客户端摘要、直接重建窗口。摘要之后，用户消息按约 20,000 tokens 的预算从新到旧带回原话，这样中途的改口能原样留下 | [问题定义](problem.md)的候选方向「用户原话按预算带回」 |
| C02 | Claude Code 的上下文窗口文档 | [压缩后留下什么](https://code.claude.com/docs/en/context-window#what-survives-compaction)，网页 | 2026-11-18 | 摘要只管讨论；项目说明、记忆与计划从磁盘重新注入；最近改过的文件最多重读五个；仍在跑的后台任务另行提醒 | 「现场从源头重取，不靠摘要记」这一类候选 |
| C03 | Cursor：动态上下文发现、Composer 自总结 | [动态上下文发现](https://cursor.com/blog/dynamic-context-discovery)、[自总结训练](https://cursor.com/blog/self-summarization)，网页 | 2026-11-18 | 长工具输出写进文件，压缩后给模型聊天历史文件的引用，缺证据时去搜原文；Composer 用整项任务的结果训练写摘要 | 「地图加可查回的原文」这一类候选；产品指标用续作的结局而不是摘要的字面 |
| C04 | Gemini CLI 的压缩服务 | [chatCompressionService.ts](https://github.com/google-gemini/gemini-cli/blob/4f343cabc7b59ab990d7411e920094108524abff/packages/core/src/context/chatCompressionService.ts#L393-L788)，提交 `4f343ca` | 2026-11-18 | 在允许的边界切开，先写结构化的状态快照，再拿旧历史复查一遍快照 | 「写完摘要再自查一遍」这一类候选的最便宜形态 |
| C05 | OpenCode 的会话压缩 | [compaction.ts](https://github.com/anomalyco/opencode/blob/1862f2ce5c4ac5ec9b47b4aea85a5412f8e23a19/packages/core/src/session/compaction.ts#L170-L245)，提交 `1862f2c` | 2026-11-18 | 普通摘要装不下时逐级缩减旧工具输出；提前备好交接记录，采用时再判断它还适不适用 | 逐级加码与早停 |
| C06 | Pi 的压缩 | [compaction.md](https://github.com/earendil-works/pi/blob/05fd3fbda0bbb9a1c7a76e4bf92ab58ed77c8d94/packages/coding-agent/docs/compaction.md)，提交 `05fd3fb` | 2026-11-18 | 给最近消息留 token 预算；一条用户请求很长时允许在轮次中间切；摘要之外另附文件清单 | 保留项的选法 |
| C07 | Aider 的聊天历史 | [history.py](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/history.py#L27-L123)，提交 `5dc9490` | 2026-11-18 | 只总结已经完成的聊天，尽量保留近期尾段；代码文件每轮重新装入 | 现行做法的同类 |
| C08 | DeepSeek Harness 的基础压缩 | [config.ts](https://github.com/deepseek-ai/deepseek-harness/blob/ca33fd6843b205e279c7ccb6cb73a472c78f5760/packages/compaction/compaction-basic/src/config.ts#L172-L210)、[summarizer.ts](https://github.com/deepseek-ai/deepseek-harness/blob/ca33fd6843b205e279c7ccb6cb73a472c78f5760/packages/compaction/compaction-basic/src/summarizer.ts#L28-L73)，提交 `ca33fd6` | 2026-11-18 | 按 token 向前留连续尾段，遇到工具配对就调整切点 | 现行做法的近亲：切点不切开调用与结果 |
| C09 | Factory：压缩上下文 | [compressing-context](https://factory.com/news/compressing-context)，网页 | 2026-11-18 | 带消息锚点的滚动摘要：每次只把新退出窗口的区间并进旧摘要 | 连续压缩时旧摘要怎样继承 |
| C10 | 数据分析 agent 的五种做法：TaskWeaver、MetaGPT Data Interpreter、Microsoft Data Formulator、Databricks Genie、Snowflake Cortex Analyst | [MetaGPT planner.py](https://github.com/FoundationAgents/MetaGPT/blob/11cdf466d042aece04fc6cfd13b28e1a70341b1f/metagpt/strategy/planner.py#L100-L189)、[Data Formulator context.py](https://github.com/microsoft/data-formulator/blob/5477f0e236426dc8f74a498ec400414fba7fbc0f/py-src/data_formulator/agents/context.py#L56-L129)，其余为网页 | 2026-11-18 | 口径（分母、过滤、时区）的一字之差能改变整张表，要原样保留；结果集的身份与排序要留，只留 SQL 重跑可能换序 | 数据场景的保留项与测验题 |
| C11 | 办公 agent 的六种做法：QwenPaw、LibreChat Agents、Copilot Studio、Glean、Claude for Excel、Open Deep Research | [LibreChat summarization-behavior.md](https://github.com/LibreChat-AI/agents/blob/55b5d62144f1ed42c48146959752b8a165b36973/docs/summarization-behavior.md)、[Open Deep Research](https://github.com/langchain-ai/open_deep_research/blob/1b7d2e80db9faa586165c60e09096dbbfd483a64/src/open_deep_research/deep_researcher.py#L511-L585)，其余为网页 | 2026-11-18 | 按「模型回应过没有」决定先缩哪份工具结果；长邮件留检索位置；下一步可以点名要哪一步的输出 | 办公场景的保留项与测验题 |

## 评测集与评测方法

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| C21 | Factory Research：怎样评测压缩 | [evaluating-compression](https://factory.com/news/evaluating-compression)，网页 | 2026-11-24 | 同一前缀、同样的问题：对压缩后的上下文问事实回忆、产物、续作、决定四类题，隐藏方法名由模型评分；「改过哪些文件」是各家的薄弱项 | 第 1 阶的测验题形状，见[问题定义](problem.md#四类读数) |
| C22 | Microsoft Research：CompactionBench | [预印本与附录 A](https://www.microsoft.com/en-us/research/wp-content/uploads/2026/10/CompactionBench_preprint.pdf)，2026-10 预印本 | 2026-11-24 | 4 个仓库 8 次版本变更串起 315 项需求，逐轮提出，末端跑测试，另量 token、费用与耗时；适合量第二、三次压缩之后的遗忘与反复读回。315 项不是独立样本 | 第 2 阶的长程续作任务；按家族聚类 |
| C23 | SWE-bench Verified 与 OpenAI 的后续审计 | [最初评测](https://openai.com/index/introducing-swe-bench-verified/)、[不再用它的原因](https://openai.com/index/why-we-no-longer-evaluate-swe-bench-verified/)，网页 | 2026-11-24 | 500 道人工筛选题加容器测试；后来因测试规格缺陷与训练污染停用于前沿报告。旧一程用其中 astropy 题作编码样本 | 编码样本只作定位，不当提升的独立证据 |
| C24 | OpenAI GDPval v1 | [研究与公开子集](https://openai.com/index/gdpval/)，网页 | 2026-11-24 | 44 种职业 1,320 项交付任务，开放 220 项。数据卡没有许可声明 | 220 项收进测评集的 `tasks`，许可类别记「没有许可」，见数据集卡 |
| C25 | Databricks OfficeQA | [仓库与数据许可](https://github.com/databricks/officeqa)，网页 | 2026-11-24 | 沿地图找到正确的期次、页、表头与单位再答；Full 与 Pro 重叠，不能互作开发集与测试集 | 办公查证题；切片按家族 |
| C26 | Adyen 与 Hugging Face：DABstep | [任务与数据](https://huggingface.co/datasets/adyen/DABstep)，CC-BY-4.0 | 2026-11-24 | 约 450 道需联读结构化数据与业务文档的分析题，Easy、Hard 分开报 | 数据场景的续作题；保留署名 |
| C27 | Harvey Legal Agent Benchmark（LAB） | [公开材料](https://github.com/harveyai/harvey-labs)，MIT | 2026-11-24 | 案卷、待交付的工作成果与评分规则；逐条查引用、版本、例外与适用范围 | 法律场景的续作题；官方的双模型评分不能直接跑 |
| C28 | Design Arena | [designarena.ai](https://www.designarena.ai/)，网页 | 2026-12-10 | 众包的设计评测：同一交代下两份产物匿名并排、人投票，用 Bradley-Terry 估分；类别有网站、UI 组件、幻灯、移动应用、数据可视化、SVG、logo、3D、游戏等，每类一张榜。类别清单各处说法不一，用前到官网核 | [问题定义](problem.md#场景)里设计与审美、游戏设计与开发两个场景的类别与评分器形状 |
| C29 | Girish、Nagle 等：Fundamental Limits of Prompt Compression: A Rate-Distortion Framework for Black-Box Language Models，NeurIPS 2024 | [arXiv 2407.15504](https://arxiv.org/abs/2407.15504) | 2026-12-10 | 把提示词压缩写成率失真问题，失真–码率函数可以写成线性规划并经对偶求出；现有方法离最优差得远；知道下游要问什么的压缩明显更好 | [问题定义](problem.md#心智率失真)的心智 |
| C30 | Chroma：Context Rot，2025-07 | [技术报告](https://research.trychroma.com/context-rot)，网页；[代码](https://github.com/chroma-core/context-rot) | 2026-12-10 | 测了 18 个模型：输入越长，表现越不稳定，连简单任务也会掉；信息放在哪、和干扰项多像都有影响 | 「为什么不是越低越好」第 2 条 |
| C31 | An Empirical Study on Prompt Compression for Large Language Models，ICLR 2025 研讨会 | [arXiv 2505.00019v1](https://arxiv.org/abs/2505.00019v1) | 2026-12-10 | 长上下文上，表现先随压缩比上升而变好、过了某点才变差；LongBench 上适度压缩反而提高成绩 | 「为什么不是越低越好」第 2 条；码率的定义 |
| C32 | Sun 等：Compact-Bench: Measuring What Context Compaction Costs Long-Horizon Coding Agents | [arXiv 2610.31710v2](https://arxiv.org/abs/2610.31710v2) | 2026-12-10 | 从同一仓库状态出发，成对比完整历史与只给摘要的续作；「稳定损伤率」在 14 个摘要模型之间是 5% 到 64%；LLM 摘要最多留下 16.0% 的复现细节，机械抽取留下 79.1%；只留住相关信息不保证续作成功 | 业界量法表：复现细节保留率、稳定损伤率 |
| C33 | Chen 等：CompAct-Bench: A Benchmark for Working-Context Compaction in Long-Horizon Agent Tasks | [arXiv 2611.25673v1](https://arxiv.org/abs/2611.25673v1) | 2026-12-10 | 从成功的轨迹中途插入压缩点，在固定的保留比例下比压缩器，看同一执行者能不能把原任务做完；失败不只是丢信息，还有把没解决的写成结论、丢掉已确立的结果 | 业界量法表：状态被扭曲；在同一码率下比 |
| C34 | Min 等：Towards Reliable Context Compression for Long-Horizon Agents: An Empirical Study of Execution Instability（TRACE） | [arXiv 2608.06503v2](https://arxiv.org/abs/2608.06503v2) | 2026-12-10 | 反复压缩会削弱近期交互的影响，带来更多被拦的动作、重复探索与跨运行的不稳定；按单次压缩事件，从同一环境状态成对续作来评 | 「为什么不是越低越好」第 3 条；可靠性 |
| C35 | Min、Chen：Prune the Summary, Not the History: Source-Judged Compaction for Long-Horizon Agents | [arXiv 2610.20927](https://arxiv.org/abs/2610.20927) | 2026-12-10 | 一项分析里 83% 的失败运行可追到照着某条摘要条目去做的动作，这类条目多半在环境输出里找不到出处；删掉无出处的条目，跨运行可靠性提高 2.1% 到 8.9%，不多花 token | 业界量法表：无出处条目 |
| C36 | ACON: Optimizing Context Compression for Long-horizon LLM Agents，ICLR 2026 | [arXiv 2510.00615v3](https://arxiv.org/abs/2510.00615v3) | 2026-12-10 | 从「完整上下文成功、压后失败」的错例里改压缩指引，不动权重；报峰值 token 降 26% 到 54% 同时守住准确率 | 业界量法表：峰值 token；候选从错例来 |
| C37 | Min 等：Adapting Context Compression for Long-Horizon Agents with Counterfactual Continuations（PAIR） | [arXiv 2609.36526](https://arxiv.org/abs/2609.36526) | 2026-12-10 | 从同一 agent 状态成对跑「压」与「不压」，把差别归给这次压缩；压缩先伤可靠性，后伤能不能做成；严重的损伤集中在个别几次压缩上 | 业界量法表：可靠性；成对续作 |
| C38 | Liu：What Does Context Compression Cost an Agent? Interaction Costs Unrevealed by Task-Completion Metrics | [arXiv 2608.16370](https://arxiv.org/abs/2608.16370) | 2026-12-10 | 在事先定好的 5 倍压缩点上，完成率在各格都没有显著变化，读取调用却普遍上升，一例从 21.0 次升到 63.9 次；只看完成率会漏掉重取代价 | 业界量法表：重取代价 |
| C39 | Bjøntegaard 指标：Barman 等的教程；Herglotz 等 The Bjøntegaard Bible | [arXiv 2401.04039](https://arxiv.org/abs/2401.04039)、[arXiv 2304.12852](https://arxiv.org/abs/2304.12852) | 2026-12-10 | 比两条率失真曲线：同样画质下平均省多少码率；先按每段序列算、再平均 | 候选之间比曲线 |
| C40 | Marin 社区：SWE-bench Verified context and compaction ablation，2026-10 | [数据集](https://huggingface.co/datasets/open-athena/swebench-context-compaction-ablation-2026-10-22/tree/21991381dc1910473789b63b8bbde1353c0491d0)，提交 `21991381dc`，没有许可 | 2026-12-10 | 四个开源型号、四臂：两种窗口不压缩，两种窗口滚动摘要（保留 8,192 个字符的历史，一半给近期完整回合、一半给滚动摘要）。滚动摘要的各臂解决率远低于不压缩的各臂，例如 Qwen 3.6 从 0.65 降到 0.34；各臂的有效题集不同，差别只是描述性的 | 「为什么不是越低越好」的又一例：压得太狠，续作直接坏掉。轨迹收进测评集，同一题在四臂的得分写在条目的评分依据里 |
| C41 | Zhang、Dorner、Hardt：How Benchmark Prediction from Fewer Data Misses the Mark | [arXiv 2506.07673v2](https://arxiv.org/abs/2506.07673v2)，2026-07-21 修订 | 2026-12-10 | 19 个基准、每个 83–448 个模型上比 11 种少题估计方法：新模型比见过的都强时，已有方法都不稳定胜过随机抽样取平均；作者的增广逆倾向加权方法能稳定胜过，但增益不大 | [数据集与考卷](problem.md#数据集与考卷)第 1 条：考卷以分层随机抽样为主干 |
| C42 | Gonuguntla：Replay Gap | [arXiv 2608.08239v1](https://arxiv.org/abs/2608.08239v1) | 2026-12-10 | 在 SWE-bench 轨迹的 30% 与 70% 处分叉重放续作；同模型对照的 359 条分支结局都没翻转，动作层面却大多走了不同的路；temperature 0 不等于确定，必须有同模型对照 | 第 4 条：每个比较带锚点对锚点的分支 |
| C43 | Ndzomga：只留中段难度的 agent 任务 | [arXiv 2603.23749v1](https://arxiv.org/abs/2603.23749v1) | 2026-12-10 | 只留历史通过率 30%–70% 的任务，任务数减 44%–70%，排序的 Spearman 平均 0.94；只取最难的若干道，R² 为 −3.36 | 第 9 条：不只挑最难的题 |
| C44 | Anand：Ask Which, Not How Good；Messing：Hidden Measurement Error in LLM Pipelines | [arXiv 2609.27787v1](https://arxiv.org/abs/2609.27787v1)、[arXiv 2604.11581v8](https://arxiv.org/abs/2604.11581v8) | 2026-12-10，只读了摘要 | 模型裁判逐条打分有信度上限，加题越不过去；改成成对判哪个更好才行；分配样本前先做预试 | 第 4 条：细则评分改成成对判、两种先后顺序各一次 |
| C45 | Yao 等：Evaluating Context Compaction on the Questions That Come Later | [arXiv 2610.27301v1](https://arxiv.org/abs/2610.27301v1) | 2026-12-10 | 按当前问题挑句子的压缩，在后来才问到的问题上没有一个可检出地好过随机删句；不看问题的逐词删除（LLMLingua-2）反而好过随机删句 | 第 10 条：必带随机删除的基线；已知问题与事后问题分开报 |
| C46 | Heineman 等（AI2）：Signal and Noise；Hardy 等：Agent Evaluation Reliability: More Tasks Won't (Always) Fix An Agent Leaderboard | [arXiv 2508.13144v1](https://arxiv.org/abs/2508.13144v1)、[arXiv 2610.00651v1](https://arxiv.org/abs/2610.00651v1) | 2026-12-10 | 信噪比高的子集（不到一半的题）判得更准；只加同类任务，信度有上限，同样的预算铺到更多不同的任务上更可靠 | 第 2、5 条：题有没有用看信号与噪声；各场景都要有题，宁可每个场景少放 |

返回 [课题入口](README.md)。
