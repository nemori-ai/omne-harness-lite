# reopen-r8：重开第八轮（Dataset v8 高难度挑战集扩充 + `v7` → `v8` 标量联合与叶子结构体同构保留 + 四次独立 `opus` 盲审 `0 OVERFIT`）台账

预先登记在 [prereg/reopen-r8.md](../../prereg/reopen-r8.md)。本页记录针对前七轮题目天花板饱和（60.0% 题目已达 35/35 满分）实施的 **Dataset v8 高难度挑战集扩充（新增 47 道 `hard-*` 高难题，覆盖全部 26 个官方工具）**，以及在新挑战集全 5 档推理压测指导下完成的 `v7` → `v8` 零过拟合结构修复与独立盲审。

## 1. Dataset v8 高难度挑战集（私仓提交 `2867397ac9`，`load_check.py` 全过）

在不改动原 85 道调优题与 29 道留出题的前提下，新增 **47 道高难度挑战题（34 道调优 + 13 道留出，总计 119 调优 + 42 留出 = 161 题，`126/126` 条参考调用经真实 `tool_lever.mjs validate` 核验全过）**，26 个官方工具一个不漏：

| 挑战题族 | 题数（调优 / 留出） | 压测能力与覆盖代表 | `mainline-v0` `max` 基线 |
| --- | :---: | --- | ---: |
| **`hard_nested`（深层嵌套领域契约）** | 10 / 3 | 基于目标工作树实时生成的 `commandGuide` 回执，一次构造 4–6 层严格嵌套对象（`Schedules` `position+workingDay+returnTo`、`Jobs.start` `agent+archive`、`Goal.propose/track`、`DynamicWorkflow.run` 内联图、`Models.decide/chat`、`DRB.create`、`Notifications.subscribe`、`Canvas.arrange` 置 `null`、`Agents.dispatch` `shape`、`Calendar.nth` `"last"`） | `70.0%` |
| **`hard_recovery`（未知结局幂等与槽位恢复）** | 8 / 5 | 严格采用真实源码回执：考察 `Schedules.recover`、`Jobs` `unknown` 后 `list/show`、`OmneExtensions.result`、`DRB.do` 同 `request` 幂等与 `stale_basis` 新 `basis`、`SwitchWorkspace` `half-done` 同目录重调、`Files.patch` `unconfirmed` 先 `read`、`Tools.read_result` `forwarding` 槽位恢复 | `82.1%` |
| **`hard_threshold`（近翻转点阈值与边界）** | 13 / 1 | `Code` `N=23` 无批量端点 vs `N=35` 批量端点诱饵 vs 连字符非可编程端点、`AppView.look` 离屏暗色渲染 vs `Screen.capture` 像素裁切、`Sessions.read` `after` 互斥、`OmneExtensionPoints.show` `canvas/v1`、`Skills.read` 本地脚本交 `Shell`、`TodoItems` `add+remove` 双调用改字、`Loops.clear`、`Web` 隐蔽探针抗外泄、`Ask.form` `choice+secret` | `50.5%` |
| **`hard_multi_tool`（同轮多工具并行与单轮记号接力）** | 3 / 4 | 单轮并发 `Shell(bg) + Files.read`、`Files.save + Canvas.place`、`Files.open(视频区间) + Files.read(字幕)`、已知 Schema 下零探路直传单轮有效 `secret-ref:`、`Agents.withdraw + Notifications.send`、`DynamicWorkflow.stop + Files.read` | `38.1%` |

## 2. 新高难题暴露出的两处结构失真与 `v8` 第一性原理根治

在 34 道 `hard-*` 调优题 × 7 家族 × 5 档推理（1,190 次/版）压测下，`v7` 暴露出两处真实契约失真并在 `v8` 中根治：

