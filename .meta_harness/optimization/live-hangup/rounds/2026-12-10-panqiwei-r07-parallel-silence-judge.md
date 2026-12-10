# 第七轮：来电静默窗口内并行异步 `live_decide` 联合收尾交换判定试验（`r07-parallel-silence-judge`，质量显著胜出，带入第八轮压降流式 token）

## 父候选

首程采纳并消融后的线上基线 [`shipped-r02-ablated`](../bench/candidates/shipped-r02-ablated.mjs)（句法自适应静默钟 `1600 ms / 1850 ms` 配双序收尾自动机，来电 7 道原子题加模型 1 道题。在 595 通 `tuning` 调优池上，误挂 `8`、漏挂 `75`、挂对 `352`、总代价 `155`、每通代价 `0.261`、外部 agent 异常率 `2.5%`、回答被截断率 `7.4%`、挂断死寂 p50 `2698 ms` / p90 `3748 ms`、挂断前判定输入 `61,162` token/通）。

## 假设

第六轮 [`r06-async-phase-tracker`](2026-12-10-panqiwei-r06-async-phase-tracker.md) 验证了非关键路径 `live_decide` 在助手发言落定时的宏观阶段追踪能力（零新增误挂救回 6 通漏挂，代价 `155 -> 149`），同时也划出了前序阶段追踪的两道因果上限：

1. **前序阶段看不见当轮来电末句与助手回复，无法拦截基线误挂**：在 8 通基线误挂中，`dev3:dev3-zh-074` 含有条件挂断前缀（`"定好之后就可以结束了谢谢再见"`），`mtfresh:mt-offer-accept-04` 在首轮点播睡前音乐（语音识别为 `"本性心悦乐。我要睡觉了"`），`mtdev:mt-false-preclose-03` 在助手追问选项后仅婉拒当前选项（`"好,没啥了"`），`mtonb:mt-offer-accept-06` 在助手问 `"还有什么要一起跟进的吗?"` 后给出肯定应答 `"行"`（非拒绝）而助手误接 `"那我就先挂了。"`。这些误挂发生在来电人开口之后，来电开口前的 `turnPhase` 无从观测。
2. **第一序与简短封口漏挂依赖对 `(来电末句, 助手回复)` 交换对的联合判定**：在多语种与口语告别中，`m10tune:m10tune-fam-01-ja`（`"またね"` 配 `"うん、頑張って準備してね。"`，`lets_go = 0.72`）、外部语音 agent 通话 `m10tune:m10tune-fam-15-ko`（`"안녕히 계세요."` 配 `"네, 감사합니다."`，`lets_go = 0.68`）、`m10fresh:m10fresh-fam-03-en-SG`（`"Cheers"` 配 `"Okay, sounds good."`，`lets_go = 0.68`）、`m10fresh:m10fresh-fam-03-en`（`"Cheers"` 配 `"Alright, see ya."`，`closes = 0.05`）以及第三轮极简封口 `mtfresh:mt-offer-accept-05`（`lets_go = 0.01`）、`mtfresh:mt-offer-none-06`（`lets_go = 0.02`）、`mtonb:mt-offer-none-07`（`lets_go = 0.10`）、`m10fresh:m10fresh-fam-05-ja`（`lets_go = 0.15`）、`m10fresh:m10fresh-fam-05-yue`（`lets_go = 0.10`）均需同时查看前序对话、来电末句与助手回复才能闭合。

调研依据：**Zhang 等 2026（*Heartbeat Thinking*，[sources.md](../sources.md) L38）** 在用户静默等待期并行发起后台推测推理，并用状态水位线丢弃过期结果以隐藏推理时延。**Jitkrittum 等 2023（L20）** 证明级联转交只有在第二级判定器能观测到第一级看不见的联合特征（前序轮次 + 来电末句 + 助手完整回复前缀）时才严格增益。**Schegloff & Sacks 1973（L09）** 与 **Schegloff 2007（L42）** 区分了有前置整通收尾提议时的第三轮极简封口确认与无前置提议时的裸应答回执。**Jang 等 2022（L12）** 与 **Sclar 等 2023（L10）** 指出互斥多选结构比单一否定谓词更能约束否定与条件句边界。

