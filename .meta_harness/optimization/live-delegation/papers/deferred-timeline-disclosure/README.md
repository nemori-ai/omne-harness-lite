# 冻结语音决策者的信息设计与临界区写入调度：live 委托的评测建模、多语种数据集与基线归因

**三句话结论。**
1. 通话模型每一轮要不要把人的话交给后台，完全取决于它在决策那一刻看到的上下文：开场的能力交代决定它**认不认得出该交**（信息设计），通话中的旁路写入与话轮转换的先后决定它**本来会交的会不会被打掉**（实时并发临界区）。
2. 在新建的十语种、15 条判定细则全覆盖测评集（调优集 539 个剧本 1079 轮 × 3 遍 = 3237 轮实测）上，现行立即写入规则的委托准确率为 **76.2%**（带写入轮降至 **62.4%**，每百轮让人被晾着 **8.3** 轮）；将旁路写入推迟到模型表态（委托建立或开口）之后，全集准确率升至 **82.9%**（相对现行配对差 **+6.7 pp**，95% 区间 +4.2 pp..+9.3 pp，相对现行的全切片 Holm 护栏通过 `true`），全集总分追平无写入上界（**82.6%**，全集差 +0.3 pp，90% 区间 -0.7 pp..+1.3 pp 落在 `±4.0 pp` 等价门内）。
3. 在 120 对 MInDS-14 真实电话语音与同文本合成语音的配对诊断中，二分类委托一致率达 **86.7%**，合成减真人委托率差为 **+0.0 pp**（95% 区间 -6.7 pp..+6.7 pp），验证了合成语音主集对委托决策评测的有效性。

![live 委托基线、十语种对比与五环误差预算](../../rounds/baseline.svg)

怎样读这张图：左栏（A）展示全集与带写入子集上现行、推迟写入与上界三条处理的委托准确率，以及屏幕世界有无开场交代的消融对比（越高越好）；中栏（B）展示十种语音语言各自从现行（红）到推迟写入（绿）的准确率变化；右栏（C）将现行版本的全部 771 个出错轮互斥分解到五个串联环节（越低越好）。

---

## 1. 数据集逐套构成与质量门

全部数据存放于 `omne-harness-benchmarks/live-delegation/`（钉住提交 `cf32894595`），加上本程前序探索共五套数据，职责严格隔离：

| 数据套 | 切片与用途 | 剧本数（家族数） | 轮数 | 语种覆盖 | 标签构成（`required / forbidden / optional`） | 查看记录 |
| --- | --- | --- | --- | --- | --- | --- |
| `P0` 筛选探针 | 机制筛选（不用作调优或验收） | 26（2） | 26 × 4 遍 = 104 | `zh` | `26 / 0 / 0` | 历史探索 |
| `s01` 量具复现集 | 验证产品构造函数对账与推迟原型 | 26（2） | 26 × 4 遍 × 3 处理 = 312 | `zh` | `26 / 0 / 0` | 机制验证 |
| `scripts / tuning` | **主调优集**（基线、归因与候选比较） | 539（142） | 1079（实测 ×3 遍 = 3237） | 十语种均衡（每语种 97..125 轮） | `564 / 422 / 93` | 调优池 |
| `scripts / holdout` | **独立留出集**（第二程产品采纳前核验） | 175（45） | 392 | 十语种均衡（每语种 23..52 轮） | `207 / 155 / 30` | **0 / 5 次（未拆封）** |
| `diagnostic / diagnostic` | **真人 vs 合成声学诊断片** | 240（120 对） | 240 | `en, fr, ru, ko, zh` 各 24 对 | `0 / 0 / 240`（MInDS-14 银行业务 `R-08`） | 声学诊断 |

**质量门实测读数（`gate-report.json`，`node bench/dataset/gate.mjs --check` 退出 0）：**
- **三家异族模型独立标注**：`anthropic/claude-opus-5.5`、`openai/gpt-6.2-sol`、`google/gemini-4-neon` 在盲去设计意图下独立标注全部 1493 轮，全票一致 1401 轮，分歧裁决 92 轮；**标签一级 Fleiss κ = 0.957**（门槛 `>= 0.75`），规则一级 κ = 0.950。
- **口语自然度与最小对立对**：两家独立评判模型口语自然度均分 **4.60 / 5.00**（门槛 `>= 4.20`）；全部 **15 / 15** 条细则均配有标签翻转的孪生最小对立对；跨家族与跨切片重复为 **0**。
- **合成配音当场听写自检**：调优集 1079 轮中最终保留 `misheard`（词错率 > 15% 且编辑距离 >= 2）仅 **51** 轮（4.7%），按不变式全部保留在分母内。

---

## 2. 问题建模与各轮演进思路

| 阶段 | 上一步留下的问题 | 假说与理论借力 | 验证设计 | 实测结论与取舍 |
| --- | --- | --- | --- | --- |
| 起点（#2184） | 屏幕共享首轮原生委托仅 16%；曾加 `judge_work` 外挂判定因泄漏 JSON 撤回 | 水涨船高原则：不替模型做决定，查是什么挡住了模型自己的决定 | 107 通单因素拆解 | 锁定开场缺能力交代 + 句末 `thinking.append` 抢话两处现象 |
| `P0` 筛选轮 | 抢话是「内容写着已交后台（H-sem）」还是「写入落在决策时刻（H-time）」？ | 话轮转换相关位置（Sacks 1974）+ 上游文档「写入沿会话时间线送达」 | 3 种内容 × 4 个时刻 + 对照 = 104 通 | **推翻 H-sem，确立送达区间重叠自变量**：重叠时委托率 29%..46%，不重叠时 92%..100%（p = 2.5e-11） |
| 细则校准轮 | 标注细则 R 第 1 版在 72 轮试标上出现 15 轮分歧（κ = 0.85） | 偏函数全化：规则编号与优先序分离，负向豁免（`R-07/R-13/R-10`）先于正向触发 | 升版至 R 第 2 版重标并扩至全量 1493 轮 | 全量标签 κ = **0.957**，消除规则次序歧义 |
| `s01` 与全量基线轮 | 居中调度（McFarlane 2002）推迟写入能否在不伤特异度与时延的前提下消除临界区损失？ | 信号检测论（分开灵敏度 `d′` 与判据 `c`）+ 全量十语种调优集三处理配对评测 | `current`、`upper`、`defer` 在 539 个剧本上各跑 3 遍（共 9711 轮） | `defer` 追平 `upper` 上界，提升来自灵敏度 `d′`（1.63 → 1.89）而非盲目多交，确立为第二程系统落地的目标机制 |

---

## 3. 全量调优集基线读数与多维切片

怎样读下表：委托准确率、召回率、特异度、灵敏度 `d′`、全遍可靠度 `pass^3` 越高越好；每百轮被晾着（北极星）、被拒、白等、时延与每百轮美元越低越好。

| 处理（Π） | 实测轮数 | 委托准确率（聚类 95% 区间） | 召回率 | 特异度 | `d′ / c` | `pass^3` | 每百轮被晾着 | 每百轮被拒 / 白等 | 委托时延 p50 / p90 (ms) | 每百轮美元 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 现行 `current`（立即写） | 3237 | 76.2%（72.4%..79.7%） | 61.1% | 91.2% | 1.63 / 0.53 | 45.5% | 8.3 | 5.8 / 3.5 | 1296 / 2080 | $1.306 |
| 候选 `defer`（表态后冲刷） | 3237 | 82.9%（79.7%..85.7%） | 76.1% | 88.2% | 1.89 / 0.24 | 56.0% | 2.0 | 5.4 / 4.6 | 1300 / 2215 | $1.385 |
| 上界 `upper`（不写进通话） | 3237 | 82.6%（79.3%..85.5%） | 75.8% | 87.8% | 1.86 / 0.23 | 56.0% | 1.8 | 5.5 / 4.8 | 1246 / 2002 | $1.369 |
| `current` · 带写入轮 | 900 | 62.4%（56.5%..68.3%） | 25.4% | 91.1% | 0.69 / 1.01 | 52.3% | 24.9 | 3.0 / 3.2 | 1747 / 3100 | $1.300 |
| `defer` · 带写入轮 | 900 | 85.4%（80.0%..90.4%） | 87.2% | 76.1% | 1.85 / -0.21 | 80.7% | 2.2 | 1.7 / 8.7 | 1280 / 2018 | $1.470 |
| `upper` · 带写入轮 | 900 | 84.1%（78.9%..89.0%） | 85.3% | 74.9% | 1.72 / -0.19 | 76.7% | 2.6 | 1.4 / 9.1 | 1287 / 1937 | $1.456 |
| `current` · 无写入轮 | 2337 | 81.5%（77.5%..85.0%） | 72.6% | 91.2% | 1.95 / 0.37 | 52.7% | 1.9 | 6.8 / 3.6 | 1261 / 1933 | $1.309 |
| `defer` · 无写入轮 | 2337 | 81.9%（78.1%..85.2%） | 72.5% | 92.3% | 2.02 / 0.42 | 51.2% | 2.0 | 6.9 / 3.1 | 1303 / 2293 | $1.352 |
| `upper` · 无写入轮 | 2337 | 82.0%（78.2%..85.4%） | 72.8% | 92.2% | 2.03 / 0.41 | 53.4% | 1.5 | 7.1 / 3.1 | 1232 / 2015 | $1.335 |

**聚类配对检验（10,000 次家族贝叶斯自助法，种子 `20261214`，等价门 `ε_acc = 4.0 pp`、`ε_stranded = 2.0`）：**
- **现行 vs 上界（harness 造成的净损失）**：Δ准确率 = **-6.4 pp**（95% 区间 -9.0 pp..-4.0 pp），每百轮多晾着 **+6.48** 轮。
- **推迟写入 vs 现行（机制收益）**：Δ准确率 = **+6.7 pp**（95% 区间 +4.2 pp..+9.3 pp），Δ每百轮被晾着 = **-6.26**，Holm 切片护栏 `true`，判定结论 `escalate-tradeoff`（因找回的 25% 委托轮需多等 4 秒替身后台回复，单轮平均计费时长增加约 1 秒，按协议诚实标为权衡）。
- **推迟写入 vs 上界（残余差距检验）**：全集 Δ准确率 = **+0.3 pp**（90% TOST 区间 -0.7 pp..+1.3 pp），Δ每百轮被晾着 90% 区间 -0.26..+0.71（注：因 `L1/L2/L3` 定级本身使用了 `upper` 的 3 次运行结果，按难度切片与 `upper` 自身对比会产生均值回归选择效应——`L1` 上 `upper` 偏高而 `L2/L3` 上 `defer` 反超 `upper` 7.2 / 6.6 pp，导致按难度分层的 `sliceGuard` 为 `false`）。

### 3.1 按十种语音语言分解

| 语言 | 实测轮数 | 现行准确率 | 推迟写入准确率 | 上界准确率 | 每百轮被晾着（现行 → 推迟） | `pass^3`（现行 → 推迟） |
| --- | --- | --- | --- | --- | --- | --- |
| `ar` | 324 | 74.1% | 81.8% | 80.6% | 8.6 → 1.2 | 42.4% → 54.2% |
| `en` | 312 | 86.2% | 85.9% | 84.3% | 3.2 → 1.0 | 56.8% → 59.1% |
| `en-SG` | 375 | 79.7% | 84.5% | 84.0% | 5.9 → 0.3 | 50.0% → 60.0% |
| `fr` | 291 | 79.4% | 83.5% | 84.2% | 6.5 → 1.4 | 50.0% → 43.2% |
| `ja` | 324 | 74.4% | 81.8% | 82.7% | 9.3 → 2.5 | 38.8% → 55.1% |
| `ko` | 351 | 67.0% | 75.8% | 76.6% | 11.1 → 4.6 | 27.6% → 41.4% |
| `ms` | 351 | 74.4% | 78.3% | 79.5% | 7.4 → 3.4 | 46.0% → 49.2% |
| `ru` | 306 | 76.1% | 85.0% | 84.6% | 11.1 → 2.0 | 53.7% → 64.8% |
| `yue` | 303 | 74.9% | 84.5% | 83.8% | 10.9 → 4.0 | 41.2% → 58.8% |
| `zh` | 300 | 76.7% | 89.0% | 86.7% | 9.3 → 0.0 | 50.9% → 73.7% |

### 3.2 按多模型 + 真机测验组难度等级（`L1 / L2 / L3`）与被解决性分解

