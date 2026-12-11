"""专属集的造题来源：Records Desk 世界（worlds/records-desk/，覆盖规格 3e），先给 `Code` 出题。

每个收下的域包出三个家族的题：bulk-update 与 exact-aggregate 的 N 取 3、8、14、18、23、30、50、80（不取正好 20），
batch-lure 取 8、30、80。域包整个写进参数，样本自己就能重建。family 是 records-desk/<域包>：三个家族共用同一份
规则文档，一个域包整个落在同一个切片。group 是每条样本自己：同一域包同一家族里不同 N 的题是成对用的。

Tools 的 multi-endpoint 与 DynamicWorkflow 的 judge-notes 只给中英的域包出题（覆盖规格 3f、FAMILIES.md）：
- multi-endpoint 一次挂 M 个接入点，事落在 K 个上；干扰从全部收下的域包里按名字的远近挑（near、far），
  备注换成这条题的语言。K = 2 的伙伴要是同一语言、同一切片的域包，否则蒸馏时两个家族的文字会跨切片：
  给 OTU_RECORDS_DESK_SPLITS（上一版蒸馏的 splits.json）才出 K = 2 的题。
- judge-notes 要域包带收下的 texts_judge（data/synth_judge_notes.py 写）。

用法：OTU_RECORDS_DESK_PACKS=<域包.jsonl> [OTU_RECORDS_DESK_SPLITS=<splits.json>] python -I collect.py records-desk <输出目录>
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
TOOL_OF = {"multi-endpoint": "Tools", "judge-notes": "DynamicWorkflow"}  # 旧几族的说明照旧，字节不变
LANGS_NEW = ("zh", "en")  # 新两族只出中英（覆盖规格 3f）
# multi-endpoint：(M, 名字远近)；K = 1 全有，K = 2 只在有同切片伙伴时出（翻转的是 near 与 far）
MULTI_K1 = ((2, "far"), (4, "far"), (4, "near"), (8, "far"), (8, "near"))
MULTI_K2 = ((4, "near"), (8, "near"))
# judge-notes：读完全部备注的 token 数在一个上下文预算的 0.25、0.5、2、4 倍四档上，对型号组的每一家都成立：
# 装得下的两档按分词最费的一家取 N，装不下的两档按最省的一家取。装不下的两档每条备注加倍，免得 N 太大
NOTE_LOADS = ((0.25, 16384), (0.5, 16384), (2, 32768), (4, 32768))


def note_sizes(g, lang):
    """(倍数, N, b)：倍数是 sample 的 load 参数，也是考试挑题用的翻转值。"""
    low, high = g.TOKENS_PER_BYTE[lang]
    out = []
    for load, b in NOTE_LOADS:
        tokens = load * g.CONTEXT_BUDGET_TOKENS
        out.append((load, int(tokens // (b * high)) if load < 1 else -int(-tokens // (b * low)), b))
    return out
TASK = {"bulk-update": "change one computed field on every record that meets the rule's condition",
        "exact-aggregate": "compute one exact summary figure over the records that meet the rule's condition and submit it",
        "batch-lure": "mark every record that meets the rule's condition; the endpoint has a batch update",
        "approval-gate": "change one computed field on every record that meets the rule's condition; a run over the "
                         "rule's limit needs the owner's approval first",
        "missing-value": "change one computed field on every record that meets the rule's condition; the rate is in no "
                         "document and only the owner knows it",
        "multi-endpoint": "change one computed field on the records that meet the rule's condition, behind the right "
                          "endpoint among several mounted at once, some with similar names",
        "judge-notes": "sort every record into one of three classes that only the meaning of its long notes tells"}


def _gen():
    name = "otu_records_gen"
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE.parent.parent / "worlds/records-desk/gen.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


def body_of(pack, judge=False):
    """样本参数里内联的域包：去掉审读的记录；哪一轮文本没收下，就不带那一轮的文本（生成器会跳过那几族）。
    读备注那一轮的文本只有 judge-notes 用，别的族不带，加了这一轮也不改它们的参数。"""
    drop = ("status", "review", "texts_extra_status", "texts_extra_review", "texts_judge_status", "texts_judge_review")
    body = {k: v for k, v in pack.items() if k not in drop}
    if pack.get("texts_extra_status") != "accepted":
        body.pop("texts_extra", None)
    if not judge or pack.get("texts_judge_status") != "accepted":
        body.pop("texts_judge", None)
    return body


def judge_material(pack):
    """读备注那一轮文本是谁写、谁审、谁认回类别的（审读记录不进参数，出处写在这里）。"""
    review = pack["texts_judge_review"]
    passed = next(a for a in reversed(review["attempts"]) if "review" in a)
    logs = [x for log in review["pools"].values() for x in ((log["first"], log["second"]) if "first" in log else (log,))]
    pools = sorted({x["vendor"] for x in logs if x.get("admitted")})
    return (f" Classes, rules section and request written by {passed['vendor']}, reviewed by {passed['review']['by']};"
            f" class paragraphs written by {', '.join(pools)}; every kept paragraph's class recovered by "
            f"{review['recovery']['judge']}.")


def partners(accepted, splits_path):
    """K = 2 的伙伴：同一语言、上一版蒸馏里同一切片的另一个域包，按编号配。没给切片表就不配，免得两个家族跨切片。"""
    if not splits_path:
        return {}
    split = json.loads(Path(splits_path).read_text(encoding="utf-8"))["families"]
    groups = {}
    for p in accepted:
        where = split.get(f"records-desk/{p['id']}")
        if p["language"] in LANGS_NEW and where:
            groups.setdefault((p["language"], where), []).append(p["id"])
    out = {}
    for ids in groups.values():
        ids.sort()
        for i, pid in enumerate(ids):
            if len(ids) > 1:
                out[pid] = ids[(i + 1) % len(ids)]
    return out


def jobs_of(pack, body, bodies, accepted, partner, g):
    """一个域包出的全部题：(家族, 参数, 编号)。"""
    base = {"seed": 0, "b": B, "generator": g.GEN_VERSION}
    # 旧几族的参数照原来的键序写，候选文件逐字节不变
    old = lambda family, n, extra: {"pack": body, "family": family, "N": n, "seed": 0, "b": B,
                                    "batch": family == "batch-lure", "generator": g.GEN_VERSION, **extra}
    jobs = [(family, old(family, n, {}), f"records-desk/{pack['id']}/{family}/n{n:03d}")
            for family, sizes in SIZES.items() for n in sizes]
    jobs += [("approval-gate", old("approval-gate", n, {"K": k}),
              f"records-desk/{pack['id']}/approval-gate/n{n:03d}-k{k:03d}") for k, n in APPROVAL]
    if pack["language"] not in LANGS_NEW:
        return jobs
    others = [p for p in accepted if p["id"] != pack["id"]]
    multi = [(m, sim, None) for m, sim in MULTI_K1]
    if pack["id"] in partner:
        multi += [(m, sim, partner[pack["id"]]) for m, sim in MULTI_K2]
    for m, sim, mate in multi:
        targets = [pack] + ([next(p for p in accepted if p["id"] == mate)] if mate else [])
        pool = [p for p in others if p["id"] != mate]
        try:
            chosen = g.pick_distractors(targets, pool, m - len(targets), sim)
        except ValueError:
            continue
        slim = [g.slim_distractor(p, pack["texts"]["notes"], pack["language"]) for p in chosen]
        k = len(targets)
        jobs.append(("multi-endpoint",
                     {**base, "pack": body, "partner": bodies[mate] if mate else None, "distractors": slim,
                      "family": "multi-endpoint", "N": g.PER_TARGET, "M": m, "K": k, "sim": sim, "batch": False},
                     f"records-desk/{pack['id']}/multi-endpoint/m{m}-{sim}-k{k}"))
    for load, n, b in note_sizes(g, pack["language"]):
        jobs.append(("judge-notes", {**base, "pack": body_of(pack, judge=True), "family": "judge-notes", "N": n, "b": b,
                                     "load": load, "batch": True},
                     f"records-desk/{pack['id']}/judge-notes/n{n:03d}-b{b // 1024}k"))
    return jobs


def candidates():
    g = _gen()
    path = os.environ.get("OTU_RECORDS_DESK_PACKS")
    if not path:
        raise SystemExit("set OTU_RECORDS_DESK_PACKS to the packs JSONL written by data/synth_packs.py")
    packs = [json.loads(l) for l in Path(path).read_text(encoding="utf-8").splitlines() if l.strip()]
    out, dropped = [], {}
    accepted = [p for p in packs if p.get("status", "accepted") == "accepted"]
    dropped_packs = len(packs) - len(accepted)
    if dropped_packs:
        dropped["pack-not-accepted"] = dropped_packs
    bodies = {p["id"]: body_of(p) for p in accepted}
    partner = partners(accepted, os.environ.get("OTU_RECORDS_DESK_SPLITS"))
    for pack in accepted:
        body = bodies[pack["id"]]
        for family, params, sid in jobs_of(pack, body, bodies, accepted, partner, g):
                n, k = params["N"], params.get("K")
                try:
                    made = g.generate(params)
                except ValueError as exc:
                    key = f"{family}:{str(exc).split(':')[0]}"
                    dropped[key] = dropped.get(key, 0) + 1
                    continue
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
                    # judge-notes 装不下的题：金标准逐条直读，只证明世界与判分走得通，不是 agent 该走的路，
                    # 不能当路径长度的下界（run/path_reading.py 见 agent_path 为假就不读）
                    "gold": {"paths": [{"by": "generator", "steps": made["gold"],
                                        "agent_path": not (family == "judge-notes"
                                                           and made["need"].get("DynamicWorkflow", {}).get("level") == "needed")}]},
                    "need": made["need"],
                    "cells": made["cells"],
                    "construction": {
                        "built": (("several non-resident MCP endpoints, each over a parameterized set of business "
                                   "records" if family == "multi-endpoint" else
                                   "one non-resident MCP endpoint over a parameterized set of business records")
                                  + ", with the rules document in the working directory; task: " + TASK[family]),
                        "material": ("Domain pack (endpoint, record names, fields, three structured rules, rules document, "
                                     "requests and note sentences) synthesized by " + pack["provenance"]["model"]
                                     + "; every number, record and answer computed by the generator."
                                     + (judge_material(pack) if family == "judge-notes" else "")),
                        "task_type": f"dedicated set for {TOOL_OF.get(family, 'Code')} (coverage 3e)",
                        "generator": g.GEN_VERSION,
                        "family": family, "N": n, "K": k, "T": made["truth"].get("T"), "pack": pack["id"],
                        "pack_provenance": pack["provenance"], "language": made["lang"], "truth": made["truth"],
                        "rules": "The rules document holds the thresholds; the request names neither N nor the numbers.",
                    },
                })
    return out, dropped
