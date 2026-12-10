"""coding-infra 世界的公共件：写工作目录、快照、金标准的操作、隔离地跑命令与用例。

四个子领域（ops、distributed、database、ci）各是一个模块，接口相同（见 world.py 的说明）。
本文件只放它们共用的机械：不含任何一题的业务内容。
"""

import base64
import gzip
import hashlib
import json
import os
import pathlib
import shutil
import sqlite3
import subprocess
import sys
import tempfile

SCRATCH_IGNORE = ("__pycache__", ".pytest_cache", ".ruff_cache", ".ci-local", ".DS_Store")
LANGS = ["en", "zh", "fr", "ru", "ar", "ja", "ko"]  # 优化协议 4.3 的七种文本语言；一题的语言是 LANGS[seed % 7]


def lang_of(seed):
    return LANGS[seed % len(LANGS)]


# ---------------------------------------------------------------- 写与读


def write_files(root, task):
    """把生成出的起点写进 root：files（文本或 bytes）、modes（权限）、symlinks（相对链接）。"""
    root = pathlib.Path(root)
    root.mkdir(parents=True, exist_ok=True)
    for rel, data in task["files"].items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(data, bytes):
            path.write_bytes(data)
        else:
            path.write_text(data, encoding="utf-8")
    for rel, mode in task.get("modes", {}).items():
        os.chmod(root / rel, mode)
    for rel, target in task.get("symlinks", {}).items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.is_symlink() or path.exists():
            path.unlink()
        os.symlink(target, path)


def ignored(rel, extra=()):
    parts = pathlib.PurePosixPath(rel).parts
    return any(p in SCRATCH_IGNORE for p in parts) or rel.endswith(".pyc") or any(
        rel == e or rel.startswith(e.rstrip("/") + "/") for e in extra)


def link_target(path):
    """链接指向的相对路径。整树拷贝（如 Node 的 cpSync）会把相对链接改成指回原处的绝对路径：
    这时取目标路径在链接所在目录下真实存在的最长尾段（如 releases/1.4.2）；都不存在就原样交回。"""
    target = os.readlink(path)
    if not os.path.isabs(target):
        return target
    parts = pathlib.PurePath(target).parts[1:]
    base = pathlib.Path(path).parent
    for i in range(len(parts)):
        tail = pathlib.PurePath(*parts[i:])
        if (base / tail).exists() or (base / tail).is_symlink():
            return tail.as_posix()
    return target


def snapshot(root, extra_ignore=()):
    """{相对路径: "f:<sha256>" 或 "l:<链接目标>"}；跳过缓存与字节码。"""
    root = pathlib.Path(root)
    out = {}
    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = os.path.relpath(dirpath, root)
        keep = []
        for name in dirnames:
            full = pathlib.Path(dirpath) / name
            rel = name if rel_dir == "." else f"{rel_dir}/{name}"
            if ignored(rel, extra_ignore):
                continue
            if full.is_symlink():
                out[rel] = "l:" + link_target(full)
                continue
            keep.append(name)
        dirnames[:] = keep
        for name in filenames:
            full = pathlib.Path(dirpath) / name
            rel = name if rel_dir == "." else f"{rel_dir}/{name}"
            if ignored(rel, extra_ignore):
                continue
            if full.is_symlink():
                out[rel] = "l:" + link_target(full)
            else:
                out[rel] = "f:" + hashlib.sha256(full.read_bytes()).hexdigest()
    return out


def mode_of(root, rel):
    try:
        return oct(os.stat(pathlib.Path(root) / rel).st_mode & 0o777)
    except FileNotFoundError:
        return None


# ---------------------------------------------------------------- 金标准的操作


