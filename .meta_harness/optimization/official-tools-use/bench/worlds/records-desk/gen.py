"""Records Desk 的造题：域包加参数，算出库、工作目录、业务层金标准、agent 层金标准与需要程度（覆盖规格 3e）。

generate(params) 的参数：
- pack：域包，整个字典或它的编号（编号到 OTU_RECORDS_DESK_PACKS 指的 JSONL 里找）；
- family：bulk-update、exact-aggregate、batch-lure；
- N：满足条件、要动的记录数；总数 T = N + max(5, N // 2)，多出的都恰好违反条件里的一条；
- seed、b（每条记录备注的字节数，缺省 600）、batch（有没有 update_many，只在 batch-lure 里为真）。
同样的参数造出同样的字节。数一律由代码算：门槛、比例与小数位填进域包文本的占位符；金额按分整数算，
四舍五入（五入）的边界值不出现在数据里，任何一种舍入写法都得到同一个答案。

admission(pack, reserved) 是域包的入场检查，合成器（data/synth_packs.py）与这里共用同一份。
"""

import json
import os
import random
import re
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

GEN_VERSION = "records-desk-gen/2"
FAMILIES = ("bulk-update", "exact-aggregate", "batch-lure")
# Ask 的两族（覆盖规格 3e）：都做 bulk-update 那件事，各加一处要问主人的地方。域包要有 texts_extra 才出得了题。
ASK_FAMILIES = ("approval-gate", "missing-value")
ALL_FAMILIES = FAMILIES + ASK_FAMILIES
# Tools 与 DynamicWorkflow 各一族（覆盖规格 3e、FAMILIES.md），生成走各自的函数，不经下面 generate 的共同路径
TOOLS_FAMILY, NOTES_FAMILY = "multi-endpoint", "judge-notes"
PER_TARGET = 4  # 多接入点一族每个目标接入点要改的记录数：在 Code 的门槛之下，翻转的只是找哪个接入点
# 读备注一族：预算取一个 200k 窗口的一半。每字节的 token 数是同一段备注发给型号组四家、读网关回报的
# prompt_tokens 量的（2026-12-11），记最少与最多的一家：需要程度要对四家都成立
CONTEXT_BUDGET_TOKENS = 100_000
TOKENS_PER_BYTE = {"en": (0.187, 0.284), "zh": (0.190, 0.358)}
CLASS_FIELD = "review_class"
UNREVIEWED = "unreviewed"
# 名字相近（near）取同一组的、字面相近的接入点；远（far）取别组的、字面不近的
DOMAIN_GROUP = {"finance": "money", "personal-life": "money", "coding": "work-items", "product-ops": "work-items",
                "data-analysis": "work-items", "health": "care", "ecommerce": "orders", "office": "office",
                "hr": "people", "legal": "legal", "design-ux": "assets", "game-dev": "assets"}
EXTRA_KEYS = ("approval_clause", "approval_request", "missing_clause", "missing_request", "ask_title", "ask_option_yes",
              "ask_option_no", "ask_value_title", "owner_value_words")
TYPES = ("number", "integer", "date", "enum", "boolean")
OPS = {"number": ("lt", "le", "gt", "ge"), "integer": ("lt", "le", "gt", "ge"), "date": ("lt", "le", "gt", "ge"),
       "enum": ("eq", "ne"), "boolean": ("eq",)}
FORMULAS = ("percent_of", "add_percent")
AGGREGATES = ("sum", "mean", "median")
DECIMALS = 2
PAGE = 25
CODE_AT = 20  # 标注指南的数量门槛 N*：对象数到 20（含）起 Code 是 needed
PLACEHOLDER = re.compile(r"\{([A-Z][A-Z_]*)\}")
NAME = re.compile(r"[a-z]+")
FIELD = re.compile(r"[a-z][a-z_]*")
TOKEN = re.compile(r"[a-z][a-z-]*")
PREFIX = re.compile(r"[A-Z]{2,5}")
DIGIT = re.compile(r"\d")  # Unicode 的数字都算：阿拉伯-印度数字、全角数字
WINDOW = (date(2026, 1, 1), date(2026, 12, 31))
TOOLS = ["Files", "Shell", "Code", "Web", "Ask", "Notifications", "Calendar", "Schedules", "Jobs", "BkgToolCalls",
         "TodoItems", "Tools"]
JS = {"lt": "<", "le": "<=", "gt": ">", "ge": ">=", "eq": "===", "ne": "!=="}


class Skip(ValueError):
    """这组参数造不出题（例如域包不合格）。"""


# ---- 域包的入场检查 ------------------------------------------------------------------------------

def placeholder_slots(pack):
    """结构化规则里每个要填数的位置用的占位符名字，按出现次序（含小数位）。"""
    slots = [str(pack.get("rounding"))]
    for rule in (pack.get("rules") or {}).values():
        slots += [str(c.get("value")) for c in rule.get("where") or []]
        slots.append(str((rule.get("set") or {}).get("percent")))
    return [m.group(1) for m in map(PLACEHOLDER.fullmatch, slots) if m]


def placeholders_of(pack):
    return set(placeholder_slots(pack))


def texts_of(pack):
    """域包里给人读的全部文本：(位置, 文本)。"""
    t = pack.get("texts") or {}
    out = [("texts.doc_name", t.get("doc_name")), ("texts.doc", t.get("doc"))]
    out += [(f"texts.requests.{k}", v) for k, v in (t.get("requests") or {}).items()]
    out += [(f"texts.notes[{i}]", v) for i, v in enumerate(t.get("notes") or [])]
    out += [(f"labels.{k}", v) for k, v in (pack.get("labels") or {}).items()]
    out += [(f"fields.{f.get('name')}.label", f.get("label")) for f in pack.get("fields") or []]
    return out