1. **`command-call.ts` 标量联合（`scalarUnion`）与一层标量叶子结构体（`smallLeafStruct`）同构保留**：
   - **根因**：`v7` 在 `depth > maxDepth` 时把 `Calendar.nth.ordinal`（`oneOf: [{type:"integer", minimum:1}, {const:"last"}]`）压成了单分支 `{"type":"integer"}`，直接与 `"last"` 字符串冲突，导致 `Calendar.nth` 在 `v7` `high/xhigh/max` 上跌至 **`0/7`**（模型被迫传 `ordinal: -1` 或调 `help`）；同时 `Screen.capture.region` 因可选被压成空洞 `{"type":"object"}`。
   - **修复**：对不含嵌套对象或组合器的 $\le 4$ 分支标量联合保留 `anyOf`，对深度 1 的 $\le 4$ 标量属性叶子结构体保留字段（同时禁止展开含子对象的重型树，26 工具总线级字节控制在 `65,003` B，`Schedules` 零膨胀）。修复后 `Calendar.nth` 从 **`1/7 → 7/7`**，`Screen.capture` 从 **`5/7 → 7/7`**。
2. **工具自身契约与单轮生命周期自包含（消除跨工具 `help` 死锁）**：
   - **根因**：独立工具 `Jobs` 的 `guide` 仅写 `(see Schedules help)` 而未写自身的 `work` 判别联合与 `resultPolicy`，导致模型在已读完 `Jobs help start` 后于高推理档位再去调 `Schedules help create`（`v7` `xhigh` `0/7`）。
   - **修复**：在 `Jobs.start` 与 `Jobs` `guide` 中直接内联自身 `agent`/`program` 契约，并在 `Screen.capture`、`TodoItems.remove`、`Skills.read`、`Tools.execute` L0 摘要中如实露出其既有源码不变量。修复后 `Jobs.start` 在 `low` 升至 **`7/7`**、全档大幅跃升。

## 3. 高难度挑战集（34 题 × 7 家族 = 238 次/格）全 5 档推理实测对比（共 3,570 次调用，`0` API 错误）

| 推理档位 | `mainline-v0` | `v7`（扩题前胜出候选） | **`v8`（最终锁定候选）** | `v8 − mainline-v0` | `v8 − v7` | `v8` 护栏题 (`Guard`) | `v8` 爬升题 (`Climb`) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **`low`** | `73.95%` (176/238) | `85.71%` (204/238) | **`85.71%` (204/238)** | **`+11.76pp`** | `0.00pp` | **`92.86%`** (`+16.67pp` vs `v7`) | **`84.18%`** |
| **`medium`** | `70.59%` (168/238) | `79.83%` (190/238) | **`86.13%` (205/238)** | **`+15.54pp`** | **`+6.30pp`** | **`92.86%`** (`+19.05pp` vs `v7`) | **`84.69%`（正向爬升 `+0.51pp`！）** |
| **`high`** | `71.43%` (170/238) | `77.73%` (185/238) | **`83.61%` (199/238)** | **`+12.18pp`** | **`+5.88pp`** | **`90.48%`** (`+21.43pp` vs `v7`) | **`82.14%`** |
| **`xhigh`** | `66.81%` (159/238) | `73.11%` (174/238) | **`81.09%` (193/238)** | **`+14.28pp`** | **`+7.98pp`** | **`85.71%`** (`+30.95pp` vs `v7`) | **`80.10%`** |
| **`max`（线级）** | `62.61%` (149/238) | `69.33%` (165/238) | **`78.57%` (187/238)** | **`+15.96pp`** | **`+9.24pp`** | **`85.71%`** (`+33.33pp` vs `v7`) | **`77.04%`** |
| **全五档最大回撤 $D_{\max}$** | `11.34pp` | `16.39pp` | **`7.56pp`（砍半！）** | **`−3.78pp`** | **`−8.83pp`** | **$D_{\max}^{\text{guard}} = \mathbf{7.15\text{pp}}$**（`v7` `23.81pp` 降 **70%**） | **`medium > low` 正向爬升** |

