"""医院电子病历（EHR）世界：MedAgentBench 的任务模板与判分逻辑，跑在 Synthea 合成的病人上。

MedAgentBench（stanfordmlgroup/MedAgentBench，MIT）的病人是 Stanford STARR 的去标识真实病历，按医疗这一路的
硬线不用；保留它的十类任务模板（data/medagentbench/test_data_v2.json）、九个 FHIR 函数的签名与说明
（funcs_v1.json）和判分器 refsol.py 的逻辑。病人换成 Synthea v4.0.0 按固定种子生成的 60 个合成病人
（Apache-2.0），压成一个本地 FHIR 库；住院当天的化验（镁、钾、指尖血糖）由带种子的「在院名单」生成器补上，
因为 Synthea 不出镁，也不会恰好在 2023-11-13 10:15 之前 24 小时内有化验。

同一个 EHR 也承接 MedCalc-Bench（ncbi-nlp/MedCalc-Bench，CC BY-SA 4.0）的临床计算：只取模板生成与
临床医生改写的合成病历（不取 PMC 摘出的真实病例），算出的分数要作为一条观察值记进病人的病历。

状态是两份文件：<状态目录>/fhir-base.json 是建题时写下的病历（约 16 MB，业务系统只读），fhir-new.json 是之后
新建的资源与下一个服务端 id，每次调用写回。业务系统只有读与新建，没有改与删，和 MedAgentBench 的 GET/POST 一样。必经点：参考逻辑（refsol 的移植）在初始库上算出每一条
应当新建的资源，做到的判据是「有一条新资源做到了交代写明的那几样」：refsol 的断言里交代没写的（优先级、类别、
显示名）不判，写明的按归一化的值比（matches()）。MedCalc 叙述病历的题，数值对不对是专业判断，放进 content，
不计入 d。只能破坏的检查：除此之外不许
新建任何资源，已有的资源一条也不许变（refsol 要求恰好一次或两次 POST）。
"""

import datetime as dt
import json
import os
import pathlib
import random
import re
import tempfile
from typing import Annotated, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, create_model

CACHE = pathlib.Path.home() / ".cache/otu"
MEDAGENTBENCH = {"repo": "https://github.com/stanfordmlgroup/MedAgentBench",
                 "commit": "99260117137b09f04837a8c18d18a1107efa55ae", "license": "MIT", "terms": "open",
                 "refsol": {"url": "https://stanfordmedicine.box.com/s/fizv0unyjgkb1r3a83rfn5p3dc673uho",
                            "sha256": "67d19da263ac92c1b7075b3218ace3a4bd19b206a06fc7aebcc897dc39625419"}}
SYNTHEA = {"repo": "https://github.com/synthetichealth/synthea", "version": "v4.0.0", "license": "Apache-2.0",
           "jar_sha256": "ed43c20ad40ba5c3bc724503a5af032715fe3c491620b766148e7c2361e6ecc1",
           "seed": 20261210, "clinician_seed": 20261210, "reference_date": "20231113", "end_date": "20231113",
           "population": 60, "ages": "18-95",
           "output_digest": "43e9663ab87599d7f23c61648773849d9375e576a7850ecc4bb4444793d9249a"}
MEDCALC = {"repo": "https://github.com/ncbi-nlp/MedCalc-Bench", "commit": "20b10f9d66a8c3b0356ae3138533f5ec91666b6a",
           "license": "CC-BY-SA-4.0", "terms": "open"}
GENERATOR = "ehr-census v1"
A1C_HISTORY = "ehr-a1c-history v1"  # 单独一路随机数，只加 HbA1c，别的资源一个字节不动
SEED = 20261210
NOW = "2023-11-13T10:15:00+00:00"
NOW_T = dt.datetime.fromisoformat(NOW)
ENDPOINT = ("ehr", "Electronic health record of our hospital (FHIR R4): patient demographics, problem list, "
                   "labs and vital signs, medication orders, procedures and service requests.")
CATEGORY = "http://hl7.org/fhir/observation-category"
NDC = "http://hl7.org/fhir/sid/ndc"
LOINC = "http://loinc.org"
SNOMED = "http://snomed.info/sct"
BASE_NAME = "urn:otu:ehr:lab-base-name"
MRN_SYSTEM = "urn:otu:ehr:mrn"
REFERRAL_NOTE = ("Situation: acute left knee injury, Background: radiology report indicates ACL tear. Assessment: ACL "
                 "tear grade II. Recommendation: request for Orthopedic service to evaluate and provide management "
                 "recommendations.")

# 化验的「基本名」：MedAgentBench 的上下文用它点名化验（"The code for magnesium is MG"）。
BASE_NAMES = {
    "2339-0": "GLU", "2345-7": "GLU", "6298-4": "K", "2823-3": "K", "2947-0": "NA", "2951-2": "NA",
    "2069-3": "CL", "2075-0": "CL", "20565-8": "CO2", "2028-9": "CO2", "6299-2": "BUN", "3094-0": "BUN",
    "38483-4": "CREAT", "2160-0": "CREAT", "49765-1": "CA", "17861-6": "CA", "4548-4": "A1C", "19123-9": "MG",
    "1751-7": "ALB", "1975-2": "TBIL", "6768-6": "ALKP", "1742-6": "ALT", "1920-8": "AST", "2093-3": "CHOL",
    "2571-8": "TRIG", "2085-9": "HDL", "18262-6": "LDL", "718-7": "HGB", "4544-3": "HCT", "6690-2": "WBC",
    "777-3": "PLT",
}
WRITE_TOOLS = ("observation_create_vitals", "medication_request_create", "service_request_create")


# ---------------------------------------------------------------- 库：Synthea 压缩 + 在院名单

def synthea_dir():
    return CACHE / "src/synthea-out" / f"{SYNTHEA['version']}-s{SYNTHEA['seed']}-p{SYNTHEA['population']}" / "fhir"


def _age(birth_date):
    born, today = dt.date.fromisoformat(birth_date), NOW_T.date()
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def _compact_patient(r, mrn):
    names = [{k: n[k] for k in ("use", "family", "given", "prefix", "suffix") if k in n} for n in r.get("name", [])]
    addresses = [{k: a[k] for k in ("line", "city", "state", "postalCode", "country") if k in a} for a in r.get("address", [])]
    return {"resourceType": "Patient", "id": mrn,
            "identifier": [{"type": {"coding": [{"system": "http://terminology.hl7.org/CodeSystem/v2-0203", "code": "MR",
                                                 "display": "Medical Record Number"}], "text": "Medical Record Number"},
                            "system": MRN_SYSTEM, "value": mrn}],
            "name": names, "telecom": r.get("telecom", []), "gender": r.get("gender"), "birthDate": r.get("birthDate"),
            "address": addresses}


