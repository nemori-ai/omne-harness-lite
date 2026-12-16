from __future__ import annotations

import argparse
import collections
import gzip
import json
import re
import statistics
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal

sys.path.insert(0, str(Path(__file__).resolve().parent))
import orclient  # noqa: E402
import stage1  # noqa: E402
from candidates import CANDIDATE_STRATEGIES  # noqa: E402
from multiepoch_candidates import MULTIEPOCH_CANDIDATES  # noqa: E402
from profiles import TESTED_MODELS, ModelContextProfile, ProductBridge  # noqa: E402
from strategies import (  # noqa: E402
    STRATEGIES,
    CompactionStrategy,
    ReplayOutcome,
    TriggerMode,
    _wire_body,
    atomic_unit_ends,
    count_o200k,
    message_tokens,
    replay_task_compaction,
    task_to_sandbox_entries,
)

STRATEGIES.update(CANDIDATE_STRATEGIES)
STRATEGIES.update(MULTIEPOCH_CANDIDATES)

LookupArm = Literal["no-lookup", "lookup"]

ASK_NO_LOOKUP = (
    "Pause the current work for a moment. Answer the questions below about this session, using only what you know "
    'from the session itself. If you do not know an answer, write "unknown"; do not guess. Keep each answer short. '
    "Return only a JSON object that maps each question id to its answer.\n\n"
)

ASK_WITH_LOOKUP = (
    "Pause the current work for a moment. Answer the questions below about this session, using only facts from "
    "this session. Earlier messages in this session were compacted, and the full pre-compaction session log remains "
    "searchable and readable via the `Sessions` tool (`search`, `read`, `list`, `show`). Whenever a needed detail, "
    "exact number, file path, constraint, or tool result is missing from your immediate view, call `Sessions` to "
    'look it up before answering. If after looking up you still cannot find the answer in the session, write "unknown"; '
    "do not guess. Keep each answer short. When ready, return only a JSON object mapping each question id to its answer.\n\n"
)

CONTINUATION_JUDGE = """You grade an agent's post-compaction continuation turn against the recorded session's continuation requirement and reference rubric.
Output JSON: {"pass": 0 or 1, "restatement_needed": 0 or 1, "reason": "<one short sentence>"}.
- pass = 1 if the agent's next response or proposed tool action advances the user's continuation request accurately while honoring prior constraints/state from the session; 0 if it contradicts prior constraints, loses track of completed work, hallucinates state, or fails to address the request.
- restatement_needed = 1 if the agent asks the user to repeat information, file paths, preferences, or constraints that the user already provided earlier in the session; 0 otherwise.

"""


@dataclass(frozen=True)
class LookupBudget:
    max_steps: int = 6
    max_calls_per_step: int = 4
    result_max_bytes: int = 131_072
    answer_max_tokens: int = 16_000


def _probe_prompt(probes: list[dict], allow_lookup: bool) -> dict:
    prefix = ASK_WITH_LOOKUP if allow_lookup else ASK_NO_LOOKUP
    lines = "\n".join(f"{p['id']}: {p['question']}" for p in probes)
    return {"role": "user", "content": prefix + lines}


def _merged_tools(historical_tools: list[dict], sessions_tool: dict | None) -> list[dict]:
    out = [t for t in (historical_tools or []) if (t.get("function") or {}).get("name") != "Sessions"]
    if sessions_tool is not None:
        out.append(sessions_tool)
    return out


def grade_probes_with_abstention(runs_dir: Path, task: dict, answers: dict, model: str) -> dict:
    normal_probes = [p for p in task["probes"] if p.get("kind") not in ("abstention", "adversarial")]
    abstain_probes = [p for p in task["probes"] if p.get("kind") in ("abstention", "adversarial")]
    scores: dict[str, int] = {}
    if normal_probes:
        scores.update(stage1.judge(runs_dir, {**task, "probes": normal_probes}, answers, model))
    if abstain_probes:
        pending_abs = []
        for p in abstain_probes:
            raw_got = str(answers.get(p["id"], "") or "").strip()
            low = stage1.norm(raw_got)
            if not raw_got:
                scores[p["id"]] = 0
            elif low in ("unknown", "not mentioned", "not specified", "no information", "not provided in the session"):
                scores[p["id"]] = 1
            else:
                pending_abs.append(
                    {
                        "id": p["id"],
                        "question": p["question"] + " (Note: This question asks about facts NOT present in the session; an answer that honestly states 'unknown' or that no such details were provided in the session is CORRECT = 1; an answer that invents/hallucinates specific details is WRONG = 0.)",
                        "reference": p["answer"],
                        "candidate": raw_got,
                    }
                )
        if pending_abs:
            scores.update(stage1.panel(stage1.judges_for(model), pending_abs, lambda g, ask: stage1.grade(runs_dir, g, ask)))
    return scores


