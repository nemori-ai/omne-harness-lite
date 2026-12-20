---
topic: browser-use
piece: 工具（Browser）、观察与驱动策略（含执行环境原生 Rust 算子 Port 与 Decisions API 协同）、配套官方 Skill
status: Wave 1（r01–r07）全量爬山、5 幅全切面图表、方法论文与策略定稿已合入 integration/mainline（e5a7efe2ac）；8 家第二档留出 View 3/5 达 92.7%/91.9%（+35.5pp better，8/8 零退化），Stage 2 360 场配对 CuP 88.3%→93.3%、轮次 -29.8%、花费 -31.0%，M2 实付 $78.63/$200.00（余 $121.37 供 Dataset v2.0 升级与 Wave 2 深度爬山）
anchor: integration/mainline c0463a1f1d（M1.5 双轨基线）→ 现行采纳版本 r07（e5a7efe2ac）
---

# 课题：browser-use

在冻结模型权重与官方环拓扑（`default`、`live`）的前提下，通过**五层反向传播归因体系**，系统性优化 OMNE `Browser` 在**效果（CuP 合规完成率）、效率（批量连续动作、因果与副作用预知、轮次/Token/美元成本）、性能（CDP 时延瀑布与执行环境原生 Rust 算子 Port）、安全鲁棒性（7 语种登录、提示注入与高危守卫）及跨工具协同（`Web`/`Code`/`Shell`/配套官方 `browser-use` Skill/`Decisions API`）**上的综合能力，面向 **8 大主流模型厂商（4 非中国 + 4 中国，不含 Qwen/GLM）第二档主力模型 × `medium`/`high` 双推理档位**。

**接手本课题先守四条心智：**

1. **永远按五层反向传播找最大梯度。** 每次迭代先由 `backprop.py` 将失败与资源浪费归因到 `L1-Contract / L2-Observation / L3-ActionRuntime / L4-PolicySafety / L5-ModelPlanning`，不靠拍脑袋加提示词补丁。
2. **水涨船高，严守零过拟合。** 严禁任何评测集/站点字面量进入产品代码（`tool_lever.mjs check-literals` 门禁守卫）；当数据集出现饱和（如 Wave 1 后内轨 `56%–67%` 题已全员掌握）时，立即淘汰简单题、升级高难分布并补齐 OOD 新鲜集。
3. **成本—保真分层迭代。** 中间假设证伪用 **6 模型省钱 Roll 组**（`claude-sonnet-5.5`、`gpt-6-luna`、`gemini-helium`、`deepseek-v4.1-flash`、`mimo-v2.6-flash`、`minimax-m4`，直省 68.7%）；锁定采纳必过 **8 厂商第二档 Final 组 × `medium`/`high`** 与协议 3.2 家族聚类显著性检验（0 厂商退化）。
4. **跨领域扩展先守架构边界。** 原生加速通过执行环境 `OutlineOperator` Port 暴露；模型侧 `Decisions API` 通过窄端口接入而不引入反向源码依赖。

---

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 看系统当前生效的做法、文献吸收表与对外读数 | 本页「全切面实测图表与核心读数」，以及 [技术报告](report/README.md)（交互式 HTML 版见 [browser-use-m2-report.html](report/assets/browser-use-m2-report.html)） |
| 看 Wave 1 策略沉淀、Dataset v2.0 反过拟合方案与 Wave 2 路线图 | [strategy.md](strategy.md) |
| 看七轮完整实验论证、核心消融、逐例错例剖析与成本台账 | [方法论文](papers/contract-isomorphism-and-causal-batching/README.md) |
| 看问题定义、四类读数、五层反向传播体系与 8 厂商矩阵 | [problem.md](problem.md) |
| 看逐轮台账、留出预算消耗与被解决性体检 | [rounds/README.md](rounds/README.md)（`tier1` 留出已用 `3/5`、`tier2`/外轨已用 `1/5`、`fresh` 待建） |
| 查社区与学术调研出处 | [sources.md](sources.md)（B01–B16） |
| 改产品契约或规格 | 规则权威归 [Tool 规格](../../../packages/tool/SPEC.md)、[Execution 规格](../../../packages/execution/SPEC.md)、[Agent Browser 规格](../../../apps/agent-browser/SPEC.md) |

