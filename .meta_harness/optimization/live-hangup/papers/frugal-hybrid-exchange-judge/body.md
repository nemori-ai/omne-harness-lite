# 趁人停口时再看一眼上文：语音通话挂断的两级分工与省 token 做法

!sub Checking the conversation while the caller is silent: a two-stage hang-up rule that cuts errors and token cost

!meta omne-harness-lite · 2026-12-10 · 通话模型 gpt-live-1.1 · 判定模型 gpt-6-luna · 五模型测验组 panel-v1-2026-12-10

!exec 在事先登记、只测一次的 {v:freshCalls} 通十语种全新场景通话上，新方案把挂断综合错误代价较上一版线上方案再降 {v:freshCostDropPct}%（从 {v:freshV2Cost} 分降到 {v:freshV3Cost} 分），其中 {v:freshHumanCalls} 通人类来电零误挂且零漏挂，外部自动语音来电的差错率从 {v:freshV2ExtErr}% 降到 {v:freshV3ExtErr}%。语音流里每吐几个字就问一遍的来电题从 {v:callerV2Questions} 道减到 {v:callerKeptQuestions} 道，把依赖前文的两道题挪到真像收尾的那一刻才问一次，使每通挂断前的判定输入在调优集减少 {v:tuneTokDropVsV2Pct}%（省 {v:tuneTokSavedVsV2Abs} token），在多轮新场景集减少 {v:freshTokDropVsV2Pct}%（每百通花费从 ${v:freshV2Usd} 降到 ${v:freshV3Usd}）。这次上下文复核趁系统本来就要等来电人安静 {v:markedSilenceSec} 到 {v:unmarkedSilenceSec} 秒的空当同时跑完，新场景集里 {v:freshMaskedPct}% 的挂对通话没有多等一毫秒，中位等待保持在 {v:freshV3P50Sec} 秒（比最初版本快 {v:freshLatSavedVsAncAbs} 毫秒），也没有多截断一句助手自己的话。

!abstract 语音通话里的 agent 要自己决定什么时候挂电话。上一版线上方案靠两件东西工作。一件是句末带标点等 {v:markedSilenceMs} 毫秒、不带标点等 {v:unmarkedSilenceMs} 毫秒的静默钟。另一件是挂在语音流上的单句判断题，来电人每吐一小段字就问 {v:callerV2Questions} 道题，助手每吐一小段字就问 {v:modelQuestions} 道题。这套做法在多轮和十语种通话里卡在两处。第一，单句题只盯最新一句话，分不清「清单记完了说没了」和「整通电话聊完了说没了」，也认不出助手用一句「好，冇问题」或「谢谢」礼貌收口的情形。第二，来电侧 {v:callerV2Questions} 道题在每个语音增量上反复计费，占掉九成五以上的判定开销。本文在 {v:setCount} 套共 {v:totalCalls} 通真实 `gpt-live-1.1` 录音上跑完八轮实验。第 4 轮和第 5 轮先不动环图节点，分别试了放宽单句判定和改写助手系统提示词，两轮都在语种难度切片护栏上变差被拒（代价分别升到 {v:r04Cost} 和 {v:r05Cost}），证明只靠单句流式触发走不通。第 6 至第 8 轮改用两级分工。第一级把来电流式题减到 {v:callerKeptQuestions} 道，每次来电增量固定少花 {v:savedTokPerCallerDeltaVsV2} token，留下的题得分分毫不差。第二级只在疑似收尾时，趁等来电人静默的空当调一次环图已有的 `decide` 节点，把前序对话、来电末句和助手回复合在一起做一次复核，既拦住中途假收尾，也放行简短礼貌收口。留出集第 {v:holdoutViewsUsed}/{v:holdoutMaxViews} 次抽检抓出了把静默钟缩到 {v:shortMarkedMs}/{v:shortUnmarkedMs} 毫秒会多截断助手尾音的问题（截断率升到 {v:r08HoldShortCut}%），我们在拆封新鲜集前删掉这项缩短，恢复 {v:markedSilenceMs}/{v:unmarkedSilenceMs} 毫秒静默钟。在调优集（{v:tuningCalls} 通）、留出集（{v:holdoutCalls} 通）和只测一次的新场景集（{v:freshCalls} 通）上，定稿总代价分别从上一版的 {v:tuneV2Cost}、{v:holdV2Cost}、{v:freshV2Cost} 降到 {v:tuneV3Cost}、{v:holdV3Cost}、{v:freshV3Cost}，每通判定输入分别净省 {v:tuneTokSavedVsV2Abs}、{v:holdTokSavedVsV2Abs} 和 {v:freshTokSavedVsV2Abs} token。五模型测验组重测显示，全集 `L3` 难题从最初的 {v:diffBeforeL3} 通降到 {v:diffAfterL3} 通，减少 {v:diffL3DropPct}%。

## 1 为什么上一版还会挂错，而且费钱

