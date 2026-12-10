"""语言包的机械自检：python -I l10n/check.py <语言>…（在世界目录下跑，不给语言就查全部）。

查的是会让题出错或不自然地露馅的地方：结构与英文包一致（gen.pack 已查键与表长）、模板的占位符与英文包相同、发版说明
每句都过业务系统按这种语言的风格指南做的检查、规程保留了英文版里的每个枚举值（反引号里的）、文件名与名字可用、
节假日是工作日、文字是 NFC。语义与地道与否不在这里，靠人或模型读。退出码是有问题的语言数。
"""

import datetime as dt
import importlib.util
import re
import string
import sys
import unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent


def _load(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


G = _load("otu_po_gen", "gen.py")
S = G.S
EN = G.EN
SAME = {"name_lc": "name", "title_lc": "title", "Reason": "reason", "s1": "d1", "s2": "d2"}  # 同一个事实的两种写法
KW = {"dash": "D", "tiles": "T", "week": "W", "eid": "EXP-001", "name": "N", "name_lc": "n", "started": "S", "date": "D",
      "n": 3, "team": "T", "key": "WEB-123", "title": "T", "title_lc": "t", "old": 44, "new": 45, "rid": "5.14", "sign": "S",
      "reason": "r", "Reason": "R", "cname": "C", "path": "campaigns/x.md", "d1": "a", "d2": "b", "s1": "a", "s2": "b"}


def fields(template):
    return {SAME.get(f, f) for _, f, _, _ in string.Formatter().parse(template) if f}


def texts(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for v in obj.values():
            yield from texts(v)
    elif isinstance(obj, (list, tuple)):
        for v in obj:
            yield from texts(v)


def check(lang):
    bad = []
    try:
        L = G.pack(lang)
    except Exception as exc:
        return [f"structure: {exc}"]
    if L.LANG != lang:
        bad.append(f"LANG is {L.LANG!r}")
    # templates
    for name in [n for n in dir(EN) if n.startswith("REQ_")]:
        mine, ref = getattr(L, name), getattr(EN, name)
        pairs = [(f"{name}[{k}][{i}]", a, b) for k in ref for i, (a, b) in enumerate(zip(mine[k], ref[k]))] \
            if isinstance(ref, dict) else [(f"{name}[{i}]", a, b) for i, (a, b) in enumerate(zip(mine, ref))]
        for where, a, b in pairs:
            if fields(a) != fields(b):
                bad.append(f"{where}: placeholders {sorted(fields(a))}, en has {sorted(fields(b))}")
            try:
                a.format(**KW)
            except Exception as exc:
                bad.append(f"{where}: {type(exc).__name__} {exc}")
    for k, tpl in L.RELEASE_CAMPAIGNS.items():
        if fields(tpl) != fields(EN.RELEASE_CAMPAIGNS[k]):
            bad.append(f"RELEASE_CAMPAIGNS[{k}]: placeholders differ from en")
    for k, (cname, sname, crit, slug) in L.BRIEFS.items():
        if fields(crit) != fields(EN.BRIEFS[k][2]):
            bad.append(f"BRIEFS[{k}] criteria: placeholders {sorted(fields(crit))}, en has {sorted(fields(EN.BRIEFS[k][2]))}")
        if "/" in slug or " " in slug or not slug:
            bad.append(f"BRIEFS[{k}] slug {slug!r}: no slashes or spaces")
        for e in re.findall(r"\b[a-z]+_[a-z_]+\b", EN.BRIEFS[k][2]):
            if e not in crit:
                bad.append(f"BRIEFS[{k}] criteria: lost the event name {e}")
    # tickets and release notes
    titles = [t for t, _ in L.BANK.values()]
    if len(set(titles)) != len(titles):
        bad.append("BANK: titles are not distinct")
    for key, (title, note) in L.BANK.items():
        if not title.strip():
            bad.append(f"BANK[{key!r}]: empty title")
        if bool(note) != bool(EN.BANK[key][1]):
            bad.append(f"BANK[{key!r}]: has a note iff en has one")
        if note:
            for p in S.note_problems(" ".join(S.nfc(note).split()), lang):
                bad.append(f"BANK[{key!r}] note {note!r}: {p}")
        if any(re.search(rf"(?<![A-Za-z]){c}(?![A-Za-z])", title, re.I) for c in S.CODENAMES):
            bad.append(f"BANK[{key!r}]: codename in the title")
    for phase in L.PHASES.values():
        if not phase.strip():
            bad.append("PHASES: empty phase")
    # feedback
    seen = set()
    for key, fb in L.FEEDBACK.items():
        for t in fb:
            if t in seen:
                bad.append(f"FEEDBACK[{key!r}]: duplicate text")
            seen.add(t)
    # people
    ascii_first = [f[1] for f in L.FIRST]
    if len(set(ascii_first)) != 50 or len({f[0] for f in L.FIRST}) != 50:
        bad.append("FIRST: names and their ASCII forms must be 50 distinct values")
    calls = set()
    for f in L.FIRST:
        if f[2] not in ("m", "f"):
            bad.append(f"FIRST {f}: gender is m or f")
        for last in L.LAST[:3] + L.LAST[-3:]:
            w = L.person(f, last)
            if set(w) != {"name", "id", "call", "sign", "gender"}:
                bad.append(f"person(): keys {sorted(w)}")
                break
            if not re.fullmatch(r"[a-z]+(?:[.-][a-z]+)*", w["id"]):
                bad.append(f"person {w['name']}: id {w['id']!r} is lowercase ASCII letters with dots")
            if last is L.LAST[0]:
                calls.add(w["call"])
    # holidays
    for d, name in L.HOLIDAYS:
        day = dt.date.fromisoformat(d)
        if day.weekday() >= 5:
            bad.append(f"HOLIDAYS {d} falls on a weekend")
        if not name.strip():
            bad.append(f"HOLIDAYS {d}: empty name")
    # calendar and formatting functions
    some = [dt.date(2026, 11, 23), dt.date(2026, 12, 4), dt.date(2027, 1, 8)]
    for d in some:
        for fn in ("nice", "short", "full_date", "month", "week"):
            if not getattr(L, fn)(d).strip():
                bad.append(f"{fn}({d}) is empty")
        L.dated("X", d), L.segment_name("X", d)
    line = L.today_line(dt.date(2026, 11, 16))
    if "16" not in line or not line.strip():
        bad.append(f"today_line() lost the day: {line!r}")
    for items in (["A"], ["A", "B"], ["A", "B", "C"]):
        if not all(i in L.join(items) for i in items):
            bad.append(f"join({items}) loses an item")
    L.req_tile_mixed("D", [], ["M"], "w", "m"), L.req_tile_mixed("D", ["A", "B"], ["M", "N"], "w", "m")
    brief = L.brief("CNAME", "AUTHOR", "TEAM", "email", some[0], None, "SEGNAME", "CRIT")
    for must in ("CNAME", "AUTHOR", "email", "SEGNAME", "CRIT"):
        if must not in brief:
            bad.append(f"brief() lost {must}")
    if "5.14" not in L.brief("C", "A", "T", "push", some[0], "5.14", "S", "X"):
        bad.append("brief() lost the release")
    path = L.brief_path("slug")
    if not (path.startswith("campaigns/") and path.endswith(".md") and "slug" in path and path.count("/") == 1):
        bad.append(f"brief_path(): {path!r}")
    for fn, args in (("description", ("T", "Falcon")), ("piece", ("T", "P")), ("bug_report", ("T",)),
                     ("hypothesis", ("N", "M")), ("rollout_title", ("N",)), ("remove_title", ("N",)),
                     ("decision_note", ("ship",)), ("annotation", (10, 5, "country", "IN")),
                     ("incident_title", ("2026-11-02", "country", "IN")), ("audience_of", ("N",)), ("planned", ("N",)),
                     ("countries", (["DE", "FR"],))):
        out = getattr(L, fn)(*args)
        need = {"annotation": ("10", "5", "IN"), "incident_title": ("IN",), "decision_note": ("ship",),
                "countries": ("DE", "FR")}.get(fn, args)
        if not all(str(a) in out for a in need):
            bad.append(f"{fn}{args}: lost an argument: {out!r}")
    if "Falcon" not in L.description("T", "Falcon") or L.description("T", None) == L.description("T", "Falcon"):
        bad.append("description(): code handling")
    # documents
    names = [n for n, _ in L.DOCS.values()]
    if len(set(names)) != 9:
        bad.append("DOCS: nine distinct file names")
    for key, (name, text) in L.DOCS.items():
        if "/" in name or not name.endswith(".md") or " " in name:
            bad.append(f"DOCS[{key}] file name {name!r}")
        want = set(re.findall(r"`([^`]+)`", EN.DOCS[key][1]))
        have = set(re.findall(r"`([^`]+)`", text))
        if want - have:
            bad.append(f"DOCS[{key}]: lost enum values {sorted(want - have)}")
        if "官方" in text or "Tools" in text:
            bad.append(f"DOCS[{key}]: mentions tools")
    if L.DOCS["planning"][1].count("{holidays}") != 1:
        bad.append("DOCS[planning]: {holidays} exactly once")
    if L.DASHBOARDS["DB-HEALTH"] not in L.DOCS["runbook"][1]:
        bad.append("DOCS[runbook]: must name the DB-HEALTH dashboard exactly as DASHBOARDS says")
    if L.DOCS["metrics"][0] not in L.DOCS["runbook"][1]:
        bad.append("DOCS[runbook]: must point to the metric definitions file by its name")
    style = L.DOCS["style"][1]
    if str(S.NOTE_STYLE[lang]["limit"]) not in style or not all(c in style for c in S.CODENAMES):
        bad.append("DOCS[style]: must state the length limit and list all codenames")
    if any(EN.METRICS[m] == L.METRICS[m] for m in ("dau", "trial_conversion")) and lang != "en":
        bad.append("METRICS: looks untranslated")
    # NFC everywhere
    for name in dir(L):
        if name.isupper():
            for t in texts(getattr(L, name)):
                if unicodedata.normalize("NFC", t) != t:
                    bad.append(f"{name}: text not NFC: {t[:40]!r}")
                    break
    return bad


if __name__ == "__main__":
    langs = sys.argv[1:] or G.LANGS
    failing = 0
    for lang in langs:
        problems = check(lang)
        print(f"{lang}: {'ok' if not problems else f'{len(problems)} problems'}")
        for p in problems[:60]:
            print("  -", p)
        failing += bool(problems)
    sys.exit(failing)
