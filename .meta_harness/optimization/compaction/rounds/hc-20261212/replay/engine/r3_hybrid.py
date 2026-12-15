"""Offline R3 candidate. No dispatch, answer usage, scoring, or fallback policy."""
from __future__ import annotations

import hashlib
import json
import math
from retention import SUMMARY, units

VERSION = "r3-original-summary-draft-v1"
FRACTION = .10
RESERVE = 128


def prefix_digest(system: list[dict], history: list[dict], tools: list[dict]) -> str:
    raw = json.dumps({"system": system, "history": history, "tools": tools},
                     sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(raw.encode()).hexdigest()


def plan(system: list[dict], history: list[dict], tools: list[dict],
         local_tokens: list[int], h: int, window: int, pairs: list[list[int]], *,
         model: str, summary_record: dict | None = None, variant: str = "hybrid",
         mode: str = "user_first", protected: tuple[int, ...] = ()) -> dict:
    if variant not in ("hybrid", "raw") or mode not in ("user_first", "tail"):
        raise ValueError("unknown R3 variant or retention order")
    if (type(h) is not int or h <= 0 or type(window) is not int or window <= 0
            or len(local_tokens) != len(history)
            or any(type(t) is not int or t <= 0 for t in local_tokens)):
        raise ValueError("positive trigger-time geometry and local token counts required")
    metadata = {"version": VERSION, "variant": variant, "mode": mode,
                "budget_fraction": FRACTION, "boundary_reserve": RESERVE,
                "prefix_sha256": prefix_digest(system, history, tools),
                "model": model, "actual_15_percent": "unmeasured",
                "measurement": "per-message-local-proxy-upward-calibrated",
                "summary_logical_usd": 0 if variant == "raw" else None,
                "summary_logical_seconds": 0 if variant == "raw" else None,
                "new_summary_dispatch": False, "fallback": "none"}

    def failed(reason: str) -> dict:
        return {"kind": "cannot-fit" if reason.endswith("floor") else "failure", "reason": reason, "retained": [],
                "summary": None, "metadata": metadata}

    scale = max(1, h / sum(local_tokens))
    costs = [math.ceil(t * scale) for t in local_tokens]
    metadata["upward_scale"] = scale
    text, summary_cost = SUMMARY, 0
    if variant == "hybrid":
        if not isinstance(summary_record, dict):
            return failed("summary-unavailable")
        allowed = {"model", "prefix_sha256", "text", "local_tokens", "attempt_shapes",
                   "request_hashes", "response_hashes", "logical_usd", "logical_seconds", "completed"}
        if set(summary_record) - allowed:
            raise ValueError("unsupported summary receipt fields")
        metadata["summary_logical_usd"] = summary_record.get("logical_usd")
        metadata["summary_logical_seconds"] = summary_record.get("logical_seconds")
        if summary_record.get("model") != model or summary_record.get("prefix_sha256") != metadata["prefix_sha256"]:
            return failed("summary-source-mismatch")
        shapes = summary_record.get("attempt_shapes")
        if not isinstance(shapes, list) or not shapes or any(shape != "original" for shape in shapes):
            return failed("unsupported-summary-material-shape")
        text = summary_record.get("text")
        if summary_record.get("completed") is not True or not isinstance(text, str) or not text.strip():
            return failed("summary-unavailable")
        count = summary_record.get("local_tokens")
        if type(count) is not int or count <= 0:
            return failed("summary-measurement-unavailable")
        for key in ("request_hashes", "response_hashes"):
            hashes = summary_record.get(key)
            if not isinstance(hashes, list) or not hashes or any(not isinstance(value, str) or len(value) != 64 for value in hashes):
                return failed("summary-provenance-unavailable")
            metadata[key] = list(hashes)
        for key in ("logical_usd", "logical_seconds"):
            amount = summary_record.get(key)
            if amount is not None and (isinstance(amount, bool) or not isinstance(amount, (int, float)) or not math.isfinite(amount) or amount < 0):
                return failed("summary-resource-receipt-invalid")
        summary_cost = math.ceil(count * scale)
        metadata.update(summary_sha256=hashlib.sha256(text.encode()).hexdigest(),
                        summary_input_scope="entire-original-prefix", summary_estimate=summary_cost,
                        summary_never_saw_omitted_indices=[], summary_material_trimmed=False)
    groups = units(history, costs, pairs, protected)
    budget = math.floor(FRACTION * window) - RESERVE - summary_cost
    forced = [unit for unit in groups if unit.protected]
    used = sum(unit.tokens for unit in forced)
    metadata.update(retention_budget=budget, protected_floor=used)
    if used > budget:
        return failed("summary-and-protected-floor" if variant == "hybrid" else "protected-floor")
    selected = {unit.key for unit in forced}
    ranked = sorted((unit for unit in groups if not unit.protected),
                    key=lambda unit: (unit.user if mode == "user_first" else False, unit.indices[-1]), reverse=True)
    for unit in ranked:
        if used + unit.tokens <= budget:
            used += unit.tokens
            selected.add(unit.key)
    retained = sorted(i for unit in groups if unit.key in selected for i in unit.indices)
    metadata.update(retained_estimate=used, total_planning_estimate=used + summary_cost + RESERVE,
                    omitted_original_message_count=len(history) - len(retained))
    return {"kind": "planned", "retained": retained, "summary": text, "metadata": metadata}
