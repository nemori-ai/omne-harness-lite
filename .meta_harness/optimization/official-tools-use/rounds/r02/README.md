# r02：爬山的第一轮

**现状（2026-12-12）：框架已定，候选还没跑。** 判法、考卷、型号、运行条件、花费都写在[预先登记 r02](../../prereg/r02.md)；它的第 1、2 节（这一版动哪几维、每一维的预测）由爬山的人在第一次跑候选之前填。

## 考卷

题号清单在 [exam/](exam/)，由 `bench/data/exam.py` 在数据仓库钉住的那一版上算出，整份固定：

| 考卷 | 调优 | 留出 |
| --- | --- | --- |
| 主集（按覆盖格配额） | 74 | 25 |
| `Code` 专属集 | 49 | 49 |
| `Ask` 专属集 | 35 | 25 |
| `Tools` 专属集 | 8 | 8 |
| `DynamicWorkflow` 专属集 | 8 | 8 |

留出每份最多看 5 次，每看一次在下面「留出集」一节记一行。

## 怎样跑一轮

一轮是：锚点与候选在调优考卷上各跑 3 遍，用 `bench/run/judge_r02.py` 判。爬山只用 DeepSeek V4.1（预先登记第 5 节）。

```sh
# 在主检出的 tmp/official-tools-use 下；样本文件由数据仓库钉住的那一版加上本机搜索桩生成，见下面「开跑之前的预试」
T=<课题目录>/bench/run
STUB_PORT=18774 SAMPLE_FLAGS="--answer-asks" zsh $T/discover.sh <样本.jsonl> <型号与编号.txt> <锚点输出目录> 3
STUB_PORT=18775 SAMPLE_FLAGS="--answer-asks" L_TREE=<候选的工作树> zsh $T/discover.sh <样本.jsonl> <型号与编号.txt> <候选输出目录> 3
python3 -I $T/judge_r02.py --samples <样本.jsonl> --exam <课题目录>/rounds/r02/exam \
  --anchor <锚点三遍的目录>... --candidate <候选三遍的目录>... --out <报告.json>
```

两批并排跑要各给一个 `STUB_PORT`，样本里的 `web_search` 指到哪个端口，那一批就用哪个。

## 开跑之前的预试

（出数后填。）

## 留出集

| 次 | 日期 | 哪一版 | 看了哪几份 | 为什么 |
| --- | --- | --- | --- | --- |
