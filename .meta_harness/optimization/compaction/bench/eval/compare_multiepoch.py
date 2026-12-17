from __future__ import annotations

import argparse
import collections
import gzip
import json
import random
import statistics
import sys
from pathlib import Path
from typing import Any


def load_family_map(tasks_path: Path) -> dict[str, str]:
    fmap: dict[str, str] = {}
    opener = gzip.open if tasks_path.name.endswith(".gz") else open
    with opener(tasks_path, "rt", encoding="utf-8") as fh:
        for line in fh:
            if not line.strip():
                continue
            t = json.loads(line)
            fmap[t["id"]] = t.get("family") or t["id"]
    return fmap


def load_multiepoch_units(
    results_paths: list[Path],
    family_map: dict[str, str],
) -> dict[str, dict[tuple[str, str], dict[str, Any]]]:
    arms: dict[str, dict[tuple[str, str], dict[str, Any]]] = collections.defaultdict(dict)
    for rp in results_paths:
        for line in rp.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            tid = r["id"]
            model = r["model"]
            sname = r["strategy"]
            fam = family_map.get(tid, tid)
            under_g = bool(r.get("under_guard")) and (r.get("failed_reason") is None)
            pmeta = r.get("probe_meta") or {}
            cks = r.get("checkpoints") or {}

            for arm_name, arec in (r.get("final_arms") or {}).items():
                sc = arec.get("scores") or {}
                if not sc:
                    continue
                arm_ug = bool(arec.get("measured_under_guard", under_g)) and (r.get("failed_reason") is None)
                raw_acc = sum(sc.values()) / len(sc)
                guarded_acc = raw_acc if arm_ug else 0.0

                e_ids = [pid for pid, m in pmeta.items() if m.get("rel_pos", 1.0) <= 0.18 and pid in sc]
                early_acc = ((sum(sc[p] for p in e_ids) / len(e_ids)) if arm_ug else 0.0) if e_ids else None

                l_ids = [pid for pid, m in pmeta.items() if m.get("rel_pos", 0.0) >= 0.45 and pid in sc]
                late_acc = ((sum(sc[p] for p in l_ids) / len(l_ids)) if arm_ug else 0.0) if l_ids else None

                beta_10 = None
                if "1" in cks and ("10" in cks or int(r.get("epochs_compacted") or 0) >= 10):
                    ck1_sc = (((cks["1"].get("arms") or {}).get(arm_name) or {}).get("scores")) or {}
                    ck10_sc = (
                        (((cks["10"].get("arms") or {}).get(arm_name) or {}).get("scores"))
                        if "10" in cks
                        else sc
                    )
                    shared = [pid for pid in ck1_sc if pid in ck10_sc]
                    if shared:
                        q1 = (sum(ck1_sc[p] for p in shared) / len(shared)) if bool(cks["1"].get("under_guard", True)) else 0.0
                        q10_ug = bool(cks["10"].get("under_guard", True)) if "10" in cks else under_g
                        q10 = (sum(ck10_sc[p] for p in shared) / len(shared)) if q10_ug else 0.0
                        beta_10 = (q10 - q1) / 9.0

                eh = arec.get("evidence_hits") or {}
                hit_rate = (sum(1 for v in eh.values() if v) / len(eh)) if eh else None
                crec = (r.get("final_continuation") or {}).get(arm_name)

                arms[f"{sname}:{arm_name}"][(tid, model)] = {
                    "id": tid,
                    "model": model,
                    "family": fam,
                    "scenario": r.get("scenario", "unknown"),
                    "epochs": int(r.get("epochs_compacted") or 0),
                    "guarded_accuracy": guarded_acc,
                    "raw_accuracy": raw_acc,
                    "early_constraint_survival": early_acc,
                    "late_state_accuracy": late_acc,
                    "slope_beta_10": beta_10,
                    "continuation_pass": (float(crec["pass"]) if arm_ug else 0.0) if (crec and crec.get("pass") is not None) else None,
                    "restatement_needed": float(crec["restatement_needed"]) if (crec and crec.get("restatement_needed") is not None) else None,
                    "evidence_hit_rate": hit_rate,
                    "lookup_calls": float(arec.get("lookup_calls") or 0.0),
                    "total_s": float(r.get("compaction_elapsed_s") or 0.0) + float(arec.get("elapsed_s") or 0.0),
                    "total_usd": float(r.get("compaction_cost_usd") or 0.0) + float(arec.get("cost_usd") or 0.0),
                }
    return arms


