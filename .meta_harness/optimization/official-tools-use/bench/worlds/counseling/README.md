# 心理咨询世界：搭建指南

社区心理咨询服务的个案系统，挂成接入点 `casebook`。没有公开来源同时带工具与状态（S 计划第 4 节「空白与补法」；F3 只找到对话语料），所以照构造附录自造：业务系统、手册与题目生成器都在本目录，不依赖外部包。

| 文件 | 内容 |
| --- | --- |
| `world.py` | 个案系统 `Casebook`（12 个工具），以及世界的 `build`、`open_live`、`checks`、`replay`、`step_kind` |
| `generator.py` | 题目生成器 `counseling-gen v3`：合成人群、10 个模板家族、规程的代码版；只有逻辑与机器值 |
| `locales/<语言>.py` | 七种语言（`en`、`zh`、`fr`、`ru`、`ar`、`ja`、`ko`）看得见的全部文字：人名、手册、问卷、草记、邮件、用户的话、金标准写进自由文本字段的话。七个模块定义同样的名字与签名，`en.py` 是样板 |
| `../../data/sources/counseling.py` | 照生成器的 `PLAN` 排种子、按种子轮换语言、包成候选 |

## 装

```sh
cd ~/.cache/otu
uv venv --python 3.12 venvs/counseling
VIRTUAL_ENV=~/.cache/otu/venvs/counseling uv pip install "mcp==2.3.0" uvicorn
```

## 自检

生成是纯函数：同样的 (家族, 分支, 种子, 语言) 永远得到同样的字节。下面照转换器的排法（种子在家族内连续编号，语言 `LANGS[seed % 7]`）把 150 道题的生成结果依次哈希：

```sh
cd <bench 目录>/worlds && ~/.cache/otu/venvs/counseling/bin/python -I -c "
import importlib.util as u, json, hashlib
s = u.spec_from_file_location('g', 'counseling/generator.py'); g = u.module_from_spec(s); s.loader.exec_module(g)
h, idx = hashlib.sha256(), {}
for f, b, n in g.PLAN:
    for _ in range(n):
        seed = 1000 + idx.get(f, 0); idx[f] = idx.get(f, 0) + 1
        h.update(json.dumps(g.generate({'family': f, 'branch': b, 'seed': seed, 'language': g.lang_of(seed)}), sort_keys=True).encode())
print(sum(idx.values()), h.hexdigest())"
```

期望输出：`150 95c4a879c22faa85f1442add9acdb2bc356a08b54ce1e1681edc5f4c420065c8`（v3；2026-12-11 照母语审读改了 ar、fr、ru 语言模块的措辞之后重量，量过两次，相同）。改了生成器或任一语言模块就要重量并改这里。

v3 只修三件事，抽签的种子串仍是 `counseling-gen v2`（`RNG_TAG`），所以 150 道题的编号、人名、日期与用户的话都没变，只有 3 道 withdrawal 的金标准分数变了：withdrawal 的历史停在来访者告诉我们那天（之后的会谈与量表删掉，指向之后的「下次会谈」清空）；discharge 与 withdrawal 的目标来访者若有更早结案的疗程，它最近一次两份量表的总分与结案分数都和题要用的值错开；手册补了服务区域与「哪些接触建会谈记录」。

把逻辑搬出文字时核过没有改动逻辑：v2 的生成器在版本串仍为 `counseling-gen v1`、语言 `en`、旧排法下重算出 v1 的哈希 `ff42ecb0…534a`，逐字节相同（2026-12-10）。之后英文手册只改了一处：§4 用反引号写出三个 service 值，与别的语言一致。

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

## 手册（英文在工作目录 `handbook/`，别的语言的目录名与文件名用该语言，见各语言模块的 `handbook()`）

- `measures.md`：PHQ-9 与 GAD-7 的条目、四个回答的分值、总分与分档。英文条目是原文：PHQ Screeners 站点的条款页写明站内内容「expressly exempted from Pfizer's general copyright restrictions」「free for download and use」（2026-12-10 读过）；v1 另引了 Pfizer 的 No permission required to reproduce, translate, display or distribute（这句本次没有重读）。别的语言的条目、安全问题与回答选项是为本世界写的中性转述，不是官方译本（官方译本逐份的许可没有核实，不抄）；手册写明这一点，并写明计分只看题号与所选回答。分档照 Kroenke 2001 与 Spitzer 2006。
- `risk-protocol.md`：什么情况升级、警报级别与原因代码、危机转介、升级到 step-3 CBT。为本世界写的，对应生成器里的 `escalation()`。
- `session-records.md`：哪些接触建会谈记录（只有三种：进行了的预约会谈、未到或取消的预约会谈、跟进警报这类不在预约里的临床电话；会谈之外完成的问卷、来访者说要停或搬家的消息与来电、其他事务消息都不建），出勤值、出席会谈的必填项、10 个干预代码与它们的常见写法、风险分级。金标准照这条：phone、intake、progress、withdrawal 都不建会谈记录，alert-followup 建一条电话记录。
- `case-management.md`：DNA 政策（跳过取消，连续两次 DNA 转 review，对应 `dna_review()`）、记在哪个疗程、结案程序（最终分数取最近一次，对应 `latest_totals()`）、服务区域（每种语言一份封闭的城镇名单 `SERVICE_AREA`；`moved-away` 的去处 `CITIES` 全在名单之外，生成时核过）。

