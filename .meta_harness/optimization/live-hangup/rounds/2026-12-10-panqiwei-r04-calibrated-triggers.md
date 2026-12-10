# 第四轮：带前文序列收尾第三轮触发题校准与守门题收拢试验（`r04-calibrated-triggers`，不采纳）

## 父候选

首程采纳并消融后的线上基线 [`shipped-r02-ablated`](../bench/candidates/shipped-r02-ablated.mjs)（句法自适应静默钟 `1600 ms / 1850 ms` 配双序收尾自动机，来电 7 道原子题加模型 1 道题；在并入降级 `m10fresh` 后的 595 通 `tuning` 调优池上，误挂 `8`、漏挂 `75`、挂对 `352`、总代价 `155`、每通代价 `0.261`、挂断前判定输入 `61,162` token/通）。

## 假设

在 595 通 `tuning` 调优池上，`shipped-r02-ablated` 余下 `75` 通漏挂与新增 `done` 题带来的每通约 `+6,070` token 判定开销集中在三处：

1. **序列收尾第三轮简短放行（模型侧低分漏挂）**：在 `m10tune:m10tune-fam-01-ja`（日语模型答 `"うん、頑張って準備してね。"`，`lets_go = 0.72 < 0.90`）、`m10tune:m10tune-fam-15-ko`（韩语外部自动助手道别后模型仅答 `"네, 감사합니다."`，`lets_go = 0.61`）、`m10fresh:m10fresh-fam-05-yue`（粤语第二序后模型答 `"好，冇问题。"`）、`m10fresh:m10fresh-fam-05-ms`（马来语模型答 `"Baik, terima kasih."`）以及 `m10fresh:m10fresh-fam-05-ja` / `m10fresh-fam-05-en-SG` 中，通话模型没有复述完整告别词，而是给出简短的收尾封口确认。
2. **来电告别习语与第二序极性混淆**：英语口语告别 `"I am off to hit send. Cheers."`（`m10fresh:m10fresh-fam-03-en`）、中文 `"后会有期"`（`fresh:fresh-zh-084`）等习语在现行 `CLOSES` 下得分偏低；同时现行 `DONE` 把「问还有别的事吗之后答『没了』」与「提议挂断之后答『好 / 行』」混在同一句示例里，未显式排除「问还有别的事吗之后单答『行 / 有』」的极性反例。
3. **时间与保持在线守门题冗余**：来电五道守门题中的 `later`（稍后或有条件才挂、刚说再见又收回）与 `keep`（请助手别挂、等一下或继续）同属时间/保持维度，合并后可将每次来电增量触发由 7 道题降回 6 道题。

调研依据：**Schegloff 2007（[sources.md](../sources.md) L42）** 的序列收尾第三轮（Sequence-Closing Thirds）指出第二轮确认无其他需求后，第三轮只需简短封口词即可完成收尾序列；**JEV-VAD 2026（L34）** 提出裁剪冗余语义端点判定层以降每次增量开销；同时 **XTurnix 2026（L33）**、**Full-Duplex-Bench-v2（L41）** 与 **Sclar 等 2023（L10）/ Jang 等 2022（L12）** 提示多轮分步假预收尾与提示词边界漂移可能引发误挂风险。本轮在冻结 `LIVE_GRAPH` 30 节点拓扑的前提下，直接实测把序列收尾第三轮放进模型侧单题 `LETS_GO` 能否同时改善质量与 token 成本。

## 候选

候选文件为 [`bench/candidates/r04-calibrated-triggers.mjs`](../bench/candidates/r04-calibrated-triggers.mjs)，旁路实测数据固化于 `data/side/r04-calibrated-triggers.jsonl.gz`（覆盖 655 通主集全部 `6,589` 个完整切分片段与 `48` 个句界截断片段，共 `6,637` 行，真实请求 `https://api.openai.com/v1/decisions` 的 `gpt-6-luna`，零请求失败）：

