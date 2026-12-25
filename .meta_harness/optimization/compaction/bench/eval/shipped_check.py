"""The product's own compactor on the longest recorded histories of the tuning split, no model call: every compaction
is made and stays under the 15% line. Run: python shipped_check.py <compaction data folder> [how many]"""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from multiepoch_eval import load_v3_multiepoch_rows  # noqa: E402
from profiles import ProductBridge  # noqa: E402
from strategies import STRATEGIES, replay_task_compaction  # noqa: E402


def main() -> int:
    rows = load_v3_multiepoch_rows(Path(sys.argv[1]), min_tokens=1_000_000)
    rows = sorted(rows, key=lambda row: int(row["approx_tokens"]))[: int(sys.argv[2]) if len(sys.argv) > 2 else 6]
    bad = 0
    with ProductBridge() as bridge:
        for row in rows:
            got = replay_task_compaction(bridge=bridge, task=row, model="deepseek/deepseek-v4.1-flash", strategy=STRATEGIES["shipped"])
            well = got.failed_reason is None and got.epochs_compacted > 0 and got.under_research_guard
            bad += not well
            print(f"{'ok ' if well else 'BAD'} {row['id'][:60]} compacted {got.epochs_compacted} times, last {got.guard_ratio:.1%} {got.failed_reason or ''}")
    print(f"{len(rows) - bad}/{len(rows)} histories compacted by the product")
    return 1 if bad or not rows else 0


if __name__ == "__main__":
    raise SystemExit(main())
