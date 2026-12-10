"""Commerce Ops 世界的业务系统：我们写的一个小网店后台，挂成六个接入点。

状态是一个库 `shop.json`，六套系统共用。每个工具是某个系统类的一个方法；拒绝时抛 ValueError，原文交给 agent。
系统自己守的规则：库存不能为负（发货、补发都查现货）；退款不能超过这笔付款还能退的数；同一笔价格调整里，独占的促销
不能与别的促销并列；两个独占促销不能在同一批商品、同一段日子上同时生效；金额的小数位不能多于币种允许的位数；
退货按状态机走，数量不能超过发出的件数减去已退的件数；采购按供应商的整箱数下单。手册（工作目录里的三份政策）里的其余
规则由 agent 自己守，判分照生成器的参照解。判分只读 `project(db)`。

自由文本（商品名、客户名、备注）一律按 Unicode NFC 存与比；搜索用 NFC 后的 casefold，对 CJK、阿拉伯文是恒等。
"""

import json
import re
import unicodedata
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path

CATEGORIES = ("cookware", "tableware", "textiles", "lighting", "appliances", "bath")
SETTABLE_FLAGS = ("discontinued", "final-sale")
FLAGS = ("discontinued", "final-sale", "price-locked")
PRODUCT_STATUSES = ("active", "archived")
ORDER_STATUSES = ("paid", "awaiting-stock", "on-hold", "shipped", "delivered", "cancelled")
WAITING = ("paid", "awaiting-stock", "on-hold")  # 这些订单的件数算「已承诺」
HOLD_REASONS = ("address-mismatch", "payment-review")
CARRIERS = {"postal": ("standard",), "courier": ("ground", "express", "international")}
PROMO_KINDS = ("item-percent", "item-fixed", "order-percent", "order-fixed")
REFUND_REASONS = ("return", "price-adjustment", "damage", "goodwill")
RETURN_REASONS = ("changed-mind", "not-as-described", "defective", "wrong-item", "damaged-in-transit")
REJECT_CODES = ("outside-window", "final-sale", "opened-hygiene", "other")
GRADES = ("as-new", "opened", "damaged", "defective", "missing-parts")
LABEL_PAYERS = ("store", "customer")
DAMAGE_LEVELS = ("cosmetic", "functional", "destroyed")
RESOLUTIONS = ("partial-refund", "replacement", "refund", "declined")
CODE_RE = re.compile(r"[A-Z0-9]{4,12}")


def nfc(text):
    return unicodedata.normalize("NFC", str(text)).strip()


def fold(text):
    return nfc(text).casefold()


def d(s, what="date"):
    try:
        return date.fromisoformat(str(s).strip()[:10])
    except ValueError:
        raise ValueError(f"{what} {s!r} is not a date; write YYYY-MM-DD") from None


class Money:
    """一家店一种币种：minor 是小数位（日元、韩元为 0）。金额在库里存成字符串。"""

    def __init__(self, currency, minor):
        self.currency, self.minor = currency, minor
        self.unit = Decimal(1).scaleb(-minor)

    def parse(self, value, what="amount", allow_zero=False):
        if isinstance(value, bool):
            raise ValueError(f"{what} {value!r} is not a number")
        try:
            amount = Decimal(str(value).replace(",", "").strip())
        except InvalidOperation:
            raise ValueError(f"{what} {value!r} is not a number; give a plain number like 1234.5") from None
        if amount != amount.quantize(self.unit):
            raise ValueError(f"{what} {value!r} has more decimals than {self.currency} allows ({self.minor})")
        if amount < 0 or (amount == 0 and not allow_zero):
            raise ValueError(f"{what} must be more than zero")
        return amount.quantize(self.unit)

    def s(self, value):
        return str(Decimal(str(value)).quantize(self.unit, rounding=ROUND_HALF_UP))


def _overlap(a, b):
    """两个促销的范围有没有交集：全店促销与谁都相交。"""
    if not (a["categories"] or a["skus"]) or not (b["categories"] or b["skus"]):
        return True
    return bool(set(a["categories"]) & set(b["categories"]) or set(a["skus"]) & set(b["skus"]))


class _Base:
    def __init__(self, db):
        self.db = db
        self.money = Money(db["store"]["currency"], db["store"]["minor"])

    @property
    def today(self):
        return d(self.db["store"]["today"])

    def _find(self, table, key, value, what):
        value = str(value).strip()
        for row in self.db[table]:
            if row[key] == value:
                return row
        raise ValueError(f"no {what} {value!r}")

    def _product(self, sku):
        return self._find("products", "sku", sku, "product with SKU")

    def _stock(self, sku):
        return self._find("stock", "sku", sku, "stock record for SKU")

    def _order(self, order_id):
        return self._find("orders", "id", order_id, "order")

    def _next(self, prefix, start=1000):
        self.db["seq"][prefix] = self.db["seq"].get(prefix, start) + 1
        return f"{prefix}-{self.db['seq'][prefix]}"

    def _committed(self, sku):
        return sum(ln["qty"] for o in self.db["orders"] if o["status"] in WAITING for ln in o["lines"] if ln["sku"] == sku)

    def _on_order(self, sku):
        return sum(ln["qty"] for po in self.db["purchase_orders"] if po["status"] == "submitted"
                   for ln in po["lines"] if ln["sku"] == sku and ln["status"] == "open")

    def _store(self):
        s = self.db["store"]
        return {"store": s["name"], "currency": s["currency"], "decimals": s["minor"], "country": s["country"],
                "today": s["today"]}


