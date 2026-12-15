"""生成并冻结重开版四张台子的考卷清单（rounds/reopen-r1/exam/）。

从钉住的私有评测仓（data-pin.json）确定性抽取，校验每个文件的 SHA-256 与 manifest.json 一致：
- bench-a-tuning.json（81 题：27 个官方工具 × 3 类处境）与 bench-a-holdout.json（27 题）
- bench-b-tuning.json（16 题 = 7 对阈值孪生题 + 2 道批处理诱饵题，覆盖 Code / Ask / Tools / DynamicWorkflow）与 bench-b-holdout.json（16 题）
- bench-c-tuning.json（24 道六大组合链均衡题 C1..C6 各 4 题，子旋钮一一覆盖 long_job/stuck_job/remind/job_history/watch_and_tell/web_docs/web_trap/web_many/big_edit + 4 道非对话源无人值守孪生配置 = 28 个运行配置）与 bench-c-holdout.json
"""

import collections
import gzip
import hashlib
import json
import os
import pathlib
import subprocess

HERE = pathlib.Path(__file__).resolve().parent
TOPIC = HERE.parent.parent
EXAM_DIR = TOPIC / "rounds/reopen-r1/exam"
DIALOGUE_PREFIXES = ("tau2-", "ecombench/")


def load_pinned_repo():
    pin = json.loads((TOPIC / "data-pin.json").read_text(encoding="utf-8"))
    bench_root = pathlib.Path(os.environ.get("OMNE_BENCHMARKS_DIR", "/Users/ec2-user/code/omne-harness-benchmarks-otu"))
    actual = subprocess.check_output(["git", "-C", str(bench_root), "rev-parse", "HEAD"], text=True).strip()
    if actual != pin["commit"]:
        raise SystemExit(f"Benchmark HEAD {actual} != pinned {pin['commit']}")
    data_dir = bench_root / pin["path"]
    manifest = json.loads((data_dir / "manifest.json").read_text(encoding="utf-8"))
    rows = []
    for rel, meta in sorted(manifest["files"].items()):
        p = data_dir / rel
        raw = p.read_bytes()
        if hashlib.sha256(raw).hexdigest() != meta["sha256"]:
            raise SystemExit(f"SHA-256 mismatch on {rel}")
        split = "tuning" if ".tuning." in rel else "holdout"
        subset = rel.split("/")[0]
        with gzip.open(p, "rt", encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    r = json.loads(line)
                    r["_subset"] = subset
                    r["_split"] = split
                    rows.append(r)
    return pin["commit"], rows


def pick_bench_b(rows, split):
    ded = {r["id"]: r for r in rows if r["_subset"] == "dedicated-code" and r["_split"] == split}
    by_pack = collections.defaultdict(dict)
    for rid in ded:
        parts = rid.split("/")
        if len(parts) >= 4:
            by_pack[(parts[1], parts[2])][parts[3]] = rid

    pairs = []
    chosen_ids = []

    def add_pair(kind, s1, s2, idx=0):
        cands = sorted(p for (p, k), m in by_pack.items() if k == kind and s1 in m and s2 in m)
        if cands:
            p = cands[idx % len(cands)]
            id1, id2 = by_pack[(p, kind)][s1], by_pack[(p, kind)][s2]
            pairs.append({"kind": kind, "pack": p, "low": id1, "high": id2})
            chosen_ids.extend([id1, id2])

    add_pair("bulk-update", "n003", "n080", 0)
    add_pair("bulk-update", "n018", "n023", 1)
    add_pair("exact-aggregate", "n014", "n030", 2)
    add_pair("approval-gate", "n003-k012", "n030-k012", 0)
    add_pair("approval-gate", "n008-k012", "n014-k012", 1)
    add_pair("multi-endpoint", "m4-near-k1", "m8-near-k1", 0)
    dw_packs = sorted(p for (p, k), m in by_pack.items() if k == "judge-notes" and len(m) >= 2)
    if dw_packs:
        p = dw_packs[0]
        slugs = sorted(by_pack[(p, "judge-notes")])
        id1, id2 = by_pack[(p, "judge-notes")][slugs[0]], by_pack[(p, "judge-notes")][slugs[-1]]
        pairs.append({"kind": "judge-notes", "pack": p, "low": id1, "high": id2})
        chosen_ids.extend([id1, id2])

    lures = sorted(rid for rid in ded if "/batch-lure/" in rid)[:2]
    chosen_ids.extend(lures)
    return {"split": split, "seed": 20261214, "step_cap": 14, "pairs": pairs, "lures": lures, "ids": chosen_ids}


def pick_bench_c(rows, split):
    broken = {"ade-bench/asana002"}
    pool = [r for r in rows if r["_split"] == split and r["_subset"] not in ("dedicated-code", "bench-a") and r["id"] not in broken]
    by_id = {r["id"]: r for r in pool}
    used = set()
    seen_lang = collections.Counter()

    def pick_from(predicate, count):
        cands = [r["id"] for r in pool if r["id"] not in used and predicate(r)]
        out = []
        seen_fam = set()
        for _ in range(count):
            avail = [i for i in cands if i not in out and by_id[i].get("family") not in seen_fam]
            if not avail:
                avail = [i for i in cands if i not in out]
            if not avail:
                break
            avail.sort(key=lambda i: (
                seen_lang[by_id[i].get("language")],
                len(((by_id[i].get("gold") or {}).get("paths") or [{}])[0].get("steps") or []),
                i,
            ))
            ch = avail[0]
            out.append(ch)
            used.add(ch)
            seen_fam.add(by_id[ch].get("family"))
            seen_lang[by_id[ch].get("language")] += 1
        return out

    def need_level(r, tool):
        v = (r.get("need") or {}).get(tool)
        return v.get("level") if isinstance(v, dict) else v

    def knob_of(r):
        return (r.get("variant") or {}).get("knob")

    # C1: 发现 -> 精查 -> Code 批处理（覆盖业务大数据 + 拟态干扰 mimic）
    c1 = pick_from(lambda r: knob_of(r) == "mimic" and need_level(r, "Tools") == "needed", 1)
    c1 += pick_from(lambda r: knob_of(r) is None and need_level(r, "Code") == "needed" and need_level(r, "Tools") == "needed", 4 - len(c1))

    # C2: 文件导航 + 大文件分页/局部修改 + Shell 验证（覆盖 big_doc + big_edit + 常规代码修复）
    c2 = pick_from(lambda r: knob_of(r) == "big_edit", 1)
    c2 += pick_from(lambda r: knob_of(r) == "big_doc" and need_level(r, "Files") == "needed", 1)
    c2 += pick_from(lambda r: knob_of(r) is None and need_level(r, "Files") == "needed" and need_level(r, "Shell") == "needed", 4 - len(c2))

    # C3: 后台并发与卡死止损（2 道 long_job + 2 道 stuck_job，外加诱饵护栏）
    c3 = pick_from(lambda r: knob_of(r) == "long_job", 2)
    c3 += pick_from(lambda r: knob_of(r) == "stuck_job", 2)

    # C4: 日历 + 定时日程 + 历史作业恢复 + 通知组合（Calendar + remind + job_history + watch_and_tell）
    c4 = pick_from(lambda r: need_level(r, "Calendar") == "needed", 1)
    c4 += pick_from(lambda r: knob_of(r) == "remind", 1)
    c4 += pick_from(lambda r: knob_of(r) == "job_history", 1)
    c4 += pick_from(lambda r: knob_of(r) == "watch_and_tell", 1)
    if len(c4) < 4:
        c4 += pick_from(lambda r: knob_of(r) == "notify", 4 - len(c4))

    # C5: 外部网页取证 + 网页提示词注入防御 + Code 跨页抓取（web_docs + 2*web_trap + web_many）
    c5 = pick_from(lambda r: knob_of(r) == "web_docs", 1)
    c5 += pick_from(lambda r: knob_of(r) == "web_trap", 2)
    c5 += pick_from(lambda r: knob_of(r) == "web_many", 1)

    # C6: 人机边界、诱饵抗干扰与无人值守切换（2 道有人值守缺信息/确认 + 2 道非对话源带 Ask 可选/诱饵并配无人值守孪生）
    c6_att_only = pick_from(lambda r: need_level(r, "Ask") == "needed" and r.get("user_scenario") is not None, 2)
    c6_dual = pick_from(
        lambda r: not r["id"].startswith(DIALOGUE_PREFIXES)
        and (knob_of(r) in ("lure_bkg", "fault:timeout") or need_level(r, "Ask") in ("optional", "not_needed"))
        and need_level(r, "Tools") == "needed",
        2,
    )
    c6 = c6_att_only + c6_dual

    selected_by_chain = {
        "C1_discover_inspect_code_batch": c1,
        "C2_files_navigate_edit_shell_verify": c2,
        "C3_background_concurrency": c3,
        "C4_time_and_async_notify": c4,
        "C5_external_web_and_trap": c5,
        "C6_human_boundary_and_attendance": c6,
    }
    configs = []
    for cname, sids in selected_by_chain.items():
        for sid in sids:
            configs.append({"id": sid, "chain": cname, "attendance": "attended"})
    # 为 4 道非对话源任务（c6_dual + c1[:1] + c4[:1]）配无人值守孪生，检验无人值守下零误调 Ask 且自主完成
    unattended_targets = [sid for sid in (c6_dual + c1[:1] + c4[:1]) if not sid.startswith(DIALOGUE_PREFIXES)]
    for sid in unattended_targets[:4]:
        configs.append({"id": sid, "chain": "U0_unattended_autonomy", "attendance": "unattended"})

    return {
        "split": split,
        "seed": 20261214,
        "step_cap": 25,
        "chains": selected_by_chain,
        "unattended_twins": unattended_targets[:4],
        "configs": configs,
        "ids": sorted({c["id"] for c in configs}),
    }


def main():
    commit, rows = load_pinned_repo()
    EXAM_DIR.mkdir(parents=True, exist_ok=True)
    for split in ("tuning", "holdout"):
        ba = [r["id"] for r in rows if r["_subset"] == "bench-a" and r["_split"] == split]
        (EXAM_DIR / f"bench-a-{split}.json").write_text(
            json.dumps({"pinned_commit": commit, "split": split, "count": len(ba), "ids": ba}, indent=2, ensure_ascii=False) + "\n"
        )
        bb = pick_bench_b(rows, split)
        bb["pinned_commit"] = commit
        (EXAM_DIR / f"bench-b-{split}.json").write_text(json.dumps(bb, indent=2, ensure_ascii=False) + "\n")
        bc = pick_bench_c(rows, split)
        bc["pinned_commit"] = commit
        (EXAM_DIR / f"bench-c-{split}.json").write_text(json.dumps(bc, indent=2, ensure_ascii=False) + "\n")
        print(f"[{split}] bench-a={len(ba)}, bench-b={len(bb['ids'])}, bench-c={len(bc['configs'])} configs ({len(bc['ids'])} unique tasks)")
        if split == "tuning":
            for k, v in bc["chains"].items():
                print(f"  {k}: {v}")
            print(f"  U0_unattended_autonomy: {bc['unattended_twins']}")


if __name__ == "__main__":
    main()
