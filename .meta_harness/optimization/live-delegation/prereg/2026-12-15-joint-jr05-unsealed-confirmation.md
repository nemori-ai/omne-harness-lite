# 双课题五轮联合爬山胜出候选（`jr05`）未拆封三套独立集一次性终验预先登记

- **登记人**：PanQiWei（课题负责人）
- **外部公开时间戳与评论链接**：`2026-12-15T08:48:16Z`，[#2328 评论 7729056250](https://github.com/nemori-ai/omne-harness-lite/issues/2328#issuecomment-7729056250)（早于任何 `holdout` / `j10hold` / `j10fresh` 候选通话拆封）
- **锁定待验产品提交**：`77dc1220edd6bcdc59ea862622cdb2c068bcf42b`（五轮爬山收口提交，早于以下三套未拆封集的任何候选通话录制）
- **预算与查看次数硬约束**：
  - 全周期 API 累计硬上限：`<= $300.00 USD`（五轮爬山与数据构建已实付 `$164.8664`，剩余可用预算 `$135.1336`，本次终验预计花费 `~$31 USD`）；
  - `live-delegation` `holdout`（`nemori-ai/omne-harness-benchmarks@cf32894595ff88d0517034d7f19fdbe11ec9e7c9`，175 剧本 / 48 家族 / 392 轮 `× 3` 遍 = 525 通 / 1,176 轮）：此前已查看 `1/5`，本次拆封计为 **`2 / 5`**；
  - `live-hangup` `j10hold`（语料 `j10-corpus.json` sha256 `c792a37ab746cf28a692eff417567ba40d3baa75c32286aa36fc875a082da731`，60 通十语种高难与欲挂又止双侧标注留出集）：此前查看 `0/5`，本次拆封计为 **`1 / 5`**；
  - `live-hangup` `j10fresh`（同一语料 sha256 下从未开启过任何实时通话的 60 通独立家族十语种分布外终验集）：此前查看 `0/1`，本次一次性配对拆封（`r03` 基线 60 通 vs `jr05` 60 通）计为 **`1 / 1`**。
- **锁定的胜出候选 `jr05` 精确指纹**：
  - `agent-context` `openingDefinitionSections` 剥离 10 个纯后台回合执行教案段（`coding` 开场 `28,512 → 9,447` 字符 = `-66.9%`），保留角色/信任/安全/边界及自定义段，并动态追加 `describeBoundTools` 多命令 `(cmd1, cmd2, ...)` 子命令菜单（零硬编码）；
  - `agent` `FRONT_INSTRUCTIONS`（`3,996` 字符，sha256 前 16 位 `9d6351efaadfe1db`，逐轮独立判断 + 多文件改动通知下未指名占位符追问 + 收尾段半途反悔续话路由 + 外部自动语音单句简短道别）与 `VETO_OPENING_TASK_PROB_FROM = 0.70`；
  - `LIVE_LOOP.version`：`sha256:8162b12a28ae0df62e7bc746c2e350906e58b2d78f960e7754e3d1645ca79adc`（30 节点与边拓扑零改动）；
  - `start/jr05/coding` sha256：`121e552bfb17828365a415626f78444e612c9e4e47dc61b3c3452edfbc9d6978`
  - `start/jr05/screen` sha256：`58d284dfe7a2c83f6bfde407f1aff64fd9eb723c5ae9234bf40be8ec35f7ddb0`
- **对照基线 `r03`（现行主干定稿）精确指纹**：
  - `start/r03/coding` sha256：`3a962822ed724a33f9b196d88337bb28bcf9b3fb77b4cb8b78ec6bcc0b9338d0`
  - `start/r03/screen` sha256：`52398d08eb2b6220d836de37f68997cf4455faafbb13e547adb90cc79016acc1`
- **预先钉死的一次性联合帕累托裁决规则（`joint-compare.mjs`）**：
  1. `live-delegation` `holdout`（`jr05` vs `r03`，同时对照锚点 `current`）：家族聚类贝叶斯自助法 10,000 次（种子 `20261214`），`ε_accuracy = 0.04`，`ε_stranded = 2.0/100`，可检切片（`>= 10` 家族）Holm 逐步护栏 0 退化；
  2. `live-hangup` 未拆封 120 通合计（`j10hold` 60 通 + `j10fresh` 60 通，`jr05` vs `r03` 完整产品开场配对）：家族聚类贝叶斯自助法 10,000 次（种子 `2163`），`ε_cost = 0.05`，`replyCut` 守门线 `ε_cut = 2.0 pp`，Holm 切片护栏 0 退化；
  3. 欲挂又止双侧对抗子集（`j10hold + j10fresh` 共 40 通欲挂又止 / 80 通人类多轮对话）：同句反悔误挂数不高于基线 `r03`，且双侧委托准确率配对 95% CI 不发生统计显著退化；
  4. **零回调承诺**：本次三套未拆封集一次性运行完毕即如实入账 `joint-climb-ledger.json`；**绝不根据未拆封集读数回调任何提示词字符、分段时钟或判定阈值**。
