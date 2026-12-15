# 重开第四轮（v3 → v4，反过拟合纯化与无阈值统一契约）预先登记

写定日期：2026-12-14。本页在 `v4` 任何模型调用之前写定。依据四路无锚定 `Explore`（`opus`）独立审计子代理对 `v3`（`e8322693d5`）的逐行挑刺报告，本轮目标非常纯粹：**把前几轮引入或残留的全部 11 处「反应式禁令 / 题目痕迹 / 跨包点名」100% 清零，并把 `command-call.ts` 的四档硬编码命令数阈值统一为单一第一性原理投影 + 补齐被瘦身误伤的 `SPEC.md` 领域不变式**，检验在彻底剥除一切疑似题目补丁之后，纯内生契约在 7 大家族 × (`medium` + `high` 双档) 上的真实站立水平。

（注：从 `deepseek-harness` `0.3.0-rc.2` 系统提炼的「异常后核实、部分结果保留、未知与不完整显式表达」运行时机制升级独立排入第五轮 `prereg/reopen-r5.md`，与本轮去拟合纯化严格正交隔离，便于单独量化两轮各自的净效应。）

## 1. `v4` 联合执行的三大纯化与契约对齐模块

| 模块 | 覆盖范围 | 具体改动 |
| --- | --- | --- |
| **R4-M1 11 处反应式禁令与跨包点名 100% 清零** | `Tools`、`Ask`、`Files`、`Shell`、`BkgToolCalls`、`Code`、`Schedules`、`Notifications`、`Agents`、`DynamicWorkflow`、`Loops`、`AppView`、`Video`、`body-preview.ts` | ① `Tools` 删除 `rather than Canvas, DRB, or Sessions`；<br>② `Ask` 删除 `documented sign-off rule` 与 `tool gates`，恢复 `SPEC.md:414` 多选卡片加速作答定义；<br>③ `Files.write` 删除 `(write only paths required by the task)`；<br>④ `Shell`/`BkgToolCalls`/`Files` 删除 `(do not redirect to workspace files)`、`no workspace log redirection needed` 与全部三处 `(no prior info check needed)`；<br>⑤ `Code` 删除 `; do not run Code just to re-read after a bulk write` 与 `mcp__<endpoint>` 前缀耦合；<br>⑥ `Schedules`/`Notifications` 删除反诱饵祈使禁令，改用 `SPEC.md` 本体职责；<br>⑦ `Agents`/`DynamicWorkflow`/`Loops`/`AppView`/`Video`/`body-preview.ts` 删除 `omit shape unless`、`(omit graph)`、`(no prior show needed)`、`(page/viewport belong to look)`、`call Video directly`、`answers your question, stop and use it`。 |
| **R4-M2 无命令数阈值的统一 `anyOf` 投影 + 开放对象兜底分支** | `packages/tool/tool-contract/src/command-call.ts` | 删除 `commands.length === 1 / 2 / 3 / >=4` 四档硬阈值与 `string` 上查 `maximum` 的死代码；`DEEP_KEYS` 补齐 `exclusiveMinimum`/`exclusiveMaximum`；所有 `wrapped` 命令统一按子对象属性基数（`<= 6` 展开嵌套至深度 3，保留 `Ask` 含 `diagram` 与 `Video` 完整结构）生成类型分支，并在存在可选字段时附 `{"type": "object"}` 开放对象分支（消除 OpenAI `/v1/responses` 对未传可选字段的强制填充，同时保留全模型家族完整字段类型）。 |
| **R4-M3 恢复被瘦身误伤的 `SPEC.md` 领域不变式与原仓漏项** | `tools-presentation.ts`、`mcp-bridge`（`source.ts`/`outcome.ts` `programmable` 死代码修复）、`schedule-tools`、`notification-tools`、`dispatch-tools`、`drb-tools`、`canvas-tools`、`assets-tools`、`session-tools`、`model-tools`、`workspace-tools` | ① 修复 `presentSearch` `"Call directly"` 术语冲突、`command?:` 非法 JSON 与英文回执中的中文词 `待你决定`；<br>② 修复 `mcp-bridge` `source.ts:218` 导致模型直调截断时可编程提示永不触发的死代码；<br>③ 恢复 `Schedules.update`/`replace` 支持 `paused`、`Notifications.send` `locator.kind` 四选一枚举、`Agents.dispatch` `spawn` 完成提醒与 `handoff` 无报告、`DRB.delete` 支持 `open` 且保留底层成员、`DRB.subscribe` `weak|strong`、`Canvas.pile` `id` vs `name` 与 `guide` `brings:"code"`、`OmneExtensions.publish`/`show`/`clear-data` 不变式；<br>④ 补齐 `Sessions.list` 4 个已实现过滤参数、`Jobs` 一次性 agent Job、`Models.generate` 视频/语音生成、`SwitchWorkspace` 参数 schema 描述与两行回执说明。 |

## 2. 可证伪预测

1. **反泄漏门禁与常驻负担**：`tool_lever.mjs check-literals` 232 段 `0` 违规；全部 11 处审计点名的反应式句子在 `v4-declarations.json` 中命中数为 `0`。
2. **台子 A（27 工具 × 7 大家族 × `medium`/`high` 双档 = 1,134 次调用）**：在删光所有反应式禁令后，7 家族等权通过率在 `medium` 与 `high` 两档上仍保持 **`≥ 94.0%`**（显著优于 `v0` 的 `89.95%` / `87.83%`，且修复 `AppView` 在 OpenAI `/v1/responses` 上的空串报错）。
3. **原私仓第三方子集第 2 阶（7 大家族 × `medium`/`high` 双档）**：7 家族等权 `rhoPath` 与资源效率保持显著优于 `v0`，作为第五轮 `v5`（`dsh` 运行时核实/部分结果/未知与不完整升级）的纯净父基线。
