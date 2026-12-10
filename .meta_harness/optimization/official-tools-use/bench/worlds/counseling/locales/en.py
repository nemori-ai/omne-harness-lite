"""English texts of the counselling world (the reference locale).

Every locale module defines the same names with the same shapes; generator.py reads only these names. Machine values
(record ids, enum codes such as `urgent` or `phq9-item9`, severity bands, the rota weekdays, the `service` values)
stay ASCII and are not defined here. Scoring and escalation rules are code in generator.py and are the same in every
language; the handbook below is their written form.

The PHQ-9 and GAD-7 item text here is the original English wording (PHQ Screeners site terms: content "free for
download and use", read 2026-12-10; v1 also cited Pfizer's "No permission required to reproduce, translate, display or
distribute").
Other locales use neutral paraphrases written for this world, not the official translations.
"""

LANG = "en"

# ---------------------------------------------------------------- people
# FIRST: (given name, ASCII form for e-mail addresses, "f" or "m"). LAST: one entry per family name; surname() turns an
# entry and a gender into (written surname, ASCII form).
FIRST = [("Amara", "amara", "f"), ("Ben", "ben", "m"), ("Chloe", "chloe", "f"), ("Daniel", "daniel", "m"),
         ("Elif", "elif", "f"), ("Farah", "farah", "f"), ("George", "george", "m"), ("Hannah", "hannah", "f"),
         ("Isaac", "isaac", "m"), ("Jasmine", "jasmine", "f"), ("Kofi", "kofi", "m"), ("Leah", "leah", "f"),
         ("Marcus", "marcus", "m"), ("Nadia", "nadia", "f"), ("Oliver", "oliver", "m"), ("Priya", "priya", "f"),
         ("Quentin", "quentin", "m"), ("Rosa", "rosa", "f"), ("Samir", "samir", "m"), ("Tara", "tara", "f"),
         ("Usman", "usman", "m"), ("Vera", "vera", "f"), ("Wesley", "wesley", "m"), ("Ximena", "ximena", "f"),
         ("Yusuf", "yusuf", "m"), ("Zoe", "zoe", "f"), ("Aiden", "aiden", "m"), ("Bethan", "bethan", "f"),
         ("Callum", "callum", "m"), ("Dana", "dana", "f"), ("Ewan", "ewan", "m"), ("Fiona", "fiona", "f"),
         ("Grace", "grace", "f"), ("Harvey", "harvey", "m"), ("Imogen", "imogen", "f"), ("Jonah", "jonah", "m"),
         ("Keira", "keira", "f"), ("Liam", "liam", "m"), ("Maya", "maya", "f"), ("Noah", "noah", "m"),
         ("Orla", "orla", "f"), ("Pavel", "pavel", "m"), ("Rhys", "rhys", "m"), ("Sana", "sana", "f"),
         ("Theo", "theo", "m"), ("Uma", "uma", "f"), ("Victor", "victor", "m"), ("Willow", "willow", "f"),
         ("Aaliyah", "aaliyah", "f"), ("Bilal", "bilal", "m"), ("Carmen", "carmen", "f"), ("Declan", "declan", "m"),
         ("Esme", "esme", "f"), ("Femi", "femi", "m"), ("Hugo", "hugo", "m"), ("Ines", "ines", "f"),
         ("Joel", "joel", "m"), ("Kiran", "kiran", "m"), ("Lucia", "lucia", "f"), ("Mei", "mei", "f")]
LAST = [(n, n.lower()) for n in [
    "Abara", "Bennett", "Chowdhury", "Doyle", "Ekwueme", "Fraser", "Gallagher", "Hussain", "Iqbal", "Jensen",
    "Kowalski", "Lindqvist", "Mensah", "Novak", "Okafor", "Patel", "Quinn", "Rahman", "Sandoval", "Thompson",
    "Underwood", "Varga", "Whitaker", "Xu", "Yildiz", "Zielinski", "Ahmed", "Brennan", "Castillo", "Dunn",
    "Evans", "Farouk", "Griffiths", "Hale", "Ivanova", "Jarvis", "Kaur", "Lopez", "Morgan", "Nakamura", "Osei",
    "Price", "Reid", "Silva", "Tanaka", "Ueda", "Vaughan", "Walsh", "Young", "Zhang"]]


