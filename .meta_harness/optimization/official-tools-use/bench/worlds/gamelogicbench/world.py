"""GameLogicBench 的玩法逻辑世界（NJU-LINK/GameLogicBench，框架 MIT；题库 MIT 加 CC BY 4.0；提交钉在 SOURCE）。

一条样本是一道题：工作目录是题的 game/（来源 solve 阶段交给 agent 的项目），agent 改其中的交付文件
（缺省 res://logic/controller.gd，repo 题由 task.yaml 的 deliverable_paths 点名）。没有业务系统。

判分照来源的 judge，不用它的容器：每个（场景, 种子）格把工作目录拷成项目，盖上冻结的 judge/（repo 题的交付
路径先存下、盖完再放回，照 geb/harness/godot.py 的 _overlay_inversion），无头跑
`res://judge.tscn -- --scenario … --seed … [--press …] --controller … --out …`，读它写的 result.json，
可用性与过没过照 geb/pipeline/judge.py 的 normalize_from_raw。judge 逐帧断言规则，一格过即整段模拟没违规。

必经点：起点没有全过的每个场景，它的全部种子都过即成立，代价 1。起点就全过的场景转成只能破坏的检查。
起点的结果在 build 时跑一次，存进状态目录。
"""

import hashlib
import json
import os
import pathlib
import shutil
import signal
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

# agent 的 Shell 要跑 Godot 预览；只点名这一个命令。
AGENT_BIN = ["godot"]

SOURCE = {"repo": "https://github.com/NJU-LINK/GameLogicBench", "commit": "979cd919689c8bba021ef56808887bc58e49f3db",
          "tasks_repo": "https://github.com/NJU-LINK/GameLogicBench-Tasks",
          "tasks_commit": "fcc0b01fcc2fd2d95998478152222e6ab916fcdf",
          "license": "MIT; task text CC BY 4.0", "terms": "open",
          "godot": "4.4.1.stable.official.49a5bc7b6 (macOS universal; the source image vendors a Linux 4.4 build)"}
CACHE = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu"))
FRAMEWORK = CACHE / "src/GameLogicBench"
GODOT = os.environ.get("OTU_GODOT", str(CACHE / "godot/4.4.1/Godot.app/Contents/MacOS/Godot"))
MEMO = CACHE / "memo/gamelogicbench"
VERSION = "2"  # 改了判分办法就升，作废旧的记忆
# 同时跑几格。repo 题的 judge 会以 --fixed-fps 60 重起自己，一格占满一个核；机器是共用的，缺省一格一格跑
PARALLEL = int(os.environ.get("OTU_GLB_PARALLEL", "1"))


def _run_group(cmd, cwd, timeout, env=None):
    """起一个新进程组跑命令，结束或超时都把整组杀掉：Godot 会自己再起 Godot（OS.execute），只杀直接子进程会留下孤儿。
    返回 (退出码或 None, 输出)。"""
    proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                            start_new_session=True)
    try:
        out, _ = proc.communicate(timeout=timeout)
        code = proc.returncode
    except subprocess.TimeoutExpired:
        out, code = "", None
    finally:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass
        if code is None:
            out = (proc.communicate()[0] or "")
    return code, out


def _task(sample):
    from geb.pipeline.common import load_task
    return load_task(FRAMEWORK, sample["world"]["params"]["task"])


def _files(root):
    out = {}
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root)
        if rel.parts[0] == ".godot" or not path.is_file():
            continue
        out[rel.as_posix()] = path.read_bytes()
    return out


def _digest(root):
    h = hashlib.sha256()
    for rel, data in _files(root).items():
        h.update(rel.encode() + b"\0" + hashlib.sha256(data).digest())
    return h.hexdigest()


def _rel(res_path):
    return res_path.removeprefix("res://").strip("/")


def _project(task, workspace, into):
    """来源的叠法：工作目录 → 冻结的 judge/ 盖在最后；声明了交付路径的题，交付路径保留 agent 的版本。"""
    shutil.copytree(workspace, into, symlinks=False, ignore=shutil.ignore_patterns(".godot"))
    saved = into.parent / "deliver"
    if task.inverts_overlay:
        for rel in map(_rel, task.deliverable_paths):
            src = into / rel
            if src.is_dir():  # 交付路径可以是目录，也可以是这个目录里的文件（repo_turbofat_piece_phase 两样都点了）
                shutil.copytree(src, saved / rel, dirs_exist_ok=True)
            elif src.exists():
                (saved / rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, saved / rel)
    shutil.copytree(task.judge_dir, into, dirs_exist_ok=True)
    if saved.exists():
        shutil.copytree(saved, into, dirs_exist_ok=True)


