"""Difficulty levels from the test panel (protocol 4.2), with cut lines fixed before the panel ran.

Each panel model runs the current practice (the anchor: its own summary over its own retention) twice on
every sensitive item and answers the item's kept probes. A run's item score is the share of kept probes
answered right. The item's error rate is 1 minus the mean score over all panel runs:
  L1 easy    error rate below 1/3
  L2 medium  1/3 to 2/3
  L3 hard    above 2/3
Discrimination is the spread (max minus min) of the per-model mean scores; below 0.2 the item cannot tell
the panel's models apart and is flagged. An item every panel run gets wholly wrong is flagged
"all-wrong" for a review of its probes (protocol 4.2, step 4) and stays L3 unless the review finds the
reference wrong.
"""

from __future__ import annotations

import collections
import json
import sys
from pathlib import Path

PANEL_VERSION = "panel-2026-12-11"
PANEL = ["anthropic/claude-haiku-5.5", "openai/gpt-6-luna", "z-ai/glm-5.3", "mistralai/mistral-large-4-0", "nvidia/nemotron-3.5-super-vl"]


def level(error: float) -> str:
    return "L1" if error < 1 / 3 else "L2" if error <= 2 / 3 else "L3"


def main(results: Path, screen: Path, out: Path) -> None:
    kept = {r["id"]: r["kept"] for r in map(json.loads, screen.read_text().splitlines()) if r["sensitive"]}
    per = collections.defaultdict(lambda: collections.defaultdict(list))
    status = collections.Counter()
    for line in results.read_text().splitlines():
        r = json.loads(line)
        if r["id"] not in kept or (r.get("h") or 0) < 8000:
            continue
        for branch in ("anchor", "anchor@aa"):
            b = (r.get("branches") or {}).get(branch)
            if not b or "scores" not in b:
                status["missing-run"] += 1
                continue
            probes = kept[r["id"]]
            per[r["id"]][r["model"]].append(sum(b["scores"].get(p, 0) for p in probes) / len(probes))
    rows, tally = [], collections.Counter()
    for item, models in per.items():
        runs = [s for scores in models.values() for s in scores]
        means = [sum(s) / len(s) for s in models.values()]
        error = 1 - sum(runs) / len(runs)
        row = {"id": item, "level": level(error), "error_rate": round(error, 4), "discrimination": round(max(means) - min(means), 4),
               "runs": len(runs), "models": len(models), "panel": PANEL_VERSION,
               "flags": (["all-wrong"] if max(runs) == 0 else []) + (["low-discrimination"] if max(means) - min(means) < 0.2 else [])}
        rows.append(row)
        tally[row["level"]] += 1
    out.write_text("".join(json.dumps(r) + "\n" for r in sorted(rows, key=lambda r: r["id"])))
    print(dict(tally), dict(status), "all-wrong:", sum("all-wrong" in r["flags"] for r in rows),
          "low-discrimination:", sum("low-discrimination" in r["flags"] for r in rows))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
