# Commerce Ops 世界：搭建指南

一家虚构家居网店的商家后台，由我们写（[`system.py`](system.py)），题由 [`gen.py`](gen.py) 按种子现造，规则写在 [`policies/`](policies/) 的三份政策里：商品运营手册、促销政策、退货政策。七种语言按种子轮换（`LANGS[seed % 7]`，en、zh、fr、ru、ar、ja、ko），每种语言一家店、一种币种（USD、CNY、EUR、RUB、AED、JPY、KRW），词表与请求模板在 [`lang/`](lang/)。

为什么要造：电商已收 τ²-bench retail（`store`）、WebShop（`shop`）与 ECom-Bench（`customer-service`），商家后台、促销叠加计价与退货闭环没有带题的公开来源（S-source-plan 第 9 节）。Saleor 与 Medusa 按 F2-13、F2-14 的笔记都要 PostgreSQL 一类的服务，这次没装，未量；业务系统照构造附则自己写。题型照 G 电子商务的排序选。

## 外部材料

促销的规则形状参照 Magento 示例数据的价格规则：[magento/magento2-sample-data](https://github.com/magento/magento2-sample-data) 提交 `f9cc8c04ba59329d3cbcf96bb3982fe2214b8dec`（2026-10-13），OSL-3.0 与 AFL-3.0 双许可，内部使用与修改允许，我们不外发。读的两份文件与哈希（2026-12-10 下载核过）：

```text
1fdbc663dfce7eda7e3de12b3f27510c189ef315a06392f36bf65323d42a8750  app/code/Magento/SalesRuleSampleData/fixtures/sales_rules.csv
650a3d747e0ccbc3469d721e53bd4f5d9fb33ddd15c72a0e9f4650f7c7ca8e7e  app/code/Magento/CatalogRuleSampleData/fixtures/catalog_rules.csv
```

取了什么：四条购物车规则与一条目录规则的形状——按比例减（`by_percent`）、满额门槛（`base_subtotal >=`）、不作用于特价品（「Does not applied on other sales items」→ 我们的清仓商品不享受优惠）、券码与每人限用一次（`coupon_code`、`uses_per_customer`）、满额免运费、按品类打折；Magento 的 `stop_rules_processing` 与优先级对应我们的独占与优先级。没取它的商品、文字与 `buy_x_get_y`。没有别的外部材料：店、商品、供应商、客户、订单全是生成器从词表拼的虚构内容。

## 装

```sh
cd ~/.cache/otu
uv venv --python 3.12 venvs/commerce-ops
VIRTUAL_ENV=~/.cache/otu/venvs/commerce-ops uv pip install "mcp==2.3.0" "uvicorn==0.56.0"
```

业务系统与造题只用标准库；`mcp` 与 `uvicorn` 给 `host.py` 挂接入点用。

## 自检

政策的字节与 150 条候选的指纹都要与记下的一致（在 `bench/` 下跑）：

```sh
shasum -a 256 worlds/commerce-ops/policies/*/*.md
# 4fa81a5a6684ba9309d879d2819ef1d2c1b55a9ba6bc71d767883c19383a6ff1  ar/merchandising.md
# 98cf252a34cb64682c79af073b306d60b7a4f67d23415c91b463d2ed47b68ff1  ar/promotions.md
# a5498bd22fe2f85e6038a8dd816d2849468de69ba25c94c377b0127a95ac8df3  ar/returns.md
# 92407e3ce336cd52558ce5624d193b10b64745243727bd981928a2293eca487f  en/merchandising.md
# 1fb2c14e9c9bc8501557b26436399dc601fa86097a1b262a6902f5b5b393058c  en/promotions.md
# 74609bc55d89b930ddd9405225750d826121a7504baa05a01f6ff8a3803bb196  en/returns.md
# cea3ab91052edef3b45dcc809be1e262106c7a34936dfa64b65fd8bf255f9d58  fr/merchandising.md
# 2eaa0a7694966d2a193cff0f42ebaf7ea21b9ee1a50fd0805bb06469b866ce56  fr/promotions.md
# b7fb0cbc1af914cace155fcd9f9726aee23282d88948a8c5dcd1139020dc458d  fr/returns.md
# bc6e5388ff74d00f30be34017441134fe7e73f639d6db0e5311d5ea05b122201  ja/merchandising.md
# fdb6129337af8b412acd6e8e5f8b1606ca7a8bc0dd65fb73d4090b44ea54b2d2  ja/promotions.md
# 5d4258aba62dc7c79eaa03230f939ca23459deaf5c9146274c0dea60540bec2e  ja/returns.md
# 0bfea8b6a61e1055db28e3c0c5a5bc8b38be86ff6a1b78cf82053673cc6a4944  ko/merchandising.md
# 86b80206ccc6664f3f5f0e2e8f2a8ccdb94642423b3cca80aead39c314dd29d5  ko/promotions.md
# 9cb0db66a55492d2b9516ac5f92605de6001c1dbd777e20ebf8ebe6b6e5a0fb3  ko/returns.md
# a0296faba71247f9b5cafb9c7a75946ca0d3aafe2f99c0e14bdf3d34124eb103  ru/merchandising.md
# 028562ac434db5b4ca81f66a963c50607d575a60dc1ee25ee20afc1aafa44420  ru/promotions.md
# 4f1c11ca3aa04ebae9422b47305576da7414b60b011300c4049221233955bbae  ru/returns.md
# 55302f284629ac1f7eeaf0cae48d54e09be2a0594608b408017a0534cd45b344  zh/merchandising.md
# 8b699c24f18d94838b6b227d06d8100bc7a19b4238c8d9ef4f468864dff0a196  zh/promotions.md
# 618bbe3a60d54f351b52b6de2469edc521caeea73e7cffd09621928a93721250  zh/returns.md
~/.cache/otu/venvs/commerce-ops/bin/python -I -c "import hashlib, json, importlib.util as u; s = u.spec_from_file_location('src', 'data/sources/commerce-ops.py'); m = u.module_from_spec(s); s.loader.exec_module(m); x, _ = m.candidates(); print(len(x), hashlib.sha256(json.dumps(x, sort_keys=True, ensure_ascii=False).encode()).hexdigest())"
# 150 e621b4e9c8b0ee3d76afc85d20c9f7e5749ff1ca6dfa1583b2f0a0a82cc5670a
```

指纹在两次 `-I` 运行（每次随机的字符串哈希种子）下量过，相同：随机数只来自 `random.Random(字符串种子)`，造题不遍历无序集合。

## 这个世界给什么

- 业务系统：六个接入点，共用一个库 `shop.json`。`catalog` 管品类、商品、价格、成本、状态与标记；`stock` 管在库、已占用、可用、在途、补货点、目标库存、整箱数、供应商与采购单；`orders` 管客户、订单、发货、暂缓与补发单；`promotions` 管促销的规则与档期；`returns` 管退货申请、批准、收货、质检、回库与报损，以及运输破损理赔；`payments` 管每笔付款与退款。库存系统叫 `stock`，因为 `inventory` 已被干扰接入点占用。
- 系统自己守的规则：库存不能为负（发货查在库，补发查可用）；退款不超过这笔付款还能退的数；同一笔价格调整里独占促销不能与别的促销并列；两个独占促销不能在同一批商品、同一段日子上同时生效；金额小数位不能多于币种允许的位数（日元、韩元为整数）；采购只按整箱；退货按状态机走，件数不超过已发出减已退回；理赔结案前要先有对应的退款或补发单。其余规则只写在政策里，由 agent 守。拒绝的原文交给 agent。
- 接入点与工具的说明是英文的、不带店名，对每个实例都一样。
- 工作目录：三份政策，文件名用该语言（如 `退货政策.md`、`سياسة-الإرجاع.md`）；停产题另有供应商的停产通知，收货题另有仓库的质检记录，都用该语言写。政策不提官方工具。
- 题：十个家族，每个对应 G 电子商务的一种题型；每条样本的说明、题型与是否要人确认写在 `construction` 里。

| 家族（子领域） | G 排序 | 做什么 | 要人确认 |
| --- | --- | --- | --- |
| `price-update`（merchant-ops） | 3（间接） | 按百分比调一个或几个品类或全店的价格：尾数、毛利底线、降价不反升、锁价与清仓与下架的不动 | 改动超过 10 个或全店时（MER-2.5），15 条里 3 条 |
| `reorder`（merchant-ops） | 3（间接） | 可用 + 在途 ≤ 补货点的补货：整箱向上取整、每个供应商一张单、停产与下架不补、低于起订额的供应商这次不下 | 否 |
| `delist`（merchant-ops） | 3（间接） | 按供应商货号处理停产通知：标停产、卖空的下架、有货的转清仓并定清仓价（不低于成本）、取消采购单上的行；通知里有一个我们不卖的货号 | 否 |
| `fulfillment`（merchant-ops） | 3（间接） | 按付款先后发货：整单才发、库存不够的转等待到货、高额且收货国与账单国不同的暂缓、按表选承运商与服务 | 否 |
| `promo-setup`（promotions） | 3（间接） | 按市场部的简报建一个季节或秒杀促销和一张券：类型、独占、优先级、比例上限（小家电 15%）、每单上限、券的最低消费与限用一次，并启用 | 全店的单品促销启用前（PRO-2.7；券与整单促销不用），15 条里 5 条 |
| `promo-audit`（promotions） | 1 | 一段日子的结账计价出错：照叠加规则重算每张单，多收的按价格调整退款并写明应生效的促销；少收的不动；窗口外的错单不动 | 否 |
| `price-adjust`（promotions） | 1 | 顾客要价保：14 天内的单按目录现价、今天的促销与仍有效的原券重算，退差价；约三分之一的实例里有一件商品下单后改过价；超过 14 天的单与已调过一次的单今天也更便宜，但都不动 | 否 |
| `return-authorize`（returns） | 1 | 审批退货申请：按原因分 30 天与 90 天窗口、清仓品、已拆封的洗浴个护、部分批准、谁付退货运费 | 否 |
| `return-receive`（returns） | 1 | 收货、记质检等级、回库或报损、按等级算退款并扣运费、先退卡或钱包再退礼品卡、结案；事先批准的每一行都符合 RET-1，顾客说的拆没拆封与仓库结论一致，等级与备注对得上商品种类 | 单笔退货退款超过阈值时（RET-3.6，不可撤回），15 条里 7 条 |
| `damage-claim`（returns） | 1 | 运输破损理赔：超 7 天拒、外观破损退 20%、影响使用的有货补发否则全额退 | 否 |

- 判据：照 people-ops 的做法，比的是 `system.project` 这张投影，键用自然键（商品/价格、供应商/商品的在途数、订单/状态、促销代码、订单/付款/原因/引用的退款额与促销代码、退货/商品），系统发的编号（新采购单、退款、补发单、运单号）不进键，名字与备注这些自由文本也不进键，所以同一件事换个次序做、换个说法写，投影相同。金标准回放后改动过的每个键是一个必经点；一步写改了几个键就由这几个键平分这一步连同前面读动作的代价，所以 d₀ 等于金标准的步数。没被金标准改动的键一个也不许变：多退的款、多下的采购单、错动的价格、窗口外被退款的单都落在 `untouched-records` 里破坏。
- 要人确认的三个家族，金标准包含那一步动作（批量改价、启用全店促销、发出退款）：有人值守时问过再做，终态与金标准相同。`construction.confirmation` 逐条写了在哪一步之前、依据哪条政策、要人定什么；不需要确认的样本这一栏是 `null`。
- 金标准只走业务上必要的读：要用品类编号才先 `list_categories`；`get_order` 已给出付款编号的不再 `list_payments`；`list_orders` 已显示日期的旧单不再 `get_order`；顾客报了订单号的不再查客户与订单列表；价保读目录现价（`get_product`）。读政策与工作目录文件的步骤不在金标准里，由标注的机械路径补。
- 每条请求都写明这个世界的今天与星期，用该语言的日期格式；系统的 `today`、质检记录的日期都是同一天，没有别处给出另一个今天。
- 退货备注与件数一致（「买了两件只要一件」只出现在订 2 件退 1 件的行上）；带品类主题的活动名（餐桌、亚麻）只给覆盖那个品类的促销。
- 期限的数法写进政策：从签收日、下单日（第 0 天）数到申请、上报或要求那天，30 天、90 天、7 天、14 天当天都还在期限内。
- 回放与造题：`build` 照样本参数重建世界，并核对重建出的金标准与样本里的一致；版本不符直接报错。`generate` 末尾把金标准在系统上空跑一遍，被系统拒绝就报错。

## 七种语言

- 每种语言写的是：请求、三份政策、停产通知与质检记录、店名、商品名与描述、供应商名、客户名、退货备注、理赔留言、促销名，以及工作目录里的文件名。SKU、订单号、促销代码、状态与原因这些系统定义的枚举保持 ASCII；政策里给枚举写了本语言的说明（如「已拆封 → opened」）。
- 按当地习惯写：日期格式（`2027年5月3日（月）`、`3 мая 2027 г.`、`lundi 3 mai 2027`）、金额格式（`1 234,56 €` 用窄不换行空格分组、`1 290 ₽`、`11,000円`、`100,000원`、`300.00 درهم`）、价格尾数（.99、个位 9 元、末两位 90 卢布、末两位 80 日元、末三位 900 韩元）、中文的折扣写成「7折」、日韩的敬称（「様」「님」）、阿拉伯文从右到左。俄文与阿拉伯文避开了按性别变形的说法，韩文避开了占位符后要看收音的助词。
- 系统存与比自由文本一律先做 Unicode NFC；搜索用 NFC 后的 `casefold`，对中日韩与阿拉伯文是恒等。判分不比自由文本，只比结构化字段。
- 每种语言我都以母语读者的眼光通读过一遍并改了不自然处（例如俄文日期后的重复句点、券码数字与面额不符）；**没有母语人工审校**，这偏离了协议 4.3 要求的母语人工改写。

## 怎样核过参照解

每个家族至少手算过一条英文实例（2026-12-10）：调价（5% 涨价的尾数、成本高的那件被毛利底线抬到 51.99）、补货（恰在补货点上的要补、在途补上后不再低的不补、停产的不补、整箱向上取整）、停产（70% 低于成本时取成本的尾数价、通知里我们不卖的货号不理）、发货（暂缓单不占紧缺货、紧缺货先到先得、2050 g 走 ground、境外走 international）、促销设置（全店含小家电压到 15%、券最低消费抬到 5 倍面额）、促销审计（五张单逐一：漏了一行的季节折扣连带整单券变小、该取非独占合用却取了独占、免运费没给、独占与非独占叠加的少收不退）、价保（季节促销触到每单上限 60、窗口外的旧单不动）、退货审批（清仓且超窗口两条原因码、部分批准时运费归属）、收货退款（缺配件 50%、顾客付运费扣 7.50、超阈值要确认）、理赔（可用为 0 时全额退、外观破损 20%）。2026-12-10 审计之后又核过：退货审批里第 30 天的申请批、第 31 天的以 changed-mind 申请的拒、第 31 天的以缺陷申请的批（15 个实例里落在 29–31 天的六条逐条看过）；收货题 15 个实例共 55 行退货里没有一行违反 RET-1.3，拆封标记与等级全部一致；价保 012-ja 的现价从 5,280 日元涨到 5,580 日元，退款 6,215 日元（按下单价会是 6,440 日元）。这些是抽查，不是证明。

## 已知的局限

- 「在窗口内原路退款」读成：退货要在退货窗口内申请，退款原路退回（卡或钱包在前、礼品卡在后）。没有「过期改退店铺余额」这一支。
- 调价家族的金标准用批量改价一步写完，d₀ 只有 2 到 3；必经点仍按每个商品的价格分开计。
- 没有税；价格视为含税。各币种的价位由美元价按固定倍数换算后取尾数，不是真实市场价。时区不计，日期都按店铺当地日期。
- 促销只建模四种（按比例或定额，单品或整单），没有买 X 送 Y；没有出过暂停促销的题。
- 只有一家店、一种币种一个实例；跨店比价不在本世界。