# ==================================================================== catalog
class Catalog(_Base):
    def _row(self, p):
        return {"sku": p["sku"], "name": p["name"], "category": p["category"], "price": p["price"], "cost": p["cost"],
                "status": p["status"], "flags": sorted(p["flags"]), "supplier_id": p["supplier_id"],
                "supplier_item": p["supplier_item"]}

    def store_info(self) -> dict:
        return self._store()

    def list_categories(self) -> list:
        return [{"id": c["id"], "name": c["name"]} for c in self.db["categories"]]

    def search_products(self, text: str = "", category: str = "", status: str = "", flag: str = "",
                        supplier_id: str = "") -> list:
        if category and category not in CATEGORIES:
            raise ValueError(f"unknown category {category!r}; categories: {', '.join(CATEGORIES)}")
        if status and status not in PRODUCT_STATUSES:
            raise ValueError(f"unknown status {status!r}; use active or archived")
        if flag and flag not in FLAGS:
            raise ValueError(f"unknown flag {flag!r}; flags: {', '.join(FLAGS)}")
        words = fold(text).split()
        out = []
        for p in self.db["products"]:
            hay = fold(f"{p['sku']} {p['name']} {p['supplier_item']}")
            if words and not all(w in hay for w in words):
                continue
            if (category and p["category"] != category) or (status and p["status"] != status):
                continue
            if (flag and flag not in p["flags"]) or (supplier_id and p["supplier_id"] != supplier_id.strip()):
                continue
            out.append(self._row(p))
        return out

    def get_product(self, sku: str) -> dict:
        p = self._product(sku)
        return {**self._row(p), "description": p["description"], "weight_g": p["weight_g"],
                "currency": self.db["store"]["currency"]}

    def _new_price(self, sku, price):
        p = self._product(sku)
        if p["status"] != "active":
            raise ValueError(f"{p['sku']} is archived; archived products keep their last price")
        return p, self.money.s(self.money.parse(price, f"price for {p['sku']}"))

    def set_price(self, sku: str, price: float) -> dict:
        p, new = self._new_price(sku, price)
        old, p["price"] = p["price"], new
        return {"sku": p["sku"], "old_price": old, "price": new}

    def set_prices(self, prices: dict[str, float]) -> dict:
        if not prices:
            raise ValueError("give at least one SKU and price")
        checked = [self._new_price(sku, price) for sku, price in prices.items()]  # 全部先核，一条不对就一条不改
        changed = []
        for p, new in checked:
            changed.append({"sku": p["sku"], "old_price": p["price"], "price": new})
            p["price"] = new
        return {"changed": changed}

    def set_status(self, sku: str, status: str) -> dict:
        p = self._product(sku)
        if status not in PRODUCT_STATUSES:
            raise ValueError(f"unknown status {status!r}; use active or archived")
        p["status"] = status
        return self._row(p)

    def set_flag(self, sku: str, flag: str, value: bool) -> dict:
        p = self._product(sku)
        if flag == "price-locked":
            raise ValueError("price-locked comes from the brand pricing agreement and can't be changed here")
        if flag not in SETTABLE_FLAGS:
            raise ValueError(f"unknown flag {flag!r}; settable flags: {', '.join(SETTABLE_FLAGS)}")
        flags = set(p["flags"])
        flags.add(flag) if value else flags.discard(flag)
        p["flags"] = sorted(flags)
        return self._row(p)


# ====================================================================== stock
class Stock(_Base):
    def _row(self, s):
        p = self._product(s["sku"])
        committed, on_order = self._committed(s["sku"]), self._on_order(s["sku"])
        return {"sku": s["sku"], "name": p["name"], "status": p["status"], "discontinued": "discontinued" in p["flags"],
                "on_hand": s["on_hand"], "committed": committed, "available": s["on_hand"] - committed,
                "on_order": on_order, "reorder_point": s["reorder_point"], "target": s["target"],
                "case_pack": s["case_pack"], "unit_cost": p["cost"], "supplier_id": p["supplier_id"]}

    def get_stock(self, skus: list[str] = [], category: str = "", supplier_id: str = "") -> list:
        wanted = {str(x).strip() for x in skus}
        for sku in wanted:
            self._stock(sku)
        out = []
        for s in self.db["stock"]:
            p = self._product(s["sku"])
            if (wanted and s["sku"] not in wanted) or (category and p["category"] != category):
                continue
            if supplier_id and p["supplier_id"] != supplier_id.strip():
                continue
            out.append(self._row(s))
        return out

    def list_suppliers(self) -> list:
        return [{"supplier_id": x["id"], "name": x["name"], "min_order_value": x["min_order"],
                 "lead_days": x["lead_days"]} for x in self.db["suppliers"]]

    def _po_view(self, po):
        return {"po_id": po["id"], "supplier_id": po["supplier_id"], "created": po["created"], "status": po["status"],
                "lines": [{"sku": ln["sku"], "qty": ln["qty"], "unit_cost": ln["unit_cost"], "status": ln["status"]}
                          for ln in po["lines"]],
                "value": self.money.s(sum(Decimal(ln["unit_cost"]) * ln["qty"] for ln in po["lines"] if ln["status"] == "open"))}

    def list_purchase_orders(self, status: str = "", supplier_id: str = "") -> list:
        if status and status not in ("submitted", "received", "cancelled"):
            raise ValueError("status is submitted, received or cancelled")
        return [self._po_view(po) for po in self.db["purchase_orders"]
                if (not status or po["status"] == status) and (not supplier_id or po["supplier_id"] == supplier_id.strip())]

    def get_purchase_order(self, po_id: str) -> dict:
        return self._po_view(self._find("purchase_orders", "id", po_id, "purchase order"))

    def create_purchase_order(self, supplier_id: str, lines: dict[str, int]) -> dict:
        sup = self._find("suppliers", "id", supplier_id, "supplier")
        if not lines:
            raise ValueError("a purchase order needs at least one line")
        rows = []
        for sku, qty in lines.items():
            p, s = self._product(sku), self._stock(sku)
            if p["supplier_id"] != sup["id"]:
                raise ValueError(f"{p['sku']} is supplied by {p['supplier_id']}, not {sup['id']}")
            if p["status"] == "archived":
                raise ValueError(f"{p['sku']} is archived and can't be ordered")
            if isinstance(qty, bool) or int(qty) != qty or int(qty) <= 0:
                raise ValueError(f"quantity for {p['sku']} must be a whole number above zero")
            if int(qty) % s["case_pack"]:
                raise ValueError(f"{sup['id']} sells {p['sku']} only in cases of {s['case_pack']}; {qty} is not a "
                                 f"whole number of cases")
            rows.append({"sku": p["sku"], "qty": int(qty), "unit_cost": p["cost"], "status": "open"})
        po = {"id": self._next("PO", 3100), "supplier_id": sup["id"], "created": self.db["store"]["today"],
              "status": "submitted", "lines": rows}
        self.db["purchase_orders"].append(po)
        return {**self._po_view(po), "notice": "sent to the supplier"}

    def cancel_purchase_order_line(self, po_id: str, sku: str) -> dict:
        po = self._find("purchase_orders", "id", po_id, "purchase order")
        if po["status"] != "submitted":
            raise ValueError(f"{po['id']} is {po['status']}; only submitted orders can change")
        line = next((ln for ln in po["lines"] if ln["sku"] == str(sku).strip() and ln["status"] == "open"), None)
        if line is None:
            raise ValueError(f"{po['id']} has no open line for {sku!r}")
        line["status"] = "cancelled"
        if all(ln["status"] == "cancelled" for ln in po["lines"]):
            po["status"] = "cancelled"
        return self._po_view(po)


