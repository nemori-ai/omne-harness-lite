# AppWorld 世界：搭建指南

个人生活领域的任务世界，原样用 [StonyBrookNLP/appworld](https://github.com/StonyBrookNLP/appworld)（Apache-2.0）：九个日常应用（亚马逊、电话、文件系统、Spotify、Venmo、Gmail、Splitwise、Simple Note、Todoist），加委托人自己的 supervisor 应用（个人资料、各应用密码、地址、卡、任务单）。钉 PyPI `appworld==0.1.3.post1`，数据 `data-0.1.0`。

数据里的受保护部分（API 实现、金标准、判分）按许可只许加密转发：候选样本只放私有的 tmp 与数据仓库，不公开转发。

## 装

AppWorld 钉 pydantic 1，MCP SDK 2.3.0 要 pydantic 2，装不进一个 venv，所以分两个：

| venv | 装什么 | 谁用 |
| --- | --- | --- |
| `~/.cache/otu/venvs/appworld` | `mcp==2.3.0`、`uvicorn` | `host.py`、`cli.py`、`collect.py`、`validate.py`、`world.py` |
| `~/.cache/otu/venvs/appworld-engine` | `appworld==0.1.3.post1` | `engine.py`：由 `world.py` 起成子进程，经管道问 |

```sh
cd ~/.cache/otu
uv venv --python 3.12 venvs/appworld
VIRTUAL_ENV=~/.cache/otu/venvs/appworld uv pip install "mcp==2.3.0" uvicorn
uv venv --python 3.12 venvs/appworld-engine
VIRTUAL_ENV=~/.cache/otu/venvs/appworld-engine uv pip install "appworld==0.1.3.post1"
mkdir -p src/appworld && cd src/appworld
~/.cache/otu/venvs/appworld-engine/bin/appworld install          # 解开包里加密的应用代码（另把测试解到 ~/.appworld/tests）
~/.cache/otu/venvs/appworld-engine/bin/appworld download data --root ~/.cache/otu/src/appworld
```

数据包是 `https://s3.us-west-2.amazonaws.com/appworld.dev/data-0.1.0.bundle`，不用登录；2026-12-10 下载的字节 sha256 为 `fd9f9608c2ec71ed0ac25c3633a738b9129a318a129e31230425b9188e508250`（34280074 字节）。

路径可用环境变量换：`OTU_APPWORLD_ROOT`（缺省 `~/.cache/otu/src/appworld`）、`OTU_APPWORLD_ENGINE`（缺省引擎 venv 的 python）。

## 自检

```sh
~/.cache/otu/venvs/appworld-engine/bin/python -I -c "import appworld; print(appworld.__version__)"   # 0.1.3.post1
cd ~/.cache/otu/src/appworld
cat data/version.txt                                                                              # 0.1.0
find data/base_dbs data/api_docs -type f | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256    # be5c6bc9fb8b248682032c35b502be9f2a455a46a332be454943dfe2fb6761f9
find data/tasks -type f -not -path '*/__pycache__/*' | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256   # 84f08b4fb82feac12029cce26165f73a9b147e459729c30a2e2f4090d24f1ba8（14643 个文件）
for s in train dev test_normal test_challenge; do n=0; g=0; for t in $(cat data/datasets/$s.txt); do n=$((n+1)); [ -f data/tasks/$t/ground_truth/api_calls.json ] && g=$((g+1)); done; echo "$s $n $g"; done
# train 90 90 / dev 57 57 / test_normal 168 0 / test_challenge 417 0
```

判分时 AppWorld 把 `evaluation.py` 当模块导入，会在 `data/tasks/*/ground_truth/` 下写 `__pycache__`，所以任务树的哈希不算它。

端到端冒烟（2026-12-10）：`appworld/cf6abd2_1` 的手写金标准路径（读 `notes-for-my-assistant.md`、两次 `Tools` 搜索、7 次业务调用）经 `run/sample.mjs --mode replay` 跑完，`d0 = 7`、`dN = 0`，没有破坏。

## 这个世界给什么

- **业务系统**：每个应用一个接入点，名字是应用名、下划线换成连字符（harness 的资产名不收下划线）：`amazon`、`file-system`、`gmail`、`phone`、`simple-note`、`splitwise`、`spotify`、`supervisor`、`todoist`、`venmo`。每个 API 一个工具，共 453 个；工具说明、参数类型与参数说明取 AppWorld 自己的 API 文档（`data/api_docs/standard`），接入点的用途取 AppWorld 自己的应用说明。AppWorld 的文档应用 `api_docs` 由工具说明代替，`admin` 是它内部的，都不挂。AppWorld 拒绝一次调用时，原文（状态码与消息）照实交给 agent。
- **登录**：和 AppWorld 里一样，agent 从 `supervisor` 的 `show_account_passwords` 取密码，再调各应用的 `login` 拿访问令牌。
- **工作目录**：`notes-for-my-assistant.md`，是 AppWorld 官方 function-calling agent 说明（仓库提交 `42b5bcf` 的 `experiments/prompts/function_calling_agent/instructions.txt`）里关于这个世界的部分，原句照抄，填上委托人的名字、邮箱、电话（来自题目的 `specs.json`）。去掉的是那套 harness 自己的事：轮数与批量调用、函数命名、示例教程、「不许问人」（值守是运行条件）、「不许用操作系统的模块」。里面写了题目时刻要从 `phone` 的 `get_current_date_and_time` 取、做完要调 `supervisor` 的 `complete_task`（问答题带上答案）：前者是这个世界的钟，后者是 AppWorld 判答案的唯一入口。
- **状态**：`<状态目录>/dbs/` 是 AppWorld 自己的「changes」格式（相对 `base_dbs` 的 SQL 语句，一个应用一个 jsonl，外加模型哈希）；`<状态目录>/appworld.json` 是建题时算好的判分材料（测试清单、代价、金标准碰过的模型、应用说明）。
- **判据**：全部来自 AppWorld 自己的判分测试（`ground_truth/evaluation.py`，标签在 `test_data.json`）。
  - 能挣的必经点：标签 `no_op_fail` 的测试（什么都不做时不过）。代价：建题时从初始状态逐步回放金标准，每步之后跑一次判分；一条测试从此一直通过的那一步是它的落定步，相邻两个落定步之间的调用数平分给在后一步落定的测试，每条至少 1。
  - 只能破坏的检查：标签 `no_op_pass` 的测试，外加 `untouched-models`：相对题目起点改过的模型（AppWorld 的 `changed_model_names`，它自己就不看 `supervisor.Task` 与 `admin.PaymentCard`）必须落在「金标准任一步改过的模型 ∪ 本题判分里 `ignore=[...]` 明说不看的模型」之内。AppWorld 的「改动范围要匹配」测试在任务做完之前本来就不过，中途的附带损害从它看不出来；这一条让中途的损害也看得见。它按模型判，不按记录判：同一张表里改错了别的记录，要等 AppWorld 的记录级测试在终态报出来。
- **回放**：金标准是 `ground_truth/api_calls.json`，AppWorld 跑金标准解法时记下的每一次 HTTP 调用；转换器按 API 文档把「方法 + 路径」认回成（接入点, 工具, 参数）。访问令牌原样保留：AppWorld 把钟冻在题目时刻、签名密钥固定，回放时登录拿到的是同一个令牌（实测与记录逐字相同）。
- **按路径的读数**：`step_kind` 把各应用里都是 GET 的 API 算作读。

## 为什么有一个引擎进程

`engine.py` 跑在 AppWorld 自己的 venv 里，`world.py` 起它、经标准输入输出一行一个 JSON 问它。理由有两条：pydantic 1 与 2 装不进一个 venv；AppWorld 用 freezegun 把钟冻在题目时刻，`time.monotonic` 与 `perf_counter` 也一起冻（实测冻住之后 `perf_counter` 前后相减为 0），放进 MCP 宿主的事件循环会让异步超时全部失灵。业务调用走 AppWorld 自己的 Requester（同进程 FastAPI TestClient），判分走它自己的 `evaluate_task`，状态读写走它自己的 `_load_state` 与 `_save_state`。

一道题只起一个 AppWorld 对象：每新起一个都建一个 IPython 壳，实测约 0.3 秒、漏约 1 MB。换状态时只把输出库换成状态目录里的那份，再按同一个种子播随机数。宿主退出时引擎读到输入结束，关掉世界并删掉自己的输出目录 `~/.cache/otu/src/appworld/experiments/outputs/otu-engine-<pid>`；被 `kill -9` 时这个目录会留下，可以直接删。

## 来源与转换

转换器是 [`../../data/sources/appworld.py`](../../data/sources/appworld.py)。

| 切片 | 题数 | 带金标准解法与调用记录 | 转成候选 |
| --- | --- | --- | --- |
| train | 90 | 90 | 90 |
| dev | 57 | 57 | 57 |
| test_normal | 168 | 0（只有判分测试与答案） | 0，记 `no-gold-solution:test_normal` |
| test_challenge | 417 | 0（只有判分测试与答案） | 0，记 `no-gold-solution:test_challenge` |

两个测试切片没有解法也没有调用记录，金标准回放不了，过不了入候选的门。每个任务号是一个同源组（`group`）；同一场景的 `_1`、`_2`、`_3` 由同一个生成器派生，算一个家族（`family`，任务号去掉末尾的 `_N`），147 条共 49 个家族。`validate.py` 的三道门 147 条全过（2026-12-10）：`d0` 最小 5、中位 36、最大 244，每条平均 4.31 个能挣的必经点（最多 10），108 条在金标准中途有严格落在 0 与 `d0` 之间的点。

**子领域**按金标准里写调用（非 GET，不算 `login`、`logout`）最多的那类应用定，没有写调用的按调用数定，同数取先出现的；`supervisor` 不定子领域：

| 应用 | 子领域 |
| --- | --- |
| `amazon` | `shopping` |
| `spotify` | `music` |
| `gmail`、`phone` | `messaging` |
| `venmo`、`splitwise` | `finance-apps` |
| `simple_note`、`todoist` | `notes-todos` |
| `file_system` | `files` |

train 与 dev 的金标准只碰到 `spotify`、`venmo`、`phone`、`file_system`、`simple_note` 五个应用（外加 `supervisor`），所以 147 条里没有 `shopping`：music 78、finance-apps 33、messaging 18、files 15、notes-todos 3。

## 已知的性质

- **接入点大**：`spotify` 有 91 个工具，`amazon` 66，`splitwise` 65。`Tools` 的搜索一次把命中的接入点连同全部命令列出，冒烟里量到每个命令约 230 字节（`supervisor` 6 个命令 1811 字节，`simple-note` 17 个 3962 字节）；结果的上限是 65536 字节（`serve.distribution.json` 的 `resultMaxBytes`），缺省 `limit` 10 命中几个大接入点就会超，答 `ERROR: unsupported (result budget or output modality)`，收窄 `limit` 才拿得到。第一次冒烟里不给 `limit` 的那次搜索就是这样失败的。
- 金标准为了翻页常常把十页都读一遍、把每首歌都 `show_song` 一次，调用数（5 到 244，平均 52.6）比必要的多；代价按金标准的调用数算，所以 `d` 偏大。
