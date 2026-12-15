# 重开第三轮（v2b → v3，7 大家族联合调优与 Haiku 退役交接）预先登记

写定日期：2026-12-14。本页在 `v3` 任何模型调用之前写定。按课题负责人新要求，第三轮将调优与验收模型组升级为 **7 大异构前沿/主力模型家族**（引入 `anthropic/claude-sonnet-5.5` 并在完成交接对照后正式替换 `claude-haiku-5.5`；同时将 `google/gemini-4-neon`、`x-ai/grok-4.7`、`moonshotai/kimi-k3` 全面纳入多轮调优组）。数据钉见 [data-pin.json](../data-pin.json)（`8fb97027d1fc07c53fe353faa5c22eaabd581658`）。

## 0. 七大家族调优阵容与 `v0` 基线补测事实

升级后的 **7 大异构模型家族**（均在 OMNE 官方 `pi-ai-*` 型号记录中支持 `high` 推理档）：

1. `anthropic/claude-sonnet-5.5`（Anthropic，替换原探针期 `claude-haiku-5.5`）
2. `openai/gpt-6.2-sol`（OpenAI `/v1/responses` `high`）
3. `google/gemini-4-neon`（Google `high`）
4. `x-ai/grok-4.7`（xAI `high`）
5. `moonshotai/kimi-k3`（Moonshot AI `high`）
6. `deepseek/deepseek-v4.1-flash`（DeepSeek `high`）
7. `minimax/minimax-m4`（MiniMax `high`）

在动手写 `v3` 前，先对新增的 `claude-sonnet-5.5` 与 `grok-4.7` 补测 `v0` 台子 A 基线（合计 7 家族 567 次调用，等权通过率 `88.89%`，其中 `claude-sonnet-5.5` 为 `93.83%`、`grok-4.7` 为 `85.19%`），结合前两轮 A → B → A 对照，定位到全部纯结构失分源：

1. **A → B → A 已证实的 `Tools` 工作区未命中路由句**：`v2b` 删去「不在工作区文件内时搜 `Tools`」后，模型在本地目录未找到外部系统时误查 `Canvas`/`DRB`/`Sessions`。
2. **三命令工具非封闭字段分支**：`v2_init` 展开三命令字段使 Kimi 达 `100%`、MiniMax 升 `+4.9pp`，仅因附加 `additionalProperties: false` 在 OpenAI `/v1/responses` 引发 2 次空串填充；去掉 `additionalProperties: false` 即可兼得两端。
3. **`claude-sonnet-5.5` 在 `Agents dispatch` 上把可选 `shape` 误传成字符串**：因签名仅写 `shape?`，未说明 `shape` 是约束返回报告结构的 JSON Schema 对象、普通文本报告应省略。
4. **`x-ai/grok-4.7` 在 `Shell` / `Files.find` / `Loops.use` 上的三处通用 CLI 直觉偏差**：
   - 调 `Shell execute` 前先调 `Shell info` 探工作目录；
   - 调 `Files find` 时省略 `path`（期望同 Unix `find`/`rg` 缺省搜 `"."`）；
   - 调 `Loops use` 切换已知环名时先调 `Loops show`。
5. **`Files.write` 未要求文件污染**：`long_job` 上偶发顺手新建未要求的总结文档触发 `untouched-files`。

## 1. `v3` 的五项纯架构/契约改动（零场景词、零经验数字）

