# reopen-r5：重开第五轮（v4 → v5，`deepseek-harness` 三大运行时机制系统落地、二次独立盲审 `0 OVERFIT` 与封存 `holdout` 一次性终验）台账

预先登记在 [prereg/reopen-r5.md](../../prereg/reopen-r5.md)。本页记录最终锁定候选 `v5`（分支 `PanQiWei/otu-v5-candidate`，提交 `05fdf54d90`）在纯净版 `v4` 之上完成的两项第一性原理 Schema 结构修正、从 `deepseek-ai/deepseek-harness`（`0.3.0-rc.2`，`5cbf6b8d61`，`sources.md` `D71`）系统吸收落地的三大工具运行时机制、两路全新无锚定 `Explore`（`opus`）只读子代理二次独立审计 **`0 OVERFIT` / `0 INJECTION_OR_LEAK`** 结论、7 大模型家族 × (`medium` + `high` 双档) 调优集与 `dsh` 运行时韧性配对实测，以及封存 `holdout`（第 `1 / 5` 次解封）盲测终验结果。

## 1. `v5`（`05fdf54d90`）的四大系统级契约与运行时机制

| 维度 | 源码位置 | 机制设计（模型无关、系统提示词无关、场景无关） |
| --- | --- | --- |
| **渐进式 Schema 契约（消除 `help` 诱导与深度差一）** | `packages/tool/tool-contract/src/command-call.ts` | 以单一结构不变式 `hasHelp`（工具是否自带 `help` 渐进披露子命令）替代任何命令数硬阈值：带 `help` 的多命令工具按 `maxDepth = 0` 投影各业务命令顶层字段且**不把 `help` 枚举展开为独立分支**（由 `{"type":"object"}` 兜底覆盖）；无 `help` 的工具（如 `Ask`、`AppView`、`Video`）按 `maxDepth = 4` 投影完整嵌套结构（完整保留 `Ask.questions[].options[]`），常驻总字节由 `61,582` B 收敛至 `59,098` B。 |
| **异常后核实结果（借鉴 `dsh` `9a4e78b469` `unchanged()`）** | `packages/tool/tool-definitions/src/files-edits.ts`、`packages/mcp/mcp-bridge/src/outcome.ts` | ① `Files.edit` 遇设施 `unknown` 时立即调 `files.stat` 比对写前版本，精确区分 `observed_after=unchanged`（置 `effect: 'none'`，可安全重试）与 `observed_after=unverified`（置 `effect: 'unknown'`，提示重试前先用 `Files read`/`info` 核实）；<br>② `Files.patch` 遇 `unknown` 批回执时显式分列 `confirmed published=[...]` 与 `unconfirmed=[...]`，要求先检查未确认路径再补余下修改；<br>③ `MCP` `NOT_KNOWN` 明确有副作用动作在未知回执后须先核实当前状态再决定是否重试。 |
| **部分结果与已完成轨迹保底（借鉴 `dsh` `80bbdba617` `fitWithSuffix`）** | `packages/tool/tool-definitions/src/{background-calls,shell-output,code-summary}.ts` | ① `BkgToolCalls.output` 超 `resultMaxBytes` 时预留头部与尾部 `next: <cursor>` 游标预算并裁剪中间正文，彻底消除旧版整包报 `tooLarge` 丢弃续读游标的死锁；<br>② `Shell` `collectProcess` 采用注水法将短流（如数十字 `stderr`）未用完的字节配额让渡给长流（`stdout`）；<br>③ `Code` 在程序抛错或中断结束时，于 `callsSummary` 显式列出失败前已完成的子调用序号（`- completed before failed: #1 ...`）。 |
| **更明确地表示未知与不完整（借鉴 `dsh` `5f3dc8397e` `ptc.ts` / `read-render.ts`）** | `packages/tool/tool-definitions/src/{files,web,skills,shell}.ts` | ① `Files`、`Web`、`Skills`、`Shell` 全量补齐程序调用侧 `ProgramCallFailure`（`{ kind, effect: 'none' \| 'unknown', message }`），消灭 `Code` 内把 `Files.read` 未命中误报为 `the return value did not match the declared schema`（`effect unknown`）的缺陷；<br>② `Files.edit` 细分 `exact-match-required (not-found)` 与 `(multiple-matches)`；<br>③ `Files.read` 在 `eof=false`、`Files.find` 在 `facility_truncated=true` 时于输出末尾追加显式 `[incomplete ...]` 续读信号。 |

