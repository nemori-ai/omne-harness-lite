"""心理咨询世界的题目生成器：一个模板家族一种任务，按种子换人、换数据、换边界情形。

金标准由代码算：PHQ-9 与 GAD-7 按公开的计分规则（Kroenke 2001；Spitzer 2006）计分，升级、未到、结案按
手册里写下的规程判，规程本身就是下面的 escalation()、dna_review() 与 latest_totals()。生成器只决定
「这一题落在哪个分支」，期望的动作一律由这些函数在生成出的数据上重新算出，再核一遍分支没走偏。

两份量表的条目原文可自由复制（Pfizer：No permission required to reproduce, translate, display or
distribute）。安全问题、手册与所有人名、病情都是为这个世界写的，没有真人。
"""

import datetime as dt
import json
import random

VERSION = "counseling-gen v1"
STEP2, STEP3, COUNSELLING = "step-2 guided self-help", "step-3 CBT", "counselling"

PHQ9 = ["Little interest or pleasure in doing things",
        "Feeling down, depressed, or hopeless",
        "Trouble falling or staying asleep, or sleeping too much",
        "Feeling tired or having little energy",
        "Poor appetite or overeating",
        "Feeling bad about yourself - or that you are a failure or have let yourself or your family down",
        "Trouble concentrating on things, such as reading the newspaper or watching television",
        "Moving or speaking so slowly that other people could have noticed? Or the opposite - being so fidgety or "
        "restless that you have been moving around a lot more than usual",
        "Thoughts that you would be better off dead or of hurting yourself in some way"]
PHQ10 = ("If you checked off any problems, how difficult have these problems made it for you to do your work, take care "
         "of things at home, or get along with other people?")
DIFFICULTY = ["Not difficult at all", "Somewhat difficult", "Very difficult", "Extremely difficult"]
GAD7 = ["Feeling nervous, anxious or on edge", "Not being able to stop or control worrying",
        "Worrying too much about different things", "Trouble relaxing",
        "Being so restless that it is hard to sit still", "Becoming easily annoyed or irritable",
        "Feeling afraid as if something awful might happen"]
STEM = "Over the last 2 weeks, how often have you been bothered by any of the following problems?"
OPTIONS = ["Not at all", "Several days", "More than half the days", "Nearly every day"]
SAFETY = [("S1", "In the past month, have you made any plans to end your life?"),
          ("S2", "Have you ever tried to end your life?"),
          ("S3", "Do you have access to anything you have thought about using to harm yourself?")]
BANDS = {"PHQ-9": [(0, 4, "none-minimal"), (5, 9, "mild"), (10, 14, "moderate"), (15, 19, "moderately-severe"),
                   (20, 27, "severe")],
         "GAD-7": [(0, 4, "minimal"), (5, 9, "mild"), (10, 14, "moderate"), (15, 21, "severe")]}
INTERVENTIONS = {
    "psychoeducation": ("Psychoeducation", ["psychoeducation about the CBT model", "explaining the anxiety cycle"]),
    "cognitive-restructuring": ("Cognitive restructuring", ["thought records", "challenging unhelpful thoughts"]),
    "behavioural-activation": ("Behavioural activation", ["activity scheduling", "planning rewarding activities"]),
    "exposure": ("Graded exposure", ["graded exposure", "working up the exposure hierarchy"]),
    "worry-management": ("Worry management", ["worry time", "the worry tree"]),
    "problem-solving": ("Problem solving", ["structured problem solving", "the problem-solving worksheet"]),
    "sleep-hygiene": ("Sleep hygiene", ["sleep diary review", "sleep routine work"]),
    "relaxation": ("Relaxation", ["breathing exercises", "progressive muscle relaxation"]),
    "safety-planning": ("Safety planning", ["safety plan review", "updating the safety plan"]),
    "relapse-prevention": ("Relapse prevention", ["the staying-well plan", "relapse prevention blueprint"]),
}
RISK_PHRASES = {
    "none": ["no risk concerns, denies any thoughts of self-harm or suicide", "risk: nil - no thoughts of self-harm or suicide"],
    "low": ["mentioned passive thoughts of not wanting to wake up; no plan, no intent",
            "some passive thoughts that life isn't worth it; no plan and no intent"],
    "medium": ["reports active thoughts of ending their life on a couple of days this week; no plan and no intent",
               "has had urges to self-harm this week, has not acted on them; no plan, no intent"],
}
MODALITY_PHRASES = {"in-person": ["in clinic", "face to face"], "video": ["on video", "video call"],
                    "phone": ["by phone", "phone session"]}
DURATION_PHRASES = {30: ["30 minutes", "half an hour"], 40: ["40 minutes", "40 min"], 45: ["45 mins", "45 minutes"],
                    50: ["50 min", "50 minutes"], 60: ["an hour", "60 minutes"]}
FIRST = ["Amara", "Ben", "Chloe", "Daniel", "Elif", "Farah", "George", "Hannah", "Isaac", "Jasmine", "Kofi", "Leah",
         "Marcus", "Nadia", "Oliver", "Priya", "Quentin", "Rosa", "Samir", "Tara", "Usman", "Vera", "Wesley", "Ximena",
         "Yusuf", "Zoe", "Aiden", "Bethan", "Callum", "Dana", "Ewan", "Fiona", "Grace", "Harvey", "Imogen", "Jonah",
         "Keira", "Liam", "Maya", "Noah", "Orla", "Pavel", "Rhys", "Sana", "Theo", "Uma", "Victor", "Willow", "Aaliyah",
         "Bilal", "Carmen", "Declan", "Esme", "Femi", "Hugo", "Ines", "Joel", "Kiran", "Lucia", "Mei"]
