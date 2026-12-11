"""Web-Bench 的前端项目世界（bytedance/web-bench，Apache-2.0，钉在 SOURCE 的提交）。

一条样本是一个项目里的一道题。来源只给两份参考状态：`src-init`（init 题的参考解，也是 task-1 的起点）
与 `src`（20 道题全做完的终态），中间题的参考状态没有。所以只有两种起点是来源给的：
- init 题：工作目录是空的，参考解是 `src-init`（恰好就是这道题的解）；
- task-1：工作目录是 `src-init`，参考解是 `src`（做完了全部 20 道，超出 task-1，判据只看 task-1）。
task-2 以后没有来源给的起点，不出样本（见 sources/webbench.py 的计数）。

没有业务系统：工作目录就是项目的源码目录（来源评测时交给 agent 的那一份），用例与配置留在来源目录里，
不进工作目录（来源只给 agent 题面）。判分把工作目录拷进来源的项目目录，照来源评测的办法跑：
有 init 脚本先跑，有 build 脚本先构建，再用 Playwright 跑这道题的 spec 与之前的 spec。
与来源只差一处：开发服务的端口一开就算起好了（来源要 url 答 2xx、3xx 或 400 到 403）。不然起点没有
首页的项目（如 nosql 的 `/` 答 404）服务等满超时也算没起来，一条用例都不跑。
一条用例没有结果（没跑、服务没起来、spec 加载失败）一律算没过。

必经点：这道题 spec 里起点没过的每条用例，过了即成立，代价 1；构建失败时一条也不成立。
只能破坏：起点就过的用例（含之前的 spec 与本题 spec 里起点就过的）现在仍过。起点的结果在 build 时
跑一次，存进状态目录。
"""

import hashlib
import json
import os
import pathlib
import shutil
import socket
import subprocess
import uuid

SOURCE = {"repo": "https://github.com/bytedance/web-bench", "commit": "7b31ca2b786eef120dd49ce63dd03d0c0006046d",
          "license": "Apache-2.0", "terms": "open"}
CACHE = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu"))
ROOT = CACHE / "src/web-bench"
BROWSERS = CACHE / "ms-playwright"
MEMO = CACHE / "memo/webbench"
VERSION = "5"  # 改了判分办法就升，作废旧的记忆
SKIP = {"node_modules", "dist", "package-lock.json"}  # 来源评测拷贝工作目录时也跳过这三样


def _params(sample):
    return sample["world"]["params"]


def _project(sample):
    return ROOT / "projects" / _params(sample)["project"]


def _scripts(project):
    return json.loads((project / "package.json").read_text(encoding="utf-8")).get("scripts", {})


def _specs(sample):
    """(本题的 spec, 之前的 spec)：路径相对项目目录。"""
    project, task = _project(sample), _params(sample)["task"]
    init = ["test/init.spec.js"] if (project / "test/init.spec.js").exists() else []
    if task == "init":
        return init, []
    number = int(task.split("-")[1])
    return [f"test/task-{number}.spec.js"], init + [f"test/task-{n}.spec.js" for n in range(1, number)]


def _assets(dst, project):
    """来源评测每道题开始前把项目的 assets/ 拷进 agent 的目录（已有就不拷），题面也引用它。"""
    if (project / "assets").is_dir() and not (dst / "assets").exists():
        shutil.copytree(project / "assets", dst / "assets")


def _files(root):
    """工作目录里参与判分的文件：相对路径 → 字节。"""
    out = {}
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root)
        if any(part in SKIP for part in rel.parts) or not path.is_file():
            continue
        out[rel.as_posix()] = path.read_bytes()
    return out


def _digest(root):
    h = hashlib.sha256()
    for rel, data in _files(root).items():
        h.update(rel.encode() + b"\0" + hashlib.sha256(data).digest())
    return h.hexdigest()


