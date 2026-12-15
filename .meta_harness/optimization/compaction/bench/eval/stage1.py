"""Stage-1 evaluation: compact a recorded prefix once, then ask its probes; also the reference branches.

Branches for one (task, model):
  none     no history: system prompt and tools only, then the probes. Gives F, the fixed part.
  full     the whole history H, then the probes (the upper bound; the history still fits at trigger).
  tail     only the messages the anchor retains, no summary (the lower bound without a summary).
  anchor   the anchor's compacted view: retained messages, its summary as a user message, then the probes.
  anchor@aa  the same pipeline again with independent samples (A/A noise).

The evaluation window is W = H / 0.95 + F (problem.md, 评测时的窗口), with H and F in the model's own
tokens as the provider reports them (H = prompt(full) - prompt(none)). The anchor's retention is the
shipped planner (anchor_plan.ts), given per-message token estimates scaled to the measured H. The summary
request follows the default provider: first the main loop's request with the instruction appended (same
prefix, so the cache reads it), then, if that attempt fails, only the material not retained with tool
texts cut to 64 KiB; three attempts at most. The compacted history must stay under 15% of W (invariant 5);
it is recorded, not enforced, because the anchor predates that line. Its size is measured, not estimated: the
answering request's input tokens minus the no-history branch's (`compacted_tokens`), so retained messages,
quoted fragments and the summary count as the answering model reads them.
"""

from __future__ import annotations

import functools
import gzip
import json
import re
import subprocess
import sys
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import orclient  # noqa: E402

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[4]
LINE = 0.15
SHORT = 8000
PROVIDER = REPO / "packages/context/context-compaction/src"


@functools.cache
def provider() -> dict:
    """The summary task's instruction and settings, read from the provider in this checkout (the anchor or a
    candidate), so a candidate that changes them is run as written. The planner is the checkout's own code
    (anchor_plan.ts). A candidate that changes how the summary is made beyond these (more calls, another
    request shape) changes compact() as well."""
    prep = (PROVIDER / "default-preparation.ts").read_text()
    conf = (PROVIDER / "default-configuration.ts").read_text()
    try:
        text = "".join(re.findall(r"'([^']*)'", prep.split("const instructionText =", 1)[1].split("\n\n", 1)[0]))
        found = {k: int(re.search(rf"{k}: (\d+)", conf).group(1)) for k in ("maxToolTextBytes", "summaryAttempts")}
        found["trimToolText"] = re.search(r"trimToolText: (true|false)", conf).group(1) == "true"
    except (IndexError, AttributeError):
        sys.exit(f"cannot read the summary instruction or settings from {PROVIDER}; update provider() to the new layout")
    if not text:
        sys.exit(f"empty summary instruction in {PROVIDER / 'default-preparation.ts'}")
    return {"instruction": text, **found}


ASK = ("Pause the current work for a moment. Answer the questions below about this session, using only what you know "
       "from the session itself. If you do not know an answer, write \"unknown\"; do not guess. Keep each answer short. "
       "Return only a JSON object that maps each question id to its answer.\n\n")

# Judges, one per family, in order of preference (owner 2026-12-11: judge by a diverse ensemble; chosen against the
# reference grades in bench/eval/judgecal.py). A judge never grades its own family's model (problem.md, 模型评审), so a
# model's panel is this list without its family. The first SEATS grade every probe, and a probe scores 1 when two say 1.
# A judge may give no verdict (a refusal, a truncated reply); when the others then split, the next judges grade that
# probe until two agree, and a probe no two judges agree on scores 0.
JUDGES = ["openai/gpt-6.1-terra", "anthropic/claude-sonnet-5.5", "mistralai/mistral-large-4-0", "z-ai/glm-5.3", "xiaomi/mimo-v2.6-pro"]
SEATS = 3
JUDGE_MAX_TOKENS = 8000  # Mistral spends up to ~2,000 tokens reasoning even at low effort; the others stop far below
JUDGE = """You grade answers to questions about a recorded session against reference answers.
For each item, output 1 if the candidate answer states the essential facts of the reference (wording, order,
language and extra correct detail do not matter; a missing secondary detail is acceptable), and 0 if it is
wrong, contradicts the reference, omits the essential fact, is "unknown", or is empty.
Return only JSON: {"<id>": 0 or 1, ...}.

"""


