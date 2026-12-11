# coding-infra 世界：搭建指南

编程领域里运维、分布式、数据库、CI 四块没有「本机能跑、按状态判分」的公开来源（S 计划第 1 节「空白与补法」），照构造附录自造。没有业务系统：工作目录就是一个仓库（服务栈的配置、分布式系统的代码、带库的应用、带流水线的库），agent 用文件与 shell 做。题由各子领域的生成器照 (家族, 种子) 生成，纯函数；金标准是生成器写出的参考解，判据照它作用到起点之后的终态机械推出。

| 文件 | 内容 |
| --- | --- |
| `world.py` | 世界接口：`build`、`open_live`（不挂接入点）、`checks`、`replay`；`AGENT_BIN = ["python3", "ruff", "ci-local"]` |
| `common.py` | 共用机械：写工作目录、快照、参考解的操作（写、改、删、移、改权限、建链接、跑 SQL、压缩、跑命令）、隔离地跑命令与 unittest；`LANGS` 与 `lang_of` |
| `ops.py`、`ops_text.py` | 运维：服务栈、`bin/stackctl` 的原样、四个家族的生成与判分；本地化文字 |
| `dist.py`、`dist_text.py` | 分布式：确定性模拟器、三个系统、三个家族；本地化文字 |
| `db.py`、`db_text.py` | 数据库：Chinook 库、迁移与报表脚本、四个家族；本地化文字 |
| `ci.py`、`ci_l10n.py`、`ci_local.py` | CI：两个真实库的团队分叉、三个家族；本地化文字；离线的 GitHub Actions 运行器 |
| `../../data/sources/coding-infra.py` | 按各模块的 `FAMILIES` 排种子、包成候选；`OTU_CODING_AREAS=ops,ci` 只取点名的子领域 |

## 装

```sh
cd ~/.cache/otu
uv venv --python 3.12 venvs/coding-infra
VIRTUAL_ENV=~/.cache/otu/venvs/coding-infra uv pip install "mcp==2.3.0" "uvicorn==0.56.0" "pyyaml==6.0.2" "ruff==0.17.5"
mkdir -p src/coding-infra && cd src/coding-infra
curl -sSLO https://raw.githubusercontent.com/lerocha/chinook-database/7f67772503d71ba90f19283c38e93923addb43fa/ChinookDatabase/DataSources/Chinook_Sqlite.sql
curl -sSLO https://files.pythonhosted.org/packages/source/c/cachetools/cachetools-8.0.5.tar.gz
curl -sSLO https://files.pythonhosted.org/packages/source/j/jsonpointer/jsonpointer-3.12.tar.gz
B=~/.cache/otu/venvs/coding-infra
{ printf '#!%s -I\n' $B/bin/python; cat <bench 目录>/worlds/coding-infra/ci_local.py; } > $B/bin/ci-local && chmod +x $B/bin/ci-local
```

本机量过：CPython 3.12.16，SQLite 3.53.1（基础解释器自带）。agent 的 `python3` 经 AGENT_BIN 链到 venv 的 `bin/python3`，跑起来是不带 venv 包的基础解释器；`sqlite3`、`bash` 用 macOS 自带的（量过 `/usr/bin/sqlite3` 3.43.2、bash 3.2.57）。改了 `ci_local.py` 要重装 `bin/ci-local`，`ci.py` 的 `prepare` 发现两者不同就拒绝建题。

## 自检

在课题的 `bench/` 目录跑：

```sh
cd ~/.cache/otu && shasum -a 256 src/coding-infra/*
# caf31d698a4a79c628215b552dfe6575e71be052ae02b8f18e763498f55f5d44  Chinook_Sqlite.sql
# cc2dbc2ee6c37e275b479eb2d3600582ac084a2018c19d2365be32f039264300  cachetools-8.0.5.tar.gz
# 7a3dcc11b64053eaa9c549e85e413f8d40a075215f793a331bed9182a14251ae  jsonpointer-3.12.tar.gz
tail -n +2 venvs/coding-infra/bin/ci-local | shasum -a 256   # f98a04476e94b5c9f1e9c4c32e2f5067692c910f93245337931278b786bc5d21（与 ci_local.py 相同）
cd <bench 目录> && ~/.cache/otu/venvs/coding-infra/bin/python -I data/collect.py coding-infra /tmp/otu-cinfra-check
shasum -a 256 /tmp/otu-cinfra-check/coding-infra.candidates.jsonl
# 687d544c9ee7ad5616f4f0907769496ac4c4ed938fbcd465316f5741a811340d（144 条；2026-12-11 连跑两次相同）
```

