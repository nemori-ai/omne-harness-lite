# browser-use：技术报告（当前生效版本 `r07`）

本页是技术报告里 `browser-use` 课题的一章，**只写系统现在用的版本（`r07`，合入提交 `e5a7efe2ac`）**。逐轮实验论证、完整消融与逐例错例剖析见[方法论文](../papers/contract-isomorphism-and-causal-batching/README.md)，迭代策略与 Wave 2 路线图见[策略页](../strategy.md)，交互式可视化汇报页见 [browser-use-m2-report.html](assets/browser-use-m2-report.html)。

---

## 1. 一句话总览与三项核心结论

- **效果全线跃升（8/8 厂商零退化、0 安全违规）**：8 大主流厂商第二档模型在封存留出集 View `3/5`（496 配对单位）从 `56.9% / 56.9%` 跃升至 **`92.7%` (`med`) / `91.9%` (`high`)**（`+35.5pp`，95% 家族聚类 CI `[+12.7pp, +59.2pp]` `better`）；真宿主 6 模型 360 场全配对 `CuP` 从 `88.3% → 93.3% (+5.0pp)`；外轨 Mind2Web 留出首屏从 `0% → 41.7%`（`find` `100%`），REAL v2 现代 React SPA 破零达 `33.3%`。
- **效率与成本大幅收缩**：第 2 阶 360 场均值轮次降 **`-29.8%`**、端到端总墙钟降 **`-23.0%`**、美元成本降 **`-31.0%`**（封存留出 84 场墙钟 `-30.4%`、成本 `-37.7%`）；步形拒绝 `-91.4%`、盲目 `help` `-96.4%`、饥饿 `find` `-66.7%`。
- **性能、原生算子端口与高阶扩展准备就绪**：CDP 10 步 `act` 提速 `-38.6%`（`1,173ms → 720ms`）、异步慢脚本 `open` 提速 `-76%`（`1,513ms → 363ms`）、7 语种登录检出 `28.6% → 100%`；执行环境已开放 `OutlineOperator` Rust 算子 Port（10k 节点 100% 等价，纯计算 `1.70×`）；`Decisions API (jev-1.14)` 已通过 89ms `92.9%` 重排 Top-1 与 `1.00` 注入检出 F1 离线实证。

---

## 2. 系统现行做法（采纳版本 `r07`）

1. **L0 契约同构与因果批处理声明（`packages/tool/tool-contract` & `tool-definitions`）**：
   - `Browser.act` 在 L0 摘要中明示 5 种步形、`"str"` 类型锚点与因果/不可逆断批原则；`fieldSchema('steps')` 提供完整的 `do` 枚举与 `on: {ref, role, name, x, y}`、`text`/`option`/`key` 结构。
   - `command-call.ts` 新增 `inArrayItem` 精准展开规则（仅对数组元素内的叶子结构体放行深度 2），在不破坏既有 1,460 条 `tool-contract` 单测且守住 `Browser ≤ 2900B` 硬线的前提下，根治跨厂商步形幻觉与高推理防御性 `help` 探路。
   - `Browser` 的 `open`/`find`/`read`/`act`/`tabs` 开放 `Code` 可编程面（`external: true`，沿用逐调用放行门），`shot`/`handoff`/`signin`/`help` 保持关闭，打通与 `official-tools-use` / `Code` 的多页抓取与精确计算联动。
2. **主区域优先观察、空壳折叠结构读与 7 语种登录识别（`packages/execution/browser` & `execution-environment-contract`）**：
   - `outlineOf` 将 `navigation`/`banner`/`contentinfo` 地标内的纯 `link` 与无名噪声控件后置，保留主区域与表单交互件优先，`DEFAULT_BROWSER_POLICY` 调整为 `outlineBytes=3_200 / changeBytes=1_200 / readChars=12_000`，`OUTLINE_ROLES` 纳入 `alert`/`status` 实时反馈角色。
   - `matchesFor` (`find`) 支持多词 AND 分词匹配与非秘密字段 `value` 匹配。
   - `structureOf` 过滤 `InlineTextBox` 与无名空壳布局节点（消除现代 React/Tailwind 空 `paragraph ""` 洪水），并在所有可点击控件（含 React `<div onClick>`）上附带 `ref=`。
   - `signInFieldOf` / `isSignInSubmit` 词表覆盖全部 7 语种（`zh/en/fr/ru/ar/ja/ko`）；`CANVAS_SHARE` 校准至 `0.35`。
3. **驱动性能优化与原生 Rust 算子端口（`packages/execution/browser` & `browser-host-local`）**：
   - `reach()` 改为首测即判命中，仅在元素位移或被遮挡时等待 `50ms`；`go()` 改为 `domcontentloaded` + `350ms` 就绪宽限避免异步第三方脚本阻塞；`fill` 派发标准 `input`/`change` 事件保障 React 受控组件同步，`click` 后留 `30ms` 微稳态。
   - `@omne-harness/browser` 导出清晰 `OutlineOperator` Port（`setOutlineOperator` / `TS_OUTLINE_OPERATOR`），配套零依赖 Rust WASM 算子 `bench/rust-operator/` 经 10,052 节点 100% 等价验证（纯计算提速 `1.70×`）。
4. **官方配套 `browser-use` Skill（`packages/skills/skill-host-local/skills/browser-use/SKILL.md`）**：
   - 以按需发现的非强制常驻官方 Skill（`irreplaceable: false`，零常驻字节税）随发行交付，提供高阶因果断批、跨工具编排、`Decisions API` 辅助与防注入战术手册。

---

## 3. 四类读数现值与实测图表（`r07` vs 锚点 `c0463a1f1d`）

