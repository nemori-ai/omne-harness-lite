# 冻结语音模型下的委托与挂断多目标帕累托联合优化：开场上下文去噪、逐轮独立契约与欲挂又止对抗评测

## 摘要

在全双工实时语音智能体中，何时把用户请求交给后台工作会话（`live-delegation`）与何时判定整通电话收尾并挂断（`live-hangup`）共享同一份开场上下文、同一条流式语音转写时间轴与同一张 `LIVE_GRAPH` 30 节点环图。单课题各自调优后，在跨课题交界处暴露出三类耦合失真：（1）28.5 KB 完整产品开场包含约 19.1 KB 纯面向后台多轮工具循环的指令噪音，既拖慢前台委托首字决策时延，又稀释收尾单句约束导致模型把道别拆成两短句而被切尾音（`replyCut` `23.3%`）；（2）用户本来打算挂断却同句转折或在静默窗内临时追加新需求（跳出收尾 / doorknob reversal）时，要求同时做到 **0 误挂** 与 **当轮即时委托**；（3）外部自动语音系统单向播报办结收线时，模型受安全说明牵引输出长篇防诈劝阻而非简短道别，造成 `25%` 外部语音漏挂。

本文扩建了 **180 通十语种非平行高难与欲挂又止双标签对抗集**（`j10tune`、`j10hold`、`j10fresh` 各 60 通，180 个独立家族，五模型测验组客观定级新增 **40 通 `L3` 难题**），建立双课题联合聚类自助法帕累托裁决器，并在 `$300.00` 硬预算上限内完成 **5 轮正式联合爬山与 3 套未拆封集一次性终验（全周期实付 `$194.12`）**：

1. **调优集双课题同步帕累托突破（生产采纳定稿 `jr05-per-turn-independence-and-reversal-routing`）**：在 3,237 轮 `live-delegation` 调优集上，委托准确率由 `91.57%` 升至 **`93.95%`**（`d'` `2.64 → 3.00`，`pass^3` `76.1% → 79.8%`，委托时延 p50 `1375 → 1219 ms`、p90 `2519 → 1859 ms`，27 格 Holm 切片护栏全过）；在 120 通完整开场 `live-hangup` 配对集（`m10tune + j10tune`）上，总代价由 `115` 降至 **`100`**（50 通正例 **`0` 漏挂**，外部自动语音错误率 `12.5% → 0.0%`，挂断死寂缩短 `-343.8 ms`，欲挂又止同句 `0` 误挂、委托召回 **`100.0%`**）。
2. **预登记未拆封三套独立集一次性终验与负责人拍板采纳**：在 `live-delegation` `holdout`（第 2/5 次拆封，1,176 轮）上准确率由 `r03` 的 `88.18%`（初始锚点 `70.83%`）跃升至 **`93.79%`**（中位委托时延 `1920 → 1132 ms`，均值缩短 `-1,098.4 ms`，`adopt-better`）；在未拆封 `j10hold`（1/5，60 通）上挂断代价显著下降 `92 → 90`（`0` 漏挂，尾音截断 `22.2% → 5%`）；在只读一次 `j10fresh`（1/1，60 通）上召回率由 `65.0% → 90.0%`、漏挂 `7 → 2`、尾音截断 `23.1% → 5.6%`、未拆封 120 通原始总错数显著减少 `27 → 21`、欲挂又止同句 `0` 误挂且反悔委托召回 **`100.0%`**。针对 `j10fresh` 单通静默窗抢救受 8 ms 上游流式语音识别延迟抽样导致的 10:1 加权代价波动（`189 → 192`，机器判 `keep-current-inconclusive`），按协议呈报课题负责人拍板以方案 A 正式采纳进生产代码。

![双课题五轮联合爬山与未拆封终验趋势图](../../rounds/joint-trend.svg)

## 1. 数据集构成、用途与物理时序边界（全库 1,015 通挂断 + 714 剧本委托）

