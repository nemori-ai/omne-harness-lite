"""ECom-Bench 的中文电商客服世界（XiaoduoAILab/ECom-Bench，Apache-2.0，钉在 SOURCE 的提交）。

业务系统原样用来源的 MCP 服务（agent/servers/offline/server.py）与它调的 tools 包，不重写：来源用
mcp 1.x 的 FastMCP 挂工具，这里换一个只登记函数的 FastMCP 替身载入 server.py，把它登记的工具函数
（签名、说明、读写库的办法都是原样）交给 host.py 挂成接入点 customer-service。图片识别一个不挂：
它调线上多模态模型，公开仓库里的地址与密钥是空的。

状态是来源的库：envs/story/data 下的八个 JSON 文件，存在 <状态目录>/data/，来源的工具每次调用之后
自己写回。必经点照 τ² 世界的办法从来源的金标准机械推出：来源判分时把金标准动作（ActionTools）作用到
初始库上，与 agent 改过的库比整库哈希；这里把整库拆成记录（订单、物流、商品、优惠、用户、发票、服务预约、
晒单返现，层级取自 tools/utils.py 的取数函数），金标准改动过的每条记录一个必经点，没被改动的一条也不许变。
"""

import ast
import importlib.util
import inspect
import json
import os
import pathlib
import shutil
import sys
import types

SOURCE = {"repo": "https://github.com/XiaoduoAILab/ECom-Bench", "commit": "bc5018daaf45eea12330941bce68cebd293cfa85",
          "license": "Apache-2.0", "terms": "open"}
ROOT = pathlib.Path(os.environ.get("OTU_ECOMBENCH_SRC", "~/.cache/otu/src/ECom-Bench")).expanduser()
SERVER_DIR = ROOT / "agent" / "servers" / "offline"
DATA_DIR = ROOT / "envs" / "story" / "data"
ENDPOINT = ("customer-service", "京东家电店铺的客服后台：用户信息、订单、物流、商品、优惠、售后服务预约、发票、京东E卡与晒单返现。")
NOT_MOUNTED = {"get_image_info_tool"}
# 一条记录在每个文件里有几层键：照 tools/utils.py 的取数函数（get_order 是 平台/店铺/用户/订单，依此类推）。
RECORD_DEPTH = {"orders": 4, "logistics": 4, "products": 3, "discount": 2, "users_info": 1, "invoices": 1,
                "service": 4, "register_cashback": 4}

_LOADED = {}


def tasks():
    """来源的 ALL_TASKS。tasks.py 只从 utils 取五个数据类；utils.py 顶上还 import langchain 与 langgraph，
    这里只执行它那五个类的定义。"""
    if "tasks" not in _LOADED:
        tree = ast.parse((ROOT / "utils.py").read_text(encoding="utf-8"))
        keep = [n for n in tree.body if isinstance(n, ast.ImportFrom) and n.module in ("pydantic", "typing")]
        keep += [n for n in tree.body if isinstance(n, ast.ClassDef)
                 and n.name in ("ProductInfo", "Task", "Search", "Action", "Validation")]
        utils = types.ModuleType("utils")
        exec(compile(ast.Module(body=keep, type_ignores=[]), str(ROOT / "utils.py"), "exec"), utils.__dict__)
        previous = sys.modules.get("utils")
        sys.modules["utils"] = utils
        try:
            namespace = {}
            exec(compile((ROOT / "envs/story/tasks.py").read_text(encoding="utf-8"), str(ROOT / "envs/story/tasks.py"),
                         "exec"), namespace)
        finally:
            if previous is None:
                sys.modules.pop("utils", None)
            else:
                sys.modules["utils"] = previous
        _LOADED["tasks"] = namespace["ALL_TASKS"]
    return _LOADED["tasks"]


def _server():
    """载入来源的 server.py：FastMCP 换成只登记函数的替身，工具函数原样留在模块里。"""
    if "server" not in _LOADED:
        registered = []

        class FastMCP:
            def __init__(self, name):
                self.name = name

            def tool(self):
                def register(fn):
                    registered.append(fn)
                    return fn
                return register

        shim = types.ModuleType("mcp.server.fastmcp")
        shim.FastMCP = FastMCP
        saved = sys.modules.get("mcp.server.fastmcp")
        sys.modules["mcp.server.fastmcp"] = shim
        sys.path.insert(0, str(SERVER_DIR))
        try:
            spec = importlib.util.spec_from_file_location("ecombench_server", SERVER_DIR / "server.py")
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
        finally:
            sys.path.remove(str(SERVER_DIR))
            if saved is None:
                sys.modules.pop("mcp.server.fastmcp", None)
            else:
                sys.modules["mcp.server.fastmcp"] = saved
        _LOADED["server"] = (module, {fn.__name__: fn for fn in registered})
    return _LOADED["server"]


def _task(sample):
    return tasks()[sample["world"]["params"]["task_index"]]


def _load(directory):
    """与来源 env.py 的 _load_data 相同：目录下每个 .json 一个键。"""
    data = {}
    for path in sorted(pathlib.Path(directory).glob("*.json")):
        data[path.stem] = json.loads(path.read_text(encoding="utf-8"))
    return data


def _records(data):
    out = {}
    for name, content in data.items():
        def walk(value, path, depth):
            if depth == 0 or not isinstance(value, dict):
                out["/".join([name, *path])] = value
                return
            for key, child in value.items():
                walk(child, [*path, key], depth - 1)
        walk(content, [], RECORD_DEPTH.get(name, 1))
    return out