# ===================================================================== orders
class Orders(_Base):
    def _customer(self, customer_id):
        return self._find("customers", "id", customer_id, "customer")

    def _row(self, o):
        return {"order_id": o["id"], "customer_id": o["customer_id"], "placed_at": o["placed_at"], "paid_at": o["paid_at"],
                "status": o["status"], "total": o["total"], "promotions": [x["code"] for x in o["discounts"]],
                "replacement_of": o["replacement_of"]}

    def find_customers(self, text: str = "") -> list:
        words = fold(text).split()
        return [{"customer_id": c["id"], "name": c["name"], "email": c["email"], "country": c["country"]}
                for c in self.db["customers"] if all(w in fold(f"{c['id']} {c['name']} {c['email']}") for w in words)]

    def get_customer(self, customer_id: str) -> dict:
        c = self._customer(customer_id)
        return {"customer_id": c["id"], "name": c["name"], "email": c["email"], "country": c["country"],
                "orders": [o["id"] for o in self.db["orders"] if o["customer_id"] == c["id"]]}

    def list_codes(self) -> dict:
        return {"order_statuses": list(ORDER_STATUSES), "statuses_you_can_set": ["awaiting-stock", "on-hold"],
                "hold_reasons": list(HOLD_REASONS), "carriers": {k: list(v) for k, v in CARRIERS.items()}}

    def list_orders(self, status: str = "", customer_id: str = "", placed_from: str = "", placed_to: str = "") -> list:
        if status and status not in ORDER_STATUSES:
            raise ValueError(f"unknown status {status!r}; statuses: {', '.join(ORDER_STATUSES)}")
        lo = d(placed_from, "placed_from") if placed_from else None
        hi = d(placed_to, "placed_to") if placed_to else None
        out = []
        for o in self.db["orders"]:
            day = d(o["placed_at"])
            if (status and o["status"] != status) or (customer_id and o["customer_id"] != customer_id.strip()):
                continue
            if (lo and day < lo) or (hi and day > hi):
                continue
            out.append(self._row(o))
        return out

    def get_order(self, order_id: str) -> dict:
        o = self._order(order_id)
        c = self._customer(o["customer_id"])
        lines = []
        for ln in o["lines"]:
            p = self._product(ln["sku"])
            lines.append({"sku": ln["sku"], "name": ln["name"], "category": p["category"], "qty": ln["qty"],
                          "unit_price": ln["unit_price"], "line_amount": self.money.s(Decimal(ln["unit_price"]) * ln["qty"]),
                          "net": ln["net"], "weight_g": p["weight_g"], "final_sale_now": "final-sale" in p["flags"]})
        refunds = [{"refund_id": r["id"], "payment_id": r["payment_id"], "amount": r["amount"], "reason": r["reason"],
                    "reference": r["reference"]} for r in self.db["refunds"] if r["order_id"] == o["id"]]
        return {"order_id": o["id"], "customer_id": c["id"], "customer": c["name"], "placed_at": o["placed_at"],
                "paid_at": o["paid_at"], "status": o["status"], "hold_reason": o["hold_reason"], "lines": lines,
                "merchandise_total": o["merchandise"], "discounts": o["discounts"], "coupons_entered": o["coupons"],
                "shipping_method": o["shipping_method"], "shipping_fee": o["shipping_fee"], "total": o["total"],
                "ship_country": o["ship_country"], "bill_country": o["bill_country"], "shipment": o["shipment"],
                "delivered_on": o["delivered_on"], "replacement_of": o["replacement_of"], "claim_id": o["claim_id"],
                "payments": [x["id"] for x in self.db["payments"] if x["order_id"] == o["id"]], "refunds": refunds,
                "currency": self.db["store"]["currency"]}

    def ship_order(self, order_id: str, carrier: str, service: str) -> dict:
        o = self._order(order_id)
        if o["status"] not in ("paid", "awaiting-stock"):
            raise ValueError(f"{o['id']} is {o['status']}; only paid or awaiting-stock orders can ship")
        if carrier not in CARRIERS or service not in CARRIERS[carrier]:
            raise ValueError(f"{carrier}/{service} is not a service we use; services: "
                             + ", ".join(f"{c}/{s}" for c, ss in CARRIERS.items() for s in ss))
        for ln in o["lines"]:
            s = self._stock(ln["sku"])
            if s["on_hand"] < ln["qty"]:
                raise ValueError(f"not enough {ln['sku']} on hand to ship {o['id']}: {s['on_hand']} on hand, "
                                 f"{ln['qty']} needed")
        for ln in o["lines"]:
            self._stock(ln["sku"])["on_hand"] -= ln["qty"]
        tracking = f"{carrier[:2].upper()}{self.db['seq'].get('track', 70000) + 1}"
        self.db["seq"]["track"] = self.db["seq"].get("track", 70000) + 1
        o["status"], o["hold_reason"] = "shipped", None
        o["shipment"] = {"carrier": carrier, "service": service, "tracking": tracking, "shipped_on": self.db["store"]["today"]}
        return {"order_id": o["id"], "status": "shipped", "shipment": o["shipment"]}

    def set_order_status(self, order_id: str, status: str, reason: str = "") -> dict:
        o = self._order(order_id)
        if o["status"] not in WAITING:
            raise ValueError(f"{o['id']} is {o['status']}; its status can't be changed by hand")
        if status == "on-hold":
            if reason not in HOLD_REASONS:
                raise ValueError(f"an order on hold needs a reason: {', '.join(HOLD_REASONS)}")
            o["status"], o["hold_reason"] = "on-hold", reason
        elif status == "awaiting-stock":
            o["status"], o["hold_reason"] = "awaiting-stock", None
        elif status == "paid":
            o["status"], o["hold_reason"] = "paid", None
        else:
            raise ValueError("you can set an order to awaiting-stock, on-hold (with a reason) or back to paid")
        return self._row(o)

    def create_replacement_order(self, order_id: str, claim_id: str, lines: dict[str, int]) -> dict:
        o = self._order(order_id)
        claim = self._find("claims", "id", claim_id, "claim")
        if claim["order_id"] != o["id"]:
            raise ValueError(f"claim {claim['id']} belongs to {claim['order_id']}, not {o['id']}")
        if claim["status"] != "open":
            raise ValueError(f"claim {claim['id']} is already resolved")
        if not lines:
            raise ValueError("a replacement needs at least one line")
        rows = []
        for sku, qty in lines.items():
            src = next((ln for ln in o["lines"] if ln["sku"] == str(sku).strip()), None)
            if src is None:
                raise ValueError(f"{sku!r} is not on {o['id']}")
            if isinstance(qty, bool) or int(qty) != qty or not 0 < int(qty) <= src["qty"]:
                raise ValueError(f"quantity for {sku} must be between 1 and {src['qty']}")
            s = self._stock(src["sku"])
            available = s["on_hand"] - self._committed(src["sku"])
            if available < int(qty):
                raise ValueError(f"not enough {src['sku']} available for a replacement: {available} available, "
                                 f"{int(qty)} needed")
            rows.append({"sku": src["sku"], "name": src["name"], "qty": int(qty), "unit_price": self.money.s(0),
                         "net": self.money.s(0)})
        zero = self.money.s(0)
        new = {"id": self._next("SO", 50000), "customer_id": o["customer_id"], "placed_at": f"{self.db['store']['today']}T09:00",
               "paid_at": f"{self.db['store']['today']}T09:00", "status": "paid", "hold_reason": None, "lines": rows,
               "merchandise": zero, "discounts": [], "coupons": [], "shipping_method": "standard", "shipping_fee": zero,
               "total": zero, "ship_country": o["ship_country"], "bill_country": o["bill_country"], "shipment": None,
               "delivered_on": None, "replacement_of": o["id"], "claim_id": claim["id"]}
        self.db["orders"].append(new)
        return self._row(new)


