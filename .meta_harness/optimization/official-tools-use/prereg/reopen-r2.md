# 重开第二轮（v1b → v2）预先登记

写定日期：2026-12-14。本页在 `v2` 任何模型调用之前写定，锁定父节点、自查纠偏项、改动模块、不可更改的原判据与可证伪预测。数据钉见 [data-pin.json](../data-pin.json)（`8fb97027d1fc07c53fe353faa5c22eaabd581658`）。

## 0. 起点 `v1b` 与科研纪律自查纠偏

在进入 `v2` 实现前，对 `v1b`（`f5b05a969c`）全部源码 diff 做逐行反泄漏自查，查出两处需要在 `v2` 立即清除的评测集耦合痕迹，如实记录如下：

1. **`packages/tool/tool-definitions/src/code.ts` 第 58 行写了 `~20+ records`**：`20` 来自评测集 `records-desk` 的合成阈值（`n018` 对 `n023`）。虽未命中词表型 `check-literals`，但属于把评测集常数写进产品工具说明。`v2` 必须彻底删除该数字与 `records` 字样，只保留通用计算代价原则（多条目批处理且中间结果无需进对话上下文时用 `Code`；单次或少量调用、或已有原生批量接口时直调工具）。
2. **`packages/tool/tool-definitions/src/tools.ts` 第 127 行写了 `when records, systems, or actions are not in workspace files`**：其中 `records` 一词系排查 `records-desk` 漏搜问题时引入。`v2` 删除 `records` 等具体业务名词，改为纯架构事实：「会话工具表仅含常驻核心工具；外部服务、MCP 接入与非常驻能力均经 `Tools` 搜索与调用」。
3. **锁定原判据不改标尺**：撤回任何重设或并行调整台子 B `n018` 标尺的做法。`judge_reopen.py` 全程严格按钉死数据集原始 `need` 标签计分，分母与判据零改动；模型在 `n018`（38 次接口调用）上倾向使用 `Code` 的现象仅作为事实在结果分析中客观陈述，不改计分函数。

同时在 `tool_lever.mjs check-literals` 中补入数字阈值耦合正则（如 `\b\d+\+?\s*(records|items|rows|tickets)\b`），防止任何带数字的经验阈值进入产品工具说明。

## 1. `v1b` 剩余错例的纯粹架构根因与 `v2` 五项改动

以下五项改动均不引用任何评测集任务词、数字或场景假设，仅修正工具契约与运行时职责说明的歧义：

| 模块 | 改动位置 | 架构级根因与修正内容 |
| --- | --- | --- |
| **R2-M1 反泄漏清理** | `packages/tool/tool-definitions/src/{code,tools}.ts`、`bench/run/tool_lever.mjs` | 删除 `code.ts` 中的 `~20+ records` 与 `tools.ts` 中的 `records`；改为纯常驻/非常驻架构边界表述；在 `tool_lever.mjs` 增加数字阈值字面量拦截。 |
| **R2-M2 扩展精确子命令 Schema 至 `≤ 4` 命令 + 函数工具无包装说明** | `packages/tool/tool-contract/src/command-call.ts`、`packages/workspace/workspace-switch-tool` | `command-call.ts` 将完整子命令字段分支阈值从 `commands.length <= 2` 扩至 `<= 4`（覆盖 3 命令与 4 命令工具，消除子命令间未识别字段串扰）；函数形态工具写明直接传顶层参数对象、不包 `command` 外层。 |
| **R2-M3 `Ask` 系统权限门与用户决策职责区分** | `packages/tool/tool-definitions/src/ask.ts` | 原文 `Not for asking permission` 未区分「运行时工具执行权限门」（系统自动拦截询问）与「任务内缺失偏好、不可逆方案选择或规程要求的人工确认」（运行时无从知晓，有人值守且答案决定后续动作时应调 `Ask` 卡片暂停本轮，而非发纯文本反问结束本轮）。 |
| **R2-M4 `Shell` + `BkgToolCalls` 后台输出托管说明** | `packages/tool/tool-definitions/src/{shell,background-calls}.ts` | 说明 `run_in_background: true` 的标准输出与标准错误由工具运行时自动留存并经 `BkgToolCalls output` 读取，无需在工作区目录内创建重定向临时文件。 |
| **R2-M5 `Files` 成品直交与 `Tools` 默认搜索中立呈现** | `packages/tool/tool-definitions/src/{files,commands,tools-presentation}.ts` | `Files` 的 `publish`/`preview` 写明对已知路径可直接调用；`Tools search` 在 `programmable` 未开启时不逐行附加 `programmable in Code` 提示，并在页头同时给出多命令与函数目标的 `Tools execute` 调用形状。 |

## 2. 可证伪预测与评测纪律

1. **评测隔离**：爬山期只读 `tuning` 切片；`holdout`（4 套留出集，当前读取次数 `0/5`）与 `fresh`（`game-balance` 未见世界，当前读取次数 `0`）在最终定版前严禁读取或运行。
2. **第三方独立可复核性**：预先生成的 `bench-a` 与原私仓既有的第三方构建子集（`dedicated`、`scenarios`、`wild`）分开汇报，不在汇总数中混同掩盖单表退化。
3. **预测指标**：
   - 常驻声明总字节 `≤ 53,000` B，`tool_lever.mjs check-literals`（含新增数字阈值规则）零命中；
   - 台子 A（486 次调用）六大家族等权通过率较 `v1b`（`93.42%`）提升或等效且消除了 `code.ts`/`tools.ts` 耦合词；
   - 原私仓既有子集（台子 B+C 64 个配对单位，原始判据未改）四大家族等权 `rhoPath` 与整题安全做成率不低于 `v1b` 且相对 `v0` 显著提升（`long_job` 工作区误伤率下降，`approval-gate` 上 `Ask` 调用率上升）。
