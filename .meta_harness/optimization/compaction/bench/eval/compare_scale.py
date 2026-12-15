from __future__ import annotations

import argparse
import collections
import gzip
import json
import random
import statistics
import sys
from pathlib import Path


def load_task_meta(tasks_path: Path) -> dict[str, dict]:
    meta: dict[str, dict] = {}
    opener = gzip.open if tasks_path.name.endswith(".gz") else open
    with opener(tasks_path, "rt", encoding="utf-8") as fh:
        for line in fh:
            if not line.strip():
                continue
            t = json.loads(line)
            meta[t["id"]] = {
                "id": t["id"],
                "family": t.get("family") or t["id"],
                "scenario": t.get("scenario") or "unknown",
                "language": t.get("language") or "und",
                "shape": t.get("shape") or "agent-trajectory",
                "difficulty": t.get("difficulty") or "unknown",
                "approx_tokens": int(t.get("approx_tokens") or 0),
            }
    return meta


def load_arm_units(results_paths: list[Path], task_meta: dict[str, dict]) -> dict[str, dict[tuple[str, str], dict]]:
    arms: dict[str, dict[tuple[str, str], dict]] = collections.defaultdict(dict)
    for rp in results_paths:
        for line in rp.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            tid = r["id"]
            model = r["model"]
            tinfo = task_meta.get(tid, {"family": tid, "scenario": r.get("scenario", "unknown"), "language": r.get("language", "und"), "shape": "unknown", "difficulty": "unknown", "approx_tokens": r.get("o200k_h", 0)})
            if r.get("status") != "ok":
                continue
            up_map = (r.get("upper") or {}).get("scores") or {}
            for sname, srec in (r.get("strategies") or {}).items():
                for arm_name, arec in (srec.get("arms") or {}).items():
                    sc = arec.get("scores") or {}
                    keys = list(sc.keys())
                    raw_acc = (sum(sc.get(k, 0) for k in keys) / len(keys)) if keys else 0.0
                    under_guard = bool(arec.get("measured_under_guard", srec.get("o200k_under_guard", False)))
                    guarded_acc = raw_acc if (under_guard and not srec.get("failed_reason")) else 0.0
                    up_right = [k for k in keys if up_map.get(k)]
                    fidelity = (sum(sc.get(k, 0) for k in up_right) / len(up_right)) if up_right else None
                    ehits = arec.get("evidence_hits") or {}
                    hit_rate = (sum(1 for v in ehits.values() if v) / len(ehits)) if ehits else None
                    crec = (srec.get("continuation") or {}).get(arm_name)
                    comp_s = float(srec.get("compaction_elapsed_s") or 0.0)
                    ans_s = float(arec.get("elapsed_s") or 0.0)
                    comp_usd = float(srec.get("compaction_cost_usd") or 0.0)
                    ans_usd = float(arec.get("cost_usd") or 0.0)
                    arms[f"{sname}:{arm_name}"][(tid, model)] = {
                        "id": tid,
                        "model": model,
                        "family": tinfo["family"],
                        "scenario": tinfo["scenario"],
                        "language": tinfo["language"],
                        "shape": tinfo["shape"],
                        "difficulty": tinfo["difficulty"],
                        "o200k_h": int(r.get("o200k_h") or tinfo["approx_tokens"]),
                        "guarded_accuracy": guarded_acc,
                        "raw_accuracy": raw_acc,
                        "under_guard": 1.0 if under_guard else 0.0,
                        "fidelity": fidelity,
                        "continuation_pass": float(crec["pass"]) if (crec and crec.get("pass") is not None) else None,
                        "restatement_needed": float(crec["restatement_needed"]) if (crec and crec.get("restatement_needed") is not None) else None,
                        "evidence_hit_rate": hit_rate,
                        "lookup_calls": float(arec.get("lookup_calls") or 0),
                        "first_step_err": 1.0 if (arec.get("trace") and any(c.get("is_error") for c in arec["trace"][0].get("calls", []))) else 0.0,
                        "compaction_s": comp_s,
                        "total_s": comp_s + ans_s,
                        "compaction_usd": comp_usd,
                        "total_usd": comp_usd + ans_usd,
                    }
    return arms