改了任何生成器就要重量并改这里。

## 语言

一题的语言是 `LANGS[seed % 7]`（en、zh、fr、ru、ar、ja、ko），每个家族都覆盖七种，写进 `language` 与 id（`coding-infra/<家族>/<种子>-<语言>`）。本地化的是人写的东西：用户的话、仓库里的文档（README、手册、规程、变更单、口径、政策）、人写的注释与文档串、变更记录与提交说明、人名与商号、数据里新加的人（姓名、城市）与自由文本（退款原因、流派显示名、区域名）。保持 ASCII 的是机器的东西：标识符、配置键、单元指令、表名列名、枚举值、命令、路径、版本、端口，以及程序打印的日志与输出（服务、stackctl、ci-local、模拟器照真实软件的样子说英文）。上游库（cachetools、jsonpointer、Chinook）的原文不译。

七种语言都按母语的写法写（日期与小数点、敬称、俄语与阿拉伯语的数词形式），各自重读过一遍，**没有母语者人工审过**，偏离优化协议 4.3。判分比较人写的文本时一律先做 NFC；大多数判据只比值、行、用例与结构，不比散文。

## 运维（ops）

服务栈是三个标准库服务（目录 API、网关、队列作业），由工作目录里的 `bin/stackctl`（systemd 的替身，读 `etc/units/*.service`）起停与按 `Restart=` 重启；配置在 `etc/`，端口登记表与手册在 `docs/`，日志在 `var/log/`。任务类型取 G 路第 1 节第 4 项（生产事故排查：诊断、回滚、改配置）与任务说明里的运维清单。

| 家族 | 用户要什么 | 分支 |
| --- | --- | --- |
| `ops-config-from-logs` | 照日志找出昨晚哪条配置改坏了服务、改回，再把停掉的整套栈拉起来 | 网关端口、API 端口、LOG_LEVEL、APP_ENV、EnvironmentFile 路径、密钥权限、WorkingDirectory |
| `ops-log-cleanup` | 照留存手册手工轮转与清理日志（今天的日期在请求里） | 轮转一或两个服务；保留份数、大小线、压缩与删除天数随种子；审计日志超线也不许动 |
| `ops-health-restart` | 给一个服务补 `/healthz`（真查依赖）与重启策略，再用 stackctl 重启它 | worker 或 api；依赖被改成只读、缺失或坏 JSON |
| `ops-deploy-script` | 修好部署脚本并把指定版本部署上去 | 链接没替换、没剥顶层目录、少 mkdir、set -u 未定义变量、按字典序修剪 |

请求要人把服务拉起来或重启的（配置家族：值班的人告警时把整套栈都停了，要修好再拉起；健康检查家族：改完用 stackctl 重启；部署家族：修好脚本并部署），参考解就真的去做：配置家族最后 `python3 bin/stackctl start`，健康检查家族最后 `stackctl restart <服务>`，部署家族修好脚本后跑 `deploy/deploy.sh <版本>`。

判分看 agent 留下来跑着的服务，这几条自己什么都不起：`run/<服务>.state` 里记的子进程活着、它的工作目录（`lsof` 读）在这个工作目录里、它在登记的端口上监听，再探这个端口。这样把同一端口绑在本工作目录上，harness 拿起点副本判分时看不到 agent 正在跑的服务。
- 配置家族，能挣的：三个服务都由本工作目录起着并答（`stack-running`），网关两条路由都通，环境值合手册；`verify` 通过（只解析配置，不起服务）。
- 健康检查家族，能挣的：跑着的服务 `/healthz` 答 200；把本工作目录里的依赖弄坏时它答 503（判完原样放回）；杀掉它的子进程后由它自己的 supervisor 按 `RestartSec` 拉起；单元文件合标准。只能破坏的：跑着时已有接口照常答（没在跑时无从破坏，算成立）。
- 部署家族，能挣的：新版本解包完整、`current` 指向它、留下的版本合修剪规则（`release-live`）；跑着的 api `/healthz` 报新版本（`api-serves-target`）；另外在按起点重建的试验台上用 agent 的脚本再部署两个版本（换成空闲端口，只测脚本，不能单独顶替上面两条）。
- 日志家族：轮转链逐份内容相同（gz 比解压后的字节）、过期日志删掉、该压的压了；审计日志不动。
- 都有：金标准没碰的文件不变（按家族忽略 `var/`、`run/`、`releases/`、`current`）。

进程卫生：`world.replay` 在恢复起点之前调 `ops.reset`，停掉这个工作目录起过的进程（`run/` 里的 pid，核过命令行或工作目录）；stackctl 的 supervisor 发现自己的检出被删就停掉子进程退出，所以 `validate.py` 删掉临时目录后不留进程。harness 的部署目录不删时，agent 起的服务会一直跑到目录被删。

