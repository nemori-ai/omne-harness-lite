# 双序收尾交换与句法自适应静默钟：十语种实时语音 agent 自主挂断的准召、时延与开销

!sub Two-Order Closing Exchange and Syntax-Adaptive Silence: Precision, Recall, Latency and Cost of Multilingual Voice-Agent Hang-Up

!meta omne-harness-lite · 路线图 #2222 · 2026-12-10 · 上游：gpt-live-1.1 与 gpt-6-luna · 测验组：panel-v1-2026-12-10

!abstract 实时语音通话中的 agent 自主挂断同时受制于误挂打断、说完漏挂、道别后死寂时延、模型播报腰斩与判定 token 成本。单序收尾交换（`closes >= 0.20` 配 `lets_go >= 0.90` 与固定 `2000` ms 静默）在十语种与多轮对话中暴露出两处结构盲区：其一，助手先询问「还有别的事吗？」或提议挂断、来电人仅以「没了」「行」「特にないです」「Tak payah dah」「Не, спасибо」「No lah, all good」回应时，单字 `closes` 低或助手简短收口 `lets_go` 落在 `0.71..0.89` 导致漏挂，而把 `closes` 压在 `0.20` 又使通话中途的单字「行」贴线误挂；其二，对已带句末终结标点的完整句一律等满 `2000` ms 凭空增加死寂时延。本文在冻结 `LIVE_GRAPH` 节点与边拓扑的约束下，建立覆盖十种语音语言及外部自动语音来电的 {v:totalCalls} 通真实录音集（主测评集 {v:primaryCalls} 通按独立脚本模板家族切为调优 {v:tuningCalls}、留出 {v:holdoutCalls}、预先登记只读一次的新鲜集 {v:freshCalls}），经三轮迭代与部件消融提出**句法自适应静默钟**（终结标点完整句 `1600` ms / 其余 `1850` ms）与**双序收尾交换自动机**（第一序 `closes >= 0.21` 配 `lets_go >= 0.90`；第二序 `done >= 0.90` 配 `lets_go >= 0.71`）。在调优集上，总代价由 {v:tuneAnchorCost} 降至 {v:tuneShipCost}（误挂 {v:tuneAnchorEarly} → {v:tuneShipEarly}，漏挂 {v:tuneAnchorMissed} → {v:tuneShipMissed}，挂断时延中位数 {v:tuneAnchorP50} → {v:tuneShipP50} ms）；在留出集上，总代价由 {v:holdAnchorCost} 降至 {v:holdShipCost}（召回率 {v:holdAnchorRecall}% → {v:holdShipRecall}%，时延中位数 {v:holdAnchorP50} → {v:holdShipP50} ms，零误挂）；在预先登记只读一次的新鲜集上，质量等价（代价 {v:freshAnchorCost} → {v:freshShipCost}，零误挂，外部语音 agent 异常率 {v:freshShipExtErr}%），挂断死寂时延配对缩短 {v:freshLatDiffAbs} ms（中位数 {v:freshAnchorP50} → {v:freshShipP50} ms，p90 {v:freshAnchorP90} → {v:freshShipP90} ms）。五模型测验组重测表明 `L3` 难题由 {v:diffBeforeL3} 通降至 {v:diffAfterL3} 通；编译后的产品代码在全部 {v:totalCalls} 通录音上与离线评测台 100% 逐通一致。

## 1 问题与不变式

在冻结底层实时语音模型（`gpt-live-1.1`）、上游流式判定模型（`gpt-6-luna`）以及官方通话环 `LIVE_GRAPH` 拓扑的前提下，挂断策略必须在三类参与方之间同时守住边界：人类来电者要求不打断未说完的话且道别后迅速收线 [@speko; @sharon2026eot]；打进来的外部自动语音助手（如航班通知、预约核验机器人）要求查单等待期间不被掐断、播报办结后一轮挂清 [@roark]；omne 自身的通话模型要求回答不被过早发出的 `session.close` 腰斩 [@openclaw178808; @fdbench]。

系统守四条硬不变式：第一，`LIVE_GRAPH` 的节点集合与边拓扑不动（进 `hang` 节点的路径维持两条 `route.evaluated` 转移）；第二，判定只看人最后说的那一句，出现后台委托（`delegation`）立即作废当前过线状态；第三，挂断只能在通话模型说了一句与来电句重叠或在其后的话（`model.endMs >= caller.startMs`）时发起；第四，一次误挂的代价按一次漏挂的 10 倍计 [@np2018; @crc2022]。

