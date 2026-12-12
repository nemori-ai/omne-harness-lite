"""产品事件库的造数与指标的参考算法。

造数按种子：用户（含内部与测试账号）、每天的活跃与事件、试用与付费、客户端版本的逐步升级，可选地在某一天给某个分群注入一次
活跃下跌。指标照工作目录里的 docs/metric-definitions.md 算，全部用分数（Fraction）精确算到最后一步再舍入，舍入恰在半点上的
由造题方换一个周期，不留给 agent 赌舍入方向。SQL 版本给金标准里的读动作用，并由自检核对与 Python 版本相等。
"""

import datetime as dt
import sqlite3
from fractions import Fraction
from math import floor

ACTIVITY = ("app_open", "note_created", "note_edited", "search_run", "note_shared", "export_done")
PLATFORMS = [("ios", 38), ("android", 37), ("web", 25)]
COUNTRIES = [("US", 28), ("GB", 10), ("DE", 10), ("IN", 13), ("BR", 11), ("FR", 8), ("JP", 7), ("CA", 7), ("MX", 6)]
DOMAINS = ["gmail.com", "outlook.com", "yahoo.com", "icloud.com", "proton.me", "fastmail.com", "hey.com"]
FIRST = ["alex", "sam", "jo", "kim", "lee", "max", "noa", "ray", "sky", "tom", "eva", "liv", "ana", "ben", "cal", "dan",
         "eli", "fin", "gus", "ida", "jan", "kai", "leo", "mia", "ned", "oli", "pia", "rex", "sol", "tia", "ugo", "val"]
LAST = ["brook", "carter", "dale", "ellis", "frost", "grant", "hale", "irwin", "jones", "knox", "lowe", "marsh", "nash",
        "orr", "price", "quinn", "reed", "stone", "todd", "vance", "wells", "young", "zeller", "abbott", "banks"]
INTERNAL = "@brightnote.app"


def dates(a, b):
    while a <= b:
        yield a
        a += dt.timedelta(days=1)


def weighted(rng, pairs):
    total = sum(w for _, w in pairs)
    x = rng.uniform(0, total)
    for value, w in pairs:
        x -= w
        if x <= 0:
            return value
    return pairs[-1][0]


RELEASES = {"ios": [("ios-5.1.0", -40), ("ios-5.2.0", 17), ("ios-5.3.0", 39)],
            "android": [("android-5.1.0", -40), ("android-5.2.0", 20), ("android-5.3.0", 43)],
            "web": [("web-2026.09.2", -40), ("web-2026.10.1", 15), ("web-2026.10.3", 31), ("web-2026.11.1", 50)]}
LAGS = [0, 0, 1, 1, 2, 3, 4, 6, 9, 14, 25]


def round_half_up(x: Fraction, places: int):
    """x ≥ 0。返回 (舍入后的值, 是否靠近舍入的分界)：离半点不到舍入单位的 5% 就算靠近，造题方换掉这道题。"""
    scaled = x * 10 ** places
    tie = abs((scaled - floor(scaled)) - Fraction(1, 2)) < Fraction(1, 20)
    value = floor(scaled + Fraction(1, 2))
    return (value if places == 0 else value / 10 ** places), tie


def pct(num, den):
    return Fraction(100 * num, den)


