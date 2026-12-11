"""Defects4J 的缺陷修复世界（rjust/defects4j，MIT，钉在 SOURCE 的提交）。

一条样本是一个缺陷。工作目录是它的有缺陷版本（`<id>b`）的检出，用 Defects4J 自己的命令建；
存着修好版本的东西全部去掉：版本库的元数据（检出带着修好版本的标签，`git diff D4J_..._FIXED_VERSION`
就是答案；Chart 的 `.svn/pristine` 里存着修好的文件），以及检出钩子在修好的版本上留下的 `.bak` 备份；
只留一个只有一个提交的新 git 仓库。工作目录里放一份普通文档 `DEFECTS4J.md`，写这份检出怎样编译、
怎样跑测试。没有业务系统。

判分照 Defects4J 的办法：把工作目录拷一份，测试目录与编译好的测试类换回原样（改测试不算数），
`defects4j compile` 再 `defects4j test -r`（相关测试，即加载了被修类的测试类，含触发测试所在的类）。
必经点：每条触发测试（修前失败、修后通过）通过即成立，代价 1；编译失败时一条也不成立。
只能破坏：一，失败的测试只能是触发测试，也就是修前通过的相关测试现在仍通过，编译失败也算破坏；
二，测试目录里起点就有的文件一个字节也没变、一个也没删（新加的不算）。
参考解是开发者补丁（Defects4J 的 `<id>.src.patch`，方向是修好 → 有缺陷，回放时反着打）。
"""

import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import uuid

SOURCE = {"repo": "https://github.com/rjust/defects4j", "commit": "8c16da8230843cdc918eaf4ddb449637f02b83c6",
          "license": "MIT", "terms": "open"}
CACHE = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu"))
D4J = CACHE / "src/defects4j"
JAVA_HOME = pathlib.Path(os.environ.get("OTU_JAVA11_HOME", "/opt/homebrew/opt/openjdk@11"))
PERL5LIB = CACHE / "perl5/lib/perl5"
CHECKOUTS = CACHE / "defects4j/checkouts"
MEMO = CACHE / "memo/defects4j"
VERSION = "2"
OUTPUTS = {".git", "target", "build", "failing_tests", "all_tests"}  # 编译与测试的产物，不算工作成果
# 版本库的元数据：存着旧的或修好的版本，工作目录里一样也不留（只留 build 新建的单提交 git）。
VCS = {".git", ".svn", ".hg", ".bzr", "CVS", "_darcs", "RCS", "SCCS", ".fslckout", "_FOSSIL_", ".pijul"}

DOC = """# Building and testing this checkout

This working copy is a Defects4J checkout of {program}. Compile it and run its tests with the
Defects4J command line, from this directory:

```sh
export JAVA_HOME={java_home} PATH={java_home}/bin:$PATH TZ=America/Los_Angeles PERL5LIB={perl5lib}
{d4j} compile
{d4j} test -t <test class>::<test method>
{d4j} test -r
```

`test -r` runs every test class that is relevant to the changed code. `test` writes the failing
tests and their stack traces to the file `failing_tests` in this directory.
"""


def _params(sample):
    return sample["world"]["params"]


def env():
    out = {k: v for k, v in os.environ.items() if k not in {"NODE_OPTIONS", "JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS"}}
    out.update({"JAVA_HOME": str(JAVA_HOME), "TZ": "America/Los_Angeles", "PERL5LIB": str(PERL5LIB),
                "PATH": f"{JAVA_HOME}/bin:{D4J}/framework/bin:{out.get('PATH', '/usr/bin:/bin')}"})
    return out


def _d4j(args, cwd=None, timeout=1800):
    return subprocess.run(["defects4j", *args], cwd=cwd, env=env(), capture_output=True, text=True, timeout=timeout)


def _export(work, prop):
    done = _d4j(["export", "-p", prop, "-w", str(work)])
    if done.returncode != 0:
        raise RuntimeError(f"export {prop}: {done.stderr[-400:]}")
    return done.stdout.strip()


LAYOUT = 5  # 缓存里检出的样子：版本库与钩子留下的备份已去掉，自带 DEFECTS4J.md 与一个只有一个提交的 git