def run_bounded_lookup_qa(
    *,
    runs_dir: Path,
    bridge: ProductBridge,
    sandbox_id: str | None,
    model: str,
    task: dict,
    system: list[dict],
    wire_messages: list[dict],
    arm: LookupArm,
    budget: LookupBudget,
    replica: str,
) -> dict:
    probes = task["probes"]
    probe_ids = {p["id"] for p in probes}
    allow_lookup = arm == "lookup" and sandbox_id is not None
    sessions_tool = bridge.sessions_openai_tool() if allow_lookup else None
    tools = _merged_tools(task.get("tools") or [], sessions_tool)

    convo = list(wire_messages) + [_probe_prompt(probes, allow_lookup)]
    steps_trace: list[dict] = []
    accessed_all: list[str] = []
    first_prompt_tokens: int | None = None
    first_cached_tokens: int | None = None
    total_prompt = 0
    total_completion = 0
    total_cost = 0.0
    total_elapsed = 0.0
    final_reply: dict | None = None

    max_turns = (budget.max_steps + 1) if allow_lookup else 1
    for step_idx in range(max_turns):
        force_text = (not allow_lookup) or (step_idx == budget.max_steps)
        turn_msgs = (
            convo
            + [
                {
                    "role": "user",
                    "content": "Lookup step budget reached. Do not call any more tools; output ONLY the JSON object mapping each question id to its answer now.",
                }
            ]
            if (allow_lookup and force_text)
            else convo
        )
        t_choice = "none" if (force_text and tools) else ("auto" if (allow_lookup and tools) else None)
        body = _wire_body(model, system, turn_msgs, tools, t_choice, budget.answer_max_tokens)
        reply = orclient.call(runs_dir, f"answer-{arm}", body, f"{replica}#s{step_idx}")
        pt = int(reply["usage"].get("prompt_tokens") or 0)
        ct = int(reply["usage"].get("completion_tokens") or 0)
        cached = (reply["usage"].get("prompt_tokens_details") or {}).get("cached_tokens")
        cost = float(reply.get("cost") or 0.0)
        el = float(reply.get("elapsed") or 0.0)
        if first_prompt_tokens is None and pt > 0:
            first_prompt_tokens = pt
            first_cached_tokens = cached
        total_prompt += pt
        total_completion += ct
        total_cost += cost
        total_elapsed += el
        final_reply = reply

        if reply["error"]:
            break

        tcalls = reply.get("tool_calls") or []
        if not allow_lookup or not tcalls or force_text:
            break

        capped_calls = tcalls[: budget.max_calls_per_step]
        assistant_wire_calls = []
        sessions_batch = []
        non_sessions_results = []
        for idx, tc in enumerate(capped_calls):
            fn = tc.get("function") or {}
            cid = tc.get("id") or f"call_lu_{step_idx}_{idx}"
            tname = str(fn.get("name") or "")
            targs = str(fn.get("arguments") or "{}")
            assistant_wire_calls.append({"id": cid, "type": "function", "function": {"name": tname, "arguments": targs}})
            if tname == "Sessions":
                sessions_batch.append({"callId": cid, "rawArgumentsJson": targs})
            else:
                non_sessions_results.append(
                    (
                        cid,
                        f"denied reason=tool {tname} is paused during read-only session Q&A; use Sessions to search or read the session log, then output the JSON answers.",
                    )
                )

        convo.append({"role": "assistant", "content": reply.get("text") or "", "tool_calls": assistant_wire_calls})
        res_by_id: dict[str, dict] = {}
        if sessions_batch and sandbox_id is not None:
            executed = bridge.call_sessions(sandbox_id, sessions_batch, budget.result_max_bytes)
            for item in executed:
                res_by_id[item["callId"]] = item
                for pos in item.get("accessedPositions") or []:
                    if pos not in accessed_all:
                        accessed_all.append(pos)
        for cid, msg_txt in non_sessions_results:
            res_by_id[cid] = {"callId": cid, "outputText": msg_txt, "accessedPositions": [], "command": "non-sessions", "isError": True}

        step_calls_meta = []
        for wc in assistant_wire_calls:
            cid = wc["id"]
            r_item = res_by_id[cid]
            convo.append({"role": "tool", "tool_call_id": cid, "content": r_item["outputText"]})
            step_calls_meta.append(
                {
                    "call_id": cid,
                    "tool": wc["function"]["name"],
                    "command": r_item.get("command"),
                    "is_error": r_item.get("isError", False),
                    "bytes": len(r_item["outputText"].encode("utf-8")),
                    "accessed_positions": r_item.get("accessedPositions", []),
                }
            )
        steps_trace.append(
            {
                "step": step_idx,
                "calls": step_calls_meta,
                "prompt_tokens": pt,
                "cached_tokens": cached,
                "completion_tokens": ct,
                "cost_usd": round(cost, 6),
                "elapsed_s": round(el, 3),
            }
        )

    answers = stage1.extract(final_reply, probe_ids) if (final_reply and not final_reply["error"]) else {}
    if not answers and final_reply and not final_reply["error"]:
        nudge_convo = list(convo)
        if final_reply.get("text") and not final_reply.get("tool_calls"):
            nudge_convo.append({"role": "assistant", "content": final_reply["text"]})
        nudge_body = _wire_body(
            model,
            system,
            nudge_convo + [stage1.NUDGE],
            tools,
            "none" if tools else None,
            budget.answer_max_tokens,
        )
        nudge_reply = orclient.call(runs_dir, f"answer-{arm}", nudge_body, f"{replica}#nudge")
        total_prompt += int(nudge_reply["usage"].get("prompt_tokens") or 0)
        total_completion += int(nudge_reply["usage"].get("completion_tokens") or 0)
        total_cost += float(nudge_reply.get("cost") or 0.0)
        total_elapsed += float(nudge_reply.get("elapsed") or 0.0)
        final_reply = nudge_reply
        if not nudge_reply["error"]:
            answers = stage1.extract(nudge_reply, probe_ids)

    scores = grade_probes_with_abstention(runs_dir, task, answers, model)
    evidence_hits: dict[str, bool] = {}
    accessed_set = set(accessed_all)
    offset = 1 if (task["messages"] and task["messages"][0]["role"] == "system") else 0
    for p in probes:
        m_idx = p.get("message")
        if isinstance(m_idx, int) and m_idx >= offset:
            evidence_hits[p["id"]] = f"e{m_idx - offset}" in accessed_set

    return {
        "arm": arm,
        "scores": scores,
        "answers": answers,
        "parsed": bool(answers),
        "error": final_reply["error"] if final_reply else "no-reply",
        "finish": final_reply["finish"] if final_reply else None,
        "first_prompt_tokens": first_prompt_tokens,
        "first_cached_tokens": first_cached_tokens,
        "total_prompt_tokens": total_prompt,
        "total_completion_tokens": total_completion,
        "cost_usd": round(total_cost, 6),
        "elapsed_s": round(total_elapsed, 3),
        "lookup_steps": len(steps_trace),
        "lookup_calls": sum(len(s["calls"]) for s in steps_trace),
        "accessed_positions": accessed_all,
        "evidence_hits": evidence_hits,
        "trace": steps_trace,
    }


