"""English (United States): a home goods web shop priced in US dollars."""

from decimal import Decimal

CURRENCY, MINOR, COUNTRY, SCALE = "USD", 2, "US", "1"
ENDING = (100, 99)  # minor units: prices end in .99
WALLET = "paypal"
PARAMS = {"F": "75", "S": "6.95", "E": "14.95", "R": "250", "L": "7.50", "H": "400", "CAP": "60"}
NICE, NICE_SMALL = "10", "1"
COUNTRY_NAME = "the United States (US)"
MAIL = "mail.example.com"
FILES = {"merch": "merchandising-guide.md", "promo": "promotion-policy.md", "returns": "returns-policy.md",
         "notice": "supplier-notices/discontinued-{code}.txt", "inspection": "warehouse/returns-inspection-{date}.txt"}
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def money(x):
    return f"${Decimal(x):,.2f}"


def date(day, weekday=True):
    text = f"{MONTHS[day.month - 1]} {day.day}, {day.year}"
    return f"{WEEKDAYS[day.weekday()]}, {text}" if weekday else text


def span(a, b):
    if a == b:
        return f"on {date(a, False)}"
    return f"{MONTHS[a.month - 1]} {a.day} to {date(b, False)}"


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def pct(n):
    return f"{n}%"


def scope(names):
    return "everything in the store" if names is None else join(names)


def person(rng):
    return f"{rng.choice(FIRST)} {rng.choice(LAST)}"


STORES = ["Harbor & Pine Home", "Maple Lane Living", "Driftwood Home Goods"]
CATEGORIES = {"cookware": "Cookware", "tableware": "Tableware", "textiles": "Home Textiles", "lighting": "Lighting",
              "appliances": "Small Appliances", "bath": "Bath & Body"}
PRODUCTS = {
    "cookware": [("Cast Iron Skillet 26 cm", "Pre-seasoned cast iron pan for searing and baking."),
                 ("Stainless Saucepan 2 L", "Tri-ply stainless steel saucepan with a glass lid."),
                 ("Nonstick Frying Pan 28 cm", "Ceramic nonstick coating; works on induction."),
                 ("Enamel Dutch Oven 4.5 L", "Enamelled cast iron casserole for slow cooking."),
                 ("Carbon Steel Wok 32 cm", "Light carbon steel wok with a wooden handle.")],
    "tableware": [("Stoneware Dinner Plate", "Reactive-glaze stoneware plate, 27 cm."),
                  ("Porcelain Cereal Bowls, set of 4", "Dishwasher-safe porcelain bowls, 600 ml each."),
                  ("Glass Tumblers, set of 6", "Clear glass tumblers, 350 ml each."),
                  ("Ceramic Mug 400 ml", "Hand-glazed mug with a wide handle."),
                  ("Bamboo Serving Board", "Large bamboo board for cheese and bread.")],
    "textiles": [("Linen Duvet Cover, Queen", "Stonewashed linen duvet cover with button closure."),
                 ("Cotton Bath Towel", "Heavy cotton towel, 70 × 140 cm."),
                 ("Waffle Throw Blanket", "Cotton waffle-weave throw, 130 × 170 cm."),
                 ("Linen Napkins, set of 4", "Washed linen napkins, 45 × 45 cm."),
                 ("Velvet Cushion Cover", "Soft velvet cover with a hidden zip, 45 × 45 cm.")],
    "lighting": [("Brass Table Lamp", "Brass lamp with a linen shade, E27 bulb."),
                 ("LED Floor Lamp", "Dimmable LED floor lamp on a slim steel stand."),
                 ("Rattan Pendant Shade", "Handwoven rattan shade, 40 cm across."),
                 ("Rechargeable Lantern", "Portable LED lantern with USB-C charging."),
                 ("Ceramic Bedside Lamp", "Small ceramic lamp with a warm light.")],
    "appliances": [("Electric Kettle 1.7 L", "Stainless kettle with temperature control."),
                   ("Hand Blender", "Stick blender with whisk and chopper."),
                   ("Drip Coffee Maker", "Ten-cup coffee maker with a thermal carafe."),
                   ("Two-Slice Toaster", "Wide-slot toaster with six browning levels."),
                   ("Rice Cooker 1 L", "Compact rice cooker with a keep-warm mode.")],
    "bath": [("Lavender Body Wash 500 ml", "Gentle body wash with lavender oil."),
             ("Bamboo Toothbrushes, set of 4", "Soft bristles and compostable handles."),
             ("Shea Hand Cream 75 ml", "Rich hand cream with shea butter."),
             ("Natural Loofah Sponge", "Plant-based loofah for the shower."),
             ("Herbal Bath Salts 400 g", "Mineral bath salts with rosemary and mint.")],
}
VARIANTS = ["Sage", "Charcoal", "Sand", "Ivory", "Terracotta", "Navy", "Olive"]
VARIANT_FMT = "{name} ({variant})"
SUPPLIERS = ["Northfield Housewares Ltd.", "Bayline Trading Co.", "Cedar & Stone Supply", "Meridian Home Imports",
             "Lakeshore Goods Inc.", "Pinecrest Wholesale"]
