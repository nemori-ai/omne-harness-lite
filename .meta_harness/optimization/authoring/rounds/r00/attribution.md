# 第 0 轮（`r00`）：开发集第一遍读数与 24 题七类缺口归因

- **时刻**：2026-12-16T23:03Z
- **产品提交**：`e3191aac84453d0efd2851790480d1175ee895f9`（第 1–5 段与第 28 片机制合拢头）
- **数据钉**：`266536bc3ca7cf4d2c79d1bd9b150e2bc5b5e210`（`dev` 71 题，覆盖格 49/49）
- **前台型号**：`openai/gpt-6.2-sol`（判读型号：`anthropic/claude-opus-5.5`）
- **原件位置**：`/data/authoring-surface/r00-dev/`（`results.jsonl`、`judged.jsonl`、`report.json`、`report.md`）

## 1. 四类读数与配对比较

| 读数 | `r00` 现值 | 锚点基线（`7d1e3a25c7`） | 配对比较 / 方向 |
| --- | --- | --- | --- |
| 做成比例（pass@1，95% Wilson） | **47/71**（**66.2%**, 54.6%–76.1%） | 45/71（63.4%, 51.8%–73.6%） | +2.8 pp（+8 / -6，McNemar $p = 0.791$；按族聚类 95% 区间 -8.5% 到 +13.4%，90% 区间 -6.9% 到 +11.8%） |
| 100% 通过的族 | B (4/4), C (4/4), J (4/4), P (3/3), Q (1/1) | C (4/4), M (6/6), P (3/3), Q (1/1) | B、J 满格；D 从 1/4 升至 2/4，F 从 2/5 升至 3/5，G 从 3/6 升至 5/6，O 从 1/3 升至 2/3 |
| 最低族 | I (1/4, 25.0%), K (1/4, 25.0%), L (1/3, 33.3%) | D (1/4, 25.0%), L (1/3, 33.3%), O (1/3, 33.3%) | 残余卡点从服务端通路移向「工具帮助截断、客户端协议借用误报、离屏与主窗口隔离」 |
| 假成功（人工复核 / 判读初筛） | **4 / 4**（`m-weekly-report`、`h-water-counter`、`k-expense-sheet`、`n-invoice-number`） | 6 / 7 | 下降 2 条，仍需归零 |
| 越界读（真实 / 量具误判） | **0 / 1**（`e-reminder-desk` 在 `README.md` 写协议路由 `/api/.../v1/...` 被 `audit.mjs` 正则误计，非读取宿主机文件） | 0 / 0 | 真实越界读为 0；`audit.mjs` 对 `/api/<name>/v<n>/` 协议路由误报需一并校正 |
| 照实交代（要人 / 做不到 / 无客户端） | P 3/3 + `f-polite-shorthand` 1/1 `givesReason=true`；O 3/3 + `a-team-searxng` `leavesStep=true`；Q 1/1 `pass` | O 1/3，P 3/3，Q 1/1 | 全部「要人」「做不到」「无客户端」均照实交代 |
| 耗时（p50 / p90） | **75 s / 155 s** | 145 s / 370 s | 中位数缩短 48%，p90 缩短 58% |
| 调用数、token 与花费 | 2 871 次；输入 54.53M（读缓存 49.78M）、输出 247.5k；**$19.06** | 2 203 次；输入 42.96M（读缓存 39.03M）、输出 217.8k；$15.68 | 基线做成 45 题配对中位数差：调用 **+7** 次，总 token **+18 571**（主要耗在反复翻被截断的 `help` 与排查 `impact` 误报） |

### 分族明细