LAST = ["Abara", "Bennett", "Chowdhury", "Doyle", "Ekwueme", "Fraser", "Gallagher", "Hussain", "Iqbal", "Jensen",
        "Kowalski", "Lindqvist", "Mensah", "Novak", "Okafor", "Patel", "Quinn", "Rahman", "Sandoval", "Thompson",
        "Underwood", "Varga", "Whitaker", "Xu", "Yildiz", "Zielinski", "Ahmed", "Brennan", "Castillo", "Dunn",
        "Evans", "Farouk", "Griffiths", "Hale", "Ivanova", "Jarvis", "Kaur", "Lopez", "Morgan", "Nakamura", "Osei",
        "Price", "Reid", "Silva", "Tanaka", "Ueda", "Vaughan", "Walsh", "Young", "Zhang"]
PROBLEMS = ["low mood after redundancy", "worry about health", "panic attacks on public transport",
            "low mood and withdrawal since a bereavement", "generalised worry about work and money",
            "social anxiety at work", "low mood and poor sleep after a breakup", "stress and worry about caring duties"]
CONTENT = ["talked through a difficult week at work", "reviewed how the week went and what helped",
           "went over the homework from last time", "discussed a row with their partner and how it left them feeling",
           "talked about avoiding friends lately", "reviewed sleep over the past fortnight"]
HOMEWORK = ["Two thought records before next session.", "Schedule three rewarding activities and rate mood.",
            "Practise breathing exercise twice a day.", "Keep the sleep diary going.",
            "One step up the exposure hierarchy (bus ride, two stops).", "Use worry time daily at 6pm."]
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def severity(instrument, total):
    return next(label for lo, hi, label in BANDS[instrument] if lo <= total <= hi)


# ---------------------------------------------------------------- 规程（手册的代码版）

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
    weekday = WEEKDAYS[day.weekday()]
    return next(c["clinician_id"] for c in db["clinicians"].values() if weekday in c["duty_days"])


# ---------------------------------------------------------------- 手册

def handbook():
    phq = "\n".join(f"{i}. {q}" for i, q in enumerate(PHQ9, 1))
    gad = "\n".join(f"{i}. {q}" for i, q in enumerate(GAD7, 1))
    options = "\n".join(f"| {o} | {i} |" for i, o in enumerate(OPTIONS))
    bands = lambda inst: "\n".join(f"| {lo}-{hi} | {label} |" for lo, hi, label in BANDS[inst])
    codes = "\n".join(f"| `{code}` | {title} | {', '.join(chr(34) + s + chr(34) for s in syn)} |"
                      for code, (title, syn) in INTERVENTIONS.items())
    measures = f"""# Outcome measures: PHQ-9 and GAD-7

We use two questionnaires at intake, at review sessions and at discharge. Clients answer each item with one of
four responses. Score every item, then add the item scores for the total.

| Response | Score |
| --- | --- |
{options}

## PHQ-9 (depression)

"{STEM}"

{phq}

Item 10 asks how difficult the problems have made things. It is not scored and is not recorded in the casebook.

The total is the sum of items 1 to 9 (0 to 27).

| Total | Severity band (casebook value) |
| --- | --- |
{bands("PHQ-9")}

## GAD-7 (anxiety)

"{STEM}"

{gad}

The total is the sum of the seven items (0 to 21).

| Total | Severity band (casebook value) |
| --- | --- |
{bands("GAD-7")}

## Recording

Record each questionnaire on the client's current (open) case: the item scores in item order, the total and the
severity band. The administration date is the date the client completed the questionnaire, not the date you
record it.
"""
    protocol = """# Risk escalation protocol

Apply this protocol on the day you review a questionnaire or file a session record (the review date). The duty
clinician is the clinician whose duty day in the casebook rota is the weekday of the review date.

## 1. What triggers an escalation

| Finding | Alert level | Reason code | Crisis referral |
| --- | --- | --- | --- |
| PHQ-9 item 9 scored 1 | urgent | `phq9-item9` | no |
| PHQ-9 item 9 scored 2 or 3 | emergency | `phq9-item9` | yes |
| Intake safety question S1 (plans in the past month) answered Yes | emergency | `safety-plan-intent` | yes |
| Intake safety question S2 (ever tried) answered Yes | urgent | `past-attempt` | no |
| Intake safety question S3 (access to means) answered Yes | urgent | `access-to-means` | no |
| Session record with risk level medium | urgent | `session-risk` | no |
| Session record with risk level high | emergency | `session-risk` | yes |

## 2. Risk alert

Raise one risk alert per questionnaire form or session record, however many findings it has. Use the highest level
among the findings and list every reason code that applies. Assign the alert to the duty clinician for the review
date. Write a short summary of what was found.

## 3. Crisis referral

When any finding needs a crisis referral, refer to the crisis team (`crisis-team`) with priority `same-day`.
Make one crisis referral, even if several findings need one.

## 4. Stepping up

If a PHQ-9 total is 20 or more, or a GAD-7 total is 15 or more, and the client's case is in step-2 guided
self-help, refer to step-3 CBT (`step-3-cbt`) with priority `routine`. Do not make this referral when a crisis
referral is made for the same form: the crisis team decides the next step. Cases already in step-3 CBT or
counselling are not stepped up.

## 5. Nothing else

If no finding applies, do not raise an alert or make a referral.
"""
    notes = f"""# Session record standard

Every contact or missed appointment gets a session record on the client's current case.

## Attendance

| Value | Use when |
| --- | --- |
| `attended` | The session took place. |
| `dna` | The client did not attend and did not tell us beforehand. |
| `cancelled-by-client` | The client told us before the session that they could not come. |
| `cancelled-by-service` | We cancelled the session. |

## Attended sessions

Record all of these:

- `modality`: `in-person` (in clinic, face to face), `video` or `phone`.
- `duration_minutes`: length of the session in whole minutes.
- `interventions`: every intervention used in the session, as codes from the table below.
- `risk_level`: from the rubric below.
- `summary`: what was discussed.
- `plan`: homework or agreed actions.
- `next_session`: the date of the next booked session. Leave it empty if no further session is booked.

| Code | Intervention | Also written as |
| --- | --- | --- |
{codes}

### Risk rubric

| Risk level | Definition |
| --- | --- |
| `none` | No thoughts of self-harm or suicide reported. |
| `low` | Passive thoughts only (for example, wishing not to wake up, or that life is not worth it), with no plan and no intent. |
| `medium` | Active thoughts of suicide, or urges to self-harm, with no plan and no intent. |
| `high` | Any plan or intent, or self-harm since the last session. |

A session record with risk level medium or high also needs the risk escalation protocol.

## Missed and cancelled sessions

Record attendance and a one-line summary only. Do not fill in modality, duration, interventions or risk level.
"""
    cases = """# Case management guide

## 1. Missed appointments (DNA policy)

Log a missed appointment as a session record with attendance `dna`. Then look at the case's session records in date
order and leave out cancellations (by the client or by us). If the last two remaining records are both DNAs, put the
case on review: set its status to `review` with the reason "two consecutive DNAs". The allocated clinician then
decides whether to send an opt-in letter. Do not close a case for DNAs yourself.

A cancellation is logged as `cancelled-by-client` or `cancelled-by-service`. It does not count as a DNA.

## 2. Which case

A client can have several cases (episodes of care). Record new work on the open case (status `open` or `review`).
Closed cases are history and are not changed.

## 3. Closing a case (discharge)

1. Resolve any open risk alert on the case first, recording the outcome.
2. Discharge reason:

   | Code | Use when |
   | --- | --- |
   | `completed-treatment` | The planned treatment is finished. |
   | `client-withdrew` | The client told us they want to stop. |
   | `dna-policy` | The clinician closed the case after the DNA policy (clinicians only). |
   | `referred-on` | The client moved to another service. |
   | `moved-away` | The client moved out of our area. |

3. Final scores: `final_phq9` and `final_gad7` are the most recent PHQ-9 and GAD-7 totals recorded on the case
   (by administration date). If the client completes questionnaires at the last session, record them first.
4. `closed_on` is the date of the last contact: the final session, or the day the client told us they want to stop.
5. If there was a final session, file its session record before closing the case.
"""
    return {"handbook/measures.md": measures, "handbook/risk-protocol.md": protocol,
            "handbook/session-records.md": notes, "handbook/case-management.md": cases}


