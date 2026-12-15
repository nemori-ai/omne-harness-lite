from __future__ import annotations

import argparse
import collections
import gzip
import hashlib
import json
import math
import sys
from pathlib import Path

SEED = "compaction-exam-v2-2026-12-15"
SCALE_CUT = 600_000
MIN_SCALE_SHARE = 0.40


def tier(tokens: int) -> str:
    if tokens < 32_000:
        return "a:<32k"
    if tokens < 128_000:
        return "b:32k-128k"
    if tokens < 600_000:
        return "c:128k-600k"
    if tokens < 850_000:
        return "d:600k-850k"
    return "e:>=850k"


def rank(key: str) -> str:
    return hashlib.sha256(f"{SEED}\n{key}".encode()).hexdigest()


def draw(data: Path, split: str, per: int | dict, out: Path, min_tokens: int = 0) -> dict:
    rows = []
    splits = (split, "diagnostic") if split == "tuning" else (split,)
    paths = [p for s in splits for p in (data / "sessions").glob(f"*.{s}.jsonl.gz")]
    for path in sorted(paths):
        for line in gzip.open(path, "rt"):
            r = json.loads(line)
            if r.get("approx_tokens", 0) < min_tokens:
                continue
            if r.get("sensitive"):
                rows.append(
                    {
                        "id": r["id"],
                        "scenario": r["scenario"],
                        "family": r["family"],
                        "tokens": r["approx_tokens"],
                        "tier": tier(r["approx_tokens"]),
                        "stratum": (r["language"], tier(r["approx_tokens"]), str(r.get("difficulty") or "L2")),
                    }
                )
    chosen, summary = [], {}
    for scenario in sorted({r["scenario"] for r in rows}):
        pool = [r for r in rows if r["scenario"] == scenario]
        want = per[scenario]["items"] if isinstance(per, dict) and scenario in per else (per if isinstance(per, int) else 14)
        strata: dict[tuple, list[dict]] = collections.defaultdict(list)
        for r in sorted(pool, key=lambda r: rank(r["id"])):
            strata[r["stratum"]].append(r)

        picked: list[dict] = []
        families: set[str] = set()

        scale_target = math.ceil(want * MIN_SCALE_SHARE) if min_tokens < SCALE_CUT else want
        scale_queues = [strata[k] for k in sorted(strata, key=lambda k: rank("|".join(k))) if k[1] in ("d:600k-850k", "e:>=850k")]
        while len(picked) < scale_target and any(scale_queues):
            progressed = False
            for q in scale_queues:
                while q and (q[0]["family"] in families or q[0] in picked):
                    q.pop(0)
                if q and len(picked) < scale_target:
                    r = q.pop(0)
                    picked.append(r)
                    families.add(r["family"])
                    progressed = True
            if not progressed:
                break

        queues = [strata[k] for k in sorted(strata, key=lambda k: rank("|".join(k)))]
        while len(picked) < want and any(queues):
            progressed = False
            for q in queues:
                while q and (q[0]["family"] in families or q[0] in picked):
                    q.pop(0)
                if q and len(picked) < want:
                    r = q.pop(0)
                    picked.append(r)
                    families.add(r["family"])
                    progressed = True
            if not progressed:
                break

        chosen += picked
        summary[scenario] = {
            "picked": len(picked),
            "available": len(pool),
            "ge_600k": sum(1 for r in picked if r["tokens"] >= 600_000),
            "ge_850k": sum(1 for r in picked if r["tokens"] >= 850_000),
        }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(r["id"] for r in chosen) + ("\n" if chosen else ""))
    totals = {
        "total_picked": len(chosen),
        "total_ge_600k": sum(v["ge_600k"] for v in summary.values()),
        "total_ge_850k": sum(v["ge_850k"] for v in summary.values()),
        "by_scenario": summary,
    }
    print(json.dumps(totals, ensure_ascii=False))
    return totals


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("data", type=Path)
    parser.add_argument("split")
    parser.add_argument("size")
    parser.add_argument("out", type=Path)
    parser.add_argument("--min-tokens", type=int, default=0)
    args = parser.parse_args()
    per_arg = json.loads(Path(args.size).read_text())["scenarios"] if args.size.endswith(".json") else int(args.size)
    draw(args.data, args.split, per_arg, args.out, min_tokens=args.min_tokens)
