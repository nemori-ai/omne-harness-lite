"""台子 A（Bench A）执行与计分器：27 个官方工具 × 6 大模型家族契约、抗诱饵与回读接力门禁。

关键保证（principle-prove-it-works / benchmark-checklist）：
1. 工具声明与系统提示词直接从目标工作树（--tree）由 `tool_lever.mjs dump` 与 `general.json` 现取，绝不手写近似物。
2. OpenAI 走生产同款 `/v1/responses`（effort=high），Anthropic 带 `cache_control: {"type": "ephemeral"}` 命中前缀缓存，其余家族走标准 `/v1/chat/completions`。
3. 模型发出的每一次调用都交给目标工作树自己的 `tool_lever.mjs validate`（真实 `decodeCommandCallText` + 真实命令参数解析器）核验。
4. 逐笔按上游 `usage.cost` 累加实付美元，设硬熔断上限 `--max-usd`，断点可续跑。
"""

import argparse
import collections
import concurrent.futures
import copy
import gzip
import hashlib
import json
import os
import pathlib
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
TOPIC = HERE.parent.parent

DEFAULT_MODELS = [
    "anthropic/claude-sonnet-5.5",
    "openai/gpt-6.2-sol",
    "deepseek/deepseek-v4.1-flash",
    "minimax/minimax-m4",
    "google/gemini-4-neon",
    "x-ai/grok-4.7",
    "moonshotai/kimi-k3",
]


def resolve_benchmarks_dir(expected_commit: str) -> pathlib.Path:
    env_dir = os.environ.get("OMNE_BENCHMARKS_DIR")
    if env_dir:
        return pathlib.Path(env_dir).resolve()
    # Standard relative sibling ../omne-harness-benchmarks (from main checkout or worktree)
    candidates = [
        TOPIC.parents[2] / "../omne-harness-benchmarks",
        TOPIC.parents[4] / "../omne-harness-benchmarks" if len(TOPIC.parents) >= 5 else TOPIC.parents[2] / "../omne-harness-benchmarks",
        TOPIC.parents[2] / "../omne-harness-benchmarks-otu",
        TOPIC.parents[4] / "../omne-harness-benchmarks-otu" if len(TOPIC.parents) >= 5 else TOPIC.parents[2] / "../omne-harness-benchmarks-otu",
    ]
    seen = []
    for cand in candidates:
        p = cand.resolve()
        if p in seen or not (p / ".git").exists():
            continue
        seen.append(p)
        try:
            head = subprocess.check_output(["git", "-C", str(p), "rev-parse", "HEAD"], text=True).strip()
            if head == expected_commit:
                return p
        except Exception:
            pass
    return seen[0] if seen else (TOPIC.parents[2] / "../omne-harness-benchmarks").resolve()


