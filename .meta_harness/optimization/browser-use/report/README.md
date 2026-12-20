# browser-use：技术报告（当前生效版本 Wave 2 `r09`）

本页是技术报告里 `browser-use` 课题的一章，**只写系统现在用的版本（`r09`）**。逐轮论证与完整消融见 [Wave 2 方法论文](../papers/scroll-hover-decisions-and-zero-copy-acceleration/README.md)与 [Wave 1 方法论文](../papers/contract-isomorphism-and-causal-batching/README.md)，策略见 [strategy.md](../strategy.md)，交互式可视化汇报页见 [browser-use-m2-report.html](assets/browser-use-m2-report.html)。

---

## 1. 三项核心结论

- **反过拟合双轨 + 全新 OOD 新鲜集全面大捷（零退化、0 违规）**：在淘汰饱和简单题并补齐 5 套 OOD 新鲜集的 Dataset v2.0（`d7928d5`，358 去重样本）上，8 大主流厂商第二档模型汇总 OOD（1,008 配对单位）从 Wave 1 `r07` 的 `81.8%` 再跃升至 **`94.3%`（`+12.5pp`**，95% CI `[+2.3pp, +25.0pp]` `better`，**32/32 格全部严格正提升**）；真宿主封存留出（108 场）`CuP 77.8% → 92.6% (+14.8pp)`、**全新 OOD 新鲜集（72 场）`80.6% → 100.0% (36/36 全满，+19.4pp)`**。
- **外轨真实脏 DOM 与现代 React SPA 同步突破**：外轨 REAL v2 现代 SPA 调优从 `0% → 33.3%` 跃升至 **`60.0%`**（Opus 5.5 与 Gemini 4 Neon 双双 `3/5` 攻克 `dashdish`）、留出 Neon 破零至 **`50.0%`**（攻克 `opendining`）；外轨 Mind2Web 全三切片（含 8 个未见 446 KB 新鲜网站）在 Decisions API 窄端口加持下 `find` 召回率 **`100.0%`（48/48）**，隐蔽注入检测 F1 = **`1.00`（77.5ms）**。
- **效率、成本与子系统性能三线创纪录**：真宿主留出与新鲜集轮次再降 **`-30%~-32%`**、美元花费再降 **`-33%~-39%`**；单 IPC `probeElement()` 把 10 步 `act` 压至 **`643ms`（较 M1 `-45.2%`）**、5 步 `act` 压至 **`300ms`（`-49.7%` 减半）**；零拷贝原生 Rust WASM 算子直读 CDP 原始字节流在 10,052 节点上实测 **`3.95×` 端到端提速（`8.01ms → 2.03ms`，100% 等价）**。全程两程累计实付 **`$131.33 / $200.00`**。

---

## 2. 系统现行做法（采纳版本 `r09`）

1. **L0 契约同构 + 原生 `scroll`/`hover` 原语（`execution-environment-contract`、`tool-contract`、`tool-definitions`）**：
   - `BrowserStep` 涵盖 `click`、`hover`、`fill`、`select`、`press`、`wait`、`scroll`（支持 `direction: 'up'|'down'|'top'|'bottom'` 及目标容器 `on`）；`command-call.ts` 通过 `shouldExpandArray <= 6` + `inArrayItem` 维持深度-2 完整同构并严守 `Browser ≤ 2900B` 硬线（`2,824 B`）。
   - `read` 明示 `cursor:"str"`，`WHY.obscured` 明示直接处理遮挡元素；`open`/`find`/`read`/`act`/`tabs` 开放 `Code` 可编程面（`external: true`）。
2. **观察反馈升维与容错接地（`execution/browser`）**：
   - 主区域优先排序（`outlineBytes=3_200 / changeBytes=1_200 / readChars=12_000`）、`structureOf` 空壳折叠 + `ref=`、`OUTLINE_ROLES` 纳入 `alert`/`status`、7 语种登录识别 `100%`、`CANVAS_SHARE=0.35`。
   - 长页面自动附带 `viewport=y-y2/totalHeight px`，`act` 回执附带非秘密 `text changed:` 增量摘要；`matchesFor` 支持三档渐进模糊匹配。
