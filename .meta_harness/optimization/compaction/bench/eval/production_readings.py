"""Readings of the shipped compaction with production's own settings: 1M window, compaction at 20%, `Sessions` for look-ups.

    python3 -I bench/eval/production_readings.py --rows <directory>  # summarise raw rows into readings.json and the tables
    python3 -I bench/eval/production_readings.py                     # rewrite the tables of the README from readings.json
    python3 -I bench/eval/production_readings.py --check             # exit 1 when the README differs from readings.json

<directory> holds beam.jsonl, real.jsonl, longbench.jsonl, code.jsonl and recall.jsonl, one JSON object a line.
Raw rows carry questions and answers of the suites and stay out of the repository.
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import random
import statistics
import sys
from pathlib import Path

ROUND = Path(__file__).resolve().parents[2] / "rounds" / "readings-20261224-production"
READINGS = ROUND / "readings.json"
PAGE = ROUND / "README.md"
RESAMPLES = 4000
FEWEST_SAMPLES = 10  # resampling fewer samples than this gives an interval that says nothing

MODELS = {"deepseek": "DeepSeek V4.1 Flash", "luna": "GPT-6 Luna"}
SUITES = {
    "real": "自建真实长会话",
    "beam-100K": "BEAM 10 万档",
    "beam-500K": "BEAM 50 万档",
    "beam-1M": "BEAM 百万档",
    "beam-10M": "BEAM 千万档",
    "longbench": "LongBench v2",
}
COUNTED = {"code": "The Complexity Trap", "recall": "Compact-Bench 召回"}
KINDS = {
    "abstention": "没提过就说没提过",
    "contradiction_resolution": "指出前后矛盾",
    "event_ordering": "排出先后次序",
    "information_extraction": "找出一个事实",
    "instruction_following": "照早先的要求做",
    "knowledge_update": "用改过之后的值",
    "multi_session_reasoning": "合并几处的信息",
    "preference_following": "照早先的偏好答",
    "summarization": "概括",
    "temporal_reasoning": "推算时间",
}
BINS = ((0, 5), (6, 15), (16, 50), (51, 100), (101, None))


def suite_of(row: dict) -> str:
    return f"beam-{row['id'].split('/')[0]}" if row["suite"] == "beam" else row["suite"]


def mean(values) -> float:
    return round(100 * statistics.mean(values), 1)


def difference(left: dict, right: dict) -> dict:
    """Left minus right on the same questions, in points. The interval resamples whole samples with all answers to one."""
    if left.keys() != right.keys():
        raise SystemExit(f"arms answered different questions: {len(left.keys() ^ right.keys())} unmatched")
    groups = collections.defaultdict(list)
    for key, value in left.items():
        groups[key[0]].append(value - right[key])
    samples = list(groups.values())

    def points(drawn: list[list[float]]) -> float:
        return 100 * sum(map(sum, drawn)) / sum(map(len, drawn))

    gap = {"points": round(points(samples), 1), "samples": len(samples)}
    if len(samples) < FEWEST_SAMPLES:
        return gap
    draw = random.Random(7)
    spread = sorted(points(draw.choices(samples, k=len(samples))) for _ in range(RESAMPLES))
    return {**gap, "low": round(spread[RESAMPLES // 40], 1), "high": round(spread[-RESAMPLES // 40 - 1], 1)}


def passes(rows: list[dict], arm: str) -> dict:
    return {(row["id"], row["q"], row["model"]): float(row["pass"]) for row in rows if row["arm"] == arm}


def versions(rows: list[dict]) -> dict:
    arms = {arm: passes(rows, arm) for arm in ("before", "after")}
    return {
        "answers": len(arms["after"]),
        "score": {arm: mean(cells.values()) for arm, cells in arms.items()},
        "difference": difference(arms["after"], arms["before"]),
    }


def load(root: Path, name: str, sources: dict) -> list[dict]:
    raw = (root / f"{name}.jsonl").read_bytes()
    sources[f"{name}.jsonl"] = hashlib.sha256(raw).hexdigest()
    return [json.loads(line) for line in raw.decode().split("\n") if line]


def history(rows: list[dict], arm: str) -> dict:
    samples = {row["id"]: row for row in rows if row["arm"] == arm}.values()
    folds = [row["compactions"] for row in samples]
    return {
        "compactions": {"median": statistics.median(folds), "most": max(folds)},
        "handedOff": sum(row["handoffs"] > 0 for row in samples),
        "lookupsPerAnswer": round(statistics.mean(row["lookups"] for row in rows if row["arm"] == arm), 1),
        "usdPerAnswer": round(statistics.mean(row["cost"] for row in rows if row["arm"] == arm), 4),
        "medianSeconds": round(statistics.median(row["seconds"] for row in rows if row["arm"] == arm), 1),
    }


def after_source(rows: list[dict]) -> dict:
    """Scores by how many times the current version compacted after the last source of an answer was said."""
    placed = {(r["id"], r["q"]): r["through"][1] for r in rows if r["arm"] == "after" and r["through"] and r["kind"] != "event_ordering"}
    out = {}
    for low, high in BINS:
        cells = [r for r in rows if (r["id"], r["q"]) in placed and low <= placed[r["id"], r["q"]] <= (high or 10**9)]
        if cells:
            out[f"{low}-{high}" if high else f"{low}+"] = {
                "answers": sum(r["arm"] == "after" for r in cells),
                "score": {arm: mean(r["pass"] for r in cells if r["arm"] == arm) for arm in ("before", "after")},
            }
    return out


def summarise(root: Path) -> dict:
    out: dict = {"sources": {}}
    rows: dict[tuple, dict] = {}
    for name in ("beam", "real", "longbench"):
        for row in load(root, name, out["sources"]):
            if row["model"] in MODELS and not row["error"]:
                rows[row["suite"], row["model"], row["arm"], row["id"], row["q"]] = row
    of = collections.defaultdict(list)
    for row in rows.values():
        of[suite_of(row)].append(row)
    out["suites"] = {
        name: {
            "samples": len({r["id"] for r in of[name]}),
            "medianKiloTokens": statistics.median({r["id"]: r["K"] for r in of[name]}.values()),
            **versions(of[name]),
            "models": {m: versions([r for r in of[name] if r["model"] == m]) for m in MODELS},
            "history": {arm: history(of[name], arm) for arm in ("before", "after")},
        }
        for name in SUITES
    }
    whole = {}
    for name, members in {"beam": [s for s in SUITES if s.startswith("beam")], "longbench": ["longbench"]}.items():
        cells = [r for member in members for r in of[member] if r["model"] == "deepseek"]
        full = passes(cells, "full")
        arms = {arm: {k: v for k, v in passes(cells, arm).items() if k in full} for arm in ("before", "after")}
        whole[name] = {
            "samples": len({key[0] for key in full}),
            "answers": len(full),
            "score": {"full": mean(full.values()), **{arm: mean(v.values()) for arm, v in arms.items()}},
            "difference": {arm: difference(v, full) for arm, v in arms.items()},
        }
    out["uncompacted"] = whole
    out["afterSource"] = {name: after_source([r for r in of[name] if r["arm"] != "full"]) for name in ("beam-500K", "beam-1M", "beam-10M")}
    kinds = {}
    for name in ("beam-500K", "beam-1M", "beam-10M"):
        now = [r for r in of[name] if r["arm"] == "after"]
        kinds[name] = {
            "wrong": sum(not r["pass"] for r in now),
            "wrongWithoutLookup": sum(not r["pass"] and not r["lookups"] for r in now),
            "kinds": {k: {"score": mean(r["pass"] for r in now if r["kind"] == k), "looked": mean(r["lookups"] > 0 for r in now if r["kind"] == k)} for k in KINDS},
        }
    out["kinds"] = kinds
    counted = {}
    for name in COUNTED:
        cells = load(root, name, out["sources"])
        arms = {arm: {(r["id"],): r["share"] for r in cells if r["arm"] == arm} for arm in ("before", "after")}
        counted[name] = {"samples": len(arms["after"]), "score": {a: mean(v.values()) for a, v in arms.items()}, "meanCompactions": round(statistics.mean(r["compactions"] for r in cells if r["arm"] == "after"), 1)}
    out["counted"] = counted
    return out


def interval(cell: dict) -> str:
    return f"{cell['points']:+.1f}" + (f"（{cell['low']:+.1f} 到 {cell['high']:+.1f}）" if "low" in cell else "")


def table(head: list[str], rows: list[list]) -> str:
    lines = ["| " + " | ".join(head) + " |", "| --- |" + " ---: |" * (len(head) - 1)]
    return "\n".join(lines + ["| " + " | ".join(map(str, row)) + " |" for row in rows])


def tables(readings: dict) -> dict[str, str]:
    suites = readings["suites"]
    scores = []
    for name, label in SUITES.items():
        cell = suites[name]
        scores.append([label, cell["samples"], cell["answers"], f"{cell['score']['before']:.1f}", f"**{cell['score']['after']:.1f}**", interval(cell["difference"])])
    models = [
        [label, *(f"{suites[name]['models'][m]['score'][arm]:.1f}" for m in MODELS for arm in ("before", "after"))]
        for name, label in SUITES.items()
    ]
    whole = [
        [label, cell["samples"], cell["answers"], *(f"{cell['score'][arm]:.1f}" for arm in ("full", "before", "after")), interval(cell["difference"]["before"]), interval(cell["difference"]["after"])]
        for label, cell in ((title, readings["uncompacted"][key]) for key, title in (("beam", "BEAM"), ("longbench", "LongBench v2")))
    ]
    source = []
    for low, high in BINS:
        key = f"{low}-{high}" if high else f"{low}+"
        row = [f"{low}–{high} 次" if high else f"{low} 次以上"]
        for name in readings["afterSource"]:
            cell = readings["afterSource"][name].get(key)
            row.append(f"{cell['score']['before']:.0f} → {cell['score']['after']:.0f}（{cell['answers']}）" if cell else "–")
        source.append(row)
    kinds = [
        [label, *(f"{cell['kinds'][k]['score']:.0f} / {cell['kinds'][k]['looked']:.0f}" for cell in readings["kinds"].values())]
        for k, label in KINDS.items()
    ]
    cost = []
    for name, label in SUITES.items():
        past, now = (suites[name]["history"][arm] for arm in ("before", "after"))
        folds = [f"{h['compactions']['median']:g} / {h['compactions']['most']}" for h in (past, now)]
        cost.append([label, *folds, f"{past['handedOff']} → {now['handedOff']}", f"{past['lookupsPerAnswer']} → {now['lookupsPerAnswer']}", f"{past['medianSeconds']:g} → {now['medianSeconds']:g}", f"{100 * past['usdPerAnswer']:.2f} → {100 * now['usdPerAnswer']:.2f}"])
    counted = [[label, c["samples"], f"{c['score']['before']:.1f}", f"**{c['score']['after']:.1f}**", c["meanCompactions"]] for label, c in ((COUNTED[k], readings["counted"][k]) for k in COUNTED)]
    beam = [SUITES[name] for name in readings["afterSource"]]
    return {
        "scores": table(["题", "样本", "答题数", "改之前", "现行版本", "差"], scores),
        "models": table(["题", *(f"{label}，{arm}" for label in MODELS.values() for arm in ("改之前", "现行"))], models),
        "uncompacted": table(["题", "样本", "答题数", "不压缩", "改之前", "现行版本", "改之前 − 不压缩", "现行 − 不压缩"], whole),
        "after-source": table(["答案说出来之后又压了", *beam], source),
        "kinds": table(["题型", *beam], kinds),
        "counted": table(["题", "样本", "改之前", "现行版本", "平均压缩次数"], counted),
        "cost": table(["题", "压缩次数（中位 / 最多），改之前", "现行", "发生交接的样本", "每题回读次数", "每题秒数（中位）", "每题美分"], cost),
    }


def rendered(page: str, readings: dict) -> str:
    for name, body in tables(readings).items():
        begin, end = f"<!-- generated:{name} -->", f"<!-- /generated:{name} -->"
        head, rest = page.split(begin)
        _, tail = rest.split(end)
        page = f"{head}{begin}\n\n{body}\n\n{end}{tail}"
    return page


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--rows", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.rows:
        READINGS.write_text(json.dumps(summarise(args.rows), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    page = PAGE.read_text(encoding="utf-8")
    fresh = rendered(page, json.loads(READINGS.read_text(encoding="utf-8")))
    if args.check:
        if fresh != page:
            print("the tables differ from readings.json; run this script without --check")
        return int(fresh != page)
    PAGE.write_text(fresh, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
