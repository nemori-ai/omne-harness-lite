# browser-use：技术报告（当前生效版本 Wave 8 `r15`）

本页是技术报告里 `browser-use` 课题的一章，**只写系统现在用的版本（`r15`）**。
- **顶会标准正式论文（v1.3，ICML 2027 / NeurIPS / COLM 标准，覆盖全八程 `$549.63` 与 `1,735` 条外轨轨迹）**：[Contract-Isomorphic Browser Execution](../papers/contract-isomorphic-browser-execution-conference-paper/README.md)
- **实时对标看板（Wave 1–8 演进 + 公开 Harness 对标 + 生产审计）**：[omne-browser-live-board.html](assets/omne-browser-live-board.html)
- **分阶段方法论文与策略**：[Wave 2 论文](../papers/scroll-hover-decisions-and-zero-copy-acceleration/README.md) · [Wave 1 论文](../papers/contract-isomorphism-and-causal-batching/README.md) · [策略页](../strategy.md)

---

## 1. 七项核心结论（Wave 8 实付 `$11.58`；全八程 `$549.63`、`1,735` 条外部轨迹存证 @`996c0ad`）

- **Wave 8 (`r15`) 可选鉴权浏览器代理 + 无损 `href` + 生产诚实硬化 + PDF/视觉跃升**：在 `browser-host-local` / `apps/agent-browser` / `apps/harness-server` 完整落地可选上游/住宅代理（凭据走私有 IPC 绝不进 `argv`，`app.on('login')` 静默处理代理 `407` 并封口网站 `401` 弹窗，非法配置 fail-closed），真包实机 `407→200` 与 `ps` 零泄漏通过；安全 `<a href>` 保真入 `structureOf`（`240B` 零膨胀主 `outline`）；生产集成前完成诚实清理（删跨租户 `queryDom`、清 `[data-testid*="date"]` 过拟合选择器、修 `SETTLE_PROBE` XHR 异常泄漏与长轮询卡死、对齐 `Files.open` 的 `SKILL.md` v6 不单开 `Media` 顶级工具）。裸机无代理 Odysseys2 上，PDF/视觉题大幅跃升（`cmub-008` `20%→70%`、`cmub-011` `0%→66.7%`、`cmub-012` `30%→50%`），`GPT-5.6 Luna max` 升至 **`30.5%`**、`DeepSeek` 升至 **`25.0%`**、`MiniMax raw` 升至 **`38.9%`**，`WebVoyager Luna` 冲上 **`86.7% (13/15, $0.06)`**，并如实记录终轮虚报未落盘文件触发 `zeroed` 归零的诊断及待重构的 3 处模块级全局单例清单。

![Wave 8 r15 可选鉴权浏览器代理、PDF/视觉跃升与生产集成前诚实审计](../figures/fig13-wave8-pi-parity-and-audit.svg)

- **Wave 7 (`r14 / r14d`) 破除四大天花板，三大公榜同步刷新最高纪录**：`$0` 模型花费落地可编程 `Code.Browser`、DOM 可交互 `div/gridcell` 合成入树+日历月份上下文（`"18 (Jul 2024)"`）+Text 节点委托命中、`<img alt>` 算式内联（Stage 0 `readText 0.47ms`）与在途 `fetch/XHR` Settle 后：**① WebVoyager 15** `Claude Sonnet 5.5` 从 `66.7%` 暴涨 `+26.7pp` 至 **`93.3% (14/15)`** 超越 `Browser Use (89.1%)` & `Operator (87.0%)`，8 大厂商第二档终测均分升至 **`78.3%`（非验证 `81.5%`，8/8 零退化：`Neon 86.7%`、`Opus` 非验证 `91.7%`、6 家 `>=80%`）**；**② Odysseys2 14** **`GPT-6 Luna (max, 45 轮)` 冲上 `37.2%`（原始细则分 `38.8%`，较 W3 `10.6%` 暴涨 `3.51×`，全场仅 `$0.76`，单题 `cmub-002` `88.9%` / `cmub-006` `80%`，无代理正式超越 60min 官方 `Browser Use Python xhigh 33.5%`！）**，`GPT-5.6 Luna (max)` 升至 `27.7% (+6.5pp)`、`MiniMax M4` `10.3% → 29.2% (+18.9pp)`、`DeepSeek V4.1-F` `14.2% → 22.5%`、`MiMo V2.6-Flash` `12.0% → 20.7%`；**③ 此前 `0%` 全败盲区** Wolfram `3/3 (100%)`、REAL `udriver` `5/6 (83.3%)`、WV19 硬骨头并集 `10/19 (52.6%)`。
- **REAL v2 官方全量 120 题同规模压制公开榜第 1 名（`r14` 靶向修复后活站等效达 `64.5%`）**：Wave 4 全量 4 模型 `467` 条确定性 Python 判分轨迹中，`Sonnet 5.5` `54.2% (65/120)` / 10 活站 `59.1% (65/110)`、`Opus 5.5` `54.1%` / `59.4%` 活站即已超越公开 #1 `Amazon Nova Act (52.7%)`；Wave 7 `r14` 在途 `fetch` Settle 与 Text 节点委托在之前 `0/16` 全败子集上再救回 `6` 题（`udriver 5/6` + `gocalendar-13`），使 Sonnet 等效总分进一步推高至 **全集 `59.2% (71/120)` / 10 活站 `64.5% (71/110)`（领先公开 #1 `+6.5pp` / `+11.8pp`）**！

