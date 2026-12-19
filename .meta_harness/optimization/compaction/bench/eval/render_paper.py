from __future__ import annotations

import argparse
import collections
import json
import re
import statistics
import sys
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
TOPIC = HERE.parents[1]
ROUNDS_R02 = TOPIC / "rounds" / "r02"
PAPER_DIR = TOPIC / "papers" / "wyner-ziv-reasoning-spine"


def pct(val: float | None, digits: int = 2) -> str:
    if val is None:
        return "—"
    return f"{val * 100:.{digits}f}%"


def splice_marker(text: str, key: str, body: str) -> str:
    pat = re.compile(rf"(<!-- generated:{re.escape(key)} -->\n)(?:.*?\n)?(<!-- /generated:{re.escape(key)} -->)", re.S)
    if not pat.search(text):
        raise RuntimeError(f"Missing marker <!-- generated:{key} -->")
    return pat.sub(lambda m: f"{m.group(1)}{body}\n{m.group(2)}", text)


def render_stage0_table(stage0_summary: dict) -> str:
    lines = [
        "| 策略 | 测试单元数（148 题 × 6 型号） | `judgeCompaction` 拒绝/失败 | 平均压缩轮次（最高） | 压后占窗口比均值 | `<15% W` 合格率 |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for sname, row in stage0_summary["strategies"].items():
        lines.append(
            f"| `{sname}` | {row['units']} | {row['failures']} | "
            f"{row['mean_epochs']:.2f}（{row['max_epochs']}） | {pct(row['mean_guard_ratio'])} | "
            f"{row['guard_ok']} / {row['units']}（{pct(row['guard_ok'] / max(1, row['units']), 1)}） |"
        )
    return "\n".join(lines)


def render_rounds_table(ledger_rows: list[dict]) -> str:
    lines = [
        "| 轮次 | 策略 : 作答臂 | 评测卷 × 型号 | 守线答对率（主） | 原始答对率 | `<15% W` 合格率 | 续作通过率 | 证据命中率 | 压缩耗时 p50 | 总耗时 p50 | 单元单价 | 判定 |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
    ]
    for r in ledger_rows:
        lines.append(
            f"| `{r['round']}` | `{r['arm']}` | {r['slice']} | **{pct(r['guarded_accuracy'])}** | "
            f"{pct(r['raw_accuracy'])} | {pct(r['under_guard_rate'], 1)} | {pct(r.get('continuation_pass_rate'), 1)} | "
            f"{pct(r.get('evidence_hit_rate'), 1)} | {r['compaction_s_p50']:.1f}s | {r['total_s_p50']:.1f}s | "
            f"${r['mean_total_usd']:.4f} | {r['verdict']} |"
        )
    return "\n".join(lines)


def render_four_model_table(guardrail: dict) -> str:
    models = guardrail["models"]
    short_m = [m.split("/")[-1] for m in models]
    head = "| 策略 : 作答臂 | 跨型号等权守线分 | " + " | ".join(f"`{sm}`" for sm in short_m) + " | 续作通过率 | 单元均价 | 配对差（95% 区间） | 结论 |"
    sep = "| --- | ---: | " + " | ".join("---:" for _ in short_m) + " | ---: | ---: | --- | --- |"
    lines = [head, sep]
    for row in guardrail["rows"]:
        per_m = " | ".join(pct(row["by_model"].get(m)) for m in models)
        ci = row.get("paired_ci95")
        ci_str = f"{row['diff_mean']*100:+.2f}pp（[{ci[0]*100:+.2f}, {ci[1]*100:+.2f}]pp）" if ci else "基线参照"
        lines.append(
            f"| `{row['arm']}` | **{pct(row['mean_guarded'])}** | {per_m} | "
            f"{pct(row.get('continuation_pass_rate'), 1)} | ${row['mean_total_usd']:.4f} | {ci_str} | {row['conclusion']} |"
        )
    return "\n".join(lines)


def render_ablation_table(ablation_rows: list[dict]) -> str:
    lines = [
        "| 变体 | 拿掉的部件 | `lookup` 守线分 | `no-lookup` 守线分 | 首轮 `Sessions` 报错率 | 证据命中率 | 单元单价 | 部件贡献结论 |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
    ]
    for r in ablation_rows:
        lines.append(
            f"| `{r['name']}` | {r['removed']} | **{pct(r['lookup_guarded'])}** | {pct(r['nolookup_guarded'])} | "
            f"{pct(r['first_step_err'], 1)} | {pct(r.get('evidence_hit_rate'), 1)} | ${r['mean_total_usd']:.4f} | {r['note']} |"
        )
    return "\n".join(lines)


def render_behavioral_table(rows: list[dict]) -> str:
    lines = [
        "| 行为探针类别 | 探针数 | `anchor` | `obs-mask` | `tool-evict` (LLM) | `r4a` (0-LLM) | `r5a` (0-LLM 归因+全用户账本) |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in rows:
        lines.append(
            f"| `{r['category']}` | {r['n_probes']} | {pct(r['anchor'], 1)} | {pct(r['obs_mask'], 1)} | "
            f"{pct(r['tool_evict'], 1)} | {pct(r['r4a'], 1)} | **{pct(r['r5a'], 1)}** |"
        )
    return "\n".join(lines)


def render_languages_table(rows: list[dict]) -> str:
    lines = [
        "| 语言 | 探针数 | `anchor` | `obs-mask` | `tool-evict` (LLM) | `r4a` | `r5a` (全 Unicode BM25) |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in rows:
        lines.append(
            f"| `{r['language']}` | {r['n_probes']} | {pct(r['anchor'], 1)} | {pct(r['obs_mask'], 1)} | "
            f"{pct(r['tool_evict'], 1)} | {pct(r['r4a'], 1)} | **{pct(r['r5a'], 1)}** |"
        )
    return "\n".join(lines)


def render_solvability_table(solv: dict) -> str:
    lines = [
        "| 语言 × 难度格 | 条目数 | 平均错率 | 错率 95% 上界 | 候选区分度（均差） | 是否被解决（上界 < 5%） |",
        "| --- | ---: | ---: | ---: | ---: | --- |",
    ]
    for cell_key, c in solv["cells"].items():
        lines.append(
            f"| `{cell_key}` | {c['n_items']} | {pct(c['error_mean'])} | {pct(c['error_hi95'])} | "
            f"{pct(c.get('mean_abs_candidate_diff'))} | {'是' if c['solved'] else '否'} |"
        )
    return "\n".join(lines)


def render_decisions_table(rows: list[dict]) -> str:
    lines = [
        "| 配对比较 | 单元数（家族数） | ε | 配对差均值 | 90% TOST 区间 | 95% 优效区间 | 质量定性 | 时延 | 成本 | 规约判定格 |",
        "| --- | ---: | ---: | ---: | --- | --- | --- | --- | --- | --- |",
    ]
    for r in rows:
        c90 = r["ci90"]
        c95 = r["ci95"]
        lines.append(
            f"| {r['comparison']} | {r['n_units']}（{r['n_families']}） | {pct(r['eps'], 0)} | "
            f"{r['diff_mean']*100:+.2f}pp | `[{c90[0]*100:+.2f}, {c90[1]*100:+.2f}]pp` | "
            f"`[{c95[0]*100:+.2f}, {c95[1]*100:+.2f}]pp` | {r['quality_verdict']} | "
            f"{r['latency_verdict']} | {r['cost_verdict']} | **{r['conclusion']}** |"
        )
    return "\n".join(lines)


def render_svg_chart(chart_data: dict) -> str:
    groups = chart_data["groups"]
    series = chart_data["series"]
    row_h = 20
    group_gap = 24
    top_y = 74
    total_bars = sum(len(g["bars"]) for g in groups)
    height = top_y + total_bars * row_h + len(groups) * group_gap + 44
    left_x = 206
    plot_w = 460

    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 {height}" width="980" height="{height}" role="img" aria-labelledby="comp-wz-title comp-wz-desc">',
        f'  <title id="comp-wz-title">{escape(chart_data["title"])}</title>',
        f'  <desc id="comp-wz-desc">{escape(chart_data["desc"])}</desc>',
        "  <style>",
        "    .bg { fill: #fcfcfb; }",
        '    .ink1 { fill: #0b0b0b; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
        '    .ink2 { fill: #52514e; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
        "    .grid { stroke: #e5e4df; stroke-width: 1; }",
        "    .s0 { fill: #2a78d6; } .s1 { fill: #eb6834; } .s2 { fill: #1baf7a; } .s3 { fill: #eda100; }",
        "    @media (prefers-color-scheme: dark) {",
        "      .bg { fill: #1a1a19; } .ink1 { fill: #f0efec; } .ink2 { fill: #c3c2b7; } .grid { stroke: #333330; }",
        "      .s0 { fill: #3987e5; } .s1 { fill: #d95926; } .s2 { fill: #199e70; } .s3 { fill: #c98500; }",
        "    }",
        "  </style>",
        f'  <rect class="bg" x="0" y="0" width="980" height="{height}" rx="8" />',
        f'  <text class="ink1" x="20" y="26" font-size="14" font-weight="600">{escape(chart_data["title"])}</text>',
    ]
    for idx, s in enumerate(series[:4]):
        lx = 20 + idx * 235
        out.append(f'  <rect class="s{idx}" x="{lx}" y="38" width="12" height="12" rx="2" />')
        out.append(f'  <text class="ink2" x="{lx + 17}" y="48" font-size="12">{escape(s["label"])}</text>')

    grid_bottom = height - 34
    for tick in (0.0, 0.2, 0.4, 0.6, 0.8, 1.0):
        tx = round(left_x + tick * plot_w, 1)
        out.append(f'  <line class="grid" x1="{tx}" y1="64" x2="{tx}" y2="{grid_bottom}" />')
        out.append(f'  <text class="ink2" x="{tx}" y="{height - 16}" font-size="11" text-anchor="middle">{int(tick * 100)}%</text>')

    y = top_y
    for g in groups:
        bars = g["bars"]
        mid_y = y + (len(bars) * row_h) // 2 + 2
        out.append(f'  <text class="ink1" x="{left_x - 12}" y="{mid_y}" font-size="12" font-weight="600" text-anchor="end">{escape(g["label"])}</text>')
        for b in bars:
            val = max(0.0, min(1.0, float(b["value"])))
            bw = max(2, round(val * plot_w, 1))
            slot = int(b["slot"])
            out.append(f'  <rect class="s{slot}" x="{left_x}" y="{y}" width="{bw}" height="16" rx="3" />')
            out.append(f'  <text class="ink1" x="{left_x + bw + 7}" y="{y + 12}" font-size="11">{escape(b["annotation"])}</text>')
            y += row_h
        y += group_gap

    out.append("</svg>\n")
    return "\n".join(out)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--metrics-json", type=Path, default=ROUNDS_R02 / "paper-metrics.json")
    ap.add_argument("--paper-md", type=Path, default=PAPER_DIR / "README.md")
    ap.add_argument("--svg-out", type=Path, default=PAPER_DIR / "scale-progression.svg")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    if not args.metrics_json.exists():
        raise SystemExit(f"Metrics file {args.metrics_json} does not exist yet")
    data = json.loads(args.metrics_json.read_text(encoding="utf-8"))

    svg_txt = render_svg_chart(data["chart"])
    md_orig = args.paper_md.read_text(encoding="utf-8")
    md_new = md_orig
    md_new = splice_marker(md_new, "stage0", render_stage0_table(data["stage0"]))
    md_new = splice_marker(md_new, "rounds", render_rounds_table(data["rounds"]))
    md_new = splice_marker(md_new, "guardrail", render_four_model_table(data["guardrail"]))
    md_new = splice_marker(md_new, "ablation", render_ablation_table(data["ablation"]))
    if "behavioral" in data:
        md_new = splice_marker(md_new, "behavioral", render_behavioral_table(data["behavioral"]))
    if "languages" in data:
        md_new = splice_marker(md_new, "languages", render_languages_table(data["languages"]))
    if "solvability" in data:
        md_new = splice_marker(md_new, "solvability", render_solvability_table(data["solvability"]))
    if "paired_decisions" in data:
        md_new = splice_marker(md_new, "decisions", render_decisions_table(data["paired_decisions"]))

    if args.check:
        if not args.svg_out.exists() or args.svg_out.read_text(encoding="utf-8") != svg_txt:
            raise SystemExit("SVG chart out of date with paper-metrics.json")
        if md_new != md_orig:
            raise SystemExit("Paper Markdown tables out of date with paper-metrics.json")
        print("ok: paper tables and SVG match paper-metrics.json")
        return 0

    args.svg_out.parent.mkdir(parents=True, exist_ok=True)
    args.svg_out.write_text(svg_txt, encoding="utf-8")
    args.paper_md.write_text(md_new, encoding="utf-8")
    print(f"wrote {args.paper_md} and {args.svg_out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
