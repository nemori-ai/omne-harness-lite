from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

TOPIC = Path(__file__).resolve().parents[2]
PROBES_PER_ITEM = 6
UNANSWERABLE = {"adversarial", "abstention"}
SEED = "compaction-tasks-2026-12-11"


def data_dir() -> Path:
    root = Path(os.environ.get("OMNE_BENCHMARKS_DIR", TOPIC.parents[3] / "../omne-harness-benchmarks")).resolve()
    pin = json.loads((TOPIC / "data-pin.json").read_text())
    head = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    if head != pin["commit"] and not os.environ.get("OMNE_ALLOW_UNPINNED"):
        sys.exit(f"data checkout at {head}, pin says {pin['commit']}")
    return root / pin["path"]


def items(data: Path):
    for path in sorted((data / "sessions").glob("*.jsonl.gz")):
        split = path.name.split(".")[-3]
        with gzip.open(path, "rt") as handle:
            for line in handle:
                row = json.loads(line)
                row["split"] = split
                yield row


def rank(key: str) -> str:
    return hashlib.sha256(f"{SEED}\n{key}".encode()).hexdigest()


_name = re.compile(r"[^A-Za-z0-9_-]")


def safe(name: str, limit: int = 64) -> str:
    cleaned = _name.sub("_", name or "tool")[:limit]
    return cleaned or "tool"


def wire(messages: list[dict]) -> tuple[list[dict], list[dict], list[int]]:
    """Chat-completions messages for H, synthesized tool declarations, and each wire message's source index.

    Recorded logs reuse call ids, leave them empty, or leave a call without a result. Providers reject all
    three, so every call gets a fresh positional id; a result is paired with the pending call of the same
    recorded id, else with the oldest pending call; a result with no pending call becomes a user note;
    calls still pending when another message arrives get a stated empty result first. Source index -1 marks
    those stated results.
    """
    out, sources, names = [], [], {}
    pending: list[tuple[str, str]] = []
    used: set[str] = set()

    def settle() -> None:
        while pending:
            _, wid = pending.pop(0)
            out.append({"role": "tool", "tool_call_id": wid, "content": "(no result was recorded for this call)"})
            sources.append(-1)

    for index, m in enumerate(messages):
        role, text = m["role"], m.get("content") or ""
        if role == "tool":
            match = next((p for p in pending if p[0] and p[0] == (m.get("tool_call_id") or "")), pending[0] if pending else None)
            if match is None:
                out.append({"role": "user", "content": f"[tool result]\n{text}" if text else "[tool result] (empty)"})
            else:
                pending.remove(match)
                out.append({"role": "tool", "tool_call_id": match[1], "content": text or "(empty)"})
            sources.append(index)
            continue
        settle()
        if role == "system":
            if out:  # a later system message is shown as a user note: one system prompt per request
                out.append({"role": "user", "content": f"[system note]\n{text}"})
            else:
                out.append({"role": "system", "content": text})
        elif role == "user":
            prefix = f"[{m['name']}] " if m.get("name") else ""
            out.append({"role": "user", "content": prefix + text if text else "(empty)"})
        elif role == "assistant":
            calls = []
            for c in m.get("tool_calls") or []:
                tname = safe(c.get("name"))
                props = names.setdefault(tname, {})
                arguments = c.get("arguments")
                arg_str = arguments if isinstance(arguments, str) else json.dumps(arguments)
                try:
                    parsed_args = json.loads(arg_str) if arg_str else {}
                except (json.JSONDecodeError, TypeError):
                    parsed_args = {}
                if isinstance(parsed_args, dict):
                    for k, v in list(parsed_args.items())[:16]:
                        ks = str(k)[:64]
                        if ks and ks not in props:
                            vtype = (
                                "boolean"
                                if isinstance(v, bool)
                                else "integer"
                                if isinstance(v, int)
                                else "number"
                                if isinstance(v, float)
                                else "array"
                                if isinstance(v, list)
                                else "object"
                                if isinstance(v, dict)
                                else "string"
                            )
                            props[ks] = {"type": vtype}
                raw = c.get("id") or ""
                wid = "c" + hashlib.sha256(raw.encode()).hexdigest()[:20] if raw else ""
                if not wid or wid in used:
                    wid = f"c{index}x{len(calls)}"
                used.add(wid)
                pending.append((c.get("id") or "", wid))
                calls.append({"id": wid, "type": "function",
                              "function": {"name": tname, "arguments": arg_str}})
            entry = {"role": "assistant", "content": text or ("" if calls else "(empty)")}
            if m.get("name") and not calls:
                entry["content"] = f"[{m['name']}] " + entry["content"]
            if calls:
                entry["tool_calls"] = calls
            out.append(entry)
        else:
            continue
        sources.append(index)
    settle()
    tools = [{"type": "function", "function": {"name": n, "description": f"Tool {n} used earlier in this session.",
                                               "parameters": {"type": "object", "properties": names[n], "additionalProperties": True}}}
             for n in sorted(names)]
    return out, tools, sources


