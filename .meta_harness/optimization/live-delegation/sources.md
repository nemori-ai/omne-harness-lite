# live 委托：来源登记

本课题借鉴的外部资料与数据来源。只记带版本的链接、读的日期、我们取了什么、用在哪。

怎样读：
- 「核过」写「原文」，表示读过原文的那几句；写「元数据」，表示只核了版本、许可与能否下载。
- 数据来源的固定版本、sha256 与许可类别，以数据仓库 `live-delegation/sources.json` 为准。本页只说取了它什么。

## 任务定义、读数与统计

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 | 核过 |
| --- | --- | --- | --- | --- | --- | --- |
| D01 | OpenAI，语音 agent 评测指南 | 网页：[cookbook voice_agent_evaluation](https://developers.openai.com/cookbook/examples/audio/voice_agent_evaluation) | 2026-12-14 | 「委托准确率」的三种情形（必须交、不许交、可选）；「委托在办时的沉默」；确定性的检查优先于评判模型 | problem.md「标签与观测」 | 原文 |
| D02 | NVIDIA，When2Call | [arXiv:2504.18851](https://arxiv.org/abs/2504.18851)，NAACL 2025 | 2026-12-14 | 四分法：自己答、调用工具、问清楚、说做不到；调用之外另量「编出工具结果」的比例 | `forbidden` 的细分 | 元数据 |
| D03 | OpenAI，GPT-Live 的委托与工具 | 网页：[live-delegation](https://developers.openai.com/api/docs/guides/live-delegation) | 2026-12-12、2026-12-14 | `session.thinking.append` 的语义；委托只由通话模型发起 | 现行做法；P0 的假设 | 原文 |
| D04 | EVA-Bench | [arXiv:2605.13841](https://arxiv.org/abs/2605.13841) | 2026-12-14 | pass@k 与 pass^k：看「时好时坏」 | 读数「可靠度」 | 元数据 |
| D05 | Full-Duplex-Bench v3 | [arXiv:2604.04847](https://arxiv.org/abs/2604.04847) | 2026-12-14 | 语音对语音的工具调用评测，含不流利的说法与时延读数；说完到开口与说完到调用分开报 | 读数「时延」 | 元数据 |
| D06 | OpenAI，GPT-Live 的会话 | 网页：[live-conversations](https://developers.openai.com/api/docs/guides/live-conversations.md) | 2026-12-14 | 上游没有「人这一轮说完」或「回答开始」的事件；写入的确认在会话时间线走到这段内容末尾时才到 | 写入时刻只能由传输层从转写增量与委托事件推断 | 原文 |
| D07 | OpenAI，`gpt-live-1.1` 模型页 | 网页：[models/gpt-live-1.1](https://developers.openai.com/api/docs/models/gpt-live-1.1) | 2026-12-14 | 活跃会话每分钟 $0.05 | 读数「花费」 | 原文 |
| D08 | Gardner 等，用对比集评测局部的决策边界 | [arXiv:2004.02709](https://arxiv.org/abs/2004.02709)，Findings of EMNLP 2020 | 2026-12-14 | 最小对立对：只改一两处，标签就翻 | rubric.md「自检」 | 元数据 |
| D09 | Lakens，等价检验 | [doi:10.1177/1948550617697177](https://doi.org/10.1177/1948550617697177)，2017 | 2026-12-14 | TOST 与事先登记的 ε | 判定的参数（与优化区方法论文同源） | 元数据 |
| D10 | NIST SP 800-142，组合测试 | [PDF](https://nvlpubs.nist.gov/nistpubs/legacy/sp/nistspecialpublication800-142.pdf)，2010 | 2026-12-14 | 两两覆盖数组 | 数据计划「轴」 | 元数据 |

## 理论：写入时刻是什么老问题

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 | 核过 |
| --- | --- | --- | --- | --- | --- | --- |
| D11 | Sacks、Schegloff、Jefferson，话轮转换 | *Language* 50(4)，[doi:10.1353/lan.1974.0010](https://doi.org/10.1353/lan.1974.0010)，1974 | 2026-12-14 | 话轮转换的相关位置：下一位说话人在这里决定做什么 | 把「决定窗口」看成话轮转换处 | 元数据 |
| D12 | McFarlane，打断的协调 | *HCI* 17(1)，[doi:10.1207/S15327051HCI1701_2](https://doi.org/10.1207/S15327051HCI1701_2)，2002 | 2026-12-14 | 打断的四种协调方式：立即、协商、居中调度、排定 | 写入规则的候选：现行是「立即」，推迟到决定之后是「居中调度」 | 元数据 |

## 数据来源

许可类别照优化区规矩分：开放、非商用、没有许可、仅限研究。全部在 2026-12-14 实测过不登录能下载。

| 编号 | 数据 | 版本 | 许可类别 | 我们取了什么 |
| --- | --- | --- | --- | --- |
| D20 | MASSIVE 1.1（Amazon） | GitHub `alexa/massive@f966f21` 的 S3 包 | 开放（CC BY 4.0） | 八种语言的真实助手请求（由英文翻译而来），按 R 重标 |
| D21 | MInDS-14（PolyAI） | HF `PolyAI/minds14@40ce77c` | 开放（CC BY 4.0） | en、fr、ru、ko、zh 的真人电话录音（8 kHz），银行业务请求，归 R-08 |
| D22 | When2Call（NVIDIA） | HF `nvidia/When2Call@0582f77` | 开放（CC BY 4.0） | 能力边界上的请求，改写成口语 |
| D23 | BFCL 的不相关条目 | HF `gorilla-llm/Berkeley-Function-Calling-Leaderboard@61fc060` | 开放（Apache-2.0） | 不该调用工具的请求 |
| D24 | WildChat-1M（AI2） | HF `allenai/WildChat-1M@f12f35c` | 开放（ODC-BY） | 真实用户的请求措辞，钉住会话编号 |
| D25 | ScreenQA（Google） | GitHub `google-research-datasets/screen_qa@1dfdbcc` | 开放（CC BY 4.0） | 针对屏幕的问题，作屏幕类的种子 |
| D26 | WebArena | GitHub `web-arena-x/webarena@dce0468` | 开放（Apache-2.0） | 网页任务，作屏幕类的种子 |
| D27 | OSWorld | GitHub `xlang-ai/OSWorld@10f830d` | 开放（Apache-2.0） | 桌面任务，作屏幕类、文件类的种子 |
| D28 | Mind2Web（训练集） | HF `osunlp/Mind2Web@17ece8e` | 开放（CC BY 4.0） | 网页任务的措辞 |
| D29 | Qulac | GitHub `aliannejadi/qulac@89d1562` | 开放（MIT） | 含糊的请求，归 R-10 |
| D30 | AmbigQA | HF `sewon/ambig_qa@e969d01` | 开放（CC BY-SA 3.0） | 含糊的问题，归 R-10、R-15 |
| D31 | FLEURS（Google） | HF `google/fleurs@70bb2e8` | 开放（CC BY 4.0） | 九种语言的真人朗读，只作声学参照 |
| D32 | HKCanCor | GitHub `fcbond/hkcancor@39aeadf` | 开放（CC BY 4.0） | 粤语口语，只用来校粤语的自然度 |
| D33 | Speech-MASSIVE（FBK）训练与验证 | HF `FBK-MT/Speech-MASSIVE@ff792fe` | 非商用（CC BY-NC-SA 4.0） | ar、fr、ko、ru 的真人朗读，只进「合成与真人」的诊断片 |
| D34 | SLURP | GitHub `pswietojanski/slurp@8eb1654`；音频 Zenodo 4274930 | 文本开放；音频非商用 | 英语真人录音，只进诊断片 |

排除的：
- STOP：许可要点击同意，并且禁止派生。
- Common Voice：2025 年 10 月起要登录才能下载。
- 新加坡国家语音语料库原件：要提交申请表。
- Speech-MASSIVE 的测试集、OSWorld v2：要授权才能下载。
- ClariQ：没有许可，只作措辞的参考，不进数据。

返回 [课题入口](README.md)。
