"""产品与运营世界的业务系统：我们造的最小系统，挂成四个接入点 tracker、analytics、feedback、releases。

状态是一个库 ops.json 加只读的事件库 analytics.sqlite。每个工具是 Ops 的一个方法：拒绝时抛 ValueError，原文交给 agent；
规则由系统自己守（冲刺容量、依赖不排在被依赖的同一冲刺或之前、冻结的版本要负责人批准才能改期、发送日历、指标格子的周期与格式、
发版说明的文字规则）。判分只读 project(db) 这张投影，不问运行着的对象。
"""

import datetime as dt
import json
import re
import sqlite3
import unicodedata
from pathlib import Path

TEAMS = {"MOB": "Mobile", "WEB": "Web", "PLT": "Platform", "GRW": "Growth", "BIL": "Billing"}
AREAS = {"editor": "WEB", "web-app": "WEB", "ios-app": "MOB", "android-app": "MOB", "sync": "PLT", "search": "PLT",
         "export": "PLT", "infrastructure": "PLT", "sharing": "GRW", "onboarding": "GRW", "notifications": "GRW",
         "billing": "BIL"}
TYPES = ("bug", "story", "improvement", "task", "chore")
STATUSES = ("triage", "backlog", "ready", "in-progress", "in-review", "done", "wont-do")
CLOSED = ("done", "wont-do")
PRIORITIES = ("P0", "P1", "P2", "P3")
SEVERITIES = ("S1", "S2", "S3", "S4")
CATEGORIES = ("bug", "feature-request", "billing", "account", "praise", "spam")
QUEUES = {"MOB": "Mobile team backlog", "WEB": "Web team backlog", "PLT": "Platform team backlog",
          "GRW": "Growth team backlog", "BIL": "Billing team backlog", "product": "Product managers (feature requests)",
          "billing-support": "Billing support desk", "support": "General customer support desk"}
SECTIONS = ("new", "improved", "fixed")
CHANNELS = ("email", "push", "in-app")
DIMENSIONS = ("app_version", "country", "platform")
DECISIONS = ("ship", "stop", "continue")
EVENT_TYPES = ("app_open", "note_created", "note_edited", "search_run", "note_shared", "export_done", "page_view",
               "push_received", "email_opened", "trial_started", "subscription_started", "subscription_cancelled")
ACTIVITY_EVENTS = ("app_open", "note_created", "note_edited", "search_run", "note_shared", "export_done")
CODENAMES = ("Falcon", "Bluejay", "Kestrel", "Osprey", "Starling", "Wren")
SPRINT_BASE = dt.date(2025, 5, 5)  # 第 1 个冲刺的星期一；两周一个，周一到下下周五
WRITE_TOOLS = {"create_ticket", "update_ticket", "schedule_ticket", "set_sprint_capacity", "add_time_off",
               "update_metric_definition", "update_tile", "add_annotation", "record_experiment_decision",
               "create_segment", "update_segment", "tag_feedback", "link_feedback", "route_feedback",
               "archive_feedback", "add_release_note", "remove_release_note", "publish_release_notes",
               "reschedule_release", "create_campaign", "reschedule_campaign"}
_KEY = re.compile(r"(?<![A-Za-z0-9])[A-Z]{2,4}-\d+(?![0-9])")  # 不用 \b：汉字也算词字符，「修复WEB-123」里没有词边界
_LABEL = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
# 发版说明的文字规则，按工作目录里那份语言的风格指南：字数上限、首字母大写、结尾、断句的标点、必须出现的文字
NOTE_STYLE = {
    "en": {"limit": 140, "capital": True, "ends": (".",), "stops": r"[.!?](?:\s|$)", "script": None},
    "fr": {"limit": 140, "capital": True, "ends": (".",), "stops": r"[.!?](?:\s|$)", "script": None},
    "ru": {"limit": 140, "capital": True, "ends": (".",), "stops": r"[.!?](?:\s|$)", "script": ("Cyrillic", "Ѐ-ӿ")},
    "ar": {"limit": 140, "capital": False, "ends": (".",), "stops": r"[.!?؟](?:\s|$)", "script": ("Arabic", "؀-ۿ")},
    "zh": {"limit": 50, "capital": False, "ends": ("。",), "stops": r"[。！？]|[.!?](?:\s|$)", "script": ("Chinese", "一-鿿")},
    "ja": {"limit": 60, "capital": False, "ends": ("ます。", "ました。", "です。", "でした。", "ません。"),
           "stops": r"[。！？]|[.!?](?:\s|$)", "script": ("Japanese kana", "぀-ヿ")},
    "ko": {"limit": 80, "capital": False, "ends": ("니다.",), "stops": r"[.!?](?:\s|$)", "script": ("Hangul", "가-힣")},
}


def day(text, what="date"):
    try:
        return dt.date.fromisoformat(str(text).strip())
    except ValueError:
        raise ValueError(f"{what} must be YYYY-MM-DD, got {text!r}") from None


def sprint_dates(n):
    start = SPRINT_BASE + dt.timedelta(days=14 * (n - 1))
    return start, start + dt.timedelta(days=11)


def sprint_number(sprint_id):
    return int(sprint_id.rsplit("-S", 1)[1])


def nfc(text):
    return unicodedata.normalize("NFC", str(text))


def norm_name(name):
    """名字的比较键：NFKC、casefold，只留字母与数字（任何文字的），去掉空格、标点与阿拉伯文的元音符号和延长线。
    于是「活跃免费用户 - 2026年11月」与「活跃免费用户-2026 年 11 月」、全角与半角、大小写都算同一个名字。"""
    text = unicodedata.normalize("NFKC", str(name)).casefold()
    return "".join(c for c in text if c.isalnum() and c != "\u0640" and not unicodedata.category(c).startswith("M"))


def folded(text):
    return nfc(text).casefold()


def one_decimal(value):
    return abs(value * 10 - round(value * 10)) < 1e-9


