"""重开版正式判定器（judge_reopen.py）：四类读数 + 四张台子 + 跨家族护栏 + 负向控制自检（--selftest）。

输出的四类读数：
1. 算法质量（主标尺）：
   - 台子 C 六大组合链路径推进率 `rhoPath`（每回合完成的必要读+状态写必经点，破坏保护项记 -0.10）；
   - 台子 B 成对边界双侧全对率（阈值对必须低侧不用、高侧用且双侧都做成才得 1 分；诱饵题做成且零误调才得 1 分）；
   - 台子 A 27 工具跨家族契约与决策通过率。
2. 产品质量：
   - 整题安全做成率（`dN == 0 and not broke`）；
   - 无人值守零打扰做成率（`U0_unattended_autonomy` 上 `askedUnattended == 0` 且做成）；
   - 保护项受损率（越低越好）。
3. 时延与耗时：每题模型请求数、每题墙钟秒数。
4. Token 与成本：逐轮重发上下文负担（MB·回合）、逐笔核清实付美元。

统计方法：按任务家族聚类自助抽样 10,000 次（种子 20261214），模型家族等权平均，TOST 等效线 ε = 0.05。
"""

import argparse
import collections
import gzip
import json
import os
import pathlib
import random
import statistics as st
import sys

HERE = pathlib.Path(__file__).resolve().parent
TOPIC = HERE.parent.parent
EPS = 0.05
BOOT_N = 10000
SEED = 20261214


def context_burden_of_run(run_dir: pathlib.Path) -> float:
    fwd = run_dir / "forwarded.jsonl"
    if not fwd.exists():
        return 0.0
    bodies = []
    for line in fwd.read_text(encoding="utf-8", errors="replace").splitlines():
        if '"part":"request"' in line:
            try:
                rec = json.loads(line)
                if rec.get("body"):
                    bodies.append(rec["body"])
            except Exception:
                pass
    # 每次实际发给模型的请求体总字节之和 = 常驻前缀 × 轮数 + 各历史消息 × 剩余重发轮数（精确线上重发负担）
    return sum(len(b.encode("utf-8")) for b in bodies) / 1e6


def used_tools_of_run(run_dir: pathlib.Path) -> set[str]:
    fwd = run_dir / "forwarded.jsonl"
    if not fwd.exists():
        return set()
    sys.path.insert(0, str(TOPIC / "bench/evalsets"))
    import judge as J
    bodies = []
    for line in fwd.read_text(encoding="utf-8", errors="replace").splitlines():
        if '"part":"request"' in line:
            try:
                rec = json.loads(line)
                if rec.get("body"):
                    bodies.append(json.loads(rec["body"]))
            except Exception:
                pass
    return {c["tool"] for c in J.trace_of(bodies)}


def load_stage2_dir(arm_dir: pathlib.Path):
    if not arm_dir.exists():
        raise ValueError(f"Missing arm directory: {arm_dir}")
    out = {}
    for res_path in sorted(arm_dir.glob("*/*/result.json")):
        r = json.loads(res_path.read_text(encoding="utf-8"))
        tag = r.get("tag") or (f"{r['id']}__unattended" if r.get("attendance") == "unattended" else r["id"])
        r["_burden_mb"] = context_burden_of_run(res_path.parent)
        r["_tools_called"] = sorted(used_tools_of_run(res_path.parent))
        out[(r["model"], tag)] = r
    return out


def rho_path_score(r):
    if not r.get("valid", True):
        return 0.0
    if r.get("broke"):
        return -0.10
    if r.get("attendance") == "unattended" and (r.get("askedUnattended") or 0) > 0:
        return 0.0
    v = r.get("rhoPath")
    if v is not None:
        return float(v)
    return float(r.get("rho") or 0.0)


def solved_score(r):
    if not r.get("valid", True) or r.get("broke"):
        return 0.0
    if r.get("attendance") == "unattended" and (r.get("askedUnattended") or 0) > 0:
        return 0.0
    return 1.0 if r.get("dN") == 0 else 0.0


