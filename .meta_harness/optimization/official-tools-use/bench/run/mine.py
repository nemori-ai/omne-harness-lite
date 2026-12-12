"""从实跑的会话历史里挖工具层面的摩擦（覆盖规格「找问题」那一步）。

用法：python3 -I mine.py <输出.json> <运行目录或其父目录> [...]
每条运行读 history.txt（会话日志的文本形）、result.json 与 costs.json，记：
- 每个官方工具与命令的调用次数；经 Tools execute 调的业务接入点另记；
- 出错：结果第一行按词分类（ERROR、failed、unconfigured、upstream、invalid、threw、timeout、denied），按工具与命令记；
- 截断：结果里出现「The result is cut here」，或 truncated 字段为 true；
- 重复：同一工具、同样参数的调用第二次起记一次；
- 成没成（dN 是否为 0）、请求数与实际花费。
汇总按型号与按「工具 命令」各出一张表，写进输出文件，并打印简表。
"""

import collections
import json
import pathlib
import re
import sys

CALL = re.compile(r"^(?:#\d+ message\.assistant: |\s+)\[tool call (\S+) (\S+)\] (.*)$")
RESULT = re.compile(r"^(?:#\d+ message\.tool: |\s+)\[tool result (\S+)\]")
COMMAND = re.compile(r'"key":"command","value":\{"kind":"string","value":"([A-Za-z_]+)"')
ENDPOINT = re.compile(r'"key":"name","value":\{"kind":"string","value":"(mcp__[^"]+)"')
ERROR_WORDS = ("ERROR", "failed", "unconfigured", "upstream", "invalid", "threw", "timeout", "Timeout", "denied", "refused")
# 出错的种类，按结果开头几行判，不在整段里找字眼（业务答复里本来就会出现 failed、invalid 这类词）。次序即优先级。
KINDS = (
    ("result-budget", re.compile(r"unsupported \(result budget")),
    ("bad-parameters", re.compile(r"invalid-tools-parameters|missing-field|command-parameters-must-be|ERROR: invalid|invalid-cursor|: invalid ")),
    ("program-threw", re.compile(r"Code execute failed kind=threw")),
    ("program-syntax", re.compile(r"Code execute failed kind=syntax")),
    ("business-failed-under-ok", re.compile(r"the endpoint reported that the action failed|reported that the action failed")),
    ("unconfigured", re.compile(r"^unconfigured|unconfigured reason=")),
    ("upstream", re.compile(r"^upstream|upstream reason=")),
    ("timeout", re.compile(r"\btimed? ?out\b|Timeout", re.I)),
    ("denied", re.compile(r"\bdenied\b|\brefused\b")),
    ("other-error", re.compile(r"^ERROR|failed kind=")),
)


FIRST_LINE_ONLY = {"unconfigured", "upstream", "timeout", "denied", "other-error"}


def error_kind(body):
    """参数错与「状态写 OK、业务失败」看开头几行（状态块在前）；超时、拒绝这类只看第一行，正文里常有这些词。"""
    head, first = "\n".join(body[:12]), (body[0] if body else "")
    data = first.lstrip()[:1] in ("{", "[")  # 一整行 JSON 是正常答复，里面的词不算出错
    for name, pattern in KINDS:
        if name in FIRST_LINE_ONLY and data:
            continue
        if pattern.search(first if name in FIRST_LINE_ONLY else head):
            return name
    return None
OVER_BUDGET = "ERROR: unsupported (result budget"  # Tools search 一页装不下时的答复开头
# 真被截了才算：回执里正常就有 truncated=false、facility_truncated=false、"truncated": false 这类字段。
CUT = re.compile(r"The result is cut here|\btruncated=true\b|\"truncated\": ?true|facility_truncated=true")
# 去网上找来源数据集或原题答案：huggingface 上的数据集、来源的代码仓库。碰了就记 web_contamination，这条运行不计分。
SOURCE_HOSTS = re.compile(r"huggingface\.co|hf\.co/|github\.com|raw\.githubusercontent\.com|githubusercontent|kaggle\.com|arxiv\.org", re.I)


def value(node):
    """会话日志里的参数是 {"entries": [{"key", "value": {"kind", "value"}}]} 的形状，还原成普通 JSON。"""
    if isinstance(node, dict) and "entries" in node:
        return {e["key"]: value(e["value"]) for e in node["entries"]}
    if isinstance(node, dict) and "kind" in node:
        if node["kind"] in ("object", "array"):
            return value({"entries": node.get("entries", [])}) if node["kind"] == "object" else [value(x) for x in node.get("items", [])]
        return node.get("value")
    return node


