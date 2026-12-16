from __future__ import annotations

import argparse
import dataclasses
import json
import math
import sys
from pathlib import Path
from typing import Any, Literal

SensorVerdict = Literal["compact-continue", "handoff-advised"]
SensorReason = Literal[
    "within-lossless-envelope",
    "hot-state-saturation",
    "cold-version-collision",
    "lookup-retrieval-churn",
    "hot-capacity-zero-or-guard-overflow",
]


@dataclasses.dataclass(frozen=True)
class StrategyRateParams:
    name: str
    retain_tail_share: float
    guard_share: float = 0.15
    safe_compaction_share: float = 0.135
    delta_dpi: float = 0.0
    r_inv_tokens: float = 1_100.0
    r_mut_tokens: float = 11_500.0
    mu_fold: float = 0.0
    r_idx_tokens: float = 3_200.0
    lookup_channel_bits: float = 5.6
    conflict_growth_per_epoch: float = 0.42
    versioned_disambiguation: float = 0.0

    def hot_compaction_capacity(self, window_tokens: int) -> float:
        if self.retain_tail_share >= self.guard_share:
            return 0.0
        usable = min(self.guard_share, self.safe_compaction_share) - self.retain_tail_share
        return max(0.0, usable * float(window_tokens))


@dataclasses.dataclass(frozen=True)
class EpochDistortionPoint:
    epoch: int
    required_hot_tokens: float
    hot_capacity_tokens: float
    saturation_ratio: float
    d_dpi: float
    d_cap: float
    d_retr: float
    d_total: float
    recommend_handoff: bool
    limiting_wall: str


@dataclasses.dataclass(frozen=True)
class KMaxEstimate:
    strategy: str
    window_tokens: int
    epsilon: float
    k_dpi: int | float
    k_cap: int | float
    k_retr: int | float
    k_max: int
    limiting_wall: str
    curve: tuple[EpochDistortionPoint, ...]


@dataclasses.dataclass(frozen=True)
class OnlineHandoffSensorReading:
    epoch: int
    saturation_ratio: float
    evicted_spine_loss_ratio: float
    cold_symbol_collision_entropy: float
    lookup_churn_rate: float
    estimated_distortion: float
    epsilon: float
    verdict: SensorVerdict
    dominant_reason: SensorReason


REFERENCE_STRATEGIES: dict[str, StrategyRateParams] = {
    "anchor": StrategyRateParams(
        name="anchor",
        retain_tail_share=0.160,
        safe_compaction_share=0.150,
        delta_dpi=0.055,
        r_inv_tokens=900.0,
        r_mut_tokens=2_500.0,
        mu_fold=0.65,
        r_idx_tokens=0.0,
        lookup_channel_bits=2.4,
        conflict_growth_per_epoch=0.85,
        versioned_disambiguation=0.0,
    ),
    "anchor-10pct": StrategyRateParams(
        name="anchor-10pct",
        retain_tail_share=0.100,
        safe_compaction_share=0.135,
        delta_dpi=0.048,
        r_inv_tokens=900.0,
        r_mut_tokens=2_500.0,
        mu_fold=0.65,
        r_idx_tokens=0.0,
        lookup_channel_bits=2.6,
        conflict_growth_per_epoch=0.80,
        versioned_disambiguation=0.0,
    ),
    "tool-evict-pointer": StrategyRateParams(
        name="tool-evict-pointer",
        retain_tail_share=0.085,
        safe_compaction_share=0.135,
        delta_dpi=0.036,
        r_inv_tokens=900.0,
        r_mut_tokens=2_800.0,
        mu_fold=0.60,
        r_idx_tokens=1_800.0,
        lookup_channel_bits=4.4,
        conflict_growth_per_epoch=0.55,
        versioned_disambiguation=0.15,
    ),
    "obs-mask-pointer": StrategyRateParams(
        name="obs-mask-pointer",
        retain_tail_share=0.100,
        safe_compaction_share=0.135,
        delta_dpi=0.0,
        r_inv_tokens=1_100.0,
        r_mut_tokens=9_500.0,
        mu_fold=0.0,
        r_idx_tokens=2_400.0,
        lookup_channel_bits=3.3,
        conflict_growth_per_epoch=0.72,
        versioned_disambiguation=0.05,
    ),
    "r5a-epistemic-wz-0llm": StrategyRateParams(
        name="r5a-epistemic-wz-0llm",
        retain_tail_share=0.078,
        safe_compaction_share=0.135,
        delta_dpi=0.0,
        r_inv_tokens=1_150.0,
        r_mut_tokens=9_800.0,
        mu_fold=0.08,
        r_idx_tokens=3_400.0,
        lookup_channel_bits=5.8,
        conflict_growth_per_epoch=0.38,
        versioned_disambiguation=0.30,
    ),
    "state-folded-wz-0llm": StrategyRateParams(
        name="state-folded-wz-0llm",
        retain_tail_share=0.085,
        safe_compaction_share=0.138,
        delta_dpi=0.0,
        r_inv_tokens=1_100.0,
        r_mut_tokens=9_200.0,
        mu_fold=0.82,
        r_idx_tokens=1_950.0,
        lookup_channel_bits=6.6,
        conflict_growth_per_epoch=0.34,
        versioned_disambiguation=0.82,
    ),
}


