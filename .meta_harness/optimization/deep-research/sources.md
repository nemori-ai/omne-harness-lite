# 深度调研：来源登记

只记带版本的链接、读的日期与我们取了什么。读的日期都是 2026-12-28。

| 编号 | 资料 | 版本与链接 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- |
| R01 | Meituan LongCat Team，LongCat-DeepResearch Technical Report，2026 | [arXiv 2609.36071v1](https://arxiv.org/pdf/2609.36071) | 模型不变只换 harness，DRB II 从 33.1 到 48.7。做法是先浅搜再定提纲，各节由独立的上下文研究并写成稿，机械拼接，只做局部修改。单人写全篇、去掉提纲的评审各掉约 3 到 4 分；去掉编辑几乎不掉分 | 提示词的「定计划」「分工」「写结果」 |
| R02 | AI21，Merging weak agents into a state-of-the-art deep researcher，2026 | [网页](https://www.ai21.com/blog/merging-weak-agents-into-a-state-of-the-art-deep-researcher/) | 把七份 38 到 45 分的独立报告两两合并，得 64.4。说明主要的失分是漏，不是错；合并时要保住两边的每个事实 | 「拼起来，不重写」 |
| R03 | Chen 等，A-MapReduce: Executing Wide Search via Agentic MapReduce，2026 | [arXiv 2602.01331v2](https://arxiv.org/pdf/2602.01331) | 大表先定行的集合，再按行分批并行填格；去掉分批掉得最多 | 「分工」里表格的做法 |
| R04 | Anthropic，How we built our multi-agent research system，2025 | [网页](https://www.anthropic.com/engineering/multi-agent-research-system) | 按问题大小定投入；派活写清目标、范围与交付；子 agent 把成果写进文件，只回一个路径；先宽后窄地搜；偏向原始出处 | 「定计划」「找与读」「分工」 |
| R05 | DeepResearch Bench II，2026 | [arXiv 2601.08536v3](https://arxiv.org/html/2601.08536v3)、[仓库](https://github.com/imlrz/DeepResearch-Bench-II) | 评测集与评分口径；事实找回的标准占四分之三，所以分数主要由它定 | [问题定义](problem.md) |
| R06 | WideSearch，2025 | [arXiv 2508.07999](https://arxiv.org/pdf/2508.07999) | 评测集与评分口径 | [问题定义](problem.md) |

返回 [课题入口](README.md)。