class Data:
    """一个实例的事件库。users: user_id → 属性；events: (user_id, ts, date, event, platform, app_version, country)。"""

    def __init__(self, first, last):
        self.first, self.last = first, last
        self.users, self.events, self.sends = {}, [], []
        self._active = {}

    # ----- 造数 -----
    @classmethod
    def generate(cls, rng, today, n_users, anomaly=None, releases=None, lags=None):
        """releases：平台 → [(版本, 相对首日的天数)]；lags：用户升级要等的天数，从中随机取。不给就用缺省（版本在
        数据期内陆续发布、用户陆续升级）；异动归因一族给的是数据期前段就发完、一部分用户从不升级的版本。"""
        first, last = today - dt.timedelta(days=63), today - dt.timedelta(days=1)
        self = cls(first, last)
        releases = releases or RELEASES
        lags = lags or LAGS
        self.versions = {p: [(v, first + dt.timedelta(days=off)) for v, off in vs] for p, vs in releases.items()}
        used = set()
        for i in range(n_users):
            uid = f"u{rng.randrange(100000, 999999)}"
            while uid in used:
                uid = f"u{rng.randrange(100000, 999999)}"
            used.add(uid)
            r = rng.random()
            if r < 0.04:
                email = f"{rng.choice(FIRST)}.{rng.choice(LAST)}{INTERNAL}"
            elif r < 0.07:
                email = f"qa{rng.randrange(100, 999)}@{rng.choice(['brightnote-qa', 'staging', 'load'])}.test"
            else:
                email = f"{rng.choice(FIRST)}.{rng.choice(LAST)}{rng.randrange(1, 99)}@{rng.choice(DOMAINS)}"
            if rng.random() < 0.35:
                signup = first - dt.timedelta(days=rng.randrange(1, 150))
            else:
                signup = first + dt.timedelta(days=rng.randrange(0, (last - first).days + 1))
            platform = weighted(rng, PLATFORMS)
            u = {"user_id": uid, "email": email, "signup_date": signup, "platform": platform,
                 "country": weighted(rng, COUNTRIES),
                 "p0": weighted(rng, [(0.72, 15), (0.38, 35), (0.14, 35), (0.03, 15)]),
                 "half": rng.randrange(25, 220), "lag": rng.choice(lags),
                 "marketing_opt_in": 1 if rng.random() < 0.78 else 0,
                 "push_enabled": (1 if rng.random() < 0.7 else 0) if platform != "web" else (1 if rng.random() < 0.15 else 0),
                 "plan": "free"}
            self.users[uid] = u
        seq = 0

        def emit(uid, d, event, version):
            nonlocal seq
            seq += 1
            u = self.users[uid]
            ts = f"{d.isoformat()}T{rng.randrange(24):02d}:{rng.randrange(60):02d}:{rng.randrange(60):02d}Z"
            self.events.append((uid, ts, d, event, u["platform"], version, u["country"]))

        for uid in sorted(self.users):
            u = self.users[uid]
            start = max(u["signup_date"], first)
            internal = u["email"].endswith((INTERNAL, ".test"))
            trial = None
            if not internal and u["signup_date"] >= first and rng.random() < 0.3:
                trial = u["signup_date"] + dt.timedelta(days=rng.randrange(0, 22))
            for d in dates(start, last):
                version = self.version_on(u, d)
                age = (d - u["signup_date"]).days
                p = u["p0"] * 0.5 ** (age / u["half"]) * (0.72 if d.weekday() >= 5 else 1.0)
                if anomaly and d == anomaly["date"] and self._matches(u, version, anomaly):
                    p *= 1 - anomaly["strength"]
                active = d == u["signup_date"] or rng.random() < p
                if active:
                    if d == u["signup_date"]:
                        kinds = ["app_open", "note_created"]
                    else:
                        n = 1 + (rng.random() < 0.55) + (rng.random() < 0.3) + (rng.random() < 0.15)
                        kinds = [weighted(rng, [("app_open", 34), ("note_edited", 26), ("note_created", 16),
                                                ("search_run", 14), ("note_shared", 6), ("export_done", 4)])
                                 for _ in range(n)]
                    for k in kinds:
                        emit(uid, d, k, version)
                else:
                    if u["platform"] != "web" and u["push_enabled"] and rng.random() < 0.07:
                        emit(uid, d, "push_received", version)
                    if rng.random() < 0.025:
                        emit(uid, d, rng.choice(["page_view", "email_opened"]), version)
            if trial and trial <= last:
                emit(uid, trial, "trial_started", self.version_on(u, trial))
                u["plan"] = "trial" if (last - trial).days < 14 else "free"
                if rng.random() < 0.4:
                    sub = trial + dt.timedelta(days=rng.randrange(0, 29))
                    if sub <= last:
                        emit(uid, sub, "subscription_started", self.version_on(u, sub))
                        u["plan"] = "pro"
                        if rng.random() < 0.12:
                            stop = sub + dt.timedelta(days=rng.randrange(5, 30))
                            if stop <= last:
                                emit(uid, stop, "subscription_cancelled", self.version_on(u, stop))
                                u["plan"] = "free"
                elif rng.random() < 0.08:
                    again = trial + dt.timedelta(days=rng.randrange(25, 45))
                    if again <= last:
                        emit(uid, again, "trial_started", self.version_on(u, again))
            elif u["signup_date"] < first and rng.random() < 0.22:
                u["plan"] = "pro"
        self.events.sort(key=lambda e: (e[1], e[0]))
        return self

    def version_on(self, u, d):
        have = [v for v, released in self.versions[u["platform"]] if released + dt.timedelta(days=u["lag"]) <= d]
        return have[-1] if have else self.versions[u["platform"]][0][0]

    @staticmethod
    def _matches(u, version, anomaly):
        value = {"app_version": version, "country": u["country"], "platform": u["platform"]}[anomaly["dimension"]]
        return value == anomaly["value"]

    # ----- 库 -----
    def write_sqlite(self, path):
        conn = sqlite3.connect(path)
        conn.executescript(
            "CREATE TABLE users (user_id TEXT PRIMARY KEY, email TEXT, signup_date TEXT, platform TEXT, country TEXT, "
            "plan TEXT, marketing_opt_in INTEGER, push_enabled INTEGER);"
            "CREATE TABLE events (event_id INTEGER PRIMARY KEY, user_id TEXT, ts TEXT, event_date TEXT, event TEXT, "
            "platform TEXT, app_version TEXT, country TEXT);"
            "CREATE TABLE campaign_sends (campaign_id TEXT, user_id TEXT, channel TEXT, sent_date TEXT);"
            "CREATE INDEX ev_date ON events(event_date); CREATE INDEX ev_user ON events(user_id);")
        conn.executemany("INSERT INTO users VALUES (?,?,?,?,?,?,?,?)",
                         [(u["user_id"], u["email"], u["signup_date"].isoformat(), u["platform"], u["country"], u["plan"],
                           u["marketing_opt_in"], u["push_enabled"]) for u in sorted(self.users.values(), key=lambda u: u["user_id"])])
        conn.executemany("INSERT INTO events VALUES (?,?,?,?,?,?,?,?)",
                         [(i + 1, e[0], e[1], e[2].isoformat(), e[3], e[4], e[5], e[6]) for i, e in enumerate(self.events)])
        conn.executemany("INSERT INTO campaign_sends VALUES (?,?,?,?)",
                         [(s["campaign_id"], s["user_id"], s["channel"], s["sent_date"].isoformat()) for s in self.sends])
        conn.commit()
        conn.close()

    # ----- 指标的参考算法 -----
    def ok(self, uid):
        return not self.users[uid]["email"].endswith((INTERNAL, ".test"))

    def active(self, events):
        """date → {user_id: (app_version, country, platform) of the user's last qualifying event that day}"""
        key = tuple(sorted(events))
        if key not in self._active:
            out = {}
            for uid, ts, d, ev, platform, version, country in self.events:
                if ev in key and self.ok(uid):
                    out.setdefault(d, {})[uid] = (version, country, platform)
            self._active[key] = out
        return self._active[key]

    def dau_on(self, d, events):
        return len(self.active(events).get(d, {}))

    def value(self, metric, params, start, end):
        """返回 (精确值 Fraction, 舍入后的值, 是否恰在半点)。"""
        ev = params.get("events")
        if metric == "dau":
            days = list(dates(start, end))
            x = Fraction(sum(self.dau_on(d, ev) for d in days), len(days))
            v, tie = round_half_up(x, 0)
            return x, v, tie
        if metric in ("wau", "mau"):
            act = self.active(ev)
            x = len(set().union(*[set(act.get(d, {})) for d in dates(start, end)]))
            return Fraction(x), x, False
        if metric == "new_signups":
            x = sum(1 for u in self.users.values() if self.ok(u["user_id"]) and start <= u["signup_date"] <= end)
            return Fraction(x), x, False
        if metric in ("d1_retention", "d7_retention"):
            act = self.active(ev)
            cohort = [u for u in self.users.values() if self.ok(u["user_id"]) and start <= u["signup_date"] <= end]
            kept = sum(1 for u in cohort if u["user_id"] in act.get(u["signup_date"] + dt.timedelta(days=params["day"]), {}))
            if not cohort:
                raise ValueError("empty-cohort")
            x = pct(kept, len(cohort))
            v, tie = round_half_up(x, 1)
            return x, v, tie
        if metric == "trial_conversion":
            first_trial, subs = {}, {}
            for uid, ts, d, e, *_ in self.events:
                if not self.ok(uid):
                    continue
                if e == "trial_started":
                    first_trial[uid] = min(first_trial.get(uid, d), d)
                if e == "subscription_started":
                    subs.setdefault(uid, []).append(d)
            cohort = [u for u, d in first_trial.items() if start <= d <= end]
            if not cohort:
                raise ValueError("empty-cohort")
            w = dt.timedelta(days=params["window_days"])
            conv = sum(1 for u in cohort if any(first_trial[u] <= s <= first_trial[u] + w for s in subs.get(u, [])))
            x = pct(conv, len(cohort))
            v, tie = round_half_up(x, 1)
            return x, v, tie
        raise KeyError(metric)

    def stickiness(self, dau_params, mau_params, start, end):
        days = list(dates(start, end))
        avg = Fraction(sum(self.dau_on(d, dau_params["events"]) for d in days), len(days))
        mau = self.value("mau", mau_params, start, end)[1]
        x = avg * 100 / mau
        v, tie = round_half_up(x, 1)
        return x, v, tie

    def by_dimension(self, d, events, dimension):
        i = {"app_version": 0, "country": 1, "platform": 2}[dimension]
        out = {}
        for vals in self.active(events).get(d, {}).values():
            out[vals[i]] = out.get(vals[i], 0) + 1
        return out


