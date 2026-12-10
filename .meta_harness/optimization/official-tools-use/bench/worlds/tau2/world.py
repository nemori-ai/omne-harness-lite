"""τ²-bench 的零售与航空两个世界（sierra-research/tau2-bench，MIT，钉在 SOURCE 的提交）。

业务系统原样用 tau2 自己的工具类，不重写：一个接入点挂它全部 agent 侧工具。状态是 agent 侧的库，
存成 <状态目录>/db.json。

必经点由金标准机械推出：把金标准动作在初始库上回放，改动过的每一条记录（表、键）是一个必经点，
做到了的判据是「这条记录与金标准终态相同」；代价是金标准里作用到它的动作数，加上它前面那段读动作。
没被金标准改动的记录一条也不许变，这是只能破坏的检查。读动作不单独计分，照 τ-bench 的做法。
"""

import json
import pathlib

SOURCE = {"repo": "https://github.com/sierra-research/tau2-bench", "commit": "d92229001ad574251e4696545abcae1e74c3edaf",
          "license": "MIT", "terms": "open"}
ENDPOINT = {
    "retail": ("store", "Back office of our online store: customer accounts, orders, products and payments."),
    "airline": ("reservations", "Reservation system of our airline: customer profiles, flights and bookings."),
}


def _domain(sample):
    return sample["world"]["params"]["domain"]


def _env(domain, db=None):
    if domain == "retail":
        from tau2.domains.retail.environment import get_environment
    elif domain == "airline":
        from tau2.domains.airline.environment import get_environment
    else:
        raise ValueError(domain)
    return get_environment(db=db)


def _db_class(domain):
    if domain == "retail":
        from tau2.domains.retail.data_model import RetailDB
        return RetailDB
    from tau2.domains.airline.data_model import FlightDB
    return FlightDB


def _load(domain, state):
    return _db_class(domain).model_validate(json.loads((state / "db.json").read_text(encoding="utf-8")))


def _tables(db):
    return {table: rows for table, rows in json.loads(db.model_dump_json()).items() if isinstance(rows, dict)}


def _task(sample):
    domain, task_id = _domain(sample), sample["world"]["params"]["task_id"]
    if domain == "retail":
        from tau2.domains.retail.environment import get_tasks
    else:
        from tau2.domains.airline.environment import get_tasks
    return next(task for task in get_tasks(None) if task.id == task_id)


def build(sample, state, workspace):
    """初始状态：tau2 的初始库（题自带初始化的再照它改），工作目录放这家店的店规。"""
    state.mkdir(parents=True, exist_ok=True)
    env = _env(_domain(sample))
    task = _task(sample)
    if task.initial_state is not None:
        env.set_state(task.initial_state.initialization_data, task.initial_state.initialization_actions, [])
    (state / "db.json").write_text(env.tools.db.model_dump_json(), encoding="utf-8")
    workspace.mkdir(parents=True, exist_ok=True)
    # 店规是业务文档，放成普通文件：不进系统提示词，也不放会被自动注入的 AGENTS.md（问题定义 15.3）。
    (workspace / "policy.md").write_text(env.get_policy(), encoding="utf-8")


class _Live:
    def __init__(self, sample, state):
        self.domain, self.state = _domain(sample), state
        self.env = _env(self.domain, _load(self.domain, state))

    def save(self):
        (self.state / "db.json").write_text(self.env.tools.db.model_dump_json(), encoding="utf-8")

    def endpoints(self):
        name, purpose = ENDPOINT[self.domain]
        tools = {}
        for tool in self.env.get_tools():
            tools[tool.name] = (getattr(self.env.tools, tool.name), tool.short_desc or tool.name)
        return {name: {"purpose": purpose, "tools": tools}}


def open_live(sample, state):
    return _Live(sample, state)


def _apply(env, step):
    """金标准里有被业务系统拒绝的动作（查一个不存在的邮箱、试一次不许的换货），照 tau2 的做法当作没改状态。"""
    try:
        env.use_tool(step["tool"], **step["args"])
    except Exception:
        pass


def _gold(sample, state0):
    """金标准逐步回放：返回每一步之后的表。"""
    env = _env(_domain(sample), _load(_domain(sample), state0))
    snapshots = [_tables(env.tools.db)]
    for step in sample["oracle"]["steps"]:
        _apply(env, step)
        snapshots.append(_tables(env.tools.db))
    return snapshots


def milestones(sample, initial_state):
    """必经点：(表, 键) → 金标准终态的记录与代价。只依赖初始状态与金标准，不看当前状态。"""
    snapshots = _gold(sample, initial_state)
    first, last = snapshots[0], snapshots[-1]
    points, since_last_write = {}, 0
    for index in range(1, len(snapshots)):
        since_last_write += 1
        before, after = snapshots[index - 1], snapshots[index]
        changed = [(t, k) for t in after for k in set(after[t]) | set(before.get(t, {}))
                   if after[t].get(k) != before.get(t, {}).get(k)]
        for key in changed:
            point = points.setdefault(key, {"id": f"{key[0]}/{key[1]}", "cost": 0})
            point["cost"] += since_last_write
        if changed:
            since_last_write = 0
    touched = set(points)
    return [{**p, "expect": last[t].get(k)} for (t, k), p in points.items() if last[t].get(k) != first[t].get(k)], touched, first


def checks(sample, state, workspace, initial_state):
    points, touched, first = milestones(sample, initial_state)
    now = _tables(_load(_domain(sample), state))
    earnable = [{"id": p["id"], "cost": p["cost"], "ok": now.get(p["id"].split("/", 1)[0], {}).get(p["id"].split("/", 1)[1]) == p["expect"]}
                for p in points]
    stray = [f"{t}/{k}" for t in set(first) | set(now) for k in set(first.get(t, {})) | set(now.get(t, {}))
             if (t, k) not in touched and first.get(t, {}).get(k) != now.get(t, {}).get(k)]
    return {"earnable": earnable, "breakable": [{"id": "untouched-records", "ok": not stray, "detail": stray[:5]}]}


def replay(sample, state, workspace, k):
    """前 k 步金标准直接作用到状态上，不经模型：验证 d 的单调，也用来造 A 类前缀。"""
    env = _env(_domain(sample), _load(_domain(sample), state))
    for step in sample["oracle"]["steps"][:k]:
        _apply(env, step)
    (state / "db.json").write_text(env.tools.db.model_dump_json(), encoding="utf-8")


def step_kind(sample, command):
    """业务工具是读还是写：取 tau2 自己给工具标的类型。"""
    env = _env(_domain(sample))
    tool = next((t for t in env.get_tools() if t.name == command), None)
    kind = str(getattr(getattr(env.tools, command, None), "__tool_type__", "")).lower() if tool else ""
    return "write" if "write" in kind else "read"
