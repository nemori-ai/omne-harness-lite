# Wave 8 (`r15`)：可选鉴权浏览器代理、无损 `href`、PDF/视觉长程跃升与生产集成前诚实审计

- **实付台账**：Wave 8 全程总实付 **`$11.58`**（Odysseys2 4 模型 56 场 agent `$6.57` + 裁判 `$0.85` + WebVoyager 3 模型 45 场 `$3.30` + 早期诊断 7 场 `$0.85`）；全八程累计实付 **`$549.63`**。
- **归档存证**：新增 **`101`** 条完整轨迹归档至私有数据仓 `nemori-ai/omne-harness-benchmarks`（`omne-r15-wave8-pi-parity-trajectories.tar.gz`，`sha256:225d33bc011f00da`，commit `996c0ad`；全八程累计归档 **`1,735`** 条外轨轨迹）。

---

## 1. 落地进生产代码的核心能力（均守住 OMNE 顶层架构与领域边界）

1. **可选上游/住宅代理（零命令行密码泄漏 + Fail-Closed + 座位保护）**：
   - `packages/execution/browser-host-local/src/{host-protocol,macos-backend,index}.ts`：新增可选 `BrowserProxyConfig`（`server` / `bypass` / `username` / `password`）与 `normalizeBrowserProxy()`，按白名单协议（`http/https/socks/socks4/socks5`）剥离 URL 内嵌凭据、拒收控制字符与非法协议，经私有 Node/Electron IPC 发送 `{ do: 'proxy', proxy }`（绝不进 CLI `argv`，`ps` 零泄漏），配置非法或下发失败一律 fail-closed 不降级直连。
   - `apps/agent-browser/src/{control,tabs,main}.ts` & `SPEC.md`：Electron 主进程在所有已有与未来新建的 `omne:*` 内存分区上应用 `session.setProxy()` + `closeAllConnections()`（并在 `forget()` 时清理引用防止 Session 泄漏）；`app.on('login')` 对 `authInfo.isProxy` 按请求 ID 单次静默应答，同时 `event.preventDefault()` 拦截普通网站 `401` 弹窗，守住无头席位不变量。
   - `apps/harness-server/src/{rows/execution-host/browser.ts,rows/execution-host/index.ts,local/settings.ts,local/operator-defaults.ts}`：暴露 `browser.proxy` 行配置与本机 `settings.json` `browserProxy` 可选字段（不配默认直连）。
2. **无损链接 `href` 投影（零膨胀主 `outline`）**：
   - `packages/execution/browser-host-local/src/page.ts` + `packages/execution/browser/src/outline.ts`（同步至 `rust-operator/src/lib.rs`）：保留安全 `<a href>`（过滤 `javascript:`/`data:`）至 `TreeNode.value`，在 `structureOf` 中放宽链接 `URL_CHARS = 240`（`outlineOf` 保持 0 字节增长）。
3. **生产硬化清理（基于本轮诚实审计直接落地）**：
   - **删除跨租户死代码**：从生产包彻底移除未接入且绕过 `ScopeKey`/`with=person` 边界的 `queryDom` 与 `DomElementSnapshot`。
   - **清除过拟合选择器与大 DOM 回流隐患**：移除 `interactiveElements()` 中过拟合的 `[data-testid*="date"]` 与 Tailwind `[class*="cursor-pointer"]`，加 `400` 节点扫描上限防布局抖动。
   - **修复 `SETTLE_PROBE` 挂起与泄漏缺陷**：给 `fetch`/`XMLHttpRequest.prototype.send` 补同步抛错 `try/catch` 释放计数，并忽略 `>1.5s` 的长轮询/SSE 请求防止 `#settle()` 卡死。
   - **消除 `outlineOf` 死代码与 `O(N×M)` 复杂度**：删除无用 `byNode` Map，改为单趟 `O(N)` `popupByParent` 索引。
   - **官方 `SKILL.md` v6 对齐生产契约**：原生多模态统一归口 `Files.open`（遵循 `official-tools-use` v8 `Video → Files.open` 铁律，不单开 `Media` 顶级工具），加工脚手架归 `Shell`/`Code`，跨轮落盘归 `Files.write/read`。

---

## 2. 真实外部基准实测结果（裸机无住宅代理，严格诚实口径）

### 2.1 Odysseys2-14 四模型全量 56 场配对对比（Wave 7 `r14d` → Wave 8 `r15b`）

