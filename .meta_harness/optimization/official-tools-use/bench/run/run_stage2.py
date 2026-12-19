"""第 2 阶（台子 B + 台子 C）批量实跑调度器与统一判定器（run_stage2.py + judge_reopen.py 合套）。

保证：
1. 从钉住的数据集（data-pin.json）生成样本文件（重写 web_search 指向该臂独立 STUB_PORT），断点可续跑（已有 result.json 跳过）。
2. 支持 attended 与 unattended 同题双跑（输出目录区分 `<id>` 与 `<id>__unattended`），互不覆盖。
3. 实时统计所有已完成运行 `exchanges.jsonl` 中的上游 `cost` 总和，超过 `--max-usd` 自动停止派发新任务（[[live-spend-from-exchanges]]）。
"""

import argparse
import collections
import concurrent.futures
import gzip
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
TOPIC = HERE.parent.parent

CLIMB_MODELS = [
    "anthropic/claude-haiku-5.5",
    "openai/gpt-6.2-sol",
    "minimax/minimax-m4",
    "deepseek/deepseek-v4.1-flash",
]


def load_pinned_samples_by_id():
    pin = json.loads((TOPIC / "data-pin.json").read_text(encoding="utf-8"))
    bench_root = pathlib.Path(os.environ.get("OMNE_BENCHMARKS_DIR", "/Users/ec2-user/code/omne-harness-benchmarks-otu"))
    actual = subprocess.check_output(["git", "-C", str(bench_root), "rev-parse", "HEAD"], text=True).strip()
    if actual != pin["commit"]:
        raise SystemExit(f"Benchmark HEAD {actual} != pinned {pin['commit']}")
    data_dir = bench_root / pin["path"]
    manifest = json.loads((data_dir / "manifest.json").read_text(encoding="utf-8"))
    by_id = {}
    for rel, meta in sorted(manifest["files"].items()):
        if rel.startswith("bench-a/"):
            continue
        p = data_dir / rel
        raw = p.read_bytes()
        if hashlib.sha256(raw).hexdigest() != meta["sha256"]:
            raise SystemExit(f"SHA-256 mismatch on {rel}")
        with gzip.open(p, "rt", encoding="utf-8") as fh:
            for line in fh:
                if line.strip():
                    r = json.loads(line)
                    by_id[r["id"]] = r
    return by_id


