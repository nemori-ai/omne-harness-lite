"""WorkBench：把它的 690 道题转成本课题的样本，只做格式转换。

交代原文照搬（来源是用户对 agent 说的第一句话）。金标准是它 tasks_and_outcomes 里的动作串，逐条拆成
接入点、工具与参数，原串留在 source_action 里供世界照来源的解析器回放。读当前（v2，含 2026 年的金标准
更正）那一版，不读 v1。
"""

import ast
import hashlib
import pathlib

import pandas as pd

COMMIT = "49c7dfd00c03d384ec59ea57374f50b766aa5613"
FILES = ("email", "calendar", "analytics", "project_management", "customer_relationship_manager", "multi_domain")
ENDPOINT = {"email": "email", "calendar": "calendar", "analytics": "analytics", "project_management": "projects",
            "customer_relationship_manager": "customers", "company_directory": "directory"}
SUBDOMAIN = {"email": "email", "calendar": "calendar", "analytics": "analytics",
             "project_management": "project-management", "customer_relationship_manager": "crm"}


def _repo():
    import src.tools.state
    return pathlib.Path(src.tools.state.__file__).resolve().parents[2]


def _step(action):
    call = ast.parse(action, mode="eval").body
    parts, node = [], call.func
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    parts.append(node.id)
    prefix, name = list(reversed(parts))[:2]
    args = {kw.arg: str(ast.literal_eval(kw.value)) for kw in call.keywords}
    return {"endpoint": ENDPOINT[prefix], "tool": name, "args": args, "source_action": action}


def candidates():
    out, dropped = [], {"no-write-action": 0}
    root = _repo() / "data/processed/tasks_and_outcomes"
    for stem in FILES:
        tasks = pd.read_csv(root / f"{stem}_tasks_and_outcomes.csv", dtype=str)
        for index, row in tasks.iterrows():
            actions = ast.literal_eval(row["outcome"])
            if not actions:
                dropped["no-write-action"] += 1  # 来源里正确做法是什么也不改：没有状态目标
                continue
            steps = [_step(a) for a in actions]
            task_id = f"{stem}-{index:03d}"  # 来源 export_item_level_results.py 的 task_id 写法
            first = actions[0].split(".")[0]
            template = hashlib.sha1(row["base_template"].encode("utf-8")).hexdigest()[:10]
            out.append({
                "id": f"workbench/{task_id}",
                "group": f"workbench/{task_id}",
                "family": f"workbench/{stem}/{template}",
                "domain": "office",
                "subdomain": SUBDOMAIN[first],
                "language": "en",
                "source": {"name": "workbench", "dataset": "olly-styles/WorkBench", "version": COMMIT,
                           "license": "MIT", "terms": "open", "real_people": False, "row": task_id},
                "world": {"name": "workbench", "params": {"task_id": task_id,
                                                          "domains": ast.literal_eval(row["domains"]),
                                                          "base_template": row["base_template"]}},
                "request": {"text": row["task"], "provenance": "source"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": steps},
                "construction": None,
            })
    return out, dropped
