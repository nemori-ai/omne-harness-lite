"""第 3 阶的版本对比怎样判（预先登记 r01 的 2a 节与第 3 节）：同一批样本、同一型号，锚点与候选各跑 3 遍，配对比较。

用法：python3 -I tier3.py <pairs.txt> --anchor <运行目录>... --candidate <运行目录>... [--exclude <样本编号>...] [--out <报告.json>]
运行目录是 discover.sh 的输出目录（下面是 <型号>/<样本>/result.json）。每个目录用 mine.py 挖一遍读数，写进 mined-tier3.json。

质量：做成（dN = 0 且没有破坏检查）的比例。每个「型号 × 样本」是一个配对单位，取两支各自做成的比例相减；
按任务世界做聚类 bootstrap（预先登记第 3 节：同模板派生把标准差推高 3.4 倍），出 90% 与 95% 区间。
判定照方法论文 3.2：90% 区间整个在 ±ε 以内是相当；95% 区间整个在 0 以上是更好、整个在 0 以下是更差；别的是量不准。
四个型号各判一次；合计是四个型号的等权平均（各型号单位数不同，不能直接对单位求平均）。

资源：每次运行的模型请求数、工具调用数、参数错数、花费、各工具回执字节，按单位配对求两支的平均，报相对变化与 95% 区间。
不在看了结果之后改 ε、改排除、改判法。
"""

import argparse
import collections
import json
import pathlib
import random
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
EPS = 0.05
B = 10000
SEED = 20261211


def runs_of(dirs):
    """{(型号, 样本编号): [运行]}。运行带 result 与 mined 两份读数。"""
    out = collections.defaultdict(list)
    for d in map(pathlib.Path, dirs):
        # 另写一份，不覆盖找问题时写下、台账引用过的 mined.json；旧的也没有回执字节这几项
        mined_path = d / "mined-tier3.json"
        if not mined_path.exists() or mined_path.stat().st_mtime < max(
                (p.stat().st_mtime for p in d.glob("*/*/result.json")), default=0):
            subprocess.run([sys.executable, "-I", str(HERE / "mine.py"), str(mined_path), *map(str, sorted(d.glob("*/")))],
                           check=True, capture_output=True)
        mined = {(r["model"], r["run"]): r for r in json.loads(mined_path.read_text())["runs"]}
        for res in sorted(d.glob("*/*/result.json")):
            r = json.loads(res.read_text())
            m = mined.get((res.parent.parent.name, res.parent.name), {})
            out[(r["model"], r["id"])].append({"result": r, "mined": m, "dir": str(res.parent)})
    return out


# 「无效」的重判（台账 r01 第 5 节）：污染检查改过之后，旧运行的 result.json 不改，判的时候按重判的结果覆盖 valid。
VALID_OVERRIDE = {}


def valid(run):
    """重判表按解析过的绝对路径记；运行目录给相对路径时也要对得上。"""
    return VALID_OVERRIDE.get(str(pathlib.Path(run["dir"]).resolve()), run["result"].get("valid", True))


def solved(run):
    r = run["result"]
    return r.get("dN") == 0 and not r.get("broke") and valid(run)


def reading(run, name):
    m, r = run["mined"], run["result"]
    if name == "requests":
        return r.get("requests") or 0
    if name == "calls":
        return sum((m.get("calls") or {}).values())
    if name == "bad-parameters":
        return sum(v for k, v in (m.get("error_kinds") or {}).items() if k.endswith("| bad-parameters"))
    if name == "cost":
        return m.get("cost") or 0
    if name == "seconds":
        return r.get("seconds") or 0
    if name in ("tokens", "prompt-tokens"):
        costs = pathlib.Path(run["dir"]) / "costs.json"
        rows = json.loads(costs.read_text()).values() if costs.exists() else []
        return sum((x.get("prompt") or 0) + (0 if name == "prompt-tokens" else (x.get("completion") or 0)) for x in rows)
    if name.startswith("bytes:"):
        return (m.get("receipt_bytes") or {}).get(name[6:], 0)
    if name.startswith("note:"):
        return (m.get("notes") or {}).get(name[5:], 0)
    raise KeyError(name)


def bootstrap(units, stat, rng):
    """按任务世界聚类重抽样：每次抽同样多个世界（有放回），世界里的单位整组带上。"""
    worlds = collections.defaultdict(list)
    for u in units:
        worlds[u["world"]].append(u)
    names = sorted(worlds)
    draws = []
    for _ in range(B):
        pick = [u for w in (rng.choice(names) for _ in names) for u in worlds[w]]
        draws.append(stat(pick))
    draws.sort()
    q = lambda p: draws[min(len(draws) - 1, int(p * len(draws)))]
    return {"ci90": [q(0.05), q(0.95)], "ci95": [q(0.025), q(0.975)]}


