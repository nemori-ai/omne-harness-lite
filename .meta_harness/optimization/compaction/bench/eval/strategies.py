from __future__ import annotations

import gzip
import json
import re
import sys
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Protocol

sys.path.insert(0, str(Path(__file__).resolve().parent))
import orclient  # noqa: E402
from profiles import TESTED_MODELS, ModelContextProfile, ProductBridge  # noqa: E402

TriggerMode = Literal["natural", "forced-at-end", "natural-or-end", "natural-then-end"]

_ENCODING = None


def count_o200k(text: str) -> int:
    global _ENCODING
    if _ENCODING is None:
        try:
            import tiktoken  # type: ignore

            _ENCODING = tiktoken.get_encoding("o200k_base")
        except ImportError as exc:
            raise RuntimeError(
                "tiktoken is required for accurate o200k_base window budgeting; run via `uv run --no-project --with tiktoken python -I ...`"
            ) from exc
    return len(_ENCODING.encode(text or "", disallowed_special=()))


def message_tokens(msg: dict) -> int:
    content = msg.get("content") or ""
    if isinstance(content, list):
        content = "\n".join(p.get("text", "") for p in content if isinstance(p, dict))
    calls_txt = ""
    for c in msg.get("tool_calls") or []:
        fn = c.get("function") or c
        calls_txt += f"\n{fn.get('name', '')}({fn.get('arguments', '')})"
    return max(1, count_o200k(str(content) + calls_txt) + 4)


def task_to_sandbox_entries(task: dict) -> tuple[list[dict], list[dict], list[tuple[str, str]], str]:
    msgs = task["messages"]
    if msgs and msgs[0]["role"] == "system":
        system, history = [msgs[0]], msgs[1:]
    else:
        system, history = [], msgs

    breaks_raw = task.get("session_breaks")
    breaks: list[dict] = []
    if isinstance(breaks_raw, str) and breaks_raw not in ("", "null"):
        try:
            parsed = json.loads(breaks_raw)
            if isinstance(parsed, list):
                breaks = [b for b in parsed if isinstance(b, dict)]
        except json.JSONDecodeError:
            breaks = []
    elif isinstance(breaks_raw, list):
        breaks = [b for b in breaks_raw if isinstance(b, dict)]

    base_sid = "ses_" + "".join(ch if ch.isalnum() else "_" for ch in task["id"])[-28:]
    break_map = {int(b.get("at", 0)): (idx + 1, str(b.get("date") or "")) for idx, b in enumerate(breaks)}

    entries: list[dict] = []
    where_call: dict[str, str] = {}
    pairs: list[tuple[str, str]] = []
    cur_sid = base_sid
    for i, m in enumerate(history):
        if i in break_map and len(breaks) > 1:
            part_no, _ = break_map[i]
            cur_sid = f"{base_sid}_s{part_no}"
        pos = f"e{i}"
        role = m["role"] if m["role"] in ("user", "assistant", "tool", "system_reminder") else "user"
        content = m.get("content") or ""
        if isinstance(content, list):
            content = "\n".join(p.get("text", "") for p in content if isinstance(p, dict))
        calls = []
        for c in m.get("tool_calls") or []:
            fn = c.get("function") or c
            cid = str(c.get("id") or "")
            calls.append({"id": cid, "name": str(fn.get("name") or "tool"), "arguments": str(fn.get("arguments") or "{}")})
            if cid:
                where_call[cid] = pos
        res_cid = str(m.get("tool_call_id")) if role == "tool" and m.get("tool_call_id") else None
        if res_cid and res_cid in where_call:
            pairs.append((where_call[res_cid], pos))
        entries.append(
            {
                "position": pos,
                "session": cur_sid,
                "role": role,
                "text": str(content),
                "calls": calls,
                "resultCallId": res_cid,
                "tokens": message_tokens(m),
                "wireMessage": m,
            }
        )
    active_sid = entries[-1]["session"] if entries else base_sid
    return system, entries, pairs, active_sid


def atomic_unit_ends(entries: list[dict], pairs: list[tuple[str, str]]) -> list[int]:
    pos_to_idx = {e["position"]: idx for idx, e in enumerate(entries)}
    max_partner = list(range(len(entries)))
    for call_pos, res_pos in pairs:
        ci, ri = pos_to_idx.get(call_pos), pos_to_idx.get(res_pos)
        if ci is not None and ri is not None:
            hi = max(ci, ri)
            lo = min(ci, ri)
            if hi > max_partner[lo]:
                max_partner[lo] = hi
    ends: list[int] = []
    reach = 0
    for idx in range(len(entries)):
        if max_partner[idx] > reach:
            reach = max_partner[idx]
        if idx >= reach:
            ends.append(idx)
    return ends