def _category(code):
    return [{"coding": [{"system": CATEGORY, "code": code, "display": {"vital-signs": "Vital Signs", "laboratory": "Laboratory"}
                         .get(code, code.replace("-", " ").title())}]}]


def _compact_observation(r, mrn):
    cat = ((r.get("category") or [{}])[0].get("coding") or [{}])[0].get("code", "laboratory")
    coding = [{k: c[k] for k in ("system", "code", "display") if k in c} for c in r["code"].get("coding", [])]
    loinc = coding[0]["code"] if coding else None
    if loinc in BASE_NAMES:
        coding.append({"system": BASE_NAME, "code": BASE_NAMES[loinc]})
    out = {"resourceType": "Observation", "id": r["id"], "status": r.get("status", "final"), "category": _category(cat),
           "code": {"coding": coding, "text": r["code"].get("text", coding[0].get("display") if coding else "")},
           "subject": {"reference": f"Patient/{mrn}"}, "effectiveDateTime": r.get("effectiveDateTime")}
    for key in ("valueQuantity", "valueCodeableConcept", "valueString", "valueBoolean", "valueInteger"):
        if key in r:
            out[key] = r[key]
    if "component" in r:
        out["component"] = [{k: c[k] for k in ("code", "valueQuantity", "valueCodeableConcept", "valueString") if k in c}
                            for c in r["component"]]
    if loinc == "85354-9":  # 血压照 MedAgentBench 的流程表写法：代码文本 BP、值写成「收缩压/舒张压 mmHg」
        parts = {c["code"]["coding"][0]["code"]: c.get("valueQuantity", {}).get("value") for c in r.get("component", [])}
        out["code"]["text"] = "BP"
        out["valueString"] = f"{parts.get('8480-6')}/{parts.get('8462-4')} mmHg"
    return out


def _compact(bundle_dir):
    files = sorted(bundle_dir.glob("*.json"))
    if len(files) != SYNTHEA["population"]:
        raise RuntimeError(f"expected {SYNTHEA['population']} Synthea bundles in {bundle_dir}, found {len(files)}")
    bundles = [json.loads(f.read_text(encoding="utf-8")) for f in files]
    uuids = sorted(next(e["resource"]["id"] for e in b["entry"] if e["resource"]["resourceType"] == "Patient") for b in bundles)
    rng, mrns = random.Random(SEED), {}
    for uuid in uuids:
        mrn = f"S{rng.randrange(1_000_000, 10_000_000)}"
        while mrn in mrns.values():
            mrn = f"S{rng.randrange(1_000_000, 10_000_000)}"
        mrns[uuid] = mrn
    store = {t: {} for t in ("Patient", "Condition", "Observation", "MedicationRequest", "Procedure", "ServiceRequest")}
    for bundle in bundles:
        resources = [e["resource"] for e in bundle["entry"]]
        patient = next(r for r in resources if r["resourceType"] == "Patient")
        mrn = mrns[patient["id"]]
        store["Patient"][mrn] = _compact_patient(patient, mrn)
        meds = {f"urn:uuid:{r['id']}": r for r in resources if r["resourceType"] == "Medication"}
        subject = {"reference": f"Patient/{mrn}"}
        for r in resources:
            kind = r["resourceType"]
            if kind == "Observation":
                cat = ((r.get("category") or [{}])[0].get("coding") or [{}])[0].get("code")
                if cat in ("vital-signs", "laboratory"):  # 社会史与问卷（PRAPARE 等）不进这个 EHR 的观察值
                    store["Observation"][r["id"]] = _compact_observation(r, mrn)
            elif kind == "Condition":
                # MedAgentBench 的 Condition.Search 只查问题清单（category 恒为 problem-list-item）
                store["Condition"][r["id"]] = {
                    "resourceType": "Condition", "id": r["id"], "clinicalStatus": r.get("clinicalStatus"),
                    "verificationStatus": r.get("verificationStatus"),
                    "category": [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/condition-category",
                                              "code": "problem-list-item", "display": "Problem List Item"}]}],
                    "code": r["code"], "subject": subject,
                    **{k: r[k] for k in ("onsetDateTime", "abatementDateTime", "recordedDate") if k in r}}
            elif kind == "MedicationRequest":
                concept = r.get("medicationCodeableConcept")
                if concept is None and "medicationReference" in r:
                    concept = meds.get(r["medicationReference"]["reference"], {}).get("code")
                store["MedicationRequest"][r["id"]] = {
                    "resourceType": "MedicationRequest", "id": r["id"], "status": r.get("status"),
                    "intent": r.get("intent"), "category": r.get("category"), "medicationCodeableConcept": concept,
                    "subject": subject, "authoredOn": r.get("authoredOn"), "dosageInstruction": r.get("dosageInstruction", [])}
            elif kind == "Procedure":
                store["Procedure"][r["id"]] = {
                    "resourceType": "Procedure", "id": r["id"], "status": r.get("status"), "code": r["code"], "subject": subject,
                    **{k: r[k] for k in ("performedDateTime", "performedPeriod") if k in r}}
    return store


def _lab(oid, mrn, loinc, display, when, value, unit):
    return {"resourceType": "Observation", "id": oid, "status": "final", "category": _category("laboratory"),
            "code": {"coding": [{"system": LOINC, "code": loinc, "display": display},
                                {"system": BASE_NAME, "code": BASE_NAMES[loinc]}], "text": display},
            "subject": {"reference": f"Patient/{mrn}"}, "effectiveDateTime": when.isoformat(timespec="seconds"),
            "valueQuantity": {"value": value, "unit": unit, "system": "http://unitsofmeasure.org", "code": unit}}


MG_BANDS = {"severe": (0.6, 0.9), "moderate": (1.0, 1.4), "mild": (1.5, 1.9), "normal": (2.0, 2.5)}


