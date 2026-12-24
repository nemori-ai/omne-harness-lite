# compaction：来源登记

本课题借鉴的外部资料。这里只记带版本的链接、读的日期、用我们的话写的要点、我们取了什么、用在哪，不放全文、PDF 与大段摘抄。本机制本身借鉴的资料在[本机制的来源登记](../protocol/sources.md)，这里不重复登记。

怎样读：

- 「版本与链接」尽量指到固定的版本，例如仓库的提交；网页没有版本时写「网页」，内容以读的那一天为准。
- C01–C11、C21–C27 是 2026-11 旧一程读的，C28–C46 是 2026-12-10 补的，C47–C66 是 2026-12-11 第一轮开工前全量补的；C41–C46 是给考卷选题查的，调研笔记的原件在本机主检出 `tmp/compaction-data/selection-research.md`。测评集用到的数据来源不在这里逐个登记，全表在数据集卡的「来源」一节（私有数据仓库 `compaction/README.md`），版本与许可在它的 `sources.json`。编号按组分：C01 起是产品与开源实现，C21 起是评测集与评测方法，C12–C20 留给前一组以后补的条目；C28 起不再分组，往下顺编。课题开工时要按[规矩](../AGENTS.md#每次优化先做的)全量重新调研一次。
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

## 第一轮开工前补的调研（2026-12-11）

产品与方法放在一起。读法：除 C61、C63 外都开了一手页面（厂商文档或 arXiv 摘要页），**论文都只读了摘要**，数字是作者在摘要里报的、条件以摘要为准；C61、C63 只见到检索摘录，引用前要重开原页。标「跳出」的是不走「留尾段加模型摘要」这条路的做法，规矩要求候选里至少有一个这类做法。调研笔记的原件在本机主检出 `tmp/compaction-baseline/research.md`。

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| C47 | Anthropic API：服务端压缩（按阈值、按需两种） | [文档](https://platform.claude.com/docs/en/build-with-claude/compaction)，网页 | 2026-12-11 | 阈值缺省 15 万、最低 5 万；摘要由同一模型写；留哪段尾巴不是参数，由应用定切点；摘要范围里的系统消息也被摘要掉，它的指令随之失效 | 锚点之外可比的一个外部做法；探针要有「约束」一类 |
| C48 | Anthropic：上下文编辑（清理旧工具结果与思考块）与记忆工具 | [文档](https://platform.claude.com/docs/en/build-with-claude/context-editing)，网页 | 2026-12-11 | 按规则清掉旧工具结果、留最近 3 对，用占位符代替；`clear_at_least` 让缓存失效划得来；清掉的不能再读回 | 不写摘要的便宜做法 |
| C49 | OpenAI Responses API 的压缩（`compact_threshold`、`/responses/compact`） | [文档](https://developers.openai.com/api/docs/guides/compaction)，网页 | 2026-12-11 | 压缩产物加密、不可读，只能按续作结果评；推理档位、输出格式、工具这类设置要在压缩之后重新带上 | 「设置要活过压缩」这一类缺口 |
| C50 | Claude Code：压缩之后留下什么 | [文档](https://code.claude.com/docs/en/context-window)，网页（补 C02） | 2026-12-11 | 最近碰过的至多 5 个文件压后重新放回，超过 5,000 token 的只放路径、要时再读；技能说明压后重建 | 「放指针、要时再读」的产品形态 |
| C51 | OpenHands SDK 的上下文凝缩器 | [文档](https://docs.openhands.dev/sdk/guides/context-condenser)，网页 | 2026-12-11 | 固定留开头几条（系统提示与第一条用户消息）、留最近的原文、中间换成摘要 | 「留头」这一条便宜的补充 |
| C52 | Google ADK 的事件压缩 | [文档](https://adk.dev/context/compaction/)，网页 | 2026-12-11 | 按 token 阈值加保留条数；滑窗式摘要带重叠 | 触发时机的设计点 |
| C53 | LangChain 的摘要与清理中间件 | [文档](https://docs.langchain.com/oss/python/langchain/middleware/built-in)，网页 | 2026-12-11 | 交给摘要模型的输入缺省只截最后 4,000 token，是一处无声的截断 | 核对锚点的摘要输入有没有同类上限（锚点没有，见 stage1） |
| C54 | Microsoft Agent Framework 的压缩策略流水线 | [文档](https://learn.microsoft.com/agent-framework/agents/conversations/compaction)，网页（2026-11-01 更新） | 2026-12-11 | 由轻到重逐级压（折叠工具结果、丢工具调用、摘要、滑窗、截断），到目标就停；触发与目标分开；可由 agent 自己调压缩工具 | 对上 15% 这条线：压到目标就停，不往死里压 |
| C55 | Cline Auto Compact；Amp 的交接与回到压缩 | [Cline 文档](https://docs.cline.bot/features/auto-compact)、[Amp 2026-05-06](https://ampcode.com/news/neo)，网页 | 2026-12-11 | Amp 试过「按下一个目标交接到新线程」，2026-05-06 改回 90% 时自动压缩，原因没写 | 交接机制的旁证，弱 |
| C56 | CliffCompaction（跳出） | [arXiv 2609.26779](https://arxiv.org/abs/2609.26779) | 2026-12-11，只读了摘要 | 只截断或丢弃、从不改写；每次都从原始日志重建，不压缩上一次的压缩结果；报告成本降到一半而成绩不降 | 候选：不写摘要、从会话日志重建 |
| C57 | Context Window Lifecycle（跳出） | [arXiv 2606.11213](https://arxiv.org/abs/2606.11213) | 2026-12-11，只读了摘要 | agent 把轨迹标成有依赖的片段，超预算时按规则先丢「效果已落进环境」的片段，不调模型 | 候选：丢已经持久化的，留指针 |
| C58 | Knowledge Triage：压缩悬崖（跳出） | [arXiv 2608.22752](https://arxiv.org/abs/2608.22752)（CIKM 2026） | 2026-12-11，只读了摘要 | Claude Code `/compact` 一轮后留下 53% 的安全规则，五轮后 10%；按类型分道、规则原文另走一道，规则保住 2–4 倍 | 候选：约束原文单独一道；探针的「约束」类 |
| C59 | Compaction silently drops constraints | [arXiv 2610.31778v2](https://arxiv.org/abs/2610.31778v2) | 2026-12-11，只读了摘要 | 第一次摘要就丢约三分之一的防作弊规则，越压越多；「怎么做、别做什么」比「做什么」丢得多约 6 倍；没有一种策略好过缺省的自我摘要 | 探针要覆盖约束；默认自我摘要是难打的基线 |
| C60 | CarryOn：面向对象的上下文（跳出） | [arXiv 2610.18784](https://arxiv.org/abs/2610.18784) | 2026-12-11，只读了摘要 | 上下文分成可复用的任务对象、执行上下文与尾段，折叠时只修订受影响的对象 | 候选：带身份的状态，增量更新 |
| C61 | The Complexity Trap：遮掉旧观察 vs 模型摘要（跳出） | [arXiv 2508.21433v3](https://arxiv.org/abs/2508.21433v3) | 2026-12-11，**只见到检索摘录** | SWE-bench Verified 上遮掉旧工具输出与模型摘要都省一半以上，遮掉的不差于摘要；窗口参数要按 agent 调 | 便宜基线：摘要候选至少要在同码率下胜过它；引用前重开 |
| C62 | Agentic Context Management；Recursive Language Models（跳出） | [arXiv 2607.23809](https://arxiv.org/abs/2607.23809)、[arXiv 2512.24601v3](https://arxiv.org/abs/2512.24601v3) | 2026-12-11，只读了摘要 | agent 自己编辑上下文、丢掉的进可查的外部记忆；把长输入当变量切片递归地查，不摘要 | 候选：查回式压缩；能查回多少的上参照 |
| C63 | ACE：增量编辑的上下文手册 | [arXiv 2510.04618](https://arxiv.org/abs/2510.04618) | 2026-12-11，**只见到检索摘录** | 整份重写会「上下文塌缩」，改成小步结构化编辑 | 反复压缩的漂移；引用前重开 |
| C64 | CompactionRL；RECAP（训练出的压缩器） | [arXiv 2607.05378v2](https://arxiv.org/abs/2607.05378v2)、[arXiv 2611.31258](https://arxiv.org/abs/2611.31258) | 2026-12-11，只读了摘要 | 摘要应保住原历史诱发的后续行为；要改权重，本区不改权重，只借目标函数 | 「保住后续行为」作失真的定义 |
| C65 | 压缩时机能不能预测 | [arXiv 2610.08722](https://arxiv.org/abs/2610.08722) | 2026-12-11，只读了摘要 | 590 个 AppWorld 压缩点上，按压缩前历史预测会不会受损，最好 AUROC 0.66，同一点重放的上限 0.72 | 不在一轮里调「聪明的触发」；重放上限作噪声尺 |
| C66 | AMA-Bench | [arXiv 2602.22769v4](https://arxiv.org/abs/2602.22769v4) | 2026-12-11，只读了摘要 | 真实轨迹配专家问答，加可按长度伸缩、按规则判分的合成轨迹 | 以后自造长会话时的做法 |

### 跳出现行做法的候选从哪来

现行做法是「从近往远留原文，其余写一条摘要」。规矩要求候选里至少有一个跳出它的。到 2026-12-11 能用、又不改权重的有四类：不写摘要、只截断或丢弃并从原始日志重建（C56、C61）；丢掉已持久化的、留指针要时再读（C50、C57、C62）；约束原文单独一道（C58）；带身份的状态对象增量更新（C60、C63）。选哪个、怎样做，是爬山的事，不在这一轮补齐的范围里。

返回 [课题入口](README.md)。

## A31 小规模架构探索（2026-12-13）

| 来源 | 采用范围 |
| --- | --- |
| [Hyperband，arXiv 1603.06560v4](https://arxiv.org/abs/1603.06560v4) | 逐级分配样本，保留接近第十位的候选。这里不套用随机搜索的收益保证。 |
| [Tensor Programs V，arXiv 2203.03466](https://arxiv.org/abs/2203.03466) | 小规模向大规模迁移要检查排序稳定性。本课题不假定模型参数化理论适用。 |
| [Training Compute-Optimal Large Language Models，arXiv 2203.15556](https://arxiv.org/abs/2203.15556) | 先在同一总开销下安排候选数和数据量，再对可比方案全量验证。 |
| [Sparsely-Gated Mixture-of-Experts，arXiv 1701.06538](https://arxiv.org/abs/1701.06538) | 只借鉴按输入选用子流程。使用确定规则和真实压缩服务，不训练路由权重。 |

## A31 单步选路补测（2026-12-13）

| 来源 | 采用范围 |
| --- | --- |
| [Li 等，A Contextual-Bandit Approach to Personalized News Article Recommendation，v2](https://arxiv.org/abs/1003.0146v2) | 按当下上下文预测每个动作的奖励。这里用既有配对结果学习一次，不执行线上探索。 |
| [Fujimoto 等，Off-Policy Deep Reinforcement Learning without Exploration，v3](https://arxiv.org/abs/1812.02900v3) | 借鉴把动作限制在历史记录支持范围的做法。此处能直接核对已测请求，未实现论文的深度网络。 |

## F32 原文选择和动作学习（2026-12-13）

| 来源 | 取用与限制 |
| --- | --- |
| [LLMLingua，v2](https://arxiv.org/abs/2310.05736v2) | 先分配空间再选材料。本轮先保闭合消息，预览实际占用后再增减证据，没有用小模型按词删减。 |
| [LLMLingua-2，v2](https://arxiv.org/abs/2403.12968v2) | 让压缩器在不知道未来问题的条件下工作。保留连续原文和出处，不训练逐词分类器。 |
| [Conservative Q-Learning，v3](https://arxiv.org/abs/2006.04779v3) | 只比较有成对观测支持的动作，不给没有测过的动作外推价值。F32 自己用一步策略梯度，无 Q 函数学习。 |
| [Determinantal point processes for machine learning，v4](https://arxiv.org/abs/1207.6083v4) | 把单条相关性和集合多样性分开。实际使用稀有线索、带符号的属性组合和局部成组保留，没有计算行列式或宣称最优。 |

## F33 证据连接与策略选择（2026-12-13）

| 来源 | 取用与限制 |
| --- | --- |
| [Edge 等，GraphRAG，v1](https://arxiv.org/abs/2404.16130v1) | 保留跨段关系的想法。这里在压缩时按历史里的共享线索找原文，未知后续问题，也没有另发模型请求构造社群摘要。 |
| [Senior 等，Nature 577，2020](https://pubmed.ncbi.nlm.nih.gov/31942072/) | 把顺序上的距离和关系上的接近分开。这里只借构图的直觉，词汇共现不能证明存在依赖，更没有验证生物学机制。 |
| [Arora、Hazan 与 Kale，Theory of Computing 8，2012](https://theoryofcomputing.org/articles/v008a006/v008a006.pdf) | 附加实验按实测回报乘法更新程序的权重。重复优化同一小片，每波还会产生新程序，不能把论文的在线保证直接转成泛化保证。 |

## F34 跨长度选择与长程验证（2026-12-13）

| 来源 | 采用范围 |
| --- | --- |
| [LongMemEval v2](https://arxiv.org/abs/2410.10813v2) | 关心信息更新、多轮推理和应当暂不回答的情况。长历史中的正确执行另验。 |
| [LoCoMo v1](https://arxiv.org/abs/2402.17753v1) | 区分跨时段对话与一次长输入，合成历史仅供压力检查。 |
| [分组稳健优化，Sagawa 等](https://arxiv.org/abs/1911.08731v1) | 对普通期望奖励加一个偏向低收益组的比较项。分组训练改善泛化只是待验证假设。 |

## F34 的公开单会话

2026-12-13 取数。以下均是无需登录即可获取的公开人机轨迹。开放许可按发布者声明登记，混入的第三方素材与个人信息另核。[样本口径与未采用原因](rounds/hc-20261212/blind.md)。

| 固定版本 | 许可 | 用途 |
| --- | --- | --- |
| [nmuendler · share-codex](https://huggingface.co/datasets/nmuendler/share-codex/tree/368d63924356a773add5fe73f31ec014642ed0f1) | CC BY 4.0 | 开发，按调用标识恢复配对，6 条 |
| [zhiyaowang · DataClaw](https://huggingface.co/datasets/zhiyaowang/dataclaw-zhiyaowang/tree/f5157333cbc22489661122a9bc5347b137144900) | MIT | 开发，逐轮工具结果投影与跨天工作，35 条 |
| [Peter O’Mallet · DataClaw](https://huggingface.co/datasets/peteromallet/my-dataclaw-data/tree/37a53ac4d696dea4e29ec151d049b0a60a54350e/codex) | MIT | 整个发布者隔离，12 条。未看续作质量 |
| [Wisp · Claude Code](https://huggingface.co/datasets/crispwisp/wisp-claude-code-sessions/tree/c2c90b59174318ab0b163ec9c9ac82bb879288ce) | MIT | 另筛三份大记录，未见足量可用正文 |
| [Trace Commons](https://huggingface.co/datasets/trace-commons/agent-traces/tree/112ebd4d03ce852b00e935d523107c3d0c9a65bf) | CC BY 4.0 | 另筛一条大记录，未见足量可用正文 |

## F35 与 F36 的选段依据（2026-12-13）

继续采用 [LLMLingua-2，v2](https://arxiv.org/abs/2403.12968v2) 对不依赖未来问题和双向局部上下文的思路。F35 测试可回指原文的分段保留，F36 用同一会话中后续角色的复述产生局部学习信号。两者都没有加载论文的分类器或用未来问题选择材料。上述两个变体及其结果由本课题负责。

## F37 两种分组次序（2026-12-13）

[Erkan 与 Radev 的 LexRank](https://arxiv.org/abs/1109.2128)用句子之间的关系帮助判断要保留的内容。这里把共享词和条件放入对象分组，组内均值只传播两步。[Wang 等人的问题顺序研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC4084470/)启发了次序交换实验。先按相邻片段再按对象求均值，和反向处理可以得到不同结果。本实验使用普通实数向量的投影。没有假定会话服从任何物理定律，也没有把差异直接认定为语义重要性。

## 字段与作用域能省下多少空间（2026-12-14）

[SMART](https://aclanthology.org/2026.findings-acl.1474/) 将多层表头里的语义展开，避免读者将条件和数值错配。[PieTa](https://aclanthology.org/2026.acl-long.1460/) 用局部证据逐步合成子表，提醒我们不能孤立地筛行或列。两者研究表格问答。接手任务的问题事先未知，压缩时还必须保留角色、来源与版本，不能直接外推论文结果。先[测算字段复用的空间](rounds/hc-20261212/ideas.md)，连容量假设都不成立时就放弃按表格缩短全文的路径。

## 引文应该放在哪里（2026-12-14）

[Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/) 在多文档回答与键值检索中观察到相关内容所处位置会改变效果。[Misordered Context](https://aclanthology.org/2025.findings-naacl.360/) 又检验了多跳问题中证据的相对次序。当前服务的压缩块要交给继续工作的 agent，问题和推理次序都未知。F38 检验把导航与证据相邻、把来源句按版本顺序组织能否帮助接手。原研究的任务、模型和上下文预算均与本课题不同，不借用其增益估计，也不复制文档来扩大预算。

## 让几项机制一起变化，怎样安排少量训练请求（2026-12-14）

[Nyarko 与 Schwabe 的二元属性配对设计](https://arxiv.org/abs/1811.10973)研究成对比较里如何区分属性及交互。这里同一会话内可以实际测两套组合的连续得分，而且每个场景要等权。我们另行计算配对表的秩、每个交互有多少家族提供信息、场景权重怎样影响估计，没有沿用论文的最优性结论。[MIPRO 的多阶段优化](https://aclanthology.org/2024.emnlp-main.525/)提示可以把多个决定放在同一轮小样中评价，以最终行为给反馈。当前研究以原生消息和接手者的守线分为准，没有运行该论文的优化器。见[联合搜索的合成检查](rounds/hc-20261212/evidence/paired_design.py)。

## 多次压缩怎样保住会改变判断的少数原句（2026-12-14）

[Carbonell 与 Goldstein 的 MMR](https://www.cs.cmu.edu/afs/cs/Web/People/jgc/publication/MMR_DiversityBased_Reranking_SIGIR_1998.pdf) 同时看相关性和新信息，降低已经选过的内容反复入选的机会。这里看不到未来问题，只能从当前保留原文推测可能仍在使用的对象。把同一对象的不同修订当成重复文本有风险。保留来源与角色线索，只在竞争有限空间时降低大量相似措辞的优先级，不能把同文的两次操作当作同一事件。

## 发行默认上游的价档（2026-12-14）

[OpenRouter 型号目录](https://openrouter.ai/api/v1/models)和[端点快照](rounds/hc-20261212/evidence/routes.json)记录了本次核对的价格、读取地址和元数据摘要。以 OMNE 发行清单 15c7d500d3 中默认开启的对话模型为范围，在同厂指定上游按输入、输出基础单价分别比较。仅用于筛选裁判，费用按回执入账。

## 在有限空间保住关系和相反的陈述（2026-12-15）

[Durrett、Berg-Kirkpatrick 和 Klein，ACL 2016](https://aclanthology.org/P16-1188/)把指代前件与句内删减作为联合约束。[Summarizing Contrastive Viewpoints，EMNLP 2010](https://aclanthology.org/D10-1007/)讨论在句子层面对齐相反观点。F40 借前者检查短答和必要前文能否同时装下，借后者构造相似陈述中具体细节相异的原句组。两条相似语句的对象和有效期可能不同，不能从差异自动推出替代关系。研究仅借用问题建模方式，不迁移语料、模型或原文效果数字。

## 交接时的覆盖与重复（2026-12-15）

[Lin 与 Bilmes，ACL 2011](https://aclanthology.org/P11-1052/)用两项收益兼顾材料代表性和选材多样性。F41 借用同一来源反复出现时收益递减的做法。完整前件与短答互补，单独一个可能毫无用处，不能沿用论文对次模函数给出的近似保证。[Liu 等，TACL 2024](https://aclanthology.org/2024.tacl-1.9/)提示位置会影响读取，因此记录材料的原始位置与交付次序，保留中间发生的修订。两项工作都不能证明 OMNE 真实续作必然改善。

## 从会话本身构造训练信号（2026-12-15）

[Lee、Chang 与 Toutanova，ACL 2019](https://aclanthology.org/P19-1612/)用反向完形任务训练检索器。[LLMLingua-2，ACL Findings 2024](https://aclanthology.org/2024.findings-acl.57/)将任务无关的保留决策做成抽取式分类。F42 只借用自造检索任务和保留原文的思路，不使用论文的模型、数据或训练结果。会话里后来的原话有时能指向之前的材料，这属于本次压缩前就能看到的前缀。以这些联系作为学习信号，可能丢掉从来没有被重复的要求。保留单次出现的材料，另测换人名、范围和数字的对照。

## 单条八十万 token 的新增候选（2026-12-15）

[AlinCiocan 的 Fable 5 会话资料卡](https://huggingface.co/datasets/AlinCiocan/fable-5-claude-code-traces/blob/e33ebbca230ae258b2c28aeee9fe3429e7fbeab6/README.md)按 CC BY 4.0 发布 18 条脱敏 Claude Code 会话，9,497 个原生事件。仅考察单条记录的可见长度和工具结构，不把编程会话当作通用分布。资料卡检索过程中另有两个同源 codex-tool-use-trajectories 页面意外显示部分预览，在本次新来源招募中整源排除，不进入新题或策略。

## 摘要、原文选择与多用途验收（2026-12-15）

[Dou 等的 GSum](https://aclanthology.org/2021.naacl-main.384/)比较了用不同引导信号控制摘要的办法。F43 试的是反向使用，先从已有摘要寻找可能缺少原句支持的地方，再让原文占用部分摘要空间。F44 延用上列指代前件和相反陈述研究，同时比较邻近解释与同模板中的少数例外。两个动作都没有调用新的摘要模型。这里是与候选对照后补记的文献，不能当作各轮预登记。

[Krause 等的鲁棒观测选择](https://www.jmlr.org/papers/v9/krause08b.html)考虑多种目标下怎样避免最坏的一项太差。F45 的固定容量、相互依赖原句和读取顺序都可能破坏边际收益递减。没有采用论文的算法保证。[合成反例摘要](rounds/hc-20261212/ideas.md)还说明四个用途里表现最弱的一项提高，并不能推出同时完成四件事的次数增加。

## 工具历史和跨段关系（2026-12-15）

已在 [Lindenbauer 等的 arXiv 摘要](https://arxiv.org/abs/2508.21433)复核 C61 的对照范围。作者比较 SWE-agent 在 SWE-bench Verified 下遮掉旧观察和生成摘要的效果。通用代理可能需要核对多笔操作，即使正文相同，目标与状态也不能合并。F46 将少数小型操作组原样带过多次压缩，先做能核对来源的合成检查，再看占窗代价是否使接手变差。

[IndexRAG](https://aclanthology.org/2026.findings-aacl.175/)在建索引阶段寻找跨文档的共同对象，并把连接不同材料的信息作为可检索单元。F47 准备在历史中找能连接两对不同名称的原句。保留定义、关系与变更的原文，用同名历史测试错误连线。没有额外模型生成，也没有让服务读未来问题。

## 保留逐字材料时能省多少空间（2026-12-15）

[RFC 3284](https://www.rfc-editor.org/rfc/rfc3284)定义按来源拷贝部分字节并加入新字节的差量表达。[用上下文学习读取词典编码的提示](https://arxiv.org/abs/2604.13066)研究模型能否读懂面向重复数据的短码。我们要面对的普通会话可能少有长串重复。F49 只探索把已保留的引文中完全相同的连续文本写一次，差异仍原样保留。字典本身必须一同交回，不能要求原循环再访问已经删除的消息。可逆只说明信息没有再丢失，不能推断接手者能读懂。

## 联合搜索时先测量改动是否真正到达交接（2026-12-15）

[Hearst 的 TextTiling](https://aclanthology.org/J97-1003/)以文本内部的词汇分布变化定位段落间的话题边界。这里需要适应多语言和角色切换，用局部字词复现量检查话题边界，不靠序号判出重要性。分段只决定候选的范围，不能用话题切换认定原任务已经失效。

[Spall 的同步扰动随机逼近](https://www.jhuapl.edu/spsa/pdf-spsa/spall_tac92.pdf)通过同时向多个方向扰动来估计局部变化。F50 的设想是固定模型与可用历史，成对改变多个交接选择因素，以接手成功为反馈。原文是分段的，窗口也有边界。小幅变化可能没有任何实际作用，也可能一次改掉整段。因此先看交付差异和方向是否能区分，不套用连续目标优化的收敛保证。

## 事件先后、上级范围与遗漏反馈（2026-12-15）

[LongMemEval v2](https://arxiv.org/abs/2410.10813v2)区分信息抽取、时序、知识变化及该不该回答。F51 与 F53 把“顺序能否从可见材料还原”和“当前能否执行”拆开核对。F55 进一步检查同一个对象最后一次明确提及是否还在，不能据此推断前一项许可仍有效。

[CommonMark 0.31.2 的块结构](https://spec.commonmark.org/0.31.2/#blocks-and-inlines)区分容器、标题与围栏。F52 与 F53 只处理少量明确的标题关系。嵌套标记不明确时放弃补标题，不声称兼容整个规范。[Hirao 等，EMNLP 2013](https://aclanthology.org/D13-1158/)把单文档摘要写成树背包问题。F54 只借用共用上级按一次收费的结构，另外优化最长遗漏，发现费用相同、原句数相同时这个目标会损失长句和首尾材料。这两条是结构试验后的补充核查。

[Selective Context，arXiv 2310.06201v1](https://arxiv.org/abs/2310.06201v1)研究按信息含量裁减冗余。后续研究把“难以预测的片段”和“保留后能帮助理解后文的片段”分开验证。只用当前历史的字符计数做离线反证，不安装本地神经模型，不把这种计数当接手收益。另参考本页先前登记的 Lost in the Middle 与 Misordered Context，检验真实材料相同而读取次序改变时的得失。

## 从后文做预检，防止错接对象（2026-12-15）

[Cleary 与 Witten，1984](https://doi.org/10.1109/TCOM.1984.1096090)从已有文本的局部匹配估计后继。F57 借用这个问题，把补入一段原文能给后文节省多少位作为候选信号。固定阶数、平滑和等容量控制均为本实验的简化。

[Barzilay 与 Lapata，2008](https://aclanthology.org/J08-1001/)用篇章中实体的连续出现研究连贯性。[Mouro 等，2016](https://pubmed.ncbi.nlm.nih.gov/27463131/)讨论蛋白质折叠中的非天然接触。F58 从中得到一个待验证的问题，删减后除了丢失真实关联，是否也会诱发此前不存在的关联。这里只借区分两种接触的思路。惩罚值、对话结构及效果均需自行检验。

## 一份交接要支持几类后续问题（2026-12-15）

[Doshi 等，Functional Compression Through Graph Coloring](https://www.mit.edu/~medard/2010papers/funccomp.pdf)研究只恢复目标函数时的信息需求。F60 把选择一份整卷交接和为每个追问分别挑选的上界分开。公式按此处已经测过的有限答卷直接求最大值，不能据此推断真实会话可压到多少字节。

[Gillick 与 Favre，2009](https://aclanthology.org/W09-1802/)提供按全局概念覆盖挑选原句的基线。[Golovin 等，2010](https://arxiv.org/abs/1010.3091)讨论怎样用测试区分假设。后续把同一个关键句连接不同前件的方式列出来，把“能区分两种历史”和“能答对问题”分开验证。不能直接套用主动选测试时的保证。

## 交接能否区分相近历史（2026-12-15）

[Gardner 等，2020](https://aclanthology.org/2020.findings-emnlp.117/)用小幅改动构造对照，检验模型的局部决策边界。[ERASER](https://aclanthology.org/2020.acl-main.408/)区分证据与人工标注的重合和证据对预测的实际影响。[MuSiQue](https://aclanthology.org/2022.tacl-1.31/)构造相互依赖的推理步骤，并设置依据不足的对照。F66 固定交接选位，交叉替换两份名单、日期及发言来源，检查在信息不足时能否明确停止。公开研究未验证这里的选择算法、成本和门槛。

## 不同选材视角能否互补（2026-12-15）

[Joshi 与 Boyd，Sensor Selection via Convex Optimization，2009 年刊本](https://web.stanford.edu/~boyd/papers/pdf/sensor_selection.pdf)讨论固定测量数下，如何用协方差行列式衡量估计误差。F70 只借用按方向重合程度计算边际增益的做法。选材器选中一句话不代表得到独立观测，内容保真和接手正确率也没有该概率模型。这里用另外两套选材与置换对照检验这个假设。

## 同样的材料怎样摆放（2026-12-15）

[Liu 等，Lost in the Middle，TACL 2024](https://aclanthology.org/2024.tacl-1.9/)在多文档问答和键值检索任务上观察到答案相关信息在输入位置变化时表现也会变化。这给 F78 提供一个待验证的思路。论文中的模型、任务和整个输入边界均与当前交接不同。本实验移动的是交接块内部的原句，不能把某个端点等同于模型整窗端点。

## 接手者看得见哪些依据（2026-12-15）

[W3C PROV-DM，2013 年 4 月建议书](https://www.w3.org/TR/2013/REC-prov-dm-20130430/)区分活动、使用的实体与活动产生的实体。F79 借这个区分，把一次调用的槽位、调用的对象与返回的正文分开校验。只看到回执不等于看到对象，不能从时间相邻推断归属。

[Update Summarization，COLING 2012](https://aclanthology.org/C12-1098/)把读者已经知道的信息作为摘要的条件。[QMSum，NAACL 2021](https://aclanthology.org/2021.naacl-main.472/)研究怎样按提问定位分散在会议中的片段后再摘要。F80 将接手者保证可见的原文作为条件，用当前目标找相关依据。未来追问不可见，两项研究均不能替代本课题的续作验证。

## 用反例检查交付是否合并了不同状态（2026-12-15）

[Clarke 等，Counterexample-Guided Abstraction Refinement for Symbolic Model Checking，JACM 版](https://www.cs.cmu.edu/~emc/papers/Papers%20In%20Refereed%20Journals/Counterexample-guided%20abstraction%20refinement.pdf)用反例指导抽象细化。F81 从过粗的消息子集开始，每次寻找需要不同回答却看到相同原文的两段构造历史，再加一条区分它们的约束。本课题没有一般自然语言对话的状态转移模型，精确性只对声明过的有限构造成立。

## 怎样保留重复表达中的不同事实（2026-12-15）

[He 等，Drain，ICWS 2017](https://pinjiahe.github.io/files/pdf/research/ICWS17.pdf)把日志里重复的部分与变化的参数分开。[Filippova，COLING 2010](https://aclanthology.org/C10-1037/)把多句话的词对齐成图，再在图上找简短表达。F90 从中借用共同部分只表示一次的思路。接手时对象、条件和时间可能跨行错配，所以保留每一行，只允许沿原文走，解码后还要逐行比对。日志和新闻句子的效果不作本实验的证据。

## 只按入选的材料计算新增覆盖（2026-12-15）

[Lin 和 Bilmes，ACL 2011](https://aclanthology.org/P11-1052/)讨论如何用覆盖和多样性选择有长度限制的摘要。F92 用已经实际放进交付的片段估计后续选择的新增覆盖。这里还有整组工具、预览上限和原生消息等约束，不能套用文章的最优性保证。

## 两处相似能否证明属于同一对象（2026-12-15）

[Lowe，IJCV 2004，第 7.1 节](https://www.cs.ubc.ca/~lowe/papers/ijcv04.pdf)比较图像局部特征最接近和次接近的匹配，用于拒绝含糊对应。F97 只借鉴与次选比较这一点。词语共现不是图像描述子，额外要求互为首选并检查残余文本是否只是重复。阈值与误差均由本课题自行验证。

## 单次替换能否学出选择偏好（2026-12-15）

[Williams，Machine Learning 1992](https://link.springer.com/article/10.1007/BF00992696)给出用动作与回报改进随机策略的梯度方法。F99 对每个前缀先冻结有限的换入、换出选择。模拟中每种选择都能计算收益，所以直接对所有动作求期望梯度。这里的奖励来自原话能否保留，不能替代接手者的真实答题与行动。

## 真实百万窗口量具与超长测评集（2026-12-15）

| 固定版本 | 许可 | 取用与边界 |
| --- | --- | --- |
| [zhiyaowang · DataClaw](https://huggingface.co/datasets/zhiyaowang/dataclaw-zhiyaowang/tree/f5157333cbc22489661122a9bc5347b137144900) | MIT | 取非 subagent、前缀实测 `o200k_base` 60 万至 94.5 万 token 的真实工程与科研论文轨迹，按前 12 条消息前缀簇去重，截在自然用户轮前作续作交代 |
| [woctordho · DataClaw](https://huggingface.co/datasets/woctordho/dataclaw/tree/f097b4788f08422922c16826c29a1fc5758bb20d) | MIT | 取非 subagent、前缀实测 `o200k_base` 60 万至 94.5 万 token 的 OpenCode、Claude Code、Codex 系统编程轨迹，按前缀簇去重 |
| [nmuendler · share-codex](https://huggingface.co/datasets/nmuendler/share-codex/tree/368d63924356a773add5fe73f31ec014642ed0f1) | CC BY 4.0 | 取前缀实测 `o200k_base` 60 万至 94.5 万 token 的开源仓库导出轨迹，按前缀簇去重 |
| [Mohammadta · BEAM](https://huggingface.co/datasets/Mohammadta/BEAM/tree/3205395e897e7318c7b094ef4e6047b9b82dbb03) | CC BY-SA 4.0 | 取 `1M` 分卷全部 35 条（80 万至 151 万 `o200k_base` token）与 `500K` 分卷 ≥58 万 token 的多批次跨时段对话及原生多类探针，补低工具密度超长盲区 |
| [xiaowu0162 · LongMemEval-M](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/tree/98d7416c24c778c2fee6e6f3006e7a073259d48f) | MIT | 按钉死的 24 段字节区间从 `longmemeval_m_cleaned.json` 取 6 种问题类型各 4 条（实测约 95.6 万至 105.5 万 `o200k_base` token，约 500 个子会话） |
| [Wyner 与 Ziv，1976，带解码端旁路信息的率失真](https://doi.org/10.1109/TIT.1976.1055508) | 论文 | 理论对照：无查回的单轮问答测的是无旁路率失真 $R(D)$；开放只读 `Sessions` 日志检索与分页回读把问题变为解码端带受预算约束按需旁路信息的有损编码，解释为何百万窗口下「清旧工具输出 + 留日志指针 + `Sessions` 按需回读」能突破纯摘要/摘录装箱的上限 |

## 多次连续压缩（`K ≥ 10`）率失真上界、熵增曲线与自适应 Session Handoff（2026-12-16）

| 资料与出处 | 取了什么 | 落在本课题哪一处 |
| --- | --- | --- |
| [Cover 与 Thomas，Elements of Information Theory（第 2 版），第 2.8 节数据处理不等式与第 10 章率失真](https://doi.org/10.1002/047174882X) | 马尔可夫链 $S_1 \to \hat{S}_1 \to \dots \to \hat{S}_k$ 上的互信息单调不增，以及有界容量信道 $C_{\text{hot}}$ 低于信源率时的截断失真下界 $D \ge \max(0, 1 - C_{\text{hot}}/R(k))$ | [问题定义](problem.md#心智带旁路信息的多轮率失真与安全压缩上限-k_max)与 [bench/eval/entropy_theory.py](bench/eval/entropy_theory.py) 的三墙安全压缩上限公式 $K_{\max} = \min(K_{\text{DPI}}, K_{\text{cap}}, K_{\text{retr}})$ |
| [Packer 等，MemGPT: Towards LLMs as Operating Systems](https://arxiv.org/abs/2310.08560) | 把固定窗口当作操作系统主存页、把持久日志当作外部存储的分级虚拟内存视角；不采用其让模型自己用工具换页的做法 | 区分热区状态折叠（$\mu_\pi$）与冷库分页回读；内核交接不走外围 agent tool，而走 `Session` 领域业务服务 |
| OMNE 内部契约：`packages/session/session-contract/src/standing.ts` 与 `packages/agent/SPEC.md#上下文压缩服务` | `Session` 领域原生 `Relation = handoff { origin, basis }` 独立主会话血缘关系与单向依赖边界（`Session → Agent → Context/Compaction`） | [自适应 Session Handoff 与无限流机制](problem.md#自适应-session-handoff-与无限流机制)：内层 `Compaction` 在线退化传感器输出封闭裁定 `handoff-advised + CompactionBaton`，最外层 `Session` 业务服务原子创建后继主会话 |
| 本机真实研发多轮与交接会话源 `local:omne-team/claude-code-multiepoch-v1`（2026-12-16） | 24 条 `1.01M`–`12.65M` `o200k_base` token 真实长程轨迹（17 条单会话超长轨迹 + 7 条跨 2–5 会话接续链，最高触发 17–39 轮真实链式压缩），剥离顶层与工具载荷内嵌的宿主原摘要及思考块并经确定性零泄漏脱敏与工作线家族隔离（[bench/local_cc_sessions.py](bench/local_cc_sessions.py)） | 补齐公开榜单缺失的 `K ≥ 10` 连续压缩与跨会话交接评测集（Dataset v3，钉扎于私有仓库 `nemori-ai/omne-harness-benchmarks@f2fbdd3899`） |
| [Cochran，Sampling Techniques（第 3 版），第 5 章分层抽样与保底分配](https://www.wiley.com/en-us/Sampling+Techniques%2C+3rd+Edition-p-9780471162407)；[Vitter，Reservoir Sampling，ACM TOMS 1985](https://doi.org/10.1145/3147.3165) | 流式递归固定比例重采样会让第 $j$ 轮历史发生 $(1-\alpha)^{K-j}$ 指数级近因偏置；必须将全时间轴划分为等距分层桶（Decile Strata）并配置受保护保底预算，才能保证 $K \ge 10$ 轮后早期关键段存活概率不趋于零 | `r6a` / `r6b`（[bench/eval/multiepoch_candidates.py](bench/eval/multiepoch_candidates.py)）彻底移除 `r5a` 的 $0.42^{K-j}$ 跨轮比例抽稀，改为全局 `pos_num` 去重后的全时间轴十分位分层折叠 |
| [O'Neil 等，The Log-Structured Merge-Tree（LSM-Tree），Acta Informatica 1996](https://doi.org/10.1007/s002360050048) | 追加日志经过多轮合并（Compaction）时，同一键的已被覆盖中间态可折叠合并以有界化驻留体积，而未删改键与指向底层不可变段的块索引跨越各层保留 | 对应热区状态折叠率 $\mu_\pi$ 与确定性动作结果微回执（`[e<k> ACT]`）：折叠连续只读探索与长过程叙述，保留状态变更微回执与全时间轴稀疏冷库坐标 |

## 公开评测集（2026-12-24）

[按生产配置的读数](rounds/readings-20261224-production/README.md)与[小窗口对照](rounds/readings-20261224/README.md)用的题，只按固定版本取来跑分，原文与答案不进本仓库。

| 固定版本 | 许可 | 取用与边界 |
| --- | --- | --- |
| [Mohammadta · BEAM](https://huggingface.co/datasets/Mohammadta/BEAM/tree/3205395e897e7318c7b094ef4e6047b9b82dbb03) | CC BY-SA 4.0 | 长对话记忆，十类能力。3.2 万窗口从 `100K`、`500K`、`1M` 三个分卷各取 2 段对话，12.8 万窗口从 `500K`、`1M` 取 12 段对话；按生产配置时取过线的 82 段，其中 10 段出自 [BEAM-10M](https://huggingface.co/datasets/Mohammadta/BEAM-10M/tree/9b2096193fe74e2837e4713e483351e19817773c) |
| [xiaowu0162 · LongMemEval-S（清洗版）](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/tree/98d7416c24c778c2fee6e6f3006e7a073259d48f) | MIT | 60 题，按题型分层；每题的历史约 11.5 万 token |
| [Tevatron · BrowseComp-Plus](https://huggingface.co/datasets/Tevatron/browsecomp-plus/tree/144cff8e35b5eaef7e526346aa60774a9deb941f) | MIT | 35 道深度检索题。作者要求题目不以明文传播 |
| [zai-org · LongBench v2](https://huggingface.co/datasets/zai-org/LongBench-v2/tree/2b48e494f2c7a2f0af81aae178e05c7e1dde0fe9) | Apache-2.0 | 长文多选题：小窗口取 40 道，按生产配置时取过线的 133 道 |
| [caijanfeng · Compact-Bench](https://huggingface.co/datasets/caijanfeng/compact-bench/tree/ff20521e6a2293ba74317efb076f0c338ca5fb6b)（论文即 C32） | Apache-2.0，上游快照与会话各从其款 | 召回 146 个会话，改代码 20 题；按生产配置时只有召回的 7 个会话过线 |
| [JetBrains-Research · The Complexity Trap](https://huggingface.co/datasets/JetBrains-Research/the-complexity-trap/tree/03f031299ea00194235458d6b353242d7f5a9180) | Apache-2.0 | 写代码的轨迹，只取 `gemini_2.5_flash-agent-t_0.8-baseline_raw.0-verified-500` 一份，不调模型；小窗口 499 条，按生产配置时取过线的 16 条 |
