"""Judge calibration: three strong models grade a stratified sample of the recorded verdicts blind; the majority is the reference grade.

  python3 -I bench/eval/judgecal.py <runs> <results.jsonl> <tasks.jsonl.gz> <probes-gen.jsonl> <ids.txt> <out.json> [per-stratum] [limit]

Population: on the exam's units (one item on one tested model), the anchor and full branches, the probes a judge
decided. Probes settled by rule are left out: an empty or "unknown" answer is 0 and an answer equal to the
reference is 1, without a judge. Strata: whose answer (an OpenAI model's or another's; until 2026-12-11 Sonnet judged
the first and Terra the second) x the recorded verdict; PER items per stratum, ordered by sha256(SEED, key). Each voter sees the judges' criteria, plus the evidence
quote the probe was written from, and not the judge's verdict. The reference grade is the vote of at least two of
the three (the owner chose model votes over a person's labels, 2026-12-11). The voters are from three families;
Gemini Neon is also a tested model, so its votes on its own answers are reported apart.

Then every candidate judge in CANDIDATES grades the same sample with the production prompt (stage1.grade), and each
candidate, each three-judge majority of TRIOS, and the production panel (stage1.panel over stage1.judges_for) are
scored against the reference: this is how stage1.JUDGES was chosen. A candidate's missing verdict counts as wrong.

Reports per stratum group: agreement of the recorded verdicts with the reference grade, false-positive rate (the judge gave 1, the reference 0) and
false-negative rate, re-weighted to the population, with 90% bootstrap intervals; the net shift of the anchor's main
reading in points; per voter, its agreement with the majority; how often the vote was unanimous and how often a
majority doubted the reference; and every disagreement for reading.
`limit` caps the calls in this run, for a small first look at refusals (Opus refused half of a bulk run once).
"""

from __future__ import annotations

import collections
import hashlib
import itertools
import json
import random
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import orclient  # noqa: E402
import stage1  # noqa: E402

VOTERS = ["anthropic/claude-opus-5.5", "openai/gpt-6.2-astra", "google/gemini-4-neon"]
CANDIDATES = ["openai/gpt-6.1-terra", "anthropic/claude-sonnet-5.5", "z-ai/glm-5.3", "mistralai/mistral-large-4-0",
              "xiaomi/mimo-v2.6-pro", "bytedance-seed/seed-2-1-turbo", "cohere/command-a-plus", "tencent/hy4"]
TRIOS = CANDIDATES[:4]  # three-judge majorities are scored over these; the rest compete for the stand-in seat
SEED = "compaction-judgecal"
BATCH = 5
INSTRUCTIONS = stage1.JUDGE.split("Return only JSON")[0] + """Each item also shows "evidence": the passage of the session the reference was written from, when there is one.
Use it to understand what the reference means; grade the candidate against the reference, not against the evidence.
If the evidence shows the reference itself is wrong or ambiguous, still grade against the reference and set "doubt" to true.
Think carefully: these grades are used to check other graders.
Return only JSON: {"<id>": {"grade": 0 or 1, "doubt": true or false, "why": "<one short sentence>"}, ...}.

"""


def rank(key: str) -> str:
    return hashlib.sha256(f"{SEED}\n{key}".encode()).hexdigest()


def parse(text: str) -> dict:
    text = re.sub(r"^```(?:json)?|```$", "", (text or "").strip(), flags=re.M)
    match = re.search(r"\{.*\}", text, re.S)
    try:
        value = json.loads(match.group(0)) if match else {}
    except json.JSONDecodeError:
        return {}
    return value if isinstance(value, dict) else {}


def majority(votes: list[int | None]) -> int | None:
    counts = collections.Counter(v for v in votes if v is not None)
    top = counts.most_common(1)
    return top[0][0] if top and top[0][1] >= 2 else None


def population(results: Path, tasks: dict, wanted: set[str]) -> tuple[list[dict], collections.Counter]:
    rows, settled, counted = [], collections.Counter(), stage1.counted(results)
    for line in results.read_text().splitlines():
        r = json.loads(line)
        if r["id"] not in wanted or r["model"] not in counted or r.get("status"):
            continue
        judge = "openai" if stage1.family(r["model"]) == "openai" else "other"
        for branch in ("anchor", "full"):
            b = r["branches"].get(branch) or {}
            answers, scores = b.get("answers") or {}, b.get("scores") or {}
            for p in tasks[r["id"]]["probes"]:
                if p["id"] not in scores:
                    continue
                got = answers.get(p["id"], "")
                how = "empty" if not got or stage1.norm(got) in ("unknown", "", "none", "n a") else \
                    "exact" if stage1.norm(got) == stage1.norm(p["answer"]) else "judged"
                settled[(judge, branch, how)] += 1
                if how == "judged":
                    rows.append({"id": r["id"], "model": r["model"], "branch": branch, "probe": p["id"], "kind": p.get("kind"),
                                 "judge": judge, "verdict": scores[p["id"]], "question": p["question"], "reference": p["answer"],
                                 "evidence": p.get("evidence") or "", "answer": got})
    return rows, settled