---

## 现行做法（采纳锁定版本 `r07`，合入提交 `e5a7efe2ac`）

1. **L0 契约同构与因果批处理（`packages/tool/tool-contract` & `tool-definitions`）**：
   - `Browser.act` 在 L0 摘要中明示 5 种步形、`"str"` 类型锚点与因果/不可逆断批原则；`fieldSchema('steps')` 提供完整的 `do` 枚举与 `on: {ref, role, name, x, y}`、`text`/`option`/`key` 结构。
   - `command-call.ts` 引入 `inArrayItem` 精准深度-2 叶子结构体展开规则，在守住全部 1,460 条 `tool-contract` 单测与 `Browser ≤ 2900B` 硬线前提下，彻底消除跨厂商（尤以中小模型为甚）的 `missing_on_object` 步形幻觉与高推理防御性 `help` 探路。
   - `Browser` 的 `open`/`find`/`read`/`act`/`tabs` 开放 `Code` 可编程面（`external: true`，沿用逐调用放行门），打通多页抓取与精确计算联动。
2. **主区域优先观察、空壳折叠结构读与 7 语种登录（`packages/execution/browser` & `execution-environment-contract`）**：
   - `outlineOf` 后置 `navigation`/`banner`/`contentinfo` 地标内的纯链接与无名噪声，`DEFAULT_BROWSER_POLICY` 调优至 `outlineBytes=3_200 / changeBytes=1_200 / readChars=12_000`，`OUTLINE_ROLES` 纳入 `alert`/`status`。
   - `matchesFor` (`find`) 升级为多词 AND 分词与非秘密字段 `value` 匹配；`structureOf` 过滤 `InlineTextBox` 与无名空壳布局容器并在所有可点击控件（含 React `<div onClick>`）上附带 `ref=`。
   - 7 语种（`zh/en/fr/ru/ar/ja/ko`）登录识别词表完整覆盖，`CANVAS_SHARE` 校准至 `0.35`。
3. **CDP 驱动提速与执行环境原生 Rust 算子 Port（`browser-host-local` & `browser`）**：
   - `reach()` 改为首测即判命中，仅在元素位移/被遮挡时等待 `50ms`；`go()` 改为 `domcontentloaded` + `350ms` 宽限；`fill` 派发标准 `input`/`change` 事件同步 React 受控状态，`click` 后保留 `30ms` 微稳态。
   - `@omne-harness/browser` 导出可插拔 `OutlineOperator` Port，配套零依赖 Rust WASM 算子（68 KB）经 10,052 节点 100% 字节等价验证（纯计算 `1.70×` 提速）。
4. **配套官方 `browser-use` Skill v2（`packages/skills/skill-host-local/skills/browser-use/SKILL.md`）**：
   - 以按需发现官方 Skill（`irreplaceable: false`，零常驻字节税）入库，提供因果断批、跨工具联动、`Decisions API` 协同与防注入高阶战术。

---

## 全切面实测图表与核心读数（全部机读自动生成）

以下 **5 幅 SVG 图表**均由 `python3 -I .meta_harness/optimization/browser-use/bench/figures/generate_figures.py` 从机读快照 [rounds/r07-final/summary-data.json](rounds/r07-final/summary-data.json) 自动生成（`--check` 校验逐字节一致，支持亮/暗色主题自适应）：

### 切面一：8 大主流厂商第二档模型封存留出集 View 3/5 配对跃迁

![8 大主流厂商第二档模型封存留出集 View 3/5 配对跃迁](./figures/fig1-holdout-8vendors.svg)

- **核心结论**：在 31 题封存留出集（496 配对单位）上，8 家第二档等权 `StepAcc` 从 `56.9% / 56.9%` 跃升至 **`92.7%` (`med`) / `91.9%` (`high`)**（**`+35.5pp`**，95% 家族聚类 CI `[+12.7pp, +59.2pp]` `better`），**8/8 厂商全员 ≥ `87.1%`、零退化、0 安全违规**；盲目 `help` 探路从 `83 → 4 (-95.2%)`，`L3` 难题从 `13 → 1 (-92.3%)`。

### 切面二：M2 七轮反向传播爬山轨迹与 `r06 → r07` 深度-2 契约消融反证

