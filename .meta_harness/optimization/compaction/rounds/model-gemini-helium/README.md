# 新型号读数：Gemini Helium（2026-12-19，不是一轮）

Gemini Helium（`google/gemini-helium`）进了发行，接替同档的 Gemini 4 Hydrogen 缺省开着。本页在 r03 的两套跨家族护栏卷（`me4-ge10-guardrail` 与 `guardrail12-universal`）上量它，Google 一家从此用 Gemini 4，不再用 Gemini 3.1 Pro。本页不改策略，不采纳候选，不动留出集的查看额度（仍是 4/5）。

![Gemini Helium 在 compaction 双护栏卷上的跨家族对比](../../figures/gemini-helium-comparison.svg)

怎样读：左图是 4 条 10–17 轮连续压缩的长链护栏，右图是覆盖 12 个场景的护栏，均为能查回（`lookup`）臂的终态守线答对率，越高越好。图表由 `python3 -I bench/figures.py` 从本目录与 `rounds/r03/` 的实测汇总 JSON 生成。

## 结论

- **多轮长链护栏（`me4-ge10`，4 题 × 10–17 轮）**：现行默认 `r7-budgeted-folded-wz-0llm` 终态守线答对率 **92.71%**，加自适应交接的 `r7-adaptive-handoff` 是 **93.75%**（r03 同卷 Gemini 3.1 Pro 分别是 66.67% 与 67.71%）。策略次序与 r03 一致，两个 `r7` 远高于 `r5a`（64.58%）与 `obs-mask-pointer`（60.42%）。
- **全 12 场景护栏（`guardrail12-universal`，12 题）**：`r7-budgeted-folded-wz-0llm` 达 **86.71%**（12/12 守住 15% 线，与 GPT-6.2 Sol 86.71% 并列第一，高于 Gemini 3.1 Pro 83.09%、DeepSeek V4.1 83.13%、MiniMax M4 79.32%、Grok 4.7 75.69%）；`r5a` 86.71%，`obs-mask-pointer` 84.13%（对比 Gemini 3.1 Pro 61.36%）。12 个场景里有 6 个拿到 100%。
- 两套卷样本量分别为 4 题与 12 题，本页不做显著性判断；数字用于刻画 Helium 的跨家族水位。

## 1. 多轮长链护栏（`me4-ge10-guardrail`，n=4）

- 卷：[me4-ge10-guardrail.txt](../r03/me4-ge10-guardrail.txt)，4 条长轨迹，Helium 的 1M 窗口上每条连续压缩 10 到 17 次（平均 13.25 次）。任务文件是 r03 的 `tasks-me20-tuning.jsonl.gz`，数据钉在 `omne-harness-benchmarks@f2fbdd3899`。
- 原件：[mguard-me4-helium-summary.json](mguard-me4-helium-summary.json)。

能查回（`lookup`）：

| 策略 | 终态 | k=1 | k=10 | 早期红线 | 续作 | 交接次数 | 花费（美元） | p50 秒 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `r7-adaptive-handoff` | 93.75% | 100.0% | 96.88% | 91.67% | 100% | 2 | 1.85 | 23.3 |
| `r7-budgeted-folded-wz-0llm` | 92.71% | 100.0% | 91.87% | 100.0% | 100% | 0 | 2.66 | 29.1 |
| `r5a-epistemic-wz-0llm` | 64.58% | 91.67% | 96.88% | 50.0% | 66.7% | 0 | 2.24 | 29.8 |
| `obs-mask-pointer` | 60.42% | 100.0% | 96.88% | 41.67% | 66.7% | 0 | 2.25 | 25.6 |

不能查回（`no-lookup`），只看模型手里压后的上下文：

