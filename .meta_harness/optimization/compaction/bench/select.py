"""Pick the compaction dataset from the collected candidates: at most 150 items per scenario, spread evenly.

usage: python3 -I bench/select.py <candidates dir written by collect.py> <omne-harness-benchmarks checkout>/compaction

Rules (the owner, 2026-12-10: per scenario at most 150, refined and balanced; only real multi-turn conversations
and agent trajectories, no bare tasks):
1. Only sessions (a conversation or an agent trajectory that already happened), and only those with an automatic
   grader: tests, reference, rubric, probe-answers, or a human preference between two runs.
2. The budget of a scenario is split evenly over its areas (AREAS below: the sub-fields the problem definition asks
   for, such as ops, database and debugging in coding, or junior to senior in legal); what an area cannot use goes
   to the others.
3. Inside an area the share is again even over its sources, and one source gives an area at most half of the scenario's
   budget (SOURCE_CAP): items of one source come from one generator or template and move together, so more add little.
4. Inside a source, items are taken in turns over (subscenario, language), at most one per family, in a fixed
   pseudo-random order (sha256 of SEED and the item id).
Nothing here runs a model, so the choice costs nothing and is the same on every machine.
"""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import sys
from collections import defaultdict
from pathlib import Path

SEED = "compaction-select-2026-12-10"
CAP = 180
SOURCE_CAP = CAP // 2
SCALE_THRESHOLD = 600_000
SCALE_RESERVE = 36
GRADED = {"tests", "reference", "rubric", "probe-answers", "preference"}
CODING_AREAS = {"ops", "database", "debug", "frontend", "distributed", "other-coding"}


def area(scenario: str, source: str, sub: str | None) -> str:
    if scenario == "coding":
        return sub if sub in CODING_AREAS else "other-coding"
    if scenario == "legal":
        return {"harvey-lab-glm-traces": "practice", "redline-bench-jubarte": "contract-redline", "beam-scale": "practice"}.get(source, sub or "practice")
    if scenario == "health":
        return {"psycheval": "counselling", "minimax-role-play": "role-play", "rolememo": "companionship", "realtalk": "companionship",
                "locomo": "companionship", "es-memeval": "emotional-support"}.get(source, sub or "counselling")
    if scenario == "daily-life":
        if source in ("longmemeval-s", "longmemeval-m"):
            return "long-memory"
        if source in ("mypcbench-opus", "dataclaw-zhiyaowang", "dataclaw-woctordho"):
            return "pc-assistant"
        return sub if sub in ("travel", "shopping") else "local-services"
    if scenario == "game-dev":
        return "agent-sessions" if source == "compact-bench-e2" else "web-games"
    if scenario == "general-research":
        return "search"
    if scenario == "design":
        return "visual-design" if source == "wildclawbench" else "web-ui"
    return sub or "general"


def rank(item_id: str) -> str:
    return hashlib.sha256(f"{SEED}\n{item_id}".encode()).hexdigest()


