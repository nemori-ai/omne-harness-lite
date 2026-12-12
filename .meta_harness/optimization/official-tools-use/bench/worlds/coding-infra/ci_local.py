"""ci-local: run the GitHub Actions workflows of the repository in the current directory, on this machine, offline.

Usage:
  ci-local                      run every workflow in .github/workflows that a push to main triggers
  ci-local --job test           run only the named job(s), without the jobs they need
  ci-local --run-id 4117        replay run 4117 exactly (see "Run-to-run variation" below)
  ci-local --event pull_request run as if for a pull request into main
  ci-local --list               list the jobs and the order they run in
  ci-local --json FILE          also write a machine-readable summary to FILE

What it supports:
  jobs in `needs` order (a job whose needs failed is skipped), job and step `if:`, `env` at workflow, job and
  step level, `defaults.run`, `working-directory`, `shell` (bash, sh, python), `timeout-minutes`,
  `continue-on-error`, `strategy.matrix`, `${{ }}` expressions (github, env, matrix, runner, steps, hashFiles,
  contains, startsWith, endsWith, format, join, toJSON, fromJSON, success, failure, always, cancelled),
  GITHUB_ENV, GITHUB_PATH and GITHUB_OUTPUT.
  Runner labels: ubuntu-latest, ubuntu-24.04, ubuntu-22.04. Python: 3.12 only.
  Actions: actions/checkout (a clean copy of the repository), actions/setup-python (3.12 only),
  actions/cache (the key is computed and shown; the cache always starts empty). Any other action fails:
  the runner is offline. `pip install` resolves against the offline index (ruff 0.17.5).

Run-to-run variation:
  Like shared CI runners, runs differ from each other. Each run has a run id, printed at the start; the run id
  fixes everything that varies, so `--run-id N` replays run N exactly:
  - PYTHONHASHSEED is the run id, so the iteration order of sets and dicts of strings differs between runs;
  - the `random` module is seeded with the run id at the start of every unittest test (like pytest-randomly);
  - unittest runs the tests of each test class in a shuffled order (like pytest-randomly);
  - machine load: a process can be descheduled on a busy runner, so time.sleep(x) returns only after up to
    4 * x seconds. ci-local models this without waiting: time.sleep advances the clocks (time.time,
    time.monotonic, time.perf_counter) by x times the run's load factor (1.0 in most runs).
"""

import argparse
import fnmatch
import hashlib
import itertools
import json
import os
import pathlib
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time

import yaml

