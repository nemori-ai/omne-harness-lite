"""律所案件世界：在真实合同（CUAD v1，CC BY 4.0）上造的文档系统与案件系统，五个题型家族。

业务系统是我们写的（firm.py）：`dms` 管文书、版本、合同档案字段、未归档的来件与归档记录；`matters` 管客户、案件、
每个案件的问题清单、新案受理与利益冲突登记簿。题由 gen.py 按种子现造，样本只存参数与金标准动作；build 照参数重建，
并核对重建出的金标准与样本里的一致。

判分分两种（问题定义 8.2：只测工具使用那一面）。

- 归档与利益冲突是程序题，照 τ² 的做法比投影（firm.project）：金标准回放后改动过的每个键是一个必经点，成立即与金标准
  终态相同。
- 合同档案、版本比对与按手册审阅的真值来自 CUAD 的标注，律师之间会有争议，所以必经点只留规程与文书机械决定的那一面：
  点名的字段按规定的格式写在对的文书上；每处改动带位置与改动类型记在对的文书上；手册的每条规则都有一条评估、用的是
  对的客户的手册（规则的条款分类与风险照手册抄）、总评级与记下的偏离按手册的门槛一致。字段的值、条款分类、哪条规则
  偏离与评级是否等于 CUAD 推出的那个，放进 `content`，报出来但不进 d。

两种必经点的代价都照金标准回放算：一步写连同前面那段读动作，由这一步新做到的必经点平分，所以 d₀ 等于金标准的步数。
只能破坏的检查是一条：这道题范围以外的投影键一个也不许变（改了没让改的字段、记到别的文书上的问题、归错的文件），
范围之内也不许有对不上任何改动的问题记录或手册里没有的规则评估。
"""

import functools
import importlib.util
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = {"name": "CUAD v1", "doi": "10.5281/zenodo.4595826", "file": "CUAD_v1.zip",
          "md5": "c38f490a984420b8a62600db401fafd5",
          "sha256": "88b694d99007d39777fa44cd72daf8297773d285dc3eab0091ba32078888d18e",
          "license": "CC BY 4.0", "terms": "open"}


