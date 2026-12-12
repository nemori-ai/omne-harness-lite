# ADE-bench 世界：搭建指南

dbt 修错与建模题，来源 [dbt-labs/ade-bench](https://github.com/dbt-labs/ade-bench)（Apache-2.0），钉在提交 `c305600ebf17e7e7c4550bd401b6ddb530beb7c8`（2026-09-29）。只用 DuckDB + dbt 变体。来源在 Docker 容器里跑每道题；这里不用容器，同一套脚本在本机跑，只把脚本里的容器路径换成本机位置。

## 装

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/dbt-labs/ade-bench.git
git -C ade-bench checkout c305600ebf17e7e7c4550bd401b6ddb530beb7c8
# 来源的库放在 GitHub Release「databases」里，不用登录
cd ade-bench/shared/databases/duckdb
for f in activity airbnb analytics_engineering asana f1 helixops_saas intercom quickbooks simple workday; do
  curl -sSL -o $f.duckdb https://github.com/dbt-labs/ade-bench/releases/download/databases/$f.duckdb
done
cd ~/.cache/otu
uv venv --python 3.11 venvs/ade-bench
VIRTUAL_ENV=~/.cache/otu/venvs/ade-bench uv pip install "dbt-core==1.10.11" "dbt-duckdb==1.9.3" "duckdb==1.3.0" pandas pyyaml "mcp==2.3.0" uvicorn
# 有几道题的 solution.sh 用 mikefarah 的 yq（来源镜像装在 /usr/bin/yq）
curl -sSL -o venvs/ade-bench/bin/yq https://github.com/mikefarah/yq/releases/download/v4.54.1/yq_darwin_arm64
chmod 755 venvs/ade-bench/bin/yq
# 题里的补丁按 GNU patch 写（来源镜像是 Debian）；macOS 自带的 patch 会留下该删的空文件、拒掉 GNU 能打上的块
mkdir -p src/gnu-patch && cd src/gnu-patch
curl -sSL -o patch-2.7.6.tar.xz https://ftp.gnu.org/gnu/patch/patch-2.7.6.tar.xz
tar xf patch-2.7.6.tar.xz && cd patch-2.7.6 && ./configure --prefix=$HOME/.cache/otu/src/gnu-patch/install && make && make install
install -m 755 ~/.cache/otu/src/gnu-patch/install/bin/patch ~/.cache/otu/venvs/ade-bench/bin/patch
```

dbt、DuckDB 的版本照来源镜像 `docker/base/Dockerfile.duckdb-dbt` 钉。yq 钉 v4.54.1，`yq_darwin_arm64` 的 SHA-256 是 `fee511a181bd8b3e6b7da98842b41973bfac8cd3bcd341ed29a584620b5b2844`（与发行页 `checksums` 一致）。GNU patch 钉 2.7.6，`patch-2.7.6.tar.xz` 的 SHA-256 是 `ac610bda97abe0d9f6b7c963255a11dcb196c25e337c61f94e4778d632f1d8fd`。venv 的 `bin` 在世界跑脚本时排在 `PATH` 最前，所以脚本里的 `dbt`、`python3`、`yq`、`patch` 都取这里的。起点的 setup.sh 会跑 `dbt deps`，搭建时要能连 dbt Hub 与 GitHub。

## 自检

```sh
git -C ~/.cache/otu/src/ade-bench rev-parse HEAD   # c305600ebf17e7e7c4550bd401b6ddb530beb7c8
(cd ~/.cache/otu/src/ade-bench/shared/databases/duckdb && shasum -a 256 *.duckdb | shasum -a 256)
# 4191ed5e19245b1688c8d9d297e43fe842be95591ba9da1d3a3f54425452b8a9  -
~/.cache/otu/venvs/ade-bench/bin/python -I -c "import pathlib,yaml,collections; r=pathlib.Path.home()/'.cache/otu/src/ade-bench/tasks'; print(sorted(collections.Counter(yaml.safe_load((t/'task.yaml').read_text()).get('status') for t in r.iterdir() if not t.name.startswith('.') and (t/'task.yaml').exists()).items()))"
# [('dev', 4), ('open', 1), ('ready', 60)]
~/.cache/otu/venvs/ade-bench/bin/patch --version | head -1; ~/.cache/otu/venvs/ade-bench/bin/yq --version   # GNU patch 2.7.6；yq … version v4.54.1
```

十个库各自的 SHA-256 与发行页给的 digest 逐个对过（2026-12-10）。

## 这个世界给什么

- **业务系统：没有。** `open_live().endpoints()` 返回 `{}`。dbt 项目与库是工作成果，agent 用文件与 shell 跑 dbt。来源自带 dbt MCP 服务，但来源只在 Snowflake 上开它（README 的 Plugin sets：DuckDB 不支持多个连接同时打开一个库），开了也只给 dbt 命令行的几条命令，与 shell 里的 dbt 重复，所以不挂成接入点。
- **工作目录**：起点照来源 `setup_orchestrator` 的顺序造——拷 `shared/projects/dbt/<项目>`，拷 `<库>.duckdb`，把 `setup.sh` 与 `setup/` 放进项目根跑完再删。来源给 agent 的 `CLAUDE.md`、`AGENTS.md`（`shared/config/`）写的是工具用法，不放。
- **判据**：照来源 `harness._setup_test_env` 与 `run-dbt-test.sh`，在工作目录的副本里跑 test_setup、`dbt seed` 灌答案种子、换上这道题的测试（AUTO_ 测试用来源自己的生成器重新生成）、`dbt test --select test_type:singular`，读 `target/run_results.json`。起点不过的每条测试是一个必经点（cost 1）；起点就过的测试是只能破坏的检查 `tests-passing-at-start`；来源库里的原始表，起点评测与金标准评测之后内容都没变、且读几遍都一样的，是只能破坏的检查 `untouched-source-tables`。
- **回放**：来源的金标准是一个 `solution.sh`（sage agent 就是跑它），oracle 只有这一步，回放在工作目录里跑它。
- **路径换算**：脚本（`.sh`、`.py`）里的 `/app` 换成工作目录本身（相对路径 `.`），`/tmp` 换成工作目录里的 `.ade-tmp`，`/scripts`、`/sage`、`/seeds`、`/tests`、`/solutions` 换成每次新建的暂存目录。补丁、SQL、CSV 原样。

## 跑题脚本要注意的

- agent 的 shell 要找得到 `dbt`：跑 `run/sample.mjs` 时把 `~/.cache/otu/venvs/ade-bench/bin` 放在 `PATH` 最前面（部署的进程照原样继承 `PATH`）。
- 状态全在工作目录里，状态目录只放 `plan.json`（起点事实与两份评测结论的缓存）。`data/validate.py` 各个 k 共用一个工作目录不复位；这里的回放只有一步，不受影响。
- 一次 `build` 跑三次 dbt 评测（起点、金标准各一次，外加 setup），每道题约一到两分钟；`checks` 遇到与起点或金标准逐字节相同的工作目录直接用缓存。
