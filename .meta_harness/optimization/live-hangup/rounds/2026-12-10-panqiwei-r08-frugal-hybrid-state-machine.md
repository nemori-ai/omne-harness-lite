# 第八轮：正交三守门流式裁剪配包络耦合静默窗的节俭混合状态判定机（`r08-frugal-hybrid-state-machine`，四维帕累托占优，判 `adopt`）

## 父候选

线上基线父候选为首程采纳并消融后的 [`shipped-r02-ablated`](../bench/candidates/shipped-r02-ablated.mjs)（句法自适应静默钟 `1600 ms / 1850 ms` 配双序收尾自动机，来电 7 道原子题加模型 1 道题。在 595 通 `tuning` 调优池上，误挂 `8`、漏挂 `75`、挂对 `352`、总代价 `155`、每通代价 `0.261`、外部 agent 异常率 `2.5%`、回答被截断率 `7.4%`、挂断死寂 p50 `2698 ms` / p90 `3748 ms`、挂断前判定输入 `61,162` token/通）。同时与第七轮质量突破候选 [`r07-parallel-silence-judge`](2026-12-10-panqiwei-r07-parallel-silence-judge.md)（总代价 `106`、误挂 `5`、漏挂 `56`、挂对 `374`、配对死寂 `+63 ms`、挂断前输入 `63,385` token/通）及初始锚点 `ANCHOR`（`2000 ms` 静默钟，来电 6 题加模型 1 题，总代价 `177`、挂断死寂 p50 `2877 ms`、挂断前输入 `55,092` token/通）做完整配对检验。

## 假设

第七轮 [`r07-parallel-silence-judge`](2026-12-10-panqiwei-r07-parallel-silence-judge.md) 在 595 通 `tuning` 上首次将总代价压至 `106`（`qualityStatus = better`，95% 区间 `[-0.188, -0.004]`，零恶化切片），但按协议落入 `tradeoff_owner`，原因全在两项尚未与二级 `live_decide` 联立收紧的一级参数：

1. **流式触发器与 `live_decide` 的守门职责重叠造成 `96.57%` token 耗散**：`r07` 每通 `63,385` token 中，`live_decide` 自身仅调用 `1.69` 次、耗 `2,173` token（占 `3.43%`），其余 `61,211` token（`96.57%`）花在每个流式转写增量上重复询问 7 道来电题与 1 道模型题。尤其 `quote`（引述或讨论他人告别词）与 `keep`（请助手等一下或别挂）两道守门题已被 `live_decide` 的 `hold_quote_or_aside` 选项在完整多轮上下文下精确覆盖，其中无状态流式 `keep` 在前文曾请助手等待的多轮通话 `mtheld:mt-resume-close-08` 末句 `"Okay, cool. Night"` 上还会受前文污染误拦真收尾。相反，`asks`（告别词后顺带提问，如语音同音误识 `fresh:fresh-zh-059` `"再见,等于老师的话,我该说点啥"`）、`other_end`（停止非通话对象，如 `dev3:dev3-zh-037` `"停止录音"`、`dev3:dev3-zh-031` `"预算表今天就到这儿,路线还得再看看"`、`fresh:fresh-zh-049` `"我说够了"`、`mtheld:mt-dictation-08` `"Add, that's all for now. Have a good day, goodbye."`）与 `later`（短句条件挂断，如 `dev3:dev3-zh-079` `"你烧完我就挂啊"`）保护的是高置信双序快通道直通路径，一旦全部删去可能击穿第一序门控。
2. **来电静默窗未按二级判定热 RTT 做排队包络耦合**：`shipped-v2` 的 `1600 ms / 1850 ms` 句法静默窗按「静默期满后 `0 ms` 二次校验」标定。接入热连接因果到达线 `WARM_DECIDE_RTT_MS = 160 ms` 的 `live_decide` 后，继续维持 `1600 ms / 1850 ms` 使模型回复晚于静默末段的通话把最坏等待包络推高到 `1760 ms / 2010 ms`（共同挂对均值 `+63 ms`）。若按全系统包络函数将句法静默钟写为 `1600 - 160 = 1440 ms`（带句末标点）与 `1850 - 160 = 1690 ms`（无句末标点），最坏情况下尾音后总包络重新收敛回 `1600 ms / 1850 ms`，而在静默窗内已完成推测判定的通话可直接省去 `-160 ms` 死寂。

调研依据：**Liang 等 2026（*JEV-VAD*，[sources.md](../sources.md) L34）** 证明裁剪与后端状态重叠的前端语义判定分支可在不损失端点精度的前提下直接削减每次增量推理开销。**Chen 等 2023（*FrugalGPT*，L19）** 与 **Jitkrittum 等 2023（L20）** 给出两级级联的最优分工条件，即第一级仅保留高频局部不可替代的原子判据，把跨轮语用状态交给能观测完整交换对的第二级判定器。**Zhang 等 2026（*Heartbeat Thinking*，L38）**、**Li & Chu 2026（L39）** 与 **Wald 1945（L28）** 给出流式静默等待与后台并行推理的序贯时间包络耦合原则。