def required_hot_code_length(params: StrategyRateParams, epoch: int) -> float:
    if epoch <= 0:
        return 0.0
    inv_part = epoch * params.r_inv_tokens
    if params.mu_fold <= 1e-6:
        mut_part = epoch * params.r_mut_tokens
    else:
        mut_part = ((1.0 - math.pow(1.0 - params.mu_fold, epoch)) / params.mu_fold) * params.r_mut_tokens
    idx_part = epoch * params.r_idx_tokens
    return inv_part + mut_part + idx_part


def compute_epoch_distortion(
    params: StrategyRateParams,
    window_tokens: int,
    epoch: int,
    epsilon: float = 0.05,
) -> EpochDistortionPoint:
    c_hot = params.hot_compaction_capacity(window_tokens)
    r_req = required_hot_code_length(params, epoch)

    if c_hot <= 0.0:
        return EpochDistortionPoint(
            epoch=epoch,
            required_hot_tokens=round(r_req, 1),
            hot_capacity_tokens=0.0,
            saturation_ratio=float("inf"),
            d_dpi=1.0,
            d_cap=1.0,
            d_retr=1.0,
            d_total=1.0,
            recommend_handoff=True,
            limiting_wall="guard-exceeded",
        )

    d_dpi = 1.0 - math.pow(max(0.0, 1.0 - params.delta_dpi), epoch)

    sat = r_req / c_hot
    d_cap = max(0.0, 1.0 - (c_hot / r_req)) if r_req > c_hot else 0.0

    effective_collision_rate = params.conflict_growth_per_epoch * (1.0 - params.versioned_disambiguation)
    cond_entropy_bits = math.log2(1.0 + epoch * (1.0 + 3.0 * effective_collision_rate))
    excess_bits = max(0.0, cond_entropy_bits - params.lookup_channel_bits)
    d_retr = 1.0 - math.pow(2.0, -0.45 * excess_bits) if excess_bits > 0.0 else 0.0

    survival = (1.0 - d_dpi) * (1.0 - d_cap) * (1.0 - d_retr)
    d_tot = 1.0 - survival

    walls = [("dpi-resummary", d_dpi), ("hot-capacity", d_cap), ("cold-retrieval-collision", d_retr)]
    top_wall, top_val = max(walls, key=lambda x: x[1])
    if top_val <= 1e-6:
        top_wall = "none"

    return EpochDistortionPoint(
        epoch=epoch,
        required_hot_tokens=round(r_req, 1),
        hot_capacity_tokens=round(c_hot, 1),
        saturation_ratio=round(sat, 4),
        d_dpi=round(d_dpi, 4),
        d_cap=round(d_cap, 4),
        d_retr=round(d_retr, 4),
        d_total=round(d_tot, 4),
        recommend_handoff=bool(d_tot > epsilon),
        limiting_wall=top_wall,
    )