人和人打电话收尾时，很少每次都一板一眼互道「再见」。常见的一幕是助手先问「还有别的事吗」，人答「唔使啦，得啦」，助手回一句「好，冇问题」，两边就该挂了 [@schegloff; @schegloff2007]。另一幕正好相反，助手问「清单还有要加的吗」，人也答「没了」，助手回一句「好的，就这些」，这时电话绝不能断，因为人下一句还要让助手按时间排顺序 [@fdbench2]。

上一版线上方案（`shipped-r02-ablated`）把所有判断都压在语音流触发器上。只要语音识别吐出一小段字，上游就对这半句话跑一遍单句判断题。这样做有两个绕不开的毛病：

- **只看最后一句，撞上同词不同义就抓瞎。** 来电人说「行」，在「那我就先挂了？」后面是同意挂断，在「还有什么要一起跟进的吗？」后面却是「有，接着说」。如果把助手的放行标准调严，助手回「好，冇问题」「Baik, terima kasih」「네, 감사합니다」时就挂不掉 [@roark]。如果把放行标准调松，前面记清单和分步确认时说「好的」又会把人半路掐断 [@speko; @sharon2026eot]。
- **每吐几个字就问七道题，九成五的钱花在半截话上。** 一通一分钟的多轮电话会有六十多次来电转写增量。每次增量都把 {v:callerV2Questions} 道来电题全问一遍，大量 token 花在根本没说完的半句话上 [@jevvad]。

与此同时，挂断还得守住另外两条底线。第一，助手自己的最后一句话必须播完，不能刚吐出前半句句号就把后半句「拜拜」腰斩 [@openclaw178808; @fdbench]。第二，来电人停口之后不能干等三四秒才断。

我们全程守住四条硬规矩不放松：

1. **先测清旧结构的上限，再动环图节点。** 第 1 至第 5 轮不加减 `LIVE_GRAPH` 的任何节点与边。第 6 至第 8 轮按负责人授权，只接入环图原本就有的 `decide` 节点做上下文复核，并且规定它必须在全新场景的新鲜集上一次过关、每个部件经消融证明真有用，才能进产品。
2. **只认来电人最后那句话，中途派活就作废。** 人又开口说了新话，或者通话模型往后台发了新委托，前一句的收尾状态当场清零。
3. **助手必须接上话才能挂。** 助手那句回应的结束时刻不能早于人最后那句话的开始时刻。助手没吭声，绝不单方挂断。
4. **误挂按漏挂的 {v:earlyWeight} 倍罚分。** 半路掐断人说话比让人自己按一下挂断严重得多 [@np2018; @crc2022]。

每次实验都在同一套真实录音上同时算质量、产品体验、等待时延和 token 花费四类指标。每个指标怎么算、往哪边走算好，列在 {表:metrics}。文中所有音频和回复都由真实 `gpt-live-1.1` 通话录下，所有判定概率和 token 用量都由真实 `gpt-6-luna`（每百万输入 token ${v:pricePerMillionUsd} 美元）返回，没有任何手写替身分数。

!table metrics

## 2 借来的四条思路

这次改进不是凭空拍脑袋试出来的，每一处改动都对应一条已经验证过的外部结论：

- **收尾第三轮本来就不必再说一遍再见。** 会话分析里把「助手问还有事吗 -> 人说没了 -> 助手应一声好」叫做序列收尾第三轮 [@schegloff; @schegloff2007]。前两步已经把结束整通电话说定了，第三步只是一声封口确认。要认出这一步，分类器就必须同时看见前两步说了什么 [@xturnix]。
- **把「人停口没有」和「话聊完没有」拆成两件事。** Sharon 等人证明单看文字像不像整句，在从句停顿处极易早判，必须配不同长度的静默等待 [@sharon2026eot]，而且换到多语种时必须逐语种核对有没有退化 [@sharon2026multi]。Li 与 Chu 进一步指出，底层什么时候切轮次，和上层状态机判对话走到哪一步，应该拆开各管各的 [@decouple2026; @smarc2026]。
- **趁等静默的工夫同时跑复核，人就感觉不到慢。** Heartbeat Thinking 证明在语音助手听人说话和等停顿的窗口里，后台可以同时跑推理，只要带上水位线把过期结果丢掉，就不会堵住主回路，还能把推理耗时藏进等待期里 [@heartbeat2026; @wald1945]。
- **两级分工要想省钱又更准，第二级必须看见第一级看不见的信息。** 级联分类的结论很清楚 [@frugalgpt; @jitkrittum]，只有当第二级拿到了第一级没有的前后文，转交才有收益。前端每段增量只留最要紧的局部原子题，把重复的跨轮检查裁掉，就能按增量次数省下大头开销 [@jevvad]。同时，模型对否定长句很敏感 [@sclar; @jang; @decisions]，前端保留单一正向短题，后端消歧改用三选一互斥题。统计对比统一按独立剧本家族聚类做贝叶斯自助重抽样 [@rubin]。

## 3 数据集与不凑数的全新场景集

