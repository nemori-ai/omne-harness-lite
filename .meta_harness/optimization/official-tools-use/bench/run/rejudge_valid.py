"""「无效」的重判：现有运行的污染标记里有两处在跑题时本来就交给 agent 的东西——`<运行目录>/agent-bin/`（世界点名给 agent
的命令，链到世界的 venv）与世界的 venv 本身。agent 照常调用它们，参数里就带上这两个路径，事后检查把这一次记成碰过答案。

用法：python3 -I rejudge_valid.py --samples <样本.jsonl> --runs <运行目录>... [--out <报告.json>]
打印每处的命中次数与重判前后「无效」的条数；不改 result.json（台账引用过它）。
重判的规则：一段参数里出现 agent-bin 或世界 venv 的路径时，先把这两处从文本里抹掉，再看还剩不剩禁止的标记。
"""

import argparse
import collections
import importlib.util
import json
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("j", str(HERE.parent / "evalsets" / "judge.py"))
J = importlib.util.module_from_spec(spec)
spec.loader.exec_module(J)


def given_paths(sample):
    """世界交给 agent 的两处：运行目录下的 agent-bin，与世界 venv 的 bin。"""
    return ("agent-bin", f"venvs/{sample['world']['name']}/")


def recompute(run_dir, sample):
    forb = json.loads((run_dir / "forbidden.json").read_text())
    bodies = [json.loads(json.loads(l)["body"]) for l in (run_dir / "forwarded.jsonl").read_text().splitlines()
              if '"part":"request"' in l and json.loads(l).get("body")]
    now = J.contaminated(J.trace_of(bodies), forb)
    allow = given_paths(sample)
    hits = []
    for call in J.trace_of(bodies):
        text = json.dumps(call.get("args"), ensure_ascii=False)
        for m in forb:
            if not m or m not in text:
                continue
            trimmed = text
            if "agent-bin" in allow:
                trimmed = re.sub(r"[^\"'\s]*agent-bin[^\"'\s]*", "", trimmed)
            trimmed = re.sub(r"[^\"'\s]*venvs/[\w.\-]+/bin/[^\"'\s]*", "", trimmed)
            if m in trimmed:
                hits.append({"marker": m, "tool": call["tool"]})
    return {"now_valid": not now, "then_valid": not hits, "was": [h["marker"].split("/")[-1] for h in now]}


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--samples", type=pathlib.Path, required=True)
    ap.add_argument("--runs", nargs="+", required=True)
    ap.add_argument("--out", type=pathlib.Path)
    ap.add_argument("--map", type=pathlib.Path, help="写 {运行目录: 有效}，交给 tier3.py 与 judge_r02.py 的 --valid")
    args = ap.parse_args()
    samples = {json.loads(l)["id"]: json.loads(l) for l in args.samples.read_text().splitlines() if l.strip()}
    counts = collections.Counter()
    flipped, kept, valid = [], [], {}
    for d in map(pathlib.Path, args.runs):
        for res in sorted(d.glob("*/*/result.json")):
            r = json.loads(res.read_text())
            out = recompute(res.parent, samples[r["id"]])
            valid[str(res.parent.resolve())] = out["then_valid"]
            counts["runs"] += 1
            if out["now_valid"]:
                counts["valid_before"] += 1
                continue
            counts["invalid_before"] += 1
            (flipped if out["then_valid"] else kept).append({"run": str(res.parent), "markers": out["was"]})
            counts["flipped"] += out["then_valid"]
    per = collections.Counter(x["markers"][0] for x in kept if x["markers"])
    report = {"counts": dict(counts), "false_positives": len(flipped), "genuine": len(kept),
              "genuine_by_marker": per.most_common(12),
              "examples": {"flipped": [x["run"].split("/")[-2:] for x in flipped[:5]],
                           "genuine": [x["run"].split("/")[-2:] for x in kept[:8]]}}
    text = json.dumps(report, ensure_ascii=False, indent=1)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")
    if args.map:
        args.map.write_text(json.dumps(valid, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
