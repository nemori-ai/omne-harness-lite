---
topic: browser-use
piece: 工具（Browser、Files.open 原生多模态）、执行环境浏览器核心与本地宿主驱动、隐身 Electron 席位、配套官方 Skill
status: 全量终验还没有跑。2026-12-24 审计换掉了量具、撤掉了不成立的对照（r16）；之前的外部榜成绩不代表产品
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
| 看最终生产架构 | [技术报告](report/README.md) |
| 看完整历史迭代台账与各波次诊断记录 | [rounds/README.md](rounds/README.md) |
| 看问题定义与评测策略 | [problem.md](problem.md) · [strategy.md](strategy.md) |
| 看全量榜怎样跑、怎样判（跑前写定） | [r16 预先登记](prereg/r16-final.md) |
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

## 完整榜单上的成绩

**还没有。** 之前几轮的外部榜成绩出自一个仿的 agent 循环，不代表产品，见 [r16](rounds/r16-instrument-audit/README.md)。下表只写同一版本、同一批题的公开参照。

| 榜 | 题数（严格分母） | 可以比的公开参照 | 不能直接比的地方 |
| --- | ---: | --- | --- |
| REAL v2 | 121 | Nova Act v1.0 72.9%、Sonnet 4.5 71.1%、Haiku 4.5 67.4%（Amazon，每题 5 遍平均，70 步） | `zilloft` 站点已下线，10 题做不成，我们的上限是 91.7%；我们每题 1 遍 |
| Odysseys2 | 100 | BrowserCode（60 分钟，high）：Opus 5.5 71.2、Grok 4.7 68.2、GPT-5.6 Luna 59.7；GPT-6 Astra 缺省档 84.6 | 证据怎样打包没有完整公开；活网站会变；公布方没有拿人工标注验过判官 |
| WebVoyager | 643 | 没有同一批题、同一种判法的。Browser Use 的 89.1% 是 586 题，由人改判过失败项 | 64 题的日期往后挪过 |

怎样读：分数越高越好。每个成绩都要和区间一起报，121 题上一个成绩的 95% 区间约正负 9 个百分点。

跑法在 [`bench/product/run.mjs`](bench/product/run.mjs) 的文件头，协议在 [`protocols.mjs`](bench/product/protocols.mjs)。

---

返回 [优化区](../README.md)。
