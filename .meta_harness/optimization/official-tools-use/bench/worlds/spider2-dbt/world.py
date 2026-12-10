"""Spider 2.0-DBT 的 dbt 项目题（xlang-ai/Spider2 的 spider2-dbt，MIT，钉在 SOURCE 的提交）。

没有业务系统：每道题是一个跑在 DuckDB 上的 dbt 项目，原样放进工作目录，agent 用文件与 shell 跑 dbt。

必经点照来源的评测机械推出：来源 evaluate.py 用 duckdb_match 把结果库里的每张「条件表」与金标准库比，
这里一张条件表一个必经点，判法就调来源 eval_utils.py 里的 duckdb_match 本身（只传这一张表）。
起点就已经与金标准相符的条件表不计分，转成只能破坏的检查。另一条只能破坏的检查是「别的表不许变」：
起点库里金标准没有改动的表与视图，内容（列、行数、行哈希之和）要与起点相同；起点项目原样跑一次
dbt run 就会变的（依赖时钟或随机数的模型）不算在内。

来源没有金标准 SQL 或模型，只有金标准终态库，所以回放是把金标准库里的条件表逐张拷进工作目录的库：
它验的是判据（每张表拷进来就算做到、拷完全部 d = 0、不碰别的表），不是一条解题路径。
"""

import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import types

# agent 的 Shell 要用 dbt 跑项目；只点名这一个命令，run/deploy.mjs 把它链进 PATH，不交出整个 venv。
AGENT_BIN = ["dbt"]

SOURCE = {"repo": "https://github.com/xlang-ai/Spider2", "commit": "cafb867313aab4e674652054198f383cf4018943",
          "license": "MIT", "terms": "open",
          "data": {"DBT_start_db.zip": "143d0d4f6410f233a8969a27b4295695a4d7f3f7381143922bbc4486381c4375",
                   "dbt_gold.zip": "0e351c524f7b8619881171d2ede80be274e7bbbe329566ed2775d8b6cd443fdc"}}
SRC = pathlib.Path(os.environ.get("OTU_SPIDER2_SRC", pathlib.Path.home() / ".cache/otu/src/Spider2/spider2-dbt"))
BIN = pathlib.Path(sys.executable).parent
TIMEOUT = 900


