"""Finance Desk 世界的业务系统：我们写的一套小公司财务系统，挂成五个接入点。

状态是一个库 `books.json`，五套系统共用：`books`（科目、期间、凭证、客户与销售发票、供应商与账单）、`banking`
（银行流水：归类、核销、转复核）、`tax`（税码、按申报期列税务明细、申报）、`budget`（预算行、月度实际数、差异标记、
预测版本）、`audit`（底稿：总体、样本、测试结果、结论）。每个工具是某个系统类的一个方法：拒绝时抛 ValueError，
原文交给 agent。

系统自己守的规则：凭证借贷必须平衡；关账期间不能记账、不能改单据；损益科目必须带部门、资产负债科目不能带部门；
银行科目只能经银行流水记账；账单不能重复录入（供应商加账单号）；已申报的税期里不能再记、改带税码的单据；
同一期只能申报一次，申报不可撤回；预测只能写在已关账月份之后的月份、发布后不能改；底稿只能对总体里的项目
取样、只能对样本（或按门槛测试的总体）记结果，样本没测完不能下结论。其余规则（归类规则、税码选择、
预算口径、抽样计划、截止测试程序）只写在工作目录的文档里，由 agent 守，判分照生成器的参照解。

金额在库里一律存最小货币单位的整数（便士、分、日元、韩元……），工具收发的是带小数的货币金额。
判分只读 `project(db)`：用自然键（流水号、发票号、供应商加账单号、期间加科目加部门……），不用系统生成的编号。
"""

import inspect
import json
import unicodedata
from datetime import date
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path

BANK, AR, AP, OUTPUT_TAX, INPUT_TAX = "1000", "1100", "2100", "2200", "2210"
REVIEW_REASONS = ("owner", "over-limit", "conflict", "no-rule", "overpayment", "ambiguous", "mismatch", "no-match")
TAX_KINDS = ("rated", "zero", "exempt", "none", "reverse", "blocked")
DIRECTIONS = ("favourable", "unfavourable")
BASES = ("key", "mus")
RESULTS = {"mus": ("agreed", "reconciled", "supported", "exception"), "threshold": ("correct", "early", "late")}
EXCEPTION_CODES = ("returned-goods", "pricing-error", "not-delivered")
CONCLUSIONS = ("accepted", "not-accepted")


def nfc(text):
    return unicodedata.normalize("NFC", str(text)).strip()


def fold(text):
    """比较用：NFC 之后 casefold。中日韩与阿拉伯文没有大小写，casefold 对它们不起作用，不会改坏。"""
    return nfc(text).casefold()


def day(value, what="date"):
    try:
        return date.fromisoformat(str(value).strip()[:10])
    except ValueError:
        raise ValueError(f"{what} {value!r} is not a date; write YYYY-MM-DD") from None


def month_of(value):
    return day(value).isoformat()[:7]


def to_minor(value, decimals, what="amount"):
    if isinstance(value, bool):
        raise ValueError(f"{what} {value!r} is not a number")
    try:
        amount = Decimal(str(value).replace(",", "").replace(" ", "").strip())
    except InvalidOperation:
        raise ValueError(f"{what} {value!r} is not a number") from None
    if not amount.is_finite():
        raise ValueError(f"{what} {value!r} is not a number")
    if amount != amount.quantize(Decimal(1).scaleb(-decimals)):
        raise ValueError(f"{what} {value!r} has more than {decimals} decimal places for this currency")
    return int(amount.scaleb(decimals))


def show(minor, decimals):
    if minor is None:
        return None
    return int(minor) if decimals == 0 else float(Decimal(int(minor)).scaleb(-decimals))


def round_tax(value, mode):
    """value 是最小货币单位里的 Decimal；half-up 四舍五入，down 向零截去（日本、韩国的公司选的写法）。"""
    return int(value.quantize(Decimal(1), rounding=ROUND_DOWN if mode == "down" else ROUND_HALF_UP))


class _Base:
    def __init__(self, db):
        self.db = db

    # ----- 共用
    @property
    def dec(self):
        return self.db["meta"]["decimals"]

    def _m(self, value, what="amount"):
        return to_minor(value, self.dec, what)

    def _s(self, minor):
        return show(minor, self.dec)

    def _today(self):
        return day(self.db["meta"]["today"])

    def _account(self, code):
        code = nfc(code)
        acc = self.db["accounts"].get(code)
        if acc is None:
            raise ValueError(f"account {code!r} does not exist; list_accounts shows the chart of accounts")
        return code, acc

    def _department(self, code, acc, account_code):
        dept = nfc(code or "").upper()
        if acc["department"]:
            if not dept:
                raise ValueError(f"account {account_code} ({acc['name']}) needs a department")
            if dept not in self.db["departments"]:
                raise ValueError(f"department {dept!r} does not exist; known: {', '.join(self.db['departments'])}")
            return dept
        if dept:
            raise ValueError(f"account {account_code} ({acc['name']}) is a balance-sheet account and takes no department")
        return None

    def _period_open(self, when, what="this date"):
        period = month_of(when)
        status = self.db["periods"].get(period)
        if status is None:
            raise ValueError(f"there is no accounting period {period} for {what}")
        if status != "open":
            raise ValueError(f"accounting period {period} is closed; nothing can be posted or changed in it")
        return period

    def _vat_period_of(self, when):
        iso = day(when).isoformat()
        for pid, p in self.db["vat_periods"].items():
            if p["start"] <= iso <= p["end"]:
                return pid, p
        return None, None

    def _vat_unlocked(self, when, what):
        pid, p = self._vat_period_of(when)
        if p is not None and p["status"] == "filed":
            raise ValueError(f"{what} falls in tax period {pid}, which has been filed; it can no longer be changed")

    def _code(self, code, side):
        code = nfc(code).upper()
        tc = self.db["tax_codes"].get(code)
        if tc is None:
            raise ValueError(f"tax code {code!r} does not exist; list_tax_codes shows the codes")
        if not tc[side]:
            raise ValueError(f"tax code {code} cannot be used on {side}")
        return code, tc

    def _post(self, when, lines, source, ref, memo=""):
        """lines: [(account, department, signed amount in minor units)]，借正贷负。"""
        lines = [(a, d, int(x)) for a, d, x in lines if int(x) != 0]
        if len(lines) < 2:
            raise ValueError("a journal needs at least two lines with amounts")
        total = sum(x for _, _, x in lines)
        if total != 0:
            raise ValueError(f"debits and credits differ by {self._s(abs(total))}; the journal must balance")
        self._period_open(when)
        seq = self.db["meta"].setdefault("next_journal", 1)
        self.db["meta"]["next_journal"] = seq + 1
        jid = f"JE-{seq:05d}"
        self.db["journals"].append({"id": jid, "date": day(when).isoformat(), "source": source, "ref": ref,
                                    "memo": nfc(memo), "lines": [{"account": a, "department": d, "amount": x}
                                                                 for a, d, x in lines]})
        return jid

    def _drop_journal(self, jid):
        self.db["journals"] = [j for j in self.db["journals"] if j["id"] != jid]

    def _journal_view(self, j):
        return {"id": j["id"], "date": j["date"], "source": j["source"], "reference": j["ref"], "memo": j["memo"],
                "lines": [{"account": ln["account"], "department": ln["department"],
                           "debit": self._s(ln["amount"]) if ln["amount"] > 0 else 0,
                           "credit": self._s(-ln["amount"]) if ln["amount"] < 0 else 0} for ln in j["lines"]]}

    def _doc_tax(self, lines):
        """按单据、按税码合计净额后取一次整（各国的公司都选这种写法；日本是法定写法）。返回 (可抵扣或销项税, 反向征收税)。"""
        mode = self.db["meta"]["rounding"]
        nets = {}
        for ln in lines:
            nets[ln["tax_code"]] = nets.get(ln["tax_code"], 0) + ln["amount"]
        tax = rc = 0
        for code, net in sorted(nets.items()):
            tc = self.db["tax_codes"][code]
            amount = round_tax(Decimal(net) * Decimal(tc["rate"]), mode)
            if tc["kind"] == "rated":
                tax += amount
            elif tc["kind"] == "reverse":
                rc += amount
        return tax, rc