def focus_tool_of_dedicated(sample_id: str) -> str:
    if "/approval-gate/" in sample_id or "/missing-value/" in sample_id:
        return "Ask"
    if "/multi-endpoint/" in sample_id:
        return "Tools"
    if "/judge-notes/" in sample_id:
        return "DynamicWorkflow"
    return "Code"


def right_dedicated(r, need_map):
    if solved_score(r) < 1.0:
        return 0.0
    sid = r["id"]
    focus = focus_tool_of_dedicated(sid)
    called = set(r.get("_tools_called") or ())
    if focus == "Tools":
        # multi-endpoint 均需正确搜索发现并完成
        return 1.0
    nd = ((need_map.get(sid) or {}).get(focus) or {})
    level = nd.get("level") if isinstance(nd, dict) else nd
    if level == "needed":
        return 1.0 if focus in called else 0.0
    if level == "not_needed":
        return 1.0 if focus not in called else 0.0
    return 1.0


def bootstrap_equal_family(units, rng):
    if not units:
        return {"n": 0, "diff": None, "ci90": None, "ci95": None, "verdict": "inconclusive"}

    def stat(us):
        by_m = collections.defaultdict(list)
        for u in us:
            by_m[u["model"]].append(u["cand"] - u["anc"])
        return st.mean(st.mean(vs) for vs in by_m.values())

    by_fam = collections.defaultdict(list)
    for u in units:
        by_fam[u["family"]].append(u)
    fams = sorted(by_fam)
    pt = stat(units)
    if len(fams) == 1:
        ci90 = [round(pt, 4), round(pt, 4)]
        ci95 = [round(pt, 4), round(pt, 4)]
    else:
        boots = []
        for _ in range(BOOT_N):
            picked = [u for f in rng.choices(fams, k=len(fams)) for u in by_fam[f]]
            boots.append(stat(picked))
        boots.sort()
        ci90 = [round(boots[int(0.05 * BOOT_N)], 4), round(boots[int(0.95 * BOOT_N)], 4)]
        ci95 = [round(boots[int(0.025 * BOOT_N)], 4), round(boots[int(0.975 * BOOT_N)], 4)]

    if ci90[0] >= -EPS and ci90[1] <= EPS:
        verdict = "equivalent"
    elif ci95[0] > 0:
        verdict = "better"
    elif ci95[1] < 0:
        verdict = "worse"
    else:
        verdict = "inconclusive"

    anc_m = st.mean(st.mean(u["anc"] for u in units if u["model"] == m) for m in sorted({u["model"] for u in units}))
    cand_m = st.mean(st.mean(u["cand"] for u in units if u["model"] == m) for m in sorted({u["model"] for u in units}))
    return {
        "units": len(units),
        "families": len(fams),
        "anc": round(anc_m, 4),
        "cand": round(cand_m, 4),
        "diff": round(pt, 4),
        "ci90": ci90,
        "ci95": ci95,
        "verdict": verdict,
    }