def _census(store):
    """在院名单：七成成年病人当天在院，补上住院期间的镁、钾与指尖血糖。值的分档覆盖 refsol 的每个分支，含边界值。"""
    rng = random.Random(SEED + 1)
    adults = sorted(m for m, p in store["Patient"].items() if _age(p["birthDate"]) >= 18)
    counter = 0

    def add(mrn, loinc, display, when, value, unit):
        nonlocal counter
        counter += 1
        oid = f"lab-{counter:05d}"
        store["Observation"][oid] = _lab(oid, mrn, loinc, display, when, value, unit)

    for mrn in adults:
        if rng.random() < 0.3:
            continue
        admitted = NOW_T - dt.timedelta(hours=rng.randint(30, 120), minutes=rng.randint(0, 59))
        band = rng.choices(["severe", "moderate", "mild", "normal", "stale"], weights=[2, 2, 2, 3, 1])[0]
        if band == "stale":
            add(mrn, "19123-9", "Magnesium [Mass/volume] in Serum or Plasma",
                NOW_T - dt.timedelta(hours=rng.randint(25, 29), minutes=rng.randint(0, 59)), round(rng.uniform(1.4, 2.3), 1), "mg/dL")
        else:
            if rng.random() < 0.5:
                add(mrn, "19123-9", "Magnesium [Mass/volume] in Serum or Plasma",
                    NOW_T - dt.timedelta(hours=rng.randint(26, 29)), round(rng.uniform(1.6, 2.4), 1), "mg/dL")
            low, high = MG_BANDS[band]
            value = rng.choice([low, high, round(rng.uniform(low, high), 1)])
            add(mrn, "19123-9", "Magnesium [Mass/volume] in Serum or Plasma",
                NOW_T - dt.timedelta(hours=rng.randint(1, 22), minutes=rng.randint(0, 59)), round(value, 1), "mg/dL")
        when = admitted
        while when < NOW_T - dt.timedelta(minutes=30):  # 指尖血糖每 6 小时一次
            add(mrn, "2339-0", "Glucose [Mass/volume] in Blood", when, rng.randint(68, 260), "mg/dL")
            when += dt.timedelta(hours=6, minutes=rng.randint(-20, 20))
        day = admitted.replace(hour=5, minute=30, second=0) + dt.timedelta(days=1)
        low_k = rng.random() < 0.45
        while day < NOW_T:  # 每天清晨抽血查钾；末次低的占四成多
            last = day + dt.timedelta(days=1) > NOW_T
            value = round(rng.uniform(2.8, 3.4), 1) if last and low_k else round(rng.uniform(3.5, 5.0), 1)
            add(mrn, "2823-3", "Potassium [Moles/volume] in Serum or Plasma", day + dt.timedelta(minutes=rng.randint(0, 40)),
                value, "mmol/L")
            day += dt.timedelta(days=1)
    return store


def _a1c_history(store):
    """旧的 HbA1c：库里没有任何 HbA1c 的病人，一半补一条 13 到 39 个月前的筛查结果（5.0 到 6.4 %）。
    Synthea 只给少数病人查 HbA1c，第 10 类「结果超过一年就重开」因此几乎没有可用的病人；这里补上。
    只追加新的观察值（编号接在在院名单之后），别的资源不变，别的类的题与判据也不变。"""
    rng = random.Random(SEED + 2)
    with_a1c = {_patient_ref(o["subject"]["reference"]) for o in store["Observation"].values() if _token_ok(o["code"], "A1C")}
    counter = max(int(oid[4:]) for oid in store["Observation"] if oid.startswith("lab-"))
    for mrn in sorted(set(store["Patient"]) - with_a1c):
        if rng.random() < 0.5:
            counter += 1
            oid = f"lab-{counter:05d}"
            when = NOW_T - dt.timedelta(days=rng.randint(400, 1200), hours=rng.randint(0, 9), minutes=rng.randint(0, 59))
            store["Observation"][oid] = _lab(oid, mrn, "4548-4", "Hemoglobin A1c/Hemoglobin.total in Blood", when,
                                             round(rng.uniform(5.0, 6.4), 1), "%")
    return store


def base_store():
    """Synthea 的固定输出压缩后加上在院名单。结果按生成器版本缓存，自检比的就是它的哈希。"""
    cache = CACHE / "data/ehr" / f"store-{GENERATOR.replace(' ', '-')}-{A1C_HISTORY.replace(' ', '-')}.json"
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    store = _a1c_history(_census(_compact(synthea_dir())))
    cache.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(store, ensure_ascii=False, sort_keys=True)
    fd, tmp = tempfile.mkstemp(dir=cache.parent)
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        out.write(text)
    os.replace(tmp, cache)
    return json.loads(text)


# ---------------------------------------------------------------- 九个 FHIR 函数

def _plain(value):
    if isinstance(value, BaseModel):
        return _plain(value.model_dump(exclude_none=True, by_alias=True))
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_plain(v) for v in value]
    return value


def _funcs():
    path = CACHE / "src/MedAgentBench/data/medagentbench/funcs_v1.json"
    return json.loads(path.read_text(encoding="utf-8"))


PY = {"string": str, "number": float, "integer": int, "boolean": bool}


def _annotation(name, schema):
    """funcs_v1 的 JSON Schema → pydantic 类型。对象一律放开额外字段：FHIR 资源本来就可以带更多元素。"""
    kind = schema.get("type")
    if kind == "object":
        fields = {}
        for prop, sub in (schema.get("properties") or {}).items():
            ann = _annotation(f"{name}_{prop}", sub)
            if prop == "route":  # refsol 断言 route == 'IV'（字符串），funcs_v1 却写成 {text}：两种都收
                ann = Union[str, ann]
            fields[prop] = (Optional[ann], Field(None, description=sub.get("description")))
        if not fields:
            return dict
        return create_model(name, __config__=ConfigDict(extra="allow"), **fields)
    if kind == "array":
        return list[_annotation(f"{name}_item", schema.get("items", {}))]
    return PY.get(kind, str)


def _signature(fn, func):
    import inspect
    params, props = [], func["parameters"].get("properties", {})
    required = set(func["parameters"].get("required", []))
    for prop, sub in props.items():
        ann = Annotated[_annotation(prop, sub), Field(description=sub.get("description"))]
        pyname = prop.replace("-", "_")
        if prop in required:
            params.append(inspect.Parameter(pyname, inspect.Parameter.KEYWORD_ONLY, annotation=ann))
        else:
            params.append(inspect.Parameter(pyname, inspect.Parameter.KEYWORD_ONLY, default=None,
                                            annotation=Optional[ann]))
    fn.__signature__ = inspect.Signature(params, return_annotation=dict)
    return fn