FIRST = ["Emma", "Liam", "Olivia", "Noah", "Ava", "Ethan", "Sophia", "Mason", "Isabella", "Lucas", "Mia", "James",
         "Harper", "Benjamin", "Amelia", "Daniel", "Grace", "Henry", "Chloe", "Samuel"]
LAST = ["Carter", "Nguyen", "Patel", "Brooks", "Ramirez", "Sullivan", "Kim", "Foster", "Hughes", "Bennett", "Reyes",
        "Coleman", "Price", "Murphy", "Jenkins", "Ward", "Diaz", "Howard", "Perry", "Long"]
NOTES = {
    "changed-mind": ["I changed my mind; it doesn't suit our home after all.", "I bought two by mistake and only need one."],
    "not-as-described": ["The color is much darker than in the photos.", "It's smaller than the size on the product page."],
    "defective": ["It has a fault and doesn't work as it should.", "There's a manufacturing defect in it."],
    "wrong-item": ["I ordered a different color and got this one.", "This isn't the item I ordered."],
    "damaged-in-transit": ["The box was crushed and the item inside is damaged.", "It arrived damaged."],
}
GRADE_WORDS = {"as-new": "Like new", "opened": "Opened", "damaged": "Damaged", "defective": "Defective",
               "missing-parts": "Parts missing"}
