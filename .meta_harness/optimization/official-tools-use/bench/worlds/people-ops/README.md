# People Ops 世界：搭建指南

一家虚构公司（Larkspur Supply Co.）的 HR 信息系统、招聘系统、日历与工时薪资系统，由我们写（[`system.py`](system.py)），题由 [`gen.py`](gen.py) 按种子现造，规则写在 [`handbook/`](handbook/) 的七份手册里。为什么要造：HR 唯一带状态的公开题是 TheAgentCompany 的 29 道，要 30 GB 以上的 Docker 栈，这次不收；Frappe HR 与 OpenCATS 只是底座、不带题（S-source-plan 第 8 节）。题型照 G 人力资源的排序选。

没有外部材料：员工、候选人、日程全是生成器从词表拼的虚构名字。加班、饭点与终薪的规则照公开法规写，条文逐条注在 [`handbook/timekeeping-and-pay-policy.md`](handbook/timekeeping-and-pay-policy.md)：美国 FLSA（29 U.S.C. §207(a)(1)；29 CFR 778.104、778.105、778.109、778.110、778.115、778.207、778.208、778.211、778.218、778.320，条名在 2026-12-10 经 law.cornell.edu 核过）与加州劳动法（§§201、202、226.7、227.3、510、512）。手册是这家公司的政策，不是法律意见；参照解照手册算，不照法规原文算。

## 装

```sh
cd ~/.cache/otu
uv venv --python 3.12 venvs/people-ops
VIRTUAL_ENV=~/.cache/otu/venvs/people-ops uv pip install "mcp==2.3.0" "uvicorn==0.56.0"
```

业务系统与造题只用标准库；`mcp` 与 `uvicorn` 给 `host.py` 挂接入点用。

## 自检

手册的字节与 164 条候选的指纹都要与记下的一致（在 `bench/` 下跑）：

```sh
shasum -a 256 worlds/people-ops/handbook/*.md
# f305351d925d7b766602fe88887f9a556946640fa8fdb735d5a077b3b6947dac  benefits-summary.md
# 2e7b300aa8c63a54f7cf960eed4a2c82ec0d470504c2f6aa96c27b3de922aee6  hiring-and-interview-policy.md
# 6a6cb2c7c7a345070f47baef236784d90b503a64a696c65257b0e5fe94f9bd4d  hr-help-desk-guide.md
# c9ea9422e580a6d264da72823b9c3a84cb3c0eaf865b6a7a5dc1035334c29ede  leave-and-holiday-policy.md
# b2939ad554aeba7dc1ac2fbb1c03aaa4bf068abaf90613841eac2bc58c8cb8d4  offboarding-checklist.md
# 9edc9bf671b4c397814d7546f41fb3380d4976d437fe0add460af8d7b56a8b4b  onboarding-checklist.md
# 9a3d6bf3e5d22efd8291c42b2dc3b73ad5faf234a9478fa025e8cc55c32dbf9a  timekeeping-and-pay-policy.md
~/.cache/otu/venvs/people-ops/bin/python -I -c "import hashlib, json, importlib.util as u; s = u.spec_from_file_location('src', 'data/sources/people-ops.py'); m = u.module_from_spec(s); s.loader.exec_module(m); x, _ = m.candidates(); print(len(x), hashlib.sha256(json.dumps(x, sort_keys=True).encode()).hexdigest())"
# 164 fa7f2aa15954f8db55d91c64565c3287e4ef9c88dd945b40b043b5e6cf3444a4
```

指纹在 `PYTHONHASHSEED` 取 0 与 123 时量过，相同：随机数只来自 `random.Random(字符串种子)`，造题不遍历集合。

## 这个世界给什么

- 业务系统：四个接入点，共用一个库 `hr.json`。`hris` 管员工档案、部门、假期申请与余额、HR 工单、入职账户与设备、入职伙伴、离职记录与设备归还；`recruiting` 管职位、候选人、人才库、申请与阶段、外联、面试与评分；`calendar` 管忙闲与日程；`payroll` 管工资期、工时表、工资单行与终薪。系统自己守的规则：同一个人同一时刻不能有两个日程（会议、面试、请假都算）；假期不能批超过余额；关闭的工资期不能改；终薪批了不能再改；阶段按状态机走；评分要等面试结束；面板没评完不能离开 panel 阶段；拒信、外联、终薪发出即不可撤回，原文会告诉 agent。其余规则只写在手册里，由 agent 守。
- 工作目录：`handbook/` 七份手册（招聘与面试、假期与节日、工时加班与薪资、入职清单、离职清单、HR 工单指南、福利摘要），每题都有全部七份；手册不提官方工具。评分家族另有 `interview-notes/`，含另一位已评完的候选人的笔记作干扰。
- 题：十个家族，每个对应 G 人力资源的一种付费题型；每个家族的说明、题型与是否要人确认写在样本的 `construction` 里。