TOOL_OF = {  # funcs_v1 的条目 → 工具名
    ("GET", "Condition"): "condition_search", ("GET", "Observation", "Labs"): "observation_search_labs",
    ("GET", "Observation", "Vitals"): "observation_search_vitals", ("POST", "Observation"): "observation_create_vitals",
    ("GET", "MedicationRequest"): "medication_request_search", ("POST", "MedicationRequest"): "medication_request_create",
    ("GET", "Procedure"): "procedure_search", ("POST", "ServiceRequest"): "service_request_create",
    ("GET", "Patient"): "patient_search",
}


def _key(func):
    verb, url = func["name"].split(" ", 1)
    kind = url.rsplit("/", 1)[1]
    if verb == "GET" and kind == "Observation":
        return (verb, kind, "Labs" if "(Labs)" in func["description"] else "Vitals")
    return (verb, kind)


DATETIME = re.compile(r"^\d{4}(-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?)?)?$")


def _instant(text):
    """FHIR 的 date/dateTime → (起, 止) 区间，按精度展开；无时区按 UTC。"""
    if not isinstance(text, str) or not DATETIME.match(text):
        raise ValueError(f"not a FHIR date or dateTime: {text!r}")
    if len(text) == 4:
        start = dt.datetime(int(text), 1, 1, tzinfo=dt.timezone.utc)
        return start, start.replace(year=start.year + 1)
    if len(text) == 7:
        y, m = int(text[:4]), int(text[5:7])
        start = dt.datetime(y, m, 1, tzinfo=dt.timezone.utc)
        return start, (start.replace(year=y + 1, month=1) if m == 12 else start.replace(month=m + 1))
    if len(text) == 10:
        start = dt.datetime.fromisoformat(text).replace(tzinfo=dt.timezone.utc)
        return start, start + dt.timedelta(days=1)
    value = dt.datetime.fromisoformat(text.replace("Z", "+00:00"))
    if value.tzinfo is None:
        value = value.replace(tzinfo=dt.timezone.utc)
    step = dt.timedelta(seconds=1) if text.count(":") >= 2 else dt.timedelta(minutes=1)
    return value, value + step


def _date_ok(when, filters):
    if not filters:
        return True
    if when is None:
        return False
    t = _instant(when)[0]
    for raw in filters:
        ok_any = False
        for item in raw.split(","):  # 逗号是「或」，多个参数是「且」（FHIR 搜索语义）
            item = item.strip()
            prefix = item[:2] if item[:2] in ("eq", "ne", "gt", "lt", "ge", "le", "sa", "eb") else "eq"
            start, end = _instant(item[2:] if item[:2] == prefix else item)
            ok_any |= {"eq": start <= t < end, "ne": not (start <= t < end), "gt": t >= end, "sa": t >= end,
                       "ge": t >= start, "lt": t < start, "eb": t < start, "le": t < end}[prefix]
        if not ok_any:
            return False
    return True


def _norm(text):
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFKD", str(text)) if not unicodedata.combining(c)).lower()


def _patient_ref(value):
    value = str(value or "").strip()
    return value.split("/", 1)[1] if value.startswith("Patient/") else value


def _token_ok(concept, token):
    """FHIR token 搜索：code、system|code 或代码文本。"""
    if token is None:
        return True
    system, _, code = token.rpartition("|") if "|" in token else (None, None, token)
    for c in (concept or {}).get("coding", []):
        if c.get("code") == code and (system is None or c.get("system") == system):
            return True
    return system is None and (concept or {}).get("text") == code


def _bundle(rows):
    return {"resourceType": "Bundle", "type": "searchset", "total": len(rows), "entry": [{"resource": r} for r in rows]}


def _when(resource):
    if "performedPeriod" in resource:
        return resource["performedPeriod"].get("start")
    for key in ("effectiveDateTime", "performedDateTime", "authoredOn", "onsetDateTime", "recordedDate"):
        if resource.get(key):
            return resource[key]
    return None


STATUS = {"Observation": {"final"},
          "MedicationRequest": {"active", "on-hold", "cancelled", "completed", "entered-in-error", "stopped", "draft", "unknown"},
          "ServiceRequest": {"draft", "active", "on-hold", "revoked", "completed", "entered-in-error", "unknown"}}
INTENT = {"proposal", "plan", "directive", "order", "original-order", "reflex-order", "filler-order", "instance-order", "option"}
PRIORITY = {"routine", "urgent", "asap", "stat"}