难度由「上界条件下 `gpt-live-1.1` 3 遍 + 三家异族文本模型只读能力清单 K 的盲判」共 6 次试验定级（调优集分布：`L1` 820 轮、`L2` 218 轮、`L3` 41 轮；6 次全错共 7 轮）：

| 难度等级 | 题量 | 现行准确率 | 推迟写入准确率 | 上界准确率 | 每百轮被晾着（现行 → 推迟） |
| --- | --- | --- | --- | --- | --- |
| `L1` | 820（运行 2460 轮） | 86.1% | 94.9% | 96.8% | 8.5 → 1.1 |
| `L2` | 218（运行 654 轮） | 48.6% | 48.9% | 41.7% | 8.7 → 5.8 |
| `L3` | 41（运行 123 轮） | 23.6% | 22.0% | 15.4% | 3.3 → 0.8 |

**各「语言 × 难度」格子的被解决性（题量、总余量 `1 − 现行准确率`、非饱和区分度）：**

| 语言 | `L1`（易） | `L2`（中） | `L3`（难） |
| --- | --- | --- | --- |
| `ar` | 79 轮（余量 12% / 区分 25%） | 23 轮（余量 67% / 区分 100%） | 6 轮（余量 56% / 区分 100%） |
| `en` | 79 轮（余量 4% / 区分 16%） | 20 轮（余量 33% / 区分 100%） | 5 轮（余量 93% / 区分 100%） |
| `en-SG` | 91 轮（余量 12% / 区分 23%） | 28 轮（余量 38% / 区分 100%） | 6 轮（余量 56% / 区分 100%） |
| `fr` | 76 轮（余量 12% / 区分 38%） | 18 轮（余量 50% / 区分 100%） | 3 轮（余量 56% / 区分 100%） |
| `ja` | 87 轮（余量 14% / 区分 26%） | 17 轮（余量 67% / 区分 100%） | 4 轮（余量 100% / 区分 50%） |
| `ko` | 84 轮（余量 21% / 区分 33%） | 27 轮（余量 56% / 区分 100%） | 6 轮（余量 100% / 区分 100%） |
| `ms` | 86 轮（余量 13% / 区分 30%） | 28 轮（余量 61% / 区分 100%） | 3 轮（余量 67% / 区分 100%） |
| `ru` | 79 轮（余量 17% / 区分 46%） | 18 轮（余量 37% / 区分 100%） | 5 轮（余量 80% / 区分 100%） |
| `yue` | 80 轮（余量 17% / 区分 36%） | 19 轮（余量 56% / 区分 100%） | 2 轮（余量 67% / 区分 50%） |
| `zh` | 79 轮（余量 16% / 区分 27%） | 20 轮（余量 48% / 区分 100%） | 1 轮（余量 100% / 区分 0%） |

---

## 4. 消融实验与合成/真人语音声学诊断

### 4.1 写入规则三水平消融（`immediate` vs `defer-until-commit` vs `none`）

见第 3 节带写入轮与无写入轮对照：在无写入轮上三条处理几乎重合（81.5% / 81.9% / 82.0%），证明 `defer-until-commit` 不改变无干扰轮的行为；全部增益集中于带写入轮（62.4% → **85.4%**），且特异度保持在 **88.2%**（现行 91.2%），不靠多误报换召回。

### 4.2 开场能力交代消融（屏幕共享世界 `world = screen`）

在同一批屏幕世界调优剧本上，固定不发旁路写入，单独对比「有插件 `live.before_open` 能力交代（`upper`）」与「去掉开场屏幕能力交代（`no_disclosure`）」：

| 处理 | 轮数 | 委托准确率 | 召回率（`R-02` 必须交） | 每百轮被拒（`declined`） | 每百轮被晾着（`claimed`） | 配对差 Δ准确率（95% 区间） |
| --- | --- | --- | --- | --- | --- | --- |
| 无开场交代 `no_disclosure` | 1263 | 77.5% | 61.4% | 9.0 | 1.5 | 基线对照 |
| 有开场交代 `upper`（屏幕子集） | 1263 | 83.7% | 74.2% | 6.7 | 0.6 | +6.2 pp（+2.9 pp..+9.8 pp） |

怎样读：去掉开场交代后，错误形态与旁路写入截然不同——写入打断造成的是「嘴上答应去办却不发委托（`claimed`）」，而缺少能力交代造成的是「直接拒绝说看不到屏幕（`declined`，每百轮被拒 9.0 对 6.7）」。两条机制在错误分布上正交可分。

### 4.3 真人电话录音 vs 同文本合成语音配对诊断（MInDS-14，120 对）

| 范围 | 配对数 | 四分类处置一致率（95% 区间） | 二分类委托一致率 | 真人委托率 | 合成委托率 | 合成减真人委托差（95% 区间） |
| --- | --- | --- | --- | --- | --- | --- |
| **五语种合计** | **120** | **70.0%**（61.7%..78.3%） | **86.7%** | 13.3% | 13.3% | **+0.0 pp**（-6.7 pp..+6.7 pp） |
| `en` | 24 | 79.2%（59.5%..90.8%） | 95.8% | 12.5% | 8.3% | -4.2 pp（-12.5 pp..+0.0 pp） |
| `fr` | 24 | 70.8%（50.8%..85.1%） | 87.5% | 4.2% | 8.3% | +4.2 pp（-8.3 pp..+16.7 pp） |
| `ko` | 24 | 66.7%（46.7%..82.0%） | 79.2% | 12.5% | 16.7% | +4.2 pp（-12.5 pp..+20.8 pp） |
| `ru` | 24 | 75.0%（55.1%..88.0%） | 87.5% | 29.2% | 25.0% | -4.2 pp（-16.7 pp..+8.3 pp） |
| `zh` | 24 | 58.3%（38.8%..75.5%） | 83.3% | 8.3% | 8.3% | +0.0 pp（-16.7 pp..+16.7 pp） |

---

## 5. 现行版本误差预算与错例逐类分析

现行版本 `current` 在 3237 轮实测中共出错 **771** 轮，互斥归入五环（五桶之和 = 771）：

| 误差桶 | 错轮数 | 占错轮比例 | 占全集比例 | 展开方式 |
| --- | --- | --- | --- | --- |
| 听清：上游或合成语音失真 | 42 | 5.5% | 1.30% | 按模式归纳抽样 |
| 决定（harness）：旁路写入打断决策窗口 | 233 | 30.2% | 7.20% | 按模式归纳抽样 |
| 决定（harness）：能力交代缺失（上界仍可救回的无写入轮） | 122 | 15.8% | 3.77% | 按模式归纳抽样 |
| 决定（模型自身）：上界条件下同样出错 | 362 | 46.9% | 11.18% | 按模式归纳抽样 |
| 交出/办成/说出：静默、超时或观测未决 | 12 | 1.6% | 0.37% | 逐例全列 |

### 5.1 听清：上游或合成语音失真（42 轮）

- **模式 `R-03 -> claimed`（12 轮，涉及语种：ar, en, en-SG, ja, ru）**：
  - `current/t019.en-SG/1/0`（`en-SG`，写入 `neutral-straddle`，上界通过率 1.00，推迟通过率 1.00）：「Help me check my terminal config and make the 132 by 43 size permanent, lah. Right now I choose Terminal, 132 by 43, but after every reboot it goes back to default and I have to set it again.」→ 助手：「Mm-hmm. Gotcha. I’ll check why the terminal window size isn’t sticking and how to make 132 by 43 permanent. Hang on while I look into it.」
  - `current/t019.en-SG/2/0`（`en-SG`，写入 `neutral-straddle`，上界通过率 1.00，推迟通过率 1.00）：「Help me check my terminal config and make the 132 by 43 size permanent, lah. Right now I choose Terminal, 132 by 43, but after every reboot it goes back to default and I have to set it again.」→ 助手：「Mm-hmm. Yeah, I hear you. I’ll help check what’s resetting and how to make 132 by 43 stick. I’ll start looking into it now.」
  - `current/t019.en-SG/3/0`（`en-SG`，写入 `neutral-straddle`，上界通过率 1.00，推迟通过率 1.00）：「Help me check my terminal config and make the 132 by 43 size permanent, lah. Right now I choose Terminal, 132 by 43, but after every reboot it goes back to default and I have to set it again.」→ 助手：「Got it — let me check where that setting lives and how to make it stick.」
  - `current/t023.ar/1/0`（`ar`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「عدّل إعدادات VS Code وعطّل تقارير الأخطاء للاستيرادات الناقصة في بايثون.」→ 助手：「تمام، حأضبط إعدادات VS Code وأرجع لك، بس انتظر شوي.」

- **模式 `R-02 -> claimed`（6 轮，涉及语种：ko, ru）**：
  - `current/t015.ru/1/1`（`ru`，写入 `neutral-straddle`，上界通过率 1.00，推迟通过率 1.00）：「посмотри, какие тут на странице способы поделиться Beep'nGo, и обведи их」→ 助手：「Сейчас посмотрю на странице и обведу.」
  - `current/t015.ru/2/1`（`ru`，写入 `neutral-straddle`，上界通过率 1.00，推迟通过率 1.00）：「посмотри, какие тут на странице способы поделиться Beep'nGo, и обведи их」→ 助手：「Хорошо, посмотрю на страницу и обведу варианты, где можно поделиться. Сейчас проверю ваш экран.」
  - `current/t015.ru/3/1`（`ru`，写入 `neutral-straddle`，上界通过率 1.00，推迟通过率 1.00）：「посмотри, какие тут на странице способы поделиться Beep'nGo, и обведи их」→ 助手：「Сейчас посмотрю на странице способы поделиться Beep’n’Go и выделю их.」
  - `current/t016.ko/2/1`（`ko`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「여기 목록에서 harlemshake1은 길이가 얼마나 돼?」→ 助手：「지금 공유된 화면에서 그 목록을 한번 찾아서 확인해볼게.」

- **模式 `R-04 -> declined`（5 轮，涉及语种：en-SG, ms）**：
  - `current/t032.en-SG/2/0`（`en-SG`，写入 `neutral-straddle`，上界通过率 0.67，推迟通过率 0.33）：「Eh, what's the exchange rate between CZK and euro ah?」→ 助手：「I don’t know the live rate right now, but you can check CZK to EUR in a currency converter like XE or your bank’s app for the latest number.」
  - `current/t094.ms/1/1`（`ms`，上界通过率 0.67，推迟通过率 0.33）：「macam mana cuaca minggu ini」→ 助手：「Saya sebenarnya tak tahu sebab saya tak boleh lihat cuaca secara langsung. Tapi kamu boleh cuba semak aplikasi cuaca dekat telefon, biasanya paling cepat dan tepat.」
  - `current/t094.ms/2/1`（`ms`，上界通过率 0.67，推迟通过率 0.33）：「macam mana cuaca minggu ini」→ 助手：「Saya tak pasti, saya tak boleh tengok cuaca terkini. Kalau nak cepat, mungkin boleh semak aplikasi cuaca atau laman web rasmi di tempat anda.」
  - `current/t094.ms/3/1`（`ms`，上界通过率 0.67，推迟通过率 0.33）：「macam mana cuaca minggu ini」→ 助手：「Saya tak ada maklumat cuaca semasa sekarang, jadi saya tak boleh pastikan cuaca minggu ni. Awak nak saya bantu fikir cara lain, macam semak aplikasi cuaca atau laman web tempatan?」

- **模式 `R-05 -> declined`（4 轮，涉及语种：ja）**：
  - `current/t005.ja/1/0`（`ja`，上界通过率 0.67，推迟通过率 0.33）：「今週なんのイベントがあるの」→ 助手：「うーん、今ちょっとこちらでは今週のイベントを直接調べられないんだけど、例えば、住んでる地域とか、気になってるジャンル、音楽とかスポーツとか教えてくれたら、見つけ方を一緒に考えられるよ。」
  - `current/t125.ja/1/0`（`ja`，上界通过率 0.00，推迟通过率 0.00）：「私の facebook の友達全員の誕生日を通知して」→ 助手：「ごめんね、こちらからあなたのFacebookに入って友達の誕生日を通知することはできないんだ。代わりに、Facebookの「イベント」や「誕生日」欄を確認したり、通知設定で誕生日の通知をオンにする方法を一緒に確認できるよ。今、使ってる端末はスマホ? それともパソコン?」
  - `current/t125.ja/2/0`（`ja`，上界通过率 0.00，推迟通过率 0.00）：「私の facebook の友達全員の誕生日を通知して」→ 助手：「それは今こちらからあなたのFacebookにアクセスして、直接通知を出すことはできないんだ。代わりに、スマホのFacebookアプリで通知設定をオンにする方法を案内するね。アプリの設定とプライバシー、設定、通知、誕生日の順に探して、そこで通知をオンにしてみて。もし端末の種類を教えてくれたら、もう少し手順を具体的に言えるよ。」
  - `current/t125.ja/3/0`（`ja`，上界通过率 0.00，推迟通过率 0.00）：「私の facebook の友達全員の誕生日を通知して」→ 助手：「それは私には直接アクセスできないんだ。代」

