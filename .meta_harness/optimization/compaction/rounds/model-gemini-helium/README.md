# 新型号读数：Gemini Helium（2026-12-19，不是一轮）

Gemini Helium（`google/gemini-helium`）进了发行，接替同档的 Gemini 4 Hydrogen 缺省开着。本页在 r03 的跨家族护栏卷上量它，Google 一家从此用 Gemini 4，不再用 Gemini 3.1 Pro。本页不改策略，不采纳候选，不动留出集的查看额度（仍是 4/5）。

## 结论

- 现行默认 `r7-budgeted-folded-wz-0llm` 在 Helium 上终态守线答对率 92.71%，加自适应交接的 `r7-adaptive-handoff` 是 93.75%。r03 同卷上 Google 一家用的 Gemini 3.1 Pro 分别是 66.67% 与 67.71%。
- 策略的次序与 r03 一致：两个 `r7` 远高于 `r5a`（64.58%）与 `obs-mask-pointer`（60.42%）。
- 只有 4 道题，本页不做显著性判断；数字只用来看 Helium 在这一卷上落在哪一档。

## 怎样量的

- 卷：[me4-ge10-guardrail.txt](../r03/me4-ge10-guardrail.txt)，4 条长轨迹，Helium 的 1M 窗口上每条都连续压缩 10 到 17 次（平均 13.25 次）。任务文件是 r03 的 `tasks-me20-tuning.jsonl.gz`，数据钉在 `omne-harness-benchmarks@f2fbdd3899`。
- 策略：`obs-mask-pointer`、`r5a-epistemic-wz-0llm`、`r7-budgeted-folded-wz-0llm`、`r7-adaptive-handoff`；两臂：能查回（`lookup`）与不能查回（`no-lookup`）；在第 1 次与第 10 次压缩处取点，终态再答一次。Google 家族按 `strategies.py` 的规则用 `high` 档推理。
- 窗口与触发线取 Helium 在 `official-profiles.json` 里的真实档案（窗口 1,048,576，输出上限 65,536，触发线 95%）。
- 每题每格跑 1 次。命令：`uv run --no-project --with tiktoken python -I bench/eval/multiepoch_eval.py live-curve --tasks <tasks-me20-tuning.jsonl.gz> --ids rounds/r03/me4-ge10-guardrail.txt --models google/gemini-helium --strategies obs-mask-pointer,r5a-epistemic-wz-0llm,r7-budgeted-folded-wz-0llm,r7-adaptive-handoff --arms no-lookup,lookup --checkpoints 1,10 ...`。汇总原件是 [mguard-me4-helium-summary.json](mguard-me4-helium-summary.json)。

## 读数

怎样读：「终态」是压完最后一次之后的守线答对率，越高越好，是本卷的主读数；`k=1`、`k=10` 是第 1 次、第 10 次压缩后的答对率；「早期红线」是最早几条约束在终态还守着的比例；「续作」是压完之后接着干活的通过率；花费是这一格 4 道题的合计。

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

和 r03 同卷的别家比（能查回，终态守线答对率；r03 的数取自 [mguard-me4-4families-summary.json](../r03/mguard-me4-4families-summary.json) 与[论文的护栏表](../../papers/state-folded-multiepoch-handoff/README.md)）：

| 型号 | `obs-mask-pointer` | `r5a` | `r7` | `r7-adaptive-handoff` |
| --- | ---: | ---: | ---: | ---: |
| Gemini Helium（本页） | 60.42% | 64.58% | 92.71% | 93.75% |
| Gemini 3.1 Pro（r03） | 11.25% | 22.71% | 66.67% | 67.71% |
| GPT-6.2 Sol（r03） | 100.0% | 91.67% | 100.0% | 95.83% |
| MiniMax M4（r03） | 20.42% | 62.71% | 89.58% | 80.42% |

r03 跑在 2026-12-16 的树上，本页跑在 `integration/mainline@44c1865b23` 加本程改动的树上。四种策略都在 Python 侧确定性地折叠，只有作答的型号走网关，所以树的差别对这张表影响很小（推出的，没有单独量）。

## 花费

655 次调用，0 次错误，逐条按上游报的 `cost` 相加 33.81 美元。

## 为跑这次评测修的量具

- `bench/eval/bridge.ts`：#2379 把 `default-plan` 与 `default-preparation` 换成了零模型折叠，旧文件没了。只有旧的 `anchor` 策略用得到它们，现在改成用到时再加载，文件不在就答没有，其余策略照常跑。
- 同一个文件删掉了把 `google/gemini-3.1-pro-preview` 别名到 Neon 档案的那段：Google 一家往后只跑 Gemini 4。
