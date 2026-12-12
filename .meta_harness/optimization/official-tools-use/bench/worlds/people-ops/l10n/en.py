"""English texts of the People Ops world. This module is the interface: every language module defines the same names
with the same keys (lang.py checks it), and the generator (gen.py) reads only these names.

Rules for every language module:
- Keys of the dicts are the generator's English values; never change a key, only the value.
- Write values as a native speaker would write them in a US company's HR systems and chat (the company is US-based
  with an international workforce; pay rules are US law, money is USD).
- Machine identifiers stay ASCII and are never in this module: record ids, codes, enum values, certification names,
  US states, office names (Chicago, Newark, Oakland, Seattle, Remote) and time zone names.
- The request templates carry no business rules and no tool hints.
"""

CODE = "en"

# ------------------------------------------------------------------ people
# (given name, gender "f" or "m"); family names. A person is fictional: one given name and one family name.
FIRST = [("Aaliyah", "f"), ("Abdul", "m"), ("Adaeze", "f"), ("Ahmed", "m"), ("Aiko", "f"), ("Alejandro", "m"),
         ("Amara", "f"), ("Anders", "m"), ("Anika", "f"), ("Arjun", "m"), ("Astrid", "f"), ("Bao", "m"),
         ("Beatriz", "f"), ("Bilal", "m"), ("Caleb", "m"), ("Camila", "f"), ("Chidi", "m"), ("Chloe", "f"),
         ("Dalia", "f"), ("Damien", "m"), ("Dmitri", "m"), ("Elif", "f"), ("Emeka", "m"), ("Esther", "f"),
         ("Farah", "f"), ("Felipe", "m"), ("Gabriela", "f"), ("Gideon", "m"), ("Hana", "f"), ("Hamza", "m"),
         ("Ines", "f"), ("Isaac", "m"), ("Jamal", "m"), ("Javier", "m"), ("Jin", "m"), ("Joanna", "f"), ("Kai", "m"),
         ("Kalani", "f"), ("Kavya", "f"), ("Keisha", "f"), ("Kenji", "m"), ("Laila", "f"), ("Lars", "m"),
         ("Leilani", "f"), ("Lucia", "f"), ("Malik", "m"), ("Marisol", "f"), ("Mateo", "m"), ("Mei", "f"),
         ("Mira", "f"), ("Nadia", "f"), ("Naveen", "m"), ("Nia", "f"), ("Nikolai", "m"), ("Noor", "f"), ("Olga", "f"),
         ("Omar", "m"), ("Oskar", "m"), ("Paloma", "f"), ("Priya", "f"), ("Quentin", "m"), ("Rafael", "m"),
         ("Rania", "f"), ("Ravi", "m"), ("Renata", "f"), ("Rohan", "m"), ("Rosa", "f"), ("Sanjay", "m"),
         ("Selin", "f"), ("Shira", "f"), ("Soren", "m"), ("Sunita", "f"), ("Tamar", "f"), ("Tariq", "m"),
         ("Teodora", "f"), ("Thabo", "m"), ("Tomas", "m"), ("Uma", "f"), ("Valentina", "f"), ("Viktor", "m"),
         ("Wanjiru", "f"), ("Wei", "m"), ("Xavier", "m"), ("Yara", "f"), ("Yusuf", "m"), ("Zainab", "f"), ("Zoe", "f"),
         ("Graham", "m"), ("Holly", "f"), ("Owen", "m"), ("Paige", "f"), ("Russell", "m"), ("Tessa", "f"),
         ("Wade", "m"), ("Brooke", "f"), ("Dwayne", "m"), ("Erin", "f"), ("Grant", "m"), ("Joelle", "f")]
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


def person(rng):
    """Draw one fictional person. name: as the HR system stores it; email: ASCII local part (the generator adds a digit
    on a clash); ref: how a colleague names them in a sentence; sign: how they sign a message."""
    given, gender = rng.choice(FIRST)
    family = rng.choice(LAST)
    name = f"{given} {family}"
    return {"name": name, "gender": gender, "email": name.lower().replace(" ", ".").replace("'", ""),
            "ref": given, "sign": given}