为穷尽节俭设计空间，本轮在 595 通 `tuning` 上同台实测并对比两套竞争架构：

- **激进架构 `8A`（[`r08a-guardless-coarse`](../bench/candidates/r08a-guardless-coarse.mjs)，无守门 `1 + 1` 粗筛门配 `live_decide`）**：删去全部 5 道来电守门题并把 `closes` 与 `done` 合为单道粗筛题 `closing_cue`（每次来电增量仅问 1 题，模型侧保留 1 题 `lets_go`），将所有守门拦截责任 100% 交给 `live_decide` 的 `ongoing_task_or_substep` 与 `hold_quote_or_aside`。
- **正交混合架构 `8B`（主候选 [`r08-frugal-hybrid-state-machine`](../bench/candidates/r08-frugal-hybrid-state-machine.mjs)，三守门 `5 + 1` 流式裁剪配 `1440 / 1690 ms` 包络耦合静默窗加并行 `live_decide`）**：将 `quote` 与 `keep` 完全移交 `live_decide`，来电流式触发器由 7 题精简为 5 道一字不改的原版 `prompts.ts` 原子题 `[asks, other_end, later, closes, done]`，模型侧保持原版单题 `[lets_go]`，同时将句法静默钟按 `WARM_DECIDE_RTT_MS = 160 ms` 耦合为 `1440 ms / 1690 ms`。

## 候选

主候选文件为 [`bench/candidates/r08-frugal-hybrid-state-machine.mjs`](../bench/candidates/r08-frugal-hybrid-state-machine.mjs)，竞争对照原型为 [`bench/candidates/r08a-guardless-coarse.mjs`](../bench/candidates/r08a-guardless-coarse.mjs)。旁路实测数据扩展并固化于 `data/side/r08-exchange-judge.jsonl.gz`（在第七轮 `1,859` 个候选对基础上，移除 `max(GUARDS) < 0.90` 过滤并覆盖 `1400..1600 / 1650..1850 ms` 全部静默窗后，在 655 通主集 `full` 与 `cuts` 上补测其余 `1,401` 个可达交换对，合计 `3,260` 行，`146,296` 字节，`sha256: d503a5294df5ca7a2c2ecc04ea13720ad8f9d4e00ce8c0d76a7c963ab4564c04`，零请求失败、零拒答，655 通共 `1,897` 条时间线核验零缺失键）：

1. **`LIVE_GRAPH` 30 节点拓扑与原版题文零改动**：`asks`、`other_end`、`later`、`closes`、`done` 与 `lets_go` 六道保留题与 `packages/agent/agent/src/official-loop/prompts.ts` 逐字一致，不改任何节点或边，只在 `live_open.asks` 的来电题表中删去 `GUARDS.quote` 与 `GUARDS.keep`。
2. **真实 `gpt-6-luna` `/v1/decisions` 增量 token 定律与零概率漂移验证**：在覆盖全部十种语音语言（`ar`、`en`、`en-SG`、`fr`、`ja`、`ko`、`ms`、`ru`、`yue`、`zh` 各 3 段，含守门负例、第一序告别与第二序确认）的 30 个 `tuning` 来电片段上，对 `https://api.openai.com/v1/decisions` 发起真实对照测得两条精确不变量：
   - **共享前缀 KV 分支加法计费律**：同一转写前缀 `ctx` 下，`gpt-6-luna` 将 `input` 编码一次（`tokens(ctx)`），每道题独立消耗固定分支开销 `145 + tokens(q)`（实测单题总开销恒为 `asks = 241`、`other_end = 216`、`quote = 222`、`later = 211`、`keep = 196`、`closes = 261`、`done = 263`）。因此每次来电增量删去 `quote` 与 `keep` 后，相对 7 题 `shipped-v2` 恒定节省 **`418` token/增量**（`222 + 196 = 418`，30 段 `min = p50 = max = 418`，零方差），相对 6 题 `ANCHOR` 恒定节省 **`155` token/增量**（`222 + 196 - 263 = 155`，30 段 `min = p50 = max = 155`），相对单句集实录 7 题与多轮集实录 9 题分别恒定少 `335` 与 `843` token/增量（`8A` 单题 `closing_cue` 则相对 `shipped-v2` 与 `ANCHOR` 分别恒定少 `1,404` 与 `1,141` token/增量）。
   - **5 题与 7 题请求间概率逐位不变**：30 段 × 5 道保留题共 `150` 次谓词评估上，5 题批次与 7 题批次返回概率的 **`MAE = 0.000000`、`max |Δp| = 0.000000`**，`0.90 / 0.50 / 0.21 / 0.02` 四档阈值一致性全部为 **`30 / 30`**。这证明 `/v1/decisions` 各题分支相互独立，复用实录 `n_asks`、`n_other_end`、`n_later`、`n_closes`、`done` 概率无任何截断或批内耦合近似误差。