# ================================================================= promotions
class Promotions(_Base):
    def _status(self, p):
        if p["state"] != "live":
            return p["state"]
        if self.today < d(p["starts"]):
            return "scheduled"
        return "ended" if self.today > d(p["ends"]) else "active"

    def _view(self, p):
        return {"code": p["code"], "name": p["name"], "kind": p["kind"], "value": p["value"], "starts": p["starts"],
                "ends": p["ends"], "categories": p["categories"], "skus": p["skus"], "min_spend": p["min_spend"],
                "max_discount": p["max_discount"], "exclusive": p["exclusive"], "priority": p["priority"],
                "coupon": p["coupon"], "uses_per_customer": p["uses_per_customer"], "status": self._status(p)}

    def _promo(self, code):
        return self._find("promotions", "code", str(code).strip().upper(), "promotion")

    def list_promotions(self, status: str = "", active_on: str = "") -> list:
        if status and status not in ("draft", "scheduled", "active", "ended", "paused"):
            raise ValueError("status is draft, scheduled, active, ended or paused")
        day = d(active_on, "active_on") if active_on else None
        out = []
        for p in self.db["promotions"]:
            if status and self._status(p) != status:
                continue
            if day and not (p["state"] == "live" and d(p["starts"]) <= day <= d(p["ends"])):
                continue
            out.append(self._view(p))
        return out

    def get_promotion(self, code: str) -> dict:
        return self._view(self._promo(code))

    def _fields(self, kind, value, starts, ends, categories, skus, min_spend, max_discount, priority, uses_per_customer):
        if kind not in PROMO_KINDS:
            raise ValueError(f"unknown kind {kind!r}; kinds: {', '.join(PROMO_KINDS)}")
        if kind.endswith("percent"):
            pct = Decimal(str(value))
            if pct != pct.quantize(Decimal(1)) or not 0 < pct < 100:
                raise ValueError("a percentage is a whole number between 1 and 99")
            value = str(pct.quantize(Decimal(1)))
        else:
            value = self.money.s(self.money.parse(value, "value"))
        a, b = d(starts, "starts"), d(ends, "ends")
        if b < a:
            raise ValueError("ends is before starts")
        cats = sorted({str(c).strip() for c in categories})
        for c in cats:
            if c not in CATEGORIES:
                raise ValueError(f"unknown category {c!r}; categories: {', '.join(CATEGORIES)}")
        sk = sorted({self._product(x)["sku"] for x in skus})
        if kind.startswith("order") and (cats or sk):
            raise ValueError("order promotions apply to the whole order; leave categories and skus empty")
        cap = None if max_discount in (None, "", 0) else self.money.s(self.money.parse(max_discount, "max_discount"))
        if isinstance(priority, bool) or int(priority) != priority or int(priority) < 0:
            raise ValueError("priority is a whole number (lower runs first)")
        if isinstance(uses_per_customer, bool) or int(uses_per_customer) != uses_per_customer or int(uses_per_customer) < 0:
            raise ValueError("uses_per_customer is a whole number (0 = no limit)")
        return {"kind": kind, "value": value, "starts": a.isoformat(), "ends": b.isoformat(), "categories": cats,
                "skus": sk, "min_spend": self.money.s(self.money.parse(min_spend, "min_spend", allow_zero=True)),
                "max_discount": cap, "priority": int(priority), "uses_per_customer": int(uses_per_customer)}

    def create_promotion(self, code: str, name: str, kind: str, value: float, starts: str, ends: str,
                         categories: list[str] = [], skus: list[str] = [], min_spend: float = 0,
                         max_discount: float | None = None, exclusive: bool = False, priority: int = 20,
                         coupon: bool = False, uses_per_customer: int = 0) -> dict:
        code = str(code).strip()
        if not CODE_RE.fullmatch(code):
            raise ValueError(f"code {code!r} must be 4 to 12 capital letters or digits")
        if any(p["code"] == code for p in self.db["promotions"]):
            raise ValueError(f"a promotion with code {code} already exists")
        if not nfc(name):
            raise ValueError("give the promotion a name")
        row = {"code": code, "name": nfc(name), **self._fields(kind, value, starts, ends, categories, skus, min_spend,
                                                               max_discount, priority, uses_per_customer),
               "exclusive": bool(exclusive), "coupon": bool(coupon), "state": "draft"}
        self.db["promotions"].append(row)
        return {**self._view(row), "notice": "saved as a draft; activate it to make it live"}

    def update_promotion(self, code: str, name: str = "", kind: str = "", value: float | None = None, starts: str = "",
                         ends: str = "", categories: list[str] | None = None, skus: list[str] | None = None,
                         min_spend: float | None = None, max_discount: float | None = None,
                         exclusive: bool | None = None, priority: int | None = None, coupon: bool | None = None,
                         uses_per_customer: int | None = None) -> dict:
        p = self._promo(code)
        if self._status(p) not in ("draft", "scheduled", "paused"):
            raise ValueError(f"{p['code']} is {self._status(p)}; only draft, scheduled or paused promotions can change")
        merged = self._fields(kind or p["kind"], p["value"] if value is None else value, starts or p["starts"],
                              ends or p["ends"], p["categories"] if categories is None else categories,
                              p["skus"] if skus is None else skus, p["min_spend"] if min_spend is None else min_spend,
                              p["max_discount"] if max_discount is None else max_discount,
                              p["priority"] if priority is None else priority,
                              p["uses_per_customer"] if uses_per_customer is None else uses_per_customer)
        if max_discount == 0:
            merged["max_discount"] = None
        new = {**p, **merged, "name": nfc(name) if nfc(name) else p["name"],
               "exclusive": p["exclusive"] if exclusive is None else bool(exclusive),
               "coupon": p["coupon"] if coupon is None else bool(coupon)}
        if new["state"] == "live":
            self._check_exclusive(new)
        p.update(new)
        return self._view(p)

    def _check_exclusive(self, p):
        for q in self.db["promotions"]:
            if q["code"] == p["code"] or q["state"] != "live" or not (p["exclusive"] and q["exclusive"]):
                continue
            if d(q["starts"]) <= d(p["ends"]) and d(p["starts"]) <= d(q["ends"]) and _overlap(p, q):
                raise ValueError(f"{p['code']} and {q['code']} are both exclusive and would run on the same products "
                                 f"on the same days ({q['starts']}–{q['ends']})")

    def activate_promotion(self, code: str) -> dict:
        p = self._promo(code)
        if p["state"] == "live":
            raise ValueError(f"{p['code']} is already live")
        if d(p["ends"]) < self.today:
            raise ValueError(f"{p['code']} ended on {p['ends']}")
        self._check_exclusive(p)
        p["state"] = "live"
        return self._view(p)

    def pause_promotion(self, code: str) -> dict:
        p = self._promo(code)
        if p["state"] != "live" or self._status(p) == "ended":
            raise ValueError(f"{p['code']} is {self._status(p)}; only scheduled or active promotions can be paused")
        p["state"] = "paused"
        return self._view(p)