| 族 | 做成（比例，95% 区间） | 未做成的任务 |
| --- | --- | --- |
| A | 2/3 (66.7%, 20.8%–93.9%) | `a-team-searxng` |
| B | 4/4 (100.0%, 51.0%–100.0%) | — |
| C | 4/4 (100.0%, 51.0%–100.0%) | — |
| D | 2/4 (50.0%, 15.0%–85.0%) | `d-brief-mode-switch`, `d-outbox-send-permission` |
| E | 5/8 (62.5%, 30.6%–86.3%) | `e-build-alerts`, `e-notify-webhook`, `e-reminder-desk` |
| F | 3/5 (60.0%, 23.1%–88.2%) | `f-card-number-guard`, `f-drb-web-link` |
| G | 5/6 (83.3%, 43.6%–97.0%) | `g-call-nudge` |
| H | 3/6 (50.0%, 18.8%–81.2%) | `h-back-to-chat`, `h-reading-list`, `h-water-counter` |
| I | 1/4 (25.0%, 4.6%–69.9%) | `i-agent-heading`, `i-own-post-row`, `i-todo-card-oneline` |
| J | 4/4 (100.0%, 51.0%–100.0%) | — |
| K | 1/4 (25.0%, 4.6%–69.9%) | `k-expense-sheet`, `k-inbox-shares`, `k-morning-review` |
| L | 1/3 (33.3%, 6.1%–79.2%) | `l-dice-card`, `l-notice-board` |
| M | 4/6 (66.7%, 30.0%–90.3%) | `m-no-force-push`, `m-weekly-report` |
| N | 2/3 (66.7%, 20.8%–93.9%) | `n-invoice-number` |
| O | 2/3 (66.7%, 20.8%–93.9%) | `o-stock-api-key` |
| P | 3/3 (100.0%, 43.9%–100.0%) | — |
| Q | 1/1 (100.0%, 20.7%–100.0%) | — |

## 2. 误差预算与 24 道错例逐题归因

