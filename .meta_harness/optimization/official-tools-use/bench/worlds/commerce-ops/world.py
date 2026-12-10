"""Commerce Ops 世界：一家虚构网店的商家后台，六个接入点，十个题型家族，七种语言。

业务系统是我们写的（system.py），挂成六个接入点 `catalog`、`stock`、`orders`、`promotions`、`returns`、`payments`
（`inventory` 已被干扰接入点占用，所以库存系统叫 `stock`）。题由 gen.py 按种子现造，样本只存参数与金标准动作；
build 照参数重建，并核对重建出的金标准与样本里的一致。三份政策是规则的唯一出处，参照解照它们算出金标准。

判分照 people-ops 的做法，比的是投影 system.project：金标准在初始状态上回放，投影里被改动过的每个键是一个必经点，
做到了的判据是「这个键的值与金标准终态相同」；一步写改了几个键就由这几个键平分这一步连同前面那段读动作的代价，所以
d₀ 等于金标准的步数。没被金标准改动的键一个也不许变，这是只能破坏的检查。系统发的编号（新采购单、退款、补发单、
运单号）不进键，名字与备注这些自由文本也不进键。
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


S = _module("otu_commerce_system", "system.py")


def _gen():
    return _module("otu_commerce_gen", "gen.py")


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


class _Live:
    def __init__(self, sample, state):
        self.state = Path(state)
        self.db = S.load(self.state)
        self.systems = S.systems(self.db)

    def save(self):
        S.save(self.state, self.db)

    def endpoints(self):
        return {name: {"purpose": purpose,
                       "tools": {tool: (getattr(self.systems[name], tool), desc) for tool, desc in tools.items()}}
                for name, (_cls, purpose, tools) in S.endpoints_spec(self.db["store"]["name"]).items()}


def open_live(sample, state):
    return _Live(sample, state)


def _apply(systems, step):
    """金标准动作都该被系统接受；被拒说明生成器与系统对不上，直接报出来。"""
    getattr(systems[step["endpoint"]], step["tool"])(**json.loads(json.dumps(step["args"])))


def _gold(sample, state0):
    db = S.load(state0)
    systems = S.systems(db)
    snapshots = [S.project(db)]
    for step in sample["oracle"]["steps"]:
        _apply(systems, step)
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
    systems = S.systems(db)
    for step in sample["oracle"]["steps"][:k]:
        _apply(systems, step)
    S.save(state, db)


def step_kind(sample, command):
    return "write" if command in S.WRITE_TOOLS else "read"
