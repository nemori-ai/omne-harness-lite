"""核对一种语言的语言包与手册，再按这种语言每个家族造一题、跑一遍入候选的三道门。

用法（在 bench/ 下）：~/.cache/otu/venvs/people-ops/bin/python -I worlds/people-ops/check_lang.py <语言> [--show]
--show 把每个家族的一条请求、一份面试笔记与几条工单打印出来，供母语读者通读。退出码非零表示有问题。
"""

import importlib.util
import re
import sys
import unicodedata
from datetime import date
from pathlib import Path
from random import Random
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
BENCH = HERE.parent.parent


def _load(name, path):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, path)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


S = _load("otu_people_system", HERE / "system.py")
LANG = _load("otu_people_lang", HERE / "lang.py")
GEN = _load("otu_people_gen", HERE / "gen.py")
problems = []


def bad(msg):
    problems.append(msg)


def ns(gender="m", **kw):
    return SimpleNamespace(**kw, g=lambda m_, f_: f_ if gender == "f" else m_)


def text_ok(where, text):
    if not isinstance(text, str) or not text.strip():
        bad(f"{where}: empty or not text")
    elif "{" in text or "}" in text or "None" in text:
        bad(f"{where}: leftover placeholder in {text[:120]!r}")


def numbers(text):
    """一份文档里出现的数（日期的月份等多出来的不算错，少了才算）。"""
    t = S.ascii_digits(unicodedata.normalize("NFKC", text))
    t = re.sub(r"(?<=\d)[   ](?=\d{3}\b)", "", t)
    out = set()
    for tok in re.findall(r"\d+(?:[.,]\d+)*", t):
        if re.fullmatch(r"\d{1,3}(,\d{3})+", tok):
            tok = tok.replace(",", "")
        tok = tok.replace(",", ".")
        out.add(tok if "." in tok else str(int(tok)))
    return out


