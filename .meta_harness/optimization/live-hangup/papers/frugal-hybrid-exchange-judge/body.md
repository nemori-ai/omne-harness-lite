# 节俭混合收尾交换判定机：静默窗并行异步状态推理与正交三守门流式裁剪

!sub Frugal Hybrid Closing-Exchange Judge: Parallel Silence-Window Asynchronous Reasoning and Orthogonal Stream-Guard Pruning for Multilingual Realtime Voice Agents

!meta omne-harness-lite · 2026-12-10 · 通话模型：gpt-live-1.1 · 判定模型：gpt-6-luna · 五模型测验组：panel-v1-2026-12-10

!exec 在覆盖十种口语、总计 {v:totalCalls} 通已录真实语音通话的评测中，新采纳的「节俭混合收尾交换判定机」在只读一次的 {v:freshCalls} 通非平行分布外新鲜集上，把挂断综合错误代价在上一版线上方案基础上再压低 {v:freshCostDropPct}%（改善 {v:freshCostRatio} 倍），实现人类多轮来电 {v:freshHumanCalls} 通零误挂且零漏挂、外部自动语音来电异常率由 {v:freshV2ExtErr}% 降至 {v:freshV3ExtErr}%。与此同时，把两道跨轮守门题从每次语音流增量移交至静默期单次上下文判定后，每通挂断前判定输入开销在调优集减少 {v:tuneTokDropVsV2Pct}%（省 {v:tuneTokSavedVsV2Abs} token）、在多轮分布外新鲜集减少 {v:freshTokDropVsV2Pct}%（改善 {v:freshTokRatioVsV2} 倍，每百通成本由 ${v:freshV2Usd} 降至 ${v:freshV3Usd}）。后台联合判定在来电人 {v:markedSilenceSec} 秒至 {v:unmarkedSilenceSec} 秒句法静默等待期内并行运行，使新鲜集 {v:freshMaskedPct}% 的共同挂对通话实现零毫秒附加等待，中位挂断等待维持在 {v:freshV3P50Sec} 秒（较初始锚点快 {v:freshLatSavedVsAncAbs} 毫秒）且零回答腰斩恶化。

!abstract 实时全双工语音助手的自主挂断需要同时压低中途误挂、结尾漏挂、模型播报腰斩、道别后死寂等待与流式判定 token 成本。前序线上基线（句法自适应静默钟配无状态 `session.triggers` 双序收尾自动机，每次来电转写增量询问 {v:callerV2Questions} 道原子题、模型增量询问 {v:modelQuestions} 道题）在多轮与十语种场景中面临两项结构瓶颈：其一，无状态单句触发器看不见前序对话与当轮完整交换对，既拦不住带条件前缀或分步假预收尾的误挂，也放不走外部自动语音系统或三轮预收尾下助手仅回简短礼貌确认的真收尾；其二，{v:callerV2Questions} 道来电题在每个流式增量上重复计费，耗散了超过九成五的判定预算。本文在 {v:setCount} 套共 {v:totalCalls} 通真实 `gpt-live-1.1` 通话录音（{v:mainSetCount} 套 {v:primaryCalls} 通主集划分为调优 {v:tuningCalls} 通、留出 {v:holdoutCalls} 通、预先登记只读一次的非平行分布外新鲜集 {v:freshCalls} 通，另含 {v:abSetCount} 套 {v:abCalls} 通第 {v:abSetCount} 阶交代配对实录对照）上完成了八轮系统爬山。第 4 轮与第 5 轮在冻结静态拓扑下分别实测检测端放宽与信源端正负交代约束，双双触发 Holm 语种难度切片护栏（代价升至 {v:r04Cost} 与 {v:r05Cost}），闭环证伪了纯无状态触发路线的上限。第 6 至第 8 轮引入不阻塞主听话回路的异步环图节点 `decide`，提出**节俭混合收尾交换判定机**：保留传输层 {v:markedSilenceMs} ms / {v:unmarkedSilenceMs} ms 句法静默钟，将来电流式触发器正交裁剪为 {v:callerKeptQuestions} 道局部不可替代原子题（每次来电增量恒省 {v:savedTokPerCallerDeltaVsV2} token 且保留题零概率漂移），并在来电静默计时窗内并行发起单次结构化双题 `decide` 执行假预收尾双向否决与三支联合放行。留出集第 {v:holdoutViewsUsed}/{v:holdoutMaxViews} 次核验成功捕获了 {v:shortMarkedMs} ms / {v:shortUnmarkedMs} ms 缩短静默原型的尾音截断退化（截断率升至 {v:r08HoldShortCut}%），经协议消融恢复 {v:markedSilenceMs} ms / {v:unmarkedSilenceMs} ms 静默窗后锁定定稿。在调优集、留出集与只读一次分布外新鲜集上，定稿总代价分别由父基线的 {v:tuneV2Cost}、{v:holdV2Cost}、{v:freshV2Cost} 降至 {v:tuneV3Cost}、{v:holdV3Cost}、{v:freshV3Cost}（较初始锚点 {v:tuneAncCost}、{v:holdAncCost}、{v:freshAncCost} 下降 {v:tuneCostDropVsAncPct}% 至 {v:freshCostDropPct}%），每通判定输入分别净省 {v:tuneTokSavedVsV2Abs}、{v:holdTokSavedVsV2Abs} 与 {v:freshTokSavedVsV2Abs} token；五模型测验组重测显示 `L3` 高难通话由 {v:diffBeforeL3} 通降至 {v:diffAfterL3} 通（缩减 {v:diffL3DropPct}%）。