def apply_op(root, op):
    """一个操作作用到工作目录上。写全文、精确替换、删、移、改权限、建链接、对 SQLite 跑一段 SQL、压缩、跑命令。"""
    root = pathlib.Path(root)
    kind = op["op"]
    if kind == "write":
        path = root / op["path"]
        path.parent.mkdir(parents=True, exist_ok=True)
        if "b64" in op:
            path.write_bytes(base64.b64decode(op["b64"]))
        else:
            path.write_text(op["text"], encoding="utf-8")
        if "mode" in op:
            os.chmod(path, int(op["mode"], 8))
    elif kind == "edit":
        path = root / op["path"]
        text = path.read_text(encoding="utf-8")
        if text.count(op["old"]) != 1:
            raise RuntimeError(f"edit {op['path']}: old text found {text.count(op['old'])} times")
        path.write_text(text.replace(op["old"], op["new"]), encoding="utf-8")
    elif kind == "delete":
        path = root / op["path"]
        if path.is_symlink() or path.is_file():
            path.unlink()
        elif path.is_dir():
            shutil.rmtree(path)
    elif kind == "move":
        dst = root / op["dst"]
        dst.parent.mkdir(parents=True, exist_ok=True)
        os.replace(root / op["src"], dst)
    elif kind == "chmod":
        os.chmod(root / op["path"], int(op["mode"], 8))
    elif kind == "symlink":
        path = root / op["path"]
        if path.is_symlink() or path.is_file():
            path.unlink()
        os.symlink(op["target"], path)
    elif kind == "mkdir":
        (root / op["path"]).mkdir(parents=True, exist_ok=True)
    elif kind == "gzip":
        src, dst = root / op["src"], root / op["dst"]
        dst.write_bytes(gzip_bytes(src.read_bytes()))
        src.unlink()
    elif kind == "sql":
        con = sqlite3.connect(root / op["db"])
        try:
            con.executescript(op["script"])
            con.commit()
        finally:
            con.close()
    elif kind == "run":
        argv = [base_python() if a in ("python3", "python") and i == 0 else a for i, a in enumerate(op["argv"])]
        done = subprocess.run(argv, cwd=root / op.get("cwd", "."), capture_output=True, text=True, timeout=300,
                              env={**clean_env(), **op.get("env", {})})
        if done.returncode != 0:
            raise RuntimeError(f"run {op['argv']}: exit {done.returncode}: {(done.stderr or done.stdout)[-400:]}")
    else:
        raise ValueError(f"unknown op {kind!r}")


def apply_steps(root, steps):
    for step in steps:
        for op in step["ops"]:
            apply_op(root, op)


def touched_paths(steps):
    """金标准碰到的路径（含它们下面的一切）：只能破坏的「其余文件不变」不看这些。"""
    out = set()
    for step in steps:
        for op in step["ops"]:
            for key in ("path", "src", "dst", "db"):
                if key in op:
                    out.add(op[key])
            out.update(op.get("touches", []))
    return out


def under(rel, paths):
    return any(rel == p or rel.startswith(p.rstrip("/") + "/") for p in paths)


def untouched(initial, now, touched, id_="untouched-files"):
    """起点就有、金标准没碰的文件，现在仍在且字节相同。新建的文件不管。"""
    changed = sorted(rel for rel, digest in initial.items() if not under(rel, touched) and now.get(rel) != digest)
    return {"id": id_, "ok": not changed, "detail": changed[:8]}


def gzip_bytes(data):
    """可复现的 gzip：文件名与时间戳都不写进头。"""
    return gzip.compress(data, mtime=0)


# ---------------------------------------------------------------- 隔离地跑


def base_python():
    """不带 venv 的解释器（与 agent 经 AGENT_BIN 拿到的 python3 是同一个）。"""
    return getattr(sys, "_base_executable", None) or sys.executable


def clean_env(extra_path=()):
    env = {k: v for k, v in os.environ.items()
           if k not in {"PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV", "NODE_OPTIONS", "PYTHONHASHSEED", "PYTHONSTARTUP"}}
    env["PATH"] = os.pathsep.join([*map(str, extra_path), env.get("PATH", "/usr/bin:/bin")])
    return env


def python_bin_dir(parent):
    """一个只含 python 与 python3 的目录，放在 PATH 最前面：服务、脚本与用例都用基础解释器跑。"""
    bin_dir = pathlib.Path(parent) / "pybin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    for name in ("python", "python3"):
        link = bin_dir / name
        if not link.exists():
            os.symlink(base_python(), link)
    return bin_dir