def _eval_utils():
    """来源的 eval_utils.py：顶上 import 了 google.cloud.bigquery（只给 BigQuery 题用），这里给它一个空模块。"""
    for name in ("google", "google.cloud", "google.cloud.bigquery"):
        sys.modules.setdefault(name, types.ModuleType(name))
    sys.modules["google"].cloud = sys.modules["google.cloud"]
    sys.modules["google.cloud"].bigquery = sys.modules["google.cloud.bigquery"]
    spec = importlib.util.spec_from_file_location("spider2_eval_utils", SRC / "evaluation_suite/eval_utils.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def evaluation(instance_id):
    for line in (SRC / "evaluation_suite/gold/spider2_eval.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip() and json.loads(line)["instance_id"] == instance_id:
            return json.loads(line)["evaluation"]
    raise KeyError(instance_id)


def _params(sample):
    return sample["world"]["params"]


def _gold_db(sample):
    return SRC / "evaluation_suite/gold" / _params(sample)["instance_id"] / _params(sample)["gold_db"]


def _tables(sample):
    """条件表与来源给它的比较参数：[(表, 列下标, 是否忽略行序)]。"""
    p = evaluation(_params(sample)["instance_id"])["parameters"]
    tabs = p["condition_tabs"]
    cols = p.get("condition_cols") or [[]] * len(tabs)
    orders = p.get("ignore_orders") or [False] * len(tabs)
    return list(zip(tabs, cols, orders))


def matches(db, gold, table, cols, ignore_order, utils=None):
    utils = utils or _eval_utils()
    try:
        return utils.duckdb_match(str(db), str(gold), condition_tabs=[table], condition_cols=[cols],
                                  ignore_orders=[ignore_order]) == 1
    except Exception:  # 来源 evaluate.py 把比对时的异常一律记作 0 分
        return False


def objects(db):
    """库里每个表或视图的内容指纹：列名与类型、行数、按行哈希之和（与行序无关）。读不出的记 None。"""
    import duckdb
    if not pathlib.Path(db).exists():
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


def _env():
    env = dict(os.environ)
    env["PATH"] = f"{BIN}{os.pathsep}{env.get('PATH', '')}"
    env.update({"DBT_SEND_ANONYMOUS_USAGE_STATS": "false", "DO_NOT_TRACK": "1"})
    env.pop("VIRTUAL_ENV", None)
    return env


def _volatile(workspace, db_name, log):
    """起点项目原样 dbt run 一次之后内容变了的对象：依赖时钟、随机数的模型，agent 重跑 dbt 时它们本来就会变。"""
    root = pathlib.Path(tempfile.mkdtemp(prefix="otu-spider2-probe-"))
    try:
        work = root / "work"
        shutil.copytree(workspace, work, symlinks=True)
        commands = [["dbt", "deps"]] if (work / "packages.yml").exists() and not (work / "dbt_packages").exists() else []
        for command in commands + [["dbt", "run"]]:
            try:
                done = subprocess.run(command, cwd=work, env=_env(), capture_output=True, text=True, timeout=TIMEOUT)
                text = f"$ {' '.join(command)}\n{done.stdout}{done.stderr}\n[exit {done.returncode}]\n"
            except subprocess.TimeoutExpired:
                text = f"$ {' '.join(command)}\n[timeout]\n"
            with open(log, "a", encoding="utf-8") as handle:
                handle.write(text)
        return objects(work / db_name)
    finally:
        shutil.rmtree(root, ignore_errors=True)


def build(sample, state, workspace):
    """工作目录是来源的项目目录（含起点库）原样；判据要用的起点事实算好存进状态目录。"""
    instance_id, db_name = _params(sample)["instance_id"], _params(sample)["db"]
    state.mkdir(parents=True, exist_ok=True)
    shutil.copytree(SRC / "examples" / instance_id, workspace, symlinks=True, dirs_exist_ok=True)
    gold, db = _gold_db(sample), workspace / db_name
    utils = _eval_utils()
    met = {t: matches(db, gold, t, c, o, utils) for t, c, o in _tables(sample)}
    start, final = stable_objects(db), objects(gold)
    rerun = _volatile(workspace, db_name, state / "build.log")
    conditions = {f"main.{t}".lower() for t in met}
    untouched = {name: fp for name, fp in start.items()
                 if final.get(name) == fp and name.lower() not in conditions
                 and rerun.get(name, fp) == fp}
    plan = {"earnable": [t for t, ok in met.items() if not ok], "guards": [t for t, ok in met.items() if ok],
            "untouched": untouched}
    (state / "plan.json").write_text(json.dumps(plan, ensure_ascii=False), encoding="utf-8")


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def checks(sample, state, workspace, initial_state):
    plan = json.loads((initial_state / "plan.json").read_text(encoding="utf-8"))
    db, gold, utils = workspace / _params(sample)["db"], _gold_db(sample), _eval_utils()
    spec = {t: (c, o) for t, c, o in _tables(sample)}
    earnable = [{"id": f"table/{t}", "cost": 1, "ok": matches(db, gold, t, *spec[t], utils)} for t in plan["earnable"]]
    broken = [t for t in plan["guards"] if not matches(db, gold, t, *spec[t], utils)]
    now = objects(db)
    stray = [name for name, fp in plan["untouched"].items() if now.get(name) != fp]
    return {"earnable": earnable,
            "breakable": [{"id": "gold-tables-met-at-start", "ok": not broken, "detail": broken[:5]},
                          {"id": "untouched-tables", "ok": not stray, "detail": stray[:5]}]}


def replay(sample, state, workspace, k):
    """前 k 步：把金标准库里前 k 张条件表拷进工作目录的库（同名的表或视图先删掉）。

    金标准库单独打开再取行：它的视图按库名引用别的表（如 f1.main.x），挂到工作目录的库上会解析到工作目录里去。
    """
    import duckdb
    steps = sample["oracle"]["steps"][:k]
    if not steps:
        return
    source = duckdb.connect(str(_gold_db(sample)), read_only=True)
    con = duckdb.connect(str(workspace / _params(sample)["db"]))
    try:
        for step in steps:
            table = step["table"]
            rows = source.execute(f'select * from main."{table}"').arrow()
            kind = con.execute("select table_type from information_schema.tables where table_catalog = current_database() "
                               "and table_schema = 'main' and lower(table_name) = lower(?)", [table]).fetchone()
            if kind is not None:
                con.execute(f'drop {"view" if kind[0] == "VIEW" else "table"} main."{table}"')
            con.register("gold_rows", rows)
            con.execute(f'create table main."{table}" as select * from gold_rows')
            con.unregister("gold_rows")
    finally:
        con.close()
        source.close()