def estimate_k_max(
    params: StrategyRateParams,
    window_tokens: int = 1_000_000,
    epsilon: float = 0.05,
    max_horizon: int = 40,
) -> KMaxEstimate:
    c_hot = params.hot_compaction_capacity(window_tokens)
    if c_hot <= 0.0:
        pt0 = compute_epoch_distortion(params, window_tokens, 1, epsilon=epsilon)
        return KMaxEstimate(
            strategy=params.name,
            window_tokens=window_tokens,
            epsilon=epsilon,
            k_dpi=0,
            k_cap=0,
            k_retr=0,
            k_max=0,
            limiting_wall="guard-exceeded",
            curve=(pt0,),
        )

    if params.delta_dpi <= 1e-9:
        k_dpi: int | float = float("inf")
    else:
        k_dpi = int(math.floor(math.log(max(1e-9, 1.0 - epsilon)) / math.log(max(1e-9, 1.0 - params.delta_dpi))))

    k_cap: int | float = float("inf")
    k_retr: int | float = float("inf")
    k_max = max_horizon
    limiting = "horizon-exceeded"
    curve_pts: list[EpochDistortionPoint] = []

    for k in range(1, max_horizon + 1):
        pt = compute_epoch_distortion(params, window_tokens, k, epsilon=epsilon)
        curve_pts.append(pt)
        if k_cap == float("inf") and pt.d_cap > epsilon:
            k_cap = k - 1
        if k_retr == float("inf") and pt.d_retr > epsilon:
            k_retr = k - 1
        if k_max == max_horizon and pt.d_total > epsilon:
            k_max = k - 1
            limiting = pt.limiting_wall

    return KMaxEstimate(
        strategy=params.name,
        window_tokens=window_tokens,
        epsilon=epsilon,
        k_dpi=k_dpi,
        k_cap=k_cap,
        k_retr=k_retr,
        k_max=k_max,
        limiting_wall=limiting,
        curve=tuple(curve_pts),
    )


def evaluate_online_handoff_sensor(
    *,
    epoch: int,
    required_hot_tokens: int,
    hot_capacity_tokens: int,
    evicted_high_priority_tokens: int,
    total_high_priority_tokens: int,
    duplicate_symbol_versions_max: int,
    recent_failed_or_empty_lookups: int,
    recent_total_lookups: int,
    epsilon: float = 0.05,
) -> OnlineHandoffSensorReading:
    if hot_capacity_tokens <= 0:
        return OnlineHandoffSensorReading(
            epoch=epoch,
            saturation_ratio=float("inf"),
            evicted_spine_loss_ratio=1.0,
            cold_symbol_collision_entropy=0.0,
            lookup_churn_rate=0.0,
            estimated_distortion=1.0,
            epsilon=epsilon,
            verdict="handoff-advised",
            dominant_reason="hot-capacity-zero-or-guard-overflow",
        )

    sat = required_hot_tokens / float(hot_capacity_tokens)
    d_sat = max(0.0, 1.0 - (float(hot_capacity_tokens) / max(1.0, float(required_hot_tokens)))) if sat > 1.0 else 0.0
    spine_loss = evicted_high_priority_tokens / float(max(1, total_high_priority_tokens))
    col_bits = math.log2(max(1, duplicate_symbol_versions_max))
    d_col = max(0.0, (col_bits - 3.6) * 0.030)
    churn = (recent_failed_or_empty_lookups / float(recent_total_lookups)) if recent_total_lookups >= 2 else 0.0
    d_churn = max(0.0, (churn - 0.35) * 0.25)

    d_est = 1.0 - (1.0 - max(d_sat, spine_loss)) * (1.0 - d_col) * (1.0 - d_churn)
    reasons = [
        ("hot-state-saturation", max(d_sat, spine_loss)),
        ("cold-version-collision", d_col),
        ("lookup-retrieval-churn", d_churn),
    ]
    dom_name, dom_val = max(reasons, key=lambda x: x[1])
    verdict = "handoff-advised" if d_est > epsilon else "compact-continue"
    return OnlineHandoffSensorReading(
        epoch=epoch,
        saturation_ratio=round(sat, 4),
        evicted_spine_loss_ratio=round(spine_loss, 4),
        cold_symbol_collision_entropy=round(col_bits, 4),
        lookup_churn_rate=round(churn, 4),
        estimated_distortion=round(d_est, 4),
        epsilon=epsilon,
        verdict=verdict,
        dominant_reason=dom_name if dom_val > 1e-6 else "within-lossless-envelope",
    )