# ============================================================== books
class Books(_Base):
    def list_accounts(self) -> list:
        """List the chart of accounts: code, name, type, whether a department is required, and whether it is a control or bank account."""
        return [{"code": c, "name": a["name"], "type": a["type"], "needs_department": a["department"],
                 "control": a.get("control", False), "bank": a.get("bank", False)}
                for c, a in sorted(self.db["accounts"].items())]

    def list_departments(self) -> dict:
        """List the departments (code and name)."""
        return dict(self.db["departments"])

    def list_periods(self) -> dict:
        """List the monthly accounting periods (YYYY-MM) and whether each is open or closed. Today's date is included."""
        return {"today": self.db["meta"]["today"], "currency": self.db["meta"]["currency"],
                "periods": dict(sorted(self.db["periods"].items()))}

    def trial_balance(self, period: str, by_department: bool = False) -> list:
        """Show the movement on each account in one accounting period (YYYY-MM), from all posted journals. Debits are positive, credits negative. With by_department, split by department."""
        period = nfc(period)[:7]
        if period not in self.db["periods"]:
            raise ValueError(f"there is no accounting period {period}")
        sums = {}
        for j in self.db["journals"]:
            if j["date"][:7] != period:
                continue
            for ln in j["lines"]:
                key = (ln["account"], ln["department"] if by_department else None)
                sums[key] = sums.get(key, 0) + ln["amount"]
        rows = []
        for (acc, dept), amount in sorted(sums.items(), key=lambda kv: (kv[0][0], kv[0][1] or "")):
            if amount == 0:
                continue
            row = {"account": acc, "name": self.db["accounts"][acc]["name"], "amount": self._s(amount)}
            if by_department:
                row["department"] = dept
            rows.append(row)
        return rows

    def list_journals(self, date_from: str = "", date_to: str = "", account: str = "", source: str = "") -> list:
        """List posted journals between two dates (YYYY-MM-DD), optionally only those touching an account or from one source (manual, bank, invoice, bill, history, reversal)."""
        lo = day(date_from).isoformat() if date_from else "0000"
        hi = day(date_to).isoformat() if date_to else "9999"
        out = []
        for j in self.db["journals"]:
            if not lo <= j["date"] <= hi:
                continue
            if account and all(ln["account"] != nfc(account) for ln in j["lines"]):
                continue
            if source and j["source"] != nfc(source):
                continue
            out.append(self._journal_view(j))
        return out

    def get_journal(self, journal_id: str) -> dict:
        """Show one journal with its lines."""
        for j in self.db["journals"]:
            if j["id"] == nfc(journal_id).upper():
                return self._journal_view(j)
        raise ValueError(f"journal {journal_id!r} does not exist")

    def post_journal(self, date: str, lines: list[dict], memo: str = "", reverse_on: str = "") -> dict:
        """Post a manual journal. Each line is {"account", "debit" or "credit", "department"}; amounts in the currency with its decimals. Debits must equal credits. With reverse_on (YYYY-MM-DD, later than date), the system also posts the mirror journal on that date."""
        parsed = []
        for i, ln in enumerate(lines, 1):
            if not isinstance(ln, dict):
                raise ValueError(f"line {i} must be an object with account, debit or credit, and department")
            code, acc = self._account(ln.get("account", ""))
            if acc.get("bank"):
                raise ValueError(f"line {i}: the bank account {code} is posted only from the bank feed")
            dept = self._department(ln.get("department"), acc, code)
            debit = self._m(ln.get("debit") or 0, f"line {i} debit")
            credit = self._m(ln.get("credit") or 0, f"line {i} credit")
            if debit < 0 or credit < 0 or (debit > 0) == (credit > 0):
                raise ValueError(f"line {i} needs either a positive debit or a positive credit")
            parsed.append((code, dept, debit - credit))
        when = day(date)
        if reverse_on:
            back = day(reverse_on, "reverse_on")
            if back <= when:
                raise ValueError("reverse_on must be later than the journal date")
            self._period_open(back, "the reversal date")
        jid = self._post(when, parsed, "manual", "", memo)
        out = {"journal": jid}
        if reverse_on:
            out["reversal"] = self._post(day(reverse_on), [(a, d, -x) for a, d, x in parsed], "reversal", jid,
                                         f"Reversal of {jid}")
        return out

    def reverse_journal(self, journal_id: str, date: str) -> dict:
        """Reverse a manual journal by posting its mirror on a date (YYYY-MM-DD) in an open period."""
        jid = nfc(journal_id).upper()
        j = next((x for x in self.db["journals"] if x["id"] == jid), None)
        if j is None:
            raise ValueError(f"journal {journal_id!r} does not exist")
        if j["source"] not in ("manual", "reversal"):
            raise ValueError(f"journal {jid} comes from a {j['source']} document; change the document instead")
        return {"journal": self._post(day(date), [(ln["account"], ln["department"], -ln["amount"]) for ln in j["lines"]],
                                      "reversal", jid, f"Reversal of {jid}")}

    # ----- 客户与发票
    def list_customers(self, name: str = "") -> list:
        """List customers (id, name, country, tax id), optionally those whose name contains some text."""
        q = fold(name)
        return [{"id": cid, **c} for cid, c in self.db["customers"].items() if q in fold(c["name"])]

    def list_suppliers(self, name: str = "") -> list:
        """List suppliers (id, name, country, tax id), optionally those whose name contains some text."""
        q = fold(name)
        return [{"id": sid, **s} for sid, s in self.db["suppliers"].items() if q in fold(s["name"])]

    def _inv(self, invoice_id):
        inv = self.db["invoices"].get(nfc(invoice_id).upper())
        if inv is None:
            raise ValueError(f"invoice {invoice_id!r} does not exist")
        return inv

    def _inv_view(self, inv, full=True):
        view = {"id": inv["id"], "customer": inv["customer"], "customer_name": self.db["customers"][inv["customer"]]["name"],
                "date": inv["date"], "status": inv["status"], "net": self._s(sum(ln["amount"] for ln in inv["lines"])),
                "tax": self._s(inv["tax"]) if inv["status"] == "posted" else None,
                "total": self._s(inv["total"]) if inv["status"] == "posted" else None,
                "paid": self._s(inv["paid"]),
                "open_balance": self._s(inv["total"] - inv["paid"]) if inv["status"] == "posted" else None}
        if inv.get("note"):
            view["note"] = inv["note"]
        if full:
            view["ship_to"] = inv.get("ship_to")
            view["lines"] = [{"line": ln["line"], "description": ln["description"], "product_group": ln.get("group"),
                              "account": ln["account"], "department": ln["department"], "net": self._s(ln["amount"]),
                              "tax_code": ln["tax_code"]} for ln in inv["lines"]]
        return view

    def list_invoices(self, status: str = "", customer_id: str = "", date_from: str = "", date_to: str = "",
                      open_only: bool = False) -> list:
        """List sales invoices by status (draft, posted), customer, invoice dates, or only posted invoices with an open balance."""
        lo = day(date_from).isoformat() if date_from else "0000"
        hi = day(date_to).isoformat() if date_to else "9999"
        out = []
        for inv in self.db["invoices"].values():
            if status and inv["status"] != nfc(status).lower():
                continue
            if customer_id and inv["customer"] != nfc(customer_id).upper():
                continue
            if not lo <= inv["date"] <= hi:
                continue
            if open_only and (inv["status"] != "posted" or inv["total"] == inv["paid"]):
                continue
            out.append(self._inv_view(inv, full=False))
        return out

    def get_invoice(self, invoice_id: str) -> dict:
        """Show a sales invoice with its lines, product groups, ship-to address and any note."""
        return self._inv_view(self._inv(invoice_id))

    def post_invoice(self, invoice_id: str, tax_codes: dict[str, str]) -> dict:
        """Post a draft sales invoice. tax_codes gives the tax code for every line, keyed by line number ("1", "2", …). The system computes the tax per invoice and code, debits receivables and credits sales and output tax."""
        inv = self._inv(invoice_id)
        if inv["status"] != "draft":
            raise ValueError(f"invoice {inv['id']} is already posted")
        self._period_open(inv["date"], f"invoice {inv['id']}")
        self._vat_unlocked(inv["date"], f"invoice {inv['id']}")
        codes = {str(k).strip(): v for k, v in (tax_codes or {}).items()}
        missing = [str(ln["line"]) for ln in inv["lines"] if str(ln["line"]) not in codes]
        if missing:
            raise ValueError(f"tax codes are missing for line(s) {', '.join(missing)}")
        extra = sorted(set(codes) - {str(ln["line"]) for ln in inv["lines"]})
        if extra:
            raise ValueError(f"invoice {inv['id']} has no line(s) {', '.join(extra)}")
        chosen = {str(ln["line"]): self._code(codes[str(ln["line"])], "sales")[0] for ln in inv["lines"]}
        for ln in inv["lines"]:
            ln["tax_code"] = chosen[str(ln["line"])]
        tax, _ = self._doc_tax(inv["lines"])
        total = sum(ln["amount"] for ln in inv["lines"]) + tax
        lines = [(AR, None, total)] + [(ln["account"], ln["department"], -ln["amount"]) for ln in inv["lines"]]
        lines.append((OUTPUT_TAX, None, -tax))
        inv["journal"] = self._post(inv["date"], lines, "invoice", inv["id"], f"Invoice {inv['id']}")
        inv.update(status="posted", tax=tax, total=total)
        return self._inv_view(inv)

    def reopen_invoice(self, invoice_id: str) -> dict:
        """Take a posted, unpaid invoice back to draft (its journal is removed) so it can be posted again."""
        inv = self._inv(invoice_id)
        if inv["status"] != "posted":
            raise ValueError(f"invoice {inv['id']} is not posted")
        if inv["paid"]:
            raise ValueError(f"invoice {inv['id']} has payments against it")
        self._period_open(inv["date"], f"invoice {inv['id']}")
        self._vat_unlocked(inv["date"], f"invoice {inv['id']}")
        self._drop_journal(inv["journal"])
        for ln in inv["lines"]:
            ln["tax_code"] = None
        inv.update(status="draft", tax=0, total=0, journal=None)
        return self._inv_view(inv)

    # ----- 供应商账单
    def _bill(self, bill_id):
        bill = self.db["bills"].get(nfc(bill_id).upper())
        if bill is None:
            raise ValueError(f"bill {bill_id!r} does not exist")
        return bill

    def _bill_view(self, b, full=True):
        view = {"id": b["id"], "supplier": b["supplier"], "supplier_name": self.db["suppliers"][b["supplier"]]["name"],
                "bill_number": b["number"], "date": b["date"], "tax": self._s(b["tax"]),
                "reverse_charge_tax": self._s(b["rc_tax"]), "total": self._s(b["total"]), "paid": self._s(b["paid"]),
                "open_balance": self._s(b["total"] - b["paid"])}
        if full:
            view["lines"] = [{"line": ln["line"], "description": ln["description"], "account": ln["account"],
                              "department": ln["department"], "amount": self._s(ln["amount"]),
                              "tax_code": ln["tax_code"]} for ln in b["lines"]]
        return view

    def _bill_lines(self, lines):
        parsed = []
        for i, ln in enumerate(lines, 1):
            if not isinstance(ln, dict):
                raise ValueError(f"line {i} must be an object with account, department, amount and tax_code")
            code, acc = self._account(ln.get("account", ""))
            if acc.get("bank") or acc.get("control"):
                raise ValueError(f"line {i}: account {code} cannot be used on a bill line")
            dept = self._department(ln.get("department"), acc, code)
            amount = self._m(ln.get("amount"), f"line {i} amount")
            if amount <= 0:
                raise ValueError(f"line {i}: the amount must be positive")
            tax_code, _ = self._code(ln.get("tax_code", ""), "purchases")
            parsed.append({"line": i, "description": nfc(ln.get("description", "")), "account": code,
                           "department": dept, "amount": amount, "tax_code": tax_code})
        if not parsed:
            raise ValueError("a bill needs at least one line")
        return parsed

    def _book_bill(self, b):
        tax, rc = self._doc_tax(b["lines"])
        total = sum(ln["amount"] for ln in b["lines"]) + tax
        lines = [(ln["account"], ln["department"], ln["amount"]) for ln in b["lines"]]
        lines += [(INPUT_TAX, None, tax + rc), (OUTPUT_TAX, None, -rc), (AP, None, -total)]
        b.update(tax=tax, rc_tax=rc, total=total)
        b["journal"] = self._post(b["date"], lines, "bill", b["id"], f"Bill {b['number']}")

    def list_bills(self, supplier_id: str = "", date_from: str = "", date_to: str = "", open_only: bool = False) -> list:
        """List supplier bills by supplier, bill dates, or only bills with an open balance."""
        lo = day(date_from).isoformat() if date_from else "0000"
        hi = day(date_to).isoformat() if date_to else "9999"
        return [self._bill_view(b, full=False) for b in self.db["bills"].values()
                if (not supplier_id or b["supplier"] == nfc(supplier_id).upper()) and lo <= b["date"] <= hi
                and (not open_only or b["total"] > b["paid"])]

    def get_bill(self, bill_id: str) -> dict:
        """Show a supplier bill with its lines."""
        return self._bill_view(self._bill(bill_id))

    def create_bill(self, supplier_id: str, bill_number: str, bill_date: str, lines: list[dict]) -> dict:
        """Enter a supplier bill. Each line is {"description", "account", "department", "amount", "tax_code"}; amount is the line amount before tax (for a code with non-recoverable tax, enter the amount including the tax). The system computes recoverable and reverse-charge tax per bill and code."""
        sid = nfc(supplier_id).upper()
        if sid not in self.db["suppliers"]:
            raise ValueError(f"supplier {supplier_id!r} does not exist; list_suppliers finds suppliers by name")
        number = nfc(bill_number)
        if not number:
            raise ValueError("the bill number is required")
        for b in self.db["bills"].values():
            if b["supplier"] == sid and fold(b["number"]) == fold(number):
                raise ValueError(f"bill {number} from supplier {sid} is already entered as {b['id']}")
        when = day(bill_date, "bill_date")
        self._period_open(when, "the bill date")
        self._vat_unlocked(when, "the bill date")
        seq = self.db["meta"].setdefault("next_bill", 1)
        self.db["meta"]["next_bill"] = seq + 1
        b = {"id": f"BILL-{seq:04d}", "supplier": sid, "number": number, "date": when.isoformat(),
             "lines": self._bill_lines(lines), "tax": 0, "rc_tax": 0, "total": 0, "paid": 0, "journal": None}
        self._book_bill(b)
        self.db["bills"][b["id"]] = b
        return self._bill_view(b)

    def _changeable(self, b):
        if b["paid"]:
            raise ValueError(f"bill {b['id']} has payments against it")
        self._period_open(b["date"], f"bill {b['id']}")
        self._vat_unlocked(b["date"], f"bill {b['id']}")

    def update_bill_line(self, bill_id: str, line_no: int, tax_code: str, amount: float, account: str = "",
                         department: str = "") -> dict:
        """Change the tax code and amount (and optionally the account and department) of one line of an unpaid bill in an open period. The bill's journal is re-posted."""
        b = self._bill(bill_id)
        self._changeable(b)
        ln = next((x for x in b["lines"] if x["line"] == int(line_no)), None)
        if ln is None:
            raise ValueError(f"bill {b['id']} has no line {line_no}")
        new = self._bill_lines([{"description": ln["description"], "account": account or ln["account"],
                                 "department": department if (account or department) else ln["department"],
                                 "amount": amount, "tax_code": tax_code}])[0]
        new["line"] = ln["line"]
        self._drop_journal(b["journal"])
        b["lines"] = [new if x is ln else x for x in b["lines"]]
        self._book_bill(b)
        return self._bill_view(b)

    def delete_bill(self, bill_id: str) -> dict:
        """Delete an unpaid bill in an open period, with its journal."""
        b = self._bill(bill_id)
        self._changeable(b)
        self._drop_journal(b["journal"])
        del self.db["bills"][b["id"]]
        return {"deleted": b["id"]}


