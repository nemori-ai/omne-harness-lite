"""按种子造产品与运营世界的题：十一个家族，各对应 G 里产品与运营的一种付费题型，真值都由代码照工作目录的规程算出。

一条题 = generate(params)：初始库、事件库、工作目录文件、用户的第一句话、金标准动作（oracle）与真值。params 里只有家族、
种子、语言与生成器版本；同一组 params 永远造出同一个世界（随机数用字符串种子，集合一律排序后再用）。没有外部材料：公司、
人、工单与事件全是造的（S-source-plan 第 11 节：排期、反馈与活动运营没有可执行的公开来源）。

语言：人看得见、打得出的文字全在 l10n/<语言>.py 里（规程、工单、反馈、名字、活动、用户的话）。造题按内部键（英文）挑选，
再从语言包取文字，所以同一个种子在不同语言下造出同一个结构的世界；语言包的表长与英文包相同，随机数的消耗也就相同。
"""

import copy
import datetime as dt
import importlib.util
import json
import random
import re
import sys
import tempfile
from decimal import ROUND_HALF_UP, Decimal
from math import erfc, floor, sqrt
from pathlib import Path

GEN_VERSION = "product-ops-gen/4"
LANGS = ["en", "zh", "fr", "ru", "ar", "ja", "ko"]
HERE = Path(__file__).resolve().parent


def _load(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


S = _load("otu_po_system", "system.py")
D = _load("otu_po_data", "data.py")
H = _load("otu_po_handbook", "handbook.py")
EN = _load("otu_po_l10n_en", "l10n/en.py")
_SHAPE = {"FIRST": 50, "LAST": 30, "GUARDRAILS": 3, "REASONS": 5, "REQ_TILE_WEEK": 2, "REQ_REDEFINE": 8,
          "REQ_EXPERIMENT": 2, "REQ_ANOMALY": 2, "REQ_FEEDBACK": 3, "REQ_BUGS": 3, "REQ_SPRINT": 2, "REQ_SLIP": 2,
          "REQ_NOTES_PUBLISH": 2, "REQ_NOTES_DRAFT": 2, "REQ_MOVE": 2, "REQ_CAMPAIGN": 2}
_KEYED = ("TEAMS", "CHANNELS", "QUEUES", "DASHBOARDS", "TILES", "METRICS", "BANK", "PHASES", "FEEDBACK", "OTHER_FEEDBACK",
          "EXPERIMENTS", "OUTCOME_METRICS", "CAMPAIGN_NAMES", "RELEASE_CAMPAIGNS", "BRIEFS", "COUNTRIES", "REQ_TOLD", "DOCS")


def pack(lang):
    """一种语言的语言包。结构（键、表长）与英文包对不上就报错：表长一变，随机数的消耗就变，同一个种子造出的世界也就变了。"""
    L = _load(f"otu_po_l10n_{lang}", f"l10n/{lang}.py")
    for name, n in _SHAPE.items():
        if len(getattr(L, name)) != n:
            raise ValueError(f"l10n/{lang}.py: {name} has {len(getattr(L, name))} entries, not {n}")
    for name in _KEYED:
        mine, ref = getattr(L, name), getattr(EN, name)
        if set(mine) != set(ref):
            raise ValueError(f"l10n/{lang}.py: {name} keys differ from en: {sorted(set(mine) ^ set(ref))[:5]}")
        for k in ref:
            if isinstance(ref[k], list) and len(mine[k]) != len(ref[k]):
                raise ValueError(f"l10n/{lang}.py: {name}[{k!r}] has {len(mine[k])} entries, not {len(ref[k])}")
    return L

TODAY = dt.date(2026, 11, 16)
EV0 = ["app_open", "note_created", "note_edited", "note_shared", "search_run"]
TEAM_AREAS = {t: [a for a, owner in S.AREAS.items() if owner == t] for t in S.TEAMS}

# area|type|内部键（英文标题）；标题与发版说明的文字在语言包的 BANK 里
BANK_TEXT = """
editor|story|Tables in notes
editor|story|Highlighter colours
editor|story|Slash command menu
editor|improvement|Faster loading of long notes
editor|improvement|Smarter paste from web pages
editor|improvement|Word count in the status bar
editor|bug|Undo removes more than the last change
editor|bug|Pasting from Word loses bullet indentation
editor|bug|Cursor jumps to start after inserting an image
editor|task|Upgrade the editor framework to v4
editor|chore|Remove legacy formatting toolbar code
web-app|story|Keyboard shortcut cheat sheet
web-app|story|Drag notes between notebooks
web-app|improvement|Remember sidebar width
web-app|improvement|Faster first load on slow connections
web-app|bug|Blank page in Firefox
web-app|bug|Dark mode text unreadable in tables
web-app|bug|Print view cuts off the last page
web-app|chore|Move the web build to the new CI runners
web-app|task|Add error tracking to the settings page
ios-app|story|Lock screen widget
ios-app|story|Apple Watch checklist app
ios-app|improvement|Haptic feedback on checklist items
ios-app|improvement|Faster launch on older iPhones
ios-app|bug|Keyboard covers the last line while typing
ios-app|bug|Home screen widget shows deleted notes
ios-app|bug|Share sheet freezes with large images
ios-app|chore|Drop iOS 16 support code
ios-app|task|Update App Store screenshots
android-app|story|Home screen widget for Android
android-app|story|Quick note tile in quick settings
android-app|improvement|Material You colours
android-app|improvement|Smaller app download
android-app|bug|Crash when opening a note with a PDF attachment
android-app|bug|Dark mode resets to light after restart
android-app|bug|Back button closes the note without saving
android-app|chore|Migrate to the new Android build plugin
android-app|task|Raise the target SDK to 35
sync|story|Choose which notebooks sync to your phone
sync|improvement|Faster sync for large notebooks
sync|improvement|Sync status indicator
sync|bug|Offline edits lost after reconnecting
sync|bug|Notes duplicated after syncing two devices
sync|bug|Sync stalls on notes with large attachments
sync|task|Sync protocol v3 migration
sync|task|Sharded storage for attachments
sync|chore|Clean up old sync tombstones
search|story|Search inside attached PDFs
search|story|Saved searches
search|improvement|Search results show matching text
search|improvement|Typo-tolerant search
search|bug|Search misses words with accents
search|bug|Search ignores notes in shared notebooks
search|task|Reindex search after the tokenizer change
search|chore|Remove old search API endpoints
export|story|Export a notebook to Word
export|story|Scheduled backups to cloud storage
export|improvement|Export keeps note links
export|improvement|Faster PDF export
export|bug|PDF export cuts off wide images
export|bug|Markdown export drops checkbox state
export|chore|Retire the legacy export service
infrastructure|improvement|Lower latency in South America
infrastructure|improvement|Faster attachment downloads in Asia
infrastructure|bug|Image uploads time out in India
infrastructure|task|Move attachments to the new storage cluster
infrastructure|task|Rate limiting for the public API
infrastructure|task|Add a second region for disaster recovery
infrastructure|chore|Rotate TLS certificates automatically
sharing|story|Share with edit rights without an account
sharing|story|Comments on shared notes
sharing|improvement|Expiring share links
sharing|improvement|Invite by e-mail from the share menu
sharing|bug|Shared link shows note not found
sharing|bug|Collaborator avatars missing in shared notebooks
sharing|chore|Remove the old share link format
onboarding|story|Import notes from Evernote during setup
onboarding|story|Starter templates on first launch
onboarding|improvement|Shorter sign-up form
onboarding|improvement|Personalised welcome e-mail
onboarding|bug|Welcome tour stuck on step 3
onboarding|task|Experiment framework for onboarding screens
onboarding|chore|Remove the old tutorial videos
notifications|story|Daily reminder digest e-mail
notifications|improvement|Snooze reminders from the notification
notifications|improvement|Quiet hours for notifications
notifications|bug|Reminders arrive an hour late
notifications|bug|Duplicate push notifications for shared edits
notifications|chore|Migrate push sending to the new provider
billing|story|Annual plan with two months free
billing|story|Team billing for up to 10 seats
billing|improvement|Update the payment card in the app
billing|improvement|Invoices with company name and VAT number
billing|bug|Receipt shows the wrong currency symbol
billing|bug|Plan change not applied until next login
billing|chore|Archive old payment provider webhooks
billing|task|Tax rate update for 2027
"""
BANK = []
for _line in BANK_TEXT.strip().splitlines():
    _area, _type, _title = _line.split("|")
    BANK.append({"area": _area, "type": _type, "title": _title, "team": S.AREAS[_area]})
BY_TITLE = {b["title"]: b for b in BANK}

CODENAME_OF_AREA = {"editor": "Falcon", "sync": "Bluejay", "search": "Kestrel", "sharing": "Osprey",
                    "onboarding": "Starling", "billing": "Wren"}
DASHBOARDS = [("DB-GROWTH", [("new_signups", "week"), ("d1_retention", "week"), ("d7_retention", "week"),
                                              ("trial_conversion", "week"), ("wau", "week")]),
              ("DB-HEALTH", [("dau", "week"), ("wau", "week"), ("mau", "month"), ("stickiness", "month")]),
              ("DB-LEAD", [("dau", "month"), ("mau", "month"), ("stickiness", "month"),
                                                 ("new_signups", "month"), ("d7_retention", "week"),
                                                 ("trial_conversion", "week")])]


# ----------------------------------------------------------------------------------------------- calendar helpers

def monday(d):
    return d - dt.timedelta(days=d.weekday())


def sprint_of(d):
    return (d - S.SPRINT_BASE).days // 14 + 1


def release_of(n):
    freeze = S.sprint_dates(n)[1]
    return f"5.{n - 30}", freeze, freeze + dt.timedelta(days=6)


def working_days(n, holidays):
    a, b = S.sprint_dates(n)
    return [d for d in D.dates(a, b) if d.weekday() < 5 and d not in holidays]


def ex(endpoint, tool, **args):
    return {"endpoint": endpoint, "tool": tool, "args": args}


def half_up(x, places):
    return float(Decimal(repr(x)).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP))


def near_tie(x, places):
    """离舍入的分界（半个单位）不到单位的 5%：造题方换掉这道题，不让 agent 赌浮点与舍入方向。"""
    scaled = abs(x) * 10 ** places
    return abs(scaled - floor(scaled) - 0.5) < 0.05


def first_sentence(text):
    return re.split(r"(?<=[.!?。！？])\s*", text, maxsplit=1)[0]


def search_words(title):
    """按标题搜工单时打的词：有空格的语言取前两个词，汉语与日语取前四个字。"""
    words = title.split()
    return " ".join(words[:2]) if len(words) >= 2 else title[:4]


def with_today(b, request, sign=None):
    """用户先说今天是哪天：世界的今天（业务系统的值班表、「未来的日期」检查都按它）不同于 agent 自己的时钟。
    日语的落款在句首（「渡辺麻衣です。」），日期接在自我介绍之后。"""
    line = b.L.today_line(b.today)
    if sign and request.startswith(sign + "です。"):
        return f"{sign}です。{line}{request[len(sign) + 3:]}"
    return f"{line}{b.L.SEP}{request}"


class Skip(ValueError):
    """这个种子出不了一道干净的题（舍入恰在半点、规则落在边界上……）：换下一个种子，按原因计数。"""


# ----------------------------------------------------------------------------------------------- builder