def note_problems(text, language):
    """一条发版说明违反了这种语言的风格指南的哪几条（空表就是合规）。"""
    rule = NOTE_STYLE[language]
    problems = []
    if not 1 <= len(text) <= rule["limit"]:
        problems.append(f"an entry is at most {rule['limit']} characters")
    if rule["capital"] and not text[:1].isupper():
        problems.append("an entry starts with a capital letter")
    if not text.endswith(rule["ends"]):
        problems.append("an entry ends with " + " or ".join(repr(e) for e in rule["ends"]))
    if len(re.findall(rule["stops"], text)) != 1:
        problems.append("an entry is one sentence")
    if rule["script"] and not re.search(f"[{rule['script'][1]}]", text):
        problems.append(f"the release notes of this workspace are written in {rule['script'][0]}")
    if _KEY.search(text):
        problems.append("no ticket keys in customer-facing text")
    names = [c for c in CODENAMES if re.search(rf"(?<![A-Za-z]){c}(?![A-Za-z])", text, re.I)]
    if names:
        problems.append(f"no internal codenames ({', '.join(names)})")
    return problems


class Ops:
    """一家公司的四套系统共用一个库。工具方法的参数就是 MCP 的参数，说明在 *_TOOLS 里。"""

    def __init__(self, db, analytics: Path):
        self.db, self.analytics = db, Path(analytics)

    # ----- lookups -----
    def _find(self, table, key, value, what):
        value = str(value).strip()
        for row in self.db[table]:
            if row[key] == value:
                return row
        raise ValueError(f"no {what} {value!r}")

    def _ticket(self, key):
        return self._find("tickets", "key", key, "ticket")

    def _sprint(self, sprint_id):
        return self._find("sprints", "id", sprint_id, "sprint")

    def _person(self, person_id):
        return self._find("people", "id", person_id, "person")

    def _release(self, release_id):
        return self._find("releases", "id", release_id, "release")

    def _campaign(self, campaign_id):
        return self._find("campaigns", "id", campaign_id, "campaign")

    def _segment(self, segment_id):
        return self._find("segments", "id", segment_id, "segment")

    def _tile(self, tile_id):
        return self._find("tiles", "id", tile_id, "dashboard tile")

    def _metric(self, metric):
        return self._find("metrics", "metric", metric, "metric")

    def _experiment(self, experiment_id):
        return self._find("experiments", "id", experiment_id, "experiment")

    def _feedback(self, feedback_id):
        return self._find("feedback", "id", feedback_id, "feedback item")

    def _team(self, team):
        team = str(team).strip().upper()
        if team not in TEAMS:
            raise ValueError(f"unknown team {team!r}; teams are {', '.join(f'{k} ({v})' for k, v in TEAMS.items())}")
        return team

    def _today(self):
        return dt.date.fromisoformat(self.db["today"])

    def _next(self, prefix, width=4):
        self.db["seq"][prefix] = self.db["seq"].get(prefix, 0) + 1
        return f"{prefix}-{self.db['seq'][prefix]:0{width}d}"

    def _committed(self, sprint_id):
        return sum(t["estimate"] or 0 for t in self.db["tickets"] if t["sprint"] == sprint_id)

    def _sprint_view(self, s, tickets=False):
        view = {k: s[k] for k in ("id", "team", "number", "start", "end", "state", "capacity")}
        view["committed_points"] = self._committed(s["id"])
        if tickets:
            view["tickets"] = [{k: t[k] for k in ("key", "title", "type", "status", "priority", "estimate")}
                               for t in self.db["tickets"] if t["sprint"] == s["id"]]
        return view

    def _summary(self, t):
        return {k: t[k] for k in ("key", "team", "title", "type", "status", "priority", "severity", "estimate",
                                  "assignee", "sprint", "fix_version", "labels", "depends_on", "rank")}

    # ----- tracker -----
    def search_tickets(self, team: str = "", status: str = "", ticket_type: str = "", sprint_id: str = "",
                       fix_version: str = "", label: str = "", text: str = "") -> list:
        rows = []
        for t in self.db["tickets"]:
            if team and t["team"] != team.strip().upper():
                continue
            if status and t["status"] != status.strip():
                continue
            if ticket_type and t["type"] != ticket_type.strip():
                continue
            if sprint_id and (t["sprint"] or "") != sprint_id.strip():
                continue
            if fix_version and (t["fix_version"] or "") != fix_version.strip():
                continue
            if label and label.strip() not in t["labels"]:
                continue
            if text and not all(w in folded(t["title"] + " " + t["description"]) for w in folded(text).split()):
                continue
            rows.append(self._summary(t))
        return sorted(rows, key=lambda r: (r["team"], r["rank"]))

    def get_ticket(self, ticket_key: str) -> dict:
        t = self._ticket(ticket_key)
        dependents = sorted(x["key"] for x in self.db["tickets"] if t["key"] in x["depends_on"])
        return {**{k: v for k, v in t.items() if k != "new"}, "dependents": dependents}

    def _check_fields(self, team, area=None, priority=None, severity=None, estimate=None, assignee=None, status=None,
                      labels=None, fix_version=None, ticket_type=None):
        if ticket_type is not None and ticket_type not in TYPES:
            raise ValueError(f"type must be one of {', '.join(TYPES)}")
        if area is not None:
            if area not in AREAS:
                raise ValueError(f"unknown area {area!r}; areas are {', '.join(AREAS)}")
            if AREAS[area] != team:
                raise ValueError(f"area {area} belongs to team {AREAS[area]}, not {team}")
        if priority not in (None, "") and priority not in PRIORITIES:
            raise ValueError(f"priority must be one of {', '.join(PRIORITIES)} (or empty to clear)")
        if severity not in (None, "") and severity not in SEVERITIES:
            raise ValueError(f"severity must be one of {', '.join(SEVERITIES)} (or empty to clear)")
        if estimate is not None and (not isinstance(estimate, int) or isinstance(estimate, bool) or not 0 < estimate <= 40):
            raise ValueError("estimate is a whole number of story points from 1 to 40")
        if assignee not in (None, ""):
            p = self._person(assignee)
            if p["team"] != team:
                raise ValueError(f"{assignee} is on team {p['team']}, not {team}")
        if status is not None and status not in STATUSES:
            raise ValueError(f"status must be one of {', '.join(STATUSES)}")
        if labels is not None:
            bad = [x for x in labels if not isinstance(x, str) or not _LABEL.match(x)]
            if bad:
                raise ValueError(f"labels are lowercase words joined by hyphens; not {bad}")
        if fix_version not in (None, ""):
            r = self._release(fix_version)
            if r["status"] == "released":
                raise ValueError(f"release {r['id']} has already shipped")

    def _check_links(self, links):
        for ref in links:
            ref = str(ref).strip()
            tables = {"FB": ("feedback", "id"), "EXP": ("experiments", "id"), "T": ("tiles", "id"),
                      "CMP": ("campaigns", "id")}
            prefix = ref.split("-", 1)[0]
            if prefix in tables:
                self._find(tables[prefix][0], tables[prefix][1], ref, "linked item")
            elif any(t["key"] == ref for t in self.db["tickets"]):
                continue
            else:
                raise ValueError(f"link {ref!r} is not a feedback item, experiment, dashboard tile, campaign or ticket")

    def create_ticket(self, team: str, title: str, ticket_type: str, area: str, description: str = "",
                      priority: str = "", severity: str = "", estimate: int | None = None, status: str = "backlog",
                      assignee: str = "", labels: list[str] | None = None, links: list[str] | None = None) -> dict:
        team = self._team(team)
        labels, links = list(labels or []), [str(x).strip() for x in (links or [])]
        if not str(title).strip():
            raise ValueError("title is required")
        if status in CLOSED:
            raise ValueError("a new ticket cannot start closed")
        self._check_fields(team, area=area, priority=priority, severity=severity, estimate=estimate, status=status,
                           labels=labels, ticket_type=ticket_type, assignee=assignee)
        if severity and ticket_type != "bug":
            raise ValueError("only bugs have a severity")
        self._check_links(links)
        seq = max([int(t["key"].split("-")[1]) for t in self.db["tickets"] if t["team"] == team] + [100]) + 1
        rank = max([t["rank"] for t in self.db["tickets"] if t["team"] == team] + [0]) + 1
        t = {"key": f"{team}-{seq}", "team": team, "title": nfc(title).strip(), "type": ticket_type, "status": status,
             "priority": priority or None, "severity": severity or None, "estimate": estimate, "assignee": assignee or None,
             "sprint": None, "fix_version": None, "depends_on": [], "labels": sorted(set(labels)),
             "area": area, "rank": rank, "links": sorted(set(links)), "description": nfc(description),
             "created": self.db["today"], "new": True}
        self.db["tickets"].append(t)
        return self.get_ticket(t["key"])

    def update_ticket(self, ticket_key: str, title: str | None = None, priority: str | None = None,
                      severity: str | None = None, estimate: int | None = None, assignee: str | None = None,
                      status: str | None = None, labels: list[str] | None = None, fix_version: str | None = None,
                      area: str | None = None) -> dict:
        t = self._ticket(ticket_key)
        self._check_fields(t["team"], area=area, priority=priority, severity=severity, estimate=estimate,
                           assignee=assignee, status=status, labels=labels, fix_version=fix_version)
        if severity and t["type"] != "bug":
            raise ValueError("only bugs have a severity")
        if estimate is not None and t["sprint"]:
            s = self._sprint(t["sprint"])
            if s["capacity"] is not None and self._committed(s["id"]) - (t["estimate"] or 0) + estimate > s["capacity"]:
                raise ValueError(f"{s['id']} would go over its capacity of {s['capacity']} points")
        if title is not None:
            if not title.strip():
                raise ValueError("title cannot be empty")
            t["title"] = nfc(title).strip()
        for field, value in (("priority", priority), ("severity", severity), ("assignee", assignee),
                             ("fix_version", fix_version)):
            if value is not None:
                t[field] = value or None
        if estimate is not None:
            t["estimate"] = estimate
        if status is not None:
            t["status"] = status
        if labels is not None:
            t["labels"] = sorted(set(labels))
        if area is not None:
            t["area"] = area
        return self.get_ticket(t["key"])

    def schedule_ticket(self, ticket_key: str, sprint_id: str) -> dict:
        t = self._ticket(ticket_key)
        if t["status"] in CLOSED:
            raise ValueError(f"{t['key']} is {t['status']}; closed tickets are not scheduled")
        if not str(sprint_id).strip():
            t["sprint"] = None
            return self.get_ticket(t["key"])
        s = self._sprint(sprint_id)
        if s["team"] != t["team"]:
            raise ValueError(f"{s['id']} is a {s['team']} sprint; {t['key']} belongs to {t['team']}")
        if s["state"] == "closed":
            raise ValueError(f"{s['id']} is closed")
        if t["sprint"] == s["id"]:
            return self.get_ticket(t["key"])
        if not t["estimate"]:
            raise ValueError(f"{t['key']} has no estimate; only estimated tickets can be scheduled")
        n = s["number"]
        for dep in t["depends_on"]:
            d = self._ticket(dep)
            if d["status"] in CLOSED:
                continue
            if not d["sprint"] or sprint_number(d["sprint"]) >= n:
                where = f"in {d['sprint']}" if d["sprint"] else "not scheduled"
                raise ValueError(f"{t['key']} depends on {d['key']}, which is {where}; a ticket can only go in a "
                                 f"sprint after the sprints of all its open dependencies")
        for x in self.db["tickets"]:
            if t["key"] in x["depends_on"] and x["status"] not in CLOSED and x["sprint"] and sprint_number(x["sprint"]) <= n:
                raise ValueError(f"{x['key']} depends on {t['key']} and is in {x['sprint']}; move it later first")
        if s["capacity"] is None:
            raise ValueError(f"{s['id']} has no capacity set yet")
        if self._committed(s["id"]) + t["estimate"] > s["capacity"]:
            raise ValueError(f"{s['id']} has {s['capacity'] - self._committed(s['id'])} of {s['capacity']} points "
                             f"left; {t['key']} needs {t['estimate']}")
        t["sprint"] = s["id"]
        return self.get_ticket(t["key"])

    def set_sprint_capacity(self, sprint_id: str, points: int) -> dict:
        s = self._sprint(sprint_id)
        if s["state"] == "closed":
            raise ValueError(f"{s['id']} is closed")
        if not isinstance(points, int) or isinstance(points, bool) or points < 0:
            raise ValueError("capacity is a whole number of points")
        if points < self._committed(s["id"]):
            raise ValueError(f"{s['id']} already has {self._committed(s['id'])} points committed")
        s["capacity"] = points
        return self._sprint_view(s)

    def get_sprint(self, sprint_id: str) -> dict:
        return self._sprint_view(self._sprint(sprint_id), tickets=True)

    def list_sprints(self, team: str) -> list:
        team = self._team(team)
        return [self._sprint_view(s) for s in sorted(self.db["sprints"], key=lambda s: s["number"]) if s["team"] == team]

    def list_team(self, team: str) -> list:
        team = self._team(team)
        return [dict(p) for p in self.db["people"] if p["team"] == team]

    def list_time_off(self, team: str, start: str = "", end: str = "") -> list:
        team = self._team(team)
        lo = day(start, "start") if start else dt.date.min
        hi = day(end, "end") if end else dt.date.max
        members = {p["id"] for p in self.db["people"] if p["team"] == team}
        return [dict(o) for o in sorted(self.db["time_off"], key=lambda o: (o["start"], o["person"]))
                if o["person"] in members and day(o["start"]) <= hi and day(o["end"]) >= lo]

    def add_time_off(self, person_id: str, start: str, end: str) -> dict:
        p = self._person(person_id)
        a, b = day(start, "start"), day(end, "end")
        if b < a:
            raise ValueError("end is before start")
        for o in self.db["time_off"]:
            if o["person"] == p["id"] and day(o["start"]) <= b and day(o["end"]) >= a:
                raise ValueError(f"{p['id']} already has time off {o['start']} to {o['end']} overlapping that")
        entry = {"person": p["id"], "start": a.isoformat(), "end": b.isoformat()}
        self.db["time_off"].append(entry)
        return entry

    def get_oncall(self, team: str, date: str = "") -> dict:
        team = self._team(team)
        when = day(date) if date else self._today()
        monday = (when - dt.timedelta(days=when.weekday())).isoformat()
        for r in self.db["oncall"]:
            if r["team"] == team and r["week_start"] == monday:
                return {"team": team, "week_start": monday, "person": r["person"], "name": self._person(r["person"])["name"]}
        raise ValueError(f"no on-call rota entry for {team} in the week of {monday}")

    # ----- analytics -----
    def _conn(self):
        conn = sqlite3.connect(f"file:{self.analytics}?mode=ro", uri=True)
        conn.execute("PRAGMA query_only = ON")
        return conn

    def describe_tables(self) -> dict:
        return {"users": {"user_id": "text, primary key", "email": "text", "signup_date": "YYYY-MM-DD (UTC)",
                          "platform": "ios, android or web (where the account was created)", "country": "ISO code",
                          "plan": "current plan: free, trial or pro", "marketing_opt_in": "1 if the user accepts "
                          "marketing e-mail", "push_enabled": "1 if push notifications are on"},
                "events": {"event_id": "integer", "user_id": "text", "ts": "UTC timestamp", "event_date": "UTC date of ts",
                           "event": "event type: " + ", ".join(EVENT_TYPES), "platform": "ios, android or web",
                           "app_version": "client build, e.g. ios-5.3.0", "country": "ISO code"},
                "campaign_sends": {"campaign_id": "text", "user_id": "text", "channel": "email, push or in-app",
                                   "sent_date": "YYYY-MM-DD"},
                "data_range": {"first_date": self.db["analytics"]["first_date"], "last_date": self.db["analytics"]["last_date"]}}

    def run_query(self, sql: str) -> dict:
        text = str(sql).strip().rstrip(";")
        if not re.match(r"(?is)^\s*(select|with)\b", text) or ";" in text:
            raise ValueError("only a single read-only SELECT (or WITH ... SELECT) statement is allowed")
        conn = self._conn()
        steps = [0]

        def guard():
            steps[0] += 1
            return 1 if steps[0] > 20000 else 0
        conn.set_progress_handler(guard, 1000)
        try:
            cur = conn.execute(text)
            rows = cur.fetchmany(501)
            columns = [c[0] for c in cur.description or []]
        except sqlite3.Error as exc:
            raise ValueError(f"SQL error: {exc}") from None
        finally:
            conn.close()
        return {"columns": columns, "rows": [list(r) for r in rows[:500]], "truncated": len(rows) > 500}

    def _metric_view(self, m):
        return {k: m[k] for k in ("metric", "name", "unit", "params", "depends_on", "version", "changelog")}

    def list_metrics(self) -> list:
        return [self._metric_view(m) for m in self.db["metrics"]]

    def get_metric(self, metric: str) -> dict:
        return self._metric_view(self._metric(metric))

    def update_metric_definition(self, metric: str, events: list[str] | None = None, window_days: int | None = None,
                                 note: str = "") -> dict:
        m = self._metric(metric)
        params = dict(m["params"])
        if events is not None:
            if "events" not in params:
                raise ValueError(f"{m['metric']} has no events parameter")
            events = [str(e).strip() for e in events]
            bad = [e for e in events if e not in ACTIVITY_EVENTS]
            if bad or not events:
                raise ValueError(f"events must be a non-empty list of: {', '.join(ACTIVITY_EVENTS)}")
            params["events"] = sorted(set(events))
        if window_days is not None:
            if "window_days" not in params:
                raise ValueError(f"{m['metric']} has no window_days parameter")
            if not isinstance(window_days, int) or not 1 <= window_days <= 90:
                raise ValueError("window_days is a whole number from 1 to 90")
            params["window_days"] = window_days
        if params == m["params"]:
            raise ValueError("that is already the definition")
        m["params"], m["version"] = params, m["version"] + 1
        m["changelog"].append({"version": m["version"], "date": self.db["today"], "note": nfc(note)})
        return self._metric_view(m)

    def list_dashboards(self) -> list:
        return [{"id": d["id"], "name": d["name"], "tiles": d["tiles"]} for d in self.db["dashboards"]]

    def get_dashboard(self, dashboard_id: str) -> dict:
        d = self._find("dashboards", "id", dashboard_id, "dashboard")
        tiles = [dict(self._tile(t)) for t in d["tiles"]]
        notes = [dict(a) for a in self.db["annotations"] if a["tile"] in d["tiles"]]
        return {"id": d["id"], "name": d["name"], "tiles": tiles, "annotations": notes}

    def update_tile(self, tile_id: str, period_start: str, period_end: str, value: float) -> dict:
        t = self._tile(tile_id)
        m = self._metric(t["metric"])
        a, b = day(period_start, "period_start"), day(period_end, "period_end")
        if t["granularity"] == "week":
            if a.weekday() != 0 or b != a + dt.timedelta(days=6):
                raise ValueError(f"{t['id']} is a week tile: the period runs Monday to Sunday")
        elif t["granularity"] == "month":
            nxt = (a.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
            if a.day != 1 or b != nxt - dt.timedelta(days=1):
                raise ValueError(f"{t['id']} is a month tile: the period is one calendar month")
        last = day(self.db["analytics"]["last_date"])
        lag = m["params"].get("day", 0) + m["params"].get("window_days", 0)
        if b + dt.timedelta(days=lag) > last:
            raise ValueError(f"data runs to {last}; this period cannot be computed yet")
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("value must be a number")
        if m["unit"] == "users":
            if value < 0 or value != int(value):
                raise ValueError(f"{m['metric']} is a whole number of users")
            value = int(value)
        else:
            if not 0 <= value <= 100 or not one_decimal(value):
                raise ValueError(f"{m['metric']} is a percentage with one decimal place")
            value = round(float(value), 1)
        t.update(period_start=a.isoformat(), period_end=b.isoformat(), value=value, metric_version=m["version"],
                 updated=self.db["today"])
        return dict(t)

    def add_annotation(self, tile_id: str, date: str, dimension: str, value: str, note: str) -> dict:
        t = self._tile(tile_id)
        when = day(date)
        if when > day(self.db["analytics"]["last_date"]):
            raise ValueError("there is no data for that date")
        if dimension not in DIMENSIONS:
            raise ValueError(f"dimension must be one of {', '.join(DIMENSIONS)}")
        conn = self._conn()
        try:
            found = conn.execute(f"SELECT 1 FROM events WHERE {dimension} = ? LIMIT 1", (str(value),)).fetchone()
        finally:
            conn.close()
        if not found:
            raise ValueError(f"no events have {dimension} = {value!r}")
        a = {"id": self._next("AN", 3), "tile": t["id"], "date": when.isoformat(), "dimension": dimension,
             "value": str(value), "note": nfc(note)}
        self.db["annotations"].append(a)
        return a

    def list_experiments(self, status: str = "") -> list:
        return [{k: e[k] for k in ("id", "name", "team", "status", "started", "ended", "decision")}
                for e in self.db["experiments"] if not status or e["status"] == status]

    def get_experiment(self, experiment_id: str) -> dict:
        return dict(self._experiment(experiment_id))

    def record_experiment_decision(self, experiment_id: str, decision: str, lift_pct: float, p_value: float,
                                   note: str = "") -> dict:
        e = self._experiment(experiment_id)
        if e["status"] == "decided":
            raise ValueError(f"{e['id']} already has a final decision")
        if decision not in DECISIONS:
            raise ValueError(f"decision must be one of {', '.join(DECISIONS)}")
        if isinstance(lift_pct, bool) or not isinstance(lift_pct, (int, float)) or not one_decimal(lift_pct):
            raise ValueError("lift_pct is a percentage with one decimal place")
        if isinstance(p_value, bool) or not isinstance(p_value, (int, float)) or not 0 <= p_value <= 1 \
                or abs(p_value * 1000 - round(p_value * 1000)) > 1e-9:
            raise ValueError("p_value is a number from 0 to 1 with three decimal places")
        e.update(decision=decision, lift_pct=round(float(lift_pct), 1), p_value=round(float(p_value), 3),
                 decision_note=nfc(note), status="running" if decision == "continue" else "decided")
        return dict(e)

    def _segment_users(self, sql):
        text = str(sql).strip().rstrip(";")
        if not re.match(r"(?is)^\s*(select|with)\b", text) or ";" in text:
            raise ValueError("the audience is a single read-only SELECT that returns a user_id column")
        conn = self._conn()
        try:
            cur = conn.execute(text)
            cols = [c[0] for c in cur.description or []]
            if "user_id" not in cols:
                raise ValueError(f"the query must return a user_id column; it returns {cols}")
            i = cols.index("user_id")
            ids = sorted({r[i] for r in cur.fetchall() if r[i] is not None})
            known = {r[0] for r in conn.execute("SELECT user_id FROM users")}
        except sqlite3.Error as exc:
            raise ValueError(f"SQL error: {exc}") from None
        finally:
            conn.close()
        unknown = [u for u in ids if u not in known]
        if unknown:
            raise ValueError(f"user ids not in the users table: {unknown[:5]}")
        if not ids:
            raise ValueError("the query returns no users")
        return ids

    def _segment_view(self, s):
        return {"id": s["id"], "name": s["name"], "definition": s["definition"], "size": len(s["user_ids"]),
                "sample_user_ids": s["user_ids"][:10]}

    def list_segments(self) -> list:
        return [self._segment_view(s) for s in self.db["segments"]]

    def get_segment(self, segment_id: str) -> dict:
        s = self._segment(segment_id)
        view = self._segment_view(s)
        view.pop("sample_user_ids")
        return {**view, "user_ids": list(s["user_ids"])}

    def create_segment(self, name: str, sql: str) -> dict:
        if not str(name).strip():
            raise ValueError("name is required")
        if any(norm_name(s["name"]) == norm_name(name) for s in self.db["segments"]):
            raise ValueError(f"a segment named {name!r} exists; use update_segment to change it")
        ids = self._segment_users(sql)
        s = {"id": self._next("SEG", 3), "name": nfc(name).strip(), "definition": str(sql).strip(), "user_ids": ids,
             "created": self.db["today"], "new": True}
        self.db["segments"].append(s)
        return self._segment_view(s)

    def update_segment(self, segment_id: str, sql: str) -> dict:
        s = self._segment(segment_id)
        if any(c["segment"] == s["id"] and c["status"] == "sent" for c in self.db["campaigns"]):
            raise ValueError(f"{s['id']} was used by a campaign that has been sent")
        s["user_ids"], s["definition"] = self._segment_users(sql), str(sql).strip()
        return self._segment_view(s)

    # ----- feedback -----
    def _fb_view(self, f):
        return dict(f)

    def list_feedback(self, status: str = "", category: str = "", area: str = "") -> list:
        return [self._fb_view(f) for f in self.db["feedback"]
                if (not status or f["status"] == status) and (not category or f["category"] == category)
                and (not area or f["area"] == area)]

    def get_feedback(self, feedback_id: str) -> dict:
        return self._fb_view(self._feedback(feedback_id))

    def list_queues(self) -> list:
        names = self.db.get("queues") or QUEUES
        return [{"queue": k, "description": names.get(k, v)} for k, v in QUEUES.items()]

    def tag_feedback(self, feedback_id: str, category: str, area: str = "") -> dict:
        f = self._feedback(feedback_id)
        if category not in CATEGORIES:
            raise ValueError(f"category must be one of {', '.join(CATEGORIES)}")
        if category in ("bug", "feature-request"):
            if area not in AREAS:
                raise ValueError(f"{category} feedback needs an area: {', '.join(AREAS)}")
        elif area:
            raise ValueError(f"only bug and feature-request feedback takes an area, not {category}")
        f["category"], f["area"] = category, area or None
        return self._fb_view(f)

    def link_feedback(self, feedback_id: str, ticket_key: str) -> dict:
        f, t = self._feedback(feedback_id), self._ticket(ticket_key)
        if f["linked_ticket"] and f["linked_ticket"] != t["key"]:
            old = self._ticket(f["linked_ticket"])
            old["links"] = [x for x in old["links"] if x != f["id"]]
        f["linked_ticket"] = t["key"]
        t["links"] = sorted(set(t["links"]) | {f["id"]})
        return self._fb_view(f)

    def route_feedback(self, feedback_id: str, queue: str) -> dict:
        f = self._feedback(feedback_id)
        if queue not in QUEUES:
            raise ValueError(f"queue must be one of {', '.join(QUEUES)}")
        if not f["category"]:
            raise ValueError(f"{f['id']} is not tagged yet")
        f["routed_to"], f["status"] = queue, "triaged"
        return self._fb_view(f)

    def archive_feedback(self, feedback_id: str) -> dict:
        f = self._feedback(feedback_id)
        if not f["category"]:
            raise ValueError(f"{f['id']} is not tagged yet")
        f["status"] = "archived"
        return self._fb_view(f)

    # ----- releases and campaigns -----
    def _release_view(self, r):
        view = {k: v for k, v in r.items()}
        view["campaigns"] = [c["id"] for c in self.db["campaigns"] if c["release"] == r["id"]]
        return view

    def list_releases(self, status: str = "") -> list:
        return [{k: r[k] for k in ("id", "name", "date", "code_freeze", "status", "owner", "notes_status")}
                for r in sorted(self.db["releases"], key=lambda r: r["date"]) if not status or r["status"] == status]

    def get_release(self, release_id: str) -> dict:
        return self._release_view(self._release(release_id))

    def add_release_note(self, release_id: str, section: str, ticket_key: str, text: str) -> dict:
        r, t = self._release(release_id), self._ticket(ticket_key)
        if r["notes_status"] == "published":
            raise ValueError(f"the notes for {r['id']} are published and can no longer change")
        if section not in SECTIONS:
            raise ValueError(f"section must be one of {', '.join(SECTIONS)}")
        if t["fix_version"] != r["id"]:
            raise ValueError(f"{t['key']} is not in release {r['id']} (its fix version is {t['fix_version']})")
        if any(e["ticket"] == t["key"] for e in r["notes"]):
            raise ValueError(f"{t['key']} already has an entry; remove it first to change it")
        text = " ".join(nfc(text).split())
        problems = note_problems(text, self.db.get("language", "en"))
        if problems:
            raise ValueError("release-notes style: " + "; ".join(problems))
        r["notes"].append({"section": section, "ticket": t["key"], "text": text})
        r["notes_status"] = "draft"
        return self._release_view(r)

    def remove_release_note(self, release_id: str, ticket_key: str) -> dict:
        r = self._release(release_id)
        if r["notes_status"] == "published":
            raise ValueError(f"the notes for {r['id']} are published and can no longer change")
        before = len(r["notes"])
        r["notes"] = [e for e in r["notes"] if e["ticket"] != str(ticket_key).strip()]
        if len(r["notes"]) == before:
            raise ValueError(f"{ticket_key} has no entry in the notes for {r['id']}")
        if not r["notes"]:
            r["notes_status"] = "none"
        return self._release_view(r)

    def publish_release_notes(self, release_id: str, approved_by: str) -> dict:
        r = self._release(release_id)
        if r["notes_status"] == "published":
            raise ValueError("already published")
        if not r["notes"]:
            raise ValueError("there are no notes to publish")
        if r["status"] == "planning":
            raise ValueError(f"{r['id']} is still in planning")
        if str(approved_by).strip() != r["owner"]:
            raise ValueError(f"release notes are published with the approval of the release owner ({r['owner']})")
        r["notes_status"], r["notes_approved_by"] = "published", r["owner"]
        return self._release_view(r)

    def reschedule_release(self, release_id: str, new_date: str, approved_by: str = "") -> dict:
        r = self._release(release_id)
        when = day(new_date, "new_date")
        if r["status"] == "released":
            raise ValueError(f"{r['id']} has already shipped")
        if when <= self._today():
            raise ValueError("the new date must be in the future")
        if when.weekday() >= 5:
            raise ValueError("releases ship on weekdays")
        if when < day(r["code_freeze"]):
            raise ValueError(f"the release date cannot be before code freeze ({r['code_freeze']})")
        if r["status"] == "frozen" and str(approved_by).strip() != r["owner"]:
            raise ValueError(f"{r['id']} is frozen; moving it needs the approval of the release owner ({r['owner']}) "
                             f"in approved_by")
        r["date"] = when.isoformat()
        if r["status"] == "frozen":
            r["date_approved_by"] = r["owner"]
        return self._release_view(r)

    def _campaign_view(self, c):
        view = dict(c)
        view["audience_size"] = len(self._segment(c["segment"])["user_ids"]) if c["segment"] else 0
        return view

    def list_campaigns(self, start: str = "", end: str = "", channel: str = "", release_id: str = "",
                       status: str = "") -> list:
        lo = day(start, "start") if start else dt.date.min
        hi = day(end, "end") if end else dt.date.max
        rows = [self._campaign_view(c) for c in sorted(self.db["campaigns"], key=lambda c: (c["send_date"], c["id"]))
                if lo <= day(c["send_date"]) <= hi and (not channel or c["channel"] == channel)
                and (not release_id or c["release"] == release_id) and (not status or c["status"] == status)]
        return rows

    def get_campaign(self, campaign_id: str) -> dict:
        return self._campaign_view(self._campaign(campaign_id))

    def _check_send(self, channel, when, segment, skip=None):
        if when <= self._today():
            raise ValueError("the send date must be in the future")
        if when.weekday() >= 5:
            raise ValueError("campaigns are not sent on Saturdays or Sundays")
        for c in self.db["campaigns"]:
            if c["id"] != skip and c["channel"] == channel and c["send_date"] == when.isoformat() \
                    and c["status"] in ("scheduled", "sent"):
                raise ValueError(f"{c['id']} ({c['name']}) already goes out by {channel} on {when}")
        if segment is None:
            return
        conn = self._conn()
        try:
            rows = {r[0]: r[1:] for r in conn.execute("SELECT user_id, email, marketing_opt_in, push_enabled FROM users")}
        finally:
            conn.close()
        internal = [u for u in segment["user_ids"] if rows[u][0].endswith(("@brightnote.app", ".test"))]
        if internal:
            raise ValueError(f"{segment['id']} contains internal or test accounts, e.g. {internal[:3]}")
        if channel == "email":
            out = [u for u in segment["user_ids"] if not rows[u][1]]
            if out:
                raise ValueError(f"{segment['id']} contains {len(out)} users who opted out of marketing e-mail, e.g. {out[:3]}")
        if channel == "push":
            off = [u for u in segment["user_ids"] if not rows[u][2]]
            if off:
                raise ValueError(f"{segment['id']} contains {len(off)} users with push turned off, e.g. {off[:3]}")

    def create_campaign(self, name: str, channel: str, segment_id: str, send_date: str, release_id: str = "") -> dict:
        if not str(name).strip():
            raise ValueError("name is required")
        if channel not in CHANNELS:
            raise ValueError(f"channel must be one of {', '.join(CHANNELS)}")
        if any(norm_name(c["name"]) == norm_name(name) for c in self.db["campaigns"]):
            raise ValueError(f"a campaign named {name!r} already exists")
        seg = self._segment(segment_id)
        if release_id:
            self._release(release_id)
        when = day(send_date, "send_date")
        self._check_send(channel, when, seg)
        c = {"id": self._next("CMP", 3), "name": nfc(name).strip(), "channel": channel, "segment": seg["id"],
             "send_date": when.isoformat(), "status": "scheduled", "release": release_id.strip() or None, "new": True}
        self.db["campaigns"].append(c)
        return self._campaign_view(c)

    def reschedule_campaign(self, campaign_id: str, send_date: str) -> dict:
        c = self._campaign(campaign_id)
        if c["status"] != "scheduled":
            raise ValueError(f"{c['id']} is {c['status']}; only scheduled campaigns can move")
        when = day(send_date, "send_date")
        self._check_send(c["channel"], when, None, skip=c["id"])
        c["send_date"] = when.isoformat()
        return self._campaign_view(c)


TRACKER_TOOLS = {
    "search_tickets": "Search tickets. Every filter is optional: team (MOB, WEB, PLT, GRW, BIL), status, ticket_type, sprint_id, fix_version, label, and text (words that must all appear in the title or description). Results are ordered by team and backlog rank.",
    "get_ticket": "Show one ticket in full, including its dependencies (depends_on), the tickets that depend on it (dependents) and its links.",
    "create_ticket": "Create a ticket in a team's backlog. ticket_type is bug, story, improvement, task or chore; area must belong to the team; severity (S1-S4) is for bugs only; links are ids of related feedback items, experiments, dashboard tiles, campaigns or tickets.",
    "update_ticket": "Change fields of a ticket. Leave a field out to keep it; pass an empty string to clear priority, severity, assignee or fix_version. labels replaces the whole label list.",
    "schedule_ticket": "Put a ticket into a sprint of its team (or pass an empty sprint_id to take it out of its sprint). Checks the sprint's capacity and that dependencies are done or in earlier sprints.",
    "set_sprint_capacity": "Set a sprint's capacity in story points.",
    "get_sprint": "Show a sprint: dates, state, capacity, committed points and its tickets.",
    "list_sprints": "List a team's sprints with dates, state, capacity and committed points.",
    "list_team": "List the members of a team with their roles.",
    "list_time_off": "List time off booked by a team's members, optionally only entries overlapping start..end (YYYY-MM-DD).",
    "add_time_off": "Book time off for a person (start and end dates inclusive, YYYY-MM-DD).",
    "get_oncall": "Show who is on call for a team in the week containing the date (default today).",
}
ANALYTICS_TOOLS = {
    "describe_tables": "Describe the tables of the product event store (users, events, campaign_sends) and the date range of the data.",
    "run_query": "Run one read-only SQL SELECT (SQLite dialect) against the event store. Returns at most 500 rows.",
    "list_metrics": "List the metric catalog: each metric's parameters, what it depends on, its version and changelog.",
    "get_metric": "Show one metric from the catalog.",
    "update_metric_definition": "Change a metric's parameters in the catalog (events counted as activity, or window_days). The catalog raises the version.",
    "list_dashboards": "List dashboards and their tile ids.",
    "get_dashboard": "Show a dashboard's tiles (metric, granularity, period, value, metric version) and annotations.",
    "update_tile": "Set a dashboard tile's period (YYYY-MM-DD start and end) and value. Counts of users are whole numbers; percentages take one decimal place.",
    "add_annotation": "Annotate a dashboard tile for a date with the dimension (app_version, country or platform) and value an incident is attributed to.",
    "list_experiments": "List A/B experiments, optionally by status (running, decided).",
    "get_experiment": "Show an experiment: pre-registered decision rule, arms and results.",
    "record_experiment_decision": "Record the decision on an experiment (ship, stop or continue) with the relative lift in percent (one decimal) and the p-value (three decimals).",
    "list_segments": "List saved audience segments.",
    "get_segment": "Show one audience segment with every member's user id.",
    "create_segment": "Save an audience segment from a read-only SELECT that returns a user_id column.",
    "update_segment": "Replace a segment's definition with a new SELECT that returns a user_id column.",
}
FEEDBACK_TOOLS = {
    "list_feedback": "List feedback items, optionally filtered by status (new, triaged, archived), category or area.",
    "get_feedback": "Show one feedback item.",
    "list_queues": "List the queues feedback can be routed to.",
    "tag_feedback": "Set a feedback item's category and, for bug and feature-request, its product area.",
    "link_feedback": "Link a feedback item to a ticket (the ticket gets the feedback id in its links).",
    "route_feedback": "Route a tagged feedback item to a queue; this marks it triaged.",
    "archive_feedback": "Archive a tagged feedback item.",
}
RELEASES_TOOLS = {
    "list_releases": "List releases with date, code freeze, status, owner and release-notes status.",
    "get_release": "Show a release: dates, status, owner, its release-notes entries and linked campaigns.",
    "add_release_note": "Add an entry to a release's notes for one ticket in the release, in section new, improved or fixed.",
    "remove_release_note": "Remove a ticket's entry from a release's notes.",
    "publish_release_notes": "Publish a release's notes to customers. approved_by is the person id of the approver. Cannot be undone.",
    "reschedule_release": "Move a release to a new date. Frozen releases need approved_by.",
    "list_campaigns": "List campaigns on the marketing calendar, optionally by send-date range, channel, release_id or status.",
    "get_campaign": "Show one campaign with its audience size.",
    "create_campaign": "Schedule a campaign: name, channel (email, push, in-app), audience segment id, send date, optionally the release it belongs to.",
    "reschedule_campaign": "Move a scheduled campaign to another send date.",
}
ENDPOINTS = {
    "tracker": ("Engineering issue tracker of Brightnote: tickets, backlogs, sprints and capacity, dependencies, "
                "team rosters, time off and on-call rota.", TRACKER_TOOLS),
    "analytics": ("Product analytics of Brightnote: SQL over the event store, the metric catalog, dashboards and "
                  "tiles, A/B experiments and audience segments.", ANALYTICS_TOOLS),
    "feedback": ("Customer feedback inbox of Brightnote: app reviews, support chats and e-mails to tag, link to "
                 "tickets and route.", FEEDBACK_TOOLS),
    "releases": ("Release and marketing calendar of Brightnote: releases, code freezes, release notes and campaigns.",
                 RELEASES_TOOLS),
}


def _anchor(t):
    fb = sorted(x for x in t["links"] if x.startswith("FB-"))
    if fb or t["links"]:
        return "new:" + (fb or sorted(t["links"]))[0]
    return f"new:unlinked/{t['team']}/{t['type']}"


TICKET_FIELDS = ("title", "type", "status", "priority", "severity", "estimate", "assignee", "sprint", "fix_version",
                 "depends_on", "labels", "area", "links", "rank", "team")


def project(db):
    """判分读的投影：键 → 值。新建的工单、分群与活动按内容锚定（链接、名字），不按系统发的编号，于是先后次序不影响判分。"""
    out = {}
    keymap = {t["key"]: (_anchor(t) if t["new"] else t["key"]) for t in db["tickets"]}
    new_tickets = {}
    for t in db["tickets"]:
        rec = {f: t[f] for f in TICKET_FIELDS}
        rec["depends_on"] = sorted(keymap.get(d, d) for d in t["depends_on"])
        rec["links"] = sorted(t["links"])
        if t["new"]:
            rec.pop("title"), rec.pop("rank")
            new_tickets.setdefault(f"ticket/{keymap[t['key']]}", []).append(rec)
        else:
            for f, v in rec.items():
                out[f"ticket/{t['key']}/{f}"] = v
    for k, v in new_tickets.items():
        out[k] = sorted(v, key=lambda r: json.dumps(r, sort_keys=True))
    for f in db["feedback"]:
        for a in ("category", "area", "status", "routed_to"):
            out[f"feedback/{f['id']}/{a}"] = f[a]
        out[f"feedback/{f['id']}/linked_ticket"] = keymap.get(f["linked_ticket"], f["linked_ticket"])
    for s in db["sprints"]:
        out[f"sprint/{s['id']}/capacity"] = s["capacity"]
        out[f"sprint/{s['id']}/state"] = s["state"]
    offs = {}
    for o in db["time_off"]:
        offs.setdefault(f"time_off/{o['person']}", []).append([o["start"], o["end"]])
    out.update({k: sorted(v) for k, v in offs.items()})
    for r in db["releases"]:
        for a in ("date", "code_freeze", "status", "notes_status", "notes_approved_by", "owner"):
            out[f"release/{r['id']}/{a}"] = r.get(a)
        for e in r["notes"]:
            out[f"release/{r['id']}/note/{e['ticket']}"] = e["section"]
    segmap = {s["id"]: ("new:" + norm_name(s["name"]) if s.get("new") else s["id"]) for s in db["segments"]}
    for s in db["segments"]:
        out[f"segment/{segmap[s['id']]}"] = s["user_ids"]
    for c in db["campaigns"]:
        rec = {"channel": c["channel"], "segment": segmap.get(c["segment"], c["segment"]), "send_date": c["send_date"],
               "status": c["status"], "release": c["release"]}
        if c.get("new"):
            out[f"campaign/new:{norm_name(c['name'])}"] = rec
        else:
            for a, v in rec.items():
                out[f"campaign/{c['id']}/{a}"] = v
    for m in db["metrics"]:
        out[f"metric/{m['metric']}/version"] = m["version"]
        out[f"metric/{m['metric']}/params"] = m["params"]
    for t in db["tiles"]:
        out[f"tile/{t['id']}/period"] = [t["period_start"], t["period_end"]]
        out[f"tile/{t['id']}/value"] = t["value"]
        out[f"tile/{t['id']}/metric_version"] = t["metric_version"]
    notes = {}
    for a in db["annotations"]:
        notes.setdefault(f"annotation/{a['tile']}/{a['date']}", []).append([a["dimension"], a["value"]])
    out.update({k: sorted(v) for k, v in notes.items()})
    for e in db["experiments"]:
        for a in ("decision", "lift_pct", "p_value", "status"):
            out[f"experiment/{e['id']}/{a}"] = e[a]
    return {k: json.dumps(v, sort_keys=True, ensure_ascii=False) for k, v in out.items()}


def endpoint_of(tool):
    for name, (_, tools) in ENDPOINTS.items():
        if tool in tools:
            return name
    raise KeyError(tool)


def load(state: Path):
    return json.loads((Path(state) / "ops.json").read_text(encoding="utf-8"))


def save(state: Path, db):
    (Path(state) / "ops.json").write_text(json.dumps(db, ensure_ascii=False, indent=1), encoding="utf-8")
