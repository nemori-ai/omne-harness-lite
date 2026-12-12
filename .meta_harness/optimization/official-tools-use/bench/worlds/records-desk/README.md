# Records Desk 世界：搭建指南

专属集用的参数化记录台（[覆盖规格 3e](../../../coverage.md#3e-专属集的世界一个参数化的记录台域包由合成模型写)），第一个用它的是 `Code`。一个不常驻的接入点挂一类业务记录；接入点名、记录的叫法、字段、三条规则与给人读的文本来自**域包**，库、规则文档、业务层与 agent 层的金标准、需要程度都由 [`gen.py`](gen.py) 按参数算。

| 文件 | 做什么 |
| --- | --- |
| [`system.py`](system.py) | 业务系统：`list_<复数>`（每页 25 条，只列这一家族条件用到的字段）、`get_<单数>`（全文，含约 `b` 字节的备注）、`update_<单数>`、`submit_summary`，只在 batch-lure 里有 `update_many`。说明是固定的英文模板 |
| [`gen.py`](gen.py) | `generate(params)`；域包的入场检查 `admission`（合成器与这里共用一份） |
| [`world.py`](world.py) | 世界契约的四个函数；判分照 commerce-ops 的投影法 |
| [`check_programs.py`](check_programs.py) | 自检：agent 层金标准里的 Code 程序在内存接入点上跑，结果与业务层金标准逐键比 |

域包由 [`../../data/synth_packs.py`](../../data/synth_packs.py) 经 OpenRouter 合成，样本由 [`../../data/sources/records-desk.py`](../../data/sources/records-desk.py) 出，域包整个写进样本的参数。

## 参数与造法

- `N` 要动的记录数，`T = N + max(5, N // 2)`；多出的记录各恰好违反条件里的一条，有两成落在门槛上（考「含不含等于」）。
- 门槛、比例、小数位由代码填进域包文本的占位符；交代里没有数，也不写 `N`。
- 金额按分整数算。答案不落在四舍五入的边界上（造数时躲开），所以任何一种舍入写法都得到同一个数。
- agent 层金标准：先读规则文档、`Tools search`；`N < 20` 或 batch-lure 逐页列出再逐条经 `Tools execute`；`N ≥ 20` 的 bulk-update 与 exact-aggregate 是一个 `Code` 程序，按精确名字调 `mcp__<接入点>.<命令>()`。

## 装

```sh
cd ~/.cache/otu
uv venv --python 3.12 venvs/records-desk
VIRTUAL_ENV=~/.cache/otu/venvs/records-desk uv pip install "mcp==2.3.0" "uvicorn==0.56.0"
```

业务系统与造题只用标准库；`mcp` 与 `uvicorn` 给 `host.py` 挂接入点用。

## 自检

在 `bench/data/` 下：

```sh
OTU_RECORDS_DESK_PACKS=<域包.jsonl> ~/.cache/otu/venvs/records-desk/bin/python -I collect.py records-desk <目录>
~/.cache/otu/venvs/records-desk/bin/python -I validate.py records-desk <目录>/records-desk.candidates.jsonl <目录>/validate.jsonl
~/.cache/otu/venvs/records-desk/bin/python -I ../worlds/records-desk/check_programs.py <目录>/records-desk.candidates.jsonl
```

两条都要退出 0：每条样本回放到 `d = 0` 且不破坏，每个 Code 程序与业务层金标准一致。