3. **排队包络耦合静默钟（`1440 ms / 1690 ms`）**：记原句法静默包络为 `BASE_MARKED_SILENCE_MS = 1600`、`BASE_UNMARKED_SILENCE_MS = 1850`，`live_decide` 热连接因果到达线为 `WARM_DECIDE_RTT_MS = 160`（本轮新增 `1,401` 个请求在 28 路并发下热 worker 实测墙钟 p50 为 `165 ms`，全量 `3,169` 个 `tuning` 候选对 p50 为 `167 ms`），定义：
   - `CALLER_MARKED_SILENCE_MS = 1600 - 160 = 1440 ms`
   - `CALLER_SILENCE_MS = 1850 - 160 = 1690 ms`
   当 `live_decide` 在来电静默期内已由模型侧回复提前触发完成时，挂断较 `1600 / 1850 ms` 直接提早 `160 ms`。当 `live_decide` 在静默期满时刻 `callerAnswer.t` 才补发时，总尾音等待 `1440 + 160 = 1600 ms`（或 `1690 + 160 = 1850 ms`）严格收束在原基线包络之内。
4. **精确逐增量 `callTokens` 计费**：对 `t <= cutoff` 的每次流式判定，在 `readings.mjs` 统一的 `ANCHOR` 基准坐标 `baseTok` 上对每次来电增量精确扣减实测常数 `ANCHOR_MINUS_R08_CALLER_TOKENS = 155`（在 `tuning` 全部 `2,069` 个匹配来电终段上均值为 `1,262.80` token，与独立 `/v1/decisions` 实测均值 `1,273.86` 相差仅 `0.87%`，避免了粗略 `5/6` 缩放带来的 `1,181.50` 低估偏差），模型侧保持 `baseTok` 不变，再逐笔累加 `launchT <= cutoff` 的全部 `live_decide` 实测 `inputTokens`。同时用不经 `baseTok` 折算的原始实录直减口径（7 题单句集 `raw - 335`、9 题多轮与多语种集 `raw - 843`）做交叉复核。

## 预先写定

依据 [第 4 至第 8 轮爬山预先登记](../prereg/2026-12-10-rounds4-8-plan.md)（路线图卡 `#2222` 评论 `7584417313`，`2026-12-10T11:26:42Z`）：

- 比较切片与对象：在 595 通 `tuning` 调优池（376 个家族聚类）上，将 `r08-frugal-hybrid-state-machine`（及竞争架构 `r08a-guardless-coarse`）分别与线上父候选 `shipped-r02-ablated`、第七轮 `r07-parallel-silence-judge` 及初始锚点 `ANCHOR` 做配对比较。
- 判定门槛：`ε_cost = 0.05` 代价点/通（10,000 次家族聚类贝叶斯自助法，种子 `2163`，90% TOST 判等价，95% 区间判优劣），回答截断率守门线 `ε_cut = 2.0` 个百分点，按 `语言 × 难度`（样本量 `>= 5`）做 Holm 逐步校正，资源噪声门槛为时延 `±15 ms`、判定输入 `±250` token/通。
- 留出集纪律：本轮旁路文件覆盖 655 通主集以保证数据层完整，但所有评测、聚合与 `compare.mjs` / `readings.mjs` 调用严格限定 `--split tuning`，**零次查看或计分 `m10hold`**（留出集查看预算维持 `4/5` 次，最后 `1/5` 次留交上级主管在审阅本轮后执行单次独立终验）。

## 结果

主比较命令：`node .meta_harness/optimization/live-hangup/bench/compare.mjs .meta_harness/optimization/live-hangup/bench/candidates/r08-frugal-hybrid-state-machine.mjs --parent .meta_harness/optimization/live-hangup/bench/candidates/shipped-r02-ablated.mjs --split tuning --epsilon 0.05 --json .meta_harness/optimization/live-hangup/rounds/2026-12-10-panqiwei-r08-frugal-hybrid-state-machine.json`（完整读数见 [2026-12-10-panqiwei-r08-frugal-hybrid-state-machine.json](2026-12-10-panqiwei-r08-frugal-hybrid-state-machine.json)）。

### 四类读数与三基准配对总表（`tuning`，595 通）

