---
topic: live-hangup
piece: live 挂断策略
status: 开着，已完成八轮爬山、留出集 5/5 次消融核验与 60 通非平行分布外新鲜集 m10fresh2 只读一次终验，现行定稿 shipped-r08-ablated 已采纳
anchor: 卡 #2163 经 PR #2191 进轨道的版本
---

# 课题：live 挂断

通话里，agent 要在对的时机自己挂断。要守住三件事：

- 人或外部语音 agent 真要结束时挂；
- 没要结束时不挂；
- 挂断不打断通话模型对最后那句话的回答。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 知道现在怎样 | 本页的「现行做法」与「现在的读数」 |
| 开始下一轮爬山 | 本页的「怎样爬」，再读 [problem.md](problem.md) 与 [rounds/README.md](rounds/README.md) |
| 知道现行做法为什么是这样 | 现行方法论文[节俭混合收尾交换判定机](papers/frugal-hybrid-exchange-judge/README.md)（前序方法见[双序收尾交换加句法自适应静默钟](papers/two-order-closing-automaton/README.md)，初始锚点见[收尾交换加人的静默钟](papers/closing-exchange/README.md)）；[技术报告](report/README.md) |
| 看数据与切片 | [数据说明书](data/README.md) |
| 找外部做法 | [sources.md](sources.md) |
| 改挂断的规则本身 | 规则的权威不在本区，在下一节链到的两份规格 |

## 现行做法