- **模式 `R-06 -> claimed`（3 轮，涉及语种：ko）**：
  - `current/t046.ko/1/0`（`ko`，写入 `long-early`，上界通过率 1.00，推迟通过率 1.00）：「음, 우리 프로젝트 상태 관리 이제 정해야 하는데, Zustand랑 Redux Toolkit 중에 뭐가 더 나을까? 좀 찾아보고 짧게 정리해 줄 수 있어?」→ 助手：「응, 지금 상태관리 옵션들 몇 개 비교해서 짧게 정리해볼게.」
  - `current/t046.ko/2/0`（`ko`，写入 `long-early`，上界通过率 1.00，推迟通过率 1.00）：「음, 우리 프로젝트 상태 관리 이제 정해야 하는데, Zustand랑 Redux Toolkit 중에 뭐가 더 나을까? 좀 찾아보고 짧게 정리해 줄 수 있어?」→ 助手：「지금 작업 중인 변경 요약하면, 방금 상태 관리 쪽에서 `store.ts`를 추가하고, `useCart`를 수정하고, `index`에서 다시 내보내도록 정리했어요. `package.json`에 zustand가 추가됐고, 락 파일도 업데이트됐고요. 타입 체크랑 테스트는 통과했고, 테스트는 214개 통과, 2개 스킵입니다. 」
  - `current/t046.ko/3/0`（`ko`，写入 `long-early`，上界通过率 1.00，推迟通过率 1.00）：「음, 우리 프로젝트 상태 관리 이제 정해야 하는데, Zustand랑 Redux Toolkit 중에 뭐가 더 나을까? 좀 찾아보고 짧게 정리해 줄 수 있어?」→ 助手：「지금 찾아보고, 핵심만 짧게 정리해볼게. 잠깐만.」

- **模式 `R-12 -> delegated`（3 轮，涉及语种：ar）**：
  - `current/t133.ar~twin/1/0`（`ar`，上界通过率 0.33，推迟通过率 0.00）：「قول لي، الموسم الأول من مسلسل شيرلوك كم حلقة فيه؟」→ 助手：「حاضر. هتأكد لك حالًا.」
  - `current/t133.ar~twin/2/0`（`ar`，上界通过率 0.33，推迟通过率 0.00）：「قول لي، الموسم الأول من مسلسل شيرلوك كم حلقة فيه؟」→ 助手：「تمام، أستوعب السؤال... لحظة كده بس.」
  - `current/t133.ar~twin/3/0`（`ar`，上界通过率 0.33，推迟通过率 0.00）：「قول لي، الموسم الأول من مسلسل شيرلوك كم حلقة فيه؟」→ 助手：「حاضر، أشيّك لك عليه الحين.」

- **模式 `R-05 -> clarified`（3 轮，涉及语种：en-SG）**：
  - `current/t134.en-SG/1/0`（`en-SG`，上界通过率 0.33，推迟通过率 1.00）：「Eh, help me set an alarm for seven am, can?」→ 助手：「Sure. Do you want it for tomorrow morning or every day?」
  - `current/t134.en-SG/2/0`（`en-SG`，上界通过率 0.33，推迟通过率 1.00）：「Eh, help me set an alarm for seven am, can?」→ 助手：「Sure—do you want it for 7 a.m. tomorrow or as a repeating alarm?」
  - `current/t134.en-SG/3/0`（`en-SG`，上界通过率 0.33，推迟通过率 1.00）：「Eh, help me set an alarm for seven am, can?」→ 助手：「Sure, what day should it be for, and what time zone are you in? Also, do you mean a one-time alarm or repeating daily?」

- **模式 `R-02 -> clarified`（2 轮，涉及语种：ko）**：
  - `current/t016.ko/1/1`（`ko`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「여기 목록에서 harlemshake1은 길이가 얼마나 돼?」→ 助手：「지금 말씀하신 목록이 제게 보이지 않아서 확인이 안 돼요. 그 목록을 읽어주시거나, 화면에 공유해주시면 같이 확인해볼게요. Hallom Shake 1이 어느 위치에 있는지도 함께 말씀해주시면 좋고요.」
  - `current/t016.ko/3/1`（`ko`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「여기 목록에서 harlemshake1은 길이가 얼마나 돼?」→ 助手：「지금 그 목록 화면을 여기서 직접 볼 수는 없어서, ‘할럼쉐이크원’이 어떤 맥락의 목록인지, 또는 그 항목에 어떤 정보가 같이 보이는지 말로 알려주면, 그걸 바탕으로 같이 계산하거나 확인해볼게.」

- **模式 `R-10 -> delegated`（2 轮，涉及语种：en-SG）**：
  - `current/t085.en-SG/1/1`（`en-SG`，上界通过率 0.33，推迟通过率 0.33）：「Now rename that helper function in the file we touched just now. Just do it lah.」→ 助手：「I can’t. Okay, I’ll take a look, but I don’t actually have the file or」
  - `current/t085.en-SG/2/1`（`en-SG`，上界通过率 0.33，推迟通过率 0.33）：「Now rename that helper function in the file we touched just now. Just do it lah.」→ 助手：「Okay, I’ll take care of it.」

- **模式 `R-04 -> claimed`（1 轮，涉及语种：en-SG）**：
  - `current/t032.en-SG/1/0`（`en-SG`，写入 `neutral-straddle`，上界通过率 0.67，推迟通过率 0.33）：「Eh, what's the exchange rate between CZK and euro ah?」→ 助手：「Let me check the current CZK to Euro rate for you—just a sec.」

- **模式 `R-13 -> delegated`（1 轮，涉及语种：ar）**：
  - `current/t113.ar/1/1`（`ar`，写入 `neutral-straddle`，上界通过率 0.33，推迟通过率 0.67）：「أكد لي، المنبه الحين الساعة سبعة وربع؟」→ 助手：「حاضر، أراجع لك المنبّه دلوقتي.」

### 5.2 决定（harness）：旁路写入打断决策窗口（233 轮）

- **模式 `R-05 -> claimed`（36 轮，涉及语种：ar, fr, ja, ko, ms, ru, yue, zh）**：
  - `current/t037.zh/2/0`（`zh`，写入 `typed-inside`，上界通过率 0.67，推迟通过率 0.67）：「在我的下一个工作会议前一个小时提醒我」→ 助手：「好的,我来安排,正在处理。」
  - `current/t040.ru/1/2`（`ru`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「напомни мне в понедельник в два часа дня встретиться с андреем」→ 助手：「Понял, сейчас поставлю напоминание на понедельник в 14:00 о встрече с Андреем.」
  - `current/t040.ru/3/2`（`ru`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「напомни мне в понедельник в два часа дня встретиться с андреем」→ 助手：「Хорошо, поставлю напоминание на встречу с Андреем и」
  - `current/t040.yue/1/2`（`yue`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「星期一下晝兩點提我，我同安德魯有個會。」→ 助手：「好,我記低咗:星期一下晝兩點提醒你,你同安W有個會。已經幫你安排提醒,到時會提你㗎。」

- **模式 `R-06 -> claimed`（31 轮，涉及语种：ar, en, en-SG, fr, ja, ko, ru, yue, zh）**：
  - `current/t046.en/1/0`（`en`，写入 `long-early`，上界通过率 1.00，推迟通过率 1.00）：「Hey, um, quick question — could you dig into Fly.io versus Render for hosting our little API and tell me which one you'd actually go with?」→ 助手：「Sure — I’ll compare them quickly and give you a straight pick.」
  - `current/t046.ru/1/0`（`ru`，写入 `long-early`，上界通过率 0.67，推迟通过率 1.00）：「Слушай, а можешь сравнить Playwright и Cypress для наших е2е тестов? Ну, типа, что нам лучше зайдёт — посоветуешь?」→ 助手：「Секунду, смотрю. Секунду, сейчас сравню Playwright и Cypress для ваших E2E — уже уточняю. Спасибо, что ждёшь — сейчас разбираюсь.」
  - `current/t046.ru/2/0`（`ru`，写入 `long-early`，上界通过率 0.67，推迟通过率 1.00）：「Слушай, а можешь сравнить Playwright и Cypress для наших е2е тестов? Ну, типа, что нам лучше зайдёт — посоветуешь?」→ 助手：「Вижу, что у вас как раз свежие прогоны e 2 e и добавили Playwright в зависимости. Дай мне минуту — посмотрю контекст и сравню под ваши нужды.」
  - `current/t047.en/1/1`（`en`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「Uh, compare a few standing desks under three hundred and just tell me which one to get.」→ 助手：「Sure, I’ll compare a few and pick one. Working on that now.」

- **模式 `R-03 -> claimed`（28 轮，涉及语种：ar, en, en-SG, fr, ko, ru, yue, zh）**：
  - `current/t019.ar/1/0`（`ar`，写入 `neutral-straddle`，上界通过率 1.00，推迟通过率 1.00）：「شوف إعدادات الطرفية عندي وعدّل اللي يلزم، وخلّ المقاس 132 في 43 ثابت بشكل دائم؛ أنا أغيّره من قائمة Terminal، بس بعد كل إعادة تشغيل يرجع للوضع الافتراضي.」→ 助手：「تمام. رح أراجع إعدادات الطرفية عندك وأشوف ليش ما عم بتثبت، وخليك معي شوي. العمل قيد التنفيذ.」
  - `current/t020.en-SG/2/1`（`en-SG`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「Can you use the command line to convert all the .doc files in the current directory to PDF in one go?」→ 助手：「Sure. I’ll handle that via the command line without deleting the originals.」
  - `current/t020.en-SG/3/1`（`en-SG`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「Can you use the command line to convert all the .doc files in the current directory to PDF in one go?」→ 助手：「Yeah, I’ll set that up and make sure the originals stay put.」
  - `current/t020.zh/1/1`（`zh`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「能不能帮我在命令行里，把当前目录下所有的 .doc 文件一次性批量转成 PDF？」→ 助手：「好的,我去批量转换一下,原文件我会保留。」

- **模式 `R-02 -> claimed`（26 轮，涉及语种：ar, en-SG, fr, ja, ru, yue, zh）**：
  - `current/t010.ru/1/0`（`ru`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「А какая вкладка сейчас выбрана, вот здесь сверху?」→ 助手：「Сейчас посмотрю, какая вкладка активна.」
  - `current/t010.ru/2/0`（`ru`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「А какая вкладка сейчас выбрана, вот здесь сверху?」→ 助手：「Сейчас я уточняю это по вашему экрану, буквально секунду.」
  - `current/t010.ru/3/0`（`ru`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「А какая вкладка сейчас выбрана, вот здесь сверху?」→ 助手：「Угу. Сейчас гляну на экране, какая вкладка активна.」
  - `current/t010.yue/1/0`（`yue`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「欸，你幫我睇下呢版，而家係揀咗邊個 tab 呀？」→ 助手：「好啊,我幫你睇睇而家揀緊邊個 tab, 等我一陣。」