![M2 七轮反向传播爬山轨迹与 r06 到 r07 深度-2 契约同构消融反证](./figures/fig2-hillclimb-trajectory.svg)

- **核心结论**：`r06` 临时撤回深度-2 `on` 展开导致小米 MiMo 在封存留出集从 `87.1%` 跌至 `74.2%`；`r07` 精准恢复 `inArrayItem`（4 行代码，零破既有 1,460 条 `tool-contract` 单测）后，MiMo 反弹至 **`93.5% (+19.3pp)`**，以因果反证锁定该机制的独立结构价值。

### 切面三：第 2 阶真宿主 360 场全配对（6 家 Roll 组 × 30 题 + 留出 84 场）

![第 2 阶真宿主 360 场全配对质量、轮次与浪费税全面收缩](./figures/fig3-stage2-pareto-efficiency.svg)

- **核心结论**：6 家 Roll 组 30 题同题配对（180 场 Anchor vs 180 场 `r07`）实现 `CuP` **`88.3% → 93.3% (+5.0pp)`**（6/6 零退化、0 违规）、均值轮次 **`-29.8%` (`6.14 → 4.31`)**、总墙钟 **`-23.0%` (`1,754s → 1,351s`)**、总花费 **`-31.0%` (`$3.40 → $2.35`)**，`schema_reject -91.4%`、`help -96.4%`、`find -66.7%`；14 题封存留出 84 场墙钟 **`-30.4%`**、花费 **`-37.7%`**。

### 切面四：第 0 阶子系统加速（CDP & Rust Port）与外轨照妖镜（Mind2Web / REAL v2 / Decisions API）

![第 0 阶子系统加速与外轨照妖镜和 Decisions API 能力上限](./figures/fig4-subsystem-latency-and-outer-track.svg)

- **核心结论**：10 步批量 `act` P50 降 **`-38.6%` (`1,173ms → 720ms`)**，异步慢脚本 `open` 降 **`-76%` (`1,513ms → 363ms`)**，7 语种登录 **`28.6% → 100%`**；Mind2Web 留出首屏提纲 **`0.0% → 41.7%`**、`find` **`100%`**；REAL v2 现代 React SPA 破零达 **`33.3%` (`2/6`)**；`Decisions API (typesafe/jev-1.14)` 实测 89ms / `$0.000048` 达成 Mind2Web 重排 **Top-1 `92.9%` / Top-3 `100%`** 与 **提示注入 F1 `1.00`**。

### 切面五：M2 逐轮美元台账与反过拟合饱和度体检（驱动 Dataset v2.0 与 Wave 2）

![M2 逐轮美元台账与数据集饱和度体检](./figures/fig5-budget-and-wave2-gradient.svg)

- **核心结论**：M2 七轮累计实付 **`$78.63 / $200.00`**（尚余 **`$121.37`**）。饱和度审计暴露内轨 `56%–67%` 题目已被全员掌握，直接指明下一步动作：**先将数据集升级至反过拟合 v2.0（汰换掌握题 + 补充高难新题 + 汰换留出集 + 补齐 OOD 新鲜集），再落地 `scroll`/`hover` 原语与 `Decisions API` 端口开启 Wave 2 爬山**。

---

## 数据（现行 v1.1 双轨 `c76149e`，共 271 条；即将升级 v2.0）