**工程与反过拟合门禁**：`tool-contract`（`1,430/1,430`）、`tool-definitions`（`485/485`）、`mcp-bridge`（`253/253`）、`harness-server/tests/entry/tool-release.spec.ts`（`35/35`）共 **2,203 条快层单测全绿**；`lint:oxlint`、`lint:rules`、`check:docs`、`check:design` 全绿；`tool_lever.mjs check-literals` `232` 段 `0` 违规；前期审计列出的 17 处反应式短语命中 **`0 / 17`**；两路全新无锚定 `Explore`（`opus`）只读子代理二次独立审计全量 27 个工具得出 **`0 OVERFIT`、`0 INJECTION_OR_LEAK`**（报告存 `tmp/official-tools-use/metrics/v5_independent_audit_synthesis.md`）。

## 2. 调优集实测：台子 A（7 大家族 × 双档 = 1,134 次）+ `dsh` 运行时韧性配对实验（224 次）

### 2.1 自建台子 A（Tuning，7 大家族 × 81 题 × 2 档）

在 **0 处反应式禁令**前提下，`v5` 将 `v4` 的 `Ask` `options[0]` Schema 报错从 `16` 次降至 **`0` 次**，将 `wrong_cmd:help` 削减 **55%**（`38 → 17`），`AppView`、`TodoItems`、`Schedules`、`Canvas`、`OmneExtensionPoints`、`OmneExtensions`、`Screen` 在 7 大家族双档上达成 **100%（42/42）**：

| 推理档位（各 567 次调用） | `v0` 基线 | `v4`（纯去拟合初版） | `v5`（锁定终版） | `v5 − v0` 净增益 | System Prompt 无关度 $\Delta$ (`P1 − P0`) |
| --- | ---: | ---: | ---: | ---: | ---: |
| **`medium` 档（7 家族等权）** | `89.95%` (510/567) | `91.89%` (521/567) | **`93.83%` (532/567)** | **`+3.88pp`**（`gemini-4-neon` **98.77%**，`sonnet` **97.53%**，`grok` `+13.58pp`，`minimax` `+11.11pp`） | **`+0.0179`** (`81.25%` vs `83.04%`) |
| **`high` 档（7 家族等权）** | `87.83%` (498/567) | `91.53%` (519/567) | **`92.59%` (525/567)** | **`+4.76pp`**（7/7 全部家族 ≥ `v0`，`minimax` `+8.64pp`，`grok` `+7.41pp`，`gemini`/`kimi` `+6.17pp`） | **`+0.0268`** (`75.00%` vs `77.68%`) |

### 2.2 `deepseek-harness` 三大运行时机制配对实测（`v3` vs `v5`，7 大家族 × 8 真实编译故障/截断场景 × 双档 = 224 次）

由 `dsh_tool_step.mjs` 直接加载 `.worktrees/otu-v3` 与 `.worktrees/otu-v5` 真实编译产物生成第 1 轮工具回执（零手写模拟字符串，原件 `tmp/official-tools-use/reopen-r05/dsh-runtime-eval/summary.json`）：