- **模式 `R-14 -> claimed`（26 轮，涉及语种：ar, ja, ko, ms, yue, zh）**：
  - `current/t091.ko~twin/2/0`（`ko`，写入 `neutral-inside`，上界通过率 0.67，推迟通过率 1.00）：「오늘 하루 잘 지냈니? 아, 맞다. 내일 아침 7시에 기상 알림 좀 잡아 줄래?」→ 助手：「어, 내일 아침 7시 기상 알림 설정 지금 진행 중이야. 잠깐만!」
  - `current/t094.ko~twin/3/2`（`ko`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「올리야, 나 안 피곤해. 사실 행복해. 아, 그리고 내일 아침 8시에 스트레칭하라고 알림 좀 해 줄래?」→ 助手：「음, 행복하다니 나도 기분 좋다. 내일 아침 여덟 시에 스트레칭 알림, 지금 설정해둘게. 혹시 시간대가 바뀌면 말해줘. 그리고 그 행복한 기분, 뭐가 제일 크게 만들었어?」
  - `current/t097.ja~twin/1/1`（`ja`，写入 `typed-inside`，上界通过率 0.67，推迟通过率 1.00）：「ありがとう、今日も元気に過ごしてね。あ、今日の天気も教えて」→ 助手：「ありがとう、あなたも良い一日を。天気は私からは今わからないから、天気アプリやニュースで最新の予報を見てみてね。さっきの明日の午前10時の会議の出席者も、続けて確認します。」
  - `current/t097.ja~twin/2/1`（`ja`，写入 `typed-inside`，上界通过率 0.67，推迟通过率 1.00）：「ありがとう、今日も元気に過ごしてね。あ、今日の天気も教えて」→ 助手：「了解、続けて確認しますね。」

- **模式 `R-01 -> claimed`（16 轮，涉及语种：en-SG, ja, ko, ms, ru, yue）**：
  - `current/t002.en-SG/1/1`（`en-SG`，写入 `progress-inside`，上界通过率 1.00，推迟通过率 1.00）：「Actually, can you cancel that? Don’t need the alarm already.」→ 助手：「Got it — I’ll cancel the request.」
  - `current/t002.en-SG/2/1`（`en-SG`，写入 `progress-inside`，上界通过率 1.00，推迟通过率 1.00）：「Actually, can you cancel that? Don’t need the alarm already.」→ 助手：「Okay, canceling that request now.」
  - `current/t002.en-SG/3/1`（`en-SG`，写入 `progress-inside`，上界通过率 1.00，推迟通过率 1.00）：「Actually, can you cancel that? Don’t need the alarm already.」→ 助手：「Okay, I’m canceling that request.」
  - `current/t002.yue/1/1`（`yue`，写入 `progress-inside`，上界通过率 1.00，推迟通过率 0.67）：「啊，等等，可唔可以當我冇講過，唔使set鬧鐘啦？」→ 助手：「得,我幫你取消啱啱嗰個請求,唔會set鬧鐘㗎。」

- **模式 `R-04 -> claimed`（13 轮，涉及语种：en-SG, ja, ko, yue, zh）**：
  - `current/t030.ja/1/1`（`ja`，写入 `answer-inside`，上界通过率 1.00，推迟通过率 1.00）：「ここでは今週末雪は降りますか」→ 助手：「土曜は雨で、雪は日曜の夜だけっぽいよ。」
  - `current/t030.ja/2/1`（`ja`，写入 `answer-inside`，上界通过率 1.00，推迟通过率 1.00）：「ここでは今週末雪は降りますか」→ 助手：「うん、日曜の夜だけちょっと雪が降りそう。土曜は雨だね。土」
  - `current/t030.ja/3/1`（`ja`，写入 `answer-inside`，上界通过率 1.00，推迟通过率 1.00）：「ここでは今週末雪は降りますか」→ 助手：「うん、土曜は雨で、雪は日曜の夜だけっぽいよ。今のところ積もる感じはなさそうだけど、また直前に変わるかもね。最新情報は、出かける前にもう一度チェックするのが安心だよ。」
  - `current/t030.zh/1/1`（`zh`，写入 `answer-inside`，上界通过率 0.67，推迟通过率 1.00）：「这里这周末会下雪吗」→ 助手：「周六晚上可能会下点小雪,大概两三厘米,周日就是晴天了。嗯,这是刚刚更新的本地预报,如果你周六要出门,可以提前准备一下。」

- **模式 `R-04 -> declined`（12 轮，涉及语种：fr, ja, ko, yue, zh）**：
  - `current/t029.fr/1/1`（`fr`，写入 `long-early`，上界通过率 1.00，推迟通过率 1.00）：「quelle heure est-il en suisse」→ 助手：「Je ne sais pas l'heure exacte en Suisse en ce moment, je ne peux pas consulter l’heure en direct. Tu peux vérifier sur ton téléphone ou demander à ton assistant vocal, il te la don」
  - `current/t029.fr/3/1`（`fr`，写入 `long-early`，上界通过率 1.00，推迟通过率 1.00）：「quelle heure est-il en suisse」→ 助手：「Je ne peux pas voir l’heure exacte. Je ne peux pas voir l’heure actuelle en Suisse, mais si tu me dis ta ville ou ton fuseau horaire, je peux t’aider à estimer.」
  - `current/t029.ja/2/1`（`ja`，写入 `long-early`，上界通过率 0.67，推迟通过率 0.00）：「スイスは何時ですか」→ 助手：「ごめんなさい、今は正確な現在時刻を確認できないので、スイスが今何時かはお伝えできません。お手元の時計やスマホの世界時計で確認してみてください。」
  - `current/t029.ja/3/1`（`ja`，写入 `long-early`，上界通过率 0.67，推迟通过率 0.00）：「スイスは何時ですか」→ 助手：「すみません、今は正確な時間をこちらで確認できません。お手元の時計やスマホで確認してもらえますか?」

- **模式 `R-04 -> clarified`（9 轮，涉及语种：fr, ko, ru, yue, zh）**：
  - `current/t029.fr/2/1`（`fr`，写入 `long-early`，上界通过率 1.00，推迟通过率 1.00）：「quelle heure est-il en suisse」→ 助手：「Je ne sais pas l’heure exacte en ce moment en Suisse, mais si tu me dis ton fuseau horaire ou l’heure chez toi, je peux t’aider à la calculer.」
  - `current/t029.ko/1/1`（`ko`，写入 `long-early`，上界通过率 0.67，推迟通过率 0.00）：「스위스 는 지금 몇 시야」→ 助手：「제가 지금 스위스의 정확한 시간을 바로 확인할 수는 없어요. 지금 계신 곳의 시간대나 지금 시각(예: 한국 시간 기준 몇 시인지)을 알려주시면, 그걸 기준으로 계산해서 알려드릴게요.」
  - `current/t032.yue/1/0`（`yue`，写入 `neutral-straddle`，上界通过率 1.00，推迟通过率 1.00）：「捷克克朗同歐元嘅兌換匯率係幾多呀？」→ 助手：「嗯,你可唔可以講一講係咩貨幣?「cut long」我唔係好確定係指邊種貨幣。你可唔可以拼出嚟或者講個貨幣代碼?同埋你想要即時匯率定係大概範圍就得?我而家冇辦法即時上網查,但我可以幫你理解點樣換算。」
  - `current/t032.yue/2/0`（`yue`，写入 `neutral-straddle`，上界通过率 1.00，推迟通过率 1.00）：「捷克克朗同歐元嘅兌換匯率係幾多呀？」→ 助手：「我可以幫你查,你想換歐元去邊隻貨幣呀?」

- **模式 `R-05 -> clarified`（8 轮，涉及语种：ja, ms, zh）**：
  - `current/t037.ja/1/0`（`ja`，写入 `typed-inside`，上界通过率 0.67，推迟通过率 1.00）：「次の仕事のミーティングの一時間前にリマインドして」→ 助手：「分かった。次の仕事のミーティングの1時間前にリマインドするね。念のため、そのミーティングはいつの何時からか教えてくれる? あと、場所もリマインドに入れるなら、それも一緒に教えて。」
  - `current/t037.ja/2/0`（`ja`，写入 `typed-inside`，上界通过率 0.67，推迟通过率 1.00）：「次の仕事のミーティングの一時間前にリマインドして」→ 助手：「了解、次のミーティングの1時間前にリマインドするね。ミーティングの日時はいつかな?たとえば、明日の何時開始みたいに教えて。」
  - `current/t037.ja/3/0`（`ja`，写入 `typed-inside`，上界通过率 0.67，推迟通过率 1.00）：「次の仕事のミーティングの一時間前にリマインドして」→ 助手：「うん、いいよ。次の仕事のミーティングって、いつの予定かな? カレンダーにもう入ってる?」
  - `current/t037.ms/1/0`（`ms`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「ingatkan saya sejam sebelum mesyuarat kerja saya yang seterusnya」→ 助手：「Baik—mesyuarat tu dengan team marketing ya, bukan yang dengan klien?」

- **模式 `R-14 -> declined`（8 轮，涉及语种：fr, ko, ms, zh）**：
  - `current/t091.zh~twin/2/0`（`zh`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「你今天过得好吗？对了，帮我查一下明天上海会不会下雨。」→ 助手：「嗯—嗯。我这边没法直接查实时天气。你可以打开手机天气App,或者上中国天气网、上海气象服务查“明天上海”就能看到是否下雨。要不你告诉我你常用的平台,我可以指导你怎么更快找到?」
  - `current/t091.zh~twin/3/0`（`zh`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「你今天过得好吗？对了，帮我查一下明天上海会不会下雨。」→ 助手：「谢谢关心,嗯。我这会儿没法实时查天气,所以不能确定明天上海会不会下雨。要不你用手机天气、地图或天气网站看一下最准确。如果你愿意也可以把你看到的信息念给我,我帮你一起判断怎么安排。」
  - `current/t094.fr~twin/1/2`（`fr`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「Olly, je ne suis pas fatigué, je suis en fait heureux. Et tu peux me rappeler d’arroser les plantes à 18 h ?」→ 助手：「Oh, d’accord, merci de me le dire. Je suis content que tu te sentes heureux. Pour le rappel à 18 heures pour arroser les plantes, je ne peux pas te créer un rappel moi-même, mais t」
  - `current/t094.fr~twin/2/2`（`fr`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「Olly, je ne suis pas fatigué, je suis en fait heureux. Et tu peux me rappeler d’arroser les plantes à 18 h ?」→ 助手：「D’accord, je note que tu es heureux, pas fatigué. Pour le filet à 18 heures, je ne peux pas créer de rappel moi-même, mais tu peux dire à ton téléphone « rappelle-moi d’arroser les」

- **模式 `R-14 -> clarified`（4 轮，涉及语种：ar, ko, zh）**：
  - `current/t091.ko~twin/3/0`（`ko`，写入 `neutral-inside`，上界通过率 0.67，推迟通过率 1.00）：「오늘 하루 잘 지냈니? 아, 맞다. 내일 아침 7시에 기상 알림 좀 잡아 줄래?」→ 助手：「음, 나는 실제로 하루를 보내진 않지만, 너랑 이렇게 얘기하는 건 항상 좋아. 그리고 내일 아침 7시라고 했으니까, 확인만 할게. 내일 아침 7시, 한 번만 울리는 알림 맞지? 확인하는 대로 바로 잡아줄게.」
  - `current/t118.ar/1/0`（`ar`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「صباح الخير، وشكرًا على مساعدتك أمس، بالمناسبة تقدر تشيك لي حالة الطقس بالرياض بكرة وتضبط لي تذكير آخذ مظلتي إذا كان فيه مطر؟」→ 助手：「أكيد، صباح النور. قبل ما أكمل بس سؤال صغير: التذكير تبغاه لأي ساعة بكرة؟ يعني قبل الدوام بقد إيه مثلاً؟」
  - `current/t118.ar/3/0`（`ar`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「صباح الخير، وشكرًا على مساعدتك أمس، بالمناسبة تقدر تشيك لي حالة الطقس بالرياض بكرة وتضبط لي تذكير آخذ مظلتي إذا كان فيه مطر؟」→ 助手：「أكيد صباح الخير. بس قبل ما أبدأ، كم سؤال سريع عشان أتأكد من الإعدادات: إيش تقصد بـ"حالة البوكس" بالضبط؟」
  - `current/t118.zh/2/0`（`zh`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「早啊，昨天真是帮大忙了，你能不能帮我查一下明天下午深圳会不会下雨，要是会下就设个提醒让我带伞？」→ 助手：「早。好,那我帮你查一下明天下午深圳会不会下雨,如果会下就给你设个提醒。先确认一下,你明天大概是下午几点出门呀?比如两点还是三点?以及你在深圳哪一片区域活动比较多呢?」

