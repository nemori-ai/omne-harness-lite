"""第 1 阶「重问」（problem.md 5.1）：冻结一次实跑里某一步的请求，按候选改写声明或历史里的一条工具结果，问同一个型号一次，判它下一步。

用法：
  python3 -I reask.py points <批目录>... > points.jsonl
      找重问点。参数错与 Shell 把脚本写进 command 的调用，各出两个点：产生它的那次请求（before，改声明），
      回执进了历史的那次请求（after，改回执）。状态写 OK、业务失败的 Tools execute 出一个 after 点。
  python3 -I reask.py run <points.jsonl> <输出.jsonl> --arms anchor,menu,receipt,v1 [--reps 3] [--lanes 6] [--limit 每格条数] [--where 字段=值|值,...]
      每个点 × 每臂 × 每轮问一次。可以接着跑：输出里已有的跳过。钥匙从 ~/.omne-e2e-key 读进内存，不打印。
  python3 -I reask.py summary <输出.jsonl>
      按「阶段 种类 工具 命令 × 臂 × 型号」数判定，查生成记录记账（实测花费），写进 <输出>.costs.json。

臂：anchor 原样；menu 声明与历史里的用法换成候选记法，必填而可为 null 的字段可省；receipt 只把那条出错回执换成候选回执
（参数错：先说错在哪，再给照着发的调用；业务失败：失败放第一行，删状态块）；v1 两样都换。
"""

import argparse
import collections
import concurrent.futures
import json
import pathlib
import sys
import threading
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import candidates as cand  # noqa: E402
import costs  # noqa: E402
import mine  # noqa: E402

SHELL_COMMANDS = {"create_session", "execute", "close_session", "info", "help"}
ARMS = {"anchor": {}, "menu": {"menu": True, "schemas": "candidate"}, "receipt": {"receipt": True},
        "v1": {"menu": True, "receipt": True, "schemas": "v1", "merged": True},  # 12-11 05:3x 起含 merged（D2）；之前跑的 v1 不含
        "nested": {"nested": True},  # 只验机理：Tools 的 params 写全嵌套 schema，判据仍用现行 schema
        "merged": {"merged": True}}  # 各命令的字段合并列进 params（规格对 flat 的规则用到 wrapped），判据仍用现行 schema


