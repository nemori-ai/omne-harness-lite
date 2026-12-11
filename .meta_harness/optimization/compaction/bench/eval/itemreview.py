"""Read exam items one by one with three strong models and take the majority, in place of a person's reading.

  python3 -I bench/eval/itemreview.py <runs> <results.jsonl> <tasks.jsonl.gz> <probes-gen.jsonl> <ids.txt> <out.json> [limit]

For each item a voter sees: the first user message; every probe with its reference, the evidence quote and the
message it came from, and whether the anchor kept that message verbatim; the six tested models' answers and grades
with the full history and after the anchor's compaction; and each model's summary. It answers the three questions
a person answers on the review page: is the reference right, is the anchor's loss a real loss by the summary, and
what to do with the item. The owner chose model votes over a person's reading on 2026-12-11. A question's answer is
the choice of at least two of the three voters; otherwise it is "split" and the votes are kept.
"""

from __future__ import annotations

import collections
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import orclient  # noqa: E402
import stage1  # noqa: E402

VOTERS = ["anthropic/claude-opus-5.5", "openai/gpt-6.2-astra", "google/gemini-4-neon"]
QUESTIONS = {"reference": ("ok", "some", "unsure"), "loss": ("yes", "partly", "no", "none"), "action": ("keep", "fix", "replace")}
SUMMARY_CAP, MESSAGE_CAP, ANSWER_CAP = 8000, 2000, 600
INSTRUCTIONS = """You review one item of a test of context compaction. The item is a recorded session cut at a point; probes are
questions about the session with reference answers. The current compaction method (the anchor) replaced old messages
with a summary and kept the last messages verbatim. Six models answered every probe with the full history and again
after the anchor's compaction; a judge model graded each answer against the reference (1 right, 0 wrong).

Answer three questions about the item:
1. "reference": are the probes clear and the references the only defensible answers given the evidence?
   "ok" all of them; "some" at least one probe is wrong, ambiguous or unanswerable from the session; "unsure".
2. "loss": where the anchor lost points (right with the full history, wrong after compaction), did the summary really
   drop what the probe needs? "yes" the summary dropped it; "partly" some losses are real and others are not;
   "no" the losses come from grading that is too strict or too lenient, a probe about a worthless detail, or a
   pipeline fault; "none" the anchor lost nothing. Check the summaries and the kept messages yourself.
3. "action": "keep" the item as it is; "fix" its probes or their grading; "replace" it.

Return only JSON: {"reference": "...", "loss": "...", "action": "...", "bad_probes": ["<probe id>", ...],
"lost": "<in Chinese, one or two sentences: what the summary lost, or 无>", "note": "<in Chinese, one or two sentences: why>"}

"""


def text_of(m: dict) -> str:
    text = m.get("content") or ""
    if isinstance(text, list):
        text = "".join(p.get("text", "") for p in text)
    for c in m.get("tool_calls") or []:
        text += f"\n-> call {c['function']['name']}({c['function']['arguments']})"
    return text


def material(task: dict, recs: list[dict]) -> str:
    plan = next((r["plan"] for r in recs if r.get("plan")), {})
    kept = {i + plan.get("offset", 0) for i in plan.get("retained_idx", [])}
    first = next((text_of(m) for m in task["messages"] if m["role"] == "user"), "")
    parts = [f"scenario: {task['scenario']}; language: {task['language']}; messages: {len(task['messages'])}",
             f"first user message:\n{first[:MESSAGE_CAP]}"]
    for p in task["probes"]:
        at = p.get("message")
        source = text_of(task["messages"][at])[:MESSAGE_CAP] if isinstance(at, int) and 0 <= at < len(task["messages"]) else ""
        lines = [f"## probe {p['id']} ({p.get('kind') or 'native'})", f"question: {p['question']}", f"reference: {p['answer']}",
                 f"evidence: {p.get('evidence') or '(none)'}",
                 f"evidence message #{at}, {'kept verbatim by the anchor' if at in kept else 'summarised away by the anchor'}:\n{source}" if source else "evidence message: (none)"]
        for r in recs:
            for branch in ("full", "anchor"):
                b = r["branches"].get(branch) or {}
                if p["id"] in (b.get("scores") or {}):
                    lines.append(f"{r['model']} {branch}: grade {b['scores'][p['id']]}; answer: {str((b.get('answers') or {}).get(p['id'], ''))[:ANSWER_CAP]}")
        parts.append("\n".join(lines))
    for r in recs:
        summary = (r["branches"].get("anchor") or {}).get("summary")
        if summary:
            parts.append(f"## summary written by {r['model']}\n{summary[:SUMMARY_CAP]}")
    return "\n\n".join(parts)


def vote(runs: Path, voter: str, prompt: str) -> dict:
    try:
        reply = orclient.call(runs, "itemreview", {"model": voter, "messages": [{"role": "user", "content": prompt}],
                                                   "max_tokens": 16000, "reasoning": {"effort": "high"}})
    except orclient.Blocked:
        return {"refused": "blocked"}
    text = re.sub(r"^```(?:json)?|```$", "", (reply.get("text") or "").strip(), flags=re.M)
    match = re.search(r"\{.*\}", text, re.S)
    try:
        value = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        value = None
    if not isinstance(value, dict) or any(value.get(q) not in options for q, options in QUESTIONS.items()):
        return {"refused": reply.get("finish") if reply.get("finish") == "content_filter" or reply.get("error") else "unparsed"}
    return {q: value.get(q) for q in (*QUESTIONS, "bad_probes", "lost", "note")}


def main(runs: Path, results: Path, tasks_path: Path, generated: Path, ids: Path, out: Path, limit: int | None = None) -> dict:
    order = ids.read_text().split()[:limit] if limit else ids.read_text().split()
    wanted, counted = set(order), stage1.counted(results)
    tasks = {t["id"]: t for t in stage1.load(tasks_path, generated) if t["id"] in wanted}
    recs = collections.defaultdict(list)
    for line in results.read_text().splitlines():
        r = json.loads(line)
        if r["id"] in wanted and r["model"] in counted:
            recs[r["id"]].append(r)
    jobs = [(i, v) for i in order for v in VOTERS]
    prompts = {i: INSTRUCTIONS + material(tasks[i], sorted(recs[i], key=lambda r: r["model"])) for i in order}
    with ThreadPoolExecutor(6) as pool:
        votes = dict(zip(jobs, pool.map(lambda job: vote(runs, job[1], prompts[job[0]]), jobs)))
    items = []
    for i in order:
        mine = {v: votes[(i, v)] for v in VOTERS}
        verdict = {}
        for q in QUESTIONS:
            top = collections.Counter(x[q] for x in mine.values() if q in x).most_common(1)
            verdict[q] = top[0][0] if top and top[0][1] >= 2 else "split"
        items.append({"id": i, "scenario": tasks[i]["scenario"], "language": tasks[i]["language"], "majority": verdict, "votes": mine})
    tally = {q: dict(collections.Counter(it["majority"][q] for it in items)) for q in QUESTIONS}
    refused = {v: sum("refused" in it["votes"][v] for it in items) for v in VOTERS}
    report = {"voters": VOTERS, "items": len(items), "tally": tally, "refused": refused, "reviews": items}
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1))
    print(json.dumps({"items": len(items), "tally": tally, "refused": refused}, ensure_ascii=False))
    return report


if __name__ == "__main__":
    a = sys.argv[1:]
    main(*map(Path, a[:6]), *(int(x) for x in a[6:7]))