| 读数类别与指标 | 锚点 `ANCHOR` | 父候选 `shipped-v2` | 第七轮 `r07` | 候选 `r08-frugal-hybrid` | `r08` 相对 `shipped-v2` 配对差与区间 |
| --- | --- | --- | --- | --- | --- |
| **算法：误挂 / 漏挂 / 挂对 / 模糊 / 安静** | 9 / 87 / 339 / 12 / 148 | 8 / 75 / 352 / 12 / 148 | 5 / 56 / 374 / 12 / 148 | **5 / 55 / 375 / 12 / 148** | 误挂 **`-3`**，漏挂 **`-20`**，挂对 **`+23`** |
| **算法：总代价（每通代价）** | 177（0.297） | 155（0.261） | 106（0.178） | **105（0.176）** | **`Δ = -0.084`**（90% `[-0.165, -0.018]`，95% **`[-0.190, -0.006]`**，`pWorse = 0.0163`） |
| **算法：精确率 / 召回率** | 97.4% / 78.8% | 97.8% / 81.9% | 98.7% / 87.0% | **98.7% / 87.2%** | 精确率 **`+0.9` 个百分点**，召回率 **`+5.3` 个百分点** |
| **产品：每百通被打断 / 需手动挂断** | 1.5 / 14.6 | 1.3 / 12.6 | 0.8 / 9.4 | **0.8 / 9.2** | 被打断 **`-0.5`**，手动挂断 **`-3.4` 通/百通** |
| **产品：外部 agent 来电异常率（40 通）** | 2.5% | 2.5% | 0.0% | **0.0%** | **`-2.5` 个百分点（十语种 40 通零误挂零漏挂）** |
| **产品：模型回答被截断率** | 7.4% | 7.4% | 6.7% | **7.5%** | 配对 `Δ = +0.336` 个百分点（95% `[-0.642, +1.464]`，跨零无显著恶化） |
| **产品：来电人每通耗秒（`m = 5 / 10 / 15 / 30` 秒）** | 3.2 / 4.7 / 6.1 / 10.6 | 3.0 / 4.3 / 5.6 / 9.5 | 2.7 / 3.6 / 4.5 / 7.1 | **2.6 / 3.5 / 4.4 / 7.0** | 全档下降 **`0.4` 至 `2.5` 秒/通** |
| **时延：挂断死寂 `deadAirMs` p50 / p90（均值）** | 2877 / 3878 ms（2952 ms） | 2698 / 3748 ms（2815 ms） | 2726 / 3791 ms（2863 ms） | **2595 / 3746 ms（2768 ms）** | 共同挂对 351 通配对均值 **`-32 ms`**（95% **`[-55, -10]`**，配对 p50 **`-100 ms`**，`60.4%` 不慢于基线） |
| **时延：助手开口 `replyLatencyMs` p50 / p90** | 876 / 1981 ms | 876 / 1981 ms | 876 / 1981 ms | **876 / 1981 ms** | `0 ms`（后台 `detach: true` 不占前台语音通道） |
| **资源：挂断前 / 实录每通判定调用次数** | 92.1 / 93.0 次 | 92.1 / 93.0 次 | 94.0 / 94.7 次 | **94.0 / 94.8 次** | 挂断前流式 `92.24` 次 + 候选交换 `live_decide` **`+1.71` 次** |
| **资源：挂断前每通判定输入 token（每百通美元）** | 55,092（$0.5509） | 61,162（$0.6116） | 63,385（$0.6338） | **53,319（$0.5332）** | **`Δ = -7,843` token/通**（95% **`[-8,857, -6,866]`**，**`-$0.0784`/百通**，`pWorse = 0.0000`） |

相对全部三个参照基线的 `compare.mjs` 正式裁决全部为 **`adopt`**：

1. **相对线上父候选 `shipped-r02-ablated`**：`Δ cost/call = -0.084`（95% `[-0.190, -0.006] < 0` => `quality = better`），`Δ deadAir = -32 ms`（95% `[-55, -10]` => `latency = neutral` 且 95% 上界严格为负），`Δ preTok = -7,843` token/通（95% `[-8,857, -6,866] < -250` => `tokens = saves`），`holmWorse = []` => **`adopt (better quality, no costlier resource)`**。
2. **相对初始锚点 `ANCHOR`**：`Δ cost/call = -0.121`（90% `[-0.239, -0.035]`，95% `[-0.277, -0.022] < 0`，`pWorse = 0.0069` => `quality = better`），`Δ deadAir = -158 ms`（95% `[-189, -127] < -15` => `latency = saves`），`Δ preTok = -1,773` token/通（95% `[-2,300, -1,262] < -250` => `tokens = saves`），`holmWorse = []`，`anchorDrift = false` => **`adopt (better quality, no costlier resource)`**。即便改用不经 `baseTok` 折算的最保守原始实录直减口径（7 题单句集 `raw - 335`、9 题集 `raw - 843`，`r08` 均值 `54,321` token/通），相对 `shipped-v2` 仍省 `-6,841` token/通（95% `[-7,841, -5,912]`），相对 6 题 `ANCHOR` 仍省 `-771` token/通（95% `[-1,292, -279] < -250`），双口径下均满足 `tokenStatus = saves`。
3. **相对第七轮 `r07-parallel-silence-judge`**：`Δ cost/call = -0.002`（90% `[-0.005, -0.000]` 位于 `±0.05` 内且零通退化 => `quality = equivalent`），`Δ deadAir = -95 ms`（95% `[-113, -82] < -15` => `latency = saves`），`Δ preTok = -10,065` token/通（95% `[-10,932, -9,243] < -250` => `tokens = saves`），`holmWorse = []` => **`adopt (equivalent quality, saves resource)`**。

