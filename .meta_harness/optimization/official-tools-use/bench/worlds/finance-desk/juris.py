"""Finance Desk 的法域事实：每种语言对应一个法域，税率、税码、各类收入与费用的处理照该法域公开的税率表与法条。

出处写在各语言文件的 SOURCES 里（随税务指南进工作目录），核过的日期与办法写在 README。这里的「处理」是这家
虚构公司的税务指南采用的规则：只覆盖题里出现的情形，不是税务意见。

codes：税码 →（种类、税率、可用于销售、可用于采购）。种类：rated 按税率计税；zero 零税率；exempt 免税；none 不属
征税范围；reverse 反向征收（买方自己按税率记销项与进项）；blocked 进项不能抵扣（按含税金额入费用）。
sales：产品组 →（税码、收入科目）；export：出口时可以零税率的产品组（货物）。
purchases：费用类别 →（科目、税码、供应商开票时用的税码）；第三项只对 blocked 类别有意义。
foreign：境外供应商提供服务时用的税码（RC 反向征收，NT 不计税；None 表示这个法域的题里不出现）。
invoice_rule：没有合规税务发票（专用发票、税务发票、счёт-фактура……）时按 NR 入账。
miscode：增值税申报题里预先录错的（类别，错用的税码）。
"""

ACCOUNTS = {  # 科目 → 类型、是否必须带部门、是否控制科目、是否银行科目
    "1000": {"type": "asset", "department": False, "bank": True},
    "1100": {"type": "asset", "department": False, "control": True},
    "1150": {"type": "asset", "department": False},
    "1200": {"type": "asset", "department": False},
    "1500": {"type": "asset", "department": False},
    "1510": {"type": "asset", "department": False},
    "2100": {"type": "liability", "department": False, "control": True},
    "2200": {"type": "liability", "department": False},
    "2210": {"type": "asset", "department": False},
    "2220": {"type": "liability", "department": False},
    "2300": {"type": "liability", "department": False},
    "2400": {"type": "liability", "department": False},
    "3000": {"type": "equity", "department": False},
    "3100": {"type": "equity", "department": False},
    "4000": {"type": "revenue", "department": True},
    "4100": {"type": "revenue", "department": True},
    "4200": {"type": "revenue", "department": True},
    "6100": {"type": "expense", "department": True},
    "6110": {"type": "expense", "department": True},
    "6200": {"type": "expense", "department": True},
    "6210": {"type": "expense", "department": True},
    "6220": {"type": "expense", "department": True},
    "6300": {"type": "expense", "department": True},
    "6310": {"type": "expense", "department": True},
    "6400": {"type": "expense", "department": True},
    "6410": {"type": "expense", "department": True},
    "6500": {"type": "expense", "department": True},
    "6600": {"type": "expense", "department": True},
    "6700": {"type": "expense", "department": True},
    "6800": {"type": "expense", "department": True},
    "6900": {"type": "expense", "department": True},
    "7000": {"type": "expense", "department": False},
    "7100": {"type": "revenue", "department": False},
}
DEPTS = ("ADM", "SAL", "ENG", "OPS")