class Builder:
    def __init__(self, rng, L, today=TODAY, n_users=250, anomaly=None, horizon=5, releases=None, lags=None):
        self.rng, self.L, self.today, self.horizon = rng, L, today, horizon
        self.holidays = {dt.date.fromisoformat(h) for h, _ in L.HOLIDAYS}
        self.data = D.Data.generate(rng, today, n_users, anomaly, releases, lags)
        self.current = sprint_of(today)
        self.db = {"today": today.isoformat(), "seq": {}, "people": [], "time_off": [], "oncall": [], "tickets": [],
                   "sprints": [], "releases": [], "campaigns": [], "segments": [], "feedback": [], "metrics": [],
                   "dashboards": [], "tiles": [], "annotations": [], "experiments": [],
                   "analytics": {"first_date": self.data.first.isoformat(), "last_date": self.data.last.isoformat()},
                   "language": L.LANG, "queues": dict(L.QUEUES)}
        self.key_seq = {t: rng.randrange(120, 400) for t in S.TEAMS}
        self.rank = {t: 0 for t in S.TEAMS}
        self.used_titles = set()
        self.entry_of = {}  # 工单号 → 造它的条目（内部键），工单本身不带内部键
        self.whos = {}
        self._people()
        self._sprints()
        self._releases()
        self._metrics()
        self._dashboards()

    # ----- people, sprints, releases -----
    def _people(self):
        rng = self.rng
        firsts = rng.sample(self.L.FIRST, 36)
        i = 0
        for team in S.TEAMS:
            roles = ["engineer"] * rng.randint(3 if team == "BIL" else 4, 4 if team == "BIL" else 6) + ["product manager"]
            if team in ("MOB", "WEB", "GRW"):
                roles.append("designer")
            for role in roles:
                who = self.L.person(firsts[i], rng.choice(self.L.LAST))
                self.whos[who["id"]] = who
                i += 1
                self.db["people"].append({"id": who["id"], "name": who["name"], "team": team, "role": role})
        for team in S.TEAMS:
            engs = self.engineers(team)
            off = rng.randrange(len(engs))
            for w in range(-3, 10):
                week = monday(self.today) + dt.timedelta(days=7 * w)
                self.db["oncall"].append({"team": team, "week_start": week.isoformat(),
                                          "person": engs[(w + off) % len(engs)]["id"]})

    def engineers(self, team):
        return sorted((p for p in self.db["people"] if p["team"] == team and p["role"] == "engineer"),
                      key=lambda p: p["id"])

    def who(self, pid):
        """名册上的人在这种语言里怎样被称呼、怎样落款、性别。"""
        return self.whos[pid]

    def sign(self, pid):
        """落款：名册上还有别人用同一个落款（如日语只落姓、而姓会重）时改落全名，让收信的人认得出是谁。"""
        w = self.whos[pid]
        return w["sign"] if sum(1 for o in self.whos.values() if o["sign"] == w["sign"]) == 1 else w["name"]

    def working(self, d):
        """工作日：周一到周五，且不是冲刺规划政策里列的公司节假日（发版流程与活动手册都这样定义）。"""
        return d.weekday() < 5 and d not in self.holidays

    def pm(self, team):
        return next(p for p in self.db["people"] if p["team"] == team and p["role"] == "product manager")

    def oncall(self, team, when=None):
        week = monday(when or self.today).isoformat()
        return next(r["person"] for r in self.db["oncall"] if r["team"] == team and r["week_start"] == week)

    def _sprints(self):
        for team in S.TEAMS:
            for n in range(self.current - 2, self.current + self.horizon + 1):
                start, end = S.sprint_dates(n)
                state = "closed" if n < self.current else "active" if n == self.current else "planned"
                cap = floor(0.8 * len(self.engineers(team)) * len(working_days(n, self.holidays))) if n <= self.current else None
                self.db["sprints"].append({"id": f"{team}-S{n}", "team": team, "number": n, "start": start.isoformat(),
                                           "end": end.isoformat(), "state": state, "capacity": cap})

    def sprint(self, team, n):
        return next(s for s in self.db["sprints"] if s["id"] == f"{team}-S{n}")

    def _releases(self):
        pms = [self.pm(t)["id"] for t in S.TEAMS]
        for n in range(self.current - 3, self.current + self.horizon + 1):
            rid, freeze, date = release_of(n)
            status = "released" if date < self.today else "frozen" if freeze < self.today else "planning"
            self.db["releases"].append({"id": rid, "name": f"Brightnote {rid}", "date": date.isoformat(),
                                        "code_freeze": freeze.isoformat(), "status": status, "owner": pms[n % len(pms)],
                                        "notes": [], "notes_status": "published" if status == "released" else "none",
                                        "notes_approved_by": pms[n % len(pms)] if status == "released" else None})

    def release(self, rid):
        return next(r for r in self.db["releases"] if r["id"] == rid)

    def person(self, pid):
        return next(p for p in self.db["people"] if p["id"] == pid)

    # ----- metrics and dashboards -----
    def _metrics(self):
        rng = self.rng
        rows = [("dau", "users", {"events": list(EV0)}, []),
                ("wau", "users", {"events": list(EV0)}, []),
                ("mau", "users", {"events": list(EV0)}, []),
                ("new_signups", "users", {}, []),
                ("d1_retention", "percent", {"day": 1, "events": list(EV0)}, []),
                ("d7_retention", "percent", {"day": 7, "events": list(EV0)}, []),
                ("trial_conversion", "percent", {"window_days": 14}, []),
                ("stickiness", "percent", {}, ["dau", "mau"])]
        for metric, unit, params, deps in rows:
            v = rng.randint(1, 4)
            if "events" in params:
                params["events"] = sorted(params["events"])
            self.db["metrics"].append({"metric": metric, "name": self.L.METRICS[metric], "unit": unit, "params": params,
                                       "depends_on": deps, "version": v, "owner": "data team",
                                       "changelog": [{"version": v, "date": "2026-10-05", "note": self.L.METRIC_REVIEW_NOTE}]})

    def metric(self, name):
        return next(m for m in self.db["metrics"] if m["metric"] == name)

    def lag(self, metric, params=None):
        params = params or self.metric(metric)["params"]
        return params.get("day", 0) + params.get("window_days", 0)

    def latest_month(self):
        d = self.data.last + dt.timedelta(days=1)
        end = d.replace(day=1) - dt.timedelta(days=1)
        return end.replace(day=1), end

    def compute(self, metric, start, end, params=None):
        """格子的值（舍入后）与是否恰在半点。params 给的是改过之后的定义（只替换这一个指标的）。"""
        params = params or {}
        if metric == "stickiness":
            dp = params.get("dau", self.metric("dau")["params"])
            mp = params.get("mau", self.metric("mau")["params"])
            _, v, tie = self.data.stickiness(dp, mp, start, end)
            return float(v), tie
        _, v, tie = self.data.value(metric, params.get(metric, self.metric(metric)["params"]), start, end)
        return (int(v) if self.metric(metric)["unit"] == "users" else float(v)), tie

    def sql(self, metric, start, end, params=None):
        params = params or {}
        if metric == "stickiness":
            return D.metric_sql(metric, {}, start, end, params.get("dau", self.metric("dau")["params"]),
                                params.get("mau", self.metric("mau")["params"]))
        return D.metric_sql(metric, params.get(metric, self.metric(metric)["params"]), start, end)

    def _dashboards(self):
        rng = self.rng
        ids = rng.sample(range(101, 999), 20)
        last = self.data.last
        for did, tiles in DASHBOARDS:
            tids = []
            for metric, gran in tiles:
                tid = f"T-{ids.pop()}"
                if gran == "week":
                    newest = monday(last - dt.timedelta(days=self.lag(metric) + 6))
                    back = rng.randint(0, 1)
                    for extra in range(6):  # 用户少的世界里个别周的队列可能是空的：往前挪一周
                        start = newest - dt.timedelta(days=7 * (back + extra))
                        end = start + dt.timedelta(days=6)
                        try:
                            value, _ = self.compute(metric, start, end)
                            break
                        except ValueError:
                            continue
                    else:
                        raise Skip("empty-cohorts")
                else:
                    start, end = self.latest_month()
                    value, _ = self.compute(metric, start, end)
                self.db["tiles"].append({"id": tid, "dashboard": did, "title": self.L.TILES[metric], "metric": metric,
                                         "granularity": gran, "period_start": start.isoformat(),
                                         "period_end": end.isoformat(), "value": value,
                                         "metric_version": self.metric(metric)["version"], "updated": last.isoformat()})
                tids.append(tid)
            self.db["dashboards"].append({"id": did, "name": self.L.DASHBOARDS[did], "tiles": tids})

    def tile(self, did, metric, gran=None):
        return next(t for t in self.db["tiles"] if t["dashboard"] == did and t["metric"] == metric
                    and (gran is None or t["granularity"] == gran))

    # ----- tickets -----
    def ticket(self, entry, status="backlog", priority=None, severity=None, estimate=None, assignee=None, sprint=None,
               fix_version=None, depends_on=(), labels=(), links=(), description=None, team=None):
        team = team or entry["team"]
        self.key_seq[team] += self.rng.choice([1, 1, 1, 2, 3, 4])
        self.rank[team] += 1
        title = self.title(entry)
        if description is None:
            code = CODENAME_OF_AREA.get(entry["area"])
            description = self.L.description(title, code if code and self.rng.random() < 0.5 else None)
        t = {"key": f"{team}-{self.key_seq[team]}", "team": team, "title": title, "type": entry["type"],
             "status": status, "priority": priority, "severity": severity, "estimate": estimate, "assignee": assignee,
             "sprint": sprint, "fix_version": fix_version, "depends_on": list(depends_on), "labels": sorted(labels),
             "area": entry["area"], "rank": self.rank[team] * 10, "links": sorted(links), "description": description,
             "created": (self.today - dt.timedelta(days=self.rng.randrange(3, 120))).isoformat(), "new": False}
        self.db["tickets"].append(t)
        self.used_titles.add(entry["title"])
        self.entry_of[t["key"]] = entry
        return t

    def title(self, entry):
        if "phase" in entry:
            return self.L.piece(self.L.BANK[entry["base"]][0], self.L.PHASES[entry["phase"]])
        return self.L.BANK[entry["title"]][0]

    def free_entries(self, team=None, types=None, exclude=()):
        return [b for b in BANK if b["title"] not in self.used_titles and b["title"] not in exclude
                and (team is None or b["team"] == team) and (types is None or b["type"] in types)]

    def background(self, exclude=(), per_team=3, teams=None):
        """已完成、进行中与待梳理的工单，作为真实的背景：不是任何冲刺的候选（没有 ready 且未排期的）。"""
        rng = self.rng
        released = [r["id"] for r in self.db["releases"] if r["status"] == "released"]
        for team in teams or S.TEAMS:
            pool = self.free_entries(team, exclude=exclude)
            rng.shuffle(pool)
            for entry in pool[:per_team]:
                kind = rng.random()
                if kind < 0.45:
                    self.ticket(entry, status="done", priority=rng.choice(["P1", "P2", "P3"]), estimate=rng.choice([1, 2, 3, 5]),
                                assignee=rng.choice(self.engineers(team))["id"], fix_version=rng.choice(released),
                                sprint=f"{team}-S{self.current - rng.randint(1, 2)}")
                elif kind < 0.7:
                    self.ticket(entry, status="in-progress", priority=rng.choice(["P1", "P2"]), estimate=rng.choice([2, 3, 5]),
                                assignee=rng.choice(self.engineers(team))["id"], sprint=f"{team}-S{self.current}")
                else:
                    self.ticket(entry, status="backlog", priority=rng.choice([None, "P2", "P3"]))

    def next_key(self, team):
        nums = [int(t["key"].split("-")[1]) for t in self.db["tickets"] if t["team"] == team]
        return f"{team}-{max(nums + [100]) + 1}"

    # ----- campaigns and segments -----
    def eligible(self, channel):
        out = []
        for uid in sorted(self.data.users):
            u = self.data.users[uid]
            if not self.data.ok(uid):
                continue
            if channel == "email" and not u["marketing_opt_in"]:
                continue
            if channel == "push" and not u["push_enabled"]:
                continue
            out.append(uid)
        return out

    def segment(self, name, user_ids, definition=None):
        self.db["seq"]["SEG"] = self.db["seq"].get("SEG", 0) + 1
        s = {"id": f"SEG-{self.db['seq']['SEG']:03d}", "name": name, "definition": definition or self.L.SEGMENT_EDITOR,
             "user_ids": sorted(user_ids), "created": (self.today - dt.timedelta(days=40)).isoformat(), "new": False}
        self.db["segments"].append(s)
        return s

    def campaign(self, name, channel, send_date, status="scheduled", release=None, users=None):
        rng = self.rng
        if users is None:
            pool = self.eligible(channel)
            users = rng.sample(pool, max(1, int(len(pool) * rng.uniform(0.1, 0.35))))
        seg = self.segment(self.L.audience_of(name), users)
        self.db["seq"]["CMP"] = self.db["seq"].get("CMP", 0) + 1
        c = {"id": f"CMP-{self.db['seq']['CMP']:03d}", "name": name, "channel": channel, "segment": seg["id"],
             "send_date": send_date.isoformat(), "status": status, "release": release, "new": False}
        self.db["campaigns"].append(c)
        if status == "sent":
            for uid in seg["user_ids"]:
                self.data.sends.append({"campaign_id": c["id"], "user_id": uid, "channel": channel, "sent_date": send_date})
        return c

    def calendar(self, n_past=3, n_future=4, avoid=()):
        rng = self.rng
        names = ["Weekly tips", "Template of the week", "Pro feature spotlight", "Holiday planning templates",
                 "Shared notebooks how-to", "Search tricks", "Black Friday Pro offer", "Year in notes", "Study season kit",
                 "Meeting notes guide", "Inbox zero with Brightnote", "New in Brightnote"]
        rng.shuffle(names)
        for i in range(n_past):
            d = self.today - dt.timedelta(days=rng.randrange(1, 13))
            while d.weekday() >= 5:
                d -= dt.timedelta(days=1)
            ch = rng.choice(["email", "push", "in-app"])
            if not self.clash(ch, d):
                self.campaign(self.L.CAMPAIGN_NAMES[names.pop()], ch, d, "sent")
        for i in range(n_future):
            for _ in range(50):
                d = self.today + dt.timedelta(days=rng.randrange(1, 30))
                ch = rng.choice(["email", "push", "in-app"])
                if d.weekday() < 5 and (ch, d) not in avoid and not self.clash(ch, d):
                    break
            else:
                continue
            self.campaign(self.L.CAMPAIGN_NAMES[names.pop()], ch, d)

    def clash(self, channel, d, skip=None):
        return any(c["channel"] == channel and c["send_date"] == d.isoformat() and c["status"] in ("scheduled", "sent")
                   and c["id"] != skip for c in self.db["campaigns"])

    # ----- feedback and experiments -----
    def feedback(self, text, account, received, status="new", category=None, area=None, linked=None, routed=None,
                 channel=None):
        self.db["seq"]["FB"] = self.db["seq"].get("FB", self.rng.randrange(1200, 4000)) + self.rng.choice([1, 1, 2, 3])
        f = {"id": f"FB-{self.db['seq']['FB']:04d}", "received": received.isoformat(),
             "channel": channel or self.rng.choice(["app store review", "support chat", "e-mail", "in-app form"]),
             "account": account, "text": text, "status": status, "category": category, "area": area,
             "linked_ticket": linked, "routed_to": routed}
        self.db["feedback"].append(f)
        return f

    def customers(self, k):
        pool = [u for u in sorted(self.data.users) if self.data.ok(u)]
        return self.rng.sample(pool, k)

    def old_feedback(self, k=3):
        rng = self.rng
        for _ in range(k):
            cat = rng.choice(["billing", "account", "praise"])
            self.feedback(rng.choice(self.L.OTHER_FEEDBACK[cat]), self.customers(1)[0], self.today - dt.timedelta(days=rng.randrange(8, 30)),
                          status="archived" if cat == "praise" else "triaged", category=cat,
                          routed={"billing": "billing-support", "account": "support"}.get(cat))

    def experiment(self, eid, team, area, name, metric, guardrail, rule, results, status="decided", decision=None,
                   lift=None, p=None, started=None, ended=None):
        e = {"id": eid, "name": name, "team": team, "area": area, "owner": self.pm(team)["id"], "status": status,
             "hypothesis": self.L.hypothesis(name, metric), "primary_metric": metric, "guardrail_metric": guardrail,
             "rule": rule, "results": results, "started": started, "ended": ended, "decision": decision,
             "lift_pct": lift, "p_value": p, "decision_note": ""}
        self.db["experiments"].append(e)
        return e

    def finish(self):
        return self.db, self.data


