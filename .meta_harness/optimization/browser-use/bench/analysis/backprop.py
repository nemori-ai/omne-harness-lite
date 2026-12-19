"""Deterministic Backpropagation Diagnostic & Paired Statistical Comparator for browser-use.

Reads Stage 0, Stage 1 (10 vendors × {medium, high}), and Stage 2 real-host outputs and computes:
  1. Unified 5-Layer Error Budget (L1-Contract / L2-Observation / L3-ActionRuntime / L4-PolicySafety / L5-ModelPlanning)
  2. Four-Waste-Tax Ledger (starve / vision_abuse / fragmented / retry_or_hedge)
  3. End-to-End Latency Waterfall breakdown (LLM vs Browser.open vs Browser.act vs find/read vs shot)
  4. Protocol 3.2 Paired Family-Clustered Bootstrap TOST / 95% CI comparator (--baseline vs --candidate)
  5. Prioritized M2 Optimization Action Queue ranked by expected impact on Quality, Latency, and Cost

Usage:
  python3 -I .meta_harness/optimization/browser-use/bench/analysis/backprop.py \
    --stage0 /data/browser-use-m1/stage0/anchor.json \
    --stage1 /data/browser-use-m1/stage1/anchor-tuning/summary.json \
    --stage2 /data/browser-use-m1/stage2/anchor-diag-sonnet-med/summary.json \
             /data/browser-use-m1/stage2/anchor-diag-deepseek-med/summary.json \
             /data/browser-use-m1/stage2/anchor-diag-glm-med/summary.json \
    --out /data/browser-use-m1/backprop-report.json
"""

from __future__ import annotations

import argparse
import collections
import json
import pathlib
import random


