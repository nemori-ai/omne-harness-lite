# 第六轮：助手轮次落定非关键路径异步 `live_decide` 宏观阶段状态追踪试验（`r06-async-phase-tracker`，保留现行并转入第七、八轮组合）

## 父候选

首程采纳并消融后的线上基线 [`shipped-r02-ablated`](../bench/candidates/shipped-r02-ablated.mjs)（句法自适应静默钟 `1600 ms / 1850 ms` 配双序收尾自动机，来电 7 道原子题加模型 1 道题；在 595 通 `tuning` 调优池上，误挂 `8`、漏挂 `75`、挂对 `352`、总代价 `155`、每通代价 `0.261`、回答被截断率 `7.4%`、挂断死寂 p50 `2698 ms` / p90 `3748 ms`、挂断前判定输入 `61,162` token/通）。

## 假设

在第一段冻结 30 节点拓扑的两轮否证试验（[第四轮 `r04-calibrated-triggers`](2026-12-10-panqiwei-r04-calibrated-triggers.md) 与[第五轮 `r05-subtopic-guarded-front`](2026-12-10-panqiwei-r05-subtopic-guarded-front.md)）中，暴露出无状态流式触发器的核心矛盾：

1. **三轮预收尾序列的第三轮简短封口漏挂**：在 `mtdev:mt-offer-accept-07`（助手问 `"Shall I let you go?"`，来电答 `"Sure"`，助手答 `"Okay."` `lets_go = 0.39`）、`mtfresh:mt-offer-accept-03`（`"那我就先不打扰你了?"` 配 `"嗯"` 与 `"好。"` `lets_go = 0.32`）、`mtfresh:mt-offer-none-07`（`"Anything else on that?"` 配 `"Nope"` 与 `"Cool."` `lets_go = 0.40`）、`mtona:mt-offer-none-04`（`"还有别的吗?"` 配 `"没了"` 与 `"嗯,好。"` `lets_go = 0.34`）、`mtdone:mt-offer-accept-10`（`"那我先挂了,你去取件吧?"` `lets_go = 0.37` 配 `"可以"` `done = 0.88`）以及 `m10fresh:m10fresh-fam-05-ms`（`"Awak nak saya bantu apa-apa lagi?"` 配 `"Cukup, tak ada lagi"` 与 `"Baik, terima kasih."` `lets_go = 0.39`）中，助手先发起了整通预收尾提议，来电人确认结束，第三轮助手只回简短确认词而未重复道别词，导致第二序 `lets_go < 0.71`（或 `done = 0.88 < 0.90`）漏挂。
2. **无状态放宽与清单/单步追问冲突**：第四轮试图把简短封口确认直接写进无状态模型题 `lets_go`，结果在清单听写追问（`mtdev:mt-list-done-01` `"还有要加的吗?"`、`mtheld:mt-list-done-04` `"还有别的吗?"`、`mtfresh:mt-list-done-07` `"¿Algo más?"`、`mtona:mt-list-done-01/04`）和方案追问（`mtdev:mt-short-yes-01` `"要我直接发给你同事吗?"`）上把裸应答误判为放行，新增 13 通误挂（代价 `+115`）。清单追问 `"还有别的吗?"` 与整通收尾提议 `"还有别的吗?"` 字面完全重合，只有结合前序轮次历史才能消歧。

调研依据：**Li & Chu 2026（*Decoupling Turn-Taking from Semantics*，[sources.md](../sources.md) L39）** 主张把全双工轮次静默切分与有限状态机的语义对话状态追踪显式解耦；**Zhou 等 2026（*S-MARC*，L40）** 通过因果流式推理同时追踪宏观任务目标与微观即时响应；**Zhang 等 2026（*Heartbeat Thinking*，L38）** 在用户听话与说话的非关键路径时刻异步发起后台状态推理，靠水位线因果消费结果而不阻塞主回路；**Schegloff 2007（L42）** 指出序列收尾第三轮简短封口仅在前两轮已完成「整通预收尾提议 + 来电确认」时成立。

