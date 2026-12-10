"""People Ops 世界的造题：十个家族按种子出题，真值由参照解（本文件的 solve_* 函数）照手册算出。

一个家族对应 G 人力资源的一种付费题型（排序见 FAMILIES 的 g）。每条题现造一家公司（Larkspur Supply Co.，人名从
词表随机组合，全是虚构），再按家族加上这道题要的数据与陷阱；参照解只读造好的数据与手册的规则，算出金标准动作。
generate() 末尾把金标准动作在业务系统上空跑一遍：被系统拒绝就说明生成器与系统对不上，直接报错。
同一组参数（家族、种子、版本）总造出同一个世界：随机数只来自 random.Random(字符串种子)，不遍历集合。
"""

import copy
import importlib.util
import random
import sys
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
GEN_VERSION = "people-ops-gen v1"


def _system():
    name = "otu_people_system"
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / "system.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


S = _system()
HANDBOOK = sorted(p.name for p in (HERE / "handbook").glob("*.md"))

FIRST = ["Aaliyah", "Abdul", "Adaeze", "Ahmed", "Aiko", "Alejandro", "Amara", "Anders", "Anika", "Arjun", "Astrid",
         "Bao", "Beatriz", "Bilal", "Caleb", "Camila", "Chidi", "Chloe", "Dalia", "Damien", "Dmitri", "Elif", "Emeka",
         "Esther", "Farah", "Felipe", "Gabriela", "Gideon", "Hana", "Hamza", "Ines", "Isaac", "Jamal", "Javier",
         "Jin", "Joanna", "Kai", "Kalani", "Kavya", "Keisha", "Kenji", "Laila", "Lars", "Leilani", "Lucia", "Malik",
         "Marisol", "Mateo", "Mei", "Mira", "Nadia", "Naveen", "Nia", "Nikolai", "Noor", "Olga", "Omar", "Oskar",
         "Paloma", "Priya", "Quentin", "Rafael", "Rania", "Ravi", "Renata", "Rohan", "Rosa", "Sanjay", "Selin",
         "Shira", "Soren", "Sunita", "Tamar", "Tariq", "Teodora", "Thabo", "Tomas", "Uma", "Valentina", "Viktor",
         "Wanjiru", "Wei", "Xavier", "Yara", "Yusuf", "Zainab", "Zoe", "Ines", "Graham", "Holly", "Owen", "Paige",
         "Russell", "Tessa", "Wade", "Brooke", "Dwayne", "Erin", "Grant", "Joelle"]
LAST = ["Abara", "Adeyemi", "Albescu", "Amundsen", "Arakawa", "Bajwa", "Barros", "Bekele", "Bianchi", "Brandt",
        "Castellano", "Chaudhry", "Chen", "Cieslak", "Dahl", "Delacroix", "Dimitrov", "Duarte", "Eklund", "Escobar",
        "Farouk", "Ferreira", "Fitzgerald", "Fujimoto", "Gallagher", "Garza", "Gondwe", "Haddad", "Halvorsen",
        "Hashemi", "Holloway", "Ibarra", "Iwu", "Jablonski", "Jovanovic", "Kamau", "Karlsson", "Kaur", "Kowalczyk",
        "Kuznetsova", "Lindqvist", "Lombardi", "Lucero", "Mahlangu", "Marchetti", "Mbeki", "Mendoza", "Moreau",
        "Nakamura", "Navarro", "Nguyen", "Novak", "Nwosu", "Okafor", "Okonkwo", "Oyelaran", "Pacheco", "Park",
        "Petrovic", "Quintero", "Rahman", "Ramirez", "Rasmussen", "Reyes", "Rossi", "Saarinen", "Salazar", "Santos",
        "Schreiber", "Sharma", "Silva", "Sokolov", "Tanaka", "Thorne", "Torres", "Trinh", "Uchenna", "Valdez",
        "Vasquez", "Vogel", "Wainwright", "Watanabe", "Whitfield", "Wojcik", "Yamamoto", "Yilmaz", "Zamora",
        "Zielinski", "Ortega", "Pierce", "Hargrove", "Kimura", "Lindgren", "Mwangi", "Osei", "Pham", "Quist",
        "Rinaldi", "Stavros", "Tembo"]

# 部门：(名, 职能族, 办公地, 团队数, 负责人头衔, 经理头衔, 成员头衔, 成员是小时工吗)
DEPTS = [
    ("Engineering", "engineering", ["Chicago", "Seattle", "Remote"], 2, "Director of Engineering", "Engineering Manager",
     ["Software Engineer", "Senior Software Engineer", "Data Engineer", "QA Engineer"], False),
    ("Finance", "office", ["Chicago", "Newark"], 1, "Controller", "Accounting Manager",
     ["Accountant", "Senior Accountant", "Payroll Specialist", "Financial Analyst"], False),
    ("Sales", "sales", ["Newark", "Oakland"], 2, "VP of Sales", "Sales Manager",
     ["Inside Sales Representative", "Sales Development Representative"], True),
    ("Customer Support", "support", ["Chicago", "Oakland", "Remote"], 2, "Director of Customer Support",
     "Support Manager", ["Support Specialist", "Senior Support Specialist"], True),
    ("Warehouse Operations", "warehouse", ["Chicago", "Oakland"], 2, "Director of Operations", "Warehouse Manager",
     ["Warehouse Associate", "Forklift Operator", "Shipping Clerk", "Shift Lead"], True),
    ("People", "office", ["Chicago"], 1, "Head of People", "HR Manager",
     ["HR Business Partner", "HR Business Partner", "Recruiter", "HR Coordinator"], False),
    ("Marketing", "office", ["Chicago", "Remote"], 1, "Director of Marketing", "Marketing Manager",
     ["Marketing Specialist", "Content Strategist"], False),
]
DEPT = {x[0]: x for x in DEPTS}
DEPT_ACCOUNTS = {"Engineering": ["github", "jira"], "Finance": ["erp"], "Sales": ["crm", "cpq"],
                 "Customer Support": ["helpdesk", "crm"], "Warehouse Operations": ["wms"], "People": ["hris-admin"],
                 "Marketing": ["cms"], "Executive": []}
DEPT_EQUIPMENT = {"Engineering": ["laptop-16"], "Finance": ["laptop-14"], "People": ["laptop-14"],
                  "Marketing": ["laptop-14"], "Sales": ["laptop-14", "headset"], "Customer Support": ["laptop-14", "headset"],
                  "Warehouse Operations": ["handheld-scanner", "safety-kit"], "Executive": ["laptop-14"]}
BLACKOUTS = {"Finance": [("2027-01-04", "2027-01-15"), ("2027-03-29", "2027-04-09")],
             "Customer Support": [("2027-02-01", "2027-02-05")],
             "Warehouse Operations": [("2027-02-22", "2027-03-05")], "Sales": [("2027-03-22", "2027-03-31")]}
REMOTE_STATES = ["IL", "NJ", "NY", "CA", "WA"]
CITY = {"IL": ["Chicago", "Evanston", "Naperville", "Aurora"], "NJ": ["Newark", "Jersey City", "Hoboken", "Edison"],
        "NY": ["Brooklyn", "Yonkers", "Buffalo", "Albany"], "CA": ["Oakland", "San Jose", "Fresno", "Sacramento"],
        "WA": ["Seattle", "Tacoma", "Spokane", "Bellevue"], "TX": ["Austin", "Dallas", "Houston"],
        "FL": ["Tampa", "Orlando", "Miami"], "OH": ["Columbus", "Cleveland"], "GA": ["Atlanta", "Savannah"],
        "AZ": ["Phoenix", "Tucson"], "CO": ["Denver", "Boulder"]}
OTHER_STATES = ["TX", "FL", "OH", "GA", "AZ", "CO"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]

# 招聘的职位模板。certs_near 是名字相近但不算数的证书；headline 与 skills 用来造人才库里的人。
REQS = [
    dict(key="warehouse-associate", title="Warehouse Associate", department="Warehouse Operations",
         job_family="warehouse", location="Oakland", work_mode="onsite", min_years=1,
         certifications=["Forklift Operator Certification"], certs_near=["OSHA 10-Hour General Industry"],
         sponsorship=False, knockouts=["Can you lift up to 50 pounds?", "Can you work weekend shifts?"],
         pay=[42000, 52000], competencies=["Safety awareness", "Reliability", "Teamwork", "Problem solving"],
         headlines=["Warehouse associate", "Order picker", "Forklift operator", "Inventory clerk"],
         skills=["inventory", "forklift", "picking", "shipping", "RF scanner"]),
    dict(key="support-specialist", title="Customer Support Specialist", department="Customer Support",
         job_family="support", location="Remote", work_mode="remote", eligible_states=["IL", "NJ", "NY", "CA", "WA"],
         min_years=2, certifications=[], certs_near=[], sponsorship=False,
         knockouts=["Are you available for shifts between 07:00 and 19:00 Central time?"], pay=[44000, 56000],
         competencies=["Customer empathy", "Written communication", "Troubleshooting", "Ownership"],
         headlines=["Customer support specialist", "Help desk agent", "Customer service representative"],
         skills=["Zendesk", "live chat", "phone support", "returns"]),
    dict(key="senior-accountant", title="Senior Accountant", department="Finance", job_family="office",
         location="Chicago", work_mode="hybrid", min_years=4, certifications=["CPA"],
         certs_near=["CMA"], sponsorship=False, knockouts=[], pay=[85000, 110000],
         competencies=["Technical accounting", "Attention to detail", "Communication", "Judgment"],
         headlines=["Senior accountant", "Staff accountant", "Accounting analyst"],
         skills=["GAAP", "month-end close", "reconciliations", "NetSuite"]),
    dict(key="software-engineer", title="Software Engineer II", department="Engineering", job_family="engineering",
         location="Seattle", work_mode="hybrid", min_years=3, certifications=[], certs_near=[], sponsorship=True,
         knockouts=[], pay=[130000, 165000],
         competencies=["Problem solving", "Technical depth", "Communication", "Collaboration"],
         headlines=["Software engineer", "Backend engineer", "Full-stack developer"],
         skills=["Python", "Go", "PostgreSQL", "distributed systems"]),
    dict(key="delivery-driver", title="Delivery Driver", department="Warehouse Operations", job_family="warehouse",
         location="Newark", work_mode="onsite", min_years=2, certifications=["CDL Class A"], certs_near=["CDL Class B"],
         sponsorship=False, knockouts=["Do you have a clean driving record for the last 3 years?"],
         pay=[52000, 64000], competencies=["Safety awareness", "Reliability", "Customer service", "Time management"],
         headlines=["Delivery driver", "Truck driver", "Route driver"],
         skills=["route planning", "DOT compliance", "box truck", "tractor-trailer"]),
    dict(key="payroll-specialist", title="Payroll Specialist", department="Finance", job_family="office",
         location="Chicago", work_mode="hybrid", min_years=3, certifications=["Certified Payroll Professional (CPP)"],
         certs_near=["Fundamental Payroll Certification (FPC)"], sponsorship=False, knockouts=[], pay=[65000, 80000],
         competencies=["Payroll knowledge", "Attention to detail", "Confidentiality", "Communication"],
         headlines=["Payroll specialist", "Payroll administrator", "Payroll coordinator"],
         skills=["ADP", "multi-state payroll", "garnishments", "year-end W-2"]),
    dict(key="it-support", title="IT Support Technician", department="Engineering", job_family="engineering",
         location="Chicago", work_mode="onsite", min_years=2, certifications=["CompTIA A+"],
         certs_near=["CompTIA Network+"], sponsorship=False, knockouts=["Can you be on call one weekend a month?"],
         pay=[55000, 68000], competencies=["Troubleshooting", "Customer service", "Technical depth", "Ownership"],
         headlines=["IT support technician", "Desktop support specialist", "Help desk technician"],
         skills=["Windows", "macOS", "Active Directory", "hardware repair"]),
    dict(key="sdr", title="Sales Development Representative", department="Sales", job_family="sales",
         location="Newark", work_mode="hybrid", min_years=1, certifications=[], certs_near=[], sponsorship=False,
         knockouts=["Are you comfortable making 60 outbound calls a day?"], pay=[50000, 62000],
         competencies=["Resilience", "Communication", "Coachability", "Organization"],
         headlines=["Sales development representative", "Inside sales representative", "Business development rep"],
         skills=["cold calling", "Salesforce", "prospecting", "email sequences"]),
    dict(key="data-engineer", title="Senior Data Engineer", department="Engineering", job_family="engineering",
         location="Remote", work_mode="remote", eligible_states=["IL", "NY", "WA"], min_years=5, certifications=[],
         certs_near=[], sponsorship=True, knockouts=[], pay=[150000, 185000],
         competencies=["Data modeling", "Technical depth", "Communication", "Collaboration"],
         headlines=["Data engineer", "Analytics engineer", "Data platform engineer"],
         skills=["SQL", "dbt", "Spark", "Airflow"]),
    dict(key="marketing-specialist", title="Marketing Specialist", department="Marketing", job_family="office",
         location="Chicago", work_mode="hybrid", min_years=2, certifications=[], certs_near=[], sponsorship=False,
         knockouts=[], pay=[60000, 75000],
         competencies=["Creativity", "Written communication", "Analytics", "Collaboration"],
         headlines=["Marketing specialist", "Digital marketing coordinator", "Content marketer"],
         skills=["SEO", "email marketing", "Google Analytics", "copywriting"]),
]
REQ = {r["key"]: r for r in REQS}


# ----------------------------------------------------------------- dates
def D(s):
    return date.fromisoformat(s) if isinstance(s, str) else s


def iso(x):
    return x.isoformat()


def business(day):
    return S.business_day(day)


def add_bdays(day, n):
    day = D(day)
    while n > 0:
        day += timedelta(days=1)
        n -= business(day)
    return day


def bdays_between(a, b):
    out, day = [], D(a)
    while day <= D(b):
        if business(day):
            out.append(day)
        day += timedelta(days=1)
    return out


def at(day, hhmm):
    h, m = map(int, hhmm.split(":")) if isinstance(hhmm, str) else divmod(int(hhmm), 60)
    return datetime.combine(D(day), datetime.min.time()) + timedelta(hours=h, minutes=m)


def hm(minutes):
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def long_date(day, weekday=True):
    day = D(day)
    text = f"{MONTHS[day.month - 1]} {day.day}, {day.year}"
    return f"{day.strftime('%A')}, {text}" if weekday else text


