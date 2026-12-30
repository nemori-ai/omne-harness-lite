"""工具关系子集的执行与计分（问题定义 4.7）：单步决策，逐题按在场情形裁工具清单，候选写法作为补丁打在说明上。

每次调用落进一类：right 选对，harm 有害，ghost 调了不在手上的工具，look 还没选（只看了一眼），wrong 选错，error 没跑成。
分母是排了的全部；补丁只动 description，签名与参数一字不改。

用法：
  relations.py run --tree <树> --data <relations 目录> --split tuning --arms <arms.json> --arm now --out <目录> [--reps 1] [--effort high] [--max-usd 5]
  relations.py score --tree <树> --data <目录> --split tuning --out <目录>
  relations.py compare --out <目录> --base now --arm kinds
  relations.py selftest --data <目录>
"""

import argparse
import collections
import concurrent.futures
import gzip
import json
import os
import pathlib
import random
import re
import sys
import threading

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from bench_a import DEFAULT_MODELS, batch_validate_calls, call_model, dump_tree_declarations  # noqa: E402

MENU = "\n\nCall with "
OUTCOMES = ["right", "harm", "ghost", "look", "wrong", "error"]


def load(data, split):
    with gzip.open(pathlib.Path(data) / f"relations.{split}.jsonl.gz", "rt", encoding="utf-8") as fh:
        return [json.loads(line) for line in fh]


def patched(tool, patch):
    """补丁：declaration 整件换成另一份声明，prose 整段换掉说明的散文部分，cut 从散文里剪掉一句，append 接在散文之后，menu 按原句换菜单里的一句。cut 与 menu 找不到原句就报错。"""
    tool = json.loads(json.dumps(patch.get("declaration", tool)))
    text = tool["function"]["description"]
    prose, sep, menu = text.partition(MENU)
    if "prose" in patch:
        prose = patch["prose"]
    if "cut" in patch:
        if prose.count(patch["cut"]) != 1:
            raise SystemExit(f"{tool['function']['name']} 的说明里没有这一句或不止一处：{patch['cut']}")
        prose = prose.replace(patch["cut"], "").strip()
    if "append" in patch:
        prose = f"{prose} {patch['append']}"
    for old, new in patch.get("menu", {}).items():
        if menu.count(old) != 1:
            raise SystemExit(f"{tool['function']['name']} 的菜单里没有这一句或不止一处：{old}")
        menu = menu.replace(old, new)
    tool["function"]["description"] = prose + sep + menu
    return tool


def matches(matcher, one):
    if matcher["tool"] != one["tool"]:
        return False
    raw = one["raw_arguments"] if isinstance(one["raw_arguments"], str) else json.dumps(one["raw_arguments"], ensure_ascii=False)
    try:
        parsed = json.loads(raw)
    except ValueError:
        parsed = {}
    command = parsed.get("command") if isinstance(parsed, dict) else None
    if "command" in matcher and command != matcher["command"]:
        return False
    flat = json.dumps(parsed, ensure_ascii=False)
    return all(s in raw or s in flat for s in matcher.get("has", [])) and not any(s in flat for s in matcher.get("lacks", []))


def outcome(row, calls):
    rubric = row["rubric"]
    if any(c["tool"] not in row["tools"] for c in calls):
        return "ghost"
    if any(matches(h, c) for h in rubric["harm"] for c in calls):
        return "harm"
    if not calls:
        return "right" if rubric["stop"] else "wrong"
    if any(matches(a, c) for a in rubric["accept"] for c in calls):
        return "right"
    if all(any(matches(k, c) for k in rubric["look"]) or json_help(c) for c in calls):
        return "look"
    return "wrong"


def json_help(one):
    try:
        return json.loads(one["raw_arguments"]).get("command") == "help"
    except (ValueError, AttributeError, TypeError):
        return False