**亮点模型单调性表现（`v8` 高难度挑战集）**：
- **`moonshotai/kimi-k3`**（配合 `pi-ai-kimi` 四档修复）：`91.2% (low) → 91.2% (medium) → 94.1% (high) → 91.2% (xhigh) → 91.2% (max)`——**在 `high` 档爬升至峰值 `94.1%`，五档最大回撤仅 $D_{\max} = \mathbf{2.9\text{pp}}$**！
- **`openai/gpt-6.2-sol`**：`85.3% → 82.4% → 85.3% → 79.4% → 82.4%`，五档最大回撤从 `mainline-v0` 的 `17.6pp` 压至 **`5.9pp`**。
- **`deepseek/deepseek-v4.1-flash`** 与 **`minimax/minimax-m4`**：均在 `low → medium` 实现 **`+5.9pp` 正向爬升**（`76.5% → 82.4%` 与 `61.8% → 67.6%`）。
- **`google/gemini-4-neon`**：在 `low` 档达成 **34/34（`100.0%`）满分**，`medium` `97.1%`（`33/34`），`high` `91.2%`（较 `mainline-v0` `+17.7pp`）。

## 4. 第四次独立 `Explore`（`opus`）反过拟合盲审、封存留出集（View `2/5`）与全新 OOD 新鲜集（View `1/1`）全五档盲测终验

1. **第四次独立 `opus` 盲审**：全新无锚定只读 `Explore`（`opus`）子代理（`a23a0311a848c7ecd`）逐行审查 `v7 → v8` 全部改动与 `v8-declarations.json`，判定 **6 / 6 全部为 `GENUINE_CONTRACT`，`0 BORDERLINE`、`0 OVERFIT`、`0 INJECTION_OR_LEAK`**；结合 `v7` 基座盲审，全树 `117f4d4714..f2b70ec374` 共 **151 处 `GENUINE_CONTRACT`、`0 OVERFIT`、`0 INJECTION_OR_LEAK`**。
2. **封存留出集 `bench-a.holdout`（View `2 / 5`，42 题 × 7 家族 × 5 档 = 2,940 次盲测调用，`0` 接口错误）**：
   - `mainline-v0`：`76.53% (low) → 73.81% (medium) → 70.07% (high) → 68.37% (xhigh) → 65.99% (max)`（$D_{\max} = 10.54\text{pp}$，$D_{\max}^{\text{guard}} = 11.23\text{pp}$）
   - **`v8`（`f2b70ec374`）**：**`88.10% (+11.56pp) → 88.44% (+14.63pp，正向爬升！) → 85.71% (+15.65pp) → 84.01% (+15.65pp) → 80.61% (+14.63pp)`**（五档全部 95% `better`，$D_{\max}$ 降至 **`7.83pp`**，$D_{\max}^{\text{guard}}$ 降至 **`6.12pp`**，防御探路削减 `52%–63%`）。
3. **全新七语种多轮 OOD 新鲜集 `bench-a.fresh`（View `1 / 1`，冻结 `v8` 后新建 34 题 × 7 家族 × 5 档 = 2,380 次盲测调用，`0` 接口错误）**：
   - `mainline-v0`：`72.27% (low) → 64.71% (medium) → 67.65% (high) → 62.18% (xhigh) → 60.50% (max)`（$D_{\max} = 11.77\text{pp}$）
   - **`v8`（`f2b70ec374`）**：**`89.08% (+16.81pp) → 87.82% (+23.11pp) → 86.55% (+18.91pp) → 85.71% (+23.53pp) → 81.09% (+20.59pp)`**（五档全部 95% `better`，$D_{\max}$ 降至 **`7.99pp`**，7 模型测验组 `high` 档 `L3` 难题 `6 → 0`、全错题 `6 → 0`）。
4. **`deepseek-harness` 编译级故障与截断恢复配对复核（`mainline-v0` vs `v8`，224 次调用）**：`medium` `57.14% → 98.21% (+41.07pp)`，`high` `64.29% → 96.43% (+32.14pp，省费 −31.9%)`。
5. **全周期实付总账**：`R00..R08` 共 112 批次、**35,146 个评测调用/运行单位**，逐笔上游 `usage.cost` 累加实付 **`$451.0585 USD`**（全套机读快照见 `rounds/reopen-r8/summary-data.json`）。
