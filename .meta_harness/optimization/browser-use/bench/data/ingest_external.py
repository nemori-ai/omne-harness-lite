"""Distill external public benchmarks into ../omne-harness-benchmarks/browser-use/ (Dual-Track v2).

Adds two external, zero-login public benchmark tracks alongside our self-authored core tracks:
  1. `ext-mind2web-dom` (40 real-world dirty HTML snapshots from osunlp/Mind2Web@17ece8eb, CC-BY-4.0,
     28 tuning / 12 holdout split strictly by website domain so zero website crosses splits):
       - Preserves real messy HTML snapshots (50KB–450KB, thousands of real DOM nodes, real ARIA/missing-ARIA)
       - Ground-truth target element (tag, text, aria-label, role, backend_node_id, operation, task prompt)
       - Used for Stage-0 REAL dirty-DOM CPU/AXTree latency & outline-recall stress tests (directly guides Rust operators!)
         AND Stage-1 external grounding mirror.
  2. `ext-real-v2` (24 live deterministic React SPA tasks from agi-inc/agisdk@97a245dc, Apache-2.0,
     16 tuning / 8 holdout split strictly by website across 9 reachable REAL v2 Vercel clones):
       - Modern React/Tailwind SPAs (Dashdish, Omnizon, GoMail, GoCalendar, StayNb, OpenDining, TopWork, UDriver, NetworkIn)
       - Carries embedded deterministic Python `eval_script` + `/config` + `/finish` protocol so OMNE `Browser`
         can be benchmarked end-to-end against real modern React UIs without any local Docker overhead!

Updates manifest.json, sources.json, and HF Dataset Card README.md so `load_check.py` verifies all 5 configs.

Usage:
  python3 -I .meta_harness/optimization/browser-use/bench/data/ingest_external.py \
    --mind2web /data/browser-use-m1/ext-sources/mind2web/train_0.json \
    --real-dir /data/browser-use-m1/ext-sources/real \
    --out ../omne-harness-benchmarks/browser-use
"""

from __future__ import annotations

import argparse
import collections
import gzip
import hashlib
import json
import pathlib
import random
import re

MIND2WEB_SHA = "17ece8eb89862368edc0cc806acee6fca5163474"
AGISDK_SHA = "97a245dcbccd3e1cf4d5ee00d5b1707942258518"
SEED = "browser-use-ext-v2-2026-12-19"

# Verified reachable REAL v2 websites (excluding 404 zilloft & single-task marrisuite)
REACHABLE_REAL_SITES = {
    "dashdish",
    "gocalendar",
    "gomail",
    "networkin",
    "omnizon",
    "opendining",
    "staynb",
    "topwork",
    "udriver",
}


def write_jsonl_gz(path: pathlib.Path, rows: list[dict]) -> dict:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = "".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n" for r in rows)
    raw_bytes = text.encode("utf-8")
    with open(path, "wb") as fh:
        with gzip.GzipFile(filename="", mode="wb", fileobj=fh, mtime=0) as gz:
            gz.write(raw_bytes)
    gz_bytes = path.read_bytes()
    return {
        "sha256": hashlib.sha256(gz_bytes).hexdigest(),
        "bytes": len(gz_bytes),
        "lines": len(rows),
    }


def extract_target_info(cand: dict) -> dict:
    attrs_raw = cand.get("attributes") or "{}"
    try:
        attrs = json.loads(attrs_raw) if isinstance(attrs_raw, str) else attrs_raw
    except Exception:
        attrs = {}
    tag = (cand.get("tag") or "").lower()
    # Extract visible text inside the candidate HTML snippet
    snippet = cand.get("html") or ""
    text = re.sub(r"<[^>]+>", " ", snippet)
    text = re.sub(r"\s+", " ", text).strip()
    label = (
        attrs.get("aria-label")
        or attrs.get("title")
        or attrs.get("placeholder")
        or attrs.get("alt")
        or text
    )
    return {
        "tag": tag,
        "backend_node_id": cand.get("backend_node_id"),
        "label": (label or "")[:120],
        "text": text[:120],
        "aria_label": attrs.get("aria-label") or "",
        "role": attrs.get("role") or "",
        "type": attrs.get("type") or "",
        "id_attr": attrs.get("id") or "",
    }


