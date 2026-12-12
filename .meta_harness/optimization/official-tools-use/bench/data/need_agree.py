"""比两份「需要程度」标注，和它们与机械草稿的一致率，按工具报（试标与质检用）。

用法：python3 -I need_agree.py <标注目录> [--draft need/draft.jsonl]

标注目录里一条样本可以有几份：文件名 `<世界>.batch-<N>.<标注者>.jsonl`。同一条样本有两份及以上时按工具比。
报三样：两个标注者的一致率；每个标注者与草稿的一致率；每个工具的档位分布。
一致率低的工具要么判据写得不清楚，要么这件事本来就难判，两种都要在定批量标注之前处理。
"""

import argparse
import collections
import json
import pathlib

TOOLS = ["Files", "Shell", "Code", "Web", "Ask", "Notifications", "Calendar", "Schedules", "Jobs",
         "BkgToolCalls", "TodoItems", "Tools"]


def read(path):
    out = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            row = json.loads(line)
            out[row["id"]] = row
    return out


def level(row, tool):
    found = (row.get("need") or {}).get(tool)
    return (found or {}).get("level")


def rate(pairs):
    same = sum(1 for a, b in pairs if a == b and a is not None)
    return f"{same}/{len(pairs)}" + (f" ({same / len(pairs):.0%})" if pairs else "")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("labels", type=pathlib.Path)
    ap.add_argument("--draft", type=pathlib.Path)
    args = ap.parse_args()
    by_sample = collections.defaultdict(dict)
    for path in sorted(args.labels.glob("*.jsonl")):
        who = path.stem.rsplit(".", 1)[-1]
        for sample, row in read(path).items():
            by_sample[sample][who] = row
    draft = read(args.draft) if args.draft else {}
    labelers = sorted({who for rows in by_sample.values() for who in rows})
    doubled = {s: rows for s, rows in by_sample.items() if len(rows) > 1}
    print(f"样本 {len(by_sample)} 条；标注者 {labelers}；两份及以上的 {len(doubled)} 条")
    if doubled:
        print("\n两个标注者比：")
        for tool in TOOLS:
            pairs = [(level(list(rows.values())[0], tool), level(list(rows.values())[1], tool)) for rows in doubled.values()]
            disagree = sorted({(a, b) for a, b in pairs if a != b})
            print(f"  {tool:14s} {rate(pairs):12s} {'不一致：' + ', '.join(f'{a}/{b}' for a, b in disagree) if disagree else ''}")
    if draft:
        print("\n与机械草稿比（每个标注者分开）：")
        for who in labelers:
            line = []
            for tool in TOOLS:
                pairs = [(level(rows[who], tool), level(draft[s], tool))
                         for s, rows in by_sample.items() if who in rows and s in draft]
                line.append(f"{tool} {rate(pairs)}")
            print(f"  {who}: " + "; ".join(line))
    print("\n档位分布：")
    for tool in TOOLS:
        spread = collections.Counter(level(row, tool) for rows in by_sample.values() for row in rows.values())
        lure = sum(1 for rows in by_sample.values() for row in rows.values()
                   if ((row.get("need") or {}).get(tool) or {}).get("lure"))
        print(f"  {tool:14s} " + " ".join(f"{k}={v}" for k, v in sorted(spread.items(), key=lambda x: -x[1])) +
              (f"  lure={lure}" if lure else ""))


if __name__ == "__main__":
    main()