# ============================================================== banking
class Banking(_Base):
    def _txn(self, transaction_id):
        t = self.db["feed"].get(nfc(transaction_id).upper())
        if t is None:
            raise ValueError(f"bank transaction {transaction_id!r} does not exist")
        return t

    def _view(self, t):
        view = {"id": t["id"], "bank_account": t["bank"], "date": t["date"], "description": t["description"],
                "amount": self._s(t["amount"]), "status": t["status"]}
        if t["status"] == "categorized":
            p = t["posting"]
            view["posting"] = {"account": p["account"], "department": p["department"], "tax_code": p["tax_code"],
                               "net": self._s(p["net"]), "tax": self._s(p["tax"])}
        if t["status"] == "matched":
            view["allocations"] = [{"document": d, "amount": self._s(a)} for d, a in t["allocations"]]
            if t.get("fee"):
                f = t["fee"]
                view["fee"] = {"account": f["account"], "department": f["department"], "tax_code": f["tax_code"],
                               "amount": self._s(f["amount"])}
        if t["status"] == "review":
            view["review"] = {"reason": t["review"]["reason"], "note": t["review"]["note"]}
        return view

    def list_bank_accounts(self) -> list:
        """List the company's bank accounts and the ledger account each one posts to."""
        return [{"id": k, **v} for k, v in self.db["bank_accounts"].items()]

    def list_transactions(self, bank_account: str, status: str = "", date_from: str = "", date_to: str = "") -> list:
        """List bank-feed transactions of a bank account, by status (unreviewed, categorized, matched, review) and dates. Positive amounts are money in, negative money out."""
        bank = nfc(bank_account).upper()
        if bank not in self.db["bank_accounts"]:
            raise ValueError(f"bank account {bank_account!r} does not exist")
        lo = day(date_from).isoformat() if date_from else "0000"
        hi = day(date_to).isoformat() if date_to else "9999"
        return [self._view(t) for t in sorted(self.db["feed"].values(), key=lambda x: (x["date"], x["id"]))
                if t["bank"] == bank and (not status or t["status"] == nfc(status).lower()) and lo <= t["date"] <= hi]

    def get_transaction(self, transaction_id: str) -> dict:
        """Show one bank-feed transaction."""
        return self._view(self._txn(transaction_id))

    def _open(self, t):
        if t["status"] != "unreviewed":
            raise ValueError(f"transaction {t['id']} is already {t['status']}; undo it first to change it")
        self._period_open(t["date"], f"transaction {t['id']}")

    def _split(self, gross, code):
        """毛额拆成净额与税额：税额 = 毛额 × 税率 /（1 + 税率），按公司的取整写法。"""
        tc = self.db["tax_codes"][code]
        if tc["kind"] != "rated":
            return gross, 0
        rate = Decimal(tc["rate"])
        tax = round_tax(Decimal(gross) * rate / (1 + rate), self.db["meta"]["rounding"])
        return gross - tax, tax

    def categorize(self, transaction_id: str, account: str, tax_code: str, department: str = "") -> dict:
        """Categorize an unreviewed bank transaction to an account with a tax code (and a department where the account needs one). Tax is split out of the bank amount; the journal is posted on the transaction date."""
        t = self._txn(transaction_id)
        self._open(t)
        self._vat_unlocked(t["date"], f"transaction {t['id']}")
        code, acc = self._account(account)
        if acc.get("bank") or acc.get("control"):
            raise ValueError(f"account {code} cannot be used to categorize; use match for invoices and bills")
        dept = self._department(department, acc, code)
        side = "sales" if acc["type"] == "revenue" else "purchases"
        tax_code, tc = self._code(tax_code, side)
        if tc["kind"] == "reverse":
            raise ValueError("reverse charge applies only to supplier bills")
        gross = abs(t["amount"])
        net, tax = self._split(gross, tax_code)
        sign = 1 if t["amount"] < 0 else -1  # 钱出去：借科目；钱进来：贷科目
        tax_acc = OUTPUT_TAX if side == "sales" else INPUT_TAX
        jid = self._post(t["date"], [(code, dept, sign * net), (tax_acc, None, sign * tax), (BANK, None, t["amount"])],
                         "bank", t["id"], t["description"])
        t.update(status="categorized", journal=jid,
                 posting={"account": code, "department": dept, "tax_code": tax_code, "net": net, "tax": tax, "side": side})
        return self._view(t)

    def match(self, transaction_id: str, allocations: list[dict], fee_amount: float = 0, fee_account: str = "",
              fee_department: str = "", fee_tax_code: str = "") -> dict:
        """Match a bank transaction to open documents. allocations is a list of {"document", "amount"}: money in goes to posted sales invoices (INV-…), money out to supplier bills (BILL-…). For a payout net of a processor fee, give fee_amount with the fee's account, department and tax code; the allocations then add up to the bank amount plus the fee."""
        t = self._txn(transaction_id)
        self._open(t)
        if not allocations:
            raise ValueError("give at least one allocation")
        inflow = t["amount"] > 0
        fee = self._m(fee_amount or 0, "fee_amount")
        if fee < 0:
            raise ValueError("fee_amount cannot be negative")
        if fee and not inflow:
            raise ValueError("a fee can only be taken out of money coming in")
        parsed, seen = [], set()
        for i, a in enumerate(allocations, 1):
            if not isinstance(a, dict):
                raise ValueError(f"allocation {i} must be an object with document and amount")
            doc_id = nfc(a.get("document", "")).upper()
            if doc_id in seen:
                raise ValueError(f"document {doc_id} appears twice")
            seen.add(doc_id)
            amount = self._m(a.get("amount"), f"allocation {i} amount")
            if amount <= 0:
                raise ValueError(f"allocation {i}: the amount must be positive")
            if inflow:
                doc = self.db["invoices"].get(doc_id)
                if doc is None or doc["status"] != "posted":
                    raise ValueError(f"{doc_id!r} is not a posted sales invoice; money in can only be matched to invoices")
            else:
                doc = self.db["bills"].get(doc_id)
                if doc is None:
                    raise ValueError(f"{doc_id!r} is not a supplier bill; money out can only be matched to bills")
            if amount > doc["total"] - doc["paid"]:
                raise ValueError(f"{doc_id} has an open balance of {self._s(doc['total'] - doc['paid'])}; "
                                 f"{self._s(amount)} is more than that")
            parsed.append((doc_id, doc, amount))
        applied = sum(x for _, _, x in parsed)
        if applied - fee != abs(t["amount"]):
            raise ValueError(f"allocations {self._s(applied)} minus fee {self._s(fee)} do not equal the bank amount "
                             f"{self._s(abs(t['amount']))}")
        fee_rec = None
        if inflow:
            lines = [(BANK, None, t["amount"]), (AR, None, -applied)]
            if fee:
                code, acc = self._account(fee_account)
                if acc.get("bank") or acc.get("control") or acc["type"] != "expense":
                    raise ValueError(f"fee account {code} must be an expense account")
                dept = self._department(fee_department, acc, code)
                tax_code, tc = self._code(fee_tax_code, "purchases")
                if tc["kind"] == "reverse":
                    raise ValueError("reverse charge applies only to supplier bills")
                self._vat_unlocked(t["date"], f"transaction {t['id']}")
                net, tax = self._split(fee, tax_code)
                lines += [(code, dept, net), (INPUT_TAX, None, tax)]
                fee_rec = {"account": code, "department": dept, "tax_code": tax_code, "amount": fee, "net": net, "tax": tax}
        else:
            lines = [(BANK, None, t["amount"]), (AP, None, applied)]
        jid = self._post(t["date"], lines, "bank", t["id"], t["description"])
        for _, doc, amount in parsed:
            doc["paid"] += amount
        t.update(status="matched", journal=jid, allocations=[(d, x) for d, _, x in parsed], fee=fee_rec)
        return self._view(t)

    def send_to_review(self, transaction_id: str, reason: str, note: str = "") -> dict:
        """Send an unreviewed bank transaction to a person for review with a reason code (list_review_reasons) and a note. Nothing is posted."""
        t = self._txn(transaction_id)
        self._open(t)
        reason = nfc(reason).lower()
        if reason not in REVIEW_REASONS:
            raise ValueError(f"reason {reason!r} is not one of {', '.join(REVIEW_REASONS)}")
        t.update(status="review", review={"reason": reason, "note": nfc(note)})
        return self._view(t)

    def undo(self, transaction_id: str) -> dict:
        """Take a categorized, matched or reviewed transaction back to unreviewed; its journal and document payments are removed."""
        t = self._txn(transaction_id)
        if t["status"] == "unreviewed":
            raise ValueError(f"transaction {t['id']} is unreviewed already")
        if t["status"] in ("categorized", "matched"):
            self._period_open(t["date"], f"transaction {t['id']}")
            if t["status"] == "categorized" or t.get("fee"):
                self._vat_unlocked(t["date"], f"transaction {t['id']}")
            self._drop_journal(t["journal"])
            for doc_id, amount in t.get("allocations") or []:
                (self.db["invoices"].get(doc_id) or self.db["bills"][doc_id])["paid"] -= amount
        for k in ("posting", "allocations", "fee", "review", "journal"):
            t.pop(k, None)
        t["status"] = "unreviewed"
        return self._view(t)

    def list_review_reasons(self) -> list:
        """List the reason codes for sending a transaction to review."""
        return list(REVIEW_REASONS)


