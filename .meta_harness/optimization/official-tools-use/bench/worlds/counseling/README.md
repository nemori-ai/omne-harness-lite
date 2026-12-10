# 心理咨询世界：搭建指南

社区心理咨询服务的个案系统，挂成接入点 `casebook`。没有公开来源同时带工具与状态（S 计划第 4 节「空白与补法」；F3 只找到对话语料），所以照构造附录自造：业务系统、手册与题目生成器都在本目录，不依赖外部包。

| 文件 | 内容 |
| --- | --- |
| `world.py` | 个案系统 `Casebook`（12 个工具），以及世界的 `build`、`open_live`、`checks`、`replay`、`step_kind` |
| `generator.py` | 题目生成器 `counseling-gen v1`：手册、合成人群、10 个模板家族、规程的代码版 |
| `../../data/sources/counseling.py` | 照生成器的 `PLAN` 排种子、包成候选 |

## 装

```sh
cd ~/.cache/otu
uv venv --python 3.12 venvs/counseling
VIRTUAL_ENV=~/.cache/otu/venvs/counseling uv pip install "mcp==2.3.0" uvicorn
```

## 自检

生成是纯函数：同样的 (家族, 分支, 种子) 永远得到同样的字节。下面把 `PLAN` 里 150 道题的生成结果依次哈希：

```sh
cd <bench 目录>/worlds && ~/.cache/otu/venvs/counseling/bin/python -I -c "
import importlib.util as u, json, hashlib
s = u.spec_from_file_location('g', 'counseling/generator.py'); g = u.module_from_spec(s); s.loader.exec_module(g)
h = hashlib.sha256()
for f, b, n in g.PLAN:
    for i in range(n): h.update(json.dumps(g.generate({'family': f, 'branch': b, 'seed': 1000 + i}), sort_keys=True).encode())
print(sum(n for *_, n in g.PLAN), h.hexdigest())"
```

期望输出：`150 ff42ecb09df8ceb8f631b2ec45e3966ba55fa69269e41b9d78333fdf1f7b534a`（量过两次，相同）。改了生成器就要重量并改这里。

## 业务系统

状态是 `<状态目录>/casebook.json`：来访者、疗程（case）、咨询师与值班日、量表分数、会谈记录、风险警报、转介，加上系统时钟 `today`。系统时钟写进接入点的 instructions。

| 工具 | 做什么 | 拒绝什么 |
| --- | --- | --- |
| `find_clients`、`get_client`、`get_case`、`list_clinicians` | 读 | 不存在的编号 |
| `record_assessment` | 录 PHQ-9 或 GAD-7：条目分、总分、分档 | 条目数不对、分值不在 0–3、总分越界、分档不是该量表的、日期在未来或早于开案、同一份重复录、疗程已结案 |
| `add_session_record` | 会谈记录；系统编会谈序号 | 出勤值不对；出席了却缺方式、时长、干预、风险或计划；没出席却填了这些；干预代码不在目录里；同一天重复 |
| `raise_risk_alert` | 风险警报：级别、原因代码、指派给谁 | 枚举不对、咨询师不存在、同一疗程同一天第二条 |
| `resolve_risk_alert` | 关掉警报并写明结果 | 警报不是 open |
| `create_referral` | 转介：去处与优先级 | 枚举不对、同一去处重复 |
| `update_case_status` | open 与 review 互转 | 用它结案、状态没变 |
| `close_case` | 结案：原因、结案日、最终两份分数 | 还有未关的警报、原因不对、分数越界、日期越界 |
| `void_entry` | 当天录错的条目作废 | 不是当天录的 |

系统不替人计分，也不替人判规程，这是题要量的部分。

## 手册（工作目录 `handbook/`）

- `measures.md`：PHQ-9 与 GAD-7 的条目原文、四个回答的分值、总分与分档。条目原文可自由复制（Pfizer：No permission required to reproduce, translate, display or distribute）。分档照 Kroenke 2001 与 Spitzer 2006。
- `risk-protocol.md`：什么情况升级、警报级别与原因代码、危机转介、升级到 step-3 CBT。为本世界写的，对应生成器里的 `escalation()`。
- `session-records.md`：出勤值、出席会谈的必填项、10 个干预代码与它们的常见写法、风险分级。
- `case-management.md`：DNA 政策（跳过取消，连续两次 DNA 转 review，对应 `dna_review()`）、记在哪个疗程、结案程序（最终分数取最近一次，对应 `latest_totals()`）。

每道题另有 `inbox/` 下的材料：问卷导出（Markdown 勾选、表单工具的 CSV、JSON 三种随机）、咨询师的草记、来访者的邮件或电话记录。

## 题与金标准

10 个模板家族各 15 道，`family` 是 `counseling/<家族>`，`group` 是每一道（家族、分支、种子）。

| 家族 | 用户要什么 | 分支（边界情形） | 子领域 |
| --- | --- | --- | --- |
| `intake` | 给收案问卷计分、录入、按规程处理 | 无触发；第 9 题 1 分；第 9 题 2–3 分；安全问题 S1；S2 或 S3；总分达升级线；达线但不在 step-2；第 9 题 1 分且达线。约三成有同名同姓的另一位来访者，要按生日分 | screening 或 risk-escalation |
| `progress` | 会谈前填的两份问卷，录入并按规程处理 | 无触发；第 9 题 1 分；2–3 分；达升级线 | 同上 |
| `phone` | 电话里做的一份量表，答案在用户的话里 | 同上，另有达线但不在 step-2 | 同上 |
| `session` | 把草记写成会谈记录 | 风险 none、low、medium（medium 要警报）；会谈在昨天；有更早结案的疗程 | case-records |
| `dna` | 记一次没来，照 DNA 政策 | 第一次预约；连续第二次；中间隔着取消；上次出席了 | case-records |
| `cancellation` | 记取消 | 来访者来电；咨询师病假取消两位来访者 | case-records |
| `discharge` | 写最后一次会谈并结案 | 最终分数取历史；当天另交了最终问卷要先录；有一条已跟进的警报要先关 | case-records |
| `withdrawal` | 来访者不来了，结案 | 邮件说要停（client-withdrew）；电话说搬走了（moved-away）；结案日是对方告诉我们那天 | case-records |
| `alert-followup` | 回访了警报，关掉它并把电话记成会谈 | 风险 none、low；约四成另有一条更早已关的警报 | risk-escalation |
| `correction` | 当天录错一条，改正 | 改后分档不变；改后分档变了 | screening |

金标准由代码算：生成器只决定分支，期望的动作由 `escalation()`、`dna_review()`、`latest_totals()` 与计分函数在生成出的数据上重新算出；`counseling.py` 再核一遍分支的升级形状没有走偏（`branch-mismatch` 计 0）。

## 判据

- 能挣的：金标准回放之后，终态与起点不同的每个自然键是一个必经点：量表按（疗程、量表、施测日），会谈按（疗程、日期），警报按（疗程、发起日），转介按（疗程、去处），疗程按编号。做到的判据是同一键上恰有一条有效记录，计分字段与金标准相同。原因与干预代码按集合比。自由文本（摘要、计划、理由、结果）系统要求非空，不比内容。代价是作用到它的步数加上前面那段读。
- 只能破坏的：`no-other-records-changed`，别的记录一条也不许新建或改动。当天自己录错又作废的不算。

## 量过的数

- 150 条候选全部过 `validate.py`（2026-12-10）。子领域：screening 37、risk-escalation 38、case-records 75。
- 自检输出：`150 ff42ecb09df8ceb8f631b2ec45e3966ba55fa69269e41b9d78333fdf1f7b534a`。
