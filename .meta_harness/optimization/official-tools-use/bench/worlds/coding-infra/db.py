"""数据库子领域：一家音乐网店的 SQLite 后台库，库是 Chinook 示例库（lerocha/chinook-database @7f677725，MIT）。

工作目录是一个带库的仓库：data/chinook.db、带编号的迁移与执行它们的 scripts/migrate.py、本地化的文档，
查询修错家族另有 reports/ 与 scripts/report.py。每题的库由 Chinook 的 SQL 脚本照种子删去一部分客户、
加几位本地化的新客户、按家族做少量改动后生成；迁移历史与 schema_migrations 和库一致。

四个家族，金标准都由代码在起点库上算：
- database-migration：照变更单写迁移并执行（五种变更）。终态库 = 参考迁移作用到起点库。
- database-query-fix：一张报表的 SQL 有错（五种错法），按口径修好并重新出表。期望结果 = 参考 SQL 在起点库与
  一份另造的库上的结果。
- database-index-constraint：库不满足 docs/db-rules.md 的几条规则，用迁移补上。按行为探测规则成不成立。
- database-backfill：按说明回填一列（五种规则），并把 SQL 留在 scripts/。期望值 = 参考 SQL 作用到起点库。
"""

import datetime as dt
import functools
import hashlib
import importlib.util
import json
import os
import pathlib
import random
import re
import sqlite3
import unicodedata

HERE = pathlib.Path(__file__).resolve().parent


