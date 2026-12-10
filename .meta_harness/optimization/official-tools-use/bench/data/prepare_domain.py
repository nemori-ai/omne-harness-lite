"""把一个领域挑出的样本准备成标注与回放的输入：标注输入、机械金标准、剪枝、分批，一步做完。

每个世界在自己的 venv（~/.cache/otu/venvs/<世界>）里跑 label_inputs、mech_gold 与 prune_gold；
金标准不是业务动作的世界（写文件、补丁、脚本）留给标注者写路径，这里只出输入。

用法：python3 -I prepare_domain.py <领域> <挑选结果.jsonl> <输出目录> [每批条数，缺省 20]
写出：<输出目录>/samples.jsonl（挑中的样本）、samples.ready.jsonl（带金标准的）、inputs-<世界>.jsonl、
world-<世界>.json、workspaces/、batch-<n>.json、batch-qa.json（随机两成）。
"""

import hashlib
import json
import os
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
VENVS = pathlib.Path(os.environ.get("OTU_VENVS", pathlib.Path.home() / ".cache/otu/venvs"))


def run(world, script, *args):
    python = VENVS / world / "bin" / "python"
    done = subprocess.run([str(python), "-I", str(HERE / script), *map(str, args)], capture_output=True, text=True)
    if done.returncode != 0:
        raise SystemExit(f"{script} for {world} failed:\n{done.stderr[-1500:]}")
    return done.stdout.strip().splitlines()[-1] if done.stdout.strip() else ""


def main():
    domain, selection, out = sys.argv[1], pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3])
    size = int(sys.argv[4]) if len(sys.argv) > 4 else 20
    out.mkdir(parents=True, exist_ok=True)
    rows = [json.loads(l) for l in selection.read_text(encoding="utf-8").splitlines() if l.strip()]
    rows = [r for r in rows if r["domain"] == domain]
    (out / "samples.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
    worlds = sorted({r["world"]["name"] for r in rows})
    current = out / "samples.jsonl"
    for world in worlds:
        print(world, run(world, "label_inputs.py", world, out / "samples.jsonl", out))
        mech = out / f"samples.mech-{world}.jsonl"
        print(world, run(world, "mech_gold.py", world, current, mech))
        pruned = out / f"samples.pruned-{world}.jsonl"
        print(world, run(world, "prune_gold.py", world, mech, pruned))
        current = pruned
    ready = [json.loads(l) for l in current.read_text(encoding="utf-8").splitlines() if l.strip()]
    (out / "samples.ready.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in ready), encoding="utf-8")
    gold = {r["id"]: r["gold"]["paths"][0]["steps"] for r in ready if r.get("gold")}
    batches = []
    for world in worlds:
        path = out / f"inputs-{world}.jsonl"
        lines = [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]
        with open(path, "w", encoding="utf-8") as handle:
            for line in lines:
                if line["id"] in gold:
                    line["gold_path_mechanical"] = gold[line["id"]]
                handle.write(json.dumps(line, ensure_ascii=False) + "\n")
        ids = [line["id"] for line in lines]
        for i in range(0, len(ids), size):
            batches.append({"world": world, "ids": ids[i:i + size],
                            "labels_only": all(x in gold for x in ids[i:i + size])})
    for n, batch in enumerate(batches, 1):
        (out / f"batch-{n}.json").write_text(json.dumps(batch), encoding="utf-8")
    everyone = [(b["world"], i) for b in batches for i in b["ids"]]
    qa = sorted(everyone, key=lambda x: hashlib.sha256(f"otu-qa|{x[1]}".encode()).hexdigest())[: max(1, len(everyone) // 5)]
    (out / "batch-qa.json").write_text(json.dumps({"worlds": sorted({w for w, _ in qa}), "ids": [i for _, i in qa],
                                                   "labels_only": all(i in gold for _, i in qa)}), encoding="utf-8")
    print(json.dumps({"domain": domain, "samples": len(rows), "with_gold": len(gold), "batches": len(batches), "qa": len(qa)}))


if __name__ == "__main__":
    main()