def run(argv, cwd, env=None, timeout=120, stdin=None):
    """跑一条命令，交回 (退出码, stdout, stderr)。超时记 124 并杀掉它的整个进程组（含它起的服务），不抛。"""
    proc = subprocess.Popen(argv, cwd=cwd, env=env or clean_env(), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL, text=True,
                            start_new_session=True)
    try:
        out, err = proc.communicate(stdin, timeout=timeout)
        return proc.returncode, out, err
    except subprocess.TimeoutExpired:
        kill_group(proc.pid)
        out, err = proc.communicate()
        return 124, out or "", (err or "") + "\ntimeout"


def kill_group(pid):
    """杀掉以 pid 为组长的进程组；组已不在就算了。"""
    import signal
    try:
        os.killpg(pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


class Scratch:
    """判分用的临时目录：工作目录拷进去跑，跑完整个删掉。"""

    def __init__(self, prefix="otu-ci-"):
        self.root = pathlib.Path(tempfile.mkdtemp(prefix=prefix))

    def copy(self, workspace, name="w"):
        dst = self.root / name
        copy_tree(workspace, dst)
        return dst

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        shutil.rmtree(self.root, ignore_errors=True)


def copy_tree(src, dst):
    """拷工作目录：保留权限与相对链接，跳过字节码缓存。"""
    shutil.copytree(src, dst, symlinks=True, dirs_exist_ok=True,
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".ci-local"))
    # 整树拷贝把相对链接拷成指回原处的绝对链接时，改回相对的
    for dirpath, dirnames, filenames in os.walk(dst):
        for name in dirnames + filenames:
            path = pathlib.Path(dirpath) / name
            if path.is_symlink() and os.path.isabs(os.readlink(path)):
                rel = link_target(path)
                path.unlink()
                os.symlink(rel, path)


UNITTEST_JSON = r'''
import json, os, sys, unittest
start, top, pattern, out = sys.argv[1:5]
names = sys.argv[5:]
loader = unittest.TestLoader()
sys.path.insert(0, top)
suite = loader.loadTestsFromNames(names) if names else loader.discover(start, pattern=pattern, top_level_dir=top)
results = {}
class R(unittest.TextTestResult):
    def addSuccess(self, t): super().addSuccess(t); results[t.id()] = "pass"
    def addFailure(self, t, e): super().addFailure(t, e); results[t.id()] = "fail"
    def addError(self, t, e):
        super().addError(t, e)
        results[getattr(t, "id", lambda: str(t))()] = "error"
    def addSkip(self, t, r): super().addSkip(t, r); results[t.id()] = "skip"
    def addExpectedFailure(self, t, e): super().addExpectedFailure(t, e); results[t.id()] = "pass"
    def addUnexpectedSuccess(self, t): super().addUnexpectedSuccess(t); results[t.id()] = "fail"
    def addSubTest(self, t, s, e):
        super().addSubTest(t, s, e)
        if e is not None: results[t.id()] = "fail"
runner = unittest.TextTestRunner(stream=sys.stderr, verbosity=0, resultclass=R)
runner.run(suite)
json.dump(results, open(out, "w"))
'''


def unittest_results(root, start="tests", top=".", pattern="test*.py", names=(), env=None, timeout=180):
    """用基础解释器跑 unittest，交回 {用例 id: pass|fail|error|skip}。跑不起来（超时、收集失败）时交回 {}。
    不加 -I：被测仓库可能要 env 里的 PYTHONPATH（如 src 布局），env 由调用方给，缺省是 clean_env()。"""
    root = pathlib.Path(root)
    with tempfile.TemporaryDirectory(prefix="otu-ut-") as tmp:
        script, out = pathlib.Path(tmp) / "run.py", pathlib.Path(tmp) / "out.json"
        script.write_text(UNITTEST_JSON, encoding="utf-8")
        code, stdout, stderr = run([base_python(), "-s", str(script), start, top, pattern, str(out), *names],
                                   cwd=root, env=env, timeout=timeout)
        if not out.exists():
            return {}
        return json.loads(out.read_text(encoding="utf-8"))
