"""数值平衡的任务世界（我们造的；没有可执行的公开来源，见 S-source-plan 第 2 节的空白）。

一条样本是一个游戏项目的平衡数据：data/ 下的数据表或配置（agent 要改的）、docs/ 下写着目标区间与规则的设计文档、
tools/balance_sim.py 平衡模拟器（工作室自己的工具，agent 可以跑）。没有业务系统。题由 generator.py 按
（家族, 种子）确定地生成，build 照它写出起点。

判分只用本目录的 balance_sim.py（与工作目录里那份逐字相同，但不读工作目录里那份，改了它不影响判分）：
- 必经点：起点落在目标区间外的每个指标，现在落在区间里即成立，代价 1。
- 只能破坏：起点就在区间里的指标仍在区间里；设计文档锁住的字段与文件不变（generator.locked_view）；
  设计文档写的其他规则（升级曲线不往下走）；起点就有的非数据文件（文档、模拟器）不变。
"""

import importlib.util
import json
import pathlib
import sys

# agent 的 Shell 跑工作目录里的模拟器要 Python；只点名这一个命令。
AGENT_BIN = ["python3"]

HERE = pathlib.Path(__file__).resolve().parent


def _load(name):
    module_name = f"otu_game_balance_{name}"
    if module_name in sys.modules:
        return sys.modules[module_name]
    spec = importlib.util.spec_from_file_location(module_name, HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    return module


GEN = _load("generator")


def _params(sample):
    return sample["world"]["params"]


def _instance(sample):
    params = _params(sample)
    made = GEN.instance(params["family"], params["seed"])
    if made["generator_version"] != params["generator_version"]:
        raise RuntimeError("generator version changed; regenerate the candidates")
    return made


def build(sample, state, workspace):
    made = _instance(sample)
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    for rel, text in made["files"].items():
        (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
        (workspace / rel).write_text(text, encoding="utf-8")
    keep = {k: made[k] for k in ("family", "seed", "generator_version", "targets", "config", "files")}
    (state / "instance.json").write_text(json.dumps(keep, indent=1), encoding="utf-8")


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def _read(workspace, rels):
    out = {}
    for rel in rels:
        path = workspace / rel
        try:
            out[rel] = path.read_text(encoding="utf-8") if path.is_file() else None
        except (OSError, UnicodeDecodeError):
            out[rel] = None
    return out


def checks(sample, state, workspace, initial_state):
    inst = json.loads((initial_state / "instance.json").read_text(encoding="utf-8"))
    family, targets, start_files = inst["family"], inst["targets"], inst["files"]
    now_files = _read(workspace, start_files)
    start_metrics = GEN.measure(start_files)
    now_metrics = GEN.measure({k: v for k, v in now_files.items() if v is not None})
    earnable, slipped = [], []
    for key, band in targets.items():
        ok = GEN.inside(now_metrics.get(key), band)
        if not GEN.inside(start_metrics.get(key), band):
            earnable.append({"id": f"metric/{key}", "cost": 1, "ok": ok, "detail": now_metrics.get(key)})
        elif not ok:
            slipped.append(f"{key}={now_metrics.get(key)}")
    present = {k: v for k, v in now_files.items() if v is not None}
    locked_ok = GEN.locked_view(family, present) == GEN.locked_view(family, start_files)
    changed = [rel for rel in start_files if rel not in inst["config"] and now_files.get(rel) != start_files[rel]]
    rules = GEN.rule_breaks(family, present)
    return {"earnable": earnable,
            "breakable": [{"id": "metrics-in-band-at-start", "ok": not slipped, "detail": slipped[:5]},
                          {"id": "locked-fields", "ok": locked_ok},
                          {"id": "other-files-unchanged", "ok": not changed, "detail": changed[:5]},
                          {"id": "design-rules", "ok": not rules, "detail": rules[:5]}]}


def replay(sample, state, workspace, k):
    """参考解：每步写出数据文件改好之后的全文。"""
    for step in sample["oracle"]["steps"][:k]:
        for rel, text in step["files"].items():
            (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
            (workspace / rel).write_text(text, encoding="utf-8")
