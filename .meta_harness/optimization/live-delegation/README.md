---
topic: live-delegation
piece: live 委托策略
status: 开着，还没有开始调优；问题定义、标注细则、来源与第一次筛选实验的台账已建，数据集与量具还没有
anchor: integration/mainline@082018d15b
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
| 改或写一篇方法论文 | 还没有 |
| 知道产品里现在用的是什么 | 本页的「现行做法」；技术报告 `report/` 还没有 |

## 现行做法

规则的权威在 [agent 的规格「可替换的环」](../../../packages/agent/SPEC.md#可替换的环)里「官方的 live 环」一节，以及 Model 的 [live 调用](../../../packages/model/docs/specs/live-call.md)。要点：

- 开场交代：会话所用 Agent 定义的交代，加环的 `FRONT_INSTRUCTIONS`，再加各拓展件在 `live.before_open` 上改写进去的内容（例如屏幕插件说明后台看得见共享窗口）。
- 往通话里写入：环把插件交来的条目、成员在通话中打的字、后台的 `context` 进度，到了就经传输写进通话（`session.thinking.append`）。条目带 `quiet: true` 的不写进通话，只留给后台。
- 环自己起委托只有一种情形：通话模型说了交出去，而上游没有建委托（`handed`）。另有一道 `balked`：通话模型说它看不了屏幕时，由环替它交出去。

## 最近一次读数

还没有在数据集上量过。第一次筛选实验（[rounds/2026-12-14-panqiwei-p0-write-timing.md](rounds/2026-12-14-panqiwei-p0-write-timing.md)）只用了两个片段、104 通，得到的是：写入落在人话音结束前后约 0.3 s 以内时，委托率是 18/48；落在这段时间以外或不写时，是 54/56。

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
| [rounds/](rounds/README.md) | 台账 |

`prereg/`、`papers/`、`report/` 待全量调优集基线跑完后生成。

## 还没做的

- 全量调优集三处理基线读数、难度定级与误差预算正在录制运行。
- 只有一个通话模型（`gpt-live-1.1`）可量。

返回 [优化区](../README.md)。