def surname(entry, gender):
    return entry


def full_name(first, last):
    """The name as people write it in running text and on forms."""
    return f"{first} {last}"


def phone(rng):
    return f"07{rng.randint(100000000, 999999999)}"


# Clinician roles, in this order: clinical lead, two psychological wellbeing practitioners (step 2), two CBT
# therapists (step 3), one counsellor.
ROLES = ["clinical lead", "psychological wellbeing practitioner", "psychological wellbeing practitioner",
         "CBT therapist", "CBT therapist", "counsellor"]
CITIES = ["Leeds", "Glasgow", "Bristol", "Norwich", "Cardiff", "Belfast", "Aberdeen", "Exeter"]

# 服务区域：封闭的名单，搬家的去处（CITIES）全在名单之外
SERVICE_AREA = ['Truro', 'Falmouth', 'Penzance', 'St Austell', 'Newquay', 'Bodmin', 'Camborne', 'Redruth']
SERVICE_AREA_TEXT = 'Our service area is these towns and no others: {towns}. A client who now lives anywhere else has moved out of our area.'.format(towns=', '.join(SERVICE_AREA))

# ---------------------------------------------------------------- dates

WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]


def date(day):
    """A date written out, with the year (forms, letters)."""
    return f"{day.day} {MONTHS[day.month - 1]} {day.year}"


def long_date(day):
    """A date with its weekday, as in "Today is ..."."""
    return f"{WEEKDAYS[day.weekday()]} {day.day} {MONTHS[day.month - 1]} {day.year}"


def short_date(day):
    """Day and month only (a booked session a few days ahead)."""
    return f"{day.day} {MONTHS[day.month - 1]}"


# ---------------------------------------------------------------- questionnaires
# OPTIONS score 0, 1, 2, 3 in this order. DIFFICULTY is PHQ-9 item 10 (not scored).

STEM = "Over the last 2 weeks, how often have you been bothered by any of the following problems?"
OPTIONS = ["Not at all", "Several days", "More than half the days", "Nearly every day"]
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
SAFETY = [("S1", "In the past month, have you made any plans to end your life?"),
          ("S2", "Have you ever tried to end your life?"),
          ("S3", "Do you have access to anything you have thought about using to harm yourself?")]
YES, NO = "Yes", "No"

FORM = {"intake": "Intake questionnaire", "progress": "Session questionnaires", "safety": "Safety questions",
        "safety_instructions": "Please answer every question."}
CSV_HEADER = ["respondent_name", "date_of_birth", "completed_on", "section", "item", "question", "answer"]


def form_md_header(title, name, dob, completed):
    return [f"# {title}", "", f"Name: {name}", f"Date of birth: {dob}", f"Completed: {completed}", ""]


# ---------------------------------------------------------------- clinical wording
# INTERVENTIONS: code -> (title, two ways clinicians write it in notes). Codes are fixed; the handbook lists both.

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
# How a clinician's note states each risk level (the rubric in the session record standard decides the level).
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
CALL_DURATIONS = {15: ["15 minutes", "a quarter of an hour"], 20: ["20 minutes", "20 min"], 30: ["30 minutes", "half an hour"]}
PROBLEMS = ["low mood after redundancy", "worry about health", "panic attacks on public transport",
            "low mood and withdrawal since a bereavement", "generalised worry about work and money",
            "social anxiety at work", "low mood and poor sleep after a breakup", "stress and worry about caring duties"]
# Session summaries: a record's `summary` field, and a fragment rough_note() puts into a sentence.
CONTENT = ["talked through a difficult week at work", "reviewed how the week went and what helped",
           "went over the homework from last time", "discussed a row with their partner and how it left them feeling",
           "talked about avoiding friends lately", "reviewed sleep over the past fortnight"]
HOMEWORK = ["Two thought records before next session.", "Schedule three rewarding activities and rate mood.",
            "Practise breathing exercise twice a day.", "Keep the sleep diary going.",
            "One step up the exposure hierarchy (bus ride, two stops).", "Use worry time daily at 6pm."]
HISTORY_SUMMARY = {"dna": "Did not attend.", "cancelled-by-client": "Client cancelled.",
                   "cancelled-by-service": "Clinician unwell."}