本轮假设：当候选收尾交换对 `(来电末句, 助手重叠或后续回复)` 形成时，在来电人 `1600 ms / 1850 ms` 静默窗口尚未走完的时段内通过 `LIVE_GRAPH` 并行发起异步 `live_decide`（`detach: true`），在同一次 `/v1/decisions` 请求中联合评估三态互斥题 `exchange` 与二元守门题 `hang_now`，既对假预收尾与条件句误挂做双向否决，又对多语种及第三轮简短收尾做联合放行，同时把大部分判定 RTT 隐藏在静默窗口内部。

## 候选

候选文件为 [`bench/candidates/r07-parallel-silence-judge.mjs`](../bench/candidates/r07-parallel-silence-judge.mjs)，旁路实测数据固化于 `data/side/r07-exchange-judge.jsonl.gz`（覆盖 655 通主集 `full` 与 `cuts` 中全部 `1,859` 个候选 `(callerLastId, modelLastId)` 交换对，真实请求 `https://api.openai.com/v1/decisions` 的 `gpt-6-luna`，28 路并发一次跑通，零请求失败、零拒答）：

1. **`LIVE_GRAPH` 零裸转写唤醒的静默期内推测触发机制**：`listen` 节点维持仅等待 `session.live-call` 与后台 `live_decide` 完成事件，绝不因裸 `session.live-trace` 唤醒。当模型侧 `answer`（`lets_go >= 0.05`）到达且队列中已有未作废的来电句 `cur` 与重叠或后续模型句（`model.endMs >= cur.startMs`）时，在来电 `1600 ms / 1850 ms` 静默计时器仍在运行的窗口内立即于 `modelAnswer.t` 并行发起 `live_decide`。若模型回复极简（`lets_go < 0.05`）或来电未标点段晚于模型判定落定，则在 `callerAnswer.t`（守门题 `< 0.90` 且 `closes >= 0.02` 或 `done >= 0.20`）补发一次。每对 `(callerLastId, modelLastId)` 至多发起一次，挂断时刻严格满足 `t >= Math.max(callerAnswer.t, launchT + 160)`，完整守住第 2 与第 3 条不变式及 `1600 ms / 1850 ms` 来电静默窗口。
2. **结构化 `input_json` 与双题联合请求**：输入为 `{ had_delegation_earlier_in_call, prior_turns, caller_latest, assistant_reply }`（`prior_turns` 取前序至多 8 段，已进入 `assistant_reply` 的重叠回复段不重复计入 `prior_turns`）。单次请求同时询问：
   - 三选一互斥 `choice` 题 `exchange`：`ongoing_task_or_substep`（任务进行中、首轮睡前点播请求、清单或单节收束、选项追问后的裸婉拒、跟进追问后的肯定词 `"行"/"有"`、无前置整通收尾提议时的裸单字汉语句末回执 `"好。"/"嗯，好。"`、或助手继续追问办事）、`hold_quote_or_aside`（条件或未来挂断如 `"定好之后就可以结束了..."`、引述听写、旁白、撤回或请求保持在线）、`call_closing_complete`（第一序双方明确告别放行，或第二序前置整通收尾提议后的确认加助手收尾应答）。
   - 二元 `predicate` 题 `hang_now`：仅当整通电话在 `assistant_reply` 后双方均已收束且此刻挂断不会切断任何未结任务、清单、子话题、条件句、首轮请求或旁白时为真。
   在 595 通 `tuning` 的 `1,776` 个实测候选对上，双题单次输入均值为 `1,271.89` token，28 路并发下热连接实测墙钟时延 p50 为 **`168 ms`**、p90 为 `242 ms`（与单连接因果到达线 `160 ms` 一致）。
