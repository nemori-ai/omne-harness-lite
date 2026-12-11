"""从已有的事实机械推出「需要程度」的草稿，用来和标注者的答案比（「能算的就算，算不出的才标」）。

用法：python3 -I need_draft.py <蒸馏目录>/official-tools-use <输出.jsonl> [--labeling <标注目录>]

金标准路径与已有标签从蒸馏后的样本读（挑选结果里没有它们）。

草稿只用算得出来的：金标准路径里出现的工具、工作目录里有没有文件、样本带不带网页搜索、已标的 `needs_ask`。
**它不是答案**：金标准不记读文件、算数、问人与转后台，所以 Files、Code、Ask 这几样草稿多半偏低。
草稿和标注者的一致率按工具报，用来定哪几样可以机械定、哪几样必须标（`need_agree.py`）。
"""

import argparse
import collections
import gzip
import json
import pathlib

TOOLS = ["Files", "Shell", "Code", "Web", "Ask", "Notifications", "Calendar", "Schedules", "Jobs",
         "BkgToolCalls", "TodoItems", "Tools"]


def steps_of(sample):
    paths = (sample.get("gold") or {}).get("paths") or []
    return [step for path in paths[:1] for step in path.get("steps", [])]


def used(steps):
    out = collections.Counter()
    for step in steps:
        tool = step.get("tool")
        command = (step.get("arguments") or {}).get("command")
        out[tool] += 1
        if tool and command:
            out[f"{tool} {command}"] += 1
    return out


def draft(sample, workspace_files):
    steps = steps_of(sample)
    calls = used(steps)
    labels = sample.get("labels") or {}
    ask = (labels.get("needs_ask") or {}).get("needed")
    has_endpoint = any((step.get("arguments") or {}).get("command") == "execute" for step in steps)
    level = {
        "Tools": "needed" if has_endpoint else "not_needed",
        "Files": "needed" if calls["Files"] or workspace_files else "not_needed",
        "Shell": "needed" if calls["Shell"] else "not_needed",
        "Code": "needed" if calls["Code"] else "not_needed",
        "Web": "needed" if calls["Web"] or sample.get("web_search") else "not_needed",
        "Ask": "needed" if ask else "not_needed",
        "Notifications": "needed" if calls["Notifications"] else "not_needed",
        "Calendar": "needed" if calls["Calendar"] else "not_needed",
        "Schedules": "needed" if calls["Schedules"] else "not_needed",
        "Jobs": "needed" if calls["Jobs"] else "not_needed",
        "BkgToolCalls": "needed" if calls["BkgToolCalls"] else "not_needed",
        "TodoItems": "needed" if calls["TodoItems"] else "not_needed",
    }
    why = {
        "Tools": "金标准经 Tools execute 调业务系统" if has_endpoint else "金标准不碰业务系统",
        "Files": ("金标准读写文件" if calls["Files"] else "工作目录里有文件") if (calls["Files"] or workspace_files) else "工作目录是空的",
        "Ask": "标注说有一步要人定" if ask else "标注说不用问人",
    }
    return {"id": sample["id"], "need": {t: {"level": level[t], "why": why.get(t, "金标准里没有这个工具")} for t in TOOLS}}


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("distilled", type=pathlib.Path)
    ap.add_argument("out", type=pathlib.Path)
    ap.add_argument("--labeling", type=pathlib.Path)
    args = ap.parse_args()
    files_of = {}
    if args.labeling:
        for path in sorted(args.labeling.glob("*/inputs-*.jsonl")):
            for line in path.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    row = json.loads(line)
                    files_of[row["id"]] = row["workspace"]["file_count"]
    rows = []
    for path in sorted(args.distilled.glob("*/*.jsonl.gz")):
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            rows += [json.loads(l) for l in handle if l.strip()]
    drafts = [draft(r, files_of.get(r["id"], 0)) for r in rows]
    args.out.write_text("\n".join(json.dumps(d, ensure_ascii=False) for d in drafts) + "\n", encoding="utf-8")
    spread = {t: collections.Counter(d["need"][t]["level"] for d in drafts) for t in TOOLS}
    print(json.dumps({"rows": len(drafts), "needed": {t: spread[t]["needed"] for t in TOOLS}}, ensure_ascii=False))


if __name__ == "__main__":
    main()
