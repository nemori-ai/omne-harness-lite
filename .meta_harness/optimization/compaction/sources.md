# compaction：来源登记

本课题借鉴的外部资料。这里只记带版本的链接、读的日期、用我们的话写的要点、我们取了什么、用在哪，不放全文、PDF 与大段摘抄。本机制本身借鉴的资料在[本机制的来源登记](../protocol/sources.md)，这里不重复登记。

怎样读：

- 「版本与链接」尽量指到固定的版本，例如仓库的提交；网页没有版本时写「网页」，内容以读的那一天为准。
- 下面各条是 2026-11 的旧一程读的，课题开工时要按[规矩](../AGENTS.md#每次优化先做的)全量重新调研一次，新的条目接着往下编号。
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
| C24 | OpenAI GDPval v1 | [研究与公开子集](https://openai.com/index/gdpval/)，网页 | 2026-11-24 | 44 种职业 1,320 项交付任务，开放 220 项。数据卡没有许可声明 | 只借任务形状；数据不进仓库、不外发 |
| C25 | Databricks OfficeQA | [仓库与数据许可](https://github.com/databricks/officeqa)，网页 | 2026-11-24 | 沿地图找到正确的期次、页、表头与单位再答；Full 与 Pro 重叠，不能互作开发集与测试集 | 办公查证题；切片按家族 |
| C26 | Adyen 与 Hugging Face：DABstep | [任务与数据](https://huggingface.co/datasets/adyen/DABstep)，CC-BY-4.0 | 2026-11-24 | 约 450 道需联读结构化数据与业务文档的分析题，Easy、Hard 分开报 | 数据场景的续作题；保留署名 |
| C27 | Harvey Legal Agent Benchmark（LAB） | [公开材料](https://github.com/harveyai/harvey-labs)，MIT | 2026-11-24 | 案卷、待交付的工作成果与评分规则；逐条查引用、版本、例外与适用范围 | 法律场景的续作题；官方的双模型评分不能直接跑 |
| C28 | Design Arena | [designarena.ai](https://www.designarena.ai/)，网页 | 2026-12-10 | 众包的设计评测：同一交代下两份产物匿名并排、人投票，用 Bradley-Terry 估分；类别有网站、UI 组件、幻灯、移动应用、数据可视化、SVG、logo、3D、游戏等，每类一张榜。类别清单各处说法不一，用前到官网核 | [问题定义](problem.md#场景)里设计与审美、游戏设计与开发两个场景的类别与评分器形状 |

返回 [课题入口](README.md)。