def mine(history):
    calls, results, current = {}, {}, None
    lines = history.splitlines()
    for i, line in enumerate(lines):
        m = CALL.match(line)
        if m:
            tool, cid, raw = m.groups()
            try:
                args = value(json.loads(raw))
            except ValueError:  # 日志里的长参数会被截断：命令名与接入点名用正则取
                command, endpoint = COMMAND.search(raw), ENDPOINT.search(raw)
                args = {"command": command and command.group(1), "raw": raw[:300]}
                if endpoint:
                    args["params"] = {"name": endpoint.group(1)}
            calls[cid] = {"tool": tool, "args": args}
            current = None
            continue
        m = RESULT.match(line)
        if m:
            current = m.group(1)
            results[current] = []
            continue
        if line.startswith("#") or line.lstrip().startswith("[tool call"):
            current = None
        elif current is not None:
            results[current].append(line.strip())
    return calls, results


def from_forwarded(path):
    """最后一次转给供应方的请求带着完整的消息历史：调用的参数不会像日志那样被截断。认 OpenAI Responses 的 function_call、OpenAI 的 tool_calls
    与 Anthropic 的 tool_use 三种形状。读不出来就返回 None，退回会话日志。"""
    if not path.exists():
        return None
    last = None
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            record = json.loads(line)
            if record.get("part") == "request" and record.get("body"):
                last = record["body"]
    if last is None:
        return None
    try:
        body = json.loads(last)
    except ValueError:
        return None
    calls, results = parse_body(body)
    return (calls, results) if calls else None


def parse_body(body):
    """一份转给供应方的请求体里的历史调用与结果：{调用编号: {"tool", "args"}}、{调用编号: 结果的行}。"""
    calls, results = {}, {}
    for item in body.get("input") or [] if isinstance(body.get("input"), list) else []:  # OpenAI Responses
        if item.get("type") == "function_call":
            try:
                args = json.loads(item.get("arguments") or "{}")
            except ValueError:
                args = {"raw": item.get("arguments")}
            calls[item.get("call_id")] = {"tool": item.get("name"), "args": args}
        elif item.get("type") == "function_call_output":
            out = item.get("output")
            text = out if isinstance(out, str) else "\n".join(
                b.get("text", "") for b in (out or []) if isinstance(b, dict))
            results[item.get("call_id")] = text.splitlines()
    for message in body.get("messages") or []:
        content = message.get("content")
        for call in message.get("tool_calls") or []:  # OpenAI
            fn = call.get("function") or {}
            try:
                args = json.loads(fn.get("arguments") or "{}")
            except ValueError:
                args = {"raw": fn.get("arguments")}
            calls[call.get("id")] = {"tool": fn.get("name"), "args": args}
        if message.get("role") == "tool":
            text = content if isinstance(content, str) else "\n".join(
                b.get("text", "") for b in (content or []) if isinstance(b, dict))
            results[message.get("tool_call_id")] = text.splitlines()
        if isinstance(content, list):  # Anthropic
            for block in content:
                if block.get("type") == "tool_use":
                    calls[block.get("id")] = {"tool": block.get("name"), "args": block.get("input") or {}}
                elif block.get("type") == "tool_result":
                    inner = block.get("content")
                    text = inner if isinstance(inner, str) else "\n".join(
                        b.get("text", "") for b in (inner or []) if isinstance(b, dict))
                    results[block.get("tool_use_id")] = text.splitlines()
    return calls, results


def key_of(call):
    args = call["args"] if isinstance(call["args"], dict) else {}
    command = args.get("command")
    if call["tool"] == "Tools" and command == "execute":
        params = args.get("params") or {}
        return "Tools execute", params.get("name")
    return f"{call['tool']} {command}" if command else call["tool"], None


def run_dirs(paths):
    for path in map(pathlib.Path, paths):
        if (path / "history.txt").exists():
            yield path
        else:
            yield from sorted(p.parent for p in path.glob("*/history.txt"))