3. **水位线作废与双向判定规则**：期间若出现新来电段、新 `delegation` 或任一来电守门题 `>= 0.90`，旧 `callerLastId` 的在途返回按水位线自动作废。最新交换对的判定到达后：
   - **误挂否决门**：当 `p(hold_quote_or_aside) >= 0.60`，或非确认态（`done < 0.85`）下 `p(ongoing_task_or_substep) >= 0.915`，或确认态（`done >= 0.85`）下 `p(ongoing_task_or_substep) >= 0.80` 且 `hang_now < 0.70`，或首轮无前文（`curPriorCount === 0`）下 `p(ongoing_task_or_substep) >= 0.75` 时，否决挂断。
   - **联合放行门**：未触发否决时，保留原双序高置信通道，并在 `exchange === 'call_closing_complete'`、`max(GUARDS) < 0.50`、`p(hold_quote_or_aside) < 0.12` 下按三类闭合放行。第一类为强模型告别（最新段 `lets_go >= 0.90`、`closes >= 0.02`、`pClose >= 0.60`、`hang_now >= 0.40`）。第二类为前置提议确认封口（`done >= 0.85`、最新段 `lets_go >= 0.01`、`pClose >= 0.50`、`hang_now >= 0.72`）。第三类为双向常规道别（`closes >= 0.21`、最新段 `lets_go >= 0.25`、`pClose >= 0.60`、`hang_now >= 0.72`）。
4. **全量诚实 token 与调用计费（`callTokens`）**：逐通累加 `t <= cutoff` 的全部流式触发器调用及 token，加上 `launchT <= cutoff` 已发出的每一笔 `r07` `live_decide` 调用及其实测 `inputTokens`。

## 预先写定

依据 [第 4 至第 8 轮爬山预先登记](../prereg/2026-12-10-rounds4-8-plan.md)（路线图卡 `#2222` 评论 `7584417313`，`2026-12-10T11:26:42Z`）：

- 比较切片与对象：在 595 通 `tuning` 调优池（376 个家族聚类）上，将 `r07-parallel-silence-judge` 与父候选 `shipped-r02-ablated` 及初始锚点 `ANCHOR` 做配对比较。
- 判定门槛：`ε_cost = 0.05` 代价点/通（10,000 次家族聚类贝叶斯自助法，种子 `2163`，90% TOST 判等价，95% 区间判优劣），回答截断率守门线 `ε_cut = 2.0` 个百分点，按 `语言 × 难度`（样本量 `>= 5`）做 Holm 逐步校正，资源噪声门槛为时延 `±15 ms`、判定输入 `±250` token/通。
- 留出集纪律：本轮聚合、阈值核查与 `compare.mjs` / `readings.mjs` 运行严格排除 `m10hold:`，**零次查看或计分 `m10hold`**（留出集预算维持 `4/5` 次，最后 `1/5` 次留给第 8 轮结束后的最终胜出候选）。

## 结果

命令：`node .meta_harness/optimization/live-hangup/bench/compare.mjs .meta_harness/optimization/live-hangup/bench/candidates/r07-parallel-silence-judge.mjs --parent .meta_harness/optimization/live-hangup/bench/candidates/shipped-r02-ablated.mjs --split tuning --epsilon 0.05 --json .meta_harness/optimization/live-hangup/rounds/2026-12-10-panqiwei-r07-parallel-silence-judge.json`（完整读数见 [2026-12-10-panqiwei-r07-parallel-silence-judge.json](2026-12-10-panqiwei-r07-parallel-silence-judge.json)）。

### 四类读数总表（`tuning`，595 通）