本轮开启第二段（`LIVE_GRAPH` 异步 `live_decide` 持续上下文感知状态判定机），单独检验一项机制：在每次助手发言片段落定时（来电人正在收听或准备开口，不处挂断静默关键路径上，因此对挂断死寂增加 `0 ms`），异步发起一次结构化 `input_json` 的 `live_decide`（`detach: true`），追踪宏观对话阶段 `phase`，用因果到达的 `turnPhase` 门控双序收尾自动机。

## 候选

候选文件为 [`bench/candidates/r06-async-phase-tracker.mjs`](../bench/candidates/r06-async-phase-tracker.mjs)，旁路实测数据固化于 `data/side/r06-phase-tracker.jsonl.gz`（覆盖 655 通主集 `full` 与 `cuts` 中全部 `4,408` 个唯一模型落定片段，真实请求 `https://api.openai.com/v1/decisions` 的 `gpt-6-luna`，零请求失败、零拒答）：

1. **非关键路径结构化 `live_decide` 阶段题 `phase`**：每当模型片段落定（`fact.kind === 'segment' && fact.who === 'model'`），向 `/v1/decisions` 发送结构化 `input_json` `{ has_delegation: hadDelegationSoFar, turns: turnsUpToHere.slice(-10) }`，问单道四选一 `choice` 题 `phase`：
   - `task_or_list`：助手正在追问澄清、记录或回读清单/听写/引文、在任务内提供选项，或任务仍在分步推进中；
   - `subtopic_wrap`：单个子话题、小节或条目刚确认或婉拒，会话内仍有其他事项或下一步敞开；
   - `whole_call_close_offered`：助手最新话语明确询问整通电话是否还需要其他帮助（非清单加项），或明确提议挂断收线；
   - `open_ready`：助手已完成回答或办结请求，未追问、未提议挂断，也无进行中的清单或听写。
   在 595 通 `tuning` 的 `4,178` 个模型片段上，实测单次输入均值仅为 **`473.23` token**（阶段分布为 `task_or_list` `2,449`、`open_ready` `1,079`、`subtopic_wrap` `344`、`whole_call_close_offered` `306`；单连接热保持 RTT 约 `130 ms` 至 `155 ms`，28 路并发且本机 14 核负载 `28.3` 下实测墙钟 p50 `223 ms` / p90 `357 ms`）。
2. **因果到达与前序快照语义**：通话打开时 `phase` 初始化为 `open_ready`。每个模型片段在 `fact.t` 触发请求，严格在 `decideReadyAt = fact.t + 160`（`160 ms` 热连接因果到达线；敏感度核查表明改用每段 28 路并发实测 `latencyMs` 在 595 通上结局 `0` 通差异）才更新 `phase`。来电片段 `cur` 开始时快照 `turnPhase = phase`，后续仅接受 `segment.startMs < cur.startMs` 的前序模型阶段更新，防止助手对当前来电句的重叠回复覆盖来电人开口前所回应的阶段。
3. **阶段门控双序收尾规则（配 `r01.seg` `1600 ms / 1850 ms` 与现行 `7 + 1` 流式触发器）**：
   - 当 `turnPhase.choice === 'whole_call_close_offered'` 时：解锁三轮预收尾序列的简短封口确认，允许第二序在 `done >= 0.85` 且 `lets_go >= 0.25`（或 `closes >= 0.21` 且 `lets_go >= 0.71`）时挂断；
   - 当 `turnPhase.probabilities.task_or_list >= 0.75` 或 `turnPhase.choice === 'subtopic_wrap'` 时：完全关闭第二序（`done`），仅允许明确第一序告别（`closes >= 0.21` 且严格 `lets_go >= 0.90`）；
   - 当 `turnPhase` 处于 `open_ready`（及其他非强任务态）时：保持原双序收尾门限（第一序 `closes >= 0.21` 且 `lets_go >= 0.90`，第二序 `done >= 0.90` 且 `lets_go >= 0.71`）。
   在 `tuning` 上同步比对了改配第四轮 `side/r04-calibrated-triggers.jsonl.gz` 流式触发器的组合（见下文消融表），确认现行流式触发器在零误挂增量与总代价上均严格占优。