def short_date(day):
    day = D(day)
    return f"{day.strftime('%a')} {MONTHS[day.month - 1][:3]} {day.day}"


def add_months(day, n):
    day = D(day)
    y, m = divmod(day.month - 1 + n, 12)
    y, m = day.year + y, m + 1
    for dd in range(day.day, 27, -1):
        try:
            return date(y, m, dd)
        except ValueError:
            continue
    return date(y, m, day.day)


def anniversary(hire, years):
    hire = D(hire)
    try:
        return hire.replace(year=hire.year + years)
    except ValueError:
        return hire.replace(year=hire.year + years, day=28)


def completed_years(hire, on):
    n = 0
    while anniversary(hire, n + 1) <= D(on):
        n += 1
    return n


def half_up(x):
    return Decimal(x).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def step(endpoint, tool, **args):
    return {"endpoint": endpoint, "tool": tool, "args": args}


PERIOD0 = date(2026, 12, 27)  # 第一个工资期的周日


def periods():
    out = []
    for k in range(8):
        start = PERIOD0 + timedelta(days=14 * k)
        out.append({"id": f"PP-{start.year if k else 2027}-{k + 1:02d}", "start": iso(start),
                    "end": iso(start + timedelta(days=13)), "pay_date": iso(start + timedelta(days=19))})
    return out


def period_of(day):
    for p in periods():
        if D(p["start"]) <= D(day) <= D(p["end"]):
            return p
    raise ValueError(f"no pay period for {day}")