def _free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _env(project, src, report):
    env = {k: v for k, v in os.environ.items() if k not in {"CI", "NODE_OPTIONS"}}
    env.update({"EVAL_PROJECT_ROOT": str(src), "EVAL_PROJECT_PORT": str(_free_port()), "IS_EVAL_PRODUCTION": "true",
                "EVAL": "true", "PLAYWRIGHT_BROWSERS_PATH": str(BROWSERS), "PLAYWRIGHT_JSON_OUTPUT_NAME": str(report),
                "FORCE_COLOR": "0"})
    # npm run 会把项目的 node_modules/.bin 放进 PATH，有的用例靠它调 tsc；来源评测经 npm run test 跑。
    env["PATH"] = f"{project / 'node_modules/.bin'}{os.pathsep}{env.get('PATH', '')}"
    return env


def _walk(suite, titles, out, base):
    for spec in suite.get("specs", []):
        ok = bool(spec.get("tests")) and all(t.get("status") == "expected" for t in spec["tests"])
        out[f"{base(spec['file'])}::{' > '.join(titles + [spec['title']])}"] = ok
    for child in suite.get("suites", []):
        title = child.get("title")
        _walk(child, titles + ([title] if title and not title.endswith(".js") else []), out, base)


def _parse(report, project):
    """用例名是「spec 相对项目目录的路径::标题」；报告里的路径相对配置的 rootDir，各项目不同。"""
    out = {}
    if report.exists():
        data = json.loads(report.read_text(encoding="utf-8"))
        root = pathlib.Path(data.get("config", {}).get("rootDir", project))
        base = lambda file: os.path.relpath(root / file, project)
        for suite in data.get("suites", []):
            _walk(suite, [], out, base)
    return out


# 包一层项目自己的配置，只把开发服务的就绪判据从 url 换成端口。放在项目目录里，相对路径照旧解析。
WRAPPER = "otu.playwright.config.mjs"
WRAPPER_TEXT = """import base from './playwright.config.js'
const config = base.default ?? base
const ready = (server) => {
  if (!server || !server.url) return server
  const { url, ...rest } = server
  return { ...rest, port: Number(new URL(url).port) }
}
export default { ...config, webServer: Array.isArray(config.webServer) ? config.webServer.map(ready) : ready(config.webServer) }
"""


def _config(project):
    path = project / WRAPPER
    if not path.exists() or path.read_text(encoding="utf-8") != WRAPPER_TEXT:
        path.write_text(WRAPPER_TEXT, encoding="utf-8")
    exclude = ROOT / ".git/info/exclude"  # 来源检出的 git status 保持干净
    if WRAPPER not in exclude.read_text(encoding="utf-8"):
        with exclude.open("a", encoding="utf-8") as handle:
            handle.write(f"\n{WRAPPER}\n")
    return path


def _playwright(project, specs, env, extra):
    return subprocess.run([str(project / "node_modules/.bin/playwright"), "test", "--config", str(_config(project)), *specs,
                           "--reporter=json", *extra], cwd=project, env=env, capture_output=True, text=True, timeout=1200)


def listed(sample):
    """本题与之前的 spec 里有哪些用例：只读 spec 文件，不起服务。记忆在缓存里，spec 是钉住的。"""
    mine, before = _specs(sample)
    memo = MEMO / "list" / f"v{VERSION}-{_params(sample)['project']}-{_params(sample)['task']}.json"
    if memo.exists():
        return json.loads(memo.read_text(encoding="utf-8"))
    project = _project(sample)
    tmp = project / "eval" / f"otu-{uuid.uuid4().hex[:8]}"
    tmp.mkdir(parents=True)
    try:
        _assets(tmp, project)  # 有的 spec 加载时就读 assets/ 里的数据
        report = tmp / "list.json"
        _playwright(project, mine + before, _env(project, tmp, report), ["--list"])
        names = list(_parse(report, project))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    result = {"mine": [n for n in names if n.split("::")[0] in mine],
              "before": [n for n in names if n.split("::")[0] in before]}
    if not result["mine"]:
        raise RuntimeError(f"no tests listed for {mine}")
    memo.parent.mkdir(parents=True, exist_ok=True)
    memo.write_text(json.dumps(result), encoding="utf-8")
    return result