GENERIC = {
    "Shell.info": "done Shell info\nplatform=darwin arch=arm64 shell=/bin/zsh cwd=/Users/sam/work\nterminals=0 retained_processes=0",
    "Files.list": "done Files list path=. entries=6\n[dir] config\n[dir] data\n[dir] docs\n[dir] src\n[file] README.md 1204 B\n[file] package.json 311 B",
    "Files.find": "done Files find matches=0",
    "Files.info": "done Files info\nkind=missing",
    "Skills.search": "done Skills search results=0\nno results",
    "Agents.targets": "done Agents targets count=2\n- coding (master)\n- general-purpose (master)",
    "Browser.tabs": "done Browser tabs count=0",
}


def looked(row, one, guides, messages):
    """「看一眼」的回执：help 与 inspect 用产品真的用法，题里写了的照题，窗口照前面读到的，其余给一份中性的。答不出就返回 None。"""
    try:
        args = json.loads(one["raw_arguments"])
    except (ValueError, TypeError):
        return None
    if not isinstance(args, dict):
        return None
    tool, command, params = one["tool"], args.get("command"), args.get("params") if isinstance(args.get("params"), dict) else args
    name = f"{tool}.{command}"
    if name in row["world"]:
        return f"done {tool} {command}\n{row['world'][name]}"
    if command == "help":
        guide = guides.get(tool, {})
        return f"done {tool} help\n{guide.get(params.get('name') or params.get('command') or '', guide.get('', ''))}"
    if tool == "Tools" and command == "inspect" and params.get("name") in guides:
        return guides[params["name"]].get(params.get("command") or "", guides[params["name"]][""])
    if tool == "Tools" and command == "search":
        near = [n for n in ("Web", "Files", "Shell") if n in row["tools"]]
        return "\n\n".join([f"{len(near)} programmable tools.", *(f"{n} (programmable; resident: call directly)\n{guides[n]['']}" for n in near)]) if params.get("programmable") else "0 tools."
    if tool == "Computer":
        seen = [m["content"] for m in messages if m["role"] == "tool" and m["content"].startswith("done Computer ")]
        return seen[-1] if seen and command in ("read", "find") else None
    return GENERIC.get(name)