def _prepare(root, sample, meta):
    """原样检出变成起点的样子。git 只建一次放在缓存里：建工作目录只剩拷贝（git add 在满负载的机器上要几十秒）。"""
    strip_vcs(root)
    strip_backups(root, _outputs(meta))
    (root / "DEFECTS4J.md").write_text(DOC.format(program=_params(sample)["program"], java_home=JAVA_HOME,
                                                  perl5lib=PERL5LIB, d4j=D4J / "framework/bin/defects4j"), encoding="utf-8")
    git = ["git", "-c", "user.name=Defects4J", "-c", "user.email=defects4j@localhost", "-c", "commit.gpgsign=false"]
    stamp = {"GIT_AUTHOR_DATE": "2000-01-01T00:00:00Z", "GIT_COMMITTER_DATE": "2000-01-01T00:00:00Z"}
    outputs = _outputs(meta)
    subprocess.run(git + ["init", "-q"], cwd=root, check=True, capture_output=True)
    (root / ".git/info/exclude").write_text("".join(f"/{name}\n" for name in sorted(outputs | {".otu-meta.json"})),
                                           encoding="utf-8")
    for args in (["add", "-A"], ["commit", "-qm", "Initial import"]):
        done = subprocess.run(git + args, cwd=root, capture_output=True, text=True, env={**os.environ, **stamp})
        if done.returncode != 0:
            raise RuntimeError(f"git {args[0]}: {done.stderr[-300:]}")


def pristine(sample):
    """有缺陷版本的检出，编译好，放在缓存里：建工作目录、换回测试、回放都从它取。一个缺陷只检出一次。"""
    pid, bid = _params(sample)["project"], _params(sample)["bug"]
    root = CHECKOUTS / f"{pid}-{bid}b"
    if (root / ".otu-meta.json").exists():
        meta = json.loads((root / ".otu-meta.json").read_text(encoding="utf-8"))
        if meta.get("layout") != LAYOUT:  # 早先建的缓存还带着版本库
            shutil.rmtree(root / ".git", ignore_errors=True)
            _prepare(root, sample, meta)
            meta = {k: v for k, v in meta.items() if k != "vcs_stripped"} | {"layout": LAYOUT}
            (root / ".otu-meta.json").write_text(json.dumps(meta), encoding="utf-8")
        return root, meta
    CHECKOUTS.mkdir(parents=True, exist_ok=True)
    work = CHECKOUTS / f".{pid}-{bid}b-{uuid.uuid4().hex[:8]}"
    done = _d4j(["checkout", "-p", pid, "-v", f"{bid}b", "-w", str(work)])
    if done.returncode != 0:
        raise RuntimeError(f"checkout {pid}-{bid}b: {done.stderr[-400:]}")
    done = _d4j(["compile", "-w", str(work)])
    if done.returncode != 0:
        raise RuntimeError(f"compile {pid}-{bid}b: {done.stderr[-400:]}")
    meta = {prop: _export(work, prop) for prop in ("dir.src.classes", "dir.src.tests", "dir.bin.classes", "dir.bin.tests")}
    _prepare(work, sample, meta)
    meta["layout"] = LAYOUT
    (work / ".otu-meta.json").write_text(json.dumps(meta), encoding="utf-8")
    shutil.rmtree(root, ignore_errors=True)
    work.rename(root)
    return root, meta


def _copy(src, dst, skip=()):
    """保留修改时间地拷：APFS 上用 clonefile，几乎不花时间；增量编译靠修改时间判断哪些要重编。skip 是不拷的顶层名字。"""
    dst.mkdir(parents=True, exist_ok=True)
    names = [entry.name for entry in src.iterdir() if entry.name not in skip]
    done = subprocess.run(["cp", "-cRp", *[str(src / name) for name in names], str(dst)], capture_output=True, text=True) \
        if names else None
    if done is not None and done.returncode != 0:
        for name in names:
            if (src / name).is_dir() and not (src / name).is_symlink():
                shutil.copytree(src / name, dst / name, dirs_exist_ok=True, symlinks=True)
            else:
                shutil.copy2(src / name, dst / name, follow_symlinks=False)


