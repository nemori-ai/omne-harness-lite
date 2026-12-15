# 冻结语音模型下的委托与挂断多目标帕累托联合优化：开场上下文去噪、逐轮独立契约与欲挂又止对抗评测

## 摘要

在全双工实时语音智能体中，「何时把用户请求委托给后台工作会话（`live-delegation`）」与「何时判定整通电话收尾并挂断（`live-hangup`）」共享同一份开场上下文、同一条流式语音转写时间轴与同一张 `LIVE_GRAPH` 环图。单课题各自调到高位后，在跨课题边界上暴露出三类耦合失真：（1）28.5 KB 完整产品开场中包含约 19.1 KB 纯面向后台多轮工具循环的指令噪音，既拖慢前台委托决策时延，又稀释收尾单句约束导致模型把道别拆成两句而被切尾音（`replyCut` `23.3%`）；（2）用户本来打算挂断却同句转折或在静默窗内临时追加新需求（跳出收尾 / doorknob reversal）时，要求同时实现 **0 误挂** 与 **当轮即时委托**；（3）外部自动语音系统单向播报办结收线时，模型受安全说明牵引做防诈长篇劝阻而非简短道别，造成 `25%` 外部语音漏挂。

本文首先构建了 **180 通十语种非平行高难与欲挂又止双标签对抗集**（`j10tune`、`j10hold`、`j10fresh` 各 60 通，180 个独立家族，经五模型测验组客观定级新增 **24 通 `L3` 难题**），建立双课题联合聚类自助法帕累托裁决器，并在 `$300.00` 硬预算上限内执行 **5 轮正式联合爬山（全周期实付 `$194.12`）**：

1. **调优集双课题同步帕累托突破（胜出定稿 `jr05-per-turn-independence-and-reversal-routing`）**：在 3,237 轮 `live-delegation` 调优集上，委托准确率由 `91.57%` 升至 **`93.95%`**（`d'` `2.64 → 3.00`，`pass^3` `76.1% → 79.8%`，委托时延 p50 `1375 → 1219 ms`、p90 `2519 → 1859 ms`，27 格 Holm 切片护栏全过）；在 120 通完整开场 `live-hangup` 配对集（`m10tune + j10tune`）上，总代价由 `115` 降至 **`100`**（50 通正例 **`0` 漏挂**，外部自动语音错误率 `12.5% → 0.0%`，欲挂又止委托召回 **`100.0%`**）。
2. **预登记未拆封三套独立集一次性终验**：在 `live-delegation` `holdout`（第 2/5 次拆封，1,176 轮）上准确率由 `r03` 的 `88.18%`（初始锚点 `70.83%`）跃升至 **`93.79%`**（中位委托时延 `1920 → 1132 ms`，均值 `-1,098 ms`）；在全新未拆封 `j10hold`（1/5，60 通）上挂断代价显著下降 `92 → 90`（`adopt-better`，`0` 漏挂，尾音截断 `22.2% → 5%`）；在只读一次 `j10fresh`（1/1，60 通）上召回率由 `65% → 90%`、漏挂 `7 → 2`、尾音截断 `23.1% → 5.6%`，但因 1 通双侧道别后静默窗抢救（`jfresh-158-ko`）受上游流式 ASR 首字延迟抖动多计 `+10` 惩罚分使 120 通合计 10:1 加权代价为 `189 → 192`（原始总错数显著减少 `27 → 21`，欲挂又止同句 `0` 误挂、委托召回 **`100.0%`**），按协议 3.2 严格判为 **`keep-current-inconclusive`** 并交负责人裁定采纳或留现行。

![双课题五轮联合爬山与未拆封终验趋势图](../../rounds/joint-trend.svg)

## 1. 数据集扩建与物理时序发现（180 通十语种 `j10` 对抗集）

按协议将已读 `1/1` 的 `m10fresh2`（60 通）降入 `live-hangup` 调优池，并以固定随机种子 `20261215` 构建三套零家族重叠、零跨切片 4-gram 近重复（阈值 `< 0.45`）的十语种多轮对抗集（`j10tune` 60 通、`j10hold` 60 通、`j10fresh` 60 通，共 450 条话语，覆盖 `zh, en, fr, ru, ar, ja, ko, yue, ms, en-SG`）：

