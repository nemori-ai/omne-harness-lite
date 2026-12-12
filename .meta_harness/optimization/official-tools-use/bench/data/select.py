"""从全部候选里挑出每个领域要标注的样本（问题定义 15.4 第 6 步）。不跑模型，同一份输入在哪台机器上都挑出同一份。

用法：python -I select.py <候选目录> <每领域上限> <输出.jsonl> [<子领域权重.json>]

规则：
1. 只收过了机械自检的候选（<来源>.validated.jsonl 里 ok 的），并跳过标注审查后裁定去掉的（同目录 adjudication.json 的 drop）。
2. 领域的名额按子领域分：给了权重就按权重（取自商业产品调研），没给就平分；一个子领域用不满的分给别的。
3. 子领域内按来源平分，一个来源在一个子领域里至多拿领域上限的一半（同一来源出自同一种做法，彼此相关；同 compaction 的 SOURCE_CAP）。
4. 来源内每个同源组至多一条、每个模板家族至多领域上限的五分之一（同模板派生的题彼此相关，H 路）；家族内先在语言之间轮、同一语言里再在起点距离档之间轮，次序由固定种子定。
"""

import hashlib
import json
import pathlib
import sys
from collections import defaultdict

SEED = "official-tools-use-select-2026-12-10"
DROPPED = json.loads((pathlib.Path(__file__).resolve().parent / "adjudication.json").read_text(encoding="utf-8"))["drop"]


def rank(sample_id):
    return hashlib.sha256(f"{SEED}|{sample_id}".encode()).hexdigest()


def band(d0):
    return "d0<=2" if d0 <= 2 else "d0<=5" if d0 <= 5 else "d0>5"


def load(folder):
    folder = pathlib.Path(folder)
    out = []
    for cand in sorted(folder.glob("*.candidates.jsonl")):
        source = cand.name[: -len(".candidates.jsonl")]
        verdicts = {}
        validated = folder / f"{source}.validated.jsonl"
        if validated.exists():
            for line in validated.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    v = json.loads(line)
                    verdicts[v["id"]] = v
        for line in cand.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            sample = json.loads(line)
            v = verdicts.get(sample["id"])
            if v is None or not v.get("ok") or sample["id"] in DROPPED:
                continue
            sample["d0"] = v.get("d0")
            sample["dag"] = v.get("dag")
            out.append(sample)
    return out


def take_round_robin(samples, n, family_cap):
    """同源组至多一条、家族至多 family_cap 条；先把家族铺开（每轮每个家族一条），再在家族内按（语言, 起点距离档）错开取。"""
    families = defaultdict(list)
    for s in sorted(samples, key=lambda s: rank(s["id"])):
        families[s.get("family") or s["group"]].append(s)
    for family, members in families.items():
        # 先在语言之间轮（每种语言轮到一条），同一种语言里再在起点距离档之间轮：语言不因为档多就多拿。
        by_language = defaultdict(lambda: defaultdict(list))
        for s in members:
            by_language[s["language"]][band(s["d0"] or 0)].append(s)
        queues = {}
        for language, bands in by_language.items():
            queue, keys = [], sorted(bands)
            while any(bands[k] for k in keys):
                for k in keys:
                    if bands[k]:
                        queue.append(bands[k].pop(0))
            queues[language] = queue
        order, languages = [], sorted(queues, key=lambda l: rank(f"{family}|{l}"))
        while any(queues[l] for l in languages):
            for l in languages:
                if queues[l]:
                    order.append(queues[l].pop(0))
        families[family] = order
    seen, taken, picked = set(), defaultdict(int), []
    keys = sorted(families, key=lambda f: rank(f))
    while len(picked) < n:
        progressed = False
        for family in keys:
            if len(picked) >= n or taken[family] >= family_cap:
                continue
            while families[family]:
                s = families[family].pop(0)
                if s["group"] in seen:
                    continue
                seen.add(s["group"])
                taken[family] += 1
                picked.append(s)
                progressed = True
                break
        if not progressed:
            break
    return picked


def allocate(total, weights, capacity):
    """按权重分名额；某一格容量不够，余下的按权重再分给还有余量的格。"""
    alloc = {k: 0 for k in weights}
    left = total
    while left > 0:
        open_keys = [k for k in weights if alloc[k] < capacity[k]]
        if not open_keys:
            break
        weight_sum = sum(weights[k] for k in open_keys)
        given = 0
        for k in sorted(open_keys, key=lambda k: -weights[k]):
            share = max(1, round(left * weights[k] / weight_sum))
            share = min(share, capacity[k] - alloc[k], left - given)
            alloc[k] += share
            given += share
            if given >= left:
                break
        if given == 0:
            break
        left -= given
    return alloc


def main():
    folder, cap, out_path = sys.argv[1], int(sys.argv[2]), sys.argv[3]
    weights_by_domain = json.loads(pathlib.Path(sys.argv[4]).read_text()) if len(sys.argv) > 4 else {}
    by_domain = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    for s in load(folder):
        by_domain[s["domain"]][s["subdomain"]][s["source"]["name"]].append(s)
    report, chosen = {}, []
    for domain, subs in sorted(by_domain.items()):
        family_cap = max(1, cap // 5)
        capacity = {sub: sum(min(len({x["group"] for x in v}), family_cap * len({x.get("family") or x["group"] for x in v})) for v in srcs.values()) for sub, srcs in subs.items()}
        weights = {sub: weights_by_domain.get(domain, {}).get(sub, 1.0) for sub in subs}
        alloc = allocate(cap, weights, capacity)
        report[domain] = {}
        for sub, n in alloc.items():
            srcs = subs[sub]
            src_cap = {name: min(max(1, cap // 2), len({x["group"] for x in v}), family_cap * len({x.get("family") or x["group"] for x in v})) for name, v in srcs.items()}
            src_alloc = allocate(n, {name: 1.0 for name in srcs}, src_cap)
            picked = []
            for name, m in src_alloc.items():
                picked += take_round_robin(srcs[name], m, family_cap)
            chosen += picked
            report[domain][sub] = {"chosen": len(picked), "capacity": capacity[sub],
                                   "by_source": {name: sum(1 for p in picked if p["source"]["name"] == name) for name in srcs}}
    with open(out_path, "w", encoding="utf-8") as out:
        for s in chosen:
            out.write(json.dumps(s, ensure_ascii=False) + "\n")
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
