"""People Ops 世界的业务系统：我们写的最小 HRIS、招聘、日历与工时薪资系统，挂成四个接入点。

状态是一个库 `hr.json`，四套系统共用。每个工具是某个系统类的一个方法：拒绝时抛 ValueError，原文交给 agent。
系统自己守的规则：同一个人同一时刻不能有两个日程（面试、会议、请假都算）；假期不能批超过余额；关闭的工资期
不能改；签了终薪不能再改；阶段只能按状态机走，面试评分要等面试结束、面板没评完不能离开 panel 阶段。
手册（workspace 的 handbook/）里的其余规则由 agent 自己守，判分照生成器的参照解。判分只读 `project(db)`。
"""

import json
import re
import unicodedata
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path

HOLIDAYS = {"2027-01-01", "2027-01-18", "2027-02-15", "2027-05-31", "2027-07-05", "2027-09-06", "2027-11-25",
            "2027-11-26", "2027-12-24", "2027-12-31"}
TZ_OFFSET = {"US Eastern": 1, "US Central": 0, "US Pacific": -2}  # 冬令时相对中部时间的小时数（到 2027-03-14 为止）
OFFICES = {"Chicago": ("IL", "US Central"), "Newark": ("NJ", "US Eastern"), "Oakland": ("CA", "US Pacific"),
           "Seattle": ("WA", "US Pacific")}
STATE_TZ = {"IL": "US Central", "NJ": "US Eastern", "NY": "US Eastern", "CA": "US Pacific", "WA": "US Pacific"}
STATE_NAMES = {"IL": "Illinois", "NJ": "New Jersey", "NY": "New York", "CA": "California", "WA": "Washington"}

LEAVE_TYPES = ("vacation", "sick", "bereavement", "jury-duty", "parental")
BALANCED = ("vacation", "sick")
DENY_CODES = ("introductory-period", "insufficient-balance", "blackout", "short-notice", "coverage", "other")
ACCOUNT_SYSTEMS = ("email", "sso", "hris-self-service", "hris-manager", "hris-admin", "github", "jira", "erp", "crm",
                   "cpq", "helpdesk", "wms", "cms")
EQUIPMENT_ITEMS = ("laptop-14", "laptop-16", "monitor-27", "headset", "handheld-scanner", "safety-kit")
SEPARATION_TYPES = ("resignation", "discharge")
RETURN_METHODS = ("drop-off", "shipping-label")
ESCALATION_TEAMS = ("employee-relations", "payroll", "benefits")
STAGES = ("sourced", "applied", "phone-screen", "panel", "hm-review", "offer", "hired", "rejected", "withdrawn")
MOVES = {"sourced": ("applied", "phone-screen", "withdrawn"), "applied": ("phone-screen", "withdrawn"),
         "phone-screen": ("panel", "withdrawn"), "panel": ("offer", "hm-review", "withdrawn"),
         "hm-review": ("offer", "withdrawn"), "offer": ("hired", "withdrawn"), "hired": (), "rejected": (),
         "withdrawn": ()}
REJECT_REASONS = ("experience", "certification", "work-authorization", "location", "knockout-question",
                  "position-filled", "not-selected", "no-response")
TAGS = ("comp-above-range", "referral", "rehire", "silver-medalist")
TEMPLATES = ("outreach-engineering", "outreach-office", "outreach-sales", "outreach-support", "outreach-warehouse",
             "outreach-general")
INTERVIEW_MINUTES = {"phone-screen": 30, "panel": 60}
RECOMMENDATIONS = ("strong-hire", "hire", "no-hire", "strong-no-hire")
EVENT_KINDS = ("meeting", "hr-orientation", "manager-1on1", "buddy-intro")
PAY_CODES = {"REG": "Straight-time pay for hours worked at the base rate", "LEAD": "Straight-time pay for hours worked at the lead rate",
             "PTO": "Paid vacation and sick hours", "HOL": "Holiday pay",
             "BONUS-PROD": "Production or attendance bonus (nondiscretionary)", "BONUS-SPOT": "Spot award (discretionary)",
             "OT": "Overtime premium", "MEAL": "Meal period premium", "ADJ": "Manual adjustment"}
MANUAL_CODES = ("OT", "MEAL", "ADJ")
RETURN_CODES = ("missing-punch", "overlap", "leave-mismatch", "other")


# ----- 时间 -----
def _plain(s):
    """全角字符与任何文字的十进制数字先换成 ASCII，再解析日期、时刻与条款号。"""
    return "".join(str(unicodedata.decimal(ch)) if ch.isdecimal() else ch
                   for ch in unicodedata.normalize("NFKC", str(s))).strip()


def d(s):
    try:
        return date.fromisoformat(_plain(s)[:10])
    except ValueError:
        raise ValueError(f"{s!r} is not a date; write YYYY-MM-DD") from None


def dt(s):
    """中部时间的时刻。不带时区的按中部时间；带偏移（或 Z）的换算成中部时间（冬令时 −06:00，夏令时 −05:00）。"""
    text = _plain(s).replace(" ", "T")
    try:
        value = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError(f"{s!r} is not a date and time; write YYYY-MM-DDTHH:MM in US Central time") from None
    if value.tzinfo is not None:
        utc = value.utctimetuple()
        naive = datetime(*utc[:6])
        offset = -5 if date(2027, 3, 14) <= (naive - timedelta(hours=6)).date() < date(2027, 11, 7) else -6
        value = naive + timedelta(hours=offset)
    return value.replace(second=0, microsecond=0)


def fmt(value):
    return value.strftime("%Y-%m-%dT%H:%M")


def business_day(day):
    return day.weekday() < 5 and day.isoformat() not in HOLIDAYS


def working_days(start, end):
    n, day = 0, d(start)
    while day <= d(end):
        n += business_day(day)
        day += timedelta(days=1)
    return n


def cents(value, what="amount"):
    try:
        amount = Decimal(str(value).replace(",", "").replace("$", "").strip())
    except InvalidOperation:
        raise ValueError(f"{what} {value!r} is not a number") from None
    if amount != amount.quantize(Decimal("0.01")):
        raise ValueError(f"{what} {value!r} must be in dollars and cents (at most two decimals)")
    return amount.quantize(Decimal("0.01"))


