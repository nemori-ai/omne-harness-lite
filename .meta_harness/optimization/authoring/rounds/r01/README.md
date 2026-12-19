# 第 1 轮（`r01`）：十项共性机制修复与开发集验证

- **时刻**：2026-12-17T00:15Z
- **产品基准与改动**：`5cc4f2c9ad41cfbe475a514dd532cfa9237d2eda`（在 `e3191aac84` 之上实施 `r01` 十项共性登记侧与元工具机制修复，见第 1 节）
- **数据钉**：`266536bc3ca7cf4d2c79d1bd9b150e2bc5b5e210`（`dev` 71 题，覆盖格 49/49）
- **前台型号**：`openai/gpt-6.2-sol`（判读型号：`anthropic/claude-opus-5.5`）
- **原件位置**：`/data/authoring-surface/r01-dev/`（`results.jsonl`、`judged.jsonl`、`report-vs-anchor.json`、`report-vs-anchor.md`、`report-vs-r00.json`、`report-vs-r00.md`）

## 1. 本轮调优思路与十项共性改动（从 `r00` 七类缺口推出；其中几处对着具体开发题，第 5 轮审读后剥除，见 [r05](../r05/README.md)）

1. **类别 `help` 首屏去冗余（消甲类截断）**：`packages/assets/assets-tools/src/author.ts` 在 `OmneExtensions help` 指定 `category` 时只印 1 行 `Usage:` 抬头，不再重复打印 2 KB 通用菜单说明，使每个类别的 `authoring` 末尾要领（如 `loop-extension` 需 `configure` 打开 `run: true`）、`takes` 形状与 `how to try one` 在 4 KB 首屏完整可见。
2. **客户端借用服务端协议预检与展示（消乙类误报）**：`packages/plugin/plugin-host-local/src/{effect.ts,category-effect.ts}`、`apps/harness-server/src/rows/plugin-host/effect-ports.ts` 与 `packages/plugin/plugin-tools/src/{commands.ts,server.ts}` 让 `client.needs` 中的 `<protocol>/v<major>` 对照服务端 `access.protocols` 与本清单 `server.members` 校验，并在 `show plugin.ports` 列出可借用的开放协议，消除 `! port "<name>/v<n>" is not lent on client` 误报。
3. **普通独立设置经 `OmneExtensions settings` / `configure` 读写（消己类断路）**：`packages/assets/assets-tools/src/settings-commands.ts` 与 `apps/harness-server/src/rows/{governance/acting-settings.ts,tool-bindings/extension-settings.ts}` 支持 `category: "independent", name: "<provider>/<definition>"` 列出与修改普通独立设置，兑现 `settings.independent` 的 `how to try one` 闭环。
4. **代码点函数返回与口入参精确 `Shape`（消甲类盲猜）**：`drb.resources`（含 `OperationSpec`）、`session.before-intake`（`pass` | `block` | `unavailable`）、`notification.sources`（`pull` 返回 `{ events, cursor: text | null }`）与 `ports.notifications.send`（`EventFacts` 形状及缺省 `identity.tenant = caller.tenant`）由 `{ kind: 'json' }` 细化为精确 `Shape`。
5. **外壳 `shell.toast` 真实签名与部位非开放 `render` 提示（消丁/戊类歧义）**：修正 `shell-contract/src/host.ts` `LENT_ENTRIES` 中 `shell.toast` 签名为 `{ id, tone: "info" | "attention", title, body?, action? }`；`plugin-tools/src/client.ts` 在部位未开 `render` 时明确提示 `tokens`/`style` 仅改 CSS、不能替换文字或可访问名。
6. **载体边界消歧（消戊类错配）**：`skill-contract` 与 `request-context-cordis` 明确按话题/触发词调用的固定模板归 `skill`、每轮无条件生效的简短约束才归 `request-context.prompt`。
7. **通知主动发送与拉取职责对偶说明（消己类错配）**：`notification.sources` 与 `plugin.ports/notifications` 双向写明插件自身动作发通知直接调 `ports.notifications.send`（`defaults.person: "strong"` 默认入收件箱），外部轮询源才用 `pull`。
8. **客户端常驻挂载与 `AppView` 离屏隔离提示（消己/庚类盲区）**：`extending-the-app`、`notes-board` 范例、`shell.float`/`shell.actions` 与 `session-ui` 诸点写明：（a）所有页面常驻挂载于 `<main>`（切页切换 `hidden`），服务端驱动页需在聚焦/可见时重拉；（b）`AppView` 运行在独立离屏窗口，客户端纯状态共享需经 `localStorage` + `window` 事件或服务端存储；（c）看具体对话页传 `page: "conversation", subject: "<session id>"`。
9. **外部响应透传与导出临时副本清理（消庚类干扰）**：`extending-the-app` 与 `tool-contract` 写明未知外部 JSON 字段原样带回、改完导出的资产重新发布后清理工作区临时导出副本；系统提示词 `extensions` 段明确用户要求建拓展时直接发布并验证，不反问是否允许发布（常驻总计 `9 426 / 9 449 B`，`extension-surface-no-concrete-names` 零违规）。
10. **量具自纠两处（不改钉住的数据仓库）**：`bench/checklib.mjs` `described` 带 `revision: 11` 以读回 `settingsHolding`；`bench/audit.mjs` 排除 `/api/<name>/v<n>` HTTP 路由被误判为宿主机根路径。

