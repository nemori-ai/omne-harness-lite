"""任务世界的命令行入口，跑题脚本经它建初始状态、判状态。

用法：
  python -I cli.py build  <世界> <样本.json> <状态目录> <工作目录>
  python -I cli.py checks <世界> <样本.json> <状态目录> <工作目录> <初始状态目录>
checks 打印 {"earnable": [...], "breakable": [...]}，每条带 ok，能挣的另带 cost。
样本带 variant（覆盖规格 6a 的变体）时，并进 variant_checks.py 的通用必经点。
"""

import importlib.util
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_world(name):
    return load(HERE / name / "world.py", f"world_{name}")


def checks(world, sample, state, workspace, state0):
    result = world.checks(sample, state, workspace, state0)
    if sample.get("variant"):
        extra = load(HERE / "variant_checks.py", "variant_checks").checks(sample, state, workspace, state0)
        result = {**result, "earnable": [*result["earnable"], *extra["earnable"]],
                  "breakable": [*result["breakable"], *extra["breakable"]]}
    return result


def world_fingerprint(name):
    """一个世界的代码指纹：世界目录下的文件（不含缓存）加上各世界共用的判分代码，按路径排好后的内容哈希。
    回放记下它，蒸馏拿现在的比：世界的判分改了，旧回放就看得出来（台账 r01 第 5 节）。"""
    import hashlib
    here = pathlib.Path(__file__).resolve().parent
    files = sorted(p for p in (here / name).rglob("*") if p.is_file() and "__pycache__" not in p.parts)
    files += [here / f for f in ("cli.py", "host.py", "variant_checks.py") if (here / f).exists()]
    digest = hashlib.sha256()
    for p in files:
        digest.update(str(p.relative_to(here)).encode())
        digest.update(b"\0")
        digest.update(p.read_bytes())
    return digest.hexdigest()[:16]


def main():
    if sys.argv[1] == "fingerprint":  # 不要样本：python cli.py fingerprint <世界>
        print(json.dumps({"world_hash": world_fingerprint(sys.argv[2])}))
        return
    verb, world_name, sample_path = sys.argv[1:4]
    world = load_world(world_name)
    sample = json.loads(pathlib.Path(sample_path).read_text(encoding="utf-8"))
    state, workspace = pathlib.Path(sys.argv[4]), pathlib.Path(sys.argv[5])
    if verb == "build":
        world.build(sample, state, workspace)
        print(json.dumps({"built": True}))
    elif verb == "checks":
        print(json.dumps(checks(world, sample, state, workspace, pathlib.Path(sys.argv[6])), ensure_ascii=False, default=str))
    elif verb == "resnapshot":  # 旋钮改过工作目录之后重照起点；世界没有这一步就什么也不做
        if hasattr(world, "resnapshot"):
            world.resnapshot(sample, state, workspace)
        print(json.dumps({"resnapshotted": hasattr(world, "resnapshot")}))
    elif verb == "cleanup":  # 停掉 agent 在工作目录里起的进程；世界没有这一步就什么也不做
        if hasattr(world, "cleanup"):
            world.cleanup(sample, workspace)
        print(json.dumps({"cleaned": hasattr(world, "cleanup")}))
    else:
        raise SystemExit(f"unknown verb {verb}")


if __name__ == "__main__":
    main()