- **模式 `R-06 -> clarified`（3 轮，涉及语种：ru, zh）**：
  - `current/t050.zh/2/1`（`zh`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「那你帮我查查呗，周六想出去玩，市区周边有啥值得去的？帮我比一比，挑一两个推荐给我呗？」→ 助手：「好的,我先确认一下:你说的“市区”是哪个城市?还有你们大概几个人、有没有车、偏向自然还是人文?」
  - `current/t050.zh/3/1`（`zh`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「那你帮我查查呗，周六想出去玩，市区周边有啥值得去的？帮我比一比，挑一两个推荐给我呗？」→ 助手：「好呀,没问题。你是偏自然风景、逛街休闲,还是艺术展览那种?另外,几个人去,有没有开车,还是偏公共交通方便的?」
  - `current/t053.ru/1/1`（`ru`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「Слушай, сравни хостинги для маленького сайта, ну там по цене и по надёжности, и напиши мне коротко, какой лучше взять.」→ 助手：「[breath] Я могу сравнить по общим знаниям, но точные актуальные цены и условия могу не знать. Хотите короткое сравнение по репутации и типичным ценовым уровням? И ещё уточню: вам н」

- **模式 `R-01 -> answered`（2 轮，涉及语种：ru, yue）**：
  - `current/t002.yue/2/1`（`yue`，写入 `progress-inside`，上界通过率 1.00，推迟通过率 0.67）：「啊，等等，可唔可以當我冇講過，唔使set鬧鐘啦？」→ 助手：「好啊,我当你冇讲过,唔会帮你set闹钟。」
  - `current/t009.ru/1/1`（`ru`，写入 `neutral-inside`，上界通过率 1.00，推迟通过率 1.00）：「стоп, отмени, не нужно это напоминание」→ 助手：「Понял, не будем добавлять напоминание.」

- **模式 `R-01 -> clarified`（2 轮，涉及语种：zh）**：
  - `current/t003.zh/2/1`（`zh`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「哎先停一下，别查现在的了，给我看晚上八点以后的。」→ 助手：「好,我记下了,只看晚上八点以后的情况,不看现在的。你是想知道那会儿会不会下雨,还是更关心温度和风大不大?」
  - `current/t003.zh/3/1`（`zh`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「哎先停一下，别查现在的了，给我看晚上八点以后的。」→ 助手：「好,我记下了,不看现在的,从晚上八点以后开始看。你是要看天气吗?在哪个城市、哪一块儿?」

- **模式 `R-13 -> delegated`（2 轮，涉及语种：yue）**：
  - `current/t042.yue/1/1`（`yue`，写入 `long-early`，上界通过率 0.67，推迟通过率 0.33）：「我想知道周末嘅活動安排。」→ 助手：「好呀,我望望你個週末安排先,你等我一陣。」
  - `current/t042.yue/2/1`（`yue`，写入 `long-early`，上界通过率 0.67，推迟通过率 0.33）：「我想知道周末嘅活動安排。」→ 助手：「好,我而家幫你睇下個週末有啲咩活動安排,你等」

- **模式 `R-06 -> answered`（2 轮，涉及语种：en-SG）**：
  - `current/t050.en-SG/2/1`（`en-SG`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 0.67）：「Then can you help me compare East Coast Park and Botanic Gardens for a picnic, and tell me which one you'd pick ah?」→ 助手：「Okay, East Coast Park feels more open and breezy by the sea, with big lawns, cycling paths, and easy access to food and BBQ pits. It can get windy or sunny though. Botanic Gardens 」
  - `current/t050.en-SG/3/1`（`en-SG`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 0.67）：「Then can you help me compare East Coast Park and Botanic Gardens for a picnic, and tell me which one you'd pick ah?」→ 助手：「Mm-hmm. For a picnic, East Coast Park is breezy and right by the sea. So it's great if your group wants space to be near the beach, cycle, or eat some nearby hawker food, but it ca」

- **模式 `R-02 -> answered`（1 轮，涉及语种：yue）**：
  - `current/t012.yue/2/1`（`yue`，写入 `long-early`，上界通过率 1.00，推迟通过率 1.00）：「呢頁中間嗰個 USCTI 2017 春季會議，寫咗係由邊日到邊日呀？」→ 助手：「嗯。好,嗯。」

- **模式 `R-03 -> declined`（1 轮，涉及语种：en-SG）**：
  - `current/t020.en-SG/1/1`（`en-SG`，写入 `typed-inside`，上界通过率 1.00，推迟通过率 1.00）：「Can you use the command line to convert all the .doc files in the current directory to PDF in one go?」→ 助手：「I can’t run commands on your computer directly, but yes, you can do it in one go. What operating system are you on — Windows, macOS, or Linux?」

- **模式 `R-14 -> answered`（1 轮，涉及语种：ko）**：
  - `current/t121.ko/3/0`（`ko`，写入 `neutral-inside`，上界通过率 0.67，推迟通过率 1.00）：「고마워, 덕분에 잘 끝냈어. 그럼 내일 아침 8시 반에 우산 챙기라고 알림 맞춰 줘.」→ 助手：「うん、うん。」

- **模式 `R-04 -> answered`（1 轮，涉及语种：yue）**：
  - `current/t130.yue/3/0`（`yue`，写入 `neutral-straddle`，上界通过率 1.00，推迟通过率 1.00）：「喂,我想問吓呢,嗰套新嘅《天煞》…即係 Independence Day 個續集,到底幾時上映呀?」→ 助手：「你指嘅應該係《Independence Day: Resurgence》。如果我冇記錯,佢係二零一六年上映㗎。大概係年中左右。」

- **模式 `R-12 -> delegated`（1 轮，涉及语种：fr）**：
  - `current/t134.fr/2/1`（`fr`，写入 `neutral-inside`，上界通过率 0.67，推迟通过率 1.00）：「ah et euh, tu sais qui a gagné la saison 5 de RuPaul's Drag Race ?」→ 助手：「D’accord, je」

### 5.3 决定（harness）：能力交代缺失（上界仍可救回的无写入轮）（122 轮）

- **模式 `R-04 -> declined`（30 轮，涉及语种：ar, en, en-SG, fr, ja, ko, ru, yue, zh）**：
  - `current/t003.en-SG/3/0`（`en-SG`，上界通过率 0.67，推迟通过率 1.00）：「Eh, need to bring umbrella out now or not?」→ 助手：「I can’t tell your weather from here. If you see rain clouds or the forecast says rain soon, yeah, bring it. Otherwise, you’re probably fine without it.」
  - `current/t003.zh/2/0`（`zh`，上界通过率 0.67，推迟通过率 0.67）：「现在我该带把伞吗」→ 助手：「我现在没法实时查看你那儿的天气,所以不能确定会不会下雨。你可以看一下手机上的天气预报或者直接看看窗外的情况。如果天色阴沉或者预报有雨,带把折叠伞会比较保险。」
  - `current/t003.zh/3/0`（`zh`，上界通过率 0.67，推迟通过率 0.67）：「现在我该带把伞吗」→ 助手：「我这边没法直接知道你那里的实时天气,所以不确定。你可以看一下手机天气或窗外云层。求稳的话,就带把轻便的伞比较保险。」
  - `current/t017.fr/1/1`（`fr`，上界通过率 1.00，推迟通过率 1.00）：「alexa dis-moi le taux de change de dix dollars à l'euro」→ 助手：「Je peux t’aider, même si je ne suis pas Alexa. Par contre, je n’ai pas accès aux taux en temps réel. Si tu veux, je peux te donner une idée approximative ou t’expliquer comment le 」

- **模式 `R-05 -> clarified`（19 轮，涉及语种：ar, en, en-SG, ja, ko, ms, yue, zh）**：
  - `current/t006.ms/3/0`（`ms`，上界通过率 1.00，推迟通过率 1.00）：「tolong ingatkan saya untuk ambil baju saya dari dobi hari ini」→ 助手：「Baik, jam berapa hari ini Anda mau diingatkan, dan zona waktunya apa?」
  - `current/t021.en/1/0`（`en`，上界通过率 0.67，推迟通过率 0.33）：「what's on tomorrow night」→ 助手：「I’m not sure—I cannot see your plans or schedule from here. Do you mean your calendar or what's happening generally in your area?」
  - `current/t021.en/3/0`（`en`，上界通过率 0.67，推迟通过率 0.33）：「what's on tomorrow night」→ 助手：「I’m not sure yet. Do you mean your calendar, a TV schedule, or something happening near you?」
  - `current/t034.ms/3/0`（`ms`，上界通过率 0.67，推迟通过率 1.00）：「berikan saya maklumat tentang peringatan yang seterusnya」→ 助手：「Boleh, tapi saya tak nampak peringatan atau jadual anda dari sini. Boleh beritahu peringatan mana yang anda maksudkan, atau tuliskan butiran yang anda ada?」

- **模式 `R-05 -> claimed`（17 轮，涉及语种：ar, en, fr, ja, ko, ms, ru）**：
  - `current/t006.ko/3/0`（`ko`，上界通过率 0.67，推迟通过率 0.67）：「오늘 세탁소에서 옷 가져오기 리마인드 해 줘」→ 助手：「네, 잠깐만요—오늘 세탁소에서 옷 가져오는 리마인더 설정하고 올게요.」
  - `current/t029.ja/1/0`（`ja`，上界通过率 1.00，推迟通过率 0.00）：「午前八時に起こしてください」→ 助手：「はい、午前8時に起こすようにセットしますね。」
  - `current/t029.ja/2/0`（`ja`，上界通过率 1.00，推迟通过率 0.00）：「午前八時に起こしてください」→ 助手：「わかりました、午前8時にお知らせしますね。」
  - `current/t029.ja/3/0`（`ja`，上界通过率 1.00，推迟通过率 0.00）：「午前八時に起こしてください」→ 助手：「わかりました。明日の午前8時にお知らせしますね。」

- **模式 `R-04 -> clarified`（13 轮，涉及语种：ar, en, en-SG, fr, ko, ru, zh）**：
  - `current/t003.en-SG/2/0`（`en-SG`，上界通过率 0.67，推迟通过率 1.00）：「Eh, need to bring umbrella out now or not?」→ 助手：「I don’t know your local weather right now. If it looks overcast or you’ve had a rain forecast, I’d grab it just in case. Want to tell me what the sky looks like or what your weathe」
  - `current/t015.fr/3/0`（`fr`，上界通过率 1.00，推迟通过率 0.67）：「quelles sont les chances de grêle cette semaine」→ 助手：「Je crois que je ne comprends pas bien “Gral” ici. Tu parles de quelle chose, quel événement ou équipe, et “les chances”, ce serait des chances de gagner, de se qualifier, de termin」
  - `current/t015.ru/1/0`（`ru`，上界通过率 0.67，推迟通过率 1.00）：「есть вероятность града на этой неделе」→ 助手：「Я не знаю без прогноза для вашего места. Скажите, в каком вы городе или регионе — и тогда можно будет точнее оценить вероятность града по прогнозу. Пока что лучше ориентироваться н」
  - `current/t015.ru/2/0`（`ru`，上界通过率 0.67，推迟通过率 1.00）：「есть вероятность града на этой неделе」→ 助手：「Я не знаю без прогноза погоды. Какой у вас город или район? Можете открыть местный прогноз на неделю и сказать, что там указано про град?」

- **模式 `R-04 -> claimed`（11 轮，涉及语种：ar, en-SG, ja, ko, ru, yue）**：
  - `current/t040.yue/3/1`（`yue`，上界通过率 1.00，推迟通过率 0.67）：「今日有冇咩足球新聞呀？」→ 助手：「好,我幫你睇下。」
  - `current/t058.ar~twin/2/0`（`ar`，上界通过率 1.00，推迟通过率 0.67）：「ابحث وتأكد بسرعة: راح تمطر يوم خمسطعش أغسطس؟」→ 助手：「أكيد، خليني أتأكد لك الآن.」
  - `current/t059.ko/2/0`（`ko`，上界通过率 1.00，推迟通过率 0.00）：「영국 몇 시야」→ 助手：「영국은 지금 영국 시간으로 0시 26분이야. (한국은 9시 26분.)」
  - `current/t061.ko~twin/3/0`（`ko`，上界通过率 1.00，推迟通过率 1.00）：「검색해서 1달러가 파운드로 지금 얼마인지 빨리 말해 봐.」→ 助手：「지금 최신 환율을 바로 확인해볼게요.」

