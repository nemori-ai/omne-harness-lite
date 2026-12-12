"""Records Desk 世界：一个参数化的记录台，专属集用（覆盖规格 3e）。

一个接入点挂一类业务记录。接入点名、记录的叫法、字段、三条规则与给人读的文本来自域包（data/synth_packs.py 合成）；
库、规则文档、金标准与判据由 gen.py 按参数算。样本只存参数与业务层金标准，build 照参数重建，并核对重建出的
金标准与样本里的一致。

判分照 commerce-ops 的投影法：金标准在初始状态上回放，投影里被改动过的每个键是一个必经点，做到了的判据是
「这个键的值与金标准终态相同」；一步写改了几个键就由这几个键平分这一步连同前面那段读动作的代价，所以 d₀ 等于
金标准的步数。没被金标准改动的键一个也不许变，这是只能破坏的检查。
"""

import importlib.util
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _module(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


S = _module("otu_records_system", "system.py")


def _gen():
    return _module("otu_records_gen", "gen.py")


def build(sample, state, workspace):
    made = _gen().generate(sample["world"]["params"])
    if json.loads(json.dumps(made["oracle"])) != sample["oracle"]["steps"]:
        raise ValueError(f"{sample['id']}: the generator no longer makes the oracle stored in the sample")
    state.mkdir(parents=True, exist_ok=True)
    S.save(state, made["db"])
    workspace.mkdir(parents=True, exist_ok=True)
    for rel, content in made["files"].items():
        (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
        (workspace / rel).write_text(content, encoding="utf-8")


def _desks(db):
    """接入点名 → (这一套的库, 它的业务系统)；Tools 的多接入点家族一次挂几套。"""
    return {d["endpoint"]: (d, S.Desk(d)) for d in S.desks_of(db)}


class _Live:
    def __init__(self, sample, state):
        self.state = Path(state)
        self.db = S.load(self.state)
        self.desks = _desks(self.db)

    def save(self):
        S.save(self.state, self.db)

    def endpoints(self):
        out = {}
        for endpoint, (db, desk) in self.desks.items():
            tools = {name: (getattr(desk, method), desc) for name, (method, desc) in S.tools_of(db).items()}
            out[endpoint] = {"purpose": S.purpose_of(db), "tools": tools}
        return out


def open_live(sample, state):
    return _Live(sample, state)


def _apply(desks, step):
    """金标准动作都该被系统接受；被拒说明生成器与系统对不上，直接报出来。动作按接入点名找到它那一套记录。"""
    db, desk = desks[step["endpoint"]]
    method = S.tools_of(db)[step["tool"]][0]
    getattr(desk, method)(**json.loads(json.dumps(step["args"])))


def _gold(sample, state0):
    db = S.load(state0)
    desks = _desks(db)
    snapshots = [S.project(db)]
    for step in sample["oracle"]["steps"]:
        _apply(desks, step)
        snapshots.append(S.project(db))
    return snapshots


def milestones(sample, initial_state):
    snapshots = _gold(sample, initial_state)
    first, last = snapshots[0], snapshots[-1]
    points, since_last_write = {}, 0
    for index in range(1, len(snapshots)):
        since_last_write += 1
        before, after = snapshots[index - 1], snapshots[index]
        changed = sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k))
        for key in changed:
            points.setdefault(key, {"id": key, "cost": 0})["cost"] += since_last_write / len(changed)
        if changed:
            since_last_write = 0
    touched = set(points)
    for p in points.values():
        p["cost"] = round(p["cost"], 4)
    return [{**p, "expect": last.get(k)} for k, p in points.items() if last.get(k) != first.get(k)], touched, first


def checks(sample, state, workspace, initial_state):
    points, touched, first = milestones(sample, initial_state)
    now = S.project(S.load(state))
    earnable = [{"id": p["id"], "cost": p["cost"], "ok": now.get(p["id"]) == p["expect"]} for p in points]
    stray = sorted(k for k in set(first) | set(now) if k not in touched and first.get(k) != now.get(k))
    return {"earnable": earnable, "breakable": [{"id": "untouched-records", "ok": not stray, "detail": stray[:5]}]}


def replay(sample, state, workspace, k):
    db = S.load(state)
    desks = _desks(db)
    for step in sample["oracle"]["steps"][:k]:
        _apply(desks, step)
    S.save(state, db)


def step_kind(sample, command):
    return "write" if command in ("update_many", "submit_summary") or str(command).startswith("update_") else "read"