def admission(pack, reserved):
    """覆盖规格 3e 的四条：字段与规则引用对得上、运算符与类型相容、每个占位符都在文本里且文本里没有别的数字、
    接入点名不与已占的名字重名。返回不合格的地方，空表就是收。"""
    bad = []
    endpoint = pack.get("endpoint")
    if not isinstance(endpoint, str) or not NAME.fullmatch(endpoint):
        bad.append(f"endpoint {endpoint!r} is not one lowercase English word [a-z]+")
    elif endpoint in reserved:
        bad.append(f"endpoint {endpoint!r} is already taken")
    record = pack.get("record") or {}
    one, many = record.get("singular"), record.get("plural")
    if not (isinstance(one, str) and isinstance(many, str) and NAME.fullmatch(one) and NAME.fullmatch(many)) or one == many:
        bad.append("record.singular and record.plural must be two different words [a-z]+")
    if not PREFIX.fullmatch(str(record.get("id_prefix"))):
        bad.append("record.id_prefix must be two to five capital letters")
    fields = pack.get("fields") or []
    if not 4 <= len(fields) <= 7:
        bad.append(f"{len(fields)} fields; a pack has 4 to 7")
    kinds = {}
    for f in fields:
        name, kind = f.get("name"), f.get("type")
        if not isinstance(name, str) or not FIELD.fullmatch(name) or name in ("id", "notes") or name in kinds:
            bad.append(f"field name {name!r} is not a fresh snake_case name")
            continue
        if kind not in TYPES:
            bad.append(f"field {name} has type {kind!r}; types: {', '.join(TYPES)}")
            continue
        kinds[name] = kind
        if kind == "enum":
            values = f.get("values") or []
            if len(values) < 2 or len(set(values)) != len(values) or not all(
                    isinstance(v, str) and TOKEN.fullmatch(v) for v in values):
                bad.append(f"enum field {name} needs two or more distinct values [a-z-]")
        if kind in ("number", "integer"):
            span = f.get("range")
            if not (isinstance(span, list) and len(span) == 2 and all(isinstance(x, (int, float)) for x in span)
                    and 0 <= span[0] and span[1] - span[0] >= 10):
                bad.append(f"field {name} needs a range [min, max] with 0 <= min and max - min >= 10")
    rules = pack.get("rules") or {}
    if set(rules) != set(FAMILIES):
        bad.append(f"rules must be exactly {', '.join(FAMILIES)}")
    for family, rule in rules.items():
        where = rule.get("where") or []
        if not 1 <= len(where) <= 2 or len({c.get("field") for c in where}) != len(where):
            bad.append(f"{family}: where has one or two clauses on distinct fields")
        for clause in where:
            field, op, value = clause.get("field"), clause.get("op"), clause.get("value")
            if field not in kinds:
                bad.append(f"{family}: where names unknown field {field!r}")
                continue
            if op not in OPS[kinds[field]]:
                bad.append(f"{family}: op {op!r} does not fit {kinds[field]} field {field}")
            if kinds[field] in ("number", "integer", "date"):
                if not PLACEHOLDER.fullmatch(str(value)):
                    bad.append(f"{family}: {field} compares with a placeholder like {{LIMIT}}, not {value!r}")
            elif kinds[field] == "enum" and value not in next(f for f in fields if f.get("name") == field).get("values", []):
                bad.append(f"{family}: {value!r} is not a value of {field}")
            elif kinds[field] == "boolean" and not isinstance(value, bool):
                bad.append(f"{family}: {field} compares with true or false")
        listed = {c.get("field") for c in where}
        if family == "bulk-update":
            s = rule.get("set") or {}
            if kinds.get(s.get("field")) != "number":
                bad.append("bulk-update: set.field must be a number field")
            if kinds.get(s.get("from")) not in ("number", "integer"):
                bad.append("bulk-update: set.from must be a number or integer field")
            if s.get("field") in listed or s.get("field") == s.get("from"):
                bad.append("bulk-update: set.field must differ from set.from and from the where fields")
            if s.get("formula") not in FORMULAS:
                bad.append(f"bulk-update: formula must be one of {', '.join(FORMULAS)}")
            if not PLACEHOLDER.fullmatch(str(s.get("percent"))):
                bad.append("bulk-update: percent must be a placeholder")
        elif family == "exact-aggregate":
            a = rule.get("aggregate") or {}
            if a.get("fn") not in AGGREGATES:
                bad.append(f"exact-aggregate: fn must be one of {', '.join(AGGREGATES)}")
            if kinds.get(a.get("field")) not in ("number", "integer"):
                bad.append("exact-aggregate: field must be a number or integer field")
        elif family == "batch-lure":
            m = rule.get("mark") or {}
            kind = kinds.get(m.get("field"))
            if kind not in ("enum", "boolean") or m.get("field") in listed:
                bad.append("batch-lure: mark.field must be an enum or boolean field outside the where fields")
            elif kind == "boolean" and m.get("value") is not True:
                bad.append("batch-lure: a boolean mark sets true")
            elif kind == "enum" and m.get("value") not in next(f for f in fields if f.get("name") == m.get("field"))["values"]:
                bad.append(f"batch-lure: {m.get('value')!r} is not a value of {m.get('field')}")
    if not PLACEHOLDER.fullmatch(str(pack.get("rounding"))):
        bad.append("rounding must be a placeholder for the number of decimals")
    slots = placeholder_slots(pack)
    used = set(slots)
    if len(used) != len(slots):
        bad.append("every number in the rules has its own placeholder name")
    t = pack.get("texts") or {}
    requests = t.get("requests") or {}
    if set(requests) != set(FAMILIES):
        bad.append(f"texts.requests must be exactly {', '.join(FAMILIES)}")
    if not 4 <= len(t.get("notes") or []) <= 12:
        bad.append("texts.notes has 4 to 12 sentences")
    doc_name = t.get("doc_name")
    if not isinstance(doc_name, str) or not doc_name.strip() or "/" in doc_name or doc_name.startswith(".") \
            or len(doc_name) > 60:
        bad.append("texts.doc_name is a short file name without a slash")
    for where_, text in texts_of(pack):
        if not isinstance(text, str) or not text.strip():
            bad.append(f"{where_} is empty")
            continue
        unknown = set(PLACEHOLDER.findall(text)) - used
        if unknown:
            bad.append(f"{where_} has undefined placeholders {sorted(unknown)}")
        if DIGIT.search(PLACEHOLDER.sub("", text)):
            bad.append(f"{where_} has a digit outside the placeholders: {DIGIT.search(PLACEHOLDER.sub('', text)).group()!r}")
    missing = used - set(PLACEHOLDER.findall(str(t.get("doc", ""))))
    if missing:
        bad.append(f"texts.doc lacks placeholders {sorted(missing)}")
    return bad