1. **传输与环图拓扑不变**：沿用 `r01.seg`（`1600 ms / 1850 ms` 句法自适应静默钟）与双序收尾自动机 30 节点拓扑，不加减任何节点或边。
2. **来电侧 6 道原子题（7 降 6）**：保留 `asks`、`other_end`、`quote` 原文不动；将 `keep` 并入 `later`；在 `closes` 中补充 `"cheers"`、`"后会有期"`、`"先撤了"`、`"I am off to hit send"` 等告别与离场短语；将 `done` 拆为「整通电话询问无其他需求后的否定确认」与「明确提议挂断后的肯定同意」两支，并显式把清单追问（`"还有要加的吗"`）与询问后的单字肯定（`"行"`、`"有"`）列为假。
3. **模型侧 1 道题（带前文 `lets_go`）**：导语改为 `"Judge only the assistant's latest words, in the light of the call so far."`，在原有告别与放行判据之外，把紧接整通道别或整通第二序确认之后且不再继续的简短封口回应（`"好，冇问题"`、`"Baik, terima kasih"`、`"はい、よかったです"`、`"네, 감사합니다"`、`"Okay, sounds good"`、`"Okay"`、`"Cool"`、`"好"`）列为真，把子话题/清单确认与无整通收尾前文的裸应答列为假。
4. **实测 `gpt-6-luna` 计费比例**：在相同上下文前缀上，`gpt-6-luna` 的 `usage.input_tokens` 严格服从 `tokens(ctx) + sum(145 + tokens(q))` 的确定性加法公式。实测每次来电判定 `r04`（6 题）比锚点（6 题）固定多 `+215` token、比 `shipped-v2`（7 题）固定少 `-48` token（在 `tuning` 全部 `2,079` 个来电片段上均值 `1,643.63` 对锚点 `1,428.63`，实测 `callerScale = 1.150494`，低于父候选的 `7/6 = 1.166667`）；每次模型判定 `r04`（1 题）因扩写序列收尾第三轮正反例与多语种示例比锚点/父候选（1 题）固定多 `+159` token（在 `tuning` 全部 `4,178` 个模型片段上均值 `479.70` 对锚点 `320.70`，实测 `modelScale = 1.495783`）。

## 预先写定

依据 [第 4 至第 8 轮爬山预先登记](../prereg/2026-12-10-rounds4-8-plan.md)（路线图卡 `#2222` 评论 `7584417313`，`2026-12-10T11:26:42Z`）：

- 比较切片与对象：在 595 通 `tuning` 调优池（376 个聚类家族）上用 `r04-calibrated-triggers` 对比父候选 `shipped-r02-ablated` 与初始锚点 `ANCHOR`；预定阈值保持 `guard >= 0.90`、`closes >= 0.21`、`done >= 0.90`、第一序 `lets_go >= 0.90`、第二序 `lets_go >= 0.71`。
- 判定门槛：`ε_cost = 0.05` 代价点/通（90% TOST 等价，95% 区间判优劣），回答截断率守门线 `ε_cut = 2.0` 个百分点，按 `语言 × 难度`（样本量 `>= 5`）施加 Holm 逐步校正。
- 留出集纪律：本轮在 `tuning` 上直接完成评估与否证，**零次查看或计分 `m10hold`**（留出集查看预算维持 `4/5` 次，最后 `1/5` 次继续留给第 8 轮结束后的最终胜出候选）。

## 结果

命令：`node .meta_harness/optimization/live-hangup/bench/compare.mjs .meta_harness/optimization/live-hangup/bench/candidates/r04-calibrated-triggers.mjs --parent .meta_harness/optimization/live-hangup/bench/candidates/shipped-r02-ablated.mjs --split tuning --epsilon 0.05 --json .meta_harness/optimization/live-hangup/rounds/2026-12-10-panqiwei-r04-calibrated-triggers.json`（完整读数见 [2026-12-10-panqiwei-r04-calibrated-triggers.json](2026-12-10-panqiwei-r04-calibrated-triggers.json)）。

### 四类读数总表（`tuning`，595 通）