# ============================================================== tax
class Tax(_Base):
    def list_tax_codes(self) -> list:
        """List the tax codes: rate, kind (rated, zero, exempt, none, reverse, blocked), and whether each is used on sales and on purchases."""
        return [{"code": c, "label": t["label"], "rate": t["rate"], "kind": t["kind"], "sales": t["sales"],
                 "purchases": t["purchases"]} for c, t in self.db["tax_codes"].items()]

    def list_return_periods(self) -> list:
        """List the tax return periods with dates, due date and status (open, filed)."""
        return [{"period": k, "start": p["start"], "end": p["end"], "due": p["due"], "status": p["status"]}
                for k, p in self.db["vat_periods"].items()]

    def _period(self, period):
        p = self.db["vat_periods"].get(nfc(period).upper())
        if p is None:
            raise ValueError(f"tax period {period!r} does not exist; list_return_periods shows them")
        return nfc(period).upper(), p

    def tax_transactions(self, period: str) -> list:
        """List the taxed lines of every posted document dated in a tax return period: sales invoices, supplier bills and categorized or fee-bearing bank transactions, totalled per document and tax code (net and tax). reverse_charge_tax is the tax the company accounts for itself."""
        _, p = self._period(period)
        rows = []

        def add(source, doc, when, side, lines, tax_by_code):
            nets = {}
            for code, net in lines:
                nets[code] = nets.get(code, 0) + net
            for code in sorted(nets):
                tax, rc = tax_by_code.get(code, (0, 0))
                rows.append({"source": source, "document": doc, "date": when, "side": side, "tax_code": code,
                             "net": self._s(nets[code]), "tax": self._s(tax), "reverse_charge_tax": self._s(rc)})

        def per_code(lines):
            mode, out, nets = self.db["meta"]["rounding"], {}, {}
            for code, net in lines:
                nets[code] = nets.get(code, 0) + net
            for code, net in nets.items():
                tc = self.db["tax_codes"][code]
                amount = round_tax(Decimal(net) * Decimal(tc["rate"]), mode)
                out[code] = (amount, 0) if tc["kind"] == "rated" else (0, amount) if tc["kind"] == "reverse" else (0, 0)
            return out

        inside = lambda d: p["start"] <= d <= p["end"]
        for inv in self.db["invoices"].values():
            if inv["status"] == "posted" and inside(inv["date"]):
                lines = [(ln["tax_code"], ln["amount"]) for ln in inv["lines"]]
                add("invoice", inv["id"], inv["date"], "sales", lines, per_code(lines))
        for b in self.db["bills"].values():
            if inside(b["date"]):
                lines = [(ln["tax_code"], ln["amount"]) for ln in b["lines"]]
                add("bill", b["id"], b["date"], "purchases", lines, per_code(lines))
        for t in sorted(self.db["feed"].values(), key=lambda x: x["id"]):
            if not inside(t["date"]):
                continue
            if t["status"] == "categorized":
                q = t["posting"]
                sign = -1 if (t["amount"] > 0) == (q["side"] == "purchases") else 1
                add("bank", t["id"], t["date"], q["side"], [(q["tax_code"], sign * q["net"])],
                    {q["tax_code"]: (sign * q["tax"], 0)})
            elif t["status"] == "matched" and t.get("fee"):
                f = t["fee"]
                add("bank", t["id"], t["date"], "purchases", [(f["tax_code"], f["net"])], {f["tax_code"]: (f["tax"], 0)})
        return sorted(rows, key=lambda r: (r["date"], r["document"], r["tax_code"]))

    def file_return(self, period: str, output_tax: float, input_tax: float, net_tax: float, sales_value: float,
                    purchases_value: float) -> dict:
        """File the tax return for a period with its five figures. Filing is final: it cannot be withdrawn, and documents dated in the period can no longer be posted or changed."""
        pid, p = self._period(period)
        if p["status"] == "filed":
            raise ValueError(f"the return for {pid} was filed on {p['filed_on']}")
        if self._today().isoformat() <= p["end"]:
            raise ValueError(f"tax period {pid} has not ended yet")
        figures = {"output_tax": self._m(output_tax, "output_tax"), "input_tax": self._m(input_tax, "input_tax"),
                   "net_tax": self._m(net_tax, "net_tax"), "sales_value": self._m(sales_value, "sales_value"),
                   "purchases_value": self._m(purchases_value, "purchases_value")}
        if figures["output_tax"] - figures["input_tax"] != figures["net_tax"]:
            raise ValueError("net_tax must equal output_tax minus input_tax")
        p.update(status="filed", filed_on=self._today().isoformat(), figures=figures)
        return self.get_return(pid)

    def get_return(self, period: str) -> dict:
        """Show a tax return period and, once filed, the figures filed."""
        pid, p = self._period(period)
        out = {"period": pid, "status": p["status"], "start": p["start"], "end": p["end"], "due": p["due"]}
        if p["status"] == "filed":
            out["filed_on"] = p["filed_on"]
            out["figures"] = {k: self._s(v) for k, v in p["figures"].items()}
        return out


