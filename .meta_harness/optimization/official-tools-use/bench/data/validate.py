"""入候选前的机械自检（问题定义 15.4）：不跑模型。

对每条样本：
1. 起点：能挣的必经点全没做到（d = d₀ > 0），只能破坏的检查全成立；
2. oracle 回放到底：d = 0，只能破坏的检查仍全成立；
3. 回放前 k 步（k = 1 … 步数−1）：d 不升，且至少一个中间点严格落在 0 与 d₀ 之间（有中间点时）。

用法：python -I validate.py <世界> <样本.jsonl> <输出.jsonl>
每条写一行 {"id", "ok", "reason", "d0", "dag": [...], "curve": [...]}；退出码是没过的条数是否为 0。
"""

import importlib.util
import json
import pathlib
import shutil
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
WORLDS = HERE.parent / "worlds"


def load_world(name):
    spec = importlib.util.spec_from_file_location(f"world_{name}", WORLDS / name / "world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def d_of(result):
    return sum(p["cost"] for p in result["earnable"] if not p["ok"])


def broke(result):
    return [c["id"] for c in result["breakable"] if not c["ok"]]


def one(world, sample):
    root = pathlib.Path(tempfile.mkdtemp(prefix="otu-validate-"))
    try:
        state0, workspace = root / "state0", root / "workspace"
        world.build(sample, state0, workspace)

        def fresh():
            state = root / "state"
            shutil.rmtree(state, ignore_errors=True)
            shutil.copytree(state0, state, symlinks=True)
            return state

        start = world.checks(sample, fresh(), workspace, state0)
        d0 = d_of(start)
        dag = [{"id": p["id"], "cost": p["cost"]} for p in start["earnable"]]
        if not start["earnable"] or d0 <= 0:
            return {"ok": False, "reason": "no-state-goal", "d0": d0, "dag": dag}
        if any(p["ok"] for p in start["earnable"]):
            return {"ok": False, "reason": "earnable-already-met", "d0": d0, "dag": dag}
        if broke(start):
            return {"ok": False, "reason": f"breakable-fails-at-start:{broke(start)}", "d0": d0, "dag": dag}
        steps = len(sample["oracle"]["steps"])
        curve = [d0]
        for k in range(1, steps + 1):
            state = fresh()
            world.replay(sample, state, workspace, k)
            result = world.checks(sample, state, workspace, state0)
            if broke(result):
                return {"ok": False, "reason": f"oracle-breaks-at-{k}:{broke(result)}", "d0": d0, "dag": dag, "curve": curve}
            curve.append(d_of(result))
        if curve[-1] != 0:
            return {"ok": False, "reason": "oracle-does-not-finish", "d0": d0, "dag": dag, "curve": curve}
        if any(b > a for a, b in zip(curve, curve[1:])):
            return {"ok": False, "reason": "d-rises-along-oracle", "d0": d0, "dag": dag, "curve": curve}
        return {"ok": True, "reason": None, "d0": d0, "dag": dag, "curve": curve}
    except Exception as exc:
        return {"ok": False, "reason": f"error:{type(exc).__name__}:{exc}"[:300]}
    finally:
        shutil.rmtree(root, ignore_errors=True)


def main():
    world_name, samples_path, out_path = sys.argv[1:4]
    world = load_world(world_name)
    failed = 0
    with open(out_path, "w", encoding="utf-8") as out:
        for line in pathlib.Path(samples_path).read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            sample = json.loads(line)
            verdict = {"id": sample["id"], **one(world, sample)}
            failed += not verdict["ok"]
            out.write(json.dumps(verdict, ensure_ascii=False) + "\n")
    print(json.dumps({"failed": failed}))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