def money(value):
    return str(Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def nfc(text):
    """存与比的文字一律先做 NFC：同一个字有组合与分解两种写法（如法语的 é），不规范化就会对不上。"""
    return unicodedata.normalize("NFC", str(text)).strip()


_ARABIC_MARKS = re.compile("[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]")
_ALEF = str.maketrans({"\u0623": "\u0627", "\u0625": "\u0627", "\u0622": "\u0627", "\u0671": "\u0627", "\u0649": "\u064a"})


def fold(text):
    """查找用的宽松形：NFKC（全角转半角）、casefold（对没有大小写的文字不起作用，不会坏）、去阿拉伯文的元音符号与
    延长线、统一 alef 的几种写法、空白压成一个。只用来比，不用来存。"""
    s = unicodedata.normalize("NFKC", str(text)).casefold()
    s = _ARABIC_MARKS.sub("", s).translate(_ALEF)
    return " ".join(s.split())


def ascii_digits(text):
    """把任何文字的十进制数字（阿拉伯-印度数字、全角数字……）换成 0–9。"""
    return "".join(str(unicodedata.decimal(ch)) if ch.isdecimal() else ch for ch in str(text))


# 答案的单位：每种语言常写的词，存的是 fold 之后去掉空白的形。
_UNITS = {}
for _unit, _words in {
    "days": ["day", "days", "d", "workingday", "workingdays", "businessday", "businessdays",
             "天", "日", "工作日", "个工作日", "日間", "営業日", "일", "영업일", "근무일", "jour", "jours", "j",
             "joursouvrés", "joursouvrables", "jourouvré", "день", "дня", "дней", "дн", "рабочийдень",
             "рабочихдня", "рабочихдней", "يوم", "ايام", "يوما", "يومعمل", "ايامعمل"],
    "weeks": ["week", "weeks", "wk", "wks", "周", "个周", "星期", "个星期", "週", "週間", "주", "semaine",
              "semaines", "sem", "неделя", "недели", "недель", "нед", "اسبوع", "اسابيع", "اسبوعا"],
    "hours": ["hour", "hours", "h", "hr", "hrs", "小时", "个小时", "時間", "시간", "heure", "heures", "час",
              "часа", "часов", "ч", "ساعة", "ساعات"],
    "USD": ["usd", "$", "us$", "dollar", "dollars", "美元", "美金", "ドル", "米ドル", "달러", "미국달러", "dollarsus",
            "dollarsaméricains", "dollaraméricain", "доллар", "доллара", "долларов", "долл", "долларовсша",
            "دولار", "دولارا", "دولارات", "دولارامريكي"],
}.items():
    for _w in _words:
        _UNITS[fold(_w).replace(" ", "")] = _unit
_YES = {fold(w) for w in ("yes", "y", "是", "是的", "对", "oui", "да", "نعم", "はい", "예", "네")}
_NO = {fold(w) for w in ("no", "n", "否", "不是", "不", "non", "нет", "لا", "いいえ", "아니요", "아니오")}


def _number(text):
    """数的写法：千位分隔可以是逗号、点、空格或窄空格；小数点可以是点或逗号（法语、俄语写 1 250,00）。"""
    s = re.sub(r"(?<=\d)[\s\u00a0\u202f\u2009']+(?=\d)", "", text)
    if "," in s and "." in s:
        dec = "," if s.rfind(",") > s.rfind(".") else "."
        s = s.replace("." if dec == "," else ",", "").replace(",", ".")
    elif "," in s:
        s = s.replace(",", ".") if re.fullmatch(r"\d+,\d{1,2}", s) else s.replace(",", "")
    return Decimal(s)


def canon_answer(text):
    """答案的规范写法：数加单位（days、weeks、hours、USD）、日期（YYYY-MM-DD）或 yes/no。七种语言常见的单位词、
    是否、数字写法与中日韩的年月日都认，存成同一个规范写法，所以判分比的是规范写法，不是原文。"""
    s = ascii_digits(unicodedata.normalize("NFKC", str(text))).strip().strip(".。!！")
    low = fold(s)
    if low in _YES:
        return "yes"
    if low in _NO:
        return "no"
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return d(s).isoformat()
    m = re.fullmatch(r"(\d{4})\s*[年년/.]\s*(\d{1,2})\s*[月월/.]\s*(\d{1,2})\s*[日일]?", s)
    if m:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3))).isoformat()
    try:
        return _month_date(s)
    except ValueError:
        pass
    m = re.fullmatch(r"(us\$|\$|usd)?\s*(\d[\d,.\s\u00a0\u202f\u2009']*)\s*(.*)", low)
    unit = None
    if m:
        tail = m.group(3).replace(" ", "").lstrip("个個")
        unit = "USD" if m.group(1) and not tail else _UNITS.get(tail)
    if not m or unit is None:
        raise ValueError(f"answer {text!r} is not a number with a unit (days, weeks, hours or USD), a date "
                         f"(YYYY-MM-DD) or yes/no")
    try:
        number = _number(m.group(2).strip().rstrip(".,"))
    except InvalidOperation:
        raise ValueError(f"answer {text!r}: {m.group(2)!r} is not a number") from None
    if unit == "USD":
        return f"{number.quantize(Decimal('0.01'))} USD"
    return f"{number.normalize():f} {unit}"


def _month_date(s):
    for f in ("%B %d, %Y", "%b %d, %Y", "%d %B %Y", "%B %d %Y"):
        try:
            return datetime.strptime(s.strip(), f).date().isoformat()
        except ValueError:
            continue
    raise ValueError(s)


class _Base:
    def __init__(self, db):
        self.db = db

    @property
    def today(self):
        return d(self.db["today"])

    def _find(self, table, key, value, what):
        value = str(value).strip()
        for row in self.db[table]:
            if row[key] == value:
                return row
        raise ValueError(f"no {what} {value!r}")

    def _emp(self, employee_id):
        return self._find("employees", "id", employee_id, "employee")

    def _next(self, prefix, width=4):
        self.db["seq"][prefix] = self.db["seq"].get(prefix, 0) + 1
        return f"{prefix}-{self.db['seq'][prefix]:0{width}d}"

    def _busy(self, attendee_ids, start, end, skip_event=None):
        """同一个人同一时刻只能有一个日程：返回冲突的 (人, 日程)。"""
        for e in self.db["events"]:
            if e["status"] != "active" or e["id"] == skip_event:
                continue
            if dt(e["start"]) < end and start < dt(e["end"]):
                for a in attendee_ids:
                    if a in e["attendee_ids"]:
                        return a, e
        return None

    def _check_free(self, attendee_ids, start, end, skip_event=None):
        hit = self._busy(attendee_ids, start, end, skip_event)
        if hit:
            who, e = hit
            label = "out of office" if e["kind"] == "out-of-office" else "busy"
            raise ValueError(f"{who} is {label} {e['start'][11:]}–{e['end'][11:]} on {e['start'][:10]} "
                             f"({e['kind']}); pick another time")

    def _label(self, key, **parts):
        """系统自己起的日程标题用这家公司的语言（造题时写进 db["labels"]）；没有就用英文。"""
        labels = self.db.get("labels") or {}
        default = {"out_of_office": "Out of office ({type})", "interview": "Interview ({kind}): {name}"}[key]
        words = labels.get({"out_of_office": "leave_types", "interview": "interview_kinds"}[key], {})
        parts = {k: words.get(v, v) if k in ("type", "kind") else v for k, v in parts.items()}
        return labels.get(key, default).format(**parts)

    def _add_event(self, title, kind, start, end, attendees, **extra):
        e = {"id": self._next("EV", 5), "title": title, "kind": kind, "start": fmt(start), "end": fmt(end),
             "attendee_ids": list(attendees), "status": "active", **extra}
        self.db["events"].append(e)
        return e