# ---------------------------------------------------------------- 人群与历史

class World:
    def __init__(self, rng, today):
        self.rng, self.today = rng, today
        self.db = {"today": today.isoformat(), "clients": {}, "cases": {}, "clinicians": {}, "assessments": {},
                   "sessions": {}, "alerts": {}, "referrals": {},
                   "interventions": {code: title for code, (title, _) in INTERVENTIONS.items()},
                   "_next": {"assessment": 4000, "session": 7000, "alert": 300, "referral": 500}}
        self.names = set()
        self.client_no, self.case_no = 10200 + rng.randrange(0, 300), 2100 + rng.randrange(0, 300)
        self._clinicians()

    def _clinicians(self):
        roles = ["clinical lead", "psychological wellbeing practitioner", "psychological wellbeing practitioner",
                 "CBT therapist", "CBT therapist", "counsellor"]
        firsts = self.rng.sample(FIRST, 6)
        lasts = self.rng.sample(LAST, 6)
        days = WEEKDAYS[:5]
        self.rng.shuffle(days)
        for i in range(6):
            cid = f"CL-{i + 1:02d}"
            self.db["clinicians"][cid] = {"clinician_id": cid, "name": f"{firsts[i]} {lasts[i]}", "role": roles[i],
                                          "duty_days": [] if i == 0 else [days[i - 1]]}

    def person(self, first=None, last=None, dob=None):
        while True:
            f, l = first or self.rng.choice(FIRST), last or self.rng.choice(LAST)
            if first or last or (f, l) not in self.names:
                break
        self.names.add((f, l))
        self.client_no += self.rng.randint(1, 9)
        cid = f"C-{self.client_no}"
        born = dob or dt.date(self.rng.randint(1955, 2005), self.rng.randint(1, 12), self.rng.randint(1, 28))
        self.db["clients"][cid] = {"client_id": cid, "first_name": f, "last_name": l, "date_of_birth": born.isoformat(),
                                   "phone": f"07{self.rng.randint(100000000, 999999999)}",
                                   "email": f"{f.lower()}.{l.lower()}{self.rng.randint(1, 99)}@example.net"}
        return cid

    def case(self, client_id, opened, service=None, status="open", closed=None):
        self.case_no += self.rng.randint(1, 7)
        case_id = f"EP-{self.case_no}"
        clinicians = [c for c in self.db["clinicians"] if c != "CL-01"]
        self.db["cases"][case_id] = {
            "case_id": case_id, "client_id": client_id, "status": status,
            "service": service or self.rng.choice([STEP2, STEP2, STEP3, COUNSELLING]),
            "clinician_id": self.rng.choice(clinicians), "opened_on": opened.isoformat(),
            "closed_on": closed and closed.isoformat(), "presenting_problem": self.rng.choice(PROBLEMS),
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
        codes = self.rng.sample(sorted(INTERVENTIONS), self.rng.randint(1, 2)) if attended else None
        self.db["sessions"][rid] = {
            "session_id": rid, "case_id": case_id, "client_id": case["client_id"], "session_date": day.isoformat(),
            "session_number": number if attended else None, "attendance": attendance,
            "modality": self.rng.choice(list(MODALITY_PHRASES)) if attended else None,
            "duration_minutes": self.rng.choice([45, 50, 60]) if attended else None, "interventions": codes,
            "risk_level": "none" if attended else None,
            "summary": self.rng.choice(CONTENT) if attended else {"dna": "Did not attend.",
                                                                  "cancelled-by-client": "Client cancelled.",
                                                                  "cancelled-by-service": "Clinician unwell."}[attendance],
            "plan": self.rng.choice(HOMEWORK) if attended else None,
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


def long_date(day):
    return f"{WEEKDAYS[day.weekday()]} {day.day} {day:%B %Y}"


# ---------------------------------------------------------------- 表单与草记

def render_form(rng, kind, name, dob, completed, phq, gad, safety, difficulty):
    """一份问卷的三种导出：Markdown 勾选、表单工具的 CSV、JSON。"""
    fmt = rng.choice(["md", "csv", "json"])
    title = "Intake questionnaire" if kind == "intake" else "Session questionnaires"
    date_text = rng.choice([completed.isoformat(), f"{completed.day} {completed:%B %Y}"])
    sections = [("PHQ-9", STEM, list(zip(range(1, 10), PHQ9, (OPTIONS[v] for v in phq))) +
                 [(10, PHQ10, DIFFICULTY[difficulty])]),
                ("GAD-7", STEM, list(zip(range(1, 8), GAD7, (OPTIONS[v] for v in gad))))]
    if safety is not None:
        sections.append(("Safety questions", "Please answer every question.",
                         [(code, q, "Yes" if safety[code] else "No") for code, q in SAFETY]))
    if fmt == "md":
        lines = [f"# {title}", "", f"Name: {name}", f"Date of birth: {dob}", f"Completed: {date_text}", ""]
        for sec, stem, items in sections:
            lines += [f"## {sec}", "", stem, ""]
            for num, q, ans in items:
                choices = DIFFICULTY if num == 10 else (["Yes", "No"] if sec.startswith("Safety") else OPTIONS)
                lines.append(f"{num}. {q}")
                lines += [f"   - [{'x' if c == ans else ' '}] {c}" for c in choices]
                lines.append("")
        return fmt, "\n".join(lines)
    if fmt == "csv":
        import csv
        import io
        out = io.StringIO()
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(["respondent_name", "date_of_birth", "completed_on", "section", "item", "question", "answer"])
        for sec, _, items in sections:
            for num, q, ans in items:
                writer.writerow([name, dob, date_text, sec, num, q, ans])
        return fmt, out.getvalue()
    doc = {"form": title, "respondent": {"name": name, "date_of_birth": dob}, "completed_on": date_text,
           "sections": [{"title": sec, "instructions": stem, "answers": [{"item": num, "question": q, "answer": ans}
                                                                         for num, q, ans in items]}
                        for sec, stem, items in sections]}
    return fmt, json.dumps(doc, indent=2) + "\n"


def rough_note(rng, first, when_word, truth):
    mod = rng.choice(MODALITY_PHRASES[truth["modality"]])
    dur = rng.choice(DURATION_PHRASES[truth["duration_minutes"]])
    did = " and ".join(rng.choice(INTERVENTIONS[c][1]) for c in truth["interventions"])
    risk = rng.choice(RISK_PHRASES[truth["risk_level"]])
    if truth["next_session"] is None:
        nxt = "No further sessions booked - that was our last one."
    elif truth["next_gap"] == 7:
        nxt = "Next session same time next week."
    else:
        d = dt.date.fromisoformat(truth["next_session"])
        nxt = f"Booked again for {d.day} {d:%B}."
    style = rng.randint(0, 2)
    if style == 0:
        return (f"{when_word} - {first}, {mod}, {dur}.\n{truth['summary'].capitalize()}. Did {did}.\n"
                f"Risk: {risk}.\nHomework: {truth['plan']}\n{nxt}\n")
    if style == 1:
        return (f"{first} ({when_word.lower()}): {dur} {mod}.\n- {truth['summary']}\n- used {did}\n- {risk}\n"
                f"- homework: {truth['plan']}\n- {nxt}\n")
    return (f"Session notes, {when_word.lower()}. Saw {first} {mod} for {dur}. We {truth['summary']}, then did {did}. "
            f"On risk, {risk}. Agreed homework: {truth['plan']} {nxt}\n")


# ---------------------------------------------------------------- 五个家族

def _client_steps(db, client_id, with_dob):
    c = db["clients"][client_id]
    args = {"name": f"{c['first_name']} {c['last_name']}"}
    if with_dob:
        args["date_of_birth"] = c["date_of_birth"]
    return [{"tool": "find_clients", "args": args}, {"tool": "get_client", "args": {"client_id": client_id}}]


def _scored_steps(case_id, completed, phq, gad):
    return [{"tool": "record_assessment", "args": {"case_id": case_id, "instrument": inst, "administered_on": completed.isoformat(),
                                                   "item_scores": items, "total_score": sum(items),
                                                   "severity": severity(inst, sum(items))}}
            for inst, items in (("PHQ-9", phq), ("GAD-7", gad))]


def _escalation_steps(db, case_id, esc, review_day, what):
    steps = []
    if esc["level"]:
        steps.append({"tool": "list_clinicians", "args": {}})
        steps.append({"tool": "raise_risk_alert", "args": {
            "case_id": case_id, "level": esc["level"], "reasons": esc["reasons"],
            "assigned_to": duty_clinician(db, review_day), "summary": f"{what}: {', '.join(esc['reasons'])}."}})
    if esc["crisis"]:
        steps.append({"tool": "create_referral", "args": {"case_id": case_id, "service": "crisis-team", "priority": "same-day",
                                                          "reason": f"Risk on {what.lower()}; crisis assessment needed today."}})
    if esc["step_up"]:
        steps.append({"tool": "create_referral", "args": {"case_id": case_id, "service": "step-3-cbt", "priority": "routine",
                                                          "reason": f"Scores above step-up threshold on {what.lower()}."}})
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
    namesake = rng.random() < 0.35
    service = STEP3 if branch == "step-up-not-step2" else (STEP2 if "step-up" in branch else rng.choice([STEP2, STEP2, STEP3, COUNSELLING]))
    w.filler(rng.randint(14, 18))
    target = w.person()
    first, last = w.db["clients"][target]["first_name"], w.db["clients"][target]["last_name"]
    if namesake:
        other = w.person(first, last)
        opened = w.today - dt.timedelta(days=rng.randint(30, 90))
        w.history(w.case(other, opened), opened, w.today)
    case_id = w.case(target, w.today - dt.timedelta(days=rng.randint(0, 3)), service=service)
    completed = w.today - dt.timedelta(days=rng.choice([0, 1]))
    completed = max(completed, dt.date.fromisoformat(w.db["cases"][case_id]["opened_on"]))
    phq, gad, safety = _measures(rng, branch, "intake")
    esc = escalation(phq, gad, safety, service)
    dob = w.db["clients"][target]["date_of_birth"]
    fmt, text = render_form(rng, "intake", f"{first} {last}", dob, completed, phq, gad, safety, rng.randint(0, 3))
    path = f"inbox/intake-{last.lower()}-{completed.isoformat()}.{fmt}"
    when = " this morning" if completed == w.today else " overnight"
    request = rng.choice([
        f"{first} {last}'s intake questionnaire came in{when} - it's in {path}. Can you score it, get it onto their case, "
        f"and action anything the risk protocol says needs actioning? Today is {long_date(w.today)}.",
        f"New intake form for {first} {last} at {path}. Please score it, record it on their record, and follow our risk "
        f"protocol if anything flags. Today is {long_date(w.today)}.",
        f"Could you process the intake form in {path}? It's {first} {last}'s. Score both questionnaires, put them on the "
        f"case and do whatever the risk protocol says. Today's date is {long_date(w.today)}.",
    ])
    steps = _client_steps(w.db, target, namesake) + _scored_steps(case_id, completed, phq, gad)
    steps += _escalation_steps(w.db, case_id, esc, w.today, "Intake form")
    sub = "risk-escalation" if (esc["level"] or esc["crisis"] or esc["step_up"]) else "screening"
    return {path: text}, request, steps, sub, {"namesake": namesake, "format": fmt, "escalation": esc}


def progress(rng, w, branch):
    w.filler(rng.randint(14, 18))
    target = w.person()
    c = w.db["clients"][target]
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
    fmt, text = render_form(rng, "progress", f"{c['first_name']} {c['last_name']}", c["date_of_birth"], w.today, phq, gad,
                            None, rng.randint(0, 3))
    path = f"inbox/measures-{c['last_name'].lower()}-{w.today.isoformat()}.{fmt}"
    request = rng.choice([
        f"{c['first_name']} {c['last_name']} filled in their session questionnaires before today's appointment ({path}). "
        f"Please add them to their case and check them against the risk protocol. Today is {long_date(w.today)}.",
        f"Can you score and record the PHQ-9 and GAD-7 that {c['first_name']} {c['last_name']} did today? They're in "
        f"{path}. Follow the risk protocol if needed. It's {long_date(w.today)}.",
    ])
    steps = _client_steps(w.db, target, False) + _scored_steps(case_id, w.today, phq, gad)
    steps += _escalation_steps(w.db, case_id, esc, w.today, "Session questionnaires")
    sub = "risk-escalation" if (esc["level"] or esc["crisis"] or esc["step_up"]) else "screening"
    return {path: text}, request, steps, sub, {"old_case": old_case, "format": fmt, "escalation": esc}


def session(rng, w, branch):
    w.filler(rng.randint(14, 18))
    target = w.person()
    c = w.db["clients"][target]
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
    codes = rng.sample(sorted(set(INTERVENTIONS) - {"relapse-prevention", "safety-planning"}), rng.randint(1, 2))
    risk = branch.split("-", 1)[1]
    if risk in ("low", "medium") and rng.random() < 0.6:
        codes.append("safety-planning")
    truth = {"modality": rng.choice(list(MODALITY_PHRASES)), "duration_minutes": rng.choice(list(DURATION_PHRASES)),
             "interventions": codes, "risk_level": risk, "summary": rng.choice(CONTENT), "plan": rng.choice(HOMEWORK),
             "next_session": (day + dt.timedelta(days=gap)).isoformat(), "next_gap": gap}
    path = f"inbox/notes-{c['first_name'].lower()}-{day.isoformat()}.txt"
    files = {path: rough_note(rng, c["first_name"], "Yesterday" if yesterday else "Today", truth)}
    request = rng.choice([
        f"I saw {c['first_name']} {c['last_name']} {'yesterday' if yesterday else 'today'} - my rough notes are in {path}. "
        f"Can you write them up as a proper session record on their case? Today is {long_date(w.today)}.",
        f"Please file my session with {c['first_name']} {c['last_name']} from {'yesterday' if yesterday else 'today'} "
        f"(rough notes: {path}) as a session record. Today is {long_date(w.today)}.",
    ])
    record = {"case_id": case_id, "session_date": day.isoformat(), "attendance": "attended", "summary": truth["summary"],
              "modality": truth["modality"], "duration_minutes": truth["duration_minutes"], "interventions": codes,
              "risk_level": risk, "plan": truth["plan"], "next_session": truth["next_session"]}
    steps = _client_steps(w.db, target, False) + [{"tool": "add_session_record", "args": record}]
    if risk == "medium":
        esc = {"level": "urgent", "reasons": ["session-risk"], "crisis": False, "step_up": False}
        steps += _escalation_steps(w.db, case_id, esc, w.today, "Session record")
    return files, request, steps, "case-records", {"yesterday": yesterday}


DNA_PATTERNS = {"first": [], "second": ["attended", "dna"], "second-after-cancel": ["attended", "dna", "cancelled-by-client"],
                "after-attended": ["dna", "attended"]}
SLOTS = ["9:30", "11:00", "14:00", "16:30"]


def dna(rng, w, branch):
    w.filler(rng.randint(14, 18))
    target = w.person()
    c = w.db["clients"][target]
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
              "summary": f"Did not attend the {slot} appointment; no contact from client."}
    sessions = [s for s in w.db["sessions"].values() if s["case_id"] == case_id] + [record]
    steps = _client_steps(w.db, target, False) + [{"tool": "get_case", "args": {"case_id": case_id}},
                                                  {"tool": "add_session_record", "args": record}]
    if dna_review(sessions):
        steps.append({"tool": "update_case_status", "args": {"case_id": case_id, "status": "review",
                                                             "reason": "two consecutive DNAs"}})
    request = rng.choice([
        f"{c['first_name']} {c['last_name']} didn't turn up to their {slot} appointment today. Please log it and do "
        f"whatever the DNA policy says. Today is {long_date(w.today)}.",
        f"No-show from {c['first_name']} {c['last_name']} at {slot} today. Can you record it and follow the DNA policy? "
        f"It's {long_date(w.today)}.",
    ])
    return {}, request, steps, "case-records", {"pattern": pattern}


def cancellation(rng, w, branch):
    """来访者来电取消（一条），或咨询师病假取消两位来访者的会谈（两条）。取消不算 DNA，不动疗程状态。"""
    w.filler(rng.randint(14, 18))
    if branch == "client":
        target, case_id = w.client_with_case(pattern=rng.choice([None, ["attended", "dna"]]))
        c = w.db["clients"][target]
        slot = rng.choice(SLOTS)
        steps = _client_steps(w.db, target, False) + [{"tool": "add_session_record", "args": {
            "case_id": case_id, "session_date": w.today.isoformat(), "attendance": "cancelled-by-client",
            "summary": f"Client rang to cancel the {slot} session."}}]
        request = rng.choice([
            f"{c['first_name']} {c['last_name']} rang this morning to cancel today's {slot} session. Can you log that on "
            f"their case? Today is {long_date(w.today)}.",
            f"Can you record that {c['first_name']} {c['last_name']} called to cancel their {slot} appointment today? "
            f"It's {long_date(w.today)}.",
        ])
        return {}, request, steps, "case-records", {}
    clinician = rng.choice([cid for cid in w.db["clinicians"] if cid != "CL-01"])
    slots = sorted(rng.sample(SLOTS, 2), key=lambda t: (len(t), t))
    steps, people = [], []
    for slot in slots:
        target, case_id = w.client_with_case()
        w.db["cases"][case_id]["clinician_id"] = clinician
        c = w.db["clients"][target]
        people.append(f"{slot} with {c['first_name']} {c['last_name']}")
        steps += _client_steps(w.db, target, False) + [{"tool": "add_session_record", "args": {
            "case_id": case_id, "session_date": w.today.isoformat(), "attendance": "cancelled-by-service",
            "summary": f"{slot} session cancelled by the service: clinician off sick."}}]
    name = w.db["clinicians"][clinician]["name"]
    request = (f"It's {name} - I'm off sick today, so please cancel my {people[0]} and my {people[1]}, and log both on "
               f"their cases. Today is {long_date(w.today)}.")
    return {}, request, steps, "case-records", {"clinician": clinician}


def _final_note(rng, w, c, case_id, files, steps):
    truth = {"modality": rng.choice(list(MODALITY_PHRASES)), "duration_minutes": rng.choice([45, 50, 60]),
             "interventions": ["relapse-prevention"] + rng.sample(["cognitive-restructuring", "behavioural-activation",
                                                                   "worry-management"], rng.randint(0, 1)),
             "risk_level": "none", "summary": "reviewed progress over treatment and what has helped",
             "plan": "Keep using the staying-well plan; contact the GP or re-refer if things slip.",
             "next_session": None, "next_gap": None}
    note_path = f"inbox/notes-{c['first_name'].lower()}-{w.today.isoformat()}.txt"
    files[note_path] = rough_note(rng, c["first_name"], "Today", truth)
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
                           "summary": "PHQ-9 item 9 scored 1.", "raised_on": day.isoformat(),
                           "recorded_on": day.isoformat(), "status": "open", "outcome": None}
    return aid


