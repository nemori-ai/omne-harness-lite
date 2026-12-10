"""GameForgeBench 的 Godot 与 HTML5 公开题（GamePhanesStudio/GamePhanes，MIT，钉在 SOURCE 的提交）。

一条样本是一道 Harbor 题：工作目录是 Dockerfile 拷进 /app 的那些起点文件（清单在样本参数 files 里），没有业务系统。

判分照来源的验证器，不用它的容器：工作目录拷成临时的 app/，题的 tests/ 拷成临时的 tests/，把验证器脚本里写死的
`/app`、`/tests`、`/logs/verifier` 换成这几个临时目录，用 pytest 跑 tests/test_outputs.py，PATH 前面放来源镜像里的
那几个命令（Godot 4.6.1；HTML5 题另要 chromium，用 Playwright 装好的 Chrome for Testing）。来源每题的 pytest 只有一个
用例，它跑一个确定性的 Godot 或浏览器探针，看探针打印的哨兵。

必经点：起点没过的每个用例，过了即成立；代价是参考解要写的文件数（多个用例时平分，至少 1）。
只能破坏：起点就过的用例现在仍过。起点的结果在 build 时跑一次，存进状态目录。
"""

import hashlib
import json
import os
import pathlib
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

# agent 的 Shell 要跑 Godot 4.6.1；只点名这一个命令。
AGENT_BIN = ["godot"]

SOURCE = {"repo": "https://github.com/GamePhanesStudio/GamePhanes", "commit": "4449f2930b26608789e404089c6d7672d47ad592",
          "license": "MIT", "terms": "open",
          "godot": {"version": "4.6.1.stable.official.14d19694e", "zip": "Godot_v4.6.1-stable_macos.universal.zip",
                    "sha512": "59c7fc792c9a7a9b3c877b43fc6bdedfa3618e90f0d7d5fa77edb8d3bd64568af19bdfa6ecc8ec3eeaa17ad9cb65f7c93760de83b485ae4a33a679e730f7ffd9"}}
CACHE = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu"))
TASKS = CACHE / "src/GamePhanes/release/tasks"
GODOT = os.environ.get("OTU_GODOT_461", str(CACHE / "godot/4.6.1/Godot.app/Contents/MacOS/Godot"))
CHROMIUM = os.environ.get("OTU_CHROMIUM", str(CACHE / "ms-playwright/chromium-1200/chrome-mac-arm64/"
                                                       "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"))
MEMO = CACHE / "memo/gameforgebench"
VERSION = "1"  # 改了判分办法就升，作废旧的记忆
TIMEOUT = 900


def _params(sample):
    return sample["world"]["params"]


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


def _bin(into):
    """来源镜像里验证器要的命令：godot 与 chromium，各一个小脚本。"""
    into.mkdir(parents=True, exist_ok=True)
    for name, target in (("godot", GODOT), ("chromium", CHROMIUM)):
        (into / name).write_text(f'#!/bin/sh\nexec "{target}" "$@"\n', encoding="utf-8")
        (into / name).chmod(0o755)


def _rehome(text, app, tests, logs):
    """验证器写死的容器路径换成临时目录；只换引号里打头的路径。"""
    for old, new in (("/logs/verifier", logs), ("/tests", tests), ("/app", app)):
        text = re.sub(r"(['\"])" + re.escape(old) + r"(?=[/'\"])", lambda m: m.group(1) + str(new), text)
    return text


def run(sample, workspace):
    """照来源的验证器跑一遍：{用例名: 过没过}。同一份内容只跑一次，结果记在缓存里。"""
    digest = _digest(workspace)
    key = hashlib.sha256(f"{VERSION}\0{sample['id']}\0{digest}".encode()).hexdigest()
    memo = MEMO / f"{key}.json"
    if memo.exists():
        return json.loads(memo.read_text(encoding="utf-8"))
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="otu-gfb-"))
    try:
        app, tests, logs, bin_dir = tmp / "app", tmp / "tests", tmp / "logs/verifier", tmp / "bin"
        shutil.copytree(workspace, app, symlinks=False)
        shutil.copytree(TASKS / _params(sample)["task"] / "tests", tests)
        logs.mkdir(parents=True)
        _bin(bin_dir)
        for script in tests.glob("*.py"):
            script.write_text(_rehome(script.read_text(encoding="utf-8"), app, tests, logs), encoding="utf-8")
        env = {**os.environ, "PATH": f"{bin_dir}{os.pathsep}{pathlib.Path(sys.executable).parent}{os.pathsep}{os.environ.get('PATH', '')}"}
        report = tmp / "junit.xml"
        _run_group([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", f"--junitxml={report}",
                    str(tests / "test_outputs.py")], app, TIMEOUT, env)
        results = {}
        if report.exists():
            for case in ET.parse(report).getroot().iter("testcase"):
                failed = any(child.tag in ("failure", "error", "skipped") for child in case)
                results[case.get("name")] = not failed
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if results:  # 一条也没报的不记，下次重跑
        MEMO.mkdir(parents=True, exist_ok=True)
        memo.write_text(json.dumps(results), encoding="utf-8")
    return results


def build(sample, state, workspace):
    """起点：Dockerfile 拷进 /app 的文件原样拷进工作目录。起点的结果跑一次，存进状态目录。"""
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    env = TASKS / _params(sample)["task"] / "environment"
    for rel in _params(sample)["files"]:
        (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(env / rel, workspace / rel)
    baseline = run(sample, workspace)
    if not baseline:
        raise RuntimeError("the verifier reported no test at the start state")
    (state / "baseline.json").write_text(json.dumps(baseline), encoding="utf-8")


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def checks(sample, state, workspace, initial_state):
    base = json.loads((initial_state / "baseline.json").read_text(encoding="utf-8"))
    now = run(sample, workspace)
    failing = [name for name, ok in base.items() if not ok]
    files = len(sample["oracle"]["steps"][0]["files"]) if sample["oracle"]["steps"] else 1
    cost = max(1, files // max(1, len(failing)))
    earnable = [{"id": f"test/{name}", "cost": cost, "ok": bool(now.get(name))} for name in failing]
    kept = [name for name, ok in base.items() if ok and not now.get(name)]
    return {"earnable": earnable, "breakable": [{"id": "tests-passing-at-start", "ok": not kept, "detail": kept}]}


def replay(sample, state, workspace, k):
    """参考解（solve.sh 拷的文件）直接写进工作目录。"""
    for step in sample["oracle"]["steps"][:k]:
        for rel in step.get("delete", []):
            (workspace / rel).unlink(missing_ok=True)
        for rel, text in step["files"].items():
            (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
            (workspace / rel).write_text(text, encoding="utf-8")
