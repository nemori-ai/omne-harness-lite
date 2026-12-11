"""Grade stored answers again with the current judges (stage1.JUDGES), without asking any model again.

  python3 -I bench/eval/rescore.py <runs> <results.jsonl> <tasks.jsonl.gz> <probes-gen.jsonl> <ids.txt> <out.jsonl>

For every record of the listed items, every branch that has answers gets its scores from stage1.judge; everything
else is copied. Use it when the judges change, so old and new runs are graded the same way.
"""

from __future__ import annotations

import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import stage1  # noqa: E402


def main(runs: Path, results: Path, tasks_path: Path, generated: Path, ids: Path, out: Path) -> None:
    wanted = set(ids.read_text().split())
    tasks = {t["id"]: t for t in stage1.load(tasks_path, generated) if t["id"] in wanted}
    records = [json.loads(line) for line in results.read_text().splitlines()]

    def regrade(r: dict) -> dict:
        if r["id"] not in wanted:
            return r
        for b in (r.get("branches") or {}).values():
            if isinstance(b, dict) and "scores" in b:
                b["scores"] = stage1.judge(runs, tasks[r["id"]], b.get("answers") or {}, r["model"])
        return r

    with ThreadPoolExecutor(32) as pool:
        done = list(pool.map(regrade, records))
    out.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in done))
    print(len(done), "records,", sum(r["id"] in wanted for r in done), "regraded")


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:7]))
