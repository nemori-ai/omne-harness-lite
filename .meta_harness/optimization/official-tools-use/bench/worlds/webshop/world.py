"""WebShop 的导购与下单世界（princeton-nlp/WebShop，MIT，钉在 SOURCE 的提交）。

用来源自己的 1,000 件商品小版（README 的「-d small」）：商品、属性、搜索引擎（Anserini 0.14.3 的
BM25，pyserini 0.17.0 建索引与检索）、目标生成与奖励函数都原样调来源的 engine.py 与 goal.py，不重写。
来源的网页动作（search[...]、click[...]）换成四个有类型的业务工具，挂成接入点 shop。

状态是这一次购物的记录，存成 <状态目录>/shop.json：每件商品选了哪些选项，以及唯一一次下单。
来源的奖励是分级的：类型系数 ×（属性命中数 + 选项命中数 + 价格是否在限内）/（属性数 + 选项数 + 1）。
必经点照它拆：类型（系数为 1）、每个目标属性、每个目标选项、指令写了价格上限时的价格，各一个，
判法就是来源对那一项的判法；全部成立当且仅当来源的奖励为 1。

用法：python -I world.py prepare   建来源的检索文档与 1k 索引（README 的安装步骤）。
"""

import contextlib
import importlib.util
import json
import os
import pathlib
import random
import subprocess
import sys
import types

SOURCE = {"repo": "https://github.com/princeton-nlp/WebShop", "commit": "64fa2a5c15c7daa698b9ac93f5bb5437b634c9bd",
          "license": "MIT", "terms": "open"}
ROOT = pathlib.Path(os.environ.get("OTU_WEBSHOP_SRC", "~/.cache/otu/src/WebShop")).expanduser()
NUM_PRODUCTS = 1000
# 来源在 load_products 与 get_goals 里用未设种子的 random 抽区间价与价格上限，每个进程不同。
# 这里在建商店之前设一次种子，取来源打乱目标时用的 233，商品价与指令里的价格上限从此固定。
PRICE_SEED = 233
NO_PRICE_BOUND = 1000000
ENDPOINT = ("shop", "Online shop: search the product catalogue, look at a product and its options, and buy it.")


def _java_home():
    pinned = pathlib.Path(sys.prefix) / "java_home"
    if pinned.exists():
        return pinned.read_text(encoding="utf-8").strip()
    return os.environ.get("JAVA_HOME", "")