INSPECTION_NOTES = {
    "as-new": {"any": ["Sealed, unused.", "Unused, in the original packaging."]},
    "opened": {"any": ["Packaging opened; item clean.", "Used once, no marks."], "care": ["Seal broken; product partly used."]},
    "damaged": {"device": ["Housing cracked after use; can't be sold."], "hard": ["Chipped and scratched after use; can't be sold."], "soft": ["Stained and torn; can't be sold."], "care": ["Packaging crushed and product spoiled; can't be sold."]},
    "defective": {"device": ["Does not power on; fault confirmed."], "hard": ["Manufacturing flaw confirmed: the coating or glaze is faulty."], "soft": ["Manufacturing flaw confirmed: the seams are coming apart."], "care": ["Manufacturing flaw confirmed in the product or its packaging."]},
    "missing-parts": {"device": ["Accessories missing from the box."], "lid": ["Lid missing."], "set": ["Not all pieces of the set are in the box."]},
}
CLAIM_MSGS = {
    "cosmetic": ["The {item} arrived with a scratch on the outside, but it works fine.",
                 "There's a small chip on the {item}; I can still use it."],
    "functional": ["The {item} arrived damaged and doesn't work properly anymore.",
                   "The {item} came out of the box cracked and I can't use it as it is."],
    "destroyed": ["The {item} arrived in pieces.", "The {item} was completely broken when I opened the box."],
}
NOTICE = """{supplier}
Product discontinuation notice

To: {store}
Date: {date}

The items below are discontinued and will no longer be made. Open orders for them will not be filled.

Item no.     Description
{rows}

Thank you for your business.
"""
NOTICE_ROW = "{item}     {name}"
INSPECTION = """{store} warehouse: returns inspection
Date: {date}

Return | Order | SKU | Product | Units | Result | Note
{rows}
"""
INSPECTION_ROW = "{ret} | {order} | {sku} | {name} | {qty} | {grade} | {note}"
BULLET = "- "
PROMO_NAMES = {
    "seasonal": ["Spring Home Refresh", "Summer Table Days", "Linen Week", "Cozy Home Sale"],
    "flash1": ["One-Day Blitz", "One-Day Flash Sale"],
    "flash2": ["48-Hour Flash Sale", "Two-Day Flash Deal"],
    "coupon": ["Welcome Coupon", "Thank-You Coupon", "Loyalty Reward"],
}
PROMO_LINES = {
    "flash": "{name}: a flash sale, {pct} off {scope}, {span}, code {code}",
    "seasonal-pct": "{name}: {pct} off {scope}, {span}, code {code}",
    "seasonal-fixed": "{name}: {amount} off each item in {scope}, {span}, code {code}",
    "coupon-fixed": "{name}: a coupon for {amount} off the order, {span}, code {code}",
    "coupon-fixed-min": "{name}: a coupon for {amount} off orders of {min} or more, {span}, code {code}",
    "coupon-pct": "{name}: a coupon for {pct} off orders of {min} or more, {span}, code {code}",
}
ADJUST_EMAIL = {
    "one": ["Hi, I bought {items} on {order_date} (order {order}) and I see they're cheaper now. Can I get the difference back?",
            "Hello, my order {order} from {order_date} had {items}, and the price has dropped since. Could you refund the difference?"],
    "one-noid": ["Hello, I ordered {items} on {order_date} and now the price has dropped. Could you refund me the difference?"],
    "many": ["Hi, prices went down on things I bought from you recently, including {items}. Could you check my recent orders and refund the difference?"],
}
REQUESTS = {
    "price-update-up": ["Our suppliers have raised their costs. Please raise prices on {scope} by {pct}, following our merchandising guide. Today is {date}.",
                        "Can you put through a {pct} price increase on {scope}? Go by the merchandising guide. It's {date}."],
    "price-update-down": ["We want to cut prices on {scope} by {pct} for the season. Please do it the way our merchandising guide says. Today is {date}.",
                          "Let's lower prices on {scope} by {pct}. Please follow the merchandising guide. Today is {date}."],
    "reorder": ["Could you do this week's restock? Send purchase orders for whatever is running low, per the merchandising guide. Today is {date}.",
                "Please run the restock today and order what we need from our suppliers, following the merchandising guide. It's {date}."],
    "delist": ["{supplier} sent us a discontinuation notice; I saved it as {file}. Please handle those products per the merchandising guide. Today is {date}."],
    "fulfillment": ["Please process today's shipments: go through the orders waiting to ship and handle each one per our merchandising guide. Today is {date}.",
                    "Can you get today's orders out the door? Work through everything waiting to ship, following the merchandising guide. It's {date}."],
    "promo-setup": ["Marketing wants these two promotions set up:\n{lines}\nPlease set them up per our promotion policy. Today is {date}."],
    "promo-audit": ["Our checkout had a pricing bug from {d1} to {d2}. Please check every order placed on those days against our promotion policy and refund anyone we overcharged. Today is {date}."],
    "price-adjust": ["A customer, {customer}, wrote in:\n\n\"{email}\"\n\nPlease handle it per our promotion policy. Today is {date}."],
    "return-authorize": ["Please go through the pending return requests and approve or decline each one per our returns policy. Today is {date}."],
    "return-receive": ["These returns arrived at the warehouse today; the inspection results are in {file}. Please process them all the way through to the refund, per our returns policy. Today is {date}."],
    "damage-claim": ["Please work through the open shipping damage claims per our returns policy. Today is {date}."],
}