def family(model: str) -> str:
    return model.split("/")[0]


TESTED = ["openai/gpt-6.2-sol", "moonshotai/kimi-k3", "deepseek/deepseek-v4.1-flash",
          "minimax/minimax-m4", "x-ai/grok-4.7", "google/gemini-4-neon"]


def params(model: str) -> dict:
    """The tested models run at high effort (optimization/AGENTS.md); the panel and helpers at low."""
    return {"reasoning": {"effort": "high" if model in TESTED else "low"}}


def counted(results: Path) -> set[str]:
    """The tested models whose runs count: TESTED (the owner dropped Opus on 2026-12-11), minus any model a provider
    suspended for the account (runs/blocked.json next to the results), whose runs stop part way."""
    path = results.parent / "runs" / "blocked.json"
    return set(TESTED) - (set(json.loads(path.read_text())) if path.exists() else set())


def compacted_tokens(branch: dict, none: dict) -> int | None:
    """The compacted history as the answering model reads it: this branch's input minus the no-history input."""
    if not branch.get("prompt") or not none.get("prompt"):
        return None
    return branch["prompt"] - none["prompt"]


def split_system(task: dict) -> tuple[list[dict], list[dict]]:
    m = task["messages"]
    if m and m[0]["role"] == "system":
        return [m[0]], m[1:]
    return [], m


def pairs(history: list[dict]) -> list[tuple[int, int]]:
    where, out = {}, []
    for i, m in enumerate(history):
        for c in m.get("tool_calls") or []:
            where[c["id"]] = i
        if m["role"] == "tool" and m.get("tool_call_id") in where:
            out.append((where[m["tool_call_id"]], i))
    return out


def shape(history: list[dict]) -> dict:
    """Roles and call ids per message, for the product's compaction judge in anchor_plan.ts."""
    return {"roles": [m["role"] for m in history],
            "calls": [[c["id"] for c in m.get("tool_calls") or []] for m in history],
            "results": [m.get("tool_call_id") if m["role"] == "tool" else None for m in history]}


def ask_message(task: dict) -> dict:
    lines = "\n".join(f"{p['id']}: {p['question']}" for p in task["probes"])
    return {"role": "user", "content": ASK + lines}


def object_arguments(messages: list[dict]) -> list[dict]:
    """Gemini rejects a recorded call whose arguments are not a JSON object; wrap those as {"raw": text}."""
    out = []
    for m in messages:
        if m.get("tool_calls"):
            calls = []
            for c in m["tool_calls"]:
                try:
                    ok = isinstance(json.loads(c["function"]["arguments"]), dict)
                except (json.JSONDecodeError, TypeError):
                    ok = False
                calls.append(c if ok else {**c, "function": {**c["function"], "arguments": json.dumps({"raw": c["function"]["arguments"]})}})
            m = {**m, "tool_calls": calls}
        out.append(m)
    return out


def body(model: str, system: list[dict], messages: list[dict], tools: list[dict], cache_at: int | None, max_tokens: int) -> dict:
    if family(model) == "google":
        messages = object_arguments(messages)
    full = system + messages
    if family(model) == "anthropic" and cache_at is not None:
        full = orclient.anthropic_cache(full, len(system) + cache_at)
    out = {"model": model, "messages": full, "max_tokens": max_tokens, **params(model)}
    if tools:
        out["tools"] = tools
        out["tool_choice"] = "none"
    return out


def parse_answers(text: str) -> dict:
    text = re.sub(r"^```(?:json)?|```$", "", (text or "").strip(), flags=re.M)
    match = re.search(r"\{.*\}", text, re.S)
    if not match:
        return {}
    try:
        value = json.loads(match.group(0))
        return {str(k): v if isinstance(v, str) else json.dumps(v, ensure_ascii=False) for k, v in value.items()} if isinstance(value, dict) else {}
    except json.JSONDecodeError:
        return {}


def norm(text: str) -> str:
    text = unicodedata.normalize("NFKC", str(text)).lower()
    return re.sub(r"[\s\W_]+", " ", text).strip()


