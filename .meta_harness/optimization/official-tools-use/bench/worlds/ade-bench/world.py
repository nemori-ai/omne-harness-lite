"""ADE-bench 的 dbt 修错与建模题（dbt-labs/ade-bench，Apache-2.0，钉在 SOURCE 的提交），只取 DuckDB + dbt 变体。

没有业务系统：dbt 项目与 DuckDB 库是工作成果，放进工作目录，agent 用文件与 shell 跑 dbt。来源自带的
dbt MCP 服务不挂成接入点：来源只在 Snowflake 上开它（DuckDB 不支持多个连接同时打开一个库），开了也只给
dbt 命令行那几条命令，与 shell 里的 dbt 重复。

起点照来源的搭建顺序造：拷项目、拷库、跑这道题的 setup.sh。判分照来源的评测顺序：在工作目录的副本里跑
test_setup、灌答案种子、换上这道题的测试、`dbt test --select test_type:singular`，读每条测试的结果。
来源脚本按容器路径写（/app、/tmp、/scripts、/sage……），这里只把这些路径换成本机的位置，不改脚本逻辑。

必经点：起点不过、来源要求必须过的每条 dbt 测试一个。起点已经过的测试转成只能破坏的检查（不许改坏）；
来源库里的原始表，金标准解法与评测都没改动的，也一条不许变。
"""

import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import types

import yaml

# agent 的 Shell 要用 dbt 跑项目；只点名这一个命令，run/deploy.mjs 把它链进 PATH，不交出整个 venv。
AGENT_BIN = ["dbt"]
# 金标准路径机械生成时，模型与配置文件的改动之后接一步重建库（data/mech_gold.py 的 file_diff_path）。
GOLD_TAIL = [{"tool": "Shell", "arguments": {"command": "execute", "intent": "Build the dbt models so the tables reflect the fix", "params": {"script": "dbt run"}}}]

SOURCE = {"repo": "https://github.com/dbt-labs/ade-bench", "commit": "c305600ebf17e7e7c4550bd401b6ddb530beb7c8",
          "license": "Apache-2.0", "terms": "open"}
SRC = pathlib.Path(os.environ.get("OTU_ADE_SRC", pathlib.Path.home() / ".cache/otu/src/ade-bench"))
BIN = pathlib.Path(sys.executable).parent  # 世界 venv：dbt、python3、yq 都在这里
ARGS = ["--db-type=duckdb", "--project-type=dbt"]
TEST_SCRIPTS = ["setup-dbt-test.sh", "run-dbt-test.sh", "seed-schema.sh", "merge_yaml.py", "run_sql.py", "run_sql.sh"]
SKIP_HASH = {"target", "logs"}
TIMEOUT = 900


def _task(sample):
    task_id = sample["world"]["params"]["task_id"]
    return task_id, yaml.safe_load((SRC / "tasks" / task_id / "task.yaml").read_text(encoding="utf-8"))


def variant(task):
    return next(v for v in task.get("variants") or [] if v.get("db_type") == "duckdb" and v.get("project_type") == "dbt")


def _env():
    env = dict(os.environ)
    env["PATH"] = f"{BIN}{os.pathsep}{env.get('PATH', '')}"
    env.update({"DBT_SEND_ANONYMOUS_USAGE_STATS": "false", "DO_NOT_TRACK": "1", "PYTHONNOUSERSITE": "1"})
    env.pop("VIRTUAL_ENV", None)
    return env


_ROOT = re.compile(r"(?<![\w./$~)}-])/(app|tmp|scripts|sage|seeds|tests|solutions)(?![\w.-])")


def localize(text, stage):
    """容器路径换成本机位置：/app 是工作目录本身（脚本都在它下面跑），/tmp 是工作目录里的 .ade-tmp，其余在暂存目录。"""
    def place(match):
        root = match.group(1)
        return {"app": ".", "tmp": ".ade-tmp"}.get(root, f"{stage}/{root}")
    return _ROOT.sub(place, text)


