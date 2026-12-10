"""GameForgeBench（GamePhanesStudio/GamePhanes，MIT）：release/tasks 下 Godot 与 HTML5 的公开题，只做格式转换。

一道题是一个 Harbor 任务：environment/ 是起点项目（Dockerfile 的 COPY 行决定哪些进 /app），tests/ 是验证器
（pytest 跑 tests/test_outputs.py），solution/solve.sh 把参考解从 solution/ 拷进 /app。交代是 instruction.md 原文。
参考解取 solve.sh 里 `cp -a "$SOLUTION_ROOT/<源>" /app/<目标>` 的每一行；拷 tests/ 与 rubric.yaml 进 /app 的行不收
（验证器不读它们）。

不收：Minecraft Paper 与 C++ 的题（课题只收 Godot 与 HTML5）；没有 solution/solve.sh 的题。
子领域：task.toml 的说明以 Repair 或 Fix 开头的是 bugfix；其余照题面标（见 SUBDOMAIN）。
"""

import os
import pathlib
import re

COMMIT = "4449f2930b26608789e404089c6d7672d47ad592"
SRC = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu")) / "src/GamePhanes"
# 不是修复题的子领域，照题面标
SUBDOMAIN = {"godot-vehicle-effects": "2d", "html5-cyberpunk-engine": "gameplay-logic"}


def _copied(task_dir):
    """Dockerfile 里从构建上下文拷进 /app（WORKDIR /app）的文件：相对 environment/ 的路径。"""
    env = task_dir / "environment"
    out, workdir = [], None
    for line in (env / "Dockerfile").read_text(encoding="utf-8").splitlines():
        parts = line.split() if line.startswith(("COPY ", "WORKDIR ")) else []
        if parts[:1] == ["WORKDIR"]:
            workdir = parts[1]
        if parts[:1] != ["COPY"] or any(p.startswith("--") for p in parts):
            continue
        *sources, dest = parts[1:]
        target = dest if dest.startswith("/") else f"{workdir}/{dest}"
        if not target.startswith("/app"):
            continue
        for source in sources:
            path = env / source.rstrip("/")
            files = [path] if path.is_file() else sorted(p for p in path.rglob("*") if p.is_file())
            out += [p.relative_to(env).as_posix() for p in files]
    return sorted(set(out))


def _solution(task_dir):
    """solve.sh 的 cp 行：{项目里的相对路径: 文件全文}。"""
    script = (task_dir / "solution/solve.sh").read_text(encoding="utf-8")
    out = {}
    for src, dst in re.findall(r'cp -a "\$SOLUTION_ROOT/([^"]+)" /app/(\S+)', script):
        if src.startswith("tests") or src == "rubric.yaml":
            continue
        path = task_dir / "solution" / src
        files = [(path, dst)] if path.is_file() else [(p, f"{dst}/{p.relative_to(path).as_posix()}") for p in path.rglob("*") if p.is_file()]
        for file, rel in files:
            out[rel] = file.read_text(encoding="utf-8")
    return out


def candidates():
    out, dropped = [], {"engine-not-godot-or-html5": 0, "no-reference-solution": 0}
    for task_dir in sorted(p for p in (SRC / "release/tasks").iterdir() if (p / "task.toml").exists()):
        name = task_dir.name
        if not name.startswith(("godot-", "html5-")):
            dropped["engine-not-godot-or-html5"] += 1
            continue
        if not (task_dir / "solution/solve.sh").exists():
            dropped["no-reference-solution"] += 1
            continue
        text = (task_dir / "instruction.md").read_text(encoding="utf-8").strip()
        description = re.search(r'^description = "(.*)"', (task_dir / "task.toml").read_text(encoding="utf-8"), re.M).group(1)
        subdomain = "bugfix" if re.match(r"(Repair|Fix)\b", description) else SUBDOMAIN.get(name, "gameplay-logic")
        out.append({
            "id": f"gameforgebench/{name}",
            "group": f"gameforgebench/{name}",
            "family": f"gameforgebench/{name}",
            "domain": "game-dev",
            "subdomain": subdomain,
            "language": "zh" if re.search(r"[一-鿿]", text) else "en",
            "source": {"name": "gameforgebench", "dataset": "GamePhanesStudio/GamePhanes", "version": COMMIT,
                       "license": "MIT", "terms": "open", "real_people": False, "row": f"release/tasks/{name}"},
            "world": {"name": "gameforgebench", "params": {"task": name, "files": _copied(task_dir)}},
            "request": {"text": text, "provenance": "source"},
            "user_scenario": None,
            "oracle": {"kind": "solution", "from": f"release/tasks/{name}/solution",
                       "steps": [{"files": _solution(task_dir), "delete": []}]},
            "construction": None,
        })
    return out, dropped
