"""Judge agreement: re-grade stored answers with the other judge and compare verdicts.

  python3 -I bench/eval/judgecheck.py <runs> <results.jsonl> <tasks.jsonl.gz> <probes-gen.jsonl> <ids.txt> <out.json> [units] [seed]

Samples units (one item on one model) from the exam, takes the probes the exact match did not settle on the
anchor and full branches, and sends the same prompt to the other judge (stage1.JUDGE_DEFAULT and
stage1.JUDGE_FOR_OPENAI swap roles). OpenAI-family units keep Sonnet as their judge, so the second opinion
for them is Terra, which is from the same family as the answer; they are reported apart.
Reports agreement, Cohen's kappa, which judge is stricter, and every disagreement for reading.
"""

from __future__ import annotations

import json
import random
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def kappa(pairs: list[tuple[int, int]]) -> float | None:
    n = len(pairs)
    if not n:
        return None
    po = sum(a == b for a, b in pairs) / n
    pa, pb = sum(a for a, _ in pairs) / n, sum(b for _, b in pairs) / n
    pe = pa * pb + (1 - pa) * (1 - pb)
    return round((po - pe) / (1 - pe), 4) if pe < 1 else None


def main(runs: Path, results: Path, tasks_path: Path, generated: Path, ids: Path, out: Path, units: int = 150, seed: str = "compaction-judgecheck") -> dict:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import orclient
    import stage1
    wanted = set(ids.read_text().split())
    blocked = set(json.loads((runs / "blocked.json").read_text())) if (runs / "blocked.json").exists() else set()
    recs = [r for r in map(json.loads, results.read_text().splitlines())
            if r["id"] in wanted and r["model"] not in blocked and not r.get("status") and "anchor" in r["branches"]]
    random.Random(seed).shuffle(recs)
    recs = recs[:units]
    tasks = {t["id"]: t for t in stage1.load(tasks_path, generated) if t["id"] in {r["id"] for r in recs}}

    def regrade(rec: dict) -> list[dict]:
        task, rows = tasks[rec["id"]], []
        first = stage1.JUDGE_FOR_OPENAI if stage1.family(rec["model"]) == "openai" else stage1.JUDGE_DEFAULT
        second = stage1.JUDGE_DEFAULT if first == stage1.JUDGE_FOR_OPENAI else stage1.JUDGE_FOR_OPENAI
        for branch in ("anchor", "full"):
            b = rec["branches"].get(branch) or {}
            answers, scores = b.get("answers") or {}, b.get("scores") or {}
            pending = [p for p in task["probes"] if p["id"] in scores and answers.get(p["id"])
                       and stage1.norm(answers[p["id"]]) not in ("unknown", "", "none", "n a")
                       and stage1.norm(answers[p["id"]]) != stage1.norm(p["answer"])]
            if not pending:
                continue
            items = "\n\n".join(f"id: {p['id']}\nquestion: {p['question']}\nreference: {p['answer'][:3000]}\ncandidate: {answers[p['id']][:3000]}" for p in pending)
            reply = orclient.call(runs, "judgecheck", {"model": second, "messages": [{"role": "user", "content": stage1.JUDGE + items}],
                                                       "max_tokens": 2000, "temperature": 0, "reasoning": {"effort": "low"}})
            verdict = stage1.parse_answers(reply.get("text") or "")
            for p in pending:
                if p["id"] not in verdict:
                    continue
                rows.append({"id": rec["id"], "model": rec["model"], "branch": branch, "probe": p["id"], "kind": p.get("kind"),
                             "first": scores[p["id"]], "second": 1 if str(verdict[p["id"]]).strip() in ("1", "1.0", "true") else 0,
                             "same_family": stage1.family(rec["model"]) == "openai",
                             "question": p["question"], "reference": p["answer"], "answer": answers[p["id"]]})
        return rows

    with ThreadPoolExecutor(8) as pool:
        rows = [row for chunk in pool.map(regrade, recs) for row in chunk]
    report = {"units": len(recs), "rows": len(rows)}
    for label, part in (("cross_family", [r for r in rows if not r["same_family"]]), ("openai_units", [r for r in rows if r["same_family"]])):
        pairs = [(r["first"], r["second"]) for r in part]
        report[label] = {"n": len(part), "agree": round(sum(a == b for a, b in pairs) / len(part), 4) if part else None, "kappa": kappa(pairs),
                         "first_only": sum(a > b for a, b in pairs), "second_only": sum(b > a for a, b in pairs)}
    report["disagreements"] = [r for r in rows if r["first"] != r["second"]]
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1))
    return report


if __name__ == "__main__":
    a = sys.argv[1:]
    main(*map(Path, a[:6]), *([int(a[6])] if len(a) > 6 else []), *(a[7:8]))