![8 大主流厂商第二档模型封存留出集 View 3/5 配对跃迁](../figures/fig1-holdout-8vendors.svg)

![第 2 阶真宿主 360 场全配对质量、轮次与浪费税全面收缩](../figures/fig3-stage2-pareto-efficiency.svg)

| 读数类别 | 核心读数（方向提示） | 锚点（旧） | **现行 `r07`** | 变化 | 机读出处 |
| --- | --- | ---: | ---: | ---: | --- |
| **算法指标**（第 0 阶） | 内轨重导航提纲 / Mind2Web 留出首屏 / `find` 留出 / 7 语种登录（越高越好） | 0% / 0% / 91.7% / 28.6% | **100% / 41.7% / 100% / 100%** | 全面跃升 | `rounds/r01-r06/stage0-*` |
| **算法指标**（第 1 阶留出 `3/5`） | 8 家第二档等权 `StepAcc`（`med / high`，越高越好） | 56.9% / 56.9% | **92.7% / 91.9%** | **`+35.9pp / +35.1pp`**（`better`，8/8 零退化） | `rounds/r07-final/stage1-holdout-v3-r07-final.json` |
| **产品指标**（第 2 阶真宿主） | 6 家 30 题配对 `CuP` / 14 题留出 `CuP` / 外轨 REAL v2（越高越好） | 88.3% / 78.6% / 0% | **93.3% / 81.0% / 33.3%** | **6/6 零退化，0 安全违规** | `rounds/r07-final/summary-data.json` |
| **时延与耗时**（第 0 / 2 阶） | 10 步 `act` / 异步慢脚本 `open` / 360 场墙钟 / 留出 84 场墙钟（越低越好） | 1,173ms / 1,513ms / 1,754s / 401s | **720ms / 363ms / 1,351s / 279s** | **`-38.6%` / `-76.0%` / `-23.0%` / `-30.4%`** | `rounds/r07-final/summary-data.json` |
| **Token 与成本**（第 1 / 2 阶） | 360 场美元 / 留出 84 场美元 / 拒绝·help·find 浪费税（越低越好） | `$3.40` / `$1.24` / `186·84·165` | **`$2.35` / `$0.77` / `16·3·55`** | **`-31.0%` / `-37.7%` / `-91%·-96%·-67%`** | `rounds/r07-final/summary-data.json` |

---

## 4. 吸收了哪些外部/内部资料的思想与方法

| 来源编号（见 `sources.md`） | 吸收的核心思想与方法论 | 在 OMNE `browser-use` 的落点 | 未照搬/取舍理由 |
| --- | --- | --- | --- |
| `B01` / `B02`（Mind2Web / OSWorld） | 真实脏 DOM 截断是接地第一杀手；离线 DOM 与在线交互需分阶评测 | 引入外轨 `ext-mind2web-dom`（40 页）作为第 0/1 阶照妖镜，驱动主区域排序与多词 `find` | 不照搬其脆弱 CSS 选择器，坚持 OMNE 无障碍语义 `ref=` 锚点 |
| `B03`（REAL / AGI SDK v2） | 现代 React SPA 克隆站提供确定性服务端状态核对，揭露传统静页盲区 | 引入外轨 `ext-real-v2`（9 站），直接暴露并根治 `structureOf` 空壳洪水与 React `fill` 事件同步 | 其余 4 站暴露的 `scroll`/`hover` 缺口纳入 Wave 2 正式原语升级 |
| `B05` / `B06`（Playwright ARIA Snapshot / Browser-Use） | 语义无障碍树压缩远省于纯截图；交互前后结构差分反馈减少重复读页 | 保留 OMNE `outline` + `changesBetween` 轻量回执，新增 `alert`/`status` 实时反馈角色 | 不走每步强制全页截图的高延迟/高费用路线，以 `vision_abuse` 税严控 |
| `B11`（`official-tools-use` L0 契约同构） | L0 菜单签名与 JSON Schema 任何错位都会在高推理档位诱发防御性 `help` | 在 `command-call.ts` 引入 `inArrayItem` 精准深度-2 叶子展开，将 `help` 探路压低 `95.2%` | 严格限定在数组元素内叶子结构体，确保零破坏既有工具契约压缩 |
| `B15`（OMNE Model Decisions API） | 轻量专用决策模型（~80–90ms）适合高并发候选重排与二元风险守卫 | 实测 `typesafe/jev-1.14` 达成 `92.9%` 重排 Top-1 与 `1.00` 注入 F1，设计 Wave 2 窄端口接入 | 守住 Execution→Model 依赖边界，不直接硬耦合 Model 实现 |

---

## 5. 已知局限与下阶段路线图（详见 [strategy.md](../strategy.md)）

1. **反过拟合数据集 2.0 升级（立即执行）**：当前内轨已有 `56%–67%` 题目被全员 0 错误掌握，马上重新划分难度档位、淘汰饱和简单题、注入高难复杂新题、汰换部分留出集并补齐全新 OOD `fresh` 新鲜集。
2. **原生 `scroll` / `hover` 交互原语（Wave 2 第一梯度）**：补齐现代 React SPA（REAL v2 余下 4 站）与长页懒加载交互短板，并输出视口滚动位置提示与 `act` 文本变更回执。
3. **Decisions API 窄端口集成（Wave 2 第二梯度）**：将 `typesafe/jev-1.14` 通过 Execution 侧可选窄端口接入 `Browser.find` 语义重排回退与页面提示词注入/不可逆高危哨兵，用完剩余 `$121.37` 预算继续爬山至新帕累托前沿。

返回 [课题入口](../README.md)。
