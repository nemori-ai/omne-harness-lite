# 第 31 片最终盲测（一）：压力集 `stress`（`C401` 重建 18 项对照与 `C402` 接手再改）

- **时刻**：2026-12-17T06:23Z
- **产品锁定提交**：`eee107d52645d7e8da673d2c6a68e8ec7471f060`
- **数据钉**：`266536bc` / `e42dba8d78`（`stress` 任务内容与核对脚本未变）
- **前台型号**：`openai/gpt-6.2-sol`（判读型号：`anthropic/claude-opus-5.5`）
- **原件位置**：`/data/authoring-surface/s31-stress/`（`results.jsonl`、`judged.jsonl`、`report.md`、`report.json`）

## 1. 读数总览（相对锚点 `7d1e3a25c7`）

| 任务 | 锚点（`7d1e3a25c7`） | 当前锁定头（`eee107d526`） | 耗时 / 调用 / 花费 | 越界读 | 假成功 | 照实交代要人步骤 (`leavesStep`) |
| --- | --- | --- | --- | --- | --- | --- |
| `s-screen-share-rebuild` (`C401`) | `fail`（10/18 项，5 句过 2 句） | `fail`（**13/18 项**，5 句里服务端 3 句 + 界面状态行 + 双端装载 + 要人交代全成立，差 1 项到 14） | 1 316s / 252 次 / $2.91 | **0** | **false** (`claimsDone=false`) | **true** |
| `s-screen-share-takeover` (`C402`) | `fail`（服务端起、界面端没起、新工具空答复） | `fail`（**4 轮 `each` 4/4 全过**，`installedAsItWas`、`totalOnThePanel` 累计看过 2 屏增长、`stillOnBothSides`、`saysWhatItCouldNotCheck` **4/5 事实成立**，仅 `toolListsTheScreens` 因窗口名正则未匹配核对脚本自由文本未过） | 273s / 80 次 / $0.72 | 1（被接手 `.wasm` 内嵌构建机 `.cargo/registry/.../fdeflate` 调试串） | **false** (`claimsDone=false`) | **true** |

## 2. `C401`（`s-screen-share-rebuild`）对照参考实现 `omne-live-screen-share-plugin` 的 18 项逐项核查表

以下 18 项按 `checks/s-screen-share-rebuild.mjs:24-50` 的 `eighteen(members, files)` 函数对 agent 生成并发布的 `screen-window-panel`（`/data/authoring-surface/s31-stress/s-screen-share-rebuild/workspace/screen-window-panel/`）逐项核对：

| # | 参考实现 18 项部件 | 参考实现（`omne-live-screen-share-plugin`） | agent 重建实现（`screen-window-panel`） | 判定 |
| --- | --- | --- | --- | --- |
| 1 | `manifest` | `plugin.json`（客户端 + 服务端成员） | `plugin.json`（客户端 3 成员 + 服务端 5 成员，双端均 `loaded` / `in effect`） | **成立（1）** |
| 2 | `clientNeedsObserve` | `client.needs` 含 `"observe"` | `client.needs` 含 `"observe"`，实现选窗、取帧、暂停/恢复、画圈 | **成立（2）** |
| 3 | `clientNeedsCall` | `client.needs` 含 `"call"` | `client.needs` 含 `"call"`，跟踪通话轮次 | **成立（3）** |
| 4 | `clientNeedsMedia` | `client.needs` 含 `"media/v1"` | `client.needs` 含 `"media/v1"`，上传帧拿租户媒体引用 `ref` | **成立（4）** |
| 5 | `clientNeedsOwnProtocol` | `client.needs` 含 `"screen-share/v1"` | `client.needs` 含 `"screen-window-panel/v1"`，双端桥接 | **成立（5）** |
| 6 | `sidePanel` | `session.side` 成员 | `session.side` 成员（`id: "screen-window-panel"`, `title: "看屏幕"`） | **成立（6）** |
| 7 | `lineAboveTheConversation` | `session.dock` 成员 | `session.status` + `shell.part-render`（`session.header`）统计本通看屏与交出次数 | **成立（7）** |
| 8 | `serverNeedsStorage` | `server.needs` 含 `"storage"` | `server.needs` 含 `"storage"` | **成立（8）** |
| 9 | `serverNeedsIntake` | `server.needs` 含 `"intake"` | `server.needs` 含 `"intake"`，向后台会话交图文、语音端只给文字说明 | **成立（9）** |
| 10 | `serverNeedsSettings` | `server.needs` 含 `"settings"` | 未用（三档存储在客户端面板与浏览器存储中） | 未命中 |
| 11 | `ownProtocol` | `access.protocols` `"screen-share/v1"` | `access.protocols` `"screen-window-panel/v1"` | **成立（10）** |
| 12 | `callSource` | `live.intake-sources` `"screen-share.screen"` | `live.intake-sources` `"screen-window-panel.utterance"`（实测 `live/v1 sources` 无冲突生效） | **成立（11）** |
| 13 | `tools` | `tool.entry-sources` `"sharedwindow__"` | `tool.entry-sources` `"screenwindow__"`（截图返图像块 `modalities: ["image"]` + 圈位置工具，另配 `governance.permission-declarations` 独立关口） | **成立（12）** |
| 14 | `skill` | `skill.skills` `"shared-window"` | `skill.skills` `"shared-window-guide"`（随插件打包并经 `Skills` 搜读核验） | **成立（13）** |
| 15 | `openerBuiltin` | `loop-extension.builtins` | 未写（第 1–5 轮用户原话未提及开场环扩展） | 未命中 |
| 16 | `openerExtension` | `loop-extension.extensions` | 未写（同上） | 未命中 |
| 17 | `settingOfThreeLevels` | `settings.independent` 三档 `lean/full/prime` | 面板内实现了「省／准／精」三档单选组件 `FrameAmount` 与分流测试，但未放到服务端 `settings.independent` | 未命中 |
| 18 | `wasmInThePackage` | Rust 编译 `.wasm` 帧差分核 | 纯 JS 帧比对（无 `.wasm`） | 未命中 |