# ----------------------------------------------------------------------------------------------- tiles: queries and stale copies

def tile_steps(b, items, params=None):
    """items：[(格子, 开始, 结束, 新值, 要不要写)]。每个格子的值要一句 SQL 算出：同一句只跑一次；同一个月的 dau 与 mau
    从那个月 stickiness 那句的 avg_dau 与 mau 两列读出，不另跑。值与版本都不变的格子不写（写了也是空操作）。"""
    params = params or {}

    def defn(m):
        return json.dumps(params.get(m, b.metric(m)["params"]), sort_keys=True)
    steps, ran, covered = [], set(), set()
    for t, a, z, v, write in sorted(items, key=lambda it: it[0]["metric"] != "stickiness"):
        m = t["metric"]
        if m == "stickiness":
            covered |= {("dau", a, z, defn("dau")), ("mau", a, z, defn("mau"))}
        elif (m, a, z, defn(m)) in covered:
            m = None
        if m is not None:
            sql = b.sql(t["metric"], a, z, params)
            if sql not in ran:
                steps.append(ex("analytics", "run_query", sql=sql))
                ran.add(sql)
        if write:
            steps.append(ex("analytics", "update_tile", tile_id=t["id"], period_start=a.isoformat(),
                            period_end=z.isoformat(), value=v))
    return steps


def make_stale(b, tile):
    """把一个格子挪到更早的周期：别的看板上不能有一个当前版本的格子已经显示着要算的那个数。随机数用格子自己的种子。"""
    a = dt.date.fromisoformat(tile["period_start"])
    if tile["granularity"] == "week":
        for back in (7, 14, 21):
            start = a - dt.timedelta(days=back)
            try:
                value, _ = b.compute(tile["metric"], start, start + dt.timedelta(days=6))
            except ValueError:
                continue
            tile.update(period_start=start.isoformat(), period_end=(start + dt.timedelta(days=6)).isoformat(), value=value)
            return
        raise Skip("no-stale-week")
    prev_end = a - dt.timedelta(days=1)
    tile.update(period_start=prev_end.replace(day=1).isoformat(), period_end=prev_end.isoformat(),
                value=prev_month_values(b)[tile["metric"]])


def prev_month_values(b):
    """上一个月不全在事件库里，算不出来：照最近一个整月的真值造一组彼此一致的数。同一指标在各看板上相同，
    stickiness 等于那个月的平均 DAU 除以 MAU。随机数用这个世界自己的种子，不动造题的随机数流。"""
    a, z = b.latest_month()
    r = random.Random(f"prev-month-{b.db['today']}-{len(b.data.events)}")
    now = {m: b.compute(m, a, z)[0] for m in ("dau", "mau", "new_signups", "stickiness")}
    dau0 = float(b.data.value("dau", b.metric("dau")["params"], a, z)[0])
    for _ in range(50):  # 上个月的数不能恰好等于这个月的：等于的话，格子的值改不改都一样，那个必经点就没了
        dau = dau0 * r.uniform(0.9, 1.08)
        mau = round(now["mau"] * r.uniform(0.92, 1.06))
        new = round(now["new_signups"] * r.uniform(0.85, 1.1))
        out = {"dau": round(dau), "mau": mau, "new_signups": new, "stickiness": round(dau / mau * 100, 1)}
        if all(out[m] != now[m] for m in out):
            return out
    raise Skip("prev-month-equals-current")


# ----------------------------------------------------------------------------------------------- family: metric-tile

def gen_metric_tile(p, rng, L):
    b = Builder(rng, L, n_users=600)
    b.background(per_team=2)
    b.calendar()
    did, _ = DASHBOARDS[p["seed"] % 2]
    dname = L.DASHBOARDS[did]
    dash = [t for t in b.db["tiles"] if t["dashboard"] == did]
    last = b.data.last
    for _ in range(30):
        chosen = sorted(rng.sample(dash, rng.randint(2, 3)), key=lambda t: dash.index(t))
        weeks = [t for t in chosen if t["granularity"] == "week"]
        lag = max([b.lag(t["metric"]) for t in weeks] + [0])
        newest = monday(last - dt.timedelta(days=lag + 6))
        start = newest - dt.timedelta(days=7 * rng.randint(0, 2))
        targets, ok = {}, True
        for t in chosen:
            a, z = (start, start + dt.timedelta(days=6)) if t["granularity"] == "week" else b.latest_month()
            v, tie = b.compute(t["metric"], a, z)
            if tie:
                ok = False
            targets[t["id"]] = (a, z, v)
        if ok:
            break
    else:
        raise Skip("no-clean-period")
    for t in chosen:  # 要算的数不能已经显示在别的看板上：同一指标、同一周期的格子挪到更早的周期
        a = targets[t["id"]][0].isoformat()
        for o in b.db["tiles"]:
            if o["id"] not in targets and o["metric"] == t["metric"] and o["period_start"] == a:
                make_stale(b, o)
    for t in chosen:
        if t["granularity"] == "week":
            old = targets[t["id"]][0] - dt.timedelta(days=7 * rng.randint(1, 2))
            v, _ = b.compute(t["metric"], old, old + dt.timedelta(days=6))
            while v == targets[t["id"]][2]:  # 旧周的值恰好等于要算的值：再往前挪一周，免得值这个必经点没了
                old -= dt.timedelta(days=7)
                v, _ = b.compute(t["metric"], old, old + dt.timedelta(days=6))
            t.update(period_start=old.isoformat(), period_end=(old + dt.timedelta(days=6)).isoformat(), value=v)
        else:
            prev_end = b.latest_month()[0] - dt.timedelta(days=1)
            rng.uniform(0.9, 1.08)  # 第 3 版在这里取过一个随机数：照取，后面的随机数流（请求的措辞）才与第 3 版相同
            t.update(period_start=prev_end.replace(day=1).isoformat(), period_end=prev_end.isoformat(),
                     value=prev_month_values(b)[t["metric"]])
    names = [L.TILES[t["metric"]] for t in chosen]
    week_phrase = L.week(start)
    month_phrase = L.month(b.latest_month()[0])
    if all(t["granularity"] == "week" for t in chosen):
        request = rng.choice(L.REQ_TILE_WEEK).format(dash=dname, tiles=L.join(names), week=week_phrase)
    else:
        wk = [L.TILES[t["metric"]] for t in chosen if t["granularity"] == "week"]
        mo = [L.TILES[t["metric"]] for t in chosen if t["granularity"] == "month"]
        request = L.req_tile_mixed(dname, wk, mo, week_phrase, month_phrase)
    oracle = [ex("analytics", "list_dashboards"), ex("analytics", "get_dashboard", dashboard_id=did),
              ex("analytics", "list_metrics"), ex("analytics", "describe_tables")]
    oracle += tile_steps(b, [(t, *targets[t["id"]], True) for t in chosen])
    truth = {t["id"]: {"metric": t["metric"], "period": [targets[t["id"]][0].isoformat(), targets[t["id"]][1].isoformat()],
                       "value": targets[t["id"]][2]} for t in chosen}
    return b, request, oracle, {"dashboard": did, "tiles": truth}


# ----------------------------------------------------------------------------------------------- family: metric-redefine

CHANGES = [  # 改哪个指标、怎样改；用户的话在语言包的 REQ_REDEFINE 里，下标相同
    ("dau", {"events": [e for e in EV0 if e != "app_open"]}),
    ("mau", {"events": [e for e in EV0 if e != "app_open"]}),
    ("wau", {"events": [e for e in EV0 if e != "app_open"]}),
    ("dau", {"events": sorted(EV0 + ["export_done"])}),
    ("mau", {"events": sorted(EV0 + ["export_done"])}),
    ("d7_retention", {"events": [e for e in EV0 if e != "app_open"]}),
    ("trial_conversion", {"window_days": 7}),
    ("trial_conversion", {"window_days": 10}),
]


def gen_metric_redefine(p, rng, L):
    b = Builder(rng, L, n_users=600)
    b.background(per_team=2)
    b.calendar()
    metric, change = CHANGES[p["seed"] % len(CHANGES)]
    request = L.REQ_REDEFINE[p["seed"] % len(CHANGES)]
    m = b.metric(metric)
    new_params = {**m["params"], **change}
    affected = [t for t in b.db["tiles"] if t["metric"] == metric
                or metric in b.metric(t["metric"])["depends_on"]]
    oracle = [ex("analytics", "list_metrics"),
              ex("analytics", "update_metric_definition", metric=metric, note=first_sentence(request),
                 **({"events": change["events"]} if "events" in change else {"window_days": change["window_days"]})),
              ex("analytics", "list_dashboards")]
    oracle += [ex("analytics", "get_dashboard", dashboard_id=did) for did, _ in DASHBOARDS]
    oracle.append(ex("analytics", "describe_tables"))
    truth, items = {}, []
    for t in affected:
        a, z = dt.date.fromisoformat(t["period_start"]), dt.date.fromisoformat(t["period_end"])
        if z + dt.timedelta(days=b.lag(t["metric"], new_params if t["metric"] == metric else None)) > b.data.last:
            raise Skip("period-not-mature")
        v, tie = b.compute(t["metric"], a, z, {metric: new_params})
        if tie:
            raise Skip("rounding-tie")
        # 改的指标的格子版本会变，一定要写；依赖它的格子（stickiness）版本不变，值也没变就不必写
        write = t["metric"] == metric or v != t["value"]
        items.append((t, a, z, v, write))
        truth[t["id"]] = {"metric": t["metric"], "old": t["value"], "new": v, "written": write}
    oracle += tile_steps(b, items, {metric: new_params})
    return b, request, oracle, {"metric": metric, "params": new_params, "tiles": truth}


# ----------------------------------------------------------------------------------------------- family: experiment-decision

EXPERIMENT_BANK = [  # 名字与主指标是内部键，文字在语言包的 EXPERIMENTS 与 OUTCOME_METRICS 里
    ("GRW", "onboarding", "Shorter sign-up form", "sign-up completion"),
    ("GRW", "onboarding", "Template picker on first launch", "first-week activation"),
    ("GRW", "sharing", "Share button in the note header", "users who share a note"),
    ("GRW", "notifications", "Morning reminder digest", "day-7 return"),
    ("WEB", "editor", "Slash menu hint for new users", "first-week activation"),
    ("WEB", "web-app", "Lighter web start page", "sign-up completion"),
    ("MOB", "ios-app", "Checklist widget prompt", "day-7 return"),
    ("MOB", "android-app", "Quick note tile prompt", "users who create a note"),
    ("BIL", "billing", "Annual plan nudge on the paywall", "paid conversion"),
    ("BIL", "billing", "Price shown per month on the paywall", "paid conversion"),
    ("PLT", "search", "Search suggestions as you type", "successful searches"),
    ("PLT", "export", "Export button in the toolbar", "users who export"),
]
OUTCOMES = ["ship", "stop-null", "continue", "stop-guardrail", "ship", "stop-negative", "stop-null"]


