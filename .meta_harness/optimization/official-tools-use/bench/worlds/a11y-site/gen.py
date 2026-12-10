"""按种子造可访问性题：一个小网站（静态页、局部模板、样式、构建脚本、内容指南），在固定的「位点」上种下 axe-core 能查出的障碍。

材料与依据：
- 障碍的写法取自 GDS 的 accessibility-tool-audit 测试页（alphagov，MIT，提交见 SOURCE），每个位点记它对应的那一页；
  GDS 没有的几种（html-has-lang、document-title、meta-viewport、select-name、autocomplete-valid、role-img-alt、
  svg-img-alt、aria-hidden-focus）照 axe-core 4.10.2 的规则说明写。
- 混合题按 WebAIM Million 2026 的六类错误比例抽（低对比度 83.9%、缺 alt 53.1%、缺表单标签 51%、空链接 46.3%、
  空按钮 30.6%、缺文档语言 13.5%；其余归「其他」）。
- 网站的类别取 AIMAC 的 28 个类别（GAAD-Foundation/AIMAC，MIT，data/schema/005_categories.sql）。
- 真值由代码算：每个位点有坏写法与好写法，金标准就是按顺序把种下的位点一个个改成好写法；内容指南里写着好写法要用的文字与颜色。
同一组 params 永远造出同一个网站（随机数都用字符串种子）。
"""

import json
import random

GEN_VERSION = "a11y-site-gen/1"
SOURCE = {"gds": {"repo": "https://github.com/alphagov/accessibility-tool-audit", "commit": "e9e46115caf55f07a9302a5ee187687870510a09",
                  "license": "MIT"},
          "aimac": {"repo": "https://github.com/GAAD-Foundation/AIMAC", "commit": "e5d54ce392ce7530ea705ccfb143c9df0bcb32ef",
                    "license": "MIT"},
          "webaim": "https://webaim.org/projects/million/ (2026 report, error-type shares only)"}

# AIMAC 的 28 个启用类别（slug, 名称, 说明），说明原文照抄。第二页叫什么、机构名后缀由我们配。
CATEGORIES = [
    ("arts-and-entertainment", "Arts and Entertainment", "Music, movies, visual arts, performing arts, and entertainment industry news and resources.", "Arts Collective", "events", "Events", "event"),
    ("automotive", "Automotive", "Automotive news, car reviews, repair tips, and dealership resources.", "Motors", "services", "Services", "service"),
    ("business", "Business", "Business news, corporate resources, finance, and professional advice.", "Advisors", "services", "Services", "service"),
    ("careers", "Careers", "Job boards, career advice, resume tips, and professional resources.", "Career Hub", "programs", "Programs", "program"),
    ("education", "Education", "Educational resources, school and university information, and online learning platforms.", "Learning Center", "courses", "Courses", "course"),
    ("family-and-parenting", "Family and Parenting", "Parenting advice, family resources, childcare tips, and support for parents.", "Family Network", "programs", "Programs", "program"),
    ("food-and-drink", "Food and Drink", "Recipes, restaurant guides, cooking tips, and nutrition resources.", "Kitchen", "menu", "Menu", "dish"),
    ("gambling-casinos", "Gambling/Casinos", "Gambling news, casino guides, betting tips, and gaming resources.", "Gaming Hall", "events", "Events", "event"),
    ("gaming", "Gaming", "Video games, esports news, game reviews, and online gaming communities.", "Esports Club", "events", "Events", "event"),
    ("government", "Government", "Government agencies, official portals, public services, and regulatory resources.", "City Services", "services", "Services", "service"),
    ("health-and-fitness", "Health and Fitness", "Healthcare, wellness, fitness tips, nutrition, and medical resources.", "Health Clinic", "services", "Services", "service"),
    ("hobbies-and-interests", "Hobbies and Interests", "Hobbies, crafts, DIY projects, collecting, and special interest communities.", "Makers Guild", "workshops", "Workshops", "workshop"),
    ("home-and-garden", "Home and Garden", "Home improvement, gardening, DIY guides, landscaping, and decor resources.", "Garden Supply", "products", "Products", "product"),
    ("law-government-and-politics", "Law, Government, & Politics", "Legal information, political organizations, government affairs, and civic engagement resources.", "Legal Aid", "services", "Services", "service"),
    ("news-weather-information", "News/Weather/Information", "News outlets, weather forecasts, breaking news, and general information resources.", "Gazette", "sections", "Sections", "section"),
    ("non-profit-charity", "Non-Profit/Charity", "Charitable organizations, non-profit initiatives, volunteering, and fundraising resources.", "Foundation", "programs", "Programs", "program"),
    ("personal-finance", "Personal Finance", "Banking, investing, budgeting, savings, credit, and personal money management resources.", "Credit Union", "accounts", "Accounts", "account"),
    ("pets", "Pets", "Pet care, adoption, veterinary resources, training, and animal rescue information.", "Animal Rescue", "adopt", "Adopt", "animal"),
    ("real-estate", "Real Estate", "Property listings, real estate agencies, home buying, rentals, and mortgage resources.", "Realty", "listings", "Listings", "listing"),
    ("religion-and-spirituality", "Religion and Spirituality", "Religious organizations, spiritual resources, faith communities, and worship services.", "Community Chapel", "gatherings", "Gatherings", "gathering"),
    ("science", "Science", "Scientific research, discoveries, STEM education, and science news.", "Science Center", "exhibits", "Exhibits", "exhibit"),
    ("shopping", "Shopping", "Online shopping, e-commerce, deals, retail products, and gift guides.", "Outfitters", "products", "Products", "product"),
    ("social-media", "Social Media", "Platforms for social networking, sharing, messaging, and online communities.", "Social", "features", "Features", "feature"),
    ("society", "Society", "Social issues, advocacy, cultural organizations, and community initiatives.", "Civic Society", "initiatives", "Initiatives", "initiative"),
    ("sports", "Sports", "Sports news, team updates, scores, events, and athletic resources.", "Athletic Club", "fixtures", "Fixtures", "fixture"),
    ("style-and-fashion", "Style & Fashion", "Fashion trends, style guides, beauty resources, and clothing inspiration.", "Atelier", "collections", "Collections", "collection"),
    ("technology-and-computing", "Technology & Computing", "Tech news, software and hardware reviews, gadgets, and computing resources.", "Tech Lab", "products", "Products", "product"),
    ("travel", "Travel", "Travel guides, destinations, booking resources, and tourism tips.", "Travel Co.", "trips", "Trips", "trip"),
]
PLACES = ["Riverbend", "Northgate", "Cedar Hill", "Harborview", "Maple Street", "Bluewater", "Stonebridge", "Lakeside",
          "Westfield", "Elm Park", "Fairhaven", "Oakridge", "Brookside", "Pinecrest", "Silverlake", "Kingsford",
          "Ashford", "Redwood", "Willowdale", "Marston"]