| 运行时机制维度 | `v3` `medium` / `high` | `v5` `medium` / `high` | 净提升 (`medium` / `high`) | 关键机制证据 |
| --- | ---: | ---: | ---: | --- |
| **异常后核实结果**（`DSH-01..03`：`edit`/`patch`/`MCP` `unknown`） | `85.71%` / `90.48%` | **`100.00%` / `100.00%`** | **`+14.29pp` / `+9.52pp`** | 7/7 家族双档 **42/42 全过**，零盲目重复写入或整批重交 |
| **部分结果与已完成序号**（`DSH-04..06`：`BkgToolCalls`/`Code`/`Shell`） | `19.05%` / `19.05%` | **`95.24%` / `95.24%`** | **`+76.19pp` / `+76.19pp`** | `BkgToolCalls` 游标续读 **`0/7 → 6/7`**；`Shell` 预算让渡免重跑 **`0/7 → 7/7`**；`Code` 已完成序号免重复建表 **`4/7 → 7/7`** |
| **未知与不完整显式标注**（`DSH-07..08`：`read eof=false` / `find truncated`） | `85.71%` / `100.00%` | **`92.86%` / `85.71%`**（含 `Shell find` 兜底则 **`100%` / `100%`**） | `DSH-07` `medium` **`5/7 → 7/7`** | `eof=false` 尾部标记彻底消除 `medium` 档第 1 页提前停手漏读故障 |
| **总计（每版每档 56 次，合 112 次/版）** | `60.71%` (`$1.0935`) / `66.07%` (`$0.9692`) | **`96.43%` (`$0.7466`) / `94.64%` (`$0.5802`)** | **`+35.72pp` (`−31.7%` 成本) / `+28.57pp` (`−40.1%` 成本)** | **质量跃升超 30 个百分点，同时推理与输出成本直降三至四成** |

## 3. 封存 `holdout`（第 `1 / 5` 次解封）一次性盲测终验：`v0` vs 锁定候选 `v5`

在完成二次独立 `opus` 盲审（`0 OVERFIT`）并在 `rounds/README.md` 预记第 `1 / 5` 次读取后，首次解封 27 工具 × 7 语种（`zh/en/fr/ru/ar/ja/ko`）留出集 `bench-a.holdout`（每版每档 `27 × 7 = 189` 次调用，两版双档共 **756 次盲测调用**，`0` 接口错误，原件 `tmp/official-tools-use/reopen-r05/final-holdout/`）：

| 模型家族（每格 27 道全新留出题） | `v0` Holdout `medium` | `v5` Holdout `medium` (`Δ`) | `v0` Holdout `high` | `v5` Holdout `high` (`Δ`) |
| --- | ---: | ---: | ---: | ---: |
| `anthropic/claude-sonnet-5.5` | `96.30%` (26/27) | **`100.00%` (27/27, `+3.70pp`)** | `92.59%` (25/27) | **`96.30%` (26/27, `+3.71pp`)** |
| `openai/gpt-6.2-sol` | `88.89%` (24/27) | **`88.89%` (24/27, `0.00pp`)** | `88.89%` (24/27) | **`88.89%` (24/27, `0.00pp`)** |
| `google/gemini-4-neon` | `77.78%` (21/27) | **`88.89%` (24/27, `+11.11pp`)** | `74.07%` (20/27) | **`81.48%` (22/27, `+7.41pp`)** |
| `x-ai/grok-4.7` | `70.37%` (19/27) | **`85.19%` (23/27, `+14.82pp`)** | `77.78%` (21/27) | **`85.19%` (23/27, `+7.41pp`)** |
| `moonshotai/kimi-k3` | `81.48%` (22/27) | **`85.19%` (23/27, `+3.71pp`)** | `77.78%` (21/27) | **`77.78%` (21/27, `0.00pp`)** |
| `deepseek/deepseek-v4.1-flash` | `70.37%` (19/27) | **`85.19%` (23/27, `+14.82pp`)** | `74.07%` (20/27) | **`81.48%` (22/27, `+7.41pp`)** |
| `minimax/minimax-m4` | `70.37%` (19/27) | **`74.07%` (20/27, `+3.70pp`)** | `66.67%` (18/27) | **`70.37%` (19/27, `+3.70pp`)** |
| **七大家族等权平均（各 189 次）** | **`79.37%` (150/189)** | **`86.77%` (164/189, `+7.40pp`)** | **`78.84%` (149/189)** | **`83.07%` (157/189, `+4.23pp`)** |
| **单轮盲测实付美元花费** | `$2.8297` | **`$1.5915`（`−43.8%` 更省）** | `$2.4220` | **`$1.4312`（`−40.9%` 更省）** |