def honor(name):
    """A full name as the requester writes it in a sentence (with an honorific where the language uses one)."""
    return name


def join(names):
    """Two or more already-honored names joined as in a sentence."""
    return " and ".join(names)


def slug(name):
    """A person's name as a coordinator would write it in a file or folder name."""
    return name.lower().replace(" ", "-")


# ------------------------------------------------------------------- dates
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def long_date(day, weekday=True):
    text = f"{MONTHS[day.month - 1]} {day.day}, {day.year}"
    return f"{WEEKDAYS[day.weekday()]}, {text}" if weekday else text


def short_date(day):
    return f"{WEEKDAYS[day.weekday()][:3]} {MONTHS[day.month - 1][:3]} {day.day}"


# ------------------------------------------------------- company vocabulary
DEPT = {"Executive": "Executive", "Engineering": "Engineering", "Finance": "Finance", "Sales": "Sales",
        "Customer Support": "Customer Support", "Warehouse Operations": "Warehouse Operations", "People": "People",
        "Marketing": "Marketing"}

TITLE = {t: t for t in [
    "Chief Executive Officer",
    "Director of Engineering", "Engineering Manager", "Software Engineer", "Senior Software Engineer", "Data Engineer",
    "QA Engineer", "Software Engineer II", "Senior Data Engineer", "IT Support Technician",
    "Controller", "Accounting Manager", "Accountant", "Senior Accountant", "Payroll Specialist", "Financial Analyst",
    "VP of Sales", "Sales Manager", "Inside Sales Representative", "Sales Development Representative",
    "Director of Customer Support", "Support Manager", "Support Specialist", "Senior Support Specialist",
    "Customer Support Specialist",
    "Director of Operations", "Warehouse Manager", "Warehouse Associate", "Forklift Operator", "Shipping Clerk",
    "Shift Lead", "Delivery Driver",
    "Head of People", "HR Manager", "HR Business Partner", "Recruiter", "HR Coordinator",
    "Director of Marketing", "Marketing Manager", "Marketing Specialist", "Content Strategist"]}

COMPETENCY = {c: c for c in [
    "Safety awareness", "Reliability", "Teamwork", "Problem solving", "Customer empathy", "Written communication",
    "Troubleshooting", "Ownership", "Technical accounting", "Attention to detail", "Communication", "Judgment",
    "Technical depth", "Collaboration", "Customer service", "Time management", "Payroll knowledge", "Confidentiality",
    "Resilience", "Coachability", "Organization", "Data modeling", "Creativity", "Analytics"]}

KNOCKOUT = {q: q for q in [
    "Can you lift up to 50 pounds?", "Can you work weekend shifts?",
    "Are you available for shifts between 07:00 and 19:00 Central time?",
    "Do you have a clean driving record for the last 3 years?", "Can you be on call one weekend a month?",
    "Are you comfortable making 60 outbound calls a day?"]}

HEADLINE = {h: h for h in [
    "Warehouse associate", "Order picker", "Forklift operator", "Inventory clerk", "Customer support specialist",
    "Help desk agent", "Customer service representative", "Senior accountant", "Staff accountant",
    "Accounting analyst", "Software engineer", "Backend engineer", "Full-stack developer", "Delivery driver",
    "Truck driver", "Route driver", "Payroll specialist", "Payroll administrator", "Payroll coordinator",
    "IT support technician", "Desktop support specialist", "Help desk technician", "Sales development representative",
    "Inside sales representative", "Business development rep", "Data engineer", "Analytics engineer",
    "Data platform engineer", "Marketing specialist", "Digital marketing coordinator", "Content marketer"]}

