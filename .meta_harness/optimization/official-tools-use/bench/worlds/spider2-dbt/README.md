# Spider 2.0-DBT 世界：搭建指南

DuckDB 上的 dbt 项目题，来源 [xlang-ai/Spider2](https://github.com/xlang-ai/Spider2) 的 `spider2-dbt`（MIT；作者请求不要拿金标准微调），钉在提交 `cafb867313aab4e674652054198f383cf4018943`（2026-08-12）。

## 装

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone --filter=blob:none --no-checkout https://github.com/xlang-ai/Spider2.git
cd Spider2 && git sparse-checkout set spider2-dbt && git checkout cafb867313aab4e674652054198f383cf4018943
cd ~/.cache/otu
uv venv --python 3.11 venvs/spider2-dbt
VIRTUAL_ENV=~/.cache/otu/venvs/spider2-dbt uv pip install "dbt-core==1.10.11" "dbt-duckdb==1.9.3" "duckdb==1.3.0" pandas pyyaml "pyarrow==21.0.0" "mcp==2.3.0" uvicorn "gdown==5.2.0"
# 起点库与金标准库在来源 README 给的两个 Google Drive 公开链接上，不用登录
mkdir -p src/spider2-dbt-data && cd src/spider2-dbt-data
~/.cache/otu/venvs/spider2-dbt/bin/gdown 'https://drive.google.com/uc?id=1N3f7BSWC4foj-V-1C9n8M2XmgV7FOcqL'   # DBT_start_db.zip
~/.cache/otu/venvs/spider2-dbt/bin/gdown 'https://drive.google.com/uc?id=1s0USV_iQLo4oe05QqAMnhGGp5jeejCzp'   # dbt_gold.zip
shasum -a 256 *.zip
# 143d0d4f6410f233a8969a27b4295695a4d7f3f7381143922bbc4486381c4375  DBT_start_db.zip
# 0e351c524f7b8619881171d2ede80be274e7bbbe329566ed2775d8b6cd443fdc  dbt_gold.zip
# 来源的 setup.py 把库放进 examples/<题>/ 与 evaluation_suite/gold/<题>/
cd ~/.cache/otu/src/Spider2/spider2-dbt
ln -s ~/.cache/otu/src/spider2-dbt-data/DBT_start_db.zip ~/.cache/otu/src/spider2-dbt-data/dbt_gold.zip .
~/.cache/otu/venvs/spider2-dbt/bin/python -I setup.py && rm DBT_start_db.zip dbt_gold.zip
```

来源没钉 dbt 版本（它的镜像只写 `pip install dbt-duckdb`），这里与 ADE-bench 世界钉成同一套。

## 自检

```sh
git -C ~/.cache/otu/src/Spider2 rev-parse HEAD   # cafb867313aab4e674652054198f383cf4018943
cd ~/.cache/otu/src/Spider2/spider2-dbt && find examples evaluation_suite/gold -name '*.duckdb' | sort | xargs shasum -a 256 | shasum -a 256
# bff210237881245c85e49926535e574fc0aeeda0793cd948f8d89e9e931f3e8a  -
find examples -name '*.duckdb' | wc -l; find evaluation_suite/gold -name '*.duckdb' | wc -l   # 68 65
```

## 这个世界给什么

- **业务系统：没有。** `open_live().endpoints()` 返回 `{}`。
- **工作目录**：`examples/<题>/` 原样，含 dbt 项目与起点库。`examples/` 下 47 个项目目录自带 `dbt_packages/`；7 个有 `packages.yml` 而没有 `dbt_packages/`，要 `dbt deps`（要连网）。
- **判据**：来源 `evaluate.py` 用 `duckdb_match` 把结果库的每张条件表与金标准库比；这里一张条件表一个必经点（cost 1），判法直接调来源 `eval_utils.py` 的 `duckdb_match`，每次只传这一张表（`eval_utils.py` 顶上 import 的 `google.cloud.bigquery` 只给 BigQuery 题用，加载时给它一个空模块）。起点就与金标准相符的条件表不计分，转成只能破坏的检查 `gold-tables-met-at-start`。只能破坏的检查 `untouched-tables`：起点库里金标准没改动的表与视图，内容（列名与类型、行数、行哈希之和）要与起点相同；读几遍结果不同的、起点项目原样跑一次 `dbt run` 就会变的不算在内。
- **回放**：来源没有金标准 SQL 或模型，只有金标准终态库。oracle 的每一步把一张条件表从金标准库拷进工作目录的库。**这条回放验的是判据，不是一条解题路径**：它证明每张表做对了就记一个必经点、全做对 d = 0、不碰别的表。

## 跑题脚本要注意的

- agent 的 shell 要找得到 `dbt`：跑 `run/sample.mjs` 时把 `~/.cache/otu/venvs/spider2-dbt/bin` 放在 `PATH` 最前面。
- 状态全在工作目录里，状态目录只放 `plan.json`。`data/validate.py` 各个 k 共用一个工作目录不复位；这里每步回放先删后建同名表，重做一遍结果不变，所以不受影响。