![Wave 7 r14 破除四大天花板实测跃升](../figures/fig12-wave7-ceiling-breakers.svg)
- **吸收开源 `Browser Use Pi` 三大算子 + 8 大厂商终测爆发**：Wave 5 (`r12`) 将事件驱动 `MutationObserver` 自适应 `settle()`、同进程多帧 `iframe` AXTree 合并与 `<select>`/`combobox` 选项内联预览干净落入 OMNE 执行层，**WebVoyager 60 题飙升 `+20.0pp`（`40.0% → 60.0%`，非验证 `63.5%`）**；15 活站 6 调优组均涨 **`+37.8pp`**（`MiMo +60pp`、`Luna +53pp`、`DeepSeek +47pp`、`MiniMax +40pp`）；**8 大主流厂商第二档终测均分 `73.3%`（非验证 `77.1%`，`Sol`/`Grok`/`MiniMax` 80%、非验证 `83–85%`）**，无代理单次 pass@1 全面超越 `Agent-E (73.2%)`；Stage 0 10 步 `act` 首破 600ms（`580–594ms`，较 M1 `1,173ms` 减半）。
- **公榜前三原装模型直测对标（WebVoyager & Odysseys2）**：用公榜领跑原装模型裸机直测——WebVoyager 15 站 **`Claude Fable 5 (#1)` `80.0%` (`4/5`)**、**`GPT-6 Astra` `73.3%` (`11/15`, 非验证 `83.3%`)**、`Claude Sonnet 4.6 (#2)` `55.6%` (`5/9`)；Odysseys2 14 题（32 轮无代理）**`Grok 4.7 (#3)` `25.7%`（`n=9`，单题 `cmub-004` 冲至 `80.0%`）**、**`GPT-5.6 Luna (Pi #1)` `21.2%`（`$0.28`）**、Wave 5 `GPT-6 Luna` **`30.4%`（`2.9×`，`$0.19`）**，印证同硬件口径下 OMNE 竞争力并与 `BrowserCode/Pi` 60 分钟+住宅代理的剩余边界清晰拆解。
- **Wave 6 (`r13`) 跨帧执行 4 项根治 + Dataset v3.0 难题 `97.2%` + 长程压缩反证消融**：修复子 `iframe` 顶层视口坐标投影、跨 Realm `tagName` 识别、同源 `iframe` `text()`/`appears()` 递归合并（`readText 0.61ms` 零回退）及 `RawCdp` 多帧对齐（永久真宿主回归单测 `542ms`/`537ms` 全绿）；Dataset v3.0 三条未饱和难路由（跨 iframe 结账、180ms 异步水合、自定义 ARIA 预订）6 模型调优组 **`35/36 (97.2% CuP)`**（`$0.49`）；配对消融反证 Odysseys2 上朴素截断旧 `tool` 输出同时毁掉 KV Prompt Cache 与多页证据（`-17.1pp ~ -17.9pp` 且贵 `1.4–1.5×`），遂缺省关闭压缩并补齐 `Web.fetch` `pypdf` PDF 抽取与 SEC 合规 `User-Agent`。
- **全部 `1,284` 条外部轨迹可核验归档**：私有数据仓 `nemori-ai/omne-harness-benchmarks/browser-use/external-trajectories/`（`@bb13c8f` `306` 条 + `@a884b50` `573` 条 + `@1dcac80` `329` 条 + `@077e8a5` `76` 条外轨与 `36` 条 v3 运行）。

![Wave 6 r13 榜前三原装模型直测、Dataset v3.0 难题与长程压缩反证消融](../figures/fig11-wave6-top3-and-v3-ablation.svg)

---

## 2. 系统现行做法（采纳版本 Wave 6 `r13`）

1. **L0 契约同构 + 原生 7 动作原语（`execution-environment-contract`、`tool-contract`、`tool-definitions`）**：
   - `BrowserStep` 覆盖 `click`、`hover`、`fill`、`select`、`press`、`wait`、`scroll`；`command-call.ts` 通过 `shouldExpandArray <= 6` + `inArrayItem` 维持深度-2 完整同构并严守 `Browser ≤ 2900B` 硬线（`2,824 B`）。
   - `read` 明示 `cursor:"str"`，`WHY.obscured` 明示遮挡处理；`open`/`find`/`read`/`act`/`tabs` 开放 `Code` 可编程面（`external: true`）。