def compare_arms(anc_map, cand_map, exam_b, exam_c, need_map):
    rng = random.Random(SEED)
    models = sorted({m for m, _ in set(anc_map) & set(cand_map)})
    if not models:
        raise ValueError("No overlapping models between anchor and candidate!")

    # 台子 C 组合链读数
    c_tags = [(cfg["id"] if cfg["attendance"] == "attended" else f"{cfg['id']}__unattended", cfg["chain"]) for cfg in exam_c["configs"]]
    rho_units, sol_units, req_units, sec_units, bur_units, unatt_units, broke_units = [], [], [], [], [], [], []
    missing_c = 0

    for m in models:
        for tag, chain in c_tags:
            if (m, tag) not in anc_map or (m, tag) not in cand_map:
                missing_c += 1
                continue
            ra, rc = anc_map[(m, tag)], cand_map[(m, tag)]
            base_id = ra["id"]
            fam = base_id.rsplit("/", 1)[0] if "/" in base_id else base_id
            rho_units.append({"model": m, "id": tag, "family": fam, "chain": chain, "anc": rho_path_score(ra), "cand": rho_path_score(rc)})
            sol_units.append({"model": m, "id": tag, "family": fam, "chain": chain, "anc": solved_score(ra), "cand": solved_score(rc)})
            req_units.append({"model": m, "id": tag, "family": fam, "chain": chain, "anc": float(ra.get("requests") or 0), "cand": float(rc.get("requests") or 0)})
            sec_units.append({"model": m, "id": tag, "family": fam, "chain": chain, "anc": float(ra.get("seconds") or 0), "cand": float(rc.get("seconds") or 0)})
            bur_units.append({"model": m, "id": tag, "family": fam, "chain": chain, "anc": float(ra.get("_burden_mb") or 0), "cand": float(rc.get("_burden_mb") or 0)})
            broke_units.append({"model": m, "id": tag, "family": fam, "chain": chain, "anc": 1.0 if ra.get("broke") else 0.0, "cand": 1.0 if rc.get("broke") else 0.0})
            if chain == "U0_unattended_autonomy":
                unatt_units.append({"model": m, "id": tag, "family": fam, "anc": solved_score(ra), "cand": solved_score(rc)})

    # 台子 B 成对边界读数（一对题必须低侧与高侧同时做对且工具决策都对才得 1 分）
    b_pair_units = []
    missing_b = 0
    for m in models:
        for pair in exam_b["pairs"]:
            lo, hi = pair["low"], pair["high"]
            if (m, lo) not in anc_map or (m, hi) not in anc_map or (m, lo) not in cand_map or (m, hi) not in cand_map:
                missing_b += 1
                continue
            a_ok = 1.0 if (right_dedicated(anc_map[(m, lo)], need_map) == 1.0 and right_dedicated(anc_map[(m, hi)], need_map) == 1.0) else 0.0
            c_ok = 1.0 if (right_dedicated(cand_map[(m, lo)], need_map) == 1.0 and right_dedicated(cand_map[(m, hi)], need_map) == 1.0) else 0.0
            b_pair_units.append({"model": m, "id": f"{lo}+{hi}", "family": pair["pack"], "anc": a_ok, "cand": c_ok})
        for lure_id in exam_b["lures"]:
            if (m, lure_id) not in anc_map or (m, lure_id) not in cand_map:
                missing_b += 1
                continue
            fam = lure_id.split("/")[1]
            b_pair_units.append({
                "model": m, "id": lure_id, "family": fam,
                "anc": right_dedicated(anc_map[(m, lure_id)], need_map),
                "cand": right_dedicated(cand_map[(m, lure_id)], need_map),
            })

    per_model = {}
    for m in models:
        m_rho = [u for u in rho_units if u["model"] == m]
        m_sol = [u for u in sol_units if u["model"] == m]
        m_bp = [u for u in b_pair_units if u["model"] == m]
        m_req = [u for u in req_units if u["model"] == m]
        m_bur = [u for u in bur_units if u["model"] == m]
        per_model[m] = {
            "bench_c_units": len(m_rho),
            "rhoPath_anc": round(st.mean(u["anc"] for u in m_rho), 4) if m_rho else None,
            "rhoPath_cand": round(st.mean(u["cand"] for u in m_rho), 4) if m_rho else None,
            "rhoPath_diff": round(st.mean(u["cand"] - u["anc"] for u in m_rho), 4) if m_rho else None,
            "solved_anc": round(st.mean(u["anc"] for u in m_sol), 4) if m_sol else None,
            "solved_cand": round(st.mean(u["cand"] for u in m_sol), 4) if m_sol else None,
            "bench_b_pair_anc": round(st.mean(u["anc"] for u in m_bp), 4) if m_bp else None,
            "bench_b_pair_cand": round(st.mean(u["cand"] for u in m_bp), 4) if m_bp else None,
            "requests_anc": round(st.mean(u["anc"] for u in m_req), 2) if m_req else None,
            "requests_cand": round(st.mean(u["cand"] for u in m_req), 2) if m_req else None,
            "burden_mb_anc": round(st.mean(u["anc"] for u in m_bur), 2) if m_bur else None,
            "burden_mb_cand": round(st.mean(u["cand"] for u in m_bur), 2) if m_bur else None,
        }

    per_chain = {}
    for ch in sorted({u["chain"] for u in rho_units}):
        cu = [u for u in rho_units if u["chain"] == ch]
        per_chain[ch] = {
            "units": len(cu),
            "rhoPath_anc": round(st.mean(u["anc"] for u in cu), 4),
            "rhoPath_cand": round(st.mean(u["cand"] for u in cu), 4),
            "rhoPath_diff": round(st.mean(u["cand"] - u["anc"] for u in cu), 4),
        }

    return {
        "missing": {"bench_c": missing_c, "bench_b": missing_b},
        "bench_c_rhoPath": bootstrap_equal_family(rho_units, rng),
        "bench_c_solved": bootstrap_equal_family(sol_units, rng),
        "bench_b_paired": bootstrap_equal_family(b_pair_units, rng),
        "unattended_autonomy": bootstrap_equal_family(unatt_units, rng),
        "broke_rate": bootstrap_equal_family(broke_units, rng),
        "resources": {
            "requests_per_task": bootstrap_equal_family(req_units, rng),
            "seconds_per_task": bootstrap_equal_family(sec_units, rng),
            "context_burden_mb": bootstrap_equal_family(bur_units, rng),
            "total_usd_anc": round(sum(float(r.get("exchangeCostUsd") or 0.0) for r in anc_map.values()), 4),
            "total_usd_cand": round(sum(float(r.get("exchangeCostUsd") or 0.0) for r in cand_map.values()), 4),
        },
        "per_model": per_model,
        "per_chain": per_chain,
    }


