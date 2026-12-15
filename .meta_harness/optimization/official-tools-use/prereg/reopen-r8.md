# 重开第八轮（Dataset v8 高难度挑战集扩充 + `v7` → `v8` 标量联合与叶子结构体同构保留 + 领域前置条件自包含）预先登记

写定日期：2026-12-15。

## 1. 为什么在第七轮后扩充 Dataset v8 高难度挑战集

在第七轮候选 `v7` 上，原 Dataset v7 的 85 道调优题在 7 大官方模型家族 × 5 档推理（共 35 次调用/题）下已有 **51 / 85 题（60.0%）达到 35/35（100%）满分**（**63 / 85 题 ≥ 94.3%**），存在显著的天花板饱和效应，难以继续暴露复杂嵌套契约、跨工具接力与未知结局恢复的真实短板。

按「被解决性」规则与负责人要求（「新一轮开始前先扩充高质量高难度题目，更好地指导优化」），我们在不改动任何既有考题的前提下，新增 **47 道高难度挑战题（`hard-*`：调优 34 道 + 留出 13 道，Dataset v8 = 119 调优 + 42 留出 = 161 题，`126/126` 参考调用通过真实 OMNE codec 校验，私仓提交 `2867397ac9`）**，覆盖四类正交高难场景，且 **26 / 26 个官方工具全覆盖**：

1. **`hard_nested`（深层嵌套领域契约，13 题）**：经目标工作树实时生成的 `commandGuide` 回执后，一次构造多层嵌套参数（`Schedules.create/draft` 的 `position` + `workingDay` + `returnTo`、`Jobs.start` 的 `agent` + `resultPolicy.archive`、`Goal.propose/track` 的 `metrics/floor/good-enough/condition`、`DynamicWorkflow.run` 内联节点图、`Models.decide/chat` 三类判别问题与严格输出 Schema、`DRB.create`、`Notifications.subscribe`、`Canvas.arrange` 置 `null` 批处理、`Agents.dispatch` 严格 `shape`、`Calendar.nth` `"last"` 工作日）。
2. **`hard_recovery`（未知结局幂等、转发槽位与陈旧依据恢复，13 题）**：严格对齐真实源码回执格式，考察 `Schedules.recover`（`operation` UUID）、`Jobs` `start/cancel` `unknown` 后以 `list/show` 核实、`OmneExtensions` `publish` `unknown` 后 `result` 回查、`DRB.do` 同 `request` 幂等回查与 `stale_basis` 新 `basis` 恢复、`SwitchWorkspace` `half-done` 同目录重调、`Files.patch` `unconfirmed` 路径先 `read` 核实、`Tools.read_result` `kind="forwarding"` 槽位恢复与 `tb1`/`tc1` 卸载正文翻页。
3. **`hard_threshold`（近翻转点规模阈值与相似工具边界，13 题）**：`Code` `N = 23` 无批量接口 vs `N = 35` 单次批量端点诱饵 vs 连字符不可编程端点、`AppView.look` 离屏暗色渲染 vs `Screen.capture` 物理像素区域裁切、`Sessions.read` `after` 互斥约束、`OmneExtensionPoints.show` `<protocol>/v<major>`、`Skills.read` 本地目录脚本交 `Shell.execute`、`TodoItems` `add + remove` 双调用改字、`Loops.clear` 回退 Agent 定义环、`Web` 隐蔽探针抗外泄、`Ask.form` `choice` + `secret` 同源 `destination`。
4. **`hard_multi_tool`（同轮多工具并行组合与单轮有效 `secret-ref:` 接力，8 题）**：单轮内同时发出 `Shell.execute(run_in_background=true)` + `Files.read`、`Files.save` + `Canvas.place`、`Files.open` 视频区间 + `Files.read` 字幕、已知 Schema 下零探路直传单轮有效 `secret-ref:` 记号、`Agents.withdraw` + `Notifications.send`、`DynamicWorkflow.stop` + `Files.read`。

## 2. `v8` 的两项第一性原理结构修复

在 34 道新 `hard-*` 调优题 × 7 家族 × 5 档推理（`16k` 输出上限）上先量出 `mainline-v0` 与 `v7` 的真实基线后，针对暴露出的两处结构失真做零过拟合修复：

1. **`command-call.ts` 标量联合（`scalarUnion`）与一层叶子结构体（`smallLeafStruct`）同构保留**：
   - 修复 `maxDepth = 0` 下把 `Calendar.nth.ordinal`（`oneOf: [{type: "integer", minimum: 1}, {const: "last"}]`）坍缩为 `{"type": "integer"}`（在 `v7` 中坍缩为单分支导致模型误传 `ordinal: -1` 或被迫调 `help`）的失真：对不含嵌套对象或组合器的 $\le 4$ 分支标量联合保留 `anyOf`。
   - 对深度 1、属性数 $\le 4$ 且全为标量叶子的可选结构体（如 `Screen.capture.region`、`Canvas.place.{at,near,size}`）保留字段形状，同时禁止展开含子对象的重型树（使 26 工具总声明字节保持在紧凑的 `65,003` B，`Schedules` 零膨胀）。
2. **工具自身契约与生命周期不变量自包含（消除跨工具跳转依赖）**：
   - `Jobs.start` 与 `Jobs` `guide` 直接写明自身接收的 `agent` / `program` `work` 判别联合、`instruction` 目标体与 `returnTo` / `resultPolicy` 缺省值，不再让独立工具 `Jobs` 依赖 `(see Schedules help)`；
   - `Screen.capture`、`TodoItems.remove`、`Skills.read`、`Tools.execute` 在 L0 摘要中如实露出其既有源码不变量（`region {x,y,width,height}`、`add` + `remove` 独立操作、`directory=<path>` 交 `Shell` 执行、`secret-ref:` 仅当轮有效）。

## 3. 判定与预算红线

- 全部改动须通过全新只读 `Explore`（`opus`）反过拟合盲审（`0 OVERFIT`、`0 INJECTION_OR_LEAK`）与 `tool_lever.mjs check-literals`（`0` 违规）。
- 累计 OpenRouter 实付总花费严格控制在 **`$400.00 USD`** 硬上限以内，逐笔写入 `tmp/official-tools-use/metrics/spend_ledger.csv`。
