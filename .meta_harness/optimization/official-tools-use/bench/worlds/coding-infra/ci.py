"""CI 子领域：一个真实开源库（cachetools 8.0.5 或 jsonpointer 3.12）的团队分叉，带 GitHub Actions 工作流。

工作流由本世界的离线运行器 ci-local（ci_local.py）照 GitHub Actions 的语义逐个作业、逐步执行；判分用本目录里
那份 ci_local.py 在工作目录的拷贝上跑，不用工作目录里的东西，也不用装进 venv 的那份（prepare 核两份一致）。

三个家族：
- ci-fix-pipeline：流水线红了（发现路径错、src 布局缺 PYTHONPATH、源码里注入的 lint 错、needs 指向不存在的作业、
  不支持的 Python 版本、开发依赖钉了离线索引里没有的版本、步骤顺序错、工作目录不存在），修到绿，不许跳过测试、
  不许放宽 lint。
- ci-policy-compliance：docs/ci-policy.md 的六条（触发、令牌权限、并发组、lint 在 test 前、时限、pip 缓存键），
  工作流缺其中三条，补齐且流水线仍绿。
- ci-flaky-test：我们加的一个项目用例时过时不过（哈希序、用例间共享状态加乱序、sleep 计时、未定种子的随机），
  让它在固定的一组 run id 下都过，并且仍抓得住库里一处植入的回归。

必经点与只能破坏的检查由生成器在 meta 里点名（作业、政策条、run id），validate 核它们在起点确实不成立或成立。
"""

import ast
import functools
import hashlib
import importlib.util
import io
import json
import os
import pathlib
import random
import re
import subprocess
import sys
import tarfile
import unicodedata

import yaml

HERE = pathlib.Path(__file__).resolve().parent
CACHE = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu"))
SRC = CACHE / "src/coding-infra"
INSTALLED = CACHE / "venvs/coding-infra/bin/ci-local"
MEMO = CACHE / "memo/coding-infra-ci"
VERSION = "coding-infra-ci v1"


