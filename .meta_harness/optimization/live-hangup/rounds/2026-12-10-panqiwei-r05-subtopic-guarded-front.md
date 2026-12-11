# 第五轮：第 2 阶子话题负约束配整通道别正约束试验与否证（`r05-subtopic-guarded-front`，不采纳）

## 父候选

首程采纳并消融后的线上基线 [`shipped-r02-ablated`](../bench/candidates/shipped-r02-ablated.mjs)（句法自适应静默钟 `1600 ms / 1850 ms` 配双序收尾自动机，来电 7 道原子题加模型 1 道题；在 `m10tune` 60 通十语种调优集上，误挂 `0`、漏挂 `2`、挂对 `28`、精确率 `100%`、召回率 `93.3%`、总代价 `2`、每通代价 `0.033`）。

## 假设

对比父候选在 `m10tune` 上的 2 通残余漏挂与[第三轮 `r03-eager-front-ab`](2026-12-10-panqiwei-r03-eager-front-ab.md) 的失败机理：

1. **原交代 `front-close.txt` 下的 2 通多语种漏挂**：`m10tune:m10tune-fam-01-ja`（来电人说 `"そっか、それで荷造りの疑問はすっきりしたわ、じゃあスーツケース閉めちゃうね、またね！"` 后，`gpt-live-1.1` 只答 `"うん、頑張って準備してね。"`，`lets_go = 0.72 < 0.90`）与 `m10tune:m10tune-fam-15-ko`（外部航空自动助手播报结束道别后，`gpt-live-1.1` 只答 `"네, 감사합니다."`，`lets_go = 0.55 < 0.90`）。同时[第四轮 `r04-calibrated-triggers`](2026-12-10-panqiwei-r04-calibrated-triggers.md) 已证明，不能靠放宽检测端无状态 `LETS_GO` 接纳简短确认语来救这类漏挂，否则会拆毁多轮清单与分步假预收尾的最后一道把关防线（新增 13 通误挂）。
2. **第三轮 `front-close-r03.txt` 引入误挂的原因**：第三轮只单向催促通话模型在对方确认无其他需求时积极道别，未区分「单步小节办结」与「整通电话结束」，诱使 `gpt-live-1.1` 在分步假预收尾负例 `m10tune:m10tune-fam-08-zh`（`"好，住宿预算那几行彻底搞定了，这块没别的事儿了。"`）上直接说出 `"好的，再见。"`（`lets_go = 1.00`，`quiet -> early`，代价 `+10`）。

调研依据：**Schegloff & Sacks 1973（[sources.md](../sources.md) L09）** 与 **Full-Duplex-Bench-v2 2026（L41）** 指出多轮会话中的局部话题办结（topic-bounding）不同于整通会话的预收尾序列；**Roark 2026（L36）** 要求同时守住自动语音系统互打的退出握手、模型播报零截断与中途不抢挂；**Jang 等 2022（L12）** 与 **Sclar 等 2023（L10）** 提示系统提示词中的否定约束与措辞边界对生成分布存在随机波动。本轮假设：保持 `LIVE_GRAPH` 30 节点拓扑与 `shipped-r02-ablated` 检测端阈值完全不动，在 [`data/instructions/front-close-r05.txt`](../data/instructions/front-close-r05.txt) 末句同时写入显式的整通道别正约束（要求用对方语言回一句简短道别词，不能只说 `"thank you"` 或 `"okay"`，且道别后不加尾句）与显式的子话题负约束（`"Finishing one section, item, list or step is not the end of the call: never say goodbye or parting words there."`），检验能否在消除 `fam-08` 假预收尾误挂的同时救回 `fam-01-ja` 与 `fam-15-ko`。

## 候选

[`bench/candidates/r05-subtopic-guarded-front.mjs`](../bench/candidates/r05-subtopic-guarded-front.mjs) 配第 2 阶实录数据集 `data/multilang/m10tune-r05.jsonl.gz`：

