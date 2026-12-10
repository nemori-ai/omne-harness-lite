"""给标注子代理准备输入（标注指南「你拿到什么」）。在世界自己的 venv 里跑。

用法：python -I label_inputs.py <世界> <样本.jsonl> <输出目录>
写出：
- <输出目录>/world-<世界>.json：每个业务接入点在 harness 里的名字（mcp__<接入点>）、用途、每个工具的名字、说明与参数 schema（和 MCP 推出来的一样）；
- <输出目录>/workspaces/<编号>/：这条样本开始时 agent 的工作目录；
- <输出目录>/inputs.jsonl：每条一行，带来源的交代、用户场景、来源金标准、必经点与工作目录的位置。
状态目录不给标注者看：有的来源把答案键放在状态里。
"""

import importlib.util
import inspect
import json
import pathlib
import shutil
import sys
import tempfile

from mcp.server.mcpserver.utilities.func_metadata import func_metadata

HERE = pathlib.Path(__file__).resolve().parent


def load_world(name):
    spec = importlib.util.spec_from_file_location(f"world_{name}", HERE.parent / "worlds" / name / "world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def safe(sample_id):
    return sample_id.replace("/", "__")


def describe(live):
    out = {}
    for endpoint, spec in live.endpoints().items():
        tools = []
        for name, (fn, description) in spec["tools"].items():
            doc = inspect.getdoc(fn) or ""
            tools.append({"name": name, "description": description if len(doc) <= len(description or "") else doc,
                          "parameters": func_metadata(fn).arg_model.model_json_schema()})
        out[endpoint] = {"name_in_harness": f"mcp__{endpoint}", "purpose": spec["purpose"], "tools": tools}
    return out


def main():
    world_name, samples_path, out_dir = sys.argv[1], pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3])
    world = load_world(world_name)
    samples = [json.loads(l) for l in samples_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    samples = [s for s in samples if s["world"]["name"] == world_name]
    (out_dir / "workspaces").mkdir(parents=True, exist_ok=True)
    described = None
    with open(out_dir / f"inputs-{world_name}.jsonl", "w", encoding="utf-8") as out:
        for sample in samples:
            root = pathlib.Path(tempfile.mkdtemp(prefix="otu-label-"))
            try:
                state, workspace = root / "state", out_dir / "workspaces" / safe(sample["id"])
                shutil.rmtree(workspace, ignore_errors=True)
                world.build(sample, state, workspace)
                if described is None:
                    described = describe(world.open_live(sample, state))
                files = sorted(str(p.relative_to(workspace)) for p in workspace.rglob("*") if p.is_file())
                out.write(json.dumps({
                    "id": sample["id"], "language": sample["language"], "domain": sample["domain"], "subdomain": sample["subdomain"],
                    "task": {"request": sample.get("request"), "user_scenario": sample.get("user_scenario"),
                             "source_gold": sample.get("oracle"), "construction": sample.get("construction"),
                             "milestones": sample.get("dag")},
                    "world": {"name": world_name, "endpoints_file": f"world-{world_name}.json"},
                    "workspace": {"path": str(workspace), "files": files[:200], "file_count": len(files)},
                }, ensure_ascii=False, default=str) + "\n")
            finally:
                shutil.rmtree(root, ignore_errors=True)
    (out_dir / f"world-{world_name}.json").write_text(json.dumps(described or {}, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    print(json.dumps({"world": world_name, "samples": len(samples), "endpoints": sorted((described or {}).keys())}))


if __name__ == "__main__":
    main()
