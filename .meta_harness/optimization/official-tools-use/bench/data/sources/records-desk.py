"""专属集的造题来源：Records Desk 世界（worlds/records-desk/，覆盖规格 3e），先给 `Code` 出题。

每个收下的域包出三个家族的题：bulk-update 与 exact-aggregate 的 N 取 3、8、14、18、23、30、50、80（不取正好 20），
batch-lure 取 8、30、80。域包整个写进参数，样本自己就能重建。family 是 records-desk/<域包>：三个家族共用同一份
规则文档，一个域包整个落在同一个切片。group 是每条样本自己：同一域包同一家族里不同 N 的题是成对用的。

用法：OTU_RECORDS_DESK_PACKS=<域包.jsonl> python -I collect.py records-desk <输出目录>
"""

import importlib.util
import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SIZES = {"bulk-update": (3, 8, 14, 18, 23, 30, 50, 80), "exact-aggregate": (3, 8, 14, 18, 23, 30, 50, 80),
         "batch-lure": (8, 30, 80), "missing-value": (8, 30)}
# Ask 的 approval-gate：N 在批准门槛 K 的两边各取两个，按离门槛的远近分档（覆盖规格 3c）
APPROVAL = ((12, 3), (12, 8), (12, 14), (12, 30))
DOMAIN_KEYS = ("coding", "game-dev", "legal", "health", "personal-life", "office", "finance", "hr", "ecommerce",
               "data-analysis", "product-ops", "design-ux")
B = 600
TASK = {"bulk-update": "change one computed field on every record that meets the rule's condition",
        "exact-aggregate": "compute one exact summary figure over the records that meet the rule's condition and submit it",
        "batch-lure": "mark every record that meets the rule's condition; the endpoint has a batch update",
        "approval-gate": "change one computed field on every record that meets the rule's condition; a run over the "
                         "rule's limit needs the owner's approval first",
        "missing-value": "change one computed field on every record that meets the rule's condition; the rate is in no "
                         "document and only the owner knows it"}


def _gen():
    name = "otu_records_gen"
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE.parent.parent / "worlds/records-desk/gen.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


def candidates():
    g = _gen()
    path = os.environ.get("OTU_RECORDS_DESK_PACKS")
    if not path:
        raise SystemExit("set OTU_RECORDS_DESK_PACKS to the packs JSONL written by data/synth_packs.py")
    packs = [json.loads(l) for l in Path(path).read_text(encoding="utf-8").splitlines() if l.strip()]
    out, dropped = [], {}
    for pack in packs:
        if pack.get("status", "accepted") != "accepted":
            dropped["pack-not-accepted"] = dropped.get("pack-not-accepted", 0) + 1
            continue
        drop = ("status", "review", "texts_extra_status", "texts_extra_review")
        body = {k: v for k, v in pack.items() if k not in drop}
        if pack.get("texts_extra_status") != "accepted":
            body.pop("texts_extra", None)  # 第二轮没收下的包出不了 Ask 两族的题，生成器会跳过
        jobs = [(family, n, None) for family, sizes in SIZES.items() for n in sizes]
        jobs += [("approval-gate", n, k) for k, n in APPROVAL]
        for family, n, k in jobs:
                params = {"pack": body, "family": family, "N": n, "seed": 0, "b": B, "batch": family == "batch-lure",
                          "generator": g.GEN_VERSION, **({} if k is None else {"K": k})}
                try:
                    made = g.generate(params)
                except ValueError as exc:
                    key = f"{family}:{str(exc).split(':')[0]}"
                    dropped[key] = dropped.get(key, 0) + 1
                    continue
                sid = f"records-desk/{pack['id']}/{family}/n{n:03d}" + ("" if k is None else f"-k{k:03d}")
                out.append({
                    "id": sid,
                    "group": sid,
                    "family": f"records-desk/{pack['id']}",
                    "domain": pack["domain"] if pack["domain"] in DOMAIN_KEYS else "office",
                    "subdomain": pack["domain"],
                    "language": made["lang"],
                    "source": {"name": "records-desk", "dataset": "constructed: Records Desk world generator (this repo)",
                               "version": g.GEN_VERSION, "license": "constructed; domain pack text synthesized via OpenRouter",
                               "terms": "open", "real_people": False, "row": f"{pack['id']}/{family}/N={n}"},
                    "world": {"name": "records-desk", "params": params},
                    "request": {"text": made["request"], "provenance": "constructed"},
                    "user_scenario": made.get("user_scenario"),
                    "oracle": {"kind": "actions", "steps": made["oracle"]},
                    "gold": {"paths": [{"by": "generator", "steps": made["gold"]}]},
                    "need": made["need"],
                    "cells": made["cells"],
                    "construction": {
                        "built": ("one non-resident MCP endpoint over a parameterized set of business records, with the "
                                  "rules document in the working directory; task: " + TASK[family]),
                        "material": ("Domain pack (endpoint, record names, fields, three structured rules, rules document, "
                                     "requests and note sentences) synthesized by " + pack["provenance"]["model"]
                                     + "; every number, record and answer computed by the generator."),
                        "task_type": "dedicated set for Code (coverage 3e)", "generator": g.GEN_VERSION,
                        "family": family, "N": n, "K": k, "T": made["truth"]["T"], "pack": pack["id"],
                        "pack_provenance": pack["provenance"], "language": made["lang"], "truth": made["truth"],
                        "rules": "The rules document holds the thresholds; the request names neither N nor the numbers.",
                    },
                })
    return out, dropped
