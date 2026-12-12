"""简体中文（中国大陆）：一家以人民币计价的家居网店。"""

from decimal import Decimal

CURRENCY, MINOR, COUNTRY, SCALE = "CNY", 2, "CN", "7"
ENDING = (1000, 900)  # 以分计：个位为 9 的整元价格
WALLET = "alipay"
PARAMS = {"F": "500", "S": "12", "E": "25", "R": "1800", "L": "15", "H": "3000", "CAP": "400"}
NICE, NICE_SMALL = "50", "5"
COUNTRY_NAME = "中国（CN）"
MAIL = "mail.example.cn"
FILES = {"merch": "商品运营手册.md", "promo": "促销政策.md", "returns": "退货政策.md",
         "notice": "供应商通知/停产通知-{code}.txt", "inspection": "仓库/退货质检-{date}.txt"}
WEEKDAYS = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"]


def money(x):
    s = f"{Decimal(x):,.2f}"
    return (s[:-3] if s.endswith(".00") else s) + "元"


def date(day, weekday=True):
    text = f"{day.year}年{day.month}月{day.day}日"
    return f"{text}（{WEEKDAYS[day.weekday()]}）" if weekday else text


def span(a, b):
    if a == b:
        return f"{date(a, False)}当天"
    return f"{date(a, False)}至{b.month}月{b.day}日"


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else "、".join(items[:-1]) + "和" + items[-1]


def pct(n):
    return f"{n}%"


def off(n):
    """优惠 n% 写成中国习惯的折数：优惠 45% 即 5.5 折。"""
    z = Decimal(100 - n) / 10
    return f"{z.normalize():f}折"


def scope(names):
    return "全店商品" if names is None else join(names)


def person(rng):
    return rng.choice(LAST) + rng.choice(FIRST)


STORES = ["青禾家居", "木棉生活馆", "暖屋家居"]
CATEGORIES = {"cookware": "锅具", "tableware": "餐具", "textiles": "家纺", "lighting": "灯具", "appliances": "小家电",
              "bath": "洗浴个护"}
PRODUCTS = {
    "cookware": [("铸铁煎锅 26cm", "预开锅铸铁平底锅，适合煎烤。"), ("不锈钢奶锅 2L", "三层复合不锈钢，配玻璃锅盖。"),
                 ("不粘炒锅 28cm", "陶瓷不粘涂层，电磁炉可用。"), ("珐琅铸铁炖锅 4.5L", "珐琅铸铁，适合慢炖。"),
                 ("碳钢炒锅 32cm", "轻量碳钢，木柄防烫。")],
    "tableware": [("粗陶餐盘 27cm", "窑变釉粗陶餐盘。"), ("骨瓷饭碗 4只装", "可用洗碗机清洗，每只 600ml。"),
                  ("玻璃水杯 6只装", "透明玻璃杯，每只 350ml。"), ("陶瓷马克杯 400ml", "手工上釉，宽把手。"),
                  ("竹制托盘", "大号竹托盘，放奶酪和面包正合适。")],
    "textiles": [("亚麻被套 1.8m床", "水洗亚麻，纽扣开合。"), ("纯棉浴巾", "加厚纯棉，70×140cm。"),
                 ("华夫格盖毯", "纯棉华夫格，130×170cm。"), ("亚麻餐巾 4条装", "水洗亚麻，45×45cm。"),
                 ("丝绒抱枕套", "柔软丝绒，隐形拉链，45×45cm。")],
    "lighting": [("黄铜台灯", "黄铜灯身配亚麻灯罩，E27 灯头。"), ("LED 落地灯", "可调光，细钢灯杆。"),
                 ("藤编吊灯罩", "手工藤编，直径 40cm。"), ("充电露营灯", "便携 LED，Type-C 充电。"),
                 ("陶瓷床头灯", "小巧陶瓷灯，暖光。")],
    "appliances": [("电热水壶 1.7L", "不锈钢内胆，可控温。"), ("手持料理棒", "附打蛋头和切碎杯。"),
                   ("滴漏式咖啡机", "10 杯容量，带保温壶。"), ("双片烤面包机", "宽槽设计，六档烘烤。"),
                   ("迷你电饭煲 1L", "小容量，带保温功能。")],
    "bath": [("薰衣草沐浴露 500ml", "温和配方，含薰衣草精油。"), ("竹柄牙刷 4支装", "软毛，竹柄可降解。"),
             ("乳木果护手霜 75ml", "滋润配方，含乳木果油。"), ("天然丝瓜络浴擦", "植物纤维，沐浴用。"),
             ("草本浴盐 400g", "矿物浴盐，含迷迭香和薄荷。")],
}
VARIANTS = ["鼠尾草绿", "炭灰", "沙色", "象牙白", "陶土红", "藏青", "橄榄绿"]
VARIANT_FMT = "{name}（{variant}）"
SUPPLIERS = ["宁波恒丰家居用品有限公司", "佛山美陶贸易有限公司", "义乌森禾日用品有限公司", "广州汇宁家纺有限公司",
             "苏州明光照明有限公司", "中山优品电器有限公司"]
LAST = ["王", "李", "张", "刘", "陈", "杨", "黄", "赵", "吴", "周", "徐", "孙", "马", "朱", "胡", "郭", "何", "林", "罗", "高"]
FIRST = ["丽华", "建国", "晓燕", "志强", "雨桐", "子轩", "欣怡", "浩然", "思琪", "俊杰", "梓涵", "文静", "海峰", "佳慧",
         "明轩", "秀英", "一鸣", "诗雨", "嘉怡", "宇航"]