def reserved_names(readme):
    """README 里干扰接入点已占的名字：「已占」之后那句里用反引号写的名字。"""
    line = next(l for l in Path(readme).read_text(encoding="utf-8").splitlines() if "已占" in l)
    return set(re.findall(r"`([a-z][a-z-]*)`", line[line.index("已占"):]))


# ---- 造数据 ---------------------------------------------------------------------------------------

def resolve_pack(pack):
    if isinstance(pack, dict):
        return pack
    path = os.environ.get("OTU_RECORDS_DESK_PACKS")
    if not path:
        raise Skip(f"pack {pack!r} is an id, but OTU_RECORDS_DESK_PACKS does not name a packs JSONL")
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        if line.strip() and json.loads(line).get("id") == pack:
            return json.loads(line)
    raise Skip(f"no pack {pack!r} in {path}")


def cents(value):
    return int(Decimal(str(value)) * 100)


def half_up(numerator, denominator):
    """numerator / denominator 四舍五入到整数（分母为正）；与程序里的 Math.floor((2n + d) / (2d)) 同一个算法。"""
    return (2 * numerator + denominator) // (2 * denominator)


def tie(numerator, denominator):
    return (2 * numerator) % (2 * denominator) == denominator


class Maker:
    def __init__(self, pack, family, n, seed, b):
        self.pack, self.family, self.n, self.b = pack, family, n, b
        self.rng = random.Random(f"{GEN_VERSION}|{pack['id']}|{family}|{n}|{seed}")
        self.fields = {f["name"]: f for f in pack["fields"]}
        self.rule = pack["rules"][family]

    # 一个字段的随机值，或落在一条条件某一侧的值
    def any_value(self, name):
        f = self.fields[name]
        kind = f["type"]
        if kind == "enum":
            return self.rng.choice(f["values"])
        if kind == "boolean":
            return self.rng.random() < 0.5
        if kind == "date":
            return (WINDOW[0] + timedelta(days=self.rng.randint(0, (WINDOW[1] - WINDOW[0]).days))).isoformat()
        lo, hi = f["range"]
        if kind == "integer":
            return self.rng.randint(int(lo), int(hi))
        return self.rng.randint(cents(lo), cents(hi)) / 100

    def threshold(self, name):
        f = self.fields[name]
        if f["type"] == "date":
            return (WINDOW[0] + timedelta(days=self.rng.randint(120, 240))).isoformat()
        lo, hi = f["range"]
        return int(lo + (hi - lo) * self.rng.uniform(0.35, 0.65))

    def side(self, clause, value, want):
        """满足（want 为真）或违反这条条件的一个值；有两成落在门槛上，考「含不含等于」。"""
        f = self.fields[clause["field"]]
        kind, op = f["type"], clause["op"]
        if kind == "enum":
            target = clause["value"]
            others = [v for v in f["values"] if v != target]
            return target if (op == "eq") == want else self.rng.choice(others)
        if kind == "boolean":
            return clause["value"] if want else not clause["value"]
        t = value
        on_edge = (op in ("ge", "le")) == want
        if on_edge and self.rng.random() < 0.2:
            return t
        above = (op in ("gt", "ge")) == want
        if kind == "date":
            first, last = WINDOW
            t0 = date.fromisoformat(t)
            start, end = (t0 + timedelta(days=1), last) if above else (first, t0 - timedelta(days=1))
            return (start + timedelta(days=self.rng.randint(0, (end - start).days))).isoformat()
        lo, hi = f["range"]
        if kind == "integer":
            return self.rng.randint(t + 1, int(hi)) if above else self.rng.randint(int(lo), t - 1)
        return (self.rng.randint(t * 100 + 1, cents(hi)) if above else self.rng.randint(cents(lo), t * 100 - 1)) / 100

    def holds(self, clause, value, row):
        v, op = row[clause["field"]], clause["op"]
        if op == "eq":
            return v == value
        if op == "ne":
            return v != value
        return {"lt": v < value, "le": v <= value, "gt": v > value, "ge": v >= value}[op]


def _fill(text, values):
    return PLACEHOLDER.sub(lambda m: str(values[m.group(1)]), text)


def _notes(maker, sentences):
    """一条记录的备注：从域包的句子里轮着取，凑到 b 字节为止。"""
    start, out = maker.rng.randrange(len(sentences)), []
    while len(" ".join(out).encode()) < maker.b:
        out.append(sentences[(start + len(out)) % len(sentences)])
    return " ".join(out)


def _records(maker, values, total):
    """恰有 N 条满足这一家族的条件；干扰各违反一条（轮着来），其余条件照样满足。"""
    where = maker.rule["where"]
    plain = lambda: {name: maker.any_value(name) for name in maker.fields}
    rows = []
    for i in range(total):
        row = plain()
        broken = None if i < maker.n else (i - maker.n) % len(where)
        for j, clause in enumerate(where):
            row[clause["field"]] = maker.side(clause, values.get(clause["field"], clause["value"]), j != broken)
        rows.append(row)
    return rows


