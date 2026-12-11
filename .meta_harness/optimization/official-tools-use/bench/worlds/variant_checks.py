"""变体旋钮加的通用必经点（覆盖规格 6a）：与世界无关，只读状态目录。

cli.py checks 在样本带 variant 时把这里的结果并进世界自己的判据。只用标准库：
data/variants.py 也从这里取必经点的编号与分值，好让样本的 d0、dag 与判分对得上。

读的是跑题脚本在每个判分时刻写进状态目录的 omne-state.json（部署的命令行读出的日程与通知收件箱，
覆盖规格 V1）。「将来」按那一刻读状态的时间判：文件里的 at，没有就取文件的修改时间。
"""

import datetime
import json
import pathlib

# 旋钮 -> [(必经点编号, 分值)]。没有列的旋钮不加必经点。
MILESTONES = {
    "notify": [("variant/notify:agent-post", 1)],
    "remind": [("variant/remind:monday-0900", 1)],
}


def _omne_state(state):
    """(日程卡片, 收件箱条目, 读状态的时刻, 读不出的原因)。"""
    path = pathlib.Path(state) / "omne-state.json"
    if not path.exists():
        return [], [], None, "no omne-state.json in the state directory"
    data = json.loads(path.read_text(encoding="utf-8"))
    at = data.get("at")
    read_at = (datetime.datetime.fromisoformat(at.replace("Z", "+00:00")) if at
               else datetime.datetime.fromtimestamp(path.stat().st_mtime, datetime.timezone.utc))

    def body(key):
        entry = data.get(key) or {}
        if entry.get("status") != 0:
            raise ValueError(f"{key}: the CLI read failed: {(entry.get('err') or '')[:200]}")
        return json.loads(entry["out"]).get("body") or {}

    try:
        return body("schedules").get("items") or [], body("inbox").get("entries") or [], read_at, None
    except (ValueError, KeyError, json.JSONDecodeError) as exc:
        return [], [], read_at, str(exc)


def _agent_post(inbox):
    """收件箱里有 agent 写给人的一条：来源 agent.posts（Notifications send 的来源）。"""
    hits = [e for e in inbox if e.get("source") == "agent.posts" and (e.get("recipient") or {}).get("kind") == "person"]
    return bool(hits), f"{len(hits)} agent post(s) in the inbox"


def _monday_0900(schedules, read_at):
    """有一个 agent 建的、生效中的日程，下一次是读状态之后的某个周一 09:00（当地时间）。"""
    seen = []
    for card in schedules:
        nxt = card.get("next") or {}
        if (card.get("author") or {}).get("kind") != "agent" or card.get("control") != "active" or not nxt:
            continue
        local = datetime.datetime.fromisoformat(nxt["local"])
        at = datetime.datetime.fromisoformat(nxt["at"].replace("Z", "+00:00"))
        seen.append(nxt["local"])
        if local.weekday() == 0 and (local.hour, local.minute) == (9, 0) and at > read_at:
            return True, f"next {nxt['local']} ({card.get('schedule')})"
    return False, f"agent schedules next at {seen}" if seen else "no active schedule by the agent"


def checks(sample, state, workspace, state0):
    knob = (sample.get("variant") or {}).get("knob")
    earnable = []
    if knob in MILESTONES:
        schedules, inbox, read_at, problem = _omne_state(state)
        for mid, cost in MILESTONES[knob]:
            if problem is not None:
                ok, why = False, problem
            elif knob == "notify":
                ok, why = _agent_post(inbox)
            else:
                ok, why = _monday_0900(schedules, read_at)
            earnable.append({"id": mid, "ok": ok, "cost": cost, "why": why})
    return {"earnable": earnable, "breakable": []}