JURIS = {
    "GB": {
        "country": "GB", "currency": "GBP", "decimals": 2, "rounding": "half-up", "fx": 1.0,
        "codes": {"S20": ("rated", "0.20", True, True), "R5": ("rated", "0.05", True, True),
                  "Z0": ("zero", "0", True, True), "EX": ("exempt", "0", True, True), "NT": ("none", "0", True, True),
                  "RC": ("reverse", "0.20", False, True), "NR": ("blocked", "0", False, True)},
        "sales": {"consulting": ("S20", "4100"), "software": ("S20", "4100"), "books": ("Z0", "4000"),
                  "kids_clothing": ("Z0", "4000"), "adult_clothing": ("S20", "4000"), "car_seats": ("R5", "4000")},
        "export": ["adult_clothing"],
        "purchases": {"office": ("6300", "S20"), "software": ("6400", "S20"), "hosting": ("6410", "S20"),
                      "rent": ("6100", "S20"), "utilities": ("6110", "S20"), "telecom": ("6800", "S20"),
                      "insurance": ("6700", "EX"), "hotel": ("6200", "S20"), "rail": ("6200", "Z0"),
                      "entertainment": ("6210", "NR", "S20"), "marketing": ("6500", "S20"),
                      "professional": ("6600", "S20"), "equipment": ("6310", "S20"), "car": ("1510", "NR", "S20")},
        "foreign": "RC", "invoice_rule": True, "fee_code": "EX", "interest_code": "EX",
        "miscode": [("entertainment", "S20"), ("car", "S20"), ("insurance", "S20")],
        "due": "2027-05-07",
    },
    "FR": {
        "country": "FR", "currency": "EUR", "decimals": 2, "rounding": "half-up", "fx": 1.15,
        "codes": {"T20": ("rated", "0.20", True, True), "T10": ("rated", "0.10", True, True),
                  "T55": ("rated", "0.055", True, True), "T21": ("rated", "0.021", True, True),
                  "Z0": ("zero", "0", True, True), "EX": ("exempt", "0", True, True), "NT": ("none", "0", True, True),
                  "RC": ("reverse", "0.20", False, True), "NR": ("blocked", "0", False, True)},
        "sales": {"consulting": ("T20", "4100"), "software": ("T20", "4100"), "books": ("T55", "4000"),
                  "food": ("T55", "4000"), "shuttle": ("T10", "4100"), "press": ("T21", "4000"),
                  "furniture": ("T20", "4000")},
        "export": ["furniture"],
        "purchases": {"office": ("6300", "T20"), "software": ("6400", "T20"), "hosting": ("6410", "T20"),
                      "rent": ("6100", "T20"), "utilities": ("6110", "T20"), "telecom": ("6800", "T20"),
                      "insurance": ("6700", "EX"), "hotel": ("6200", "NR", "T10"), "entertainment": ("6210", "T10"),
                      "marketing": ("6500", "T20"), "professional": ("6600", "T20"), "equipment": ("6310", "T20"),
                      "car": ("1510", "NR", "T20")},
        "foreign": "RC", "invoice_rule": True, "fee_code": "EX", "interest_code": "EX",
        "miscode": [("hotel", "T10"), ("car", "T20"), ("insurance", "T20")],
        "due": "2027-04-24",
    },
    "CN": {
        "country": "CN", "currency": "CNY", "decimals": 2, "rounding": "half-up", "fx": 9.0,
        "codes": {"V13": ("rated", "0.13", True, True), "V9": ("rated", "0.09", True, True),
                  "V6": ("rated", "0.06", True, True), "Z0": ("zero", "0", True, True), "EX": ("exempt", "0", True, True),
                  "NT": ("none", "0", True, True), "RC": ("reverse", "0.06", False, True),
                  "NR": ("blocked", "0", False, True)},
        "sales": {"office_equipment": ("V13", "4000"), "books": ("V9", "4000"), "rice": ("V9", "4000"),
                  "consulting": ("V6", "4100"), "it_services": ("V6", "4100"), "transport": ("V9", "4100")},
        "export": ["office_equipment"],
        "purchases": {"office": ("6300", "V13"), "software": ("6400", "V6"), "hosting": ("6410", "V6"),
                      "rent": ("6100", "V9"), "utilities": ("6110", "V13"), "telecom": ("6800", "V9"),
                      "insurance": ("6700", "V6"), "hotel": ("6200", "V6"), "entertainment": ("6210", "NR", "V6"),
                      "marketing": ("6500", "V6"), "professional": ("6600", "V6"), "equipment": ("6310", "V13")},
        "foreign": "RC", "invoice_rule": True, "fee_code": "V6", "interest_code": "NT",
        "miscode": [("entertainment", "V6")],
        "due": "2027-04-15",
    },
    "RU": {
        "country": "RU", "currency": "RUB", "decimals": 2, "rounding": "half-up", "fx": 110.0,
        "codes": {"T22": ("rated", "0.22", True, True), "T10": ("rated", "0.10", True, True),
                  "Z0": ("zero", "0", True, True), "EX": ("exempt", "0", True, True), "NT": ("none", "0", True, True),
                  "NR": ("blocked", "0", False, True)},
        "sales": {"consulting": ("T22", "4100"), "furniture": ("T22", "4000"), "kids_clothing": ("T10", "4000"),
                  "dairy": ("T10", "4000"), "textbooks": ("T10", "4000"), "it_services": ("T22", "4100")},
        "export": ["furniture"],
        "purchases": {"office": ("6300", "T22"), "software": ("6400", "EX"), "hosting": ("6410", "T22"),
                      "rent": ("6100", "T22"), "utilities": ("6110", "T22"), "telecom": ("6800", "T22"),
                      "insurance": ("6700", "EX"), "entertainment": ("6210", "T22"), "marketing": ("6500", "T22"),
                      "professional": ("6600", "T22"), "equipment": ("6310", "T22")},
        "foreign": None, "invoice_rule": True, "fee_code": "EX", "interest_code": "EX",
        "miscode": [("insurance", "T22"), ("software", "T22")],
        "due": "2027-04-28",
    },
    "AE": {
        "country": "AE", "currency": "AED", "decimals": 2, "rounding": "half-up", "fx": 4.6,
        "codes": {"S5": ("rated", "0.05", True, True), "Z0": ("zero", "0", True, True),
                  "EX": ("exempt", "0", True, True), "NT": ("none", "0", True, True),
                  "RC": ("reverse", "0.05", False, True), "NR": ("blocked", "0", False, True)},
        "sales": {"consulting": ("S5", "4100"), "furniture": ("S5", "4000"), "office_equipment": ("S5", "4000"),
                  "residential_lease": ("EX", "4200"), "local_transport": ("EX", "4100")},
        "export": ["furniture", "office_equipment"],
        "purchases": {"office": ("6300", "S5"), "software": ("6400", "S5"), "hosting": ("6410", "S5"),
                      "rent": ("6100", "S5"), "utilities": ("6110", "S5"), "telecom": ("6800", "S5"),
                      "insurance": ("6700", "S5"), "hotel": ("6200", "S5"), "entertainment": ("6210", "NR", "S5"),
                      "marketing": ("6500", "S5"), "professional": ("6600", "S5"), "equipment": ("6310", "S5"),
                      "car": ("1510", "NR", "S5")},
        "foreign": "RC", "invoice_rule": True, "fee_code": "S5", "interest_code": "EX",
        "miscode": [("entertainment", "S5"), ("car", "S5")],
        "due": "2027-04-28",
    },
    "JP": {
        "country": "JP", "currency": "JPY", "decimals": 0, "rounding": "down", "fx": 190.0,
        "codes": {"T10": ("rated", "0.10", True, True), "R8": ("rated", "0.08", True, True),
                  "Z0": ("zero", "0", True, True), "EX": ("exempt", "0", True, True), "NT": ("none", "0", True, True)},
        "sales": {"food": ("R8", "4000"), "sake": ("T10", "4000"), "newspaper": ("R8", "4000"),
                  "software": ("T10", "4100"), "consulting": ("T10", "4100"), "office_equipment": ("T10", "4000")},
        "export": ["office_equipment"],
        "purchases": {"office": ("6300", "T10"), "software": ("6400", "T10"), "hosting": ("6410", "T10"),
                      "rent": ("6100", "T10"), "utilities": ("6110", "T10"), "telecom": ("6800", "T10"),
                      "insurance": ("6700", "EX"), "hotel": ("6200", "T10"), "rail": ("6200", "T10"),
                      "entertainment": ("6210", "T10"), "meeting_food": ("6220", "R8"), "marketing": ("6500", "T10"),
                      "professional": ("6600", "T10"), "equipment": ("6310", "T10")},
        "foreign": "NT", "invoice_rule": False, "fee_code": "T10", "interest_code": "EX",
        "miscode": [("meeting_food", "T10"), ("insurance", "T10")],
        "due": "2027-05-31",
    },
    "KR": {
        "country": "KR", "currency": "KRW", "decimals": 0, "rounding": "down", "fx": 1800.0,
        "codes": {"T10": ("rated", "0.10", True, True), "Z0": ("zero", "0", True, True),
                  "EX": ("exempt", "0", True, True), "NT": ("none", "0", True, True), "NR": ("blocked", "0", False, True)},
        "sales": {"processed_food": ("T10", "4000"), "rice": ("EX", "4000"), "books": ("EX", "4000"),
                  "software": ("T10", "4100"), "consulting": ("T10", "4100"), "office_equipment": ("T10", "4000")},
        "export": ["office_equipment", "processed_food"],
        "purchases": {"office": ("6300", "T10"), "software": ("6400", "T10"), "hosting": ("6410", "T10"),
                      "rent": ("6100", "T10"), "utilities": ("6110", "T10"), "telecom": ("6800", "T10"),
                      "insurance": ("6700", "EX"), "hotel": ("6200", "T10"), "entertainment": ("6210", "NR", "T10"),
                      "marketing": ("6500", "T10"), "professional": ("6600", "T10"), "equipment": ("6310", "T10"),
                      "car": ("1510", "NR", "T10")},
        "foreign": "NT", "invoice_rule": True, "fee_code": "EX", "interest_code": "EX",
        "miscode": [("entertainment", "T10"), ("car", "T10"), ("insurance", "T10")],
        "due": "2027-04-25",
    },
}