def equal_weight(xs, value):
    """四个型号等权（方法论文 3.2「总体怎样算」）：先在每个型号里对单位求平均，再对型号求平均。
    各型号的单位数不一样（找问题时有的样本没在每个型号上跑），直接对单位求平均会偏向单位多的型号。"""
    by = collections.defaultdict(list)
    for u in xs:
        by[u["model"]].append(value(u))
    return sum(sum(v) / len(v) for v in by.values()) / len(by)


def verdict(ci90, ci95, units=1):
    """units 是这一片的条数：一条也没有时 bootstrap 的区间全是 0，照规则会答「相当」。
    那是「没量」，不是「量过了，一样」——方法论文 3.2「条数不够的写不够」。"""
    if not units:
        return "inconclusive"
    if ci95[0] > 0:
        return "better"
    if ci95[1] < 0:
        return "worse"
    if -EPS <= ci90[0] and ci90[1] <= EPS:
        return "equivalent"
    return "inconclusive"


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("pairs", type=pathlib.Path)
    ap.add_argument("--anchor", nargs="+", required=True)
    ap.add_argument("--candidate", nargs="+", required=True)
    ap.add_argument("--exclude", nargs="*", default=[])
    ap.add_argument("--out", type=pathlib.Path)
    ap.add_argument("--valid", type=pathlib.Path, help="rejudge_valid.py 写出的 重判结果：{运行目录: 有效}")
    args = ap.parse_args()
    global VALID_OVERRIDE
    VALID_OVERRIDE = json.loads(args.valid.read_text()) if args.valid else {}
    pairs = [tuple(l.split()) for l in args.pairs.read_text().splitlines() if l.strip()]
    anchor, cand = runs_of(args.anchor), runs_of(args.candidate)
    excluded = set(args.exclude)
    units, missing = [], []
    for model, sid in pairs:
        if sid in excluded:
            continue
        a, c = anchor.get((model, sid), []), cand.get((model, sid), [])
        if not a or not c:
            missing.append((model, sid, len(a), len(c)))
            continue
        units.append({"model": model, "id": sid, "world": sid.split("/")[0], "a": a, "c": c,
                      "qa": sum(map(solved, a)) / len(a), "qc": sum(map(solved, c)) / len(c)})
    names = ["seconds", "requests", "tokens", "prompt-tokens", "cost", "calls", "bad-parameters",
             "bytes:Tools execute", "bytes:Tools search",
             "note:search-over-budget", "note:program-no-value", "note:program-tools-undefined"]
    rng = random.Random(SEED)
    report = {"eps": EPS, "bootstrap": B, "seed": SEED, "excluded": sorted(excluded), "units": len(units),
              "missing": missing, "runs_per_unit": dict(collections.Counter(f"anchor {len(u['a'])} / candidate {len(u['c'])}" for u in units)),
              "quality": {}, "resources": {}}
    models = sorted({u["model"] for u in units})
    for scope in models + ["pooled"]:
        us = units if scope == "pooled" else [u for u in units if u["model"] == scope]
        diff = lambda xs: equal_weight(xs, lambda u: u["qc"] - u["qa"])
        ci = bootstrap(us, diff, rng)
        report["quality"][scope] = {"units": len(us), "anchor": round(equal_weight(us, lambda u: u["qa"]), 4),
                                    "candidate": round(equal_weight(us, lambda u: u["qc"]), 4),
                                    "diff": round(diff(us), 4), **{k: [round(x, 4) for x in v] for k, v in ci.items()},
                                    "verdict": verdict(ci["ci90"], ci["ci95"], len(us))}
    for u in units:  # 每个单位每项读数只算一次：重抽样里再读文件，一万次乘几百个单位会跑几十分钟
        mean = lambda runs, name: sum(reading(r, name) for r in runs) / len(runs)
        u["ra"] = {name: mean(u["a"], name) for name in names}
        u["rc"] = {name: mean(u["c"], name) for name in names}
    for name in names:
        for scope in models + ["pooled"]:
            us = units if scope == "pooled" else [u for u in units if u["model"] == scope]
            a = equal_weight(us, lambda u: u["ra"][name])
            c = equal_weight(us, lambda u: u["rc"][name])
            ci = bootstrap(us, lambda xs: equal_weight(xs, lambda u: u["rc"][name] - u["ra"][name]), rng)
            report["resources"].setdefault(name, {})[scope] = {
                "anchor": round(a, 4), "candidate": round(c, 4),
                "change": None if a == 0 else round((c - a) / a, 4), "diff_ci95": [round(x, 4) for x in ci["ci95"]]}
    text = json.dumps(report, ensure_ascii=False, indent=1)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "resources"}, ensure_ascii=False, indent=1))
    for name in names:
        p = report["resources"][name]["pooled"]
        print(f"{name:32s} anchor {p['anchor']:10.3f}  candidate {p['candidate']:10.3f}  change {p['change']}")


if __name__ == "__main__":
    main()