@dataclass(frozen=True)
class EpochContext:
    sandbox_id: str
    active_session_id: str
    epoch: int
    up_to_index: int
    model: str
    profile: ModelContextProfile
    fixed_frame_tokens: int
    system: list[dict]
    tools: list[dict]
    all_entries: list[dict]
    by_pos: dict[str, dict]
    pairs: list[tuple[str, str]]
    bridge: ProductBridge


@dataclass(frozen=True)
class ValidatedPlan:
    kind: str
    base_kind: str
    cover_to: str
    retained: tuple[str, ...]
    summarized_positions: tuple[str, ...]
    active_tokens: int
    retained_tokens: int
    original_summary_fits: bool
    room_under_guard: int
    room_in_window: int
    reason: str | None = None


@dataclass(frozen=True)
class SummaryDraft:
    text: str | None
    summary_tokens: int
    attempts: tuple[dict, ...]
    outcome: str


class CompactionStrategy(Protocol):
    name: str

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan: ...

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft: ...


def _to_validated(raw: dict) -> ValidatedPlan:
    if raw["kind"] != "planned":
        return ValidatedPlan(
            kind=raw["kind"],
            base_kind="unknown",
            cover_to="",
            retained=(),
            summarized_positions=(),
            active_tokens=0,
            retained_tokens=0,
            original_summary_fits=False,
            room_under_guard=0,
            room_in_window=0,
            reason=raw.get("reason") or raw.get("diagnostic"),
        )
    return ValidatedPlan(
        kind="planned",
        base_kind=raw["baseKind"],
        cover_to=raw["coverTo"],
        retained=tuple(raw["retained"]),
        summarized_positions=tuple(raw["summarizedPositions"]),
        active_tokens=int(raw["activeTokens"]),
        retained_tokens=int(raw["retainedTokens"]),
        original_summary_fits=bool(raw["originalSummaryFits"]),
        room_under_guard=int(raw["roomForSummaryUnderGuard"]),
        room_in_window=int(raw["roomForSummaryInWindow"]),
    )


def _wire_body(model: str, system: list[dict], messages: list[dict], tools: list[dict], tool_choice: str | None, max_tokens: int) -> dict:
    fam = model.split("/")[0]
    if fam == "google":
        fixed_msgs = []
        for m in messages:
            if m.get("tool_calls"):
                tcs = []
                for c in m["tool_calls"]:
                    fn = c.get("function") or {}
                    try:
                        ok = isinstance(json.loads(fn.get("arguments", "{}")), dict)
                    except (json.JSONDecodeError, TypeError):
                        ok = False
                    tcs.append(c if ok else {**c, "function": {**fn, "arguments": json.dumps({"raw": fn.get("arguments", "")})}})
                m = {**m, "tool_calls": tcs}
            fixed_msgs.append(m)
        messages = fixed_msgs
    full = system + messages
    if fam == "anthropic" and len(messages) >= 2:
        full = orclient.anthropic_cache(full, len(full) - 2)
    effort = "high" if (model in TESTED_MODELS or fam == "google") else "low"
    out: dict = {"model": model, "messages": full, "max_tokens": max_tokens, "reasoning": {"effort": effort}}
    if tools:
        out["tools"] = tools
        if tool_choice is not None:
            out["tool_choice"] = tool_choice
    return out