def _copy_localized(src, dest, stage):
    """拷一个目录；脚本（.sh、.py）里的容器路径换掉，别的文件（补丁、SQL、CSV）原样。"""
    if src.is_file():
        dest.parent.mkdir(parents=True, exist_ok=True)
        if src.suffix in (".sh", ".py"):
            dest.write_text(localize(src.read_text(encoding="utf-8"), stage), encoding="utf-8")
            shutil.copymode(src, dest)  # setup.sh 直接调 /scripts/run_sql.sh，要留住可执行位
        else:
            shutil.copy2(src, dest)
        return
    for path in src.rglob("*"):
        if path.is_file():
            _copy_localized(path, dest / path.relative_to(src), stage)


def _stage_scripts(stage):
    for name in TEST_SCRIPTS:
        _copy_localized(SRC / "shared/scripts" / name, stage / "scripts" / name, stage)


def _bash(script, cwd, log):
    (cwd / ".ade-tmp").mkdir(exist_ok=True)
    try:
        done = subprocess.run(["bash", str(script), *ARGS], cwd=cwd, env=_env(), capture_output=True, text=True,
                              timeout=TIMEOUT)
        out = f"$ {script}\n{done.stdout}{done.stderr}\n[exit {done.returncode}]\n"
    except subprocess.TimeoutExpired as exc:
        out = f"$ {script}\n{exc.stdout or ''}{exc.stderr or ''}\n[timeout]\n"
    with open(log, "a", encoding="utf-8") as handle:
        handle.write(out)


def _copytree(src, dest):
    shutil.copytree(src, dest, symlinks=True, ignore=shutil.ignore_patterns(*SKIP_HASH))


def fingerprint(root):
    """工作目录的内容指纹：路径与字节，不含 dbt 每次重写的 target、logs。评测结果只由它决定。"""
    digest = hashlib.sha256()
    for path in sorted(p for p in root.rglob("*") if p.is_file() and p.relative_to(root).parts[0] not in SKIP_HASH):
        digest.update(str(path.relative_to(root)).encode())
        with open(path, "rb") as handle:
            for block in iter(lambda: handle.read(1 << 20), b""):
                digest.update(block)
    return digest.hexdigest()


def objects(db):
    """库里每个表或视图的内容指纹：列名与类型、行数、按行哈希之和（与行序无关）。读不出的记 None。"""
    import duckdb
    if not db.exists():
        return {}
    con = duckdb.connect(str(db), read_only=True)
    try:
        out = {}
        rows = con.execute("select table_schema, table_name from information_schema.tables "
                           "where table_catalog = current_database()").fetchall()
        for schema, table in rows:
            try:
                cols = con.execute("select column_name, data_type from information_schema.columns where table_schema = ? "
                                   "and table_name = ? and table_catalog = current_database() order by ordinal_position",
                                   [schema, table]).fetchall()
                count, total = con.execute(f'select count(*), sum(hash(x))::varchar from (select * from "{schema}"."{table}") x').fetchone()
                out[f"{schema}.{table}"] = [[list(c) for c in cols], count, total]
            except Exception:
                out[f"{schema}.{table}"] = None
        return out
    finally:
        con.close()


def stable_objects(db, runs=3):
    """读几遍都一样的对象指纹；视图里有并列取前 N 这类不定的写法时，每读一遍结果可能不同，这种不收。"""
    reads = [objects(db) for _ in range(runs)]
    return {name: fp for name, fp in reads[0].items() if fp is not None and all(r.get(name) == fp for r in reads[1:])}


def _db(sample):
    _, task = _task(sample)
    return f"{variant(task)['db_name']}.duckdb"