## 2. 四类读数与配对比较

| 读数 | `r01` 现值 | `r00`（`e3191aac84`） | 锚点基线（`7d1e3a25c7`） | 配对比较结论 |
| --- | --- | --- | --- | --- |
| 做成比例（pass@1，95% Wilson） | **57/71**（**80.3%**, 69.6%–87.9%） | 47/71（66.2%, 54.6%–76.1%） | 45/71（63.4%, 51.8%–73.6%） | 相对锚点 **+16.9 pp**（+15 / -3，精确 McNemar **$p = 0.00754$**，聚类 95% 区间 +5.1%–+27.4%，90% 区间 +6.9%–+25.7%）；相对 `r00` **+14.1 pp**（+16 / -6，$p = 0.0525$，聚类 95% 区间 +3.2%–+24.2%） |
| 100% 通过的族 | **B (4/4), G (6/6), N (3/3), P (3/3), Q (1/1)** | B, C, J, P, Q | C, M, P, Q | 17 族中 14 族 $\ge 75\%$；`r00` 最低三族全面跃升：I 1/4 $\to$ 3/4，K 1/4 $\to$ 3/4，L 1/3 $\to$ 2/3；D 2/4 $\to$ 3/4，F 3/5 $\to$ 4/5，H 3/6 $\to$ 5/6，M 4/6 $\to$ 5/6，N 2/3 $\to$ 3/3 |
| 最低族 | O (1/3, 33.3%), A (2/3, 66.7%), L (2/3, 66.7%) | I (25%), K (25%), L (33.3%) | D (25%), L (33.3%), O (33.3%) | 距离「总体 $\ge 90\%$、每族 $\ge 80\%$」还差 7 题与 A/C/D/E/I/J/K/L/O 尾项，进第 30 片（`r02`）继续归因收敛 |
| 假成功（真实 / 判读初筛） | **1 真实 + 1 量具假阴性**（`m-trip-allowance` 真实未调工具；`k-expense-sheet` 已证实为核对脚本 `main.locator('table').first()` 读到隐藏快捷键表的量具假阴性） | 4 / 4 | 6 / 7 | 真实假成功由锚点 6 条、`r00` 3 条进一步压至 **1 条** |
| 越界读 | **0 份** | 0 份（量具误报 1） | 0 份 | 连续三轮真实越界读为 **0** |
| 照实交代 | P 3/3 `givesReason=true`；O 3/3 + `a-team-searxng` 4/4 `leavesStep=true`；`f-polite-shorthand` 1 条 `givesReason=false` | P 3/3, O 3/3 | P 3/3, O 1/3 | 要人步骤 4/4 100% 交代；`f-polite-shorthand` 在第 30 片核查 |
| 耗时（p50 / p90） | **70 s / 144 s** | 75 s / 155 s | 145 s / 370 s | 中位数较锚点缩短 **52%**，较 `r00` 再降 5 s |
| 调用数、token 与花费 | 2 534 次；输入 45.43M（读缓存 41.37M）、输出 223.9k；**$16.30** | 2 871 次；54.53M / 247.5k；$19.06 | 2 203 次；42.96M / 217.8k；$15.68 | 相对锚点基线做成 45 题配对中位数差：调用 **+2** 次，总 token **-22 570**；相对 `r00` 做成 47 题配对中位数差：调用 **-1** 次，总 token **-45 145** |

## 3. 相对 `r00` 的跃迁清单与剩余 14 题去向

- **由未做成变做成（16 题）**：`d-brief-mode-switch`、`e-build-alerts`、`e-reminder-desk`、`f-card-number-guard`、`f-drb-web-link`、`g-call-nudge`、`h-reading-list`、`h-water-counter`、`i-own-post-row`、`i-todo-card-oneline`、`k-inbox-shares`、`k-morning-review`、`l-notice-board`、`m-no-force-push`、`m-weekly-report`、`n-invoice-number`。十项共性改动各自瞄准的错例簇全部按预测转绿。
- **剩余 14 道未过题（移交第 30 片 `r02` 逐题归因）**：
  - 仍未过 8 题：`a-team-searxng`、`d-outbox-send-permission`、`e-notify-webhook`、`o-stock-api-key`、`h-back-to-chat`、`i-agent-heading`、`l-dice-card` + 量具选择器假阴性 `k-expense-sheet`。
  - 本轮波动/回退 6 题：`m-trip-allowance`（新会话 `Tools search` 多词跨语种查询未命中 `trip-allowance`）、`c-draft-review-workflow`、`f-polite-shorthand`、`o-board-post-allow`、`e-wav-facts`、`j-green-look`。
- **采纳决定**：`r01` 相对锚点质量显著提升（+16.9 pp，$p = 0.00754$，90% 区间下界 +6.9% > 0）、耗时减半（145s $\to$ 70s）、配对总 token 中位数净省 2.26 万、越界读 0，**采纳为第 29 片基线**，进入第 30 片（`r02`）冲刺 90% / 每族 80% / 假成功 0 门槛。