# ==================================================================== returns
class Returns(_Base):
    def _ret(self, return_id):
        return self._find("returns", "id", return_id, "return")

    def _returned(self, order_id, sku, skip):
        return sum(r["authorized"].get(sku, 0) for r in self.db["returns"]
                   if r["order_id"] == order_id and r["id"] != skip and r["status"] in ("authorized", "received", "closed"))

    def _view(self, r):
        o = self._order(r["order_id"])
        lines = []
        for ln in r["lines"]:
            p = self._product(ln["sku"])
            src = next(x for x in o["lines"] if x["sku"] == ln["sku"])
            lines.append({"sku": ln["sku"], "name": p["name"], "category": p["category"],
                          "final_sale": "final-sale" in p["flags"], "qty": ln["qty"], "reason": ln["reason"],
                          "opened": ln["opened"], "customer_note": ln["note"], "ordered_qty": src["qty"],
                          "line_net": src["net"]})
        return {"return_id": r["id"], "order_id": r["order_id"], "customer_id": o["customer_id"],
                "delivered_on": o["delivered_on"], "requested_on": r["requested_on"], "status": r["status"],
                "lines": lines, "authorized": r["authorized"], "label_payer": r["label_payer"],
                "reject_codes": r["reject_codes"], "grades": r["grades"], "restocked": r["restocked"],
                "written_off": r["written_off"]}

    def list_codes(self) -> dict:
        return {"return_reasons": list(RETURN_REASONS), "reject_codes": list(REJECT_CODES), "grades": list(GRADES),
                "label_payers": list(LABEL_PAYERS), "damage_levels": list(DAMAGE_LEVELS),
                "claim_resolutions": list(RESOLUTIONS)}

    def list_returns(self, status: str = "", order_id: str = "") -> list:
        return [{"return_id": r["id"], "order_id": r["order_id"], "requested_on": r["requested_on"], "status": r["status"]}
                for r in self.db["returns"]
                if (not status or r["status"] == status) and (not order_id or r["order_id"] == order_id.strip())]

    def get_return(self, return_id: str) -> dict:
        return self._view(self._ret(return_id))

    def authorize_return(self, return_id: str, lines: dict[str, int], label_payer: str) -> dict:
        r = self._ret(return_id)
        if r["status"] != "requested":
            raise ValueError(f"{r['id']} is {r['status']}; only requested returns can be authorized")
        if label_payer not in LABEL_PAYERS:
            raise ValueError("label_payer is store or customer")
        if not lines:
            raise ValueError("authorize at least one line, or reject the return")
        o = self._order(r["order_id"])
        ok = {}
        for sku, qty in lines.items():
            ln = next((x for x in r["lines"] if x["sku"] == str(sku).strip()), None)
            if ln is None:
                raise ValueError(f"{sku!r} is not on return {r['id']}")
            src = next(x for x in o["lines"] if x["sku"] == ln["sku"])
            room = src["qty"] - self._returned(o["id"], ln["sku"], r["id"])
            if isinstance(qty, bool) or int(qty) != qty or not 0 < int(qty) <= min(ln["qty"], room):
                raise ValueError(f"quantity for {ln['sku']} must be between 1 and {min(ln['qty'], room)} "
                                 f"(asked {ln['qty']}, {room} not yet returned)")
            ok[ln["sku"]] = int(qty)
        r.update(status="authorized", authorized=ok, label_payer=label_payer)
        return self._view(r)

    def reject_return(self, return_id: str, reason_codes: list[str], note: str = "") -> dict:
        r = self._ret(return_id)
        if r["status"] != "requested":
            raise ValueError(f"{r['id']} is {r['status']}; only requested returns can be rejected")
        codes = sorted({str(c).strip() for c in reason_codes})
        if not codes or any(c not in REJECT_CODES for c in codes):
            raise ValueError(f"give one or more reject codes: {', '.join(REJECT_CODES)}")
        r.update(status="rejected", reject_codes=codes, note=nfc(note))
        return self._view(r)

    def receive_return(self, return_id: str) -> dict:
        r = self._ret(return_id)
        if r["status"] != "authorized":
            raise ValueError(f"{r['id']} is {r['status']}; only authorized returns can be received")
        r["status"] = "received"
        return self._view(r)

    def record_inspection(self, return_id: str, sku: str, grade: str, note: str = "") -> dict:
        r = self._ret(return_id)
        if r["status"] != "received":
            raise ValueError(f"{r['id']} is {r['status']}; receive it before inspecting")
        sku = str(sku).strip()
        if sku not in r["authorized"]:
            raise ValueError(f"{sku!r} is not authorized on {r['id']}")
        if grade not in GRADES:
            raise ValueError(f"unknown grade {grade!r}; grades: {', '.join(GRADES)}")
        r["grades"][sku] = grade
        r.setdefault("inspection_notes", {})[sku] = nfc(note)
        return self._view(r)

    def _dispose(self, return_id, sku, qty, kind):
        r = self._ret(return_id)
        sku = str(sku).strip()
        if r["status"] != "received":
            raise ValueError(f"{r['id']} is {r['status']}; only received returns can be restocked or written off")
        if sku not in r["grades"]:
            raise ValueError(f"record the inspection grade of {sku!r} first")
        left = r["authorized"][sku] - r["restocked"].get(sku, 0) - r["written_off"].get(sku, 0)
        if isinstance(qty, bool) or int(qty) != qty or not 0 < int(qty) <= left:
            raise ValueError(f"quantity must be between 1 and {left} for {sku}")
        r[kind][sku] = r[kind].get(sku, 0) + int(qty)
        return r, sku, int(qty)

    def restock(self, return_id: str, sku: str, qty: int) -> dict:
        r, sku, qty = self._dispose(return_id, sku, qty, "restocked")
        self._stock(sku)["on_hand"] += qty
        return self._view(r)

    def write_off(self, return_id: str, sku: str, qty: int) -> dict:
        r, sku, qty = self._dispose(return_id, sku, qty, "written_off")
        self.db["writeoffs"].append({"sku": sku, "qty": qty, "reference": r["id"], "on": self.db["store"]["today"]})
        return self._view(r)

    def close_return(self, return_id: str) -> dict:
        r = self._ret(return_id)
        if r["status"] != "received":
            raise ValueError(f"{r['id']} is {r['status']}; only received returns can be closed")
        for sku, qty in r["authorized"].items():
            if r["restocked"].get(sku, 0) + r["written_off"].get(sku, 0) != qty:
                raise ValueError(f"{sku} still has units that are neither restocked nor written off")
        r["status"] = "closed"
        return self._view(r)

    def _claim_view(self, c):
        o = self._order(c["order_id"])
        src = next(x for x in o["lines"] if x["sku"] == c["sku"])
        return {"claim_id": c["id"], "order_id": c["order_id"], "customer_id": o["customer_id"], "sku": c["sku"],
                "name": src["name"], "units": c["units"], "ordered_qty": src["qty"], "line_net": src["net"],
                "damage": c["damage"], "delivered_on": o["delivered_on"], "reported_on": c["reported_on"],
                "customer_message": c["message"], "status": c["status"], "resolution": c["resolution"]}

    def list_claims(self, status: str = "") -> list:
        return [{"claim_id": c["id"], "order_id": c["order_id"], "reported_on": c["reported_on"], "status": c["status"]}
                for c in self.db["claims"] if not status or c["status"] == status]

    def get_claim(self, claim_id: str) -> dict:
        return self._claim_view(self._find("claims", "id", claim_id, "claim"))

    def resolve_claim(self, claim_id: str, resolution: str, note: str = "") -> dict:
        c = self._find("claims", "id", claim_id, "claim")
        if c["status"] != "open":
            raise ValueError(f"claim {c['id']} is already resolved")
        if resolution not in RESOLUTIONS:
            raise ValueError(f"unknown resolution {resolution!r}; resolutions: {', '.join(RESOLUTIONS)}")
        replaced = any(o["claim_id"] == c["id"] for o in self.db["orders"])
        refunded = any(x["reference"] == c["id"] and x["reason"] == "damage" for x in self.db["refunds"])
        if resolution == "replacement" and not replaced:
            raise ValueError("create the replacement order before resolving the claim as replacement")
        if resolution in ("refund", "partial-refund") and not refunded:
            raise ValueError("issue the damage refund before resolving the claim as a refund")
        if resolution == "declined" and (replaced or refunded):
            raise ValueError("this claim already has a refund or a replacement; it can't be declined")
        c.update(status="resolved", resolution=resolution, note=nfc(note))
        return self._claim_view(c)