def check_pack(L, show):
    rng = Random(7)
    people = [L.person(rng) for _ in range(300)]
    for p in people[:50]:
        if set(p) != {"name", "gender", "email", "ref", "sign"} or p["gender"] not in ("f", "m"):
            bad(f"person() returns {p}")
        if not re.fullmatch(r"[a-z0-9]+([.\-][a-z0-9]+)*", p["email"]):
            bad(f"person email is not plain ASCII: {p['email']!r}")
    if len({p["name"] for p in people}) < 150:
        bad("person(): fewer than 150 different names in 300 draws; add names")
    for g in ("f", "m"):
        if not any(p["gender"] == g for p in people):
            bad(f"person(): no gender {g}")
    days = [date(2027, 1, 4), date(2027, 2, 15), date(2027, 3, 6), date(2027, 12, 31)]
    for day in days:
        for txt in (L.long_date(day), L.long_date(day, False), L.short_date(day)):
            text_ok("dates", txt)
    names = [p["name"] for p in people[:2]]
    text_ok("join", L.join([L.honor(x) for x in names]))
    for x in names:
        text_ok("slug", L.slug(x))
        if "/" in L.slug(x):
            bad("slug() makes a slash")
    contexts = {
        "panel-schedule": [dict(who=L.join([L.honor(names[0])]), n=1), dict(who=L.join([L.honor(x) for x in names]), n=2)],
        "screening": [{}], "sourcing": [{}], "policy-question": [{}],
        "debrief": [dict(cand=L.honor(names[0]), ref=people[0]["ref"], folder=L.NOTES_FOLDER)],
        "leave-requests": [dict(dept=L.DEPT["Customer Support"])],
        "timesheet-review": [dict(dept=L.DEPT["Warehouse Operations"], start_iso="2027-01-10", end_iso="2027-01-23",
                                  end=L.long_date(date(2027, 1, 23), False))],
        "overtime-pay": [dict(dept=L.DEPT["Warehouse Operations"], start_iso="2027-01-10", end_iso="2027-01-23",
                              end=L.long_date(date(2027, 1, 23), False))],
        "onboarding": [dict(name=L.honor(names[0]), title=L.TITLE["Support Specialist"], dept=L.DEPT["Customer Support"],
                            lead=lead, remote=remote, start=L.long_date(days[1]), start_short=L.long_date(days[1], False))
                       for lead in (False, True) for remote in (False, True)],
        "offboarding-discharge": [dict(name=L.honor(names[0]), ref=people[0]["ref"], dept=L.DEPT["Sales"], notice=None,
                                       last=L.long_date(days[2]), last_short=L.long_date(days[2], False))],
        "offboarding-resign": [dict(name=L.honor(names[0]), ref=people[0]["ref"], dept=L.DEPT["Sales"],
                                    notice=L.long_date(days[1], False), last=L.long_date(days[2]),
                                    last_short=L.long_date(days[2], False))],
    }
    for family, templates in L.REQUEST.items():
        for k, tpl in enumerate(templates):
            for ctx in contexts[family]:
                for g in ("f", "m"):
                    full = dict(title=L.TITLE["Warehouse Associate"], req="R-1234", today=L.long_date(days[0]))
                    full.update(ctx)
                    try:
                        text = tpl(ns(g, **full))
                    except Exception as exc:
                        bad(f"REQUEST[{family!r}][{k}] fails: {type(exc).__name__}: {exc}")
                        continue
                    text_ok(f"REQUEST[{family!r}][{k}]", text)
                    if "R-1234" not in text and family not in ("leave-requests", "policy-question", "timesheet-review",
                                                                 "overtime-pay", "onboarding", "offboarding-discharge",
                                                                 "offboarding-resign"):
                        bad(f"REQUEST[{family!r}][{k}] drops the requisition id")
    rows = [(L.COMPETENCY[c], n, L.RATING[n], L.COMMENT[n][0]) for c, n in zip(list(L.COMPETENCY)[:4], (4, 3, 2, 1))]
    for style in range(3):
        text = L.note(style, SimpleNamespace(cand=names[0], who=names[1], day_long=L.long_date(days[0], False),
                                             day_short=L.short_date(days[0]), rows=rows, rec=L.REC["strong-hire"]))
        text_ok(f"note style {style}", text)
        for c, n, w, _ in rows:
            if c not in text or w not in text:
                bad(f"note style {style} drops {c!r} or {w!r}")
    for kind, fn in L.CASE.items():
        for g in ("f", "m"):
            for rel_key, (rel, rel_g) in list(L.BEREAVE.items()):
                x = ns(g, sign=people[0]["sign"], hire=L.long_date(days[0], False), due=L.long_date(days[3], False),
                       rel=rel, rel_g=rel_g)
                try:
                    subject, variants = fn(x)
                except Exception as exc:
                    bad(f"CASE[{kind!r}] fails: {type(exc).__name__}: {exc}")
                    break
                text_ok(f"CASE[{kind!r}] subject", subject)
                for v in variants:
                    text_ok(f"CASE[{kind!r}]", v)
                    text_ok("case_body", L.case_body(v, x))
                if kind != "bereavement":
                    break
    for team, items in L.ESCALATION.items():
        for subject, body in items:
            text_ok(f"ESCALATION[{team!r}]", subject + body)
    text_ok("OLD_CASE", L.OLD_CASE[0] + L.OLD_CASE[1])
    for key, fn in L.MEETING.items():
        text_ok(f"MEETING[{key!r}]", fn(people[0]["ref"]))
    text_ok("SEAT", L.SEAT["Interviewer"].format(k=2))
    text_ok("LABELS", L.LABELS["out_of_office"].format(type=L.LABELS["leave_types"]["vacation"]))
    text_ok("LABELS", L.LABELS["interview"].format(kind=L.LABELS["interview_kinds"]["panel"], name=names[0]))
    for table in ("DEPT", "TITLE", "COMPETENCY", "KNOCKOUT", "HEADLINE", "EVENT", "PAY_NOTE", "RATING", "REC"):
        values = list(getattr(L, table).values())
        if len(set(values)) != len(values) and table not in ("TITLE", "HEADLINE"):
            bad(f"{table} has two keys with the same text")
        for v in values:
            text_ok(table, v)
    if len(set(L.COMPETENCY.values())) != len(L.COMPETENCY):
        bad("COMPETENCY has two keys with the same text")
    if show:
        print("\n== people:", ", ".join(f"{p['name']} ({p['gender']}, {p['email']}, ref {p['ref']})" for p in people[:6]))
        print("== dates:", " | ".join([L.long_date(days[0]), L.long_date(days[1], False), L.short_date(days[2])]))