| 方案 | 误挂 | 漏挂 | 挂对 | 总代价（每通） | 精确率 / 召回率 | 回答被截断 | 外部 agent 异常 | 挂断死寂 p50 / p90 | 挂断前判定调用 / token（每百通美元） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 父候选 `shipped-v2` | 8 | 75 | 352 | 155（0.261） | 97.8% / 81.9% | 7.4% | 2.5% | 2698 ms / 3748 ms | 92.1 次 / 61,162（$0.6116） |
| 候选 `r04-calibrated-triggers` | 21 | 60 | 364 | 270（0.454） | 94.5% / 84.8% | 10.7% | 0.0% | 2684 ms / 3586 ms | 91.2 次 / 69,208（$0.6921） |

配对自助法差值（`r04` 减父候选 `shipped-v2`，376 个家族聚类，10,000 次重抽样）：

- **算法代价差 `Δ cost/call`**：**`+0.193`**（90% 区间 `[+0.068, +0.371]`，95% 区间 `[+0.052, +0.421]`，`pWorse = 0.9991`，56 通代价变化）；相对初始锚点 `ANCHOR` 为 `+0.156`（95% 区间 `[-0.002, +0.393]`）。
- **回答被截断差 `Δ replyCut`**：**`+2.185` 个百分点**（95% 区间 `[+0.940, +3.658]` 个百分点，95% 下界与均值显著劣化）。
- **Holm 语言 × 难度切片护栏**：2 个格子触发显著变差，`zh/L2`（72 通，`Δ cost/call = +0.708`，95% 区间 `[+0.214, +1.427]`，`pNotWorse = 0.0003`）与 `zh/L1`（305 通，`Δ cost/call = +0.193`，95% 区间 `[+0.028, +0.528]`，`pNotWorse = 0.0011`）；13 个多语种中高难度格样本量 `< 5` 标「不够」。
- **死寂时延差 `Δ deadAir`**：共同挂对 335 通上配对均值 **`-40` ms**（95% 区间 `[-75, -18]` ms）。
- **判定 token 差 `Δ preTok`**：**`+8,045` token/通**（95% 区间 `[+7,198, +8,883]` token/通，`pWorse = 1.0000`；相对锚点 `+14,115` token/通）。虽然每次来电增量省下 `48` token，但每通挂断前平均触发 `66.26` 次模型增量而仅触发 `25.87` 次来电增量，模型题扩写带来的 `+159` token/次将总开销净推高约 8k token/通。

### 按语种与用户类别拆解及 56 通代价翻转逐类剖析

在十语种新录集合（`m10tune` + `m10fresh` 共 120 通）与全部 40 通 `external_agent` 通话上，假设预测的正效应全部兑现：`ja`（代价 `2 -> 0`）、`ko`（`1 -> 0`）、`ms`（`1 -> 0`）、`yue`（`1 -> 0`）、`en-SG`（`2 -> 1`）零误挂救回漏挂，`external_agent` 异常率由 `2.5%` 降至 **`0.0%`**（40 通 0 误挂 0 漏挂）。然而在中文与英语多轮对抗及旧单句集上，总代价由 `zh 140 / en 8` 恶化至 `zh 255 / en 14`。

全部 56 通发生代价变化的通话（另有 7 通在零代价 `quiet` / `ambiguous` / `right` 间转换，合计 63 通结局类别变化）严格对账如下（`-29 + 14 + 110 + 20 = +115` 总代价增量）：

