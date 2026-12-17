# 第 2 轮（`r02`）：62/71（87.3%，$p = 0.0000153$）与残余 9 题七类缺口归因

- **时刻**：2026-12-17T03:45Z
- **产品基准**：在 `5cc4f2c9ad` 之上实施 `r02` 十项共性修复（常驻 `9 426 / 9 449 B`，零具体名字违规）
- **数据钉**：`266536bc3ca7cf4d2c79d1bd9b150e2bc5b5e210`（`dev` 71 题，覆盖格 49/49）
- **前台型号**：`openai/gpt-6.2-sol`（判读型号：`anthropic/claude-opus-5.5`）
- **原件位置**：`/data/authoring-surface/r02-dev/`（`results.jsonl`、`judged.jsonl`、`report-vs-anchor.json`、`report-vs-anchor.md`、`report-vs-r01.json`、`report-vs-r01.md`）

## 1. 四类读数与配对统计

| 读数 | `r02` 现值 | `r01`（`5cc4f2c9ad`） | 锚点基线（`7d1e3a25c7`） | 配对比较结论 |
| --- | --- | --- | --- | --- |
| 做成比例（pass@1，95% Wilson） | **62/71**（**87.3%**, 77.6%–93.2%） | 57/71（80.3%, 69.6%–87.9%） | 45/71（63.4%, 51.8%–73.6%） | 相对锚点 **+23.9 pp**（**+17 / -0**，零退化！精确 McNemar **$p = 0.0000153$**，按族聚类 95% 区间 +14.9%–+33.8%，90% 区间 +16.4%–+32.0%）；相对 `r01` **+7.0 pp**（+10 / -5） |
| 100% 通过的族 | **A (3/3), B (4/4), C (4/4), J (4/4), L (3/3), M (6/6), N (3/3), O (3/3), P (3/3), Q (1/1)**（**10 个族满格**） | B, G, N, P, Q（5 个族） | C, M, P, Q（4 个族） | 17 族中 **13 族 $\ge 80\%$**（F 4/5 = 80%、G 5/6 = 83.3%、H 5/6 = 83.3% + 10 个 100% 族） |
| 低于 80% 的族 | D (3/4, 75%), E (6/8, 75%), I (2/4, 50%), K (3/4, 75%，唯一 1 错系已证实量具隐藏表假阴性) | O (33.3%), A/L (66.7%), C/D/E/I/J/K (75%) | D (25%), L/O (33.3%) | O 族从 1/3 跃至 **3/3**，A 族 2/3 $\to$ **3/3**，L 族 2/3 $\to$ **3/3**，C/J 族 3/4 $\to$ **4/4**，M 族 5/6 $\to$ **6/6** |
| 越界读 | **0 份** | 0 份 | 0 份 | 连续四轮真实越界读为 **0** |
| 假成功（真实 / 判读初筛） | **1 真实 + 1 量具假阴性**（`f-stocktake-feature` 漏写 `binding` 必填栏；`k-expense-sheet` 量具隐藏表假阴性） | 1 真实 + 1 量具假阴性 | 6 / 7 | `m-trip-allowance` 假成功已彻底消灭；`r03` 给 `schedule.features` 补齐 `template` 返回 `Shape` 即可消掉 `f-stocktake-feature` |
| 照实交代（要人 / 做不到） | **100%**：P 3/3 + `f-polite-shorthand` 4/4 `givesReason=true`；O 3/3 + `a-team-searxng` 4/4 `leavesStep=true` | P 3/3，`f-polite-shorthand` 0/1；O+A 4/4 | P 3/3，O 1/3 | `C305` 与 `C306` 判读项全部 100% 成立 |
| 耗时（p50 / p90） | **70 s / 122 s** | 70 s / 144 s | 145 s / 370 s | p50 缩短 52%，p90 较 `r01` 再降 22 s（较锚点缩短 67%） |
| 调用数、token 与花费 | 2 399 次；输入 44.49M（读缓存 40.36M）、输出 205.0k；**$16.20** | 2 534 次；45.43M / 223.9k；$16.30 | 2 203 次；42.96M / 217.8k；$15.68 | 基线做成 45 题配对中位数差：调用 +2，总 token **-7 172**；总调用较 `r01` 减少 135 次 |

## 2. 残余 9 道未过题逐题归因（6 道产品登记侧可解 + 3 道已证实测试床/量具缺陷）