def check_handbook(L, en):
    folder = HERE / "handbook" / L.CODE
    want = set(L.HANDBOOK_FILE.values())
    have = {p.name for p in folder.glob("*.md")} if folder.is_dir() else set()
    if have != want:
        bad(f"handbook/{L.CODE}/ has {sorted(have)}, HANDBOOK_FILE names {sorted(want)}")
        return
    for stem, fname in L.HANDBOOK_FILE.items():
        text = (folder / fname).read_text(encoding="utf-8")
        if unicodedata.normalize("NFC", text) != text:
            bad(f"{fname} is not NFC")
        source = (HERE / "handbook" / "en" / en.HANDBOOK_FILE[stem]).read_text(encoding="utf-8")
        clauses = lambda t: set(re.findall(r"(?<![A-Za-z0-9])[A-Z]{3,5}-\d+(?:\.\d+)?(?![0-9])", t))  # 韩语助词紧贴条款号
        if clauses(text) != clauses(source):
            bad(f"{fname}: clause ids differ: missing {sorted(clauses(source) - clauses(text))}, "
                f"extra {sorted(clauses(text) - clauses(source))}")
        codes = set(re.findall(r"`([^`]+)`", source)) - set(en.DESK_EXAMPLES)
        missing = sorted(c for c in codes if f"`{c}`" not in text)
        if missing:
            bad(f"{fname}: codes not kept in backticks: {missing}")
        lost = sorted(numbers(source) - numbers(text), key=lambda v: float(v))
        if lost:
            bad(f"{fname}: numbers of the English text are missing: {lost}")
        if stem == "onboarding-checklist":
            for k, v in L.DEPT.items():
                if k != "Executive" and v not in text:
                    bad(f"{fname}: department {v!r} (DEPT[{k!r}]) is not in the text")
        if stem == "leave-and-holiday-policy":
            for k in ("Finance", "Customer Support", "Warehouse Operations", "Sales"):
                if L.DEPT[k] not in text:
                    bad(f"{fname}: department {L.DEPT[k]!r} is not in the blackout table")
        if stem == "hiring-and-interview-policy":
            for w in list(L.RATING.values()) + list(L.REC.values()):
                if w not in text:
                    bad(f"{fname}: the word {w!r} that the interview notes use is not in the text")
        if stem == "hr-help-desk-guide":
            for ex, canon in zip(L.DESK_EXAMPLES, ("18 days", "4 weeks", "1250.00 USD")):
                if ex not in text:
                    bad(f"{fname}: answer example {ex!r} is not in the text")
                try:
                    if S.canon_answer(ex) != canon:
                        bad(f"answer example {ex!r} means {S.canon_answer(ex)!r} to the HR system, not {canon!r}")
                except ValueError as exc:
                    bad(f"the HR system rejects the answer example {ex!r}: {exc}")
            for w, canon in zip(L.YES_NO, ("yes", "no")):
                try:
                    if S.canon_answer(w) != canon:
                        bad(f"YES_NO {w!r} means {S.canon_answer(w)!r}")
                except ValueError:
                    bad(f"the HR system rejects {w!r} as {canon}")
                if w not in text:
                    bad(f"{fname}: the word {w!r} for {canon} is not in the text")


def check_generation(L, show):
    world = _load("otu_people_world", HERE / "world.py")
    validate = _load("otu_validate", BENCH / "data" / "validate.py")
    idx = LANG.LANGS.index(L.CODE)
    for family in GEN.FAMILIES:
        made = None
        for seed in range(idx, idx + 7 * 6, 7):
            params = {"family": family, "seed": seed, "generator": GEN.GEN_VERSION, "language": L.CODE}
            try:
                made = GEN.generate(params)
                break
            except ValueError as exc:
                if not str(exc).endswith("no instance") and "after 60 attempts" not in str(exc):
                    bad(f"{family} seed {seed}: {exc}")
                    break
        if made is None:
            bad(f"{family}: no instance in 6 seeds")
            continue
        sample = {"id": f"check/{family}/{seed}", "world": {"name": "people-ops", "params": params},
                  "oracle": {"kind": "actions", "steps": made["oracle"]}}
        result = validate.one(world, sample)
        if not result["ok"]:
            bad(f"{family} seed {seed}: gate failed: {result['reason']}")
        if show:
            print(f"\n== {family} (seed {seed}) gate {'ok' if result['ok'] else 'FAILED'}\n{made['request']}")
            for path, text in made["files"].items():
                if not path.startswith(L.HANDBOOK_FOLDER + "/"):
                    print(f"-- {path}\n{text}")
                    break
            for c in made["db"]["cases"]:
                print(f"-- case {c['id']} [{c['status']}] {c['subject']}\n{c['body']}")
            reasons = sorted({r["reason"] for r in made["db"]["leave_requests"] if r["reason"]})
            if reasons:
                print("-- leave reasons:", " | ".join(reasons))


def main():
    code = sys.argv[1]
    show = "--show" in sys.argv
    try:
        L = LANG.load(code)
    except ValueError as exc:
        print(exc)
        return 1
    en = LANG.load("en")
    check_pack(L, show)
    check_handbook(L, en)
    if not problems:
        check_generation(L, show)
    for p in problems:
        print("PROBLEM:", p)
    print(f"{code}: {'ok' if not problems else f'{len(problems)} problems'}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