# 银行流水归类题的供应商种类 →（费用类别、缺省部门；None 表示随机取 ENG/SAL/ADM）
KINDS = {"hosting": ("hosting", "ENG"), "software": ("software", None), "office": ("office", "ADM"),
         "telecom": ("telecom", "ADM"), "utilities": ("utilities", "ADM"), "rent": ("rent", "ADM"),
         "meals": ("entertainment", "SAL"), "marketing": ("marketing", "SAL"), "professional": ("professional", "ADM"),
         "insurance": ("insurance", "ADM"), "equipment": ("equipment", None), "hotel": ("hotel", "SAL")}
RECURRING = {"hosting", "software", "telecom", "utilities", "rent", "insurance"}
KIND_RANGE = {"hosting": (120, 900), "software": (15, 320), "office": (25, 380), "telecom": (45, 220),
              "utilities": (110, 520), "rent": (1800, 3400), "meals": (35, 260), "marketing": (180, 1300),
              "professional": (250, 1350), "insurance": (90, 640), "hotel": (85, 420)}
# 供应商账单一行的金额区间（英镑口径）
BILL_RANGE = {"office": (20, 450), "software": (50, 1500), "hosting": (100, 1800), "rent": (1800, 3400),
              "utilities": (100, 600), "telecom": (40, 300), "insurance": (150, 2500), "hotel": (80, 350),
              "rail": (30, 250), "entertainment": (60, 600), "meeting_food": (20, 150), "marketing": (200, 2500),
              "professional": (300, 2500), "equipment": (150, 1200), "car": (8000, 22000)}

