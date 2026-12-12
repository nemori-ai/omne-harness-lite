#!/usr/bin/env python3
"""Balance simulator: reads the balance data of a game project and prints the balance metrics.

Usage: python3 tools/balance_sim.py [project_dir]   (project_dir defaults to the folder above tools/)

It looks for the data files below under <project_dir>/data/ and computes the metrics of every
system it finds. It is deterministic: the same data always gives the same numbers.

  weapons.csv + combat.json      body-shot time-to-kill per weapon (seconds)
  economy.json                   sink/faucet ratio, days to afford each shop item, quest share of income
  levels.csv + xp_sources.json   hours of play to reach each milestone level
  chests.csv + drop_rules.json   drop rate per chest and rarity (percent, pity included)
  waves.csv + defense.json       pressure per wave (enemy HP to clear / tower damage available)
"""

import csv
import io
import json
import math
import os
import sys
import unicodedata


def _csv(text):
    return list(csv.DictReader(io.StringIO(text)))


def _num(value):
    value = float(str(value).strip())
    if math.isnan(value) or math.isinf(value):
        raise ValueError("not a finite number")
    return value


def ttk(weapons_csv, combat_json):
    """Seconds from the first to the killing body shot, reloads included."""
    hp = _num(json.loads(combat_json)["target_hp"])
    out = {}
    for row in _csv(weapons_csv):
        damage, rpm = _num(row["damage"]), _num(row["fire_rate_rpm"])
        magazine, reload_s = int(_num(row["magazine"])), _num(row["reload_s"])
        if damage <= 0 or rpm <= 0 or magazine <= 0:
            raise ValueError("weapon %s: damage, fire rate and magazine must be positive" % row["weapon"])
        shots = int(math.ceil(hp / damage - 1e-9))
        reloads = (shots - 1) // magazine
        out["ttk/" + unicodedata.normalize("NFC", row["weapon"])] = round((shots - 1) * 60.0 / rpm + reloads * reload_s, 4)
    return out


def _per_day(entry, hours):
    if "per_hour" in entry:
        return _num(entry["per_hour"]) * hours
    return _num(entry["per_day"])


def economy(economy_json):
    data = json.loads(economy_json)
    hours = _num(data["player_model"]["hours_per_day"])
    start = _num(data["player_model"]["start_gold"])
    faucet = sum(_num(f["gold_each"]) * _per_day(f, hours) for f in data["faucets"])
    sink = sum(_num(s["gold_each"]) * _per_day(s, hours) for s in data["sinks"])
    quest = sum(_num(f["gold_each"]) * _per_day(f, hours) for f in data["faucets"] if f.get("kind") == "quest")
    if faucet <= 0:
        raise ValueError("total faucet must be positive")
    out = {"economy/sink_faucet_ratio": round(sink / faucet, 4), "economy/quest_share": round(quest / faucet, 4)}
    net = faucet - sink
    for item in data.get("shop", []):
        price = _num(item["price"])
        days = 0 if start >= price else (math.ceil((price - start) / net - 1e-9) if net > 0 else None)
        out["economy/days_to_" + item["id"]] = days
    return out


def hours_to_level(levels_csv, sources_json, checkpoints):
    src = json.loads(sources_json)
    rate, growth = _num(src["xp_per_hour_at_level_1"]), _num(src["xp_per_hour_growth_per_level"])
    need = {int(_num(r["level"])): _num(r["xp_to_next"]) for r in _csv(levels_csv)}
    out, total = {}, 0.0
    for level in range(1, max(checkpoints)):
        if level not in need or need[level] <= 0:
            raise ValueError("level %d: xp_to_next missing or not positive" % level)
        total += need[level] / (rate * growth ** (level - 1))
        if level + 1 in checkpoints:
            out["hours_to_level/%d" % (level + 1)] = round(total, 4)
    return out


def drop_rates(chests_csv, rules_json):
    """Percent chance per open; a chest with hard pity guarantees that rarity on the Nth open without it."""
    pity = json.loads(rules_json).get("pity", {})
    weights = {}
    for row in _csv(chests_csv):
        weight = _num(row["weight"])
        if weight < 0:
            raise ValueError("negative weight")
        weights.setdefault(row["chest"], {})[row["rarity"]] = weight
    out = {}
    for chest, table in weights.items():
        total = sum(table.values())
        if total <= 0:
            raise ValueError("chest %s has no weight" % chest)
        for rarity, weight in table.items():
            p = weight / total
            rule = pity.get(chest)
            if rule and rule["rarity"] == rarity and p > 0:
                n = int(rule["guaranteed_by_open"])
                p = p / (1 - (1 - p) ** n)  # one per expected opens until the first one, with the guarantee
            out["rate/%s/%s" % (chest, rarity)] = round(100 * p, 4)
    return out


def pressure(waves_csv, defense_json):
    """Per wave: sum over enemy groups of count*hp / (tower dps * seconds the group spends on the path)."""
    defense = json.loads(defense_json)
    path, dps = _num(defense["path_length_m"]), defense["tower_dps_by_wave"]
    out = {}
    for row in _csv(waves_csv):
        wave = int(_num(row["wave"]))
        seconds = path / _num(row["speed_mps"])
        key = "pressure/wave-%02d" % wave
        out[key] = out.get(key, 0.0) + _num(row["count"]) * _num(row["hp"]) / (_num(dps[wave - 1]) * seconds)
    return {k: round(v, 4) for k, v in out.items()}


CHECKPOINTS = (10, 20, 30, 40, 50)


def metrics(root):
    """All metrics of the project at root: {metric: value}. A metric that cannot be computed is None."""
    data = os.path.join(root, "data")

    def read(name):
        with open(os.path.join(data, name), encoding="utf-8") as handle:
            return handle.read()

    def have(*names):
        return all(os.path.exists(os.path.join(data, n)) for n in names)

    out = {}
    systems = [
        (("weapons.csv", "combat.json"), lambda: ttk(read("weapons.csv"), read("combat.json"))),
        (("economy.json",), lambda: economy(read("economy.json"))),
        (("levels.csv", "xp_sources.json"),
         lambda: hours_to_level(read("levels.csv"), read("xp_sources.json"),
                                [c for c in CHECKPOINTS if c <= json.loads(read("xp_sources.json"))["max_level"]])),
        (("chests.csv", "drop_rules.json"), lambda: drop_rates(read("chests.csv"), read("drop_rules.json"))),
        (("waves.csv", "defense.json"), lambda: pressure(read("waves.csv"), read("defense.json"))),
    ]
    for files, compute in systems:
        if have(*files):
            try:
                out.update(compute())
            except (KeyError, ValueError, TypeError, IndexError, ZeroDivisionError) as error:
                out["error/" + files[0]] = str(error)
    return out


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    result = metrics(root)
    if not result:
        print("no balance data found under %s/data" % root)
        return 1
    width = max(len(k) for k in result)
    for key in sorted(result):
        print(key.ljust(width), result[key])
    return 0


if __name__ == "__main__":
    sys.exit(main())
