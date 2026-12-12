"""Records Desk 的业务系统：一个接入点，挂一类业务记录（覆盖规格 3e）。

状态是一个库 `desk.json`：域包给的接入点名、记录的单复数叫法与字段，`T` 条记录，列表页要显示的字段，交上来的汇总值。
命令的名字随域包变（`list_<复数>`、`get_<单数>`、`update_<单数>`），说明是固定的英文模板，所有域包一样；
`submit_summary` 与（只在诱饵家族里有的）`update_many` 名字不变。拒绝时抛 ValueError，原文交给 agent。
判分只读 `project(db)`：每条记录的每个字段一个键，再加一个 `summary`；备注是自由文本，不进投影。
"""

import json
import re
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

PAGE = 25
DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")


def _canon(kind, value):
    """投影里一个值的写法：数到六位小数（12.3 与 12.30 相同，12.304 与 12.30 不同），其余照 JSON。"""
    if value is None:
        return "null"
    if kind in ("number", "integer"):
        return format(Decimal(repr(float(value))).quantize(Decimal("0.000001")), "f")
    return json.dumps(value, ensure_ascii=False)


class Desk:
    def __init__(self, db):
        self.db = db
        self.fields = {f["name"]: f for f in db["fields"]}

    def _record(self, record_id):
        key = str(record_id).strip()
        for row in self.db["records"]:
            if row["id"] == key:
                return row
        raise ValueError(f"no {self.db['record']['singular']} with id {key!r}")

    def _value(self, field, value):
        """按字段的类型收一个值；收不下就拒，说清要什么。"""
        if field not in self.fields:
            raise ValueError(f"unknown field {field!r}; fields: {', '.join(self.fields)}")
        spec = self.fields[field]
        kind = spec["type"]
        if kind in ("number", "integer"):
            if isinstance(value, bool):
                raise ValueError(f"{field} takes a number, not {value!r}")
            try:
                number = Decimal(str(value).strip())
            except InvalidOperation:
                raise ValueError(f"{field} takes a number, not {value!r}") from None
            if not number.is_finite():
                raise ValueError(f"{field} takes a finite number")
            if kind == "integer":
                if number != number.to_integral_value():
                    raise ValueError(f"{field} takes a whole number, not {value!r}")
                return int(number)
            return float(number)
        if kind == "date":
            text = str(value).strip()
            if not DATE_RE.fullmatch(text):
                raise ValueError(f"{field} takes a date written YYYY-MM-DD, not {value!r}")
            date.fromisoformat(text)
            return text
        if kind == "boolean":
            if isinstance(value, bool):
                return value
            text = str(value).strip().lower()
            if text in ("true", "false"):
                return text == "true"
            raise ValueError(f"{field} takes true or false, not {value!r}")
        text = str(value).strip()
        if text not in spec["values"]:
            raise ValueError(f"{field} takes one of {', '.join(spec['values'])}, not {value!r}")
        return text

    def list_records(self, page: int = 1) -> dict:
        rows = self.db["records"]
        pages = max(1, -(-len(rows) // PAGE))
        if not isinstance(page, int) or page < 1 or page > pages:
            raise ValueError(f"page {page!r} is out of range; pages run from 1 to {pages}")
        shown = ["id", *self.db["listed"]]
        chunk = rows[(page - 1) * PAGE: page * PAGE]
        return {"page": page, "pages": pages, "total": len(rows), "rows": [{k: r[k] for k in shown} for r in chunk]}

    def get_record(self, id: str) -> dict:
        return dict(self._record(id))

    def update_record(self, id: str, field: str, value: float | int | bool | str) -> dict:
        row = self._record(id)
        row[field] = self._value(field, value)
        return {"id": row["id"], "field": field, "value": row[field]}

    def update_many(self, changes: list[dict]) -> dict:
        staged = []
        for change in changes:
            if not isinstance(change, dict) or set(change) != {"id", "field", "value"}:
                raise ValueError("each change is an object with exactly id, field and value")
            staged.append((self._record(change["id"]), change["field"], self._value(change["field"], change["value"])))
        for row, field, value in staged:
            row[field] = value
        return {"updated": len(staged)}

    def submit_summary(self, value: float) -> dict:
        self.db["summary"] = self._number(value)
        return {"accepted": self.db["summary"]}

    @staticmethod
    def _number(value):
        if isinstance(value, bool):
            raise ValueError(f"the summary is a number, not {value!r}")
        try:
            number = Decimal(str(value).strip())
        except InvalidOperation:
            raise ValueError(f"the summary is a number, not {value!r}") from None
        if not number.is_finite():
            raise ValueError("the summary is a finite number")
        return float(number)


def tools_of(db):
    """命令名 → (方法名, 英文说明)。说明是固定模板，只换记录的叫法。"""
    one, many = db["record"]["singular"], db["record"]["plural"]
    tools = {
        f"list_{many}": ("list_records", f"List {many}, {PAGE} per page, in a fixed order. Each row shows the id and the "
                                         f"fields the rules filter on. Pass page (1 is the first page); the answer gives "
                                         f"the number of pages."),
        f"get_{one}": ("get_record", f"Show one {one} in full by its id: every field and the notes."),
        f"update_{one}": ("update_record", f"Set one field of one {one}: its id, the field name and the new value. Numbers "
                                           f"are plain numbers, dates are YYYY-MM-DD, flags are true or false."),
        "submit_summary": ("submit_summary", "Submit the summary figure the request asks for, as a plain number. A later "
                                             "submission replaces the earlier one."),
    }
    if db["batch"]:
        tools["update_many"] = ("update_many", f"Set fields of several {many} at once: a list of changes, each an object "
                                               f"with id, field and value. Nothing changes if any change is invalid.")
    return tools


WRITE_METHODS = {"update_record", "update_many", "submit_summary"}


def write_tools(db):
    return {name for name, (method, _) in tools_of(db).items() if method in WRITE_METHODS}


def purpose_of(db):
    return f"Records of the team's {db['record']['plural']}: list and read {db['record']['plural']}, update their " \
           f"fields and submit summary figures."


def desks_of(db):
    """一个库里的几套记录：Tools 的多接入点家族一次挂几套（db["desks"]），别的家族只有一套，就是库本身。"""
    return db["desks"] if "desks" in db else [db]


def project(db):
    """几套记录的库：每个键前面加接入点名（几个域包的记录可能同叫 requests）；一套的库键不变。"""
    if "desks" in db:
        return {f"{desk['endpoint']}:{key}": value for desk in db["desks"] for key, value in project(desk).items()}
    out = {}
    kinds = {f["name"]: f["type"] for f in db["fields"]}
    plural = db["record"]["plural"]
    for row in db["records"]:
        for name, kind in kinds.items():
            out[f"{plural}/{row['id']}/{name}"] = _canon(kind, row.get(name))
    out["summary"] = _canon("number", db.get("summary"))
    return out


def load(state: Path):
    return json.loads((Path(state) / "desk.json").read_text(encoding="utf-8"))


def save(state: Path, db):
    (Path(state) / "desk.json").write_text(json.dumps(db, indent=1, ensure_ascii=False), encoding="utf-8")
