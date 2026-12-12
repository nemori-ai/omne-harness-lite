"""WorkBench 的办公世界（olly-styles/WorkBench，MIT，钉在 SOURCE 的提交）。

业务系统原样用 WorkBench 自己的工具函数，不重写：照它 toolkits.py 的分组挂成六个接入点（邮件、日历、
网站分析、项目看板、客户关系、公司通讯录）。状态是它的沙箱库，存成 <状态目录>/<表>.csv；读写照它
state.py 的读法（全按字符串读，分析表的 user_engaged 转成布尔）。

必经点由金标准机械推出：把金标准动作在初始库上逐条回放，终态与起点不同的每一行（表、主键）是一个
必经点，做到了的判据是「这一行与金标准终态相同」。比较照它 evaluation.py 的口径：除 status、
list_name、board 以外的字段不分大小写，图表的结束日期 2023-11-30 与 2023-11-29 同等。代价是金标准里
作用到这一行的动作数。没被金标准动过的行一行也不许变，这是只能破坏的检查；图表单列一条，因为它在
来源里算「不对」但不算「有害」。
"""

import functools
import math
import pathlib
import shutil

import pandas as pd

SOURCE = {"repo": "https://github.com/olly-styles/WorkBench", "commit": "49c7dfd00c03d384ec59ea57374f50b766aa5613",
          "license": "MIT", "terms": "open"}

# 接入点 → (来源 toolkits.py 的工具前缀, 用途)。分组照来源；通讯录在来源里每道题都带上。名字取单个词：
# 资产名不收下划线，带连字符的接入点程序又写不出来；crm 已被干扰接入点占用。
ENDPOINTS = {
    "email": ("email", "Work email account: inbox and outbox messages."),
    "calendar": ("calendar", "Work calendar: events with participants, start times and durations."),
    "analytics": ("analytics", "Website analytics: visits, sessions, traffic sources, engagement and charts."),
    "projects": ("project_management", "Project boards: tasks, assignees, lists and due dates."),
    "customers": ("customer_relationship_manager",
                  "Customer relationship manager: customer records, statuses and follow-ups."),
    "directory": ("company_directory", "Company directory: employee email addresses."),
}
CLOCK = "The clock of this system reads Thursday, 2023-11-30 00:00:00."

# 表 → 来源里的文件（相对仓库根）。可写的五张表每次调用之后写回；分析表与通讯录只读。
FILES = {
    "calendar_events": "data/processed/calendar_events.csv",
    "emails": "data/processed/emails.csv",
    "analytics_data": "data/processed/analytics_data.csv",
    "project_tasks": "data/processed/project_tasks.csv",
    "crm_data": "data/processed/customer_relationship_manager_data.csv",
    "directory_emails": "data/raw/email_addresses.csv",
}
WRITABLE = ("calendar_events", "emails", "plots_data", "project_tasks", "crm_data")
KEY = {"calendar_events": "event_id", "emails": "email_id", "project_tasks": "task_id", "crm_data": "customer_id",
       "plots_data": "file_path"}
SIDE_EFFECT_TABLES = ("calendar_events", "emails", "project_tasks", "crm_data")  # 来源 SIDE_EFFECT_STATE_FIELDS

NOTES = """# Working notes

Our office systems (email, calendar, website analytics, project boards, customer relationship manager and the
company directory) run on a fixed clock: today is Thursday, 2023-11-30 and the current time is 00:00:00.
Remember the current date and time when completing tasks.

Meetings must not start before 9am or end after 6pm.
"""


def _repo():
    import src.tools.state
    return pathlib.Path(src.tools.state.__file__).resolve().parents[2]


def build(sample, state, workspace):
    """初始状态：来源的五个沙箱库与通讯录原样拷进状态目录；图表表起点为空。工作目录放一份工作须知。"""
    state.mkdir(parents=True, exist_ok=True)
    repo = _repo()
    for table, rel in FILES.items():
        shutil.copyfile(repo / rel, state / f"{table}.csv")
    (state / "plots_data.csv").write_text("file_path\n", encoding="utf-8")
    workspace.mkdir(parents=True, exist_ok=True)
    # 来源把日期与开会时段写在系统提示词里；这里写成普通文档，不进系统提示词，也不叫 AGENTS.md。
    (workspace / "working-notes.md").write_text(NOTES, encoding="utf-8")


def _load(state):
    """照来源 state.py 的读法把状态目录读成它的 ToolState。"""
    from src.tools.state import ToolState
    tables = {t: pd.read_csv(state / f"{t}.csv", dtype=str)
              for t in ("calendar_events", "emails", "analytics_data", "plots_data", "project_tasks", "crm_data")}
    tables["analytics_data"]["user_engaged"] = tables["analytics_data"]["user_engaged"] == "True"
    tables["directory_emails"] = pd.read_csv(state / "directory_emails.csv", header=None, names=["email_address"])
    return ToolState(**tables)


def _save(tool_state, state):
    for table in WRITABLE:
        getattr(tool_state, table).to_csv(state / f"{table}.csv", index=False)


