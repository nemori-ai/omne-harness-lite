from __future__ import annotations

import argparse
import collections
import gzip
import json
import re
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from candidates import CANDIDATE_STRATEGIES  # noqa: E402
from entropy_theory import (  # noqa: E402
    build_reference_table,
    evaluate_online_handoff_sensor,
)
from profiles import ProductBridge  # noqa: E402
from strategies import (  # noqa: E402
    STRATEGIES,
    replay_task_compaction,
    task_to_sandbox_entries,
)

ALL_STRATEGIES = {**STRATEGIES, **CANDIDATE_STRATEGIES}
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
        if "compaction_position" not in rec:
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

        did_handoff = False
        if adaptive_handoff and (sensor.verdict == "handoff-advised" or not under_g):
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
    strategies = ["anchor", "obs-mask-pointer", "tool-evict-pointer", "r5a-epistemic-wz-0llm"]

    out_jsonl.parent.mkdir(parents=True, exist_ok=True)
    agg: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)

    with ProductBridge() as bridge, out_jsonl.open("w", encoding="utf-8") as fp:
        for idx_r, r in enumerate(rows, start=1):
            precomputed = task_to_sandbox_entries(r)
            for m in models:
                for sname in strategies:
                    rec = evaluate_multiepoch_trajectory(bridge, r, m, sname, precomputed, adaptive_handoff=False)
                    fp.write(json.dumps(rec, ensure_ascii=False) + "\n")
                    agg[f"{sname}@{m}"].append(rec)
                rec_inf = evaluate_multiepoch_trajectory(
                    bridge, r, m, "r5a-epistemic-wz-0llm", precomputed, adaptive_handoff=True
                )
                fp.write(json.dumps(rec_inf, ensure_ascii=False) + "\n")
                agg[f"r5a+session-handoff@{m}"].append(rec_inf)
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


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", type=Path, required=True, help="<omne-harness-benchmarks>/compaction")
    ap.add_argument("--out", type=Path, default=Path("/data/compaction-v3/stage0-multiepoch.jsonl"))
    ap.add_argument(
        "--summary",
        type=Path,
        default=HERE.parents[1] / "rounds/r03-multiepoch-upgrade/stage0-kmax-summary.json",
    )
    args = ap.parse_args()
    args.summary.parent.mkdir(parents=True, exist_ok=True)
    return run_stage0_multiepoch_suite(args.repo, args.out, args.summary)


if __name__ == "__main__":
    sys.exit(main())