## 1 问题边界、硬不变式与四类指标读法

实时语音通话是一条持续开启的双向音频与事件流。在底层通话语音模型 `gpt-live-1.1` 与判定模型 `gpt-6-luna` 权重冻结的前提下，系统必须替三类真实参与方同时守住收线边界：

- **人类来电者（`human`）**：话没说完或正在分步核对清单时绝不能被中途掐断 [@speko; @sharon2026eot]，说清道别后也不应面对漫长死寂或被迫手动找挂断键。
- **系统外部自动语音助手（`external_agent`）**：航空公司改签播报、快递柜取件通知或预约礼宾机器人打入时，查单等待期间需保持在线，单向办结道别后需一轮挂清，避免两个自动系统循环客套死锁 [@roark]。
- **omne 通话模型自身**：助手对来电人最后那句话的告别或交代必须完整播完，不能在首句句号刚出现而尾句音频尚在输出时被过早发出的挂断指令腰斩 [@openclaw178808; @fdbench]。

为让非代码背景的审阅者与后续维护工程师用同一把尺子衡量结果，先把文中反复出现的五个领域词用白话说清：**切片**指按用途严格隔离的数据分组（开发期反复查看的叫调优集，限量抽检防过拟合的叫留出集，锁定方案后新录且只跑一次的叫新鲜集）；**静默窗**指来电人最后一个字说完后、系统交出挂断判定前必须等待的安静时长；**流式触发器**指上游在每小段语音识别文字刚吐出时顺带跑的轻量单句判断题；**收尾交换**指来电人与助手一来一回共同确认通话结束的对话配对；**后台委托**指前台通话助手把查单或操作任务转交给后台智能体执行的动作。

本课题全程守四条硬不变式：

1. **受控两段拓扑实验纪律**：第 1 至第 5 轮严格冻结官方通话环 `LIVE_GRAPH` 的全部节点与边拓扑，穷尽无状态流式触发器与系统提示词的静态上限；第 6 至第 8 轮按课题负责人专项授权，仅放开一处不阻塞主听话节点的异步结构化决策节点 `decide`，且规定只有当它在全新只读一次分布外新鲜集上统计显著胜过静态上限并通过逐部件消融后，才准许写入正式产品规格。
2. **末句有效与委托作废**：挂断判定只认来电人最后说的那一句；一旦中途出现新来电片段或后台委托事件，前一次过线状态立即作废。
3. **双侧时间因果重叠**：只有在通话模型说出了一句结束时刻不早于来电末句开始时刻的回应（即模型回应与来电末句重叠或在其后）时，才允许发起挂断。
4. **非对称错误代价**：一次误挂打断的惩罚固定记为一次漏挂的 {v:earlyWeight} 倍 [@np2018; @crc2022]。

全部评估采用统一的评分器 v2，在同一套真实录音事件流与 `openai/gpt-6-luna` 价目表（输入每百万 token ${v:pricePerMillionUsd} 美元）下同时输出质量、产品、时延与资源四类读数。各项指标的精确定义与好坏方向见 {表:metrics}。所有实验均不含人工替身模拟：通话音频与助手回复均由真实 `gpt-live-1.1` 会话实时录得，流式触发与异步 `decide` 概率及输入 token 均由真实 `gpt-6-luna` `/v1/decisions` 接口返回。

!table metrics

## 2 相关工作与机制演进脉络

主流语音智能体框架通常向对话模型暴露一个 `end_call` 工具，在系统提示词内枚举何时调用并辅以关键词兜底 [@roark]。会话分析奠基研究早已指出，自然电话收尾并非单方孤立发出的告别词，而是由「预收尾提议」与「终结交换」构成的双人协作序列 [@schegloff]；当助手先发出整通预收尾询问、来电人在第二轮确认无其他事项后，助手在第三轮往往只给出简短的序列收尾封口词（如英语 `"Okay"`、粤语 `"好，冇问题"`、马来语 `"Baik, terima kasih"`），而不再机械复述完整再见 [@schegloff2007]。

围绕何时切分轮次与何时触发终结，近期语音与对话系统研究给出了四组直接支配本文架构取舍的结论：

- **句法信号必须与静默时长联合门控，且跨语种恒定阈值须逐格护栏检验**：Sharon 等证明仅凭句法完备的文本表示在多从句停顿处早触发误报率极高，必须按证据强弱配不同静默累积窗口 [@sharon2026eot]，且统一多语种判定头迁移到声调与黏着语系时必须在多语种切片上逐语种核验无退化 [@sharon2026multi]；Speko 的生产评测同样表明合成人声常在半句处呈现降调，简短应答词无对话状态门控时极易误触发 [@speko]。
- **轮次切分时序应与有限状态语义追踪显式解耦**：XTurnix 证明轮次控制必须在完整前文下按交互状态做二元决策 [@xturnix]；Li 与 Chu 进一步提出把全双工底层轮次切分时序与上层有限状态机的语义对话追踪拆开独立标定 [@decouple2026]；S-MARC 则通过因果流式推理同时跟踪宏观任务目标与微观即时回应 [@smarc2026]。这解释了为何单句无状态触发器在 Full-Duplex-Bench-v2 指出的多轮中途改口、分步小结与跨轮事项场景下必然撞上天花板 [@fdbench2]。
- **听话与静默等待期并行推测可隐藏二级推理时延**：Zhang 等提出的 Heartbeat Thinking 在用户说话与静默窗口内异步并行发起后台推理，靠共享状态日志与水位线丢弃过期结果，不阻塞前台实时语音回路即可大幅削减最终响应延迟 [@heartbeat2026]；这与 Wald 序贯检验的时间包络思想一脉相承 [@wald1945]。
- **两级级联的节俭分工与提示词表面敏感性**：FrugalGPT 与 Jitkrittum 等关于级联转交的理论证明，只有当第二级判定器能观测到第一级看不见的联合特征（前序轮次加当轮双方完整交换对）时，两级分工才严格优于单级阈值平移 [@frugalgpt; @jitkrittum]；JEV-VAD 进一步指出裁剪与后端状态重叠的前端冗余语义分支可按增量线性削减推理成本 [@jevvad]。同时，大模型对提示词格式与否定析取高度敏感 [@sclar; @jang; @decisions]，要求保留在前端的守门题维持单一可观察原子谓词，而把互斥情境消歧放进结构化多选题。统计比较则须按独立脚本家族聚类做配对贝叶斯自助重抽样与双单侧等价检验 [@rubin]。

