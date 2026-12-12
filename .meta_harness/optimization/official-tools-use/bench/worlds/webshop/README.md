# WebShop 世界：搭建指南

导购与下单。原样用 [princeton-nlp/WebShop](https://github.com/princeton-nlp/WebShop)（MIT）的商品、检索、目标生成与奖励函数，钉在提交 `64fa2a5c15c7daa698b9ac93f5bb5437b634c9bd`。用来源 README 的 1,000 件商品小版（`setup.sh -d small`）；全量版的商品文件有 5,479,720,229 字节，每个世界进程都要整份载入，不用。

## 数据从哪来

来源 `setup.sh` 里的三个 Google Drive 链接 2026-12-10 读时都答 404。商品与属性取 Hugging Face 上两个独立镜像，两份逐字节相同；`items_human_ins.json` 与来源仓库 `baseline_models/data/` 里那份也逐字节相同。

| 文件 | sha256 | 取自 |
| --- | --- | --- |
| `items_shuffle_1000.json` | `30a4765c3a327af72d9a9a95a6b2486d516f0fa1d3ecd83681901ce82a21b269` | `HongbangYuan/webshop@0129d4a81dbdb827e76afd20a1e2c38b61098613`，`YWZBrandon/webshop-data@ce990fff5aee388db2706f07820c578ab68e0453` |
| `items_ins_v2_1000.json` | `f88a36314a397b53b3d9c3fa5878e5f7b26d35019a51ec83fbedeca61a948f6f` | 同上 |
| `items_human_ins.json` | `cf78667548a71786e1d9049c24b802e48e1084ad4bb021cae56ce1f6d96954a3` | 来源仓库 `baseline_models/data/` |

商品数据抓自真实电商，来源 README 没写出处与再分发条款。

## 装

要 Java 11（来源 `setup.sh` 装的是 openjdk 11；pyserini 0.17.0 自带的 Anserini 0.14.3 jar 靠它跑）。

```sh
brew install openjdk@11
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/princeton-nlp/WebShop.git
git -C WebShop checkout 64fa2a5c15c7daa698b9ac93f5bb5437b634c9bd
mkdir -p WebShop/data
for f in items_shuffle_1000.json items_ins_v2_1000.json; do
  curl -sSL -o WebShop/data/$f https://huggingface.co/datasets/HongbangYuan/webshop/resolve/0129d4a81dbdb827e76afd20a1e2c38b61098613/$f
done
cp WebShop/baseline_models/data/items_human_ins.json WebShop/data/
cd ~/.cache/otu
uv venv --python 3.12 venvs/webshop
VIRTUAL_ENV=~/.cache/otu/venvs/webshop uv pip install --no-deps "pyserini==0.17.0"
VIRTUAL_ENV=~/.cache/otu/venvs/webshop uv pip install "mcp==2.3.0" "uvicorn==0.56.0" "thefuzz==0.19.0" "rank_bm25==0.2.2" \
  "cleantext==1.1.4" "rich==12.4.4" "tqdm==4.64.0" "flask==3.1.3" "pyjnius==1.9.0" "spacy==3.8.21" "pandas==3.1.2" \
  "en_core_web_sm @ https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl"
echo "$(brew --prefix openjdk@11)/libexec/openjdk.jdk/Contents/Home" > venvs/webshop/java_home
echo "$HOME/.cache/otu/src/WebShop" > venvs/webshop/lib/python3.12/site-packages/webshop_src.pth
venvs/webshop/bin/python -I <本目录>/world.py prepare   # 建检索文档与 indexes_1k
```

不装 `python-Levenshtein`：来源的 requirements 也没装，thefuzz 0.19.0 用 difflib 算相似度，奖励里的模糊匹配照它。

## 自检

```sh
shasum -a 256 ~/.cache/otu/src/WebShop/data/*.json   # 三个值见上表
shasum -a 256 ~/.cache/otu/src/WebShop/search_engine/resources_1k/documents.jsonl   # 24fb9257c435accee9cc82e570dc8ec76a218d3b188222a84fdeb7fc5937d00e
~/.cache/otu/venvs/webshop/bin/python -I <本目录>/world.py selfcheck 2>/dev/null
# {"goals": {"synthetic": 6910, "human": 13}, "top3": ["B09HKZS7LV", "B08QVDNJC7", "B08K7LDM7Q"]}
```

6,910 与来源 README 里小版的「Loaded 6910 goals.」相同。

## 这个世界给什么

- 业务系统：接入点 `shop`，四个工具代替来源的 `search[...]` 与 `click[...]`。`search_products(query, page)` 走来源的 `get_top_n_product_from_keywords`（Lucene BM25，最多 50 条，每页 10 条）；`view_product(asin)` 给来源商品页与描述、特性两个子页上的内容（属性页来源缺省不显示，这里也不给）；`select_option(asin, option, value)` 只收商品自己列出的值；`buy_now(asin)` 下单，一次购物只能下一单。
- 状态：`shop.json`，每件商品选了什么，以及那一单（商品、选项、成交价）。成交价是来源 `generate_product_prices` 抽的价，区间价商品在页面上只显示区间，与来源相同。
- 工作目录：空。来源没有店规。
- 判据：来源的奖励是分级的，等于类型系数 ×（属性命中数 + 选项命中数 + 价格在限内）/（属性数 + 选项数 + 1）。拆成必经点：`type`（`get_type_reward` 的系数为 1）、每个 `attribute/…`（`get_attribute_reward` 对这一项命中）、每个 `option/…`（`get_option_reward` 对这一项命中）、指令写了价格上限时的 `price`。每项的判法就是来源对那一项的判法，全部成立当且仅当来源奖励为 1；`checks` 另报 `source_reward` 供核对。没有可破坏的检查：只有一张购物记录。
- 代价：每个选项 1（一次选择）；搜索、看详情、下单三次调用分给类型、各属性与价格，每项至少 1，这几项多于三项时总数超过最短路。
- 金标准：搜索指令里价格之前的那段话，看目标商品，逐个选上目标选项，下单。来源有人工演示（`baseline_models/data/il_trajs_finalized_images.zip`，1,571 条，在全量商品上录的），按指令文字只有一条对上小版的人写目标，它买的商品 B07XF88S2L 不在这 1,000 件里，所以一条也用不上。

## 与来源不同的地方

- 来源在建商店时用没设种子的 `random` 抽区间价与指令里的价格上限，每个进程不同。这里建商店前 `random.seed(233)`（来源打乱目标用的种子），之后的次序与来源 `SimServer` 构造相同，价格与指令从此固定。
- `engine.py` 从 `pyserini.search.lucene` 取 `LuceneSearcher`，而 pyserini 0.17.0 的 `search`、`search.lucene` 两个包的 `__init__` 还会载入 faiss、torch、transformers。这里绕开这两个 `__init__`，原样载入 pyserini 的 `_searcher.py`，检索仍由同一个 jar 做。
- spaCy 用 3.8.21 与 `en_core_web_sm` 3.8.0（来源钉 3.3.0，装不上 Python 3.12）。只影响 `type` 一项里名词的切分。
- 来源的选项状态是整个会话共用的、换商品不清空；这里按商品分开记。

## 验证结果

2026-12-10 量：6,923 条候选（合成 6,910，人写 13），过 6,465 条（合成 6,452，人写 13）。没过的 458 条都是 `oracle-does-not-finish`，剩下的都是选项项（457 条一个，1 条两个）：买下目标商品并选上目标选项，来源自己的奖励仍不到 1。原因在来源的 `get_option_reward`：买下的选项值先过 `normalize_color`，值里含某个颜色词的子串就整个换成那个词（`rectangular` 含 `tan`，`r.brown2070` 含 `brown`）；合成目标的选项是（名, 值）对，这一步对它不起作用，于是同一个值配不上，得分 24、45，门槛是 85。
