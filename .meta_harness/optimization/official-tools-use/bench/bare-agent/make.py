"""从发行的 coding 定义生成量具用的裸 agent 定义。

裸定义的分界线见问题定义第 6 节：模型无从知道的环境事实留下，怎样用工具去掉。
不手抄 JSON：从 serve.distribution.json 现算，产品定义一改这里跟着变，差异看得见。
用法：python3 -I make.py <serve.distribution.json> <输出.json>
"""

import hashlib
import json
import sys

# 段的去留。理由写在同目录的 README.md，改这张表要同时改那里与问题定义第 6 节。
KEEP = ("role", "trust", "autonomy", "safety", "environment")
DROP = ("tools", "method", "file-delivery", "extensions", "agents", "reporting", "git", "communication")

# autonomy 只留前三条：任务要做完、改动聚焦、可逆决定自己定并报告。
# 去掉的是「什么时候先问人」「回合中间不能等答复」「每次工具结果之后怎么办」——
# 它们在替 Ask 工具与回合机制说话，会污染「问人问得对不对」这个读数。
AUTONOMY_CUT = "- Ask first when the request has two reasonable meanings"


def bare_sections(instructions):
    out = []
    for section in instructions:
        if section["id"] not in KEEP:
            continue
        text = section["text"]
        if section["id"] == "autonomy":
            cut = text.find(AUTONOMY_CUT)
            if cut < 0:
                raise SystemExit("autonomy 的切点没找到：产品定义改了，先核对 README 的去留表")
            text = text[:cut].rstrip() + "\n"
        out.append({"id": section["id"], "text": text})
    return out


def coding_definition(distribution):
    for row in distribution["rows"]:
        for mapping in (row.get("config") or {}).get("mappings") or []:
            definition = mapping.get("definition") or {}
            ids = [s.get("id") for s in definition.get("instructions") or []]
            if "tools" in ids and "environment" in ids:
                return definition
    raise SystemExit("没找到带 tools 与 environment 两段的定义")


def main():
    source, target = sys.argv[1], sys.argv[2]
    with open(source, encoding="utf-8") as handle:
        definition = coding_definition(json.load(handle))
    instructions = definition["instructions"]
    present = {s["id"] for s in instructions}
    unknown = present - set(KEEP) - set(DROP)
    if unknown:
        raise SystemExit(f"产品定义有没分类的段，先定它的去留：{sorted(unknown)}")
    kept = bare_sections(instructions)
    full_bytes = sum(len(s["text"].encode()) for s in instructions)
    bare_bytes = sum(len(s["text"].encode()) for s in kept)
    out = {
        "note": "量具专用的裸 agent 定义；不进产品。由 make.py 从发行的 coding 定义生成。",
        "sourceDigest": hashlib.sha256(
            json.dumps(instructions, ensure_ascii=False, sort_keys=True).encode()
        ).hexdigest(),
        "instructions": kept,
        "references": definition.get("references", []),
    }
    with open(target, "w", encoding="utf-8") as handle:
        json.dump(out, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    print(f"段 {len(instructions)} -> {len(kept)}；字节 {full_bytes} -> {bare_bytes}")
    print("留", [s["id"] for s in kept])
    print("源摘要", out["sourceDigest"][:16])


main()