NOTES = {
    "changed-mind": ["买回来觉得跟家里不太搭，想退掉。", "不小心买了两件，只需要一件。"],
    "not-as-described": ["颜色比图片上深很多。", "实物比页面上写的尺寸小。"],
    "defective": ["有质量问题，用起来不正常。", "有明显的制造缺陷。"],
    "wrong-item": ["我买的是别的颜色，发来的却是这个。", "收到的不是我下单的商品。"],
    "damaged-in-transit": ["外箱被压坏了，里面的东西也坏了。", "收到时就已经坏了。"],
}
GRADE_WORDS = {"as-new": "全新未用", "opened": "已拆封", "damaged": "人为损坏", "defective": "质量问题",
               "missing-parts": "缺少配件"}
INSPECTION_NOTES = {
    "as-new": {"any": ["包装完好，未使用。", "未使用，原包装。"]},
    "opened": {"any": ["包装已拆，商品干净。", "使用过一次，无痕迹。"], "care": ["封口已破，已用过一部分。"]},
    "damaged": {"device": ["外壳使用后开裂，无法再售。"], "hard": ["使用后有磕碰和划痕，无法再售。"], "soft": ["有污渍和破损，无法再售。"], "care": ["包装压坏，商品受损，无法再售。"]},
    "defective": {"device": ["无法通电，确认故障。"], "hard": ["确认质量问题：涂层或釉面有缺陷。"], "soft": ["确认质量问题：缝线开裂。"], "care": ["确认商品或包装有质量问题。"]},
    "missing-parts": {"device": ["盒内缺少配件。"], "lid": ["缺少锅盖。"], "set": ["套装件数不全。"]},
}
CLAIM_MSGS = {
    "cosmetic": ["收到的{item}外面有划痕，不过用起来没问题。", "{item}磕掉了一小块，还能用。"],
    "functional": ["{item}收到时已经损坏，没法正常用了。", "{item}拆箱就有裂纹，这样没法用。"],
    "destroyed": ["{item}收到时已经碎了。", "打开箱子一看，{item}已经完全坏了。"],
}
NOTICE = """{supplier}
停产通知

致：{store}
日期：{date}

以下货号已停产，今后不再生产。涉及这些货号的未交货订单将不再发货。

货号          品名
{rows}

感谢贵司一直以来的支持与合作。
"""
NOTICE_ROW = "{item}      {name}"
INSPECTION = """{store} 仓库：退货质检记录
日期：{date}

退货单 | 订单 | SKU | 商品 | 件数 | 质检结论 | 备注
{rows}
"""
INSPECTION_ROW = "{ret} | {order} | {sku} | {name} | {qty} | {grade} | {note}"
BULLET = "- "
PROMO_NAMES = {
    "seasonal": ["春日焕新季", "夏日餐桌节", "亚麻家纺周", "暖居特惠"],
    "flash1": ["一日狂欢", "单日限时秒杀"],
    "flash2": ["48小时限时秒杀", "两天闪购"],
    "coupon": ["新客礼券", "感恩回馈券", "会员专享券"],
}
PROMO_LINES = {
    "flash": "{name}：限时秒杀，{scope}{pct}，{span}，活动代码 {code}",
    "seasonal-pct": "{name}：{scope}{pct}，{span}，活动代码 {code}",
    "seasonal-fixed": "{name}：{scope}每件立减{amount}，{span}，活动代码 {code}",
    "coupon-fixed": "{name}：优惠券，整单立减{amount}，{span}，券码 {code}",
    "coupon-fixed-min": "{name}：优惠券，满{min}减{amount}，{span}，券码 {code}",
    "coupon-pct": "{name}：优惠券，满{min}打{pct}，{span}，券码 {code}",
}
ADJUST_EMAIL = {
    "one": ["你好，我{order_date}买了{items}（订单号 {order}），现在降价了，能退差价吗？",
            "您好，我的订单 {order} 是{order_date}下的，里面有{items}，现在便宜了，麻烦把差价退给我。"],
    "one-noid": ["你好，我{order_date}买了{items}，现在降价了，能把差价退给我吗？"],
    "many": ["你好，我最近在你们店买的东西降价了，比如{items}。麻烦帮我看看最近的订单，把差价退给我。"],
}
REQUESTS = {
    "price-update-up": ["供应商涨价了。请按商品运营手册把{scope}的价格上调{pct}。今天是{date}。",
                        "麻烦把{scope}统一涨价{pct}，按商品运营手册来。今天是{date}。"],
    "price-update-down": ["这一季想把{scope}降价{pct}，请按商品运营手册操作。今天是{date}。",
                          "把{scope}的价格下调{pct}吧，按商品运营手册的规定来。今天是{date}。"],
    "reorder": ["帮我做一下本周的补货：快缺货的商品按商品运营手册给供应商下采购单。今天是{date}。"],
    "delist": ["{supplier}发来了停产通知，我存成了 {file}。请按商品运营手册处理这些商品。今天是{date}。"],
    "fulfillment": ["请处理今天的发货：待发货的订单逐一按商品运营手册处理。今天是{date}。"],
    "promo-setup": ["市场部要上这两个活动：\n{lines}\n请按促销政策设置好。今天是{date}。"],
    "promo-audit": ["{d1}到{d2}，结账系统的计价出了 bug。请按促销政策核对这几天下的每一张订单，多收了钱的都退给顾客。今天是{date}。"],
    "price-adjust": ["顾客{customer}发来消息：\n\n「{email}」\n\n请按促销政策处理。今天是{date}。"],
    "return-authorize": ["请按退货政策把待处理的退货申请逐一审批，该批的批，该拒的拒。今天是{date}。"],
    "return-receive": ["这几件退货今天到仓了，质检结果在 {file}。请按退货政策一直处理到退款。今天是{date}。"],
    "damage-claim": ["请按退货政策处理所有未结的运输破损理赔。今天是{date}。"],
}