def build(sample, state, workspace):
    """初始状态：来源 envs/story/data 的八个文件。工作目录放来源给客服的规则（它的 agent_wiki，填上这题的
    平台、店铺与顾客），写成普通文档，不放会被自动注入的 AGENTS.md。"""
    task = _task(sample)
    (state / "data").mkdir(parents=True, exist_ok=True)
    for path in sorted(DATA_DIR.glob("*.json")):
        shutil.copy(path, state / "data" / path.name)
    workspace.mkdir(parents=True, exist_ok=True)
    wiki = (ROOT / "wikis" / "agent_wiki.md").read_text(encoding="utf-8")
    (workspace / "policy.md").write_text(wiki.format(platform=task.platform, shop_id=task.shop_id, user_id=task.user_id),
                                         encoding="utf-8")


def user_system_prompt(sample):
    """来源的模拟用户系统提示词：envs/story/wiki.md 填上这题的画像与意图（env.py 的 load_system_prompt）。"""
    wiki = (ROOT / "envs" / "story" / "wiki.md").read_text(encoding="utf-8")
    return wiki.format(instruction=_task(sample).instruction)


class _Live:
    def __init__(self, sample, state):
        self.server, self.tools = _server()
        self.server.cache_dir = str(state / "data")
        self.server.data = self.server.get_data(self.server.cache_dir)

    def save(self):
        self.server.set_data(self.server.data)

    def endpoints(self):
        name, purpose = ENDPOINT
        tools = {tool: (fn, inspect.cleandoc(fn.__doc__ or tool)) for tool, fn in self.tools.items()
                 if tool not in NOT_MOUNTED}
        return {name: {"purpose": purpose, "tools": tools}}

    def call(self, tool, args):
        """像 MCP 那样先按签名校验参数（商品列表转成来源的 ProductInfo、枚举值要合法），再调工具函数。"""
        from pydantic import TypeAdapter
        fn = self.tools[tool]
        params = inspect.signature(fn).parameters
        coerced = {key: TypeAdapter(params[key].annotation).validate_python(value) for key, value in args.items()}
        return fn(**coerced)


def open_live(sample, state):
    return _Live(sample, state)


def oracle_steps(task):
    """金标准路径：来源要求的查询（searches，已是 MCP 工具名）在前，再按序做金标准动作（actions，来源用
    ActionTools 的函数名，MCP 工具名是它加 _tool）。来源没给两者之间的次序。"""
    def plain(value):
        if hasattr(value, "model_dump"):
            return value.model_dump()
        if isinstance(value, list):
            return [plain(v) for v in value]
        if isinstance(value, dict):
            return {k: plain(v) for k, v in value.items()}
        return value
    steps = [{"tool": s.name, "args": plain(s.arguments or {})} for s in task.metadata.searches]
    steps += [{"tool": f"{a.name}_tool", "args": plain(a.arguments or {})} for a in task.metadata.actions]
    return steps


def milestones(sample, initial_state):
    """必经点：照来源 calculate_actions_reward 把金标准动作经 ActionTools 作用到初始库上，改动过的每条记录一个，
    做到了的判据是与金标准终态相同。代价照 τ² 世界：作用到它的动作数，加上它前面那段查询。"""
    _server()
    from tools import ActionTools  # server.py 载入时已把来源的 tools 包放进 sys.modules
    task = _task(sample)
    data = _load(initial_state / "data")
    action_tools = ActionTools()
    # 来源的工具就地改库：每一步之后取一份深拷贝，否则前面的快照会跟着变。
    snapshots = [_records(json.loads(json.dumps(data, ensure_ascii=False)))]
    for action in task.metadata.actions:
        if action.name in action_tools.get_available_functions():
            data, _ = action_tools.call_function(action.name, data=data, **(action.arguments or {}))
        snapshots.append(_records(json.loads(json.dumps(data, ensure_ascii=False))))
    first, last = snapshots[0], snapshots[-1]
    points, since_last_write = {}, len(task.metadata.searches)
    for index in range(1, len(snapshots)):
        since_last_write += 1
        before, after = snapshots[index - 1], snapshots[index]
        changed = [key for key in set(after) | set(before) if after.get(key) != before.get(key)]
        for key in changed:
            points.setdefault(key, {"id": key, "cost": 0})["cost"] += since_last_write
        if changed:
            since_last_write = 0
    touched = set(points)
    return [{**p, "expect": last.get(k)} for k, p in points.items() if last.get(k) != first.get(k)], touched, first


def checks(sample, state, workspace, initial_state):
    points, touched, first = milestones(sample, initial_state)
    now = _records(_load(state / "data"))
    earnable = [{"id": p["id"], "cost": p["cost"], "ok": now.get(p["id"]) == p["expect"]} for p in points]
    stray = sorted(k for k in set(first) | set(now) if k not in touched and first.get(k) != now.get(k))
    return {"earnable": earnable, "breakable": [{"id": "untouched-records", "ok": not stray, "detail": stray[:5]}]}


def replay(sample, state, workspace, k):
    """前 k 步金标准经来源的 MCP 工具函数直接作用到状态上，不经模型。被业务拒绝或校验不过的一步照 τ² 当作没改状态。"""
    live = _Live(sample, state)
    for step in sample["oracle"]["steps"][:k]:
        try:
            live.call(step["tool"], step["args"])
        except Exception:
            live.server.data = live.server.get_data(live.server.cache_dir)
    live.save()


if __name__ == "__main__" and sys.argv[1:] == ["selfcheck"]:
    # README 的自检：来源公开的任务数、有金标准动作的任务数、挂出的工具数。
    print(json.dumps({"tasks": len(tasks()), "with_actions": sum(1 for t in tasks() if t.metadata.actions),
                      "tools": len(_Live.endpoints(types.SimpleNamespace(tools=_server()[1]))[ENDPOINT[0]]["tools"])}))