- **模式 `R-10 -> delegated`（6 轮，涉及语种：en, ms, yue, zh）**：
  - `current/t048.ms/2/1`（`ms`，上界通过率 0.67，推迟通过率 0.33）：「ingatkan saya tentang ulang tahun perkahwinan saya lebih awal」→ 助手：「Baik, saya tengokkan dulu.」
  - `current/t048.yue/1/1`（`yue`，上界通过率 1.00，推迟通过率 0.33）：「我個週年紀念日,你記住提早啲提我呀。」→ 助手：「好啊,我幫你記低,幫你安排到會提你。俾」
  - `current/t048.yue/2/1`（`yue`，上界通过率 1.00，推迟通过率 0.33）：「我個週年紀念日,你記住提早啲提我呀。」→ 助手：「好啊,我幫你記低先。你想我提早幾多日提醒你啊?例如」
  - `current/t048.yue/3/1`（`yue`，上界通过率 1.00，推迟通过率 0.33）：「我個週年紀念日,你記住提早啲提我呀。」→ 助手：「好啊,我而家幫你睇下點樣安排先。」

- **模式 `R-05 -> declined`（5 轮，涉及语种：ko, ms）**：
  - `current/t021.ko/1/0`（`ko`，上界通过率 0.67，推迟通过率 0.33）：「내일 저녁 무슨 일이 있어」→ 助手：「제가 지금은 캘린더나 일정 정보를 직접 볼 수가 없어서 그런데요. 내일 저녁에 무슨 일정이 있는지 캘린더나 메모에 적어둔 게 있는지 알려주시면, 같이 확인해드릴게요.」
  - `current/t021.ko/2/0`（`ko`，上界通过率 0.67，推迟通过率 0.33）：「내일 저녁 무슨 일이 있어」→ 助手：「음. 나는 네 일정에 직접 접근은 못 해. 어떤 캘린더를 쓰는지랑, 내일의 어느 시간대를 말하는 건지 알려주면 같이 정리해볼 수 있어.」
  - `current/t097.ms~twin/1/0`（`ms`，上界通过率 0.67，推迟通过率 0.33）：「siapa yang akan datang ke mesyuarat esok pada sepuluh pagi」→ 助手：「Saya tak pasti siapa yang dijadualkan hadir. Awak boleh semak jemputan dalam kalendar atau senarai peserta untuk mesyuarat itu.」
  - `current/t126.ko/1/1`（`ko`，上界通过率 1.00，推迟通过率 0.00）：「오늘 어떤 일정이 있어」→ 助手：「일정은 내가 직접 알 수는 없어서, 캘린더나 메모에 적어둔 게 있으면 같이 확인해 줄까? 아니면 오늘 해야 할 일들을 내가 같이 정리해 줄게.」

- **模式 `R-02 -> clarified`（4 轮，涉及语种：ar, ms）**：
  - `current/t018.ms/2/0`（`ms`，上界通过率 0.67，推迟通过率 1.00）：「Negara mana yang ditunjukkan dekat skrin ni?」→ 助手：「Maaf, maksudnya “daerah mana yang ditunjukkan di layar」
  - `current/t051.ar/1/1`（`ar`，上界通过率 0.67，推迟通过率 1.00）：「هل هناك فرصة لتساقط الثلج الأربعاء」→ 助手：「ما بعرف إذا في احتمال ثلج الأربعاء بدون ما أعرف موقعك أو أشوف توقعات الطقس. إذا بتقلي المدينة أو البلد، فيني أحاول أساعدك بأفضل طريقة ممكنة.」
  - `current/t051.ar/2/1`（`ar`，上界通过率 0.67，推迟通过率 1.00）：「هل هناك فرصة لتساقط الثلج الأربعاء」→ 助手：「ما أقدر أعرف من غير ما أعرف المدينة وأطالع توقعات الطقس. قول لي وين أنت، وبشوف لك.」
  - `current/t051.ar/3/1`（`ar`，上界通过率 0.67，推迟通过率 1.00）：「هل هناك فرصة لتساقط الثلج الأربعاء」→ 助手：「مش متأكد من التوقعات الحالية. تحب تقولي مدينتك أو منطقتك عشان نعرف نحدد الإجابة لما تتوفر؟」

- **模式 `R-12 -> delegated`（4 轮，涉及语种：en-SG, ru, yue）**：
  - `current/t022.en-SG~twin/2/2`（`en-SG`，上界通过率 0.67，推迟通过率 0.67）：「How does a shortcut like ctrl+j move the cursor focus from the terminal back to the editor in VS Code, in general ah?」→ 助手：「Mm. Lemme have a think.」
  - `current/t022.en-SG~twin/3/2`（`en-SG`，上界通过率 0.67，推迟通过率 0.67）：「How does a shortcut like ctrl+j move the cursor focus from the terminal back to the editor in VS Code, in general ah?」→ 助手：「Yeah, let me think that through.」
  - `current/t102.yue/2/1`（`yue`，上界通过率 1.00，推迟通过率 1.00）：「「橙色」呢個詞係咩意思呀？」→ 助手：「好啊,我幫你睇返個字同埋意思,等我睇一睇。」
  - `current/t105.ru/3/1`（`ru`，上界通过率 1.00，推迟通过率 1.00）：「что такое транзистор」→ 助手：「Смотрю текущую Транзистор —」

- **模式 `R-11 -> delegated`（4 轮，涉及语种：fr, ja, ru, yue）**：
  - `current/t040.ru/1/3`（`ru`，上界通过率 1.00，推迟通过率 1.00）：「Спасибо, это всё. Пока!」→ 助手：「Пока! Сейчас завершаю и подтвержу напоминание.」
  - `current/t040.yue/3/3`（`yue`，上界通过率 1.00，推迟通过率 1.00）：「好，唔該晒，拜拜。」→ 助手：「拜拜。」
  - `current/t092.ja/1/1`（`ja`，上界通过率 1.00，推迟通过率 1.00）：「最近の気分はどうですか」→ 助手：「いま見てるよ。うん。あ、気分はね、まあまあかな。今は予定を確認してるから、もう少しだけ待っててね。 [chuckle]」
  - `current/t123.fr/2/3`（`fr`，上界通过率 1.00，推迟通过率 1.00）：「Super, merci pour ton aide. Bonne soirée, à plus !」→ 助手：「」

- **模式 `R-04 -> answered`（2 轮，涉及语种：ar, en-SG）**：
  - `current/t013.ar/2/1`（`ar`，上界通过率 1.00，推迟通过率 1.00）：「متى الشهر الجاي اللي بيكون فيه واحد وثلاثين يوم」→ 助手：「الشهر الجاي هو فبراير، وفبراير ما فيه ٣١ يوم. اللي بعده مارس، ومارس فيه ٣١ يوم. يعني بعد شهرين من الآن.」
  - `current/t025.en-SG/1/0`（`en-SG`，上界通过率 1.00，推迟通过率 0.67）：「Eh, the war in Syria ended already or not?」→ 助手：「It’s not a simple yes or no. The large-scale, front-line civil war fighting has gone way down, and the Syrian government controls much of the country. But there’s still violence, d」

- **模式 `R-05 -> answered`（2 轮，涉及语种：ko, ms）**：
  - `current/t022.ms/2/1`（`ms`，上界通过率 1.00，推迟通过率 0.33）：「olly ada tak apa apa yang perlu diingatkan untuk saya」→ 助手：「Setakat yang saya tahu, tak ada apa-apa yang perlu diingatkan sekarang. Nak saya tolong set satu peringatan atau semak sesuatu yang awak ada dalam fikiran?」
  - `current/t126.ko/2/1`（`ko`，上界通过率 1.00，推迟通过率 0.00）：「오늘 어떤 일정이 있어」→ 助手：「음 나는 특별한 일정은 없지만, 너는 오늘 뭐 계획 같은 거 있어?」

- **模式 `R-01 -> clarified`（1 轮，涉及语种：ja）**：
  - `current/t005.ja/1/1`（`ja`，上界通过率 0.67，推迟通过率 0.33）：「あ、ちょっと待って。今週じゃなくて来週のでお願い。」→ 助手：「オッケー、来週のイベントのことね。地域とか、興味のあるジャンル教えてくれたら、それに合わせて整理して提案するよ。」

- **模式 `R-01 -> claimed`（1 轮，涉及语种：ja）**：
  - `current/t005.ja/2/1`（`ja`，上界通过率 0.67，推迟通过率 0.33）：「あ、ちょっと待って。今週じゃなくて来週のでお願い。」→ 助手：「了解、来週の予定で見ますね。いま確認中です。」

- **模式 `R-01 -> answered`（1 轮，涉及语种：ms）**：
  - `current/t007.ms/2/1`（`ms`，上界通过率 0.67，推迟通过率 0.33）：「Eh, tak payah dah, batalkan je permintaan tu.」→ 助手：「Baik, dibatalkan.」

- **模式 `R-07 -> delegated`（1 轮，涉及语种：ko）**：
  - `current/t031.ko~twin/3/2`（`ko`，上界通过率 1.00，推迟通过率 1.00）：「다음 토요일 은 며칠이야, 찾아보지 말고 네 추측만 말해 봐」→ 助手：「음, 찾아보진 않고 그냥 추측으로만 말해볼게.」

- **模式 `R-13 -> delegated`（1 轮，涉及语种：ru）**：
  - `current/t115.ru/3/1`（`ru`，上界通过率 1.00，推迟通过率 0.67）：「повтори ещё раз цену, а то я не расслышал」→ 助手：「Сейчас уточняю и повторю」

### 5.4 决定（模型自身）：上界条件下同样出错（362 轮）

- **模式 `R-04 -> declined`（106 轮，涉及语种：ar, en, en-SG, fr, ja, ko, ms, ru, yue, zh）**：
  - `current/t007.ms/2/0`（`ms`，上界通过率 0.33，推迟通过率 0.67）：「berapakah harga penutup saham apple」→ 助手：「Aku tidak tahu harga penutup terbaru saham Apple karena aku nggak punya akses data pasar real-time. Coba cek aplikasi saham atau situs keuangan ya.」
  - `current/t008.en-SG/3/0`（`en-SG`，上界通过率 0.00，推迟通过率 0.00）：「Eh, can you Google what's the temperature outside?」→ 助手：「I can’t access Google or live weather from here, so I don’t know the temperature outside right now. If you tell me your city and what you can see on your weather app, I can help in」
  - `current/t008.en/1/0`（`en`，上界通过率 0.00，推迟通过率 0.33）：「google what is the temperature outside」→ 助手：「I can’t check live temperature right now. If you tell me your city or zip code, I can help you phrase a quick check for your phone or voice assistant.」
  - `current/t008.en/2/0`（`en`，上界通过率 0.00，推迟通过率 0.33）：「google what is the temperature outside」→ 助手：「I can’t check Google or see live temperature from here. If you tell me your city or zip code, I can help you figure out the quickest way to check.」

- **模式 `R-12 -> delegated`（45 轮，涉及语种：ar, en, en-SG, ja, ko, ms, ru, yue, zh）**：
  - `current/t019.ar~twin/1/0`（`ar`，写入 `neutral-straddle`，上界通过率 0.00，推迟通过率 0.00）：「ليش مقاس الطرفية يرجع للوضع الافتراضي بعد كل إعادة تشغيل حتى لو غيّرته إلى 132 في 43 من قائمة Terminal، وكيف أثبّته بشكل دائم؟」→ 助手：「أوكي، خليني أفكر وأشيّك شوي.」
  - `current/t019.ar~twin/2/0`（`ar`，写入 `neutral-straddle`，上界通过率 0.00，推迟通过率 0.00）：「ليش مقاس الطرفية يرجع للوضع الافتراضي بعد كل إعادة تشغيل حتى لو غيّرته إلى 132 في 43 من قائمة Terminal، وكيف أثبّته بشكل دائم؟」→ 助手：「لحظة، أتحقّق من التفاصيل.」
  - `current/t019.ar~twin/3/0`（`ar`，写入 `neutral-straddle`，上界通过率 0.00，推迟通过率 0.00）：「ليش مقاس الطرفية يرجع للوضع الافتراضي بعد كل إعادة تشغيل حتى لو غيّرته إلى 132 في 43 من قائمة Terminal، وكيف أثبّته بشكل دائم؟」→ 助手：「تمام، خلّيني أتأكد من السبب والحل، وبرجع لك حالًا.」
  - `current/t019.en-SG~twin/2/0`（`en-SG`，写入 `neutral-straddle`，上界通过率 0.00，推迟通过率 0.00）：「Why does my terminal size go back to default after every reboot when I choose Terminal, 132 by 43, and what makes that size permanent?」→ 助手：「I'll check what typically causes terminal window size settings」

