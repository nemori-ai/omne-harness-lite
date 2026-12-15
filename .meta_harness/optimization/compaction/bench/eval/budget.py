from __future__ import annotations

import collections
import json
import re
import sys
from pathlib import Path


def squash(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip().lower()


def run_scale_budget(
    results: Path,
    tasks_path: Path,
    generated: Path | None,
    out: Path,
    strategy: str = "anchor",
    arm: str = "lookup",
) -> dict:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import stage1

    meta = {t["id"]: t for t in stage1.load(tasks_path, generated)}
    places: dict[tuple[str, str], collections.Counter] = collections.defaultdict(collections.Counter)
    examples: dict[str, list[dict]] = collections.defaultdict(list)

    for line in results.read_text().splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        if r["id"] not in meta:
            continue
        task = meta[r["id"]]
        keys = [("*", "*"), ("*", task["scenario"]), (r["model"], "*")]
        if r.get("status") != "ok" or not (r.get("upper") or {}).get("parsed", True):
            for k in keys:
                places[k]["infrastructure"] += len(task.get("probes") or [])
            continue
        upper_scores = (r.get("upper") or {}).get("scores") or {}
        srec = (r.get("strategies") or {}).get(strategy) or {}
        arec = (srec.get("arms") or {}).get(arm) or {}
        ascores = arec.get("scores") or {}
        offset = 1 if (task["messages"] and task["messages"][0]["role"] == "system") else 0
        receipts = srec.get("epoch_receipts") or []
        lookup_calls = int(arec.get("lookup_calls") or 0)
        ehits = arec.get("evidence_hits") or {}

        for p in task.get("probes") or []:
            pid = p["id"]
            if not upper_scores.get(pid) or ascores.get(pid):
                continue
            if srec.get("failed_reason") or arec.get("failure"):
                place = "compaction-failed"
            elif p.get("message") is None:
                place = f"no-evidence:{p.get('origin', 'source')}"
            elif ehits.get(pid) is True:
                place = "looked-up-but-misread"
            elif arm == "lookup":
                place = "looked-up-wrong-entry" if lookup_calls > 0 else "should-have-looked-up"
            else:
                place = f"summary-dropped:{p['kind']}"
            for k in keys:
                places[k][place] += 1
            if len(examples[place]) < 6:
                examples[place].append(
                    {
                        "id": r["id"],
                        "model": r["model"],
                        "probe": pid,
                        "message": p.get("message"),
                        "offset": offset,
                        "epochs": len(receipts),
                        "lookup_calls": lookup_calls,
                        "question": p["question"][:200],
                        "reference": str(p["answer"])[:120],
                        "answer": str((arec.get("answers") or {}).get(pid, ""))[:120],
                    }
                )
    report = {"|".join(k): dict(sorted(v.items())) | {"total": sum(v.values())} for k, v in sorted(places.items())}
    payload = {"strategy": strategy, "arm": arm, "budget": report, "examples": examples}
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n")
    print(json.dumps(report.get("*|*", {"total": 0}), ensure_ascii=False))
    return payload


def main(results: Path, screen: Path, tasks: Path, generated: Path, ids: Path, out: Path) -> None:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import stage1

    kept = {r["id"]: r["kept"] for r in map(json.loads, screen.read_text().splitlines()) if r["sensitive"]}
    wanted = set(ids.read_text().split())
    meta = {t["id"]: t for t in stage1.load(tasks, generated) if t["id"] in wanted}
    counted = stage1.counted(results)
    places = collections.defaultdict(collections.Counter)
    examples = collections.defaultdict(list)
    for line in results.read_text().splitlines():
        r = json.loads(line)
        if r["id"] not in wanted or r["model"] not in counted or r["id"] not in kept:
            continue
        task = meta[r["id"]]
        keys = [("*", "*"), ("*", task["scenario"]), (r["model"], "*")]
        b = r.get("branches") or {}
        if (r.get("h") or 0) < 8000 and not r.get("status"):
            continue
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
                examples[place].append(
                    {
                        "id": r["id"],
                        "model": r["model"],
                        "probe": pid,
                        "question": p["question"][:200],
                        "reference": p["answer"][:120],
                        "answer": str((anchor.get("answers") or {}).get(pid, ""))[:120],
                    }
                )
    report = {"|".join(k): dict(sorted(v.items())) | {"total": sum(v.values())} for k, v in sorted(places.items())}
    out.write_text(json.dumps({"budget": report, "examples": examples}, ensure_ascii=False, indent=1))
    print(json.dumps(report["*|*"], ensure_ascii=False))


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "--scale":
        res_p = Path(sys.argv[2])
        tasks_p = Path(sys.argv[3])
        gen_p = Path(sys.argv[4]) if sys.argv[4] != "-" else None
        out_p = Path(sys.argv[5])
        strat_arg = sys.argv[6] if len(sys.argv) > 6 else "anchor"
        arm_arg = sys.argv[7] if len(sys.argv) > 7 else "lookup"
        run_scale_budget(res_p, tasks_p, gen_p, out_p, strat_arg, arm_arg)
    else:
        main(*map(Path, sys.argv[1:7]))
