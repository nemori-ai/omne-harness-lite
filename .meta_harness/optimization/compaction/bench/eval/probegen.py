"""Generate probes for each task from its full history, and keep only those whose evidence quote is verbatim.

The generator reads H as a numbered transcript (long tool outputs shortened to head and tail) and writes
up to six probes across five kinds: recall, artifact, progress, decision, constraint (after Compact-Bench's
four probe kinds, C21, plus the constraints that the literature finds lost first). Each probe carries a
verbatim quote and the message number it came from. A probe whose quote is not found in that message
(whitespace-normalised) is dropped: this check is deterministic. Whether a probe needs the history at all
is decided later by the sensitivity prescreen, not here.
"""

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
KINDS = ["recall", "artifact", "progress", "decision", "constraint"]

INSTRUCTIONS = """You are building a test of an assistant's memory of a long session. Below is a recorded session between a user and an assistant (with tool calls and results), as numbered messages. Later, the session's history will be compressed, and the assistant will be asked your questions with only the compressed history. Write questions that the assistant must answer correctly to continue this work well.

Write {want} questions. Use these kinds, at least one of each where the session allows:
- recall: a specific fact stated in the session that later work depends on (a number, name, date, value, finding).
- artifact: a concrete artifact detail: a file path or name, a command and its flags, an identifier, a version, a value written or changed.
- progress: the state of the work: what was finished, what failed, what remains, what was tried and ruled out.
- decision: what was decided or chosen, or what was rejected, and the stated reason.
- constraint: a requirement, correction, exception, preference or rule given in the session that is still in force at the end.

Rules:
- The answer must be determined by the session itself, not by general knowledge. Someone who never saw the session must not be able to guess it.
- The answer must be short (at most 25 words) and unambiguous. If the session changed a fact later, ask for the final value and say so in the question.
- Prefer evidence from the earlier 80% of the session; at most two questions may rely on its last 20% (messages numbered {late} or later).
- Ask in the language of the session ({language}).
- For each question give "evidence": an exact quote of 5 to 30 words copied character for character from one message, and "message": that message's number.

Return only JSON: {{"probes": [{{"kind": "...", "question": "...", "answer": "...", "evidence": "...", "message": 0}}]}}"""


def render(messages: list[dict]) -> tuple[str, list[str]]:
    parts, texts = [], []
    for n, m in enumerate(messages):
        text = m.get("content") or ""
        if isinstance(text, list):
            text = "".join(p.get("text", "") for p in text)
        calls = "".join(f"\n-> call {c['function']['name']}({c['function']['arguments'][:2000]})" for c in m.get("tool_calls") or [])
        full = text + calls
        texts.append(full)
        shown = full if len(full) <= HEAD + TAIL + 200 else f"{full[:HEAD]}\n[... {len(full) - HEAD - TAIL} characters omitted ...]\n{full[-TAIL:]}"
        parts.append(f"### message {n} ({m['role']})\n{shown}")
    return "\n\n".join(parts), texts


def squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def parse(text: str) -> list[dict]:
    match = re.search(r"\{.*\}", text, re.S)
    if not match:
        return []
    try:
        return json.loads(match.group(0)).get("probes") or []
    except json.JSONDecodeError:
        return []


def generate(task: dict, runs: Path) -> dict:
    transcript, texts = render(task["messages"])
    late = int(len(texts) * 0.8)
    prompt = INSTRUCTIONS.format(want=WANT, late=late, language=task["language"]) + "\n\n=== SESSION ===\n" + transcript + "\n=== END ===\nReturn the JSON now."
    body = {"model": GENERATOR, "messages": [{"role": "user", "content": prompt}], "temperature": 0.3, "max_tokens": 8000, "reasoning": {"enabled": False}}
    reply = orclient.call(runs, "probegen", body)
    kept, dropped = [], 0
    for n, p in enumerate(parse(reply["text"])):
        try:
            at = int(p.get("message"))
            quote, kind = str(p.get("evidence") or ""), str(p.get("kind") or "")
        except (TypeError, ValueError):
            dropped += 1
            continue
        ok = kind in KINDS and p.get("question") and p.get("answer") and 0 <= at < len(texts) and len(squash(quote)) >= 15 and squash(quote) in squash(texts[at])
        if not ok:
            dropped += 1
            continue
        kept.append({"id": f"gen{n}", "kind": kind, "question": str(p["question"]), "answer": str(p["answer"]), "evidence": quote,
                     "message": at, "position": round(at / max(1, len(texts) - 1), 3), "origin": "generated"})
    return {"id": task["id"], "probes": kept, "dropped": dropped, "error": reply["error"], "cost": reply.get("cost")}


def main(tasks_path: Path, runs: Path, out: Path, limit_tokens: int = 950_000) -> None:
    tasks = [json.loads(line) for line in gzip.open(tasks_path, "rt")]
    todo = [t for t in tasks if len(t["probes"]) < 4 and t["approx_tokens"] < limit_tokens]
    done = {}
    if out.exists():
        done = {json.loads(line)["id"]: True for line in out.read_text().splitlines()}
    todo = [t for t in todo if t["id"] not in done]
    print(f"generating for {len(todo)} tasks", flush=True)
    with ThreadPoolExecutor(8) as pool, out.open("a") as sink:
        for n, result in enumerate(pool.map(lambda t: generate(t, runs), todo)):
            sink.write(json.dumps(result, ensure_ascii=False) + "\n")
            sink.flush()
            if n % 50 == 0:
                print(n, round(orclient.spent(runs), 2), flush=True)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