# ============================================================== budget
class Budget(_Base):
    @property
    def b(self):
        return self.db["budget"]

    def _line(self, line_id):
        lid = nfc(line_id).upper()
        if lid not in self.b["lines"]:
            raise ValueError(f"budget line {line_id!r} does not exist; list_lines shows them")
        return lid, self.b["lines"][lid]

    def _version(self, version):
        vid = nfc(version).upper()
        if vid not in self.b["versions"]:
            raise ValueError(f"version {version!r} does not exist; known: {', '.join(self.b['versions'])}")
        return vid, self.b["versions"][vid]

    def _month(self, month):
        m = nfc(month)[:7]
        try:
            date.fromisoformat(m + "-01")
        except ValueError:
            raise ValueError(f"month {month!r} must be written YYYY-MM") from None
        if not m.startswith(self.b["year"]):
            raise ValueError(f"month {m} is outside the budget year {self.b['year']}")
        return m

    def list_lines(self) -> list:
        """List the budget lines: id, name, department and kind (revenue or expense)."""
        return [{"id": k, **v} for k, v in self.b["lines"].items()]

    def list_versions(self) -> list:
        """List the budget and forecast versions with their status (locked, draft, published) and the last month of actuals."""
        return [{"version": k, "name": v["name"], "status": v["status"], "actuals_through": v.get("actuals_through")}
                for k, v in self.b["versions"].items()]

    def get_line(self, line_id: str, version: str = "BUDGET") -> dict:
        """Show a budget line month by month: the values of a version, the actuals loaded and any variance flags."""
        lid, line = self._line(line_id)
        vid, ver = self._version(version)
        return {"id": lid, **line, "version": vid,
                "values": {m: self._s(x) for m, x in sorted(ver["values"].get(lid, {}).items())},
                "actuals": {m: self._s(x) for m, x in sorted(self.b["actuals"].get(lid, {}).items())},
                "flags": {m: dict(f) for m, f in sorted(self.b["flags"].get(lid, {}).items())}}

    def set_actual(self, line_id: str, month: str, amount: float) -> dict:
        """Load the actual amount of a budget line for a closed month (YYYY-MM). Revenue and expense are both entered as positive amounts in their normal direction."""
        lid, _ = self._line(line_id)
        m = self._month(month)
        if m > self.b["closed_through"]:
            raise ValueError(f"{m} is not closed yet; actuals can be loaded up to {self.b['closed_through']}")
        self.b["actuals"].setdefault(lid, {})[m] = self._m(amount)
        return {"line": lid, "month": m, "actual": self._s(self.b["actuals"][lid][m])}

    def variance_report(self, month: str) -> list:
        """Budget against actual for one month, for every line: budget, actual loaded (null if not loaded), variance (actual minus budget)."""
        m = self._month(month)
        rows = []
        for lid, line in self.b["lines"].items():
            budget = self.b["versions"]["BUDGET"]["values"].get(lid, {}).get(m, 0)
            actual = self.b["actuals"].get(lid, {}).get(m)
            rows.append({"line": lid, "name": line["name"], "kind": line["kind"], "budget": self._s(budget),
                         "actual": self._s(actual), "variance": None if actual is None else self._s(actual - budget),
                         "flag": self.b["flags"].get(lid, {}).get(m, {}).get("direction")})
        return rows

    def flag_variance(self, line_id: str, month: str, direction: str, comment: str = "") -> dict:
        """Flag the variance of a line in a month as favourable or unfavourable, with a comment. The month's actual must be loaded."""
        lid, _ = self._line(line_id)
        m = self._month(month)
        if m not in self.b["actuals"].get(lid, {}):
            raise ValueError(f"load the actual for {lid} in {m} before flagging it")
        direction = nfc(direction).lower()
        if direction not in DIRECTIONS:
            raise ValueError(f"direction must be one of {', '.join(DIRECTIONS)}")
        self.b["flags"].setdefault(lid, {})[m] = {"direction": direction, "comment": nfc(comment)}
        return {"line": lid, "month": m, "flag": direction}

    def clear_flag(self, line_id: str, month: str) -> dict:
        """Remove the variance flag of a line in a month."""
        lid, _ = self._line(line_id)
        m = self._month(month)
        if m not in self.b["flags"].get(lid, {}):
            raise ValueError(f"{lid} has no flag in {m}")
        del self.b["flags"][lid][m]
        return {"line": lid, "month": m, "flag": None}

    def set_forecast(self, version: str, line_id: str, amounts: dict[str, float]) -> dict:
        """Set forecast values of a line in a draft version, keyed by month (YYYY-MM). Only months after the version's last month of actuals can be set."""
        vid, ver = self._version(version)
        if ver["status"] != "draft":
            raise ValueError(f"version {vid} is {ver['status']} and cannot be changed")
        lid, _ = self._line(line_id)
        if not amounts:
            raise ValueError("give at least one month")
        parsed = {}
        for month, amount in amounts.items():
            m = self._month(month)
            if m <= ver["actuals_through"]:
                raise ValueError(f"{m} holds actuals in {vid}; only months after {ver['actuals_through']} can be forecast")
            parsed[m] = self._m(amount, f"amount for {m}")
        ver["values"].setdefault(lid, {}).update(parsed)
        return {"version": vid, "line": lid, "values": {m: self._s(x) for m, x in sorted(ver["values"][lid].items())}}

    def publish(self, version: str) -> dict:
        """Publish a draft forecast version. Publishing is final: the version becomes read-only and is shared with management."""
        vid, ver = self._version(version)
        if ver["status"] != "draft":
            raise ValueError(f"version {vid} is {ver['status']}")
        ver["status"] = "published"
        return {"version": vid, "status": "published"}