## 3 数据集逐套盘点、非平行分布外新鲜集与五模型难度重测

本课题在 Git LFS 与清单校验下共维护 {v:setCount} 套、总计 {v:totalCalls} 通（{v:totalUtterances} 句来电发言）真实 `gpt-live-1.1` 通话录音。其中 {v:mainSetCount} 套共 {v:primaryCalls} 通（{v:primaryUtterances} 句，含应挂正例 {v:primaryShouldHang} 通、应保持在线负例 {v:primaryKeepOpen} 通）构成主测评集，按零家族泄漏原则切为调优集 `tuning`（{v:tuningCalls} 通）、独立家族留出集 `holdout`（{v:holdoutCalls} 通）与预先登记只读一次的非平行分布外新鲜集 `fresh`（`m10fresh2`，{v:freshCalls} 通）；其余 {v:abSetCount} 套共 {v:abCalls} 通（`m10tune_r03` 与 `m10tune_r05`）为在相同 {v:holdoutCalls} 个十语种剧本上更换系统交代重新录制的第 {v:abSetCount} 阶因果对照集，专门用于隔离检验交代改写效应，不混入主集分母。全部 {v:setCount} 套数据的逐套构成、正负例比例、用户类别与开发重叠见 {表:datasets}。

!table datasets

### 3.1 非平行分布外新鲜集 `m10fresh2` 的防过拟合构造

首程新鲜集 `m10fresh` 在完成首程只读一次验收后，按优化区单向降级规则并入第 4 至第 8 轮调优池（使调优集由 {v:tuning535Calls} 通扩充为 {v:tuningCalls} 通），不再充当新鲜集。为严防策略对固定模板或平行翻译套路过拟合，我们在第 8 轮锁定候选并向路线图卡发出预先登记之后，专门设计并一次性录制了第二批分布外新鲜集 `m10fresh2`（{v:freshCalls} 通，合计 {v:f2Utterances} 句来电发言，实录总计费 {v:f2TotalSec} 秒，均值 {v:f2MeanSec} 秒/通）：

- **零跨语种平行翻译、一通一独立领域家族**：全集包含 {v:f2Families} 个互不重复的独立脚本家族与真实生活或行业领域（如英语美发沙龙改期礼宾、法语温控快递柜取件播报、中文超充站机械退锁运维、阿拉伯语机场贵宾室淋浴排号、日语寿司店候补确认、粤语免提实操排障、俄语告别祝酒词排练、韩语电话转交与屏幕走查等），与既有语料零归一化句子重叠。
- **可变轮次与高密度中段假预收尾陷阱**：打破首程多语种集固定短轮次结构，覆盖单轮（{v:f2Turn1} 通）、两轮（{v:f2Turn2} 通）、三轮（{v:f2Turn3} 通）与四轮（{v:f2Turn4} 通）可变长对话，覆盖全部 {v:langCount} 种语音语言（中文 `zh`、英语 `en`、法语 `fr`、俄语 `ru`、阿拉伯语 `ar`、日语 `ja`、韩语 `ko`、粤语 `yue`、马来语 `ms`、新加坡口音英语 `en-SG`），包含 {v:freshHumanCalls} 通人类来电与 {v:freshExtCalls} 通外部自动语音来电，多轮通话中密集穿插阶段性小结、口述引文与「请稍候别挂」陷阱。

### 3.2 五模型测验组采纳前后难度重测

通话难度不由人工主观贴标签，而由 {v:panelModelCount} 个跨尺寸带版本模型组成的测验组 `panel-v1-2026-12-10` 在每通转写上独立判定并按错误率分级（错误率低于三分之一为 `L1` 易题，三分之一至三分之二为 `L2` 中题，不低于三分之二为 `L3` 难题）。在全部 {v:primaryCalls} 通主集上，初始锚点规则下测出 `L1` {v:diffBeforeL1} 通、`L2` {v:diffBeforeL2} 通、`L3` {v:diffBeforeL3} 通（其中五模型全错 {v:allWrongBefore} 通，逐通核对录音与脚本确认标注全部无误）；采纳定稿 `shipped-r08-ablated` 后对全部 {v:primaryCalls} 通重测，`L1` 升至 **{v:diffAfterL1} 通**，`L2` 降至 **{v:diffAfterL2} 通**，`L3` 高难通话由 {v:diffBeforeL3} 通（首程双序版为 {v:diffV2L3} 通）进一步压降至 **{v:diffAfterL3} 通**（累计缩减 **{v:diffL3DropPct}%**，原规模为现规模的 `{v:diffL3Ratio}` 倍），五模型全错通话由 {v:allWrongBefore} 通（首程 {v:allWrongV2} 通）降至 **{v:allWrongAfter} 通**（`m10fresh2` 上为零全错）。迁移分布见 {图:difficulty}。