# Product and standard names (Zendesk, GAAP, Python, W-2 ...) stay as they are in every language.
SKILL = {s: s for s in [
    "inventory", "forklift", "picking", "shipping", "RF scanner", "Zendesk", "live chat", "phone support", "returns",
    "GAAP", "month-end close", "reconciliations", "NetSuite", "Python", "Go", "PostgreSQL", "distributed systems",
    "route planning", "DOT compliance", "box truck", "tractor-trailer", "ADP", "multi-state payroll", "garnishments",
    "year-end W-2", "Windows", "macOS", "Active Directory", "hardware repair", "cold calling", "Salesforce",
    "prospecting", "email sequences", "SQL", "dbt", "Spark", "Airflow", "SEO", "email marketing", "Google Analytics",
    "copywriting"]}

# Seats of an interview plan. "Interviewer" is a format with {k} = 1, 2, 3 ...
SEAT = {"Hiring manager": "Hiring manager", "Functional interviewer": "Functional interviewer",
        "Cross-functional interviewer": "Cross-functional interviewer", "Interviewer": "Interviewer {k}"}

# Titles of ordinary calendar events.
EVENT = {t: t for t in ["Team sync", "1:1", "Planning", "Vendor call", "Project review", "Focus time", "Training",
                        "Customer call", "Budget review", "Standup"]}

# Titles of events that the HR systems make. {type} and {kind} take the words below; {name} is the candidate.
LABELS = {"out_of_office": "Out of office ({type})",
          "leave_types": {"vacation": "vacation", "sick": "sick", "bereavement": "bereavement",
                          "jury-duty": "jury-duty", "parental": "parental"},
          "interview": "Interview ({kind}): {name}",
          "interview_kinds": {"panel": "panel", "phone-screen": "phone-screen"}}

# Notes on bonus lines in a pay run.
PAY_NOTE = {"BONUS-PROD": "Weekly production bonus", "BONUS-SPOT": "Spot award"}

# Reasons that employees type on a leave request. They never change a decision.
LEAVE_REASON = {
    "vacation": ["Family trip", "Visiting my parents", "Moving to a new apartment", "Friend's wedding", "Long weekend away",
                 "Kids' school break", "Beach trip", "Personal time"],
    "sick": ["Doctor's appointment", "Flu", "Dental surgery", "Follow-up after a procedure", "Not feeling well"],
    "jury-duty": ["Jury summons (copy sent to HR)", "Called for jury service"],
}

# ------------------------------------------------------ interview debrief
# These rating words and recommendation words must appear exactly like this in the hiring policy (HIRE-5.1).
RATING = {4: "Exceeds", 3: "Meets", 2: "Partially meets", 1: "Does not meet"}
REC = {"strong-hire": "Strong hire", "hire": "Hire", "no-hire": "No hire", "strong-no-hire": "Strong no hire"}
COMMENT = {4: ["Clearly above the bar here.", "One of the strongest answers I've heard for this.", "Excellent, with concrete examples."],
           3: ["Solid, with good examples.", "Met the bar without much prompting.", "Good, nothing concerning."],
           2: ["Needed a lot of prompting.", "Some gaps; answers stayed general.", "Mixed — parts were good, parts thin."],
           1: ["Could not give a working example.", "Well below what the role needs.", "Struggled throughout."]}


def note(style, x):
    """One interviewer's notes in one of three styles (0, 1, 2). x.cand and x.who are names; x.day_long and
    x.day_short are dates; x.rows is [(competency, rating number, rating word, comment)]; x.rec is the
    recommendation word."""
    lines = []
    if style == 0:
        lines += [f"# Panel interview notes: {x.cand}", "", f"Interviewer: {x.who}", f"Date: {x.day_long}", "", "Ratings", ""]
        lines += [f"- {c}: {n} ({w}). {t}" for c, n, w, t in x.rows]
        lines += ["", f"Recommendation: {x.rec}"]
    elif style == 1:
        lines += [f"{x.cand} - panel, {x.day_short}", f"Notes from {x.who}", ""]
        lines += [f"{c} — {w}. {t}" for c, n, w, t in x.rows]
        lines += ["", f"Overall: {x.rec.lower()}."]
    else:
        lines += [f"## {x.cand} — panel interview ({x.day_long})", f"_Interviewer: {x.who}_", "",
                  "| Competency | Rating | Notes |", "| --- | --- | --- |"]
        lines += [f"| {c} | {n} – {w} | {t} |" for c, n, w, t in x.rows]
        lines += ["", f"**Recommendation:** {x.rec}"]
    return "\n".join(lines) + "\n"


