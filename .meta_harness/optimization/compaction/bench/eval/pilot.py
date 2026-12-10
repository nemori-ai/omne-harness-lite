"""Exam size per scenario from the variance pilot (problem.md, 数据集与考卷, rule 5).

The sizing rule below was written before the pilot ran. The floor was 20 then and became 12 after an
interim look showed every scenario needing about 10 (prereg/r01.md records the change and why).

  python3 -I bench/eval/pilot.py <pilot.jsonl> <screen-verdicts.jsonl> <tasks.jsonl.gz> <probes-gen.jsonl> <out.json>

Unit: an item on a model; d = its anchor score minus a comparison arm's. A candidate close to the anchor
differs from it by about the A/A noise, so the per-unit variance sigma^2 is Var(anchor - anchor@aa); the
stand-in (tail, no summary) gives the gross-change variance, reported beside it. Units of one item on the
seven models are correlated; rho is the mean pairwise correlation across models of the per-item
difference (anchor - tail), and one item is worth 7 / (1 + 6 rho) independent units.

Breadth gate (problem.md, 广度门, rule 4): with a true gain of DELTA, at least 9 of 12 scenarios must come
out positive with probability POWER. If each scenario is positive with probability p independently, that
needs P(Binomial(12, p) >= 9) >= POWER; then Phi(DELTA / SE) >= p, so SE <= DELTA / z_p and the scenario
needs n_eff >= (z_p * sigma / DELTA)^2 units, i.e. n_items = n_eff * (1 + 6 rho) / 7, plus MARGIN, and
clamped to [FLOOR, CEIL] and to the sensitive items available. MODELS is the number of models that ran;
models the provider suspended (runs/blocked.json next to the results) are left out.
"""

from __future__ import annotations

import itertools
import json
import math
import statistics
import sys
from pathlib import Path

DELTA, POWER, MARGIN, FLOOR, CEIL = 0.05, 0.9, 1.25, 12, 40


def binom_tail(n: int, k: int, p: float) -> float:
    return sum(math.comb(n, i) * p ** i * (1 - p) ** (n - i) for i in range(k, n + 1))


def needed_p() -> float:
    lo, hi = 0.5, 0.999
    for _ in range(60):
        mid = (lo + hi) / 2
        lo, hi = (lo, mid) if binom_tail(12, 9, mid) >= POWER else (mid, hi)
    return hi


def main(results: Path, screen: Path, tasks: Path, generated: Path, out: Path) -> None:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import stage1
    kept = {r["id"]: r["kept"] for r in map(json.loads, screen.read_text().splitlines()) if r["sensitive"]}
    scenario = {t["id"]: t["scenario"] for t in stage1.load(tasks, generated)}
    blocked_path = results.parent / "runs" / "blocked.json"
    skip = set(json.loads(blocked_path.read_text())) if blocked_path.exists() else set()
    d_aa, d_tail, by_item = {}, {}, {}
    for line in results.read_text().splitlines():
        r = json.loads(line)
        b = r.get("branches") or {}
        if r.get("status") or (r.get("h") or 0) < 8000 or r["model"] in skip or r["id"] not in kept or not b.get("full", {}).get("parsed", True):
            continue
        if not all(k in b for k in ("anchor", "anchor@aa", "tail")):
            continue
        probes = kept[r["id"]]
        score = lambda k: sum(b[k]["scores"].get(p, 0) for p in probes) / len(probes)
        s = scenario[r["id"]]
        d_aa.setdefault(s, []).append(score("anchor") - score("anchor@aa"))
        d_tail.setdefault(s, []).append(score("anchor") - score("tail"))
        by_item.setdefault(r["id"], {})[r["model"]] = score("anchor") - score("tail")
    models = sorted({m for v in by_item.values() for m in v})
    MODELS = len(models)
    rhos = []
    for m1, m2 in itertools.combinations(models, 2):
        pairs = [(v[m1], v[m2]) for v in by_item.values() if m1 in v and m2 in v]
        a, b = [x for x, _ in pairs], [y for _, y in pairs]
        if len(pairs) > 5 and statistics.pstdev(a) > 0 and statistics.pstdev(b) > 0:
            ma, mb = statistics.mean(a), statistics.mean(b)
            rhos.append(sum((x - ma) * (y - mb) for x, y in pairs) / (len(pairs) * statistics.pstdev(a) * statistics.pstdev(b)))
    rho = max(0.0, statistics.mean(rhos)) if rhos else 0.5
    p = needed_p()
    z = statistics.NormalDist().inv_cdf(p)
    plan = {"models": models, "rho": round(rho, 4), "p_per_scenario": round(p, 4), "z": round(z, 4), "delta": DELTA, "scenarios": {}}
    for s in sorted(d_aa):
        var_aa = statistics.pvariance(d_aa[s]) if len(d_aa[s]) > 1 else 0.0
        var_tail = statistics.pvariance(d_tail[s]) if len(d_tail[s]) > 1 else 0.0
        n_eff = (z * math.sqrt(var_aa) / DELTA) ** 2
        items = math.ceil(n_eff * (1 + (MODELS - 1) * rho) / MODELS * MARGIN)
        plan["scenarios"][s] = {"units": len(d_aa[s]), "sd_aa": round(math.sqrt(var_aa), 4), "sd_tail": round(math.sqrt(var_tail), 4),
                                "mean_tail_gap": round(statistics.mean(d_tail[s]), 4), "n_eff": round(n_eff, 1),
                                "items_raw": items, "items": min(CEIL, max(FLOOR, items))}
    out.write_text(json.dumps(plan, ensure_ascii=False, indent=1))
    print(json.dumps(plan, ensure_ascii=False))


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:6]))