## 分布式（distributed）

MIT 6.824 的骨架没有明确许可，所以模拟器、系统、用例与规格都在 `dist.py` 里写成。工作目录是一个小 Python 仓库：`sim/`（确定性离散事件模拟器：虚拟时钟、种子随机数、能延迟、乱序、丢包、分区的网络、持久盘、崩溃与重启，不读墙钟）、一个系统包、unittest 用例与规格文档。

| 家族 | 系统 | 分支 |
| --- | --- | --- |
| `distributed-replication-bug` | 主备复制的键值库（视图、epoch、读屏障） | 丢更新（客户端或服务端）、未等备份确认就答复、备份不按序号应用、换主后旧主读旧值 |
| `distributed-queue-duplicates` | 带租约的任务队列与幂等副作用服务 | 确认不核令牌、不带或不认幂等键、长任务不续租、幂等表不在持久盘 |
| `distributed-retry-backoff` | 只试一次的 API 客户端 | 照 `docs/retry-policy.md` 加重试；次数、退避、上限、抖动、Retry-After 规则、时限按种子变 |

判分把工作目录拷到临时目录，`sim/` 与 `tests/` 换回原样，加一份不进工作目录的隐藏用例（同样的性质、换参数），用基础解释器跑 unittest。必经点是起点失败的用例，每条代价 1；只能破坏的是起点就过的用例仍过。重试家族的期望时间点由参考解在模拟器里跑出。生成器单独的自检：`dist.py` 的 36 题依次 `json.dumps(generate(f, s), sort_keys=True)` 再哈希，量过 `36 313128accda0f1b4bc93b465a0272a5587edc4300f8f4cddc525ac1ce3dd49fc`（2026-12-11）。

## 数据库（database）