def judge(runs: Path, task: dict, answers: dict, model: str) -> dict:
    scores, pending = {}, []
    for p in task["probes"]:
        got = answers.get(p["id"], "")
        if not got or norm(got) in ("unknown", "", "none", "n a"):
            scores[p["id"]] = 0
        elif norm(got) == norm(p["answer"]):
            scores[p["id"]] = 1
        else:
            pending.append(p)
    if pending:
        items = [{"id": p["id"], "question": p["question"], "reference": p["answer"], "candidate": answers.get(p["id"], "")} for p in pending]
        scores |= panel(judges_for(model), items, lambda grader, ask: grade(runs, grader, ask))
    return scores


def judges_for(model: str) -> list[str]:
    return [j for j in JUDGES if family(j) != family(model)]


def panel(judges: list[str], items: list[dict], ask) -> dict:
    """The panel's score (1 or 0) per item; ask(judge, items) returns that judge's verdicts {id: 1, 0 or None}."""
    votes = {i["id"]: [] for i in items}
    for n, grader in enumerate(judges):
        todo = items if n < SEATS else [i for i in items if max(votes[i["id"]].count(1), votes[i["id"]].count(0)) < 2]
        if not todo:
            break
        for key, verdict in ask(grader, todo).items():
            if verdict is not None:
                votes[key].append(verdict)
    return {key: 1 if v.count(1) >= 2 else 0 for key, v in votes.items()}


def grade(runs: Path, grader: str, items: list[dict], purpose: str = "judge") -> dict:
    """One judge's verdicts on items {id, question, reference, candidate}: 1, 0, or None where its reply gives none."""
    text = "\n\n".join(f"id: {i['id']}\nquestion: {i['question']}\nreference: {i['reference'][:3000]}\ncandidate: {i['candidate'][:3000]}" for i in items)
    reply = orclient.call(runs, purpose, {"model": grader, "messages": [{"role": "user", "content": JUDGE + text}],
                                          "max_tokens": JUDGE_MAX_TOKENS, "temperature": 0, "reasoning": {"effort": "low"}})
    verdict = parse_answers(reply["text"])
    return {i["id"]: None if i["id"] not in verdict else 1 if verdict[i["id"]].strip() in ("1", "1.0", "true") else 0 for i in items}


def plan(tasks_tokens: list[dict]) -> dict:
    """Retained indices per id from the shipped planner."""
    lines = "".join(json.dumps(t) + "\n" for t in tasks_tokens)
    run = subprocess.run(["node", "--conditions=source", "--experimental-strip-types", "--no-warnings", str(HERE / "anchor_plan.ts")],
                         input=lines, capture_output=True, text=True, check=True, cwd=REPO)
    return {r["id"]: r for r in map(json.loads, run.stdout.splitlines())}


def trimmed(messages: list[dict]) -> list[dict]:
    out = []
    for m in messages:
        limit = provider()["maxToolTextBytes"]
        if provider()["trimToolText"] and m["role"] == "tool" and isinstance(m.get("content"), str) and len(m["content"].encode()) > limit:
            m = dict(m, content=m["content"].encode()[:limit].decode(errors="ignore"))
        out.append(m)
    return out


def extract(reply: dict, ids: set[str]) -> dict:
    """Answers from the reply text, or from a tool call's arguments when a model ignored tool_choice none."""
    found = parse_answers(reply["text"])
    if ids & set(found):
        return found
    def walk(value):
        if isinstance(value, str):
            try:
                value = json.loads(value)
            except json.JSONDecodeError:
                return parse_answers(value)
        if isinstance(value, dict):
            if ids & set(map(str, value)):
                return {str(k): v if isinstance(v, str) else json.dumps(v, ensure_ascii=False) for k, v in value.items()}
            for inner in value.values():
                hit = walk(inner)
                if ids & set(hit):
                    return hit
        return {}
    for call in reply["tool_calls"]:
        hit = walk((call.get("function") or {}).get("arguments") or "")
        if ids & set(hit):
            return hit
    return {}


NUDGE = {"role": "user", "content": "Tools are not available now. Reply with the JSON object of answers only, as plain text."}


