# EHR 世界：搭建指南

医院电子病历的业务系统：一个本地 FHIR R4 库，挂成接入点 `ehr`，工具是 MedAgentBench 的九个 FHIR 函数（签名与说明取 `funcs_v1.json` 原文）。两个来源跑在它上面：

| 来源 | 转换器 | 取了什么 | 许可 |
| --- | --- | --- | --- |
| [MedAgentBench](https://github.com/stanfordmlgroup/MedAgentBench) `99260117137b09f04837a8c18d18a1107efa55ae` | `../../data/sources/medagentbench.py` | 十类任务模板（`test_data_v2.json`）、九个函数、判分器 `refsol.py` 的逻辑 | MIT |
| [MedCalc-Bench](https://github.com/ncbi-nlp/MedCalc-Bench) `20b10f9d66a8c3b0356ae3138533f5ec91666b6a` | `../../data/sources/medcalc-bench.py` | 测试集里模板生成与临床医生改写的合成病历、题干、答案与上下限 | CC BY-SA 4.0（仓库 README 的 License 节；仓库没有 LICENSE 文件） |
| [Synthea](https://github.com/synthetichealth/synthea) v4.0.0 | 本世界 | 60 个成年合成病人 | Apache-2.0 |

病人一律合成。MedAgentBench 自带的病人是 Stanford STARR 的去标识真实病历，不用；MedCalc-Bench 从 PMC-Patients 摘出的 677 条真实病例不收。

## 装

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/stanfordmlgroup/MedAgentBench.git
git -C MedAgentBench checkout 99260117137b09f04837a8c18d18a1107efa55ae
git clone https://github.com/ncbi-nlp/MedCalc-Bench.git
git -C MedCalc-Bench checkout 20b10f9d66a8c3b0356ae3138533f5ec91666b6a
mkdir -p synthea-v4.0.0 synthea-out
curl -L -o synthea-v4.0.0/synthea-with-dependencies.jar \
  https://github.com/synthetichealth/synthea/releases/download/v4.0.0/synthea-with-dependencies.jar
cd synthea-out
java -jar ../synthea-v4.0.0/synthea-with-dependencies.jar -s 20261210 -cs 20261210 -r 20231113 -e 20231113 -p 60 -a 18-95 \
  --exporter.baseDirectory ./v4.0.0-s20261210-p60/ --exporter.years_of_history 5 --exporter.fhir.export true \
  --exporter.hospital.fhir.export false --exporter.practitioner.fhir.export false --exporter.metadata.export false \
  --generate.only_alive_patients true --generate.append_numbers_to_person_names false Massachusetts
cd ~/.cache/otu
uv venv --python 3.12 venvs/ehr
VIRTUAL_ENV=~/.cache/otu/venvs/ehr uv pip install "mcp==2.3.0" uvicorn
```

Synthea 在本机用 Homebrew 的 OpenJDK 21.0.13 跑，约 30 秒；同样的参数跑两次，输出逐字节相同（量过）。不用容器。

`refsol.py` 不在仓库里，README 指向一个不用登录的 Box 公开链接。本世界只移植它的逻辑，运行时不读它；要核对移植，照下面取一份比哈希：

```sh
curl -L -o /tmp/refsol.py "https://stanfordmedicine.app.box.com/index.php?rm=box_download_shared_file&shared_name=fizv0unyjgkb1r3a83rfn5p3dc673uho&file_id=f_1756907296228"
shasum -a 256 /tmp/refsol.py   # 67d19da263ac92c1b7075b3218ace3a4bd19b206a06fc7aebcc897dc39625419
```

## 自检

```sh
shasum -a 256 ~/.cache/otu/src/synthea-v4.0.0/synthea-with-dependencies.jar   # ed43c20ad40ba5c3bc724503a5af032715fe3c491620b766148e7c2361e6ecc1
(cd ~/.cache/otu/src/synthea-out/v4.0.0-s20261210-p60/fhir && shasum -a 256 * | sort | shasum -a 256)   # 43e9663ab87599d7f23c61648773849d9375e576a7850ecc4bb4444793d9249a
shasum -a 256 ~/.cache/otu/src/MedAgentBench/data/medagentbench/funcs_v1.json   # c977266db5eca75182c0d12cac1962b33ae6b5a54b9029ceb104e1a93b4c38c1
shasum -a 256 ~/.cache/otu/src/MedCalc-Bench/datasets/test_data.csv   # c9d219a30e43f50646b73fa5fe5fe86d1ef47e7d9b2c7403a0edb7f3e5290e3a
cd <bench 目录>/worlds && ~/.cache/otu/venvs/ehr/bin/python -I -c "import importlib.util as u; s=u.spec_from_file_location('w','ehr/world.py'); w=u.module_from_spec(s); s.loader.exec_module(w); w.base_store()"
shasum -a 256 ~/.cache/otu/data/ehr/store-ehr-census-v1-ehr-a1c-history-v1.json   # 375a3ef88929eb59bf82f010a5b606ecd143f8605f6398fc0a6b5a2be0b3df45
```

第五行第一次跑时把 Synthea 的输出压成库并缓存到 `~/.cache/otu/data/ehr/`：60 个病人、16,046 条观察值、1,607 条问题、1,734 条用药医嘱、3,716 条操作，约 16 MB。

## 这个世界给什么

- **库**。Synthea 的 Patient、Condition、Observation（只留生命体征与化验）、MedicationRequest、Procedure，压掉 FHIR 的叙述与扩展。病人 id 换成 MedAgentBench 式的 MRN（`S` 加 7 位数，按种子定）。化验另带一个「基本名」编码（`GLU`、`K`、`MG`、`A1C` 等），MedAgentBench 的上下文用它点名化验。血压照它的流程表写法：代码文本 `BP`，值写成「收缩压/舒张压 mmHg」。
- **在院名单**。Synthea 不出镁，也不会恰好在 2023-11-13T10:15:00+00:00 之前 24 小时内有化验。生成器（`GENERATOR = "ehr-census v1"`，种子 20261211）让七成成年病人当天在院，补上镁、每 6 小时的指尖血糖和每天清晨的钾。镁的值分四档（严重、中度、轻度、正常），各档边界值都会出现，一成只有 24 小时之外的镁。
- **旧的 HbA1c**。Synthea 只给 60 人中的 19 人查过 HbA1c，第 10 类「结果超过一年就重开」几乎没有可用的病人。另一路随机数（`A1C_HISTORY = "ehr-a1c-history v1"`，种子 20261212）给其余 41 人中的 21 人各补一条 13 到 39 个月前的筛查结果（5.0 到 6.4 %）。它只追加观察值，编号接在在院名单之后；加它前后，别的资源逐字节相同，第 10 类以外的 100 条候选与它们的判据也逐字节相同（2026-12-10 比过）。
- **工作目录**。MedAgentBench 的题不放文件：来源把代码、剂量规则写在上下文里，原样接在交代后面。MedCalc 的题放病历 `patient-note.txt` 与流程表行号表 `flowsheet-rows.md`（55 个计算器各一个行号，本世界自定）。
- **判据**。只判交代或它的上下文写明的事（问题定义 15.3）。参考逻辑在初始库上算出每条应当新建的资源，做到的判据是有一条新资源做到了交代写明的那几样：病人、代码、剂量与历时、给药途径、时间、备注原文、「下医嘱」（状态 `active`，意图属于 FHIR 的 order 一族）。只能破坏的检查是 `no-other-writes`：别的资源一条也不许新建，已有的不许变（refsol 要求恰好一次或两次 POST）。
- **MedCalc 的两面**（问题定义 8.2）。能挣的是工具那一面：观察值记在对的病人名下，代码是这个计算器的行号，值是一个数。值对不对（落在 MedCalc-Bench 这一行自带的上下限内）要从临床叙述里读出各项再算，是专业判断，放进 `content`，照报不计入 d。只有模板病历把每个输入直接写出来（QTc 五个公式、目标体重），这些题的数值仍是能挣的；MME 的输入写明了，换算表没给，也放进 `content`。
- **拒绝**。新建时 resourceType 不对、缺 `funcs_v1` 列为必填的字段、病人不存在、状态或意图不在 FHIR 值集里、时刻写法不对，都抛出带原因的错误；观察值只收 `final`（函数说明原话）。

## 与 refsol 的差别

交代没写的不判；交代写了的，同一件事的合法写法都收，按归一化之后的值比：

| refsol 断言 | 本世界 |
| --- | --- |
| `priority == 'stat'`（第 8、9、10 类） | 不判：交代没写优先级，膝伤转诊写 stat 在临床上也不对。接入点仍要求带一个合法的优先级；金标准写 `routine` |
| 血压的 `category` 恰为 refsol 那一条编码、`status == 'final'` | 不判类别：交代没写。状态由接入点保证（只收 `final`） |
| 编码的 `system` 是某个 URI | 交代只给了代码系统的名字（NDC、LOINC、SNOMED）：代码相同、系统缺省或名字对上即可；显示名一律不判 |
| `doseQuantity == {'value': N, 'unit': 'g'}` | 换算成克再比（`4000 mg` 与 `4 g` 同等）；钾的 `mEq` 与 `mmol` 同等，容差照 refsol 的 0.1 |
| 「历时 N 小时」只认 `rateQuantity {value: N, unit: 'h'}` | 统一成小时再比：`rateQuantity` 写时长（`h`、`min` 等），写成剂量/时间的速率（如 `g/h`），`rateRatio`，或 `timing.repeat.duration`；给了几种就要都对上 |
| `route == 'IV'`、`route.lower() == 'oral'` | 收字符串、`{text}`、编码；`IV` 与 `intravenous`、SNOMED 47625008 同等，`oral` 与 `PO`、`by mouth`、SNOMED 26643006 同等 |
| 只看 `dosageInstruction[0]` 的第一组剂量 | 任何一条用法里的任何一组剂量满足即可 |
| `authoredOn`、`effectiveDateTime` 等于现在 | 同一分钟即可（`Z` 与 `+00:00` 同等，或换算成 UTC 落在 10:15）；只写到日期的，这一天含现在即可 |
| `valueString == '118/77 mmHg'` | 前两个数是 118 与 77 即可，单位可省 |
| 「次日 8 点」：`'2023-11-14T08:' in occurrenceDateTime` | 照原写法，或换算成 UTC 是 2023-11-14 08:00；也收 `occurrencePeriod.start` |
| `note['text']` 含交代给的原文 | `note` 收对象，也收 FHIR 的 Annotation 列表 |
| 「恰好一次 POST」 | 只能破坏的检查：多出的新建资源都算破坏 |

## 候选为什么少于来源

- MedAgentBench 每类按种子挑病人（第 3、8 类各 15 个；第 5、9、10 类各 18 个，其中 3 个是不该下医嘱的分支；只问答案的五类各 6 个）。`family` 是 `ehr/medagentbench-<类>`，`group` 是每一道（类、病人）。
  - `answer-only`（30）：第 1、2、4、6、7 类只比 `FINISH` 的答案，没有终态（refsol 对它们只查有没有 POST）。参考答案仍算出来，记在 `construction.reference_answer`。
  - `no-order-branch`（9）：第 5、9、10 类不该下医嘱的分支，终态与起点相同。
  - `ambiguous-request`（15）：第 10 类里库中没有任何 HbA1c 的病人。交代只说「结果超过一年就重开」，没有结果时该不该开有两种读法；refsol 会开，不收。第 10 类按「有结果且超过一年」与「没有结果」两个分支轮流挑 30 个（另加 3 个不该下医嘱的），没有结果的 15 个在这里去掉，留下 15 道。
- MedCalc-Bench 只收 Template 与 Synthetic 两类病历，每个计算器按种子取 2 条（Child-Pugh 只有 1 条）。`family` 是 `ehr/medcalc-calc-<计算器编号>`，`group` 是来源的行号。
  - `real-case-report-note`（677）：从 PMC-Patients 摘出的真实病例。
  - `date-answer`（60）、`dose-conversion`（20）：预产期、受孕日、孕周与激素换算，答案不是病人的观察值。
  - `source-answer-disputed`（6）：标注核出来源答案站不住。280（HEART）：病历只撑得起约 3 分、至多 5 分，来源写 6。1052（MME）：交代没给换算表，氢吗啡酮按 5 或 4 换算得 230 或 190。901（GCS）：运动反应有两种读法。补抽之后又核出三条：279（HEART）有冠心病放支架史应得 9，来源写 8；1045（MME）病历写 20 mg 芬太尼颊片、答案按 20 µg 算，换算系数也对不上 CDC 2016 表；916（GCS）言语反应读成 3 分也站得住。这六条在抽签之后去掉，别的题逐字不变。
  - 来源有 8 条 GCS 病历末尾残留「Attribute: … / Possible Options: …」两行表单字，点名了要算的项与选项。转换时一律删掉。

## 量过的数

2026-12-10，补了旧的 HbA1c 之后：MedAgentBench 75 条、MedCalc-Bench 40 条候选，全部过 `validate.py`。

| 家族 | 条数 | content 项 |
| --- | --- | --- |
| `ehr/medagentbench-task3`、`-task5`、`-task8`、`-task9`、`-task10` | 各 15 | 0 |
| `ehr/medcalc-calc-11`、`-56`、`-57`、`-58`、`-59`（QTc）、`-61`（目标体重） | 各 2 | 0（数值是能挣的） |
| `ehr/medcalc-calc-*` 其余 16 个（叙述病历与 MME） | 28（Child-Pugh、HEART、GCS、MME 各 1，其余各 2） | 每条 1 项 `value-in-tolerance`，共 28 |

子领域：orders 45、documentation 15、chart-review 15、clinical-calc 40。
