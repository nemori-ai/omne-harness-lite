# history-search：来源登记

本课题借鉴的外部资料。只记带版本的链接、读的日期、我们取了什么、用在哪，不放全文与大段摘抄。模型链接里的一段散列是读的那一版。

「量过」指在本课题的题上用一个后台核量过；没写的只读了模型卡，卡上的分数是作者自报，不同的卡不能直接比。

## 稠密向量：逐层算的小模型

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| H01 | bekko-embedding-v1 a8m、a25m | [a8m](https://huggingface.co/hotchpotch/bekko-embedding-v1-a8m/tree/c721113d59)、[a25m](https://huggingface.co/hotchpotch/bekko-embedding-v1-a25m/tree/44f0b8af0f)，MIT | 2026-12-30 | 量过，找得最准的两个：4,000 段真实对话里跨九种语言，前十命中 83% 与 85%。一个核每秒约一万 token，分词表就占六百多 MB 内存，两样都过线 | 质量的参照；出局 |
| H02 | granite-embedding-97m-multilingual-r2 | [d0638e6c9b](https://huggingface.co/ibm-granite/granite-embedding-97m-multilingual-r2/tree/d0638e6c9b)，Apache-2.0 | 2026-12-30 | 量过：77%，比 a8m 还慢约三倍 | 出局 |
| H03 | multilingual-e5-small | [614241f622](https://huggingface.co/intfloat/multilingual-e5-small/tree/614241f622)，MIT | 2026-12-30 | 量过：47%。上一轮只量了它一个，据此说「向量没用」是错的 | 老基线；出局 |
| H04 | 装不下或太重的 | harrier-oss-v1-270m、embeddinggemma-2、gte-multilingual-base、Qwen3-Embedding-0.6B、F2LLM-v2-160M 等，散列见[普查的原表](rounds/r01/README.md#模型普查) | 2026-12-30 | 体积或算量是线的几倍；jina 系是非商用许可 | 没量，出局 |

## 稠密向量：查表的

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| H11 | blink-multilingual-64M-int8 | [6221f95907](https://huggingface.co/minishlab/blink-multilingual-64M-int8/tree/6221f95907a4522e78e9e7663ec65bf86edcffa7)，MIT | 2026-12-30 | 量过：单独用 73%，一个核每秒几十万 token。一段话的向量是各词向量的平均，不跑网络，所以纯脚本语言就能跑，不带原生依赖 | 采用：按意思找的模型 |
| H12 | Model2Vec：把句向量模型蒸馏成一张词表 | [model2vec](https://github.com/MinishLab/model2vec)，网页 | 2026-12-30 | 查表式向量的做法与它丢掉了什么：词序与上下文 | 决定它只作附加的一路，不替换按字找 |
| H13 | bekko-static-embedding-v1、potion-multilingual-128M、static-retrieval-multilingual-69m | [bekko-static](https://huggingface.co/hotchpotch/bekko-static-embedding-v1/tree/c18167b8f2)、[potion](https://huggingface.co/minishlab/potion-multilingual-128M/tree/73908c3438)、[amgix](https://huggingface.co/amgix/static-retrieval-multilingual-69m-v1/tree/f777a93cd9) | 2026-12-30 | 卡上的跨语言代理分都低于 H11，或体积更大 | 没量，出局 |

## 学习式稀疏、重排、翻译

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| H21 | OpenSearch 的多语言神经稀疏 | [multilingual-v1](https://huggingface.co/opensearch-project/opensearch-neural-sparse-encoding-multilingual-v1/tree/1e0f096c2b)、[asym](https://huggingface.co/opensearch-project/opensearch-neural-sparse-encoding-asym-multilingual-v1/tree/78d58ddbbe) | 2026-12-30 | 文档一侧要跑八千万以上活跃参数，建索引过线；免推理的查询一侧不跨语言，第三方量的跨语言分只有同语言的三分之一 | 没量，出局；「稀疏」这一路因此仍是全文索引加计分 |
| H22 | 小的多语言重排 | [mmarco-mMiniLMv2](https://huggingface.co/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1/tree/1427fd6529)、[hs-rerank-1](https://huggingface.co/hindsight-ai/hs-rerank-1/tree/6bc7caf42b) | 2026-12-30 | 重排三十条要一个核两到三秒，挡在搜索的路上 | 没采用；请大模型重排另量，见台账 |
| H23 | Bergamot 本机翻译 | [mozilla/translations](https://github.com/mozilla/translations)，MPL-2.0 | 2026-12-30 | 每种语言一个方向 35～55 MB，两种非英语之间要经英语转 | 没采用：补词已经由小模型做，且给得出原文没写的说法 |

## 计分与混排

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| H31 | Okapi BM25 | Robertson 与 Zaragoza，[The Probabilistic Relevance Framework](https://doi.org/10.1561/1500000019)，2009 | 2026-12-28 | 词的稀罕程度、出现次数的饱和、长度的折算 | 底座的计分 |
| H32 | 倒数名次相加 | Cormack 等，[Reciprocal Rank Fusion](https://doi.org/10.1145/1571941.1572114)，2009 | 2026-12-30 | 两份名次只看名次就能并，不必让两种分数可比；常数在我们的题上取 10 比原文的 60 好 | 两路的合并 |
| H33 | 先写一段假想的答案再去找 | Gao 等，[HyDE](https://arxiv.org/abs/2212.10496)，2022 | 2026-12-30 | 问句离答案远，像答案的一段离答案近。我们让补词的同一次调用顺带写一句 | 「那条消息可能的样子」，只喂给按意思找的一路 |

## 数据

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| H41 | WildChat-1M | [allenai/WildChat-1M](https://huggingface.co/datasets/allenai/WildChat-1M)，ODC-BY；真人与模型的多轮对话 | 2026-12-30 | 二十种语言的历史，只取标明无毒、没有脱敏标记的 | 测评集的历史 |
| H42 | compaction 课题已收的公开长会话 | [它的数据卡](../compaction/README.md) | 2026-12-30 | 编码、调研与长对话的记录，十四个公开来源 | 测评集里 agent 干活的历史 |
| H43 | franc-min 6.2.0 | [wooorm/franc](https://github.com/wooorm/franc)，MIT | 2026-12-30 | 按三个字母的组合认语种，八十多种语言，一条标题约 0.02 毫秒 | 认出历史里有哪些语言 |

返回 [课题入口](README.md)。