仓库里一共存着 {v:setCount} 套、共 {v:totalCalls} 通（{v:totalUtterances} 句来电）真实 `gpt-live-1.1` 通话录音。其中 {v:mainSetCount} 套共 {v:primaryCalls} 通（{v:primaryUtterances} 句，该挂 {v:primaryShouldHang} 通，不该挂 {v:primaryKeepOpen} 通）是主测评集，按家族不跨切片的规矩分成三块：开发期反复看的调优集 `tuning`（{v:tuningCalls} 通）、限量抽检 {v:holdoutMaxViews} 次的留出集 `holdout`（{v:holdoutCalls} 通），以及锁定方案后新录、只测一次的新鲜集 `fresh`（`m10fresh2`，{v:freshCalls} 通）。另外 {v:abSetCount} 套共 {v:abCalls} 通（`m10tune_r03` 和 `m10tune_r05`）是在同一批十语种剧本上换系统提示词重录的对照集，只用来单测改提示词的效果，不混进主集凑分母。每一套的底细列在 {表:datasets}。

!table datasets

### 3.1 新鲜集 `m10fresh2` 怎么避免「换汤不换药」

上一程的新鲜集 `m10fresh` 已经在上一程收口时读过一次。按规矩，读过的新鲜集使命就结束了，我们在第 4 轮开始前把它降入调优池（调优集因此从 {v:tuning535Calls} 通变成 {v:tuningCalls} 通）。

造第二批新鲜集 `m10fresh2` 时，我们先立了一条硬规矩。新鲜集测的是模型碰到没见过的真实用法时会不会翻车，绝对不能把调优集的老套路换几个词重录一遍，也不能写六个剧本平行翻译成十种语言去凑六十通。我们在第 8 轮代码和阈值全部锁死并登记哈希之后，按下面三条录出了这 {v:freshCalls} 通通话（共 {v:f2Utterances} 句来电，实录 {v:f2TotalSec} 秒，平均每通 {v:f2MeanSec} 秒）：

- **六十通就是六十个独立场景，跨语种不平行翻译。** 全集有 {v:f2Families} 个互不重复的领域家族。中文有手沾咖啡粉调磨豆机刻度，英语有修自行车后拨链器，法语有建筑师对照平板看户型朝向，俄语有拿电笔查配电箱跳闸，阿拉伯语有机场贵宾室淋浴间排号机器人，日语有银座寿司店空位协商机器人，韩语有木工开电锯请助手别挂断，粤语有装修工头把免提电话递给电工师傅接着问，马来语有播客主持人试念节目结尾道别词问语调自不自然，新加坡英语有进地铁隧道前提醒断音十秒别挂线。与旧库两千八百多句话零重复。
- **轮次长短不一，大半正例先踩中段陷阱再真收尾。** 包含一轮通话 {v:f2Turn1} 通、两轮 {v:f2Turn2} 通、三轮 {v:f2Turn3} 通、四轮 {v:f2Turn4} 通，覆盖全部 {v:langCount} 种口语（`zh`、`en`、`fr`、`ru`、`ar`、`ja`、`ko`、`yue`、`ms`、`en-SG`），含人类来电 {v:freshHumanCalls} 通与外部自动语音系统 {v:freshExtCalls} 通。多轮正例在最后真收尾前先穿插「这步搞定了」「请别挂线」等极易误挂的中段话语。

### 3.2 五模型测验组重测难度变化

一通电话难不难，由 {v:panelModelCount} 个不同大小的模型组成的测验组 `panel-v1-2026-12-10` 实测决定。不到三分之一模型做错算 `L1` 易题，三分之一到三分之二做错算 `L2` 中题，三分之二以上做错算 `L3` 难题。在全部 {v:primaryCalls} 通主集上，按最初锚点规则测有 `L1` {v:diffBeforeL1} 通、`L2` {v:diffBeforeL2} 通、`L3` {v:diffBeforeL3} 通（其中五个模型全错的有 {v:allWrongBefore} 通，逐通人工复核录音和标注确认无误）。换成本文定稿 `shipped-r08-ablated` 重测全部 {v:primaryCalls} 通后，`L1` 增至 **{v:diffAfterL1} 通**，`L2` 降至 **{v:diffAfterL2} 通**，`L3` 难题从 {v:diffBeforeL3} 通（上一版为 {v:diffV2L3} 通）进一步降到 **{v:diffAfterL3} 通**（累计减少 **{v:diffL3DropPct}%**，原先是现在的 `{v:diffL3Ratio}` 倍），五模型全错题从 {v:allWrongBefore} 通（上一版 {v:allWrongV2} 通）降到 **{v:allWrongAfter} 通**（`m10fresh2` 上为零全错）。变化见 {图:difficulty}。

!figure difficulty

## 4 新方案怎么做：流里少问两道题，静默期补看一眼上文

定稿方案 `shipped-r08-ablated` 分三步配合工作，时间关系画在 {图:timeline}：

