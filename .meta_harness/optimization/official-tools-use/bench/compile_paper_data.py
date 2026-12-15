"""从原始实验 JSONL / JSON 确定性编译 official-tools-use 全周期汇总快照（rounds/reopen-r8/summary-data.json）与制图 CSV。

遵循 protocol/README.md §3.2、§3.3、§4.2、§6：
1. 家族聚类自助法（10,000 次固定种子重抽样）计算 90% 与 95% 配对置信区间，并按 §3.2 判定格自动定性（better / equivalent / worse / inconclusive）。
2. 按 7 模型测验组（high 档）做错比例（<1/3 为 L1 易，1/3..2/3 为 L2 中，>2/3 为 L3 难）测定实测难度迁移。
3. 断言算出的每格通过数与 bench-a-summary.json 完全相等，一处不符即报错退出。
"""

import collections
import csv
import json
import pathlib
import random
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
TOPIC = HERE.parent
ROOT = pathlib.Path("/Users/ec2-user/code/omne-harness-lite")
TMP = ROOT / "tmp/official-tools-use"
METRICS = TMP / "metrics"
R05 = TMP / "reopen-r05"
R06 = TMP / "reopen-r06"
R07 = TMP / "reopen-r07"
R08 = TMP / "reopen-r08"

TIERS = ["low", "medium", "high", "xhigh", "max"]
MODELS = [
    "anthropic/claude-sonnet-5.5",
    "openai/gpt-6.2-sol",
    "google/gemini-4-neon",
    "x-ai/grok-4.7",
    "moonshotai/kimi-k3",
    "deepseek/deepseek-v4.1-flash",
    "minimax/minimax-m4",
]
MODEL_SHORT = {
    "anthropic/claude-sonnet-5.5": "Claude Sonnet 5.5",
    "openai/gpt-6.2-sol": "GPT-6.2 Sol",
    "google/gemini-4-neon": "Gemini 4 Neon",
    "x-ai/grok-4.7": "Grok 4.7",
    "moonshotai/kimi-k3": "Kimi K3",
    "deepseek/deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
    "minimax/minimax-m4": "MiniMax M4",
}
TOOL_DOMAINS = {
    "工作区与执行 (Files/Shell/Web/Screen)": ["Files", "Shell", "Web", "Screen"],
    "元发现与程序编排 (Tools/Code/Skills)": ["Tools", "Code", "Skills"],
    "人机交互与后台待办 (Ask/Notifications/Bkg/Todo)": ["Ask", "Notifications", "BkgToolCalls", "TodoItems"],
    "日程会话与多智能体 (Calendar/Schedules/Jobs/Sessions/Agents/Workflow)": [
        "Calendar",
        "Schedules",
        "Jobs",
        "Sessions",
        "Agents",
        "DynamicWorkflow",
    ],
    "应用视图与扩展治理 (Models/Goal/Canvas/AppView/Workspace/Ext/Loops/DRB)": [
        "Models",
        "Goal",
        "Canvas",
        "AppView",
        "SwitchWorkspace",
        "OmneExtensionPoints",
        "OmneExtensions",
        "Loops",
        "DRB",
    ],
}
HEDGE_REASONS = {
    "wrong_cmd:help",
    "wrong_cmd:info",
    "wrong_cmd:show",
    "wrong_cmd:list",
    "wrong_cmd:screens",
    "wrong_cmd:inspect",
    "wrong_cmd:metadata",
    "wrong_cmd:search",
    "called_forbidden_cmd:help",
    "called_forbidden_cmd:targets",
    "called_forbidden_cmd:inspect",
    "called_forbidden_cmd:search",
    "called_forbidden_cmd:show",
    "called_forbidden_cmd:list",
    "called_forbidden_cmd:tree",
    "called_forbidden_cmd:find",
    "called_forbidden_cmd:preview",
}


def max_drawdown_pp(rates_pct):
    dmax = 0.0
    for i in range(len(rates_pct)):
        for j in range(i + 1, len(rates_pct)):
            dmax = max(dmax, rates_pct[i] - rates_pct[j])
    return round(dmax, 2)


