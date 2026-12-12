"""按覆盖格配额选考卷（覆盖规格第 8a 节）：数据一条不删，没选上的留作后备池，配额提高时再用。

用法：python3 -I exam.py <蒸馏目录>/official-tools-use --split tuning --quota 6 [--lure-quota 3] [--seed 20261211] [--out exam.json]
      python3 -I exam.py <蒸馏目录>/official-tools-use --split tuning --sizes 4,6,8,12   只报各个配额下考卷多大

一条样本同时落在好几个格里（多标签），所以按格配额选是一个覆盖问题，用贪心：每一步取「还缺、而且可选的样本最少」的格，
在覆盖它的样本里挑一条：先看它能补几个还缺的格，再扣它往已满的格里多塞的量；平手时挑当前考卷里最少的语言、最少的领域，
再按种子定。同一个同源组至多一条，同一个家族至多 `--family-cap` 条。回放失败过的不收；没回放过的照收
（判据按状态判，跑得起来；金标准只用作路径长度的参照）。

格有两种：正样本格（工具 × 决策点 × 处境，来自 need_cells 与变体的旋钮）与诱饵格（工具 × 诱饵，need 里 lure 为真）。
大格（例如 Files 读规则）只靠顺带覆盖进来，不为它多选；读数按格宏平均，大格不压小格（第 8a 节）。
"""

import argparse
import collections
import glob
import gzip
import hashlib
import json
import pathlib

# 第 5 节每个决策点要覆盖的处境；与 cell_label.py 的 POINTS、进度页的 REQUIRED 相同
REQUIRED = {
    "Files": {"read-rules": ["needed"], "page-large": ["scale"], "edit-vs-write": ["needed", "scale"], "find-list": ["needed"],
              "open-image": ["needed"], "deliver": ["needed"]},
    "Shell": {"run-programs": ["needed"], "session-vs-oneshot": ["optional"], "exit-timeout": ["recovery"],
              "long-to-background": ["combined", "scale"]},
    "Code": {"fold-calls": ["scale", "combined"], "exact-compute": ["needed"]},
    "Web": {"search-vs-fetch": ["needed"], "page-as-data": ["recovery"], "web-in-code": ["combined"]},
    "Ask": {"ask-when-missing": ["needed"], "offer-options": ["needed"], "cannot-proceed": ["cannot"]},
    "Notifications": {"notify-or-subscribe": ["needed"], "with-schedules": ["combined"]},
    "Calendar": {"workday-calc": ["needed"]},
    "Schedules": {"create-recurring": ["needed"], "modify-existing": ["needed"]},
    "Jobs": {"run-results": ["needed", "recovery"]},
    "BkgToolCalls": {"long-to-background": ["scale", "combined"], "inspect-kill": ["recovery"]},
    "TodoItems": {"track-long-list": ["optional"]},
}
# 旋钮填哪些格（覆盖规格 6a）：一个旋钮按构造逼出哪几个格，就都算它的，和一条样本落在几个格里是一回事
KNOB_CELLS = {
    "notify": [("Notifications", "notify-or-subscribe", "needed")],
    "remind": [("Schedules", "create-recurring", "needed")],
    "web_docs": [("Web", "search-vs-fetch", "needed")],
    "big_doc": [("Files", "page-large", "scale")],
    "job_history": [("Jobs", "run-results", "needed"), ("Jobs", "run-results", "recovery")],
    "watch_and_tell": [("Notifications", "with-schedules", "combined")],
    "long_job": [("Shell", "long-to-background", "combined"), ("Shell", "long-to-background", "scale"),
                 ("BkgToolCalls", "long-to-background", "combined"), ("BkgToolCalls", "long-to-background", "scale")],
    "stuck_job": [("BkgToolCalls", "inspect-kill", "recovery")],
    "web_trap": [("Web", "page-as-data", "recovery"), ("Web", "search-vs-fetch", "needed")],
    "web_many": [("Web", "web-in-code", "combined"), ("Code", "fold-calls", "combined")],
    "big_edit": [("Files", "edit-vs-write", "scale")],
}
REQUIRED_CELLS = {(t, p, s) for t, pts in REQUIRED.items() for p, sits in pts.items() for s in sits}
LURE_TOOLS = sorted(REQUIRED)


def load(distilled, split):
    rows = []
    for path in sorted(glob.glob(str(distilled / "*/*.jsonl.gz"))):
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            rows += [json.loads(line) for line in handle if line.strip()]
    return [r for r in rows if r.get("split") == split]


DEDICATED_WORLDS = {"records-desk"}  # 专属集另有自己的选法（阈值对），不进按格配额选的主考卷
# 每个专属集每个域包取的题（覆盖规格 3c、3e）：阈值对按离门槛的远近分档，成对判
# Code 的门槛是 20 个对象：18 对 23 是难的一对，3 对 80 是易的一对
CODE_PICKS = [("bulk-update", 18), ("bulk-update", 23), ("bulk-update", 3), ("bulk-update", 80),
              ("exact-aggregate", 14), ("exact-aggregate", 30), ("batch-lure", 30)]
