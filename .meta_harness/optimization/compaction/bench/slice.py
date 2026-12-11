"""Label the selected dataset with its exam probes and difficulty, and cut it into slices (protocol 4.1, 4.4).

Runs after select.py and before card.py, on the data repo's `compaction/` directory:

  python3 -I bench/slice.py <data repo>/compaction

Inputs, all in `<data>/labels/`: `exam-probes.jsonl.gz` (per item: the probes that passed the sensitivity
prescreen, with their verdicts), `difficulty.jsonl` (per item: the panel's level), and `diagnostic.txt`
(item ids read one by one, each standing for one kind of failure) and `looked-at.txt` (items already run
many times before the cut, such as the variance pilot's: they may only be tuning). Each item gains `sensitive`,
`difficulty`, `difficulty_panel`, `user_category` and `exam_probes`.

A cut is final: `labels/splits.json` (item id to tuning or holdout) is read first, and a family with an item in it
keeps that split, so relabelling a scenario or adding items never moves an item between slices (protocol 4.4: a use
only ever moves from holdout to tuning). The file is written back after each cut.

New families are cut by family, stratified by scenario x language x difficulty, with a fixed seed: in each
stratum the families are ordered by sha256(seed, family). Items whose task statements are near duplicates (5-gram
Jaccard of the user turns, without the source's shared template, at least NEAR) are joined into one family first, so they never straddle
slices. Each stratum's holdout count is its share rounded with a seeded offset, filled in hash order from
families not looked at. Diagnostic items come out of tuning. Nothing here runs a model.
"""

from __future__ import annotations

import collections
import gzip
import hashlib
import io
import json
import re
import sys
from pathlib import Path

SEED = "compaction-slice-2026-12-11"
HOLDOUT_SHARE = 0.4
NEAR = 0.8
TEMPLATE = 0.2
SPLITS = ("diagnostic", "tuning", "holdout")


def rank(key: str) -> str:
    return hashlib.sha256(f"{SEED}\n{key}".encode()).hexdigest()


def shingles(text: str) -> set[str]:
    words = re.findall(r"\w+", text.lower())[:2000]
    if len(words) < 50:  # scripts without spaces between words: character 5-grams
        chars = re.sub(r"\s+", "", text.lower())[:6000]
        return {chars[i:i + 5] for i in range(max(0, len(chars) - 4))}
    return {" ".join(words[i:i + 5]) for i in range(len(words) - 4)}


def user_text(row: dict) -> str:
    return "\n".join(m.get("content") or "" for m in row["messages"] if m["role"] == "user")


def joined_families(rows: list[dict]) -> dict[str, str]:
    """Union families whose user turns are near duplicates; returns family -> representative.

    Many sources wrap every task in the same template (a file list, a tool manual, "complete the task in
    task.md"). Shingles found in more than TEMPLATE of a source's items are that template and are left out
    before comparing, so only task-specific text decides.
    """
    parent = {r["family"]: r["family"] for r in rows}

    def find(f: str) -> str:
        while parent[f] != f:
            parent[f] = parent[parent[f]]
            f = parent[f]
        return f

    by_source: dict[str, list] = collections.defaultdict(list)
    for r in rows:
        by_source[r["source"]["name"]].append((r["family"], shingles(user_text(r))))
    for items in by_source.values():
        df = collections.Counter(x for _, sig in items for x in sig)
        limit = max(2, TEMPLATE * len(items))
        sigs = [(f, {x for x in sig if df[x] <= limit}) for f, sig in items]
        for i, (fa, sa) in enumerate(sigs):
            for fb, sb in sigs[i + 1:]:
                if len(sa) >= 20 and len(sb) >= 20 and len(sa & sb) / len(sa | sb) >= NEAR:
                    parent[find(fa)] = find(fb)
    return {f: find(f) for f in parent}


