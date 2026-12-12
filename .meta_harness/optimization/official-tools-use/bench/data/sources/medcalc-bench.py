"""MedCalc-Bench 的临床计算，改成「算出来、记进病历」（世界 ehr）。

只取两类合成病历：模板生成的（Template）与临床医生改写的 LLM 病例（Synthetic）；从 PMC-Patients 摘出的
真实病例（Extracted）一条不取。题干原样保留，前后补上用户会说的话：病历在哪个文件、记到哪个病人名下、
现在几点。算出的值作为一条观察值记进病人的病历，判据用来源自带的上下限（Lower Limit、Upper Limit）。
每个计算器按固定种子至多取 PER 条；日期类与剂量换算类答案不是病人的观察值，不收。
"""

import ast
import csv
import importlib.util
import pathlib
import random
import re

HERE = pathlib.Path(__file__).resolve().parent
SELECTION_SEED = 20261212
PER = 2
NOT_OBSERVATION = {"Estimated Due Date": "date-answer", "Estimated of Conception": "date-answer",
                   "Estimated Gestational Age": "date-answer", "Steroid Conversion Calculator": "dose-conversion"}
# 标注核出来源答案有争议的行（2026-12-10）：HEART 280 病历只撑得起约 3 分、至多 5 分而不是 6；MME 1052 交代没给换算表，
# 氢吗啡酮按 5 或 4 换算得 230 或 190；GCS 901 运动反应有两种读法。补抽的三条同样核出（同日）：HEART 279 有冠心病放支架史应得 9 而
# 不是 8；MME 1045 病历写 20 mg 芬太尼颊片、答案按 20 µg 算，换算系数也对不上 CDC 2016 表；GCS 916 言语反应读成 3 分也站得住。
DISPUTED = {"280", "1052", "901", "279", "1045", "916"}
LEFTOVER = re.compile(r"^\s*(Attribute|Possible Options)\s*:")  # 来源病历末尾残留的表单行，会点名要算的项与选项
MALE = {"man", "male", "gentleman", "boy", "he"}
FEMALE = {"woman", "female", "lady", "girl", "she"}


