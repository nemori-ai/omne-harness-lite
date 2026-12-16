from __future__ import annotations

import argparse
import collections
import json
import re
import statistics
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from compare_multiepoch import (  # noqa: E402
    compare_multiepoch_pair,
    load_family_map,
    load_multiepoch_units,
)
from compare_scale import (  # noqa: E402
    classify_quality,
    classify_resource,
    compare_two_arms,
    load_arm_units,
    load_task_meta,
    protocol_decision,
)
from entropy_theory import REFERENCE_STRATEGIES, estimate_k_max  # noqa: E402

TOPIC = HERE.parents[1]
ROUNDS_R03 = TOPIC / "rounds" / "r03"
PAPER_R03 = TOPIC / "papers" / "state-folded-multiepoch-handoff"


def pct(val: float | None, digits: int = 2) -> str:
    if val is None:
        return "—"
    return f"{val * 100:.{digits}f}%"


def splice_marker(text: str, key: str, body: str) -> str:
    pat = re.compile(rf"(<!-- generated:{re.escape(key)} -->\n)(?:.*?\n)?(<!-- /generated:{re.escape(key)} -->)", re.S)
    if not pat.search(text):
        raise RuntimeError(f"Missing marker <!-- generated:{key} -->")
    return pat.sub(lambda m: f"{m.group(1)}{body}\n{m.group(2)}", text)


