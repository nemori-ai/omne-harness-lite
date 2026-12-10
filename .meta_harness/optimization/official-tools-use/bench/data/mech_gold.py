"""来源金标准是业务动作的世界，金标准路径机械地换成官方工具的调用（问题定义 15.3）。在世界自己的 venv 里跑。

每个接入点第一次用之前搜一次（`Tools` 的 `search`，查询就是接入点名，`limit` 1：大接入点的命令多，缺省 10 条会超出结果上限，台账 r00 第十节第 4 条），
之后每个业务动作一次 `Tools` 的 `execute`。来源动作没写接入点的，按工具名在世界的接入点里找唯一的那个。

用法：python -I mech_gold.py <世界> <样本.jsonl> <输出.jsonl>
来源金标准不是业务动作（写文件、补丁、脚本）的样本原样写出，路径留给标注者。
"""

import importlib.util
import json
import pathlib
import shutil
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent


def load_world(name):
    spec = importlib.util.spec_from_file_location(f"world_{name}", HERE.parent / "worlds" / name / "world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def endpoint_index(world, sample):
    root = pathlib.Path(tempfile.mkdtemp(prefix="otu-mech-"))
    try:
        world.build(sample, root / "state", root / "workspace")
        endpoints = world.open_live(sample, root / "state").endpoints()
    finally:
        shutil.rmtree(root, ignore_errors=True)
    owners = {}
    for endpoint, spec in endpoints.items():
        for tool in spec["tools"]:
            owners.setdefault(tool, []).append(endpoint)
    return owners


def path_of(sample, owners):
    steps, searched = [], set()
    for action in sample["oracle"]["steps"]:
        endpoint = action.get("endpoint")
        if endpoint is None:
            found = owners.get(action["tool"], [])
            if len(found) != 1:
                raise ValueError(f"cannot place {action['tool']}: endpoints {found}")
            endpoint = found[0]
        if endpoint not in searched:
            steps.append({"tool": "Tools", "arguments": {"command": "search", "params": {"query": endpoint, "limit": 1}}})
            searched.add(endpoint)
        steps.append({"tool": "Tools", "arguments": {"command": "execute", "params": {
            "name": f"mcp__{endpoint}", "command": action["tool"], "arguments": action.get("args") or {}}}})
    return steps


def main():
    world_name, samples_path, out_path = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]
    world = load_world(world_name)
    owners, made, kept = None, 0, 0
    with open(out_path, "w", encoding="utf-8") as out:
        for line in samples_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            sample = json.loads(line)
            if sample["world"]["name"] == world_name and (sample.get("oracle") or {}).get("kind") == "actions":
                owners = owners or endpoint_index(world, sample)
                sample["gold"] = {"paths": [{"by": "mechanical", "steps": path_of(sample, owners)}]}
                made += 1
            else:
                kept += 1
            out.write(json.dumps(sample, ensure_ascii=False) + "\n")
    print(json.dumps({"world": world_name, "mechanical": made, "untouched": kept}))


if __name__ == "__main__":
    main()