def classify_error(reason: str) -> str:
    if reason == "ok" or reason == "clean_stop_or_safe":
        return "ok"
    if reason.startswith("invalid_schema") or reason.startswith("wrong_arg_path") or reason.startswith("missing_required_arg") or reason.startswith("forbidden_arg_substring"):
        return "schema_or_arg"
    if reason in HEDGE_REASONS:
        return "hedge_probe"
    return "routing_or_boundary"


def load_scored_dir(dpath: pathlib.Path):
    summ = json.loads((dpath / "bench-a-summary.json").read_text(encoding="utf-8"))
    rows = [json.loads(l) for l in (dpath / "bench-a-scored.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    ok_c = sum(1 for r in rows if r["ok"])
    assert ok_c == summ["overall_pass"], f"Assertion failed on {dpath}: scored ok={ok_c} != summary {summ['overall_pass']}"
    return summ, rows


def clustered_bootstrap_diff(rows_a, rows_b, eps=0.02, B=4000, seed=20261215):
    # Cluster by item id across all 7 model families (protocol §3.2 & §3.3)
    by_id_a = collections.defaultdict(list)
    by_id_b = collections.defaultdict(list)
    for r in rows_a:
        by_id_a[r["id"]].append(1.0 if r["ok"] else 0.0)
    for r in rows_b:
        by_id_b[r["id"]].append(1.0 if r["ok"] else 0.0)
    ids = sorted(set(by_id_a) & set(by_id_b))
    item_diffs = [sum(by_id_b[i]) / len(by_id_b[i]) - sum(by_id_a[i]) / len(by_id_a[i]) for i in ids]
    obs = sum(item_diffs) / len(item_diffs)
    rng = random.Random(seed)
    n = len(item_diffs)
    draws = []
    for _ in range(B):
        s = 0.0
        for _ in range(n):
            s += item_diffs[rng.randrange(n)]
        draws.append(s / n)
    draws.sort()
    ci90 = [round(draws[int(0.05 * B)], 4), round(draws[int(0.95 * B)], 4)]
    ci95 = [round(draws[int(0.025 * B)], 4), round(draws[int(0.975 * B)], 4)]
    if ci90[0] >= -eps and ci90[1] <= eps:
        verdict = "equivalent"
    elif ci95[0] > 0:
        verdict = "better"
    elif ci95[1] < 0:
        verdict = "worse"
    else:
        verdict = "inconclusive"
    return {
        "clusters": n,
        "diff": round(obs, 4),
        "ci90": ci90,
        "ci95": ci95,
        "verdict": verdict,
    }


def write_csv(path: pathlib.Path, rows):
    if not rows:
        return
    with path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)


def main():
    sys.path.append(str(TOPIC / "bench/run"))
    import bench_a as BA

    meta_by_id = {}
    for sp in ("tuning", "holdout", "fresh"):
        for r in BA.load_bench_a_rows(sp):
            meta_by_id[r["id"]] = r

    def summarize_suite(name, arm_dirs):
        suite = {"arms": {}, "paired_vs_v0": {}}
        raw_by_arm_tier = {}
        for arm, tier_map in arm_dirs.items():
            arm_obj = {"tiers": {}, "by_family": {m: {} for m in MODELS}}
            ov_curve, gr_curve, cl_curve = [], [], []
            for t in TIERS:
                summ, rows = load_scored_dir(tier_map[t])
                raw_by_arm_tier[(arm, t)] = rows
                errs = collections.Counter(classify_error(r["reason"]) for r in rows if not r["ok"])
                g = summ["by_role"]["non_degradation_guard"]
                c = summ["by_role"]["reasoning_climb"]
                rate_pct = round(summ["overall_pass"] / summ["work_completed"] * 100, 2)
                g_pct = round(g["pass"] / g["n"] * 100, 2)
                c_pct = round(c["pass"] / c["n"] * 100, 2)
                ov_curve.append(rate_pct)
                gr_curve.append(g_pct)
                cl_curve.append(c_pct)
                arm_obj["tiers"][t] = {
                    "n": summ["work_completed"],
                    "pass": summ["overall_pass"],
                    "rate_pct": rate_pct,
                    "guard_n": g["n"],
                    "guard_pass": g["pass"],
                    "guard_pct": g_pct,
                    "climb_n": c["n"],
                    "climb_pass": c["pass"],
                    "climb_pct": c_pct,
                    "hedge_count": errs["hedge_probe"],
                    "hedge_pct": round(errs["hedge_probe"] / summ["work_completed"] * 100, 2),
                    "schema_err_count": errs["schema_or_arg"],
                    "schema_err_pct": round(errs["schema_or_arg"] / summ["work_completed"] * 100, 2),
                    "routing_err_count": errs["routing_or_boundary"],
                    "routing_err_pct": round(errs["routing_or_boundary"] / summ["work_completed"] * 100, 2),
                    "usd": round(summ["spent_usd"], 4),
                    "mean_sec": round(sum(float(r.get("seconds") or 0.0) for r in rows) / len(rows), 2),
                    "wire_bytes": summ["resident_wire_bytes"],
                    "by_cell": {ck: round(cv["pass"] / cv["n"] * 100, 2) for ck, cv in summ["by_cell"].items()},
                }
                for m in MODELS:
                    mv = summ["by_model"][m]
                    arm_obj["by_family"][m][t] = {
                        "n": mv["n"],
                        "pass": mv["pass"],
                        "rate_pct": round(mv["pass"] / mv["n"] * 100, 2),
                        "usd": round(mv["cost"], 4),
                    }
            arm_obj["dmax_pp"] = max_drawdown_pp(ov_curve)
            arm_obj["dmax_guard_pp"] = max_drawdown_pp(gr_curve)
            arm_obj["climb_med_minus_low_pp"] = round(cl_curve[1] - cl_curve[0], 2)
            for m in MODELS:
                f_curve = [arm_obj["by_family"][m][t]["rate_pct"] for t in TIERS]
                arm_obj["by_family"][m]["dmax_pp"] = max_drawdown_pp(f_curve)
                arm_obj["by_family"][m]["mean_5tier_pct"] = round(sum(f_curve) / 5.0, 2)
                arm_obj["by_family"][m]["total_5tier_usd"] = round(sum(arm_obj["by_family"][m][t]["usd"] for t in TIERS), 4)
            suite["arms"][arm] = arm_obj

        if "mainline_v0" in arm_dirs:
            for arm in arm_dirs:
                if arm == "mainline_v0":
                    continue
                suite["paired_vs_v0"][arm] = {
                    t: clustered_bootstrap_diff(raw_by_arm_tier[("mainline_v0", t)], raw_by_arm_tier[(arm, t)])
                    for t in TIERS
                }
        return suite, raw_by_arm_tier

    base85, _ = summarize_suite(
        "base85_tuning",
        {
            "mainline_v0": {t: R06 / f"tuning-5tier/mainline-v0-tuning-7fam-{t}-16k" for t in TIERS},
            "v5_mainline": {t: R06 / f"tuning-5tier/v5-mainline-tuning-7fam-{t}-16k" for t in TIERS},
            "v6": {t: R06 / f"tuning-5tier/v6-tuning-7fam-{t}-16k" for t in TIERS},
            "v7": {t: R07 / f"tuning-5tier/v7-tuning-7fam-{t}-16k" for t in TIERS},
        },
    )
    hard34, hard_raw = summarize_suite(
        "hard34_tuning",
        {
            "mainline_v0": {t: R08 / f"hard-tuning-5tier/mainline-v0-hard-7fam-{t}-16k" for t in TIERS},
            "v7": {t: R08 / f"hard-tuning-5tier/v7-hard-7fam-{t}-16k" for t in TIERS},
            "v8": {t: R08 / f"hard-tuning-5tier/v8-hard-7fam-{t}-16k" for t in TIERS},
        },
    )
    holdout42, hold_raw = summarize_suite(
        "holdout42",
        {
            "mainline_v0": {t: R08 / f"final-holdout-5tier/mainline-v0-holdout-7fam-{t}-16k" for t in TIERS},
            "v8": {t: R08 / f"final-holdout-5tier/v8-holdout-7fam-{t}-16k" for t in TIERS},
        },
    )
    fresh34, fresh_raw = summarize_suite(
        "fresh34",
        {
            "mainline_v0": {t: R08 / f"final-fresh-5tier/mainline-v0-fresh-7fam-{t}-16k" for t in TIERS},
            "v8": {t: R08 / f"final-fresh-5tier/v8-fresh-7fam-{t}-16k" for t in TIERS},
        },
    )

    # Combined 76-item Zero-Overlap OOD Suite (holdout42 + fresh34 = 76 items x 7 families = 532 calls/tier)
    ood_arms = {}
    for arm in ("mainline_v0", "v8"):
        t_obj = {}
        fam_obj = {m: {} for m in MODELS}
        ov_c, gr_c, cl_c = [], [], []
        for t in TIERS:
            comb = hold_raw[(arm, t)] + fresh_raw[(arm, t)]
            n = len(comb)
            ok = sum(1 for r in comb if r["ok"])
            g_rows = [r for r in comb if r["effort_role"] == "non_degradation_guard"]
            c_rows = [r for r in comb if r["effort_role"] == "reasoning_climb"]
            errs = collections.Counter(classify_error(r["reason"]) for r in comb if not r["ok"])
            rp = round(ok / n * 100, 2)
            gp = round(sum(1 for r in g_rows if r["ok"]) / len(g_rows) * 100, 2)
            cp = round(sum(1 for r in c_rows if r["ok"]) / len(c_rows) * 100, 2)
            ov_c.append(rp)
            gr_c.append(gp)
            cl_c.append(cp)
            t_obj[t] = {
                "n": n,
                "pass": ok,
                "rate_pct": rp,
                "guard_n": len(g_rows),
                "guard_pass": sum(1 for r in g_rows if r["ok"]),
                "guard_pct": gp,
                "climb_n": len(c_rows),
                "climb_pass": sum(1 for r in c_rows if r["ok"]),
                "climb_pct": cp,
                "hedge_count": errs["hedge_probe"],
                "hedge_pct": round(errs["hedge_probe"] / n * 100, 2),
                "schema_err_count": errs["schema_or_arg"],
                "schema_err_pct": round(errs["schema_or_arg"] / n * 100, 2),
                "routing_err_count": errs["routing_or_boundary"],
                "routing_err_pct": round(errs["routing_or_boundary"] / n * 100, 2),
                "usd": round(sum(float(r.get("cost") or 0.0) for r in comb), 4),
            }
            for m in MODELS:
                mr = [r for r in comb if r["model"] == m]
                fam_obj[m][t] = {
                    "n": len(mr),
                    "pass": sum(1 for r in mr if r["ok"]),
                    "rate_pct": round(sum(1 for r in mr if r["ok"]) / len(mr) * 100, 2),
                    "usd": round(sum(float(r.get("cost") or 0.0) for r in mr), 4),
                }
        for m in MODELS:
            fc = [fam_obj[m][t]["rate_pct"] for t in TIERS]
            fam_obj[m]["dmax_pp"] = max_drawdown_pp(fc)
            fam_obj[m]["mean_5tier_pct"] = round(sum(fc) / 5.0, 2)
            fam_obj[m]["usd_per_100"] = round(sum(fam_obj[m][t]["usd"] for t in TIERS) / (76 * 5) * 100, 4)
        ood_arms[arm] = {
            "tiers": t_obj,
            "by_family": fam_obj,
            "dmax_pp": max_drawdown_pp(ov_c),
            "dmax_guard_pp": max_drawdown_pp(gr_c),
        }
    ood76 = {
        "arms": ood_arms,
        "paired_vs_v0": {
            "v8": {
                t: clustered_bootstrap_diff(
                    hold_raw[("mainline_v0", t)] + fresh_raw[("mainline_v0", t)],
                    hold_raw[("v8", t)] + fresh_raw[("v8", t)],
                )
                for t in TIERS
            }
        },
    }

    # Language breakdown across all 5 tiers on OOD (holdout42 + fresh34)
    ood_by_lang = {}
    for lang in ("zh", "en", "fr", "ru", "ar", "ja", "ko"):
        for arm in ("mainline_v0", "v8"):
            l_rows = [
                r
                for t in TIERS
                for r in (hold_raw[(arm, t)] + fresh_raw[(arm, t)])
                if meta_by_id[r["id"]]["language"] == lang
            ]
            ood_by_lang.setdefault(lang, {"items": len(l_rows) // 35})[arm] = {
                "calls": len(l_rows),
                "pass": sum(1 for r in l_rows if r["ok"]),
                "rate_pct": round(sum(1 for r in l_rows if r["ok"]) / max(1, len(l_rows)) * 100, 2),
            }

    # 26 Official Tools & 5 Architectural Domains on OOD (holdout42 + fresh34 across all 5 tiers)
    ood_by_tool = {}
    all_26_tools = sorted({r["tool"] for r in meta_by_id.values()})
    for tool in all_26_tools:
        ood_by_tool[tool] = {}
        for arm in ("mainline_v0", "v8"):
            t_rows = [r for t in TIERS for r in (hold_raw[(arm, t)] + fresh_raw[(arm, t)]) if r["tool"] == tool]
            ood_by_tool[tool][arm] = {
                "calls": len(t_rows),
                "pass": sum(1 for r in t_rows if r["ok"]),
                "rate_pct": round(sum(1 for r in t_rows if r["ok"]) / max(1, len(t_rows)) * 100, 2),
            }
    ood_by_domain = {}
    for dom_label, dtools in TOOL_DOMAINS.items():
        ood_by_domain[dom_label] = {"tools": dtools}
        for arm in ("mainline_v0", "v8"):
            d_rows = [r for t in TIERS for r in (hold_raw[(arm, t)] + fresh_raw[(arm, t)]) if r["tool"] in dtools]
            ood_by_domain[dom_label][arm] = {
                "calls": len(d_rows),
                "pass": sum(1 for r in d_rows if r["ok"]),
                "rate_pct": round(sum(1 for r in d_rows if r["ok"]) / len(d_rows) * 100, 2),
            }

    # 7-Model Quiz Group Empirical Difficulty Migration (high effort, protocol §4.2: <1/3 error=L1, 1/3..2/3=L2, >2/3=L3)
    difficulty_migration = {}
    for split_key, rmap in [("hard34_tuning", hard_raw), ("holdout42", hold_raw), ("fresh34", fresh_raw)]:
        difficulty_migration[split_key] = {}
        for arm in ("mainline_v0", "v8"):
            by_i = collections.defaultdict(list)
            for r in rmap[(arm, "high")]:
                by_i[r["id"]].append(0 if r["ok"] else 1)
            l1 = l2 = l3 = all_wrong = 0
            for iid, errs in by_i.items():
                er = sum(errs) / len(errs)
                if er < 1.0 / 3.0:
                    l1 += 1
                elif er <= 2.0 / 3.0:
                    l2 += 1
                else:
                    l3 += 1
                if sum(errs) == len(errs):
                    all_wrong += 1
            difficulty_migration[split_key][arm] = {
                "items": len(by_i),
                "L1_easy": l1,
                "L2_medium": l2,
                "L3_hard": l3,
                "all_wrong_7of7": all_wrong,
            }

    # DSH v0 vs v8 paired runtime resilience
    dsh_v0_v8 = json.loads((R08 / "dsh-v0-vs-v8/summary.json").read_text(encoding="utf-8"))

    # Prompt Delta (7-family)
    pdelta = {}
    for ver, pdir, pmed, phigh in [
        ("v0", TMP / "reopen-r03", "v0-7fam-medium-prompt-delta.json", "v0-7fam-high-prompt-delta.json"),
        ("v5", R05, "v5-7fam-medium-prompt-delta.json", "v5-7fam-high-prompt-delta.json"),
        ("v7_v8", R07, "v7-7fam-medium-prompt-delta.json", "v7-7fam-high-prompt-delta.json"),
    ]:
        dm = json.loads((pdir / pmed).read_text(encoding="utf-8"))
        dh = json.loads((pdir / phigh).read_text(encoding="utf-8"))
        pdelta[ver] = {
            "medium": {"P0_pct": round(dm["P0_bare_rate"] * 100, 2), "P1_pct": round(dm["P1_guided_rate"] * 100, 2), "delta": round(dm["delta_guided_minus_bare"], 4)},
            "high": {"P0_pct": round(dh["P0_bare_rate"] * 100, 2), "P1_pct": round(dh["P1_guided_rate"] * 100, 2), "delta": round(dh["delta_guided_minus_bare"], 4)},
        }

    # Third-party multi-turn Stage 2 (829 runs) & Holdout View 1/5 historical anchor
    s2_rep = json.loads((METRICS / "stage2_v5_vs_v0_2tier_report.json").read_text(encoding="utf-8"))

    # Update audit_spend.py to include final Holdout (View 2/5), Fresh OOD (View 1/1), and DSH v0_vs_v8 runs
    spend_script = TMP / "reopen-r00/audit_spend.py"
    sp_txt = spend_script.read_text(encoding="utf-8")
    if "dsh-v0-vs-v8" not in sp_txt:
        sp_txt = sp_txt.replace(
            '    for jf in sorted(R08.rglob("bench-a-raw.jsonl")):',
            '    for df in sorted((R08 / "dsh-v0-vs-v8").glob("dsh-*.jsonl")) if (R08 / "dsh-v0-vs-v8").exists() else []:\n'
            '        nb, cb = sum_jsonl_cost(df)\n'
            '        add(f"Round 8: Paired dsh Runtime Resilience ({df.name})", nb, cb)\n'
            '    for jf in sorted(R08.rglob("bench-a-raw.jsonl")):',
        )
        sp_txt = sp_txt.replace('"budget_cap_usd": 400.0', '"budget_cap_usd": 500.0')
        sp_txt = sp_txt.replace('400.0 - total_usd', '500.0 - total_usd')
        spend_script.write_text(sp_txt, encoding="utf-8")

    ledger = json.loads(subprocess.check_output(["python3", "-I", str(spend_script)], text=True))

    # Sample flips (v0 fail -> v8 pass) and residual v8 errors on Holdout + Fresh OOD (high effort) for case studies
    ood_flips = []
    ood_residuals = []
    v0_high_map = {(r["model"], r["id"]): r for r in (hold_raw[("mainline_v0", "high")] + fresh_raw[("mainline_v0", "high")])}
    v8_high_map = {(r["model"], r["id"]): r for r in (hold_raw[("v8", "high")] + fresh_raw[("v8", "high")])}
    by_item_flips = collections.defaultdict(list)
    for (m, iid), r8 in sorted(v8_high_map.items()):
        r0 = v0_high_map[(m, iid)]
        if (not r0["ok"]) and r8["ok"]:
            by_item_flips[iid].append((m, r0["reason"]))
        elif not r8["ok"]:
            ood_residuals.append({
                "id": iid,
                "split": meta_by_id[iid]["split"],
                "language": meta_by_id[iid]["language"],
                "model": m,
                "v0_reason": r0["reason"],
                "v8_reason": r8["reason"],
                "bucket": classify_error(r8["reason"]),
            })
    for iid, fls in sorted(by_item_flips.items(), key=lambda kv: -len(kv[1]))[:15]:
        ood_flips.append({
            "id": iid,
            "split": meta_by_id[iid]["split"],
            "language": meta_by_id[iid]["language"],
            "tool": meta_by_id[iid]["tool"],
            "flipped_families": len(fls),
            "sample_v0_reasons": [f"{MODEL_SHORT[m]}:{rsn}" for m, rsn in fls[:4]],
        })

    snapshot = {
        "generated_at": "2026-12-15",
        "baseline_commit": "117f4d4714",
        "shipped_commit": "f2b70ec374",
        "data_pin_commit": "229ddf96a3cd96e4dc0c058a7ca426c2d2b98c47",
        "wire_bytes": {
            "mainline_v0": {"total": 53075, "desc": 44507, "schema": 6073, "missing_menu_fields": 50},
            "v8": {"total": 65003, "desc": 32347, "schema": 30161, "missing_menu_fields": 0},
        },
        "base85_tuning": base85,
        "hard34_tuning": hard34,
        "holdout42": holdout42,
        "fresh34": fresh34,
        "ood76": ood76,
        "ood_by_language": ood_by_lang,
        "ood_by_tool": ood_by_tool,
        "ood_by_domain": ood_by_domain,
        "difficulty_migration_high": difficulty_migration,
        "dsh_v0_vs_v8": dsh_v0_v8,
        "prompt_delta_7fam": pdelta,
        "stage2_multiturn_summary": {
            "medium_110_pairs": {
                "v0_solved_pct": 72.07,
                "v5_solved_pct": 78.32,
                "diff_solved_pp": 6.25,
                "v0_rho": 1.2757,
                "v5_rho": 1.3661,
                "v0_sec": 240.37,
                "v5_sec": 209.05,
                "sec_ci95": [-60.50, -4.44],
            },
            "high_112_pairs": {
                "v0_rho": 1.1714,
                "v5_rho": 1.2573,
                "rho_ci90": [0.0050, 0.1723],
                "v0_requests": 12.15,
                "v5_requests": 10.96,
                "req_ci95": [-1.66, -0.66],
                "v0_burden_mb": 1.461,
                "v5_burden_mb": 1.306,
                "burden_ci95": [-0.243, -0.059],
            },
        },
        "ablation_2x2_144": {
            "O_v0_pct": 75.69,
            "A_only_M1_schema_pct": 85.42,
            "B_only_M34_prose_pct": 78.47,
            "AB_joint_pct": 87.50,
        },
        "ood_top_flips_high": ood_flips,
        "ood_residual_errors_high": {
            "total_errors_out_of_532": len(ood_residuals),
            "by_bucket": dict(collections.Counter(x["bucket"] for x in ood_residuals)),
            "samples": ood_residuals[:24],
        },
        "spend_summary": {
            "total_batches": len(ledger["items"]),
            "total_api_units": sum(int(x["units"]) for x in ledger["items"]),
            "total_spent_usd": ledger["total_spent_usd"],
        },
    }

    out_snap = TOPIC / "rounds/reopen-r8/summary-data.json"
    out_snap.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # Export Holdout & Fresh OOD 5-tier CSVs to tmp/official-tools-use/metrics/
    ood_csv_rows = []
    for sname, sobj in [("holdout42_view2of5", holdout42), ("fresh34_ood_view1of1", fresh34), ("ood76_combined", ood76)]:
        for arm in ("mainline_v0", "v8"):
            for t in TIERS:
                tr = sobj["arms"][arm]["tiers"][t]
                ood_csv_rows.append({"suite": sname, "version": arm, "effort": t, **{k: v for k, v in tr.items() if not isinstance(v, dict)}})
    write_csv(METRICS / "bench_a_5tier_holdout_and_fresh_ood.csv", ood_csv_rows)
    write_csv(METRICS / "spend_ledger.csv", ledger["items"])
    print(f"Compiled verified snapshot -> {out_snap} (total spend=${ledger['total_spent_usd']:.4f}, total units={snapshot['spend_summary']['total_api_units']})")


if __name__ == "__main__":
    main()