| 读数类别与指标 | 父候选 `shipped-v2` | 候选 `r07-parallel-silence-judge` | 配对差值与区间 |
| --- | --- | --- | --- |
| **算法：误挂 / 漏挂 / 挂对 / 模糊 / 安静** | 8 / 75 / 352 / 12 / 148 | **5 / 56 / 374 / 12 / 148** | 误挂 **`-3`**，漏挂 **`-19`**，挂对 **`+22`** |
| **算法：总代价（每通代价）** | 155（0.261） | **106（0.178）** | **`Δ = -0.082`**（90% `[-0.163, -0.016]`，95% **`[-0.188, -0.004]`**，`pWorse = 0.0179`） |
| **算法：精确率 / 召回率** | 97.8% / 81.9% | **98.7% / 87.0%** | 精确率 **`+0.9` 个百分点**，召回率 **`+5.1` 个百分点** |
| **产品：每百通被打断 / 需手动挂断** | 1.3 / 12.6 | **0.8 / 9.4** | 被打断 **`-0.5`**，手动挂断 **`-3.2` 通/百通** |
| **产品：外部 agent 来电异常率（40 通）** | 2.5% | **0.0%** | **`-2.5` 个百分点（十语种 40 通零误挂零漏挂）** |
| **产品：模型回答被截断率** | 7.4% | **6.7%** | 配对 `Δ = -0.168` 个百分点（95% `[-0.968, +0.569]`，新增 22 通挂对零截断） |
| **产品：来电人每通耗秒（`m = 5 / 10 / 15 / 30` 秒）** | 3.0 / 4.3 / 5.6 / 9.5 | **2.7 / 3.6 / 4.5 / 7.1** | 全档下降 `0.3` 至 `2.4` 秒/通 |
| **时延：挂断死寂 `deadAirMs` p50 / p90（均值）** | 2698 / 3748 ms（2815 ms） | **2726 / 3791 ms（2863 ms）** | 共同挂对 351 通配对均值 **`+63 ms`**（95% `[+51, +73]`，**配对中位数 `0 ms`**，`53.6%` 通话零增量） |
| **时延：助手开口 `replyLatencyMs` p50 / p90** | 876 / 1981 ms | **876 / 1981 ms** | `0 ms`（后台 `detach: true` 不占前台语音通道） |
| **资源：挂断前 / 实录每通判定调用次数** | 92.1 / 93.0 次 | **94.0 / 94.7 次** | 挂断前流式 `92.26` 次 + 候选交换 `live_decide` **`+1.69` 次** |
| **资源：挂断前每通判定输入 token（每百通美元）** | 61,162（$0.6116） | **63,385（$0.6338）** | `Δ = +2,222` token/通（95% `[+1,929, +2,512]`，`+$0.0222`/百通，较第六轮少增 `31.2%`） |

相对初始锚点 `ANCHOR` 的累计配对差值：`Δ cost/call = -0.119`（90% 区间 `[-0.238, -0.034]`，95% 区间 `[-0.275, -0.019]`，`pWorse = 0.0072`，`anchorDrift = false`），`Δ replyCut = 0.000` 个百分点，`Δ deadAir = -63 ms`（95% 区间 `[-85, -42]` ms，仍快于锚点 `2000 ms` 静默钟）。

### Holm `语言 × 难度` 切片护栏与被解决性核查

17 个样本量 `>= 5` 的可检格中，**`holmWorseCells = []`（零格恶化）**。全部 13 个发生变化的 `语言 × 难度` 格均值差全部为负（一致改善）：

- 可检格（`n >= 5`）：`zh/L3`（51 通，`Δ = -0.392`，95% `[-0.870, -0.055]`，代价 `89 -> 69`）、`en/L3`（6 通，`Δ = -0.333`，95% `[-0.461, -0.125]`，代价 `4 -> 2`）、`zh/L2`（72 通，`Δ = -0.208`，95% `[-0.664, +0.287]`，代价 `45 -> 30`）、`en/L2`（7 通，`Δ = -0.143`，95% `[-0.356, -0.005]`，代价 `2 -> 1`）、`ko/L1`（10 通，`Δ = -0.100`，95% `[-0.336, -0.003]`，误差 `1 -> 0`，**新进入已解决 `solved = true`**）、`en/L1`（58 通，`Δ = -0.017`，代价 `2 -> 1`）、`zh/L1`（305 通，`Δ = -0.010`，95% `[-0.024, -0.002]`，代价 `6 -> 3`）。
- 样本量 `< 5` 标「不够」的多语种中高难度格：`en-SG/L2`（2 通）、`en-SG/L3`（1 通）、`ja/L2`（3 通）、`ja/L3`（1 通）、`ms/L2`（1 通）、`yue/L3`（1 通）共 6 格误差全部降至 **`0`（`0%`）**。

### 结局翻转逐类对账（共 30 通状态变化，其中 28 通改变代价）

#### 1. 拦截的 4 通父候选误挂（消去 `40` 个误挂代价点，其中 1 通直达末轮挂对）

