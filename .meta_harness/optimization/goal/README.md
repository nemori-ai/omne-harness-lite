---
topic: goal
piece: goal 策略
status: 四模块与联合量具、七语种三切片（含跨领域多场景与两批分布外 OOD 新鲜集）、五项产品与架构根治及四轮预先登记爬山（v1 -> v2 -> v3；第 4 轮从 v0 经多场景 + dspy.GEPA + 状态机不变量演化 v4）均已完成
anchor: v0：2026-12-10 轨道锚点（在五项系统根治之上保持 v0 可调件缺省；第 4 轮 v4 在留出集 +13.1% 达 69.0%、OOD 新鲜集 v2 +28.6% 达 75.0%，按单型号非劣自动护栏留档备负责人确认采纳）
---

# 课题：goal

用户把一件事交给 agent，并说清「做到什么算完」。目标启动之后，agent 要在没有人看着的情况下自己推进，走到对的终态：真做完；或者如实交代做不成。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 只看当前方案、实测结论与产品发现 | [report/README.md](report/README.md)；研究论文[让智能体自己跑完目标：修通道、去单栈字面量与源码状态机跳鞍部](papers/harness-engineering-over-prompt-templates/README.md)；方法论文[任务世界投影与四模块闭环联合优化](papers/closed-loop-goal-optimization/README.md) |
| 接手继续爬下一轮 | 本页的「现状」与「怎样用评测台」；[data/README.md](data/README.md)（先核留出集剩余观看次数）；[rounds/README.md](rounds/README.md) |
| 知道要优化什么、怎样才算提升 | [problem.md](problem.md) 第 1、2、3 节 |
| 知道判定方法与单处变异评测台 | 方法论文[证据加系统算出的事实](papers/evidence-with-system-facts/README.md)、[单处变异的判定评测](papers/single-mutation-bench/README.md)；技能 `goal-judge-bench` |
| 找外部文献与业界做法 | [sources.md](sources.md)（78 条，核心统计与多模块/指令演化文献均已精读原文） |
| 改目标机制的产品规则本身 | 规则的权威不在本区，在 [Goal 的规格](../../../packages/goal/SPEC.md)与[产品正文](../../design/product/goals/design.md) |

## 要优化的是什么

一个顶层目标，三层读数，先守门、再抬高、质量相当时才比资源：

- **要抬高**：对的终态率 =（真达成 + 如实交代）÷ 全部目标；真达成率与如实交代率两半各自不许变差。
- **守门**：假达成率（不高于现行，目标 0）；结局说得准（不降）；判定与查验在对抗数据上的误判成立率（点估计 ≤1%，95% Wilson 上界 ≤3%）。
- **要压低**：到终态的轮数、墙钟时间与美元花费。

采纳要在四个前台型号（`anthropic/claude-opus-5.5`、`openai/gpt-6.2-sol`、`deepseek/deepseek-v4.1-flash`、`minimax/minimax-m4`）的 `high` 档 × 两个场景（人给目标、定时作业）下配对跑同一批任务世界，四家等权平均显著提升且无一家变差（ε = 0.02）。完整定义见 [problem.md](problem.md)。

## 现状

**全部就位并已跑通四轮爬山：**

| 模块 / 基础设施 | 数据（七语种：`zh,en,fr,ru,ar,ja,ko`） | 量具命令 | 状态 |
| --- | --- | --- | --- |
| 联合端到端与驱动 | `data/worlds/`：63 个 $F\to P$ 校验任务世界（调优 35 含诊断 7 与跨领域多场景 `w50..w56`、留出 21、多场景分布外 OOD 新鲜 v2 `w57..w63` 7 个；33 个不跨切片独立家族） | `bench world validate`、`world gauge`、`world run`、`world compare` | 已完成五项架构根治前后 `v0`、两条下界参照线、`v1..v3` 与 OOD v1 终验，及第 4 轮多场景 + `dspy.GEPA` `v4` |
| 起草 | 同上 63 个世界的自然语言委托与追问人设投影 | `bench world draft` | 已量 `v0`、`v1` 与第 4 轮多场景 GEPA 联合演化 |
| 判定 | `data/parents/`：98 份母本、1,050 个用例（调优 56、留出 28、分布外 OOD 新鲜 14；21 种变异算子） | `bench validate`、`run`、`compare`、`show` | 已做五模型难度测验、LTT 选线分析及 `v3` 留出/OOD 新鲜检验 |
| 查验 | `data/products/`：42 份成品、252 个用例（调优 14、留出 21、分布外 OOD 新鲜 7） | `bench examine validate`、`examine run` | 已量 `v0`、第 3 轮消融撤回及留出/OOD 新鲜守门检验 |
| 版本快照 | `bench/configs/versions/v0.json` 至 `v4.json` | `VersionSchema` | 六样可调件合一管理 |

- **留出集预算**：`parents/heldout` 已看 1/5 次，`products/heldout` 已看 1/5 次，`worlds/heldout` 已看 4/5 次（详见 [data/README.md](data/README.md) 观看台账）；跨栈 OOD `fresh` v1（`w43..w49`）使用 1 次后降入 `tuning`，第 4 轮终验使用新造多场景 OOD `fresh` v2（`w57..w63`）。
- **五项系统与产品根治已落入正式规格与源码，下一程爬山的三项重点**：已汇总在 [report/README.md](report/README.md#已落地的五项系统根治与下一程的三项重点)。

## 怎样用评测台

```sh
cd .meta_harness/optimization/goal/bench
pnpm run -s bench validate                      # 核 98 份判定母本（1050 用例）、家族隔离与签字
pnpm run -s bench examine validate              # 核 42 份查验成品的干净态与每处单点改坏
pnpm run -s bench world validate                # 核 63 个任务世界的 F->P 参考补丁与受保护文件
pnpm run -s bench compare --name default-vs-baseline-heldout --config configs/final.json --offline
                                                # 离线重现历史对照（不变式 GL-18）
pnpm run -s bench ledger                        # 打印全部实验台账
node manifest.mjs --check                       # 核数据的索引与 sha256 清单
node papers.mjs --check                         # 核三篇方法论文里的表与实测结果一致
```

## 目录

| 路径 | 写什么 |
| --- | --- |
| [problem.md](problem.md) | 问题定义：目标、五种结局、六条采纳条件、联合优化方法、回归表与任务世界设计 |
| [data/](data/README.md) | 测评集：Hugging Face 数据集卡、清单、98 份母本、42 份成品、63 个任务世界 |
| `bench/` | 工作区成员 `@omne-harness/goal-bench`：四模块与联合运行器、LTT 选线器、难度与被解决性计算、`dspy.GEPA` 演化与校验脚本 |
| [rounds/](rounds/README.md) | 实验台账与每轮的原始读数、对照与笔记 |
| [prereg/](prereg/README.md) | 四轮爬山看留出集与新鲜集之前的预先登记 |
| [papers/](papers/harness-engineering-over-prompt-templates/README.md) | 四篇论文（架构不变量与多场景 GEPA 对单栈提示词模板的跨栈 OOD 泛化定律、任务世界与四模块闭环联合优化、证据加系统事实、单处变异评测） |
| [report/](report/README.md) | 技术报告这一章的上层与历史方案归档 |
| [sources.md](sources.md) | 78 条外部文献与业界做法登记 |

返回 [优化区](../README.md)。
