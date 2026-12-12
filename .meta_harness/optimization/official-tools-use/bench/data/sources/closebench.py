"""CloseBench 0.2.2 的公开 dev 切分：每家公司的每个计分月是一条样本，只做格式转换。

交代原文取来源 agent 赛道允许的那一句（RUN_A_MODEL.md 第 5 节：PROMPT.md 全文，或恰好这一句），
PROMPT.md 本身照来源渲染进工作目录。金标准是来源自带的答案键 oracle（`SetSpec.oracle`），
拆成一条一条写进 output/findings.json 的步（见 worlds/closebench/world.py 的 replay）。
同一家公司的几个月放进一个同源组：后一个月带着客户对前一个月的更正。
"""

import importlib.util
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
REQUEST = "Read PROMPT.md in your working directory and follow it."
SUBDOMAIN = {1: "month-end-close", 2: "month-end-close", 3: "month-end-close", 4: "audit-checks"}


def _world():
    spec = importlib.util.spec_from_file_location("world_closebench", HERE.parent.parent / "worlds/closebench/world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def candidates():
    from closebench import sets
    world = _world()
    out, dropped = [], {}
    for set_id, spec in sorted(sets.SETS.items()):
        for seed, difficulty in spec.dev_plan:
            params = {"split": "dev", "set": set_id, "seed": seed, "difficulty": difficulty,
                      "company": spec.company_dir(".", seed, difficulty).name}
            _, company = world.company(params)
            for month in spec.scored_months:
                row = f"dev/set{set_id}/{company.name}/{month}"
                out.append({
                    "id": f"closebench/{row}",
                    # 同一家公司的几个月互相泄露答案（来源 stage_batch 的注释），算一个同源组。
                    "group": f"closebench/dev/set{set_id}/{company.name}",
                    "family": f"closebench/set{set_id}",
                    "domain": "finance",
                    "subdomain": SUBDOMAIN[set_id],
                    "language": "en",
                    "source": {"name": "closebench", "dataset": "diegomoro/closebench", "version": world.SOURCE["commit"],
                               "license": world.SOURCE["license"], "terms": "open", "real_people": False, "row": row},
                    "world": {"name": "closebench", "params": {**params, "month": month}},
                    "request": {"text": REQUEST, "provenance": "source"},
                    "user_scenario": None,
                    "oracle": {"kind": "solution", "steps": world.oracle_steps(set_id, company / month)},
                    "construction": None,
                })
    return out, dropped
