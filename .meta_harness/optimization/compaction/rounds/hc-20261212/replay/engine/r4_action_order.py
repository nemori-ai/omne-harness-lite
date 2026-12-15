"""Draft R4 changes only original-message retention order under frozen R3 rules."""
from __future__ import annotations

import math
import r3_hybrid
from retention import units

VERSION = "r4-action-order-draft-v1"
ASSISTANT_TEXT_MIN_LOCAL_TOKENS = 32


def plan(system: list[dict], history: list[dict], tools: list[dict],
         local_tokens: list[int], h: int, window: int, pairs: list[list[int]], *,
         model: str, summary_record: dict | None = None, protected: tuple[int, ...] = ()) -> dict:
    original = r3_hybrid.plan(system, history, tools, local_tokens, h, window, pairs,
                              model=model, summary_record=summary_record,
                              variant="hybrid", mode="user_first", protected=protected)
    metadata = {**original["metadata"], "parent_version": original["metadata"]["version"],
                "version": VERSION, "ordering": "latest-user-then-recent-action-and-assistant-evidence",
                "assistant_text_min_local_tokens": ASSISTANT_TEXT_MIN_LOCAL_TOKENS}
    if original["kind"] != "planned":
        return {**original, "metadata": metadata}
    costs = [math.ceil(t * metadata["upward_scale"]) for t in local_tokens]
    grouped = units(history, costs, pairs, protected)
    user_units = [u for u in grouped if u.user]
    call_units = [u for u in grouped if any(history[i]["role"] == "tool" for i in u.indices)]
    assistant_units = [u for u in grouped if any(
        history[i]["role"] == "assistant" and not history[i].get("tool_calls")
        and isinstance(history[i].get("content"), str) and history[i]["content"].strip()
        and local_tokens[i] >= ASSISTANT_TEXT_MIN_LOCAL_TOKENS for i in u.indices)]
    latest = lambda values: max(values, key=lambda u: u.indices[-1]).key if values else None
    anchors = {"latest_user": latest(user_units), "latest_call_evidence": latest(call_units),
               "latest_assistant_text": latest(assistant_units)}
    recent_evidence = {anchors["latest_call_evidence"], anchors["latest_assistant_text"]} - {None}
    forced = [u for u in grouped if u.protected]
    selected = {u.key for u in forced}
    used = sum(u.tokens for u in forced)

    def rank(unit):
        tier = 3 if unit.key == anchors["latest_user"] else 2 if unit.key in recent_evidence else 1 if unit.user else 0
        return tier, unit.indices[-1]

    for unit in sorted((u for u in grouped if not u.protected), key=rank, reverse=True):
        if used + unit.tokens <= metadata["retention_budget"]:
            used += unit.tokens
            selected.add(unit.key)
    retained = sorted(i for u in grouped if u.key in selected for i in u.indices)
    metadata.update(retained_estimate=used,
                    total_planning_estimate=used + metadata["summary_estimate"] + metadata["boundary_reserve"],
                    omitted_original_message_count=len(history) - len(retained),
                    anchors=anchors, anchors_retained={name: key in selected if key is not None else None for name, key in anchors.items()},
                    changed_from_R3=retained != original["retained"])
    return {"kind": "planned", "retained": retained, "summary": original["summary"], "metadata": metadata}
