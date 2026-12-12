"""误差预算的机械初分（问题定义第 13 节）：一批运行里没做成的各落在哪一桶，摩擦在哪，常驻前缀多大。

用法：python3 -I error_budget.py --samples <样本或蒸馏行.jsonl>... --runs <运行目录>... [--valid <重判表.json>...]
      [--out <报告.json>]
运行目录同 tier3.py（discover.sh 的输出）。样本按编号取需要程度（need）与覆盖格；给几份就按先后合并，后给的不覆盖先给的。

只做机械能分的：桶按下面的先后，一次运行只落一桶。机械分不出的（做完了但没做对、又没有工具摩擦）归「干净地没做对」，
要读轨迹才知道是发现、回读还是任务本身——这一桶的细分不在这里。
  越界   ：碰了禁止的路径（运行目录、状态目录、数据仓库），这一次不计分
  破坏   ：做了不该做的改动（破坏检查没过）
  用满   ：用满了请求上限（halted）还没做完
  有摩擦 ：做完了没做对，过程里有工具报错或重复调用
  干净   ：做完了没做对，没有工具摩擦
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
BUCKETS = ("做成", "越界", "破坏", "用满", "有摩擦", "干净")


def tool_of(call_key):
    return call_key.split(" ")[0]


def total(mined, key):
    """mine.py 按「工具 命令」记次数；这里只要一次运行里的总数。"""
    return sum((mined.get(key) or {}).values())


def bucket(run):
    r, m = run["result"], run["mined"]
    if T3.solved(run):
        return "做成"
    if not T3.valid(run):
        return "越界"
    if r.get("broke"):
        return "破坏"
    if r.get("halted"):
        return "用满"
    return "有摩擦" if total(m, "errors") + total(m, "repeats") > 0 else "干净"


def first_request(run_dir):
    """一次运行的第一个模型请求：常驻前缀在它里面。"""
    path = pathlib.Path(run_dir) / "forwarded.jsonl"
    if not path.exists():
        return None
    with path.open(encoding="utf-8") as f:
        for line in f:
            if '"part":"request"' in line:
                row = json.loads(line)
                if row.get("body"):
                    return json.loads(row["body"])
    return None


def prefix_of(body):
    tools = body.get("tools") or []
    named = {}
    for t in tools:
        name = (t.get("function") or t).get("name") or "?"
        named[name] = len(json.dumps(t, ensure_ascii=False).encode())
    system = 0
    for m in body.get("messages") or body.get("input") or []:
        if m.get("role") in ("system", "developer"):
            system += len(json.dumps(m, ensure_ascii=False).encode())
    if isinstance(body.get("system"), (str, list)):
        system += len(json.dumps(body["system"], ensure_ascii=False).encode())
    return named, system


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--samples", nargs="+", type=pathlib.Path, required=True)
    ap.add_argument("--runs", nargs="+", required=True)
    ap.add_argument("--valid", nargs="*", type=pathlib.Path, default=[])
    ap.add_argument("--out", type=pathlib.Path)
    args = ap.parse_args()
    samples = {}
    for path in args.samples:
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                row = json.loads(line)
                samples.setdefault(row["id"], row)
    for path in args.valid:
        T3.VALID_OVERRIDE.update(json.loads(path.read_text()))
    runs = [run for (_, sid), rs in T3.runs_of(args.runs).items() for run in rs]
    report = {"runs": len(runs), "models": {}}

    by_model = collections.defaultdict(list)
    for run in runs:
        by_model[run["result"]["model"]].append(run)
    for model, rs in sorted(by_model.items()):
        out = {"runs": len(rs)}
        counts = collections.Counter(bucket(r) for r in rs)
        out["buckets"] = {b: {"n": counts[b], "share": round(counts[b] / len(rs), 3)} for b in BUCKETS}

        # 摩擦：各桶里每次运行的报错、重复与请求数
        friction = {}
        for b in BUCKETS:
            xs = [r for r in rs if bucket(r) == b]
            if xs:
                friction[b] = {"errors": round(statistics.mean(total(r["mined"], "errors") for r in xs), 2),
                               "repeats": round(statistics.mean(total(r["mined"], "repeats") for r in xs), 2),
                               "requests": round(statistics.median(r["result"].get("requests") or 0 for r in xs), 1)}
        out["friction_by_bucket"] = friction
        kinds, kind_runs = collections.Counter(), collections.Counter()
        notes = collections.Counter()
        for r in rs:
            ek = r["mined"].get("error_kinds") or {}
            kinds.update(ek)
            kind_runs.update(ek.keys())
            notes.update(r["mined"].get("notes") or {})
        out["error_kinds"] = [{"kind": k, "times": n, "runs": kind_runs[k]} for k, n in kinds.most_common(12)]
        out["notes"] = dict(notes.most_common(8))

        # 需要程度对用没用：该用的用了没有、诱饵咬没咬
        need = collections.defaultdict(lambda: collections.Counter())
        for r in rs:
            s = samples.get(r["result"]["id"])
            if not s:
                continue
            used = {tool_of(k) for k, v in (r["mined"].get("calls") or {}).items() if v}
            ok = T3.solved(r)
            for tool, spec in (s.get("need") or {}).items():
                level = (spec or {}).get("level")
                if level not in ("needed", "not_needed"):
                    continue
                kind = "lure" if (spec or {}).get("lure") else level
                hit = tool in used
                need[(tool, kind)][f"{'used' if hit else 'unused'}"] += 1
                need[(tool, kind)][f"{'used' if hit else 'unused'}_solved"] += ok
        table = []
        for (tool, kind), c in sorted(need.items()):
            n = c["used"] + c["unused"]
            if n < 3:
                continue
            rate = lambda a, b: round(a / b, 2) if b else None
            table.append({"tool": tool, "need": kind, "runs": n, "used_share": rate(c["used"], n),
                          "solved_if_used": rate(c["used_solved"], c["used"]),
                          "solved_if_unused": rate(c["unused_solved"], c["unused"])})
        out["need_vs_use"] = table

        # 覆盖格：每格的做成率（考卷按格宏平均，低的格是杠杆）
        cells = collections.defaultdict(lambda: [0, 0])
        for r in rs:
            s = samples.get(r["result"]["id"])
            if s:
                for cell in EXAM.cells_of(s):
                    cells[cell][0] += 1
                    cells[cell][1] += T3.solved(r)
        out["cells"] = sorted(({"cell": k, "runs": n, "solved": round(k2 / n, 2)} for k, (n, k2) in cells.items() if n >= 2),
                              key=lambda x: x["solved"])

        # 常驻前缀：取一次运行的第一个请求；每个工具的声明字节与被调到的运行占比
        body = next((b for b in (first_request(r["dir"]) for r in rs[:5]) if b), None)
        if body:
            named, system = prefix_of(body)
            share = collections.Counter()
            for r in rs:
                share.update({tool_of(k) for k, v in (r["mined"].get("calls") or {}).items() if v})
            out["prefix"] = {"tools_bytes": sum(named.values()), "system_bytes": system, "tools": len(named),
                             "requests_median": statistics.median(r["result"].get("requests") or 0 for r in rs),
                             "per_tool": sorted(({"tool": t, "bytes": b, "used_in_runs": round(share[t] / len(rs), 2)}
                                                 for t, b in named.items()), key=lambda x: -x["bytes"])}
        report["models"][model] = out
    text = json.dumps(report, ensure_ascii=False, indent=1)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
