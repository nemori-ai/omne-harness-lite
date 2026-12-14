---
topic: live-delegation
piece: live 委托策略
status: 开着，第一程评测体系、十语种测评集（cf32894595）、全量三处理基线与五环误差预算已齐备；准备进入五轮爬山与产品落地
anchor: integration/mainline@6617661f1d
---

# 课题：live 委托

通话里，人每说一段话，通话模型要自己决定：交给后台办、自己答、问清楚，还是说做不到。这个决定只能由通话模型做。本课题优化的是 harness 这一侧：开场时告诉通话模型后台能做什么，以及往通话里写入的东西在什么时候写、写什么。目标是让通话模型该交的都交出去，不该交的不交，并且不会嘴上说「我去看看」却一件委托也没建。模型变强，这些读数应当跟着变好，不需要改这一侧。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 知道这一轮怎样算对、怎样量 | [problem.md](problem.md) |
| 知道一条标签怎样定 | [rubric.md](rubric.md)：能力清单 K 与标注细则 R |
| 知道能调什么、在优化什么系统、借了哪些理论 | [knobs.md](knobs.md) |
| 看已经量过什么 | [rounds/README.md](rounds/README.md) |
| 找外部做法与数据来源 | [sources.md](sources.md) |
| 读完整方法论文与双因素消融、错例分析 | [冻结语音决策者的信息设计与临界区写入调度](papers/deferred-timeline-disclosure/README.md) |
| 知道产品里现在用的是什么 | 本页的「现行做法」与 [技术报告](report/README.md) |

## 现行做法

规则的权威在 [agent 的规格「可替换的环」](../../../packages/agent/SPEC.md#可替换的环)里「官方的 live 环」一节，以及 Model 的 [live 调用](../../../packages/model/docs/specs/live-call.md)。要点：

- 开场交代：会话所用 Agent 定义的交代，加环的 `FRONT_INSTRUCTIONS`，再加各拓展件在 `live.before_open` 上改写进去的内容（例如屏幕插件说明后台看得见共享窗口）。
- 往通话里写入：环把插件交来的条目、成员在通话中打的字、后台的 `context` 进度，到了就经传输写进通话（`session.thinking.append`）。条目带 `quiet: true` 的不写进通话，只留给后台。
- 环自己起委托只有一种情形：通话模型说了交出去，而上游没有建委托（`handed`）。另有一道 `balked`：通话模型说它看不了屏幕时，由环替它交出去。

## 最近一次读数

在第一版十语种调优集（`tuning`，539 个剧本、1,079 轮 × 3 遍 = **3,237 轮**真实 `gpt-live-1.1` 通话）上的基线对照（机读全量数据在 [rounds/baseline-readings.json](rounds/baseline-readings.json) 与 [rounds/climb-ledger.json](rounds/climb-ledger.json)）：

![live 委托基线、十语种对比与五环误差预算](rounds/baseline.svg)

| 处理 | 实测轮数 | 委托准确率（95% 区间） | 召回率 | 特异度 | `d′ / c` | `pass^3` | 每百轮被晾着 | 委托时延 p50 / p90 | 每百轮美元 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 现行 `current`（立即写） | 3,237 | 76.2%（72.4%..79.7%） | 61.1% | 91.2% | 1.63 / 0.53 | 45.5% | 8.3 | 1296 / 2080 ms | $1.306 |
| 现行 · 带旁路写入轮 | 900 | 62.4%（56.5%..68.3%） | 25.4% | 91.1% | 0.69 / 1.01 | 52.3% | 24.9 | 1747 / 3100 ms | $1.300 |
| 候选原型 `defer`（表态后冲刷） | 3,237 | **82.9%**（79.7%..85.7%） | **76.1%** | 88.2% | **1.89** / 0.24 | **56.0%** | **2.0** | 1300 / 2215 ms | $1.385 |
| 无写入上界 `upper` | 3,237 | 82.6%（79.3%..85.5%） | 75.8% | 87.8% | 1.86 / 0.23 | 56.0% | 1.8 | 1246 / 2002 ms | $1.369 |
| 屏幕消融：无开场交代 `no_disclosure` | 1,263 | 77.5%（71.9%..82.7%） | 61.4% | 92.9% | 1.76 / 0.59 | 56.9% | 1.5（被拒 14.9） | 1891 / 3172 ms | $1.324 |
| 屏幕消融：有开场交代 `upper`（屏幕子集） | 1,263 | **83.7%**（78.6%..88.1%） | **74.2%** | 91.8% | **2.04** / 0.37 | **63.0%** | 0.6（被拒 5.6） | 1252 / 1995 ms | $1.471 |

怎样读：准确率、召回率、特异度、灵敏度 `d′`、`pass^3` 越高越好；每百轮被晾着、时延与美元花费越低越好。现行版本在带旁路写入轮上召回跌至 25.4%，表态后冲刷写入（`defer`）使全集净升 **+6.7 pp**（全切片 Holm 护栏通过）并追平无写入上界；剩余 17.1% 误差由 [五环误差预算](rounds/2026-12-14-panqiwei-s08-error-budget.md) 拆解，作为后续爬山输入。

## 数据

第一版测评集已落在私有数据仓库 `omne-harness-benchmarks` 的 `live-delegation/`，由 [data-pin.json](data-pin.json) 钉住提交 `cf32894595`：

| 子集 / 切片 | 剧本数 | 家族数 | 轮数 | 用途 | 留出预算 |
| --- | --- | --- | --- | --- | --- |
| `scripts / tuning` | 539 | 142 | 1,079 | 十语种调优池（15 条细则全覆盖，15/15 孪生最小对立对） | — |
| `scripts / holdout` | 175 | 45 | 392 | 十语种留出集 | 0 / 5 |
| `diagnostic / diagnostic` | 240 | 120 对 | 240 | 五语种 MInDS-14 真人电话录音 vs 同文本合成语音配对诊断 | 诊断片 |

## 目录

| 文件 | 写什么 |
| --- | --- |
| [problem.md](problem.md) | 问题定义 |
| [rubric.md](rubric.md) | 能力清单 K 与标注细则 R |
| [knobs.md](knobs.md) | 可调件清单、系统的本质与理论对照 |
| [data-pin.json](data-pin.json) | 钉住私有数据仓库 `omne-harness-benchmarks` 的提交 |
| `bench/` | 量具、数据流水线、统计评分与报告生成器 |
| [sources.md](sources.md) | 来源登记 |
| [rounds/](rounds/README.md) | 台账、机读总账 `climb-ledger.json`、难度定级与五环误差预算 |
| [papers/deferred-timeline-disclosure/](papers/deferred-timeline-disclosure/README.md) | 方法论文 |
| [report/](report/README.md) | 技术报告这一章 |

`prereg/` 在动用留出集终验前创建。

## 还没做的

- 围绕无写入上界仍余留的 17.1% 误差（动态后台能力投影、Responder–Thinker 契约边界、临界区写入合并与产品落地）开展五轮正式爬山与留出集终验。
- 只有一个通话模型（`gpt-live-1.1`）可量。

返回 [优化区](../README.md)。