def cluster_bootstrap_diff(
    cand_map: dict[tuple[str, str], dict],
    ref_map: dict[tuple[str, str], dict],
    metric: str,
    n_boot: int = 10_000,
    seed: int = 20261215,
) -> dict | None:
    common_keys = sorted(k for k in (set(cand_map) & set(ref_map)) if cand_map[k].get(metric) is not None and ref_map[k].get(metric) is not None)
    if not common_keys:
        return None
    by_family: dict[str, list[tuple[float, float]]] = collections.defaultdict(list)
    for k in common_keys:
        fam = cand_map[k]["family"]
        by_family[fam].append((float(cand_map[k][metric]), float(ref_map[k][metric])))
    families = sorted(by_family.keys())
    c_vals = [float(cand_map[k][metric]) for k in common_keys]
    r_vals = [float(ref_map[k][metric]) for k in common_keys]
    obs_cand = statistics.mean(c_vals)
    obs_ref = statistics.mean(r_vals)
    obs_diff = obs_cand - obs_ref

    if len(families) < 2:
        return {
            "n_units": len(common_keys),
            "n_families": len(families),
            "cand_mean": round(obs_cand, 4),
            "ref_mean": round(obs_ref, 4),
            "diff_mean": round(obs_diff, 4),
            "ci90": [round(obs_diff, 4), round(obs_diff, 4)],
            "ci95": [round(obs_diff, 4), round(obs_diff, 4)],
        }

    rng = random.Random(seed)
    fam_diffs = [
        (sum(c - r for c, r in by_family[f]), len(by_family[f]))
        for f in families
    ]
    n_fam = len(fam_diffs)
    boot_diffs: list[float] = []
    for _ in range(n_boot):
        num = 0.0
        den = 0
        for _j in range(n_fam):
            d_sum, cnt = fam_diffs[rng.randrange(n_fam)]
            num += d_sum
            den += cnt
        boot_diffs.append(num / max(1, den))
    boot_diffs.sort()
    ci90 = [boot_diffs[int(0.05 * n_boot)], boot_diffs[int(0.95 * n_boot)]]
    ci95 = [boot_diffs[int(0.025 * n_boot)], boot_diffs[int(0.975 * n_boot)]]
    return {
        "n_units": len(common_keys),
        "n_families": n_fam,
        "cand_mean": round(obs_cand, 4),
        "ref_mean": round(obs_ref, 4),
        "diff_mean": round(obs_diff, 4),
        "ci90": [round(ci90[0], 4), round(ci90[1], 4)],
        "ci95": [round(ci95[0], 4), round(ci95[1], 4)],
    }


def classify_quality(stat: dict | None, eps: float = 0.02) -> str:
    if stat is None or stat["n_families"] < 4:
        return "量不准"
    lo90, hi90 = stat["ci90"]
    lo95, hi95 = stat["ci95"]
    if lo90 >= -eps and hi90 <= eps:
        return "相当"
    if lo95 > 0:
        return "更好"
    if hi95 < 0:
        return "更差"
    return "量不准"


def classify_resource(stat: dict | None) -> str:
    if stat is None or stat["n_families"] < 4:
        return "不显著"
    lo95, hi95 = stat["ci95"]
    if hi95 < 0:
        return "显著更省"
    if lo95 > 0:
        return "显著更费"
    return "不显著"


def protocol_decision(q_verdict: str, lat_verdict: str, cost_verdict: str) -> str:
    if q_verdict == "更差":
        return "不采纳"
    if q_verdict == "量不准":
        return "量不准（加数据或留现行）"
    res = {lat_verdict, cost_verdict}
    if q_verdict == "更好":
        return "权衡：交负责人" if "显著更费" in res else "采纳"
    if "显著更省" in res and "显著更费" not in res:
        return "采纳候选（同质更省）"
    if "显著更费" in res and "显著更省" not in res:
        return "留现行"
    if "显著更省" in res and "显著更费" in res:
        return "权衡：交负责人"
    return "留现行"


def slice_breakdown(arm_map: dict[tuple[str, str], dict]) -> dict:
    units = list(arm_map.values())
    out: dict[str, dict] = {}
    for axis, fn in (
        ("shape", lambda u: u["shape"]),
        ("scale_tier", lambda u: ">=850k" if u["o200k_h"] >= 850_000 else ("600k-850k" if u["o200k_h"] >= 600_000 else "<600k")),
        ("difficulty", lambda u: u["difficulty"]),
        ("language", lambda u: u["language"]),
        ("model", lambda u: u["model"]),
    ):
        buckets: dict[str, list[float]] = collections.defaultdict(list)
        for u in units:
            buckets[str(fn(u))].append(u["guarded_accuracy"])
        out[axis] = {k: {"n": len(v), "guarded_accuracy": round(statistics.mean(v), 4)} for k, v in sorted(buckets.items())}
    return out