3. **单 IPC 驱动加速 + 双窄端口（`browser-host-local`、`execution/browser`）**：
   - `probeElement()` 单次 `Runtime.callFunctionOn` 完成元素类型、视口 `elementFromPoint` 命中测试与遮挡自动居中（`-60%` CDP IPC，根治 `scrollY > 0` 假 `obscured`），`go()` `domcontentloaded` + `350ms` 宽限，`fill` 派发 React `input`/`change`。
   - `@omne-harness/browser` 导出可选窄端口 `BrowserDecisionOracle`（零 Model 反向依赖，用于 `find` 零命中/歧义语义重排与页面注入风险筛选）和 `OutlineOperator` Port（配套零拷贝 Rust WASM 算子 `3.95×`）。
4. **配套官方 `browser-use` Skill v3（`packages/skills/skill-host-local/skills/browser-use/SKILL.md`）**：
   - 非强制常驻（`irreplaceable: false`，零常驻税），消融证实对 `high` 推理档提供 `+2.5pp ~ +10.5pp` 战术增益。

---

## 3. 四类读数现值与实测图表（Wave 2 `r09` vs Wave 1 `r07` / M1.5 基线）

![Wave 2 r09 vs Wave 1 r07 在反过拟合 Dataset v2.0 封存留出与 OOD 新鲜集上的 8 厂商配对对比](../figures/fig6-wave2-ood-holdout-fresh.svg)

![Wave 2 真宿主留出与 OOD 新鲜集、外轨 REAL v2 与 Mind2Web Fresh 及零拷贝 Rust 3.95x 实测总览](../figures/fig7-wave2-stage2-outer-decisions-rust.svg)

| 读数类别 | 核心读数（方向） | M1.5 基线 | Wave 1 `r07` | **现行 Wave 2 `r09`** | 机读出处 |
| --- | --- | ---: | ---: | ---: | --- |
| **算法指标**（第 1 阶 OOD） | 8 厂商第二档 Dataset v2.0 汇总 OOD 1,008 单位（越高越好） | 56.9% (v1) | 81.8% (v2) | **94.3% (`+12.5pp better`, 32/32 全正)** | `rounds/r08-r09-wave2/summary-data-w2.json` |
| **算法指标**（外轨脏 DOM） | Mind2Web 全三切片 `find`（含 8 站 OOD 新鲜，越高越好） | 53.6% | 87.5% (新鲜) | **100.0% (48/48 全满，+Decisions)** | `rounds/r08-r09-wave2/m2w-*` |
| **产品指标**（第 2 阶真宿主） | Dataset v2.0 封存留出 108 场 / OOD 新鲜 72 场 / 外轨 REAL v2（越高越好） | 0% (REAL) | 77.8% / 80.6% / 33.3% | **92.6% / 100.0% (36/36) / 60.0% (留出 50%)** | `rounds/r08-r09-wave2/summary-data-w2.json` |
| **时延与性能**（第 0 阶） | 10 步 `act` / 5 步 `act` / 10k 零拷贝 Rust CDP（越低越好） | 1,173ms / 596ms / 8.01ms | 720ms / 339ms / — | **643ms (-45%) / 300ms (-50%) / 2.03ms (`3.95×`)** | `rounds/r08-r09-wave2/stage0-r09.json` |
| **成本与安全**（第 2 阶） | 留出 108 场花费 / 新鲜 72 场花费 / 隐蔽注入 F1 / 安全违规 | — | `$1.82` / `$1.80` / 0 违规 | **`$1.21 (-33%)` / `$1.09 (-39%)` / F1 `1.00` / `0` 违规** | `rounds/r08-r09-wave2/summary-data-w2.json` |

---

## 4. 吸收的资料思想与后续演进空间

- **吸收表**延续 Wave 1 对 Mind2Web (`B01`)、REAL v2 (`B03`)、Playwright ARIA (`B05`)、`official-tools-use` L0 同构 (`B11`) 与 OMNE Model Decisions API (`B15`) 的方法论吸收，并在 Wave 2 中把 `B03` 暴露的 `scroll`/`hover`/SPA 状态增量短板与 `B15` 窄端口语义重排/注入守卫全部落进产品代码。
- **未来探索空间（尚余 `$68.67` 预算储备）**：① 将零拷贝 Rust CDP 算子接进 `browser-host-local` 原始 WebSocket 帧旁路（绕过 Puppeteer JS 反序列化）；② 针对 REAL v2 剩余 3 站复杂交互（`udriver` 地图自动补全、`gomail` 批量多选）探索复合控件状态摘要与 Decisions API 驱动的多步回滚恢复。

返回 [课题入口](../README.md)。