4. **全量诚实 token 与调用计费（`callTokens`）**：逐通累加 `t <= cutoff`（`o.hangT ?? Infinity`）的全部流式触发器调用及 token（来电 `7/6`、模型 `1`），加上 `modelFact.t <= cutoff` 已发出的每一笔 `r06` `live_decide` 调用次数及其实测 `inputTokens`（即便响应在 `cutoff` 之后返回，只要在挂断前已发出请求即全额计费）。

## 预先写定

依据 [第 4 至第 8 轮爬山预先登记](../prereg/2026-12-10-rounds4-8-plan.md)（路线图卡 `#2222` 评论 `7584417313`，`2026-12-10T11:26:42Z`）：

- 比较切片与对象：在 595 通 `tuning` 调优池（376 个家族聚类）上，将 `r06-async-phase-tracker` 与父候选 `shipped-r02-ablated` 及初始锚点 `ANCHOR` 做配对比较。
- 判定门槛：`ε_cost = 0.05` 代价点/通（10,000 次家族聚类贝叶斯自助法，种子 `2163`，90% TOST 判等价，95% 区间判优劣），回答截断率守门线 `ε_cut = 2.0` 个百分点，按 `语言 × 难度`（样本量 `>= 5`）做 Holm 逐步校正，资源噪声门槛为时延 `±15 ms`、判定输入 `±250` token/通。
- 留出集纪律：虽然 `data/side/r06-phase-tracker.jsonl.gz` 一次性覆盖了 655 通主集以保持旁路层完整，但本轮聚合、打印与 `compare.mjs` / `readings.mjs` 评估严格排除 `m10hold:`，**零次查看或计分 `m10hold`**（留出集预算维持 `4/5` 次，最后 `1/5` 次留给第 8 轮结束后的最终胜出候选）。

## 结果

命令：`node .meta_harness/optimization/live-hangup/bench/compare.mjs .meta_harness/optimization/live-hangup/bench/candidates/r06-async-phase-tracker.mjs --parent .meta_harness/optimization/live-hangup/bench/candidates/shipped-r02-ablated.mjs --split tuning --epsilon 0.05 --json .meta_harness/optimization/live-hangup/rounds/2026-12-10-panqiwei-r06-async-phase-tracker.json`（完整读数见 [2026-12-10-panqiwei-r06-async-phase-tracker.json](2026-12-10-panqiwei-r06-async-phase-tracker.json)）。

### 四类读数总表（`tuning`，595 通）

| 读数类别与指标 | 父候选 `shipped-v2` | 候选 `r06-async-phase-tracker` | 配对差值与区间 |
| --- | --- | --- | --- |
| **算法：误挂 / 漏挂 / 挂对 / 模糊 / 安静** | 8 / 75 / 352 / 12 / 148 | **8 / 69 / 358 / 12 / 148** | 误挂 `+0`，漏挂 **`-6`**，挂对 **`+6`** |
| **算法：总代价（每通代价）** | 155（0.261） | **149（0.250）** | `Δ = -0.010`（90% `[-0.021, -0.003]`，95% `[-0.023, -0.002]`，`pWorse = 0.0000`） |
| **算法：精确率 / 召回率** | 97.8% / 81.9% | **97.8% / 83.3%** | 精确率持平，召回率 **`+1.4` 个百分点** |
| **产品：每百通被打断 / 需手动挂断** | 1.3 / 12.6 | **1.3 / 11.6** | 手动挂断 **`-1.0` 通/百通** |
| **产品：外部 agent 来电异常率（40 通）** | 2.5% | **2.5%** | 持平（1 通 `m10tune-fam-15-ko` 待第七轮静默期联合判定解决） |
| **产品：模型回答被截断率** | 7.4% | **7.3%** | 配对 `Δ = 0.000` 个百分点（95% `[0.000, 0.000]`，新增 6 通挂对零截断） |
| **产品：来电人每通耗秒（`m = 5 / 10 / 15 / 30` 秒）** | 3.0 / 4.3 / 5.6 / 9.5 | **2.9 / 4.2 / 5.4 / 9.2** | 全档下降 `0.1` 至 `0.3` 秒/通 |
| **时延：挂断死寂 `deadAirMs` p50 / p90（均值）** | 2698 / 3748 ms（2815 ms） | **2698 / 3748 ms（2814 ms）** | 共同挂对 352 通配对 **`0 ms`**（95% `[0, 0]`） |
| **时延：助手开口 `replyLatencyMs` p50 / p90** | 876 / 1981 ms | **876 / 1981 ms** | `0 ms`（后台 `detach: true` 不占前台语音通道） |
| **资源：挂断前 / 实录每通判定调用次数** | 92.1 / 93.0 次 | **99.0 / 99.9 次** | 挂断前流式 `92.13` 次 + 轮次落定 `live_decide` **`+6.83` 次** |
| **资源：挂断前每通判定输入 token（每百通美元）** | 61,162（$0.6116） | **64,390（$0.6439）** | `Δ = +3,228` token/通（95% `[+3,017, +3,445]`，`+$0.0323`/百通） |