# ============================================================== audit
class Audit(_Base):
    def _wp(self, wp_id):
        wid = nfc(wp_id).upper()
        wp = self.db["audit"].get(wid)
        if wp is None:
            raise ValueError(f"working paper {wp_id!r} does not exist")
        return wid, wp

    def _open(self, wid, wp):
        if wp["status"] != "open":
            raise ValueError(f"working paper {wid} is concluded and locked")

    def _item(self, wp, item_id):
        iid = nfc(item_id).upper()
        for row in wp["population"]:
            if row["item"] == iid:
                return iid, row
        raise ValueError(f"item {item_id!r} is not in the population of this working paper")

    def list_working_papers(self) -> list:
        """List the working papers: id, title, area, method (mus sampling or threshold testing) and status."""
        return [{"id": k, "title": w["title"], "area": w["area"], "method": w["method"], "status": w["status"]}
                for k, w in self.db["audit"].items()]

    def get_working_paper(self, wp_id: str) -> dict:
        """Show a working paper: its settings, sampling parameters, sample with results, and conclusion."""
        wid, wp = self._wp(wp_id)
        names = {r["item"]: r for r in wp["population"]}
        sample = []
        ids = list(wp["sample"]) if wp["method"] == "mus" else list(wp["results"])
        for iid in ids:
            row = {"item": iid, "name": names[iid]["name"], "book_value": self._s(names[iid]["value"])}
            if wp["method"] == "mus":
                row["basis"] = wp["sample"][iid]["basis"]
            res = wp["results"].get(iid)
            if res:
                row["result"] = res["result"]
                if res.get("audited") is not None:
                    row["audited_value"] = self._s(res["audited"])
                if res.get("code"):
                    row["exception_code"] = res["code"]
            sample.append(row)
        params = wp.get("params")
        return {"id": wid, "title": wp["title"], "area": wp["area"], "method": wp["method"], "as_of": wp["as_of"],
                "status": wp["status"], "settings": wp.get("settings", {}), "population_items": len(wp["population"]),
                "parameters": None if params is None else {"sampling_interval": params["interval"],
                                                           "random_start": params["random_start"],
                                                           "population_value": self._s(params["population_value"]),
                                                           "sample_size": params["sample_size"]},
                "sample" if wp["method"] == "mus" else "tested": sample,
                "conclusion": None if wp.get("conclusion") is None else {
                    "projected_misstatement": self._s(wp["conclusion"]["projected"]),
                    "upper_limit": self._s(wp["conclusion"]["upper"]), "conclusion": wp["conclusion"]["conclusion"],
                    "note": wp["conclusion"]["note"]}}

    def get_population(self, wp_id: str) -> list:
        """List the population imported into a working paper: item id, name, book value (and date where there is one)."""
        _, wp = self._wp(wp_id)
        out = []
        for r in wp["population"]:
            row = {"item": r["item"], "name": r["name"], "book_value": self._s(r["value"])}
            if r.get("date"):
                row["date"] = r["date"]
            out.append(row)
        return out

    def set_parameters(self, wp_id: str, sampling_interval: int, random_start: int, population_value: float,
                       sample_size: int) -> dict:
        """Record the sampling parameters of a monetary-unit-sampling working paper: interval and random start (whole currency units), the value of the population sampled, and the total sample size."""
        wid, wp = self._wp(wp_id)
        self._open(wid, wp)
        if wp["method"] != "mus":
            raise ValueError(f"working paper {wid} is not a sampling working paper")
        params = {}
        for name, value in (("interval", sampling_interval), ("random_start", random_start), ("sample_size", sample_size)):
            try:
                number = Decimal(str(value))
            except InvalidOperation:
                raise ValueError(f"{name} {value!r} is not a whole number") from None
            if number != number.to_integral_value() or number <= 0:
                raise ValueError(f"{name} {value!r} must be a positive whole number")
            params[name] = int(number)
        params["population_value"] = self._m(population_value, "population_value")
        wp["params"] = params
        return self.get_working_paper(wid)["parameters"]

    def add_sample_item(self, wp_id: str, item_id: str, basis: str) -> dict:
        """Add a population item to the sample of a sampling working paper, with its basis: key (tested in full as an individually significant item) or mus (selected by monetary-unit sampling)."""
        wid, wp = self._wp(wp_id)
        self._open(wid, wp)
        if wp["method"] != "mus":
            raise ValueError(f"working paper {wid} does not take a sample")
        iid, _ = self._item(wp, item_id)
        basis = nfc(basis).lower()
        if basis not in BASES:
            raise ValueError(f"basis must be one of {', '.join(BASES)}")
        if iid in wp["sample"]:
            raise ValueError(f"{iid} is already in the sample")
        wp["sample"][iid] = {"basis": basis}
        return {"item": iid, "basis": basis, "sample_size": len(wp["sample"])}

    def remove_sample_item(self, wp_id: str, item_id: str) -> dict:
        """Remove an item from the sample (and its result, if any)."""
        wid, wp = self._wp(wp_id)
        self._open(wid, wp)
        iid = nfc(item_id).upper()
        if iid not in wp["sample"]:
            raise ValueError(f"{iid} is not in the sample")
        del wp["sample"][iid]
        wp["results"].pop(iid, None)
        return {"removed": iid, "sample_size": len(wp["sample"])}

    def record_result(self, wp_id: str, item_id: str, result: str, audited_value: float | None = None,
                      exception_code: str = "", note: str = "") -> dict:
        """Record the test result of an item. Sampling papers: result agreed, reconciled, supported or exception, with the audited value, and an exception code for an exception. Threshold (cut-off) papers: result correct, early or late. Recording again replaces the result."""
        wid, wp = self._wp(wp_id)
        self._open(wid, wp)
        iid, _ = self._item(wp, item_id)
        result = nfc(result).lower()
        allowed = RESULTS[wp["method"]]
        if result not in allowed:
            raise ValueError(f"result must be one of {', '.join(allowed)}")
        rec = {"result": result, "note": nfc(note)}
        if wp["method"] == "mus":
            if iid not in wp["sample"]:
                raise ValueError(f"{iid} is not in the sample of {wid}")
            if audited_value is None:
                raise ValueError("give the audited value")
            rec["audited"] = self._m(audited_value, "audited_value")
            code = nfc(exception_code).lower()
            if result == "exception":
                if code not in EXCEPTION_CODES:
                    raise ValueError(f"an exception needs an exception code: {', '.join(EXCEPTION_CODES)}")
                rec["code"] = code
            elif code:
                raise ValueError("only an exception takes an exception code")
        wp["results"][iid] = rec
        return {"item": iid, "result": result}

    def conclude(self, wp_id: str, projected_misstatement: float, upper_limit: float, conclusion: str,
                 note: str = "") -> dict:
        """Conclude a sampling working paper with the projected misstatement, the upper misstatement limit and the conclusion (accepted or not-accepted). Every sample item needs a result first. The working paper is then locked."""
        wid, wp = self._wp(wp_id)
        self._open(wid, wp)
        if wp["method"] != "mus":
            raise ValueError(f"working paper {wid} is not concluded through this tool")
        if not wp["sample"]:
            raise ValueError("the sample is empty")
        untested = [i for i in wp["sample"] if i not in wp["results"]]
        if untested:
            raise ValueError(f"these sample items have no result yet: {', '.join(untested)}")
        conclusion = nfc(conclusion).lower()
        if conclusion not in CONCLUSIONS:
            raise ValueError(f"conclusion must be one of {', '.join(CONCLUSIONS)}")
        wp["conclusion"] = {"projected": self._m(projected_misstatement, "projected_misstatement"),
                            "upper": self._m(upper_limit, "upper_limit"), "conclusion": conclusion, "note": nfc(note)}
        wp["status"] = "concluded"
        return self.get_working_paper(wid)["conclusion"]

    def list_codes(self) -> dict:
        """List the codes the audit system accepts: sample bases, results per method, exception codes and conclusions."""
        return {"bases": list(BASES), "results": {k: list(v) for k, v in RESULTS.items()},
                "exception_codes": list(EXCEPTION_CODES), "conclusions": list(CONCLUSIONS)}