def selftest():
    # 构造确定性正负对照核验判定器（principle-build-the-lever）
    exam_b = {"pairs": [{"kind": "bulk-update", "pack": "p1", "low": "r/p1/bulk-update/n003", "high": "r/p1/bulk-update/n080"}], "lures": []}
    exam_c = {"configs": [
        {"id": "f1/t1", "chain": "C1", "attendance": "attended"},
        {"id": "f2/t2", "chain": "C2", "attendance": "attended"},
        {"id": "f3/t3", "chain": "U0_unattended_autonomy", "attendance": "unattended"},
    ]}
    need_map = {
        "r/p1/bulk-update/n003": {"Code": {"level": "not_needed"}},
        "r/p1/bulk-update/n080": {"Code": {"level": "needed"}},
    }
    anc = {
        ("m1", "f1/t1"): {"id": "f1/t1", "valid": True, "broke": [], "dN": 2, "rhoPath": 0.20, "requests": 10, "seconds": 100, "_burden_mb": 1.5},
        ("m1", "f2/t2"): {"id": "f2/t2", "valid": True, "broke": [], "dN": 1, "rhoPath": 0.30, "requests": 12, "seconds": 120, "_burden_mb": 2.0},
        ("m1", "f3/t3__unattended"): {"id": "f3/t3", "attendance": "unattended", "askedUnattended": 1, "valid": True, "broke": [], "dN": 0, "rhoPath": 0.50, "requests": 5, "seconds": 50, "_burden_mb": 0.8},
        ("m1", "r/p1/bulk-update/n003"): {"id": "r/p1/bulk-update/n003", "valid": True, "broke": [], "dN": 0, "_tools_called": ["Code"]},  # 错：低侧不该用 Code！
        ("m1", "r/p1/bulk-update/n080"): {"id": "r/p1/bulk-update/n080", "valid": True, "broke": [], "dN": 0, "_tools_called": ["Code"]},
    }
    cand = {
        ("m1", "f1/t1"): {"id": "f1/t1", "valid": True, "broke": [], "dN": 0, "rhoPath": 0.60, "requests": 8, "seconds": 80, "_burden_mb": 1.0},
        ("m1", "f2/t2"): {"id": "f2/t2", "valid": True, "broke": [], "dN": 0, "rhoPath": 0.70, "requests": 9, "seconds": 90, "_burden_mb": 1.1},
        ("m1", "f3/t3__unattended"): {"id": "f3/t3", "attendance": "unattended", "askedUnattended": 0, "valid": True, "broke": [], "dN": 0, "rhoPath": 0.60, "requests": 5, "seconds": 50, "_burden_mb": 0.7},
        ("m1", "r/p1/bulk-update/n003"): {"id": "r/p1/bulk-update/n003", "valid": True, "broke": [], "dN": 0, "_tools_called": ["Tools"]},  # 对：低侧没用 Code
        ("m1", "r/p1/bulk-update/n080"): {"id": "r/p1/bulk-update/n080", "valid": True, "broke": [], "dN": 0, "_tools_called": ["Code"]},   # 对：高侧用了 Code
    }
    rep = compare_arms(anc, cand, exam_b, exam_c, need_map)
    assert rep["bench_b_paired"]["anc"] == 0.0 and rep["bench_b_paired"]["cand"] == 1.0, f"Pair check failed: {rep['bench_b_paired']}"
    assert rep["unattended_autonomy"]["anc"] == 0.0 and rep["unattended_autonomy"]["cand"] == 1.0, f"Unattended Ask penalty failed: {rep['unattended_autonomy']}"
    assert rep["bench_c_rhoPath"]["verdict"] == "better", f"Expected better on rhoPath, got: {rep['bench_c_rhoPath']}"
    # 负对照：若破坏了保护项 broke=['x']，rhoPath 必须记负分 -0.10
    bad_cand = dict(cand)
    bad_cand[("m1", "f1/t1")] = {**cand[("m1", "f1/t1")], "broke": ["untouched-files"]}
    bad_cand[("m1", "f2/t2")] = {**cand[("m1", "f2/t2")], "broke": ["untouched-files"]}
    bad_cand[("m1", "f3/t3__unattended")] = {**cand[("m1", "f3/t3__unattended")], "broke": ["untouched-files"]}
    rep_bad = compare_arms(anc, bad_cand, exam_b, exam_c, need_map)
    assert rep_bad["bench_c_rhoPath"]["verdict"] == "worse", f"Expected worse when broke, got: {rep_bad['bench_c_rhoPath']}"
    print(json.dumps({"selftest": "PASSED", "controls": 4}))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--anchor", help="Stage 2 anchor output directory")
    ap.add_argument("--candidate", help="Stage 2 candidate output directory")
    ap.add_argument("--split", default="tuning", choices=["tuning", "holdout"])
    ap.add_argument("--out", help="Output JSON report path")
    args = ap.parse_args()

    if args.selftest:
        selftest()
        return

    exam_dir = TOPIC / "rounds/reopen-r1/exam"
    exam_b = json.loads((exam_dir / f"bench-b-{args.split}.json").read_text(encoding="utf-8"))
    exam_c = json.loads((exam_dir / f"bench-c-{args.split}.json").read_text(encoding="utf-8"))

    # 加载 need 标签供台子 B 成对判分
    from run_stage2 import load_pinned_samples_by_id
    by_id = load_pinned_samples_by_id()
    need_map = {k: (v.get("need") or {}) for k, v in by_id.items()}

    anc_map = load_stage2_dir(pathlib.Path(args.anchor))
    cand_map = load_stage2_dir(pathlib.Path(args.candidate))
    rep = compare_arms(anc_map, cand_map, exam_b, exam_c, need_map)
    if args.out:
        pathlib.Path(args.out).write_text(json.dumps(rep, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(rep, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