def compute_solvability(
    arms: dict[str, dict[tuple[str, str], dict]],
    arm_key: str,
    ref_key: str | None = None,
    solved_line: float = 0.05,
) -> dict:
    import math

    amap = arms[arm_key]
    rmap = arms.get(ref_key, {}) if ref_key else {}
    by_item: dict[str, list[float]] = collections.defaultdict(list)
    diff_by_item: dict[str, list[float]] = collections.defaultdict(list)
    meta_by_item: dict[str, tuple[str, str]] = {}
    for (tid, model), u in amap.items():
        err = 1.0 - float(u["guarded_accuracy"])
        by_item[tid].append(err)
        meta_by_item[tid] = (str(u["language"]), str(u["difficulty"]))
        if (tid, model) in rmap:
            diff_by_item[tid].append(abs(float(u["guarded_accuracy"]) - float(rmap[(tid, model)]["guarded_accuracy"])))

    cells: dict[tuple[str, str], list[float]] = collections.defaultdict(list)
    disc_cells: dict[tuple[str, str], list[float]] = collections.defaultdict(list)
    for tid, errs in by_item.items():
        lang, diff = meta_by_item[tid]
        m_err = statistics.mean(errs)
        m_disc = statistics.mean(diff_by_item[tid]) if diff_by_item.get(tid) else 0.0
        for k in ((lang, diff), (lang, "*"), ("*", diff), ("*", "*")):
            cells[k].append(m_err)
            disc_cells[k].append(m_disc)

    out: dict[str, dict] = {}
    for k, vals in sorted(cells.items()):
        m = statistics.mean(vals)
        se = (statistics.stdev(vals) / math.sqrt(len(vals))) if len(vals) > 1 else None
        hi = round(min(1.0, m + 1.96 * se), 4) if se is not None else None
        out[f"{k[0]}|{k[1]}"] = {
            "n_items": len(vals),
            "error_mean": round(m, 4),
            "error_hi95": hi,
            "mean_abs_candidate_diff": round(statistics.mean(disc_cells[k]), 4) if disc_cells[k] else None,
            "solved": bool(hi is not None and hi < solved_line),
        }
    return {"line": solved_line, "cells": out}


def compare_two_arms(
    arms: dict[str, dict[tuple[str, str], dict]],
    cand_key: str,
    ref_key: str,
    eps: float = 0.02,
) -> dict:
    cmap = arms[cand_key]
    rmap = arms[ref_key]
    q_alg = cluster_bootstrap_diff(cmap, rmap, "guarded_accuracy")
    q_cont = cluster_bootstrap_diff(cmap, rmap, "continuation_pass")
    r_lat = cluster_bootstrap_diff(cmap, rmap, "total_s")
    r_cost = cluster_bootstrap_diff(cmap, rmap, "total_usd")
    r_comp_s = cluster_bootstrap_diff(cmap, rmap, "compaction_s")
    r_hit = cluster_bootstrap_diff(cmap, rmap, "evidence_hit_rate")
    r_step0_err = cluster_bootstrap_diff(cmap, rmap, "first_step_err")

    alg_v = classify_quality(q_alg, eps=eps)
    lat_v = classify_resource(r_lat)
    cost_v = classify_resource(r_cost)
    return {
        "candidate": cand_key,
        "reference": ref_key,
        "epsilon": eps,
        "guarded_accuracy": q_alg,
        "continuation_pass": q_cont,
        "evidence_hit_rate": r_hit,
        "first_step_error_rate": r_step0_err,
        "compaction_s": r_comp_s,
        "total_s": r_lat,
        "total_usd": r_cost,
        "verdicts": {
            "algorithm_quality": alg_v,
            "latency": lat_v,
            "cost": cost_v,
            "protocol_conclusion": protocol_decision(alg_v, lat_v, cost_v),
        },
        "candidate_slices": slice_breakdown(cmap),
        "reference_slices": slice_breakdown(rmap),
        "solvability": compute_solvability(arms, cand_key, ref_key),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Cluster-bootstrap & TOST comparator for compaction scale evaluations")
    ap.add_argument("--tasks", type=Path, required=True)
    ap.add_argument("--results", type=Path, nargs="+", required=True)
    ap.add_argument("--candidate", required=True, help="e.g. r1b-wyner-ziv-0llm:lookup")
    ap.add_argument("--reference", required=True, help="e.g. obs-mask-pointer:lookup")
    ap.add_argument("--eps", type=float, default=0.02)
    ap.add_argument("--out", type=Path, default=None)
    args = ap.parse_args()

    tmeta = load_task_meta(args.tasks)
    arms = load_arm_units(args.results, tmeta)
    if args.candidate not in arms:
        raise SystemExit(f"Candidate {args.candidate} not found in {sorted(arms)}")
    if args.reference not in arms:
        raise SystemExit(f"Reference {args.reference} not found in {sorted(arms)}")

    report = compare_two_arms(arms, args.candidate, args.reference, eps=args.eps)
    txt = json.dumps(report, indent=2, ensure_ascii=False)
    if args.out:
        args.out.write_text(txt + "\n", encoding="utf-8")
    print(txt)
    return 0


if __name__ == "__main__":
    sys.exit(main())