def build_reference_table(epsilon: float = 0.05) -> dict[str, Any]:
    rows = []
    for window in (1_000_000, 500_000):
        for sname, params in REFERENCE_STRATEGIES.items():
            est = estimate_k_max(params, window_tokens=window, epsilon=epsilon, max_horizon=30)
            d_at_1 = est.curve[0].d_total
            d_at_5 = est.curve[4].d_total if len(est.curve) >= 5 else est.curve[-1].d_total
            d_at_10 = est.curve[9].d_total if len(est.curve) >= 10 else est.curve[-1].d_total
            d_at_15 = est.curve[14].d_total if len(est.curve) >= 15 else est.curve[-1].d_total
            rows.append(
                {
                    "strategy": sname,
                    "window_tokens": window,
                    "epsilon": epsilon,
                    "hot_compaction_capacity_tokens": round(params.hot_compaction_capacity(window)),
                    "k_dpi": None if est.k_dpi == float("inf") else est.k_dpi,
                    "k_cap": None if est.k_cap == float("inf") else est.k_cap,
                    "k_retr": None if est.k_retr == float("inf") else est.k_retr,
                    "k_max": est.k_max,
                    "limiting_wall": est.limiting_wall,
                    "d_k1": d_at_1,
                    "d_k5": d_at_5,
                    "d_k10": d_at_10,
                    "d_k15": d_at_15,
                    "meets_10_epoch_lossless": est.k_max >= 10,
                }
            )
    return {"epsilon": epsilon, "rows": rows}


def selftest() -> int:
    t = build_reference_table(epsilon=0.05)
    by_key = {(r["strategy"], r["window_tokens"]): r for r in t["rows"]}

    assert by_key[("anchor", 1_000_000)]["k_max"] == 0, "anchor 16% exceeds 15% guard immediately"
    assert by_key[("tool-evict-pointer", 1_000_000)]["k_max"] <= 2, "LLM re-summary decays via DPI within 1-2 epochs"
    assert 3 <= by_key[("r5a-epistemic-wz-0llm", 1_000_000)]["k_max"] <= 5, "unfolded r5a hits hot-capacity wall around 3-5 epochs"
    assert by_key[("r5a-epistemic-wz-0llm", 500_000)]["k_max"] < by_key[("r5a-epistemic-wz-0llm", 1_000_000)]["k_max"]
    assert by_key[("state-folded-wz-0llm", 1_000_000)]["k_max"] >= 12, "state-folded WZ must exceed 10 lossless epochs at 1M"

    ok_read = evaluate_online_handoff_sensor(
        epoch=6,
        required_hot_tokens=36_000,
        hot_capacity_tokens=53_000,
        evicted_high_priority_tokens=0,
        total_high_priority_tokens=24_000,
        duplicate_symbol_versions_max=4,
        recent_failed_or_empty_lookups=0,
        recent_total_lookups=3,
    )
    assert ok_read.verdict == "compact-continue"

    trip_read = evaluate_online_handoff_sensor(
        epoch=14,
        required_hot_tokens=62_000,
        hot_capacity_tokens=53_000,
        evicted_high_priority_tokens=4_500,
        total_high_priority_tokens=30_000,
        duplicate_symbol_versions_max=16,
        recent_failed_or_empty_lookups=3,
        recent_total_lookups=4,
    )
    assert trip_read.verdict == "handoff-advised"
    print("selftest ok:", json.dumps(t, indent=2, ensure_ascii=False))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("selftest")
    p_tab = sub.add_parser("table")
    p_tab.add_argument("--epsilon", type=float, default=0.05)
    p_tab.add_argument("--out", type=Path, default=None)
    args = ap.parse_args()

    if args.cmd == "selftest":
        return selftest()
    payload = build_reference_table(epsilon=args.epsilon)
    txt = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(txt, encoding="utf-8")
    else:
        sys.stdout.write(txt)
    return 0


if __name__ == "__main__":
    sys.exit(main())
