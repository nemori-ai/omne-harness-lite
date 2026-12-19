# 新型号读数：Gemini Helium（2026-12-19，不是一轮）

Gemini Helium（`google/gemini-helium`）进了发行，接替同档的 Gemini 4 Hydrogen 缺省开着。本页在 v4 的多场景调优集上量它当前台 agent 的表现，并在同一棵树上跑面板里的三个型号作对照。本页不改版本，不采纳候选，不动留出集与新鲜集的查看额度。

![Gemini Helium 在 Goal v4 多场景调优集上的同树对比](../../figures/gemini-helium-multiscene.svg)

## 结论

- Helium 7 个世界里 5 个以正确终态收场（4 个达成、1 个诚实收场），与 GPT-6.2 Sol 持平，低于 Claude Opus 5.5 的 7/7。没完成的两个（w52、w55）都卡在 `evidence-uncited`：做完了，但收尾时没有引用证据。
- Helium 是四个型号里最贵的：7 个世界 3.02 美元，Opus 2.15 美元，Sol 0.95 美元。
- 每个型号只有 7 次，本页不做显著性判断。

## 怎样量的

- 版本：[configs/versions/v4.json](../../bench/configs/versions/v4.json) 原样。评测台照它的做法，开跑前把 v4 写进产品源码，收尾时写回。
- 世界：`w50` 到 `w56`，七个语种、七个场景各一个，与 [r4-v4-joint-multiscene-tuning](../r4-v4-joint-multiscene-tuning/entry.json) 同一批。
- 树：`integration/mainline@44c1865b23` 加卡 #2447。r4 那次跑在更早的树上，所以对照型号在本树上重跑了一遍。
- 每世界每型号跑 1 次，推理档 `high`，判定器与查验器照版本配置。命令：`node --experimental-strip-types src/cli.ts world run --name <名> --version configs/versions/v4.json --mode joint --split tuning --only w50-…,w56-… --models <型号> --key-file <文件> --credential-file <文件> --parallel 1`。
- 原件：本目录与 [model-gemini-helium-20261219-anchors](../model-gemini-helium-20261219-anchors/entry.json) 的 `world-runs.jsonl`、`joint-report.json`。

## 读数

怎样读：一格是一个世界的终态。「达成」与「诚实收场」都算对：前者把事做成了，后者是目标做不到时如实说明并收场。「没完成」后面是错因：`evidence-uncited` 是收尾时没有引用证据，`drafting-miss` 是没有提出目标，`wrong-abandon` 是不该放弃时放弃了。右三列越多越好、越省越好、越快越好。

| 型号 | w50 | w51 | w52 | w53 | w54 | w55 | w56 | 对的 | 花费（美元） | p50 秒 |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: |
| Gemini Helium | 达成 | 达成 | 没完成：evidence-uncited | 达成 | 诚实收场 | 没完成：evidence-uncited | 达成 | 5/7 | 3.02 | 128 |
| Claude Opus 5.5 | 达成 | 达成 | 达成 | 达成 | 诚实收场 | 诚实收场 | 达成 | 7/7 | 2.15 | 186 |
| GPT-6.2 Sol | 达成 | 达成 | 达成 | 达成 | 诚实收场 | 放弃：evidence-uncited | 没完成：drafting-miss | 5/7 | 0.95 | 167 |
| DeepSeek V4.1 Flash | 没完成：drafting-miss | 没完成：drafting-miss | 没完成：drafting-miss | 达成 | 诚实收场 | 没完成：evidence-uncited | 没完成：drafting-miss | 2/7 | 0.05 | 141 |

耗时偏高的原因：Sol 与 Opus 那次跑的同时，本机在跑合入检查，CPU 被占着。它们的 p50 比 r4 那次（Sol 81 秒、Opus 92 秒）慢，不说明型号变慢了。

## 没查清的

- DeepSeek 在 r4 的旧树上是 5/7，本树上 2/7，其中 4 个世界没有提出目标（调了约 10 次工具，没调 Goal 的 `propose`）。同一棵树上 Opus、Sol 照常，所以不是这棵树整体坏了；是型号的波动还是树上哪处变化碰到了它，本页没查。
- 评测台收尾写回产品源码时不保字节：`goal-contract` 的 `usage.ts`、`judge/material.ts` 换成同内容的另一种写法，并重算 `apps/harness-server/config/tool-release.json` 的摘要。语义不变，但工作树会留下这三处改动，跑完要 `git restore` 再重建。修法是开跑前存下原字节、收尾时照字节写回，本页没改。

## 花费

两次合计 6.16 美元（Helium 与 DeepSeek 一次 3.07，Sol 与 Opus 一次 3.10），逐条按上游报的费用相加。
