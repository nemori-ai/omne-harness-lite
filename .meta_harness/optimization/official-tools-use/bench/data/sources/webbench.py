"""Web-Bench（bytedance/web-bench）：把项目里的题转成本课题的样本，只做格式转换。

来源只有两份参考状态：`src-init` 与 `src`（20 道题全做完）。所以每个项目出两条：
- `init`（项目有 init 题时）：空目录起步，参考解是 `src-init`；
- `task-1`：`src-init` 起步，参考解是 `src`。
task-2 以后来源没给起点（前一题做完的状态），不出样本，记进计数。
题面照来源原文；参考解整份写进 oracle 的一步（文件全文与要删的文件）。
"""

import json
import os
import pathlib

import yaml

COMMIT = "7b31ca2b786eef120dd49ce63dd03d0c0006046d"
ROOT = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu")) / "src/web-bench/projects"
# 这三个项目的 init 脚本在每次评测时到 npm 网上装依赖：判分要联网、版本不定，不收。
NETWORK_INIT = {"parcel", "vite", "webpack"}


def _tasks(project):
    if (project / "tasks.jsonl").exists():
        return [json.loads(line) for line in (project / "tasks.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
    return yaml.safe_load((project / "tasks.yml").read_text(encoding="utf-8"))


def _tree(root):
    return {p.relative_to(root).as_posix(): p.read_text(encoding="utf-8") for p in sorted(root.rglob("*")) if p.is_file()}


def _sample(project, task, start, target):
    after = _tree(target)
    return {
        "id": f"webbench/{project.name}/{task['id']}",
        "group": f"webbench/{project.name}/{task['id']}",
        "family": f"webbench/{project.name}",
        "domain": "coding",
        "subdomain": "frontend",
        "language": "en",
        "source": {"name": "web-bench", "dataset": "bytedance/web-bench", "version": COMMIT, "license": "Apache-2.0",
                   "terms": "open", "real_people": False, "row": f"projects/{project.name}/{task['id']}"},
        "world": {"name": "webbench", "params": {"project": project.name, "task": task["id"]}},
        "request": {"text": task["description"].strip(), "provenance": "source"},
        "user_scenario": None,
        "oracle": {"kind": "solution", "from": f"projects/{project.name}/{target.name}",
                   "steps": [{"files": after, "delete": sorted(set(start) - set(after))}]},
        "construction": None,
    }


def candidates():
    out = []
    dropped = {"project-not-stable": 0, "init-installs-from-network": 0, "no-reference-start-for-task": 0}
    for project in sorted(p for p in ROOT.iterdir() if (p / "package.json").exists()):
        tasks = _tasks(project)
        numbered = [t for t in tasks if t["id"] != "init"]
        if not json.loads((project / "package.json").read_text(encoding="utf-8")).get("eval", {}).get("stable"):
            dropped["project-not-stable"] += len(tasks)
            continue
        if project.name in NETWORK_INIT:
            dropped["init-installs-from-network"] += len(tasks)
            continue
        init = next((t for t in tasks if t["id"] == "init"), None)
        if init is not None:
            out.append(_sample(project, init, {}, project / "src-init"))
        first = next(t for t in numbered if t["id"] == "task-1")
        out.append(_sample(project, first, _tree(project / "src-init"), project / "src"))
        dropped["no-reference-start-for-task"] += len(numbered) - 1
    return out, dropped
