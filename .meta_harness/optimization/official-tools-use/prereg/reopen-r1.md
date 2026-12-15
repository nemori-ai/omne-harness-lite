# 重开第一轮（v0 → v1）预先登记

**写定在先，实跑在后。** 本页在 `v1` 任何一次模型调用之前写定，锁定锚点、四张评测台子、判据参数、改动四模块及每模块的可证伪预测。写定日期：2026-12-14。数据钉在 [data-pin.json](../data-pin.json)（第六版 `8fb97027d1fc07c53fe353faa5c22eaabd581658`，共 2,459 条）。

## 0. 基线锚点 `v0`

- 代码起点：`origin/integration/mainline`（`a6c219afb4`），含全部 **27 个官方工具**（常驻线上声明合计 `53,720` 字节：说明 `45,049` 字节、参数 Schema `6,126` 字节）。
- 评测用智能体定义：`bench/agent/general.json`（从发行 `coding` 定义剥离全部工具与扩展教程段生成，正文 `9,466` 字节，常驻全部 27 个官方工具与 8 个官方 Skill，零工具用法提示词补偿）。

## 1. 本轮 `v1` 联合改动的四个正交模块

| 模块 | 改动位置 | 解决的实测根因 |
| --- | --- | --- |
| **M1 跨家族无冲突契约与缺省值** | `packages/tool/tool-contract/src/command-call.ts`、`packages/tool/tool-definitions/src/{protocol,commands,tools-protocol}.ts`、`packages/tool/tool-host-local/src/invocation-forwarding.ts` | ① 把 `wrapped` 工具的 `params` 派生为按子命令严格隔离的浅层 `anyOf` 对象分支（同时消除 MiniMax 字符串化报错与 OpenAI `/v1/responses` 兄弟字段污染）；<br>② `commandSignature` 支持联合分支、可空可选标记与缺省值展示（修复 `Tools read_result {}` 空签名）；<br>③ 从 L0 命令菜单删掉每行重复的内部编解码器返回样板串（保留在 L1 `help` 与 `Tools inspect`，遵守 TL-75 / TL-79）；<br>④ 为 `Files.write` / `save`（`mode="create"`）、`Files.find`（`match="name"`）、`Tools.inspect` / `execute` / `read_result` 补安全缺省与可省空参 |
| **M2 因果回执、紧凑搜索索引与截断续读地图** | `packages/tool/tool-definitions/src/{tools-presentation,tools,text}.ts`、`packages/tool/tool/src/{tools-present,tools-body,body-preview}.ts`、`packages/mcp/mcp-bridge/src/outcome.ts` | ① `Tools search` 改为紧凑能力索引并自动折半防超 64 KB 预算；<br>② `Tools execute` 常规完成直出正文，省去每次 12 行默认状态块；MCP 业务报错前置 `FAILED` 状态并向 `Code` 传递错误报告；<br>③ 卸载预览头改为「若上方预览已够作答则直接停手；若需省略内容再按 JSON 调用 `Tools read_result`」；MCP 超限截断提示补充可编程接入点经 `Code` 过滤全量数据的出路 |
| **M3 个体与组合边界自解释化** | `packages/tool/tool-definitions/src/{ask,files,commands,shell,background-calls,code}.ts`、`packages/notification/notification-tools/src/author.ts`、`packages/schedule/schedule-tools/src/describe.ts`、`packages/media/media-tools/src/author.ts` | ① `Ask` 写明「缺用户偏好或选项确认时调卡片可暂停本轮等答，纯文本反问会直接结束本轮；无人值守不调」；<br>② `Files` 澄清 `publish` / `preview` 成品交付链接与大文件 `edit` / `patch` 分工；<br>③ `Shell` 与 `BkgToolCalls` 打通慢脚本 `run_in_background: true` 并行工作与本会话后台范围边界；<br>④ `Notifications`、`Schedules`、`Code`、`Video` 补齐正反触发判据，压制诱饵误触 |
| **M4 低频重型工具常驻说明瘦身** | `packages/drb/drb-tools`、`packages/assets/assets-tools`、`packages/schedule/schedule-tools`、`packages/notification/notification-tools`、`packages/dispatch/dispatch-tools`、`packages/canvas/canvas-tools` | 将命令摘要里属于教程细节的长句收归 L1 `guide`，L0 只留一句精确动作、关键副作用与触发边界，且过 `tool_lever.mjs check-literals` 零场景词编译门 |

## 2. 可证伪预测（跑前写定）

1. **P1（常驻负担，第 0 阶）**：27 个官方工具常驻线上声明总字节（即使计入 M1 新增的 `anyOf` 参数 Schema）较 `v0` 的 `53,720` 字节净降 **12% 以上（≤ 47,200 字节）**，说明文本字节净降 **25% 以上**。
2. **P2（跨家族契约与个体无盲区，台子 A 第 1 阶）**：在 27 个工具全覆盖的 81 道调优切片 × 6 大模型家族（486 次独立调用）上，六大家族等权通过率较 `v0` 提升 **≥ +6.0 个百分点**，且**没有任何一个家族退化**；OpenAI `/v1/responses` 上兄弟字段污染为 `0`。
3. **P3（个体阈值与反诱饵边界，台子 B 第 2 阶）**：在 `bench-b-tuning` 成对边界集（四大家族爬山组）上，双侧同时做对且工具决策正确的成对得分率较 `v0` 提升 **≥ +5.0 个百分点**（或不低于 `v0` 且请求数更省）。
4. **P4（多工具组合推进与持续代价，台子 C 第 2 阶主标尺）**：在 `bench-c-tuning` 六大组合链 + 无人值守孪生配置（28 配置 × 4 家族 = 112 个配对单位）上，四家族等权**路径推进率 `rhoPath` 提升且 95% 置信区间下界 > 0**（或质量等效 `90% CI ⊂ [-0.05, +0.05]` 且重发上下文负担显著降低 ≥ 15%），没有任何一个家族显著退化。

## 3. 考卷、型号与预算熔断

- 考卷清单固定在 `rounds/reopen-r1/exam/`（种子 `20261214`，留出集在本轮爬山期 `0` 次读取）。
- 第 1 阶跨六大家族：`anthropic/claude-haiku-5.5`、`openai/gpt-6.2-sol`、`deepseek/deepseek-v4.1-flash`、`minimax/minimax-m4`、`google/gemini-4-neon`、`moonshotai/kimi-k3`（每臂硬上限 `$4.50`）。
- 第 2 阶跨四大家族爬山组：`anthropic/claude-haiku-5.5`、`openai/gpt-6.2-sol`、`minimax/minimax-m4`、`deepseek/deepseek-v4.1-flash`，全部开 `high` 推理档（每臂硬上限 `$18.00`）。
- 统计参数：家族聚类自助抽样 `10,000` 次，种子 `20261214`，TOST `ε = 0.05`。
