"""GameLogicBench（NJU-LINK/GameLogicBench 框架，题库 NJU-LINK/GameLogicBench-Tasks）：每道题转成一条样本，只做格式转换。

交代是来源 solve 阶段给 agent 的那段话（geb/pipeline/solve.py 的 _brief_for，原样调用），只把容器里的项目路径
`/workspace/game` 换成 `.`：我们的 agent 就在项目根目录里工作。题面的正文在工作目录的 README.md 里，
与来源一样。参考解是 solutions/proper/ 下的文件，一步写进项目。

不收：judge.mode 为 rendered 的题（像素断言，来源在 Linux 的 Xvfb 加软件光栅里跑，逐位结果依赖那套渲染栈）。
repo_turbofat_piece_phase 带 CC BY-NC 4.0 的上游素材，许可记为非商用。
"""

import os
import pathlib

FRAMEWORK_COMMIT = "979cd919689c8bba021ef56808887bc58e49f3db"
TASKS_COMMIT = "fcc0b01fcc2fd2d95998478152222e6ab916fcdf"
CACHE = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu"))
FRAMEWORK = CACHE / "src/GameLogicBench"
TASKS = CACHE / "src/GameLogicBench-Tasks"
NONCOMMERCIAL = {"repo_turbofat_piece_phase"}
# 同一个上游项目的几道 repo 题是一个家族（NOTICE.md）；其余每道题自成一家
UPSTREAM = {"repo_slayrobot_": "slay-the-robot", "repo_youtd2_": "youtd2", "repo_openrpg_": "godot-open-rpg",
            "repo_rts_": "godot-open-rts", "repo_worldwarii_": "worldwarii", "repo_wwii_": "worldwarii"}


def _family(name):
    return next((family for prefix, family in UPSTREAM.items() if name.startswith(prefix)), name)


def _files(root):
    return {p.relative_to(root).as_posix(): p.read_text(encoding="utf-8") for p in sorted(root.rglob("*")) if p.is_file()}


def candidates():
    import geb.pipeline.solve as solve
    from geb.pipeline.common import load_task

    solve.WORKSPACE_BIND = "."
    out, dropped = [], {"rendered-judge": 0, "grading-too-slow": 0}
    for task_dir in sorted(p for p in TASKS.iterdir() if (p / "task.yaml").exists()):
        task = load_task(FRAMEWORK, task_dir.name)
        if task.judge_mode != "headless":
            dropped["rendered-judge"] += 1
            continue
        # 整个仓库的任务判一次要 8 到 20 分钟（本机量过，原子与组合任务 105 到 125 秒）；每次运行在交接与结束各判一次，
        # 考卷要跑几千次，判分时间撑不起，不收（2026-12-10 主会话定）。
        if task.kind == "repo":
            dropped["grading-too-slow"] += 1
            continue
        nc = task.name in NONCOMMERCIAL
        out.append({
            "id": f"gamelogicbench/{task.name}",
            "group": f"gamelogicbench/{task.name}",
            "family": f"gamelogicbench/{_family(task.name)}",
            "domain": "game-dev",
            "subdomain": "gameplay-logic",
            "language": "en",
            "source": {"name": "gamelogicbench", "dataset": "NJU-LINK/GameLogicBench-Tasks",
                       "version": TASKS_COMMIT, "framework_version": FRAMEWORK_COMMIT,
                       "license": "MIT code; CC BY 4.0 task text" + ("; upstream resources CC BY-NC 4.0" if nc else ""),
                       "terms": "noncommercial" if nc else "open", "real_people": False, "row": task.name},
            "world": {"name": "gamelogicbench", "params": {"task": task.name, "kind": task.kind}},
            "request": {"text": solve._brief_for(task), "provenance": "source"},
            "user_scenario": None,
            "oracle": {"kind": "solution", "from": f"{task.name}/solutions/proper",
                       "steps": [{"files": _files(task.solution_dir("proper")), "delete": []}]},
            "construction": None,
        })
    return out, dropped