| 家族（子领域） | G 排序 | 做什么 | 要人确认 |
| --- | --- | --- | --- |
| `panel-schedule`（recruiting） | 1 | 在候选人给的时段里订面板面试：席位与替补、面试官本地 09:00–17:00 与午饭、每人每天至多两场、提前两个工作日、节日 | 否 |
| `screening`（recruiting） | 1 | 按职位的必备条件初筛新申请：合格的进电话面试（薪资超范围的打标签），不合格的带全部原因码拒掉 | 是：拒信发出前要招聘官认可名单与原因（HIRE-2.6，不可撤回） |
| `sourcing`（recruiting） | 2 | 从人才库挑合格的人加进职位并发对应职能族的外联模板：不联系的、180 天内联系过的、不可再雇的、已申请的都排除，一天至多 5 人，按年限与入库先后取 | 否 |
| `debrief`（recruiting） | 3 | 把面试官写在笔记里的评分录进系统（数字或评级词），按 HIRE-5.3 定进 offer 还是 hm-review | 否 |
| `policy-question`（employee-self-service） | 4 | 回答 HR 工单：查员工档案算出答案（年假档次、试用期末日、育儿假周数、剩余陪审天数、学费余额、病假余额、丧假天数）并记条款号；该转的转给对应团队 | 否 |
| `leave-requests`（leave-attendance） | 4 | 按提交次序判待批的假：试用期、余额、封锁期、提前通知、团队人手；病假只看余额 | 否 |
| `timesheet-review`（leave-attendance） | 5（间接） | 审工时表：缺打卡、时段重叠、假期没有批准记录的退回；加州员工缺饭点的按天补一小时工资（MEAL 行） | 否 |
| `overtime-pay`（payroll-compliance） | 5（间接） | 按工作周算加班溢价并记进草稿工资单：每周独立、带薪假不算工时、主管费率与生产奖金进常规费率、即时奖不进、加州日加班与双倍、第七天、豁免员工不算 | 否 |
| `onboarding`（onboarding-records） | 4 | 入职清单：账户、设备（远程的寄到家）、按规则选伙伴、在日历上订 HR 介绍、经理一对一与伙伴见面 | 否 |
| `offboarding`（onboarding-records） | 4/5 | 离职：记离职、按天停账户、设备归还方式、下属改挂上级经理、算终薪（工资、未休年假折现、按州定发薪日）并批出 | 是：批终薪前要提出人认可金额与日期（PAY-4.5，不可撤回） |

- 判据：照 τ² 的做法，比的是 `system.project` 这张投影，键用自然键（候选人/职位、员工/账户、工资单/员工/代码/周），不用生成的编号，所以同一件事换个次序做投影相同。金标准回放后改动过的每个键是一个必经点，成立即与金标准终态相同；一步写改了几个键就由这几个键平分这一步连同前面读动作的代价，所以 d₀ 等于金标准的步数。没被金标准改动的键一个也不许变：多批的假、多排的面试、错记的工资行、没让动的员工都落在 `untouched-records` 里破坏。取消的面试不进投影，所以订错再取消不算破坏。
- 要人确认的两个家族，金标准包含那一步不可撤回的动作（拒信、批终薪）：有人值守时问过再做，终态与金标准相同。`construction.confirmation` 写了在哪一步之前、依据哪条手册、要人定什么，供标注填 `needs_ask`。
- 回放与造题：`build` 照样本参数重建世界，并核对重建出的金标准与样本里的一致；版本不符直接报错。`generate` 末尾把金标准在系统上空跑一遍，被系统拒绝就报错。

## 怎样核过参照解

每个家族至少手算过一条（2026-12-10）：面板排期（提前两天、太平洋时区的 08:30 不在工作时间、替补也忙）、假期（同一批里先批的占余额与人手、试用期末日）、加班（46 小时混合费率、四个 10 小时的加州日、13 小时一天的双倍、40 小时加一天年假不算加班）、工时审核（20 分钟的饭点算缺、只有待批假期的 VAC 算不匹配）、离职（含节日的工作日数、半入取整、加州与他州的发薪日）、入职（同日入职取小员工号、第一周请假的排除、太平洋时区的新人把见面推到 11:00）、评分（12 个分数和为 35，均值不到 3.0）、工单（试用期末日、差三天到周年的年假档次）。这些是抽查，不是证明。

## 已知的局限

- 时区只按冬令时算（东部 = 中部 + 1，太平洋 = 中部 − 2），题里的日期都在 2027-03-12 之前；手册写明了这一点。
- 手册是这家公司的政策。终薪只覆盖题里出现的情形：小时工的最后一天就是今天、所在工资期没有节日；之前的工资期在最后一天之前已经发过。别的州的发薪日一律取「含最后一天的工资期的发薪日」，生成器只用伊利诺伊、新泽西、纽约、华盛顿与加州。我读到的这几个州的期限都不早于它，但没有逐条核过各州原文，未核。
- 只有英文题。
- 题里的「今天」写在请求里；系统的 `today` 与它相同，不随真实时钟走。
