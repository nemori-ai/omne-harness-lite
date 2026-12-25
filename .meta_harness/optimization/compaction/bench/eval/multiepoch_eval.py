from __future__ import annotations

import argparse
import collections
import gzip
import json
import re
import statistics
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from candidates import CANDIDATE_STRATEGIES  # noqa: E402
from entropy_theory import (  # noqa: E402
    build_reference_table,
    evaluate_online_handoff_sensor,
)
from multiepoch_candidates import MULTIEPOCH_CANDIDATES  # noqa: E402
from profiles import ProductBridge  # noqa: E402
from scale_eval import (  # noqa: E402
    LookupArm,
    LookupBudget,
    _probe_prompt,
    run_bounded_lookup_qa,
    run_continuation_turn,
)
from strategies import (  # noqa: E402
    STRATEGIES,
    count_o200k,
    message_tokens,
    replay_task_compaction,
    task_to_sandbox_entries,
)

ALL_STRATEGIES = {**STRATEGIES, **CANDIDATE_STRATEGIES, **MULTIEPOCH_CANDIDATES}
SYMBOL_RE = re.compile(r"[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-/]+\.[A-Za-z0-9]+|\b[A-Za-z_][A-Za-z0-9_]{5,}\b")


def load_v3_multiepoch_rows(
    repo_compaction: Path,
    min_tokens: int = 1_000_000,
    splits: tuple[str, ...] = ("tuning",),
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for gz_path in sorted((repo_compaction / "sessions").glob("*.jsonl.gz")):
        if "claude-code-multiepoch" not in gz_path.name and "arena-webdev-correctness" not in gz_path.name:
            continue
        sp = gz_path.name.split(".")[-3]
        if sp not in splits:
            continue
        with gzip.open(gz_path, "rt", encoding="utf-8") as fp:
            for line in fp:
                if not line.strip():
                    continue
                r = json.loads(line)
                if int(r.get("approx_tokens") or 0) >= min_tokens:
                    r["_split"] = sp
                    rows.append(r)
    rows.sort(key=lambda x: (-int(x.get("approx_tokens") or 0), x["id"]))
    return rows


def evaluate_multiepoch_trajectory(
    bridge: ProductBridge,
    row: dict[str, Any],
    model: str,
    strategy_name: str,
    precomputed: tuple[list[dict], list[dict], list[tuple[str, str]], str],
    *,
    epsilon: float = 0.05,
    adaptive_handoff: bool = False,
) -> dict[str, Any]:
    profile = bridge.profile_for(model)
    strategy = ALL_STRATEGIES[strategy_name]
    _sys, entries, _pairs, _sid = precomputed
    pos_to_idx = {e["position"]: idx for idx, e in enumerate(entries)}

    outcome = replay_task_compaction(
        bridge=bridge,
        task=row,
        model=model,
        strategy=strategy,
        trigger_mode="natural-then-end",
        runs_dir=None,
        replica=f"me#{row['id']}#{model}#{strategy_name}",
        keep_sandbox_open=False,
        precomputed=precomputed,
    )

    symbol_epoch_df: collections.Counter[str] = collections.Counter()
    total_high_prio_toks = 0
    last_scanned = 0
    handoff_generations = 0
    local_epoch = 0
    epoch_points: list[dict[str, Any]] = []

    for rec in outcome.epoch_receipts:
        if "compaction_position" not in rec and "baton_position" not in rec:
            continue
        local_epoch += 1
        cover_idx = pos_to_idx.get(rec["cover_to"], last_scanned)
        epoch_syms: set[str] = set()
        for scan_i in range(last_scanned, min(len(entries), cover_idx + 1)):
            se = entries[scan_i]
            if se["role"] in ("user", "assistant"):
                if se["role"] == "user" or not se.get("calls"):
                    total_high_prio_toks += min(1100, int(se["tokens"]))
            for sym in SYMBOL_RE.findall((se.get("text") or "")[:2000]):
                if "/" in sym and "." in sym:
                    epoch_syms.add(sym)
        for sym in epoch_syms:
            symbol_epoch_df[sym] += 1
        last_scanned = cover_idx + 1

        ret_tok = int(rec["retained_tokens"])
        sum_tok = int(rec["summary_tokens"])
        post_tok = int(rec["post_active_tokens"])
        under_g = bool(rec["under_research_guard"])
        hot_cap = max(1, int(profile.window_tokens * 0.135) - ret_tok)
        req_hot = max(sum_tok, total_high_prio_toks)
        evicted_hp = max(0, total_high_prio_toks - (ret_tok + sum_tok))
        max_dup = symbol_epoch_df.most_common(1)[0][1] if symbol_epoch_df else 1

        sensor = evaluate_online_handoff_sensor(
            epoch=local_epoch,
            required_hot_tokens=req_hot,
            hot_capacity_tokens=hot_cap,
            evicted_high_priority_tokens=evicted_hp,
            total_high_priority_tokens=max(1, total_high_prio_toks),
            duplicate_symbol_versions_max=max_dup,
            recent_failed_or_empty_lookups=0,
            recent_total_lookups=0,
            epsilon=epsilon,
        )

        did_handoff = rec.get("outcome") == "session-handoff"
        if adaptive_handoff and (did_handoff or sensor.verdict == "handoff-advised" or not under_g):
            handoff_generations += 1
            did_handoff = True
            local_epoch = 0
            total_high_prio_toks = min(14_000, max(3_500, int(sum_tok * 0.35)))
            symbol_epoch_df.clear()

        epoch_points.append(
            {
                "epoch": int(rec["epoch"]),
                "base_kind": rec["base_kind"],
                "retained_tokens": ret_tok,
                "summary_tokens": sum_tok,
                "post_active_tokens": post_tok,
                "guard_ratio": round(post_tok / max(1, profile.window_tokens), 4),
                "under_guard": under_g,
                "sensor_distortion": sensor.estimated_distortion,
                "sensor_verdict": sensor.verdict,
                "sensor_reason": sensor.dominant_reason,
                "session_handoff_triggered": did_handoff,
            }
        )

    first_trip = next(
        (p["epoch"] - 1 for p in epoch_points if p["sensor_verdict"] == "handoff-advised" or not p["under_guard"]),
        len(epoch_points),
    )

    return {
        "id": row["id"],
        "split": row.get("_split", "unknown"),
        "scenario": row["scenario"],
        "shape": row["shape"],
        "model": model,
        "window_tokens": profile.window_tokens,
        "strategy": strategy_name,
        "adaptive_handoff": adaptive_handoff,
        "o200k_total_tokens": outcome.total_history_tokens,
        "epochs_compacted": outcome.epochs_compacted,
        "failed_reason": outcome.failed_reason,
        "all_epochs_under_guard": outcome.under_research_guard,
        "empirical_safe_epochs_k": max(0, first_trip),
        "handoff_generations": handoff_generations,
        "max_guard_ratio": outcome.guard_ratio,
        "epoch_curve": epoch_points,
    }


def run_stage0_multiepoch_suite(repo_compaction: Path, out_jsonl: Path, summary_json: Path) -> int:
    rows = load_v3_multiepoch_rows(repo_compaction, min_tokens=1_000_000)
    models = ["deepseek/deepseek-v4.1-flash", "x-ai/grok-4.7"]
    strategies = [
        "shipped",
        "obs-mask-pointer",
        "tool-evict-pointer",
        "r5a-epistemic-wz-0llm",
        "r6b-folded-receipt-wz-0llm",
        "r6b-adaptive-handoff",
    ]

    out_jsonl.parent.mkdir(parents=True, exist_ok=True)
    agg: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)

    with ProductBridge() as bridge, out_jsonl.open("w", encoding="utf-8") as fp:
        for idx_r, r in enumerate(rows, start=1):
            precomputed = task_to_sandbox_entries(r)
            for m in models:
                for sname in strategies:
                    is_ho = bool(getattr(ALL_STRATEGIES[sname], "adaptive_session_handoff", False))
                    rec = evaluate_multiepoch_trajectory(bridge, r, m, sname, precomputed, adaptive_handoff=is_ho)
                    fp.write(json.dumps(rec, ensure_ascii=False) + "\n")
                    agg[f"{sname}@{m}"].append(rec)
            fp.flush()
            print(f"  [{idx_r}/{len(rows)}] replayed {r['id']} ({r['approx_tokens']:,} tok)", flush=True)

    summary_rows = []
    for key, recs in sorted(agg.items()):
        ge10 = [x for x in recs if x["epochs_compacted"] >= 10]
        summary_rows.append(
            {
                "arm": key,
                "units": len(recs),
                "units_ge_10_epochs": len(ge10),
                "max_epochs_observed": max((x["epochs_compacted"] for x in recs), default=0),
                "judge_compaction_failures": sum(1 for x in recs if x["failed_reason"] is not None),
                "all_epochs_under_15pct_guard_rate": round(
                    sum(1 for x in recs if x["all_epochs_under_guard"]) / max(1, len(recs)), 4
                ),
                "ge10_under_guard_rate": round(
                    sum(1 for x in ge10 if x["all_epochs_under_guard"]) / max(1, len(ge10)), 4
                )
                if ge10
                else None,
                "mean_empirical_safe_k_on_ge10": round(
                    sum(x["empirical_safe_epochs_k"] for x in ge10) / max(1, len(ge10)), 2
                )
                if ge10
                else None,
                "total_session_handoffs_triggered": sum(x["handoff_generations"] for x in recs),
            }
        )

    payload = {
        "n_trajectories": len(rows),
        "theoretical_k_max": build_reference_table(epsilon=0.05),
        "stage0_multiepoch_replay": summary_rows,
    }
    summary_json.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(summary_rows, indent=2, ensure_ascii=False))
    return 0