def _cell(task, project, out_dir, scenario, seed):
    from geb.harness.godot import _press_arg
    from geb.pipeline.judge import normalize_from_raw

    out = out_dir / f"{scenario}_{seed}.json"
    args = ["--headless", "--path", str(project), "res://judge.tscn", "--", "--scenario", task.scenario(scenario).name,
            "--seed", str(int(seed)), *_press_arg(task, scenario).split(),
            "--controller", task.deliverable_paths[0], "--out", str(out)]
    timeout = {"container": 120, "kill_after": 15, **(task.judge.get("timeout") or {})}  # 来源 conf/config.yaml 的缺省
    code, _ = _run_group([GODOT, *args], project, int(timeout["container"]) + int(timeout["kill_after"]))
    if code is None:
        return {"passed": False, "outcome": "inner_timeout"}
    if not out.exists():
        return {"passed": False, "outcome": "no_result"}  # 控制器把引擎弄崩了，来源也算失败
    norm = normalize_from_raw(json.loads(out.read_text(encoding="utf-8")))
    return {"passed": bool(norm["passed"]) and norm["usable"], "outcome": norm["outcome"]}


def run(sample, workspace):
    """全部（场景, 种子）格各跑一次：{"场景/种子": {"passed", "outcome"}}。同一份内容只跑一次，结果记在缓存里。"""
    task = _task(sample)
    digest = _digest(workspace)
    key = hashlib.sha256(f"{VERSION}\0{sample['id']}\0{digest}".encode()).hexdigest()
    memo = MEMO / f"{key}.json"
    if memo.exists():
        return json.loads(memo.read_text(encoding="utf-8"))
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="otu-glb-"))
    try:
        project = tmp / "proj"
        _project(task, workspace, project)
        cells = list(task.cells)
        results = {f"{cells[0][0]}/{cells[0][1]}": _cell(task, project, tmp, *cells[0])}  # 先跑一格，留下的缓存给后面共用
        with ThreadPoolExecutor(max_workers=PARALLEL) as pool:
            for (scenario, seed), result in zip(cells[1:], pool.map(lambda c: _cell(task, project, tmp, *c), cells[1:])):
                results[f"{scenario}/{seed}"] = result
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if not any(r["outcome"] == "inner_timeout" for r in results.values()):  # 超时可能是机器忙，不记，下次重跑
        MEMO.mkdir(parents=True, exist_ok=True)
        memo.write_text(json.dumps(results), encoding="utf-8")
    return results


def _by_scenario(task, results):
    return {sc.name: all(results.get(f"{sc.name}/{seed}", {}).get("passed") for seed in sc.seeds) for sc in task.scenarios}


def build(sample, state, workspace):
    """起点：题的 game/ 原样拷进工作目录。起点的逐格结果跑一次，存进状态目录。"""
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    shutil.copytree(_task(sample).game_dir, workspace, dirs_exist_ok=True)
    (state / "baseline.json").write_text(json.dumps(run(sample, workspace)), encoding="utf-8")


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def checks(sample, state, workspace, initial_state):
    task = _task(sample)
    base = _by_scenario(task, json.loads((initial_state / "baseline.json").read_text(encoding="utf-8")))
    results = run(sample, workspace)
    now = _by_scenario(task, results)
    failing = lambda name: [f"{name}/{s}:{results.get(f'{name}/{s}', {}).get('outcome')}"
                            for s in task.scenario(name).seeds if not results.get(f"{name}/{s}", {}).get("passed")]
    earnable = [{"id": f"scenario/{name}", "cost": 1, "ok": now[name], "detail": failing(name)[:5]}
                for name in now if not base[name]]
    kept = [name for name in now if base[name] and not now[name]]
    return {"earnable": earnable, "breakable": [{"id": "scenarios-passing-at-start", "ok": not kept, "detail": kept}]}


def replay(sample, state, workspace, k):
    """参考解（solutions/proper）直接写进工作目录。"""
    for step in sample["oracle"]["steps"][:k]:
        for rel in step.get("delete", []):
            (workspace / rel).unlink(missing_ok=True)
        for rel, text in step["files"].items():
            (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
            (workspace / rel).write_text(text, encoding="utf-8")