def exchanges(run):
    out = []
    for line in (run / "forwarded.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            r = json.loads(line)
            if r.get("part") == "request" and r.get("body"):
                out.append((r["exchange"], r["url"], r["body"]))
    return out


def model_of(run):
    return run.parent.name.replace("_", "/", 1)


def points(dirs):
    for d in dirs:
        for run in mine.run_dirs(sorted(p for p in pathlib.Path(d).iterdir() if p.is_dir())):
            if not (run / "result.json").exists():  # 还在跑的不取
                continue
            ex = exchanges(run)
            parsed = [mine.parse_body(json.loads(b)) for _, _, b in ex]
            for i in range(len(ex) - 1):
                before, after = parsed[i][0], parsed[i + 1]
                for cid in [c for c in after[0] if c not in before]:
                    call = after[0][cid]
                    args = call["args"] if isinstance(call["args"], dict) else {}
                    body = [l for l in after[1].get(cid, []) if l]
                    kind = mine.error_kind(body)
                    base = {"run": str(run), "model": model_of(run), "tool": call["tool"], "command": args.get("command"),
                            "args": args, "params": args.get("params"), "call": cid, "head": body[:3]}
                    if call["tool"] == "Shell" and args.get("command") not in SHELL_COMMANDS and body and "there is no command" in body[0]:
                        kind = "unknown-command"
                    if kind == "unknown-command" or (kind == "bad-parameters" and (call["tool"], args.get("command")) in cand.SCHEMAS):
                        usage = next((l for l in body if l.startswith("Usage: ")), None)
                        for stage, at in (("before", i), ("after", i + 1)):
                            yield {**base, "kind": kind, "stage": stage, "exchange": ex[at][0], "usage": usage,
                                   "id": f"{run}|{stage}|{ex[at][0]}|{cid}"}
                    elif kind == "business-failed-under-ok" and call["tool"] == "Tools" and args.get("command") == "execute":
                        p = args.get("params") or {}
                        yield {**base, "kind": kind, "stage": "after", "exchange": ex[i + 1][0], "endpoint": p.get("name"),
                               "endpoint_command": p.get("command"), "arguments": p.get("arguments"),
                               "id": f"{run}|after|{ex[i + 1][0]}|{cid}"}


# ---------- 改写请求体 ----------

def tool_entries(body):
    """(工具名, 取说明, 写说明)：三种接口的声明各在不同位置。"""
    for t in body.get("tools") or []:
        holder = t.get("function", t)
        yield holder.get("name"), holder


def result_slots(body):
    """历史里每条工具结果：(调用编号, 工具名, 取文本, 写文本)。"""
    names = {cid: c["tool"] for cid, c in mine.parse_body(body)[0].items()}

    def text_of(v):
        return v if isinstance(v, str) else "\n".join(b.get("text", "") for b in (v or []) if isinstance(b, dict))

    for item in body.get("input") or [] if isinstance(body.get("input"), list) else []:
        if item.get("type") == "function_call_output":
            cid = item.get("call_id")
            yield cid, names.get(cid), text_of(item.get("output")), lambda t, item=item: item.__setitem__("output", t)
    for message in body.get("messages") or []:
        if message.get("role") == "tool":
            cid = message.get("tool_call_id")
            yield cid, names.get(cid), text_of(message.get("content")), lambda t, m=message: m.__setitem__("content", t)
        if isinstance(message.get("content"), list):
            for block in message["content"]:
                if isinstance(block, dict) and block.get("type") == "tool_result":
                    cid = block.get("tool_use_id")

                    def put(t, block=block):
                        inner = block.get("content")
                        first = inner[0] if isinstance(inner, list) and inner and isinstance(inner[0], dict) else {}
                        block["content"] = [{**first, "type": "text", "text": t}]
                    yield cid, names.get(cid), text_of(block.get("content")), put


def rewrite(body, point, arm):
    body = json.loads(body)
    if arm.get("merged"):
        for t in body.get("tools") or []:
            holder = t.get("function", t)
            if holder.get("name") == "Tools":
                schema = holder.get("parameters") or holder.get("input_schema")
                schema["properties"]["params"] = cand.merged_params("Tools", cand.schemas_of(arm))
    if arm.get("nested"):
        for t in body.get("tools") or []:
            holder = t.get("function", t)
            if holder.get("name") == "Tools":
                schema = holder.get("parameters") or holder.get("input_schema")
                schema["properties"]["params"] = {"anyOf": [cand.SCHEMAS[("Tools", c)] for c in ("search", "inspect", "execute", "read_result")]}
    if arm.get("menu"):
        for name, holder in tool_entries(body):
            if name in ("Files", "Tools", "Shell"):
                holder["description"] = cand.candidate_description(name, holder.get("description", ""), cand.schemas_of(arm))
        for cid, name, text, put in list(result_slots(body)):
            if name in ("Files", "Tools", "Shell") and cid != point["call"]:
                put(cand.renotate(name, text, cand.schemas_of(arm)))
    if arm.get("receipt") and point["stage"] == "after":
        for cid, name, text, put in list(result_slots(body)):
            if cid == point["call"]:
                if point["kind"] == "business-failed-under-ok":
                    new = cand.failure_first(text.splitlines())
                else:
                    new = cand.receipt(point, cand.schemas_of(arm), "candidate" if arm.get("menu") else "anchor")
                if new is None:
                    return None
                put(new)
    elif arm.get("menu") and point["stage"] == "after":  # 只改了声明：那条回执里的用法也换成候选记法
        for cid, name, text, put in list(result_slots(body)):
            if cid == point["call"] and name in ("Files", "Tools", "Shell"):
                put(cand.renotate(name, text, cand.schemas_of(arm)))
    body["stream"] = False
    if "max_tokens" in body:
        body["max_tokens"] = min(body["max_tokens"], 32000)
    return body


# ---------- 问与收 ----------

def ask(url, body, token):
    request = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                     headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=900) as answer:
                return answer.headers.get("x-generation-id"), json.load(answer), None
        except urllib.error.HTTPError as error:
            text = error.read().decode(errors="replace")[:300]
            if error.code not in (429, 500, 502, 503, 504) or attempt == 3:
                return None, None, f"HTTP {error.code}: {text}"
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            if attempt == 3:
                return None, None, str(error)
        time.sleep(5 * (attempt + 1))


def calls_of(answer):
    out = []
    for choice in answer.get("choices") or []:  # chat completions
        for c in (choice.get("message") or {}).get("tool_calls") or []:
            out.append({"tool": c["function"]["name"], "args": loads(c["function"].get("arguments"))})
    for block in answer.get("content") or [] if isinstance(answer.get("content"), list) else []:  # messages
        if block.get("type") == "tool_use":
            out.append({"tool": block["name"], "args": block.get("input") or {}})
    for item in answer.get("output") or [] if isinstance(answer.get("output"), list) else []:  # responses
        if item.get("type") == "function_call":
            out.append({"tool": item["name"], "args": loads(item.get("arguments"))})
    return out


def loads(text):
    try:
        return json.loads(text or "{}")
    except ValueError:
        return {"raw": text}