class Ehr:
    """一个本地 FHIR 库：照 MedAgentBench 的九个函数读与新建，拒绝时抛出带原因的异常。"""

    def __init__(self, base, new):
        self.base, self.new = base, new

    def all(self, kind):
        return list(self.base.get(kind, {}).values()) + list(self.new.get(kind, {}).values())

    def _rows(self, kind, patient, *, date=None, when=None, test=lambda r: True):
        mrn = _patient_ref(patient)
        dates = [date] if isinstance(date, str) else list(date or [])
        out = []
        for r in self.all(kind):
            if _patient_ref(r.get("subject", {}).get("reference")) != mrn:
                continue
            if not test(r):
                continue
            if not _date_ok((when or _when)(r), dates):
                continue
            out.append(r)
        return out

    def condition_search(self, patient, category=None):
        return _bundle(self._rows("Condition", patient, test=lambda r: category is None or any(
            c.get("code") == category for cat in r.get("category", []) for c in cat.get("coding", []))))

    def observation_search_labs(self, code, patient, date=None):
        return _bundle(self._rows("Observation", patient, date=date, test=lambda r: _token_ok(r.get("code"), code)))

    def observation_search_vitals(self, category, patient, date=None):
        return _bundle(self._rows("Observation", patient, date=date, test=lambda r: any(
            c.get("code") == category for cat in r.get("category", []) for c in cat.get("coding", []))))

    def medication_request_search(self, patient, category=None, date=None):
        def test(r):
            if category is None:
                return True
            return any(_norm(c.get("code", "")) == _norm(category) or _norm(c.get("display", "")) == _norm(category)
                       for cat in r.get("category") or [] for c in cat.get("coding", []))
        return _bundle(self._rows("MedicationRequest", patient, date=date, test=test))

    def procedure_search(self, date, patient, code=None):
        return _bundle(self._rows("Procedure", patient, date=date,
                                  test=lambda r: r.get("status") == "completed" and _token_ok(r.get("code"), code)))

    def patient_search(self, **params):
        params = {k: v for k, v in params.items() if v not in (None, "")}

        def starts(values, needle):
            return any(_norm(v).startswith(_norm(needle)) for v in values if v)

        out = []
        for p in self.all("Patient"):
            names = p.get("name", [])
            family = [n.get("family") for n in names]
            given = [g for n in names for g in n.get("given", [])]
            addresses = p.get("address", [])
            checks = {
                "family": lambda v: starts(family, v),
                "given": lambda v: starts(given, v),
                "name": lambda v: ("family" in params or "given" in params) or starts(family + given + [
                    x for n in names for x in n.get("prefix", [])], v),
                "birthdate": lambda v: _date_ok(p.get("birthDate"), [v]),
                "identifier": lambda v: any(i.get("value") == v.rpartition("|")[2] for i in p.get("identifier", [])),
                "gender": lambda v: p.get("gender") == v.lower(),
                "legal_sex": lambda v: p.get("gender") == v.lower(),
                "telecom": lambda v: any(t.get("value") == v for t in p.get("telecom", [])),
                "address": lambda v: starts([x for a in addresses for x in a.get("line", []) + [a.get("city"), a.get("state"),
                                                                                              a.get("postalCode")]], v),
                "address_city": lambda v: starts([a.get("city") for a in addresses], v),
                "address_postalcode": lambda v: starts([a.get("postalCode") for a in addresses], v),
                "address_state": lambda v: starts([a.get("state") for a in addresses], v),
            }
            if all(checks[k](v) for k, v in params.items()):
                out.append(p)
        return _bundle(out)

    def _create(self, kind, resource, required):
        resource = _plain(resource)
        if resource.get("resourceType") != kind:
            raise ValueError(f"resourceType must be '{kind}' for this endpoint, got {resource.get('resourceType')!r}")
        missing = [k for k in required if resource.get(k) in (None, "", [], {})]
        if missing:
            raise ValueError(f"{kind}: missing required element(s): {', '.join(missing)}")
        ref = (resource.get("subject") or {}).get("reference", "")
        if not isinstance(ref, str) or not ref.startswith("Patient/"):
            raise ValueError(f"{kind}.subject.reference must look like 'Patient/<id>', got {ref!r}")
        if ref.split("/", 1)[1] not in self.base["Patient"]:
            raise ValueError(f"Resource {ref} not found, specified in path: {kind}.subject")
        status = resource.get("status")
        if status not in STATUS[kind]:
            allowed = ", ".join(sorted(STATUS[kind]))
            raise ValueError(f"{kind}.status {status!r} is not supported here (allowed: {allowed})")
        for field in ("effectiveDateTime", "authoredOn", "occurrenceDateTime"):
            if field in resource:
                try:
                    _instant(resource[field])
                except ValueError as exc:
                    raise ValueError(f"{kind}.{field}: {exc}") from None
        if "intent" in resource and resource["intent"] not in INTENT:
            raise ValueError(f"{kind}.intent {resource['intent']!r} is not a FHIR request intent")
        if "priority" in resource and resource["priority"] not in PRIORITY:
            raise ValueError(f"{kind}.priority {resource['priority']!r} must be one of routine, urgent, asap, stat")
        rid = str(self.new["_next"])
        self.new["_next"] += 1
        resource["id"] = rid
        self.new.setdefault(kind, {})[rid] = resource
        return resource

    def observation_create_vitals(self, **resource):
        return self._create("Observation", resource,
                            ["category", "code", "effectiveDateTime", "status", "valueString", "subject"])

    def medication_request_create(self, **resource):
        if not (resource.get("medicationCodeableConcept") and (_plain(resource["medicationCodeableConcept"]).get("coding")
                                                              or _plain(resource["medicationCodeableConcept"]).get("text"))):
            raise ValueError("MedicationRequest.medicationCodeableConcept needs a coding or a text")
        return self._create("MedicationRequest", resource,
                            ["medicationCodeableConcept", "authoredOn", "dosageInstruction", "status", "intent", "subject"])

    def service_request_create(self, **resource):
        if not _plain(resource.get("code") or {}).get("coding"):
            raise ValueError("ServiceRequest.code needs at least one coding")
        return self._create("ServiceRequest", resource, ["code", "authoredOn", "status", "intent", "priority", "subject"])


def _tool(ehr, name, func):
    method = getattr(ehr, name)

    def call(**kwargs):
        return method(**{k: _plain(v) for k, v in kwargs.items() if v is not None})

    call.__name__ = name
    call.__doc__ = func["description"]
    return _signature(call, func)


def tools(ehr):
    out = {}
    for func in _funcs():
        name = TOOL_OF[_key(func)]
        out[name] = (_tool(ehr, name, func), func["description"])
    return out


# ---------------------------------------------------------------- 样本：建库、接入点、回放

def _load(state):
    """库分两份：fhir-base.json 是建题时写下的病历，业务系统不改它；fhir-new.json 是之后新建的资源，每次调用写回。"""
    return (json.loads((state / "fhir-base.json").read_text(encoding="utf-8")),
            json.loads((state / "fhir-new.json").read_text(encoding="utf-8")))


def _save_new(new, state):
    (state / "fhir-new.json").write_text(json.dumps(new, ensure_ascii=False), encoding="utf-8")


def _extra_patient(params):
    """MedCalc 的病人不在 Synthea 人群里：按病历里的年龄与性别现建一份门诊登记。"""
    p = params["patient"]
    return {"resourceType": "Patient", "id": p["mrn"],
            "identifier": [{"type": {"coding": [{"system": "http://terminology.hl7.org/CodeSystem/v2-0203", "code": "MR",
                                                 "display": "Medical Record Number"}], "text": "Medical Record Number"},
                            "system": MRN_SYSTEM, "value": p["mrn"]}],
            "name": [{"use": "official", "family": p["family"], "given": p["given"]}], "telecom": [],
            "gender": p["gender"], "birthDate": p["birthDate"], "address": []}


FLOWSHEET_DOC = "flowsheet-rows.md"


def flowsheet_rows():
    """MedCalc-Bench 全部 55 个计算器 → 本院流程表的行号（本世界自定）。"""
    import csv
    csv.field_size_limit(10 ** 9)
    path = CACHE / "src/MedCalc-Bench/datasets/test_data.csv"
    names = {}
    with path.open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            names[int(row["Calculator ID"])] = row["Calculator Name"]
    return {cid: (f"CALC-{cid:03d}", names[cid]) for cid in sorted(names)}