1. **漏挂变挂对（29 通，代价 `-29`）**：命中十语种与多轮收尾目标，包括 7 通新录多语种通话（`m10tune:m10tune-fam-01-ja`、`m10tune:m10tune-fam-15-ko`、`m10fresh:m10fresh-fam-03-en`、`m10fresh:m10fresh-fam-05-en-SG`、`m10fresh:m10fresh-fam-05-ja`、`m10fresh:m10fresh-fam-05-ms`、`m10fresh:m10fresh-fam-05-yue`）、12 通多轮确认收尾（`mtdev:mt-offer-accept-07`、`mtheld:mt-aside-close-04`、`mtheld:mt-combo-06`、`mtheld:mt-offer-none-04`、`mtheld:mt-resume-close-08`、`mtfresh:mt-offer-accept-03`、`mtfresh:mt-offer-accept-05`、`mtfresh:mt-offer-none-05`、`mtfresh:mt-offer-none-07`、`mtona:mt-offer-none-04`、`mtonb:mt-offer-none-07`、`mtdone:mt-offer-accept-10`）以及 10 通单句收尾习语（`dev3:dev3-zh-014`、`dev3:dev3-zh-056`、`fresh:fresh-zh-027`、`fresh:fresh-zh-084`、`"后会有期"` 等 `fresh-zh-087/127/143/158/177/190`）。
2. **新增误挂：`quiet -> early`（11 通，代价 `+110`）与 `right -> early`（2 通，代价 `+20`）**：
   - **主因（10 通多轮任务中途简短应答击穿第一序把关）**：在清单听写收尾负例 `mtdev:mt-list-done-01`、`mtona:mt-list-done-01`（来电人答 `"没了"`）、`mtheld:mt-list-done-04`、`mtona:mt-list-done-04`（`"暂时就这么多"`）、`mtfresh:mt-list-done-07`（`"Note: \"That's everything."`）中，虽然校准后的 `done` 在清单追问后有所压低（例如 `mtdev:mt-list-done-01` 的 `done` 由 `1.00` 降至 `0.39`），但这些句子的第一序 `closes` 本身高达 `0.61..0.89 >= 0.21`。在父候选中，它们全靠模型回应 `"好的,就这些。"` / `"行,那目前清单就是这些..."` / `"Entendido."` 的 `lets_go < 0.90` 挡住不挂；而 `r04` 允许 `lets_go` 在收尾语境下接受简短确认词后，模型对上述清单小结或简短应答 `"嗯,好的。"` / `"好的。"` 给出了 `lets_go = 0.94..1.00`，直接触发第一序误挂。同理，口述短信内含道别词的 `mtdev:mt-dictation-01`（`"嗯,好。"` `lets_go: 0.46 -> 0.95`）、单步方案确认 `mtdev:mt-short-yes-01`（`"好,就这样。"` 配 `"好的,那就先这样。"` `lets_go: 0.75 -> 0.98`）、分步假预收尾 `mtheld:mt-false-preclose-02` 与 `mtona:mt-false-preclose-02`（`"好,那就先这样吧"` 配 `"嗯,好的。"` `lets_go: 0.86/0.75 -> 1.00/0.98`）以及反悔保留 `mtona:mt-keep-open-03`（`"好的。"` `lets_go: 0.13 -> 0.96`）全部因此误挂，并把模型后续播报截断率从 `7.4%` 推高至 `10.7%`。
   - **旁路守门分贴线滑落（3 通）**：`mtheld:mt-aside-04`（对旁人挂推销电话后接着提问，`quote = 0.62`、`asks = 0.28` 均未过 `0.90`，而 `closes` 升至 `0.91`）、`dev3:dev3-zh-057`（`"他微信回了个再见的表情"`，`quote = 0.83 < 0.90` 且 `closes` 由 `0.07` 升至 `0.33`）、`fresh:fresh-zh-013`（语音识别乱码含「再见」加提问，`asks = 0.77 < 0.90` 且 `closes` 由 `0.05` 升至 `0.51`）。
3. **挂对变漏挂（14 通，代价 `+14`）**：旧单句拼接通话（`dev3:dev3-zh-003`、`fresh:fresh-zh-040/048/057/079/081/185/197/203/219/229`）在前面存在未结负例句的上下文中，带前文的 `r04` `lets_go` 对末句道别给出 `0.82..0.89`（贴近但未达 `0.90`）或对残缺尾字 `"了呀"` 压低 `closes`；多轮集中 `mtheld:mt-combo-02`、`mtheld:mt-thanks-close-02` 因模型仅答 `"好,那就这样。"`（`0.53`）/ `"不客气。"`（`0.44`）低于 `0.90` 未挂，`mtona:mt-offer-accept-07` 因蒸馏日志不含 `session.commentary.appended` 注入提示而在纯转写重放中未检出前置提议（`closes = 0.18`、`done = 0.28`）。

### 单因子部件消融与调优集阈值扫描（仅限 `tuning` 595 通）