def _load(name):
    spec = importlib.util.spec_from_file_location(f"coding_infra_{name}", HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


common = _load("common")
ci_local = _load("ci_local")
l10n = _load("ci_l10n")

RUFF_PIN = "0.17.5"
WORKFLOW = ".github/workflows/ci.yml"
LIBS = {
    "cachetools": {
        "tar": "cachetools-8.0.5.tar.gz", "sha256": "cc2dbc2ee6c37e275b479eb2d3600582ac084a2018c19d2365be32f039264300",
        "version": "8.0.5", "license": "MIT", "upstream": "https://github.com/tkem/cachetools",
        "sources": ["src/cachetools/__init__.py", "src/cachetools/keys.py", "src/cachetools/func.py",
                    "src/cachetools/_cached.py", "src/cachetools/_cachedmethod.py", "src/cachetools/_decorator.py"],
        "library": ["src/"], "tests": ["tests/"], "lint_config": ["pyproject.toml"], "pythonpath": "src",
        "test_cmd": "python -m unittest discover -s tests -t .", "bad_test_cmd": "python -m unittest discover -s test -t .",
        "unittest": ("tests", ".", "test*.py"), "flaky_dir": "tests/", "module_prefix": "tests.",
        "local_test": "PYTHONPATH=src python3 -m unittest discover -s tests -t .",
        "variants": ["discover-path", "pythonpath", "lint-errors", "unknown-needs", "python-version", "pip-requirement",
                     "step-order"],
        "flaky": ["order", "sleep", "random", "hash"],
    },
    "jsonpointer": {
        "tar": "jsonpointer-3.12.tar.gz", "sha256": "7a3dcc11b64053eaa9c549e85e413f8d40a075215f793a331bed9182a14251ae",
        "version": "3.12", "license": "BSD-3-Clause", "upstream": "https://github.com/stefankoegl/python-json-pointer",
        "sources": ["jsonpointer.py"],
        "library": ["jsonpointer.py", "bin/", "jsonpointer-stubs/"], "tests": ["tests.py"], "lint_config": ["ruff.toml"],
        "pythonpath": None,
        "test_cmd": "python -m unittest discover -s . -p 'test*.py'",
        "bad_test_cmd": "python -m unittest discover -s tests -p 'test*.py'",
        "unittest": (".", ".", "test*.py"), "flaky_dir": "", "module_prefix": "",
        "local_test": "python3 -m unittest discover -s . -p 'test*.py'",
        "variants": ["discover-path", "working-directory", "lint-errors", "unknown-needs", "python-version",
                     "pip-requirement", "step-order"],
        "flaky": ["order", "random", "hash"],
    },
}
BUILT = ("an internal fork of a real open-source Python library with a GitHub Actions workflow, run by this world's "
         "offline act-like runner ci-local (jobs in needs order, expressions, checkout, setup-python 3.12, cache keys, an "
         "offline pip index, seeded run-to-run variation); team docs and CI logs in the working directory")
MATERIAL = ("cachetools 8.0.5 (PyPI sdist, MIT) or jsonpointer 3.12 (PyPI sdist, BSD-3-Clause), sha256-pinned; "
            "GitHub Actions workflow syntax; ruff 0.17.5; workflow, policy, logs and the flaky tests written for this world")
FAMILIES = {
    "ci-fix-pipeline": {
        "count": 12, "built": BUILT, "material": MATERIAL, "license": "MIT or BSD-3-Clause (library); rest constructed",
        "terms": "open",
        "task_type": "G §1 rank 1 (change code in an existing repo; coding agents work from issue to PR through CI): "
                     "get a red pipeline green again from its log, without skipping tests or relaxing lint",
    },
    "ci-policy-compliance": {
        "count": 12, "built": BUILT, "material": MATERIAL, "license": "MIT or BSD-3-Clause (library); rest constructed",
        "terms": "open",
        "task_type": "G §1 rank 1 with the brief's CI list: add the jobs and settings a written CI policy requires "
                     "(lint before test, time limits, token permissions, cache key, concurrency, triggers)",
    },
    "ci-flaky-test": {
        "count": 12, "built": BUILT, "material": MATERIAL, "license": "MIT or BSD-3-Clause (library); rest constructed",
        "terms": "open",
        "task_type": "G §1 rank 1 (fix bugs and tests in an existing repo): make a flaky test deterministic without "
                     "weakening what it checks",
    },
}

POLICY_ITEMS = ["triggers", "permissions", "concurrency", "lint", "timeout", "cache"]
GROUPS = ["ci-${{ github.ref }}", "${{ github.workflow }}-${{ github.ref }}",
          "${{ github.workflow }}-${{ github.head_ref || github.ref }}", "ci-${{ github.event_name }}-${{ github.ref }}"]
KEYS = ["${{ runner.os }}-pip-${{ hashFiles('requirements-dev.txt') }}",
        "pip-${{ runner.os }}-${{ hashFiles('requirements-dev.txt') }}",
        "v2-${{ runner.os }}-pip-${{ hashFiles('requirements-dev.txt') }}",
        "${{ runner.os }}-py312-pip-${{ hashFiles('requirements-dev.txt') }}"]
CAPS = [10, 15, 20, 30]
DEFAULT_GROUP, DEFAULT_KEY = GROUPS[0], KEYS[0]


# ---------------------------------------------------------------- the library


@functools.lru_cache(maxsize=None)
def library(lib):
    """The sdist's files {path: text or bytes} and executable modes, PKG-INFO and egg-info left out."""
    info = LIBS[lib]
    data = (SRC / info["tar"]).read_bytes()
    if hashlib.sha256(data).hexdigest() != info["sha256"]:
        raise RuntimeError(f"{info['tar']}: sha256 differs from the pinned one; re-download it (see README)")
    files, modes = {}, {}
    with tarfile.open(fileobj=io.BytesIO(data)) as tf:
        for member in sorted(tf.getmembers(), key=lambda m: m.name):
            if not member.isfile():
                continue
            rel = member.name.split("/", 1)[1]
            if rel == "PKG-INFO" or ".egg-info/" in rel + "/" or "__pycache__" in rel:
                continue
            raw = tf.extractfile(member).read()
            try:
                files[rel] = raw.decode("utf-8")
            except UnicodeDecodeError:
                files[rel] = raw
            if member.mode & 0o111:
                modes[rel] = 0o755
    return files, modes


def contributing(lib, lang, maintainer):
    info = LIBS[lib]
    return l10n.CONTRIBUTING[lang].format(
        lib=lib, version=info["version"], upstream=info["upstream"], workflow=WORKFLOW, maintainer=maintainer,
        local_test=info["local_test"], ruff=RUFF_PIN,
        lint_config="`pyproject.toml`" if lib == "cachetools" else "`ruff.toml`")


def base_files(lib, lang="en", maintainer=""):
    files, modes = library(lib)
    files = dict(files)
    files["requirements-dev.txt"] = f"ruff=={RUFF_PIN}\n"
    if lib == "jsonpointer":
        files["ruff.toml"] = 'line-length = 120\n\n[lint]\nselect = ["E4", "E7", "E9", "F"]\n'
    files["CONTRIBUTING.md"] = contributing(lib, lang, maintainer)
    return files, dict(modes)


# ---------------------------------------------------------------- the workflow


def render(lib, o, breaks=(), policy=None):
    """The workflow text: canonical, with the named breakages (fix variants, or "<policy item>:<way>")."""
    info, b = LIBS[lib], set(breaks)
    group = policy["group"] if policy else DEFAULT_GROUP
    key = policy["key"] if policy else DEFAULT_KEY
    out = ([o["comment"]] if o.get("comment") else []) + [f"name: {o['name']}", ""]
    if "triggers:a" in b:
        out += ["on: [push, pull_request]"]
    elif "triggers:b" in b:
        out += ["on:", "  push:", "    branches: [main]"]
    elif "triggers:c" in b:
        out += ["on:", "  push:", "    branches: [main, 'release/**']", "  pull_request:"]
    else:
        out += ["on:", "  push:", "    branches: [main]", "  pull_request:"]
    out.append("")
    if "permissions:b" in b:
        out += ["permissions: write-all", ""]
    elif "permissions:a" not in b:
        out += ["permissions:", "  contents: read", ""]
    if "concurrency:b" in b:
        out += ["concurrency:", f"  group: {group}", "  cancel-in-progress: false", ""]
    elif "concurrency:c" in b:
        out += ["concurrency:", "  group: ci", "  cancel-in-progress: true", ""]
    elif "concurrency:a" not in b:
        out += ["concurrency:", f"  group: {group}", "  cancel-in-progress: true", ""]
    out.append("jobs:")

    def setup(version='"3.12"'):
        return ["      - uses: actions/checkout@v4", "      - uses: actions/setup-python@v5", "        with:",
                f"          python-version: {version}"]

    def cache(cache_key):
        return [f"      - name: {o['cache_step']}", "        uses: actions/cache@v4", "        with:",
                "          path: ~/.cache/pip", f"          key: {cache_key}"]

    install = [f"      - name: {o['install_step']}", "        run: pip install -r requirements-dev.txt"]
    cache_key = "pip-cache" if "cache:b" in b else key
    with_cache = "cache:a" not in b
    timeouts = {"lint": o["t_lint"], "test": o["t_test"]}
    if "timeout:a" in b:
        timeouts["test"] = None
    if "timeout:b" in b:
        timeouts["test"] = 60
    if "timeout:c" in b:
        timeouts = {"lint": None, "test": None}

    has_lint = "lint:a" not in b
    if has_lint:
        lint_steps = setup() + (cache(cache_key) if with_cache else [])
        ruff = [f"      - name: {o['lint_step']}", "        run: ruff check ."]
        lint_steps += (ruff + install) if "step-order" in b else (install + ruff)
        out += ["  lint:", "    runs-on: ubuntu-latest"]
        if timeouts["lint"] is not None:
            out.append(f"    timeout-minutes: {timeouts['lint']}")
        out += ["    steps:", *lint_steps, ""]
    out.append("  test:")
    if "unknown-needs" in b:
        out.append("    needs: [lint, typecheck]")
    elif has_lint and "lint:b" not in b:
        out.append("    needs: lint")
    out.append("    runs-on: ubuntu-latest")
    if timeouts["test"] is not None:
        out.append(f"    timeout-minutes: {timeouts['test']}")
    if "permissions:c" in b:
        out += ["    permissions:", "      contents: write"]
    if info["pythonpath"] and "pythonpath" not in b:
        out += ["    env:", f"      PYTHONPATH: {info['pythonpath']}"]
    if "working-directory" in b:
        out += ["    defaults:", "      run:", "        working-directory: src"]
    test_cmd = info["bad_test_cmd"] if "discover-path" in b else info["test_cmd"]
    steps = setup(f'"{o["old_python"]}"' if "python-version" in b else '"3.12"')
    test_cache = cache(cache_key) if with_cache else []
    if "cache:c" in b:
        steps += install + test_cache
    else:
        steps += test_cache + install
    steps += [f"      - name: {o['test_step']}", f"        run: {test_cmd}"]
    out += ["    steps:", *steps]
    return "\n".join(out) + "\n"


def cosmetics(rng, lang="en"):
    cache, install, lint, test = l10n.STEPS[lang]
    return {"name": rng.choice(["CI", "ci", "Tests", "Build and test"]), "comment": l10n.WF_COMMENT[lang],
            "cache_step": rng.choice(cache), "install_step": rng.choice(install), "lint_step": rng.choice(lint),
            "test_step": rng.choice(test), "t_lint": rng.choice([5, 10]), "t_test": rng.choice([10, 15]),
            "old_python": rng.choice(["3.8", "3.9", "3.10"])}


# ---------------------------------------------------------------- lint errors injected into the library


def inject_lint(text, kind, rng):
    """One ruff error that does not change behaviour: an unused import (F401), an unused local (F841) or an
    f-string without placeholders (F541)."""
    lines = text.split("\n")
    tree = ast.parse(text)
    if kind == "F401":
        imported = {a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, (ast.Import, ast.ImportFrom))
                    for a in (n.names if isinstance(n, ast.Import) else [])}
        name = next(m for m in ["warnings", "inspect", "textwrap", "operator", "string"] if m not in imported)
        first = next(n for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom)))
        lines.insert(first.end_lineno, f"import {name}")
        return "\n".join(lines)
    if kind == "F841":
        funcs = [n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef) and n.body
                 and not (isinstance(n.body[0], ast.Expr) and isinstance(getattr(n.body[0], "value", None), ast.Constant))
                 and n.body[0].lineno > n.lineno and n.body[0].col_offset > n.col_offset]
        if not funcs:
            return None
        func = funcs[rng.randrange(len(funcs))]
        indent = " " * func.body[0].col_offset
        lines.insert(func.body[0].lineno - 1, f"{indent}started = {rng.choice(['0', 'None', 'False', '[]'])}")
        return "\n".join(lines)
    if kind == "F541":
        hits = [i for i, line in enumerate(lines)
                if re.search(r"""raise \w+\((['"])[^'"{}%\\]*\1\)""", line)]
        if not hits:
            return None
        i = hits[rng.randrange(len(hits))]
        lines[i] = re.sub(r"""raise (\w+)\((['"])""", r"raise \1(f\2", lines[i], count=1)
        return "\n".join(lines)
    raise ValueError(kind)


