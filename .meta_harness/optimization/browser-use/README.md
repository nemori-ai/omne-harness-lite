---
topic: browser-use
piece: 工具（Browser、Files.open 原生多模态）、执行环境浏览器核心与本地宿主驱动、隐身 Electron 席位、配套官方 Skill
status: 正式生产集成版已清理并落地（待最终完整方案在 REAL v2 120 / WebVoyager 643 / Odysseys2 100 全集上以 Claude Sonnet 5.5 high & GPT-6 Luna high 完成终验回填）
anchor: integration/mainline c0463a1f1d（M1.5）→ 正式生产集成版
---

# 课题：browser-use

在冻结模型权重与官方环拓扑（`default`、`live`）的前提下，围绕**效果（CuP 合规完成率）、效率（批量动作、因果边界、轮次与花费）、延迟（单 IPC 命中探测与自适应 settle）及安全隔离（租户分区、零密码泄漏、外部数据围栏与可选鉴权代理）**系统性优化 OMNE 浏览器执行体系。

**本页数据口径铁律**：
- 首页只呈现**最终采纳的完整生产方案**在**完整榜单（严格全分母，未完成/故障题一律计入分母）**上的真实、公平、可比较结果。
- 严禁等效回填、严禁拿小切片抽样碰瓷公开全量榜、严禁用单题高光或 `raw` 分掩盖官方最终分；历史各波次过程、小切片诊断与消融记录一律留在 [rounds/README.md](rounds/README.md)。

---

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 看最终生产架构与完整榜单实测报告 | [技术报告](report/README.md) |
| 看完整历史迭代台账与各波次诊断记录 | [rounds/README.md](rounds/README.md) |
| 看问题定义与评测策略 | [problem.md](problem.md) · [strategy.md](strategy.md) |
| 查外部学术与工业界调研出处 | [sources.md](sources.md) |
| 改产品契约或规格 | [Tool 规格](../../../packages/tool/SPEC.md) · [Execution 规格](../../../packages/execution/SPEC.md) · [Agent Browser 规格](../../../apps/agent-browser/SPEC.md) |

---

## 最终生产方案（已落地主干，零全局可变单例、零过拟合选择器、零跨租户后门）

1. **工具契约与多模态归口（`tool-contract`、`tool-definitions`）**：
   - `Browser` 单工具 9 动词（`open`/`find`/`read`/`act`/`shot`/`tabs`/`signin`/`handoff`/`help`），`act` 原生支持 7 动作（`click`/`hover`/`fill`/`select`/`press`/`wait`/`scroll`），`command-call.ts` 保持 `steps.items` 深度-2 完整同构（`2,824 B ≤ 2,900 B`）；核心动词通过 `external: true` 开放给 `Code` 编程面。
   - 遵循 `official-tools-use` v8 上下文经济学原则，**不单开 `Media` 顶级工具**：将 `.pdf`（`application/pdf`）正式并入 `Files.open`（与图片、音频、视频同源走 `ToolMediaSink`，对原生支持 PDF 的模型直达原件、对其余模型自动走 `media-engine-pdf` 文本表示）。
2. **领域观察与实例级窄端口（`packages/execution/browser`）**：
   - `outlineOf` 主区域优先排序、海量链接页表单前置、双月日历月份消歧、`<select>`/`combobox` 选项预览落在 `states`（`options=[...]`，不篡改 `name` 守住全部契约合规用例）、单趟 `O(N)` 扫描；`structureOf` 保留安全 `<a href>`（过滤 `javascript:`/`data:`，上限 `240` 字符，零膨胀主 `outline`）；7 语种登录识别 `100%`。
   - **已清除全部模块级全局可变单例**：移除 `setOutlineOperator` 与 `setBrowserDecisionOracle`，`BrowserDecisionOracle` 改为 `createBrowserInstance({ ..., decisions })` 实例级构造注入，零反向依赖 Model。
3. **本地宿主驱动与隐身席位（`packages/execution/browser-host-local`、`apps/agent-browser`、`apps/harness-server`）**：
   - 单 IPC `probeElement()`（含 `StaticText` 委托父元素、跨帧坐标投影与跨 Realm 识别）、统一原生 `<select>` 与 ARIA `combobox` 选择、`<img alt>` 文本内联、无过拟合选择器的受界 `interactiveElements`（400 节点上限）、以及修复同步异常泄漏与 `>1.5s` 长轮询防卡死的 `MutationObserver + fetch/XHR` 自适应 `settle()`。
   - **已清除未装配的死代码旁路**：删除 `raw-cdp-bypass.ts`、`outlineDirect`、`sendRawCdp` 与跨租户 `queryDom`。
   - **可选鉴权上游/住宅代理**：`BrowserProxyConfig` / `browser.proxy` / `settings.browserProxy`（白名单协议、拒控制字符、Fail-Closed），经私有 IPC 下发（`ps` 零密码泄漏），Electron 全 `omne:*` 分区生效且 `forget()` 释放引用，`app.on('login')` 静默处理代理 `407` 并封口网站 `401` 系统弹窗。
4. **配套官方 Skill（`packages/skills/skill-host-local/skills/browser-use/SKILL.md` v6）**：
   - 非强制常驻（`irreplaceable: false`，零常驻税），100% 对齐真实生产 `Browser`、`Web`、`Code`、`Files`（含 `Files.open`）与 `Shell` 契约。

---

## 最终生产版完整榜单评测（严格全分母 · 公平可比较）

> 面向成本与代表性，最终全量终验统一在最新一代 **`Claude Sonnet 5.5 (high)`** 与 **`GPT-6 Luna (high)`** 上直接跑真实生产能力全集（`Browser + Web + Code + Files + Shell`，无评测专用伪工具，裸机无住宅代理），完成后由机读脚本自动生成唯一首页全量对比图并回填下表。

| 完整榜单 | 完整规模（严格全分母） | 公开头部参照 | 最终生产版 · `Claude Sonnet 5.5 (high)` | 最终生产版 · `GPT-6 Luna (high)` | 当前状态 |
| :--- | :---: | :--- | :---: | :---: | :---: |
| **内轨 Stage 0 延迟与契约** | 全套 13 延迟 + 3 召回 + 7 语登录 + 53 真宿主单测 | — | `readText 0.57ms` · `act10 637ms` · 召回 `100%` · 7 语登录 `100%` · `real-host 53/53` | 同左（模型无关） | **已实测通过** |
| **REAL v2 官方全集** | **120 / 120 题**（11 React 站，确定性 Python 判分） | `Amazon Nova Act 52.7%` · `Claude Opus 4 41.1%` · `OpenAI o3 34.8%` | *待本轮全集实测回填* | *待本轮全集实测回填* | **准备开跑** |
| **WebVoyager 官方全集** | **643 / 643 题**（15 活站，官方 WebJudge 协议） | `Browser Use 89.1%` · `Operator 87.0%` · `Agent-E 73.2%` | *待本轮全集实测回填* | *待本轮全集实测回填* | **准备开跑** |
| **Odysseys2 官方全集** | **100 / 100 题**（982 细则，官方反造假裁判） | `BrowserCode Astra 84.6%` · `Pi Luna5.6 max 71.9%` · `Python xhigh 33.5%` | *待本轮全集实测回填* | *待本轮全集实测回填* | **准备开跑** |

返回 [优化区](../README.md)。