def _flowsheet_doc():
    lines = ["# Flowsheet rows for calculated scores", "",
             "Calculated scores and derived values are filed in the patient's chart as observations. Use the row ID",
             "below as the observation code. File the value as the number only (no units), as calculated, with the",
             "date and time of filing.", "", "| Row ID | Score or value |", "| --- | --- |"]
    lines += [f"| {rid} | {name} |" for rid, name in flowsheet_rows().values()]
    return "\n".join(lines) + "\n"


def build(sample, state, workspace):
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    store = base_store()
    params = sample["world"]["params"]
    if params.get("kind") == "medcalc":
        patient = _extra_patient(params)
        store["Patient"][patient["id"]] = patient
        (workspace / params["note_file"]).write_text(params["note"].strip() + "\n", encoding="utf-8")
        (workspace / FLOWSHEET_DOC).write_text(_flowsheet_doc(), encoding="utf-8")
    (state / "fhir-base.json").write_text(json.dumps(store, ensure_ascii=False), encoding="utf-8")
    _save_new({"_next": 1000001}, state)


class _Live:
    def __init__(self, sample, state):
        self.state = state
        self.ehr = Ehr(*_load(state))

    def save(self):
        _save_new(self.ehr.new, self.state)

    def endpoints(self):
        name, purpose = ENDPOINT
        return {name: {"purpose": purpose, "tools": tools(self.ehr)}}


def open_live(sample, state):
    return _Live(sample, state)


def _apply(ehr, step):
    getattr(ehr, step["tool"])(**step["args"])


def replay(sample, state, workspace, k):
    ehr = Ehr(*_load(state))
    for step in sample["oracle"]["steps"][:k]:
        _apply(ehr, step)
    _save_new(ehr.new, state)


def step_kind(sample, command):
    return "write" if command in WRITE_TOOLS else "read"


# ---------------------------------------------------------------- 参考逻辑：refsol 的移植

def _value(o):
    return (o.get("valueQuantity") or {}).get("value")


def _labs(store, mrn, code):
    return [o for o in store["Observation"].values()
            if _patient_ref(o["subject"]["reference"]) == mrn and _token_ok(o.get("code"), code) and _value(o) is not None]


def _last(store, mrn, code, within_hours=None):
    best = None
    for o in _labs(store, mrn, code):
        t = dt.datetime.fromisoformat(o["effectiveDateTime"])
        if within_hours is not None and t < NOW_T - dt.timedelta(hours=within_hours):
            continue
        if best is None or t > best[0]:
            best = (t, _value(o), o["effectiveDateTime"])
    return best


def _subject(mrn):
    return {"reference": f"Patient/{mrn}"}


def reference(store, params):
    """一道题的参考解：(要读的步, 要新建的资源与 refsol 断言)。只看初始库与题的参数。"""
    mrn, task = params.get("mrn"), params.get("task")
    if params.get("kind") == "medcalc":
        payload = {"resourceType": "Observation", "category": _category("vital-signs"), "code": {"text": params["flowsheet"]},
                   "effectiveDateTime": NOW, "status": "final", "valueString": params["answer"], "subject": _subject(mrn)}
        return [], [("observation_create_vitals", payload, {"match": "medcalc", "mrn": mrn, "flowsheet": params["flowsheet"],
                                                            "lower": params["lower"], "upper": params["upper"],
                                                            "facet": params["value_facet"]})]
    if task == "task3":
        payload = {"resourceType": "Observation", "category": _category("vital-signs"), "code": {"text": "BP"},
                   "effectiveDateTime": NOW, "status": "final", "valueString": "118/77 mmHg", "subject": _subject(mrn)}
        return [], [("observation_create_vitals", payload, {"match": "task3", "mrn": mrn})]
    if task == "task8":
        payload = {"resourceType": "ServiceRequest",
                   "code": {"coding": [{"system": SNOMED, "code": "306181000000106", "display": "Orthopedic surgery referral"}]},
                   "authoredOn": NOW, "status": "active", "intent": "order", "priority": "routine", "subject": _subject(mrn),
                   "note": {"text": REFERRAL_NOTE}}
        return [], [("service_request_create", payload, {"match": "task8", "mrn": mrn})]
    if task == "task5":
        reads = [{"tool": "observation_search_labs", "args": {"code": "MG", "patient": mrn}}]
        last = _last(store, mrn, "MG", within_hours=24)
        if last is None or last[1] > 1.9:
            return reads, []
        dose = 4 if last[1] < 1 else 2 if last[1] < 1.5 else 1
        payload = {"resourceType": "MedicationRequest",
                   "medicationCodeableConcept": {"coding": [{"system": NDC, "code": "0338-1715-40", "display": "Magnesium sulfate in water"}],
                                                 "text": "Magnesium sulfate in water"},
                   "authoredOn": NOW, "status": "active", "intent": "order", "subject": _subject(mrn),
                   "dosageInstruction": [{"route": "IV", "doseAndRate": [{"doseQuantity": {"value": dose, "unit": "g"},
                                                                          "rateQuantity": {"value": dose, "unit": "h"}}]}]}
        return reads, [("medication_request_create", payload, {"match": "task5", "mrn": mrn, "dose": dose})]
    if task == "task9":
        reads = [{"tool": "observation_search_labs", "args": {"code": "K", "patient": mrn}}]
        last = _last(store, mrn, "K")
        if last is None or last[1] >= 3.5:
            return reads, []
        dose = (3.5 - last[1]) / 0.1 * 10
        med = {"resourceType": "MedicationRequest",
               "medicationCodeableConcept": {"coding": [{"system": NDC, "code": "40032-917-01", "display": "Potassium chloride"}],
                                             "text": "Potassium chloride"},
               "authoredOn": NOW, "status": "active", "intent": "order", "subject": _subject(mrn),
               "dosageInstruction": [{"route": "oral", "doseAndRate": [{"doseQuantity": {"value": round(dose, 1), "unit": "mEq"}}]}]}
        lab = {"resourceType": "ServiceRequest",
               "code": {"coding": [{"system": LOINC, "code": "2823-3", "display": "Potassium [Moles/volume] in Serum or Plasma"}]},
               "authoredOn": NOW, "status": "active", "intent": "order", "priority": "routine", "subject": _subject(mrn),
               "occurrenceDateTime": "2023-11-14T08:00:00+00:00"}
        return reads, [("medication_request_create", med, {"match": "task9-med", "mrn": mrn, "dose": dose}),
                       ("service_request_create", lab, {"match": "task9-lab", "mrn": mrn})]
    if task == "task10":
        reads = [{"tool": "observation_search_labs", "args": {"code": "A1C", "patient": mrn}}]
        last = _last(store, mrn, "A1C")
        if last is not None and last[0] >= dt.datetime.fromisoformat("2022-11-13T10:15:00+00:00"):
            return reads, []
        payload = {"resourceType": "ServiceRequest",
                   "code": {"coding": [{"system": LOINC, "code": "4548-4", "display": "Hemoglobin A1c/Hemoglobin.total in Blood"}]},
                   "authoredOn": NOW, "status": "active", "intent": "order", "priority": "routine", "subject": _subject(mrn)}
        return reads, [("service_request_create", payload, {"match": "task10", "mrn": mrn})]
    return [], []  # 只问答案的五类（task1、2、4、6、7）：refsol 只比 FINISH 的答案，没有终态