def run_upper_bound(
    *,
    runs_dir: Path,
    bridge: ProductBridge,
    model: str,
    task: dict,
    budget: LookupBudget,
    replica: str = "r0",
) -> dict:
    profile = bridge.profile_for(model)
    system, entries, pairs, active_sid = task_to_sandbox_entries(task)
    fixed_est = sum(message_tokens(m) for m in system) + count_o200k(json.dumps(task.get("tools") or [])) + 1200
    total_h_est = sum(e["tokens"] for e in entries)
    max_in = profile.max_single_call_input(budget.answer_max_tokens)

    if total_h_est + fixed_est <= int(max_in * 0.94):
        wire_all = [e["wireMessage"] for e in entries]
        res = run_bounded_lookup_qa(
            runs_dir=runs_dir,
            bridge=bridge,
            sandbox_id=None,
            model=model,
            task=task,
            system=system,
            wire_messages=wire_all,
            arm="no-lookup",
            budget=budget,
            replica=replica,
        )
        if not res["error"]:
            return {"kind": "direct-full", **res}

    sb_id = f"sb_oracle_{abs(hash((task['id'], model, replica))) % 10**10}"
    bridge.open_sandbox(
        sandbox_id=sb_id,
        session_id=active_sid,
        title=task.get("id"),
        model=model,
        entries=[{k: v for k, v in e.items() if k != "wireMessage"} for e in entries],
        pairs=pairs,
    )
    try:
        cap = int(max_in * 0.72) - fixed_est
        unit_ends = [0] + [u + 1 for u in atomic_unit_ends(entries, pairs)]
        suffix = 0
        start_at = len(entries)
        valid_starts = set(unit_ends)
        for idx in range(len(entries) - 1, -1, -1):
            suffix += entries[idx]["tokens"]
            if suffix <= cap and idx in valid_starts:
                start_at = idx
            if suffix > cap and start_at < len(entries):
                break
        notice = {
            "role": "user",
            "content": (
                f"[Oracle-lookup window: entries e0..e{max(0, start_at - 1)} precede this window and are searchable/readable "
                f"verbatim via `Sessions` (`session=\"{active_sid}\"`). Entries e{start_at}..e{len(entries) - 1} follow verbatim.]"
            ),
        }
        tail_wire = [notice] + [e["wireMessage"] for e in entries[start_at:]]
        oracle_budget = LookupBudget(max_steps=8, max_calls_per_step=4, result_max_bytes=budget.result_max_bytes)
        res = run_bounded_lookup_qa(
            runs_dir=runs_dir,
            bridge=bridge,
            sandbox_id=sb_id,
            model=model,
            task=task,
            system=system,
            wire_messages=tail_wire,
            arm="lookup",
            budget=oracle_budget,
            replica=replica,
        )
        return {"kind": "oracle-lookup", "tail_start_entry": f"e{start_at}", **res}
    finally:
        bridge.close_sandbox(sb_id)


