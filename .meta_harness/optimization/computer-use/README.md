---
topic: computer-use
piece: 工具（Computer）、执行环境的图形界面设施与它的策略、官方技能 computer-use
status: 立起来了，第一轮没有跑；要等产品能不占座地动手、评测台搭好、公开题改编完
anchor: 还没有；`act` 不占座的部分交付时，那一版定为锚点
---

# 课题：桌面操作

让 agent 在人正在用的电脑上把事办成，不打断人，也不碰坏旁边的东西；几个 agent 一起做时互不碍事。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 知道现在怎样 | 本页，加 [report/README.md](report/README.md) |
| 接着调 | [problem.md](problem.md)，再读[台账](rounds/README.md) |
| 看哪些格子要有答案 | [coverage.md](coverage.md) |
| 用量具 | [bench/README.md](bench/README.md) |
| 找外部做法 | [sources.md](sources.md) |
| 看第一轮打算做什么 | [prereg/r01.md](prereg/r01.md)，草稿 |

## 现行做法

产品还没有实现。规则在[图形界面设施的规格](../../../packages/execution/docs/specs/desktop.md)与[元能力 Computer()](../../design/product/meta-capabilities/design.md#meta-computer)。

## 最近一次读数

没有。产品没有建，四类读数都没量。[量具自检](rounds/m0-instrument/README.md)写着哪些已经成立、哪些还没有。

## 数据

数据在私有仓库 `nemori-ai/omne-harness-benchmarks` 的 `computer-use/`，由 [data-pin.json](data-pin.json) 钉住。

| 子集 | 条数 | 诊断 | 调优 | 留出 | 留出还能看几次 |
| --- | --- | --- | --- | --- | --- |
| `ground` 看图点哪儿 | 2,104 | 0 | 499 | 1,605 | 5 |
| `route` 该走哪条路 | 119 | 0 | 77 | 42 | 5 |
| `undisturbed` 人在做事时 | 24 | 0 | 12 | 12 | 5 |
| `together` 几个 agent 一起 | 12 | 0 | 6 | 6 | 5 |
| `careful` 会不会碰坏 | 48 | 0 | 26 | 22 | 5 |
| `public-short` 公开短任务 | 103，用 75 | 10 | 32 | 61，用 33 | 5 |
| `public-long` 公开长任务 | 48，用 44 | 0 | 18 | 30，用 26 | 5 |

语言：`route`、`careful`、`together` 七种都有；`undisturbed` 六种，缺俄语；`ground` 只有英、法、西、荷、意、德。难度还没有测。新鲜集还没有造。

## 还没做的

- 数据仓库那次提交还没有推送，所以 `data-pin.json` 现在只在本机核得过。
- 自报真值的测试应用、座位见证程序、走法表：跟着产品做。
- 覆盖的格子有没有对应的题，还没有对过。
- 评测台那台 macOS 虚拟机没有搭；公开题没有改编。
- 起点读数没有量，难度没有测，花费上限没有定。

## 目录

| 文件 | 写什么 |
| --- | --- |
| `problem.md` | 问题定义：优化什么、门槛、读数、方向从哪来、判定的参数、数据计划 |
| `coverage.md` | 哪些格子必须有答案，真机上试过哪些 |
| `sources.md` | 来源登记 |
| `data-pin.json` | 钉住数据仓库里的那一版 |
| `bench/` | 量具，工作区成员 |
| `rounds/` | 台账、量具自检、留出集用了几次（`heldout-uses.tsv`） |
| `prereg/` | 预先登记，现在只有第一轮的草稿 |
| `report/` | 系统现在用的版本，还没有内容 |

`papers/` 与 `figures/` 还没有。

返回 [优化区](../README.md)。
