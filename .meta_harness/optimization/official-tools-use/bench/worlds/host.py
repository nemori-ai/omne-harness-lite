"""把一个任务世界的业务系统挂成 MCP 接入点，供 harness 经 Tools 发现与调用。

用法：python -I host.py <世界> <样本.json> <状态目录> <写出接入点的.json>

世界是 bench/worlds/<世界>/world.py，照 README 的约定给出 endpoints()。每个接入点一个端口、
路径 /mcp/<接入点>；每次调用记进 <状态目录>/calls.jsonl，调用之后由世界把状态写回状态目录，
判分只读状态目录，不问这个进程。写出的 json 与 distractors/mcp-peer.mjs 同形，run.mjs 照同一办法挂。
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


def recorded(endpoint, name, fn, state, lock, after_call):
    """包一层：记调用、串行执行、调用之后写回状态。签名照原函数，MCP 从它推 schema。"""

    @functools.wraps(fn)
    def call(*args, **kwargs):
        with lock:
            try:
                result, error = fn(*args, **kwargs), None
            except Exception as exc:  # 业务系统的拒绝照实回给 agent，不吞掉
                result, error = None, f"{type(exc).__name__}: {exc}"
            after_call()
            with (state / "calls.jsonl").open("a", encoding="utf-8") as log:
                log.write(json.dumps({"endpoint": endpoint, "tool": name, "args": kwargs, "error": error,
                                      "at": time.time()}, ensure_ascii=False, default=_plain) + "\n")
        if error is not None:
            raise ToolError(error)  # SDK 只把 ToolError 的原文交给调用方，别的异常一律换成「Error executing tool」
        return result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, default=_plain)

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
    servers, endpoints = [], {}
    for endpoint, spec in live.endpoints().items():
        app = MCPServer(endpoint, instructions=spec.get("instructions"))
        for name, (fn, description) in spec["tools"].items():
            app.add_tool(recorded(endpoint, name, fn, state, lock, live.save), name=name, description=description,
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
