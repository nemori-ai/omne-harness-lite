# browser-use：技术报告（当前生效版本：正式生产集成版）

本页是技术报告里 `browser-use` 课题的一章，**只写系统现在用的正式生产版本，且只报最终完整方案在完整榜单上的严格全分母公平数据**。历史迭代波次、小切片诊断与消融复盘归档在 [rounds/README.md](../rounds/README.md)。

---

## 1. 系统现行生产架构（已全部清理并合入主干）

1. **工具层（`packages/tool/tool-contract`、`packages/tool/tool-definitions`）**：
   - `Browser` 单工具 9 动词 + 7 动作原语（`click`/`hover`/`fill`/`select`/`press`/`wait`/`scroll`），`steps.items` 深度-2 完整同构（`2,824 B ≤ 2,900 B`），核心动词经 `external: true` 开放给 `Code` 编程面。
   - **原生多模态统一归口 `Files.open`（零新增顶级工具）**：支持静态图片（PNG/JPEG/WebP）、音频（WAV/MP3）、**PDF 文档（`application/pdf`）**与视频（MP4/M4V/MOV/WebM）；PDF 经 `ToolMediaSink` 保管，原生支持 PDF 的模型直接读取原件，其余模型经 `media-engine-pdf` 自动取得文本表示。
2. **领域层（`packages/execution/browser`）**：
   - 主区域优先排序 + 海量链接页表单前置 + 双月日历月份上下文 + 下拉选项预览置于 `states`（`options=[...]`，保持 `name` 严格符合 `browser-conformance` 契约）+ `structureOf` 安全 `<a href>`（240B，主 `outline` 零膨胀）+ 7 语种登录 `100%`。
   - **零模块级全局可变状态**：移除 `setOutlineOperator` 与 `setBrowserDecisionOracle`，`BrowserDecisionOracle` 改为 `createBrowserInstance({ ..., decisions })` 实例级注入（`apps/harness-server` `OfferedBrowser` 透传按租户供给口）。
3. **本地宿主与隐身席位层（`packages/execution/browser-host-local`、`apps/agent-browser`、`apps/harness-server`）**：
   - 单 IPC `probeElement()`、`StaticText` 父节点委托、同源子 `iframe` 坐标投影与跨帧文本合并、`<img alt>` 内联、受界无过拟合 `interactiveElements`（400 节点上限）、以及抗同步抛错与 `>1.5s` 长轮询防卡死的 `MutationObserver + fetch/XHR` 自适应 `settle()`。
   - **已彻底删除未装配的死代码**：移除 `raw-cdp-bypass.ts`、`outlineDirect`、`sendRawCdp` 与跨租户 `queryDom`。
   - **可选鉴权上游/住宅代理**：`BrowserProxyConfig` / `browser.proxy` / `settings.browserProxy`（协议白名单、拒控制字符、Fail-Closed），经私有 IPC 下发（`ps` 零密码泄漏），Electron 全 `omne:*` 分区生效且 `forget()` 释放，`app.on('login')` 静默应答代理 `407` 并封口网站 `401` 系统弹窗。
4. **配套官方 Skill（`packages/skills/skill-host-local/skills/browser-use/SKILL.md` v6）**：
   - `irreplaceable: false`（非浏览任务零常驻税），100% 对齐真实生产工具契约。

---

## 2. 最终生产版完整榜单评测（严格全分母，待本轮终验回填）

> 本次全量终验仅使用真实生产工具链（`Browser + Web + Code + Files + Shell`，无评测专用伪工具），在最新一代 **`Claude Sonnet 5.5 (high)`** 与 **`GPT-6 Luna (high)`** 上按严格全分母运行完整官方榜单，绝不使用小切片碰瓷、等效回填或单题挑高。

| 完整榜单 | 完整题数（分母） | `Claude Sonnet 5.5 (high)` | `GPT-6 Luna (high)` | 状态 |
| :--- | :---: | :---: | :---: | :---: |
| **REAL v2**（官方确定性脚本） | `120` | *待本轮全集实测回填* | *待本轮全集实测回填* | 准备开跑 |
| **WebVoyager**（官方全集） | `643` | *待本轮全集实测回填* | *待本轮全集实测回填* | 准备开跑 |
| **Odysseys2**（官方全集） | `100` | *待本轮全集实测回填* | *待本轮全集实测回填* | 准备开跑 |

---

## 3. 工程质量与门禁验证（当前生产集成提交）

- 全仓构建 `301/301`、类型检查 `301/301`、`lint:rules` 0 违反、`lint:oxlint` 0 错误、`check:docs`、`check:agents`、`check:tool-release`（`28` 工具 `688` 产物摘要一致）全绿。
- 成员单测：`@omne-harness/browser`（`158/158`）、`@omne-harness/browser-host-local` 快层（`116/116`）& 真宿主慢层 `real-host.spec.ts`（**`53/53`**，含全部 24 条契约合规 + 真包 `407` 鉴权代理 & `ps` 零泄漏）、`@omne-harness/tool-definitions`（`791/791`，含 `Files.open` PDF 路径与引用测试）、`@omne-harness/skill-host-local`（`177/177`）、`@omne-harness/harness-server` `execution-host`（`67/67`）& `operator-defaults`（`58/58`）全绿。

返回 [课题入口](../README.md)。