def share(budget: int, sizes: dict[str, int]) -> dict[str, int]:
    take = {k: 0 for k in sizes}
    left = budget
    while left > 0:
        open_ = sorted(k for k in sizes if take[k] < sizes[k])
        if not open_:
            break
        each = max(1, left // len(open_))
        for k in open_:
            if left == 0:
                break
            got = min(each, sizes[k] - take[k], left)
            take[k] += got
            left -= got
    return take


def pick_from_source(rows: list[dict], n: int) -> list[dict]:
    groups: dict[tuple, list] = defaultdict(list)
    for r in sorted(rows, key=lambda r: rank(r["id"])):
        groups[(str(r["subscenario"]), r["language"])].append(r)
    order = sorted(groups, key=lambda g: rank(repr(g)))
    chosen, families = [], set()
    while len(chosen) < n and any(groups.values()):
        for g in order:
            while groups[g] and groups[g][0]["family"] in families:
                groups[g].pop(0)
            if groups[g] and len(chosen) < n:
                r = groups[g].pop(0)
                chosen.append(r)
                families.add(r["family"])
    return chosen


def pick_area(rows: list[dict], n: int) -> list[dict]:
    pool = defaultdict(list)
    for r in rows:
        pool[r["source"]["name"]].append(r)
    families = {name: min(SOURCE_CAP, len({r["family"] for r in rs})) for name, rs in pool.items()}
    chosen = []
    for name, k in share(n, families).items():
        chosen += pick_from_source(pool[name], k)
    return chosen


def usable(rows: list[dict]) -> int:
    by_source = defaultdict(set)
    for r in rows:
        by_source[r["source"]["name"]].add(r["family"])
    return sum(min(SOURCE_CAP, len(f)) for f in by_source.values())


def read(root: Path) -> list[dict]:
    rows = []
    for path in sorted(root.glob("*/*.jsonl.gz")):
        with gzip.open(path, "rt", encoding="utf-8") as f:
            for line in f:
                r = json.loads(line)
                r["_subset"], r["_file"] = path.parent.name, path.name
                rows.append(r)
    return rows


def main(candidates: Path, out: Path) -> int:
    record = json.loads((candidates / "sources.json").read_text(encoding="utf-8"))
    rows = [r for r in read(candidates) if r["_subset"] == "sessions" and r["grader"]["kind"] in GRADED]
    diag_path = out / "labels" / "diagnostic.txt"
    diag_ids = set(diag_path.read_text().split()) if diag_path.exists() else set()
    by_area: dict[str, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    for r in rows:
        by_area[r["scenario"]][area(r["scenario"], r["source"]["name"], r["subscenario"])].append(r)
    chosen, summary = [], {}
    for scenario in sorted(by_area):
        areas = by_area[scenario]
        picked_by_area: dict[str, list[dict]] = defaultdict(list)
        used_families: set[str] = set()
        for a, rs in sorted(areas.items()):
            for r in sorted(rs, key=lambda x: x["id"]):
                if r["id"] in diag_ids and r["family"] not in used_families:
                    picked_by_area[a].append(r)
                    used_families.add(r["family"])
        scale_areas = {a: [r for r in rs if r.get("approx_tokens", 0) >= SCALE_THRESHOLD and r["family"] not in used_families] for a, rs in areas.items()}
        scale_areas = {a: rs for a, rs in scale_areas.items() if rs}
        scale_quota = share(SCALE_RESERVE, {a: usable(rs) for a, rs in scale_areas.items()}) if scale_areas else {}
        for a, q in sorted(scale_quota.items()):
            got = pick_area(scale_areas[a], q)
            picked_by_area[a].extend(got)
            used_families.update(r["family"] for r in got)
        rem_budget = max(0, CAP - sum(len(v) for v in picked_by_area.values()))
        rem_areas = {a: [r for r in rs if r["family"] not in used_families] for a, rs in areas.items()}
        quota = share(rem_budget, {a: usable(rs) for a, rs in rem_areas.items()})
        summary[scenario] = {}
        for a in sorted(areas):
            got = picked_by_area[a] + pick_area(rem_areas[a], quota.get(a, 0))
            chosen += got
            summary[scenario][a] = {"candidates": len(areas[a]), "chosen": len(got),
                                    "chosen_600k": sum(1 for r in got if r.get("approx_tokens", 0) >= SCALE_THRESHOLD),
                                    "chosen_850k": sum(1 for r in got if r.get("approx_tokens", 0) >= 850_000)}
    for sub in ("sessions", "tasks"):
        for old in (out / sub).glob("*.jsonl.gz") if (out / sub).exists() else []:
            old.unlink()
    files: dict[str, dict[str, dict]] = defaultdict(dict)
    by_file: dict[tuple, list] = defaultdict(list)
    for r in sorted(chosen, key=lambda r: r["id"]):
        by_file[(r["_subset"], r["_file"])].append(r)
    for (sub, name), group in sorted(by_file.items()):
        buffer = io.BytesIO()
        with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as gz:
            for r in group:
                clean = {k: v for k, v in r.items() if not k.startswith("_")}
                gz.write((json.dumps(clean, ensure_ascii=False, sort_keys=True) + "\n").encode())
        (out / sub).mkdir(parents=True, exist_ok=True)
        (out / sub / name).write_bytes(buffer.getvalue())
        files[group[0]["source"]["name"]][f"{sub}/{name}"] = {"sha256": hashlib.sha256(buffer.getvalue()).hexdigest(),
                                                               "bytes": len(buffer.getvalue()), "lines": len(group)}
    sources = {}
    for name, s in record["sources"].items():
        mine = [r for r in chosen if r["source"]["name"] == name]
        if not mine:
            continue
        sources[name] = {**s, "candidates": s["rows"], "rows": len(mine), "files": dict(sorted(files[name].items())),
                         "by_scenario": dict(sorted({k: sum(r["scenario"] == k for r in mine) for k in {r["scenario"] for r in mine}}.items())),
                         "by_language": dict(sorted({k: sum(r["language"] == k for r in mine) for k in {r["language"] for r in mine}}.items()))}
    dropped = sorted(set(record["sources"]) - set(sources))
    out_record = {**record, "sources": sources, "generated_by": "bench/collect.py, then bench/select.py",
                  "selection": {"seed": SEED, "cap_per_scenario": CAP, "cap_per_source_in_scenario": SOURCE_CAP, "subset": "sessions", "graded_kinds": sorted(GRADED),
                                "candidates": sum(s["rows"] for s in record["sources"].values()), "chosen": len(chosen),
                                "sources_without_any_chosen_item": dropped, "by_scenario_and_area": summary}}
    (out / "sources.json").write_text(json.dumps(out_record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(chosen)} chosen of {out_record['selection']['candidates']} candidates")
    for scenario, areas in summary.items():
        print(f"  {scenario}: {sum(a['chosen'] for a in areas.values())}  " + "  ".join(f"{k}={v['chosen']}/{v['candidates']}" for k, v in areas.items()))
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    sys.exit(main(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()))