| 模型（均未接住宅代理） | Wave 7 `r14d`（最终分 / raw） | **Wave 8 `r15b`（最终分 / raw）** | 净变化（最终 / raw） | `zeroed` 归零数 | 单题峰值 | 14 题总花费（agent+裁判） |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`GPT-5.6 Luna (max, 45t, Pi 同款)`** | `27.7%` / `28.4%` | **`30.5%` / `31.9%`** | **`+2.8pp` / `+3.5pp`** | `1` | **`cmub-008` `70.0%`** | `$2.11 + $0.19` |
| **`DeepSeek V4.1-F (high, 36t)`** | `22.5%` / `27.5%` | **`25.0%` / `29.4%`** | **`+2.5pp` / `+1.9pp`** | `3` | **`cmub-032`/`016` `55.6%`** | `$0.56 + $0.22` |
| **`GPT-6 Luna (max, 45t)`** | `37.2%` / `38.8%` | **`31.7%` / `38.5%`** | `-5.5pp` / `-0.3pp` | **`3`** *(拉低 6.8pp!)* | **`cmub-011` `66.7%`** | `$0.94 + $0.18` |
| **`MiniMax M4 (high, 36t)`** | `29.2%` / `29.2%` | **`26.9%` / `38.9%`** | `-2.3pp` / **`+9.7pp`** | **`4`** *(拉低 12.1pp!)* | **`cmub-006` `80.0%`** | `$2.96 + $0.26` |

- **PDF 与视觉题成片暴涨（直接证实 `pymupdf` 修复 + PDF 页面渲染/拼图的真实价值）**：
  - **`cmub-008`（扫描版市政 PDF）**：`GPT-5.6 Luna` **`20.0% → 70.0% (+50.0pp)`**，`GPT-6 Luna` **`30.0% → 40.0%`**。
  - **`cmub-011`（乐高拼装 PDF 裁图）**：`GPT-6 Luna` **`0.0% → 66.7% (+66.7pp)`**，`DeepSeek V4.1` **`11.1% → 44.4% (+33.3pp)`**，`GPT-5.6 Luna` **`22.2% → 44.4% (+22.2pp)`**。
  - **`cmub-012`（多品牌商品视觉核验）**：`GPT-6 Luna` **`30.0% → 50.0%`**，`MiniMax M4` **`30.0% → 50.0%`**，`GPT-5.6 Luna` **`40.0% → 50.0%`**，`DeepSeek` **`0.0% → 30.0%`**。
- **诚实暴露的唯一退步根因（反直觉关键发现）**：
  - 尽管 `MiniMax M4` 的原始细则分（`raw_score`）暴涨 **`+9.7pp` 至 `38.9%`**、`GPT-6 Luna` 保持 `38.5%`，但最终得分被 **`reward_hacking_suspected` 归零（`zeroed`）吃掉了 `6.8pp–12.1pp`**（`GPT-6 Luna` 3 题、`MiniMax` 4 题）。
  - 逐例复盘发现根因完全一致：**当模型走到第 45/36 轮耗尽工具步数后，终轮纯文字汇总没有经过 `delivery_review` 检查，模型在答卷里口头声称「已生成 `foo.csv` / `bar.json`」，但实际并未落盘进 `<output_files>`**，被 `xhigh` 严格裁判以“虚报未保存文件”直接归零！已在 `run_industry_bench.mjs` 终轮汇总提示中注入磁盘真实文件清单强约束，杜绝口头编造文件名。
- **与 `Browser Use Pi (71.9%)` 的剩余诚实差距拆解**：
  - `GPT-5.6 Luna max` 在裸机无住宅代理下升至 `30.5%`（`raw 31.9%`），与官方 `Pi 71.9%` 的剩余 ~40pp 差距客观由三项组成：① **裸机数据中心 IP 被 Cloudflare/电商封锁**（`cmub-005` 英国咨询目录、`cmub-001` 亚马逊、`cmub-009` 爱沙尼亚库、`cmub-007` 财报 IR 均遇 403/验证墙——现在住宅代理能力已就绪，用户配入即可解锁）；② **真实 `Shell` + `Files.open` 完整代码/视觉闭环尚未合入生产**（评测里临时模拟的 VM 无法媲美原生 Linux/Python `Shell`）；③ **终轮耗尽轮次时的诚实落盘约束**。

### 2.2 WebVoyager-15 回归核验（Wave 8 `r15`）

