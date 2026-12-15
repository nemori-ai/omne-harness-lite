from __future__ import annotations

import argparse
import collections
import gzip
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOPIC = HERE.parents[1]
sys.path.insert(0, str(HERE))
from compare_scale import (  # noqa: E402
    classify_quality,
    classify_resource,
    cluster_bootstrap_diff,
    compute_solvability,
    load_arm_units,
    load_task_meta,
    protocol_decision,
)
from scale_eval import summarize_scale_results  # noqa: E402


def build_stage0(stage0_jsonl: Path) -> dict:
    by_s: dict[str, list[dict]] = collections.defaultdict(list)
    for line in stage0_jsonl.read_text(encoding="utf-8").splitlines():
        if line.strip():
            r = json.loads(line)
            by_s[r["strategy"]].append(r)
    out = {}
    for sname in ("anchor", "anchor-10pct", "tool-evict-pointer", "obs-mask-pointer"):
        rs = by_s[sname]
        assert len(rs) == 888, f"Expected 888 Stage-0 units for {sname}, got {len(rs)}"
        out[sname] = {
            "units": len(rs),
            "failures": sum(1 for r in rs if r.get("failed_reason")),
            "mean_epochs": round(sum(int(r["epochs"]) for r in rs) / len(rs), 4),
            "max_epochs": max(int(r["epochs"]) for r in rs),
            "mean_guard_ratio": round(sum(float(r["guard_ratio"]) for r in rs) / len(rs), 4),
            "guard_ok": sum(1 for r in rs if r.get("under_guard") and not r.get("failed_reason")),
        }
    return {"strategies": out}