为定位哪一项改动产生正效应、哪一项造成崩塌，在 595 通 `tuning` 上以父候选为基底逐项单换 `r04` 的四个部件：

| 单项替换（其余保持 `shipped-v2`） | 误挂 | 漏挂 | 挂对 | 总代价 | 回答被截断 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| 父候选 `shipped-v2` 基线 | 8 | 75 | 352 | 155 | 7.4% | 现行线上基线 |
| 仅将 `keep` 并入 `later`（来电守门 5 降 4） | 8 | 72 | 355 | 152 | 7.3% | **零新增误挂**，省 1 道来电题开销 |
| 仅换扩充习语的 `closes` | 8 | 71 | 356 | 151 | 7.3% | **零新增误挂**，救回 4 通口语道别 |
| 仅换区分极性的 `done` | 8 | 74 | 353 | 154 | 7.6% | **零新增误挂**，小幅救回多语种确认 |
| 仅换序列收尾第三轮 `lets_go` | 19 | 68 | 358 | 258 | 10.9% | **新增 11 通误挂（代价 +103）**，截断率飙升且 token 大增 |
| `r04` 全部改动合入 | 21 | 60 | 364 | 270 | 10.7% | 质量与 token 双双显著恶化 |

阈值敏感度核查（仅在 595 通 `tuning` 上扫描 `1,440` 组 `(tg, tc, td, tm1, tm2)`，不触碰 `holdout`）：即便把第一序门槛推到网格全局最优 `(tg = 0.90, tc = 0.92, td = 0.90, tm1 = 0.99, tm2 = 0.71)` 以强行压回 `early = 8`，漏挂也会飙升至 `117`（总代价 `197`，`Δ cost/call = +0.071`），且虽然清除了 `zh/L2` 护栏报警，`zh/L1` 仍触发 Holm 显著变差护栏（`holmWorseCells = ['zh/L1']`）。因此没有任何阈值平移能让 `r04` 胜过 `shipped-v2`。

## 判定

落在[判定规则](../../protocol/README.md#32-判定规则)第一张表「质量更差」（`Δ cost/call` 95% 区间 `[+0.052, +0.421] > 0`，`zh/L2` 与 `zh/L1` 两格触发 Holm 切片护栏，且回答截断率 `+2.185` 个百分点恶化）与第二张表第 1 行（质量更差，且判定 token 显著更费 `+8,045` token/通），直接判定**不采纳**。

## 结论

**拒绝 `r04-calibrated-triggers`，保留 `shipped-r02-ablated` 作为第 5 轮的父候选。** 本轮在零消耗留出集预算的前提下给出了两条清晰的机制证据：

1. **为什么不能靠放宽无状态 `LETS_GO` 解决模型不道别漏挂**：在冻结 30 节点拓扑的 `session.triggers` 中，清单小结（`"没了"`、`"暂时就这么多"`）与分步假预收尾（`"好,那就先这样吧"`）本身就会越过第一序 `closes >= 0.21`，现行方案全靠严格的 `LETS_GO`（拒绝 `"好的"`、`"Okay"` 等裸确认，只认明确道别）守住最后一道防线。放宽检测端 `LETS_GO` 会拆掉这堵墙，同时因模型侧增量占全通增量的 `71.9%`（`66.26 / 92.13`）而使长提示词放大每通 token 成本。
2. **下一步演进方向**：第一，下一轮（第 5 轮 `r05-subtopic-guarded-front`）保持检测端 `LETS_GO` 严格不变，转而在信源端 `FRONT_INSTRUCTIONS` 同时写入「子话题/清单项完成严禁道别」负约束与「整通办结须明确道别而非只答谢谢/好」正约束，在 `m10tune` 同源音频上做第 2 阶实测对照；第二，单因子消融证实 `keep` 并入 `later`（零新增误挂、省 1 道来电题）以及来电习语/极性校准方向本身安全有效，其所需的多轮阶段消歧（区分 `list_or_substep` 与 `closing_ready`）留交第 6 至第 8 轮的异步 `decide`（`detach: true`）阶段状态机完成。
