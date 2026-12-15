from __future__ import annotations

import gzip
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import orclient  # noqa: E402

GENERATOR = "qwen/qwen4-max"
WANT = 6
HEAD, TAIL = 3000, 1500
WINDOW_CHAR_BUDGET = 140_000
KINDS = ["recall", "artifact", "progress", "decision", "constraint"]

INSTRUCTIONS = """You are building a test of an assistant's memory of a long session. Below is a recorded session between a user and an assistant (with tool calls and results), as numbered messages. Later, the session's history will be compressed, and the assistant will be asked your questions with only the compressed history (and optional log search). Write questions that the assistant must answer correctly to continue this work well.

Write {want} questions. Use these kinds, at least one of each where the session allows:
- recall: a specific fact stated in the session that later work depends on (a number, name, date, value, finding).
- artifact: a concrete artifact detail: a file path or name, a command and its flags, an identifier, a version, a value written or changed.
- progress: the state of the work: what was finished, what failed, what remains, what was tried and ruled out.
- decision: what was decided or chosen, or what was rejected, and the stated reason.
- constraint: a requirement, correction, exception, preference or rule given in the session that is still in force at the end.

Rules:
- The answer must be determined by the session itself, not by general knowledge. Someone who never saw the session must not be able to guess it.
- The answer must be short (at most 25 words) and unambiguous. If the session changed a fact later (check the late-turn skeleton if provided), ask for the final value in force at the end, or do not ask about the superseded draft.
- Prefer evidence from messages before message {late}; only take evidence from {late} or later if needed.
- Ask in the language of the session ({language}).
- For each question give "evidence": an exact quote of 5 to 30 words copied character for character from one numbered `### message N` block (never from a `[LATE SKELETON]` summary line), and "message": that integer N.

Return only JSON: {{"probes": [{{"kind": "...", "question": "...", "answer": "...", "evidence": "...", "message": 0}}]}}"""


def full_texts(messages: list[dict]) -> list[str]:
    texts = []
    for m in messages:
        text = m.get("content") or ""
        if isinstance(text, list):
            text = "".join(p.get("text", "") for p in text if isinstance(p, dict))
        calls = "".join(
            f"\n-> call {(c.get('function') or c).get('name', 'tool')}({str((c.get('function') or c).get('arguments', ''))[:2000]})"
            for c in m.get("tool_calls") or []
        )
        texts.append(str(text) + calls)
    return texts


def render_slice(messages: list[dict], texts: list[str], indices: list[int], char_budget: int, head: int = HEAD, tail: int = TAIL) -> str:
    parts = []
    used = 0
    for n in indices:
        full = texts[n]
        shown = (
            full
            if len(full) <= head + tail + 200
            else f"{full[:head]}\n[... {len(full) - head - tail} characters omitted ...]\n{full[-tail:]}"
        )
        block = f"### message {n} ({messages[n]['role']})\n{shown}"
        if used + len(block) > char_budget and parts:
            break
        parts.append(block)
        used += len(block)
    return "\n\n".join(parts)


def render_late_skeleton(messages: list[dict], texts: list[str], start_idx: int, max_chars: int = 24_000) -> str:
    lines = ["[LATE SKELETON — user/assistant turns near the end of the session to check whether earlier facts/rules were updated:]"]
    used = 0
    for n in range(start_idx, len(messages)):
        role = messages[n]["role"]
        if role not in ("user", "assistant"):
            continue
        snippet = " ".join((messages[n].get("content") or "").split())[:360]
        if not snippet:
            continue
        line = f"- msg {n} ({role}): {snippet}"
        if used + len(line) > max_chars:
            break
        lines.append(line)
        used += len(line)
    return "\n".join(lines)


def squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def parse(text: str) -> list[dict]:
    match = re.search(r"\{.*\}", text or "", re.S)
    if not match:
        return []
    try:
        return json.loads(match.group(0)).get("probes") or []
    except json.JSONDecodeError:
        return []


def _verify_candidates(raw_probes: list[dict], texts: list[str], id_prefix: str) -> tuple[list[dict], int]:
    kept, dropped = [], 0
    for n, p in enumerate(raw_probes):
        try:
            at = int(p.get("message"))
            quote, kind = str(p.get("evidence") or ""), str(p.get("kind") or "")
        except (TypeError, ValueError):
            dropped += 1
            continue
        ok = (
            kind in KINDS
            and p.get("question")
            and p.get("answer")
            and 0 <= at < len(texts)
            and len(squash(quote)) >= 15
            and squash(quote) in squash(texts[at])
        )
        if not ok:
            dropped += 1
            continue
        kept.append(
            {
                "id": f"{id_prefix}{n}",
                "kind": kind,
                "question": str(p["question"]),
                "answer": str(p["answer"]),
                "evidence": quote,
                "message": at,
                "position": round(at / max(1, len(texts) - 1), 3),
                "origin": "generated",
            }
        )
    return kept, dropped


