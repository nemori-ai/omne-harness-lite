"""Pick item lists from the sliced dataset: the variance pilot, the tuning exam and the judgment exam.

  python3 -I bench/eval/exam.py <data>/compaction <split> <per-scenario | pilot-plan.json> <out-ids.txt> [<must-include-ids.txt>]

Only sensitive items enter. Within a scenario the items are dealt round-robin over strata of language x
length tier x difficulty, each stratum ordered by sha256(seed, id): every stratum gets a turn before any
gets a second, so rare languages, long histories and every difficulty level are represented, and no
item is picked for its score (problem.md, 数据集与考卷, rule 9). Items listed in must-include (for
example the pilot's, so its paid runs count toward the exam) are taken first. At most LONG_CAP items
per scenario have histories over LONG tokens, because their runs cost several times the rest.
"""

from __future__ import annotations

import collections
import gzip
import hashlib
import json
import sys
from pathlib import Path

SEED = "compaction-exam-2026-12-11"
LONG, LONG_CAP = 256_000, 3


def tier(tokens: int) -> str:
    return "a<32k" if tokens < 32_000 else "b<128k" if tokens < 128_000 else "c<512k" if tokens < 512_000 else "d>=512k"


def rank(key: str) -> str:
    return hashlib.sha256(f"{SEED}\n{key}".encode()).hexdigest()


def main(data: Path, split: str, per: int | dict, out: Path, must: Path | None = None) -> None:
    first = set(must.read_text().split()) if must and must.exists() else set()
    rows = []
    paths = [p for s in ((split, "diagnostic") if split == "tuning" else (split,)) for p in (data / "sessions").glob(f"*.{s}.jsonl.gz")]
    for path in sorted(paths):  # the diagnostic slice is cut out of tuning and its items stay on the tuning exam
        for line in gzip.open(path, "rt"):
            r = json.loads(line)
            if r.get("sensitive"):
                rows.append({"id": r["id"], "scenario": r["scenario"], "family": r["family"], "tokens": r["approx_tokens"],
                             "stratum": (r["language"], tier(r["approx_tokens"]), r["difficulty"])})
    chosen, summary = [], {}
    for scenario in sorted({r["scenario"] for r in rows}):
        pool = [r for r in rows if r["scenario"] == scenario]
        want = per[scenario]["items"] if isinstance(per, dict) else per
        strata = collections.defaultdict(list)
        for r in sorted(pool, key=lambda r: (r["id"] not in first, rank(r["id"]))):
            strata[r["stratum"]].append(r)
        picked, families, long = [], set(), 0
        queues = [strata[k] for k in sorted(strata, key=lambda k: rank("|".join(k)))]
        for r in [r for r in pool if r["id"] in first]:
            picked.append(r); families.add(r["family"]); long += r["tokens"] > LONG
        while len(picked) < want and any(queues):
            for q in queues:
                while q and (q[0]["family"] in families or q[0] in picked or (q[0]["tokens"] > LONG and long >= LONG_CAP)):
                    q.pop(0)
                if q and len(picked) < want:
                    r = q.pop(0)
                    picked.append(r); families.add(r["family"]); long += r["tokens"] > LONG
        chosen += picked
        summary[scenario] = {"picked": len(picked), "available": len(pool), "long": long}
    out.write_text("\n".join(r["id"] for r in chosen) + "\n")
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    size = json.loads(Path(sys.argv[3]).read_text())["scenarios"] if sys.argv[3].endswith(".json") else int(sys.argv[3])
    main(Path(sys.argv[1]), sys.argv[2], size, Path(sys.argv[4]), Path(sys.argv[5]) if len(sys.argv) > 5 else None)
