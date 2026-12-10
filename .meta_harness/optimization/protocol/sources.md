# 本机制的来源登记

本机制（[方法论文](README.md)）借鉴的外部资料。每个课题的外部资料登记在那个课题自己的 `sources.md` 里，不在这里。

只记带版本的链接、读的日期、用我们的话写的要点、我们取了什么、用在哪；不放全文、PDF 与大段摘抄。

怎样读：「版本与链接」尽量指到固定的版本（论文的版本号、仓库的提交）；网页没有版本时写「网页」，内容以读的那一天为准。「用在哪」指方法论文的章节。

## 冻结权重之外的优化

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| S01 | MiniMax，《MiniMax Code: Harness Engineering for Agent Efficiency》 | [提交 40d3c79bb1 的 PDF](https://github.com/MiniMax-AI/minimax-code/blob/40d3c79bb192d0d87f79e0b8a05eac6c2dc69b64/docs/MiniMax_Code_Technical_Report.pdf)，2026-12-08 | 2026-12-10 | 同一个冻结模型只调 harness；事先写定的非劣门槛与六格判定表；双速迭代（人读过的诊断片上快转，收敛了才上全量与不相交的留出）；开发重叠逐个写明；评分器改版不覆盖旧判定、发版前存档重放；跨型号的增益比，补型号毛病的垫片会被更强的型号吸收；折算读数配敏感性网格；每个杠杆配一个防它作弊的读数；分母是排了的全部 | 2.5、3、4.4、5.4 |
| S02 | GEPA: Reflective Prompt Evolution Can Outperform Reinforcement Learning（ICLR 2026） | [arXiv 2507.19457v2](https://arxiv.org/abs/2507.19457v2) | 2026-12-09 | 候选从执行轨迹的反思里来；在自己历次尝试的 Pareto 前沿上选 | 5.2 |
| S03 | DSPy 文档：优化总览 | [overview.md @0ccdb1415c](https://github.com/stanfordnlp/dspy/blob/0ccdb1415caefc9a0d10adf98cd4a2d74387ce4a/docs/docs/learn/optimization/overview.md) | 2026-12-10 | 多数提示词优化器容易对小训练集过拟合，训练与验证按 20% 对 80% 分 | 2.1、4.4 |
| S04 | DSPy 文档：优化器 | [optimizers.md @c85fae85e5](https://github.com/stanfordnlp/dspy/blob/c85fae85e5dbf504d7fe46042cd88b93e3787023/docs/docs/learn/optimization/optimizers.md) | 2026-12-10 | 程序的模块图固定，只优化模块的提示词与示例；MIPROv2 要 200 条以上与 40 次以上试验以防过拟合 | 2.1 |
| S05 | DSPy 源码：MIPROv2 | [mipro_optimizer_v2.py @790d5affaf](https://github.com/stanfordnlp/dspy/blob/790d5affaff8e35a89a637e4181deeb7c7cd2d28/dspy/teleprompt/mipro_optimizer_v2.py) | 2026-12-10 | 每次用 35 条的小批筛候选，每 5 步整评一次 | 2.5 |
| S06 | Agentic Context Engineering（ACE，ICLR 2026） | [arXiv 2510.04618v3](https://arxiv.org/abs/2510.04618v3) | 2026-12-09 | 上下文当作不断累积的手册，增量改；反复整段重写会把细节磨掉（context collapse），也会偏向过度简短（brevity bias） | 5.2 |
| S07 | DeepMind，AlphaEvolve | [博客](https://deepmind.google/discover/blog/alphaevolve-a-gemini-powered-coding-agent-for-designing-advanced-algorithms/)，网页 | 2026-12-09 | 程序库加自动评估器；只在量得准的地方成立 | 5.2 |
| S08 | Automated Design of Agentic Systems（ADAS） | [arXiv 2408.08435v2](https://arxiv.org/abs/2408.08435v2) | 2026-12-09 | 候选写成代码，进一个不断增长的档案，后面的候选读这个档案 | 5.2 |

## 评测与统计

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| S09 | Lakens，Equivalence Tests: A Practical Primer（2017） | [doi:10.1177/1948550617697177](https://doi.org/10.1177/1948550617697177) | 2026-12-10 | 不显著不等于没差别；事先定最小有意义的差，用双单侧检验（TOST，等于看 90% 区间是否整个落在界内） | 3.2 |
| S10 | Dwork 等，The reusable holdout（Science，2015） | [doi:10.1126/science.aaa9375](https://doi.org/10.1126/science.aaa9375) | 2026-12-09 | 调优集与留出集的结果差在容差以内时报调优集的数，不花留出预算 | 4.4 |
| S11 | Blum 与 Hardt，The Ladder（2015） | [arXiv 1502.04585](https://arxiv.org/abs/1502.04585) | 2026-12-09 | 只在好过一个台阶时才更新最好成绩 | 4.4 |
| S12 | Miller，Adding Error Bars to Evals（2024） | [arXiv 2411.00640v1](https://arxiv.org/abs/2411.00640v1) | 2026-12-09 | 相关的题要用聚类标准误；比较用逐题配对的差；事先算功效 | 3.3 |
| S13 | Anthropic，Demystifying evals for AI agents（2026-01-09） | [工程博客](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)，网页 | 2026-12-09 | 从真实失败造题；判结果不判过程；饱和的套件转成回归套件 | 4.5、5.4 |
| S14 | Rodriguez 等，Evaluation Examples are not Equally Informative（ACL 2021） | [ACL Anthology 2021.acl-long.346](https://aclanthology.org/2021.acl-long.346/) | 2026-12-10 | 用项目反应理论同时估每条数据的难度与区分度；所有模型都做错的条目多半是标注问题 | 4.2 |
| S15 | Kiela 等，Dynabench（NAACL 2021） | [arXiv 2104.14337](https://arxiv.org/abs/2104.14337) | 2026-12-10 | 持续写当前系统做错的例子，数据集跟着系统一起变难 | 4.5 |
| S16 | Singh 等，Global MMLU（2024） | [arXiv 2412.03304v2](https://arxiv.org/abs/2412.03304v2) | 2026-12-10 | 翻译过来的测评带着文化偏差，MMLU 有 28% 的题要特定文化的知识；译文要由懂这种语言的人核对 | 4.3 |
| S17 | Yao 等，τ-bench（2024） | [arXiv 2406.12045](https://arxiv.org/abs/2406.12045) | 2026-12-10 | 用模型扮演的用户量 agent；同一题多跑几次量可靠性 | 2.4 |
| S18 | Center for Open Science，Preregistration | [cos.io/prereg](https://www.cos.io/initiatives/prereg)，网页 | 2026-12-09 | 同一份数据不能既生成假设又检验假设；偏离预先登记的地方单独记 | 5.3 |
| S19 | Gebru 等，Datasheets for Datasets | [arXiv 1803.09010v8](https://arxiv.org/abs/1803.09010v8) | 2026-12-09 | 数据说明书的形状：动机、构成、怎么采的、建议的用法 | 4.1 |
| S20 | Chen 等，How is ChatGPT's behavior changing over time?（2023） | [arXiv 2307.09009v3](https://arxiv.org/abs/2307.09009v3) | 2026-12-09 | 托管模型会悄悄变：同一题三个月内从 84% 掉到 51% | 5.4 |
| S21 | Kohavi 等，Trustworthy Online Controlled Experiments（2020），第 21 章 | [章节页](https://www.cambridge.org/core/books/abs/trustworthy-online-controlled-experiments/sample-ratio-mismatch-and-other-trustrelated-guardrail-metrics/8DBB0F59AC7729D7BC6B94690DB9CCD5)，只读了章节摘要 | 2026-12-09 | 一个总判据加守门读数；分流比例对不上说明管道有错 | 3.1 |

## 数据的存放与加载

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| S22 | Hugging Face datasets 文档：Structure your repository | [v5.2.0 的页面](https://huggingface.co/docs/datasets/v5.2.0/en/repository_structure) | 2026-12-10 | 数据集卡头的 `configs` 列出子集，每个子集按切片列文件；切片名可以自定；`load_dataset` 读本地目录也照卡头走 | 4.6 |
| S23 | Hugging Face Hub 文档：Dataset Cards | [网页](https://huggingface.co/docs/hub/datasets-cards) | 2026-12-10 | `README.md` 就是数据集卡；YAML 卡头写名字、语言、标签；正文写数据怎么来的、偏差与局限 | 4.1、4.6 |
| S24 | Hugging Face datasets 文档：Create an audio dataset | [v5.2.0 的页面](https://huggingface.co/docs/datasets/v5.2.0/en/audio_dataset) | 2026-12-10 | AudioFolder：音频文件旁边一份 `metadata.jsonl`，用 `file_name` 指音频；大批音频可打成 WebDataset 的 tar 包 | 4.6 |