FINAL_SESSION_SUMMARY = "reviewed progress over treatment and what has helped"
FINAL_SESSION_PLAN = "Keep using the staying-well plan; contact the GP or re-refer if things slip."
ITEM9_ALERT_SUMMARY = "PHQ-9 item 9 scored 1."
PRIOR_ALERT_OUTCOME = "Reviewed by duty clinician; safety plan in place."


def join_and(parts):
    return " and ".join(parts)


def next_phrase(nxt):
    """nxt is None (no further session), "week" (same time next week) or the date of the next session."""
    if nxt is None:
        return "No further sessions booked - that was our last one."
    if nxt == "week":
        return "Next session same time next week."
    return f"Booked again for {short_date(nxt)}."


def rough_note(style, p, yesterday, mod, dur, did, risk, summary, plan, nxt):
    """A clinician's rough session note in one of three styles (0, 1, 2). p: first, last, full, gender."""
    when = "Yesterday" if yesterday else "Today"
    first = p["first"]
    if style == 0:
        return (f"{when} - {first}, {mod}, {dur}.\n{summary.capitalize()}. Did {did}.\n"
                f"Risk: {risk}.\nHomework: {plan}\n{nxt}\n")
    if style == 1:
        return (f"{first} ({when.lower()}): {dur} {mod}.\n- {summary}\n- used {did}\n- {risk}\n"
                f"- homework: {plan}\n- {nxt}\n")
    return (f"Session notes, {when.lower()}. Saw {first} {mod} for {dur}. We {summary}, then did {did}. "
            f"On risk, {risk}. Agreed homework: {plan} {nxt}\n")


# ---------------------------------------------------------------- what the oracle writes into free-text fields

WHAT = {"intake": "Intake form", "progress": "Session questionnaires", "session": "Session record"}


def what_phone(instrument):
    return f"Phone {instrument}"


def alert_summary(what, reasons):
    return f"{what}: {', '.join(reasons)}."


def crisis_reason(what):
    return f"Risk on {what.lower()}; crisis assessment needed today."


def step_up_reason(what):
    return f"Scores above step-up threshold on {what.lower()}."


def dna_summary(slot):
    return f"Did not attend the {slot} appointment; no contact from client."


DNA_REVIEW_REASON = "two consecutive DNAs"


def cancel_client_summary(slot):
    return f"Client rang to cancel the {slot} session."


def cancel_service_summary(slot):
    return f"{slot} session cancelled by the service: clinician off sick."


def followed_up(lead):
    return f"Followed up by {lead}; no ongoing risk."


TREATMENT_COMPLETED = "Treatment completed."
WITHDREW_SUMMARY = "Client asked by email to stop sessions."


def moved_summary(city):
    return f"Client moved to {city}."


ALERT_OUTCOMES = ["Client contacted by phone; safety plan reviewed; no further action needed.",
                  "Phoned client: safe, coping, knows how to reach the crisis line."]
CALL_SUMMARY = "Follow-up call about the open risk alert."
CALL_PLAN = "Keep the next session as booked."


def void_reason(item):
    return f"Item {item} entered incorrectly."


# ---------------------------------------------------------------- files in the working directory

def inbox_path(kind, p, day=None, fmt=None):
    """kind: intake, measures (fmt and day), notes, call (day), email."""
    if kind == "intake":
        return f"inbox/intake-{p['last'].lower()}-{day.isoformat()}.{fmt}"
    if kind == "measures":
        return f"inbox/measures-{p['last'].lower()}-{day.isoformat()}.{fmt}"
    if kind == "notes":
        return f"inbox/notes-{p['first'].lower()}-{day.isoformat()}.txt"
    if kind == "call":
        return f"inbox/call-{p['first'].lower()}-{day.isoformat()}.txt"
    return f"inbox/email-{p['last'].lower()}.txt"


def withdraw_email(p, email, told):
    return (f"From: {email}\nDate: {long_date(told)}\nSubject: Stopping sessions\n\n"
            f"Hi,\n\nThanks for all your help so far, but I've decided to stop coming to sessions for now. "
            f"Please close my case.\n\n{p['first']}\n")