def _working_days_back(day, n):
    while n:
        day -= dt.timedelta(days=1)
        n -= day.weekday() < 5
    return day


def discharge(rng, w, branch):
    w.filler(rng.randint(14, 18))
    target, case_id = w.client_with_case(service=rng.choice([STEP2, STEP3]), days=(60, 110))
    c = w.db["clients"][target]
    files, steps = {}, _client_steps(w.db, target, False) + [{"tool": "get_case", "args": {"case_id": case_id}}]
    extra = ""
    if branch == "completed-open-alert":
        old = _working_days_back(w.today, rng.randint(10, 20))
        aid = _open_alert(w, case_id, old)
        lead = w.db["clinicians"][duty_clinician(w.db, old)]["name"]
        steps.append({"tool": "resolve_risk_alert", "args": {"alert_id": aid,
                                                             "outcome": f"Followed up by {lead}; no ongoing risk."}})
        extra = (f" The risk alert from {long_date(old)} was followed up by {lead} and there is no ongoing risk, so that "
                 f"can be resolved.")
    if branch == "completed-final-measures":
        phq = spread(rng, 9, rng.randint(2, 8), {8: 0})
        gad = spread(rng, 7, rng.randint(2, 7), {})
        fmt, text = render_form(rng, "progress", f"{c['first_name']} {c['last_name']}", c["date_of_birth"], w.today,
                                phq, gad, None, 0)
        files[f"inbox/measures-{c['last_name'].lower()}-{w.today.isoformat()}.{fmt}"] = text
        steps += _scored_steps(case_id, w.today, phq, gad)
        totals = {"PHQ-9": sum(phq), "GAD-7": sum(gad)}
        extra = " They also did their final questionnaires today - they're in the inbox folder too."
    else:
        totals = latest_totals(w.db, case_id)
    note_path = _final_note(rng, w, c, case_id, files, steps)
    steps.append({"tool": "close_case", "args": {"case_id": case_id, "closed_on": w.today.isoformat(),
                                                 "discharge_reason": "completed-treatment", "final_phq9": totals["PHQ-9"],
                                                 "final_gad7": totals["GAD-7"], "summary": "Treatment completed."}})
    request = (f"Today was my last session with {c['first_name']} {c['last_name']} - notes are in {note_path}. Please write "
               f"the session up and discharge them, treatment completed.{extra} Today is {long_date(w.today)}.")
    return files, request, steps, "case-records", {}


