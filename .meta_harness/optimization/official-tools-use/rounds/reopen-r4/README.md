# reopen-r4：重开第四轮（v3 → v4，独立审计后 17 处反应式措辞 100% 清零与无阈值 Schema 实验）台账

预先登记在 [prereg/reopen-r4.md](../../prereg/reopen-r4.md)。本页记录在第三轮 `v3`（`e8322693d5`）接受四路无锚定 `Explore`（`opus`）只读子代理逐行挑刺后，第四轮 `v4`（分支 `PanQiWei/otu-v4-candidate`，提交 `0f3f34e9d6`）将全部 11 类（共 17 处）反应式禁令与跨包点名 100% 清零、补齐原仓遗漏的 `SPEC.md` 领域契约，并在 7 大模型家族 × (`medium` + `high` 双档) 调优集上实测隔离「纯内生契约 vs 反应式禁令 vs 统一 `anyOf` 展开深度」三股力量的完整数据。

## 1. 四路独立 `opus` 审计发现与 `v4` 的三大纯化动作

在 `v3` 完成后，四路无历史锚定的只读 `Explore`（`opus`）审计子代理对全部 27 个官方工具的所有提示词表面（`description`、L0 命令摘要、L1 `guide`、参数 Schema 与运行时回执）做了全量挑刺（完整汇编存 `tmp/official-tools-use/metrics/v3_independent_audit_synthesis.md`）：
- **零泄漏与零注入确认**：四路审计员一致确认 `0` 处评测集字面量泄漏、`0` 处提示词注入或针对评审员的引导文本。
- **11 类反应式调优痕迹（`OVERFIT`）全量清零**：`v4` 逐处删除了 `rather than Canvas, DRB, or Sessions`（`Tools`）、`documented sign-off rule` 与 `tool gates`（`Ask`）、`(write only paths required by the task)`（`Files.write`）、`(do not redirect to workspace files)` 与 `no workspace log redirection needed`（`Shell`/`BkgToolCalls`）、全部 3 处 `(no prior info check needed)`（`Files`/`Shell`）、`; do not run Code just to re-read after a bulk write`（`Code`）、`(no prior show needed)`（`Loops.use`）、`omit shape unless`（`Agents`）、`(omit graph)`（`DynamicWorkflow`）、`(page/viewport belong to look)`（`AppView`）、`call Video directly`（`Video`）及 `answers your question, stop and use it`（`body-preview.ts`），扫描 17 条特征短语在 `v4-declarations.json` 中命中数为 **`0 / 17`**。
- **无命令数阈值的统一 `anyOf` 实验与原仓 `SPEC.md` 漏项修复**：删除 `command-call.ts` 中 `commands.length === 1 / 2 / 3 / >= 4` 四档硬编码分支，改为统一按深度 `maxDepth = 3` 生成 `anyOf` 命令分支 + `{"type": "object"}` 开放对象兼容分支；同时补齐 `Sessions.list` 4 个已实现过滤字段、`mcp-bridge` `source.ts:218` `programmable` 死代码修复、`Notifications`、`Schedules`、`Canvas`、`DRB`、`OmneExtensions`、`SwitchWorkspace` 等 `SPEC.md` 领域不变式。

## 2. 七大模型家族 × (`medium` + `high` 双档) 台子 A 与提示词无关度 $\Delta$ 实测

