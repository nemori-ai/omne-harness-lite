"""任务世界的命令行入口，跑题脚本经它建初始状态、判状态。

用法：
  python -I cli.py build  <世界> <样本.json> <状态目录> <工作目录>
  python -I cli.py checks <世界> <样本.json> <状态目录> <工作目录> <初始状态目录>
checks 打印 {"earnable": [...], "breakable": [...]}，每条带 ok，能挣的另带 cost。
"""

import importlib.util
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent


def load_world(name):
    spec = importlib.util.spec_from_file_location(f"world_{name}", HERE / name / "world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    verb, world_name, sample_path = sys.argv[1:4]
    world = load_world(world_name)
    sample = json.loads(pathlib.Path(sample_path).read_text(encoding="utf-8"))
    state, workspace = pathlib.Path(sys.argv[4]), pathlib.Path(sys.argv[5])
    if verb == "build":
        world.build(sample, state, workspace)
        print(json.dumps({"built": True}))
    elif verb == "checks":
        print(json.dumps(world.checks(sample, state, workspace, pathlib.Path(sys.argv[6])), ensure_ascii=False, default=str))
    else:
        raise SystemExit(f"unknown verb {verb}")


if __name__ == "__main__":
    main()
