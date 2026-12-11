"""Solvability per language x difficulty cell (protocol 4.5), for the current practice.

  python3 -I bench/eval/solvability.py <difficulty.jsonl> <results.jsonl> <screen-verdicts.jsonl> <tasks.jsonl.gz> <out.json> [ids.txt]

Per cell:
  items, panel_error      sensitive items and the test panel's mean error rate on them (all items, from difficulty.jsonl)
  panel_low_disc          share of the cell's items the panel cannot tell apart (discrimination below 0.2)
  units, error, error_hi  tested-model units on the exam (ids.txt) and the anchor's mean error, with the upper end of a
                          95% interval clustered by item (items are the independent draws; models on one item correlate)
  solved                  error_hi below LINE, the line prereg/r01.md fixes before any candidate
Discrimination between candidates and coverage of real-use failures need candidates and field reports; neither exists
yet, so they are not computed here.
"""

from __future__ import annotations

import collections
import gzip
import json
import math
import statistics
import sys
from pathlib import Path

LINE = 0.05


def main(difficulty: Path, results: Path, screen: Path, tasks: Path, out: Path, ids: Path | None = None) -> dict:
    lang = {}
    for line in gzip.open(tasks, "rt"):
        t = json.loads(line)
        lang[t["id"]] = t["language"]
    diff = {r["id"]: r for r in map(json.loads, difficulty.read_text().splitlines())}
    kept = {r["id"]: r["kept"] for r in map(json.loads, screen.read_text().splitlines()) if r["sensitive"]}
    wanted = set(ids.read_text().split()) if ids else None
    blocked_path = results.parent / "runs" / "blocked.json"
    skip = set(json.loads(blocked_path.read_text())) if blocked_path.exists() else set()
    per_item = collections.defaultdict(list)
    for line in results.read_text().splitlines():
        r = json.loads(line)
        if r["id"] not in diff or r["id"] not in kept or (wanted and r["id"] not in wanted) or r["model"] in skip:
            continue
        if r.get("status") or (r.get("h") or 0) < 8000 or not r["branches"].get("full", {}).get("parsed", True):
            continue
        scores = r["branches"].get("anchor", {}).get("scores")
        if scores is not None:
            per_item[r["id"]].append(1 - sum(scores.get(p, 0) for p in kept[r["id"]]) / len(kept[r["id"]]))
    cells = collections.defaultdict(lambda: {"panel": [], "low": [], "items": []})
    for i, d in diff.items():
        for key in ((lang[i], d["level"]), (lang[i], "*"), ("*", d["level"]), ("*", "*")):
            cells[key]["panel"].append(d["error_rate"])
            cells[key]["low"].append(1.0 if d["discrimination"] < 0.2 else 0.0)
            if i in per_item:
                cells[key]["items"].append(statistics.mean(per_item[i]))
    table = {}
    for key, c in sorted(cells.items()):
        row = {"items": len(c["panel"]), "panel_error": round(statistics.mean(c["panel"]), 4),
               "panel_low_disc": round(statistics.mean(c["low"]), 4), "exam_items": len(c["items"])}
        if c["items"]:
            m = statistics.mean(c["items"])
            se = statistics.stdev(c["items"]) / math.sqrt(len(c["items"])) if len(c["items"]) > 1 else None
            row.update(error=round(m, 4), error_hi=None if se is None else round(m + 1.96 * se, 4),
                       solved=None if se is None else m + 1.96 * se < LINE)
        table["|".join(key)] = row
    report = {"line": LINE, "cells": table}
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1))
    return report


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:6]), Path(sys.argv[6]) if len(sys.argv) > 6 else None)