## 2 相关工作与机制借鉴

会话分析指出电话收尾是由预收尾与终结交换组成的双人相邻对序列 [@schegloff]。既有锚点方案仅对「来电人发起收尾 → 助手放行」这一种相邻对次序建模；然而真实多轮辅助通话中，助手办完一项委托后常主动发起预收尾询问（「还有别的事吗？」「那我先挂了？」），此时来电人的第二相邻对成员往往只是极简确认词（「没了」「行」「Yeah」「特にないです」）。XTurnix 证明轮次控制必须在完整前文下按交互相位做状态依赖的二元决策 [@xturnix]，Speko 的生产基准也指出普通音量的简短应答词若无对话状态门控会造成极高误触发 [@speko]。

在端点等待时间上，Sharon 等人的多模态消融证明纯文本句法完备信号在多从句轮次上误报率高达 74.8%，必须与静默累积时长联合门控 [@sharon2026eot]，且跨语种统一分类头虽可迁移到声调与重音语系，但恒定阈值须在多语种集合上逐格核验无退化 [@sharon2026multi]。在判定开销裁剪上，JEV-VAD 提出任务前置条件化与前缀裁剪以权衡端点质量与计算资源 [@jevvad]，而提示词敏感性与否定弱点研究表明把多个可观察判据塞进同一道析取题或随意改写表面格式会导致分类边界剧烈漂移 [@sclar; @jang; @decisions]。我们在第二轮与收口抽检中直接检验了这两组张力。

## 3 数据集、家族隔离切片与五模型难度测验组

本课题共维护 {v:setCount} 套、合计 {v:totalCalls} 通真实 `gpt-live-1.1` 通话录音（主测评集 {v:primaryCalls} 通，另含第三轮同源音频交代对照集 {v:r03AbCalls} 通），覆盖中文（`zh`）、英语（`en`）、法语（`fr`）、俄语（`ru`）、阿拉伯语（`ar`）、日语（`ja`）、韩语（`ko`）、粤语（`yue`）、马来语（`ms`）与新加坡口音英语（`en-SG`）十种语音语言。各套构成、切片归属与开发重叠见 {表:datasets}。

!table datasets

新录十语种语料（`m10tune`、`m10hold`、`m10fresh` 共 180 通主集，360 句地道口语脚本）由 18 个独立脚本模板家族按六类现象（复杂单句主动收尾、模型提议后极简确认收尾、分步假预收尾继续提问、守门题陷阱、外部语音 agent 办结收尾、外部语音 agent 查单保持在线）以固定种子 `20261210` 分层随机切入 `tuning`、`holdout`、`fresh`，跨切片零模板家族重叠、与旧集零文本重叠。每语种覆盖 9 个 `gpt-4o-mini-tts-2025-12-15` 24 kHz PCM 音色，每切片含 40 通安静与 20 通确定性背景噪声条件、40 通人类来电与 20 通外部自动语音来电。

难度等级不由人工指定，而由五个跨代际与尺寸的带版本模型（`gpt-6-luna`、`gpt-5.4-nano-2026-03-17`、`gpt-4.1-mini-2025-04-14`、`gpt-5.4-mini-2026-03-17`、`gpt-6.1-sol`）在每通转写上独立测验定级（错误率 `< 1/3` 为 `L1`、`[1/3, 2/3)` 为 `L2`、`>= 2/3` 为 `L3`）。锚点规则下 5 个模型全错的 {v:allWrongBefore} 通经逐通人工复核确认脚本标注全部正确，均属语音识别失真、旧单句拼接干扰或模型未接道别的真实 `L3` 难题。

## 4 方法：句法自适应静默钟与双序收尾交换

定稿方法分传输层与环图路由层两步协同，均不改动 `LIVE_GRAPH` 节点与边拓扑：