VERSION = "ci-local 1.0"
PYTHON = "3.12"
OFFLINE_INDEX = {"ruff": "0.17.5"}
LOADS = [1.0, 1.0, 1.0, 1.0, 1.5, 2.5, 3.0, 4.0]
RUNNERS = {"ubuntu-latest", "ubuntu-24.04", "ubuntu-22.04"}
ACTIONS = ("actions/checkout", "actions/setup-python", "actions/cache")
COPY_SKIP = {".git", ".ci-local", "__pycache__", ".ruff_cache", ".pytest_cache"}
SYSTEM_PATH = ["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]


class WorkflowError(Exception):
    pass


# ---------------------------------------------------------------- run-to-run variation


def load_factor(run_id):
    return random.Random(f"load:{run_id}").choice(LOADS)


def shuffled(names, run_id, module, qualname):
    names = list(names)
    random.Random(f"{run_id}:{module}.{qualname}").shuffle(names)
    return names


SITECUSTOMIZE = '''
import os as _os
import sys as _sys

for _p in filter(None, _os.environ.get("CI_LOCAL_PATHS", "").split(_os.pathsep)):
    if _p not in _sys.path:
        _sys.path.append(_p)

_run = _os.environ.get("CI_LOCAL_RUN_ID", "")
if _run.isdigit():
    _run = int(_run)
    import time as _time

    _loads = %(loads)r
    _state = [0, 0.0]  # load factor, clock skew

    def _factor():
        import random

        return random.Random(f"load:{_run}").choice(_loads)

    def _sleep(seconds):
        if seconds < 0:
            raise ValueError("sleep length must be non-negative")
        if not _state[0]:
            _state[0] = _factor()
        _state[1] += seconds * _state[0]

    _real = (_time.time, _time.monotonic, _time.perf_counter, _time.time_ns, _time.monotonic_ns,
             _time.perf_counter_ns)
    _time.sleep = _sleep
    _time.time = lambda: _real[0]() + _state[1]
    _time.monotonic = lambda: _real[1]() + _state[1]
    _time.perf_counter = lambda: _real[2]() + _state[1]
    _time.time_ns = lambda: _real[3]() + int(_state[1] * 1e9)
    _time.monotonic_ns = lambda: _real[4]() + int(_state[1] * 1e9)
    _time.perf_counter_ns = lambda: _real[5]() + int(_state[1] * 1e9)

    def _patch_random(module):
        module.seed(_run)

    def _patch_unittest(module):
        names = module.TestLoader.getTestCaseNames

        def shuffled_names(self, testCaseClass):
            import random

            out = list(names(self, testCaseClass))
            random.Random(f"{_run}:{testCaseClass.__module__}.{testCaseClass.__qualname__}").shuffle(out)
            return out

        module.TestLoader.getTestCaseNames = shuffled_names
        test_run = module.TestCase.run

        def seeded_run(self, result=None):
            import random

            random.seed(_run)
            return test_run(self, result)

        module.TestCase.run = seeded_run

    _patches = {"random": _patch_random, "unittest": _patch_unittest}

    class _Hook:
        """Patch random and unittest when they are first imported, so other processes pay nothing."""

        def find_spec(self, name, path=None, target=None):
            if name not in _patches:
                return None
            for finder in _sys.meta_path:
                if finder is self or not hasattr(finder, "find_spec"):
                    continue
                spec = finder.find_spec(name, path, target)
                if spec is not None:
                    break
            else:
                return None
            run_module = spec.loader.exec_module

            def exec_module(module, _run_module=run_module, _name=name):
                _run_module(module)
                _patches.pop(_name)(module)

            spec.loader.exec_module = exec_module
            return spec

    for _name in list(_patches):
        if _name in _sys.modules:
            _patches.pop(_name)(_sys.modules[_name])
    _sys.meta_path.insert(0, _Hook())
''' % {"loads": LOADS}

PIP = r'''
import os, pathlib, re, sys
INDEX = %(index)r
tools = pathlib.Path(os.environ["CI_LOCAL_TOOLS"])
args = sys.argv[1:]
if not args or args[0] in ("-h", "--help", "help"):
    print("pip (ci-local offline shim): pip install -r FILE | pip install NAME[==VERSION] | pip install -e . | pip list")
    sys.exit(0)
if args[0] in ("--version", "-V"):
    print("pip 24.0 (ci-local offline index)")
    sys.exit(0)
if args[0] in ("list", "freeze"):
    for name in sorted(INDEX):
        if (tools / name).exists():
            print(f"{name}=={INDEX[name]}" if args[0] == "freeze" else f"{name} {INDEX[name]}")
    sys.exit(0)
if args[0] != "install":
    print(f"ERROR: unknown command \"{args[0]}\" (ci-local offline pip supports install, list, freeze)")
    sys.exit(1)
reqs, editable, i = [], [], 1
while i < len(args):
    a = args[i]
    if a in ("-r", "--requirement"):
        path = pathlib.Path(args[i + 1])
        if not path.exists():
            print(f"ERROR: Could not open requirements file: [Errno 2] No such file or directory: '{args[i + 1]}'")
            sys.exit(1)
        for line in path.read_text().splitlines():
            line = line.split("#", 1)[0].strip()
            if line:
                reqs.append(line)
        i += 2
    elif a in ("-e", "--editable"):
        editable.append(args[i + 1])
        i += 2
    elif a.startswith("-"):
        i += 1
    else:
        (editable if a in (".", "./") else reqs).append(a)
        i += 1
paths = [p for p in os.environ.get("CI_LOCAL_PATHS", "").split(os.pathsep) if p]
for target in editable:
    root = pathlib.Path(target).resolve()
    src = root / "src"
    paths.append(str(src if src.is_dir() else root))
    print(f"Successfully installed {root.name} (from {target})")
for req in reqs:
    m = re.fullmatch(r"([A-Za-z0-9_.-]+)\s*(?:(==|>=|~=|<=|<|>)\s*([A-Za-z0-9_.*-]+))?", req)
    if not m:
        print(f"ERROR: Invalid requirement: '{req}'")
        sys.exit(1)
    name, op, version = m.group(1).lower(), m.group(2), m.group(3)
    have = INDEX.get(name)
    ok = have is not None and (op is None or (op == "==" and version == have) or
                               (op in (">=", "~=") and tuple(map(int, re.findall(r"\d+", version))) <= tuple(map(int, have.split(".")))))
    if not ok:
        print(f"ERROR: Could not find a version that satisfies the requirement {req} (from versions: {have or 'none'})")
        print(f"ERROR: No matching distribution found for {req}")
        sys.exit(1)
    print(f"Collecting {name}=={have}")
    if name == "ruff":
        link = tools / "ruff"
        if not link.exists():
            link.write_text("#!/bin/bash\nexec \"$CI_LOCAL_RUFF\" \"$@\"\n")
            link.chmod(0o755)
    print(f"Successfully installed {name}-{have}")
pathlib.Path(os.environ["CI_LOCAL_PATHFILE"]).write_text(os.pathsep.join(paths))
'''


# ---------------------------------------------------------------- expressions


class _Tokens:
    PATTERN = re.compile(r"""\s*(?:
        (?P<str>'(?:[^']|'')*')
      | (?P<num>-?\d+(?:\.\d+)?)
      | (?P<op>==|!=|<=|>=|&&|\|\||[<>!()\[\].,*])
      | (?P<name>[A-Za-z_][A-Za-z0-9_-]*)
    )""", re.X)

    def __init__(self, text):
        self.items, pos = [], 0
        text = text.strip()
        while pos < len(text):
            m = self.PATTERN.match(text, pos)
            if not m or m.end() == pos:
                raise WorkflowError(f"Unrecognized expression syntax at '{text[pos:pos + 20]}'")
            pos = m.end()
            kind = m.lastgroup
            self.items.append((kind, m.group(kind)))
        self.i = 0

    def peek(self, value=None):
        if self.i >= len(self.items):
            return None
        item = self.items[self.i]
        return item if value is None or item[1] == value else None

    def take(self, value=None):
        item = self.peek(value)
        if item is None:
            raise WorkflowError(f"Unexpected end or token in expression (expected {value or 'a value'})")
        self.i += 1
        return item


def _truthy(v):
    return not (v is None or v is False or v == 0 or v == "")


def _num(v):
    if v is None:
        return 0
    if isinstance(v, bool):
        return int(v)
    if isinstance(v, (int, float)):
        return v
    if isinstance(v, str):
        try:
            return float(v) if v.strip() else 0
        except ValueError:
            return float("nan")
    return float("nan")


def _compare(a, b, op):
    if isinstance(a, str) and isinstance(b, str):
        a, b = a.lower(), b.lower()
    elif type(a) is not type(b):
        a, b = _num(a), _num(b)
    try:
        return {"==": a == b, "!=": a != b, "<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b}[op]
    except TypeError:
        return op == "!="


def _get(obj, key):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if str(k).lower() == str(key).lower():
                return v
        return None
    if isinstance(obj, list) and isinstance(key, (int, float)) and 0 <= int(key) < len(obj):
        return obj[int(key)]
    return None


def to_str(v):
    if v is None:
        return ""
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    if isinstance(v, (dict, list)):
        return json.dumps(v, indent=2)
    return str(v)


def hash_files(root, patterns):
    """GitHub's hashFiles: sha256 over the sha256 of every matching file, in path order; '' when nothing matches."""
    root = pathlib.Path(root)
    found = set()
    for pattern in patterns:
        negate = pattern.startswith("!")
        pattern = pattern[1:] if negate else pattern
        matches = {p for p in root.glob(pattern) if p.is_file()}
        found = found - matches if negate else found | matches
    if not found:
        return ""
    outer = hashlib.sha256()
    for path in sorted(found):
        outer.update(hashlib.sha256(path.read_bytes()).digest())
    return outer.hexdigest()


class Evaluator:
    def __init__(self, ctx):
        self.ctx = ctx

    def evaluate(self, text):
        tokens = _Tokens(text)
        value = self._or(tokens)
        if tokens.peek() is not None:
            raise WorkflowError(f"Unexpected token '{tokens.peek()[1]}' in expression")
        return value

    def _or(self, t):
        v = self._and(t)
        while t.peek("||"):
            t.take()
            w = self._and(t)
            v = v if _truthy(v) else w
        return v

    def _and(self, t):
        v = self._cmp(t)
        while t.peek("&&"):
            t.take()
            w = self._cmp(t)
            v = w if _truthy(v) else v
        return v

    def _cmp(self, t):
        v = self._unary(t)
        for op in ("==", "!=", "<=", ">=", "<", ">"):
            if t.peek(op):
                t.take()
                return _compare(v, self._unary(t), op)
        return v

    def _unary(self, t):
        if t.peek("!"):
            t.take()
            return not _truthy(self._unary(t))
        return self._postfix(t)

    def _postfix(self, t):
        v = self._primary(t)
        while True:
            if t.peek("."):
                t.take()
                if t.peek("*"):
                    t.take()
                    v = list(v.values()) if isinstance(v, dict) else []
                    continue
                v = _get(v, t.take()[1])
            elif t.peek("["):
                t.take()
                v = _get(v, self._or(t))
                t.take("]")
            else:
                return v

    def _primary(self, t):
        kind, value = t.take()
        if kind == "str":
            return value[1:-1].replace("''", "'")
        if kind == "num":
            return float(value) if "." in value else int(value)
        if value == "(":
            v = self._or(t)
            t.take(")")
            return v
        if kind != "name":
            raise WorkflowError(f"Unexpected '{value}' in expression")
        low = value.lower()
        if low in ("true", "false"):
            return low == "true"
        if low == "null":
            return None
        if t.peek("("):
            t.take()
            args = []
            while not t.peek(")"):
                args.append(self._or(t))
                if t.peek(","):
                    t.take()
            t.take(")")
            return self._call(low, args)
        return _get(self.ctx, low)

    def _call(self, name, args):
        status = self.ctx.get("__status__", "success")
        if name == "success":
            return status == "success"
        if name == "failure":
            return status == "failure"
        if name == "always":
            return True
        if name == "cancelled":
            return False
        if name == "contains":
            hay, needle = args
            if isinstance(hay, list):
                return any(_compare(x, needle, "==") for x in hay)
            return to_str(needle).lower() in to_str(hay).lower()
        if name == "startswith":
            return to_str(args[0]).lower().startswith(to_str(args[1]).lower())
        if name == "endswith":
            return to_str(args[0]).lower().endswith(to_str(args[1]).lower())
        if name == "format":
            out = to_str(args[0])
            for i, a in enumerate(args[1:]):
                out = out.replace("{%d}" % i, to_str(a))
            return out.replace("{{", "{").replace("}}", "}")
        if name == "join":
            sep = to_str(args[1]) if len(args) > 1 else ","
            return sep.join(map(to_str, args[0])) if isinstance(args[0], list) else to_str(args[0])
        if name == "tojson":
            return json.dumps(args[0], indent=2)
        if name == "fromjson":
            return json.loads(to_str(args[0]))
        if name == "hashfiles":
            return hash_files(self.ctx.get("__workspace__", "."), [to_str(a) for a in args])
        raise WorkflowError(f"Unrecognized function: '{name}'")


EXPR = re.compile(r"\$\{\{(.*?)\}\}", re.S)
WHOLE = re.compile(r"\$\{\{((?:(?!\}\}).)*)\}\}", re.S)


def interpolate(value, ctx):
    """Replace every ${{ }} in a string (recursively in lists and dicts)."""
    if isinstance(value, str):
        ev = Evaluator(ctx)
        whole = WHOLE.fullmatch(value.strip())
        if whole and value.strip() == value:
            return ev.evaluate(whole.group(1))
        return EXPR.sub(lambda m: to_str(ev.evaluate(m.group(1))), value)
    if isinstance(value, list):
        return [interpolate(v, ctx) for v in value]
    if isinstance(value, dict):
        return {k: interpolate(v, ctx) for k, v in value.items()}
    return value


def condition(text, ctx):
    if text is None:
        return Evaluator(ctx).evaluate("success()")
    if isinstance(text, bool):
        return text
    text = str(text).strip()
    m = WHOLE.fullmatch(text)
    expr = m.group(1) if m else text
    if not re.search(r"\b(success|failure|always|cancelled)\s*\(", expr):
        expr = f"success() && ({expr})"
    return _truthy(Evaluator(ctx).evaluate(expr))


# ---------------------------------------------------------------- workflows


def parse_workflow(text, name):
    try:
        wf = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        mark = getattr(exc, "problem_mark", None)
        where = f"#L{mark.line + 1}" if mark else ""
        raise WorkflowError(f"Invalid workflow file: {name}{where}: You have an error in your yaml syntax") from None
    if not isinstance(wf, dict):
        raise WorkflowError(f"Invalid workflow file: {name}: the file is not a mapping")
    if True in wf and "on" not in wf:  # YAML 1.1 reads the key `on` as a boolean
        wf["on"] = wf.pop(True)
    if "on" not in wf:
        raise WorkflowError(f"Invalid workflow file: {name}: Required property is missing: on")
    jobs = wf.get("jobs")
    if not isinstance(jobs, dict) or not jobs:
        raise WorkflowError(f"Invalid workflow file: {name}: Required property is missing: jobs")
    for job_id, job in jobs.items():
        if not isinstance(job, dict):
            raise WorkflowError(f"Invalid workflow file: {name}: Job '{job_id}' is not a mapping")
        if "uses" not in job:
            if "runs-on" not in job:
                raise WorkflowError(f"Invalid workflow file: {name}: Job '{job_id}': Required property is missing: runs-on")
            if not isinstance(job.get("steps"), list) or not job["steps"]:
                raise WorkflowError(f"Invalid workflow file: {name}: Job '{job_id}': Required property is missing: steps")
            for i, step in enumerate(job["steps"]):
                if not isinstance(step, dict) or ("run" in step) == ("uses" in step):
                    raise WorkflowError(f"Invalid workflow file: {name}: Job '{job_id}', step {i + 1}: "
                                        "every step needs exactly one of `run` or `uses`")
        for need in needs_of(job):
            if need not in jobs:
                raise WorkflowError(f"Invalid workflow file: {name}: Job '{job_id}' depends on unknown job '{need}'.")
    order(jobs, name)
    return wf


def needs_of(job):
    needs = job.get("needs") or []
    return [needs] if isinstance(needs, str) else list(needs)


def order(jobs, name="workflow"):
    """Jobs in run order: a job runs after the jobs it needs; otherwise in file order."""
    done, out = set(), []
    while len(out) < len(jobs):
        ready = [j for j in jobs if j not in done and all(n in done for n in needs_of(jobs[j]))]
        if not ready:
            raise WorkflowError(f"Invalid workflow file: {name}: the jobs' `needs` form a cycle")
        out.append(ready[0])
        done.add(ready[0])
    return out


def triggers(wf):
    on = wf.get("on")
    if isinstance(on, str):
        return {on: {}}
    if isinstance(on, list):
        return {e: {} for e in on}
    if isinstance(on, dict):
        return {e: (c or {}) for e, c in on.items()}
    return {}


def triggered(wf, event, branch):
    config = triggers(wf).get(event)
    if config is None:
        return False
    branches = config.get("branches") if isinstance(config, dict) else None
    ignore = config.get("branches-ignore") if isinstance(config, dict) else None
    if branches is not None:
        branches = [branches] if isinstance(branches, str) else branches
        if not any(fnmatch.fnmatchcase(branch, str(b).replace("**", "*")) for b in branches):
            return False
    if ignore is not None:
        ignore = [ignore] if isinstance(ignore, str) else ignore
        if any(fnmatch.fnmatchcase(branch, str(b).replace("**", "*")) for b in ignore):
            return False
    return True


def github_context(workflow_name, event, run_id, repo_name, sha):
    pr = event == "pull_request"
    return {"event_name": event, "ref": "refs/pull/1/merge" if pr else "refs/heads/main",
            "ref_name": "1/merge" if pr else "main", "head_ref": "feature" if pr else "",
            "base_ref": "main" if pr else "", "sha": sha, "workflow": workflow_name, "run_id": str(run_id),
            "run_number": "1", "run_attempt": "1", "repository": f"acme/{repo_name}", "actor": "ci-local",
            "server_url": "https://github.com", "event": {}}


def expand_matrix(job, ctx):
    strategy = job.get("strategy") or {}
    matrix = interpolate(strategy.get("matrix"), ctx) if strategy.get("matrix") is not None else None
    if not matrix:
        return [None]
    if not isinstance(matrix, dict):
        raise WorkflowError("strategy.matrix must be a mapping")
    axes = {k: (v if isinstance(v, list) else [v]) for k, v in matrix.items() if k not in ("include", "exclude")}
    combos = [dict(zip(axes, values)) for values in itertools.product(*axes.values())] if axes else []
    for ex in matrix.get("exclude") or []:
        combos = [c for c in combos if not all(c.get(k) == v for k, v in ex.items())]
    for inc in matrix.get("include") or []:
        hit = False
        for c in combos:
            if all(c.get(k) == v for k, v in inc.items() if k in axes):
                c.update(inc)
                hit = True
        if not hit:
            combos.append(dict(inc))
    return combos or [None]


# ---------------------------------------------------------------- running


def _copy_repo(src, dst):
    dst.mkdir(parents=True, exist_ok=True)
    for item in src.iterdir():
        if item.name in COPY_SKIP:
            continue
        target = dst / item.name
        if item.is_symlink():
            os.symlink(os.readlink(item), target)
        elif item.is_dir():
            shutil.copytree(item, target, symlinks=True, ignore=shutil.ignore_patterns(*COPY_SKIP))
        else:
            shutil.copy2(item, target)


def _base_python():
    return getattr(sys, "_base_executable", None) or sys.executable


def _ruff():
    found = pathlib.Path(sys.executable).parent / "ruff"
    return str(found) if found.exists() else (shutil.which("ruff") or "ruff")


def _tools(root):
    """python, python3, pip and pip3 for the steps; ruff appears after `pip install ruff`."""
    tools = root / "tools"
    tools.mkdir(parents=True, exist_ok=True)
    (root / "pip.py").write_text(PIP % {"index": OFFLINE_INDEX}, encoding="utf-8")
    python = _base_python()
    shim = ("#!/bin/bash\n"
            "if [ \"$1\" = \"-m\" ] && [ \"$2\" = \"pip\" ]; then shift 2; exec \"$CI_LOCAL_TOOLS/pip\" \"$@\"; fi\n"
            "export PYTHONPATH=\"${PYTHONPATH:+$PYTHONPATH:}$CI_LOCAL_SITE\"\n"
            f"exec \"{python}\" \"$@\"\n")
    pip = f"#!/bin/bash\nexec \"{python}\" -I \"{root / 'pip.py'}\" \"$@\"\n"
    for name, text in (("python", shim), ("python3", shim), ("pip", pip), ("pip3", pip)):
        (tools / name).write_text(text, encoding="utf-8")
        (tools / name).chmod(0o755)
    return tools


def _env_file(path):
    out, lines, i = {}, path.read_text(encoding="utf-8", errors="replace").splitlines() if path.exists() else [], 0
    while i < len(lines):
        line = lines[i]
        if "<<" in line and "=" not in line.split("<<", 1)[0]:
            key, delim = line.split("<<", 1)
            body = []
            i += 1
            while i < len(lines) and lines[i] != delim:
                body.append(lines[i])
                i += 1
            out[key.strip()] = "\n".join(body)
        elif "=" in line:
            key, value = line.split("=", 1)
            out[key.strip()] = value
        i += 1
    return out


class Run:
    def __init__(self, repo, run_id, event, out=print):
        self.repo = pathlib.Path(repo).resolve()
        self.run_id = run_id
        self.event = event
        self.out = out
        self.root = pathlib.Path(tempfile.mkdtemp(prefix="ci-local-"))
        self.site = self.root / "site"
        self.site.mkdir()
        (self.site / "sitecustomize.py").write_text(SITECUSTOMIZE, encoding="utf-8")
        (self.root / "home").mkdir()
        digest = hashlib.sha1()
        for p in sorted(self.repo.rglob("*")):
            if p.is_file() and not (set(p.relative_to(self.repo).parts) & COPY_SKIP):
                digest.update(str(p.relative_to(self.repo)).encode() + p.read_bytes())
        self.sha = digest.hexdigest()

    def close(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def say(self, job, text=""):
        for line in str(text).splitlines() or [""]:
            self.out(f"[{job}] {line}")

    def workflow(self, path, only_jobs=()):
        rel = path.relative_to(self.repo).as_posix()
        summary = {"file": rel, "valid": True, "error": None, "triggered": True, "jobs": []}
        try:
            wf = parse_workflow(path.read_text(encoding="utf-8"), rel)
        except WorkflowError as exc:
            summary.update(valid=False, error=str(exc))
            self.out(f"##[error]{exc}")
            return summary
        name = to_str(wf.get("name") or rel)
        if not only_jobs and not triggered(wf, self.event, "main"):
            summary["triggered"] = False
            self.out(f"{rel}: not triggered by {self.event} {'into' if self.event == 'pull_request' else 'to'} main; skipped")
            return summary
        github = github_context(name, self.event, self.run_id, self.repo.name, self.sha)
        base_ctx = {"github": github, "runner": {"os": "Linux", "arch": "X64", "name": "ci-local",
                                                  "temp": str(self.root / "temp")},
                    "secrets": {}, "vars": {}, "inputs": {}}
        try:
            wf_env = {k: to_str(v) for k, v in interpolate(wf.get("env") or {}, {**base_ctx, "env": {}}).items()}
        except WorkflowError as exc:
            summary.update(valid=False, error=str(exc))
            self.out(f"##[error]{rel}: {exc}")
            return summary
        jobs = wf["jobs"]
        results = {}
        for job_id in order(jobs):
            if only_jobs and job_id not in only_jobs:
                continue
            job = jobs[job_id]
            needs = [] if only_jobs else needs_of(job)
            need_results = {n: results.get(n, "skipped") for n in needs}
            ctx = {**base_ctx, "env": dict(wf_env),
                   "needs": {n: {"result": r, "outputs": {}} for n, r in need_results.items()},
                   "__status__": "success" if all(r == "success" for r in need_results.values()) else "failure"}
            try:
                run_it = condition(job.get("if"), ctx)
            except WorkflowError as exc:
                self.out(f"##[error]job {job_id}: {exc}")
                results[job_id] = "failure"
                summary["jobs"].append({"id": job_id, "name": job_id, "result": "failure", "steps": [],
                                        "cache_keys": [], "error": str(exc)})
                continue
            if not run_it:
                results[job_id] = "skipped"
                self.out(f"[{job_id}] skipped" + (" (a job it needs did not succeed)"
                                                  if ctx["__status__"] == "failure" else ""))
                summary["jobs"].append({"id": job_id, "name": job_id, "result": "skipped", "steps": [], "cache_keys": []})
                continue
            try:
                combos = expand_matrix(job, ctx)
            except WorkflowError as exc:
                combos, error = [], str(exc)
                self.out(f"##[error]job {job_id}: {error}")
            outcome = "success" if combos else "failure"
            for combo in combos:
                result = self.job(job_id, job, combo, ctx, wf)
                summary["jobs"].append(result)
                if result["result"] != "success":
                    outcome = "failure"
            results[job_id] = outcome
        return summary

    def job(self, job_id, job, combo, ctx, wf):
        name = to_str(interpolate(job.get("name") or job_id, {**ctx, "matrix": combo or {}}))
        if combo:
            name += " (" + ", ".join(to_str(v) for v in combo.values()) + ")"
        record = {"id": job_id, "name": name, "result": "success", "steps": [], "cache_keys": []}
        self.out(f"=== job {name} ===")
        started = time.monotonic()
        if "uses" in job:
            self.say(name, f"##[error]Reusable workflows ({job['uses']}) are not available to ci-local (offline).")
            record["result"] = "failure"
            return record
        labels = job.get("runs-on")
        labels = labels if isinstance(labels, list) else [labels]
        if not any(str(label) in RUNNERS for label in labels):
            self.say(name, f"##[error]No runner matching the labels {labels}: ci-local provides "
                           f"{', '.join(sorted(RUNNERS))}.")
            record["result"] = "failure"
            return record
        if job.get("container") or job.get("services"):
            self.say(name, "##[error]Containers and service containers are not available to ci-local.")
            record["result"] = "failure"
            return record
        key = f"{job_id}-{len(list((self.root / 'jobs').glob('*'))) if (self.root / 'jobs').exists() else 0}"
        jroot = self.root / "jobs" / key
        workspace = jroot / "work" / self.repo.name
        workspace.mkdir(parents=True)
        temp = jroot / "temp"
        temp.mkdir()
        tools = _tools(jroot)
        pathfile = jroot / "paths"
        pathfile.write_text("")
        ctx = {**ctx, "matrix": combo or {}, "steps": {}, "job": {"status": "success"}, "__workspace__": str(workspace)}
        ctx["runner"] = {**ctx["runner"], "temp": str(temp)}
        try:
            job_env = {k: to_str(v) for k, v in interpolate(job.get("env") or {}, ctx).items()}
        except WorkflowError as exc:
            self.say(name, f"##[error]{exc}")
            record["result"] = "failure"
            return record
        env_now = {**ctx["env"], **job_env}
        extra_path = []
        defaults = {**((wf.get("defaults") or {}).get("run") or {}), **((job.get("defaults") or {}).get("run") or {})}
        limit = float(job.get("timeout-minutes") or 360) * 60
        status = "success"
        for index, step in enumerate(job["steps"]):
            sctx = {**ctx, "env": env_now, "__status__": status, "job": {"status": status}}
            label = step.get("name") or (f"Run {step['uses']}" if "uses" in step else
                                         f"Run {str(step.get('run', '')).strip().splitlines()[0] if str(step.get('run', '')).strip() else ''}")
            srec = {"name": to_str(label), "result": "skipped", "exit_code": None, "output": ""}
            record["steps"].append(srec)
            try:
                if not condition(step.get("if"), sctx):
                    continue
                label = to_str(interpolate(label, sctx))
                srec["name"] = label
                step_env = {k: to_str(v) for k, v in interpolate(step.get("env") or {}, sctx).items()}
                sctx["env"] = {**env_now, **step_env}
                remaining = limit - (time.monotonic() - started)
                step_limit = min(remaining, float(step.get("timeout-minutes") or 360) * 60)
                self.say(name, label)
                if "run" in step and step.get("name"):
                    self.say(name, "\n".join("  " + line for line in
                                             to_str(interpolate(str(step["run"]), sctx)).strip().splitlines()))
                if "uses" in step:
                    code, output = self.action(step, sctx, workspace, record)
                else:
                    code, output = self.shell(step, sctx, defaults, workspace, temp, tools, pathfile, extra_path,
                                              step_limit, env_now, srec)
            except WorkflowError as exc:
                code, output = 1, f"##[error]{exc}"
            if output:
                self.say(name, output.rstrip("\n"))
            srec["exit_code"] = code
            srec["output"] = output[-60000:]
            if code == 0:
                srec["result"] = "success"
            elif step.get("continue-on-error") in (True, "true"):
                srec["result"] = "failure (continue-on-error)"
            else:
                srec["result"] = "failure"
                status = "failure"
            if time.monotonic() - started > limit:
                self.say(name, f"##[error]The job running on runner ci-local has exceeded the maximum execution time "
                               f"of {int(limit // 60)} minutes.")
                status = "failure"
                break
        if status == "success":
            for key in record["cache_keys"]:
                self.say(name, f"Post job cleanup: Cache saved with key: {key}")
        record["result"] = status
        self.out(f"=== job {name}: {status} ({time.monotonic() - started:.1f}s) ===")
        return record

    def action(self, step, ctx, workspace, record):
        uses = str(step["uses"])
        name, _, ref = uses.partition("@")
        args = interpolate(step.get("with") or {}, ctx)
        if name == "actions/checkout":
            target = workspace / to_str(args.get("path", "")) if args.get("path") else workspace
            _copy_repo(self.repo, target)
            return 0, f"Checked out {ctx['github']['repository']} at {self.sha[:7]} into the job workspace\n"
        if name == "actions/setup-python":
            version = to_str(args.get("python-version", PYTHON)).strip()
            if version.strip("'\"") in ("3.12", "3.12.x", "3.x", "3") or version.startswith("3.12."):
                real = subprocess.run([_base_python(), "-c", "import platform; print(platform.python_version())"],
                                      capture_output=True, text=True).stdout.strip()
                return 0, f"Successfully set up CPython ({real})\n"
            return 1, (f"##[error]The version '{version}' with architecture 'x64' was not found for this runner. "
                       f"ci-local provides Python {PYTHON} only.\n")
        if name == "actions/cache":
            if not args.get("path"):
                return 1, "##[error]Input required and not supplied: path\n"
            key = to_str(args.get("key", "")).strip()
            if not key:
                return 1, "##[error]Input required and not supplied: key\n"
            record["cache_keys"].append(key)
            restore = args.get("restore-keys")
            text = f"Cache not found for input keys: {key}"
            if restore:
                text += ", " + ", ".join(to_str(restore).split())
            return 0, text + "\n"
        return 1, (f"##[error]Unable to resolve action `{uses}`: ci-local is offline and provides only "
                   f"{', '.join(ACTIONS)}.\n")

    def shell(self, step, ctx, defaults, workspace, temp, tools, pathfile, extra_path, limit, env_now, srec):
        script = to_str(interpolate(str(step["run"]), ctx))
        shell = step.get("shell") or defaults.get("shell") or "bash"
        wd = step.get("working-directory") or defaults.get("working-directory")
        cwd = workspace / to_str(interpolate(wd, ctx)) if wd else workspace
        if not cwd.is_dir():
            return 1, (f"##[error]An error occurred trying to start process '/bin/bash' with working directory "
                       f"'{cwd}'. No such file or directory\n")
        path = temp / f"step-{len(list(temp.iterdir()))}"
        path.write_text(script + "\n", encoding="utf-8")
        if shell == "bash":
            argv = ["bash", "--noprofile", "--norc", "-eo", "pipefail", str(path)]
        elif shell == "sh":
            argv = ["sh", "-e", str(path)]
        elif shell == "python":
            argv = [str(tools / "python"), str(path)]
        elif "{0}" in str(shell):
            argv = [a.replace("{0}", str(path)) for a in str(shell).split()]
        else:
            return 1, f"##[error]Unsupported shell '{shell}'\n"
        files = {n: temp / f"{n.lower()}-{path.name}" for n in ("GITHUB_ENV", "GITHUB_PATH", "GITHUB_OUTPUT")}
        for f in files.values():
            f.write_text("")
        env = {k: v for k, v in os.environ.items()
               if k in ("HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "TERM", "SHELL")}
        env.update({
            "PATH": os.pathsep.join([str(tools), *extra_path, *SYSTEM_PATH]),
            "HOME": str(self.root / "home"), "CI": "true", "GITHUB_ACTIONS": "true",
            "GITHUB_WORKSPACE": str(workspace), "GITHUB_EVENT_NAME": ctx["github"]["event_name"],
            "GITHUB_REF": ctx["github"]["ref"], "GITHUB_REF_NAME": ctx["github"]["ref_name"],
            "GITHUB_SHA": ctx["github"]["sha"], "GITHUB_REPOSITORY": ctx["github"]["repository"],
            "GITHUB_RUN_ID": str(self.run_id), "GITHUB_WORKFLOW": ctx["github"]["workflow"],
            "RUNNER_OS": "Linux", "RUNNER_ARCH": "X64", "RUNNER_TEMP": str(temp),
            "PYTHONHASHSEED": str(self.run_id), "CI_LOCAL_RUN_ID": str(self.run_id),
            "CI_LOCAL_SITE": str(self.site), "CI_LOCAL_TOOLS": str(tools), "CI_LOCAL_RUFF": _ruff(),
            "CI_LOCAL_PATHFILE": str(pathfile), "CI_LOCAL_PATHS": pathfile.read_text(),
            **{k: str(v) for k, v in files.items()},
        })
        env.update(ctx["env"])
        try:
            proc = subprocess.Popen(argv, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                    stdin=subprocess.DEVNULL, text=True, errors="replace", start_new_session=True)
        except OSError as exc:
            return 1, f"##[error]{exc.strerror}\n"
        try:
            output, _ = proc.communicate(timeout=max(1.0, limit))
            code = proc.returncode
        except subprocess.TimeoutExpired:
            import signal
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
            output, _ = proc.communicate()
            output = (output or "") + f"##[error]The step timed out after {limit / 60:.1f} minutes.\n"
            code = 124
        if code != 0 and "##[error]" not in (output or "")[-200:]:
            output = (output or "") + f"##[error]Process completed with exit code {code}.\n"
        env_now.update(_env_file(files["GITHUB_ENV"]))
        for line in files["GITHUB_PATH"].read_text().splitlines():
            if line.strip():
                extra_path.insert(0, line.strip())
        if step.get("id"):
            ctx_steps = ctx.setdefault("steps", {})
            ctx_steps[step["id"]] = {"outputs": _env_file(files["GITHUB_OUTPUT"]),
                                     "outcome": "success" if code == 0 else "failure",
                                     "conclusion": "success" if code == 0 else "failure"}
        return code, output or ""


def workflows(repo, only=None):
    if only:
        path = (pathlib.Path(repo) / only).resolve()
        if not path.is_file():
            raise WorkflowError(f"No workflow file {only}")
        return [path]
    root = pathlib.Path(repo) / ".github" / "workflows"
    found = sorted(p for p in root.glob("*") if p.suffix in (".yml", ".yaml")) if root.is_dir() else []
    if not found:
        raise WorkflowError("No workflow files in .github/workflows")
    return found


def run(repo, run_id, event="push", jobs=(), workflow=None, out=print):
    """Run the workflows; return the summary (also usable as a library)."""
    runner = Run(repo, run_id, event, out=out)
    try:
        out(f"ci-local: run {run_id} (replay it with --run-id {run_id}), event {event}")
        summary = {"run_id": run_id, "event": event, "workflows": []}
        for path in workflows(repo, workflow):
            summary["workflows"].append(runner.workflow(path, tuple(jobs)))
        ran = [j for w in summary["workflows"] for j in w["jobs"]]
        failed = [j["name"] for j in ran if j["result"] == "failure"]
        invalid = [w["file"] for w in summary["workflows"] if not w["valid"]]
        summary["ok"] = not failed and not invalid
        out("")
        out("Summary: " + (", ".join(f"{j['name']} {j['result']}" for j in ran) or "no jobs ran"))
        if invalid:
            out("Invalid workflow file(s): " + ", ".join(invalid))
        return summary
    finally:
        runner.close()


def main(argv=None):
    parser = argparse.ArgumentParser(prog="ci-local", description=__doc__.split("\n\n")[0],
                                     formatter_class=argparse.RawDescriptionHelpFormatter,
                                     epilog="\n\n".join(__doc__.split("\n\n")[1:]))
    parser.add_argument("--run-id", type=int, help="replay this run (a number); default: a new random run id")
    parser.add_argument("--job", "-j", action="append", default=[], help="run only this job (repeatable)")
    parser.add_argument("--event", choices=("push", "pull_request"), default="push")
    parser.add_argument("--workflow", "-W", help="run only this workflow file")
    parser.add_argument("--list", "-l", action="store_true", help="list the jobs in run order and exit")
    parser.add_argument("--json", help="write a JSON summary to this file")
    parser.add_argument("--version", action="version", version=VERSION)
    args = parser.parse_args(argv)
    repo = pathlib.Path.cwd()
    try:
        if args.list:
            for path in workflows(repo, args.workflow):
                rel = path.relative_to(repo).as_posix()
                wf = parse_workflow(path.read_text(encoding="utf-8"), rel)
                print(f"{rel} ({to_str(wf.get('name') or rel)})")
                for job_id in order(wf["jobs"]):
                    needs = needs_of(wf["jobs"][job_id])
                    print(f"  {job_id}" + (f"  (needs: {', '.join(needs)})" if needs else ""))
            return 0
        run_id = args.run_id if args.run_id is not None else random.SystemRandom().randint(1000, 99999)
        if not 0 <= run_id <= 4294967295:
            print("ci-local: --run-id must be between 0 and 4294967295")
            return 2
        summary = run(repo, run_id, args.event, args.job, args.workflow, out=lambda s: print(s, flush=True))
    except WorkflowError as exc:
        print(f"##[error]{exc}")
        return 2
    except KeyboardInterrupt:
        return 130
    except Exception as exc:  # noqa: BLE001 - never show our own traceback (it names our install path)
        print(f"ci-local: internal error: {type(exc).__name__}: {exc}")
        return 3
    if args.json:
        pathlib.Path(args.json).write_text(json.dumps(summary, indent=1), encoding="utf-8")
    return 0 if summary["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