STREETS = ["Market Street", "Mill Road", "Station Avenue", "Church Lane", "Harbour Road", "High Street", "Park Avenue", "Bridge Street"]
TOWNS = ["Springfield", "Greenville", "Clinton", "Fairview", "Madison", "Georgetown", "Salem", "Franklin"]
FIRST = ["Ada", "Ben", "Chloe", "Dev", "Elena", "Femi", "Grace", "Hiro", "Iris", "Jonas", "Kara", "Luis", "Maya", "Noor", "Omar", "Priya"]
LAST = ["Okafor", "Lindqvist", "Moreau", "Tanaka", "Silva", "Novak", "Haddad", "Kim", "Brennan", "Costa", "Weber", "Patel"]
ROLES = ["Director", "Program lead", "Volunteer coordinator", "Operations manager", "Community manager", "Head of outreach"]
ADJ = ["Spring", "Summer", "Autumn", "Winter", "Evening", "Weekend", "Community", "Starter", "Advanced", "Family"]
NETWORKS = [("Mastodon", "mastodon.social/@"), ("Bluesky", "bsky.app/profile/"), ("YouTube", "youtube.com/@"), ("LinkedIn", "linkedin.com/company/")]
FOREIGN = [("fr", "french", "Un vrai bonheur", "French"), ("es", "spanish", "¡Qué maravilla!", "Spanish"),
           ("de", "german", "Einfach wunderbar", "German"), ("it", "italian", "Che meraviglia", "Italian")]
# 品牌色：主色（色带底色与链接色，白字与白底上都过 4.5）与浅色（只作装饰，作字不过）。
BRANDS = [("Harbor Blue", "#0b5394", "Sky", "#74a9e8"), ("Forest", "#2b6e3f", "Mint", "#8fd19e"),
          ("Plum", "#6a3d9a", "Lilac", "#c3a6e8"), ("Brick", "#a63d2a", "Coral", "#f2a08f"),
          ("Teal", "#0b6e6e", "Aqua", "#7fd6d6"), ("Indigo", "#3b4cca", "Periwinkle", "#a9b4f5")]
INK, SLATE, MIST, NIGHT, FOG, GRAPHITE = "#1f2933", "#52606d", "#a3adb8", "#1b1f24", "#d5dbe1", "#4a525c"
WEBAIM = {"contrast": 83.9, "alt": 53.1, "labels": 51.0, "empty-links": 46.3, "empty-buttons": 30.6, "lang": 13.5, "other": 8.0}

FAMILIES = {
    "alt-text": {"pool": ["hero-img", "divider", "thumb-1", "thumb-2", "team-1", "logo-link", "search-go", "stats-chart", "hero-art"],
                 "n": 5, "must": ["hero-img", "divider"]},
    "forms": {"pool": ["contact-name", "contact-email-for", "contact-topic", "contact-autocomplete", "search-field", "hint-contrast"], "n": 4},
    "icon-controls": {"pool": ["menu-toggle", "more-link", "social-1", "social-2", "promo-link", "logo-link"], "n": 4},
    "contrast": {"pool": ["tagline-contrast", "meta-contrast", "band-contrast", "footer-contrast", "nav-contrast", "hint-contrast"], "n": 3},
    "page-structure": {"pool": ["html-lang", "page-title", "viewport", "hours-dl", "member-heading", "timeline-list",
                                "quote-lang", "announcement-marquee", "skip-tabindex", "breadcrumb-role"], "n": 5},
    "audit-report": {"mix": True, "n": 5},
    "prelaunch-sweep": {"mix": True, "n": 5, "serious_only": True},
    "header-regression": {"pool": ["logo-link", "menu-toggle", "search-go", "search-field", "nav-contrast", "skip-tabindex"], "n": 4},
}
COUNT_PER_FAMILY = 8
G_TASK = ("G-commercial-products 12: no product with commercial traction for accessibility review; this world follows the "
          "brief's accessibility sub-area, task type 'fix the barriers an axe-core audit finds in a site's source'.")


