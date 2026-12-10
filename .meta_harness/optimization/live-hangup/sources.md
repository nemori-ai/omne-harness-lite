# live 挂断：来源登记

本课题借鉴的外部资料。只记带版本的链接、读的日期、用我们的话写的要点、我们取了什么、用在哪；不放全文、PDF 与大段摘抄。本机制本身借鉴的资料在[本机制的来源登记](../protocol/sources.md)。

怎样读：网页没有版本时写「网页」，内容以读的那一天为准。

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| L01 | LiveKit Agents 文档：轮次检测 | [文档](https://docs.livekit.io/agents/build/turns/turn-detector/)，网页 | 2026-12-09 | 线按语言各自标定；真正例率与真负例率按语言分开报；等用户说完的时间有上下限 | [问题定义](problem.md)的切片 |
| L02 | Vapi 文档：挂断工具 | [文档](https://docs.vapi.ai/tools/hang-up)，网页 | 2026-12-09 | 模型调挂断工具，加拒绝规则与短语兜底；两种相反的失败：挂不掉与误挂 | 外部对照 |
| L03 | Full-Duplex-Bench v1.5（ICASSP 2026） | [arXiv 2507.23159v4](https://arxiv.org/abs/2507.23159v4) | 2026-12-09 | 时延拆成「停下来的时延」与「答复的时延」分开报 | [问题定义](problem.md)的时延读数 |
| L31 | Sharon, R., Arumugam, M., Hacioglu, K., Stolcke, A. (2026). *Less can be More: What Aspects of Speech Drive End-of-Turn Detection*. | [arXiv:2609.11066v1](https://arxiv.org/abs/2609.11066v1) | 2026-12-10 | 仅靠句法完备的文本嵌入会在多从句轮次的句中停顿处频繁早触发（误报率 74.8%），必须与静默累积时长联合门控；证据越弱所需的静默累积越长 | 第一轮：按证据强度分档的序贯静默钟 |
| L32 | Sharon, R., Hacioglu, K., Stolcke, A. (2026). *Towards Multilingual End-of-Turn Detection using Frozen Speech Encoders*. | [arXiv:2610.39755v1](https://arxiv.org/abs/2610.39755v1) | 2026-12-10 | 冻结多语种骨干上的统一判定头可跨声调与重音语系迁移，但跨语种恒定阈值需在多语种测试集上逐语种核验无退化 | 十语种测评集与逐语种切片护栏 |
| L33 | Liu, Z., Duan, Y., Wu, H., et al. (2026). *XTurnix: Large-Scale Self-Supervised Turn Control through Two-State Binary Decisions*. | [arXiv:2610.04400v1](https://arxiv.org/abs/2610.04400v1) | 2026-12-10 | 轮次控制不能只看孤立单句，应按「听话态」与「说话态」双态建模，在完整前文下分别做二元决策 | 第一、二轮：双侧排空门与带前文的双序收尾自动机 |
| L34 | Liang, J., Li, N., Wang, L., Huang, T., Xu, M. (2026). *JEV-VAD: Efficient Semantic Endpointing via Task-First Conditioning and Decoder-Prefix Pruning*. | [arXiv:2611.15362v1](https://arxiv.org/abs/2611.15362v1) | 2026-12-10 | 语义端点检测存在明确的质量与推理开销边界，裁剪冗余判定层可在守住端点精度的同时降低每次增量的计算成本 | 第二、三轮：守门题合并降 token 开销 |
| L35 | Speko Benchmarks (2026). *Turn-Taking for Voice Agents: What Actually Works in 2026*. | [speko.com](https://speko.com/blog/turn-taking-for-voice-agents)，网页 | 2026-12-10 | 合成语音（TTS）常给未说完的半句赋予句末降调，纯韵律检测在合成语音上失真；生产系统采用置信度自适应耐心窗口并设等待上限，普通音量的简短应答（okay、yeah、行）最易误触发 | 第一、二轮：自适应静默窗口与单字应答的前置提议门控 |
| L36 | Roark (2026). *Testing hangup and end-of-call behavior in voice AI agents*. | [roark.ai](https://roark.ai/blog/testing-hangup-voice-ai-agents)，网页 | 2026-12-10 | 挂断评测除误挂、漏挂与道别后死寂（time from farewell to BYE）外，必须单独核查模型播报截断、最后时刻反悔与自动语音系统互打的退出行为 | 问题定义：模型回答截断率与外部语音 agent 场景 |
| L37 | OpenClaw Issue #178808 (2026). *Voice call: end_call fires before final TTS audio finishes*. | [github.com/openclaw/openclaw/issues/178808](https://github.com/openclaw/openclaw/issues/178808)，网页 | 2026-12-10 | 实时语音接口的文字转写增量早于音频播完或后续短句到达，收到首句结束符即发 `session.close` 会把助手自己的告别腰斩 | 第一轮：模型侧静默排空与音频时长下界 |

## 小论文的参考

下面 27 条是 #2163 小论文（[收尾交换加人的静默钟](papers/closing-exchange/README.md)）的参考，2026-12-10 随论文迁入。「我们取了什么」一列照录小论文里引它的那句话；读的日期是写论文的那一天。

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| L04 | LiveKit. *EndCallTool*. Agents 文档 | [docs.livekit.io](https://docs.livekit.io/agents/prebuilt/tools/end-call-tool.md) | 2026-12-09 | 小论文里引它的那句：业界的常规做法是给模型一个 `end_call` 工具，在提示词里写上何时调用 。 | 小论文 1、2 |
| L05 | ElevenLabs. *End call (system tool)*. Agents Platform 文档 | [elevenlabs.io](https://elevenlabs.io/docs/agents-platform/customization/tools/system-tools/end-call) | 2026-12-09 | 小论文里引它的那句：业界的常规做法是给模型一个 `end_call` 工具，在提示词里写上何时调用 。 | 小论文 1、2 |
| L06 | Retell AI. *End call*. 文档 | [docs.retellai.com](https://docs.retellai.com/build/single-multi-prompt/end-call.md) | 2026-12-09 | 小论文里引它的那句：业界的常规做法是给模型一个 `end_call` 工具，在提示词里写上何时调用 。 | 小论文 1、2 |
| L07 | Vapi. *Create assistant: endCallPhrases*. API 参考 | [docs.vapi.ai](https://docs.vapi.ai/api-reference/assistants/create) | 2026-12-09 | 小论文里引它的那句：业界的常规做法是给模型一个 `end_call` 工具，在提示词里写上何时调用 。 | 小论文 1、2 |
| L08 | Pipecat. *Flows: actions (end_conversation)*. 文档 | [docs.pipecat.ai](https://docs.pipecat.ai/pipecat/flows/actions.md) | 2026-12-09 | 小论文里引它的那句：业界的常规做法是给模型一个 `end_call` 工具，在提示词里写上何时调用 。 | 小论文 1、2 |
| L09 | Schegloff, E. A., Sacks, H. (1973). Opening up closings. *Semiotica*, 8(4). | [doi:10.1515/semi.1973.8.4.289](https://doi.org/10.1515/semi.1973.8.4.289) | 2026-12-09 | 小论文里引它的那句：会话分析很早就指出，通话的结束不是一句话，而是一个序列 ：一方先给出预收尾（「那就先这样」），对方可以接一个新话题，也可以进入终结交换（「再见」「再见」）。 | 小论文 2、7 |
| L10 | Sclar, M., Choi, Y., Tsvetkov, Y., et al. (2023). Quantifying language models' sensitivity to spurious features in prompt design. | [arXiv:2310.11324](https://arxiv.org/abs/2310.11324) | 2026-12-09 | 小论文里引它的那句：判定模型的答案对措辞和格式很敏感 ，否定句式是已知的弱点 ，对比集最能量出边界 。 | 小论文 2 |
| L11 | Zhao, T. Z., Wallace, E., Feng, S., et al. (2021). Calibrate before use: improving few-shot performance of language models. | [arXiv:2102.09690](https://arxiv.org/abs/2102.09690) | 2026-12-09 | 小论文里引它的那句：判定模型的答案对措辞和格式很敏感 ，否定句式是已知的弱点 ，对比集最能量出边界 。 | 小论文 2 |
| L12 | Jang, J., Ye, S., Seo, M. (2022). Can large language models truly understand prompts? A case study with negated prompts. | [arXiv:2209.12711](https://arxiv.org/abs/2209.12711) | 2026-12-09 | 小论文里引它的那句：判定模型的答案对措辞和格式很敏感 ，否定句式是已知的弱点 ，对比集最能量出边界 。 | 小论文 2、4.1 |
| L13 | Gardner, M., Artzi, Y., Basmova, V., et al. (2020). Evaluating models' local decision boundaries via contrast sets. | [arXiv:2004.02709](https://arxiv.org/abs/2004.02709) | 2026-12-09 | 小论文里引它的那句：判定模型的答案对措辞和格式很敏感 ，否定句式是已知的弱点 ，对比集最能量出边界 。 | 小论文 2 |
| L14 | Guo, C., Pleiss, G., Sun, Y., et al. (2017). On calibration of modern neural networks. | [arXiv:1706.04599](https://arxiv.org/abs/1706.04599) | 2026-12-09 | 小论文里引它的那句：模型给的概率常常不准 。 | 小论文 2 |
| L15 | Tong, X., Feng, Y., Li, J. J. (2018). Neyman-Pearson classification algorithms and NP receiver operating characteristics. *Science Advances*, 4(2), eaao1659. | [arXiv:1608.03109](https://arxiv.org/abs/1608.03109) | 2026-12-09 | 小论文里引它的那句：要对误挂率给出保证，可以只用负例定线 。 | 小论文 2 |
| L16 | Angelopoulos, A. N., Bates, S., Fisch, A., et al. (2022). Conformal risk control. | [arXiv:2208.02814](https://arxiv.org/abs/2208.02814) | 2026-12-09 | 小论文里引它的那句：要对误挂率给出保证，可以只用负例定线 。 | 小论文 2 |
| L17 | Chow, C. K. (1970). On optimum recognition error and reject tradeoff. *IEEE Transactions on Information Theory*, 16(1), 41–46. | [doi:10.1109/TIT.1970.1054406](https://doi.org/10.1109/TIT.1970.1054406) | 2026-12-09 | 小论文里引它的那句：拒判  与选择性分类  是同一类想法。 | 小论文 2 |
| L18 | Geifman, Y., El-Yaniv, R. (2017). Selective classification for deep neural networks. | [arXiv:1705.08500](https://arxiv.org/abs/1705.08500) | 2026-12-09 | 小论文里引它的那句：拒判  与选择性分类  是同一类想法。 | 小论文 2 |
| L19 | Chen, L., Zaharia, M., Zou, J. (2023). FrugalGPT: how to use large language models while reducing cost and improving performance. | [arXiv:2305.05176](https://arxiv.org/abs/2305.05176) | 2026-12-09 | 小论文里引它的那句：便宜的模型没把握时交给贵的 。 | 小论文 2 |
| L20 | Jitkrittum, W., Gupta, N., Menon, A. K., et al. (2023). When does confidence-based cascade deferral suffice? | [arXiv:2307.02764](https://arxiv.org/abs/2307.02764) | 2026-12-09 | 小论文里引它的那句：按置信度转交在第二个模型是「专家」时并非最优 ：它只有看得见第一个模型看不见的东西，转交才有用。 | 小论文 2、6.2、6.4 |
| L21 | Budzianowski, P., Wen, T.-H., Tseng, B.-H., et al. (2018). MultiWOZ: a large-scale multi-domain Wizard-of-Oz dataset for task-oriented dialogue modelling. | [arXiv:1810.00278](https://arxiv.org/abs/1810.00278) | 2026-12-09 | 小论文里引它的那句：多轮对话里的意图识别大致两条路：把历史一并交给分类器，或者显式跟踪对话状态，每一轮由上一轮的状态和新的话得出新状态 ； | 小论文 2 |
| L22 | Rastogi, A., Zang, X., Sunkara, S., et al. (2019). Towards scalable multi-domain conversational agents: the Schema-Guided Dialogue dataset. | [arXiv:1909.05855](https://arxiv.org/abs/1909.05855) | 2026-12-09 | 小论文里引它的那句：多轮对话里的意图识别大致两条路：把历史一并交给分类器，或者显式跟踪对话状态，每一轮由上一轮的状态和新的话得出新状态 ； | 小论文 2 |
| L23 | Kumar, H., Agarwal, A., Dasgupta, R., et al. (2017). Dialogue act sequence labeling using hierarchical encoder with CRF. | [arXiv:1709.04250](https://arxiv.org/abs/1709.04250) | 2026-12-09 | 小论文里引它的那句：对话行为的序列标注同理 。 | 小论文 2 |
| L24 | Ekstedt, E., Skantze, G. (2020). TurnGPT: a transformer-based language model for predicting turn-taking in spoken dialog. | [arXiv:2010.10874](https://arxiv.org/abs/2010.10874) | 2026-12-09 | 小论文里引它的那句：人这一轮说完没有是相邻的问题，即转轮预测 。 | 小论文 2、9 |
| L25 | Ribeiro, M. T., Wu, T., Guestrin, C., et al. (2020). Beyond accuracy: behavioral testing of NLP models with CheckList. ACL 2020. | [arXiv:2005.04118](https://arxiv.org/abs/2005.04118) | 2026-12-09 | 小论文里引它的那句：行为测试的模板  与模型在回路里的对抗采集  给了本文写多轮剧本的方法，也给了纪律：对抗样本归开发，最终检验用事先登记、只读一次的数据。 | 小论文 2 |
| L26 | Nie, Y., Williams, A., Dinan, E., et al. (2019). Adversarial NLI: a new benchmark for natural language understanding. | [arXiv:1910.14599](https://arxiv.org/abs/1910.14599) | 2026-12-09 | 小论文里引它的那句：行为测试的模板  与模型在回路里的对抗采集  给了本文写多轮剧本的方法，也给了纪律：对抗样本归开发，最终检验用事先登记、只读一次的数据。 | 小论文 2 |
| L27 | Kiela, D., Bartolo, M., Nie, Y., et al. (2021). Dynabench: rethinking benchmarking in NLP. | [arXiv:2104.14337](https://arxiv.org/abs/2104.14337) | 2026-12-09 | 小论文里引它的那句：行为测试的模板  与模型在回路里的对抗采集  给了本文写多轮剧本的方法，也给了纪律：对抗样本归开发，最终检验用事先登记、只读一次的数据。 | 小论文 2 |
| L28 | Wald, A. (1945). Sequential tests of statistical hypotheses. *The Annals of Mathematical Statistics*, 16(2), 117–186. | [doi:10.1214/aoms/1177731118](https://doi.org/10.1214/aoms/1177731118) | 2026-12-09 | 小论文里引它的那句：证据一条条来、到线就停并为等待付代价，是序贯检验的框架 ； | 小论文 2 |
| L29 | Rubin, D. B. (1981). The Bayesian bootstrap. *The Annals of Statistics*, 9(1), 130–134. | [doi:10.1214/aos/1176345338](https://doi.org/10.1214/aos/1176345338) | 2026-12-09 | 小论文里引它的那句：两个规则之间的差用按通话配对的贝叶斯自助法 ，报 95% 区间与「前者更好」的后验概率。 | 小论文 3 |
| L30 | OpenAI. *Decisions guide*；*Connect voice to Decisions*. API 文档 | [developers.openai.com](https://developers.openai.com/api/docs/guides/decisions) | 2026-12-09 | 小论文里引它的那句：把「该不该挂」拆成一道正题和五道守门题，每道题只写何时为真，否定交给守门题，由规则组合（这是对否定弱点  与「按可观察的判据拆题」这条官方建议  的落实）： | 小论文 4.1 |