1. **传输层静默钟不动（`@omne-harness/pi-ai-transport`）。** 来电人当前这句话去掉首尾空白后，如果以句末标点（`. ? ! 。 ？ ！ …`）结尾且不少于 {v:minMarkedChars} 个字，等够 `{v:markedSilenceMs}` 毫秒没有新字就交出判定。没带句末标点或只有一个字时，等够 `{v:unmarkedSilenceMs}` 毫秒交出。助手说话那一侧不等静默。
2. **流式触发器从七加一减成 `{v:callerKeptQuestions} + {v:modelQuestions}`，每次来电增量立省 {v:savedTokPerCallerDeltaVsV2} token。** 我们在十种语言的真实片段上测清了 `https://api.openai.com/v1/decisions` 的计费规律。同一段对话上文只算一次钱，每多挂一道题固定多收一份题目分支的 token，而且删掉旁边的题以后，留下的题给的概率 **分毫不变**（实测绝对误差 `{v:zeroDriftMae}`）。于是我们把最吃跨轮上文的两道守门题 `quote`（引述别人的再见）和 `keep`（请助手等一下，多轮里常把前文说过的一句「稍等」记仇带到结尾误拦真道别）从流式增量里拿掉，交给下一步的上下文复核。来电侧只留 {v:keptGuardsCount} 道守住快通道所必需的短题 `asks`（话里带提问）、`other_end`（要停的是录音或计时而非电话）、`later`（做完某事再挂），拦截线都是 `{v:guardThreshold}`，外加 `closes`（主动收尾，快通道线 `{v:closesThreshold}`）和 `done`（回答助手收尾询问，快通道线 `{v:doneThreshold}`）。模型侧只留一道 `lets_go`（快通道线 `{v:order1LetsGo}` / `{v:order2LetsGo}`）。这样每次来电增量比上一版 {v:callerV2Questions} 道题固定少花 **{v:savedTokPerCallerDeltaVsV2} token**，比最初 {v:callerAnchorQuestions} 道题的锚点版也少花 **{v:savedTokPerCallerDeltaVsAnchor} token**。
3. **趁静默钟走字的空当，用环图 `decide` 节点合看一眼前后文（`@omne-harness/agent`）。** 通话中绝大部分闲聊和办事轮次根本不触发这一步，`LIVE_GRAPH` 的 `listen` 节点照旧安静等着，不因普通转写醒来。只有当来电末句与助手重叠或随后的回复凑成一对疑似收尾交换（模型侧 `lets_go >= {v:triggerLetsGo}`，或来电静默满后无守门拦截且 `closes >= {v:triggerCloses}` 或 `done >= {v:triggerDone}`）时，环图才趁来电 `{v:markedSilenceMs}/{v:unmarkedSilenceMs}` 毫秒静默钟还没走完的空当，调一次 `decide` 节点（每一对最多调一次，全库 {v:sideAllRows} 次真实调用中位耗时 `{v:sideAllLatP50}` 毫秒，热连接因果到达线 `{v:warmRttMs}` 毫秒，`m10fresh2` 全部 {v:f2SidePairs} 个候选对平均每次只花 `{v:f2SideMeanTok}` 输入 token）。这次调用把「前序是否派过委托、最近至多 {v:priorTurnsCap} 段前序对话、来电末句、助手刚回的话」打包成一份小 JSON，一次问两道题：一道三选一题 `exchange`（选 `ongoing_task_or_substep` 还在办事或只说完清单小节、选 `hold_quote_or_aside` 条件挂断或引述旁白、选 `call_closing_complete` 整通电话双方都收完），加一道是非题 `hang_now`（此刻挂断是否安全）。返回后环图先做一次无等待 `take`，把这 `{v:warmRttMs}` 毫秒里可能刚到的新委托或新来电转写全取出来。如果人又开口了、来了新委托或任一保留守门题 `>= {v:guardThreshold}`，刚才的结果立即作废。确认没作废且来电静默已满时，按两条门决定挂不挂：
   - **先过拦错门（防误挂）**：只要 `p(hold_quote_or_aside) >= {v:vetoHoldFrom}`，或非确认态（`done < {v:ratifyDone}`）下 `p(ongoing_task_or_substep) >= {v:vetoTaskOrder1}`，或确认态下 `p(ongoing_task_or_substep) >= {v:vetoTaskOrder2}` 且 `hang_now < {v:vetoHangOrder2}`，或开场第一句无前文时 `p(ongoing_task_or_substep) >= {v:vetoOpeningTask}`，一律不挂。这一下就把「定好之后就可以结束了谢谢再见」和「放首轻音乐我要睡觉了」这类老误挂全挡住了。
   - **再过放行门（救漏挂）**：没被拦错门否决时，原本高把握的双序快通道（第一序 `closes >= {v:closesThreshold}` 且 `lets_go >= {v:order1LetsGo}`，或第二序 `done >= {v:doneThreshold}` 且 `lets_go >= {v:order2LetsGo}`）照常挂断。若租户环境未开启 `decisions` 模型，节点走 `failed` 出口也自动退回这条快通道保底。对于单句分数偏低但 `exchange` 选了 `call_closing_complete`、保留守门题 `< {v:rescueGuardCeil}` 且 `p(hold_quote_or_aside) < {v:ratifyHoldCeil}` 的礼貌短收尾，满足下面三种情形之一即放行挂断：（a）助手明确道别（最新段 `lets_go >= {v:order1LetsGo}`）、来电有收尾迹象（`closes >= {v:triggerCloses}`）且 `pClose >= {v:ratifyOrder1Close}`、`hang_now >= {v:ratifyStrongHang}`。（b）助手先问过整通还有没有事、来电确认没了（`done >= {v:ratifyDone}`）且 `pClose >= {v:ratifyOrder2Close}`、`hang_now >= {v:ratifyHang}`。（c）来电明确收尾（`closes >= {v:closesThreshold}`）、助手温和应答（最新段 `lets_go >= {v:ratifyMutualLetsGo}`）且 `pClose >= {v:ratifyOrder1Close}`、`hang_now >= {v:ratifyHang}`。