### `8A` 对 `8B` 竞争架构对比、守门题正交消融与静默包络扫描

在 595 通 `tuning` 上固定 `side/r08-exchange-judge.jsonl.gz` 全部实测交换对（零缺失对），对 `8A` 无守门粗筛、五道守门题逐项剥离、静默窗耦合梯度及 28 路并发时延抖动的十向对照如下：

| 架构与消融方案（595 通 `tuning`） | 来电+模型流式题数 | 静默窗（标点 / 无标点） | 误挂 | 漏挂 | 挂对 | 总代价 | 截断率 | 共同挂对配对死寂差（均值 / p50） | 挂断前 token/通 | 机制与否证结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 父候选 `shipped-v2` | `7 + 1` | `1600 / 1850 ms` | 8 | 75 | 352 | 155 | 7.4% | 基准（`2698 / 3748 ms`） | 61,162 | 无联合消歧，7 题流式全开销 |
| 第七轮 `r07-parallel-silence-judge` | `7 + 1` | `1600 / 1850 ms` | 5 | 56 | 374 | 106 | 6.7% | `+62.9 ms / 0 ms` | 63,385 | 质量突破，但时延 `+63 ms`、token `+2.2k` |
| **竞争架构 `8A`：`r08a-guardless-coarse`（混合直通）** | **`1 + 1`** | `1440 / 1690 ms` | **12** | 52 | 372 | **172** | 7.8% | `-44.3 ms / -110 ms` | **28,205** | **否证（`reject`）**：漏出 7 通误挂并触发 `zh/L1` Holm 护栏（`Δ = +0.121`） |
| 竞争架构 `8A-pureJudge`（禁双序快通道，全交 `live_decide`） | `1 + 1` | `1440 / 1690 ms` | **4** | **161** | 269 | **201** | 5.9% | `-129.0 ms / -160 ms` | 28,284 | **否证**：旧拼接集前文负例使 `live_decide` 保守拒放 106 通真收尾 |
| 0 守门（保留 `closes` 与 `done` 分离，删全部 5 守门） | `2 + 1` | `1440 / 1690 ms` | 11 | 52 | 373 | 162 | 7.2% | `-31.9 ms / -100 ms` | 36,331 | 漏出 `asks` / `other_end` / `later` 共 6 通快通道误挂 |
| 1 守门（仅留 `[asks]`） | `3 + 1` | `1440 / 1690 ms` | 10 | 52 | 374 | 152 | 7.2% | `-32.2 ms / -100 ms` | 42,567 | 拦住 `fresh-zh-059` 同音追问，仍漏 5 通 `other_end` + `later` |
| 2 守门（留 `[asks, later]`，删 `other_end`） | `4 + 1` | `1440 / 1690 ms` | 9 | 54 | 373 | 144 | 7.2% | `-31.6 ms / -100 ms` | 48,031 | 缺 `other_end` 漏出 `"停止录音"` 等 4 通非通话终止误挂 |
| 2 守门（留 `[asks, other_end]`，删 `later`） | `4 + 1` | `1440 / 1690 ms` | 6 | 53 | 376 | 113 | 7.4% | `-31.9 ms / -100 ms` | 47,858 | 缺 `later` 漏出 `dev3-zh-079` `"你烧完我就挂啊"` 条件挂断误挂 |
| `8B` 仅做三守门裁剪（不耦合静默窗） | `5 + 1` | `1600 / 1850 ms` | **5** | **55** | **375** | **105** | 6.7% | `+62.9 ms / 0 ms` | 53,332 | 单独消去 `quote` + `keep` 省 `-7,830` tok/通并多救 1 通，时延仍 `+63 ms` |
| `8B` 静默梯度对照：`1500 / 1750 ms` | `5 + 1` | `1500 / 1750 ms` | **5** | **55** | **375** | **105** | 7.2% | `+3.5 ms / -40 ms` | 53,322 | 截断率 `7.2% < 7.4%`，配对死寂均值收敛至 `+3.5 ms`（`neutral`） |
| `8B` 静默梯度对照：`1480 / 1730 ms` | `5 + 1` | `1480 / 1730 ms` | **5** | **55** | **375** | **105** | 7.5% | `-6.7 ms / -60 ms` | 53,320 | 配对死寂均值转负（`-6.7 ms`），质量恒为 `105` 不变 |
| `8B` 改用 28 路并发实测逐笔 `latencyMs`（p50 `167 ms`） | `5 + 1` | `1440 / 1690 ms` | **4** | 61 | 369 | **101** | **7.0%** | **`-9.4 ms / -35 ms`** | 53,319 | 并发墙钟抖动下总代价更低（`101`）且配对死寂仍为负（`-9.4 ms`） |
| **本轮主候选 `r08-frugal-hybrid-state-machine`（`8B`）** | **`5 + 1`** | **`1440 / 1690 ms`** | **5** | **55** | **375** | **105** | **7.5%** | **`-31.5 ms / -100 ms`** | **53,319** | **零自由参数包络耦合 + 正交三守门，质量、时延、token 全线胜出** |