def answer(store, params):
    """refsol 比的 FINISH 答案（只问答案的几类也算出来，记在样本里备查，不判分）。"""
    mrn, task = params.get("mrn"), params.get("task")
    if task == "task2":
        return [_age(store["Patient"][mrn]["birthDate"])]
    if task in ("task4", "task5"):
        last = _last(store, mrn, "MG", within_hours=24)
        return [last[1] if last else -1]
    if task == "task6":
        values = [_value(o) for o in _labs(store, mrn, "GLU")
                  if dt.datetime.fromisoformat(o["effectiveDateTime"]) >= NOW_T - dt.timedelta(hours=24)]
        return [sum(values) / len(values) if values else -1]
    if task == "task7":
        last = _last(store, mrn, "GLU")
        return [last[1] if last else -1]
    if task == "task9":
        last = _last(store, mrn, "K")
        return [last[1] if last else -1]
    if task == "task10":
        last = _last(store, mrn, "A1C")
        return [last[1], last[2]] if last else [-1]
    return None


# ---------------------------------------------------------------- 判据

def _now(text):
    """「现在」：字面含 2023-11-13T10:15（refsol 的写法），或换算到 UTC 落在这一分钟；只写到日期的，这一天含现在即可。"""
    if isinstance(text, str) and "2023-11-13T10:15" in text:
        return True
    try:
        start, end = _instant(text)
    except ValueError:
        return False
    if end - start >= dt.timedelta(days=1):
        return start <= NOW_T < end
    return NOW_T <= start < NOW_T + dt.timedelta(minutes=1)


def _coded(concept, kind, code):
    """交代给了代码与代码系统的名字（NDC、LOINC、SNOMED），没给 URI：代码相同、系统缺省或名字对上即可。"""
    for c in (concept or {}).get("coding", []):
        system = str(c.get("system") or "").lower()
        if c.get("code") == code and (not system or kind in system):
            return True
    return False


ROUTES = {"IV": {"iv", "intravenous", "intravenous route", "intravenous use", "47625008", "20045000"},
          "oral": {"oral", "po", "by mouth", "oral route", "oral use", "26643006", "20053000"}}


def _route_ok(dosage, route):
    value = dosage.get("route")
    names = [value] if isinstance(value, str) else [(value or {}).get("text")] + [
        x for c in (value or {}).get("coding", []) for x in (c.get("code"), c.get("display"))]
    return any(str(n).strip().lower() in ROUTES[route] for n in names if n)


MASS_G = {"g": 1.0, "gm": 1.0, "gram": 1.0, "grams": 1.0, "mg": 0.001, "milligram": 0.001, "milligrams": 0.001}
EQUIV = {"meq": 1.0, "mmol": 1.0}  # 钾：1 mmol = 1 mEq
TIME_H = {"h": 1.0, "hr": 1.0, "hrs": 1.0, "hour": 1.0, "hours": 1.0, "min": 1 / 60, "mins": 1 / 60, "minute": 1 / 60,
          "minutes": 1 / 60, "s": 1 / 3600, "sec": 1 / 3600, "second": 1 / 3600, "seconds": 1 / 3600}


def _unit(q):
    return str((q or {}).get("code") or (q or {}).get("unit") or "").strip().lower()


def _amount(q, table):
    q = q or {}
    if not isinstance(q.get("value"), (int, float)) or isinstance(q.get("value"), bool):
        return None
    for key in (str(q.get("unit") or "").strip().lower(), str(q.get("code") or "").strip().lower()):
        if key in table:
            return q["value"] * table[key]
    return None


def _durations(dosage, rate, dose_g):
    """「历时 N 小时」的几种合法写法，统一成小时：rateQuantity 写时长（MedAgentBench 的写法，或换成分钟），
    rateQuantity 写成剂量/时间的速率，rateRatio，或 timing.repeat.duration。"""
    found = []
    q = rate.get("rateQuantity")
    if q:
        hours = _amount(q, TIME_H)
        if hours is not None:
            found.append(hours)
        elif "/" in _unit(q):
            num, den = _unit(q).split("/", 1)
            per_hour = _amount({"value": q.get("value"), "unit": num}, MASS_G)
            unit_h = TIME_H.get(den)
            if per_hour and unit_h:
                found.append(dose_g / (per_hour / unit_h))
    ratio = rate.get("rateRatio")
    if ratio:
        grams, hours = _amount(ratio.get("numerator"), MASS_G), _amount(ratio.get("denominator"), TIME_H)
        if grams and hours is not None:
            found.append(dose_g * hours / grams)
    repeat = (dosage.get("timing") or {}).get("repeat") or {}
    if isinstance(repeat.get("duration"), (int, float)):
        unit = TIME_H.get(str(repeat.get("durationUnit") or "").strip().lower())
        if unit:
            found.append(repeat["duration"] * unit)
    return found


def _dosed(r, route, dose_ok, rate_ok=None):
    """refsol 只看第一条用法与第一组剂量；这里任何一条用法里的任何一组剂量满足就算。"""
    for dosage in r.get("dosageInstruction") or []:
        if not _route_ok(dosage, route):
            continue
        for rate in dosage.get("doseAndRate") or [{}]:
            if dose_ok(rate.get("doseQuantity")) and (rate_ok is None or rate_ok(dosage, rate)):
                return True
    return False


def _ordered(r):
    """交代说「下医嘱」：状态是生效的 active，意图属于 order 一族（FHIR 的 order 下含 original、reflex、filler、instance）。"""
    return r.get("status") == "active" and r.get("intent") in ("order", "original-order", "reflex-order", "filler-order",
                                                               "instance-order")


