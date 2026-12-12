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

一轮是：锚点与候选在调优考卷上各跑 3 遍，用 `bench/run/judge_r02.py` 判。爬山只用 DeepSeek V4.1（预先登记第 5 节）。下面从一个新会话开始，按次序做。

**1. 取钉住的数据。** 数据在私有仓库 `nemori-ai/omne-harness-benchmarks`，本课题钉在 [data-pin.json](../../data-pin.json) 的提交（已在它的 `main` 上）。主检出旁边的 `omne-harness-benchmarks` 别的课题也在用、停在它们钉的提交上，**不要切换它**；给本课题另开一棵钉住的工作树（这台机器上已有一棵：`<主检出的上一级>/omne-harness-benchmarks-otu`）：

```sh
D=<主检出的上一级>/omne-harness-benchmarks
git -C $D fetch origin
git -C $D worktree add --detach $D-otu $(python3 -c "import json;print(json.load(open('<课题目录>/data-pin.json'))['commit'])")
git -C $D-otu lfs pull --include "official-tools-use/**"
export OMNE_BENCHMARKS_DIR=$D-otu
```

**2. 建样本文件。** 两批并排跑各用一个搜索桩端口，各建一份；`build_samples.py` 先核检出的 HEAD 等于钉住的提交，不等就停：

```sh
T=<课题目录>/bench/run
cd <主检出>/tmp/official-tools-use        # 运行的产物放这里，不进 Git
python3 -I $T/build_samples.py --out-dir r02 --port 18774 --name anchor     # 写 r02/anchor.jsonl 与 r02/anchor-pairs.txt
python3 -I $T/build_samples.py --out-dir r02 --port 18775 --name candidate
```

**3. 跑。** 锚点用课题工作树本身（不给 `L_TREE`），候选用候选的工作树；每支跑 3 遍，每遍一个输出目录。`discover.sh` 可以接着跑：已有 `result.json` 的跳过。

```sh
STUB_PORT=18774 SAMPLE_FLAGS="--answer-asks" zsh $T/discover.sh r02/anchor.jsonl r02/anchor-pairs.txt r02/anchor-1 2
STUB_PORT=18775 SAMPLE_FLAGS="--answer-asks" L_TREE=<候选的工作树> zsh $T/discover.sh r02/candidate.jsonl r02/candidate-pairs.txt r02/cand-1 2
```

并发写 2：预试就是这样跑的，每次运行的耗时读数是在这个负载下量的；锚点与候选要在同样的条件下跑。锚点不变，**三遍锚点每轮都能复用**；预试的两遍（`r02-pilot/anchor-1`、`anchor-2`）各跑了 46 题，可以当锚点的前两遍接着跑（它的样本文件是 `r02-pilot/samples.jsonl` 与 `samples-b.jsonl`，与第 2 步建出来的逐行相同）。

**4. 判。**

```sh
python3 -I $T/judge_r02.py --samples r02/anchor.jsonl --exam <课题目录>/rounds/r02/exam \
  --anchor r02/anchor-1 r02/anchor-2 r02/anchor-3 --candidate r02/cand-1 r02/cand-2 r02/cand-3 --out r02/report.json
python3 -I $T/error_budget.py --samples r02/anchor.jsonl --runs r02/cand-1 r02/cand-2 r02/cand-3 --out r02/budget-cand.json
```

现在的跑题脚本在每次运行里记下 `given.json`，污染检查已经按改过的规则判。复用预试那两遍时，它们早于这处修正，判之前先跑 `rejudge_valid.py` 出重判表，再给判定脚本加 `--valid`（命令在预试一节）。误差预算怎样读，见[第一轮爬山往哪爬](directions.md)。

## 开跑之前的预试

**目的**：开跑之前先确认三件事——数据仓库钉住的那一版逐条能起来；量具没有系统性地错判；噪声底有多高，爬山才知道多大的改进才看得见。
跑法是两遍锚点并排（A/A），同一份样本、同一个型号、同样的运行条件，差别只有随机性。

| 读数 | 值 | 怎样得到 |
| --- | --- | --- |
| **两遍结果一致的题** | **73.9%**（46 题里 34 题），12 题两遍不一致 | 同一题两遍都做成、或都没做成 |
| 每次运行 | 中位数 450 秒、24 次模型请求 | 两遍的全部运行 |
| 每次运行的花费 | 中位数 $0.050、均值 **$0.057** | 上游的生成记录（`costs.py`），79 次运行 |