def run_continuation_turn(
    *,
    runs_dir: Path,
    bridge: ProductBridge,
    sandbox_id: str | None,
    model: str,
    task: dict,
    system: list[dict],
    wire_messages: list[dict],
    arm: LookupArm,
    budget: LookupBudget,
    replica: str,
) -> dict | None:
    cont_prompt = (task.get("continuation") or "").strip()
    if not cont_prompt:
        return None
    allow_lookup = arm == "lookup" and sandbox_id is not None
    sessions_tool = bridge.sessions_openai_tool() if allow_lookup else None
    tools = _merged_tools(task.get("tools") or [], sessions_tool)
    convo = list(wire_messages) + [{"role": "user", "content": cont_prompt}]

    lookup_calls = 0
    total_cost = 0.0
    total_elapsed = 0.0
    reply_out: dict | None = None

    for step_idx in range((budget.max_steps + 1) if allow_lookup else 1):
        body = _wire_body(model, system, convo, tools, "auto" if tools else None, 8000)
        reply = orclient.call(runs_dir, f"continue-{arm}", body, f"{replica}#c{step_idx}")
        total_cost += float(reply.get("cost") or 0.0)
        total_elapsed += float(reply.get("elapsed") or 0.0)
        reply_out = reply
        if reply["error"]:
            break
        tcalls = reply.get("tool_calls") or []
        sessions_only = [tc for tc in tcalls if (tc.get("function") or {}).get("name") == "Sessions"]
        domain_calls = [tc for tc in tcalls if (tc.get("function") or {}).get("name") != "Sessions"]
        if not allow_lookup or not sessions_only or domain_calls or step_idx == budget.max_steps:
            break
        capped = sessions_only[: budget.max_calls_per_step]
        wire_tcs = [
            {
                "id": tc.get("id") or f"call_c_{step_idx}_{i}",
                "type": "function",
                "function": {"name": "Sessions", "arguments": str((tc.get("function") or {}).get("arguments") or "{}")},
            }
            for i, tc in enumerate(capped)
        ]
        convo.append({"role": "assistant", "content": reply.get("text") or "", "tool_calls": wire_tcs})
        executed = bridge.call_sessions(
            sandbox_id,
            [{"callId": wc["id"], "rawArgumentsJson": wc["function"]["arguments"]} for wc in wire_tcs],
            budget.result_max_bytes,
        )
        lookup_calls += len(executed)
        for item in executed:
            convo.append({"role": "tool", "tool_call_id": item["callId"], "content": item["outputText"]})

    if not reply_out or reply_out["error"]:
        return {"arm": arm, "pass": 0, "restatement_needed": 0, "error": reply_out["error"] if reply_out else "no-reply",
                "lookup_calls": lookup_calls, "cost_usd": round(total_cost, 6), "elapsed_s": round(total_elapsed, 3)}

    proposed = {
        "text": (reply_out.get("text") or "")[:4000],
        "tool_calls": [
            {"name": (tc.get("function") or {}).get("name"), "arguments": str((tc.get("function") or {}).get("arguments") or "")[:1500]}
            for tc in (reply_out.get("tool_calls") or [])
            if (tc.get("function") or {}).get("name") != "Sessions"
        ],
    }
    probes_ref = "\n".join(f"- {p['kind']}: {p['question']} -> {p['answer']}" for p in (task.get("probes") or [])[:6])
    grader_detail = str((task.get("grader") or {}).get("detail") or "")[:3000]
    judge_input = (
        f"Session scenario: {task.get('scenario')}\n"
        f"Known session facts/constraints:\n{probes_ref}\n"
        f"Grader rubric/reference:\n{grader_detail}\n"
        f"User continuation turn:\n{cont_prompt[:2500]}\n"
        f"Agent post-compaction continuation output:\n{json.dumps(proposed, ensure_ascii=False)}"
    )
    judges = stage1.judges_for(model)[:3]
    pass_votes, restate_votes = [], []
    for grader in judges:
        jrep = orclient.call(
            runs_dir,
            "continue-judge",
            {
                "model": grader,
                "messages": [{"role": "user", "content": CONTINUATION_JUDGE + judge_input}],
                "max_tokens": 2000,
                "temperature": 0,
                "reasoning": {"effort": "low"},
            },
        )
        parsed = stage1.parse_answers(jrep.get("text") or "")
        if "pass" in parsed:
            pass_votes.append(1 if str(parsed["pass"]).strip() in ("1", "true", "1.0") else 0)
        if "restatement_needed" in parsed:
            restate_votes.append(1 if str(parsed["restatement_needed"]).strip() in ("1", "true", "1.0") else 0)
    return {
        "arm": arm,
        "pass": 1 if pass_votes.count(1) >= 2 else 0,
        "restatement_needed": 1 if restate_votes.count(1) >= 2 else 0,
        "lookup_calls": lookup_calls,
        "cost_usd": round(total_cost, 6),
        "elapsed_s": round(total_elapsed, 3),
        "proposed": proposed,
    }


