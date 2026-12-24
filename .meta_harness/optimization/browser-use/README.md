---
topic: browser-use
piece: 工具（Browser、Files.open 原生多模态）、执行环境浏览器核心与本地宿主驱动、不上屏的 WebKit 宿主程序、配套官方 Skill
status: 全量终验还没有跑。2026-12-24 审计换掉了量具、撤掉了不成立的对照（r16）；之前的外部榜成绩不代表产品
anchor: integration/mainline c0463a1f1d（M1.5）→ 正式生产集成版
---

# 课题：browser-use

在冻结模型权重与官方环拓扑（`default`、`live`）的前提下，围绕**效果（CuP 合规完成率）、效率（批量动作、因果边界、轮次与花费）、延迟（单 IPC 命中探测与自适应 settle）及安全隔离（租户分区、零密码泄漏、外部数据围栏与可选鉴权代理）**系统性优化 OMNE 浏览器执行体系。

**本页数据口径铁律**：
- 首页只呈现**最终采纳的完整生产方案**在**完整榜单（严格全分母，未完成/故障题一律计入分母）**上的真实、公平、可比较结果。
- 严禁等效回填、严禁拿小切片抽样碰瓷公开全量榜、严禁用单题高光或 `raw` 分掩盖官方最终分；历史各波次过程、小切片诊断与消融记录一律留在 [rounds/README.md](rounds/README.md)。

---

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 看最终生产架构 | [技术报告](report/README.md) |
| 看完整历史迭代台账与各波次诊断记录 | [rounds/README.md](rounds/README.md) |
| 看问题定义与评测策略 | [problem.md](problem.md) · [strategy.md](strategy.md) |
| 看全量榜怎样跑、怎样判（跑前写定） | [r16 预先登记](prereg/r16-final.md) |
| 查外部学术与工业界调研出处 | [sources.md](sources.md) |
| 改产品契约或规格 | [Tool 规格](../../../packages/tool/SPEC.md) · [Execution 规格](../../../packages/execution/SPEC.md) · [Agent Browser 规格](../../../apps/agent-browser/SPEC.md) |

---

## 现行生产方案

写在[技术报告](report/README.md#1-系统现行的样子)里，本页不再抄一份。产品改了就只改那里。

---

## 完整榜单上的成绩

**还没有。** 之前几轮的外部榜成绩出自一个仿的 agent 循环，不代表产品，见 [r16](rounds/r16-instrument-audit/README.md)。下表只写同一版本、同一批题的公开参照。

| 榜 | 题数（严格分母） | 可以比的公开参照 | 不能直接比的地方 |
| --- | ---: | --- | --- |
| REAL v2 | 121 | Nova Act v1.0 72.9%、Sonnet 4.5 71.1%、Haiku 4.5 67.4%（Amazon，每题 5 遍平均，70 步） | `zilloft` 站点已下线，10 题做不成，另有 1 题的官方判分脚本是空的，我们的上限是 90.9%；我们每题 1 遍 |
| Odysseys2 | 100 | BrowserCode（60 分钟，high）：Opus 5.5 71.2、Grok 4.7 68.2、GPT-5.6 Luna 59.7；GPT-6 Astra 缺省档 84.6 | 证据怎样打包没有完整公开；活网站会变；公布方没有拿人工标注验过判官 |
| WebVoyager | 643 | 没有同一批题、同一种判法的。Browser Use 的 89.1% 是 586 题，由人改判过失败项 | 64 题的日期往后挪过 |

怎样读：分数越高越好。每个成绩都要和区间一起报，121 题上一个成绩的 95% 区间约正负 9 个百分点。

跑法在 [`bench/product/run.mjs`](bench/product/run.mjs) 的文件头，协议在 [`protocols.mjs`](bench/product/protocols.mjs)。

---

返回 [优化区](../README.md)。