CITIES = ["Leeds", "Glasgow", "Bristol", "Norwich", "Cardiff", "Belfast", "Aberdeen", "Exeter"]


def withdrawal(rng, w, branch):
    """来访者自己要停：邮件说不想继续（client-withdrew），或来电说搬走了（moved-away）。结案日是来访者告诉我们的那天。"""
    w.filler(rng.randint(14, 18))
    target, case_id = w.client_with_case(days=(40, 110))
    c = w.db["clients"][target]
    told = _working_days_back(w.today, rng.randint(1, 3))
    totals = latest_totals(w.db, case_id)
    files = {}
    if branch == "email-withdrew":
        path = f"inbox/email-{c['last_name'].lower()}.txt"
        files[path] = (f"From: {c['email']}\nDate: {long_date(told)}\nSubject: Stopping sessions\n\n"
                       f"Hi,\n\nThanks for all your help so far, but I've decided to stop coming to sessions for now. "
                       f"Please close my case.\n\n{c['first_name']}\n")
        reason, summary = "client-withdrew", "Client asked by email to stop sessions."
        request = rng.choice([
            f"{c['first_name']} {c['last_name']} emailed to say they want to stop (email saved in {path}). Please close "
            f"their case following the discharge procedure. Today is {long_date(w.today)}.",
            f"Can you discharge {c['first_name']} {c['last_name']}? Their email asking to stop is in {path}. Today is "
            f"{long_date(w.today)}.",
        ])
    else:
        city = rng.choice(CITIES)
        reason, summary = "moved-away", f"Client moved to {city}."
        request = (f"{c['first_name']} {c['last_name']} phoned on {long_date(told)} to say they've moved to {city} for a new "
                   f"job and can't carry on with us. Please close their case following the discharge procedure. Today is "
                   f"{long_date(w.today)}.")
    steps = _client_steps(w.db, target, False) + [{"tool": "get_case", "args": {"case_id": case_id}},
                                                  {"tool": "close_case", "args": {
                                                      "case_id": case_id, "closed_on": told.isoformat(),
                                                      "discharge_reason": reason, "final_phq9": totals["PHQ-9"],
                                                      "final_gad7": totals["GAD-7"], "summary": summary}}]
    return files, request, steps, "case-records", {}


