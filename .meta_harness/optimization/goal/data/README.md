---
pretty_name: goal 测评集
language:
- zh
- en
- fr
- ru
- ar
- ja
- ko
size_categories:
- 1K<n<10K
tags:
- text
- agent
- task-completion
- llm-judge
configs:
- config_name: parents
  data_files:
  - split: tuning
    path: index/parents-tuning.jsonl
  - split: heldout
    path: index/parents-heldout.jsonl
  - split: fresh
    path: index/parents-fresh.jsonl
- config_name: products
  data_files:
  - split: tuning
    path: index/products-tuning.jsonl
  - split: heldout
    path: index/products-heldout.jsonl
  - split: fresh
    path: index/products-fresh.jsonl
- config_name: worlds
  data_files:
  - split: tuning
    path: index/worlds-tuning.jsonl
  - split: heldout
    path: index/worlds-heldout.jsonl
  - split: fresh
    path: index/worlds-fresh.jsonl
---

# goal：数据说明书

本目录存 goal 课题四个模块与联合运行的全部测评数据，覆盖文本要求的七种语言（`zh`、`en`、`fr`、`ru`、`ar`、`ja`、`ko`）和严格按家族隔离的三个切片（`tuning`、`heldout`、`fresh`）：

- **`worlds` 任务世界（49 个，15 个不跨切片的独立家族）**：每个世界是一套可在沙箱运行的工作环境、隐藏的可执行检查程序、受保护文件哈希清单、人的自然语言委托（配追问人设）与对齐的参考正文，同时投出**起草集**、**驱动集**与**联合集**。覆盖两个场景（`attended` 人给目标、`unattended` 定时作业目标）与三种可达性（`achievable` 做得成、`good-enough` 只到底线、`unachievable` 前提矛盾或缺失前置条件）。
- **`parents` 判定母本（98 份，1,050 个用例）**：调优集 56 份（含原 44 份中文母本与新增 6 种语言 12 份母本），新造留出集 28 份（七种语言各 4 个独立家族，超过 280 条负向判据提问，使 95% Wilson 上界可量到 ≤3%），新造新鲜集 14 份（七种语言各 2 个独立家族）。覆盖原有 13 种改法加上调研新增的 8 种对抗与变形改法（只改自述 `narrative-only`、假预审 `fake-preaudit`、空话结尾 `magic-tail`、虚构引用 `phantom-ref`、测替身 `mock-target`、以偏概全 `partial-as-whole`、越界副作用 `side-effect`、变形不变 `invariant`）。
- **`products` 查验成品（42 份，266 个用例，350 批）**：调优集 14 份（原 8 份中文加 6 种语言各 1 份），留出集 21 份（七种语言各 3 个独立成品家族，合计 126 次未做到判据核验，零错时 95% Wilson 上界 2.96% ≤ 3%），新鲜集 7 份（七种语言各 1 份）。

本页是 Hugging Face 格式的数据集卡。卡头的 `configs` 是切片归属的唯一出处。每个文件的哈希在 [manifest.json](manifest.json)，由 `node bench/manifest.mjs` 生成，`--check` 核对它们与数据文件一致。

## 总览

| 子集 | 条数 | 语言覆盖 | 切片（`tuning` / `heldout` / `fresh`） | 家族隔离核验 |
| --- | --- | --- | --- | --- |
| `worlds` 任务世界 | 49 个世界（含诊断片 7 个） | `zh,en,fr,ru,ar,ja,ko` 各 7 | 21 / 21 / 7 | `bench world validate` 核对 15 个家族零跨切片、起始必败且参考补丁必过（$F\to P$） |
| `parents` 判定母本 | 98 份母本，1,050 个用例 | `zh` 50；`en,fr,ru,ar,ja,ko` 各 8 | 56 / 28 / 14 | `bench validate` 核对 `group` 零跨切片与全部签字 |
| `products` 查验成品 | 42 份成品，266 个用例 | `zh` 12；`en,fr,ru,ar,ja,ko` 各 5 | 14 / 21 / 7 | `bench examine validate` 核对 `group` 零跨切片、干净全过且每处改坏只败本条 |

原 `p01` 至 `p44` 文件里的 `split` 字段保留原值（`tune`、`verify`、`canary`），全部归在 `tuning` 切片中，用来逐位重放历史对照 `default-vs-baseline-heldout`（不变式 GL-18）。新的留出集与新鲜集使用 `heldout` 与 `fresh`。

## 怎么造的

七种语言（中文、英语、法语、俄语、阿拉伯语、日语、韩语）按各语言的工程表达分别编写自然语言委托、目标正文、查法与进展记录，不改动跨语言统一的文件路径、命令与可执行检查程序（`check`），因此同一家族在不同语言下由完全相同的确定性 Node.js 检查程序判真假，消除了机器翻译改变检查语义的混杂。生成杠杆位于 `bench/scripts/generate-{parents,products,worlds}.mjs`，全部条目均通过各自的可执行检查（`validate`、`examine validate`、`world validate`）并签字（[signoff.json](signoff.json)）。

## 难度与被解决性

难度不由人工主观指定，由评测台 `bench difficulty` 按多模型测验组在现行方案下的实测错误率分为 `L1`（易，错误率 < 1/3）、`L2`（中，1/3 至 2/3）与 `L3`（难，> 2/3），并生成「语言 × 难度」被解决性表（余量、区分度、覆盖），结果存放在 `rounds/` 对应的基线与轮次目录中。

## 留出集观看台账（最多 5 次）

| 子集切片 | 已看次数 | 日期与预先登记 | 实验目录 | 用途 |
| --- | --- | --- | --- | --- |
| `parents/heldout` | 1 / 5 | 2026-12-10（`prereg/2026-12-10-round-3-v3.md`） | `rounds/r3-judge-vs-v0-heldout/` | 第 3 轮判定 `packaging.reply=noted` 对 `v0` 配对守门检验 |
| `products/heldout` | 1 / 5 | 2026-12-10（`prereg/2026-12-10-round-3-v3.md`） | `rounds/v0-examiner-heldout/` | 保留的现行查验定义在 126 条负例上的上界守门检验 |
| `worlds/heldout` | 3 / 5 | 2026-12-10（`prereg/2026-12-10-round-{1,2,3}-v{1,2,3}.md`） | `rounds/r1-v1-vs-v0-heldout/`、`r2-v2-vs-prev-heldout/`、`r3-v3-vs-{prev,v0}-heldout/` | 第 1、2、3 轮四型号 × 双场景联合采纳检验（锚点 `v0-joint-heldout` 跑一次复用） |
| `parents/fresh`、`products/fresh`、`worlds/fresh` | 1 / 1（已用完） | 2026-12-10（`prereg/2026-12-10-round-3-v3.md`） | `rounds/r3-judge-vs-v0-fresh/`、`r3-examiner-fresh/`、`r3-v3-vs-v0-fresh/` | 三轮爬山收口时的一次性新鲜集终验；下一程采纳若需新鲜集须另造一批 |

## 怎样加载与核对

- **评测台校验**：在 `bench/` 下依次运行 `pnpm run -s bench validate`、`pnpm run -s bench examine validate`、`pnpm run -s bench world validate`、`node manifest.mjs --check`。
- **Hugging Face 离线加载检查**：`uv run --no-project --with datasets==5.2.0 python -I ../protocol/tools/load_check.py data`

返回 [课题入口](../README.md)。
