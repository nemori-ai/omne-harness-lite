"""AppWorld 引擎进程：在 AppWorld 自己的 venv 里跑，经管道一行一个 JSON 收发。

为什么单独一个进程：AppWorld 钉 pydantic 1，MCP SDK 2.3.0 要 pydantic 2，装不进一个 venv；
AppWorld 还用 freezegun 把钟冻在题目的时刻，连 monotonic 与 perf_counter 一起冻，放进 MCP 宿主的
事件循环会让异步超时全部失灵。所以宿主只经管道问这个进程，钟只在这里冻。

业务逻辑一行不写：每次业务调用都走 AppWorld 自己的 Requester（同进程 FastAPI TestClient），
判分走 AppWorld 自己的 evaluate_task，状态的读写走 AppWorld 自己的 _load_state 与 _save_state
（「changes」格式：相对 base_dbs 的 SQL 语句，一个 app 一个 jsonl）。

一道题只起一个 AppWorld：每起一个都新建一个 IPython 壳，实测每次约 0.3 秒、漏约 1 MB。换状态时只把
这道题的输出库换成 dbs 目录里的那份（AppWorld.load_state 做的同一件事：清掉输出库的缓存再
_load_state），再按同一个种子播一次随机数，与新起的世界相同。换题时关掉旧世界、清空库缓存。

用法：python -I engine.py <AppWorld 根目录>；之后每行一个 {"op", "args"}，每行回一个 {"ok", ...}。
"""

import json
import os
import shutil
import sys
import traceback


def main():
    root = sys.argv[1]
    os.environ["APPWORLD_ROOT"] = root
    reply = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
    os.dup2(2, 1)  # AppWorld 自己的 print 不许混进协议
    sys.stdout = sys.stderr

    from appworld import AppWorld, evaluator
    from appworld.apps import APP_TO_DESCRIPTION
    from appworld.apps.api_lib import set_local_random_seed
    from appworld.apps.model_lib import CachedDBHandler
    from appworld.collections.models import ModelCollection, ModelCollectionPair

    experiment = f"otu-engine-{os.getpid()}"
    outputs = os.path.join(root, "experiments", "outputs", experiment)
    held = {}  # task_id, world, dbs（实时会话写回的目录）

    def drop():
        world = held.pop("world", None)
        held.clear()
        if world is not None:
            world.close()
        CachedDBHandler.reset()

    def world_for(task_id):
        if held.get("task_id") != task_id:
            drop()
            held.update(task_id=task_id, world=AppWorld(task_id, experiment_name=experiment,
                                                        max_interactions=10**9,
                                                        max_api_calls_per_interaction=10**9))
        return held["world"]

    def load(task_id, dbs):
        world = world_for(task_id)
        CachedDBHandler.reset(key_substring=world.output_db_home_path_in_memory + "/")
        world._load_state(dbs)
        set_local_random_seed(world.random_seed)
        world.requester.reset_requests()
        return world

    def save_to(world, dbs):
        staging = dbs + ".tmp"
        shutil.rmtree(staging, ignore_errors=True)
        world._save_state(staging)
        shutil.rmtree(dbs, ignore_errors=True)
        os.replace(staging, dbs)

    def call(world, step):
        world.requester.reset_request_count()
        app = step["endpoint"].replace("-", "_")  # 接入点名里不许有下划线，AppWorld 的应用名里有
        return world.requester.request(app, step["tool"], **step["args"])

    def reading(world, traces=True):
        """当前状态上 AppWorld 自己的判分：每条测试过没过，以及相对题目起点改了哪些模型。"""
        world._save_state(world.output_db_home_path_on_disk)
        tracker = evaluator.evaluate_task(task_id=world.task_id, experiment_name=experiment,
                                          suppress_errors=True, save_report=False)
        passed = [p["requirement"] for p in tracker.passes]
        failed = {f["requirement"]: f["trace"][-600:] if traces else "" for f in tracker.failures}
        end = ModelCollection.load(to_db_home_path=world.output_db_home_path_in_memory,
                                   from_db_home_path=world.output_db_home_path_on_disk,
                                   load_apps=world.task.allowed_apps)
        pair = ModelCollectionPair(start_db_home_path=world.task.model_collection.from_db_home_path,
                                   start_model_collection=world.task.model_collection,
                                   end_db_home_path=world.output_db_home_path_in_memory,
                                   end_model_collection=end)
        return {"passed": passed, "failed": failed, "changed": sorted(pair.changed_model_names())}

    def op_build(task_id, dbs, steps):
        """初始状态写进 dbs，再从它出发逐步回放金标准、每步之后读一次判分（必经点的代价由此推出）。"""
        drop()
        save_to(world_for(task_id), dbs)
        world = load(task_id, dbs)
        trace, errors = [reading(world, traces=False)], []
        for index, step in enumerate(steps):
            try:
                call(world, step)
            except Exception as exc:
                errors.append({"step": index, "error": str(exc)[:300]})
            trace.append(reading(world, traces=False))
        task = world.task
        return {"trace": trace, "errors": errors, "apps": dict(APP_TO_DESCRIPTION),
                "task": {"instruction": task.instruction, "supervisor": dict(task.supervisor),
                         "datetime": str(task.datetime)}}

    def op_open(task_id, dbs):
        load(task_id, dbs)
        held["dbs"] = dbs
        return None

    def op_call(endpoint, tool, args):
        return call(held["world"], {"endpoint": endpoint, "tool": tool, "args": args})

    def op_save():
        save_to(held["world"], held["dbs"])
        return None

    def op_replay(task_id, dbs, steps):
        world = load(task_id, dbs)
        for step in steps:
            try:
                call(world, step)
            except Exception:
                pass  # 照 τ² 的回放：被业务系统拒绝的动作当作没改状态
        save_to(world, dbs)
        return None

    def op_checks(task_id, dbs):
        return reading(load(task_id, dbs))

    ops = {"build": op_build, "open": op_open, "call": op_call, "save": op_save,
           "replay": op_replay, "checks": op_checks}
    reply.write(json.dumps({"ok": True, "ready": True}) + "\n")
    try:
        for line in sys.stdin:
            if not line.strip():
                continue
            request = json.loads(line)
            try:
                out = {"ok": True, "result": ops[request["op"]](**request.get("args", {}))}
            except Exception as exc:
                out = {"ok": False, "error": f"{exc}", "trace": traceback.format_exc()[-3000:]}
            reply.write(json.dumps(out, ensure_ascii=False, default=str) + "\n")
    finally:
        try:
            drop()
        finally:
            shutil.rmtree(outputs, ignore_errors=True)


if __name__ == "__main__":
    main()