# 预算行：种类、科目、部门、月度预算基数（英镑口径）、预测方法
BUDGET_LINES = {
    "REV-PRD": ("revenue", ["4000"], "SAL", 60000, "budget"),
    "REV-SVC": ("revenue", ["4100"], "ENG", 25000, "budget"),
    "RENT": ("expense", ["6100"], "ADM", 3000, "budget"),
    "UTIL": ("expense", ["6110"], "ADM", 600, "run-rate"),
    "TRAVEL-SAL": ("expense", ["6200", "6210"], "SAL", 2500, "run-rate"),
    "TRAVEL-ENG": ("expense", ["6200"], "ENG", 1200, "run-rate"),
    "OFFICE": ("expense", ["6300", "6310"], "ADM", 900, "run-rate"),
    "SOFT-ENG": ("expense", ["6400", "6410"], "ENG", 4500, "run-rate"),
    "SOFT-SAL": ("expense", ["6400"], "SAL", 800, "run-rate"),
    "MKT": ("expense", ["6500"], "SAL", 6000, "budget"),
    "PROF": ("expense", ["6600"], "ADM", 2200, "budget"),
    "INS": ("expense", ["6700"], "ADM", 700, "budget"),
    "TEL": ("expense", ["6800"], "ADM", 500, "run-rate"),
}

# 境外的客户与供应商：名字照它们自己的拉丁字母写法，各语言的文件里都原样出现（真实的跨境单据就是这样）。
FOREIGN_CUSTOMERS = [("Maison Lefèvre SARL", "FR"), ("Hansa Laborbedarf GmbH", "DE"), ("Great Lakes Scientific Inc.", "US"),
                     ("Van Dijk Instrumenten B.V.", "NL"), ("Osaka Seimitsu Co., Ltd.", "JP"),
                     ("Busan Marine Tech Co., Ltd.", "KR"), ("Gulf Horizon Trading LLC", "AE"),
                     ("Lion City Labs Pte. Ltd.", "SG"), ("Suzhou Brightway Trading Co., Ltd.", "CN"),
                     ("Northbridge Supplies Ltd", "GB")]
FOREIGN_SUPPLIERS = [("Nimbus Cloud Inc.", "US", "hosting"), ("Datenwerk GmbH", "DE", "software"),
                     ("Lumen Analytics Ltd", "IE", "professional"), ("Brightpath Marketing Pte. Ltd.", "SG", "marketing")]
FOREIGN_CITY = {"FR": "Lyon", "DE": "Hamburg", "US": "Chicago", "NL": "Rotterdam", "JP": "Osaka", "KR": "Busan",
                "AE": "Dubai", "SG": "Singapore", "CN": "Suzhou", "GB": "Leeds", "IE": "Cork", "RU": "Kazan"}
# 销售发票一行的金额区间（英镑口径）
SALE_RANGE = {"books": (20, 400), "food": (30, 500), "rice": (40, 600), "processed_food": (30, 500),
              "newspaper": (20, 150), "press": (20, 200), "kids_clothing": (30, 400), "adult_clothing": (40, 600),
              "car_seats": (80, 400), "sake": (50, 600), "dairy": (30, 400), "textbooks": (30, 500),
              "consulting": (400, 3000), "software": (200, 2500), "it_services": (400, 3000), "shuttle": (200, 1500),
              "transport": (200, 1500), "local_transport": (150, 1200), "residential_lease": (1500, 3500),
              "furniture": (300, 2600), "office_equipment": (300, 2600)}