def exchange_cost_of(run_dir: pathlib.Path) -> float:
    total = 0.0
    for fname in ("forwarded.jsonl", "exchanges.jsonl"):
        fpath = run_dir / fname
        if not fpath.exists():
            continue
        for line in fpath.read_text(encoding="utf-8", errors="replace").splitlines():
            if 'cost' not in line:
                continue
            try:
                rec = json.loads(line)
                if fname == "forwarded.jsonl" and rec.get("part") != "response":
                    continue
                body = rec.get("responseBody") or rec.get("body")
                if isinstance(body, str) and '"cost"' in body:
                    for chunk in body.splitlines():
                        s = chunk[5:].strip() if chunk.startswith("data:") else chunk.strip()
                        if not s or s == "[DONE]" or '"cost"' not in s:
                            continue
                        obj = json.loads(s)
                        usage = obj.get("usage") or (obj.get("response") or {}).get("usage") or {}
                        if usage.get("cost") is not None:
                            total += float(usage["cost"])
            except Exception:
                pass
        if total > 0:
            break
    return total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tree", required=True, help="Target OMNE worktree path (L_TREE)")
    ap.add_argument("--out", required=True, help="Output directory for this arm")
    ap.add_argument("--split", default="tuning", choices=["tuning", "holdout"])
    ap.add_argument("--stub-port", type=int, required=True)
    ap.add_argument("--models", default=",".join(CLIMB_MODELS))
    ap.add_argument("--parallel", type=int, default=4)
    ap.add_argument("--max-usd", type=float, default=18.0)
    ap.add_argument("--benches", default="b,c", help="Comma-separated: b,c")
    ap.add_argument("--chains", default="", help="Optional comma-separated Bench C chain filter")
    ap.add_argument("--only-ids", default="", help="Optional comma-separated sample id filter")
    args = ap.parse_args()

    tree = pathlib.Path(args.tree).resolve()
    out_dir = pathlib.Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    models = [m.strip() for m in args.models.split(",") if m.strip()]
    wanted_benches = {x.strip() for x in args.benches.split(",")}

    exam_dir = TOPIC / "rounds/reopen-r1/exam"
    bb = json.loads((exam_dir / f"bench-b-{args.split}.json").read_text(encoding="utf-8"))
    bc = json.loads((exam_dir / f"bench-c-{args.split}.json").read_text(encoding="utf-8"))
    by_id = load_pinned_samples_by_id()

    # 写出带本臂专属搜索桩端口的 samples.jsonl
    needed_ids = set()
    jobs = []
    if "b" in wanted_benches:
        for sid in bb["ids"]:
            needed_ids.add(sid)
            for m in models:
                jobs.append({"bench": "B", "model": m, "id": sid, "attendance": "attended", "n": bb["step_cap"], "tag": sid})
    wanted_chains = {x.strip() for x in args.chains.split(",") if x.strip()}
    wanted_ids = {x.strip() for x in args.only_ids.split(",") if x.strip()}
    if "c" in wanted_benches:
        for cfg in bc["configs"]:
            if wanted_chains and cfg.get("chain") not in wanted_chains:
                continue
            if wanted_ids and cfg["id"] not in wanted_ids:
                continue
            sid = cfg["id"]
            att = cfg["attendance"]
            needed_ids.add(sid)
            tag = sid if att == "attended" else f"{sid}__unattended"
            for m in models:
                jobs.append({"bench": "C", "chain": cfg["chain"], "model": m, "id": sid, "attendance": att, "n": bc["step_cap"], "tag": tag})

    samples_path = out_dir / "samples.jsonl"
    with open(samples_path, "w", encoding="utf-8") as sf:
        for sid in sorted(needed_ids):
            row = dict(by_id[sid])
            row["web_search"] = {"engine": "SearXNG", "target": f"http://127.0.0.1:{args.stub_port}/search"}
            sf.write(json.dumps(row, ensure_ascii=False) + "\n")

    # 启动本臂本地搜索桩
    search_table = out_dir / "search-table.json"
    search_table.write_text('{"answers": [], "default": []}\n', encoding="utf-8")
    stub_proc = subprocess.Popen(
        [sys.executable, "-I", str(HERE / "search_stub.py"), str(args.stub_port), str(search_table), str(out_dir / "search-requests.jsonl")],
        stdout=open(out_dir / "search-stub.log", "w"),
        stderr=subprocess.STDOUT,
    )
    time.sleep(0.6)

    lock = threading.Lock()
    # 先统计已有已完成运行的实付美元
    initial_spent = sum(exchange_cost_of(p.parent) for p in out_dir.glob("*/*/result.json"))
    state = {
        "spent_usd": round(initial_spent, 6),
        "planned": len(jobs),
        "completed": 0,
        "skipped": 0,
        "failed_rc": 0,
        "aborted_by_cap": False,
        "started_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }

    def save_state():
        (out_dir / "stage2-status.json").write_text(json.dumps(state, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    save_state()

    def run_job(job):
        m = job["model"]
        tag = job["tag"]
        slug = tag.replace("/", "_").replace("#", "_")
        rdir = out_dir / m.replace("/", "_") / slug
        if (rdir / "result.json").exists():
            with lock:
                state["skipped"] += 1
            return
        with lock:
            if state["spent_usd"] >= args.max_usd:
                state["aborted_by_cap"] = True
                return
        if rdir.exists():
            import shutil
            shutil.rmtree(rdir, ignore_errors=True)
        rdir.parent.mkdir(parents=True, exist_ok=True)

        env = {**os.environ, "L_TREE": str(tree)}
        cmd = [
            "node",
            str(HERE / "sample.mjs"),
            "--samples", str(samples_path),
            "--id", job["id"],
            "--model", m,
            "--mode", "live",
            "--n", str(job["n"]),
            "--effort", "high",
            "--attendance", job["attendance"],
            "--answer-asks",
            "--minutes", "15",
            "--out", str(rdir),
        ]
        log_file = out_dir / m.replace("/", "_") / f"{slug}.log"
        try:
            proc = subprocess.run(cmd, env=env, stdout=open(log_file, "w"), stderr=subprocess.STDOUT, timeout=1000)
            rc = proc.returncode
        except subprocess.TimeoutExpired:
            rc = 124

        c_usd = exchange_cost_of(rdir)
        # 在 result.json 中补记 bench / chain / tag / measured_cost 方便下游对账
        res_file = rdir / "result.json"
        if res_file.exists():
            try:
                rj = json.loads(res_file.read_text(encoding="utf-8"))
                rj["bench"] = job["bench"]
                rj["chain"] = job.get("chain")
                rj["tag"] = tag
                rj["exchangeCostUsd"] = round(c_usd, 6)
                res_file.write_text(json.dumps(rj, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
            except Exception:
                pass
        with lock:
            state["spent_usd"] = round(state["spent_usd"] + c_usd, 6)
            if rc == 0 and res_file.exists():
                state["completed"] += 1
            else:
                state["failed_rc"] += 1
            save_state()

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.parallel) as ex:
            list(ex.map(run_job, jobs))
    finally:
        stub_proc.terminate()
        state["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        save_state()
        print(json.dumps(state, ensure_ascii=False))


if __name__ == "__main__":
    main()