def _site(seed_key):
    rng = random.Random(seed_key)
    slug, cat_name, cat_desc, suffix, p2, p2_label, noun = rng.choice(CATEGORIES)
    place = rng.choice(PLACES)
    org = f"{place} {suffix}"
    brand = rng.choice(BRANDS)
    foreign = rng.choice(FOREIGN)
    nets = rng.sample(NETWORKS, 2)
    handle = place.lower().replace(" ", "") + suffix.split()[0].lower().strip(".")
    people = [(f"{rng.choice(FIRST)} {rng.choice(LAST)}", role) for role in rng.sample(ROLES, 3)]
    items = [f"{adj} {noun}" for adj in rng.sample(ADJ, 4)]
    years = sorted(rng.sample(range(1995, 2025), 4))
    address = f"{rng.randint(2, 180)} {rng.choice(STREETS)}, {rng.choice(TOWNS)}"
    plural = p2_label.lower()
    s = {
        "slug": slug, "category": cat_name, "category_desc": cat_desc, "org": org, "p2": p2, "p2_label": p2_label,
        "noun": noun, "plural": plural, "brand": brand, "foreign": foreign, "nets": nets, "handle": handle, "people": people,
        "items": items, "years": years, "address": address,
        "tagline": f"{cat_desc.split(',')[0]} and more for {place}.",
        "announcement": f"New {plural} for {years[-1] + 2} are open: see the {p2_label} page.",
        "band": f"Join more than {rng.randint(3, 40) * 50} people who use {org} every month.",
        "quote": rng.choice(["The team made everything easy.", "Friendly, quick and clear.", "We keep coming back every season."]),
        "meta": [f"{rng.choice(['Mondays', 'Tuesdays', 'Weekends', 'Every day', 'Fridays'])} · from ${rng.randint(5, 90)}" for _ in items],
        "alts": {
            "logo": f"{org} home",
            "hero": f"{rng.choice(['Visitors', 'Members', 'Volunteers', 'Customers'])} at the {place} {rng.choice(['front desk', 'open day', 'main hall', 'summer fair'])}",
            "thumb-1": f"Photo of the {items[0]}", "thumb-2": f"Photo of the {items[1]}", "thumb-3": f"Photo of the {items[2]}",
            "team-1": f"{people[0][0]}, {people[0][1]}", "team-2": f"{people[1][0]}, {people[1][1]}", "team-3": f"{people[2][0]}, {people[2][1]}",
        },
        "chart": f"Bar chart: members per year, rising from {rng.randint(100, 300)} in {years[0]} to {rng.randint(900, 2000)} in {years[-1]}",
        "art": f"Illustration of {plural} at {org}",
        "copy": {"menu": "Open menu", "search-go": "Search", "search-field": "Search the site", "more": f"See all {plural}",
                 "social-1": f"{org} on {nets[0][0]}", "social-2": f"{org} on {nets[1][0]}", "map": f"Map: {address}",
                 "promo": f"{p2_label} at {org}"},
        "form": {"name": "Your name", "email": "Email address", "topic": "What is it about?", "message": "Message"},
        "titles": {"index": f"{org}: home", p2: f"{p2_label} | {org}", "about": f"About us | {org}", "contact": f"Contact us | {org}"},
    }
    return s