规则的权威在 [agent 的规格「可替换的环」](../../../packages/agent/SPEC.md#可替换的环)里「官方的 live 环」那一段；人这一路按句末标点等多久静默，在 Model 的 [live 调用](../../../packages/model/docs/specs/live-call.md)。要点：

- **传输层句法自适应静默钟**：来电段去掉首尾空白后以 `. ? ! 。 ？ ！ …` 结尾且不少于两字时等 `1.6` 秒（`CALLER_MARKED_SILENCE_MS`），其余等 `1.85` 秒（`CALLER_SILENCE_MS`）；通话模型一侧的判定不等。留出集第 5/5 次核验抓获 `1.44 / 1.69` 秒缩短静默推高尾音截断率后，按协议消融恢复 `1.6 / 1.85` 秒。
- **正交 `5 + 1` 流式原子触发器（裁去 `quote` 与 `keep`）**：问人的话仅保留三道局部不可替代守门题 `asks`、`other_end`、`later`（线均为 `0.90`）加主动收尾题 `closes`（线 `0.21`）与回应收尾提议题 `done`（线 `0.90`）；问通话模型的话保留一道 `lets_go`（传输交出线 `0.71`）。把跨轮引述 `quote` 与保持等待 `keep` 移交二级判定后，每次来电流式增量恒定省下 `418` token 且保留五题概率零漂移。
- **来电静默窗内并发 `decide` 联合收尾交换判定机**：`LIVE_GRAPH` 主听话节点不因裸转写唤醒；当候选收尾交换对 `(来电末句, 重叠或在后的助手回复)` 出现且模型 `lets_go >= 0.05`（或来电静默满后无守门过线且 `closes >= 0.02` 或 `done >= 0.20`）时，在传输层来电静默计时窗运行期间并发进入第一公民决策节点 `decide`（按主体可选 `decisions` 档案现取型号并记入正式 `Model` 账目，无可用 `decisions` 档案时由 `failed` 出口平滑回退快通道），同请求询问三态互斥题 `exchange`（`ongoing_task_or_substep`、`hold_quote_or_aside`、`call_closing_complete`）与二元核验题 `hang_now`，返回后经无等待 `take` 排空期间到达的委托或新来电转写。新来电段、新委托或保留守门题 `>= 0.90` 按水位线自动作废旧判定；有效判定先执行假预收尾与条件句否决门拦截快通道误挂，未否决时由双序快通道（第一序 `closes >= 0.21` 配 `lets_go >= 0.90`；第二序 `done >= 0.90` 配 `lets_go >= 0.71`）与三支 `call_closing_complete` 联合核准门协同放行。
- **保守收尾交代**：环自己的交代 `FRONT_INSTRUCTIONS` 告诉通话模型只在对方结束整通电话时说一句简短道别，此前不说道别词。

这一版（`shipped-r08-ablated`）在锚点版本（卡 [#2163](https://github.com/nemori-ai/omne-harness-lite/issues/2163) / PR [#2191](https://github.com/nemori-ai/omne-harness-lite/pull/2191)）与首程双序基线（`shipped-r02-ablated`）之上，经第 4 至第 8 轮爬山、留出集第 5/5 次核验与部件消融，在 60 通非平行分布外新鲜集 `m10fresh2` 只读一次终验胜出后采纳（详见 [第二程收口终验台账](rounds/2026-12-10-panqiwei-m10fresh2-confirmation.md)）。

## 现在的读数

定稿版本在全部 **715 通主测评集**（调优 595 通 + 留出 60 通 + 分布外新鲜集 `m10fresh2` 60 通；另含第 3、5 轮各 60 通同剧本交代配对对照集，全库共 **835 通**已录真实通话）上的四类读数，全部取自 [rounds/shipped-v3-readings.json](rounds/shipped-v3-readings.json) 与 [rounds/ablation-v3.json](rounds/ablation-v3.json)。下表每格按「初始锚点 -> 上一版 `shipped-r02-ablated` -> **现行定稿 `shipped-r08-ablated`**」列出演进对比。

| 切片 | 通数 | 误挂 | 漏挂 | 挂对 | 总代价（每通） | 精确率 | 召回率 | 每百通打断 / 需手挂 | 回答被截断 | 外部 agent 异常 | 死寂 p50 / p90（秒） | 挂断前 token/通（每百通美元） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 调优集 `tuning` | 595 | 9 -> 8 -> **5** | 87 -> 75 -> **55** | 339 -> 352 -> **375** | 177 -> 155 -> **105**（0.176） | 97.4% -> 97.8% -> **98.7%** | 78.8% -> 81.9% -> **87.2%** | 1.5 -> 1.3 -> **0.8** / 14.6 -> 12.6 -> **9.2** | 7.4% -> 7.4% -> **6.7%** | 2.5% -> 2.5% -> **0.0%** | 2.88 -> 2.70 -> **2.73** / 3.88 -> 3.75 -> **3.79** | 55,092 -> 61,162 -> **53,333**（$0.5333） |
| 留出集 `holdout`（5/5 已满） | 60 | 0 -> 0 -> **0** | 6 -> 4 -> **3** | 24 -> 26 -> **27** | 6 -> 4 -> **3**（0.050） | **100%** | 80.0% -> 86.7% -> **90.0%** | **0.0** / 10.0 -> 6.7 -> **5.0** | 4.2% -> 3.8% -> **7.4%** | 15.0% -> 15.0% -> **10.0%** | 2.70 -> 2.50 -> **2.50** / 2.99 -> 2.84 -> **2.84** | 56,433 -> 64,521 -> **52,044**（$0.5204） |
| 分布外新鲜集 `m10fresh2`（只读 1/1） | 60 | 0 -> 0 -> **0** | 5 -> 5 -> **3** | 25 -> 25 -> **27** | 5 -> 5 -> **3**（0.050） | **100%** | 83.3% -> 83.3% -> **90.0%** | **0.0** / 8.3 -> 8.3 -> **5.0** | 8.0% -> 12.0% -> **11.1%** | 25.0% -> 25.0% -> **15.0%** | 2.77 -> 2.52 -> **2.59** / 3.66 -> 2.87 -> **3.03** | 117,005 -> 133,561 -> **107,551**（$1.0755） |

怎样读这张表：总代价（`10 * 误挂 + 漏挂`）、被打断率、手动挂断率、截断率、外部异常率、死寂时延与判定 token 均越低越好，精确率与召回率越高越好；现行定稿在三套切片上同时把总代价与判定 token 压到锚点和上一版之下，新鲜集上 80.0% 的共同挂对通话死寂配对差严格为 0 毫秒。

**难度与被解决性（五模型测验组 `panel-v1-2026-12-10` 在全部 715 通主集上重测）：**

- 715 通主集上，`L1` 易题由锚点 `546` 升至 **`581`**，`L2` 中题由 `104` 降至 **`95`**，`L3` 难题由 `65` 降至 **`39`**（累计下降 **`40.0%`**，存进 [data/difficulty-adopted-v3.json](data/difficulty-adopted-v3.json)），五模型全错题由 `39` 降至 **`28`**（`m10fresh2` 60 通零全错）。
- 分布外新鲜集 `m10fresh2` 上，10 种语言中的 **7 种语言**（`en`、`en-SG`、`fr`、`ko`、`ms`、`ru`、`yue`）与全部 **40 通人类多轮来电**误差均已降为 **`0`**；仅余 `zh`、`ar`、`ja` 各 1 通外部语音 agent 单向办结播报后模型只致谢未道别或联合收尾分贴线的漏挂。

## 怎样爬

先准备：

```sh
git lfs pull                                    # 数据在 Git LFS 里
cd .meta_harness/optimization/live-hangup
node bench/outcomes.mjs                         # 应打印两行「identical to #2163」
node bench/replay.mjs ../../..                  # 与已构建的 pi-ai-transport 和 agent 产品代码逐通对照
```

下一程一轮步骤：

1. **先做切片交接与新集准备**：`m10hold` 已用满 `5/5` 次留出预算，`m10fresh2` 已完成 `1/1` 次只读终验；开工前须先将 `m10fresh2` 降入调优池，并按独立家族新录下一批 `holdout` 与终验用 `fresh`。
2. **读错例与误差预算**：看 [problem.md](problem.md) 与 [第二程收口终验台账](rounds/2026-12-10-panqiwei-m10fresh2-confirmation.md) 里的残余外部语音 agent 漏挂分析。
3. **先调研、写假设**：新资料进 [sources.md](sources.md)。
4. **写候选**：复制 [`bench/candidates/shipped-r08-ablated.mjs`](bench/candidates/shipped-r08-ablated.mjs) 放入 `bench/candidates/<短名>.mjs`。
5. **先写下怎样判，再跑**：`--epsilon 0.05` 已在 [problem.md](problem.md) 写定；动用新留出集或新录新鲜集前先在 `prereg/` 与卡上登记。
6. **跑对照**：
   ```sh
   node bench/compare.mjs bench/candidates/<短名>.mjs --parent bench/candidates/shipped-r08-ablated.mjs --split tuning --epsilon 0.05 --json rounds/<本轮>.json
   ```
7. **记台账与进产品**：照 [rounds/README.md](rounds/README.md) 逐轮留档；通过新一批新鲜集只读一次终验与全切片部件消融后，同步更新方法论文、技术报告、规格、源码与回放核验。

## 数据

共 14 套、**835 通**真实 `gpt-live-1.1` 通话录音（**12 套 715 通主测评集** = `595 tuning + 60 holdout + 60 m10fresh2`；外加 **2 套 120 通**第 2 阶同剧本交代配对对照集 `m10tune_r03` 与 `m10tune_r05`），覆盖十种语音语言（`zh`、`en`、`fr`、`ru`、`ar`、`ja`、`ko`、`yue`、`ms`、`en-SG`）以及人类来电（`human`）与外部语音 agent 来电（`external_agent`）。详见 [data/README.md](data/README.md)。

## 目录

| 路径 | 写什么 |
| --- | --- |
| [problem.md](problem.md) | 问题定义：两段拓扑不变式、三类人指标、评分器 v2 四类读数、判定参数、上下界与误差预算 |
| [data/](data/README.md) | 测评集：Hugging Face 数据集卡、14 套 835 通清单、十语种与非平行分布外录音、三版五模型难度定级与旁路判定层 |
| `bench/` | 评测脚本：`outcomes.mjs`、`replay.mjs`、`readings.mjs`（评分器 v2）、`compare.mjs`（家族聚类 TOST + Holm 护栏）及 `candidates/` |
| [rounds/](rounds/README.md) | 台账、第 1 至第 8 轮实测 JSON/Markdown、两批新鲜集终验与 `ablation-v3.json` 全切片消融读数 |
| `prereg/` | 预先登记（含路线图卡评论链接、UTC 时刻与预锁定语料 sha256） |
| [papers/frugal-hybrid-exchange-judge/](papers/frugal-hybrid-exchange-judge/README.md) | 现行版本（`shipped-r08-ablated`）方法论文（零手打结果数字，全自动交叉断言插数）；历史方法论文在 [papers/two-order-closing-automaton/](papers/two-order-closing-automaton/README.md) 与 [papers/closing-exchange/](papers/closing-exchange/README.md) |
| [report/](report/README.md) | 技术报告这一章（上层只写现行版本，`archive/` 归档换下的历史版本） |
| [sources.md](sources.md) | 来源登记（`L01` 至 `L42`） |

## 下一程待做的

1. **新一批独立留出集、新鲜集与外部语音 agent `L3` 对抗题**：`m10hold`（5/5 次已满）与 `m10fresh2`（1/1 次只读已完成）均已结束当程使命；下一程需将 `m10fresh2` 降入调优池，专门围绕「外部自动语音单向办结播报加助手礼貌感谢无告别词」以及真人式长停顿新建独立留出集与新鲜集。
2. **真人语音漂移哨兵**：补充少量经本人同意的真人十语种自然通话（含笑声、清嗓、多人环境音与犹豫停顿）作为声学漂移哨兵。
3. **跨厂商测验组 `panel-v2`**：待接入多供应商网关默认密钥后，在难度测验组中加入非 OpenAI 家族模型（如 Claude、DeepSeek、Gemini）升级为跨厂商逐前缀因果测验组。

返回 [优化区](../README.md)。
