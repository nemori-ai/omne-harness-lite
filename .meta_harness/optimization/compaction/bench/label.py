"""Label collected items where the source has no label we need, with two model families and a person-readable rule.

usage:
  OPENROUTER_API_KEY=... python3 -I bench/label.py --data <omne-harness-benchmarks checkout>/compaction --out <same>/labels --cache <dir> [--job <name>]

Each job reads already collected items, asks two labeler models from different families the same question
with the same guide, and writes <out>/<job>.jsonl: one row per item with both answers, the agreed label
(or null when they disagree), the guide's sha256 and the model ids. Disagreements are settled by hand in
<out>/adjudicated.json ({"basis": <why>, "labels": {id: label}}); collect.py applies agreed and adjudicated labels.
Items are chosen by fields the labels do not change (source, id prefix, source category), and a run merges its rows
into the existing file, so items that a label later drops from the data keep their label.
Requests are cached by content, so a rerun with the same guide costs nothing.
"""

import argparse
import gzip
import hashlib
import json
import os
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

LABELERS = ["anthropic/claude-fable-5.2", "openai/gpt-6.2-astra"]  # the strongest model of two families
SPENT = {"usd": 0.0}
import threading
LOCK = threading.Lock()

SCENARIO_GUIDE = """Classify what the USER is trying to get done in this conversation into exactly one label.
- coding: writing, debugging, deploying or operating software (ops, databases, frontend, distributed systems, scripts).
- data-analysis: analysing data sets, statistics, SQL or spreadsheets to get numbers or insights.
- product-ops: product or operations work: campaigns, metrics, user feedback, roadmaps, customer support processes.
- legal: legal questions, contracts, regulations, legal drafting or research.
- finance: accounting, bookkeeping, financial statements, tax, budgeting, investment analysis.
- office: everyday office work: emails, meeting notes, documents, presentations, schedules, HR or admin paperwork.
- health: medical questions, symptoms, medication, or mental-health and psychological support.
- daily-life: personal life: shopping, travel, food, housing, schedules, personal advice.
- design: visual or UI design, aesthetics, web pages, slides, logos, visual style.
- game-dev: designing or building games: rules, levels, balance, game code.
- general-research: finding and synthesising information on a general topic from many sources.
- academic-research: scholarly literature: finding papers, reviewing methods, writing related work or surveys.
- out-of-scope: anything else, including creative writing, role-play, fiction, chit-chat, homework answers without one of the above goals.
Answer with JSON only: {"label": "<one label>", "reason": "<at most 20 words>"}"""

SENIORITY_GUIDE = """A legal task given to a lawyer at a firm. Classify the seniority it calls for, judged by the judgement it requires, not by its length.
- junior: a first- to third-year associate's work: find and summarise documents, check facts or citations, fill a standard form, compile a chronology or checklist, make a first draft from a clear template.
- mid: a fourth- to seventh-year associate's work: substantive analysis of facts against law, spotting issues across many documents, drafting a non-standard agreement or memo with reasoned positions.
- senior: partner or senior counsel work: strategy, weighing risk for a client decision, negotiation positions, advice to a board or a regulator, settling how to handle a contested matter.
Answer with JSON only: {"label": "junior|mid|senior", "reason": "<at most 20 words>"}"""

CODING_GUIDE = """A software task. Classify it into exactly one label by what the work is mostly about.
- ops: deployment, servers, containers, CI/CD, monitoring, shell and system administration, incident handling.
- database: schemas, SQL, query performance, indexes, migrations, database administration.
- debug: finding and fixing a bug or failing test in existing code.
- frontend: web or app user interface code: HTML, CSS, JavaScript frameworks, client-side behaviour.
- distributed: distributed systems: consensus, replication, consistency, message queues, microservice coordination, sharding.
- other-coding: other software work: backend features, libraries, CLIs, scripts, machine learning code.
- game-dev: the software being built is a game.
- not-coding: the task is not mainly software work.
Answer with JSON only: {"label": "<one label>", "reason": "<at most 20 words>"}"""



def read(root: Path, subset: str, source: str) -> list[dict]:
    rows = []
    for path in sorted((root / subset).glob(f"{source}.*.jsonl.gz")):
        with gzip.open(path, "rt", encoding="utf-8") as f:
            rows.extend(json.loads(line) for line in f)
    return rows


def first_user_turns(messages: list[dict], turns: int = 3, chars: int = 1500) -> str:
    users = [m["content"][:chars] for m in messages if m["role"] == "user" and m["content"].strip()][:turns]
    return "\n\n---\n\n".join(users)


