---
topic: official-tools-use
piece: 工具
status: 八轮跨家族爬山（reopen-r1..r8）、四次独立 opus 反过拟合盲审（0 OVERFIT）与封存留出集（View 2/5）+ 全新七语种多轮 OOD 新鲜集（View 1/1）全五档盲测终验完成；正式采纳锁定版本 v8（f2b70ec374）
anchor: 最新联调轨道头 117f4d4714（mainline-v0 基线，26 个官方工具）→ 现行采纳版本 v8（f2b70ec374：26 工具 L0/Schema 100% 顶层同构与标量联合/叶子结构体保留、pi-ai-kimi 四档恒等推理映射、dsh 三大运行时韧性机制）
---

# 课题：official-tools-use

工具是 agent 与世界之间唯一的双向通道。本课题在冻结模型权重与冻结官方执行环拓扑（`default`、`live`）的前提下，将 OMNE 全部 **26 个官方工具**（及关联模型推理档位线级映射）优化到 **模型无关、系统提示词无关、场景无关，且随推理强度提升单调不退化**。

**接手本课题先守四条心智：**

1. **面向通用 agent，不按领域定制工具。** 12 个业务领域与 7 种语言是测试维度，不是定制维度；严禁任何评测集名、世界名或经验数字阈值混入产品工具定义（由 `tool_lever.mjs check-literals` 编译门强制拦截，见[问题定义 1.1](problem.md#11-面向通用-agent不是专家-agent)）。
2. **工具要自解释，不靠系统提示词喂教案。** 量具里的通用 agent 定义不含逐工具用法指导，用系统提示词补偿差 $\Delta$ 检验工具自解释度（见[问题定义 1.2](problem.md#12-工具要自解释)）。
3. **随推理档位提升有爬升空间的题应爬升，信息完备的题不退化。** 用户为高推理档位付费，L0 菜单签名与 JSON Schema 的任何不一致都会在 `high / xhigh / max` 档诱发防御性只读探路（见[问题定义 1.7](problem.md#17-推理强度单调不退化reopen-r6-起)）。
4. **一个工具是一次把东西移出每轮重读上下文的交易，代价是发现、保真、未知三笔税。** 见方法论文[上下文经济学](papers/context-economics/README.md)与[契约同构、运行时核实与推理强度单调性](papers/schema-isomorphism-and-effort-monotonicity/README.md)。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 看系统当前生效的做法、吸收表与已知局限 | 本页「现行做法与全切面实测图表」，以及[技术报告](report/README.md) |
| 看八轮完整实验论证、七组消融与逐例错例复盘 | 实证方法论文[契约同构、运行时核实与推理强度单调性](papers/schema-isomorphism-and-effort-monotonicity/README.md)；理论模型论文[上下文经济学](papers/context-economics/README.md) |
| 开始下一轮爬山或核验剩余留出预算 | 本页「怎样爬与一键核验」，再读 [problem.md](problem.md)、[coverage.md](coverage.md) 与 [rounds/README.md](rounds/README.md)（留出集 `bench-a.holdout` 已用 `2/5` 次，余 `3/5` 次） |
| 查外部学术与工业界文献出处 | [sources.md](sources.md)（含 `D71` `deepseek-harness`、`H17` Schema 消融、`A41/A42` 多语言定论等） |
| 改工具、上下文或模型契约的产品权威正文 | 规则权威不在本区，在 [Tool 的规格](../../../packages/tool/SPEC.md)、[Context 的规格](../../../packages/context/SPEC.md)、[Model 的规格](../../../packages/model/SPEC.md) |

## 现行做法（采纳版本 `v8`）

1. **26 个官方工具与四档恒等推理映射**：原 `Video` 已合入 `Files.open`（省区间探时长/字节/音轨，带区间感知画面与音频），`Ask` 含 `ask`（多选题卡）与 `form`（结构化表单，`secret=true` 必填同源 `destination` 并返回单轮有效的 `secret-ref:` 记号交 `Tools.execute` 原样传递）；`pi-ai-kimi` 恢复 `{low, medium, high, xhigh}` 四档恒等映射。
2. **三层同构渐进式 Schema 契约（`command-call.ts`）**：无 `help` 工具按 `maxDepth = 4` 完整展开并保留可选字段 `minLength`；带 `help` 工具不展开 `help` 分支，在 `maxDepth = 0` 下实现 **L0 菜单签名与 `params.anyOf` 顶层属性 100% 同构（`50 → 0` 缺失字段）**，并保留标量联合（`scalarUnion`）、一层必填小结构体与一层标量叶子结构体（`smallLeafStruct`），总声明体积 `65,003` B（说明散文压缩 `27.3%`）。
3. **`deepseek-harness` 三大运行时韧性机制**：写操作 `unknown` 后独立 `files.stat` 版本比对核实、`BkgToolCalls.output` 超限保底保留 `next` 游标与 `Shell` 短流剩余字节注水让渡、`Code` 异常结束显式列出已完成子调用序号及可编程工具 `ProgramCallFailure` 全覆盖。

---

## 全切面实测图表与核心读数（7 大官方模型家族 × 全 5 档推理）

以下 **5 幅全切面 SVG 图表**与 **3 张汇总表**全部由 `python3 -I .meta_harness/optimization/official-tools-use/bench/papers.py` 从机读结果快照 `rounds/reopen-r8/summary-data.json` 自动生成（`--check` 校验逐字节一致，支持亮色与暗色主题自适应）：

### 切面一：跨基准零过拟合总览、分布外五档单调曲线与三类错因消解

![跨基准零过拟合总览、五档分布外曲线与错因消解](./figures/overview-progression.svg)

- **核心结论**：在 `v8` 代码冻结并写定[终验预先登记](prereg/reopen-r8-holdout-fresh.md)后，**封存留出集（View `2/5`，42 题）**与**全新构造的七语种多轮 OOD 新鲜集（View `1/1`，34 题）**在全部 5 个推理档位上的净增益（留出 **`+11.56pp ~ +15.65pp`**，OOD 新鲜集 **`+16.81pp ~ +23.53pp`**）全面反超基础调优集（`+7.06pp ~ +9.25pp`），10 / 10 个分布外五档比较格的 95% 家族聚类置信区间全部严格大于 `0`（判定 `better`）。

<!-- table:ood_5tier_main -->
| 评测集与切片 | 推理档位 | `mainline-v0` | **现行 `v8`** (`base85` 为 `v7` 基座) | 配对净增益 (95% 家族聚类区间) | 协议判定 | `v8` 护栏题 / 爬升题 | 防御探路 `hedge` (`v0 → v8`) |
| --- | :---: | ---: | ---: | ---: | :---: | ---: | ---: |
| **封存留出集 View 2/5** (`42题×7家=294/档`) | `low` | `76.53%` (225/294) | **`88.10%` (259/294)** | **`+11.56pp`** (`[+4.08, +20.07]`) | `better` | `94.39%` / `75.51%` | `30 → 12` |
| **封存留出集 View 2/5** (`42题×7家=294/档`) | `medium` | `73.81%` (217/294) | **`88.44%` (260/294)** | **`+14.63pp`** (`[+6.80, +23.13]`) | `better` | `94.90%` / `75.51%` | `36 → 16` |
| **封存留出集 View 2/5** (`42题×7家=294/档`) | `high` | `70.07%` (206/294) | **`85.71%` (252/294)** | **`+15.65pp`** (`[+7.48, +24.15]`) | `better` | `93.88%` / `69.39%` | `51 → 19` |
| **封存留出集 View 2/5** (`42题×7家=294/档`) | `xhigh` | `68.37%` (201/294) | **`84.01%` (247/294)** | **`+15.65pp`** (`[+8.84, +23.13]`) | `better` | `90.31%` / `71.43%` | `55 → 22` |
| **封存留出集 View 2/5** (`42题×7家=294/档`) | `max` | `65.99%` (194/294) | **`80.61%` (237/294)** | **`+14.63pp`** (`[+6.80, +22.45]`) | `better` | `88.78%` / `64.29%` | `58 → 28` |
| **全新 OOD 新鲜集 View 1/1** (`34题×7家=238/档`) | `low` | `72.27%` (172/238) | **`89.08%` (212/238)** | **`+16.81pp`** (`[+7.98, +26.89]`) | `better` | `84.03%` / `94.12%` | `29 → 11` |
| **全新 OOD 新鲜集 View 1/1** (`34题×7家=238/档`) | `medium` | `64.71%` (154/238) | **`87.82%` (209/238)** | **`+23.11pp`** (`[+13.03, +34.03]`) | `better` | `84.03%` / `91.60%` | `41 → 15` |
| **全新 OOD 新鲜集 View 1/1** (`34题×7家=238/档`) | `high` | `67.65%` (161/238) | **`86.55%` (206/238)** | **`+18.91pp`** (`[+9.66, +29.41]`) | `better` | `80.67%` / `92.44%` | `48 → 19` |
| **全新 OOD 新鲜集 View 1/1** (`34题×7家=238/档`) | `xhigh` | `62.18%` (148/238) | **`85.71%` (204/238)** | **`+23.53pp`** (`[+13.03, +34.45]`) | `better` | `77.31%` / `94.12%` | `58 → 24` |
| **全新 OOD 新鲜集 View 1/1** (`34题×7家=238/档`) | `max` | `60.50%` (144/238) | **`81.09%` (193/238)** | **`+20.59pp`** (`[+10.50, +31.51]`) | `better` | `73.95%` / `88.24%` | `65 → 32` |
| **分布外盲测总集 (留出+新鲜)** (`76题×7家=532/档`) | `low` | `74.62%` (397/532) | **`88.53%` (471/532)** | **`+13.91pp`** (`[+7.71, +20.30]`) | `better` | `90.48%` / `85.71%` | `59 → 23` |
| **分布外盲测总集 (留出+新鲜)** (`76题×7家=532/档`) | `medium` | `69.74%` (371/532) | **`88.16%` (469/532)** | **`+18.42pp`** (`[+11.84, +25.19]`) | `better` | `90.79%` / `84.33%` | `77 → 31` |
| **分布外盲测总集 (留出+新鲜)** (`76题×7家=532/档`) | `high` | `68.98%` (367/532) | **`86.09%` (458/532)** | **`+17.11pp`** (`[+10.90, +23.50]`) | `better` | `88.89%` / `82.03%` | `99 → 38` |
| **分布外盲测总集 (留出+新鲜)** (`76题×7家=532/档`) | `xhigh` | `65.60%` (349/532) | **`84.77%` (451/532)** | **`+19.17pp`** (`[+12.97, +25.56]`) | `better` | `85.40%` / `83.87%` | `113 → 46` |
| **分布外盲测总集 (留出+新鲜)** (`76题×7家=532/档`) | `max` | `63.53%` (338/532) | **`80.83%` (430/532)** | **`+17.29pp`** (`[+11.09, +23.68]`) | `better` | `83.17%` / `77.42%` | `123 → 60` |
| 高难挑战调优集 `hard-*` (`34题×7家=238/档`) | `low` | `73.95%` (176/238) | **`85.71%` (204/238)** | **`+11.76pp`** (`[+3.36, +20.59]`) | `better` | `92.86%` / `84.18%` | `21 → 11` |
| 高难挑战调优集 `hard-*` (`34题×7家=238/档`) | `medium` | `70.59%` (168/238) | **`86.13%` (205/238)** | **`+15.55pp`** (`[+6.72, +24.79]`) | `better` | `92.86%` / `84.69%` | `35 → 14` |
| 高难挑战调优集 `hard-*` (`34题×7家=238/档`) | `high` | `71.43%` (170/238) | **`83.61%` (199/238)** | **`+12.18pp`** (`[+3.36, +22.27]`) | `better` | `90.48%` / `82.14%` | `39 → 18` |
| 高难挑战调优集 `hard-*` (`34题×7家=238/档`) | `xhigh` | `66.81%` (159/238) | **`81.09%` (193/238)** | **`+14.29pp`** (`[+6.30, +23.11]`) | `better` | `85.71%` / `80.10%` | `45 → 23` |
| 高难挑战调优集 `hard-*` (`34题×7家=238/档`) | `max` | `62.61%` (149/238) | **`78.57%` (187/238)** | **`+15.97pp`** (`[+6.30, +26.47]`) | `better` | `85.71%` / `77.04%` | `54 → 26` |
<!-- /table -->

### 切面三：双角色单调性解耦（护栏题 vs 爬升题）与七大高难/运行时机制增益

![推理单调性双角色解耦与七大高难/运行时机制增益](./figures/guard-vs-climb-monotonicity.svg)

- **核心结论**：信息完备的 `non_degradation_guard` 护栏题在分布外 `low → medium` 正向微升（`90.48% → 90.79%`），五档护栏最大回撤 $D_{\max}^{\text{guard}}$ 从 `13.65pp` 压至 **`7.62pp`**；在真实编译产物驱动的 8 类 `dsh` 故障/截断场景上，`v8` 较 `mainline-v0` 从 `57.14% / 64.29%` 跃升至 **`98.21% (+41.07pp) / 96.43% (+32.14pp，省费 31.9%)`**。

### 切面四：成本—性能—时延三维帕累托前沿（Cost–Performance–Latency Frontier）

![成本—性能帕累托前沿迁移与多轮资源/时延节省比率](./figures/cost-performance-pareto.svg)

- **核心结论**：左栏 7 大模型家族从 `mainline-v0`（橙点）到 `v8`（蓝点）整体向左上角推移帕累托前沿（`DeepSeek V4.1` `$0.06/百次` 达 `80.8%`，`Kimi K3` `$0.61/百次` 达 `93.4%`）；右栏展示常驻说明散文（`−27.3%`）、留出集单批账单（`−43.8%`）、故障恢复账单（`−31.9%`）及原私仓第 2 阶多轮中位耗时（`−13.0%`）、每题请求数（`−9.8%`）、重发上下文负担（`−10.6%`）六项资源指标全线收缩。

### 切面五：七种文本语言、测验组实测难度（`L1/L2/L3`）与 26 工具五大架构域

![七种文本语言泛化、测验组实测难度跃迁与 26 个官方工具五大功能域对比](./figures/language-tool-coverage.svg)

- **核心结论**：`zh / en / fr / ru / ar / ja / ko` 七语种分布外通过率全部提升 **`+10.28pp` 至 `+24.29pp`**；7 模型 `high` 档测验组在 110 道高难与分布外真题上测得的 `L3` 难题从 **22 道降至 5 道（`−77.3%`，OOD 新鲜集 `L3` 清零）**，**七家族全错题从 15 道清零至 `0` 道**。

<!-- table:quiz_difficulty -->
<!-- /table -->

---

### 新型号补充读数：Gemini Helium（2026-12-19，零留出消耗）

在调优集上对新入轨并缺省开启的 `google/gemini-helium` 完成了第 1 阶全 5 档配对 Hydrogen（`xhigh` **+17.6pp**、`max` **+21.0pp**，每档更省更快）与第 2 阶多轮真实执行 26 场（总做成 **21/26 = 80.8%**、台子 B 全集 **16/16 = 100%**、`rhoPath` 1.29），详见 [rounds/model-gemini-helium](rounds/model-gemini-helium/README.md)：

![Gemini Helium 在 official-tools-use 第 1 阶与第 2 阶实测总览](figures/gemini-helium-eval.svg)

### 工具之间怎样挑（relations-r01，2026-12-27）

`Web` 与 `Shell` 的说明各加一句之后，「许多页各取一点」合成一个程序的比例在留出集上从 27% 升到 55%，别的题与旧考卷不变差；大页面的真部署省 63%，小页面贵 6%。`Computer` 从这一轮起进了考卷，只考选不选它。读法与还没弄清的几格在[这一轮的台账](rounds/relations-r01/README.md)。

工具给模型的说明一改，`tool-release` 写清单时会提醒哪几组关系该重测；它比的是 [`rounds/measured-texts.json`](rounds/measured-texts.json)，量过之后用 `tool_lever.mjs measured` 更新。

## 怎样爬与一键核验

开工或评审时先运行以下五条确定性校验命令，确认代码、数据钉子、零字面量编译门及全部图表/论文表一致：

```sh
node .meta_harness/optimization/official-tools-use/bench/run/tool_lever.mjs selftest
node .meta_harness/optimization/official-tools-use/bench/run/tool_lever.mjs check-literals
python3 -I .meta_harness/optimization/official-tools-use/bench/papers.py --check
python3 .meta_harness/optimization/official-tools-use/bench/run/relations.py selftest --data ../omne-harness-benchmarks/official-tools-use/relations
uv run --no-project --with datasets==5.2.0 python -I .meta_harness/optimization/protocol/tools/load_check.py ../omne-harness-benchmarks/official-tools-use
```

## 数据（第十版 `00f6bbe65c`，共 2,707 条）

数据存放在私有仓库 [nemori-ai/omne-harness-benchmarks](https://github.com/nemori-ai/omne-harness-benchmarks) 的 `official-tools-use/`，由 [data-pin.json](data-pin.json) 钉住提交 `00f6bbe65c347a1ecccdb0ddd475af2168f60275`：

- **`relations`（161 条）**：工具之间怎样挑，调优 85 条、留出 76 条（已用 `1 / 5` 次），见[覆盖规格 3g](coverage.md#3g-工具关系集)。
- **`bench-a`（195 条，157 条参考调用 100% 通过真实 OMNE codec 核验）**：`tuning` 119 条（基础 85 + 高难挑战 `hard-*` 34）、`holdout` 42 条（已用 `2 / 5` 次留出预算，余 `3 / 5` 次）、`fresh` 34 条（七语种多轮转向与盲区 OOD 新鲜集，已完成 `1 / 1` 次终验使命，下一周期按规矩降入 `tuning` 并另造新一批 `fresh`）。
- **原私仓第三方多轮任务库（2,351 条，14 个配置）**：1,179 条跨 12 领域场景载体 + 621 条真实部署回放 `d = 0` 的旋钮变体 + 551 条 `records-desk` 参数化专属集（`Code`、`Ask`、`Tools`、`DynamicWorkflow`）。详见[覆盖规格](coverage.md)。

## 目录

| 路径 | 写什么 |
| --- | --- |
| [problem.md](problem.md) | 问题定义：目标、不变式、四类读数、推理强度单调性指标（$D_{\max}$ / $D_{\max}^{\text{guard}}$ / $R_{\text{hedge}}$）、保真度阶梯与判定规则 |
| [coverage.md](coverage.md) | 覆盖规格：按「26 个官方工具 × 决策点 × 处境 × `effort_role`」铺格 |
| [figures/](figures/overview-progression.svg) | 本页与论文共用的 5 幅亮暗自适应全切面 SVG 图表（由 `bench/papers.py` 生成） |
| [papers/](papers/schema-isomorphism-and-effort-monotonicity/README.md) | 两篇方法论文：[契约同构、运行时核实与推理强度单调性](papers/schema-isomorphism-and-effort-monotonicity/README.md)、[上下文经济学](papers/context-economics/README.md) |
| [report/](report/README.md) | 技术报告这一章（上层写现行 `v8` 方案，`archive/` 归档原版基线与被取代中间方法） |
| [rounds/](rounds/README.md) | 八轮实验台账、留出预算账本、被解决性记录与机读汇总快照 `rounds/reopen-r8/summary-data.json` |
| [prereg/](prereg/reopen-r8-holdout-fresh.md) | 各轮与留出/新鲜终验的事先预先登记（含加密 SHA-256 锁纹） |
| [sources.md](sources.md) | 外部学术与工业界文献登记 |
| `bench/` | 确定性量具（`tool_lever.mjs`）、第 1/2 阶评测执行器（`bench_a.py`、`run_stage2.py`）、题库构造器（`build_bench_a.py`）与论文图表生成器（`compile_paper_data.py`、`papers.py`） |

## 下一周期可继续推进的三件事

1. **退役已读一次的 `bench-a.fresh` 并构造跨天多步级联故障新题**：按单向降级规则将本轮 `bench-a.fresh`（34 题）并入调优池，围绕 `xhigh/max` 档残余的 `secret-ref:` 非常驻端点多步接力构造下一批新鲜集。
2. **联动 Agent 定义课题瘦身 `coding` 系统提示词**：鉴于 26 个官方工具在裸提示词 `P0_bare` 下已实现 `medium/high` 零退化自解释，可在 Agent 定义课题中移除 `coding` 提示词中过时的 15 工具手写名单与重复教案。
3. **补齐 `Skills`、`Models`、`DRB` 三个指代工具的记录台多会话第 2 阶专属运行器**（见[覆盖规格 3e](coverage.md#3e-专属集的世界一个参数化的记录台域包由合成模型写)）。

返回 [优化区](../README.md)。