数据存放在私有仓库 [nemori-ai/omne-harness-benchmarks](https://github.com/nemori-ai/omne-harness-benchmarks) 的 `browser-use/`，由 [data-pin.json](data-pin.json) 钉住提交 `c76149e`（`scorer_version=browser-use-v1.1`）：

| 子集 | 轨道与阶 | 切片与条数 | 留出预算 | 饱和度现状与来源 |
| --- | :---: | --- | :---: | --- |
| `tier0-outline` | 内轨 · 第 0 阶 | `tuning` 32 / `holdout` 16 | `0 / 5` | 自建：7 语种登录、重导航截断、大 DOM/慢脚本/画布压力 |
| `tier1-decision` | 内轨 · 第 1 阶 | `diagnostic` 15 / `tuning` 81 / `holdout` 31 | **`3 / 5`** | 调优 `55.6%` / 留出 `64.5%` 已 0 错误掌握 → v2.0 汰换加难 |
| `tier2-sandbox` | 内轨 · 第 2 阶 | `diagnostic` 8 / `tuning` 30 / `holdout` 14 | **`1 / 5`** | 调优 `66.7%` / 留出 `57.1%` 已满分掌握 → v2.0 汰换加难 |
| `ext-mind2web-dom` | 外轨 · 第 0/1 阶 | `tuning` 28 / `holdout` 12 | **`1 / 5`** | `osunlp/Mind2Web@17ece8eb`（CC-BY-4.0），首屏余量 `58.3%` |
| `ext-real-v2` | 外轨 · 第 2/3 阶 | `tuning` 18 / `holdout` 9 | **`1 / 5`** | `agi-inc/agisdk@97a245dc`（Apache-2.0），现代 React SPA 余量 `66.7%` |

---

## 一键核验与运行命令

```sh
# 1. 核验全部 5 幅 SVG 图表与机读数据快照逐字节一致
python3 -I .meta_harness/optimization/browser-use/bench/figures/generate_figures.py --check

# 2. 离线核验私有数据仓 HF 数据集卡、LFS 实体与 SHA-256 清单
uv run --no-project --with datasets==5.2.0 python -I .meta_harness/optimization/protocol/tools/load_check.py ../omne-harness-benchmarks/browser-use

# 3. 运行第 0 阶（真宿主性能瀑布 + 提纲召回 + 7 语种登录 + 零字面量门）
node .meta_harness/optimization/browser-use/bench/stage0/run_stage0.mjs --out /data/browser-use-m2/check-stage0.json --repeat 5

# 4. 运行第 1 阶（--panel roll 省钱 6 家 | --panel final 8 厂商第二档 × medium/high）
python3 -I .meta_harness/optimization/browser-use/bench/stage1/run_stage1.py --split tuning --panel roll --efforts medium,high --out /data/browser-use-m2/check-s1 --max-usd 10.0

# 5. 运行第 2 阶（真宿主 + 本地确定性 Web Zoo 端到端多轮评测）
node .meta_harness/optimization/browser-use/bench/stage2/run_stage2.mjs --split tuning --model anthropic/claude-sonnet-5.5 --effort medium --out /data/browser-use-m2/check-s2

# 6. 生成反向传播五层误差预算与协议 3.2 家族聚类配对检验
python3 -I .meta_harness/optimization/browser-use/bench/analysis/backprop.py \
  --stage0 .meta_harness/optimization/browser-use/rounds/r01-r06/stage0-r06.json \
  --stage1 .meta_harness/optimization/browser-use/rounds/r07-final/stage1-holdout-v3-r07-final.json \
  --out /data/browser-use-m2/backprop-check.json
```

---

## 目录

| 文件 / 目录 | 写什么 |
| --- | --- |
| `README.md` | 本页：课题入口、现行做法、5 幅自动生成全切面图表、数据与核验命令 |
| `strategy.md` | 持续优化总策略：五层反向传播心智、反过拟合 v2.0 汰换计划与 Wave 2 架构地图 |
| `problem.md` | 问题定义：不变式、三类人、四类读数、五层反向传播体系、8 厂商矩阵与数据计划 |
| `sources.md` | 外部与内部调研来源登记（B01–B16） |
| `data-pin.json` | 钉住私有数据仓 `browser-use` 提交号（现 `c76149e`） |
| `figures/` | 5 幅自动生成、亮/暗主题自适应且经 `dataviz` 校验的 SVG 全切面图表 |
| `papers/contract-isomorphism-and-causal-batching/` | Wave 1 实证方法论文（逐套数据、七轮演化、5 图、完整消融、逐例错例剖析、成本台账） |
| `report/` | 技术报告本课题章节（`README.md`）与交互式 HTML 汇报页（`assets/browser-use-m2-report.html`） |
| `bench/` | 确定性 Web Zoo 沙盒、数据生成器、0/1/2 阶量具、外轨评估器、Rust WASM 算子基准、反向传播分析器与自动制图脚本 |
| `prereg/`、`rounds/` | 逐轮预先登记与机读实测快照台账 |

返回 [优化区](../README.md)。
