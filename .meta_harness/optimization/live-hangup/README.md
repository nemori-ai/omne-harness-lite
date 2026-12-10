---
topic: live-hangup
piece: live 挂断策略
status: 开着，已完成首轮三轮爬山并经十语种新鲜集终验采纳进产品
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
| 知道现行做法为什么是这样 | 方法论文[双序收尾交换加句法自适应静默钟](papers/two-order-closing-automaton/README.md)（锚点方法见[收尾交换加人的静默钟](papers/closing-exchange/README.md)）；[技术报告](report/README.md) |
| 看数据与切片 | [数据说明书](data/README.md) |
| 找外部做法 | [sources.md](sources.md) |
| 改挂断的规则本身 | 规则的权威不在本区，在下一节链到的两份规格 |

## 现行做法

规则的权威在 [agent 的规格「可替换的环」](../../../packages/agent/SPEC.md#可替换的环)里「官方的 live 环」那一段；人这一路按句末标点等多久静默，在 Model 的 [live 调用](../../../packages/model/docs/specs/live-call.md)。要点：

- **问人的话（七道原子题）**：五道守门题 `asks`、`other_end`、`quote`、`later`、`keep`（线均为 `0.9`），加主动收尾题 `closes`（线 `0.21`）与回应收尾提议题 `done`（线 `0.9`）。
- **问通话模型的话（一道题）**：`lets_go`，传输交出线 `0.71`。
- **双序收尾交换**（`LIVE_GRAPH` 30 节点与边拓扑不动），同一句没有守门题过线且未被后续语句或委托作废时，任一序成立即挂：
  - **第一序（人主动收尾）**：来电句 `closes >= 0.21`，且重叠或在后的模型句 `lets_go >= 0.90`；
  - **第二序（模型提议后人确认）**：来电句 `done >= 0.90`，且重叠或在后的模型句 `lets_go >= 0.71`。
- **句法自适应静默钟**：来电段去掉首尾空白后以 `. ? ! 。 ？ ！ …` 结尾且不少于两字时等 `1.6` 秒（`CALLER_MARKED_SILENCE_MS`），其余等 `1.85` 秒（`CALLER_SILENCE_MS`）。
- **交代**：环自己的交代 `FRONT_INSTRUCTIONS` 告诉通话模型只在对方结束时说一句简短道别。

这一版在锚点版本（卡 [#2163](https://github.com/nemori-ai/omne-harness-lite/issues/2163) / PR [#2191](https://github.com/nemori-ai/omne-harness-lite/pull/2191)）之上经三轮爬山、部件消融与 60 通十语种预先登记新鲜集只读一次终验后采纳（详见 [收口终验台账](rounds/2026-12-10-panqiwei-fresh-confirmation.md)）。

## 现在的读数

定稿版本在三大切片（655 通主集 = 调优 535 + 留出 60 + 新鲜 60）上的四类读数，全部取自 [rounds/shipped-readings.json](rounds/shipped-readings.json)（锚点对照在 [rounds/anchor-readings.json](rounds/anchor-readings.json)）。

| 切片 | 通数 | 误挂 | 漏挂 | 挂对 | 总代价（每通） | 精确率 | 召回率 | 每百通被打断 | 每百通要自己挂 | 回答被截断 | 外部 agent 异常 | 时延 p50 / p90（秒） | 挂断前 token/通（每百通美元） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 调优集 `tuning`（锚点 → 现行） | 535 | 9 → **8** | 80 → **68** | 316 → **329** | 170 → **148**（0.277） | 97.2% → **97.6%** | 79.0% → **82.3%** | 1.7 → **1.5** | 15.0 → **12.7** | 7.6% → **7.6%** | 5.0% → **5.0%** | 2.90 → **2.72** / 3.90 → **3.79** | 54,455 → 60,240（$0.6024） |
| 留出集 `holdout`（查看 4/5） | 60 | 0 → **0** | 6 → **4** | 24 → **26** | 6 → **4**（0.067） | **100%** | 80.0% → **86.7%** | **0** | 10.0 → **6.7** | 4.2% → **3.8%** | **15.0%** | 2.70 → **2.50** / 2.99 → **2.84** | 56,433 → 62,847（$0.6285） |
| 新鲜集 `fresh`（只读 1/1） | 60 | 0 → **0** | 7 → **7** | 23 → **23** | 7 → **7**（0.117） | **100%** | **76.7%** | **0** | **11.7** | **4.3%** | **0.0%** | 2.45 → **2.26** / 2.95 → **2.61** | 60,772 → 69,387（$0.6939） |

**难度与被解决性（五模型测验组 `panel-v1-2026-12-10` 采纳前后重测）：**

- 655 通主集上，`L1` 易题由 `490` 升至 **`529`**，`L2` 中题由 `100` 降至 **`80`**，`L3` 难题由 `65` 降至 **`46`**（下降 `29.2%`），五模型全错题由 `39` 降至 **`34`**。
- 新录十语种套件中 `ar`、`en-SG`、`fr`、`yue` 的 `L1` 格已零错；最有余地的是 `ja`、`ko`、`ar` 上外部语音 agent 或复杂收尾后实时模型只致谢不道别的 `L2/L3` 漏挂格，以及补入更多 `L3` 多轮对抗题。

## 怎样爬

先准备：

```sh
git lfs pull                                    # 数据在 Git LFS 里
cd .meta_harness/optimization/live-hangup
node bench/outcomes.mjs                         # 应打印两行「identical to #2163」
node bench/replay.mjs ../../..                  # 应打印 715/715 通产品与模拟一致（需先构建 pi-ai-transport 与 agent）
```

一轮：

1. **读错例与误差预算**：看 [problem.md](problem.md) 与 [rounds/cases-v2.json](rounds/cases-v2.json)。
2. **先调研、写假设**：新资料进 [sources.md](sources.md)。
3. **写候选**：复制 [`bench/candidates/shipped-r02-ablated.mjs`](bench/candidates/shipped-r02-ablated.mjs) 放入 `bench/candidates/<短名>.mjs`。
4. **先写下怎样判，再跑**：`--epsilon 0.05` 已在 [problem.md](problem.md) 写定；用留出集（余 1/5 次预算）或新录新鲜集前先在 `prereg/` 与卡上登记。
5. **跑对照**：
   ```sh
   node bench/compare.mjs bench/candidates/<短名>.mjs --parent bench/candidates/shipped-r02-ablated.mjs --split tuning --epsilon 0.05 --json rounds/<本轮>.json
   ```
6. **记台账**：照 [rounds/README.md](rounds/README.md)，一轮一个文件，没采纳的也记。
7. **进产品**：通过新鲜集只读一次终验与部件消融后，同步改规格、源码与回放夹具，跑通 `node bench/replay.mjs` 全量逐通一致。

## 数据

共 11 套、715 通真实 `gpt-live-1.1` 通话录音（655 通主测评集 + 60 通第三轮同源音频交代对照集），覆盖十种语音语言（`zh`、`en`、`fr`、`ru`、`ar`、`ja`、`ko`、`yue`、`ms`、`en-SG`）以及人类来电（`human`）与外部语音 agent 来电（`external_agent`），按脚本模板家族隔离为 `tuning`、`holdout`（已用 4/5 次）与 `fresh`（已用 1/1 次，下一程采纳前需新录下一批新鲜集）。详见 [data/README.md](data/README.md)。

## 目录

| 路径 | 写什么 |
| --- | --- |
| [problem.md](problem.md) | 问题定义：不变式、三类人指标、评分器 v2 四类读数、判定参数、上下界与误差预算 |
| [data/](data/README.md) | 测评集：Hugging Face 数据集卡、清单、十语种录音、五模型难度定级与旁路答复层 |
| `bench/` | 评测脚本：`outcomes.mjs`、`replay.mjs`（715/715 产品对齐）、`readings.mjs`（评分器 v2）、`compare.mjs`（家族聚类 TOST + Holm 护栏） |
| [rounds/](rounds/README.md) | 台账、三轮结果、新鲜集确认与部件消融数据 |
| `prereg/` | 预先登记（含卡评论链接、UTC 时刻与 sha256） |
| [papers/two-order-closing-automaton/](papers/two-order-closing-automaton/README.md) | 现行版本的方法论文（全自动断言插数）；旧锚点论文在 [papers/closing-exchange/](papers/closing-exchange/README.md) |
| [report/](report/README.md) | 技术报告这一章（上层写现行版本，`archive/` 归档历史版本） |
| [sources.md](sources.md) | 来源登记（L01–L37） |

## 下一程待做的

1. **新一批新鲜集与补充 `L3` 难题**：`m10fresh` 已完成只读一次使命（下一程降为调优或回归），`m10hold` 仅剩 1/5 次查看预算；下一程采纳前需按新模板家族录一批新的 `fresh` 与 `L3` 对抗题。
2. **真人语音漂移哨兵**：补充少量经同意的真人多语种通话作声学哨兵。
3. **跨厂商测验组扩展**：待接入多供应商网关默认密钥后，在测验组中加入非 OpenAI 家族（如 Claude、DeepSeek、Gemini）重测难度版本 `panel-v2`。

返回 [优化区](../README.md)。