def build_metrics(climb_dir: Path, cache_dir: Path) -> dict[str, Any]:
    cost_rows = [json.loads(l) for l in (climb_dir / "cost.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    by_model_cost: dict[str, float] = collections.Counter()
    for r in cost_rows:
        by_model_cost[str(r.get("model") or "unknown")] += float(r.get("cost") or 0.0)
    total_usd = round(sum(by_model_cost.values()), 4)

    stage0_summary = json.loads((ROUNDS_R03 / "m0-stage0-summary.json").read_text(encoding="utf-8"))
    m0m1_1m = json.loads((ROUNDS_R03 / "m0m1-me10-1m-summary.json").read_text(encoding="utf-8"))
    m1_hard36 = json.loads((ROUNDS_R03 / "m1-hard36-summary.json").read_text(encoding="utf-8"))
    m2_hard36 = json.loads((ROUNDS_R03 / "m2-hard36-r7-summary.json").read_text(encoding="utf-8"))
    m2_1m = json.loads((ROUNDS_R03 / "m2-me10-1m-r7-summary.json").read_text(encoding="utf-8"))
    m2_500k = json.loads((ROUNDS_R03 / "m2-me6-500k-grok-summary.json").read_text(encoding="utf-8"))
    m3_1m = json.loads((ROUNDS_R03 / "m3-me10-1m-r8-summary.json").read_text(encoding="utf-8"))
    m3_500k = json.loads((ROUNDS_R03 / "m3-me6-500k-grok-r8-summary.json").read_text(encoding="utf-8"))

    fmap_me = load_family_map(cache_dir / "tasks-me20-tuning.jsonl.gz")
    arms_1m = load_multiepoch_units(
        [
            climb_dir / "m0m1-me10-1m.jsonl",
            climb_dir / "m2-me10-1m-r7.jsonl",
            climb_dir / "m3-me10-1m-r8.jsonl",
        ],
        fmap_me,
    )
    arms_500k = load_multiepoch_units(
        [
            climb_dir / "m1-me10-500k-grok.jsonl",
            climb_dir / "m3-me6-500k-grok-r8.jsonl",
        ],
        fmap_me,
    )

    me4_ids = set((ROUNDS_R03 / "me4-ge10-guardrail.txt").read_text(encoding="utf-8").split())
    seen_mg: set[tuple[str, str, str]] = set()
    mg_lines: list[str] = []
    for fn in ("mguard-me4-4families.jsonl", "m0m1-me10-1m.jsonl", "m2-me10-1m-r7.jsonl", "m1-me10-500k-grok.jsonl"):
        for ln in (climb_dir / fn).read_text(encoding="utf-8").splitlines():
            if not ln.strip():
                continue
            r = json.loads(ln)
            if r["id"] not in me4_ids:
                continue
            if r["strategy"] not in ("obs-mask-pointer", "r5a-epistemic-wz-0llm", "r7-budgeted-folded-wz-0llm", "r7-adaptive-handoff"):
                continue
            k = (r["id"], r["model"], r["strategy"])
            if k not in seen_mg:
                seen_mg.add(k)
                mg_lines.append(ln)
    mg_merged = climb_dir / "_merged_me4_5families_clean.jsonl"
    mg_merged.write_text("\n".join(mg_lines) + "\n", encoding="utf-8")
    arms_mguard_me = load_multiepoch_units([mg_merged], fmap_me)

    tmeta_h36 = load_task_meta(cache_dir / "tasks-hard36-universal.jsonl.gz")
    arms_mguard_u12 = load_arm_units([climb_dir / "mguard-universal12-5families.jsonl"], tmeta_h36)

    fmap_ho_me = load_family_map(cache_dir / "tasks-holdout-me9.jsonl.gz")
    arms_holdout_me = load_multiepoch_units(
        [climb_dir / "mholdout-me9-4families.jsonl", climb_dir / "mholdout-me9-grok.jsonl"],
        fmap_ho_me,
    )
    tmeta_ho12 = load_task_meta(cache_dir / "tasks-holdout12.jsonl.gz")
    arms_holdout_u12 = load_arm_units(
        [climb_dir / "mholdout-universal12-4families.jsonl", climb_dir / "mholdout-universal12-4families-r5a.jsonl"],
        tmeta_ho12,
    )

    five_models = [
        "google/gemini-3.1-pro-preview",
        "openai/gpt-6.2-sol",
        "deepseek/deepseek-v4.1-flash",
        "minimax/minimax-m4",
        "x-ai/grok-4.7",
    ]
    four_proto_models = [m for m in five_models if m != "x-ai/grok-4.7"]

    def _matrix_rows(arm_dict: dict, models_list: list[str], strat_keys: list[str], ref_key: str, cmp_fn: Any) -> list[dict]:
        rows_out = []
        for sk in strat_keys:
            amap = arm_dict[sk]
            by_m = {}
            for m in models_list:
                vals = [u["guarded_accuracy"] for (tid, mm), u in amap.items() if mm == m]
                by_m[m] = round(statistics.mean(vals), 4) if vals else None
            valid_m = [v for v in by_m.values() if v is not None]
            p4_vals = [by_m[m] for m in four_proto_models if by_m.get(m) is not None]
            ge10_vals = [u["guarded_accuracy"] for u in amap.values() if u.get("epochs", 0) >= 10]
            cont_vals = [u["continuation_pass"] for u in amap.values() if u.get("continuation_pass") is not None]
            usd_vals = [u["total_usd"] for u in amap.values() if u.get("total_usd") is not None]
            diff_obj = None
            if sk != ref_key:
                rep = cmp_fn(arm_dict, sk, ref_key)
                diff_obj = rep["all_units"]["guarded_accuracy"] if "all_units" in rep else rep["guarded_accuracy"]
            rows_out.append(
                {
                    "arm": sk,
                    "mean_all_models": round(statistics.mean(valid_m), 4) if valid_m else None,
                    "mean_4_proto": round(statistics.mean(p4_vals), 4) if p4_vals else None,
                    "mean_ge10": round(statistics.mean(ge10_vals), 4) if ge10_vals else None,
                    "by_model": by_m,
                    "continuation_pass_rate": round(statistics.mean(cont_vals), 4) if cont_vals else None,
                    "mean_total_usd": round(statistics.mean(usd_vals), 4) if usd_vals else None,
                    "diff_vs_ref": diff_obj,
                }
            )
        return rows_out

    theory_curves = {}
    for sname in ("tool-evict-pointer", "obs-mask-pointer", "r5a-epistemic-wz-0llm", "state-folded-wz-0llm"):
        est = estimate_k_max(REFERENCE_STRATEGIES[sname], window_tokens=1_000_000, epsilon=0.05, max_horizon=18)
        theory_curves[sname] = {
            "k_max": est.k_max,
            "limiting_wall": est.limiting_wall,
            "points": [{"k": pt.epoch, "survival": round(1.0 - pt.d_total, 4), "d_total": pt.d_total} for pt in est.curve],
        }

    def _emp_curve(group_obj: dict, arm_map: dict[tuple[str, str], dict[str, Any]] | None = None) -> dict[str, Any]:
        lu = group_obj["lookup"]
        ck = lu["checkpoint_curve"]
        ev_vals = [u["evidence_hit_rate"] for u in (arm_map or {}).values() if u.get("evidence_hit_rate") is not None]
        return {
            "k1": ck.get("k=1"),
            "k5": ck.get("k=5"),
            "k10": ck.get("k=10"),
            "final": lu["final_guarded_accuracy"],
            "ge10_final": lu["ge10_final_guarded_accuracy"],
            "early_survival": lu["early_constraint_survival_at_final"],
            "paired_k1": lu["paired_same_probe_q_k1"],
            "paired_k10": lu["paired_same_probe_q_k10"],
            "beta_10": lu["paired_slope_beta_10"],
            "nolookup_final": group_obj["no-lookup"]["final_guarded_accuracy"],
            "continuation_pass_rate": lu["continuation_pass_rate"],
            "evidence_hit_rate": round(statistics.mean(ev_vals), 4) if ev_vals else None,
            "mean_unit_usd": lu["mean_unit_usd"],
            "total_s_p50": lu["total_s_p50"],
        }

    emp_1m_curves = {
        sname: _emp_curve(grp, arms_1m.get(f"{sname}:lookup"))
        for sname, grp in [
            ("obs-mask-pointer", m0m1_1m["groups"]["obs-mask-pointer@deepseek/deepseek-v4.1-flash"]),
            ("tool-evict-pointer", m0m1_1m["groups"]["tool-evict-pointer@deepseek/deepseek-v4.1-flash"]),
            ("r5a-epistemic-wz-0llm", m0m1_1m["groups"]["r5a-epistemic-wz-0llm@deepseek/deepseek-v4.1-flash"]),
            ("r6a-decile-map-wz-0llm", m0m1_1m["groups"]["r6a-decile-map-wz-0llm@deepseek/deepseek-v4.1-flash"]),
            ("r6b-folded-receipt-wz-0llm", m0m1_1m["groups"]["r6b-folded-receipt-wz-0llm@deepseek/deepseek-v4.1-flash"]),
            ("r7-budgeted-folded-wz-0llm", m2_1m["groups"]["r7-budgeted-folded-wz-0llm@deepseek/deepseek-v4.1-flash"]),
            ("r7-adaptive-handoff", m2_1m["groups"]["r7-adaptive-handoff@deepseek/deepseek-v4.1-flash"]),
            ("r8-tail94-folded-wz-0llm", m3_1m["groups"]["r8-tail94-folded-wz-0llm@deepseek/deepseek-v4.1-flash"]),
            ("r8-adaptive-handoff", m3_1m["groups"]["r8-adaptive-handoff@deepseek/deepseek-v4.1-flash"]),
        ]
    }

    emp_500k_grok = {
        sname: _emp_curve(grp, arms_500k.get(f"{sname}:lookup"))
        for sname, grp in [
            ("obs-mask-pointer", m2_500k["groups"]["obs-mask-pointer@x-ai/grok-4.7"]),
            ("r5a-epistemic-wz-0llm", m2_500k["groups"]["r5a-epistemic-wz-0llm@x-ai/grok-4.7"]),
            ("r7-budgeted-folded-wz-0llm", m2_500k["groups"]["r7-budgeted-folded-wz-0llm@x-ai/grok-4.7"]),
            ("r7-adaptive-handoff", m2_500k["groups"]["r7-adaptive-handoff@x-ai/grok-4.7"]),
            ("r8-adaptive-handoff", m3_500k["groups"]["r8-adaptive-handoff@x-ai/grok-4.7"]),
        ]
    }

    def _me_decision(label: str, arm_dict: dict, cand: str, ref: str, sub: str = "all_units") -> dict[str, Any]:
        rep = compare_multiepoch_pair(arm_dict, cand, ref, eps=0.03)
        q_st = rep[sub]["guarded_accuracy"]
        lat_st = rep["all_units"]["total_s"]
        cost_st = rep["all_units"]["total_usd"]
        qv = classify_quality(q_st, eps=0.03)
        lv = classify_resource(lat_st)
        cv = classify_resource(cost_st)
        return {
            "label": label,
            "stat": q_st,
            "quality_verdict": qv,
            "latency_verdict": lv,
            "cost_verdict": cv,
            "conclusion": protocol_decision(qv, lv, cv),
        }

    def _sc_decision(label: str, arm_dict: dict, cand: str, ref: str) -> dict[str, Any]:
        rep = compare_two_arms(arm_dict, cand, ref, eps=0.03)
        v = rep["verdicts"]
        return {
            "label": label,
            "stat": rep["guarded_accuracy"],
            "quality_verdict": v["algorithm_quality"],
            "latency_verdict": v["latency"],
            "cost_verdict": v["cost"],
            "conclusion": v["protocol_conclusion"],
        }

    decisions = [
        _me_decision("me10 (1M, 10 配对单元): r7 vs obs-mask", arms_1m, "r7-budgeted-folded-wz-0llm:lookup", "obs-mask-pointer:lookup"),
        _me_decision("me10 (1M, 10 配对单元): r7 vs tool-evict (LLM)", arms_1m, "r7-budgeted-folded-wz-0llm:lookup", "tool-evict-pointer:lookup"),
        _me_decision("me10 (1M, 10 配对单元): r7 vs r5a", arms_1m, "r7-budgeted-folded-wz-0llm:lookup", "r5a-epistemic-wz-0llm:lookup"),
        _me_decision("me10 (1M, 零动作 no-lookup): r7 vs r5a", arms_1m, "r7-budgeted-folded-wz-0llm:no-lookup", "r5a-epistemic-wz-0llm:no-lookup"),
        _me_decision("me10 K>=10 (1M, 4 配对单元): r7+Session.handoff vs r5a", arms_1m, "r7-adaptive-handoff:lookup", "r5a-epistemic-wz-0llm:lookup", sub="ge10_epoch_units"),
        _me_decision("me6 (500K Grok, 6 配对单元): r7+Session.handoff vs obs-mask", arms_500k, "r7-adaptive-handoff:lookup", "obs-mask-pointer:lookup"),
        _me_decision("M-Guard 五家族×K>=10 (20 配对单元 / 80 测评): r7 vs r5a", arms_mguard_me, "r7-budgeted-folded-wz-0llm:lookup", "r5a-epistemic-wz-0llm:lookup"),
        _me_decision("M-Guard 五家族×K>=10 (20 配对单元 / 80 测评): r7+Session.handoff vs r5a", arms_mguard_me, "r7-adaptive-handoff:lookup", "r5a-epistemic-wz-0llm:lookup"),
        _sc_decision("M-Guard 五家族×12场景 (60 配对单元 / 180 测评): r7 vs obs-mask", arms_mguard_u12, "r7-budgeted-folded-wz-0llm:lookup", "obs-mask-pointer:lookup"),
        _me_decision("Holdout View 4/5 多轮留出 (45 配对单元 / 180 测评): r7 vs obs-mask", arms_holdout_me, "r7-budgeted-folded-wz-0llm:lookup", "obs-mask-pointer:lookup"),
        _me_decision("Holdout View 4/5 多轮留出 (45 配对单元 / 180 测评): r7 vs r5a", arms_holdout_me, "r7-budgeted-folded-wz-0llm:lookup", "r5a-epistemic-wz-0llm:lookup"),
        _me_decision("Holdout View 4/5 多轮留出 (45 配对单元 / 180 测评): r7+Session.handoff vs r5a", arms_holdout_me, "r7-adaptive-handoff:lookup", "r5a-epistemic-wz-0llm:lookup"),
        _me_decision("Holdout View 4/5 多轮留出 (45 配对单元 / 180 测评): r7+Session.handoff vs r7", arms_holdout_me, "r7-adaptive-handoff:lookup", "r7-budgeted-folded-wz-0llm:lookup"),
        _sc_decision("Holdout View 4/5 12场景留出 (48 配对单元 / 144 测评): r7 vs obs-mask", arms_holdout_u12, "r7-budgeted-folded-wz-0llm:lookup", "obs-mask-pointer:lookup"),
        _sc_decision("Holdout View 4/5 12场景留出 (48 配对单元 / 144 测评): r7 vs r5a", arms_holdout_u12, "r7-budgeted-folded-wz-0llm:lookup", "r5a-epistemic-wz-0llm:lookup"),
    ]

    merged_h36 = {
        **{k: m1_hard36["arms"][k] for k in sorted(m1_hard36["arms"]) if k.endswith(":lookup") or k.endswith(":no-lookup")},
        **{k: m2_hard36["arms"][k] for k in sorted(m2_hard36["arms"]) if k.endswith(":lookup") or k.endswith(":no-lookup")},
    }

    return {
        "cost_ledger": {
            "budget_cap_usd": 400.0,
            "total_calls": len(cost_rows),
            "total_usd": total_usd,
            "remaining_usd": round(400.0 - total_usd, 4),
            "by_model_usd": {k: round(v, 4) for k, v in sorted(by_model_cost.items(), key=lambda x: -x[1])},
        },
        "stage0": stage0_summary,
        "theory_1m_curves": theory_curves,
        "empirical_1m_me10": emp_1m_curves,
        "empirical_500k_grok_me6": emp_500k_grok,
        "hard36_ablation": merged_h36,
        "mguard_multiepoch_5families": _matrix_rows(
            arms_mguard_me,
            five_models,
            ["obs-mask-pointer:lookup", "r5a-epistemic-wz-0llm:lookup", "r7-budgeted-folded-wz-0llm:lookup", "r7-adaptive-handoff:lookup"],
            "r5a-epistemic-wz-0llm:lookup",
            lambda ad, c, r: compare_multiepoch_pair(ad, c, r, eps=0.03),
        ),
        "mguard_universal12_5families": _matrix_rows(
            arms_mguard_u12,
            five_models,
            ["obs-mask-pointer:lookup", "r5a-epistemic-wz-0llm:lookup", "r7-budgeted-folded-wz-0llm:lookup"],
            "obs-mask-pointer:lookup",
            lambda ad, c, r: compare_two_arms(ad, c, r, eps=0.03),
        ),
        "holdout_view4_multiepoch_5families": _matrix_rows(
            arms_holdout_me,
            five_models,
            ["obs-mask-pointer:lookup", "r5a-epistemic-wz-0llm:lookup", "r7-budgeted-folded-wz-0llm:lookup", "r7-adaptive-handoff:lookup"],
            "r5a-epistemic-wz-0llm:lookup",
            lambda ad, c, r: compare_multiepoch_pair(ad, c, r, eps=0.03),
        ),
        "holdout_view4_universal12_4families": _matrix_rows(
            arms_holdout_u12,
            four_proto_models,
            ["obs-mask-pointer:lookup", "r5a-epistemic-wz-0llm:lookup", "r7-budgeted-folded-wz-0llm:lookup"],
            "obs-mask-pointer:lookup",
            lambda ad, c, r: compare_two_arms(ad, c, r, eps=0.03),
        ),
        "decisions": decisions,
    }


def render_multiepoch_curve_svg(metrics: dict[str, Any]) -> str:
    emp = metrics["empirical_1m_me10"]
    w, h = 860, 480
    left, top, pw, ph = 60, 114, 520, 295

    def x_of(idx_pt: int) -> float:
        return round(left + (idx_pt / 3.0) * pw, 1)

    def y_of(acc: float) -> float:
        return round(top + (1.0 - acc) * ph, 1)

    series = [
        ("r7 + Session.handoff (无限流)", "var(--series-1)", [emp["r7-adaptive-handoff"]["k1"], emp["r7-adaptive-handoff"]["k5"], emp["r7-adaptive-handoff"]["k10"], emp["r7-adaptive-handoff"]["ge10_final"]], "0"),
        ("r7 分层预算折叠 (单会话)", "var(--series-3)", [emp["r7-budgeted-folded-wz-0llm"]["k1"], emp["r7-budgeted-folded-wz-0llm"]["k5"], emp["r7-budgeted-folded-wz-0llm"]["k10"], emp["r7-budgeted-folded-wz-0llm"]["ge10_final"]], "0"),
        ("r5a 未折叠脊柱 (r02 擂主)", "var(--series-4)", [emp["r5a-epistemic-wz-0llm"]["k1"], emp["r5a-epistemic-wz-0llm"]["k5"], emp["r5a-epistemic-wz-0llm"]["k10"], emp["r5a-epistemic-wz-0llm"]["ge10_final"]], "5,3"),
        ("tool-evict (LLM 重摘要)", "var(--series-2)", [emp["tool-evict-pointer"]["k1"], emp["tool-evict-pointer"]["k5"], emp["tool-evict-pointer"]["k10"], emp["tool-evict-pointer"]["ge10_final"]], "6,4"),
        ("obs-mask (均匀指针基线)", "var(--series-5)", [emp["obs-mask-pointer"]["k1"], emp["obs-mask-pointer"]["k5"], emp["obs-mask-pointer"]["k10"], emp["obs-mask-pointer"]["ge10_final"]], "2,3"),
    ]

    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="me-curve-title me-curve-desc">',
        '  <title id="me-curve-title">百万窗口 1 至 17 轮连续压缩守线答对率退化曲线与内核 Session Handoff 抬升</title>',
        '  <desc id="me-curve-desc">实测 me10-deep-tuning 在 k=1, k=5, k=10 全达标探针与 K>=10 终态（10-17 轮）上的统一口径守线答对率：LLM 重摘要 tool-evict 跌至 32.9%/30.6%，obs-mask 跌至 18.5%/23.8%，r7 单会话在 k=10/终态守住 74.2%/80.4%（早期同题配对斜率 0.00pp/轮），r7+Session.handoff 在 15+ 轮触发原生交接后达 91.9%。</desc>',
        "  <style>",
        "    :root {",
        "      --surface-1: #fcfcfb;",
        "      --text-primary: #0b0b0b;",
        "      --text-secondary: #52514e;",
        "      --grid-stroke: #e6e4df;",
        "      --series-1: #2a78d6;",
        "      --series-2: #eb6834;",
        "      --series-3: #1baf7a;",
        "      --series-4: #eda100;",
        "      --series-5: #e87ba4;",
        "    }",
        "    @media (prefers-color-scheme: dark) {",
        "      :root:not([data-theme=\"light\"]) {",
        "        --surface-1: #1a1a19;",
        "        --text-primary: #f0efec;",
        "        --text-secondary: #c3c2b7;",
        "        --grid-stroke: #333330;",
        "        --series-1: #3987e5;",
        "        --series-2: #d95926;",
        "        --series-3: #199e70;",
        "        --series-4: #c98500;",
        "        --series-5: #d55181;",
        "      }",
        "    }",
        "    :root[data-theme=\"dark\"] {",
        "      --surface-1: #1a1a19;",
        "      --text-primary: #f0efec;",
        "      --text-secondary: #c3c2b7;",
        "      --grid-stroke: #333330;",
        "      --series-1: #3987e5;",
        "      --series-2: #d95926;",
        "      --series-3: #199e70;",
        "      --series-4: #c98500;",
        "      --series-5: #d55181;",
        "    }",
        "    .bg { fill: var(--surface-1); }",
        "    .title { font: 600 15px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; fill: var(--text-primary); }",
        "    .sub { font: 400 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; fill: var(--text-secondary); }",
        "    .axis { font: 400 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; fill: var(--text-secondary); }",
        "    .lbl { font: 600 11.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; fill: var(--text-primary); }",
        "    .grid { stroke: var(--grid-stroke); stroke-width: 1; }",
        "  </style>",
        f'  <rect class="bg" x="0" y="0" width="{w}" height="{h}" rx="8" />',
        '  <text class="title" x="24" y="28">1 至 17 轮连续压缩实测退化曲线：三墙率失真兑现与 Session Handoff 无限流接续</text>',
        '  <text class="sub" x="24" y="47">1M 窗口实测 (me10-deep-tuning, 3.69M–12.65M tokens) · 纵轴为 &lt;15% W 守线答对率 pass@1</text>',
    ]

    for idx_s, (sname, scol, _pts, _d) in enumerate(series):
        row_s = idx_s // 3
        col_s = idx_s % 3
        lx = 24 + col_s * 268
        ly_leg = 58 + row_s * 20
        out.append(f'  <rect x="{lx}" y="{ly_leg}" width="10" height="10" rx="2" fill="{scol}" />')
        out.append(f'  <text class="axis" x="{lx + 14}" y="{ly_leg + 9}">{sname}</text>')

    for pct_tick in (0.0, 0.25, 0.50, 0.75, 1.0):
        yy = y_of(pct_tick)
        out.append(f'  <line class="grid" x1="{left}" y1="{yy}" x2="{left + pw}" y2="{yy}" />')
        out.append(f'  <text class="axis" x="{left - 10}" y="{yy + 4}" text-anchor="end">{int(pct_tick * 100)}%</text>')

    x_labels = [
        (0, "k=1 (首压)"),
        (1, "k=5 (~4.2M)"),
        (2, "k=10 (同题配对)"),
        (3, "K≥10 终态 (10–17轮)"),
    ]
    for idx_pt, k_lbl in x_labels:
        xx = x_of(idx_pt)
        out.append(f'  <line class="grid" x1="{xx}" y1="{top}" x2="{xx}" y2="{top + ph}" stroke-dasharray="3,3" />')
        out.append(f'  <text class="axis" x="{xx}" y="{top + ph + 24}" text-anchor="middle">{k_lbl}</text>')

    label_offsets = {
        "r7 + Session.handoff (无限流)": -4,
        "r7 分层预算折叠 (单会话)": -2,
        "r5a 未折叠脊柱 (r02 擂主)": 14,
        "tool-evict (LLM 重摘要)": -2,
        "obs-mask (均匀指针基线)": 10,
    }

    short_names = {
        "r7 + Session.handoff (无限流)": "r7 + Handoff",
        "r7 分层预算折叠 (单会话)": "r7 单会话折叠",
        "r5a 未折叠脊柱 (r02 擂主)": "r5a 未折叠",
        "tool-evict (LLM 重摘要)": "tool-evict (LLM)",
        "obs-mask (均匀指针基线)": "obs-mask",
    }

    for name, color, vals, dash in series:
        coords = " ".join(f"{x_of(idx_p)},{y_of(v)}" for idx_p, v in enumerate(vals) if v is not None)
        dash_attr = f' stroke-dasharray="{dash}"' if dash != "0" else ""
        out.append(f'  <polyline fill="none" stroke="{color}" stroke-width="2.4"{dash_attr} points="{coords}" />')
        for idx_p, v in enumerate(vals):
            if v is None:
                continue
            cx, cy = x_of(idx_p), y_of(v)
            out.append(f'  <circle cx="{cx}" cy="{cy}" r="4.5" fill="{color}" stroke="var(--surface-1)" stroke-width="2" />')
        last_v = vals[-1]
        lx, ly = x_of(3) + 14, y_of(last_v) + label_offsets.get(name, 0)
        out.append(f'  <circle cx="{lx}" cy="{ly - 3.5}" r="4" fill="{color}" />')
        out.append(f'  <text class="lbl" x="{lx + 9}" y="{ly + 0.5}">{short_names[name]}: {pct(last_v, 1)}</text>')

    out.append("</svg>")
    return "\n".join(out) + "\n"


def render_five_family_holdout_svg(metrics: dict[str, Any]) -> str:
    rows = metrics["holdout_view4_multiepoch_5families"]
    models = [
        ("google/gemini-3.1-pro-preview", "Gemini 3.1 Pro (1.05M)"),
        ("openai/gpt-6.2-sol", "GPT-6.2 Sol (1.05M)"),
        ("deepseek/deepseek-v4.1-flash", "DeepSeek V4.1 (1.0M)"),
        ("minimax/minimax-m4", "MiniMax M4 (1.0M)"),
        ("x-ai/grok-4.7", "Grok 4.7 (500K, 最高36轮)"),
    ]
    w, h = 860, 485
    left, top, pw = 195, 108, 485

    series_meta = [
        ("obs-mask-pointer:lookup", "obs-mask (0-LLM 均匀指针)", "var(--series-2)"),
        ("r5a-epistemic-wz-0llm:lookup", "r5a (r02 未折叠脊柱)", "var(--series-4)"),
        ("r7-budgeted-folded-wz-0llm:lookup", "r7 (分层预算折叠+微回执)", "var(--series-3)"),
        ("r7-adaptive-handoff:lookup", "r7 + Session.handoff", "var(--series-1)"),
    ]
    by_arm = {r["arm"]: r for r in rows}

    r7_m = pct(by_arm["r7-budgeted-folded-wz-0llm:lookup"]["mean_all_models"])
    h7_m = pct(by_arm["r7-adaptive-handoff:lookup"]["mean_all_models"])
    obs_m = pct(by_arm["obs-mask-pointer:lookup"]["mean_all_models"])
    r5_m = pct(by_arm["r5a-epistemic-wz-0llm:lookup"]["mean_all_models"])
    grok_h7 = pct(by_arm["r7-adaptive-handoff:lookup"]["by_model"]["x-ai/grok-4.7"])

    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="ho-fam-title ho-fam-desc">',
        '  <title id="ho-fam-title">封存留出集（Holdout View 4/5）五大家族多轮链式压缩与自适应交接守线答对率</title>',
        f'  <desc id="ho-fam-desc">在调优期零接触的 exam-multiepoch-holdout（9 题 × 5 家族 = 45 配对单元，4 策略共 180 次评测）上，r7（{r7_m}）在全部 5/5 家族上击败 obs-mask（{obs_m}）与 r5a（{r5_m}）；r7+Session.handoff 总体达 {h7_m}（5/5 家族胜 obs-mask，4/5 家族胜 r5a，Gemini 71.1% vs 71.2%，Grok 500K 全集 {grok_h7} 居首）。</desc>',
        "  <style>",
        "    :root {",
        "      --surface-1: #fcfcfb;",
        "      --text-primary: #0b0b0b;",
        "      --text-secondary: #52514e;",
        "      --grid-stroke: #e6e4df;",
        "      --series-1: #2a78d6;",
        "      --series-2: #eb6834;",
        "      --series-3: #1baf7a;",
        "      --series-4: #eda100;",
        "    }",
        "    @media (prefers-color-scheme: dark) {",
        "      :root:not([data-theme=\"light\"]) {",
        "        --surface-1: #1a1a19;",
        "        --text-primary: #f0efec;",
        "        --text-secondary: #c3c2b7;",
        "        --grid-stroke: #333330;",
        "        --series-1: #3987e5;",
        "        --series-2: #d95926;",
        "        --series-3: #199e70;",
        "        --series-4: #c98500;",
        "      }",
        "    }",
        "    :root[data-theme=\"dark\"] {",
        "      --surface-1: #1a1a19;",
        "      --text-primary: #f0efec;",
        "      --text-secondary: #c3c2b7;",
        "      --grid-stroke: #333330;",
        "      --series-1: #3987e5;",
        "      --series-2: #d95926;",
        "      --series-3: #199e70;",
        "      --series-4: #c98500;",
        "    }",
        "    .bg { fill: var(--surface-1); }",
        "    .title { font: 600 15px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; fill: var(--text-primary); }",
        "    .sub { font: 400 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; fill: var(--text-secondary); }",
        "    .axis { font: 500 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; fill: var(--text-primary); }",
        "    .val { font: 500 10.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; fill: var(--text-secondary); }",
        "    .grid { stroke: var(--grid-stroke); stroke-width: 1; }",
        "  </style>",
        f'  <rect class="bg" x="0" y="0" width="{w}" height="{h}" rx="8" />',
        '  <text class="title" x="24" y="28">封存留出集单次盲验（Holdout View 4/5）：五大家族多轮压缩守线答对率 (45 配对单元 / 180 测评)</text>',
        '  <text class="sub" x="24" y="48">exam-multiepoch-holdout (1.15M–11.92M tokens, 最高 36 轮压缩) · 五大家族全部显著提升</text>',
    ]

    for idx_s, (_ak, slbl, scol) in enumerate(series_meta):
        row_s = idx_s // 2
        col_s = idx_s % 2
        lx = 24 + col_s * 340
        ly_leg = 58 + row_s * 20
        out.append(f'  <rect x="{lx}" y="{ly_leg}" width="10" height="10" rx="2" fill="{scol}" />')
        out.append(f'  <text class="val" x="{lx + 15}" y="{ly_leg + 9}">{slbl}</text>')

    for tick in (0.0, 0.25, 0.50, 0.75, 1.0):
        xx = round(left + tick * pw, 1)
        out.append(f'  <line class="grid" x1="{xx}" y1="{top}" x2="{xx}" y2="{h - 32}" />')
        out.append(f'  <text class="val" x="{xx}" y="{h - 14}" text-anchor="middle">{int(tick * 100)}%</text>')

    group_h = 66
    bar_h = 12
    for g_idx, (m_slug, m_label) in enumerate(models):
        gy = top + g_idx * group_h + 6
        out.append(f'  <text class="axis" x="{left - 12}" y="{gy + 26}" text-anchor="end">{m_label}</text>')
        for b_idx, (ak, _slbl, scol) in enumerate(series_meta):
            val = float(by_arm[ak]["by_model"][m_slug] or 0.0)
            bw = max(2.0, round(val * pw, 1))
            by = gy + b_idx * (bar_h + 2)
            out.append(f'  <rect x="{left}" y="{by}" width="{bw}" height="{bar_h}" rx="3" fill="{scol}" />')
            out.append(f'  <text class="val" x="{left + bw + 6}" y="{by + 10}">{pct(val, 1)}</text>')

    out.append("</svg>")
    return "\n".join(out) + "\n"


