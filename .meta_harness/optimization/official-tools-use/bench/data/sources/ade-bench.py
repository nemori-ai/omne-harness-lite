"""ADE-bench：把 ade-bench 的题转成本课题的样本，只做格式转换，交代原文不改。

只取 status 为 ready、有 DuckDB + dbt 变体的题；来源每个提示变体是一次单独的试验，这里每个变体一条样本，
同一道题的变体同组（编号照来源的 `<题>.<变体>` 写法，base 变体不带后缀）。
setup.sh 在后台起常驻进程的题去掉：它们靠 agent 工作期间一直跑着的进程改数据，本课题的世界只留状态文件。
family 是 dbt 项目：同一个 DuckDB 库与项目被几道题共用（或被 Spider 2.0-DBT 也用着，ADE-bench 的项目由它而来）时记
`dbt-project/<库名>`，两个来源同名同记，切片时一起走；只有一道题用的记成与 group 相同。
子领域按来源的 tags 与描述机械分：data-hygiene、data-quality → data-quality；debugging 或描述以 Fix 开头
→ pipeline-fix；analysis，或描述提到 metric、mrr、revenue → metrics；其余 → data-modeling。
"""

import os
import pathlib
import re

import yaml

COMMIT = "c305600ebf17e7e7c4550bd401b6ddb530beb7c8"
SRC = pathlib.Path(os.environ.get("OTU_ADE_SRC", pathlib.Path.home() / ".cache/otu/src/ade-bench"))
# 两个钉住的来源都带的 DuckDB 库（Spider 2.0-DBT examples/ 与 ADE-bench 发行库的交集，2026-12-10 算的）
CROSS_SOURCE = {"activity", "airbnb", "analytics_engineering", "asana", "f1", "intercom", "quickbooks", "workday"}
BACKGROUND = re.compile(r"\bnohup\b|\bdisown\b|&\s*$", re.M)


def subdomain(task):
    tags, desc = set(task.get("tags") or []), (task.get("description") or "").strip()
    if tags & {"data-hygiene", "data-quality"}:
        return "data-quality"
    if "debugging" in tags or desc.lower().startswith("fix"):
        return "pipeline-fix"
    if "analysis" in tags or re.search(r"\b(metrics?|mrr|revenue)\b", desc, re.I):
        return "metrics"
    return "data-modeling"


def candidates():
    out, dropped = [], {}

    def drop(reason, n=1):
        dropped[reason] = dropped.get(reason, 0) + n

    for task_dir in sorted((SRC / "tasks").iterdir()):
        if task_dir.name.startswith(".") or not (task_dir / "task.yaml").exists():
            continue
        task = yaml.safe_load((task_dir / "task.yaml").read_text(encoding="utf-8"))
        prompts = task.get("prompts") or []
        if task.get("status") != "ready":
            drop(f"status-{task.get('status')}", len(prompts))
            continue
        variants = [v for v in task.get("variants") or [] if v.get("db_type") == "duckdb" and v.get("project_type") == "dbt"]
        if not variants:
            drop("snowflake-only", len(prompts))
            continue
        if variants[0].get("migration_directory"):
            drop("duckdb-variant-with-migration", len(prompts))
            continue
        setup = task_dir / "setup.sh"
        if setup.exists() and BACKGROUND.search(setup.read_text(encoding="utf-8")):
            drop("background-process", len(prompts))
            continue
        if not (task_dir / "solution.sh").exists():
            drop("no-solution-sh", len(prompts))
            continue
        for prompt in prompts:
            key = prompt["key"]
            row = task["task_id"] if key == "base" else f"{task['task_id']}.{key}"
            out.append({
                "id": f"ade-bench/{row}",
                "group": f"ade-bench/{task['task_id']}",
                "domain": "data-analysis",
                "subdomain": subdomain(task),
                "language": "en",
                "source": {"name": "ade-bench", "dataset": "dbt-labs/ade-bench", "version": COMMIT,
                           "license": "Apache-2.0", "terms": "open", "real_people": False, "row": row},
                "world": {"name": "ade-bench", "params": {"task_id": task["task_id"], "prompt_key": key,
                                                         "db": variants[0]["db_name"]}},
                "request": {"text": prompt["prompt"], "provenance": "source"},
                "user_scenario": None,
                "oracle": {"kind": "solution", "steps": [{"script": "solution.sh"}]},
                "construction": None,
            })
    uses = {}
    for sample in out:
        uses.setdefault(sample["world"]["params"]["db"], set()).add(sample["group"])
    for sample in out:
        db = sample["world"]["params"]["db"]
        shared = len(uses[db]) > 1 or db in CROSS_SOURCE
        sample["family"] = f"dbt-project/{db}" if shared else sample["group"]
    order = ["id", "group", "family"]
    return [{**{k: s[k] for k in order}, **{k: v for k, v in s.items() if k not in order}} for s in out], dropped