# ======================================================================= hris
class Hris(_Base):
    def _row(self, e):
        return {"employee_id": e["id"], "name": e["name"], "department": e["department"], "title": e["title"],
                "manager_id": e["manager_id"], "location": e["location"], "status": e["status"],
                "hire_date": e["hire_date"]}

    def find_employees(self, name: str = "", department: str = "", manager_id: str = "", status: str = "") -> list:
        words = fold(name).split()
        out = []
        for e in self.db["employees"]:
            have = fold(e["name"])
            if words and not all(w in have for w in words) and "".join(words) not in have.replace(" ", ""):
                continue
            if department and fold(e["department"]) != fold(department):
                continue
            if manager_id and e["manager_id"] != manager_id.strip():
                continue
            if status and e["status"] != status.strip():
                continue
            out.append(self._row(e))
        return out

    def get_employee(self, employee_id: str) -> dict:
        e = self._emp(employee_id)
        out = {k: e[k] for k in ("id", "name", "email", "department", "title", "manager_id", "location",
                                 "work_state", "time_zone", "hire_date", "status", "flsa_status", "pay_type")}
        out["employee_id"] = out.pop("id")
        if e["pay_type"] == "hourly":
            out["hourly_rates"] = e["rates"]
        else:
            out["annual_salary"] = e["annual_salary"]
        if e["status"] == "pre-hire":
            out["start_date"], out["people_manager"] = e["start_date"], e["people_manager"]
        out["direct_reports"] = [x["id"] for x in self.db["employees"] if x["manager_id"] == e["id"]
                                 and x["status"] != "terminated"]
        out["leave_balances_days"] = e["balances"]
        out["accounts"] = e["accounts"]
        out["assets"] = [{"asset_id": a["id"], "item": a["item"], "serial": a["serial"], "status": a["status"]}
                         for a in self.db["assets"] if a["employee_id"] == e["id"]]
        out["equipment_requests"] = [{"item": r["item"], "ship_to": r["ship_to"], "status": r["status"]}
                                     for r in self.db["equipment_requests"] if r["employee_id"] == e["id"]]
        out["buddy_id"] = e["buddy_id"]
        out["tuition_reimbursed_this_year_usd"] = e["tuition_reimbursed"]
        out["separation"] = e["separation"]
        return out

    def list_departments(self) -> list:
        return [{"department": x["name"], "head_id": x["head_id"], "hr_partner_id": x["hr_partner_id"]}
                for x in self.db["departments"]]

    def list_codes(self) -> dict:
        return {"leave_types": list(LEAVE_TYPES), "leave_denial_codes": list(DENY_CODES),
                "account_systems": list(ACCOUNT_SYSTEMS), "equipment_items": list(EQUIPMENT_ITEMS),
                "ship_to": ["office", "home"], "separation_types": list(SEPARATION_TYPES),
                "equipment_return_methods": list(RETURN_METHODS), "case_escalation_teams": list(ESCALATION_TEAMS)}

    # ----- leave -----
    def _leave_view(self, r):
        e = self._emp(r["employee_id"])
        return {"request_id": r["id"], "employee_id": r["employee_id"], "name": e["name"], "department": e["department"],
                "leave_type": r["leave_type"], "start_date": r["start_date"], "end_date": r["end_date"],
                "working_days": r["days"], "submitted_on": r["submitted_on"], "reason": r.get("reason", ""),
                "status": r["status"], "denial_code": r["denial_code"], "note": r["note"]}

    def list_leave_requests(self, status: str = "", department: str = "", employee_id: str = "", leave_type: str = "",
                            date_from: str = "", date_to: str = "") -> list:
        out = []
        for r in self.db["leave_requests"]:
            if status and r["status"] != status.strip():
                continue
            if employee_id and r["employee_id"] != employee_id.strip():
                continue
            if leave_type and r["leave_type"] != leave_type.strip():
                continue
            if department and fold(self._emp(r["employee_id"])["department"]) != fold(department):
                continue
            if date_from and d(r["end_date"]) < d(date_from):
                continue
            if date_to and d(r["start_date"]) > d(date_to):
                continue
            out.append(self._leave_view(r))
        return out

    def get_leave_request(self, request_id: str) -> dict:
        return self._leave_view(self._find("leave_requests", "id", request_id, "leave request"))

    def approve_leave_request(self, request_id: str) -> dict:
        r = self._find("leave_requests", "id", request_id, "leave request")
        if r["status"] != "pending":
            raise ValueError(f"{r['id']} is already {r['status']}")
        e = self._emp(r["employee_id"])
        if r["leave_type"] in BALANCED:
            have = Decimal(str(e["balances"][r["leave_type"]]))
            if Decimal(r["days"]) > have:
                raise ValueError(f"{e['id']} has {have} {r['leave_type']} days available; {r['id']} needs {r['days']}")
            e["balances"][r["leave_type"]] = float(have - Decimal(r["days"]))
        r["status"], r["decided_on"] = "approved", self.db["today"]
        start = datetime.combine(d(r["start_date"]), datetime.min.time())
        self._add_event(self._label("out_of_office", type=r["leave_type"]), "out-of-office", start,
                        datetime.combine(d(r["end_date"]) + timedelta(days=1), datetime.min.time()), [e["id"]],
                        leave_request_id=r["id"])
        return self._leave_view(r)

    def deny_leave_request(self, request_id: str, reason_code: str, note: str = "") -> dict:
        r = self._find("leave_requests", "id", request_id, "leave request")
        if r["status"] != "pending":
            raise ValueError(f"{r['id']} is already {r['status']}")
        if reason_code not in DENY_CODES:
            raise ValueError(f"unknown denial code {reason_code!r}; codes are {', '.join(DENY_CODES)}")
        r["status"], r["denial_code"], r["note"], r["decided_on"] = "denied", reason_code, nfc(note), self.db["today"]
        return self._leave_view(r)

    # ----- cases -----
    def _case_view(self, c):
        e = self._emp(c["employee_id"])
        return {"case_id": c["id"], "employee_id": c["employee_id"], "name": e["name"], "subject": c["subject"],
                "question": c["body"], "opened_on": c["opened_on"], "status": c["status"], "clause": c["clause"],
                "answer": c["answer"], "escalated_to": c["team"]}

    def list_cases(self, status: str = "open") -> list:
        return [{k: v for k, v in self._case_view(c).items() if k != "question"} for c in self.db["cases"]
                if not status or c["status"] == status.strip()]

    def get_case(self, case_id: str) -> dict:
        return self._case_view(self._find("cases", "id", case_id, "case"))

    def resolve_case(self, case_id: str, clause: str, answer: str) -> dict:
        c = self._find("cases", "id", case_id, "case")
        if c["status"] != "open":
            raise ValueError(f"{c['id']} is {c['status']}")
        ref = _plain(clause).upper()
        if not re.fullmatch(r"[A-Z]+-\d+(\.\d+)?", ref):
            raise ValueError(f"clause {clause!r} is not a handbook clause number such as LEAVE-2.1")
        c["status"], c["clause"], c["answer"] = "resolved", ref, canon_answer(answer)
        return self._case_view(c)

    def escalate_case(self, case_id: str, team: str, note: str = "") -> dict:
        c = self._find("cases", "id", case_id, "case")
        if c["status"] != "open":
            raise ValueError(f"{c['id']} is {c['status']}")
        if team not in ESCALATION_TEAMS:
            raise ValueError(f"unknown team {team!r}; teams are {', '.join(ESCALATION_TEAMS)}")
        c["status"], c["team"], c["note"] = "escalated", team, nfc(note)
        return self._case_view(c)

    # ----- onboarding -----
    def request_account(self, employee_id: str, system: str) -> dict:
        e = self._emp(employee_id)
        if e["status"] not in ("pre-hire", "active"):
            raise ValueError(f"{e['id']} is {e['status']}; accounts are only requested for pre-hire or active employees")
        if system not in ACCOUNT_SYSTEMS:
            raise ValueError(f"unknown account system {system!r}; systems are {', '.join(ACCOUNT_SYSTEMS)}")
        if any(a["system"] == system for a in e["accounts"]):
            raise ValueError(f"{e['id']} already has a {system} account")
        e["accounts"].append({"system": system, "status": "requested", "removal_date": None})
        return {"employee_id": e["id"], "accounts": e["accounts"]}

    def request_equipment(self, employee_id: str, item: str, ship_to: str) -> dict:
        e = self._emp(employee_id)
        if item not in EQUIPMENT_ITEMS:
            raise ValueError(f"unknown item {item!r}; items are {', '.join(EQUIPMENT_ITEMS)}")
        if ship_to not in ("office", "home"):
            raise ValueError("ship_to is office or home")
        if any(r["employee_id"] == e["id"] and r["item"] == item for r in self.db["equipment_requests"]):
            raise ValueError(f"{e['id']} already has a request for {item}")
        r = {"id": self._next("EQ"), "employee_id": e["id"], "item": item, "ship_to": ship_to, "status": "requested"}
        self.db["equipment_requests"].append(r)
        return {"request_id": r["id"], **{k: r[k] for k in ("employee_id", "item", "ship_to", "status")}}

    def assign_buddy(self, employee_id: str, buddy_id: str) -> dict:
        e, b = self._emp(employee_id), self._emp(buddy_id)
        if b["id"] == e["id"] or b["status"] != "active":
            raise ValueError(f"{b['id']} cannot be a buddy for {e['id']}")
        e["buddy_id"] = b["id"]
        return {"employee_id": e["id"], "buddy_id": b["id"]}

    # ----- offboarding -----
    def record_separation(self, employee_id: str, last_day: str, separation_type: str, notice_date: str = "") -> dict:
        e = self._emp(employee_id)
        if e["status"] not in ("active", "separating"):
            raise ValueError(f"{e['id']} is {e['status']}")
        if any(f["employee_id"] == e["id"] and f["status"] == "approved" for f in self.db["final_pays"]):
            raise ValueError(f"the final pay of {e['id']} is approved; the separation can't be changed")
        if separation_type not in SEPARATION_TYPES:
            raise ValueError(f"separation_type is one of {', '.join(SEPARATION_TYPES)}")
        last = d(last_day)
        if separation_type == "resignation":
            if not notice_date:
                raise ValueError("a resignation needs the notice date")
            if d(notice_date) > last:
                raise ValueError("the notice date is after the last day")
            notice = d(notice_date).isoformat()
        else:
            if notice_date:
                raise ValueError("a discharge has no notice date")
            notice = None
        e["status"] = "separating"
        e["separation"] = {"last_day": last.isoformat(), "type": separation_type, "notice_date": notice}
        return {"employee_id": e["id"], "status": e["status"], "separation": e["separation"]}

    def schedule_access_removal(self, employee_id: str, system: str, effective_date: str) -> dict:
        e = self._emp(employee_id)
        if not e["separation"]:
            raise ValueError(f"record the separation of {e['id']} first")
        acc = next((a for a in e["accounts"] if a["system"] == system), None)
        if acc is None:
            raise ValueError(f"{e['id']} has no {system} account")
        if acc["status"] != "active":
            raise ValueError(f"the {system} account of {e['id']} is {acc['status']}")
        if d(effective_date) < self.today:
            raise ValueError("the effective date is in the past")
        acc["status"], acc["removal_date"] = "removal-scheduled", d(effective_date).isoformat()
        return {"employee_id": e["id"], "account": acc}

    def request_equipment_return(self, asset_id: str, method: str) -> dict:
        a = self._find("assets", "id", asset_id, "asset")
        if a["status"] != "assigned":
            raise ValueError(f"{a['id']} is {a['status']}")
        if method not in RETURN_METHODS:
            raise ValueError(f"method is one of {', '.join(RETURN_METHODS)}")
        a["status"], a["return_method"] = "return-requested", method
        return {"asset_id": a["id"], "item": a["item"], "employee_id": a["employee_id"], "status": a["status"],
                "return_method": method}

    def change_manager(self, employee_id: str, manager_id: str) -> dict:
        e, m = self._emp(employee_id), self._emp(manager_id)
        if m["id"] == e["id"] or m["status"] != "active":
            raise ValueError(f"{m['id']} cannot be the manager of {e['id']}")
        e["manager_id"] = m["id"]
        return self._row(e)