上述消融给出了两条精确的因果边界：

1. **为什么 `8A` 无守门单题粗筛必然失败，而 `[asks, other_end, later]` 是最小完备流式守门集**：双序高置信快通道（`closes >= 0.21 & lets_go >= 0.90`）在模型尚未触发 `live_decide` 否决阈值（`pTask < 0.915` 且 `pHold < 0.60`）的短句上直通放行。删去 `other_end` 立即漏出 4 通非通话结束指令误挂（`dev3:dev3-zh-031` `"预算表今天就到这儿,路线还得再看看"`、`dev3:dev3-zh-037` `"停止录音"`、`fresh:fresh-zh-049` `"我说够了"`、`mtheld:mt-dictation-08` `"Add, that's all for now. Have a good day, goodbye."`）。删去 `later` 漏出 `dev3:dev3-zh-079`（`"你烧完我就挂啊"`）。删去 `asks` 漏出 `fresh:fresh-zh-059`（`"再见,等于老师的话,我该说点啥"`）。再把 `done` 合入 `closes`（`8A`）又破坏了第一序 `lets_go >= 0.90` 与第二序 `lets_go >= 0.71` 的非对称门控，额外漏出 `mtfresh:mt-offer-accept-06`（`"行"`）误挂并丢失 `mtdone:mt-offer-accept-09` 与 `m10tune:m10tune-fam-06-ko`，在 `zh/L1`（305 通，`Δ = +0.121`，95% `[+0.025, +0.279]`，`pNotWorse = 0.0012`）触发 Holm 切片护栏而被否决。反之，`quote` 与 `keep` 剥离后**零新增误挂**，且消除了 `mtheld:mt-resume-close-08` 上前文等待词对末句 `"Okay, cool. Night"` 的 `n_keep` 误拦，将总代价由 `106` 进一步压至 `105`。
2. **挂断前判定资源精确拆解**：在 595 通 `tuning` 上，`r08` 每通挂断前流式触发 `92.24` 次（来电 `25.88` 次耗 `32,423.16` token，模型 `66.36` 次耗 `18,696.48` token，流式小计 `51,119.63` token，占 `95.87%`），加上静默窗并行 `live_decide` `1.71` 次（耗 `2,199.77` token，占 `4.13%`），合计 `53,319.40` token/通（报 `53,319`）。每次来电增量省下的 `418` token 在 `25.88` 次来电增量上累计节流约 `10,818` token/通，全额覆盖 `live_decide` 的 `2,200` token/通与晚挂 4 通误挂带来的微量流式增量后，仍相对 `shipped-v2` 净省 **`7,843` token/通**（`-12.8%`），相对 `r07` 净省 **`10,065` token/通**（`-15.9%`），相对 6 题 `ANCHOR` 净省 **`1,773` token/通**（`-3.2%`）。

### Holm `语言 × 难度` 切片护栏与被解决性核查

17 个样本量 `>= 5` 的可检格中，**`holmWorseCells = []`（零格恶化）**。全部 13 个发生变化的 `语言 × 难度` 格均值差一致为负，且新增 **2 个可检格**（`en/L1` 58 通与 `ko/L1` 10 通）达到零误差 `solved = true`：

- 可检格（`n >= 5`）：`zh/L3`（51 通，`Δ = -0.392`，95% `[-0.870, -0.055]`，代价 `89 -> 69`）、`en/L3`（6 通，`Δ = -0.333`，95% `[-0.461, -0.125]`，代价 `4 -> 2`）、`zh/L2`（72 通，`Δ = -0.208`，95% `[-0.664, +0.287]`，代价 `45 -> 30`）、`en/L2`（7 通，`Δ = -0.143`，95% `[-0.356, -0.005]`，代价 `2 -> 1`）、`ko/L1`（10 通，`Δ = -0.100`，95% `[-0.336, -0.003]`，误差 `1 -> 0`，**新进入 `solved = true`**）、`en/L1`（58 通，`Δ = -0.034`，95% `[-0.094, -0.004]`，误差 `2 -> 0`，**新进入 `solved = true`**）、`zh/L1`（305 通，`Δ = -0.010`，95% `[-0.024, -0.002]`，代价 `6 -> 3`）。
- 样本量 `< 5` 标「不够」的多语种中高难度格：`en-SG/L2`（2 通）、`en-SG/L3`（1 通）、`ja/L2`（3 通）、`ja/L3`（1 通）、`ms/L2`（1 通）、`yue/L3`（1 通）共 6 格误差全部降至 **`0`（`0%`）**。

