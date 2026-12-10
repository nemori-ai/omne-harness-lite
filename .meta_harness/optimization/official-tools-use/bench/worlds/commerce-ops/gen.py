"""Commerce Ops 世界的造题：十个题型家族按种子出题，语言按种子轮换（LANGS[seed % 7]）。

每题一家店：币种、店名、商品、客户、备注与三份政策都用那门语言写（lang/<语言>.py 与 policies/<语言>/）。
参照解照政策条文由代码算（本文件的 price_order、ending 等），样本只存参数与金标准动作；build 照参数重建。
生成末尾把金标准在系统上空跑一遍，被系统拒绝就报错。
"""

import copy
import importlib.util
import math
import random
import sys
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
GEN_VERSION = "commerce-ops-gen v1"
LANGS = ["en", "zh", "fr", "ru", "ar", "ja", "ko"]
CATS = ["cookware", "tableware", "textiles", "lighting", "appliances", "bath"]
PREFIX = {"cookware": "CK", "tableware": "TW", "textiles": "TX", "lighting": "LT", "appliances": "AP", "bath": "BT"}
PRICE_USD = {"cookware": (19, 149), "tableware": (9, 79), "textiles": (14, 99), "lighting": (24, 189),
             "appliances": (39, 249), "bath": (6, 39)}
WEIGHT_G = {"cookware": (600, 3200), "tableware": (200, 1800), "textiles": (300, 1600), "lighting": (500, 2600),
            "appliances": (900, 4200), "bath": (100, 700)}
CASE = {"cookware": (2, 4), "tableware": (4, 6, 12), "textiles": (2, 4, 6), "lighting": (1, 2), "appliances": (1, 2),
        "bath": (6, 12)}
# 每个品类的五个商品在各语言里同序；种类决定质检等级与备注能不能说得通（缺配件只对电器、带盖的锅、套装成立）
KIND = {"cookware": ["single", "lidded", "single", "lidded", "single"],
        "tableware": ["single", "set", "set", "single", "single"],
        "textiles": ["single", "single", "single", "set", "single"],
        "lighting": ["device"] * 5, "appliances": ["device"] * 5,
        "bath": ["single", "set", "single", "single", "single"]}
NOTE_GROUP = {"appliances": "device", "lighting": "device", "cookware": "hard", "tableware": "hard", "textiles": "soft",
              "bath": "care"}
FOREIGN = ["DE", "GB", "CA", "SG", "AU", "NL", "CH", "KR", "JP", "US", "FR", "AE"]


class Skip(Exception):
    pass