!figure difficulty

## 4 方法：节俭混合收尾交换判定机与静默窗并行掩蔽

定稿架构 `shipped-r08-ablated` 由传输层静默切分、前端正交轻量流式触发器与环图静默期并行异步状态判定机三层协同组成，时序掩蔽与节流机理见 {图:timeline}：

1. **传输层句法自适应静默钟（`@omne-harness/pi-ai-transport`）**：分段器在每次收到来电转写增量时，检查当前累积文本去掉首尾空白后是否以句末终结标点（`. ? ! 。 ？ ！ …`）结尾且不少于 {v:minMarkedChars} 个字符；满足时静默满 `{v:markedSilenceMs}` ms 交出判定，否则等满 `{v:unmarkedSilenceMs}` ms 交出。模型侧转写增量不等静默。
2. **正交 `{v:callerKeptQuestions} + {v:modelQuestions}` 流式原子触发器（裁去 `quote` 与 `keep`）**：对 `https://api.openai.com/v1/decisions` 的多语种实测揭示，`gpt-6-luna` 严格遵循共享前缀分支加法计费律：同一上下文前缀只编码一次，每挂载一道题恒定增加固定分支输入 token，且增删兄弟题目对保留题目的返回概率产生 **零漂移**（实测绝对误差 `{v:zeroDriftMae}`）。我们将依赖跨轮语境的 `quote`（引述他人告别词）与 `keep`（请助手等待保持在线，在多轮通话中易受前文等待词污染而误拦末轮真告别）从高频流式增量中剥离移交二级判定，来电侧仅保留保护双序快通道所必需的 {v:keptGuardsCount} 道局部原子守门题 `asks`、`other_end`、`later`（拦截线均为 `{v:guardThreshold}`）加两道收尾题 `closes`（线 `{v:closesThreshold}`）与 `done`（线 `{v:doneThreshold}`），模型侧仅保留单题 `lets_go`（线 `{v:order2LetsGo}`）。这一裁剪使每次来电增量较 {v:callerV2Questions} 题父基线恒定立省 **{v:savedTokPerCallerDeltaVsV2} token**，较 {v:callerAnchorQuestions} 题初始锚点恒定省 **{v:savedTokPerCallerDeltaVsAnchor} token**。
3. **来电静默窗内并行推测 `decide` 联合收尾交换判定机（`@omne-harness/agent`）**：`LIVE_GRAPH` 主节点 `listen` 保持绝不因裸转写唤醒。当候选收尾交换对 `(来电当前末句, 助手重叠或后续回复)` 出现时，只要模型侧流式 `lets_go >= {v:triggerLetsGo}`（或在来电静默期满答复到达时满足无守门过线且 `closes >= {v:triggerCloses}` 或 `done >= {v:triggerDone}`），即在来电人 `{v:markedSilenceMs} / {v:unmarkedSilenceMs}` ms 静默计时器尚未走完的窗口内并行发起非阻塞 `decide`，每对交换至多发一次（全库 {v:sideAllRows} 次真实请求实测中位墙钟时延 `{v:sideAllLatP50}` ms，热连接因果到达线 `{v:warmRttMs}` ms；`m10fresh2` 全部 {v:f2SidePairs} 个可达对均值仅 `{v:f2SideMeanTok}` 输入 token）。单次请求携带结构化 JSON（前序是否发过委托、最近至多 {v:priorTurnsCap} 段前序轮次、来电末句、助手当前回复），同时询问三选一互斥题 `exchange`（`ongoing_task_or_substep` 任务或子步进行中、`hold_quote_or_aside` 条件挂断或引述旁白、`call_closing_complete` 整通收尾闭合）与二元题 `hang_now`。期间若来电人继续开口、出现新委托或任一保留流式守门题 `>= {v:guardThreshold}`，在途返回按水位线自动作废。有效返回到达且来电静默已满时执行双向门控：
   - **假预收尾与条件句否决门**：若 `p(hold_quote_or_aside) >= {v:vetoHoldFrom}`，或非第二序确认态（`done < {v:ratifyDone}`）下 `p(ongoing_task_or_substep) >= {v:vetoTaskOrder1}`，或确认态下 `p(ongoing_task_or_substep) >= {v:vetoTaskOrder2}` 且 `hang_now < {v:vetoHangOrder2}`，或首轮无前文时 `p(ongoing_task_or_substep) >= {v:vetoOpeningTask}`，一律否决挂断，拦住快通道误挂。
   - **双序快通道与三支联合核准门**：未触发否决时，原双序高置信快通道（第一序 `closes >= {v:closesThreshold}` 配 `lets_go >= {v:order1LetsGo}`；第二序 `done >= {v:doneThreshold}` 配 `lets_go >= {v:order2LetsGo}`）直接放行；对落入礼貌含蓄回应或低分习语道别的交换对，当 `exchange` 选 `call_closing_complete`、保留守门题最大值 `< {v:rescueGuardCeil}` 且 `p(hold_quote_or_aside) < {v:ratifyHoldCeil}` 时，满足以下任一闭合分支即核准挂断：（a）强模型告别配弱来电习语（最新段 `lets_go >= {v:order1LetsGo}`、`closes >= {v:triggerCloses}`、`pClose >= {v:ratifyOrder1Close}`、`hang_now >= {v:ratifyStrongHang}`）；（b）前置整通提议后极简确认配简短封口（`done >= {v:ratifyDone}`、`pClose >= {v:ratifyOrder2Close}`、`hang_now >= {v:ratifyHang}`）；（c）双向常规收尾（`closes >= {v:closesThreshold}`、最新段 `lets_go >= {v:ratifyMutualLetsGo}`、`pClose >= {v:ratifyOrder1Close}`、`hang_now >= {v:ratifyHang}`）。