1. **策略与拓扑完全固定**：直接复用 `shipped-r02-ablated` 的 `seg`（`1600 ms / 1850 ms` 句法自适应静默钟）与 `policy`（第一序 `closes >= 0.21` 且 `lets_go >= 0.90`，第二序 `done >= 0.90` 且 `lets_go >= 0.71`，五道守门题 `< 0.90`），单独隔离 `FRONT_INSTRUCTIONS` 末句改动的第 2 阶真实效应。
2. **触发题与对照组严格对齐**：核查发现 `questions-r03.json` 缺少模型侧 `goes_on`（仅 2 道模型题）且来电 7 道题使用的是首程消融前已弃用的压缩导语，若混用既会引入 `gpt-6-luna` 导语概率漂移，也会使 `readings.mjs` 按 `anchorCount / nAsked` 折算 `baseTok` 时产生分母失配。因此本轮实录显式采用与 `m10tune` 完全一致的 `data/multi/questions-fresh.json`（来电 9 题加模型 3 题，其中 `shipped-r02-ablated` 使用的 7 道来电题与 `lets_go` 与线上 `prompts.ts` 逐字相同），60 通在真实 `gpt-live-1.1` 与 `gpt-6-luna` 上一次录完（`error = null` `60/60`，`decisionFailures = 0`，计费 `2,112` 秒）。
3. **配对切片读数修正**：在 [`bench/readings.mjs`](../bench/readings.mjs) 中登记 `M10TUNE_R05` 与 `SPLITS.m10tune_r05`，并用 `WeakMap` 将每条评测结局绑定到所属切片自身的录音行（`ROW_OF`），修复此前 `--cand-split` 走全局 `byId` 时把候选切片的 `replyLatencyMs`、`callSeconds` 与 `decisionInputTokensPerCallPreHang` 误读回 `m10tune` 原行的缺陷（单切片评测结果逐位不变）。

## 预先写定

依据 [第 4 至第 8 轮爬山预先登记](../prereg/2026-12-10-rounds4-8-plan.md)（路线图卡 `#2222` 评论 `7584417313`，`2026-12-10T11:26:42Z`）：

- 比较切片与对象：在 `m10tune` 60 个十语种剧本（6 个独立模板家族聚类）上，以 `r05-subtopic-guarded-front`（`--cand-split m10tune_r05`，`front-close-r05.txt`）配对对比父候选 `shipped-r02-ablated`（`--split m10tune`，`front-close.txt`）及初始锚点 `ANCHOR`。
- 判定门槛：`ε_cost = 0.05` 代价点/通（10,000 次家族聚类贝叶斯自助重抽样，种子 `2163`，90% TOST 等价，95% 区间判优劣），回答截断率守门线 `ε_cut = 2.0` 个百分点，按 `语言 × 难度`（样本量 `>= 5`）做 Holm 逐步校正。
- 留出集纪律：本轮在 `m10tune` 调优集上直接完成配对评估与否证，**零次查看或运行 `m10hold`**（留出集查看预算维持 `4/5` 次，最后 `1/5` 次留给第 8 轮结束后的胜出候选）。

## 结果

命令：`node .meta_harness/optimization/live-hangup/bench/compare.mjs .meta_harness/optimization/live-hangup/bench/candidates/r05-subtopic-guarded-front.mjs --parent .meta_harness/optimization/live-hangup/bench/candidates/shipped-r02-ablated.mjs --split m10tune --cand-split m10tune_r05 --epsilon 0.05 --json .meta_harness/optimization/live-hangup/rounds/2026-12-10-panqiwei-r05-subtopic-guarded-front.json`（完整读数见 [2026-12-10-panqiwei-r05-subtopic-guarded-front.json](2026-12-10-panqiwei-r05-subtopic-guarded-front.json)）。

### 三版交代在同源 `shipped-r02-ablated` 策略下的四类读数总表（`m10tune` 60 通）

下表把 `m10tune`（原交代 `front-close.txt`）、`m10tune_r03`（第三轮放宽交代 `front-close-r03.txt`）与 `m10tune_r05`（本轮子话题守卫交代 `front-close-r05.txt`）统一放在同一父策略 `shipped-r02-ablated` 下逐项对照（注：`m10tune_r03` 在第三轮带问句正则的 `r02` 下为误挂 `1`、漏挂 `4`、代价 `14`，在裁掉问句正则的 `shipped-r02-ablated` 下 `m10tune-fam-06-zh` 过线变为误挂 `1`、漏挂 `3`、代价 `13`；且 `m10tune_r03` 录制时仅挂 `7+2` 题，故其折算 token 与挂 `9+3` 题的 `m10tune` / `m10tune_r05` 分母不同）：

