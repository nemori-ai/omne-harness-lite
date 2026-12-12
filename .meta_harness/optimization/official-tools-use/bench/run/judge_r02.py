"""r02 起的版本对比怎样判（预先登记 r02 第 4 节）：主集按覆盖格宏平均，四个专属集各自成对判，再照方法论文 3.2 合起来。

用法：python3 -I judge_r02.py --samples <样本.jsonl> --exam <考卷目录> --anchor <运行目录>... --candidate <运行目录>...
      [--split tuning] [--out <报告.json>]
考卷目录里是 exam.py 写的 main-<切片>.json、code-<切片>.json、ask-…、tools-…、dynamic-workflow-…。
运行目录同 tier3.py（discover.sh 的输出）。重抽样、区间、判法、四家等权都借 tier3.py，不另写一份。

- 主集：一题做成是 dN = 0 且没有破坏检查。每个覆盖格先在自己的题上求候选减锚点的平均，再对格等权平均；
  一题落在几个格里就在几个格里各计一次（覆盖规格 8a）。按家族重抽样。
- 专属集：一题「对」是做成，而且焦点工具的决策对——需要程度是 needed 的用了、not_needed 的没用（覆盖规格 7a）。
  阈值对两题都对才算这一对对，取两题各自对的比例之积；单题（诱饵、缺值）就是它自己。按域包重抽样。
- 合起来：有一处更差就是更差；否则有一处量不准就是量不准；否则有一处更好就是更好；都相当才相当（方法论文 3.2）。
"""

import argparse
import collections
import importlib.util
import json
import math
import pathlib
import random

HERE = pathlib.Path(__file__).resolve().parent


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


T3 = load(HERE / "tier3.py", "otu_tier3")
EXAM = load(HERE.parent / "data" / "exam.py", "otu_exam")
SETS = ("code", "ask", "tools", "dynamic-workflow")
FOCUS = {"bulk-update": "Code", "exact-aggregate": "Code", "batch-lure": "Code", "approval-gate": "Ask",
         "missing-value": "Ask", "multi-endpoint": "Tools", "judge-notes": "DynamicWorkflow"}


def used(run, tool):
    calls = (run["mined"].get("calls") or {})
    return sum(v for k, v in calls.items() if k == tool or k.startswith(tool + " "))


def right(run, sample):
    """专属集的一题对不对：做成，而且焦点工具该用就用了、不该用就没用。

    `Tools` 这一片翻转的是 M、K 与名字的相似度（覆盖规格 7a），不是该不该用：它的题全是 needed，
    所以这一片的「决策对」恒成立，判的其实是在不同发现难度下还找不找得到正确的接入点。
    """
    if not T3.solved(run):
        return False
    tool = FOCUS[sample["world"]["params"]["family"]]
    level = ((sample.get("need") or {}).get(tool) or {}).get("level")
    return used(run, tool) > 0 if level == "needed" else used(run, tool) == 0


def pairs_of(picks):
    """取题表按次序两两成对，表长是奇数时最后一题单着（诱饵或缺值题）。"""
    out = [tuple(picks[i:i + 2]) for i in range(0, len(picks) - len(picks) % 2, 2)]
    return out + ([(picks[-1],)] if len(picks) % 2 else [])


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--samples", type=pathlib.Path, required=True)
    ap.add_argument("--exam", type=pathlib.Path, required=True)
    ap.add_argument("--anchor", nargs="+", required=True)
    ap.add_argument("--candidate", nargs="+", required=True)
    ap.add_argument("--split", default="tuning")
    ap.add_argument("--out", type=pathlib.Path)
    ap.add_argument("--valid", type=pathlib.Path, help="rejudge_valid.py 写出的 重判结果：{运行目录: 有效}")
    args = ap.parse_args()
    T3.VALID_OVERRIDE = json.loads(args.valid.read_text()) if args.valid else {}
    samples = {json.loads(l)["id"]: json.loads(l) for l in args.samples.read_text(encoding="utf-8").splitlines() if l.strip()}
    anchor, cand = T3.runs_of(args.anchor), T3.runs_of(args.candidate)
    models = sorted({m for m, _ in anchor} & {m for m, _ in cand})
    rng = random.Random(T3.SEED)
    report = {"models": models, "eps": T3.EPS, "slices": {}}

    # 主集：按格宏平均
    main_ids = json.loads((args.exam / f"main-{args.split}.json").read_text())["ids"]
    units, missing = [], []
    for model in models:
        for sid in main_ids:
            a, c = anchor.get((model, sid), []), cand.get((model, sid), [])
            if not a or not c:
                missing.append((model, sid))
                continue
            units.append({"model": model, "world": samples[sid]["family"], "cells": EXAM.cells_of(samples[sid]),
                          "d": sum(map(T3.solved, c)) / len(c) - sum(map(T3.solved, a)) / len(a)})

    def macro(xs):
        per_model = collections.defaultdict(lambda: collections.defaultdict(list))
        for u in xs:
            for cell in u["cells"]:
                per_model[u["model"]][cell].append(u["d"])
        means = [sum(sum(v) / len(v) for v in cells.values()) / len(cells) for cells in per_model.values() if cells]
        return sum(means) / len(means) if means else 0.0

    ci = T3.bootstrap(units, macro, rng)
    # 没有单位时 bootstrap 的区间全是 0，照 verdict 的规则会答「相当」：那是「没量」，不是「量过了，一样」。
    report["slices"]["main"] = {"units": len(units), "missing": len(missing), "diff": round(macro(units), 4),
                                **{k: [round(x, 4) for x in v] for k, v in ci.items()},
                                "verdict": T3.verdict(ci["ci90"], ci["ci95"], len(units))}

    # 专属集：成对判
    for name in SETS:
        path = args.exam / f"{name}-{args.split}.json"
        if not path.exists():
            continue
        ids = json.loads(path.read_text())["ids"]
        picks = EXAM.PICKS[name]
        by_key = {}
        for sid in ids:
            p = samples[sid]["world"]["params"]
            by_key[(p["pack"]["id"], (p["family"], EXAM.pick_value(p)))] = sid
        packs = sorted({k[0] for k in by_key})
        punits = []
        for model in models:
            for pack in packs:
                for pair in pairs_of(picks):
                    members = [by_key.get((pack, tuple(k))) for k in pair]
                    if None in members or any(not anchor.get((model, s)) or not cand.get((model, s)) for s in members):
                        continue
                    score = lambda runs_of: math.prod(
                        sum(right(r, samples[s]) for r in runs_of[(model, s)]) / len(runs_of[(model, s)]) for s in members)
                    punits.append({"model": model, "world": pack, "d": score(cand) - score(anchor)})
        if not punits:
            continue
        stat = lambda xs: T3.equal_weight(xs, lambda u: u["d"])
        ci = T3.bootstrap(punits, stat, rng)
        report["slices"][name] = {"units": len(punits), "diff": round(stat(punits), 4),
                                  **{k: [round(x, 4) for x in v] for k, v in ci.items()},
                                  "verdict": T3.verdict(ci["ci90"], ci["ci95"], len(punits))}

    verdicts = [s["verdict"] for s in report["slices"].values()]
    report["combined"] = ("worse" if "worse" in verdicts else "inconclusive" if "inconclusive" in verdicts
                          else "better" if "better" in verdicts else "equivalent")
    text = json.dumps(report, ensure_ascii=False, indent=1)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
