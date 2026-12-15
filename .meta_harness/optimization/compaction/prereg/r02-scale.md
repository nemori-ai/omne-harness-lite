# compaction 第二轮（真实窗口与查回量具）：预先登记

2026-12-15 写定，在换量具后的任何候选正式爬山之前。判定的规矩见[方法论文 3.2](../../protocol/README.md#32-判定规则)与[问题定义](../problem.md#判定的参数)。

## 为什么换量具与扩充数据集

第一轮与 `hc-20261212`（R1 至 F103）暴露出两项相互锁死的量具缺陷：

1. **按题缩窗掩盖真实尺度。** 旧 `bench/eval/stage1.py` 把窗口设为 `W = H / 0.95 + F`（157 题调优卷中位仅约 3.5 万 token，≥60 万仅 1 题，≥85 万为 0 题），把 15% 守线压成约 5 千 token 的摘要加断句装箱，直接罚死真实百万窗口下「清旧工具输出、留日志定位指针」的主杠杆；同时也从未触及 Anthropic（`input = 87.2 万 < 0.95 × 100 万`）与 OpenAI（`input = 92.2 万 < 0.95 × 105 万`）在硬输入上限处先于 `0.95 W` 触发压缩并切向 `material`（64 KiB 工具修剪）摘要的真实路径。
2. **禁查回锁死率失真上限。** 旧 `stage1.py` 在作答时固定 `tool_choice="none"`，切断了官方常驻工具 `Sessions`（`list`、`show`、`search`、`read`，`packages/session/SPEC.md` `SH-6` 保证被压缩覆盖的本会话原文照样可搜可读）这条解码端旁路。

本轮先把量具换成**真实型号档案窗口 + 多轮链式压缩 + `Sessions` 只读查回与续作检查**（`bench/eval/bridge.ts`、`profiles.py`、`strategies.py`、`scale_eval.py`、`budget.py`），同时把数据集扩充为含真实 >60 万与 ≥85 万 `o200k_base` token 多轮工具轨迹及低工具多会话长对话的第二版（Dataset v2），不改产品环拓扑。

## 比什么

- **窗口与触发。** 一律取 `packages/model/model-host-local/tests/fixtures/official-profiles.json` 与 `operator-defaults.ts`（`compactionTriggerPercent = '95'`）的真实型号档案，不再按 `H / 0.95` 缩窗：
  - `openai/gpt-6.2-sol`：`W = 1,050,000`，`input = 922,000`（硬输入上限 92.2 万先触发），15% 守线 `< 157,500`；
  - `deepseek/deepseek-v4.1-flash`、`google/gemini-4-neon`、`moonshotai/kimi-k3`：`W = 1,048,576`，`input = null`（996,147 触发），15% 守线 `< 157,286`；
  - `minimax/minimax-m4`：`W = 1,000,000`，`input = null`（950,000 触发），15% 守线 `< 150,000`；
  - `x-ai/grok-4.7`：`W = 500,000`，`input = null`（475,000 触发，>60 万与 ≥85 万样本自然触发 1 至 2 次链式压缩），15% 守线 `< 75,000`。
  - 触发策略 `natural-or-end`：`H + F` 跨过型号 `effectiveTriggerTokens` 时在原子调用配对边界自然触发 1..K 次链式压缩（经 `judgeCompaction` 核 `CompactionBase.kind = 'initial' | 'previous'` 单调覆盖）；`H + F` 尚未跨过该型号触发线的条目在前缀末尾显式执行一次 `/compact`，预算、摘要 `original` / `material` 装入判定与 `< 15% W` 守线仍全部按该型号真实 `W` 与 `input` 计算。
- **两条作答臂。** 每个策略在同一压缩后投影（`project()` 的 `[...retained, compactionAtCoverTo, ...after]`）上成对运行：
  1. `no-lookup`：`tool_choice="none"`，单轮答卷（隔离工作记忆自身的保真）；
  2. `lookup`：挂载由 `packages/session/session-tools` 与 `packages/session/session-search` 驱动的真实 `Sessions` 工具声明与执行器（`resultMaxBytes = 131,072`、`pageBytes = 32,768`、`max_steps = 6`、`max_calls_per_step = 4`），模型可对本会话完整未删减日志做字面词/正则搜索与分页回读，另在带 `continuation` 交代的条目上测续作回合。
- **超过单次输入上限时的上参照。** `H + F <= max_single_call_input` 时跑单次完整历史 `direct-full`；超出时（如 Grok 上 >50 万、OpenAI 上 >92.2 万或超百万多轮会话）跑无特权的因果上参照 `oracle-lookup`（装入 `0.72 × max_single_call_input` 的最长完整原子尾段，并开放 8 步 `Sessions` 查回 `0..H-1` 全日志）。

## 四类读数

| 类别 | 读数 | 定义 | 角色 |
| --- | --- | --- | --- |
| 算法指标（主） | `lookup` 臂守线探针答对率 | 单元预筛探针答对比例（实测压后历史 `≥ 0.15 W` 或压缩失败记 0） | 第 1.5 阶主读数 |
| 算法指标 | `no-lookup` 臂守线探针答对率、约束类/进度类答对率、保真率 | 同上，按臂与探针类别拆解 | 护栏与诊断 |
| 产品代理指标 | 续作通过率、查回证据命中率、用户重述率 | `continuation` 回合由三家异族裁判投票判通过与是否向用户重问已交代事实；`Sessions` 访问命中探针证据位置的比率 | 第 1.5/2 阶护栏 |
| 时延与耗时 | 压缩耗时、总耗时（p50 / p90） | 摘要全部尝试 + `Sessions` 查回步 + 作答墙钟秒数 | 资源 |
| token 与成本 | 压缩花费、查回与作答花费、总花费（美元） | 按 `orclient.py` 实测缓存加权账单逐笔相加 | 资源 |

## 数据隔离与考卷

- 既有 1,220 条记录在 `labels/splits.json` 中的 `tuning` / `holdout` / `diagnostic` 归属一条不动（单调追加，不删旧键）。
- `peteromallet/my-dataclaw-data`（12 条 ≥80 万单会话）继续整源封存，写入 `collect.py:FORBIDDEN_TUNING_REPOS` 硬门禁，不进候选收集与调优。
- 新增五个钉死 40 位提交哈希的公开免登录超长源：`dataclaw-zhiyaowang`、`dataclaw-woctordho`、`share-codex`（60 万–94.5 万 `o200k_base` 多轮工具轨迹，带自然用户轮续作切点）、`beam-scale`（500K ≥58 万 + 1M 全 35 条跨批次长对话）、`longmemeval-m`（6 类问题各 4 条钉死字节区间的百万级多会话记忆对话），同时解除 `arena-webdev-correctness` 与 `redline-bench-jubarte` 超长条目的 `probegen.py` 95 万上限与 `exam.py` `LONG_CAP = 3` 限制。
- 考卷：全尺度调优卷 `rounds/r02/exam-tuning.txt`（每场景保证 ≥40% 名额分给 ≥60 万档，凡有候选的场景均覆盖 `600k-850k` 与 `>=850k`）及专测真实尺度的 `rounds/r02/exam-scale-600k.txt`（全部 `>= 600,000` token）。留出集不用于本轮基线校准与选型，留出账保持 `2/5`。

## 判定参数与花费上限

- ε、显著性水平、按家族聚类 10,000 次自助法、广度门、型号护栏与三席异族裁判投票规则沿用 [r01 预先登记](r01.md#判定的参数)。
- 量具校准与新增超长条目探针生成/预筛预算上限：35 美元（走便宜生成/预筛型号 `qwen/qwen4-max` 与 `deepseek/deepseek-v4.1-flash`，全部经 `orclient.py` 落盘记账）。正式多型号爬山待负责人核定新基线后按批启动。