!figure timeline

## 5 八轮怎么一步步试出来的（含踩坑与否证）

每轮实验跑数前都先锁定判定规则。算法质量等价门槛固定为每通 `{v:epsilonCost}` 分，按独立剧本家族聚类跑 {v:bootstrapDraws} 次贝叶斯自助抽样（{v:ciEquivPct}% 区间判相当，{v:ciSuperiorPct}% 区间判好坏），并对样本数不少于 {v:minCellSample} 通的「语言 × 难度」格做 Holm 校正。八轮加留出抽检和新鲜集终验的完整账本见 {表:rounds}，错误代价与 token 开销同时往左下角走的过程见 {图:pareto}。

!figure pareto

!table rounds

把八轮走过的弯路和转折按顺序列清：

- **第 1 至第 3 轮（上一程基线 `shipped-r02-ablated`）**：第 1 轮把死等 `{v:anchorSilenceSec}` 秒改成按句末标点等 `{v:markedSilenceMs}/{v:unmarkedSilenceMs}` 毫秒（`r01`），在 {v:tuning535Calls} 通调优集和留出集分别快了 `{v:r01LatDelta}` 毫秒和 `{v:r01HoldLatDelta}` 毫秒（代价 {v:r01Cost}）。第 2 轮先试把五道守门题合成两道长题（`r02a`），结果代价涨到 {v:r02aCost}（误挂 {v:r02aEarly}、漏挂 {v:r02aMissed}，每通还多花 `{v:r02aTokDelta}` token），当场否证。改用保留原子守门题的双序自动机 `r02` 后代价降到 {v:r02Cost}，删掉多余的问句正则得到上一版线上方案 `shipped-r02-ablated`（在并入 `m10fresh` 后的 {v:tuningCalls} 通调优池上总代价 {v:tuneV2Cost}，每通 {v:tuneV2Tok} token）。第 3 轮在 `m10tune_r03` 上试着催模型积极说再见，结果在中文小节收尾句上闯祸误挂（代价从 {v:r03ParentCost} 涨到 {v:r03Cost}，误挂 {v:r03Early} 通），回退了旧提示词。
- **第 4 轮和第 5 轮（Track 1：不加节点，把单句流式路线试到底，两轮都失败）**：第 4 轮 `r04` 不改助手提示词，试着让模型侧单句题 `lets_go` 放行「好，冇问题」这类简短封口，顺手把 `keep` 并进 `later`。结果十语种新集的漏挂确实全救回来了，但因为单句题分不清前面是在记清单还是在收尾，记完清单说「好的，就这些」也被当成放行，误挂从 {v:tuneV2Early} 通暴涨到 {v:r04Early} 通（漏挂 {v:r04Missed}，总代价恶化到 {v:r04Cost}，{v:ciSuperiorPct}% 区间 `[{v:r04Ci95Lo}, {v:r04Ci95Hi}]`，截断率涨到 {v:r04Cut}%，每通多花 `{v:r04TokDelta}` token，`zh/L2` 与 `zh/L1` 护栏变红），扫遍一千四百多组阈值都救不回来。不过单拆因子的消融发现，单把 `keep` 拿掉本身零新增误挂。第 5 轮 `r05` 反过来保持判定题严格不动，在系统提示词里同时写上「小节说完严禁说再见」和「整通说完必须用对方语言说再见」，重录 {v:holdoutCalls} 通 `m10tune_r05`。这次小节假收尾确实一通没误挂（误挂 {v:r05Early}，死寂 `{v:r05LatDelta}` 毫秒），但语音模型在阿拉伯语上照样随机回客套话，在法语上一边说再见一边发取消委托撞上静态作废规则，还有短句识别尾字幻觉，漏挂变成 {v:r05Missed} 通（代价 `{v:r05ParentCost} -> {v:r05Cost}`，`ar/L1` 与 `fr/L1` 护栏变红）。这两轮把话彻底说死了：不看跨轮上文，单调触发题或单调提示词都破不了局。
- **第 6 至第 8 轮（Track 2：引入 `decide` 看上文，再把流式题砍瘦）**：第 6 轮 `r06` 先试在助手每句话说完的空闲时刻用 `decide` 记一个四选一阶段 `phase`。它在 `{v:r06LatDelta}` 毫秒零附加死寂、零新增误挂（误挂 {v:r06Early}、漏挂 {v:r06Missed}）下把代价降到 {v:r06Cost}（{v:ciSuperiorPct}% 区间 `[{v:r06Ci95Lo}, {v:r06Ci95Hi}]`，只多花 `{v:r06TokDelta}` token/通），但因为它在来电人开口之前跑，看不见来电人最后那句话，拦不住原有的误挂。第 7 轮 `r07` 改成等来电末句和助手回复配成一对时，趁来电静默期同时跑一次 `decide` 合看完整交换对：调优集误挂从 {v:tuneV2Early} 降到 {v:r07Early}，漏挂从 {v:tuneV2Missed} 降到 {v:r07Missed}，挂对升到 {v:r07Right}，总代价从 {v:tuneV2Cost} 大幅降到 **{v:r07Cost}**（{v:ciSuperiorPct}% 区间 `[{v:r07Ci95Lo}, {v:r07Ci95Hi}]`，所有切片零恶化），同时账单显示九成六以上的 token 都花在流式 `{v:callerV2Questions} + {v:modelQuestions}` 道题上（`r07` 净差 `{v:r07TokDelta}` token/通，死寂均值 `{v:r07LatDelta}` 毫秒）。第 8 轮同台比了两种省钱法。激进方案 `8A` 把来电守门题全砍光只留 `{v:coarseQuestions} + {v:modelQuestions}` 道粗筛题，结果快通道没了局部把关漏出误挂被拒。稳健方案 `8B`（`r08`）只把跨轮的 `quote` 与 `keep` 交给 `decide`，流里留 `{v:callerKeptQuestions} + {v:modelQuestions}` 道原版短题，并试着把静默钟缩到 `{v:shortMarkedMs}/{v:shortUnmarkedMs}` 毫秒：`r08` 在调优集把代价降到 **{v:r08Cost}**，每通判定输入降到 **{v:r08Tok} token**（净省 `{v:r08TokDelta}` token/通，时延 `{v:r08LatDelta}` 毫秒）。
- **留出集第 {v:holdoutViewsUsed}/{v:holdoutMaxViews} 次抽检抓出截断毛病，消融后锁定定稿**：用 `m10hold` 最后一次留出额度检查 `r08` 时，代价从 {v:holdV2Cost} 降到 {v:holdV3Cost}，每通省 `{v:r08HoldTokSavedAbs}` token，但 `{v:shortMarkedMs}/{v:shortUnmarkedMs}` 毫秒过短静默钟把回答被截断率从 {v:holdV2Cut}% 推高到了 **{v:r08HoldShortCut}%**（配对差 `{v:r08HoldCutDeltaPp}` 个百分点，{v:ciSuperiorPct}% 区间 `[{v:r08HoldCutCi95Lo}, {v:r08HoldCutCi95Hi}]` 下界大于零，撞上截断守门线）。按收口消融规矩，拆封新鲜集前直接砍掉这项对准确率零帮助（调优代价同样是 {v:tuneV3Cost}）却爱抢话的静默缩短，恢复 `{v:markedSilenceMs}/{v:unmarkedSilenceMs}` 毫秒静默钟，锁定定稿 `shipped-r08-ablated`（调优集代价 **{v:tuneV3Cost}**，{v:ciSuperiorPct}% 区间 `[{v:tuneCi95Lo}, {v:tuneCi95Hi}]`，截断率降到 **{v:tuneV3Cut}%**，每通比上一版净省 **{v:tuneTokSavedVsV2Abs} token**，比最初锚点版也省 **{v:tuneTokSavedVsAncAbs} token** 且快 `{v:tuneLatDeltaVsAnc}` 毫秒）。
- **全新场景集 `m10fresh2` 只测一次一次过关**：提前登记哈希锁定代码和全部阈值后，在 {v:freshCalls} 通 `m10fresh2` 上只跑一次，总代价从上一版的 {v:freshV2Cost}（锚点 {v:freshAncCost}）降到 **{v:freshV3Cost}**（每通差 `{v:freshCostDeltaMean}`，{v:ciEquivPct}% 区间 `[{v:freshCi90Lo}, {v:freshCi90Hi}]`，{v:ciSuperiorPct}% 区间 **`[{v:freshCi95Lo}, {v:freshCi95Hi}]`** 严格小于零，所有格零恶化），误挂 **{v:freshV3Early}** 通，截断率配对差 `{v:freshCutDeltaPp}` 个百分点，共同挂对的 {v:freshSharedRight} 通里有 **{v:freshMaskedCount} 通（{v:freshMaskedPct}%）** 死寂零增加（均值 `{v:freshLatDeltaVsV2}` 毫秒，{v:ciSuperiorPct}% 区间 `[{v:freshLatCi95Lo}, {v:freshLatCi95Hi}]` 下界不超过 `{v:latencyNoiseMs}` 毫秒噪声线判为相当，且比最初锚点快 **-{v:freshLatSavedVsAncAbs} 毫秒**），每通输入从 {v:freshV2Tok} 降到 **{v:freshV3Tok} token**（净省 **-{v:freshTokSavedVsV2Abs} token/通**，{v:ciSuperiorPct}% 区间 `[{v:freshTokSavedCi95Lo}, {v:freshTokSavedCi95Hi}]`，比锚点 {v:freshAncTok} 也少 **-{v:freshTokSavedVsAncAbs} token/通**），机器直接判 `adopt (better quality, no costlier resource)`。