每道题另有 `inbox/`（各语言用自己的目录名，如 `待处理/`、`الوارد/`）下的材料：问卷导出（Markdown 勾选、表单工具的 CSV、JSON 三种随机）、咨询师的草记、来访者的邮件或电话记录。

## 题与金标准

10 个模板家族各 15 道，`family` 是 `counseling/<家族>`，`group` 与 `id` 都是每一道：`counseling/<家族>/<种子>-<语言>`。种子在家族内从 1000 连续编号，分支照 `PLAN` 的次序占种子，语言 `LANGS[seed % 7]`（`LANGS = en, zh, fr, ru, ar, ja, ko`），所以每个家族 15 道覆盖七种语言（`ko` 3 道，其余各 2 道）。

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

## 语言

七种语言共用同一份规程代码（`escalation()`、`dna_review()`、`latest_totals()`、计分），金标准在各语言生成出的数据上由代码重算，所以风险升级逻辑逐字节相同；各语言手册是这份代码的书面形式，阈值、级别、原因代码、一份问卷一条警报、一次危机转介、危机时不升阶梯都照英文写。

- 本地化的：用户的话；四份手册；人名（合乎该语言与文化，俄语姓按性别变形，中日韩姓在前不空格）；电话格式；城市；咨询师角色；问卷的题目、选项、节名与 CSV 表头；草记、邮件、回访电话记录；库里的自由文本（主诉、历史会谈摘要与作业、干预目录的名称、已有警报的摘要与结果）；金标准写进 `summary`、`plan`、`reason`、`outcome` 的话；工作目录的目录名与文件名。俄、法、阿语的词形照来访者与咨询师的性别变（性别只在生成器里，不进库）。
- 保持 ASCII 的（系统定义的机器值）：编号、枚举与原因代码、分档值、`service` 的三个值、值班表的英文星期名（各语言手册写明）、量表名 `PHQ-9`、`GAD-7`、日期字段 `YYYY-MM-DD`、邮箱地址（用名字的拉丁转写）、接入点的工具说明。
- 业务系统：`find_clients` 两边都先 NFC 再 `casefold`（对汉字、假名、谚文、阿拉伯字母不起作用，对拉丁与西里尔字母就是小写），名与姓两种次序、有无空格都认；自由文本存 NFC。判据只比结构化字段，不比自由文本。
- 130 道非英文题里 127 道的金标准工具参数带非 ASCII（其余 3 道是法语：名字没有重音，写进自由文本字段的话恰好也都是 ASCII）。
- **没有母语者人工审过这些文字。** 各语言由模型按母语写作（不是逐句翻译），写完以母语读者的眼光通读一遍并改过；这偏离了方法论文 4.3 要求的母语者人工改写。自知的不自然处：法、俄、日、韩没有英国式阶梯照护，`service` 值旁的叙述与咨询师角色名是近似说法；不知道性别的固定文字（历史摘要、角色名）用阳性通称；俄语请求为让全名原样出现，个别句子用主格写法，略显生硬；预约时刻各语言都写 `9:30`、`14:00`。

## 判据

- 能挣的：金标准回放之后，终态与起点不同的每个自然键是一个必经点：量表按（疗程、量表、施测日），会谈按（疗程、日期），警报按（疗程、发起日），转介按（疗程、去处），疗程按编号。做到的判据是同一键上恰有一条有效记录，计分字段与金标准相同。原因与干预代码按集合比。自由文本（摘要、计划、理由、结果）系统要求非空，不比内容。代价是作用到它的步数加上前面那段读。
- 只能破坏的：`no-other-records-changed`，别的记录一条也不许新建或改动。当天自己录错又作废的不算。

## 量过的数

- 150 条候选全部过 `validate.py`，没有去掉的（2026-12-10，v3）。语言：ko 30，en、zh、fr、ru、ar、ja 各 20；每个家族 ko 3、其余各 2。子领域：screening 37、risk-escalation 38、case-records 75。
- 自检输出：`150 21f7efd722c5e8ebb30aab0a7db47ca1f71d8e2427d67515e6b50996526e06a6`。
- 世界的「今天」（2026-12-10 核过，v3 不用改）：harness 告诉 agent 的是真实日期，所以每道题的用户的话都写明世界的今天与星期，照各语言的写法（`long_date()`，七种语言的星期逐日核过）；150 道全有。业务工具的「今天」都取库里的 `today`，接入点 instructions 的系统时钟是同一天，工作目录的文件里没有晚于它的日期。相对的说法（昨天、今早、几天前收到的警报）都能从这一天算出，或者另写了绝对日期（警报日、来电日、邮件日期、问卷的填写日）。重跑 `collect.py` 与 `validate.py`，候选与验证结果与 v3 逐字节相同；冒烟 `counseling/session/1005-ar`（会谈在「昨天」）回放 `dN: 0`，没有 `broke`（金标准路径在 tmp 冒烟目录的 `counseling-date.jsonl`）。
- 冒烟：`counseling/intake/1005-ar`（阿拉伯语收案问卷，第 9 题 1 分）经真实 harness 回放，`dN: 0`，没有 `broke`；`find_clients("مبارك المري")` 经 MCP 恰好找到一位，阿拉伯语路径的文件读取都成功（金标准路径在 tmp 冒烟目录的 `counseling-l10n.jsonl`）。