def paired_cluster_bootstrap(
    cand_map: dict[tuple[str, str], dict[str, Any]],
    ref_map: dict[tuple[str, str], dict[str, Any]],
    metric: str,
    n_boot: int = 10_000,
    seed: int = 20261216,
    min_epochs: int = 0,
) -> dict[str, Any] | None:
    keys = sorted(
        k
        for k in (set(cand_map) & set(ref_map))
        if cand_map[k].get(metric) is not None
        and ref_map[k].get(metric) is not None
        and max(cand_map[k]["epochs"], ref_map[k]["epochs"]) >= min_epochs
    )
    if not keys:
        return None
    by_fam: dict[str, list[tuple[float, float]]] = collections.defaultdict(list)
    for k in keys:
        by_fam[cand_map[k]["family"]].append((float(cand_map[k][metric]), float(ref_map[k][metric])))
    fams = sorted(by_fam)
    c_mean = statistics.mean(float(cand_map[k][metric]) for k in keys)
    r_mean = statistics.mean(float(ref_map[k][metric]) for k in keys)
    diff = c_mean - r_mean
    if len(fams) < 2:
        return {
            "n_units": len(keys),
            "n_families": len(fams),
            "cand_mean": round(c_mean, 4),
            "ref_mean": round(r_mean, 4),
            "diff_mean": round(diff, 4),
            "ci90": [round(diff, 4), round(diff, 4)],
            "ci95": [round(diff, 4), round(diff, 4)],
        }
    rng = random.Random(seed)
    fam_tuples = [(sum(c - r for c, r in by_fam[f]), len(by_fam[f])) for f in fams]
    n_f = len(fam_tuples)
    boots: list[float] = []
    for _ in range(n_boot):
        num = 0.0
        den = 0
        for _j in range(n_f):
            ds, cnt = fam_tuples[rng.randrange(n_f)]
            num += ds
            den += cnt
        boots.append(num / max(1, den))
    boots.sort()
    return {
        "n_units": len(keys),
        "n_families": n_f,
        "cand_mean": round(c_mean, 4),
        "ref_mean": round(r_mean, 4),
        "diff_mean": round(diff, 4),
        "ci90": [round(boots[int(0.05 * n_boot)], 4), round(boots[int(0.95 * n_boot)], 4)],
        "ci95": [round(boots[int(0.025 * n_boot)], 4), round(boots[int(0.975 * n_boot)], 4)],
    }


def compare_multiepoch_pair(
    arms: dict[str, dict[tuple[str, str], dict[str, Any]]],
    cand: str,
    ref: str,
    eps: float = 0.03,
) -> dict[str, Any]:
    cmap = arms[cand]
    rmap = arms[ref]
    return {
        "candidate": cand,
        "reference": ref,
        "epsilon": eps,
        "all_units": {
            "guarded_accuracy": paired_cluster_bootstrap(cmap, rmap, "guarded_accuracy"),
            "early_constraint_survival": paired_cluster_bootstrap(cmap, rmap, "early_constraint_survival"),
            "late_state_accuracy": paired_cluster_bootstrap(cmap, rmap, "late_state_accuracy"),
            "slope_beta_10": paired_cluster_bootstrap(cmap, rmap, "slope_beta_10"),
            "continuation_pass": paired_cluster_bootstrap(cmap, rmap, "continuation_pass"),
            "restatement_needed": paired_cluster_bootstrap(cmap, rmap, "restatement_needed"),
            "evidence_hit_rate": paired_cluster_bootstrap(cmap, rmap, "evidence_hit_rate"),
            "total_s": paired_cluster_bootstrap(cmap, rmap, "total_s"),
            "total_usd": paired_cluster_bootstrap(cmap, rmap, "total_usd"),
        },
        "ge10_epoch_units": {
            "guarded_accuracy": paired_cluster_bootstrap(cmap, rmap, "guarded_accuracy", min_epochs=10),
            "early_constraint_survival": paired_cluster_bootstrap(cmap, rmap, "early_constraint_survival", min_epochs=10),
            "continuation_pass": paired_cluster_bootstrap(cmap, rmap, "continuation_pass", min_epochs=10),
        },
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tasks", type=Path, required=True)
    ap.add_argument("--results", type=Path, nargs="+", required=True)
    ap.add_argument("--candidate", required=True)
    ap.add_argument("--reference", required=True)
    ap.add_argument("--eps", type=float, default=0.03)
    ap.add_argument("--out", type=Path, default=None)
    args = ap.parse_args()

    fmap = load_family_map(args.tasks)
    arms = load_multiepoch_units(args.results, fmap)
    if args.candidate not in arms:
        raise SystemExit(f"Candidate {args.candidate} not in {sorted(arms)}")
    if args.reference not in arms:
        raise SystemExit(f"Reference {args.reference} not in {sorted(arms)}")

    rep = compare_multiepoch_pair(arms, args.candidate, args.reference, eps=args.eps)
    txt = json.dumps(rep, indent=2, ensure_ascii=False)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(txt + "\n", encoding="utf-8")
    print(txt)
    return 0


if __name__ == "__main__":
    sys.exit(main())
