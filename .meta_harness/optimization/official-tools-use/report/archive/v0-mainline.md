# 归档：`v0` / `mainline-v0`（开调前锚点方案与被取代的历史候选）

本文件按[方法论文第 6 节](../../../protocol/README.md#6-资料的整理)归档 `official-tools-use` 课题在八轮跨家族爬山之前的产品初始锚点方案（`v0` `a6c219afb4` 及同步最新 26 工具轨道头后的原版基线 `mainline-v0` `117f4d4714`），以及迭代途中被独立审计或综合判据取代的中间候选（`v1..v3`、`v4..v7`）。

## 1. 初始锚点 `v0` / `mainline-v0`（2026-12-10 至 2026-12-14 换下）

- **它是什么**：
  1. `packages/tool/tool-contract/src/command-call.ts` 对全部 `wrapped` 多命令工具统一导出无内部字段的空洞 `params: {"type": "object"}`，并在 L0 命令菜单每一行末尾重复拼接内部返回编解码签名 `Returns string (...). Model body: text.`；
  2. `packages/model/pi-ai-kimi/src/profiles.ts` 将 `kimi-k3` 与 `kimi-k3.1-pro` 错位映射为 `{low: 'low', medium: 'high', high: 'max'}` 且未开放 `xhigh`；
  3. `Files`、`Web`、`Skills`、`Shell` 在 `Code` 程序内调用失败时未返回带真实 `effect`（`none` / `unknown`）的 `ProgramCallFailure`，`BkgToolCalls.output` 超 `resultMaxBytes` 时整包拒绝并丢弃续读游标，`Files.edit` 在 `unknown` 后不做 `stat` 版本比对。
- **换下日期与取代者**：2026-12-15 由最终采纳版本 **`v8`** 全面取代。
- **为什么换下与换下时的读数**：
  - 空洞 `params: {"type": "object"}` 迫使模型要么盲猜参数类型（OpenAI `/v1/responses` 与 MiniMax M4 大面积触发兄弟字段泄漏或类型错误），要么在高推理档位频繁先调 `help` 防御性探路（85 题基础集上 `mainline-v0` 五档从 `low 88.57%` 单调跌至 `max 82.18%`，探路从 21 次涨至 62 次；34 道高难挑战集上从 `low 73.95%` 跌至 `max 62.61%`）。
  - 缺乏异常后核实与部分结果保游标机制，导致 8 类真实编译级故障/截断场景在基线下大量死锁或盲目重发写操作。

## 2. 迭代途中被取代的中间方法（`v1..v3` 反应式禁令与命令数硬阈值、`v4..v7` 不完全 Schema 投影）

- **`v1..v3`（2026-12-14 采纳前被独立盲审拦截换下）**：
  - 曾使用按命令个数分档的硬编码阈值（`commands.length === 1 / 2 / 3 / >= 4`）决定 `params.anyOf` 展开策略，并在部分工具摘要中加入 `(no prior info check needed)`、`(no prior show needed)` 等 17 处反应式禁令短语。
  - 虽然在 7 家族调优集上取得 `medium 94.89% / high 94.53%`、第 2 阶 `rhoPath +0.1886`，但四路独立 `Explore`（`opus`）审计指出反应式禁令违背「水涨船高、不打补丁」的长期契约原则，在 `reopen-r4`（`v4`）中将 17 处反应式短语 100% 清零，改为 `hasHelp` 单一结构不变式。
- **`v4..v7`（2026-12-14 至 2026-12-15 被更完整的同构投影取代）**：
  - `v4` 误将 `help` 的命令名枚举作为独立分支放进 `params.anyOf` 诱发 `help` 探路，且 `maxDepth = 3` 截断了 `Ask` 的第四层 `options[]`（由 `v5` 修复）；
  - `v5` 在 `maxDepth = 0` 下剥离了 `minLength` 且未保留必填小结构体（由 `v6` 修复），同时 `isPlainOptionalString` 静默丢弃了 50 个顶层可选字符串字段（由 `v7` 修复至 `50 → 0` 缺失）；
  - `v7` 在 Dataset v8 高难度挑战集压测下暴露出 `depth > maxDepth` 时异构标量联合（如 `Calendar.nth.ordinal` 的 `integer | "last"`）坍缩为单分支 `integer`、一层可选标量叶子结构体（如 `Screen.capture.region`）被盲盒化以及 `Jobs` `guide` 跨工具依赖 `(see Schedules help)` 的残余缺陷，最终由 **`v8`** 的 `scalarUnion`、`smallLeafStruct` 与自包含契约彻底取代。