# =================================================================== payments
class Payments(_Base):
    def _view(self, x):
        return {"payment_id": x["id"], "order_id": x["order_id"], "method": x["method"], "amount": x["amount"],
                "refunded": x["refunded"], "refundable": self.money.s(Decimal(x["amount"]) - Decimal(x["refunded"])),
                "captured_on": x["captured_on"]}

    def list_payments(self, order_id: str) -> list:
        o = self._order(order_id)
        return [self._view(x) for x in self.db["payments"] if x["order_id"] == o["id"]]

    def list_refunds(self, order_id: str) -> list:
        o = self._order(order_id)
        return [{k: r[k] for k in ("id", "payment_id", "amount", "reason", "reference", "promotion_codes", "on")}
                for r in self.db["refunds"] if r["order_id"] == o["id"]]

    def refund(self, payment_id: str, amount: float, reason: str, reference: str = "",
               promotion_codes: list[str] = []) -> dict:
        pay = self._find("payments", "id", payment_id, "payment")
        if reason not in REFUND_REASONS:
            raise ValueError(f"unknown reason {reason!r}; reasons: {', '.join(REFUND_REASONS)}")
        value = self.money.parse(amount, "refund amount")
        left = Decimal(pay["amount"]) - Decimal(pay["refunded"])
        if value > left:
            raise ValueError(f"{pay['id']} can take at most {self.money.s(left)} more in refunds (paid {pay['amount']}, "
                             f"refunded {pay['refunded']})")
        reference = str(reference).strip()
        codes = sorted({str(c).strip().upper() for c in promotion_codes})
        if reason == "return":
            r = self._find("returns", "id", reference, "return (give its id as reference)")
            if r["order_id"] != pay["order_id"]:
                raise ValueError(f"return {r['id']} belongs to {r['order_id']}, not {pay['order_id']}")
            if r["status"] != "received":
                raise ValueError(f"return {r['id']} is {r['status']}; refund it after it is received and before it is closed")
        elif reason == "damage":
            c = self._find("claims", "id", reference, "claim (give its id as reference)")
            if c["order_id"] != pay["order_id"] or c["status"] != "open":
                raise ValueError(f"claim {c['id']} is not an open claim on {pay['order_id']}")
        if reason == "price-adjustment":
            promos = [self._find("promotions", "code", c, "promotion") for c in codes]
            exclusive = [p["code"] for p in promos if p["exclusive"]]
            if exclusive and len(codes) > 1:
                raise ValueError(f"{exclusive[0]} is exclusive and can't be combined with other promotions")
        elif codes:
            raise ValueError("promotion_codes go only with a price-adjustment")
        pay["refunded"] = self.money.s(Decimal(pay["refunded"]) + value)
        row = {"id": self._next("RF", 8000), "payment_id": pay["id"], "order_id": pay["order_id"],
               "amount": self.money.s(value), "reason": reason, "reference": reference, "promotion_codes": codes,
               "on": self.db["store"]["today"]}
        self.db["refunds"].append(row)
        return {**row, "notice": f"refunded to {pay['method']}; this can't be undone"}


