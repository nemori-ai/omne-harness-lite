# 留出集 `holdout` 第 1/5 次拆封终验预先登记（`r03` vs 锚点 `current`）

- **登记人**：PanQiWei（课题负责人）
- **外部时间戳与评论链接**：`2026-12-14T16:04:52Z`，[#2328 评论 7705307357](https://github.com/nemori-ai/omne-harness-lite/issues/2328#issuecomment-7705307357)（早于任何 `holdout` 通话录制）
- **钉住的数据仓库版本**：`nemori-ai/omne-harness-benchmarks@cf32894595ff88d0517034d7f19fdbe11ec9e7c9`（`data-pin.json`）
  - `holdout` 切片：175 个剧本、48 个独立家族、392 轮（`× 3` 遍 = 1,176 轮/处理，与 `tuning` 的 142 个家族零跨切片重叠），此前查看次数 **`0 / 5`**，本次拆封计为 **`1 / 5`**。
- **锁定待验胜出候选（`r03`）**：
  - `pi-ai-transport` 传输层话轮临界区写入缓冲门 `createTurnWriteGate`（来电转写增量起至模型发出委托或首个输出转写增量前暂存合并 `context` 写入，5 秒安全上限，`directive/speak` 直通）；
  - `agent-context` `prepareOpening` 动态投影当前会话实际绑定 `ToolAdoption[]`（`describeBoundTools`：含多命令工具 `commands[].name` 菜单，零硬编码）；
  - `agent` `FRONT_INSTRUCTIONS`（`3,130` 字符，sha256 前 16 位 `6da792eec9c0b44c`，零工具/领域硬编码，末行挂断道别指令与锚点逐字一致）；
  - `start/r03/coding` sha256：`36a80b1eecb3cc8ad9b56a5b8700f1e4991cddb8d26cdab590d1598b07c10bdd`
  - `start/r03/screen` sha256：`18e8e0f093c3671c4801760ff2a7c132ecba88b66b49f70d341ae6cd3f28fb79`
- **对照初始锚点（`current`）**：
  - `start/current/coding` sha256：`1badb9194027d0b6fcbd1f0085ec17602ce0e50274f44160024fa6d8d9961b7b`
  - `start/current/screen` sha256：`c6defd91f3ca449c3bf61460a8662888d7e2eab7d4bbcf28f4d8b7dbcd118db3`
- **只读一次终验与跨课题联动协议**：
  1. 在 `holdout` 上一次性录制 `current` 与 `r03` 各 `175 × 3 = 525` 通（共 `1,050` 通），经双异族评判 + 第三族平票裁决生成 `holdout` 观测，运行一次 `compare.mjs --candidate r03 --parent current`（家族聚类贝叶斯 Bootstrap 10,000 次，种子 `20261214`，`ε_accuracy = 0.04`，`ε_stranded = 2.0/100`，可检切片 `>= 10` 家族 Holm 逐步护栏）；**不论结果如何，绝不在 `holdout` 上回调任何字符或阈值**。
  2. 同步在 `live-hangup` 课题上执行双阶联动检验：第 1 阶 `bench/replay.mjs` 全库 835 通逐通对账；第 2 阶复用 `m10tune` 60 通十语种 + 外部语音 agent 完全相同的缓存 PCM 音频，在真实 `gpt-live-1.1 + gpt-6-luna` 上以 `r03` 新开场交代重录并运行 `live-hangup/bench/compare.mjs --epsilon 0.05` 配对核验零连带退化。
