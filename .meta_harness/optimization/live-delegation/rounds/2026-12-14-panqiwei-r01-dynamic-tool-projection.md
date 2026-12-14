# r01：传输层话轮临界区写入缓冲 + 会话已装配工具动态投影

## 父候选与假设

- **父候选**：锚点 `r00-current`（全集准确率 `76.2%`，每百轮被晾着 `8.3`，`d′ = 1.63`）与无能力投影的推迟原型 `r00-defer-proto`（准确率 `82.9%`，`d′ = 1.89`）。
- **假设**：
  1. 在 Model 传输层（`packages/model/pi-ai-transport/src/live/turn-gate.ts`）设立话轮临界区缓冲器 `createTurnWriteGate`，来电转写增量期间缓冲并合并重复 `context` 写入，待 `session.delegation.created` 或 `session.output_transcript.delta` 表态后立即冲刷，从传输根部消除所有旁路写入口的抢话损失（`error-budget.json` 第 2 桶 233 轮）。
  2. 在 `packages/context/agent-context/src/opening.ts` 的 `prepareOpening` 中，通过 `options.tools({ access, conditions: input.conditions })` 动态读取当前会话实际已绑定的 `ToolAdoption[]`，投影各工具自身的名称与首句描述（`describeBoundTools`，零硬编码工具名，随每次会话实际装配自动变化），消除语音前台对后台已绑定工具（如 `Web`、`Calendar`、`Schedules`、`Notifications`）的盲区。
  3. 预先写定风险（见 `tmp/live-delegation/ds/r01-prediction.md`）：仅增加能力描述而尚未修正 `FRONT_INSTRUCTIONS` 中的 `"When you do not know something, say that you do not know"` 及直答/追问边界时，准确率与 `d′` 将超越 `r00-defer-proto`，但增益幅度可能落在 `ε = 4.0 pp` 等价带内，留待第 2 轮修正通用 Responder–Thinker 契约。

## 预先写定

- 切片：`tuning`（539 个剧本、1,079 轮 × 3 遍 = 3,237 轮），`ε_acc = 0.04`、`ε_stranded = 2.0`，家族聚类贝叶斯自助法 10,000 次 + Holm 切片护栏。

## 结果

实测 1,617 通真实 `gpt-live-1.1` 通话（**0 通报错**，计费 54,180 秒 = `$45.15`，录制拼接 sha256 记入 [climb-ledger.json](climb-ledger.json)）：

| 处理 | 委托准确率（95% 区间） | 召回率 | 特异度 | `d′ / c` | `pass^3` | 每百轮被晾着 | 每百轮被拒 / 白等 | 委托时延 p50 / p90 | 开场字符（估算 token） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r00-current`（锚点） | 76.2%（72.4%..79.7%） | 61.1% | 91.2% | 1.63 / 0.53 | 45.5% | 8.3 | 5.8 / 3.5 | 1296 / 2080 ms | 23,607（6,213） |
| `r00-defer-proto` | 82.9%（79.7%..85.7%） | 76.1% | 88.2% | 1.89 / 0.24 | 56.0% | 2.0 | 5.4 / 4.6 | 1300 / 2215 ms | 23,607（6,213） |
| **`r01`（本轮）** | **84.5%**（81.6%..87.1%） | **79.1%** | **88.2%** | **2.00** / 0.19 | **57.9%** | **2.5** | **1.7** / 4.6 | 1442 / 2265 ms | 26,548（6,987） |

- **相对锚点 `r00-current`**：Δ准确率 = **+8.3 pp**（95% 区间 `+5.8..+10.9 pp`），Δ每百轮被晾着 = **-5.80**，每百轮被拒从 `5.8` 降至 **`1.7`**，灵敏度 `d′` 从 `1.63` 升至 **`2.00`**，全切片 Holm 护栏通过（`sliceGuard = true`）。
- **相对 `r00-defer-proto`（单独检验动态工具投影的净增益）**：Δ准确率 = **+1.6 pp**（95% 区间 `+0.2..+3.0 pp`，90% TOST 区间 `+0.4..+2.8 pp` 落在 `±4.0 pp` 等价带内），特异度分毫不降（`88.23% -> 88.23%`），其中 `R-04`（实时外部事实）从 `60.4%` 跃升至 **`70.1%`（+9.7 pp）**，总错轮从 `771 -> 553 -> 502` 轮。

## 判定与下一轮方向

- `r01` 相对锚点质量大幅胜出（`+8.3 pp`）且两套产品机制（`createTurnWriteGate` + `describeBoundTools`）零硬编码、单测全绿，作为第 2 轮的父基底保留。
- 剖析剩余 **502 个错轮**（`r01-error-budget.json`）发现 85% 集中于通用 Responder–Thinker 契约缺口：`R-04/R-05` 对有明显缺省值的小细节过度追问（141 轮）或因旧交代 `"When you do not know something, say that you do not know"` 直接拒答（70 轮），`R-01/R-05` 口头答应办/取消却不发委托事件（82 轮），以及 `R-12/R-13/R-10` 常识/本通话已答/缺关键目标过度委托（146 轮）。第 2 轮（`r02`）在不超 1,200 字符硬上限、不动收尾句、不硬编码任何工具名的前提下重构 `FRONT_INSTRUCTIONS`。

返回 [台账](README.md)。