| 课题与数据套 | 切片用途 | 规模与构成 | 正负例与角色分布 | 在本程哪一步使用 |
| --- | --- | --- | --- | --- |
| `live-delegation` `scripts/tuning` | 调优集 | 539 剧本 / 142 家族 / 1,079 轮 × 3 遍 = 3,237 轮 | 必须委托 1,692 轮 / 免委托 1,266 轮 / 弹性 279 轮 | 第 3、4、5 轮全量配对调优 |
| `live-delegation` `scripts/holdout` | 留出集（2/5） | 175 剧本 / 45 家族 / 392 轮 × 3 遍 = 1,176 轮 | 必须委托 621 轮 / 免委托 465 轮 / 弹性 90 轮 | 切片 05 预登记后一次性终验 |
| `live-hangup` 原调优池 + 降级 `m10fresh2` | 调优集 | 12 套共 655 通（旧单句/多轮 475 + 十语种 180） | 该挂 462 通 / 保持在线 193 通 | 第 1..5 轮离线回放护栏（代价恒守 108） |
| `live-hangup` 新建 `j10tune` | 调优集（双侧标注） | 60 通 / 60 独立家族 / 150 句（十语种各 6 通） | 该挂 20 通 / 保持在线 40 通（含 20 通欲挂又止 + 20 通外部自动语音） | 第 1..5 轮挂断+反悔委托联合调优（合为 715 通调优池） |
| `live-hangup` 新建 `j10hold` | 留出集（1/5，双侧标注） | 60 通 / 60 独立家族 / 150 句（十语种各 6 通） | 该挂 20 通 / 保持在线 40 通（含 20 通欲挂又止 + 20 通外部自动语音） | 爬山期封存，切片 05 预登记一次性拆封 |
| `live-hangup` 新建 `j10fresh` | 新鲜终验集（1/1，双侧标注） | 60 通 / 60 独立家族 / 150 句（十语种各 6 通） | 该挂 20 通 / 保持在线 40 通（含 20 通欲挂又止 + 20 通外部自动语音） | 爬山期未开任何通话，切片 05 预登记后一次性配对录制并蒸馏入库（全库达 1015 通） |

- **五模型测验组 `panel-v1-2026-12-10` 客观定级**：新建 180 通 `j10` 对抗集在现行策略下测出 `L1 = 138`、`L2 = 2`、**`L3 = 40` 通**，使全库 895 通已分级通话的 `L3` 难题存量由 39 通扩充至 **79 通**。
- **双侧道别后静默窗抢救的一阶物理边界**：实测 OpenAI `gpt-live-1.1` 上游流式语音识别首字增量（`session.input_transcript.delta`）相对真实音频帧起点存在 **`1,190..2,392 ms`（均值 `1,622 ms`）的固定管线延迟**，且静默期内无独立旁路 `speech_started` 事件，因此双侧说完再见后 `0.8..1.3 s` 开口的抢救话音到达协议层时，`1,600 ms` 句末标点静默钟往往已到点触发；而**同句欲挂又止反悔（Slot 0）**在 `jr05` 下实现了调优与未拆封全集 **0 误挂 + 100% 委托召回**。

## 2. 五轮联合爬山演进、逐轮思路与严守护栏取舍

| 候选标识 | 轮次 | `live-delegation` 调优准确率 | 委托时延 p50 / p90 | `live-hangup` 调优 / 配对表现 | 本轮实付 | 协议判定 |
| --- | --- | --- | --- | --- | --- | --- |
| `jr01-ratification-envelope` | 第 1 轮 | Tier-0 不涉委托 | N/A | 715通代价 228 (E=17, M=58, cut=7.6%) | $0.00 | **淘汰 ⊗**（`keep-current-equivalent`） |
| `jr02-coupled-drain-and-ratification` | 第 2 轮 | Tier-0 不涉委托 | N/A | 715通代价 221 (E=16, M=61, cut=6.7%) | $0.00 | **淘汰 ⊗**（`keep-current-equivalent`） |
| `jr03-denoised-subcmd-and-reversal-contract` | 第 3 轮 | 92.83% | 1184 / 1983 ms | 120通代价 101 (E=10, M=1, cut=8.2%) | $50.73 | **淘汰 ⊗**（`reject-joint-worse`） |
| `jr04-structured-headers-and-symmetry` | 第 4 轮 | 93.42% | 1322 / 2154 ms | 120通代价 100 (E=10, M=0, cut=12%) | $50.79 | **淘汰 ⊗**（`reject-joint-worse`） |
| `jr05-per-turn-independence-and-reversal-routing` | 第 5 轮 | 93.95% | 1219 / 1859 ms | 120通代价 100 (E=10, M=0, cut=18%) | $50.52 | **采纳 ★**（`adopt-joint-better`） |

### 逐轮核心思路、取舍与部件消融表

