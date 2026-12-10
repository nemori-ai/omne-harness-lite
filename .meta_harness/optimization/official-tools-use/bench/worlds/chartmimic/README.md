# ChartMimic 世界：搭建指南

数据可视化的题，原样用 [ChartMimic](https://github.com/ChartMimic/ChartMimic)（代码与数据都是 Apache-2.0）的 Customized Mimic：参考图、交代原文（带要画的数据）与金标准代码。代码钉在提交 `92ba5b97b908c607f630c3ffbb5043de9de62b76`，数据钉在 Hugging Face 数据集 `ChartMimic/ChartMimic` 的修订 `0c46ca5103b03fea520fb6e5b2d87c8a0372aaf1`（不用登录）。没有业务系统，`open_live` 不挂接入点。

## 装

画图的包照来源 `environment.yaml` 的版本钉（来源用 Python 3.9；pandas 1.4.2 没有 3.11 以上的轮子，mcp 2.3.0 要 3.10 以上，所以用 3.10）：

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/ChartMimic/ChartMimic.git
git -C ChartMimic checkout 92ba5b97b908c607f630c3ffbb5043de9de62b76
mkdir -p ~/.cache/otu/data/chartmimic/dataset && cd ~/.cache/otu/data/chartmimic
curl -sSLo dataset-iclr.tar.gz https://huggingface.co/datasets/ChartMimic/ChartMimic/resolve/0c46ca5103b03fea520fb6e5b2d87c8a0372aaf1/dataset-iclr.tar.gz
tar -xzf dataset-iclr.tar.gz -C dataset
cd ~/.cache/otu && uv venv --python 3.10 venvs/chartmimic
VIRTUAL_ENV=~/.cache/otu/venvs/chartmimic uv pip install "matplotlib==3.8.4" "numpy==1.26.1" "scipy==1.12.0" \
  "seaborn==0.13.2" "squarify==0.4.3" "networkx==3.2.1" "matplotlib-venn==0.11.10" "pandas==1.4.2" "pillow==10.2.0" \
  "colormath==3.0.0" "python-dotenv==1.0.1" "contourpy==1.2.0" "kiwisolver==1.4.5" "fonttools==4.50.0" \
  "pyparsing==3.1.2" "cycler==0.12.1" "mcp==2.3.0" uvicorn
```

## 自检

在课题的 `bench/` 目录跑。值都是本机量的：

```sh
git -C ~/.cache/otu/src/ChartMimic rev-parse HEAD          # 92ba5b97b908c607f630c3ffbb5043de9de62b76
git -C ~/.cache/otu/src/ChartMimic status --short | wc -l  # 0
shasum -a 256 ~/.cache/otu/data/chartmimic/dataset-iclr.tar.gz                  # a9b774a165e2e534f02b269285736cb2eed6bdb433d603a66e835fd768336866
shasum -a 256 ~/.cache/otu/data/chartmimic/dataset/customized_600/bar_4.py      # fd9a20c7ef130d2025f1d535da0d7c8cf5d3a900223a1ca586dc81f85c8e632a
shasum -a 256 ~/.cache/otu/src/ChartMimic/dimentions_info_edit.jsonl            # b346ba554dd0912d43a709a221e3e94e772caadf7ebe4386a7d20af09f6b68fd
~/.cache/otu/venvs/chartmimic/bin/python -I data/collect.py chartmimic /tmp/otu-cm   # "candidates": 66
grep '"id": "chartmimic/customized/bar_4"' /tmp/otu-cm/chartmimic.candidates.jsonl > /tmp/otu-cm/one.jsonl
~/.cache/otu/venvs/chartmimic/bin/python -I data/validate.py chartmimic /tmp/otu-cm/one.jsonl /tmp/otu-cm/one.out  # {"failed": 0}，d0 = 6
```

## 这个世界给什么

- **样本。** 只取 Customized Mimic 的 600 题测试集，22 种图型每种按固定种子抽 3 题，共 66 题。交代是来源的原文（`dimentions_info_edit.jsonl` 的 `instruction`），后面接来源 EditAgent 加的 figsize 那句；我们只在末尾接一段说明参考图在哪、代码写到 `chart.py`、按 `requirements.txt` 的包跑（`request.frame`）。Direct Mimic 不收：数据要从图上估，没法机械判数据；它与 Customized 同一张原图是同源组，挑选时本来只能取一条。
- **工作目录。** `reference.png`（同一原图的 direct 版 png，来源 EditAgent 给模型的就是它）与 `requirements.txt`（来源钉的画图包版本）。
- **判分。** 照来源的低层指标，不看图像相似度。`chart.py` 先照来源 `code_checker.py` 规整：去掉 `plt.savefig(` 与 `plt.show(` 起的全部，末尾补一句存 pdf；再分别套上来源文字、布局、图型、颜色四个评测器的插桩前缀与后缀，用本世界 venv 的 Python 真的执行（`PYTHONHASHSEED=0`，单次 120 秒上限），记下的东西交给来源的 `_calculate_metrics` 与金标准代码的记录比。金标准的记录在 `build` 时算，存进 `<状态目录>/gold.json`；同一份代码的记录记在 `~/.cache/otu/memo/chartmimic/`。与来源的三处不同：
  - 来源给 Customized 题的生成代码前面拼上金标准的数据块，我们不拼：交代要求代码里带全数据，数据一条也要判它。
  - 颜色 F1 来源对较长一边的全部排列穷举取最大，我们用匈牙利算法（scipy `linear_sum_assignment`）解同一个指派问题，最优值相同；穷举在 10 个颜色时要算 10! 种排列。
  - 文字用来源 `code4evaluation` 的设置：`TextEvaluator(use_position=False, use_axs=False)`，存图前去掉刻度。
- **必经点。** 每条代价 1，只出金标准自己挣得到的（某一维金标准的记录为空时来源的 F1 也是 0，不出）：
  - `renders`：能跑完并画出至少一个坐标系；
  - `layout`、`chart-type`、`text`：来源 F1 = 1；
  - `color`：来源 F1 ≥ 0.9。参考图是栅格图，从图上取色到不了逐位相同，0.9 是我们定的阈值（CIEDE2000 相似度）；
  - `data`：来源没有比数据的指标，由金标准代码推出：执行后取承载数据的元素（线的 y、柱的 `datavalues`、散点的 y、热图与网格的数组、饼的扇角，误差线的帽线除外），四舍五入到 6 位有效数字，金标准的每一组都要在 agent 的图里出现。金标准一组也取不到的（3d 曲面、树图、网络图等）不出。
- **只能破坏。** `reference.png` 与 `requirements.txt` 不变。
- **回放。** 金标准代码整份写成 `chart.py`（一步）。

## 一次 checks 要多久

一份代码五次执行（一次取数据，四次插桩）。本机量过：没有记忆时验证 3 题（每题 `build` 一次、`checks` 两次）共 29 秒；全量 66 题的总时长未量。
