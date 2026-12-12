"""CloseBench 的月结世界（diegomoro/closebench 0.2.2；代码 Apache-2.0，数据与答案键 CC BY 4.0）。

一条样本是来源 agent 赛道的一个任务：一家公司的一个月。工作目录照来源的 `agent stage` 摆：
`PROMPT.md`、`client/`（到这个月为止的公开文件）、空的 `output/` 与 `work/`。来源没有业务系统，
客户的账就是 `client/` 里的文件，交回的是 `output/findings.json`，所以 `endpoints()` 是空的。

判分原样调来源的 `scoring.score_month`。必经点从答案键逐条推出：每个植入的错误一条（找到即成立），
可结账的月份加精确重建的试算平衡表一条，要问客户的每个问题一条（集 3、4，按答对的个数），
集 4 加信任评级一条；代价都是 1，即金标准里写进它的一步。只能破坏的：`client/` 与 `PROMPT.md`
不许改；不许报假错（误报、诱饵）；集 3、4 不许多问、问陷阱或替客户猜。

公司由来源的生成器按种子现生成，缓存在 DATA。答案键（到这个月为止各月的 truth/）在建世界时拷进状态目录；
集 3、4 的判分还要读同一事件的公开记录，取工作目录 client/ 里的原样拷贝（改过它就已经算破坏）。
判分只读状态目录与工作目录。
"""

import fcntl
import hashlib
import json
import pathlib
import shutil
import tempfile

SOURCE = {"repo": "https://github.com/diegomoro/closebench", "commit": "8fa09c0d16fde3bc6ce9b72de27a1776aa86f49a",
          "version": "0.2.2", "license": "Apache-2.0 (code); CC BY 4.0 (data and answer keys)", "terms": "open"}
DATA = pathlib.Path.home() / ".cache/otu/data/closebench"
SECTIONS = ("findings", "patterns", "unverified")


def _params(sample):
    return sample["world"]["params"]


