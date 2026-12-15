# 重开第五轮（v4 → v5，`deepseek-harness` 启发式异常后核实、部分结果与未知/不完整系统升级 + 二次盲审 + 封存终验）预先登记

写定日期：2026-12-14。本页在 `v4` 与 `v5` 任何运行之前写定，锁定第五轮在纯净版 `v4` 之上叠加的 **4 项纯运行时/回执信息论升级**（源自 `deepseek-ai/deepseek-harness` `0.3.0-rc.2` 源码与提交史调研 `sources.md` `D71`），不含任何针对题目的提示词补丁。

## 1. `v5` 的四个系统级工具运行时模块

| 模块 | 改动位置 | 机制内容（完全场景无关、系统提示词无关、模型无关） |
| --- | --- | --- |
| **R5-M1 可编程工具结构化 `Answer.failure` 与真实 `effect` 全覆盖** | `packages/tool/tool-definitions/src/{files,files-edits,web,skills,shell-output}.ts` | 为 `Files`（全部 12 个可编程命令）、`Web.fetch`、`Skills`、`Shell.execute` 补齐 `Answer.failure: { kind, effect, message }`：只读调用、参数/范围拒绝与预检失败（如 `exact-match-required`，并细分 `0 matches` vs `multiple matches`）精确标 `effect: "none"`；设施返回 `unknown` 或运行后超缓冲标 `effect: "unknown"` 并附退出码/原因，彻底消灭 `Code` 程序内盲报错 `'The call completed and gave a program no value.'`。 |
| **R5-M2 部分结果与续读游标保底（`fitWithSuffix` + 动态流预算 + 头尾截断）** | `packages/tool/tool-definitions/src/{background-calls,shell-output,todo-items}.ts`、`packages/session/session-tools/src/author.ts`、`packages/mcp/mcp-bridge/src/outcome.ts` | ① `BkgToolCalls output` 超 `resultMaxBytes` 时优先预留头与末尾 `next: <cursor>` 字节预算、裁剪正文，绝不丢弃续读游标；<br>② `Shell` `collectProcess` 将短流（如空或数十字 `stderr`）未用完的字节配额动态让渡给长流（`stdout`）；<br>③ `MCP` `fitted()` 改为头 + `\n[... omitted N UTF-8 bytes ...]\n` + 尾，保留响应尾部的错误摘要、分页游标与统计汇总；<br>④ `Sessions` / `TodoItems` 分页超限时自动缩页并保留游标而非整页报 `too-large`。 |
| **R5-M3 异常后结果核实与 `Code` 中途失败已完成轨迹回执** | `packages/tool/tool-definitions/src/{files-edits,files,code-summary,code}.ts`、`packages/mcp/mcp-bridge/src/outcome.ts`、`packages/tool/tool/src/ledger-lost.ts` | ① `Files` 写操作（`edit`/`write`/`delete`/`move`）遇设施 `unknown` 时执行不受取消 signal 影响的写后 `files.stat` 版本核实（对比写前版本报 `observed_after=unchanged` 或 `observed_after=changed_or_unverified — inspect with Files read/info before retrying`）；<br>② `Files.patch` 在 `unknown` 时显式分列 `confirmed_published` 与 `unconfirmed_targets`；<br>③ `Code` 在 `ending !== 'returned'` 且 `completed > 0` 时，在 `callsSummary` 中列出异常前已完成的子调用序号与目标（`completed before failure: #1 ...`），防止模型盲目重放已生效写操作；<br>④ `MCP` `NOT_KNOWN` 与 `LOST_TERMINAL` 补齐「只读/幂等可直接重试，有副作用先核实当前状态」原则。 |
| **R5-M4 不完整状态与跳过非授权的近因显式标注** | `packages/tool/tool-definitions/src/{files,ask-result}.ts` | ① `Files.read` 当 `eof === false` 时在正文**末尾**追加一行 `[incomplete: eof=false; pass offset_bytes=<next> to continue]`（避免被 32KB 正文冲淡）；<br>② `Files.find` 当 `truncated === true` 时标明 `[incomplete scan: facility_truncated=true; narrow path or pattern]`；<br>③ `Ask` 当用户跳过或拒绝回答时明确回执 `Do not ask the same question again, and do not treat a skipped or declined answer as permission.`。 |

## 2. 二次独立盲审与封存 `holdout` / `game-balance` 一次性终验门禁

1. `v5` 代码完成后，派发全新无历史上下文的只读 `Explore`（`opus`）审计子代理对全部 27 个工具做二次反过拟合审计，要求达成 **`0 OVERFIT` + `0 BORDERLINE`（题目拟合类）**。
2. 在 7 大家族 × (`medium` + `high` 双档) 调优集（台子 A + 系统提示词 $\Delta$ + 第 2 阶多轮真跑）上完成 `v0` vs `v3` vs `v4` vs `v5` 全量配对比较与消融归因。
3. 锁定最终胜出版本后，解封一直 `0/5` 封存的 `holdout` 留出集（记第 `1/5` 次读取）与 `game-balance` 新鲜世界（记第 `1` 次读取），执行一次性盲测并生成完整图表数据与结项报告。
