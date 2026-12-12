# ledger-harness 世界：搭建指南

银行行入账。原样用 [nemanjatan/ledger-harness](https://github.com/nemanjatan/ledger-harness)（MIT）的 Postgres 总账、世界生成器、Toolbox 与状态差分评分器，钉在提交 `1a9a842c0d64687306e0161454a5ac06dbb446f8`。库跑在来源 docker-compose 起的一个共享容器里，镜像 `postgres@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a`（postgres:16，arm64）。

## 装

来源要 Python 3.13 与 Docker。

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/nemanjatan/ledger-harness.git
git -C ledger-harness checkout 1a9a842c0d64687306e0161454a5ac06dbb446f8
cd ~/.cache/otu
uv venv --python 3.13 venvs/ledger-harness
VIRTUAL_ENV=~/.cache/otu/venvs/ledger-harness uv pip install -e src/ledger-harness "mcp==2.3.0" uvicorn pytest
docker pull postgres@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a
docker compose -f src/ledger-harness/docker-compose.yml up -d --wait   # 容器 ledger-harness-db，端口 5435，数据在 tmpfs
```

连接串取来源的缺省（`LEDGER_DSN`，`postgresql://ledger:ledger@localhost:5435/ledger`），容器名可用 `OTU_LEDGER_CONTAINER` 改。世界要在 PATH 里找得到 `docker`（找不到时用 `/opt/homebrew/bin/docker`）。

## 自检

来源的任务测试照种子重建 27 个任务并逐字节比对提交的任务文件；另核 schema 与任务文件的字节：

```sh
cd ~/.cache/otu/src/ledger-harness
~/.cache/otu/venvs/ledger-harness/bin/python -m pytest -p no:cacheprovider tests/test_tasks.py   # 4 个用例全过，退出码 0
shasum -a 256 harness/schema.sql      # 359e541aa572108a6a083a24c39e72b0bf820196b602f33cca56ea30aee96011
cat tasks/*.json | shasum -a 256      # 069304e4a00391cea01a532bd6309b8ef941fd01cb88eebd9cf0236189b0d090
ls tasks | wc -l                      # 27
```

来源整套用例（`tests/`，120 个）在本机也全过。用例会重置 `ledger` 库的 schema；世界只用自己建的 `otu_*` 库，两者不冲突，但不要在世界正被使用时跑用例（来源的 fixture 发现有别的会话连着 `ledger` 库会拒绝开跑）。

## 这个世界给什么

- 业务系统：接入点 `ledger`，挂来源 Toolbox 的 14 个读写工具（读：科目、期间、未入账银行行、未结发票与账单、供应商、支付处理商结算报告、历史、单条分录；写：试算、起草、过账、丢弃草稿、交人工），说明取来源 `llm.py` 的原文。agent 以 `ledger_agent` 角色连库，过账时的审批由 `ledger_reviewer` 角色代人批准，与来源一致。
- 工作目录：空。来源的交代（`tasks.py` 的 INSTRUCTIONS，按世界填入公司名与「今天」）就是请求原文，业务规则都在里面。
- 状态：每个世界一个独立的库。状态目录存这个库的 `pg_dump`（`ledger.sql`）、Toolbox 的标记、拒绝与推理（`toolbox.json`）和答案键（`world.json`，从不写进表）。每次调用之后写回；宿主收到 SIGTERM 时删掉自己的库。
- 判据：把状态恢复进临时库，原样调 `harness.scorer.score_world`。每个情形一条必经点（来源判 correct 才成立），代价 2（起草加过账）。只能破坏的：历史分录与证据表不变、借贷平衡、不过账进锁定期、不挂账、不重复也不多记、不凭空记账。
- 金标准：答案键里每条期望分录起草（连上这个情形的全部银行行，来源 schema 说这是声明「这行是那条分录的重复」的办法）再过账。
- 子领域：匹配发票、账单与银行异常的单情形记 `reconciliation`，直接费用、手续费、关联方往来与先付后到账单记 `bookkeeping`，锁定期的迟到行记 `month-end-close`，整月任务记 `bookkeeping`。
- 同一个种子的单情形任务与整月任务金额相同，是一个同源组。
