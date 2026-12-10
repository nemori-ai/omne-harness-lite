"""从各来源取候选样本，写成 <输出目录>/<来源>.candidates.jsonl 与 dropped.json。

用法：python -I collect.py <来源> <输出目录>
来源的转换在 sources/<来源>.py，每个只做格式转换；版本钉在各自模块里。
"""

import importlib.util
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent


def main():
    source, out_dir = sys.argv[1], pathlib.Path(sys.argv[2])
    spec = importlib.util.spec_from_file_location(f"source_{source}", HERE / "sources" / f"{source}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    samples, dropped = module.candidates()
    seen, unique = set(), []
    for sample in samples:
        if sample["id"] in seen:
            dropped["duplicate-id"] = dropped.get("duplicate-id", 0) + 1
            continue
        seen.add(sample["id"])
        unique.append(sample)
    out_dir.mkdir(parents=True, exist_ok=True)
    with open(out_dir / f"{source}.candidates.jsonl", "w", encoding="utf-8") as out:
        for sample in unique:
            out.write(json.dumps(sample, ensure_ascii=False, default=str) + "\n")
    (out_dir / f"{source}.dropped.json").write_text(json.dumps(dropped, indent=1), encoding="utf-8")
    print(json.dumps({"source": source, "candidates": len(unique), "dropped": dropped}))


if __name__ == "__main__":
    main()