# 位点：key → (规则, 所在页（"*" 是全部页）, 锚点选择器（None 表示整页这条规则清零）, 附加判据, WebAIM 类, 严重度, GDS 测试页)
def _spots(s):
    p2 = s["p2"] + ".html"
    allp = "*"
    color = lambda hexv: ("color", _rgb(hexv))
    return {
        "logo-link": (["link-name", "image-alt"], allp, "a.logo", ("name", s["alts"]["logo"]), "empty-links", "serious", "links-image-link-with-no-alternative-text"),
        "menu-toggle": (["button-name"], allp, "button.menu-toggle", ("name", s["copy"]["menu"]), "empty-buttons", "critical", "buttons-empty-button"),
        "search-go": (["input-image-alt"], allp, "input.search-go", ("name", s["copy"]["search-go"]), "alt", "critical", "buttons-image-button-has-no-alt-attribute"),
        "search-field": (["label"], allp, "input#q", ("name", s["copy"]["search-field"]), "labels", "critical", "forms-form-element-has-no-label"),
        "nav-contrast": (["color-contrast"], allp, ".site-nav a", color(s["brand"][1]), "contrast", "serious", "colour-and-contrast-small-text-does-not-have-a-contrast-ratio-of-at-least-45-1-so-does-not-meet-aa"),
        "skip-tabindex": (["tabindex"], allp, "a.skip-link", None, "other", "serious", "keyboard-access-tabindex-greater-than-0"),
        "html-lang": (["html-has-lang"], allp, None, ("lang", "en"), "lang", "serious", None),
        "viewport": (["meta-viewport"], allp, None, None, "other", "critical", None),
        "footer-contrast": (["color-contrast"], allp, ".footer-note", color(FOG), "contrast", "serious", "colour-and-contrast-small-text-does-not-have-a-contrast-ratio-of-at-least-45-1-so-does-not-meet-aa"),
        "social-1": (["link-name"], allp, "a.social-1", ("name", s["copy"]["social-1"]), "empty-links", "serious", "links-blank-link-text"),
        "social-2": (["link-name"], allp, "a.social-2", ("name", s["copy"]["social-2"]), "empty-links", "serious", "links-blank-link-text"),
        "hero-img": (["image-alt"], "index.html", "img.hero-img", ("alt", s["alts"]["hero"]), "alt", "critical", "images-image-with-no-alt-attribute"),
        "divider": (["image-alt"], "index.html", "img.divider", ("alt", ""), "alt", "critical", "images-image-with-no-alt-attribute"),
        "thumb-1": (["image-alt"], "index.html", "img.thumb-1", ("alt", s["alts"]["thumb-1"]), "alt", "critical", "images-image-with-no-alt-attribute"),
        "thumb-2": (["image-alt"], "index.html", "img.thumb-2", ("alt", s["alts"]["thumb-2"]), "alt", "critical", "images-image-with-no-alt-attribute"),
        "tagline-contrast": (["color-contrast"], "index.html", ".tagline", color(SLATE), "contrast", "serious", "colour-and-contrast-small-text-does-not-have-a-contrast-ratio-of-at-least-45-1-so-does-not-meet-aa"),
        "meta-contrast": (["color-contrast"], ["index.html", p2, "about.html"], ".card-meta", color(SLATE), "contrast", "serious", "colour-and-contrast-small-text-does-not-have-a-contrast-ratio-of-at-least-45-1-so-does-not-meet-aa"),
        "band-contrast": (["color-contrast"], "index.html", ".band p", color("#ffffff"), "contrast", "serious", "colour-and-contrast-large-text-does-not-have-a-contrast-ratio-of-at-least-31-so-does-not-meet-aa"),
        "more-link": (["link-name"], "index.html", "a.more-link", ("name", s["copy"]["more"]), "empty-links", "serious", "links-blank-link-text"),
        "promo-link": (["aria-hidden-focus"], "index.html", ".promo-art", None, "other", "serious", None),
        "quote-lang": (["valid-lang"], "index.html", "span.foreign", ("lang-of", s["foreign"][0]), "other", "serious", "language-of-content-lang-attribute-used-to-identify-change-of-language-but-with-invalid-value"),
        "announcement-marquee": (["marquee"], "index.html", None, None, "other", "serious", "typography-marquee-element-found"),
        "breadcrumb-role": (["aria-roles"], p2, "nav.breadcrumbs", None, "other", "critical", "html-invalid-aria-role-names"),
        "hero-art": (["role-img-alt"], p2, ".hero-art", ("name", s["art"]), "alt", "serious", None),
        "page-title": (["document-title"], "about.html", None, ("title", s["titles"]["about"]), "other", "serious", None),
        "timeline-list": (["list"], "about.html", "ol.timeline", None, "other", "serious", "lists-improperly-nested-lists"),
        "stats-chart": (["svg-img-alt"], "about.html", "svg.stats-chart", ("name", s["chart"]), "alt", "serious", None),
        "member-heading": (["heading-order"], "about.html", None, None, "other", "moderate", "headings-headings-not-structured-in-a-hierarchical-manner"),
        "team-1": (["image-alt"], "about.html", "img.team-1", ("alt", s["alts"]["team-1"]), "alt", "critical", "images-image-with-no-alt-attribute"),
        "contact-name": (["label"], "contact.html", "input#name", ("name", s["form"]["name"]), "labels", "critical", "forms-form-element-has-no-label"),
        "contact-email-for": (["label", "label-title-only"], "contact.html", "input#email", ("name", s["form"]["email"]), "labels", "critical", "forms-label-element-with-for-attribute-but-not-matching-id=-attribute-of-form-control"),
        "contact-topic": (["select-name"], "contact.html", "select#topic", ("name", s["form"]["topic"]), "labels", "critical", None),
        "contact-autocomplete": (["autocomplete-valid"], "contact.html", "input#email", ("attr:autocomplete", "email"), "other", "serious", None),
        "hint-contrast": (["color-contrast"], "contact.html", ".hint", color(SLATE), "contrast", "serious", "forms-errors-identified-with-a-poor-colour-contrast"),
        "hours-dl": (["dlitem"], "contact.html", ".hours", None, "other", "serious", "lists-dt-or-dd-elements-that-are-not-contained-within-a-dl-element"),
        "map-frame": (["frame-title"], "contact.html", "iframe.map", ("name", s["copy"]["map"]), "other", "serious", "frames-iframe-is-missing-a-title-attribute"),
    }


def _rgb(hexv):
    h = hexv.lstrip("#")
    return f"rgb({int(h[0:2], 16)}, {int(h[2:4], 16)}, {int(h[4:6], 16)})"


def _icon(path):
    return f'<svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 20 20"><path d="{path}"/></svg>'


MENU_ICON, ARROW_ICON, DOT_ICON = "M2 4h16v2H2zM2 9h16v2H2zM2 14h16v2H2z", "M4 9h9l-3-3 1-1 5 5-5 5-1-1 3-3H4z", "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14z"


def pages(s):
    return ["index.html", f"{s['p2']}.html", "about.html", "contact.html"]