def evaluate_live_multiepoch_curves(
    *,
    tasks_path: Path,
    ids_path: Path | None,
    models: list[str],
    strategy_names: list[str],
    arms: list[LookupArm],
    checkpoints: tuple[int, ...],
    runs_dir: Path,
    out_jsonl: Path,
    summary_json: Path,
    run_continuation: bool = True,
    max_steps: int = 6,
    threads: int = 4,
) -> int:
    import threading

    wanted = set(ids_path.read_text().split()) if ids_path else None
    tasks: list[dict[str, Any]] = []
    with gzip.open(tasks_path, "rt", encoding="utf-8") as fh:
        for line in fh:
            if not line.strip():
                continue
            t = json.loads(line)
            if wanted is None or t["id"] in wanted:
                tasks.append(t)
    tasks.sort(key=lambda x: (-int(x.get("approx_tokens") or 0), x["id"]))

    runs_dir.mkdir(parents=True, exist_ok=True)
    out_jsonl.parent.mkdir(parents=True, exist_ok=True)
    budget = LookupBudget(max_steps=max_steps, max_calls_per_step=4)

    done_keys: set[str] = set()
    existing_records: list[dict[str, Any]] = []
    if out_jsonl.exists():
        for ln in out_jsonl.read_text(encoding="utf-8").splitlines():
            if ln.strip():
                rec_old = json.loads(ln)
                done_keys.add(f"{rec_old['id']}@{rec_old['model']}@{rec_old['strategy']}")
                existing_records.append(rec_old)

    pre_by_id: dict[str, tuple[list[dict], list[dict], list[tuple[str, str]], str]] = {}
    pending_jobs: list[tuple[int, dict[str, Any], str, str]] = []
    for idx_t, task in enumerate(tasks, start=1):
        for model in models:
            for sname in strategy_names:
                ukey = f"{task['id']}@{model}@{sname}"
                if ukey in done_keys:
                    print(f"  [skip-cached] {ukey}", flush=True)
                else:
                    pending_jobs.append((idx_t, task, model, sname))
        if any(j[1]["id"] == task["id"] for j in pending_jobs):
            pre_by_id[task["id"]] = task_to_sandbox_entries(task)

    write_lock = threading.Lock()
    tls = threading.local()
    opened_bridges: list[ProductBridge] = []

    def _get_bridge() -> ProductBridge:
        b = getattr(tls, "bridge", None)
        if b is None:
            b = ProductBridge()
            tls.bridge = b
            with write_lock:
                opened_bridges.append(b)
        return b

    def _run_job(job: tuple[int, dict[str, Any], str, str]) -> dict[str, Any]:
        idx_t, task, model, sname = job
        ukey = f"{task['id']}@{model}@{sname}"
        bridge = _get_bridge()
        profile = bridge.profile_for(model)
        precomputed = pre_by_id[task["id"]]
        system, entries, _pairs, _sid = precomputed
        offset = 1 if (task["messages"] and task["messages"][0]["role"] == "system") else 0
        n_entries = max(1, len(entries))
        strat = ALL_STRATEGIES[sname]
        checkpoint_evals: dict[str, dict[str, Any]] = {}
        active_sb_holder = [""]
        orig_open = bridge.open_sandbox

        def _capturing_open(**kwargs: Any) -> dict:
            active_sb_holder[0] = kwargs["sandbox_id"]
            return orig_open(**kwargs)

        def _eval_at_epoch(
            k_epoch: int,
            raw_up_to: int,
            _ck_pos: tuple[str, ...],
            ck_wire: tuple[dict, ...],
            rec_meta: dict[str, Any],
        ) -> None:
            eligible = [
                p
                for p in (task.get("probes") or [])
                if isinstance(p.get("message"), int) and (int(p["message"]) - offset) <= raw_up_to
            ]
            if not eligible:
                return
            bridge.set_visible_max_entry(active_sb_holder[0], raw_up_to)
            sub_task = {**task, "probes": eligible}
            ck_arms: dict[str, Any] = {}
            for arm in arms:
                qa_res = run_bounded_lookup_qa(
                    runs_dir=runs_dir,
                    bridge=bridge,
                    sandbox_id=active_sb_holder[0],
                    model=model,
                    task=sub_task,
                    system=system,
                    wire_messages=list(ck_wire),
                    arm=arm,
                    budget=budget,
                    replica=f"ck{k_epoch}#{sname}",
                )
                ck_arms[arm] = qa_res
            bridge.set_visible_max_entry(active_sb_holder[0], None)
            checkpoint_evals[str(k_epoch)] = {
                "epoch": k_epoch,
                "raw_up_to": raw_up_to,
                "n_eligible_probes": len(eligible),
                "post_active_tokens": rec_meta.get("post_active_tokens"),
                "under_guard": rec_meta.get("under_research_guard", True),
                "outcome": rec_meta.get("outcome"),
                "arms": ck_arms,
            }

        bridge.open_sandbox = _capturing_open  # type: ignore[method-assign]
        try:
            replayed = replay_task_compaction(
                bridge=bridge,
                task=task,
                model=model,
                strategy=strat,
                trigger_mode="natural-then-end",
                runs_dir=runs_dir,
                replica=f"me_live#{sname}",
                keep_sandbox_open=True,
                precomputed=precomputed,
                checkpoint_epochs=checkpoints,
                on_checkpoint=_eval_at_epoch,
            )
        finally:
            bridge.open_sandbox = orig_open  # type: ignore[method-assign]

        try:
            bridge.set_visible_max_entry(replayed.sandbox_id, None)
            final_arms: dict[str, Any] = {}
            final_cont: dict[str, Any] = {}
            if replayed.failed_reason is not None:
                zero_sc = {p["id"]: 0 for p in (task.get("probes") or [])}
                for arm in arms:
                    final_arms[arm] = {
                        "arm": arm,
                        "scores": zero_sc,
                        "failure": replayed.failed_reason,
                        "cost_usd": 0.0,
                        "elapsed_s": 0.0,
                        "lookup_calls": 0,
                    }
            else:
                for arm in arms:
                    qa_f = run_bounded_lookup_qa(
                        runs_dir=runs_dir,
                        bridge=bridge,
                        sandbox_id=replayed.sandbox_id,
                        model=model,
                        task=task,
                        system=system,
                        wire_messages=list(replayed.final_wire_messages),
                        arm=arm,
                        budget=budget,
                        replica=f"final#{sname}",
                    )
                    if qa_f.get("first_prompt_tokens"):
                        sess_oh = count_o200k(json.dumps(bridge.sessions_openai_tool())) if arm == "lookup" else 0
                        fixed_est = (
                            sum(message_tokens(m) for m in system)
                            + count_o200k(json.dumps(task.get("tools") or []))
                            + sess_oh
                            + message_tokens(_probe_prompt(task.get("probes") or [], arm == "lookup"))
                        )
                        last_post = (
                            int(replayed.epoch_receipts[-1].get("post_active_tokens", replayed.final_active_tokens))
                            if replayed.epoch_receipts
                            else replayed.final_active_tokens
                        )
                        after_delta = max(0, replayed.final_active_tokens - last_post)
                        comp_toks = max(0, int(qa_f["first_prompt_tokens"]) - fixed_est - after_delta)
                        qa_f["measured_history_tokens"] = comp_toks
                        qa_f["measured_window_rate"] = round(comp_toks / max(1, profile.window_tokens), 4)
                        qa_f["measured_under_guard"] = (comp_toks < profile.research_guard_tokens) and replayed.under_research_guard
                    final_arms[arm] = qa_f
                    if run_continuation and task.get("continuation") and arm == "lookup":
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
                            replica=f"cont#{sname}",
                        )
                        if cres is not None:
                            final_cont[arm] = cres
        finally:
            bridge.close_sandbox(replayed.sandbox_id)

        probe_meta = {
            p["id"]: {
                "kind": p.get("kind"),
                "rel_pos": round(max(0, (int(p.get("message") or 0) - offset)) / n_entries, 4),
            }
            for p in (task.get("probes") or [])
        }
        n_handoffs = sum(1 for r in replayed.epoch_receipts if r.get("outcome") == "session-handoff")
        unit_rec = {
            "id": task["id"],
            "scenario": task.get("scenario"),
            "shape": task.get("shape"),
            "model": model,
            "window_tokens": profile.window_tokens,
            "strategy": sname,
            "o200k_h": replayed.total_history_tokens,
            "epochs_compacted": replayed.epochs_compacted,
            "handoff_generations": n_handoffs,
            "under_guard": replayed.under_research_guard,
            "guard_ratio": replayed.guard_ratio,
            "failed_reason": replayed.failed_reason,
            "compaction_cost_usd": replayed.compaction_cost_usd,
            "compaction_elapsed_s": replayed.compaction_elapsed_s,
            "probe_meta": probe_meta,
            "checkpoints": checkpoint_evals,
            "final_arms": final_arms,
            "final_continuation": final_cont,
        }
        lu_sc = (final_arms.get("lookup") or {}).get("scores") or {}
        lu_acc = (sum(lu_sc.values()) / len(lu_sc)) if lu_sc else 0.0
        nl_sc = (final_arms.get("no-lookup") or {}).get("scores") or {}
        nl_acc = (sum(nl_sc.values()) / len(nl_sc)) if nl_sc else 0.0
        with write_lock:
            with out_jsonl.open("a", encoding="utf-8") as fp_out:
                fp_out.write(json.dumps(unit_rec, ensure_ascii=False) + "\n")
            existing_records.append(unit_rec)
            print(
                f"  [{len(existing_records)}/{len(done_keys) + len(pending_jobs)}] {ukey} "
                f"| epochs={replayed.epochs_compacted} (ho={n_handoffs}) "
                f"| guard={replayed.under_research_guard} ({replayed.guard_ratio:.3f}) "
                f"| final_lookup={lu_acc:.3f} | final_nolookup={nl_acc:.3f}",
                flush=True,
            )
        return unit_rec

    try:
        if pending_jobs:
            with ThreadPoolExecutor(max_workers=max(1, threads)) as pool:
                futs = [pool.submit(_run_job, j) for j in pending_jobs]
                for fut in as_completed(futs):
                    fut.result()
    finally:
        for b in opened_bridges:
            b.close()

    summary = summarize_multiepoch_live(existing_records)
    summary_json.parent.mkdir(parents=True, exist_ok=True)
    summary_json.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