def run(args):
    pts = [json.loads(l) for l in open(args.points) if l.strip()]
    for cond in filter(None, args.where.split(",")):
        field, values = cond.split("=")
        pts = [p for p in pts if str(p.get(field)).split("/")[0] in values.split("|") or str(p.get(field)) in values.split("|")]
    if args.limit:
        cell = collections.Counter()
        kept = []
        for p in pts:
            key = (p["stage"], p["kind"], p["tool"], p["command"], p["model"])
            if cell[key] < args.limit:
                cell[key] += 1
                kept.append(p)
        pts = kept
    out = pathlib.Path(args.out)
    done = set()
    if out.exists():
        for l in out.read_text().splitlines():
            r = json.loads(l)
            if r.get("error") is None:
                done.add((r["point"], r["arm"], r["rep"]))
    token = costs.key()
    lock = threading.Lock()
    bodies = {}
    jobs = [(p, a, r) for p in pts for a in args.arms.split(",") for r in range(args.reps) if (p["id"], a, r) not in done]
    print(f"{len(pts)} points, {len(jobs)} asks to go", file=sys.stderr)

    def one(job):
        p, a, rep = job
        arm = ARMS[a]
        key = (p["run"], p["exchange"])
        with lock:
            if key not in bodies:
                bodies[key] = {e: (u, b) for e, u, b in exchanges(pathlib.Path(p["run"]))}[p["exchange"]]
            url, raw = bodies[key]
        body = rewrite(raw, p, arm)
        record = {"point": p["id"], "arm": a, "rep": rep, "model": p["model"], "stage": p["stage"], "kind": p["kind"],
                  "tool": p["tool"], "command": p["command"]}
        if body is None:
            record.update(verdict="not-applicable", error=None)
        else:
            started = time.time()
            gen, answer, error = ask(url, body, token)
            calls = calls_of(answer) if answer else []
            verdict, detail = (cand.judge_failure if p["kind"] == "business-failed-under-ok" else cand.judge)(p, calls, arm) \
                if answer else (None, None)
            record.update(generation=gen or (answer or {}).get("id"), error=error, verdict=verdict, detail=detail,
                          calls=[{"tool": c["tool"], "args": json.dumps(c["args"], ensure_ascii=False)[:400]} for c in calls[:3]],
                          seconds=round(time.time() - started, 1))
        with lock:
            with out.open("a") as f:
                f.write(json.dumps(record, ensure_ascii=False) + "\n")
        return record

    with concurrent.futures.ThreadPoolExecutor(args.lanes) as pool:
        for n, r in enumerate(pool.map(one, jobs), 1):
            if n % 20 == 0:
                print(f"{n}/{len(jobs)}", file=sys.stderr)


def summary(args):
    rows = [json.loads(l) for l in open(args.out) if l.strip()]
    rows = [r for r in rows if r.get("error") is None]
    table = collections.defaultdict(collections.Counter)
    for r in rows:
        table[(r["stage"], r["kind"], f"{r['tool']} {r['command']}" if r["kind"] != "unknown-command" else "Shell <script>", r["arm"])][r["verdict"]] += 1
    good = {"valid", "acted", "acted-in-code"}
    for key in sorted(table):
        c = table[key]
        n = sum(c.values())
        ok = sum(v for k, v in c.items() if k in good)
        print(f"{key[0]:6s} {key[1]:25s} {key[2]:20s} {key[3]:8s} n={n:3d} good={ok:3d} ({ok / n:.0%})  {dict(c)}")
    by_model = collections.defaultdict(collections.Counter)
    for r in rows:
        by_model[(r["model"], r["arm"])]["n"] += 1
        by_model[(r["model"], r["arm"])]["good"] += r["verdict"] in good
    print()
    for (m, a), c in sorted(by_model.items()):
        print(f"{m:32s} {a:8s} n={c['n']:3d} good={c['good']:3d} ({c['good'] / c['n']:.0%})")
    cache_path = pathlib.Path(str(args.out) + ".costs.json")
    cache = json.loads(cache_path.read_text()) if cache_path.exists() else {}
    token = costs.key()
    for r in rows:
        g = r.get("generation")
        if g and (g not in cache or "error" in cache[g]):
            cache[g] = costs.generation(g, token)
    cache_path.write_text(json.dumps(cache, indent=1))
    spent = sum(v.get("cost") or 0 for v in cache.values())
    missing = sum(1 for v in cache.values() if v.get("cost") is None)
    print(f"\nasks {len(rows)}  cost ${spent:.3f}  missing {missing}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="what", required=True)
    p = sub.add_parser("points")
    p.add_argument("dirs", nargs="+")
    r = sub.add_parser("run")
    r.add_argument("points")
    r.add_argument("out")
    r.add_argument("--arms", default="anchor,v1")
    r.add_argument("--reps", type=int, default=3)
    r.add_argument("--lanes", type=int, default=6)
    r.add_argument("--limit", type=int, default=0)
    r.add_argument("--where", default="", help="只取这些点，如 stage=before,tool=Tools,command=search；值里用 | 分几个")
    s = sub.add_parser("summary")
    s.add_argument("out")
    args = ap.parse_args()
    if args.what == "points":
        for pt in points(args.dirs):
            print(json.dumps(pt, ensure_ascii=False))
    elif args.what == "run":
        run(args)
    else:
        summary(args)


if __name__ == "__main__":
    main()