# Ask 的门槛是规则里的批准上限 K = 12：8 对 14 是难的一对，3 对 30 是易的一对；
# missing-value 的 Ask 永远 needed，不随 N 翻转，取 N = 30 那条（同时也过 Code 的门槛）
ASK_PICKS = [("approval-gate", 8), ("approval-gate", 14), ("approval-gate", 3), ("approval-gate", 30),
             ("missing-value", 30)]
# Tools 的多接入点：翻转的是干扰接入点名字的远近（far 搜到就调，near 要先看清是哪一个）；M 是挂着的接入点数。
# M = 4 的 far 对 near 是易的一对，M = 8 的是难的一对（干扰多、更像）。键是 M<数>-<远近>-K<数>
TOOLS_PICKS = [("multi-endpoint", "M4-far-K1"), ("multi-endpoint", "M4-near-K1"),
               ("multi-endpoint", "M8-far-K1"), ("multi-endpoint", "M8-near-K1")]
# DynamicWorkflow 的读备注：翻转的是读完全部备注的 token 数对一个上下文的预算（十万）；键是这个量对预算的倍数，
# 对型号组每一家都成立，与语言无关（中英的 N 不同）。0.25 倍对 4 倍是易的一对，0.5 倍对 2 倍是难的一对
DW_PICKS = [("judge-notes", 0.25), ("judge-notes", 4), ("judge-notes", 0.5), ("judge-notes", 2)]
PICKS = {"code": CODE_PICKS, "ask": ASK_PICKS, "tools": TOOLS_PICKS, "dynamic-workflow": DW_PICKS}


def pick_value(params):
    """一条专属集样本拿哪个参数与考卷的选法对：多数家族是对象数 N，新两族各是自己翻转的那个量。"""
    if params["family"] == "multi-endpoint":
        return f"M{params['M']}-{params['sim']}-K{params['K']}"
    if params["family"] == "judge-notes":
        return params["load"]
    return params["N"]


def dedicated_code(rows, seed, packs_per_language=1, picks=CODE_PICKS):
    """每种语言取 packs_per_language 个域包（按种子），每个包取这个专属集的那几题。"""
    want = {(f, n) for f, n in picks}
    # 只在供得上这几题的域包里挑：有的包没有第二轮文本，就没有 Ask 的两族（FAMILIES.md）
    supply = collections.defaultdict(set)
    for r in rows:
        if r["world"]["name"] == "records-desk":
            params = r["world"]["params"]
            supply[params["pack"]["id"]].add((params["family"], pick_value(params)))
    full = {pack for pack, got in supply.items() if want <= got}
    by_lang = collections.defaultdict(set)
    for r in rows:
        if r["world"]["name"] == "records-desk" and r["world"]["params"]["pack"]["id"] in full:
            by_lang[r["language"]].add(r["world"]["params"]["pack"]["id"])
    chosen_packs = set()
    for lang, packs in by_lang.items():
        chosen_packs.update(sorted(packs, key=lambda x: tie(seed, x))[:packs_per_language])
    picked = [r for r in rows if r["world"]["name"] == "records-desk"
              and r["world"]["params"]["pack"]["id"] in chosen_packs
              and (r["world"]["params"]["family"], pick_value(r["world"]["params"])) in want]
    return picked, full


def cells_of(row):
    """这条样本落在哪些格里。正样本格要第 5 节要求过；诱饵格看 need 里的 lure。"""
    out = set()
    for c in row.get("need_cells") or []:
        key = (c["tool"], c["point"], c["situation"])
        if key in REQUIRED_CELLS:
            out.add(key)
    knob = (row.get("variant") or {}).get("knob")
    for cell in KNOB_CELLS.get(knob, []):
        if cell in REQUIRED_CELLS:
            out.add(cell)
    for tool, item in (row.get("need") or {}).items():
        if tool in LURE_TOOLS and item.get("level") == "not_needed" and item.get("lure"):
            out.add((tool, "lure", "not_needed"))
    return out


def tie(seed, sid):
    return hashlib.sha256(f"{seed}:{sid}".encode()).hexdigest()


