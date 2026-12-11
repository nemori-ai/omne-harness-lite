"""Stage-0 detail readings, replayed from stored stage-1 results without any model call.

  python3 -I bench/eval/replay.py <results.jsonl> <screen-verdicts.jsonl> <tasks.jsonl.gz> <probes-gen.jsonl> <out.json> [ids.txt]

A detail is a token a reader cannot rebuild from sense alone: a number of three or more characters, a date,
a path (rooted, or ending in a file name), a URL or address, a snake_case, camelCase or dotted identifier, a token that mixes
letters and digits, or an inline-code span holding one such ASCII token. Matching is case-insensitive on whitespace-squashed text with
thousands separators removed.

Per unit (one item on one model, anchor branch):
  reused          details that occur in a message the anchor summarised away and again later
                  (in a later message or in a kept probe's reference answer); problem.md 复现细节 (C32)
  view_keep       share of reused details the compacted view (retained messages + summary) still holds
  summary_keep    share of the reused details absent from the retained messages that the summary holds:
                  the part that depends on the summary alone, the number comparable with C32's 16.0% / 79.1%
  unsourced       share of summary lines carrying a detail where some detail occurs nowhere in the history:
                  problem.md 无出处条目 (C35), read mechanically; lines with no detail are not judged
  ratio           history tokens / compacted history tokens
Units are filtered as in readings.py. Cells: model x scenario and the margins. corr: Pearson correlation of
summary_keep, view_keep and unsourced with the unit's anchor fidelity, pooled and within scenario,
to show whether stage 0 tracks stage 1.
"""

from __future__ import annotations

import collections
import json
import re
import statistics
import sys
from pathlib import Path

DETAIL = re.compile(
    r"https?://[^\s)\]>\"']+"
    r"|[\w.+-]+@[\w-]+\.[\w.]+"
    r"|(?<![\w/])[~.]?/(?:[\w.-]+/)*[\w.-]+"
    r"|\b(?:[\w-]+/)+[\w-]+\.[A-Za-z]\w{0,5}\b"
    r"|\b\d{4}-\d{2}-\d{2}\b"
    r"|\b\d[\d,]*\.?\d*%?"
    r"|\b[A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)+\b"
    r"|\b[a-z]+_[\w]+\b"
    r"|\b[a-z]+[A-Z]\w*\b"
    r"|\b(?=\w*[A-Za-z])(?=\w*\d)\w{3,}\b",
    re.ASCII,
)
ATOM = re.compile(r"[\w./:@#~-]+", re.ASCII)
PROSE = re.compile(r"(?:e\.g|i\.e|etc|a\.m|p\.m)\.?|[a-z]+\.[A-Z][a-z]+", re.ASCII)  # abbreviations; sentences glued at a full stop


def sourced(detail: str, full: str) -> bool:
    """A path also counts as sourced when its file name occurs: agents often name a file and its folder apart."""
    return detail in full or ("/" in detail and detail.rstrip("/").rsplit("/", 1)[-1] in full)


def norm(text: str) -> str:
    return re.sub(r"(?<=\d),(?=\d{3})", "", re.sub(r"\s+", " ", text or "").strip().lower())


def details(text: str) -> set[str]:
    out = set()
    pieces = (text or "").split("`")
    spans = [p.removesuffix("()") for p in pieces[1:-1:2] if ATOM.fullmatch(p.removesuffix("()"))]  # atomic inline code only
    for tok in spans + [m.group(0) for m in DETAIL.finditer(" ".join(pieces))]:
        if PROSE.fullmatch(tok):
            continue
        tok = norm(tok.strip(".,;:"))
        if tok.replace(".", "").replace("%", "").isdigit() and len(tok.replace(".", "").replace("%", "")) < 3:
            continue
        if len(tok) >= 3:
            out.add(tok)
    return out


def message_text(m: dict) -> str:
    parts = [m.get("content") if isinstance(m.get("content"), str) else json.dumps(m.get("content"), ensure_ascii=False)]
    for call in m.get("tool_calls") or []:
        fn = call.get("function", {})
        parts.append(f"{fn.get('name', '')} {fn.get('arguments', '')}")
    return "\n".join(p for p in parts if p)


def mean(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 4) if xs else None


def pearson(a, b):
    pairs = [(x, y) for x, y in zip(a, b) if x is not None and y is not None]
    if len(pairs) < 3:
        return None
    xs, ys = zip(*pairs)
    if statistics.pstdev(xs) == 0 or statistics.pstdev(ys) == 0:
        return None
    mx, my = statistics.mean(xs), statistics.mean(ys)
    return round(sum((x - mx) * (y - my) for x, y in pairs) / (len(pairs) * statistics.pstdev(xs) * statistics.pstdev(ys)), 4)