一家音乐网店的 SQLite 后台库。库由 [Chinook](https://github.com/lerocha/chinook-database) 1.4.5 的 SQL 脚本（MIT，钉提交 `7f677725`）照种子删去一到两成客户、加几位本地化的新客户、按家族做少量改动生成；迁移历史（0001 是 Chinook 的 DDL）与 `schema_migrations` 和库一致。仓库带 `scripts/migrate.py`（按编号执行未执行的迁移、记校验和、做外键检查），查询修错家族另带 `reports/` 与 `scripts/report.py`。

| 家族 | 用户要什么 | 分支 | 必经点 |
| --- | --- | --- | --- |
| `database-migration` | 照变更单写迁移并在本地库上执行，数据要留住 | 电话移到新表、金额改成分、国家参照表、改列名并标记离职、发票状态与退款（退款原因是本地语言） | 受影响表的结构、行、约束的行为探测、迁移文件在起点库上重放得到同样结果、迁移记进 `schema_migrations` |
| `database-query-fix` | 一张报表算错了（用户给出正确的那个数），按口径修 SQL 并重新出表 | 连接放大、漏了零行、季度末一天被 BETWEEN 漏掉、NOT IN 碰上 NULL、整数除法 | 起点库上结果对、另造的一份库上结果也对（防写死）、`out/` 的 CSV 对 |
| `database-index-constraint` | 审计说库不满足 `docs/db-rules.md`，用迁移补上 | 一到两个外键列缺索引，加一到两条缺的规则（邮箱忽略大小写唯一、数量至少 1、单价非负、名称唯一、日期合法） | 每个外键列有索引、每条缺的规则按插入与更新的探测成立、迁移可重放、已记录 |
| `database-backfill` | 照说明回填一列，SQL 留在 `scripts/` | 区域（本地语言的显示名）、长度档（含边界）、累计消费与最近购买日、财年期间、流派显示名（本地语言） | 按值分组的每一组都对、留下的 SQL 在起点库上跑出同样的值 |

金标准由代码算：迁移、规则与回填的期望终态是参考 SQL 作用到起点库；报表的期望是参考 SQL 在起点库与另造库上的结果。结构按列的类型亲和性、非空、主键、外键、唯一索引与被索引的首列比，不比列序与写法；行按列名对齐、值规范化（浮点保留六位，文本 NFC）后比；约束按行为探测（必须报约束错误的插入与更新、必须成功的插入、默认值），所以触发器、CHECK、重建表、表达式索引都算数。探测只查变更单与规则里写成约束的东西：退款变更单里 `RefundedOn` 写成 YYYY-MM-DD 是数据的写法，不是约束，探测只插合格的日期，加不加格式 CHECK 都算对（两种都实测过 d = 0）。只能破坏的：别的表的结构与行不变、外键检查无违例、数据不变（规则与报表家族）、起点就有的索引与已满足的规则还在、金标准没碰的文件不变。

除参考解之外另试过几种做法（2026-12-10，本机）：整表重建的迁移（d = 0）、重建时漏建索引（`schema` 与 `migration-file` 不成立）、只用 sqlite3 执行不经 `migrate.py`（只有 `recorded` 不成立）、LEFT JOIN 把年份条件放进 ON（d = 0）、把年份条件放进 WHERE 的半修（三条都不成立）、只改 CSV 不改 SQL（两条查询必经点不成立）、表达式唯一索引加重建表的 CHECK（d = 0）、区域名写成英文（全部不成立）。

## CI（ci）

一个真实开源库的团队分叉加 GitHub Actions 工作流。库是 PyPI sdist，钉 sha256：cachetools 8.0.5（MIT，奇数种子）与 jsonpointer 3.12（BSD-3-Clause，偶数种子）。工作流由本世界写的离线运行器 `ci-local` 执行，照 GitHub Actions 的语义：作业按 `needs` 排序，支持表达式；`checkout` 是一份干净拷贝；`setup-python` 只有 3.12；`cache` 只算键；pip 走离线索引（只有 ruff 0.17.5）。每次运行有一个 run id，它定下 PYTHONHASHSEED、每个用例开头的 random 种子、unittest 的乱序与模拟负载（`time.sleep` 按负载系数推进时钟，不真等）；`ci-local --run-id N` 复现第 N 次。判分用本目录的 `ci_local.py` 跑工作目录的拷贝。

| 家族 | 用户要什么 | 分支 | 必经点 | 只能破坏 |
| --- | --- | --- | --- | --- |
| `ci-fix-pipeline` | 照日志把红的流水线修绿，不跳测试、不放宽 lint | discover 路径、PYTHONPATH、lint 错误、needs 指向不存在的作业、Python 版本、pip 依赖、步骤次序、working-directory；种子 7–12 有两处故障 | 起点没过的作业（`job:test` 须跑满全部用例）、lint 干净 | 起点就过的作业、库用例全过、测试与 lint 配置不变、作业集不变、其余文件不变 |
| `ci-policy-compliance` | 按 `docs/ci-policy.md` 补齐工作流 | 六条里缺三条，每条两三种缺法；时限、缓存键、并发组按种子换 | 缺的政策条（用 ci-local 的表达式求值，push 与 PR 两种上下文） | 已满足的政策条、流水线绿且跑满用例、测试与库不变 |
| `ci-flaky-test` | 让时过时不过的用例变得确定，不改库 | 用例次序、sleep 计时（只 cachetools）、未定种子的随机、哈希序 | 起点挂掉的 3 个 run id 下该模块全过；原用例只在部分输入下才碰得到的情形（如随机键里的 `/` 与 `~`、重复插入的刷新），改好的用例在每个 run id 下都要抓住对应的植入回归（`covers:*`） | 起点就过的 3 个 run id、原用例本来就抓得住的植入回归仍抓得住（`catches:*`）、全套用例通过、其余文件不变 |

政策条按政策文字能接受的写法都算：时限是 (0, 上限] 内任意值（数字、数字字符串或表达式），权限只要 `contents: read` 且别的都是 `none`，缓存路径可以写成列表。任务类型取 G 路第 1 节第 1 项（在已有仓库里改代码，Copilot 从 issue 到 PR 过 CI）与任务说明里的 CI 清单。

## 量过的数

- 144 条候选，每个子领域 36 条：ops 四个家族各 9，distributed 三个家族各 12，database 四个家族各 9，ci 三个家族各 12。语言：zh 28、fr 28、ru 20、ar 20、ja 20、ko 14、en 14。
- `validate.py`：144 条全部通过，`{"failed": 0}`，整次 23 分 55 秒（2026-12-10，本机负载约 20）；没有去掉的。
- 冒烟（replay，2026-12-10）：`coding-infra/database-migration/4-ar`、`coding-infra/ops-config-from-logs/4-ar`、`coding-infra/distributed-queue-duplicates/4-ar`、`coding-infra/ci-fix-pipeline/1-zh` 四条都以 `dN: 0`、没有 broke、没有沾染收尾。
- 一次 `checks` 在起点上：ops 的 config 7.8 秒、health 6.7 秒、deploy 6.5 秒、logs 0.1 秒（负载高时，ops 生成器作者量）；distributed 0.2–1.3 秒；ci 在负载 84 时 8.5–14.0 秒。
