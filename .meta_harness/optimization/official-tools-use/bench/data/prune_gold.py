"""机械金标准路径里去掉两类明摆着多余的读（问题定义 4.1：最短路径；5.2：按路径的读数）。在世界自己的 venv 里跑。

来源的解法常带固定的翻页循环（AppWorld 翻满 10 页，空页之后照翻），也会把同一个调用读两遍。这里把来源动作逐个
直接作用到世界上（不经模型、不经 harness），记下每一步的输出与状态有没有变，然后只去掉：
- 翻页里第一个空页之后的空页：同一个接入点、同一个工具、参数只差翻页参数（page_index、page、offset、cursor、after、start），
  而前面已经有一页是空的。第一个空页留着：agent 靠它才知道列表到头了；
- 与前面某一步一字不差的读（同一个接入点、同一个工具、同样的参数），且两次之间状态没变。
空的读本身不去掉：查无此人（利益冲突检查里登记簿搜不到）正是要靠这一次读才知道的（标注批次指出过）。
另外按内容去掉标注审查后裁定多余的步（同目录 adjudication.json 的 drop_steps，例如来源金标准里查一个不存在的商品）。
状态变了的一步一律保留；读的结果拿去做了计算的也保留（不做「结果有没有被用到」的推断，那会误删求和、计数用到的读）。

用法：python -I prune_gold.py <世界> <样本.jsonl> <输出.jsonl>
"""

import hashlib
import importlib.util
import json
import pathlib
import shutil
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
EMPTY = ("[]", "{}", "", "null", "None", '""')
PAGING = ("page_index", "page", "offset", "cursor", "after", "start")
DROP_STEPS = json.loads((HERE / "adjudication.json").read_text(encoding="utf-8")).get("drop_steps", {})


def canonical(step):
    return json.dumps(step, ensure_ascii=False, sort_keys=True)


def load_world(name):
    spec = importlib.util.spec_from_file_location(f"world_{name}", HERE.parent / "worlds" / name / "world.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def state_hash(state):
    digest = hashlib.sha256()
    for path in sorted(p for p in pathlib.Path(state).rglob("*") if p.is_file() and p.name != "calls.jsonl"):
        digest.update(str(path.relative_to(state)).encode())
        digest.update(path.read_bytes())
    return digest.hexdigest()


def text_of(result):
    if isinstance(result, str):
        return result.strip()
    if hasattr(result, "model_dump"):
        result = result.model_dump(mode="json")
    try:
        return json.dumps(result, ensure_ascii=False, default=str, sort_keys=True)
    except Exception:
        return str(result)


def prune(world, sample):
    root = pathlib.Path(tempfile.mkdtemp(prefix="otu-prune-"))
    try:
        state, workspace = root / "state", root / "workspace"
        world.build(sample, state, workspace)
        live = world.open_live(sample, state)
        endpoints = live.endpoints()
        owners = {}
        for endpoint, spec in endpoints.items():
            for tool in spec["tools"]:
                owners.setdefault(tool, []).append(endpoint)
        keep, seen, before, empty_pages = [], {}, state_hash(state), set()
        for index, action in enumerate(sample["oracle"]["steps"]):
            endpoint = action.get("endpoint") or owners[action["tool"]][0]
            fn = endpoints[endpoint]["tools"][action["tool"]][0]
            try:
                output, failed = text_of(fn(**(action.get("args") or {}))), False
            except Exception as exc:  # 被业务系统拒绝的一步：不改状态，留着让标注与回放看到
                output, failed = f"ERROR {exc}", True
            live.save()
            after = state_hash(state)
            changed = after != before
            args = action.get("args") or {}
            key = (endpoint, action["tool"], json.dumps(args, sort_keys=True))
            page_key = (endpoint, action["tool"], json.dumps({k: v for k, v in args.items() if k not in PAGING}, sort_keys=True))
            empty = not changed and not failed and output in EMPTY
            later_empty_page = empty and any(k in args for k in PAGING) and page_key in empty_pages
            repeat = not changed and key in seen and seen[key] == before
            if changed or not (later_empty_page or repeat):
                keep.append(index)
            if empty and any(k in args for k in PAGING):
                empty_pages.add(page_key)
            seen[key] = after
            before = after
        return keep
    finally:
        shutil.rmtree(root, ignore_errors=True)


def main():
    world_name, samples_path, out_path = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]
    world = load_world(world_name)
    report = {"samples": 0, "steps_before": 0, "steps_after": 0}
    owners_cache = {}
    with open(out_path, "w", encoding="utf-8") as out:
        for line in samples_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            sample = json.loads(line)
            gold = (sample.get("gold") or {}).get("paths", [{}])[0]
            if sample["world"]["name"] == world_name and gold.get("by") == "mechanical":
                keep = set(prune(world, sample))
                actions = [a for i, a in enumerate(sample["oracle"]["steps"]) if i in keep]
                pruned = {**sample, "oracle": {**sample["oracle"], "steps": actions}}
                import mech_gold  # 同一套生成规则：每个接入点第一次用之前搜一次
                owners = owners_cache.get(world_name) or owners_cache.setdefault(world_name, mech_gold.endpoint_index(world, sample))
                steps = mech_gold.path_of(pruned, owners)
                unwanted = {canonical(x) for x in DROP_STEPS.get(sample["id"], [])}
                if unwanted:
                    found = {canonical(x) for x in steps} & unwanted
                    if found != unwanted:
                        raise SystemExit(f"{sample['id']}: adjudication.json 的 drop_steps 有步在路径里找不到，先核对")
                    steps = [x for x in steps if canonical(x) not in unwanted]
                report["samples"] += 1
                report["steps_before"] += len(gold["steps"])
                report["steps_after"] += len(steps)
                sample["gold"] = {"paths": [{"by": "mechanical-pruned", "steps": steps,
                                             "pruned_source_steps": sorted(set(range(len(sample["oracle"]["steps"]))) - keep)}]}
            out.write(json.dumps(sample, ensure_ascii=False) + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    sys.path.insert(0, str(HERE))
    main()