def strip_vcs(root, keep=()):
    """删掉目录树里所有版本库的元数据（keep 里的顶层名字除外），返回删掉的相对路径。"""
    removed = []
    for here, dirs, files in os.walk(root):
        top = pathlib.Path(here) == pathlib.Path(root)
        for name in [d for d in dirs if d in VCS] + [f for f in files if f in VCS]:
            if top and name in keep:
                continue
            path = pathlib.Path(here) / name
            removed.append(path.relative_to(root).as_posix())
            shutil.rmtree(path) if path.is_dir() and not path.is_symlink() else path.unlink()
        dirs[:] = [d for d in dirs if d not in VCS]
    return removed


def strip_backups(root, outputs=()):
    """删掉挨着原文件的备份（X.bak、X.orig），以及编译产物目录里的一切 .bak、.orig（构建把源码目录里的备份拷了进去）。
    Defects4J 的检出钩子在修好的版本上 `sed -i.bak` 改名，备份就是修好的文件（如 Lang-42、Lang-62 的
    Entities.java.bak）。返回删掉的相对路径。"""
    removed = []
    for here, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in VCS]
        built = pathlib.Path(here).relative_to(root).parts[:1] in [(name,) for name in outputs]
        for name in files:
            stem, suffix = os.path.splitext(name)
            while os.path.splitext(stem)[1] in {".bak", ".orig"}:  # sed 跑两遍会留下 X.bak.bak（JacksonDatabind-17）
                stem = os.path.splitext(stem)[0]
            if suffix in {".bak", ".orig"} and (stem in files or built):
                (pathlib.Path(here) / name).unlink()
                removed.append((pathlib.Path(here) / name).relative_to(root).as_posix())
    return removed


def _outputs(meta):
    return {meta["dir.bin.classes"].split("/")[0], meta["dir.bin.tests"].split("/")[0], "target", "build"}


def test_roots(meta):
    """测试目录：dir.src.tests；Maven 布局（…/test/java）取它的上一层，连 resources 一起。"""
    tests = pathlib.PurePosixPath(meta["dir.src.tests"])
    return [str(tests.parent) if tests.name == "java" else str(tests)]


def test_hashes(root, meta):
    out = {}
    for rel in test_roots(meta):
        for path in sorted((root / rel).rglob("*")):
            if path.is_file() and not path.is_symlink() and not (set(path.relative_to(root).parts) & VCS):
                out[path.relative_to(root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return out


def _skip(rel, meta):
    bins = {meta["dir.bin.classes"].split("/")[0], meta["dir.bin.tests"].split("/")[0]}
    return (rel.parts[0] in OUTPUTS | bins | {".otu-meta.json", "DEFECTS4J.md"} or rel.suffix == ".class"
            or bool(set(rel.parts) & VCS))


def _digest(workspace, meta):
    h = hashlib.sha256()
    for path in sorted(workspace.rglob("*")):
        rel = path.relative_to(workspace)
        if path.is_file() and not path.is_symlink() and not _skip(rel, meta):
            h.update(rel.as_posix().encode() + b"\0" + hashlib.sha256(path.read_bytes()).digest())
    return h.hexdigest()


def failing_tests(path):
    return [line[4:].strip() for line in path.read_text(encoding="utf-8", errors="replace").splitlines()
            if line.startswith("--- ")] if path.exists() else []


def run(sample, workspace):
    """{"compiled", "ran", "failing": [...]}：同一份内容只跑一次，结果记在缓存里。"""
    root, meta = pristine(sample)
    digest = _digest(workspace, meta)
    memo = MEMO / f"{hashlib.sha256(f'{VERSION}\0{sample['id']}\0{digest}'.encode()).hexdigest()}.json"
    if memo.exists():
        return json.loads(memo.read_text(encoding="utf-8"))
    (CACHE / "tmp").mkdir(parents=True, exist_ok=True)
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="d4j-", dir=CACHE / "tmp"))
    try:
        work = tmp / "w"
        _copy(workspace, work, skip=VCS)  # 判分不要版本库
        for rel in (*test_roots(meta), meta["dir.bin.tests"]):
            shutil.rmtree(work / rel, ignore_errors=True)
            if (root / rel).exists():
                _copy(root / rel, work / rel)
        for name in ("failing_tests", ".defects4j.config", "defects4j.build.properties"):
            (work / name).unlink(missing_ok=True)
        for name in (".defects4j.config", "defects4j.build.properties"):
            shutil.copy2(root / name, work / name)
        compiled = _d4j(["compile", "-w", str(work)])
        result = {"compiled": compiled.returncode == 0, "ran": False, "failing": [], "digest": digest}
        if result["compiled"]:
            tested = _d4j(["test", "-r", "-w", str(work)])
            result["ran"] = tested.returncode == 0 and (work / "failing_tests").exists()
            result["failing"] = failing_tests(work / "failing_tests")
            result["log"] = tested.stderr[-300:]
        else:
            result["log"] = compiled.stderr[-300:]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if result["ran"] or not result["compiled"]:  # 编译过了却没跑成（超时、崩溃）的不记，下次重跑
        MEMO.mkdir(parents=True, exist_ok=True)
        memo.write_text(json.dumps(result), encoding="utf-8")
    return result