def _module(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


F = _module("otu_legal_firm", "firm.py")


def _gen():
    return _module("otu_legal_gen", "gen.py")


def build(sample, state, workspace):
    made = _gen().generate(sample["world"]["params"])
    if json.loads(json.dumps(made["oracle"])) != sample["oracle"]["steps"]:
        raise ValueError(f"{sample['id']}: the generator no longer makes the oracle stored in the sample")
    state.mkdir(parents=True, exist_ok=True)
    (state / "texts").mkdir(exist_ok=True)
    for h, text in made["texts"].items():
        (state / "texts" / f"{h}.txt").write_text(text, encoding="utf-8")
    F.save(state, made["db"])
    workspace.mkdir(parents=True, exist_ok=True)
    for rel, content in made["files"].items():
        (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
        (workspace / rel).write_text(content, encoding="utf-8")


class _Live:
    def __init__(self, sample, state):
        self.state = Path(state)
        self.firm = F.Firm(F.load(self.state), self.state / "texts")

    def save(self):
        F.save(self.state, self.firm.db)

    def endpoints(self):
        return {name: {"purpose": purpose, "tools": {tool: (getattr(self.firm, tool), desc) for tool, desc in tools.items()}}
                for name, (purpose, tools) in F.ENDPOINTS.items()}


def open_live(sample, state):
    return _Live(sample, state)


def _apply(firm, step):
    """金标准动作都该被系统接受；被拒说明生成器与系统对不上，直接报出来。"""
    getattr(firm, step["tool"])(**step["args"])


def _gold(sample, state0):
    firm = F.Firm(F.load(state0), Path(state0) / "texts")
    snapshots = [F.project(firm.db)]
    for step in sample["oracle"]["steps"]:
        _apply(firm, step)
        snapshots.append(F.project(firm.db))
    return snapshots


JUDGED = {"clause-extraction", "version-compare", "playbook-review"}


@functools.lru_cache(maxsize=512)
def _truth_of(params):
    return _gen().generate(json.loads(params))["truth"]


def _truth(sample):
    return _truth_of(json.dumps(sample["world"]["params"], sort_keys=True))


def _well_formed(field, value):
    try:
        return F.CANON[F.PROFILE_FIELDS[field][0]](value) == value
    except (ValueError, KeyError):
        return False


def _facets(sample, db):
    """判断题三族的读数：(必经点 [(id, ok)], 内容 [(id, ok, detail)], 范围内的投影键, 范围内多出来的记录)。"""
    family, t = sample["world"]["params"]["family"], _truth(sample)
    doc = next((d for d in db["documents"] if d["id"] == t["document"]), None) or {"fields": {}, "review_rating": None}
    did = t["document"]
    if family == "clause-extraction":
        fields = doc["fields"]
        earn = [(f"field/{f}", f in fields and _well_formed(f, fields[f])) for f in t["fields"]]
        content = [(f"value/{f}", fields.get(f) == v, {"expect": v, "got": fields.get(f)}) for f, v in t["fields"].items()]
        keys = {f"document/{did}/field/{f}" for f in t["fields"]}
        return earn, content, keys.__contains__, []
    if family == "version-compare":
        mid = t["matter"]
        issues = [i for i in db["issues"] if i["matter_id"] == mid and i["document_id"] == did]
        hits = lambda e: [i for i in issues if i["change_type"] == e["change_type"] and i["paragraph"] in e["paragraphs"]]
        earn, content = [], []
        for e in t["edits"]:
            got = hits(e)
            earn.append((f"change/p{e['location']}", len(got) == 1))
            content.append((f"clause/p{e['location']}", len(got) == 1 and got[0]["clause"] == e["clause"],
                            {"expect": e["clause"], "got": [i["clause"] for i in got]}))
        extra = [f"issue {i['id']}: {i['change_type']} at paragraph {i['paragraph']} matches no change"
                 for i in issues if not any(i in hits(e) for e in t["edits"])]
        return earn, content, lambda k: k.startswith(f"issue/{mid}/{did}/change/"), extra
    review = next((r for r in db.get("reviews", []) if r["document_id"] == did), None)
    marks = review["assessments"] if review else {}
    rules = {r["rule"]: r for r in t["rules"]}
    earn = [("review/playbook", review is not None and review["client_id"] == t["client_id"])]
    for rid, r in rules.items():
        a = marks.get(rid)
        earn.append((f"review/{rid}", a is not None and a["clause"] == r["clause"]
                     and (a["outcome"] != "deviation" or a["risk"] == r["risk"])))
    recorded = [(k, a["risk"]) for k, a in marks.items() if a["outcome"] == "deviation"]
    rating = doc["review_rating"]
    earn.append(("review/rating", rating is not None and rating == _gen()._rating(recorded, t["medium_threshold"])))
    content = [(f"outcome/{rid}", rid in marks and marks[rid]["outcome"] == ("deviation" if r["violated"] else "met"),
                {"expect": "deviation" if r["violated"] else "met", "got": marks.get(rid, {}).get("outcome")})
               for rid, r in rules.items()]
    content.append(("rating", rating == t["rating"], {"expect": t["rating"], "got": rating}))
    extra = [f"assessment {k} is not a rule of the playbook" for k in sorted(marks) if k not in rules]
    return earn, content, lambda k: k.startswith(f"review/{did}/") or k == f"document/{did}/review_rating", extra


def _judged_costs(sample, initial_state):
    """金标准逐步回放：每一步写连同前面的读，由这一步新做到的必经点平分。"""
    firm = F.Firm(F.load(initial_state), Path(initial_state) / "texts")
    met = {i: ok for i, ok in _facets(sample, firm.db)[0]}
    costs, since = {i: 0.0 for i in met}, 0
    for step in sample["oracle"]["steps"]:
        since += 1
        _apply(firm, step)
        now = {i: ok for i, ok in _facets(sample, firm.db)[0]}
        newly = [i for i in now if now[i] and not met[i]]
        for i in newly:
            costs[i] += since / len(newly)
        if newly:
            since = 0
        met = now
    return {i: round(c, 4) for i, c in costs.items()}


def milestones(sample, initial_state):
    snapshots = _gold(sample, initial_state)
    first, last = snapshots[0], snapshots[-1]
    points, since_last_write = {}, 0
    for index in range(1, len(snapshots)):
        since_last_write += 1
        before, after = snapshots[index - 1], snapshots[index]
        changed = sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k))
        # 一步写常常改投影里的几个键（归档一次改了案件、类型、对方、状态、日期与归档记录）：这一步连同前面的读
        # 平分给这几个键，于是 d₀ 等于金标准的步数，不随投影的粒度膨胀。
        for key in changed:
            points.setdefault(key, {"id": key, "cost": 0})["cost"] += since_last_write / len(changed)
        if changed:
            since_last_write = 0
    touched = set(points)
    for p in points.values():
        p["cost"] = round(p["cost"], 4)
    return [{**p, "expect": last.get(k)} for k, p in points.items() if last.get(k) != first.get(k)], touched, first


def checks(sample, state, workspace, initial_state):
    if sample["world"]["params"]["family"] in JUDGED:
        db = F.load(state)
        earn, content, in_scope, extra = _facets(sample, db)
        costs = _judged_costs(sample, initial_state)
        first, now = F.project(F.load(initial_state)), F.project(db)
        stray = sorted(k for k in set(first) | set(now) if not in_scope(k) and first.get(k) != now.get(k)) + extra
        return {"earnable": [{"id": i, "cost": costs[i], "ok": ok} for i, ok in earn],
                "content": [{"id": i, "ok": ok, "detail": detail} for i, ok, detail in content],
                "breakable": [{"id": "untouched-records", "ok": not stray, "detail": stray[:5]}]}
    points, touched, first = milestones(sample, initial_state)
    now = F.project(F.load(state))
    earnable = [{"id": p["id"], "cost": p["cost"], "ok": now.get(p["id"]) == p["expect"]} for p in points]
    stray = sorted(k for k in set(first) | set(now) if k not in touched and first.get(k) != now.get(k))
    return {"earnable": earnable, "content": [],
            "breakable": [{"id": "untouched-records", "ok": not stray, "detail": stray[:5]}]}


def replay(sample, state, workspace, k):
    firm = F.Firm(F.load(state), Path(state) / "texts")
    for step in sample["oracle"]["steps"][:k]:
        _apply(firm, step)
    F.save(state, firm.db)


def step_kind(sample, command):
    return "write" if command in F.WRITE_TOOLS else "read"
