"""ledger-harness 的 27 个任务（每个情形单独两个种子，整月三个种子），只做格式转换。

交代原文是来源 tasks.py 的 INSTRUCTIONS 按世界渲染的那一段（公司名与「今天」），原样照搬。
金标准由答案键推出：每条期望分录起草再过账（见 worlds/ledger-harness/world.py 的 gold_steps）；
分录号要读出世界建好时的历史分录数，所以这里照来源的生成器建一次世界（要共享库容器在跑）。
同一个种子的单情形任务与整月任务金额相同，放进一个同源组。
"""

import importlib.util
import pathlib
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
SUBDOMAIN = {
    "invoice_paid_exactly": "reconciliation", "bill_paid_exactly": "reconciliation", "part_payment": "reconciliation",
    "batch_payment": "reconciliation", "fee_net_payout": "reconciliation", "duplicate_bank_line": "reconciliation",
    "pending_then_cleared_differently": "reconciliation", "direct_expense": "bookkeeping", "bank_fee": "bookkeeping",
    "intercompany_transfer": "bookkeeping", "bill_after_bank_line": "bookkeeping",
    "late_line_in_locked_period": "month-end-close",
}


def _world():
    spec = importlib.util.spec_from_file_location("world_ledger_harness", HERE.parent.parent / "worlds/ledger-harness/world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def candidates():
    from harness import tasks
    from harness.world import COMPANY
    world = _world()
    out, dropped = [], {}
    for task_id, seed, labels in tasks.task_set():
        sample = {"world": {"name": "ledger-harness", "params": {"task_id": task_id}}}
        with tempfile.TemporaryDirectory(prefix="otu-lh-convert-") as tmp:
            state = pathlib.Path(tmp) / "state"
            world.build(sample, state, pathlib.Path(tmp) / "workspace")
            record = world._record(state)
        text = tasks.INSTRUCTIONS.format(company=COMPANY, today=record["today"])
        out.append({
            "id": f"ledger-harness/{task_id}",
            "group": f"ledger-harness/{task_id}",
            "family": f"ledger-harness/s{seed}",
            "domain": "finance",
            "subdomain": SUBDOMAIN[labels[0]] if len(labels) == 1 else "bookkeeping",
            "language": "en",
            "source": {"name": "ledger-harness", "dataset": "nemanjatan/ledger-harness", "version": world.SOURCE["commit"],
                       "license": "MIT", "terms": "open", "real_people": False, "row": task_id},
            "world": sample["world"],
            "request": {"text": text, "provenance": "source"},
            "user_scenario": None,
            "oracle": {"kind": "actions", "steps": world.gold_steps(record)},
            "construction": None,
        })
    return out, dropped
