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

**目的**：开跑之前先确认三件事——数据仓库钉住的那一版逐条能起来；量具没有系统性地错判；噪声底有多高，爬山才知道多大的改进才看得见。
跑法是两遍锚点并排（A/A），同一份样本、同一个型号、同样的运行条件，差别只有随机性。

| 读数 | 值 | 怎样得到 |
| --- | --- | --- |
| **两遍结果一致的题** | **69.8%**（43 题里 30 题），13 题两遍不一致 | 同一题两遍都做成、或都没做成 |
| 每次运行 | 中位数 460 秒、26 次模型请求 | 两遍的全部运行 |
| 每次运行的花费 | 中位数 $0.044、均值 **$0.0555** | 上游的生成记录（`costs.py`），49 次运行 |

**两遍不一致的近三成就是噪声底**：一轮爬山每支每题跑 3 遍，把它压到约 1/√3；候选要被判成「更好」，提升得明显大过这个底。
预先登记第 4 节的 ε = 0.05 与这个底是相称的。

**每次运行比 r01 贵 52%**（$0.0555 对 $0.0366，都是 DeepSeek 实测）：r02 的考卷按覆盖格选，题更长。
[预先登记第 8 节](../../prereg/r02.md#8-花费)按 r01 的单价估的数要按这个重算：一轮爬山约 **$58**（原估 $37）。

**预试跑到哪了**：两遍各跑完 43 题（考卷 174 题）就交出。上面的读数是这 43 题上的；接着跑会让区间更窄，不会改变结论的量级。
要接着跑，用同样的两条命令，已有 `result.json` 的会跳过：

```sh
cd <主检出>/tmp/official-tools-use
T=<课题目录>/bench/run
STUB_PORT=18774 SAMPLE_FLAGS="--answer-asks" zsh $T/discover.sh r02-pilot/samples.jsonl r02-pilot/pairs.txt r02-pilot/anchor-1 2
STUB_PORT=18775 SAMPLE_FLAGS="--answer-asks" zsh $T/discover.sh r02-pilot/samples-b.jsonl r02-pilot/pairs.txt r02-pilot/anchor-2 2
python3 -I $T/rejudge_valid.py --samples r02-pilot/samples.jsonl --runs r02-pilot/anchor-1 r02-pilot/anchor-2 --map r02-pilot/valid-map.json
python3 -I $T/pilot_stats.py --samples r02-pilot/samples.jsonl --exam <课题目录>/rounds/r02/exam \
  --runs r02-pilot/anchor-1 r02-pilot/anchor-2 --valid r02-pilot/valid-map.json
```

**预试不挡爬山**：它答的三个问题（数据起得来、量具不错判、噪声底多高）都已经有答案。爬山照[上面「怎样跑一轮」](#怎样跑一轮)开跑即可。

**暴露出来的三处缺陷**，都已修好并记进[台账第 5 节](../r01-v1/README.md#5-量具与数据的修正这一轮里发现的)：

1. 对话型来源的 63 行没有开场白，照数据仓库的行跑不起来（考卷里 10 道题）。数据第五版补上。
2. 两份运行并排跑到同一条运维样本，占同一组端口。跑题脚本按载体取本机的锁。
3. 世界交给 agent 的命令（`agent-bin/`、世界 venv 的 `bin/`）被判成碰了答案。判之前先抹掉这两处；r01 的判定重算过，仍是留现行。

**金标准的回放**：考卷 174 题里 164 题的金标准在入库时回放过（`gold_status` 是 replayed、generated 或 assembled），
10 题没有（`not-replayed`）。这 10 题单独回放，结果填在下面。

| 这一项 | 结果 |
| --- | --- |
| 考卷里金标准入库时回放过的 | 164 / 174 |
| 另外 10 题单独回放 | 9 题走通，1 题不走通 |
| **考卷里金标准走得通的** | **173 / 174** |

回放暴露出 `ade-bench/asana002` 的金标准只生成了一步、到不了 d = 0（[台账第 5 节](../r01-v1/README.md#5-量具与数据的修正这一轮里发现的)）。
考卷整份固定不换题，这一题两支都做不成，不偏向任何一支。

## 留出集

| 次 | 日期 | 哪一版 | 看了哪几份 | 为什么 |
| --- | --- | --- | --- | --- |