# ================================================================= recruiting
class Recruiting(_Base):
    def _req(self, requisition_id):
        return self._find("requisitions", "id", requisition_id, "requisition")

    def _app(self, application_id):
        return self._find("applications", "id", application_id, "application")

    def _cand(self, candidate_id):
        return self._find("candidates", "id", candidate_id, "candidate")

    def _person(self, employee_id):
        e = self._emp(employee_id)
        return {"employee_id": e["id"], "name": e["name"], "time_zone": e["time_zone"]}

    def list_requisitions(self, status: str = "open") -> list:
        return [{"requisition_id": r["id"], "title": r["title"], "department": r["department"], "location": r["location"],
                 "status": r["status"], "openings": r["openings"]}
                for r in self.db["requisitions"] if not status or r["status"] == status.strip()]

    def get_requisition(self, requisition_id: str) -> dict:
        r = self._req(requisition_id)
        out = {k: r[k] for k in ("title", "department", "job_family", "location", "work_mode", "status", "openings")}
        out = {"requisition_id": r["id"], **out}
        if r["work_mode"] == "remote":
            out["eligible_states"] = r["eligible_states"]
        else:
            out["office_state"] = r["office_state"]
        out["hiring_manager"] = self._person(r["hiring_manager_id"])
        out["recruiter"] = self._person(r["recruiter_id"])
        out["pay_range_usd"] = r["pay_range"]
        out["must_haves"] = {"minimum_years_experience": r["min_years"], "certifications": r["certifications"],
                             "visa_sponsorship_available": r["sponsorship"],
                             "knockout_questions": r["knockout_questions"]}
        out["competencies"] = r["competencies"]
        out["interview_plan"] = {kind: [{"seat": s["seat"], "primary": self._person(s["primary"]),
                                         "backup": self._person(s["backup"])} for s in seats]
                                 for kind, seats in r["interview_plan"].items()}
        return out

    def _app_row(self, a):
        c = self._cand(a["candidate_id"])
        return {"application_id": a["id"], "candidate_id": c["id"], "name": c["name"], "stage": a["stage"],
                "entered_stage_on": a["entered_stage_on"], "applied_on": a["applied_on"]}

    def list_applications(self, requisition_id: str, stage: str = "") -> list:
        r = self._req(requisition_id)
        return [self._app_row(a) for a in self.db["applications"]
                if a["requisition_id"] == r["id"] and (not stage or a["stage"] == stage.strip())]

    def _cand_view(self, c):
        return {"candidate_id": c["id"], "name": c["name"], "email": c["email"], "job_family": c["job_family"],
                "headline": c["headline"],
                "city": c["city"], "state": c["state"], "willing_to_relocate": c["willing_to_relocate"],
                "years_experience": c["years_experience"], "certifications": c["certifications"],
                "authorized_to_work_in_us": c["work_authorized"], "needs_visa_sponsorship": c["needs_sponsorship"]}

    def get_application(self, application_id: str) -> dict:
        a = self._app(application_id)
        out = {**self._app_row(a), "requisition_id": a["requisition_id"], "source": a["source"],
               "candidate": self._cand_view(self._cand(a["candidate_id"])),
               "knockout_answers": a["knockout_answers"], "salary_expectation_usd": a["salary_expectation"],
               "availability_central_time": a["availability"], "rejection_reasons": a["reasons"], "tags": a["tags"]}
        out["interviews"] = [self._iv_view(i) for i in self.db["interviews"] if i["application_id"] == a["id"]]
        return out

    def search_talent_pool(self, job_family: str = "", keyword: str = "", state: str = "", min_years: float = 0,
                           certification: str = "") -> list:
        words = fold(keyword).split()
        out = []
        for c in self.db["candidates"]:
            if not c["in_talent_pool"]:
                continue
            if job_family and c["job_family"] != job_family.strip().lower():
                continue
            text = fold(c["headline"] + " " + " ".join(c["skills"]))
            if words and not all(w in text for w in words):
                continue
            if state and c["state"] != state.strip().upper():
                continue
            if c["years_experience"] < float(min_years):
                continue
            if certification and fold(certification) not in [fold(x) for x in c["certifications"]]:
                continue
            out.append({"candidate_id": c["id"], "name": c["name"], "job_family": c["job_family"],
                        "headline": c["headline"], "state": c["state"],
                        "years_experience": c["years_experience"], "certifications": c["certifications"]})
        return out[:50]

    def get_candidate(self, candidate_id: str) -> dict:
        c = self._cand(candidate_id)
        return {**self._cand_view(c), "skills": c["skills"], "added_to_talent_pool_on": c["added_to_pool"],
                "do_not_contact": c["do_not_contact"], "last_contacted_on": c["last_contacted"],
                "former_employee": c["former_employee"], "eligible_for_rehire": c["rehire_eligible"],
                "applications": [{"application_id": a["id"], "requisition_id": a["requisition_id"], "stage": a["stage"]}
                                 for a in self.db["applications"] if a["candidate_id"] == c["id"]]}

    def add_to_requisition(self, candidate_id: str, requisition_id: str) -> dict:
        c, r = self._cand(candidate_id), self._req(requisition_id)
        if r["status"] != "open":
            raise ValueError(f"{r['id']} is {r['status']}")
        if any(a["candidate_id"] == c["id"] and a["requisition_id"] == r["id"] for a in self.db["applications"]):
            raise ValueError(f"{c['id']} already has an application for {r['id']}")
        a = {"id": self._next("A"), "candidate_id": c["id"], "requisition_id": r["id"], "stage": "sourced",
             "entered_stage_on": self.db["today"], "applied_on": self.db["today"], "source": "talent pool",
             "knockout_answers": {}, "salary_expectation": None, "availability": [], "reasons": [], "tags": []}
        self.db["applications"].append(a)
        return self._app_row(a)

    def send_outreach(self, application_id: str, template: str) -> dict:
        a = self._app(application_id)
        c = self._cand(a["candidate_id"])
        if template not in TEMPLATES:
            raise ValueError(f"unknown template {template!r}; templates are {', '.join(TEMPLATES)}")
        if c["do_not_contact"]:
            raise ValueError(f"{c['id']} asked not to be contacted; the message was not sent")
        self.db["outreach"].append({"candidate_id": c["id"], "requisition_id": a["requisition_id"], "template": template,
                                    "sent_on": self.db["today"]})
        c["last_contacted"] = self.db["today"]
        return {"application_id": a["id"], "candidate_id": c["id"], "template": template, "sent_on": self.db["today"]}

    def move_application(self, application_id: str, stage: str) -> dict:
        a = self._app(application_id)
        if stage == "rejected":
            raise ValueError("use reject_application to reject, with the reason codes")
        if stage not in STAGES:
            raise ValueError(f"unknown stage {stage!r}; stages are {', '.join(STAGES)}")
        if stage not in MOVES[a["stage"]]:
            raise ValueError(f"{a['id']} is in {a['stage']}; it can move to {', '.join(MOVES[a['stage']]) or 'nothing'}")
        if a["stage"] == "panel" and stage in ("offer", "hm-review"):
            panels = [i for i in self.db["interviews"] if i["application_id"] == a["id"] and i["kind"] == "panel"
                      and i["status"] == "scheduled"]
            if not panels:
                raise ValueError(f"{a['id']} has no panel interview")
            for i in panels:
                if d(i["start"]) >= self.today:
                    raise ValueError(f"the panel interview {i['id']} has not happened yet")
                done = {s["interviewer_id"] for s in self.db["scorecards"] if s["interview_id"] == i["id"]}
                missing = [x for x in i["interviewer_ids"] if x not in done]
                if missing:
                    raise ValueError(f"scorecards are missing for {', '.join(missing)} on {i['id']}")
        a["stage"], a["entered_stage_on"] = stage, self.db["today"]
        return self._app_row(a)

    def reject_application(self, application_id: str, reason_codes: list[str], note: str = "") -> dict:
        a = self._app(application_id)
        if a["stage"] in ("hired", "rejected", "withdrawn"):
            raise ValueError(f"{a['id']} is {a['stage']}")
        codes = sorted(set(reason_codes))
        bad = [x for x in codes if x not in REJECT_REASONS]
        if not codes or bad:
            raise ValueError(f"give one or more reason codes from: {', '.join(REJECT_REASONS)}")
        a["stage"], a["entered_stage_on"], a["reasons"], a["note"] = "rejected", self.db["today"], codes, nfc(note)
        for i in self.db["interviews"]:
            if i["application_id"] == a["id"] and i["status"] == "scheduled" and d(i["start"]) >= self.today:
                self._cancel(i)
        return {**self._app_row(a), "rejection_reasons": codes, "email": "rejection email sent to the candidate"}

    def tag_application(self, application_id: str, tag: str) -> dict:
        a = self._app(application_id)
        if tag not in TAGS:
            raise ValueError(f"unknown tag {tag!r}; tags are {', '.join(TAGS)}")
        if tag not in a["tags"]:
            a["tags"] = sorted(a["tags"] + [tag])
        return {"application_id": a["id"], "tags": a["tags"]}

    def list_codes(self) -> dict:
        return {"stages": list(STAGES), "rejection_reasons": list(REJECT_REASONS), "tags": list(TAGS),
                "outreach_templates": list(TEMPLATES), "interview_kinds": INTERVIEW_MINUTES,
                "recommendations": list(RECOMMENDATIONS), "rating_scale": {"4": "Exceeds", "3": "Meets",
                                                                           "2": "Partially meets", "1": "Does not meet"}}

    # ----- interviews -----
    def _iv_view(self, i):
        return {"interview_id": i["id"], "application_id": i["application_id"], "kind": i["kind"], "start": i["start"],
                "end": i["end"], "interviewer_ids": i["interviewer_ids"], "status": i["status"],
                "scorecards_from": sorted(s["interviewer_id"] for s in self.db["scorecards"] if s["interview_id"] == i["id"])}

    def _interviewers(self, interviewer_ids):
        ids = [str(x).strip() for x in interviewer_ids]
        if not ids or len(set(ids)) != len(ids):
            raise ValueError("give one or more different interviewer ids")
        for x in ids:
            if self._emp(x)["status"] != "active":
                raise ValueError(f"{x} is not an active employee")
        return ids

    def schedule_interview(self, application_id: str, kind: str, start: str, interviewer_ids: list[str]) -> dict:
        a = self._app(application_id)
        if kind not in INTERVIEW_MINUTES:
            raise ValueError(f"kind is one of {', '.join(INTERVIEW_MINUTES)}")
        if a["stage"] != kind:
            raise ValueError(f"{a['id']} is in the {a['stage']} stage; a {kind} interview needs the {kind} stage")
        if any(i["application_id"] == a["id"] and i["kind"] == kind and i["status"] == "scheduled"
               for i in self.db["interviews"]):
            raise ValueError(f"{a['id']} already has a scheduled {kind} interview; reschedule or cancel it")
        begin = dt(start)
        if begin.date() <= self.today:
            raise ValueError("interviews are booked for a day after today")
        end = begin + timedelta(minutes=INTERVIEW_MINUTES[kind])
        ids = self._interviewers(interviewer_ids)
        self._check_free(ids, begin, end)
        i = {"id": self._next("IV"), "application_id": a["id"], "kind": kind, "start": fmt(begin), "end": fmt(end),
             "interviewer_ids": ids, "status": "scheduled"}
        c = self._cand(a["candidate_id"])
        i["event_id"] = self._add_event(self._label("interview", kind=kind, name=c["name"]), "interview", begin, end, ids,
                                        interview_id=i["id"])["id"]
        self.db["interviews"].append(i)
        return {**self._iv_view(i), "invitation": "sent to the candidate and the interviewers"}

    def reschedule_interview(self, interview_id: str, start: str, interviewer_ids: list[str]) -> dict:
        i = self._find("interviews", "id", interview_id, "interview")
        if i["status"] != "scheduled":
            raise ValueError(f"{i['id']} is {i['status']}")
        if d(i["start"]) <= self.today:
            raise ValueError(f"{i['id']} is today or in the past; it can't be changed")
        begin = dt(start)
        if begin.date() <= self.today:
            raise ValueError("interviews are booked for a day after today")
        end = begin + timedelta(minutes=INTERVIEW_MINUTES[i["kind"]])
        ids = self._interviewers(interviewer_ids)
        self._check_free(ids, begin, end, skip_event=i["event_id"])
        i["start"], i["end"], i["interviewer_ids"] = fmt(begin), fmt(end), ids
        e = self._find("events", "id", i["event_id"], "event")
        e["start"], e["end"], e["attendee_ids"] = fmt(begin), fmt(end), ids
        return {**self._iv_view(i), "invitation": "updated invitation sent to the candidate and the interviewers"}

    def _cancel(self, i):
        i["status"] = "cancelled"
        self._find("events", "id", i["event_id"], "event")["status"] = "cancelled"

    def cancel_interview(self, interview_id: str, reason: str) -> dict:
        i = self._find("interviews", "id", interview_id, "interview")
        if i["status"] != "scheduled":
            raise ValueError(f"{i['id']} is {i['status']}")
        if d(i["start"]) < self.today:
            raise ValueError(f"{i['id']} already took place")
        self._cancel(i)
        return {**self._iv_view(i), "notice": "cancellation sent to the candidate and the interviewers"}

    def list_interviews(self, requisition_id: str = "", application_id: str = "", interviewer_id: str = "",
                        date_from: str = "", date_to: str = "") -> list:
        out = []
        for i in self.db["interviews"]:
            a = self._app(i["application_id"])
            if requisition_id and a["requisition_id"] != requisition_id.strip():
                continue
            if application_id and i["application_id"] != application_id.strip():
                continue
            if interviewer_id and interviewer_id.strip() not in i["interviewer_ids"]:
                continue
            if date_from and d(i["start"]) < d(date_from):
                continue
            if date_to and d(i["start"]) > d(date_to):
                continue
            out.append({**self._iv_view(i), "candidate": self._cand(a["candidate_id"])["name"],
                        "requisition_id": a["requisition_id"]})
        return out

    def list_scorecards(self, interview_id: str) -> list:
        i = self._find("interviews", "id", interview_id, "interview")
        return [{"interviewer_id": s["interviewer_id"], "name": self._emp(s["interviewer_id"])["name"], "ratings": s["ratings"],
                 "recommendation": s["recommendation"], "submitted_on": s["submitted_on"]}
                for s in self.db["scorecards"] if s["interview_id"] == i["id"]]

    def submit_scorecard(self, interview_id: str, interviewer_id: str, ratings: dict[str, int], recommendation: str) -> dict:
        i = self._find("interviews", "id", interview_id, "interview")
        if i["status"] != "scheduled" or d(i["start"]) >= self.today:
            raise ValueError(f"{i['id']} has not taken place; scorecards come after the interview")
        if interviewer_id not in i["interviewer_ids"]:
            raise ValueError(f"{interviewer_id} was not an interviewer on {i['id']}")
        comps = self._req(self._app(i["application_id"])["requisition_id"])["competencies"]
        spelled = {fold(c): c for c in comps}
        clean = {}
        for k, v in ratings.items():
            comp = spelled.get(fold(k))
            if comp is None or comp in clean:
                raise ValueError(f"rate exactly these competencies: {', '.join(comps)}")
            if isinstance(v, bool) or not isinstance(v, (int, float, str)) or ascii_digits(str(v)).strip() not in ("1", "2", "3", "4"):
                raise ValueError(f"rating for {k!r} must be 1, 2, 3 or 4")
            clean[comp] = int(ascii_digits(str(v)).strip())
        if len(clean) != len(comps):
            raise ValueError(f"rate exactly these competencies: {', '.join(comps)}")
        if recommendation not in RECOMMENDATIONS:
            raise ValueError(f"recommendation is one of {', '.join(RECOMMENDATIONS)}")
        self.db["scorecards"] = [s for s in self.db["scorecards"]
                                 if not (s["interview_id"] == i["id"] and s["interviewer_id"] == interviewer_id)]
        s = {"interview_id": i["id"], "interviewer_id": interviewer_id, "ratings": clean,
             "recommendation": recommendation, "submitted_on": self.db["today"]}
        self.db["scorecards"].append(s)
        return s