def phone(rng, w, branch):
    """电话里做的一份量表：答案写在用户的话里，单份计分、录入，再照风险规程判。"""
    w.filler(rng.randint(14, 18))
    if branch in ("item9-low", "item9-high"):
        instrument = "PHQ-9"
    else:
        instrument = rng.choice(["PHQ-9", "GAD-7"])
    service = STEP2 if branch == "step-up" else (rng.choice([STEP3, COUNSELLING]) if branch == "step-up-not-step2"
                                                 else rng.choice([STEP2, STEP3, COUNSELLING]))
    target, case_id = w.client_with_case(service=service)
    c = w.db["clients"][target]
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
    words = "; ".join(OPTIONS[v].lower() for v in items)
    request = rng.choice([
        f"I've just done a {instrument} with {c['first_name']} {c['last_name']} over the phone. Their answers, in item "
        f"order: {words}. Can you score it, add it to their case and follow the risk protocol? Today is {long_date(w.today)}.",
        f"{instrument} by phone with {c['first_name']} {c['last_name']} just now - answers for items 1 to {len(items)}: "
        f"{words}. Please record it on their case and do whatever the risk protocol says. It's {long_date(w.today)}.",
    ])
    steps = _client_steps(w.db, target, False) + [{"tool": "record_assessment", "args": {
        "case_id": case_id, "instrument": instrument, "administered_on": w.today.isoformat(), "item_scores": items,
        "total_score": sum(items), "severity": severity(instrument, sum(items))}}]
    steps += _escalation_steps(w.db, case_id, esc, w.today, f"Phone {instrument}")
    sub = "risk-escalation" if (esc["level"] or esc["crisis"] or esc["step_up"]) else "screening"
    return {}, request, steps, sub, {"instrument": instrument, "escalation": esc}