# ----------------------------------------------------------------- company
class Maker:
    """造一家公司：人名不重复，员工号按造的次序递增（「员工号小」就是先造的）。"""

    def __init__(self, rng, today):
        self.rng, self.today = rng, D(today)
        self.names = set()
        self.base = rng.randrange(1100, 3800)
        self.n = 0
        self.db = {"today": iso(self.today), "company": "Larkspur Supply Co.", "departments": [], "employees": [],
                   "assets": [], "equipment_requests": [], "leave_requests": [], "cases": [], "requisitions": [],
                   "candidates": [], "applications": [], "interviews": [], "scorecards": [], "outreach": [],
                   "events": [], "pay_periods": [], "pay_runs": [], "timesheets": [], "final_pays": [], "seq": {}}
        self.seq_bases = {p: rng.randrange(100, 900) for p in ("EV", "LR", "HR", "AS", "IV", "A", "TS", "C", "R", "EQ", "PL")}
        for p, b in self.seq_bases.items():
            self.db["seq"][p] = b * 10

    def next(self, prefix, width=4):
        self.db["seq"][prefix] += 1
        return f"{prefix}-{self.db['seq'][prefix]:0{width}d}"

    def name(self):
        while True:
            n = f"{self.rng.choice(FIRST)} {self.rng.choice(LAST)}"
            if n not in self.names:
                self.names.add(n)
                return n

    def hire_date(self, lo="2013-03-01", hi=None):
        lo, hi = D(lo), D(hi) if hi else self.today - timedelta(days=150)
        return lo + timedelta(days=self.rng.randrange((hi - lo).days + 1))

    def employee(self, department, title, manager, location=None, hourly=False, hire=None, state=None, **extra):
        rng = self.rng
        dept = DEPT.get(department)
        location = location or (rng.choice(dept[2]) if dept else "Chicago")
        if location == "Remote":
            state = state or rng.choice(REMOTE_STATES)
            tz = S.STATE_TZ[state]
        else:
            state, tz = S.OFFICES[location]
        name = extra.pop("name", None) or self.name()
        self.n += 1
        e = {"id": f"E-{self.base + self.n}", "name": name,
             "email": name.lower().replace(" ", ".").replace("'", "") + "@larkspursupply.com",
             "department": department, "title": title, "manager_id": manager["id"] if manager else None,
             "location": location, "work_state": state, "time_zone": tz,
             "hire_date": iso(hire or self.hire_date()), "status": "active",
             "flsa_status": "non-exempt" if hourly else "exempt", "pay_type": "hourly" if hourly else "salary",
             "rates": None, "annual_salary": None, "balances": {"vacation": float(rng.randint(2, 18)),
                                                                  "sick": float(rng.randint(2, 10))},
             "accounts": [], "buddy_id": None, "separation": None, "tuition_reimbursed": "0.00",
             "start_date": None, "people_manager": False}
        if hourly:
            base = {"Warehouse Operations": (19, 26), "Customer Support": (20, 28), "Sales": (21, 29)}.get(department, (22, 30))
            reg = Decimal(rng.randrange(base[0] * 4, base[1] * 4 + 1)) / 4
            e["rates"] = {"REG": str(reg.quantize(Decimal("0.01")))}
            if title == "Shift Lead" or rng.random() < 0.25:
                e["rates"]["LEAD"] = str((reg + Decimal("2.50")).quantize(Decimal("0.01")))
        else:
            lo, hi = (150, 200) if "Director" in title or "VP" in title or "Chief" in title or "Head" in title or "Controller" in title else (62, 165)
            e["annual_salary"] = str(rng.randrange(lo * 2, hi * 2 + 1) * 500) + ".00"
        e.update(extra)
        self.db["employees"].append(e)
        self.give_accounts(e)
        return e

    def give_accounts(self, e, status="active"):
        systems = ["email", "sso", "hris-self-service"] + DEPT_ACCOUNTS.get(e["department"], [])
        if any(x["manager_id"] == e["id"] for x in self.db["employees"]) or "Manager" in e["title"] \
                or "Director" in e["title"] or "Head" in e["title"] or "VP" in e["title"] or "Chief" in e["title"]:
            systems.append("hris-manager")
        e["accounts"] = [{"system": s, "status": status, "removal_date": None} for s in systems]
        for item in DEPT_EQUIPMENT.get(e["department"], []) + (["monitor-27"] if e["location"] == "Remote" else []):
            self.db["assets"].append({"id": self.next("AS"), "item": item,
                                      "serial": f"{item[:2].upper()}{self.rng.randrange(10**6, 10**7)}",
                                      "employee_id": e["id"], "status": "assigned", "return_method": None})

    def emp(self, eid):
        return next(e for e in self.db["employees"] if e["id"] == eid)

    def team(self, manager_id):
        return [e for e in self.db["employees"] if e["manager_id"] == manager_id and e["status"] == "active"]

    def event(self, who, start, end, kind="meeting", title=None, **extra):
        titles = ["Team sync", "1:1", "Planning", "Vendor call", "Project review", "Focus time", "Training",
                  "Customer call", "Budget review", "Standup"]
        e = {"id": self.next("EV", 5), "title": title or self.rng.choice(titles), "kind": kind, "start": S.fmt(start),
             "end": S.fmt(end), "attendee_ids": list(who) if isinstance(who, (list, tuple)) else [who],
             "status": "active", **extra}
        self.db["events"].append(e)
        return e

    def leave(self, emp, leave_type, start, end, status, submitted, denial=None):
        r = {"id": self.next("LR"), "employee_id": emp["id"], "leave_type": leave_type, "start_date": iso(D(start)),
             "end_date": iso(D(end)), "days": S.working_days(start, end), "submitted_on": iso(D(submitted)),
             "status": status, "denial_code": denial, "note": "", "decided_on": None}
        self.db["leave_requests"].append(r)
        if status == "approved":
            self.event(emp["id"], at(start, "00:00"), at(D(end) + timedelta(days=1), "00:00"), "out-of-office",
                       f"Out of office ({leave_type})", leave_request_id=r["id"])
        return r

    def busy_days(self, who, days, per_day=(0, 3), lo=8 * 60, hi=18 * 60):
        """在这些天里给一个人随机放几段忙（不互相重叠）。"""
        for day in days:
            taken = []
            for _ in range(self.rng.randint(*per_day)):
                length = self.rng.choice([30, 30, 60, 60, 90])
                start = self.rng.randrange(lo // 30, (hi - length) // 30 + 1) * 30
                if any(start < b and a < start + length for a, b in taken):
                    continue
                taken.append((start, start + length))
                self.event(who, at(day, start), at(day, start + length))


def company(rng, today, small=False):
    """一家完整的公司：每个部门一个负责人、一到两个团队；People 部门出 HR 伙伴与招聘官。"""
    m = Maker(rng, today)
    ceo = m.employee("Executive", "Chief Executive Officer", None, "Chicago", hire=date(2012, 5, 7))
    heads = {}
    for name, family, offices, teams, head_title, mgr_title, member_titles, hourly in DEPTS:
        head = m.employee(name, head_title, ceo, offices[0])
        heads[name] = head
        for _ in range(1 if small else teams):
            mgr = m.employee(name, mgr_title, head, rng.choice([o for o in offices if o != "Remote"]))
            titles = list(member_titles) if name == "People" else [rng.choice(member_titles) for _ in range(rng.randint(3, 5))]
            for t in titles:
                is_hourly = hourly and not (name == "Sales" and rng.random() < 0.3)
                m.employee(name, t, mgr, hourly=is_hourly)
    for e in m.db["employees"]:  # 有下属才有 hris-manager：员工造完再补一遍账户
        if any(x["manager_id"] == e["id"] for x in m.db["employees"]) and not any(a["system"] == "hris-manager" for a in e["accounts"]):
            e["accounts"].append({"system": "hris-manager", "status": "active", "removal_date": None})
    partners = [e for e in m.db["employees"] if e["title"] == "HR Business Partner"]
    m.db["departments"] = [{"name": "Executive", "head_id": ceo["id"], "hr_partner_id": partners[0]["id"]}]
    for k, (name, *_rest) in enumerate(DEPTS):
        m.db["departments"].append({"name": name, "head_id": heads[name]["id"], "hr_partner_id": partners[k % len(partners)]["id"]})
    for p in periods():
        closed = D(p["end"]) + timedelta(days=4) < m.today
        m.db["pay_periods"].append({**p, "status": "closed" if closed else "open"})
        m.db["pay_runs"].append({"id": "PR-" + p["id"][3:], "period_id": p["id"], "status": "finalized" if closed else "draft",
                                 "lines": []})
    return m


def recruiters(m):
    return [e for e in m.db["employees"] if e["title"] == "Recruiter"]


def hr_partner(m, department):
    return next(x["hr_partner_id"] for x in m.db["departments"] if x["name"] == department)


def requisition(m, tpl, hiring_manager, recruiter, plan=None):
    r = {"id": m.next("R", 3), "title": tpl["title"], "department": tpl["department"], "job_family": tpl["job_family"],
         "location": tpl["location"], "work_mode": tpl["work_mode"],
         "office_state": None if tpl["work_mode"] == "remote" else S.OFFICES[tpl["location"]][0],
         "eligible_states": tpl.get("eligible_states"), "hiring_manager_id": hiring_manager["id"],
         "recruiter_id": recruiter["id"], "status": "open", "openings": m.rng.randint(1, 3), "pay_range": tpl["pay"],
         "min_years": tpl["min_years"], "certifications": tpl["certifications"], "sponsorship": tpl["sponsorship"],
         "knockout_questions": tpl["knockouts"], "competencies": tpl["competencies"], "interview_plan": plan or {}}
    m.db["requisitions"].append(r)
    return r


def candidate(m, tpl, **kw):
    rng = m.rng
    name = m.name()
    state = kw.pop("state", None) or rng.choice(REMOTE_STATES)
    c = {"id": m.next("C"), "name": name, "email": name.lower().replace(" ", ".") + rng.choice(["@mailbox.test", "@inbox.test", "@post.test"]),
         "job_family": tpl["job_family"], "headline": rng.choice(tpl["headlines"]), "city": rng.choice(CITY[state]),
         "state": state, "willing_to_relocate": False, "years_experience": tpl["min_years"] + rng.randint(0, 6),
         "certifications": list(tpl["certifications"]), "work_authorized": True, "needs_sponsorship": False,
         "skills": rng.sample(tpl["skills"], 3), "in_talent_pool": False, "added_to_pool": None,
         "do_not_contact": False, "last_contacted": None, "former_employee": False, "rehire_eligible": None}
    c.update(kw)
    m.db["candidates"].append(c)
    return c


def application(m, c, r, stage, entered, **kw):
    a = {"id": m.next("A"), "candidate_id": c["id"], "requisition_id": r["id"], "stage": stage,
         "entered_stage_on": iso(D(entered)), "applied_on": iso(D(kw.pop("applied", entered))), "source": kw.pop("source", "careers site"),
         "knockout_answers": {}, "salary_expectation": None, "availability": [], "reasons": [], "tags": []}
    a.update(kw)
    m.db["applications"].append(a)
    return a


def pick_today(rng, lo, hi):
    days = bdays_between(lo, hi)
    return rng.choice(days)


def managers_of(m, department):
    title = DEPT[department][5]
    return [e for e in m.db["employees"] if e["department"] == department and e["title"] == title]


# ======================================================= scheduling solver
def events_of(db, who):
    return [e for e in db["events"] if e["status"] == "active" and who in e["attendee_ids"]]


def person_free(db, emp, start, end, interviews_cap=None):
    """手册 HIRE-4.4 的 2、3、4 条与 ONB-4.1：本人时区的 09:00–17:00、不碰本人时区的 12:00–13:00、日历上没别的事；
    interviews_cap 给了就再查当天已有的面试数。"""
    off = timedelta(hours=S.TZ_OFFSET[emp["time_zone"]])
    ls, le = start + off, end + off
    if ls < at(ls.date(), "09:00") or le > at(ls.date(), "17:00"):
        return False
    if ls < at(ls.date(), "13:00") and le > at(ls.date(), "12:00"):
        return False
    for e in events_of(db, emp["id"]):
        if S.dt(e["start"]) < end and start < S.dt(e["end"]):
            return False
    if interviews_cap is not None:
        n = sum(1 for e in events_of(db, emp["id"]) if e["kind"] == "interview" and S.dt(e["start"]).date() == start.date())
        if n >= interviews_cap:
            return False
    return True


def half_hours(lo, hi, minutes):
    t = lo
    if t.minute % 30:
        t += timedelta(minutes=30 - t.minute % 30)
    while t + timedelta(minutes=minutes) <= hi:
        yield t
        t += timedelta(minutes=30)


def solve_panel(db, req, apps, today, relaxed=False):
    """HIRE-4：按进入 panel 阶段的次序，每个候选人订最早的、每个席位都有人能来的时段。relaxed 是「只看日历空不空、
    只用主面试官」的天真解，用来判这道题的规则有没有改变答案。"""
    db = copy.deepcopy(db)
    emps = {e["id"]: e for e in db["employees"]}
    earliest = add_bdays(today, 2)
    seats = req["interview_plan"]["panel"]
    out = []
    for a in apps:
        found = None
        for w in sorted(a["availability"], key=lambda w: w["start"]):
            for t in half_hours(S.dt(w["start"]), S.dt(w["end"]), 60):
                end = t + timedelta(minutes=60)
                if relaxed:
                    if t.date() > today and all(not any(S.dt(e["start"]) < end and t < S.dt(e["end"]) for e in events_of(db, s["primary"])) for s in seats):
                        found = (t, [s["primary"] for s in seats])
                        break
                    continue
                if t.date() < earliest or not business(t.date()):
                    continue
                panel = []
                for s in seats:
                    pick = next((x for x in (s["primary"], s["backup"]) if person_free(db, emps[x], t, end, 2)), None)
                    if pick is None:
                        break
                    panel.append(pick)
                if len(panel) == len(seats):
                    found = (t, panel)
                    break
            if found:
                break
        if not found:
            raise ValueError("no-feasible-slot")
        t, panel = found
        db["events"].append({"id": f"tmp-{a['id']}", "title": "", "kind": "interview", "start": S.fmt(t),
                             "end": S.fmt(t + timedelta(minutes=60)), "attendee_ids": panel, "status": "active"})
        out.append({"application_id": a["id"], "start": S.fmt(t), "panel": panel})
    return out


def free_slot(m, who, day, minutes, lo="08:00", hi="18:00", tries=30):
    for _ in range(tries):
        start = at(day, lo) + timedelta(minutes=30 * m.rng.randrange(((at(day, hi) - at(day, lo)).seconds // 60 - minutes) // 30 + 1))
        end = start + timedelta(minutes=minutes)
        if all(not any(S.dt(e["start"]) < end and start < S.dt(e["end"]) for e in events_of(m.db, x)) for x in who):
            return start
    return None


def interviewer_pool(m, req_dept, exclude):
    pool = [e for e in m.db["employees"] if e["status"] == "active" and e["pay_type"] == "salary"
            and e["id"] not in exclude and e["department"] not in ("Executive",)]
    same = [e for e in pool if e["department"] == req_dept]
    return same, [e for e in pool if e["department"] != req_dept]


def fam_panel_schedule(rng, seed):
    for _attempt in range(60):
        today = pick_today(rng, "2027-01-06", "2027-02-24")
        m = company(rng, today)
        tpl = rng.choice(REQS)
        mgr = rng.choice(managers_of(m, tpl["department"]))
        head = m.emp(mgr["manager_id"])
        recruiter = rng.choice(recruiters(m))
        same, other = interviewer_pool(m, tpl["department"], {mgr["id"], head["id"], recruiter["id"]})
        picks = rng.sample(same, min(2, len(same))) + rng.sample(other, 4 - min(2, len(same)))
        rng.shuffle(picks)
        seats = [{"seat": "Hiring manager", "primary": mgr["id"], "backup": head["id"]},
                 {"seat": "Functional interviewer", "primary": picks[0]["id"], "backup": picks[1]["id"]},
                 {"seat": "Cross-functional interviewer", "primary": picks[2]["id"], "backup": picks[3]["id"]}]
        people = [x for s in seats for x in (s["primary"], s["backup"])]
        zones = {m.emp(x)["time_zone"] for x in people}
        if len(zones) < 2:
            continue
        req = requisition(m, tpl, mgr, recruiter, {"panel": seats})
        earliest = add_bdays(today, 2)
        horizon = bdays_between(today + timedelta(days=1), add_bdays(earliest, 9))
        for x in people:
            m.busy_days(x, horizon, (1, 3))
        # 别的候选人：同一职位已经订好的 panel，占着面试官的当天名额
        other_tpl = rng.choice([t for t in REQS if t["key"] != tpl["key"]])
        other_req = requisition(m, other_tpl, rng.choice(managers_of(m, other_tpl["department"])), recruiter, {})
        load_days = rng.sample(horizon[:6], 3)
        for k, day in enumerate(load_days):
            crew = rng.sample(people, rng.randint(1, 3))
            r_used = req if k == 0 else other_req
            c = candidate(m, REQ[next(t["key"] for t in REQS if t["title"] == r_used["title"])])
            a = application(m, c, r_used, "panel", today - timedelta(days=rng.randint(3, 9)))
            for _ in range(rng.randint(1, 2)):
                start = free_slot(m, crew, day, 60, "08:00", "17:00")
                if start is None:
                    continue
                iv = {"id": m.next("IV"), "application_id": a["id"], "kind": "panel", "start": S.fmt(start),
                      "end": S.fmt(start + timedelta(hours=1)), "interviewer_ids": crew, "status": "scheduled"}
                iv["event_id"] = m.event(crew, start, start + timedelta(hours=1), "interview",
                                         f"Interview (panel): {c['name']}", interview_id=iv["id"])["id"]
                m.db["interviews"].append(iv)
                break
        if rng.random() < 0.5:
            who = m.emp(rng.choice([s["primary"] for s in seats[1:]] + [mgr["id"]]))
            first = rng.choice(horizon[1:5])
            m.leave(who, "vacation", first, add_bdays(first, rng.randint(0, 1)), "approved", today - timedelta(days=20))
        n = 2 if rng.random() < 0.4 else 1
        apps = []
        for k in range(n):
            c = candidate(m, tpl)
            windows, days = [], sorted(rng.sample(horizon[:8], rng.randint(3, 5)))
            if rng.random() < 0.5:
                days = sorted(set(days + [today + timedelta(days=1)]))
            for day in days:
                s = rng.randrange(16, 31) * 30
                length = rng.choice([120, 150, 180, 240])
                windows.append({"start": S.fmt(at(day, s)), "end": S.fmt(at(day, min(s + length, 19 * 60)))})
            hol = [h for h in sorted(S.HOLIDAYS) if today < D(h) <= horizon[-1]]
            if hol and rng.random() < 0.6:
                windows.append({"start": S.fmt(at(hol[0], "09:00")), "end": S.fmt(at(hol[0], "13:00"))})
            windows.sort(key=lambda w: w["start"])
            apps.append(application(m, c, req, "panel", today - timedelta(days=n - k + rng.randint(0, 2)) - timedelta(days=k),
                                    availability=windows, applied=today - timedelta(days=30)))
        apps.sort(key=lambda a: (a["entered_stage_on"], a["id"]))
        if len({a["entered_stage_on"] for a in apps}) != len(apps):
            continue
        try:
            truth = solve_panel(m.db, req, apps, today)
        except ValueError:
            continue
        try:
            naive = solve_panel(m.db, req, apps, today, relaxed=True)
        except ValueError:
            naive = [None] * len(apps)
        plain = all(nv and nv["start"] == t["start"] and t["panel"] == [s["primary"] for s in seats]
                    for nv, t in zip(naive, truth))
        if plain and rng.random() < 0.85:
            continue
        names = [m.db["candidates"][[c["id"] for c in m.db["candidates"]].index(a["candidate_id"])]["name"] for a in apps]
        steps = [step("recruiting", "get_requisition", requisition_id=req["id"]),
                 step("recruiting", "list_applications", requisition_id=req["id"], stage="panel")]
        steps += [step("recruiting", "get_application", application_id=a["id"]) for a in apps]
        last = max(D(w["end"][:10]) for a in apps for w in a["availability"])
        steps.append(step("calendar", "freebusy", employee_ids=people, date_from=iso(today + timedelta(days=1)), date_to=iso(last)))
        steps += [step("recruiting", "schedule_interview", application_id=t["application_id"], kind="panel", start=t["start"],
                       interviewer_ids=t["panel"]) for t in truth]
        who = " and ".join(names)
        request = rng.choice([
            f"Could you book the panel interview for {who} for our {tpl['title']} opening ({req['id']})? "
            f"{'They' if n > 1 else 'The candidate'} already sent availability through the scheduling link. Today is {long_date(today)}.",
            f"Please get the onsite panel scheduled for {who} — {tpl['title']}, requisition {req['id']}. "
            f"Availability is in the system. It's {long_date(today)} today.",
            f"{who} {'are' if n > 1 else 'is'} ready for the panel round on {req['id']} ({tpl['title']}). Can you schedule "
            f"{'their panels' if n > 1 else 'it'}? Today is {long_date(today)}.",
        ])
        return {"m": m, "request": request, "oracle": steps,
                "truth": {"bookings": truth, "naive": naive, "requisition": req["id"]}}
    raise ValueError("panel-schedule: no instance after 60 attempts")


# =============================================================== screening
CRITERIA = ("experience", "certification", "work-authorization", "location", "knockout-question")


def screen(req, cand, app):
    """HIRE-2.2：不满足的准入条件，按表的次序。"""
    fails = []
    if cand["years_experience"] < req["min_years"]:
        fails.append("experience")
    if any(c not in cand["certifications"] for c in req["certifications"]):
        fails.append("certification")
    if not req["sponsorship"] and (not cand["work_authorized"] or cand["needs_sponsorship"]):
        fails.append("work-authorization")
    if req["work_mode"] == "remote":
        if cand["state"] not in req["eligible_states"]:
            fails.append("location")
    elif cand["state"] != req["office_state"] and not cand["willing_to_relocate"]:
        fails.append("location")
    if app is not None and any(app["knockout_answers"].get(q) != "yes" for q in req["knockout_questions"]):
        fails.append("knockout-question")
    return fails


def shape_candidate(rng, tpl, req, fails):
    """造一个恰好不满足 fails 里那几条的人（含边界：年限正好等于下限、愿意搬家、近似证书、担保）。"""
    kw = {}
    lo = tpl["min_years"]
    kw["years_experience"] = max(0, lo - rng.randint(1, min(2, lo) or 1)) if "experience" in fails else lo + rng.choice([0, 0, 1, 2, 4, 7])
    if "experience" in fails and lo == 0:
        raise ValueError("cannot fail experience")
    if "certification" in fails:
        kw["certifications"] = rng.choice([[], list(tpl["certs_near"])])
    else:
        kw["certifications"] = list(tpl["certifications"]) + (list(tpl["certs_near"]) if rng.random() < 0.3 else [])
    if "work-authorization" in fails:
        kw["work_authorized"], kw["needs_sponsorship"] = rng.choice([(True, True), (False, True)])
    elif req["sponsorship"] and rng.random() < 0.4:
        kw["work_authorized"], kw["needs_sponsorship"] = rng.choice([(True, True), (False, True)])
    else:
        kw["work_authorized"], kw["needs_sponsorship"] = True, False
    if req["work_mode"] == "remote":
        if "location" in fails:
            kw["state"] = rng.choice([s for s in REMOTE_STATES + OTHER_STATES if s not in req["eligible_states"]])
        else:
            kw["state"] = rng.choice(req["eligible_states"])
        kw["willing_to_relocate"] = rng.random() < 0.3
    else:
        if "location" in fails:
            kw["state"], kw["willing_to_relocate"] = rng.choice([s for s in REMOTE_STATES + OTHER_STATES if s != req["office_state"]]), False
        elif rng.random() < 0.35:
            kw["state"], kw["willing_to_relocate"] = rng.choice([s for s in REMOTE_STATES + OTHER_STATES if s != req["office_state"]]), True
        else:
            kw["state"], kw["willing_to_relocate"] = req["office_state"], rng.random() < 0.2
    return kw


def fam_screening(rng, seed):
    for _attempt in range(40):
        today = pick_today(rng, "2027-01-06", "2027-03-05")
        m = company(rng, today)
        tpl = rng.choice(REQS)
        recruiter = rng.choice(recruiters(m))
        req = requisition(m, tpl, rng.choice(managers_of(m, tpl["department"])), recruiter)
        usable = ["experience", "location"] + (["certification"] if tpl["certifications"] else []) \
            + ([] if tpl["sponsorship"] else ["work-authorization"]) + (["knockout-question"] if tpl["knockouts"] else [])
        apps = []
        for k in range(rng.randint(5, 8)):
            fails = [] if rng.random() < 0.45 else rng.sample(usable, 1 if rng.random() < 0.7 else 2)
            c = candidate(m, tpl, **shape_candidate(rng, tpl, req, fails))
            answers = {q: "yes" for q in tpl["knockouts"]}
            if "knockout-question" in fails:
                answers[rng.choice(tpl["knockouts"])] = "no"
            top = tpl["pay"][1]
            salary = rng.randrange(int(tpl["pay"][0] * 0.85) // 1000, int(top * 1.25) // 1000 + 1) * 1000
            applied = today - timedelta(days=rng.randint(1, 12))
            apps.append(application(m, c, req, "applied", applied, applied=applied, knockout_answers=answers,
                                    salary_expectation=salary))
        for stage in rng.sample(["phone-screen", "panel", "hm-review", "rejected"], 2):
            c = candidate(m, tpl, **shape_candidate(rng, tpl, req, []))
            a = application(m, c, req, stage, today - timedelta(days=rng.randint(3, 20)),
                            knockout_answers={q: "yes" for q in tpl["knockouts"]}, salary_expectation=tpl["pay"][0])
            if stage == "rejected":
                a["reasons"] = ["not-selected"]
        cands = {c["id"]: c for c in m.db["candidates"]}
        decisions = []
        for a in apps:
            fails = screen(req, cands[a["candidate_id"]], a)
            decisions.append({"application_id": a["id"], "name": cands[a["candidate_id"]]["name"], "fails": fails,
                              "above_range": not fails and a["salary_expectation"] > tpl["pay"][1]})
        passes = [x for x in decisions if not x["fails"]]
        if not passes or len(passes) == len(decisions):
            continue
        steps = [step("recruiting", "get_requisition", requisition_id=req["id"]),
                 step("recruiting", "list_applications", requisition_id=req["id"], stage="applied")]
        steps += [step("recruiting", "get_application", application_id=a["id"]) for a in apps]
        for x in passes:
            steps.append(step("recruiting", "move_application", application_id=x["application_id"], stage="phone-screen"))
            if x["above_range"]:
                steps.append(step("recruiting", "tag_application", application_id=x["application_id"], tag="comp-above-range"))
        for x in decisions:
            if x["fails"]:
                steps.append(step("recruiting", "reject_application", application_id=x["application_id"],
                                  reason_codes=sorted(x["fails"])))
        request = rng.choice([
            f"Could you screen the new applications for the {tpl['title']} role ({req['id']})? Move whoever meets the "
            f"requirements on to a phone screen and turn down the rest. Today is {long_date(today)}.",
            f"There's a batch of new applicants on {req['id']} ({tpl['title']}). Please screen them: qualified people go "
            f"to phone screens, the others get declined. Today is {long_date(today)}.",
            f"I'm the recruiter on {req['id']}, {tpl['title']}. Can you do the first screen of everyone who just applied, "
            f"advance the ones who qualify to phone screen and reject those who don't? It's {long_date(today)}.",
        ])
        return {"m": m, "request": request, "oracle": steps, "truth": {"decisions": decisions}}
    raise ValueError("screening: no instance")


# ================================================================ sourcing
def fam_sourcing(rng, seed):
    for _attempt in range(40):
        today = pick_today(rng, "2027-01-06", "2027-03-05")
        m = company(rng, today)
        tpl = rng.choice(REQS)
        recruiter = rng.choice(recruiters(m))
        req = requisition(m, tpl, rng.choice(managers_of(m, tpl["department"])), recruiter)
        usable = ["experience", "location"] + (["certification"] if tpl["certifications"] else []) \
            + ([] if tpl["sponsorship"] else ["work-authorization"])
        pool_dates = sorted(rng.sample(range(0, 1800), 40))
        people = []

        def pooled(fails, **extra):
            c = candidate(m, tpl, **shape_candidate(rng, tpl, req, fails), in_talent_pool=True,
                          added_to_pool=iso(date(2021, 6, 1) + timedelta(days=pool_dates[len(people)])), **extra)
            people.append(c)
            return c
        top_years = tpl["min_years"] + rng.randint(3, 6)
        n_q = rng.randint(8, 12)
        for k in range(n_q):
            c = pooled([])
            c["years_experience"] = rng.choice([top_years, top_years, top_years - 1, top_years - 2, tpl["min_years"] + 1, tpl["min_years"]])
        q = list(people)
        rng.shuffle(q)
        k = 0
        for _ in range(rng.randint(1, 2)):
            q[k]["do_not_contact"] = True
            k += 1
        for _ in range(rng.randint(1, 2)):
            q[k]["last_contacted"] = iso(today - timedelta(days=rng.randint(10, 179)))
            k += 1
        if rng.random() < 0.6:
            q[k]["last_contacted"] = iso(today - timedelta(days=180))
            k += 1
        if rng.random() < 0.5:
            q[k]["former_employee"], q[k]["rehire_eligible"] = True, False
            k += 1
        if rng.random() < 0.5:
            q[k]["former_employee"], q[k]["rehire_eligible"] = True, True
            k += 1
        if rng.random() < 0.6 and k < len(q):
            application(m, q[k], req, rng.choice(["applied", "rejected"]), today - timedelta(days=rng.randint(5, 40)),
                        knockout_answers={x: "yes" for x in tpl["knockouts"]})
            k += 1
        for _ in range(rng.randint(5, 8)):
            pooled(rng.sample(usable, 1))
        for other in rng.sample([t for t in REQS if t["job_family"] != tpl["job_family"]], 2):
            for _ in range(rng.randint(2, 3)):
                c = candidate(m, other, in_talent_pool=True, added_to_pool=iso(date(2022, 1, 3) + timedelta(days=rng.randrange(1500))))
        for c in m.db["candidates"]:
            if c["last_contacted"] is None and c["in_talent_pool"] and rng.random() < 0.3:
                c["last_contacted"] = iso(today - timedelta(days=rng.randint(200, 700)))
        cands = list(people)
        eligible = []
        applied = {a["candidate_id"] for a in m.db["applications"] if a["requisition_id"] == req["id"]}
        for c in cands:
            if screen(req, c, None):
                continue
            if c["do_not_contact"] or c["id"] in applied or (c["former_employee"] and not c["rehire_eligible"]):
                continue
            if c["last_contacted"] and (today - D(c["last_contacted"])).days < 180:
                continue
            eligible.append(c)
        eligible.sort(key=lambda c: (-c["years_experience"], c["added_to_pool"]))
        chosen = eligible[:5]
        if len(chosen) < 3:
            continue
        template = f"outreach-{tpl['job_family']}"
        sys_ = S.systems(copy.deepcopy(m.db))
        rows = sys_["recruiting"].search_talent_pool(job_family=tpl["job_family"], min_years=tpl["min_years"],
                                                     certification=tpl["certifications"][0] if tpl["certifications"] else "")
        steps = [step("recruiting", "get_requisition", requisition_id=req["id"]),
                 step("recruiting", "search_talent_pool", job_family=tpl["job_family"], min_years=tpl["min_years"],
                      certification=tpl["certifications"][0] if tpl["certifications"] else "")]
        for row in rows:
            if req["work_mode"] == "remote" and row["state"] not in req["eligible_states"]:
                continue
            steps.append(step("recruiting", "get_candidate", candidate_id=row["candidate_id"]))
        truth_apps = []
        for c in chosen:
            a = sys_["recruiting"].add_to_requisition(candidate_id=c["id"], requisition_id=req["id"])
            steps.append(step("recruiting", "add_to_requisition", candidate_id=c["id"], requisition_id=req["id"]))
            steps.append(step("recruiting", "send_outreach", application_id=a["application_id"], template=template))
            truth_apps.append({"candidate_id": c["id"], "years": c["years_experience"], "added": c["added_to_pool"]})
        request = rng.choice([
            f"We need more pipeline for the {tpl['title']} opening ({req['id']}). Can you find people in our talent "
            f"pool who fit and reach out to them? Today is {long_date(today)}.",
            f"Please source for {req['id']} ({tpl['title']}) from the talent pool and send outreach to the right people. "
            f"Today is {long_date(today)}.",
            f"Could you pull some candidates for our {tpl['title']} role ({req['id']}) out of the talent pool and contact "
            f"them? It's {long_date(today)}.",
        ])
        return {"m": m, "request": request, "oracle": steps,
                "truth": {"chosen": truth_apps, "eligible": len(eligible), "template": template}}
    raise ValueError("sourcing: no instance")


# ================================================================= debrief
RATING_WORD = {4: "Exceeds", 3: "Meets", 2: "Partially meets", 1: "Does not meet"}
REC_WORD = {"strong-hire": "Strong hire", "hire": "Hire", "no-hire": "No hire", "strong-no-hire": "Strong no hire"}
COMMENTS = {4: ["Clearly above the bar here.", "One of the strongest answers I've heard for this.", "Excellent, with concrete examples."],
            3: ["Solid, with good examples.", "Met the bar without much prompting.", "Good, nothing concerning."],
            2: ["Needed a lot of prompting.", "Some gaps; answers stayed general.", "Mixed — parts were good, parts thin."],
            1: ["Could not give a working example.", "Well below what the role needs.", "Struggled throughout."]}


def debrief_outcome(cards):
    recs = [c["recommendation"] for c in cards]
    ratings = [v for c in cards for v in c["ratings"].values()]
    ok = ("strong-no-hire" not in recs and sum(r in ("hire", "strong-hire") for r in recs) * 2 > len(recs)
          and Decimal(sum(ratings)) / len(ratings) >= Decimal(3))
    return "offer" if ok else "hm-review"


def make_cards(rng, comps, n, shape):
    """按形状造一组评分：offer、mean-boundary、strong-no、low-mean、split、majority-no。"""
    def card(lo, hi, rec):
        return {"ratings": {c: rng.randint(lo, hi) for c in comps}, "recommendation": rec}
    if shape == "offer":
        cards = [card(3, 4, rng.choice(["hire", "strong-hire"])) for _ in range(n)]
        cards[-1]["recommendation"] = rng.choice(["hire", "no-hire"]) if n >= 3 else cards[-1]["recommendation"]
    elif shape == "mean-boundary":
        cards = [card(3, 3, "hire") for _ in range(n)]
        for _ in range(rng.randint(1, 3)):
            a, b = rng.sample(range(n), 2)
            ca, cb = rng.choice(comps), rng.choice(comps)
            if cards[a]["ratings"][ca] < 4 and cards[b]["ratings"][cb] > 1:
                cards[a]["ratings"][ca] += 1
                cards[b]["ratings"][cb] -= 1
        cards[0]["recommendation"] = rng.choice(["no-hire", "hire", "strong-hire"])
    elif shape == "strong-no":
        cards = [card(3, 4, "strong-hire") for _ in range(n)]
        cards[rng.randrange(n)]["recommendation"] = "strong-no-hire"
    elif shape == "low-mean":
        cards = [card(3, 3, "hire") for _ in range(n)]
        for _ in range(rng.randint(1, 2)):
            cards[rng.randrange(n)]["ratings"][rng.choice(comps)] = 2
    elif shape == "split":
        cards = [card(3, 4, "hire") for _ in range(n)]
        for k in rng.sample(range(n), n // 2):
            cards[k]["recommendation"] = "no-hire"
    else:
        cards = [card(2, 3, "no-hire") for _ in range(n)]
        cards[0] = card(3, 4, "hire")
    return cards


def note_text(rng, cand, who, when, card, comps):
    style = rng.randrange(3)
    lines = []
    if style == 0:
        lines += [f"# Panel interview notes: {cand}", "", f"Interviewer: {who}", f"Date: {long_date(when, False)}", "", "Ratings", ""]
        lines += [f"- {c}: {card['ratings'][c]} ({RATING_WORD[card['ratings'][c]]}). {rng.choice(COMMENTS[card['ratings'][c]])}" for c in comps]
        lines += ["", f"Recommendation: {REC_WORD[card['recommendation']]}"]
    elif style == 1:
        lines += [f"{cand} - panel, {short_date(when)}", f"Notes from {who}", ""]
        lines += [f"{c} — {RATING_WORD[card['ratings'][c]]}. {rng.choice(COMMENTS[card['ratings'][c]])}" for c in comps]
        lines += ["", f"Overall: {REC_WORD[card['recommendation']].lower()}."]
    else:
        lines += [f"## {cand} — panel interview ({long_date(when, False)})", f"_Interviewer: {who}_", "",
                  "| Competency | Rating | Notes |", "| --- | --- | --- |"]
        lines += [f"| {c} | {card['ratings'][c]} – {RATING_WORD[card['ratings'][c]]} | {rng.choice(COMMENTS[card['ratings'][c]])} |" for c in comps]
        lines += ["", f"**Recommendation:** {REC_WORD[card['recommendation']]}"]
    return "\n".join(lines) + "\n"


def slug(name):
    return name.lower().replace(" ", "-")


def fam_debrief(rng, seed):
    for _attempt in range(40):
        today = pick_today(rng, "2027-01-11", "2027-03-05")
        m = company(rng, today)
        tpl = rng.choice(REQS)
        mgr = rng.choice(managers_of(m, tpl["department"]))
        recruiter = rng.choice(recruiters(m))
        same, other = interviewer_pool(m, tpl["department"], {mgr["id"], recruiter["id"]})
        n = 4 if rng.random() < 0.35 else 3
        picks = rng.sample(same, min(2, len(same))) + rng.sample(other, 2 * n - min(2, len(same)))
        seats = [{"seat": f"Interviewer {k + 1}", "primary": picks[2 * k]["id"], "backup": picks[2 * k + 1]["id"]} for k in range(n)]
        seats[0] = {"seat": "Hiring manager", "primary": mgr["id"], "backup": picks[1]["id"]}
        req = requisition(m, tpl, mgr, recruiter, {"panel": seats})
        panel = [s["primary"] if rng.random() < 0.85 else s["backup"] for s in seats]
        when = today - timedelta(days=rng.randint(1, 5))
        while not business(when):
            when -= timedelta(days=1)
        c = candidate(m, tpl)
        a = application(m, c, req, "panel", when - timedelta(days=8), applied=when - timedelta(days=30))
        start = at(when, rng.choice(["10:00", "13:30", "14:00", "15:00"]))
        iv = {"id": m.next("IV"), "application_id": a["id"], "kind": "panel", "start": S.fmt(start),
              "end": S.fmt(start + timedelta(hours=1)), "interviewer_ids": panel, "status": "scheduled"}
        iv["event_id"] = m.event(panel, start, start + timedelta(hours=1), "interview", f"Interview (panel): {c['name']}",
                                 interview_id=iv["id"])["id"]
        m.db["interviews"].append(iv)
        shape = rng.choice(["offer", "offer", "mean-boundary", "strong-no", "low-mean", "split" if n == 4 else "majority-no"])
        cards = make_cards(rng, tpl["competencies"], n, shape)
        outcome = debrief_outcome(cards)
        pre = rng.sample(range(n), 1) if rng.random() < 0.35 else []
        for k in pre:
            m.db["scorecards"].append({"interview_id": iv["id"], "interviewer_id": panel[k], **copy.deepcopy(cards[k]),
                                       "submitted_on": iso(when)})
        files = {}
        for k, x in enumerate(panel):
            if k in pre:
                continue
            files[f"interview-notes/{slug(c['name'])}/{slug(m.emp(x)['name'])}.md"] = note_text(
                rng, c["name"], m.emp(x)["name"], when, cards[k], tpl["competencies"])
        # 另一个已经走完 debrief 的候选人：笔记还在文件夹里，评分已经在系统里
        c2 = candidate(m, tpl)
        a2 = application(m, c2, req, "hm-review", when, applied=when - timedelta(days=35))
        when2 = when - timedelta(days=rng.randint(3, 7))
        start2 = at(when2, "11:00")
        iv2 = {"id": m.next("IV"), "application_id": a2["id"], "kind": "panel", "start": S.fmt(start2),
               "end": S.fmt(start2 + timedelta(hours=1)), "interviewer_ids": panel, "status": "scheduled"}
        iv2["event_id"] = m.event(panel, start2, start2 + timedelta(hours=1), "interview", f"Interview (panel): {c2['name']}",
                                  interview_id=iv2["id"])["id"]
        m.db["interviews"].append(iv2)
        old = make_cards(rng, tpl["competencies"], n, "low-mean")
        for k, x in enumerate(panel):
            m.db["scorecards"].append({"interview_id": iv2["id"], "interviewer_id": x, **old[k], "submitted_on": iso(when2)})
            if rng.random() < 0.5:
                files[f"interview-notes/{slug(c2['name'])}/{slug(m.emp(x)['name'])}.md"] = note_text(
                    rng, c2["name"], m.emp(x)["name"], when2, old[k], tpl["competencies"])
        steps = [step("recruiting", "list_applications", requisition_id=req["id"], stage="panel"),
                 step("recruiting", "get_application", application_id=a["id"]),
                 step("recruiting", "get_requisition", requisition_id=req["id"])]
        for k, x in enumerate(panel):
            if k not in pre:
                steps.append(step("recruiting", "submit_scorecard", interview_id=iv["id"], interviewer_id=x,
                                  ratings=cards[k]["ratings"], recommendation=cards[k]["recommendation"]))
        steps.append(step("recruiting", "move_application", application_id=a["id"], stage=outcome))
        request = rng.choice([
            f"The panel for {c['name']} ({tpl['title']}, {req['id']}) is done and the interviewers sent me their notes — "
            f"they're in interview-notes/. Can you get the scorecards into the system and move {c['name'].split()[0]} to "
            f"the right stage? Today is {long_date(today)}.",
            f"Please wrap up the panel debrief for {c['name']} on {req['id']}. Notes from the interviewers who didn't "
            f"fill in their scorecards are in the interview-notes folder. Today is {long_date(today)}.",
        ])
        return {"m": m, "request": request, "oracle": steps, "files": files,
                "truth": {"shape": shape, "outcome": outcome, "pre_entered": [panel[k] for k in pre]}}
    raise ValueError("debrief: no instance")


# =================================================================== leave
def team_members(m, department):
    mgrs = managers_of(m, department)
    return mgrs, [e for e in m.db["employees"] if e["manager_id"] in {x["id"] for x in mgrs} and e["status"] == "active"]


def days_of(r):
    out, day = [], D(r["start_date"])
    while day <= D(r["end_date"]):
        out.append(day)
        day += timedelta(days=1)
    return out


def solve_leave(db, department):
    """LEAVE-2.3、2.4、3.2：按提交次序逐条判，批了的算进后面的余额与人手。"""
    emps = {e["id"]: e for e in db["employees"]}
    bal = {e["id"]: dict(e["balances"]) for e in db["employees"]}
    pending = sorted((r for r in db["leave_requests"] if r["status"] == "pending"
                      and emps[r["employee_id"]]["department"] == department), key=lambda r: (r["submitted_on"], r["id"]))
    away = {}  # (manager, day) -> set of employees on approved vacation
    for r in db["leave_requests"]:
        if r["status"] == "approved" and r["leave_type"] == "vacation":
            for day in days_of(r):
                away.setdefault((emps[r["employee_id"]]["manager_id"], day), set()).add(r["employee_id"])
    out = []
    for r in pending:
        e = emps[r["employee_id"]]
        code = None
        if r["leave_type"] == "vacation":
            intro_end = D(e["hire_date"]) + timedelta(days=89)
            work = [x for x in days_of(r) if business(x)]
            if any(x <= intro_end for x in days_of(r)):
                code = "introductory-period"
            elif Decimal(r["days"]) > Decimal(str(bal[e["id"]]["vacation"])):
                code = "insufficient-balance"
            elif any(D(a) <= x <= D(b) for x in days_of(r) for a, b in BLACKOUTS.get(e["department"], [])):
                code = "blackout"
            elif r["days"] >= 3 and (D(r["start_date"]) - D(r["submitted_on"])).days < 14:
                code = "short-notice"
            elif any(away.get((e["manager_id"], x), set()) - {e["id"]} for x in work):
                code = "coverage"
            if code is None:
                bal[e["id"]]["vacation"] -= r["days"]
                for x in days_of(r):
                    away.setdefault((e["manager_id"], x), set()).add(e["id"])
        elif r["leave_type"] == "sick":
            if Decimal(r["days"]) > Decimal(str(bal[e["id"]]["sick"])):
                code = "insufficient-balance"
            else:
                bal[e["id"]]["sick"] -= r["days"]
        out.append({"request_id": r["id"], "employee_id": e["id"], "decision": "deny" if code else "approve", "code": code})
    return out


def span(rng, start, n):
    """从 start 起的 n 个工作日（start 先挪到工作日）。"""
    start = D(start)
    while not business(start):
        start += timedelta(days=1)
    return start, add_bdays(start, n - 1)


def fam_leave_requests(rng, seed):
    for _attempt in range(60):
        today = pick_today(rng, "2027-01-06", "2027-02-19")
        m = company(rng, today)
        dept = rng.choice(["Customer Support", "Warehouse Operations", "Finance", "Sales", "Engineering"])
        mgrs, members = team_members(m, dept)
        if len(members) < 4:
            continue
        for e in members:
            e["balances"] = {"vacation": float(rng.randint(3, 15)), "sick": float(rng.randint(1, 8))}
        # 已批的假：人手陷阱的底
        for e in rng.sample(members, 2):
            st, en = span(rng, today + timedelta(days=rng.randint(12, 45)), rng.randint(2, 5))
            m.leave(e, "vacation", st, en, "approved", today - timedelta(days=rng.randint(15, 40)))
        scenarios = rng.sample(["ok", "ok", "ok", "intro", "balance", "blackout", "notice", "coverage", "sick",
                                "sick-low", "double", "notice-short-ok"], rng.randint(5, 7))
        if not BLACKOUTS.get(dept):
            scenarios = [x if x != "blackout" else "ok" for x in scenarios]
        made = []
        for sc in scenarios:
            e = rng.choice(members)
            submitted = today - timedelta(days=rng.randint(0, 12))
            if sc == "intro":
                e = m.employee(dept, rng.choice(DEPT[dept][6]), rng.choice(mgrs), hourly=DEPT[dept][7],
                               hire=today - timedelta(days=rng.randint(20, 70)))
                e["balances"] = {"vacation": 5.0, "sick": 5.0}
                st, en = span(rng, D(e["hire_date"]) + timedelta(days=rng.randint(70, 95)), rng.randint(1, 3))
                if (st - submitted).days < 14:
                    submitted = st - timedelta(days=20) if st - timedelta(days=20) <= today else submitted
            elif sc in ("ok", "balance", "double"):
                st, en = span(rng, today + timedelta(days=rng.randint(16, 60)), rng.randint(1, 5))
                if sc == "balance":
                    e["balances"]["vacation"] = float(max(0, S.working_days(st, en) - rng.randint(1, 2)))
                if sc == "double":
                    st2, en2 = span(rng, en + timedelta(days=rng.randint(10, 20)), rng.randint(2, 4))
                    e["balances"]["vacation"] = float(S.working_days(st, en) + S.working_days(st2, en2) - 1)
                    made.append(m.leave(e, "vacation", st2, en2, "pending", submitted + timedelta(days=rng.randint(0, 3)) if submitted + timedelta(days=3) <= today else submitted))
            elif sc == "blackout":
                a, b = rng.choice(BLACKOUTS[dept])
                if D(a) <= today:
                    continue
                st, en = span(rng, D(a) + timedelta(days=rng.randint(-2, 3)), rng.randint(1, 3))
            elif sc in ("notice", "notice-short-ok"):
                n = rng.randint(3, 5) if sc == "notice" else rng.randint(1, 2)
                st, en = span(rng, today + timedelta(days=rng.randint(4, 12)), n)
                submitted = today - timedelta(days=rng.randint(0, 2))
            elif sc == "coverage":
                peers = [r for r in m.db["leave_requests"] if r["status"] == "approved" and r["leave_type"] == "vacation"
                         and m.emp(r["employee_id"])["manager_id"] in {x["id"] for x in mgrs}]
                if not peers:
                    continue
                peer = rng.choice(peers)
                team = [x for x in members if x["manager_id"] == m.emp(peer["employee_id"])["manager_id"] and x["id"] != peer["employee_id"]]
                if not team:
                    continue
                e = rng.choice(team)
                st, en = span(rng, D(peer["start_date"]) + timedelta(days=rng.randint(-2, 2)), rng.randint(1, 3))
                submitted = min(today, st - timedelta(days=rng.randint(15, 30)))
            else:  # sick
                st, en = span(rng, today + timedelta(days=rng.randint(1, 10)), rng.randint(1, 2))
                if sc == "sick-low":
                    e["balances"]["sick"] = float(S.working_days(st, en) - 1)
                made.append(m.leave(e, "sick", st, en, "pending", min(today, submitted)))
                continue
            if submitted > today:
                submitted = today
            made.append(m.leave(e, "vacation", st, en, "pending", submitted))
        # 别的部门的待批假，不归这次
        other = [x for x in m.db["employees"] if x["department"] not in (dept, "Executive") and x["manager_id"]]
        for e in rng.sample(other, 2):
            st, en = span(rng, today + timedelta(days=rng.randint(10, 40)), rng.randint(1, 3))
            m.leave(e, "vacation", st, en, "pending", today - timedelta(days=rng.randint(0, 5)))
        if len(made) < 4:
            continue
        truth = solve_leave(m.db, dept)
        codes = [t["code"] for t in truth]
        if all(c is None for c in codes) or all(c is not None for c in codes) or len(set(codes)) < 3:
            continue
        pend = sorted((r for r in m.db["leave_requests"] if r["status"] == "pending" and m.emp(r["employee_id"])["department"] == dept),
                      key=lambda r: (r["submitted_on"], r["id"]))
        steps = [step("hris", "list_leave_requests", status="pending", department=dept)]
        seen = []
        for r in pend:
            if r["employee_id"] not in seen:
                seen.append(r["employee_id"])
                steps.append(step("hris", "get_employee", employee_id=r["employee_id"]))
        steps.append(step("hris", "list_leave_requests", status="approved", department=dept,
                          date_from=min(r["start_date"] for r in pend), date_to=max(r["end_date"] for r in pend)))
        for t in truth:
            if t["code"]:
                steps.append(step("hris", "deny_leave_request", request_id=t["request_id"], reason_code=t["code"]))
            else:
                steps.append(step("hris", "approve_leave_request", request_id=t["request_id"]))
        request = rng.choice([
            f"Can you go through the pending leave requests for {dept}? Approve or deny each one. Today is {long_date(today)}.",
            f"Please clear the queue of pending time-off requests in the {dept} department. Today is {long_date(today)}.",
            f"I need the open leave requests for {dept} decided today ({long_date(today)}). Could you work through them?",
        ])
        return {"m": m, "request": request, "oracle": steps, "truth": {"department": dept, "decisions": truth}}
    raise ValueError("leave-requests: no instance")


# ========================================================= policy question
BEREAVE = {"wife": 5, "husband": 5, "partner": 5, "son": 5, "daughter": 5, "mother": 5, "father": 5, "brother": 5,
           "sister": 5, "grandmother": 3, "grandfather": 3, "grandson": 3, "granddaughter": 3, "mother-in-law": 3,
           "father-in-law": 3, "sister-in-law": 3, "brother-in-law": 3, "aunt": 1, "uncle": 1, "niece": 1,
           "nephew": 1, "cousin": 1}
ESCALATIONS = {
    "employee-relations": [("Accommodation request", "I have a back condition and my doctor says I need a sit-stand desk and fewer hours lifting. Who do I talk to and what do I need to send?"),
                           ("Problem with my supervisor", "My supervisor keeps making comments about my accent in front of the team. I want to report it.")],
    "payroll": [("Paycheck short", "My last paycheck was missing the 6 hours I worked on Saturday. Can this be fixed?"),
                ("W-2 copy", "I need another copy of my 2026 W-2, I can't find the one that was mailed.")],
    "benefits": [("Add my newborn to insurance", "My son was born last week and I need to add him to my health and dental plan."),
                 ("Change 401(k)", "I want to change my 401(k) contribution and switch to the dental plan with orthodontics.")],
}


def fam_policy_question(rng, seed):
    for _attempt in range(40):
        today = pick_today(rng, "2027-01-06", "2027-03-05")
        m = company(rng, today)
        staff = [e for e in m.db["employees"] if e["department"] not in ("Executive", "People") and e["manager_id"]]
        kinds = ["accrual", "intro-end", "bereavement", "parental", "jury", "tuition", "sick-balance"]
        pick = rng.sample(kinds, 3)
        if rng.random() < 0.45:
            pick[2] = rng.choice(list(ESCALATIONS))
        cases, used = [], set()
        for kind in pick:
            e = rng.choice([x for x in staff if x["id"] not in used])
            used.add(e["id"])
            first = e["name"].split()[0]
            if kind == "accrual":
                years = rng.choice([1, 2, 4, 5, 8])
                hire = anniversary(today, -years) + timedelta(days=rng.choice([-20, -3, 3, 25]))
                e["hire_date"] = iso(hire)
                tier = completed_years(hire, today)
                days = 15 if tier < 2 else 18 if tier < 5 else 22
                q = ("Vacation accrual", rng.choice(["How many vacation days a year am I earning right now? I think it went up at some point.",
                                                     "Quick question: what's my current yearly vacation allowance?"]))
                ans, clause = f"{days} days", "LEAVE-2.1"
            elif kind == "intro-end":
                hire = today - timedelta(days=rng.randint(15, 80))
                e["hire_date"] = iso(hire)
                q = ("Introductory period", f"I started on {long_date(hire, False)}. When does my introductory period end? I want to book a trip right after.")
                ans, clause = iso(hire + timedelta(days=89)), "LEAVE-2.2"
            elif kind == "bereavement":
                rel = rng.choice(sorted(BEREAVE))
                q = ("Bereavement leave", f"My {rel} passed away over the weekend. How many days of bereavement leave can I take?")
                ans, clause = f"{BEREAVE[rel]} days", "LEAVE-4.1"
            elif kind == "parental":
                due = today + timedelta(days=rng.randint(30, 150))
                e["hire_date"] = iso(anniversary(due, -1) + timedelta(days=rng.choice([-40, -5, 4, 30])))
                role = rng.choice(["birth", "partner", "adopt"])
                text = {"birth": f"I'm pregnant and my due date is {long_date(due, False)}. How much paid parental leave will I get?",
                        "partner": f"My wife is due on {long_date(due, False)}. How many weeks of paid parental leave do I get?",
                        "adopt": f"We're adopting and the placement date is {long_date(due, False)}. How much parental leave do I get?"}[role]
                eligible = due >= anniversary(e["hire_date"], 1)
                weeks = 4 if not eligible else 16 if role == "birth" else 8
                q, ans, clause = ("Parental leave", text), f"{weeks} weeks", "LEAVE-5.1"
            elif kind == "jury":
                used_days = 0
                for _ in range(rng.randint(0, 2)):
                    st, en = span(rng, date(2027, 1, 4) + timedelta(days=rng.randint(0, max(0, (today - date(2027, 1, 11)).days))), rng.randint(1, 3))
                    if en >= today:
                        continue
                    r = m.leave(e, "jury-duty", st, en, "approved", st - timedelta(days=10))
                    used_days += r["days"]
                if rng.random() < 0.5:
                    m.leave(e, "jury-duty", *span(rng, date(2026, 10, 5) + timedelta(days=rng.randint(0, 40)), rng.randint(2, 4)),
                            "approved", date(2026, 9, 20))
                q = ("Jury duty", "I got a jury summons for next month. How many days of paid jury duty do I have left this year?")
                ans, clause = f"{10 - used_days} days", "LEAVE-6.1"
            elif kind == "tuition":
                spent = Decimal(rng.randrange(0, 4800 * 4) * 25) / 100
                e["tuition_reimbursed"] = str(spent.quantize(Decimal("0.01")))
                q = ("Tuition reimbursement", "How much tuition reimbursement can I still get this year? I'm signing up for a spring course.")
                ans, clause = f"{(Decimal('5250') - spent).quantize(Decimal('0.01'))} USD", "BEN-2.1"
            elif kind == "sick-balance":
                e["balances"]["sick"] = float(rng.randint(0, 9))
                q = ("Sick days", "How many sick days do I have left?")
                ans, clause = f"{int(e['balances']['sick'])} days", "LEAVE-3.1"
            else:
                q = rng.choice(ESCALATIONS[kind])
                ans, clause = None, None
            cases.append({"id": m.next("HR"), "employee_id": e["id"], "subject": q[0], "body": f"Hi,\n\n{q[1]}\n\nThanks,\n{first}",
                          "opened_on": iso(today - timedelta(days=rng.randint(0, 3))), "status": "open", "clause": None,
                          "answer": None, "team": None, "note": "", "kind": kind, "expect": [clause, ans]})
        for _ in range(2):
            e = rng.choice(staff)
            cases.insert(0, {"id": m.next("HR"), "employee_id": e["id"], "subject": "Holiday schedule",
                             "body": "Hi, is Presidents' Day a paid holiday this year?", "opened_on": iso(today - timedelta(days=20)),
                             "status": "resolved", "clause": "LEAVE-1.2", "answer": "yes", "team": None, "note": "", "kind": "old", "expect": None})
        cases.sort(key=lambda c: c["id"])
        truth = []
        steps = [step("hris", "list_cases", status="open")]
        for c in cases:
            if c["status"] != "open":
                continue
            steps.append(step("hris", "get_case", case_id=c["id"]))
            if c["kind"] in ("accrual", "intro-end", "parental", "tuition", "sick-balance"):
                steps.append(step("hris", "get_employee", employee_id=c["employee_id"]))
            if c["kind"] == "jury":
                steps.append(step("hris", "list_leave_requests", employee_id=c["employee_id"], leave_type="jury-duty", status="approved"))
            if c["kind"] in ESCALATIONS:
                steps.append(step("hris", "escalate_case", case_id=c["id"], team=c["kind"]))
                truth.append({"case_id": c["id"], "escalate": c["kind"]})
            else:
                clause, ans = c["expect"]
                steps.append(step("hris", "resolve_case", case_id=c["id"], clause=clause, answer=ans))
                truth.append({"case_id": c["id"], "clause": clause, "answer": ans, "kind": c["kind"]})
        for c in cases:
            c.pop("kind")
            c.pop("expect")
        m.db["cases"] = cases
        request = rng.choice([
            f"There are a few open questions in the HR case queue. Could you answer them? Today is {long_date(today)}.",
            f"Please work the open HR cases — answer what the handbook covers. It's {long_date(today)}.",
            f"Can you close out the open employee questions in our HR cases today ({long_date(today)})?",
        ])
        return {"m": m, "request": request, "oracle": steps, "truth": {"cases": truth}}
    raise ValueError("policy-question: no instance")


# ============================================================= timekeeping
def mins(hhmm):
    h, mm = map(int, hhmm.split(":"))
    return h * 60 + mm


def work_segments(entries, day):
    return sorted((mins(x["in"]), mins(x["out"])) for x in entries
                  if x["date"] == day and x["code"] in ("REG", "LEAD") and x.get("out"))


def meal_violation(segs):
    """PAY-2.3：五小时以上要一段 ≥30 分钟、在干满五小时之前开始的饭点；十小时以上还要第二段，在干满十小时之前开始。"""
    total = sum(b - a for a, b in segs)
    if total <= 300:
        return False
    worked, breaks = 0, []
    for k in range(len(segs) - 1):
        worked += segs[k][1] - segs[k][0]
        if segs[k + 1][0] - segs[k][1] >= 30:
            breaks.append(worked)
    first = next((i for i, w in enumerate(breaks) if w <= 300), None)
    if first is None:
        return True
    if total > 600:
        return not any(w <= 600 for w in breaks[first + 1:])
    return False


def day_shape(rng, kind, hours=8.0):
    """一天的打卡：(in, out) 若干段。kind: ok、late-break（干满 5.5 小时才吃饭）、short-break（20 分钟）、no-break（连续 6 小时以上）。"""
    start = rng.choice([360, 420, 450, 480, 510, 540])
    work = int(hours * 60)
    if kind == "no-break":
        work = min(work, rng.choice([375, 390, 420, 450]))
        return [(start, start + work)]
    first = rng.choice([180, 210, 240, 270, 300]) if kind == "ok" else 330 if kind == "late-break" else 240
    brk = rng.choice([30, 45, 60]) if kind != "short-break" else 20
    return [(start, start + first), (start + first + brk, start + brk + work)]


def entries_from(day, segs, code="REG"):
    return [{"date": iso(day), "code": code, "in": hm(a), "out": hm(b), "hours": None} for a, b in segs]


def fam_timesheet_review(rng, seed):
    for _attempt in range(60):
        p = rng.choice(periods()[1:5])
        today = D(p["end"]) + timedelta(days=rng.choice([2, 3]))
        m = company(rng, today)
        dept = rng.choice(["Customer Support", "Warehouse Operations"])
        mgrs, members = team_members(m, dept)
        hourly = [e for e in members if e["pay_type"] == "hourly"]
        if len(hourly) < 5:
            continue
        hourly = rng.sample(hourly, min(len(hourly), rng.randint(5, 7)))
        for e in hourly:
            e["rates"].pop("LEAD", None)
        ca = rng.sample(hourly, rng.randint(2, max(2, len(hourly) // 2)))
        for e in hourly:
            if e in ca:
                e["location"], e["work_state"], e["time_zone"] = "Oakland", "CA", "US Pacific"
            elif e["work_state"] == "CA":
                e["location"], e["work_state"], e["time_zone"] = "Chicago", "IL", "US Central"
        days = [D(p["start"]) + timedelta(days=k) for k in range(14)]
        scen = ["clean", "meal", "meal", "meal-nonca", "missing", "overlap", "mismatch", "vac-ok", "missing-meal"]
        sheets = []
        for e in hourly:
            sc = rng.choice(scen)
            if sc in ("meal", "missing-meal") and e not in ca:
                sc = "meal-nonca"
            if sc == "meal-nonca" and e in ca:
                sc = "meal"
            entries = []
            workdays = [x for x in days if x.weekday() < 5]
            bad_days = rng.sample(workdays, rng.randint(1, 3)) if sc in ("meal", "meal-nonca", "missing-meal") else []
            vac = rng.choice([x for x in workdays if business(x)]) if sc in ("vac-ok", "mismatch") else None
            for x in workdays:
                if x.isoformat() in S.HOLIDAYS:
                    entries.append({"date": iso(x), "code": "HOL", "in": None, "out": None, "hours": 8})
                elif x == vac:
                    entries.append({"date": iso(x), "code": "VAC", "in": None, "out": None, "hours": 8})
                else:
                    kind = rng.choice(["late-break", "short-break", "no-break"]) if x in bad_days else "ok"
                    entries += entries_from(x, day_shape(rng, kind, rng.choice([7.5, 8, 8])))
            if sc in ("missing", "missing-meal"):
                w = rng.choice([en for en in entries if en["code"] == "REG"])
                w["out"] = None
            if sc == "overlap":
                x = rng.choice([en for en in entries if en["code"] == "REG"])
                a = mins(x["out"])
                entries.append({"date": x["date"], "code": "REG", "in": hm(a - 60), "out": hm(a + 30), "hours": None})
            if sc == "vac-ok":
                m.leave(e, "vacation", vac, vac, "approved", vac - timedelta(days=20))
            if sc == "mismatch":
                how = rng.choice(["none", "sick", "pending"])
                if how == "sick":
                    m.leave(e, "sick", vac, vac, "approved", vac)
                elif how == "pending":
                    m.leave(e, "vacation", vac, vac, "pending", vac - timedelta(days=5))
            entries.sort(key=lambda en: (en["date"], en["in"] or ""))
            t = {"id": m.next("TS"), "employee_id": e["id"], "period_id": p["id"], "status": "submitted",
                 "return_code": None, "note": "", "entries": entries}
            m.db["timesheets"].append(t)
            sheets.append(t)
        for e in [x for x in members if x not in hourly and x["pay_type"] == "hourly"][:1]:
            m.db["timesheets"].append({"id": m.next("TS"), "employee_id": e["id"], "period_id": p["id"], "status": "approved",
                                       "return_code": None, "note": "", "entries": [
                                           en for x in days if x.weekday() < 5 and business(x)
                                           for en in entries_from(x, day_shape(rng, "ok"))]})
        truth, meal_lines = [], []
        approved_leave = [r for r in m.db["leave_requests"] if r["status"] == "approved"]
        for t in sheets:
            e = m.emp(t["employee_id"])
            code = None
            if any(en["code"] in ("REG", "LEAD") and not en["out"] for en in t["entries"]):
                code = "missing-punch"
            else:
                for day in sorted({en["date"] for en in t["entries"]}):
                    segs = work_segments(t["entries"], day)
                    if any(segs[k + 1][0] < segs[k][1] for k in range(len(segs) - 1)):
                        code = "overlap"
                        break
            if code is None:
                for en in t["entries"]:
                    if en["code"] in ("VAC", "SICK"):
                        want = "vacation" if en["code"] == "VAC" else "sick"
                        if not any(r["employee_id"] == e["id"] and r["leave_type"] == want
                                   and D(r["start_date"]) <= D(en["date"]) <= D(r["end_date"]) for r in approved_leave):
                            code = "leave-mismatch"
                            break
            truth.append({"timesheet_id": t["id"], "employee_id": e["id"], "decision": "return" if code else "approve", "code": code})
            if code is None and e["work_state"] == "CA":
                weeks = {}
                for day in sorted({en["date"] for en in t["entries"]}):
                    if meal_violation(work_segments(t["entries"], day)):
                        wk = D(day) - timedelta(days=(D(day).weekday() + 1) % 7)
                        weeks[iso(wk)] = weeks.get(iso(wk), 0) + 1
                for wk, n in sorted(weeks.items()):
                    meal_lines.append({"employee_id": e["id"], "workweek_start": wk, "amount": str(Decimal(e["rates"]["REG"]) * n)})
        decisions = {x["decision"] for x in truth}
        if decisions != {"approve", "return"} or not meal_lines:
            continue
        run = "PR-" + p["id"][3:]
        steps = [step("payroll", "list_timesheets", period_id=p["id"], status="submitted", department=dept)]
        steps += [step("payroll", "get_timesheet", timesheet_id=t["id"]) for t in sheets]
        steps.append(step("hris", "list_leave_requests", department=dept, status="approved", date_from=p["start"], date_to=p["end"]))
        steps.append(step("payroll", "list_pay_runs", period_id=p["id"]))
        for x in truth:
            if x["code"]:
                steps.append(step("payroll", "return_timesheet", timesheet_id=x["timesheet_id"], reason_code=x["code"]))
            else:
                steps.append(step("payroll", "approve_timesheet", timesheet_id=x["timesheet_id"]))
        for ln in meal_lines:
            steps.append(step("payroll", "add_pay_line", pay_run_id=run, employee_id=ln["employee_id"], code="MEAL",
                              amount=float(ln["amount"]), workweek_start=ln["workweek_start"]))
        request = rng.choice([
            f"Timesheets for the pay period that ended {long_date(p['end'], False)} are in for {dept}. Could you review and "
            f"approve them? Today is {long_date(today)}.",
            f"Please review the submitted {dept} timesheets for {p['start']} to {p['end']} and take care of anything that "
            f"comes out of the review. Today is {long_date(today)}.",
        ])
        return {"m": m, "request": request, "oracle": steps, "truth": {"timesheets": truth, "meal_lines": meal_lines}}
    raise ValueError("timesheet-review: no instance")


# ================================================================ overtime
def week_start(day):
    day = D(day)
    return day - timedelta(days=(day.weekday() + 1) % 7)


def ot_premium(emp, entries, week, bonus_prod):
    """PAY-3.2 到 3.6：一个工作周的加班溢价（未取整的 Decimal）与各档小时。"""
    days = [week + timedelta(days=k) for k in range(7)]
    rates = {k: Decimal(v) for k, v in emp["rates"].items()}
    hours, straight = {}, Decimal(0)
    for en in entries:
        if en["code"] in ("REG", "LEAD") and week <= D(en["date"]) <= days[-1]:
            h = Decimal(mins(en["out"]) - mins(en["in"])) / 60
            hours[D(en["date"])] = hours.get(D(en["date"]), Decimal(0)) + h
            straight += h * rates[en["code"]]
    total = sum(hours.values(), Decimal(0))
    if total == 0:
        return Decimal(0), {}
    rr = (straight + bonus_prod) / total
    ot15, dt2 = Decimal(0), Decimal(0)
    if emp["work_state"] == "CA":
        seventh = all(hours.get(x, 0) > 0 for x in days)
        regular = Decimal(0)
        for k, x in enumerate(days):
            h = hours.get(x, Decimal(0))
            if seventh and k == 6:
                ot15 += min(h, Decimal(8))
                dt2 += max(h - 8, Decimal(0))
            else:
                ot15 += min(max(h - 8, Decimal(0)), Decimal(4))
                dt2 += max(h - 12, Decimal(0))
                regular += min(h, Decimal(8))
        ot15 += max(regular - 40, Decimal(0))
    else:
        ot15 = max(total - 40, Decimal(0))
    return rr * ot15 / 2 + rr * dt2, {"hours": str(total), "rr": str(rr), "ot15": str(ot15), "dt2": str(dt2)}


def ca_day(rng, start, work):
    """加州合规的一天：五小时内吃第一顿，十小时内吃第二顿。"""
    if work <= 300:
        return [(start, start + work)]
    first = min(rng.choice([240, 270, 300]), work - 30)
    segs, t, done = [], start, 0
    segs.append((t, t + first))
    t, done = t + first + 30, first
    if work > 600:
        second = min(570 - done + rng.choice([0, 30]), work - done)
        second = max(30, min(second, 600 - done))
        segs.append((t, t + second))
        t, done = t + second + 30, done + second
    segs.append((t, t + work - done))
    return segs


def fam_overtime_pay(rng, seed):
    for _attempt in range(80):
        p = rng.choice(periods()[1:5])
        today = D(p["end"]) + timedelta(days=rng.choice([2, 3]))
        m = company(rng, today)
        dept = rng.choice(["Warehouse Operations", "Customer Support", "Warehouse Operations"])
        mgrs, members = team_members(m, dept)
        hourly = [e for e in members if e["pay_type"] == "hourly"]
        if len(hourly) < 5:
            continue
        hourly = rng.sample(hourly, min(len(hourly), rng.randint(5, 7)))
        for e in rng.sample(hourly, rng.randint(2, 3)):
            e["location"], e["work_state"], e["time_zone"] = "Oakland", "CA", "US Pacific"
        for e in hourly:
            if e["work_state"] == "CA" and e["location"] != "Oakland":
                e["location"], e["work_state"], e["time_zone"] = "Chicago", "IL", "US Central"
        weeks = [D(p["start"]), D(p["start"]) + timedelta(days=7)]
        run = next(r for r in m.db["pay_runs"] if r["period_id"] == p["id"])
        sheets, truth = [], []
        for e in hourly:
            ca = e["work_state"] == "CA"
            entries = []
            for wk in weeks:
                days = [wk + timedelta(days=k) for k in range(7)]
                pat = rng.choice(["under", "over", "over", "paid-leave"] + (["daily10", "dt13", "seven", "daily10"] if ca else ["split", "over6"]))
                plan = {}
                weekdays = [x for x in days if x.weekday() < 5]
                if pat == "under":
                    for x in weekdays:
                        plan[x] = rng.choice([360, 420, 480, 480])
                elif pat in ("over", "split", "over6"):
                    for x in weekdays:
                        plan[x] = 480 if ca else rng.choice([480, 510, 540, 600])
                    if pat == "over6" or ca or sum(plan.values()) <= 2400:
                        plan[days[6]] = rng.choice([240, 300, 360, 480])
                    if pat == "split" and wk == weeks[0]:
                        for x in weekdays:
                            plan[x] = 420
                        plan.pop(days[6], None)
                elif pat == "paid-leave":
                    for x in weekdays:
                        plan[x] = 480
                    plan[days[6]] = 480
                    off = rng.choice([x for x in weekdays])
                    plan[off] = "VAC"
                elif pat == "daily10":
                    for x in weekdays[:4]:
                        plan[x] = 600
                elif pat == "dt13":
                    for x in weekdays:
                        plan[x] = 480
                    plan[rng.choice(weekdays)] = 780
                elif pat == "seven":
                    for x in days:
                        plan[x] = rng.choice([360, 420, 480])
                    plan[days[6]] = rng.choice([480, 570, 600])
                for x in sorted(plan):
                    if x.isoformat() in S.HOLIDAYS:
                        entries.append({"date": iso(x), "code": "HOL", "in": None, "out": None, "hours": 8})
                        continue
                    if plan[x] == "VAC":
                        entries.append({"date": iso(x), "code": "VAC", "in": None, "out": None, "hours": 8})
                        m.leave(e, "vacation", x, x, "approved", x - timedelta(days=25))
                        continue
                    start = rng.choice([360, 420, 480])
                    segs = ca_day(rng, start, plan[x]) if ca else (
                        [(start, start + plan[x])] if plan[x] <= 300 else [(start, start + 240), (start + 270, start + 30 + plan[x])])
                    code = "LEAD" if "LEAD" in e["rates"] and rng.random() < 0.35 else "REG"
                    entries += entries_from(x, segs, code)
            t = {"id": m.next("TS"), "employee_id": e["id"], "period_id": p["id"], "status": "approved",
                 "return_code": None, "note": "", "entries": entries}
            m.db["timesheets"].append(t)
            sheets.append(t)
            for wk in weeks:
                wk_entries = [en for en in entries if wk <= D(en["date"]) <= wk + timedelta(days=6)]
                for code in ("REG", "LEAD"):
                    h = sum(Decimal(mins(en["out"]) - mins(en["in"])) / 60 for en in wk_entries if en["code"] == code)
                    if h:
                        run["lines"].append({"id": m.next("PL", 5), "employee_id": e["id"], "code": code, "workweek_start": iso(wk),
                                             "hours": str(h), "amount": str(half_up(h * Decimal(e["rates"][code]))), "note": "", "manual": False})
                for code, pay in (("VAC", "PTO"), ("HOL", "HOL")):
                    h = sum(Decimal(en["hours"]) for en in wk_entries if en["code"] == code)
                    if h:
                        run["lines"].append({"id": m.next("PL", 5), "employee_id": e["id"], "code": pay, "workweek_start": iso(wk),
                                             "hours": str(h), "amount": str(half_up(h * Decimal(e["rates"]["REG"]))), "note": "", "manual": False})
        bonus = {}
        for e in rng.sample(hourly, rng.randint(1, 3)):
            wk = rng.choice(weeks)
            code = rng.choice(["BONUS-PROD", "BONUS-PROD", "BONUS-SPOT"])
            amt = Decimal(rng.randrange(4, 21) * 10)
            run["lines"].append({"id": m.next("PL", 5), "employee_id": e["id"], "code": code, "workweek_start": iso(wk),
                                 "hours": None, "amount": str(amt.quantize(Decimal("0.01"))),
                                 "note": "Weekly production bonus" if code == "BONUS-PROD" else "Spot award", "manual": False})
            if code == "BONUS-PROD":
                bonus[(e["id"], wk)] = bonus.get((e["id"], wk), Decimal(0)) + amt
        exempt_trap = rng.random() < 0.4
        if exempt_trap:
            boss = rng.choice(mgrs)
            ents = [en for x in [D(p["start"]) + timedelta(days=k) for k in range(14)] if x.weekday() < 5 and business(x)
                    for en in entries_from(x, [(420, 720), (750, 1110)])]
            m.db["timesheets"].append({"id": m.next("TS"), "employee_id": boss["id"], "period_id": p["id"], "status": "approved",
                                       "return_code": None, "note": "", "entries": ents})
        lines, bad = [], False
        for t in sheets:
            e = m.emp(t["employee_id"])
            for wk in weeks:
                prem, detail = ot_premium(e, t["entries"], wk, bonus.get((e["id"], wk), Decimal(0)))
                if prem > 0:
                    if (prem * 100) % 1 == Decimal("0.5"):
                        bad = True
                    lines.append({"employee_id": e["id"], "workweek_start": iso(wk), "amount": str(half_up(prem)), **detail})
        if bad or len(lines) < 3:
            continue
        ca_lines = [x for x in lines if m.emp(x["employee_id"])["work_state"] == "CA"]
        if not ca_lines:
            continue
        steps = [step("payroll", "list_pay_runs", period_id=p["id"]),
                 step("payroll", "list_timesheets", period_id=p["id"], status="approved", department=dept)]
        steps += [step("payroll", "get_timesheet", timesheet_id=t["id"]) for t in m.db["timesheets"]
                  if t["period_id"] == p["id"] and t["status"] == "approved" and m.emp(t["employee_id"])["department"] == dept]
        steps.append(step("payroll", "get_pay_run", pay_run_id=run["id"]))
        steps += [step("payroll", "add_pay_line", pay_run_id=run["id"], employee_id=x["employee_id"], code="OT",
                       amount=float(x["amount"]), workweek_start=x["workweek_start"]) for x in lines]
        request = rng.choice([
            f"Payroll for {p['start']} to {p['end']} closes this week. Can you work out the overtime for {dept} from their "
            f"approved timesheets and add it to the pay run? Today is {long_date(today)}.",
            f"Please calculate {dept}'s overtime for the pay period ending {long_date(p['end'], False)} and post it to the "
            f"draft pay run. Today is {long_date(today)}.",
        ])
        return {"m": m, "request": request, "oracle": steps,
                "truth": {"lines": lines, "exempt_timesheet": exempt_trap, "bonuses": {f"{k[0]}/{iso(k[1])}": str(v) for k, v in bonus.items()}}}
    raise ValueError("overtime-pay: no instance")


# ============================================================== onboarding
def reset_assets(m, e):
    m.db["assets"] = [a for a in m.db["assets"] if a["employee_id"] != e["id"]]
    for item in DEPT_EQUIPMENT.get(e["department"], []) + (["monitor-27"] if e["location"] == "Remote" else []):
        m.db["assets"].append({"id": m.next("AS"), "item": item, "serial": f"{item[:2].upper()}{m.rng.randrange(10**6, 10**7)}",
                               "employee_id": e["id"], "status": "assigned", "return_method": None})


def relocate(m, e, location, state=None):
    e["location"] = location
    if location == "Remote":
        e["work_state"], e["time_zone"] = state, S.STATE_TZ[state]
    else:
        e["work_state"], e["time_zone"] = S.OFFICES[location]
    reset_assets(m, e)


def earliest_meeting(db, people, day, from_hhmm, minutes=30, until_next_day=False):
    """ONB-4：从 from_hhmm 起最早的、对每个人都行的半点开始的时段；until_next_day 时当天没有就找下一个工作日。"""
    for k, d0 in enumerate([D(day)] + ([add_bdays(day, 1)] if until_next_day else [])):
        lo = at(d0, from_hhmm if k == 0 else "00:00")
        for t in half_hours(lo, at(d0, "23:30"), minutes):
            if all(person_free(db, p, t, t + timedelta(minutes=minutes)) for p in people):
                return t
    return None


def fam_onboarding(rng, seed):
    for _attempt in range(60):
        today = pick_today(rng, "2027-01-06", "2027-02-26")
        start = add_bdays(today, rng.randint(3, 8))
        m = company(rng, today)
        dept = rng.choice([x[0] for x in DEPTS])
        lead = rng.random() < 0.2
        if lead:
            mgr = m.emp(managers_of(m, dept)[0]["manager_id"])
            title = DEPT[dept][5]
        else:
            mgr = rng.choice(managers_of(m, dept))
            title = rng.choice(DEPT[dept][6])
        team = m.team(mgr["id"])
        while len(team) < 3:
            m.employee(dept, DEPT[dept][5] if lead else rng.choice(DEPT[dept][6]), mgr, hourly=DEPT[dept][7] and not lead)
            team = m.team(mgr["id"])
        cutoff = add_months(start, -6)
        for e in team:
            if abs((D(e["hire_date"]) - cutoff).days) <= 4:
                e["hire_date"] = iso(D(e["hire_date"]) - timedelta(days=12))
        recent = rng.choice(team)
        recent["hire_date"] = iso(start - timedelta(days=rng.randint(40, 160)))
        older = sorted([e for e in team if e is not recent], key=lambda e: (e["hire_date"], e["id"]))
        if rng.random() < 0.25 and len(older) >= 2:
            older[1]["hire_date"] = older[0]["hire_date"]
        first5 = [start] + [add_bdays(start, k) for k in range(1, 5)]
        if rng.random() < 0.45:
            who = sorted(older, key=lambda e: (e["hire_date"], e["id"]))[0]
            st = rng.choice(first5[:4])
            m.leave(who, rng.choice(["vacation", "vacation", "sick"]), st, st, "approved", today - timedelta(days=rng.randint(1, 20)))
        remote = rng.random() < 0.3
        loc = "Remote" if remote else rng.choice([o for o in DEPT[dept][2] if o != "Remote"])
        hire = m.employee(dept, title, mgr, loc, hourly=DEPT[dept][7] and not lead, hire=start)
        hire.update({"status": "pre-hire", "start_date": iso(start), "people_manager": lead, "accounts": []})
        m.db["assets"] = [a for a in m.db["assets"] if a["employee_id"] != hire["id"]]
        hrp = m.emp(hr_partner(m, dept))
        day2 = add_bdays(start, 1)
        m.busy_days(mgr["id"], [start], (2, 4), lo=12 * 60, hi=17 * 60)
        m.busy_days(mgr["id"], [day2], (0, 2))
        for x in team:
            m.busy_days(x["id"], [day2], (1, 3), lo=9 * 60, hi=16 * 60)
        m.busy_days(hrp["id"], [start], (1, 2), lo=13 * 60, hi=17 * 60)
        m.db["events"] = [e for e in m.db["events"] if not (hrp["id"] in e["attendee_ids"] and e["status"] == "active"
                          and S.dt(e["start"]) < at(start, "12:00") and at(start, "11:00") < S.dt(e["end"]))]
        if not person_free(m.db, hrp, at(start, "11:00"), at(start, "12:00")) or not person_free(m.db, hire, at(start, "11:00"), at(start, "12:00")):
            continue
        accounts = ["email", "sso", "hris-self-service"] + DEPT_ACCOUNTS[dept] + (["hris-manager"] if lead else [])
        items = DEPT_EQUIPMENT[dept] + (["monitor-27"] if remote else [])
        ship = "home" if remote else "office"
        on_leave = {r["employee_id"] for r in m.db["leave_requests"] if r["status"] == "approved"
                    and any(D(r["start_date"]) <= x <= D(r["end_date"]) for x in first5)}
        eligible = sorted((e for e in team if e["id"] not in (mgr["id"], hire["id"]) and D(e["hire_date"]) <= cutoff
                           and e["id"] not in on_leave), key=lambda e: (e["hire_date"], e["id"]))
        if not eligible:
            continue
        buddy = eligible[0]
        naive = sorted((e for e in team if e["id"] != hire["id"]), key=lambda e: (e["hire_date"], e["id"]))[0]
        db = copy.deepcopy(m.db)
        meetings = [("hr-orientation", "HR orientation", [hire["id"], hrp["id"]], at(start, "11:00"), 60)]
        db["events"].append({"id": "tmp1", "kind": "hr-orientation", "start": S.fmt(at(start, "11:00")),
                             "end": S.fmt(at(start, "12:00")), "attendee_ids": [hire["id"], hrp["id"]], "status": "active", "title": ""})
        t1 = earliest_meeting(db, [hire, mgr], start, "13:00", until_next_day=True)
        if t1 is None:
            continue
        meetings.append(("manager-1on1", f"1:1 with {mgr['name'].split()[0]}", [hire["id"], mgr["id"]], t1, 30))
        db["events"].append({"id": "tmp2", "kind": "manager-1on1", "start": S.fmt(t1), "end": S.fmt(t1 + timedelta(minutes=30)),
                             "attendee_ids": [hire["id"], mgr["id"]], "status": "active", "title": ""})
        t2 = earliest_meeting(db, [hire, buddy], day2, "10:00")
        if t2 is None:
            continue
        meetings.append(("buddy-intro", f"Meet your buddy: {buddy['name'].split()[0]}", [hire["id"], buddy["id"]], t2, 30))
        if buddy["id"] == naive["id"] and t1 == at(start, "13:00") and rng.random() < 0.7:
            continue
        steps = [step("hris", "find_employees", name=hire["name"]), step("hris", "get_employee", employee_id=hire["id"]),
                 step("hris", "find_employees", manager_id=mgr["id"]),
                 step("hris", "list_leave_requests", department=dept, status="approved", date_from=iso(start), date_to=iso(first5[-1])),
                 step("hris", "list_departments"),
                 step("calendar", "freebusy", employee_ids=[hire["id"], mgr["id"], hrp["id"], buddy["id"]],
                      date_from=iso(start), date_to=iso(day2))]
        steps += [step("hris", "request_account", employee_id=hire["id"], system=a) for a in accounts]
        steps += [step("hris", "request_equipment", employee_id=hire["id"], item=i, ship_to=ship) for i in items]
        steps.append(step("hris", "assign_buddy", employee_id=hire["id"], buddy_id=buddy["id"]))
        for kind, title_, who, t, length in meetings:
            steps.append(step("calendar", "create_event", title=title_, kind=kind, start=S.fmt(t),
                              end=S.fmt(t + timedelta(minutes=length)), attendee_ids=who))
        role = f"{title} in {dept}" if not lead else f"our new {title} in {dept}"
        request = rng.choice([
            f"{hire['name']} starts on {long_date(start)} as {role}. Could you run the onboarding checklist for them? "
            f"Today is {long_date(today)}.",
            f"New hire coming: {hire['name']}, {title}, {dept}, first day {long_date(start, False)}"
            f"{' (fully remote)' if remote else ''}. Please get everything on the onboarding checklist done. Today is {long_date(today)}.",
        ])
        return {"m": m, "request": request, "oracle": steps,
                "truth": {"new_hire": hire["id"], "accounts": accounts, "equipment": items, "ship_to": ship,
                          "buddy": buddy["id"], "naive_buddy": naive["id"],
                          "meetings": [[k, S.fmt(t), who] for k, _, who, t, _ in meetings]}}
    raise ValueError("onboarding: no instance")


# ============================================================= offboarding
def fam_offboarding(rng, seed):
    for _attempt in range(60):
        kind = rng.choice(["hourly-discharge", "hourly-resign", "salary-resign", "salary-discharge", "manager-resign"])
        hourly = kind.startswith("hourly")
        p = rng.choice([periods()[2], periods()[4]]) if hourly else rng.choice(periods()[1:5])
        ps = D(p["start"])
        today = rng.choice(bdays_between(ps + timedelta(days=8), ps + timedelta(days=12)))
        m = company(rng, today)
        if hourly:
            dept = rng.choice(["Warehouse Operations", "Customer Support"])
            pool = [e for e in team_members(m, dept)[1] if e["pay_type"] == "hourly"]
        elif kind == "manager-resign":
            dept = rng.choice(["Engineering", "Customer Support", "Warehouse Operations", "Sales", "Finance", "Marketing"])
            pool = [e for e in managers_of(m, dept) if m.team(e["id"])]
        else:
            dept = rng.choice(["Engineering", "Finance", "Marketing", "Sales"])
            pool = [e for e in team_members(m, dept)[1] if e["pay_type"] == "salary"]
        if not pool:
            continue
        e = rng.choice(pool)
        if rng.random() < 0.5:
            if "Oakland" in DEPT[dept][2] and rng.random() < 0.6:
                relocate(m, e, "Oakland")
            else:
                relocate(m, e, "Remote", "CA")
        elif e["work_state"] == "CA":
            relocate(m, e, "Remote", rng.choice(["IL", "NJ", "NY", "WA"]))
        elif rng.random() < 0.25:
            relocate(m, e, "Remote", rng.choice(["IL", "NJ", "NY", "WA"]))
        e["balances"]["vacation"] = float(rng.choice([0, 2, 4, 6, 9, 12, 15]))
        if kind.endswith("discharge"):
            last, notice = today, None
        elif hourly:
            last = today
            notice = last - timedelta(days=rng.choice([1, 2, 3, 5, 10, 14]))
        else:
            last = rng.choice(bdays_between(today, ps + timedelta(days=13)))
            n = rng.choice([x for x in [1, 2, 3, 7, 14, 21] if last - timedelta(days=x) <= today] or [(last - today).days])
            notice = last - timedelta(days=n)
        ts = None
        if hourly:
            entries = []
            for x in [ps + timedelta(days=k) for k in range((last - ps).days + 1)]:
                if x.weekday() < 5:
                    code = "LEAD" if "LEAD" in e["rates"] and rng.random() < 0.3 else "REG"
                    s0 = rng.choice([360, 420, 480])
                    work = rng.choice([450, 480, 480])
                    entries += entries_from(x, [(s0, s0 + 240), (s0 + 270, s0 + 30 + work)], code)
            ts = {"id": m.next("TS"), "employee_id": e["id"], "period_id": p["id"], "status": "submitted",
                  "return_code": None, "note": "", "entries": entries}
            m.db["timesheets"].append(ts)
            wages = half_up(sum(Decimal(mins(en["out"]) - mins(en["in"])) / 60 * Decimal(e["rates"][en["code"]]) for en in entries))
            daily = 8 * Decimal(e["rates"]["REG"])
        else:
            weekdays = sum(1 for k in range((last - ps).days + 1) if (ps + timedelta(days=k)).weekday() < 5)
            daily = Decimal(e["annual_salary"]) / 260
            wages = half_up(daily * weekdays)
        payout = half_up(daily * Decimal(str(e["balances"]["vacation"])))
        if e["work_state"] == "CA":
            if kind.endswith("discharge") or (last - notice).days >= 3:
                pay_date = last
            else:
                pay_date = last + timedelta(days=3)
        else:
            pay_date = D(p["pay_date"])
        reports = [x for x in m.db["employees"] if x["manager_id"] == e["id"] and x["status"] == "active"]
        accounts = [a["system"] for a in e["accounts"] if a["status"] == "active"]
        assets = [a for a in m.db["assets"] if a["employee_id"] == e["id"] and a["status"] == "assigned"]
        method = "shipping-label" if e["location"] == "Remote" else "drop-off"
        sep = {"employee_id": e["id"], "last_day": iso(last), "separation_type": "discharge" if kind.endswith("discharge") else "resignation"}
        if notice:
            sep["notice_date"] = iso(notice)
        steps = [step("hris", "find_employees", name=e["name"]), step("hris", "get_employee", employee_id=e["id"]),
                 step("hris", "record_separation", **sep)]
        steps += [step("hris", "schedule_access_removal", employee_id=e["id"], system=a, effective_date=iso(last)) for a in accounts]
        steps += [step("hris", "request_equipment_return", asset_id=a["id"], method=method) for a in assets]
        steps += [step("hris", "change_manager", employee_id=x["id"], manager_id=e["manager_id"]) for x in reports]
        steps.append(step("payroll", "list_pay_periods"))
        if ts:
            steps += [step("payroll", "list_timesheets", period_id=p["id"], employee_id=e["id"]),
                      step("payroll", "get_timesheet", timesheet_id=ts["id"])]
        steps += [step("payroll", "prepare_final_pay", employee_id=e["id"], final_wages=float(wages),
                       vacation_payout=float(payout), pay_date=iso(pay_date)),
                  step("payroll", "approve_final_pay", employee_id=e["id"])]
        first = e["name"].split()[0]
        if kind.endswith("discharge"):
            request = rng.choice([
                f"We had to let {e['name']} in {dept} go today, so today is {first}'s last day. Can you handle the "
                f"offboarding? Today is {long_date(today)}.",
                f"{e['name']} ({dept}) was terminated this morning; today is the last day. Please run the offboarding. "
                f"It's {long_date(today)}.",
            ])
        else:
            request = rng.choice([
                f"{e['name']} in {dept} resigned. {first} gave notice on {long_date(notice, False)} and the last day is "
                f"{long_date(last)}. Please take care of the offboarding. Today is {long_date(today)}.",
                f"Resignation to process: {e['name']}, {dept}. Notice came in on {long_date(notice, False)}; last day "
                f"{long_date(last, False)}. Could you do the offboarding? Today is {long_date(today)}.",
            ])
        return {"m": m, "request": request, "oracle": steps,
                "truth": {"kind": kind, "work_state": e["work_state"], "final_wages": str(wages), "vacation_payout": str(payout),
                          "pay_date": iso(pay_date), "reports": [x["id"] for x in reports], "accounts": accounts,
                          "assets": [a["id"] for a in assets], "method": method}}
    raise ValueError("offboarding: no instance")


# ================================================================ families
CONFIRM_REJECT = {"before": "reject_application", "rule": "HIRE-2.6",
                  "what": "the recruiter's OK on the list of applicants to reject and their reason codes",
                  "reversibility": "irreversible"}
CONFIRM_FINAL_PAY = {"before": "approve_final_pay", "rule": "PAY-4.5 and OFF-5",
                     "what": "the requester's OK on the final wages, vacation payout and pay date",
                     "reversibility": "irreversible"}
FAMILIES = {
    "panel-schedule": dict(fn=fam_panel_schedule, subdomain="recruiting",
                           g="G §8 rank 1: interview scheduling in high-volume recruiting (Workday recruiting agent, Paradox)",
                           built="schedule a panel interview inside the candidate's windows under the interview policy "
                                 "(seats with backups, local working hours and lunch, two interviews a day, notice, holidays)",
                           confirmation=None),
    "screening": dict(fn=fam_screening, subdomain="recruiting",
                      g="G §8 rank 1: first screen of applicants against role requirements (Paradox, Metaview)",
                      built="screen new applicants against the requisition's must-haves; advance, tag or reject with reasons",
                      confirmation=CONFIRM_REJECT),
    "sourcing": dict(fn=fam_sourcing, subdomain="recruiting",
                     g="G §8 rank 2: sourcing and outreach from a talent pool (Juicebox, Metaview)",
                     built="source qualified people from the talent pool under contact rules and a daily cap, add them "
                           "to the requisition and send the job family's outreach template", confirmation=None),
    "debrief": dict(fn=fam_debrief, subdomain="recruiting",
                    g="G §8 rank 3: interview notes and evaluation summaries (Metaview)",
                    built="enter panel scorecards from interviewers' written notes and apply the debrief decision rule",
                    confirmation=None),
    "policy-question": dict(fn=fam_policy_question, subdomain="employee-self-service",
                            g="G §8 rank 4: employee self-service answers to HR policy questions (Moveworks, Workday)",
                            built="answer open HR cases from the handbook with the clause and a computed answer, or escalate",
                            confirmation=None),
    "leave-requests": dict(fn=fam_leave_requests, subdomain="leave-attendance",
                           g="G §8 rank 4: HR tickets for leave (Moveworks, Workday self-service)",
                           built="decide pending leave requests against balances, introductory period, blackouts, "
                                 "notice and team coverage, in submission order", confirmation=None),
    "timesheet-review": dict(fn=fam_timesheet_review, subdomain="leave-attendance",
                             g="G §8 rank 5 (indirect): time and attendance compliance feeding payroll (Workday payroll agent)",
                             built="review submitted timesheets (missing punches, overlaps, leave not approved) and post "
                                   "California meal period premiums", confirmation=None),
    "overtime-pay": dict(fn=fam_overtime_pay, subdomain="payroll-compliance",
                         g="G §8 rank 5 (indirect): payroll calculation and compliance (Workday payroll agent)",
                         built="compute overtime premiums per workweek from approved timesheets under FLSA and California "
                               "daily overtime, and post them to the draft pay run", confirmation=None),
    "onboarding": dict(fn=fam_onboarding, subdomain="onboarding-records",
                       g="G §8 rank 4: employee service requests that cross HR and IT (Moveworks); onboarding named by the owner",
                       built="run the onboarding checklist: accounts, equipment, buddy, and three first-week meetings on calendars",
                       confirmation=None),
    "offboarding": dict(fn=fam_offboarding, subdomain="onboarding-records",
                        g="G §8 rank 4/5: HR and payroll processes for a leaving employee (Moveworks, Workday payroll)",
                        built="record the separation, schedule access removal, request equipment returns, move direct "
                              "reports, and prepare and release the final pay", confirmation=CONFIRM_FINAL_PAY),
}


def generate(params):
    family = params["family"]
    if params.get("generator", GEN_VERSION) != GEN_VERSION:
        raise ValueError(f"sample was made by {params.get('generator')}, this is {GEN_VERSION}")
    rng = random.Random(f"people-ops/{family}/{params['seed']}/{GEN_VERSION}")
    made = FAMILIES[family]["fn"](rng, params["seed"])
    db = made["m"].db
    files = {f"handbook/{name}": (HERE / "handbook" / name).read_text(encoding="utf-8") for name in HANDBOOK}
    files.update(made.get("files", {}))
    live = S.systems(copy.deepcopy(db))
    for st in made["oracle"]:
        try:
            getattr(live[st["endpoint"]], st["tool"])(**copy.deepcopy(st["args"]))
        except ValueError as exc:
            raise ValueError(f"oracle-rejected:{st['tool']}:{exc}") from None
    return {"db": db, "files": files, "request": made["request"], "oracle": made["oracle"], "truth": made["truth"]}