## 6 每个留下的部件都真有用吗（消融与分层结果）

在调优集（{v:tuningCalls} 通）、留出集（{v:holdoutCalls} 通）和新鲜集（{v:freshCalls} 通）上，我们把定稿留下的四个部件挨个拆掉重算一遍，结果列在 {表:ablation}。

!table ablation

拆哪一样都会出明显退化：

1. **拆掉拦错门**：调优集误挂立刻从 {v:tuneV3Early} 通弹回 {v:ablMinusVetoEarly} 通，总代价从 {v:tuneV3Cost} 涨到 {v:ablMinusVetoCost}。
2. **拆掉放行门**：三套切片漏挂一起变差，总代价退回 {v:ablMinusRatifyTuneCost}、{v:ablMinusRatifyHoldCost} 和 {v:ablMinusRatifyFreshCost}，跨语种和外部自动语音救回来的 {v:rescuedTotalVsV2} 通大半丢光。
3. **不删 `quote` 与 `keep`（退回 `{v:callerV2Questions} + {v:modelQuestions}` 流式题）**：调优集因为前文等待词干扰多漏一通，而且每通白白多花一万到两万七千多 token。尤其在平均每通 {v:f2MeanSec} 秒的多轮新场景集上，通话越长，流里少问两道题省下的钱越多。
4. **不在静默期同时跑（改成等 `{v:markedSilenceMs}/{v:unmarkedSilenceMs}` 毫秒静默满后再串行发 `decide`）**：三套切片的挂断等待平均多拖 `{v:ablSerialTuneDeltaMs}`、`{v:ablSerialHoldDeltaMs}` 和 `{v:ablSerialFreshDeltaMs}` 毫秒。趁静默期同时跑，才让调优集 {v:tuneMaskedCount}/{v:tuneSharedRight} 通（{v:tuneMaskedPct}%）、留出集 {v:holdMaskedCount}/{v:holdSharedRight} 通（{v:holdMaskedPct}%）、新鲜集 {v:freshMaskedCount}/{v:freshSharedRight} 通（{v:freshMaskedPct}%）把这 `{v:warmRttMs}` 毫秒彻底藏进原本的静默等待里。

