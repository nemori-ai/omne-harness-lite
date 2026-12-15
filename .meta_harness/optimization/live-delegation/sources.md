# live 委托：来源登记

本课题借鉴的外部资料与数据来源。只记带版本的链接、读的日期、我们取了什么、用在哪。

怎样读：
- 「核过」写「原文」，表示读过原文的那几句；写「元数据」，表示只核了版本、许可与能否下载；写「记忆」，表示凭记忆引的经典文献，这次没有重读，拿它下结论之前先核原文。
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
| D13 | Green、Swets，信号检测论 | *Signal Detection Theory and Psychophysics*，Wiley，1966 | 2026-12-14 | 灵敏度 d′ 与判据 c 分开报 | knobs.md 理论对照；读数 | 记忆 |
| D14 | Horvitz，混合主动界面的原则 | CHI 1999，[doi:10.1145/302979.303030](https://doi.org/10.1145/302979.303030) | 2026-12-14 | 做、问、不做三个动作由把握与代价定 | 标签里的 `clarify` | 元数据 |
| D15 | Blackwell，实验的比较；Marschak、Radner，团队的经济理论 | *Ann. Math. Statist.* 24(2)，[doi:10.1214/aoms/1177729032](https://doi.org/10.1214/aoms/1177729032)，1953；Yale University Press，1972 | 2026-12-14 | 目标一致时更多的事实不会让理想的决策者变差 | 能力交代「只写事实」对「事实加指令」的对照 | 元数据 |
| D16 | Clark、Brennan，交流中的共同基础 | *Perspectives on Socially Shared Cognition*，APA，1991 | 2026-12-14 | 承接的表示要有对应的动作 | 观测 `claimed` | 记忆 |
| D17 | Iqbal、Bailey，智能通知管理的效果 | CHI 2008，[doi:10.1145/1357054.1357070](https://doi.org/10.1145/1357054.1357070) | 2026-12-14 | 通知攒到任务的间歇点再给 | 写入规则的候选 | 元数据 |
| D18 | Watson、Pelli，QUEST | *Perception & Psychophysics* 33(2)，[doi:10.3758/BF03202828](https://doi.org/10.3758/BF03202828)，1983 | 2026-12-14 | 自适应取点找阈值 | 找决策窗口的边界 | 元数据 |
| D19 | Birattari 等，F-Race | GECCO 2002 | 2026-12-14 | 候选同场比、差的早停 | 候选多时的筛选 | 记忆 |
| D35 | Christakopoulou、Mourad、Matarić，Talker-Reasoner 架构 | [arXiv:2410.08328](https://arxiv.org/abs/2410.08328)，2024-10-10 | 2026-12-14 | 快的负责说、慢的负责想与办 | 开场交代的候选写法 | 元数据 |
| D36 | Wu、Liu、Wu、Duan、Chen，*X-Live: Concurrent Speaking and Acting in Real-Time Voice Agents* | [arXiv:2612.14829v1](https://arxiv.org/abs/2612.14829v1)，2026-12-09 | 2026-12-15 | 前后台双智能体架构里前台同一生成流兼顾开口说话与触发动作会产生相互干扰，需精简前台角色指令并给出清晰动作地图以消除犹豫延迟 | 联合第三轮 `jr03`：剥离后台回合教案（-69%）并保留动态子命令地图降委托时延 | 元数据 |
| D37 | Xu、Xu、Liu、Wang，*Voice Agents: From Auditory Intelligence to Auditory Agency* | [arXiv:2611.29465v1](https://arxiv.org/abs/2611.29465v1)，2026-11-22 | 2026-12-15 | 流式语音连着持久状态与工具执行时，必须把听觉感知到有状态行动及会话收尾安全放在同一因果接口下联合评测 | `live-delegation × live-hangup` 双课题多目标帕累托评测器 `joint-compare.mjs` | 元数据 |
| D38 | Bhosale 等，*DuplexWorld-Omni: Live benchmarking of full-duplex audio-visual agents on everyday tasks* | [arXiv:2612.14354v1](https://arxiv.org/abs/2612.14354v1)，2026-12-09 | 2026-12-15 | 多阶段全双工任务中用户中途改口与意图转向时，实时对话与动作执行的联合计分 | 欲挂又止临时追加需求（`j10tune/j10hold/j10fresh`）双标签评测 | 元数据 |
| D39 | Button，*Moving out of Closings*（*Talk and Social Organisation* Ch. 5） | [doi:10.2307/jj.33169485.9](https://doi.org/10.2307/jj.33169485.9)，1987 | 2026-12-15 | 电话收尾序列中的跳出收尾（moving out of closings）分类：回头补问与第一声道别后的全新请求突转（drastic movement / doorknob reversal） | 欲挂又止同句回马枪与静默窗抢救两类十语种对抗集设计及前台反悔续话契约 | 元数据 |
| D40 | Robinson、Heritage，*How patients understand physicians' solicitations of additional concerns* | *Health Communication*，[doi:10.1080/10410236.2014.960060](https://doi.org/10.1080/10410236.2014.960060)，2015 | 2026-12-15 | 收尾前征询措辞与最后时刻追加诉求（doorknob concerns）的序列组织特征 | 预收尾征询后的追加请求消歧与委托触发 | 元数据 |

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
