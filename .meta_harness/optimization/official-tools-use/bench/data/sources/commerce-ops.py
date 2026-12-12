"""电子商务的造题来源：Commerce Ops 世界（worlds/commerce-ops/）的十个题型家族，按种子出题，七种语言按种子轮换。

τ²-bench retail、WebShop 与 ECom-Bench 已收；商家后台、促销计价与退货闭环没有带题的公开来源（S-source-plan 第 9 节），
照构造附则造：题型取 G 电子商务的排序，规则写在工作目录的三份政策里，参照解由代码照政策算。Saleor 与 Medusa 要
PostgreSQL 等一套服务，这次不用，业务系统是我们写的。促销规则的形状（按比例、按件立减、整单立减、满额门槛、优先级、
独占即停止后续规则、券码与每人限用）参照 Magento 示例数据的购物车价格规则（OSL-3.0 与 AFL-3.0，钉在下面的提交），
只取规则形状，不取它的商品与文字。样本只存参数与金标准动作，build 照参数重建。
"""

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PER_FAMILY = 15
MAX_SEED = 60
MAGENTO = {"repo": "https://github.com/magento/magento2-sample-data", "commit": "f9cc8c04ba59329d3cbcf96bb3982fe2214b8dec",
           "files": {"app/code/Magento/SalesRuleSampleData/fixtures/sales_rules.csv":
                     "1fdbc663dfce7eda7e3de12b3f27510c189ef315a06392f36bf65323d42a8750",
                     "app/code/Magento/CatalogRuleSampleData/fixtures/catalog_rules.csv":
                     "650a3d747e0ccbc3469d721e53bd4f5d9fb33ddd15c72a0e9f4650f7c7ca8e7e"},
           "license": "OSL-3.0 and AFL-3.0 (dual); internal use and modification allowed"}


def _gen():
    name = "otu_commerce_gen"
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE.parent.parent / "worlds/commerce-ops/gen.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


def candidates():
    g = _gen()
    out, dropped = [], {}
    for family, fam in g.FAMILIES.items():
        made_count = seed = 0
        while made_count < PER_FAMILY and seed < MAX_SEED:
            params = {"family": family, "seed": seed, "generator": g.GEN_VERSION}
            seed += 1
            try:
                made = g.generate(params)
            except (g.Skip, ValueError) as exc:
                key = f"{family}:{str(exc).split(':')[0]}"
                dropped[key] = dropped.get(key, 0) + 1
                continue
            made_count += 1
            lang = made["lang"]
            sid = f"commerce-ops/{family}/{params['seed']:03d}-{lang}"
            out.append({
                "id": sid,
                "group": sid,
                "family": f"commerce-ops/{family}",
                "domain": "ecommerce",
                "subdomain": fam["subdomain"],
                "language": lang,
                "source": {"name": "commerce-ops", "dataset": "constructed: Commerce Ops world generator (this repo)",
                           "version": g.GEN_VERSION,
                           "license": "constructed; promotion rule shapes from Magento sample data (OSL-3.0/AFL-3.0)",
                           "terms": "open", "real_people": False, "row": f"{family}/seed {params['seed']}/{lang}"},
                "world": {"name": "commerce-ops", "params": params},
                "request": {"text": made["request"], "provenance": "constructed"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": made["oracle"]},
                "construction": {
                    "built": ("minimal merchant back office of a fictional home goods web shop behind six non-resident "
                              "MCP endpoints (catalog, stock, orders, promotions, returns, payments), with the "
                              "merchandising guide, promotion policy and returns policy in the working directory; task: "
                              + fam["built"]),
                    "material": ("Fictional shop, products, suppliers, customers and orders from the generator's word "
                                 "lists in the instance language (no personal data). Promotion rule shapes follow "
                                 "Magento's sample cart and catalog price rules (" + MAGENTO["repo"] + " at "
                                 + MAGENTO["commit"] + ", " + MAGENTO["license"] + "); policies written for this world."),
                    "task_type": fam["g"], "generator": g.GEN_VERSION, "family": family, "seed": params["seed"],
                    "language": lang, "truth": made["truth"],
                    "rules": "Business rules live in the workspace policy files; the request carries no rules or tool hints.",
                    "confirmation": made["confirm"],
                },
            })
    return out, dropped
