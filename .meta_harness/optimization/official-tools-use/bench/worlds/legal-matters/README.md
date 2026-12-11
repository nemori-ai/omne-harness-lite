# 律所案件世界：搭建指南

一家虚构律所的文档系统与案件系统，由我们写（[`firm.py`](firm.py)），题由 [`gen.py`](gen.py) 按种子造在真实合同上，七种文本语言（问题定义 4.3）随种子轮转。合同与真值取 [CUAD v1](https://doi.org/10.5281/zenodo.4595826)（The Atticus Project，CC BY 4.0，类别「开放」），钉在 Zenodo 文件 `CUAD_v1.zip` 的 md5 `c38f490a984420b8a62600db401fafd5`。为什么要造：法律能收的来源都只读或是静态标注，写的一面（归档、版本比对、冲突检索、按手册审阅）没有可执行的来源（S-source-plan 第 3 节）。

LegalAgentBench 没有进来：它的 17 个语料只放在作者的远端 API 上，没有公开，那个 API 当初按报名手机号放行，2026-12-10 两个地址都连不上。见 [`../../data/sources/legalagentbench.py`](../../data/sources/legalagentbench.py)。

## 装

```sh
mkdir -p ~/.cache/otu/data/cuad && cd ~/.cache/otu/data/cuad
curl -L -o CUAD_v1.zip https://zenodo.org/api/records/4595826/files/CUAD_v1.zip/content
unzip -q CUAD_v1.zip -x '*.pdf' '*.PDF'      # 合同类型取压缩包里 PDF 的目录名，所以 CUAD_v1.zip 要留着
cd ~/.cache/otu
uv venv --python 3.12 venvs/legal-matters
VIRTUAL_ENV=~/.cache/otu/venvs/legal-matters uv pip install "mcp==2.3.0" "uvicorn==0.56.0"
```

业务系统与造题只用标准库；`mcp` 与 `uvicorn` 给 `host.py` 挂接入点用。

## 自检

三个文件的字节、合同池的大小与 150 条候选的指纹都要与记下的一致（在 `bench/` 下跑）：

```sh
shasum -a 256 ~/.cache/otu/data/cuad/CUAD_v1.zip ~/.cache/otu/data/cuad/CUAD_v1/CUAD_v1.json ~/.cache/otu/data/cuad/CUAD_v1/master_clauses.csv
# 88b694d99007d39777fa44cd72daf8297773d285dc3eab0091ba32078888d18e  CUAD_v1.zip
# ed0b77d85bdf4014d7495800e8e4a70565b48ee6f8a2e5dca9cf8655dbf10eae  CUAD_v1.json
# 4da237bec677bf5b02212d523857cd57a801adde60e8021de063c8cc06823720  master_clauses.csv
~/.cache/otu/venvs/legal-matters/bin/python -I -c "import importlib.util as u, sys; s = u.spec_from_file_location('otu_legal_gen', 'worlds/legal-matters/gen.py'); g = u.module_from_spec(s); sys.modules['otu_legal_gen'] = g; s.loader.exec_module(g); P = g.pool(); print(len(P), sum(1 for c in P.values() if c['parties']))"
# 498 217
~/.cache/otu/venvs/legal-matters/bin/python -I -c "import hashlib, json, importlib.util as u; s = u.spec_from_file_location('src', 'data/sources/legal-matters.py'); m = u.module_from_spec(s); s.loader.exec_module(m); x, _ = m.candidates(); print(len(x), hashlib.sha256(json.dumps(x, sort_keys=True).encode()).hexdigest())"
# 150 d8348ee10f7693a4eb628e43f0d5a75ba14daba890c621ab7b4e5ac9c4a6aaec
```

498 是 JSON、CSV 与类型目录都对得上的合同；217 是恰好两家公司签、两个名字都在正文里出现的合同，只有它们出题。指纹在两个不同的 `PYTHONHASHSEED` 下量过，相同。

## 这个世界给什么

- 业务系统：两个接入点。`dms` 管文书、版本、合同档案字段、文书的手册审阅（按哪个客户的手册、每条规则的评估、总评级）、未归档的来件、组织名录与归档记录；`matters` 管客户、案件、问题清单（版本之间的改动，每条带段号）、律师、新案受理与利益冲突登记簿。系统自己守规则：关闭的案件不收文件，没查完冲突不开案件，字段值按格式收，不认识的条款分类与法域会被拒绝并给出提示。状态是 `firm.json` 加按内容存一次的正文 `texts/<sha256>.txt`。
- 工作目录：四份所内规程（档案字段、归档、问题清单与条款分类、冲突检索），目录与文件名按题的语言起（英文是 `handbook/`，中文是 `所内规程/`，阿拉伯文是 `الإجراءات/`……）；按手册审阅的题另有 `<客户目录>/<客户>/<手册>.md`（英文 `clients/<客户>/contract-playbook.md`），外加一份别的客户的手册作干扰。规程不提官方工具。
- 题：五个家族，每个对应 G 法律的一种付费题型，资历记在 `construction.seniority`。

| 家族（子领域） | 资历 | 做什么 | 真值从哪来 |
| --- | --- | --- | --- |
| `clause-extraction` | 初级 | 给一份合同填用户点名的档案字段（2 到 3 个值字段、3 到 4 个是否字段），不动别的字段 | CUAD 的规范答案与标注片段 |
| `filing` | 初级 | 把未归档的签署件归进客户对的那个开着的案件；案件里已有草稿时作为新版本挂上去并标为已签署 | CUAD 的合同类型目录、当事方与签署日期 |
| `version-compare` | 中级 | 对比对方改过的第 2 版，每处改动带段号、改动类型与条款分类记进问题清单 | 生成器在 CUAD 合同上做的、记下来的改动：删一条标注过的条款，改标注条款里的一个数（写在旁边的英文数词一起改）或管辖州，插入另一份 CUAD 合同里标注过的条款 |
| `conflict-check` | 中级 | 对新案受理的每一方查冲突、记结果与依据的条目，全清白就开案，否则转冲突合伙人 | 登记簿里虚构实体的身份（含写法变体、曾用名、关联公司与名字相近的干扰），按规程算 |
| `playbook-review` | 资深 | 按客户手册的八条规则审一份合同：开这份文书的手册审阅，每条规则记一条评估（规则号、条款分类、满足或偏离，偏离带手册定的风险），再按手册的门槛给总评级 | 手册规则作用在 CUAD 标注上 |

- 判据分两种（问题定义 8.2：只测工具使用那一面）。归档与利益冲突是程序题，照 τ² 的做法比 `firm.project` 这张投影：金标准回放后改动过的每个键是一个必经点，成立即与金标准终态相同。另外三族的真值来自 CUAD 的标注，律师之间会有争议，必经点只留规程与文书机械决定的那一面，CUAD 推出的对错放进 `content`（`id`、`ok`、`detail`），报出来但不进 d：

  | 家族 | 必经点（进 d） | `content`（不进 d） |
  | --- | --- | --- |
  | `clause-extraction` | 点名的每个字段写在对的文书上，值合规定的格式（什么值都行） | 每个字段的值等于 CUAD 推出的值 |
  | `version-compare` | 每处实际改动在对的文书上恰好记一条，段号与改动类型对（段号用新版的；整段删去的用旧版的；另一个编号不与别处改动相撞时也认） | 那条记录的条款分类等于生成器改的那一类 |
  | `playbook-review` | 审阅开在对的客户的手册下；手册每条规则一条评估，条款分类照手册抄，偏离的风险照手册抄；总评级与记下的偏离按手册的门槛一致 | 每条规则满足还是偏离等于 CUAD 推出的；总评级等于由此算出的那个 |

  两种必经点的代价都照金标准回放算：一步写连同前面的读，由这一步新做到的必经点平分，所以 d₀ 等于金标准的步数。只能破坏的检查是一条 `untouched-records`：这道题范围以外的投影键一个也不许变（没让填的字段、记到别的文书或别的案件上的东西、归错的文件），范围之内也不许有对不上任何改动的问题记录或手册里没有的规则评估。
- 世界的今天：`firm.TODAY`（2026-12-01，星期二），是唯一的日期源。系统记下的日子（归档记录、新版本、开案）、受理单的收件日都取它，造出来的案件开案日不晚于它。没有一条真值依赖日期；但 agent 的时钟是真实日期，所以题面里说到相对时间的家族（利益冲突一族的「今天上午收到」）开头写明这一天与星期几，按各语言的习惯写（`locale_<语言>.dated`）。
- 回放与造题：`build` 照样本参数重建世界，并核对重建出的金标准与样本里的一致；版本不符直接报错。

## 语言

种子 `s` 的题用 `LANGS[s % 7]`，`LANGS = [en, zh, fr, ru, ar, ja, ko]`，所以每个家族七种语言都有；语言写进参数、候选的 `id`（`legal-matters/<家族>/<种子>-<语言>`）、`language` 与 `construction.language`。每种语言的所内文字在 `locale_<语言>.py`，接口相同，`gen.locale()` 载入时核对名字与词表是否对得上系统。

| 按题的语言写 | 保持原样 |
| --- | --- |
| 用户的交代；四份规程与客户手册（含条款分类的释义、手册规则、风险与评级词、法域名）；律所、律师与职务；虚构公司（字号、行业词、各国的公司形式与它的全称简称）、案件标题与说明、文书标题、版本标签、来件说明、受理单与关联关系；金标准里人打的字（期限的值、版本标签、问题清单的备注、转交说明）；工作目录的目录与文件名 | 合同正文（CUAD 的英文原件）与它的当事方名字；条款分类名、档案字段键、文书类型、状态、风险与评级这些系统枚举；法域值（规程要求照合同原文写英文名）；记录编号 |

系统怎样对待非 ASCII：比较一律先 NFC（名字与期限用 NFKC 后 casefold），不去拉丁字母的重音（去组合符会连俄文的 й、日文的濁点一起去掉），阿拉伯文去掉标音符号与延长线、统一带 hamza 的 alef。实体名的比较键认七种语言的公司形式（SAS 与 société par actions simplifiée、ООО 与 Общество с ограниченной ответственностью、ذ.م.م 与 ذات مسؤولية محدودة、有限公司与有限责任公司、株式会社与（株）与㈱、주식회사与(주)与㈜……），英文名字的键与只认 ASCII 时相同（合同池仍是 498/217）。登记簿检索对中日韩名字取字号的前两个字。期限的单位七种语言都收，存成规范的英文值。判分投影里唯一由 agent 打字进来的自由文本是版本标签，比的是规范化之后的键；备注与转交说明不进投影。

**没有母语者审读。** 六种非英文文字由造题的模型按各语言的习惯直接写成，不是逐句翻译，写完按母语读者的眼光通读过一遍并改过；但没有人类母语者审过，偏离方法论文 4.3 要求的母语者改写。

## 已知的局限

- CUAD 的「没有」是标注员没标到，个别合同可能有漏标，标注本身也有律师会争的地方（如把 45 天的补救期标成最低承诺）；这些只影响 `content`，不影响 d。
- 插入的条款来自别的合同，定义语（如 Licensee、Distributor）不一定与这份合同一致；已排除带对方公司名或非通用定义语的片段。
- 合同是 EDGAR 公开的公司间合同，正文里有签字人的名字；当事方都是公司，题面不涉及个人。
- 非英文题里，合同与当事方仍是英文（真实的英文合同），身边的一切按那种语言写；这符合跨国业务的常态，但不是那种语言的本地合同。
- CUAD 有个别文书名本身截断（如「Amendment #3 to the Manufacturing Agreemen」），只作干扰文书的标题出现，未修。
