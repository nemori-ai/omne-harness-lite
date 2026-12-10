"""Error budget of the anchor (problem.md, 误差预算): every probe the full history got right and the anchor got
wrong is put in exactly one place, so the places add up to the total, per scenario and per model.

  python3 -I bench/eval/budget.py <results.jsonl> <screen-verdicts.jsonl> <tasks.jsonl.gz> <probes-gen.jsonl> <ids.txt> <out.json>

Places, checked in this order (first match wins):
  compaction-failed     the anchor produced no summary (refusal, invalid output, cannot fit): every probe lost
  retained-but-wrong    the evidence message was kept verbatim and the answer is still wrong (misread, state confusion)
  in-summary-but-wrong  the evidence quote appears in the summary and the answer is still wrong
  summary-dropped:<kind>  the evidence is in neither: the summary lost it (constraint, progress, recall, artifact, decision)
  no-evidence:<origin>  source or reference probes without a message number: lost, place unknown
Units whose full history went unanswered are infrastructure, counted apart. Retrieval places (should have
re-read, re-read the wrong version) do not occur at stage 1: the anchor has no re-read.
"""

from __future__ import annotations

import collections
import json
import re
import sys
from pathlib import Path


def squash(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip().lower()


def main(results: Path, screen: Path, tasks: Path, generated: Path, ids: Path, out: Path) -> None:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import stage1
    kept = {r["id"]: r["kept"] for r in map(json.loads, screen.read_text().splitlines()) if r["sensitive"]}
    wanted = set(ids.read_text().split())
    meta = {t["id"]: t for t in stage1.load(tasks, generated) if t["id"] in wanted}
    blocked_path = results.parent / "runs" / "blocked.json"
    skip = set(json.loads(blocked_path.read_text())) if blocked_path.exists() else set()
    places = collections.defaultdict(collections.Counter)
    examples = collections.defaultdict(list)
    for line in results.read_text().splitlines():
        r = json.loads(line)
        if r["id"] not in wanted or r["model"] in skip or r["id"] not in kept:
            continue
        task = meta[r["id"]]
        keys = [("*", "*"), ("*", task["scenario"]), (r["model"], "*")]
        b = r.get("branches") or {}
        if (r.get("h") or 0) < 8000 and not r.get("status"):
            continue  # a prefix under 8K on this model does not count (problem.md)
        if r.get("status") or not b.get("full", {}).get("parsed", True):
            for k in keys:
                places[k]["infrastructure"] += len(kept[r["id"]])
            continue
        full, anchor = b["full"]["scores"], b["anchor"]
        plan = r.get("plan") or {}
        retained = {i + plan.get("offset", 0) for i in plan.get("retained_idx", [])}
        summary = squash(anchor.get("summary"))
        probes = {p["id"]: p for p in task["probes"]}
        for pid in kept[r["id"]]:
            if not full.get(pid) or anchor["scores"].get(pid):
                continue
            p = probes[pid]
            if anchor.get("failure"):
                place = "compaction-failed"
            elif p.get("message") is None:
                place = f"no-evidence:{p['origin']}"
            elif p["message"] in retained:
                place = "retained-but-wrong"
            elif squash(p.get("evidence")) and squash(p.get("evidence")) in summary:
                place = "in-summary-but-wrong"
            else:
                place = f"summary-dropped:{p['kind']}"
            for k in keys:
                places[k][place] += 1
            if len(examples[place]) < 6:
                examples[place].append({"id": r["id"], "model": r["model"], "probe": pid, "question": p["question"][:200],
                                        "reference": p["answer"][:120], "answer": str((anchor.get("answers") or {}).get(pid, ""))[:120]})
    report = {"|".join(k): dict(sorted(v.items())) | {"total": sum(v.values())} for k, v in sorted(places.items())}
    out.write_text(json.dumps({"budget": report, "examples": examples}, ensure_ascii=False, indent=1))
    print(json.dumps(report["*|*"], ensure_ascii=False))


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:7]))
