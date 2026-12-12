"""按需要程度标签数覆盖：每个官方工具有多少正样本、负样本与诱饵，正样本铺在哪些领域与语言。

用法：python3 -I need_coverage.py <need 目录> <蒸馏目录>/official-tools-use

标注目录里一条样本可以有几份：`<世界>.<批>.A.jsonl` 是主标注，`.A2.jsonl` 是重标，`adjudication.J.jsonl` 是主会话对双标分歧的裁定；
后读的盖先读的（A、A2、J）。`.B.jsonl` 是质检的第二个标注者：档位不进计数，`lure` 取两人的并集——诱饵标签只是候选，
一个标注者的召回明显不够（台账 r01 第 8 节），诱饵有多强由测验组在负样本上实际伸手的比例定。
**只数得出「工具」这一条轴。** 覆盖规格的格是「工具 × 决策点 × 处境」，决策点与处境这两条轴要每条样本另标，
现在没有，所以本脚本报的是每个工具的正负样本总数，不是达标的格数；达标还要抽样消融与测验组轨迹（规格第 8 节）。
"""

import argparse
import collections
import glob
import gzip
import json
import pathlib

TOOLS = ["Files", "Shell", "Code", "Web", "Ask", "Notifications", "Calendar", "Schedules", "Jobs",
         "BkgToolCalls", "TodoItems", "Tools"]
# 覆盖规格第 5 节每个工具要覆盖的格数；正样本的目标是每格 12 条起步（问题定义 16.6）
CELLS = {"Files": 8, "Shell": 6, "Code": 3, "Web": 3, "Ask": 3, "Notifications": 3, "Calendar": 2,
         "Schedules": 5, "Jobs": 5, "BkgToolCalls": 2, "TodoItems": 2, "Tools": 0}
PER_CELL = 12
# 正样本按哪一档数：TodoItems 没有「需要」这一档（覆盖规格 5a.3），它的格在「可选」上
POSITIVE = {"TodoItems": "optional"}


def labels(need):
    out = {}
    for name in ("A", "A2", "J"):  # 后读的盖先读的：重标盖主标注，裁定盖两者
        for path in sorted(need.glob(f"*.{name}.jsonl")):
            for line in path.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    row = json.loads(line)
                    out[row["id"]] = row
    for path in sorted(need.glob("*.B.jsonl")):  # 第二个标注者只补诱饵候选
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                row = json.loads(line)
                mine = out.get(row["id"])
                for tool, item in (row.get("need") or {}).items():
                    here = (mine or {}).get("need", {}).get(tool) if mine else None
                    if here and item.get("lure") and here.get("level") == "not_needed":
                        here["lure"] = True
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("need", type=pathlib.Path)
    ap.add_argument("distilled", type=pathlib.Path)
    args = ap.parse_args()
    marked = labels(args.need / "labels")
    facts = {}
    for path in sorted(glob.glob(str(args.distilled / "*/*.jsonl.gz"))):
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            for line in handle:
                row = json.loads(line)
                facts[row["id"]] = row
    print(f"标注 {len(marked)} 条；其中在蒸馏集里的 {len(marked.keys() & facts.keys())} 条\n")
    head = f"{'工具':14s} {'需要':>5s} {'可选':>5s} {'不该用':>6s} {'诱饵':>5s} {'格数':>5s} {'正样本目标':>10s} {'缺口':>6s}  正样本铺在几个领域/几种语言"
    print(head)
    for tool in TOOLS:
        level = collections.Counter()
        lure = 0
        domains, langs = set(), set()
        for sample, row in marked.items():
            item = (row.get("need") or {}).get(tool) or {}
            level[item.get("level")] += 1
            lure += bool(item.get("lure"))
            if item.get("level") == POSITIVE.get(tool, "needed") and sample in facts:
                domains.add(facts[sample]["scenario_category"]["domain"])
                langs.add(facts[sample]["language"])
        target = CELLS[tool] * PER_CELL
        gap = max(0, target - level[POSITIVE.get(tool, "needed")])
        print(f"{tool:14s} {level['needed']:5d} {level['optional']:5d} {level['not_needed']:6d} {lure:5d} "
              f"{CELLS[tool]:5d} {target:10d} {gap:6d}  {len(domains)} 个领域 / {len(langs)} 种语言")
    print("\n只有「工具」这一条轴的数。决策点与处境两条轴要每条样本另标；达标还要抽样消融与测验组轨迹（覆盖规格第 8 节）。")


if __name__ == "__main__":
    main()