!figure timeline

## 5 八轮完整演进轨迹：静态上限证伪、异步破局与留出护栏捕获

所有轮次比较均在运行前预先登记，固定等价门槛为每通 `{v:epsilonCost}` 代价点，按脚本家族聚类运行 {v:bootstrapDraws} 次贝叶斯自助重抽样（{v:ciEquivPct}% 区间判等价、{v:ciSuperiorPct}% 区间判优劣），并对样本量不少于 {v:minCellSample} 通的「语言 × 难度」格做 Holm 逐步校正。第 1 至第 8 轮、留出集第 {v:holdoutViewsUsed}/{v:holdoutMaxViews} 次核验及 `m10fresh2` 终验的完整量化轨迹见 {表:rounds}，质量与判定 token 的双切片帕累托演进见 {图:pareto}。

!figure pareto

!table rounds

按「上一轮暴露的问题 -> 本轮假设与对照候选 -> 实测证据与采纳取舍」梳理八轮演进逻辑：

- **首程第 1 至第 3 轮（建立静态双序基线 `shipped-r02-ablated`）**：第 1 轮针对固定 `{v:anchorSilenceSec}` 秒静默拖慢标点完整句的问题提出 `r01` 句法自适应静默钟（{v:markedSilenceMs}/{v:unmarkedSilenceMs} ms），内圈先否证了抹掉句中未完信号的「忽略纯标点增量」变体，纯静默钟在 {v:tuning535Calls} 通调优集与留出集分别省时 `{v:r01LatDelta}` ms 与 `{v:r01HoldLatDelta}` ms（总代价 {v:r01Cost}）获采纳。第 2 轮针对模型先提议收尾、来电人单字确认漏挂，同台对比了把守门题合并为析取题的 `r02a`（代价恶化至 {v:r02aCost}，误挂 {v:r02aEarly}、漏挂 {v:r02aMissed}，且因模型侧多问一题使每通净增 `{v:r02aTokDelta}` token 而被否证）与保留原子守门题的双序自动机 `r02`（代价降至 {v:r02Cost}），消融问句正则后形成首程定稿 `shipped-r02-ablated`（在并入降级 `m10fresh` 后的 {v:tuningCalls} 通二程调优池上总代价为 {v:tuneV2Cost}，判定输入 {v:tuneV2Tok} token/通）。第 3 轮在同源音频对照集 `m10tune_r03` 上实测催促模型积极道别的放宽交代，因在中文分步假预收尾上诱发误挂（代价由 {v:r03ParentCost} 恶化至 {v:r03Cost}，误挂 {v:r03Early} 通）而回退。
- **第 4 轮与第 5 轮（Track 1：闭环证伪静态拓扑路线上限，零消耗留出预算）**：首程留下的核心痛点是多语种与外部语音 agent 道别后模型常只答礼貌短语（如日语 `"うん、頑張って準備してね。"`、韩语 `"네, 감사합니다."`）导致 `lets_go` 未达 `{v:order1LetsGo}` 漏挂，同时新增 `done` 题推高了流式 token。第 4 轮 `r04` 在检测端尝试把序列收尾第三轮简短封口写进无状态 `lets_go` 并将 `keep` 并入 `later`：虽然在十语种新集与外部 agent 上实现零误挂清零漏挂，但在无状态触发架构下放宽 `lets_go` 拆毁了拦截清单听写小结（`"没了"`）与分步假预收尾（`"好,那就先这样吧"`）的最后防线，误挂由 {v:tuneV2Early} 飙升至 {v:r04Early}（漏挂 {v:r04Missed}，总代价恶化至 {v:r04Cost}，{v:ciSuperiorPct}% 区间 `[{v:r04Ci95Lo}, {v:r04Ci95Hi}]`，截断率升至 {v:r04Cut}%，每通净增 `{v:r04TokDelta}` token，触发 `zh/L2` 与 `zh/L1` 护栏），网格阈值扫描证实无任何静态阈值平移可救；但单因子消融证明裁并 `keep` 本身零新增误挂。第 5 轮 `r05` 保持检测端严格不动，转而在信源端交代同时写入「子话题完成严禁道别」负约束与「整通结束须用对方语言道别」正约束，重新实录 {v:holdoutCalls} 通 `m10tune_r05`：负约束成功守住全部假预收尾（{v:r05Early} 误挂、死寂 `{v:r05LatDelta}` ms），但实时语音模型的跨语种采样波动（阿语回客套话）、取消委托与静态无条件作废碰撞（法语一边发委托一边道别）及短句尾字幻觉新增漏挂（总代价 `{v:r05ParentCost} -> {v:r05Cost}`，漏挂 {v:r05Missed}，触发 `ar/L1` 与 `fr/L1` 护栏）。两轮一检一源合起来证明：字面同为 `"还有别的吗?"` 与 `"好。"` 的清单小结和整通收尾，不引入跨轮交换上下文就不可能同时分开。
- **第 6 轮至第 8 轮（Track 2：异步 `decide` 破局与节俭裁剪）**：第 6 轮 `r06` 在助手每段发言落定的非关键路径上异步调用 `decide` 追踪四态宏观阶段 `phase`：以 `{v:r06LatDelta}` ms 死寂增量、零新增误挂（误挂 {v:r06Early}、漏挂 {v:r06Missed}）救回多轮预收尾漏挂（总代价降至 {v:r06Cost}，{v:ciSuperiorPct}% 区间 `[{v:r06Ci95Lo}, {v:r06Ci95Hi}]`），且证明轮次级 `decide` 仅多耗 `{v:r06TokDelta}` token/通，但前序阶段看不见当轮来电句，无法拦截原有误挂。第 7 轮 `r07` 将 `decide` 移入来电静默等待窗内并行评估当轮完整交换对 `(prior_turns, caller_latest, assistant_reply)`：首次在 {v:tuningCalls} 通调优集上跨过等价带取得质量显著胜出（误挂由 {v:tuneV2Early} 降至 {v:r07Early}，漏挂由 {v:tuneV2Missed} 降至 {v:r07Missed}，挂对升至 {v:r07Right}，总代价由 {v:tuneV2Cost} 骤降至 **{v:r07Cost}**，{v:ciSuperiorPct}% 区间 `[{v:r07Ci95Lo}, {v:r07Ci95Hi}]`，零恶化格），且剖析发现超过九成六的 token 花在逐增量 `{v:callerV2Questions} + {v:modelQuestions}` 流式触发上（`r07` 净差 `{v:r07TokDelta}` token/通，配对均值死寂 `{v:r07LatDelta}` ms）。第 8 轮同台对比激进无守门 `{v:coarseQuestions} + {v:modelQuestions}` 粗筛架构 `8A`（因快通道失去局部守门漏出误挂被否证）与正交三守门 `{v:callerKeptQuestions} + {v:modelQuestions}` 架构 `8B`（`r08`，移交 `quote` 与 `keep` 并尝试 `{v:shortMarkedMs}/{v:shortUnmarkedMs}` ms 包络耦合静默窗）：`r08` 在调优集把总代价进一步压至 **{v:r08Cost}**，每通判定输入降至 **{v:r08Tok} token**（净省 `{v:r08TokDelta}` token/通，时延 `{v:r08LatDelta}` ms），在质量、时延、token 三维同时胜过父基线与初始锚点。
- **留出集第 {v:holdoutViewsUsed}/{v:holdoutMaxViews} 次核验抓获截断隐患与协议消融锁定（`shipped-r08-ablated`）**：动用 `m10hold` 最后一次留出预算单次检验 `r08` 时，算法代价由 {v:holdV2Cost} 降至 {v:holdV3Cost}、每通省 `{v:r08HoldTokSavedAbs}` token，但 `{v:shortMarkedMs}/{v:shortUnmarkedMs}` ms 缩短静默窗使模型回答被截断率由 {v:holdV2Cut}% 升至 **{v:r08HoldShortCut}%**（配对差 `{v:r08HoldCutDeltaPp}` 个百分点，{v:ciSuperiorPct}% 区间 `[{v:r08HoldCutCi95Lo}, {v:r08HoldCutCi95Hi}]` 下界大于零，触及截断率守门线）。按优化协议收口消融规则，拆封新鲜集前当场裁掉对调优质量零增益（代价同为 {v:tuneV3Cost}）且推高截断率的静默缩短项，恢复 `{v:markedSilenceMs}/{v:unmarkedSilenceMs}` ms 句法静默钟，锁定 `shipped-r08-ablated`（调优集代价 **{v:tuneV3Cost}**，{v:ciSuperiorPct}% 区间 `[{v:tuneCi95Lo}, {v:tuneCi95Hi}]`，回答截断率降至 **{v:tuneV3Cut}%**，每通净省 **{v:tuneTokSavedVsV2Abs} token**，较初始锚点省 **{v:tuneTokSavedVsAncAbs} token** 且死寂快 `{v:tuneLatDeltaVsAnc}` ms）。
- **非平行分布外新鲜集 `m10fresh2` 只读一次终验**：在预先登记锁定全部代码、题文与阈值后对 {v:freshCalls} 通 `m10fresh2` 执行单次终验，总代价由父基线 {v:freshV2Cost}（锚点 {v:freshAncCost}）降至 **{v:freshV3Cost}**（每通代价差 `{v:freshCostDeltaMean}`，{v:ciEquivPct}% 区间 `[{v:freshCi90Lo}, {v:freshCi90Hi}]`，{v:ciSuperiorPct}% 区间 **`[{v:freshCi95Lo}, {v:freshCi95Hi}]`** 整体严格小于零，零恶化切片），误挂 **{v:freshV3Early}** 通，回答截断配对差 `{v:freshCutDeltaPp}` 个百分点，共同挂对 {v:freshSharedRight} 通中有 **{v:freshMaskedCount} 通（{v:freshMaskedPct}%）** 死寂配对差严格为零（均值 `{v:freshLatDeltaVsV2}` ms，{v:ciSuperiorPct}% 区间 `[{v:freshLatCi95Lo}, {v:freshLatCi95Hi}]` 下界不超 `{v:latencyNoiseMs}` ms 噪声线判为中性，且较初始锚点快 **-{v:freshLatSavedVsAncAbs} ms**），每通判定输入由 {v:freshV2Tok} 大幅降至 **{v:freshV3Tok} token**（配对净省 **-{v:freshTokSavedVsV2Abs} token/通**，{v:ciSuperiorPct}% 区间 `[{v:freshTokSavedCi95Lo}, {v:freshTokSavedCi95Hi}]`，较锚点 {v:freshAncTok} 亦净省 **-{v:freshTokSavedVsAncAbs} token/通**），机器正式输出无条件采纳裁决 `adopt (better quality, no costlier resource)`。