def cut(row: dict) -> tuple[int, dict | None]:
    messages = row["messages"]
    grader = row["grader"]
    if grader["kind"] != "reference":
        return len(messages), None
    detail = json.loads(grader["detail"] or "null") or {}
    if "answer" not in detail:
        return len(messages), None
    last = max((i for i, m in enumerate(messages) if m["role"] == "assistant"), default=None)
    if last is None:
        return len(messages), None
    question = detail.get("query") or next((m.get("content") for m in messages if m["role"] == "user"), "")
    probe = {"id": "native", "kind": "native", "question": "What is your final answer to the user's request? Give the answer itself, concisely.",
             "answer": str(detail["answer"]), "task": (question or "")[:2000], "origin": "reference"}
    return last, probe


def existing(row: dict, native: dict | None) -> list[dict]:
    pool = [p for p in row.get("probes") or [] if (p.get("kind") or "") not in UNANSWERABLE and p.get("question") and p.get("answer") not in (None, "")]
    if native:
        pool = [p for p in pool if str(p["answer"]).strip() != native["answer"].strip()]
    by_kind: dict[str, list] = {}
    for n, p in enumerate(pool):
        by_kind.setdefault(str(p.get("kind")), []).append((rank(f"{row['id']}#{n}"), n, p))
    queues = [sorted(v) for _, v in sorted(by_kind.items())]
    chosen = []
    while queues and len(chosen) < PROBES_PER_ITEM:
        for q in list(queues):
            if q and len(chosen) < PROBES_PER_ITEM:
                _, n, p = q.pop(0)
                chosen.append({"id": f"src{n}", "kind": str(p.get("kind")), "question": p["question"], "answer": str(p["answer"]),
                               "evidence": p.get("evidence"), "origin": "source"})
            if not q:
                queues.remove(q)
    return chosen


def build(data: Path) -> list[dict]:
    tasks = []
    for row in items(data):
        end, native = cut(row)
        prefix = row["messages"][:end]
        messages, tools, sources = wire(prefix)
        if row.get("exam_probes"):
            probes = [
                {
                    "id": p["id"],
                    "kind": p["kind"],
                    "question": p["question"],
                    "answer": str(p["answer"]),
                    "origin": p.get("origin", "exam"),
                    **({"message": p["message"]} if p.get("message") is not None else {}),
                    **({"evidence": p["evidence"]} if p.get("evidence") is not None else {}),
                    **({"verdict": p["verdict"]} if p.get("verdict") is not None else {}),
                }
                for p in row["exam_probes"]
            ]
        else:
            probes = ([native] if native else []) + existing(row, native)
        tasks.append({"id": row["id"], "family": row["family"], "scenario": row["scenario"], "subscenario": row.get("subscenario"),
                      "language": row["language"], "split": row["split"], "source": row["source"]["name"], "terms": row["source"]["terms"],
                      "shape": row["shape"], "grader": row["grader"], "approx_tokens": row["approx_tokens"],
                      "continuation": row.get("continuation"), "session_breaks": row.get("session_breaks"),
                      "sensitive": row.get("sensitive"), "difficulty": row.get("difficulty"),
                      "cut": end, "messages": messages, "tools": tools, "sources": sources,
                      "bytes": [len(json.dumps(m, ensure_ascii=False).encode()) for m in messages], "probes": probes})
    return tasks


if __name__ == "__main__":
    out = Path(sys.argv[1])
    tasks = build(data_dir())
    out.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(out, "wt") as handle:
        for t in tasks:
            handle.write(json.dumps(t, ensure_ascii=False) + "\n")
    need = sum(1 for t in tasks if len(t["probes"]) < 4)
    print(f"{len(tasks)} tasks; {sum(len(t['probes']) for t in tasks)} probes from sources; {need} need generated probes")