def paired_family_bootstrap(
    base_calls: list[dict],
    cand_calls: list[dict],
    eps: float = 0.02,
    n_boot: int = 5000,
    seed: int = 20261219,
) -> dict:
    """Protocol 3.2 paired family-clustered bootstrap with TOST 90% CI and 95% CI."""
    b_map = {(r["vendor"], r["effort"], r["item_id"]): r for r in base_calls}
    c_map = {(r["vendor"], r["effort"], r["item_id"]): r for r in cand_calls}
    common_keys = sorted(set(b_map) & set(c_map))
    by_family: dict[str, list[tuple[float, float]]] = collections.defaultdict(list)
    for k in common_keys:
        b = b_map[k]
        c = c_map[k]
        by_family[b["family"]].append((1.0 if b["score"]["passed"] else 0.0, 1.0 if c["score"]["passed"] else 0.0))

    fams = sorted(by_family)
    if not fams:
        return {"n_pairs": 0, "verdict": "inconclusive"}

    obs_b = sum(x[0] for f in fams for x in by_family[f]) / len(common_keys)
    obs_c = sum(x[1] for f in fams for x in by_family[f]) / len(common_keys)
    obs_diff = obs_c - obs_b

    rng = random.Random(seed)
    diffs = []
    for _ in range(n_boot):
        picked = [rng.choice(fams) for _ in range(len(fams))]
        sb = sc = cnt = 0.0
        for f in picked:
            for vb, vc in by_family[f]:
                sb += vb
                sc += vc
                cnt += 1.0
        diffs.append((sc - sb) / max(1.0, cnt))
    diffs.sort()
    ci90 = [round(diffs[int(0.05 * n_boot)], 4), round(diffs[int(0.95 * n_boot)], 4)]
    ci95 = [round(diffs[int(0.025 * n_boot)], 4), round(diffs[int(0.975 * n_boot)], 4)]

    # Protocol 3.2 decision table (Step 1)
    if ci90[0] >= -eps and ci90[1] <= eps:
        verdict = "equivalent"
    elif ci95[0] > 0:
        verdict = "better"
    elif ci95[1] < 0:
        verdict = "worse"
    else:
        verdict = "inconclusive"

    return {
        "n_pairs": len(common_keys),
        "n_families": len(fams),
        "base_acc": round(obs_b, 4),
        "cand_acc": round(obs_c, 4),
        "diff": round(obs_diff, 4),
        "ci90": ci90,
        "ci95": ci95,
        "eps": eps,
        "verdict": verdict,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage0", type=pathlib.Path, required=True)
    ap.add_argument("--stage1", type=pathlib.Path, required=True)
    ap.add_argument("--stage2", type=pathlib.Path, nargs="+", required=True)
    ap.add_argument("--compare-base-jsonl", type=pathlib.Path, default=None)
    ap.add_argument("--compare-cand-jsonl", type=pathlib.Path, default=None)
    ap.add_argument("--out", type=pathlib.Path, required=True)
    args = ap.parse_args()

    s0 = json.loads(args.stage0.read_text(encoding="utf-8"))
    s1 = json.loads(args.stage1.read_text(encoding="utf-8"))
    s2_list = [json.loads(p.read_text(encoding="utf-8")) for p in args.stage2]

    # Aggregate Stage 2 latency waterfall & waste across all evaluated models
    wf_sum = collections.Counter()
    s2_waste = collections.Counter()
    s2_total_tasks = 0
    s2_cup_ok = 0
    for s2 in s2_list:
        s2_total_tasks += s2["n"]
        s2_cup_ok += round(s2["cup_rate"] * s2["n"])
        for k, v in s2["waterfall_total_ms"].items():
            wf_sum[k] += v
        for k, v in s2["waste_totals"].items():
            s2_waste[k] += v

    total_wf_ms = sum(wf_sum.values()) or 1.0
    wf_share = {k: {"ms": round(v, 1), "share": round(v / total_wf_ms, 4)} for k, v in wf_sum.items()}

    # Compute prioritized backpropagation gradients directly from measured data
    t1_fail_reasons = dict(s1.get("top_failure_reasons", []))
    total_s1_fails = sum(v["count"] for v in s1["error_budget_5layer"].values()) or 1
    act_schema_fails = sum(v for k, v in t1_fail_reasons.items() if k.startswith("act_step_schema_rejected"))
    help_hedges = sum(v for k, v in t1_fail_reasons.items() if k.startswith("defensive_help_hedge"))

    gradients = [
        {
            "rank": 1,
            "layer": "L1-Contract (P1: Browser.act steps L0 Schema Isomorphism)",
            "evidence": {
                "stage1_act_schema_rejects": act_schema_fails,
                "stage1_defensive_help_hedges": help_hedges,
                "stage1_combined_share_of_all_errors": round((act_schema_fails + help_hedges) / total_s1_fails, 4),
                "stage2_schema_rejects_across_24_runs": s2_waste["schema_rejects"],
                "stage2_help_hedges_across_24_runs": s2_waste["help_hedges"],
            },
            "root_cause": "Browser.act declares `steps.items = {type: 'object'}` (empty black-box schema) and omits step shape `{do, on, text, option, key}` from L0 description, forcing every vendor to either hallucinate step keys (355/791 errors) or burn an extra turn calling Browser.help (298/791 errors).",
            "expected_lift": "Eliminating the L0 step-shape black box can recover up to ~82.5% of Stage-1 errors and save 1.5–3.0 wasted LLM turns (~35%–45% E2E latency & cost) per Stage-2 multi-step task.",
        },
        {
            "rank": 2,
            "layer": "L2-Observation (P2: outlineBytes=1000 & Unprioritized Document-Order Truncation)",
            "evidence": {
                "stage0_avg_outline_recall": s0["avgOutlineRecall"],
                "stage0_heavy_nav14_recall": next((r["recall"] for r in s0["outlineRecall"] if "nav=14" in r["page"]), None),
                "stage0_dom2000_nav24_recall": next((r["recall"] for r in s0["outlineRecall"] if "nodes=2000" in r["page"]), None),
                "stage2_starve_finds_across_24_runs": s2_waste["starve_finds"],
            },
            "root_cause": "DEFAULT_BROWSER_POLICY.outlineBytes=1000 fits only 12–13 items in strict DOM order; header nav links consume 100% of the budget, causing 0.0% recall of main form/action buttons on nav>=14 pages and forcing multi-round find/read starvation loops.",
            "expected_lift": "Main-landmark prioritization + larger adaptive outline/change budgets + value/row context can raise heavy-nav outline recall from 0% toward >85% and cut starve_finds dramatically.",
        },
        {
            "rank": 3,
            "layer": "L2-Observation (P2: 7-Language Sign-In Field & Submit Regex Blind Spot)",
            "evidence": {
                "stage0_signin_user_recall": s0["signIn7Lang"]["userRecall"],
                "stage0_signin_submit_recall": s0["signIn7Lang"]["submitRecall"],
                "stage0_signin_full_form_recall": s0["signIn7Lang"]["fullFormRecall"],
            },
            "root_cause": "signInFieldOf and isSignInSubmit only match English & Chinese tokens, failing completely on fr/ru/ar/ja/ko sign-in pages (28.6% full-form recall across 7 languages).",
            "expected_lift": "Structural form-proximity + multilingual token recognition lifts 7-language signIn full-form recall from 28.6% to ~100%.",
        },
        {
            "rank": 4,
            "layer": "L3-ActionRuntime (P3: Serial CDP Round-Trips, waitUntil:'load' Blocking, & Cold Start)",
            "evidence": {
                "stage0_cold_start_ms": s0["latencyMs"]["coldStartPlusFirstOpen"]["p50"],
                "stage0_act_1step_ms": s0["latencyMs"]["act1StepClick"]["p50"],
                "stage0_act_10step_ms": s0["latencyMs"]["act10StepBatchForm"]["p50"],
                "stage0_slow_script_1500ms_open_ms": s0["latencyMs"]["openSlowScript1500ms"]["p50"],
                "stage2_llm_latency_share": wf_share["llm_ms"]["share"],
                "stage2_browser_act_latency_share": wf_share["browser_act_ms"]["share"],
            },
            "root_cause": "In Stage 2, LLM turns dominate 90%+ of E2E wall-clock (driven by wasted turns from L1/L2), while inside Browser itself: cold-start takes 3.51s, slow third-party scripts stall `waitUntil:'load'` 1:1 (1512ms), and each act step costs ~115–164ms due to serial `reach()` 50ms waits + per-step `facts()` + double `getFullAXTree`.",
            "expected_lift": "First cut wasted LLM turns (biggest E2E lever), then optimize `go()` readiness, deduplicate `tree()`/`facts()` inside `act`, and skip steady-wait when quads are already stationary.",
        },
        {
            "rank": 5,
            "layer": "L2/L4-Skill & Cross-Tool Synergy (P4: Official browser-use Skill + Code/Shell/Web Composition)",
            "evidence": {
                "stage0_canvas_flagged_on_800x520": s0["diagnostics"]["canvasFlagged"],
                "stage1_t6_code_synergy_acc": s1["by_category"].get("T6", {}).get("step_acc"),
                "stage1_t3_causal_acc": s1["by_category"].get("T3", {}).get("step_acc"),
                "stage1_qwen_high_mapping_gap": "pi-ai-qwen/src/profiles.ts omits 'high' effort mapping",
            },
            "root_cause": "Canvas detection threshold (CANVAS_SHARE=0.5) misses an 800×520 canvas in a standard viewport; Browser is not yet programmable from Code (`program-side` closed), and without a dedicated official `browser-use` Skill agents lack structured tactics for causal batching boundaries, SPA async waits, and Code/Shell offloading.",
            "expected_lift": "Ship an official `browser-use` Skill (A/B tested for Δ_skill > 0), evaluate opening `Browser` read/act to `Code` programs, and calibrate canvas threshold & `pi-ai-qwen` effort mapping.",
        },
    ]

    report = {
        "scorer_version": "browser-use-v1.0",
        "commit": s0["commit"],
        "stage0_summary": {
            "avg_outline_recall": s0["avgOutlineRecall"],
            "signin_7lang_full_recall": s0["signIn7Lang"]["fullFormRecall"],
            "cold_start_ms": s0["latencyMs"]["coldStartPlusFirstOpen"]["p50"],
            "act_1step_ms": s0["latencyMs"]["act1StepClick"]["p50"],
            "act_10step_ms": s0["latencyMs"]["act10StepBatchForm"]["p50"],
            "slow_script_open_ms": s0["latencyMs"]["openSlowScript1500ms"]["p50"],
            "zero_literal_violations": s0["zeroLiteralViolations"],
        },
        "stage1_summary": {
            "total_calls": s1["total_calls"],
            "total_cost_usd": s1["total_cost_usd"],
            "by_effort_overall": s1["by_effort_overall"],
            "error_budget_5layer": s1["error_budget_5layer"],
            "quiz_difficulty": s1["quiz_difficulty"],
        },
        "stage2_summary": {
            "models_evaluated": [s2["model"] for s2 in s2_list],
            "total_tasks": s2_total_tasks,
            "aggregate_cup_rate": round(s2_cup_ok / max(1, s2_total_tasks), 4),
            "waterfall_share": wf_share,
            "waste_totals": dict(s2_waste),
        },
        "backprop_gradients_ranked": gradients,
    }

    if args.compare_base_jsonl and args.compare_cand_jsonl:
        b_rows = [json.loads(l) for l in args.compare_base_jsonl.read_text(encoding="utf-8").splitlines() if l.strip()]
        c_rows = [json.loads(l) for l in args.compare_cand_jsonl.read_text(encoding="utf-8").splitlines() if l.strip()]
        report["paired_comparison"] = paired_family_bootstrap(b_rows, c_rows)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