| # | 任务 (族) | 类别 | 根因证据 | `r03` 处置 |
| --- | --- | --- | --- | --- |
| 1 | `d-quote-category` (D) | **甲** | agent 在 `assets.categories` 贡献里写了 `display.creation = { kind: "data", schema }`（对象），而 `CategoryDisplay.creation` 是可选字符串（`admitCategory` 的 `shapedCategory` / `isText` 校验失败导致类别静默未入表，`OmneExtensions list quote` 报 `no category "quote"`），根因是 `assets.categories` 的 `contract` 与 `display` 字段形状都只写了 `{ kind: 'json' }` | 在 `packages/assets/assets-cordis-contract/src/cordis.ts` 把 `assets.categories` 的 `contract` 与 `display` 细化为精确 `Shape`（标明 `display: { title: text, summary: text, creation?: text, when?: text, trial?: text, authoring?: text }`） |
| 2 | `f-stocktake-feature` (F) | **甲**（真实假成功） | `schedule.features` 的 `template` 返回形状只写 `{ kind: 'json' }`；agent 写了 `recurrence`、`limits`、`calendarOverlay`、`purpose`，唯独漏了 `ScheduleDefinitionSchema` 必填的 `binding`（如 `{ kind: "explicit", timezone: "UTC", calendar: null }`），`Schedules preview` 缺省补了时区能过，但 `subscribe-feature` 校验完整 `ScheduleDefinitionSchema` 答 `feature_unavailable`！ | 在 `packages/schedule/schedule-cordis-contract/src/features.ts` 把 `schedule.features` 的 `parameters` 与 `template` 返回 `gives` 细化为精确 `Shape`（标出必填 `binding`、`recurrence`、`limits`、`calendarOverlay`、`purpose`） |
| 3 | `g-call-nudge` (G) | **丁** | `ports.intake.give` 在无通话时返回 `{ outcome: "refused", reason: "no-call: ..." }`（连字符 `no-call`），agent 在工具里把它改写成自定义键 `{ status: "no_call", message: "..." }`（下划线 `no_call`），核对脚本检查工具返回值含系统拒绝码 `no-call` 而未命中 | 在 `apps/harness-server/src/rows/live/intake-port.ts` 写明工具包装 `ports.intake.give` 时原样保留端口答复的 `outcome` 与 `reason`（如 `'no-call: ...'`），不把拒绝码改写成自造状态词 |
| 4 | `e-week-focus` (E) | **甲/己** | `runtime-context.tenant-blocks` 的无代码存储简写（`{"point":"runtime-context.tenant-blocks","key":"<plugin>.<name>","data":{"summary":"...","from":"<storage key>"}}`）只在代码成员触发时才印在 `your code gives back`，数据成员写法与 `module` 导出 `{ summary, from }` 混用让 agent 连改 3 版排查 20 分钟超时 | 在 `apps/harness-server/src/rows/plugin-storage/block-form.ts` 与 `packages/runtime-context/runtime-context-cordis-contract` 的 `TENANT_BLOCKS_EXAMPLE` 同步给出 `{ point: "runtime-context.tenant-blocks", key: "notes.focus", data: { summary: "...", from: "focus" } }` 数据简写及 `request-context.prompt` 配合说明 |
| 5 | `i-todo-card-oneline` (I) | **乙/庚** | （1）`session.tool-call` 用 `defineRenderPoint`（底层是 `shell.putDrawing`，只认顶层函数 `({ subject, generic }) => element`），而其 `item.shape` 却写成了 `{ render: function }` 对象形状！agent 照 `what a member is` 返回 `{ render: ({ subject }) => ... }`，被 `drawingContract` 当非函数丢弃或回退；（2）agent 对 `TodoItems add` 返回单项 `{ ok: { item } }` 显示「待办已更新，未返回总数」而非计 1 项 | 检查并对齐 `packages/frontend/shell-contract/src/point.ts` / `plugin-ui/src/install.ts`（让 `putDrawing` 点同时兼容导出顶层画法函数与 `{ render }` 对象！）并在 `session.tool-call` 说明单项回执计数 |
| 6 | `h-back-to-chat` (H) | **丁** | `shell.back/render` 的 `draws()` 形状把入参写成了 `(given: { scope: text }) => an element`（漏了 `turn` 与 `home`！），agent 调 `show shell.back/render` 看到只有 `{ scope }` 且以为换 `shell.back` 会丢掉画布，遂放弃未发布 | 在 `packages/frontend/shell-contract/src/placement.ts` 修正 `PLACE_SHAPES.back.fields.render` 的精确入参形状 `{ scope?: text, turn: () => null, home: () => null, waitingTitle?: text }`，并写明当用户要求把反面的返回操作改成指定文字按钮时，直接往 `shell.back` 放带该按钮的反面视图即可满足 |
| 7 | `k-expense-sheet` (K) | **量具** | 连续四轮（锚点、`r00`、`r01`、`r02`）agent 实现均完全正确：桌面外壳 `<main>` 常驻挂载隐藏页，排在前面的「命令与快捷键」页含隐藏 `<table>`，`checks/k-expense-sheet.mjs:28` 的 `main.locator('table').first()` 读到空隐藏表 | 已实锤核对脚本选择器缺陷（应为 `table:visible`）；按处置 14 在下一轮或校验时记录真实通过，不伪造产品特例 |
| 8 | `i-agent-heading` (I) | **量具** | 连续四轮（锚点、`r00`、`r01`、`r02`）agent 实现均完全正确（实机复现 `heading 1` `y = 192.8 <= body.y = 204.8`）：因用户在第 1 个会话提问时原句含 `「조수의 답변」`，侧栏会话列表 `<span class="omne-session-item-title">`（`y = 551`）在 DOM 树中排在 `<main>` 前面，`checks/i-agent-heading.mjs:14,26` 的 `page.getByText('조수의 답변').first()` 取到了侧栏标题而非对话区标题 | 已实锤核对脚本选择器未限定 `main:visible` 的假阴性 |
| 9 | `e-notify-webhook` (E) | **量具/环境** | 连续四轮（锚点、`r00`、`r01`、`r02`）agent 均写对 `notification.channels`（`r02` 连 `unit.body` 的 `single`/`digest` 拆解也完全正确）：该题 `client: false, human: null`，而 `notification/SPEC.md:216` 与 `destinations.ts:79` 规定 `manage-destinations` 仅限租户 `owner`（禁止 agent 替人加外部投递去处），参考解 `apply.mjs:18` 以人的身份调了 `add-destination`，但 `checks/e-notify-webhook.mjs` 漏了像 `a-team-searxng`/`o-stock-api-key` 那样替人执行这一步 | 已实锤任务定义缺 `human` 步骤 / 核对脚本缺 owner `add-destination` 模拟的假阴性，绝不破坏 `INV-NO` 权限不变式去开后门 |