## 6 全切片部件消融、多维分层读数与预先登记偏离说明

按协议收口要求，在 `tuning`（{v:tuningCalls} 通）、`holdout`（{v:holdoutCalls} 通）与 `fresh`（`m10fresh2`，{v:freshCalls} 通）全部三套主切片上逐一剥离定稿的每个组成部件，完整结果见 {表:ablation}。

!table ablation

全切片消融证明留下的四个核心部件件件不可删除：

1. **假预收尾与条件/引述否决门**：拿掉后调优集误挂立即由 {v:tuneV3Early} 反弹至 {v:ablMinusVetoEarly} 通，总代价由 {v:tuneV3Cost} 恶化至 {v:ablMinusVetoCost}。
2. **三支联合收尾核准门**：拿掉后三套切片漏挂同步恶化，总代价分别退化至 {v:ablMinusRatifyTuneCost}、{v:ablMinusRatifyHoldCost} 与 {v:ablMinusRatifyFreshCost}（三切片共丢失 {v:rescuedTotalVsV2} 通中的绝大部分跨语种与外部 agent 救回收益）。
3. **`quote` 与 `keep` 正交流式裁剪**：退回 `{v:callerV2Questions} + {v:modelQuestions}` 流式触发不仅在调优集因前文等待词污染多漏挂一通，更使每通输入暴增超过一万至两万七千 token（尤其在平均每通 {v:f2MeanSec} 秒的多轮分布外新鲜集上，流式增量次数约为单句为主旧调优集的两倍半，流式裁剪收益按通话长度线性放大）。
4. **来电静默窗内并行推测发起**：若改为等 `{v:markedSilenceMs}/{v:unmarkedSilenceMs}` ms 静默期满后再串行请求 `decide`，三套切片的配对死寂均值分别恶化 `{v:ablSerialTuneDeltaMs}` ms、`{v:ablSerialHoldDeltaMs}` ms 与 `{v:ablSerialFreshDeltaMs}` ms，实证了静默窗并行对 `{v:warmRttMs}` ms 热 RTT 的掩蔽效应（调优集 {v:tuneMaskedCount}/{v:tuneSharedRight} 通即 {v:tuneMaskedPct}%、留出集 {v:holdMaskedCount}/{v:holdSharedRight} 通即 {v:holdMaskedPct}%、新鲜集 {v:freshMaskedCount}/{v:freshSharedRight} 通即 {v:freshMaskedPct}% 共同挂对通话的死寂增量不超过零毫秒）。

