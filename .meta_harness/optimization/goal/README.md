---
topic: goal
piece: goal 策略
status: 立起来了，没有开始调优；判定与查验两个模块可以在调优集上爬，采纳还做不了
anchor: v0：2026-12-10 轨道上的现行这一套，联合上还没量过
---

# 课题：goal

用户把一件事交给 agent，并说清「做到什么算完」。目标启动之后，agent 要在没有人看着的情况下自己推进，走到对的终态：真做完；或者如实交代做不成。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 接手这个课题 | 本页的「现状」与「等负责人定的」；[problem.md](problem.md) 第 6 节（现在有什么）与第 8 节（数据计划与建的次序）；路线图 [#2222](https://github.com/nemori-ai/omne-harness-lite/issues/2222) |
| 知道要优化什么、怎样才算提升 | [problem.md](problem.md) 第 1、2 节 |
| 知道几个模块怎样一起优化 | [problem.md](problem.md) 第 3 节 |
| 知道现在有什么、缺什么 | 本页的「现状」 |
| 在判定或查验上爬 | 本页的「怎样用评测台」；[rounds/README.md](rounds/README.md)；技能 `goal-judge-bench` |
| 知道现行的判定为什么是这样 | 方法论文[证据加系统算出的事实](papers/evidence-with-system-facts/README.md) |
| 知道评测是怎样造的 | 方法论文[单处变异的判定评测](papers/single-mutation-bench/README.md)；[数据说明书](data/README.md) |
| 找外部做法 | [sources.md](sources.md) |
| 改目标机制的规则本身 | 规则的权威不在本区，在 [Goal 的规格](../../../packages/goal/SPEC.md) |

## 要优化的是什么

一个顶层目标，三层读数，先守门、再抬高、质量相当时才比资源：

- **要抬高**：对的终态率。它是「真达成」与「如实交代」两半之和，两半各自不许变差。
- **守门**：假达成率；结局说得准；判定与查验的误判成立率。
- **要压低**：到终态的轮数、时间与钱。

量的范围是两个场景（人给目标、作业的目标）乘四个型号。一个版本要在四个型号的 high 档下都跑过，四家等权平均有提升，没有一家变差，才采纳。完整的定义在 [problem.md](problem.md)。

一个版本由六样可调件组成，分属四个模块：

| 模块 | 可调件 | 现在有没有量具 |
| --- | --- | --- |
| 起草 | `Goal` 工具的用法说明 | 没有 |
| 驱动 | 前台 agent 干活用的专门 Skill（还没有这份 Skill）；续轮提醒 | 没有 |
| 判定 | 打包、题目、切请求、线、判定的型号 | 有 |
| 查验 | 查验用的定义、型号、任务书 | 有，样本少 |
| 全局 | 策略参数：停滞几次、缺省的轮数与查验次数 | 没有 |

## 现状

**立起来了的：**

- 问题定义：目标、采纳规则、联合优化的做法。
- 判定与查验的评测台、数据（44 份母本 402 个用例，8 份成品）、75 次实验的台账，从 `packages/goal/goal-bench` 整包搬来。
- 数据集卡与清单；两篇方法论文；技术报告；来源登记。

**还没有的，调优之前要先建：**

| 缺什么 | 为什么要 | 卡在哪 |
| --- | --- | --- |
| 任务世界与联合量具 | 没有它就说不出产品指标，`v0` 的对的终态率今天不知道 | 要真跑 agent：四个型号的密钥与预算 |
| 起草集、驱动集 | 四个模块里两个没有量具 | 同上 |
| 驱动的专门 Skill | 负责人点名的可调件，现在没有 | 它是新件，第一版算调优的一部分，等开调 |
| 留出集与新鲜集 | 没有它们就不能采纳 | 要先有任务世界 |
| 另外六种语言 | 现在只有中文 | 核对办法等负责人定 |
| 难度与被解决性 | 难度由测验组测，没测过 | 要四个型号的运行 |

**判定与查验两个模块的读数**在方法论文[第 4 节](papers/evidence-with-system-facts/README.md#4-结果)。它们量在已经看满的数据上，今天只算调优的数。

## 怎样用评测台

```sh
cd .meta_harness/optimization/goal/bench
pnpm run -s bench validate                      # 核数据：干净的过检查，改坏的不过
pnpm run -s bench compare --name default-vs-baseline-heldout --config configs/final.json --offline
                                                # 重现留下的对照，不发请求；数要与留下的相同
pnpm run -s bench ledger                        # 全部实验的记录与读数
node manifest.mjs --check                       # 数据的索引与清单没过期
node papers.mjs --check                         # 论文里的表与结果一致
```

- 评测台从 `dist` 读 `goal-contract`：改了打包函数，先在 `packages/goal/goal-contract` 下 `pnpm run build`。
- 发真实请求要判定型号的密钥，位置由负责人给，不写进仓库。`run` 与 `compare` 发之前估费用，超过 `--max-cost` 就不发。
- 一轮怎样做、实验怎样记，见技能 `goal-judge-bench` 与 [rounds/README.md](rounds/README.md)。新实验写自己目录里的 `entry.json`，不改 `ledger.json`。

**现在能做的只有爬，不能采纳。** 采纳要留出集或新鲜集、四个型号的联合运行、负责人定的 ε，这三样都还没有。

## 目录

| 路径 | 写什么 |
| --- | --- |
| [problem.md](problem.md) | 问题定义：目标、结局、采纳的六条、联合优化的做法、版本、判定与查验的回归表 |
| [data/](data/README.md) | 测评集：数据集卡、清单、母本与成品 |
| `bench/` | 评测台，工作区成员 `@omne-harness/goal-bench`：用例、重放、打分、对照、查验的运行器 |
| [rounds/](rounds/README.md) | 台账与每次实验的结果 |
| [prereg/](prereg/README.md) | 预先登记 |
| [papers/](papers/single-mutation-bench/README.md) | 两篇方法论文 |
| [report/](report/README.md) | 技术报告这一章 |
| [sources.md](sources.md) | 来源登记 |

## 等负责人定的

1. ε 各取多少。
2. 多语言的数据怎样核对：模型写、另一家模型核、人抽样，够不够。
3. 线要不要改用有统计保证的选法。
4. 有人值守的目标，启动后卡住时要不要也不暂停。现行规则是暂停等人；这是裁决表的事，不在优化范围。
5. 作业场景的「针对性措施」指哪些。
6. 任务世界与联合量具的预算，四个型号的密钥。
7. 停滞的两个数要不要调：连着几次没变近就停（现在 9，负责人 12-10 定）。停滞的判法 12-10 已根治（[#2233](https://github.com/nemori-ai/omne-harness-lite/issues/2233)）：和最好的一次比；读到的东西没变就当场停、不再问判定。剩下一处没动：一条判据之内的进展看不见，只剩一条判据时干了活也只能算「没更近」，要等联合量具建好再量。

返回 [优化区](../README.md)。