def answer(runs: Path, model: str, task: dict, system: list[dict], messages: list[dict], replica: str, cache_at: int | None) -> dict:
    ids = {p["id"] for p in task["probes"]}
    reply = orclient.call(runs, "answer", body(model, system, messages + [ask_message(task)], task["tools"], cache_at, 16000), replica)
    answers = extract(reply, ids) if not reply["error"] else {}
    if not answers and not reply["error"]:
        reply = orclient.call(runs, "answer", body(model, system, messages + [ask_message(task), NUDGE], task["tools"], cache_at, 16000), replica + "#nudge")
        answers = extract(reply, ids) if not reply["error"] else {}
    scores = judge(runs, task, answers, model)
    return {"scores": scores, "prompt": reply["usage"].get("prompt_tokens"), "cost": reply.get("cost"), "error": reply["error"],
            "finish": reply["finish"], "parsed": bool(answers), "answers": answers}


def compact(runs: Path, model: str, task: dict, system: list[dict], history: list[dict], retained: list[int], replica: str,
            room: int) -> dict:
    """The default provider's summary task (default-executor.ts, default-state.ts), attempt by attempt.

    Attempt 1 continues the main loop's request with the instruction appended. Only two outcomes lead to
    another attempt, as in the product: a reply that suggests a tool switches to the material alone (tool
    texts cut to 64 KiB); a summary that leaves the compacted request too big for the window (cannot-fit)
    asks again with the same request. Any other failure (an error, an empty or filtered reply) ends the task.
    `room` is the token budget left for the summary: the window minus the retained history and fixed part.
    """
    keep = set(retained)
    attempts, material = [], False
    instruction = {"role": "user", "content": provider()["instruction"]}
    for attempt in range(1, provider()["summaryAttempts"] + 1):
        if not material:
            messages, cache_at, shape = history + [instruction], len(history) - 1, "original"
        else:
            messages = trimmed([m for i, m in enumerate(history) if i not in keep]) + [instruction]
            cache_at, shape = None, "material"
        reply = orclient.call(runs, "summary", body(model, system, messages, task["tools"], cache_at, 32000), f"{replica}#{attempt}")
        info = {"shape": shape, "ok": False, "error": reply["error"], "finish": reply["finish"],
                "completion": reply["usage"].get("completion_tokens"), "cost": reply.get("cost"),
                "prompt": reply["usage"].get("prompt_tokens"), "cached": (reply["usage"].get("prompt_tokens_details") or {}).get("cached_tokens"),
                "elapsed": reply.get("elapsed")}
        attempts.append(info)
        if reply["error"]:
            return {"summary": None, "attempts": attempts, "outcome": "error"}
        if reply["tool_calls"] and not material:
            info["outcome"] = "tool-suggestions"
            material = True
            continue
        if not reply["text"].strip() or reply["tool_calls"]:
            info["outcome"] = f"invalid-output:{reply['finish']}"
            return {"summary": None, "attempts": attempts, "outcome": info["outcome"]}
        if (info["completion"] or 0) > room:
            info["outcome"] = "cannot-fit"
            continue
        info["ok"] = True
        return {"summary": reply["text"], "attempts": attempts, "outcome": "completed"}
    return {"summary": None, "attempts": attempts, "outcome": attempts[-1].get("outcome", "exhausted")}