def grade(runs: Path, chunk: list[dict]) -> list[dict]:
    items = "\n\n".join(f"id: g{n}\nquestion: {r['question']}\nreference: {r['reference'][:3000]}\nevidence: {r['evidence'][:1500] or '(none)'}\n"
                        f"candidate: {r['answer'][:3000]}" for n, r in enumerate(chunk))
    out = [dict(r, votes={}, doubts={}, whys={}, refused=[]) for r in chunk]
    for voter in VOTERS:
        try:
            reply = orclient.call(runs, "judgecal", {"model": voter, "messages": [{"role": "user", "content": INSTRUCTIONS + items}],
                                                     "max_tokens": 16000, "reasoning": {"effort": "high"}})
        except orclient.Blocked:
            reply = {"text": "", "finish": "blocked", "error": "blocked"}
        parsed = parse(reply.get("text") or "")
        for n, r in enumerate(out):
            g = parsed.get(f"g{n}")
            if isinstance(g, dict) and str(g.get("grade")).strip() in ("0", "1"):
                r["votes"][voter], r["doubts"][voter], r["whys"][voter] = int(str(g["grade"]).strip()), bool(g.get("doubt")), str(g.get("why", ""))
            elif reply.get("finish") == "content_filter" or reply.get("error"):
                r["refused"].append(voter)
    for r in out:
        r["gold"] = majority([r["votes"].get(v) for v in VOTERS])
        r["doubt"] = sum(r["doubts"].values()) >= 2
    return out


def rates(graded: list[dict], weight: dict) -> dict:
    """Agreement, false-positive and false-negative rates of one judge, weighted by stratum size."""
    by = {v: [g for g in graded if g["verdict"] == v] for v in (0, 1)}
    if not by[0] or not by[1]:
        return {}
    fp = sum(g["gold"] == 0 for g in by[1]) / len(by[1])
    fn = sum(g["gold"] == 1 for g in by[0]) / len(by[0])
    return {"fp": fp, "fn": fn, "agree": 1 - (weight[1] * fp + weight[0] * fn) / (weight[0] + weight[1])}


def candidates(runs: Path, good: list[dict], sizes: dict) -> dict:
    """Score each candidate judge and each three-judge majority against the reference grade, weighted to the population."""
    verdicts = {}
    for judge in CANDIDATES:
        chunks = [good[i:i + BATCH] for i in range(0, len(good), BATCH)]
        with ThreadPoolExecutor(4) as pool:
            parts = pool.map(lambda c: stage1.grade(runs, judge, [{"id": f"g{n}", "question": g["question"], "reference": g["reference"],
                                                                     "candidate": g["answer"]} for n, g in enumerate(c)], "judgecal"), chunks)
        verdicts[judge] = [v for chunk, part in zip(chunks, parts) for v in (part[f"g{n}"] for n in range(len(chunk)))]
    def no_verdict_wrong(k: int, g: dict, judge: str) -> int:
        return verdicts[judge][k] if verdicts[judge][k] is not None else 1 - g["gold"]
    panels = {"recorded (the judge that graded the results)": [g["verdict"] for g in good]}
    panels |= {judge: [no_verdict_wrong(k, g, judge) for k, g in enumerate(good)] for judge in CANDIDATES}
    panels["production (stage1.panel)"] = [stage1.panel(stage1.judges_for(g["model"]), [{"id": k}], lambda j, ask: {k: verdicts[j][k]})[k]
                                           for k, g in enumerate(good)]
    for trio in itertools.combinations(TRIOS, 3):
        panels[" + ".join(trio)] = [1 if sum(verdicts[j][k] == 1 for j in trio) >= 2 else 0 for k in range(len(good))]
    missing = {judge: sum(v is None for v in verdicts[judge]) for judge in CANDIDATES}
    weight = [sizes[(g["judge"], g["verdict"])] / sum(1 for h in good if (h["judge"], h["verdict"]) == (g["judge"], g["verdict"])) for g in good]
    total = sum(weight)
    out = {}
    for name, says in panels.items():
        def share(pick) -> float:
            return sum(w for w, g, v in zip(weight, good, says) if pick(g, v)) / total
        out[name] = {"agree": round(share(lambda g, v: v == g["gold"]), 4),
                     "says_1_gold_0": round(share(lambda g, v: v == 1 and g["gold"] == 0), 4),
                     "says_0_gold_1": round(share(lambda g, v: v == 0 and g["gold"] == 1), 4),
                     "by_group": {grp: round(sum(w for w, g, v in zip(weight, good, says) if g["judge"] == grp and v == g["gold"]) /
                                             sum(w for w, g in zip(weight, good) if g["judge"] == grp), 4) for grp in ("openai", "other")}}
    out["no verdict (items)"] = missing
    return out


