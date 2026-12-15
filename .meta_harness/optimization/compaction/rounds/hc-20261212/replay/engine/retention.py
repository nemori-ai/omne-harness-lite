"""Offline retention plans. This module has no model client or evaluation inputs."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import math
import sys
from typing import Sequence

VERSION = "r1-raw-units-v1"
SEED = "compaction-hc-20261212-r1-random"
SUMMARY = "Some earlier messages were omitted. The retained messages are unchanged excerpts in their original order. Omitted details are unavailable in this view."
RESERVE = 128
FRACTION = 0.10
MODES = ("user_first", "tail", "random")


@dataclass(frozen=True)
class Unit:
    key: int
    indices: tuple[int, ...]
    tokens: int
    user: bool
    protected: bool


def units(history: list[dict], tokens: Sequence[int], pairs: Sequence[Sequence[int]],
          protected: Sequence[int] = ()) -> list[Unit]:
    n = len(history)
    if not n or len(tokens) != n:
        raise ValueError("history and token counts must have the same nonzero length")
    if any(type(t) is not int or t < 1 for t in tokens):
        raise ValueError("token estimates must be positive integers")
    if any(type(i) is not int or not 0 <= i < n for i in protected):
        raise ValueError("protected index is outside history")
    expected = set()
    calls = {}
    unresolved = set()
    for i, message in enumerate(history):
        if message.get("role") not in ("user", "assistant", "tool"):
            raise ValueError("history must exclude system messages and earlier compactions")
        for call in message.get("tool_calls") or []:
            key = call["id"]
            if key in calls or message["role"] != "assistant":
                raise ValueError("call identifiers must be unique and assistant-owned")
            calls[key] = i
            unresolved.add(key)
        if message["role"] == "tool":
            key = message.get("tool_call_id")
            if key not in unresolved:
                raise ValueError("tool result must follow exactly one known call")
            expected.add((calls[key], i))
            unresolved.remove(key)
    actual = set()
    for pair in pairs:
        if len(pair) != 2 or any(type(i) is not int for i in pair):
            raise ValueError("each pairing must contain two integer indices")
        actual.add(tuple(pair))
    if actual != expected or len(actual) != len(pairs):
        raise ValueError("pairings must exactly match the supplied history")
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for a, b in actual:
        parent[find(b)] = find(a)
    forced = set(protected) | {calls[key] for key in unresolved}
    groups = {}
    for i in range(n):
        groups.setdefault(find(i), []).append(i)
    return [Unit(indices[0], tuple(indices), sum(tokens[i] for i in indices),
                 any(history[i]["role"] == "user" for i in indices),
                 any(i in forced for i in indices))
            for indices in groups.values()]


def strategy(history: list[dict], tokens: Sequence[int], window: int,
             pairs: Sequence[Sequence[int]], *, mode: str = "user_first",
             protected: Sequence[int] = ()) -> dict:
    if type(window) is not int or window <= 0:
        raise ValueError("window must be a positive integer")
    if mode not in MODES:
        raise ValueError("unknown retention mode")
    grouped = units(history, tokens, pairs, protected)
    budget = max(0, math.floor(FRACTION * window) - RESERVE)
    mandatory = [u for u in grouped if u.protected]
    chosen = {u.key for u in mandatory}
    used = sum(u.tokens for u in mandatory)
    metadata = {"version": VERSION, "mode": mode, "budget_fraction": FRACTION,
                "summary_reserve": RESERVE, "retention_budget": budget,
                "window": window, "unit_count": len(grouped),
                "mandatory_tokens": used, "seed": SEED if mode == "random" else None,
                "budget_kind": "scaled-byte-estimate", "usage_gate_required": True}
    if used > budget:
        return {"kind": "cannot-fit", "reason": "protected-floor", "retained": [],
                "summary": None, "metadata": metadata}
    optional = [u for u in grouped if not u.protected]
    if mode == "user_first":
        ranked = sorted(optional, key=lambda u: (u.user, u.indices[-1]), reverse=True)
    elif mode == "tail":
        ranked = sorted(optional, key=lambda u: u.indices[-1], reverse=True)
    else:
        digest = hashlib.sha256(json.dumps(history, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        ranked = sorted(optional, key=lambda u: hashlib.sha256(
            f"{SEED}\n{digest}\n{u.key}".encode()).hexdigest())
    for unit in ranked:
        if used + unit.tokens <= budget:
            chosen.add(unit.key)
            used += unit.tokens
    retained = sorted(i for unit in grouped if unit.key in chosen for i in unit.indices)
    metadata.update(retained_tokens_estimate=used, omitted_messages=len(history) - len(retained),
                    retained_user_messages=sum(history[i]["role"] == "user" for i in retained),
                    total_user_messages=sum(m["role"] == "user" for m in history))
    return {"kind": "planned", "retained": retained, "summary": SUMMARY, "metadata": metadata}


def decision_questions(plans: dict[str, dict]) -> dict:
    if set(plans) != {"user_first", "tail"} or any(p["kind"] != "planned" for p in plans.values()):
        raise ValueError("decision requires both feasible deterministic plans")
    instructions = ("Choose one retention plan for continuing the recorded session. "
            "The preceding conversation is the entire information available at compaction time. "
            "Message indices below start at zero after the system message. "
            "Select the plan that best preserves active user requirements, unresolved work, "
            "verified results, exact artifact identifiers, and the reasons for current decisions. "
            "Do not assume omitted information can be retrieved later. "
            "Choose only from the supplied plans. Do not rewrite or add facts.")
    criteria = {name: json.dumps({"retained_message_indices": plan["retained"],
                                  "estimated_tokens": plan["metadata"]["retained_tokens_estimate"]},
                                 separators=(",", ":"))
                for name, plan in plans.items()}
    return {"plan": {"type": "choice", "instructions": instructions, "criteria": criteria}}


def choose_plan(reply: dict, plans: dict[str, dict]) -> dict:
    if not isinstance(reply, dict) or not isinstance(reply.get("answers"), dict):
        return {"kind": "failure", "reason": "invalid-decision"}
    selected = reply["answers"].get("plan")
    if (not isinstance(selected, dict) or selected.get("type") != "choice"
            or selected.get("choice") not in ("user_first", "tail")
            or selected["choice"] not in plans or plans[selected["choice"]]["kind"] != "planned"):
        return {"kind": "failure", "reason": "invalid-decision"}
    return {"kind": "selected", "plan": selected["choice"], "result": plans[selected["choice"]]}


def main() -> None:
    allowed = {"id", "history", "tokens", "window", "pairs", "mode", "protected"}
    for raw in sys.stdin:
        if not raw.strip():
            continue
        item = json.loads(raw)
        if not isinstance(item, dict) or set(item) - allowed:
            raise ValueError("strategy input contains unsupported fields")
        result = strategy(item["history"], item["tokens"], item["window"], item["pairs"],
                          mode=item.get("mode", "user_first"), protected=item.get("protected", ()))
        print(json.dumps({"id": item.get("id"), **result}, ensure_ascii=False))


if __name__ == "__main__":
    main()