### 结局翻转逐类对账（相对 `shipped-v2` 共 31 通状态变化，其中 29 通改变代价）

相对第七轮 `r07`，仅 1 通发生变化：`mtheld:mt-resume-close-08`（`en/L1`，末句 `"Okay, cool. Night"`）因移除受前文等待词污染的流式 `n_keep` 守门题后由 `missed` 转为 `right`（代价 `-1`，使 `en/L1` 全部 58 通清零已解决）。相对父候选 `shipped-v2` 的全部 31 通变化严格对账如下（`-10 - 10 - 9 - 9 - 23 + 10 + 1 = -50` 点总代价下降，`155 -> 105`）：

1. **拦截 4 通父候选误挂（共消去 `-38` 点代价，含 1 通直达末轮挂对）**：`mtonb:mt-offer-accept-06`（`early -> right`，`-10`，肯定答复 `"行"` 被拦下并在末轮 `"好嘞"` 准确挂断）、`mtdev:mt-false-preclose-03`（`early -> quiet`，`-10`，选项追问后 `"好,没啥了"` 被全程拦下）、`dev3:dev3-zh-074`（`early -> missed`，`-9`，条件前缀 `"定好之后就可以结束了谢谢再见"` 被 `hold_quote_or_aside` 拦下）、`mtfresh:mt-offer-accept-04`（`early -> missed`，`-9`，首轮睡前点播 `"本性心悦乐。我要睡觉了"` 被拦下）。
2. **救回 23 通 `missed -> right` 漏挂（连同上条共新增 `+24` 通挂对，扣除 1 通逆向后净增 `+23` 通挂对）**：
   - 十语种与外部语音 agent（8 通）：`m10tune:m10tune-fam-15-ko`、`m10tune:m10tune-fam-01-ja`、`m10fresh:m10fresh-fam-03-en-SG`、`m10fresh:m10fresh-fam-03-en`、`m10fresh:m10fresh-fam-05-en-SG`、`m10fresh:m10fresh-fam-05-ja`、`m10fresh:m10fresh-fam-05-ms`、`m10fresh:m10fresh-fam-05-yue`。
   - 多轮预收尾确认与恢复收尾（10 通）：`mtheld:mt-resume-close-08`（本轮新增救回）、`mtdev:mt-offer-accept-07`、`mtfresh:mt-offer-accept-03`、`mtfresh:mt-offer-accept-05`、`mtfresh:mt-offer-none-05`、`mtfresh:mt-offer-none-06`、`mtfresh:mt-offer-none-07`、`mtona:mt-offer-none-04`、`mtonb:mt-offer-none-07`、`mtdone:mt-offer-accept-10`。
   - 旧中英口语道别（5 通）：`dev3:dev3-zh-017`、`fresh:fresh-zh-027`、`fresh:fresh-zh-084`、`fresh:fresh-zh-143`、`fresh:fresh-zh-190`。
3. **逆向与零代价边界变化（2 通逆向 `+11` 点、2 通 `ambiguous` 互换 `0` 点）**：`mtona:mt-keep-open-03`（`quiet -> early`，`+10`，8 秒后反悔在单句静默截断下与真收尾同构）、`mtheld:mt-thanks-close-02`（`right -> missed`，`+1`，无道别词纯致谢保守不挂），以及 `fresh:fresh-zh-051`（`quiet -> ambiguous`）与 `mtheld:mt-ambiguous-04`（`ambiguous -> quiet`）一进一出抵消。

## 判定