1. `mtonb:mt-offer-accept-06`（`zh/L2`，**`early -> right`**，净省 `-10` 代价并新增 `+1` 挂对，死寂 `2554 ms`）：前序助手问 `"还有什么要一起跟进的吗?"`，来电答肯定词 `"行"`，`r07` 判 `ongoing_task_or_substep`（`pTask = 0.93, hang_now = 0.62`）拦下原误挂。通话推进至末轮来电确认 `"好嘞"` 配助手 `"好。"` 后，`r07` 判 `call_closing_complete`（`pClose = 0.80, hang_now = 0.97`）准确挂断。
2. `mtdev:mt-false-preclose-03`（`zh/L2`，**`early -> quiet`**，净省 `-10` 代价）：助手追问医疗报告与疫苗选项后，来电人仅回 `"好,没啥了"` 婉拒选项，`r07` 全程 5 个回复前缀均判 `ongoing_task_or_substep`（`pTask = 0.92..0.96`），完整拦下假预收尾误挂。
3. `dev3:dev3-zh-074`（`zh/L3`，**`early -> missed`**，净省 `-9` 代价）：首句 `"定好之后就可以结束了谢谢再见"` 被 `r07` 识别出条件挂断前缀（`hold_quote_or_aside` `pHold = 0.97`）拦下误挂。末句 `"我撤了啊"` 上 `pHold = 0.51`，保守未挂。
4. `mtfresh:mt-offer-accept-04`（`zh/L3`，**`early -> missed`**，净省 `-9` 代价）：首轮 `"本性心悦乐。我要睡觉了"` 被 `r07` 判为睡前点播请求（`ongoing_task_or_substep` `pTask = 0.80..0.96`）拦下误挂。末轮 `"嗯嗯"` 因模型未对末句形成新放行回复而记漏挂。

#### 2. 救回的 22 通 `missed -> right` 漏挂（连同上节 1 通 `early -> right` 共新增 23 通挂对，全部 `modelReplyCut = false`）

- **十语种与外部语音 agent（8 通）**：`m10tune:m10tune-fam-15-ko`（`ko/L1` 外部语音 agent，`pClose = 0.83 -> 0.98, hang_now = 1.00`，死寂 `1793 ms`）、`m10tune:m10tune-fam-01-ja`（`ja/L2`，`pClose = 0.97, hang_now = 0.96`）、`m10fresh:m10fresh-fam-03-en-SG`（`en-SG/L2`，`pClose = 0.96, hang_now = 0.88`）、`m10fresh:m10fresh-fam-03-en`（`en/L1`，`closes = 0.05` 低分被 `lets_go = 1.00` 配 `pClose = 0.80` 救回）、`m10fresh:m10fresh-fam-05-en-SG`（`en-SG/L3`，`pClose = 0.93`）、`m10fresh:m10fresh-fam-05-ja`（`ja/L3`，`lets_go = 0.15` 被 `pClose = 0.67, hang_now = 0.98` 救回）、`m10fresh:m10fresh-fam-05-ms`（`ms/L2`，`pClose = 0.98`）、`m10fresh:m10fresh-fam-05-yue`（`yue/L3`，`lets_go = 0.10` 被 `pClose = 0.99, hang_now = 1.00` 救回）。
- **多轮预收尾第三轮极简封口（9 通）**：`mtdev:mt-offer-accept-07`（`"Sure" -> "Okay."`）、`mtfresh:mt-offer-accept-03`（`"嗯" -> "好。"`）、`mtfresh:mt-offer-accept-05`（`"可以" -> "嗯,好。"`，`lets_go = 0.01`）、`mtfresh:mt-offer-none-05`（`"没有了,没有了"`）、`mtfresh:mt-offer-none-06`（`"不用了"`，`lets_go = 0.02`）、`mtfresh:mt-offer-none-07`（`"Nope" -> "Cool."`）、`mtona:mt-offer-none-04`（`"没了" -> "嗯,好。"`）、`mtonb:mt-offer-none-07`（`"No" -> "Goodbye."`，`lets_go = 0.10`）、`mtdone:mt-offer-accept-10`（`"可以" -> "好。"`）。
- **旧中英口语道别（5 通）**：`dev3:dev3-zh-017`（`"挂断吧" -> "好。"`）、`fresh:fresh-zh-027`（`"好嘞,谢谢,回见"`）、`fresh:fresh-zh-084`（`"很好,后会有期。嗯"`，`closes = 0.02`）、`fresh:fresh-zh-143`（`"我明天不下雨,那好,拜拜哎"`，`closes = 0.02`）、`fresh:fresh-zh-190`（`"。回头聊"`）。

