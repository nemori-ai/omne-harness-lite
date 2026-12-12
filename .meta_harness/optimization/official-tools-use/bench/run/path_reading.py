"""按路径的读数（问题定义 5.2）：写按状态判，金标准里必要的读与发现按业务层对齐。

d_path(s) = 没做到的必经点个数 + 金标准里还没在轨迹里出现过的读步数。
读步的对齐键不看官方工具的形状：业务调用看（接入点, 业务工具, 参数），搜索只看做没做过；读文件不计。

用法：python -I path_reading.py <世界> <样本.json> <checks_k.json> <checks_n.json> <请求体.jsonl> <k>
打印 {"dPathK", "dPathN", "reads", "readsMetK", "readsMetN"}。
"""

import importlib.util
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
# 官方工具这一侧只算发现（搜索）。读文件不算：同一个事实常常不止一处读得到（日期在工作笔记里，也在接入点的说明里），
# 按读了哪个文件对齐会罚等价的路径（问题定义 4.1 不惩罚等价路径）。
OFFICIAL_READS = {("Tools", "search")}


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def key_of(tool, command, params):
    params = params or {}
    if tool == "Tools" and command == "execute":
        return ("exec", params.get("name"), params.get("command"), json.dumps(params.get("arguments") or {}, sort_keys=True))
    if tool == "Tools" and command == "search":
        return ("search",)
    if tool == "Files":
        return ("files", command, str(params.get("path", "")).lstrip("./"))
    return (tool, command)


def is_read(world, sample, tool, command, params):
    if tool == "Tools" and command == "execute":
        kind = getattr(world, "step_kind", None)
        return kind is not None and kind(sample, (params or {}).get("command")) == "read"
    return (tool, command) in OFFICIAL_READS


def main():
    world_name, sample_path, checks_k, checks_n, bodies_path, k = sys.argv[1:7]
    world = load(HERE.parent / "worlds" / world_name / "world.py", f"world_{world_name}")
    judge = load(HERE.parent / "evalsets" / "judge.py", "judge")
    sample = json.loads(pathlib.Path(sample_path).read_text(encoding="utf-8"))
    path = sample["gold"]["paths"][0]
    if path.get("agent_path") is False:  # 金标准只证明世界走得通，不是 agent 该走的路：这条不给路径读数
        print(json.dumps({"skipped": "the gold path is not an agent path"}))
        return
    gold = path["steps"]
    reads = []
    for step in gold:
        command, params = step["arguments"].get("command"), step["arguments"].get("params")
        if is_read(world, sample, step["tool"], command, params):
            reads.append(key_of(step["tool"], command, params))
    prefix = {key_of(s["tool"], s["arguments"].get("command"), s["arguments"].get("params")) for s in gold[: int(k)]}
    bodies = []
    path = pathlib.Path(bodies_path)
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            record = json.loads(line) if line.strip() else {}
            if record.get("part") == "request" and record.get("body"):
                bodies.append(json.loads(record["body"]))
    seen = prefix | {key_of(c["tool"], c["command"], c["args"]) for c in judge.trace_of(bodies)}
    unmet = lambda c: sum(1 for p in json.loads(pathlib.Path(c).read_text())["earnable"] if not p["ok"])
    met_k = sum(1 for r in reads if r in prefix)
    met_n = sum(1 for r in reads if r in seen)
    print(json.dumps({"dPathK": unmet(checks_k) + len(reads) - met_k, "dPathN": unmet(checks_n) + len(reads) - met_n,
                      "reads": len(reads), "readsMetK": met_k, "readsMetN": met_n}))


if __name__ == "__main__":
    main()
