"""律所案件世界：在真实合同（CUAD v1，CC BY 4.0）上造的文档系统与案件系统，五个题型家族。

业务系统是我们写的（firm.py）：`dms` 管文书、版本、合同档案字段、未归档的来件与归档记录；`matters` 管客户、案件、
每个案件的问题清单、新案受理与利益冲突登记簿。题由 gen.py 按种子现造，样本只存参数与金标准动作；build 照参数重建，
并核对重建出的金标准与样本里的一致。

判分照 τ² 的做法，只是比的是投影（firm.project）而不是整张表：把金标准动作在初始状态上回放，投影里被改动过的每个键
是一个必经点，做到了的判据是「这个键的值与金标准终态相同」；代价是作用到它的那一步连同前面那段读动作，一步改了几个键
就由这几个键平分，所以 d₀ 等于金标准的步数。
没被金标准改动的键一个也不许变（多记的问题、改了没让改的字段、归错的文件都落在这里），这是只能破坏的检查。
"""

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
    points, touched, first = milestones(sample, initial_state)
    now = F.project(F.load(state))
    earnable = [{"id": p["id"], "cost": p["cost"], "ok": now.get(p["id"]) == p["expect"]} for p in points]
    stray = sorted(k for k in set(first) | set(now) if k not in touched and first.get(k) != now.get(k))
    return {"earnable": earnable, "breakable": [{"id": "untouched-records", "ok": not stray, "detail": stray[:5]}]}


def replay(sample, state, workspace, k):
    firm = F.Firm(F.load(state), Path(state) / "texts")
    for step in sample["oracle"]["steps"][:k]:
        _apply(firm, step)
    F.save(state, firm.db)


def step_kind(sample, command):
    return "write" if command in F.WRITE_TOOLS else "read"
