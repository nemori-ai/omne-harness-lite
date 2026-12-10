# 任务世界

一条样本要能在真实部署里跑（[问题定义 15.3](../../problem.md#153-一条样本是什么)）。任务世界给它三样：业务系统、工作目录、按状态的判据。τ² 是第一个，作样板：[`tau2/world.py`](tau2/world.py)、[`../data/sources/tau2.py`](../data/sources/tau2.py)。

## 一个世界是什么

| 部分 | 放哪 | 规矩 |
| --- | --- | --- |
| 业务系统 | `<世界>/world.py` 的 `open_live(...).endpoints()` | 挂成 MCP 接入点，**不常驻**，agent 经 `Tools` 搜到再调。来源有 Python 或 Node 的后端就原样包，不重写业务逻辑。没有业务系统的世界返回 `{}` |
| 工作目录 | `build(...)` 写进 `workspace` | 代码仓库、文档、表格这类工作成果放这里。业务规则写成普通文档，不叫 `AGENTS.md`（它会被自动注入上下文）。**任何文档都不写官方工具的用法** |
| 状态 | `build(...)` 写进 `state` | 业务系统的状态存成文件，每次业务调用之后由 `save()` 写回；判分只读这里与工作目录，不问运行着的进程 |
| 判据 | `checks(...)` | **按状态判**。能挣的必经点从来源的金标准机械推出（终态、测试、断言），每条带 `id`、`ok`、`cost`；只能破坏的检查每条带 `id`、`ok`。难点在专业判断的那一面（问题定义 8.2，如条款归哪一类、某条是否构成偏离）放进可选的 `content`，形状同能挣的，**照报不计入 d** |
| 回放 | `replay(...)` | 把来源金标准的前 k 步直接作用到状态与工作目录上，不经模型；`../data/validate.py` 用它验每条候选 |
| 给 agent 的命令 | `world.py` 的 `AGENT_BIN = [...]` | agent 的 Shell 要用的命令（如 `dbt`）只点名几个，`run/deploy.mjs` 把它们链进一个目录放到 PATH 前面；不交出整个 venv，venv 里装着来源的包，一 import 就读得到题与答案 |
| 搭建指南 | `<世界>/README.md` | 装什么、钉哪个版本（提交号、pip 版本、镜像 digest），venv 放 `~/.cache/otu/venvs/<世界>`；**带自检**：装完跑一条命令，断言关键种子或文件的哈希等于记下的值 |

## `world.py` 要给的函数

```python
def build(sample, state: Path, workspace: Path) -> None
def open_live(sample, state: Path) -> Live        # Live.endpoints() -> {名字: {"purpose": str, "tools": {工具名: (函数, 说明)}}}；Live.save()
def checks(sample, state: Path, workspace: Path, state0: Path) -> {"earnable": [...], "breakable": [...]}
def replay(sample, state: Path, workspace: Path, k: int) -> None
```

**接入点的名字用小写字母、数字与连字符，最好是一个英文单词**（实测：带下划线的 `project_management` 建资产时答 invalid-input；带连字符的能经 `Tools` 调，但程序调不了），并且不与干扰接入点重名（`bench/distractors/mcp-peer.mjs` 已占 `fx-rates`、`currency`、`docs-store`、`crm`、`weather`、`inventory`、`big-report`）。

`host.py` 把 `endpoints()` 挂成 MCP（每个接入点一个端口，路径 `/mcp/<名字>`），工具函数的签名就是参数 schema，所以函数要有类型标注与说明；业务系统拒绝时抛异常，原文会交给 agent。`cli.py` 给跑题脚本调 `build` 与 `checks`。

## 候选样本长什么样

`../data/sources/<来源>.py` 的 `candidates()` 返回 `(样本列表, 去掉的计数)`，只做格式转换：

```json
{"id": "<来源>/<来源里的编号>", "group": "<同源组>", "family": "<模板家族>", "domain": "<领域键>", "subdomain": "<子领域>",
 "language": "<ISO 639-1>",
 "source": {"name": "", "dataset": "", "version": "<提交号或版本>", "license": "", "terms": "open|noncommercial|no-licence|research-only", "real_people": false, "row": ""},
 "world": {"name": "<世界>", "params": {}},
 "request": {"text": "<来源的交代原文>", "provenance": "source"},
 "user_scenario": null,
 "oracle": {"kind": "actions|patch|solution", "steps": []},
 "construction": null}
```

- `group` 是同源组：同一个原任务（或同一个造出来的实例）的全部样本。`family` 是模板家族：同一个模板、脚本或生成器派生的算一家（方法论文 4.1）；来源没有模板时与 `group` 相同。挑选每个同源组至多一条、每个家族至多领域上限的五分之一；切片按家族切。
- 领域键：`coding`、`game-dev`、`legal`、`health`、`personal-life`、`office`、`finance`、`hr`、`ecommerce`、`data-analysis`、`product-ops`、`design-ux`。
- 来源的交代写给模拟用户而不是写给 agent 的（如 τ²），`request` 写 `null`，原文放 `user_scenario`，开场那句话由标注写。
- 来源没有可执行的业务系统、由我们造最小业务系统的，`construction` 写明造了什么、依据哪份资料。

## 入候选的门

`python -I ../data/collect.py <来源> <候选目录>` 转换，`python -I ../data/validate.py <世界> <候选.jsonl> <输出.jsonl>` 自检。三条都过才是候选：起点必经点全不成立；来源金标准回放到底全成立且不破坏；回放中途 `d` 不升。去掉的按原因记数。
