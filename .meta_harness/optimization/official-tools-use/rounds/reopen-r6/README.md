# reopen-r6：重开第六轮（同步轨道头 `117f4d4714` 26 工具变化、生产代码审计、`pi-ai-kimi` 四档映射修复与 `v5_mainline` → `v6` 全五档推理爬山）台账

预先登记在 [prereg/reopen-r6.md](../../prereg/reopen-r6.md)。本页记录同步至最新联调轨道头 `117f4d4714`（27 → 26 个官方工具：`Video` 整包合入 `Files.open`，`Ask` 扩展为 `ask` + `form` 并引入 `secret: true` 同源 `destination` 与 `secret-ref:` 秘密记号转发协议）、全推理档位 `16k` 输出上限生产代码问题审计，以及 `v5_mainline` → `v6` 在 7 大官方模型家族 × 全 5 档推理（`low / medium / high / xhigh / max`）上的配对实测。

## 1. 生产代码问题梳理与 `v6` 系统级修复

| 问题编号 | 生产代码位置 | 实测根因 | `v6` 修复方案（零场景词、零反应式禁令） |
| --- | --- | --- | --- |
| **P1** | `packages/model/pi-ai-kimi/src/profiles.ts:14` | 主干将 `kimi-k3` 与 `kimi-k3.1-pro` 错位映射为 `{low:'low', medium:'high', high:'max'}` 且禁用 `xhigh`。135 次 `16k` 线级实测与仓库 `observations/kimi-k3*.json` 均证实上游原生支持 `xhigh`（HTTP 200）且思考量单调递增（`low 222t < high 400t < xhigh 525t < max 961t`），原映射导致用户选 `high` 即触发 `max` 过度探路。 | 修正为四档恒等映射 `{low:'low', medium:'medium', high:'high', xhigh:'xhigh'}`，同步更新 `packages/model/SPEC.md` 与 `official-profiles.json`（`deepseek-v4.1-flash` 因 DeepInfra 上游 `xhigh 593t < high 911t` 非单调，如实保持三档）。 |
| **P2** | `packages/tool/tool-contract/src/command-call.ts` | ① `SCHEMA_KEYS` 剥离了 `minLength`，使 OpenAI `/v1/responses` 在无 `help` 的 `Ask.ask` 上对可选字段 `diagram` 填 `""` 触发 `validText` 拒绝；<br>② 带 `help` 工具的 `maxDepth = 0` 将必填小结构体（如 `Files.save.ref`、`Files.patch.edits`）压成空洞 `{"type":"object"}`，高推理档位因看不见必填子键被迫先调 `help`。 | ① 对无 `help` 工具的可选字符串保留 `minLength` 约束；<br>② 对深度 1 的必填小结构体（属性 $\le 5$）与小对象数组（属性 $\le 4$）保留一层子键，仍不把 `help` 展开进 `params.anyOf`。 |
| **P3** | `Files`、`Ask`、`Tools`、`Screen`、`Jobs`、`Loops`、`Agents`、`DynamicWorkflow` L0 契约 | L0 摘要未交代命令已内置的前置/缺省语义（如 `Files.open` 无区间探元数据 vs 带区间读画面音轨、`Files.publish/preview` 按路径一步存媒体、`Screen.capture` 缺省主屏、`Jobs.cancel` 幂等返回当前状态、`Loops.use` 内置存在性与适配校验、`Tools.execute` 原样传递 `secret-ref:` 记号），诱发高档位模型额外发 `info/screens/show/help` 防御性探路。 | 在各自 L0 摘要中补齐真实的输入前置条件、缺省行为与返回后置条件。 |

## 2. Dataset v7 调优集全 5 档推理实测（85 题 × 7 大家族 = 595 次/格，`16k` 输出上限）

| 推理档位（各 595 次调用） | `mainline-v0`（`117f4d4714`） | `v5_mainline`（`4dbc7803fe`） | `v6`（`5ac72e35bd`） | `v6 − mainline-v0` | 防御性探路 `hedge`（`v0 → v6`） |
| --- | ---: | ---: | ---: | ---: | ---: |
| **`low`** | `88.57%` (527/595) | `93.11%` (554/595) | **`94.62%` (563/595)** | **`+6.05pp`** | `21 → 16` (`−23.8%`) |
| **`medium`** | `86.55%` (515/595) | `90.76%` (540/595) | **`93.11%` (554/595)** | **`+6.56pp`** | `42 → 22` (`−47.6%`) |
| **`high`** | `85.38%` (508/595) | `89.08%` (530/595) | **`92.44%` (550/595)** | **`+7.06pp`** | `51 → 28` (`−45.1%`) |
| **`xhigh`** | `83.87%` (499/595) | `87.39%` (520/595) | **`91.09%` (542/595)** | **`+7.22pp`** | `58 → 35` (`−39.7%`) |
| **`max`（线级直传）** | `82.18%` (489/595) | `86.89%` (517/595) | **`90.25%` (537/595)** | **`+8.07pp`** | `62 → 41` (`−33.9%`) |

**转入第七轮的残余瓶颈**：在 `v6` 的 `high`/`xhigh`/`max` 错例审计中，定位到 `command-call.ts` 的 `isPlainOptionalString` 过滤在全部 25 个 `wrapped` 工具中静默丢弃了 **50 个顶层可选字符串字段**（导致模型对比 L0 菜单签名与 JSON Schema 时发现字段缺失而怀疑契约过期，退回 `help` 探路）。转入 `reopen-r7` 根治。