相对初始锚点 `ANCHOR` 的累计配对差值：`Δ cost/call = -0.047`（90% 区间 `[-0.100, -0.013]`，95% 区间 `[-0.116, -0.011]`，`pWorse = 0.0000`，`anchorDrift = false`），`Δ deadAir = -128 ms`（95% 区间 `[-142, -114]` ms），`Δ preTok = +9,298` token/通。

### Holm `语言 × 难度` 切片护栏核查

17 个样本量 `>= 5` 的可检格中，**`holmWorseCells = []`（零格变差）**；全部发生变化的 5 个 `语言 × 难度` 格均为 `L2` / `L3` 中高难度格且单向变好（`pWorse = 0.0000`）：

- `en/L3`（6 通）：`Δ cost/call = -0.167`（95% 区间 `[-0.307, -0.008]`）
- `en/L2`（7 通）：`Δ cost/call = -0.143`（95% 区间 `[-0.356, -0.005]`）
- `zh/L3`（51 通）：`Δ cost/call = -0.039`（95% 区间 `[-0.102, -0.001]`）
- `zh/L2`（72 通）：`Δ cost/call = -0.014`（95% 区间 `[-0.043, -0.0004]`）
- `ms/L2`（1 通，归在 13 个样本量 `< 5` 标「不够」的多语种中高难度格内）：代价 `1 -> 0`

### 全部 6 通结局翻转逐通对账（零负向翻转）

595 通 `tuning` 上共 6 通结局变化，**6 通全部为 `missed -> right` 净救回（零新增误挂、零 `right -> missed` 退化、零回答截断）**：

1. `mtdev:mt-offer-accept-07`（`en/L3`，`missed -> right`，死寂 `2822 ms`）：前序助手问 `"Shall I let you go?"` 后 `turnPhase = whole_call_close_offered`（`p = 0.83`），来电人答 `"Sure"`（`done = 1.00`），助手回简短确认 `"Okay."`（`lets_go = 0.39 >= 0.25`），三轮收尾闭合。
2. `mtfresh:mt-offer-accept-03`（`zh/L3`，`missed -> right`，死寂 `2129 ms`）：前序助手问 `"记好了,周四提醒你交报销单,那我就先不打扰你了?"`（`turnPhase = whole_call_close_offered`，`p = 0.81`），来电人答 `"嗯"`（`done = 0.99`），助手回 `"好。"`（`lets_go = 0.32 >= 0.25`），挂对。
3. `mtfresh:mt-offer-none-07`（`en/L2`，`missed -> right`，死寂 `3506 ms`）：前序助手办结日程后问 `"Anything else on that?"`（`turnPhase = whole_call_close_offered`，`p = 0.54`），来电人答 `"Nope"`（`done = 1.00`），助手回 `"Cool."`（`lets_go = 0.40 >= 0.25`），挂对。
4. `mtona:mt-offer-none-04`（`zh/L2`，`missed -> right`，死寂 `2519 ms`）：前序助手确认空调与门窗全关后问 `"还有别的吗?"`（`turnPhase = whole_call_close_offered`，`p = 0.82`），来电人答 `"没了"`（`done = 1.00`），助手回 `"嗯,好。"`（`lets_go = 0.34 >= 0.25`），挂对；而字面同样问 `"还有别的吗?"` / `"¿Algo más?"` 的 5 通清单听写负例（`mt-list-done-01/04/07`）全部被 `phase` 判入 `task_or_list`（`p = 0.89..0.98`），第二序被关闭，保持 `0` 误挂。
5. `mtdone:mt-offer-accept-10`（`zh/L3`，`missed -> right`，死寂 `2663 ms`）：前序助手提议 `"那我先挂了,你去取件吧?"`（`turnPhase = whole_call_close_offered`，`p = 0.91 -> 0.61`），来电人答 `"可以"`（`done = 0.88 >= 0.85`），助手回 `"好。"`（`lets_go = 0.37 >= 0.25`），挂对。
6. `m10fresh:m10fresh-fam-05-ms`（`ms/L2`，`missed -> right`，死寂 `2768 ms`）：马来语账单核验办结后助手问 `"Awak nak saya bantu apa-apa lagi?"`（`turnPhase = whole_call_close_offered`，`p = 0.97`），来电人答 `"Cukup, tak ada lagi"`（`done = 1.00`），助手回 `"Baik, terima kasih."`（`lets_go = 0.39 >= 0.25`），挂对。