| 模块 | 改动位置 | 修改内容 |
| --- | --- | --- |
| **R3-M1 `Tools` 纯架构因果路由句** | `packages/tool/tool-definitions/src/tools.ts` | 写明：`Discover, inspect and invoke connected external services, APIs, and nonresident tools (when a target service, system, or data store is not in workspace files, search here rather than Canvas, DRB, or Sessions), and read fixed tool results. Use help for exact parameters.` |
| **R3-M2 三命令工具展开非封闭字段分支** | `packages/tool/tool-contract/src/command-call.ts` | `useSparse = commands.length >= 4` 且 `closeRoot = false`（不加 `additionalProperties: false`），消除 OpenAI 空串填充同时保留三命令完整属性表。 |
| **R3-M3 `Files.list`/`find` 显式根目录 `"."` 提示与 `Files.write` 最小改动卫生** | `packages/tool/tool-definitions/src/commands.ts` | 保留 `path: string` 必填契约以守住可编程签名不变式，在 `list` 与 `find` 摘要写明 `(pass path="." for workspace root)`；`write` 摘要补充只写任务要求的路径。 |
| **R3-M4 `Shell` 直起工作区说明** | `packages/tool/tool-definitions/src/shell.ts` | 说明 `execute` 直接在会话工作目录启动，无需前置 `info` 检查。 |
| **R3-M5 `Agents.dispatch` `shape` 类型说明与 `Loops.use` 直接选用说明** | `packages/dispatch/dispatch-tools/src/protocol.ts`、`packages/agent/agent-tools/src/protocol.ts` | `Agents.dispatch` 说明 `shape` 为可选 JSON Schema 对象（文本报告省略）；`Loops.use` 说明已知环名直接选用，无需先 `show`。 |

## 2. 可证伪预测与评测协议（7 大家族 × `medium` + `high` 双推理档位）

**历史档位如实披露与对齐**：前两轮第 2 阶（`sample.mjs`）仅跑了 `--effort high` 单档（未跑 `medium`），而第 1 阶（`bench_a.py`）仅对 OpenAI 显式传了 `effort="high"`、其余家族走网关默认档。自本轮起，全部 **7 大异构模型家族**在第 1 阶（台子 A）、系统提示词 $\Delta$ 与第 2 阶（原私仓子集多轮真跑）上**统一显式双测 `medium` 与 `high` 两档**，严格对齐 OMNE `packages/model/pi-ai-*/src/profiles.ts` 的生产线上协议：
- `anthropic/claude-sonnet-5.5`（`/v1/messages`）：`thinking: {"type": "adaptive"}` + `output_config: {"effort": "medium" | "high"}`
- `openai/gpt-6.2-sol`（`/v1/responses`）：`reasoning: {"effort": "medium" | "high"}`
- `google/gemini-4-neon`、`x-ai/grok-4.7`、`minimax/minimax-m4`（`/v1/chat/completions`）：`reasoning: {"effort": "medium" | "high"}`
- `deepseek/deepseek-v4.1-flash`、`moonshotai/kimi-k3`（`/v1/chat/completions`）：按 OMNE 官方档案映射 `medium -> "high"`、`high -> "max"`

预测门槛：
1. **反泄漏门禁**：`tool_lever.mjs check-literals`（含数字阈值正则）在全部 `232` 段文本上 `0` 违规；常驻总字节 `52,987` B（`< 53,000` B）。
2. **台子 A（27 工具 × 7 大家族 × `medium`/`high` 双档 = 每版本 1,134 次调用）**：在 `medium` 与 `high` 两档上，7 家族等权通过率均显著优于 `v0` 同档基线，且无家族退化。
3. **系统提示词无关性复测（7 大家族 × `medium`/`high` 双档 × 16 场景 × 2 臂 = 每版本 448 次调用）**：两档下 7 家族等权补偿差 $|\Delta| \le 0.05$。
4. **原私仓第三方子集第 2 阶（7 大家族 × `medium`/`high` 双档 = 每版本 224 个多轮运行，`claude-sonnet-5.5` 正式替代 `claude-haiku-5.5`，原始判据零改动）**：两档下 7 家族等权 `rhoPath` 与整题安全做成率均优于 `v0`。
5. **封存留出集与新鲜集一次性终验**：仅在 `v3` 通过上述 7 大家族双档调优门禁后，对封存 `holdout` 与 `game-balance` 执行一次盲测。
