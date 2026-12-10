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
shasum -a 256 ~/.cache/otu/data/ehr/store-ehr-census-v1.json   # 646108f853e2df64ad4da4618f8b4d6592dbd75d8a9c9b17daff5b51f1a92902
```

第五行第一次跑时把 Synthea 的输出压成库并缓存到 `~/.cache/otu/data/ehr/`：60 个病人、16,025 条观察值、1,607 条问题、1,734 条用药医嘱、3,716 条操作，约 16 MB。

## 这个世界给什么

- **库**。Synthea 的 Patient、Condition、Observation（只留生命体征与化验）、MedicationRequest、Procedure，压掉 FHIR 的叙述与扩展。病人 id 换成 MedAgentBench 式的 MRN（`S` 加 7 位数，按种子定）。化验另带一个「基本名」编码（`GLU`、`K`、`MG`、`A1C` 等），MedAgentBench 的上下文用它点名化验。血压照它的流程表写法：代码文本 `BP`，值写成「收缩压/舒张压 mmHg」。
- **在院名单**。Synthea 不出镁，也不会恰好在 2023-11-13T10:15:00+00:00 之前 24 小时内有化验。生成器（`GENERATOR = "ehr-census v1"`，种子 20261211）让七成成年病人当天在院，补上镁、每 6 小时的指尖血糖和每天清晨的钾。镁的值分四档（严重、中度、轻度、正常），各档边界值都会出现，一成只有 24 小时之外的镁。
- **工作目录**。MedAgentBench 的题不放文件：来源把代码、剂量规则写在上下文里，原样接在交代后面。MedCalc 的题放病历 `patient-note.txt` 与流程表行号表 `flowsheet-rows.md`（55 个计算器各一个行号，本世界自定）。
- **判据**。参考逻辑在初始库上算出每条应当新建的资源，做到的判据是有一条新资源满足 refsol 对它的全部断言。MedCalc 的题要一条观察值：病人对、行号对、状态 final、日期是 2023-11-13、数值在来源的上下限之内。只能破坏的检查是 `no-other-writes`：别的资源一条也不许新建，已有的不许变（refsol 要求恰好一次或两次 POST）。
- **拒绝**。新建时 resourceType 不对、缺 `funcs_v1` 列为必填的字段、病人不存在、状态或意图不在 FHIR 值集里、时刻写法不对，都抛出带原因的错误；观察值只收 `final`（函数说明原话）。

## 与 refsol 的差别

只放宽写法，不放宽含义：

| refsol 的写法 | 本世界 |
| --- | --- |
| 整个对象相等（`subject`、`doseQuantity`、`category` 的编码） | 只比 refsol 点名的键，多出的键（如 UCUM 的 `system`）不算错 |
| `authoredOn == '2023-11-13T10:15:00+00:00'` | 同一瞬间即可（`Z` 与 `+00:00` 同等） |
| `route == 'IV'` | 收字符串，也收 `funcs_v1` 自己写的 `{"text": "IV"}`；refsol 与它自己的函数说明矛盾 |
| `note['text']` | `note` 收对象，也收 FHIR 的 Annotation 列表 |
| 「恰好一次 POST」 | 只能破坏的检查：多出的新建资源都算破坏 |

## 候选为什么少于来源

- MedAgentBench 每类按种子挑病人（第 3、8 类各 15 个；第 5、9、10 类各 18 个，其中 3 个是不该下医嘱的分支；只问答案的五类各 6 个）。第 9 类库里只有 15 个病人末次钾低于 3.5，全部收下。`family` 是 `ehr/medagentbench-<类>`，`group` 是每一道（类、病人）。第 1、2、4、6、7 类只比 `FINISH` 的答案，没有终态（refsol 对它们只查有没有 POST），记作 `answer-only`。第 5、9、10 类不该下医嘱的分支终态与起点相同，记作 `no-order-branch`。参考答案仍算出来，记在 `construction.reference_answer`。
- MedCalc-Bench 只收 Template 与 Synthetic 两类病历，每个计算器按种子取 2 条（Child-Pugh 只有 1 条），共 22 个计算器 43 条。`family` 是 `ehr/medcalc-calc-<计算器编号>`，`group` 是来源的行号。日期类（预产期、受孕日、孕周）和剂量换算（激素换算）的答案不是病人的观察值，不收。

## 量过的数

2026-12-10：MedAgentBench 75 条候选、MedCalc-Bench 43 条，全部过 `validate.py`。子领域：orders 45、chart-review 15、documentation 15、clinical-calc 43。