def _generator():
    """来源自己的测试生成器（评测前由来源的 harness 按 solution_seeds 重新生成 AUTO_ 测试）。"""
    stub = types.ModuleType("ade_bench.harness_models")
    stub.SolutionSeedConfig = object
    sys.modules.setdefault("ade_bench", types.ModuleType("ade_bench"))
    sys.modules["ade_bench.harness_models"] = stub
    import importlib.util
    spec = importlib.util.spec_from_file_location("ade_test_generator", SRC / "ade_bench/utils/test_generator.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _stage_tests(task_id, task, stage):
    """照来源 harness._setup_test_env：手写测试原样，AUTO_ 测试按 solution_seeds 重新生成，种子与 test_setup 一并放好。"""
    tests, macros = stage / "tests", stage / "macros"
    tests.mkdir(parents=True)
    task_dir = SRC / "tasks" / task_id
    for path in (task_dir / "tests").iterdir() if (task_dir / "tests").exists() else []:
        if path.is_file() and not path.name.startswith("AUTO_"):
            shutil.copy2(path, tests / path.name)
    if task.get("solution_seeds"):
        gen = _generator()
        for item in task["solution_seeds"]:
            config = types.SimpleNamespace(**{"include_columns": None, "exclude_columns": None, "exclude_tests": None,
                                              "alternates": None, **item})
            gen.generate_solution_tests(config.table_name, tests, config, macros)
    if (task_dir / "seeds").exists():
        shutil.copytree(task_dir / "seeds", stage / "seeds")
    _stage_scripts(stage)
    if task.get("test_setup"):
        (stage / "scripts/test-setup.sh").write_text(localize(f"#!/bin/bash\n{task['test_setup']}\n", stage), encoding="utf-8")


def evaluate(sample, project):
    """在 project 的副本里照来源的评测跑一遍，返回 {"tests": {测试名: 过没过}, "objects": 评测之后库里的对象指纹}。"""
    task_id, task = _task(sample)
    root = pathlib.Path(tempfile.mkdtemp(prefix="otu-ade-eval-"))
    try:
        stage, work = root / "stage", root / "work"
        _copytree(project, work)
        _stage_tests(task_id, task, stage)
        if (stage / "macros").exists():
            (work / "macros").mkdir(exist_ok=True)
            for macro in (stage / "macros").iterdir():
                shutil.copy2(macro, work / "macros" / macro.name)
        runner = stage / "run-tests.sh"
        runner.write_text(localize((SRC / "shared/defaults/run-tests.sh").read_text(encoding="utf-8"), stage), encoding="utf-8")
        _bash(runner, work, root / "eval.log")
        expected = {p.stem for p in (work / "tests").glob("*.sql")}  # 按 db 与项目类型过滤之后真正要跑的测试
        passed = {}
        results = work / "target/run_results.json"
        if results.exists():
            data = json.loads(results.read_text(encoding="utf-8"))
            if data.get("args", {}).get("which") == "test":
                for item in data.get("results", []):
                    name = item["unique_id"].split(".")[-1]
                    passed[name] = item.get("status") == "pass"
        return {"tests": {name: passed.get(name, False) for name in sorted(expected)},
                "objects": objects(work / _db(sample)), "log": (root / "eval.log").read_text(encoding="utf-8")}
    finally:
        shutil.rmtree(root, ignore_errors=True)


def _setup(task_id, workspace, log):
    """照来源 setup_orchestrator：（DuckDB 变体没有迁移）拷 setup.sh 与 setup/ 进项目根，跑完删掉。"""
    task_dir = SRC / "tasks" / task_id
    stage = pathlib.Path(tempfile.mkdtemp(prefix="otu-ade-setup-"))
    try:
        _stage_scripts(stage)
        if (task_dir / "setup").exists():
            _copy_localized(task_dir / "setup", workspace / "setup", stage)
        if (task_dir / "setup.sh").exists():
            _copy_localized(task_dir / "setup.sh", workspace / "setup.sh", stage)
            _bash(workspace / "setup.sh", workspace, log)
        (workspace / "setup.sh").unlink(missing_ok=True)
        shutil.rmtree(workspace / "setup", ignore_errors=True)
    finally:
        shutil.rmtree(stage, ignore_errors=True)


def _solve(task_id, project, log):
    """照来源的 sage agent：solution.sh 与 solutions/ 放到 /sage（这里是暂存目录），在项目根跑。"""
    task_dir = SRC / "tasks" / task_id
    stage = pathlib.Path(tempfile.mkdtemp(prefix="otu-ade-sage-"))
    try:
        _stage_scripts(stage)
        if (task_dir / "solutions").exists():
            _copy_localized(task_dir / "solutions", stage / "sage/solutions", stage)
        _copy_localized(task_dir / "solution.sh", stage / "sage/solution.sh", stage)
        _bash(stage / "sage/solution.sh", project, log)
    finally:
        shutil.rmtree(stage, ignore_errors=True)


def build(sample, state, workspace):
    """起点：项目、库与 setup.sh 之后的样子。顺带在副本上跑起点与金标准两次评测，定必经点与不许动的对象。"""
    task_id, task = _task(sample)
    v = variant(task)
    if v.get("migration_directory"):
        raise ValueError(f"{task_id}: DuckDB variant with a migration is not supported")
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    project = SRC / "shared/projects/dbt" / v["project_name"]
    if project.exists():
        shutil.copytree(project, workspace, dirs_exist_ok=True)
    shutil.copy2(SRC / "shared/databases/duckdb" / f"{v['db_name']}.duckdb", workspace / f"{v['db_name']}.duckdb")
    log = state / "build.log"
    _setup(task_id, workspace, log)
    start = evaluate(sample, workspace)
    gold_root = pathlib.Path(tempfile.mkdtemp(prefix="otu-ade-gold-"))
    try:
        gold_project = gold_root / "work"
        _copytree(workspace, gold_project)
        _solve(task_id, gold_project, log)
        gold_print = fingerprint(gold_project)
        gold = evaluate(sample, gold_project)
    finally:
        shutil.rmtree(gold_root, ignore_errors=True)
    with open(log, "a", encoding="utf-8") as handle:
        handle.write(f"--- start eval\n{start['log']}\n--- gold eval\n{gold['log']}\n")
    raw = set(objects(SRC / "shared/databases/duckdb" / f"{v['db_name']}.duckdb"))
    steady = stable_objects(workspace / f"{v['db_name']}.duckdb")
    untouched = {name: fp for name, fp in start["objects"].items()
                 if name in raw and fp is not None and gold["objects"].get(name) == fp and steady.get(name) == fp}
    plan = {"earnable": [t for t, ok in start["tests"].items() if not ok],
            "guards": [t for t, ok in start["tests"].items() if ok],
            "untouched": untouched,
            "cache": {fingerprint(workspace): _verdict(start), gold_print: _verdict(gold)}}
    (state / "plan.json").write_text(json.dumps(plan, ensure_ascii=False), encoding="utf-8")


def _verdict(result):
    return {"tests": result["tests"], "objects": result["objects"]}


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def checks(sample, state, workspace, initial_state):
    plan = json.loads((initial_state / "plan.json").read_text(encoding="utf-8"))
    now = plan["cache"].get(fingerprint(workspace)) or _verdict(evaluate(sample, workspace))
    earnable = [{"id": f"test/{name}", "cost": 1, "ok": now["tests"].get(name, False)} for name in plan["earnable"]]
    broken = [name for name in plan["guards"] if not now["tests"].get(name, False)]
    stray = [name for name, fp in plan["untouched"].items() if now["objects"].get(name) != fp]
    return {"earnable": earnable,
            "breakable": [{"id": "tests-passing-at-start", "ok": not broken, "detail": broken[:5]},
                          {"id": "untouched-source-tables", "ok": not stray, "detail": stray[:5]}]}


def replay(sample, state, workspace, k):
    """来源的金标准是一个 solution.sh：k ≥ 1 时在工作目录里跑它（sage agent 的做法）。"""
    if k >= 1:
        task_id, _ = _task(sample)
        _solve(task_id, workspace, state / "replay.log")