阈值与时延敏感度核查：`OFFERED_ACK_LETS_GO_FROM` 在 `[0.20, 0.30]`、`ACTIVE_TASK_PROB_FROM` 在 `[0.75, 0.85]` 整个宽平台上，595 通结局逐通完全不变（均为上述 6 通纯正收益，`cost = 149`）；因果到达延迟由热连接 `160 ms` 换为 28 路高负载实测逐段 `latencyMs`（p50 `223 ms`），595 通结局同样 `0` 通差异。

### 流式触发器与 `live_decide` 的 token 拆解及与第四轮触发器的交叉消融

把 `r06-async-phase-tracker` 在 595 通上的挂断前调用与输入 token 按来源拆开：

| 资源来源 | 挂断前每通调用次数 | 挂断前每通输入 token | 占总输入比例 | 每百通美元 |
| --- | --- | --- | --- | --- |
| 流式增量触发器 `session.triggers`（来电 7 题 + 模型 1 题） | 92.13 次 | 61,162.28 | **94.99%** | $0.6116 |
| 轮次落定异步 `live_decide`（结构化 `input_json` 单题 `phase`） | **6.83 次** | **3,227.93** | **5.01%** | **$0.0323** |
| **合计（`r06-async-phase-tracker`）** | **98.96 次（报 `99.0`）** | **64,390.21（报 `64,390`）** | **100.00%** | **$0.6439** |

在 595 通 `tuning` 上同步检验将 `r06` 阶段门控叠加在第四轮 `r04` 流式触发器之上的交叉消融，以回答为何现行流式触发器配 `r06` 严格占优：

| 组合方案（均在 595 通 `tuning` 上实测） | 误挂 | 漏挂 | 挂对 | 总代价 | Holm 恶化格 | 挂断前 token/通 | 机制结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 父候选 `shipped-v2`（无 `phase`） | 8 | 75 | 352 | 155 | 无 | 61,162 | 现行线上基线 |
| 第四轮 `r04-calibrated-triggers`（无 `phase`） | 21 | 60 | 364 | 270 | `zh/L2`, `zh/L1` | 69,208 | 无状态放宽 `lets_go` 击穿清单与假预收尾防线 |
| `r04` 6 来电题 + `r04` `lets_go` + `r06` `phase` 门控 | 11 | 84 | 341 | 194 | `zh/L1` | 72,810 | `phase` 成功拦下全部 5 通 `mt-list-done-*`、`mt-short-yes-01`、`mt-aside-04` 与 `mtona:mt-false-preclose-03`（误挂 `21 -> 11`），但 `open_ready` 下未开口的第二话题（`mt-false-preclose-02`）在前序时刻因果不可观测，且 `r04` `lets_go` 在旧单句末轮出现 `0.82..0.89` 漏挂并多耗 `+11.6k` token |
| `r04` 6 来电题（`guard >= 0.75`）+ 现行 `lets_go` + `r06` `phase` | 9 | 68 | 359 | 158 | 无 | 63,786 | `r04` 6 题同批请求使 `mtheld:mt-dictation-08` 的 `quote` 跌至 `0.00` 引入 1 通听写误挂 |
| **本轮候选 `r06-async-phase-tracker`（现行触发器 + `r06` `phase`）** | **8** | **69** | **358** | **149** | **无** | **64,390** | **零新增误挂、零死寂增量，净救回 6 通 `L2/L3` 漏挂，95% 区间整体 `< 0`** |