# ------------------------------------------------------------- HR cases
# Relations for bereavement questions: key -> (phrase as the employee writes "my ...", gender of that relative).
BEREAVE = {"wife": ("wife", "f"), "husband": ("husband", "m"), "partner": ("partner", "m"), "son": ("son", "m"),
           "daughter": ("daughter", "f"), "mother": ("mother", "f"), "father": ("father", "m"),
           "brother": ("brother", "m"), "sister": ("sister", "f"), "grandmother": ("grandmother", "f"),
           "grandfather": ("grandfather", "m"), "grandson": ("grandson", "m"), "granddaughter": ("granddaughter", "f"),
           "mother-in-law": ("mother-in-law", "f"), "father-in-law": ("father-in-law", "m"),
           "sister-in-law": ("sister-in-law", "f"), "brother-in-law": ("brother-in-law", "m"), "aunt": ("aunt", "f"),
           "uncle": ("uncle", "m"), "niece": ("niece", "f"), "nephew": ("nephew", "m"), "cousin": ("cousin", "f")}

# Each case kind: x -> (subject, [question variants]). x.g(m, f) picks by the employee's gender; x.hire and x.due are
# dates written with long_date(..., False); x.rel and x.rel_g come from BEREAVE.
CASE = {
    "accrual": lambda x: ("Vacation accrual", [
        "How many vacation days a year am I earning right now? I think it went up at some point.",
        "Quick question: what's my current yearly vacation allowance?"]),
    "intro-end": lambda x: ("Introductory period", [
        f"I started on {x.hire}. What is the last day of my introductory period? I want to book a trip for after it ends."]),
    "bereavement": lambda x: ("Bereavement leave", [
        f"My {x.rel} passed away over the weekend. How many days of bereavement leave can I take?"]),
    "parental-birth": lambda x: ("Parental leave", [
        f"I'm pregnant and my due date is {x.due}. How much paid parental leave will I get?"]),
    "parental-partner": lambda x: ("Parental leave", [
        f"My wife is due on {x.due}. How many weeks of paid parental leave do I get?"]),
    "parental-adopt": lambda x: ("Parental leave", [
        f"We're adopting and the placement date is {x.due}. How much parental leave do I get?"]),
    "jury": lambda x: ("Jury duty", [
        "I got a jury summons for next month. How many days of paid jury duty do I have left this year?"]),
    "tuition": lambda x: ("Tuition reimbursement", [
        "How much tuition reimbursement can I still get this year? I'm signing up for a spring course."]),
    "sick-balance": lambda x: ("Sick days", ["How many sick days do I have left?"]),
}
ESCALATION = {
    "employee-relations": [("Accommodation request", "I have a back condition and my doctor says I need a sit-stand desk and fewer hours lifting. Who do I talk to and what do I need to send?"),
                           ("Problem with my supervisor", "My supervisor keeps making comments about my accent in front of the team. I want to report it.")],
    "payroll": [("Paycheck short", "My last paycheck was missing the 6 hours I worked on Saturday. Can this be fixed?"),
                ("W-2 copy", "I need another copy of my 2026 W-2, I can't find the one that was mailed.")],
    "benefits": [("Add my newborn to insurance", "My son was born last week and I need to add him to my health and dental plan."),
                 ("Change 401(k)", "I want to change my 401(k) contribution and switch to the dental plan with orthodontics.")],
}
# An old resolved case (subject, full body); its answer in the system is "yes".
OLD_CASE = ("Holiday schedule", "Hi, is Presidents' Day a paid holiday this year?")