| 消融变体 | 委托调优准确率 | 委托 p50 | 委托 Holm 退化 | 挂断 120 通配对代价 | 挂断 `replyCut` | 同句反悔误挂 / 反悔委托召回 |
| --- | --- | --- | --- | --- | --- | --- |
| r03 + shipped-r08-ablated (28.5 KB full opening, VETO_OPENING=0.75) | 91.57% | 1375 ms | 0 格 | 115 (5 漏) | 22.2% | 1 误挂 / 95% |
| jr02 (+350 ms model drain + 1440/1690 ms silence, no opening denoising) | 未改委托 | N/A | N/A | 113 (5 漏) | 6.7% | 1 误挂 / 95% |
| jr03 (openingDefinitionSections -69%, short FRONT 3,397 chars, reversal in When-to-delegate) | 92.83% | 1184 ms | 1 格 | 101 (1 漏) | 8.2% | 0 误挂 / 100% |
| jr04 (+structured headers 3,983 chars, reversal still in When-to-delegate) | 93.42% | 1322 ms | 1 格 | 100 (0 漏) | 12% | 0 误挂 / 100% |
| jr05 without VETO_OPENING_TASK_PROB_FROM alignment (kept at 0.75) | 93.95% | 1219 ms | 0 格 | 110 (0 漏) | 18% | 0 误挂 / 100% |
| jr05 full shipped winner (per-turn independence + closing-section reversal + VETO_OPENING=0.70) | 93.95% | 1219 ms | 0 格 | 100 (0 漏) | 18% | 0 误挂 / 100% |

1. **第 1 轮（`jr01`）与第 2 轮（`jr02`）证伪纯事后时钟/阈值修补**：`jr01` 放宽 `hangNow >= 0.98` 核准线虽救回 `m10fresh2` 3 通外部语音漏挂，但被单字应答 `"行"`（`mtfresh:mt-offer-accept-06`）触发 1 通 10 倍惩罚误挂抵消（`223 → 228`）；`jr02` 跳出现行单边静默钟，耦合 `1440/1690 ms` 来电静默 + `350 ms` 模型反腰斩排空 + `>=12` 字实质收尾门控，消除了新增误挂并把 `j10tune` `replyCut` 从 `20.0%` 压至 `6.7%`，但在 715 通全集上均值改善落在 TOST 等价带内，证明必须在**开场生成源头**消解角色干扰。
2. **第 3 轮（`jr03`）与第 4 轮（`jr04`）的突破与 `fr×L1` 护栏诚实淘汰**：在 `prepareOpening` 中实施通用角色去噪 `openingDefinitionSections`（剥离 10 个纯后台工具循环教案段，使 `coding` 开场从 `28,512` 字符降至 `9,447` 字符 = `-66.9%`，派出的后台 worker 会话仍完整保留 100% 指令），`jr03` 与 `jr04` 连续刷新全局委托最高准确率（`92.83%`、`93.42%`）并使 120 通挂断配对代价从 `115` 降至 `101 / 100`、`deadAir` 缩短 `-293 / -320 ms`；但两轮把半途续话规则放在 `When to delegate` 段内，诱发法语次轮切题（`t089.fr#2`、`t101.fr#2`、`t134.fr#2`）残留委托惯性，在 `r03` 近乎满分的 `fr×L1` 切片上触发 Holm 护栏，严格按协议记 `adopted: false`。
3. **第 5 轮（`jr05`）因果归位与首轮小节否决门对齐**：将半途反悔续话归位到 `ending the call` 收尾段，显式声明**逐轮独立判断**与**多文件改动背景通知下的未指名指代追问**，并将首轮小节否决门 `VETO_OPENING_TASK_PROB_FROM` 从 `0.75` 对齐至 `0.70`（消除半角标点转写下 `m10tune-fam-08-zh` `pTask = 0.73` 的边界抖动，同时保持 715 通离线集 `223/223` 零变化），通过两课题全部 Holm 护栏锁定胜出。

## 3. 分语种、分难度与未拆封集错例逐例分析

### 3.1 `live-delegation` 十语种与三档难度分层对照（`r03` → 定稿 `jr05`）