1. **传输层句法自适应静默钟（`@omne-harness/pi-ai-transport`）**：分段器在收到来电人每段转写增量时，检查当前累积片段去掉首尾空白后是否匹配句末终结标点 `/[.?!。？！…]$/u` 且不少于 2 个字符；匹配则等待 `CALLER_MARKED_SILENCE_MS = 1600` ms 静默后交出判定，否则等待 `CALLER_SILENCE_MS = 1850` ms。该判据完全驻留在 `Model` 传输层自有句法分段概念内，不认识任何 `Agent` 判定题名。
2. **双序收尾交换自动机（`@omne-harness/agent`）**：来电侧保留五道原子守门题（`asks`、`other_end`、`quote`、`later`、`keep`，线均为 `0.90`），将主动收尾题 `closes` 的线由 `0.20` 微调至 `0.21`，并新增原子题 `done`（线 `0.90`，识别紧接助手收尾询问或挂断提议后的「没了」「行」「no, that's all」等确认，排除清单项与任务子步）；模型侧仅问一道 `lets_go`（传输交出线设为 `0.71`）。在同一来电句无守门题过线且未被后续语句或委托作废时：
   - **第一序（人主动收尾）**：`closes >= 0.21`，且存在 `endMs >= lastAt` 的模型句满足 `double(probability) >= 0.90`；
   - **第二序（模型提议后人确认）**：`done >= 0.90`，且存在 `endMs >= lastAt` 的模型句满足 `lets_go >= 0.71`。
   `HELD` 暂存表达式改为幂等写法，确保同一句同时触发 `closes` 与 `done` 后若遇委托作废，原句文本仍完整归还后台会话。

## 5 评测协议、三轮迭代与新鲜集终验

所有比较均在运行前预先登记于路线图卡 `#2222`（三轮协议评论 `7581657157`，新鲜集终验评论 `7582098998`）：等价门槛固定为 `ε_cost = 0.05` 代价点/通，采用按脚本模板家族聚类的 10,000 次贝叶斯自助法 [@rubin]，以 90% 区间判 TOST 等价、95% 区间判优劣，并对「语言 × 难度」切片施加 Holm 逐步护栏校正。三轮爬山与收口终验的完整轨迹见 {表:rounds}，三大切片上的代价与死寂时延对比见 {图:splits}。

!table rounds

!figure splits

三轮迭代中的三次否证提供了与正结果同等重要的机制边界：

- **第一轮内圈否证（过滤无词纯标点增量）**：尝试忽略流式语音识别单独吐出的纯标点增量（`ignoreSpeechlessCaller`），在调优集上抹掉了句中逗号与问号携带的未完句信号，使误挂由 9 升至 11（总代价 188，触发 `en/L1` 与 `zh/L2` 护栏拒绝）。去掉该过滤后，纯句法自适应静默钟 `r01` 在调优集（时延配对差 `{v:r01TuneLatDiff}` ms，95% 区间 `[{v:r01TuneLatLo}, {v:r01TuneLatHi}]` ms）与留出集（`{v:r01HoldLatDiff}` ms）上零退化省时，按「质量相当且资源更省」采纳。
- **第二轮对照否证（`r02a` 合并析取守门题）**：在全部 6,221 个片段上实测把五道原子守门题合并为两道 `OR` 析取题，结果单子句漏拦与假阳性误拦并发，调优集总代价恶化至 {v:r02aCost}（误挂 {v:r02aEarly}、漏挂 {v:r02aMissed}），同时因全量增量中模型侧占约 62%，模型侧增加一道题反而使每通判定 token 净增 `{v:r02aTokDiff}`。对照之下，保持五道原子守门题且模型侧零新增题的双序自动机 `r02` 在调优集把代价压至 {v:r02TuneCost}（95% 区间 `[{v:r02TuneCiLo}, {v:r02TuneCiHi}]`），留出集把代价由 {v:holdAnchorCost} 压至 {v:holdShipCost}（95% 区间 `[{v:r02HoldCiLo}, {v:r02HoldCiHi}]`）。
- **第三轮第 2 阶实测否证（`r03` 放宽收尾交代）**：在 60 个十语种剧本同源缓存音频上实测催促 `gpt-live-1.1` 更积极回复明确道别，虽救回日语单句 `m10tune-fam-01-ja`，但在中文分步假预收尾 `m10tune-fam-08-zh` 上诱使模型过早说出「好的，再见」（误挂 `0 -> 1`，配对代价 `2 -> 14`，95% 区间 `[{v:r03CiLo}, {v:r03CiHi}]`），按规则回退至原保守交代。

## 6 部件消融、预先登记偏离说明与多维切片读数

按优化协议 5.3 节在 535 通调优集上逐一拿掉定稿方案的每个部件（{表:ablation}）。消融发现 `r02` 原型中检查上一句模型转写是否带问号的正则门控拿掉后，总代价由 {v:r02TuneCost} 进一步降至 {v:tuneShipCost}（多救回 1 通无问号句尾的礼貌收尾提议，且彻底消除语种标点依赖），故按规则将该正则裁掉；其余每一项（句法静默钟、`done` 第二序、`closes >= 0.21`、`lets_go >= 0.71`、五道守门题、模型侧把关）拿掉后均导致代价或时延恶化。

