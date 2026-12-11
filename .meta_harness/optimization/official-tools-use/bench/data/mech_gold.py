"""来源金标准是业务动作的世界，金标准路径机械地换成官方工具的调用（问题定义 15.3）。在世界自己的 venv 里跑。

每个接入点第一次用之前搜一次（`Tools` 的 `search`，查询就是接入点名，`limit` 1：大接入点的命令多，缺省 10 条会超出结果上限，台账 r00 第十节第 4 条），
之后每个业务动作一次 `Tools` 的 `execute`。来源动作没写接入点的，按工具名在世界的接入点里找唯一的那个。

用法：python -I mech_gold.py <世界> <样本.jsonl> <输出.jsonl>
来源金标准不是业务动作（写文件、补丁、脚本）的样本原样写出，路径留给标注者。
"""

import importlib.util
import json
import pathlib
import shlex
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


IGNORE_DIRS = {".git", "node_modules", "target", "logs", "__pycache__", ".venv", ".pytest_cache", ".gradle", "dbt_packages"}


def _text(path):
    data = path.read_bytes()
    if b"\0" in data:
        return None
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return None


def _files(root):
    out = {}
    for path in root.rglob("*"):
        rel = path.relative_to(root)
        if path.is_file() and not path.is_symlink() and not (set(rel.parts[:-1]) & IGNORE_DIRS):
            out[str(rel)] = path
    return out


def shell(script, intent):
    """Shell 的 execute 每次都要一行 intent（说明为什么调），没有就被拒，命令不跑。"""
    return {"tool": "Shell", "arguments": {"command": "execute", "intent": intent, "params": {"script": script}}}


def file_diff_path(world, sample):
    """写文件型来源（补丁、整个文件、发现单）：把来源的金标准在离线的工作目录上跑完，前后一比，
    每个变了的文本文件一次 Files.write，删掉的文件一次 Shell。二进制文件变了时，世界给了 GOLD_TAIL
    （如 dbt run）就忽略二进制、把它接在后面；没给就不生成，留给标注者。
    参考解里的命令（`{"op": "run", "argv", "touches"}`，如运维家族的 `stackctl start`）照次序接在文件之后各一次 Shell：
    命令起的服务、写的日志与发布目录不是文件差异能表达的，它碰到的路径（touches）也就不再按差异写。"""
    root = pathlib.Path(tempfile.mkdtemp(prefix="otu-mechf-"))
    try:
        state0, ws0 = root / "state0", root / "ws0"
        world.build(sample, state0, ws0)
        state, ws = root / "state", root / "ws"
        shutil.copytree(state0, state, symlinks=True)
        shutil.copytree(ws0, ws, symlinks=True)
        world.replay(sample, state, ws, max(1, len((sample.get("oracle") or {}).get("steps") or [1])))
        before, after = _files(ws0), _files(ws)
        steps, binary = [], []
        runs = [op for step in (sample.get("oracle") or {}).get("steps") or [] for op in step.get("ops") or []
                if op.get("op") == "run"]
        touched = [t.rstrip("/") for op in runs for t in op.get("touches") or []]
        by_command = lambda rel: any(rel == t or rel.startswith(t + "/") for t in touched)
        for rel in sorted(after):
            if by_command(rel):
                continue
            new = _text(after[rel])
            old = _text(before[rel]) if rel in before else None
            if rel in before and before[rel].read_bytes() == after[rel].read_bytes():
                continue
            if new is None:
                binary.append(rel)
                continue
            params = {"path": rel, "text": new, "mode": "replace" if rel in before else "create"}
            if rel not in before:
                params["parents"] = True
            steps.append({"tool": "Files", "arguments": {"command": "write", "params": params}})
        for rel in sorted(set(before) - set(after)):
            if by_command(rel):
                continue
            steps.append(shell(f"rm -f -- {shlex.quote(rel)}", f"Remove {rel}, which the fix deletes"))
        for rel in sorted(set(before) & set(after)):  # 只改了权限的文件（如把密钥改回 0600）：文件差异看不出，补一步 chmod
            mode0, mode1 = before[rel].stat().st_mode & 0o7777, after[rel].stat().st_mode & 0o7777
            if mode0 != mode1 and not by_command(rel):
                steps.append(shell(f"chmod {mode1:o} -- {shlex.quote(rel)}", f"Set the mode of {rel} to {mode1:o}"))
        for op in runs:
            argv = op["argv"][3:] if op["argv"][:2] == ["python3", "-c"] else op["argv"]  # 去掉 _run_op 的解释器垫片
            steps.append(shell(shlex.join(argv), f"Run {shlex.join(argv)} as the fix requires"))
        if binary:
            tail = getattr(world, "GOLD_TAIL", None)
            if tail is None:
                return None, binary
            steps += [shell(st["arguments"]["params"]["script"], f"Run {st['arguments']['params']['script']}")
                      if st["tool"] == "Shell" and not st["arguments"].get("intent") else st for st in tail]
        return steps, binary
    finally:
        if hasattr(world, "cleanup"):
            world.cleanup(sample, root / "ws")  # 离线跑参考解时起过的服务，删目录之前停掉
        shutil.rmtree(root, ignore_errors=True)


def main():
    world_name, samples_path, out_path = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]
    world = load_world(world_name)
    owners, made, kept = None, 0, 0
    with open(out_path, "w", encoding="utf-8") as out:
        for line in samples_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            sample = json.loads(line)
            kind = (sample.get("oracle") or {}).get("kind")
            if sample["world"]["name"] == world_name and kind == "actions":
                owners = owners or endpoint_index(world, sample)
                sample["gold"] = {"paths": [{"by": "mechanical", "steps": path_of(sample, owners)}]}
                made += 1
            elif sample["world"]["name"] == world_name and kind in ("solution", "patch"):
                steps, binary = file_diff_path(world, sample)
                if steps:
                    sample["gold"] = {"paths": [{"by": "mechanical-files", "steps": steps, "binary_ignored": binary}]}
                    made += 1
                else:
                    kept += 1
            else:
                kept += 1
            out.write(json.dumps(sample, ensure_ascii=False) + "\n")
    print(json.dumps({"world": world_name, "mechanical": made, "untouched": kept}))


if __name__ == "__main__":
    main()
