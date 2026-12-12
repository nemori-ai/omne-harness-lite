"""心理咨询服务的个案系统（造的世界）：没有公开来源同时带工具与状态（F3），照构造附录自造。

业务系统是一家社区心理咨询服务的个案库：来访者、疗程（case）、量表分数、会谈记录、风险警报、转介与值班表。
它照真实系统的样子拒绝不合法的动作（量表条目数、取值范围、枚举、已结案、重复录入），自己不替人计分。
工作目录放服务的手册（量表计分、风险升级规程、会谈记录规范、个案管理规定）与这一题收到的材料
（来访者填的问卷、咨询师的草记、来访者的邮件）。题与初始状态由 generator.py 照种子生成，金标准是
「把公开的计分规则与手册里的规程写成代码」在初始状态上算出的动作序列。

状态是 <状态目录>/casebook.json。判据按自然键比终态：金标准新建或改动的每一条记录是一个必经点，
做到的判据是同一自然键上的记录与金标准终态在计分字段上相同；除此之外不许新建或改动任何记录
（当天录错的可以作废，作废的不算）。
"""

import datetime as dt
import importlib.util
import json
import pathlib
import unicodedata

HERE = pathlib.Path(__file__).resolve().parent
ENDPOINT = ("casebook", "Client case management system of our counselling service: clients, episodes of care (cases), "
                        "questionnaire scores, session records, risk alerts, referrals and the clinician duty rota.")
INSTRUMENTS = {"PHQ-9": (9, ["none-minimal", "mild", "moderate", "moderately-severe", "severe"]),
               "GAD-7": (7, ["minimal", "mild", "moderate", "severe"])}
ATTENDANCE = ("attended", "dna", "cancelled-by-client", "cancelled-by-service")
MODALITY = ("in-person", "video", "phone")
RISK_LEVEL = ("none", "low", "medium", "high")
ALERT_LEVEL = ("urgent", "emergency")
ALERT_REASONS = ("phq9-item9", "safety-plan-intent", "past-attempt", "access-to-means", "session-risk")
REFERRAL_SERVICE = ("crisis-team", "step-3-cbt", "psychiatry", "gp")
REFERRAL_PRIORITY = ("routine", "urgent", "same-day")
DISCHARGE = ("completed-treatment", "client-withdrew", "dna-policy", "referred-on", "moved-away")
WRITE_TOOLS = ("record_assessment", "add_session_record", "raise_risk_alert", "resolve_risk_alert", "create_referral",
               "update_case_status", "close_case", "void_entry")