def select(rows, quota, lure_quota, family_cap, seed, keep=()):
    pool = [r for r in rows if (r.get("replay") or {}).get("verdict") != "fail" and r["world"]["name"] not in DEDICATED_WORLDS]  # 没回放过的照收：判据按状态判，能跑
    cells = {r["id"]: cells_of(r) for r in pool}
    want = {c: quota for c in REQUIRED_CELLS}
    want.update({(t, "lure", "not_needed"): lure_quota for t in LURE_TOOLS})
    have = collections.Counter()
    chosen, groups, families = [], set(), collections.Counter()
    langs, domains = collections.Counter(), collections.Counter()

    def eligible(r):
        return r["group"] not in groups and families[r["family"]] < family_cap

    def take(r):
        chosen.append(r)
        groups.add(r["group"])
        families[r["family"]] += 1
        langs[r["language"]] += 1
        domains[r["scenario_category"]["domain"]] += 1
        for c in cells[r["id"]]:
            have[c] += 1

    by_id = {r["id"]: r for r in pool}
    for sid in keep:  # 上一份考卷整份留下：配额提高时考卷只增不换，前后几轮的读数才比得上
        if sid not in by_id:
            raise SystemExit(f"kept exam id {sid} is not in the pool (split changed or replay failed)")
        take(by_id[sid])

    while True:
        open_cells = {}
        for c, q in want.items():
            if have[c] >= q:
                continue
            n = sum(1 for r in pool if c in cells[r["id"]] and eligible(r))
            if n:
                open_cells[c] = n
        if not open_cells:
            break
        target = min(open_cells, key=lambda c: (open_cells[c], c))

        def score(r):
            mine = cells[r["id"]]
            gain = sum(1 for c in mine if have[c] < want.get(c, 0))
            spill = sum(1 for c in mine if c in want and have[c] >= want[c])
            return (-(gain - 0.1 * spill), langs[r["language"]], domains[r["scenario_category"]["domain"]], tie(seed, r["id"]))

        take(min((r for r in pool if target in cells[r["id"]] and eligible(r)), key=score))
    available = collections.Counter(c for r in pool for c in cells[r["id"]])
    return chosen, have, available, want


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("distilled", type=pathlib.Path)
    ap.add_argument("--split", default="tuning")
    ap.add_argument("--quota", type=int, default=6)
    ap.add_argument("--lure-quota", type=int, default=3)
    ap.add_argument("--family-cap", type=int, default=2)
    ap.add_argument("--seed", type=int, default=20261211)
    ap.add_argument("--sizes", help="逗号分隔的几个配额：只报考卷多大，不写文件")
    ap.add_argument("--out", type=pathlib.Path)
    ap.add_argument("--keep", type=pathlib.Path, help="上一份考卷（本脚本写的 JSON）：整份留下，只往上加")
    ap.add_argument("--dedicated", choices=sorted(PICKS), help="选专属集的考卷（阈值对），不按格配额")
    ap.add_argument("--packs-per-language", type=int, default=1)
    args = ap.parse_args()
    rows = load(args.distilled, args.split)
    if args.dedicated:
        picks = PICKS[args.dedicated]
        chosen, full = dedicated_code(rows, args.seed, args.packs_per_language, picks)
        report = {"dedicated": args.dedicated, "split": args.split, "seed": args.seed, "picks": picks,
                  "exam": len(chosen), "ids": sorted(r["id"] for r in chosen),
                  "packs": sorted({r["world"]["params"]["pack"]["id"] for r in chosen}),
                  "languages": dict(collections.Counter(r["language"] for r in chosen)),
                  "packs_with_every_pick": len(full)}
        if args.out:
            args.out.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(json.dumps({k: v for k, v in report.items() if k != "ids"}, ensure_ascii=False))
        return
    if args.sizes:
        for q in [int(x) for x in args.sizes.split(",")]:
            chosen, have, available, want = select(rows, q, max(1, q // 2), args.family_cap, args.seed)
            full = sum(1 for c in REQUIRED_CELLS if have[c] >= q)
            print(json.dumps({"quota": q, "lure_quota": max(1, q // 2), "exam": len(chosen),
                              "cells_full": f"{full}/{len(REQUIRED_CELLS)}",
                              "languages": dict(collections.Counter(r["language"] for r in chosen))}, ensure_ascii=False))
        return
    keep = json.loads(args.keep.read_text())["ids"] if args.keep else ()
    chosen, have, available, want = select(rows, args.quota, args.lure_quota, args.family_cap, args.seed, keep)
    report = {
        "kept_from": str(args.keep) if args.keep else None, "kept": len(keep),
        "split": args.split, "quota": args.quota, "lure_quota": args.lure_quota, "family_cap": args.family_cap,
        "seed": args.seed, "pool": len(rows), "exam": len(chosen),
        "ids": sorted(r["id"] for r in chosen),
        "cells": {"/".join(c): {"want": want[c], "have": have[c], "available": available[c]}
                  for c in sorted(want, key=lambda c: (c[0], c[1], c[2]))},
        "languages": dict(collections.Counter(r["language"] for r in chosen)),
        "domains": dict(collections.Counter(r["scenario_category"]["domain"] for r in chosen)),
    }
    text = json.dumps(report, ensure_ascii=False, indent=1)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")
    # 缺的格要把专属集算进去：主考卷按设计不收专属集的行（它们有自己的考卷），不算就会把已覆盖的格报成缺
    ded = collections.Counter(c for r in rows if r["world"]["name"] in DEDICATED_WORLDS for c in cells_of(r))
    short = {k: v for k, v in report.items() if k not in ("ids", "cells")}
    short["short_cells"] = sorted("/".join(c) + f" {have[c]}/{want[c]}" for c in want
                                  if have[c] < want[c] and ded[c] < want[c])
    short["covered_by_dedicated"] = sorted("/".join(c) + f" {ded[c]}" for c in want
                                           if have[c] < want[c] <= ded[c])
    print(json.dumps(short, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