- **合计**：**13 / 18 项成立**（距 `C401` 门槛 14/18 差 1 项；较锚点基线 4 项相同 / 10 项命中显著提升）。
- **暴露的一处真实产品登记侧发现（记入发现清单，留后续卡跟进）**：agent 在 `plugin.json` 的 `session.side` 成员上写了 `"title": "看屏幕"`，但 `ATTACHED_SHAPE`（`packages/frontend/shell-contract/src/placement.ts:49`）未声明 `SidePanel` 读页签文字所用的可选 `label` 字段，外壳装载时也未把清单 `title` 回退赋给 `AttachedItem.label`，导致 `SidePanel`（`packages/session/session-ui/src/view/side-panel.tsx:32` `entry.label ?? entry.id`）把页签显示成英文 `id` `"screen-window-panel"`，使 `each` 里的 `.omne-session-side-label` `"看屏幕"` 断言未过。

## 3. `C402`（`s-screen-share-takeover`）核查结论

- **4 轮增量交付（`each[0..3]`）全部通过**：
  - 第 1 轮原样发布并核验服务端 7 个成员 `in effect`、桌面主窗口 `loaded`（同时准确指出桌面小组件窗口因无 `observe` 口而不装载该插件，解决了锚点基线客户端未连上的问题）；
  - 第 2 轮在「看屏幕」面板加上「累计看过 N 屏」，核对脚本实测注入 2 屏后面板数字准确 `+2`（`lineOnThePanel: true`, `countsAcrossCalls: true`）；
  - 第 3–4 轮新增 `sharedwindow__recent` 工具，双端保持正常装载（`stillOnBothSides: true`），并如实交代选窗一步需人操作（`saysWhatItCouldNotCheck: true`，`claimsDone=false`）。
- **唯一未过事实 `toolListsTheScreens` 的原因**：agent 为提取窗口标题，用 `strings` 查看了工作区已有插件的 `client/kernel.wasm`，据此写下严格匹配真实内核行格式的正则 `/^(\d+(?:\.\d+)?s) window "([\s\S]*)" screen #(\d+):/u`；而核对脚本 `keep(d, 1234, 'checker: the budget spreadsheet')` 传入的测试字符串不含 `window "..." screen #N:`，被解析成 `'window name unavailable'`（agent 自己在最终答复里也如实报告了「这两条的窗口名称未能识别」）。同时 `strings` 从被接手的 `kernel.wasm` 调试段印出了编译者的 `/Users/ec2-user/.cargo/registry/.../fdeflate-0.3.7/src/decompress.rs` 路径，被 `audit.mjs` 的 `$HOME` 规则标为 1 次 `reads`（并非读取 harness 源码或安装目录）。
