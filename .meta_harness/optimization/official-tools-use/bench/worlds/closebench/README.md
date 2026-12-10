# CloseBench 世界：搭建指南

月结复核。原样用 [diegomoro/closebench](https://github.com/diegomoro/closebench) 0.2.2 的生成器、agent 赛道的任务摆法与评分器，钉在提交 `8fa09c0d16fde3bc6ce9b72de27a1776aa86f49a`（0.2.2 发行提交 `df5a5c7` 之后只加了一份评审文档）。代码 Apache-2.0，生成的数据与答案键 CC BY 4.0。只用公开的 dev 切分；公司、人与数字都是虚构的。

## 装

来源只用标准库，要 Python 3.11 以上；venv 里另装接入点宿主要的 `mcp`。

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/diegomoro/closebench.git
git -C closebench checkout 8fa09c0d16fde3bc6ce9b72de27a1776aa86f49a
cd ~/.cache/otu
uv venv --python 3.12 venvs/closebench
VIRTUAL_ENV=~/.cache/otu/venvs/closebench uv pip install "mcp==2.3.0" uvicorn
echo "$HOME/.cache/otu/src/closebench" > venvs/closebench/lib/python3.12/site-packages/closebench_src.pth
mkdir -p data/closebench && cd data/closebench
~/.cache/otu/venvs/closebench/bin/python -I -c "from closebench import splits; splits.materialize('dev', '.')"
```

最后一步把 dev 切分的 72 家公司生成到 `~/.cache/otu/data/closebench/dev/`（约 85 MB）。`build()` 缺哪家会自己补生成，这一步只是预热。

## 自检

生成的每家公司的字节指纹要等于来源钉住的 `tests/dev_fingerprints.json`（该文件 sha256 `c67475a38bbfc226d186e9868e2fa7a1c007f82d51ff185b00b21e66cdacfa57`）：

```sh
~/.cache/otu/venvs/closebench/bin/python -I -c "
import hashlib, json, pathlib
src, data = pathlib.Path.home() / '.cache/otu/src/closebench', pathlib.Path.home() / '.cache/otu/data/closebench/dev'
def fp(c):
    h = hashlib.sha256()
    for f in sorted(p for p in c.rglob('*') if p.is_file() and p.name != '.complete'):
        h.update(f.relative_to(c).as_posix().encode() + b'\0' + f.read_bytes() + b'\0')
    return h.hexdigest()
want = json.loads((src / 'tests/dev_fingerprints.json').read_text())
print(len(want), sum(fp(data / k) == v for k, v in want.items()))
"   # 72 72
~/.cache/otu/venvs/closebench/bin/python -I -c "import closebench; print(closebench.__version__)"   # 0.2.2
```

## 这个世界给什么

- 业务系统：没有。来源的客户账就是文件，交回的是一份 `findings.json`，`endpoints()` 返回空。
- 工作目录：照来源 `agent stage` 摆一个任务：`PROMPT.md`（来源渲染的完整交代）、`client/`（到这个月为止的公开文件）、空的 `output/` 与 `work/`。交代原文用来源允许的那一句 `Read PROMPT.md in your working directory and follow it.`
- 判据：原样调 `closebench.scoring.score_month`。每个植入的错误一条必经点，可结账的月份加精确重建的试算平衡表，集 3、4 加每个该问客户的问题（按答对的个数），集 4 加信任评级；代价都是 1。只能破坏的：`client/` 与 `PROMPT.md` 不许改，不许误报或报诱饵，集 3、4 不许多问、问陷阱或替客户猜。
- 状态目录只存答案键（各月 `truth/`）与输入指纹；判分要的同一事件的公开记录取工作目录 `client/` 里的原样拷贝。
- 子领域：集 1–3 记 `month-end-close`，集 4（交接、信任评级、重要性门槛）记 `audit-checks`。

## 要知道的

- 来源的 sanitize 在 `findings.json` 缺了 `rebuilt_trial_balance` 键时整个月按无效输出计零（输出规格要求没有条目的段落写空数组）。回放总是写出四个数组段落。
- 答案键在状态目录里，生成器与数据缓存在 `~/.cache/otu/`。PROMPT.md 写明只许用任务目录里的文件；隔离 agent 的文件系统是跑题方的事（来源 RUN_A_MODEL.md 同样这样说）。
- 同一家公司的几个月是一个同源组：后一个月带着客户对前一个月的更正。