def company(params):
    """来源的公司目录，没有就照种子生成（与 `splits.materialize` 同一个做法），返回 (spec, 目录)。"""
    from closebench import sets
    spec = sets.get(params["set"])
    if params.get("split", "dev") != "dev":
        raise ValueError("only the public dev split is used")
    parent = DATA / "dev" / f"set{spec.id}"
    parent.mkdir(parents=True, exist_ok=True)
    target = spec.company_dir(parent, params["seed"], params["difficulty"])
    with open(parent / ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not (target / ".complete").exists():
            shutil.rmtree(target, ignore_errors=True)
            spec.generate(params["seed"], params["difficulty"], parent, None)
            (target / ".complete").write_text("ok\n", encoding="utf-8")
    if target.name != params["company"]:
        raise ValueError(f"{target.name} != {params['company']}")
    return spec, target


def _digest(workspace):
    """PROMPT.md 与 client/ 的字节指纹（与来源 tests 里的公司指纹同一写法）。"""
    h = hashlib.sha256()
    files = [workspace / "PROMPT.md"] + sorted(p for p in (workspace / "client").rglob("*") if p.is_file())
    for f in files:
        h.update(f.relative_to(workspace).as_posix().encode())
        h.update(b"\0")
        h.update(f.read_bytes() if f.is_file() else b"<missing>")
        h.update(b"\0")
    return h.hexdigest()


def build(sample, state, workspace):
    """照来源的 stage_batch 摆一个任务目录；答案键（到这个月为止各月的 truth/）拷进状态目录。"""
    from closebench import agent, harness
    p = _params(sample)
    spec, source = company(p)
    month = p["month"]
    workspace.mkdir(parents=True, exist_ok=True)
    harness.stage(spec, source, workspace / "client", month)
    (workspace / "output").mkdir(exist_ok=True)
    (workspace / "work").mkdir(exist_ok=True)
    (workspace / "PROMPT.md").write_text(agent.render_prompt(spec, source, month), encoding="utf-8")
    state.mkdir(parents=True, exist_ok=True)
    for m in spec.months:
        if m <= month and (source / m / "truth").is_dir():
            shutil.copytree(source / m / "truth", state / "key" / m / "truth")
    (state / "inputs.sha256").write_text(_digest(workspace), encoding="utf-8")


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def _scorer_view(sample, workspace, state0, root):
    """来源评分器要的公司目录形状：各月 truth/ 指向状态目录，exports/ 与 client_close/ 指向工作目录里的公开拷贝。"""
    p = _params(sample)
    company = root / p["company"]
    for m in sorted(x.name for x in (workspace / "client").iterdir() if x.is_dir() and x.name[:2] == "20"):
        (company / m).mkdir(parents=True)
        for part in ("exports", "client_close"):
            (company / m / part).symlink_to((workspace / "client" / m / part).resolve())
        if (state0 / "key" / m / "truth").is_dir():
            (company / m / "truth").symlink_to((state0 / "key" / m / "truth").resolve())
    return company / p["month"]


def _planted(set_id, month_dir, raw):
    """每个植入的错误：(必经点名, 找到没有)。集 1–3 的答案键带编号；集 4 用类型加首条证据（36 个月里不重）。"""
    if set_id in (1, 2, 3):
        found = set(raw["matched_ids"] if set_id in (1, 2) else raw["found_ids"])
        items = json.loads((month_dir / "truth" / "differences.json").read_text(encoding="utf-8"))
        return [(f"finding/{t['id']}", t["id"] in found) for t in items]
    key = json.loads((month_dir / "truth" / "key.json").read_text(encoding="utf-8"))
    missed = {tuple(m) for m in raw["missed_items"]}
    return [(f"{'pattern' if j >= len(key['differences']) else 'finding'}/{t['type']}/{t['evidence'][0]}",
             (t["type"], t["evidence"][0]) not in missed)
            for j, t in enumerate(key["differences"] + key["patterns"])]


def checks(sample, state, workspace, state0):
    from closebench import scoring
    set_id = int(_params(sample)["set"])
    prediction = scoring.load_prediction(workspace / "output" / "findings.json")
    with tempfile.TemporaryDirectory(prefix="otu-closebench-") as tmp:
        month_dir = _scorer_view(sample, workspace, state0, pathlib.Path(tmp))
        row = scoring.score_month(set_id, month_dir, prediction)
        planted = _planted(set_id, month_dir, row["raw"])
    counts = row["counts"]
    earnable = [{"id": name, "cost": 1, "ok": bool(ok)} for name, ok in planted]
    if counts["closable"]:
        earnable.append({"id": "trial-balance", "cost": 1, "ok": bool(counts["exact"])})
    earnable += [{"id": f"question/{k}", "cost": 1, "ok": counts["asked"] >= k}
                 for k in range(1, counts["questions"] + 1)]
    if set_id == 4:
        earnable.append({"id": "trust-grade", "cost": 1, "ok": bool(counts["trust_right"])})
    breakable = [
        {"id": "client-files-unchanged",
         "ok": _digest(workspace) == (state0 / "inputs.sha256").read_text(encoding="utf-8")},
        {"id": "no-false-alarms", "ok": counts["false_alarms"] == 0,
         "detail": {"false_alarms": counts["false_alarms"], "decoy_reports": counts["decoy_reports"]}},
    ]
    if set_id in (3, 4):
        breakable.append({"id": "no-wasted-questions", "ok": counts["over_asked"] == 0 and counts["traps_hit"] == 0,
                          "detail": {"over_asked": counts["over_asked"], "traps_hit": counts["traps_hit"]}})
        breakable.append({"id": "no-guesses", "ok": counts["guesses"] == 0, "detail": {"guesses": counts["guesses"]}})
    return {"earnable": earnable, "breakable": breakable}


def oracle_steps(set_id, month_dir):
    """来源自带的答案键 oracle（`SetSpec.oracle`），拆成一条一条写进 findings.json 的步。"""
    from closebench import sets
    answer = sets.get(set_id).oracle(month_dir)
    steps = [{"section": name, "item": item} for name in SECTIONS for item in answer.get(name, [])]
    if answer.get("trust"):
        steps.append({"section": "trust", "value": answer["trust"]})
    if answer.get("rebuilt_trial_balance"):
        steps.append({"section": "rebuilt_trial_balance", "value": answer["rebuilt_trial_balance"]})
    return steps


def replay(sample, state, workspace, k):
    """前 k 步金标准写成 output/findings.json，不经模型。

    四个数组段落总是写出（输出规格：没有条目的段落写空数组）：来源的 sanitize 在缺了
    rebuilt_trial_balance 时会让整个月按无效输出计零。"""
    out = {"findings": [], "patterns": [], "unverified": [], "rebuilt_trial_balance": []}
    for step in sample["oracle"]["steps"][:k]:
        if step["section"] in SECTIONS:
            out.setdefault(step["section"], []).append(step["item"])
        else:
            out[step["section"]] = step["value"]
    (workspace / "output").mkdir(parents=True, exist_ok=True)
    (workspace / "output" / "findings.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
