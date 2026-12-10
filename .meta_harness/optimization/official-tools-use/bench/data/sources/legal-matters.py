"""法律案件世界的造题：五个家族按种子出题，真值由代码从 CUAD v1 标注与写定的规则算出（见 worlds/legal-matters/）。

没有现成的可执行来源能出这些题（S-source-plan 第 3 节：写的一面全空），所以照构造附则造：题型取 G 法律的排序，
材料是 CUAD v1 的真实合同（CC BY 4.0，钉 Zenodo 文件的 md5），利益冲突一族用虚构实体。
合同按一个固定的全局顺序分给各家族，一份合同只进一条题；生成失败的按原因计数。
语言随种子轮转（LANGS[seed % 7]），每个家族七种语言都有；合同正文是真实的英文原件，不译，题面、所内规程、
客户手册、案件与当事方的名字、人填的字段都按那种语言写。
"""

import importlib.util
import random
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
COUNTS = {"filing": 30, "version-compare": 35, "playbook-review": 30, "clause-extraction": 30, "conflict-check": 25}


LOCALIZATION = ("Written natively in this language by the generator's author (a model), not translated line by line and "
                "not reviewed by a native human (deviates from protocol 4.3). The contract text stays the English "
                "original; CUAD party names, clause category keys, profile field keys, jurisdiction values and other "
                "system enum values stay as the system defines them.")


def _gen():
    spec = importlib.util.spec_from_file_location("otu_legal_gen", HERE.parent.parent / "worlds/legal-matters/gen.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["otu_legal_gen"] = module
    spec.loader.exec_module(module)
    return module


def candidates():
    g = _gen()
    titles = sorted(g.pool())
    random.Random("legal-matters-assign").shuffle(titles)
    used, out, dropped = set(), [], {}
    for family, count in COUNTS.items():
        fam = g.FAMILIES[family]
        queue = iter([None] * 10_000) if fam["ok"] is None else iter(t for t in titles if fam["ok"](g.pool()[t]) is None)
        seed = 0
        while seed < count:
            contract = next(queue, False)
            if contract is False:
                dropped[f"{family}:pool-exhausted"] = count - seed
                break
            if contract in used:
                continue
            lang = g.LANGS[seed % len(g.LANGS)]
            params = {"family": family, "seed": seed, "lang": lang, "generator": g.GEN_VERSION}
            if contract:
                params["contract"] = contract
            try:
                made = g.generate(params)
            except ValueError as exc:
                key = f"{family}:{exc}"
                dropped[key] = dropped.get(key, 0) + 1
                continue
            if contract:
                used.add(contract)
                source = {"name": "legal-matters", "dataset": "CUAD v1 (The Atticus Project), Zenodo 10.5281/zenodo.4595826",
                          "version": "CUAD_v1.zip md5 c38f490a984420b8a62600db401fafd5", "license": "CC BY 4.0",
                          "terms": "open", "real_people": False, "row": contract}
                material = (f"CUAD v1 contract '{contract}' (a public SEC EDGAR exhibit between two companies; "
                            f"signatory names appear as filed) with its CUAD clause labels and normalized answers.")
            else:
                source = {"name": "legal-matters", "dataset": "constructed: seeded conflict-check register",
                          "version": g.GEN_VERSION, "license": "our generator", "terms": "open", "real_people": False,
                          "row": f"seed {seed}"}
                material = "Fictional entities from the generator's word lists; no external material."
            out.append({
                "id": f"legal-matters/{family}/{seed:03d}-{lang}",
                "group": f"legal-matters/{family}/{seed:03d}",
                "family": f"legal-matters/{family}",
                "domain": "legal",
                "subdomain": fam["subdomain"],
                "language": lang,
                "source": source,
                "world": {"name": "legal-matters", "params": params},
                "request": {"text": made["request"], "provenance": "constructed"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": made["oracle"]},
                "construction": {"built": fam["built"], "material": material, "task_type": fam["g"],
                                 "seniority": fam["seniority"], "generator": g.GEN_VERSION, "family": family,
                                 "seed": seed, "language": lang, "truth": made["truth"],
                                 "localization": LOCALIZATION if lang != "en" else None,
                                 "rules": "Business rules live in workspace handbook/ (and clients/*/contract-playbook.md "
                                          "for playbook reviews); the request carries no rules or tool hints."},
            })
            seed += 1
    return out, dropped
