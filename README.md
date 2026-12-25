# 材料：官方 Agent 与官方 Plugin

这条分支只放过程材料，不进主干，与主干没有共同历史，不要合并。路线图在 https://github.com/nemori-ai/omne-harness-lite/issues/2674 。

规则以 `integration/mainline` 上的正式文档为准；这里与正式文档不一致时，按正式文档做。

| 文件 | 是什么 |
| --- | --- |
| `spec-1.md` | 官方 Agent 与官方资产的一套规则：实施规格 |
| `requirements.md` | 需求、用户旅程、不变式 |
| `impact.md` | 领域影响、分级、总边界 |
| `design.md` | 细化设计、全化表、复用论证、方案论证。开工参考 |
| `architecture-check.md` | 两程的设计对顶层架构逐条核对的结论与依据 |
| `landing.md` | 每项设计产出落在哪份正式文档 |
| `agents/general-purpose/AGENT.md`、`agents/coding/AGENT.md` | 两份提示词的定稿，逐字搬入 |
| `spec-2.md` | 目标收成一份官方 Plugin：实施规格 |
