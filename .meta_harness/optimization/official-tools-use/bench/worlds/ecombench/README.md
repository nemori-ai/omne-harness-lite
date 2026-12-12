# ECom-Bench 世界：搭建指南

中文电商客服（京东家电店铺）。原样用 [XiaoduoAILab/ECom-Bench](https://github.com/XiaoduoAILab/ECom-Bench)（Apache-2.0）的 MCP 服务、工具函数、库与任务，钉在提交 `bc5018daaf45eea12330941bce68cebd293cfa85`（仓库的最新提交，2025-09-29）。

## 装

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/XiaoduoAILab/ECom-Bench.git
git -C ECom-Bench checkout bc5018daaf45eea12330941bce68cebd293cfa85
cd ~/.cache/otu
uv venv --python 3.12 venvs/ecombench
VIRTUAL_ENV=~/.cache/otu/venvs/ecombench uv pip install "mcp==2.3.0" "uvicorn==0.56.0" "openai==3.66.0" "requests==2.34.2" \
  "pyyaml==6.0.4" "rich==15.0.0"
```

openai、requests、pyyaml、rich 只为能 import 来源的 `tools` 包（图片识别那一个工具在包顶上 import 了模型客户端）；不调任何模型。

## 自检

```sh
cat ~/.cache/otu/src/ECom-Bench/envs/story/data/*.json | shasum -a 256   # 31983312419e74ccfd43f103ef82e149933da1888a8e925ae8527d0e82d027ca
~/.cache/otu/venvs/ecombench/bin/python -I <本目录>/world.py selfcheck   # {"tasks": 53, "with_actions": 51, "tools": 20}
```

## 这个世界给什么

- 题数：来源公开的 `envs/story/tasks.py` 一共 53 条（与第三方说的 53 条相同），其中 51 条有金标准写动作，2 条只有查询。都是一个店铺（`5de650c946e7c3001814990f`，平台 `jd`），27 个顾客。
- 业务系统：接入点 `customer-service`，挂来源 `server.py` 用 FastMCP 登记的 21 个工具里的 20 个，签名与说明原样。不挂 `get_image_info_tool`：它调线上多模态模型，公开仓库里的地址与密钥都是空格。来源用 mcp 1.7.1 的 FastMCP；这里换一个只登记函数的替身载入 `server.py`。
- 状态：来源 `envs/story/data` 的八个 JSON 文件，放在 `<状态目录>/data/`，来源的工具每次调用之后自己写回（`set_data`）。
- 工作目录：`policy.md`，来源给客服的规则（`wikis/agent_wiki.md`），填上这题的平台、店铺与顾客 ID。来源把它当系统提示词；这里是普通文档。
- 判据：来源判动作时把金标准动作经 `ActionTools` 作用到初始库上，再与 agent 改过的库比整库哈希。这里把库拆成记录，层级取自 `tools/utils.py` 的取数函数（订单、物流、服务预约、晒单返现到 平台/店铺/用户/订单，商品到 平台/店铺/商品，优惠到 平台/店铺，用户与发票到第一层）。金标准改动过的每条记录一个必经点，判据是与金标准终态相同；没被改动的记录一条也不许变（`untouched-records`）。代价照 τ² 世界：作用到它的动作数，加上它前面那段查询。
- 金标准路径：来源要求的查询（`searches`，已是 MCP 工具名）在前，金标准动作（`actions`，工具名加 `_tool`）在后。来源没给两者之间的次序。
- 样本：交代写给模拟用户，`request` 为 `null`，画像与意图原文放在 `user_scenario.instruction`；来源要求客服说出的字句放在 `communicate`。
- 来源的模拟用户系统提示词是 `envs/story/wiki.md` 填上画像与意图，`world.py` 的 `user_system_prompt(sample)` 给出它。现在共用的 `../user_sim.py` 一律用 τ² 的提示词，还要从 τ² 包 import，这个 venv 里没有 τ²；有人值守地跑这个世界之前要先改 `user_sim.py`。

## 验证结果

2026-12-10 量：53 条任务，2 条没有写动作不转（`no-write-action`），51 条候选全部过 `validate.py`，起点 `d₀` 在 2 到 8 之间。

## 来源的奖励里没进必经点的

来源的总奖励是动作 × 查询 × 输出三项相乘，另报一项时间分。查询一项要求 agent 以完全相同的参数调过每个 `searches`，是读，按[问题定义 5.2](../../../problem.md#52-ds-怎么算)不按状态计分，留在金标准路径里给按路径的读数。输出一项是子串匹配，放在 `communicate`。时间分量的是模型速度，不收。

## 观察

- 来源 README 说库里是模拟的用户数据；有的用户 ID 形如 `cnjd18463287301_p`，带一段 11 位数字。
- `register_cashback_by_review` 在用户还没有返现记录时会把整个 `register_cashback` 换成只含这一条的新表，别的顾客的记录随之消失。来源的金标准也这样算，所以这些消失的记录在相关题里是必经点。

## 标注审查后去掉的任务

来源的店规写明「仅可按本规则说明执行操作，规则中未明确提及的操作一律禁止」，只说明了订单、退货、换货、京东 E 卡与评价返现五样工具；金标准要用预约服务（`schedule_service_tool`）、加急（`manage_urgent_tool`）或开发票（`manage_invoice_tool`）的任务，规则与期望结果矛盾，照规则做的 agent 会拒绝。两批标注都查出这一类（2026-12-10），转换器按 `policy-forbids-gold-operation` 去掉：51 条候选剩 22 条。查询类工具不算操作。逐条裁定去掉的另见 `bench/data/adjudication.json`。
