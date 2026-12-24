"""Readings of the shipped compaction on question suites outside this topic's own data set.

    python3 -I bench/eval/shipped_readings.py --rows <directory>  # summarise raw rows into readings.json and the tables
    python3 -I bench/eval/shipped_readings.py                     # rewrite the tables of the README from readings.json
    python3 -I bench/eval/shipped_readings.py --check             # exit 1 when the README differs from readings.json

<directory> holds one folder per batch (small-plain, small-high, large-high) with the raw rows, one JSON object a line.
Raw rows carry questions and answers of the suites and stay out of the repository.
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import random
import sys
from pathlib import Path

ROUND = Path(__file__).resolve().parents[2] / "rounds" / "readings-20261224"
READINGS = ROUND / "readings.json"
PAGE = ROUND / "README.md"
RESAMPLES = 4000
FEWEST_SESSIONS = 10  # resampling fewer sessions than this gives an interval that says nothing

ARMS = {
    "before": ("state-folded-omne-before", "改之前"),
    "after": ("state-folded-omne-after", "改之后"),
    "index": ("state-folded-omne-map", "改之后加新索引"),
    "research": ("state-folded-wz", "研究实现"),
}
PAIRS = (("after", "before"), ("index", "after"), ("after", "research"))
MODELS = {"deepseek-v4.1-flash": "DeepSeek V4.1 Flash", "claude-haiku-5.5": "Claude Haiku 5.5", "gpt-6-luna": "GPT-6 Luna"}
BATCHES = {
    "small-high": {
        "own_real_sessions": "自建真实长会话",
        "beam": "BEAM",
        "longmemeval": "LongMemEval-S",
        "browsecomp_plus": "BrowseComp-Plus",
    },
    "small-plain": {
        "compact_bench_recall": "Compact-Bench 召回",
        "compact_bench_coding": "Compact-Bench 改代码",
        "own_planted_facts": "自建埋点会话",
        "longbench_v2": "LongBench v2",
        "beam": "BEAM",
        "longmemeval": "LongMemEval-S",
        "browsecomp_plus": "BrowseComp-Plus",
        "own_stress_sessions": "自建压力会话",
        "own_real_sessions": "自建真实长会话",
    },
    "large-high": {"beam": "BEAM", "longmemeval": "LongMemEval-S"},
}
UNLIKE = {"small-plain"}  # its suites score in different ways, so they have no total
SESSION_KEYS = ("session_id", "chat_id", "question_id", "query_id", "instance_id", "task_id", "sample_id")


def session_of(row: dict) -> str:
    return next(str(row[key]) for key in SESSION_KEYS if row.get(key) is not None)


def model_of(row: dict) -> str:
    return next(name for name in MODELS if name in row["model"])


def score_of(row: dict) -> float:
    return float(row["active_recall"]) if "active_recall" in row else float(bool(row["pass"]))


def difference(left: dict, right: dict) -> dict:
    """Left minus right on the same questions. The interval resamples whole sessions, with all models' answers to one."""
    if left.keys() != right.keys():
        raise SystemExit(f"arms answered different questions: {len(left.keys() ^ right.keys())} unmatched")
    groups = collections.defaultdict(list)
    for key, value in left.items():
        groups[key[:2]].append(value - right[key])  # suite and session
    sessions = list(groups.values())

    def mean(sample: list[list[float]]) -> float:
        return 100 * sum(map(sum, sample)) / sum(map(len, sample))

    gap = {"points": round(mean(sessions), 1), "sessions": len(sessions)}
    if len(sessions) < FEWEST_SESSIONS:
        return gap
    draw = random.Random(7)
    spread = sorted(mean(draw.choices(sessions, k=len(sessions))) for _ in range(RESAMPLES))
    low, high = spread[RESAMPLES // 40], spread[-RESAMPLES // 40 - 1]
    return {**gap, "low": round(low, 1), "high": round(high, 1)}


def summary(arms: dict[str, dict]) -> dict:
    return {
        "answers": len(next(iter(arms.values()))),
        "score": {arm: round(100 * sum(rows.values()) / len(rows), 1) for arm, rows in arms.items()},
        "difference": {f"{a}-{b}": difference(arms[a], arms[b]) for a, b in PAIRS},
    }


def summarise(root: Path) -> dict:
    out: dict = {"batches": {}, "sources": {}}
    for batch, suites in BATCHES.items():
        whole: dict[str, dict] = {arm: {} for arm in ARMS}
        by_model: dict[str, dict] = {}
        spent = dict.fromkeys(ARMS, 0.0)
        folds: dict[str, list] = {arm: [] for arm in ARMS}
        cells = {}
        for name in suites:
            path = root / batch / f"{name}.jsonl"
            raw = path.read_bytes()
            out["sources"][f"{batch}/{path.name}"] = hashlib.sha256(raw).hexdigest()
            arms: dict[str, dict] = {arm: {} for arm in ARMS}
            for line in raw.decode().split("\n"):
                if not line:
                    continue
                row = json.loads(line)
                arm = next(key for key, (strategy, _) in ARMS.items() if strategy == row["strategy"])
                # Recall is counted without a model, so its rows repeat for each model.
                model = "" if "active_recall" in row else model_of(row)
                key = (name, session_of(row), str(row.get("probe_id")), model)
                for rows in (arms, whole, by_model.setdefault(model, {a: {} for a in ARMS})):
                    rows[arm][key] = score_of(row)
                spent[arm] += row.get("total_cost_usd") or 0
                if "compaction_count" in row:
                    folds[arm].append(row["compaction_count"])
            cells[name] = summary(arms)
        out["batches"][batch] = {
            "suites": cells,
            **({} if batch in UNLIKE else {"models": {m: summary(by_model[m]) for m in MODELS}, "all": summary(whole)}),
            "answerUsd": {arm: round(value, 2) for arm, value in spent.items()},
            "meanCompactions": {arm: round(sum(v) / len(v), 1) for arm, v in folds.items()},
        }
    return out


def interval(cell: dict) -> str:
    return f"{cell['points']:+.1f}" + (f"（{cell['low']:+.1f} 到 {cell['high']:+.1f}）" if "low" in cell else "")


def table(batch: dict, names: dict[str, str], total: bool) -> str:
    head = ["题", "会话", "答题数", *(label for _, label in ARMS.values()), "改之后 − 改之前", "新索引 − 改之后", "改之后 − 研究实现"]
    rows = [(label, batch["suites"][name]) for name, label in names.items()]
    if total:
        rows += [(f"合计，{MODELS[model]}", cell) for model, cell in batch["models"].items()]
        rows.append(("**合计**", batch["all"]))
    lines = ["| " + " | ".join(head) + " |", "| --- |" + " ---: |" * (len(head) - 1)]
    for label, cell in rows:
        values = [f"{cell['score'][arm]:.1f}" for arm in ARMS]
        gaps = [interval(cell["difference"][f"{a}-{b}"]) for a, b in PAIRS]
        sessions = str(cell["difference"]["after-before"]["sessions"])
        lines.append("| " + " | ".join([label, sessions, str(cell["answers"]), *values, *gaps]) + " |")
    return "\n".join(lines)


def rendered(page: str, readings: dict) -> str:
    for batch, names in BATCHES.items():
        begin, end = f"<!-- generated:{batch} -->", f"<!-- /generated:{batch} -->"
        head, rest = page.split(begin)
        _, tail = rest.split(end)
        body = table(readings["batches"][batch], names, total=batch not in UNLIKE)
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