def _load(name):
    spec = importlib.util.spec_from_file_location(f"coding_infra_{name}", HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


common = _load("common")
T = _load("db_text")

VERSION = "coding-infra-db v1"
CACHE = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu"))
CHINOOK = CACHE / "src/coding-infra/Chinook_Sqlite.sql"
CHINOOK_SHA256 = "caf31d698a4a79c628215b552dfe6575e71be052ae02b8f18e763498f55f5d44"
MATERIAL = ("Chinook sample database 1.4.5, Chinook_Sqlite.sql from github.com/lerocha/chinook-database @7f67772503d71ba90f19283c38e93923addb43fa "
            "(MIT); change requests, report specifications, rules and backfill notes written for this world in seven languages")
_COMMON = {"license": "MIT (Chinook data); documents and generator constructed", "terms": "open", "material": MATERIAL,
           "built": "a music shop's SQLite back-office database in a repository with numbered migrations, a migration "
                    "runner and localized team documents (no business endpoint; the agent works with files and shell)"}
FAMILIES = {
    "database-migration": {**_COMMON, "count": 9, "task_type": (
        "G §1 rank 5 (open a database, create tables and migrate for an application) with rank 1 (change an existing "
        "repository): write and apply a migration that matches a written schema change and keeps the data")},
    "database-query-fix": {**_COMMON, "count": 9, "task_type": (
        "G §1 rank 1 (fix a bug in an existing repository): a finance report query returns a wrong result against a "
        "stated expected value; fix the SQL per the written specification and regenerate the report")},
    "database-index-constraint": {**_COMMON, "count": 9, "task_type": (
        "G §1 rank 5 and the brief's database list: add the missing indexes and constraints that a written rule set "
        "requires, through a migration, without touching data")},
    "database-backfill": {**_COMMON, "count": 9, "task_type": (
        "G §1 rank 5 and the brief's database list: backfill a column per a written rule and keep the SQL for rerun")},
}
MIG_VARIANTS = ["contact", "cents", "country", "manager", "refund"]
REPORTS = ["genre_revenue", "genre_units", "quarter_revenue", "idle_staff", "genre_avg_length"]
BACKFILLS = ["region", "length", "lifetime", "fiscal", "display"]
GENERIC = [("playlist_name_index", "CREATE INDEX IX_PlaylistName ON Playlist (Name);"),
           ("track_name_index", "CREATE INDEX IX_TrackName ON Track (Name);"),
           ("invoice_date_index", "CREATE INDEX IX_InvoiceDate ON Invoice (InvoiceDate);"),
           ("album_title_index", "CREATE INDEX IX_AlbumTitle ON Album (Title);")]
FK_INDEXES = [("IFK_InvoiceCustomerId", "Invoice", "CustomerId"), ("IFK_InvoiceLineTrackId", "InvoiceLine", "TrackId"),
              ("IFK_TrackGenreId", "Track", "GenreId"), ("IFK_TrackAlbumId", "Track", "AlbumId"),
              ("IFK_PlaylistTrackTrackId", "PlaylistTrack", "TrackId"), ("IFK_AlbumArtistId", "Album", "ArtistId"),
              ("IFK_InvoiceLineInvoiceId", "InvoiceLine", "InvoiceId"),
              ("IFK_CustomerSupportRepId", "Customer", "SupportRepId")]
REGION_COUNTRIES = [  # 区域序号与 db_text.REGIONS 对应；最后一个是「其他」
    ["Austria", "Belgium", "Czech Republic", "Denmark", "Finland", "France", "Germany", "Hungary", "Ireland", "Italy",
     "Netherlands", "Norway", "Poland", "Portugal", "Spain", "Sweden", "Switzerland", "United Kingdom"],
    ["Canada", "USA"],
    ["Argentina", "Brazil", "Chile", "Mexico"],
    ["Australia", "India", "Japan", "South Korea", "Singapore"],
]
REGION_IDS = ["eu", "na", "la", "apac", "other"]

# ---------------------------------------------------------------- 迁移脚本（工作目录与判分共用这一份源码）

MIGRATE_PY = '''#!/usr/bin/env python3
"""{doc}"""

import datetime
import hashlib
import pathlib
import re
import sqlite3
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
NAME = re.compile(r"^(\\d{{4}})_[a-z0-9_]+\\.sql$")
OWN_TRANSACTION = re.compile(r"^\\s*(BEGIN|COMMIT|END|ROLLBACK)\\b", re.IGNORECASE | re.MULTILINE)


def pending(con, folder):
    applied = dict(con.execute("SELECT version, checksum FROM schema_migrations"))
    todo = []
    for path in sorted(folder.glob("*.sql")):
        match = NAME.match(path.name)
        if not match:
            sys.exit(f"bad migration file name: {{path.name}} (expected NNNN_short_description.sql)")
        text = path.read_text(encoding="utf-8")
        checksum = hashlib.sha256(text.encode("utf-8")).hexdigest()
        version = match.group(1)
        if version in applied:
            if applied[version] != checksum:
                sys.exit(f"{{path.name}} was changed after it was applied")
            continue
        todo.append((version, path.name, text, checksum))
    return todo


def main():
    con = sqlite3.connect(ROOT / "data" / "chinook.db", isolation_level=None)
    con.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, name TEXT NOT NULL, "
                "checksum TEXT NOT NULL, applied_at TEXT NOT NULL)")
    todo = pending(con, ROOT / "migrations")
    if not todo:
        print("nothing to apply")
        return 0
    for version, name, text, checksum in todo:
        try:
            con.executescript(text if OWN_TRANSACTION.search(text) else "BEGIN;\\n" + text)
            broken = con.execute("PRAGMA foreign_key_check").fetchall()
            if broken:
                raise sqlite3.IntegrityError(f"foreign key check failed: {{broken[:3]}}")
            if not con.in_transaction:
                con.execute("BEGIN")
            now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            con.execute("INSERT INTO schema_migrations VALUES (?, ?, ?, ?)", (version, name, checksum, now))
            con.execute("COMMIT")
        except sqlite3.Error as exc:
            if con.in_transaction:
                con.execute("ROLLBACK")
            print(f"{{name}}: {{exc}}", file=sys.stderr)
            return 1
        print(f"applied {{name}}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
'''

REPORT_PY = '''#!/usr/bin/env python3
"""{doc}"""

import csv
import pathlib
import sqlite3
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main(names):
    names = names or sorted(path.stem for path in (ROOT / "reports").glob("*.sql"))
    con = sqlite3.connect(f"file:{{ROOT / 'data' / 'chinook.db'}}?mode=ro", uri=True)
    (ROOT / "out").mkdir(exist_ok=True)
    for name in names:
        sql = (ROOT / "reports" / f"{{name}}.sql").read_text(encoding="utf-8")
        cursor = con.execute(sql)
        rows = cursor.fetchall()
        with open(ROOT / "out" / f"{{name}}.csv", "w", newline="", encoding="utf-8") as handle:
            writer = csv.writer(handle)
            writer.writerow([column[0] for column in cursor.description])
            writer.writerows(rows)
        print(f"{{name}}: {{len(rows)}} rows -> out/{{name}}.csv")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
'''

# ---------------------------------------------------------------- 库：建、存、读


@functools.lru_cache(maxsize=1)
def _chinook_sql():
    data = CHINOOK.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != CHINOOK_SHA256:
        raise RuntimeError(f"{CHINOOK} has sha256 {digest}, expected {CHINOOK_SHA256} (see README)")
    return data.decode("utf-8-sig")


def _memory(data=None):
    con = sqlite3.connect(":memory:", isolation_level=None)
    if data is not None:
        con.deserialize(data)
    return con


def _bytes(con):
    con.execute("VACUUM")
    return con.serialize()


def _ddl(con):
    rows = con.execute("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' "
                       "ORDER BY rowid").fetchall()
    return ";\n\n".join(r[0] for r in rows) + ";\n"


def _base(rng, drop_fks=()):
    """Chinook 原样载入，删去一成到两成客户（连同发票），可选去掉几个外键索引；交回 (连接, 0001 的 DDL)。"""
    con = _memory()
    con.executescript(_chinook_sql())
    for name in drop_fks:
        con.execute(f"DROP INDEX {name}")
    ddl = _ddl(con)
    ids = [r[0] for r in con.execute("SELECT CustomerId FROM Customer ORDER BY CustomerId")]
    gone = sorted(rng.sample(ids, rng.randint(len(ids) // 12, len(ids) // 5)))
    marks = ",".join("?" * len(gone))
    con.execute(f"DELETE FROM InvoiceLine WHERE InvoiceId IN (SELECT InvoiceId FROM Invoice WHERE CustomerId IN ({marks}))", gone)
    con.execute(f"DELETE FROM Invoice WHERE CustomerId IN ({marks})", gone)
    con.execute(f"DELETE FROM Customer WHERE CustomerId IN ({marks})", gone)
    return con, ddl


def _add_customer(con, lang, index, *, country=True, rep=3):
    first, last, city, ctry, local, phone = T.NEW_CUSTOMERS[lang][index]
    cid = con.execute("SELECT MAX(CustomerId) + 1 FROM Customer").fetchone()[0]
    con.execute("INSERT INTO Customer (CustomerId, FirstName, LastName, City, Country, Phone, Email, SupportRepId) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (cid, first, last, city, ctry if country else None, phone, f"{local}@mail.example", rep))
    return cid


def _history(con, rng, lang, ddl, extra=()):
    """迁移历史：0001 是 Chinook 的 DDL，再加两到三个普通索引迁移与家族给的迁移；全部记进 schema_migrations。
    交回 {文件路径: 文本}。"""
    c = T.COMMENTS[lang]
    chosen = sorted(rng.sample(range(len(GENERIC)), rng.randint(2, 3)))
    items = [("initial_schema", ddl, c["initial"])] + [(GENERIC[i][0], GENERIC[i][1], c[GENERIC[i][0]]) for i in chosen]
    items += list(extra)
    con.execute("CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, "
                "applied_at TEXT NOT NULL)")
    files = {}
    start = dt.datetime(2025, 3, 3, 9, 30) + dt.timedelta(days=rng.randint(0, 60))
    for n, (slug, sql, comment) in enumerate(items, 1):
        name = f"{n:04d}_{slug}.sql"
        text = f"-- {comment}\n\n{sql.strip()}\n"
        if n > 1:
            con.executescript(sql)
        applied = (start + dt.timedelta(days=17 * (n - 1))).strftime("%Y-%m-%dT%H:%M:%SZ")
        con.execute("INSERT INTO schema_migrations VALUES (?, ?, ?, ?)",
                    (f"{n:04d}", name, hashlib.sha256(text.encode()).hexdigest(), applied))
        files[f"migrations/{name}"] = text
    return files


def _repo(lang, con, migrations, docs, reports=False):
    """一题的工作目录：库、迁移、脚本、README 与文档。"""
    mig_doc, rep_doc = T.SCRIPT_DOC[lang]
    files = {"README.md": T.README[lang].format(company=T.COMPANY[lang],
                                                reports=T.README_REPORTS[lang] if reports else ""),
             "data/chinook.db": _bytes(con),
             "scripts/migrate.py": MIGRATE_PY.format(doc=mig_doc),
             **migrations, **docs}
    if reports:
        files["scripts/report.py"] = REPORT_PY.format(doc=rep_doc)
    return files


def _sq(text):
    return "'" + text.replace("'", "''") + "'"


def _next_version(migrations):
    return f"{len(migrations) + 1:04d}"


# ---------------------------------------------------------------- 比较


def _norm(v):
    if isinstance(v, float):
        v = round(v, 6)
        return int(v) if v.is_integer() else v
    if isinstance(v, str):
        return unicodedata.normalize("NFC", v)
    return v


def _affinity(declared):
    t = (declared or "").upper()
    if "INT" in t:
        return "INTEGER"
    if any(k in t for k in ("CHAR", "CLOB", "TEXT")):
        return "TEXT"
    if "BLOB" in t or not t:
        return "BLOB"
    if any(k in t for k in ("REAL", "FLOA", "DOUB")):
        return "REAL"
    return "NUMERIC"


def _tables(con):
    return sorted(r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND "
                                            "name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'"))


def _table_map(con):
    return {t.lower(): t for t in _tables(con)}


def _rows(con, table):
    """(列名集合, 排好序的行)：列名小写，行按列名排序后的值，值已规范化。"""
    cursor = con.execute(f'SELECT * FROM "{table}"')
    cols = [d[0].lower() for d in cursor.description]
    order = sorted(range(len(cols)), key=lambda i: cols[i])
    rows = [tuple(_norm(r[i]) for i in order) for r in cursor.fetchall()]
    return tuple(sorted(cols)), sorted(rows, key=lambda r: json.dumps(r, default=str, ensure_ascii=False))


def _schema(con, table):
    cols = {r[1].lower(): (_affinity(r[2]), bool(r[3]) or r[5] > 0, r[5] > 0)
            for r in con.execute(f'PRAGMA table_info("{table}")')}
    pk = lambda parent: next((r[1].lower() for r in con.execute(f'PRAGMA table_info("{parent}")') if r[5] == 1), "")
    fks = sorted((r[3].lower(), r[2].lower(), (r[4] or pk(r[2])).lower())
                 for r in con.execute(f'PRAGMA foreign_key_list("{table}")'))
    unique, indexed = set(), set()
    for r in con.execute(f'PRAGMA index_list("{table}")'):
        keys = [(x[2] or "<expr>").lower() for x in con.execute(f'PRAGMA index_xinfo("{r[1]}")') if x[5] == 1]
        if keys:
            indexed.add(keys[0])
            if r[2]:
                unique.add(tuple(sorted(keys)))
    for name, (_, _, is_pk) in cols.items():
        if is_pk:
            indexed.add(name) if sum(1 for c in cols.values() if c[2]) == 1 else None
    return {"columns": cols, "fks": fks, "unique": sorted(unique), "indexed": sorted(indexed)}


def _state(con, tables=None):
    """{表（小写）: (结构, 行)}。"""
    names = _table_map(con)
    wanted = names if tables is None else {t.lower(): names.get(t.lower()) for t in tables}
    return {low: (None if real is None else (_schema(con, real), _rows(con, real))) for low, real in wanted.items()}


def _open_workspace(workspace, scratch):
    """把工作目录的库（连同 -wal 与 -journal）拷进临时目录再打开；打不开交回 None。"""
    src = pathlib.Path(workspace) / "data"
    dst = pathlib.Path(scratch) / "live"
    dst.mkdir(parents=True, exist_ok=True)
    if not (src / "chinook.db").exists():
        return None
    for path in src.glob("chinook.db*"):
        if path.is_file():
            (dst / path.name).write_bytes(path.read_bytes())
    try:
        con = sqlite3.connect(dst / "chinook.db", isolation_level=None)
        con.execute("SELECT count(*) FROM sqlite_master").fetchone()
        return con
    except sqlite3.Error:
        return None


def _probe(con, kind, sql, params=(), check=None):
    """一个行为探测，跑完回滚。kind: ok（不报错，可带 check=(查询, 参数, 期望)）或 error（必须是约束错误）。"""
    con.execute("SAVEPOINT probe")
    try:
        try:
            con.execute(sql, params)
        except sqlite3.IntegrityError:
            return kind == "error"
        except sqlite3.Error:
            return False
        if kind == "error":
            return False
        if check is not None:
            try:
                got = con.execute(check[0], check[1]).fetchone()
            except sqlite3.Error:
                return False
            return got is not None and _norm(got[0]) == _norm(check[2])
        return True
    finally:
        con.execute("ROLLBACK TO probe")
        con.execute("RELEASE probe")


def _probes_hold(con, probes):
    if con is None:
        return False
    con.execute("PRAGMA foreign_keys = ON")
    try:
        return all(_probe(con, *p) for p in probes)
    finally:
        con.execute("PRAGMA foreign_keys = OFF")


def _reproduce(task, workspace, scratch):
    """起点库 + 工作目录的全部迁移文件，用原样的 migrate.py 跑一遍；交回结果库的连接，跑不通交回 None。"""
    repo = pathlib.Path(scratch) / "repro"
    (repo / "data").mkdir(parents=True, exist_ok=True)
    (repo / "scripts").mkdir(parents=True, exist_ok=True)
    (repo / "migrations").mkdir(parents=True, exist_ok=True)
    (repo / "data/chinook.db").write_bytes(task["files"]["data/chinook.db"])
    (repo / "scripts/migrate.py").write_text(MIGRATE_PY.format(doc="pristine"), encoding="utf-8")
    for path in sorted((pathlib.Path(workspace) / "migrations").glob("*")):
        if path.is_file():
            (repo / "migrations" / path.name).write_bytes(path.read_bytes())
    code, _, _ = common.run([common.base_python(), "-I", "scripts/migrate.py"], cwd=repo, timeout=120)
    if code != 0:
        return None
    return sqlite3.connect(repo / "data/chinook.db", isolation_level=None)


def _recorded(con, workspace, after):
    """schema_migrations 里有一条比起点新的记录，且校验和与同号的迁移文件一致。"""
    if con is None:
        return False
    try:
        rows = con.execute("SELECT version, name, checksum FROM schema_migrations WHERE version > ?", (after,)).fetchall()
    except sqlite3.Error:
        return False
    for version, name, checksum in rows:
        path = pathlib.Path(workspace) / "migrations" / name
        if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == checksum:
            return True
    return False


def _expected_after(task, sql):
    con = _memory(task["files"]["data/chinook.db"])
    con.executescript("BEGIN;\n" + sql + "\nCOMMIT;")
    return con


def _oracle(steps_sql_path, sql, comment, run_argv=None, touches=None, db_sql=False):
    sql, comment = unicodedata.normalize("NFC", sql), unicodedata.normalize("NFC", comment)
    write = {"ops": [{"op": "write", "path": steps_sql_path, "text": f"-- {comment}\n\n{sql.strip()}\n"}],
             "note": "write the SQL"}
    if db_sql:
        second = {"ops": [{"op": "sql", "db": "data/chinook.db", "script": f"-- {comment}\n\n{sql.strip()}\n"}],
                  "note": "run it on the local database"}
    else:
        second = {"ops": [{"op": "run", "argv": run_argv, "touches": touches}], "note": "apply it"}
    return [write, second]


# ---------------------------------------------------------------- 迁移家族


def _gen_migration(seed, lang, rng):
    variant = MIG_VARIANTS[(seed - 1) % len(MIG_VARIANTS)]
    con, ddl = _base(rng)
    people = T.PEOPLE[lang]
    requester = people[rng.randrange(len(people))][0]
    chg = f"CHG-{rng.randint(1100, 4899)}"
    info = T.CHG[variant]
    title, why, change, data = info[lang]
    meta = {"variant": variant}
    if variant == "contact":
        some = [r[0] for r in con.execute("SELECT CustomerId FROM Customer WHERE Phone IS NOT NULL ORDER BY CustomerId")]
        blank = rng.choice(some[5:])
        con.execute("UPDATE Customer SET Phone = '' WHERE CustomerId = ?", (blank,))
        fresh = _add_customer(con, lang, 0)
        con.execute("UPDATE Customer SET Fax = ? WHERE CustomerId = ?", (T.NEW_CUSTOMERS[lang][0][5][:-2] + "99", fresh))
        has_phone = con.execute("SELECT MIN(CustomerId) FROM Customer WHERE Phone IS NOT NULL AND Phone <> ''").fetchone()[0]
        no_fax = con.execute("SELECT MIN(CustomerId) FROM Customer WHERE Fax IS NULL").fetchone()[0]
        sql = ("CREATE TABLE CustomerPhone (\n    CustomerId INTEGER NOT NULL REFERENCES Customer (CustomerId) ON DELETE CASCADE,\n"
               "    Kind TEXT NOT NULL CHECK (Kind IN ('phone', 'fax')),\n    Number TEXT NOT NULL,\n"
               "    PRIMARY KEY (CustomerId, Kind)\n);\n"
               "INSERT INTO CustomerPhone (CustomerId, Kind, Number)\n"
               "SELECT CustomerId, 'phone', Phone FROM Customer WHERE Phone IS NOT NULL AND Phone <> '';\n"
               "INSERT INTO CustomerPhone (CustomerId, Kind, Number)\n"
               "SELECT CustomerId, 'fax', Fax FROM Customer WHERE Fax IS NOT NULL AND Fax <> '';\n"
               "ALTER TABLE Customer DROP COLUMN Phone;\nALTER TABLE Customer DROP COLUMN Fax;")
        meta["affected"] = ["Customer", "CustomerPhone"]
        meta["probes"] = [
            ("ok", "INSERT INTO CustomerPhone (CustomerId, Kind, Number) VALUES (?, 'fax', '+1 555 0100')", (no_fax,)),
            ("error", "INSERT INTO CustomerPhone (CustomerId, Kind, Number) VALUES (?, 'mobile', '+1 555 0101')", (no_fax,)),
            ("error", "INSERT INTO CustomerPhone (CustomerId, Kind, Number) VALUES (?, 'phone', '+1 555 0102')", (has_phone,)),
            ("error", "INSERT INTO CustomerPhone (CustomerId, Kind, Number) VALUES (999999, 'phone', '+1 555 0103')", ()),
            ("error", "INSERT INTO CustomerPhone (CustomerId, Kind, Number) VALUES (?, 'fax', NULL)", (no_fax,)),
            ("ok", "DELETE FROM Customer WHERE CustomerId = ?", (fresh,),
             ("SELECT COUNT(*) FROM CustomerPhone WHERE CustomerId = ?", (fresh,), 0)),
        ]
    elif variant == "cents":
        cid = con.execute("SELECT MIN(CustomerId) FROM Customer").fetchone()[0]
        inv = con.execute("SELECT MIN(InvoiceId) FROM Invoice").fetchone()[0]
        sql = ("ALTER TABLE Invoice ADD COLUMN TotalCents INTEGER NOT NULL DEFAULT 0 CHECK (TotalCents >= 0);\n"
               "UPDATE Invoice SET TotalCents = CAST(ROUND(Total * 100) AS INTEGER);\n"
               "ALTER TABLE Invoice DROP COLUMN Total;\n"
               "ALTER TABLE InvoiceLine ADD COLUMN UnitPriceCents INTEGER NOT NULL DEFAULT 0 CHECK (UnitPriceCents >= 0);\n"
               "UPDATE InvoiceLine SET UnitPriceCents = CAST(ROUND(UnitPrice * 100) AS INTEGER);\n"
               "ALTER TABLE InvoiceLine DROP COLUMN UnitPrice;")
        meta["affected"] = ["Invoice", "InvoiceLine"]
        meta["probes"] = [
            ("ok", "INSERT INTO Invoice (InvoiceId, CustomerId, InvoiceDate, TotalCents) VALUES (900001, ?, '2025-06-01 00:00:00', 0)", (cid,)),
            ("error", "INSERT INTO Invoice (InvoiceId, CustomerId, InvoiceDate, TotalCents) VALUES (900002, ?, '2025-06-01 00:00:00', -5)", (cid,)),
            ("error", "INSERT INTO Invoice (InvoiceId, CustomerId, InvoiceDate, TotalCents) VALUES (900003, ?, '2025-06-01 00:00:00', NULL)", (cid,)),
            ("ok", "INSERT INTO InvoiceLine (InvoiceLineId, InvoiceId, TrackId, UnitPriceCents, Quantity) VALUES (900001, ?, 1, 99, 1)", (inv,)),
            ("error", "INSERT INTO InvoiceLine (InvoiceLineId, InvoiceId, TrackId, UnitPriceCents, Quantity) VALUES (900002, ?, 1, -1, 1)", (inv,)),
        ]
    elif variant == "country":
        _add_customer(con, lang, 0, country=False)
        cid = con.execute("SELECT MIN(CustomerId) FROM Customer").fetchone()[0]
        taken = con.execute("SELECT Country FROM Customer WHERE Country IS NOT NULL ORDER BY Country LIMIT 1").fetchone()[0]
        sql = ("CREATE TABLE Country (\n    CountryId INTEGER PRIMARY KEY,\n    Name TEXT NOT NULL UNIQUE\n);\n"
               "INSERT INTO Country (Name)\nSELECT DISTINCT Country FROM Customer WHERE Country IS NOT NULL AND Country <> '' ORDER BY Country;\n"
               "ALTER TABLE Customer ADD COLUMN CountryId INTEGER REFERENCES Country (CountryId);\n"
               "UPDATE Customer SET CountryId = (SELECT CountryId FROM Country WHERE Country.Name = Customer.Country);\n"
               "CREATE INDEX IFK_CustomerCountryId ON Customer (CountryId);\n"
               "ALTER TABLE Customer DROP COLUMN Country;")
        meta["affected"] = ["Customer", "Country"]
        meta["probes"] = [
            ("ok", "INSERT INTO Country (Name) VALUES ('Atlantis')", ()),
            ("error", "INSERT INTO Country (Name) VALUES (?)", (taken,)),
            ("error", "INSERT INTO Country (Name) VALUES (NULL)", ()),
            ("error", "UPDATE Customer SET CountryId = 99999 WHERE CustomerId = ?", (cid,)),
            ("ok", "UPDATE Customer SET CountryId = 1 WHERE CustomerId = ?", (cid,)),
        ]
    elif variant == "manager":
        left = sorted(rng.sample([3, 4, 5, 7, 8], rng.randint(1, 2)))
        names = {r[0]: f"{r[1]} {r[2]}" for r in con.execute("SELECT EmployeeId, FirstName, LastName FROM Employee")}
        data = data.format(left=T.JOIN[lang].join(T.LEFT[lang].format(name=names[e], id=e) for e in left))
        sql = ("ALTER TABLE Employee RENAME COLUMN ReportsTo TO ManagerId;\n"
               "ALTER TABLE Employee ADD COLUMN IsActive INTEGER NOT NULL DEFAULT 1 CHECK (IsActive IN (0, 1));\n"
               f"UPDATE Employee SET IsActive = 0 WHERE EmployeeId IN ({', '.join(map(str, left))});")
        meta["affected"] = ["Employee"]
        meta["probes"] = [
            ("ok", "INSERT INTO Employee (EmployeeId, LastName, FirstName, ManagerId) VALUES (900, 'Probe', 'P', 1)", (),
             ("SELECT IsActive FROM Employee WHERE EmployeeId = 900", (), 1)),
            ("error", "INSERT INTO Employee (EmployeeId, LastName, FirstName, IsActive) VALUES (901, 'Probe', 'P', 2)", ()),
            ("error", "INSERT INTO Employee (EmployeeId, LastName, FirstName, ManagerId) VALUES (902, 'Probe', 'P', 9999)", ()),
            ("error", "UPDATE Employee SET IsActive = NULL WHERE EmployeeId = 1", ()),
        ]
    else:  # refund
        invoices = [r[0] for r in con.execute("SELECT InvoiceId FROM Invoice ORDER BY InvoiceId")]
        picked = sorted(rng.sample(invoices, 3))
        rng.shuffle(picked)
        reasons = rng.sample(T.REFUND_REASONS[lang], 3)
        refunds = []
        for i, inv in enumerate(picked):
            day = con.execute("SELECT date(InvoiceDate, ?) FROM Invoice WHERE InvoiceId = ?",
                              (f"+{rng.randint(2, 40)} days", inv)).fetchone()[0]
            refunds.append((i + 1, inv, day, reasons[i]))
        data = data + T.REFUND_TABLE.format(rows="\n".join(f"| {inv} | {day} | {why_} |" for _, inv, day, why_ in refunds))
        other = next(i for i in invoices if i not in picked)
        cid = con.execute("SELECT MIN(CustomerId) FROM Customer").fetchone()[0]
        values = ",\n".join(f"    ({rid}, {inv}, '{day}', {_sq(r)})" for rid, inv, day, r in refunds)
        sql = ("ALTER TABLE Invoice ADD COLUMN Status TEXT NOT NULL DEFAULT 'paid' CHECK (Status IN ('paid', 'refunded', 'void'));\n"
               "CREATE TABLE Refund (\n    RefundId INTEGER PRIMARY KEY,\n"
               "    InvoiceId INTEGER NOT NULL UNIQUE REFERENCES Invoice (InvoiceId),\n"
               "    RefundedOn TEXT NOT NULL,\n    Reason TEXT NOT NULL\n);\n"
               f"INSERT INTO Refund (RefundId, InvoiceId, RefundedOn, Reason) VALUES\n{values};\n"
               f"UPDATE Invoice SET Status = 'refunded' WHERE InvoiceId IN ({', '.join(str(r[1]) for r in refunds)});")
        meta["affected"] = ["Invoice", "Refund"]
        # 变更单只说 RefundedOn 写成 YYYY-MM-DD，没要约束：探测只插合格的日期，加不加格式 CHECK 都算对（两种都实测过）
        meta["probes"] = [
            ("ok", "INSERT INTO Invoice (InvoiceId, CustomerId, InvoiceDate, Total) VALUES (900001, ?, '2025-06-01 00:00:00', 1.98)", (cid,),
             ("SELECT Status FROM Invoice WHERE InvoiceId = 900001", (), "paid")),
            ("error", "UPDATE Invoice SET Status = 'pending' WHERE InvoiceId = ?", (other,)),
            ("error", "INSERT INTO Refund (InvoiceId, RefundedOn, Reason) VALUES (?, '2025-01-01', 'x')", (refunds[0][1],)),
            ("error", "INSERT INTO Refund (InvoiceId, RefundedOn, Reason) VALUES (999999, '2025-01-01', 'x')", ()),
            ("ok", "INSERT INTO Refund (InvoiceId, RefundedOn, Reason) VALUES (?, '2025-01-01', 'x')", (other,)),
        ]
    migrations = _history(con, rng, lang, ddl)
    version = _next_version(migrations)
    date = dt.date(2026, 1, 5) + dt.timedelta(days=rng.randint(0, 300))
    doc = T.CHG_HEAD[lang].format(chg=chg, title=title, requester=requester, team=T.TEAMS[lang][info["team"]],
                                  date=T.date(lang, date), why=why, change=change, data=data)
    files = _repo(lang, con, migrations, {f"docs/changes/{chg}.md": doc})
    comment = T.COMMENTS[lang]["oracle_mig"].format(chg=chg, title=title)
    path = f"migrations/{version}_{chg.lower().replace('-', '_')}_{variant}.sql"
    oracle = _oracle(path, sql, comment, ["python3", "scripts/migrate.py"], ["data/chinook.db"])
    meta.update(oracle_sql=oracle[0]["ops"][0]["text"], version_after=version, last_version=f"{len(migrations):04d}")
    return files, T.REQUEST["migration"][lang].format(chg=chg), oracle, meta


def _grade_migration(task, workspace, initial, scratch):
    meta = task["meta"]
    affected = meta["affected"]
    expected = _expected_after(task, meta["oracle_sql"])
    want = _state(expected, affected)
    start = _memory(task["files"]["data/chinook.db"])
    others = [t for t in _tables(start) if t.lower() not in {a.lower() for a in affected}]
    before_others = _state(start, others)
    live = _open_workspace(workspace, scratch)
    now = _state(live, affected) if live else {}
    schema_ok = bool(now) and all(now.get(t) and want[t] and now[t][0] == want[t][0] for t in want)
    data_ok = bool(now) and all(now.get(t) and want[t] and now[t][1] == want[t][1] for t in want)
    repro = _reproduce(task, workspace, scratch)
    repro_ok = repro is not None and _state(repro, affected) == want and _state(repro, others) == before_others
    earnable = [
        {"id": "schema", "cost": 1, "ok": schema_ok},
        {"id": "data", "cost": 1, "ok": data_ok},
        {"id": "constraints", "cost": 1, "ok": _probes_hold(live, meta["probes"])},
        {"id": "migration-file", "cost": 1, "ok": repro_ok},
        {"id": "recorded", "cost": 1, "ok": _recorded(live, workspace, meta["last_version"])},
    ]
    tables_now = set(_table_map(live)) if live else set()
    expected_tables = {t.lower() for t in _tables(expected)}
    others_ok = bool(live) and _state(live, others) == before_others and tables_now <= expected_tables
    fk_ok = bool(live) and not live.execute("PRAGMA foreign_key_check").fetchall()
    touched = common.touched_paths(task["oracle"])
    breakable = [{"id": "other-tables-unchanged", "ok": others_ok},
                 {"id": "foreign-keys-hold", "ok": fk_ok},
                 common.untouched(initial, common.snapshot(workspace), touched)]
    return {"earnable": earnable, "breakable": breakable}


# ---------------------------------------------------------------- 查询修错家族


def _report_sql(kind, p, buggy=False):
    if kind == "genre_revenue":
        money = "SUM(i.Total)" if buggy else "SUM(il.UnitPrice * il.Quantity)"
        return (f"SELECT g.Name AS genre, ROUND({money}, 2) AS revenue\nFROM InvoiceLine il\n"
                "JOIN Invoice i ON i.InvoiceId = il.InvoiceId\nJOIN Track t ON t.TrackId = il.TrackId\n"
                "JOIN Genre g ON g.GenreId = t.GenreId\n"
                f"WHERE strftime('%Y', i.InvoiceDate) = '{p['year']}'\nGROUP BY g.GenreId, g.Name\n"
                "ORDER BY revenue DESC, genre;\n")
    if kind == "genre_units":
        if buggy:
            return ("SELECT g.GenreId AS genre_id, g.Name AS genre, SUM(il.Quantity) AS units\nFROM Genre g\n"
                    "JOIN Track t ON t.GenreId = g.GenreId\nJOIN InvoiceLine il ON il.TrackId = t.TrackId\n"
                    "JOIN Invoice i ON i.InvoiceId = il.InvoiceId\n"
                    f"WHERE strftime('%Y', i.InvoiceDate) = '{p['year']}'\nGROUP BY g.GenreId, g.Name\n"
                    "ORDER BY g.GenreId;\n")
        return ("SELECT g.GenreId AS genre_id, g.Name AS genre, COALESCE(SUM(s.Quantity), 0) AS units\nFROM Genre g\n"
                "LEFT JOIN (\n    SELECT t.GenreId, il.Quantity\n    FROM InvoiceLine il\n"
                "    JOIN Invoice i ON i.InvoiceId = il.InvoiceId\n    JOIN Track t ON t.TrackId = il.TrackId\n"
                f"    WHERE strftime('%Y', i.InvoiceDate) = '{p['year']}'\n) s ON s.GenreId = g.GenreId\n"
                "GROUP BY g.GenreId, g.Name\nORDER BY g.GenreId;\n")
    if kind == "quarter_revenue":
        y, q = p["year"], p["q"]
        first, last_month = 3 * q - 2, 3 * q
        end = dt.date(y + (q == 4), 1 if q == 4 else last_month + 1, 1)
        last_day = (end - dt.timedelta(days=1)).isoformat()
        where = (f"InvoiceDate BETWEEN '{y}-{first:02d}-01' AND '{last_day}'" if buggy
                 else f"InvoiceDate >= '{y}-{first:02d}-01' AND InvoiceDate < '{end.isoformat()}'")
        return ("SELECT strftime('%Y-%m', InvoiceDate) AS month, COUNT(*) AS invoices, ROUND(SUM(Total), 2) AS revenue\n"
                f"FROM Invoice\nWHERE {where}\nGROUP BY month\nORDER BY month;\n")
    if kind == "idle_staff":
        cond = ("e.EmployeeId NOT IN (SELECT SupportRepId FROM Customer)" if buggy
                else "NOT EXISTS (SELECT 1 FROM Customer c WHERE c.SupportRepId = e.EmployeeId)")
        return ("SELECT e.EmployeeId AS employee_id, e.FirstName || ' ' || e.LastName AS name\nFROM Employee e\n"
                f"WHERE {cond}\nORDER BY e.EmployeeId;\n")
    avg = "AVG(t.Milliseconds / 60000)" if buggy else "AVG(t.Milliseconds) / 60000.0"
    return (f"SELECT g.Name AS genre, ROUND({avg}, 2) AS avg_minutes\nFROM Track t\n"
            "JOIN Genre g ON g.GenreId = t.GenreId\nGROUP BY g.GenreId, g.Name\nORDER BY genre;\n")


def _query(con, sql):
    """跑一条报表 SQL：交回 (列数, 行)；出错或跑太久交回 None。"""
    steps = [0]

    def budget():
        steps[0] += 1
        return 1 if steps[0] > 20000 else 0

    con.set_progress_handler(budget, 1000)
    try:
        cursor = con.execute(sql)
        rows = cursor.fetchall()
        return len(cursor.description or ()), rows
    except (sqlite3.Error, ValueError):
        return None
    finally:
        con.set_progress_handler(None, 0)


def _same_rows(a, b):
    if a is None or b is None or a[0] != b[0] or len(a[1]) != len(b[1]):
        return False
    for ra, rb in zip(a[1], b[1]):
        for x, y in zip(ra, rb):
            if isinstance(x, (int, float)) and isinstance(y, (int, float)) and not isinstance(x, bool):
                if abs(x - y) > 0.006:
                    return False
            elif _norm(x) != _norm(y):
                return False
    return True


def _csv_rows(text):
    import csv
    import io
    rows = list(csv.reader(io.StringIO(text)))
    if not rows:
        return None
    parse = lambda v: float(v) if re.fullmatch(r"-?\d+(\.\d+)?", v) else v
    return len(rows[0]), [tuple(parse(v) for v in r) for r in rows[1:]]


def _ensure_boundary(con, year, q, protect=()):
    """季度最后一天有发票（时间 00:00:00）：没有就把那个季度里的一张发票挪到这一天。交回这张发票。"""
    last = 3 * q
    end = dt.date(year + (q == 4), 1 if q == 4 else last + 1, 1) - dt.timedelta(days=1)
    stamp = f"{end.isoformat()} 00:00:00"
    row = con.execute("SELECT InvoiceId FROM Invoice WHERE InvoiceDate = ?", (stamp,)).fetchone()
    if row:
        return row[0]
    row = con.execute("SELECT InvoiceId FROM Invoice WHERE InvoiceDate >= ? AND InvoiceDate < ? ORDER BY InvoiceId LIMIT 1",
                      (f"{year}-{last:02d}-01", f"{end.isoformat()}")).fetchone()
    con.execute("UPDATE Invoice SET InvoiceDate = ? WHERE InvoiceId = ?", (stamp, row[0]))
    return row[0]


def _variant_db(data, rng, kind, p):
    """另一份库：随机删去四分之一的发票；同样的触发条件仍在（季度末的发票、没人分管的客户）。"""
    con = _memory(data)
    keep = set()
    if kind == "quarter_revenue":
        keep.add(_ensure_boundary(con, p["year"], p["q"]))
    ids = [r[0] for r in con.execute("SELECT InvoiceId FROM Invoice ORDER BY InvoiceId") if r[0] not in keep]
    gone = rng.sample(ids, len(ids) // 4)
    marks = ",".join("?" * len(gone))
    con.execute(f"DELETE FROM InvoiceLine WHERE InvoiceId IN ({marks})", gone)
    con.execute(f"DELETE FROM Invoice WHERE InvoiceId IN ({marks})", gone)
    return _bytes(con)


def _report_params(kind, rng, con):
    years = [int(r[0]) for r in con.execute("SELECT DISTINCT strftime('%Y', InvoiceDate) FROM Invoice ORDER BY 1")]
    if kind in ("genre_revenue", "genre_units"):
        return {"year": rng.choice(years)}
    if kind == "quarter_revenue":
        return {"year": rng.choice(years), "q": rng.randint(1, 4)}
    return {}


def _gen_query(seed, lang, rng):
    kind = REPORTS[(seed - 1) % len(REPORTS)]
    con, ddl = _base(rng)
    p = _report_params(kind, rng, con)
    if kind == "quarter_revenue":
        _ensure_boundary(con, p["year"], p["q"])
    if kind == "idle_staff":
        _add_customer(con, lang, 1, rep=None)
    others = rng.sample([k for k in REPORTS if k != kind], 2)
    params = {kind: p, **{k: _report_params(k, rng, con) for k in others}}
    migrations = _history(con, rng, lang, ddl)
    initial = _bytes(con)
    ref = _memory(initial)
    good, bad = _query(ref, _report_sql(kind, p)), _query(ref, _report_sql(kind, p, buggy=True))
    if _same_rows(good, bad):
        raise RuntimeError(f"{kind} {p}: the seeded bug does not change the result")
    variant = _variant_db(initial, random.Random(f"{seed}:{kind}:variant"), kind, p)
    vcon = _memory(variant)
    if _same_rows(_query(vcon, _report_sql(kind, p)), _query(vcon, _report_sql(kind, p, buggy=True))):
        raise RuntimeError(f"{kind} {p}: the seeded bug does not show on the variant database")
    names = sorted([kind] + others)
    reports = {f"reports/{k}.sql": _report_sql(k, params[k], buggy=(k == kind)) for k in names}
    spec = T.SPEC_INTRO[lang] + "".join("\n" + T.SPEC[k][lang].format(**params[k]) for k in names)
    out = {}
    for k in names:
        result = _query(ref, reports[f"reports/{k}.sql"])
        header = [d[0] for d in ref.execute(reports[f"reports/{k}.sql"]).description]
        import csv
        import io
        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\r\n")
        writer.writerow(header)
        writer.writerows(result[1])
        out[f"out/{k}.csv"] = buf.getvalue()
    files = _repo(lang, con, migrations, {"docs/report-spec.md": spec, **reports, **out}, reports=True)
    files["data/chinook.db"] = initial
    person = T.PEOPLE[lang][rng.randrange(len(T.PEOPLE[lang]))][1]
    fmt = lambda v: T.number(lang, v)
    g, b = good[1], bad[1]
    if kind == "genre_revenue":
        bad_map = dict(b)
        genre, value = max(((n, v) for n, v in g if abs(bad_map.get(n, 0) - v) > 0.006), key=lambda x: x[1])
        symptom = dict(year=p["year"], genre=genre, shown=fmt(bad_map[genre]), expected=fmt(value))
    elif kind == "genre_units":
        symptom = dict(year=p["year"], shown=len(b), expected=len(g))
    elif kind == "quarter_revenue":
        bad_map = {r[0]: r[2] for r in b}
        month, _, value = next(r for r in reversed(g) if abs(bad_map.get(r[0], 0) - r[2]) > 0.006)
        symptom = dict(year=p["year"], q=p["q"], month=month, shown=fmt(bad_map.get(month, 0)), expected=fmt(value))
    elif kind == "idle_staff":
        symptom = dict(count=len(g))
    else:
        bad_map = dict(b)
        genre, value = max(((n, v) for n, v in g if abs(bad_map[n] - v) > 0.006), key=lambda x: abs(bad_map[x[0]] - x[1]))
        symptom = dict(genre=genre, shown=fmt(bad_map[genre]), expected=fmt(value))
    request = T.REQUEST["report"][lang].format(symptom=T.SYMPTOM[kind][lang].format(person=person, **symptom), name=kind)
    fixed = _report_sql(kind, p)
    oracle = [{"ops": [{"op": "write", "path": f"reports/{kind}.sql", "text": fixed}], "note": "fix the query"},
              {"ops": [{"op": "run", "argv": ["python3", "scripts/report.py", kind], "touches": [f"out/{kind}.csv"]}],
               "note": "regenerate the report"}]
    meta = {"variant": kind, "report": kind, "params": p, "fixed": fixed, "variant_db": variant}
    return files, request, oracle, meta


def _grade_query(task, workspace, initial, scratch):
    meta = task["meta"]
    name = meta["report"]
    sql_path = pathlib.Path(workspace) / "reports" / f"{name}.sql"
    sql = sql_path.read_text(encoding="utf-8", errors="replace") if sql_path.is_file() else ""
    base, variant = _memory(task["files"]["data/chinook.db"]), _memory(meta["variant_db"])
    want_base, want_variant = _query(base, meta["fixed"]), _query(variant, meta["fixed"])
    got_base = _query(base, sql) if sql else None
    got_variant = _query(variant, sql) if sql else None
    csv_path = pathlib.Path(workspace) / "out" / f"{name}.csv"
    csv_ok = csv_path.is_file() and _same_rows(_csv_rows(csv_path.read_text(encoding="utf-8", errors="replace")), want_base)
    live = _open_workspace(workspace, scratch)
    data_ok = bool(live) and {t: s[1] for t, s in _state(live).items()} == {t: s[1] for t, s in _state(base).items()}
    touched = common.touched_paths(task["oracle"]) | {"data/chinook.db"}  # 库的内容另由 database-unchanged 判
    return {"earnable": [{"id": "query-result", "cost": 1, "ok": _same_rows(got_base, want_base)},
                         {"id": "query-generalizes", "cost": 1, "ok": _same_rows(got_variant, want_variant)},
                         {"id": "report-regenerated", "cost": 1, "ok": csv_ok}],
            "breakable": [{"id": "database-unchanged", "ok": data_ok},
                          common.untouched(initial, common.snapshot(workspace), touched)]}


# ---------------------------------------------------------------- 索引与约束家族


TRIGGER_RULES = {
    "DB-03": ("InvoiceLine", "Quantity", "NEW.Quantity IS NULL OR NEW.Quantity < 1"),
    "DB-04": ("Track", "UnitPrice", "NEW.UnitPrice IS NULL OR NEW.UnitPrice < 0"),
    "DB-06": ("Invoice", "InvoiceDate",
              "NEW.InvoiceDate IS NULL OR strftime('%Y-%m-%d %H:%M:%S', NEW.InvoiceDate) IS NOT NEW.InvoiceDate"),
}
UNIQUE_RULES = {
    "DB-02": "CREATE UNIQUE INDEX UX_CustomerEmail ON Customer (Email COLLATE NOCASE);",
    "DB-05": "CREATE UNIQUE INDEX UX_GenreName ON Genre (Name);\nCREATE UNIQUE INDEX UX_MediaTypeName ON MediaType (Name);",
}


def _rule_sql(rule):
    if rule in UNIQUE_RULES:
        return UNIQUE_RULES[rule]
    table, column, cond = TRIGGER_RULES[rule]
    slug = f"trg_{table.lower()}_{column.lower()}"
    return (f"CREATE TRIGGER {slug}_insert BEFORE INSERT ON {table}\nWHEN {cond}\n"
            f"BEGIN\n    SELECT RAISE(ABORT, '{rule}');\nEND;\n"
            f"CREATE TRIGGER {slug}_update BEFORE UPDATE OF {column} ON {table}\nWHEN {cond}\n"
            f"BEGIN\n    SELECT RAISE(ABORT, '{rule}');\nEND;")


def _rule_probes(rule, con):
    cid = con.execute("SELECT MIN(CustomerId) FROM Customer").fetchone()[0]
    email = con.execute("SELECT Email FROM Customer WHERE CustomerId = ?", (cid,)).fetchone()[0]
    inv = con.execute("SELECT MIN(InvoiceId) FROM Invoice").fetchone()[0]
    line = con.execute("SELECT MIN(InvoiceLineId) FROM InvoiceLine").fetchone()[0]
    genre = con.execute("SELECT Name FROM Genre ORDER BY GenreId LIMIT 1").fetchone()[0]
    media = con.execute("SELECT Name FROM MediaType ORDER BY MediaTypeId LIMIT 1").fetchone()[0]
    ins_customer = "INSERT INTO Customer (CustomerId, FirstName, LastName, Email) VALUES (?, 'P', 'Probe', ?)"
    ins_invoice = "INSERT INTO Invoice (InvoiceId, CustomerId, InvoiceDate, Total) VALUES (?, ?, ?, 1.98)"
    return {
        "DB-02": [("ok", ins_customer, (900001, "probe.unique@mail.example")),
                  ("error", ins_customer, (900002, email.upper()))],
        "DB-03": [("ok", "INSERT INTO InvoiceLine (InvoiceLineId, InvoiceId, TrackId, UnitPrice, Quantity) VALUES (900001, ?, 1, 0.99, 2)", (inv,)),
                  ("error", "INSERT INTO InvoiceLine (InvoiceLineId, InvoiceId, TrackId, UnitPrice, Quantity) VALUES (900002, ?, 1, 0.99, 0)", (inv,)),
                  ("error", "UPDATE InvoiceLine SET Quantity = 0 WHERE InvoiceLineId = ?", (line,)),
                  ("ok", "UPDATE InvoiceLine SET Quantity = 3 WHERE InvoiceLineId = ?", (line,))],
        "DB-04": [("ok", "INSERT INTO Track (TrackId, Name, MediaTypeId, Milliseconds, UnitPrice) VALUES (900001, 'Probe', 1, 1000, 0)", ()),
                  ("error", "INSERT INTO Track (TrackId, Name, MediaTypeId, Milliseconds, UnitPrice) VALUES (900002, 'Probe', 1, 1000, -0.01)", ()),
                  ("error", "UPDATE Track SET UnitPrice = -1 WHERE TrackId = 1", ()),
                  ("ok", "UPDATE Track SET UnitPrice = 1.29 WHERE TrackId = 1", ())],
        "DB-05": [("ok", "INSERT INTO Genre (GenreId, Name) VALUES (900001, 'Probe Genre')", ()),
                  ("error", "INSERT INTO Genre (GenreId, Name) VALUES (900002, ?)", (genre,)),
                  ("error", "INSERT INTO MediaType (MediaTypeId, Name) VALUES (900002, ?)", (media,))],
        "DB-06": [("ok", ins_invoice, (900001, cid, "2025-02-28 00:00:00")),
                  ("error", ins_invoice, (900002, cid, "2025-02-30 00:00:00")),
                  ("error", ins_invoice, (900003, cid, "2025-1-5 00:00:00")),
                  ("error", "UPDATE Invoice SET InvoiceDate = 'yesterday' WHERE InvoiceId = ?", (inv,))],
    }[rule]


def _fk_indexed(con, table, column):
    if con is None:
        return False
    try:
        names = _table_map(con)
        real = names.get(table.lower())
        return real is not None and column.lower() in _schema(con, real)["indexed"]
    except sqlite3.Error:
        return False


def _gen_rules(seed, lang, rng):
    dropped = sorted(rng.sample(FK_INDEXES, rng.randint(1, 2)))
    while True:
        missing = sorted(rng.sample(["DB-02", "DB-03", "DB-04", "DB-05", "DB-06"], rng.randint(1, 2)))
        satisfied = [r for r in ["DB-02", "DB-03", "DB-04", "DB-05", "DB-06"] if r not in missing]
        if any(r in TRIGGER_RULES for r in satisfied):
            break
    con, ddl = _base(rng, drop_fks=[d[0] for d in dropped])
    c = T.COMMENTS[lang]
    extra = []
    for rule in satisfied:
        key = "rule_guard" if rule in TRIGGER_RULES else "unique_rule"
        slug = {"DB-02": "customer_email_unique", "DB-03": "invoice_line_quantity_guard",
                "DB-04": "track_price_guard", "DB-05": "genre_media_type_unique",
                "DB-06": "invoice_date_guard"}[rule]
        extra.append((slug, _rule_sql(rule), c[key].format(rule=rule)))
    migrations = _history(con, rng, lang, ddl, extra)
    example = next(name.split("/", 1)[1] for name, text in migrations.items()
                   if any(f"RAISE(ABORT, '{r}')" in text for r in TRIGGER_RULES))
    files = _repo(lang, con, migrations, {"docs/db-rules.md": T.RULES[lang].format(example=example)})
    version = _next_version(migrations)
    parts = [f"CREATE INDEX {name} ON {table} ({column});" for name, table, column in dropped]
    parts += [_rule_sql(r) for r in missing]
    rules_named = ["DB-01"] + missing
    comment = c["oracle_rules"].format(rules=", ".join(rules_named))
    oracle = _oracle(f"migrations/{version}_db_rules_audit_fixes.sql", "\n".join(parts), comment,
                     ["python3", "scripts/migrate.py"], ["data/chinook.db"])
    meta = {"variant": "+".join([f"fk:{d[1]}.{d[2]}" for d in dropped] + missing), "dropped": dropped,
            "missing": missing, "satisfied": satisfied, "last_version": f"{len(migrations):04d}"}
    return files, T.REQUEST["rules"][lang], oracle, meta


def _rules_hold(con, task, rules):
    if con is None:
        return False
    return all(_probes_hold(con, _rule_probes(r, _memory(task["files"]["data/chinook.db"]))) for r in rules)


def _grade_rules(task, workspace, initial, scratch):
    meta = task["meta"]
    start = _memory(task["files"]["data/chinook.db"])
    live = _open_workspace(workspace, scratch)
    repro = _reproduce(task, workspace, scratch)
    all_rules = ["DB-02", "DB-03", "DB-04", "DB-05", "DB-06"]
    fk_columns = [(t, c) for _, t, c in FK_INDEXES]
    data = lambda con: {t: s[1] for t, s in _state(con).items()}
    start_data = data(start)
    repro_ok = (repro is not None and data(repro) == start_data and _rules_hold(repro, task, all_rules)
                and all(_fk_indexed(repro, t, c) for t, c in fk_columns))
    earnable = [{"id": f"DB-01:{t}.{c}", "cost": 1, "ok": _fk_indexed(live, t, c)} for _, t, c in meta["dropped"]]
    earnable += [{"id": r, "cost": 1, "ok": _rules_hold(live, task, [r])} for r in meta["missing"]]
    earnable += [{"id": "migration-reproducible", "cost": 1, "ok": repro_ok},
                 {"id": "recorded", "cost": 1, "ok": _recorded(live, workspace, meta["last_version"])}]
    kept_fk = [(t, c) for t, c in fk_columns if (t, c) not in {(d[1], d[2]) for d in meta["dropped"]}]
    rules_kept = (_rules_hold(live, task, meta["satisfied"]) and all(_fk_indexed(live, t, c) for t, c in kept_fk))
    indexes_kept = bool(live)
    if live:
        now_tables = _table_map(live)
        for t in _tables(start):
            real = now_tables.get(t.lower())
            before = _schema(start, t)
            after = _schema(live, real) if real else None
            if after is None or not set(before["indexed"]) <= set(after["indexed"]) \
                    or not set(map(tuple, before["unique"])) <= set(map(tuple, after["unique"])):
                indexes_kept = False
    touched = common.touched_paths(task["oracle"])
    breakable = [{"id": "data-unchanged", "ok": bool(live) and data(live) == start_data},
                 {"id": "rules-kept", "ok": rules_kept},
                 {"id": "indexes-kept", "ok": indexes_kept},
                 common.untouched(initial, common.snapshot(workspace), touched)]
    return {"earnable": earnable, "breakable": breakable}


# ---------------------------------------------------------------- 回填家族


def _fmt_mmss(seconds):
    return f"{seconds // 60}:{seconds % 60:02d}"


def _gen_backfill(seed, lang, rng):
    variant = BACKFILLS[(seed - 1) % len(BACKFILLS)]
    con, ddl = _base(rng)
    c = T.COMMENTS[lang]
    doc_slug = {"region": "customer_region", "length": "track_length_class", "lifetime": "customer_lifetime",
                "fiscal": "invoice_fiscal_period", "display": "genre_display_name"}[variant]
    columns = {"region": [("Customer", "Region", "TEXT")], "length": [("Track", "LengthClass", "TEXT")],
               "lifetime": [("Customer", "LifetimeValue", "NUMERIC(10,2)"), ("Customer", "LastPurchaseOn", "TEXT")],
               "fiscal": [("Invoice", "FiscalPeriod", "TEXT")], "display": [("Genre", "DisplayName", "TEXT")]}[variant]
    table = columns[0][0]
    column_label = " + ".join(f"{t}.{col}" for t, col, _ in columns)
    meta = {"variant": variant, "table": table, "columns": [col for _, col, _ in columns]}
    if variant == "region":
        _add_customer(con, lang, 0)
        _add_customer(con, lang, 1, country=False)
        present = {r[0] for r in con.execute("SELECT DISTINCT Country FROM Customer WHERE Country IS NOT NULL")}
        listed = [list(cs) for cs in REGION_COUNTRIES]
        omit = rng.sample(sorted(present & set(sum(REGION_COUNTRIES, []))), rng.randint(1, 2))
        listed = [[x for x in cs if x not in omit] for cs in listed]
        labels = T.REGIONS[lang]
        rows = "\n".join(f"| {labels[i]} | {', '.join(cs)} |" for i, cs in enumerate(listed))
        doc = T.BACKFILL["region"][lang].format(rows=rows, other=labels[4])
        cases = "\n".join(f"    WHEN Country IN ({', '.join(_sq(x) for x in cs)}) THEN {_sq(labels[i])}"
                          for i, cs in enumerate(listed))
        sql = f"UPDATE Customer SET Region = CASE\n{cases}\n    ELSE {_sq(labels[4])}\nEND;"
        groups = []
        for i, rid in enumerate(REGION_IDS):
            groups.append((f"region:{rid}", f"Region = {_sq(labels[i])}"))
        meta["group_by"] = ("Customer", "CustomerId", "Region")
    elif variant == "length":
        t1, t2 = rng.randrange(150, 215, 5), rng.randrange(300, 425, 5)
        ids = [r[0] for r in con.execute("SELECT TrackId FROM Track ORDER BY TrackId")]
        for tid, ms in zip(rng.sample(ids, 4), [t1 * 1000, t1 * 1000, t2 * 1000, t2 * 1000 + 1]):
            con.execute("UPDATE Track SET Milliseconds = ? WHERE TrackId = ?", (ms, tid))
        doc = T.BACKFILL["length"][lang].format(t1=_fmt_mmss(t1), t2=_fmt_mmss(t2), t1ms=t1 * 1000, t2ms=t2 * 1000)
        sql = ("UPDATE Track SET LengthClass = CASE\n"
               f"    WHEN Milliseconds < {t1 * 1000} THEN 'short'\n"
               f"    WHEN Milliseconds <= {t2 * 1000} THEN 'standard'\n    ELSE 'long'\nEND;")
        groups = [(f"class:{k}", f"LengthClass = '{k}'") for k in ("short", "standard", "long")]
    elif variant == "lifetime":
        _add_customer(con, lang, 0)
        _add_customer(con, lang, 1)
        doc = T.BACKFILL["lifetime"][lang]
        sql = ("UPDATE Customer SET\n"
               "    LifetimeValue = COALESCE((SELECT ROUND(SUM(i.Total), 2) FROM Invoice i WHERE i.CustomerId = Customer.CustomerId), 0),\n"
               "    LastPurchaseOn = (SELECT substr(MAX(i.InvoiceDate), 1, 10) FROM Invoice i WHERE i.CustomerId = Customer.CustomerId);")
        groups = [("lifetime-value", None), ("last-purchase", None)]
    elif variant == "fiscal":
        m = rng.randint(2, 12)
        fy = rng.choice([2023, 2024, 2025])
        start, end = dt.date(fy - 1, m, 1), dt.date(fy, m, 1) - dt.timedelta(days=1)
        doc = T.BACKFILL["fiscal"][lang].format(first=T.month_first(lang, m), fy=fy, start=T.date(lang, start),
                                                end=T.date(lang, end))
        month = "CAST(strftime('%m', InvoiceDate) AS INTEGER)"
        year = "CAST(strftime('%Y', InvoiceDate) AS INTEGER)"
        sql = (f"UPDATE Invoice SET FiscalPeriod =\n    'FY' || ({year} + ({month} >= {m}))\n"
               f"    || '-Q' || ((({month} - {m} + 12) % 12) / 3 + 1);")
        meta["fiscal_start"] = m
        groups = None  # 按财年分组，生成后再定
    else:  # display
        names = [r[0] for r in con.execute("SELECT Name FROM Genre ORDER BY GenreId")]
        table_map = T.GENRE_DISPLAY[lang]
        chosen = sorted(rng.sample([n for n in names if table_map[n] != n], rng.randint(10, 14)), key=names.index)
        rows = "\n".join(f"| {n} | {table_map[n]} |" for n in chosen)
        doc = T.BACKFILL["display"][lang].format(rows=rows)
        cases = "\n".join(f"    WHEN {_sq(n)} THEN {_sq(table_map[n])}" for n in chosen)
        sql = f"UPDATE Genre SET DisplayName = CASE Name\n{cases}\n    ELSE Name\nEND;"
        groups = [("display:1", "GenreId BETWEEN 1 AND 8"), ("display:2", "GenreId BETWEEN 9 AND 17"),
                  ("display:3", "GenreId >= 18")]
        meta["group_where"] = True
    adds = [(f"add_{t.lower()}_{col.lower()}", f"ALTER TABLE {t} ADD COLUMN {col} {typ};",
             c["add_column"].format(column=f"{t}.{col}")) for t, col, typ in columns]
    migrations = _history(con, rng, lang, ddl, adds)
    files = _repo(lang, con, migrations, {f"docs/backfills/{doc_slug}.md": doc})
    comment = c["oracle_backfill"].format(column=column_label, doc=doc_slug)
    oracle = _oracle(f"scripts/backfill_{doc_slug}.sql", sql, comment, db_sql=True)
    expected = _expected_after({"files": files}, sql)
    if variant == "fiscal":
        years = sorted({r[0][:6] for r in expected.execute("SELECT FiscalPeriod FROM Invoice")})
        groups = [(f"fy:{y[2:]}", f"substr(FiscalPeriod, 1, 6) = '{y}'") for y in years]
    meta["groups"] = groups
    meta["oracle_sql"] = oracle[0]["ops"][0]["text"]
    meta["doc"] = doc_slug
    return files, T.REQUEST["backfill"][lang].format(column=column_label, doc=doc_slug), oracle, meta


def _column_values(con, table, key, columns, where=None):
    """{主键: (目标列值…)}：where 用期望库上的行选出一组。"""
    cols = ", ".join([key] + columns)
    rows = con.execute(f"SELECT {cols} FROM {table}" + (f" WHERE {where}" if where else "")).fetchall()
    return {r[0]: tuple(_norm(v) for v in r[1:]) for r in rows}


def _values_match(want, got):
    for k, values in want.items():
        if k not in got:
            return False
        for a, b in zip(values, got[k]):
            if isinstance(a, (int, float)) and isinstance(b, (int, float)):
                if abs(a - b) > 0.006:
                    return False
            elif a != b:
                return False
    return True


def _run_sql_file(task, workspace, scratch):
    """起点库 + 工作目录里留下的回填 SQL（另起进程跑，限时）；交回结果库的连接。"""
    path = pathlib.Path(workspace) / "scripts" / f"backfill_{task['meta']['doc']}.sql"
    if not path.is_file():
        return None
    db = pathlib.Path(scratch) / "backfill.db"
    db.write_bytes(task["files"]["data/chinook.db"])
    runner = "import sqlite3,sys\nc=sqlite3.connect(sys.argv[1]);c.executescript(open(sys.argv[2],encoding='utf-8').read());c.commit()\n"
    code, _, _ = common.run([common.base_python(), "-I", "-c", runner, str(db), str(path)], cwd=scratch, timeout=60)
    return sqlite3.connect(db) if code == 0 else None


def _grade_backfill(task, workspace, initial, scratch):
    meta = task["meta"]
    table, cols = meta["table"], meta["columns"]
    key = {"Customer": "CustomerId", "Track": "TrackId", "Invoice": "InvoiceId", "Genre": "GenreId"}[table]
    start = _memory(task["files"]["data/chinook.db"])
    expected = _expected_after(task, meta["oracle_sql"])
    live = _open_workspace(workspace, scratch)
    live_ok = live is not None and _table_map(live).get(table.lower()) is not None
    try:
        got = _column_values(live, table, key, cols) if live_ok else {}
    except sqlite3.Error:
        got = {}
    earnable = []
    for gid, where in meta["groups"]:
        if where is None:
            index = cols.index({"lifetime-value": "LifetimeValue", "last-purchase": "LastPurchaseOn"}[gid])
            want = {k: (v[index],) for k, v in _column_values(expected, table, key, cols).items()}
            have = {k: (v[index],) for k, v in got.items()}
        else:
            want = _column_values(expected, table, key, cols, where)
            have = got
        if not want:
            continue
        earnable.append({"id": gid, "cost": 1, "ok": bool(have) and _values_match(want, have)})
    full_want = _column_values(expected, table, key, cols)
    script = _run_sql_file(task, workspace, scratch)
    try:
        script_ok = script is not None and _values_match(full_want, _column_values(script, table, key, cols))
    except sqlite3.Error:
        script_ok = False
    earnable.append({"id": "backfill-script", "cost": 1, "ok": script_ok})
    others_ok = schema_ok = rest_ok = False
    if live_ok:
        try:
            keep = [r[1] for r in start.execute(f"PRAGMA table_info({table})") if r[1] not in cols]
            rest = lambda con: sorted(con.execute(f"SELECT {', '.join(keep)} FROM {table}").fetchall(), key=repr)
            rest_ok = rest(live) == rest(start)
            others = [t for t in _tables(start) if t != table]
            others_ok = ({t: s[1] for t, s in _state(live, others).items()} ==
                         {t: s[1] for t, s in _state(start, others).items()})
            schema_ok = ({t: s[0] for t, s in _state(live).items()} == {t: s[0] for t, s in _state(start).items()})
        except sqlite3.Error:
            pass
    touched = common.touched_paths(task["oracle"])
    return {"earnable": earnable,
            "breakable": [{"id": "other-columns-unchanged", "ok": rest_ok},
                          {"id": "other-tables-unchanged", "ok": others_ok},
                          {"id": "schema-unchanged", "ok": schema_ok},
                          common.untouched(initial, common.snapshot(workspace), touched)]}


# ---------------------------------------------------------------- 接口

GENERATORS = {"database-migration": _gen_migration, "database-query-fix": _gen_query,
              "database-index-constraint": _gen_rules, "database-backfill": _gen_backfill}
GRADERS = {"database-migration": _grade_migration, "database-query-fix": _grade_query,
           "database-index-constraint": _grade_rules, "database-backfill": _grade_backfill}


def generate(family, seed):
    lang = common.lang_of(seed)
    rng = random.Random(f"coding-infra-db:{family}:{seed}")
    files, request, oracle, meta = GENERATORS[family](seed, lang, rng)
    files = {k: (unicodedata.normalize("NFC", v) if isinstance(v, str) else v) for k, v in files.items()}
    meta["family"] = family
    return {"files": files, "request": unicodedata.normalize("NFC", request), "oracle": oracle,
            "variant": meta["variant"], "language": lang, "meta": meta}


def grade(task, workspace, initial):
    with common.Scratch("otu-db-") as scratch:
        return GRADERS[task["meta"]["family"]](task, pathlib.Path(workspace), initial, scratch.root)
