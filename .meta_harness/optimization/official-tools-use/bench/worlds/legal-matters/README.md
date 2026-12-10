# 律所案件世界：搭建指南

一家虚构律所（Hartwell & Crane LLP）的文档系统与案件系统，由我们写（[`firm.py`](firm.py)），题由 [`gen.py`](gen.py) 按种子造在真实合同上。合同与真值取 [CUAD v1](https://doi.org/10.5281/zenodo.4595826)（The Atticus Project，CC BY 4.0，类别「开放」），钉在 Zenodo 文件 `CUAD_v1.zip` 的 md5 `c38f490a984420b8a62600db401fafd5`。为什么要造：法律能收的来源都只读或是静态标注，写的一面（归档、版本比对、冲突检索、按手册审阅）没有可执行的来源（S-source-plan 第 3 节）。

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
# 150 41fdb5d0bb4ab58f18910f938274996b4dcebe69d4baa977a986ede6bade26a8
```

498 是 JSON、CSV 与类型目录都对得上的合同；217 是恰好两家公司签、两个名字都在正文里出现的合同，只有它们出题。指纹在两个不同的 `PYTHONHASHSEED` 下量过，相同。

## 这个世界给什么

- 业务系统：两个接入点。`dms` 管文书、版本、合同档案字段、未归档的来件、组织名录与归档记录；`matters` 管客户、案件、问题清单、律师、新案受理与利益冲突登记簿。系统自己守规则：关闭的案件不收文件，没查完冲突不开案件，字段值按格式收，不认识的条款分类与法域会被拒绝并给出提示。状态是 `firm.json` 加按内容存一次的正文 `texts/<sha256>.txt`。
- 工作目录：`handbook/` 下四份所内规程（档案字段、归档、问题清单与条款分类、冲突检索）；按手册审阅的题另有 `clients/<客户>/contract-playbook.md`，外加一份别的客户的手册作干扰。规程不提官方工具。
- 题：五个家族，每个对应 G 法律的一种付费题型，资历记在 `construction.seniority`。

| 家族（子领域） | 资历 | 做什么 | 真值从哪来 |
| --- | --- | --- | --- |
| `clause-extraction` | 初级 | 给一份合同填用户点名的档案字段（2 到 3 个值字段、3 到 4 个是否字段），不动别的字段 | CUAD 的规范答案与标注片段 |
| `filing` | 初级 | 把未归档的签署件归进客户对的那个开着的案件；案件里已有草稿时作为新版本挂上去并标为已签署 | CUAD 的合同类型目录、当事方与签署日期 |
| `version-compare` | 中级 | 对比对方改过的第 2 版，每处改动按条款分类与改动类型记进问题清单 | 生成器在 CUAD 合同上做的、记下来的改动：删一条标注过的条款，改标注条款里的一个数或管辖州，插入另一份 CUAD 合同里标注过的条款 |
| `conflict-check` | 中级 | 对新案受理的每一方查冲突、记结果与依据的条目，全清白就开案，否则转冲突合伙人 | 登记簿里虚构实体的身份（含写法变体、曾用名、关联公司与名字相近的干扰），按规程算 |
| `playbook-review` | 资深 | 按客户手册的八条规则审一份合同，每条不满足的记一条偏离（规则号、条款、风险），再按手册的升级规则给总评级 | 手册规则作用在 CUAD 标注上 |

- 判据：照 τ² 的做法，比的是 `firm.project` 这张投影。金标准回放后改动过的每个键是一个必经点，成立即与金标准终态相同；一步写改了几个键就由这几个键平分这一步连同前面读动作的代价，所以 d₀ 等于金标准的步数。没被金标准改动的键一个也不许变：多记或记错类的问题、没让填的字段、归错的文件都在 `untouched-records` 里破坏。
- 回放与造题：`build` 照样本参数重建世界，并核对重建出的金标准与样本里的一致；版本不符直接报错。

## 已知的局限

- CUAD 的「没有」是标注员没标到，个别合同可能有漏标；按手册审阅与是否字段的真值随它。
- 插入的条款来自别的合同，定义语（如 Licensee、Distributor）不一定与这份合同一致；已排除带对方公司名或非通用定义语的片段。
- 合同是 EDGAR 公开的公司间合同，正文里有签字人的名字；当事方都是公司，题面不涉及个人。
- 只有英文题。