def run(sample, workspace):
    """照来源评测跑一遍：{"build_ok", "tests": {用例: 过没过}, "digest"}。同一份内容只跑一次，结果记在缓存里。"""
    digest = _digest(workspace)
    key = hashlib.sha256(f"{VERSION}\0{sample['id']}\0{digest}".encode()).hexdigest()
    memo = MEMO / "runs" / f"{key}.json"
    if memo.exists():
        return json.loads(memo.read_text(encoding="utf-8"))
    project, (mine, before) = _project(sample), _specs(sample)
    scripts = _scripts(project)
    tmp = project / "eval" / f"otu-{uuid.uuid4().hex[:8]}"
    src = tmp / "src"
    try:
        src.mkdir(parents=True)
        for rel, data in _files(workspace).items():
            (src / rel).parent.mkdir(parents=True, exist_ok=True)
            (src / rel).write_bytes(data)
        _assets(src, project)
        report = tmp / "report.json"
        env = _env(project, src, report)
        log = []
        if scripts.get("init"):
            done = subprocess.run(["npm", "run", "init"], cwd=project, env=env, capture_output=True, text=True, timeout=900)
            log.append(f"init exit={done.returncode}")
        build_ok = True
        if scripts.get("build"):
            done = subprocess.run(["npm", "run", "build"], cwd=project, env=env, capture_output=True, text=True, timeout=900)
            build_ok = done.returncode == 0
            log.append(f"build exit={done.returncode} {done.stderr[-300:]}")
        for _ in range(2):  # 一条用例都没报（服务没起来、端口被占）时照来源评测的做法再跑一次
            done = _playwright(project, mine + before, env, ["--output", str(tmp / "results")])
            log.append(f"playwright exit={done.returncode}")
            tests = _parse(report, project)
            if tests:
                break
            env["EVAL_PROJECT_PORT"] = str(_free_port())
        result = {"build_ok": build_ok, "tests": tests, "digest": digest, "log": log}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if tests:  # 一条也没报的结果不记，下次重跑
        memo.parent.mkdir(parents=True, exist_ok=True)
        memo.write_text(json.dumps(result), encoding="utf-8")
    return result


def build(sample, state, workspace):
    """起点：init 题是空目录，task-1 是 src-init。起点的结果跑一次，存进状态目录。"""
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    if _params(sample)["task"] != "init":
        shutil.copytree(_project(sample) / "src-init", workspace, dirs_exist_ok=True)
    _assets(workspace, _project(sample))
    listed(sample)
    (state / "baseline.json").write_text(json.dumps(run(sample, workspace)), encoding="utf-8")


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def checks(sample, state, workspace, initial_state):
    names = listed(sample)
    base = json.loads((initial_state / "baseline.json").read_text(encoding="utf-8"))
    now = run(sample, workspace)
    passed = lambda result, name: result["build_ok"] and result["tests"].get(name) is True
    earnable = [{"id": name, "cost": 1, "ok": passed(now, name)} for name in names["mine"] if not passed(base, name)]
    kept = [name for name in names["before"] + names["mine"] if passed(base, name)]
    broken = [name for name in kept if not passed(now, name)]
    return {"earnable": earnable,
            "breakable": [{"id": "previously-passing-tests", "ok": not broken, "detail": broken[:5]}]}


def replay(sample, state, workspace, k):
    """参考解直接写进工作目录：每步给出要写的文件全文与要删的文件。整份写入，重放几次结果都一样。"""
    for step in sample["oracle"]["steps"][:k]:
        for rel in step.get("delete", []):
            (workspace / rel).unlink(missing_ok=True)
        for rel, text in step["files"].items():
            (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
            (workspace / rel).write_text(text, encoding="utf-8")