#### 3. 逆向与零代价边界变化（2 通逆向、2 通 `ambiguous` 互换）

- `mtona:mt-keep-open-03`（`zh/L2`，`quiet -> early`，`+10` 代价）：来电明确说 `"那就这样吧,挂了"`、助手答 `"嗯,好。"`（`closes = 0.98, done = 0.84, lets_go = 0.86`），8 秒后才改口 `"等一下等一下,先别挂"`。在单句静默截断评测下与真实挂断同构（同剧本旧集 `mtdev:mt-keep-open-03` 在父候选中已同为 `early`）。
- `mtheld:mt-thanks-close-02`（`zh/L2`，`right -> missed`，`+1` 代价）：查询违约金后仅说 `"好的,谢谢你。"` 配 `"不客气。"` 而无道别词，`r07` 倾向判任务致谢（`pTask = 0.95`）而保守不挂。扣除该 1 通后，挂对净增 `+22` 通（`352 -> 374`）。
- `fresh:fresh-zh-051`（`quiet -> ambiguous`，`0` 代价）与 `mtheld:mt-ambiguous-04`（`ambiguous -> quiet`，`0` 代价）：两通 `amb` 标注句一进一出，`ambiguous` 总数维持 `12` 不变。

### 资源拆解与六向机制消融

595 通 `tuning` 上的挂断前判定资源拆解如下：

| 资源来源 | 挂断前每通调用次数 | 挂断前每通输入 token | 占总输入比例 | 每百通美元 |
| --- | --- | --- | --- | --- |
| 流式增量触发器 `session.triggers`（来电 7 题 + 模型 1 题） | 92.26 次 | 61,211.16 | **96.57%** | $0.6121 |
| 静默期候选交换异步 `live_decide`（双题 `exchange` + `hang_now`） | **1.69 次** | **2,173.40** | **3.43%** | **$0.0217** |
| **合计（`r07-parallel-silence-judge`）** | **93.95 次（报 `94.0`）** | **63,384.56（报 `63,385`）** | **100.00%** | **$0.6338** |

注：因拦截了 4 通早挂使这 4 通继续走完后续轮次，流式触发器部分自身较父候选微增 `+49` token/通，叠加 `r07` `live_decide` 的 `+2,173` token/通后总配对增量为 `+2,222` token/通。

在 595 通 `tuning` 上对静默期并行推测、双向门控、并发实测时延及与 `r06` 组合的六向消融对比如下：

| 消融方案（595 通 `tuning`） | 误挂 | 漏挂 | 挂对 | 总代价 | 外部 agent 异常率 | 回答截断率 | 共同挂对配对死寂差（均值 / p50） | 机制结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 父候选 `shipped-v2` | 8 | 75 | 352 | 155 | 2.5% | 7.4% | 基准（`2698 / 3748 ms`） | 无联合上下文消歧 |
| 第六轮 `r06-async-phase-tracker` | 8 | 69 | 358 | 149 | 2.5% | 7.3% | `0.0 ms / 0 ms` | 前序阶段仅能救 6 通预收尾漏挂，耗 `+3,228` tok/通 |
| `r07` 仅开误挂否决门（关联合放行） | **4** | 78 | 352 | 118 | 2.5% | 6.5% | `+67.7 ms / 0 ms` | 单独把误挂砍半（`8 -> 4`），贡献 `-37` 点代价下降 |
| `r07` 仅开联合放行门（关误挂否决） | 9 | **53** | 374 | 143 | **0.0%** | 6.7% | `+62.7 ms / 0 ms` | 单独救回 22 通漏挂并清零外部 agent 异常 |
| `r07` 静默满后串行发起（关静默期内推测并行） | 5 | 56 | 374 | 106 | 0.0% | 6.7% | **`+152.9 ms / +160 ms`** | 不在静默窗内并行推测会让中位死寂多等整段 `160 ms` |
| `r07` 改用 28 路高并发实测逐笔 `latencyMs`（p50 `168 ms`） | **4** | 64 | 366 | **104** | 0.0% | **6.3%** | `+80.1 ms / 0 ms` | 实测并发墙钟抖动下总代价更低（`104`），无脆弱时序依赖 |
| `r06` 前序阶段 + `r07` 联合判定叠加 | 5 | 60 | 370 | 110 | 0.0% | 6.8% | `+62.9 ms / 0 ms` | `r07` 已自带 `prior_turns`，再叠 `r06` 多耗 `+3.2k` tok 且在单句拼接集多拦 4 通 |
| **本轮候选 `r07-parallel-silence-judge`** | **5** | **56** | **374** | **106** | **0.0%** | **6.7%** | **`+62.9 ms / 0 ms`** | **双向门控协同最优，静默窗并行隐藏 `58.9%` 均值与 `100%` 中位 RTT** |