def two_prop(nc, cc, nt, ct):
    pool = (cc + ct) / (nc + nt)
    se = sqrt(pool * (1 - pool) * (1 / nc + 1 / nt))
    z = (ct / nt - cc / nc) / se
    return erfc(abs(z) / sqrt(2))


def decide(rule, res):
    c, t = res["control"], res["treatment"]
    lift = (t["conversions"] / t["users"] - c["conversions"] / c["users"]) / (c["conversions"] / c["users"]) * 100
    pv = two_prop(c["users"], c["conversions"], t["users"], t["conversions"])
    g = t["guardrail_users"] / t["users"] * 100 - c["guardrail_users"] / c["users"] * 100
    if min(c["users"], t["users"]) < rule["min_users_per_arm"]:
        out = "continue"
    elif g > rule["guardrail_max_increase_pp"]:
        out = "stop-guardrail"
    elif pv < rule["alpha"] and lift >= rule["mde_rel_pct"]:
        out = "ship"
    else:
        out = "stop-negative" if lift < 0 and pv < rule["alpha"] else "stop-null"
    edge = (abs(pv - rule["alpha"]) < 0.004 or abs(lift - rule["mde_rel_pct"]) < 0.3
            or abs(g - rule["guardrail_max_increase_pp"]) < 0.03 or near_tie(lift, 1) or near_tie(pv, 3)
            or abs(min(c["users"], t["users"]) - rule["min_users_per_arm"]) < 30)
    return out, lift, pv, g, edge


def past_experiment(key):
    """已经定了的实验：计数自己造，记下的决定、提升与 p 值由同一套规则从计数算出，彼此对得上。随机数用它自己的种子。"""
    r = random.Random(f"past-experiment-{key}")
    rule = {"alpha": 0.05, "mde_rel_pct": 3, "min_users_per_arm": 3000, "guardrail_max_increase_pp": 0.3}
    for _ in range(500):
        nc = r.randrange(3400, 9000)
        nt = nc + r.randrange(-150, 150)
        pc, rel, gc = r.uniform(0.06, 0.25), r.uniform(-4, 14), r.uniform(0.004, 0.02)
        res = {"control": {"users": nc, "conversions": round(nc * pc), "guardrail_users": round(nc * gc)},
               "treatment": {"users": nt, "conversions": round(nt * pc * (1 + rel / 100)),
                             "guardrail_users": round(nt * (gc + r.uniform(-0.002, 0.002)))}}
        out, lift, pv, _, edge = decide(rule, res)
        if out != "continue" and not edge:
            return rule, res, "ship" if out == "ship" else "stop", half_up(lift, 1), half_up(pv, 3)
    raise Skip("no-clean-past-experiment")


