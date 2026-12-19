"""Paired comparison of two models on the OTU tuning set, per effort: pass@1, difference, 95% CI."""
import json
import random
import statistics
import sys

ROOT = sys.argv[1]
A, B = "google/gemini-helium", "google/gemini-4-hydrogen"
EFFORTS = ["low", "medium", "high", "xhigh", "max"]


def boot(diffs, n=10000, seed=7):
    rng = random.Random(seed)
    k = len(diffs)
    means = sorted(sum(diffs[rng.randrange(k)] for _ in range(k)) / k for _ in range(n))
    return means[int(0.025 * n)], means[int(0.975 * n)]


out = {}
for e in EFFORTS:
    rows = [json.loads(l) for l in open(f"{ROOT}/{e}/bench-a-scored.jsonl")]
    by = {(r["model"], r["id"]): r for r in rows}
    ids = sorted({r["id"] for r in rows})
    a = [1 if by[(A, i)]["ok"] else 0 for i in ids]
    b = [1 if by[(B, i)]["ok"] else 0 for i in ids]
    d = [x - y for x, y in zip(a, b)]
    lo, hi = boot(d)
    hard = [i for i in ids if "/hard-" in i or i.split("/")[-1].startswith("hard-")]
    def rate(m, sub):
        return round(100 * sum(1 for i in sub if by[(m, i)]["ok"]) / len(sub), 1)
    def cost(m):
        return round(sum(by[(m, i)]["cost"] for i in ids), 4)
    def p50(m):
        return round(statistics.median(by[(m, i)]["seconds"] for i in ids), 2)
    out[e] = {
        "n": len(ids),
        "helium_pass": sum(a), "hydrogen_pass": sum(b),
        "helium_pct": round(100 * sum(a) / len(ids), 1), "hydrogen_pct": round(100 * sum(b) / len(ids), 1),
        "diff_pp": round(100 * sum(d) / len(ids), 1), "ci95_pp": [round(100 * lo, 1), round(100 * hi, 1)],
        "only_helium": sum(1 for x in d if x == 1), "only_hydrogen": sum(1 for x in d if x == -1),
        "hard_n": len(hard), "helium_hard_pct": rate(A, hard) if hard else None, "hydrogen_hard_pct": rate(B, hard) if hard else None,
        "helium_usd": cost(A), "hydrogen_usd": cost(B), "helium_p50_s": p50(A), "hydrogen_p50_s": p50(B),
    }
print(json.dumps(out, indent=1))
