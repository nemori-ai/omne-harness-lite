"""GameDevBench 的 Godot 项目世界（waynchi/gamedevbench，Apache-2.0，钉在 SOURCE 的提交）。

一条样本是一道题：工作目录是来源给 agent 的沙箱（过滤见 sources/gamedevbench.py 的 tree），起步前照来源
先跑一次 `godot --headless --import --quit`。没有业务系统，agent 用文件与 shell 改项目、跑 Godot。

判分照来源的 validate：把工作目录拷进临时目录，盖上来源的 scripts/test.gd（与 .uid）、scenes/test.tscn，
先 `--import --quit`，再无头跑 res://scenes/test.tscn，用来源的 ValidationParser 读 VALIDATION_PASSED/FAILED。
来源的测试大多在第一处不符时就退出，只给一个总结论，所以必经点只有一个：测试场景通过；代价是参考解要写或
删的文件数（Godot 自己生成的 .uid、.import 不算）。

只能破坏：起点就有、参考解没动的素材文件（图片、音频、模型、字体）不许删也不许改。起点的清单在 build 时
存进状态目录。
"""

import base64
import hashlib
import json
import os
import pathlib
import shutil
import signal
import subprocess
import sys
import tempfile

# agent 的 Shell 要跑 Godot；只点名这一个命令，run/deploy.mjs 把它链进 PATH。
AGENT_BIN = ["godot"]

SOURCE = {"repo": "https://github.com/waynchi/gamedevbench", "commit": "54589a477d6c1a15255707a861db6b01126797aa",
          "license": "Apache-2.0", "terms": "open",
          "godot": {"version": "4.4.1.stable.official.49a5bc7b6",
                    "zip": "Godot_v4.4.1-stable_macos.universal.zip",
                    "sha512": "e72933ed15db495a29c918b27adc83596b6a4dc59ec72c927e1591333df14f0eb57c515a94f9f5a0ed8a13053d55f6aedf56f2a2d828add2ef3f79c698db714b"}}
CACHE = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu"))
SRC = CACHE / "src/gamedevbench"
GODOT = os.environ.get("OTU_GODOT", str(CACHE / "godot/4.4.1/Godot.app/Contents/MacOS/Godot"))
MEMO = CACHE / "memo/gamedevbench"
VERSION = "1"  # 改了判分办法就升，作废旧的记忆
TIMEOUT = 600  # 来源 constants.TIMEOUT
ASSET_EXT = {".png", ".jpg", ".jpeg", ".webp", ".svg", ".bmp", ".tga", ".exr", ".hdr", ".wav", ".ogg", ".mp3",
             ".glb", ".gltf", ".fbx", ".obj", ".blend", ".bin", ".ttf", ".otf", ".woff", ".woff2"}
TEST_FILES = ("scripts/test.gd", "scripts/test.gd.uid", "scenes/test.tscn")


def _parser():
    """来源 gamedevbench/src/utils/validation.py 的 ValidationParser（它只依赖标准库）。"""
    if str(SRC) not in sys.path:
        sys.path.insert(0, str(SRC))
    from gamedevbench.src.utils.validation import ValidationParser
    return ValidationParser


def _task(sample):
    return sample["world"]["params"]["task"]


def _files(root):
    """工作目录里判分看的文件：相对路径 → 字节。.godot/ 是导入缓存，由源文件定，不算。"""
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


def _godot(args, cwd):
    """(退出码或 None, 输出)；None 是超时，整个进程组已杀掉。"""
    return _run_group([GODOT, *args], cwd, TIMEOUT)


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


def _sandbox_filter():
    import importlib.util
    spec = importlib.util.spec_from_file_location(
        "otu_gamedevbench_source", pathlib.Path(__file__).resolve().parents[2] / "data/sources/gamedevbench.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.tree


def build(sample, state, workspace):
    """起点：来源沙箱的过滤拷贝，再照来源先导入一次素材。素材清单存进状态目录。"""
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    for rel, data in _sandbox_filter()(SRC / "tasks" / _task(sample)).items():
        (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
        (workspace / rel).write_bytes(data)
    _godot(["--headless", "--import", "--quit", "--path", str(workspace)], workspace)  # 来源也不拦导入的失败
    assets = {rel: hashlib.sha256(data).hexdigest() for rel, data in _files(workspace).items()
              if pathlib.PurePosixPath(rel).suffix.lower() in ASSET_EXT}
    (state / "assets.json").write_text(json.dumps(assets, indent=1), encoding="utf-8")


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def run(sample, workspace):
    """照来源 validate 跑一遍：{"passed", "message"}。同一份内容只跑一次，结果记在缓存里。"""
    digest = _digest(workspace)
    key = hashlib.sha256(f"{VERSION}\0{sample['id']}\0{digest}".encode()).hexdigest()
    memo = MEMO / f"{key}.json"
    if memo.exists():
        return json.loads(memo.read_text(encoding="utf-8"))
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="otu-gdb-"))
    try:
        project = tmp / "project"
        shutil.copytree(workspace, project, symlinks=False)
        for rel in TEST_FILES:
            source = SRC / "tasks" / _task(sample) / rel
            if source.exists():
                (project / rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, project / rel)
        _godot(["--headless", "--import", "--quit", "--path", str(project)], project)
        code, out = _godot(["--headless", "--path", str(project), "res://scenes/test.tscn"], project)
        if code is None:
            result = {"passed": False, "message": "Validation timed out"}
        else:
            parsed = _parser().parse_output(out)
            result = {"passed": bool(parsed.success), "message": parsed.message}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if result["message"] != "Validation timed out":  # 超时可能是机器忙，不记，下次重跑
        MEMO.mkdir(parents=True, exist_ok=True)
        memo.write_text(json.dumps(result), encoding="utf-8")
    return result


def _touched(sample):
    step = sample["oracle"]["steps"][0]
    return set(step["files"]) | set(step["delete"])


def cost(sample):
    """参考解要写或删的文件数，Godot 生成的 .uid、.import 不算。"""
    return max(1, sum(1 for rel in _touched(sample) if pathlib.PurePosixPath(rel).suffix not in {".uid", ".import"}))


def checks(sample, state, workspace, initial_state):
    result = run(sample, workspace)
    assets = json.loads((initial_state / "assets.json").read_text(encoding="utf-8"))
    now, touched = _files(workspace), _touched(sample)
    harmed = [rel for rel, digest in assets.items()
              if rel not in touched and (rel not in now or hashlib.sha256(now[rel]).hexdigest() != digest)]
    return {"earnable": [{"id": "test-scene-passes", "cost": cost(sample), "ok": result["passed"],
                          "detail": result["message"][:300]}],
            "breakable": [{"id": "assets-untouched", "ok": not harmed, "detail": harmed[:5]}]}


def replay(sample, state, workspace, k):
    """参考解直接写进工作目录：一步写完要写的文件全文，删掉要删的文件。"""
    for step in sample["oracle"]["steps"][:k]:
        for rel in step.get("delete", []):
            (workspace / rel).unlink(missing_ok=True)
        for rel, body in step["files"].items():
            (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
            if "b64" in body:
                (workspace / rel).write_bytes(base64.b64decode(body["b64"]))
            else:
                (workspace / rel).write_text(body["text"], encoding="utf-8")
