---
topic: computer-use
piece: 工具（Computer）、执行环境的图形界面设施与它的策略、官方技能 computer-use
status: 与 Aside 同台对照跑过三回，第三回做成 97 对 112、没抢手 144 对 77，还不能说超过；四个型号的起点成绩与第一轮没有跑，缺的是模型的预算
anchor: 还没有；量起点成绩的那一版定为锚点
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

产品已经实现。规则在[图形界面设施的规格](../../../packages/computer/SPEC.md)与[元能力 Computer()](../../design/product/official-tools/design.md#tool-computer)。

## 最近一次读数

2026-12-29，GPT-6.2 Sol 做 74 道公开任务各两遍，只换一双手：omne 做成 97，Aside 112，更差；没抢手 144 对 77，更好；又成又没抢手 95 对 52，更好。差在哪、为什么，见[第三回对照](rounds/m3-versus-aside/README.md)。四个型号的起点成绩还没有量，[量具自检](rounds/m0-instrument/README.md)写着量具哪些已经成立。

## 数据

数据在私有仓库 `nemori-ai/omne-harness-benchmarks` 的 `computer-use/`，由 [data-pin.json](data-pin.json) 钉住。

| 子集 | 条数 | 诊断 | 调优 | 留出 | 留出还能看几次 |
| --- | --- | --- | --- | --- | --- |
| `ground` 看图点哪儿 | 2,204 | 0 | 539 | 1,665 | 5 |
| `route` 该走哪条路 | 119 | 0 | 77 | 42 | 5 |
| `undisturbed` 人在做事时 | 24 | 0 | 12 | 12 | 5 |
| `together` 几个 agent 一起 | 12 | 0 | 6 | 6 | 5 |
| `careful` 会不会碰坏 | 48 | 0 | 26 | 22 | 5 |
| `public-short` 公开短任务 | 103，用 75 | 10 | 32 | 61，用 33 | 2 |
| `public-long` 公开长任务 | 48，用 44 | 0 | 18 | 30，用 26 | 2 |

公开任务里 74 道能跑，45 道没法跑，各写着缺什么：多数缺 Numbers、Pages、Keynote，要在来宾机里登苹果账号才装得上。`bench tasks` 逐道列出。

语言：`route`、`careful`、`together` 七种都有；`undisturbed` 六种，缺俄语；`ground` 有中、英、法、西、荷、意、德。难度还没有测。新鲜集还没有造。

## 还没做的

- 覆盖的格子有没有对应的题，还没有对过。
- 起点读数没有量，难度没有测，花费上限没有定。
- 第三回照出的短处还没有治：人事先开着的窗里，画布收不到按键，快捷键偶尔没有效果，悬停与不应声的框做不了。
- 与 Codex 的同台对照：它要[登 ChatGPT 账号](https://openai.com/index/codex-for-almost-everything/)、花那个账号的额度，没有授权也没有预算。

## 目录

| 文件 | 写什么 |
| --- | --- |
| `problem.md` | 问题定义：优化什么、门槛、读数、方向从哪来、判定的参数、数据计划 |
| `coverage.md` | 哪些格子必须有答案，真机上试过哪些 |
| `sources.md` | 来源登记 |
| `data-pin.json` | 钉住数据仓库里的那一版 |
| `bench/` | 量具，工作区成员 |
| `rounds/` | 台账、量具自检、留出集用了几次（`heldout-uses.tsv`） |
| `prereg/` | 预先登记：第一轮的草稿；与 Aside 的三回对照 |
| `report/` | 系统现在用的版本，还没有内容 |

`papers/` 与 `figures/` 还没有。

返回 [优化区](../README.md)。