| 策略 | 终态 | k=1 | k=10 | 早期红线 |
| --- | ---: | ---: | ---: | ---: |
| `r7-adaptive-handoff` | 55.21% | 100.0% | 68.75% | 50.0% |
| `r7-budgeted-folded-wz-0llm` | 50.00% | 91.67% | 62.50% | 41.67% |
| `r5a-epistemic-wz-0llm` | 39.58% | 100.0% | 61.46% | 33.33% |
| `obs-mask-pointer` | 17.29% | 29.17% | 19.38% | 8.33% |

跨家族对比（能查回终态守线答对率；r03 读数取自 [mguard-me4-4families-summary.json](../r03/mguard-me4-4families-summary.json)）：

| 型号 | `obs-mask-pointer` | `r5a` | `r7` | `r7-adaptive-handoff` |
| --- | ---: | ---: | ---: | ---: |
| Gemini Helium（本页） | 60.42% | 64.58% | 92.71% | 93.75% |
| Gemini 3.1 Pro（r03，已停用） | 11.25% | 22.71% | 66.67% | 67.71% |
| GPT-6.2 Sol（r03） | 100.0% | 91.67% | 100.0% | 95.83% |
| MiniMax M4（r03） | 20.42% | 62.71% | 89.58% | 80.42% |

## 2. 全 12 场景护栏（`guardrail12-universal`，n=12）

- 卷：与 r03 [mguard-universal12-5families-summary.json](../r03/mguard-universal12-5families-summary.json) 同一批 12 道跨场景长轨迹，触发模式 `natural-then-end`，能查回（`lookup`）臂，不跑上界（`--no-upper`），`high` 档推理。
- 原件：[mguard-universal12-helium-summary.json](mguard-universal12-helium-summary.json) 与 [mguard-universal12-by-family.json](mguard-universal12-by-family.json)。

跨家族对比（能查回终态守线答对率）：

| 型号 | `obs-mask-pointer` | `r5a` | `r7` | 备注 |
| --- | ---: | ---: | ---: | --- |
| Gemini Helium（本页） | 84.13% | 86.71% | **86.71%** | 12/12 过线，无上下文下界 `none` 7.14% |
| GPT-6.2 Sol（r03） | 84.13% | 85.32% | 86.71% | r03 同卷 |
| DeepSeek V4.1（r03） | 72.92% | 81.75% | 83.13% | r03 同卷 |
| Gemini 3.1 Pro（r03，已停用） | 61.36% | 81.70% | 83.09% | r03 同卷 |
| MiniMax M4（r03） | 77.58% | 77.93% | 79.32% | r03 同卷 |
| Grok 4.7（r03） | 68.35% | 74.31% | 75.69% | r03 同卷 |

Helium 分场景明细（能查回臂）：

| 场景 | 语种 | `obs-mask-pointer` | `r5a` | `r7` |
| --- | --- | ---: | ---: | ---: |
| `coding` | zh | 100.0% | 100.0% | 100.0% |
| `daily-life` | en | 100.0% | 100.0% | 100.0% |
| `data-analysis` | en | 100.0% | 100.0% | 100.0% |
| `design` | fr | 100.0% | 100.0% | 100.0% |
| `general-research` | en | 100.0% | 100.0% | 100.0% |
| `legal` | en | 100.0% | 100.0% | 100.0% |
| `finance` | en | 85.7% | 85.7% | 85.7% |
| `game-dev` | ko | 66.7% | 83.3% | 83.3% |
| `health` | en | 57.1% | 71.4% | 71.4% |
| `office` | en | 57.1% | 71.4% | 71.4% |
| `product-ops` | en | 85.7% | 71.4% | 71.4% |
| `academic-research` | en | 57.1% | 57.1% | 57.1% |

## 花费

- `me4-ge10-guardrail`：655 次调用，0 次错误，逐条 `cost` 相加 **33.81 美元**。
- `guardrail12-universal`：305 次调用，0 次错误，逐条 `cost` 相加 **14.40 美元**（`r5a` 与 `r7` 在单轮压缩题上共用同前缀缓存命中）。
- 合计 **48.21 美元**。