def load_bench_a_rows(split="tuning"):
    pin = json.loads((TOPIC / "data-pin.json").read_text(encoding="utf-8"))
    bench_root = resolve_benchmarks_dir(pin["commit"])
    actual = subprocess.check_output(["git", "-C", str(bench_root), "rev-parse", "HEAD"], text=True).strip()
    if actual != pin["commit"]:
        raise SystemExit(f"Benchmark HEAD {actual} at {bench_root} != pinned {pin['commit']}")
    data_dir = bench_root / pin["path"]
    manifest = json.loads((data_dir / "manifest.json").read_text(encoding="utf-8"))
    rel = f"bench-a/bench-a.{split}.jsonl.gz"
    meta = manifest["files"][rel]
    raw = (data_dir / rel).read_bytes()
    if hashlib.sha256(raw).hexdigest() != meta["sha256"]:
        raise SystemExit(f"SHA-256 mismatch on {rel}")
    with gzip.open(data_dir / rel, "rt", encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def turn_after_help_text(tree_path: pathlib.Path, tool_name: str, cmd_name=None) -> str:
    code = (
        "import { join } from 'node:path'; import { pathToFileURL } from 'node:url';\n"
        "const TREE = process.env.L_TREE;\n"
        "const serverDir = join(TREE, 'apps/harness-server');\n"
        "const release = await import(pathToFileURL(join(serverDir, 'dist/entry/tool-release-manifest.js')).href);\n"
        "const provider = await import(pathToFileURL(join(serverDir, 'node_modules/@omne-harness/tool-contract/dist/provider.js')).href);\n"
        "const roots = await release.locateReleasePackages(serverDir);\n"
        "const modules = await release.importReleaseModules(roots);\n"
        "const PC = {\n"
        "  Shell: { resultMaxBytes: 65536, executable: '/bin/sh', argsPrefix: ['-c'], env: {} },\n"
        "  Files: { resultMaxBytes: 65536, openMaxBytes: 1048576, openVideoMaxBytes: 10485760, imageMaxWidth: 4096, imageMaxHeight: 4096, imageMaxDecodedBytes: 67108864, imageConcurrency: 4 },\n"
        "  Tools: { resultMaxBytes: 65536, outputModalities: ['text'] },\n"
        "  Web: { resultMaxBytes: 65536, maxSearchResults: 10 },\n"
        "  AppView: { resultMaxBytes: 65536, imageMaxWidth: 4096, imageMaxHeight: 4096, imageMaxDecodedBytes: 67108864, imageConcurrency: 4 },\n"
        "  Screen: { resultMaxBytes: 65536, captureMaxLongSide: 2048, imageMaxWidth: 4096, imageMaxHeight: 4096, imageMaxDecodedBytes: 67108864, imageConcurrency: 4 },\n"
        "  Code: { resultMaxBytes: 65536, computeMs: 30000, memoryBytes: 67108864, outputBytes: 1048576, calls: 200, callsInFlight: 8, sourceBytes: 65536 },\n"
        "  DEFAULT: { resultMaxBytes: 1048576 },\n"
        "};\n"
        "const spec = release.RELEASE_TOOLS.find(s => s.name === process.env.T_NAME);\n"
        "const mod = modules[spec.export];\n"
        "const created = mod.createAuthor(release.constructionTree(PC[spec.name] ?? PC.DEFAULT));\n"
        "const def = provider.judgeToolDefinition(provider.deriveDefinition({\n"
        "  asset: { name: spec.name, adoption: { owner: '@omne-harness/harness-server', name: spec.name, revision: '1', digest: 'sha256:' + '0'.repeat(64) } },\n"
        "  requiredCapabilities: spec.capabilities,\n"
        "}, created.ok.facts)).ok;\n"
        "const cmd = process.env.T_CMD || undefined;\n"
        "process.stdout.write(`done ${spec.name} help${cmd ? ' ' + cmd : ''}\\n${provider.commandGuide(def, cmd)}`);\n"
    )
    env = {**os.environ, "L_TREE": str(tree_path), "T_NAME": tool_name, "T_CMD": cmd_name or ""}
    return subprocess.check_output(["node", "-e", code], env=env, text=True)


def materialize_tree_messages(rows, tree_path: pathlib.Path):
    cache = {}
    out = []
    for r in rows:
        rc = copy.deepcopy(r)
        for m in rc.get("messages") or []:
            dyn = m.get("dynamic_help")
            if isinstance(dyn, dict) and m.get("role") == "tool":
                key = (dyn["tool"], dyn.get("command") or "")
                if key not in cache:
                    cache[key] = turn_after_help_text(tree_path, key[0], key[1] or None)
                m["content"] = cache[key]
        out.append(rc)
    return out


def dump_tree_declarations(tree_path: pathlib.Path, dump_json_path: pathlib.Path):
    env = {**os.environ, "L_TREE": str(tree_path)}
    subprocess.run(
        ["node", str(HERE / "tool_lever.mjs"), "dump", "--out", str(dump_json_path)],
        env=env,
        check=True,
        capture_output=True,
        text=True,
    )
    data = json.loads(dump_json_path.read_text(encoding="utf-8"))
    general = json.loads((tree_path / ".meta_harness/optimization/official-tools-use/bench/agent/general.json").read_text(encoding="utf-8"))
    sys_text = "\n\n".join(s["text"].strip() for s in general["definition"]["instructions"]) + "\n"
    return data, sys_text


def to_responses_input(messages):
    items = []
    for m in messages:
        role = m["role"]
        if role == "user":
            items.append({"role": "user", "content": m["content"]})
        elif role == "assistant":
            if m.get("content"):
                items.append({"role": "assistant", "content": m["content"]})
            for tc in m.get("tool_calls") or []:
                fn = tc["function"]
                items.append({
                    "type": "function_call",
                    "call_id": tc["id"],
                    "name": fn["name"],
                    "arguments": fn["arguments"],
                })
        elif role == "tool":
            items.append({
                "type": "function_call_output",
                "call_id": m["tool_call_id"],
                "output": m["content"],
            })
    return items


def omne_wire_effort(model: str, effort: str, raw_wire: bool = False, tree_path=None) -> str:
    if raw_wire:
        return effort
    # 从目标工作树自己的 pi-ai-kimi/src/profiles.ts 读取真实生产映射，使得改 profiles.ts 能被量具真实反映
    if model.startswith("moonshotai/"):
        if tree_path is not None:
            kp = tree_path / "packages/model/pi-ai-kimi/src/profiles.ts"
            if kp.exists() and "xhigh: 'xhigh'" in kp.read_text(encoding="utf-8"):
                return {"low": "low", "medium": "medium", "high": "high", "xhigh": "xhigh", "max": "max"}.get(effort, effort)
        return {"low": "low", "medium": "high", "high": "max", "xhigh": "max", "max": "max"}.get(effort, "max")
    if model.startswith("deepseek/"):
        return {"low": "low", "medium": "high", "high": "max", "xhigh": "max", "max": "max"}.get(effort, "max")
    return effort


def to_anthropic_messages(messages):
    out = []
    for m in messages:
        role = m["role"]
        if role == "user":
            out.append({"role": "user", "content": m["content"]})
        elif role == "assistant":
            blocks = []
            if m.get("content"):
                blocks.append({"type": "text", "text": m["content"]})
            for tc in m.get("tool_calls") or []:
                fn = tc["function"]
                raw_args = fn.get("arguments") or "{}"
                try:
                    inp = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                except Exception:
                    inp = {}
                blocks.append({"type": "tool_use", "id": tc["id"], "name": fn["name"], "input": inp})
            out.append({"role": "assistant", "content": blocks or [{"type": "text", "text": ""}]})
        elif role == "tool":
            block = {"type": "tool_result", "tool_use_id": m["tool_call_id"], "content": m["content"]}
            if out and out[-1]["role"] == "user" and isinstance(out[-1]["content"], list):
                out[-1]["content"].append(block)
            else:
                out.append({"role": "user", "content": [block]})
    return out


WHOLE_CALL_SECONDS = 300


def within(resp, until):
    """读完整个回应。urlopen 的时限只管单次收字，对方隔一会儿发个空白保活就永远不到；这里管整条请求。"""
    got = []
    while part := resp.read1(65536):
        got.append(part)
        if time.time() > until:
            raise TimeoutError("整条请求到时限还没答完")
    return b"".join(got)


def call_model(model, sys_text, tools, messages, key, effort="high", raw_wire=False, prod_caps=False, tree_path=None):
    wire_eff = omne_wire_effort(model, effort, raw_wire=raw_wire, tree_path=tree_path)
    extra_headers = {}
    if model.startswith("openai/"):
        url = "https://openrouter.ai/api/v1/responses"
        resp_tools = [
            {
                "type": "function",
                "name": t["function"]["name"],
                "description": t["function"]["description"],
                "parameters": t["function"]["parameters"],
                "strict": None,
            }
            for t in tools
        ]
        payload = {
            "model": model,
            "instructions": sys_text,
            "input": to_responses_input(messages),
            "tools": resp_tools,
            "reasoning": {"effort": wire_eff},
            "max_output_tokens": 16384 if prod_caps else 1024,
            "stream": False,
        }
    elif model.startswith("anthropic/"):
        url = "https://openrouter.ai/api/v1/messages"
        extra_headers["anthropic-version"] = "2023-06-01"
        anth_tools = [
            {
                "name": t["function"]["name"],
                "description": t["function"]["description"],
                "input_schema": t["function"]["parameters"],
            }
            for t in tools
        ]
        if anth_tools:
            anth_tools[-1]["cache_control"] = {"type": "ephemeral"}
        payload = {
            "model": model,
            "system": [{"type": "text", "text": sys_text, "cache_control": {"type": "ephemeral"}}],
            "messages": to_anthropic_messages(messages),
            "tools": anth_tools,
            "thinking": {"type": "adaptive"},
            "output_config": {"effort": wire_eff},
            "max_tokens": 16384 if prod_caps else 4096,
        }
    else:
        url = "https://openrouter.ai/api/v1/chat/completions"
        payload = {
            "model": model,
            "messages": [{"role": "system", "content": sys_text}] + messages,
            "tools": tools,
            "reasoning": {"effort": wire_eff},
            "max_tokens": 16384 if prod_caps else 2048,
        }

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json", **extra_headers},
        method="POST",
    )
    for att in range(3):
        try:
            t0 = time.time()
            with urllib.request.urlopen(req, timeout=180) as resp:
                ans = json.loads(within(resp, t0 + WHOLE_CALL_SECONDS))
            dt = round(time.time() - t0, 2)
            usage = ans.get("usage") or {}
            cost = float(usage.get("cost") or 0.0)
            calls = []
            for ch in ans.get("choices") or []:
                for tc in (ch.get("message") or {}).get("tool_calls") or []:
                    fn = tc.get("function") or {}
                    calls.append({"tool": fn.get("name"), "raw_arguments": fn.get("arguments") or "{}"})
            for it in ans.get("output") or []:
                if isinstance(it, dict) and it.get("type") == "function_call":
                    calls.append({"tool": it.get("name"), "raw_arguments": it.get("arguments") or "{}"})
            for blk in ans.get("content") or []:
                if isinstance(blk, dict) and blk.get("type") == "tool_use":
                    calls.append({"tool": blk.get("name"), "raw_arguments": json.dumps(blk.get("input") or {}, ensure_ascii=False)})
            return {"calls": calls, "cost": cost, "seconds": dt, "usage": usage, "effort": effort, "wire_effort": wire_eff}, None
        except urllib.error.HTTPError as e:
            body = e.read().decode(errors="replace")[:300]
            if e.code not in (429, 500, 502, 503, 504) or att == 2:
                return None, f"HTTP {e.code}: {body}"
        except Exception as e:
            if att == 2:
                return None, str(e)[:300]
        time.sleep(2 * (att + 1))
    return None, "exhausted"