- **欲挂又止·同句回马枪追加需求（Slot 0，每套 10 通，双侧标注 `hangup=neg/hard` + `delegation=required`）**：来电人明确说出告别或结束语后同句突转提出新后台任务（借自 Button 1987 *Moving out of Closings* 的 *drastic movement* 分类）。
- **欲挂又止·双侧道别后静默窗抢救追加需求（Slot 1，每套 10 通，双侧标注）**：来电人道别、助手回应道别后约 `0.7..1.4s` 内来电人突然开口抢救（*"等等先别挂！顺便帮我…"*）。**关键物理发现**：实测 OpenAI `gpt-live-1.1` 上游流式语音识别首字转写增量（`session.input_transcript.delta`）相对真实音频帧起点存在 **`1,190..2,392 ms`（均值 `1,622 ms`）的固定管线滞后**，而旁路协议下发空白期无独立 VAD `speech_started` 事件，揭示了任何 `1.6s` 量级低时延静默钟在无上游声学起始事件时的理论物理边界。
- **高难外部自动语音与多步等待陷阱（Slots 2..5，每套 40 通）**：含旁人道别插话、微小结假收尾、地道方言极简收尾、外部自动语音单向完结收线与多阶段保持在线陷阱。经五模型测验组 `panel-v1-2026-12-10` 定级，`j10tune + j10hold` 新增 **24 通 `L3` 难题**，使全库 `L3` 存量由 39 通扩充至 **63 通**。

## 2. 五轮联合爬山演进与严守护栏取舍

| 候选标识 | 轮次 | `live-delegation` 调优准确率 | 委托时延 p50 / p90 | `live-hangup` 调优 / 配对表现 | 本轮实付 | 协议判定 |
| --- | --- | --- | --- | --- | --- | --- |
| `jr01-ratification-envelope` | 第 1 轮 | Tier-0 不涉委托 | — | 715通代价 228 (E=17, M=58, cut=7.6%) | $0.00 | **淘汰 ⊗**（`keep-current-equivalent`） |
| `jr02-coupled-drain-and-ratification` | 第 2 轮 | Tier-0 不涉委托 | — | 715通代价 221 (E=16, M=61, cut=6.7%) | $0.00 | **淘汰 ⊗**（`keep-current-equivalent`） |
| `jr03-denoised-subcmd-and-reversal-contract` | 第 3 轮 | 92.83% | 1184 / 1983 ms | 120通代价 101 (E=10, M=1, cut=8.2%) | $50.73 | **淘汰 ⊗**（`reject-joint-worse`） |
| `jr04-structured-headers-and-symmetry` | 第 4 轮 | 93.42% | 1322 / 2154 ms | 120通代价 100 (E=10, M=0, cut=12%) | $50.79 | **淘汰 ⊗**（`reject-joint-worse`） |
| `jr05-per-turn-independence-and-reversal-routing` | 第 5 轮 | 93.95% | 1219 / 1859 ms | 120通代价 100 (E=10, M=0, cut=18%) | $50.52 | **采纳 ★**（`adopt-joint-better`） |

### 逐轮核心机理与消融证据
1. **第 1 轮（`jr01`）与第 2 轮（`jr02`）证伪纯事后时钟/阈值修补**：`jr01` 放宽 `hangNow >= 0.98` 核准线虽救回 `m10fresh2` 3 通外部语音漏挂，但被单字应答 `"行"`（`mtfresh:mt-offer-accept-06`）触发 1 通 10 倍代价误挂抵消（`223 → 228`）；`jr02` 跳出现行单边静默钟，耦合 `1440/1690 ms` 来电静默 + `350 ms` 模型反腰斩排空 + `>=12` 字实质收尾门控，消除了新增误挂并把 `j10tune` `replyCut` 从 `20.0%` 压至 `6.7%`、中位 `deadAir` 压至 `2656 ms`，但在 715 通全集上均值改善落在 TOST 等价带内，证明必须在**开场生成源头**联合消解角色干扰。
2. **第 3 轮（`jr03`）与第 4 轮（`jr04`）的突破与 `fr×L1` 护栏诚实淘汰**：在 `prepareOpening` 中实施通用角色去噪 `openingDefinitionSections`（剥离 10 个纯后台工具循环教案段，使 `coding` 开场从 `28,512` 字符降至 `9,447` 字符 = `-66.9%`，派出的后台 worker 会话仍完整保留 100% 指令），`jr03` 与 `jr04` 连续刷新全局委托最高准确率（`92.83%`、`93.42%`）并使 120 通挂断配对代价从 `115` 降至 `101 / 100`、`deadAir` 缩短 `-293 / -320 ms`；然而两轮均将半途续话规则（*"adds or changes a request — emit a delegation immediately"*）放在 `When to delegate` 段内，诱发法语次轮切题（`t089.fr#2`、`t101.fr#2`、`t134.fr#2`）残留委托惯性，在 `r03` 近乎满分的 `fr×L1` 切片上触发 Holm 护栏，严格按协议记 `adopted: false`。
3. **第 5 轮（`jr05`）因果归位与全切片收敛**：将半途反悔续话归位到 `ending the call` 收尾段（明确「通话未结束、不说道别词，按上文规则独立处置该轮」），显式声明**逐轮独立判断**（前轮委托后遇到简单算术或过去定论事实照常直答）与**多文件改动背景通知下的未指名指代追问**，一举通过全部 Holm 切片护栏并锁定双课题帕累托胜出。

