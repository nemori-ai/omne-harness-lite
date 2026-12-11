"""Sensitivity prescreen verdicts (problem.md, 数据集与考卷, rule 3), written before the prescreen ran.

Per probe, on the cheap model's four branches (full twice, none, tail):
  noisy        the two full-history runs disagree;
  unsupported  both full-history runs are wrong (sent back: the probe or its answer is suspect);
  no-history   answered right without any history (needs no memory, useless for compaction);
  kept         right with full history twice and wrong without history.
A kept probe is "tail-safe" when the tail branch (the anchor's retained messages, no summary) still gets
it right, and "tail-hurt" when it does not. An item is sensitive when it has at least one kept probe: it
needs its history. Whether the anchor's tail already answers it is recorded but does not decide, because
that would make the item set depend on one retention policy and hide the losses of a candidate that keeps
other messages (problem.md, 数据集与考卷, rule 3). Its exam probes are all its kept probes. An item whose prefix measures
under SHORT tokens on the screening model is "short-prefix" and never sensitive (problem.md: prefixes
under 8K give compaction no real pressure and do not count on a model that measures them under 8K).
"""

from __future__ import annotations

import collections
import json
import sys
from pathlib import Path

SHORT = 8000


def verdicts(record: dict) -> dict:
    b = record.get("branches") or {}
    if not all(k in b for k in ("full", "full@2", "none", "tail")):
        return {}
    out = {}
    for pid in b["full"]["scores"]:
        f1, f2 = b["full"]["scores"].get(pid, 0), b["full@2"]["scores"].get(pid, 0)
        none, tail = b["none"]["scores"].get(pid, 0), b["tail"]["scores"].get(pid, 0)
        if f1 != f2:
            v = "noisy"
        elif not f1:
            v = "unsupported"
        elif none:
            v = "no-history"
        else:
            v = "kept-tail-safe" if tail else "kept-tail-hurt"
        out[pid] = v
    return out


def main(results: Path, out: Path) -> None:
    rows, tally, items = [], collections.Counter(), collections.Counter()
    for line in results.read_text().splitlines():
        r = json.loads(line)
        v = verdicts(r)
        status = r.get("status") or ("ok" if v else "incomplete")
        if status == "ok" and (r.get("h") or 0) < SHORT:
            status = "short-prefix"
        sensitive = status == "ok" and any(x.startswith("kept") for x in v.values())
        kept = sorted(p for p, x in v.items() if x.startswith("kept")) if status == "ok" else []
        rows.append({"id": r["id"], "status": status, "verdicts": v, "kept": kept, "sensitive": sensitive,
                     "h": r.get("h"), "window": r.get("window")})
        tally.update(v.values())
        items["sensitive" if sensitive else status if status != "ok" else "not-sensitive"] += 1
    out.write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in rows))
    print("probes:", dict(tally))
    print("items:", dict(items))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