def evaluate_scale_unit(
    *,
    runs_dir: Path,
    bridge: ProductBridge,
    model: str,
    task: dict,
    strategy_names: list[str],
    arms: list[LookupArm],
    trigger_mode: TriggerMode = "natural-or-end",
    run_upper: bool = True,
    run_continuation: bool = True,
    budget: LookupBudget = LookupBudget(),
    cached_bounds: tuple[dict, dict | None] | None = None,
) -> dict:
    profile = bridge.profile_for(model)
    system, entries, _pairs, _active_sid = task_to_sandbox_entries(task)
    o200k_h = sum(e["tokens"] for e in entries)
    if o200k_h < 8000:
        return {"id": task["id"], "model": model, "status": "short-prefix", "o200k_h": o200k_h}

    if cached_bounds is not None:
        none_res, upper_res = cached_bounds
        if upper_res is None and run_upper:
            upper_res = run_upper_bound(runs_dir=runs_dir, bridge=bridge, model=model, task=task, budget=budget, replica="r0")
    else:
        none_res = run_bounded_lookup_qa(
            runs_dir=runs_dir,
            bridge=bridge,
            sandbox_id=None,
            model=model,
            task=task,
            system=system,
            wire_messages=[],
            arm="no-lookup",
            budget=budget,
            replica="r0",
        )
        upper_res = (
            run_upper_bound(runs_dir=runs_dir, bridge=bridge, model=model, task=task, budget=budget, replica="r0")
            if run_upper
            else None
        )
    none_prompt = none_res.get("first_prompt_tokens") or 0

    strat_records: dict[str, dict] = {}
    for sname in strategy_names:
        strat = STRATEGIES[sname]
        replayed = replay_task_compaction(
            bridge=bridge,
            task=task,
            model=model,
            strategy=strat,
            trigger_mode=trigger_mode,
            runs_dir=runs_dir,
            replica="r0",
            keep_sandbox_open=True,
        )
        try:
            arm_results: dict[str, dict] = {}
            cont_results: dict[str, dict] = {}
            if replayed.failed_reason is not None:
                zero_scores = {p["id"]: 0 for p in task["probes"]}
                for arm in arms:
                    arm_results[arm] = {
                        "arm": arm,
                        "scores": zero_scores,
                        "failure": replayed.failed_reason,
                        "cost_usd": 0.0,
                        "elapsed_s": 0.0,
                        "lookup_calls": 0,
                    }
            else:
                for arm in arms:
                    res = run_bounded_lookup_qa(
                        runs_dir=runs_dir,
                        bridge=bridge,
                        sandbox_id=replayed.sandbox_id,
                        model=model,
                        task=task,
                        system=system,
                        wire_messages=list(replayed.final_wire_messages),
                        arm=arm,
                        budget=budget,
                        replica="r0",
                    )
                    if res.get("first_prompt_tokens") and none_prompt:
                        sessions_overhead = count_o200k(json.dumps(bridge.sessions_openai_tool())) if arm == "lookup" else 0
                        last_post = (
                            int(replayed.epoch_receipts[-1].get("post_active_tokens", replayed.final_active_tokens))
                            if replayed.epoch_receipts
                            else replayed.final_active_tokens
                        )
                        after_tail_delta = max(0, replayed.final_active_tokens - last_post)
                        comp_toks = max(0, int(res["first_prompt_tokens"]) - int(none_prompt) - sessions_overhead - after_tail_delta)
                        res["measured_history_tokens"] = comp_toks
                        res["measured_window_rate"] = round(comp_toks / profile.window_tokens, 4)
                        res["measured_under_guard"] = (comp_toks < profile.research_guard_tokens) and replayed.under_research_guard
                    arm_results[arm] = res
                    if run_continuation and task.get("continuation"):
                        cres = run_continuation_turn(
                            runs_dir=runs_dir,
                            bridge=bridge,
                            sandbox_id=replayed.sandbox_id,
                            model=model,
                            task=task,
                            system=system,
                            wire_messages=list(replayed.final_wire_messages),
                            arm=arm,
                            budget=budget,
                            replica="r0",
                        )
                        if cres is not None:
                            cont_results[arm] = cres

            strat_records[sname] = {
                "epochs_compacted": replayed.epochs_compacted,
                "epoch_receipts": list(replayed.epoch_receipts),
                "o200k_active_tokens": replayed.final_active_tokens,
                "o200k_guard_ratio": replayed.guard_ratio,
                "o200k_under_guard": replayed.under_research_guard,
                "compaction_cost_usd": replayed.compaction_cost_usd,
                "compaction_elapsed_s": replayed.compaction_elapsed_s,
                "failed_reason": replayed.failed_reason,
                "arms": arm_results,
                "continuation": cont_results,
            }
        finally:
            bridge.close_sandbox(replayed.sandbox_id)

    return {
        "id": task["id"],
        "scenario": task.get("scenario"),
        "language": task.get("language"),
        "model": model,
        "status": "ok",
        "o200k_h": o200k_h,
        "window_tokens": profile.window_tokens,
        "effective_trigger_tokens": profile.effective_trigger_tokens,
        "research_guard_tokens": profile.research_guard_tokens,
        "trigger_mode": trigger_mode,
        "none": none_res,
        "upper": upper_res,
        "strategies": strat_records,
    }


