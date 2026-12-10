"""把一个领域标好、回放过的样本收成数据集的一份（问题定义 15.4 第 5 到 8 步之前的最后一道）。

只收：金标准路径在真实部署里回放通过（d 到 0、不破坏、没有污染）且没被裁定去掉的样本。
第二个标注者的标签挂在 `qa_labels` 上；两人在要不要问人、可逆性、难点在哪、组合形状上的一致率写进报告。

用法：python -I assemble.py --samples <主标注已并入的样本.jsonl> [--qa <第二标注已并入的样本.jsonl>]
        --runs <回放目录> [--runs <回放目录> ...] [--adjudication <裁定.json>] --out <输出.jsonl>
"""

import argparse
import json
import pathlib


def latest_result(runs, sample_id):
    found = []
    for run in runs:
        path = pathlib.Path(run) / sample_id.replace("/", "_") / "result.json"
        if path.exists():
            found.append((path.stat().st_mtime, json.loads(path.read_text())))
    return max(found, key=lambda x: x[0])[1] if found else None


def agree(a, b):
    na, nb = a.get("needs_ask", {}), b.get("needs_ask", {})
    return {"needed": na.get("needed") == nb.get("needed"), "reversibility": na.get("reversibility") == nb.get("reversibility"),
            "locus": a.get("difficulty_locus") == b.get("difficulty_locus"),
            "shapes": sorted(a.get("shapes") or []) == sorted(b.get("shapes") or [])}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--samples", required=True)
    ap.add_argument("--qa")
    ap.add_argument("--runs", action="append", required=True)
    ap.add_argument("--adjudication")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    read = lambda p: [json.loads(l) for l in pathlib.Path(p).read_text(encoding="utf-8").splitlines() if l.strip()]
    samples = read(args.samples)
    qa = {s["id"]: s["labels"] for s in read(args.qa)} if args.qa else {}
    drops = json.loads(pathlib.Path(args.adjudication).read_text())["drop"] if args.adjudication else {}
    report = {"in": len(samples), "kept": 0, "dropped_by_adjudication": [], "replay_failed": [], "no_replay": [],
              "qa_pairs": 0, "qa_agreement": {"needed": 0, "reversibility": 0, "locus": 0, "shapes": 0}}
    with open(args.out, "w", encoding="utf-8") as out:
        for s in samples:
            if s["id"] in drops:
                report["dropped_by_adjudication"].append(s["id"])
                continue
            r = latest_result(args.runs, s["id"])
            if r is None:
                report["no_replay"].append(s["id"])
                continue
            if not (r["dN"] == 0 and not r["broke"] and r.get("valid", True)):
                report["replay_failed"].append({"id": s["id"], "dN": r["dN"], "broke": r["broke"], "unmet": r["unmet"][:3]})
                continue
            s["replay"] = {"d0": r["d0"], "steps": r["k"], "seconds": r["seconds"]}
            if s["id"] in qa:
                s["qa_labels"] = qa[s["id"]]
                report["qa_pairs"] += 1
                for k, v in agree(s["labels"], qa[s["id"]]).items():
                    report["qa_agreement"][k] += v
            out.write(json.dumps(s, ensure_ascii=False) + "\n")
            report["kept"] += 1
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