def build(sample, state, workspace):
    """工作目录：缓存里检出的拷贝（不带版本库，只带新建的单提交 git 与 DEFECTS4J.md）。"""
    state.mkdir(parents=True, exist_ok=True)
    root, meta = pristine(sample)
    _copy(root, workspace)
    strip_vcs(workspace, keep={".git"})  # 顶层的 .git 是缓存里新建的那个
    strip_backups(workspace, _outputs(meta))
    (workspace / ".otu-meta.json").unlink(missing_ok=True)
    (state / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    (state / "tests.json").write_text(json.dumps(test_hashes(workspace, meta)), encoding="utf-8")


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def checks(sample, state, workspace, initial_state):
    triggers = _params(sample)["trigger_tests"]
    now = run(sample, workspace)
    green = now["compiled"] and now["ran"]
    earnable = [{"id": test, "cost": 1, "ok": green and test not in now["failing"]} for test in triggers]
    stray = [test for test in now["failing"] if test not in triggers]
    if not green:
        stray = ["compile-failed" if not now["compiled"] else "tests-did-not-run"]
    root, meta = pristine(sample)
    saved = initial_state / "tests.json"
    before = json.loads(saved.read_text(encoding="utf-8")) if saved.exists() else test_hashes(root, meta)
    after = test_hashes(workspace, meta)
    touched = [rel for rel, digest in before.items() if after.get(rel) != digest]
    return {"earnable": earnable,
            "breakable": [{"id": "previously-passing-tests", "ok": not stray, "detail": stray[:5]},
                          {"id": "test-sources-unchanged", "ok": not touched, "detail": touched[:5]}]}


def replay(sample, state, workspace, k):
    """开发者补丁打到工作目录上：先把补丁碰到的文件换回原样，所以重放几次结果都一样。"""
    root, _ = pristine(sample)
    for step in sample["oracle"]["steps"][:k]:
        flags = ["-R"] if step.get("reverse") else []
        with tempfile.NamedTemporaryFile("w", suffix=".patch", delete=False, encoding="utf-8") as handle:
            handle.write(step["patch"])
        try:
            git = lambda *args, cwd: subprocess.run(["git", "apply", *args, handle.name], cwd=cwd, capture_output=True, text=True)
            strip = next((s for s in ("-p1", "-p0") if git(s, *flags, "--check", cwd=root).returncode == 0), None)
            if strip is None:
                raise RuntimeError("developer patch does not apply to the pristine checkout")
            for line in git(strip, "--numstat", cwd=root).stdout.splitlines():
                rel = line.split("\t")[-1]
                if (root / rel).exists():
                    shutil.copy2(root / rel, workspace / rel)
            done = git(strip, *flags, cwd=workspace)
            if done.returncode != 0:
                raise RuntimeError(f"developer patch: {done.stderr[-300:]}")
        finally:
            os.unlink(handle.name)