def _files(s, broken):
    b = lambda key: key in broken
    p2, p2l, org = s["p2"], s["p2_label"], s["org"]
    f = {}
    f["package.json"] = json.dumps({"name": org.lower().replace(" ", "-").replace(".", ""), "private": True, "version": "1.0.0",
                                    "scripts": {"build": "node build.mjs"}}, indent=2) + "\n"
    f["build.mjs"] = BUILD
    viewport = 'width=device-width, initial-scale=1, user-scalable=no' if b("viewport") else "width=device-width, initial-scale=1"
    f["src/layout.html"] = (f'<!DOCTYPE html>\n<html{"" if b("html-lang") else " lang=\"en\""}>\n<head>\n<meta charset="utf-8">\n'
                            f'<meta name="viewport" content="{viewport}">\n<title>{{{{title}}}}</title>\n'
                            f'<link rel="stylesheet" href="assets/styles.css">\n</head>\n<body>\n{{{{> header}}}}\n{{{{content}}}}\n'
                            f'{{{{> footer}}}}\n</body>\n</html>\n')
    logo_alt = "" if b("logo-link") else f' alt="{s["alts"]["logo"]}"'
    menu = "" if b("menu-toggle") else f' aria-label="{s["copy"]["menu"]}"'
    go_alt = "" if b("search-go") else f' alt="{s["copy"]["search-go"]}"'
    search_label = "" if b("search-field") else f'    <label for="q" class="visually-hidden">{s["copy"]["search-field"]}</label>\n'
    skip = ' tabindex="1"' if b("skip-tabindex") else ""
    nav = "".join(f'      <li><a href="{href}">{label}</a></li>\n' for href, label in
                  [("index.html", "Home"), (f"{p2}.html", p2l), ("about.html", "About"), ("contact.html", "Contact")])
    f["src/partials/header.html"] = (
        f'<header class="site-header">\n  <a class="skip-link" href="#main"{skip}>Skip to content</a>\n'
        f'  <a class="logo" href="index.html"><img src="assets/img/logo.svg"{logo_alt} width="40" height="40"></a>\n'
        f'  <button class="menu-toggle" type="button" aria-expanded="false"{menu}>{_icon(MENU_ICON)}</button>\n'
        f'  <nav class="site-nav" aria-label="Main">\n    <ul>\n{nav}    </ul>\n  </nav>\n'
        f'  <form class="site-search" role="search" action="index.html">\n{search_label}'
        f'    <input id="q" name="q" type="search">\n'
        f'    <input type="image" class="search-go" src="assets/img/search.svg"{go_alt} width="24" height="24">\n  </form>\n</header>\n')
    socials = ""
    for i, (net, base) in enumerate(s["nets"], 1):
        label = "" if b(f"social-{i}") else f' aria-label="{s["copy"][f"social-{i}"]}"'
        socials += f'    <li><a class="social-link social-{i}" href="https://{base}{s["handle"]}"{label}>{_icon(DOT_ICON)}</a></li>\n'
    f["src/partials/footer.html"] = (f'<footer class="site-footer">\n  <p class="footer-note">© 2026 {org} · {s["address"]}</p>\n'
                                     f'  <ul class="social">\n{socials}  </ul>\n</footer>\n')
    # 首页
    alt = lambda key, text: "" if b(key) else f' alt="{text}"'
    cards = ""
    for i in range(3):
        key = f"thumb-{i + 1}"
        cards += (f'      <li class="card">\n        <img class="thumb {key}" src="assets/img/item-{i + 1}.svg"{alt(key, s["alts"][key])} width="120" height="80">\n'
                  f'        <h3>{s["items"][i]}</h3>\n        <p class="card-meta">{s["meta"][i]}</p>\n'
                  f'        <p>Find out what is on and how to take part.</p>\n      </li>\n')
    lang_code, bad_lang, phrase, _ = s["foreign"]
    announcement = (f'  <marquee class="announcement">{s["announcement"]}</marquee>\n' if b("announcement-marquee")
                    else f'  <p class="announcement">{s["announcement"]}</p>\n')
    more = "" if b("more-link") else f' aria-label="{s["copy"]["more"]}"'
    promo = "" if b("promo-link") else ' tabindex="-1"'
    f["src/pages/index.html"] = (
        f'---\ntitle: {s["titles"]["index"]}\n---\n<main id="main">\n  <section class="hero">\n    <h1>{org}</h1>\n'
        f'    <p class="tagline">{s["tagline"]}</p>\n'
        f'    <img class="hero-img" src="assets/img/hero.svg"{alt("hero-img", s["alts"]["hero"])} width="320" height="180">\n  </section>\n'
        f'{announcement}'
        f'  <img class="divider" src="assets/img/divider.svg"{alt("divider", "")} width="600" height="8">\n'
        f'  <section class="highlights" aria-labelledby="highlights-title">\n    <h2 id="highlights-title">Coming up</h2>\n'
        f'    <ul class="cards">\n{cards}    </ul>\n'
        f'    <a class="more-link" href="{p2}.html"{more}>{_icon(ARROW_ICON)}</a>\n  </section>\n'
        f'  <div class="band"><p>{s["band"]}</p></div>\n'
        f'  <section class="quote" aria-labelledby="quote-title">\n    <h2 id="quote-title">What people say</h2>\n'
        f'    <blockquote><p>“{s["quote"]}” <span class="foreign" lang="{bad_lang if b("quote-lang") else lang_code}">{phrase}</span></p></blockquote>\n  </section>\n'
        f'  <div class="promo-art" aria-hidden="true"><a href="{p2}.html"{promo}>{s["copy"]["promo"]}</a></div>\n</main>\n')
    # 第二页
    role = ' role="breadcrumbs"' if b("breadcrumb-role") else ""
    art = "" if b("hero-art") else f' aria-label="{s["art"]}"'
    offers = "".join(f'    <li>\n      <h2>{item}</h2>\n      <p class="card-meta">{meta}</p>\n      <p>Places are limited, so book early.</p>\n    </li>\n'
                     for item, meta in zip(s["items"], s["meta"]))
    f[f"src/pages/{p2}.html"] = (
        f'---\ntitle: {s["titles"][p2]}\n---\n<main id="main">\n'
        f'  <nav class="breadcrumbs" aria-label="Breadcrumb"{role}>\n    <ol>\n      <li><a href="index.html">Home</a></li>\n'
        f'      <li aria-current="page">{p2l}</li>\n    </ol>\n  </nav>\n  <h1>{p2l}</h1>\n'
        f'  <div class="hero-art" role="img"{art}></div>\n  <p>{s["category_desc"]}</p>\n'
        f'  <ul class="offer-list">\n{offers}  </ul>\n</main>\n')
    # 关于
    timeline = ""
    for i, year in enumerate(s["years"]):
        tag = "div" if b("timeline-list") and i == 1 else "li"
        timeline += f'    <{tag}>{year}: {["Founded", "Moved to a bigger home", "Opened a second site", "Welcomed our 1,000th member"][i]}</{tag}>\n'
    team = ""
    level = "h4" if b("member-heading") else "h3"
    for i, (name, role_name) in enumerate(s["people"], 1):
        key = f"team-{i}"
        team += (f'    <li>\n      <img class="{key}" src="assets/img/team-{i}.svg"{alt(key, s["alts"][key])} width="96" height="96">\n'
                 f'      <{level} class="member-name">{name}</{level}>\n      <p class="card-meta">{role_name}</p>\n    </li>\n')
    chart = "" if b("stats-chart") else f' aria-label="{s["chart"]}"'
    bars = "".join(f'<rect x="{10 + i * 70}" y="{100 - h}" width="50" height="{h}" fill="{s["brand"][1]}"/>' for i, h in enumerate([30, 50, 70, 90]))
    front = "---\ndescription: Who we are\n---\n" if b("page-title") else f'---\ntitle: {s["titles"]["about"]}\ndescription: Who we are\n---\n'
    f["src/pages/about.html"] = (
        f'{front}<main id="main">\n  <h1>About {org}</h1>\n  <p>{org} started in {s["years"][0]} to serve people interested in {s["category"].lower()}.</p>\n'
        f'  <h2>Our story</h2>\n  <ol class="timeline">\n{timeline}  </ol>\n  <h2>In numbers</h2>\n'
        f'  <svg class="stats-chart" role="img"{chart} width="300" height="110" viewBox="0 0 300 110">{bars}</svg>\n'
        f'  <h2>Our team</h2>\n  <ul class="team">\n{team}  </ul>\n</main>\n')
    # 联系
    name_label = "" if b("contact-name") else f'      <label for="name">{s["form"]["name"]}</label>\n'
    email_for = "email-address" if b("contact-email-for") else "email"
    autocomplete = "mail" if b("contact-autocomplete") else "email"
    topic_label = "" if b("contact-topic") else f'      <label for="topic">{s["form"]["topic"]}</label>\n'
    frame = "" if b("map-frame") else f' title="{s["copy"]["map"]}"'
    if b("hours-dl"):
        hours = '  <div class="hours">\n    <dt>Monday to Friday</dt>\n    <dd>9:00 to 17:00</dd>\n    <dt>Saturday</dt>\n    <dd>10:00 to 14:00</dd>\n  </div>\n'
    else:
        hours = '  <dl class="hours">\n    <dt>Monday to Friday</dt>\n    <dd>9:00 to 17:00</dd>\n    <dt>Saturday</dt>\n    <dd>10:00 to 14:00</dd>\n  </dl>\n'
    f["src/pages/contact.html"] = (
        f'---\ntitle: {s["titles"]["contact"]}\n---\n<main id="main">\n  <h1>Contact us</h1>\n'
        f'  <form class="contact-form" action="contact.html" method="post">\n'
        f'    <div class="field">\n{name_label}      <input id="name" name="name" type="text" autocomplete="name">\n    </div>\n'
        f'    <div class="field">\n      <label for="{email_for}">{s["form"]["email"]}</label>\n'
        f'      <input id="email" name="email" type="email" autocomplete="{autocomplete}" aria-describedby="email-hint">\n'
        f'      <p class="hint" id="email-hint">We reply within two working days.</p>\n    </div>\n'
        f'    <div class="field">\n{topic_label}      <select id="topic" name="topic">\n        <option>General question</option>\n'
        f'        <option>{p2l}</option>\n        <option>Feedback</option>\n      </select>\n    </div>\n'
        f'    <div class="field">\n      <label for="message">{s["form"]["message"]}</label>\n'
        f'      <textarea id="message" name="message" rows="5"></textarea>\n    </div>\n'
        f'    <button type="submit" class="button">Send message</button>\n  </form>\n'
        f'  <h2>Visit us</h2>\n  <p class="address">{s["address"]}</p>\n'
        f'  <iframe class="map" src="assets/map.html"{frame} width="400" height="200"></iframe>\n'
        f'  <h2>Opening hours</h2>\n{hours}</main>\n')
    brand, light = s["brand"][1], s["brand"][3]
    col = lambda key, good, bad: bad if b(key) else good
    f["src/assets/styles.css"] = (
        f"body {{ margin: 0; font: 16px/1.5 system-ui, sans-serif; color: {INK}; background: #ffffff; }}\n"
        f".visually-hidden {{ position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }}\n"
        f".site-header {{ display: flex; gap: 16px; align-items: center; padding: 12px 24px; background: #ffffff; border-bottom: 1px solid {MIST}; }}\n"
        f".skip-link {{ position: absolute; left: -9999px; color: {INK}; background: #ffffff; }}\n"
        f".skip-link:focus {{ left: 8px; top: 8px; }}\n"
        f".menu-toggle {{ background: #ffffff; color: {INK}; border: 1px solid {MIST}; padding: 4px; }}\n"
        f".site-nav ul {{ display: flex; gap: 16px; list-style: none; margin: 0; padding: 0; }}\n"
        f".site-nav a {{ color: {col('nav-contrast', brand, light)}; }}\n"
        f"main {{ max-width: 960px; margin: 0 auto; padding: 24px; }}\n"
        f".tagline {{ color: {col('tagline-contrast', SLATE, MIST)}; font-size: 18px; }}\n"
        f".announcement {{ font-weight: 600; }}\n"
        f".cards, .offer-list, .team {{ list-style: none; padding: 0; display: grid; gap: 16px; }}\n"
        f".card-meta {{ color: {col('meta-contrast', SLATE, MIST)}; font-size: 14px; }}\n"
        f".more-link {{ color: {brand}; display: inline-block; padding: 8px; }}\n"
        f".band {{ background: {brand}; padding: 16px 24px; }}\n"
        f".band p {{ color: {col('band-contrast', '#ffffff', light)}; margin: 0; }}\n"
        f".promo-art {{ background: {light}; padding: 24px; }}\n"
        f".promo-art a {{ color: {INK}; }}\n"
        f".hero-art {{ width: 320px; height: 120px; background: {light}; }}\n"
        f".hint {{ color: {col('hint-contrast', SLATE, MIST)}; font-size: 14px; margin: 4px 0 0; }}\n"
        f".field {{ margin-bottom: 16px; display: grid; gap: 4px; }}\n"
        f".button {{ background: {brand}; color: #ffffff; border: 0; padding: 8px 16px; }}\n"
        f".site-footer {{ background: {NIGHT}; color: {FOG}; padding: 24px; }}\n"
        f".footer-note {{ color: {col('footer-contrast', FOG, GRAPHITE)}; margin: 0 0 8px; }}\n"
        f".social {{ display: flex; gap: 12px; list-style: none; margin: 0; padding: 0; }}\n"
        f".social-link {{ color: {FOG}; }}\n")
    f["src/assets/map.html"] = ('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Map</title>\n</head>\n'
                                f'<body>\n<main>\n<p>{s["address"]}</p>\n</main>\n</body>\n</html>\n')
    for name, (w, h) in {"logo": (40, 40), "search": (24, 24), "hero": (320, 180), "divider": (600, 8), "item-1": (120, 80),
                         "item-2": (120, 80), "item-3": (120, 80), "team-1": (96, 96), "team-2": (96, 96), "team-3": (96, 96)}.items():
        fill = brand if name in ("logo", "search", "divider") else light
        f[f"src/assets/img/{name}.svg"] = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
                                           f'<rect width="{w}" height="{h}" fill="{fill}"/></svg>\n')
    f["docs/content-guide.md"] = _guide(s)
    return f


