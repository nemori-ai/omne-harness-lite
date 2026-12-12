"""产品与运营世界：一家虚构的笔记应用公司（Brightnote）的工单、分析、反馈与发版日历，四个接入点，十一个题型家族。

题有七种语言（en zh fr ru ar ja ko，按种子轮换）：规程、工单、反馈、名字、活动与用户的话来自 l10n/<语言>.py，
发版说明的文字规则照那种语言的风格指南由系统检查。

业务系统是我们写的（system.py）：`tracker` 管工单、冲刺、容量、依赖、名册、休假与值班；`analytics` 管事件库的只读 SQL、
指标目录、看板格子、注记、实验与分群；`feedback` 管反馈收件箱；`releases` 管发版、发版说明与活动日历。题由 gen.py 按种子
现造，样本只存参数与金标准动作；build 照参数重建，并核对重建出的金标准与样本里的一致。

判分照 legal-matters 的做法，比的是投影 system.project：金标准在初始状态上回放，投影里被改动过的每个键是一个必经点，
做到了的判据是「这个键的值与金标准终态相同」；一步写改了几个键就由这几个键平分这一步连同前面那段读动作的代价，所以
d₀ 等于金标准的步数。没被金标准改动的键一个也不许变，这是只能破坏的检查。新建的工单、分群与活动按内容锚定，不按系统发的编号。
"""

import importlib.util
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = {"name": "product-ops", "material": "none: company, people, tickets, feedback and events are generated",
          "license": "our generator", "terms": "open"}


def _module(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


S = _module("otu_po_system", "system.py")


def _gen():
    return _module("otu_po_gen", "gen.py")


def build(sample, state, workspace):
    made = _gen().generate(sample["world"]["params"])
    if json.loads(json.dumps(made["oracle"])) != sample["oracle"]["steps"]:
        raise ValueError(f"{sample['id']}: the generator no longer makes the oracle stored in the sample")
    state.mkdir(parents=True, exist_ok=True)
    S.save(state, made["db"])
    made["data"].write_sqlite(state / "analytics.sqlite")
    workspace.mkdir(parents=True, exist_ok=True)
    for rel, content in made["files"].items():
        (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
        (workspace / rel).write_text(content, encoding="utf-8")


def _ops(state):
    return S.Ops(S.load(state), Path(state) / "analytics.sqlite")


class _Live:
    def __init__(self, sample, state):
        self.state = Path(state)
        self.ops = _ops(self.state)

    def save(self):
        S.save(self.state, self.ops.db)

    def endpoints(self):
        return {name: {"purpose": purpose, "tools": {tool: (getattr(self.ops, tool), desc) for tool, desc in tools.items()}}
                for name, (purpose, tools) in S.ENDPOINTS.items()}


def open_live(sample, state):
    return _Live(sample, state)


def _apply(ops, step):
    """只回放写动作（读动作不改状态）；金标准的写动作都该被系统接受，被拒说明生成器与系统对不上，直接报出来。"""
    if step["tool"] in S.WRITE_TOOLS:
        getattr(ops, step["tool"])(**step["args"])


def _gold(sample, state0):
    ops = _ops(state0)
    snapshots = [S.project(ops.db)]
    for step in sample["oracle"]["steps"]:
        _apply(ops, step)
        snapshots.append(S.project(ops.db))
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
    ops = _ops(state)
    for step in sample["oracle"]["steps"][:k]:
        _apply(ops, step)
    S.save(state, ops.db)


def step_kind(sample, command):
    return "write" if command in S.WRITE_TOOLS else "read"