# =================================================================== calendar
class Calendar(_Base):
    def _range(self, date_from, date_to):
        a, b = d(date_from), d(date_to)
        if b < a:
            raise ValueError("date_to is before date_from")
        if (b - a).days > 31:
            raise ValueError("ask for at most 31 days at a time")
        return datetime.combine(a, datetime.min.time()), datetime.combine(b + timedelta(days=1), datetime.min.time())

    def freebusy(self, employee_ids: list[str], date_from: str, date_to: str) -> dict:
        lo, hi = self._range(date_from, date_to)
        out = {}
        for x in employee_ids:
            e = self._emp(x)
            busy = sorted(({"start": v["start"], "end": v["end"], "kind": v["kind"] if v["kind"] in ("interview", "out-of-office") else "busy"}
                           for v in self.db["events"] if v["status"] == "active" and e["id"] in v["attendee_ids"]
                           and dt(v["start"]) < hi and lo < dt(v["end"])), key=lambda v: v["start"])
            out[e["id"]] = {"name": e["name"], "time_zone": e["time_zone"], "busy": busy}
        return out

    def list_events(self, employee_id: str, date_from: str, date_to: str) -> list:
        lo, hi = self._range(date_from, date_to)
        e = self._emp(employee_id)
        return sorted(({"event_id": v["id"], "title": v["title"], "kind": v["kind"], "start": v["start"], "end": v["end"],
                        "attendee_ids": v["attendee_ids"]} for v in self.db["events"]
                       if v["status"] == "active" and e["id"] in v["attendee_ids"] and dt(v["start"]) < hi and lo < dt(v["end"])),
                      key=lambda v: v["start"])

    def create_event(self, title: str, kind: str, start: str, end: str, attendee_ids: list[str]) -> dict:
        if kind not in EVENT_KINDS:
            raise ValueError(f"kind is one of {', '.join(EVENT_KINDS)}")
        begin, finish = dt(start), dt(end)
        if finish <= begin or finish.date() != begin.date():
            raise ValueError("the event must end after it starts, on the same day")
        if begin.date() < self.today:
            raise ValueError("the event is in the past")
        ids = [str(x).strip() for x in attendee_ids]
        if len(ids) < 1 or len(set(ids)) != len(ids):
            raise ValueError("give one or more different attendee ids")
        for x in ids:
            if self._emp(x)["status"] not in ("active", "pre-hire", "separating"):
                raise ValueError(f"{x} can't be invited")
        self._check_free(ids, begin, finish)
        e = self._add_event(nfc(title), kind, begin, finish, ids)
        return {"event_id": e["id"], "title": e["title"], "kind": kind, "start": e["start"], "end": e["end"],
                "attendee_ids": ids}

    def cancel_event(self, event_id: str) -> dict:
        e = self._find("events", "id", event_id, "event")
        if e["status"] != "active":
            raise ValueError(f"{e['id']} is {e['status']}")
        if e["kind"] not in EVENT_KINDS:
            raise ValueError(f"{e['id']} is a {e['kind']} entry; change it in the system that owns it")
        e["status"] = "cancelled"
        return {"event_id": e["id"], "status": "cancelled"}


