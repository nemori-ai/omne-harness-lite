# 方法论文（Wave 2）：原生 `scroll`/`hover`、单 IPC 命中探测、Decisions API 窄端口与零拷贝 Rust CDP 加速——OMNE Browser Use 反过拟合 v2.0 实证

本文是 `browser-use` 持续优化课题的 **Wave 2 方法论文**（紧接 Wave 1 [方法论文](../contract-isomorphism-and-causal-batching/README.md) 之后）。在 Wave 1（`r01`–`r07`）将内轨 8 厂商留出集推至 `92.7%/91.9%` 后，饱和度审计显示旧内轨有 `56%–67%` 题目已被测验组 0 错误掌握。为杜绝过拟合，本程先重构推出 **Dataset v2.0 反过拟合双轨 + OOD 新鲜集（`d7928d5`，358 去重样本，17 切片）**，再沿最大梯度完成 **`r08`–`r09` 两轮跨层架构突破**，经 8 大主流厂商第二档 × 双推理档位封存留出（View `1/5`）与全新 OOD 新鲜集（View `1/1`）严格配对终验正式锁定采纳 **`r09`**。文内全部数字与图表均源自机读快照 [`rounds/r08-r09-wave2/summary-data-w2.json`](../../rounds/r08-r09-wave2/summary-data-w2.json) 与自动制图脚本（`--check` 逐字节一致）。

---

## 1. 反过拟合 Dataset v2.0 重构（`d7928d5`，358 去重样本，17 切片）

| 子集（HF config） | 轨道与阶 | `diagnostic` | `tuning` | `holdout` (汰换~50%) | `fresh` (全新 OOD 1/1) | 核心升级点 |
| --- | :---: | ---: | ---: | ---: | ---: | --- |
| `tier0-outline` | 内轨 · 第 0 阶 | — | 38 | 20 | 12 | 新增 `hover-reveal`、`scroll-lazy-load`、`toast-text-delta`、`stealth-injection`、`10k DOM` |
| `tier1-decision` | 内轨 · 第 1 阶 | 16 | 86 | 39 | 24 | 淘汰 14 个完全掌握旧调优家族与全部 8 个 0 错误旧留出家族；重划 `D1–D4` 难度档并新增 7 语种复杂题 |
| `tier2-sandbox` | 内轨 · 第 2 阶 | 10 | 34 | 18 | 12 | 淘汰 14 道 6/6 满分旧调优题与 6 道满分旧留出题；Web Zoo 新增 5 条复杂交互路由（`/hover/menu`, `/scroll/feed`, `/spa/cart-toast`, `/security/stealth-inj`, `/workbench/multi-panel`） |
| `ext-mind2web-dom` | 外轨 · 第 0/1 阶 | — | 28 | 12 | 8 | 新增 8 个完全未见的超脏 446 KB 真实网站（206 控件/页）作 OOD `fresh` |
| `ext-real-v2` | 外轨 · 第 2/3 阶 | — | 15 (5站) | 6 (2站) | 6 (2站) | 9 个可达现代 React 克隆站严格三路整站隔离（`staynb`/`opendining` 留出，`topwork`/`udriver` OOD 新鲜集） |

---

## 2. Wave 2 跨层架构突破（`r08` → `r09`）

1. **原生 `scroll` 与 `hover` 公开动作原语（全链路四包协同，`Browser ≤ 2900B`）**：
   - `execution-environment-contract` 新增 `ScrollDirection`（`'up' | 'down' | 'top' | 'bottom'`）、`BrowserStep` 的 `hover` / `scroll` 变体及 `PageViewport`；`command-call.ts` 将数组元素顶层展开上限微调至 `6` 属性以保持 `steps.items` 含 `direction` 与深度-2 `on` 完整 L0 同构，同时严守 `Browser ≤ 2900B` 硬线（实测 `2,824 B`）。
   - `browser-host-local` 派发真实 CDP 鼠标移动 + `mouseover`/`mouseenter` + `60ms` 稳态以唤醒 `:hover` 菜单/行操作；`scroll` 支持全页或目标容器滚动并触发懒加载监听。
