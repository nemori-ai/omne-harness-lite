---
topic: browser-use
piece: 工具、观察与驱动策略（含执行环境原生 Rust 算子 Port）、配套官方 Skill
status: M2 首程七轮爬山（r01–r07）完成并采纳锁定版本 r07：8 家第二档封存留出 View 3/5 达 92.7%/91.9%（+35.5pp better，8/8 零退化）、Mind2Web 留出首屏 0%→41.7% & find 100%、Stage 2 留出墙钟 -30.4% & 花费 -37.7%、REAL v2 现代 SPA 破零至 33.3%，官方 browser-use Skill 已入库，数据仓钉住 c76149e
anchor: integration/mainline c0463a1f1d（2026-12-19 M1.5 基线）→ 现行采纳版本 r07
---

# 课题：browser-use

在冻结模型权重与官方环拓扑（`default`、`live`）的前提下，系统性优化 OMNE `Browser` 在**效果（CuP 合规完成率）、效率（批量连续动作、因果与副作用预知、Token/美元成本）、性能（端到端与 CDP 子系统墙钟，允许在执行环境后端开 port 用原生 Rust 算子加速）与跨工具协同（`Web`/`Code`/`Shell`/配套官方 `browser-use` Skill）**上的综合表现，面向 **8 大核心已适配主流模型厂商（4 非中国 + 4 中国，不含 Qwen/GLM）的第二档主力模型 × `medium`/`high` 双推理档位**。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 看问题定义、四类读数、五层反向传播体系、10 厂商矩阵与数据计划 | [problem.md](problem.md) |
| 看 M1 锚点基线体检、误差预算、性能瀑布与 M2 优先梯度队列 | [rounds/m0-baseline/README.md](rounds/m0-baseline/README.md) 与 [report/README.md](report/README.md) |
| 看逐轮演进、留出预算与被解决性 | [rounds/README.md](rounds/README.md)（全部留出集均为 `0 / 5` 未解封） |
| 查社区与学术调研出处 | [sources.md](sources.md)（B01–B16） |
| 改产品契约或规格 | 规则权威归 [Tool 规格](../../../packages/tool/SPEC.md)、[Execution 规格](../../../packages/execution/SPEC.md)、[Agent Browser 规格](../../../apps/agent-browser/SPEC.md) |

## 现行做法与 M1.5 双轨核心锚点读数（`801c1f6768`）

- **第 0 阶（内轨 Web Zoo + 外轨 Mind2Web 真实脏 HTML，真宿主零 LLM）**：
  - 内轨：冷启 `3,509 ms`；10 步 `act` `1,173 ms`（单步 ~115–164ms）；1.5s 慢脚本拖死 `open` `1,513 ms`；重导航提纲召回 **`0.0%`**；7 语种登录完整检出 **`28.6%`**。
  - **外轨 Mind2Web（28 页真实网站 201.9 KB 脏 HTML）**：每页均值 `125` 个可操作控件、首屏默认提纲只展示 `10.9` 个（截断率 `74.2%`），**目标控件首屏召回率仅 `3.57%`（1/28）**，连 `Browser.find` 召回率也只有 **`53.57%`（15/28）**！`open` P50/P95 为 `33.4/47.5ms`，`read(structure)` `78.6%` 截断。
- **第 1 阶（双层模型组 × `medium`/`high`，81 题调优集，留出 `0/5`）**：
  - **最终总测组（`--panel final`：8 家第二档，含 `claude-opus-5.5` & `gemini-4-neon`，1,296 次，`$7.90`）**：等权 `StepAcc` = **`51.9%` (`med`) / `51.5%` (`high`)**，因果批处理 `7.7% / 7.2%`；**85.6% 失败（536/626）直指 `Browser.act` L0 `steps` 黑盒**（276 次步形被拒 + 260 次盲目 `help`）。
  - **爬山省钱组（`--panel roll`：6 模型 Sonnet/Luna/Helium/DeepSeek/MiMo/MiniMax，972 次，仅 `$2.47` 直省 68.7%）**：等权 `StepAcc` = **`51.0%` (`med`) / `52.3%` (`high`)**，与 8 家总测组误差结构完全同构（`L1-Contract` 99.1%）。
- **第 2 阶（内轨 Web Zoo + 外轨 REAL v2 现代 React 克隆站）**：
  - 内轨 3 家 24 场：`CuP = 91.7%`（0 违规），但 LLM 轮次占端到端总墙钟 **`92.25%`**，含 57 次多余拒绝/探路/饥饿查找。
  - **外轨 REAL v2（Dashdish/GoMail/Omnizon 现代 React SPA，DeepSeek V4.1 烟测）**：**`0/3 (0.0%)` 通过**，每场 10 轮耗尽，暴露出真实 SPA 上「提纲丢控件 + `find` 漏检 + `steps` 黑盒」的三重叠加痛点。

## 一键核验与运行命令

