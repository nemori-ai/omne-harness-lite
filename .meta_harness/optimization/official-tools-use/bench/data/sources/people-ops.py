"""人力资源的造题来源：People Ops 世界（worlds/people-ops/）的十个题型家族，按种子出题。

HR 能收的可执行来源只有 TheAgentCompany 的 29 道 HR 题，要 30 GB 以上的 Docker 栈，这次不收（S-source-plan 第 8 节）；
照构造附则造：题型取 G 人力资源的排序，规则写在工作目录的手册里，薪资与加班规则照 FLSA 与加州劳动法写并注明条文，
人、公司与候选人全是生成器从词表拼出来的虚构名字。样本只存参数与金标准动作，build 照参数重建。
"""

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
COUNTS = {"panel-schedule": 18, "screening": 18, "sourcing": 16, "debrief": 16, "policy-question": 16,
          "leave-requests": 16, "timesheet-review": 16, "overtime-pay": 16, "onboarding": 16, "offboarding": 16}
LAW = ("US FLSA overtime (29 U.S.C. §207(a)(1); 29 CFR 778.104, 778.105, 778.109, 778.110, 778.115, 778.207, 778.208, "
       "778.211, 778.218, 778.320) and the California Labor Code (§§201, 202, 226.7, 227.3, 510, 512), cited clause by "
       "clause in handbook/timekeeping-and-pay-policy.md")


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
            params = {"family": family, "seed": seed, "generator": g.GEN_VERSION}
            seed += 1
            try:
                made = g.generate(params)
            except ValueError as exc:
                key = f"{family}:{str(exc).split(':')[0]}"
                dropped[key] = dropped.get(key, 0) + 1
                continue
            made_count += 1
            construction = {
                "built": ("minimal HRIS, applicant tracking, calendar and time-and-payroll systems of a fictional company "
                          "(Larkspur Supply Co.) behind four non-resident MCP endpoints (hris, recruiting, calendar, "
                          "payroll), with the company handbook in the working directory; task: " + fam["built"]),
                "material": ("Fictional employees, candidates and calendars from the generator's word lists (no personal "
                             "data, no external records). Handbook rules written for this world; pay rules follow " + LAW + "."),
                "task_type": fam["g"], "generator": g.GEN_VERSION, "family": family, "seed": params["seed"],
                "truth": made["truth"],
                "rules": "Business rules live in workspace handbook/; the request carries no rules or tool hints.",
                "confirmation": fam["confirmation"],
            }
            out.append({
                "id": f"people-ops/{family}/{params['seed']:03d}",
                "group": f"people-ops/{family}/{params['seed']:03d}",
                "family": f"people-ops/{family}",
                "domain": "hr",
                "subdomain": fam["subdomain"],
                "language": "en",
                "source": {"name": "people-ops", "dataset": "constructed: People Ops world generator (this repo)",
                           "version": g.GEN_VERSION, "license": "constructed; cited statutes and regulations are public law",
                           "terms": "open", "real_people": False, "row": f"{family}/seed {params['seed']}"},
                "world": {"name": "people-ops", "params": params},
                "request": {"text": made["request"], "provenance": "constructed"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": made["oracle"]},
                "construction": construction,
            })
    return out, dropped
