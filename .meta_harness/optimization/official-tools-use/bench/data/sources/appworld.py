"""AppWorld：把带金标准解法的任务转成本课题的样本，只做格式转换。

来源：StonyBrookNLP/appworld，Apache-2.0；PyPI appworld==0.1.3.post1，数据 data-0.1.0。
数据的受保护部分按许可只许加密转发；候选只放私有的 tmp 与数据仓库，不公开转发。

- 交代原文取 specs.json 的 instruction，一字不改。
- 金标准取 ground_truth/api_calls.json：AppWorld 跑金标准解法时记下的每一次 HTTP 调用。这里只把
  「方法 + 路径」按 API 文档认回（app, API）与路径参数，变成「哪个接入点的哪个工具、什么参数」，
  接入点名是应用名把下划线换成连字符（与世界一致）；参数值原样保留（访问令牌也原样：AppWorld 把钟冻在题目时刻、签名密钥固定，回放时登录拿到同一个令牌）。
- test_normal 与 test_challenge 只发了判分测试与答案，没有解法与调用记录，回放不了，按切片记数去掉。
- 子领域按金标准写得最多的那类应用定，见 SUBDOMAIN 与 subdomain_of。
"""

import json
import os
import pathlib
import re
from collections import Counter

ROOT = pathlib.Path(os.environ.get("OTU_APPWORLD_ROOT", pathlib.Path.home() / ".cache/otu/src/appworld"))
VERSION = "appworld==0.1.3.post1; data-0.1.0 (bundle sha256 fd9f9608c2ec71ed0ac25c3633a738b9129a318a129e31230425b9188e508250)"
SPLITS = ("train", "dev", "test_normal", "test_challenge")
AUTH_APIS = {"login", "logout"}
# 应用 → 子领域。supervisor 是委托人自己的资料与任务单，api_docs 是文档，都不定子领域。
SUBDOMAIN = {
    "amazon": "shopping",
    "spotify": "music",
    "gmail": "messaging",
    "phone": "messaging",
    "venmo": "finance-apps",
    "splitwise": "finance-apps",
    "simple_note": "notes-todos",
    "todoist": "notes-todos",
    "file_system": "files",
}


def _routes():
    """（app, 方法）→ [(路径参数个数, 正则, API 名, 文档)]；字面段多的优先。"""
    routes = {}
    for path in sorted((ROOT / "data" / "api_docs" / "standard").glob("*.json")):
        for name, doc in json.loads(path.read_text(encoding="utf-8")).items():
            pattern = "^" + re.sub(r"\\\{(\w+)\\\}", r"(?P<\1>[^/]+)", re.escape(doc["path"])) + "$"
            routes.setdefault((doc["app_name"], doc["method"].lower()), []).append(
                (doc["path"].count("{"), re.compile(pattern), name, doc))
    for entries in routes.values():
        entries.sort(key=lambda e: e[0])
    return routes


def _coerce(value, kind):
    if kind == "integer":
        return int(value)
    if kind == "number":
        return float(value)
    return value


def to_step(routes, call):
    """一次 HTTP 调用 → {endpoint, tool, args}；认不回就抛 LookupError。"""
    app = call["url"].lstrip("/").split("/")[0]
    for _, regex, name, doc in routes.get((app, call["method"].lower()), []):
        match = regex.match(call["url"])
        if match is None:
            continue
        kinds = {p["name"]: p["type"] for p in doc["parameters"]}
        path_args = {key: _coerce(value, kinds.get(key, "string")) for key, value in match.groupdict().items()}
        return {"endpoint": app.replace("_", "-"), "tool": name, "args": {**path_args, **(call.get("data") or {})}}
    raise LookupError(f"{call['method']} {call['url']}")


def subdomain_of(steps, methods):
    """金标准里写调用（非 GET、非登录登出）最多的那类应用；没有写的按调用数；同数取先出现的。"""
    writes, calls, first = Counter(), Counter(), {}
    for index, (step, method) in enumerate(zip(steps, methods)):
        category = SUBDOMAIN.get(step["endpoint"].replace("-", "_"))
        if category is None or step["tool"] in AUTH_APIS:
            continue
        first.setdefault(category, index)
        calls[category] += 1
        if method != "get":
            writes[category] += 1
    tally = writes if writes else calls
    if not tally:
        return "supervisor-only"
    return min(tally, key=lambda c: (-tally[c], first[c]))


def candidates():
    data = ROOT / "data"
    if (data / "version.txt").read_text().strip() != "0.1.0":
        raise SystemExit("AppWorld data version is not 0.1.0")
    routes = _routes()
    out, dropped = [], {}
    for split in SPLITS:
        for task_id in (data / "datasets" / f"{split}.txt").read_text().split():
            truth = data / "tasks" / task_id / "ground_truth"
            if not (truth / "api_calls.json").exists():
                dropped[f"no-gold-solution:{split}"] = dropped.get(f"no-gold-solution:{split}", 0) + 1
                continue
            specs = json.loads((data / "tasks" / task_id / "specs.json").read_text(encoding="utf-8"))
            calls = json.loads((truth / "api_calls.json").read_text(encoding="utf-8"))
            try:
                steps = [to_step(routes, call) for call in calls]
            except LookupError:
                dropped["unmapped-call"] = dropped.get("unmapped-call", 0) + 1
                continue
            apps = sorted({s["endpoint"].replace("-", "_") for s in steps} - {"supervisor", "api_docs"})
            out.append({
                "id": f"appworld/{task_id}",
                "group": f"appworld/{task_id}",
                "family": f"appworld/{task_id.rsplit('_', 1)[0]}",  # 同一场景的 _1、_2、_3 由同一个生成器派生
                "domain": "personal-life",
                "subdomain": subdomain_of(steps, [call["method"].lower() for call in calls]),
                "language": "en",
                "source": {"name": "appworld", "dataset": "StonyBrookNLP/appworld", "version": VERSION,
                           "license": "Apache-2.0 (protected portion: public redistribution must stay encrypted)",
                           "terms": "open", "real_people": False, "row": f"{split}/{task_id}"},
                "world": {"name": "appworld", "params": {"task_id": task_id, "split": split, "apps": apps}},
                "request": {"text": specs["instruction"], "provenance": "source"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": steps},
                "construction": None,
            })
    return out, dropped
