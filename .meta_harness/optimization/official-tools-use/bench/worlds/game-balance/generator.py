"""数值平衡题的种子生成器：一个模板家族一种平衡问题，同一个种子永远生成同一道题。

每个家族先造一份平衡好的数据（参考解），用 balance_sim 算出指标，在指标周围定目标区间（参考解严格落在里面），
再照「一次补丁改坏了」的样子把其中几处改坏，作为起点；起点落在区间外的指标就是必经点。参考解的步骤是把改坏的
那几处逐处改回（互相独立的逐处一步，互相牵连的一步改完）。

instance(family, seed) 返回：language、files（起点的工作目录）、config（agent 该改的数据文件）、targets（指标 → [下限, 上限]）、
oracle（每步之后数据文件的全文）、request（用户的话）等。语言是 LANGS[seed % 7]：用户的话、设计文档（含文件名）与
显示名用那种语言（texts.py），配置的键与系统定义的值保持 ASCII。locked_view(family, files) 给出不许改的那部分，
起点与现在比，不等就是破坏。比较文字一律先做 Unicode NFC。
"""

import csv
import io
import importlib.util
import json
import math
import pathlib
import random
import unicodedata

GEN_VERSION = "3"
HERE = pathlib.Path(__file__).resolve().parent
FAMILIES = ("ttk", "economy", "progression", "loot", "waves")


def _module(name):
    spec = importlib.util.spec_from_file_location(f"otu_balance_{name}", HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SIM = _module("balance_sim")
TEXT = _module("texts")
LANGS = TEXT.LANGS


def nfc(text):
    return unicodedata.normalize("NFC", text)


def num(value, lang, digits=2):
    """文档里的数：法语与俄语写小数逗号。"""
    text = f"{value:.{digits}f}"
    return text.replace(".", TEXT.DECIMAL.get(lang, "."))


def paren(lang, inner):
    left, right = TEXT.PAREN.get(lang, (" (", ")"))
    return f"{left}{inner}{right}"


def _csv(header, rows):
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(header)
    writer.writerows(rows)
    return out.getvalue()


def _json(obj):
    return json.dumps(obj, indent=2, ensure_ascii=False) + "\n"


def _band(rng, value, half, digits=2):
    """[下限, 上限]：value 落在里面，离两头都至少半个 half。"""
    offset = rng.uniform(-0.5, 0.5) * half
    scale = 10 ** digits
    lo, hi = math.floor((value - half + offset) * scale) / scale, math.ceil((value + half + offset) * scale) / scale
    assert lo < value < hi
    return [lo, hi]


def inside(value, band):
    return value is not None and not isinstance(value, str) and band[0] <= value <= band[1]


def measure(files):
    """在内存里的工作目录上跑 balance_sim：用临时目录，与 agent 跑的是同一份代码。"""
    import tempfile
    with tempfile.TemporaryDirectory(prefix="otu-balance-") as tmp:
        for rel, text in files.items():
            if rel.startswith("data/"):
                path = pathlib.Path(tmp) / rel
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text, encoding="utf-8")
        return SIM.metrics(tmp)


# ---------------------------------------------------------------- ttk
WEAPON_CLASSES = {
    "assault_rifle": {"rpm": (600, 760), "mag": (30, 30), "reload": (2.0, 2.5), "center": (0.50, 0.62)},
    "smg": {"rpm": (780, 950), "mag": (25, 35), "reload": (1.6, 2.0), "center": (0.36, 0.48)},
    "lmg": {"rpm": (520, 650), "mag": (75, 100), "reload": (4.0, 5.5), "center": (0.58, 0.75)},
    "marksman": {"rpm": (170, 260), "mag": (10, 15), "reload": (2.4, 2.8), "center": (0.55, 0.90)},
    "pistol": {"rpm": (330, 450), "mag": (12, 17), "reload": (1.2, 1.5), "center": (0.60, 0.85)},
    "sniper": {"rpm": (38, 52), "mag": (5, 5), "reload": (3.0, 3.4), "center": (1.15, 1.60)},
}