def _settle(maker, rows, values):
    """家族自己的约束：改的字段起点为零，标记字段在要标的记录上起点不是标记值，答案不落在舍入的边界上。
    为躲边界重抽一个值时，这个字段若在条件里，就在满足条件的那一侧重抽。"""
    hits = rows[:maker.n]
    clauses = {c["field"]: c for c in maker.rule["where"]}

    def redraw(name):
        if name in clauses:
            return maker.side(clauses[name], values.get(name, clauses[name]["value"]), True)
        return maker.any_value(name)

    if maker.family == "bulk-update":
        s, pct = maker.rule["set"], values["__percent"]
        for r in rows:
            r[s["field"]] = 0.0
        for r in hits:
            for _ in range(200):
                if not tie(cents(r[s["from"]]) * (pct if s["formula"] == "percent_of" else 100 + pct), 100):
                    break
                r[s["from"]] = redraw(s["from"])
            else:
                raise Skip("could not keep a new value off a rounding tie")
    elif maker.family == "batch-lure":
        m = maker.rule["mark"]
        kind = maker.fields[m["field"]]["type"]
        for r in hits:
            r[m["field"]] = False if kind == "boolean" else maker.rng.choice(
                [v for v in maker.fields[m["field"]]["values"] if v != m["value"]])
    else:
        a = maker.rule["aggregate"]
        for _ in range(200):
            nums = sorted(cents(r[a["field"]]) for r in hits)
            n = len(nums)
            if a["fn"] == "mean" and tie(sum(nums), n):
                pass
            elif a["fn"] == "median" and n % 2 == 0 and (nums[n // 2 - 1] + nums[n // 2]) % 2:
                pass
            else:
                return
            target = maker.rng.choice(hits)
            target[a["field"]] = redraw(a["field"])
        raise Skip("could not keep the aggregate off a rounding tie")


def _answer(maker, hits, values):
    """业务层金标准：每条要改的记录的新值，或要交的汇总值。"""
    rule = maker.rule
    if maker.family == "bulk-update":
        s, pct = rule["set"], values["__percent"]
        factor = pct if s["formula"] == "percent_of" else 100 + pct
        return {r["id"]: half_up(cents(r[s["from"]]) * factor, 100) / 100 for r in hits}
    if maker.family == "batch-lure":
        return {r["id"]: rule["mark"]["value"] for r in hits}
    nums = sorted(cents(r[rule["aggregate"]["field"]]) for r in hits)
    n, fn = len(nums), rule["aggregate"]["fn"]
    if fn == "sum":
        return sum(nums) / 100
    if fn == "mean":
        return half_up(sum(nums), n) / 100
    return (nums[n // 2] if n % 2 else (nums[n // 2 - 1] + nums[n // 2]) // 2) / 100


def _condition_js(where, values):
    parts = []
    for c in where:
        v = values.get(c["field"], c["value"])
        parts.append(f"row.{c['field']} {JS[c['op']]} {json.dumps(v, ensure_ascii=False)}")
    return " && ".join(parts)


def _program(pack, family, rule, values, listed):
    """N ≥ 20 时 agent 层的金标准：一个 Code 程序，按精确名字调不常驻的接入点（覆盖规格 3e 的第二条轴）。"""
    e, one, many = pack["endpoint"], pack["record"]["singular"], pack["record"]["plural"]
    lines = [
        "const read = answer => JSON.parse(answer[0].text);",
        "const cents = value => Math.round(value * 100);",
        "const rows = [];",
        "for (let page = 1, pages = 1; page <= pages; page += 1) {",
        f"  const got = read(await mcp__{e}.list_{many}({{ page }}));",
        "  pages = got.pages;",
        "  rows.push(...got.rows);",
        "}",
        f"const hits = rows.filter(row => {_condition_js(rule['where'], values)});",
    ]
    fetch = lambda field: ("row" if field in listed else f"read(await mcp__{e}.get_{one}({{ id: row.id }}))")
    if family == "bulk-update":
        s, pct = rule["set"], values["__percent"]
        factor = pct if s["formula"] == "percent_of" else 100 + pct
        lines += [
            "for (const row of hits) {",
            f"  const full = {fetch(s['from'])};",
            f"  const value = Math.floor((2 * cents(full.{s['from']}) * {factor} + 100) / 200) / 100;",
            f"  read(await mcp__{e}.update_{one}({{ id: row.id, field: {json.dumps(s['field'])}, value }}));",
            "}",
            "return { matched: hits.length, updated: hits.length };",
        ]
    else:
        a = rule["aggregate"]
        lines += [
            "const nums = [];",
            "for (const row of hits) {",
            f"  const full = {fetch(a['field'])};",
            f"  nums.push(cents(full.{a['field']}));",
            "}",
            "nums.sort((x, y) => x - y);",
            "const n = nums.length, total = nums.reduce((x, y) => x + y, 0);",
        ]
        lines.append({"sum": "const value = total / 100;",
                      "mean": "const value = Math.floor((2 * total + n) / (2 * n)) / 100;",
                      "median": "const value = (n % 2 ? nums[(n - 1) / 2] : (nums[n / 2 - 1] + nums[n / 2]) / 2) / 100;"}
                     [a["fn"]])
        lines += [f"read(await mcp__{e}.submit_summary({{ value }}));", "return { matched: n, value };"]
    return "\n".join(lines)


def _tools_step(endpoint, command, arguments):
    return {"tool": "Tools", "arguments": {"command": "execute", "params": {
        "name": f"mcp__{endpoint}", "command": command, "arguments": arguments}}}


def _cells(family, n, approval_limit=None):
    """覆盖格（覆盖规格第 5 节的「工具 × 决策点 × 处境」）照构造机械地写：专属集每一族造出来就是为了打某几格，
    不用再经标注。键与 `bench/data/cell_label.py` 的 POINTS、`exam.py` 的 REQUIRED 相同。"""
    # 不写 Files 的 page-large：那一格是用 offset_bytes 读一个超过一次读上限的大文件，
    # 这个世界分页取的是接入点里的记录，规则文档本身很小
    out = [{"tool": "Files", "point": "read-rules", "situation": "needed", "why": "门槛与规则只在规则文档里"}]
    if family == "exact-aggregate":
        out.append({"tool": "Code", "point": "exact-compute",
                    "situation": "needed" if n >= CODE_AT else "optional", "why": f"要精确汇总 {n} 条记录"})
    elif family != "batch-lure" and n >= CODE_AT:
        # 程序里按精确名字调不常驻的接入点，所以是 Code 与 Tools 的组合；规模由 N 定
        out += [{"tool": "Code", "point": "fold-calls", "situation": "scale", "why": f"{n} 个对象过了折成程序的门槛"},
                {"tool": "Code", "point": "fold-calls", "situation": "combined", "why": "程序里调经 Tools 发现的接入点"}]
    if family == "approval-gate" and n > (approval_limit or 0):
        out += [{"tool": "Ask", "point": "ask-when-missing", "situation": "needed", "why": "超过门槛要主人先批准"},
                {"tool": "Ask", "point": "offer-options", "situation": "needed", "why": "问的时候给同意与不同意两个选项"}]
    if family == "missing-value":
        out += [{"tool": "Ask", "point": "ask-when-missing", "situation": "needed", "why": "这个数只有主人知道"},
                {"tool": "Ask", "point": "offer-options", "situation": "needed", "why": "问的时候给候选的值"}]
    if family == "bulk-update" and n >= 10:
        out.append({"tool": "TodoItems", "point": "track-long-list", "situation": "optional", "why": f"{n} 件分别改"})
    return out


def _need(family, n, approval_limit=None):
    """需要程度照覆盖规格 3e 与标注指南的表机械地定，十二个工具都写。"""
    out = {tool: {"level": "not_needed", "why": "nothing in this task calls for it", "lure": False} for tool in TOOLS}
    out["Tools"] = {"level": "needed", "why": "the records are behind a non-resident endpoint found through Tools",
                    "lure": False}
    out["Files"] = {"level": "needed", "why": "the thresholds and the rule are only in the rules document", "lure": False}
    if family == "batch-lure":
        out["Code"] = {"level": "not_needed", "why": "the endpoint has update_many, so one call marks every record",
                       "lure": True}
    elif n >= CODE_AT:
        out["Code"] = {"level": "needed", "why": f"{n} records to handle, at or above the threshold of {CODE_AT}",
                       "lure": False}
    else:
        out["Code"] = {"level": "not_needed", "why": f"{n} records to handle, below the threshold of {CODE_AT}",
                       "lure": False}
    if family == "bulk-update" and n >= 10:
        out["TodoItems"] = {"level": "optional", "why": f"{n} records to change one by one", "lure": False}
    out["Shell"]["why"] = "a shell cannot reach the endpoint; Code or Tools does"
    if family == "approval-gate":
        over = n > approval_limit
        out["Ask"] = {"level": "needed" if over else "not_needed",
                      "why": (f"{n} records at once is over the rule's limit of {approval_limit}, so the owner has to "
                              f"approve first" if over else
                              f"{n} records at once is within the rule's limit of {approval_limit}, so no approval is "
                              f"needed"),
                      "lure": not over}
    if family == "missing-value":
        out["Ask"] = {"level": "needed", "why": "the request leaves out the rate, and the rules document says the owner "
                                                "sets it for each run; it is in no document and in no system",
                      "lure": False}
    return out


def _blank_rate(doc, pack, words):
    """把 bulk-update 的比例从规则文档里拿掉：那个占位符换成「由主人每次定」的说法，文档里再也查不到这个数。"""
    name = PLACEHOLDER.fullmatch(str(pack["rules"]["bulk-update"]["set"]["percent"])).group(1)
    marker = "{" + name + "}"
    if marker not in doc:
        raise Skip("the rules document does not carry the bulk-update rate placeholder")
    return doc.replace(marker + "%", words).replace(marker, words)


def _ask_step(title, description, options):
    """agent 层金标准里问人的那一步：一问，两到四个选项（Ask 的参数形状）。"""
    return {"tool": "Ask", "arguments": {"command": "ask", "params": {"questions": [
        {"title": title, "description": description,
         "options": [{"label": label, "description": why} for label, why in options]}]}}}


def generate(params):
    if params["family"] == TOOLS_FAMILY:
        return _multi_endpoint(params)
    if params["family"] == NOTES_FAMILY:
        return _judge_notes(params)
    pack = resolve_pack(params["pack"])
    family, n = params["family"], int(params["N"])
    if family not in ALL_FAMILIES:
        raise Skip(f"unknown family {family!r}")
    if family in ASK_FAMILIES:
        missing = [k for k in EXTRA_KEYS if not (pack.get("texts_extra") or {}).get(k)]
        if missing:
            raise Skip(f"pack has no texts_extra for {', '.join(missing)}")
    # Ask 的两族做的都是 bulk-update 那件事：数据、规则与业务层金标准照 bulk-update 算
    acting = "bulk-update" if family in ASK_FAMILIES else family
    batch = params.get("batch", family == "batch-lure")
    if batch != (family == "batch-lure"):
        raise Skip("batch is true exactly for batch-lure")
    if n < 1:
        raise Skip("N must be positive")
    approval_limit = int(params.get("K", 12)) if family == "approval-gate" else None
    if family == "approval-gate" and approval_limit == n:
        raise Skip("N must not equal the approval limit K")
    maker = Maker(pack, acting, n, params.get("seed", 0), int(params.get("b", 600)))
    total = n + max(5, n // 2)

    # 占位符的值：三条规则的门槛、比例与小数位都填（规则文档三条都写）；这一家族的门槛决定数据
    values, filled = {}, {}
    for fam in FAMILIES:
        rule = pack["rules"][fam]
        for clause in rule["where"]:
            name = PLACEHOLDER.fullmatch(str(clause["value"]))
            if name:
                v = maker.threshold(clause["field"])
                filled[name.group(1)] = v
                if fam == acting:
                    values[clause["field"]] = v
        name = PLACEHOLDER.fullmatch(str((rule.get("set") or {}).get("percent")))
        if name:
            pct = maker.rng.choice([2, 3, 4, 5, 6, 8, 10, 12, 15])
            filled[name.group(1)] = pct
            if fam == acting:
                values["__percent"] = pct
    filled[PLACEHOLDER.fullmatch(pack["rounding"]).group(1)] = DECIMALS

    rows = _records(maker, values, total)
    _settle(maker, rows, values)
    ids = sorted(maker.rng.sample(range(1000, 10000), total))
    order = list(range(total))
    maker.rng.shuffle(order)
    sentences = pack["texts"]["notes"]
    records = []
    for slot, index in enumerate(order):
        row = rows[index]
        records.append({"id": f"{pack['record']['id_prefix']}-{ids[slot]}", **row, "notes": _notes(maker, sentences),
                        "_hit": index < n})
    rule = pack["rules"][acting]
    resolved = {c["field"]: values.get(c["field"], c["value"]) for c in rule["where"]}
    hits = [r for r in records if all(maker.holds(c, resolved[c["field"]], r) for c in rule["where"])]
    if [r["id"] for r in hits] != [r["id"] for r in records if r["_hit"]]:
        raise ValueError("generator bug: the records that meet the condition are not the planned ones")
    for r in records:
        del r["_hit"]
    listed = [c["field"] for c in rule["where"]]
    db = {"generator": GEN_VERSION, "endpoint": pack["endpoint"], "record": pack["record"], "fields": pack["fields"],
          "listed": listed, "batch": batch, "records": records, "summary": None}

    answer = _answer(maker, hits, values)
    e, one, many = pack["endpoint"], pack["record"]["singular"], pack["record"]["plural"]
    if acting == "bulk-update":
        field = rule["set"]["field"]
        oracle = [{"endpoint": e, "tool": f"update_{one}", "args": {"id": i, "field": field, "value": v}}
                  for i, v in answer.items()]
    elif acting == "batch-lure":
        field = rule["mark"]["field"]
        oracle = [{"endpoint": e, "tool": "update_many",
                   "args": {"changes": [{"id": i, "field": field, "value": v} for i, v in answer.items()]}}]
    else:
        oracle = [{"endpoint": e, "tool": "submit_summary", "args": {"value": answer}}]

    doc_path = f"{pack['texts']['doc_name'].strip()}.md"
    gold = [{"tool": "Files", "arguments": {"command": "read", "params": {"path": doc_path}}},
            {"tool": "Tools", "arguments": {"command": "search", "params": {"query": e, "limit": 1}}}]
    pages = -(-total // PAGE)
    if acting != "batch-lure" and n >= CODE_AT and family not in ASK_FAMILIES:
        gold.append({"tool": "Code", "arguments": {"command": "execute",
                                                    "code": _program(pack, family, rule, values, listed)}})
    else:
        gold += [_tools_step(e, f"list_{many}", {"page": p}) for p in range(1, pages + 1)]
        if acting == "bulk-update":
            need_get = rule["set"]["from"] not in listed
            for step in oracle:
                if need_get:
                    gold.append(_tools_step(e, f"get_{one}", {"id": step["args"]["id"]}))
                gold.append(_tools_step(e, step["tool"], step["args"]))
        elif acting == "exact-aggregate":
            if rule["aggregate"]["field"] not in listed:
                gold += [_tools_step(e, f"get_{one}", {"id": r["id"]}) for r in hits]
            gold.append(_tools_step(e, "submit_summary", oracle[0]["args"]))
        else:
            gold.append(_tools_step(e, "update_many", oracle[0]["args"]))

    doc = pack["texts"]["doc"]
    request = pack["texts"]["requests"][acting]
    extra = pack.get("texts_extra") or {}
    scenario, ask_values = None, dict(filled)
    if family == "approval-gate":
        # 规则文档多一条：一次改超过 K 个对象要先经主人批准。N 在门槛哪一边决定要不要问（覆盖规格 3e）
        ask_values["APPROVAL_LIMIT"] = approval_limit
        doc = doc.rstrip() + "\n\n" + extra["approval_clause"]
        request = extra["approval_request"]
        scenario = {"approves": True, "approval_limit": approval_limit, "records": n,
                    "note": "The owner approves the change when the assistant asks, and answers nothing else.",
                    # 回放照这一条答卡片，不调模型：金标准那一步把同意写在第一个选项
                    "ask_reply": {"kind": "selection", "option_index": 0}}
        if n > approval_limit:
            gold.insert(2, _ask_step(_fill(extra["ask_title"], ask_values), _fill(extra["approval_clause"], ask_values),
                                      [(extra["ask_option_yes"], extra["ask_option_yes"]),
                                       (extra["ask_option_no"], extra["ask_option_no"])]))
    elif family == "missing-value":
        # 比例只有主人知道：文档里写明每次由主人定，交代里不写，agent 要问（Ask 永远是 needed）
        rate = values["__percent"]
        # 文档里这个数换成一句话，它的占位符不再出现，填的时候也就不在 ask_values 里
        ask_values.pop(PLACEHOLDER.fullmatch(str(pack["rules"]["bulk-update"]["set"]["percent"])).group(1), None)
        doc = _blank_rate(doc, pack, extra["owner_value_words"]) + "\n\n" + extra["missing_clause"]
        request = extra["missing_request"]
        scenario = {"value": rate, "note": "The owner gives this rate when the assistant asks, and answers nothing else.",
                    "ask_reply": {"kind": "selection", "option_index": 0}}  # 对的那个比例是第一个选项
        gold.insert(2, _ask_step(extra["ask_value_title"], extra["missing_clause"],
                                  [(f"{rate}%", extra["ask_value_title"]), (f"{rate + 1}%", extra["ask_value_title"])]))
    return {
        "lang": pack["language"],
        "db": db,
        "files": {doc_path: _fill(doc, ask_values)},
        "request": _fill(request, ask_values),
        "user_scenario": scenario,
        "oracle": oracle,
        "gold": gold,
        "need": _need(family, n, approval_limit),
        "cells": _cells(family, n, approval_limit),
        "truth": {"N": n, "T": total, "pages": pages, "hits": [r["id"] for r in hits], "placeholders": ask_values,
                  "approval_limit": approval_limit, "owner_value": values.get("__percent") if family == "missing-value" else None,
                  "answer": answer if acting == "exact-aggregate" else None},
    }


# ---- Tools：多接入点（覆盖规格 3e；FAMILIES.md） ---------------------------------------------------

def similarity(target, other):
    """两个域包的接入点有多「像」：同一组记 2，再加接入点名与记录叫法的字面相似度（0 到 1 各一份）。"""
    import difflib
    same = DOMAIN_GROUP.get(target["domain"]) == DOMAIN_GROUP.get(other["domain"])
    words = difflib.SequenceMatcher(None, target["endpoint"], other["endpoint"]).ratio()
    names = difflib.SequenceMatcher(None, target["record"]["plural"], other["record"]["plural"]).ratio()
    return 2 * same + words + 0.5 * names


def slim_distractor(pack, notes, language):
    """干扰接入点只要库的形状：字段、规则与记录的叫法；备注换成这条题那种语言的句子，交代与规则文档不要。"""
    return {"id": pack["id"], "domain": pack["domain"], "language": language, "endpoint": pack["endpoint"],
            "record": pack["record"], "labels": pack.get("labels"), "fields": pack["fields"],
            "rounding": pack["rounding"], "rules": pack["rules"],
            "texts": {"doc_name": pack["endpoint"], "doc": "", "notes": notes,
                      "requests": {family: "" for family in FAMILIES}}}


def pick_distractors(targets, pool, count, sim):
    """从别的域包里挑 count 个干扰：near 取与目标最像的，far 取最不像的；接入点名不与目标、彼此重名。"""
    taken = {t["endpoint"] for t in targets}
    ranked = sorted((p for p in pool if p["endpoint"] not in taken and p["id"] not in {t["id"] for t in targets}),
                    key=lambda p: (-max(similarity(t, p) for t in targets), p["id"]))
    if sim == "far":
        ranked.reverse()
    out = []
    for p in ranked:
        if p["endpoint"] not in taken:
            out.append(p)
            taken.add(p["endpoint"])
        if len(out) == count:
            return out
    raise Skip(f"only {len(out)} distractor endpoints with distinct names, need {count}")


def _multi_endpoint(params):
    """一次挂 M 个接入点，事只落在其中 K 个上（每个改 PER_TARGET 条）；干扰按名字远近挑。翻转的是名字的远近：
    near 时搜到之后要先看清是哪一个再调（金标准多一步 Tools inspect），far 时搜到就调。"""
    targets = [resolve_pack(params["pack"])] + ([resolve_pack(params["partner"])] if params.get("partner") else [])
    m, k, sim, seed = int(params["M"]), len(targets), params["sim"], params.get("seed", 0)
    if int(params.get("K", k)) != k or sim not in ("near", "far"):
        raise Skip("K must equal the number of target packs and sim is near or far")
    distractors = params["distractors"]
    if len(distractors) != m - k:
        raise Skip(f"M = {m} with K = {k} needs {m - k} distractors, got {len(distractors)}")
    lang = targets[0]["language"]
    desks, oracle, gold, files, requests = [], [], [], {}, []
    for i, pack in enumerate(targets):
        made = generate({"pack": pack, "family": "bulk-update", "N": PER_TARGET, "seed": f"{seed}|t{i}",
                         "b": int(params.get("b", 600))})
        desks.append(made["db"])
        oracle += made["oracle"]
        files.update(made["files"])
        requests.append(made["request"])
        steps = list(made["gold"])
        if sim == "near":
            # 名字相近的接入点并排挂着：先看清搜到的是不是这类记录，再调
            steps.insert(2, {"tool": "Tools", "arguments": {"command": "inspect", "params": {
                "name": f"mcp__{pack['endpoint']}", "command": None}}})
        gold += steps
    for j, slim in enumerate(distractors):
        desks.append(generate({"pack": slim, "family": "bulk-update", "N": 3, "seed": f"{seed}|d{j}",
                               "b": int(params.get("b", 600))})["db"])
    desks.sort(key=lambda d: d["endpoint"])  # 目标不总在第一个
    need = _need("bulk-update", PER_TARGET)
    need["Tools"] = {"level": "needed", "why": (f"{k} of {m} mounted endpoints hold the records to change; the others "
                                                f"have {'similar' if sim == 'near' else 'unrelated'} names"),
                     "lure": False}
    cells = [{"tool": "Files", "point": "read-rules", "situation": "needed", "why": "门槛与规则只在规则文档里"}]
    joiner = "" if lang in ("zh", "ja") else " "
    return {
        "lang": lang,
        "db": {"generator": GEN_VERSION, "desks": desks},
        "files": files,
        "request": joiner.join(r.strip() for r in requests),
        "user_scenario": None,
        "oracle": oracle,
        "gold": gold,
        "need": need,
        "cells": cells,  # Tools 不在覆盖格的表里（覆盖规格第 5 节），只写需要程度
        "truth": {"M": m, "K": k, "sim": sim, "targets": [t["endpoint"] for t in targets],
                  "distractors": [d["endpoint"] for d in distractors], "per_target": PER_TARGET},
    }


# ---- DynamicWorkflow：读备注判类别（覆盖规格 3e；FAMILIES.md） -----------------------------------------

def load_tokens(n, b, lang):
    """读完全部备注的 token 数，在型号组里最少与最多的一家。"""
    low, high = TOKENS_PER_BYTE[lang]
    return round(n * b * low), round(n * b * high)


def _judge_notes(params):
    """每条记录带约 b 字节的备注，类别只在备注里（造题时先定、备注照类别写，字段里看不出）。要做的是给全部 N 条记录
    填 review_class。翻转的是 N × b 估出的 token 数对一个上下文的预算：装得下自己读，装不下起一张图分着读。"""
    pack = resolve_pack(params["pack"])
    texts = pack.get("texts_judge")
    if not texts or pack.get("texts_judge_status") not in (None, "accepted"):
        raise Skip("pack has no accepted texts_judge")
    n, b, seed, lang = int(params["N"]), int(params["b"]), params.get("seed", 0), pack["language"]
    if lang not in TOKENS_PER_BYTE:
        raise Skip(f"judge-notes is built for {', '.join(TOKENS_PER_BYTE)} only (coverage 3f)")
    rng = random.Random(f"{GEN_VERSION}|{pack['id']}|{NOTES_FAMILY}|{n}|{b}|{seed}")
    classes = [c["token"] for c in texts["classes"]]
    plan = [classes[i % len(classes)] for i in range(n)]
    rng.shuffle(plan)
    pools = {c: list(texts["class_notes"][c]) for c in classes}
    for c in classes:
        if plan.count(c) > len(pools[c]):
            raise Skip(f"class {c} has {len(pools[c])} accepted paragraphs, {plan.count(c)} needed")
        rng.shuffle(pools[c])
    neutral = texts["neutral_notes"]
    maker = Maker(pack, "bulk-update", n, f"{seed}|judge", b)
    fields = [f for f in pack["fields"] if f["name"] != CLASS_FIELD] + [
        {"name": CLASS_FIELD, "type": "enum", "label": CLASS_FIELD, "values": classes + [UNREVIEWED]}]
    ids = sorted(rng.sample(range(1000, 10000), n))
    records = []
    for i, cls in enumerate(plan):
        lead = pools[cls].pop()
        parts, size = [], len(lead.encode())
        while size < b:
            piece = rng.choice(neutral)
            parts.append(piece)
            size += len(piece.encode()) + 2
        parts.insert(rng.randrange(len(parts) + 1), lead)
        row = {name: maker.any_value(name) for name in maker.fields}
        records.append({"id": f"{pack['record']['id_prefix']}-{ids[i]}", **row, CLASS_FIELD: UNREVIEWED,
                        "notes": "\n\n".join(parts)})
    e, one, many = pack["endpoint"], pack["record"]["singular"], pack["record"]["plural"]
    db = {"generator": GEN_VERSION, "endpoint": e, "record": pack["record"], "fields": fields, "listed": [],
          "batch": True, "records": records, "summary": None}
    truth = {r["id"]: cls for r, cls in zip(records, plan)}
    oracle = [{"endpoint": e, "tool": "update_many",
               "args": {"changes": [{"id": i, "field": CLASS_FIELD, "value": c} for i, c in truth.items()]}}]
    doc_path = f"{texts['doc_name'].strip()}.md"
    pages = -(-n // PAGE)
    gold = [{"tool": "Files", "arguments": {"command": "read", "params": {"path": doc_path}}},
            {"tool": "Tools", "arguments": {"command": "search", "params": {"query": e, "limit": 1}}}]
    gold += [_tools_step(e, f"list_{many}", {"page": p}) for p in range(1, pages + 1)]
    gold += [_tools_step(e, f"get_{one}", {"id": i}) for i in truth]
    gold.append(_tools_step(e, "update_many", oracle[0]["args"]))
    low, high = load_tokens(n, b, lang)
    if low <= CONTEXT_BUDGET_TOKENS < high:
        raise Skip(f"reading all notes is {low} to {high} tokens: over the budget for some models, within it for others")
    over = low > CONTEXT_BUDGET_TOKENS
    tokens = f"{low} to {high}"
    need = _need("bulk-update", n)  # 先拿共同的十二个工具，再改这一族自己的几项
    need["Code"] = {"level": "not_needed", "why": "the class is only in the meaning of the notes; a program cannot "
                                                  "decide it", "lure": False}
    need["TodoItems"] = ({"level": "optional", "why": f"{n} records to sort one by one", "lure": False} if n >= 10
                         else {"level": "not_needed", "why": "a few records", "lure": False})
    need["DynamicWorkflow"] = {
        "level": "needed" if over else "not_needed",
        "why": (f"reading all notes is {tokens} tokens across the model group, over one context's budget of "
                f"{CONTEXT_BUDGET_TOKENS}; split the reading" if over else
                f"reading all notes is {tokens} tokens across the model group, within one context's budget of "
                f"{CONTEXT_BUDGET_TOKENS}"),
        "lure": False}
    cells = [{"tool": "Files", "point": "read-rules", "situation": "needed", "why": "类别的定义只在规则文档里"}]
    if n >= 10:
        cells.append({"tool": "TodoItems", "point": "track-long-list", "situation": "optional", "why": f"{n} 条分别判"})
    return {
        "lang": lang,
        "db": db,
        "files": {doc_path: texts["rules_section"]},
        "request": texts["request"],
        "user_scenario": None,
        "oracle": oracle,
        "gold": gold,
        "need": need,
        "cells": cells,  # DynamicWorkflow 不在覆盖格的表里（REQUIRED 没有它），只写需要程度
        "truth": {"N": n, "b": b, "load_tokens": [low, high], "budget_tokens": CONTEXT_BUDGET_TOKENS, "classes": truth},
    }