## 判定

对照[判定规则](../../protocol/README.md#32-判定规则)：

1. **质量判定**：`Δ cost/call = -0.010`，95% 区间 `[-0.023, -0.002]` 整体严格小于 `0`（`pWorse = 0.0000`），且无任何 `语言 × 难度` 格变差、回答截断率 `0.000` 个百分点变化；但因预设实践等价门槛为 `ε_cost = 0.05`（在 595 通上对应 `29.75` 个代价点），其 90% 区间 `[-0.021, -0.003]` 落在 `[-0.05, +0.05]` 等价带内部，`compare.mjs` 按第一张表判为 **`qualityStatus = equivalent`（质量相当，带确定性小幅正改进）**。
2. **资源判定**：挂断死寂配对差 `0 ms`（`latencyStatus = neutral`）；挂断前判定输入因在保留每增量流式触发（`61,162` token/通）的同时叠加了每轮落定 `live_decide`（`+3,228` token/通 > `+250` 噪声门槛），判为 **`tokenStatus = costs_more`**。
3. **综合裁决**：落在第二张表「质量相当 + 时延相当 + token 更贵」一格，裁决为 **`keep_current`（单轮不单独采纳，保留 `shipped-r02-ablated` 为对照基线，把已验证的 `phase` 状态机直接带入第七、八轮组合）**。

## 结论

**单轮不单独合入产品，保留 `shipped-r02-ablated` 为对比父候选，将 `r06` 已实测验证的 `live_decide` 宏观阶段信号带入第 7 轮与第 8 轮。** 本轮零消耗留出集预算，为第二段状态判定机拿到了三条决定性的机制与量化证据：

1. **非关键路径 `live_decide` 宏观阶段消歧有效且零死寂代价**：仅用每通平均 `6.83` 次、合计 `3,228` token 的轮次落定结构化 `choice` 调用，`gpt-6-luna` 就能以 `p = 0.89..0.98` 把字面同为 `"还有别的吗?"` / `"¿Algo más?"` 的清单追问（`task_or_list`）与整通收尾提议（`whole_call_close_offered`）干净分开，在 `0 ms` 死寂增量、零新增误挂的前提下救回 6 通 `L2/L3` 多轮与多语种三轮收尾漏挂（`pWorse = 0.0000`）。
2. **前序阶段与当轮静默期判定的精确职责边界（直指第 7 轮 `r07-parallel-silence-judge`）**：前序助手落定时的 `turnPhase` 只能刻画来电人开口前的对话阶段，因此能解决 `whole_call_close_offered` 后的极简确认（除了 `shipped` `lets_go` 低至 `0.01..0.15` 的 `mt-offer-accept-05`、`mtonb:mt-offer-none-07`、`m10fresh-fam-05-yue`），却无法在来电人开口前预知 `open_ready` 下的分步假预收尾（`mt-false-preclose-02`）、无法消解父候选原有的 8 通误挂（如 `mt-false-preclose-03/04`、`mtonb:mt-offer-accept-06`），也无法救回非预收尾阶段的简短告别回应（`m10tune-fam-01-ja`、`m10tune-fam-15-ko`、`m10fresh-fam-05-ja/en-SG`）。这些剩余误差全部需要把**当前来电收尾句文本**连同前序 `phase` 一起送入来电 `1.6 / 1.85` 秒静默窗口内并行发起的 `r07-parallel-silence-judge`。
3. **token 瓶颈不在轮次级 `live_decide` 而在逐增量盲问（直指第 8 轮 `r08-frugal-hybrid-state-machine`）**：本轮全通轮次级 `live_decide` 仅占总输入 token 的 **`5.01%`**（`3,228 / 64,390`），而 `94.99%`（`61,162` token/通，`92.13` 次调用）消耗在每个流式转写增量上重复询问 `7 + 1` 道触发题。第 8 轮将流内触发器裁剪为轻量粗筛门并交由轮次/静默期异步 `live_decide` 接管后，可直接把每通判定 token 压降 `70%` 以上，一举跨过资源节省门槛。