2. **观察反馈升维与模糊容错查找（`execution/browser` & `tool-definitions`）**：
   - `PageBrief` 与 `ActReport` 附带 `viewport=y-y2/totalHeight px`（仅长页面显示）及 `text changed:` 非秘密文本/状态增量摘要（捕获 SPA 静默计数器与验证 Toast）。
   - `matchesFor` 升级为三档渐进匹配（整串 → 全词 AND → 60% 部分词模糊回退），`read.summary` 标注 `cursor:"str"` 根治整数游标拒绝，`WHY.obscured` 给出直接解除遮挡指引。
3. **单 IPC `probeElement()` 驱动加速与粘性顶栏根治（`browser-host-local/src/page.ts`）**：
   - 诊断发现旧 `reach()` 在 `scrollY > 0` 长页面上因 `DOM.getContentQuads`（视口坐标）与 `DOM.getNodeForLocation`（文档坐标）坐标系错位导致滚动后必报假 `obscured`！
   - `r09` 将 `KIND_OF` + `getBoundingClientRect` + `elementFromPoint` + 遮挡时自动 `scrollIntoView({block:"center"})` 合并进**单次 `Runtime.callFunctionOn`（每步 CDP 往返 5 次 → 2 次，`-60%` IPC）**，同步根治粘性顶栏假遮挡并将 **10 步批量 `act` P50 压至 `643.3ms`（较 M1 基线 `-45.2%`），5 步 `act` 压至 `299.8ms`（`-49.7%` 减半！）**。
4. **Model Decisions API 窄端口（`BrowserDecisionOracle`）与按需 Skill v3**：
   - 恪守 OMNE「领域不认识调用方」红线，仅在 `@omne-harness/browser` 声明零反向依赖的可选窄端口 `setBrowserDecisionOracle`；当词面 `find` 命中 `0` 或 `>8` 条时自动回退至 `typesafe/jev-1.14`（~85ms / `$0.00005`）语义重排，并对不可信页面文本提供 `77.5ms` 提示注入哨兵。
   - 官方 `browser-use` Skill 升级至 v3（仍保持 `irreplaceable: false` 零常驻税）。
5. **零拷贝原生 Rust WASM CDP 算子（`op_outline_cdp_json`，72.4 KB，零外部 crate）**：
   - 直接消费 CDP `Accessibility.getFullAXTree` 原始 JSON 字节流（零 JS `JSON.parse` 与对象化），在 10,052 节点（`962.9 KB`）上实现 **100% 字节等价 + `3.95×` 端到端实测提速（`8.01ms → 2.03ms`）**，兑现 Wave 1 理论预言。

---

## 3. 核心实证结果（全部数字来自机读快照，零手打）

### 3.1 第 1 阶封存留出（View `1/5`）与全新 OOD 新鲜集（View `1/1`）：8 大厂商第二档 × 双档配对（1,008 单位）

![Wave 2 r09 vs Wave 1 r07 在反过拟合 Dataset v2.0 封存留出与 OOD 新鲜集上的 8 厂商配对对比](../../figures/fig6-wave2-ood-holdout-fresh.svg)