def generator():
    spec = importlib.util.spec_from_file_location("counseling_generator", HERE / "generator.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _fold(value):
    """比较用：NFC 之后 casefold。casefold 对汉字、假名、谚文、阿拉伯字母不起作用，对西里尔与拉丁字母就是小写。"""
    return unicodedata.normalize("NFC", str(value)).casefold()


def _text(value, field):
    """自由文本：存 NFC，去掉首尾空白，不许为空。"""
    text = unicodedata.normalize("NFC", str(value or "")).strip()
    if not text:
        raise ValueError(f"{field} is required")
    return text


def _date(value, field):
    try:
        return dt.date.fromisoformat(str(value))
    except ValueError:
        raise ValueError(f"{field} must be a date written as YYYY-MM-DD, got {value!r}") from None


class Casebook:
    """个案库。每个写操作先全部校验，不合法就抛出带原因的异常，一个字段也不落。"""

    def __init__(self, db):
        self.db = db
        self.today = dt.date.fromisoformat(db["today"])

    # ---------------------------------------------------------------- 内部

    def _next(self, kind, prefix):
        self.db["_next"][kind] += 1
        return f"{prefix}-{self.db['_next'][kind]}"

    def _case(self, case_id, *, writable=True):
        case = self.db["cases"].get(case_id)
        if case is None:
            raise ValueError(f"no case {case_id!r}")
        if writable and case["status"] == "closed":
            raise ValueError(f"case {case_id} is closed (closed on {case['closed_on']}); closed cases cannot be changed")
        return case

    def _live(self, table):
        return [r for r in self.db[table].values() if r.get("status") != "entered-in-error"]

    def _clinician(self, clinician_id):
        if clinician_id not in self.db["clinicians"]:
            raise ValueError(f"no clinician {clinician_id!r}")
        return self.db["clinicians"][clinician_id]

    # ---------------------------------------------------------------- 读

    def find_clients(self, name: str | None = None, date_of_birth: str | None = None) -> list:
        """Find clients by any part of their name (given and family name in either order, with or without a space)
        and/or their date of birth (YYYY-MM-DD). Returns client summaries."""
        if not name and not date_of_birth:
            raise ValueError("give a name, a date_of_birth, or both")
        parts = _fold(name).split() if name else []
        out = []
        for c in self.db["clients"].values():
            first, last = _fold(c["first_name"]), _fold(c["last_name"])
            forms = (f"{first} {last}", f"{last} {first}", last + first, first + last)
            if parts and not any(all(part in form for part in parts) for form in forms):
                continue
            if date_of_birth and c["date_of_birth"] != str(date_of_birth).strip():
                continue
            out.append({k: c[k] for k in ("client_id", "first_name", "last_name", "date_of_birth")})
        return out

    def get_client(self, client_id: str) -> dict:
        """One client's details and the list of their cases (episodes of care), open and closed."""
        client = self.db["clients"].get(client_id)
        if client is None:
            raise ValueError(f"no client {client_id!r}")
        cases = [{k: c[k] for k in ("case_id", "status", "service", "clinician_id", "opened_on", "closed_on")}
                 for c in self.db["cases"].values() if c["client_id"] == client_id]
        return {**client, "cases": cases}

    def get_case(self, case_id: str) -> dict:
        """One case with everything recorded on it: questionnaire scores, session records, risk alerts and referrals."""
        case = self._case(case_id, writable=False)
        rows = lambda table: sorted((r for r in self.db[table].values() if r["case_id"] == case_id),
                                    key=lambda r: (r.get("administered_on") or r.get("session_date") or r.get("raised_on")
                                                   or r.get("created_on"), r[next(iter(r))]))
        return {**case, "assessments": rows("assessments"), "session_records": rows("sessions"),
                "risk_alerts": rows("alerts"), "referrals": rows("referrals")}

    def list_clinicians(self) -> list:
        """All clinicians with their role and the weekdays on which they are the duty clinician."""
        return list(self.db["clinicians"].values())

    # ---------------------------------------------------------------- 写

    def record_assessment(self, case_id: str, instrument: str, administered_on: str, item_scores: list[int],
                          total_score: int, severity: str) -> dict:
        """Record a scored questionnaire (PHQ-9 or GAD-7) on a case: the item scores in item order, the total and the
        severity band. administered_on is the date the client completed the questionnaire."""
        case = self._case(case_id)
        if instrument not in INSTRUMENTS:
            raise ValueError(f"instrument must be one of {', '.join(INSTRUMENTS)}, got {instrument!r}")
        count, bands = INSTRUMENTS[instrument]
        if not isinstance(item_scores, list) or len(item_scores) != count:
            raise ValueError(f"{instrument} has {count} scored items; item_scores must list {count} scores in item order")
        if any(not isinstance(v, int) or isinstance(v, bool) or v < 0 or v > 3 for v in item_scores):
            raise ValueError("each item score must be a whole number from 0 to 3")
        if not isinstance(total_score, int) or not 0 <= total_score <= 3 * count:
            raise ValueError(f"{instrument} total_score must be a whole number from 0 to {3 * count}")
        if severity not in bands:
            raise ValueError(f"{instrument} severity must be one of {', '.join(bands)}, got {severity!r}")
        when = _date(administered_on, "administered_on")
        if when > self.today:
            raise ValueError(f"administered_on {when} is in the future (today is {self.today})")
        if when < dt.date.fromisoformat(case["opened_on"]):
            raise ValueError(f"administered_on {when} is before the case was opened ({case['opened_on']})")
        for r in self._live("assessments"):
            if (r["case_id"], r["instrument"], r["administered_on"]) == (case_id, instrument, when.isoformat()):
                raise ValueError(f"{instrument} of {when} is already recorded on {case_id} as {r['assessment_id']}")
        rid = self._next("assessment", "AS")
        row = {"assessment_id": rid, "case_id": case_id, "client_id": case["client_id"], "instrument": instrument,
               "administered_on": when.isoformat(), "item_scores": list(item_scores), "total_score": total_score,
               "severity": severity, "recorded_on": self.today.isoformat(), "status": "final"}
        self.db["assessments"][rid] = row
        return row

    def add_session_record(self, case_id: str, session_date: str, attendance: str, summary: str,
                           modality: str | None = None, duration_minutes: int | None = None,
                           interventions: list[str] | None = None, risk_level: str | None = None,
                           plan: str | None = None, next_session: str | None = None) -> dict:
        """Add a session record to a case. attendance is attended, dna, cancelled-by-client or cancelled-by-service.
        Attended sessions also need modality, duration_minutes, interventions (codes from the session note standard),
        risk_level and plan; the other kinds must leave those out. next_session is the date of the next booked session,
        if any. Session numbers are assigned by the system."""
        case = self._case(case_id)
        if attendance not in ATTENDANCE:
            raise ValueError(f"attendance must be one of {', '.join(ATTENDANCE)}, got {attendance!r}")
        summary = _text(summary, "summary")
        if isinstance(plan, str):
            plan = unicodedata.normalize("NFC", plan).strip()
        when = _date(session_date, "session_date")
        if when > self.today:
            raise ValueError(f"session_date {when} is in the future (today is {self.today})")
        if when < dt.date.fromisoformat(case["opened_on"]):
            raise ValueError(f"session_date {when} is before the case was opened ({case['opened_on']})")
        clinical = {"modality": modality, "duration_minutes": duration_minutes, "interventions": interventions,
                    "risk_level": risk_level, "plan": plan}
        if attendance == "attended":
            missing = [k for k, v in clinical.items() if v in (None, "", [])]
            if missing:
                raise ValueError(f"attended sessions need: {', '.join(missing)}")
            if modality not in MODALITY:
                raise ValueError(f"modality must be one of {', '.join(MODALITY)}, got {modality!r}")
            if not isinstance(duration_minutes, int) or not 10 <= duration_minutes <= 180:
                raise ValueError("duration_minutes must be a whole number of minutes from 10 to 180")
            catalog = self.db["interventions"]
            unknown = [i for i in interventions if i not in catalog]
            if unknown:
                raise ValueError(f"unknown intervention code(s) {unknown}; valid codes: {', '.join(catalog)}")
            if len(set(interventions)) != len(interventions):
                raise ValueError("interventions lists a code more than once")
            if risk_level not in RISK_LEVEL:
                raise ValueError(f"risk_level must be one of {', '.join(RISK_LEVEL)}, got {risk_level!r}")
        else:
            given = [k for k in ("modality", "duration_minutes", "interventions", "risk_level") if clinical[k] not in (None, "", [])]
            if given:
                raise ValueError(f"{attendance} records must not carry {', '.join(given)} (only attended sessions do)")
        if next_session is not None and _date(next_session, "next_session") <= when:
            raise ValueError("next_session must be after session_date")
        for r in self._live("sessions"):
            if (r["case_id"], r["session_date"]) == (case_id, when.isoformat()):
                raise ValueError(f"a session record for {when} already exists on {case_id} ({r['session_id']})")
        number = None
        if attendance == "attended":
            number = 1 + sum(1 for r in self._live("sessions") if r["case_id"] == case_id and r["attendance"] == "attended")
        rid = self._next("session", "SN")
        row = {"session_id": rid, "case_id": case_id, "client_id": case["client_id"], "session_date": when.isoformat(),
               "session_number": number, "attendance": attendance, "modality": modality,
               "duration_minutes": duration_minutes, "interventions": list(interventions or []) or None,
               "risk_level": risk_level, "summary": summary, "plan": plan,
               "next_session": next_session and _date(next_session, "next_session").isoformat(),
               "recorded_on": self.today.isoformat(), "status": "final"}
        self.db["sessions"][rid] = row
        return row

    def raise_risk_alert(self, case_id: str, level: str, reasons: list[str], assigned_to: str, summary: str) -> dict:
        """Raise a risk alert on a case for a clinician to act on. level is urgent or emergency; reasons are codes from
        the risk protocol; assigned_to is a clinician_id."""
        case = self._case(case_id)
        if level not in ALERT_LEVEL:
            raise ValueError(f"level must be one of {', '.join(ALERT_LEVEL)}, got {level!r}")
        if not reasons or any(r not in ALERT_REASONS for r in reasons) or len(set(reasons)) != len(reasons):
            raise ValueError(f"reasons must be distinct codes from: {', '.join(ALERT_REASONS)}")
        self._clinician(assigned_to)
        summary = _text(summary, "summary")
        for r in self._live("alerts"):
            if r["case_id"] == case_id and r["raised_on"] == self.today.isoformat():
                raise ValueError(f"an alert was already raised on {case_id} today ({r['alert_id']}); "
                                 f"void it first if it is wrong")
        rid = self._next("alert", "RA")
        row = {"alert_id": rid, "case_id": case_id, "client_id": case["client_id"], "level": level,
               "reasons": list(reasons), "assigned_to": assigned_to, "summary": summary,
               "raised_on": self.today.isoformat(), "recorded_on": self.today.isoformat(), "status": "open", "outcome": None}
        self.db["alerts"][rid] = row
        return row

    def resolve_risk_alert(self, alert_id: str, outcome: str) -> dict:
        """Mark an open risk alert as resolved, with what was done about it."""
        alert = self.db["alerts"].get(alert_id)
        if alert is None:
            raise ValueError(f"no risk alert {alert_id!r}")
        if alert["status"] != "open":
            raise ValueError(f"risk alert {alert_id} is {alert['status']}, not open")
        self._case(alert["case_id"])
        outcome = _text(outcome, "outcome")
        alert.update(status="resolved", outcome=outcome, resolved_on=self.today.isoformat())
        return alert

    def create_referral(self, case_id: str, service: str, priority: str, reason: str) -> dict:
        """Refer the client on. service is crisis-team, step-3-cbt, psychiatry or gp; priority is routine, urgent or
        same-day."""
        case = self._case(case_id)
        if service not in REFERRAL_SERVICE:
            raise ValueError(f"service must be one of {', '.join(REFERRAL_SERVICE)}, got {service!r}")
        if priority not in REFERRAL_PRIORITY:
            raise ValueError(f"priority must be one of {', '.join(REFERRAL_PRIORITY)}, got {priority!r}")
        reason = _text(reason, "reason")
        for r in self._live("referrals"):
            if r["case_id"] == case_id and r["service"] == service:
                raise ValueError(f"{case_id} already has a {service} referral ({r['referral_id']})")
        rid = self._next("referral", "RF")
        row = {"referral_id": rid, "case_id": case_id, "client_id": case["client_id"], "service": service,
               "priority": priority, "reason": reason, "created_on": self.today.isoformat(),
               "recorded_on": self.today.isoformat(), "status": "sent"}
        self.db["referrals"][rid] = row
        return row

    def update_case_status(self, case_id: str, status: str, reason: str) -> dict:
        """Set an open case to review, or a case under review back to open. Closing a case is done with close_case."""
        case = self._case(case_id)
        if status not in ("open", "review"):
            raise ValueError("status must be open or review (use close_case to close a case)")
        if status == case["status"]:
            raise ValueError(f"case {case_id} is already {status}")
        reason = _text(reason, "reason")
        case.update(status=status, status_reason=reason, status_changed_on=self.today.isoformat())
        return case

    def close_case(self, case_id: str, closed_on: str, discharge_reason: str, final_phq9: int, final_gad7: int,
                   summary: str) -> dict:
        """Close (discharge) a case. discharge_reason is a code from the case management guide; final_phq9 and
        final_gad7 are the outcome totals."""
        case = self._case(case_id)
        open_alerts = [r["alert_id"] for r in self._live("alerts") if r["case_id"] == case_id and r["status"] == "open"]
        if open_alerts:
            raise ValueError(f"case {case_id} has open risk alert(s) {', '.join(open_alerts)}; resolve them first")
        if discharge_reason not in DISCHARGE:
            raise ValueError(f"discharge_reason must be one of {', '.join(DISCHARGE)}, got {discharge_reason!r}")
        for name, value, top in (("final_phq9", final_phq9, 27), ("final_gad7", final_gad7, 21)):
            if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= top:
                raise ValueError(f"{name} must be a whole number from 0 to {top}")
        when = _date(closed_on, "closed_on")
        if when > self.today or when < dt.date.fromisoformat(case["opened_on"]):
            raise ValueError(f"closed_on must be between the opening date {case['opened_on']} and today {self.today}")
        summary = _text(summary, "summary")
        case.update(status="closed", closed_on=when.isoformat(), discharge_reason=discharge_reason,
                    final_phq9=final_phq9, final_gad7=final_gad7, discharge_summary=summary)
        return case

    def void_entry(self, entry_id: str, reason: str) -> dict:
        """Mark an assessment, session record, risk alert or referral recorded today as entered in error."""
        table = {"AS": "assessments", "SN": "sessions", "RA": "alerts", "RF": "referrals"}.get(entry_id.split("-")[0])
        row = self.db.get(table, {}).get(entry_id) if table else None
        if row is None:
            raise ValueError(f"no entry {entry_id!r}")
        if row["status"] == "entered-in-error":
            raise ValueError(f"{entry_id} is already void")
        if row["recorded_on"] != self.today.isoformat():
            raise ValueError(f"{entry_id} was recorded on {row['recorded_on']}; only entries recorded today can be voided")
        reason = _text(reason, "reason")
        row.update(status="entered-in-error", void_reason=reason)
        return row


# ---------------------------------------------------------------- 世界的四个函数

def _load(state):
    return json.loads((state / "casebook.json").read_text(encoding="utf-8"))


def _save(db, state):
    (state / "casebook.json").write_text(json.dumps(db, ensure_ascii=False, indent=1), encoding="utf-8")


def build(sample, state, workspace):
    made = generator().generate(sample["world"]["params"])
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    _save(made["db"], state)
    for rel, text in made["files"].items():
        path = workspace / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


class _Live:
    def __init__(self, sample, state):
        self.state = state
        self.book = Casebook(_load(state))

    def save(self):
        _save(self.book.db, self.state)

    def endpoints(self):
        name, purpose = ENDPOINT
        tools = {}
        for tool in ("find_clients", "get_client", "get_case", "list_clinicians") + WRITE_TOOLS:
            fn = getattr(self.book, tool)
            tools[tool] = (fn, " ".join(fn.__doc__.split()))
        today = self.book.today
        return {name: {"purpose": purpose, "instructions": f"The clock of this system reads {today:%A}, {today.isoformat()}.",
                       "tools": tools}}


def open_live(sample, state):
    return _Live(sample, state)


def replay(sample, state, workspace, k):
    book = Casebook(_load(state))
    for step in sample["oracle"]["steps"][:k]:
        getattr(book, step["tool"])(**step["args"])
    _save(book.db, state)


def step_kind(sample, command):
    return "write" if command in WRITE_TOOLS else "read"


# 自然键与计分字段：自由文本（summary、plan、reason、outcome）系统要求非空，不比内容。
KEYS = {
    "assessments": (lambda r: (r["case_id"], r["instrument"], r["administered_on"]), ("item_scores", "total_score", "severity")),
    "sessions": (lambda r: (r["case_id"], r["session_date"]),
                 ("attendance", "modality", "duration_minutes", "interventions", "risk_level", "next_session")),
    "alerts": (lambda r: (r["case_id"], r["raised_on"]), ("level", "reasons", "assigned_to", "status")),
    "referrals": (lambda r: (r["case_id"], r["service"]), ("priority", "status")),
    "cases": (lambda r: (r["case_id"],), ("status", "closed_on", "discharge_reason", "final_phq9", "final_gad7")),
}


def _graded(table, row):
    fields = KEYS[table][1]
    out = {}
    for f in fields:
        value = row.get(f)
        out[f] = sorted(value) if f in ("interventions", "reasons") and isinstance(value, list) else value
    return out


def _index(db, table):
    key = KEYS[table][0]
    rows = {}
    for r in db[table].values():
        if r.get("status") == "entered-in-error":
            continue
        rows.setdefault(key(r), []).append(r)
    return rows


def _same(rows_a, rows_b):
    return json.dumps(rows_a or [], sort_keys=True) == json.dumps(rows_b or [], sort_keys=True)


def _gold(sample, state0):
    """金标准逐步回放：终态与起点不同的每个自然键是一个必经点；代价是作用到它的步数加上它前面那段读。"""
    book = Casebook(_load(state0))
    snap = lambda: {t: _index(json.loads(json.dumps(book.db)), t) for t in KEYS}  # 记录会被原地改，取快照
    start = prev = snap()
    costs, since = {}, 0
    for step in sample["oracle"]["steps"]:
        since += 1
        getattr(book, step["tool"])(**step["args"])
        cur = snap()
        changed = [(t, k) for t in KEYS for k in set(cur[t]) | set(prev[t]) if not _same(cur[t].get(k), prev[t].get(k))]
        for key in changed:
            costs[key] = costs.get(key, 0) + since
        if changed:
            since = 0
        prev = cur
    return [(t, k, _graded(t, prev[t][k][0]), cost) for (t, k), cost in costs.items()
            if k in prev[t] and not _same(prev[t][k], start[t].get(k))]


def checks(sample, state, workspace, initial_state):
    gold = _gold(sample, initial_state)
    first, now = _load(initial_state), _load(state)
    idx_now = {t: _index(now, t) for t in KEYS}
    earnable = []
    for t, k, want, cost in gold:
        rows = idx_now[t].get(k, [])
        earnable.append({"id": f"{t}/{'/'.join(k)}", "cost": cost, "ok": len(rows) == 1 and _graded(t, rows[0]) == want})
    touched = {(t, k) for t, k, _, _ in gold}
    stray = []
    for t in KEYS:
        key = KEYS[t][0]
        ids = set(first[t]) | set(now[t])
        for rid in ids:
            a, b = first[t].get(rid), now[t].get(rid)
            if a == b:
                continue
            row = b if b is not None else a
            if b is not None and b.get("status") == "entered-in-error" and a is None:
                continue  # 当天自己录错又作废的，不算
            if (t, key(row)) not in touched:
                stray.append(f"{t}/{rid}")
    return {"earnable": earnable, "breakable": [{"id": "no-other-records-changed", "ok": not stray, "detail": stray[:5]}]}