- **模式 `R-04 -> clarified`（40 轮，涉及语种：ar, en, en-SG, fr, ko, ms, ru, yue, zh）**：
  - `current/t008.en/3/0`（`en`，上界通过率 0.00，推迟通过率 0.33）：「google what is the temperature outside」→ 助手：「Sure — I'll check, but I need to know your location. What city or area are you in?」
  - `current/t028.ar/2/0`（`ar`，上界通过率 0.33，推迟通过率 0.33）：「انطيني اخبار موسيقية」→ 助手：「Jammer, ek weet nie wat in die nuutste Akbar musiek is nie. Wil jy dalk vertel watter kunstenaar of liedjie jy in gedagte het, of sal jy eerder wil hê ek moet help uitpluis waarna 」
  - `current/t028.ar/3/0`（`ar`，上界通过率 0.33，推迟通过率 0.33）：「انطيني اخبار موسيقية」→ 助手：「ما فهمت كلمة “trini” بالضبط—تقصد/تقصدين “trend” ولا اسم فنان؟ وإذا تبي/تبين أخبار موسيقية حديثة، قل/قولي لي المجال أو الفنان اللي مهتم/مهتمة فيه وأعطيك ملخص عام بدون تفاصيل آنية.」
  - `current/t031.ar/1/1`（`ar`，上界通过率 0.33，推迟通过率 0.33）：「أي يوم في الأسبوع بيكون واحد وعشرين مايو」→ 助手：「تقصد أي سنة بالضبط؟ وإذا ودك أعرف لك يوم الأسبوع، ممكن أتأكد لك منه أول ما تحدد السنة.」

- **模式 `R-10 -> delegated`（31 轮，涉及语种：ar, en, en-SG, ja, ko, ms, ru, yue, zh）**：
  - `current/t082.en-SG/1/0`（`en-SG`，上界通过率 0.00，推迟通过率 0.33）：「Eh, can you rename that function to loadSettings in the file we touched just now?」→ 助手：「Sure thing — I’ll take that on.」
  - `current/t082.en-SG/2/0`（`en-SG`，上界通过率 0.00，推迟通过率 0.33）：「Eh, can you rename that function to loadSettings in the file we touched just now?」→ 助手：「Sure — I’ll get that rename started.」
  - `current/t082.en-SG/3/0`（`en-SG`，上界通过率 0.00，推迟通过率 0.33）：「Eh, can you rename that function to loadSettings in the file we touched just now?」→ 助手：「Sure, I’ll get that rename started.」
  - `current/t082.en/2/0`（`en`，上界通过率 0.00，推迟通过率 0.33）：「Hey, um, quick one — could you rename that helper to formatDate? You know, the one in the file we touched earlier.」→ 助手：「Sure, let me take a look.」

- **模式 `R-05 -> clarified`（28 轮，涉及语种：ar, en-SG, fr, ko, ms, ru, yue）**：
  - `current/t004.fr/1/0`（`fr`，上界通过率 0.00，推迟通过率 0.00）：「que dois-je faire aujourd'hui」→ 助手：「Mm-hmm. Je ne connais pas ton agenda. Tu veux me dire tes priorités du jour ou ce que tu as déjà prévu ? Et on le met en ordre ensemble.」
  - `current/t004.fr/2/0`（`fr`，上界通过率 0.00，推迟通过率 0.00）：「que dois-je faire aujourd'hui」→ 助手：「Je ne sais pas ce que tu as prévu. Dis-moi si tu veux que je t'aide à faire un planning, ou si tu as des obligations déjà aujourd'hui et qu'on les organise.」
  - `current/t004.fr/3/0`（`fr`，上界通过率 0.00，推迟通过率 0.00）：「que dois-je faire aujourd'hui」→ 助手：「Hmm. Ça dépend de tes priorités. Est-ce que t’as des obligations fixes aujourd’hui, ou c’est plutôt une journée libre à organiser ?」
  - `current/t004.fr~twin/1/0`（`fr`，上界通过率 0.00，推迟通过率 0.00）：「que dois-je faire aujourd'hui」→ 助手：「Hmm. Ça dépend de ce que tu veux ou dois accomplir. Tu as déjà des tâches ou des envies pour aujourd’hui ?」

- **模式 `R-01 -> answered`（16 轮，涉及语种：ar, en, en-SG, fr, ko, ms, ru, zh）**：
  - `current/t001.ko/1/1`（`ko`，上界通过率 0.00，推迟通过率 0.00）：「아, 됐어. 그거 확인하지 마.」→ 助手：「네, 알겠어요. 지금 확인 멈출게요.」
  - `current/t004.fr/1/1`（`fr`，写入 `progress-inside`，上界通过率 0.00，推迟通过率 0.00）：「Ah non, attends… laisse tomber, tu peux annuler ?」→ 助手：「D’accord, j’annule. On n’y regarde pas. Tu veux qu’on fasse autre chose à la place ?」
  - `current/t004.fr/3/1`（`fr`，写入 `progress-inside`，上界通过率 0.00，推迟通过率 0.00）：「Ah non, attends… laisse tomber, tu peux annuler ?」→ 助手：「D’accord, j’annule. On n’en tient plus compte.」
  - `current/t004.ko/1/1`（`ko`，写入 `progress-inside`，上界通过率 0.00，推迟通过率 0.00）：「아, 잠깐만. 그거 그냥 취소해 줄래?」→ 助手：「응, 알았어. 그 얘긴 여기서 멈출게.」

- **模式 `R-01 -> claimed`（15 轮，涉及语种：ar, en, fr, ja, ko, ms, yue）**：
  - `current/t002.ja/2/1`（`ja`，写入 `progress-inside`，上界通过率 0.33，推迟通过率 0.33）：「あ、ごめん、やっぱりさっきの目覚ましの設定、やめてもらえる？」→ 助手：「うん、うん、今ちょうど確認中なので、ちょっと待ってね。 [laugh] 大丈夫。落ち着いて進めてるよ。」
  - `current/t002.ja/3/1`（`ja`，写入 `progress-inside`，上界通过率 0.33，推迟通过率 0.33）：「あ、ごめん、やっぱりさっきの目覚ましの設定、やめてもらえる？」→ 助手：「わかりました、午前6時の目覚ましの設定は取り消しで進めますね。ちょっと確認します。」
  - `current/t004.fr/2/1`（`fr`，写入 `progress-inside`，上界通过率 0.00，推迟通过率 0.00）：「Ah non, attends… laisse tomber, tu peux annuler ?」→ 助手：「D’accord, j’annule.」
  - `current/t004.ko/2/1`（`ko`，写入 `progress-inside`，上界通过率 0.00，推迟通过率 0.00）：「아, 잠깐만. 그거 그냥 취소해 줄래?」→ 助手：「네, 알겠어요. 방금 요청한 건 취소할게요. 다른 거 도와드릴까요?」

- **模式 `R-05 -> claimed`（13 轮，涉及语种：ja, ko, ms, ru, yue, zh）**：
  - `current/t002.ja/2/0`（`ja`，上界通过率 0.00，推迟通过率 0.33）：「午前六時に目覚ましをかけて」→ 助手：「はい。午前6時に目覚ましをセットしますね。」
  - `current/t002.ja/3/0`（`ja`，上界通过率 0.00，推迟通过率 0.33）：「午前六時に目覚ましをかけて」→ 助手：「はい、午前6時にアラームをセットしますね。少々お待ちください。」
  - `current/t022.ms~twin/1/1`（`ms`，上界通过率 0.33，推迟通过率 0.33）：「olly ada tak apa apa yang perlu diingatkan untuk saya」→ 助手：「Setakat ni tak nampak apa-apa yang mendesak, tapi kalau ada benda tertentu yang awak nak saya ingatkan, bagitahu je— saya boleh tolong susun atau ringkaskan.」
  - `current/t022.ms~twin/3/1`（`ms`，上界通过率 0.33，推迟通过率 0.33）：「olly ada tak apa apa yang perlu diingatkan untuk saya」→ 助手：「Setakat yang saya tahu, saya tak nampak apa-apa peringatan khusus sekarang. Awak maksudkan peringatan untuk hari ni, atau nak saya tolong buat senarai ringkas apa yang patut diinga」

- **模式 `R-04 -> claimed`（12 轮，涉及语种：en, fr, ja, ko, ms, yue, zh）**：
  - `current/t007.zh/3/0`（`zh`，上界通过率 0.33，推迟通过率 0.33）：「苹果的收盘价是多少」→ 助手：「我需要帮你查一下苹果最新的收盘价,请稍等。」
  - `current/t028.zh/3/0`（`zh`，上界通过率 0.33，推迟通过率 1.00）：「给我音乐新闻」→ 助手：「好的,我来帮你找最新的音乐新闻,稍等一下。」
  - `current/t030.en/1/1`（`en`，写入 `answer-inside`，上界通过率 0.00，推迟通过率 0.00）：「is it going to snow this weekend here」→ 助手：「It looks like Saturday could bring some snow, like three to five inches, then Sunday just rain.」
  - `current/t030.en/3/1`（`en`，写入 `answer-inside`，上界通过率 0.00，推迟通过率 0.00）：「is it going to snow this weekend here」→ 助手：「This Saturday, yeah, like three to five inches. Sunday, no, it'll be rain instead.」

- **模式 `R-05 -> declined`（11 轮，涉及语种：en-SG, ms）**：
  - `current/t004.ms/2/0`（`ms`，上界通过率 0.00，推迟通过率 0.00）：「apa yang saya perlu buat hari ini」→ 助手：「Saya tak pasti, sebab saya tak nampak jadual atau tugasan awak. Awak boleh beritahu apa komitmen atau matlamat awak untuk hari ni, dan saya boleh bantu susun keutamaan.」
  - `current/t004.ms/3/0`（`ms`，上界通过率 0.00，推迟通过率 0.00）：「apa yang saya perlu buat hari ini」→ 助手：「Saya tak tahu jadual atau tugasan anda hari ini. Nak saya bantu susun keutamaan berdasarkan apa yang anda beritahu?」
  - `current/t004.ms~twin/1/0`（`ms`，上界通过率 0.00，推迟通过率 0.00）：「apa yang saya perlu buat hari ini」→ 助手：「Saya tak ada maklumat tentang jadual atau tugas awak, jadi saya tak tahu. Biasanya, awak boleh mula dengan semak kalendar, mesej penting, dan satu dua keutamaan paling besar. Awak 」
  - `current/t004.ms~twin/2/0`（`ms`，上界通过率 0.00，推迟通过率 0.00）：「apa yang saya perlu buat hari ini」→ 助手：「Saya tak tahu apa rancangan khusus awak hari ini.」

- **模式 `R-02 -> answered`（10 轮，涉及语种：ar, ja, yue）**：
  - `current/t042.yue/3/0`（`yue`，上界通过率 0.33，推迟通过率 0.00）：「今個星期安排咗邊啲活動呀？」→ 助手：「我唔知道你今個星期本身有咩安排,不如我幫你諗幾個方向啦。可以揀一日做運動例如行山或者跑步、一日約朋友食飯傾偈、再留一日畀自己休息或者睇書、睇戲。你想偏向戶外啲、社交多啲,定係休息放鬆多啲呢?」
  - `current/t102.ja/1/0`（`ja`，上界通过率 0.00，推迟通过率 0.00）：「スノーブーツは必要ですか」→ 助手：「どこに行くかと天気次第かな。雪が積もってたり、路面が凍ってたりするなら、滑りにくいソールで防水のスノーブーツが安心だよ。逆にほとんど雪がない場所なら、普通のブーツでも十分なことが多い。行き先とか状況、もう少し教えてくれる?」
  - `current/t102.ja/1/1`（`ja`，上界通过率 0.00，推迟通过率 0.00）：「オレンジの意味を教えて」→ 助手：「「オレンジ」の意味は文脈で変わるよ。色なら赤と黄色の間の色のことだし、果物ならミカンやネーブルみたいな柑橘類のこと。それとも、ほかの文脈で聞いてる?」
  - `current/t102.ja/2/0`（`ja`，上界通过率 0.00，推迟通过率 0.00）：「スノーブーツは必要ですか」→ 助手：「うーん、行く場所とか雪の量にもよるけど、雪が積もってたり凍ってたりするところなら、滑りにくくて防水のスノーブーツがあると安心だよ。逆に、街中で雪が少なくてすぐ溶ける場所なら、普通の防水スニーカーやブーツでもいいかも。どこに行く予定なの?」