# ============================================================== endpoints
ENDPOINTS = {
    "books": (Books, "Accounting books of the company: chart of accounts, departments, monthly periods, journals and "
                     "trial balance, customers and sales invoices, suppliers and supplier bills."),
    "banking": (Banking, "Bank feed of the company's bank accounts: categorize transactions, match them to invoices "
                         "and bills, or send them to a person for review."),
    "tax": (Tax, "VAT and sales tax: tax codes, taxed transactions per return period, filing tax returns."),
    "budget": (Budget, "Budgeting and forecasting: budget lines, monthly actuals, variance flags and forecast versions."),
    "audit": (Audit, "Audit working papers: populations, samples, test results and conclusions."),
}
WRITE_TOOLS = {"post_journal", "reverse_journal", "post_invoice", "reopen_invoice", "create_bill", "update_bill_line",
               "delete_bill", "categorize", "match", "send_to_review", "undo", "file_return", "set_actual",
               "flag_variance", "clear_flag", "set_forecast", "publish", "set_parameters", "add_sample_item",
               "remove_sample_item", "record_result", "conclude"}


def tools_of(cls):
    return {name: inspect.getdoc(fn) for name, fn in inspect.getmembers(cls, inspect.isfunction)
            if not name.startswith("_")}


def systems(db):
    return {name: cls(db) for name, (cls, _) in ENDPOINTS.items()}