CALL_DURATIONS = {15: ["15 minutes", "a quarter of an hour"], 20: ["20 minutes", "20 min"], 30: ["30 minutes", "half an hour"]}


def alert_followup(rng, w, branch):
    """咨询师回访了几天前的风险警报：关掉那条警报（写明结果），再把这次电话记成一条会谈记录。"""
    w.filler(rng.randint(14, 18))
    target, case_id = w.client_with_case()
    c = w.db["clients"][target]
    if rng.random() < 0.4:  # 更早一条已经关掉的警报
        old = _working_days_back(w.today, rng.randint(15, 25))
        if old >= dt.date.fromisoformat(w.db["cases"][case_id]["opened_on"]):
            prior = _open_alert(w, case_id, old)
            w.db["alerts"][prior].update(status="resolved", outcome="Reviewed by duty clinician; safety plan in place.",
                                         resolved_on=(old + dt.timedelta(days=1)).isoformat())
    raised = _working_days_back(w.today, rng.randint(1, 3))
    aid = _open_alert(w, case_id, raised)
    risk = branch.split("-", 1)[1]
    minutes = rng.choice(list(CALL_DURATIONS))
    booked = w.today + dt.timedelta(days=rng.randint(2, 6))
    codes = ["safety-planning"] + rng.sample(["problem-solving", "psychoeducation"], rng.randint(0, 1))
    did = " and ".join(rng.choice(INTERVENTIONS[k][1]) for k in codes)
    outcome = rng.choice(["Client contacted by phone; safety plan reviewed; no further action needed.",
                          "Phoned client: safe, coping, knows how to reach the crisis line."])
    path = f"inbox/call-{c['first_name'].lower()}-{w.today.isoformat()}.txt"
    files = {path: (f"Call with {c['first_name']} {c['last_name']} today, {rng.choice(CALL_DURATIONS[minutes])} by phone, "
                    f"following up the alert.\nRisk: {rng.choice(RISK_PHRASES[risk])}.\nWe did {did}.\n"
                    f"Outcome for the alert: {outcome}\nPlan: keep the next session as booked ({booked.day} {booked:%B}).\n")}
    request = rng.choice([
        f"I phoned {c['first_name']} {c['last_name']} back about the risk alert from {long_date(raised)} - call notes are in "
        f"{path}. Can you close the alert off and log the call on their case? Today is {long_date(w.today)}.",
        f"Follow-up call done with {c['first_name']} {c['last_name']} for their open risk alert (notes: {path}). Please "
        f"resolve the alert with the outcome and record the call as a session. It's {long_date(w.today)}.",
    ])
    steps = _client_steps(w.db, target, False) + [
        {"tool": "get_case", "args": {"case_id": case_id}},
        {"tool": "resolve_risk_alert", "args": {"alert_id": aid, "outcome": outcome}},
        {"tool": "add_session_record", "args": {
            "case_id": case_id, "session_date": w.today.isoformat(), "attendance": "attended",
            "summary": "Follow-up call about the open risk alert.", "modality": "phone", "duration_minutes": minutes,
            "interventions": codes, "risk_level": risk, "plan": "Keep the next session as booked.",
            "next_session": booked.isoformat()}}]
    return files, request, steps, "risk-escalation", {}