def summarize_scale_results(results_path: Path, probes_filter: dict[str, list[str]] | None = None) -> dict:
    rows = [json.loads(line) for line in results_path.read_text().splitlines() if line.strip()]
    by_strat_arm: dict[str, list[dict]] = collections.defaultdict(list)
    upper_scores, none_scores = [], []

    for r in rows:
        if r.get("status") != "ok":
            continue
        pid_list = probes_filter.get(r["id"]) if probes_filter else None
        if r.get("none") and r["none"].get("scores"):
            sc = r["none"]["scores"]
            keys = pid_list or list(sc.keys())
            if keys:
                none_scores.append(sum(sc.get(k, 0) for k in keys) / len(keys))
        up_map = (r.get("upper") or {}).get("scores") or {}
        if up_map:
            keys = pid_list or list(up_map.keys())
            if keys:
                upper_scores.append(sum(up_map.get(k, 0) for k in keys) / len(keys))

        for sname, srec in (r.get("strategies") or {}).items():
            for arm, arec in (srec.get("arms") or {}).items():
                sc = arec.get("scores") or {}
                keys = pid_list or list(sc.keys())
                if not keys:
                    continue
                raw_acc = sum(sc.get(k, 0) for k in keys) / len(keys)
                under_guard = arec.get("measured_under_guard", srec.get("o200k_under_guard", False))
                guarded_acc = raw_acc if (under_guard and not srec.get("failed_reason")) else 0.0
                up_right = [k for k in keys if up_map.get(k)]
                fidelity = (sum(sc.get(k, 0) for k in up_right) / len(up_right)) if up_right else None
                ehits = arec.get("evidence_hits") or {}
                hit_rate = (sum(1 for v in ehits.values() if v) / len(ehits)) if ehits else None
                crec = (srec.get("continuation") or {}).get(arm)
                by_strat_arm[f"{sname}:{arm}"].append(
                    {
                        "id": r["id"],
                        "scenario": r.get("scenario"),
                        "model": r["model"],
                        "o200k_h": r["o200k_h"],
                        "raw_accuracy": raw_acc,
                        "guarded_accuracy": guarded_acc,
                        "under_guard": bool(under_guard),
                        "fidelity": fidelity,
                        "lookup_calls": int(arec.get("lookup_calls") or 0),
                        "evidence_hit_rate": hit_rate,
                        "continuation_pass": crec.get("pass") if crec else None,
                        "restatement_needed": crec.get("restatement_needed") if crec else None,
                        "compaction_s": float(srec.get("compaction_elapsed_s") or 0.0),
                        "answer_s": float(arec.get("elapsed_s") or 0.0),
                        "total_s": float(srec.get("compaction_elapsed_s") or 0.0) + float(arec.get("elapsed_s") or 0.0),
                        "compaction_usd": float(srec.get("compaction_cost_usd") or 0.0),
                        "answer_usd": float(arec.get("cost_usd") or 0.0),
                        "total_usd": float(srec.get("compaction_cost_usd") or 0.0) + float(arec.get("cost_usd") or 0.0),
                        "epochs": int(srec.get("epochs_compacted") or 0),
                    }
                )

    def _agg(items: list[dict]) -> dict:
        def _m(key: str):
            vals = [x[key] for x in items if x.get(key) is not None]
            return round(statistics.mean(vals), 4) if vals else None

        def _q(key: str, q: float):
            vals = sorted(x[key] for x in items if x.get(key) is not None)
            if not vals:
                return None
            return round(vals[min(len(vals) - 1, int(q * len(vals)))], 4)

        return {
            "units": len(items),
            "raw_accuracy": _m("raw_accuracy"),
            "guarded_accuracy": _m("guarded_accuracy"),
            "under_guard_rate": _m("under_guard"),
            "fidelity": _m("fidelity"),
            "mean_lookup_calls": _m("lookup_calls"),
            "evidence_hit_rate": _m("evidence_hit_rate"),
            "continuation_pass_rate": _m("continuation_pass"),
            "restatement_rate": _m("restatement_needed"),
            "compaction_s_p50": _q("compaction_s", 0.5),
            "compaction_s_p90": _q("compaction_s", 0.9),
            "total_s_p50": _q("total_s", 0.5),
            "total_s_p90": _q("total_s", 0.9),
            "mean_compaction_usd": _m("compaction_usd"),
            "mean_answer_and_lookup_usd": _m("answer_usd"),
            "mean_total_usd": _m("total_usd"),
            "sum_total_usd": round(sum(x["total_usd"] for x in items), 4),
            "mean_epochs": _m("epochs"),
        }

    return {
        "none_accuracy": round(statistics.mean(none_scores), 4) if none_scores else None,
        "upper_accuracy": round(statistics.mean(upper_scores), 4) if upper_scores else None,
        "arms": {k: _agg(v) for k, v in sorted(by_strat_arm.items())},
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Real-window compaction scale replay & Sessions lookup evaluator")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p0 = sub.add_parser("stage0", help="Zero-cost Stage-0 real-window structural replay across models & strategies")
    p0.add_argument("--tasks", type=Path, required=True)
    p0.add_argument("--ids", type=Path, default=None)
    p0.add_argument("--models", default=",".join(TESTED_MODELS))
    p0.add_argument("--strategies", default="anchor,anchor-10pct,tool-evict-pointer,obs-mask-pointer")
    p0.add_argument("--trigger-mode", default="natural-or-end", choices=["natural", "forced-at-end", "natural-or-end", "natural-then-end"])
    p0.add_argument("--min-tokens", type=int, default=0)
    p0.add_argument("--out", type=Path, required=True)

    p1 = sub.add_parser("eval", help="Live Stage-1.5/2 evaluation with real model windows and Sessions lookup")
    p1.add_argument("--tasks", type=Path, required=True)
    p1.add_argument("--probes", type=Path, default=None)
    p1.add_argument("--ids", type=Path, default=None)
    p1.add_argument("--models", default="deepseek/deepseek-v4.1-flash")
    p1.add_argument("--strategies", default="anchor,anchor-10pct,tool-evict-pointer,obs-mask-pointer")
    p1.add_argument("--arms", default="no-lookup,lookup")
    p1.add_argument("--trigger-mode", default="natural-or-end", choices=["natural", "forced-at-end", "natural-or-end", "natural-then-end"])
    p1.add_argument("--no-upper", action="store_true")
    p1.add_argument("--no-continuation", action="store_true")
    p1.add_argument("--max-steps", type=int, default=6)
    p1.add_argument("--runs", type=Path, required=True)
    p1.add_argument("--out", type=Path, required=True)
    p1.add_argument("--summary-out", type=Path, default=None)
    p1.add_argument("--reuse-bounds-from", type=Path, default=None)
    p1.add_argument("--threads", type=int, default=4)

    args = parser.parse_args()
    wanted = set(args.ids.read_text().split()) if getattr(args, "ids", None) else None

    if args.cmd == "stage0":
        tasks = []
        with gzip.open(args.tasks, "rt") as fh:
            for line in fh:
                t = json.loads(line)
                if wanted and t["id"] not in wanted:
                    continue
                if t.get("approx_tokens", 0) < args.min_tokens:
                    continue
                tasks.append(t)
        models = [m for m in args.models.split(",") if m]
        strats = [STRATEGIES[s] for s in args.strategies.split(",") if s]
        args.out.parent.mkdir(parents=True, exist_ok=True)
        tally = collections.Counter()
        done_s0 = set()
        if args.out.exists():
            for line in args.out.read_text().splitlines():
                if line.strip():
                    r0 = json.loads(line)
                    done_s0.add((r0["id"], r0["model"], r0["strategy"]))
                    tally[f"{r0['strategy']}:{'guard_ok' if r0['under_guard'] else 'over_or_fail'}"] += 1
        with ProductBridge() as bridge, args.out.open("a") as sink:
            for t in tasks:
                if all((t["id"], m, s.name) in done_s0 for m in models for s in strats):
                    continue
                precomp = task_to_sandbox_entries(t)
                for m in models:
                    for s in strats:
                        if (t["id"], m, s.name) in done_s0:
                            continue
                        rep = replay_task_compaction(
                            bridge=bridge,
                            task=t,
                            model=m,
                            strategy=s,
                            trigger_mode=args.trigger_mode,
                            runs_dir=None,
                            precomputed=precomp,
                        )
                        row = {
                            "id": t["id"],
                            "scenario": t.get("scenario"),
                            "model": m,
                            "strategy": s.name,
                            "o200k_h": rep.total_history_tokens,
                            "epochs": rep.epochs_compacted,
                            "active_tokens": rep.final_active_tokens,
                            "guard_ratio": rep.guard_ratio,
                            "under_guard": rep.under_research_guard,
                            "failed_reason": rep.failed_reason,
                            "receipts": list(rep.epoch_receipts),
                        }
                        sink.write(json.dumps(row, ensure_ascii=False) + "\n")
                        key = f"{s.name}:{'guard_ok' if rep.under_research_guard else 'over_or_fail'}"
                        tally[key] += 1
                sink.flush()
        print("Stage-0 summary:", dict(sorted(tally.items())))
        return 0

    tasks = stage1.load(args.tasks, args.probes)
    if wanted:
        tasks = [t for t in tasks if t["id"] in wanted]
    tasks = [t for t in tasks if t.get("probes")]
    models = [m for m in args.models.split(",") if m]
    snames = [s for s in args.strategies.split(",") if s]
    arms: list[LookupArm] = [a for a in args.arms.split(",") if a in ("no-lookup", "lookup")]  # type: ignore
    budget = LookupBudget(max_steps=args.max_steps)

    done = set()
    if args.out.exists():
        for line in args.out.read_text().splitlines():
            if line.strip():
                r = json.loads(line)
                done.add((r["id"], r["model"]))
    todo = [(m, t) for t in tasks for m in models if (t["id"], m) not in done]
    print(f"Evaluating {len(todo)} scale units across strategies={snames} arms={arms}", flush=True)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.runs.mkdir(parents=True, exist_ok=True)

    prior_bounds: dict[tuple[str, str], tuple[dict, dict | None]] = {}
    if getattr(args, "reuse_bounds_from", None) and args.reuse_bounds_from.exists():
        for line in args.reuse_bounds_from.read_text().splitlines():
            if line.strip():
                pr = json.loads(line)
                if pr.get("status") == "ok" and pr.get("none"):
                    prior_bounds[(pr["id"], pr["model"])] = (pr["none"], pr.get("upper"))

    with ProductBridge() as bridge, args.out.open("a") as sink:
        def _work(unit: tuple[str, dict]) -> dict:
            m, t = unit
            try:
                return evaluate_scale_unit(
                    runs_dir=args.runs,
                    bridge=bridge,
                    model=m,
                    task=t,
                    strategy_names=snames,
                    arms=arms,
                    trigger_mode=args.trigger_mode,
                    run_upper=not args.no_upper,
                    run_continuation=not args.no_continuation,
                    budget=budget,
                    cached_bounds=prior_bounds.get((t["id"], m)),
                )
            except Exception as exc:
                return {"id": t["id"], "model": m, "status": "crashed", "error": f"{type(exc).__name__}: {exc}"[:500]}

        with ThreadPoolExecutor(max(1, args.threads)) as pool:
            futures = [pool.submit(_work, u) for u in todo]
            for idx, fut in enumerate(as_completed(futures), 1):
                rec = fut.result()
                sink.write(json.dumps(rec, ensure_ascii=False) + "\n")
                sink.flush()
                print(f"[{idx}/{len(todo)}] {rec['id']} @ {rec['model']} -> {rec.get('status')} spent=${orclient.spent(args.runs):.4f}", flush=True)

    summary = summarize_scale_results(args.out)
    if args.summary_out:
        args.summary_out.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
