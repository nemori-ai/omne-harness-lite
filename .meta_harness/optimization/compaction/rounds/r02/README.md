# r02：真实百万窗口量具换代、超长测评集 v2 与七轮 Wyner–Ziv 爬山（2026-12-15）

本页记录换回真实型号窗口与 `Sessions` 查回旁路后的第二版测评集（Dataset v2）落盘、第 0 阶全量 3,552 单元结构回放，以及在 $200 预算内的七轮（R0–R7）实测迭代、反证自审、六大家族护栏与封存留出集终验。预先登记见 [prereg/r02-scale.md](../../prereg/r02-scale.md)；完整方法、消融、错例与生成图表见方法论文 [papers/wyner-ziv-reasoning-spine](../../papers/wyner-ziv-reasoning-spine/README.md)；全部汇总指标的数据源在 [paper-metrics.json](paper-metrics.json)。

## 1. 为什么旧 103 轮（`hc-20261212`）卡在 ~79.8%

1. **按题缩窗把百万窗口砍成 3.5 万中位预算**：旧 `stage1.py` 设 `W_eval = H / 0.95 + F`，157 题调优卷中位仅约 3.5 万 token（`≥60 万` 仅 1 题，`≥85 万` 为 0 题），`15% W` 守线只剩约 5 千 token，直接堵死真实百万窗口下「清旧工具大输出、留结构索引与推理骨架」的主路径，也从未触及 Anthropic（硬上限 `87.2 万 < 0.95 × 100 万`）与 OpenAI（硬上限 `92.2 万 < 0.95 × 105 万`）先于 `0.95 W` 触发压缩的真实边界。
2. **禁掉常驻 `Sessions` 查回切断解码端旁路**：旧评测固定 `tool_choice="none"`，使 `packages/session/SPEC.md` `SH-6` 保证可搜可读的本会话日志变成死存储。

## 2. 量具换代与 Dataset v2（钉扎 `omne-harness-benchmarks@fa5ab31348`）

- **真实窗口 + 多轮链式压缩 + `Sessions` 查回量具**：[bench/eval/bridge.ts](../../bench/eval/bridge.ts) 直接加载编译后的产品包 `@omne-harness/{message,context-compaction,request-context-contract,session-search,session-tools,tool-contract,tool}` 与 `official-profiles.json`，驱动 1 至 13 轮链式 `judgeCompaction`（`CompactionBase = initial | previous`）与真实 `Sessions`（`search`、`read`、`list`、`show`）；Python 侧 [profiles.py](../../bench/eval/profiles.py)、[strategies.py](../../bench/eval/strategies.py)、[candidates.py](../../bench/eval/candidates.py)、[scale_eval.py](../../bench/eval/scale_eval.py)、[compare_scale.py](../../bench/eval/compare_scale.py) 与 [build_hard_behavioral.py](../../bench/eval/build_hard_behavioral.py) 构成完整评测、聚类自助法配对检验与硬核行为卷重建流水线。
- **Dataset v2**：原 1,220 条记录在 `labels/splits.json` 中的归属零变动，`peteromallet/my-dataclaw-data` 整源封存不碰；新增 `dataclaw-zhiyaowang`、`dataclaw-woctordho`、`share-codex`、`beam-scale`、`longmemeval-m` 五个钉死提交版本的公开免登录超长源，全集扩至 **1,326 条**（`diagnostic` 24、`tuning` 787、`holdout` 515；`≥60 万` token **148 条**、`≥85 万` **103 条**、`≥100 万` **37 条**），离线 `load_check.py` 三切片全过。
- **第 0 阶 3,552 单元结构回放（$0.00）**：148 道 `≥60 万` 题 × 6 型号 × 4 策略全部 **0 规划拒绝**；现行默认 `anchor`（16%）仅 `36/888`（**4.1%**）低于 `15% W` 守线，`anchor-10pct`、`obs-mask-pointer`、`tool-evict-pointer` 均为 `888/888`（**100.0%**）。

