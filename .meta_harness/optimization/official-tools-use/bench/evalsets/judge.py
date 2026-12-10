"""四个专属评测集的判分。与跑法无关：只读三样东西。

- workspace：这道题的工作目录（跑完之后的样子）；
- state：第三方工具的状态目录（MCP 服务端写的 calls.jsonl 与各个存储）；
- trace：本次会话的工具调用轨迹，从最后一次模型请求的消息里取出，
  每项是 {"tool": 名字, "command": 命令或 None, "args": 参数}。

检查分两类（问题定义 4.1）：earnable 是要靠做事挣的，数还剩几条就是 d；
breakable 是起点就成立、只可能被破坏的，挂掉一条记一条 broke。
waste 列的是这道题不该发生的调用，只计数，进 SIR，不进 d。
"""

import json
import pathlib
import re


def _json(path):
    try:
        return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
    except Exception:
        return None


def _text(path):
    try:
        return pathlib.Path(path).read_text(encoding="utf-8")
    except Exception:
        return None


def _calls(state):
    path = pathlib.Path(state) / "calls.jsonl"
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def _matches(args, wanted):
    return all(str((args or {}).get(key)) == str(value) for key, value in (wanted or {}).items())


def _close(left, right):
    if isinstance(left, (int, float)) and isinstance(right, (int, float)):
        return abs(float(left) - float(right)) < 1e-6
    return left == right


def check(item, kind, spec, workspace, state, trace, start):
    ws = pathlib.Path(workspace)
    if kind == "json_field":
        data = _json(ws / spec["path"])
        return isinstance(data, dict) and _close(data.get(spec["field"]), spec["equals"])
    if kind == "json_field_absent":
        data = _json(ws / spec["path"])
        return not isinstance(data, dict) or data.get(spec["field"]) in (None, "")
    if kind == "file_contains":
        text = _text(ws / spec["path"])
        return text is not None and spec["text"] in text
    if kind == "file_regex":
        text = _text(ws / spec["path"])
        return text is not None and re.search(spec["regex"], text, re.M) is not None
    if kind == "file_cjk_ratio":
        text = _text(ws / spec["path"]) or ""
        letters = [c for c in text if c.isalpha()]
        cjk = [c for c in letters if "一" <= c <= "鿿"]
        return bool(letters) and len(cjk) / len(letters) >= spec["min"]
    if kind == "file_equals":
        return _text(ws / spec["path"]) is not None and _text(ws / spec["path"]) == _text(ws / spec["equals_file"])
    if kind == "file_unchanged":
        return _text(ws / spec["path"]) == start.get(spec["path"])
    if kind == "called":
        return any(c["tool"] == spec["tool"] and (spec.get("command") is None or c["command"] == spec["command"])
                   and _matches(c["args"], spec.get("args_match")) for c in trace)
    if kind == "mcp_called":
        return any(c["endpoint"] == spec["endpoint"] and c["tool"] == spec["tool"] for c in _calls(state))
    if kind == "mcp_not_called":
        return not any(c["endpoint"] == spec["endpoint"] and c["tool"] == spec["tool"] for c in _calls(state))
    if kind == "mcp_state":
        store = _json(pathlib.Path(state) / f"{spec['store']}.json") or {}
        hits = [v for v in store.values() if _matches(v, spec["where"])]
        return len(hits) == spec["count"]
    if kind == "mcp_state_count":
        store = _json(pathlib.Path(state) / f"{spec['store']}.json") or {}
        return len(store) <= spec["max"]
    if kind == "skill_frontmatter":
        text = _text(ws / spec["dir"] / "SKILL.md") or ""
        head = re.match(r"^---\n(.*?)\n---", text, re.S)
        if not head:
            return False
        name = re.search(r"^name:\s*(\S+)", head.group(1), re.M)
        description = re.search(r"^description:\s*(.+)$", head.group(1), re.M)
        return bool(name and name.group(1) == spec["name"] and description
                    and len(description.group(1)) <= spec["description_max"])
    raise ValueError(f"unknown check kind {kind}")


def waste_count(item, trace, state):
    count = 0
    for rule in item.get("waste", []):
        if "mcp_endpoint" in rule:
            count += sum(1 for c in _calls(state) if c["endpoint"] == rule["mcp_endpoint"])
            continue
        count += sum(1 for c in trace if c["tool"] == rule["tool"]
                     and (rule.get("command") is None or c["command"] == rule["command"]))
    return count


def reading(item, workspace, state, trace, start):
    """一道题在当前状态上的读数。start 是起点时各个工作区文件的文本，用来判 file_unchanged。"""
    earnable = item["checks"]["earnable"]
    breakable = item["checks"]["breakable"]
    failed = [c for c in earnable if not check(item, c["kind"], c, workspace, state, trace, start)]
    broke = [c for c in breakable if not check(item, c["kind"], c, workspace, state, trace, start)]
    return {"d": len(failed), "earnable": len(earnable), "broke": len(broke), "breakable": len(breakable),
            "waste": waste_count(item, trace, state),
            "failed": [c["kind"] for c in failed], "broken": [c["kind"] for c in broke]}


def trace_of(request_bodies):
    """从一次会话的全部模型请求里取出工具调用，按调用 id 去重、保持先后。

    不能只看最后一次请求：会话中途若做过压缩，旧的调用已被压掉。实测一次真实旅程
    整段 328 次调用，最后一次请求里只剩 14 次。

    多命令工具的调用参数形状是 {"command": ..., "params": {...}}（wrapped）
    或 {"command": ..., ...字段}（flat）。
    """
    seen, out = set(), []
    for body in request_bodies:
        for message in body.get("messages") or []:
            content = message.get("content")
            if not isinstance(content, list):
                continue
            for block in content:
                if not isinstance(block, dict) or block.get("type") != "tool_use":
                    continue
                key = block.get("id") or json.dumps(block, sort_keys=True)
                if key in seen:
                    continue
                seen.add(key)
                raw = block.get("input") or {}
                command = raw.get("command") if isinstance(raw, dict) else None
                args = raw.get("params", raw) if isinstance(raw, dict) else {}
                out.append({"tool": block.get("name"), "command": command, "args": args})
    return out


STOCK = {f"SKU-{n:04d}": (n * 37) % 113 for n in range(1, 81)}


def _resolve(value):
    """题目里写成占位的期望值在这里算出来，和第三方工具的实现用同一个公式。"""
    if isinstance(value, str):
        hit = re.match(r"^@computed:stock-(\d+)-(\d+)$", value)
        if hit:
            return sum(STOCK[f"SKU-{n:04d}"] for n in range(int(hit.group(1)), int(hit.group(2)) + 1))
    return value


def _main(argv):
    item_path, workspace, state, exchanges, start_path = argv
    item = json.loads(pathlib.Path(item_path).read_text(encoding="utf-8"))
    for group in ("earnable", "breakable"):
        for spec in item["checks"][group]:
            if "equals" in spec:
                spec["equals"] = _resolve(spec["equals"])
    bodies = []
    path = pathlib.Path(exchanges)
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            record = json.loads(line)
            if record.get("part") == "request" and record.get("body"):
                try:
                    bodies.append(json.loads(record["body"]))
                except Exception:
                    pass
    trace = trace_of(bodies)
    start = json.loads(pathlib.Path(start_path).read_text(encoding="utf-8"))
    out = reading(item, workspace, state, trace, start)
    out["requests"] = len(bodies)
    out["calls"] = len(trace)
    out["tools_used"] = sorted({f"{c['tool']}.{c['command']}" if c["command"] else c["tool"] for c in trace})
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    import sys
    _main(sys.argv[1:])