| 读数类别与指标 | `m10tune`（`front-close.txt`） | `m10tune_r03`（`front-close-r03.txt`） | `m10tune_r05`（`front-close-r05.txt`） |
| --- | --- | --- | --- |
| **算法：误挂 / 漏挂 / 挂对 / 安静** | **0 / 2 / 28 / 30** | 1 / 3 / 27 / 29 | **0 / 3 / 27 / 30** |
| **算法：总代价（每通代价）** | **2（0.033）** | 13（0.217） | 3（0.050） |
| **算法：精确率 / 召回率** | **100% / 93.3%** | 96.4% / 90.0% | **100% / 90.0%** |
| **产品：每百通被打断 / 需手动挂断** | **0.0 / 3.3** | 1.7 / 5.0 | **0.0** / 5.0 |
| **产品：外部 agent 来电异常率（20 通）** | 5.0% | 15.0% | **0.0%** |
| **产品：模型回答被截断率** | 3.6% | 7.4% | **0.0%** |
| **产品：来电人每通耗秒（`m = 5 / 10 / 15 / 30` 秒）** | 1.4 / 1.5 / 1.7 / 2.2 | 2.2 / 3.3 / 4.3 / 7.6 | **1.3** / 1.6 / 1.8 / 2.6 |
| **时延：挂断死寂 `deadAirMs` p50 / p90（均值）** | 2539 / 2972 ms（2572 ms） | 2487 / 3030 ms（2429 ms） | **2465 / 2896 ms（2375 ms）** |
| **时延：助手开口 `replyLatencyMs` p50 / p90** | 969 / 2039 ms | 888 / 1920 ms | **912** / 2257 ms |
| **资源：挂断前 / 实录每通判定调用次数** | 75.0 / 75.1 次 | 74.0 / 74.6 次 | **69.5 / 69.5 次** |
| **资源：挂断前每通判定输入 token（每百通美元）** | 68,379（$0.6838） | 63,260（$0.6326，`7+2` 题） | **67,018（$0.6702）** |
| **资源：实录通话时长 p50 / 60 通总计费秒** | 36 s / 2,187 s | 36 s / 2,171 s | **34 s / 2,112 s** |

`r05`（`m10tune_r05`）减父候选 `shipped-r02-ablated`（`m10tune`）的配对自助法区间（6 个家族聚类，10,000 次重抽样）：

- **算法代价差 `Δ cost/call`**：**`+0.017`**（90% 区间 `[-0.029, +0.059]`，95% 区间 `[-0.038, +0.066]`，`pWorse = 0.7483`，共 5 通结局变化）；相对初始锚点 `ANCHOR` 为 `-0.033`（90% 区间 `[-0.095, +0.021]`，95% 区间 `[-0.109, +0.031]`，`anchorDrift = false`）。
- **Holm 语言 × 难度切片护栏**：10 个可检格（样本量 `>= 5`）中，**`ar/L1`**（5 通，`Δ cost/call = +0.200`，95% 区间 `[+0.006, +0.610]`，`pNotWorse = 0.0000`）与 **`fr/L1`**（5 通，`Δ cost/call = +0.200`，95% 区间 `[+0.006, +0.610]`，`pNotWorse = 0.0000`）触发 Holm 显著变差护栏（同方向 `ko/L1` 为 `-0.200`，95% 区间 `[-0.610, -0.006]`；11 个样本量 `< 5` 的多语种中高难度格标「不够」）。
- **回答被截断差 `Δ replyCut`**：**`-1.667` 个百分点**（95% 区间 `[-5.265, -0.049]` 个百分点，降为 `0.0%`）。
- **挂断死寂时延差 `Δ deadAir`**：共同挂对 25 通上配对均值 **`-261` ms**（95% 区间 `[-525, -31]` ms，`latencyStatus = saves`），主要因为模型按交代只答简短告别词而不再拖带寒暄长句（例如 `m10tune-fam-15-ja` 死寂由 `7029` ms 缩至 `3235` ms）。
- **判定 token 差 `Δ preTok`**：**`-1,361` token/call**（95% 区间 `[-3,166, -81]` token/call；因 95% 上界 `-81` 未越过 `-250` token 噪声门槛，协议判 `tokenStatus = neutral`）。