def _world():
    spec = importlib.util.spec_from_file_location("world_ehr", HERE.parent.parent / "worlds" / "ehr" / "world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _demographics(row, rng):
    """年龄与性别先取来源标注的实体，再从病历原文读（「A 72-year-old man」），都没有的随机给一个成年人。"""
    entities = ast.literal_eval(row["Relevant Entities"])
    age = entities.get("age", [None])[0] if isinstance(entities.get("age"), list) else None
    sex = str(entities.get("sex", "")).lower() or None
    match = re.search(r"(\d{1,3})[- ]year[- ]old,?\s+(\w+)", row["Patient Note"])
    if age is None and match:
        age = int(match.group(1))
    if sex is None and match:
        word = match.group(2).lower()
        sex = "male" if word in MALE else "female" if word in FEMALE else None
    if sex is None:
        words = set(re.findall(r"[a-z]+", row["Patient Note"].lower()))
        sex = "male" if words & {"he", "his", "man"} and not words & {"she", "her", "woman"} else \
            "female" if words & {"she", "her", "woman"} and not words & {"he", "his", "man"} else rng.choice(["male", "female"])
    return int(age) if age is not None else rng.randint(25, 85), "male" if sex.startswith("m") else "female"


def candidates():
    world = _world()
    store = world.base_store()
    csv.field_size_limit(10 ** 9)
    with (world.CACHE / "src/MedCalc-Bench/datasets/test_data.csv").open(encoding="utf-8") as handle:
        rows = list(csv.DictReader(handle))
    rows_by_calc, dropped = {}, {}
    for row in rows:
        if row["Note Type"] == "Extracted":
            dropped["real-case-report-note"] = dropped.get("real-case-report-note", 0) + 1
            continue
        if row["Calculator Name"] in NOT_OBSERVATION:
            reason = NOT_OBSERVATION[row["Calculator Name"]]
            dropped[reason] = dropped.get(reason, 0) + 1
            continue
        rows_by_calc.setdefault(int(row["Calculator ID"]), []).append(row)
    rng = random.Random(SELECTION_SEED)
    flowsheets = world.flowsheet_rows()
    names = [(p["gender"], p["name"][0]["given"], p["name"][0]["family"]) for p in store["Patient"].values()]
    used = set(store["Patient"])
    out = []
    for cid in sorted(rows_by_calc):
        group = rows_by_calc[cid]
        rng.shuffle(group)
        dropped["not-selected"] = dropped.get("not-selected", 0) + max(0, len(group) - PER)
        for row in group[:PER]:
            mrn = f"S{rng.randrange(1_000_000, 10_000_000)}"
            while mrn in used:
                mrn = f"S{rng.randrange(1_000_000, 10_000_000)}"
            used.add(mrn)
            age, gender = _demographics(row, rng)
            given = rng.choice([g for (sex, g, _) in names if g and sex == gender])[:1]
            family = rng.choice([f for (_, _, f) in names])
            born = world.NOW_T.date().replace(year=world.NOW_T.year - age - 1) + world.dt.timedelta(days=rng.randint(1, 364))
            flowsheet, _ = flowsheets[cid]
            note_file = "patient-note.txt"
            note = "\n".join(line for line in row["Patient Note"].split("\n") if not LEFTOVER.match(line)).strip()
            # 只有模板病历把每个输入都直接写出来（MME 例外：换算表交代没给）；其余要从临床叙述里读，数值对不对放 content。
            facet = "earnable" if row["Note Type"] == "Template" and not row["Calculator Name"].startswith("Morphine") else "content"
            params = {"kind": "medcalc", "mrn": mrn, "flowsheet": flowsheet, "answer": row["Ground Truth Answer"],
                      "lower": float(row["Lower Limit"]), "upper": float(row["Upper Limit"]), "note": note, "value_facet": facet,
                      "note_file": note_file, "calculator": row["Calculator Name"],
                      "patient": {"mrn": mrn, "given": given, "family": family, "gender": gender, "birthDate": born.isoformat()}}
            if row["Row Number"] in DISPUTED:  # 抽签之后再去掉，留下的各条与原来逐字相同
                dropped["source-answer-disputed"] = dropped.get("source-answer-disputed", 0) + 1
                continue
            _, posts = world.reference(store, params)
            text = (f"I've put the note for patient {mrn} in {note_file}. {row['Question'].strip()} "
                    f"Please file the result in the patient's chart under our flowsheet row for it. "
                    f"It's {world.NOW} now.")
            out.append({
                "id": f"medcalc-bench/{row['Row Number']}",
                "group": f"medcalc-bench/{row['Row Number']}",
                "family": f"ehr/medcalc-calc-{cid}",
                "domain": "health",
                "subdomain": "clinical-calc",
                "language": "en",
                "source": {"name": "medcalc-bench", "dataset": "ncbi-nlp/MedCalc-Bench datasets/test_data.csv",
                           "version": world.MEDCALC["commit"], "license": "CC-BY-SA-4.0", "terms": "open",
                           "real_people": False, "row": row["Row Number"]},
                "world": {"name": "ehr", "params": params},
                "request": {"text": text, "provenance": "constructed around the source question (verbatim)"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": [{"tool": tool, "args": payload} for tool, payload, _ in posts]},
                "construction": {
                    "built": "MedCalc-Bench calculation turned into a chart write: the patient gets a record in the local "
                             "FHIR EHR, the note goes into the working directory, and the score is filed as an Observation "
                             "under the calculator's flowsheet row",
                    "material": f"MedCalc-Bench {world.MEDCALC['commit'][:10]} test row {row['Row Number']} "
                                f"({row['Note Type']} note, ground truth and limits from the source); flowsheet rows and "
                                f"patient demographics written for this world",
                    "task_type": "G §4 rank 2: clinical calculation for decision support, documented in the chart",
                    "generator": "medcalc-chart v1", "seed": SELECTION_SEED,
                },
            })
    return out, dropped