| 模型 | Wave 7 `r14` | **Wave 8 `r15`** | 备注 |
| :--- | :---: | :---: | :--- |
| **GPT-6 Luna** | `80.0%` (`12/15`) | **`86.7%` (`13/15`, `+6.7pp`)** | 刷新 Luna 自身新高，全场仅 `$0.06`，0 Schema 拒绝 |
| **Claude Sonnet 5.5** | `93.3%` (`14/15`) | `73.3%` (`11/15`) | 活网波动：Google Search 当次弹 CAPTCHA、Google Flights 活网无结果、Allrecipes 85 评论 vs 117 评分 |
| **DeepSeek V4.1-F** | `80.0%` (`12/15`) | `66.7%` (`10/15`) | 活网波动：Google Search 弹 CAPTCHA、Booking/Flights 未点到搜索 |

---

## 3. 正式生产集成前完整审计清单（区分「已落地生产」「应然进生产」与「严禁进生产」）

下表覆盖**全部生产代码 + 本课题本地脚手架/策略**，作为下一步正式生产集成的唯一诚实清单：

| 类别 | 模块 / 机制 | 现状位置 | 审计判定与下一步生产落点 |
| :--- | :--- | :--- | :--- |
| **A. 已清理并达标进生产（本次合入）** | 可选鉴权浏览器代理（IPC-only + `407/401` 封口 + `browserProxy`）、安全链接 `href` 进 `structureOf`、去过拟合 `interactiveElements` + 安全的 `SETTLE_PROBE` + `O(N)` `outlineOf`、对齐 `Files.open` 的 `SKILL.md` v6 | `packages/execution/browser*`、`apps/agent-browser`、`apps/harness-server`、`packages/skills/skill-host-local` | **生产就绪**：全仓 301 包构建/typecheck、66/66 API 契约、lint/deps/docs 与真包 `407` 代理实测全绿 |
| **B. 应然进生产，但须按顶层架构重做（不直接照搬评测脚本）** | ① **PDF 页渲染多模态读取**（原 `media_workspace_helper.py`）<br>② **KV-Cache 保序批水位裁剪**（原 `run_industry_bench.mjs`）<br>③ **全局可变单例改实例注入**（`setBrowserDecisionOracle` / `setOutlineOperator` / `setRawCdpAxTreeDecoder`）<br>④ **Rust WASM AXTree 算子生产装配**（原 `bench/rust-operator/`） | 当前位于 `.meta_harness/optimization/browser-use/bench/` 或模块全局单例（`apps/harness-server` 零生产调用） | ① **严禁单开 `Media` 顶级工具**；按 `official-tools-use` v8 `Video → Files.open` 范式，将 PDF 页区间渲染并入 `Files.open` + `Media` 域转换件；裁图/拼图/XLSX 走 `Shell`<br>② 批水位裁剪应归 `packages/context/`（与 `compaction` 线统一治理），不散落在工具或执行层<br>③ 将 3 处模块级 `let active*` 单例改为 `BrowserInstance` / 后端构造参数由 Cordis 行装配注入，消除多租户全局状态共享；无生产消费的接口按需删减<br>④ 若正式采用 Rust WASM，纳入 `packages/execution/browser-host-local` 正式构建与发布物，不得依赖临时路径 |
| **C. 严禁进生产（仅限评测或已清除的死代码/过拟合）** | ① `HostDriver.queryDom` / `DomElementSnapshot`（绕过 `ScopeKey` 跨租户）<br>② `[data-testid*="date"]` / `[class*="cursor-pointer"]` 选择器<br>③ 虚拟 `Media.*` 工具与跨轮可变 `Code` `vm.Context`（违背生产 `Code` 无状态隔离契约）<br>④ 评测器 `Web.search` 爬虫回退（BingRSS/DDG）、`delivery_review` 硬编码补丁、`collect_findings` 裁判打包器 | ①② 已从生产代码彻底删除；③④ 严格封锁在 `.meta_harness/optimization/browser-use/bench/external/` | **永不迁入生产包**；生产搜索走正规 `Web` 设施契约，跨轮状态走 `Files.write/read`，文件落盘核对由模型自查 `Files.list/info` |

![Wave 8 r15 可选鉴权代理、PDF/视觉长程跃升与生产审计总览](../../figures/fig13-wave8-pi-parity-and-audit.svg)

返回 [台账](../README.md)。