## 3. 七轮实测与花费台账（专用爬山账本 $177.76 / $200.00，共 11,104 次 API 调用）

| 轮次 | 评测卷（切片归属） | 关键对照与守线答对率（`lookup` 臂） | 关键发现与去向 |
| --- | --- | --- | --- |
| `R0` | [dev24-tuning.txt](dev24-tuning.txt)（`tuning` 24 题，12 场景）× DeepSeek V4.1 | `oracle-lookup` 上参照 `96.14%`；`anchor` `4.17%`（原分 `63.14%`）；`anchor-10pct` `73.96%`；`obs-mask-pointer` **`90.51%`**（`$0.0377`）；`tool-evict-pointer` **`93.08%`**（`$0.0828`，p50 `52.0s`） | 锁定首步 `Sessions` 参数盲猜报错（83.3%）、多子会话均匀抽样漏词、工具配对驱逐丢失助手推理三大根因 |
| `R1` | 同上 `dev24-tuning` × DeepSeek V4.1 | `r1a-syntax-obsmask` `92.24%` → `r1b-wyner-ziv-0llm` `96.53%` → **`r1c-spine-wz-0llm` `99.40%`**（132/133 探针，`$0.0218`，p50 `12.0s`，首步报错 `4.2%`） | 零摘要成本三部件架构正面击败 `tool-evict`（`+6.33pp`，95% CI `[+2.78, +10.30]`） |
| `R2` | 同上 `dev24-tuning` × DeepSeek V4.1 | `ablate-no-syntax` `98.96%`（首步报错升回 `66.7%`）；`ablate-no-bm25-map` `98.12%`（续作掉至 `72.7%`）；`ablate-no-spine` `96.53%`；`r2b-hybrid`（对话加 LLM 账本）`97.53%` | 证实三部件缺一不可；LLM 对话摘要挤占原样空间反降分且慢，淘汰 `r2b` |
| `R3` | `scale32-extra`（[scale32-tuning.txt](scale32-tuning.txt) 中未见 25 题，23 道 L3）× DeepSeek V4.1 | `anchor-10pct` `69.38%`；`obs-mask` `70.86%`；`tool-evict` `74.52%`；**`r1c` `80.33%`**（工具轨迹 **`96.38%`**，多子会话对话 **`65.52%`**） | 反证自审命中：`dev24` 单点字面探针有虚高；480 子会话对话暴露跨会话 `after` 报错、改口遮蔽与满步未收敛三大死穴 |
| `R4a` | 同上 `scale32-extra`（25 题）× DeepSeek V4.1 | **`r4a-user-spine-wz-0llm` `96.26%`**（工具轨迹 `96.38%`，多子会话对话从 `65.52%` 跃升至 **`96.15%`**，首步报错 `0.0%`，`$0.0537`） | 相对 `r1c` `+15.93pp`（95% CI `[+4.79, +28.79]`），相对 `tool-evict` `+21.74pp`（95% CI `[+10.31, +34.81]`） |
| `R4b` | [hard36-universal.txt](hard36-universal.txt)（`tuning` 36 题，全 12 场景 × 全 7 语种 × **194 道含 7 类未阉割原生行为难题**）× DeepSeek V4.1 | `anchor` `5.00%`；`obs-mask` `72.02%`；`r1c` `78.73%`；`r4a` **`78.99%`**（续作 `100%`，`$0.0356`）；`tool-evict` **`79.71%`**（续作 `75%`，`$0.0755`） | 捞回预筛误杀的原生行为题后挤干水分，照出 35% 用户轮截断与助手举例误归因、矛盾单边报、俄/韩语种正则盲区 |
| `R5a` | 同上 `hard36-universal`（36 题，194 探针）× DeepSeek V4.1 | **`r5a-epistemic-wz-0llm` `82.96%`**（无查回 `69.98%`，续作 `100%`，证据命中 `75.42%`，p50 `16.1s`，`$0.0416`） | 统计显著胜 `obs-mask`（`+10.94pp`）与 `anchor`（`+77.96pp`）；对 `tool-evict`（`79.71%`）点估计 `+3.25pp`（95% CI `[-0.98, +7.98]` 属质量量不准，时延快 3.4 倍、成本省 45% 显著），矛盾消解 `91.7%`，6/7 语种 `100%` |
| `R6` | [guardrail12-universal.txt](guardrail12-universal.txt)（12 场景 × **6 家异族模型** = 72 单元，严苛 `natural-then-end` 链式压缩，含初段暴露后补齐的跨轮用户账本单调继承） | `obs-mask` `69.08%`（`$0.3180`/单元）→ **`r5a` `81.21%`**（`$0.2438`/单元，省 `23.3%`），配对差 **`+12.13pp`**（95% CI `[+7.21, +16.77]pp`）；四型号规约组 **`69.61% → 83.31%`（`+13.70pp`）** | **6/6 家族模型全正**（Google `+21.33pp`、DeepSeek `+17.96pp`、Kimi `+13.39pp`、MiniMax `+10.71pp`、GPT Sol `+4.81pp`、Grok `+4.56pp`，实测最高 5 轮链式压缩），**12/12 场景零退步**，广度四门全过 |
| `R7` | [holdout12.txt](holdout12.txt)（封存 `holdout` 12 场景 × 4 家规约模型 = 48 单元，**View `3/5` 单次盲验**） | `anchor` Stage-0 守线上界 `≤10.42%`（仅 5/48 过线）；`obs-mask` `93.36%`（`$0.2462`，p50 `20.8s`，续作 `93.8%`）→ **`r5a` `96.25%`**（`100%` 过线，`$0.1494` **显著省 39.3%**，p50 **`14.6s`**，续作 `75.0%`） | 零调优重叠封存留出确认：对 `anchor` 压倒性统计优效（`+85.83pp`）；对 `obs-mask` 点估计 `+2.89pp`（12 家族 95% CI `[-1.98, +9.15]` 属质量量不准、成本显著更省，4 条工具轨迹续作存在近尾容量权衡） |