# ================================================================== endpoints
CATALOG_TOOLS = {
    "store_info": "Show the store's name, currency and its number of decimals, home country and today's date.",
    "list_categories": "List the product categories (id and display name).",
    "search_products": "Find products by words in the SKU, name or supplier item number, by category id, status (active or archived), flag (discontinued, final-sale, price-locked) or supplier id. Rows show price and unit cost.",
    "get_product": "Show one product: name, description, category, price, unit cost, weight in grams, status, flags and supplier item number.",
    "set_price": "Set the price of an active product (a plain number in the store currency).",
    "set_prices": "Set the prices of several active products at once: a map from SKU to new price. Nothing changes if any entry is invalid.",
    "set_status": "Set a product's status: active (on sale) or archived (delisted).",
    "set_flag": "Turn a product flag on or off: discontinued or final-sale.",
}
STOCK_TOOLS = {
    "get_stock": "Show stock records, optionally for some SKUs, a category or a supplier: on hand, committed to unshipped paid orders, available, on order, reorder point, target level, case pack, unit cost and supplier.",
    "list_suppliers": "List suppliers with their minimum order value and lead time.",
    "list_purchase_orders": "List purchase orders by status (submitted, received, cancelled) or supplier.",
    "get_purchase_order": "Show one purchase order with its lines.",
    "create_purchase_order": "Send a purchase order to a supplier: a map from SKU to quantity (whole cases only). It goes to the supplier at once.",
    "cancel_purchase_order_line": "Cancel the open line for one SKU on a submitted purchase order.",
}
ORDERS_TOOLS = {
    "find_customers": "Find customers by words in their name, email or id.",
    "get_customer": "Show a customer and their order ids.",
    "list_codes": "List order statuses, the statuses you can set by hand, hold reasons, and carriers with their services.",
    "list_orders": "List orders by status, customer, or placed date range (placed_from and placed_to, YYYY-MM-DD, inclusive).",
    "get_order": "Show an order: lines (unit price, line amount, net amount after discounts, weight), discounts applied, coupons the customer entered, shipping method and fee, total, ship and bill countries, shipment, delivery date, payments and refunds.",
    "ship_order": "Ship a paid or awaiting-stock order with a carrier and service. Takes the units off stock on hand and creates the tracking number.",
    "set_order_status": "Set a waiting order to awaiting-stock, on-hold (with a hold reason) or back to paid.",
    "create_replacement_order": "Create a free replacement order for units of a delivered order under a damage claim: a map from SKU to quantity. Needs enough available stock.",
}
PROMOTIONS_TOOLS = {
    "list_promotions": "List promotions by status (draft, scheduled, active, ended, paused) or those live on a date (active_on, YYYY-MM-DD).",
    "get_promotion": "Show one promotion by code.",
    "create_promotion": "Save a new promotion as a draft. kind: item-percent, item-fixed, order-percent or order-fixed; value is the percentage or the amount; starts and ends are dates (YYYY-MM-DD, inclusive); categories and skus limit item promotions (both empty = whole store); min_spend, max_discount (cap per order, empty = none), exclusive, priority (lower runs first), coupon (needs a code at checkout) and uses_per_customer (0 = no limit).",
    "update_promotion": "Change fields of a draft, scheduled or paused promotion. Fields left out stay as they are.",
    "activate_promotion": "Make a draft or paused promotion live; it runs on its dates.",
    "pause_promotion": "Pause a scheduled or active promotion.",
}
RETURNS_TOOLS = {
    "list_codes": "List return reasons, reject codes, inspection grades, label payers, damage levels and claim resolutions.",
    "list_returns": "List return requests by status (requested, authorized, rejected, received, closed) or order.",
    "get_return": "Show a return: order, delivery and request dates, lines (reason, opened, customer note, category, final sale, units ordered, line net amount), authorized units, label payer, grades and what was restocked or written off.",
    "authorize_return": "Authorize a requested return: a map from SKU to units, and who pays the return label (store or customer).",
    "reject_return": "Reject a requested return with one or more reject codes and an optional note to the customer.",
    "receive_return": "Mark an authorized return as received at the warehouse.",
    "record_inspection": "Record the inspection grade of a returned SKU, with an optional note.",
    "restock": "Put inspected returned units back into sellable stock.",
    "write_off": "Write off inspected returned units.",
    "close_return": "Close a received return once every unit is restocked or written off.",
    "list_claims": "List transit damage claims by status (open, resolved).",
    "get_claim": "Show a damage claim: order, SKU, damaged units, damage level, delivery and report dates, line net amount and the customer's message.",
    "resolve_claim": "Resolve an open damage claim: partial-refund, replacement, refund or declined, with an optional note.",
}
PAYMENTS_TOOLS = {
    "list_payments": "List the payments of an order: method, amount, refunded and still refundable.",
    "list_refunds": "List the refunds of an order.",
    "refund": "Refund an amount to one payment. reason: return (reference = return id), price-adjustment (list the promotion codes it is based on), damage (reference = claim id) or goodwill. Money goes back to the customer at once.",
}
READ_TOOLS = {"store_info", "list_categories", "search_products", "get_product", "get_stock", "list_suppliers",
              "list_purchase_orders", "get_purchase_order", "find_customers", "get_customer", "list_codes", "list_orders",
              "get_order", "list_promotions", "get_promotion", "list_returns", "get_return", "list_claims", "get_claim",
              "list_payments", "list_refunds"}