!table ablation

**预先登记与偏离说明**：第一，`m10fresh` 60 通新鲜集只读一次运行中，原登记 `r02` 与裁掉问句正则后的 `shipped-r02-ablated` 逐通结局与时延完全一致（误挂 {v:freshShipEarly}、漏挂 {v:freshShipMissed}、挂对 {v:freshShipRight}，时延配对缩短 `{v:freshLatDiffAbs}` ms，95% 区间 `[{v:freshLatLo}, {v:freshLatHi}]` ms）；第二，40 通多轮样本等价抽检显示缩写公共导语 `LATEST` 在 `gpt-6-luna` 上会产生 `3/40` 次过线翻转，为保持产品线上题文与 715 通实录触发 100% 同文，产品 `prompts.ts` 保留实录原题文，并如实计入新增一道 `done` 题带来的每通 `{v:tuneTokAdded}`..`{v:freshTokAdded}` 输入 token（约 `$0.0006..$0.0009`/通），由课题负责人按权衡授权拍板采纳。

按十种语言、五模型难度等级与两类用户分拆的读数及采纳前后难度等级迁移见 {表:languages}、{表:diffuser} 与 {图:difficulty}。

!table languages

!table diffuser

!figure difficulty

## 7 逐例错例分析与被解决性

定稿方案在全部 {v:primaryCalls} 通主测评集（调优 + 留出 + 新鲜）上共发生 **{v:totalEarlyCount} 通误挂**（较锚点少 1 通，其中留出集、新鲜集与十语种新调优集共 180 通上均为 **0 通误挂**），逐例全部列于 {表:early}；相对锚点发生结局变化的全部 {v:changedCount} 通列于 {表:rescued}。

!table early

!table rescued

这 {v:totalEarlyCount} 通残余误挂全部来自旧中文录音集：2 通为语音识别把非收尾句听成「谢谢再见」「我要睡觉了」（`dev3:dev3-zh-074`、`mtfresh:mt-offer-accept-04`）；5 通为来电人自己说出收尾话、助手放行后脚本在 8 至 14 秒后又反悔开口（`mt-false-preclose-03/04`、`mt-keep-open-03`）；1 通为新交代下模型隔轮追问挂断被旧分匹配（`mtonb:mt-offer-accept-06`）。而原本贴在 `closes = 0.20` 线上的 `mtfresh:mt-offer-accept-06` 已被 `0.21` 门槛消除。

残余漏挂（调优 {v:tuneShipMissed} 通、留出 {v:holdShipMissed} 通、新鲜 {v:freshShipMissed} 通）在多轮与十语种新集上高度集中于单一成因：**实时语音模型未说出告别词**（例如韩语外部自动助手 `m10tune-fam-15-ko` 道别后模型仅答 `"네, 감사합니다."`，阿拉伯语外部助手 `m10hold-fam-14-ar` 道别后模型反问 `"هل تحتاج شيئاً آخر؟"`，以及 `mtdone:mt-offer-accept-11/12` 模型保持沉默）。各「语言 × 难度」格子的被解决性统计见 {表:solvability}。

!table solvability

## 8 有效范围与局限

1. **合成人声边界**：十语种新集与旧集均采用合成人声加背景噪声，尚未覆盖真人自然通话中的咳嗽、笑声、重叠抢话与超 2 秒犹豫停顿；真人录音应作为后续漂移哨兵。
2. **旧集历史近似**：旧 434 通录于无收尾交代的 `front.txt` 下，旧单句 342 通的来电题与 `lets_go`/`done` 来自旁路重问（回答被截断的 24 通全部出在这批无收尾交代的旧录音上，新交代十语种录音上的截断率已降至 3.6%..4.3%）。
3. **新增一道来电题的资源代价**：保留实录原题文的 `done` 使每通挂断前判定输入增加约 `{v:tuneTokAdded}`..`{v:freshTokAdded}` token（按 2026-12-10 `openai/gpt-6-luna` `$0.10 / 1M` 输入价目表折合每百通约 `+${v:tuneUsdAdded}`..`+${v:freshUsdAdded}` 美元）。
4. **产品逐通对齐**：`node bench/replay.mjs` 在全部 {v:totalCalls}/{v:totalCalls} 通录音上核验编译后的 `@omne-harness/pi-ai-transport` 与 `@omne-harness/agent` 产物，挂断句与挂断时刻（1 毫秒内）无一通偏差。

## 9 参考文献

!refs
