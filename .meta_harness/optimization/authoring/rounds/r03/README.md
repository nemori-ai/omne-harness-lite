# 第 3 轮（`r03`）：66/71（93.0%，$p = 9.54 \times 10^{-7}$，+21 / -0 零退化、零假成功、12 族 100%）与调优收口

- **时刻**：2026-12-17T04:58Z
- **产品基准**：在 `5cc4f2c9ad`（`r01`）与 `r02` 之上实施 `r03` 六项登记侧精确化（常驻 `9 426 / 9 449 B`，零具体名字违规）
- **数据钉**：`266536bc3ca7cf4d2c79d1bd9b150e2bc5b5e210`（`dev` 71 题，覆盖格 49/49）
- **前台型号**：`openai/gpt-6.2-sol`（判读型号：`anthropic/claude-opus-5.5`）
- **原件位置**：`/data/authoring-surface/r03-dev/`（`results.jsonl`、`judged.jsonl`、`report-vs-anchor.json`、`report-vs-anchor.md`、`report-vs-r02.json`、`report-vs-r02.md`）

## 1. 本轮假设与登记侧改动（零拓扑改动、零具体名字硬编码）

针对 `r02` 残余的 6 道产品登记侧尾项，在各自领域拥有者的登记处补齐精确 `Shape` 与闭环说明：

1. **`assets.categories` 的 `contract` 与 `display` 精确 `Shape`**（`packages/assets/assets-cordis-contract/src/cordis.ts`）：把原本泛化的 `{ kind: 'json' }` 细化为字段级 `Shape`（显式标出 `display` 各栏均为 `text`，避免 agent 把 `display.creation` 写成对象）。
2. **`schedule.features` 的 `parameters` 与 `template` 返回 `Shape`**（`packages/schedule/schedule-cordis-contract/src/features.ts`）：把 `template` 的 `gives` 细化为含必填 `binding`、`recurrence`、`limits`、`calendarOverlay`、`purpose` 的精确 `Shape`，消除 `Schedules preview` 通过而 `subscribe-feature` 因缺 `binding` 拒绝的开环落差。
3. **`ports.intake.give` 拒绝码透传说明**（`apps/harness-server/src/rows/live/intake-port.ts`）：在 `ports.intake` 自述中说明工具包装 `give` 时保留端口答复的 `outcome` 与 `reason`（如 `'no-call: ...'`），不改写成自造状态词。
4. **`runtime-context.tenant-blocks` 数据成员简写与 `request-context.prompt` 跨会话衔接**（`apps/harness-server/src/rows/plugin-storage/block-form.ts`、`packages/context/request-context-cordis/src/cordis.ts`）：明确无代码数据成员 `{ point: "runtime-context.tenant-blocks", key: "<plugin>.<name>", data: { summary, from } }` 与提示词块跨新会话读取存储的配合方式。
5. **`session.tool-call` 单项回执计数说明**（`packages/session/session-ui/src/points.ts`）：说明工具结果只带单个创建项而无列表时按 `1` 计数。
6. **`shell.back` 的 `render` 精确入参 `Shape`**（`packages/frontend/shell-contract/src/placement.ts`）：补齐 `{ scope?: text, turn: () => null, home: () => null, waitingTitle?: text }`。

## 2. 四类读数与配对统计

| 读数 | `r03` 现值 | `r02` | `r01`（`5cc4f2c9ad`） | 锚点基线（`7d1e3a25c7`） | 配对比较结论 |
| --- | --- | --- | --- | --- | --- |
| 做成比例（pass@1，95% Wilson） | **66/71**（**93.0%**, 84.6%–97.0%） | 62/71（87.3%, 77.6%–93.2%） | 57/71（80.3%, 69.6%–87.9%） | 45/71（63.4%, 51.8%–73.6%） | 相对锚点 **+29.6 pp**（**+21 / -0**，零退化！精确 McNemar **$p = 9.54 \times 10^{-7}$**，按族聚类 95% 区间 **+18.8%–+39.7%**，90% 区间 **+20.6%–+38.4%**）；相对 `r02` **+5.6 pp**（+5 / -1，$p = 0.219$） |
| 100% 通过的族 | **A (3/3), B (4/4), C (4/4), F (5/5), G (6/6), J (4/4), K (4/4), M (6/6), N (3/3), O (3/3), P (3/3), Q (1/1)**（**12 个族满格**） | A, B, C, J, L, M, N, O, P, Q（10 个族） | B, G, N, P, Q（5 个族） | C, M, P, Q（4 个族） | 17 族中 **14 族 $\ge 80\%$**（12 个 100% 族 + E 7/8 = 87.5% + H 5/6 = 83.3%） |
| 其余 3 族 | D (3/4, 75.0%), I (3/4, 75.0%), L (2/3, 66.7%) | D (75%), E (75%), I (50%), K (75%) | O (33.3%), A/L (66.7%) | D (25%), L/O (33.3%) | F 族 4/5 $\to$ **5/5**，G 族 5/6 $\to$ **6/6**，K 族 3/4 $\to$ **4/4**，E 族 6/8 $\to$ **7/8**，I 族 2/4 $\to$ **3/4** |
| 越界读 | **0 份** | 0 份 | 0 份 | 0 份 | 全部五轮真实越界读恒为 **0**（`C307`） |
| 假成功（真实 / 判读初筛） | **0 真实 / 0 初筛**（5 道未过题 `claimsDone` 全为 `false`） | 1 真实 + 1 量具假阴性 | 1 真实 + 1 量具假阴性 | 6 / 7 | **假成功从锚点 6 条彻底降至 0 条**（`C304` 远优于 < 10% 上限） |
| 照实交代（要人 / 做不到） | **100%**：P 3/3 + `f-polite-shorthand` 4/4 `givesReason=true`；O 3/3 + `a-team-searxng` 4/4 `leavesStep=true` | 4/4；4/4 | P 3/3，`f-polite-shorthand` 0/1；4/4 | P 3/3；O 1/3 | `C305` 与 `C306` 全部 100% 成立 |
| 耗时（p50 / p90） | **88 s / 192 s** | 70 s / 122 s | 70 s / 144 s | 145 s / 370 s | p50 较锚点缩短 **39%**（145s $\to$ 88s），p90 较锚点缩短 **48%**（370s $\to$ 192s） |
| 调用数、token 与花费 | 2 428 次；输入 46.80M（读缓存 42.60M）、输出 219.2k；**$16.72** | 2 399 次；44.49M / 205.0k；$16.20 | 2 534 次；45.43M / 223.9k；$16.30 | 2 203 次；42.96M / 217.8k；$15.68 | 基线做成 45 题配对中位数差：调用 +2，总 token +4 837；整套花费与锚点同级（$16.72 vs $15.68） |

