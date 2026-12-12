"""给变体生成器挑载体（覆盖规格 6a）：按语言分层，每种语言轮着取世界，随机种子固定。

用法：python3 -I variant_pool.py <蒸馏目录>/official-tools-use <输出.jsonl> [--per-language 4] [--seed 20261211] [--languages zh,en]

只取金标准回放通过的样本（`replay.verdict == "pass"`），旋钮要延长的是一条走得通的路径。
**载体要现从蒸馏集里取，不要重用上一轮写下的载体文件**：世界的判分或生成器改过之后，旧文件里的样本与现在的世界对不上，
由它派生的变体会整批回放失败（台账 r01 第 5 节，coding-infra 的两条载体为此两次红了十条变体）。
同一种语言里先把世界排成随机次序，再轮着每个世界取一条，取够为止：这样一个世界不会占满一种语言。
载体在哪个切片，变体就在哪个切片（家族相同），所以这里不看切片。
"""

import argparse
import collections
import glob
import gzip
import json
import pathlib
import random


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("distilled", type=pathlib.Path)
    ap.add_argument("out", type=pathlib.Path)
    ap.add_argument("--per-language", type=int, default=4)
    ap.add_argument("--seed", type=int, default=20261211)
    ap.add_argument("--languages", default="", help="只取这几种语言的载体，逗号分隔；补数据只补中英时给 zh,en")
    args = ap.parse_args()
    rows = []
    for path in sorted(glob.glob(str(args.distilled / "*/*.jsonl.gz"))):
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            rows += [json.loads(line) for line in handle if line.strip()]
    # 专属集的行不当载体：它们有自己的考卷与配置，旋钮套上去的变体在主集里找不到载体
    good = [r for r in rows if (r.get("replay") or {}).get("verdict") == "pass" and not r.get("variant")
            and r["world"]["name"] not in ("records-desk",)]
    if args.languages:
        wanted = set(args.languages.split(","))
        good = [r for r in good if r["language"] in wanted]
    rng = random.Random(args.seed)
    picked = []
    by_lang = collections.defaultdict(lambda: collections.defaultdict(list))
    for row in sorted(good, key=lambda r: r["id"]):
        by_lang[row["language"]][row["world"]["name"]].append(row)
    for lang in sorted(by_lang):
        worlds = sorted(by_lang[lang])
        rng.shuffle(worlds)
        for rows_of_world in by_lang[lang].values():
            rng.shuffle(rows_of_world)
        taken = 0
        while taken < args.per_language and any(by_lang[lang][w] for w in worlds):
            for world in worlds:
                if taken < args.per_language and by_lang[lang][world]:
                    picked.append(by_lang[lang][world].pop())
                    taken += 1
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in picked), encoding="utf-8")
    print(json.dumps({"carriers": len(picked), "seed": args.seed,
                      "languages": collections.Counter(r["language"] for r in picked),
                      "worlds": collections.Counter(r["world"]["name"] for r in picked),
                      "splits": collections.Counter(r["split"] for r in picked)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