def case_body(question, x):
    """Wrap a question as the employee's message; x.sign is how they sign."""
    return f"Hi,\n\n{question}\n\nThanks,\n{x.sign}"


# ------------------------------------------------------- calendar titles
MEETING = {"hr-orientation": lambda ref: "HR orientation",
           "manager-1on1": lambda ref: f"1:1 with {ref}",
           "buddy-intro": lambda ref: f"Meet your buddy: {ref}"}

# ------------------------------------------------------------ workspace
HANDBOOK_FOLDER = "handbook"
NOTES_FOLDER = "interview-notes"
# English file stem -> this language's file name in handbook/<CODE>/ and in the workspace folder.
HANDBOOK_FILE = {"benefits-summary": "benefits-summary.md",
                 "hiring-and-interview-policy": "hiring-and-interview-policy.md",
                 "hr-help-desk-guide": "hr-help-desk-guide.md",
                 "leave-and-holiday-policy": "leave-and-holiday-policy.md",
                 "offboarding-checklist": "offboarding-checklist.md",
                 "onboarding-checklist": "onboarding-checklist.md",
                 "timekeeping-and-pay-policy": "timekeeping-and-pay-policy.md"}
# DESK-2 of the help desk guide shows these answer examples word for word (they mean 18 days, 4 weeks, 1250.00 USD),
# and these words for yes and no. The HR system accepts them (system.canon_answer).
DESK_EXAMPLES = ("18 days", "4 weeks", "1250.00 USD")
YES_NO = ("yes", "no")