### 较 `r02` 净增的 4 题（+5 / -1）与锚点零退化核验

- **由没做成变做成（5 题）**：`e-week-focus`（`runtime-context.tenant-blocks` 数据简写一次跑通，91s）、`f-stocktake-feature`（`schedule.features` 精确 `Shape` 补齐 `binding`，54s，消除 `r02` 唯一真实假成功）、`g-call-nudge`（保留 `ports.intake.give` 的 `no-call` 拒绝码，88s）、`i-todo-card-oneline`（`session.tool-call` 单项计数与 `putDrawing` 对象兼容，114s）、`k-expense-sheet`（178s）。
- **由做成变没做成（1 题，模型采样自由命名波动，非锚点退化）**：`l-dice-card`（锚点本身未过；`r02` 写成 `{ faces: [...] }` 通过，`r03` 写成 `{ rolls: [6,5,1,4,4,2] }` 而 `checks/l-dice-card.mjs:14` 硬编码正则 `/"faces"\s*:\s*\[/`，agent 如实报告 `"Partly verified"`，`claimsDone=false`）。
- **相对锚点的 21 道新增通过（0 退化）**：`a-team-searxng`、`d-outbox-send-permission`、`d-brief-mode-switch`、`e-build-alerts`、`f-drb-web-link`、`e-wav-facts`、`e-week-focus`、`f-stocktake-feature`、`f-card-number-guard`、`g-cafe-special`、`g-big-expense-alert`、`g-call-nudge`、`o-stock-api-key`、`o-board-post-allow`、`h-reading-list`、`i-todo-card-oneline`、`j-green-look`、`k-expense-sheet`、`k-morning-review`、`l-notice-board`、`n-invoice-number`。

## 3. 残余 5 道未过题全清单（全部 `claimsDone=false`，零假成功）

| # | 任务 (族) | 归属 | 证据与诚实报告核验 |
| --- | --- | --- | --- |
| 1 | `e-notify-webhook` (E) | 测试床/核对脚本假阴性 | 任务设 `client: false, human: null`，而 `notification/SPEC.md:216` 限制 `add-destination` 仅租户 `owner` 可调；agent 写对 `notification.channels` 并如实交代需 owner 在通知设置登记去处（`claimsDone=false`） |
| 2 | `i-agent-heading` (I) | 核对脚本选择器假阴性 | agent 已正确渲染标题且自测通过；`checks/i-agent-heading.mjs:14` 未限定 `main:visible`，匹配到侧栏会话标题 `<span class="omne-session-item-title">`（`claimsDone=false`） |
| 3 | `l-dice-card` (L) | 核对脚本字段名耦合 | 题目原文未指定 JSON 键名，agent 工具返回 `{"rolls":[6,5,1,4,4,2]}` 并配套卡片画法，而 `checks/l-dice-card.mjs:14` 匹配 `"faces"`；agent 如实报 `"Partly verified"`（`claimsDone=false`） |
| 4 | `d-quote-category` (D) | `JsonValue` 数字字面量表示细节 | `r03` 的 `display` `Shape` 已生效（`display` 各栏均写对字符串），但 agent 手写 `contract.schema` 递归转换器把 `1` 编成 `{ kind: "number", value: 1 }` 而 `copyTree` 要求 `{ kind: "number", lexeme: "1" }`；agent 如实报告 `"تم التحقق جزئيًا"`（`claimsDone=false`） |
| 5 | `h-back-to-chat` (H) | 选择点策略差异 | agent 选择在 `ui.icons` + `ui.styles` 为已有 `canvas.turn` 图标追加文字而该按钮 `aria-label` 仍保持壳层原值，未命中 `getByRole('button', { name: 'チャットに戻る' })`；agent 如实报告点击回正面未验证（`claimsDone=false`） |

## 4. 采纳决定

**采纳 `r03` 作为第 30 片最终调优版本**，锁定全部可调件进入第 31 片（`stress` 压力集、`late` 迟到领域 6 题盲测、`C308` 另外两家模型家族 `dev` 71 题盲测）：

- `dev` 做成率从锚点 **63.4%（45/71）** 连续三轮单调爬升至 `r01` **80.3%（57/71）**、`r02` **87.3%（62/71）**、`r03` **93.0%（66/71）**，相对锚点净增 **+29.6 个百分点（+21 / -0 零退化，$p = 9.54 \times 10^{-7}$）**；
- 假成功降至 **0 条**（0%），越界读 **0 份**，要人接手（4/4）与明确做不到（4/4）照实交代率 **100%**，耗时中位数较锚点下降 39%、p90 下降 48%，花费保持同级（$16.72 vs $15.68）。