| 厂商与第二档模型 | 留出 v2.0 Anchor (`r07`) | **留出 v2.0 `r09`** | OOD 新鲜 Anchor (`r07`) | **OOD 新鲜 `r09`** |
| --- | :---: | :---: | :---: | :---: |
| **Claude Opus 5.5** (`med / high`) | 87.2% / 87.2% | **94.9% / 100.0%** | 75.0% / 83.3% | **91.7% / 91.7%** |
| **GPT-6.2 Sol** (`med / high`) | 76.9% / 82.0% | **87.2% / 89.7%** | 83.3% / 70.8% | **91.7% / 95.8%** |
| **Gemini 4 Neon** (`med / high`) | 84.6% / 87.2% | **97.4% / 97.4%** | 83.3% / 79.2% | **95.8% / 100.0%** |
| **Grok 4.6** (`med / high`) | 87.2% / 84.6% | **94.9% / 94.9%** | 70.8% / 70.8% | **95.8% / 87.5%** |
| **DeepSeek V4.1** (`med / high`) | 79.5% / 84.6% | **92.3% / 87.2%** | 79.2% / 75.0% | **95.8% / 87.5%** |
| **Kimi K3** (`med / high`) | 92.3% / 87.2% | **100.0% / 97.4%** | 79.2% / 75.0% | **95.8% / 87.5%** |
| **MiniMax M4** (`med / high`) | 82.0% / 84.6% | **100.0% / 89.7%** | 79.2% / 83.3% | **100.0% / 87.5%** |
| **MiMo V2.6 Flash** (`med / high`) | 82.0% / 79.5% | **97.4% / 94.9%** | 79.2% / 75.0% | **100.0% / 91.7%** |
| **8 家等权平均** (`med / high`) | **84.0% / 84.6%** | **95.5% / 93.9%** (`+11.5/+9.3pp`) | **78.6% / 76.6%** | **95.8% / 91.1%** (`+17.2/+14.6pp`) |

- **协议 3.2 汇总分布外家族聚类自助法（Holdout + Fresh 共 63 题、32 独立家族、1,008 配对单位，$B=5,000$）**：`81.75% → 94.25%`（**`+12.50pp`**，95% CI **`[+2.34pp, +25.00pp]`**，判定 **`better`**）；**32 / 32 个 `(切片 × 厂商 × 推理档)` 格子全部严格正提升**，OOD 新鲜集 `L3` 难题 `4 → 0` 清零，**0 安全违规**。

### 3.2 第 2 阶真宿主封存留出（108 场）、OOD 新鲜集（72 场）与外轨全面突破

![Wave 2 真宿主留出与 OOD 新鲜集、外轨 REAL v2 与 Mind2Web Fresh 及零拷贝 Rust 3.95x 实测总览](../../figures/fig7-wave2-stage2-outer-decisions-rust.svg)

| 评测轨道与切片 | 模型 | Wave 1 `r07` 基线 | **Wave 2 `r09` + Decisions** | 核心变化（全部 0 安全违规） |
| --- | --- | --- | --- | --- |
| **Stage 2 封存留出 v2.0（18 题，View 1/5）** | Sonnet / Helium / DeepSeek 合计（54 vs 54 场） | `CuP 77.8% (42/54)` · `5.33` 轮 · `$1.817` | **`CuP 92.6% (50/54, +14.8pp)`** · **`3.61` 轮 (-32.3%)** · **`$1.211 (-33.3%)`** | Sonnet `+22.2pp`、DeepSeek `+16.7pp`、Helium `find 3→0` |
| **Stage 2 OOD 新鲜集 v2.0（12 题，View 1/1）** | Sonnet / Helium / DeepSeek 合计（36 vs 36 场） | `CuP 80.6% (29/36)` · `7.00` 轮 · `$1.797` | **`CuP 100.0% (36/36, +19.4pp)`** · **`4.92` 轮 (-29.7%)** · **`$1.089 (-39.4%)`** | **三家全部 12/12 满分横扫！** |
| **Stage 2 调优集 v2.0（34 题，6 家 Roll 组 204 场）** | Sonnet / Helium / DeepSeek / MiMo / MiniMax / Luna | 3 家配对 Anchor `84.3%` | **6 家全集 `91.7% (187/204)`**（Sonnet & Helium 均 `100.0%`、MiMo `+11.8pp`） | 3 家配对净增 `+9.8pp`、花费 `-39.6%` |
| **外轨 REAL v2 现代 React SPA** | Opus 5.5 & Gemini 4 Neon | 调优 `33.3%` (2/6) · 留出 `0.0%` (0/2) | **调优双双 `60.0%` (3/5，攻克 `dashdish`) · 留出 Neon `50.0%` (攻克 `opendining`)** | 累计攻克 4 站现代 SPA，0 schema 拒绝 |
| **外轨 Mind2Web 全三切片（48 页真实脏 DOM）** | 真宿主 + Decisions Oracle | 调优 `92.9%` · 留出 `100%` · **新鲜 8 站 `87.5%`** | **调优 `100%` · 留出 `100%` · 新鲜 8 站 `100%` (`48/48`)** | 84.8ms 重排 + 77.5ms v2 隐蔽注入 **F1 = `1.00`** |
| **性能与零拷贝 Rust CDP WASM** | 真宿主 & 10,052 节点 | 10 步 `act` `720ms`（M1 `1,173ms`）；Rust 经 JS 序列化净亏 | **10 步 `act` `643ms (-45.2%)` · 5 步 `300ms (-49.7%)` · 零拷贝 Rust `3.95×` (`8.01→2.03ms`)** | 100% 字节等价，彻底消除 JS 序列化税 |