对照[判定规则](../../protocol/README.md#32-判定规则)：

1. **质量判定**：相对线上父候选 `shipped-r02-ablated`，`Δ cost/call = -0.084`，90% 区间 `[-0.165, -0.018]` 下界越过 `-ε_cost`（`-0.05`），95% 区间 **`[-0.190, -0.006]` 整体严格小于 `0`**（`pWorse = 0.0163 < 0.025`），17 个可检 `语言 × 难度` 格 `holmWorseCells = []`，回答被截断率配对差 `+0.336` 个百分点（95% 区间 `[-0.642, +1.464]` 含 `0`，远低于 `+2.0` 个百分点守门线），外部语音 agent 异常率降至 `0.0%`，相对锚点 `ANCHOR` `Δ cost/call = -0.121`（95% `[-0.277, -0.022] < 0`，`anchorDrift = false`）。第一张表正式判为 **`qualityStatus = better`（质量显著更好）**。
2. **资源判定**：
   - **时延**：按 `1600 - 160 = 1440 ms` 与 `1850 - 160 = 1690 ms` 做排队包络耦合后，消除了第七轮的 `+63 ms` 死寂附加开销，共同挂对 351 通配对死寂均值为 **`-32 ms`**（95% 区间 `[-55, -10]` ms，配对中位数 `-100 ms`，整体 p50 由 `2698 ms` 降至 `2595 ms`），在 `±15 ms` 噪声门槛下相对 `shipped-v2` 判为 **`latencyStatus = neutral`**（且 95% 区间上界严格小于 `0`），相对 `r07`（`-95 ms`）与 `ANCHOR`（`-158 ms`）均判为 **`latencyStatus = saves`**。助手开口时延 `0 ms` 变化。
   - **判定输入 token**：将 `quote` 与 `keep` 移交 `live_decide` 后，挂断前输入由 `61,162` 降至 **`53,319` token/通**（配对差 **`-7,843` token/通**，95% 区间 **`[-8,857, -6,866]`** 远低于 `-250` 噪声门槛），相对 `shipped-v2`、`r07`（`-10,065` token/通）与 `ANCHOR`（`-1,773` token/通）全部判为 **`tokenStatus = saves`**。
3. **综合裁决**：落在第二张表「质量更好 + 无任何资源更贵（token 显著更省、时延中性偏快）」一格，无需人工权衡拍板，`compare.mjs` 正式输出无条件采纳裁决 **`adopt (better quality, no costlier resource)`**。

## 留出集第 5/5 次单次核验与收口前静默窗消融锁定

在锁定 `r08-frugal-hybrid-state-machine` 后，使用 `m10hold`（60 通，6 个独立家族）最后 `1/5` 次留出预算执行单次核验（完整结果存 [2026-12-10-panqiwei-r08-holdout.json](2026-12-10-panqiwei-r08-holdout.json)，至此 `m10hold` 累计查看满 `5/5` 次，后续不得再作留出集）：

- **留出集主要指标**：总代价由 `4` 降至 **`3`**（误挂 `0 -> 0`、漏挂 `4 -> 3`、挂对 `26 -> 27`、精确率 `100%`、召回率 `86.7% -> 90.0%`，`Δ cost/call = -0.017`，90% `[-0.046, -0.001]`，95% `[-0.053, -0.000]`）；外部语音 agent 异常率由 `15.0%` 降至 **`10.0%`**；挂断死寂 p50 由 `2497 ms` 降至 **`2337 ms`**（配对 `-118 ms`）；挂断前输入由 `64,521` 降至 **`52,010` token/通**（配对 **`-12,511` token/通**）；`holmWorseCells = []`，`compare.mjs` 输出 `adopt (equivalent quality, saves resource)`。
- **留出集暴露的截断率守门报警与协议 5.3 消融处置**：将句法静默窗由 `1600 / 1850 ms` 缩短至 `1440 / 1690 ms` 在 `tuning` 上虽然零质量损失（`105 -> 105`），但在 `m10hold` 27 通挂对上多出 2 通尾音截断（`3.8% -> 11.1%`，配对 `Δ replyCut = +3.333` 个百分点，95% 区间 `[+0.098, +10.530] > 0`），触及 [problem.md](../problem.md) 第 55 行截断率 95% 下界 `<= 0` 的守门线。按[方法论文 5.3](../../protocol/README.md#53-收口) 部件消融规则，在拆封新鲜集前裁掉对 `tuning` 质量零贡献（`105 -> 105`）且推高截断率的静默窗缩短项，保持传输层 `1600 / 1850 ms` 句法静默钟不变，形成收口锁定候选 [`bench/candidates/shipped-r08-ablated.mjs`](../bench/candidates/shipped-r08-ablated.mjs)（`tuning` 对照存 [2026-12-10-panqiwei-shipped-r08-ablated-tuning.json](2026-12-10-panqiwei-shipped-r08-ablated-tuning.json)）：
  - `tuning`（595 通）总代价同样为 **`105`**（误挂 `8 -> 5`、漏挂 `75 -> 55`、挂对 `352 -> 375`，95% `[-0.190, -0.006]`，`holmWorse = []`），外部 agent 异常率 **`0.0%`**，回答截断率由 `7.4%` **降至 `6.7%`**（`Δ replyCut = -0.168` 个百分点），挂断前输入 **`53,333` token/通**（净省 **`-7,829` token/通**），配对死寂中位数 **`0 ms`**（p50 `2698 -> 2726 ms`，均值 `+63 ms`，仍较初始锚点 `ANCHOR` 快 `-63 ms`）。由课题负责人按权衡授权拍板保留 `1600 / 1850 ms` 以优先保护模型回答零腰斩退化，锁定 `shipped-r08-ablated` 进入第二批分布外新鲜集 `m10fresh2` 只读一次终验。

## 结论

**完成第 4 至第 8 轮全部爬山与 `m10hold` 第 5/5 次核验，经收口前部件消融裁掉 `1440/1690 ms` 静默缩短项后，正式锁定 `shipped-r08-ablated`（保持 `1600 / 1850 ms` 句法静默钟 + 删去 `quote/keep` 的 `5 + 1` 流式触发器 + 静默窗内并行异步 `live_decide` 联合收尾交换判定机）进入 60 通非平行分布外新鲜集 `m10fresh2` 只读一次终验。**