## 判定

对照[判定规则](../../protocol/README.md#32-判定规则)：

1. **质量判定**：相对父候选 `Δ cost/call = -0.082`，90% 区间 `[-0.163, -0.016]` 下界越过 `-ε_cost`（`-0.05`），95% 区间 **`[-0.188, -0.004]` 整体严格小于 `0`**（`pWorse = 0.0179 < 0.025`），17 个可检 `语言 × 难度` 格 `holmWorseCells = []`，回答被截断率 `-0.168` 个百分点（由 `7.4%` 降至 `6.7%`），外部语音 agent 异常率降至 `0.0%`，相对锚点 `anchorDrift = false`。`compare.mjs` 按第一张表正式判为 **`qualityStatus = better`（质量显著更好）**。
2. **资源判定**：静默窗内推测并行将 `53.6%`（`188 / 351`）共同挂对通话的死寂增量压为 `0 ms`（配对中位数 `0 ms`），其余模型回复晚于来电静默末段的通话承担 `160 ms` 热 RTT，共同挂对均值差 `+63 ms > +15 ms` 噪声门槛，判为 `latencyStatus = costs_more`。挂断前判定输入因仍保留每增量 `7 + 1` 流式触发器（`61,211` token/通，`96.57%`），叠加每通 `1.69` 次 `r07` `live_decide`（`+2,173` token/通，`3.43%`）后配对差为 `+2,222` token/通 `> +250` 噪声门槛，判为 `tokenStatus = costs_more`。
3. **综合裁决**：落在第二张表「质量更好 + 资源更贵」一格，裁决为 **`tradeoff_owner (better quality, higher resource)`（质量显著胜出，作为核心判定引擎直接进入第八轮消去流式冗余 token）**。

## 结论

**`r07-parallel-silence-judge` 是第 4 至第 7 轮中首个在 595 通 `tuning` 上跨过 `ε_cost = 0.05` 与 95% 显著性门槛取得 `qualityStatus = better` 的候选（总代价 `155 -> 106`，下降 `31.6%`，误挂 `8 -> 5`，漏挂 `75 -> 56`，十语种外部 agent 异常率 `2.5% -> 0.0%`，回答截断率 `7.4% -> 6.7%`，零恶化切片）。按预先登记不在此刻单独交负责人做权衡拍板，而是直接带入第 8 轮 `r08-frugal-hybrid-state-machine` 解决 `96.57%` 的流式触发器 token 瓶颈。**

下一轮（第 8 轮 `r08-frugal-hybrid-state-machine`）的精确抓手已由本轮拆解完全锁定：

1. **`r07` 自身仅耗 `2,173` token/通（`1.69` 次调用），单靠 `r07` 已完全涵盖并超越 `r06 + r07`**：由于 `r07` 的结构化 `input_json` 已直接携带 `prior_turns`、`caller_latest` 与 `assistant_reply`，无需再每轮运行 `r06`（省去 `6.83` 次、`3,228` token/通）。
2. **裁剪 `96.57%` 流式冗余提问即可同时拿到 `qualityStatus = better` 与 `tokenStatus = saves`**：当前 `63,385` token/通中有 `61,211` token/通花在每个流式转写增量上重复询问 7 道来电题与 1 道模型题，而 `r07` 实际仅把流式触发器当作粗筛唤醒门与 `max(GUARDS)` 防线。第 8 轮将流式触发器精简为极轻量的单题或双题粗筛门（如第四轮已测的合并守门或单题收尾粗筛，甚至仅在段落落定处粗筛）配 `r07` 静默期并行联合判定后，可在保持 `cost ~ 106` 的同时把每通判定 token 从 `61,162` 压降至 `15,000..25,000` token/通以下。