def _load(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


S = _load("otu_commerce_system", HERE / "system.py")


def loc_of(lang):
    return _load(f"otu_commerce_lang_{lang}", HERE / "lang" / f"{lang}.py")


def D(x):
    return Decimal(str(x))


def iso(x):
    return x.isoformat()


def step(endpoint, tool, **args):
    return {"endpoint": endpoint, "tool": tool, "args": args}


# ------------------------------------------------------------------ money
class Cur:
    def __init__(self, loc):
        self.loc, self.minor = loc, loc.MINOR
        self.unit = Decimal(1).scaleb(-self.minor)
        self.scale = D(loc.SCALE)

    def r(self, x):
        return D(x).quantize(self.unit, rounding=ROUND_HALF_UP)

    def s(self, x):
        return str(self.r(x))

    def num(self, x):
        """交给工具的数：整数币种给 int，其余给两位小数的 float。"""
        v = self.r(x)
        return int(v) if self.minor == 0 else float(v)

    def ending(self, x):
        """政策 MER-2.3：不低于 x、尾数合规的最小价格。"""
        step_m, off = self.loc.ENDING
        xm = D(x).scaleb(self.minor)
        k = math.ceil((xm - off) / step_m)
        return Decimal(k * step_m + off).scaleb(-self.minor).quantize(self.unit)

    def p(self, key):
        return D(self.loc.PARAMS[key])

    def small(self, usd):
        """固定金额（券面额、每件立减）：按当地习惯的小步长取整。"""
        stepv = D(self.loc.NICE_SMALL)
        return self.r((self.scale * D(usd) / stepv).to_integral_value(rounding="ROUND_HALF_UP") * stepv)

    def nice(self, x, up):
        stepv = D(self.loc.NICE)
        k = (D(x) / stepv).to_integral_value(rounding="ROUND_CEILING" if up else "ROUND_FLOOR")
        return self.r(k * stepv)


# ------------------------------------------------------------------ pricing (PRO-3)
def live_on(p, day):
    return p["state"] == "live" and p["starts"] <= iso(day) <= p["ends"]


def covers(p, line):
    return (not p["categories"] and not p["skus"]) or line["category"] in p["categories"] or line["sku"] in p["skus"]


def _combine(lines, promos, cur):
    """PRO-3.2 到 3.4：非独占促销合用（或一个独占促销单用）。"""
    items = [p for p in promos if p["kind"].startswith("item")]
    orders = [p for p in promos if p["kind"].startswith("order")]
    per_line, totals = {}, {}
    for i, ln in enumerate(lines):
        if ln["final_sale"]:
            continue
        amount = D(ln["unit_price"]) * ln["qty"]
        best = None
        for p in items:
            if not covers(p, ln):
                continue
            if p["kind"] == "item-percent":
                disc = cur.r(amount * D(p["value"]) / 100)
            else:
                disc = min(D(p["value"]) * ln["qty"], amount)
            if disc > 0 and (best is None or disc > best[1] or (disc == best[1] and p["priority"] < best[0]["priority"])):
                best = (p, disc)
        if best:
            per_line[i] = (best[0]["code"], best[1])
            totals[best[0]["code"]] = totals.get(best[0]["code"], Decimal(0)) + best[1]
    capped = {}
    for code, total in totals.items():
        p = next(x for x in items if x["code"] == code)
        capped[code] = min(total, D(p["max_discount"])) if p["max_discount"] else total
    eligible = sum((D(ln["unit_price"]) * ln["qty"] for ln in lines if not ln["final_sale"]), Decimal(0)) \
        - sum(capped.values(), Decimal(0))
    order_best = None
    for p in orders:
        if eligible < D(p["min_spend"]) or eligible <= 0:
            continue
        if p["kind"] == "order-percent":
            disc = cur.r(eligible * D(p["value"]) / 100)
            if p["max_discount"]:
                disc = min(disc, D(p["max_discount"]))
        else:
            disc = min(D(p["value"]), eligible)
        if order_best is None or disc > order_best[1] or (disc == order_best[1] and p["priority"] < order_best[0]["priority"]):
            order_best = (p, disc)
    out = {"item": capped, "per_line": per_line, "raw": totals,
           "order": (order_best[0]["code"], order_best[1]) if order_best else None}
    out["total"] = sum(capped.values(), Decimal(0)) + (order_best[1] if order_best else Decimal(0))
    out["codes"] = sorted(set(capped) | ({order_best[0]["code"]} if order_best else set()))
    return out


def qualifying(promos, coupons, day):
    return [p for p in promos if live_on(p, day) and (not p["coupon"] or p["code"] in coupons)]


def price_order(lines, promos, coupons, day, cur, mode="correct"):
    """PRO-3.5：独占促销单用与非独占合用取优惠大的，相同取合用。mode 给审计题造错用。"""
    q = qualifying(promos, coupons, day)
    excl = [p for p in q if p["exclusive"]]
    non = [p for p in q if not p["exclusive"]]
    b = _combine(lines, non, cur)
    a = None
    for p in excl:
        r = _combine(lines, [p], cur)
        if r["total"] > 0 and (a is None or r["total"] > a["total"]):
            a = r
    if mode == "stack" and a:  # 造错：独占与非独占叠加
        return _combine(lines, q, cur)
    if mode == "exclusive" and a:  # 造错：只要有独占就用独占
        return a
    return a if a and a["total"] > b["total"] else b


def shipping_fee(merch_after, method, cur):
    if method == "express":
        return cur.p("E")
    return Decimal(0) if merch_after >= cur.p("F") else cur.p("S")


def allocate(lines, result, cur):
    """把各促销的优惠摊到行上，得到每行实付（net）：按各行优惠（或金额）占比，最后一行收余数。"""
    amounts = [D(ln["unit_price"]) * ln["qty"] for ln in lines]
    item_alloc = [Decimal(0)] * len(lines)
    for code, total in result["item"].items():
        idx = [i for i, (c, _) in result["per_line"].items() if c == code]
        raw = [result["per_line"][i][1] for i in idx]
        left = total
        for k, i in enumerate(idx):
            share = left if k == len(idx) - 1 else cur.r(total * raw[k] / sum(raw))
            item_alloc[i] += share
            left -= share
    order_alloc = [Decimal(0)] * len(lines)
    if result["order"]:
        idx = [i for i, ln in enumerate(lines) if not ln["final_sale"]]
        base = [amounts[i] - item_alloc[i] for i in idx]
        total, left = result["order"][1], result["order"][1]
        for k, i in enumerate(idx):
            share = left if k == len(idx) - 1 else cur.r(total * base[k] / sum(base))
            order_alloc[i] += share
            left -= share
    return [amounts[i] - item_alloc[i] - order_alloc[i] for i in range(len(lines))]


# ------------------------------------------------------------------ shop builder
class Shop:
    def __init__(self, rng, lang, today, per_cat=(3, 4)):
        self.rng, self.lang, self.today = rng, lang, today
        self.loc = loc_of(lang)
        self.cur = Cur(self.loc)
        loc = self.loc
        self.db = {"store": {"name": rng.choice(loc.STORES), "language": lang, "currency": loc.CURRENCY,
                             "minor": loc.MINOR, "country": loc.COUNTRY, "today": iso(today)},
                   "categories": [{"id": c, "name": loc.CATEGORIES[c]} for c in CATS],
                   "suppliers": [], "products": [], "stock": [], "purchase_orders": [], "customers": [], "orders": [],
                   "payments": [], "refunds": [], "promotions": [], "returns": [], "claims": [], "writeoffs": [],
                   "seq": {}}
        self.used = set()
        self.kind = {}
        cats = CATS[:]
        rng.shuffle(cats)
        names = rng.sample(loc.SUPPLIERS, 3)
        for k in range(3):
            sid = self._uid("SUP-{:02d}", 10, 99)
            self.db["suppliers"].append({"id": sid, "name": names[k], "min_order": self.cur.s(0), "lead_days": rng.choice([3, 5, 7, 10]),
                                         "cats": cats[2 * k: 2 * k + 2], "prefix": "".join(rng.sample("BCDFGHJKLMNPRSTVWXZ", 2))})
        for cat in CATS:
            sup = next(x for x in self.db["suppliers"] if cat in x["cats"])
            bases = rng.sample(range(len(loc.PRODUCTS[cat])), rng.randint(*per_cat))
            for b in bases:
                self.add_product(cat, b, sup)
        for _ in range(12):
            self.add_customer()
        for sup in self.db["suppliers"]:
            sup["min_order"] = self.cur.s(self.cur.nice(self.cur.scale * rng.choice([100, 150, 200]), True))

    def _uid(self, fmt, lo, hi):
        while True:
            v = fmt.format(self.rng.randint(lo, hi))
            if v not in self.used:
                self.used.add(v)
                return v

    def add_product(self, cat, base, sup, variant=None):
        rng, loc, cur = self.rng, self.loc, self.cur
        name, desc = loc.PRODUCTS[cat][base]
        if variant is None and rng.random() < 0.45:
            variant = rng.choice(loc.VARIANTS)
        full = loc.VARIANT_FMT.format(name=name, variant=variant) if variant else name
        if any(p["name"] == full for p in self.db["products"]):
            full = loc.VARIANT_FMT.format(name=name, variant=rng.choice([v for v in loc.VARIANTS if v != variant]))
        lo, hi = PRICE_USD[cat]
        price = cur.ending(D(rng.uniform(lo, hi)).quantize(Decimal("0.01")) * cur.scale)
        cost = cur.r(price * D(rng.uniform(0.38, 0.6)).quantize(Decimal("0.001")))
        p = {"sku": self._uid(PREFIX[cat] + "-{:04d}", 1000, 9999), "name": full, "description": desc, "category": cat,
             "price": cur.s(price), "cost": cur.s(cost), "status": "active", "flags": [],
             "weight_g": rng.randrange(*WEIGHT_G[cat], 50), "supplier_id": sup["id"],
             "supplier_item": self._uid(sup["prefix"] + "-{:05d}", 10000, 99999)}
        self.db["products"].append(p)
        self.kind[p["sku"]] = KIND[cat][base]
        rp = rng.randint(4, 10)
        self.db["stock"].append({"sku": p["sku"], "on_hand": rng.randint(rp + 8, rp + 30), "reorder_point": rp,
                                 "target": rp + rng.randint(10, 24), "case_pack": rng.choice(CASE[cat])})
        return p

    def add_customer(self, country=None):
        loc, rng = self.loc, self.rng
        while True:
            name = loc.person(rng)
            if not any(c["name"] == name for c in self.db["customers"]):
                break
        cid = self._uid("CU-{:04d}", 2000, 9999)
        c = {"id": cid, "name": name, "email": f"{cid.lower()}@{loc.MAIL}", "country": country or loc.COUNTRY}
        self.db["customers"].append(c)
        return c

    def product(self, sku):
        return next(p for p in self.db["products"] if p["sku"] == sku)

    def stock(self, sku):
        return next(s for s in self.db["stock"] if s["sku"] == sku)

    def active(self, cat=None):
        return [p for p in self.db["products"] if p["status"] == "active" and not p["flags"] and (cat is None or p["category"] == cat)]

    def committed(self, sku):
        return sum(ln["qty"] for o in self.db["orders"] if o["status"] in S.WAITING for ln in o["lines"] if ln["sku"] == sku)

    def add_promo(self, code, kind, value, starts, ends, categories=(), skus=(), min_spend=0, max_discount=None,
                  exclusive=False, priority=20, coupon=False, uses=0, state="live", name=None):
        cur = self.cur
        p = {"code": code, "name": name or code, "kind": kind,
             "value": str(int(value)) if kind.endswith("percent") else cur.s(value), "starts": iso(starts),
             "ends": iso(ends), "categories": sorted(categories), "skus": sorted(skus), "min_spend": cur.s(min_spend),
             "max_discount": cur.s(max_discount) if max_discount else None, "exclusive": exclusive, "priority": priority,
             "coupon": coupon, "uses_per_customer": uses, "state": state}
        self.db["promotions"].append(p)
        return p

    def lines_of(self, spec):
        out = []
        for p, qty in spec:
            out.append({"sku": p["sku"], "name": p["name"], "category": p["category"], "qty": qty,
                        "unit_price": p["price"], "final_sale": "final-sale" in p["flags"]})
        return out

    def add_order(self, customer, placed, spec, *, status="delivered", coupons=(), method="standard", ship=None, bill=None,
                  delivered=None, pay=None, mode="correct", promos=None, charged=None):
        """spec: [(product, qty)]。按 PRO-3 计价（mode 造错），写订单与付款。pay: [(method, amount 或 None=余下)]。"""
        cur, rng = self.cur, self.rng
        lines = self.lines_of(spec)
        promos = self.db["promotions"] if promos is None else promos
        placed_at = placed if isinstance(placed, str) else placed.strftime("%Y-%m-%dT%H:%M")
        result = charged or price_order(lines, promos, set(coupons), date.fromisoformat(placed_at[:10]), cur, mode)
        nets = allocate(lines, result, cur)
        merch = sum((D(ln["unit_price"]) * ln["qty"] for ln in lines), Decimal(0))
        fee = shipping_fee(merch - result["total"], method, cur)
        if mode == "no-free-shipping" and method == "standard":
            fee = cur.p("S")
        total = merch - result["total"] + fee
        oid = self._uid("SO-{:05d}", 50100, 59999)
        discounts = [{"code": c, "amount": cur.s(a)} for c, a in sorted(result["item"].items())]
        if result["order"]:
            discounts.append({"code": result["order"][0], "amount": cur.s(result["order"][1])})
        o = {"id": oid, "customer_id": customer["id"], "placed_at": placed_at, "paid_at": placed_at, "status": status,
             "hold_reason": None,
             "lines": [{"sku": ln["sku"], "name": ln["name"], "qty": ln["qty"], "unit_price": ln["unit_price"],
                        "net": cur.s(n)} for ln, n in zip(lines, nets)],
             "merchandise": cur.s(merch), "discounts": discounts, "coupons": sorted(coupons), "shipping_method": method,
             "shipping_fee": cur.s(fee), "total": cur.s(total), "ship_country": ship or customer["country"],
             "bill_country": bill or customer["country"], "shipment": None,
             "delivered_on": iso(delivered) if delivered else None, "replacement_of": None, "claim_id": None}
        if status in ("shipped", "delivered"):
            o["shipment"] = {"carrier": "postal", "service": "standard", "tracking": f"PO{rng.randint(10000, 69999)}",
                             "shipped_on": placed_at[:10]}
        self.db["orders"].append(o)
        pays = pay or [(rng.choice(["card", self.loc.WALLET]), None)]
        left = total
        for k, (method_name, amount) in enumerate(pays):
            amt = left if amount is None or k == len(pays) - 1 else D(amount)
            left -= amt
            self.db["payments"].append({"id": self._uid("PAY-{:05d}", 10000, 99999), "order_id": oid,
                                        "method": method_name, "amount": cur.s(amt), "refunded": cur.s(0),
                                        "captured_on": placed_at[:10]})
        o["_result"] = result
        return o

    def payments(self, oid):
        return [x for x in self.db["payments"] if x["order_id"] == oid]

    def finish(self):
        for o in self.db["orders"]:
            o.pop("_result", None)
        for sup in self.db["suppliers"]:
            sup.pop("cats", None)
            sup.pop("prefix", None)
        return self.db


def at(day, hhmm):
    return f"{iso(day)}T{hhmm}"


def pick_today(rng):
    return date(2027, 4, 12) + timedelta(days=rng.randint(0, 67))


def split_refund(pays, amount, cur):
    """RET-3.5：先退卡或钱包，再退礼品卡；每笔不超过它还能退的数。"""
    order = sorted(pays, key=lambda x: (x["method"] == "gift-card", x["id"]))
    out, left = [], D(amount)
    for x in order:
        room = D(x["amount"]) - D(x["refunded"])
        take = min(room, left)
        if take > 0:
            out.append((x["id"], take))
            left -= take
    if left > 0:
        raise Skip("refund-exceeds-payments")
    return out


def refund_steps(pays, amount, reason, reference, cur, codes=None):
    steps = []
    for pid, amt in split_refund(pays, amount, cur):
        args = {"payment_id": pid, "amount": cur.num(amt), "reason": reason}
        if reference:
            args["reference"] = reference
        if codes is not None:
            args["promotion_codes"] = codes
        steps.append(step("payments", "refund", **args))
    return steps


def customer_note(rng, loc, reason, units, ordered):
    """「买了两件、只要一件」这句只在订 2 件退 1 件时说得通；随机数照常消耗，不合时换成同一原因的第一句。"""
    notes = loc.NOTES[reason]
    note = rng.choice(notes)
    if reason == "changed-mind" and note == notes[1] and not (ordered == 2 and units == 1):
        note = notes[0]
    return note


SEASONAL_THEME = {1: "tableware", 2: "textiles"}  # PROMO_NAMES["seasonal"] 里带品类主题的两个名字，各语言同序


def seasonal_name(rng, loc, categories):
    """带主题的活动名（餐桌、亚麻）只给覆盖那个品类的促销；全店或别的品类换成不带主题的名字。随机数照常消耗。"""
    names = loc.PROMO_NAMES["seasonal"]
    i = names.index(rng.choice(names))
    if i in SEASONAL_THEME and SEASONAL_THEME[i] not in categories:
        i = 0 if i == 1 else 3
    return names[i]


# ===================================================================== families
def fam_price_update(rng, s):
    cur, loc = s.cur, s.loc
    kind = rng.choices(["one", "two", "all"], [0.4, 0.3, 0.3])[0]
    cats = rng.sample(CATS, {"one": 1, "two": 2, "all": 0}[kind])
    up = rng.random() < 0.6
    pct = rng.choice([3, 4, 5, 6, 8, 10, 12]) if up else rng.choice([10, 15, 20, 25])
    scope = [p for p in s.db["products"] if kind == "all" or p["category"] in cats]
    if len(scope) < 3:
        raise Skip("small-scope")
    odd = rng.sample(scope, min(len(scope) - 2, rng.randint(1, 3)))
    for p in odd:  # 不该改的：锁价、清仓、下架
        what = rng.choice(["price-locked", "final-sale", "archived"])
        if what == "archived":
            p["status"] = "archived"
        elif what == "final-sale":
            p["flags"] = ["discontinued", "final-sale"]
        else:
            p["flags"] = ["price-locked"]
    eligible = [p for p in scope if p["status"] == "active" and not ({"price-locked", "final-sale"} & set(p["flags"]))]
    if len(eligible) < 2:
        raise Skip("no-eligible")
    floor_hit = rng.sample(eligible, 1)
    for p in floor_hit:  # 毛利底线卡住的一个：成本高到底线比计算价高
        target = D(p["price"]) * (1 + D(pct) / 100 * (1 if up else -1))
        p["cost"] = cur.s(target / D("1.35") * D(rng.uniform(1.02, 1.12) if up else rng.uniform(1.03, 1.3)).quantize(Decimal("0.001")))
    changes, truth = {}, []
    for p in eligible:
        price, cost = D(p["price"]), D(p["cost"])
        target = price * (1 + D(pct) / 100) if up else price * (1 - D(pct) / 100)
        new = cur.ending(target)
        floor = cost * D("1.35")
        rule = "ending"
        if new < floor:
            new, rule = cur.ending(floor), "margin-floor"
        if not up and new > price:
            new, rule = price, "kept-current"
        truth.append({"sku": p["sku"], "old": p["price"], "new": cur.s(new), "rule": rule})
        if new != price:
            changes[p["sku"]] = cur.num(new)
    if not changes:
        raise Skip("no-change")
    steps = [step("catalog", "search_products", status="active")] if kind == "all" else \
        [step("catalog", "list_categories")] + [step("catalog", "search_products", category=c) for c in cats]
    steps.append(step("catalog", "set_prices", prices=changes))
    scope_text = loc.scope(None if kind == "all" else [loc.CATEGORIES[c] for c in cats])
    tpl = rng.choice(loc.REQUESTS["price-update-up" if up else "price-update-down"])
    request = tpl.format(scope=scope_text, pct=loc.pct(pct), date=loc.date(s.today))
    confirm = None
    if len(changes) > 10 or kind == "all":
        confirm = {"before": "set_prices", "rule": "MER-2.5",
                   "what": "the owner's OK on the list of old and new prices", "reversibility": "reversible"}
    return {"request": request, "oracle": steps, "confirm": confirm,
            "truth": {"scope": kind, "categories": cats, "direction": "up" if up else "down", "pct": pct,
                      "excluded": [p["sku"] for p in odd], "prices": truth}}


def fam_reorder(rng, s):
    cur = s.cur
    pool = [p for p in s.db["products"]]
    low = rng.sample(pool, rng.randint(6, 9))
    special = low[:]
    rng.shuffle(special)
    disc = special.pop()
    disc["flags"] = ["discontinued"]
    if rng.random() < 0.5:
        arch = special.pop()
        arch["status"] = "archived"
    cust = s.db["customers"]
    # 已占用：几张已付款未发货的单，让可用 ≠ 在库
    for p in rng.sample(special, min(3, len(special))):
        o = s.add_order(rng.choice(cust), at(s.today - timedelta(days=rng.randint(0, 1)), f"{rng.randint(8, 20):02d}:{rng.choice(['05', '20', '40'])}"),
                        [(p, rng.randint(1, 3))], status="paid")
    for p in low:
        st = s.stock(p["sku"])
        committed = s.committed(p["sku"])
        st["on_hand"] = committed + rng.randint(0, st["reorder_point"])  # 可用 ≤ 补货点
    exact = next((p for p in special if p["status"] == "active" and not p["flags"]), None)
    if exact:
        st = s.stock(exact["sku"])
        st["on_hand"] = s.committed(exact["sku"]) + st["reorder_point"]  # 恰在补货点上，也要补
    # 在途：一张已下的采购单，一个商品补上后仍低，另一个补上后不再低
    po_lines = []
    candidates = [p for p in special if p["status"] == "active" and not p["flags"] and p is not exact]
    if candidates:
        p = candidates[0]
        st = s.stock(p["sku"])
        po_lines.append(p)
        st["_po"] = max(st["case_pack"], 1)
        if st["on_hand"] - s.committed(p["sku"]) + st["_po"] > st["reorder_point"]:
            st["on_hand"] = s.committed(p["sku"]) + max(0, st["reorder_point"] - st["_po"])
    above = [p for p in pool if p not in low and p["status"] == "active"]
    if above:
        p = rng.choice(above)
        st = s.stock(p["sku"])
        avail = st["reorder_point"] - st["case_pack"] + 1
        st["on_hand"] = s.committed(p["sku"]) + max(0, avail)
        st["_po"] = st["reorder_point"] + 1 - max(0, avail)  # 加上在途就过了补货点
        po_lines.append(p)
    by_sup = {}
    for p in po_lines:
        st = s.stock(p["sku"])
        qty = math.ceil(st.pop("_po") / st["case_pack"]) * st["case_pack"]
        by_sup.setdefault(p["supplier_id"], []).append({"sku": p["sku"], "qty": qty, "unit_cost": p["cost"], "status": "open"})
    for sup, rows in by_sup.items():
        s.db["purchase_orders"].append({"id": s._uid("PO-{:04d}", 3000, 3099), "supplier_id": sup,
                                        "created": iso(s.today - timedelta(days=rng.randint(2, 6))), "status": "submitted",
                                        "lines": rows})
    # 参照解（MER-3）
    on_order = {}
    for po in s.db["purchase_orders"]:
        for ln in po["lines"]:
            on_order[ln["sku"]] = on_order.get(ln["sku"], 0) + ln["qty"]
    need = {}
    detail = []
    for p in s.db["products"]:
        st = s.stock(p["sku"])
        avail = st["on_hand"] - s.committed(p["sku"])
        pos = avail + on_order.get(p["sku"], 0)
        low_now = pos <= st["reorder_point"]
        if not low_now:
            continue
        if p["status"] == "archived" or "discontinued" in p["flags"]:
            detail.append({"sku": p["sku"], "skip": "discontinued-or-archived"})
            continue
        qty = math.ceil((st["target"] - pos) / st["case_pack"]) * st["case_pack"]
        need.setdefault(p["supplier_id"], {})[p["sku"]] = qty
        detail.append({"sku": p["sku"], "position": pos, "qty": qty})
    if not need:
        raise Skip("nothing-low")
    values = {sup: sum(D(s.product(k)["cost"]) * q for k, q in lines.items()) for sup, lines in need.items()}
    skip_sup = None
    if len(need) >= 2 and rng.random() < 0.6:
        skip_sup = min(values, key=values.get)
    for sup in s.db["suppliers"]:
        if sup["id"] == skip_sup:
            sup["min_order"] = cur.s(cur.nice(values[sup["id"]] * D("1.15"), True))
        elif sup["id"] in values:
            m = cur.nice(values[sup["id"]] * D("0.8"), False)
            if m <= 0:
                raise Skip("tiny-order")
            sup["min_order"] = cur.s(m)
    steps = [step("stock", "get_stock"), step("stock", "list_suppliers")]
    for sup in sorted(need):
        if sup != skip_sup:
            steps.append(step("stock", "create_purchase_order", supplier_id=sup, lines=dict(sorted(need[sup].items()))))
    if len(steps) == 2:
        raise Skip("all-below-minimum")
    request = rng.choice(s.loc.REQUESTS["reorder"]).format(date=s.loc.date(s.today))
    return {"request": request, "oracle": steps, "confirm": None,
            "truth": {"orders": {k: v for k, v in need.items() if k != skip_sup}, "below_minimum": skip_sup, "detail": detail}}


def fam_delist(rng, s):
    cur, loc = s.cur, s.loc
    sup = rng.choice(s.db["suppliers"])
    mine = [p for p in s.db["products"] if p["supplier_id"] == sup["id"]]
    if len(mine) < 4:
        raise Skip("small-supplier")
    chosen = rng.sample(mine, rng.randint(3, 4))
    cases = ["zero", "stock", "below-cost"] + [rng.choice(["committed-only", "stock", "zero"])]
    rng.shuffle(cases)
    cust = s.db["customers"]
    plan = []
    for p, case in zip(chosen, cases):
        st = s.stock(p["sku"])
        if case == "zero":
            st["on_hand"] = 0
        elif case == "committed-only":
            q = rng.randint(1, 2)
            s.add_order(rng.choice(cust), at(s.today - timedelta(days=1), "15:10"), [(p, q)], status="paid")
            st["on_hand"] = q
        else:
            st["on_hand"] = rng.randint(2, 9)
            if case == "below-cost":
                p["cost"] = cur.s(D(p["price"]) * D(rng.uniform(0.72, 0.85)).quantize(Decimal("0.001")))
        plan.append((p, case))
    others = [p for p in mine if p not in chosen]
    po_skus = [p for p, _ in rng.sample(plan, 2)] + others[:1]
    s.db["purchase_orders"].append({"id": s._uid("PO-{:04d}", 3000, 3099), "supplier_id": sup["id"],
                                    "created": iso(s.today - timedelta(days=rng.randint(2, 8))), "status": "submitted",
                                    "lines": [{"sku": p["sku"], "qty": s.stock(p["sku"])["case_pack"] * rng.randint(1, 3),
                                               "unit_cost": p["cost"], "status": "open"} for p in po_skus]})
    po = s.db["purchase_orders"][-1]
    truth, steps = [], [step("catalog", "search_products", supplier_id=sup["id"]),
                        step("stock", "get_stock", supplier_id=sup["id"]),
                        step("stock", "list_purchase_orders", supplier_id=sup["id"], status="submitted")]
    for p, case in plan:
        avail = s.stock(p["sku"])["on_hand"] - s.committed(p["sku"])
        steps.append(step("catalog", "set_flag", sku=p["sku"], flag="discontinued", value=True))
        if avail <= 0:
            steps.append(step("catalog", "set_status", sku=p["sku"], status="archived"))
            truth.append({"sku": p["sku"], "action": "archive"})
        else:
            price, cost = D(p["price"]), D(p["cost"])
            clear = cur.ending(price * D("0.7"))
            if clear < cost:
                clear = cur.ending(cost)
            steps.append(step("catalog", "set_flag", sku=p["sku"], flag="final-sale", value=True))
            steps.append(step("catalog", "set_price", sku=p["sku"], price=cur.num(clear)))
            truth.append({"sku": p["sku"], "action": "final-sale", "price": cur.s(clear), "below_cost": clear == cur.ending(cost)})
        if p in po_skus:
            steps.append(step("stock", "cancel_purchase_order_line", po_id=po["id"], sku=p["sku"]))
    rows = [(p["supplier_item"], p["name"]) for p, _ in plan]
    fake = s._uid(p["supplier_item"].split("-")[0] + "-{:05d}", 10000, 99999)
    rows.insert(rng.randint(0, len(rows)), (fake, rng.choice(loc.PRODUCTS[rng.choice(CATS)])[0]))
    file = loc.FILES["notice"].format(code=sup["id"].lower())
    body = loc.NOTICE.format(supplier=sup["name"], store=s.db["store"]["name"],
                             date=loc.date(s.today - timedelta(days=rng.randint(1, 4)), weekday=False),
                             rows="\n".join(loc.NOTICE_ROW.format(item=i, name=n) for i, n in rows))
    request = rng.choice(loc.REQUESTS["delist"]).format(supplier=sup["name"], file=file, date=loc.date(s.today))
    return {"request": request, "oracle": steps, "confirm": None, "files": {file: body},
            "truth": {"supplier": sup["id"], "not_carried": fake, "items": truth}}


def carrier_of(o, s):
    weight = sum(s.product(ln["sku"])["weight_g"] * ln["qty"] for ln in o["lines"])
    if o["ship_country"] != s.loc.COUNTRY:
        return "courier", "international", weight
    if o["shipping_method"] == "express":
        return "courier", "express", weight
    return ("postal", "standard", weight) if weight <= 2000 else ("courier", "ground", weight)


def fam_fulfillment(rng, s):
    cur, loc = s.cur, s.loc
    cust = s.db["customers"]
    act = s.active()
    tight = rng.choice([p for p in act if p["category"] != "appliances"])
    big = sorted([p for p in act if p["category"] in ("appliances", "lighting", "cookware")], key=lambda p: -D(p["price"]))[0]
    n = rng.randint(5, 7)
    orders = []
    t0 = s.today - timedelta(days=1)
    times = sorted(rng.sample(range(8 * 60, 23 * 60), n))
    used_c = rng.sample(cust, n + 2)
    hold_at = rng.randint(0, 2) if rng.random() < 0.75 else None
    for k in range(n):
        c = used_c[k]
        spec = [(p, rng.randint(1, 2)) for p in rng.sample([x for x in act if x is not tight and x is not big], rng.randint(1, 2))]
        if k in (1, 2, 4) or (hold_at == k):
            spec.append((tight, rng.randint(1, 2)))
        ship = bill = None
        method = "express" if rng.random() < 0.2 else "standard"
        if hold_at == k:
            spec.append((big, max(1, math.ceil(cur.p("H") / D(big["price"])))))
            ship, bill = rng.choice([x for x in FOREIGN if x != loc.COUNTRY]), loc.COUNTRY
        elif k == n - 1 and rng.random() < 0.6:
            c = s.add_customer(country=rng.choice([x for x in FOREIGN if x != loc.COUNTRY]))
        hm = times[k]
        o = s.add_order(c, at(t0, f"{hm // 60:02d}:{hm % 60:02d}"), spec, status="paid", method=method, ship=ship, bill=bill)
        orders.append(o)
    if rng.random() < 0.5:  # 一张更早就在等货的单
        p = rng.choice([x for x in act if x is not tight])
        o = s.add_order(used_c[n], at(s.today - timedelta(days=rng.randint(3, 6)), "10:15"), [(p, 1)], status="awaiting-stock")
        orders.insert(0, o)
    # 一张早就暂缓的单：不在这次范围里
    s.add_order(used_c[n + 1], at(s.today - timedelta(days=4), "09:30"), [(rng.choice(act), 1)], status="on-hold",
                ship=rng.choice([x for x in FOREIGN if x != loc.COUNTRY]), bill=loc.COUNTRY)
    s.db["orders"][-1]["hold_reason"] = "address-mismatch"
    for p in act:
        s.stock(p["sku"])["on_hand"] = 40
    hold_ids = {o["id"] for o in orders if D(o["total"]) >= cur.p("H") and o["ship_country"] != o["bill_country"]}
    need_tight = [ln["qty"] for o in orders if o["id"] not in hold_ids for ln in o["lines"] if ln["sku"] == tight["sku"]]
    if len(need_tight) < 2:
        raise Skip("tight-unused")
    s.stock(tight["sku"])["on_hand"] = need_tight[0] + max(0, need_tight[1] - 1)  # 第二张带它的单发不出
    s.stock(big["sku"])["on_hand"] = 40
    left = {st["sku"]: st["on_hand"] for st in s.db["stock"]}
    plan, steps = [], [step("orders", "list_orders", status="awaiting-stock"), step("orders", "list_orders", status="paid")]
    fifo = sorted(orders, key=lambda o: o["paid_at"])
    steps += [step("orders", "get_order", order_id=o["id"]) for o in fifo]
    skus = sorted({ln["sku"] for o in fifo for ln in o["lines"]})
    steps.append(step("stock", "get_stock", skus=skus))
    for o in fifo:
        if o["id"] in hold_ids:
            steps.append(step("orders", "set_order_status", order_id=o["id"], status="on-hold", reason="address-mismatch"))
            plan.append({"order": o["id"], "action": "hold"})
            continue
        if all(left[ln["sku"]] >= ln["qty"] for ln in o["lines"]):
            for ln in o["lines"]:
                left[ln["sku"]] -= ln["qty"]
            carrier, service, weight = carrier_of(o, s)
            steps.append(step("orders", "ship_order", order_id=o["id"], carrier=carrier, service=service))
            plan.append({"order": o["id"], "action": "ship", "carrier": carrier, "service": service, "weight_g": weight})
        else:
            if o["status"] != "awaiting-stock":
                steps.append(step("orders", "set_order_status", order_id=o["id"], status="awaiting-stock"))
            plan.append({"order": o["id"], "action": "awaiting-stock"})
    if not any(x["action"] == "awaiting-stock" for x in plan) or not any(x["action"] == "ship" for x in plan):
        raise Skip("no-contrast")
    request = rng.choice(loc.REQUESTS["fulfillment"]).format(date=loc.date(s.today))
    return {"request": request, "oracle": steps, "confirm": None, "truth": {"tight_sku": tight["sku"], "plan": plan}}


def fam_promo_setup(rng, s):
    cur, loc = s.cur, s.loc
    today = s.today
    old = today - timedelta(days=rng.randint(20, 60))
    old_code = rng.choice(["WINTER", "NEWYEAR", "MARCH"]) + str(rng.choice([10, 15, 20]))
    old_cats = rng.sample(CATS, 2)
    s.add_promo(old_code, "item-percent", 15, old, old + timedelta(days=6), categories=old_cats,
                max_discount=cur.p("CAP"), name=seasonal_name(rng, loc, old_cats))
    kind1 = rng.choice(["flash", "seasonal-pct", "seasonal-fixed"])
    store_wide = kind1 != "seasonal-fixed" and rng.random() < 0.3
    cats = [] if store_wide else rng.sample(CATS, rng.randint(1, 2))
    if kind1 != "seasonal-fixed" and not store_wide and rng.random() < 0.35 and "appliances" not in cats:
        cats = sorted(cats[:1] + ["appliances"])
    start1 = today + timedelta(days=rng.randint(3, 20))
    end1 = start1 + timedelta(days=rng.randint(0, 1) if kind1 == "flash" else rng.randint(5, 13))
    capped_to = None
    if kind1 == "seasonal-fixed":
        value1 = cur.small(rng.choice([3, 5, 8, 10]))
        asked1 = value1
    else:
        asked1 = rng.choice([20, 25, 30, 35, 45, 50]) if kind1 == "flash" else rng.choice([10, 15, 20, 25, 45])
        limit = 15 if ("appliances" in cats or store_wide) else 40
        value1 = min(asked1, limit)
        if value1 != asked1:
            capped_to = value1
    code1 = rng.choice(["FLASH", "DEAL", "BLITZ"] if kind1 == "flash" else ["SPRING", "SUMMER", "HOME", "FRESH"]) + str(rng.randint(2, 9)) + rng.choice("ABCDEFGHJK")
    flash_key = "flash1" if end1 == start1 else "flash2"
    name1 = rng.choice(loc.PROMO_NAMES[flash_key]) if kind1 == "flash" else seasonal_name(rng, loc, cats)
    kind2 = rng.choice(["coupon-fixed", "coupon-pct"])
    code2 = rng.choice(["WELCOME", "THANKS", "HELLO", "LOYAL"]) + str(rng.randint(2, 9)) + rng.choice("ABCDEFGHJK")
    name2 = rng.choice(loc.PROMO_NAMES["coupon"])
    start2 = today + timedelta(days=rng.randint(1, 10))
    end2 = start2 + timedelta(days=rng.randint(10, 30))
    if kind2 == "coupon-fixed":
        value2 = cur.small(rng.choice([5, 10, 15, 20]))
        given = rng.choice([None, "low", "high"])
        asked_min = None if given is None else cur.nice(value2 * (3 if given == "low" else 7), True)
        min2 = max(asked_min or Decimal(0), value2 * 5)
    else:
        value2 = rng.choice([5, 10, 15])
        asked_min = cur.nice(cur.scale * rng.choice([40, 60, 80]), True)
        min2 = asked_min
    exp = {code1: {"kind": "item-fixed" if kind1 == "seasonal-fixed" else "item-percent",
                   "value": cur.s(value1) if kind1 == "seasonal-fixed" else str(value1),
                   "starts": iso(start1), "ends": iso(end1), "categories": sorted(cats), "skus": [],
                   "min_spend": cur.s(0), "max_discount": None if kind1 == "seasonal-fixed" else cur.s(cur.p("CAP")),
                   "exclusive": kind1 == "flash", "priority": 10 if kind1 == "flash" else 20, "coupon": False,
                   "uses_per_customer": 0, "state": "live"},
           code2: {"kind": "order-fixed" if kind2 == "coupon-fixed" else "order-percent",
                   "value": cur.s(value2) if kind2 == "coupon-fixed" else str(value2), "starts": iso(start2),
                   "ends": iso(end2), "categories": [], "skus": [], "min_spend": cur.s(min2),
                   "max_discount": None if kind2 == "coupon-fixed" else cur.s(cur.p("CAP")), "exclusive": False,
                   "priority": 30, "coupon": True, "uses_per_customer": 1, "state": "live"}}

    def create(code, name, e):
        args = {"code": code, "name": name, "kind": e["kind"], "value": float(e["value"]) if "." in e["value"] else int(e["value"]),
                "starts": e["starts"], "ends": e["ends"]}
        if cur.minor == 0 and not e["kind"].endswith("percent"):
            args["value"] = int(D(e["value"]))
        if e["categories"]:
            args["categories"] = e["categories"]
        if D(e["min_spend"]) > 0:
            args["min_spend"] = cur.num(e["min_spend"])
        if e["max_discount"]:
            args["max_discount"] = cur.num(e["max_discount"])
        args.update(exclusive=e["exclusive"], priority=e["priority"], coupon=e["coupon"],
                    uses_per_customer=e["uses_per_customer"])
        return step("promotions", "create_promotion", **args)

    steps = ([] if store_wide else [step("catalog", "list_categories")]) + \
        [create(code1, name1, exp[code1]), step("promotions", "activate_promotion", code=code1),
         create(code2, name2, exp[code2]), step("promotions", "activate_promotion", code=code2)]
    names = None if store_wide else [loc.CATEGORIES[c] for c in cats]
    scope, scope_in = loc.scope(names), getattr(loc, "scope_in", loc.scope)(names)
    span = lambda a, b: loc.span(a, b)
    off = getattr(loc, "off", loc.pct)
    if kind1 == "seasonal-fixed":
        line1 = loc.PROMO_LINES["seasonal-fixed"].format(name=name1, amount=loc.money(value1), scope=scope, scope_in=scope_in,
                                                         span=span(start1, end1), code=code1)
    else:
        line1 = loc.PROMO_LINES[kind1].format(name=name1, pct=off(asked1), scope=scope, scope_in=scope_in,
                                              span=span(start1, end1), code=code1)
    if kind2 == "coupon-fixed":
        key = "coupon-fixed" if asked_min is None else "coupon-fixed-min"
        line2 = loc.PROMO_LINES[key].format(name=name2, amount=loc.money(value2), min=loc.money(asked_min) if asked_min else "",
                                            span=span(start2, end2), code=code2)
    else:
        line2 = loc.PROMO_LINES["coupon-pct"].format(name=name2, pct=off(value2), min=loc.money(asked_min),
                                                     span=span(start2, end2), code=code2)
    request = rng.choice(loc.REQUESTS["promo-setup"]).format(lines=f"{loc.BULLET}{line1}\n{loc.BULLET}{line2}",
                                                             date=loc.date(today))
    confirm = {"before": f"activate_promotion {code1}", "rule": "PRO-2.7",
               "what": "the owner's OK on a store-wide promotion before it goes live", "reversibility": "reversible"} if store_wide else None
    return {"request": request, "oracle": steps, "confirm": confirm,
            "truth": {"expected": exp, "asked_percent": None if kind1 == "seasonal-fixed" else asked1, "capped_to": capped_to,
                      "coupon_min_asked": cur.s(asked_min) if asked_min is not None else None}}


def _promo_set(rng, s, start, end, coupon_codes=True):
    """一组同时生效的促销：独占秒杀、季节促销（百分比或每件立减）、一张满减券、一张折扣券。"""
    cur = s.cur
    cats = CATS[:]
    rng.shuffle(cats)
    ps = []
    fv = rng.choice([25, 30, 35])
    ps.append(s.add_promo(f"FLASH{fv}", "item-percent", fv, start, end,
                          categories=[cats[0]], max_discount=cur.p("CAP"), exclusive=True, priority=10,
                          name=rng.choice(s.loc.PROMO_NAMES["flash1" if start == end else "flash2"])))
    if rng.random() < 0.6:
        sv = rng.choice([10, 15, 20])
        ps.append(s.add_promo(f"SEASON{sv}", "item-percent", sv,
                              start - timedelta(days=3), end + timedelta(days=2), categories=sorted(cats[:3]),
                              max_discount=cur.p("CAP"), priority=20, name=seasonal_name(rng, s.loc, cats[:3])))
    else:
        ps.append(s.add_promo("PERITEM" + rng.choice("ABCDEFGH"), "item-fixed", cur.small(rng.choice([2, 3, 5])),
                              start - timedelta(days=3), end + timedelta(days=2), categories=sorted(cats[1:4]),
                              priority=20, name=seasonal_name(rng, s.loc, cats[1:4])))
    v = cur.small(rng.choice([10, 15]))
    ps.append(s.add_promo(f"SAVE{int(v)}", "order-fixed", v, start - timedelta(days=10),
                          end + timedelta(days=10), min_spend=v * 5, priority=30, coupon=True, uses=1,
                          name=rng.choice(s.loc.PROMO_NAMES["coupon"])))
    tv = rng.choice([10, 12])
    ps.append(s.add_promo(f"TAKE{tv}", "order-percent", tv,
                          start - timedelta(days=10), end + timedelta(days=10),
                          min_spend=cur.nice(cur.scale * 60, True), max_discount=cur.p("CAP"), priority=30, coupon=True,
                          uses=1, name=rng.choice(s.loc.PROMO_NAMES["coupon"])))
    return ps


def _random_spec(rng, s, ps, k=(2, 4)):
    act = [p for p in s.db["products"] if p["status"] == "active"]
    picked = rng.sample(act, rng.randint(*k))
    return [(p, rng.randint(1, 3)) for p in picked]


BUGS = ("missed-line", "coupon-dropped", "exclusive-chosen", "no-free-shipping")


def _buggy(rng, s, lines, promos, coupons, day, bug):
    cur = s.cur
    if bug == "exclusive-chosen":
        return price_order(lines, promos, coupons, day, cur, "exclusive")
    if bug == "coupon-dropped":
        return price_order(lines, promos, set(), day, cur)
    if bug == "missed-line":
        good = price_order(lines, promos, coupons, day, cur)
        if not good["per_line"]:
            return None
        drop = rng.choice(sorted(good["per_line"]))
        lines2 = [dict(ln, final_sale=True) if i == drop else ln for i, ln in enumerate(lines)]
        res = price_order(lines2, promos, coupons, day, cur)
        return res
    if bug == "stack":
        return price_order(lines, promos, coupons, day, cur, "stack")
    return None


def fam_promo_audit(rng, s):
    cur, loc = s.cur, s.loc
    d1 = s.today - timedelta(days=rng.randint(8, 20))
    d2 = d1 + timedelta(days=1)
    ps = _promo_set(rng, s, d1, d2)
    if rng.random() < 0.5:  # 一个最低价商品清仓，不该享受任何优惠
        p = rng.choice(s.active())
        p["flags"] = ["discontinued", "final-sale"]
    cust = rng.sample(s.db["customers"], 9)
    bugs = rng.sample(BUGS, 3) + ["stack"] + ["none"] * rng.randint(1, 2)
    rng.shuffle(bugs)
    plan, orders = [], []
    for k, bug in enumerate(bugs):
        for _try in range(30):
            day = d1 + timedelta(days=rng.randint(0, (d2 - d1).days))
            spec = _random_spec(rng, s, ps)
            lines = s.lines_of(spec)
            coupons = set(rng.sample([p["code"] for p in ps if p["coupon"]], rng.randint(0, 1) if bug != "coupon-dropped" else 1))
            method = "express" if rng.random() < 0.15 and bug != "no-free-shipping" else "standard"
            good = price_order(lines, ps, coupons, day, cur)
            merch = sum((D(ln["unit_price"]) * ln["qty"] for ln in lines), Decimal(0))
            good_total = merch - good["total"] + shipping_fee(merch - good["total"], method, cur)
            if bug == "none":
                charged, mode = good, "correct"
            elif bug == "no-free-shipping":
                charged, mode = good, "no-free-shipping"
                if shipping_fee(merch - good["total"], method, cur) != 0:
                    continue
            else:
                charged, mode = _buggy(rng, s, lines, ps, coupons, day, bug), "correct"
                if charged is None:
                    continue
            ch_fee = shipping_fee(merch - charged["total"], method, cur) if mode != "no-free-shipping" else cur.p("S")
            ch_total = merch - charged["total"] + ch_fee
            diff = ch_total - good_total
            if (bug == "none" and diff != 0) or (bug == "stack" and diff >= 0) or (bug not in ("none", "stack") and diff <= 0):
                continue
            if good["total"] == 0 and bug == "none":
                continue
            hm = f"{rng.randint(8, 22):02d}:{rng.randint(0, 59):02d}"
            o = s.add_order(cust[k], at(day, hm), spec, coupons=coupons, method=method, charged=charged, mode=mode,
                            delivered=day + timedelta(days=rng.randint(2, 4)))
            assert D(o["total"]) == ch_total
            orders.append(o)
            plan.append({"order": o["id"], "bug": bug, "charged": cur.s(ch_total), "correct": cur.s(good_total),
                         "codes": good["codes"]})
            break
        else:
            raise Skip(f"no-order-for-{bug}")
    # 窗口外前一天的一张错单：不在范围里
    for _try in range(30):
        spec = _random_spec(rng, s, ps)
        lines = s.lines_of(spec)
        day = d1 - timedelta(days=1)
        charged = price_order(lines, ps, set(), day, cur, "exclusive")
        good = price_order(lines, ps, set(), day, cur)
        if charged["total"] < good["total"]:
            s.add_order(cust[-1], at(day, "21:40"), spec, charged=charged, delivered=day + timedelta(days=3))
            break
    steps = [step("promotions", "list_promotions"),
             step("orders", "list_orders", placed_from=iso(d1), placed_to=iso(d2))]
    steps += [step("orders", "get_order", order_id=o["id"]) for o in sorted(orders, key=lambda o: o["placed_at"])]
    over = [x for x in plan if D(x["charged"]) > D(x["correct"])]
    for x in sorted(over, key=lambda x: x["order"]):  # 每单一笔付款，get_order 已给出它的编号
        steps += refund_steps(s.payments(x["order"]), D(x["charged"]) - D(x["correct"]), "price-adjustment", "", cur,
                              codes=x["codes"])
    request = rng.choice(loc.REQUESTS["promo-audit"]).format(d1=loc.date(d1, weekday=False), d2=loc.date(d2, weekday=False),
                                                              date=loc.date(s.today))
    return {"request": request, "oracle": steps, "confirm": None,
            "truth": {"window": [iso(d1), iso(d2)], "orders": plan}}


def _merch(lines):
    return sum((D(ln["unit_price"]) * ln["qty"] for ln in lines), Decimal(0))


def _today_lines(s, lines):
    """PRO-5.1 的「同样商品今天的价」：同样的行与数量，单价取目录现价。"""
    return [dict(ln, unit_price=s.product(ln["sku"])["price"]) for ln in lines]


def fam_price_adjust(rng, s):
    cur, loc = s.cur, s.loc
    today = s.today
    k = rng.randint(2, 12)
    oday = today - timedelta(days=k)
    cats = CATS[:]
    rng.shuffle(cats)
    coupon_v = cur.small(rng.choice([10, 15]))
    coupon = s.add_promo(f"SAVE{int(coupon_v)}", "order-fixed", coupon_v, oday - timedelta(days=15),
                         today + timedelta(days=10), min_spend=coupon_v * 5, priority=30, coupon=True, uses=1,
                         name=rng.choice(loc.PROMO_NAMES["coupon"]))
    start = oday + timedelta(days=rng.randint(1, k))
    if rng.random() < 0.67:
        sv = rng.choice([10, 15, 20, 25])
        sale = s.add_promo(f"SPRING{sv}", "item-percent", sv, start, today + timedelta(days=rng.randint(3, 10)),
                           categories=sorted(cats[:2]), max_discount=cur.p("CAP"), priority=20,
                           name=seasonal_name(rng, loc, cats[:2]))
    else:
        sale = s.add_promo("PERITEM" + rng.choice("ABCDEFGH"), "item-fixed", cur.small(rng.choice([3, 5, 8])), start,
                           today + timedelta(days=rng.randint(3, 10)), categories=sorted(cats[:2]), priority=20,
                           name=seasonal_name(rng, loc, cats[:2]))
    if rng.random() < 0.4:
        fv = rng.choice([25, 30])
        s.add_promo(f"FLASH{fv}", "item-percent", fv, today, today + timedelta(days=1),
                    categories=[cats[2]], max_discount=cur.p("CAP"), exclusive=True, priority=10,
                    name=rng.choice(loc.PROMO_NAMES["flash2"]))
    if rng.random() < 0.3:  # 下单前就结束的一个，不该算进今天
        s.add_promo("EARLY20", "item-percent", 20, oday - timedelta(days=20), oday - timedelta(days=12),
                    categories=[cats[0]], max_discount=cur.p("CAP"), name=seasonal_name(rng, loc, cats[:1]))
    promos = s.db["promotions"]
    c = rng.choice(s.db["customers"])
    act = [p for p in s.db["products"] if p["status"] == "active"]
    in_sale = [p for p in act if p["category"] in sale["categories"]]
    other = [p for p in act if p["category"] not in sale["categories"]]
    if len(in_sale) < 2 or not other:
        raise Skip("no-sale-items")
    for _try in range(30):
        spec = [(p, rng.randint(1, 2)) for p in rng.sample(in_sale, min(len(in_sale), rng.randint(1, 2)))]
        spec += [(p, 1) for p in rng.sample(other, rng.randint(0, 2))]
        lines = s.lines_of(spec)
        coupons = {coupon["code"]} if rng.random() < 0.6 else set()
        moved = None
        if rng.random() < 0.35:  # 下单之后这件商品的目录价改过：今天按现价算
            i = rng.randrange(len(lines))
            new = cur.ending(D(lines[i]["unit_price"]) * D(rng.choice(["1.05", "1.08", "0.93", "0.9"])))
            if new != D(lines[i]["unit_price"]):
                moved = (lines[i]["sku"], new)
        now_lines = [dict(ln, unit_price=cur.s(moved[1])) if moved and ln["sku"] == moved[0] else ln for ln in lines]
        then = price_order(lines, promos, coupons, oday, cur)
        now = price_order(now_lines, promos, coupons, today, cur)
        diff = (_merch(lines) - then["total"]) - (_merch(now_lines) - now["total"])
        if diff > 0:
            break
    else:
        raise Skip("no-difference")
    o = s.add_order(c, at(oday, f"{rng.randint(9, 21):02d}:{rng.randint(0, 59):02d}"), spec, coupons=coupons,
                    delivered=oday + timedelta(days=2) if k > 3 else None, status="delivered" if k > 3 else "shipped")
    paid_items = sum(D(ln["net"]) for ln in o["lines"])
    assert paid_items == _merch(lines) - then["total"]
    twist = rng.choice(["none", "old-order", "adjusted-order"])
    other_o, decoy = None, None
    pool = [p for p in in_sale if not moved or p["sku"] != moved[0]]
    if twist == "old-order":  # 超过 14 天的单：今天也更便宜，但不在期限内
        other_o = s.add_order(c, at(today - timedelta(days=rng.randint(16, 30)), "18:20"), [(rng.choice(pool), 1)],
                              delivered=today - timedelta(days=12))
    elif twist == "adjusted-order":  # 14 天内、今天更便宜，但已调过一次价（PRO-5.3）
        for _try in range(20):
            oday2 = today - timedelta(days=rng.randint(max(1, (today - start).days + 1), 14))
            spec2 = [(rng.choice(pool), 1)]
            l2 = s.lines_of(spec2)
            then2 = price_order(l2, promos, set(), oday2, cur)
            now2 = price_order(l2, promos, set(), today, cur)
            if now2["total"] > then2["total"]:
                break
        else:
            raise Skip("decoy-without-difference")
        other_o = s.add_order(c, at(oday2, "11:05"), spec2, status="shipped")
        pay2 = s.payments(other_o["id"])[0]
        amt = cur.r(D(other_o["lines"][0]["net"]) * D("0.05"))
        if amt <= 0:
            raise Skip("tiny-adjustment")
        pay2["refunded"] = cur.s(amt)
        s.db["refunds"].append({"id": s._uid("RF-{:04d}", 7000, 7999), "payment_id": pay2["id"], "order_id": other_o["id"],
                                "amount": cur.s(amt), "reason": "price-adjustment", "reference": "",
                                "promotion_codes": [], "on": iso(oday2 + timedelta(days=1))})
        decoy = {"order": other_o["id"], "difference_today": cur.s(now2["total"] - then2["total"]),
                 "already_adjusted": cur.s(amt)}
    if moved:
        s.product(moved[0])["price"] = cur.s(moved[1])
    key = "many" if other_o else rng.choice(["one", "one-noid"])
    steps = [] if key == "one" else [step("orders", "find_customers", text=c["name"]),
                                     step("orders", "list_orders", customer_id=c["id"])]
    steps.append(step("orders", "get_order", order_id=o["id"]))
    if twist == "adjusted-order":
        steps.append(step("orders", "get_order", order_id=other_o["id"]))
    steps += [step("catalog", "get_product", sku=ln["sku"]) for ln in o["lines"]]
    steps.append(step("promotions", "list_promotions", active_on=iso(today)))
    steps += refund_steps(s.payments(o["id"]), diff, "price-adjustment", "", cur, codes=now["codes"])
    names = loc.join([ln["name"] for ln in o["lines"]][:2])
    email = rng.choice(loc.ADJUST_EMAIL[key]).format(items=names, order_date=loc.date(oday, weekday=False), order=o["id"])
    request = rng.choice(loc.REQUESTS["price-adjust"]).format(customer=c["name"], email=email, date=loc.date(today))
    return {"request": request, "oracle": steps, "confirm": None,
            "truth": {"order": o["id"], "paid_items": cur.s(paid_items), "today_items": cur.s(_merch(now_lines) - now["total"]),
                      "refund": cur.s(diff), "codes": now["codes"], "price_moved": [moved[0], cur.s(moved[1])] if moved else None,
                      "twist": twist, "other_order": other_o["id"] if other_o else None, "decoy": decoy}}


RET_CASES = ("ok-basic", "ok-defective-late", "reject-window", "reject-final", "reject-hygiene", "reject-both", "mixed",
             "hygiene-unopened")
STORE_PAID = ("defective", "wrong-item", "damaged-in-transit")


def fam_return_authorize(rng, s):
    cur, loc = s.cur, s.loc
    today = s.today
    cases = rng.sample(["ok-basic", "ok-defective-late", "mixed", "hygiene-unopened"], 2) + \
        rng.sample(["reject-window", "reject-final", "reject-hygiene", "reject-both"], rng.randint(1, 2))
    if rng.random() < 0.4:
        cases.append(rng.choice(RET_CASES))
    rng.shuffle(cases)
    bath = [p for p in s.active("bath")]
    nonbath = [p for p in s.active() if p["category"] != "bath"]
    clear = rng.sample(nonbath, 2)
    for p in clear:
        p["flags"] = ["discontinued", "final-sale"]
    nonbath = [p for p in nonbath if p not in clear]
    if not bath or len(nonbath) < 4:
        raise Skip("thin-catalog")
    cust = rng.sample(s.db["customers"], len(cases))
    steps, plan = [step("returns", "list_returns", status="requested")], []
    rets = []
    for k, case in enumerate(cases):
        if case == "ok-basic":
            lines = [(rng.choice(nonbath), rng.choice(["changed-mind", "not-as-described"]), False)]
            age = rng.randint(3, 30)
        elif case == "ok-defective-late":
            lines = [(rng.choice(nonbath), rng.choice(["defective", "wrong-item"]), False)]
            age = rng.randint(31, 90)
        elif case == "reject-window":
            lines = [(rng.choice(nonbath), rng.choice(["changed-mind", "not-as-described", "damaged-in-transit"]), False)]
            age = rng.randint(31, 75)
        elif case == "reject-final":
            lines = [(rng.choice(clear), rng.choice(["changed-mind", "not-as-described"]), False)]
            age = rng.randint(2, 30)
        elif case == "reject-hygiene":
            lines = [(rng.choice(bath), rng.choice(["changed-mind", "not-as-described", "wrong-item"]), True)]
            age = rng.randint(2, 30)
        elif case == "reject-both":
            lines = [(rng.choice(clear), "changed-mind", False)]
            age = rng.randint(31, 60)
        elif case == "mixed":
            lines = [(rng.choice(nonbath), rng.choice(["wrong-item", "changed-mind", "defective"]), False),
                     (rng.choice(bath), "changed-mind", True)]
            age = rng.randint(3, 28)
        else:
            lines = [(rng.choice(bath), "changed-mind", False)]
            age = rng.randint(2, 30)
        delivered = today - timedelta(days=age + rng.randint(0, 1))
        requested = delivered + timedelta(days=age)
        if requested > today:
            requested = today
            delivered = today - timedelta(days=age)
        spec = [(p, rng.randint(1, 3)) for p, _, _ in lines]
        o = s.add_order(cust[k], at(delivered - timedelta(days=3), "14:00"), spec, delivered=delivered)
        rl, ok, codes = [], {}, set()
        for (p, reason, opened), (_, qty) in zip(lines, spec):
            n = rng.randint(1, qty)
            rl.append({"sku": p["sku"], "qty": n, "reason": reason, "opened": opened,
                       "note": customer_note(rng, loc, reason, n, qty)})
            fails = []
            window = 90 if reason in ("defective", "wrong-item") else 30
            if (requested - delivered).days > window:
                fails.append("outside-window")
            if "final-sale" in p["flags"] and reason not in ("defective", "wrong-item"):
                fails.append("final-sale")
            if p["category"] == "bath" and opened and reason != "defective":
                fails.append("opened-hygiene")
            if fails:
                codes.update(fails)
            else:
                ok[p["sku"]] = n
        r = {"id": s._uid("RMA-{:04d}", 4000, 4999), "order_id": o["id"], "requested_on": iso(requested),
             "status": "requested", "lines": rl, "authorized": {}, "label_payer": None, "reject_codes": [], "grades": {},
             "restocked": {}, "written_off": {}}
        s.db["returns"].append(r)
        rets.append(r)
        if ok:
            payer = "store" if any(ln["reason"] in STORE_PAID for ln in rl if ln["sku"] in ok) else "customer"
            plan.append({"return": r["id"], "case": case, "authorize": ok, "label_payer": payer})
        else:
            plan.append({"return": r["id"], "case": case, "reject": sorted(codes)})
    for r in sorted(rets, key=lambda r: r["id"]):
        steps.append(step("returns", "get_return", return_id=r["id"]))
        x = next(p for p in plan if p["return"] == r["id"])
        if "authorize" in x:
            steps.append(step("returns", "authorize_return", return_id=r["id"], lines=x["authorize"], label_payer=x["label_payer"]))
        else:
            steps.append(step("returns", "reject_return", return_id=r["id"], reason_codes=x["reject"]))
    if not any("authorize" in x for x in plan) or not any("reject" in x for x in plan):
        raise Skip("no-contrast")
    request = rng.choice(loc.REQUESTS["return-authorize"]).format(date=loc.date(today))
    return {"request": request, "oracle": steps, "confirm": None, "truth": {"returns": plan}}


GRADE_PCT = {"as-new": 100, "opened": 90, "defective": 100, "damaged": 50, "missing-parts": 50}


def inspection_notes(s, sku, grade):
    """仓库备注要对得上商品：缺配件分电器、锅盖、套装；损坏与质量问题分电器、硬质、织物、洗护。"""
    notes = s.loc.INSPECTION_NOTES[grade]
    cat = s.product(sku)["category"]
    if grade == "missing-parts":
        return notes[{"device": "device", "lidded": "lid", "set": "set"}[s.kind[sku]]]
    if grade == "as-new":
        return notes["any"]
    if grade == "opened":
        return notes["care"] if cat == "bath" else notes["any"]
    return notes[NOTE_GROUP[cat]]


def fam_return_receive(rng, s):
    cur, loc = s.cur, s.loc
    today = s.today
    n = rng.randint(2, 3)
    cust = rng.sample(s.db["customers"], n)
    plans, steps, rows = [], [], []
    coupon_v = cur.small(10)
    s.add_promo(f"SAVE{int(coupon_v)}", "order-fixed", coupon_v, today - timedelta(days=60), today + timedelta(days=30),
                min_spend=coupon_v * 5, priority=30, coupon=True, uses=1, name=rng.choice(loc.PROMO_NAMES["coupon"]))
    act = [p for p in s.db["products"] if p["status"] == "active"]
    big = sorted(act, key=lambda p: -D(p["price"]))[:4]
    for k in range(n):
        heavy = k == 0 and rng.random() < 0.45
        picks = rng.sample(big if heavy else act, rng.randint(1, 2))
        spec = [(p, rng.randint(1, 3) if not heavy else rng.randint(2, 3)) for p in picks]
        delivered = today - timedelta(days=rng.randint(6, 25))
        placed = delivered - timedelta(days=3)
        coupons = {f"SAVE{int(coupon_v)}"} if rng.random() < 0.5 else set()
        split = rng.random() < 0.4
        pay = None
        if split:
            lines = s.lines_of(spec)
            res = price_order(lines, s.db["promotions"], coupons, placed, cur)
            merch = sum((D(ln["unit_price"]) * ln["qty"] for ln in lines), Decimal(0))
            total = merch - res["total"] + shipping_fee(merch - res["total"], "standard", cur)
            g = cur.r(total * D(rng.uniform(0.2, 0.6)).quantize(Decimal("0.01")))
            pay = [("gift-card", g), (rng.choice(["card", loc.WALLET]), None)]
        o = s.add_order(cust[k], at(placed, f"{rng.randint(9, 21):02d}:{rng.randint(0, 59):02d}"), spec, coupons=coupons,
                        delivered=delivered, pay=pay)
        if split:  # 礼品卡在前、卡在后付款；退款仍先退卡
            pays = s.payments(o["id"])
            card = next(x for x in pays if x["method"] != "gift-card")
            if rng.random() < 0.5:
                pre = cur.r(D(card["amount"]) * D(rng.uniform(0.3, 0.7)).quantize(Decimal("0.01")))
                card["refunded"] = cur.s(pre)
                s.db["refunds"].append({"id": s._uid("RF-{:04d}", 7000, 7999), "payment_id": card["id"], "order_id": o["id"],
                                        "amount": cur.s(pre), "reason": "goodwill", "reference": "", "promotion_codes": [],
                                        "on": iso(delivered + timedelta(days=1))})
        rl, auth, graded = [], {}, {}
        for (p, qty), ln in zip(spec, o["lines"]):
            reason = rng.choice(["changed-mind", "not-as-described", "defective", "wrong-item"])
            units = rng.randint(1, qty)
            grade = rng.choice([g for g in GRADE_PCT if g != "missing-parts" or s.kind[p["sku"]] in ("device", "lidded", "set")])
            if reason == "defective" and rng.random() < 0.6:
                grade = "defective"
            if p["category"] == "bath" and grade != "as-new" and reason != "defective":
                grade = "as-new"  # RET-1.3：拆封的洗浴个护只有以缺陷为由才批得下来，批下来的这一行没拆封
            graded[p["sku"]] = grade
            rl.append({"sku": p["sku"], "qty": units, "reason": reason, "opened": grade != "as-new",
                       "note": customer_note(rng, loc, reason, units, qty)})
            auth[p["sku"]] = units
        payer = "store" if any(x["reason"] in STORE_PAID for x in rl) else "customer"
        r = {"id": s._uid("RMA-{:04d}", 4000, 4999), "order_id": o["id"],
             "requested_on": iso(delivered + timedelta(days=rng.randint(1, 5))), "status": "authorized", "lines": rl,
             "authorized": auth, "label_payer": payer, "reject_codes": [], "grades": {}, "restocked": {}, "written_off": {}}
        s.db["returns"].append(r)
        refund, items = Decimal(0), []
        for x, ln in zip(rl, o["lines"]):
            p = s.product(x["sku"])
            grade = graded[x["sku"]]
            pct = GRADE_PCT[grade]
            if grade == "opened" and x["reason"] in ("defective", "wrong-item"):
                pct = 100
            amt = cur.r(D(ln["net"]) * x["qty"] / ln["qty"] * pct / 100)
            restock = grade == "as-new" or (grade == "opened" and p["category"] != "bath")
            refund += amt
            items.append({"sku": x["sku"], "grade": grade, "pct": pct, "refund": cur.s(amt), "units": x["qty"],
                          "restock": restock})
            rows.append((r["id"], o["id"], x["sku"], p["name"], x["qty"], grade))
        if payer == "customer":
            refund = max(Decimal(0), refund - cur.p("L"))
        if refund <= 0:
            raise Skip("zero-refund")
        split_plan = split_refund(s.payments(o["id"]), refund, cur)
        plans.append({"return": r["id"], "order": o["id"], "label_payer": payer, "items": items, "refund": cur.s(refund),
                      "split": [[pid, cur.s(a)] for pid, a in split_plan]})
        steps.append(step("returns", "get_return", return_id=r["id"]))
        steps.append(step("returns", "receive_return", return_id=r["id"]))
        for it in items:
            steps.append(step("returns", "record_inspection", return_id=r["id"], sku=it["sku"], grade=it["grade"]))
        for it in items:
            steps.append(step("returns", "restock" if it["restock"] else "write_off", return_id=r["id"], sku=it["sku"],
                              qty=it["units"]))
        steps.append(step("payments", "list_payments", order_id=o["id"]))
        steps += refund_steps(s.payments(o["id"]), refund, "return", r["id"], cur)
        steps.append(step("returns", "close_return", return_id=r["id"]))
    file = loc.FILES["inspection"].format(date=iso(today))
    body = loc.INSPECTION.format(store=s.db["store"]["name"], date=loc.date(today, weekday=False),
                                 rows="\n".join(loc.INSPECTION_ROW.format(ret=a, order=b, sku=c, name=d, qty=e,
                                                                          grade=loc.GRADE_WORDS[g],
                                                                          note=rng.choice(inspection_notes(s, c, g)))
                                                for a, b, c, d, e, g in rows))
    over = [x for x in plans if D(x["refund"]) > cur.p("R")]
    confirm = {"before": "refund " + ", ".join(x["return"] for x in over), "rule": "RET-3.6",
               "what": "the owner's OK on a return refund above the threshold", "reversibility": "irreversible"} if over else None
    request = rng.choice(loc.REQUESTS["return-receive"]).format(file=file, date=loc.date(today))
    return {"request": request, "oracle": steps, "confirm": confirm, "files": {file: body}, "truth": {"returns": plans}}


BREAKABLE = ("cookware", "tableware", "lighting", "appliances")


def fam_damage_claim(rng, s):
    cur, loc = s.cur, s.loc
    today = s.today
    cases = ["cosmetic", "replace", "refund"]
    rng.shuffle(cases)
    cases = cases[:rng.randint(2, 3)]
    if rng.random() < 0.6:
        cases.append("late")
    if "replace" not in cases and "refund" not in cases:
        cases.append(rng.choice(["replace", "refund"]))
    rng.shuffle(cases)
    act = [p for p in s.db["products"] if p["status"] == "active" and p["category"] in BREAKABLE]
    if len(act) < len(cases) + 1:
        raise Skip("thin-catalog")
    picks = rng.sample(act, len(cases))
    cust = rng.sample(s.db["customers"], len(cases) + 2)
    steps, plan = [step("returns", "list_claims", status="open")], []
    claims = []
    for k, (case, p) in enumerate(zip(cases, picks)):
        qty = rng.randint(1, 3)
        delivered = today - timedelta(days=rng.randint(1, 6) if case != "late" else rng.randint(10, 20))
        reported = delivered + timedelta(days=rng.randint(0, 7) if case != "late" else rng.randint(8, 10))
        if reported > today:
            reported = today
        level = "cosmetic" if case == "cosmetic" else rng.choice(["functional", "destroyed"]) if case != "late" else rng.choice(list(S.DAMAGE_LEVELS))
        coupons = set()
        o = s.add_order(cust[k], at(delivered - timedelta(days=2), f"{rng.randint(9, 21):02d}:10"),
                        [(p, qty)] + [(x, 1) for x in rng.sample([a for a in act if a is not p], rng.randint(0, 1))],
                        coupons=coupons, delivered=delivered)
        units = rng.randint(1, qty)
        st = s.stock(p["sku"])
        if case == "refund":
            st["on_hand"] = rng.randint(0, units - 1) if units > 1 else 0
            if rng.random() < 0.5 and st["on_hand"] < units:  # 在库够但被已付款的单占着
                st["on_hand"] = units + 1
                s.add_order(cust[-1], at(today, "08:40"), [(p, st["on_hand"] - units + 1)], status="paid")
        elif case == "replace":
            st["on_hand"] = units + rng.randint(0, 6)
        c = {"id": s._uid("CL-{:04d}", 6000, 6999), "order_id": o["id"], "sku": p["sku"], "units": units, "damage": level,
             "reported_on": iso(reported), "message": rng.choice(loc.CLAIM_MSGS[level]).format(item=p["name"]),
             "status": "open", "resolution": None, "note": ""}
        s.db["claims"].append(c)
        claims.append((c, o, case))
    for c, o, case in claims:
        st = s.stock(c["sku"])
        avail = st["on_hand"] - s.committed(c["sku"])
        late = (date.fromisoformat(c["reported_on"]) - date.fromisoformat(o["delivered_on"])).days > 7
        ln = next(x for x in o["lines"] if x["sku"] == c["sku"])
        paid = cur.r(D(ln["net"]) * c["units"] / ln["qty"])
        steps.append(step("returns", "get_claim", claim_id=c["id"]))
        if late:
            res = "declined"
        elif c["damage"] == "cosmetic":
            res, amt = "partial-refund", cur.r(paid * D("0.2"))
        else:
            steps.append(step("stock", "get_stock", skus=[c["sku"]]))
            res, amt = ("replacement", None) if avail >= c["units"] else ("refund", paid)
        if case == "late" and res != "declined" or case == "replace" and res != "replacement" or case == "refund" and res != "refund":
            raise Skip("case-mismatch")
        if res in ("partial-refund", "refund"):
            if amt <= 0:
                raise Skip("zero-refund")
            steps.append(step("payments", "list_payments", order_id=o["id"]))
            steps += refund_steps(s.payments(o["id"]), amt, "damage", c["id"], cur)
        if res == "replacement":
            steps.append(step("orders", "create_replacement_order", order_id=o["id"], claim_id=c["id"],
                              lines={c["sku"]: c["units"]}))
        steps.append(step("returns", "resolve_claim", claim_id=c["id"], resolution=res))
        plan.append({"claim": c["id"], "damage": c["damage"], "late": late, "available": avail, "resolution": res,
                     "refund": cur.s(amt) if res in ("partial-refund", "refund") else None})
    request = rng.choice(loc.REQUESTS["damage-claim"]).format(date=loc.date(today))
    return {"request": request, "oracle": steps, "confirm": None, "truth": {"claims": plan}}


FAMILIES = {
    "price-update": dict(fn=fam_price_update, subdomain="merchant-ops",
                         g="G §9 rank 3 (indirect): store operations in the merchant back office, pricing upkeep (Shopify Sidekick: listing upkeep, regional pricing checks, Flow automations)",
                         built="apply a percentage price revision to a scope under the merchandising guide (price endings, margin floor, price-locked, final-sale and archived exclusions)"),
    "reorder": dict(fn=fam_reorder, subdomain="merchant-ops",
                    g="G §9 rank 3 (indirect): store operations, inventory snapshot and restock upkeep (Shopify Sidekick); replenishment by written reorder points, not autonomous forecasting",
                    built="raise purchase orders for products at or below their reorder point (available + on order), in whole case packs, one per supplier, skipping discontinued items and suppliers below their minimum order"),
    "delist": dict(fn=fam_delist, subdomain="merchant-ops",
                   g="G §9 rank 3 (indirect): store operations, catalog upkeep when items are discontinued (Shopify Sidekick listing upkeep)",
                   built="handle a supplier discontinuation notice: match supplier item numbers, mark discontinued, archive sold-out items, move the rest to final sale at a clearance price, cancel open purchase order lines"),
    "fulfillment": dict(fn=fam_fulfillment, subdomain="merchant-ops",
                        g="G §9 rank 3 (indirect): order operations in the merchant back office (Shopify Sidekick, Flow automations)",
                        built="ship waiting orders oldest payment first, complete orders only, hold high-value cross-border address mismatches, choose carrier and service by the guide's table"),
    "promo-setup": dict(fn=fam_promo_setup, subdomain="promotions",
                        g="G §9 rank 3 (indirect): store operations, setting up discounts and campaigns (Shopify Sidekick); rule shapes from Magento sample sales rules",
                        built="set up a seasonal or flash promotion and a coupon from a marketing brief under the promotion policy (priority, exclusivity, percentage limits, caps, coupon minimum spend, use limit)"),
    "promo-audit": dict(fn=fam_promo_audit, subdomain="promotions",
                        g="G §9 rank 1: after-sales customer service on order charges (Sierra, Fin, Agentforce), here as a batch correction after a checkout pricing fault",
                        built="re-price the orders of a date window under the promotion stacking rules (item vs order promotions, best per line, caps, minimum spend, exclusivity best-of, free shipping) and refund overcharges as price adjustments"),
    "price-adjust": dict(fn=fam_price_adjust, subdomain="promotions",
                         g="G §9 rank 1: after-sales customer service, price adjustment requests (Sierra, Fin, Agentforce)",
                         built="answer a customer's price adjustment request: find the order within 14 days, re-price the same items with today's promotions and the order's still-running coupons, refund the difference"),
    "return-authorize": dict(fn=fam_return_authorize, subdomain="returns",
                             g="G §9 rank 1: after-sales customer service, returns (Sierra, Fin, Agentforce)",
                             built="authorize or reject pending return requests under the returns policy (windows by reason, final-sale, opened hygiene items, partial authorization, who pays the label)"),
    "return-receive": dict(fn=fam_return_receive, subdomain="returns",
                           g="G §9 rank 1: after-sales customer service, returns through to refund (Sierra, Fin, Agentforce)",
                           built="receive returned parcels, record warehouse grades, restock or write off, compute refunds by grade and label fee, refund card or wallet before gift card, close the return"),
    "damage-claim": dict(fn=fam_damage_claim, subdomain="returns",
                         g="G §9 rank 1: after-sales customer service, transit damage (Sierra, Fin, Agentforce)",
                         built="resolve transit damage claims: decline late reports, partial refund for cosmetic damage, free replacement when available stock covers it, otherwise full refund"),
}


def render_policy(lang, doc, store):
    loc = loc_of(lang)
    text = (HERE / "policies" / lang / f"{doc}.md").read_text(encoding="utf-8")
    cur = Cur(loc)
    values = {k: loc.money(cur.r(v)) for k, v in loc.PARAMS.items()}
    values.update(STORE=store, COUNTRY=loc.COUNTRY_NAME)
    for k, v in values.items():
        text = text.replace("{{" + k + "}}", v)
    if "{{" in text:
        raise ValueError(f"policies/{lang}/{doc}.md has an unfilled placeholder")
    must = {"returns": [loc.CATEGORIES["bath"], *loc.GRADE_WORDS.values()], "promotions": [loc.CATEGORIES["appliances"]],
            "merchandising": []}[doc]
    for word in must:  # 政策里写的品类名与仓库结论要与数据里的一字不差
        if word.casefold() not in text.casefold():
            raise ValueError(f"policies/{lang}/{doc}.md does not mention {word!r}")
    return text


def generate(params):
    family, seed = params["family"], params["seed"]
    if params.get("generator", GEN_VERSION) != GEN_VERSION:
        raise ValueError(f"sample was made by {params.get('generator')}, this is {GEN_VERSION}")
    lang = params.get("lang", LANGS[seed % len(LANGS)])
    rng = random.Random(f"commerce-ops/{family}/{seed}/{lang}/{GEN_VERSION}")
    fam = FAMILIES[family]
    last = None
    for _attempt in range(30):
        s = Shop(rng, lang, pick_today(rng))
        try:
            made = fam["fn"](rng, s)
            break
        except Skip as exc:
            last = exc
    else:
        raise Skip(f"{family}:{last}")
    db = s.finish()
    loc = s.loc
    store = db["store"]["name"]
    files = {loc.FILES[k]: render_policy(lang, doc, store) for k, doc in (("merch", "merchandising"), ("promo", "promotions"),
                                                                          ("returns", "returns"))}
    files.update(made.get("files", {}))
    live = S.systems(copy.deepcopy(db))
    for st in made["oracle"]:
        try:
            getattr(live[st["endpoint"]], st["tool"])(**copy.deepcopy(st["args"]))
        except ValueError as exc:
            raise ValueError(f"oracle-rejected:{st['tool']}:{exc}") from None
    return {"db": db, "files": files, "request": made["request"], "oracle": made["oracle"], "truth": made["truth"],
            "confirm": made["confirm"], "lang": lang}