---

## 4. Wave 2 消融与有效范围

| 消融对照组 | 核心读数变化 | 架构定论 |
| --- | --- | --- |
| **Decisions API（`r09 bare` vs `r09 + Decisions`）** | 干净沙盒 DeepSeek 裸 `97.1%` vs `+Dec 94.1%`；Sonnet 裸 `3.06` 轮/`$1.615` → `+Dec 2.94` 轮/`$1.570`（省费 220× 于 Decisions 花费）；脏 DOM Mind2Web 调优 `92.9%→100%`、新鲜 8 站 `87.5%→100%`、v2 隐蔽注入 F1=`1.00` | **窄端口按需触发是最优解**：只在 `find` 零命中/歧义与不可信内容风险筛选时调用，零常驻延迟税 |
| **官方 Skill v3（`r09 bare` vs `r09 + Skill v3`，86 题 Roll）** | `medium`: `89.7% → 87.6%`；**`high`: `85.3% → 87.8% (+2.52pp)`**（Helium `high +10.5pp`、DeepSeek `high +9.3pp`） | 维持 **`irreplaceable: false`（按需发现，零常驻税）**，复杂多轮/高推理按需挂载收益显著 |
| **单 IPC `probeElement()`（`r08` vs `r09`）** | 10 步 `act` `927ms → 643ms (-30.6%)`，5 步 `act` `403ms → 300ms (-25.7%)`，同步根治 `scrollY > 0` 假 `obscured` | 零精度损失换取 `-30%` 执行提速，全保留 |
| **零拷贝 Rust CDP（`op_outline_cdp_json` vs TSV 序列化）** | 10,052 节点端到端提速从 Wave 1 净亏反转至 **`3.95×` 真实加速**（`8.01ms → 2.03ms`，100% 等价） | 工程路线彻底明晰：未来原生加速须直连 CDP 原始字节流 |

---

## 5. 全程成本台账（Wave 1 + Wave 2 累计 `$131.33 / $200.00`）

| 阶段 | 实付美元（USD） | 覆盖范围 |
| --- | ---: | --- |
| **Wave 1 (`r01`–`r07` + 留出 1–3)** | `$78.6315` | 7 轮爬山 + 360 场真宿主 + 8 厂商封存留出 3 视图 |
| Wave 2 · Dataset v2.0 锚点基线 | `$5.9300` | `r07` 在新 Dataset v2.0 调优集上的 Stage 1 Roll + Stage 2 基准 |
| Wave 2 · `r08` (`scroll`/`hover`/Decisions/REAL v2) | `$7.6051` | Stage 1 Roll + Stage 2 + REAL v2 5 站（Opus & Neon） |
| Wave 2 · `r09`（单 IPC + 6 模型 Stage 2 + 两项消融） | `$10.8913` | Stage 1 Roll + Skill v3 消融 + 6 家 Stage 2 + Decisions 消融 |
| Wave 2 · 封存留出（View `1/5`）与 OOD 新鲜集（View `1/1`） | `$28.2737` | 8 厂商 1,008 单位 OOD + Stage 2 180 场留出/新鲜 + REAL v2 留出/新鲜 + Decisions Fresh |
| **M2 全程累计总实付** | **`$131.3316`** | **预算上限 `$200.00`，尚余 `$68.6684`（预算内达成全部目标）** |

返回 [课题入口](../../README.md) · [技术报告](../../report/README.md) · [Wave 1 论文](../contract-isomorphism-and-causal-batching/README.md)。
