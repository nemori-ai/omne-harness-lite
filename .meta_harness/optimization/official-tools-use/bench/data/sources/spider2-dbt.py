"""Spider 2.0-DBT：把 spider2-dbt 的题转成本课题的样本，只做格式转换，交代原文不改。

金标准是终态库，没有解题动作；oracle 的每一步是「把这张条件表拷成金标准的样子」，只供 validate 验判据。
来源配置点名的金标准库文件不存在、而金标准目录里只有一个 .duckdb 时，用那一个（xero_new001、xero_new002、
social_media001 三题如此，原样跑来源的 evaluate.py 这三题人人 0 分），并在 world.params 里记下原名。
金标准条件表读几遍结果不同的题去掉（如视图按并列取前 20，来源的比对时过时不过）。
family 是 dbt 项目，按起点库名认：几道题共用一个库与项目（或 ADE-bench 也用着它）时记 `dbt-project/<库名>`，
与 ADE-bench 同名同记；只有一道题用的记成与 group 相同。
子领域按交代的措辞机械分：要算指标（平均、合计、比率、排名、汇总……）的记 metrics，其余记 data-modeling。
"""

import json
import os
import pathlib
import re

COMMIT = "cafb867313aab4e674652054198f383cf4018943"
SRC = pathlib.Path(os.environ.get("OTU_SPIDER2_SRC", pathlib.Path.home() / ".cache/otu/src/Spider2/spider2-dbt"))
METRIC = re.compile(r"\b(metrics?|average|avg|median|calculat\w*|revenue|totals?|rolling|percentage|rank\w*|"
                    r"aggregat\w*|summar\w*|lifetime value|spend|counts?)\b", re.I)


# 两个钉住的来源都带的 DuckDB 库（Spider 2.0-DBT examples/ 与 ADE-bench 发行库的交集，2026-12-10 算的）
CROSS_SOURCE = {"activity", "airbnb", "analytics_engineering", "asana", "f1", "intercom", "quickbooks", "workday"}


def _lines(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def _deterministic(gold, tables, reads=6):
    """每张条件表在新连接里读 reads 遍，行集合都一样才算稳定。"""
    import duckdb
    for table in tables:
        seen = set()
        for _ in range(reads):
            con = duckdb.connect(str(gold), read_only=True)
            try:
                seen.add(repr(sorted(map(repr, con.execute(f'select * from main."{table}"').fetchall()))))
            finally:
                con.close()
        if len(seen) > 1:
            return False
    return True


def candidates():
    out = []
    dropped = {"start-db-missing": 0, "gold-db-missing": 0, "gold-table-missing": 0, "not-duckdb-match": 0,
               "gold-nondeterministic": 0}
    evaluations = {e["instance_id"]: e["evaluation"] for e in _lines(SRC / "evaluation_suite/gold/spider2_eval.jsonl")}
    import duckdb
    for task in _lines(SRC / "examples/spider2-dbt.jsonl"):
        iid = task["instance_id"]
        ev = evaluations.get(iid)
        if ev is None or ev["func"] != "duckdb_match":
            dropped["not-duckdb-match"] += 1
            continue
        starts = sorted((SRC / "examples" / iid).glob("*.duckdb"))
        if len(starts) != 1:
            dropped["start-db-missing"] += 1
            continue
        gold_dir, named = SRC / "evaluation_suite/gold" / iid, ev["parameters"]["gold"]
        golds = sorted(gold_dir.glob("*.duckdb")) if gold_dir.exists() else []
        gold = gold_dir / named if (gold_dir / named).exists() else (golds[0] if len(golds) == 1 else None)
        if gold is None:
            dropped["gold-db-missing"] += 1
            continue
        con = duckdb.connect(str(gold), read_only=True)
        present = {r[0].lower() for r in con.execute("select table_name from information_schema.tables "
                                                       "where table_schema = 'main'").fetchall()}
        con.close()
        tables = ev["parameters"]["condition_tabs"]
        if any(t.lower() not in present for t in tables):
            dropped["gold-table-missing"] += 1  # 来源的 duckdb_match 读不出金标准表，人人 0 分
            continue
        if not _deterministic(gold, tables):
            dropped["gold-nondeterministic"] += 1
            continue
        params = {"instance_id": iid, "db": starts[0].name, "gold_db": gold.name}
        if gold.name != named:
            params["gold_db_named_by_source"] = named
        out.append({
            "id": f"spider2-dbt/{iid}",
            "group": f"spider2-dbt/{iid}",
            "domain": "data-analysis",
            "subdomain": "metrics" if METRIC.search(task["instruction"]) else "data-modeling",
            "language": "en",
            "source": {"name": "spider2-dbt", "dataset": "xlang-ai/Spider2 spider2-dbt", "version": COMMIT,
                       "license": "MIT", "terms": "open", "real_people": False, "row": iid},
            "world": {"name": "spider2-dbt", "params": params},
            "request": {"text": task["instruction"], "provenance": "source"},
            "user_scenario": None,
            "oracle": {"kind": "solution", "steps": [{"op": "copy-gold-table", "table": t} for t in tables]},
            "construction": None,
        })
    uses = {}
    for sample in out:
        uses.setdefault(pathlib.Path(sample["world"]["params"]["db"]).stem, set()).add(sample["group"])
    for sample in out:
        db = pathlib.Path(sample["world"]["params"]["db"]).stem
        shared = len(uses[db]) > 1 or db in CROSS_SOURCE
        sample["family"] = f"dbt-project/{db}" if shared else sample["group"]
    order = ["id", "group", "family"]
    return [{**{k: s[k] for k in order}, **{k: v for k, v in s.items() if k not in order}} for s in out], dropped