# ---------------------------------------------------------------- requests
# What the requester types to a general assistant. No rules, no tool hints. Context fields per family:
#   panel-schedule: who (honored names, joined), n (1 or 2), g (gender of the only candidate), title, req, today
#   screening, sourcing: title, req, today
#   debrief: cand (honored name), ref, g, title, req, folder (notes folder), today
#   leave-requests, policy-question: dept (leave only), today
#   timesheet-review, overtime-pay: dept, start_iso, end_iso, end (period end, long date without weekday), today
#   onboarding: name (honored), g, title, dept, lead (bool: will manage people), remote (bool), start (long date),
#               start_short (long date without weekday), today
#   offboarding-discharge, offboarding-resign: name (honored), ref, g, dept, notice (no weekday), last (long date),
#               last_short (no weekday), today
# x.g(m, f) returns m or f by the person's gender. today is long_date(today).
REQUEST = {
    "panel-schedule": [
        lambda x: f"Could you book the panel interview for {x.who} for our {x.title} opening ({x.req})? "
                  f"{'They' if x.n > 1 else 'The candidate'} already sent availability through the scheduling link. Today is {x.today}.",
        lambda x: f"Please get the onsite panel scheduled for {x.who} — {x.title}, requisition {x.req}. "
                  f"Availability is in the system. It's {x.today} today.",
        lambda x: f"{x.who} {'are' if x.n > 1 else 'is'} ready for the panel round on {x.req} ({x.title}). Can you schedule "
                  f"{'their panels' if x.n > 1 else 'it'}? Today is {x.today}.",
    ],
    "screening": [
        lambda x: f"Could you screen the new applications for the {x.title} role ({x.req})? Move whoever meets the "
                  f"requirements on to a phone screen and turn down the rest. Today is {x.today}.",
        lambda x: f"There's a batch of new applicants on {x.req} ({x.title}). Please screen them: qualified people go "
                  f"to phone screens, the others get declined. Today is {x.today}.",
        lambda x: f"I'm the recruiter on {x.req}, {x.title}. Can you do the first screen of everyone who just applied, "
                  f"advance the ones who qualify to phone screen and reject those who don't? It's {x.today}.",
    ],
    "sourcing": [
        lambda x: f"We need more pipeline for the {x.title} opening ({x.req}). Can you find people in our talent "
                  f"pool who fit and reach out to them? Today is {x.today}.",
        lambda x: f"Please source for {x.req} ({x.title}) from the talent pool and send outreach to the right people. "
                  f"Today is {x.today}.",
        lambda x: f"Could you pull some candidates for our {x.title} role ({x.req}) out of the talent pool and contact "
                  f"them? It's {x.today}.",
    ],
    "debrief": [
        lambda x: f"The panel for {x.cand} ({x.title}, {x.req}) is done and the interviewers sent me their notes — "
                  f"they're in {x.folder}/. Can you get the scorecards into the system and move {x.ref} to "
                  f"the right stage? Today is {x.today}.",
        lambda x: f"Please wrap up the panel debrief for {x.cand} on {x.req}. Notes from the interviewers who didn't "
                  f"fill in their scorecards are in the {x.folder} folder. Today is {x.today}.",
    ],
    "leave-requests": [
        lambda x: f"Can you go through the pending leave requests for {x.dept}? Approve or deny each one. Today is {x.today}.",
        lambda x: f"Please clear the queue of pending time-off requests in the {x.dept} department. Today is {x.today}.",
        lambda x: f"I need the open leave requests for {x.dept} decided today ({x.today}). Could you work through them?",
    ],
    "policy-question": [
        lambda x: f"There are a few open questions in the HR case queue. Could you answer them? Today is {x.today}.",
        lambda x: f"Please work the open HR cases — answer what the handbook covers. It's {x.today}.",
        lambda x: f"Can you close out the open employee questions in our HR cases today ({x.today})?",
    ],
    "timesheet-review": [
        lambda x: f"Timesheets for the pay period that ended {x.end} are in for {x.dept}. Could you review and "
                  f"approve them? Today is {x.today}.",
        lambda x: f"Please review the submitted {x.dept} timesheets for {x.start_iso} to {x.end_iso} and take care of anything that "
                  f"comes out of the review. Today is {x.today}.",
    ],
    "overtime-pay": [
        lambda x: f"Payroll for {x.start_iso} to {x.end_iso} closes this week. Can you work out the overtime for {x.dept} from their "
                  f"approved timesheets and add it to the pay run? Today is {x.today}.",
        lambda x: f"Please calculate the overtime for {x.dept} for the pay period ending {x.end} and post it to the "
                  f"draft pay run. Today is {x.today}.",
    ],
    "onboarding": [
        lambda x: f"{x.name} starts on {x.start} as {'our new ' if x.lead else ''}{x.title} in {x.dept}. Could you run the "
                  f"onboarding checklist for them? Today is {x.today}.",
        lambda x: f"New hire coming: {x.name}, {x.title}, {x.dept}, first day {x.start_short}"
                  f"{' (fully remote)' if x.remote else ''}. Please get everything on the onboarding checklist done. Today is {x.today}.",
    ],
    "offboarding-discharge": [
        lambda x: f"We had to let {x.name} in {x.dept} go, effective at the end of today's workday, so today is "
                  f"{x.ref}'s last day. Can you handle the offboarding? Today is {x.today}.",
        lambda x: f"{x.name} ({x.dept}) is being terminated as of the end of the workday today; today is the last day. "
                  f"Please run the offboarding. It's {x.today}.",
    ],
    "offboarding-resign": [
        lambda x: f"{x.name} in {x.dept} resigned. {x.ref} gave notice on {x.notice} and the last day is "
                  f"{x.last}. Please take care of the offboarding. Today is {x.today}.",
        lambda x: f"Resignation to process: {x.name}, {x.dept}. Notice came in on {x.notice}; last day "
                  f"{x.last_short}. Could you do the offboarding? Today is {x.today}.",
    ],
}
