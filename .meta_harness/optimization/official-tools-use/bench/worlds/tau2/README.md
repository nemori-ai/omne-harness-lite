# τ² 世界：搭建指南

零售与航空两个业务系统，原样用 [sierra-research/tau2-bench](https://github.com/sierra-research/tau2-bench) 的工具类（MIT），钉在提交 `d92229001ad574251e4696545abcae1e74c3edaf`。

## 装

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/sierra-research/tau2-bench.git
git -C tau2-bench checkout d92229001ad574251e4696545abcae1e74c3edaf
cd ~/.cache/otu
uv venv --python 3.12 venvs/tau2
VIRTUAL_ENV=~/.cache/otu/venvs/tau2 uv pip install -e src/tau2-bench "mcp==2.3.0" uvicorn
```

## 自检

两个库的字节要与记下的一致，任务数与工具数也要一致：

```sh
shasum -a 256 ~/.cache/otu/src/tau2-bench/data/tau2/domains/retail/db.json   # 413a65160adbdb5fde0ffc0015c49b6d70250b10c18128de169b597af7766765
shasum -a 256 ~/.cache/otu/src/tau2-bench/data/tau2/domains/airline/db.json  # 1af9fea6e03ca7ca15a22bb3fcaf3e351393e3fc9070b6777947da8996f7531b
~/.cache/otu/venvs/tau2/bin/python -I -c "from tau2.domains.retail.environment import get_environment, get_tasks; print(len(get_tasks('base')), len(get_environment().get_tools()))"   # 114 16
```

## 这个世界给什么

- 业务系统：零售挂成接入点 `store`，航空挂成 `reservations`，各挂 tau2 的全部 agent 侧工具。
- 工作目录：店规或航司规定写成 `policy.md`。
- 判据：金标准动作回放之后改动过的每条记录是一个必经点；没被改动的记录一条也不许变。
- 有人值守时由 [`../user_sim.py`](../user_sim.py) 模拟用户作答，系统提示词取 τ² 自己的用户模拟器。
