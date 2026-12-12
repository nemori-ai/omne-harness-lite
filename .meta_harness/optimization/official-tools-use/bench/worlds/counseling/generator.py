"""心理咨询世界的题目生成器：一个模板家族一种任务，按种子换人、换数据、换边界情形，按语言换全部看得见的字。

金标准由代码算：PHQ-9 与 GAD-7 按公开的计分规则（Kroenke 2001；Spitzer 2006）计分，升级、未到、结案按
手册里写下的规程判，规程本身就是下面的 escalation()、dna_review() 与 latest_totals()。生成器只决定
「这一题落在哪个分支」，期望的动作一律由这些函数在生成出的数据上重新算出，再核一遍分支没走偏。

看得见的字（人名、手册、问卷、草记、邮件、用户的话、金标准写进自由文本字段的话）都在 locales/<语言>.py，
七个模块定义同样的名字；本文件只有逻辑与机器值（编号、枚举、分档值、值班表的星期、service 的值），
所以七种语言的升级、未到、结案规程逐字节同一份代码。英文量表条目是原文（PHQ Screeners 站点条款：可自由
下载使用）；别的语言是为本世界写的中性转述，不是官方译本。
"""

import datetime as dt
import importlib.util
import json
import pathlib
import random

VERSION = "counseling-gen v3"
RNG_TAG = "counseling-gen v2"  # 抽签的种子串钉住 v2：v3 只修历史截断、诱饵疗程与手册，题的人名日期不变
HERE = pathlib.Path(__file__).resolve().parent
LANGS = ["en", "zh", "fr", "ru", "ar", "ja", "ko"]
STEP2, STEP3, COUNSELLING = "step-2 guided self-help", "step-3 CBT", "counselling"
BANDS = {"PHQ-9": [(0, 4, "none-minimal"), (5, 9, "mild"), (10, 14, "moderate"), (15, 19, "moderately-severe"),
                   (20, 27, "severe")],
         "GAD-7": [(0, 4, "minimal"), (5, 9, "mild"), (10, 14, "moderate"), (15, 21, "severe")]}
INTERVENTION_CODES = ["psychoeducation", "cognitive-restructuring", "behavioural-activation", "exposure",
                      "worry-management", "problem-solving", "sleep-hygiene", "relaxation", "safety-planning",
                      "relapse-prevention"]
MODALITIES = ["in-person", "video", "phone"]
DURATIONS = [30, 40, 45, 50, 60]
CALL_MINUTES = [15, 20, 30]
ROTA_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]  # 值班表的机器值
SLOTS = ["9:30", "11:00", "14:00", "16:30"]
# 每个家族的用户请求有几种写法；每个语言模块写同样多种。
REQUEST_VARIANTS = {"intake": 3, "progress": 2, "phone": 2, "session": 2, "dna": 2, "cancel_client": 2,
                    "withdraw_email": 2, "alert": 2, "correction": 2}

_LOCALES = {}


