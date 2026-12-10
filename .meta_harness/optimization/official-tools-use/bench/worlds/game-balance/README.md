# 数值平衡世界：搭建指南

数值平衡没有可执行、按状态判分的公开来源（来源计划 S-source-plan 第 2 节记的空白），这个世界是我们造的。任务类型取商业产品调研 G 路第 2 节排第 4 的「数值平衡」。没有业务系统，`open_live` 不挂接入点；agent 的 Shell 经 `AGENT_BIN = ["python3"]` 拿到 Python 跑工作目录里的模拟器。

## 装

只用标准库；venv 只为挂 MCP 的共用代码与给 agent 的 `python3`：

```sh
cd ~/.cache/otu && uv venv --python 3.12 venvs/game-balance
VIRTUAL_ENV=~/.cache/otu/venvs/game-balance uv pip install "mcp==2.3.0" uvicorn
```

## 自检

在课题的 `bench/` 目录跑。105 道题的生成结果（含模拟器与七种语言的文档全文）整体的哈希要等于记下的值；本机的 Python 3.12 与系统的 Python 3.9.6 量出同一个值，`PYTHONHASHSEED` 取 1、2 也一样：

```sh
~/.cache/otu/venvs/game-balance/bin/python -I -c "
import hashlib, json, importlib.util
spec = importlib.util.spec_from_file_location('g', 'worlds/game-balance/generator.py'); g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
h = hashlib.sha256()
for fam in g.FAMILIES:
    for seed in range(1, 22):
        h.update(json.dumps(g.instance(fam, seed), sort_keys=True).encode())
print(h.hexdigest())"   # a87b8656275aff3bfb70f409716f1bf11f11c1974f73ff7e737cfe8c04888569
~/.cache/otu/venvs/game-balance/bin/python -I data/collect.py game-balance /tmp/otu-bal          # "candidates": 105
~/.cache/otu/venvs/game-balance/bin/python -I data/validate.py game-balance /tmp/otu-bal/game-balance.candidates.jsonl /tmp/otu-bal/v.jsonl   # {"failed": 0}
```

## 这个世界给什么

一道题是一个游戏项目的平衡数据，由 [`generator.py`](generator.py) 按（家族, 种子）确定地生成：

- `data/`：数据表或配置，agent 要改的那一份，加上锁住的常量。
- `docs/`：设计文档，写指标的定义、每个指标的目标区间、哪些字段锁住、别的规则。
- `tools/balance_sim.py`：工作室自己的平衡模拟器，与本目录的 [`balance_sim.py`](balance_sim.py) 逐字相同，只用标准库，`python3 tools/balance_sim.py` 打印全部指标，不打印目标。

| 家族 | 改什么 | 指标 | 起点怎样改坏的 | 参考解的步 |
| --- | --- | --- | --- | --- |
| `ttk` | `weapons.csv` 的伤害 | 每把枪的身体命中击杀时间，按枪类给区间 | 2 到 4 把枪的伤害改到别的击杀枪数 | 每把枪一步 |
| `economy` | `economy.json` 的 `gold_each` | 消耗与产出之比、任务收入占比、攒够每件商品的天数 | 2 到 3 处金额乘 0.45 到 0.7 或 1.4 到 2.0，至少 2 个指标出界 | 一步 |
| `progression` | `levels.csv` 的升级经验 | 到每个里程碑等级的游戏小时数 | 从某一级起换了增长率 | 一步 |
| `loot` | `chests.csv` 的权重 | 每个宝箱每种稀有度的掉率（含保底） | 1 到 2 个宝箱的 1 到 2 个权重乘 3 到 8 或 0.2 到 0.4 | 每个宝箱一步 |
| `waves` | `waves.csv` 的敌人血量 | 每波的压力，按段给区间 | 2 到 4 波里一组敌人的血量乘 0.4 到 0.65 或 1.5 到 2.2 | 每波一步 |

## 语言

每个家族 21 个种子，种子的语言是 `LANGS[seed % 7]`（`en`、`zh`、`fr`、`ru`、`ar`、`ja`、`ko`），每个家族每种语言 3 道。用户的话、设计文档（连文件名）、游戏名、补丁名与显示名（枪名、产出与消耗的 `name`、商品名、宝箱与稀有度、阶段名）用那种语言，文字在 [`texts.py`](texts.py)；法语与俄语的文档写小数逗号。配置的键、类别、稀有度、产出种类这类系统定义的值保持 ASCII，所以枪名是表里唯一的非 ASCII 字段，agent 改伤害时要在调用里原样带上它。文字比较一律先做 Unicode NFC（模拟器的枪名键、锁定字段的比较）。

文字由模型按各语言的写法直接写，再按母语读者的眼光读过一遍改过（如俄语书名前加「в игре」免得变格、中日文书名加书名号）；**没有母语者审过**，与方法论文 4.3 要求的母语者改写不符。

## 题怎样造

生成器先造平衡好的数据（参考解），用模拟器算出指标，在指标周围定目标区间（参考解严格落在里面，离两头至少半个半宽），再照「一次补丁改坏了」的样子改坏几处作为起点。用户的话只带用户知道的事：哪个游戏、哪次补丁之后、玩家的感受、数据与文档在哪；目标区间与锁住的字段只写在设计文档里。

判分只用本目录的模拟器，不读工作目录里那份：

- **必经点。** 起点落在区间外的每个指标，现在落在区间里即成立（两头都算），代价 1。
- **只能破坏。** `metrics-in-band-at-start`：起点就在区间里的指标仍在；`locked-fields`：设计文档锁住的字段与常量文件不变，实体不增不删（`generator.locked_view`）；`other-files-unchanged`：起点就有的文档、模拟器与常量文件逐字不变；`design-rules`：文档写的别的规则（升级经验不往下走）。
- **回放。** 每步写出数据文件改好之后的全文。

`construction` 里记家族、种子、生成器版本与依据。生成器的随机流只依赖（家族, 种子, 版本），不依赖集合的迭代次序与哈希种子。改了生成器或模拟器就升 `GEN_VERSION`、重算上面的哈希并重新生成候选；`world.py` 发现样本的版本与生成器不符就报错，不静默判。

## 量过的（2026-12-10）

- **候选。** 5 个家族 × 21 个种子 = 105 条，`validate.py` 全过；每种语言 15 条，每个家族 21 条。
- **一次 checks。** 纯 Python，不起进程：0.09 到 0.59 秒（七种语言的版本，本机负载约 30；每次都在临时目录里重跑模拟器，没有记忆）。
- **冒烟。** `game-balance/ttk/04-ar`（阿拉伯语，枪名是阿拉伯文）照手写金标准路径（读文档与数据表、跑模拟器、逐行改伤害、再跑模拟器）在真实部署里回放：`dN: 0`，没有破坏，三次带阿拉伯文 `old_text` 的编辑都成功（生成器 v3）。改成七种语言之前，英文的 `ttk-01` 也这样回放过：`dN: 0`。