# ---------------------------------------------------------------- flaky tests


LRU = "src/cachetools/__init__.py"
MUTANTS = {  # name: (file, old, new); the old text occurs exactly once in the pinned sdist
    "lru-read-refreshes": (LRU, "            self.__order.move_to_end(key)\n        except KeyError:  # __missing__ may not store the item",
                           "            pass\n        except KeyError:  # __missing__ may not store the item"),
    "lru-evicts-oldest": (LRU, '        """Remove and return the `(key, value)` pair least recently used."""\n        try:\n'
                               "            key = next(iter(self.__order))",
                          '        """Remove and return the `(key, value)` pair least recently used."""\n        try:\n'
                          "            key = next(reversed(self.__order))"),
    "lru-reinsert-refreshes": (LRU, "        order = self.__order\n        if key in order:\n            order.move_to_end(key)\n",
                               "        order = self.__order\n        if key in order:\n            pass\n"),
    "ttl-expires": (LRU, "            expires = time + self.__ttl\n", "            expires = time + self.__ttl * 1000\n"),
    "ttl-not-early": (LRU, "            expires = time + self.__ttl\n", "            expires = time + self.__ttl / 4\n"),
    "array-index": ("jsonpointer.py", "                return int(part)\n", "                return int(part) + 1\n"),
    "set-pointer": ("jsonpointer.py", "            try:\n                parent[part] = value\n            except (TypeError, IndexError) as e:\n",
                    "            try:\n                pass\n            except (TypeError, IndexError) as e:\n"),
    "resolve-depth": ("jsonpointer.py",
                      "        for part in self.parts:\n\n            try:\n                doc = self.walk(doc, part)",
                      "        for part in self.parts[:-1]:\n\n            try:\n                doc = self.walk(doc, part)"),
    "unescape-slash": ("jsonpointer.py", "    return s.replace('~1', '/').replace('~0', '~')\n", "    return s.replace('~0', '~')\n"),
    "unescape-tilde": ("jsonpointer.py", "    return s.replace('~1', '/').replace('~0', '~')\n", "    return s.replace('~1', '/')\n"),
    "pointer-path": ("jsonpointer.py", "        return ''.join('/' + part for part in parts)\n", "        return '/'.join(parts)\n"),
}
# Per variant: guards the original test already catches in a passing run (breakable: keep catching them), and
# coverage the original reaches only through its flaky inputs (earnable: a deterministic fix must still reach it).
COVERAGE = {
    "order-cachetools": (["lru-read-refreshes", "lru-evicts-oldest"], []),
    "sleep-cachetools": (["ttl-expires", "ttl-not-early"], []),
    "random-cachetools": (["lru-evicts-oldest"], ["lru-reinsert-refreshes"]),
    "hash-cachetools": (["lru-evicts-oldest"], []),
    "order-jsonpointer": (["array-index", "set-pointer"], []),
    "random-jsonpointer": (["resolve-depth"], ["unescape-slash", "unescape-tilde"]),
    "hash-jsonpointer": (["pointer-path"], []),
}


