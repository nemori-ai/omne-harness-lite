"""WebShop 1,000 件商品小版：把来源这一设置下的目标转成本课题的样本，只做格式转换。

交代原文是来源生成的 instruction_text（合成目标：模板句加选项与价格上限；人写目标：众包写的句子加价格上限），
逐字放进 request，后面接一句 FRAMING。来源的网站把每个目标都当成购物任务交给 agent，instruction_text 本身不说要买，
而判分要的是下单（标注审查指出「Find me」被当成购买来判，2026-12-10），所以把来源环境给的这层意思写成一句。
来源没有这些目标的人工演示能用（见世界的 README），金标准是买下目标商品并选上目标选项。

家族：合成目标都出自同一个模板，算一个家族（同一模板派生的题彼此相关，问题定义 8.6）；人写目标各自一个家族。
"""

import hashlib
import importlib.util
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("world_webshop", HERE.parent.parent / "worlds" / "webshop" / "world.py")
world = importlib.util.module_from_spec(spec)
spec.loader.exec_module(world)

# 商品数据：来源 setup.sh 的 Google Drive 链接已 404，取两个独立镜像里逐字节相同的那份（世界的 README 记了出处）。
DATA_SHA256 = {
    "items_shuffle_1000.json": "30a4765c3a327af72d9a9a95a6b2486d516f0fa1d3ecd83681901ce82a21b269",
    "items_ins_v2_1000.json": "f88a36314a397b53b3d9c3fa5878e5f7b26d35019a51ec83fbedeca61a948f6f",
    "items_human_ins.json": "cf78667548a71786e1d9049c24b802e48e1084ad4bb021cae56ce1f6d96954a3",
}
FRAMING = "When you find it, buy it."
DATASET = {"synthetic": "princeton-nlp/WebShop, 1,000-product setup, synthetic goals",
           "human": "princeton-nlp/WebShop, 1,000-product setup, human-written goals"}


def _check_data():
    for name, digest in DATA_SHA256.items():
        actual = hashlib.sha256((world.ROOT / "data" / name).read_bytes()).hexdigest()
        if actual != digest:
            raise SystemExit(f"{name}: sha256 {actual} is not the pinned {digest}")


def candidates():
    _check_data()
    out, dropped = [], {}
    for kind in ("synthetic", "human"):
        for index, goal in enumerate(world.goals(kind)):
            sample = {
                "id": f"webshop/{kind}-{index}",
                "group": f"webshop/{goal['asin']}",
                "family": "webshop/synthetic-template" if kind == "synthetic" else f"webshop/human-{index}",
                "domain": "ecommerce",
                "subdomain": "shopping",
                "language": "en",
                "source": {"name": "webshop", "dataset": DATASET[kind], "version": world.SOURCE["commit"],
                           "license": "MIT", "terms": "open", "real_people": False, "row": f"{kind}/{index}"},
                "world": {"name": "webshop", "params": {"goals": kind, "goal": index}},
                "request": {"text": f"{goal['instruction_text']}\n\n{FRAMING}", "provenance": "source+framing"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": []},
                "construction": None,
            }
            sample["oracle"]["steps"] = world.oracle_steps(sample)
            out.append(sample)
    return out, dropped
