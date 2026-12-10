"""ECom-Bench（中文电商客服）：把来源公开的 53 条任务转成本课题的样本，只做格式转换。

来源的交代是写给模拟用户的画像与意图（第二人称），照 τ² 的做法：request 留空待构造，原文放进
user_scenario 给模拟用户续答；来源要求客服说出的字句（outputs）放进 communicate。
"""

import importlib.util
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("world_ecombench", HERE.parent.parent / "worlds" / "ecombench" / "world.py")
world = importlib.util.module_from_spec(spec)
spec.loader.exec_module(world)


def candidates():
    out, dropped = [], {"no-write-action": 0}
    for index, task in enumerate(world.tasks()):
        if not task.metadata.actions:
            dropped["no-write-action"] += 1
            continue
        out.append({
            "id": f"ecombench/{index}",
            "group": f"ecombench/{index}",
            "family": f"ecombench/{task.user_id}",
            "domain": "ecommerce",
            "subdomain": "customer-service",
            "language": "zh",
            "source": {"name": "ecombench", "dataset": "XiaoduoAILab/ECom-Bench envs/story", "version": world.SOURCE["commit"],
                       "license": "Apache-2.0", "terms": "open", "real_people": False, "row": str(index)},
            "world": {"name": "ecombench", "params": {"task_index": index}},
            "request": None,
            "user_scenario": {"instruction": task.instruction, "user_id": task.user_id, "shop_id": task.shop_id,
                              "platform": task.platform},
            "oracle": {"kind": "actions", "steps": world.oracle_steps(task)},
            "construction": None,
            "communicate": list(task.metadata.outputs),
        })
    return out, dropped
