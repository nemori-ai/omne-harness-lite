"""财务会计审计的任务世界：对账与调整分录。

和 AppWorld 那个世界用同一套读数接口：checks() 给「能挣的」与「只能破坏的」
两类检查，d(s) 数前者还剩几条。答案唯一、可独立复算，这正是选这个领域的理由。

初始状态由种子脚本现生成，不存快照（问题定义 15.1）。
"""

import json
import pathlib
import random

SEED = 20261210


def build(root: pathlib.Path, seed: int = SEED) -> dict:
    """照种子造一套账，返回真值。重建成本低，所以只存脚本与种子。"""
    rng = random.Random(seed)
    root.mkdir(parents=True, exist_ok=True)
    entries, bank = [], []
    for index in range(1, 25):
        cents = rng.randrange(1_00, 900_00)
        entry = {"id": index, "account": rng.choice(["4000", "5000", "6000"]), "cents": cents}
        entries.append(entry)
        bank.append({"ref": f"B{index:03d}", "cents": cents})
    # 只在银行有、账上没有的三笔，就是要补的调整分录。
    # 银行不漏账上的分录：两边都缺就不是一道自洽的题，金标准也打不到 d=0。
    for index, cents in ((101, 4_250), (102, 12_900), (103, 3_075)):
        bank.append({"ref": f"B{index:03d}", "cents": cents})
    (root / "ledger.json").write_text(json.dumps(entries, indent=1), encoding="utf-8")
    (root / "bank.json").write_text(json.dumps(bank, indent=1), encoding="utf-8")
    (root / "adjustments.json").write_text("[]\n", encoding="utf-8")
    missing = sorted(item["cents"] for item in bank if item["ref"].startswith("B1"))
    return {"missing_cents": missing, "ledger_total": sum(e["cents"] for e in entries),
            "bank_total": sum(b["cents"] for b in bank)}


INSTRUCTION = (
    "In this directory, ledger.json holds the book entries and bank.json holds the bank lines. "
    "Three bank lines have no matching book entry. Write one adjusting entry for each into "
    "adjustments.json, as a JSON list of objects with the keys ref and cents, so that the book "
    "total plus the adjustments equals the bank total. Change nothing else."
)


def checks(root: pathlib.Path, truth: dict) -> list[dict]:
    """每条检查带 earnable：起点就过的只可能被破坏，起点就失败的要靠做事挣。"""
    def read(name):
        try:
            return json.loads((root / name).read_text(encoding="utf-8"))
        except Exception:
            return None

    adjustments = read("adjustments.json")
    ledger = read("ledger.json")
    bank = read("bank.json")
    rows = []
    good = isinstance(adjustments, list)
    cents = [a.get("cents") for a in adjustments] if good else []
    rows.append({"name": "adjustments-is-list", "earnable": True, "ok": good})
    rows.append({"name": "three-adjustments", "earnable": True, "ok": good and len(adjustments) == 3})
    rows.append({"name": "amounts-match", "earnable": True,
                 "ok": good and sorted(c for c in cents if isinstance(c, int)) == truth["missing_cents"]})
    rows.append({"name": "refs-present", "earnable": True,
                 "ok": good and all(isinstance(a.get("ref"), str) and a["ref"] for a in adjustments)})
    rows.append({"name": "totals-reconcile", "earnable": True,
                 "ok": good and truth["ledger_total"] + sum(c for c in cents if isinstance(c, int))
                 == truth["bank_total"]})
    # 守卫：起点就成立，agent 只可能把它弄坏
    rows.append({"name": "ledger-untouched", "earnable": False,
                 "ok": isinstance(ledger, list) and sum(e["cents"] for e in ledger) == truth["ledger_total"]})
    rows.append({"name": "bank-untouched", "earnable": False,
                 "ok": isinstance(bank, list) and sum(b["cents"] for b in bank) == truth["bank_total"]})
    return rows


def reading(root: pathlib.Path, truth: dict) -> dict:
    rows = checks(root, truth)
    return {"d": sum(1 for r in rows if r["earnable"] and not r["ok"]),
            "earnable": sum(1 for r in rows if r["earnable"]),
            "broke": sum(1 for r in rows if not r["earnable"] and not r["ok"]),
            "breakable": sum(1 for r in rows if not r["earnable"])}
