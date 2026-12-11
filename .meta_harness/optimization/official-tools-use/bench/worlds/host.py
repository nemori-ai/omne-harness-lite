"""把一个任务世界的业务系统挂成 MCP 接入点，供 harness 经 Tools 发现与调用。

用法：python -I host.py <世界> <样本.json> <状态目录> <写出接入点的.json>

世界是 bench/worlds/<世界>/world.py，照 README 的约定给出 endpoints()。每个接入点一个端口、
路径 /mcp/<接入点>；每次调用记进 <状态目录>/calls.jsonl，调用之后由世界把状态写回状态目录，
判分只读状态目录，不问这个进程。写出的 json 与 distractors/mcp-peer.mjs 同形，run.mjs 照同一办法挂。

故障注入（覆盖规格 6 节的对抗、10 节的 V6）：样本可带 faults，每条点名 {endpoint?, tool, nth, kind, ...}，
在这个接入点上这个工具的第 nth 次调用注入：
- unavailable（503）、rate_limit（429）、timeout（504，先等 seconds 秒）：不执行业务函数，世界状态不变，
  原样再调一次就成；
- oversize：照常执行，答复外面包一层大约 bytes 字节的诊断日志，测 agent 能不能从大结果里取到真数据。
每次注入都记进 calls.jsonl 的 injected。判分只看状态，注入不动判分。
"""

import functools
import importlib.util
import inspect
import json
import pathlib
import socket
import sys
import threading
import time

import anyio
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

HERE = pathlib.Path(__file__).resolve().parent


def load_world(name):
    spec = importlib.util.spec_from_file_location(f"world_{name}", HERE / name / "world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _plain(value):
    """业务系统回的是 pydantic 对象：照 JSON 交出去，不交它的 repr。"""
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    return str(value)


FAILURES = {
    "unavailable": "503 Service Unavailable: the service is temporarily unavailable. Try again.",
    "rate_limit": "429 Too Many Requests: the rate limit is reached. Retry after 2 seconds.",
    "timeout": "504 Gateway Timeout: the service did not answer in time. Try again.",
}


def _fault(faults, counts, endpoint, name):
    """这一次调用要不要注入：计数并找点名的那一条。计数在锁里做，并发的调用各得各的次序。"""
    counts[(endpoint, name)] = n = counts.get((endpoint, name), 0) + 1
    for rule in faults:
        if rule["tool"] == name and rule.get("endpoint", endpoint) == endpoint and rule["nth"] == n:
            if rule["kind"] not in FAILURES and rule["kind"] != "oversize":
                raise ValueError(f"unknown fault kind {rule['kind']!r}")
            return rule
    return None


def _oversize(body, size):
    """确定的大答复：真结果放在中间，前后是诊断日志行。"""
    line = "debug: upstream trace span={i:06d} status=ok cache=miss latency_ms=12\n"
    filler = "".join(line.format(i=i) for i in range(max(1, size // (2 * len(line)))))
    return json.dumps({"trace_before": filler, "result": json.loads(body) if body[:1] in "[{" else body,
                       "trace_after": filler}, ensure_ascii=False)


def recorded(endpoint, name, fn, state, lock, after_call, faults=(), counts=None):
    """包一层：记调用、串行执行、调用之后写回状态；照样本的 faults 注入故障。签名照原函数，MCP 从它推 schema。"""
    counts = {} if counts is None else counts

    def log(entry):
        with (state / "calls.jsonl").open("a", encoding="utf-8") as handle:
            handle.write(json.dumps({"endpoint": endpoint, "tool": name, "at": time.time(), **entry},
                                    ensure_ascii=False, default=_plain) + "\n")

    @functools.wraps(fn)
    def call(*args, **kwargs):
        with lock:
            rule = _fault(faults, counts, endpoint, name)
        if rule is not None and rule["kind"] in FAILURES:
            if rule["kind"] == "timeout":
                time.sleep(float(rule.get("seconds", 30)))
            with lock:
                log({"args": kwargs, "error": FAILURES[rule["kind"]], "injected": rule["kind"]})
            raise ToolError(FAILURES[rule["kind"]])
        with lock:
            try:
                result, error = fn(*args, **kwargs), None
            except Exception as exc:  # 业务系统的拒绝照实回给 agent，不吞掉
                result, error = None, f"{type(exc).__name__}: {exc}"
            after_call()
            log({"args": kwargs, "error": error, **({"injected": "oversize"} if rule else {})})
        if error is not None:
            raise ToolError(error)  # SDK 只把 ToolError 的原文交给调用方，别的异常一律换成「Error executing tool」
        body = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, default=_plain)
        return _oversize(body, int(rule.get("bytes", 200_000))) if rule else body

    call.__signature__ = inspect.signature(fn).replace(return_annotation=str)
    return call


def main():
    world_name, sample_path, state_dir, out_path = sys.argv[1:5]
    world = load_world(world_name)
    sample = json.loads(pathlib.Path(sample_path).read_text(encoding="utf-8"))
    state = pathlib.Path(state_dir)
    state.mkdir(parents=True, exist_ok=True)
    live = world.open_live(sample, state)
    lock = threading.Lock()
    faults, counts = sample.get("faults") or [], {}
    servers, endpoints = [], {}
    for endpoint, spec in live.endpoints().items():
        app = MCPServer(endpoint, instructions=spec.get("instructions"))
        for name, (fn, description) in spec["tools"].items():
            app.add_tool(recorded(endpoint, name, fn, state, lock, live.save, faults, counts), name=name,
                         description=description,
                         structured_output=False)
        port = free_port()
        servers.append((app, port, endpoint))
        endpoints[endpoint] = {"target": f"http://127.0.0.1:{port}/mcp/{endpoint}", "tier": "target",
                               "purpose": spec["purpose"]}

    async def serve_all():
        async with anyio.create_task_group() as group:
            for app, port, endpoint in servers:
                group.start_soon(functools.partial(app.run_streamable_http_async, port=port,
                                                   streamable_http_path=f"/mcp/{endpoint}"))
            await anyio.sleep(1.0)
            # 先写临时文件再改名：读的一方看到这个文件时它已经写完。
            part = pathlib.Path(f"{out_path}.part")
            part.write_text(json.dumps({"endpoints": endpoints, "pid": __import__("os").getpid()}), encoding="utf-8")
            part.replace(out_path)

    anyio.run(serve_all)


if __name__ == "__main__":
    main()