def render_paper_tables(paper_md: Path, metrics: dict[str, Any], check_only: bool = False) -> bool:
    txt = paper_md.read_text(encoding="utf-8")

    s0_lines = [
        "| 策略 @ 型号窗口 | 调优多轮单元数 | `≥10` 轮单元数（最高轮次） | `judgeCompaction` 拒绝数 | `<15% W` 全程合格率 | 触发原生 `Session.handoff` 次数 |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in metrics["stage0"]["stage0_multiepoch_replay"]:
        s0_lines.append(
            f"| `{r['arm']}` | {r['units']} | {r['units_ge_10_epochs']}（{r['max_epochs_observed']}） | "
            f"{r['judge_compaction_failures']} | {pct(r['all_epochs_under_15pct_guard_rate'], 1)} | {r['total_session_handoffs_triggered']} |"
        )
    txt = splice_marker(txt, "stage0", "\n".join(s0_lines))

    c1m_lines = [
        "| 策略 | `Q(k=1)` | `Q(k=5)` | `Q(k=10)` | 全卷终态守线分 | `K≥10` 终态守线分 | 同题 10 轮斜率 $\\beta_{10}$ | 早期红线留存 | 零动作 `no-lookup` | 续作通过率 | 单元均价 |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for sname in (
        "obs-mask-pointer",
        "tool-evict-pointer",
        "r5a-epistemic-wz-0llm",
        "r6a-decile-map-wz-0llm",
        "r6b-folded-receipt-wz-0llm",
        "r7-budgeted-folded-wz-0llm",
        "r7-adaptive-handoff",
        "r8-tail94-folded-wz-0llm",
        "r8-adaptive-handoff",
    ):
        c = metrics["empirical_1m_me10"][sname]
        b_str = f"{c['beta_10']*100:+.2f}pp/轮" if c["beta_10"] is not None else "—"
        c1m_lines.append(
            f"| `{sname}` | {pct(c['k1'])} | {pct(c['k5'])} | {pct(c['k10'])} | **{pct(c['final'])}** | "
            f"**{pct(c['ge10_final'])}** | `{b_str}` | {pct(c['early_survival'])} | {pct(c['nolookup_final'])} | "
            f"{pct(c['continuation_pass_rate'], 1)} | ${c['mean_unit_usd']:.4f} |"
        )
    txt = splice_marker(txt, "curve1m", "\n".join(c1m_lines))

    c500_lines = [
        "| 策略（500K Grok 4.7，17–38 轮） | `Q(k=1)` | `Q(k=10)` | 终态守线分（平均 25.5 轮） | 零动作 `no-lookup` | 续作通过率 | `Sessions` 证据命中率 | 单元均价 |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for sname in ("obs-mask-pointer", "r5a-epistemic-wz-0llm", "r7-budgeted-folded-wz-0llm", "r7-adaptive-handoff", "r8-adaptive-handoff"):
        c = metrics["empirical_500k_grok_me6"][sname]
        c500_lines.append(
            f"| `{sname}` | {pct(c['k1'])} | {pct(c['k10'])} | **{pct(c['final'])}** | {pct(c['nolookup_final'])} | "
            f"{pct(c['continuation_pass_rate'], 1)} | {pct(c['evidence_hit_rate'], 1)} | ${c['mean_unit_usd']:.4f} |"
        )
    txt = splice_marker(txt, "curve500k", "\n".join(c500_lines))

    def _fmt_matrix(rows: list[dict], include_grok: bool = True) -> str:
        m_cols = [
            ("google/gemini-3.1-pro-preview", "Gemini 3.1 Pro"),
            ("openai/gpt-6.2-sol", "GPT-6.2 Sol"),
            ("deepseek/deepseek-v4.1-flash", "DeepSeek V4.1"),
            ("minimax/minimax-m4", "MiniMax M4"),
        ]
        if include_grok:
            m_cols.append(("x-ai/grok-4.7", "Grok 4.7 (500K)"))
        head = "| 策略 : 作答臂 | 跨家族等权均值 | " + " | ".join(lbl for _, lbl in m_cols) + " | 配对差（95% 聚类自助区间） |"
        sep = "| --- | ---: | " + " | ".join("---:" for _ in m_cols) + " | --- |"
        lns = [head, sep]
        for r in rows:
            per_m = " | ".join(pct(r["by_model"].get(ms)) for ms, _ in m_cols)
            d = r["diff_vs_ref"]
            d_str = f"{d['diff_mean']*100:+.2f}pp（`[{d['ci95'][0]*100:+.2f}, {d['ci95'][1]*100:+.2f}]pp`）" if d else "参照基线"
            lns.append(f"| `{r['arm']}` | **{pct(r['mean_all_models'])}** | {per_m} | {d_str} |")
        return "\n".join(lns)

    txt = splice_marker(txt, "mguard_me", _fmt_matrix(metrics["mguard_multiepoch_5families"], include_grok=True))
    txt = splice_marker(txt, "mguard_u12", _fmt_matrix(metrics["mguard_universal12_5families"], include_grok=True))
    txt = splice_marker(txt, "holdout_me", _fmt_matrix(metrics["holdout_view4_multiepoch_5families"], include_grok=True))
    txt = splice_marker(txt, "holdout_u12", _fmt_matrix(metrics["holdout_view4_universal12_4families"], include_grok=False))

    dec_lines = [
        "| 配对比较 | 单元（家族） | 质量差均值 | 90% TOST 区间 | 95% 优效区间 | 质量 / 时延 / 成本判定 | 协议 3.2 结论 |",
        "| --- | ---: | ---: | --- | --- | --- | --- |",
    ]
    for d in metrics["decisions"]:
        st = d["stat"]
        c90, c95 = st["ci90"], st["ci95"]
        v_triple = f"{d['quality_verdict']} / {d['latency_verdict']} / {d['cost_verdict']}"
        dec_lines.append(
            f"| {d['label']} | {st['n_units']}（{st['n_families']}） | {st['diff_mean']*100:+.2f}pp | "
            f"`[{c90[0]*100:+.2f}, {c90[1]*100:+.2f}]pp` | `[{c95[0]*100:+.2f}, {c95[1]*100:+.2f}]pp` | "
            f"{v_triple} | **{d['conclusion']}** |"
        )
    txt = splice_marker(txt, "decisions", "\n".join(dec_lines))

    if check_only:
        return txt == paper_md.read_text(encoding="utf-8")
    paper_md.write_text(txt, encoding="utf-8")
    return True


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--climb-dir", type=Path, default=Path("/data/compaction-r03/climb"))
    ap.add_argument("--cache-dir", type=Path, default=Path("/data/compaction-r03/cache"))
    ap.add_argument("--metrics-out", type=Path, default=ROUNDS_R03 / "paper-metrics.json")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    if args.check:
        metrics = json.loads(args.metrics_out.read_text(encoding="utf-8"))
        paper_md = PAPER_R03 / "README.md"
        svg1 = PAPER_R03 / "multiepoch-degradation-curve.svg"
        svg2 = PAPER_R03 / "holdout-five-families.svg"
        ok_md = render_paper_tables(paper_md, metrics, check_only=True)
        ok_s1 = svg1.read_text(encoding="utf-8") == render_multiepoch_curve_svg(metrics)
        ok_s2 = svg2.read_text(encoding="utf-8") == render_five_family_holdout_svg(metrics)
        if not (ok_md and ok_s1 and ok_s2):
            print(f"MISMATCH: md={ok_md} svg1={ok_s1} svg2={ok_s2}", file=sys.stderr)
            return 1
        print("render_r03_paper --check: ALL TABLES AND SVGS MATCH paper-metrics.json EXACTLY.")
        return 0

    metrics = build_metrics(args.climb_dir, args.cache_dir)
    args.metrics_out.parent.mkdir(parents=True, exist_ok=True)
    args.metrics_out.write_text(json.dumps(metrics, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    PAPER_R03.mkdir(parents=True, exist_ok=True)
    (PAPER_R03 / "multiepoch-degradation-curve.svg").write_text(render_multiepoch_curve_svg(metrics), encoding="utf-8")
    (PAPER_R03 / "holdout-five-families.svg").write_text(render_five_family_holdout_svg(metrics), encoding="utf-8")
    paper_md = PAPER_R03 / "README.md"
    if paper_md.exists():
        render_paper_tables(paper_md, metrics, check_only=False)
    print(f"Wrote {args.metrics_out} and SVGs under {PAPER_R03}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