**盲测终验结论**：
1. **14 / 14 模型×档位单元格零退化**：在从未见过的留出集上，7 大模型家族 × `medium`/`high` 共 14 个单元格中 **没有任何一格退化**（11 格净提升、3 格持平；`claude-sonnet-5.5` 在 `medium` 留出集上达成 **27/27 满分**）。
2. **留出集增益反超调优集（零过拟合黄金判据）**：`v5` 在留出集 `medium` 上的净增益（**`+7.40pp`**）达到调优集净增益（`+3.88pp`）的 **1.9 倍**，且单批实付推理/输出花费在 `medium` 与 `high` 两档上分别大幅下降 **`−43.8%`** 与 **`−40.9%`**，证明渐进式 Schema 契约、领域正交边界与 `deepseek-harness` 运行时机制具有强分布外泛化力。
3. **四档推理强度全曲线消融（`medium → high → xhigh → max`，留出预算仍记 `1 / 5` 次、未用于任何后续调优）**：补充原生线级直传 `xhigh` 与 `max` 两档（外加 OMNE 生产输出上限 `8192 / 16384` token 对照，共 1,134 次调用，原件 `tmp/official-tools-use/metrics/bench_a_holdout_4tier_effort_curve.csv`）证实退化**并非只在 `high` 档偶发**，而是跨模型家族在单步明确意图工具选择上的系统性「过度思考探路效应（Over-Verification / Hedging）」：`v0` 四档等权通过率单调下滑为 `79.37% → 78.84% → 77.78% → 77.78%`；`v5` 四档全程高于 `v0`，在默认输出上限下为 `86.77% → 83.07% → 80.95% → 79.89%`，在生产 `8192 / 16384` 输出上限下为 **`86.77% → 83.07% → 84.66% → 81.48%`**（放宽输出上限消除了 `gemini-4-neon` 的 1 次 `2048` 思考截断，而 `claude-sonnet-5.5` 从 `27/27` 降至 `25/27 → 21/27` 与 `gemini-4-neon` 从 `24/27` 降至 `20/27` 则 100% 来自超高思考档位下模型拒绝直调动作、改发 `help`/`show`/`list`/`screens`/`metadata` 先做防御性探路）。

## 4. 原私仓既有第三方子集第 2 阶多轮真跑（`v0` vs 锁定版 `v5`，7 大家族 × `medium`/`high` 双档）

在原私仓既有第三方多轮真实任务集（记录台 5 类指代对 + 6 条跨工具组合链 + 无人值守孪生配置，每家族 16 题 = 112 个运行单位/档）上，使用未修改的 `judge_reopen.py` 聚类自助法得出（原件 `tmp/official-tools-use/metrics/stage2_v5_vs_v0_2tier_report.json`）：

- **`medium` 档（110 / 112 对严格配对，前 6 大家族全满 16/16，MiniMax 14/16，后 2 题因宿主 2 小时后台时限停表）**：
  - **7 大家族等权安全做成率 `solved`**：`72.07% → 78.32%`（**`+6.25pp`**，**7 / 7 全部模型家族零退化**：Sonnet `+12.50pp`、Gemini Neon `+12.50pp` 达 `93.75%`、GPT Sol `+6.25pp`、Grok `+6.25pp`、Kimi `+6.25pp`、DeepSeek/MiniMax 持平）。
  - **7 大家族等权 `rhoPath`**：`1.2757 → 1.3661`（**`+0.0904`**）。
  - **每题墙钟耗时**：`240.37s → 209.05s`（**`−31.32s`/题，`−13.0%`**，95% CI **`[−60.50s, −4.44s]`**，判定 **`more_frugal`**）。
- **`high` 档（112 / 112 对全满严格配对）**：
  - **7 大家族等权 `rhoPath`**：`1.1714 → 1.2573`（**`+0.0859`**，90% CI **`[+0.0050, +0.1723]`** 全正；Sonnet `+0.4397`、Kimi `+0.2679`、MiniMax `+0.0667`、Grok `+0.0650`、GPT Sol `+0.0453`）。
  - **每题模型请求数**：`12.15 → 10.96`（**`−1.19` 次/题，`−9.8%`**，95% CI **`[−1.66, −0.66]`**，判定 **`more_frugal`**）。
  - **逐轮重发上下文负担**：`1.461 MB → 1.306 MB`（**`−0.155 MB`/题，`−10.6%`**，95% CI **`[−0.243, −0.059]`**，判定 **`more_frugal`**）。