## 4. 本目录文件说明

| 文件 | 用途 |
| --- | --- |
| [exam-tuning.txt](exam-tuning.txt) | Dataset v2 分层调优卷（168 题，含 43 道 `≥60 万`、29 道 `≥85 万`） |
| [exam-scale-600k.txt](exam-scale-600k.txt) | Dataset v2 纯超长调优卷（66 题，全部 `≥60 万`、44 道 `≥85 万`） |
| [exam-holdout.txt](exam-holdout.txt) | Dataset v2 分层封存判定卷（162 题，含 36 道 `≥60 万`、29 道 `≥85 万`） |
| [dev24-tuning.txt](dev24-tuning.txt) | R0–R2 跨尺度 12 场景快速迭代与消融子卷（24 题，属 `tuning`） |
| [scale32-tuning.txt](scale32-tuning.txt) | R3–R4a 高难 L3/L2 超长卷（32 题，其中 25 题与 `dev24` 不重叠，属 `tuning`） |
| [hard36-universal.txt](hard36-universal.txt) | R4b–R5a 全 12 场景 × 全 7 语种 × 194 道未阉割行为探针总卷（36 题，由 `build_hard_behavioral.py` 重建，属 `tuning`） |
| [guardrail12-universal.txt](guardrail12-universal.txt) | R6 跨六大家族模型 × 全 12 场景严苛链式护栏子卷（12 题，属 `tuning`） |
| [holdout12.txt](holdout12.txt) | R7 单次封存留出终验子卷（12 场景各 1 题，属 `holdout`，View `3/5`） |
| [paper-metrics.json](paper-metrics.json) | 由 `build_r02_metrics.py` 从实测 JSONL 生成的确定性指标汇总，驱动方法论文表格与 SVG |