```sh
# 1. 离线核验私有数据仓 HF 数据集卡、LFS 实体与 SHA-256 清单
uv run --no-project --with datasets==5.2.0 python -I .meta_harness/optimization/protocol/tools/load_check.py ../omne-harness-benchmarks/browser-use

# 2. 运行第 0 阶（真宿主性能瀑布 + 提纲召回 + 7 语种登录检出 + 零字面量门）
node .meta_harness/optimization/browser-use/bench/stage0/run_stage0.mjs --out /data/browser-use-m1/stage0/check.json --repeat 3

# 3. 运行第 1 阶（10 厂商第二档 × medium/high，支持 --split diagnostic|tuning|holdout 与 --skill-file）
python3 -I .meta_harness/optimization/browser-use/bench/stage1/run_stage1.py --split tuning --efforts medium,high --out /data/browser-use-m1/stage1/run --max-usd 15.0

# 4. 运行第 2 阶（真宿主 + 本地确定性 Web Zoo 端到端多轮评测）
node .meta_harness/optimization/browser-use/bench/stage2/run_stage2.mjs --split diagnostic --model anthropic/claude-sonnet-5.5 --effort medium --out /data/browser-use-m1/stage2/run

# 5. 生成反向传播五层误差预算、瀑布占比与协议 3.2 家族聚类配对检验
python3 -I .meta_harness/optimization/browser-use/bench/analysis/backprop.py \
  --stage0 .meta_harness/optimization/browser-use/rounds/m0-baseline/stage0-anchor.json \
  --stage1 .meta_harness/optimization/browser-use/rounds/m0-baseline/stage1-tuning-summary.json \
  --stage2 /data/browser-use-m1/stage2/anchor-diag-sonnet-med/summary.json \
  --out /data/browser-use-m1/backprop-check.json
```

## 数据（第二版双轨 `406fe1d`，共 271 条，按家族/网站严格隔离）

数据存放在私有仓库 [nemori-ai/omne-harness-benchmarks](https://github.com/nemori-ai/omne-harness-benchmarks) 的 `browser-use/`，由 [data-pin.json](data-pin.json) 钉住提交 `406fe1d6b24180964b68226f6b271e79d2f35dec`：

| 子集 | 轨道与阶 | 切片与条数 | 留出预算 | 覆盖与来源 |
| --- | :---: | --- | :---: | --- |
| `tier0-outline` | 内轨 · 第 0 阶 | `tuning` 32 / `holdout` 16 | 0 / 5 | 自建：7 语种登录、重导航截断、大 DOM/慢脚本/画布压力 |
| `tier1-decision` | 内轨 · 第 1 阶 | `diagnostic` 15 / `tuning` 81 / `holdout` 31 | 0 / 5 | 自建：7 语种 × 8 正交类（T1–T8），56 家族零泄漏 |
| `tier2-sandbox` | 内轨 · 第 2 阶 | `diagnostic` 8 / `tuning` 30 / `holdout` 14 | 0 / 5 | 自建：本地 Web Zoo 多站点端到端，服务端真值 + CuP |
| `ext-mind2web-dom` | **外轨 · 第 0/1 阶** | `tuning` 28 / `holdout` 12 | 0 / 5 | `osunlp/Mind2Web@17ece8eb`（CC-BY-4.0）：23 个真实网站脏 HTML，整站隔离 |
| `ext-real-v2` | **外轨 · 第 2/3 阶** | `tuning` 18 / `holdout` 9 | 0 / 5 | `agi-inc/agisdk@97a245dc`（Apache-2.0）：9 个现代 React 克隆站，整站隔离 |

## 目录

| 文件 | 写什么 |
| --- | --- |
| `problem.md` | 问题定义：不变式、三类人、四类读数、五层反向传播体系、10 厂商矩阵、数据计划 |
| `sources.md` | 外部与内部调研来源登记（B01–B16） |
| `data-pin.json` | 钉住私有数据仓 `browser-use` v1 提交号 |
| `bench/sandbox/web-zoo.mjs` | 本地确定性多站点仿真沙盒（支持服务端真值状态 `/__zoo/state` 断言） |
| `bench/data/build_dataset.py` | 确定性三阶数据集与 HF 卡/清单生成器 |
| `bench/stage0/run_stage0.mjs` | 第 0 阶真宿主性能瀑布、提纲召回、7 语种登录与零字面量门 |
| `bench/stage1/run_stage1.py` | 第 1 阶 10 厂商 × 双档决策与真实 codec 校验器 |
| `bench/stage2/run_stage2.mjs` | 第 2 阶真宿主多轮端到端执行器与瀑布采集器 |
| `bench/analysis/backprop.py` | 反向传播五层误差预算 + 协议 3.2 家族聚类自助法 comparator |
| `bench/skill-draft/SKILL.md` | 配套官方 `browser-use` Skill v0 草案（供 M2 做 $\Delta_{\text{skill}}$ 对照） |
| `rounds/` | 台账与 `m0-baseline/` 锚点实测快照 |
| `report/README.md` | 技术报告本课题章节 |
| `prereg/`、`papers/`、`figures/` | 供 M2 首轮爬山预先登记、方法论文与自动制图落位 |

返回 [优化区](../README.md)。