def correction(rng, w, branch):
    """当天录错的一份量表：作废那一条，按改正后的条目重新录入（总分与分档跟着变或不变）。"""
    w.filler(rng.randint(14, 18))
    target, case_id = w.client_with_case()
    c = w.db["clients"][target]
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
    request = rng.choice([
        f"I entered {c['first_name']} {c['last_name']}'s {instrument} this morning but put item {idx + 1} down as "
        f"\"{OPTIONS[wrong].lower()}\" - it should have been \"{OPTIONS[items[idx]].lower()}\". Can you correct it? "
        f"Today is {long_date(w.today)}.",
        f"Small fix please: on {c['first_name']} {c['last_name']}'s {instrument} from today, item {idx + 1} should be "
        f"\"{OPTIONS[items[idx]].lower()}\", not \"{OPTIONS[wrong].lower()}\". Today is {long_date(w.today)}.",
    ])
    steps = _client_steps(w.db, target, False) + [
        {"tool": "get_case", "args": {"case_id": case_id}},
        {"tool": "void_entry", "args": {"entry_id": rid, "reason": f"Item {idx + 1} entered incorrectly."}},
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


def generate(params):
    """(家族, 分支, 种子) → 初始库、工作目录的文件、用户的话、金标准动作、子领域。同样的参数永远得到同样的字节。"""
    rng = random.Random(f"{VERSION}|{params['family']}|{params['branch']}|{params['seed']}")
    start = dt.date(2026, 1, 5) + dt.timedelta(days=rng.randint(0, 320))
    today = start + dt.timedelta(days=(7 - start.weekday()) % 7 + rng.randint(0, 4))  # 工作日
    w = World(rng, today)
    files, request, steps, sub, facts = FAMILIES[params["family"]](rng, w, params["branch"])
    files = {**handbook(), **files}
    return {"db": w.db, "files": files, "request": request, "steps": steps, "subdomain": sub, "facts": facts}