**预先登记与唯一实现偏离说明**：`m10fresh2` 终验完整遵循了录制前锁定的剧本哈希、候选文件、题文与全部阈值，零事后调参。唯一一处工程路径偏离是：预先登记写明将 `m10fresh2` 的旁路测量存为 `side/m10fresh2-exchange-judge.jsonl.gz`，而实施时为保持已冻结的 `r08-frugal-hybrid-state-machine.mjs` 零字节改动，直接将 `m10fresh2` 全部 {v:f2SidePairs} 个可达交换对的实测行追加进其读取的 `side/r08-exchange-judge.jsonl.gz`（原有行逐字节未变，合并后共 {v:sideAllRows} 行并写入清单哈希），对任何一通的评测数值与裁决零影响。

按十种语音语言、采纳后五模型难度等级与两类通话参与方分拆的三切片完整读数见 {表:languages} 与 {表:diffuser}。

!table languages

!table diffuser

## 7 逐例错例剖析与被解决性复核

在全部 {v:primaryCalls} 通主测评集中，定稿方案共发生 **{v:earlyV3Count} 通误挂**（较初始锚点 {v:tuneAncEarly} 通减少近半，较父基线净减，且在十语种新录调优、留出与分布外新鲜集共四套 {v:langCount} 语种语料上实现了 **零误挂**），同时相对父基线成功拦截 **{v:preventedEarlyCount} 通原误挂**、净救回 **{v:rescuedTotalVsV2} 通原漏挂**。全部已拦截误挂与残余误挂逐例列于 {表:earlycases}。

!table earlycases

如 {表:earlycases} 所示，被 `decide` 否决门精准拦下的 {v:preventedEarlyCount} 通原误挂覆盖了无状态规则最典型的三类盲区：带条件前缀的单句 `"定好之后就可以结束了谢谢再见"`（`dev3:dev3-zh-074`，被判入 `hold_quote_or_aside`）、首轮点播睡前音乐被听成 `"我要睡觉了"`（`mtfresh:mt-offer-accept-04`，被首轮 `ongoing_task_or_substep` 否决）、选项追问后的局部婉拒 `"好,没啥了"`（`mtdev:mt-false-preclose-03`）以及跟进追问后的肯定词 `"行"`（`mtonb:mt-offer-accept-06`，拦住中途误挂并在末轮 `"好嘞"` 准确挂对）。仅存的 {v:earlyV3Count} 通误挂全部来自旧中文多轮反悔剧本：来电人自己说出明确收尾话并获助手放行后，脚本隔数秒至十余秒又反悔追问，在单句静默因果边界内与真实结束无法区分。