def main(data: Path) -> None:
    labels = data / "labels"
    probes = {r["id"]: r for r in map(json.loads, gzip.open(labels / "exam-probes.jsonl.gz", "rt"))}
    levels = {r["id"]: r for r in map(json.loads, (labels / "difficulty.jsonl").read_text().splitlines())}
    diagnostic = set((labels / "diagnostic.txt").read_text().split()) if (labels / "diagnostic.txt").exists() else set()
    rows = []
    for path in sorted((data / "sessions").glob("*.jsonl.gz")):
        rows += [json.loads(line) for line in gzip.open(path, "rt")]
    joined = joined_families(rows)
    for r in rows:
        p = probes.get(r["id"]) or {}
        level = levels.get(r["id"])
        r["sensitive"] = bool(p.get("sensitive"))
        r["exam_probes"] = p.get("probes") or []
        r["difficulty"] = level["level"] if level else ("not-sensitive" if p.get("status") == "ok" else "not-measured")
        r["difficulty_panel"] = level["panel"] if level else None
        r["user_category"] = "human"
    strata: dict[tuple, list] = collections.defaultdict(list)
    family_rows: dict[str, list] = collections.defaultdict(list)
    for r in rows:
        family_rows[joined[r["family"]]].append(r)
    for fam, members in family_rows.items():
        head = min(members, key=lambda r: r["id"])
        strata[(head["scenario"], head["language"], head["difficulty"])].append(fam)
    looked = set((labels / "looked-at.txt").read_text().split()) if (labels / "looked-at.txt").exists() else set()
    pinned = {joined[r["family"]] for r in rows if r["id"] in looked}
    cut = json.loads((labels / "splits.json").read_text()) if (labels / "splits.json").exists() else {}
    split_of = {}
    for r in rows:
        if r["id"] in cut:
            fam = joined[r["family"]]
            if split_of.setdefault(fam, cut[r["id"]]) != cut[r["id"]]:
                sys.exit(f"family {fam} has items cut into both slices")
    for key, fams in sorted(strata.items()):
        fams = [f for f in fams if f not in split_of]
        fams.sort(key=rank)
        offset = int(rank("|".join(key))[:8], 16) / 16 ** 8
        target = int(len(fams) * HOLDOUT_SHARE + offset)  # the stratum's holdout count, rounded by a seeded offset
        free = [f for f in fams if f not in pinned]
        for f in fams:
            split_of[f] = "tuning"
        for f in free[:target]:
            split_of[f] = "holdout"
    for r in rows:
        r["split"] = cut[r["id"]] = split_of[joined[r["family"]]]
        if r["id"] in diagnostic:
            if r["split"] != "tuning":
                sys.exit(f"diagnostic item {r['id']} is not in tuning")
            r["split"] = "diagnostic"
    present = {r["id"] for r in rows}
    (labels / "splits.json").write_text(json.dumps({i: cut[i] for i in sorted(cut) if i in present}, indent=0) + "\n")
    for old in (data / "sessions").glob("*.jsonl.gz"):
        old.unlink()
    record = json.loads((data / "sources.json").read_text())
    files: dict[str, dict] = collections.defaultdict(dict)
    groups: dict[tuple, list] = collections.defaultdict(list)
    for r in sorted(rows, key=lambda r: r["id"]):
        groups[(r["source"]["name"], r.pop("split"))].append(r)
    for (source, split), group in sorted(groups.items()):
        buffer = io.BytesIO()
        with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as gz:
            for r in group:
                gz.write((json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n").encode())
        name = f"sessions/{source}.{split}.jsonl.gz"
        (data / name).write_bytes(buffer.getvalue())
        files[source][name] = {"sha256": hashlib.sha256(buffer.getvalue()).hexdigest(), "bytes": len(buffer.getvalue()), "lines": len(group)}
    for source, s in record["sources"].items():
        s["files"] = dict(sorted(files[source].items()))
    counts = collections.Counter((g[0], s) for (g, s) in [((r["scenario"],), split) for (src, split), grp in groups.items() for r in grp])
    record["slicing"] = {"seed": SEED, "holdout_share": HOLDOUT_SHARE, "near_duplicate_jaccard": NEAR, "strata": "scenario x language x difficulty", "kept_from_previous_cut": "labels/splits.json",
                         "joined_families": sum(1 for f, rep in joined.items() if f != rep), "diagnostic": len(diagnostic), "looked_at": len(looked),
                         "by_split": dict(collections.Counter(s for (_, s), grp in groups.items() for _ in grp)),
                         "by_scenario_and_split": {f"{k[0][0]}/{k[1]}": v for k, v in sorted(counts.items())},
                         "generated_by": "bench/slice.py"}
    (data / "sources.json").write_text(json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(record["slicing"]["by_split"]), "joined families:", record["slicing"]["joined_families"])


if __name__ == "__main__":
    main(Path(sys.argv[1]))
