"""Write the screened exam probes and the difficulty levels into the data repo's labels/.

  python3 -I bench/eval/labels.py <tasks.jsonl.gz> <probes-gen.jsonl> <screen-verdicts.jsonl> <difficulty.jsonl> <data>/compaction

exam-probes.jsonl.gz: per item, its prescreen status, whether it is sensitive, the probes kept by the
prescreen (with their verdict: kept-tail-hurt or kept-tail-safe) and how many were dropped for each reason.
difficulty.jsonl: the panel's level per sensitive item (bench/eval/difficulty.py).
"""

from __future__ import annotations

import collections
import gzip
import io
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import stage1  # noqa: E402


def main(tasks: Path, generated: Path, screen: Path, difficulty: Path, data: Path) -> None:
    by_id = {t["id"]: t for t in stage1.load(tasks, generated)}
    out = io.BytesIO()
    tally = collections.Counter()
    with gzip.GzipFile(fileobj=out, mode="wb", mtime=0) as gz:
        for row in sorted(map(json.loads, screen.read_text().splitlines()), key=lambda r: r["id"]):
            probes = {p["id"]: p for p in by_id[row["id"]]["probes"]}
            kept = [{"id": pid, "kind": probes[pid]["kind"], "question": probes[pid]["question"], "answer": probes[pid]["answer"],
                     "evidence": probes[pid].get("evidence") if isinstance(probes[pid].get("evidence"), str) else json.dumps(probes[pid].get("evidence"), ensure_ascii=False),
                     "origin": probes[pid]["origin"], "message": probes[pid].get("message"), "verdict": row["verdicts"][pid]}
                    for pid in row["kept"]]
            dropped = collections.Counter(v for v in row["verdicts"].values() if not v.startswith("kept"))
            tally["sensitive" if row["sensitive"] else row["status"]] += 1
            gz.write((json.dumps({"id": row["id"], "status": row["status"], "sensitive": row["sensitive"], "probes": kept,
                                  "dropped": dict(sorted(dropped.items()))}, ensure_ascii=False, sort_keys=True) + "\n").encode())
    (data / "labels").mkdir(exist_ok=True)
    (data / "labels" / "exam-probes.jsonl.gz").write_bytes(out.getvalue())
    shutil.copyfile(difficulty, data / "labels" / "difficulty.jsonl")
    print(dict(tally))


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:6]))
