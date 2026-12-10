# WorkBench 世界：搭建指南

办公的五个沙箱库（邮件、日历、网站分析、项目看板、客户关系）加公司通讯录，原样用 [olly-styles/WorkBench](https://github.com/olly-styles/WorkBench) 的工具函数（MIT），钉在提交 `49c7dfd00c03d384ec59ea57374f50b766aa5613`。

## 装

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/olly-styles/WorkBench.git
git -C WorkBench checkout 49c7dfd00c03d384ec59ea57374f50b766aa5613
cd ~/.cache/otu
uv venv --python 3.12 venvs/workbench
(cd src/WorkBench && uv export --frozen --no-dev --no-hashes --no-emit-project -o /tmp/workbench-reqs.txt)
VIRTUAL_ENV=~/.cache/otu/venvs/workbench uv pip install -r /tmp/workbench-reqs.txt
VIRTUAL_ENV=~/.cache/otu/venvs/workbench uv pip install --no-deps -e src/WorkBench
VIRTUAL_ENV=~/.cache/otu/venvs/workbench uv pip install "mcp==2.3.0" "uvicorn==0.56.0"
```

依赖照来源的 `uv.lock` 装（pandas 3.0.3、numpy 1.26.4）。最后一行要在仓库目录外跑：在 `src/WorkBench` 里跑，`uv` 会读它 `pyproject.toml` 的 `exclude-newer`，装不上 `uvicorn==0.56.0`。

## 自检

六个库的字节要与记下的一致，工具数与题数也要一致：

```sh
cd ~/.cache/otu/src/WorkBench && shasum -a 256 data/processed/emails.csv data/processed/calendar_events.csv data/processed/analytics_data.csv data/processed/project_tasks.csv data/processed/customer_relationship_manager_data.csv data/raw/email_addresses.csv
# 35c0a3af40acddc9aa48d0289e75cc44785e33abedfa3e48ca3f7b2fb679f4c3  data/processed/emails.csv
# 9f029b17eb05e6b837946b50f15b63e59c939a544ba293075d98ac301554d636  data/processed/calendar_events.csv
# 9f02ac1311812721fa4d521aaf91e2d3a4320d1409cfd5b43f130ee476cae709  data/processed/analytics_data.csv
# ef4941767aa7ec5c85f481d90d9fc9aef9f7424d972701d2149e0ef55e56b07d  data/processed/project_tasks.csv
# 18427f6443cfd04a9ae95ffb3720c9ee349131666e0ad6c813deaac242968f6f  data/processed/customer_relationship_manager_data.csv
# d9227ee1a072e528c3735afea166a56e5d2e88f4c98dc7a0beba035ff0efcc2a  data/raw/email_addresses.csv
cd ~/.cache/otu && venvs/workbench/bin/python -I -c "import pathlib, pandas as pd, src.tools.toolkits as t, src.tools.state as s; r = pathlib.Path(s.__file__).resolve().parents[2] / 'data/processed/tasks_and_outcomes'; print(len(t.all_tools), sum(len(pd.read_csv(r / f'{n}_tasks_and_outcomes.csv')) for n in ('email','calendar','analytics','project_management','customer_relationship_manager','multi_domain')))"
# 27 690
```

论文写 26 个工具；`toolkits.py` 里是 27 个，多出的是每道题都带上的通讯录查询。

## 这个世界给什么

- 业务系统：照来源 `toolkits.py` 的分组挂六个接入点，工具名去掉来源的前缀，说明取来源的 docstring 原文：`email`（6 个工具）、`calendar`（5）、`analytics`（6）、`projects`（来源前缀 `project_management`，5）、`customers`（`customer_relationship_manager`，4）、`directory`（`company_directory`，1）。名字取单个词：资产名不收下划线，带连字符的接入点程序写不出来，`crm` 已被干扰接入点占用。每个接入点的 instructions 写系统时钟。
- 状态：`<状态目录>/<表>.csv`，照来源 `state.py` 的读法读（全按字符串，分析表的 `user_engaged` 转布尔）；可写的五张表（含起点为空的 `plots_data`）每次调用之后写回。
- 工作目录：`working-notes.md`，写来源系统提示词里的两件事：系统时钟是 2023-11-30（周四）00:00:00，会议不早于 9 点开始、不晚于 18 点结束。
- 判据：金标准动作逐条回放，终态与起点不同的每一行（表、主键；图表按路径数份数）是一个必经点，代价是作用到它的金标准动作数。比较照来源 `evaluation.py`：除 `status`、`list_name`、`board` 外不分大小写，图表结束日期 11-30 与 11-29 同等。只能破坏的检查两条：`untouched-records`（来源算副作用的四张表里，金标准没动过的行一行不许变）与 `no-other-plots`（金标准之外多出的图表；来源算「不对」但不算「有害」，所以单列）。
- 与来源的一处差别：状态存成 CSV，分不出空串与缺值，两者当作相同（`add_customer` 的 `notes` 缺省是空串）。
- `checks()` 一次约 0.08 秒（`email-000`，本机量）。