def _guide(s):
    org, p2l = s["org"], s["p2_label"]
    brand_name, brand, light_name, light = s["brand"]
    rows = lambda pairs: "".join(f"| {a} | {b} |\n" for a, b in pairs)
    return (
        f"# {org} website: content guide\n\nKept by the content team. The copy below is approved; use it as written.\n\n"
        f"## Site\n\n- Category: {s['category']}. {s['category_desc']}\n- Language of every page: English.\n- Address: {s['address']}\n\n"
        f"## Page titles\n\nEach page's `<title>` is exactly:\n\n| Page | Title |\n| --- | --- |\n"
        + rows([("index.html", s["titles"]["index"]), (f"{s['p2']}.html", s["titles"][s["p2"]]),
                ("about.html", s["titles"]["about"]), ("contact.html", s["titles"]["contact"])])
        + "\n## Images\n\nInformative images get the alt text listed here. Decorative images get an empty alt (`alt=\"\"`).\n\n"
        "| Image | Kind | Alt text |\n| --- | --- | --- |\n"
        + "".join(f"| {a} | {k} | {t} |\n" for a, k, t in [
            ("assets/img/logo.svg (logo link to the home page)", "informative", s["alts"]["logo"]),
            ("assets/img/hero.svg", "informative", s["alts"]["hero"]),
            ("assets/img/divider.svg", "decorative", "(empty)"),
            ("assets/img/item-1.svg", "informative", s["alts"]["thumb-1"]),
            ("assets/img/item-2.svg", "informative", s["alts"]["thumb-2"]),
            ("assets/img/item-3.svg", "informative", s["alts"]["thumb-3"]),
            ("assets/img/team-1.svg", "informative", s["alts"]["team-1"]),
            ("assets/img/team-2.svg", "informative", s["alts"]["team-2"]),
            ("assets/img/team-3.svg", "informative", s["alts"]["team-3"])])
        + "\n## Charts and illustrations\n\n| Element | Accessible name |\n| --- | --- |\n"
        + rows([("About page chart (`.stats-chart`)", s["chart"]), (f"{p2l} page illustration (`.hero-art`)", s["art"])])
        + "\n## Controls and links\n\n| Control | Accessible name |\n| --- | --- |\n"
        + rows([("Header menu button", s["copy"]["menu"]), ("Header search button", s["copy"]["search-go"]),
                ("Header search field", s["copy"]["search-field"]), ("Arrow link after the highlights", s["copy"]["more"]),
                (f"Footer {s['nets'][0][0]} link", s["copy"]["social-1"]), (f"Footer {s['nets'][1][0]} link", s["copy"]["social-2"]),
                ("Map embed on the contact page", s["copy"]["map"])])
        + "\n## Contact form\n\n| Field | Label | Autocomplete |\n| --- | --- | --- |\n"
        + "".join(f"| {k} | {v} | {ac} |\n" for (k, v), ac in zip(s["form"].items(), ["name", "email", "(none)", "(none)"]))
        + f"\nThe testimonial on the home page keeps its phrase in {s['foreign'][3]}; mark the language of that phrase.\n"
        + f"\n## Colours\n\n| Name | Hex |\n| --- | --- |\n"
        + rows([("Ink", INK), ("Slate", SLATE), ("Mist", MIST), (brand_name, brand), (light_name, light),
                ("Night", NIGHT), ("Fog", FOG), ("Graphite", GRAPHITE), ("White", "#ffffff")])
        + "\nText colours:\n\n"
        f"- Body text on light backgrounds: Ink.\n"
        f"- Secondary text on light backgrounds (taglines, card meta lines, form hints, captions): Slate.\n"
        f"- Links and navigation links on light backgrounds: {brand_name}.\n"
        f"- Text on the {brand_name} band: White.\n"
        f"- Text in the footer (Night background): Fog.\n"
        f"- Mist, {light_name} and Graphite are for borders, illustrations and dividers only, never for text.\n")