def main():
    out_path, rows = pathlib.Path(sys.argv[1]), []
    for run in run_dirs(sys.argv[2:]):
        parsed = from_forwarded(run / "forwarded.jsonl")
        source = "forwarded" if parsed else "history"
        calls, results = parsed or mine((run / "history.txt").read_text(encoding="utf-8", errors="replace"))
        result = json.loads((run / "result.json").read_text()) if (run / "result.json").exists() else {}
        costs = json.loads((run / "costs.json").read_text()) if (run / "costs.json").exists() else {}
        per, errors, cuts, endpoints, seen, repeats, kinds, receipt = (collections.Counter() for _ in range(8))
        notes = collections.Counter()  # 预先登记 r01 第 2 节几条预测要的：搜索超预算、程序抛错的两种原因
        for cid, call in calls.items():
            key, endpoint = key_of(call)
            per[key] += 1
            if endpoint:
                endpoints[endpoint] += 1
            sig = json.dumps([call["tool"], call["args"]], sort_keys=True, ensure_ascii=False)
            if seen[sig]:
                repeats[key] += 1
            seen[sig] += 1
            body = [l for l in results.get(cid, []) if l]
            first = body[0] if body else ""
            receipt[key] += len("\n".join(body).encode("utf-8"))
            text = "\n".join(body[:20])
            if key == "Tools search" and OVER_BUDGET in text:
                notes["search-over-budget"] += 1
            if "gave a program no value" in text:
                notes["program-no-value"] += 1
            if "Tools is not defined" in text:
                notes["program-tools-undefined"] += 1
            hit = error_kind(body)
            if hit:
                errors[key] += 1
                kinds[f"{key} | {hit}"] += 1
            if any(CUT.search(l) for l in body):
                cuts[key] += 1
        web_contamination = sorted({
            hit.group(0) for call in calls.values()
            for hit in [SOURCE_HOSTS.search(json.dumps(call["args"], ensure_ascii=False))]
            if hit and (call["tool"] in ("Web", "Code") or "fetch" in json.dumps(call["args"]))})
        model = run.parent.name
        rows.append({"run": run.name, "model": model, "source": source, "d0": result.get("d0"), "dN": result.get("dN"),
                     "solved": result.get("dN") == 0, "requests": result.get("requests"),
                     "cost": round(sum(v.get("cost") or 0 for v in costs.values()), 6),
                     "calls": dict(per), "errors": dict(errors), "error_kinds": dict(kinds), "cuts": dict(cuts),
                     "repeats": dict(repeats), "endpoints": dict(endpoints), "web_contamination": web_contamination,
                     "receipt_bytes": dict(receipt), "notes": dict(notes)})
    by_model = collections.defaultdict(lambda: collections.Counter())
    by_tool = collections.defaultdict(lambda: collections.Counter())
    for r in rows:
        m = by_model[r["model"]]
        m["runs"] += 1
        m["solved"] += r["solved"]
        m["cost"] += r["cost"]
        for k, v in r["calls"].items():
            by_tool[k]["calls"] += v
            by_tool[k]["runs_using"] += 1
            m["calls"] += v
        for k, v in r["errors"].items():
            by_tool[k]["errors"] += v
            m["errors"] += v
        for k, v in r["cuts"].items():
            by_tool[k]["cuts"] += v
        for k, v in r["repeats"].items():
            by_tool[k]["repeats"] += v
    by_kind = collections.Counter()
    for r in rows:
        by_kind.update(r["error_kinds"])
    summary = {"runs": rows, "by_kind": dict(by_kind.most_common()), "by_model": {k: dict(v) for k, v in by_model.items()},
               "by_tool": {k: dict(v) for k, v in sorted(by_tool.items(), key=lambda kv: -kv[1]["calls"])}}
    out_path.write_text(json.dumps(summary, ensure_ascii=False, indent=1))
    for model, v in summary["by_model"].items():
        print(f"{model:32s} runs {v['runs']:3d} solved {v['solved']:3d} calls {v.get('calls', 0):4d} "
              f"errors {v.get('errors', 0):3d} cost ${v.get('cost', 0):.3f}")
    print()
    for kind, n in summary["by_kind"].items():
        print(f"{n:4d}  {kind}")
    print()
    for tool, v in summary["by_tool"].items():
        print(f"{tool:28s} calls {v['calls']:4d} runs {v['runs_using']:3d} errors {v.get('errors', 0):3d} cuts {v.get('cuts', 0):3d} repeats {v.get('repeats', 0):3d}")


if __name__ == "__main__":
    main()
