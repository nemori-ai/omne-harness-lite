"""People Ops 世界的语言包：l10n/<语言>.py 各一份，接口以 l10n/en.py 为准。

load(code) 载入并核对接口：名字齐、各张表的键与英文完全相同、每个家族至少一条请求模板。键缺了或多了直接报错，
所以生成器的英文取值（gen.py 的 DEPTS、REQS）一旦在某个语言包里查不到，造题时就失败，而不是静默留下英文。
"""

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
LANGS = ["en", "zh", "fr", "ru", "ar", "ja", "ko"]  # 优化协议 4.3 的七种文本语言；一题的语言是 LANGS[seed % 7]

DICTS = ("DEPT", "TITLE", "COMPETENCY", "KNOCKOUT", "HEADLINE", "SKILL", "SEAT", "EVENT", "LABELS", "PAY_NOTE",
         "LEAVE_REASON", "RATING", "REC", "COMMENT", "BEREAVE", "CASE", "ESCALATION", "MEETING", "HANDBOOK_FILE",
         "REQUEST")
FUNCS = ("person", "honor", "join", "slug", "long_date", "short_date", "note", "case_body")
VALUES = ("CODE", "OLD_CASE", "HANDBOOK_FOLDER", "NOTES_FOLDER", "DESK_EXAMPLES", "YES_NO")


def lang_of(seed):
    return LANGS[seed % len(LANGS)]


def _module(code):
    name = f"otu_people_l10n_{code}"
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / "l10n" / f"{code}.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


def load(code):
    if code not in LANGS:
        raise ValueError(f"unknown language {code!r}; languages are {', '.join(LANGS)}")
    pack, ref = _module(code), _module("en")
    problems = []
    for name in DICTS + FUNCS + VALUES:
        if not hasattr(pack, name):
            problems.append(f"missing {name}")
    if pack.CODE != code:
        problems.append(f"CODE is {pack.CODE!r}")
    for name in DICTS:
        if not hasattr(pack, name):
            continue
        got, want = getattr(pack, name), getattr(ref, name)
        if set(got) != set(want):
            problems.append(f"{name} keys differ: missing {sorted(set(want) - set(got), key=str)[:5]}, "
                            f"extra {sorted(set(got) - set(want), key=str)[:5]}")
    for sub in ("leave_types", "interview_kinds"):
        if hasattr(pack, "LABELS") and set(pack.LABELS.get(sub, {})) != set(ref.LABELS[sub]):
            problems.append(f"LABELS[{sub!r}] keys differ")
    if hasattr(pack, "LEAVE_REASON"):
        problems += [f"LEAVE_REASON[{k!r}] is empty" for k, v in pack.LEAVE_REASON.items() if not v]
    if hasattr(pack, "COMMENT"):
        problems += [f"COMMENT[{k}] needs at least one comment" for k, v in pack.COMMENT.items() if not v]
    if hasattr(pack, "ESCALATION"):
        problems += [f"ESCALATION[{k!r}] needs at least one case" for k, v in pack.ESCALATION.items() if not v]
    if hasattr(pack, "REQUEST"):
        problems += [f"REQUEST[{k!r}] needs at least one template" for k, v in pack.REQUEST.items() if not v]
    if problems:
        raise ValueError(f"language pack {code}: " + "; ".join(problems))
    return pack
