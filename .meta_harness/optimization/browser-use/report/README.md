# browser-use：技术报告（当前生效版本 `r07`）

本页是技术报告里 `browser-use` 课题的一章，**只写系统现在用的版本（`r07`）**。逐轮实验与消融论证见[方法论文](../papers/contract-isomorphism-and-causal-batching/README.md)与[台账](../rounds/README.md)。

## 1. 系统现行做法（采纳版本 `r07`）

1. **L0 契约同构与因果批处理声明（`packages/tool/tool-contract` & `tool-definitions`）**：
   - `Browser.act` 在 L0 摘要中明示 5 种步形、`"str"` 类型锚点与因果/不可逆断批原则；`fieldSchema('steps')` 提供完整的 `do` 枚举与 `on: {ref, role, name, x, y}`、`text`/`option`/`key` 结构。
   - `command-call.ts` 新增 `inArrayItem` 精准展开规则（仅对数组元素内的叶子结构体放行深度 2），在不破坏任何既有声明压缩规则且守住 `Browser ≤ 2900B` 硬线的前提下，根治跨厂商（含中小模型）的步形幻觉与高推理防御性 `help` 探路。
   - `Browser` 的 `open`/`find`/`read`/`act`/`tabs` 开放 `Code` 可编程面（`external: true`，沿用逐调用放行门），`shot`/`handoff`/`signin`/`help` 保持关闭，打通与 `official-tools-use` / `Code` 的多页抓取与精确计算联动。
2. **主区域优先观察、空壳折叠结构读与 7 语种登录识别（`packages/execution/browser` & `execution-environment-contract`）**：
   - `outlineOf` 将 `navigation`/`banner`/`contentinfo` 地标内的纯 `link` 与无名噪声控件后置，保留主区域与表单交互件优先，`DEFAULT_BROWSER_POLICY` 调整为 `outlineBytes=3_200` / `changeBytes=1_200` / `readChars=12_000`，`OUTLINE_ROLES` 纳入 `alert`/`status` 实时反馈角色。
   - `matchesFor` (`find`) 支持多词 AND 分词匹配与非秘密字段 `value` 匹配。
   - `structureOf` 过滤 `InlineTextBox` 与无名空壳布局节点（解决现代 React/Tailwind 空 `paragraph ""` 洪水），并在所有可点击控件（含 React `<div onClick>`）上附带 `ref=`。
   - `signInFieldOf` / `isSignInSubmit` 词表覆盖全部 7 语种（`zh/en/fr/ru/ar/ja/ko`）；`CANVAS_SHARE` 校准至 `0.35`。
3. **驱动性能优化与原生 Rust 算子端口（`packages/execution/browser` & `browser-host-local`）**：
   - `reach()` 改为首测即判命中，仅在元素位置仍在移动或被遮挡时等待 `50ms`；`go()` 改为 `domcontentloaded` + 短 `350ms` 就绪宽限避免异步第三方脚本阻塞；`fill` 派发标准 `input`/`change` 事件保障 React 受控组件同步，`click` 后留 `30ms` 微稳态。
   - `@omne-harness/browser` 导出清晰 `OutlineOperator` Port（`setOutlineOperator` / `TS_OUTLINE_OPERATOR`），配套零依赖 Rust WASM 算子 `bench/rust-operator/` 经 10,052 节点 100% 等价验证（纯计算提速 `1.70×`）。
4. **官方配套 `browser-use` Skill（`packages/skills/skill-host-local/skills/browser-use/SKILL.md`）**：
   - 以按需发现的非强制常驻官方 Skill（`irreplaceable: false`，零常驻税）随发行交付，提供高阶因果断批、跨工具编排、`Decisions API` 辅助与防注入战术手册。

## 2. 四类读数现值（`r07` vs 锚点 `c0463a1f1d`，2026-12-19 实测）

| 读数类别 | 核心读数 | 锚点（旧） | **现行 `r07`** | 变化 | 来源 |
| --- | --- | ---: | ---: | ---: | --- |
| 算法指标（第 0 阶） | 内轨重导航提纲 / 外轨 Mind2Web 留出首屏 / `find` 留出 / 7 语种登录 | 0% / 0% / 91.7% / 28.6% | **100% / 41.7% / 100% / 100%** | 全面跃升 | `rounds/r01-r06/stage0-*` |
| 算法指标（第 1 阶留出 View 3/5） | 8 家第二档等权 `StepAcc`（`med / high`） | 56.9% / 56.9% | **92.7% / 91.9%** | **`+35.9pp / +35.1pp`**（95% CI `[+12.7, +59.2]` `better`，8/8 零退化） | `rounds/r07-final/stage1-holdout-v3-r07-final.json` |
| 产品指标（第 2 阶 360 场 + 留出 + 外轨） | 6 家 Roll 组 30 题配对 `CuP` / 14 题留出 3 家 `CuP` / 外轨 REAL v2（Opus & Neon） | 88.3% / 78.6% / 0% | **93.3% (+5.0pp) / 81.0% / 33.3% (2/6)** | **6/6 模型零退化，0 违规** | `rounds/r07-final/` |
| 时延与耗时（第 0 / 2 阶） | 10 步 `act` / 异步慢脚本 `open` / 6 家 180 场总墙钟 / 留出 42 场墙钟 | 1,173ms / 1,513ms / 1,753.7s / 401.3s | **612–720ms / 363ms / 1,351.1s / 279.2s** | **`-39%~-48%` / `-76%` / `-23.0%` / `-30.4%`** | `stage0-r06.json` |
| Token 与成本（第 1 / 2 阶） | 6 家 180 场总花费 / 留出 42 场花费 / 6 家拒绝与 help 与 find | `$3.40` / `$1.24` / `186` 拒 · `84` help · `165` find | **`$2.35 (-31%)` / `$0.77 (-38%)` / `16` 拒 (-91%) · `3` help (-96%) · `55` find (-67%)** | 全线大幅收缩（M2 累计实付 `$78.64 / $200`） | `rounds/r07-final/` |

## 3. 已知局限与下阶段路线图

1. **原语缺口（待单开产品设计卡）**：外轨 REAL v2 现代 React 克隆站仍有 4/6 未过，主因是缺少 `scroll` / `hover` 交互原语；待走正式产品设计评审扩展。
2. **Decisions API 深度集成（待单开跨域设计卡）**：本程已实测 `typesafe/jev-1.14` 89ms / `$0.000048` 达成 Mind2Web 候选重排 Top-1 `92.9%` / Top-3 `100%` 及注入检测 F1 `1.00`，下一步可设计 Execution→Model 可选语义重排与安全守卫端口。
3. **Rust 算子零拷贝演进**：当前 `OutlineOperator` Port 已就绪；待未来需要把 CDP 原始字节流直接送入 Rust 解析时再接零拷贝原生绑定，避免 JS 序列化往返开销。

返回 [课题入口](../README.md)。