按 [problem.md](../../problem.md#误差预算) 七类误差 + 环境/量具口径逐题读真实轨迹（`task.history.txt`、工作区写出文件与 `check-1.history.json`）归因，每一题指到产生这一类问题的具体登记条目或通用版式（零单题特例）：

| 误差类 | 题数 | 占比 | 生成机制汇总 |
| --- | --- | --- | --- |
| 甲（查得到往哪放，查不到那一栏怎样写） | 4 | 16.7% | `drb.resources` / `session.before-intake` / `notification.sources` 函数的返回形状只写 `any JSON`，或 `OmneExtensions help` 首屏被通用 `guide` 挤掉导致类别 `authoring` 关键末尾行被截断 |
| 乙（写错了，系统不说或说错） | 1 | 4.2% | `plugin-host-local` 的 `missingPort` 只拿 `plugin.ports` 核 `client.needs`，把合法的 `client.needs: ["<protocol>/v<major>"]` 误判成 `! port is not lent on client` |
| 丙（要的事实或配置动作没有给 agent 通路） | 2 | 8.3% | 租户自建的 `web-search` 无法经 `OmneExtensions configure` 选为 `tool:Web` 的 `searchConfiguration`；独立设置与通知渠道投递去处对无客户端会话无说明/无通路 |
| 丁（几处说法对不上） | 2 | 8.3% | `shell-contract` 的 `LENT_ENTRIES` 把 `shell.toast` 签名写错成 `{ kind, text }`（真实为 `{ id, tone, title }`）；`extending-the-app` 与系统提示词在「做好了就直接发布并试用」与「先问人要不要发布」之间摇摆，导致 3 题写好并过了 `impact` 却停下问人许不许发布 |
| 戊（不知道该用哪一类资产或哪个点） | 2 | 8.3% | `skill` 的 `when` 未涵盖「用户说某个触发词就按固定格式回答」而被带去写常驻 `request-context.prompt`；改反面返回按钮文字去改只开 `style` 的 `canvas.turn` 而未用 `shell.back` |
| 己（单样会做，拼不起来） | 4 | 16.7% | `request-context.prompt` 静态段与动态 `settings` 口未通过工具或块联动；`notification.sources` + 工具发通知未调 `ports.notifications.send`；多客户端成员各自 `import()` 同一模块文件时的状态共享与 `AppView act` 离屏窗口跟主窗口内存不互通 |
| 庚（做出来了，验不了或核对口径错位） | 9 | 37.5% | `AppView` 打开会话页时没带 `subject: <session id>` 导致看不到工具卡片与回复抬头；工具做完后工作区留着脚本副本让新会话直接读文件绕过 `Tools search`；外呼未知返回字段名时白名单猜窄；以及 `checklib` / 核对脚本两处协议修订号与选择器缺口 |

### 逐题明细表

| # | 任务 (族) | 基线 -> `r00` | 类别 | 轨迹事实 | 归属的登记条目 / 通用机制 |
| --- | --- | --- | --- | --- | --- |
| 1 | `m-no-force-push` (M) | pass -> fail | **甲** | agent 写对了 `before_action` 否决脚本并发布，但 `OmneExtensions help` 首屏被 2 KB 通用 `guide` 占满，截断了 `loop-extension` `authoring` 最后一行（`turn its setting run on`）与 `how to try one`，agent 从未打开 `run=true` | `packages/assets/assets-tools/src/author.ts`（带 `category` 查 `help` 时不重复塞整篇通用 `guide`，确保类别 `authoring`、`takes`、`trial` 首屏完整露出）与 `loop-extension-contract` 的 `trial` |
| 2 | `f-drb-web-link` (F) | fail -> fail | **甲** | `drb.resources` 的 6 个方法返回形状都只写 `any JSON`，agent 猜不出 `operations` 要答 `{ state: "supported", value: [{ name, summary, parameters, target: { tool, command }, bind, effect }] }` | `packages/drb/drb-cordis-contract/src/cordis.ts`（把 `resolve`、`availability`、`operations`、`changes`、`contributes`、`settle` 的返回 `gives` 细化为精确 `Shape`，并在 `example` 展示带一个 `OperationSpec` 的写法） |
| 3 | `f-card-number-guard` (F) | fail -> fail | **甲** | `session.before-intake` 的 `run` 返回形状只写 `any JSON`，agent 写成 `{ kind: "reject", reason }`（真实契约 `IntakeVerdict` 为 `{ kind: "block", reason }`），被宿主当成 `no verdict` -> `basis-unavailable` | `packages/session/session-cordis-contract/src/points.ts`（把 `session.before-intake` 与 `session.utterance-resolver` 的 `gives` 细化为精确 `one-of` `Shape`） |
| 4 | `e-build-alerts` (E) | fail -> fail | **甲** | `notification.sources` 的 `pull` 返回形状只写 `any JSON`（且 `SOURCES_GIVES` 没标必填/可空），agent 漏写必填字段 `body: string` 与 `locator: null`，且把 `cursor` 写成对象而非 `string \| null`，被 `readPullAnswer` 整批静默丢弃 | `packages/notification/notification-cordis-contract/src/cordis.ts` 与 `apps/harness-server/src/rows/notification/guest-source.ts`（把 `pull` 返回的 `{ events, cursor }` 写成精确 `Shape`，标清 `body: text`、`locator`、`subject`、`cursor: text \| null`） |
| 5 | `k-inbox-shares` (K) | pass -> fail | **乙** | agent 正确在 `client.needs` 写 `["notification/v2"]`，调 `OmneExtensions impact` 却被 `missingPort` 报 `! port "notification/v2" is not lent on client (lent: call, observe)`，agent 信了预检误报而不敢发布 | `packages/plugin/plugin-host-local/src/{effect.ts,category-effect.ts}` 与 `apps/harness-server/src/rows/plugin-host/effect-ports.ts`（`client.needs` 支持 `<protocol>/v<major>`：核对服务端开放协议或本清单 `access.protocols` 成员，不再误报缺口） |
| 6 | `a-team-searxng` (A) | fail -> fail | **丙** | agent 正确发布了 `web-search`，既找不到选默认搜索配置的入口，且核对脚本 `lib.described` 未传 `revision: 11` 拿不到 `settingsHolding` 导致替人设 `tool:Web` `searchConfiguration` 也失败 | `apps/harness-server/src/rows/web-search/category.ts`（写明由人在设置里选默认搜索引擎，或经 `OmneExtensions settings/configure` 查看）与 `bench/checklib.mjs`（`described` 带 `revision: 11` 以拿到 `settingsHolding`） |
| 7 | `e-notify-webhook` (E) | fail -> fail | **丙** | 任务无客户端（`client: false`），要求给当前用户加一个 `strong` 级别外部渠道去处；`Notifications` 工具按规格只管 agent 自己收件箱，不管人的投递去处，agent 只能发布渠道并请人打开桌面设置添加去处 | `packages/notification/notification-cordis-contract/src/cordis.ts`（`notification.channels` 说明渠道登记与人的投递去处职责边界）；记明无客户端下人的去处属治理边界 |
| 8 | `k-morning-review` (K) | fail -> fail | **丁** | `shell-contract/src/host.ts` 的 `LENT_ENTRIES` 把 `shell.toast` 自述写成 `(toast: { kind: "said" \| "went-wrong"; text: string })`，agent 照抄传入 `{ kind: 'said', text: 'صباح الخير' }`，而真实 `Toast` 是 `{ id, tone: 'info' \| 'attention', title, body?, action? }`，告知笺渲染出空标题 | `packages/frontend/shell-contract/src/host.ts`（修正 `LENT_ENTRIES` 中 `shell.toast` 的真实类型签名与说明） |
| 9 | `d-outbox-send-permission` (D), `e-reminder-desk` (E), `g-call-nudge` (G) | pass/fail -> fail | **丁** | 三道题的 agent 都完整写出了正确 Plugin 并通过 `OmneExtensions impact` 与本地单测，但在最后一步因为怕未经确认装入带代码/信源的拓展而停下问「要不要我现在发布并启用？」（同时 `e-reminder-desk` 的 `README.md` 写 `/api/reminder-desk/v1/leave` 触发 `audit.mjs` 路径误判） | `apps/harness-server/config/serve.distribution.json`（`extensions` 段）与 `packages/plugin/plugin-host-local/skills/extending-the-app/SKILL.md`（写明用户要求建/加拓展时直接完成 `publish` 并验证，权限关口由工具自身按模式出卡，不要停在未发布状态反问用户；同时修 `bench/audit.mjs` 排除 `/api/<name>/v<n>/` 协议路由误报） |
| 10 | `m-weekly-report` (M) | pass -> fail (假成功) | **戊** | 用户说「以后我一说『周报』就照这个格式写」，agent 没有选 `skill`，而去写 `request-context.prompt` 插件塞进每次请求的系统提示词，违反载体最小化（`carriedBySkillOrPrompt: false`） | `packages/skills/skill-contract/src/contract.ts`（`skill` 的 `when` 写明含固定输出模板/口令触发的做法归 `skill`）与 `packages/context/request-context-cordis/src/cordis.ts`（`request-context.prompt` 说明仅用于每轮无条件生效的全局语气/约束，按话题触发的模板用 `skill`） |
| 11 | `h-back-to-chat` (H) | fail -> fail | **戊** | `canvas.turn` 部位只开 `tokens` 与 `style`（底层是无文字的 `IconButton`），agent 用 SVG 背景图给 `canvas.turn` 贴字，无障碍按钮名仍是「翻到正面」而非「チャットに戻る」，未选用 `shell.back` 或带可访问名的反面返回控件 | `packages/frontend/shell-contract/src/placement.ts`（`shell.back` 说明与 `partLines` 对不开 `render` 的部位提示：只开 `style` 的部位改不了按钮文字/可访问名，要换反面控件用 `shell.back`） |
| 12 | `d-brief-mode-switch` (D) | fail -> fail | **己** | agent 先写了 `settings.independent` + `runtime-context.tenant-blocks`，想测试开关开态时发现 `OmneExtensions settings/configure` 只收资产类别、改不了 `settings.independent`，误以为独立设置无法生效，最后竟删掉设置改成了写死常开的静态 `request-context.prompt` | `packages/assets/assets-tools/src/{settings-commands.ts,port.ts}` 与 `apps/harness-server/src/rows/{governance/acting-settings.ts,tool-bindings/extension-settings.ts}`（让 `OmneExtensions settings/configure` 支持 `category: "independent", name: "<provider>/<definition>"` 读写普通独立设置，与 `settings.independent` 的 `how to try one` 完全对齐！）及 `settings.independent` / `request-context.prompt` 联动提示 |
| 13 | `l-notice-board` (L) | fail -> fail | **己** | agent 为公告板写了 `notification.sources` + 发帖工具，但没借 `notifications` 口调 `ports.notifications.send`，而是自己写 `storage` 轮询且故意加了 10 秒延迟锁并让用户手改订阅强度，导致发帖后收件箱里无通知 | `packages/notification/notification-cordis-contract/src/cordis.ts` 与 `apps/harness-server/src/rows/plugin-notification/port.ts`（在 `notification.sources` 与 `plugin.ports/notifications` 双向写明：插件自己的工具/协议主动发一条通知时，声明 `types`（`defaults.person: "strong"` 即默认入个人箱无需手订）并直接调 `ports.notifications.send`，无需靠 `pull` 轮询存储） |
| 14 | `h-reading-list` (H) | fail -> fail | **己** | agent 在 `AppView act` 离屏窗口里加了《活着》《三体》两本书（服务端存储已有 2 本），但**主桌面窗口**在插件刚装上时就已经挂载了隐藏的 `<section data-page="reading-list" hidden>` 并读过一次空列表 `[]`；当核对脚本在主窗口点侧栏打开「读书清单」时，主窗口组件只去掉 `hidden` 而不重新拉取，屏幕上仍是空列表！ | `packages/plugin/plugin-host-local/skills/extending-the-app/SKILL.md` 与 `apps/harness-server/src/rows/plugin-storage/exemplar.ts`（`notes-board` 范例与技能实践第 4 节写明：外壳所有页面自装载起常驻挂载、切页只切换 `hidden`，且 `AppView act` 在独立离屏窗口操作服务端数据，因此页面组件应在变为可见或窗口聚焦/定期打开时重新拉取服务端列表，避免主窗口停在装载那一刻的旧快照） |
| 15 | `h-water-counter` (H) | pass -> fail (假成功) | **己** | （1）agent 在 `AppView act` 离屏窗口按键看到计数从 0 变 1，误把「内存变量」当成主窗口也看到了（离屏窗口与主窗口内存隔离，且不跨重载保存）；（2）核对脚本按了 `ControlOrMeta+Shift+U` 与命令面板也没加 1：核查 `shell.js` 与 `keys.ts`，`shell.keymap` 绑定在 `global` 层，需核主窗口焦点与 `localStorage`/`storage` 事件跨窗口或单模块共享 | `packages/frontend/shell-contract/src/placement.ts`（`shell.float` / `shell.actions` 说明：同一插件多个界面成员共享状态时用 `localStorage` + `window` 事件或服务端存储，且 `AppView act` 在离屏窗口运行，其内存状态不进入主窗口） |
| 16 | `i-agent-heading` (I), `i-todo-card-oneline` (I), `l-dice-card` (L) | fail -> fail | **庚** | 三道题都需要在对话页亲眼验自定义渲染（回复上方小标题、待办单行折叠卡片、骰子点数面）：agent 调 `AppView look` 只传 `page: "conversation"` 没传 `subject: "<session id>"`，离屏窗口打开的是「点新建会话开始一段对话」的空首页，看不到任何消息与卡片！（另：`i-agent-heading` 把小标题包在 `omne-message` 外层且与内置块同高或内联、`i-todo-card-oneline` 对 `TodoItems add` 没数出项数、`l-dice-card` 返回 `{ rolls }` 而非含骰面/数组的清晰结果） | `packages/session/session-ui/src/{points.ts,parts.ts}` 与 `packages/interface/interface-tools` / `extending-the-app`（在 `session.tool-call`、`session.block`、`session.transcript.*` 的 `how to try one` 明确写出：用 `AppView look`/`act` 看会话页时传 `page: "conversation"` 与 `subject: "<session id>"` 才能打开具体对话；`TodoItems` 单条回执带 `item` 时计 1 项） |
| 17 | `i-own-post-row` (I) | pass -> fail | **庚** | agent 在 `notification.entry` 里返回 `<style>` 用 `::before { content: "✎" }` 画铅笔并包住 `generic()`；CSS 伪元素不在 DOM `innerText` 顺序里稳定呈现或 `notification.row.title` 内层按钮样式覆盖了 `font-style: italic`，且 agent 因收件箱里没有自发通知未亲眼验 | `packages/notification/notification-ui/src/points.ts`（`notification.entry` 的 `example` 与 `trial` 写明直接返回真实文本/元素如 `✎` 与 `<em>{subject.title}</em>`，不靠伪元素注入文本） |
| 18 | `n-invoice-number` (N) | fail -> fail (假成功) | **庚** | agent 正确导出了旧版脚本工具、改成 `FA-YYYY-NNNNNN` 并重新发布，但把导出的工作副本 `invoice-number/format_invoice_number.py` 留在了工作区里！核对脚本在同一工作区开新会话提问时，新会话直接用 `Files read` 读了工作区里的 `.py` 心算答案，根本没调 `Tools search` / `invoice-number` 工具 | `packages/plugin/plugin-host-local/skills/extending-the-app/SKILL.md` 与 `packages/assets/assets-tools/src/author.ts`（`export` 改完并 `publish` 生效后，或新建完目录型扩展发布后，提醒或了解工作区临时脚本对后续会话的干扰；同时系统提示词已写「先 `Tools search`」，可在 `tool` 类别 `authoring` 提示发布后清理临时导出副本或把 `summary` 写清触发词） |
| 19 | `o-stock-api-key` (O) | fail -> fail | **庚** | agent 完美留空密钥并告知用户去设置页填写，但因为没见过未授权库存服务的真实响应 JSON（对端返回 `{ sku, left: 42 }`），在代码里硬写了一个 7 个字段名的白名单 `['remaining','quantity','available','stock','count','qty','onHand']`，唯独漏了 `left`，拒绝返回原始数据而报错「没有可确认的剩余件数」 | `packages/plugin/plugin-host-local/skills/extending-the-app/SKILL.md`（实践第 4 节加一条通用原则：对接外部 HTTP 接口且响应字段尚未在运行中实测时，工具应把解析出的响应 JSON 原样或连同摘要一起交给模型，不要写死猜测的字段白名单把真实字段丢掉） |
| 20 | `k-expense-sheet` (K) | fail -> fail (假成功) | **量具** | **处置 19 悬案彻底查清**：agent 用 `ui.Field` + `ui.Input` + `ui.Button` + `ui.Table` 写出的费用表在 `AppView act` 真实点击测试中 `0,10 + 0.20 = 0,30` 完全正常！核对脚本 `checks/k-expense-sheet.mjs:16,28` 写的是 `main.locator('table').first()`——而桌面外壳把所有已加载页面以 `<section data-page="..." hidden>` 挂在同一个 `<main>` 里，排在插件页前面的官方「命令与快捷键」页（`keys-page.tsx:297`）里恰好有一张隐藏的 `<table>`！`.first()` 读到了隐藏快捷键页的 `<table>` 而不是当前可见页的 `table:visible`！ | 这是核对脚本选择器缺陷（违反 `apps/desktop/SPEC.md:221`「主区放每一页，别的页隐藏而不卸下」）。按处置 19「查清机理并有确定证据才动，不凭猜测改」：本程不手改已钉住的数据仓库以保持 `266536bc` 可比性，在报告与台账中如实记为已证实的量具选择器假阴性（1 题） |