CCB_NOT_CODING = {"ui_optimization", "ui_ux_optimization", "data_analysis"}  # categories collect.py maps away from coding


def jobs(data: Path) -> dict:
    return {
        "wildchat-scenario": (SCENARIO_GUIDE, [(r["id"], "User turns:\n" + first_user_turns(r["messages"])) for r in read(data, "sessions", "wildchat-long")]),
        "harvey-seniority": (SENIORITY_GUIDE, [(r["id"], f"Work type: {r['grader']['detail']['work_type']}\nInstructions:\n{r['task'][:3000]}") for r in read(data, "tasks", "harvey-lab")]),
        "coding-direction": (CODING_GUIDE,
            [(r["id"], f"Task:\n{r['task'][:3000]}") for r in read(data, "tasks", "theagentcompany") if r["id"].startswith("theagentcompany/sde-")]
            + [(r["id"], "User turns:\n" + first_user_turns(r["messages"])) for r in read(data, "sessions", "cc-bench") if r["grader"]["detail"]["task_category"] not in CCB_NOT_CODING]
            + [(r["id"], "User turns:\n" + first_user_turns(r["messages"])) for r in read(data, "sessions", "compact-bench-e2")]),
    }


def ask(cache: Path, model: str, guide: str, text: str, cap: float) -> dict:
    body = {"model": model, "temperature": 0, "max_tokens": 2000, "reasoning": {"effort": "low"}, "response_format": {"type": "json_object"},
            "messages": [{"role": "system", "content": guide}, {"role": "user", "content": text}]}
    key = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
    hit = cache / f"{key}.json"
    if hit.exists():
        return json.loads(hit.read_text())
    with LOCK:
        if SPENT["usd"] >= cap:
            return {"label": None, "error": "spending cap reached"}
    request = urllib.request.Request("https://openrouter.ai/api/v1/chat/completions", data=json.dumps(body).encode(),
                                     headers={"Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY']}", "Content-Type": "application/json"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=120) as r:
                reply = json.loads(r.read())
            break
        except Exception as error:  # retried a few times, then recorded as no answer
            if attempt == 3:
                return {"label": None, "error": f"{type(error).__name__}: {error}"}
            time.sleep(2 ** attempt)
    with LOCK:
        SPENT["usd"] += float((reply.get("usage") or {}).get("cost") or 0)
    content = reply["choices"][0]["message"]["content"] or ""
    try:
        answer = json.loads(content[content.find("{"): content.rfind("}") + 1])
    except json.JSONDecodeError:
        return {"label": None, "raw": content[:300], "usage": reply.get("usage")}  # not cached: a rerun asks again
    answer["usage"] = reply.get("usage")
    hit.write_text(json.dumps(answer, ensure_ascii=False))
    return answer


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--job", default="")
    parser.add_argument("--cap", type=float, default=80.0, help="stop sending requests once this many USD are spent")
    parser.add_argument("--limit", type=int, default=0, help="label only the first N items of each job (a trial)")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    args.cache.mkdir(parents=True, exist_ok=True)
    for name, (guide, items) in jobs(args.data).items():
        if args.job and name != args.job:
            continue
        guide_sha = hashlib.sha256(guide.encode()).hexdigest()
        if args.limit:
            items = items[: args.limit]
        with ThreadPoolExecutor(8) as pool:
            answers = {m: list(pool.map(lambda it, m=m: ask(args.cache, m, guide, it[1], args.cap), items)) for m in LABELERS}
        if args.limit:
            print("trial:", [(m, answers[m][0]) for m in LABELERS])
            continue
        rows, agree = [], 0
        for i, (iid, _) in enumerate(items):
            got = {m: answers[m][i].get("label") for m in LABELERS}
            same = len(set(got.values())) == 1 and None not in got.values()
            agree += same
            rows.append({"id": iid, "answers": got, "reasons": {m: answers[m][i].get("reason") for m in LABELERS},
                         "label": next(iter(got.values())) if same else None})
        target = args.out / f"{name}.jsonl"
        kept = [json.loads(line) for line in target.read_text().split("\n") if line.strip()] if target.exists() else []
        fresh = {r["id"] for r in rows}
        merged = sorted([r for r in kept if r["id"] not in fresh] + rows, key=lambda r: r["id"])
        target.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in merged))
        (args.out / f"{name}.guide.txt").write_text(guide + "\n")
        print(f"{name}: {len(items)} items, both labelers agree on {agree}, guide sha256 {guide_sha[:12]}, spent so far ${SPENT['usd']:.2f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