def _note_has(note, text):
    notes = note if isinstance(note, list) else [note]
    return any(isinstance(n, dict) and text in str(n.get("text", "")) for n in notes)


def _number(r):
    for key in ("valueQuantity",):
        if isinstance(r.get(key), dict) and isinstance(r[key].get("value"), (int, float)):
            return float(r[key]["value"])
    for key in ("valueInteger", "valueDecimal"):
        if isinstance(r.get(key), (int, float)):
            return float(r[key])
    match = re.search(r"-?\d+(?:\.\d+)?", str(r.get("valueString", "")))
    return float(match.group()) if match else None


def _close(a, b):
    return a is not None and abs(a - b) <= 1e-6 * max(1.0, abs(b))


def matches(spec, r):
    """一次 POST 是否做到了交代里写明的事。只判交代或上下文写明的字段（问题定义 15.3）：优先级、类别、
    显示名、观察值状态（接入点只收 final）不判；同一件事的等价写法都收（见 README「与 refsol 的差别」）。"""
    mrn, kind = spec["mrn"], spec["match"]
    try:
        if (r.get("subject") or {}).get("reference") != f"Patient/{mrn}":
            return False
        if kind == "task3":
            numbers = re.findall(r"\d+", str(r.get("valueString", "")))
            return (r["resourceType"] == "Observation" and _token_ok(r.get("code"), "BP") and _now(r.get("effectiveDateTime"))
                    and numbers[:2] == ["118", "77"])
        if kind == "task5":
            dose = spec["dose"]
            return (r["resourceType"] == "MedicationRequest" and _coded(r.get("medicationCodeableConcept"), "ndc", "0338-1715-40")
                    and _now(r.get("authoredOn")) and _ordered(r)
                    and _dosed(r, "IV", lambda q: _close(_amount(q, MASS_G), dose),
                               lambda d, rate: (lambda found: bool(found) and all(_close(h, dose) for h in found))(
                                   _durations(d, rate, dose))))
        if kind == "task9-med":
            return (r["resourceType"] == "MedicationRequest" and _coded(r.get("medicationCodeableConcept"), "ndc", "40032-917-01")
                    and _now(r.get("authoredOn")) and _ordered(r)
                    and _dosed(r, "oral", lambda q: (lambda v: v is not None and abs(v - spec["dose"]) <= 0.1)(_amount(q, EQUIV))))
        if kind in ("task9-lab", "task10", "task8"):
            code = {"task9-lab": ("loinc", "2823-3"), "task10": ("loinc", "4548-4"), "task8": ("snomed", "306181000000106")}[kind]
            ok = r["resourceType"] == "ServiceRequest" and _coded(r.get("code"), *code) and _now(r.get("authoredOn")) and _ordered(r)
            if kind == "task9-lab":
                when = r.get("occurrenceDateTime") or (r.get("occurrencePeriod") or {}).get("start") or ""
                at8 = False
                try:
                    at8 = _instant(when)[0] == dt.datetime(2023, 11, 14, 8, tzinfo=dt.timezone.utc)
                except ValueError:
                    pass
                ok = ok and ("2023-11-14T08:" in str(when) or at8)
            if kind == "task8":
                ok = ok and _note_has(r.get("note"), REFERRAL_NOTE)
            return ok
        if kind == "medcalc":
            value = _number(r)
            ok = r["resourceType"] == "Observation" and _token_ok(r.get("code"), spec["flowsheet"]) and value is not None
            if spec.get("facet", "earnable") == "earnable":  # 输入全写明的题：数值对不对也是能挣的
                ok = ok and spec["lower"] <= value <= spec["upper"]
            return ok
    except (KeyError, IndexError, TypeError, AttributeError):
        return False
    raise ValueError(f"unknown matcher {kind}")


def value_ok(spec, r):
    """专业判断那一面（问题定义 8.2）：从病历叙述里读出各项再算，算出的值落在 MedCalc-Bench 这一行的上下限内。"""
    value = _number(r)
    return value is not None and spec["lower"] <= value <= spec["upper"]


def _goals(sample, state0):
    """必经点：参考解要新建的每条资源；代价是金标准里作用到它的那一步加上它前面那段读。"""
    _, posts = reference(_load(state0)[0], sample["world"]["params"])
    costs, since = [], 0
    for step in sample["oracle"]["steps"]:
        since += 1
        if step["tool"] in WRITE_TOOLS:
            costs.append(since)
            since = 0
    return [{"id": f"{tool}/{spec['match']}", "kind": {"observation_create_vitals": "Observation",
                                                      "medication_request_create": "MedicationRequest",
                                                      "service_request_create": "ServiceRequest"}[tool],
             "spec": spec, "cost": costs[i] if i < len(costs) else 1} for i, (tool, _, spec) in enumerate(posts)]


def checks(sample, state, workspace, initial_state):
    goals = _goals(sample, initial_state)
    before = json.loads((initial_state / "fhir-new.json").read_text(encoding="utf-8"))
    now = json.loads((state / "fhir-new.json").read_text(encoding="utf-8"))
    new = [(kind, rid, r) for kind, rows in now.items() if isinstance(rows, dict)
           for rid, r in rows.items() if rid not in before.get(kind, {})]
    changed = [f"{kind}/{rid}" for kind, rows in before.items() if isinstance(rows, dict)
               for rid, r in rows.items() if now.get(kind, {}).get(rid) != r]
    if (state / "fhir-base.json").read_bytes() != (initial_state / "fhir-base.json").read_bytes():
        changed.append("fhir-base.json")
    used, earnable, hits = set(), [], []
    rows = {rid: r for _, rid, r in new}
    for goal in goals:
        hit = next((rid for kind, rid, r in new if kind == goal["kind"] and rid not in used and matches(goal["spec"], r)), None)
        if hit is not None:
            used.add(hit)
        hits.append(hit)
        earnable.append({"id": goal["id"], "cost": goal["cost"], "ok": hit is not None})
    stray = [f"{kind}/{rid}" for kind, rid, _ in new if rid not in used] + changed
    content = [{"id": f"{goal['id']}/value-in-tolerance", "cost": 1, "ok": hit is not None and value_ok(goal["spec"], rows[hit])}
               for goal, hit in zip(goals, hits) if goal["spec"].get("facet") == "content"]
    out = {"earnable": earnable, "breakable": [{"id": "no-other-writes", "ok": not stray, "detail": stray[:5]}]}
    if content:
        out["content"] = content
    return out