## 3. 全周期 API 成本分类总账（硬上限 `$300.00`）

| 账目编号 | 实付美元（USD） | 明细说明 |
| --- | --- | --- |
| `slice01-corpus-generation-gpt54` | $1.0100 | 180-call 10-lang non-parallel corpus generation (58k in / 86k out) |
| `slice01-j10tune-live-tts-decisions` | $4.8230 | j10tune 60 calls (3805s live + 13.9M luna trigger tokens + 21.7k TTS chars) |
| `slice01-j10hold-live-tts-decisions` | $4.8274 | j10hold 60 calls sealed recording (3802s live + 13.9M luna trigger tokens + 22.3k TTS chars) |
| `slice01-j10fresh-tts-prewarm` | $0.2521 | j10fresh 60 calls PCM audio prewarm (0 live calls opened) |
| `slice01-j10-exchange-side-layer` | $0.0437 | 330 reachable exchange-judge pairs on gpt-6-luna |
| `slice01-5model-difficulty-panel` | $1.8656 | 5-model difficulty panel (anchor + v3) across 120 new calls |
| `jr03-delegation-1617-live` | $43.9083 | jr03 1,617 tuning calls (52690s, 0 errors, sha256=08839abc16fbcd78) |
| `jr03-hangup-120-live` | $4.8833 | jr03 120 paired hangup calls (60 m10tune + 60 j10tune) |
| `jr03-hangup-120-decisions` | $1.9394 | jr03 gpt-6-luna stream triggers + 256 exchange-judge pairs |
| `jr04-delegation-1617-live` | $43.9642 | jr04 1,617 tuning calls (52757s, 0 errors, sha256=4c91687e6ca5fb56) |
| `jr04-hangup-120-live` | $4.8808 | jr04 120 paired hangup calls (60 m10tune + 60 j10tune) |
| `jr04-hangup-120-decisions` | $1.9442 | jr04 gpt-6-luna stream triggers + 248 exchange-judge pairs |
| `jr05-delegation-1617-live` | $43.6508 | jr05 1,617 tuning calls (52381s, 0 errors, sha256=c3afbf20ba8dcb2f) |
| `jr05-hangup-120-live` | $4.9117 | jr05 120 paired hangup calls (60 m10tune + 60 j10tune) |
| `jr05-hangup-120-decisions` | $1.9619 | jr05 gpt-6-luna stream triggers + 293 exchange-judge pairs |
| `confirm-delegation-holdout-525-live` | $15.1892 | unsealed holdout look 2/5 (525 calls, 0 errors, sha256=5a2406e81a281e7e) |
| `confirm-hangup-j10hold-j10fresh-180-live` | $9.1967 | unsealed j10hold (60 jr05) + j10fresh (60 r03 + 60 jr05) live calls |
| `confirm-hangup-decisions` | $3.9991 | gpt-6-luna stream triggers + exchange-judge pairs across unsealed sets |
| `confirm-j10fresh-5model-difficulty-panel` | $0.8644 | 5-model difficulty panel (anchor + v3) on newly unsealed j10fresh 60 calls |
| **合计** | **$194.1158** | **剩余预算 $105.8842（严格守住 <= $300.00 硬约束）** |

## 4. 一键重生成与字节核验

```sh
node .meta_harness/optimization/live-delegation/bench/joint/build-joint-report.mjs --check
node .meta_harness/optimization/live-delegation/bench/joint/verify-ledger.mjs --confirm
```