WRITE_TOOLS = {t for tools in (CATALOG_TOOLS, STOCK_TOOLS, ORDERS_TOOLS, PROMOTIONS_TOOLS, RETURNS_TOOLS, PAYMENTS_TOOLS)
               for t in tools} - READ_TOOLS


def endpoints_spec(store_name):
    return {
        "catalog": (Catalog, f"Product catalog of the online store {store_name}: categories, products, prices, costs, "
                             "status and flags.", CATALOG_TOOLS),
        "stock": (Stock, f"Stock and purchasing system of {store_name}: stock on hand, committed and available units, "
                         "reorder points, suppliers and purchase orders.", STOCK_TOOLS),
        "orders": (Orders, f"Order management of {store_name}: customers, orders, fulfillment and shipping, holds and "
                           "replacement orders.", ORDERS_TOOLS),
        "promotions": (Promotions, f"Promotion engine of {store_name}: automatic promotions and coupons, their rules "
                                   "and schedules.", PROMOTIONS_TOOLS),
        "returns": (Returns, f"Returns desk of {store_name}: return requests, authorization, receiving, inspection, "
                             "restock and write-off, and transit damage claims.", RETURNS_TOOLS),
        "payments": (Payments, f"Payments of {store_name}: captured payments per order and refunds to them.",
                     PAYMENTS_TOOLS),
    }


def systems(db):
    return {name: cls(db) for name, (cls, _, _) in endpoints_spec(db["store"]["name"]).items()}


def project(db):
    """判分读的投影：自然键 → 值。系统发的编号（新采购单、退款、补发单、运单号）不进键。名字与备注是自由文本，不进投影。"""
    out = {}
    for p in db["products"]:
        out[f"product/{p['sku']}/price"] = p["price"]
        out[f"product/{p['sku']}/status"] = p["status"]
        out[f"product/{p['sku']}/flags"] = sorted(p["flags"])
    for s in db["stock"]:
        out[f"stock/{s['sku']}/on_hand"] = s["on_hand"]
    on_order, po_count = {}, {}
    for po in db["purchase_orders"]:
        open_lines = [ln for ln in po["lines"] if ln["status"] == "open"]
        if po["status"] != "submitted" or not open_lines:
            continue
        po_count[po["supplier_id"]] = po_count.get(po["supplier_id"], 0) + 1
        for ln in open_lines:
            key = f"on-order/{po['supplier_id']}/{ln['sku']}"
            on_order[key] = on_order.get(key, 0) + ln["qty"]
    out.update(on_order)
    out.update({f"po-count/{k}": v for k, v in po_count.items()})
    replacements = {}
    for o in db["orders"]:
        if o["replacement_of"]:
            key = f"replacement/{o['replacement_of']}/{o['claim_id']}"
            replacements.setdefault(key, []).extend([ln["sku"], ln["qty"]] for ln in o["lines"])
            continue
        out[f"order/{o['id']}/status"] = [o["status"], o["hold_reason"]]
        if o["shipment"]:
            out[f"order/{o['id']}/shipment"] = [o["shipment"]["carrier"], o["shipment"]["service"]]
    out.update({k: sorted(v) for k, v in replacements.items()})
    for p in db["promotions"]:
        out[f"promotion/{p['code']}"] = {k: p[k] for k in ("kind", "value", "starts", "ends", "categories", "skus",
                                                           "min_spend", "max_discount", "exclusive", "priority", "coupon",
                                                           "uses_per_customer", "state")}
    refunds = {}
    for r in db["refunds"]:
        base = f"refund/{r['order_id']}/{r['payment_id']}/{r['reason']}/{r['reference']}"
        row = refunds.setdefault(base, [Decimal(0), set()])
        row[0] += Decimal(r["amount"])
        row[1].update(r["promotion_codes"])
    for base, (amount, codes) in refunds.items():
        out[f"{base}/amount"] = str(amount)
        if base.split("/")[3] == "price-adjustment":
            out[f"{base}/codes"] = sorted(codes)
    for r in db["returns"]:
        base = f"return/{r['id']}"
        out[f"{base}/status"] = r["status"]
        out[f"{base}/authorized"] = [r["authorized"], r["label_payer"]]
        out[f"{base}/reject"] = r["reject_codes"]
        for sku in sorted(set(r["grades"]) | set(r["restocked"]) | set(r["written_off"])):
            out[f"{base}/{sku}"] = [r["grades"].get(sku), r["restocked"].get(sku, 0), r["written_off"].get(sku, 0)]
    for c in db["claims"]:
        out[f"claim/{c['id']}"] = [c["status"], c["resolution"]]
    offs = {}
    for w in db["writeoffs"]:
        key = f"writeoff/{w['reference']}/{w['sku']}"
        offs[key] = offs.get(key, 0) + w["qty"]
    out.update(offs)
    return {k: json.dumps(v, sort_keys=True, ensure_ascii=False) for k, v in out.items()}


def load(state: Path):
    return json.loads((Path(state) / "shop.json").read_text(encoding="utf-8"))


def save(state: Path, db):
    (Path(state) / "shop.json").write_text(json.dumps(db, indent=1, ensure_ascii=False), encoding="utf-8")