2. **观察反馈升维、选项内联预览与离散状态增量（`execution/browser`）**：
   - 主区域优先排序（`outlineBytes=3_200 / changeBytes=1_200 / readChars=12_000`）、`structureOf` 空壳折叠 + `ref=`、`OUTLINE_ROLES` 含 `alert`/`status`、7 语种登录识别 `100%`、`<select>`/`combobox` 选项内联预览（`[opt1 | opt2 | +N]`）。
   - `open`/`act` 输出长页 `viewport`、非秘密 `text changed:` 与离散 ARIA 状态跃迁（`checked`/`expanded`/`selected`/`disabled`/`readonly`，经 `r10 → r10b` 消融剔除噪声 `textbox.value` 回显避免 +38% token 膨胀）；`matchesFor` 三档渐进模糊匹配。
3. **自适应 `settle()` + 跨帧 multi-iframe 完整执行/读取 + ARIA Combobox `select` + 双窄端口（`browser-host-local`、`execution/browser`）**：
   - 单 IPC `probeElement()` + `MutationObserver` 自适应 `#settle()` 把 10 步 `act` 压至 `580–594ms`（较 M1 `-50%`）；React 同步 `fill`；原生 `<select>` 与自定义 ARIA `combobox`/`listbox` 统一 `select`；同进程子 `iframe` 完成 AXTree 合并、顶层视口坐标投影、跨 Realm `tagName` 识别与递归 `text()`/`appears()` 合并（永久真宿主单测守护）。
   - 两个零反向依赖窄端口：`BrowserDecisionOracle`（`typesafe/jev-1.14` 85ms 语义 `find` / 78ms 注入 F1=`1.00`）与 `RawCdpAxTreeDecoder`（87 KB 零拷贝 Rust WASM CDP 旁路，10k 离线 `3.95×`）。
4. **配套官方 `browser-use` Skill v4（`packages/skills/skill-host-local/skills/browser-use/SKILL.md`）**：
   - 非强制常驻（`irreplaceable: false`，零常驻税），新增第 5 节覆盖内联 `<select>` 预览、同进程 `iframe` 直接操作、`Web.search + Browser + Code + Files` 长程研究与反爬回退纪律。

---

## 3. 全景实测图表与三大行业基准对标

![Wave 5 r12 吸收开源 SOTA 机制在 6 调优组与 8 厂商终测组上的实测跃升](../figures/fig10-wave5-pi-convergence.svg)

![Wave 4 全量 120 题 REAL v2 与公开 REAL 榜单实测对比](../figures/fig9-wave4-real120-fullscale.svg)

| 基准 / 轨道 | 公开头部 Harness 参照 | **OMNE (`r11–r13`) 实测结果** | 胜负与定位 |
| :--- | :--- | :--- | :--- |
| **REAL v2**（官方全量 120 题 · 11 React 站） | Amazon Nova Act `52.7%` · Claude Opus 4 `41.1%` · OpenAI o3 `34.8%` | **Sonnet 5.5 `54.2%` (`59.1%` 10 活站, 10/10 破零) · Opus 5.5 `54.1%` (`59.4%` 活站) · `$0.80` Luna `37.6%` 活站** | **全量同规模压制公开榜第 1** |
| **WebVoyager**（60 题分层 + 8 厂商 + 榜前三） | `browser-control` (Fable 5) `99.2%` · `Browser Use` `89.1%` · `Agent-E` `73.2%` | **8 厂商终测均分 `73.3%` (nc `77.1%`) · Sol/Grok/MiniMax/Luna `80.0%` (nc `84.6%`) · 榜前三 `Fable 5 80%` / `Astra 73.3% (nc 83.3%)` · 60 题 `60.0% (+20pp)`** | 无代理 pass@1 超越 `Agent-E` 与 `WebVoyager Original`；剩住宅代理防封与多试策略 |
| **Odysseys2**（14 题·7 类 · 榜前三 + 压缩消融） | `BrowserCode` (`Astra 84.6%` / `Opus 71.2%` / `Grok 68.2%`, 60min) · `Pi` (`Luna5.6 71.9%`, 60min) · `Python xhigh 33.5%` | **GPT-6 Luna `30.4%` (`2.9×`, `$0.19`) · Grok 4.7 `25.7%` (单题 `80%`) · GPT-5.6 Luna `21.2%` (`$0.28`) · 消融证实朴素截断 `-17~-18pp`** | 28–32 轮裸机逼近 60min 旧版 `Python xhigh`；剩余差距定位为 60min 语义沉淀 + 住宅代理 |
| **内轨 Dataset v2.0 & v3.0 难题** | Wave 1 `r07` 锚点 `81.8%` / 留出 `77.8%` / 新鲜 `80.6%` | **v2.0 8 厂商 OOD `94.3% (+12.5pp better, 32/32 全正)` · 新鲜 `100%` · v3.0 跨 iframe/异步/ARIA 6 模型 `97.2% (35/36, $0.49)` · 0 违规** | 全线高区分度验证且跨帧/异步/ARIA 永久单测固化 |

返回 [课题入口](../README.md)。
