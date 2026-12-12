"""产品与运营世界的造题：十一个家族按种子出题，真值由代码照工作目录的规程算出（见 worlds/product-ops/）。

没有可执行的公开来源能出这些题（S-source-plan 第 11 节：排期、用户反馈与活动运营空白；TheAgentCompany 的 PM 题要 30 GB 以上
的容器栈，WorkBench 的分析与项目库已归日常办公），所以照构造附则造：题型取 G 产品与运营的排序，材料全是生成器造的。
每个家族从种子 0 往上试，出不了干净题的种子按原因计数（舍入恰在半点、规则落在边界、金标准被系统拒绝……），凑够数为止。

语言按种子轮换：种子 s 的语言是 LANGS[s % 7]（en zh fr ru ar ja ko），每个家族每种语言取前两个出得了干净题的种子，
于是每个家族十四条、七种语言各两条。
"""

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PER_LANG = 2
MAX_SEED = 200


def _gen():
    if "otu_po_gen" not in sys.modules:
        spec = importlib.util.spec_from_file_location("otu_po_gen", HERE.parent.parent / "worlds/product-ops/gen.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules["otu_po_gen"] = module
        spec.loader.exec_module(module)
    return sys.modules["otu_po_gen"]


def candidates():
    g = _gen()
    out, dropped = [], {}
    for family, fam in g.FAMILIES.items():
        made = {lang: 0 for lang in g.LANGS}
        for seed in range(MAX_SEED):
            if all(n >= PER_LANG for n in made.values()):
                break
            lang = g.LANGS[seed % len(g.LANGS)]
            if made[lang] >= PER_LANG:
                continue
            params = {"family": family, "seed": seed, "lang": lang, "generator": g.GEN_VERSION}
            try:
                out_made = g.generate(params)
                g.verify(out_made)
            except g.Skip as exc:
                key = f"{family}:{exc}"
                dropped[key] = dropped.get(key, 0) + 1
                continue
            confirm = g.CONFIRM.get(family, lambda truth: None)(out_made["truth"])
            sid = f"product-ops/{family}/{seed:03d}-{lang}"
            out.append({
                "id": sid,
                "group": sid,
                "family": f"product-ops/{family}",
                "domain": "product-ops",
                "subdomain": fam["subdomain"],
                "language": lang,
                "source": {"name": "product-ops", "dataset": "constructed: seeded product-operations world (Brightnote)",
                           "version": g.GEN_VERSION, "license": "our generator", "terms": "open", "real_people": False,
                           "row": f"{family} seed {seed} {lang}"},
                "world": {"name": "product-ops", "params": params},
                "request": {"text": out_made["request"], "provenance": "constructed"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": out_made["oracle"]},
                "construction": {"built": fam["built"],
                                 "material": "No external material. A fictional company (Brightnote), its people, tickets, "
                                             "feedback, campaigns and a product event store are generated from the seed; "
                                             "rule documents are written for this world, natively in each of seven languages "
                                             "by a model, not reviewed by a native human.",
                                 "task_type": fam["g"], "seniority": fam["seniority"], "generator": g.GEN_VERSION,
                                 "family": family, "seed": seed, "language": lang, "truth": out_made["truth"],
                                 "needs_confirm": confirm,
                                 "rules": "Business rules live in the workspace docs/ (and campaigns/*-brief.md for "
                                          "campaign tasks); the request carries no rules or tool hints."},
            })
            made[lang] += 1
        for lang, n in made.items():
            if n < PER_LANG:
                dropped[f"{family}:{lang}:seeds-exhausted"] = PER_LANG - n
    return out, dropped