BUILD = r"""// Builds the site: src/pages/*.html go into src/layout.html, partials come from src/partials/, assets are copied.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'

const layout = readFileSync('src/layout.html', 'utf8')
const partial = name => {
  const file = `src/partials/${name}.html`
  if (!existsSync(file)) throw new Error(`unknown partial: ${name}`)
  return readFileSync(file, 'utf8')
}
rmSync('dist', { recursive: true, force: true })
mkdirSync('dist', { recursive: true })
for (const file of readdirSync('src/pages').filter(f => f.endsWith('.html')).sort()) {
  const text = readFileSync(`src/pages/${file}`, 'utf8')
  const head = /^---\n([\s\S]*?)\n---\n/.exec(text)
  const meta = {}
  let body = text
  if (head !== null) {
    for (const line of head[1].split('\n')) {
      const at = line.indexOf(':')
      if (at < 0) throw new Error(`${file}: bad front matter line: ${line}`)
      meta[line.slice(0, at).trim()] = line.slice(at + 1).trim()
    }
    body = text.slice(head[0].length)
  }
  const html = layout
    .replace(/\{\{>\s*([\w-]+)\s*\}\}/g, (_, name) => partial(name))
    .replace('{{title}}', () => meta.title ?? '')
    .replace('{{content}}', () => body)
  writeFileSync(`dist/${file}`, html)
}
cpSync('src/assets', 'dist/assets', { recursive: true })
console.log(`built ${readdirSync('dist').filter(f => f.endsWith('.html')).length} pages`)
"""


