# live 挂断：轮次台账

**一轮一份文件**，文件名写 `<日期>-<谁>-<短名>.md`，例如 `2026-12-11-alice-clock-1750.md`。多人并行做实验时各写各的文件，合并分支不撞车。

## 一轮台账要写清什么

| 节 | 写什么 |
| --- | --- |
| 父候选 | 从哪一版改出来的（锚点，或台账里的哪一轮定稿） |
| 假设 | 想修哪类错，从哪几通错例看出来的（写清通话编号），查了哪些外部资料（对应 [sources.md](../sources.md) 编号） |
| 候选 | 具体改了什么，代码放在 `bench/candidates/<短名>.mjs` |
| 预先写定 | 跑之前定死：跟谁比、`ε` 取多少、看哪些切片。动用留出集或新鲜集前先写进 [prereg/](../prereg/) 并在路线图卡留评论记录时刻 |
| 结果 | `node bench/compare.mjs bench/candidates/<短名>.mjs --epsilon <ε> --json rounds/<本文件名>.json` 的实测输出，四类读数全报 |
| 判定 | 落在[判定规则](../../protocol/README.md#32-判定规则)哪一格：质量变差直接淘汰，质量相当且更省直接采纳，质量更好但更费或一省一费交负责人拍板 |
| 结论 | 采不采纳、为什么、下一轮往哪走 |

没过关的尝试也一轮不落记下来。跑失败的样本按事先定好的规则计分，不私自剔除。

## 当前切片额度状态

- **调优池 `tuning`（715 通）**：含原 595 通调优池、按协议降入调优池的 `m10fresh2` 60 通，以及双课题联合新建的十语种高难与欲挂又止双标签集 `j10tune` 60 通。
- **退役留出集 `m10hold`（60 通）**：已用满 **5/5 次**查看额度退役归 `retired_holdout`。
- **新留出集 `j10hold`（60 通）**：已完成 **1/5 次**查看（2026-12-15 双课题联合胜出候选 `jr05` 预登记终验：代价 `92 → 90`，`0` 漏挂，`replyCut` `22.2% → 5.0%`）。
- **新分布外新鲜集 `j10fresh`（60 通）**：已完成 **1/1 次**只读终验（召回 `65% → 90%`，原始错 `16 → 12`，`replyCut` `23.1% → 5.6%`，详见 `live-delegation` 联合台账与论文）。

## 已完成的轮次与终验记录

全局十六轮全历史指标趋势图（含 #2163 前八轮与 #2222 后八轮）见 [trend.svg](trend.svg)（由 `node bench/build-trend-svg.mjs` 生成）。

- **初始锚点（卡 #2163）**：[2163.md](2163.md)（原始结果在 [2163/](2163/)），十语种体系下的锚点基准读数见 [anchor-readings.json](anchor-readings.json)。
- **首程（第 1 至第 3 轮 + 首份新鲜集终验，PR #2246）**：
  - [第 1 轮 `r01-syntax-silence`](2026-12-10-panqiwei-r01-syntax-silence.md)：按句末标点分 `1.6 / 1.85` 秒两档静默钟（顺带测伪过滤纯标点增量），零退化省时采纳。
  - [第 2 轮 `r02-two-order-automaton`](2026-12-10-panqiwei-r02-two-order-automaton.md)：双序收尾交换（同场测伪合并守门题 `r02a`），代价显著下降。
  - [第 3 轮 `r03-eager-front-ab`](2026-12-10-panqiwei-r03-eager-front-ab.md)：60 通同剧本重录催模型积极道别，因分步假收尾误挂被否证。
  - [首份新鲜集终验 `m10fresh`](2026-12-10-panqiwei-fresh-confirmation.md)：消融定稿 `shipped-r02-ablated` 只读一次过关（汇总读数 [shipped-readings.json](shipped-readings.json)，消融 [ablation-v2.json](ablation-v2.json)）。
- **第二程（第 4 至第 8 轮 + 新场景集 `m10fresh2` 终验）**：
  - [第 4 轮 `r04-calibrated-triggers`](2026-12-10-panqiwei-r04-calibrated-triggers.md)：单句流式硬放宽 `lets_go`，救漏挂同时引爆清单子步误挂（代价 `155 -> 270`），否证淘汰，单因素消融确认 `keep` 可安全剥离。
  - [第 5 轮 `r05-subtopic-guarded-front`](2026-12-10-panqiwei-r05-subtopic-guarded-front.md)：60 通同剧本重录加防子话题负面提示词，跨语种采样波动撞上护栏（代价 `2 -> 3`），否证淘汰，确认单靠无状态流式触发已达天花板。
  - [第 6 轮 `r06-async-phase-tracker`](2026-12-10-panqiwei-r06-async-phase-tracker.md)：助手轮次落定调 `decide` 追踪四态阶段，零误挂救回 6 通（代价 `155 -> 149`），同时量出 95% token 耗在逐增量流式重复问上。
  - [第 7 轮 `r07-parallel-silence-judge`](2026-12-10-panqiwei-r07-parallel-silence-judge.md)：趁来电静默期并发调 `decide` 合看上文做双向否决与放行，调优池总代价从 `155` 直降到 `106`（`-31.6%`）。
  - [第 8 轮 `r08-frugal-hybrid-state-machine`](2026-12-10-panqiwei-r08-frugal-hybrid-state-machine.md)：测伪无守门 `1+1` 粗筛 `r08a`（代价 `172`），确认删 `quote` 与 `keep` 的 `5+1` 流式减题净省 `7.8k` token/通（代价 `105`）。留出集第 5/5 次核验拦下 `1.44 / 1.69` 秒缩钟的尾音截断退步，消融恢复 `1.6 / 1.85` 秒锁定 `shipped-r08-ablated`。
  - [第二批全新场景集终验 `m10fresh2`](2026-12-10-panqiwei-m10fresh2-confirmation.md)：60 个全新领域只测一次，总代价 `5 -> 3`（`-40%`，真人 40 通 0 错），每通省 `26.0k` token（`-19.5%`），正式采纳（汇总读数 [shipped-v3-readings.json](shipped-v3-readings.json)，全切片消融 [ablation-v3.json](ablation-v3.json)）。
- **第三程（双课题联合第 1 至第 5 轮 `jr01..jr05` + `j10hold` 1/5 & `j10fresh` 1/1 终验，卡 #2328 / #2222）**：
  - [双课题联合五轮爬山与 `jr05` 终验采纳记录](2026-12-15-panqiwei-joint-jr05-adoption.md)：扩建 180 通十语种高难与欲挂又止对抗集（全库达 1,015 通，新增 40 通 `L3` 难题），离线证伪纯事后微调 `jr01/jr02`，联合开场去噪（`-66.9%`）、单句道别/半途反悔契约与首轮小节否决门 `0.70` 锁定 `jr05`（120 通调优配对代价 `115 → 100`、0 漏挂、死寂 `-343.8 ms`；未拆封 120 通漏挂 `9 → 2`、原始错 `27 → 21`、`replyCut` `22.6% → 5.3%`、同句反悔 0 误挂 + 100% 委托召回），经负责人方案 A 拍板正式采纳进生产代码（趋势图见 [joint-trend.svg](joint-trend.svg)）。
- **复评（卡 #2794）**：[环图多了转话这一步之后](2026-12-28-panqiwei-front-replay.md)：产品环图离线重放 1,015 通，结局逐通不变；转话每批耗时 150 毫秒以内也一样。

返回 [课题入口](../README.md)。