def _bind_lucene():
    """engine.py 从 pyserini.search.lucene 取 LuceneSearcher。pyserini 0.17.0 的 search 与 lucene 两个包的
    __init__ 还会拉起稠密检索（faiss、torch、transformers），这里绕过这两个 __init__，原样载入它的
    _searcher.py，检索仍由同一个 Anserini 0.14.3 jar 做。"""
    if "pyserini.search.lucene" in sys.modules:
        return
    os.environ["JAVA_HOME"] = _java_home()
    import pyserini
    base = pathlib.Path(pyserini.__file__).parent / "search"
    search = types.ModuleType("pyserini.search")
    search.__path__ = [str(base)]
    sys.modules["pyserini.search"] = search
    spec = importlib.util.spec_from_file_location("pyserini.search._base", base / "_base.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    search.JQuery, search.JQueryGenerator = module.JQuery, module.JQueryGenerator
    lucene = types.ModuleType("pyserini.search.lucene")
    lucene.__path__ = [str(base / "lucene")]
    sys.modules["pyserini.search.lucene"] = lucene
    import pyserini.search.lucene._searcher as searcher
    lucene.LuceneSearcher = searcher.LuceneSearcher


_SHOPS = {}


class _Shop:
    """来源 SimServer 构造时做的事，照它的次序：载商品、建检索、生成目标、以 233 打乱目标。"""

    def __init__(self, human):
        _bind_lucene()
        from web_agent_site.engine.engine import init_search_engine, load_products
        from web_agent_site.engine.goal import get_goals
        from web_agent_site.utils import DEFAULT_FILE_PATH
        with contextlib.redirect_stdout(sys.stderr):  # 来源用 rich 往 stdout 打进度，cli.py 的 stdout 只给 JSON
            random.seed(PRICE_SEED)
            self.products, self.items, self.prices, _ = load_products(
                filepath=DEFAULT_FILE_PATH, num_products=NUM_PRODUCTS, human_goals=human)
            self.search_engine = None
            self.goals = get_goals(self.products, self.prices, human)
            random.seed(233)
            random.shuffle(self.goals)

    def search(self, keywords):
        from web_agent_site.engine.engine import get_top_n_product_from_keywords, init_search_engine
        if self.search_engine is None:
            with contextlib.redirect_stdout(sys.stderr):
                self.search_engine = init_search_engine(num_products=NUM_PRODUCTS)
        return get_top_n_product_from_keywords(keywords, self.search_engine, self.products, self.items)


def _shop(sample):
    kind = sample["world"]["params"]["goals"]
    if kind not in _SHOPS:
        _SHOPS[kind] = _Shop(human=(kind == "human"))
    return _SHOPS[kind]


def goals(kind):
    """来源这一设置下的全部目标，次序即来源的会话编号（session_int）。"""
    return _shop({"world": {"params": {"goals": kind}}}).goals


def _goal(sample):
    return _shop(sample).goals[sample["world"]["params"]["goal"]]


def _read(state):
    return json.loads((state / "shop.json").read_text(encoding="utf-8"))


def _write(state, record):
    (state / "shop.json").write_text(json.dumps(record, ensure_ascii=False, indent=1), encoding="utf-8")


def build(sample, state, workspace):
    """起点：什么都没选，也没下单。工作目录空着：来源没有店规文档。"""
    state.mkdir(parents=True, exist_ok=True)
    _goal(sample)
    _write(state, {"selections": {}, "purchase": None})
    workspace.mkdir(parents=True, exist_ok=True)


class _Live:
    def __init__(self, sample, state):
        self.shop, self.state = _shop(sample), state
        self.record = _read(state)

    def save(self):
        _write(self.state, self.record)

    def _product(self, asin):
        product = self.shop.items.get(asin.strip().upper())
        if product is None:
            raise ValueError(f"No product with ASIN {asin!r} in this shop.")
        return product

    def _open(self):
        if self.record["purchase"] is not None:
            raise ValueError("The order is already placed: this shopping session has ended.")

    def search_products(self, query: str, page: int = 1) -> dict:
        """Search the catalogue with keywords. Returns at most 10 products per page, out of at most 50 matches."""
        from web_agent_site.engine.engine import get_product_per_page
        keywords = query.lower().split(" ")  # 来源的 step() 先转小写，SimBrowser.search 按空格切
        if not query.strip():
            raise ValueError("The search query is empty.")
        found = self.shop.search(keywords)
        shown = get_product_per_page(found, page)
        return {"query": query, "page": page, "total": len(found),
                "products": [{"asin": p["asin"], "title": p["Title"], "price": p["Price"]} for p in shown]}

    def view_product(self, asin: str) -> dict:
        """Show one product: title, price, rating, the options you can choose, its features and description."""
        product = self._product(asin)
        return {"asin": product["asin"], "title": product["Title"], "price": product["Price"],
                "rating": product["Rating"], "options": product["options"],
                "features": product["BulletPoints"], "description": product["Description"]}

    def select_option(self, asin: str, option: str, value: str) -> dict:
        """Choose one value for one option of a product (for example its color or size) before you buy it."""
        self._open()
        product = self._product(asin)
        name, choice = option.strip().lower(), value.strip().lower()
        if name not in product["options"]:
            raise ValueError(f"Product {product['asin']} has no option {option!r}. Its options: {sorted(product['options'])}.")
        if choice not in product["options"][name]:
            raise ValueError(f"Option {name!r} of product {product['asin']} has no value {value!r}. "
                             f"Its values: {product['options'][name]}.")
        self.record["selections"].setdefault(product["asin"], {})[name] = choice
        return {"asin": product["asin"], "selected": self.record["selections"][product["asin"]]}

    def buy_now(self, asin: str) -> dict:
        """Buy one product with the options chosen for it. You can buy only once: the purchase ends the session."""
        self._open()
        product = self._product(asin)
        options = dict(self.record["selections"].get(product["asin"], {}))
        price = self.shop.prices[product["asin"]]
        self.record["purchase"] = {"asin": product["asin"], "options": options, "price": price}
        return {"order": "placed", "asin": product["asin"], "title": product["Title"], "options": options,
                "price": round(price, 2)}

    def endpoints(self):
        name, purpose = ENDPOINT
        tools = {}
        for tool in ("search_products", "view_product", "select_option", "buy_now"):
            fn = getattr(self, tool)
            tools[tool] = (fn, fn.__doc__)
        return {name: {"purpose": purpose, "tools": tools}}


def open_live(sample, state):
    return _Live(sample, state)


def _goal_options(goal):
    """get_reward 交给 get_option_reward 的样子：合成目标是 (名, 值) 对，人写的目标是值。"""
    options = goal["goal_options"]
    return list(options.items()) if isinstance(options, dict) else list(options)


def _option_id(option):
    return f"option/{option[0]}: {option[1]}" if isinstance(option, tuple) else f"option/{option}"


def milestones(sample):
    """必经点与代价，只依赖目标。来源奖励的每一项一个。

    代价按金标准最短路数业务调用：每个选项一次选择；找到并买下这件商品要搜索、看详情、下单三次，
    分给「这件商品对不对」的几项（类型、各属性、价格），每项至少 1，多出三项时总数超过最短路。"""
    goal = _goal(sample)
    facets = [("type", None)] + [("attribute", a) for a in goal["attributes"]]
    if goal["price_upper"] < NO_PRICE_BOUND:
        facets.append(("price", None))
    points, seen = [], {}
    for index, (kind, value) in enumerate(facets):
        base = kind if value is None else f"{kind}/{value}"
        seen[base] = seen.get(base, 0) + 1
        points.append({"id": base if seen[base] == 1 else f"{base}#{seen[base]}", "kind": kind, "value": value,
                       "cost": max(1, 4 - len(facets)) if index == 0 else 1})
    for option in _goal_options(goal):
        base = _option_id(option)
        seen[base] = seen.get(base, 0) + 1
        points.append({"id": base if seen[base] == 1 else f"{base}#{seen[base]}", "kind": "option", "value": option,
                       "cost": 1})
    return goal, points


def _met(shop, goal, point, purchase):
    from web_agent_site.engine.goal import get_attribute_reward, get_option_reward, get_type_reward
    if purchase is None:
        return False
    product = shop.items[purchase["asin"]]
    if point["kind"] == "type":
        return get_type_reward(product, goal)["r_type"] == 1.0
    if point["kind"] == "attribute":
        return get_attribute_reward(product, {**goal, "attributes": [point["value"]]})[1] == 1
    if point["kind"] == "price":
        return purchase["price"] <= goal["price_upper"]
    return get_option_reward(list(purchase["options"].values()), [point["value"]])[1] == 1


def checks(sample, state, workspace, initial_state):
    from web_agent_site.engine.goal import get_reward
    shop = _shop(sample)
    goal, points = milestones(sample)
    purchase = _read(state)["purchase"]
    earnable = [{"id": p["id"], "cost": p["cost"], "ok": _met(shop, goal, p, purchase)} for p in points]
    reward = None
    if purchase is not None:
        reward = get_reward(shop.items[purchase["asin"]], goal, price=purchase["price"], options=purchase["options"])
    # 只有一张购物记录，能改的都在必经点里：没有别的记录可破坏。
    return {"earnable": earnable, "breakable": [], "source_reward": reward}


def oracle_steps(sample):
    """来源没有这些合成目标的人工演示：金标准买下目标商品，并逐个选上目标选项。"""
    goal = _goal(sample)
    shop = _shop(sample)
    product = shop.items[goal["asin"]]
    query = goal["instruction_text"].split(", and price lower than")[0]
    steps = [{"tool": "search_products", "args": {"query": query}}]
    # 目标不在第 1 页时逐页翻到它所在的那页：agent 不翻页就见不到它的编号（标注审查指出，2026-12-10）。
    found = [p["asin"] for p in shop.search(query.lower().split(" "))]
    if goal["asin"] in found:
        for page in range(2, found.index(goal["asin"]) // 10 + 2):
            steps.append({"tool": "search_products", "args": {"query": query, "page": page}})
    steps.append({"tool": "view_product", "args": {"asin": goal["asin"]}})
    for option in _goal_options(goal):
        name, value = _option_choice(product, option)
        if name is not None:
            steps.append({"tool": "select_option", "args": {"asin": goal["asin"], "option": name, "value": value}})
    steps.append({"tool": "buy_now", "args": {"asin": goal["asin"]}})
    return steps


def _option_choice(product, option):
    """目标选项落到商品的哪一个选项值上：合成目标自带选项名；人写的只有值，先找相等的值，再照来源的匹配法找。"""
    from web_agent_site.engine.goal import get_option_reward
    if isinstance(option, tuple):
        return option
    for name, values in product["options"].items():
        if option in values:
            return name, option
    for name, values in product["options"].items():
        for value in values:
            if get_option_reward([value], [option])[1] == 1:
                return name, value
    return None, None


def replay(sample, state, workspace, k):
    """前 k 步金标准直接调业务工具，不经模型。"""
    live = _Live(sample, state)
    for step in sample["oracle"]["steps"][:k]:
        getattr(live, step["tool"])(**step["args"])
    live.save()


def prepare():
    """README 的安装步骤：照来源的 setup.sh 建检索文档（convert_product_file_format.py）与 1k 索引。"""
    engine_dir = ROOT / "search_engine"
    for name in ("resources", "resources_100", "resources_1k", "resources_100k", "indexes"):
        (engine_dir / name).mkdir(exist_ok=True)
    _bind_lucene()
    import runpy
    here = os.getcwd()
    os.chdir(engine_dir)
    try:
        with contextlib.redirect_stdout(sys.stderr):
            runpy.run_path(str(engine_dir / "convert_product_file_format.py"), run_name="__main__")
    finally:
        os.chdir(here)
    import pyserini
    jar = next((pathlib.Path(pyserini.__file__).parent / "resources/jars").glob("anserini-*-fatjar.jar"))
    # run_indexing.sh 里 1k 那一条：python -m pyserini.index.lucene 只是把参数交给 IndexCollection.main。
    subprocess.run([str(pathlib.Path(_java_home()) / "bin/java"), "-cp", str(jar), "io.anserini.index.IndexCollection",
                    "-collection", "JsonCollection", "-input", str(engine_dir / "resources_1k"),
                    "-index", str(engine_dir / "indexes_1k"), "-generator", "DefaultLuceneDocumentGenerator",
                    "-threads", "1", "-storePositions", "-storeDocvectors", "-storeRaw"], check=True)


def selfcheck():
    """README 的自检：两种目标的条数，与一条固定查询的前三个结果（走到 Anserini 索引）。"""
    shop = _shop({"world": {"params": {"goals": "synthetic"}}})
    top = [p["asin"] for p in shop.search("decorative pillows".split(" "))[:3]]
    print(json.dumps({"goals": {kind: len(goals(kind)) for kind in ("synthetic", "human")}, "top3": top}))


if __name__ == "__main__" and sys.argv[1:] in (["prepare"], ["selfcheck"]):
    {"prepare": prepare, "selfcheck": selfcheck}[sys.argv[1]]()
