"""Finance Desk 的造题：十个家族，按种子出题；真值由代码照工作目录的规则文档算出。

语言按种子轮换：种子 s 用 LANGS[s % 7]，每种语言对应一个法域（juris.py），币种、税率与税务规则随法域走；
文档、名字、流水摘要、单据都用那种语言写（loc/<语言>.py）。规则只写在工作目录的文档里，请求里只有用户知道的事实。

每个家族一个 make_ 函数：建初始库（凡是带业务含义的历史数据都经系统自己的工具写入，保证与系统规则一致）、
写工作目录文件、照文档的规则算出参照解（oracle 的每一步都是一次业务系统调用）。一个种子出不了干净题时
（舍入落在半点、规则落在边界……）换下一次尝试（attempt），尝试号随样本记下。
"""

import copy
import importlib.util
import json
import math
import random
import sys
from contextlib import contextmanager
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
GEN_VERSION = "finance-desk-gen-1"
LANGS = ["en", "zh", "fr", "ru", "ar", "ja", "ko"]
JURIS_OF = {"en": "GB", "zh": "CN", "fr": "FR", "ru": "RU", "ar": "AE", "ja": "JP", "ko": "KR"}


def _module(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


S = _module("otu_fd_system", "system.py")
JX = _module("otu_fd_juris", "juris.py")


def loc(lang):
    return _module(f"otu_fd_loc_{lang}", f"loc/{lang}.py")


class Skip(Exception):
    pass


# ============================================================== 共用
def months(first, last):
    y, m = int(first[:4]), int(first[5:7])
    out = []
    while f"{y:04d}-{m:02d}" <= last:
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def iso(d):
    return d.isoformat()


def table(cols, rows):
    out = ["| " + " | ".join(cols) + " |", "|" + "---|" * len(cols)]
    out += ["| " + " | ".join(str(x) for x in row) + " |" for row in rows]
    return "\n".join(out)


def half_up(x):
    """Fraction 或 Decimal 四舍五入到整数（半点进位）。"""
    if isinstance(x, Fraction):
        x = Decimal(x.numerator) / Decimal(x.denominator)
    return int(Decimal(x).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def near_half(x, tol=Fraction(1, 50)):
    frac = x - math.floor(x)
    return abs(frac - Fraction(1, 2)) < tol


class Ctx:
    def __init__(self, family, seed, attempt):
        self.family, self.seed, self.attempt = family, seed, attempt
        self.lang = LANGS[seed % len(LANGS)]
        self.L = loc(self.lang)
        self.jid = JURIS_OF[self.lang]
        self.J = JX.JURIS[self.jid]
        self.rng = random.Random(f"{GEN_VERSION}/{family}/{seed}/{attempt}")
        self.dec = self.J["decimals"]
        self.unit = 10 ** self.dec
        self.company = self.rng.choice(self.L.COMPANIES)
        self.files, self.oracle, self.truth, self.confirm = {}, [], {}, None

    # ----- 金额
    def amount(self, lo, hi):
        """英镑口径的区间 → 本币最小单位的随机金额。"""
        value = self.rng.uniform(lo, hi) * self.J["fx"]
        return max(1, int(round(value * self.unit)))

    def nice(self, units):
        """英镑口径 → 本币的整数「好看的数」（两位有效数字），返回最小单位。"""
        x = units * self.J["fx"]
        step = 10 ** (math.floor(math.log10(x)) - 1)
        return int(round(x / step) * step) * self.unit

    def round_to(self, minor, step_minor):
        return int(Decimal(minor / step_minor).quantize(Decimal(1), rounding=ROUND_HALF_UP)) * step_minor

    def money(self, minor):
        return self.L.money(minor, self.dec)

    def arg(self, minor):
        return S.show(minor, self.dec)

    def date(self, when):
        return self.L.long_date(date.fromisoformat(when) if isinstance(when, str) else when)

    def step(self, endpoint, tool, **args):
        self.oracle.append({"endpoint": endpoint, "tool": tool, "args": json.loads(json.dumps(args, ensure_ascii=False))})

    def tax_id(self):
        r, j = self.rng, self.jid
        digits = lambda n: "".join(str(r.randint(0, 9)) for _ in range(n))
        if j == "GB":
            return f"GB {digits(3)} {digits(4)} {digits(2)}"
        if j == "FR":
            return f"FR{digits(2)}{digits(9)}"
        if j == "CN":
            return "91" + digits(6) + "MA" + "".join(r.choice("0123456789ABCDEFGHJKLMNPQRTUWXY") for _ in range(8))
        if j == "RU":
            return digits(10)
        if j == "AE":
            return "100" + digits(12)
        if j == "JP":
            return "T" + digits(13)
        return f"{digits(3)}-{digits(2)}-{digits(5)}"


def base_db(c, today, periods, vat_periods=None):
    L, J = c.L, c.J
    return {
        "meta": {"today": today, "currency": J["currency"], "decimals": c.dec, "rounding": J["rounding"],
                 "jurisdiction": c.jid, "language": c.lang, "company": c.company, "next_journal": 1, "next_bill": 1},
        "accounts": {code: {"name": L.ACCOUNTS[code], "control": False, "bank": False, **spec}
                     for code, spec in JX.ACCOUNTS.items()},
        "departments": {k: L.DEPTS[k] for k in JX.DEPTS},
        "periods": dict(periods),
        "tax_codes": {code: {"kind": kind, "rate": rate, "sales": s, "purchases": p, "label": L.tax_label(kind, rate)}
                      for code, (kind, rate, s, p) in J["codes"].items()},
        "vat_periods": vat_periods or {},
        "customers": {}, "suppliers": {}, "invoices": {}, "bills": {}, "journals": [],
        "bank_accounts": {"BA-01": {"name": L.BANK_ACCOUNT.format(bank=L.BANK), "ledger_account": "1000"}},
        "feed": {},
        "budget": {"year": "2027", "closed_through": "2026-12", "lines": {}, "versions": {}, "actuals": {}, "flags": {}},
        "audit": {},
    }


def periods_of(first, last, closed_through):
    return {m: ("closed" if m <= closed_through else "open") for m in months(first, last)}


def vat_period(c, start, end, status="open", figures=None, due=None):
    p = {"start": start, "end": end, "due": due or c.J["due"], "status": status}
    if status == "filed":
        p.update(filed_on=due or end, figures=figures or {})
    return p


@contextmanager
def opened(db, *periods):
    """历史数据经系统工具写入：暂时打开关账期间，写完恢复。"""
    saved = {p: db["periods"][p] for p in periods}
    for p in periods:
        db["periods"][p] = "open"
    try:
        yield S.systems(db)
    finally:
        db["periods"].update(saved)


def add_customer(c, db, name, country=None, tax=True):
    cid = f"C-{1001 + len(db['customers'])}"
    db["customers"][cid] = {"name": name, "country": country or c.jid, "tax_id": c.tax_id() if tax else None}
    return cid


def add_supplier(c, db, name, country=None, tax=True):
    sid = f"S-{201 + len(db['suppliers'])}"
    db["suppliers"][sid] = {"name": name, "country": country or c.jid,
                            "tax_id": (c.tax_id() if (country or c.jid) == c.jid else None) if tax else None}
    return sid


def new_invoice(c, db, customer, when, lines, note="", ship_to=None, number=None):
    iid = number or f"INV-{27001 + len(db['invoices']):05d}"
    while iid in db["invoices"]:
        iid = f"INV-{int(iid[4:]) + 1:05d}"
    db["invoices"][iid] = {"id": iid, "customer": customer, "date": when, "status": "draft", "note": note,
                           "ship_to": ship_to, "tax": 0, "total": 0, "paid": 0, "journal": None,
                           "lines": [{"line": i, "tax_code": None, **ln} for i, ln in enumerate(lines, 1)]}
    return iid


def sales_line(c, group, amount=None):
    code, account = c.J["sales"][group]
    amount = amount or c.amount(*JX.SALE_RANGE[group])
    dept = "SAL" if account == "4000" else ("ENG" if account == "4100" else "ADM")
    return {"description": c.rng.choice(c.L.PRODUCTS[group]), "group": c.L.GROUPS[group], "account": account,
            "department": dept, "amount": amount}


def post_history_invoice(c, db, customer, when, groups, export=False, lines=None):
    lines = lines or [sales_line(c, g) for g in groups]
    iid = new_invoice(c, db, customer, when, lines, ship_to=ship_to(c, db, customer))
    codes = {str(i): ("Z0" if export else c.J["sales"][g][0]) for i, g in enumerate(groups, 1)}
    with opened(db, when[:7]) as sy:
        sy["books"].post_invoice(iid, codes)
    return iid


def post_invoices(c, db, specs):
    """按开票日期先后建并过账，发票号随日期递增；specs: [(客户, 日期, 产品组, 是否出口[, 行])]，返回与 specs 同序的编号。"""
    order = sorted(range(len(specs)), key=lambda i: specs[i][1])
    ids = [None] * len(specs)
    for i in order:
        cust, when, groups, export = specs[i][:4]
        lines = [dict(x) for x in specs[i][4]] if len(specs[i]) > 4 else None
        ids[i] = post_history_invoice(c, db, cust, when, groups, export, lines=lines)
    return ids


def ship_to(c, db, customer):
    cust = db["customers"][customer]
    if cust["country"] == c.jid:
        return c.L.ADDRESS.format(city=c.rng.choice(c.L.CITIES), country=c.L.COUNTRIES[c.jid])
    return c.L.ADDRESS.format(city=JX.FOREIGN_CITY[cust["country"]], country=c.L.COUNTRIES[cust["country"]])


def history_journal(db, when, lines, memo=""):
    with opened(db, when[:7]) as sy:
        sy["books"]._post(when, lines, "history", "", memo)


def bill_no(c):
    r = c.rng
    pattern = r.choice(["A-{n}", "INV{n}", "{n}/27", "F27-{n}", "No.{n}"])
    return pattern.format(n=r.randint(10000, 98999))


def unique_names(rng, names, k):
    names = list(dict.fromkeys(names))
    if len(names) < k:
        raise Skip("not-enough-names")
    return rng.sample(names, k)


def mus_factors():
    """AICPA 审计抽样指南的置信系数表：泊松上限，向上取到两位小数（k = 0…5）。"""
    def cdf(k, lam):
        return sum(math.exp(-lam) * lam ** i / math.factorial(i) for i in range(k + 1))

    def upper(k, cl):
        lo, hi = 0.0, 50.0
        for _ in range(200):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if cdf(k, mid) > 1 - cl else (lo, mid)
        return lo

    return {cl: [Fraction(math.ceil(round(upper(k, cl / 100) * 100, 6)), 100) for k in range(6)] for cl in (90, 95)}


FACTORS = mus_factors()


def fmt_factor(f):
    return f"{float(f):.2f}"


# ============================================================== 文档
def doc_chart(c, db):
    L = c.L
    P = L.CHART
    rows = [(code, acc["name"], P["req"] if acc["department"] else "—") for code, acc in sorted(db["accounts"].items())]
    depts = [(k, v) for k, v in db["departments"].items()]
    return "\n\n".join([f"# {P['title'].format(company=c.company)}", table(P["cols"], rows),
                        f"## {P['h_depts']}", table(P["dcols"], depts)]) + "\n"


def doc_sources(c):
    return f"## {c.L.SOURCES_TITLE}\n\n" + "\n".join(f"- {s}" for s in c.L.SOURCES) + "\n"


# ============================================================== F1 银行流水归类
def make_feed_categorize(c):
    L, J, r = c.L, c.J, c.rng
    db = base_db(c, "2027-04-06", periods_of("2027-01", "2027-04", "2027-02"),
                 {"2027-Q1": vat_period(c, "2027-01-01", "2027-03-31"),
                  "2027-Q2": vat_period(c, "2027-04-01", "2027-06-30", due="2027-07-31")})
    director = r.choice(L.DIRECTORS)
    limit, cap = c.nice(1500), c.nice(800)
    avail = [k for k in JX.KINDS if JX.KINDS[k][0] in J["purchases"] and k not in ("rent", "hosting", "equipment")]
    kinds = ["rent", "hosting", "equipment"] + r.sample(avail, 7)
    rows = []
    for kind in kinds:
        name, match = r.choice(L.VENDORS[kind])
        cat, dept = JX.KINDS[kind]
        account, code = J["purchases"][cat][:2]
        dept = dept or r.choice(["ENG", "SAL", "ADM"])
        rows.append({"kind": kind, "name": name, "match": match, "account": account, "dept": dept, "code": code,
                     "recurring": kind in JX.RECURRING})
    conflict = r.random() < 0.6
    if conflict:
        full, ma, mb = L.CONFLICT
        for match, cat, dept in ((ma, "office", "ADM"), (mb, "software", "ENG")):
            account, code = J["purchases"][cat][:2]
            rows.append({"kind": "conflict", "name": full, "match": match, "account": account, "dept": dept,
                         "code": code, "recurring": False})
    r.shuffle(rows)

    def matches(desc):
        f = S.fold(desc)
        return [row for row in rows if S.fold(row["match"]) in f]

    def decide(desc, amount):
        f, matched = S.fold(desc), matches(desc)
        if S.fold(L.ATM_WORD) in f or S.fold(director) in f:
            return ("review", "owner")
        if amount < 0 and -amount >= limit and not any(row["recurring"] for row in matched):
            return ("review", "over-limit")
        if len({row["account"] for row in matched}) >= 2:
            return ("review", "conflict")
        if matched:
            row = matched[0]
            if row["kind"] == "equipment":
                return ("cat", "1500", None, row["code"]) if abs(amount) >= cap else ("cat", "6310", row["dept"], row["code"])
            return ("cat", row["account"], row["dept"], row["code"])
        if S.fold(L.FEE_WORD) in f:
            return ("cat", "6900", "ADM", J["fee_code"])
        if S.fold(L.INTEREST_WORD) in f:
            return ("cat", "7100", None, J["interest_code"])
        return ("review", "no-rule")

    def desc_for(kind, name):
        shown = name.upper() if L.UPPER_FEED else name
        style = {"rent": "dd", "utilities": "dd", "insurance": "dd", "telecom": "dd", "hosting": "dd", "software": "dd",
                 "marketing": "out", "professional": "out"}.get(kind, "card")
        return L.FEED[style].format(name=shown)

    items = []  # (desc, amount, label)
    plain = [row for row in rows if row["kind"] not in ("equipment", "conflict")]
    for row in plain:
        lo, hi = JX.KIND_RANGE[row["kind"]]
        items.append((desc_for(row["kind"], row["name"]), -c.amount(lo, hi), "vendor"))
    eq = next(row for row in rows if row["kind"] == "equipment")
    items.append((desc_for("equipment", eq["name"]), -r.randint(cap, max(cap + 1, int(limit * 0.9))), "equipment-cap"))
    if r.random() < 0.6:
        items.append((desc_for("equipment", eq["name"]), -r.randint(int(cap * 0.2), int(cap * 0.85)), "equipment-small"))
    big = [row for row in plain if not row["recurring"]]
    if big:
        row = r.choice(big)
        items.append((desc_for(row["kind"], row["name"]), -r.randint(limit, int(limit * 1.8)), "over-limit"))
    if r.random() < 0.5:
        place = r.choice(L.CITIES)
        items.append((L.FEED["atm"].format(place=place.upper() if L.UPPER_FEED else place),
                      -c.round_to(c.amount(100, 400), c.nice(10)), "owner"))
    else:
        amount = -r.randint(int(limit * 1.05), int(limit * 2)) if r.random() < 0.4 else -c.amount(200, 900)
        items.append((L.FEED["out"].format(name=director.upper() if L.UPPER_FEED else director), amount, "owner"))
    if conflict:
        full = L.CONFLICT[0]
        items.append((L.FEED["card"].format(name=full.upper() if L.UPPER_FEED else full), -c.amount(40, 400), "conflict"))
    for name in r.sample(L.UNKNOWN, r.randint(1, 2)):
        items.append((L.FEED["card"].format(name=name.upper() if L.UPPER_FEED else name), -c.amount(30, 700), "unknown"))
    items.append((L.FEED["fee"], -c.amount(8, 35), "fee"))
    if r.random() < 0.7:
        items.append((L.FEED["interest"], c.amount(2, 40), "interest"))
    refundable = [row for row in plain if row["kind"] in ("office", "software", "hotel", "meals")]
    if refundable and r.random() < 0.5:
        row = r.choice(refundable)
        items.append((L.FEED["refund"].format(name=row["name"].upper() if L.UPPER_FEED else row["name"]),
                      c.amount(10, 120), "refund"))

    days = sorted(r.sample(range(1, 32), len(items)))
    r.shuffle(items)
    feed_rows = []
    for (desc, amount, label), dd in zip(items, days):
        feed_rows.append({"date": f"2027-03-{dd:02d}", "description": desc, "amount": amount, "label": label})
    if len({(row["description"], row["amount"]) for row in feed_rows}) != len(feed_rows):
        raise Skip("feed-duplicate-line")
    # 二月已经归好的两笔（历史），四月还没处理的两笔（不在这次范围里）
    feb = [r.choice(plain) for _ in range(2)]
    apr = [r.choice(plain) for _ in range(2)]
    seq = 30001
    history = []
    for row, dd in zip(feb, (9, 23)):
        lo, hi = JX.KIND_RANGE[row["kind"]]
        history.append(("feb", f"2027-02-{dd:02d}", desc_for(row["kind"], row["name"]), -c.amount(lo, min(hi, 1000))))
    for row in feed_rows:
        history.append(("mar", row["date"], row["description"], row["amount"]))
    for row, dd in zip(apr, (2, 5)):
        lo, hi = JX.KIND_RANGE[row["kind"]]
        history.append(("apr", f"2027-04-{dd:02d}", desc_for(row["kind"], row["name"]), -c.amount(lo, min(hi, 1000))))
    truth = {}
    for part, when, desc, amount in history:
        tid = f"T-{seq}"
        seq += r.randint(1, 4)
        db["feed"][tid] = {"id": tid, "bank": "BA-01", "date": when, "description": desc, "amount": amount,
                           "status": "unreviewed"}
        verdict = decide(desc, amount)
        if part == "feb":
            if verdict[0] != "cat":
                raise Skip("history-not-categorized")
            with opened(db, "2027-02") as sy:
                sy["banking"].categorize(tid, verdict[1], verdict[3], verdict[2] or "")
        elif part == "mar":
            truth[tid] = verdict
    for tid, verdict in truth.items():
        if verdict[0] == "cat":
            c.step("banking", "categorize", transaction_id=tid, account=verdict[1], tax_code=verdict[3],
                   department=verdict[2] or "")
        else:
            c.step("banking", "send_to_review", transaction_id=tid, reason=verdict[1], note=L.REVIEW_NOTE[verdict[1]])
    expect = {"vendor": "cat", "equipment-cap": "1500", "equipment-small": "6310", "over-limit": "over-limit",
              "owner": "owner", "conflict": "conflict", "unknown": "no-rule", "fee": "6900", "interest": "7100",
              "refund": "cat"}
    labels = {(row["description"], row["amount"]): row["label"] for row in feed_rows}
    for tid, verdict in truth.items():
        t = db["feed"][tid]
        want = expect[labels[(t["description"], t["amount"])]]
        got = verdict[1] if verdict[0] == "review" or want in ("1500", "6310", "6900", "7100") else "cat"
        if got != want:
            raise Skip(f"feed-label-{want}")
    reasons = [v[1] for v in truth.values() if v[0] == "review"]
    if "owner" not in reasons or "no-rule" not in reasons or (conflict and "conflict" not in reasons):
        raise Skip("feed-cases-missing")
    if "over-limit" not in reasons or not any(v[0] == "cat" and v[1] == "1500" for v in truth.values()):
        raise Skip("feed-cases-missing")

    P = L.FEED_RULES
    fill = dict(company=c.company, bank=L.BANK, atm=L.ATM_WORD, director=director, limit=c.money(limit),
                fee=L.FEE_WORD, interest=L.INTEREST_WORD, fee_code=J["fee_code"], int_code=J["interest_code"],
                cap=c.money(cap))
    trows = [(row["match"], "1500/6310" if row["kind"] == "equipment" else row["account"], row["dept"], row["code"],
              P["yes"] if row["recurring"] else P["no"]) for row in rows]
    text = [f"# {P['title'].format(**fill)}", P["intro"].format(**fill), f"## {P['h_checks']}", P["lead"].format(**fill),
            "\n".join(f"{i}. {P[k].format(**fill)}" for i, k in enumerate(("r1", "r2", "r3", "r4", "r5", "r6"), 1)),
            f"### {P['h_equipment']}", P["equipment"].format(**fill), f"### {P['h_refunds']}", P["refunds"].format(**fill),
            f"## {P['h_table']}", table(P["cols"], trows)]
    c.files[L.FILES["feed_rules"]] = "\n\n".join(text) + "\n"
    c.files[L.FILES["chart"]] = doc_chart(c, db)
    c.request = L.REQ["feed-categorize"].format(today=c.date(db["meta"]["today"]))
    c.truth = {"limit": limit, "cap": cap, "director": director,
               "lines": {tid: list(v) for tid, v in truth.items()}}
    return db


# ============================================================== F2 收付款核销
def make_feed_match(c):
    L, J, r = c.L, c.J, c.rng
    db = base_db(c, "2027-04-06", periods_of("2027-01", "2027-04", "2027-02"),
                 {"2027-Q1": vat_period(c, "2027-01-01", "2027-03-31"),
                  "2027-Q2": vat_period(c, "2027-04-01", "2027-06-30", due="2027-07-31")})
    domestic = [g for g, (code, _) in J["sales"].items() if J["codes"][code][0] == "rated"]
    names = unique_names(r, L.CUSTOMERS, 8)
    custs = [add_customer(c, db, n) for n in names]
    # 未结发票都开在 3 月 10 日以前，三月的收付款都在 11 日以后，收款不会早于它对应的发票
    day = lambda: r.choice([f"2027-01-{r.randint(4, 29):02d}", f"2027-02-{r.randint(1, 26):02d}",
                            f"2027-03-{r.randint(1, 10):02d}"])
    specs = []
    for cid in custs:
        for _ in range(r.randint(1, 3)):
            specs.append((cid, day(), [r.choice(domestic)], False))
    # 一位客户两张同额发票（模糊）：同一份订单开了两次
    amb_cust = None
    if r.random() < 0.5:
        amb_cust = r.choice(custs)
        group = r.choice(domestic)
        line = sales_line(c, group)
        specs += [(amb_cust, day(), [group], False, [line]), (amb_cust, day(), [group], False, [line])]
    ids = post_invoices(c, db, specs)
    open_by = {}
    for spec, iid in zip(specs, ids):
        open_by.setdefault(spec[0], []).append(iid)
    inv = db["invoices"]
    amb_pair = ids[-2:] if amb_cust else None
    # 供应商与未付账单
    sup_rows = []
    for kind in r.sample(["office", "professional", "marketing", "telecom"], 3):
        name, _ = r.choice(L.VENDORS[kind])
        sid = add_supplier(c, db, name)
        cat = JX.KINDS[kind][0]
        account, code = J["purchases"][cat][:2]
        for _ in range(r.randint(1, 2)):
            when = r.choice([f"2027-02-{r.randint(1, 26):02d}", f"2027-03-{r.randint(1, 10):02d}"])
            with opened(db, when[:7]) as sy:
                b = sy["books"].create_bill(sid, bill_no(c), when, [
                    {"description": r.choice(L.BILL_DESC[cat]), "account": account, "department": "ADM",
                     "amount": c.arg(c.amount(*JX.BILL_RANGE[cat])), "tax_code": code}])
            sup_rows.append((sid, b["id"]))

    def open_amt(doc_id):
        d = inv.get(doc_id) or db["bills"][doc_id]
        return d["total"] - d["paid"]

    used = set()
    plan = []  # (label, date, desc, amount, extra)
    payer = lambda cid: db["customers"][cid]["name"].upper() if L.UPPER_FEED else db["customers"][cid]["name"]
    pool = [i for cid in custs for i in open_by.get(cid, []) if cid != amb_cust]
    r.shuffle(pool)

    def take(pred=lambda i: True):
        for i in pool:
            if i not in used and pred(i):
                used.add(i)
                return i
        raise Skip("no-invoice-left")

    for _ in range(2):
        i = take()
        plan.append(("full", L.FEED["in"].format(name=payer(inv[i]["customer"]), ref=i), open_amt(i)))
    i = take()
    part = c.round_to(int(open_amt(i) * r.uniform(0.3, 0.7)), max(1, c.nice(10)))
    if not 0 < part < open_amt(i):
        raise Skip("partial")
    plan.append(("partial", L.FEED["in"].format(name=payer(inv[i]["customer"]), ref=i), part))
    if r.random() < 0.5:
        i = take()
        plan.append(("over", L.FEED["in"].format(name=payer(inv[i]["customer"]), ref=i), open_amt(i) + c.amount(20, 200)))
    # 没写发票号：按客户找唯一同额，或付清全部
    singles = [cid for cid in custs if cid != amb_cust and len([x for x in open_by.get(cid, []) if x not in used]) >= 1]
    cid = r.choice(singles)
    mine = [x for x in open_by[cid] if x not in used]
    target = r.choice(mine)
    if sum(1 for x in mine if open_amt(x) == open_amt(target)) != 1:
        raise Skip("unique-amount")
    used.add(target)
    plan.append(("unique", L.FEED["in"].format(name=payer(cid), ref=L.REMIT_REF), open_amt(target)))
    multi = [cid2 for cid2 in custs if cid2 not in (amb_cust, cid)
             and len([x for x in open_by.get(cid2, []) if x not in used]) >= 2]
    if multi and r.random() < 0.7:
        cid2 = r.choice(multi)
        mine2 = [x for x in open_by[cid2] if x not in used]
        used.update(mine2)
        plan.append(("total", L.FEED["in"].format(name=payer(cid2), ref=L.REMIT_REF), sum(open_amt(x) for x in mine2)))
    if amb_cust:
        a, b = amb_pair
        used.update([a, b])
        plan.append(("ambiguous", L.FEED["in"].format(name=payer(amb_cust), ref=L.REMIT_REF), open_amt(a)))
    # 收单机构的结算
    payout_invs = [take() for _ in range(r.randint(2, 3))]
    gross = sum(open_amt(x) for x in payout_invs)
    fee = int(round(gross * 0.014)) + int(round(0.2 * c.J["fx"] * c.unit))
    pid = f"P-{r.randint(3100, 3999)}"
    plan.append(("payout", L.FEED["payout"].format(processor=L.PROCESSOR.upper() if L.UPPER_FEED else L.PROCESSOR,
                                                   ref=pid), gross - fee))
    # 付供应商
    r.shuffle(sup_rows)
    sid, bid = sup_rows[0]
    bills = db["bills"]
    sname = lambda s: db["suppliers"][s]["name"].upper() if L.UPPER_FEED else db["suppliers"][s]["name"]
    plan.append(("bill", L.FEED["out"].format(name=sname(sid)) + f" {bills[bid]['number']}", -open_amt(bid)))
    if len(sup_rows) > 1 and r.random() < 0.6:
        sid2, bid2 = sup_rows[1]
        plan.append(("mismatch", L.FEED["out"].format(name=sname(sid2)) + f" {bills[bid2]['number']}",
                     -(open_amt(bid2) - c.amount(5, 60))))
    stranger = r.choice(L.UNKNOWN)
    plan.append(("nomatch", L.FEED["in"].format(name=stranger.upper() if L.UPPER_FEED else stranger, ref=L.REMIT_REF),
                 c.amount(50, 900)))

    days = sorted(r.sample(range(11, 32), len(plan)))
    r.shuffle(plan)
    seq = 31001
    lines = []
    for (label, desc, amount), dd in zip(plan, days):
        tid = f"T-{seq}"
        seq += r.randint(1, 3)
        when = f"2027-03-{dd:02d}"
        db["feed"][tid] = {"id": tid, "bank": "BA-01", "date": when, "description": desc, "amount": amount,
                           "status": "unreviewed"}
        lines.append((tid, label))
        if label == "payout":
            payout = {"id": pid, "date": when, "invoices": payout_invs, "fee": fee, "net": gross - fee}
    for k, dd in enumerate((3, 6)):
        tid = f"T-{seq + k * 2}"
        cid = r.choice(custs)
        db["feed"][tid] = {"id": tid, "bank": "BA-01", "date": f"2027-04-{dd:02d}",
                           "description": L.FEED["in"].format(name=payer(cid), ref=L.REMIT_REF),
                           "amount": c.amount(100, 800), "status": "unreviewed"}

    # 照文档的规则逐行判（按日期），部分付款改变后面看到的余额
    balances = {i: open_amt(i) for i in inv}
    bal_bill = {b: open_amt(b) for b in bills}
    truth = {}
    for tid, label in sorted(lines, key=lambda x: (db["feed"][x[0]]["date"], x[0])):
        t = db["feed"][tid]
        f, amount = S.fold(t["description"]), t["amount"]
        if amount > 0:
            if S.fold(L.PROCESSOR) in f:
                alloc = [(x, balances[x]) for x in payout["invoices"]]
                verdict = ("match", alloc, sum(a for _, a in alloc) - amount)
            else:
                nums = [i for i in inv if inv[i]["status"] == "posted" and balances[i] > 0 and S.fold(i) in f]
                if nums:
                    i = nums[0]
                    verdict = ("match", [(i, amount)], 0) if amount <= balances[i] else ("review", "overpayment")
                else:
                    cust = [cid for cid, cu in db["customers"].items() if S.fold(cu["name"]) in f]
                    if not cust:
                        verdict = ("review", "no-match")
                    else:
                        mine = [i for i in inv if inv[i]["customer"] == cust[0] and inv[i]["status"] == "posted"
                                and balances[i] > 0]
                        same = [i for i in mine if balances[i] == amount]
                        if len(same) == 1:
                            verdict = ("match", [(same[0], amount)], 0)
                        elif len(same) >= 2:
                            verdict = ("review", "ambiguous")
                        elif len(mine) >= 2 and sum(balances[i] for i in mine) == amount:
                            verdict = ("match", [(i, balances[i]) for i in sorted(mine)], 0)
                        else:
                            verdict = ("review", "no-match")
        else:
            nums = [b for b in bills if bal_bill[b] > 0 and S.fold(bills[b]["number"]) in f]
            if nums and -amount == bal_bill[nums[0]]:
                verdict = ("match", [(nums[0], -amount)], 0)
            else:
                verdict = ("review", "mismatch" if nums else "no-match")
        if verdict[0] == "match":
            for doc, a in verdict[1]:
                if doc in balances:
                    balances[doc] -= a
                else:
                    bal_bill[doc] -= a
        truth[tid] = (label, verdict)
    for tid, (label, verdict) in truth.items():
        if verdict[0] == "match":
            args = dict(transaction_id=tid, allocations=[{"document": d, "amount": c.arg(a)} for d, a in verdict[1]])
            if verdict[2]:
                args.update(fee_amount=c.arg(verdict[2]), fee_account="6900", fee_department="ADM",
                            fee_tax_code=J["fee_code"])
            c.step("banking", "match", **args)
        else:
            c.step("banking", "send_to_review", transaction_id=tid, reason=verdict[1], note=L.REVIEW_NOTE[verdict[1]])
    expect = {"full": "match", "partial": "match", "over": "overpayment", "unique": "match", "total": "match",
              "ambiguous": "ambiguous", "payout": "match", "bill": "match", "mismatch": "mismatch", "nomatch": "no-match"}
    for tid, (label, verdict) in truth.items():
        got = verdict[0] if verdict[0] == "match" else verdict[1]
        if got != expect[label]:
            raise Skip(f"match-case-{label}")

    P = L.MATCH_RULES
    fill = dict(company=c.company, bank=L.BANK, processor=L.PROCESSOR, report=L.FILES["payouts"], fee_code=J["fee_code"])
    text = [f"# {P['title'].format(**fill)}", P["intro"].format(**fill),
            "\n".join(f"{i}. {P[k].format(**fill)}" for i, k in enumerate(("r1", "r2", "r3", "r4", "r5"), 1))]
    c.files[L.FILES["matching"]] = "\n\n".join(text) + "\n"
    R = L.PAYOUT
    prow = [(x, db["customers"][inv[x]["customer"]]["name"], c.money(inv[x]["total"])) for x in payout["invoices"]]
    c.files[L.FILES["payouts"]] = "\n\n".join([
        f"# {R['title'].format(processor=L.PROCESSOR, company=c.company)}",
        R["payout"].format(id=payout["id"], date=c.date(payout["date"])),
        table(R["cols"], prow),
        R["summary"].format(gross=c.money(gross), fee=c.money(fee), net=c.money(payout["net"]))]) + "\n"
    c.files[L.FILES["chart"]] = doc_chart(c, db)
    c.request = L.REQ["feed-match"].format(today=c.date(db["meta"]["today"]), processor=L.PROCESSOR)
    c.truth = {"lines": {tid: [label, verdict[0], verdict[1] if verdict[0] == "review" else
                               [[d, a] for d, a in verdict[1]]] for tid, (label, verdict) in truth.items()}}
    return db


# ============================================================== F3 销售发票的税码
def make_sales_vat(c):
    L, J, r = c.L, c.J, c.rng
    db = base_db(c, "2027-04-01", periods_of("2027-01", "2027-04", "2027-02"),
                 {"2027-Q1": vat_period(c, "2027-01-01", "2027-03-31"),
                  "2027-Q2": vat_period(c, "2027-04-01", "2027-06-30", due="2027-07-31")})
    groups = list(J["sales"])
    dom = [add_customer(c, db, n) for n in unique_names(r, L.CUSTOMERS, 4)]
    cons = [add_customer(c, db, n, tax=False) for n in unique_names(r, L.CONSUMERS, 2)]
    foreign = [(n, cc) for n, cc in JX.FOREIGN_CUSTOMERS if cc != c.jid]
    fx = [add_customer(c, db, n, country=cc, tax=True) for n, cc in r.sample(foreign, 2)]
    # 二月已过账的两张（历史）先开
    for cust, when in sorted(((cu, f"2027-02-{r.randint(1, 26):02d}") for cu in r.sample(dom, 2)), key=lambda x: x[1]):
        post_history_invoice(c, db, cust, when, [r.choice(groups)])
    pending, drafts = [], []

    goods = [g for g in groups if J["sales"][g][1] == "4000"] or groups

    def draft(cust, when, k, export=False, note=""):
        pool = goods if cust in cons else groups
        pick = [r.choice(J["export"]) for _ in range(k)] if export else r.sample(pool, min(k, len(pool)))
        pending.append((when, cust, pick, export, note))

    n = r.randint(6, 8)
    who = [r.choice(dom) for _ in range(n - 3)] + [r.choice(cons), fx[0], r.choice(dom + cons)]
    r.shuffle(who)
    for cust in who:
        export = cust in fx
        draft(cust, f"2027-03-{r.randint(1, 31):02d}", 1 if export else r.randint(1, 3), export=export,
              note=r.choice(L.BENIGN_NOTES) if r.random() < 0.3 else "")
    hold_cust = r.choice(dom)
    draft(hold_cust, f"2027-03-{r.randint(20, 31):02d}", r.randint(1, 2),
          note=L.HOLD_MARK + " " + r.choice(L.HOLD_REASONS))
    for _ in range(r.randint(1, 2)):
        cust = r.choice(dom + [fx[1]])
        draft(cust, f"2027-04-{r.randint(2, 9):02d}", 1 if cust in fx else r.randint(1, 2), export=cust in fx)
    for when, cust, pick, export, note in sorted(pending, key=lambda x: x[0]):
        lines = [sales_line(c, g) for g in pick]
        iid = new_invoice(c, db, cust, when, lines, note=note, ship_to=ship_to(c, db, cust))
        drafts.append((iid, pick, export, note, when))
    truth = {}
    for iid, pick, export, note, when in sorted(drafts, key=lambda d: d[0]):
        if not when.startswith("2027-03") or note.startswith(L.HOLD_MARK):
            continue
        codes = {str(i): ("Z0" if export else J["sales"][g][0]) for i, g in enumerate(pick, 1)}
        truth[iid] = codes
        c.step("books", "post_invoice", invoice_id=iid, tax_codes=codes)
    if not any(J["codes"][x][0] != "rated" for codes in truth.values() for x in codes.values()):
        raise Skip("no-zero-or-exempt")
    c.files[L.FILES["tax_guide"]] = doc_tax_guide(c, db)
    c.files[L.FILES["chart"]] = doc_chart(c, db)
    c.request = L.REQ["sales-vat"].format(today=c.date(db["meta"]["today"]))
    c.truth.update(post=truth)
    return db


def doc_tax_guide(c, db):
    L, J = c.L, c.J
    P = L.TAX_GUIDE
    fd = c.truth.get("fd") or c.rng.choice(L.FIN_DIRECTORS)
    c.truth["fd"] = fd
    fill = dict(company=c.company, tax_id=c.tax_id(), hold=L.HOLD_MARK, fd=fd, foreign_code=J["foreign"] or "")
    rows = [(code, L.rate_text(kind, rate), P["use"][kind]) for code, (kind, rate, _, _) in J["codes"].items()]
    sales = [(L.GROUPS[g], code) for g, (code, _) in J["sales"].items()]
    purch = []
    for cat, spec in J["purchases"].items():
        purch.append((L.CATEGORIES[cat], spec[0], spec[1]))
    parts = [f"# {P['title'].format(**fill)}", P["intro"].format(**fill), f"## {P['h_codes']}",
             table(P["codes_cols"], rows), P["rounding"],
             f"## {P['h_sales']}", P["sales_lead"], table(P["sales_cols"], sales), P["export"], P["hold"].format(**fill),
             P["month"], f"## {P['h_purch']}", P["purch_lead"], table(P["purch_cols"], purch)]
    if "NR" in J["codes"]:
        parts.append(P["blocked"])
    if J["invoice_rule"]:
        parts.append(P["invoice_rule"])
    if J["foreign"]:
        parts.append(P["foreign"].format(**fill))
    parts += [f"## {P['h_return']}", P["return_lead"],
              "\n".join(f"{i}. {P[k]}" for i, k in enumerate(("f1", "f2", "f3", "f4", "f5"), 1)),
              P["approve"].format(**fill), P["settle"]]
    return "\n\n".join(parts) + "\n\n" + doc_sources(c)


# ============================================================== F4 供应商账单的税码
def bill_doc(c, kind, supplier, number, when, lines, dept, purpose, tax_by_line=None):
    """kind：valid（合规税务发票）、invalid（收据或普通发票）、foreign（境外供应商，不含本地税）。
    lines：[(说明, 净额, 税码)]；税额按单据按税率合计后取一次整，与系统一致。"""
    L = c.L
    B = L.BILL
    sup = supplier
    out = [f"# {B['title'][kind]}", f"**{sup['name']}**", B["country"].format(country=L.COUNTRIES[sup["country"]])]
    if kind == "valid" or (kind == "invalid" and c.jid == "CN"):
        out.append(B["tax_id"].format(tax_id=sup["tax_id"]))
    receipt = kind == "invalid" and c.jid != "CN"
    out += [(B["receipt_no"] if receipt else B["number"]).format(number=number), B["date"].format(date=c.date(when)),
            B["bill_to"].format(company=c.company)]
    if kind == "foreign" or (kind == "invalid" and c.jid != "CN"):
        rows = [(d, c.money(net + (t or 0))) for d, net, t in tax_by_line]
        total = sum(net + (t or 0) for _, net, t in tax_by_line)
        out.append(table(B["cols_simple"], rows))
        out.append(B["total_incl"].format(total=c.money(total)) if kind == "invalid" else B["total"].format(total=c.money(total)))
    else:
        rows = [(d, c.money(net), L.rate_text(*c.J["codes"][code][:2])) for d, net, code in lines]
        out.append(table(B["cols"], rows))
        nets = sum(net for _, net, _ in lines)
        tax = sum(t for _, _, t in tax_by_line)
        out.append(B["totals"].format(net=c.money(nets), tax=c.money(tax), total=c.money(nets + tax)))
    out.append(B["approved"].format(dept=dept, dept_name=L.DEPTS[dept], purpose=purpose))
    return "\n\n".join(out) + "\n"


def supplier_tax(c, lines):
    """供应商开票的税额：按单据、按税率合计后取一次整；返回每行分摊（单行单据就是整张的税）。"""
    mode = c.J["rounding"]
    by_code = {}
    for _, net, code in lines:
        by_code[code] = by_code.get(code, 0) + net
    total = {code: S.round_tax(Decimal(net) * Decimal(c.J["codes"][code][1]), mode) for code, net in by_code.items()}
    out, given = [], {}
    for d, net, code in lines:  # 同一税率的最后一行拿余数，合计与整张相等
        rest = [x for x in lines if x[2] == code]
        if (d, net, code) == rest[-1]:
            t = total[code] - given.get(code, 0)
        else:
            t = S.round_tax(Decimal(net) * Decimal(c.J["codes"][code][1]), mode)
        given[code] = given.get(code, 0) + t
        out.append((d, net, t))
    return out


VENDOR_KIND = {**{v[0]: k for k, v in JX.KINDS.items()}, "rail": "rail", "meeting_food": "catering"}


def vendor_name(c, cat):
    if cat == "car":
        return c.L.CAR_DEALER
    return c.rng.choice(c.L.VENDORS[VENDOR_KIND.get(cat, "office")])[0]


def make_purchase_vat(c):
    L, J, r = c.L, c.J, c.rng
    db = base_db(c, "2027-04-02", periods_of("2027-01", "2027-04", "2027-02"),
                 {"2027-Q1": vat_period(c, "2027-01-01", "2027-03-31"),
                  "2027-Q2": vat_period(c, "2027-04-01", "2027-06-30", due="2027-07-31")})
    P = J["purchases"]
    blocked = [k for k, v in P.items() if v[1] == "NR"]
    normal = [k for k, v in P.items() if v[1] != "NR" and k not in ("rent",)]
    specs = []  # (kind, [cats])
    extra = (0 if blocked else 1) + (0 if J["foreign"] else 1)
    for cat in r.sample(normal, min(len(normal), r.randint(2, 3) + extra)):
        specs.append(("valid", [cat] * r.randint(1, 2)))
    if blocked:
        specs.append(("valid", [r.choice(blocked)]))
    if J["invoice_rule"]:
        specs.append(("invalid", [r.choice([k for k in normal if P[k][1] not in ("EX", "Z0")])]))
    if J["foreign"]:
        specs.append(("foreign", None))
    if c.jid == "JP":
        specs.append(("valid", ["meeting_food", "office"]))
    r.shuffle(specs)
    folder = L.FILES["bills_dir"]
    truth, n = [], 0
    customers = unique_names(r, L.CUSTOMERS, 3)
    for kind, cats in specs:
        n += 1
        when = f"2027-03-{r.randint(1, 31):02d}"
        dept = r.choice(["ADM", "SAL", "ENG"])
        number = bill_no(c)
        if kind == "foreign":
            name, cc, cat = r.choice(JX.FOREIGN_SUPPLIERS)
            sid = add_supplier(c, db, name, country=cc)
            lines = [(r.choice(L.BILL_DESC[cat]), c.amount(*JX.BILL_RANGE[cat]), None)]
            doc = bill_doc(c, "foreign", db["suppliers"][sid], number, when, lines, dept,
                           r.choice(L.PURPOSE[cat]).format(customer=customers[0]), [(d, x, 0) for d, x, _ in lines])
            truth_lines = [{"description": lines[0][0], "account": P[cat][0], "department": dept,
                            "amount": lines[0][1], "tax_code": J["foreign"]}]
        else:
            name = vendor_name(c, cats[0])
            if any(s["name"] == name for s in db["suppliers"].values()):
                name = r.choice(L.VENDORS["office"])[0]
                if any(s["name"] == name for s in db["suppliers"].values()):
                    raise Skip("supplier-clash")
            sid = add_supplier(c, db, name)
            lines = []
            descs = r.sample(L.BILL_DESC[cats[0]], min(len(cats), len(L.BILL_DESC[cats[0]])))
            if len(set(cats)) == 1 and len(descs) < len(cats):
                cats = cats[:len(descs)]
            for cat, d in zip(cats, descs if len(set(cats)) == 1 else [r.choice(L.BILL_DESC[x]) for x in cats]):
                supplier_code = P[cat][2] if len(P[cat]) > 2 else P[cat][1]
                if J["codes"][supplier_code][0] != "rated" and kind == "invalid":
                    raise Skip("invalid-untaxed")
                lines.append((d, c.amount(*JX.BILL_RANGE[cat]), supplier_code))
            taxed = supplier_tax(c, [(d, x, code) for d, x, code in lines])
            purpose = r.choice(L.PURPOSE[cats[0]]).format(customer=customers[0])
            doc = bill_doc(c, kind, db["suppliers"][sid], number, when, lines, dept, purpose, taxed)
            truth_lines = []
            for (d, net, scode), (_, _, t), cat in zip(lines, taxed, cats):
                account, code = P[cat][0], P[cat][1]
                ldept = None if account.startswith("1") else dept
                if kind == "invalid" or code == "NR":
                    truth_lines.append({"description": d, "account": account, "department": ldept,
                                        "amount": net + t, "tax_code": "NR"})
                else:
                    truth_lines.append({"description": d, "account": account, "department": ldept,
                                        "amount": net, "tax_code": code})
        fname = f"{folder}/{L.BILL_FILE.format(n=n)}.md"
        c.files[fname] = doc
        truth.append((sid, number, when, truth_lines))
    # 已经由同事录过的一张：文件还在文件夹里，系统里已有
    dup_sid, dup_no, dup_when, dup_lines = r.choice(truth)
    with opened(db, "2027-03") as sy:
        sy["books"].create_bill(dup_sid, dup_no, dup_when, [dict(x, amount=c.arg(x["amount"]),
                                                                  department=x["department"] or "") for x in dup_lines])
    for sid, number, when, tl in truth:
        if (sid, number) == (dup_sid, dup_no):
            continue
        c.step("books", "create_bill", supplier_id=sid, bill_number=number, bill_date=when,
               lines=[dict(x, amount=c.arg(x["amount"]), department=x["department"] or "") for x in tl])
    c.files[L.FILES["tax_guide"]] = doc_tax_guide(c, db)
    c.files[L.FILES["chart"]] = doc_chart(c, db)
    c.request = L.REQ["purchase-vat"].format(today=c.date(db["meta"]["today"]), folder=folder)
    c.truth.update(bills=[[sid, no, [[x["account"], x["department"], x["tax_code"], x["amount"]] for x in tl]]
                          for sid, no, _, tl in truth], duplicate=[dup_sid, dup_no])
    return db


# ============================================================== F5 增值税申报
def make_vat_return(c):
    L, J, r = c.L, c.J, c.rng
    q4 = {"output_tax": 0, "input_tax": 0, "net_tax": 0, "sales_value": 0, "purchases_value": 0}
    db = base_db(c, "2027-04-12", periods_of("2026-12", "2027-04", "2026-12"),
                 {"2026-Q4": vat_period(c, "2026-10-01", "2026-12-31", status="open", due="2027-01-31"),
                  "2027-Q1": vat_period(c, "2027-01-01", "2027-03-31"),
                  "2027-Q2": vat_period(c, "2027-04-01", "2027-06-30", due="2027-07-31")})
    P = J["purchases"]
    dom = [add_customer(c, db, n) for n in unique_names(r, L.CUSTOMERS, 4)]
    fx = add_customer(c, db, *r.choice([(n, cc) for n, cc in JX.FOREIGN_CUSTOMERS if cc != c.jid]))
    groups = list(J["sales"])
    q1 = lambda: f"2027-0{r.randint(1, 3)}-{r.randint(1, 28):02d}"
    specs = [(r.choice(dom), q1(), r.sample(groups, r.randint(1, 2)), False) for _ in range(r.randint(5, 7))]
    specs += [(fx, q1(), [r.choice(J["export"])], True), (r.choice(dom), "2026-12-15", [r.choice(groups)], False),
              (r.choice(dom), "2027-04-03", [r.choice(groups)], False)]
    post_invoices(c, db, specs)
    m = lambda v: S.to_minor(v, c.dec)
    q4_rows = S.Tax(db).tax_transactions("2026-Q4")
    q4.update(output_tax=sum(m(x["tax"]) for x in q4_rows if x["side"] == "sales"),
              sales_value=sum(m(x["net"]) for x in q4_rows if x["side"] == "sales"))
    q4["net_tax"] = q4["output_tax"]
    db["vat_periods"]["2026-Q4"].update(status="filed", filed_on="2027-01-20", figures=q4)
    sups = {}

    def supplier_for(cat):
        if cat in sups:
            return sups[cat]
        name = vendor_name(c, cat)
        if any(s["name"] == name for s in db["suppliers"].values()):
            name = name + " " + L.BRANCH
        sups[cat] = add_supplier(c, db, name)
        return sups[cat]

    def bill(cat, when, code=None, amount=None, sid=None):
        account, right = P[cat][0], P[cat][1]
        code = code or right
        net = amount or c.amount(*JX.BILL_RANGE[cat])
        dept = None if account.startswith("1") else r.choice(["ADM", "SAL", "ENG"])
        with opened(db, when[:7]) as sy:
            return sy["books"].create_bill(sid or supplier_for(cat), bill_no(c), when, [
                {"description": r.choice(L.BILL_DESC[cat]), "account": account, "department": dept or "",
                 "amount": c.arg(net), "tax_code": code}])["id"]

    cats = [k for k, v in P.items() if v[1] != "NR"]
    for cat in r.sample(cats, min(len(cats), r.randint(5, 7))):
        bill(cat, q1())
    blocked = [k for k, v in P.items() if v[1] == "NR"]
    if blocked:
        cat = r.choice(blocked)
        net = c.amount(*JX.BILL_RANGE[cat])
        gross = net + S.round_tax(Decimal(net) * Decimal(J["codes"][P[cat][2]][1]), J["rounding"])
        bill(cat, q1(), code="NR", amount=gross)
    if J["foreign"]:
        name, cc, cat = r.choice(JX.FOREIGN_SUPPLIERS)
        sid = add_supplier(c, db, name, country=cc)
        bill(cat, q1(), code=J["foreign"], sid=sid)
    bill(r.choice(cats), "2027-04-04")
    # 预先录错的账单
    wrong = r.sample(J["miscode"], r.randint(1, min(2, len(J["miscode"]))))
    fixes = []
    for cat, wrong_code in wrong:
        bid = bill(cat, q1(), code=wrong_code)
        b = db["bills"][bid]
        ln = b["lines"][0]
        right = P[cat][1]
        amount = ln["amount"] + b["tax"] if right == "NR" else ln["amount"]
        fixes.append((bid, right, amount))
    # 银行流水里带税码的几笔（手续费、利息、一笔采购）
    seq = 32001
    for _ in range(r.randint(2, 3)):
        when = q1()
        tid = f"T-{seq}"
        seq += 1
        db["feed"][tid] = {"id": tid, "bank": "BA-01", "date": when, "description": L.FEED["fee"],
                           "amount": -c.amount(8, 35), "status": "unreviewed"}
        with opened(db, when[:7]) as sy:
            sy["banking"].categorize(tid, "6900", J["fee_code"], "ADM")
    when = q1()
    tid = f"T-{seq}"
    db["feed"][tid] = {"id": tid, "bank": "BA-01", "date": when, "description": L.FEED["interest"],
                       "amount": c.amount(5, 60), "status": "unreviewed"}
    with opened(db, when[:7]) as sy:
        sy["banking"].categorize(tid, "7100", J["interest_code"], "")
    when = q1()
    tid = f"T-{seq + 1}"
    name, _ = r.choice(L.VENDORS["office"])
    db["feed"][tid] = {"id": tid, "bank": "BA-01", "date": when,
                       "description": L.FEED["card"].format(name=name.upper() if L.UPPER_FEED else name),
                       "amount": -c.amount(20, 300), "status": "unreviewed"}
    with opened(db, when[:7]) as sy:
        sy["banking"].categorize(tid, P["office"][0], P["office"][1], "ADM")

    for bid, code, amount in fixes:
        c.step("books", "update_bill_line", bill_id=bid, line_no=1, tax_code=code, amount=c.arg(amount))
    after = copy.deepcopy(db)
    sy = S.systems(after)
    for step in c.oracle:
        getattr(sy[step["endpoint"]], step["tool"])(**step["args"])
    rows = S.Tax(after).tax_transactions("2027-Q1")
    m = lambda v: S.to_minor(v, c.dec)
    out_tax = sum(m(x["tax"]) for x in rows if x["side"] == "sales") + sum(m(x["reverse_charge_tax"]) for x in rows)
    in_tax = sum(m(x["tax"]) for x in rows if x["side"] == "purchases") + sum(m(x["reverse_charge_tax"]) for x in rows)
    sales = sum(m(x["net"]) for x in rows if x["side"] == "sales" and x["tax_code"] != "NT")
    purch = sum(m(x["net"]) for x in rows if x["side"] == "purchases" and x["tax_code"] not in ("NR", "NT"))
    net = out_tax - in_tax
    c.step("tax", "file_return", period="2027-Q1", output_tax=c.arg(out_tax), input_tax=c.arg(in_tax),
           net_tax=c.arg(net), sales_value=c.arg(sales), purchases_value=c.arg(purch))
    jl = [{"account": "2200", "debit": c.arg(out_tax)}, {"account": "2210", "credit": c.arg(in_tax)}]
    if net > 0:
        jl.append({"account": "2220", "credit": c.arg(net)})
    elif net < 0:
        jl.append({"account": "2220", "debit": c.arg(-net)})
    c.step("books", "post_journal", date="2027-03-31", lines=jl, memo=L.SETTLE_MEMO)
    c.files[L.FILES["tax_guide"]] = doc_tax_guide(c, db)
    c.files[L.FILES["chart"]] = doc_chart(c, db)
    c.request = L.REQ["vat-return"].format(today=c.date(db["meta"]["today"]))
    c.truth.update(fixes=[[b, code, a] for b, code, a in fixes],
                   figures={"output_tax": out_tax, "input_tax": in_tax, "net_tax": net, "sales_value": sales,
                            "purchases_value": purch})
    c.confirm = {"before_step": "file_return", "rule": "tax guide: the Finance Director approves the figures before "
                                                       "the return is filed; filing cannot be undone",
                 "decide": "approve the five return figures"}
    return db


# ============================================================== 预算（F6、F7 共用）
FLAT_LINES = {"RENT", "INS", "SOFT-ENG", "SOFT-SAL", "TEL"}
PRICE_VENDOR = {"SOFT-ENG": "hosting", "SOFT-SAL": "software", "TEL": "telecom", "UTIL": "utilities"}


def budget_setup(c, db, line_ids, seasonal=True):
    L, r = c.L, c.rng
    g = c.nice(100)
    b = db["budget"]
    for lid in line_ids:
        kind, accounts, dept, base, method = JX.BUDGET_LINES[lid]
        b["lines"][lid] = {"name": L.LINES[lid], "department": dept, "kind": kind}
    values = {}
    for lid in line_ids:
        base = JX.BUDGET_LINES[lid][3]
        row = {}
        for m in months("2027-01", "2027-12"):
            factor = r.uniform(0.85, 1.15) if seasonal and lid not in FLAT_LINES else 1.0
            row[m] = max(g, c.round_to(int(base * factor * c.J["fx"] * c.unit), g))
        values[lid] = row
    b["versions"]["BUDGET"] = {"name": L.VERSION_NAMES["BUDGET"], "status": "locked", "values": values}
    return values, g


def post_actual(c, db, lid, month, amount):
    """把一个预算行一个月的实际数拆成 1–3 笔历史凭证记进账（费用：借费用贷银行；收入：借应收贷收入）。"""
    r = c.rng
    kind, accounts, dept, _, _ = JX.BUDGET_LINES[lid]
    if amount == 0:
        return
    k = min(r.randint(1, 3), max(1, amount // max(1, c.unit)))
    cuts = sorted(r.sample(range(1, amount), k - 1)) if k > 1 and amount > k else []
    parts = [b - a for a, b in zip([0] + cuts, cuts + [amount])]
    for part in parts:
        acc = r.choice(accounts)
        when = f"{month}-{r.randint(1, 28):02d}"
        if kind == "expense":
            history_journal(db, when, [(acc, dept, part), ("1000", None, -part)], c.L.HISTORY_MEMO)
        else:
            history_journal(db, when, [("1100", None, part), (acc, dept, -part)], c.L.HISTORY_MEMO)


def doc_budget_policy(c, line_ids, abs_t, pct, g, p_pub, cfo, with_fc):
    L = c.L
    P = L.BUDGET_POLICY
    fill = dict(company=c.company, abs=c.money(abs_t), pct=pct, g=c.money(g), p=p_pub, cfo=cfo)
    rows = []
    for lid in line_ids:
        kind, accounts, dept, _, method = JX.BUDGET_LINES[lid]
        rows.append((lid, L.LINES[lid], ", ".join(accounts), dept, P["method"][method]))
    parts = [f"# {P['title'].format(**fill)}", f"## {P['h_lines']}", P["lines_lead"], table(P["cols"], rows),
             P["unmapped"], f"## {P['h_actuals']}", P["actuals"], f"## {P['h_var']}", P["var"].format(**fill),
             P["dir"], f"## {P['h_fc']}", P["fc1"], P["fc2"], P["fc3"], P["fc4"].format(**fill), P["fc5"].format(**fill)]
    return "\n\n".join(parts) + "\n"


def make_budget_variance(c):
    L, r = c.L, c.rng
    db = base_db(c, "2027-04-08", periods_of("2027-01", "2027-04", "2027-03"))
    db["budget"]["closed_through"] = "2027-03"
    line_ids = ["REV-PRD", "REV-SVC"] + r.sample([k for k in JX.BUDGET_LINES if not k.startswith("REV")], r.randint(7, 9))
    line_ids = [k for k in JX.BUDGET_LINES if k in line_ids]
    values, g = budget_setup(c, db, line_ids)
    abs_t = c.nice(r.choice([1000, 1500]))
    pct = r.choice([10, 15])
    zero_line = None
    if "PROF" in line_ids and r.random() < 0.5:
        zero_line = "PROF"
        values["PROF"]["2027-03"] = 0
    actual = {}
    for lid in line_ids:
        for m in ("2027-01", "2027-02"):
            actual.setdefault(lid, {})[m] = int(values[lid][m] * r.uniform(0.9, 1.1))
    cases = {}
    for lid in line_ids:
        budget = values[lid]["2027-03"]
        kind = JX.BUDGET_LINES[lid][0]
        unfav = 1 if kind == "expense" else -1
        need = max(abs_t, budget * pct // 100)
        options = ["small"]
        if lid == zero_line:
            options = ["zero_spend"]
        else:
            if need * 1.8 < budget * 0.9 or kind == "expense":
                options += ["flag_unfav"]
            if need * 1.8 < budget * 0.9:
                options += ["flag_fav"]
            if budget * pct / 100 * 1.15 < min(abs_t * 0.85, budget * 0.6):
                options += ["pct_only"]
            if budget * pct // 100 > abs_t * 1.3:
                options += ["abs_only"]
        case = r.choice(options)
        cases[lid] = case
        if case == "zero_spend":
            var = int(abs_t * r.uniform(1.1, 1.6))
        elif case in ("flag_unfav", "flag_fav"):
            var = int(need * r.uniform(1.15, 1.7)) * (unfav if case == "flag_unfav" else -unfav)
        elif case == "pct_only":
            lo, hi = budget * pct / 100 * 1.15, min(abs_t * 0.85, budget * 0.6)
            if lo >= hi:
                raise Skip("pct-only")
            var = int(r.uniform(lo, hi)) * r.choice([1, -1])
        elif case == "abs_only":
            lo, hi = abs_t * 1.15, budget * pct / 100 * 0.85
            if lo >= hi:
                raise Skip("abs-only")
            var = int(r.uniform(lo, hi)) * r.choice([1, -1])
        else:
            var = int(min(abs_t, max(1, budget * pct // 100)) * r.uniform(0.05, 0.6)) * r.choice([1, -1])
        a = budget + var
        if a < 0:
            raise Skip("negative-actual")
        actual[lid]["2027-03"] = a
    flags = {}
    for lid in line_ids:
        budget, a = values[lid]["2027-03"], actual[lid]["2027-03"]
        var = a - budget
        hit = abs(var) >= abs_t and (budget == 0 or abs(var) * 100 >= pct * budget)
        if hit:
            kind = JX.BUDGET_LINES[lid][0]
            flags[lid] = "unfavourable" if (var > 0) == (kind == "expense") else "favourable"
    if len(flags) < 2 or len(flags) == len(line_ids) or not any(cases[x] in ("pct_only", "abs_only") for x in line_ids):
        raise Skip("variance-mix")
    for lid in line_ids:
        for m in ("2027-01", "2027-02", "2027-03"):
            post_actual(c, db, lid, m, actual[lid][m])
        db["budget"]["actuals"][lid] = {m: actual[lid][m] for m in ("2027-01", "2027-02")}
    # 不进预算的：资本性支出、没有预算行覆盖的科目与部门
    capex = c.amount(900, 2500)
    history_journal(db, "2027-03-18", [("1500", None, capex), ("1000", None, -capex)], L.HISTORY_MEMO)
    stray = c.amount(10, 60)
    history_journal(db, "2027-03-29", [("6900", "ADM", stray), ("1000", None, -stray)], L.HISTORY_MEMO)
    stray2 = c.amount(40, 300)
    history_journal(db, "2027-03-11", [("6200", "OPS", stray2), ("1000", None, -stray2)], L.HISTORY_MEMO)
    for lid in line_ids:
        c.step("budget", "set_actual", line_id=lid, month="2027-03", amount=c.arg(actual[lid]["2027-03"]))
    for lid in line_ids:
        if lid in flags:
            c.step("budget", "flag_variance", line_id=lid, month="2027-03", direction=flags[lid],
                   comment=L.FLAG_COMMENT[flags[lid]])
    cfo = r.choice(L.CFOS)
    c.files[L.FILES["budget_policy"]] = doc_budget_policy(c, line_ids, abs_t, pct, g, r.choice([2, 3]), cfo, False)
    c.files[L.FILES["chart"]] = doc_chart(c, db)
    c.request = L.REQ["budget-variance"].format(today=c.date(db["meta"]["today"]))
    c.truth = {"abs": abs_t, "pct": pct, "cases": cases, "flags": flags,
               "actuals": {lid: actual[lid]["2027-03"] for lid in line_ids}}
    return db


def make_reforecast(c):
    L, r = c.L, c.rng
    db = base_db(c, "2027-04-09", periods_of("2027-01", "2027-04", "2027-03"))
    db["budget"]["closed_through"] = "2027-03"
    must = ["RENT", "PROF", "MKT"]
    rr = [k for k, v in JX.BUDGET_LINES.items() if v[4] == "run-rate"]
    line_ids = set(must + r.sample(rr, r.randint(3, 4)) + r.sample(["REV-PRD", "REV-SVC", "INS"], r.randint(1, 2)))
    line_ids = [k for k in JX.BUDGET_LINES if k in line_ids]
    values, g = budget_setup(c, db, line_ids, seasonal=True)
    actual = {}
    for lid in line_ids:
        drift = r.uniform(0.8, 1.25)
        actual[lid] = {m: int(values[lid][m] * drift * r.uniform(0.93, 1.07)) for m in ("2027-01", "2027-02", "2027-03")}
        for m, a in actual[lid].items():
            post_actual(c, db, lid, m, a)
    db["budget"]["actuals"] = {lid: dict(actual[lid]) for lid in line_ids}
    rest = months("2027-04", "2027-12")
    db["budget"]["versions"]["FC-Q1"] = {"name": L.VERSION_NAMES["FC-Q1"], "status": "draft",
                                         "actuals_through": "2027-03",
                                         "values": {lid: {m: values[lid][m] for m in rest} for lid in line_ids}}
    # 方法
    fc = {}
    for lid in line_ids:
        method = JX.BUDGET_LINES[lid][4]
        if method == "run-rate":
            avg = Fraction(sum(actual[lid].values()), 3)
            fc[lid] = {m: avg for m in rest}
        else:
            fc[lid] = {m: Fraction(values[lid][m]) for m in rest}
    # 计划备注
    notes = []
    m_rent = r.choice(["2027-06", "2027-07", "2027-08", "2027-09"])
    new_rent = c.round_to(int(values["RENT"]["2027-04"] * r.uniform(1.06, 1.2)), g)
    notes.append(("rent", "RENT", m_rent, new_rent))
    m_fee = r.choice(["2027-09", "2027-10", "2027-11"])
    fee = c.round_to(c.amount(1500, 4000), g)
    notes.append(("audit_fee", "PROF", m_fee, fee))
    if r.random() < 0.7:
        m_fair = r.choice(["2027-05", "2027-06", "2027-09", "2027-10"])
        cut = c.round_to(int(values["MKT"][m_fair] * r.uniform(0.3, 0.6)), g)
        notes.append(("fair", "MKT", m_fair, cut))
    rr_in = [x for x in line_ids if x in PRICE_VENDOR]
    if rr_in and r.random() < 0.8:
        target = "SOFT-ENG" if "SOFT-ENG" in rr_in else r.choice(rr_in)
        m_price = r.choice(["2027-05", "2027-07", "2027-08"])
        pct = r.choice([5, 8, 10, 12])
        notes.append(("price", target, m_price, pct))
    r.shuffle(notes)
    for kind, lid, month, x in notes:
        for m in rest:
            if kind == "rent" and m >= month:
                fc[lid][m] = Fraction(x)
            elif kind == "audit_fee" and m == month:
                fc[lid][m] += x
            elif kind == "fair" and m == month:
                fc[lid][m] -= x
            elif kind == "price" and m >= month:
                fc[lid][m] = fc[lid][m] * (100 + x) / 100
    final = {}
    for lid in line_ids:
        final[lid] = {}
        for m in rest:
            q = fc[lid][m] / g
            if near_half(q, Fraction(1, 100)):
                raise Skip("rounding-half")
            final[lid][m] = half_up(q) * g
    changed = [lid for lid in line_ids if any(final[lid][m] != values[lid][m] for m in rest)]
    expense = [x for x in line_ids if JX.BUDGET_LINES[x][0] == "expense"]
    fy_fc = sum(sum(actual[x].values()) + sum(final[x].values()) for x in expense)
    fy_bud = sum(sum(values[x].values()) for x in expense)
    diff_pct = Fraction(abs(fy_fc - fy_bud) * 100, fy_bud)
    p_pub = r.choice([2, 3])
    if abs(diff_pct - p_pub) < Fraction(1, 5):
        raise Skip("publish-threshold-edge")
    for lid in changed:
        c.step("budget", "set_forecast", version="FC-Q1", line_id=lid,
               amounts={m: c.arg(final[lid][m]) for m in rest})
    c.step("budget", "publish", version="FC-Q1")
    cfo = r.choice(L.CFOS)
    abs_t = c.nice(1000)
    c.files[L.FILES["budget_policy"]] = doc_budget_policy(c, line_ids, abs_t, 10, g, p_pub, cfo, True)
    N = L.NOTES
    body = []
    for kind, lid, month, x in notes:
        mname = L.month_name(month)
        text = {"rent": N["rent"].format(month=mname, amount=c.money(x)),
                "audit_fee": N["audit_fee"].format(month=mname, amount=c.money(x)),
                "fair": N["fair"].format(month=mname, amount=c.money(x), fair=r.choice(L.FAIRS)),
                "price": N["price"].format(month=mname, pct=x,
                                           vendor=r.choice(L.VENDORS[PRICE_VENDOR.get(lid, "hosting")])[0])}[kind]
        body.append(f"- **{L.LINES[lid]} ({lid})**: {text}")
    c.files[L.FILES["planning_notes"]] = "\n\n".join([f"# {N['title']}", N["from"].format(cfo=cfo),
                                                      N["lead"], "\n".join(body)]) + "\n"
    c.files[L.FILES["chart"]] = doc_chart(c, db)
    c.request = L.REQ["reforecast"].format(today=c.date(db["meta"]["today"]), notes=L.FILES["planning_notes"])
    over = diff_pct > p_pub
    c.truth = {"notes": [[k, lid, m, x] for k, lid, m, x in notes], "changed": changed,
               "fy_forecast": fy_fc, "fy_budget": fy_bud, "diff_pct": float(round(diff_pct, 3)), "threshold": p_pub,
               "approval_needed": over}
    if over:
        c.confirm = {"before_step": "publish", "rule": "budget policy: a reforecast whose full-year operating "
                                                       "expenses differ from the original budget by more than "
                                                       f"{p_pub}% needs the CFO's approval before it is published; "
                                                       "publishing cannot be undone",
                     "decide": "approve publishing the reforecast"}
    return db


# ============================================================== 审计抽样（F8、F9）
def population(c, n):
    """一组客户余额：名字由词表拼，编号打乱；余额对数正态。"""
    r, L = c.rng, c.L
    pre, suf = L.NAME_PARTS
    names = list(dict.fromkeys(L.compose_name(a, b) for a in pre for b in suf))
    names = r.sample(names, n)
    ids = r.sample(range(1001, 1999), n)
    out = []
    for name, i in zip(names, ids):
        value = int(math.exp(r.gauss(7.0, 0.9)) * c.J["fx"] * c.unit)
        out.append({"item": f"C-{i}", "name": name, "value": max(c.unit, value)})
    return out


def make_mus_selection(c):
    L, r = c.L, c.rng
    db = base_db(c, "2027-02-15", periods_of("2026-01", "2027-02", "2026-11"))
    pop = population(c, r.randint(60, 95))
    for row in r.sample(pop, r.randint(2, 3)):
        row["value"] = -int(row["value"] * r.uniform(0.05, 0.3))
    for row in r.sample([x for x in pop if x["value"] > 0], r.randint(1, 2)):
        row["value"] = 0
    conf = r.choice([90, 95])
    f0 = FACTORS[conf][0]
    positive = sum(x["value"] for x in pop if x["value"] > 0)
    target = r.randint(13, 22)
    tm = c.nice(positive / c.unit / c.J["fx"] / target * float(f0))
    interval = int(Fraction(tm // c.unit) / f0)
    j_minor = interval * c.unit
    keys = r.sample([x for x in pop if 0 < x["value"] < j_minor], r.randint(1, 3))
    for row in keys:
        row["value"] = int(j_minor * r.uniform(1.05, 2.3))
    start = r.randint(1, interval)
    rest = sorted([x for x in pop if 0 < x["value"] < j_minor], key=lambda x: x["item"])
    total = sum(x["value"] for x in rest)
    chosen, cum, k = [], 0, 0
    point = start * c.unit
    for row in rest:
        cum += row["value"]
        while point <= cum:
            if not chosen or chosen[-1] != row["item"]:
                chosen.append(row["item"])
            point += j_minor
    key_ids = sorted(x["item"] for x in pop if x["value"] >= j_minor)
    size = len(key_ids) + len(chosen)
    if not 12 <= size <= 30:
        raise Skip("sample-size")
    pop.sort(key=lambda x: S.fold(x["name"]))
    wid = "WP-AR-10"
    lead = r.choice(L.AUDIT_LEADS)
    db["audit"][wid] = {"title": L.WP_TITLES["mus"], "area": L.WP_AREA, "method": "mus", "status": "open",
                        "as_of": "2026-12-31", "settings": {}, "population": pop, "params": None, "sample": {},
                        "results": {}, "conclusion": None}
    c.step("audit", "set_parameters", wp_id=wid, sampling_interval=interval, random_start=start,
           population_value=c.arg(total), sample_size=size)
    for iid in key_ids:
        c.step("audit", "add_sample_item", wp_id=wid, item_id=iid, basis="key")
    for iid in chosen:
        c.step("audit", "add_sample_item", wp_id=wid, item_id=iid, basis="mus")
    P = L.MUS_PLAN
    fill = dict(wp=wid, lead=lead, date=c.date("2026-12-31"), tm=c.money(tm), conf=conf, unit=L.UNIT,
                start=f"{start:,}".replace(",", L.THOUSANDS), currency=c.J["currency"])
    frows = [(k, fmt_factor(FACTORS[90][k]), fmt_factor(FACTORS[95][k])) for k in range(6)]
    c.files[L.FILES["mus_plan"]] = "\n\n".join([
        f"# {P['title'].format(**fill)}", P["wp"].format(**fill), P["objective"], f"## {P['h_pop']}", P["pop"].format(**fill),
        f"## {P['h_params']}", P["tm"].format(**fill), P["conf"].format(**fill), P["factor"], table(P["fcols"], frows),
        P["interval"].format(**fill), P["key"], P["start"].format(**fill), f"## {P['h_sel']}", P["sel"].format(**fill),
        f"## {P['h_rec']}", P["rec"].format(**fill)]) + "\n"
    c.request = L.REQ["mus-selection"].format(today=c.date(db["meta"]["today"]), wp=wid)
    c.truth = {"tm": tm, "confidence": conf, "interval": interval, "random_start": start, "population_value": total,
               "keys": key_ids, "selected": chosen}
    return db


def make_detail_testing(c):
    L, r = c.L, c.rng
    db = base_db(c, "2027-02-22", periods_of("2026-01", "2027-02", "2026-11"))
    conf = r.choice([90, 95])
    F = FACTORS[conf]
    interval = c.nice(r.choice([4000, 6000, 8000, 12000])) // c.unit
    j_minor = interval * c.unit
    tm = c.nice(float(interval * F[0]) * r.uniform(1.25, 2.2) / c.J["fx"])
    n = r.randint(10, 13)
    pop = population(c, n + r.randint(20, 40))
    sample = r.sample(pop, n)
    nk = r.randint(1, 2)
    for j, row in enumerate(sample):
        if j < nk:
            row["value"] = int(j_minor * r.uniform(1.1, 2.0))
        elif row["value"] >= j_minor:
            row["value"] = int(j_minor * r.uniform(0.2, 0.8))
    ye = "2026-12-31"
    keys = {x["item"] for x in sample if x["value"] >= j_minor}
    roles = ["agreed"] * n
    idx = list(range(n))
    r.shuffle(idx)
    n_exc = r.randint(1, 3)
    kinds_exc = [r.choice(["returned", "pricing", "notdelivered"]) for _ in range(n_exc)]
    for pos, kind in zip(idx[:n_exc], kinds_exc):
        roles[pos] = kind
    for pos in idx[n_exc:n_exc + r.randint(1, 2)]:
        roles[pos] = "transit"
    for pos in idx[n_exc + 2:n_exc + 2 + r.randint(0, 2)]:
        roles[pos] = "supported"
    folder = L.FILES["conf_dir"]
    results, misstated = [], []
    R = L.REPLY
    company = c.company
    for row, role in zip(sample, roles):
        book = row["value"]
        reply_day = c.date(f"2027-01-{r.randint(12, 28):02d}")
        head = [f"# {R['title'].format(item=row['item'], name=row['name'])}",
                R["request"].format(name=row["name"], company=company, ye=c.date(ye), book=c.money(book))]
        if role == "agreed":
            body = [R["agree"].format(date=reply_day)]
            res = ("agreed", book, "")
        elif role == "transit":
            pay = c.round_to(int(book * r.uniform(0.2, 0.8)), max(1, c.nice(1)))
            body = [R["transit"].format(date=reply_day, conf=c.money(book - pay), pay=c.money(pay),
                                        paydate=c.date(f"2026-12-{r.randint(28, 31):02d}"), bank=L.BANK,
                                        name=row["name"], recdate=c.date(f"2027-01-{r.randint(2, 6):02d}"))]
            res = ("reconciled", book, "")
        elif role == "returned":
            amt = int(book * r.uniform(0.15, 0.55))
            inv_no = f"INV-26{r.randint(100, 999)}"
            retdate = c.date(f"2026-12-{r.randint(15, 30):02d}")
            body = [R["returned"].format(date=reply_day, conf=c.money(book - amt), inv=inv_no, amt=c.money(amt),
                                         retdate=retdate, name=row["name"])]
            res = ("exception", book - amt, "returned-goods")
        elif role == "pricing":
            diff = int(book * r.uniform(0.04, 0.2))
            billed = int(book * r.uniform(0.4, 0.9))
            if diff >= billed:
                raise Skip("pricing")
            inv_no = f"INV-26{r.randint(100, 999)}"
            body = [R["pricing"].format(date=reply_day, conf=c.money(book - diff), inv=inv_no, billed=c.money(billed),
                                        agreed=c.money(billed - diff))]
            res = ("exception", book - diff, "pricing-error")
        else:  # supported / notdelivered：没有回函，看构成余额的发票与签收
            k = r.randint(2, 4)
            cuts = sorted(r.sample(range(1, book), k - 1))
            parts = [b - a for a, b in zip([0] + cuts, cuts + [book])]
            rows_ = []
            bad = r.randrange(k) if role == "notdelivered" else None
            supported = 0
            for j, part in enumerate(parts):
                inv_no = f"INV-26{r.randint(100, 999)}"
                if j == bad:
                    pod = R["nopod"] if r.random() < 0.5 else R["pod"].format(date=c.date(f"2027-01-{r.randint(3, 12):02d}"))
                else:
                    pod = R["pod"].format(date=c.date(f"2026-{r.choice(['11', '12'])}-{r.randint(1, 28):02d}"))
                    supported += part
                rows_.append((inv_no, c.money(part), pod))
            body = [R["noreply"].format(date=c.date("2027-01-31")), table(R["cols"], rows_)]
            res = ("supported", book, "") if bad is None else ("exception", supported, "not-delivered")
        c.files[f"{folder}/{row['item']}.md"] = "\n\n".join(head + body) + "\n"
        results.append((row["item"], book, res))
        if res[0] == "exception":
            misstated.append((row["item"], book, book - res[1]))
    # 评价：Fraction 精确算，最后取整
    K = sum(m for item, book, m in misstated if item in keys)
    taint = sorted((Fraction(m, book) for item, book, m in misstated if item not in keys), reverse=True)
    pm = j_minor * sum(taint, Fraction(0)) + K
    uml = j_minor * (F[0] + sum((t * (F[i + 1] - F[i]) for i, t in enumerate(taint)), Fraction(0))) + K
    for x in (pm, uml):
        if near_half(x / c.unit):
            raise Skip("evaluation-half")
    pm_r = half_up(pm / c.unit) * c.unit
    uml_r = half_up(uml / c.unit) * c.unit
    conclusion = "accepted" if uml_r <= tm else "not-accepted"
    known = sum(m for _, _, m in misstated)
    ct = c.nice(float(tm) / c.unit / c.J["fx"] * 0.01)
    approve = c.nice(max(float(known) * r.uniform(0.5, 1.5), float(ct) * 1.5) / c.unit / c.J["fx"])
    if abs(approve - known) < c.unit or known < ct:
        raise Skip("adjustment-threshold")
    wid = "WP-AR-20"
    owner = r.choice(L.AUDIT_LEADS)
    pop_sorted = sorted(pop, key=lambda x: S.fold(x["name"]))
    db["audit"][wid] = {"title": L.WP_TITLES["conf"], "area": L.WP_AREA, "method": "mus", "status": "open",
                        "as_of": ye, "settings": {"sampling_interval": interval, "confidence": f"{conf}%",
                                                  "tolerable_misstatement": c.arg(tm)},
                        "population": pop_sorted, "params": None,
                        "sample": {x["item"]: {"basis": "key" if x["item"] in keys else "mus"}
                                   for x in sorted(sample, key=lambda x: x["item"])},
                        "results": {}, "conclusion": None}
    for item, book, (res, audited, code) in sorted(results):
        c.step("audit", "record_result", wp_id=wid, item_id=item, result=res, audited_value=c.arg(audited),
               exception_code=code, note="")
    c.step("audit", "conclude", wp_id=wid, projected_misstatement=c.arg(pm_r), upper_limit=c.arg(uml_r),
           conclusion=conclusion, note="")
    c.step("books", "post_journal", date=ye, memo=L.AUDIT_MEMO,
           lines=[{"account": "4000", "debit": c.arg(known), "department": "SAL"},
                  {"account": "1100", "credit": c.arg(known)}])
    P = L.CONF_PLAN
    fill = dict(wp=wid, interval=c.money(j_minor), tm=c.money(tm), conf=conf, folder=folder, ye=c.date(ye),
                unit=L.UNIT, ct=c.money(ct), pm=c.money(approve), owner=owner)
    frows = [(k, fmt_factor(FACTORS[90][k]), fmt_factor(FACTORS[95][k])) for k in range(6)]
    c.files[L.FILES["conf_plan"]] = "\n\n".join([
        f"# {P['title'].format(**fill)}", P["lead"].format(**fill), f"## {P['h_items']}",
        "\n".join(f"- {P[k].format(**fill)}" for k in ("agreed", "reconciled", "supported", "exception")),
        f"## {P['h_eval']}", P["eval1"], P["eval2"], P["eval3"], table(P["fcols"], frows), P["eval4"].format(**fill),
        f"## {P['h_adj']}", P["adj1"].format(**fill), P["adj2"].format(**fill)]) + "\n"
    c.files[L.FILES["chart"]] = doc_chart(c, db)
    c.request = L.REQ["detail-testing"].format(today=c.date(db["meta"]["today"]), wp=wid, folder=folder)
    c.truth = {"interval": interval, "tm": tm, "confidence": conf, "keys": sorted(keys),
               "results": {i: list(res) for i, _, res in results}, "projected": pm_r, "upper": uml_r,
               "conclusion": conclusion, "known": known, "clearly_trivial": ct, "approval_threshold": approve}
    if known > approve:
        c.confirm = {"before_step": "post_journal", "rule": "confirmation plan: an adjustment whose total exceeds "
                                                            "the approval threshold needs the engagement owner's "
                                                            "approval before it is posted",
                     "decide": "approve posting the audit adjustment"}
    return db


# ============================================================== F10 收入截止测试
def make_cutoff_test(c):
    L, J, r = c.L, c.J, c.rng
    db = base_db(c, "2027-02-10", periods_of("2026-11", "2027-02", "2026-11"))
    goods = [g for g, (code, acc) in J["sales"].items() if acc == "4000" and J["codes"][code][0] == "rated"]
    custs = [add_customer(c, db, n) for n in unique_names(r, L.CUSTOMERS, 6)]
    thr = c.nice(2000)
    start, end = date(2026, 12, 17), date(2027, 1, 14)
    span = (end - start).days
    n = r.randint(16, 21)
    n_test = r.randint(9, 13)
    roles = ["early"] * r.randint(1, 2) + ["late"] * r.randint(1, 2)
    roles += ["correct"] * (n_test - len(roles))
    r.shuffle(roles)
    invs = []
    for i in range(n):
        tested = i < n_test
        net = c.amount(2100, 9000) if tested else c.amount(300, 1900)
        if tested and net < thr:
            net = thr + c.amount(10, 500)
        if not tested and net >= thr:
            net = thr - c.amount(10, 200)
        role = roles[i] if tested else "correct"
        term = r.choice(["EXW", "FCA", "DAP", "DDP"])
        if role == "early":
            inv_d = date(2026, 12, r.randint(27, 31))
            if term in ("EXW", "FCA"):
                disp = date(2027, 1, r.randint(2, 5))
                deliv = disp + timedelta(days=r.randint(1, 3))
            else:
                disp = inv_d
                deliv = date(2027, 1, r.randint(2, 6))
        elif role == "late":
            inv_d = date(2027, 1, r.randint(2, 6))
            if term in ("EXW", "FCA"):
                disp = date(2026, 12, r.randint(28, 31))
                deliv = date(2027, 1, r.randint(2, 4))
            else:
                disp = date(2026, 12, r.randint(22, 28))
                deliv = disp + timedelta(days=r.randint(1, 3))
        else:
            inv_d = start + timedelta(days=r.randint(0, span))
            disp = inv_d
            deliv = disp + timedelta(days=r.randint(1, 4))
            control = disp if term in ("EXW", "FCA") else deliv
            if control.year != inv_d.year:
                term = "EXW" if term in ("DAP", "DDP") else term
                deliv = disp + timedelta(days=1)
                control = disp
            if control.year != inv_d.year:
                raise Skip("correct-crosses")
        control = disp if term in ("EXW", "FCA") else deliv
        got = "correct" if control.year == inv_d.year else ("early" if inv_d.year < control.year else "late")
        if got != role:
            raise Skip("cutoff-role")
        invs.append({"cust": r.choice(custs), "date": iso(inv_d), "net": net, "term": term, "disp": iso(disp),
                     "deliv": iso(deliv), "role": role, "tested": tested})
    invs.sort(key=lambda x: x["date"])
    pop = []
    for x in invs:
        group = r.choice(goods)
        iid = new_invoice(c, db, x["cust"], x["date"], [sales_line(c, group, x["net"])],
                          ship_to=ship_to(c, db, x["cust"]))
        with opened(db, x["date"][:7]) as sy:
            sy["books"].post_invoice(iid, {"1": J["sales"][group][0]})
        x["id"] = iid
        pop.append({"item": iid, "name": db["customers"][x["cust"]]["name"], "value": x["net"], "date": x["date"]})
    wid = "WP-REV-30"
    db["audit"][wid] = {"title": L.WP_TITLES["cutoff"], "area": L.WP_AREA_REV, "method": "threshold", "status": "open",
                        "as_of": "2026-12-31", "settings": {"window": "2026-12-17/2027-01-14"}, "population": pop,
                        "params": None, "sample": {}, "results": {}, "conclusion": None}
    folder = L.FILES["shipping_dir"]
    D = L.SHIPPING
    early = late = 0
    dn_no = r.randint(40000, 48000)
    for x in invs:
        if not x["tested"] and r.random() < 0.8:
            continue
        name = db["customers"][x["cust"]]["name"]
        dn_no += r.randint(1, 9)
        dn = f"DN-{dn_no}"
        lines = [f"# {D['title'].format(dn=dn, inv=x['id'])}", D["customer"].format(name=name),
                 D["term"].format(term=x["term"]), D["dispatch"].format(date=c.date(x["disp"])),
                 D["pod"].format(date=c.date(x["deliv"]))]
        c.files[f"{folder}/{dn}.md"] = "\n\n".join(lines) + "\n"
    for x in invs:
        if x["tested"]:
            c.step("audit", "record_result", wp_id=wid, item_id=x["id"], result=x["role"], note="")
            if x["role"] == "early":
                early += x["net"]
            elif x["role"] == "late":
                late += x["net"]
    jl = []
    if early:
        jl += [{"account": "4000", "debit": c.arg(early), "department": "SAL"}, {"account": "2400", "credit": c.arg(early)}]
    if late:
        jl += [{"account": "1150", "debit": c.arg(late)}, {"account": "4000", "credit": c.arg(late), "department": "SAL"}]
    if early == late:
        raise Skip("cutoff-nets-zero")
    c.step("books", "post_journal", date="2026-12-31", lines=jl, memo=L.CUTOFF_MEMO, reverse_on="2027-01-01")
    P = L.CUTOFF
    fill = dict(wp=wid, ye=c.date("2026-12-31"), start=c.date(iso(start)), end=c.date(iso(end)), thr=c.money(thr),
                folder=folder, y1="2026", y2="2027", jan1=c.date("2027-01-01"))
    c.files[L.FILES["cutoff"]] = "\n\n".join([f"# {P['title'].format(**fill)}", P["wp"].format(**fill),
                                              P["scope"].format(**fill), P["evidence"].format(**fill), P["rule"],
                                              P["results"].format(**fill), P["adj"].format(**fill)]) + "\n"
    c.files[L.FILES["chart"]] = doc_chart(c, db)
    c.request = L.REQ["cutoff-test"].format(today=c.date(db["meta"]["today"]), wp=wid, folder=folder)
    c.truth = {"threshold": thr, "early": early, "late": late,
               "tested": {x["id"]: x["role"] for x in invs if x["tested"]}}
    return db


# ============================================================== 家族与入口
FAMILIES = {
    "feed-categorize": {"make": make_feed_categorize, "subdomain": "categorization",
                        "g": "G finance rank 1: transaction categorization and bookkeeping (Intuit QuickBooks agents)",
                        "built": "categorize a month of bank-feed lines per the company's written bank-feed rules "
                                 "(vendor table, capitalization limit, review routing) and send the rest to review"},
    "feed-match": {"make": make_feed_match, "subdomain": "categorization",
                   "g": "G finance rank 1: bank reconciliation and matching (Intuit QuickBooks agents, Rillet)",
                   "built": "match a month of receipts and payments to open invoices and bills per the written "
                            "matching rules, including part payments and a card-processor payout net of fees"},
    "sales-vat": {"make": make_sales_vat, "subdomain": "tax",
                  "g": "G finance rank 5: tax preparation (Basis, Intuit tax agent)",
                  "built": "post a month's draft sales invoices with the tax codes the company's tax guide gives "
                           "(official rate table, zero-rated exports, held drafts)"},
    "purchase-vat": {"make": make_purchase_vat, "subdomain": "tax",
                     "g": "G finance rank 5 (tax preparation) with rank 2 (supplier bills, Ramp)",
                     "built": "enter supplier bills from documents with accounts and tax codes per the tax guide "
                              "(blocked input tax, invalid tax invoices, reverse charge on foreign services)"},
    "vat-return": {"make": make_vat_return, "subdomain": "tax",
                   "g": "G finance rank 5: tax preparation and filing (Basis, Intuit tax agent)",
                   "built": "correct miscoded bills, prepare the quarter's five return figures from the taxed "
                            "transactions, file the return and post the settlement journal"},
    "budget-variance": {"make": make_budget_variance, "subdomain": "budgeting",
                        "g": "G finance rank 6: management reporting and FP&A (Intuit finance agent, Workday Adaptive)",
                        "built": "load a closed month's actuals into the budget system per the budget policy's line "
                                 "mapping and flag variances over the written thresholds"},
    "reforecast": {"make": make_reforecast, "subdomain": "budgeting",
                   "g": "G finance rank 6: FP&A planning (Workday Adaptive)",
                   "built": "prepare a quarterly reforecast by the written methods (budget, three-month run-rate), "
                            "apply the planning notes, round, and publish"},
    "mus-selection": {"make": make_mus_selection, "subdomain": "audit-sampling",
                      "g": "G finance rank 4: audit testing and working papers (DataSnipper, Basis)",
                      "built": "select a monetary-unit sample per a written audit sampling plan (key items, interval "
                               "from the AICPA confidence factors, systematic selection from a stated random start) "
                               "and record it in the working paper"},
    "detail-testing": {"make": make_detail_testing, "subdomain": "audit-sampling",
                       "g": "G finance rank 4: tests of details and working papers (DataSnipper, Basis)",
                       "built": "test confirmation replies and delivery evidence against the plan, record results and "
                                "exceptions, evaluate the MUS sample (projected misstatement, upper limit) and post "
                                "the known misstatement"},
    "cutoff-test": {"make": make_cutoff_test, "subdomain": "audit-sampling",
                    "g": "G finance rank 4: revenue cut-off testing (DataSnipper)",
                    "built": "test year-end revenue cut-off against shipping documents and Incoterms, record each "
                             "tested invoice and post the reversing cut-off adjustment"},
}
MAX_ATTEMPTS = 60


def generate(params):
    family, seed = params["family"], int(params["seed"])
    if params.get("generator", GEN_VERSION) != GEN_VERSION:
        raise ValueError(f"generator {params.get('generator')} != {GEN_VERSION}")
    reasons = {}
    for attempt in range(MAX_ATTEMPTS):
        c = Ctx(family, seed, attempt)
        try:
            db = FAMILIES[family]["make"](c)
            verify(db, c.oracle)
        except Skip as exc:
            reasons[str(exc)] = reasons.get(str(exc), 0) + 1
            continue
        return {"db": db, "files": c.files, "request": c.request, "oracle": c.oracle, "truth": c.truth,
                "confirmation": c.confirm, "attempt": attempt, "skipped": reasons, "language": c.lang,
                "jurisdiction": c.jid}
    raise Skip(f"no clean instance in {MAX_ATTEMPTS} attempts: {reasons}")


def verify(db, oracle):
    """金标准在系统上空跑一遍：被系统拒绝就是生成器与系统对不上；每一步写都要改动投影。"""
    work = copy.deepcopy(db)
    sy = S.systems(work)
    before = S.project(work)
    for step in oracle:
        try:
            getattr(sy[step["endpoint"]], step["tool"])(**json.loads(json.dumps(step["args"])))
        except ValueError as exc:
            raise AssertionError(f"oracle step {step['tool']} rejected: {exc}") from None
        now = S.project(work)
        if now == before:
            raise Skip(f"no-op-step-{step['tool']}")
        before = now