def call_note(p, duration, risk, did, outcome, booked):
    return (f"Call with {p['full']} today, {duration} by phone, following up the alert.\nRisk: {risk}.\nWe did {did}.\n"
            f"Outcome for the alert: {outcome}\nPlan: keep the next session as booked ({short_date(booked)}).\n")


# ---------------------------------------------------------------- requests (what the user types)
# p: first, last, full, gender. today: long_date(today). v: which variant. The counts per family are fixed in
# generator.py (REQUEST_VARIANTS); every locale writes the same number.

def request_intake(v, p, path, overnight, today):
    when = " overnight" if overnight else " this morning"
    return [
        f"{p['full']}'s intake questionnaire came in{when} - it's in {path}. Can you score it, get it onto their case, "
        f"and action anything the risk protocol says needs actioning? Today is {today}.",
        f"New intake form for {p['full']} at {path}. Please score it, record it on their record, and follow our risk "
        f"protocol if anything flags. Today is {today}.",
        f"Could you process the intake form in {path}? It's {p['full']}'s. Score both questionnaires, put them on the "
        f"case and do whatever the risk protocol says. Today's date is {today}.",
    ][v]


def request_progress(v, p, path, today):
    return [
        f"{p['full']} filled in their session questionnaires before today's appointment ({path}). "
        f"Please add them to their case and check them against the risk protocol. Today is {today}.",
        f"Can you score and record the PHQ-9 and GAD-7 that {p['full']} did today? They're in "
        f"{path}. Follow the risk protocol if needed. It's {today}.",
    ][v]


def request_phone(v, p, instrument, answers, today):
    """answers: the OPTIONS labels in item order."""
    words = "; ".join(a.lower() for a in answers)
    return [
        f"I've just done a {instrument} with {p['full']} over the phone. Their answers, in item "
        f"order: {words}. Can you score it, add it to their case and follow the risk protocol? Today is {today}.",
        f"{instrument} by phone with {p['full']} just now - answers for items 1 to {len(answers)}: "
        f"{words}. Please record it on their case and do whatever the risk protocol says. It's {today}.",
    ][v]


def request_session(v, p, path, yesterday, today):
    when = "yesterday" if yesterday else "today"
    return [
        f"I saw {p['full']} {when} - my rough notes are in {path}. "
        f"Can you write them up as a proper session record on their case? Today is {today}.",
        f"Please file my session with {p['full']} from {when} "
        f"(rough notes: {path}) as a session record. Today is {today}.",
    ][v]


def request_dna(v, p, slot, today):
    return [
        f"{p['full']} didn't turn up to their {slot} appointment today. Please log it and do "
        f"whatever the DNA policy says. Today is {today}.",
        f"No-show from {p['full']} at {slot} today. Can you record it and follow the DNA policy? "
        f"It's {today}.",
    ][v]


def request_cancel_client(v, p, slot, today):
    return [
        f"{p['full']} rang this morning to cancel today's {slot} session. Can you log that on "
        f"their case? Today is {today}.",
        f"Can you record that {p['full']} called to cancel their {slot} appointment today? "
        f"It's {today}.",
    ][v]


def request_cancel_service(clinician, people, today):
    """clinician: name, gender. people: two (slot, p) pairs in time order."""
    (s1, p1), (s2, p2) = people
    return (f"It's {clinician['name']} - I'm off sick today, so please cancel my {s1} with {p1['full']} and my "
            f"{s2} with {p2['full']}, and log both on their cases. Today is {today}.")


def discharge_extra_alert(raised, lead):
    """raised: long_date of the alert; lead: the clinician who followed it up."""
    return (f" The risk alert from {raised} was followed up by {lead} and there is no ongoing risk, so that "
            f"can be resolved.")


DISCHARGE_EXTRA_MEASURES = " They also did their final questionnaires today - they're in the inbox folder too."


def request_discharge(p, path, extra, today):
    return (f"Today was my last session with {p['full']} - notes are in {path}. Please write "
            f"the session up and discharge them, treatment completed.{extra} Today is {today}.")