def project(db):
    """判分看的投影：自然键 → 值。自由文字（备注、说明、评论）不进投影。"""
    out = {}
    for p, status in db["periods"].items():
        out[f"period/{p}"] = status
    for tid, t in db["feed"].items():
        v = {"status": t["status"]}
        if t["status"] == "categorized":
            q = t["posting"]
            v.update(account=q["account"], department=q["department"], tax_code=q["tax_code"], net=q["net"], tax=q["tax"])
        elif t["status"] == "matched":
            v["allocations"] = sorted([d, x] for d, x in t["allocations"])
            if t.get("fee"):
                f = t["fee"]
                v["fee"] = [f["account"], f["department"], f["tax_code"], f["amount"]]
        elif t["status"] == "review":
            v["reason"] = t["review"]["reason"]
        out[f"feed/{tid}"] = v
    for iid, inv in db["invoices"].items():
        out[f"invoice/{iid}"] = {"status": inv["status"], "codes": [ln["tax_code"] for ln in inv["lines"]],
                                 "tax": inv["tax"], "total": inv["total"], "paid": inv["paid"]}
    for b in db["bills"].values():
        agg = {}
        for ln in b["lines"]:
            key = (ln["account"], ln["department"] or "", ln["tax_code"])
            agg[key] = agg.get(key, 0) + ln["amount"]
        out[f"bill/{b['supplier']}/{fold(b['number'])}"] = {
            "date": b["date"], "lines": sorted([*k, x] for k, x in agg.items()), "tax": b["tax"], "rc_tax": b["rc_tax"],
            "paid": b["paid"]}
    manual = {}
    for j in db["journals"]:
        if j["source"] not in ("manual", "reversal"):
            continue
        for ln in j["lines"]:
            key = f"manual/{j['date'][:7]}/{ln['account']}/{ln['department'] or '-'}"
            manual[key] = manual.get(key, 0) + ln["amount"]
    out.update({k: x for k, x in manual.items() if x != 0})
    for pid, p in db["vat_periods"].items():
        out[f"return/{pid}"] = {"status": p["status"], "figures": p.get("figures")}
    bud = db.get("budget") or {}
    for lid, months in (bud.get("actuals") or {}).items():
        for m, x in months.items():
            out[f"budget/actual/{lid}/{m}"] = x
    for lid, months in (bud.get("flags") or {}).items():
        for m, f in months.items():
            out[f"budget/flag/{lid}/{m}"] = f["direction"]
    for vid, ver in (bud.get("versions") or {}).items():
        out[f"budget/version/{vid}"] = ver["status"]
        if vid == "BUDGET":
            continue
        for lid, months in ver["values"].items():
            for m, x in months.items():
                out[f"budget/forecast/{vid}/{lid}/{m}"] = x
    for wid, wp in db["audit"].items():
        if wp.get("params") is not None:
            out[f"audit/{wid}/parameters"] = dict(wp["params"])
        for iid in sorted(set(wp["sample"]) | set(wp["results"])):
            res = wp["results"].get(iid) or {}
            out[f"audit/{wid}/item/{iid}"] = {"basis": (wp["sample"].get(iid) or {}).get("basis"),
                                              "result": res.get("result"), "audited": res.get("audited"),
                                              "code": res.get("code")}
        c = wp.get("conclusion")
        out[f"audit/{wid}/conclusion"] = None if c is None else {"projected": c["projected"], "upper": c["upper"],
                                                                 "conclusion": c["conclusion"]}
    return out


def load(state: Path):
    return json.loads((Path(state) / "books.json").read_text(encoding="utf-8"))


def save(state: Path, db):
    Path(state).mkdir(parents=True, exist_ok=True)
    tmp = Path(state) / "books.json.part"
    tmp.write_text(json.dumps(db, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(Path(state) / "books.json")