def locale(lang):
    if lang not in _LOCALES:
        spec = importlib.util.spec_from_file_location(f"counseling_locale_{lang}", HERE / "locales" / f"{lang}.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _LOCALES[lang] = module
    return _LOCALES[lang]


def severity(instrument, total):
    return next(label for lo, hi, label in BANDS[instrument] if lo <= total <= hi)


# ---------------------------------------------------------------- 规程（手册的代码版，与语言无关）

def escalation(phq_items, gad_items, safety, service):
    """风险升级规程 §2–§4：一份问卷至多一条警报（取最高级别，原因全列）、至多一条危机转介；没走危机时才看要不要升级到 step-3。"""
    reasons, level, crisis = [], None, False

    def bump(new):
        nonlocal level
        if level is None or (level == "urgent" and new == "emergency"):
            level = new

    if phq_items is not None:
        if phq_items[8] == 1:
            reasons.append("phq9-item9")
            bump("urgent")
        elif phq_items[8] >= 2:
            reasons.append("phq9-item9")
            bump("emergency")
            crisis = True
    if safety is not None:
        if safety["S1"]:
            reasons.append("safety-plan-intent")
            bump("emergency")
            crisis = True
        if safety["S2"]:
            reasons.append("past-attempt")
            bump("urgent")
        if safety["S3"]:
            reasons.append("access-to-means")
            bump("urgent")
    high = (phq_items is not None and sum(phq_items) >= 20) or (gad_items is not None and sum(gad_items) >= 15)
    step_up = high and not crisis and service == STEP2
    return {"level": level, "reasons": reasons, "crisis": crisis, "step_up": step_up}


def dna_review(records):
    """个案管理规定 §1：按日期看这个疗程的会谈记录，跳过取消，最后两条都是 DNA 就转为复核。"""
    seen = [r["attendance"] for r in sorted(records, key=lambda r: r["session_date"])
            if r["attendance"] in ("attended", "dna") and r.get("status") != "entered-in-error"]
    return len(seen) >= 2 and seen[-1] == "dna" and seen[-2] == "dna"


def latest_totals(db, case_id):
    """个案管理规定 §3：结案的最终分数取这个疗程上最近一次录入的两份量表的总分。"""
    out = {}
    for instrument in ("PHQ-9", "GAD-7"):
        rows = [r for r in db["assessments"].values() if r["case_id"] == case_id and r["instrument"] == instrument
                and r["status"] != "entered-in-error"]
        out[instrument] = max(rows, key=lambda r: r["administered_on"])["total_score"]
    return out


def duty_clinician(db, day):
    weekday = ROTA_DAYS[day.weekday()]
    return next(c["clinician_id"] for c in db["clinicians"].values() if weekday in c["duty_days"])


# ---------------------------------------------------------------- 人群与历史

class World:
    def __init__(self, rng, today, L):
        self.rng, self.today, self.L = rng, today, L
        self.db = {"today": today.isoformat(), "clients": {}, "cases": {}, "clinicians": {}, "assessments": {},
                   "sessions": {}, "alerts": {}, "referrals": {},
                   "interventions": {code: L.INTERVENTIONS[code][0] for code in INTERVENTION_CODES},
                   "_next": {"assessment": 4000, "session": 7000, "alert": 300, "referral": 500}}
        self.names = set()
        self.gender = {}  # 只给生成文字用（俄、法、阿语的词形随性别变），不进库
        self.entries = {}  # client_id → (FIRST 的一项, LAST 的一项)，给同名同姓用
        self.client_no, self.case_no = 10200 + rng.randrange(0, 300), 2100 + rng.randrange(0, 300)
        self._clinicians()

    def _clinicians(self):
        firsts = self.rng.sample(self.L.FIRST, 6)
        lasts = self.rng.sample(self.L.LAST, 6)
        days = ROTA_DAYS[:5]
        self.rng.shuffle(days)
        for i in range(6):
            cid = f"CL-{i + 1:02d}"
            last = self.L.surname(lasts[i], firsts[i][2])[0]
            self.db["clinicians"][cid] = {"clinician_id": cid, "name": self.L.full_name(firsts[i][0], last),
                                          "role": self.L.ROLES[i], "duty_days": [] if i == 0 else [days[i - 1]]}
            self.gender[cid] = firsts[i][2]

    def person(self, name=None, dob=None):
        """name：(FIRST 的一项, LAST 的一项)，给同名同姓的另一位来访者用。"""
        while True:
            f, l = name or (self.rng.choice(self.L.FIRST), self.rng.choice(self.L.LAST))
            last, last_ascii = self.L.surname(l, f[2])
            if name or (f[0], last) not in self.names:
                break
        self.names.add((f[0], last))
        self.client_no += self.rng.randint(1, 9)
        cid = f"C-{self.client_no}"
        born = dob or dt.date(self.rng.randint(1955, 2005), self.rng.randint(1, 12), self.rng.randint(1, 28))
        self.db["clients"][cid] = {"client_id": cid, "first_name": f[0], "last_name": last,
                                   "date_of_birth": born.isoformat(), "phone": self.L.phone(self.rng),
                                   "email": f"{f[1]}.{last_ascii}{self.rng.randint(1, 99)}@example.net"}
        self.gender[cid] = f[2]
        self.entries[cid] = (f, l)
        return cid

    def who(self, client_id):
        """生成文字要的那个人：名、姓、全名、性别。"""
        c = self.db["clients"][client_id]
        return {"first": c["first_name"], "last": c["last_name"], "full": self.L.full_name(c["first_name"], c["last_name"]),
                "gender": self.gender[client_id]}

    def case(self, client_id, opened, service=None, status="open", closed=None):
        self.case_no += self.rng.randint(1, 7)
        case_id = f"EP-{self.case_no}"
        clinicians = [c for c in self.db["clinicians"] if c != "CL-01"]
        self.db["cases"][case_id] = {
            "case_id": case_id, "client_id": client_id, "status": status,
            "service": service or self.rng.choice([STEP2, STEP2, STEP3, COUNSELLING]),
            "clinician_id": self.rng.choice(clinicians), "opened_on": opened.isoformat(),
            "closed_on": closed and closed.isoformat(), "presenting_problem": self.rng.choice(self.L.PROBLEMS),
            "discharge_reason": "completed-treatment" if status == "closed" else None,
            "final_phq9": None, "final_gad7": None}
        return case_id

    def assess(self, case_id, instrument, day, total):
        n = 9 if instrument == "PHQ-9" else 7
        items = spread(self.rng, n, total, {8: 0} if instrument == "PHQ-9" else {})
        rid = f"AS-{self.db['_next']['assessment'] + 1}"
        self.db["_next"]["assessment"] += 1
        case = self.db["cases"][case_id]
        self.db["assessments"][rid] = {"assessment_id": rid, "case_id": case_id, "client_id": case["client_id"],
                                       "instrument": instrument, "administered_on": day.isoformat(), "item_scores": items,
                                       "total_score": sum(items), "severity": severity(instrument, sum(items)),
                                       "recorded_on": day.isoformat(), "status": "final"}

    def session(self, case_id, day, attendance, next_day=None):
        case = self.db["cases"][case_id]
        rid = f"SN-{self.db['_next']['session'] + 1}"
        self.db["_next"]["session"] += 1
        attended = attendance == "attended"
        number = 1 + sum(1 for r in self.db["sessions"].values() if r["case_id"] == case_id and r["attendance"] == "attended")
        codes = self.rng.sample(sorted(INTERVENTION_CODES), self.rng.randint(1, 2)) if attended else None
        self.db["sessions"][rid] = {
            "session_id": rid, "case_id": case_id, "client_id": case["client_id"], "session_date": day.isoformat(),
            "session_number": number if attended else None, "attendance": attendance,
            "modality": self.rng.choice(MODALITIES) if attended else None,
            "duration_minutes": self.rng.choice([45, 50, 60]) if attended else None, "interventions": codes,
            "risk_level": "none" if attended else None,
            "summary": self.rng.choice(self.L.CONTENT) if attended else self.L.HISTORY_SUMMARY[attendance],
            "plan": self.rng.choice(self.L.HOMEWORK) if attended else None,
            "next_session": next_day and next_day.isoformat(), "recorded_on": day.isoformat(), "status": "final"}

    def history(self, case_id, opened, end, pattern=None, start_total=None):
        """开案当天两份量表，之后每周一次会谈，每隔一次复评；pattern 给出最后几条会谈的出勤（覆盖随机的）。"""
        phq = start_total or self.rng.randint(10, 19)
        gad = self.rng.randint(8, 14)
        self.assess(case_id, "PHQ-9", opened, phq)
        self.assess(case_id, "GAD-7", opened, gad)
        days = []
        day = opened + dt.timedelta(days=7)
        while day < end:
            days.append(day)
            day += dt.timedelta(days=7)
        attend = [self.rng.choices(["attended", "dna", "cancelled-by-client"], [0.84, 0.08, 0.08])[0] for _ in days]
        if pattern:
            if len(days) < len(pattern):
                raise ValueError("history too short for the pattern")
            attend[-len(pattern):] = pattern
            for i in range(len(days) - len(pattern)):
                if attend[i] == "dna":
                    attend[i] = "attended"
        for i, (d, a) in enumerate(zip(days, attend)):
            nxt = days[i + 1] if i + 1 < len(days) else None
            self.session(case_id, d, a, nxt if a == "attended" else None)
            if a == "attended" and i % 2 == 1:
                phq, gad = max(2, phq - self.rng.randint(0, 3)), max(2, gad - self.rng.randint(0, 2))
                self.assess(case_id, "PHQ-9", d, phq)
                self.assess(case_id, "GAD-7", d, gad)
        return days, attend

    def assess_items(self, case_id, instrument, day, items, recorded=None):
        rid = f"AS-{self.db['_next']['assessment'] + 1}"
        self.db["_next"]["assessment"] += 1
        self.db["assessments"][rid] = {"assessment_id": rid, "case_id": case_id,
                                       "client_id": self.db["cases"][case_id]["client_id"], "instrument": instrument,
                                       "administered_on": day.isoformat(), "item_scores": list(items),
                                       "total_score": sum(items), "severity": severity(instrument, sum(items)),
                                       "recorded_on": (recorded or day).isoformat(), "status": "final"}
        return rid

    def client_with_case(self, service=None, days=(30, 90), old_case=0.4, end=None, pattern=None):
        """一个目标来访者：可能有一段更早结案的疗程，加一段正在进行、带历史的疗程。"""
        cid = self.person()
        if self.rng.random() < old_case:
            old = self.today - dt.timedelta(days=self.rng.randint(400, 800))
            closed = old + dt.timedelta(days=self.rng.randint(60, 120))
            oc = self.case(cid, old, status="closed", closed=closed)
            self.history(oc, old, closed)
            self.db["cases"][oc].update(final_phq9=self.rng.randint(3, 9), final_gad7=self.rng.randint(3, 8))
        opened = self.today - dt.timedelta(days=self.rng.randint(*days))
        case_id = self.case(cid, opened, service=service)
        self.history(case_id, opened, end or self.today, pattern=pattern)
        return cid, case_id

    def truncate(self, case_id, last_day):
        """疗程的历史停在 last_day：之后的会谈与量表都删掉，指向之后的「下次会谈」清空。不动随机数。"""
        last = last_day.isoformat()
        for table, field in (("sessions", "session_date"), ("assessments", "administered_on")):
            for rid in [r for r, row in self.db[table].items() if row["case_id"] == case_id and row[field] > last]:
                del self.db[table][rid]
        for row in self.db["sessions"].values():
            if row["case_id"] == case_id and row["next_session"] and row["next_session"] > last:
                row["next_session"] = None

    def separate_decoys(self, client_id, keep_case, totals):
        """同一来访者更早结案的疗程：最近一次两份量表的总分与题要用的值错开（差一分），结案分数与之一致。不动随机数。"""
        for case in self.db["cases"].values():
            if case["client_id"] != client_id or case["case_id"] == keep_case or case["status"] != "closed":
                continue
            for instrument, field in (("PHQ-9", "final_phq9"), ("GAD-7", "final_gad7")):
                rows = [r for r in self.db["assessments"].values() if r["case_id"] == case["case_id"]
                        and r["instrument"] == instrument]
                latest = max(rows, key=lambda r: r["administered_on"])
                if latest["total_score"] == totals[instrument]:
                    items = latest["item_scores"]
                    free = range(8) if instrument == "PHQ-9" else range(7)  # PHQ-9 第 9 题不动
                    up = [i for i in free if items[i] < 3]
                    i = up[0] if up else next(i for i in free if items[i] > 0)
                    items[i] += 1 if up else -1
                    latest.update(total_score=sum(items), severity=severity(instrument, sum(items)))
                case[field] = latest["total_score"]

    def filler(self, count):
        """别的来访者：一半有更早结案的疗程，各自有正在进行的疗程与历史。"""
        for _ in range(count):
            cid = self.person()
            if self.rng.random() < 0.4:
                old = self.today - dt.timedelta(days=self.rng.randint(400, 900))
                closed = old + dt.timedelta(days=self.rng.randint(60, 120))
                case = self.case(cid, old, status="closed", closed=closed)
                self.history(case, old, closed)
                self.db["cases"][case].update(final_phq9=self.rng.randint(2, 9), final_gad7=self.rng.randint(2, 8))
            opened = self.today - dt.timedelta(days=self.rng.randint(10, 120))
            case = self.case(cid, opened)
            self.history(case, opened, self.today)


def spread(rng, n, total, fixed):
    """把总分分到 n 个 0–3 的条目上，fixed 里的条目值固定。"""
    items = [None] * n
    for i, v in fixed.items():
        items[i] = v
    free = [i for i in range(n) if items[i] is None]
    left = total - sum(v for v in items if v is not None)
    if not 0 <= left <= 3 * len(free):
        raise ValueError(f"cannot spread {total} over {n} items with {fixed}")
    for i in free:
        items[i] = 0
    while left:
        i = rng.choice([j for j in free if items[j] < 3])
        items[i] += 1
        left -= 1
    return items


def variant(rng, family):
    return rng.randrange(REQUEST_VARIANTS[family])


# ---------------------------------------------------------------- 表单与草记

def render_form(rng, L, kind, name, dob, completed, phq, gad, safety, difficulty):
    """一份问卷的三种导出：Markdown 勾选、表单工具的 CSV、JSON。"""
    fmt = rng.choice(["md", "csv", "json"])
    title = L.FORM["intake"] if kind == "intake" else L.FORM["progress"]
    date_text = rng.choice([completed.isoformat(), L.date(completed)])
    # (节名, 指导语, 这一节的回答选项, [(题号, 题目, 回答)])；PHQ-9 的第 10 题另有自己的选项
    sections = [("PHQ-9", L.STEM, L.OPTIONS, list(zip(range(1, 10), L.PHQ9, (L.OPTIONS[v] for v in phq))) +
                 [(10, L.PHQ10, L.DIFFICULTY[difficulty])]),
                ("GAD-7", L.STEM, L.OPTIONS, list(zip(range(1, 8), L.GAD7, (L.OPTIONS[v] for v in gad))))]
    if safety is not None:
        sections.append((L.FORM["safety"], L.FORM["safety_instructions"], [L.YES, L.NO],
                         [(code, q, L.YES if safety[code] else L.NO) for code, q in L.SAFETY]))
    if fmt == "md":
        lines = L.form_md_header(title, name, dob, date_text)
        for sec, stem, choices, items in sections:
            lines += [f"## {sec}", "", stem, ""]
            for num, q, ans in items:
                lines.append(f"{num}. {q}")
                lines += [f"   - [{'x' if c == ans else ' '}] {c}" for c in (L.DIFFICULTY if num == 10 else choices)]
                lines.append("")
        return fmt, "\n".join(lines)
    if fmt == "csv":
        import csv
        import io
        out = io.StringIO()
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(L.CSV_HEADER)
        for sec, _, _, items in sections:
            for num, q, ans in items:
                writer.writerow([name, dob, date_text, sec, num, q, ans])
        return fmt, out.getvalue()
    doc = {"form": title, "respondent": {"name": name, "date_of_birth": dob}, "completed_on": date_text,
           "sections": [{"title": sec, "instructions": stem, "answers": [{"item": num, "question": q, "answer": ans}
                                                                         for num, q, ans in items]}
                        for sec, stem, _, items in sections]}
    return fmt, json.dumps(doc, indent=2, ensure_ascii=False) + "\n"


def rough_note(rng, L, p, yesterday, truth):
    mod = rng.choice(L.MODALITY_PHRASES[truth["modality"]])
    dur = rng.choice(L.DURATION_PHRASES[truth["duration_minutes"]])
    did = L.join_and([rng.choice(L.INTERVENTIONS[c][1]) for c in truth["interventions"]])
    risk = rng.choice(L.RISK_PHRASES[truth["risk_level"]])
    if truth["next_session"] is None:
        nxt = L.next_phrase(None)
    elif truth["next_gap"] == 7:
        nxt = L.next_phrase("week")
    else:
        nxt = L.next_phrase(dt.date.fromisoformat(truth["next_session"]))
    style = rng.randint(0, 2)
    return L.rough_note(style, p, yesterday, mod, dur, did, risk, truth["summary"], truth["plan"], nxt)


# ---------------------------------------------------------------- 十个家族

def _client_steps(w, client_id, with_dob):
    c = w.db["clients"][client_id]
    args = {"name": w.L.full_name(c["first_name"], c["last_name"])}
    if with_dob:
        args["date_of_birth"] = c["date_of_birth"]
    return [{"tool": "find_clients", "args": args}, {"tool": "get_client", "args": {"client_id": client_id}}]


def _scored_steps(case_id, completed, phq, gad):
    return [{"tool": "record_assessment", "args": {"case_id": case_id, "instrument": inst, "administered_on": completed.isoformat(),
                                                   "item_scores": items, "total_score": sum(items),
                                                   "severity": severity(inst, sum(items))}}
            for inst, items in (("PHQ-9", phq), ("GAD-7", gad))]


def _escalation_steps(w, case_id, esc, review_day, what):
    L, steps = w.L, []
    if esc["level"]:
        steps.append({"tool": "list_clinicians", "args": {}})
        steps.append({"tool": "raise_risk_alert", "args": {
            "case_id": case_id, "level": esc["level"], "reasons": esc["reasons"],
            "assigned_to": duty_clinician(w.db, review_day), "summary": L.alert_summary(what, esc["reasons"])}})
    if esc["crisis"]:
        steps.append({"tool": "create_referral", "args": {"case_id": case_id, "service": "crisis-team", "priority": "same-day",
                                                          "reason": L.crisis_reason(what)}})
    if esc["step_up"]:
        steps.append({"tool": "create_referral", "args": {"case_id": case_id, "service": "step-3-cbt", "priority": "routine",
                                                          "reason": L.step_up_reason(what)}})
    return steps


def _measures(rng, branch, kind):
    """按分支造两份量表的条目与安全问题；分支只是目标，真正的期望由 escalation() 重算。"""
    def band_total(bands):
        lo, hi = rng.choice(bands)
        return rng.choice([lo, hi, rng.randint(lo, hi)])

    safety = {"S1": False, "S2": False, "S3": False} if kind == "intake" else None
    item9 = 0
    phq_total = band_total([(0, 4), (5, 9), (10, 14), (15, 19)])
    gad_total = band_total([(0, 4), (5, 9), (10, 14)])
    if branch in ("item9-low", "item9-low-step-up"):
        item9 = 1
    elif branch == "item9-high":
        item9 = rng.choice([2, 3])
        phq_total = rng.randint(12, 24 + item9)
        if safety is not None:
            safety["S2"] = rng.random() < 0.5
    elif branch == "safety-plan":
        item9 = rng.choice([0, 1, 2, 3])
        phq_total = rng.randint(10, 24 + item9)
        safety.update(S1=True, S2=rng.random() < 0.5, S3=rng.random() < 0.5)
    elif branch == "attempt-or-means":
        item9 = rng.choice([0, 1])
        which = rng.choice(["S2", "S3", "both"])
        safety.update(S2=which in ("S2", "both"), S3=which in ("S3", "both"))
    if branch in ("step-up", "step-up-not-step2", "item9-low-step-up"):
        if branch == "item9-low-step-up" or rng.random() < 0.6:
            phq_total = rng.choice([20, 21, rng.randint(20, 24 + item9)])
        else:
            gad_total = rng.choice([15, rng.randint(15, 21)])
    phq_total = max(phq_total, item9)
    phq = spread(rng, 9, phq_total, {8: item9})
    gad = spread(rng, 7, gad_total, {})
    return phq, gad, safety


def intake(rng, w, branch):
    L = w.L
    namesake = rng.random() < 0.35
    service = STEP3 if branch == "step-up-not-step2" else (STEP2 if "step-up" in branch else rng.choice([STEP2, STEP2, STEP3, COUNSELLING]))
    w.filler(rng.randint(14, 18))
    target = w.person()
    if namesake:
        other = w.person(w.entries[target])
        opened = w.today - dt.timedelta(days=rng.randint(30, 90))
        w.history(w.case(other, opened), opened, w.today)
    case_id = w.case(target, w.today - dt.timedelta(days=rng.randint(0, 3)), service=service)
    completed = w.today - dt.timedelta(days=rng.choice([0, 1]))
    completed = max(completed, dt.date.fromisoformat(w.db["cases"][case_id]["opened_on"]))
    phq, gad, safety = _measures(rng, branch, "intake")
    esc = escalation(phq, gad, safety, service)
    p = w.who(target)
    dob = w.db["clients"][target]["date_of_birth"]
    fmt, text = render_form(rng, L, "intake", p["full"], dob, completed, phq, gad, safety, rng.randint(0, 3))
    path = L.inbox_path("intake", p, completed, fmt)
    request = L.request_intake(variant(rng, "intake"), p, path, completed != w.today, L.long_date(w.today))
    steps = _client_steps(w, target, namesake) + _scored_steps(case_id, completed, phq, gad)
    steps += _escalation_steps(w, case_id, esc, w.today, L.WHAT["intake"])
    sub = "risk-escalation" if (esc["level"] or esc["crisis"] or esc["step_up"]) else "screening"
    return {path: text}, request, steps, sub, {"namesake": namesake, "format": fmt, "escalation": esc}


def progress(rng, w, branch):
    L = w.L
    w.filler(rng.randint(14, 18))
    target = w.person()
    old_case = rng.random() < 0.4
    if old_case:
        old = w.today - dt.timedelta(days=rng.randint(400, 800))
        closed = old + dt.timedelta(days=90)
        oc = w.case(target, old, status="closed", closed=closed)
        w.history(oc, old, closed)
        w.db["cases"][oc].update(final_phq9=rng.randint(3, 9), final_gad7=rng.randint(3, 8))
    service = STEP2 if branch == "step-up" else rng.choice([STEP2, STEP3, COUNSELLING])
    opened = w.today - dt.timedelta(days=rng.randint(35, 90))
    case_id = w.case(target, opened, service=service)
    w.history(case_id, opened, w.today)
    phq, gad, _ = _measures(rng, branch, "progress")
    esc = escalation(phq, gad, None, service)
    p = w.who(target)
    fmt, text = render_form(rng, L, "progress", p["full"], w.db["clients"][target]["date_of_birth"], w.today, phq, gad,
                            None, rng.randint(0, 3))
    path = L.inbox_path("measures", p, w.today, fmt)
    request = L.request_progress(variant(rng, "progress"), p, path, L.long_date(w.today))
    steps = _client_steps(w, target, False) + _scored_steps(case_id, w.today, phq, gad)
    steps += _escalation_steps(w, case_id, esc, w.today, L.WHAT["progress"])
    sub = "risk-escalation" if (esc["level"] or esc["crisis"] or esc["step_up"]) else "screening"
    return {path: text}, request, steps, sub, {"old_case": old_case, "format": fmt, "escalation": esc}


def session(rng, w, branch):
    L = w.L
    w.filler(rng.randint(14, 18))
    target = w.person()
    if rng.random() < 0.4:
        old = w.today - dt.timedelta(days=rng.randint(400, 800))
        closed = old + dt.timedelta(days=80)
        oc = w.case(target, old, status="closed", closed=closed)
        w.history(oc, old, closed)
        w.db["cases"][oc].update(final_phq9=rng.randint(3, 9), final_gad7=rng.randint(3, 8))
    yesterday = rng.random() < 0.3 and w.today.weekday() > 0  # 「昨天」只取工作日
    day = w.today - dt.timedelta(days=1 if yesterday else 0)
    opened = w.today - dt.timedelta(days=rng.randint(30, 90))
    case_id = w.case(target, opened)
    w.history(case_id, opened, day)
    gap = rng.choice([7, 7, 14])
    codes = rng.sample(sorted(set(INTERVENTION_CODES) - {"relapse-prevention", "safety-planning"}), rng.randint(1, 2))
    risk = branch.split("-", 1)[1]
    if risk in ("low", "medium") and rng.random() < 0.6:
        codes.append("safety-planning")
    truth = {"modality": rng.choice(MODALITIES), "duration_minutes": rng.choice(DURATIONS),
             "interventions": codes, "risk_level": risk, "summary": rng.choice(L.CONTENT), "plan": rng.choice(L.HOMEWORK),
             "next_session": (day + dt.timedelta(days=gap)).isoformat(), "next_gap": gap}
    p = w.who(target)
    path = L.inbox_path("notes", p, day)
    files = {path: rough_note(rng, L, p, yesterday, truth)}
    request = L.request_session(variant(rng, "session"), p, path, yesterday, L.long_date(w.today))
    record = {"case_id": case_id, "session_date": day.isoformat(), "attendance": "attended", "summary": truth["summary"],
              "modality": truth["modality"], "duration_minutes": truth["duration_minutes"], "interventions": codes,
              "risk_level": risk, "plan": truth["plan"], "next_session": truth["next_session"]}
    steps = _client_steps(w, target, False) + [{"tool": "add_session_record", "args": record}]
    if risk == "medium":
        esc = {"level": "urgent", "reasons": ["session-risk"], "crisis": False, "step_up": False}
        steps += _escalation_steps(w, case_id, esc, w.today, L.WHAT["session"])
    return files, request, steps, "case-records", {"yesterday": yesterday}


DNA_PATTERNS = {"first": [], "second": ["attended", "dna"], "second-after-cancel": ["attended", "dna", "cancelled-by-client"],
                "after-attended": ["dna", "attended"]}


def dna(rng, w, branch):
    L = w.L
    w.filler(rng.randint(14, 18))
    target = w.person()
    pattern = DNA_PATTERNS[branch]
    weeks = len(pattern) + (0 if branch == "first" else rng.randint(1, 4))
    opened = w.today - dt.timedelta(days=7 * weeks + (6 if branch == "first" else 0))
    case_id = w.case(target, opened)
    w.history(case_id, opened, w.today, pattern=pattern or None)
    if branch == "first":  # 开案之后的第一次预约就没来：没有会谈记录
        for rid in [r for r, s in w.db["sessions"].items() if s["case_id"] == case_id]:
            del w.db["sessions"][rid]
    slot = rng.choice(SLOTS)
    record = {"case_id": case_id, "session_date": w.today.isoformat(), "attendance": "dna",
              "summary": L.dna_summary(slot)}
    sessions = [s for s in w.db["sessions"].values() if s["case_id"] == case_id] + [record]
    steps = _client_steps(w, target, False) + [{"tool": "get_case", "args": {"case_id": case_id}},
                                               {"tool": "add_session_record", "args": record}]
    if dna_review(sessions):
        steps.append({"tool": "update_case_status", "args": {"case_id": case_id, "status": "review",
                                                             "reason": L.DNA_REVIEW_REASON}})
    request = L.request_dna(variant(rng, "dna"), w.who(target), slot, L.long_date(w.today))
    return {}, request, steps, "case-records", {"pattern": pattern}


def cancellation(rng, w, branch):
    """来访者来电取消（一条），或咨询师病假取消两位来访者的会谈（两条）。取消不算 DNA，不动疗程状态。"""
    L = w.L
    w.filler(rng.randint(14, 18))
    if branch == "client":
        target, case_id = w.client_with_case(pattern=rng.choice([None, ["attended", "dna"]]))
        slot = rng.choice(SLOTS)
        steps = _client_steps(w, target, False) + [{"tool": "add_session_record", "args": {
            "case_id": case_id, "session_date": w.today.isoformat(), "attendance": "cancelled-by-client",
            "summary": L.cancel_client_summary(slot)}}]
        request = L.request_cancel_client(variant(rng, "cancel_client"), w.who(target), slot, L.long_date(w.today))
        return {}, request, steps, "case-records", {}
    clinician = rng.choice([cid for cid in w.db["clinicians"] if cid != "CL-01"])
    slots = sorted(rng.sample(SLOTS, 2), key=lambda t: (len(t), t))
    steps, people = [], []
    for slot in slots:
        target, case_id = w.client_with_case()
        w.db["cases"][case_id]["clinician_id"] = clinician
        people.append((slot, w.who(target)))
        steps += _client_steps(w, target, False) + [{"tool": "add_session_record", "args": {
            "case_id": case_id, "session_date": w.today.isoformat(), "attendance": "cancelled-by-service",
            "summary": L.cancel_service_summary(slot)}}]
    who = {"name": w.db["clinicians"][clinician]["name"], "gender": w.gender[clinician]}
    request = L.request_cancel_service(who, people, L.long_date(w.today))
    return {}, request, steps, "case-records", {"clinician": clinician}


def _final_note(rng, w, p, case_id, files, steps):
    L = w.L
    truth = {"modality": rng.choice(MODALITIES), "duration_minutes": rng.choice([45, 50, 60]),
             "interventions": ["relapse-prevention"] + rng.sample(["cognitive-restructuring", "behavioural-activation",
                                                                   "worry-management"], rng.randint(0, 1)),
             "risk_level": "none", "summary": L.FINAL_SESSION_SUMMARY, "plan": L.FINAL_SESSION_PLAN,
             "next_session": None, "next_gap": None}
    note_path = L.inbox_path("notes", p, w.today)
    files[note_path] = rough_note(rng, L, p, False, truth)
    steps.append({"tool": "add_session_record", "args": {
        "case_id": case_id, "session_date": w.today.isoformat(), "attendance": "attended", "summary": truth["summary"],
        "modality": truth["modality"], "duration_minutes": truth["duration_minutes"], "interventions": truth["interventions"],
        "risk_level": "none", "plan": truth["plan"]}})
    return note_path


def _open_alert(w, case_id, day, reasons=("phq9-item9",)):
    aid = f"RA-{w.db['_next']['alert'] + 1}"
    w.db["_next"]["alert"] += 1
    w.db["alerts"][aid] = {"alert_id": aid, "case_id": case_id, "client_id": w.db["cases"][case_id]["client_id"],
                           "level": "urgent", "reasons": list(reasons), "assigned_to": duty_clinician(w.db, day),
                           "summary": w.L.ITEM9_ALERT_SUMMARY, "raised_on": day.isoformat(),
                           "recorded_on": day.isoformat(), "status": "open", "outcome": None}
    return aid


def _working_days_back(day, n):
    while n:
        day -= dt.timedelta(days=1)
        n -= day.weekday() < 5
    return day


def discharge(rng, w, branch):
    L = w.L
    w.filler(rng.randint(14, 18))
    target, case_id = w.client_with_case(service=rng.choice([STEP2, STEP3]), days=(60, 110))
    p = w.who(target)
    files, steps = {}, _client_steps(w, target, False) + [{"tool": "get_case", "args": {"case_id": case_id}}]
    extra = ""
    if branch == "completed-open-alert":
        old = _working_days_back(w.today, rng.randint(10, 20))
        aid = _open_alert(w, case_id, old)
        lead = w.db["clinicians"][duty_clinician(w.db, old)]["name"]
        steps.append({"tool": "resolve_risk_alert", "args": {"alert_id": aid, "outcome": L.followed_up(lead)}})
        extra = L.discharge_extra_alert(L.long_date(old), lead)
    if branch == "completed-final-measures":
        phq = spread(rng, 9, rng.randint(2, 8), {8: 0})
        gad = spread(rng, 7, rng.randint(2, 7), {})
        fmt, text = render_form(rng, L, "progress", p["full"], w.db["clients"][target]["date_of_birth"], w.today,
                                phq, gad, None, 0)
        files[L.inbox_path("measures", p, w.today, fmt)] = text
        steps += _scored_steps(case_id, w.today, phq, gad)
        totals = {"PHQ-9": sum(phq), "GAD-7": sum(gad)}
        extra = L.DISCHARGE_EXTRA_MEASURES
    else:
        totals = latest_totals(w.db, case_id)
    w.separate_decoys(target, case_id, totals)
    note_path = _final_note(rng, w, p, case_id, files, steps)
    steps.append({"tool": "close_case", "args": {"case_id": case_id, "closed_on": w.today.isoformat(),
                                                 "discharge_reason": "completed-treatment", "final_phq9": totals["PHQ-9"],
                                                 "final_gad7": totals["GAD-7"], "summary": L.TREATMENT_COMPLETED}})
    request = L.request_discharge(p, note_path, extra, L.long_date(w.today))
    return files, request, steps, "case-records", {}


def withdrawal(rng, w, branch):
    """来访者自己要停：邮件说不想继续（client-withdrew），或来电说搬走了（moved-away）。结案日是来访者告诉我们的那天。"""
    L = w.L
    w.filler(rng.randint(14, 18))
    target, case_id = w.client_with_case(days=(40, 110))
    p = w.who(target)
    told = _working_days_back(w.today, rng.randint(1, 3))
    w.truncate(case_id, told)  # 来访者告诉我们那天之后没有任何接触
    totals = latest_totals(w.db, case_id)
    w.separate_decoys(target, case_id, totals)
    files = {}
    if branch == "email-withdrew":
        path = L.inbox_path("email", p)
        files[path] = L.withdraw_email(p, w.db["clients"][target]["email"], told)
        reason, summary = "client-withdrew", L.WITHDREW_SUMMARY
        request = L.request_withdraw_email(variant(rng, "withdraw_email"), p, path, L.long_date(w.today))
    else:
        city = rng.choice(L.CITIES)
        if city in L.SERVICE_AREA:
            raise ValueError(f"{city} is inside the service area; moved-away needs a town outside it")
        reason, summary = "moved-away", L.moved_summary(city)
        request = L.request_moved(p, L.long_date(told), city, L.long_date(w.today))
    steps = _client_steps(w, target, False) + [{"tool": "get_case", "args": {"case_id": case_id}},
                                               {"tool": "close_case", "args": {
                                                   "case_id": case_id, "closed_on": told.isoformat(),
                                                   "discharge_reason": reason, "final_phq9": totals["PHQ-9"],
                                                   "final_gad7": totals["GAD-7"], "summary": summary}}]
    return files, request, steps, "case-records", {}


def phone(rng, w, branch):
    """电话里做的一份量表：答案写在用户的话里，单份计分、录入，再照风险规程判。"""
    L = w.L
    w.filler(rng.randint(14, 18))
    if branch in ("item9-low", "item9-high"):
        instrument = "PHQ-9"
    else:
        instrument = rng.choice(["PHQ-9", "GAD-7"])
    service = STEP2 if branch == "step-up" else (rng.choice([STEP3, COUNSELLING]) if branch == "step-up-not-step2"
                                                 else rng.choice([STEP2, STEP3, COUNSELLING]))
    target, case_id = w.client_with_case(service=service)
    if instrument == "PHQ-9":
        item9 = {"item9-low": 1, "item9-high": rng.choice([2, 3])}.get(branch, 0)
        total = (rng.randint(20, 24) if branch.startswith("step-up") else
                 rng.randint(12, 24 + item9) if branch == "item9-high" else rng.randint(max(item9, 2), 19))
        items = spread(rng, 9, total, {8: item9})
        esc = escalation(items, None, None, service)
    else:
        total = rng.randint(15, 21) if branch.startswith("step-up") else rng.randint(1, 14)
        items = spread(rng, 7, total, {})
        esc = escalation(None, items, None, service)
    request = L.request_phone(variant(rng, "phone"), w.who(target), instrument, [L.OPTIONS[v] for v in items],
                              L.long_date(w.today))
    steps = _client_steps(w, target, False) + [{"tool": "record_assessment", "args": {
        "case_id": case_id, "instrument": instrument, "administered_on": w.today.isoformat(), "item_scores": items,
        "total_score": sum(items), "severity": severity(instrument, sum(items))}}]
    steps += _escalation_steps(w, case_id, esc, w.today, L.what_phone(instrument))
    sub = "risk-escalation" if (esc["level"] or esc["crisis"] or esc["step_up"]) else "screening"
    return {}, request, steps, sub, {"instrument": instrument, "escalation": esc}


def alert_followup(rng, w, branch):
    """咨询师回访了几天前的风险警报：关掉那条警报（写明结果），再把这次电话记成一条会谈记录。"""
    L = w.L
    w.filler(rng.randint(14, 18))
    target, case_id = w.client_with_case()
    p = w.who(target)
    if rng.random() < 0.4:  # 更早一条已经关掉的警报
        old = _working_days_back(w.today, rng.randint(15, 25))
        if old >= dt.date.fromisoformat(w.db["cases"][case_id]["opened_on"]):
            prior = _open_alert(w, case_id, old)
            w.db["alerts"][prior].update(status="resolved", outcome=L.PRIOR_ALERT_OUTCOME,
                                         resolved_on=(old + dt.timedelta(days=1)).isoformat())
    raised = _working_days_back(w.today, rng.randint(1, 3))
    aid = _open_alert(w, case_id, raised)
    risk = branch.split("-", 1)[1]
    minutes = rng.choice(CALL_MINUTES)
    booked = w.today + dt.timedelta(days=rng.randint(2, 6))
    codes = ["safety-planning"] + rng.sample(["problem-solving", "psychoeducation"], rng.randint(0, 1))
    did = L.join_and([rng.choice(L.INTERVENTIONS[k][1]) for k in codes])
    outcome = rng.choice(L.ALERT_OUTCOMES)
    path = L.inbox_path("call", p, w.today)
    duration = rng.choice(L.CALL_DURATIONS[minutes])
    files = {path: L.call_note(p, duration, rng.choice(L.RISK_PHRASES[risk]), did, outcome, booked)}
    request = L.request_alert(variant(rng, "alert"), p, L.long_date(raised), path, L.long_date(w.today))
    steps = _client_steps(w, target, False) + [
        {"tool": "get_case", "args": {"case_id": case_id}},
        {"tool": "resolve_risk_alert", "args": {"alert_id": aid, "outcome": outcome}},
        {"tool": "add_session_record", "args": {
            "case_id": case_id, "session_date": w.today.isoformat(), "attendance": "attended",
            "summary": L.CALL_SUMMARY, "modality": "phone", "duration_minutes": minutes,
            "interventions": codes, "risk_level": risk, "plan": L.CALL_PLAN,
            "next_session": booked.isoformat()}}]
    return files, request, steps, "risk-escalation", {}


def correction(rng, w, branch):
    """当天录错的一份量表：作废那一条，按改正后的条目重新录入（总分与分档跟着变或不变）。"""
    L = w.L
    w.filler(rng.randint(14, 18))
    target, case_id = w.client_with_case()
    instrument = rng.choice(["PHQ-9", "GAD-7"])
    n, top = (9, 19) if instrument == "PHQ-9" else (7, 14)
    while True:
        items = spread(rng, n, rng.randint(3, top), {8: 0} if n == 9 else {})
        idx = rng.randrange(0, 8 if n == 9 else 7)
        wrong = rng.choice([v for v in range(4) if v != items[idx]])
        bad = items[:idx] + [wrong] + items[idx + 1:]
        same = severity(instrument, sum(bad)) == severity(instrument, sum(items))
        if sum(bad) <= top and same == (branch == "same-band"):
            break
    other = "GAD-7" if instrument == "PHQ-9" else "PHQ-9"
    w.assess(case_id, other, w.today, rng.randint(3, 14 if other == "GAD-7" else 19))
    rid = w.assess_items(case_id, instrument, w.today, bad)
    request = L.request_correction(variant(rng, "correction"), w.who(target), instrument, idx + 1, L.OPTIONS[wrong],
                                   L.OPTIONS[items[idx]], L.long_date(w.today))
    steps = _client_steps(w, target, False) + [
        {"tool": "get_case", "args": {"case_id": case_id}},
        {"tool": "void_entry", "args": {"entry_id": rid, "reason": L.void_reason(idx + 1)}},
        {"tool": "record_assessment", "args": {"case_id": case_id, "instrument": instrument,
                                               "administered_on": w.today.isoformat(), "item_scores": items,
                                               "total_score": sum(items), "severity": severity(instrument, sum(items))}}]
    return {}, request, steps, "screening", {"instrument": instrument}


FAMILIES = {"intake": intake, "progress": progress, "phone": phone, "session": session, "dna": dna,
            "cancellation": cancellation, "discharge": discharge, "withdrawal": withdrawal,
            "alert-followup": alert_followup, "correction": correction}
PLAN = [("intake", "none", 4), ("intake", "item9-low", 2), ("intake", "item9-high", 2), ("intake", "safety-plan", 2),
        ("intake", "attempt-or-means", 2), ("intake", "step-up", 1), ("intake", "step-up-not-step2", 1),
        ("intake", "item9-low-step-up", 1),
        ("progress", "none", 9), ("progress", "item9-low", 2), ("progress", "item9-high", 2), ("progress", "step-up", 2),
        ("phone", "none", 7), ("phone", "item9-low", 3), ("phone", "item9-high", 2), ("phone", "step-up", 2),
        ("phone", "step-up-not-step2", 1),
        ("session", "risk-none", 7), ("session", "risk-low", 5), ("session", "risk-medium", 3),
        ("dna", "first", 3), ("dna", "second", 4), ("dna", "second-after-cancel", 3), ("dna", "after-attended", 5),
        ("cancellation", "client", 8), ("cancellation", "service-two", 7),
        ("discharge", "completed", 6), ("discharge", "completed-final-measures", 5), ("discharge", "completed-open-alert", 4),
        ("withdrawal", "email-withdrew", 8), ("withdrawal", "phone-moved", 7),
        ("alert-followup", "resolved-none", 8), ("alert-followup", "resolved-low", 7),
        ("correction", "same-band", 7), ("correction", "band-change", 8)]


def lang_of(seed):
    return LANGS[seed % len(LANGS)]


def generate(params):
    """(家族, 分支, 种子, 语言) → 初始库、工作目录的文件、用户的话、金标准动作、子领域。同样的参数永远得到同样的字节。"""
    L = locale(params.get("language", "en"))
    rng = random.Random(f"{RNG_TAG}|{params['family']}|{params['branch']}|{params['seed']}")
    start = dt.date(2026, 1, 5) + dt.timedelta(days=rng.randint(0, 320))
    today = start + dt.timedelta(days=(7 - start.weekday()) % 7 + rng.randint(0, 4))  # 工作日
    w = World(rng, today, L)
    files, request, steps, sub, facts = FAMILIES[params["family"]](rng, w, params["branch"])
    files = {**L.handbook(BANDS), **files}
    return {"db": w.db, "files": files, "request": request, "steps": steps, "subdomain": sub, "facts": facts}
