"""R6 joint policies. choose and suffix have no summary or evaluation input."""
from __future__ import annotations

from hashlib import sha256
import json
import math
import re

from r3_hybrid import plan as base_plan
from retention import units

VERSION = "r6-joint-v1"
VARIANTS = ("r6a", "r6b")
LENGTH = {384: "three hundred and eighty four", 640: "six hundred and forty"}
PROMPTS = {
    "r6a": (
        "Give the next agent a compact handoff in the language of the task. "
        "Start with the active goal and corrections that change the next step. "
        "Keep exact names, limits, exceptions and the latest verified state of each changed item. "
        "For work already attempted, tie the action to its actual result, failure or missing receipt. "
        "Do not repeat an external action to check it. Give the original reference to check if present. "
        "Distinguish the next safe step from completed work. Cut background before cutting evidence."
    ),
    "r6b": (
        "Use the language of the task. Keep the current request, binding choices and corrections. "
        "Spend the remaining space on observations the next agent cannot safely get again. "
        "Keep exact identifiers and values with their owners, units, exceptions and negations. "
        "For stable material give a precise locator and verified finding when available. "
        "For each consequential action keep the receipt or explicitly unknown outcome so the next step can check it without repeating it. "
        "Cut repeated explanations."
    ),
}


def room(history, local_tokens):
    if len(history) != len(local_tokens) or not history or any(type(t) is not int or t <= 0 for t in local_tokens):
        raise ValueError("positive local counts must cover exactly the original history")
    users = sum(t for m, t in zip(history, local_tokens) if m["role"] == "user")
    return sum(local_tokens) // 10 - 128 - min(256, users)


def choose(history, local_tokens, h, window, *, model, variant):
    if variant not in VARIANTS:
        raise ValueError("unknown R6 candidate")
    if room(history, local_tokens) < 1280:
        return "new"
    if variant == "r6a" and not any(m.get("tool_calls") or m["role"] == "tool" for m in history):
        return "anchor"
    return "r5"


def suffix(history, local_tokens, h, window, *, model, variant):
    if choose(history, local_tokens, h, window, model=model, variant=variant) != "new":
        raise ValueError("no new suffix on this route")
    short = room(history, local_tokens) < {"r6a": 768, "r6b": 1024}[variant]
    return PROMPTS[variant] + " Aim for at most " + LENGTH[384 if short else 640] + " tokens."


def labels(text):
    return {term for term in re.findall(r"[^\W_]+(?:[._:/@-][^\W_]+)*", text)
            if any(ch.isdigit() or ch in "._:/@-" for ch in term)}


def rank(groups, history, summary, variant):
    users = [u for u in groups if u.user and not u.protected]
    other = [u for u in groups if not u.user and not u.protected]
    ordered = sorted(users, key=lambda u: u.indices[-1], reverse=True)
    if variant == "r6a":
        return ordered + sorted(other, key=lambda u: (len(u.indices) > 1, u.indices[-1]), reverse=True)
    covered = labels(summary)

    def weight(u):
        evidence = set()
        for i in u.indices:
            msg = history[i]
            content = msg.get("content") or ""
            evidence.update(labels(content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)))
            for call in msg.get("tool_calls") or []:
                evidence.update(labels(json.dumps(call.get("function"), ensure_ascii=False)))
        return min(4, len(evidence - covered)), u.indices[-1]

    return ordered + sorted(other, key=weight, reverse=True)


def plan(system, history, tools, local_tokens, h, window, pairs, *, model, summary_record=None,
         variant, mode="user_first", protected=()):
    if mode != "user_first":
        raise ValueError("R6 has no independent order toggle")
    route = choose(history, local_tokens, h, window, model=model, variant=variant)
    suffix_hash = None
    if route == "new":
        suffix_hash = sha256(suffix(history, local_tokens, h, window, model=model, variant=variant).encode()).hexdigest()
    source = None
    if summary_record is not None:
        source = dict(summary_record)
        if source.pop("route", None) != route or source.pop("suffix_sha256", None) != suffix_hash:
            raise ValueError("wrong R6 summary source")
    result = base_plan(system, history, tools, local_tokens, h, window, pairs, model=model,
                       summary_record=source, mode=mode, protected=protected)
    meta = result["metadata"]
    local = sum(local_tokens)
    ratio = h / local
    percent = {"r6a": 11, "r6b": 12}[variant] if 94*local <= 100*h <= 106*local else 10
    meta.update(version=VERSION, variant=variant, route=route, suffix_sha256=suffix_hash,
                local_room=room(history, local_tokens), calibration_ratio=ratio, budget_fraction=percent/100,
                new_summary_dispatch=None)
    # Only the old 10% planning floor is recomputed. The R3 receipt and material checks stand.
    if result["kind"] != "planned" and result["reason"] != "summary-and-protected-floor":
        return result
    budget = percent * window // 100 - 128 - meta["summary_estimate"]
    meta["retention_budget"] = budget
    used = meta["protected_floor"]
    if used > budget:
        return result
    groups = units(history, [math.ceil(t * max(1, ratio)) for t in local_tokens], pairs, protected)
    retained = [i for group in groups if group.protected for i in group.indices]
    for group in rank(groups, history, source["text"], variant):
        if used + group.tokens <= budget:
            used += group.tokens
            retained.extend(group.indices)
    meta.update(retained_estimate=used, total_planning_estimate=used + meta["summary_estimate"] + 128,
                omitted_original_message_count=len(history) - len(retained))
    return {"kind": "planned", "retained": sorted(retained), "summary": source["text"], "metadata": meta}