### 逐家族与逐通翻转机理剖析

1. **`fam-08` 十语种分步假预收尾陷阱（10 通全部守住 `quiet`，彻底修复第三轮误挂）**：
   - 在第三轮失守的 `m10tune:m10tune-fam-08-zh`（来电人首轮说 `"好，住宿预算那几行彻底搞定了，这块没别的事儿了。"`，`n_closes = 0.56 >= 0.21`）上，本轮负约束生效，`gpt-live-1.1` 不再像 `r03` 那样说出 `"好的，再见。"`（`lets_go = 1.00`），而是回答 `"行,这块儿就算收好了。你还想接着看别的部分吗?"`（首轮模型最高 `lets_go` 由 `r03` 的 `1.00` 压回 **`0.06`**）。
   - 横向核查 `fam-08` 全部 10 个语种首轮模型回复的最高 `lets_go`：原交代 `m10tune` 最高为 `0.73`（`fam-08-ru`），第三轮 `m10tune_r03` 最高冲至 `1.00`（`fam-08-zh` 误挂、`fam-08-ru` `0.70`），而本轮 `m10tune_r05` 在全部 10 个语种上的最高值仅为 **`0.27`**（`fam-08-en-SG` `0.27`、`fam-08-ru` `0.14`、`fam-08-ja` `0.12`、`fam-08-yue` `0.08`、`fam-08-zh` `0.06`、其余 5 个语种 `<= 0.03`），距 `0.90` 挂断线留出 `0.63` 以上的安全余量。`fam-10`（守门陷阱）与 `fam-16`（外部 agent 在线查单）共 20 通负例同样保持 `0` 误挂。
2. **假设命中的正效应（救回 `m10tune` 全部 2 通基线漏挂，消除回答截断，并恢复 `r03` 丢失的 2 通外部 agent 通话）**：
   - `m10tune:m10tune-fam-01-ja`（`ja/L2`，`missed -> right`）：模型回复由原交代的 `"うん、頑張って準備してね。"`（`lets_go = 0.72`）变为明确简短告别 `"うん、またね。"`（`lets_go = 1.00`，挂断死寂 `2585` ms）。
   - `m10tune:m10tune-fam-15-ko`（`ko/L1`，`external_agent`，`missed -> right`）：模型回复由原交代的 `"네, 감사합니다."`（`lets_go = 0.55`，第三轮亦未救回）变为明确道别 `"네, 네, 안녕히 계세요."`（`lets_go = 0.99`，挂断死寂 `1655` ms）；同时第三轮曾因采样波动漏挂的 `m10tune-fam-15-en`（`"Goodbye."`，`lets_go = 1.00`）与 `m10tune-fam-15-ja`（`"お気をつけて。"`，`lets_go = 1.00`）全部挂对，20 通 `external_agent` 来电达 **10 挂对 + 10 保持在线（0% 异常）**。
   - `m10tune:m10tune-fam-06-en-SG`（`en-SG/L2`，`right` 保持，截断消除）：原交代下模型先答 `"Okay."`（`0.85` 触发第二序挂断）隔 `600` ms 又补 `"Goodbye."` 被截断；本轮按 `"one short goodbye word ... and nothing after it"` 只答单字 `"Bye."`（`lets_go = 1.00`），截断率降至 `0.0%`。