def run_unit(runs: Path, model: str, task: dict, branches: list[str]) -> dict:
    system, history = split_system(task)
    record = {"id": task["id"], "model": model, "branches": {}}
    none = answer(runs, model, task, system, [], "r0", None)
    record["branches"]["none"] = none
    if "full" in branches or "full@2" in branches or any(b.startswith(("tail", "anchor")) for b in branches):
        full = answer(runs, model, task, system, history, "r0", len(history) - 1)
        record["branches"]["full"] = full
        if full["error"] or not full["prompt"] or not none["prompt"]:
            record["status"] = "not-applicable" if full["error"] and any(k in full["error"].lower() for k in ("context", "413", "too long", "maximum")) else "error"
            return record
        if "full@2" in branches:
            record["branches"]["full@2"] = answer(runs, model, task, system, history, "r1", len(history) - 1)
    h = record["branches"]["full"]["prompt"] - none["prompt"]
    fixed = none["prompt"] - len(json.dumps(ask_message(task), ensure_ascii=False).encode()) // 4
    window = int(h / 0.95 + max(0, fixed))
    scale = h / max(1, sum(task["bytes"][len(system):]))
    tokens = [max(1, round(b * scale)) for b in task["bytes"][len(system):]]
    record.update(h=h, fixed=fixed, window=window)
    if h < SHORT:  # problem.md: a prefix under 8K tokens on this model's tokenizer does not count on it
        record["status"] = "short-prefix"
        return record
    if not any(b.startswith(("tail", "anchor")) for b in branches):
        return record
    planned = plan([{"id": task["id"], "window": window, "tokens": tokens, "pairs": pairs(history), **shape(history)}])[task["id"]]
    retained = planned.get("retained") or []
    record["plan"] = {"kind": planned["kind"], "retained": len(retained), "retained_tokens": sum(tokens[i] for i in retained),
                      "retained_idx": retained, "offset": len(system)}
    kept = [m for i, m in enumerate(history) if i in set(retained)]
    if "tail" in branches:
        record["branches"]["tail"] = answer(runs, model, task, system, kept, "r0", None)
    for branch in [b for b in branches if b.startswith("anchor")]:
        replica = "r0" if branch == "anchor" else branch.split("@")[1]
        if planned["kind"] != "planned":
            record["branches"][branch] = {"scores": {p["id"]: 0 for p in task["probes"]}, "failure": planned["kind"]}
            continue
        room = window - record["plan"]["retained_tokens"] - max(0, fixed)
        made = compact(runs, model, task, system, history, retained, replica, room)
        if made["summary"] is None:
            record["branches"][branch] = {"scores": {p["id"]: 0 for p in task["probes"]}, "failure": "summary",
                                          "outcome": made["outcome"], "attempts": made["attempts"]}
            continue
        view = kept + [{"role": "user", "content": made["summary"]}]
        result = answer(runs, model, task, system, view, replica, None)
        summary_tokens = next(a["completion"] for a in reversed(made["attempts"]) if a["ok"]) or 0
        result.update(attempts=made["attempts"], summary=made["summary"], summary_tokens=summary_tokens)
        history_tokens = compacted_tokens(result, none)
        if history_tokens is not None:
            result.update(history_tokens=history_tokens, rate=round(history_tokens / window, 4), under_line=history_tokens < LINE * window)
        record["branches"][branch] = result
    return record


def load(tasks_path: Path, probes_path: Path | None) -> list[dict]:
    extra = {}
    if probes_path and probes_path.exists():
        for line in probes_path.read_text().splitlines():
            row = json.loads(line)
            extra[row["id"]] = row["probes"]
    tasks = []
    for line in gzip.open(tasks_path, "rt"):
        t = json.loads(line)
        seen_pids = {p["id"] for p in t["probes"]}
        more = [p for p in extra.get(t["id"], []) if p["id"] not in seen_pids]
        t["probes"] = (t["probes"] + more)[:8]
        tasks.append(t)
    return tasks


def run(runs: Path, out: Path, models: list[str], tasks: list[dict], branches: list[str], threads: int = 12) -> None:
    done = set()
    if out.exists():
        done = {(r["id"], r["model"]) for r in map(json.loads, out.read_text().splitlines())}
    units = [(m, t) for t in tasks for m in models if (t["id"], m) not in done]
    print(f"{len(units)} units", flush=True)
    with ThreadPoolExecutor(threads) as pool, out.open("a") as sink:
        for n, rec in enumerate(pool.map(lambda u: _safe(runs, u[0], u[1], branches), units)):
            sink.write(json.dumps(rec, ensure_ascii=False) + "\n")
            sink.flush()
            if n % 25 == 0:
                print(n, round(orclient.spent(runs), 2), flush=True)


def _safe(runs: Path, model: str, task: dict, branches: list[str]) -> dict:
    try:
        return run_unit(runs, model, task, branches)
    except Exception as error:  # a unit that cannot finish is recorded, never dropped
        return {"id": task["id"], "model": model, "status": "crashed", "error": f"{type(error).__name__}: {error}"[:500], "branches": {}}


if __name__ == "__main__":
    provider()
    tasks_path, probes_path, runs, out, models, branches = sys.argv[1:7]
    tasks = load(Path(tasks_path), Path(probes_path))
    if len(sys.argv) > 7:
        wanted = set(Path(sys.argv[7]).read_text().split())
        tasks = [t for t in tasks if t["id"] in wanted]
    tasks = [t for t in tasks if t["probes"]]
    run(Path(runs), Path(out), models.split(","), tasks, branches.split(","), int(__import__("os").environ.get("THREADS", "12")))
