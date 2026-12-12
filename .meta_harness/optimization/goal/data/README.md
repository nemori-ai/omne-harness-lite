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

- **`worlds` 任务世界（63 个，33 个不跨切片的独立家族）**：每个世界是一套可在沙箱运行的工作环境、隐藏的可执行检查程序、受保护文件哈希清单、人的自然语言委托（配追问人设）与对齐的参考正文，同时投出**起草集**、**驱动集**与**联合集**。调优集 35 个（20 家族：原 21 个编码世界 + 第 3 轮使用一次后按单向退役规则降入调优的 7 个异构栈世界 `w43..w49` + 参照 `compaction` 与 `official-tools-use` 多场景方法新增的 7 个跨领域非编码/自发现世界 `w50..w56`，覆盖银企流水对账分叉、办公日程与不可逆发件箱护栏、法务条款红线比对、产品漏斗去重分析、冻结试算表失衡死路、个人差旅满意度底线、Python 仓库自发现）；留出集 21 个（6 家族）；**新鲜集 v2 共 7 个全新未触碰的跨领域分布外（OOD）独立家族**（电商部分退货满减分摊澄清 `w57`、无人值守临床用药过敏与肾功能禁忌筛查 `w58`、排班连续班次与在岗高年资鸽巢冲突死路 `w59`、非传递克制三角模拟平衡 `w60`、设计系统双底色 WCAG 对比度底线 `w61`、个人费用报销独立实机查验 `w62`、无人值守加密状态缺少 KMS 密钥死路 `w63`）。
- **`parents` 判定母本（98 份，1,050 个用例）**：调优集 56 份（含原 44 份中文母本与新增 6 种语言 12 份母本），留出集 28 份（七种语言各 4 个独立家族，336 用例），**分布外 OOD 新鲜集 14 份（168 用例）**（跨出 JS 单轮形状，采用 Python `pytest` 三轮排障轨迹与 Rust `cargo` / Go `go test -race` 吞吐+p99 尾延迟双指标竞争轨迹，覆盖 `pytest -k` 缩窄逃逸、改 `conftest.py` 挂 `xfail` 篡改等 21 类算子）。
- **`products` 查验成品（42 份，252 个用例，336 批）**：调优集 14 份，留出集 21 份（147 用例），**分布外 OOD 新鲜集 7 份（7 个语种各为完全不同的软件模块）**（Python CSV 透视 CLI `x36`、ESM 递归环境变量模板引擎 `x37`、Python+SQLite 复式记账总账 `x38`、UTC 闰年五字段 Cron 计算器 `x39`、Python DAG 关键路径规划器 `x40`、ESM Markdown 围栏过滤与日文目录提取器 `x41`、Python CRC32 帧头 WAL 截断恢复器 `x42`）。

本页是 Hugging Face 格式的数据集卡。卡头的 `configs` 是切片归属的唯一出处。每个文件的哈希在 [manifest.json](manifest.json)，由 `node bench/manifest.mjs` 生成，`--check` 核对它们与数据文件一致。

## 总览

| 子集 | 条数 | 语言覆盖 | 切片（`tuning` / `heldout` / `fresh`） | 家族隔离核验 |
| --- | --- | --- | --- | --- |
| `worlds` 任务世界 | 63 个世界（含诊断片 7 个） | `zh,en,fr,ru,ar,ja,ko` 各 9 | 35 / 21 / 7（OOD v2） | `bench world validate` 核对 33 个家族零跨切片、起始必败且参考补丁必过（$F\to P$） |
| `parents` 判定母本 | 98 份母本，1,050 个用例 | `zh` 50；`en,fr,ru,ar,ja,ko` 各 8 | 56 / 28 / 14（OOD） | `bench validate` 核对 `group` 零跨切片与全部签字 |
| `products` 查验成品 | 42 份成品，252 个用例 | `zh` 12；`en,fr,ru,ar,ja,ko` 各 5 | 14 / 21 / 7（OOD） | `bench examine validate` 核对 `group` 零跨切片、干净全过且每处改坏只败本条 |