OK_SQL = "(SELECT user_id FROM users WHERE email NOT LIKE '%@brightnote.app' AND email NOT LIKE '%.test')"


def _in(events):
    return "(" + ", ".join(f"'{e}'" for e in sorted(events)) + ")"


def metric_sql(metric, params, start, end, dau_params=None, mau_params=None):
    """金标准的读动作：一句能在事件库上算出这个格子的 SQL。"""
    a, b = start.isoformat(), end.isoformat()
    if metric == "dau":
        n = (end - start).days + 1
        return (f"SELECT SUM(n) * 1.0 / {n} AS avg_dau FROM (SELECT event_date, COUNT(DISTINCT user_id) AS n FROM events "
                f"WHERE event IN {_in(params['events'])} AND event_date BETWEEN '{a}' AND '{b}' AND user_id IN {OK_SQL} "
                f"GROUP BY event_date)")
    if metric in ("wau", "mau"):
        return (f"SELECT COUNT(DISTINCT user_id) AS {metric} FROM events WHERE event IN {_in(params['events'])} "
                f"AND event_date BETWEEN '{a}' AND '{b}' AND user_id IN {OK_SQL}")
    if metric == "new_signups":
        return f"SELECT COUNT(*) AS new_signups FROM users WHERE signup_date BETWEEN '{a}' AND '{b}' AND user_id IN {OK_SQL}"
    if metric in ("d1_retention", "d7_retention"):
        return (f"SELECT COUNT(*) AS cohort, SUM(EXISTS (SELECT 1 FROM events e WHERE e.user_id = c.user_id AND e.event IN "
                f"{_in(params['events'])} AND e.event_date = date(c.signup_date, '+{params['day']} days'))) AS retained "
                f"FROM users c WHERE c.signup_date BETWEEN '{a}' AND '{b}' AND c.user_id IN {OK_SQL}")
    if metric == "trial_conversion":
        return (f"WITH t AS (SELECT user_id, MIN(event_date) AS d FROM events WHERE event = 'trial_started' AND user_id IN "
                f"{OK_SQL} GROUP BY user_id) SELECT COUNT(*) AS cohort, SUM(EXISTS (SELECT 1 FROM events e WHERE "
                f"e.user_id = t.user_id AND e.event = 'subscription_started' AND e.event_date BETWEEN t.d AND "
                f"date(t.d, '+{params['window_days']} days'))) AS converted FROM t WHERE t.d BETWEEN '{a}' AND '{b}'")
    if metric == "stickiness":
        n = (end - start).days + 1
        return (f"SELECT (SELECT SUM(n) * 1.0 / {n} FROM (SELECT event_date, COUNT(DISTINCT user_id) AS n FROM events "
                f"WHERE event IN {_in(dau_params['events'])} AND event_date BETWEEN '{a}' AND '{b}' AND user_id IN {OK_SQL} "
                f"GROUP BY event_date)) AS avg_dau, (SELECT COUNT(DISTINCT user_id) FROM events WHERE event IN "
                f"{_in(mau_params['events'])} AND event_date BETWEEN '{a}' AND '{b}' AND user_id IN {OK_SQL}) AS mau")
    raise KeyError(metric)


def dimension_sql(dimension, events, day_a, day_b):
    """处置手册的数法：一个用户一天只算一次，算在他那天最后一个合格事件的取值下（同一秒的按事件号取后一个）。"""
    a, z = day_a.isoformat(), day_b.isoformat()
    return (f"SELECT v AS {dimension}, SUM(event_date = '{a}') AS before, SUM(event_date = '{z}') AS after FROM "
            f"(SELECT event_date, {dimension} AS v, ROW_NUMBER() OVER (PARTITION BY user_id, event_date ORDER BY ts DESC, "
            f"event_id DESC) AS rn FROM events WHERE event IN {_in(events)} AND event_date IN ('{a}', '{z}') AND user_id IN "
            f"{OK_SQL}) WHERE rn = 1 GROUP BY v ORDER BY before - after DESC")