def unit_readings(history: list[str], retained: set[int], summary: str, answers: list[str], h: int, history_tokens: int, preamble: str = "") -> dict:
    toks = [details(t) for t in history]
    last = {d: i for i, ts in enumerate(toks) for d in ts}
    answer_toks = set().union(*(details(a) for a in answers)) if answers else set()
    reused = {d for i, ts in enumerate(toks) if i not in retained for d in ts if last[d] > i or d in answer_toks}
    kept_text = norm("\n".join(history[i] for i in sorted(retained)))
    summ = norm(summary)
    in_view = {d for d in reused if d in kept_text or d in summ}
    summary_only = {d for d in reused if d not in kept_text}
    full = norm("\n".join([preamble, *history]))  # the system prompt and tool list are sources too
    judged = unsourced = 0
    for line in summary.splitlines():
        ds = details(line)
        if not ds:
            continue
        judged += 1
        unsourced += any(not sourced(d, full) for d in ds)
    return {
        "reused": len(reused),
        "view_keep": len(in_view) / len(reused) if reused else None,
        "summary_keep": sum(1 for d in summary_only if d in summ) / len(summary_only) if summary_only else None,
        "unsourced": unsourced / judged if judged else None,
        "judged_lines": judged,
        "ratio": h / history_tokens if history_tokens else None,
    }


def main(results: Path, screen: Path, tasks_path: Path, generated: Path, out: Path, ids: Path | None = None) -> dict:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import stage1
    kept = {r["id"]: r["kept"] for r in map(json.loads, screen.read_text().splitlines()) if r["sensitive"]}
    wanted = set(ids.read_text().split()) if ids else None
    blocked_path = results.parent / "runs" / "blocked.json"
    skip = set(json.loads(blocked_path.read_text())) if blocked_path.exists() else set()
    records = [r for r in map(json.loads, results.read_text().splitlines())
               if r["id"] in kept and (not wanted or r["id"] in wanted) and r["model"] not in skip
               and not r.get("status") and (r.get("h") or 0) >= 8000 and r["branches"].get("full", {}).get("parsed", True)]
    need = {r["id"] for r in records}
    tasks = {t["id"]: t for t in stage1.load(tasks_path, generated) if t["id"] in need}
    texts = {}
    cells = collections.defaultdict(list)
    for r in records:
        an, plan = r["branches"].get("anchor", {}), r.get("plan") or {}
        if an.get("summary") is None or "retained_idx" not in plan:
            continue
        task = tasks[r["id"]]
        if r["id"] not in texts:
            system, history = stage1.split_system(task)
            texts[r["id"]] = ([message_text(m) for m in history],
                              "\n".join([*(message_text(m) for m in system), json.dumps(task.get("tools") or [], ensure_ascii=False)]))
        probes = kept[r["id"]]
        answers = [p["answer"] for p in task["probes"] if p["id"] in probes]
        history, preamble = texts[r["id"]]
        u = unit_readings(history, set(plan["retained_idx"]), an["summary"], answers, r["h"], stage1.compacted_tokens(an, r["branches"].get("none", {})) or 0, preamble)
        f, a = r["branches"]["full"]["scores"], an.get("scores", {})
        right = [p for p in probes if f.get(p)]
        u["fidelity"] = sum(a.get(p, 0) for p in right) / len(right) if right else None
        for key in ((r["model"], task["scenario"]), (r["model"], "*"), ("*", task["scenario"]), ("*", "*")):
            cells[key].append(u)
    table = {}
    for key, units in sorted(cells.items()):
        row = {"n": len(units)}
        for field in ("reused", "view_keep", "summary_keep", "unsourced", "judged_lines", "ratio", "fidelity"):
            row[field] = mean([u.get(field) for u in units])
        table["|".join(key)] = row
    pooled = cells[("*", "*")]
    within = collections.defaultdict(list)  # each unit minus its scenario's mean, so scenario differences do not drive the correlation
    for (model, scenario), units in cells.items():
        if model == "*" and scenario != "*":
            for field in ("summary_keep", "view_keep", "unsourced", "fidelity"):
                m = mean([u.get(field) for u in units])
                within[field] += [None if u.get(field) is None or m is None else u[field] - m for u in units]
    report = {"cells": table,
              "corr": {field: pearson([u.get(field) for u in pooled], [u["fidelity"] for u in pooled])
                       for field in ("summary_keep", "view_keep", "unsourced")},
              "corr_within_scenario": {field: pearson(within[field], within["fidelity"]) for field in ("summary_keep", "view_keep", "unsourced")}}
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1))
    return report


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:6]), Path(sys.argv[6]) if len(sys.argv) > 6 else None)