def run_product_summary_call(
    ctx: EpochContext,
    plan: ValidatedPlan,
    instruction_text: str,
    runs_dir: Path | None,
    replica: str,
    extra_footer: str = "",
) -> SummaryDraft:
    if runs_dir is None:
        stub = f"[Stage-0 dry-run summary covering {len(plan.summarized_positions)} entries up to {plan.cover_to}]"
        if extra_footer:
            stub = f"{stub}\n\n{extra_footer}"
        return SummaryDraft(text=stub, summary_tokens=count_o200k(stub), attempts=(), outcome="stage0-dry-run")

    max_attempts = int(ctx.bridge.default_configuration.get("summaryAttempts", 3))
    max_tool_bytes = int(ctx.bridge.default_configuration.get("maxToolTextBytes", 65536))
    do_trim = bool(ctx.bridge.default_configuration.get("trimToolText", True))
    use_material = not plan.original_summary_fits
    instruction = {"role": "user", "content": instruction_text}

    budget_view = ctx.bridge.check_budget(ctx.sandbox_id, ctx.fixed_frame_tokens, ctx.up_to_index)
    active_wire = [ctx.by_pos[pos]["wireMessage"] for pos in budget_view["activePositions"] if pos in ctx.by_pos]
    attempts = []
    material_cap_ratio = 0.80
    for attempt in range(1, max_attempts + 1):
        if not use_material:
            body = _wire_body(ctx.model, ctx.system, active_wire + [instruction], ctx.tools, None, 16_000)
            shape = "original"
        else:
            mat_cap = int(ctx.profile.max_single_call_input(16_000) * material_cap_ratio) - count_o200k(instruction_text) - 512
            raw_items: list[tuple[int, str, int, str]] = []
            for idx_p, pos in enumerate(plan.summarized_positions):
                e = ctx.by_pos.get(pos)
                if not e:
                    continue
                txt = e["text"]
                if do_trim and e["role"] == "tool" and len(txt.encode("utf-8")) > max_tool_bytes:
                    txt = txt.encode("utf-8")[:max_tool_bytes].decode("utf-8", errors="ignore") + "\n...[trimmed at 64KiB]"
                call_part = ""
                if e.get("calls"):
                    call_part = " " + " ".join(f"{c['name']}({c['arguments'][:1200]})" for c in e["calls"])
                rendered = f"[{e['position']} {e['role']}]{call_part} {txt}"
                est_tok = e["tokens"] + 16 if not (do_trim and e["role"] == "tool" and len(e["text"].encode("utf-8")) > max_tool_bytes) else count_o200k(rendered)
                raw_items.append((idx_p, e["role"], est_tok, rendered))
            total_mat_tok = sum(x[2] for x in raw_items)
            if total_mat_tok <= mat_cap:
                mat_lines = [x[3] for x in raw_items]
            else:
                kept_indices: set[int] = set()
                used_mat = 0
                n_raw = len(raw_items)
                head_cut = max(4, n_raw // 12)
                tail_cut = max(8, n_raw // 6)
                priority_order = (
                    [i for i, (_, r, _, _) in enumerate(raw_items) if r in ("compaction", "user")]
                    + list(range(max(0, n_raw - tail_cut), n_raw))
                    + list(range(0, min(n_raw, head_cut)))
                )
                seen_p: set[int] = set()
                for i in priority_order:
                    if i in seen_p:
                        continue
                    seen_p.add(i)
                    t_est = raw_items[i][2]
                    if used_mat + t_est <= int(mat_cap * 0.72):
                        kept_indices.add(i)
                        used_mat += t_est
                rem = [i for i in range(n_raw) if i not in kept_indices]
                if rem and used_mat < mat_cap:
                    avg_t = max(32, sum(raw_items[i][2] for i in rem) // len(rem))
                    slots = max(1, (mat_cap - used_mat) // avg_t)
                    stride = max(1, len(rem) // slots)
                    for i in rem[::stride]:
                        t_est = raw_items[i][2]
                        if used_mat + t_est <= mat_cap:
                            kept_indices.add(i)
                            used_mat += t_est
                mat_lines = []
                skipped_run = 0
                for i, (_idx_p, _r, _t, rendered) in enumerate(raw_items):
                    if i in kept_indices:
                        if skipped_run > 0:
                            mat_lines.append(f"... [{skipped_run} intermediate entries omitted to fit summary input ceiling; searchable via Sessions] ...")
                            skipped_run = 0
                        mat_lines.append(rendered)
                    else:
                        skipped_run += 1
                if skipped_run > 0:
                    mat_lines.append(f"... [{skipped_run} intermediate entries omitted to fit summary input ceiling; searchable via Sessions] ...")
            mat_msg = {"role": "user", "content": "\n\n".join(mat_lines) + "\n\n" + instruction_text}
            body = _wire_body(ctx.model, [], [mat_msg], [], None, 16_000)
            shape = "material"

        reply = orclient.call(runs_dir, "summary", body, f"{replica}#e{ctx.epoch}a{attempt}")
        info = {
            "shape": shape,
            "ok": False,
            "error": reply["error"],
            "finish": reply["finish"],
            "prompt": reply["usage"].get("prompt_tokens"),
            "completion": reply["usage"].get("completion_tokens"),
            "cached": (reply["usage"].get("prompt_tokens_details") or {}).get("cached_tokens"),
            "cost": reply.get("cost"),
            "elapsed": reply.get("elapsed"),
        }
        attempts.append(info)
        if reply["error"]:
            err_low = str(reply["error"]).lower()
            if any(k in err_low for k in ("context", "413", "too long", "maximum", "limit")):
                if not use_material:
                    info["outcome"] = "original-over-limit"
                    use_material = True
                    continue
                if material_cap_ratio > 0.50:
                    info["outcome"] = "material-over-limit-shrinking"
                    material_cap_ratio -= 0.18
                    continue
            return SummaryDraft(text=None, summary_tokens=0, attempts=tuple(attempts), outcome="error")
        if reply["tool_calls"] and not use_material:
            info["outcome"] = "tool-suggestions"
            use_material = True
            continue
        text_out = (reply["text"] or "").strip()
        if not text_out and reply["finish"] == "length":
            info["outcome"] = "reasoning-exhausted-max-tokens"
            instruction_text = instruction_text + "\n\nBe concise: keep the summary under 1,200 words so the output finishes cleanly."
            use_material = True
            continue
        if not text_out or reply["tool_calls"]:
            info["outcome"] = f"invalid-output:{reply['finish']}"
            return SummaryDraft(text=None, summary_tokens=0, attempts=tuple(attempts), outcome=info["outcome"])
        if extra_footer:
            text_out = f"{text_out}\n\n{extra_footer}"
        stok = count_o200k(text_out)
        if stok > max(2048, plan.room_in_window):
            info["outcome"] = "cannot-fit"
            continue
        info["ok"] = True
        return SummaryDraft(text=text_out, summary_tokens=stok, attempts=tuple(attempts), outcome="completed")
    return SummaryDraft(text=None, summary_tokens=0, attempts=tuple(attempts), outcome="exhausted")


class ShippedDefaultAnchorStrategy:
    name = "anchor"

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        return _to_validated(
            ctx.bridge.plan_epoch(
                ctx.sandbox_id,
                fixed_frame_tokens=ctx.fixed_frame_tokens,
                up_to_index=ctx.up_to_index,
            )
        )

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        return run_product_summary_call(ctx, plan, ctx.bridge.default_instruction, runs_dir, replica)


class GuardedTailAnchorStrategy:
    name = "anchor-10pct"

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        return _to_validated(
            ctx.bridge.plan_epoch(
                ctx.sandbox_id,
                fixed_frame_tokens=ctx.fixed_frame_tokens,
                up_to_index=ctx.up_to_index,
                retain_percent=10,
            )
        )

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        return run_product_summary_call(ctx, plan, ctx.bridge.default_instruction, runs_dir, replica)


class ToolEvictionPointerStrategy:
    name = "tool-evict-pointer"

    def __init__(self, retain_share: float = 0.105, max_pointer_lines: int = 80) -> None:
        self.retain_share = retain_share
        self.max_pointer_lines = max_pointer_lines

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        budget_view = ctx.bridge.check_budget(ctx.sandbox_id, ctx.fixed_frame_tokens, ctx.up_to_index)
        active_pos = list(budget_view["activePositions"])
        if len(active_pos) <= 2:
            return _to_validated(
                ctx.bridge.plan_epoch(ctx.sandbox_id, fixed_frame_tokens=ctx.fixed_frame_tokens, up_to_index=ctx.up_to_index)
            )
        pos_set = set(active_pos)
        parent = {p: p for p in active_pos}

        def find(x: str) -> str:
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        for c, r in ctx.pairs:
            if c in pos_set and r in pos_set:
                parent[find(r)] = find(c)
        units: dict[str, list[str]] = {}
        for p in active_pos:
            units.setdefault(find(p), []).append(p)
        ordered_units = list(units.values())

        target_budget = int(ctx.profile.window_tokens * self.retain_share)
        kept_units: set[int] = set()
        used = 0

        def unit_tokens(u: list[str]) -> int:
            return sum(ctx.by_pos[p]["tokens"] if p in ctx.by_pos else 1200 for p in u)

        def is_user_only(u: list[str]) -> bool:
            return len(u) == 1 and u[0] in ctx.by_pos and ctx.by_pos[u[0]]["role"] == "user"

        tail_cap = int(target_budget * 0.55)
        for idx in range(len(ordered_units) - 1, -1, -1):
            ut = unit_tokens(ordered_units[idx])
            if used + ut <= tail_cap:
                kept_units.add(idx)
                used += ut
            elif ut < 16_000 and not kept_units:
                kept_units.add(idx)
                used += ut
            else:
                break

        for idx in [0] + list(range(len(ordered_units) - 1, 0, -1)):
            if idx in kept_units:
                continue
            u = ordered_units[idx]
            if is_user_only(u):
                ut = unit_tokens(u)
                if used + ut <= target_budget:
                    kept_units.add(idx)
                    used += ut

        if len(kept_units) == len(ordered_units) and ordered_units:
            kept_units.discard(0)

        pos_rank = {p: i for i, p in enumerate(active_pos)}
        chosen = sorted(
            [p for idx, u in enumerate(ordered_units) if idx in kept_units for p in u],
            key=lambda p: pos_rank[p],
        )
        return _to_validated(
            ctx.bridge.plan_epoch(
                ctx.sandbox_id,
                fixed_frame_tokens=ctx.fixed_frame_tokens,
                up_to_index=ctx.up_to_index,
                custom_retained=chosen,
                custom_cover_to=active_pos[-1],
            )
        )

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        pointer_lines = [
            f"Full pre-compaction log remains searchable and readable via the `Sessions` tool "
            f"(active session=`{ctx.active_session_id}`; use `Sessions` with "
            f"`{{\"command\":\"search\",\"params\":{{\"text\":\"...\"}}}}` or "
            f"`{{\"command\":\"read\",\"params\":{{\"session\":\"{ctx.active_session_id}\",\"after\":\"<pos>\"}}}}`).",
            "Evicted high-volume entries (position | session | kind | chars | preview):",
        ]
        evicted_items = []
        for pos in plan.summarized_positions:
            e = ctx.by_pos.get(pos)
            if not e:
                continue
            evicted_items.append((len(e["text"]), pos, e))
        evicted_items.sort(key=lambda x: (-x[0], int(x[1][1:]) if x[1][1:].isdigit() else 0))
        top_evicted = sorted(evicted_items[: self.max_pointer_lines], key=lambda x: int(x[1][1:]) if x[1][1:].isdigit() else 0)
        for char_len, pos, e in top_evicted:
            head = " ".join(e["text"].split())[:110]
            tool_tag = e["calls"][0]["name"] if e.get("calls") else e["role"]
            pointer_lines.append(f"- {pos} | {e['session']} | {tool_tag} | {char_len}c | {head}")
        footer = "\n".join(pointer_lines)
        inst = (
            "Summarize the omitted conversation history for seamless continuation in the same session. "
            "Preserve: (1) original user goals and active constraints/exceptions/revisions with exact scope, "
            "(2) concrete artifacts, file paths, identifiers, numbers, and decisions with reasons, "
            "(3) exact work progress (completed, ruled out, failed, remaining). Do not invent facts."
        )
        return run_product_summary_call(ctx, plan, inst, runs_dir, replica, extra_footer=footer)


class PureObservationMaskingStrategy:
    name = "obs-mask-pointer"

    def __init__(self, retain_share: float = 0.125) -> None:
        self._delegate = ToolEvictionPointerStrategy(retain_share=retain_share, max_pointer_lines=120)

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        return self._delegate.plan_epoch(ctx)

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        lines = [
            f"[Mechanical observation compaction — 0 LLM summary calls. Active session=`{ctx.active_session_id}`.]",
            f"Use `Sessions` (`search` or `read` with `session=\"{ctx.active_session_id}\"` and `after=\"<prev_pos>\"`) to inspect any omitted entry verbatim.",
            "Omitted entries index:",
        ]
        step = max(1, len(plan.summarized_positions) // 140)
        for pos in plan.summarized_positions[::step]:
            e = ctx.by_pos.get(pos)
            if not e:
                continue
            head = " ".join(e["text"].split())[:120]
            lines.append(f"- {pos} ({e['session']}, {e['role']}, {len(e['text'])}c): {head}")
        body = "\n".join(lines)
        return SummaryDraft(text=body, summary_tokens=count_o200k(body), attempts=(), outcome="completed")


STRATEGIES: dict[str, CompactionStrategy] = {
    "anchor": ShippedDefaultAnchorStrategy(),
    "anchor-10pct": GuardedTailAnchorStrategy(),
    "tool-evict-pointer": ToolEvictionPointerStrategy(),
    "obs-mask-pointer": PureObservationMaskingStrategy(),
}


@dataclass(frozen=True)
class ReplayOutcome:
    sandbox_id: str
    active_session_id: str
    model: str
    strategy: str
    trigger_mode: TriggerMode
    total_history_tokens: int
    fixed_frame_tokens: int
    epochs_compacted: int
    epoch_receipts: tuple[dict, ...]
    final_active_positions: tuple[str, ...]
    final_wire_messages: tuple[dict, ...]
    final_active_tokens: int
    guard_ratio: float
    under_research_guard: bool
    compaction_cost_usd: float
    compaction_elapsed_s: float
    failed_reason: str | None = None


def replay_task_compaction(
    *,
    bridge: ProductBridge,
    task: dict,
    model: str,
    strategy: CompactionStrategy,
    trigger_mode: TriggerMode = "natural-or-end",
    runs_dir: Path | None = None,
    replica: str = "r0",
    keep_sandbox_open: bool = False,
    precomputed: tuple[list[dict], list[dict], list[tuple[str, str]], str] | None = None,
    checkpoint_epochs: tuple[int, ...] = (),
    on_checkpoint: object = None,
) -> ReplayOutcome:
    profile = bridge.profile_for(model)
    system, entries, pairs, initial_sid = precomputed if precomputed is not None else task_to_sandbox_entries(task)
    active_sid = initial_sid
    sandbox_id = f"sb_{uuid.uuid4().hex[:12]}"
    fixed_tokens = sum(message_tokens(m) for m in system) + count_o200k(json.dumps(task.get("tools") or [])) + 350
    total_h = sum(e["tokens"] for e in entries)
    by_pos: dict[str, dict] = {e["position"]: dict(e) for e in entries}
    pos_to_idx: dict[str, int] = {e["position"]: idx for idx, e in enumerate(entries)}
    is_adaptive_handoff = bool(getattr(strategy, "adaptive_session_handoff", False))
    state_mu = float(getattr(strategy, "state_folding_mu", 0.0))
    handoff_eps = float(getattr(strategy, "handoff_epsilon", 0.05))
    symbol_re = re.compile(r"[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-/]+\.[A-Za-z0-9]+")

    bridge.open_sandbox(
        sandbox_id=sandbox_id,
        session_id=active_sid,
        title=task.get("id"),
        model=model,
        entries=[
            {
                **{k: v for k, v in e.items() if k != "wireMessage"},
                "text": e["text"] if (keep_sandbox_open or runs_dir is not None) else e["text"][:160],
                "calls": (
                    e["calls"]
                    if (keep_sandbox_open or runs_dir is not None)
                    else [{"id": c["id"], "name": c["name"], "arguments": "{}"} for c in e["calls"]]
                ),
            }
            for e in entries
        ],
        pairs=pairs,
        skip_search_index=not keep_sandbox_open,
    )

    try:
        from entropy_theory import evaluate_online_handoff_sensor

        unit_ends = atomic_unit_ends(entries, pairs)
        receipts: list[dict] = []
        compaction_shifts = 0
        failed_reason: str | None = None
        local_epoch = 0
        last_scanned_raw = 0
        inv_idx_hot_toks = 0.0
        mutable_hot_toks = 0.0
        symbol_epoch_df: dict[str, int] = {}
        origin_chain: list[str] = [active_sid]
        handoff_gen = 0

        def run_one_compaction(raw_up_to: int) -> bool:
            nonlocal active_sid, compaction_shifts, failed_reason, local_epoch, last_scanned_raw
            nonlocal inv_idx_hot_toks, mutable_hot_toks, handoff_gen
            shifted_up_to = raw_up_to + compaction_shifts
            local_epoch += 1
            ctx = EpochContext(
                sandbox_id=sandbox_id,
                active_session_id=active_sid,
                epoch=len(receipts) + 1,
                up_to_index=shifted_up_to,
                model=model,
                profile=profile,
                fixed_frame_tokens=fixed_tokens,
                system=system,
                tools=task.get("tools") or [],
                all_entries=entries,
                by_pos=by_pos,
                pairs=pairs,
                bridge=bridge,
            )

            epoch_user_toks = 0
            epoch_mut_toks = 0
            epoch_syms: set[str] = set()
            milestone_kw = (
                "root cause", "decided", "fixed", "merged", "rejected", "refused",
                "failed", "passed", "concluded", "根因", "结论", "决定", "采纳",
                "放弃", "回滚", "通过", "失败", "上限", "红线",
            )
            for scan_i in range(last_scanned_raw, min(len(entries), raw_up_to + 1)):
                se = entries[scan_i]
                txt_s = (se.get("text") or "").strip()
                if se["role"] == "user":
                    if txt_s and not txt_s.startswith(("<task-notification>", "<command-message>loop", "[SYSTEM NOTIFICATION")):
                        epoch_user_toks += min(450, int(se["tokens"]))
                elif se["role"] == "assistant" and txt_s:
                    low_s = txt_s[:1600].lower()
                    is_milestone = (not se.get("calls")) or any(k in low_s for k in milestone_kw)
                    if is_milestone:
                        epoch_mut_toks += min(180, int(se["tokens"]))
                for sym in symbol_re.findall(txt_s[:2000]):
                    epoch_syms.add(sym)
            for sym in epoch_syms:
                symbol_epoch_df[sym] = symbol_epoch_df.get(sym, 0) + 1
            last_scanned_raw = raw_up_to + 1

            epoch_user_capped = min(2_600.0, float(epoch_user_toks))
            epoch_mut_capped = min(13_500.0, float(epoch_mut_toks) * 2.15)
            idx_step_toks = 2_400.0 if profile.window_tokens >= 800_000 else 1_450.0
            inv_idx_hot_toks += epoch_user_capped + idx_step_toks
            mutable_hot_toks = mutable_hot_toks * (1.0 - state_mu) + epoch_mut_capped

            if is_adaptive_handoff and local_epoch >= 3:
                bview = bridge.check_budget(sandbox_id, fixed_tokens, shifted_up_to)
                retain_sh = 0.088 if state_mu >= 0.5 else 0.078
                est_ret = int(profile.window_tokens * retain_sh)
                hot_cap = max(1, int(profile.window_tokens * 0.138) - est_ret)
                req_hot = int(inv_idx_hot_toks + mutable_hot_toks)
                evicted_hp = max(0, int(inv_idx_hot_toks) - hot_cap)
                max_dup = max(symbol_epoch_df.values(), default=1)
                col_cap = max_dup if state_mu < 0.5 else max(1, int(round(max_dup * 0.25)))
                sensor = evaluate_online_handoff_sensor(
                    epoch=local_epoch,
                    required_hot_tokens=req_hot,
                    hot_capacity_tokens=hot_cap,
                    evicted_high_priority_tokens=evicted_hp,
                    total_high_priority_tokens=max(1, int(inv_idx_hot_toks)),
                    duplicate_symbol_versions_max=col_cap,
                    recent_failed_or_empty_lookups=0,
                    recent_total_lookups=0,
                    epsilon=handoff_eps,
                )
                if sensor.verdict == "handoff-advised":
                    handoff_gen += 1
                    next_sid = f"{initial_sid}_h{handoff_gen}"
                    baton_txt, baton_toks = strategy.build_handoff_baton(  # type: ignore[attr-defined]
                        ctx,
                        tuple(bview["activePositions"]),
                        next_sid,
                        tuple(origin_chain),
                        f"{sensor.dominant_reason}(D={sensor.estimated_distortion:.3f},k_local={local_epoch})",
                    )
                    committed_ho = bridge.commit_session_handoff(
                        sandbox_id,
                        baton_text=baton_txt,
                        baton_tokens=baton_toks,
                        up_to_index=shifted_up_to,
                        new_session_id=next_sid,
                    )
                    if not committed_ho.get("ok"):
                        failed_reason = f"handoff-rejected:{committed_ho}"
                        return False
                    b_pos = committed_ho["batonPosition"]
                    prev_sid = active_sid
                    active_sid = committed_ho["activeSessionId"]
                    origin_chain.append(active_sid)
                    by_pos[b_pos] = {
                        "position": b_pos,
                        "session": active_sid,
                        "role": "user",
                        "text": baton_txt,
                        "calls": [],
                        "resultCallId": None,
                        "tokens": baton_toks,
                        "wireMessage": {"role": "user", "content": baton_txt},
                    }
                    for fut_i in range(raw_up_to + 1, len(entries)):
                        fpos = entries[fut_i]["position"]
                        if fpos in by_pos and by_pos[fpos]["session"] == prev_sid:
                            by_pos[fpos]["session"] = active_sid
                    compaction_shifts += 1
                    local_epoch = 0
                    inv_idx_hot_toks = min(9_000.0, float(baton_toks) * 0.35)
                    mutable_hot_toks = min(6_000.0, float(baton_toks) * 0.25)
                    symbol_epoch_df.clear()
                    receipts.append(
                        {
                            "epoch": ctx.epoch,
                            "outcome": "session-handoff",
                            "base_kind": "handoff",
                            "cover_to": entries[raw_up_to]["position"],
                            "retained_count": 0,
                            "summarized_count": len(bview["activePositions"]),
                            "retained_tokens": 0,
                            "summary_tokens": baton_toks,
                            "original_summary_fits": True,
                            "post_active_tokens": committed_ho["activeTokens"],
                            "under_research_guard": committed_ho["underResearchGuard"],
                            "attempts": [],
                            "baton_position": b_pos,
                            "previous_session_id": prev_sid,
                            "active_session_id": active_sid,
                            "sensor_distortion": sensor.estimated_distortion,
                            "sensor_reason": sensor.dominant_reason,
                        }
                    )
                    if callable(on_checkpoint) and ctx.epoch in checkpoint_epochs:
                        ck_view = bridge.check_budget(sandbox_id, fixed_tokens, raw_up_to + compaction_shifts)
                        ck_pos = tuple(ck_view["activePositions"])
                        ck_wire = tuple(by_pos[p]["wireMessage"] for p in ck_pos if p in by_pos)
                        on_checkpoint(ctx.epoch, raw_up_to, ck_pos, ck_wire, dict(receipts[-1]))
                    return True

            plan = strategy.plan_epoch(ctx)
            if plan.kind != "planned":
                failed_reason = f"plan-{plan.kind}:{plan.reason}"
                receipts.append({"epoch": ctx.epoch, "outcome": plan.kind, "reason": plan.reason})
                return False
            draft = strategy.build_summary(ctx, plan, runs_dir, replica)
            if draft.text is None:
                failed_reason = f"summary-{draft.outcome}"
                receipts.append({"epoch": ctx.epoch, "outcome": draft.outcome, "attempts": list(draft.attempts)})
                return False
            committed = bridge.commit_compaction(
                sandbox_id,
                cover_to=plan.cover_to,
                retained=list(plan.retained),
                summary_text=draft.text,
                summary_tokens=draft.summary_tokens,
                up_to_index=shifted_up_to,
            )
            if not committed.get("ok"):
                failed_reason = f"commit-rejected:{committed.get('rejected')}"
                receipts.append({"epoch": ctx.epoch, "outcome": "rejected", "reason": committed.get("rejected")})
                return False
            comp_pos = committed["compactionPosition"]
            by_pos[comp_pos] = {
                "position": comp_pos,
                "session": active_sid,
                "role": "compaction",
                "text": draft.text,
                "calls": [],
                "resultCallId": None,
                "tokens": draft.summary_tokens,
                "wireMessage": {"role": "user", "content": draft.text},
            }
            compaction_shifts += 1
            receipts.append(
                {
                    "epoch": ctx.epoch,
                    "outcome": draft.outcome,
                    "base_kind": plan.base_kind,
                    "cover_to": plan.cover_to,
                    "retained_count": len(plan.retained),
                    "summarized_count": len(plan.summarized_positions),
                    "retained_tokens": plan.retained_tokens,
                    "summary_tokens": draft.summary_tokens,
                    "original_summary_fits": plan.original_summary_fits,
                    "post_active_tokens": committed["activeTokens"],
                    "under_research_guard": committed["underResearchGuard"],
                    "attempts": list(draft.attempts),
                    "compaction_position": comp_pos,
                }
            )
            if callable(on_checkpoint) and ctx.epoch in checkpoint_epochs:
                ck_view = bridge.check_budget(sandbox_id, fixed_tokens, raw_up_to + compaction_shifts)
                ck_pos = tuple(ck_view["activePositions"])
                ck_wire = tuple(by_pos[p]["wireMessage"] for p in ck_pos if p in by_pos)
                on_checkpoint(ctx.epoch, raw_up_to, ck_pos, ck_wire, dict(receipts[-1]))
            return True

        if trigger_mode in ("natural", "natural-or-end", "natural-then-end"):
            safe_trigger = min(profile.effective_trigger_tokens, int(profile.max_single_call_input(32_000) * 0.86))
            running_tokens = fixed_tokens
            last_compacted_at = -1
            ptr = 0
            while ptr < len(unit_ends):
                u_end = unit_ends[ptr]
                seg_start = 0 if ptr == 0 else unit_ends[ptr - 1] + 1
                running_tokens += sum(entries[k]["tokens"] for k in range(seg_start, u_end + 1))
                if running_tokens > safe_trigger and u_end > last_compacted_at and u_end >= 1:
                    check = bridge.check_budget(sandbox_id, fixed_tokens, u_end + compaction_shifts)
                    if check["needsCompaction"] or (fixed_tokens + int(check["activeTokens"]) > safe_trigger):
                        if not run_one_compaction(u_end):
                            break
                        after_check = bridge.check_budget(sandbox_id, fixed_tokens, u_end + compaction_shifts)
                        running_tokens = fixed_tokens + int(after_check["activeTokens"])
                        last_compacted_at = u_end
                ptr += 1

        if failed_reason is None and len(entries) >= 2:
            if (
                trigger_mode == "forced-at-end"
                or (trigger_mode == "natural-or-end" and len(receipts) == 0)
                or (
                    trigger_mode == "natural-then-end"
                    and (
                        len(receipts) == 0
                        or int(bridge.check_budget(sandbox_id, fixed_tokens)["activeTokens"]) >= profile.research_guard_tokens
                    )
                )
            ):
                run_one_compaction(len(entries) - 1)

        final_budget = bridge.check_budget(sandbox_id, fixed_tokens)
        active_positions = tuple(final_budget["activePositions"])
        wire_msgs = tuple(by_pos[pos]["wireMessage"] for pos in active_positions if pos in by_pos)
        active_toks = int(final_budget["activeTokens"])
        cost_usd = sum(
            float(a.get("cost") or 0.0) for r in receipts for a in (r.get("attempts") or [])
        )
        elapsed_s = sum(
            float(a.get("elapsed") or 0.0) for r in receipts for a in (r.get("attempts") or [])
        )
        return ReplayOutcome(
            sandbox_id=sandbox_id,
            active_session_id=active_sid,
            model=model,
            strategy=strategy.name,
            trigger_mode=trigger_mode,
            total_history_tokens=total_h,
            fixed_frame_tokens=fixed_tokens,
            epochs_compacted=len([r for r in receipts if r.get("compaction_position") or r.get("baton_position")]),
            epoch_receipts=tuple(receipts),
            final_active_positions=active_positions,
            final_wire_messages=wire_msgs,
            final_active_tokens=active_toks,
            guard_ratio=round(
                max((float(r["post_active_tokens"]) / max(1, profile.window_tokens) for r in receipts if "post_active_tokens" in r), default=active_toks / max(1, profile.window_tokens)),
                4,
            ),
            under_research_guard=(
                bool(receipts)
                and all(bool(r.get("under_research_guard")) for r in receipts if "under_research_guard" in r)
                and failed_reason is None
            ),
            compaction_cost_usd=round(cost_usd, 6),
            compaction_elapsed_s=round(elapsed_s, 3),
            failed_reason=failed_reason,
        )
    finally:
        if not keep_sandbox_open:
            bridge.close_sandbox(sandbox_id)