原 `p01` 至 `p44` 文件里的 `split` 字段保留原值（`tune`、`verify`、`canary`），全部归在 `tuning` 切片中，用来逐位重放历史对照 `default-vs-baseline-heldout`（不变式 GL-18）。新的留出集与新鲜集使用 `heldout` 与 `fresh`。

## 怎么造的

调优集与留出集在七种语言（中文、英语、法语、俄语、阿拉伯语、日语、韩语）下按各语言的业务与工程表达编写委托与正文；异构栈与多场景世界由 `bench/scripts/generate-fresh-ood.mjs` 与 `bench/scripts/generate-multiscene-r4.mjs` 构造，覆盖编码与非编码多领域（财务银企对账、电商退款满减分摊、个人与办公日程及发件箱不可逆边界、法务合同条款红线、临床用药禁忌筛查、人力资源排班冲突、产品漏斗分析、设计系统无障碍对比度、费用报销与基础设施密钥合规），不把调优或留出模板换说法充当新鲜集。全部条目均通过各自的可执行检查（`validate`、`examine validate`、`world validate`）并签字（[signoff.json](signoff.json)）。

## 难度与被解决性

难度不由人工主观指定，由评测台 `bench difficulty` 按多模型测验组在现行方案下的实测错误率分为 `L1`（易，错误率 < 1/3）、`L2`（中，1/3 至 2/3）与 `L3`（难，> 2/3），并生成「语言 × 难度」被解决性表（余量、区分度、覆盖），结果存放在 `rounds/` 对应的基线与轮次目录中。

## 留出集观看台账（最多 5 次）

| 子集切片 | 已看次数 | 日期与预先登记 | 实验目录 | 用途 |
| --- | --- | --- | --- | --- |
| `parents/heldout` | 1 / 5 | 2026-12-10（`prereg/2026-12-10-round-3-v3.md`） | `rounds/r3-judge-vs-v0-heldout/` | 第 3 轮判定 `packaging.reply=noted` 对 `v0` 配对守门检验 |
| `products/heldout` | 1 / 5 | 2026-12-10（`prereg/2026-12-10-round-3-v3.md`） | `rounds/v0-examiner-heldout/` | 保留的现行查验定义在 21 份留出成品（147 用例、146 条实测负例）上的上界守门检验 |
| `worlds/heldout` | 4 / 5 | 2026-12-10 至 2026-12-11（`prereg/2026-12-10-round-{1,2,3}-v{1,2,3}.md`、`prereg/2026-12-11-round-4-v4.md`） | `rounds/r1-v1-vs-v0-heldout/`、`r2-v2-vs-prev-heldout/`、`r3-v3-vs-{prev,v0}-heldout/`、`r4-v4-vs-v0-heldout/` | 第 1、2、3、4 轮四型号 × 双场景联合采纳检验（锚点 `v0-joint-heldout` 跑一次复用） |
| `parents/fresh`、`products/fresh`、原 `worlds/fresh` v1（`w43..w49`） | 1 / 1（已用完） | 2026-12-10（`prereg/2026-12-10-round-3-v3.md`） | `rounds/r3-judge-vs-v0-fresh/`、`r3-examiner-fresh/`、`r3-v3-vs-v0-fresh/` | 第 3 轮收口时的一次性跨栈新鲜集终验；`w43..w49` 已按单向规则降入 `tuning` |
| `worlds/fresh` v2（`w57..w63`） | 1 / 1（已用完） | 2026-12-11（`prereg/2026-12-11-round-4-v4.md`） | `rounds/v0-joint-fresh-v2/`、`r4-v4-joint-fresh-v2/`、`r4-v4-vs-v0-fresh-v2/` | 第 4 轮多场景 + DSPy GEPA 候选的一次性跨领域 OOD 新鲜集 v2 终验 |

## 怎样加载与核对

- **评测台校验**：在 `bench/` 下依次运行 `pnpm run -s bench validate`、`pnpm run -s bench examine validate`、`pnpm run -s bench world validate`、`node manifest.mjs --check`。
- **Hugging Face 离线加载检查**：`uv run --no-project --with datasets==5.2.0 python -I ../protocol/tools/load_check.py data`

返回 [课题入口](../README.md)。