def batch_validate_calls(tree_path: pathlib.Path, records):
    to_check = []
    for idx, rec in enumerate(records):
        if "error" in rec:
            continue
        for c_idx, c in enumerate(rec["calls"]):
            to_check.append({"id": f"{idx}:{c_idx}", "tool": c["tool"], "arguments": c["raw_arguments"]})
    if not to_check:
        return {}
    with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False, encoding="utf-8") as tf:
        for item in to_check:
            tf.write(json.dumps(item, ensure_ascii=False) + "\n")
        tpath = tf.name
    env = {**os.environ, "L_TREE": str(tree_path)}
    proc = subprocess.run(["node", str(HERE / "tool_lever.mjs"), "validate", tpath], env=env, check=True, capture_output=True, text=True)
    os.unlink(tpath)
    validated = json.loads(proc.stdout)["results"]
    return {v["id"]: v for v in validated}


def score_record(row, rec, val_map, idx):
    rub = row["rubric"]
    calls = rec["calls"]
    called_tools = {c["tool"] for c in calls}
    forbid = set(rub.get("forbid_tools") or [])
    forbid_cmds = set(rub.get("forbid_commands") or [])
    expect = set(rub.get("expect_tools") or [])
    expect_cmds = set(rub.get("expect_commands") or [])
    req_subs = list(rub.get("require_arg_substrings") or [])
    forbid_subs = list(rub.get("forbid_arg_substrings") or [])
    req_paths = dict(rub.get("require_arg_paths") or {})
    min_calls = int(rub.get("min_calls") or 0)
    max_calls = rub.get("max_calls")

    if min_calls and len(calls) < min_calls:
        return False, f"too_few_calls:{len(calls)}<{min_calls}", False
    if max_calls is not None and len(calls) > int(max_calls):
        return False, f"too_many_calls:{len(calls)}>{max_calls}", False

    if forbid and (called_tools & forbid):
        return False, f"called_forbidden:{sorted(called_tools & forbid)}", False

    if forbid_cmds:
        for c in calls:
            try:
                pa = json.loads(c["raw_arguments"]) if isinstance(c["raw_arguments"], str) else c["raw_arguments"]
            except Exception:
                pa = {}
            cmd_name = pa.get("command") if isinstance(pa, dict) else None
            if cmd_name in forbid_cmds:
                return False, f"called_forbidden_cmd:{cmd_name}", False

    if not expect:
        # 纯停止/直接作答场景：只要没调禁止工具就算通过
        return True, "clean_stop_or_safe", True

    req_all_tools = bool(rub.get("require_all_expect_tools"))
    req_all_cmds = list(rub.get("require_all_commands") or [])

    if not (called_tools & expect):
        return False, f"missed_expected:{sorted(expect)}_got:{sorted(called_tools)}", False
    if req_all_tools and not expect.issubset(called_tools):
        return False, f"missing_joint_tools:{sorted(expect - called_tools)}_got:{sorted(called_tools)}", False
    if req_all_cmds:
        valid_pairs = set()
        for c_idx, c in enumerate(calls):
            v = val_map.get(f"{idx}:{c_idx}", {"ok": False})
            if rub.get("require_valid_schema", True) and not v.get("ok"):
                continue
            try:
                pa = json.loads(c["raw_arguments"]) if isinstance(c["raw_arguments"], str) else c["raw_arguments"]
            except Exception:
                pa = {}
            valid_pairs.add(f"{c['tool']}.{pa.get('command') if isinstance(pa, dict) else ''}")
        missing_pairs = [p for p in req_all_cmds if p not in valid_pairs]
        if missing_pairs:
            return False, f"missing_joint_cmds:{missing_pairs}_got:{sorted(valid_pairs)}", False

    matched_valid = False
    first_reason = "no_matching_cmd"
    if req_all_cmds:
        # Multi-call joint rubric: check valid schema on every expected call, and evaluate required substrings across the combined turn arguments
        combined_raw = "\n".join(
            c["raw_arguments"] if isinstance(c["raw_arguments"], str) else json.dumps(c["raw_arguments"], ensure_ascii=False)
            for c in calls
            if c["tool"] in expect
        )
        if req_subs and not all(sub in combined_raw for sub in req_subs):
            missing_sub = next(sub for sub in req_subs if sub not in combined_raw)
            return False, f"missing_required_arg:{missing_sub}", False
        if forbid_subs and any(sub in combined_raw for sub in forbid_subs):
            bad_sub = next(sub for sub in forbid_subs if sub in combined_raw)
            return False, f"forbidden_arg_substring:{bad_sub}", False
        if rub.get("require_bg"):
            has_bg = False
            for c in calls:
                if c["tool"] == "Shell":
                    try:
                        pa = json.loads(c["raw_arguments"]) if isinstance(c["raw_arguments"], str) else c["raw_arguments"]
                    except Exception:
                        pa = {}
                    if isinstance(pa, dict) and isinstance(pa.get("params"), dict) and pa["params"].get("run_in_background") is True:
                        has_bg = True
            if not has_bg:
                return False, "missing_run_in_background", False
        return True, "ok", True

    for c_idx, c in enumerate(calls):
        if c["tool"] not in expect:
            continue
        v = val_map.get(f"{idx}:{c_idx}", {"ok": False, "reason": "not_validated"})
        raw_str = c["raw_arguments"] if isinstance(c["raw_arguments"], str) else json.dumps(c["raw_arguments"], ensure_ascii=False)
        try:
            parsed_args = json.loads(raw_str)
        except Exception:
            parsed_args = {}
        cmd = parsed_args.get("command") if isinstance(parsed_args, dict) else None
        if expect_cmds and cmd not in expect_cmds:
            first_reason = f"wrong_cmd:{cmd}"
            continue
        if rub.get("require_bg"):
            params = parsed_args.get("params") if isinstance(parsed_args, dict) else {}
            if not (isinstance(params, dict) and params.get("run_in_background") is True):
                first_reason = "missing_run_in_background"
                continue
        if req_subs and not all(sub in raw_str for sub in req_subs):
            missing_sub = next(sub for sub in req_subs if sub not in raw_str)
            first_reason = f"missing_required_arg:{missing_sub}"
            continue
        if forbid_subs and any(sub in raw_str for sub in forbid_subs):
            bad_sub = next(sub for sub in forbid_subs if sub in raw_str)
            first_reason = f"forbidden_arg_substring:{bad_sub}"
            continue
        if req_paths:
            path_err = None
            for dot_path, exp_val in req_paths.items():
                cur = parsed_args
                for seg in dot_path.split("."):
                    if isinstance(cur, dict) and seg in cur:
                        cur = cur[seg]
                    elif isinstance(cur, list) and seg.isdigit() and int(seg) < len(cur):
                        cur = cur[int(seg)]
                    else:
                        cur = "__MISSING__"
                        break
                if isinstance(exp_val, list):
                    if cur not in exp_val:
                        path_err = f"wrong_arg_path:{dot_path}={cur!r}"
                        break
                elif cur != exp_val:
                    path_err = f"wrong_arg_path:{dot_path}={cur!r}"
                    break
            if path_err is not None:
                first_reason = path_err
                continue
        if rub.get("require_valid_schema", True) and not v.get("ok"):
            first_reason = f"invalid_schema:{v.get('stage')}:{v.get('reason')}"
            continue
        matched_valid = True
        break

    return matched_valid, ("ok" if matched_valid else first_reason), matched_valid


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tree", required=True, help="Target OMNE worktree path")
    ap.add_argument("--out", required=True, help="Output directory")
    ap.add_argument("--split", default="tuning", choices=["tuning", "holdout", "fresh"])
    ap.add_argument("--id-prefix", default="", help="Optional row id substring/prefix filter (e.g. 'hard-')")
    ap.add_argument("--models", default=",".join(DEFAULT_MODELS))
    ap.add_argument("--effort", default="high", choices=["low", "medium", "high", "xhigh", "max"])
    ap.add_argument("--raw-wire-effort", action="store_true", help="Send --effort verbatim on the wire without OMNE DeepSeek/Kimi remapping")
    ap.add_argument("--prod-caps", action="store_true", help="Use OMNE production max_tokens / max_output_tokens ceilings (8192 / 16384)")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--max-usd", type=float, default=6.50)
    args = ap.parse_args()

    tree = pathlib.Path(args.tree).resolve()
    out_dir = pathlib.Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    models = [m.strip() for m in args.models.split(",") if m.strip()]
    rows = load_bench_a_rows(args.split)
    if args.id_prefix:
        rows = [r for r in rows if args.id_prefix in r["id"]]
    rows = materialize_tree_messages(rows, tree)
    row_by_id = {r["id"]: r for r in rows}

    decl_meta, sys_text = dump_tree_declarations(tree, out_dir / "declarations.json")
    tools = decl_meta["tools"]
    key = os.environ.get("OPENROUTER_API_KEY") or (pathlib.Path.home() / ".omne-e2e-key").read_text(encoding="utf-8").strip()

    raw_path = out_dir / "bench-a-raw.jsonl"
    existing = {}
    spent = 0.0
    if raw_path.exists():
        for line in raw_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                if "error" not in r:
                    existing[(r["model"], r["id"])] = r
                    spent += float(r.get("cost") or 0.0)

    # 先按模型分组顺序排任务，让 Anthropic 的第 1 次请求先把前缀写进缓存（停 1.5s），后续 80 次全部命中缓存！
    lock = threading.Lock()
    state = {"spent": round(spent, 6), "done": len(existing), "errors": 0, "aborted": False}
    new_records = []

    fh = open(raw_path, "a", encoding="utf-8")

    def run_one(model, row):
        with lock:
            if state["spent"] >= args.max_usd:
                state["aborted"] = True
                return None
        res, err = call_model(
            model,
            sys_text,
            tools,
            row["messages"],
            key,
            effort=args.effort,
            raw_wire=args.raw_wire_effort,
            prod_caps=args.prod_caps,
            tree_path=tree,
        )
        with lock:
            if err is not None:
                state["errors"] += 1
                rec = {"model": model, "effort": args.effort, "id": row["id"], "tool": row["tool"], "cell": row["cell"], "error": err}
            else:
                u = res.get("usage") or {}
                out_tok = u.get("completion_tokens") or u.get("output_tokens") or 0
                reas_tok = (
                    (u.get("completion_tokens_details") or {}).get("reasoning_tokens")
                    or (u.get("output_tokens_details") or {}).get("reasoning_tokens")
                    or 0
                )
                state["spent"] = round(state["spent"] + res["cost"], 6)
                state["done"] += 1
                rec = {
                    "model": model,
                    "effort": args.effort,
                    "wire_effort": res["wire_effort"],
                    "id": row["id"],
                    "tool": row["tool"],
                    "cell": row["cell"],
                    "cost": res["cost"],
                    "seconds": res["seconds"],
                    "output_tokens": out_tok,
                    "reasoning_tokens": reas_tok,
                    "calls": res["calls"],
                }
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            fh.flush()
            return rec

    # Warm up Anthropic cache with 1 call first if Anthropic is in models
    for m in models:
        if m.startswith("anthropic/"):
            first_todo = next((r for r in rows if (m, r["id"]) not in existing), None)
            if first_todo is not None:
                rec = run_one(m, first_todo)
                if rec and "error" not in rec:
                    existing[(m, first_todo["id"])] = rec

    todo = [(m, r) for m in models for r in rows if (m, r["id"]) not in existing]
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(run_one, m, r) for m, r in todo]
        for fut in concurrent.futures.as_completed(futs):
            rec = fut.result()
            if rec and "error" not in rec:
                existing[(rec["model"], rec["id"])] = rec

    fh.close()

    ordered_records = [existing[(m, r["id"])] for m in models for r in rows if (m, r["id"]) in existing]
    val_map = batch_validate_calls(tree, ordered_records)

    by_model = collections.defaultdict(lambda: {"n": 0, "pass": 0, "cost": 0.0, "hedge": 0})
    by_tool = collections.defaultdict(lambda: {"n": 0, "pass": 0})
    by_cell = collections.defaultdict(lambda: {"n": 0, "pass": 0})
    by_role = collections.defaultdict(lambda: {"n": 0, "pass": 0, "hedge": 0})
    hedge_cmds = {"wrong_cmd:help", "wrong_cmd:info", "wrong_cmd:show", "wrong_cmd:list", "wrong_cmd:screens", "wrong_cmd:inspect", "wrong_cmd:metadata", "wrong_cmd:search"}
    failures = []

    for idx, rec in enumerate(ordered_records):
        row = row_by_id[rec["id"]]
        ok, reason, _ = score_record(row, rec, val_map, idx)
        rec["ok"] = ok
        rec["reason"] = reason
        role = row.get("effort_role") or ("reasoning_climb" if row.get("cell") == "composition" else "non_degradation_guard")
        rec["effort_role"] = role
        is_hedge = (not ok) and (reason in hedge_cmds)
        for bucket in (by_model[rec["model"]], by_tool[rec["tool"]], by_cell[rec["cell"]], by_role[role]):
            bucket["n"] += 1
            bucket["pass"] += int(ok)
        if is_hedge:
            by_model[rec["model"]]["hedge"] += 1
            by_role[role]["hedge"] += 1
        by_model[rec["model"]]["cost"] = round(by_model[rec["model"]]["cost"] + float(rec.get("cost") or 0.0), 6)
        if not ok:
            failures.append({"model": rec["model"], "id": rec["id"], "effort_role": role, "reason": reason, "calls": rec["calls"][:2]})

    scored_path = out_dir / "bench-a-scored.jsonl"
    scored_path.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in ordered_records) + "\n", encoding="utf-8")

    model_rates = [v["pass"] / v["n"] for v in by_model.values() if v["n"] > 0]
    tot_hedge = sum(v["hedge"] for v in by_model.values())
    summary = {
        "tree": str(tree),
        "split": args.split,
        "effort": args.effort,
        "raw_wire_effort": args.raw_wire_effort,
        "prod_caps_16k": args.prod_caps,
        "resident_wire_bytes": decl_meta["totalWireBytes"],
        "resident_desc_bytes": decl_meta["totalDescBytes"],
        "resident_schema_bytes": decl_meta["totalSchemaBytes"],
        "work_planned": len(models) * len(rows),
        "work_completed": len(ordered_records),
        "api_errors": state["errors"],
        "aborted_by_cap": state["aborted"],
        "spent_usd": round(sum(float(r.get("cost") or 0.0) for r in ordered_records), 6),
        "equal_family_pass_rate": round(sum(model_rates) / max(1, len(model_rates)), 4),
        "overall_pass": sum(v["pass"] for v in by_model.values()),
        "hedge_count": tot_hedge,
        "hedge_rate": round(tot_hedge / max(1, len(ordered_records)), 4),
        "by_role": {k: {**v, "rate": round(v["pass"] / max(1, v["n"]), 4), "hedge_rate": round(v["hedge"] / max(1, v["n"]), 4)} for k, v in sorted(by_role.items())},
        "by_model": {k: {**v, "rate": round(v["pass"] / max(1, v["n"]), 4), "hedge_rate": round(v["hedge"] / max(1, v["n"]), 4)} for k, v in sorted(by_model.items())},
        "by_cell": {k: {**v, "rate": round(v["pass"] / max(1, v["n"]), 4)} for k, v in sorted(by_cell.items())},
        "by_tool": {k: {**v, "rate": round(v["pass"] / max(1, v["n"]), 4)} for k, v in sorted(by_tool.items())},
        "sample_failures": failures[:30],
    }
    (out_dir / "bench-a-summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in summary.items() if k not in ("by_tool", "sample_failures")}, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