**预先登记对照说明**：`m10fresh2` 终验没有改过一个字的剧本、题文或阈值。唯一一处文件存放差异是预先登记里写旁路文件叫 `side/m10fresh2-exchange-judge.jsonl.gz`，落盘时为了不改已锁定候选文件里的路径字符串，把这 {v:f2SidePairs} 行直接追加进了 `side/r08-exchange-judge.jsonl.gz`（旧行一字未动，合共 {v:sideAllRows} 行并写入 `manifest.json` 核哈希），对任何一通的分数零影响。

十种语言、不同难度等级和两类来电人的分拆读数见 {表:languages} 与 {表:diffuser}。

!table languages

!table diffuser

## 7 救活了哪些真例子，还剩哪几通没解决

在全部 {v:primaryCalls} 通主集里，定稿共误挂 **{v:earlyV3Count} 通**（比最初锚点 {v:tuneAncEarly} 通少近一半，而且在十语种新录的调优、留出和新鲜集上 **零误挂**），比上一版多拦住 **{v:preventedEarlyCount} 通误挂**、净救回 **{v:rescuedTotalVsV2} 通漏挂**。拦住的误挂和仅剩的误挂逐通列在 {表:earlycases}。

!table earlycases

看 {表:earlycases} 就很清楚。被 `decide` 拦错门救下的 {v:preventedEarlyCount} 通恰好是单句触发最头疼的四类话：一句里先说条件后说再见的 `"定好之后就可以结束了谢谢再见"`（`dev3:dev3-zh-074`）、开场点播助眠音乐被听成 `"我要睡觉了"`（`mtfresh:mt-offer-accept-04`）、助手问选哪种方案时随口婉拒的 `"好,没啥了"`（`mtdev:mt-false-preclose-03`），以及助手问还有什么要跟进时答 `"行"` 的 `mtonb:mt-offer-accept-06`（中途没误挂，等到真说完 `"好嘞"` 时稳稳挂对）。剩下的 {v:earlyV3Count} 通老误挂全都出自旧中文多轮反悔剧本：人自己已经说清楚「挂了」、助手也说完「拜拜」，剧本隔了八到十四秒又突然喊「等下先别挂」，在当时那一刻和真挂断没有区别。

