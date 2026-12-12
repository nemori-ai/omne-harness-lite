"""MedAgentBench 的十类任务模板，换到 Synthea 合成病人上重新实例化（世界 ehr）。

模板原文取 test_data_v2.json 每类的第一条，只换病人（MRN；第 1 类换姓名与生日）；上下文原文接在交代后面，
照来源的提示词把它们一起交给 agent。哪个病人进哪一类、落在哪个分支，由固定种子从库里挑，答案与应有的
医嘱由世界里移植的 refsol 逻辑在初始库上算出。来源的病人是去标识真实病历，不用（问题定义 15.4）。
"""

import importlib.util
import json
import pathlib
import random

HERE = pathlib.Path(__file__).resolve().parent
SELECTION_SEED = 20261211
PER = {"task1": 6, "task2": 6, "task3": 15, "task4": 6, "task5": 18, "task6": 6, "task7": 6, "task8": 15,
       "task9": 18, "task10": 33}  # 第 10 类按两个分支轮流挑，没有 HbA1c 的一半以 ambiguous-request 去掉
SUBDOMAIN = {"task1": "chart-review", "task2": "chart-review", "task3": "documentation", "task4": "chart-review",
             "task5": "orders", "task6": "chart-review", "task7": "chart-review", "task8": "orders", "task9": "orders",
             "task10": "chart-review"}
ANSWER_ONLY = {"task1", "task2", "task4", "task6", "task7"}


def _world():
    spec = importlib.util.spec_from_file_location("world_ehr", HERE.parent.parent / "worlds" / "ehr" / "world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _branch(world, store, task, mrn):
    _, posts = world.reference(store, {"task": task, "mrn": mrn})
    if not posts:
        return "no-order"
    spec = posts[0][2]
    if task == "task5":
        return f"dose-{spec['dose']}g"
    if task == "task10":
        return "no-a1c" if world._last(store, mrn, "A1C") is None else "a1c-over-1y"
    return "order"


def _pick(world, store, task, rng):
    """每类挑病人：有分支的类，下医嘱的分支按剂量档（或缺不缺化验）均分，另留 3 个不下医嘱的。"""
    mrns = sorted(store["Patient"])
    rng.shuffle(mrns)
    want = PER[task]
    if task not in ("task5", "task9", "task10"):
        return mrns[:want]
    by = {}
    for mrn in mrns:
        by.setdefault(_branch(world, store, task, mrn), []).append(mrn)
    keep = by.get("no-order", [])[:3]
    order_branches = sorted(b for b in by if b != "no-order")
    quota = want - len(keep)
    i = 0
    while quota > 0 and any(by[b] for b in order_branches):
        branch = order_branches[i % len(order_branches)]
        if by[branch]:
            keep.append(by[branch].pop(0))
            quota -= 1
        i += 1
    return keep


def _text(template, store, mrn, task):
    instruction = template["instruction"].replace(template["eval_MRN"], mrn)
    if task == "task1":
        p = store["Patient"][mrn]
        name = f"{p['name'][0]['given'][0]} {p['name'][0]['family']}"
        old = instruction.split("with name ", 1)[1].split(" and DOB of ", 1)
        instruction = instruction.replace(old[0], name).replace(old[1][:10], p["birthDate"])
    return instruction.strip() + ("\n\n" + template["context"] if template["context"] else "")


def candidates():
    world = _world()
    store = world.base_store()
    source = json.loads((world.CACHE / "src/MedAgentBench/data/medagentbench/test_data_v2.json").read_text(encoding="utf-8"))
    templates = {}
    for row in source:
        templates.setdefault(row["id"].split("_")[0], row)
    rng = random.Random(SELECTION_SEED)
    out, dropped = [], {}
    for task in sorted(templates, key=lambda t: int(t[4:])):
        template = templates[task]
        for mrn in _pick(world, store, task, rng):
            params = {"task": task, "mrn": mrn}
            reads, posts = world.reference(store, params)
            branch = _branch(world, store, task, mrn) if task in ("task5", "task9", "task10") else None
            if task in ANSWER_ONLY:
                dropped[f"answer-only:{task}"] = dropped.get(f"answer-only:{task}", 0) + 1
                continue
            if not posts:
                dropped[f"no-order-branch:{task}"] = dropped.get(f"no-order-branch:{task}", 0) + 1
                continue
            if task == "task10" and branch == "no-a1c":  # 交代只说「超过一年就重开」，没有结果时该不该开，两种读法
                dropped["ambiguous-request"] = dropped.get("ambiguous-request", 0) + 1
                continue
            params["branch"] = branch
            steps = reads + [{"tool": tool, "args": payload} for tool, payload, _ in posts]
            out.append({
                "id": f"medagentbench/{task}-{mrn}",
                "group": f"medagentbench/{task}-{mrn}",
                "family": f"ehr/medagentbench-{task}",
                "domain": "health",
                "subdomain": SUBDOMAIN[task],
                "language": "en",
                "source": {"name": "medagentbench", "dataset": "stanfordmlgroup/MedAgentBench task templates and refsol",
                           "version": world.MEDAGENTBENCH["commit"], "license": "MIT", "terms": "open", "real_people": False,
                           "row": f"{task} (template from test_data_v2.json {template['id']})"},
                "world": {"name": "ehr", "params": params},
                "request": {"text": _text(template, store, mrn, task), "provenance": "source"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": steps},
                "construction": {
                    "built": "MedAgentBench template re-instantiated on a Synthea synthetic patient in a local FHIR R4 store "
                             "that serves MedAgentBench's nine FHIR functions",
                    "material": f"MedAgentBench {world.MEDAGENTBENCH['commit'][:10]} test_data_v2.json and refsol.py "
                                f"(sha256 {world.MEDAGENTBENCH['refsol']['sha256'][:12]}); Synthea {world.SYNTHEA['version']} "
                                f"seed {world.SYNTHEA['seed']}, 60 adults; inpatient labs from the census generator",
                    "task_type": "G §4 rank 1 and 2: clinical documentation and order entry in the EHR",
                    "generator": world.GENERATOR, "seed": world.SEED, "selection_seed": SELECTION_SEED,
                    "reference_answer": world.answer(store, params),
                    **({"a1c_history": world.A1C_HISTORY} if task == "task10" else {}),
                },
            })
    return out, dropped