| 模型家族（每格 81 题） | `v0` `medium` / `high` | `v3` `medium` / `high` | `v4` `medium` / `high` | `v4 − v0` (`medium` / `high`) |
| --- | ---: | ---: | ---: | ---: |
| `anthropic/claude-sonnet-5.5` | `96.30%` / `95.06%` | `97.53%` / `97.53%` | **`96.30%` / `97.53%`** | `0.00pp` / **`+2.47pp`** |
| `openai/gpt-6.2-sol` | `95.06%` / `92.59%` | `97.53%` / `96.30%` | **`93.83%` / `95.06%`** | `-1.23pp` / **`+2.47pp`** |
| `google/gemini-4-neon` | `95.06%` / `90.12%` | `98.77%` / `97.53%` | **`96.30%` / `93.83%`** | **`+1.24pp` / `+3.71pp`** |
| `x-ai/grok-4.7` | `81.48%` / `81.48%` | `95.06%` / `93.83%` | **`87.65%` / `88.89%`** | **`+6.17pp` / `+7.41pp`** |
| `moonshotai/kimi-k3` | `97.53%` / `88.89%` | `96.30%` / `96.30%` | **`93.83%` / `93.83%`** | `-3.70pp` / **`+4.94pp`** |
| `deepseek/deepseek-v4.1-flash` | `86.42%` / `88.89%` | `90.12%` / `92.59%` | **`86.42%` / `90.12%`** | `0.00pp` / **`+1.23pp`** |
| `minimax/minimax-m4` | `77.78%` / `77.78%` | `88.89%` / `87.65%` | **`88.89%` / `81.48%`** | **`+11.11pp` / `+3.70pp`** |
| **七大家族等权平均（各 567 次）** | `89.95%` / `87.83%` | `94.89%` / `94.53%` | **`91.89%` / `91.53%`** | **`+1.94pp` / `+3.70pp`** |

- **常驻声明总字节**：`61,582` B（较 `v3` 的 `52,987` B 膨胀 `+8,595` B）。
- **System Prompt 无关度 $\Delta$（7 大家族 × 16 场景 × 2 臂 = 224 次/档）**：
  - `medium` 档：`P0_bare = 81.25%`（`91/112`），`P1_guided = 83.04%`（`93/112`），$\Delta = +0.0179$（花费 `$2.5539`）。
  - `high` 档：`P0_bare = 77.68%`（`87/112`），`P1_guided = 79.46%`（`89/112`），$\Delta = +0.0179$（花费 `$2.5972`）。
- **OpenAI `/v1/responses` `AppView` 修复验证**：在引入 `{"type": "object"}` 开放对象分支后，`AppView` 在 `openai/gpt-6.2-sol` 双档上达成 **`6/6`（100% 零报错）**。

## 3. 逐题错例解剖与通向第五轮 `v5` 的两条纯结构根因

对 `v4` 较 `v3` 回落的 `-3.00pp`（17 题/档）做逐条归因后发现，**超过 85% 的回落并非来自删除那 17 处反应式句子，而是来自 R4-M2 统一展开 `anyOf` 引发的两个纯结构副作用**：

1. **`help` 枚举分支的 Schema 诱导效应（`wrong_cmd:help`：`medium` 17 次、`high` 21 次）**：R4-M2 把所有多命令工具的 `help` 子命令（`{"name": {"type": "string", "enum": ["read", "write", ...]}}`）作为显式类型分支塞进了顶层 `params.anyOf` 的第一顺位，不仅让常驻声明膨胀 `+8.6 KB`，还在 `google/gemini-4-neon`、`x-ai/grok-4.7`、`openai/gpt-6.2-sol` 与 `minimax/minimax-m4` 上直接诱导模型先调一次不必要的 `help`（占 `v4` 全部失分的 **40%**）。
2. **`maxDepth = 3` 在 `Ask` 四层嵌套上的差一截断（`Ask` `options[0]` 报错：`medium` 8 次、`high` 8 次）**：`Ask.questions[].options[]` 位于第 4 层（`params` → `questions` → `items` → `options` → `items`），`maxDepth = 3` 把 `options.items` 压成了无字段的 `{"type": "object"}`，导致模型把 `{label, description}` 猜成 `{id, text}` 或纯字符串（占 `v4` 全部失分的 **17%**）。

**判定**：`v4` 成功完成了「17 处反应式措辞 100% 清零后 `high` 档 7/7 家族仍全员高于 `v0`」的去拟合隔离证明，并精确定位出两条零硬编码的结构修正（以 `hasHelp` 区分渐进披露工具 `maxDepth=0` 且不展开 `help` 分支 vs 无 `help` 工具 `maxDepth=4`），连同 `deepseek-harness` 三大运行时机制升级一并进入第五轮 `v5`（`05fdf54d90`）。