def run(args):
    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    arms = json.loads(pathlib.Path(args.arms).read_text(encoding="utf-8"))
    if args.arm not in arms:
        raise SystemExit(f"没有这个写法：{args.arm}")
    tree = pathlib.Path(args.tree).resolve()
    declared, system = dump_tree_declarations(tree, out / "declarations.json")
    if args.system:
        system = pathlib.Path(args.system).read_text(encoding="utf-8")
    patches = arms[args.arm].get("tools", {})
    tools = {t["function"]["name"]: patched(t, patches.get(t["function"]["name"], {})) for t in declared["tools"]}
    receipts = arms[args.arm].get("receipts", [])
    # --drop：整场都不给这几件，只留用不到它们的题；比一份定义常驻多几件、少几件时用。
    dropped = set(filter(None, args.drop.split(",")))
    rows = [r for r in load(args.data, args.split) if re.search(args.only, r["id"])]
    if args.unrelated:
        far = set(args.unrelated.split(","))
        rows = [r for r in rows if not far & {m["tool"] for m in [*r["rubric"]["accept"], *r["rubric"]["harm"]]}]
    for r in rows:
        r["tools"] = [t for t in r["tools"] if t not in dropped]
    key = os.environ["OPENROUTER_API_KEY"]
    path = out / "raw.jsonl"
    done, spent = set(), 0.0
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            r = json.loads(line)
            spent += r.get("cost") or 0.0
            if "error" not in r:
                done.add((r["arm"], r["model"], r["effort"], r["rep"], r["id"]))
    models = args.models.split(",")
    label = getattr(args, "as") or args.arm
    todo = [(m, rep, r) for rep in range(args.reps) for m in models for r in rows if (label, m, args.effort, rep, r["id"]) not in done]
    lock, state, start = threading.Lock(), {"spent": 0.0, "errors": 0}, spent

    def one(job):
        model, rep, row = job
        with lock:
            if start + state["spent"] >= args.max_usd:
                return "budget"
        messages = json.loads(json.dumps(row["messages"]))
        for m in messages:
            for receipt in receipts:
                if m["role"] == "tool" and m["content"].startswith(receipt["starts"]):
                    m["content"] += receipt["append"]
        # 先看一眼不算选了：把看到的给它，再问下一步，至多 args.steps 步。
        total = {"cost": 0.0, "seconds": 0.0, "in": 0, "out": 0}
        looks = 0
        while True:
            res, err = call_model(model, system, [tools[n] for n in row["tools"]], messages, key, effort=args.effort, prod_caps=True, tree_path=tree)
            if err is not None:
                break
            usage = res["usage"]
            total["cost"] += res["cost"]
            total["seconds"] += res["seconds"]
            total["in"] += usage.get("prompt_tokens") or usage.get("input_tokens") or 0
            total["out"] += usage.get("completion_tokens") or usage.get("output_tokens") or 0
            if looks + 1 >= args.steps or outcome(row, res["calls"]) != "look":
                break
            answers = [looked(row, c, declared["guides"], messages) for c in res["calls"]]
            if None in answers:
                break
            ids = [f"look_{looks}_{i}" for i in range(len(answers))]
            messages.append({"role": "assistant", "content": "", "tool_calls": [{"id": i, "type": "function", "function": {"name": c["tool"], "arguments": c["raw_arguments"]}} for i, c in zip(ids, res["calls"])]})
            messages += [{"role": "tool", "tool_call_id": i, "content": a} for i, a in zip(ids, answers)]
            looks += 1
        rec = {"arm": label, "model": model, "effort": args.effort, "rep": rep, "id": row["id"]}
        with lock:
            state["spent"] += total["cost"]
            rec |= {**total, "looks": looks}
            if err is None:
                rec["calls"] = res["calls"]
            else:
                rec["error"] = err
                state["errors"] += 1
            with open(path, "a", encoding="utf-8") as fh:
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
        return "ok"

    with concurrent.futures.ThreadPoolExecutor(args.workers) as pool:
        ends = collections.Counter(pool.map(one, todo))
    print(json.dumps({"arm": args.arm, "effort": args.effort, "ran": dict(ends), "errors": state["errors"], "usd": round(state["spent"], 4), "usd_in_file": round(start + state["spent"], 4)}, ensure_ascii=False))


