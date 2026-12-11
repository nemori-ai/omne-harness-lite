"""Readings from stage-1 results, per model and scenario, scored on each item's screened exam probes.

  python3 -I bench/eval/readings.py <results.jsonl> <screen-verdicts.jsonl> <tasks.jsonl.gz> <probes-gen.jsonl> <out.json> [ids.txt]

Unit: one item on one model. Its score on a branch is the share of its kept probes answered right.
  accuracy[branch]   mean item score (anchor = the algorithm's main reading, problem.md 压后探针题答对率)
  fidelity           anchor right / full right, over probes the full history got right (problem.md 保真率 F)
  constraint, progress  anchor accuracy on constraint-kind / progress-kind probes (必留约束; 状态)
  aa_discord         share of probes where anchor and anchor@aa disagree (A/A noise, C42)
  tail_discord       share of probes where anchor and tail disagree (pi_d against the stand-in candidate)
  sd_aa, sd_tail     standard deviation of the per-unit score difference anchor - other
  rate, under_line   measured compacted history / W, and the share under 15% of W (invariant 5; diagnostic)
  summary_s, summary_cost  latency and cost of the compaction (all attempts), fallback = share needing attempt 2+
  failed             share of units whose compaction produced no summary
  readable           stage 0: share of kept generated probes whose evidence the compacted view still holds verbatim
                     (the message is retained, or the quote appears in the summary); problem.md 关键约束命中率, readable part
Units whose full-history branch produced no answers (a refusal or error on the uncompressed history) are
left out and counted under skipped: without the upper bound the unit says nothing about compaction.
Cross-model correlation rho: mean pairwise Pearson correlation of item anchor scores across models.
"""

from __future__ import annotations

import collections
import itertools
import re
import json
import statistics
import sys
from pathlib import Path


def mean(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 4) if xs else None


def sd(xs):
    return round(statistics.pstdev(xs), 4) if len(xs) > 1 else None


def pearson(a, b):
    if len(a) < 3 or statistics.pstdev(a) == 0 or statistics.pstdev(b) == 0:
        return None
    ma, mb = statistics.mean(a), statistics.mean(b)
    return sum((x - ma) * (y - mb) for x, y in zip(a, b)) / (len(a) * statistics.pstdev(a) * statistics.pstdev(b))


def squash(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip().lower()


def main(results: Path, screen: Path, tasks: Path, generated: Path, out: Path, ids: Path | None = None) -> dict:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import stage1
    kept = {r["id"]: r["kept"] for r in map(json.loads, screen.read_text().splitlines()) if r["sensitive"]}
    meta = {}
    for t in stage1.load(tasks, generated):
        meta[t["id"]] = {"scenario": t["scenario"], "kinds": {p["id"]: p["kind"] for p in t["probes"]},
                         "evidence": {p["id"]: (p.get("message"), p.get("evidence")) for p in t["probes"] if p.get("origin") == "generated"}}
    wanted = set(ids.read_text().split()) if ids else None
    blocked_path = results.parent / "runs" / "blocked.json"
    skip = set(json.loads(blocked_path.read_text())) if blocked_path.exists() else set()
    cells = collections.defaultdict(list)
    item_scores = collections.defaultdict(dict)
    status = collections.Counter()
    for line in results.read_text().splitlines():
        r = json.loads(line)
        if r["id"] not in kept or (wanted and r["id"] not in wanted) or r["model"] in skip:
            continue
        if r.get("status") or (r.get("h") or 0) < 8000:
            status[r.get("status") or "short-prefix"] += 1
            continue
        b, probes = r["branches"], kept[r["id"]]
        if not b.get("full", {}).get("parsed", True):
            status["full-history-unanswered"] += 1  # the model refused or failed the uncompressed history: no upper bound
            continue
        kinds = meta[r["id"]]["kinds"]
        def score(branch):
            s = b.get(branch, {}).get("scores")
            return None if s is None else sum(s.get(p, 0) for p in probes) / len(probes)
        u = {k: score(k) for k in ("none", "full", "tail", "anchor", "anchor@aa")}
        a, f = b.get("anchor", {}).get("scores", {}), b["full"]["scores"]
        right = [p for p in probes if f.get(p)]
        u["fidelity"] = sum(a.get(p, 0) for p in right) / len(right) if right else None
        for kind in ("constraint", "progress"):
            ps = [p for p in probes if kinds.get(p) == kind]
            u[kind] = sum(a.get(p, 0) for p in ps) / len(ps) if ps and a else None
        if "anchor@aa" in b and a:
            aa = b["anchor@aa"]["scores"]
            u["aa_discord"] = sum(a.get(p, 0) != aa.get(p, 0) for p in probes) / len(probes)
            u["d_aa"] = u["anchor"] - u["anchor@aa"]
        if "tail" in b and a:
            t = b["tail"]["scores"]
            u["tail_discord"] = sum(a.get(p, 0) != t.get(p, 0) for p in probes) / len(probes)
            u["d_tail"] = u["anchor"] - u["tail"]
        an = b.get("anchor", {})
        tokens = stage1.compacted_tokens(an, b.get("none", {})) if an.get("summary") is not None else None
        if tokens is not None and r.get("window"):
            u["rate"], u["under_line"] = tokens / r["window"], 1.0 if tokens < stage1.LINE * r["window"] else 0.0
        if an.get("attempts"):
            u["summary_s"] = sum(x.get("elapsed") or 0 for x in an["attempts"])
            u["summary_cost"] = sum(x.get("cost") or 0 for x in an["attempts"])
            u["fallback"] = 1.0 if len(an["attempts"]) > 1 else 0.0
        u["failed"] = 1.0 if an.get("failure") else 0.0
        plan = r.get("plan") or {}
        if "retained_idx" in plan and an.get("summary") is not None:
            kept_msgs, summary = {i + plan["offset"] for i in plan["retained_idx"]}, squash(an["summary"])
            ev = [meta[r["id"]]["evidence"][p] for p in probes if p in meta[r["id"]]["evidence"]]
            if ev:
                u["readable"] = sum(1 for at, quote in ev if at in kept_msgs or squash(quote) in summary) / len(ev)
        scenario = meta[r["id"]]["scenario"]
        for key in ((r["model"], scenario), (r["model"], "*"), ("*", scenario), ("*", "*")):
            cells[key].append(u)
        if u["anchor"] is not None:
            item_scores[r["model"]][r["id"]] = u["anchor"]
    table = {}
    for key, units in sorted(cells.items()):
        row = {"n": len(units)}
        for field in ("none", "full", "tail", "anchor", "anchor@aa", "fidelity", "constraint", "progress", "aa_discord", "tail_discord",
                      "rate", "under_line", "summary_s", "summary_cost", "fallback", "failed", "readable"):
            row[field] = mean([u.get(field) for u in units])
        row["sd_aa"] = sd([u["d_aa"] for u in units if "d_aa" in u])
        row["sd_tail"] = sd([u["d_tail"] for u in units if "d_tail" in u])
        table["|".join(key)] = row
    rhos = []
    for m1, m2 in itertools.combinations(sorted(item_scores), 2):
        common = sorted(set(item_scores[m1]) & set(item_scores[m2]))
        rho = pearson([item_scores[m1][i] for i in common], [item_scores[m2][i] for i in common])
        if rho is not None:
            rhos.append(rho)
    report = {"cells": table, "rho": round(statistics.mean(rhos), 4) if rhos else None, "rho_pairs": len(rhos), "skipped": dict(status)}
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1))
    return report


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:6]), Path(sys.argv[6]) if len(sys.argv) > 6 else None)