def summarize_multiepoch_live(records: list[dict[str, Any]]) -> dict[str, Any]:
    by_group: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for r in records:
        by_group[f"{r['strategy']}@{r['model']}"].append(r)

    out_groups: dict[str, Any] = {}
    for gkey, recs in sorted(by_group.items()):
        arms_present = sorted({a for r in recs for a in (r.get("final_arms") or {}).keys()})
        arm_summaries: dict[str, Any] = {}
        for arm in arms_present:
            unit_guarded, unit_raw, early_guarded, late_guarded = [], [], [], []
            ge10_guarded = []
            ck_buckets: dict[str, list[float]] = collections.defaultdict(list)
            early_paired_at_1_and_10: list[tuple[float, float]] = []
            costs, elapsed_list, lu_calls, ev_hits = [], [], [], []
            cont_passes, restates = [], []

            for r in recs:
                arec = (r.get("final_arms") or {}).get(arm) or {}
                under_g = bool(arec.get("measured_under_guard", r.get("under_guard"))) and (r.get("failed_reason") is None)
                sc = arec.get("scores") or {}
                if not sc:
                    continue
                raw_a = sum(sc.values()) / len(sc)
                g_a = raw_a if under_g else 0.0
                unit_raw.append(raw_a)
                unit_guarded.append(g_a)
                if int(r.get("epochs_compacted") or 0) >= 10:
                    ge10_guarded.append(g_a)

                pmeta = r.get("probe_meta") or {}
                e_ids = [pid for pid, m in pmeta.items() if m.get("rel_pos", 1.0) <= 0.18 and pid in sc]
                l_ids = [pid for pid, m in pmeta.items() if m.get("rel_pos", 0.0) >= 0.45 and pid in sc]
                if e_ids:
                    early_guarded.append((sum(sc[p] for p in e_ids) / len(e_ids)) if under_g else 0.0)
                if l_ids:
                    late_guarded.append((sum(sc[p] for p in l_ids) / len(l_ids)) if under_g else 0.0)

                cks = r.get("checkpoints") or {}
                for ck_k, ck_obj in cks.items():
                    ck_arec = (ck_obj.get("arms") or {}).get(arm) or {}
                    ck_sc = ck_arec.get("scores") or {}
                    if ck_sc:
                        ck_ug = bool(ck_obj.get("under_guard", True)) and (r.get("failed_reason") is None)
                        ck_buckets[f"k={ck_k}"].append((sum(ck_sc.values()) / len(ck_sc)) if ck_ug else 0.0)

                if "1" in cks and ("10" in cks or int(r.get("epochs_compacted") or 0) >= 10):
                    ck1_sc = (((cks["1"].get("arms") or {}).get(arm) or {}).get("scores")) or {}
                    ck10_sc = (
                        (((cks["10"].get("arms") or {}).get(arm) or {}).get("scores"))
                        if "10" in cks
                        else sc
                    )
                    shared = [pid for pid in ck1_sc if pid in ck10_sc]
                    if shared:
                        q1 = (sum(ck1_sc[p] for p in shared) / len(shared)) if bool(cks["1"].get("under_guard", True)) else 0.0
                        q10_ug = bool(cks["10"].get("under_guard", True)) if "10" in cks else under_g
                        q10 = (sum(ck10_sc[p] for p in shared) / len(shared)) if q10_ug else 0.0
                        early_paired_at_1_and_10.append((q1, q10))

                c_usd = float(r.get("compaction_cost_usd") or 0.0) + float(arec.get("cost_usd") or 0.0)
                costs.append(c_usd)
                elapsed_list.append(float(r.get("compaction_elapsed_s") or 0.0) + float(arec.get("elapsed_s") or 0.0))
                lu_calls.append(int(arec.get("lookup_calls") or 0))
                eh = arec.get("evidence_hits") or {}
                if eh:
                    ev_hits.append(sum(1 for v in eh.values() if v) / len(eh))
                crec = (r.get("final_continuation") or {}).get(arm)
                if crec is not None:
                    cont_passes.append(int(crec.get("pass") or 0) if under_g else 0)
                    restates.append(int(crec.get("restatement_needed") or 0))

            beta_10 = None
            q1_paired = None
            q10_paired = None
            if early_paired_at_1_and_10:
                q1_paired = round(statistics.mean(x[0] for x in early_paired_at_1_and_10), 4)
                q10_paired = round(statistics.mean(x[1] for x in early_paired_at_1_and_10), 4)
                beta_10 = round((q10_paired - q1_paired) / 9.0, 5)

            arm_summaries[arm] = {
                "units": len(unit_guarded),
                "units_ge_10_epochs": len(ge10_guarded),
                "mean_epochs": round(statistics.mean(int(r.get("epochs_compacted") or 0) for r in recs), 2),
                "max_epochs": max((int(r.get("epochs_compacted") or 0) for r in recs), default=0),
                "total_handoffs": sum(int(r.get("handoff_generations") or 0) for r in recs),
                "under_guard_rate": round(
                    sum(1 for r in recs if r.get("under_guard") and not r.get("failed_reason")) / max(1, len(recs)), 4
                ),
                "final_guarded_accuracy": round(statistics.mean(unit_guarded), 4) if unit_guarded else None,
                "final_raw_accuracy": round(statistics.mean(unit_raw), 4) if unit_raw else None,
                "ge10_final_guarded_accuracy": round(statistics.mean(ge10_guarded), 4) if ge10_guarded else None,
                "early_constraint_survival_at_final": round(statistics.mean(early_guarded), 4) if early_guarded else None,
                "late_state_accuracy_at_final": round(statistics.mean(late_guarded), 4) if late_guarded else None,
                "checkpoint_curve": {k: round(statistics.mean(v), 4) for k, v in sorted(ck_buckets.items())},
                "paired_same_probe_q_k1": q1_paired,
                "paired_same_probe_q_k10": q10_paired,
                "paired_slope_beta_10": beta_10,
                "continuation_pass_rate": round(statistics.mean(cont_passes), 4) if cont_passes else None,
                "restatement_rate": round(statistics.mean(restates), 4) if restates else None,
                "mean_lookup_calls": round(statistics.mean(lu_calls), 2) if lu_calls else 0.0,
                "evidence_hit_rate": round(statistics.mean(ev_hits), 4) if ev_hits else None,
                "total_s_p50": round(statistics.median(elapsed_list), 2) if elapsed_list else None,
                "mean_unit_usd": round(statistics.mean(costs), 4) if costs else 0.0,
                "sum_usd": round(sum(costs), 4),
            }
        out_groups[gkey] = arm_summaries
    return {"groups": out_groups}


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd")

    p0 = sub.add_parser("stage0")
    p0.add_argument("--repo", type=Path, required=True)
    p0.add_argument("--out", type=Path, default=Path("/data/compaction-r03/stage0-multiepoch.jsonl"))
    p0.add_argument(
        "--summary",
        type=Path,
        default=HERE.parents[1] / "rounds/r03/stage0-kmax-summary.json",
    )

    p1 = sub.add_parser("live-curve")
    p1.add_argument("--tasks", type=Path, required=True)
    p1.add_argument("--ids", type=Path, default=None)
    p1.add_argument("--models", default="deepseek/deepseek-v4.1-flash")
    p1.add_argument("--strategies", required=True)
    p1.add_argument("--arms", default="no-lookup,lookup")
    p1.add_argument("--checkpoints", default="1,5,10")
    p1.add_argument("--no-continuation", action="store_true")
    p1.add_argument("--max-steps", type=int, default=6)
    p1.add_argument("--threads", type=int, default=4)
    p1.add_argument("--runs", type=Path, required=True)
    p1.add_argument("--out", type=Path, required=True)
    p1.add_argument("--summary", type=Path, required=True)

    ap.add_argument("--repo", type=Path, default=None)
    ap.add_argument("--out", type=Path, default=Path("/data/compaction-r03/stage0-multiepoch.jsonl"))
    ap.add_argument(
        "--summary",
        type=Path,
        default=HERE.parents[1] / "rounds/r03/stage0-kmax-summary.json",
    )

    args = ap.parse_args()
    if args.cmd == "live-curve":
        cks = tuple(int(x) for x in args.checkpoints.split(",") if x.strip()) if args.checkpoints.strip() != "none" else ()
        return evaluate_live_multiepoch_curves(
            tasks_path=args.tasks,
            ids_path=args.ids,
            models=[m.strip() for m in args.models.split(",") if m.strip()],
            strategy_names=[s.strip() for s in args.strategies.split(",") if s.strip()],
            arms=[a.strip() for a in args.arms.split(",") if a.strip()],  # type: ignore[misc]
            checkpoints=cks,
            runs_dir=args.runs,
            out_jsonl=args.out,
            summary_json=args.summary,
            run_continuation=not args.no_continuation,
            max_steps=args.max_steps,
            threads=args.threads,
        )

    repo = args.repo
    if repo is None:
        ap.error("--repo is required for stage0")
    args.summary.parent.mkdir(parents=True, exist_ok=True)
    return run_stage0_multiepoch_suite(repo, args.out, args.summary)


if __name__ == "__main__":
    sys.exit(main())