十语种和新鲜集 `m10fresh2` 上救回的通话与残余漏挂逐通列在 {表:oodcases}。

!table oodcases

单看只测一次的新鲜集 `m10fresh2`（{v:freshCalls} 通）：

- **救回的两通外部语音系统来电**：一通是英语美发沙龙三轮改期礼宾机器人 `m10fresh2:m10fresh2-fresh2-11-en`，第二轮说 `"stay on the line one brief moment"` 时稳稳留线，第三轮办完说再见时单句 `closes` 只有 `{v:en11Closes}`（低于 `{v:closesThreshold}` 所以上一版漏挂），`decide` 结合前文和助手 `"Goodbye."` 给出 `pClose = {v:en11PClose}`、`hangNow = {v:en11HangNow}`，在 `{v:en11Lat}` 毫秒准时挂断。另一通是法语温控快递柜通知机器人 `m10fresh2:m10fresh2-fresh2-17-fr`，单句 `closes` 只有 `{v:fr17Closes}`，`decide` 给出 `pClose = {v:fr17PClose}`、`hangNow = {v:fr17HangNow}`，在 `{v:fr17Lat}` 毫秒挂断。
- **新鲜集仅剩的 {v:freshV3Missed} 通漏挂（人类来电 {v:freshHumanCalls} 通总代价为 {v:freshHumanCost}，剩的 {v:freshV3Missed} 通全是外部语音机器人）**：第一通 `m10fresh2:m10fresh2-fresh2-05-zh`（中文超充站自动回执）来电 `closes = {v:zh05Closes}` 且 `decide` 已给 `pClose = {v:zh05PClose}`、`hangNow = {v:zh05HangNow}`，但 `gpt-live-1.1` 只答 `"好的,已收到,辛苦了。"` 没带告别词，`lets_go = {v:zh05LetsGo}` 低于 `{v:ratifyMutualLetsGo}`。另外两通 `m10fresh2:m10fresh2-fresh2-29-ar`（阿语贵宾室淋浴排号，来电 `closes = {v:ar29Closes}`、助手 `lets_go = {v:ar29LetsGo}`、`hangNow = {v:ar29HangNow}`）和 `m10fresh2:m10fresh2-fresh2-35-ja`（日语寿司店候补确认，来电 `closes = {v:ja35Closes}`、助手 `"ありがとうございます、よろしくお願いします。"` `lets_go = {v:ja35LetsGo}`、`hangNow = {v:ja35HangNow}`）其实都已经被 `decide` 判进 `call_closing_complete`，只是 `pClose` 分别为 `{v:ar29PClose}` 和 `{v:ja35PClose}`，离冻结线 `{v:ratifyOrder1Close}` 差零点零三到零点零六而保守没挂。守只读一次的规矩，我们绝不回头改线去迎合这三通。
- **调优集剩下 {v:tuneV3Missed} 通漏挂都在哪**：按出处分，旧单句占 {v:missLegacySingle} 通，旧多轮占 {v:missLegacyMulti} 通，新录十语种一百二十通里只有 {v:missMultilangNew} 通（`m10fresh:m10fresh-fam-03-zh`）。按原因分，{v:missNoModelReply} 通是助手压根没出声（守第 3 条规矩不能挂），{v:missDelegationVetoed} 通是说话同时发了后台委托（守第 2 条规矩作废），{v:missGuardBlocked} 通是语音识别听岔触发了守门题，其余 {v:missConservative} 通大多是旧单句识别乱码或两边只客气一句「谢谢」「不客气」没露收线意思。

`m10fresh2` 上各「语言 × 难度」格的解决情况见 {表:solvability}。{v:langCount} 种语言里已有 **{v:solvedFreshLangCount} 种语言**零错，人类多轮新场景全部零错。

!table solvability

## 8 已知局限与下一程交接

1. **合成人声还没盖住真人的清嗓、笑声与长停顿。** 现有录音用 macOS 与 OpenAI 多音色加背景噪声合成，后面要补经本人同意的真人多语种通话做线上漂移哨兵。
2. **旧单句近似与单厂家测验组。** 旧单句集保留着早期的旁路平移近似，新录十语种通话全部在实时触发下直录。五模型测验组目前同属一家供应商，多供应商网关就绪后应换跨厂商测验组重测。
3. **切片预算交接。** 留出集 `m10hold` 已用满 `{v:holdoutViewsUsed}/{v:holdoutMaxViews}` 次，新鲜集 `m10fresh2` 已用完 `{v:freshViewsUsed}/{v:freshMaxViews}` 次只读使命。下一程继续爬山前，先把 `m10fresh2` 降入调优池并新录独立留出集和新鲜集，重点解「外部语音机器人播报结束、本方助手只道谢不说再见」这一类漏挂。

所有预先登记评论链接、数据文件与原始录音归档包的大小及 SHA-256 摘要列在 {表:artifacts}。

!table artifacts

## 参考资料

!refs