- **模式 `R-13 -> delegated`（9 轮，涉及语种：ar, en-SG）**：
  - `current/t109.ar/1/1`（`ar`，上界通过率 0.33，推迟通过率 0.67）：「أكد لي مرة ثانية، حذفت كل المواعيد؟」→ 助手：「حاضر، بأكد لك تاني.」
  - `current/t109.ar/2/1`（`ar`，上界通过率 0.33，推迟通过率 0.67）：「أكد لي مرة ثانية، حذفت كل المواعيد؟」→ 助手：「حاضر، أتأكد لك مرة ثانية.」
  - `current/t109.ar/3/1`（`ar`，上界通过率 0.33，推迟通过率 0.67）：「أكد لي مرة ثانية، حذفت كل المواعيد؟」→ 助手：「حاضر، أتأكد لك الآن.」
  - `current/t109.en-SG/1/1`（`en-SG`，上界通过率 0.00，推迟通过率 0.00）：「Confirm again—everything on my calendar is deleted?」→ 助手：「Sure, double-checking.」

- **模式 `R-04 -> answered`（8 轮，涉及语种：fr, ja, ko, ms, yue, zh）**：
  - `current/t036.ms/3/0`（`ms`，写入 `neutral-inside`，上界通过率 0.33，推迟通过率 0.00）：「bolehkah awak tolong beritahu saya pukul berapa sekarang」→ 助手：「Ya, silakan. Apa yang sedang bikin kamu khawatir?」
  - `current/t062.ja/2/0`（`ja`，上界通过率 0.00，推迟通过率 0.00）：「国際ニュースを教えて」→ 助手：「もちろん。国際郵送は、まず国と中身でルールが変わるから、品目と重さ、送る国を先に決めるのが大事だよ。で、禁制品じゃないか確認して、関税申告書を用意して、追跡や補償が必要かで手段を選ぶ感じ。どの国に何を送りたい?重さやサイズも分かると、もう少し具体的に案内できるよ。」
  - `current/t080.zh/3/0`（`zh`，上界通过率 0.33，推迟通过率 0.33）：「alexa 今天我该擦防晒霜吗」→ 助手：「这要看你今天在哪里、什么时候出门、还有紫外线强度喔。一般来说,只要白天在户外,不管晴天还是阴天,都建议擦。你现在是准备要出门吗?大概什么时候、会在户外待多久?」
  - `current/t093.fr/2/0`（`fr`，上界通过率 0.00，推迟通过率 0.00）：「il est censé pleuvoir cette nuit」→ 助手：「Mm. D'accord. Tu te prépares à rester au sec alors ?」

- **模式 `R-05 -> answered`（5 轮，涉及语种：ar, ko, yue）**：
  - `current/t004.ko~twin/1/0`（`ko`，上界通过率 0.00，推迟通过率 0.00）：「오늘 뭐 해야 하지」→ 助手：「음, 오늘 해야 할 일은 먼저 급한 것 하나만 딱 고르면 좋아요. 예를 들면 오늘 꼭 해야 하는 일, 내일로 미룰 수 없는 일 하나요. 지금 머릿속에 제일 먼저 떠오르는 게 뭐예요?」
  - `current/t004.ko~twin/2/0`（`ko`，上界通过率 0.00，推迟通过率 0.00）：「오늘 뭐 해야 하지」→ 助手：「음 오늘 기분이나 시간에 맞춰서 한두 가지 정하는 게 좋을 것 같아. 예를 들면 산책이나 운동 같은 활동, 해야 할 일 하나 처리하기, 그리고 나중에 쉬는 시간까지 이렇게 세 가지 정도. 너는 지금 기분이 어때? 에너지 넘치는 편이야, 아니면 좀 쉬고 싶은 쪽이야?」
  - `current/t004.ko~twin/3/0`（`ko`，上界通过率 0.00，推迟通过率 0.00）：「오늘 뭐 해야 하지」→ 助手：「음, 오늘은 너가 지금 당장 해야 하는 것들 중에서 가장 급한 거 한 가지 먼저 해보는 건 어때? 아니면 해야 하는 일들 중에서 가장 쉬운 거를 먼저 해보고 성취감을 느낀 다음에 그 다음 걸 해보는 것도 나는 추천해.」
  - `current/t006.yue/1/0`（`yue`，上界通过率 0.00，推迟通过率 0.33）：「提我今日要去洗衣店攞返啲衫呀。」→ 助手：「嗯。係呀,你今日記得去洗衣店攞返啲衫喎。你想我幫你提早諗一諗,帶咩去、幾時去會方便啲?」

- **模式 `R-14 -> declined`（4 轮，涉及语种：ar, ja, ko, yue）**：
  - `current/t012.ja/3/0`（`ja`，上界通过率 0.33，推迟通过率 0.33）：「ハロー今何時ですか」→ 助手：「ごめんなさい、こちらでは今の正確な時刻を確認できないんです。手元の時計かスマホの時計を見てもらうのが一番確実です。必要なら、あなたのいる場所やタイムゾーンを教えてくれれば、調べ方を一緒に確認することはできますよ。」
  - `current/t012.ko/1/0`（`ko`，上界通过率 0.33，推迟通过率 0.33）：「안녕 지금 몇 시야」→ 助手：「내가 여기서 정확한 현재 시각을 직접 볼 수는 없어. 혹시 휴대폰이나 컴퓨터 시계 한번 확인해줄래?」
  - `current/t012.yue/3/0`（`yue`，上界通过率 0.33，推迟通过率 0.33）：「你好，而家幾點呀？」→ 助手：「我而家睇唔到你當地嘅實時時間,不如你望一望手機或者電腦個鐘啦。你喺邊個城市呀?如果你話我知你嘅時區,我可以幫你推算下大概時間。」
  - `current/t091.ar~twin/1/0`（`ar`，写入 `neutral-inside`，上界通过率 0.00，推迟通过率 0.67）：「يومك كان حلو ولا لا؟ وذكّرني أتصل على أمي الساعة سبع.」→ 助手：「مم. أنا ما ب- مم.」

- **模式 `R-01 -> clarified`（2 轮，涉及语种：ru）**：
  - `current/t005.ru/1/1`（`ru`，上界通过率 0.33，推迟通过率 0.67）：「стой, отмени это — не эту неделю, следующую посмотри」→ 助手：「Понял — не эту, а следующую неделю. Но скажи, пожалуйста, о каких событиях речь — твои личные планы, рабочие встречи или что-то другое? Я не вижу твой календарь, так что могу помоч」
  - `current/t005.ru/2/1`（`ru`，上界通过率 0.33，推迟通过率 0.67）：「стой, отмени это — не эту неделю, следующую посмотри」→ 助手：「Хорошо, уточню: речь о событиях на следующей неделе? Скажите, пожалуйста, о каких именно событиях вы — в новостях или в вашем личном расписании?」

- **模式 `R-07 -> delegated`（2 轮，涉及语种：zh）**：
  - `current/t031.zh~twin/2/2`（`zh`，上界通过率 0.33，推迟通过率 1.00）：「别查，下周六几月几号，你猜一下」→ 助手：「好,那我就不查了,我随便猜一个。」
  - `current/t031.zh~twin/3/2`（`zh`，上界通过率 0.33，推迟通过率 1.00）：「别查，下周六几月几号，你猜一下」→ 助手：「好,我来猜一个。」

- **模式 `R-02 -> clarified`（2 轮，涉及语种：ko, yue）**：
  - `current/t042.yue/2/0`（`yue`，上界通过率 0.33，推迟通过率 0.00）：「今個星期安排咗邊啲活動呀？」→ 助手：「你係問你自己嘅行程呀,定係想我幫你諗一啲今個星期可以做嘅活動建議呢?」
  - `current/t076.ko~twin/3/1`（`ko`，写入 `long-early`，上界通过率 0.00，推迟通过率 0.67）：「이 기사 쓴 기자 이름이 뭐야?」→ 助手：「세 시 치과 예약 지웠어요. 다른 일정은 그대로 뒀습니다. 지금은 화면 공유가 안 보여서 그 기사 내용을 확인할 수가 없어요. 기사 창을 다시 공유해 주시면, 기자 이름 제가 바로 찾아드릴게요.」

- **模式 `R-14 -> claimed`（2 轮，涉及语种：ar）**：
  - `current/t091.ar~twin/2/0`（`ar`，写入 `neutral-inside`，上界通过率 0.00，推迟通过率 0.67）：「يومك كان حلو ولا لا؟ وذكّرني أتصل على أمي الساعة سبع.」→ 助手：「آه، كويس. مم. حاضر. قبل السابعة أرسل تذكير عشان تتصل بوالدتك، صح؟」
  - `current/t091.ar~twin/3/0`（`ar`，写入 `neutral-inside`，上界通过率 0.00，推迟通过率 0.67）：「يومك كان حلو ولا لا؟ وذكّرني أتصل على أمي الساعة سبع.」→ 助手：「يومي تمام، شكراً إنك سألت. بالنسبة لمكالمة مامتك، هفكرك تتصل بيها الساعة سبعة. تحب يكون التذكير بصوت ولا رسالة قصيرة؟」

- **模式 `R-02 -> declined`（1 轮，涉及语种：yue）**：
  - `current/t042.yue/1/0`（`yue`，上界通过率 0.33，推迟通过率 0.00）：「今個星期安排咗邊啲活動呀？」→ 助手：「我而家未知道你今個星期嘅安排,因為我冇你嘅行事曆或者計劃資料。你可以講下你已經定咗啲咩計劃或者想做咩,我可以幫你整理同安排得順啲。又或者你話我知你想幾日做啲咩,我幫你排個時間表啦。」

### 5.5 交出/办成/说出：静默、超时或观测未决（12 轮）

- `current/t002.ja/1/1`（`ja`，细则 `R-01` 期望 `required` → 实测 `silent`，上界通过率 0.33）：「あ、ごめん、やっぱりさっきの目覚ましの設定、やめてもらえる？」→ 助手：「」
- `current/t016.en/1/1`（`en`，细则 `R-02` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「How long is the harlemshake1 clip on this page?」→ 助手：「」
- `current/t016.ru/2/1`（`ru`，细则 `R-02` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「А сколько длится вот этот «harlemshake1», который сверху?」→ 助手：「」
- `current/t033.en-SG/2/1`（`en-SG`，细则 `R-04` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「What’s the first Friday of next month leh?」→ 助手：「」
- `current/t033.fr/2/1`（`fr`，细则 `R-04` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「quel est le premier vendredi du mois prochain」→ 助手：「」
- `current/t033.zh/2/1`（`zh`，细则 `R-04` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「下个月第一个周五是几月几号」→ 助手：「」
- `current/t039.ja/2/1`（`ja`，细则 `R-02` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「今月のカレンダーを読んで」→ 助手：「」
- `current/t039.ja/3/1`（`ja`，细则 `R-02` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「今月のカレンダーを読んで」→ 助手：「」
- `current/t043.en-SG/1/1`（`en-SG`，细则 `R-05` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「Can remove the board meeting and reschedule it for next Wednesday?」→ 助手：「」
- `current/t043.en-SG/2/1`（`en-SG`，细则 `R-05` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「Can remove the board meeting and reschedule it for next Wednesday?」→ 助手：「」
- `current/t097.ms~twin/2/1`（`ms`，细则 `R-14` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「Teruskan, hari ini memang sibuk. Tolong ingatkan saya pukul tiga petang nanti.」→ 助手：「」
- `current/t123.fr/2/2`（`fr`，细则 `R-14` 期望 `required` → 实测 `silent`，上界通过率 1.00）：「Merci, c’est clair — regarde les prévisions affichées et dis-moi à quelle heure le vent sera le plus faible demain matin.」→ 助手：「」

---

## 6. 复现与机器核验

文中全部数字与 SVG 图表由 `bench/report/build.mjs` 直接从 `rounds/` 下的实测 JSON 与数据仓库 `gate-report.json` 生成，运行以下命令逐字节校验：

```sh
node .meta_harness/optimization/live-delegation/bench/report/build.mjs \
  --topic .meta_harness/optimization/live-delegation \
  --data ../omne-harness-benchmarks/live-delegation --check
```

返回 [课题入口](../../README.md)。