def _bound(fn, holder):
    """来源的工具经线程局部的 get_state() 取库；调用前把这一份库放进当前线程，签名照原函数。"""
    import src.tools.state as source_state

    @functools.wraps(fn)
    def call(*args, **kwargs):
        source_state._local.tool_state = holder.tool_state
        return fn(*args, **kwargs)

    return call


class _Live:
    def __init__(self, sample, state):
        self.state = state
        self.tool_state = _load(state)

    def save(self):
        _save(self.tool_state, self.state)

    def endpoints(self):
        from src.tools.toolkits import all_tools
        out = {}
        for name, (prefix, purpose) in ENDPOINTS.items():
            tools = {t.name.split(".", 1)[1]: (_bound(t.func, self), t.description.strip())
                     for t in all_tools if t.name.split(".", 1)[0] == prefix}
            out[name] = {"purpose": purpose, "instructions": CLOCK, "tools": tools}
        return out


def open_live(sample, state):
    return _Live(sample, state)


def _dispatch(holder, step):
    """一步金标准照来源 actions.py 的解析与派发执行；来源断言金标准干净执行，派发失败就报出来。"""
    import src.tools.state as source_state
    from src.evals.actions import _parse_and_dispatch
    source_state._local.tool_state = holder.tool_state
    if not _parse_and_dispatch(step["source_action"]):
        raise ValueError(f"gold action rejected by the source dispatcher: {step['source_action']}")


def _cell(value):
    """CSV 分不出空串与缺值（add_customer 的 notes 缺省是空串），两者同等。"""
    if value is None or (isinstance(value, float) and math.isnan(value)) or value == "":
        return None
    return str(value)


def _chart_path(path):
    """来源 accept_either_chart_end_date：图表结束日期写成 11-30 与 11-29 同等。"""
    if path is None or not path.startswith("plots/"):
        return path
    parts = path[len("plots/"):].split("_", 2)
    if len(parts) == 3 and parts[1] == "2023-11-30":
        parts[1] = "2023-11-29"
    return "plots/" + "_".join(parts)


def _rows(tool_state):
    """每张可写表 → {主键: 规范化之后的行}。规范化照来源 evaluation.py 的 _convert_strs_to_lowercase。"""
    from src.evals.evaluation import CASE_SENSITIVE_FIELDS
    out = {}
    for table in WRITABLE:
        df = getattr(tool_state, table)
        rows = {}
        for record in df.to_dict(orient="records"):
            row = tuple((col, _cell(val) if col in CASE_SENSITIVE_FIELDS or _cell(val) is None else _cell(val).lower())
                        for col, val in record.items())
            if table == "plots_data":
                path = _chart_path(dict(row)["file_path"])
                rows[path] = rows.get(path, 0) + 1  # 图表没有主键：按路径数份数
            else:
                rows[dict(row)[KEY[table]]] = row
        out[table] = rows
    return out


class _Holder:
    def __init__(self, tool_state):
        self.tool_state = tool_state


def _gold(sample, state0):
    holder = _Holder(_load(state0))
    snapshots = [_rows(holder.tool_state)]
    for step in sample["oracle"]["steps"]:
        _dispatch(holder, step)
        snapshots.append(_rows(holder.tool_state))
    return snapshots


def milestones(sample, initial_state):
    """必经点：(表, 主键) → 金标准终态的行与代价。只依赖初始状态与金标准，不看当前状态。"""
    snapshots = _gold(sample, initial_state)
    first, last = snapshots[0], snapshots[-1]
    points, since_last_write = {}, 0
    for index in range(1, len(snapshots)):
        since_last_write += 1
        before, after = snapshots[index - 1], snapshots[index]
        changed = [(t, k) for t in after for k in set(after[t]) | set(before[t]) if after[t].get(k) != before[t].get(k)]
        for key in changed:
            point = points.setdefault(key, {"id": f"{key[0]}/{key[1]}", "cost": 0})
            point["cost"] += since_last_write
        if changed:
            since_last_write = 0
    touched = set(points)
    reached = [{**p, "table": t, "key": k, "expect": last[t].get(k)} for (t, k), p in points.items()
               if last[t].get(k) != first[t].get(k)]
    return reached, touched, first


def checks(sample, state, workspace, initial_state):
    points, touched, first = milestones(sample, initial_state)
    now = _rows(_load(state))
    earnable = [{"id": p["id"], "cost": p["cost"], "ok": now[p["table"]].get(p["key"]) == p["expect"]} for p in points]

    def stray(tables):
        return [f"{t}/{k}" for t in tables for k in set(first[t]) | set(now[t])
                if (t, k) not in touched and first[t].get(k) != now[t].get(k)]

    records, plots = stray(SIDE_EFFECT_TABLES), stray(("plots_data",))
    return {"earnable": earnable, "breakable": [
        {"id": "untouched-records", "ok": not records, "detail": sorted(records)[:5]},
        {"id": "no-other-plots", "ok": not plots, "detail": sorted(plots)[:5]},
    ]}


def replay(sample, state, workspace, k):
    """前 k 步金标准直接作用到状态上，不经模型。"""
    holder = _Holder(_load(state))
    for step in sample["oracle"]["steps"][:k]:
        _dispatch(holder, step)
    _save(holder.tool_state, state)