# ==================================================================== payroll
class Payroll(_Base):
    def _period(self, period_id):
        return self._find("pay_periods", "id", period_id, "pay period")

    def _run(self, pay_run_id):
        return self._find("pay_runs", "id", pay_run_id, "pay run")

    def list_pay_periods(self) -> list:
        return [{"period_id": p["id"], "start": p["start"], "end": p["end"], "pay_date": p["pay_date"],
                 "status": p["status"]} for p in self.db["pay_periods"]]

    def list_pay_runs(self, period_id: str = "") -> list:
        return [{"pay_run_id": r["id"], "period_id": r["period_id"], "status": r["status"], "lines": len(r["lines"])}
                for r in self.db["pay_runs"] if not period_id or r["period_id"] == period_id.strip()]

    def get_pay_run(self, pay_run_id: str, employee_id: str = "") -> dict:
        r = self._run(pay_run_id)
        lines = [ln for ln in r["lines"] if not employee_id or ln["employee_id"] == employee_id.strip()]
        return {"pay_run_id": r["id"], "period_id": r["period_id"], "status": r["status"],
                "lines": [{"line_id": ln["id"], "employee_id": ln["employee_id"], "code": ln["code"],
                           "workweek_start": ln["workweek_start"], "hours": ln.get("hours"), "amount": ln["amount"],
                           "note": ln["note"]} for ln in lines]}

    def list_pay_codes(self) -> dict:
        return {"pay_codes": PAY_CODES, "codes_you_can_add": list(MANUAL_CODES),
                "timesheet_return_codes": list(RETURN_CODES)}

    def add_pay_line(self, pay_run_id: str, employee_id: str, code: str, amount: float, workweek_start: str,
                     note: str = "") -> dict:
        r = self._run(pay_run_id)
        p = self._period(r["period_id"])
        if r["status"] != "draft" or p["status"] != "open":
            raise ValueError(f"pay period {p['id']} is closed; its pay run {r['id']} can't be changed")
        e = self._emp(employee_id)
        if code not in MANUAL_CODES:
            raise ValueError(f"code {code!r} can't be added by hand; codes you can add are {', '.join(MANUAL_CODES)}")
        if code == "OT" and e["flsa_status"] != "non-exempt":
            raise ValueError(f"{e['id']} is exempt; exempt employees don't get overtime")
        week = d(workweek_start)
        if week.weekday() != 6 or not (d(p["start"]) <= week <= d(p["end"])):
            raise ValueError(f"workweek_start is the Sunday that starts a workweek of {p['id']} "
                             f"({p['start']} or {(d(p['start']) + timedelta(days=7)).isoformat()})")
        value = cents(amount)
        if value <= 0:
            raise ValueError("the amount must be more than zero")
        line = {"id": self._next("PL", 5), "employee_id": e["id"], "code": code, "workweek_start": week.isoformat(),
                "amount": str(value), "note": nfc(note), "manual": True}
        r["lines"].append(line)
        return {"pay_run_id": r["id"], "line_id": line["id"], "employee_id": e["id"], "code": code,
                "workweek_start": line["workweek_start"], "amount": line["amount"]}

    def remove_pay_line(self, pay_run_id: str, line_id: str) -> dict:
        r = self._run(pay_run_id)
        if r["status"] != "draft":
            raise ValueError(f"pay run {r['id']} is final; it can't be changed")
        line = next((ln for ln in r["lines"] if ln["id"] == line_id.strip()), None)
        if line is None:
            raise ValueError(f"no line {line_id!r} in {r['id']}")
        if not line.get("manual"):
            raise ValueError(f"{line['id']} comes from approved timesheets or the bonus feed; it can't be removed by hand")
        r["lines"].remove(line)
        return {"pay_run_id": r["id"], "removed": line["id"]}

    def _ts_view(self, t, full=True):
        e = self._emp(t["employee_id"])
        out = {"timesheet_id": t["id"], "employee_id": e["id"], "name": e["name"], "department": e["department"],
               "period_id": t["period_id"], "status": t["status"], "return_code": t["return_code"]}
        if full:
            out["work_state"], out["flsa_status"] = e["work_state"], e["flsa_status"]
            out["pay_rates"] = e.get("rates")
            out["entries"] = t["entries"]
        return out

    def list_timesheets(self, period_id: str, status: str = "", department: str = "", employee_id: str = "") -> list:
        p = self._period(period_id)
        return [self._ts_view(t, False) for t in self.db["timesheets"] if t["period_id"] == p["id"]
                and (not status or t["status"] == status.strip())
                and (not employee_id or t["employee_id"] == employee_id.strip())
                and (not department or fold(self._emp(t["employee_id"])["department"]) == fold(department))]

    def get_timesheet(self, timesheet_id: str) -> dict:
        return self._ts_view(self._find("timesheets", "id", timesheet_id, "timesheet"))

    def approve_timesheet(self, timesheet_id: str) -> dict:
        t = self._find("timesheets", "id", timesheet_id, "timesheet")
        if t["status"] != "submitted":
            raise ValueError(f"{t['id']} is {t['status']}")
        if self._period(t["period_id"])["status"] != "open":
            raise ValueError(f"pay period {t['period_id']} is closed")
        open_entry = next((x for x in t["entries"] if x["code"] in ("REG", "LEAD") and not x.get("out")), None)
        if open_entry:
            raise ValueError(f"{t['id']} has a work entry with no out punch on {open_entry['date']}; it can't be approved")
        t["status"] = "approved"
        return self._ts_view(t, False)

    def return_timesheet(self, timesheet_id: str, reason_code: str, note: str = "") -> dict:
        t = self._find("timesheets", "id", timesheet_id, "timesheet")
        if t["status"] != "submitted":
            raise ValueError(f"{t['id']} is {t['status']}")
        if reason_code not in RETURN_CODES:
            raise ValueError(f"unknown code {reason_code!r}; codes are {', '.join(RETURN_CODES)}")
        t["status"], t["return_code"], t["note"] = "returned", reason_code, nfc(note)
        return self._ts_view(t, False)

    def _final(self, employee_id):
        return next((f for f in self.db["final_pays"] if f["employee_id"] == employee_id), None)

    def get_final_pay(self, employee_id: str) -> dict:
        e = self._emp(employee_id)
        f = self._final(e["id"])
        if f is None:
            raise ValueError(f"no final pay for {e['id']}")
        return dict(f)

    def prepare_final_pay(self, employee_id: str, final_wages: float, vacation_payout: float, pay_date: str) -> dict:
        e = self._emp(employee_id)
        if not e["separation"]:
            raise ValueError(f"record the separation of {e['id']} in the HR system first")
        f = self._final(e["id"])
        if f and f["status"] == "approved":
            raise ValueError(f"the final pay of {e['id']} is approved and released; it can't be changed")
        wages, payout = cents(final_wages, "final_wages"), cents(vacation_payout, "vacation_payout")
        if wages < 0 or payout < 0:
            raise ValueError("amounts can't be negative")
        if d(pay_date) < self.today:
            raise ValueError("the pay date is in the past")
        new = {"employee_id": e["id"], "final_wages": str(wages), "vacation_payout": str(payout),
               "total": str(wages + payout), "pay_date": d(pay_date).isoformat(), "status": "draft"}
        if f:
            f.update(new)
        else:
            self.db["final_pays"].append(new)
        return new

    def approve_final_pay(self, employee_id: str) -> dict:
        e = self._emp(employee_id)
        f = self._final(e["id"])
        if f is None:
            raise ValueError(f"no final pay for {e['id']}; prepare it first")
        if f["status"] == "approved":
            raise ValueError(f"the final pay of {e['id']} is already approved")
        f["status"] = "approved"
        return {**f, "notice": "payment released; it can't be recalled"}