def main(runs: Path, results: Path, tasks_path: Path, generated: Path, ids: Path, out: Path, per: int = 125, limit: int | None = None) -> dict:
    wanted = set(ids.read_text().split())
    tasks = {t["id"]: t for t in stage1.load(tasks_path, generated) if t["id"] in wanted}
    rows, settled = population(results, tasks, wanted)
    strata = collections.defaultdict(list)
    for r in rows:
        strata[(r["judge"], r["verdict"])].append(r)
    sample = [r for key in sorted(strata) for r in sorted(strata[key], key=lambda r: rank(f"{r['id']}|{r['model']}|{r['branch']}|{r['probe']}"))[:per]]
    chunks = [sample[i:i + BATCH] for i in range(0, len(sample), BATCH)]
    random.Random(SEED).shuffle(chunks)  # mix strata in every call, so a call never sees one judge's verdicts only
    chunks = chunks[:limit] if limit else chunks
    with ThreadPoolExecutor(4) as pool:
        graded = [g for part in pool.map(lambda c: grade(runs, c), chunks) for g in part]
    good = [g for g in graded if g["gold"] is not None]
    voted = [g for g in graded if len(g["votes"]) == len(VOTERS)]
    report = {"voters": VOTERS, "population": {f"{j}|{v}": len(s) for (j, v), s in sorted(strata.items())},
              "settled": {"|".join(k): v for k, v in sorted(settled.items())}, "sent": len(graded), "graded": len(good),
              "refused": {v: sum(v in g["refused"] for g in graded) for v in VOTERS},
              "unparsed": {v: sum(v not in g["votes"] and v not in g["refused"] for g in graded) for v in VOTERS},
              "unanimous": round(sum(len(set(g["votes"].values())) == 1 for g in voted) / len(voted), 4) if voted else None,
              "voter_agrees_with_majority": {v: round(sum(g["votes"].get(v) == g["gold"] for g in good if v in g["votes"]) /
                                                      max(1, sum(v in g["votes"] for g in good)), 4) for v in VOTERS},
              "doubt": sum(g["doubt"] for g in good), "judges": {}}
    own = [g for g in good if g["model"] == "google/gemini-4-neon" and "google/gemini-4-neon" in g["votes"]]
    report["neon_on_own_answers"] = {"n": len(own), "gave_1_when_majority_0": sum(g["votes"]["google/gemini-4-neon"] > g["gold"] for g in own),
                                     "gave_0_when_majority_1": sum(g["votes"]["google/gemini-4-neon"] < g["gold"] for g in own)}
    rng = random.Random(SEED)
    for judge in sorted({r["judge"] for r in rows}):
        mine = [g for g in good if g["judge"] == judge]
        weight = {v: len(strata[(judge, v)]) for v in (0, 1)}
        point = rates(mine, weight)
        if not point:
            continue
        boots = [rates([rng.choice(mine) for _ in mine], weight) for _ in range(2000)]
        boots = [b for b in boots if b]
        anchor_total = sum(n for (j, b, _), n in settled.items() if j == judge and b == "anchor")
        anchor_judged = {v: sum(1 for r in strata[(judge, v)] if r["branch"] == "anchor") for v in (0, 1)}

        def shift(x: dict) -> float:
            return (anchor_judged[1] * x["fp"] - anchor_judged[0] * x["fn"]) / anchor_total

        def ci(f) -> list[float]:
            values = sorted(map(f, boots))
            return [round(values[int(q * len(values))], 4) for q in (0.05, 0.95)]

        report["judges"][judge] = {"n": len(mine), "agree": round(point["agree"], 4), "agree_ci": ci(lambda b: b["agree"]),
                                   "fp": round(point["fp"], 4), "fp_ci": ci(lambda b: b["fp"]), "fn": round(point["fn"], 4),
                                   "fn_ci": ci(lambda b: b["fn"]), "anchor_shift": round(shift(point), 4),
                                   "anchor_shift_ci": ci(shift), "anchor_judged_share": round(sum(anchor_judged.values()) / anchor_total, 4)}
    report["candidates"] = candidates(runs, good, {k: len(v) for k, v in strata.items()})
    report["disagreements"] = [g for g in good if g["gold"] != g["verdict"]]
    report["doubted"] = [g for g in good if g["doubt"]]
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1))
    print(json.dumps({k: v for k, v in report.items() if k not in ("disagreements", "doubted")}, ensure_ascii=False))
    return report


if __name__ == "__main__":
    a = sys.argv[1:]
    main(*map(Path, a[:6]), *(int(x) for x in a[6:8]))