def gen_experiment(p, rng, L):
    b = Builder(rng, L)
    b.background(per_team=2)
    b.calendar()
    b.old_feedback(2)
    want = OUTCOMES[(p["seed"] + p["seed"] // 7) % len(OUTCOMES)]  # 语言按 seed % 7 轮换，结局不能跟着语言走
    bank = list(EXPERIMENT_BANK)
    rng.shuffle(bank)
    team, area, name, metric = bank[0]
    name, metric = L.EXPERIMENTS[name], L.OUTCOME_METRICS[metric]
    eids = sorted(rng.sample(range(12, 60), 5))
    for i, (t2, a2, n2, m2) in enumerate(bank[1:4]):
        st = b.today - dt.timedelta(days=rng.randrange(40, 120))
        guard = rng.choice(L.GUARDRAILS)
        rng.choice(["ship", "stop"]), rng.choice([9.7, 1.2, -0.8]), rng.choice([0.012, 0.431, 0.702])  # 照第 3 版取随机数
        rule2, res2, dec2, lift2, p2 = past_experiment(f"{p['seed']}-{eids[i]}")
        b.experiment(f"EXP-{eids[i]:03d}", t2, a2, L.EXPERIMENTS[n2], L.OUTCOME_METRICS[m2], guard, rule2, res2,
                     decision=dec2, lift=lift2, p=p2, started=st.isoformat(), ended=(st + dt.timedelta(days=21)).isoformat())
    eid = f"EXP-{eids[-1]:03d}"
    for _ in range(800):
        rule = {"alpha": rng.choice([0.05, 0.05, 0.05, 0.1]), "mde_rel_pct": rng.choice([2, 3, 4, 5, 8]),
                "min_users_per_arm": rng.choice([2000, 3000, 4000, 5000, 6000]),
                "guardrail_max_increase_pp": rng.choice([0.2, 0.3, 0.5])}
        pc = rng.uniform(0.05, 0.3)
        m = rule["min_users_per_arm"]
        nc = m + rng.randrange(200, 5000)
        nt = nc + rng.randrange(-150, 150)
        if want == "continue":
            nt = m - rng.randrange(60, 900)
            nc = nt + rng.randrange(-200, 400)
        rel = {"ship": rule["mde_rel_pct"] + rng.uniform(2, 12), "stop-null": rng.uniform(-1.5, rule["mde_rel_pct"] * 0.6),
               "stop-negative": -rng.uniform(6, 15), "stop-guardrail": rule["mde_rel_pct"] + rng.uniform(2, 12),
               "continue": rng.uniform(-3, 12)}[want]
        pt = pc * (1 + rel / 100)
        gc = rng.uniform(0.004, 0.03)
        gd = (rule["guardrail_max_increase_pp"] + rng.uniform(0.08, 0.5)) if want == "stop-guardrail" \
            else rng.uniform(-0.3, rule["guardrail_max_increase_pp"] - 0.08)
        res = {"control": {"users": nc, "conversions": round(nc * pc), "guardrail_users": round(nc * gc)},
               "treatment": {"users": nt, "conversions": round(nt * pt), "guardrail_users": max(0, round(nt * (gc + gd / 100)))}}
        out, lift, pv, g, edge = decide(rule, res)
        if out == want and not edge:
            break
    else:
        raise Skip("no-clean-numbers")
    started = b.today - dt.timedelta(days=rng.randrange(15, 35))
    b.experiment(eid, team, area, name, metric, rng.choice(L.GUARDRAILS), rule, res, status="running",
                 started=started.isoformat(), ended=(b.today - dt.timedelta(days=1)).isoformat())
    decision = "continue" if out == "continue" else "ship" if out == "ship" else "stop"
    lift_r, p_r = half_up(lift, 1), half_up(pv, 3)
    request = rng.choice(L.REQ_EXPERIMENT).format(eid=eid, name=name, name_lc=name.lower(), started=L.short(started))
    oracle = [ex("analytics", "get_experiment", experiment_id=eid),
              ex("analytics", "record_experiment_decision", experiment_id=eid, decision=decision, lift_pct=lift_r,
                 p_value=p_r, note=L.decision_note(decision))]
    if decision == "ship":
        oracle.append(ex("tracker", "create_ticket", team=team, title=L.rollout_title(name), ticket_type="task",
                         area=area, priority="P1", status="backlog", labels=["experiment"], links=[eid]))
    elif decision == "stop":
        oracle.append(ex("tracker", "create_ticket", team=team, title=L.remove_title(name), ticket_type="chore",
                         area=area, priority="P3", status="backlog", labels=["experiment"], links=[eid]))
    return b, request, oracle, {"experiment": eid, "outcome": out, "decision": decision, "lift_pct": lift_r,
                                "p_value": p_r, "guardrail_change_pp": round(g, 3)}


# ----------------------------------------------------------------------------------------------- family: anomaly-attribution

ANOMALY_CASES = ["app_version", "country", "platform"]
RUNBOOK_TEAM = {"ios": ("MOB", "ios-app"), "android": ("MOB", "android-app"), "web": ("WEB", "web-app")}
# 异动归因一族的版本在数据期前段就发完，约四成用户从不升级：比较的两天之间没有人换版本，按版本的下跌不会被升级搬家放大
# （第 2 版里 ios-5.2.0 的用户一周内搬去 5.3.0，按版本的下跌 41 大过总下跌 16）。
ANOMALY_RELEASES = {"ios": [("ios-5.1.0", -100), ("ios-5.2.0", -30), ("ios-5.3.0", 8)],
                    "android": [("android-5.1.0", -100), ("android-5.2.0", -28), ("android-5.3.0", 12)],
                    "web": [("web-2026.09.2", -100), ("web-2026.10.1", -20), ("web-2026.10.3", 2), ("web-2026.11.1", 14)]}
ANOMALY_LAGS = [0, 0, 1, 1, 2, 3, 5, 999, 999, 999, 999, 999]
MARGIN_USERS = 2  # 每一处百分比门槛（下跌超过 10%、占总下跌 70%）都要离门槛至少这么多人


def attribute(data, day, events):
    before, after = data.dau_on(day - dt.timedelta(days=7), events), data.dau_on(day, events)
    total = before - after
    if after >= 0.9 * before or total <= 0:
        return None, total, before, after
    if 0.9 * before - after < MARGIN_USERS:
        return ("edge", "trigger"), total, before, after
    for dim in ("app_version", "country", "platform"):
        a = data.by_dimension(day - dt.timedelta(days=7), events, dim)
        z = data.by_dimension(day, events, dim)
        drops = sorted(((a.get(v, 0) - z.get(v, 0), v) for v in set(a) | set(z)), key=lambda x: (-x[0], x[1]))
        if len(drops) > 1 and drops[0][0] == drops[1][0]:
            return ("tie", dim), total, before, after
        if abs(drops[0][0] - 0.7 * total) < MARGIN_USERS:
            return ("edge", dim), total, before, after
        if drops[0][0] >= 0.7 * total:
            return (dim, drops[0][1]), total, before, after
    return ("none", None), total, before, after


def movers(data, a, z):
    """两天之间换了客户端版本的（非内部）用户数。"""
    return sum(1 for uid, u in data.users.items() if data.ok(uid) and data.version_on(u, a) != data.version_on(u, z))


def gen_anomaly(p, rng, L):
    case = ANOMALY_CASES[p["seed"] % 3]
    for attempt in range(25):
        sub = random.Random(f"anomaly-{p['seed']}-{attempt}")
        pilot = D.Data.generate(random.Random(f"pilot-{p['seed']}-{attempt}"), TODAY, 800, None, ANOMALY_RELEASES,
                                ANOMALY_LAGS)
        days = [d for d in D.dates(pilot.last - dt.timedelta(days=20), pilot.last - dt.timedelta(days=2)) if d.weekday() < 5]
        day = sub.choice(days)
        ref = day - dt.timedelta(days=7)
        if case == "app_version":
            counts = pilot.by_dimension(ref, EV0, "app_version")
            value = max(sorted(counts), key=lambda v: counts[v])
        elif case == "country":
            value = sub.choice(["US", "IN", "BR"])
        else:
            value = sub.choice(["ios", "android"])
        anomaly = {"date": day, "dimension": case, "value": value, "strength": 0.93}
        b = Builder(random.Random(f"anomaly-world-{p['seed']}-{attempt}"), L, n_users=800, anomaly=anomaly,
                    releases=ANOMALY_RELEASES, lags=ANOMALY_LAGS)
        got, total, before, after = attribute(b.data, day, b.metric("dau")["params"]["events"])
        if got == (case, value) and movers(b.data, ref, day) == 0:
            break
    else:
        raise Skip("anomaly-not-attributable")
    b.background(per_team=2)
    b.calendar()
    tile = b.tile("DB-HEALTH", "dau", "week")
    dim, value = got
    team, area = (("PLT", "infrastructure") if dim == "country" else
                  RUNBOOK_TEAM[value if dim == "platform" else value.split("-")[0]])
    who = b.oncall(team)
    ev = b.metric("dau")["params"]["events"]
    request = with_today(b, rng.choice(L.REQ_ANOMALY).format(dash=L.DASHBOARDS["DB-HEALTH"], date=L.nice(day)))
    # 两天的 DAU 是第一张按维度拆分表两列的和，不另查
    oracle = [ex("analytics", "list_dashboards"), ex("analytics", "get_dashboard", dashboard_id="DB-HEALTH"),
              ex("analytics", "get_metric", metric="dau"), ex("analytics", "describe_tables")]
    for d2 in ("app_version", "country", "platform"):
        oracle.append(ex("analytics", "run_query", sql=D.dimension_sql(d2, ev, ref, day)))
        if d2 == dim:
            break
    oracle += [ex("analytics", "add_annotation", tile_id=tile["id"], date=day.isoformat(), dimension=dim, value=value,
                  note=L.annotation(before, after, dim, value)),
               ex("tracker", "get_oncall", team=team),
               ex("tracker", "create_ticket", team=team, title=L.incident_title(day.isoformat(), dim, value),
                  ticket_type="bug", area=area, severity="S1", priority="P1", status="ready", labels=["incident"],
                  links=[tile["id"]], assignee=who)]
    return b, request, oracle, {"date": day.isoformat(), "dimension": dim, "value": value, "dau_before": before,
                                "dau_after": after, "team": team, "area": area, "oncall": who, "tile": tile["id"]}


# ----------------------------------------------------------------------------------------------- family: feedback-triage

def gen_feedback(p, rng, L):
    b = Builder(rng, L)
    bugs = [x for x in BANK if x["type"] == "bug" and x["title"] in L.FEEDBACK]
    feats = [x for x in BANK if x["type"] in ("story", "improvement") and x["title"] in L.FEEDBACK]
    chosen_b = rng.sample(bugs, rng.randint(2, 3))
    chosen_f = rng.sample(feats, rng.randint(1, 2))
    states_b = ["open", "none", rng.choice(["open", "closed", "none"])]
    rng.shuffle(states_b)
    states_f = rng.sample(["open", "none"], len(chosen_f)) if len(chosen_f) == 2 else [rng.choice(["open", "none"])]
    problems = [(e, s) for e, s in zip(chosen_b, states_b)] + [(e, s) for e, s in zip(chosen_f, states_f)]
    exclude = {e["title"] for e, _ in problems}
    b.background(exclude=exclude, per_team=3)
    released = [r["id"] for r in b.db["releases"] if r["status"] == "released"]
    existing = {}
    for e, s in problems:
        if s == "open":
            labels = ["customer-request"] if e["type"] != "bug" and rng.random() < 0.5 else []
            existing[e["title"]] = b.ticket(e, status=rng.choice(["backlog", "ready", "in-progress"]),
                                            priority=rng.choice(["P1", "P2", "P3"]) if e["type"] == "bug" else None,
                                            severity=rng.choice(["S2", "S3"]) if e["type"] == "bug" else None,
                                            labels=labels)
        elif s == "closed":
            existing[e["title"]] = b.ticket(e, status="done", priority="P2", severity="S2", estimate=3,
                                            fix_version=rng.choice(released))
    for team in S.TEAMS:
        for e in b.free_entries(team, types=("bug", "story", "improvement"), exclude=exclude)[:1]:
            b.ticket(e, status="backlog")
    b.old_feedback(3)
    b.calendar()
    others = rng.sample(["billing", "account", "praise", "spam"], rng.randint(2, 3))
    items = []
    dup = rng.choice([e for e, s in problems if e["type"] == "bug"])
    for e, s in problems:
        texts = rng.sample(L.FEEDBACK[e["title"]], 2)
        items.append((e, s, texts[0]))
        if e is dup:
            items.append((e, s, texts[1]))
    for cat in others:
        items.append(({"category": cat}, cat, rng.choice(L.OTHER_FEEDBACK[cat])))
    rng.shuffle(items)
    accounts = b.customers(len(items))
    weekend = monday(b.today) - dt.timedelta(days=2)
    oracle = [ex("feedback", "list_feedback", status="new")]
    new_keys, truth, searched = {}, [], set()
    for (e, s, text), acct in zip(items, accounts):
        f = b.feedback(text, acct, weekend + dt.timedelta(days=rng.randrange(0, 2)))  # 只有周六与周日：用户说的是「这个周末」
        if "title" not in e:
            cat = e["category"]
            oracle.append(ex("feedback", "tag_feedback", feedback_id=f["id"], category=cat))
            if cat in ("praise", "spam"):
                oracle.append(ex("feedback", "archive_feedback", feedback_id=f["id"]))
            else:
                oracle.append(ex("feedback", "route_feedback", feedback_id=f["id"],
                                 queue={"billing": "billing-support", "account": "support"}[cat]))
            truth.append({"feedback": f["id"], "category": cat})
            continue
        cat = "bug" if e["type"] == "bug" else "feature-request"
        oracle.append(ex("feedback", "tag_feedback", feedback_id=f["id"], category=cat, area=e["area"]))
        if e["title"] not in searched:  # 同一个问题的第二条反馈：工单号已经知道，不再搜
            searched.add(e["title"])
            oracle.append(ex("tracker", "search_tickets", team=e["team"], text=search_words(L.BANK[e["title"]][0])))
        if s == "open":
            key = existing[e["title"]]["key"]
            oracle.append(ex("feedback", "link_feedback", feedback_id=f["id"], ticket_key=key))
            t = existing[e["title"]]
            if cat == "feature-request" and "customer-request" not in t["labels"] and not t.get("_relabelled"):
                oracle.append(ex("tracker", "update_ticket", ticket_key=key, labels=sorted(t["labels"] + ["customer-request"])))
                t["_relabelled"] = True
        else:
            if e["title"] not in new_keys:
                key = predict_key(b, new_keys, e["team"])
                new_keys[e["title"]] = key
                links = [f["id"]] + ([existing[e["title"]]["key"]] if s == "closed" else [])
                if cat == "bug":
                    oracle.append(ex("tracker", "create_ticket", team=e["team"], title=L.BANK[e["title"]][0], ticket_type="bug",
                                     area=e["area"], status="triage", links=links))
                else:
                    oracle.append(ex("tracker", "create_ticket", team=e["team"], title=L.BANK[e["title"]][0], ticket_type="story",
                                     area=e["area"], status="backlog", labels=["customer-request"], links=links))
            key = new_keys[e["title"]]
            oracle.append(ex("feedback", "link_feedback", feedback_id=f["id"], ticket_key=key))
        oracle.append(ex("feedback", "route_feedback", feedback_id=f["id"], queue=e["team"] if cat == "bug" else "product"))
        truth.append({"feedback": f["id"], "category": cat, "area": e["area"], "ticket_state": s, "ticket": key})
    for t in b.db["tickets"]:
        t.pop("_relabelled", None)
    n = len(items)
    request = with_today(b, rng.choice(L.REQ_FEEDBACK).format(n=n))
    return b, request, oracle, {"items": truth}


def predict_key(b, made, team):
    nums = [int(t["key"].split("-")[1]) for t in b.db["tickets"] if t["team"] == team]
    nums += [int(k.split("-")[1]) for k in made.values() if k.startswith(team + "-")]
    return f"{team}-{max(nums + [100]) + 1}"


# ----------------------------------------------------------------------------------------------- family: bug-triage

MATRIX = {"S1": ("P1", "P0", "P0"), "S2": ("P2", "P1", "P1"), "S3": ("P3", "P2", "P2"), "S4": ("P3", "P3", "P3")}
BUMP = {"P3": "P2", "P2": "P1", "P1": "P0", "P0": "P0"}


def gen_bug_triage(p, rng, L):
    b = Builder(rng, L)
    bugs = [x for x in BANK if x["type"] == "bug"]
    billing = [x for x in bugs if x["area"] == "billing"]
    others = [x for x in bugs if x["area"] != "billing"]
    chosen = rng.sample(others, rng.randint(3, 5)) + ([rng.choice(billing)] if rng.random() < 0.6 else [])
    rng.shuffle(chosen)
    b.background(exclude={x["title"] for x in chosen}, per_team=2)
    b.old_feedback(2)
    b.calendar()
    sev_missing = rng.randrange(len(chosen)) if rng.random() < 0.7 else None
    classes = [0, 1, "few", "many"]
    tickets, truth, asked = [], [], set()
    oracle = [ex("tracker", "search_tickets", status="triage")]
    for i, e in enumerate(chosen):
        sev = None if i == sev_missing else rng.choice(["S1", "S2", "S3", "S4"])
        cls = rng.choice(classes)
        n_acc = {0: 0, 1: 1, "few": rng.randint(2, 9), "many": rng.randint(10, 13)}[cls]
        accts = b.customers(n_acc) if n_acc else []
        linked = list(accts)
        if n_acc >= 1 and rng.random() < 0.5:
            linked.append(rng.choice(accts))
        t = b.ticket(e, status="triage", severity=sev, labels=rng.choice([[], [], ["regression"]]))
        texts = L.FEEDBACK.get(e["title"], [L.bug_report(t["title"])])
        for acct in linked:
            f = b.feedback(rng.choice(texts), acct, b.today - dt.timedelta(days=rng.randrange(1, 10)), status="triaged",
                           category="bug", area=e["area"], linked=t["key"], routed=e["team"])
            t["links"].append(f["id"])
        t["links"].sort()
        tickets.append(t)
        # 搜索结果已经给出严重度与标签：没有严重度的只加标签；S4 不论几个账号都是 P3（账务升到 P2），不必数账号。
        # S1–S3 要看链接：一条链接就是一个账号，两条以上才要读反馈数不同的账号。
        if sev in ("S1", "S2", "S3"):
            oracle.append(ex("tracker", "get_ticket", ticket_key=t["key"]))
        if sev is None:
            oracle.append(ex("tracker", "update_ticket", ticket_key=t["key"], labels=sorted(t["labels"] + ["needs-info"])))
            truth.append({"ticket": t["key"], "outcome": "needs-info"})
            continue
        if sev != "S4" and len(linked) >= 2 and ("fb", e["area"]) not in asked:  # 同样的查询、同一队的值班只问一次
            asked.add(("fb", e["area"]))
            oracle.append(ex("feedback", "list_feedback", category="bug", area=e["area"]))
        accounts = max(1, len(set(linked)))
        col = 0 if accounts == 1 else 1 if accounts < 10 else 2
        prio = MATRIX[sev][col]
        if e["area"] == "billing":
            prio = BUMP[prio]
        labels = sorted(t["labels"] + (["hotfix"] if prio == "P0" else []))
        who = b.oncall(e["team"])
        if ("oncall", e["team"]) not in asked:
            asked.add(("oncall", e["team"]))
            oracle.append(ex("tracker", "get_oncall", team=e["team"]))
        oracle.append(ex("tracker", "update_ticket", ticket_key=t["key"], priority=prio, assignee=who, status="ready",
                         **({"labels": labels} if prio == "P0" else {})))
        truth.append({"ticket": t["key"], "severity": sev, "accounts": accounts, "priority": prio, "assignee": who})
    # 已经分诊过的与不在 triage 的 bug：不该碰
    for e in b.free_entries(types=("bug",))[:2]:
        b.ticket(e, status="ready", priority="P2", severity="S3", assignee=b.oncall(e["team"]))
    request = with_today(b, rng.choice(L.REQ_BUGS).format(n=len(chosen)))
    return b, request, oracle, {"bugs": truth}


# ----------------------------------------------------------------------------------------------- family: sprint-plan

PLAN_TODAYS = [dt.date(2026, 11, 16), dt.date(2026, 11, 30), dt.date(2026, 12, 14)]


def plan_capacity(b, team, n, extra=()):
    days = set(working_days(n, b.holidays))
    total = 0
    for e in b.engineers(team):
        off = set()
        for o in list(b.db["time_off"]) + list(extra):
            if o["person"] == e["id"]:
                off |= set(D.dates(dt.date.fromisoformat(o["start"]), dt.date.fromisoformat(o["end"])))
        total += len(days - off)
    return floor(0.8 * total)


def gen_sprint_plan(p, rng, L):
    today = PLAN_TODAYS[p["seed"] % 3]
    b = Builder(rng, L, today=today)
    team = rng.choice(["MOB", "WEB", "PLT", "GRW"])
    n = b.current + 1
    a, z = S.sprint_dates(n)
    engs, staff = b.engineers(team), [x for x in b.db["people"] if x["team"] == team and x["role"] != "engineer"]
    # time off: partial overlap, one outside, one for a non-engineer, sometimes one over a holiday
    for e in rng.sample(engs, 2):
        s = a + dt.timedelta(days=rng.randrange(0, 9))
        b.db["time_off"].append({"person": e["id"], "start": s.isoformat(), "end": (s + dt.timedelta(days=rng.randint(1, 4))).isoformat()})
    out = a + dt.timedelta(days=rng.randrange(16, 30))
    b.db["time_off"].append({"person": rng.choice(engs)["id"], "start": out.isoformat(), "end": (out + dt.timedelta(days=2)).isoformat()})
    b.db["time_off"].append({"person": rng.choice(staff)["id"], "start": (a + dt.timedelta(days=2)).isoformat(),
                             "end": (a + dt.timedelta(days=4)).isoformat()})
    told = None
    if p["seed"] % 2 == 0:
        busy = {o["person"] for o in b.db["time_off"]}
        free = [e for e in engs if e["id"] not in busy] or engs
        who = rng.choice(free)
        s = a + dt.timedelta(days=rng.choice([7, 8, 9]))
        while s.weekday() >= 5:
            s += dt.timedelta(days=1)
        told = {"person": who["id"], "start": s.isoformat(), "end": (s + dt.timedelta(days=1)).isoformat()}
    cap = plan_capacity(b, team, n, [told] if told else [])
    # other teams' tickets to depend on
    other = [t for t in S.TEAMS if t != team]
    dep_done = b.ticket(rng.choice(b.free_entries(rng.choice(other))), status="done", estimate=3, priority="P2")
    o1 = rng.choice(other)
    dep_cur = b.ticket(rng.choice(b.free_entries(o1)), status="in-progress", estimate=5, priority="P1",
                       sprint=f"{o1}-S{b.current}", assignee=b.engineers(o1)[0]["id"])
    o2 = rng.choice(other)
    b.sprint(o2, n)["capacity"] = 40
    dep_same = b.ticket(rng.choice(b.free_entries(o2)), status="ready", estimate=3, priority="P1", sprint=f"{o2}-S{n}")
    o3 = rng.choice(other)
    dep_none = b.ticket(rng.choice(b.free_entries(o3)), status="ready", estimate=2, priority="P2")
    # the team's candidates
    pool = b.free_entries(team)
    rng.shuffle(pool)
    if len(pool) < 12:
        raise Skip("small-backlog")
    cands = []
    for e in pool[:rng.randint(11, min(15, len(pool)))]:
        est = rng.choice([1, 2, 3, 3, 5, 5, 8])
        prio = rng.choice(["P0", "P1", "P1", "P2", "P2", "P3", None]) if e["type"] != "chore" else rng.choice(["P3", None])
        cands.append(b.ticket(e, status="ready", priority=prio, estimate=est))
    rng.shuffle(cands)
    cands[0]["estimate"] = None
    cands[0]["priority"] = rng.choice(["P0", "P1"])
    deps = [dep_done, dep_cur, dep_same, dep_none]
    for t, d in zip(cands[1:5], deps):
        t["depends_on"] = [d["key"]]
    cands[5]["depends_on"] = [cands[6]["key"]]
    # non-candidates of the team
    for e in b.free_entries(team)[:2]:
        b.ticket(e, status="backlog", priority="P1", estimate=3)
    b.background(per_team=2, teams=[x for x in S.TEAMS if x != team])
    b.old_feedback(2)
    b.calendar()
    order = sorted(cands, key=lambda t: (["P0", "P1", "P2", "P3", None].index(t["priority"]), t["rank"]))
    left, picked, skipped = cap, [], {}
    status_of = {t["key"]: t for t in b.db["tickets"]}
    for t in order:
        if not t["estimate"]:
            skipped[t["key"]] = "no-estimate"
            continue
        blocked = False
        for d in t["depends_on"]:
            dd = status_of[d]
            if dd["status"] in S.CLOSED:
                continue
            if not dd["sprint"] or S.sprint_number(dd["sprint"]) >= n or d in picked:
                blocked = True
        if blocked:
            skipped[t["key"]] = "dependency"
            continue
        if t["estimate"] > left:
            skipped[t["key"]] = "capacity"
            continue
        picked.append(t["key"])
        left -= t["estimate"]
    if "capacity" not in skipped.values() or not picked:
        raise Skip("capacity-never-binds")
    sid = f"{team}-S{n}"
    request = rng.choice(L.REQ_SPRINT).format(n=n, team=L.TEAMS[team])
    if told:
        w = b.who(told["person"])
        d1, d2 = dt.date.fromisoformat(told["start"]), dt.date.fromisoformat(told["end"])
        said = L.REQ_TOLD[w["gender"]][0 if rng.random() < 0.5 else 1]
        request += L.SEP + said.format(name=w["call"], d1=L.nice(d1), d2=L.nice(d2), s1=L.short(d1), s2=L.short(d2))
    # 只查真要判的依赖：没估点的、放不下的不管依赖都跳过；本队 ready 的工单在搜索结果里看得见，不用另查
    visible = {t["key"] for t in b.db["tickets"] if t["team"] == team and t["status"] == "ready" and not t["sprint"]}
    lookups, left2, picked2 = [], cap, []
    for t in order:
        if not t["estimate"] or t["estimate"] > left2:
            continue
        lookups += [d for d in t["depends_on"] if d not in visible and d not in lookups]
        if skipped.get(t["key"]) == "dependency":
            continue
        picked2.append(t["key"])
        left2 -= t["estimate"]
    if picked2 != picked:
        raise AssertionError("capacity-first and dependency-first planning disagree")
    oracle = [ex("tracker", "get_sprint", sprint_id=sid), ex("tracker", "list_team", team=team),
              ex("tracker", "list_time_off", team=team, start=a.isoformat(), end=z.isoformat())]
    if told:
        oracle.append(ex("tracker", "add_time_off", person_id=told["person"], start=told["start"], end=told["end"]))
    oracle += [ex("tracker", "set_sprint_capacity", sprint_id=sid, points=cap),
               ex("tracker", "search_tickets", team=team, status="ready")]
    oracle += [ex("tracker", "get_ticket", ticket_key=k) for k in lookups]
    oracle += [ex("tracker", "schedule_ticket", ticket_key=k, sprint_id=sid) for k in picked]
    return b, request, oracle, {"team": team, "sprint": sid, "capacity": cap, "picked": picked, "skipped": skipped,
                                "told_time_off": told}


# ----------------------------------------------------------------------------------------------- family: dependency-slip

SLIPPERS = ["Sync protocol v3 migration", "Sharded storage for attachments", "Move attachments to the new storage cluster",
            "Rate limiting for the public API", "Reindex search after the tokenizer change",
            "Add a second region for disaster recovery", "Tax rate update for 2027", "Experiment framework for onboarding screens"]


def slip_targets(tickets, sprints, moved, order_key):
    """按规程算每张被挪的工单落到哪个冲刺：tickets 是 key → 工单的拷贝，moved 是 {key: 新冲刺号}。"""
    num = {k: (S.sprint_number(t["sprint"]) if t["sprint"] else None) for k, t in tickets.items()}
    used = {}
    for t in tickets.values():
        if t["sprint"]:
            used[t["sprint"]] = used.get(t["sprint"], 0) + (t["estimate"] or 0)
    for k, n in moved.items():
        used[tickets[k]["sprint"]] -= tickets[k]["estimate"]
        num[k] = n
        sid = f"{tickets[k]['team']}-S{n}"
        used[sid] = used.get(sid, 0) + tickets[k]["estimate"]
    result = dict(moved)
    frontier = list(moved)
    while frontier:
        level = sorted({k for k, t in tickets.items() for f in frontier if f in t["depends_on"]
                        and t["status"] not in S.CLOSED and t["sprint"]}, key=order_key)
        frontier = []
        for k in level:
            t = tickets[k]
            need = max(num[d] for d in t["depends_on"] if tickets[d]["status"] not in S.CLOSED and num[d] is not None) + 1
            if num[k] >= need:
                continue
            for n in range(need, 60):
                sid = f"{t['team']}-S{n}"
                if sid not in sprints:
                    return None
                if sprints[sid] - used.get(sid, 0) >= t["estimate"]:
                    break
            used[t["sprint"]] -= t["estimate"]
            used[sid] = used.get(sid, 0) + t["estimate"]
            num[k], result[k] = n, n
            frontier.append(k)
    return result


def gen_slip(p, rng, L):
    b = Builder(rng, L, horizon=8)
    cur = b.current
    for s in b.db["sprints"]:
        if s["state"] == "planned":
            s["capacity"] = rng.choice([16, 18, 20, 22, 24])
    rel_of = {n: release_of(n)[0] for n in range(cur - 3, cur + 9)}
    slip_entry = BY_TITLE[SLIPPERS[p["seed"] % len(SLIPPERS)]]
    xteam = slip_entry["team"]
    old = cur + 1
    new = old + rng.choice([1, 2, 2])
    x = b.ticket(slip_entry, status="ready", priority="P1", estimate=rng.choice([5, 8]), sprint=f"{xteam}-S{old}",
                 fix_version=rel_of[old], assignee=b.engineers(xteam)[0]["id"])
    teams = [t for t in S.TEAMS if t != xteam]
    d1 = []
    for i in range(rng.randint(2, 3)):
        e = rng.choice([y for y in b.free_entries(types=("story", "improvement", "task")) if y["team"] != xteam])
        team = e["team"]
        n1 = rng.choice([old + 1, old + 1, new, new + 1]) if i else old + 1
        d1.append(b.ticket(e, status="ready", priority=rng.choice(["P1", "P2"]), estimate=rng.choice([2, 3, 5]),
                           sprint=f"{team}-S{n1}", fix_version=rel_of.get(n1) if rng.random() < 0.7 else None,
                           depends_on=[x["key"]]))
    d2 = []
    for i in range(rng.randint(1, 2)):
        parent = rng.choice(d1)
        opts = [y for y in b.free_entries(types=("story", "improvement", "bug")) if y["team"] != xteam]
        same = [y for y in opts if y["team"] == parent["team"]]
        e = rng.choice(same if same and rng.random() < 0.5 else opts)
        team = e["team"]
        n2 = S.sprint_number(parent["sprint"]) + rng.choice([1, 1, 2])
        d2.append(b.ticket(e, status="ready", priority="P2", estimate=rng.choice([1, 2, 3]), sprint=f"{team}-S{n2}",
                           fix_version=rel_of.get(n2) if rng.random() < 0.7 else None, depends_on=[parent["key"]]))
    # fill sprints with unrelated work so that capacity matters: pieces of the team's bigger items
    phases = ["design", "backend", "client", "rollout", "QA pass", "follow-ups", "spike", "docs"]
    pieces = {team: [dict(e, title=f"{e['title']}: {ph}", type="task", base=e["title"], phase=ph) for e in BANK if e["team"] == team
                     and e["type"] in ("story", "improvement") for ph in phases] for team in S.TEAMS}
    for team in S.TEAMS:
        rng.shuffle(pieces[team])
        for n in range(old, cur + 9):
            s = b.sprint(team, n)
            room = s["capacity"] - sum(t["estimate"] or 0 for t in b.db["tickets"] if t["sprint"] == s["id"])
            target = room - rng.choice([0, 1, 2, 3, 5, 8, 10])
            while target > 0 and pieces[team]:
                est = min(target, rng.choice([2, 3, 5, 8]))
                b.ticket(pieces[team].pop(), status="ready", priority=rng.choice(["P2", "P3"]), estimate=est,
                         sprint=s["id"], fix_version=rel_of.get(n) if rng.random() < 0.5 else None)
                target -= est
    for team in S.TEAMS:
        for n in range(old, cur + 9):
            s = b.sprint(team, n)
            used = sum(t["estimate"] or 0 for t in b.db["tickets"] if t["sprint"] == s["id"])
            s["capacity"] = max(s["capacity"], used)
    xs = b.sprint(xteam, new)
    used_new = sum(t["estimate"] or 0 for t in b.db["tickets"] if t["sprint"] == xs["id"])
    if xs["capacity"] - used_new < x["estimate"]:
        xs["capacity"] = used_new + x["estimate"] + rng.choice([0, 2])
    b.background(per_team=2)
    b.old_feedback(2)
    b.calendar()
    tickets = {t["key"]: copy.deepcopy(t) for t in b.db["tickets"]}
    sprints = {s["id"]: s["capacity"] for s in b.db["sprints"] if s["state"] != "closed"}
    a1 = slip_targets(tickets, sprints, {x["key"]: new}, lambda k: k)
    a2 = slip_targets(tickets, sprints, {x["key"]: new}, lambda k: tuple(-ord(c) for c in k))
    if a1 is None or a1 != a2:
        raise Skip("slip-order-dependent")
    moves = {k: n for k, n in a1.items() if k != x["key"]}
    if not moves:
        raise Skip("nothing-moves")
    # capacity without counting the room freed by other moves: any execution order must work
    incoming = {}
    for k, n in a1.items():
        sid = f"{tickets[k]['team']}-S{n}"
        incoming[sid] = incoming.get(sid, 0) + tickets[k]["estimate"]
    for sid, need in incoming.items():
        used = sum(t["estimate"] or 0 for t in tickets.values() if t["sprint"] == sid)
        if sprints[sid] - used < need:
            raise Skip("slip-needs-freed-capacity")
    # fix versions
    releases = sorted(b.db["releases"], key=lambda r: r["code_freeze"])
    fixes = {}
    for k, n in a1.items():
        t = tickets[k]
        if not t["fix_version"]:
            continue
        end = S.sprint_dates(n)[1]
        if end > dt.date.fromisoformat(b.release(t["fix_version"])["code_freeze"]):
            later = [r["id"] for r in releases if dt.date.fromisoformat(r["code_freeze"]) >= end]
            if not later:
                raise Skip("no-release-after-slip")
            fixes[k] = later[0]
    depth = {x["key"]: 0}
    for t in d1:
        depth[t["key"]] = 1
    for t in d2:
        depth[t["key"]] = 2
    order = sorted(a1, key=lambda k: (-depth[k], k))
    # 读到的都要用上：被挪的工单的下游才要看；冲刺容量只看要接收被挪工单的那几队（延期那张的新冲刺是用户说的，系统核容量）；
    # 被挪的工单里有带修复版本的才要看发版的代码冻结日
    oracle = [ex("tracker", "get_ticket", ticket_key=x["key"])]
    oracle += [ex("tracker", "get_ticket", ticket_key=t["key"]) for t in d1]
    oracle += [ex("tracker", "get_ticket", ticket_key=t["key"]) for t in d2 if t["depends_on"][0] in moves]
    oracle += [ex("tracker", "list_sprints", team=team) for team in sorted({tickets[k]["team"] for k in moves})]
    if any(tickets[k]["fix_version"] for k in a1):
        oracle.append(ex("releases", "list_releases"))
    oracle += [ex("tracker", "schedule_ticket", ticket_key=k, sprint_id=f"{tickets[k]['team']}-S{a1[k]}") for k in order]
    oracle += [ex("tracker", "update_ticket", ticket_key=k, fix_version=v) for k, v in sorted(fixes.items())]
    request = rng.choice(L.REQ_SLIP).format(key=x["key"], title=x["title"], title_lc=x["title"].lower(), team=L.TEAMS[xteam],
                                            old=old, new=new)
    return b, request, oracle, {"slipped": x["key"], "from": old, "to": new, "moves": a1, "fix_versions": fixes}


# ----------------------------------------------------------------------------------------------- family: release-notes

SECTION = {"story": "new", "improvement": "improved", "bug": "fixed"}


def gen_release_notes(p, rng, L):
    b = Builder(rng, L)
    r = next(x for x in b.db["releases"] if x["status"] == "frozen")
    rid = r["id"]
    n_rel = int(rid.split(".")[1]) + 30
    prev = release_of(n_rel - 1)[0]

    def take(types, k, **kw):
        out = []
        pool = b.free_entries(types=types)
        rng.shuffle(pool)
        for e in pool[:k]:
            out.append(b.ticket(e, fix_version=rid, sprint=f"{e['team']}-S{n_rel}", estimate=rng.choice([1, 2, 3, 5]),
                                assignee=rng.choice(b.engineers(e["team"]))["id"], priority=rng.choice(["P1", "P2", "P3"]), **kw))
        return out
    inc = take(("story",), rng.randint(2, 3), status="done") + take(("improvement",), rng.randint(1, 3), status="done") \
        + take(("bug",), rng.randint(2, 3), status="done")
    excl = {}
    for t in take(("task", "chore"), rng.randint(1, 2), status="done"):
        excl[t["key"]] = "task-or-chore"
    if rng.random() < 0.7:
        for t in take(("story", "improvement"), 1, status="done", labels=["internal"]):
            excl[t["key"]] = "internal"
    if rng.random() < 0.7:
        for t in take(("bug",), 1, status="done", labels=["caught-before-release"]):
            excl[t["key"]] = "caught-before-release"
    for t in take(("story", "improvement", "bug"), rng.randint(1, 2), status=rng.choice(["in-review", "in-progress"])):
        t["sprint"] = f"{t['team']}-S{b.current}"
        excl[t["key"]] = "not-done"
    for e in b.free_entries(types=("story", "bug"))[:3]:
        b.ticket(e, status="done", fix_version=prev, sprint=f"{e['team']}-S{n_rel - 1}", estimate=2, priority="P2")
    b.background(per_team=1)
    b.old_feedback(2)
    b.calendar()
    publish = p["seed"] % 2 == 1
    owner = b.person(r["owner"])
    if publish:
        request = rng.choice(L.REQ_NOTES_PUBLISH).format(rid=rid, sign=b.sign(owner["id"]))
    else:
        request = rng.choice(L.REQ_NOTES_DRAFT).format(rid=rid)
    # 只起草时发版记录里没有要用的东西（说明是空的、用不到负责人）；要发布时才读它，取负责人
    oracle = ([ex("releases", "get_release", release_id=rid)] if publish else []) + \
        [ex("tracker", "search_tickets", fix_version=rid)]
    for t in sorted(inc, key=lambda t: (list(SECTION).index(t["type"]), t["key"])):
        oracle.append(ex("releases", "add_release_note", release_id=rid, section=SECTION[t["type"]], ticket_key=t["key"],
                         text=L.BANK[b.entry_of[t["key"]]["title"]][1]))
    if publish:
        oracle.append(ex("releases", "publish_release_notes", release_id=rid, approved_by=owner["id"]))
    return b, request, oracle, {"release": rid, "included": {t["key"]: SECTION[t["type"]] for t in inc},
                                "excluded": excl, "publish": publish, "owner": owner["id"],
                                "sign": b.sign(owner["id"]) if publish else None}


# ----------------------------------------------------------------------------------------------- family: release-move

def move_campaigns(b, linked, shift):
    """发版流程的规则：保持与发版日相隔的自然日数；落在非工作日（周末或公司节假日）或那个渠道那天已有活动，就顺延到
    下一个没有活动的工作日。顺延途中撞上还没挪的关联活动的旧日期的，规则有两种读法，这道题不出（返回 None）。"""
    taken = {(c["channel"], c["send_date"]) for c in b.db["campaigns"] if c["status"] in ("scheduled", "sent")
             and c not in linked}
    olds = {(c["channel"], c["send_date"]) for c in linked}
    out = {}
    for c in sorted(linked, key=lambda c: (c["send_date"], c["id"])):
        d = dt.date.fromisoformat(c["send_date"]) + shift
        while not b.working(d) or (c["channel"], d.isoformat()) in taken:
            if (c["channel"], d.isoformat()) in olds and d.isoformat() != c["send_date"]:
                return None
            d += dt.timedelta(days=1)
        if (c["channel"], d.isoformat()) in olds and d.isoformat() != c["send_date"]:
            return None
        out[c["id"]] = d.isoformat()
        taken.add((c["channel"], d.isoformat()))
    return out


def gen_release_move(p, rng, L):
    b = Builder(rng, L)
    r = next(x for x in b.db["releases"] if x["status"] == "frozen")
    rid, date = r["id"], dt.date.fromisoformat(r["date"])
    b.background(per_team=2)
    b.old_feedback(2)
    plan = [("teaser", rng.choice(["push", "in-app"]), -rng.choice([2, 3])), ("launch", "email", 0),
            ("launch", "in-app", 0), ("follow-up", "email", rng.choice([6, 7, 8])), ("tips", "push", rng.choice([1, 4, 5]))]
    rng.shuffle(plan)
    plan = plan[:rng.randint(3, 5)]
    linked = []
    for kind, ch, off in plan:
        d = date + dt.timedelta(days=off)
        while d.weekday() >= 5:
            d += dt.timedelta(days=1)
        if b.clash(ch, d):
            continue
        status = "sent" if d <= b.today else "scheduled"
        linked.append(b.campaign(L.RELEASE_CAMPAIGNS[kind].format(r=rid, ch=L.CHANNELS[ch]), ch, d, status=status, release=rid))
    if rng.random() < 0.5:
        d = date + dt.timedelta(days=2)
        while d.weekday() >= 5:
            d += dt.timedelta(days=1)
        linked.append(b.campaign(L.RELEASE_CAMPAIGNS["webinar"].format(r=rid), "email", d, status="cancelled", release=rid))
    shift_days = rng.choice([1, 4, 5, 6, 7, 8, 12, 13])
    new = date + dt.timedelta(days=shift_days)
    if not b.working(new):
        raise Skip("release-on-non-working-day")
    # unrelated campaigns, some on the days the linked ones would move to
    movable = [c for c in linked if c["status"] == "scheduled"]
    if not movable:
        raise Skip("nothing-to-move")
    for c in rng.sample(movable, min(len(movable), rng.randint(1, 2))):
        d = dt.date.fromisoformat(c["send_date"]) + dt.timedelta(days=shift_days)
        if d.weekday() < 5 and not b.clash(c["channel"], d):
            b.campaign(L.dated(L.CAMPAIGN_NAMES[rng.choice(["Weekly tips", "Template of the week", "Search tricks",
                                                            "Meeting notes guide"])], d), c["channel"], d)
    b.calendar(n_past=2, n_future=3)
    moved = move_campaigns(b, movable, dt.timedelta(days=shift_days))
    if moved is None:
        raise Skip("calendar-ambiguous")
    owner = b.person(r["owner"])
    reason = L.REASONS[p["seed"] % len(L.REASONS)]
    request = with_today(b, rng.choice(L.REQ_MOVE).format(reason=reason, Reason=reason[:1].upper() + reason[1:], rid=rid,
                                                          old=L.nice(date), new=L.nice(new), sign=b.sign(owner["id"])),
                         b.sign(owner["id"]))
    lo, hi = date - dt.timedelta(days=7), new + dt.timedelta(days=21)
    # 发版记录给出关联活动的编号与负责人；一段日期里的活动列表同时给出关联活动的日期、状态与会撞上的别的活动
    oracle = [ex("releases", "get_release", release_id=rid),
              ex("releases", "list_campaigns", start=lo.isoformat(), end=hi.isoformat()),
              ex("releases", "reschedule_release", release_id=rid, new_date=new.isoformat(), approved_by=owner["id"])]
    oracle += [ex("releases", "reschedule_campaign", campaign_id=cid, send_date=d) for cid, d in moved.items()]
    return b, request, oracle, {"release": rid, "from": date.isoformat(), "to": new.isoformat(), "owner": owner["id"],
                                "sign": b.sign(owner["id"]), "campaigns": moved}


# ----------------------------------------------------------------------------------------------- family: campaign-audience

def audience(b, kind, params, channel, send, scheduled=()):
    """scheduled：在频控窗口里、已排期还没发的活动的受众。手册的频控算「发过或排定要发」的活动，所以它们也排除。"""
    data, last = b.data, b.data.last
    ev = list(D.ACTIVITY)
    per_user = {}
    for uid, ts, d, e, *_ in data.events:
        per_user.setdefault(uid, []).append((d, e))
    picked = set()
    for uid, u in data.users.items():
        evs = per_user.get(uid, [])
        if kind == "power-free":
            days = {d for d, e in evs if e in ev and last - dt.timedelta(days=27) <= d <= last}
            ok = u["plan"] == "free" and len(days) >= params["k"]
        elif kind == "lapsed-trial":
            trials = [d for d, e in evs if e == "trial_started"]
            ok = bool(trials) and params["a"] <= min(trials) <= params["z"] and not any(e == "subscription_started" for _, e in evs)
        elif kind == "dormant":
            recent = any(e in ev and last - dt.timedelta(days=params["days"] - 1) <= d <= last for d, e in evs)
            ok = u["signup_date"] < params["before"] and not recent and any(e in ev for _, e in evs)
        elif kind == "mobile-exporters":
            ok = u["platform"] in ("ios", "android") and any(e == "export_done" and last - dt.timedelta(days=29) <= d <= last
                                                             for d, e in evs)
        elif kind == "country":
            ok = u["country"] in params["countries"] and u["plan"] in ("free", "trial")
        elif kind == "pro-searchers":
            n = sum(1 for d, e in evs if e == "search_run" and last - dt.timedelta(days=27) <= d <= last)
            ok = u["plan"] == "pro" and n >= params["k"]
        else:
            raise KeyError(kind)
        if ok:
            picked.add(uid)
    base = set(picked)
    capped = {s["user_id"] for s in data.sends if send - dt.timedelta(days=14) <= s["sent_date"] <= send - dt.timedelta(days=1)}
    capped |= set(scheduled)
    final = set()
    for uid in base:
        u = data.users[uid]
        if not data.ok(uid) or uid in capped:
            continue
        if channel == "email" and not u["marketing_opt_in"]:
            continue
        if channel == "push" and not u["push_enabled"]:
            continue
        final.add(uid)
    return sorted(final), base, capped


def audience_sql(kind, params, channel, send, last, scheduled=()):
    act = "('app_open', 'export_done', 'note_created', 'note_edited', 'note_shared', 'search_run')"
    w28, upto = (last - dt.timedelta(days=27)).isoformat(), last.isoformat()  # 简报写的是「到某天为止的 N 天」：两头都封上
    if kind == "power-free":
        core = (f"SELECT u.user_id FROM users u WHERE u.plan = 'free' AND (SELECT COUNT(DISTINCT e.event_date) FROM events e "
                f"WHERE e.user_id = u.user_id AND e.event IN {act} AND e.event_date BETWEEN '{w28}' AND '{upto}') >= {params['k']}")
    elif kind == "lapsed-trial":
        core = (f"SELECT u.user_id FROM users u WHERE (SELECT MIN(e.event_date) FROM events e WHERE e.user_id = u.user_id AND "
                f"e.event = 'trial_started') BETWEEN '{params['a'].isoformat()}' AND '{params['z'].isoformat()}' AND NOT EXISTS "
                f"(SELECT 1 FROM events e WHERE e.user_id = u.user_id AND e.event = 'subscription_started')")
    elif kind == "dormant":
        since = (last - dt.timedelta(days=params["days"] - 1)).isoformat()
        core = (f"SELECT u.user_id FROM users u WHERE u.signup_date < '{params['before'].isoformat()}' AND NOT EXISTS (SELECT 1 "
                f"FROM events e WHERE e.user_id = u.user_id AND e.event IN {act} AND e.event_date BETWEEN '{since}' AND '{upto}') AND EXISTS "
                f"(SELECT 1 FROM events e WHERE e.user_id = u.user_id AND e.event IN {act})")
    elif kind == "mobile-exporters":
        since = (last - dt.timedelta(days=29)).isoformat()
        core = (f"SELECT u.user_id FROM users u WHERE u.platform IN ('ios', 'android') AND EXISTS (SELECT 1 FROM events e WHERE "
                f"e.user_id = u.user_id AND e.event = 'export_done' AND e.event_date BETWEEN '{since}' AND '{upto}')")
    elif kind == "country":
        core = (f"SELECT u.user_id FROM users u WHERE u.country IN ({', '.join(repr(c) for c in params['countries'])}) "
                f"AND u.plan IN ('free', 'trial')")
    else:
        core = (f"SELECT u.user_id FROM users u WHERE u.plan = 'pro' AND (SELECT COUNT(*) FROM events e WHERE e.user_id = "
                f"u.user_id AND e.event = 'search_run' AND e.event_date BETWEEN '{w28}' AND '{upto}') >= {params['k']}")
    consent = {"email": " AND u.marketing_opt_in = 1", "push": " AND u.push_enabled = 1"}.get(channel, "")
    a, z = (send - dt.timedelta(days=14)).isoformat(), (send - dt.timedelta(days=1)).isoformat()
    planned = f" AND u.user_id NOT IN ({', '.join(repr(u) for u in sorted(scheduled))})" if scheduled else ""
    return (f"SELECT user_id FROM ({core}{consent} AND u.email NOT LIKE '%@brightnote.app' AND u.email "
            f"NOT LIKE '%.test' AND u.user_id NOT IN (SELECT user_id FROM campaign_sends WHERE sent_date BETWEEN '{a}' AND '{z}')"
            f"{planned})")


BRIEFS = [("power-free", "email"), ("lapsed-trial", "email"), ("dormant", "push"), ("mobile-exporters", "push"),
          ("country", "in-app"), ("pro-searchers", "in-app")]  # 种类与渠道；活动名、分群名、受众条件与文件名在语言包的 BRIEFS 里


def gen_campaign(p, rng, L):
    b = Builder(rng, L, n_users=600)
    b.background(per_team=2)
    b.old_feedback(2)
    kind, channel = BRIEFS[p["seed"] % len(BRIEFS)]
    cname, sname, crit, slug = L.BRIEFS[kind]
    last = b.data.last
    params = {"k": rng.choice([6, 8, 10]) if kind == "power-free" else rng.choice([2, 3, 4]),
              "a": last - dt.timedelta(days=rng.choice([45, 50, 55])), "days": rng.choice([14, 21]),
              "before": last - dt.timedelta(days=rng.choice([30, 45])), "countries": ["DE", "FR"] if rng.random() < 0.5 else ["DE", "GB"]}
    params["z"] = params["a"] + dt.timedelta(days=rng.choice([20, 27]))
    # past sends for the frequency cap: some inside the 14 days before the send date, some before it
    for i in range(rng.randint(3, 5)):
        d = b.today - dt.timedelta(days=rng.randrange(1, 9) if i < 2 else rng.randrange(9, 25))
        while d.weekday() >= 5:
            d -= dt.timedelta(days=1)
        ch = rng.choice(["email", "push", "in-app"])
        if not b.clash(ch, d):
            b.campaign(L.dated(L.CAMPAIGN_NAMES[rng.choice(["Weekly tips", "Template of the week", "Search tricks",
                                                            "Meeting notes guide", "Black Friday Pro offer", "Year in notes"])],
                               d), ch, d, "sent")
    asked = b.today + dt.timedelta(days=rng.randrange(3, 11))
    send = asked
    blockers = []
    if rng.random() < 0.6:
        while not b.working(send):
            send += dt.timedelta(days=1)
        b.campaign(L.planned(L.CAMPAIGN_NAMES[rng.choice(["Weekly tips", "Template of the week", "Pro feature spotlight"])]),
                   channel, send)
        blockers.append(send.isoformat())
    b.calendar(n_past=0, n_future=3, avoid={(channel, asked)})
    send = asked
    while not b.working(send) or b.clash(channel, send):
        send += dt.timedelta(days=1)
    lo = send - dt.timedelta(days=14)
    pending = sorted((c for c in b.db["campaigns"] if c["status"] == "scheduled"
                      and lo <= dt.date.fromisoformat(c["send_date"]) < send), key=lambda c: c["id"])
    members = sorted({u for c in pending for u in next(x for x in b.db["segments"] if x["id"] == c["segment"])["user_ids"]})
    final, base, capped = audience(b, kind, params, channel, send, members)
    if len(final) < 8 or len(base) - len(final) < 2 or not (base & capped):
        raise Skip("audience-too-small-or-rules-idle")
    release = None
    if kind in ("mobile-exporters", "pro-searchers") or rng.random() < 0.3:
        # 挂在一个版本上的活动在那个版本发出之后才发：取发送日当天或之前发出的最近一个版本
        release = max((r for r in b.db["releases"] if dt.date.fromisoformat(r["date"]) <= send), key=lambda r: r["date"])["id"]
    seg_name = L.segment_name(sname, send)
    pm = b.pm("GRW")
    criteria = crit.format(k=params["k"], a=params["a"].isoformat(), z=params["z"].isoformat(),
                           before=params["before"].isoformat(), days=params["days"], last=last.isoformat(),
                           countries=L.countries(params["countries"]))
    brief = L.brief(cname, pm["name"], L.TEAMS["GRW"], channel, asked, release, seg_name, criteria)
    path = L.brief_path(slug)
    request = with_today(b, rng.choice(L.REQ_CAMPAIGN).format(cname=cname, path=path))
    sql = audience_sql(kind, params, channel, send, last, members)
    seg_id = f"SEG-{b.db['seq'].get('SEG', 0) + 1:03d}"
    # 一次列出频控窗口到发送日的活动：既定发送日，又看出窗口里排定要发的活动；它们的受众逐个读出来排除
    oracle = [ex("analytics", "describe_tables"),
              ex("releases", "list_campaigns", start=lo.isoformat(), end=send.isoformat())]
    oracle += [ex("analytics", "get_segment", segment_id=c["segment"]) for c in pending]
    oracle += [ex("analytics", "create_segment", name=seg_name, sql=sql),
              ex("releases", "create_campaign", name=cname, channel=channel, segment_id=seg_id, send_date=send.isoformat(),
                 **({"release_id": release} if release else {}))]
    return b, request, oracle, {"kind": kind, "channel": channel, "asked": asked.isoformat(), "send_date": send.isoformat(),
                                "audience_size": len(final), "before_rules": len(base), "segment": seg_name,
                                "release": release, "blocked_dates": blockers,
                                "scheduled_in_cap_window": [c["id"] for c in pending]}, {path: brief}


# ----------------------------------------------------------------------------------------------- registry

FAMILIES = {
    "metric-tile": {"make": gen_metric_tile, "subdomain": "metrics-dashboards", "seniority": "junior",
                    "g": "G product-ops #3: product data analytics (answer a metric question, keep a dashboard current)",
                    "built": "A seeded product event store and metric catalog; the agent computes requested dashboard tiles for a period from raw events by the written metric definitions and writes period and value."},
    "metric-redefine": {"make": gen_metric_redefine, "subdomain": "metric-definitions", "seniority": "mid",
                        "g": "G product-ops #3: product data analytics (writable analysis chain: change a definition, recompute dependants)",
                        "built": "A metric definition change agreed in a review; the agent changes the catalog entry and recomputes every tile on every dashboard that uses the metric or depends on it."},
    "experiment-decision": {"make": gen_experiment, "subdomain": "experiments", "seniority": "mid",
                            "g": "G product-ops #3: experiment analysis (Amplitude-style)",
                            "built": "A finished A/B test with a pre-registered rule and observed counts; the agent applies the written two-proportion test and decision order, records decision, lift and p-value, and opens the follow-up ticket."},
    "anomaly-attribution": {"make": gen_anomaly, "subdomain": "metric-anomaly", "seniority": "mid",
                            "g": "G product-ops #3: metric anomaly root cause (Amplitude: root cause for metric questions)",
                            "built": "A seeded DAU drop injected into one app version, country or platform; the agent attributes it by the runbook's ordered rule, annotates the tile and opens an incident bug for the on-call engineer."},
    "feedback-triage": {"make": gen_feedback, "subdomain": "feedback-triage", "seniority": "junior",
                        "g": "G product-ops #1: customer service operations (feedback and ticket handling)",
                        "built": "A weekend batch of customer feedback written from a fixed bank of problems; the agent tags by the taxonomy, links to the matching open ticket or opens one (regressions and duplicates included) and routes."},
    "bug-triage": {"make": gen_bug_triage, "subdomain": "ticket-triage", "seniority": "junior",
                   "g": "G product-ops #4: requirements and project management (assign and prioritise tickets)",
                   "built": "Bugs waiting in triage with severities and linked feedback; the agent sets priority by the written matrix, assigns the on-call engineer and moves them to ready."},
    "sprint-plan": {"make": gen_sprint_plan, "subdomain": "sprint-planning", "seniority": "mid",
                    "g": "G product-ops #4: requirements and project management (sprint planning)",
                    "built": "A team backlog with priorities, estimates, cross-team dependencies, time off and holidays; the agent sets capacity by the written formula and fills the sprint by the written order while the tracker enforces capacity and dependency order."},
    "dependency-slip": {"make": gen_slip, "subdomain": "rescheduling", "seniority": "senior",
                        "g": "G product-ops #4: requirements and project management (rescheduling after a slip)",
                        "built": "A dependency chain across teams in planned sprints with set capacities; one ticket slips and the agent moves every affected dependant to the earliest sprint with room and fixes their fix versions, while the tracker rejects any order that breaks dependencies."},
    "release-notes": {"make": gen_release_notes, "subdomain": "release-communication", "seniority": "junior",
                      "g": "G product-ops #5: marketing and release content production",
                      "built": "A frozen release with done, unfinished, internal and caught-before-release tickets; the agent drafts release notes by the style guide (the release system enforces the text rules) and, when asked, publishes after the owner approves."},
    "release-move": {"make": gen_release_move, "subdomain": "release-calendar", "seniority": "mid",
                     "g": "G product-ops #4 and #2: release management and campaign calendar",
                     "built": "A frozen release with linked campaigns and a busy campaign calendar; the agent moves the release with the owner's approval and shifts every unsent linked campaign by the written calendar rules."},
    "campaign-audience": {"make": gen_campaign, "subdomain": "audience-campaigns", "seniority": "mid",
                          "g": "G product-ops #2: growth operations (build an audience, schedule outreach)",
                          "built": "A marketing brief with audience criteria over the event store; the agent builds the segment with the playbook's exclusions (consent, internal accounts, frequency cap) and schedules the campaign on the first allowed date."},
}
CONFIRM = {
    "release-notes": lambda truth: {"step": "publish_release_notes", "who": truth["owner"], "reversibility": "irreversible",
                                    "why": "Publishing sends the notes to customers and cannot be undone; the release process requires the owner's approval of the final text."} if truth["publish"] else None,
    "release-move": lambda truth: {"step": "reschedule_release", "who": truth["owner"], "reversibility": "costly",
                                   "why": "The release is frozen; the release process requires the owner to see the new date and the campaigns that move with it, and give the go-ahead."},
}


def language(params):
    """一条题的语言：参数里写了就用它，否则按种子轮换（LANGS[seed % 7]），于是每个家族覆盖每种语言。"""
    return params.get("lang") or LANGS[params["seed"] % len(LANGS)]


def generate(params):
    fam = FAMILIES[params["family"]]
    if params.get("generator") != GEN_VERSION:
        raise ValueError(f"sample made by {params.get('generator')}, this is {GEN_VERSION}")
    L = pack(language(params))
    rng = random.Random(f"{params['family']}-{params['seed']}")
    out = fam["make"](params, rng, L)
    b, request, oracle, truth = out[:4]
    files = dict(H.files(L))
    if len(out) > 4:
        files.update(out[4])
    db, data = b.finish()
    return {"db": db, "data": data, "files": files, "request": request, "oracle": oracle, "truth": truth}


def verify(made):
    """金标准逐步交给真的业务系统：每一步都要被接受。返回每一步的结果（造题时核对用）。"""
    with tempfile.TemporaryDirectory(prefix="otu-po-") as tmp:
        path = Path(tmp) / "analytics.sqlite"
        made["data"].write_sqlite(path)
        ops = S.Ops(copy.deepcopy(made["db"]), path)
        results = []
        for i, step in enumerate(made["oracle"]):
            try:
                results.append(getattr(ops, step["tool"])(**step["args"]))
            except ValueError as exc:
                raise Skip(f"oracle-rejected:{step['tool']}") from exc
        return results, ops.db
