"""把一个领域标好、回放过的样本收成数据集的一份（问题定义 15.4 第 5 到 8 步之前的最后一道）。

只收：金标准路径在真实部署里回放通过（d 到 0、不破坏、没有污染）且没被裁定去掉的样本。
第二个标注者的标签挂在 `qa_labels` 上；两人在要不要问人、可逆性、难点在哪、组合形状上的一致率写进报告。

用法：python -I assemble.py --samples <主标注已并入的样本.jsonl> [--qa <第二标注已并入的样本.jsonl>]
        --runs <回放目录> [--runs <回放目录> ...] [--adjudication <裁定.json，缺省同目录 adjudication.json>] --out <输出.jsonl>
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


READ_VERBS = ("get", "search", "list", "find", "show", "read", "query", "view", "lookup", "count", "check", "describe", "fetch")
OFFICIAL_READS = {("Files", "read"), ("Files", "list"), ("Files", "find"), ("Files", "info"), ("Files", "open"),
                  ("Tools", "search"), ("Tools", "inspect"), ("Tools", "help"), ("Tools", "read_result")}


def is_read(step):
    """一步是读还是写：业务调用看工具名的动词，官方工具看命令；Shell 与 Code 不知道就算写。"""
    args = step["arguments"]
    if step["tool"] == "Tools" and args.get("command") == "execute":
        name = (args.get("params") or {}).get("command", "")
        return name.split("_")[0] in READ_VERBS
    return (step["tool"], args.get("command")) in OFFICIAL_READS and not (step["tool"] == "Tools" and args.get("command") == "search")


def computed_shapes(sample):
    """组合形状（问题定义 15.5）。路径证得出的从路径算，证不出的用标注者的：
    - discover：路径里第一次写之前有读，或者标注者判了。机械路径不记读文件，造的世界的路径常常只有写，
      光看路径会把要先读文档、记录的任务都算成不用发现（finance 的双标 0/20 一致就是这么来的）；
    - ask：跟着 needs_ask；
    - recover、background：路径看不出，用标注者的。
    """
    steps = sample["gold"]["paths"][0]["steps"]
    labels = sample.get("labels") or {}
    labeled = set(labels.get("shapes_labeler") or labels.get("shapes") or [])
    writes = [i for i, st in enumerate(steps) if not is_read(st) and not (st["tool"] == "Tools" and st["arguments"].get("command") == "search")]
    shapes = []
    if (writes and any(is_read(st) for st in steps[: writes[0]])) or "discover" in labeled:
        shapes.append("discover")
    if labels.get("needs_ask", {}).get("needed"):
        shapes.append("ask")
    shapes += [x for x in ("recover", "background") if x in labeled]
    return shapes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--samples", required=True)
    ap.add_argument("--qa")
    ap.add_argument("--runs", action="append", required=True)
    ap.add_argument("--adjudication", default=str(pathlib.Path(__file__).resolve().parent / "adjudication.json"))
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
            s["labels"]["shapes_labeler"] = s["labels"].get("shapes", [])
            s["labels"]["shapes"] = computed_shapes(s)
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