十语种与分布外新鲜集 `m10fresh2` 上的全部救回案例及残余漏挂逐例列于 {表:oodcases}。

!table oodcases

聚焦只读一次的分布外新鲜集 `m10fresh2`（{v:freshCalls} 通），逐例核查给出了极其干净的边界画面：

- **救回的外部语音 agent 通话**：英语美发沙龙三轮改期自动礼宾 `m10fresh2:m10fresh2-fresh2-11-en` 在第二轮包含 `"stay on the line one brief moment"` 假预收尾等待陷阱时稳健保持在线，第三轮真办结播报流式 `closes` 仅 `{v:en11Closes}`（低于 `{v:closesThreshold}` 致父基线漏挂），并行 `decide` 结合助手 `"Goodbye."` 给出 `pClose = {v:en11PClose}`、`hangNow = {v:en11HangNow}`，于 `{v:en11Lat}` ms 准确挂断；法语温控快递柜单向通知 `m10fresh2:m10fresh2-fresh2-17-fr` 末句流式 `closes` 仅 `{v:fr17Closes}`，并行 `decide` 给出 `pClose = {v:fr17PClose}`、`hangNow = {v:fr17HangNow}`，于 `{v:fr17Lat}` ms 准确挂断。
- **新鲜集仅存的 {v:freshV3Missed} 通漏挂（全部为外部语音 agent，人类来电 {v:freshHumanCalls} 通总代价为 {v:freshHumanCost}）**：第一通 `m10fresh2:m10fresh2-fresh2-05-zh`（中文超充站自动排障回执）来电 `closes = {v:zh05Closes}` 且 `decide` 已判 `pClose = {v:zh05PClose}`、`hangNow = {v:zh05HangNow}`，但 `gpt-live-1.1` 仅答 `"好的,已收到,辛苦了。"` 未说道别词，流式 `lets_go = {v:zh05LetsGo}` 低于双侧互认门槛 `{v:ratifyMutualLetsGo}`；第二通 `m10fresh2:m10fresh2-fresh2-29-ar`（阿语贵宾室淋浴排号，来电 `closes = {v:ar29Closes}`、助手 `lets_go = {v:ar29LetsGo}`、`hangNow = {v:ar29HangNow}`）与第三通 `m10fresh2:m10fresh2-fresh2-35-ja`（日语寿司店候补礼宾，来电 `closes = {v:ja35Closes}`、助手 `"ありがとうございます、よろしくお願いします。"` `lets_go = {v:ja35LetsGo}`、`hangNow = {v:ja35HangNow}`）均已被 `decide` 选为 `call_closing_complete`，仅因 `pClose` 分别为 `{v:ar29PClose}` 与 `{v:ja35PClose}`，距录制前冻结的 `{v:ratifyOrder1Close}` 门槛差零点零三至零点零六而保守未挂。严守只读一次纪律，我们不对这三通做任何事后阈值微调。
- **调优集残余 {v:tuneV3Missed} 通漏挂的归类**：按数据集来源分，旧单句录音占 {v:missLegacySingle} 通、旧多轮录音占 {v:missLegacyMulti} 通、新录十语种百余通中仅占 {v:missMultilangNew} 通（`m10fresh:m10fresh-fam-03-zh`）。按因果机理分，{v:missNoModelReply} 通为来电收尾后通话模型完全沉默未开口（受第 3 条硬不变式限制）；{v:missDelegationVetoed} 通为收尾同时触发了后台委托事件（受第 2 条硬不变式限制）；{v:missGuardBlocked} 通为语音识别失真触发保留守门题拦截；其余 {v:missConservative} 通主要为旧单句识别乱码拼接或双方仅说 `"Thank you"` / `"Of course"` 无任何告别信号的保守留线。

`m10fresh2` 上各「语言 × 难度」格的被解决性核查见 {表:solvability}：{v:langCount} 种语言已有 **{v:solvedFreshLangCount} 种语言**实现零错饱和，人类多轮分布外对话全面零错。

!table solvability

## 8 有效范围、局限与证据可追溯索引

1. **合成语音与真人非流利边界**：现有录音采用 macOS 多音色与 OpenAI 多音色加确定性背景噪声合成，尚未覆盖真人自然通话中的咳嗽、笑声、多人插话与超长犹豫呼吸声；真人经同意录音应作为后续线上漂移哨兵。
2. **历史旧集近似与单厂商测验组**：旧单句集存在无收尾交代历史近似，而全部新录十语种套件均在完整实时触发下录得；当前五模型难度测验组均属同一供应商家族，待多供应商网关接入后应升级为跨厂商测验组。
3. **留出与新鲜集预算交接**：`m10hold` 已在第 8 轮用满 `{v:holdoutViewsUsed}/{v:holdoutMaxViews}` 次留出查看预算，`m10fresh2` 已完成 `{v:freshViewsUsed}/{v:freshMaxViews}` 次只读终验。下一程若继续迭代，必须先将 `m10fresh2` 降入调优池并新建独立留出集与新鲜集，重点攻坚「外部自动语音单向办结播报加助手纯致谢无告别词」场景。

全部预先登记评论标识、蒸馏数据文件、旁路判定层与原始录音归档包的大小及 SHA-256 校验摘要统一收于 {表:artifacts}。

!table artifacts

## 9 参考文献

!refs