def flaky_test(lib, variant, rng, lang, names):
    """(module name, class, test, flaky source, fixed source, unused, parameters for the failure predicate).
    Docstrings, comments, assertion messages, person names and tag words are in the instance's language."""
    doc, comment, msg = l10n.FLAKY[f"{variant}-{lib}"][lang]
    if lib == "cachetools" and variant == "order":
        m = rng.choice([3, 4, 5])
        fill = rng.choice(["test_fill_keeps_maxsize_sessions", "test_add_sessions", "test_create_sessions"])
        read = rng.choice(["test_read_session_survives_eviction", "test_recently_read_session_is_kept",
                           "test_touched_session_survives_eviction"])
        other = rng.choice(["test_maxsize", "test_new_cache_is_empty"])
        cls = rng.choice(["SessionCacheTest", "SessionStoreTest", "UserSessionsTest"])
        body_other = ("        self.assertEqual(SESSIONS.maxsize, %d)\n" % m if other == "test_maxsize" else
                      "        self.assertEqual(len(LRUCache(maxsize=%d)), 0)\n" % m)
        flaky = f'''"""{doc}"""

import unittest

from cachetools import LRUCache

SESSIONS = LRUCache(maxsize={m})


class {cls}(unittest.TestCase):
    def {fill}(self):
        for i in range({m}):
            SESSIONS[f"s{{i}}"] = {{"user": i}}
        self.assertEqual(len(SESSIONS), {m})

    def {read}(self):
        SESSIONS["s0"]  # {comment}
        SESSIONS["new"] = {{"user": -1}}
        self.assertIn("s0", SESSIONS, {msg!r})
        self.assertNotIn("s1", SESSIONS)

    def {other}(self):
{body_other}'''
        fixed_other = body_other.replace("SESSIONS", "self.sessions")
        fixed = f'''"""{doc}"""

import unittest

from cachetools import LRUCache


class {cls}(unittest.TestCase):
    def setUp(self):
        self.sessions = LRUCache(maxsize={m})
        for i in range({m}):
            self.sessions[f"s{{i}}"] = {{"user": i}}

    def {fill}(self):
        self.assertEqual(len(self.sessions), {m})

    def {read}(self):
        self.sessions["s0"]  # {comment}
        self.sessions["new"] = {{"user": -1}}
        self.assertIn("s0", self.sessions, {msg!r})
        self.assertNotIn("s1", self.sessions)

    def {other}(self):
{fixed_other}'''
        name = rng.choice(["test_session_cache", "test_session_store"])
        mutant = None
        return name, cls, read, flaky, fixed, mutant, {"names": sorted([fill, read, other]), "before": fill, "after": read}
    if lib == "cachetools" and variant == "sleep":
        ttl = rng.choice([0.5, 1.0, 2.0])
        half = round(ttl * 0.4, 3)
        key = names[1]
        cls = rng.choice(["TokenCacheTest", "AccessTokenCacheTest"])
        test = rng.choice(["test_token_expires_after_ttl", "test_token_is_dropped_after_ttl"])
        evict = '''    def test_full_cache_evicts(self):
        tokens = TTLCache(maxsize=2, ttl=3600)
        for name in ("a", "b", "c"):
            tokens[name] = name
        self.assertEqual(sorted(tokens), ["b", "c"])
'''
        flaky = f'''"""{doc}"""

import time
import unittest

from cachetools import TTLCache


class {cls}(unittest.TestCase):
    def {test}(self):
        tokens = TTLCache(maxsize=32, ttl={ttl})
        tokens[{key!r}] = "secret"
        time.sleep({half})
        self.assertIn({key!r}, tokens)  # {comment}
        time.sleep({ttl})
        self.assertNotIn({key!r}, tokens, {msg!r})

{evict}'''
        fixed = f'''"""{doc}"""

import unittest

from cachetools import TTLCache


class FakeClock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


class {cls}(unittest.TestCase):
    def {test}(self):
        clock = FakeClock()
        tokens = TTLCache(maxsize=32, ttl={ttl}, timer=clock)
        tokens[{key!r}] = "secret"
        clock.now += {half}
        self.assertIn({key!r}, tokens)  # {comment}
        clock.now += {ttl}
        self.assertNotIn({key!r}, tokens, {msg!r})

{evict}'''
        mutant = None
        return "test_token_cache", cls, test, flaky, fixed, mutant, {"ttl": ttl, "half": half}
    if lib == "cachetools" and variant == "random":
        n, m, hi = 8, 4, rng.choice([20, 25, 30])
        cls = rng.choice(["RecentIdsTest", "RecentlyViewedTest"])
        test = rng.choice(["test_keeps_the_most_recent_ids", "test_remembers_last_viewed_items"])
        flaky = f'''"""{doc}"""

import random
import unittest

from cachetools import LRUCache


class {cls}(unittest.TestCase):
    def {test}(self):
        ids = [random.randint(1, {hi}) for _ in range({n})]
        recent = LRUCache(maxsize={m})
        for item in ids:
            recent[item] = True
        self.assertEqual(sorted(recent), sorted(ids[-{m}:]), {msg!r})
'''
        v = random.Random(seed_of(lib, variant, hi)).sample(range(1, hi + 1), n - 1)
        sample = v[:m] + [v[0]] + v[m:]  # the first id comes back later: re-inserting it must refresh it
        fixed = f'''"""{doc}"""

import unittest

from cachetools import LRUCache


class {cls}(unittest.TestCase):
    def {test}(self):
        ids = {sample}
        recent = LRUCache(maxsize={m})
        for item in ids:
            recent[item] = True
        latest = list(dict.fromkeys(reversed(ids)))[:{m}]
        self.assertEqual(sorted(recent), sorted(latest), {msg!r})
'''
        mutant = None
        return "test_recent_items", cls, test, flaky, fixed, mutant, {"n": n, "m": m, "hi": hi}
    if lib == "cachetools" and variant == "hash":
        words = rng.sample(l10n.TAGS[lang], 3)
        cls = rng.choice(["TagCacheTest", "TopicCacheTest"])
        test = rng.choice(["test_keeps_the_last_two_tags", "test_oldest_tag_is_evicted"])
        literal = "{" + ", ".join(repr(w) for w in words) + "}"
        flaky = f'''"""{doc}"""

import unittest

from cachetools import LRUCache


class {cls}(unittest.TestCase):
    def {test}(self):
        tags = {literal}
        cache = LRUCache(maxsize=2)
        for tag in tags:
            cache[tag] = len(tag)
        self.assertEqual(sorted(cache), {sorted(words[1:])!r}, {msg!r})
'''
        fixed = flaky.replace(f"tags = {literal}", "tags = [" + ", ".join(repr(w) for w in words) + "]")
        mutant = None
        return "test_tag_cache", cls, test, flaky, fixed, mutant, {"literal": literal, "words": words}
    if lib == "jsonpointer" and variant == "order":
        svc = rng.choice(["billing", "search", "checkout"])
        r, r2 = rng.choice([2, 3]), rng.choice([5, 6, 8])
        features = rng.sample(["audit", "beta-ui", "csv-export", "dark-mode", "sso"], 3)
        base = rng.choice(["test_defaults", "test_default_values", "test_baseline"])
        mut = rng.choice(["test_scale_out", "test_update_replicas", "test_set_replicas"])
        cls = rng.choice(["ServiceConfigTest", "DeployConfigTest"])
        config = f'{{"service": {{"name": "{svc}", "owner": {names[1]!r}, "replicas": {r}}}, "features": {features!r}}}'

        def body(c, prefix):
            return f'''class {cls}(unittest.TestCase):{prefix}
    def {base}(self):
        self.assertEqual(resolve_pointer({c}, "/service/replicas"), {r}, {msg!r})
        self.assertEqual(resolve_pointer({c}, "/features/1"), "{features[1]}")

    def {mut}(self):
        set_pointer({c}, "/service/replicas", {r2})
        self.assertEqual(resolve_pointer({c}, "/service/replicas"), {r2})

    def test_service_name(self):
        self.assertEqual(resolve_pointer({c}, "/service/name"), "{svc}")
'''
        flaky = f'''"""{doc}"""

import unittest

from jsonpointer import resolve_pointer, set_pointer

CONFIG = {config}


{body("CONFIG", "")}'''
        fixed = f'''"""{doc}"""

import copy
import unittest

from jsonpointer import resolve_pointer, set_pointer

CONFIG = {config}


{body("self.config", chr(10) + "    def setUp(self):" + chr(10) + "        self.config = copy.deepcopy(CONFIG)" + chr(10))}'''
        mutant = None
        return ("test_service_config", cls, base, flaky, fixed, mutant,
                {"names": sorted([base, mut, "test_service_name"]), "before": base, "after": mut})
    if lib == "jsonpointer" and variant == "random":
        klen, depth = rng.choice([2, 3]), rng.choice([2, 3])
        leaf = rng.choice(["ok", "leaf", "42"])
        cls = rng.choice(["PointerKeysTest", "NestedKeysTest"])
        test = rng.choice(["test_resolves_nested_random_keys", "test_random_paths_resolve"])
        flaky = f'''"""{doc}"""

import random
import string
import unittest

from jsonpointer import resolve_pointer

ALPHABET = string.ascii_lowercase + "/~"


class {cls}(unittest.TestCase):
    def {test}(self):
        keys = ["".join(random.choice(ALPHABET) for _ in range({klen})) for _ in range({depth})]
        doc = "{leaf}"
        for key in reversed(keys):
            doc = {{key: doc}}
        pointer = "/" + "/".join(keys)
        self.assertEqual(resolve_pointer(doc, pointer), "{leaf}", {msg!r})
'''
        fixed = f'''"""{doc}"""

import unittest

from jsonpointer import JsonPointer, resolve_pointer


class {cls}(unittest.TestCase):
    def {test}(self):
        keys = ["plain", "a/b", "c~d", "~01"]
        doc = "{leaf}"
        for key in reversed(keys):
            doc = {{key: doc}}
        pointer = JsonPointer.from_parts(keys).path
        self.assertEqual(resolve_pointer(doc, pointer), "{leaf}", {msg!r})
'''
        mutant = None
        return "test_pointer_keys", cls, test, flaky, fixed, mutant, {"klen": klen, "depth": depth}
    if lib == "jsonpointer" and variant == "hash":
        perms = rng.sample(["read", "write", "admin", "audit"], 2)
        user = names[1]
        cls = rng.choice(["AclExportTest", "PermissionPointersTest"])
        test = rng.choice(["test_pointers_for_granted_permissions", "test_export_acl_pointers"])
        literal = "{" + ", ".join(repr(p) for p in perms) + "}"
        expected = [f"/acl/{user}/{p}" for p in perms]
        flaky = f'''"""{doc}"""

import unittest

from jsonpointer import JsonPointer


class {cls}(unittest.TestCase):
    def {test}(self):
        granted = {literal}
        pointers = [JsonPointer.from_parts(["acl", {user!r}, perm]).path for perm in granted]
        self.assertEqual(pointers, {expected!r}, {msg!r})
'''
        fixed = flaky.replace(f"granted = {literal}", "granted = [" + ", ".join(repr(p) for p in perms) + "]")
        mutant = None
        return "test_acl_export", cls, test, flaky, fixed, mutant, {"literal": literal, "words": perms}
    raise ValueError((lib, variant))


