"""人力资源的造题来源：People Ops 世界（worlds/people-ops/）的十个题型家族，按种子出题。

HR 能收的可执行来源只有 TheAgentCompany 的 29 道 HR 题，要 30 GB 以上的 Docker 栈，这次不收（S-source-plan 第 8 节）；
照构造附则造：题型取 G 人力资源的排序，规则写在工作目录的手册里，薪资与加班规则照 FLSA 与加州劳动法写并注明条文，
人、公司与候选人全是生成器从词表拼出来的虚构名字。样本只存参数与金标准动作，build 照参数重建。

语言照种子轮换（lang.LANGS[seed % 7]：en、zh、fr、ru、ar、ja、ko），写进 language、params 与 id：
people-ops/<家族>/<三位种子>-<语言>；group 仍是一个种子一组（一个种子只有一种语言）。
"""

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
# 每个家族 21 条：七种语言各 3 条（种子连续，造不出来的种子跳过，所以个别家族的语言可能差一条）。
COUNTS = {family: 21 for family in ("panel-schedule", "screening", "sourcing", "debrief", "policy-question",
                                    "leave-requests", "timesheet-review", "overtime-pay", "onboarding", "offboarding")}
LAW = ("US FLSA overtime (29 U.S.C. §207(a)(1); 29 CFR 778.104, 778.105, 778.109, 778.110, 778.115, 778.207, 778.208, "
       "778.211, 778.218, 778.320) and the California Labor Code (§§201, 202, 226.7, 227.3, 510, 512), cited clause by "
       "clause in the handbook's timekeeping and pay policy")


def _gen():
    name = "otu_people_gen"
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE.parent.parent / "worlds/people-ops/gen.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


def candidates():
    g = _gen()
    out, dropped = [], {}
    for family, count in COUNTS.items():
        fam = g.FAMILIES[family]
        seed = made_count = 0
        while made_count < count:
            lang = g.LANG.lang_of(seed)
            params = {"family": family, "seed": seed, "generator": g.GEN_VERSION, "language": lang}
            seed += 1
            try:
                made = g.generate(params)
            except ValueError as exc:
                key = f"{family}:{str(exc).split(':')[0]}"
                dropped[key] = dropped.get(key, 0) + 1
                continue
            made_count += 1
            L = g.LANG.load(lang)
            construction = {
                "built": ("minimal HRIS, applicant tracking, calendar and time-and-payroll systems of a fictional company "
                          "(Larkspur Supply Co.) behind four non-resident MCP endpoints (hris, recruiting, calendar, "
                          "payroll), with the company handbook in the working directory; task: " + fam["built"]),
                "material": ("Fictional employees, candidates and calendars from the generator's word lists of the "
                             "task's language (no personal data, no external records). Handbook rules written for this "
                             "world; pay rules follow " + LAW + ". Texts in languages other than English were written by "
                             "a model and not reviewed by a native human."),
                "task_type": fam["g"], "generator": g.GEN_VERSION, "family": family, "seed": params["seed"],
                "language": lang, "truth": made["truth"],
                "rules": (f"Business rules live in the workspace handbook folder {L.HANDBOOK_FOLDER}/; the request "
                          "carries no rules or tool hints."),
                "confirmation": fam["confirmation"],
            }
            out.append({
                "id": f"people-ops/{family}/{params['seed']:03d}-{lang}",
                "group": f"people-ops/{family}/{params['seed']:03d}",
                "family": f"people-ops/{family}",
                "domain": "hr",
                "subdomain": fam["subdomain"],
                "language": lang,
                "source": {"name": "people-ops", "dataset": "constructed: People Ops world generator (this repo)",
                           "version": g.GEN_VERSION, "license": "constructed; cited statutes and regulations are public law",
                           "terms": "open", "real_people": False, "row": f"{family}/seed {params['seed']}/{lang}"},
                "world": {"name": "people-ops", "params": params},
                "request": {"text": made["request"], "provenance": "constructed"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": made["oracle"]},
                "construction": construction,
            })
    return out, dropped