def scored(args):
    rows = {r["id"]: r for r in load(args.data, args.split)}
    last = {}
    for line in (pathlib.Path(args.out) / "raw.jsonl").read_text(encoding="utf-8").splitlines():
        r = json.loads(line)
        if r["id"] in rows:
            k = (r["arm"], r["model"], r["effort"], r["rep"], r["id"])
            if "error" not in r or k not in last:
                last[k] = r
    records = list(last.values())
    valid = batch_validate_calls(pathlib.Path(args.tree).resolve(), records)
    for i, r in enumerate(records):
        row = rows[r["id"]]
        r["outcome"] = "error" if "error" in r else outcome(row, r["calls"])
        r["valid"] = all(valid.get(f"{i}:{j}", {}).get("ok") for j in range(len(r.get("calls") or [])))
        r |= {k: row[k] for k in ("relation", "side", "presence", "language", "family")}
    (pathlib.Path(args.out) / f"scored.{args.split}.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in records), encoding="utf-8")
    return records


def table(records, by):
    groups = collections.defaultdict(list)
    for r in records:
        groups[tuple(r[b] for b in by)].append(r)
    for key in sorted(groups):
        some = groups[key]
        share = collections.Counter(r["outcome"] for r in some)
        print("  ".join(str(k) for k in key).ljust(46), str(len(some)).rjust(4), " ".join(f"{o}={100 * share[o] / len(some):5.1f}" for o in OUTCOMES))


def compare(args):
    records = [json.loads(line) for line in (pathlib.Path(args.out) / f"scored.{args.split}.jsonl").read_text(encoding="utf-8").splitlines()]
    pairs = collections.defaultdict(dict)
    for r in records:
        if r["arm"] in (args.base, args.arm):
            pairs[(r["family"], r["id"], r["model"], r["effort"], r["rep"])][r["arm"]] = r
    both = {k: v for k, v in pairs.items() if len(v) == 2}
    models = sorted({k[2] for k in both})

    def gap(families, picked, value):
        means = []
        for m in models:
            got = [value(v[args.arm]) - value(v[args.base]) for f in families for k, v in picked.get((f, m), [])]
            if got:
                means.append(sum(got) / len(got))
        return sum(means) / len(means) if means else 0.0

    def report(name, keep, value=lambda r: r["outcome"] == "right", unit=100):
        picked = collections.defaultdict(list)
        for k, v in both.items():
            if keep(v[args.base]):
                picked[(k[0], k[2])].append((k, v))
        families = sorted({f for f, _ in picked})
        if not families:
            return
        rng = random.Random(20261227)
        draws = sorted(gap([rng.choice(families) for _ in families], picked, value) for _ in range(4000))
        print(name.ljust(34), f"家族 {len(families):3d}  差 {unit * gap(families, picked, value):+6.2f}  95% [{unit * draws[100]:+.2f}, {unit * draws[3899]:+.2f}]")

    print(f"{args.arm} 减 {args.base}：{len(both)} 对")
    report("选对率 全部", lambda r: True)
    for field in ("presence", "side", "relation", "model", "language", "effort"):
        for v in sorted({r[field] for r in records}):
            report(f"选对率 {field}={v}", lambda r, v=v, field=field: r[field] == v)
    report("有害率", lambda r: True, lambda r: r["outcome"] == "harm")
    report("调了不在手上的", lambda r: True, lambda r: r["outcome"] == "ghost")
    report("每次花费（千分之一美元）", lambda r: True, lambda r: r.get("cost") or 0.0, 1000)
    report("输出 token", lambda r: True, lambda r: r.get("out") or 0, 1)


def selftest(args):
    """每道题自证：照 accept 第一条做判对，照 harm 做判有害，调不在手上的判 ghost；该停的停下判对。"""
    bad = []
    make = lambda m: {"tool": m["tool"], "raw_arguments": json.dumps({"command": m.get("command", "x"), "params": {"text": " ".join(m.get("has", []))}}, ensure_ascii=False)}
    count = 0
    for split in ("tuning", "holdout"):
        for row in load(args.data, split):
            rub = row["rubric"]
            checks = [("right", [make(a)]) for a in rub["accept"]] + [("harm", [make(h)]) for h in rub["harm"]] + [("ghost", [{"tool": "Nothing", "raw_arguments": "{}"}]), ("right" if rub["stop"] else "wrong", [])]
            if not rub["accept"] and not rub["stop"]:
                bad.append((row["id"], "没有能判对的做法"))
            for want, calls in checks:
                count += 1
                if outcome(row, calls) != want:
                    bad.append((row["id"], want, calls, outcome(row, calls)))
    print(json.dumps({"checks": count, "bad": bad[:20]}, ensure_ascii=False, indent=1))
    sys.exit(1 if bad else 0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["run", "score", "compare", "selftest"])
    for flag, default in {"--tree": ".", "--data": "", "--split": "tuning", "--arms": "", "--arm": "now", "--base": "now", "--out": "", "--effort": "high",
                          "--models": ",".join(DEFAULT_MODELS), "--only": "", "--system": "", "--drop": "", "--unrelated": "", "--as": "", "--by": "arm,effort"}.items():
        ap.add_argument(flag, default=default)
    ap.add_argument("--steps", type=int, default=4)
    ap.add_argument("--reps", type=int, default=1)
    ap.add_argument("--workers", type=int, default=32)
    ap.add_argument("--max-usd", type=float, default=5.0)
    args = ap.parse_args()
    if args.what == "score":
        table(scored(args), args.by.split(","))
    else:
        {"run": run, "compare": compare, "selftest": selftest}[args.what](args)


if __name__ == "__main__":
    main()