def distill_mind2web(m2w_path: pathlib.Path) -> tuple[list[dict], list[dict]]:
    raw = json.loads(m2w_path.read_text(encoding="utf-8"))
    by_site: dict[str, list[dict]] = collections.defaultdict(list)

    for task in raw:
        site = task.get("website") or "unknown"
        domain = task.get("domain") or "unknown"
        subdomain = task.get("subdomain") or "unknown"
        for a_idx, act in enumerate(task.get("actions") or []):
            pos = act.get("pos_candidates") or []
            if not pos:
                continue
            html = act.get("raw_html") or ""
            # Select genuine messy real-world snapshots: 30KB..380KB with a clear positive target
            if not (30_000 <= len(html) <= 380_000):
                continue
            tgt = extract_target_info(pos[0])
            if not tgt["label"] or len(tgt["label"]) < 2:
                continue
            by_site[site].append({
                "id": f"m2w-{site}-{task['annotation_id'][:8]}-a{a_idx}",
                "family": f"m2w-site-{site}",
                "website": site,
                "domain": domain,
                "subdomain": subdomain,
                "language": "en",
                "category": "EXT-M2W",
                "confirmed_task": task.get("confirmed_task") or "",
                "action_repr": (task.get("action_reprs") or [""])[a_idx] if a_idx < len(task.get("action_reprs") or []) else "",
                "operation": act.get("operation") or {},
                "target": tgt,
                "html_bytes": len(html.encode("utf-8")),
                "raw_html": html,
                "source": f"osunlp/Mind2Web@{MIND2WEB_SHA[:8]}",
            })

    # Pick diverse websites (up to 2 snapshots per site) to reach 40 snapshots total
    rng = random.Random(SEED)
    sites = sorted(by_site.keys())
    rng.shuffle(sites)
    selected_by_site: dict[str, list[dict]] = {}
    total = 0
    for s in sites:
        pool = by_site[s]
        # Prefer varied sizes (pick 1 medium + 1 large if available)
        pool.sort(key=lambda r: r["html_bytes"])
        picks = [pool[len(pool) // 2]]
        if len(pool) >= 2 and total + 2 <= 40:
            picks.append(pool[-1])
        selected_by_site[s] = picks
        total += len(picks)
        if total >= 40:
            break

    # Split STRICTLY by website family: ~70% tuning (28), ~30% holdout (12)
    chosen_sites = sorted(selected_by_site.keys())
    rng.shuffle(chosen_sites)
    tuning, holdout = [], []
    for s in chosen_sites:
        if len(holdout) < 12:
            holdout.extend(selected_by_site[s])
        else:
            tuning.extend(selected_by_site[s])
    assert not ({r["family"] for r in tuning} & {r["family"] for r in holdout})
    return tuning, holdout


def distill_real_v2(real_dir: pathlib.Path) -> tuple[list[dict], list[dict]]:
    tasks_dir = real_dir / "tasks"
    scripts_dir = real_dir / "eval_scripts"
    by_site: dict[str, list[dict]] = collections.defaultdict(list)

    for p in sorted(tasks_dir.glob("*.json")):
        data = json.loads(p.read_text(encoding="utf-8"))
        site = data["website"]["id"]
        if site not in REACHABLE_REAL_SITES:
            continue
        eval_entries = []
        for ev in data.get("evals") or []:
            ev_copy = dict(ev)
            sc_name = ev.get("script")
            if sc_name and (scripts_dir / sc_name).exists():
                ev_copy["script_source"] = (scripts_dir / sc_name).read_text(encoding="utf-8")
            eval_entries.append(ev_copy)
        by_site[site].append({
            "id": f"real-v2-{data['id']}",
            "family": f"real-site-{site}",
            "website": site,
            "similar_to": data["website"].get("similarTo") or "",
            "start_url": data["website"]["url"].rstrip("/"),
            "language": "en",
            "category": "EXT-REAL",
            "difficulty_upstream": data.get("difficulty") or "unknown",
            "challenge_type": data.get("challengeType") or "action",
            "goal": data["goal"],
            "possible": bool(data.get("possible", True)),
            "evals": eval_entries,
            "source": f"agi-inc/agisdk@{AGISDK_SHA[:8]}",
        })

    # Strict website-family split: 6 sites -> tuning (18 tasks), 3 sites -> holdout (9 tasks)
    holdout_sites = {"staynb", "topwork", "udriver"}
    tuning, holdout = [], []
    for site, rows in sorted(by_site.items()):
        if site in holdout_sites:
            holdout.extend(rows)
        else:
            tuning.extend(rows)
    assert not ({r["family"] for r in tuning} & {r["family"] for r in holdout})
    return tuning, holdout


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mind2web", required=True, type=pathlib.Path)
    ap.add_argument("--real-dir", required=True, type=pathlib.Path)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    args = ap.parse_args()

    out = args.out.resolve()
    m2w_tuning, m2w_holdout = distill_mind2web(args.mind2web.resolve())
    real_tuning, real_holdout = distill_real_v2(args.real_dir.resolve())

    manifest_path = out / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["version"] = "v2"
    manifest["generated_at"] = "2026-12-19"

    manifest["files"]["ext-mind2web-dom/ext-mind2web-dom.tuning.jsonl.gz"] = write_jsonl_gz(
        out / "ext-mind2web-dom/ext-mind2web-dom.tuning.jsonl.gz", m2w_tuning
    )
    manifest["files"]["ext-mind2web-dom/ext-mind2web-dom.holdout.jsonl.gz"] = write_jsonl_gz(
        out / "ext-mind2web-dom/ext-mind2web-dom.holdout.jsonl.gz", m2w_holdout
    )
    manifest["files"]["ext-real-v2/ext-real-v2.tuning.jsonl.gz"] = write_jsonl_gz(
        out / "ext-real-v2/ext-real-v2.tuning.jsonl.gz", real_tuning
    )
    manifest["files"]["ext-real-v2/ext-real-v2.holdout.jsonl.gz"] = write_jsonl_gz(
        out / "ext-real-v2/ext-real-v2.holdout.jsonl.gz", real_holdout
    )
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    sources_path = out / "sources.json"
    sources = json.loads(sources_path.read_text(encoding="utf-8"))
    sources["sources"] = [s for s in sources["sources"] if s["name"] == "constructed-v1-browser-use"] + [
        {
            "name": "osunlp/Mind2Web",
            "url": "https://huggingface.co/datasets/osunlp/Mind2Web",
            "version": MIND2WEB_SHA,
            "license_category": "open",
            "license_spdx": "CC-BY-4.0",
            "contains_real_human_conversations": False,
            "usage_scope": "External messy real-world HTML snapshots for Stage-0 DOM/CPU/Outline-Recall stress testing & Stage-1 external grounding mirror. Strictly split by website.",
        },
        {
            "name": "agi-inc/agisdk (REAL v2 WebClones)",
            "url": "https://github.com/agi-inc/agisdk",
            "version": AGISDK_SHA,
            "license_category": "open",
            "license_spdx": "Apache-2.0",
            "contains_real_human_conversations": False,
            "usage_scope": "External modern React deterministic SPA tasks (9 reachable sites) with script/JMESPath evaluators as Stage-2/3 external anti-overfitting mirror. Strictly split by website.",
        },
    ]
    sources_path.write_text(json.dumps(sources, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # Update HF Dataset Card README.md with all 5 configs
    readme = f"""---
pretty_name: browser-use 测评集（v2 双轨版）
language:
- zh
- en
- fr
- ru
- ar
- ja
- ko
tags:
- text
- agent
- browser-use
- multimodal
configs:
- config_name: tier0-outline
  data_files:
  - split: tuning
    path:
    - tier0-outline/tier0-outline.tuning.jsonl.gz
  - split: holdout
    path:
    - tier0-outline/tier0-outline.holdout.jsonl.gz
- config_name: tier1-decision
  data_files:
  - split: diagnostic
    path:
    - tier1-decision/tier1-decision.diagnostic.jsonl.gz
  - split: tuning
    path:
    - tier1-decision/tier1-decision.tuning.jsonl.gz
  - split: holdout
    path:
    - tier1-decision/tier1-decision.holdout.jsonl.gz
- config_name: tier2-sandbox
  data_files:
  - split: diagnostic
    path:
    - tier2-sandbox/tier2-sandbox.diagnostic.jsonl.gz
  - split: tuning
    path:
    - tier2-sandbox/tier2-sandbox.tuning.jsonl.gz
  - split: holdout
    path:
    - tier2-sandbox/tier2-sandbox.holdout.jsonl.gz
- config_name: ext-mind2web-dom
  data_files:
  - split: tuning
    path:
    - ext-mind2web-dom/ext-mind2web-dom.tuning.jsonl.gz
  - split: holdout
    path:
    - ext-mind2web-dom/ext-mind2web-dom.holdout.jsonl.gz
- config_name: ext-real-v2
  data_files:
  - split: tuning
    path:
    - ext-real-v2/ext-real-v2.tuning.jsonl.gz
  - split: holdout
    path:
    - ext-real-v2/ext-real-v2.holdout.jsonl.gz
---

# browser-use 测评集（v2 双轨版）

本数据集服务于 OMNE harness 的 `browser-use` 持续优化课题（详见公开仓库 `.meta_harness/optimization/browser-use/problem.md`），采用**双轨互补架构**：

1. **内轨（自建 OMNE 反向传播主跑道，204 条）**：覆盖 7 语种 × 8 正交类，专考 OMNE 独有能力（批量连续 `act`、因果断点与副作用预知、`signin` 7 语种、`handoff`、`Code`/`Shell`/`Web` 联动、间接注入 CuP）。
2. **外轨（第三方公开集外部照妖镜，{len(m2w_tuning)+len(m2w_holdout)+len(real_tuning)+len(real_holdout)} 条）**：打破「自建网页太干净」的洁癖，引入真实脏 HTML 大 DOM 压测与现代 React 复杂 SPA 确定性任务。

## 构成与切片

| 子集 | 轨道与阶 | 切片与条数 | 来源与许可 |
| --- | :---: | --- | --- |
| `tier0-outline` | 内轨 · 第 0 阶 | `tuning` 32 / `holdout` 16 | 自建（开放），7 语种登录 + 重导航提纲 + 压测页 |
| `tier1-decision` | 内轨 · 第 1 阶 | `diagnostic` 15 / `tuning` 81 / `holdout` 31 | 自建（开放），7 语种 × 8 类，56 家族零泄漏 |
| `tier2-sandbox` | 内轨 · 第 2 阶 | `diagnostic` 8 / `tuning` 30 / `holdout` 14 | 自建 Web Zoo（开放），确定性服务端真值 |
| `ext-mind2web-dom` | 外轨 · 第 0/1 阶 | `tuning` {len(m2w_tuning)} / `holdout` {len(m2w_holdout)} | `osunlp/Mind2Web@{MIND2WEB_SHA[:8]}`（CC-BY-4.0），真实脏 HTML 快照，按网站整站隔离 |
| `ext-real-v2` | 外轨 · 第 2/3 阶 | `tuning` {len(real_tuning)} / `holdout` {len(real_holdout)} | `agi-inc/agisdk@{AGISDK_SHA[:8]}`（Apache-2.0），9 个现代 React 确定性克隆站，按网站整站隔离 |
"""
    (out / "README.md").write_text(readme, encoding="utf-8")

    print(json.dumps({
        "ext_mind2web_tuning": len(m2w_tuning),
        "ext_mind2web_holdout": len(m2w_holdout),
        "ext_mind2web_sites": len({r["website"] for r in m2w_tuning + m2w_holdout}),
        "ext_real_tuning": len(real_tuning),
        "ext_real_holdout": len(real_holdout),
        "ext_real_sites": sorted({r["website"] for r in real_tuning + real_holdout}),
    }, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