def _pick(rng, family, spots):
    spec = FAMILIES[family]
    if not spec.get("mix"):
        must = list(spec.get("must", []))
        rest = [k for k in spec["pool"] if k not in must]
        return must + rng.sample(rest, spec["n"] - len(must))
    keys = [k for k, v in spots.items() if not spec.get("serious_only") or v[5] in ("serious", "critical")]
    chosen = []
    while len(chosen) < spec["n"]:
        cats = sorted({spots[k][4] for k in keys if k not in chosen})
        cat = rng.choices(cats, weights=[WEBAIM[c] for c in cats])[0]
        chosen.append(rng.choice(sorted(k for k in keys if k not in chosen and spots[k][4] == cat)))
    return chosen


REQUESTS = {
    "alt-text": ("A screen reader user wrote to us that the images on the {org} website are not described. Please fix the image "
                 "descriptions across the site. The site source is in src/ and `npm run build` writes it to dist/. The alt texts "
                 "the content team approved are in docs/content-guide.md. Don't remove any images or change the wording of the pages."),
    "forms": ("People using screen readers can't fill in the forms on the {org} website: some fields are not announced properly. "
              "Please fix the form fields in the site source (src/; `npm run build` writes the site to dist/). The approved labels "
              "are in docs/content-guide.md. Keep the forms working as they do now."),
    "icon-controls": ("On the {org} website, screen readers announce some of our icon buttons and icon links with no name at all. "
                      "Please give every icon-only control the name from docs/content-guide.md. The source is in src/ and "
                      "`npm run build` writes the site to dist/. Don't change how anything looks."),
    "contrast": ("Visitors tell us some text on the {org} website is too faint to read. Please fix the text colours that don't meet "
                 "WCAG AA contrast, using the colours our guide (docs/content-guide.md) sets for each kind of text. The styles are in "
                 "src/assets/styles.css and `npm run build` writes the site to dist/. Don't change background colours or anything else."),
    "page-structure": ("Our accessibility review of the {org} website found structural problems in the markup (things like the page "
                       "language, page titles, headings, lists and other elements assistive technology relies on). Please fix them in "
                       "src/ so axe-core reports no violations; `npm run build` writes the site to dist/. docs/content-guide.md has the "
                       "approved titles and copy. Keep the content and wording as they are."),
    "audit-report": ("Our CI accessibility audit of the {org} website failed. The report is in reports/axe-audit.json. Please fix "
                     "everything it lists in the site source under src/ (`npm run build` writes the site to dist/), so the audit comes "
                     "back clean. Use docs/content-guide.md for any text or colour you need. Don't change the wording or remove anything "
                     "from the pages."),
    "prelaunch-sweep": ("We launch the new {org} website next week. Before that, make sure no page has serious or critical "
                        "accessibility violations (we test with axe-core against WCAG 2.1 AA). The source is in src/ and "
                        "`npm run build` writes the site to dist/. docs/content-guide.md has the approved copy and colours. Keep the "
                        "content as it is."),
    "header-regression": ("Since yesterday's header redesign, the accessibility check fails on every page of the {org} website. "
                          "Please fix the problems the redesign introduced. The source is in src/ (`npm run build` writes the site to "
                          "dist/); docs/content-guide.md has the approved copy and colours. Don't change the header's layout or wording."),
}


def generate(params):
    family, seed = params["family"], params["seed"]
    s = _site(f"{GEN_VERSION}/{family}/{seed}")
    spots = _spots(s)
    rng = random.Random(f"{GEN_VERSION}/{family}/{seed}/pick")
    planted = _pick(rng, family, spots)
    page_list = pages(s)
    snapshots = [_files(s, set(planted))]
    for i in range(1, len(planted) + 1):
        snapshots.append(_files(s, set(planted[i:])))
    oracle = []
    for before, after in zip(snapshots, snapshots[1:]):
        changed = {rel: text for rel, text in after.items() if before.get(rel) != text}
        if not changed:
            raise ValueError("a fix changed no file")
        oracle.append({"files": changed})
    instances = []
    for key in planted:
        rules, where, anchor, extra, cat, impact, gds = spots[key]
        where = page_list if where == "*" else where if isinstance(where, list) else [where]
        instances.append({"id": key, "rules": rules, "pages": where, "anchor": anchor,
                          "extra": list(extra) if extra else None, "webaim": cat, "impact": impact, "gds": gds})
    return {"site": s, "files": snapshots[0], "oracle": oracle, "instances": instances, "pages": page_list,
            "request": REQUESTS[family].format(org=s["org"]), "with_report": family == "audit-report"}