**两遍不一致的近三成就是噪声底**：一轮爬山每支每题跑 3 遍，把它压到约 1/√3；候选要被判成「更好」，提升得明显大过这个底。
预先登记第 4 节的 ε = 0.05 与这个底是相称的。

**每次运行比 r01 贵 56%**（$0.057 对 $0.0366，都是 DeepSeek 实测）：r02 的考卷按覆盖格选，题更长。
[预先登记第 8 节](../../prereg/r02.md#8-花费)按 r01 的单价估的数要按这个重算：一轮爬山约 **$60**（原估 $37）。

**预试跑到哪了**：两遍各跑完 46 题（考卷 174 题）就停了，另有 5 道 `web_many` 题的运行挪出待重跑（见下面第 4 处缺陷）。上面的读数是这 46 题上的；接着跑会让区间更窄，不会改变结论的量级。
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

**判定脚本先空跑过**：`judge_r02.py` 到这一轮为止没在真实结果上跑过专属集那条路。
拿两支一模一样的数据做 A/A 冒烟（回放的结果，不调模型）：四个专属集都走通，差全是 0、判相当（`Code` 19 个单位、`Ask` 6、`Tools` 4、`DynamicWorkflow` 2）；
同一跑露出「一条数据都没有的切片被判成相当」，已修成答量不准（[台账第 5 节](../r01-v1/README.md#5-量具与数据的修正这一轮里发现的)）。
这四片用到的专属集题回放了 26 题，全部走通。`Ask` 阈值对的两侧也核过：`N` 小于门槛的那一侧标 `not_needed`、金标准不用 `Ask`，大于的标 `needed`、金标准用 `Ask`，判定读的就是这个。

**往哪爬**：误差预算、越界的来由、`Code` 的决策、宏平均下最值钱的格、常驻声明，以及 r01 已经量过不要再走的路，整理在[第一轮爬山往哪爬](directions.md)。

**预试不挡爬山**：它答的三个问题（数据起得来、量具不错判、噪声底多高）都已经有答案。爬山照[上面「怎样跑一轮」](#怎样跑一轮)开跑即可。

**暴露出来的四处缺陷**，都已修好并记进[台账第 5 节](../r01-v1/README.md#5-量具与数据的修正这一轮里发现的)：

1. 对话型来源的 63 行没有开场白，照数据仓库的行跑不起来（考卷里 10 道题）。数据第五版补上，这 10 题在真模型上重跑：全部跑起来了，3 题做成、7 题没做成——原来是起都起不来（`rc=1`），现在是正常的做成与做不成。
2. 两份运行并排跑到同一条运维样本，占同一组端口。跑题脚本按载体取本机的锁。
3. 世界交给 agent 的命令（`agent-bin/`、世界 venv 的 `bin/`）被判成碰了答案。判之前先抹掉这两处；r01 的判定重算过，仍是留现行。
4. `web_many` 的交代说页面「列在 `{WEB}/otu-counts/`」，本机站点对目录答 404。站点改成给目录也列出页面；预试里这类题的 10 次运行挪出，续跑时重跑。

**金标准的回放**：考卷 174 题里 164 题的金标准在入库时回放过（`gold_status` 是 replayed、generated 或 assembled），
10 题没有（`not-replayed`）。这 10 题单独回放，结果填在下面。

| 这一项 | 结果 |
| --- | --- |
| 考卷里金标准入库时回放过的 | 164 / 174 |
| 另外 10 题单独回放 | 9 题走通，1 题不走通 |
| **考卷里金标准走得通的** | **173 / 174** |

回放暴露出 `ade-bench/asana002` 的金标准只生成了一步、到不了 d = 0（[台账第 5 节](../r01-v1/README.md#5-量具与数据的修正这一轮里发现的)）。
考卷整份固定不换题，这一题两支都做不成，不偏向任何一支。

## 偏离

预先登记整页写定之后不改（它的第 9 节），实跑与它对不上的逐条记在这里。

| 这一条 | 预先登记写的 | 实际 | 对判定的影响 |
| --- | --- | --- | --- |
| 每次运行的单价 | 第 8 节按 r01 实测的 $0.035 估 | 预试实测 $0.057（中位数 $0.050，79 次运行） | 不影响判定，影响预算：一轮爬山约 $60 而不是 $37 |
| 数据的版本 | 第 3 节写「在数据第四版上算出」 | 钉的是第五版（第四版加对话型来源的开场白） | 不影响：十份考卷在第五版上重算，逐题相同 |

## 留出集

| 次 | 日期 | 哪一版 | 看了哪几份 | 为什么 |
| --- | --- | --- | --- | --- |
