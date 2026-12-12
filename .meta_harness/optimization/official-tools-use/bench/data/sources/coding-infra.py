"""编程的运维、分布式、数据库、CI 四块：造的世界（coding-infra），没有可收集的来源（S 计划第 1 节「空白与补法」）。

题由 worlds/coding-infra/<子领域>.py 照 (家族, 种子) 生成；本文件只按各模块的 FAMILIES 排出种子、包成候选。
FAMILIES 的每项给 count、task_type、built、material、license、terms；一题用到的材料不同时（如 CI 的两个库），
生成出的 task 可以带自己的 license、terms、material 盖过家族的。
环境变量 OTU_CODING_AREAS=ops,ci 只取点名的子领域（开发时用）；缺省取全部。
语言照种子轮换（common.lang_of：LANGS[seed % 7]），写进 language 与 id：coding-infra/<家族>/<种子>-<语言>。
"""

import importlib.util
import os
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
WORLD = HERE.parent.parent / "worlds/coding-infra"
SEED_BASE = 1


def _world():
    spec = importlib.util.spec_from_file_location("coding_infra_world", WORLD / "world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def candidates():
    world = _world()
    wanted = [a for a in os.environ.get("OTU_CODING_AREAS", "").split(",") if a] or list(world.AREAS)
    out, dropped = [], {}
    for area_name in wanted:
        try:
            module = world.area(area_name)
        except FileNotFoundError:
            dropped[f"area-not-built:{area_name}"] = 1
            continue
        for family, info in module.FAMILIES.items():
            for i in range(info["count"]):
                seed = SEED_BASE + i
                task = module.generate(family, seed)
                lang = world.common.lang_of(seed)
                if task.get("language", lang) != lang:
                    raise ValueError(f"{family}/{seed}: generator says {task.get('language')}, rotation says {lang}")
                ident = f"coding-infra/{family}/{seed}-{lang}"
                out.append({
                    "id": ident,
                    "group": ident,
                    "family": f"coding-infra/{family}",
                    "domain": "coding",
                    "subdomain": area_name,
                    "language": lang,
                    "source": {"name": "coding-infra", "dataset": "constructed (this world's generators)",
                               "version": module.VERSION, "license": task.get("license", info["license"]),
                               "terms": task.get("terms", info["terms"]),
                               "real_people": False, "row": f"{family}/{seed}-{lang}"},
                    "world": {"name": "coding-infra",
                              "params": {"area": area_name, "family": family, "seed": seed, "language": lang,
                                         "variant": task["variant"]}},
                    "request": {"text": task["request"], "provenance": "constructed"},
                    "user_scenario": None,
                    "oracle": {"kind": "solution", "steps": task["oracle"]},
                    "construction": {
                        "built": info["built"],
                        "material": task.get("material", info["material"]),
                        "task_type": info["task_type"],
                        "generator": module.VERSION, "seed": seed, "language": lang, "variant": task["variant"],
                    },
                })
    return out, dropped