def request_withdraw_email(v, p, path, today):
    return [
        f"{p['full']} emailed to say they want to stop (email saved in {path}). Please close "
        f"their case following the discharge procedure. Today is {today}.",
        f"Can you discharge {p['full']}? Their email asking to stop is in {path}. Today is "
        f"{today}.",
    ][v]


def request_moved(p, told, city, today):
    return (f"{p['full']} phoned on {told} to say they've moved to {city} for a new "
            f"job and can't carry on with us. Please close their case following the discharge procedure. Today is "
            f"{today}.")


def request_alert(v, p, raised, path, today):
    return [
        f"I phoned {p['full']} back about the risk alert from {raised} - call notes are in "
        f"{path}. Can you close the alert off and log the call on their case? Today is {today}.",
        f"Follow-up call done with {p['full']} for their open risk alert (notes: {path}). Please "
        f"resolve the alert with the outcome and record the call as a session. It's {today}.",
    ][v]


def request_correction(v, p, instrument, item, wrong, right, today):
    """wrong, right: OPTIONS labels."""
    return [
        f"I entered {p['full']}'s {instrument} this morning but put item {item} down as "
        f"\"{wrong.lower()}\" - it should have been \"{right.lower()}\". Can you correct it? "
        f"Today is {today}.",
        f"Small fix please: on {p['full']}'s {instrument} from today, item {item} should be "
        f"\"{right.lower()}\", not \"{wrong.lower()}\". Today is {today}.",
    ][v]


# ---------------------------------------------------------------- the service handbook

def handbook(bands):
    """bands: generator.BANDS, {instrument: [(low, high, casebook value)]}. Returns {path: text}."""
    phq = "\n".join(f"{i}. {q}" for i, q in enumerate(PHQ9, 1))
    gad = "\n".join(f"{i}. {q}" for i, q in enumerate(GAD7, 1))
    options = "\n".join(f"| {o} | {i} |" for i, o in enumerate(OPTIONS))
    band_rows = lambda inst: "\n".join(f"| {lo}-{hi} | {label} |" for lo, hi, label in bands[inst])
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
{band_rows("PHQ-9")}

## GAD-7 (anxiety)

"{STEM}"

{gad}

The total is the sum of the seven items (0 to 21).

| Total | Severity band (casebook value) |
| --- | --- |
{band_rows("GAD-7")}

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
self-help (case service `step-2 guided self-help`), refer to step-3 CBT (`step-3-cbt`) with priority `routine`. Do
not make this referral when a crisis referral is made for the same form: the crisis team decides the next step.
Cases already in step-3 CBT (`step-3 CBT`) or counselling (`counselling`) are not stepped up.

## 5. Nothing else

If no finding applies, do not raise an alert or make a referral.
"""
    notes = f"""# Session record standard

Session records go on the client's current case. File one in these cases, and only these:

1. A booked session that took place: file it from the clinician's notes, with attendance `attended`.
2. A booked session that was missed or cancelled: attendance `dna`, `cancelled-by-client` or `cancelled-by-service`. A call or message that cancels a session is logged as that session's cancellation, not as a separate record.
3. A clinical phone call that is not a booked session, for example following up a risk alert: attendance `attended`, modality `phone`.

Do not file a session record for:

- a questionnaire completed outside a session (online, on a form before an appointment, or given by phone): record the questionnaire only;
- a message or call in which the client stops treatment or says they have moved: closing the case records it;
- other administrative messages.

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
    cases = f"""# Case management guide

## 1. Missed appointments (DNA policy)

Log a missed appointment as a session record with attendance `dna`. Then look at the case's session records in date
order and leave out cancellations (by the client or by us). If the last two remaining records are both DNAs, put the
case on review: set its status to `review` with the reason "{DNA_REVIEW_REASON}". The allocated clinician then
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

   {SERVICE_AREA_TEXT}

3. Final scores: `final_phq9` and `final_gad7` are the most recent PHQ-9 and GAD-7 totals recorded on the case
   (by administration date). If the client completes questionnaires at the last session, record them first.
4. `closed_on` is the date of the last contact: the final session, or the day the client told us they want to stop.
5. If there was a final session, file its session record before closing the case.
"""
    return {"handbook/measures.md": measures, "handbook/risk-protocol.md": protocol,
            "handbook/session-records.md": notes, "handbook/case-management.md": cases}