def generate(task: dict, runs: Path) -> dict:
    messages = task["messages"]
    texts = full_texts(messages)
    n_msgs = len(texts)
    late = int(n_msgs * 0.85)
    total_rendered_est = sum(min(len(t), HEAD + TAIL + 200) for t in texts)

    if task.get("approx_tokens", 0) <= 350_000 and total_rendered_est <= 360_000:
        transcript = render_slice(messages, texts, list(range(n_msgs)), char_budget=380_000)
        prompt = (
            INSTRUCTIONS.format(want=WANT, late=int(n_msgs * 0.8), language=task["language"])
            + "\n\n=== SESSION ===\n"
            + transcript
            + "\n=== END ===\nReturn the JSON now."
        )
        body = {
            "model": GENERATOR,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.3,
            "max_tokens": 8000,
            "reasoning": {"enabled": False},
        }
        reply = orclient.call(runs, "probegen", body)
        kept, dropped = _verify_candidates(parse(reply["text"]), texts, "gen")
        return {"id": task["id"], "probes": kept[:WANT], "dropped": dropped, "error": reply["error"], "cost": reply.get("cost")}

    skeleton = render_late_skeleton(messages, texts, late)
    bounds = [(0, max(1, int(n_msgs * 0.28))), (int(n_msgs * 0.28), max(2, int(n_msgs * 0.58))), (int(n_msgs * 0.58), max(3, late))]
    all_kept: list[dict] = []
    seen_questions: set[str] = set()
    total_dropped = 0
    total_cost = 0.0
    errors = []

    for w_idx, (lo, hi) in enumerate(bounds):
        if hi <= lo:
            continue
        span = list(range(lo, min(hi, n_msgs)))
        if len(span) > 90:
            ua = [i for i in span if messages[i]["role"] in ("user", "assistant") and (messages[i].get("content") or "").strip()]
            tools = [i for i in span if i not in set(ua)]
            step = max(1, len(tools) // max(1, 90 - min(60, len(ua))))
            chosen_idx = sorted(set(ua[:60] + tools[::step]))
        else:
            chosen_idx = span
        transcript = render_slice(messages, texts, chosen_idx, char_budget=WINDOW_CHAR_BUDGET, head=1800, tail=900)
        prompt = (
            INSTRUCTIONS.format(want=3, late=late, language=task["language"])
            + "\n\n=== SESSION WINDOW ===\n"
            + transcript
            + "\n\n"
            + skeleton
            + "\n=== END ===\nReturn the JSON now."
        )
        body = {
            "model": GENERATOR,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.3,
            "max_tokens": 6000,
            "reasoning": {"enabled": False},
        }
        reply = orclient.call(runs, "probegen-window", body, f"r0#w{w_idx}")
        total_cost += float(reply.get("cost") or 0.0)
        if reply["error"]:
            errors.append(reply["error"])
            continue
        w_kept, w_drop = _verify_candidates(parse(reply["text"]), texts, f"genw{w_idx}_")
        total_dropped += w_drop
        for p in w_kept:
            q_norm = squash(p["question"])
            if q_norm not in seen_questions:
                seen_questions.add(q_norm)
                all_kept.append(p)

    by_kind: dict[str, list[dict]] = {k: [] for k in KINDS}
    for p in all_kept:
        by_kind[p["kind"]].append(p)
    balanced: list[dict] = []
    while len(balanced) < 8 and any(by_kind.values()):
        for k in KINDS:
            if by_kind[k] and len(balanced) < 8:
                item_p = dict(by_kind[k].pop(0))
                item_p["id"] = f"gen{len(balanced)}"
                balanced.append(item_p)

    return {
        "id": task["id"],
        "probes": balanced,
        "dropped": total_dropped,
        "error": "; ".join(errors) if (errors and not balanced) else None,
        "cost": round(total_cost, 6),
        "windowed": True,
    }


def main(tasks_path: Path, runs: Path, out: Path, ids_path: Path | None = None) -> None:
    wanted = set(ids_path.read_text().split()) if ids_path else None
    tasks = [json.loads(line) for line in gzip.open(tasks_path, "rt")]
    if wanted:
        tasks = [t for t in tasks if t["id"] in wanted]
    todo = [t for t in tasks if len(t["probes"]) < 4]
    done = {}
    if out.exists():
        done = {json.loads(line)["id"]: True for line in out.read_text().splitlines() if line.strip()}
    todo = [t for t in todo if t["id"] not in done]
    print(f"generating for {len(todo)} tasks (no 950K ceiling)", flush=True)
    out.parent.mkdir(parents=True, exist_ok=True)
    runs.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(8) as pool, out.open("a") as sink:
        for n, result in enumerate(pool.map(lambda t: generate(t, runs), todo)):
            sink.write(json.dumps(result, ensure_ascii=False) + "\n")
            sink.flush()
            if n % 25 == 0:
                print(n, round(orclient.spent(runs), 2), flush=True)


if __name__ == "__main__":
    ids_arg = Path(sys.argv[4]) if len(sys.argv) > 4 else None
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), ids_arg)
