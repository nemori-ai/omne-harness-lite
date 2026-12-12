"""r02 开跑之前的预试读数（rounds/r02 的 README「开跑之前的预试」）：A/A 的噪声底、饱和、每题耗时与花费、破坏与无效。

用法：python3 -I pilot_stats.py --samples <样本.jsonl> --exam <考卷目录> --runs <运行目录>...
      [--split tuning] [--out <报告.json>]
运行目录同 tier3.py（discover.sh 的输出）。只做 A/A（同一支、同一份样本、两遍以上）的读数，不判版本。
同一遍里同一个（型号 × 样本）跑了几次，按次数平均；有两次就报「两遍同结果」的比例，这是最简单的一种噪声读数。
"""

import argparse
import collections
import importlib.util
import json
import pathlib
import statistics

HERE = pathlib.Path(__file__).resolve().parent


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


T3 = load(HERE / "tier3.py", "otu_tier3")
EXAM = load(HERE.parent / "data" / "exam.py", "otu_exam")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--samples", type=pathlib.Path, required=True)
    ap.add_argument("--exam", type=pathlib.Path)
    ap.add_argument("--runs", nargs="+", required=True)
    ap.add_argument("--split", default="tuning")
    ap.add_argument("--out", type=pathlib.Path)
    ap.add_argument("--valid", type=pathlib.Path, help="rejudge_valid.py 写出的 重判结果：{运行目录: 有效}")
    args = ap.parse_args()
    T3.VALID_OVERRIDE = json.loads(args.valid.read_text()) if args.valid else {}
    samples = {json.loads(l)["id"]: json.loads(l) for l in args.samples.read_text(encoding="utf-8").splitlines() if l.strip()}

    # 按「遍」分组：每个运行目录是一遍
    passes = collections.defaultdict(lambda: collections.defaultdict(list))  # 样本编号 -> [每遍的 [运行]]
    for d in map(pathlib.Path, args.runs):
        for (model, sid), runs in T3.runs_of([d]).items():
            passes[sid][(model, str(d))].extend(runs)

    rows, done = [], 0
    for sid, by_pass in passes.items():
        outcomes = [sum(map(T3.solved, runs)) / len(runs) for runs in by_pass.values()]
        if len(outcomes) >= 2:
            done += 1
        rows.append({"id": sid, "family": samples[sid]["family"], "passes": len(outcomes),
                     "rates": [round(x, 3) for x in outcomes]})
    agree = [r for r in rows if r["passes"] >= 2 and len(set(r["rates"])) == 1]

    # 饱和：两遍都做成的、两遍都没做成的
    def frac(k):
        return round(sum(1 for r in agree if r["rates"][0] == k) / len(agree), 3) if agree else None

    all_runs = [run for by_pass in passes.values() for runs in by_pass.values() for run in runs]
    cost = pathlib.Path
    report = {
        "items_seen": len(rows),
        "items_with_two_passes": done,
        "two_pass_agree": {"n": len(agree), "share_all_or_nothing": round(len(agree) / done, 3) if done else None,
                           "both_solved": frac(1.0), "both_failed": frac(0.0), "mixed": round(1 - (frac(1.0) or 0) - (frac(0.0) or 0), 3) if agree else None},
        "per_item": {
            "seconds_median": round(statistics.median(r["result"].get("seconds") or 0 for r in all_runs)),
            "requests_median": round(statistics.median(r["result"].get("requests") or 0 for r in all_runs)),
            "asks": sum(r["result"].get("asks") or 0 for r in all_runs),
            "invalid": sum(1 for r in all_runs if not T3.VALID_OVERRIDE.get(r["dir"], r["result"].get("valid", True))),
            "broke": sum(1 for r in all_runs if r["result"].get("broke")),
            "halted": sum(1 for r in all_runs if r["result"].get("halted")),
        },
        "runs": len(all_runs),
    }
    # 花费：costs.py 写进每个运行目录的 costs.json
    spent, missing = 0.0, 0
    for r in all_runs:
        f = cost(r["dir"]) / "costs.json"
        if not f.exists():
            missing += 1
            continue
        spent += sum((x.get("cost") or 0) for x in json.loads(f.read_text()).values())
    report["spend"] = {"total": round(spent, 2), "per_run": round(spent / (len(all_runs) - missing), 4) if len(all_runs) > missing else None,
                       "runs_without_costs": missing}
    if args.exam:
        main_ids = json.loads((args.exam / f"main-{args.split}.json").read_text())["ids"]
        report["main_exam"] = {"ids": len(main_ids), "ran": sum(1 for s in main_ids if s in passes),
                               "two_passes": sum(1 for s in main_ids if s in passes and len(passes[s]) >= 2)}
    text = json.dumps(report, ensure_ascii=False, indent=1)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
