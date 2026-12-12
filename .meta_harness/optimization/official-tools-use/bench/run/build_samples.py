"""从数据仓库钉住的那一版，按考卷建跑题用的样本文件与「型号 编号」清单（discover.sh 的两份输入）。

用法：python3 -I build_samples.py --out-dir <目录> [--split tuning] [--port 18774] [--model deepseek/deepseek-v4.1-flash]
      [--sets main,code,ask,tools,dynamic-workflow] [--name samples]
数据仓库的检出从 OMNE_BENCHMARKS_DIR 读，缺省是本仓库旁边的 ../omne-harness-benchmarks；先核它的 HEAD 等于
data-pin.json 钉住的提交（优化区 AGENTS「数据」）。不等就停：那个检出别的课题也在用，不替它切换，
另开一棵钉住的工作树：git -C <数据仓库> worktree add --detach <路径> <钉住的提交>，再用 OMNE_BENCHMARKS_DIR 指过去。

写出 <name>.jsonl（每行一条数据仓库的行，加上指到本机搜索桩的 web_search）与 <name>-pairs.txt。
搜索桩的端口要与 discover.sh 的 STUB_PORT 一致：两批并排跑各给一个端口，各建一份样本文件。
"""

import argparse
import gzip
import json
import os
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
TOPIC = HERE.parent.parent
REPO_ROOT = TOPIC.parents[2]
SETS = ("main", "code", "ask", "tools", "dynamic-workflow")


def main_checkout():
    """在 .worktrees/ 下的工作树里，「本仓库旁边」指主检出的旁边：从 git 的公共目录找主检出。"""
    out = subprocess.run(["git", "-C", str(TOPIC), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                         capture_output=True, text=True).stdout.strip()
    return pathlib.Path(out).parent if out else REPO_ROOT


def data_dir(pin):
    root = pathlib.Path(os.environ.get("OMNE_BENCHMARKS_DIR") or main_checkout().parent / "omne-harness-benchmarks")
    if not root.is_dir():
        sys.exit(f"no data checkout at {root}; set OMNE_BENCHMARKS_DIR")
    head = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    if head != pin["commit"]:
        sys.exit(f"{root} is at {head[:12] or '?'}, data-pin.json wants {pin['commit'][:12]}.\n"
                 f"  git -C {root} fetch origin && git -C {root} worktree add --detach <path> {pin['commit']}\n"
                 f"  then OMNE_BENCHMARKS_DIR=<path>")
    return root / pin["path"]


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out-dir", type=pathlib.Path, required=True)
    ap.add_argument("--split", default="tuning", choices=("tuning", "holdout"))
    ap.add_argument("--port", type=int, default=18774)
    ap.add_argument("--model", default="deepseek/deepseek-v4.1-flash")
    ap.add_argument("--sets", default=",".join(SETS))
    ap.add_argument("--name", default="samples")
    ap.add_argument("--exam", type=pathlib.Path, default=TOPIC / "rounds" / "r02" / "exam")
    args = ap.parse_args()
    pin = json.loads((TOPIC / "data-pin.json").read_text())
    data = data_dir(pin)
    rows = {}
    for path in sorted(data.rglob("*.jsonl.gz")):
        with gzip.open(path, "rt", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    row = json.loads(line)
                    rows[row["id"]] = row
    ids = []
    for name in args.sets.split(","):
        exam = args.exam / f"{name}-{args.split}.json"
        if not exam.exists():
            sys.exit(f"no exam file {exam}")
        ids += [i for i in json.loads(exam.read_text())["ids"] if i not in ids]
    missing = [i for i in ids if i not in rows]
    silent = [i for i in ids if i in rows and not (rows[i].get("request") or {}).get("text")]
    if missing or silent:
        sys.exit(f"exam ids not runnable: {len(missing)} missing from the data, {len(silent)} without an opening request; "
                 f"e.g. {(missing + silent)[:5]}")
    stub = {"engine": "SearXNG", "target": f"http://127.0.0.1:{args.port}/search"}
    args.out_dir.mkdir(parents=True, exist_ok=True)
    samples = args.out_dir / f"{args.name}.jsonl"
    pairs = args.out_dir / f"{args.name}-pairs.txt"
    samples.write_text("".join(json.dumps({**rows[i], "web_search": stub}, ensure_ascii=False) + "\n" for i in ids), encoding="utf-8")
    pairs.write_text("".join(f"{args.model} {i}\n" for i in ids), encoding="utf-8")
    print(json.dumps({"data": str(data), "commit": pin["commit"][:12], "split": args.split, "items": len(ids),
                      "port": args.port, "samples": str(samples), "pairs": str(pairs)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