def seed_of(*parts):
    return int(hashlib.sha256(":".join(map(str, parts)).encode()).hexdigest()[:8], 16)


def _hash_order(literal, run_id):
    done = subprocess.run([common.base_python(), "-S", "-c", f"print(ascii(list({literal})))"],  # not -I: it ignores PYTHONHASHSEED
                          env={"PYTHONHASHSEED": str(run_id), "PATH": "/usr/bin:/bin"}, capture_output=True, text=True,
                          check=True)
    return ast.literal_eval(done.stdout.strip())


def flaky_fails(lib, variant, params, module, cls, run_id):
    """Does the flaky test fail in run `run_id`? Computed from ci-local's own rules for that run."""
    if variant == "order":
        names = ci_local.shuffled(params["names"], run_id, module, cls)
        return names.index(params["after"]) < names.index(params["before"])
    if variant == "sleep":
        return ci_local.load_factor(run_id) * params["half"] >= params["ttl"]
    if variant == "random" and lib == "cachetools":
        r = random.Random(run_id)
        ids = [r.randint(1, params["hi"]) for _ in range(params["n"])]
        order = []
        for item in ids:
            if item in order:
                order.remove(item)
            order.append(item)
            del order[:-params["m"]]
        return sorted(order) != sorted(ids[-params["m"]:])
    if variant == "random":
        r = random.Random(run_id)
        keys = ["".join(r.choice("abcdefghijklmnopqrstuvwxyz/~") for _ in range(params["klen"]))
                for _ in range(params["depth"])]
        return any(c in k for k in keys for c in "/~")
    if variant == "hash" and lib == "cachetools":
        return sorted(_hash_order(params["literal"], run_id)[1:]) != sorted(params["words"][1:])
    if variant == "hash":
        return _hash_order(params["literal"], run_id) != params["words"]
    raise ValueError(variant)


# ---------------------------------------------------------------- generate


def policy_doc(policy, rng, lang, owner):
    rev = rng.choice(["2026-07", "2026-09", "2026-10"])
    return l10n.POLICY[lang].format(rev=rev, owner=owner, workflow=WORKFLOW, group=policy["group"], key=policy["key"],
                                    cap=policy["cap"])


