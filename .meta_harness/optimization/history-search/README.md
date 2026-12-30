---
topic: history-search
piece: 工具：`Sessions` 的 `search`，与人的搜索页共用的检索和补词
status: 开着，三轮都已完成，定稿随 #2858 进产品
anchor: 轨道 f9ad3280bf
---

# 课题：history-search

让人和 agent 不论用哪种语言、记不记得原话，都能在前十条里找回历史里说过的那句话，而找东西这件事不拖慢 agent 干活，也不要求好电脑。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 知道现在怎样 | 本页，加 [report/README.md](report/README.md) |
| 接着调 | [problem.md](problem.md)，再读 [台账](rounds/README.md)与最近的一轮 |
| 改方法论文 | [papers/asking-in-the-languages-of-the-history](papers/asking-in-the-languages-of-the-history/README.md) |
| 找外部做法 | [sources.md](sources.md) |

## 现行做法

规则的权威在[搜历史的规格](../../../packages/session/docs/specs/history-search.md)，这里只写要点。

- **底座，人人都有**：全文索引，BM25 计分；在本机从会话标题认出历史里有哪些语言，由问的一方按语言补上别的说法。人的页面请一个小模型补，agent 自己补。
- **按意思找，人打开才有**：查表式静态向量，只在本机算，两路按名次相加。
- **读一遍再排，人打开才有**：小模型读前 30 条的片段，把最像的排到最前面。只用在人的搜索页。

## 数据

题库在私有数据仓库，由 [data-pin.json](data-pin.json) 钉住；说明书是那边的 `history-search/README.md`。

| 切片 | 题 | 语言 | 用途 | 留出预算 |
| --- | --- | --- | --- | --- |
| 调优 | 1,409 | 九种 | 逐轮用 | 不限 |
| 留出 | 934 | 九种 | 收口用，与调优没有重叠的人 | 5 次里用了 1 次 |
| 新鲜 | 1,323 | 二十种 | r02 终验看过一次，此后只当调优用 | 用完 |
| r03 | 644 | 二十七种 | 改对认语言之后看过一次，此后只当调优用 | 用完 |

每道题在为它拼的一份历史里问：40、400 或 2,000 段对话，以一种语言为主、两种对半或多种混存。

## 怎样重放

先构建仓库，再在仓库根跑。模型的调用不在脚本里：`ask` 写出要问的话，由跑的人去问、把回复存下来，`read` 再读回，所以同一份回复可以反复重放而不再花钱。

| 脚本 | 量什么 |
| --- | --- |
| `bench/reword.mjs` | 产品会怎样请小模型补词，读回之后得到哪些词 |
| `bench/product.mjs` | 产品自己的检索，三列：自己的话、加补词、再加按意思找 |
| `bench/reread.mjs` | 读一遍再排之后的次序 |
| `bench/judge.mjs` | 命中、差与区间、逐语言对、各切片 |
| `bench/footprint.mjs` | 按意思找占的内存、处理器、磁盘 |
| `bench/serve.mjs` | 把产品的检索开成一个本机的口，给 agent 试场用 |

`product.mjs` 只读仓库的 `dist`；它要的模型目录里放 `config.json`、`tokenizer.json`、`model.safetensors` 三个文件，地址与散列见发行缺省 `apps/harness-server/src/local/history-meaning-defaults.ts`。

## 还没做的

- 题是模型写的，不是人真搜过的。
- agent 干活的长记录上命中只有一半左右，题也少，见 [r01](rounds/r01/README.md#留出集)。
- 图片与语音里的内容不收。
- 重排用的是会说话的小模型；专门的重排模型更便宜也更快，等 Model 领域有了这一类再换。

返回 [优化区](../README.md)。