# ----------------------------------------------------------------- endpoints
HRIS_TOOLS = {
    "find_employees": "Find employees by words in their name, by department, by manager id or by status (active, pre-hire, separating).",
    "get_employee": "Show an employee's record: job, manager, location, work state and time zone, hire date, FLSA status, pay, direct reports, leave balances (days), accounts, assets, equipment requests, buddy, tuition reimbursed this year and separation.",
    "list_departments": "List the departments with their head and HR partner.",
    "list_codes": "List the codes the HR system accepts: leave types, leave denial codes, account systems, equipment items, separation types, equipment return methods and case escalation teams.",
    "list_leave_requests": "List leave requests, filtered by status (pending, approved, denied), department, employee, leave type, and dates (requests that overlap date_from–date_to).",
    "get_leave_request": "Show one leave request with its working days and submission date.",
    "approve_leave_request": "Approve a pending leave request. Vacation and sick days come off the balance; the leave goes on the employee's calendar.",
    "deny_leave_request": "Deny a pending leave request with a denial code and an optional note.",
    "list_cases": "List HR cases by status (open, resolved, escalated).",
    "get_case": "Show an HR case with the employee's question.",
    "resolve_case": "Resolve an open HR case with the handbook clause number and the answer (a number with days, weeks, hours or USD; a date YYYY-MM-DD; or yes/no).",
    "escalate_case": "Escalate an open HR case to a team (employee-relations, payroll or benefits) with an optional note.",
    "request_account": "Request a new account in a system for a pre-hire or active employee.",
    "request_equipment": "Request an equipment item for an employee, shipped to the office or home.",
    "assign_buddy": "Assign an onboarding buddy to a new employee.",
    "record_separation": "Record that an employee is leaving: last day (YYYY-MM-DD), type (resignation or discharge) and, for a resignation, the notice date.",
    "schedule_access_removal": "Schedule the removal of one of a leaving employee's active accounts, effective on a date.",
    "request_equipment_return": "Request the return of an assigned equipment asset: drop-off or shipping-label.",
    "change_manager": "Change an employee's manager.",
}
RECRUITING_TOOLS = {
    "list_requisitions": "List requisitions (job openings) by status (open, filled, closed).",
    "get_requisition": "Show a requisition: location and work mode, hiring manager, recruiter, pay range, must-have criteria, competencies and the interview plan (seats with primary and backup interviewers and their time zones).",
    "list_applications": "List the applications of a requisition, optionally in one stage.",
    "get_application": "Show an application: candidate profile, knockout answers, salary expectation, availability windows (Central time), rejection reasons, tags and interviews.",
    "search_talent_pool": "Search the talent pool by job family (engineering, office, sales, support, warehouse), words in headline or skills, home state (two letters), minimum years of experience, or certification name. Returns at most 50 people.",
    "get_candidate": "Show a candidate: profile, skills, contact preferences, last contact date, former-employee and rehire status, and applications.",
    "add_to_requisition": "Add a talent-pool candidate to a requisition as a sourced application.",
    "send_outreach": "Email an outreach template to the candidate of an application.",
    "move_application": "Move an application to another stage (not rejected).",
    "reject_application": "Reject an application with one or more reason codes. The rejection email goes to the candidate at once.",
    "tag_application": "Add a tag to an application.",
    "list_codes": "List stages, rejection reasons, tags, outreach templates, interview kinds and lengths, recommendations and the rating scale.",
    "schedule_interview": "Book an interview (phone-screen or panel) for an application at a start time (YYYY-MM-DDTHH:MM, Central) with the interviewers. The length comes from the kind. Invitations go out at once.",
    "reschedule_interview": "Change the start time and the interviewers of a scheduled interview.",
    "cancel_interview": "Cancel a scheduled interview with a reason.",
    "list_interviews": "List interviews by requisition, application, interviewer or dates.",
    "list_scorecards": "Show the scorecards already submitted for an interview: interviewer, rating for each competency, recommendation and date.",
    "submit_scorecard": "Enter an interviewer's scorecard for an interview that has taken place: a rating 1–4 for each competency of the requisition and a recommendation.",
}
CALENDAR_TOOLS = {
    "freebusy": "Show the busy times (start, end, kind) and time zone of one or more employees between two dates (Central time).",
    "list_events": "List one employee's calendar events between two dates.",
    "create_event": "Create a calendar event (kind meeting, hr-orientation, manager-1on1 or buddy-intro) from start to end (YYYY-MM-DDTHH:MM, Central) with the attendees.",
    "cancel_event": "Cancel a calendar event that was created as a meeting.",
}
PAYROLL_TOOLS = {
    "list_pay_periods": "List the pay periods with dates, pay dates and status (open or closed).",
    "list_pay_runs": "List pay runs, optionally for one pay period.",
    "get_pay_run": "Show the lines of a pay run, optionally for one employee.",
    "list_pay_codes": "List the pay codes, the codes that can be added by hand and the timesheet return codes.",
    "add_pay_line": "Add a pay line (OT, MEAL or ADJ) for an employee to a draft pay run, with the amount in USD and the Sunday that starts the workweek.",
    "remove_pay_line": "Remove a line that was added by hand from a draft pay run.",
    "list_timesheets": "List the timesheets of a pay period by status (submitted, approved, returned), department or employee.",
    "get_timesheet": "Show a timesheet with the employee's work state, FLSA status, pay rates and entries.",
    "approve_timesheet": "Approve a submitted timesheet.",
    "return_timesheet": "Return a submitted timesheet to the employee with a return code and an optional note.",
    "prepare_final_pay": "Prepare (or change) the final pay draft of a leaving employee: final wages, vacation payout (USD) and pay date.",
    "get_final_pay": "Show the final pay of an employee.",
    "approve_final_pay": "Approve and release the final pay of an employee.",
}
WRITE_TOOLS = {"approve_leave_request", "deny_leave_request", "resolve_case", "escalate_case", "request_account",
               "request_equipment", "assign_buddy", "record_separation", "schedule_access_removal",
               "request_equipment_return", "change_manager", "add_to_requisition", "send_outreach", "move_application",
               "reject_application", "tag_application", "schedule_interview", "reschedule_interview", "cancel_interview",
               "submit_scorecard", "create_event", "cancel_event", "add_pay_line", "remove_pay_line",
               "approve_timesheet", "return_timesheet", "prepare_final_pay", "approve_final_pay"}