def _ttk_time(s, rpm, mag, reload_s):
    return (s - 1) * 60.0 / rpm + ((s - 1) // mag) * reload_s


def _ttk_damage(hp, s):
    lo = hp if s == 1 else math.ceil(hp / s)
    hi = 2 * hp if s == 1 else math.ceil(hp / (s - 1)) - 1
    return (lo, hi) if lo <= hi else None


def _ttk(rng, lang, game, patch):
    names = TEXT.NAMES[lang]
    hp = rng.choice([100, 125, 150, 175, 200, 250])
    pool = [(cls, nfc(name)) for cls in WEAPON_CLASSES for name in names["weapons"][cls]]
    picked = rng.sample(pool, rng.choice([5, 6, 7]))
    weapons, bands = [], {}
    for cls, name in picked:
        spec = WEAPON_CLASSES[cls]
        rpm = rng.randrange(spec["rpm"][0], spec["rpm"][1] + 1, 10)
        mag = rng.randint(*spec["mag"])
        reload_s = round(rng.uniform(*spec["reload"]), 1)
        valid = [s for s in range(1, 80) if _ttk_damage(hp, s)]
        center = rng.uniform(*spec["center"])
        s = min(valid, key=lambda n: abs(_ttk_time(n, rpm, mag, reload_s) - center))
        lo, hi = _ttk_damage(hp, s)
        weapons.append({"weapon": name, "class": cls, "rpm": rpm, "mag": mag, "reload": reload_s, "s": s,
                        "damage": (lo + hi) // 2})
    for cls in sorted({w["class"] for w in weapons}):
        times = [_ttk_time(w["s"], w["rpm"], w["mag"], w["reload"]) for w in weapons if w["class"] == cls]
        mid = (min(times) + max(times)) / 2
        bands[cls] = _band(rng, mid, max(0.04, 0.09 * mid) + (max(times) - min(times)))
    order = list(range(len(weapons)))
    rng.shuffle(order)
    broken = {}
    for i in order[: rng.randint(2, max(2, len(weapons) // 2 + 1))]:
        w = weapons[i]
        options = [w["s"] + sign * d for d in (1, 2, 3, 4) for sign in (1, -1)]
        options = [s for s in options if s >= 1 and _ttk_damage(hp, s)
                   and not inside(round(_ttk_time(s, w["rpm"], w["mag"], w["reload"]), 4), bands[w["class"]])]
        if options:
            lo, hi = _ttk_damage(hp, rng.choice(options[:4]))
            broken[i] = (lo + hi) // 2

    def table(damage):
        return _csv(["weapon", "class", "damage", "fire_rate_rpm", "magazine", "reload_s"],
                    [[w["weapon"], w["class"], damage.get(i, w["damage"]), w["rpm"], w["mag"], w["reload"]]
                     for i, w in enumerate(weapons)])

    steps, fixed = [], dict(broken)
    for i in sorted(broken):
        del fixed[i]
        steps.append({"files": {"data/weapons.csv": table(fixed)}})
    targets = {f"ttk/{w['weapon']}": bands[w["class"]] for w in weapons}
    rows = "\n".join(f"| {names['classes'][cls]}{paren(lang, '`' + cls + '`')} | {num(bands[cls][0], lang)} | "
                     f"{num(bands[cls][1], lang)} |" for cls in sorted(bands))
    doc_path = TEXT.DOCS[lang]["ttk"]
    files = {"data/weapons.csv": table(broken), "data/combat.json": _json({"target_hp": hp}),
             doc_path: TEXT.TTK[lang]["doc"].format(game=game, hp=hp, rows=rows)}
    request = TEXT.TTK[lang]["request"].format(game=game, patch=patch, doc=doc_path)
    return files, ["data/weapons.csv"], targets, steps, request, len(broken) > 0


# ---------------------------------------------------------------- economy
FAUCETS = {"quest_rewards": ("quest", "per_hour", (2, 4), (40, 90)), "bounty_board": ("quest", "per_day", (3, 6), (60, 150)),
           "monster_drops": ("drop", "per_hour", (40, 80), (2, 6)), "daily_login": ("login", "per_day", (1, 1), (50, 150)),
           "dungeon_chests": ("drop", "per_hour", (1, 3), (30, 80)), "selling_loot": ("trade", "per_hour", (10, 20), (3, 10))}
SINKS = {"gear_repair": ("per_hour", (1, 3), (30, 80)), "fast_travel": ("per_hour", (2, 5), (10, 30)),
         "crafting_fees": ("per_hour", (1, 4), (20, 60)), "auction_tax": ("per_day", (2, 5), (20, 60)),
         "skill_respec": ("per_day", (0.2, 0.5), (200, 500)), "stable_fees": ("per_day", (1, 1), (40, 100)),
         "consumables": ("per_hour", (3, 6), (8, 20))}
ITEMS = ["mount", "house", "guild_banner", "legendary_blade", "airship"]


def _economy(rng, lang, game, patch):
    names = TEXT.NAMES[lang]
    quests = [k for k, v in FAUCETS.items() if v[0] == "quest"]
    others = [k for k, v in FAUCETS.items() if v[0] != "quest"]
    faucet_ids = [rng.choice(quests)] + rng.sample(others, rng.randint(2, 3))
    sink_ids = rng.sample(list(SINKS), rng.randint(3, 4))

    def often(lo_hi):
        lo, hi = lo_hi
        return lo if lo == hi else (round(rng.uniform(lo, hi), 1) if hi < 1 else rng.randint(lo, hi))

    faucets = [{"id": k, "name": nfc(names["flows"][k]), "kind": FAUCETS[k][0], "gold_each": rng.randint(*FAUCETS[k][3]),
                FAUCETS[k][1]: often(FAUCETS[k][2])} for k in faucet_ids]
    sinks = [{"id": k, "name": nfc(names["flows"][k]), "gold_each": rng.randint(*SINKS[k][2]), SINKS[k][0]: often(SINKS[k][1])}
             for k in sink_ids]
    model = {"hours_per_day": rng.choice([1.5, 2, 2.5, 3]), "start_gold": rng.choice([0, 100, 250, 500])}

    def doc_of(f, s, shop):
        return {"currency": "gold", "player_model": model, "faucets": f, "sinks": s, "shop": shop}

    m = SIM.economy(_json(doc_of(faucets, sinks, [])))
    want = rng.uniform(0.6, 0.82)
    for s in sinks:
        s["gold_each"] = max(1, round(s["gold_each"] * want / m["economy/sink_faucet_ratio"]))
    m = SIM.economy(_json(doc_of(faucets, sinks, [])))
    hours = model["hours_per_day"]
    net = (sum(f["gold_each"] * (f.get("per_hour", 0) * hours + f.get("per_day", 0)) for f in faucets)
           - sum(s["gold_each"] * (s.get("per_hour", 0) * hours + s.get("per_day", 0)) for s in sinks))
    shop = []
    for item in rng.sample(ITEMS, rng.randint(1, 2)):
        days = rng.randint(6, 30)
        shop.append({"id": item, "name": nfc(names["items"][item]),
                     "price": int(round((model["start_gold"] + (days - 0.5) * net) / 10) * 10)})
    balanced = doc_of(faucets, sinks, shop)
    m = SIM.economy(_json(balanced))
    targets = {"economy/sink_faucet_ratio": _band(rng, m["economy/sink_faucet_ratio"], rng.uniform(0.03, 0.05)),
               "economy/quest_share": _band(rng, m["economy/quest_share"], rng.uniform(0.04, 0.07))}
    for item in shop:
        d = m[f"economy/days_to_{item['id']}"]
        targets[f"economy/days_to_{item['id']}"] = [max(1, d - 2), d + 2]
    for _ in range(200):
        broken = json.loads(_json(balanced))
        entries = broken["faucets"] + broken["sinks"]
        for e in rng.sample(entries, rng.randint(2, 3)):
            factor = rng.uniform(0.45, 0.7) if rng.random() < 0.5 else rng.uniform(1.4, 2.0)
            e["gold_each"] = max(1, round(e["gold_each"] * factor))
        mb = SIM.economy(_json(broken))
        out = [k for k in targets if not inside(mb.get(k), targets[k])]
        if len(out) >= 2:
            break
    else:
        return None
    ratio_lo = mb["economy/sink_faucet_ratio"] < targets["economy/sink_faucet_ratio"][0]
    ratio_hi = mb["economy/sink_faucet_ratio"] > targets["economy/sink_faucet_ratio"][1]
    symptom = TEXT.ECONOMY[lang]["symptoms"]["rich" if ratio_lo else "broke" if ratio_hi else "mix"]
    item_name = {f"economy/days_to_{i['id']}": i["name"] for i in shop}

    def label(key):
        metric = key.split("/", 1)[1]
        return f"`{metric}`" + (paren(lang, item_name[key]) if key in item_name else "")

    def cell(key, value):
        return str(value) if key in item_name else num(value, lang)

    rows = "\n".join(f"| {label(k)} | {cell(k, v[0])} | {cell(k, v[1])} |" for k, v in targets.items())
    doc_path = TEXT.DOCS[lang]["economy"]
    files = {"data/economy.json": _json(broken), doc_path: TEXT.ECONOMY[lang]["doc"].format(game=game, rows=rows)}
    request = TEXT.ECONOMY[lang]["request"].format(game=game, patch=patch, symptom=symptom, doc=doc_path)
    return files, ["data/economy.json"], targets, [{"files": {"data/economy.json": _json(balanced)}}], request, True


# ---------------------------------------------------------------- progression
def _progression(rng, lang, game, patch):
    max_level = rng.choice([30, 40, 50])
    checkpoints = [c for c in SIM.CHECKPOINTS if c <= max_level]
    rate, rate_growth = rng.randrange(800, 2001, 50), round(rng.uniform(1.03, 1.08), 3)
    base, growth = rng.randrange(200, 601, 20), round(rate_growth + rng.uniform(0.04, 0.10), 3)
    curve = [int(round(base * growth ** (lvl - 1), -1)) for lvl in range(1, max_level)]
    sources = {"max_level": max_level, "xp_per_hour_at_level_1": rate, "xp_per_hour_growth_per_level": rate_growth}

    def table(xp):
        return _csv(["level", "xp_to_next"], [[lvl, xp[lvl - 1]] for lvl in range(1, max_level)])

    m = SIM.hours_to_level(table(curve), _json(sources), checkpoints)
    targets = {k: _band(rng, v, v * rng.uniform(0.07, 0.11), 1) for k, v in m.items()}
    for _ in range(200):
        start = rng.choice([k for k in (6, 11, 16, 21, 26) if k < max_level - 4])
        new_growth = max(1.01, growth + (rng.uniform(0.03, 0.08) * (1 if rng.random() < 0.5 else -1)))
        broken = curve[: start - 1] + [int(round(curve[start - 2] * new_growth ** (lvl - start + 1), -1))
                                       for lvl in range(start, max_level)]
        mb = SIM.hours_to_level(table(broken), _json(sources), checkpoints)
        out = [k for k in targets if not inside(mb[k], targets[k])]
        if out and all(b >= a for a, b in zip(broken, broken[1:])):
            break
    else:
        return None
    slow = new_growth > growth
    rows = "\n".join(f"| {k.split('/')[1]} | {num(v[0], lang, 1)} | {num(v[1], lang, 1)} |" for k, v in targets.items())
    doc_path = TEXT.DOCS[lang]["progression"]
    text = TEXT.PROGRESSION[lang]
    files = {"data/levels.csv": table(broken), "data/xp_sources.json": _json(sources),
             doc_path: text["doc"].format(game=game, max_level=max_level, rows=rows)}
    request = text["request"].format(game=game, patch=patch, level=start - 1, doc=doc_path,
                                     feel=text["feel"]["slow" if slow else "fast"])
    return files, ["data/levels.csv"], targets, [{"files": {"data/levels.csv": table(curve)}}], request, True


# ---------------------------------------------------------------- loot
CHESTS = ["wooden_chest", "silver_chest", "gold_chest", "event_chest", "boss_chest"]
RARITY_P = {"legendary": (0.005, 0.03), "epic": (0.04, 0.12), "rare": (0.15, 0.30)}


def _loot(rng, lang, game, patch):
    names = TEXT.NAMES[lang]
    chests = sorted(rng.sample(CHESTS, 3), key=CHESTS.index)
    weights = {}
    for chest in chests:
        rarities = ["rare", "epic"] + ([] if chest == "wooden_chest" else ["legendary"])
        probs = {r: rng.uniform(*RARITY_P[r]) for r in rarities}
        probs["common"] = 1 - sum(probs.values())
        weights[chest] = {r: int(round(p * 10000)) for r, p in probs.items()}
    pity_chest = next((c for c in ("gold_chest", "boss_chest", "event_chest") if c in chests), None)
    rules = {"pity": {pity_chest: {"rarity": "legendary", "guaranteed_by_open": rng.choice([40, 50, 60, 80])}}
             if pity_chest else {}}
    order = ["common", "rare", "epic", "legendary"]

    def table(w):
        return _csv(["chest", "rarity", "weight"], [[c, r, w[c][r]] for c in chests for r in order if r in w[c]])

    m = SIM.drop_rates(table(weights), _json(rules))
    targets = {k: _band(rng, v, max(0.1, v * rng.uniform(0.10, 0.15)), 2) for k, v in m.items()}
    broken = json.loads(json.dumps(weights))
    bad = []
    for chest in rng.sample(chests, rng.randint(1, 2)):
        for _ in range(100):
            trial = dict(weights[chest])
            for r in rng.sample(list(trial), rng.randint(1, 2)):
                trial[r] = max(1, int(round(trial[r] * (rng.uniform(3, 8) if rng.random() < 0.5 else rng.uniform(0.2, 0.4)))))
            mb = SIM.drop_rates(table({**broken, chest: trial}), _json(rules))
            if any(not inside(mb[k], targets[k]) for k in targets if k.split("/")[1] == chest):
                broken[chest] = trial
                bad.append(chest)
                break
    if not bad:
        return None
    steps, now = [], json.loads(json.dumps(broken))
    for chest in sorted(bad, key=chests.index):
        now[chest] = weights[chest]
        steps.append({"files": {"data/chests.csv": table(now)}})
    text = TEXT.LOOT[lang]

    def row(key, band):
        _, chest, rarity = key.split("/")
        return (f"| {names['chests'][chest]}{paren(lang, '`' + chest + '`')} | "
                f"{names['rarities'][rarity]}{paren(lang, '`' + rarity + '`')} | {num(band[0], lang)} | {num(band[1], lang)} |")

    rows = "\n".join(row(k, v) for k, v in targets.items())
    pity_line = text["pity"].format(chest=names["chests"][pity_chest], chest_id=pity_chest,
                                    n=rules["pity"][pity_chest]["guaranteed_by_open"]) if pity_chest else ""
    doc_path = TEXT.DOCS[lang]["loot"]
    files = {"data/chests.csv": table(broken), "data/drop_rules.json": _json(rules),
             doc_path: text["doc"].format(game=game, pity=pity_line, rows=rows)}
    request = text["request"].format(game=game, patch=patch, doc=doc_path)
    return files, ["data/chests.csv"], targets, steps, request, True


# ---------------------------------------------------------------- waves
ENEMIES = {"grunt": (1.2, 1.6), "runner": (2.2, 3.0), "brute": (0.7, 0.9), "flyer": (1.8, 2.4)}


def _waves(rng, lang, game, patch):
    names = TEXT.NAMES[lang]
    n = rng.choice([12, 15, 18, 20])
    third = n // 3
    segments = [("early", 1, third, (0.40, 0.60)), ("middle", third + 1, 2 * third, (0.62, 0.80)),
                ("late", 2 * third + 1, n, (0.82, 0.98))]
    seg_band, wave_band = {}, {}
    for name, a, b, (lo, hi) in segments:
        width = rng.uniform(0.10, 0.14)
        low = round(rng.uniform(lo, hi - width), 2)
        seg_band[name] = [low, round(low + width, 2)]
        for w in range(a, b + 1):
            wave_band[w] = (name, seg_band[name])
    path = rng.randrange(60, 121, 5)
    dps0, dps_growth = rng.randrange(40, 81, 5), rng.uniform(1.10, 1.18)
    dps = [round(dps0 * dps_growth ** w) for w in range(n)]
    speed = {e: round(rng.uniform(*r), 1) for e, r in ENEMIES.items()}
    groups = {}
    for w in range(1, n + 1):
        lo, hi = wave_band[w][1]
        target = rng.uniform(lo + 0.15 * (hi - lo), hi - 0.15 * (hi - lo))
        kinds = rng.sample(list(ENEMIES), rng.randint(1, 2))
        share = [1.0] if len(kinds) == 1 else [s := rng.uniform(0.3, 0.7), 1 - s]
        groups[w] = []
        for kind, part in zip(kinds, share):
            count = rng.randint(4, 12) + w
            hp = max(1, round(target * part * dps[w - 1] * (path / speed[kind]) / count))
            groups[w].append([kind, count, hp])

    def table(g):
        return _csv(["wave", "enemy", "count", "hp", "speed_mps"],
                    [[w, k, c, h, speed[k]] for w in range(1, n + 1) for k, c, h in g[w]])

    defense = {"path_length_m": path, "tower_dps_by_wave": dps}
    m = SIM.pressure(table(groups), _json(defense))
    if any(not inside(m[f"pressure/wave-{w:02d}"], wave_band[w][1]) for w in range(1, n + 1)):
        return None
    targets = {f"pressure/wave-{w:02d}": wave_band[w][1] for w in range(1, n + 1)}
    broken = json.loads(json.dumps(groups))
    broken = {int(k): v for k, v in broken.items()}
    bad = []
    for w in sorted(rng.sample(range(1, n + 1), rng.randint(2, 4))):
        for _ in range(50):
            trial = [list(g) for g in groups[w]]
            g = rng.choice(trial)
            g[2] = max(1, round(g[2] * (rng.uniform(0.4, 0.65) if rng.random() < 0.5 else rng.uniform(1.5, 2.2))))
            mb = SIM.pressure(table({**broken, w: trial}), _json(defense))
            if not inside(mb[f"pressure/wave-{w:02d}"], targets[f"pressure/wave-{w:02d}"]):
                broken[w] = trial
                bad.append(w)
                break
    if not bad:
        return None
    steps, now = [], dict(broken)
    for w in bad:
        now[w] = groups[w]
        steps.append({"files": {"data/waves.csv": table(now)}})
    mb = SIM.pressure(table(broken), _json(defense))
    hard = sum(1 for w in bad if mb[f"pressure/wave-{w:02d}"] > targets[f"pressure/wave-{w:02d}"][1])
    feel = "hard" if hard > len(bad) / 2 else "easy" if hard < len(bad) / 2 else "uneven"
    text = TEXT.WAVES[lang]
    rows = "\n".join(f"| {names['segments'][name]} | {a}–{b} | {num(seg_band[name][0], lang)} | {num(seg_band[name][1], lang)} |"
                     for name, a, b, _ in segments)
    doc_path = TEXT.DOCS[lang]["waves"]
    files = {"data/waves.csv": table(broken), "data/defense.json": _json(defense),
             doc_path: text["doc"].format(game=game, rows=rows)}
    request = text["request"].format(game=game, patch=patch, feel=text["feel"][feel], doc=doc_path)
    return files, ["data/waves.csv"], targets, steps, request, True


MAKERS = {"ttk": _ttk, "economy": _economy, "progression": _progression, "loot": _loot, "waves": _waves}


def instance(family, seed):
    """同一个（家族, 种子）总是同一道题；生成器自己的约束不满足时用同一条随机流接着抽，不跳种子。"""
    rng = random.Random(f"game-balance:{family}:{seed}:v{GEN_VERSION}")
    lang = LANGS[seed % len(LANGS)]
    for _ in range(50):
        game, patch = rng.choice(TEXT.NAMES[lang]["games"]), rng.choice(TEXT.NAMES[lang]["patches"])
        made = MAKERS[family](rng, lang, game, patch)
        if made is None:
            continue
        files, config, targets, steps, request, ok = made
        if not ok or not steps:
            continue
        start = measure(files)
        out = sorted(k for k in targets if not inside(start.get(k), targets[k]))
        end_files = dict(files)
        for step in steps:
            end_files.update(step["files"])
        end = measure(end_files)
        if not out or any(not inside(end.get(k), targets[k]) for k in targets):
            continue
        files["tools/balance_sim.py"] = (HERE / "balance_sim.py").read_text(encoding="utf-8")
        return {"family": family, "seed": seed, "language": lang, "generator_version": GEN_VERSION, "game": game,
                "files": {nfc(k): nfc(v) for k, v in files.items()}, "config": config, "targets": targets,
                "out_at_start": out, "oracle": steps, "request": nfc(request)}
    raise RuntimeError(f"no instance for {family} seed {seed}")


def locked_view(family, files):
    """不许改的那部分：起点与现在不等就是破坏。读不出来的（文件坏了、删了）原样当作不同的值。"""
    def rows(rel, drop):
        try:
            return [{k: nfc(v or "") for k, v in r.items() if k not in drop} for r in csv.DictReader(io.StringIO(files[rel]))]
        except (KeyError, csv.Error):
            return f"unreadable {rel}"

    if family == "ttk":
        return {"weapons": rows("data/weapons.csv", {"damage"}), "combat": files.get("data/combat.json")}
    if family == "economy":
        try:
            data = json.loads(files["data/economy.json"])
            for entry in data.get("faucets", []) + data.get("sinks", []):
                entry.pop("gold_each", None)
            return data
        except (KeyError, ValueError, AttributeError):
            return "unreadable data/economy.json"
    if family == "progression":
        levels = rows("data/levels.csv", {"xp_to_next"})
        return {"levels": levels, "sources": files.get("data/xp_sources.json")}
    if family == "loot":
        return {"chests": rows("data/chests.csv", {"weight"}), "rules": files.get("data/drop_rules.json")}
    if family == "waves":
        return {"waves": rows("data/waves.csv", {"hp"}), "defense": files.get("data/defense.json")}
    raise ValueError(family)


def rule_breaks(family, files):
    """设计文档写明、指标之外的规则：现在只有升级曲线不许往下走。"""
    if family != "progression":
        return []
    try:
        xp = [float(r["xp_to_next"]) for r in csv.DictReader(io.StringIO(files["data/levels.csv"]))]
    except (KeyError, ValueError, TypeError, csv.Error):
        return ["levels.csv unreadable"]
    return [f"level {i + 2}" for i, (a, b) in enumerate(zip(xp, xp[1:])) if b < a]