def _arm_row(round_id: str, arm: str, slice_label: str, summary_obj: dict, verdict: str) -> dict:
    a = summary_obj["arms"][arm]
    return {
        "round": round_id,
        "arm": arm,
        "slice": slice_label,
        "units": a["units"],
        "guarded_accuracy": a["guarded_accuracy"],
        "raw_accuracy": a["raw_accuracy"],
        "under_guard_rate": a["under_guard_rate"],
        "continuation_pass_rate": a["continuation_pass_rate"],
        "evidence_hit_rate": a["evidence_hit_rate"],
        "compaction_s_p50": a["compaction_s_p50"],
        "total_s_p50": a["total_s_p50"],
        "mean_total_usd": a["mean_total_usd"],
        "verdict": verdict,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs-dir", type=Path, default=TOPIC.parents[2] / "tmp/compaction-scale/runs")
    ap.add_argument("--climb-dir", type=Path, default=TOPIC.parents[2] / "tmp/compaction-scale/climb")
    ap.add_argument("--out", type=Path, default=TOPIC / "rounds/r02/paper-metrics.json")
    args = ap.parse_args()

    stage0 = build_stage0(args.runs_dir / "stage0-600k-v2.jsonl")

    r0_sum = summarize_scale_results(args.climb_dir / "r0-dev24-results.jsonl")
    r1_sum = summarize_scale_results(args.climb_dir / "r1-dev24-results.jsonl")
    r2_sum = summarize_scale_results(args.climb_dir / "r2-ablation-dev24-results.jsonl")
    r3_sum = summarize_scale_results(args.climb_dir / "r3-scale32extra-results.jsonl")
    r4a_sum = summarize_scale_results(args.climb_dir / "r4a-scale32extra-results.jsonl")
    r4b_sum = summarize_scale_results(args.climb_dir / "r4b-hard36-results.jsonl")
    r5a_sum = summarize_scale_results(args.climb_dir / "r5a-hard36-results.jsonl")
    r6_sum = summarize_scale_results(args.climb_dir / "r6-guardrail6m-results.jsonl")
    r7_path = args.climb_dir / "r7-holdout4m-results.jsonl"
    r7_sum = summarize_scale_results(r7_path) if r7_path.exists() else None

    rounds = [
        _arm_row("R0", "anchor:lookup", "dev24 (24) × DeepSeek V4.1", r0_sum, "锚点（越 15% 守线）"),
        _arm_row("R0", "anchor-10pct:lookup", "dev24 (24) × DeepSeek V4.1", r0_sum, "合规散文基线"),
        _arm_row("R0", "obs-mask-pointer:lookup", "dev24 (24) × DeepSeek V4.1", r0_sum, "0-LLM 机械基线"),
        _arm_row("R0", "tool-evict-pointer:lookup", "dev24 (24) × DeepSeek V4.1", r0_sum, "LLM 摘要+指针基线"),
        _arm_row("R1a", "r1a-syntax-obsmask:lookup", "dev24 (24) × DeepSeek V4.1", r1_sum, "单轴验证：语法卡"),
        _arm_row("R1b", "r1b-wyner-ziv-0llm:lookup", "dev24 (24) × DeepSeek V4.1", r1_sum, "单轴验证：BM25 地图"),
        _arm_row("R1c", "r1c-spine-wz-0llm:lookup", "dev24 (24) × DeepSeek V4.1", r1_sum, "0-LLM 推理脊柱+地图"),
        _arm_row("R2", "r2b-hybrid-spine-ledger:lookup", "dev24 (24) × DeepSeek V4.1", r2_sum, "不采纳（LLM 挤占脊柱）"),
        _arm_row("R3", "obs-mask-pointer:lookup", "scale32-extra 盲测 (25) × DeepSeek V4.1", r3_sum, "未见超长基线"),
        _arm_row("R3", "tool-evict-pointer:lookup", "scale32-extra 盲测 (25) × DeepSeek V4.1", r3_sum, "未见超长 LLM 基线"),
        _arm_row("R3", "r1c-spine-wz-0llm:lookup", "scale32-extra 盲测 (25) × DeepSeek V4.1", r3_sum, "暴露百轮对话 65.5% 缺口"),
        _arm_row("R4a", "r4a-user-spine-wz-0llm:lookup", "scale32-extra 盲测 (25) × DeepSeek V4.1", r4a_sum, "修复多子会话（+15.93pp）"),
        _arm_row("R4b", "anchor:lookup", "hard36 全场景行为卷 (36) × DeepSeek V4.1", r4b_sum, "锚点（越 15% 守线）"),
        _arm_row("R4b", "obs-mask-pointer:lookup", "hard36 全场景行为卷 (36) × DeepSeek V4.1", r4b_sum, "0-LLM 机械基线"),
        _arm_row("R4b", "tool-evict-pointer:lookup", "hard36 全场景行为卷 (36) × DeepSeek V4.1", r4b_sum, "LLM 摘要+指针基线"),
        _arm_row("R4b", "r4a-user-spine-wz-0llm:lookup", "hard36 全场景行为卷 (36) × DeepSeek V4.1", r4b_sum, "暴露跨会话归因与语种盲区"),
        _arm_row("R5a", "r5a-epistemic-wz-0llm:lookup", "hard36 全场景行为卷 (36) × DeepSeek V4.1", r5a_sum, "调优胜出（显著胜 obs-mask；快且省于 tool-evict）"),
        _arm_row("R6", "obs-mask-pointer:lookup", "guardrail12 (12 场景 × 6 家族 = 72)", r6_sum, "六家族链式基线"),
        _arm_row("R6", "r5a-epistemic-wz-0llm:lookup", "guardrail12 (12 场景 × 6 家族 = 72)", r6_sum, "采纳（6/6 家族全正，+12.13pp）"),
    ]
    if r7_sum is not None:
        rounds.extend(
            [
                _arm_row("R7", "obs-mask-pointer:lookup", "holdout12 封存留出 (12 场景 × 4 家族 = 48)", r7_sum, "封存留出基线（View 3/5）"),
                _arm_row("R7", "r5a-epistemic-wz-0llm:lookup", "holdout12 封存留出 (12 场景 × 4 家族 = 48)", r7_sum, "封存留出确认（胜 anchor 上界；比 obs-mask 省 39.3%）"),
            ]
        )

    tmeta_pinned = load_task_meta(args.runs_dir / "tasks-pinned-v2.jsonl.gz")
    dev_arms = load_arm_units(
        [
            args.climb_dir / "r0-dev24-results.jsonl",
            args.climb_dir / "r1-dev24-results.jsonl",
            args.climb_dir / "r2-ablation-dev24-results.jsonl",
        ],
        tmeta_pinned,
    )

    def _step0_err(arm_key: str) -> float:
        u = list(dev_arms[arm_key].values())
        return round(sum(x["first_step_err"] for x in u) / max(1, len(u)), 4)

    ablation = [
        {
            "name": "r1c-spine-wz-0llm",
            "removed": "无（完整三部件：语法卡 + 原样推理脊柱 + BM25 地图）",
            "lookup_guarded": r1_sum["arms"]["r1c-spine-wz-0llm:lookup"]["guarded_accuracy"],
            "nolookup_guarded": r1_sum["arms"]["r1c-spine-wz-0llm:no-lookup"]["guarded_accuracy"],
            "first_step_err": _step0_err("r1c-spine-wz-0llm:lookup"),
            "evidence_hit_rate": r1_sum["arms"]["r1c-spine-wz-0llm:lookup"]["evidence_hit_rate"],
            "mean_total_usd": r1_sum["arms"]["r1c-spine-wz-0llm:lookup"]["mean_total_usd"],
            "note": "完整零模型调用基点（续作 81.8%，单价最低）",
        },
        {
            "name": "ablate-no-syntax",
            "removed": "拿掉 `Sessions` 包裹调用语法卡",
            "lookup_guarded": r2_sum["arms"]["ablate-no-syntax:lookup"]["guarded_accuracy"],
            "nolookup_guarded": r2_sum["arms"]["ablate-no-syntax:no-lookup"]["guarded_accuracy"],
            "first_step_err": _step0_err("ablate-no-syntax:lookup"),
            "evidence_hit_rate": r2_sum["arms"]["ablate-no-syntax:lookup"]["evidence_hit_rate"],
            "mean_total_usd": r2_sum["arms"]["ablate-no-syntax:lookup"]["mean_total_usd"],
            "note": "首轮 `Sessions` 报错率从 4.2% 飙升至 66.7%，纯对话掉 5.0pp",
        },
        {
            "name": "ablate-no-bm25-map",
            "removed": "拿掉子会话/时间片 BM25 字面锚点地图",
            "lookup_guarded": r2_sum["arms"]["ablate-no-bm25-map:lookup"]["guarded_accuracy"],
            "nolookup_guarded": r2_sum["arms"]["ablate-no-bm25-map:no-lookup"]["guarded_accuracy"],
            "first_step_err": _step0_err("ablate-no-bm25-map:lookup"),
            "evidence_hit_rate": r2_sum["arms"]["ablate-no-bm25-map:lookup"]["evidence_hit_rate"],
            "mean_total_usd": r2_sum["arms"]["ablate-no-bm25-map:lookup"]["mean_total_usd"],
            "note": "多子会话对话掉 5.7pp，续作通过率掉至 72.7%",
        },
        {
            "name": "ablate-no-spine (r1b)",
            "removed": "拿掉跨轮次原样推理脊柱",
            "lookup_guarded": r1_sum["arms"]["r1b-wyner-ziv-0llm:lookup"]["guarded_accuracy"],
            "nolookup_guarded": r1_sum["arms"]["r1b-wyner-ziv-0llm:no-lookup"]["guarded_accuracy"],
            "first_step_err": _step0_err("r1b-wyner-ziv-0llm:lookup"),
            "evidence_hit_rate": r1_sum["arms"]["r1b-wyner-ziv-0llm:lookup"]["evidence_hit_rate"],
            "mean_total_usd": r1_sum["arms"]["r1b-wyner-ziv-0llm:lookup"]["mean_total_usd"],
            "note": "损失 -2.87pp，续作掉至 72.7%，查回成本增 +50%",
        },
        {
            "name": "r2b-hybrid-spine-ledger",
            "removed": "在纯对话上额外叠加 LLM 状态账本摘要",
            "lookup_guarded": r2_sum["arms"]["r2b-hybrid-spine-ledger:lookup"]["guarded_accuracy"],
            "nolookup_guarded": r2_sum["arms"]["r2b-hybrid-spine-ledger:no-lookup"]["guarded_accuracy"],
            "first_step_err": _step0_err("r2b-hybrid-spine-ledger:lookup"),
            "evidence_hit_rate": r2_sum["arms"]["r2b-hybrid-spine-ledger:lookup"]["evidence_hit_rate"],
            "mean_total_usd": r2_sum["arms"]["r2b-hybrid-spine-ledger:lookup"]["mean_total_usd"],
            "note": "LLM 摘要挤占原样预算反降 -1.87pp、p90 压缩慢 +37.2s（剔除）",
        },
    ]

    tmeta_hard = load_task_meta(args.runs_dir / "tasks-hard36-universal.jsonl.gz")
    r6_arms = load_arm_units([args.climb_dir / "r6-guardrail6m-results.jsonl"], tmeta_hard)
    models_6 = [
        "google/gemini-3.1-pro-preview",
        "openai/gpt-6.2-sol",
        "deepseek/deepseek-v4.1-flash",
        "minimax/minimax-m4",
        "moonshotai/kimi-k3",
        "x-ai/grok-4.7",
    ]
    st_r6 = cluster_bootstrap_diff(r6_arms["r5a-epistemic-wz-0llm:lookup"], r6_arms["obs-mask-pointer:lookup"], "guarded_accuracy")
    assert st_r6 is not None

    def _per_model_means(arm_map: dict, mlist: list[str]) -> dict[str, float | None]:
        out_m: dict[str, float | None] = {}
        for m in mlist:
            vals = [u["guarded_accuracy"] for (tid, mod), u in arm_map.items() if mod == m]
            out_m[m] = round(sum(vals) / len(vals), 4) if vals else None
        return out_m

    guardrail_rows = [
        {
            "arm": "obs-mask-pointer:lookup (R6 调优护栏)",
            "mean_guarded": r6_sum["arms"]["obs-mask-pointer:lookup"]["guarded_accuracy"],
            "by_model": _per_model_means(r6_arms["obs-mask-pointer:lookup"], models_6),
            "continuation_pass_rate": r6_sum["arms"]["obs-mask-pointer:lookup"]["continuation_pass_rate"],
            "mean_total_usd": r6_sum["arms"]["obs-mask-pointer:lookup"]["mean_total_usd"],
            "diff_mean": 0.0,
            "paired_ci95": None,
            "conclusion": "0-LLM 机械基线",
        },
        {
            "arm": "r5a-epistemic-wz-0llm:lookup (R6 调优护栏)",
            "mean_guarded": r6_sum["arms"]["r5a-epistemic-wz-0llm:lookup"]["guarded_accuracy"],
            "by_model": _per_model_means(r6_arms["r5a-epistemic-wz-0llm:lookup"], models_6),
            "continuation_pass_rate": r6_sum["arms"]["r5a-epistemic-wz-0llm:lookup"]["continuation_pass_rate"],
            "mean_total_usd": r6_sum["arms"]["r5a-epistemic-wz-0llm:lookup"]["mean_total_usd"],
            "diff_mean": st_r6["diff_mean"],
            "paired_ci95": st_r6["ci95"],
            "conclusion": "采纳（6/6 家族全正，省 23.3%）",
        },
    ]

    if r7_sum is not None:
        r7_arms = load_arm_units([r7_path], tmeta_pinned)
        st_r7 = cluster_bootstrap_diff(r7_arms["r5a-epistemic-wz-0llm:lookup"], r7_arms["obs-mask-pointer:lookup"], "guarded_accuracy")
        assert st_r7 is not None
        guardrail_rows.extend(
            [
                {
                    "arm": "obs-mask-pointer:lookup (R7 封存留出)",
                    "mean_guarded": r7_sum["arms"]["obs-mask-pointer:lookup"]["guarded_accuracy"],
                    "by_model": _per_model_means(r7_arms["obs-mask-pointer:lookup"], models_6),
                    "continuation_pass_rate": r7_sum["arms"]["obs-mask-pointer:lookup"]["continuation_pass_rate"],
                    "mean_total_usd": r7_sum["arms"]["obs-mask-pointer:lookup"]["mean_total_usd"],
                    "diff_mean": 0.0,
                    "paired_ci95": None,
                    "conclusion": "封存留出基线（View 3/5）",
                },
                {
                    "arm": "r5a-epistemic-wz-0llm:lookup (R7 封存留出)",
                    "mean_guarded": r7_sum["arms"]["r5a-epistemic-wz-0llm:lookup"]["guarded_accuracy"],
                    "by_model": _per_model_means(r7_arms["r5a-epistemic-wz-0llm:lookup"], models_6),
                    "continuation_pass_rate": r7_sum["arms"]["r5a-epistemic-wz-0llm:lookup"]["continuation_pass_rate"],
                    "mean_total_usd": r7_sum["arms"]["r5a-epistemic-wz-0llm:lookup"]["mean_total_usd"],
                    "diff_mean": st_r7["diff_mean"],
                    "paired_ci95": st_r7["ci95"],
                    "conclusion": "胜 anchor 上界；对 obs-mask 质量量不准、成本省 39.3%",
                },
            ]
        )

    chart_groups = [
        {
            "label": "dev24 跨尺度卷 (n=24)",
            "bars": [
                {"slot": 0, "value": r0_sum["arms"]["anchor:lookup"]["guarded_accuracy"], "annotation": f"{r0_sum['arms']['anchor:lookup']['guarded_accuracy']*100:.2f}% (anchor 越 15% 线, p50 57.4s)"},
                {"slot": 1, "value": r0_sum["arms"]["obs-mask-pointer:lookup"]["guarded_accuracy"], "annotation": f"{r0_sum['arms']['obs-mask-pointer:lookup']['guarded_accuracy']*100:.2f}% (obs-mask, p50 17.7s)"},
                {"slot": 2, "value": r0_sum["arms"]["tool-evict-pointer:lookup"]["guarded_accuracy"], "annotation": f"{r0_sum['arms']['tool-evict-pointer:lookup']['guarded_accuracy']*100:.2f}% (tool-evict LLM, p50 52.0s)"},
                {"slot": 3, "value": r1_sum["arms"]["r1c-spine-wz-0llm:lookup"]["guarded_accuracy"], "annotation": f"{r1_sum['arms']['r1c-spine-wz-0llm:lookup']['guarded_accuracy']*100:.2f}% (0-LLM 脊柱+地图, p50 12.0s)"},
            ],
        },
        {
            "label": "scale32 未见超长卷 (n=25)",
            "bars": [
                {"slot": 1, "value": r3_sum["arms"]["obs-mask-pointer:lookup"]["guarded_accuracy"], "annotation": f"{r3_sum['arms']['obs-mask-pointer:lookup']['guarded_accuracy']*100:.2f}% (obs-mask, p50 26.5s)"},
                {"slot": 2, "value": r3_sum["arms"]["tool-evict-pointer:lookup"]["guarded_accuracy"], "annotation": f"{r3_sum['arms']['tool-evict-pointer:lookup']['guarded_accuracy']*100:.2f}% (tool-evict LLM, p50 57.9s)"},
                {"slot": 3, "value": r4a_sum["arms"]["r4a-user-spine-wz-0llm:lookup"]["guarded_accuracy"], "annotation": f"{r4a_sum['arms']['r4a-user-spine-wz-0llm:lookup']['guarded_accuracy']*100:.2f}% (r4a 用户账本+地图, p50 16.2s)"},
            ],
        },
        {
            "label": "hard36 12场景7语种行为卷",
            "bars": [
                {"slot": 0, "value": r4b_sum["arms"]["anchor:lookup"]["guarded_accuracy"], "annotation": f"{r4b_sum['arms']['anchor:lookup']['guarded_accuracy']*100:.2f}% (anchor, p50 62.0s, $0.137)"},
                {"slot": 1, "value": r4b_sum["arms"]["obs-mask-pointer:lookup"]["guarded_accuracy"], "annotation": f"{r4b_sum['arms']['obs-mask-pointer:lookup']['guarded_accuracy']*100:.2f}% (obs-mask, p50 21.9s, $0.039)"},
                {"slot": 2, "value": r4b_sum["arms"]["tool-evict-pointer:lookup"]["guarded_accuracy"], "annotation": f"{r4b_sum['arms']['tool-evict-pointer:lookup']['guarded_accuracy']*100:.2f}% (tool-evict LLM, p50 54.8s, $0.076)"},
                {"slot": 3, "value": r5a_sum["arms"]["r5a-epistemic-wz-0llm:lookup"]["guarded_accuracy"], "annotation": f"{r5a_sum['arms']['r5a-epistemic-wz-0llm:lookup']['guarded_accuracy']*100:.2f}% (r5a 认知归因+全用户账本, p50 16.1s, $0.042)"},
            ],
        },
        {
            "label": "R6 六家族×12场景 (n=72)",
            "bars": [
                {"slot": 1, "value": r6_sum["arms"]["obs-mask-pointer:lookup"]["guarded_accuracy"], "annotation": f"{r6_sum['arms']['obs-mask-pointer:lookup']['guarded_accuracy']*100:.2f}% (obs-mask, $0.318/单元)"},
                {"slot": 3, "value": r6_sum["arms"]["r5a-epistemic-wz-0llm:lookup"]["guarded_accuracy"], "annotation": f"{r6_sum['arms']['r5a-epistemic-wz-0llm:lookup']['guarded_accuracy']*100:.2f}% (r5a +12.13pp, 6/6 家族全正, $0.244/单元)"},
            ],
        },
    ]
    if r7_sum is not None:
        chart_groups.append(
            {
                "label": "R7 封存留出集 (n=48)",
                "bars": [
                    {"slot": 1, "value": r7_sum["arms"]["obs-mask-pointer:lookup"]["guarded_accuracy"], "annotation": f"{r7_sum['arms']['obs-mask-pointer:lookup']['guarded_accuracy']*100:.2f}% (obs-mask 封存留出基线)"},
                    {"slot": 3, "value": r7_sum["arms"]["r5a-epistemic-wz-0llm:lookup"]["guarded_accuracy"], "annotation": f"{r7_sum['arms']['r5a-epistemic-wz-0llm:lookup']['guarded_accuracy']*100:.2f}% (r5a 封存留出单次终验 View 3/5)"},
                ],
            }
        )

    tmap_hard = {
        json.loads(ln)["id"]: json.loads(ln)
        for ln in gzip.open(args.runs_dir / "tasks-hard36-universal.jsonl.gz", "rt", encoding="utf-8")
        if ln.strip()
    }
    r4b_by_id = {json.loads(ln)["id"]: json.loads(ln) for ln in (args.climb_dir / "r4b-hard36-results.jsonl").read_text(encoding="utf-8").splitlines() if ln.strip()}
    r5a_by_id = {json.loads(ln)["id"]: json.loads(ln) for ln in (args.climb_dir / "r5a-hard36-results.jsonl").read_text(encoding="utf-8").splitlines() if ln.strip()}

    beh_tot: collections.Counter[str] = collections.Counter()
    beh_hits: dict[str, collections.Counter[str]] = collections.defaultdict(collections.Counter)
    lang_tot: collections.Counter[str] = collections.Counter()
    lang_hits: dict[str, collections.Counter[str]] = collections.defaultdict(collections.Counter)
    for iid, t in tmap_hard.items():
        for p in t["probes"]:
            k = p["kind"].replace("-", "_")
            if k in ("single_session_preference",):
                k = "preference_following"
            elif k in ("multi_session",):
                k = "multi_session_reasoning"
            elif k in ("single_session_assistant", "single_session_user"):
                k = "recall"
            beh_tot[k] += 1
            lang_tot[t["language"]] += 1
            for tag, src, sname in (
                ("anchor", r4b_by_id, "anchor"),
                ("obs_mask", r4b_by_id, "obs-mask-pointer"),
                ("tool_evict", r4b_by_id, "tool-evict-pointer"),
                ("r4a", r4b_by_id, "r4a-user-spine-wz-0llm"),
                ("r5a", r5a_by_id, "r5a-epistemic-wz-0llm"),
            ):
                sr = src[iid]["strategies"][sname]
                lu = sr["arms"]["lookup"]
                ug = bool(lu.get("measured_under_guard", sr.get("o200k_under_guard", False))) and not sr.get("failed_reason")
                sc_val = int(lu["scores"].get(p["id"], 0)) if ug else 0
                beh_hits[k][tag] += sc_val
                lang_hits[t["language"]][tag] += sc_val

    behavioral_table = [
        {
            "category": k,
            "n_probes": beh_tot[k],
            "anchor": round(beh_hits[k]["anchor"] / beh_tot[k], 4),
            "obs_mask": round(beh_hits[k]["obs_mask"] / beh_tot[k], 4),
            "tool_evict": round(beh_hits[k]["tool_evict"] / beh_tot[k], 4),
            "r4a": round(beh_hits[k]["r4a"] / beh_tot[k], 4),
            "r5a": round(beh_hits[k]["r5a"] / beh_tot[k], 4),
        }
        for k in sorted(beh_tot)
    ]
    language_table = [
        {
            "language": lg,
            "n_probes": lang_tot[lg],
            "anchor": round(lang_hits[lg]["anchor"] / lang_tot[lg], 4),
            "obs_mask": round(lang_hits[lg]["obs_mask"] / lang_tot[lg], 4),
            "tool_evict": round(lang_hits[lg]["tool_evict"] / lang_tot[lg], 4),
            "r4a": round(lang_hits[lg]["r4a"] / lang_tot[lg], 4),
            "r5a": round(lang_hits[lg]["r5a"] / lang_tot[lg], 4),
        }
        for lg in ("zh", "en", "fr", "ru", "ar", "ja", "ko")
        if lg in lang_tot
    ]

    hard_arms = load_arm_units(
        [args.climb_dir / "r4b-hard36-results.jsonl", args.climb_dir / "r5a-hard36-results.jsonl"],
        tmeta_hard,
    )
    solvability = compute_solvability(hard_arms, "r5a-epistemic-wz-0llm:lookup", "obs-mask-pointer:lookup", solved_line=0.05)

    def _decision_row(label: str, arms_dict: dict, cand_k: str, ref_k: str, eps: float = 0.03, resource_measured: bool = True) -> dict:
        qa = cluster_bootstrap_diff(arms_dict[cand_k], arms_dict[ref_k], "guarded_accuracy")
        assert qa is not None
        qv = classify_quality(qa, eps=eps)
        if resource_measured:
            rl = cluster_bootstrap_diff(arms_dict[cand_k], arms_dict[ref_k], "total_s")
            rc = cluster_bootstrap_diff(arms_dict[cand_k], arms_dict[ref_k], "total_usd")
            assert rl and rc
            lv = classify_resource(rl)
            cv = classify_resource(rc)
            concl = protocol_decision(qv, lv, cv)
        else:
            lv = "未实跑（第 0 阶）"
            cv = "未实跑（第 0 阶）"
            concl = "质量优效（第 0 阶守线上界）" if qv == "更好" else protocol_decision(qv, "不显著", "不显著")
        return {
            "comparison": label,
            "n_units": qa["n_units"],
            "n_families": qa["n_families"],
            "eps": eps,
            "diff_mean": qa["diff_mean"],
            "ci90": qa["ci90"],
            "ci95": qa["ci95"],
            "quality_verdict": qv,
            "latency_verdict": lv,
            "cost_verdict": cv,
            "conclusion": concl,
        }

    scale32_arms = load_arm_units(
        [args.climb_dir / "r3-scale32extra-results.jsonl", args.climb_dir / "r4a-scale32extra-results.jsonl"],
        tmeta_pinned,
    )
    paired_decisions = [
        _decision_row("dev24: r1c vs obs-mask", dev_arms, "r1c-spine-wz-0llm:lookup", "obs-mask-pointer:lookup"),
        _decision_row("dev24: r1c vs tool-evict (LLM)", dev_arms, "r1c-spine-wz-0llm:lookup", "tool-evict-pointer:lookup"),
        _decision_row("scale32 盲测: r4a vs r1c", scale32_arms, "r4a-user-spine-wz-0llm:lookup", "r1c-spine-wz-0llm:lookup"),
        _decision_row("scale32 盲测: r4a vs tool-evict (LLM)", scale32_arms, "r4a-user-spine-wz-0llm:lookup", "tool-evict-pointer:lookup"),
        _decision_row("hard36 行为总卷: r5a vs anchor", hard_arms, "r5a-epistemic-wz-0llm:lookup", "anchor:lookup"),
        _decision_row("hard36 行为总卷: r5a vs obs-mask", hard_arms, "r5a-epistemic-wz-0llm:lookup", "obs-mask-pointer:lookup"),
        _decision_row("hard36 行为总卷: r5a vs tool-evict (LLM)", hard_arms, "r5a-epistemic-wz-0llm:lookup", "tool-evict-pointer:lookup"),
        _decision_row("R6 六家族×12场景: r5a vs obs-mask", r6_arms, "r5a-epistemic-wz-0llm:lookup", "obs-mask-pointer:lookup"),
    ]
    if r7_sum is not None:
        r7_arms_d = load_arm_units([r7_path], tmeta_pinned)
        r7_s0_rows = [json.loads(ln) for ln in (args.climb_dir / "r7-holdout4m-stage0.jsonl").read_text(encoding="utf-8").splitlines() if ln.strip()]
        anchor_s0_map: dict[tuple[str, str], dict] = {}
        for s0r in r7_s0_rows:
            if s0r["strategy"] != "anchor":
                continue
            key_u = (s0r["id"], s0r["model"])
            if key_u in r7_arms_d["r5a-epistemic-wz-0llm:lookup"]:
                base_u = dict(r7_arms_d["r5a-epistemic-wz-0llm:lookup"][key_u])
                base_u["guarded_accuracy"] = 1.0 if (s0r["under_guard"] and not s0r.get("failed_reason")) else 0.0
                anchor_s0_map[key_u] = base_u
        r7_arms_d["anchor-s0-upper:lookup"] = anchor_s0_map
        paired_decisions.append(
            _decision_row(
                "R7 封存留出集 (View 3/5): r5a vs anchor (守线上界)",
                r7_arms_d,
                "r5a-epistemic-wz-0llm:lookup",
                "anchor-s0-upper:lookup",
                resource_measured=False,
            )
        )
        paired_decisions.append(
            _decision_row("R7 封存留出集 (View 3/5): r5a vs obs-mask", r7_arms_d, "r5a-epistemic-wz-0llm:lookup", "obs-mask-pointer:lookup")
        )

    cost_lines = [json.loads(ln) for ln in (args.climb_dir / "cost.jsonl").read_text(encoding="utf-8").splitlines() if ln.strip()]
    total_climb_usd = round(sum(float(x.get("cost") or 0.0) for x in cost_lines), 4)

    payload = {
        "data_pin": json.loads((TOPIC / "data-pin.json").read_text(encoding="utf-8")),
        "total_climb_calls": len(cost_lines),
        "total_climb_usd": total_climb_usd,
        "stage0": stage0,
        "rounds": rounds,
        "guardrail": {"models": models_6, "rows": guardrail_rows},
        "ablation": ablation,
        "behavioral": behavioral_table,
        "languages": language_table,
        "solvability": solvability,
        "paired_decisions": paired_decisions,
        "chart": {
            "title": "真实百万窗口下各轮压缩策略的守线答对率（<15% W 硬门禁 + Sessions 按需查回，向右越高越好）",
            "desc": "横轴为守线探针答对率（0% 至 100%），对比产品默认 anchor、0-LLM 机械基线 obs-mask、LLM 摘要+指针 tool-evict 与 0-LLM Wyner-Ziv 推理脊柱及认知归因账本（r1c/r4a/r5a）在五套递进严苛评测卷上的实测表现。",
            "series": [
                {"label": "anchor 默认 16%"},
                {"label": "obs-mask 0-LLM 基线"},
                {"label": "tool-evict LLM 摘要"},
                {"label": "0-LLM Wyner-Ziv 脊柱/归因 (r1c→r5a)"},
            ],
            "groups": chart_groups,
        },
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
