"""ChartMimic 的 Customized Mimic：把来源的题转成本课题的样本，只做格式转换（见 worlds/chartmimic/）。

一题 = 一张参考图（direct_600 里同名的原图）+ 来源的交代原文（dimentions_info_edit.jsonl 的 instruction，带要画的数据）
+ 来源 EditAgent 接在后面的 figsize 那句；我们只在末尾接一段说明文件在哪（request.frame）。金标准是 customized_600 的代码。
只取 600 题的测试集，每种图型按固定种子抽 PER_TYPE 题（22 种图型）。Direct Mimic 不收：数据要从图上估，
数据一条没法机械判；同一张原图的两种题本来也是同源组，挑选时只能取一条。
"""

import json
import pathlib
import random
import re

CACHE = pathlib.Path.home() / ".cache/otu"
SRC = CACHE / "src/ChartMimic"
DATA = CACHE / "data/chartmimic/dataset"
COMMIT = "92ba5b97b908c607f630c3ffbb5043de9de62b76"
DATA_REVISION = "0c46ca5103b03fea520fb6e5b2d87c8a0372aaf1"
PER_TYPE = 3
FRAME = ("The reference image is reference.png in this folder. Write the code to chart.py in this folder; "
         "it has to run with the packages pinned in requirements.txt.")


def candidates():
    info = {}
    for line in (SRC / "dimentions_info_edit.jsonl").read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        info[row["idx"]] = row
    by_type = {}
    for path in sorted((DATA / "customized_600").glob("*.py")):
        by_type.setdefault(re.sub(r"_\d+$", "", path.stem), []).append(path.stem)
    out, dropped = [], {"not-picked": 0, "no-instruction": 0}
    for chart_type, ids in sorted(by_type.items()):
        ids = sorted(ids, key=lambda i: int(i.rsplit("_", 1)[1]))
        random.Random(f"chartmimic-pick/{chart_type}").shuffle(ids)
        picked = 0
        for idx in ids:
            row = info.get(idx)
            if picked >= PER_TYPE:
                dropped["not-picked"] += 1
                continue
            if row is None or not row.get("instruction"):
                dropped["no-instruction"] += 1
                continue
            # 来源 EditAgent 的原话：instruction 后面接 figsize 一句（chart2code/agents/edit_agent.py）。
            source_text = row["instruction"] + f"\nNote that it is necessary to use figsize=({row['width']}, {row['height']}) to set the image size.\n"
            gold = (DATA / "customized_600" / f"{idx}.py").read_text(encoding="utf-8")
            out.append({
                "id": f"chartmimic/customized/{idx}",
                "group": f"chartmimic/{idx}",
                "family": f"chartmimic/{idx}",
                "domain": "design-ux",
                "subdomain": "data-viz",
                "language": "en",
                "source": {"name": "chartmimic", "dataset": "ChartMimic/ChartMimic (Customized Mimic, customized_600)",
                           "version": f"code {COMMIT}; data HF revision {DATA_REVISION}", "license": "Apache-2.0",
                           "terms": "open", "real_people": False, "row": idx},
                "world": {"name": "chartmimic", "params": {"idx": idx, "chart_type": chart_type}},
                "request": {"text": source_text + "\n" + FRAME, "provenance": "source+frame", "frame": FRAME},
                "user_scenario": None,
                "oracle": {"kind": "solution", "steps": [{"files": {"chart.py": gold}}]},
                "construction": None,
            })
            picked += 1
    return out, dropped