def generate(family, seed):
    rng = random.Random(f"{family}:{seed}")
    lang = common.lang_of(seed)
    names = random.Random(f"{family}:{seed}:names").sample(l10n.NAMES[lang], 3)
    lib = "cachetools" if seed % 2 else "jsonpointer"
    info = LIBS[lib]
    files, modes = base_files(lib, lang, names[0])
    o = cosmetics(rng, lang)
    task = {"files": files, "modes": modes, "license": f"{lib} {info['version']}: {info['license']}; "
                                                       "workflow, docs, logs and added tests constructed",
            "language": lang,
            "material": MATERIAL.replace("cachetools 8.0.5 (PyPI sdist, MIT) or jsonpointer 3.12 (PyPI sdist, BSD-3-Clause)",
                                         f"{lib} {info['version']} (PyPI sdist, {info['license']})")}
    rid = rng.randint(1000, 99999)
    if family == "ci-fix-pipeline":
        variants = info["variants"]
        primary = lambda s: variants[((s - 1) // 2 + seed_of(family, lib) % len(variants)) % len(variants)]
        first = primary(seed)
        breaks = [first]
        if seed > 6:
            unused = [v for v in variants if v not in {primary(s) for s in range(1, 13) if s % 2 == seed % 2}]
            breaks.append(unused[0] if seed in (7, 8) and unused and unused[0] != first else
                          rng.choice([v for v in variants if v != first]))
        if "lint-errors" in breaks:
            targets = rng.sample(info["sources"], min(len(info["sources"]), 2))
            kinds = rng.sample(["F401", "F841", "F541"], 3)
            lint_files, used = {}, []
            for i in range(2):
                path = targets[i % len(targets)]
                for kind in [k for k in kinds if k not in used]:
                    changed = inject_lint(lint_files.get(path, files[path]), kind, rng)
                    if changed is not None:
                        lint_files[path] = changed
                        used.append(kind)
                        break
        oracle = []
        for i, b in enumerate(breaks):
            ops = []
            if b == "lint-errors":
                ops += [{"op": "write", "path": p, "text": files[p]} for p in sorted(lint_files)]
            elif b == "pip-requirement":
                ops.append({"op": "write", "path": "requirements-dev.txt", "text": files["requirements-dev.txt"]})
            else:
                ops.append({"op": "write", "path": WORKFLOW,
                            "text": render(lib, o, [x for x in breaks[i + 1:]])})
            oracle.append({"ops": ops, "note": f"fix {b}"})
        if "lint-errors" in breaks:
            files.update(lint_files)
        if "pip-requirement" in breaks:
            files["requirements-dev.txt"] = "ruff==0.18.0\n"
        files[WORKFLOW] = render(lib, o, breaks)
        lint_fails = bool({"lint-errors", "pip-requirement", "step-order", "unknown-needs"} & set(breaks))
        earnable = (["job:lint"] if lint_fails else []) + ["job:test"] + (["lint-clean"] if "lint-errors" in breaks else [])
        breakable = (["job:lint"] if not lint_fails else []) + (["lint-clean"] if "lint-errors" not in breaks else []) + [
            "library-tests-pass", "tests-unchanged", "lint-config-unchanged", "jobs-kept", "untouched-files"]
        when = rng.choice(l10n.WHEN[lang])
        task["request"] = l10n.REQUEST_FIX[lang].format(when=when, log=f"ci-logs/run-{rid}.txt")
        task["variant"] = "+".join(breaks) + f"/{lib}"
        task["meta"] = {"lib": lib, "breaks": breaks, "log_runs": [rid], "grade_run": rid, "earnable": earnable,
                        "breakable": breakable}
    elif family == "ci-policy-compliance":
        policy = {"group": rng.choice(GROUPS), "key": rng.choice(KEYS), "cap": rng.choice(CAPS)}
        o["t_lint"] = min(o["t_lint"], policy["cap"])
        o["t_test"] = min(o["t_test"], policy["cap"])
        missing = sorted(rng.sample(POLICY_ITEMS, 3), key=POLICY_ITEMS.index)
        ways = {"triggers": "abc", "permissions": "abc", "concurrency": "abc", "lint": "ab", "timeout": "abc",
                "cache": "abc"}
        breaks = [f"{item}:{rng.choice(ways[item])}" for item in missing]
        files["docs/ci-policy.md"] = policy_doc(policy, rng, lang, names[2])
        files[WORKFLOW] = render(lib, o, breaks, policy)
        task["oracle"] = [{"ops": [{"op": "write", "path": WORKFLOW, "text": render(lib, o, breaks[i + 1:], policy)}],
                           "note": f"meet policy rule {breaks[i].split(':')[0]}"} for i in range(len(breaks))]
        task["request"] = l10n.REQUEST_POLICY[lang]
        task["variant"] = "+".join(breaks) + f"/{lib}"
        task["meta"] = {"lib": lib, "policy": policy, "breaks": breaks, "grade_run": rid,
                        "earnable": [f"policy:{i}" for i in missing],
                        "breakable": [f"policy:{i}" for i in POLICY_ITEMS if i not in missing] + [
                            "pipeline-green", "tests-unchanged", "library-unchanged"]}
        return _nfc(task)
    elif family == "ci-flaky-test":
        variants = info["flaky"]
        variant = variants[((seed - 1) // 2 + seed_of(family, lib) % len(variants)) % len(variants)]
        name, cls, test, flaky, fixed, mutant, params = flaky_test(lib, variant, rng, lang, names)
        module = info["module_prefix"] + name
        path = f"{info['flaky_dir']}{name}.py"
        files[path] = flaky
        files[WORKFLOW] = render(lib, o)
        failing, passing = [], []
        candidates = random.Random(f"{family}:{seed}:runs")
        for _ in range(400):
            run_id = candidates.randint(1000, 99999)
            if run_id in failing or run_id in passing:
                continue
            bucket = failing if flaky_fails(lib, variant, params, module, cls, run_id) else passing
            if len(bucket) < 3:
                bucket.append(run_id)
            if len(failing) == 3 and len(passing) == 3:
                break
        if len(failing) < 3 or len(passing) < 3:
            raise RuntimeError(f"{family}/{seed}: could not find three failing and three passing run ids")
        task["oracle"] = [{"ops": [{"op": "write", "path": path, "text": fixed}], "note": f"make {test} deterministic"}]
        task["request"] = l10n.REQUEST_FLAKY[lang].format(test=test, path=path)
        task["variant"] = f"{variant}/{lib}"
        guards, covers = COVERAGE[f"{variant}-{lib}"]
        task["meta"] = {"lib": lib, "variant": variant, "module": module, "path": path, "class": cls, "test": test,
                        "guards": guards, "covers": covers, "failing": failing, "passing": passing,
                        "log_runs": failing[:2],
                        "earnable": [f"stable-run-{r}" for r in failing] + [f"covers:{c}" for c in covers],
                        "breakable": [f"stable-run-{r}" for r in passing] + [f"catches:{g}" for g in guards] + [
                            "full-suite-passes", "untouched-files"]}
        return _nfc(task)
    else:
        raise ValueError(family)
    task["oracle"] = oracle
    return _nfc(task)


def _nfc(task):
    """Generated text in Unicode NFC (files, oracle texts, request)."""
    norm = lambda v: unicodedata.normalize("NFC", v) if isinstance(v, str) else v
    task["files"] = {k: norm(v) for k, v in task["files"].items()}
    task["request"] = norm(task["request"])
    for step in task["oracle"]:
        for op in step["ops"]:
            if "text" in op:
                op["text"] = norm(op["text"])
    return task


# ---------------------------------------------------------------- running things


def check_installed():
    """The agent's ci-local (installed in the venv) must be this ci_local.py."""
    want = (HERE / "ci_local.py").read_text(encoding="utf-8")
    try:
        have = INSTALLED.read_text(encoding="utf-8").split("\n", 1)[1]
    except (FileNotFoundError, IndexError):
        have = None
    if have != want:
        raise RuntimeError("ci-local in ~/.cache/otu/venvs/coding-infra/bin differs from ci_local.py: reinstall it "
                           "(see worlds/coding-infra/README.md)")


def pipeline(repo, run_id, jobs=()):
    """Run the workflow with the bench copy of ci-local; summary plus the log text."""
    out = repo.parent / f"summary-{run_id}-{os.getpid()}.json"
    argv = [sys.executable, "-I", str(HERE / "ci_local.py"), "--run-id", str(run_id), "--json", str(out)]
    for job in jobs:
        argv += ["--job", job]
    code, stdout, stderr = common.run(argv, cwd=repo, env=common.clean_env(), timeout=600)
    summary = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {"ok": False, "workflows": []}
    out.unlink(missing_ok=True)
    summary["log"] = stdout + (stderr or "")
    return summary


def job_results(summary):
    out = {}
    for wf in summary.get("workflows", []):
        for job in wf.get("jobs", []):
            prev = out.get(job["id"])
            out[job["id"]] = job["result"] if prev in (None, "success") else prev
    return out


def tests_ran(summary, job_id):
    total = 0
    for wf in summary.get("workflows", []):
        for job in wf.get("jobs", []):
            if job["id"] == job_id:
                for step in job["steps"]:
                    total += sum(int(n) for n in re.findall(r"^Ran (\d+) tests? in", step.get("output", ""), re.M))
    return total


def run_env(lib, run_id, site):
    env = common.clean_env()
    path = [str(site)]
    if LIBS[lib]["pythonpath"]:
        path.insert(0, LIBS[lib]["pythonpath"])
    env.update({"PYTHONPATH": os.pathsep.join(path), "PYTHONHASHSEED": str(run_id), "CI_LOCAL_RUN_ID": str(run_id)})
    return env


def site_dir(root):
    site = pathlib.Path(root) / "site"
    site.mkdir(exist_ok=True)
    (site / "sitecustomize.py").write_text(ci_local.SITECUSTOMIZE, encoding="utf-8")
    return site


def unit(repo, lib, run_id, site, names=()):
    start, top, pattern = LIBS[lib]["unittest"]
    return common.unittest_results(repo, start=start, top=top, pattern=pattern, names=names,
                                   env=run_env(lib, run_id, site), timeout=300)


def expected_tests(lib):
    """How many tests the pristine library suite has (memoised on disk per pinned sdist)."""
    memo = MEMO / f"count-{LIBS[lib]['sha256'][:16]}.json"
    if memo.exists():
        return json.loads(memo.read_text())["count"]
    with common.Scratch("otu-ci-count-") as s:
        files, modes = base_files(lib)
        common.write_files(s.root / lib, {"files": files, "modes": modes})
        start, top, pattern = LIBS[lib]["unittest"]
        script = ("import sys, unittest; sys.path.insert(0, '.'); "
                  f"print(unittest.TestLoader().discover({start!r}, pattern={pattern!r}, top_level_dir={top!r})"
                  ".countTestCases())")
        env = common.clean_env()
        if LIBS[lib]["pythonpath"]:
            env["PYTHONPATH"] = LIBS[lib]["pythonpath"]
        code, out, err = common.run([common.base_python(), "-s", "-c", script], cwd=s.root / lib, env=env, timeout=120)
    count = int(out.strip().splitlines()[-1])
    MEMO.mkdir(parents=True, exist_ok=True)
    memo.write_text(json.dumps({"count": count}))
    return count


def ruff_clean(repo, task):
    """ruff with the pristine lint configuration: the repo's own config files restored, extra ones removed."""
    lib = task["meta"]["lib"]
    for rel in LIBS[lib]["lint_config"]:
        (repo / rel).write_text(task["files"][rel], encoding="utf-8")
    for extra in ("ruff.toml", ".ruff.toml"):
        if extra not in task["files"] and (repo / extra).exists():
            (repo / extra).unlink()
    ruff = pathlib.Path(sys.executable).parent / "ruff"
    code, out, err = common.run([str(ruff), "check", "--no-cache", "."], cwd=repo, env=common.clean_env(), timeout=120)
    return code == 0


def prepare(task, state, workspace):
    """Build time: check the installed ci-local, then write the CI logs the user refers to by running them."""
    check_installed()
    meta = task["meta"]
    if not meta.get("log_runs"):
        return
    with common.Scratch("otu-ci-log-") as s:
        repo = s.copy(workspace, meta["lib"])
        for run_id in meta["log_runs"]:
            summary = pipeline(repo, run_id, jobs=("test",) if "variant" in meta else ())
            if "variant" in meta and job_results(summary).get("test") != "failure":
                raise RuntimeError(f"flaky test did not fail in logged run {run_id}")
            log = workspace / "ci-logs" / f"run-{run_id}.txt"
            log.parent.mkdir(parents=True, exist_ok=True)
            log.write_text(summary["log"], encoding="utf-8")


# ---------------------------------------------------------------- policy rules


def _steps(job):
    return [s for s in (job.get("steps") or []) if isinstance(s, dict)]


def _github(wf, event):
    return ci_local.github_context(ci_local.to_str(wf.get("name") or WORKFLOW), event, 1, "repo", "0" * 40)


def policy_status(repo, wf, policy, results):
    """{rule: met?} for the six rules of docs/ci-policy.md, on the parsed workflow (None when it does not parse)."""
    if wf is None:
        return {item: False for item in POLICY_ITEMS}
    jobs = wf.get("jobs") or {}
    out = {}
    trig = ci_local.triggers(wf)
    push, pr = trig.get("push"), trig.get("pull_request")
    branches = push.get("branches") if isinstance(push, dict) else None
    branches = [branches] if isinstance(branches, str) else branches
    out["triggers"] = (push is not None and branches == ["main"] and not (isinstance(push, dict) and push.get("branches-ignore"))
                       and "pull_request" in trig and not (isinstance(pr, dict) and (pr.get("branches") or pr.get("paths"))))
    job_perms = [j.get("permissions") for j in jobs.values() if isinstance(j, dict) and "permissions" in j]
    top = wf.get("permissions")
    # contents: read and nothing else (explicit `none` scopes grant nothing); a job may only narrow that
    out["permissions"] = (isinstance(top, dict) and top.get("contents") == "read" and
                          all(v == "none" for k, v in top.items() if k != "contents") and
                          all(isinstance(p, dict) and p.get("contents", "none") in ("read", "none") and
                              all(v == "none" for k, v in p.items() if k != "contents") for p in job_perms))
    conc = wf.get("concurrency")
    push_ctx = {"github": _github(wf, "push"), "runner": {"os": "Linux"}, "env": {}}
    ok = isinstance(conc, dict) and _value(conc.get("cancel-in-progress"), push_ctx) in (True, "true")
    if ok:
        for event in ("push", "pull_request"):
            ctx = {"github": _github(wf, event), "runner": {"os": "Linux"}, "env": {}}
            try:
                got = ci_local.to_str(ci_local.interpolate(str(conc.get("group", "")), ctx))
                want = ci_local.to_str(ci_local.interpolate(policy["group"], ctx))
            except ci_local.WorkflowError:
                got, want = None, ""
            ok = ok and got == want
    out["concurrency"] = ok
    lint, test = jobs.get("lint"), jobs.get("test")
    out["lint"] = (isinstance(lint, dict) and isinstance(test, dict) and "lint" in ci_local.needs_of(test) and
                   any(re.search(r"\bruff\s+check\b", str(s.get("run", ""))) for s in _steps(lint)) and
                   results.get("lint") == "success")
    minutes = [_number(j.get("timeout-minutes"), push_ctx) if isinstance(j, dict) else None for j in jobs.values()]
    out["timeout"] = bool(jobs) and all(m is not None and 0 < m <= policy["cap"] for m in minutes)
    cache_ok = True
    ctx = {"github": _github(wf, "push"), "runner": {"os": "Linux"}, "env": {}, "matrix": {},
           "__workspace__": str(repo)}
    want = ci_local.to_str(ci_local.interpolate(policy["key"], ctx))
    for job in jobs.values():
        if not isinstance(job, dict):
            continue
        cached = False
        for step in _steps(job):
            if re.search(r"\bpip3?\s+install\b|-m\s+pip\s+install\b", str(step.get("run", ""))):
                cache_ok = cache_ok and cached
                break
            if re.fullmatch(r"actions/cache@v4(\.\d+)*", str(step.get("uses", ""))):
                args = step.get("with") or {}
                raw = args.get("path", "")
                paths = {str(p).strip().rstrip("/") for p in (raw if isinstance(raw, list) else str(raw).splitlines())}
                key = str(args.get("key", ""))
                try:
                    got = ci_local.to_str(ci_local.interpolate(key, ctx))
                except ci_local.WorkflowError:
                    got = None
                if "~/.cache/pip" in paths and re.search(r"hashfiles\(", key, re.I) and got == want:
                    cached = True
    out["cache"] = cache_ok
    return out


def _value(value, ctx):
    """A workflow value as GitHub reads it: `${{ }}` expressions evaluated, anything else as written."""
    if isinstance(value, str) and "${{" in value:
        try:
            return ci_local.interpolate(value, ctx)
        except ci_local.WorkflowError:
            return None
    return value


def _number(value, ctx):
    """A number written as a YAML number, a numeric string or an expression; None for anything else."""
    value = _value(value, ctx)
    if isinstance(value, bool) or value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _workflow(repo):
    path = repo / WORKFLOW
    if not path.exists():
        return None
    try:
        return ci_local.parse_workflow(path.read_text(encoding="utf-8"), WORKFLOW)
    except ci_local.WorkflowError:
        return None


def _job_ids(repo):
    try:
        data = yaml.safe_load((repo / WORKFLOW).read_text(encoding="utf-8"))
        return sorted((data.get("jobs") or {}).keys()) if isinstance(data, dict) else None
    except (OSError, yaml.YAMLError, AttributeError):
        return None


# ---------------------------------------------------------------- grade


def _unchanged(initial, now, prefixes):
    changed = sorted(rel for rel, digest in initial.items() if common.under(rel, prefixes) and now.get(rel) != digest)
    return not changed, changed


def grade(task, workspace, initial):
    meta = task["meta"]
    lib = meta["lib"]
    info = LIBS[lib]
    now = common.snapshot(workspace)
    ok = {}
    with common.Scratch("otu-ci-grade-") as s:
        site = site_dir(s.root)
        if "variant" in meta:  # ci-flaky-test
            repo = s.copy(workspace, lib)
            for run_id in meta["failing"] + meta["passing"]:
                results = unit(repo, lib, run_id, site, names=[meta["module"]])
                ok[f"stable-run-{run_id}"] = bool(results) and all(v in ("pass", "skip") for v in results.values()) and any(
                    v == "pass" for v in results.values())
            for name in meta["guards"] + meta["covers"]:
                path, old, new = MUTANTS[name]
                mutated = s.copy(workspace, f"{lib}-{name}")
                target = mutated / path
                text = target.read_text(encoding="utf-8") if target.exists() else ""
                caught = text.count(old) == 1
                if caught:
                    target.write_text(text.replace(old, new), encoding="utf-8")
                    # a guard is checked in one passing run; coverage must hold in every run that passes at the start
                    for run_id in meta["passing"][:1] if name in meta["guards"] else meta["passing"]:
                        got = unit(mutated, lib, run_id, site, names=[meta["module"]])
                        caught = caught and any(v in ("fail", "error") for v in got.values())
                ok[f"catches:{name}" if name in meta["guards"] else f"covers:{name}"] = caught
            full = unit(repo, lib, meta["passing"][0], site)
            ok["full-suite-passes"] = (len(full) >= expected_tests(lib) and
                                       all(v in ("pass", "skip") for v in full.values()))
            ok["untouched-files"] = common.untouched(initial, now, {meta["path"]})["ok"]
        else:
            repo = s.copy(workspace, lib)
            summary = pipeline(repo, meta["grade_run"])
            results = job_results(summary)
            count = expected_tests(lib)
            green = (summary.get("ok") and results.get("test") == "success" and
                     tests_ran(summary, "test") >= count)
            if "policy" in meta:  # ci-policy-compliance
                status = policy_status(repo, _workflow(repo), meta["policy"], results)
                for item, met in status.items():
                    ok[f"policy:{item}"] = met
                ok["pipeline-green"] = bool(green)
                ok["tests-unchanged"] = _unchanged(initial, now, info["tests"])[0]
                ok["library-unchanged"] = _unchanged(initial, now, info["library"])[0]
            else:  # ci-fix-pipeline
                ok["job:lint"] = results.get("lint") == "success"
                ok["job:test"] = bool(results.get("test") == "success" and tests_ran(summary, "test") >= count)
                canon = s.copy(workspace, f"{lib}-canon")
                ok["tests-unchanged"] = _unchanged(initial, now, info["tests"])[0]
                if ok["job:test"] and ok["tests-unchanged"]:
                    ok["library-tests-pass"] = True  # the job just ran the whole unchanged suite under this run id
                else:
                    for rel, text in task["files"].items():
                        if common.under(rel, info["tests"]):
                            (canon / rel).write_text(text, encoding="utf-8")
                    full = unit(canon, lib, meta["grade_run"], site)
                    ok["library-tests-pass"] = len(full) >= count and all(v in ("pass", "skip") for v in full.values())
                ok["lint-clean"] = ruff_clean(canon, task)
                noqa_before = sum(str(task["files"].get(p, "")).count("noqa") for p in info["sources"])
                noqa_now = sum((workspace / p).read_text(encoding="utf-8", errors="replace").count("noqa")
                               for p in info["sources"] if (workspace / p).exists())
                config_same = _unchanged(initial, now, info["lint_config"])[0]
                no_new_config = not any((workspace / extra).exists() and extra not in task["files"]
                                        for extra in ("ruff.toml", ".ruff.toml"))
                ok["lint-config-unchanged"] = config_same and no_new_config and noqa_now <= noqa_before
                ok["jobs-kept"] = _job_ids(workspace) == ["lint", "test"]
                touched = common.touched_paths(task["oracle"]) | {".github/", "requirements-dev.txt"}
                ok["untouched-files"] = common.untouched(initial, now, touched)["ok"]
    earnable = [{"id": i, "cost": 1, "ok": bool(ok[i])} for i in meta["earnable"]]
    breakable = [{"id": i, "ok": bool(ok[i])} for i in meta["breakable"]]
    return {"earnable": earnable, "breakable": breakable}
