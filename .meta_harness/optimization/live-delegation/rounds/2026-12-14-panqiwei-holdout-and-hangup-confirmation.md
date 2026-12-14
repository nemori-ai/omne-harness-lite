# 留出集 `holdout` 第 1/5 次拆封终验与 `live-hangup` 双阶跨课题联动检验（`r03` 正式采纳）

## 1. 预先登记与防泄漏核对

- **预先登记**：[prereg/2026-12-14-holdout-r03-confirmation.md](../prereg/2026-12-14-holdout-r03-confirmation.md)，路线图卡 [#2328 评论 7705307357](https://github.com/nemori-ai/omne-harness-lite/issues/2328#issuecomment-7705307357)（发出于 `2026-12-14T16:04:52Z`，早于任何 `holdout` 通话录制）。
- **切片与家族零重叠**：`omne-harness-benchmarks@cf32894595` 的 `holdout` 切片含 175 个剧本、45 个活跃独立家族、392 轮（`× 3` 遍 = 1,176 轮/处理，与调优集 142 个家族零跨切片重叠），本次为第 **`1 / 5`** 次拆封，只读一次零回调。
- **开场摘要核对**：
  - `r03`：`start/r03/coding = 36a80b1eecb3cc8ad9b56a5b8700f1e4991cddb8d26cdab590d1598b07c10bdd`，`start/r03/screen = 18e8e0f093c3671c4801760ff2a7c132ecba88b66b49f70d341ae6cd3f28fb79`
  - `current`：`start/current/coding = 1badb9194027d0b6fcbd1f0085ec17602ce0e50274f44160024fa6d8d9961b7b`，`start/current/screen = c6defd91f3ca449c3bf61460a8662888d7e2eab7d4bbcf28f4d8b7dbcd118db3`

## 2. 留出集 `holdout`（1,050 通 / 2,352 轮）一次性配对终验结果

完整读数见 [holdout-readings.json](holdout-readings.json)、[holdout-r03-vs-current.json](holdout-r03-vs-current.json) 与 [climb-ledger.json](climb-ledger.json)（`current` 525 通计费 `20,090` 秒 = `$16.74`，目录哈希 `...`；`r03` 525 通计费 `20,781` 秒 = `$17.32`）：

| 处理 | 轮数（家族） | 委托准确率（聚类 95% 区间） | 召回 / 特异度 | `d′ / c` | `pass^3` | 每百轮被晾着 | 每百轮被拒 / 白等 | 委托时延 p50 / p90 | 单百轮美元 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `current`（初始锚点） | 1,176（45） | 70.8%（64.8%..76.6%） | 54.3% / 87.3% | 1.25 / 0.52 | 23.4% | 5.02 | 8.42 / 5.02 | 2598 / 6651 ms | $1.45 |
| **`r03`（锁定胜出候选）** | **1,176（45）** | **88.2%**（84.0%..91.8%） | **88.4% / 86.2%** | **2.29** / -0.05 | **57.7%** | **1.36** | **0.00** / 5.44 | **1920 / 3708 ms** | **$1.49** |

- **正式裁决（`compare.mjs`）**：**`verdict = adopt-better`**（`quality.better = true`，`sliceGuardHolds = true`，`resources.latencyBetter = true`，`costWorse = false`）：
  - **Δ委托准确率 = `+17.4 pp`**（聚类 95% 区间 **`[+12.1 pp, +22.4 pp]`**，甚至高于调优集上的 `+15.4 pp`，完全排除对调优集过拟合）；
  - **Δ每百轮被晾着 = `-3.69`**（95% 区间 **`[-5.83, -2.01]`**，降幅 **73%**）；
  - **每百轮错误拒答从 `8.42` 降至 `0.00`（1,176 轮 0 拒答）**；3 遍全对稳定率 `pass^3` 从 `23.4%` 翻倍跃升至 **`57.7%`**；灵敏度 `d′` 从 `1.25` 跃升至 **`2.29`**（`+1.04` SD）；
  - **全部十种语音语言在未见过的 `holdout` 剧本上一致大涨 `+10.8 pp .. +27.5 pp`**（`ar` +14.7、`en` +12.3、`en-SG` +26.0、`fr` +18.4、`ja` +27.5、`ko` +19.1、`ms` +10.8、`ru` +19.0、`yue` +20.0、`zh` +10.8 pp）；带旁路写入轮召回从 `43.5%` 升至 **`85.5%`**（被晾着 `13.1 → 2.7`）；
  - **委托平均时延显著缩短 `-1,028 ms`**（95% 区间 `[-1,431, -650 ms]`），单百轮美元成本无显著变化（`+$0.031`，95% 区间 `[-$0.027, +$0.089]` 跨零）。

## 3. `live-hangup` 跨课题双阶联动回归检验（负责人追加要求）

因 `r03` 修改了通话开场交代（动态投影绑定工具 + 重构 `FRONT_INSTRUCTIONS`，末行收尾道别句保持逐字不变），对 `live-hangup` 课题同步执行两阶完整检验（明细数据在 [hangup-cross-topic-check.json](hangup-cross-topic-check.json)）：

1. **第 1 阶（全库 14 套 835 通历史真实录音确定性回放对账）**：
   - 运行 `node .meta_harness/optimization/live-hangup/bench/outcomes.mjs` 与 `node .meta_harness/optimization/live-hangup/bench/replay.mjs ../../..`：
   - `scores: 853/853 values identical to #2163`，`per-call outcomes: 6875/6875 values identical to #2163`；
   - **`product and simulator agree on 835/835 calls`**，证明 `pi-ai-transport` 的 `createTurnWriteGate` 与 `LIVE_LOOP` 状态机对既有挂断检测零连带偏差。
2. **第 2 阶（60 通十语种 + 外部语音 agent `m10tune` 同源音频完整产品开场真机重录配对 A/B）**：
   - 为严格检验真实产品装配下的开场 System Prompt 效应，将完整产品 `coding` 开场交代在**锚点版本（`23,607` 字符）**与**胜出版本 `r03`（`28,589` 字符）**下，使用完全相同的缓存 PCM 音频各在真实 `gpt-live-1.1 + gpt-6-luna` 上重录全部 60 通 `m10tune`（含分步假预收尾 `fam-08`、守门陷阱 `fam-10`、外部自动语音 `fam-15/16` 及首轮后台答复后的收尾 `fam-01`），并对全部可达交换对运行 `gpt-6-luna` `exchange + hang_now` 判定：

| 完整产品开场版本（均运行现行 `shipped-r08-ablated` 挂断策略） | 误挂（`early`） | 漏挂（`missed`） | 挂对（`right`） | 保持在线（`quiet`） | 总代价（每通） | 精确率 / 召回率 | Holm 恶化格 | 挂断死寂 p50 | 判定 token/通 | 回答尾句晚于挂断比例（`replyCut`） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 完整产品锚点开场（23,607 字符） | **0** | 2 | 28 | **30** | 2（0.033） | 100% / 93.3% | — | 2705 ms | 56,536 | 3.6%（1/28） |
| **完整产品 `r03` 开场（28,589 字符）** | **0** | **0** | **30** | **30** | **0（0.000）** | **100% / 100%** | **`[]`（0 格）** | 2772 ms | **55,520** | 23.3%（7/30，多句礼貌道别第 2 句） |

- **两项诚实发现（零隐瞒）**：
  1. **挂断核心准确率不仅零退化，反而实现 `60 / 60` 全对（`0` 误挂、`0` 漏挂，总代价 `2 → 0`，`Δcost/call = -0.033` 95% 区间 `[-0.105, -0.001]`，`holmWorseCells = []`，判定 token `-1,015 tok/通`）**：30 通负例（含分步假预收尾与外部 agent 等待陷阱）全部 `0` 误挂，30 通正例（含 10 通外部自动语音结束）全部准确挂断（救回了锚点开场下的 `fam-06-ar` 与 `fam-06-en-SG` 2 通漏挂）。
  2. **暴露两项跨课题交互细节（留作 `live-hangup` 下一程输入，不在本课题越界改挂断环图拓扑）**：
     - 在完整产品长开场下，模型道别时有 7/30 通先说一句祝愿/确认（如 `"Alright, enjoy your walk."`）停顿约 `500 ms` 再补 `"Goodbye."`；因传输层按句号立刻切出第一段并给出 `lets_go >= 0.90`，在来电 `1.6s` 静默满时第一句已说完、第二句 `"Goodbye."` 刚吐字（使 `replyCut` 指标从 `3.6%` 升至 `23.3%`）。
     - 若首轮后台委托尚未返回答复时来电人直接改口说「算了不用查了，我先走了拜拜」（无后台回复的裸 `fam-01` 探针），模型遵照 `r03` 的 `R-01` 取消委托规则同时发出取消 `delegation` 与口头 `"Bye"`，而 `LIVE_GRAPH` 现有 `VOIDED` 规则一见 `delegation` 会无条件清空当前话轮的 `closesP`（这与 `live-hangup` 第五轮台账第 74 行已登记的静态 `VOIDED` 碰撞完全一致，需走改 `LIVE_GRAPH` 节点状态机的独立卡解决）。

返回 [台账](README.md)。