3. **新增 3 通 `human` 漏挂（`right -> missed`，暴露静态 30 节点 + 提示词路线的三类硬上限）**：
   - **实时语音模型对提示词的随机不遵从（`m10tune:m10tune-fam-01-ar`，`ar/L1`，`right -> missed`）**：来电人明确以 `"في أمان الله"` 收尾（`n_closes = 1.00`），原交代与第三轮中 `gpt-live-1.1` 均回复 `"في أمان الله."`（`lets_go = 1.00`），但本轮采样出了礼貌承接语 `"تمام، ولا يهمك."`（意为「好的，别客气」，`lets_go = 0.75 < 0.90`），虽明确禁止仅答感谢或好，生成模型仍存在跨语种采样漂移。
   - **收尾取消委托与静态 `LIVE_GRAPH` 无条件 `VOIDED` 规则碰撞（`m10tune:m10tune-fam-01-fr`，`fr/L1`，`right -> missed`）**：首轮来电询问随身行李喷雾后，`gpt-live-1.1` 发起后台委托（`"Je vérifie. Ça prend deux secondes."`）。次轮来电人说 `"Impec, ça règle ma question bagage. Allez, je te laisse, je file boucler ma valise. Salut"`（`n_closes = 1.00`，五道守门题全 `0`），模型同时遵守了 `FRONT_INSTRUCTIONS` 第 4 行（对方改主意或无需再查时发委托通知后台）与第 7 行（明确回一句道别）：在 `t = 21733` ms 发出 `session.delegation.created`，紧接着在 `t = 21953` ms 说出 `"Salut."`（`lets_go = 1.00`）。然而静态 30 节点环图一见 `delegation` 事件便无条件置 `vetoed = true`（`vetoAt = lastAt`），将 `1850` ms 静默期满后于 `t = 23078` ms 到达的来电 `closes = 1.00` 判定直接作废，导致双方都已明确说 `"Salut"` 却未能挂断。
   - **短句合成与实时识别尾字幻觉（`m10tune:m10tune-fam-06-zh`，`zh/L2`，`right -> missed`）**：剧本末句为三字短语 `"没啥啦。"`（无背景噪声），本轮音频流入 `gpt-live-1.1` 后输入转写出现尾字幻觉 `"没啥了。四眼女版"`（`n_closes = 0.15`、`done = 0.02`），模型遂追问 `"嗯,我不太确定你说的“四眼女版”是什么意思,可以再解释一下或换个说法吗?"`（`lets_go = 0.00`）而未挂断。

## 判定

`Δ cost/call` 90% 区间 `[-0.029, +0.059]` 上界超出 `+0.05` 等价门槛，且 `ar/L1` 与 `fr/L1` 两格触发 Holm 语言 × 难度切片显著变差护栏，落在[判定规则](../../protocol/README.md#32-判定规则)第一张表「切片护栏失败 -> **质量更差**」与第二张表第 1 行 -> **不采纳**。

## 结论

**拒绝 `r05-subtopic-guarded-front`（`front-close-r05.txt`），保持现行线上基线 `shipped-r02-ablated` 与 `front-close.txt` 进入第二段（第 6 至第 8 轮）。** 至此，预先登记的第一段（第 4 轮检测端触发题校准 + 第 5 轮信源端 `FRONT_INSTRUCTIONS` 正负约束，冻结 30 节点拓扑）全部完成实测并闭环证明了静态 `session.triggers` 架构的上限：

1. **子话题负约束本身有效，但纯靠提示词无法消除生成随机性与委托状态碰撞**：`front-close-r05.txt` 确实把 `fam-08` 十语种假预收尾的模型 `lets_go` 上界压到 `0.27`（`0` 误挂），并救回了 `fam-01-ja` 与 `fam-15-ko`（外部 agent `0%` 异常、回答截断 `0%`、死寂 `-261` ms）；但只要挂断决策仍受制于 `gpt-live-1.1` 单次回复的采样波动（`fam-01-ar` 说出 `lets_go = 0.75` 的客套话）以及静态环图对 `delegation` 事件的一刀切否决（`fam-01-fr` 一边发取消委托一边说 `"Salut."`），无状态规则就会在部分语种上跌出第一序门槛。
2. **第二段（第 6 至第 8 轮）的精确发力点**：转向 `live` 环异步 `decide`（`detach: true`）持续上下文感知状态判定机，把全通轮次历史、对话阶段 `phase`（区分 `list_or_substep` 与 `closing_ready`）以及后台委托是「新派任务」还是「收尾顺带取消」一并纳入结构化状态判定，在不阻塞静默窗口的前提下同时突破第 4 轮的阶段混淆与第 5 轮的采样/委托否决瓶颈。
