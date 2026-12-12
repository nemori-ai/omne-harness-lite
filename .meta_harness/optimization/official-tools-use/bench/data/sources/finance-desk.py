"""公司财务、会计与审计的造题来源：Finance Desk 世界（worlds/finance-desk/）的十个题型家族，按种子出题，七种语言。

CloseBench 与 ledger-harness 已经覆盖月结、对账、记账与审计检查；审计抽样、预算、税务与交易归类没有可执行的公开来源
（S-source-plan 第 7 节），照构造附则造：题型取 G 财务的排序，规则写在工作目录的文档里，税率与税务处理照各法域公开的
税率表与法条（出处随税务指南进工作目录，核过的日期写在世界的 README），抽样的置信系数照 AICPA 审计抽样指南的泊松
上限。公司、人、客户、供应商全是生成器从词表拼出来的虚构名字。样本只存参数与金标准动作，build 照参数重建。
语言按种子轮换（LANGS[seed % 7]），每种语言对应一个法域与币种。
"""

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PER_FAMILY = 15


def _gen():
    name = "otu_fd_gen"
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE.parent.parent / "worlds/finance-desk/gen.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


def candidates():
    g = _gen()
    out, dropped = [], {}
    for family, fam in g.FAMILIES.items():
        for seed in range(PER_FAMILY):
            params = {"family": family, "seed": seed, "generator": g.GEN_VERSION}
            try:
                made = g.generate(params)
            except g.Skip as exc:
                key = f"{family}:no-clean-instance"
                dropped[key] = dropped.get(key, 0) + 1
                print(f"{family} seed {seed}: {exc}", file=sys.stderr)
                continue
            lang = made["language"]
            sid = f"finance-desk/{family}/{seed:03d}-{lang}"
            out.append({
                "id": sid,
                "group": sid,
                "family": f"finance-desk/{family}",
                "domain": "finance",
                "subdomain": fam["subdomain"],
                "language": lang,
                "source": {"name": "finance-desk", "dataset": "constructed: Finance Desk world generator (this repo)",
                           "version": g.GEN_VERSION,
                           "license": "constructed; cited tax rate tables, statutes and the AICPA sampling factors "
                                      "are public material",
                           "terms": "open", "real_people": False, "row": f"{family}/seed {seed}"},
                "world": {"name": "finance-desk", "params": params},
                "request": {"text": made["request"], "provenance": "constructed"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": made["oracle"]},
                "construction": {
                    "built": ("small accounting system of a fictional company behind five non-resident MCP endpoints "
                              "(books, banking, tax, budget, audit) with the company's rule documents in the working "
                              "directory; task: " + fam["built"]),
                    "material": ("Fictional companies, people, customers, suppliers and amounts from the generator's "
                                 "word lists (no personal data). Tax rates and treatments follow the published rate "
                                 f"table and statutes of jurisdiction {made['jurisdiction']}, cited in the workspace "
                                 "tax guide; audit sampling factors are the Poisson upper limits of the AICPA Audit "
                                 "Guide Audit Sampling, rounded up to two decimals."),
                    "task_type": fam["g"],
                    "generator": g.GEN_VERSION, "family": family, "seed": seed, "attempt": made["attempt"],
                    "language": lang, "jurisdiction": made["jurisdiction"],
                    "rules": "Business rules live in the workspace documents; the request carries no rules or tool hints.",
                    "confirmation": made["confirmation"],
                    "truth": made["truth"],
                },
            })
    return out, dropped