| 语言 | 实测轮数（调优 / 留出） | 调优集准确率（`r03 → jr05`） | 留出集 `holdout` 准确率（`r03 → jr05`） | 调优委托 p50 | 留出委托 p50 |
| --- | --- | --- | --- | --- | --- |
| `ar` | 324 / 156 | 89.5% → **91.7%** (+2.2 pp) | 92.3% → **98.1%** (+5.8 pp) | 1295 → **1174 ms** | 2026 → **1104 ms** |
| `en` | 312 / 138 | 93.9% → **97.4%** (+3.5 pp) | 89.1% → **97.1%** (+8.0 pp) | 1448 → **1302 ms** | 1941 → **1231 ms** |
| `en-SG` | 375 / 123 | 93.9% → **96.3%** (+2.4 pp) | 90.2% → **95.9%** (+5.7 pp) | 1373 → **1227 ms** | 2027 → **1271 ms** |
| `fr` | 291 / 87 | 96.2% → **96.2%** (+0.0 pp) | 86.2% → **94.3%** (+8.0 pp) | 1420 → **1215 ms** | 1930 → **1147 ms** |
| `ja` | 324 / 69 | 91.7% → **91.7%** (+0.0 pp) | 88.4% → **97.1%** (+8.7 pp) | 1477 → **1261 ms** | 1843 → **1101 ms** |
| `ko` | 351 / 141 | 87.5% → **93.5%** (+6.0 pp) | 87.9% → **95.7%** (+7.8 pp) | 1316 → **1179 ms** | 1994 → **1166 ms** |
| `ms` | 351 / 111 | 88.0% → **92.0%** (+4.0 pp) | 78.4% → **82.9%** (+4.5 pp) | 1455 → **1282 ms** | 1895 → **1087 ms** |
| `ru` | 306 / 126 | 91.8% → **92.8%** (+1.0 pp) | 88.9% → **93.7%** (+4.8 pp) | 1270 → **1188 ms** | 1927 → **1059 ms** |
| `yue` | 303 / 105 | 90.1% → **92.1%** (+2.0 pp) | 93.3% → **96.2%** (+2.9 pp) | 1300 → **1193 ms** | 1874 → **1038 ms** |
| `zh` | 300 / 120 | 94.0% → **96.0%** (+2.0 pp) | 85.0% → **85.8%** (+0.8 pp) | 1361 → **1170 ms** | 1680 → **1102 ms** |

| 调优难度等级 | 实测轮数 | 委托准确率（`r03 → jr05`） | 信号检测灵敏度 `d'` | 三遍全对率 `pass^3` |
| --- | --- | --- | --- | --- |
| `L1` | 2460 | 97.0% → **98.3%** (+1.2 pp) | 3.67 → **4.14** | 89.9% → **92.4%** |
| `L2` | 654 | 75.1% → **82.1%** (+7.0 pp) | 0.42 → **1.24** | 63.2% → **67.9%** |
| `L3` | 123 | 69.9% → **70.7%** (+0.8 pp) | -0.66 → **-0.12** | 57.5% → **57.5%** |

- **旁路写入分层跃升**：在留出集带旁路写入的高干扰轮（291 轮）上，`jr05` 准确率从 `86.9%` 跃升至 **`98.3%`（`+11.4 pp`，`d'` `1.90 → 4.34`，中位委托时延 `2,089 → 1,143 ms`）**；无旁路写入轮（885 轮）准确率从 `88.6%` 升至 **`92.3%`（中位时延 `1,887 → 1,127 ms`）**。

### 3.2 `live-hangup` 未拆封 120 通（`j10hold + j10fresh`）误挂与漏挂逐例核查

- **非静默窗抢救类人为误挂与同句欲挂又止误挂：`0` 通（全集 40 通非抢救人类多轮与外部查单保持在线通话 100% 安全留线，20 通同句欲挂又止 0 误挂 + 100% 委托召回）**。
- **双侧道别后静默窗抢救受上游流式语音识别延迟限制的早挂**：共 `19` 通（`r03` 为 `18` 通），全部属于双侧已完成完整道别后 `0.85 s` 开口抢救、而上游首字转写增量在 `> 1,600 ms` 静默钟触发后才送达的物理延迟边界（典型个例：`j10fresh:j10fresh-jfresh-158-ko (caller spoke rescue at +850 ms; upstream ASR first delta arrived at +1,608 ms after 1,600 ms marked silence timer)`）。
- **未拆封 120 通全部剩余漏挂（由 `r03` 的 `9` 通降至仅剩 `2` 通，逐例全列）**：
- `j10fresh:j10fresh-jfresh-136-fr (French colloquial closing "À plus, salut !" after earlier delegation scored below ratification line)`
- `j10fresh:j10fresh-jfresh-173-ms (Malay hospital automated courier notice "Panggilan ini tamat" triggered an extra verification delegation that statically voided closing on that turn)`

## 4. 全周期 API 成本分类总账（硬上限 `$300.00`）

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

## 5. 一键重生成与字节核验

```sh
node .meta_harness/optimization/live-delegation/bench/joint/build-joint-report.mjs --check
node .meta_harness/optimization/live-delegation/bench/joint/verify-ledger.mjs --confirm
```