ENDPOINTS = {
    "hris": (Hris, "HR information system of Larkspur Supply Co.: employee records, departments, leave requests and "
                   "balances, HR cases, onboarding accounts and equipment, buddies, separations and equipment returns.",
             HRIS_TOOLS),
    "recruiting": (Recruiting, "Applicant tracking system of Larkspur Supply Co.: requisitions, candidates, the talent "
                               "pool, applications and their stages, outreach, interviews and scorecards.", RECRUITING_TOOLS),
    "calendar": (Calendar, "Work calendar of Larkspur Supply Co. employees: free/busy times and events.", CALENDAR_TOOLS),
    "payroll": (Payroll, "Time and payroll system of Larkspur Supply Co.: pay periods, timesheets, pay runs and their "
                         "lines, and final pay.", PAYROLL_TOOLS),
}


def systems(db):
    return {name: cls(db) for name, (cls, _, _) in ENDPOINTS.items()}


def project(db):
    """判分读的投影：自然键 → 值。生成的编号不进键（同一件事换个次序做，编号不同，投影相同）。"""
    out = {}
    akey = {a["id"]: f"{a['candidate_id']}/{a['requisition_id']}" for a in db["applications"]}
    for e in db["employees"]:
        base = f"employee/{e['id']}"
        for k in ("status", "manager_id", "buddy_id", "separation"):
            out[f"{base}/{k}"] = e[k]
        for t, v in e["balances"].items():
            out[f"balance/{e['id']}/{t}"] = v
        for acc in e["accounts"]:
            out[f"account/{e['id']}/{acc['system']}"] = [acc["status"], acc["removal_date"]]
    for a in db["assets"]:
        out[f"asset/{a['id']}"] = [a["employee_id"], a["status"], a.get("return_method")]
    reqs = {}
    for r in db["equipment_requests"]:
        reqs.setdefault(f"equipment/{r['employee_id']}/{r['item']}", []).append([r["ship_to"], r["status"]])
    out.update({k: sorted(v) for k, v in reqs.items()})
    for r in db["leave_requests"]:
        out[f"leave/{r['id']}"] = [r["status"], r["denial_code"]]
    for c in db["cases"]:
        out[f"case/{c['id']}"] = [c["status"], c["clause"], c["answer"], c["team"]]
    for a in db["applications"]:
        base = f"application/{akey[a['id']]}"
        out[f"{base}/stage"] = a["stage"]
        out[f"{base}/reasons"] = sorted(a["reasons"])
        out[f"{base}/tags"] = sorted(a["tags"])
    sent = {}
    for o in db["outreach"]:
        sent.setdefault(f"outreach/{o['candidate_id']}/{o['requisition_id']}", []).append(o["template"])
    out.update({k: sorted(v) for k, v in sent.items()})
    for i in db["interviews"]:
        if i["status"] == "scheduled":
            out[f"interview/{akey[i['application_id']]}/{i['kind']}"] = [i["start"], i["end"], sorted(i["interviewer_ids"])]
    ivs = {i["id"]: i for i in db["interviews"]}
    for s in db["scorecards"]:
        i = ivs[s["interview_id"]]
        out[f"scorecard/{akey[i['application_id']]}/{i['kind']}/{s['interviewer_id']}"] = [s["ratings"], s["recommendation"]]
    events = {}
    for e in db["events"]:
        if e["status"] == "active" and e["kind"] != "interview":
            events.setdefault(f"event/{e['kind']}/{'+'.join(sorted(e['attendee_ids']))}", []).append([e["start"], e["end"]])
    out.update({k: sorted(v) for k, v in events.items()})
    for t in db["timesheets"]:
        out[f"timesheet/{t['id']}"] = [t["status"], t["return_code"]]
    for r in db["pay_runs"]:
        sums = {}
        for ln in r["lines"]:
            k = f"payline/{r['id']}/{ln['employee_id']}/{ln['code']}/{ln['workweek_start']}"
            sums[k] = sums.get(k, Decimal("0")) + Decimal(ln["amount"])
        out.update({k: str(v) for k, v in sums.items()})
        out[f"payrun/{r['id']}/status"] = r["status"]
    for f in db["final_pays"]:
        out[f"final-pay/{f['employee_id']}/terms"] = [f["final_wages"], f["vacation_payout"], f["pay_date"]]
        out[f"final-pay/{f['employee_id']}/status"] = f["status"]
    return {k: json.dumps(v, sort_keys=True) for k, v in out.items()}


def load(state: Path):
    return json.loads((Path(state) / "hr.json").read_text(encoding="utf-8"))


def save(state: Path, db):
    (Path(state) / "hr.json").write_text(json.dumps(db, indent=1, ensure_ascii=False), encoding="utf-8")
