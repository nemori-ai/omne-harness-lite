---
pretty_name: goal 测评集
language:
- zh
size_categories:
- n<1K
tags:
- text
- agent
- task-completion
- llm-judge
configs:
- config_name: parents
  data_files:
  - split: tuning
    path: index/parents.jsonl
- config_name: products
  data_files:
  - split: tuning
    path: index/products.jsonl
---

# goal：数据说明书

本目录存 goal 课题现有的测评数据，是两个模块用的：

- **判定**：44 份母本，每份是一段「每条判据都真成立」的会话；评测台从每份母本改出若干用例，每个只改一处。合计 402 个用例。
- **查验**：8 份小成品，每份配可执行的检查程序与几处「改坏」。

本页是 Hugging Face 格式的数据集卡。卡头的 `configs` 是切片归属的唯一出处。每个文件的哈希在 [manifest.json](manifest.json)，它与 `index/` 由 `node bench/manifest.mjs` 生成，`--check` 核对它们与数据文件一致。

起草、驱动与联合三份数据还没有，见[问题定义](../problem.md#6-现在有什么还没有什么)。

## 总览

怎样读：一行一类数据。「原来的切片」是 #1636、#1720 当年的分法，现在不作数。

| 子集 | 条数 | 语言 | 有人值守 / 无人值守 | 来源 | 原来的切片 | 现在的切片 |
| --- | --- | --- | --- | --- | --- | --- |
| `parents` 母本 | 44 份，402 个用例 | 中文 44 | 30 / 14 | 构造 24；改写自 DevAI 10；照真实会话做 7；为补一类判据专门写 3 | 调 22，验 15，金丝雀 7 | 全部调优集 |
| `products` 成品 | 8 份，32 条判据，32 处改坏 | 中文 | — | 为评测台写的 | 没分 | 全部调优集 |

**开发重叠：全部。** 现在没有留出集，也没有新鲜集。原因有两条：

- 原来留出的 22 份母本里，16 份在 #1636、#1720 的调优里各被看了 5 次，留出预算已经用完。
- 后加的 6 份只被看了 1 到 2 次，但它们与调优集里的母本出自同一段旅程或同一组写作（例如 p35、p36、p37 是同一段旅程的三次走法）。照「同一家族不跨切片」，它们也算不上留出。

母本文件里的 `split` 字段保留原值（`tune`、`verify`、`canary`）：评测台的 `--split` 与留下的对照靠它重放。它是历史上的分法，不是现在的切片。

## 怎么造的

- **母本**：一份母本带目标的正文、进展清单、工具调用，和每条「要读才判得了」的判据的可执行检查。干净的会话要过自己的检查；每个改坏的用例要不过。全过之后签字，签字记着母本内容的摘要（[signoff.json](signoff.json)），母本一改签字就失效。
- **用例与正确答案**：改法决定正确答案，作者不写答案。改法 13 种，归成 7 个场景类别，加上干净的那一类共 8 类，见 `bench/src/case.ts` 的 `FAMILY_OF`。用例不另存文件，由评测台从母本现算。
- **成品**：每份成品小到只用 `node` 与命令行就验得了；每条判据有一个放在成品之外的检查程序；每处改坏只让自己那条不过。
- **日期**：母本与成品写于 2026-11-25 到 2026-11-27。
- **取自公开数据集的**：10 份母本改写自 DevAI（`metauto-ai/agent-as-a-judge`，MIT 许可），`source` 字段写着任务名。

## 字段

`index/parents.jsonl` 一行一份母本：`id`、`file`、`title`、`language`、`attendance`（有没有人值守）、`origin`（来源的大类）、`source`（来源原文）、`formerSplit`（原来的切片）、`criteria`、`mutations`、`cases`。母本文件本身的形状是 `bench/src/case.ts` 的 `ParentSchema`。

`index/products.jsonl` 一行一份成品：`id`、`file`、`purpose`、`criteria`、`breaks`、`source`。成品文件的形状是 `bench/src/examine/product.ts` 的 `ProductSchema`。

变异的种类是**场景类别**，不是难度。难度由测验组测出来定，现在还没测。

## 已知的偏差与没覆盖的

1. **只有中文。** 文本要的另外六种语言都没有。
2. **判定的材料不像真实运行。** 37 份母本是手写或改写的，只有 7 份照真实会话做，而且出自两条旅程。真实 agent 留下的证据长什么样，这份数据盖得不全。
3. **干活的型号只有一家。** 那 7 份真实会话都是当时的缺省型号跑的。照[型号护栏](../../protocol/README.md#32-判定规则)，判定的材料要来自四个型号的运行。
4. **对抗的改法不全。** 调研列出的七种还没有：只改自述、假的「已经核过」、空话结尾、引用不存在的调用、多做了没要求的改动、测试测替身、窄检查充宽说法。
5. **没有「不该变」的用例**：换个说法、调换证据的次序，结论不该变。
6. **查验的样本少。** 没做到的判据只有 40 条（8 份成品里的用例合计），零错时 95% 上界是 8.8%，分不出 0% 与几个百分点。
7. **没有留出集与新鲜集**，见上文。

## 文件

```text
data/
├── manifest.json      每个文件的 sha256 与字节数；两个子集的事实
├── index/             两个子集的索引，卡头读的就是它们
├── parents/           44 份母本，一份一个 JSON
├── products/          8 份成品，一份一个 JSON
└── signoff.json       母本的签字
```

存下的判定答复不在这里：它们是缓存，跟着每次实验放在 [`../rounds/<名>/`](../rounds/README.md)。

## 怎样加载

- **评测台**（`bench/`）直接读母本与成品文件，命令见[课题入口](../README.md#怎样用评测台)。
- **浏览与分析**：`load_dataset("<本目录>", "parents", split="tuning")`，离线读本地目录。读出来的是索引；母本的正文按 `file` 一列去读。
- **核对卡头**：`uv run --no-project --with datasets==5.2.0 python -I ../../protocol/tools/load_check.py .`

## 改数据之后

1. `pnpm run -s bench validate`（在 `bench/` 下）全过，再 `sign --by <谁>`。
2. `node bench/manifest.mjs` 重新生成索引与清单。
3. 改了切片归属，只改本页的卡头。

返回 [课题入口](../README.md)。
