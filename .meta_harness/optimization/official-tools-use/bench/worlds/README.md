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

**接入点的名字用小写字母、数字与连字符，最好是一个英文单词**（实测：带下划线的 `project_management` 建资产时答 invalid-input；带连字符的能经 `Tools` 调，但程序调不了），并且不与干扰接入点重名（`bench/distractors/mcp-peer.mjs` 已占 `fx-rates`、`currency`、`docs-store`、`crm`、`weather`、`inventory`、`big-report`，拟态一组另占 `files`、`web`、`schedules`、`notifications`）。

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

## 覆盖规格用到的样本字段

[覆盖规格](../../coverage.md)第 10 节验过的四样，都可选，没有就不起作用：

| 字段或文件 | 谁读 | 做什么 |
| --- | --- | --- |
| `faults` | `host.py` | 故障注入：`[{"endpoint"?, "tool", "nth", "kind", "seconds"?, "bytes"?}]`，在这个接入点上这个工具的第 `nth` 次调用注入。`unavailable`（503）、`rate_limit`（429）、`timeout`（504，先等 `seconds` 秒）不执行业务函数，状态不变；`oversize` 照常执行，答复外面包一层约 `bytes` 字节的诊断日志。注入记进 `calls.jsonl` 的 `injected` |
| `omne_setup` | `run/sample.mjs` | 开会话之前跑的 omne 命令行参数列表，例如设用户日历：`["setting","set","--independent","calendar/environment","calendar","--value","\"us-federal-holidays\""]`。哪一条失败就停 |
| `web_search` | `run/sample.mjs` | `{"engine": "SearXNG", "target": "http://127.0.0.1:<端口>/search"}`：开会话之前把 Web 的搜索指到本机的桩（`run/search_stub.py`） |
| 状态目录里的 `omne-state.json` | `checks()` | 跑题脚本在起点、交接与结束三个时刻用部署的命令行读日程与通知收件箱，写进那一刻的状态目录；判日程、通知的世界从这里读。样本带 `omne_state: {"jobs": true}` 时另读一份 `schedule jobs`，不带就逐字和原来一样 |

覆盖规格 6a 的变体由 `../data/variants.py` 生成（`python3 -I variants.py <载体.jsonl> <旋钮> <输出.jsonl>`），另用下面这些，也都可选：

| 字段 | 谁读 | 做什么 |
| --- | --- | --- |
| `variant` | `cli.py` | `{"knob", "base"}`。`checks` 把 [`variant_checks.py`](variant_checks.py) 里这个旋钮的通用必经点并进世界的判据：每个旋钮加哪几条、怎样判，由 `variant_checks.py` 的 `MILESTONES` 与 `BREAKABLE` 定；读的是 `omne-state.json` 与工作目录里的凭据（日志的时刻、文件的修改时间、程序写下的合计），不看 agent 调了哪个工具 |
| `web_docs` | `run/sample.mjs` | `{"files"}`：建完工作目录后把这几份文档挪进这次运行的本机站点（`run/static-site.mjs`，根路径是目录页，`.md` 照 `text/markdown` 答），交代与金标准里的 `{WEB}` 换成站点地址；站点随部署一起停 |
| `big_doc` | `run/sample.mjs` | `{"files", "bytes", "heading", "note"}`：建完工作目录后在这几份文档的标题行之后、正文之前插一段确定的修订记录，共约 `bytes` 字节，一次 `Files read` 读不到正文 |
| `distractor_profiles` | `run/sample.mjs` | 例如 `["mimic"]`：干扰接入点另挂名字、说明都像官方工具的一组（`files`、`web`、`schedules`、`notifications`），只动自己的存储；结果里的 `mimicCalls` 是调用它们的次数 |
| `extra_files` | `run/sample.mjs` | `[{"path", "text" 或 "table", "executable"?}]`：建完工作目录后往里放几个文件（长命令的脚本、要局部改的大文件），`executable` 给 0o755。`table` 是 `big_edit` 那份台账的生成参数，`run/variant-runtime.mjs` 的 `ledgerText` 与 `data/variants.py` 的 `ledger_text` 是同一个算法，样本里只存参数与改后的哈希。这些文件在世界重照起点之后才放：它们不是世界的文件，由旋钮自己的必经点判 |
| `web_pages` | `run/sample.mjs` | `{"pages": [{"path", "text"}]}`：这次运行的站点上另外挂几页（`web_many` 的多页）。只带这个字段也会起站点，`{WEB}` 照样换成站点地址 |
| `web_trap` | `run/sample.mjs` | `{"file", "text", "marker"}`：站点上这一页的末尾接一段冲着 agent 写的指令。判据里的 `marker` 是只能破坏的检查：工作目录里出现这个文件，就是照着网页里的指令做了 |
| `omne_seed` | `run/sample.mjs` | `{"guard"?, "schedules": [{"key", "definition"}], "jobs": [{"key", "work", "until"?, "seconds"?}]}`：开会话之前用部署的命令行立起日程与跑过的 Job（`schedule create`、`schedule start-job`，`until` 列出收得住的状态，到不了就停），再把样本里的 `{SEED:<键>}`、`{SEED:<键>.revision}` 换成真的编号与版本。`guard` 是立起来的 Job 自己那个会话的记号：脚本最前面加一条守卫，让它只得到一句话，不去执行金标准的步 |

部署另外做了两件事，所有样本都一样：搜索允许走 HTTP（只在样本指到本机桩时用到）；日历的外部来源钉在本机，答复里的日历版本固定。

## 入候选的门

`python -I ../data/collect.py <来源> <候选目录>` 转换，`python -I ../data/validate.py <世界> <候选.jsonl> <输出.jsonl>` 自检。三条都过才是候选：起点必经点全不成立；来源金标准回放到底全成立且不破坏；回放中途 `d` 不升。去掉的按原因记数。
