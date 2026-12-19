"""official-tools-use 课题论文、技术报告与首页全切面 SVG 图表 + Markdown 数据表确定性生成器与校验器。

用法：
  python3 -I .meta_harness/optimization/official-tools-use/bench/papers.py            # 从 summary-data.json 生成 5 张 SVG 并更新文档内 <!-- table:... --> 块
  python3 -I .meta_harness/optimization/official-tools-use/bench/papers.py --check    # 断言磁盘上全部 SVG 与全部文档表逐字节一致（不一致退出 1）
"""

import html
import json
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
TOPIC = HERE.parent
FIG_DIR = TOPIC / "figures"
SNAP_PATH = TOPIC / "rounds/reopen-r8/summary-data.json"

TIERS = ["low", "medium", "high", "xhigh", "max"]
MODELS = [
    "anthropic/claude-sonnet-5.5",
    "openai/gpt-6.2-sol",
    "google/gemini-4-neon",
    "x-ai/grok-4.7",
    "moonshotai/kimi-k3",
    "deepseek/deepseek-v4.1-flash",
    "minimax/minimax-m4",
]
MODEL_SHORT = {
    "anthropic/claude-sonnet-5.5": "Claude Sonnet 5.5",
    "openai/gpt-6.2-sol": "GPT-6.2 Sol",
    "google/gemini-4-neon": "Gemini 4 Neon",
    "x-ai/grok-4.7": "Grok 4.7",
    "moonshotai/kimi-k3": "Kimi K3",
    "deepseek/deepseek-v4.1-flash": "DeepSeek V4.1",
    "minimax/minimax-m4": "MiniMax M4",
}
LANG_LABELS = {
    "zh": "中文 (zh)",
    "en": "英语 (en)",
    "fr": "法语 (fr)",
    "ru": "俄语 (ru)",
    "ar": "阿语 (ar)",
    "ja": "日语 (ja)",
    "ko": "韩语 (ko)",
}


def svg_style_block() -> str:
    # Validated via dataviz/scripts/validate_palette.js in both light (#fcfcfb) and dark (#1a1a19) modes:
    # 2-slot all-pairs CVD ΔE = 24.7 light / 26.8 dark; 3-slot all-pairs CVD ΔE = 9.2 light / 9.4 dark.
    return """  <style>
    .viz {
      --bg: #fcfcfb;
      --card: #f5f4ef;
      --ink1: #0b0b0b;
      --ink2: #52514e;
      --muted: #898781;
      --grid: #e1e0d9;
      --axis: #c3c2b7;
      --v8: #2a78d6;
      --v0: #eb6834;
      --mid: #1baf7a;
      --aux: #eda100;
      --good: #006300;
      --wash-v8: rgba(42, 120, 214, 0.11);
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      :root:where(:not([data-theme="light"])) .viz, .viz:root {
        --bg: #1a1a19;
        --card: #232321;
        --ink1: #f0efec;
        --ink2: #c3c2b7;
        --muted: #898781;
        --grid: #2c2c2a;
        --axis: #383835;
        --v8: #3987e5;
        --v0: #d95926;
        --mid: #199e70;
        --aux: #c98500;
        --good: #0ca30c;
        --wash-v8: rgba(57, 135, 229, 0.16);
      }
    }
    :root[data-theme="dark"] .viz {
      --bg: #1a1a19;
      --card: #232321;
      --ink1: #f0efec;
      --ink2: #c3c2b7;
      --muted: #898781;
      --grid: #2c2c2a;
      --axis: #383835;
      --v8: #3987e5;
      --v0: #d95926;
      --mid: #199e70;
      --aux: #c98500;
      --good: #0ca30c;
      --wash-v8: rgba(57, 135, 229, 0.16);
    }
    .num { font-variant-numeric: tabular-nums; }
  </style>"""


def esc(text) -> str:
    return html.escape(str(text), quote=True)


def build_svg_overview(d: dict) -> str:
    w, h = 960, 650
    lines = [
        f'<svg class="viz" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="otu-ov-title otu-ov-desc">',
        '  <title id="otu-ov-title">official-tools-use 八轮优化跨基准零过拟合总览、五档分布外曲线与错因消解</title>',
        '  <desc id="otu-ov-desc">上幅对比主干基线 mainline-v0 与锁定采纳版 v8 在六套正交评测集（含封存留出集 View 2/5 与全新 OOD 新鲜集 View 1/1）上的表现；下左展示 76 题零重叠分布外集全五档推理单调性曲线；下右展示全五档失分桶消解。</desc>',
        svg_style_block(),
        f'  <rect x="0" y="0" width="{w}" height="{h}" rx="10" fill="var(--bg)" />',
        '  <text x="24" y="28" font-size="14.5" font-weight="600" fill="var(--ink1)">A. 六套正交评测集配对总览（high 档，留出集与全新 OOD 新鲜集增益反超基础调优集，证伪过拟合）</text>',
        '  <rect x="24" y="40" width="11" height="11" rx="2" fill="var(--v0)" />',
        '  <text x="40" y="50" font-size="11.5" fill="var(--ink2)">主干原版基线 mainline-v0 (117f4d4714)</text>',
        '  <rect x="290" y="40" width="11" height="11" rx="2" fill="var(--v8)" />',
        '  <text x="306" y="50" font-size="11.5" fill="var(--ink2)">现行锁定采纳版 v8 (f2b70ec374 · 四次 opus 盲审 0 OVERFIT)</text>',
    ]

    # Panel A: 6 suites horizontal paired bars (0..100% -> x 220..720, width 500, leaving 240px on right for labels)
    x0, xw = 220, 500
    y_top, y_bot = 66, 306
    for pct in (0, 20, 40, 60, 80, 100):
        gx = x0 + xw * pct / 100.0
        stroke = "var(--axis)" if pct == 0 else "var(--grid)"
        lines.append(f'  <line x1="{gx:.1f}" y1="{y_top}" x2="{gx:.1f}" y2="{y_bot}" stroke="{stroke}" stroke-width="1" />')
        lines.append(f'  <text class="num" x="{gx:.1f}" y="{y_bot + 16}" font-size="10.5" fill="var(--muted)" text-anchor="middle">{pct}%</text>')

    suites = [
        ("基础调优集 (85题×7家)", d["base85_tuning"]["arms"]["mainline_v0"]["tiers"]["high"]["rate_pct"], d["base85_tuning"]["arms"]["v7"]["tiers"]["high"]["rate_pct"], "n=595"),
        ("高难挑战调优 (34题×7家)", d["hard34_tuning"]["arms"]["mainline_v0"]["tiers"]["high"]["rate_pct"], d["hard34_tuning"]["arms"]["v8"]["tiers"]["high"]["rate_pct"], "n=238"),
        ("封存留出集 2/5 (42题×7家)", d["holdout42"]["arms"]["mainline_v0"]["tiers"]["high"]["rate_pct"], d["holdout42"]["arms"]["v8"]["tiers"]["high"]["rate_pct"], "零重叠"),
        ("全新 OOD 新鲜集 1/1 (34题)", d["fresh34"]["arms"]["mainline_v0"]["tiers"]["high"]["rate_pct"], d["fresh34"]["arms"]["v8"]["tiers"]["high"]["rate_pct"], "零重叠"),
        ("dsh 编译故障韧性 (8场景)", round(d["dsh_v0_vs_v8"]["mainline_v0"]["high"]["rate"] * 100, 2), round(d["dsh_v0_vs_v8"]["v8"]["high"]["rate"] * 100, 2), "省费32%"),
        ("第三方多轮第2阶 (solved)", d["stage2_multiturn_summary"]["medium_110_pairs"]["v0_solved_pct"], d["stage2_multiturn_summary"]["medium_110_pairs"]["v5_solved_pct"], "快31.3s"),
    ]
    for idx, (label, r0, r8, note) in enumerate(suites):
        cy = 76 + idx * 39
        w0 = max(2.0, xw * r0 / 100.0)
        w8 = max(2.0, xw * r8 / 100.0)
        diff = r8 - r0
        lines.append(f'  <text x="{x0 - 10}" y="{cy + 16}" font-size="11.5" font-weight="600" fill="var(--ink1)" text-anchor="end">{esc(label)}</text>')
        # 2px surface gap between adjacent 11px bars (dataviz mark spec: <=24px thick, 2px gap, rounded data-end)
        lines.append(f'  <rect x="{x0}" y="{cy}" width="{w0:.1f}" height="11" rx="2.5" fill="var(--v0)" />')
        lines.append(f'  <text class="num" x="{x0 + w0 + 6:.1f}" y="{cy + 9.5}" font-size="10" fill="var(--ink2)">{r0:.1f}%</text>')
        lines.append(f'  <rect x="{x0}" y="{cy + 13}" width="{w8:.1f}" height="11" rx="2.5" fill="var(--v8)" />')
        lines.append(f'  <text class="num" x="{x0 + w8 + 6:.1f}" y="{cy + 22.5}" font-size="10.5" font-weight="600" fill="var(--ink1)">{r8:.1f}% (+{diff:.1f}pp · {esc(note)})</text>')

    lines.append(f'  <line x1="24" y1="338" x2="{w - 24}" y2="338" stroke="var(--grid)" stroke-width="1" />')

    # Panel B (bottom-left): 5-tier OOD curve (holdout42 + fresh34 = 76 items x 7 families = 532 calls/tier)
    lines.append('  <text x="24" y="362" font-size="13.5" font-weight="600" fill="var(--ink1)">B. 分布外盲测总集（留出+新鲜 76 题，532 次/档）五档曲线</text>')
    lx0, lxw, ly_top, ly_bot = 62, 376, 390, 595
    y_min, y_max = 50.0, 100.0

    def py_of(pct):
        return ly_bot - (pct - y_min) / (y_max - y_min) * (ly_bot - ly_top)

    for yv in (50, 60, 70, 80, 90, 100):
        yy = py_of(yv)
        st_c = "var(--axis)" if yv == 50 else "var(--grid)"
        lines.append(f'  <line x1="{lx0}" y1="{yy:.1f}" x2="{lx0 + lxw}" y2="{yy:.1f}" stroke="{st_c}" stroke-width="1" />')
        lines.append(f'  <text class="num" x="{lx0 - 8}" y="{yy + 4:.1f}" font-size="10" fill="var(--muted)" text-anchor="end">{yv}%</text>')

    xs = [lx0 + i * (lxw / 4.0) for i in range(5)]
    v0_pts = [(xs[i], py_of(d["ood76"]["arms"]["mainline_v0"]["tiers"][t]["rate_pct"])) for i, t in enumerate(TIERS)]
    v8_pts = [(xs[i], py_of(d["ood76"]["arms"]["v8"]["tiers"][t]["rate_pct"])) for i, t in enumerate(TIERS)]

    poly_pts = " ".join(f"{x:.1f},{y:.1f}" for x, y in v8_pts + list(reversed(v0_pts)))
    lines.append(f'  <polygon points="{poly_pts}" fill="var(--wash-v8)" />')
    lines.append('  <polyline fill="none" stroke="var(--v0)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="' + " ".join(f"{x:.1f},{y:.1f}" for x, y in v0_pts) + '" />')
    lines.append('  <polyline fill="none" stroke="var(--v8)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="' + " ".join(f"{x:.1f},{y:.1f}" for x, y in v8_pts) + '" />')

    for i, t in enumerate(TIERS):
        lines.append(f'  <text x="{xs[i]:.1f}" y="{ly_bot + 18}" font-size="11" font-weight="600" fill="var(--ink2)" text-anchor="middle">{t}</text>')
        r0 = d["ood76"]["arms"]["mainline_v0"]["tiers"][t]["rate_pct"]
        r8 = d["ood76"]["arms"]["v8"]["tiers"][t]["rate_pct"]
        lines.append(f'  <circle cx="{v0_pts[i][0]:.1f}" cy="{v0_pts[i][1]:.1f}" r="4.2" fill="var(--v0)" stroke="var(--bg)" stroke-width="2" />')
        lines.append(f'  <circle cx="{v8_pts[i][0]:.1f}" cy="{v8_pts[i][1]:.1f}" r="4.2" fill="var(--v8)" stroke="var(--bg)" stroke-width="2" />')
        if i in (0, 1, 4):
            anchor = "start" if i == 0 else ("end" if i == 4 else "middle")
            dx = 4 if i == 0 else (-4 if i == 4 else 0)
            lines.append(f'  <text class="num" x="{v8_pts[i][0] + dx:.1f}" y="{v8_pts[i][1] - 9:.1f}" font-size="10.2" font-weight="600" fill="var(--ink1)" text-anchor="{anchor}">{r8:.1f}%</text>')
            lines.append(f'  <text class="num" x="{v0_pts[i][0] + dx:.1f}" y="{v0_pts[i][1] + 15:.1f}" font-size="10" fill="var(--ink2)" text-anchor="{anchor}">{r0:.1f}%</text>')

    dmax0 = d["ood76"]["arms"]["mainline_v0"]["dmax_pp"]
    dmax8 = d["ood76"]["arms"]["v8"]["dmax_pp"]
    lines.append(f'  <text class="num" x="{lx0}" y="{h - 14}" font-size="10.8" fill="var(--ink2)">五档最大回撤 D_max：mainline-v0 {dmax0:.2f}pp → v8 {dmax8:.2f}pp</text>')

    # Panel C (bottom-right): OOD Failure-Mode Decomposition (stacked horizontal bars, % of 532 calls/tier)
    rx0, rxw = 566, 286
    lines.append('  <text x="488" y="362" font-size="13.5" font-weight="600" fill="var(--ink1)">C. 分布外五档失分率拆解（越短越好，2px 表面分隔）</text>')
    lines.append('  <rect x="488" y="373" width="10" height="10" rx="2" fill="var(--v0)" /><text x="502" y="382" font-size="10.5" fill="var(--ink2)">Schema/参数错</text>')
    lines.append('  <rect x="594" y="373" width="10" height="10" rx="2" fill="var(--aux)" /><text x="608" y="382" font-size="10.5" fill="var(--ink2)">防御探路 Hedge</text>')
    lines.append('  <rect x="708" y="373" width="10" height="10" rx="2" fill="var(--mid)" /><text x="722" y="382" font-size="10.5" fill="var(--ink2)">工具/边界偏航</text>')

    max_err_scale = 45.0
    for ep in (0, 15, 30, 45):
        gx = rx0 + rxw * ep / max_err_scale
        st_c = "var(--axis)" if ep == 0 else "var(--grid)"
        lines.append(f'  <line x1="{gx:.1f}" y1="394" x2="{gx:.1f}" y2="596" stroke="{st_c}" stroke-width="1" />')
        lines.append(f'  <text class="num" x="{gx:.1f}" y="613" font-size="10" fill="var(--muted)" text-anchor="middle">{ep}%</text>')

    for i, t in enumerate(TIERS):
        ry = 401 + i * 39
        lines.append(f'  <text x="{rx0 - 8}" y="{ry + 16}" font-size="11" font-weight="600" fill="var(--ink1)" text-anchor="end">{t}</text>')
        for sub_idx, (arm, tag) in enumerate([("mainline_v0", "v0"), ("v8", "v8")]):
            tr = d["ood76"]["arms"][arm]["tiers"][t]
            parts = [
                ("var(--v0)", tr["schema_err_pct"]),
                ("var(--aux)", tr["hedge_pct"]),
                ("var(--mid)", tr["routing_err_pct"]),
            ]
            cx = float(rx0)
            by = ry + sub_idx * 13
            tot_err = round(100.0 - tr["rate_pct"], 1)
            for col, val in parts:
                if val <= 0.15:
                    continue
                seg_w = max(1.5, rxw * val / max_err_scale - 1.5)
                lines.append(f'  <rect x="{cx:.1f}" y="{by}" width="{seg_w:.1f}" height="10.5" rx="2" fill="{col}" />')
                cx += seg_w + 2.0
            fw = "600" if arm == "v8" else "400"
            ink = "var(--ink1)" if arm == "v8" else "var(--ink2)"
            lines.append(f'  <text class="num" x="{cx + 3:.1f}" y="{by + 9}" font-size="9.8" font-weight="{fw}" fill="{ink}">{tag}: {tot_err:.1f}%</text>')

    lines.append("</svg>\n")
    return "\n".join(lines)


def build_svg_small_multiples(d: dict) -> str:
    w, h = 960, 560
    lines = [
        f'<svg class="viz" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="otu-sm-title otu-sm-desc">',
        '  <title id="otu-sm-title">7 大官方模型家族在分布外盲测集（留出+新鲜 76 题）上的全五档推理强度小多图</title>',
        '  <desc id="otu-sm-desc">2×4 小多图逐家对比 mainline-v0（橙色）与锁定采纳版 v8（蓝色）在 low、medium、high、xhigh、max 五个推理档位上的 pass@1 通过率与五档最大回撤 D_max。</desc>',
        svg_style_block(),
        f'  <rect x="0" y="0" width="{w}" height="{h}" rx="10" fill="var(--bg)" />',
        '  <text x="24" y="28" font-size="14.5" font-weight="600" fill="var(--ink1)">7 大官方模型家族 × 全 5 档推理强度（low → max）分布外盲测小多图（留出 42 题 + 新鲜 OOD 34 题 = 380 次/家族）</text>',
        '  <circle cx="30" cy="46" r="4.2" fill="var(--v8)" /><text x="40" y="50" font-size="11.5" fill="var(--ink2)">现行采纳版 v8（7/7 家族五档均分全部正增长）</text>',
        '  <circle cx="330" cy="46" r="4.2" fill="var(--v0)" /><text x="340" y="50" font-size="11.5" fill="var(--ink2)">主干原版 mainline-v0（橙色，单轴 40%–100% 统一刻度）</text>',
    ]

    facets = [(MODEL_SHORT[m], m) for m in MODELS] + [("7 家族等权平均 (Equal Mean)", "__MEAN__")]
    cw, ch = 218, 224
    gx0, gy0, gap_x, gap_y = 24, 68, 13, 18
    y_min, y_max = 40.0, 100.0

    for idx, (title, mkey) in enumerate(facets):
        col, row = idx % 4, idx // 4
        fx = gx0 + col * (cw + gap_x)
        fy = gy0 + row * (ch + gap_y)
        is_mean = mkey == "__MEAN__"
        lines.append(f'  <rect x="{fx}" y="{fy}" width="{cw}" height="{ch}" rx="7" fill="var(--card)" />')
        lines.append(f'  <text x="{fx + 12}" y="{fy + 20}" font-size="12" font-weight="600" fill="var(--ink1)">{esc(title)}</text>')

        if is_mean:
            r0s = [d["ood76"]["arms"]["mainline_v0"]["tiers"][t]["rate_pct"] for t in TIERS]
            r8s = [d["ood76"]["arms"]["v8"]["tiers"][t]["rate_pct"] for t in TIERS]
            dm0 = d["ood76"]["arms"]["mainline_v0"]["dmax_pp"]
            dm8 = d["ood76"]["arms"]["v8"]["dmax_pp"]
        else:
            f0 = d["ood76"]["arms"]["mainline_v0"]["by_family"][mkey]
            f8 = d["ood76"]["arms"]["v8"]["by_family"][mkey]
            r0s = [f0[t]["rate_pct"] for t in TIERS]
            r8s = [f8[t]["rate_pct"] for t in TIERS]
            dm0, dm8 = f0["dmax_pp"], f8["dmax_pp"]

        gain_mean = sum(r8s) / 5.0 - sum(r0s) / 5.0
        lines.append(f'  <text class="num" x="{fx + 12}" y="{fy + 36}" font-size="10" fill="var(--ink2)">五档均差 {gain_mean:+.1f}pp · D_max {dm0:.1f}→{dm8:.1f}pp</text>')

        px0, pxw, py_t, py_b = fx + 32, cw - 66, fy + 54, fy + ch - 28

        def fy_of(v):
            v_clamped = max(y_min, min(y_max, v))
            return py_b - (v_clamped - y_min) / (y_max - y_min) * (py_b - py_t)

        for yv in (40, 60, 80, 100):
            yy = fy_of(yv)
            st_c = "var(--axis)" if yv == 40 else "var(--grid)"
            lines.append(f'  <line x1="{px0}" y1="{yy:.1f}" x2="{px0 + pxw}" y2="{yy:.1f}" stroke="{st_c}" stroke-width="1" />')
            lines.append(f'  <text class="num" x="{px0 - 5}" y="{yy + 3.5:.1f}" font-size="9.2" fill="var(--muted)" text-anchor="end">{yv}</text>')

        xs = [px0 + i * (pxw / 4.0) for i in range(5)]
        p0 = [(xs[i], fy_of(r0s[i])) for i in range(5)]
        p8 = [(xs[i], fy_of(r8s[i])) for i in range(5)]
        lines.append('  <polyline fill="none" stroke="var(--v0)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="' + " ".join(f"{x:.1f},{y:.1f}" for x, y in p0) + '" />')
        lines.append('  <polyline fill="none" stroke="var(--v8)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" points="' + " ".join(f"{x:.1f},{y:.1f}" for x, y in p8) + '" />')

        t_short = ["L", "M", "H", "XH", "MX"]
        for i in range(5):
            lines.append(f'  <text x="{xs[i]:.1f}" y="{py_b + 15}" font-size="9.5" fill="var(--muted)" text-anchor="middle">{t_short[i]}</text>')
            lines.append(f'  <circle cx="{p0[i][0]:.1f}" cy="{p0[i][1]:.1f}" r="3.5" fill="var(--v0)" stroke="var(--card)" stroke-width="1.8" />')
            lines.append(f'  <circle cx="{p8[i][0]:.1f}" cy="{p8[i][1]:.1f}" r="3.8" fill="var(--v8)" stroke="var(--card)" stroke-width="1.8" />')

        # Left start labels (above/below L) and right end labels (cleanly to the right of MX dot, zero line crossing!)
        y8_l, y0_l = p8[0][1] - 7, p0[0][1] + 13
        if abs(y8_l - y0_l) < 11:
            y8_l -= 4
            y0_l += 4
        lines.append(f'  <text class="num" x="{xs[0] + 2:.1f}" y="{y8_l:.1f}" font-size="9.4" font-weight="600" fill="var(--ink1)" text-anchor="start">{r8s[0]:.0f}%</text>')
        lines.append(f'  <text class="num" x="{xs[0] + 2:.1f}" y="{y0_l:.1f}" font-size="9.2" fill="var(--ink2)" text-anchor="start">{r0s[0]:.0f}%</text>')

        y8_r, y0_r = p8[4][1] + 3, p0[4][1] + 3
        if abs(y8_r - y0_r) < 11:
            y8_r -= 6
            y0_r += 6
        lines.append(f'  <text class="num" x="{xs[4] + 6:.1f}" y="{y8_r:.1f}" font-size="9.4" font-weight="600" fill="var(--ink1)" text-anchor="start">{r8s[4]:.0f}%</text>')
        lines.append(f'  <text class="num" x="{xs[4] + 6:.1f}" y="{y0_r:.1f}" font-size="9.2" fill="var(--ink2)" text-anchor="start">{r0s[4]:.0f}%</text>')

    lines.append("</svg>\n")
    return "\n".join(lines)


def build_svg_guard_vs_climb(d: dict) -> str:
    w, h = 960, 490
    lines = [
        f'<svg class="viz" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="otu-gc-title otu-gc-desc">',
        '  <title id="otu-gc-title">推理单调性双角色解耦（Guard 护栏题 vs Climb 爬升题）与七大高难/运行时机制增益</title>',
        '  <desc id="otu-gc-desc">左栏展示分布外盲测集在信息完备护栏题与多约束/恢复爬升题上的五档推理曲线；右栏展示深层嵌套、未知恢复、近阈值、同轮多工具、七语种多轮盲区与 dsh 运行时机制的配对提升。</desc>',
        svg_style_block(),
        f'  <rect x="0" y="0" width="{w}" height="{h}" rx="10" fill="var(--bg)" />',
        '  <text x="24" y="28" font-size="14" font-weight="600" fill="var(--ink1)">A. 分布外双角色五档解耦（护栏题 vs 爬升题）</text>',
        '  <rect x="24" y="39" width="10" height="10" rx="2" fill="var(--v0)" /><text x="39" y="48" font-size="11" fill="var(--ink2)">mainline-v0</text>',
        '  <rect x="132" y="39" width="10" height="10" rx="2" fill="var(--v8)" /><text x="147" y="48" font-size="11" fill="var(--ink2)">v8 锁定采纳版</text>',
    ]

    y_min, y_max = 45.0, 100.0
    for sub_i, (sub_title, key_pct) in enumerate([("护栏题 non_degradation_guard", "guard_pct"), ("爬升题 reasoning_climb", "climb_pct")]):
        sx = 48 + sub_i * 226
        sw = 178
        sy_t, sy_b = 92, 420
        lines.append(f'  <text x="{sx}" y="74" font-size="11.5" font-weight="600" fill="var(--ink1)">{esc(sub_title)}</text>')

        def sy_of(v):
            return sy_b - (max(y_min, min(y_max, v)) - y_min) / (y_max - y_min) * (sy_b - sy_t)

        for yv in (50, 60, 70, 80, 90, 100):
            yy = sy_of(yv)
            lines.append(f'  <line x1="{sx}" y1="{yy:.1f}" x2="{sx + sw}" y2="{yy:.1f}" stroke="var(--grid)" stroke-width="1" />')
            if sub_i == 0:
                lines.append(f'  <text class="num" x="{sx - 6}" y="{yy + 3.5:.1f}" font-size="9.5" fill="var(--muted)" text-anchor="end">{yv}%</text>')
        lines.append(f'  <line x1="{sx}" y1="{sy_b}" x2="{sx + sw}" y2="{sy_b}" stroke="var(--axis)" stroke-width="1" />')

        xs = [sx + i * (sw / 4.0) for i in range(5)]
        r0s = [d["ood76"]["arms"]["mainline_v0"]["tiers"][t][key_pct] for t in TIERS]
        r8s = [d["ood76"]["arms"]["v8"]["tiers"][t][key_pct] for t in TIERS]
        p0 = [(xs[i], sy_of(r0s[i])) for i in range(5)]
        p8 = [(xs[i], sy_of(r8s[i])) for i in range(5)]
        poly = " ".join(f"{x:.1f},{y:.1f}" for x, y in p8 + list(reversed(p0)))
        lines.append(f'  <polygon points="{poly}" fill="var(--wash-v8)" />')
        lines.append('  <polyline fill="none" stroke="var(--v0)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="' + " ".join(f"{x:.1f},{y:.1f}" for x, y in p0) + '" />')
        lines.append('  <polyline fill="none" stroke="var(--v8)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="' + " ".join(f"{x:.1f},{y:.1f}" for x, y in p8) + '" />')
        for i, t in enumerate(TIERS):
            lines.append(f'  <text x="{xs[i]:.1f}" y="{sy_b + 16}" font-size="10" fill="var(--ink2)" text-anchor="middle">{t}</text>')
            lines.append(f'  <circle cx="{p0[i][0]:.1f}" cy="{p0[i][1]:.1f}" r="3.8" fill="var(--v0)" stroke="var(--bg)" stroke-width="2" />')
            lines.append(f'  <circle cx="{p8[i][0]:.1f}" cy="{p8[i][1]:.1f}" r="4.0" fill="var(--v8)" stroke="var(--bg)" stroke-width="2" />')
            if i in (0, 2, 4):
                anc = "start" if i == 0 else ("end" if i == 4 else "middle")
                lines.append(f'  <text class="num" x="{p8[i][0]:.1f}" y="{p8[i][1] - 8:.1f}" font-size="9.6" font-weight="600" fill="var(--ink1)" text-anchor="{anc}">{r8s[i]:.1f}%</text>')
                lines.append(f'  <text class="num" x="{p0[i][0]:.1f}" y="{p0[i][1] + 14:.1f}" font-size="9.4" fill="var(--ink2)" text-anchor="{anc}">{r0s[i]:.1f}%</text>')

    # Panel B (right): 7 high-difficulty & runtime mechanism categories at high effort
    bx0, bxw = 640, 195
    lines.append('  <text x="488" y="28" font-size="14" font-weight="600" fill="var(--ink1)">B. 七大高难契约与运行时机制分类配对增益（high 档）</text>')
    for pct in (0, 25, 50, 75, 100):
        gx = bx0 + bxw * pct / 100.0
        st_c = "var(--axis)" if pct == 0 else "var(--grid)"
        lines.append(f'  <line x1="{gx:.1f}" y1="64" x2="{gx:.1f}" y2="432" stroke="{st_c}" stroke-width="1" />')
        lines.append(f'  <text class="num" x="{gx:.1f}" y="448" font-size="10" fill="var(--muted)" text-anchor="middle">{pct}%</text>')

    h_v0_cells = d["hard34_tuning"]["arms"]["mainline_v0"]["tiers"]["high"]["by_cell"]
    h_v8_cells = d["hard34_tuning"]["arms"]["v8"]["tiers"]["high"]["by_cell"]
    dsh0 = d["dsh_v0_vs_v8"]["mainline_v0"]["high"]["by_category"]
    dsh8 = d["dsh_v0_vs_v8"]["v8"]["high"]["by_category"]
    cats = [
        ("深层嵌套契约 (hard_nested)", h_v0_cells["hard_nested"], h_v8_cells["hard_nested"]),
        ("未知结局恢复 (hard_recovery)", h_v0_cells["hard_recovery"], h_v8_cells["hard_recovery"]),
        ("近阈值与边界 (hard_threshold)", h_v0_cells["hard_threshold"], h_v8_cells["hard_threshold"]),
        ("同轮双工具接力 (multi_tool)", h_v0_cells["hard_multi_tool"], h_v8_cells["hard_multi_tool"]),
        ("七语种多轮盲区 (fresh_ood)", d["fresh34"]["arms"]["mainline_v0"]["tiers"]["high"]["rate_pct"], d["fresh34"]["arms"]["v8"]["tiers"]["high"]["rate_pct"]),
        ("dsh 异常后版本核实", round(dsh0["post_exception_verify"]["rate"] * 100, 1), round(dsh8["post_exception_verify"]["rate"] * 100, 1)),
        ("dsh 部分结果保游标", round(dsh0["partial_results"]["rate"] * 100, 1), round(dsh8["partial_results"]["rate"] * 100, 1)),
    ]
    for i, (clabel, v0v, v8v) in enumerate(cats):
        cy = 74 + i * 51
        w0 = max(2.0, bxw * v0v / 100.0)
        w8 = max(2.0, bxw * v8v / 100.0)
        lines.append(f'  <text x="{bx0 - 8}" y="{cy + 15}" font-size="10.8" font-weight="600" fill="var(--ink1)" text-anchor="end">{esc(clabel)}</text>')
        lines.append(f'  <rect x="{bx0}" y="{cy}" width="{w0:.1f}" height="10.5" rx="2.5" fill="var(--v0)" />')
        lines.append(f'  <rect x="{bx0}" y="{cy + 12.5}" width="{w8:.1f}" height="10.5" rx="2.5" fill="var(--v8)" />')
        lines.append(f'  <text class="num" x="{bx0 + max(w0, w8) + 6:.1f}" y="{cy + 17}" font-size="10" font-weight="600" fill="var(--ink1)">{v0v:.1f}% → {v8v:.1f}%</text>')

    lines.append("</svg>\n")
    return "\n".join(lines)


def build_svg_pareto(d: dict) -> str:
    w, h = 960, 490
    lines = [
        f'<svg class="viz" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="otu-pa-title otu-pa-desc">',
        '  <title id="otu-pa-title">成本—性能帕累托前沿迁移（7 大模型家族）与多轮资源/时延节省比率</title>',
        '  <desc id="otu-pa-desc">左栏展示 7 大官方模型家族在分布外盲测集上从 mainline-v0 到 v8 的每百次调用美元花费与通过率迁移向量及帕累托前沿；右栏展示多轮请求数、重发上下文负担、中位耗时与故障恢复花费相对基线（100%）的压缩比例。</desc>',
        svg_style_block(),
        f'  <rect x="0" y="0" width="{w}" height="{h}" rx="10" fill="var(--bg)" />',
        '  <text x="24" y="28" font-size="14" font-weight="600" fill="var(--ink1)">A. 分布外成本—性能帕累托前沿迁移（越靠左上角越优：更准且更省）</text>',
        '  <circle cx="30" cy="45" r="4" fill="var(--v0)" /><text x="40" y="49" font-size="11" fill="var(--ink2)">mainline-v0 起点</text>',
        '  <circle cx="164" cy="45" r="4.5" fill="var(--v8)" /><text x="175" y="49" font-size="11" fill="var(--ink2)">v8 终点（箭头指向同家族迁移，蓝线为 v8 帕累托前沿）</text>',
    ]

    px0, pxw, py_t, py_b = 64, 396, 76, 424
    # X: USD per 100 calls (0 to max_x), Y: OOD pass@1 5-tier mean (40% to 100%)
    fam0 = d["ood76"]["arms"]["mainline_v0"]["by_family"]
    fam8 = d["ood76"]["arms"]["v8"]["by_family"]
    all_costs = [fam0[m]["usd_per_100"] for m in MODELS] + [fam8[m]["usd_per_100"] for m in MODELS]
    x_max = max(3.0, round(max(all_costs) * 1.15, 1))
    y_min, y_max = 40.0, 100.0

    def sx_of(c):
        return px0 + min(c, x_max) / x_max * pxw

    def sy_of(p):
        return py_b - (max(y_min, min(y_max, p)) - y_min) / (y_max - y_min) * (py_b - py_t)

    for yv in (40, 55, 70, 85, 100):
        yy = sy_of(yv)
        st_c = "var(--axis)" if yv == 40 else "var(--grid)"
        lines.append(f'  <line x1="{px0}" y1="{yy:.1f}" x2="{px0 + pxw}" y2="{yy:.1f}" stroke="{st_c}" stroke-width="1" />')
        lines.append(f'  <text class="num" x="{px0 - 8}" y="{yy + 3.5:.1f}" font-size="9.8" fill="var(--muted)" text-anchor="end">{yv}%</text>')

    for step_i in range(5):
        xv = round(x_max * step_i / 4.0, 2)
        xx = sx_of(xv)
        st_c = "var(--axis)" if step_i == 0 else "var(--grid)"
        lines.append(f'  <line x1="{xx:.1f}" y1="{py_t}" x2="{xx:.1f}" y2="{py_b}" stroke="{st_c}" stroke-width="1" />')
        lines.append(f'  <text class="num" x="{xx:.1f}" y="{py_b + 16}" font-size="9.8" fill="var(--muted)" text-anchor="middle">${xv:.2f}</text>')
    lines.append(f'  <text x="{px0 + pxw / 2:.1f}" y="{py_b + 36}" font-size="10.8" fill="var(--ink2)" text-anchor="middle">每 100 次分布外请求实付成本（USD，向左更省）</text>')

    # Compute v8 Pareto frontier (non-dominated: sorted by ascending cost, strictly increasing accuracy)
    pts8 = sorted([(fam8[m]["usd_per_100"], fam8[m]["mean_5tier_pct"], m) for m in MODELS])
    pareto = []
    best_y = -1.0
    for c_val, p_val, m in pts8:
        if p_val > best_y:
            pareto.append((sx_of(c_val), sy_of(p_val)))
            best_y = p_val
    if len(pareto) >= 2:
        lines.append('  <polyline fill="none" stroke="var(--v8)" stroke-width="1.6" stroke-opacity="0.45" points="' + " ".join(f"{x:.1f},{y:.1f}" for x, y in pareto) + '" />')

    # Draw migration vectors & markers first, then non-colliding labels on top
    label_nodes = []
    placed_ys = []
    for m in sorted(MODELS, key=lambda mk: -fam8[mk]["mean_5tier_pct"]):
        x1, y1 = sx_of(fam0[m]["usd_per_100"]), sy_of(fam0[m]["mean_5tier_pct"])
        x2, y2 = sx_of(fam8[m]["usd_per_100"]), sy_of(fam8[m]["mean_5tier_pct"])
        lines.append(f'  <line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="var(--muted)" stroke-width="1.4" />')
        lines.append(f'  <circle cx="{x1:.1f}" cy="{y1:.1f}" r="4.2" fill="var(--v0)" stroke="var(--bg)" stroke-width="2" />')
        lines.append(f'  <circle cx="{x2:.1f}" cy="{y2:.1f}" r="5.0" fill="var(--v8)" stroke="var(--bg)" stroke-width="2" />')
        if "gemini" in m:
            anc, dx, ly = "end", -8, y2 - 10
        elif "grok" in m:
            anc, dx, ly = "start", 8, y2 + 11
        elif "gpt-6.2" in m:
            anc, dx, ly = "start", 8, y2 + 2
        elif "kimi" in m:
            anc, dx, ly = "end", -8, y2 - 8
        elif "sonnet" in m:
            anc, dx, ly = "start", 8, y2 - 7
        else:
            anc, dx, ly = "start", 8, y2 - 7
            for py_prev, px_prev in placed_ys:
                if abs(ly - py_prev) < 13 and abs(x2 - px_prev) < 135:
                    ly = py_prev + 14
        placed_ys.append((ly, x2))
        label_nodes.append(
            f'  <text class="num" x="{x2 + dx:.1f}" y="{ly:.1f}" font-size="10" font-weight="600" fill="var(--ink1)" text-anchor="{anc}" paint-order="stroke" stroke="var(--bg)" stroke-width="3">{esc(MODEL_SHORT[m])} ({fam8[m]["mean_5tier_pct"]:.1f}%)</text>'
        )
    lines.extend(label_nodes)

    # Panel B (right): Resource & Latency Frugality (% of baseline, single shared 0%..110% scale)
    rx0, rxw = 660, 236
    lines.append('  <text x="500" y="28" font-size="14" font-weight="600" fill="var(--ink1)">B. 资源、时延与多轮上下文负担（相对基线 100%，越短越省）</text>')
    for pct in (0, 50, 100):
        gx = rx0 + rxw * pct / 110.0
        st_c = "var(--axis)" if pct in (0, 100) else "var(--grid)"
        lines.append(f'  <line x1="{gx:.1f}" y1="76" x2="{gx:.1f}" y2="424" stroke="{st_c}" stroke-width="1" />')
        lbl = "100% (基线)" if pct == 100 else f"{pct}%"
        lines.append(f'  <text class="num" x="{gx:.1f}" y="442" font-size="10" fill="var(--muted)" text-anchor="middle">{lbl}</text>')

    dsh_c0 = d["dsh_v0_vs_v8"]["mainline_v0"]["high"]["spent_usd"]
    dsh_c8 = d["dsh_v0_vs_v8"]["v8"]["high"]["spent_usd"]
    dsh_ratio = round(dsh_c8 / max(0.0001, dsh_c0) * 100, 1)
    res_items = [
        ("说明散文字节 (26工具)", 100.0, round(32347 / 44507 * 100, 1), "44.5KB → 32.3KB (-27.3%)"),
        ("留出集 1/5 单批成本 (med)", 100.0, round(1.5915 / 2.8297 * 100, 1), "$2.83 → $1.59 (-43.8%)"),
        ("dsh 故障恢复成本 (high)", 100.0, min(108.0, dsh_ratio), f"${dsh_c0:.2f} → ${dsh_c8:.2f} ({dsh_ratio - 100:+.1f}%)"),
        ("第2阶多轮中位耗时 (med)", 100.0, round(209.05 / 240.37 * 100, 1), "240.4s → 209.1s (-13.0%)"),
        ("第2阶每题模型请求数 (high)", 100.0, round(10.96 / 12.15 * 100, 1), "12.15 → 10.96 (-9.8%)"),
        ("第2阶重发上下文负担 (high)", 100.0, round(1.306 / 1.461 * 100, 1), "1.46MB → 1.31MB (-10.6%)"),
    ]
    for i, (rlabel, b_pct, v_pct, detail) in enumerate(res_items):
        ry = 88 + i * 55
        wb = rxw * b_pct / 110.0
        wv = rxw * v_pct / 110.0
        lines.append(f'  <text x="{rx0 - 8}" y="{ry + 16}" font-size="10.8" font-weight="600" fill="var(--ink1)" text-anchor="end">{esc(rlabel)}</text>')
        lines.append(f'  <rect x="{rx0}" y="{ry}" width="{wb:.1f}" height="10" rx="2.5" fill="var(--v0)" />')
        lines.append(f'  <rect x="{rx0}" y="{ry + 12}" width="{wv:.1f}" height="11" rx="2.5" fill="var(--mid)" />')
        lines.append(f'  <text class="num" x="{rx0 + 4}" y="{ry + 36}" font-size="9.8" font-weight="600" fill="var(--ink2)">{esc(detail)}</text>')

    lines.append("</svg>\n")
    return "\n".join(lines)


def build_svg_language_and_tools(d: dict) -> str:
    w, h = 960, 540
    lines = [
        f'<svg class="viz" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="otu-lt-title otu-lt-desc">',
        '  <title id="otu-lt-title">七种文本语言泛化、测验组实测难度（L1/L2/L3）跃迁与 26 个官方工具五大功能域对比</title>',
        '  <desc id="otu-lt-desc">左上展示分布外盲测集在七种语言上的全五档通过率提升；左下展示 7 模型测验组在 110 道高难与分布外题上的 L1/L2/L3 实测难度跃迁；右栏展示 26 个官方工具五大架构域与系统提示词无关度对照。</desc>',
        svg_style_block(),
        f'  <rect x="0" y="0" width="{w}" height="{h}" rx="10" fill="var(--bg)" />',
        '  <text x="24" y="28" font-size="14" font-weight="600" fill="var(--ink1)">A. 七种文本语言分布外全五档泛化（7/7 语种全部提升）</text>',
        '  <rect x="24" y="39" width="10" height="10" rx="2" fill="var(--v0)" /><text x="39" y="48" font-size="11" fill="var(--ink2)">mainline-v0</text>',
        '  <rect x="132" y="39" width="10" height="10" rx="2" fill="var(--v8)" /><text x="147" y="48" font-size="11" fill="var(--ink2)">v8 锁定采纳版</text>',
    ]

    lx0, lxw = 112, 236
    for pct in (0, 50, 100):
        gx = lx0 + lxw * pct / 100.0
        st_c = "var(--axis)" if pct == 0 else "var(--grid)"
        lines.append(f'  <line x1="{gx:.1f}" y1="62" x2="{gx:.1f}" y2="302" stroke="{st_c}" stroke-width="1" />')
        lines.append(f'  <text class="num" x="{gx:.1f}" y="316" font-size="9.8" fill="var(--muted)" text-anchor="middle">{pct}%</text>')

    for i, lang in enumerate(["zh", "en", "fr", "ru", "ar", "ja", "ko"]):
        ly = 68 + i * 33
        r0 = d["ood_by_language"][lang]["mainline_v0"]["rate_pct"]
        r8 = d["ood_by_language"][lang]["v8"]["rate_pct"]
        w0 = max(2.0, lxw * r0 / 100.0)
        w8 = max(2.0, lxw * r8 / 100.0)
        lines.append(f'  <text x="{lx0 - 8}" y="{ly + 14}" font-size="10.8" font-weight="600" fill="var(--ink1)" text-anchor="end">{esc(LANG_LABELS[lang])}</text>')
        lines.append(f'  <rect x="{lx0}" y="{ly}" width="{w0:.1f}" height="9.5" rx="2" fill="var(--v0)" />')
        lines.append(f'  <rect x="{lx0}" y="{ly + 11.5}" width="{w8:.1f}" height="9.5" rx="2" fill="var(--v8)" />')
        lines.append(f'  <text class="num" x="{lx0 + max(w0, w8) + 6:.1f}" y="{ly + 16}" font-size="9.8" font-weight="600" fill="var(--ink1)">{r0:.1f}% → {r8:.1f}% (+{r8 - r0:.1f}pp)</text>')

    # Panel B (bottom-left): 7-Model Quiz Group Difficulty Migration (110 items = hard34 + holdout42 + fresh34)
    lines.append('  <text x="24" y="352" font-size="13.5" font-weight="600" fill="var(--ink1)">B. 七模型测验组实测难度跃迁（110 道高难+留出+新鲜题，high 档）</text>')
    dm = d["difficulty_migration_high"]
    tot_items = sum(dm[k]["mainline_v0"]["items"] for k in dm)
    v0_l1 = sum(dm[k]["mainline_v0"]["L1_easy"] for k in dm)
    v0_l2 = sum(dm[k]["mainline_v0"]["L2_medium"] for k in dm)
    v0_l3 = sum(dm[k]["mainline_v0"]["L3_hard"] for k in dm)
    v0_aw = sum(dm[k]["mainline_v0"]["all_wrong_7of7"] for k in dm)
    v8_l1 = sum(dm[k]["v8"]["L1_easy"] for k in dm)
    v8_l2 = sum(dm[k]["v8"]["L2_medium"] for k in dm)
    v8_l3 = sum(dm[k]["v8"]["L3_hard"] for k in dm)
    v8_aw = sum(dm[k]["v8"]["all_wrong_7of7"] for k in dm)

    # Tall segmented bar (26px tall, 2px surface gaps, dataviz Choose-a-Form rule for part-to-whole <=6 parts)
    lines.append('  <rect x="24" y="365" width="10" height="10" rx="2" fill="var(--mid)" /><text x="38" y="374" font-size="10.5" fill="var(--ink2)">L1 易 (&lt;1/3 错)</text>')
    lines.append('  <rect x="145" y="365" width="10" height="10" rx="2" fill="var(--aux)" /><text x="159" y="374" font-size="10.5" fill="var(--ink2)">L2 中 (1/3–2/3 错)</text>')
    lines.append('  <rect x="284" y="365" width="10" height="10" rx="2" fill="var(--v0)" /><text x="298" y="374" font-size="10.5" fill="var(--ink2)">L3 难 (&gt;2/3 错)</text>')

    sb_x, sb_w = 112, 316
    for idx_b, (bname, c1, c2, c3, aw) in enumerate([("mainline-v0", v0_l1, v0_l2, v0_l3, v0_aw), ("v8 现行", v8_l1, v8_l2, v8_l3, v8_aw)]):
        by = 392 + idx_b * 48
        lines.append(f'  <text x="{sb_x - 8}" y="{by + 17}" font-size="11" font-weight="600" fill="var(--ink1)" text-anchor="end">{bname}</text>')
        cx = float(sb_x)
        for cnt, col, txt_col in [(c1, "var(--mid)", "#ffffff"), (c2, "var(--aux)", "#0b0b0b"), (c3, "var(--v0)", "#ffffff")]:
            if cnt <= 0:
                continue
            sw = max(4.0, sb_w * cnt / tot_items - 2.0)
            lines.append(f'  <rect x="{cx:.1f}" y="{by}" width="{sw:.1f}" height="24" rx="4" fill="{col}" />')
            if sw >= 34:
                lines.append(f'  <text class="num" x="{cx + 8:.1f}" y="{by + 16}" font-size="10.5" font-weight="600" fill="{txt_col}">{cnt}题</text>')
            cx += sw + 2.0
        lines.append(f'  <text class="num" x="{sb_x}" y="{by + 38}" font-size="10" fill="var(--ink2)">L1={c1} · L2={c2} · L3={c3}（七家全错题：{aw} 道）</text>')

    # Panel C (right): 26 Official Tools in 5 Functional Domains + System-Prompt Agnosticism
    rx0, rxw = 668, 200
    lines.append('  <text x="478" y="28" font-size="14" font-weight="600" fill="var(--ink1)">C. 26 个官方工具五大架构域与系统提示词无关度</text>')
    for pct in (0, 50, 100):
        gx = rx0 + rxw * pct / 100.0
        st_c = "var(--axis)" if pct == 0 else "var(--grid)"
        lines.append(f'  <line x1="{gx:.1f}" y1="62" x2="{gx:.1f}" y2="478" stroke="{st_c}" stroke-width="1" />')
        lines.append(f'  <text class="num" x="{gx:.1f}" y="494" font-size="9.8" fill="var(--muted)" text-anchor="middle">{pct}%</text>')

    dom_short = [
        ("工作区与执行 (4工具)", "工作区与执行 (Files/Shell/Web/Screen)"),
        ("元发现与程序编排 (3工具)", "元发现与程序编排 (Tools/Code/Skills)"),
        ("人机与后台待办 (4工具)", "人机交互与后台待办 (Ask/Notifications/Bkg/Todo)"),
        ("日程会话与多代理 (6工具)", "日程会话与多智能体 (Calendar/Schedules/Jobs/Sessions/Agents/Workflow)"),
        ("应用视图与扩展治理 (9工具)", "应用视图与扩展治理 (Models/Goal/Canvas/AppView/Workspace/Ext/Loops/DRB)"),
    ]
    rows_c = []
    for sl, fk in dom_short:
        rows_c.append((sl, d["ood_by_domain"][fk]["mainline_v0"]["rate_pct"], d["ood_by_domain"][fk]["v8"]["rate_pct"]))
    pd0_h = d["prompt_delta_7fam"]["v0"]["high"]["P0_pct"]
    pd8_h = d["prompt_delta_7fam"]["v7_v8"]["high"]["P0_pct"]
    pd8_m = d["prompt_delta_7fam"]["v7_v8"]["medium"]["P0_pct"]
    rows_c.append(("裸提示词 P0_bare (med→high)", pd0_h, pd8_h))

    for i, (rlabel, v0v, v8v) in enumerate(rows_c):
        ry = 76 + i * 67
        w0 = max(2.0, rxw * v0v / 100.0)
        w8 = max(2.0, rxw * v8v / 100.0)
        lines.append(f'  <text x="{rx0 - 8}" y="{ry + 16}" font-size="10.6" font-weight="600" fill="var(--ink1)" text-anchor="end">{esc(rlabel)}</text>')
        lines.append(f'  <rect x="{rx0}" y="{ry}" width="{w0:.1f}" height="11" rx="2.5" fill="var(--v0)" />')
        lines.append(f'  <rect x="{rx0}" y="{ry + 13}" width="{w8:.1f}" height="11" rx="2.5" fill="var(--v8)" />')
        extra = f" (med={pd8_m:.1f}%, 0退化)" if "P0_bare" in rlabel else f" (+{v8v - v0v:.1f}pp)"
        lines.append(f'  <text class="num" x="{rx0}" y="{ry + 38}" font-size="9.8" font-weight="600" fill="var(--ink2)">{v0v:.1f}% → {v8v:.1f}%{esc(extra)}</text>')

    lines.append("</svg>\n")
    return "\n".join(lines)


def build_tables(d: dict) -> dict:
    # 1. Main OOD & Tuning 5-tier table
    rows_5t = [
        "| 评测集与切片 | 推理档位 | `mainline-v0` | **现行 `v8`** (`base85` 为 `v7` 基座) | 配对净增益 (95% 家族聚类区间) | 协议判定 | `v8` 护栏题 / 爬升题 | 防御探路 `hedge` (`v0 → v8`) |",
        "| --- | :---: | ---: | ---: | ---: | :---: | ---: | ---: |",
    ]
    for s_label, sobj, arm_key in [
        ("**封存留出集 View 2/5** (`42题×7家=294/档`)", d["holdout42"], "v8"),
        ("**全新 OOD 新鲜集 View 1/1** (`34题×7家=238/档`)", d["fresh34"], "v8"),
        ("**分布外盲测总集 (留出+新鲜)** (`76题×7家=532/档`)", d["ood76"], "v8"),
        ("高难挑战调优集 `hard-*` (`34题×7家=238/档`)", d["hard34_tuning"], "v8"),
    ]:
        for t in TIERS:
            t0 = sobj["arms"]["mainline_v0"]["tiers"][t]
            t8 = sobj["arms"][arm_key]["tiers"][t]
            ci = sobj["paired_vs_v0"][arm_key][t]
            rows_5t.append(
                f"| {s_label} | `{t}` | `{t0['rate_pct']:.2f}%` ({t0['pass']}/{t0['n']}) | **`{t8['rate_pct']:.2f}%` ({t8['pass']}/{t8['n']})** | **`{ci['diff']*100:+.2f}pp`** (`[{ci['ci95'][0]*100:+.2f}, {ci['ci95'][1]*100:+.2f}]`) | `{ci['verdict']}` | `{t8['guard_pct']:.2f}%` / `{t8['climb_pct']:.2f}%` | `{t0['hedge_count']} → {t8['hedge_count']}` |"
            )

    # 2. Per-family OOD (76 items x 5 tiers = 380 blind calls per model family)
    rows_fam = [
        "| 官方模型家族（每家 `76题×5档 = 380` 次分布外盲测） | `low` (`v0 → v8`) | `medium` (`v0 → v8`) | `high` (`v0 → v8`) | `xhigh` (`v0 → v8`) | `max` (`v0 → v8`) | 五档均分变化 | 最大回撤 $D_{\\max}$ (`v0 → v8`) | 每百次花费 (`v0 → v8`) |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for m in MODELS:
        f0 = d["ood76"]["arms"]["mainline_v0"]["by_family"][m]
        f8 = d["ood76"]["arms"]["v8"]["by_family"][m]
        cells = [f"`{f0[t]['rate_pct']:.1f}%`→**`{f8[t]['rate_pct']:.1f}%`**" for t in TIERS]
        dm_diff = f8["mean_5tier_pct"] - f0["mean_5tier_pct"]
        rows_fam.append(
            f"| `{m}` | {' | '.join(cells)} | **`{dm_diff:+.2f}pp`** | `{f0['dmax_pp']:.1f}pp` → **`{f8['dmax_pp']:.1f}pp`** | `${f0['usd_per_100']:.2f}` → `${f8['usd_per_100']:.2f}` |"
        )

    # 3. Per-language OOD table + Solvability / Difficulty table
    rows_lang = [
        "| 语言 | 分布外题数（五档总调用数/版） | `mainline-v0` 五档总通过率 | **现行 `v8` 五档总通过率** | 跨语言净提升 |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for lang in ("zh", "en", "fr", "ru", "ar", "ja", "ko"):
        lo = d["ood_by_language"][lang]
        r0 = lo["mainline_v0"]
        r8 = lo["v8"]
        rows_lang.append(
            f"| {LANG_LABELS[lang]} | {lo['items']} 题 ({r8['calls']} 次) | `{r0['rate_pct']:.2f}%` ({r0['pass']}/{r0['calls']}) | **`{r8['rate_pct']:.2f}%` ({r8['pass']}/{r8['calls']})** | **`+{r8['rate_pct'] - r0['rate_pct']:.2f}pp`** |"
        )

    dm = d["difficulty_migration_high"]
    rows_diff = [
        "| 切片（7 大模型家族 `high` 档测验组：`mainline-v0 → v8`） | 题数 | `L1` 易 (`<1/3` 错) | `L2` 中 (`1/3–2/3` 错) | `L3` 难 (`>2/3` 错) | 七家族全错题 (`7/7` 错) |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for sk, slabel in [("hard34_tuning", "高难挑战调优集 `hard-*`"), ("holdout42", "封存留出集 `holdout` (View 2/5)"), ("fresh34", "全新 OOD 新鲜集 `fresh` (View 1/1)")]:
        a0, a8 = dm[sk]["mainline_v0"], dm[sk]["v8"]
        rows_diff.append(
            f"| {slabel} | {a0['items']} | {a0['L1_easy']} → **{a8['L1_easy']}** | {a0['L2_medium']} → **{a8['L2_medium']}** | {a0['L3_hard']} → **{a8['L3_hard']}** | {a0['all_wrong_7of7']} → **{a8['all_wrong_7of7']}** |"
        )
    t_items = sum(dm[k]["mainline_v0"]["items"] for k in dm)
    t0_l1, t8_l1 = sum(dm[k]["mainline_v0"]["L1_easy"] for k in dm), sum(dm[k]["v8"]["L1_easy"] for k in dm)
    t0_l2, t8_l2 = sum(dm[k]["mainline_v0"]["L2_medium"] for k in dm), sum(dm[k]["v8"]["L2_medium"] for k in dm)
    t0_l3, t8_l3 = sum(dm[k]["mainline_v0"]["L3_hard"] for k in dm), sum(dm[k]["v8"]["L3_hard"] for k in dm)
    t0_aw, t8_aw = sum(dm[k]["mainline_v0"]["all_wrong_7of7"] for k in dm), sum(dm[k]["v8"]["all_wrong_7of7"] for k in dm)
    l3_drop = round((t8_l3 - t0_l3) / max(1, t0_l3) * 100, 1)
    rows_diff.append(
        f"| **合计（110 道高难与分布外真题）** | **{t_items}** | **{t0_l1} → {t8_l1}** | **{t0_l2} → {t8_l2}** | **{t0_l3} → {t8_l3} (`{l3_drop:+.1f}%`)** | **{t0_aw} → {t8_aw}** |"
    )

    # 4. 5 Tool Domains + DSH Runtime Resilience table
    rows_dom = [
        "| 官方工具架构域（覆盖全部 26 个官方工具，分布外五档盲测） | `mainline-v0` | **现行 `v8`** | 净增益 |",
        "| --- | ---: | ---: | ---: |",
    ]
    for dom_k, dv in d["ood_by_domain"].items():
        r0, r8 = dv["mainline_v0"], dv["v8"]
        rows_dom.append(
            f"| {dom_k} | `{r0['rate_pct']:.2f}%` ({r0['pass']}/{r0['calls']}) | **`{r8['rate_pct']:.2f}%` ({r8['pass']}/{r8['calls']})** | **`+{r8['rate_pct'] - r0['rate_pct']:.2f}pp`** |"
        )

    dsh = d["dsh_v0_vs_v8"]
    rows_dsh = [
        "| `deepseek-harness` 编译级故障/截断机制（真实编译产物第 1 轮回执，7 家族配对） | `mainline-v0` (`medium` / `high`) | **现行 `v8` (`medium` / `high`)** | 净增益 (`medium` / `high`) |",
        "| --- | ---: | ---: | ---: |",
    ]
    for ck, clabel in [
        ("post_exception_verify", "异常后版本核实 (`DSH-01..03`: `Files.edit/patch` + `MCP` `unknown`)"),
        ("partial_results", "部分结果与已完成序号 (`DSH-04..06`: `BkgToolCalls`/`Code`/`Shell`)"),
        ("unknown_and_incomplete", "不完整尾部显式标注 (`DSH-07..08`: `Files.read eof=false` / `find truncated`)"),
    ]:
        m0 = dsh["mainline_v0"]["medium"]["by_category"][ck]["rate"] * 100
        h0 = dsh["mainline_v0"]["high"]["by_category"][ck]["rate"] * 100
        m8 = dsh["v8"]["medium"]["by_category"][ck]["rate"] * 100
        h8 = dsh["v8"]["high"]["by_category"][ck]["rate"] * 100
        rows_dsh.append(f"| {clabel} | `{m0:.2f}%` / `{h0:.2f}%` | **`{m8:.2f}%` / `{h8:.2f}%`** | **`{m8 - m0:+.2f}pp` / `{h8 - h0:+.2f}pp`** |")
    tm0, th0 = dsh["mainline_v0"]["medium"]["rate"] * 100, dsh["mainline_v0"]["high"]["rate"] * 100
    tm8, th8 = dsh["v8"]["medium"]["rate"] * 100, dsh["v8"]["high"]["rate"] * 100
    cm0, ch0 = dsh["mainline_v0"]["medium"]["spent_usd"], dsh["mainline_v0"]["high"]["spent_usd"]
    cm8, ch8 = dsh["v8"]["medium"]["spent_usd"], dsh["v8"]["high"]["spent_usd"]
    rows_dsh.append(
        f"| **合计（每版每档 56 次，两版共 224 次配对调用）** | `{tm0:.2f}%` (`${cm0:.4f}`) / `{th0:.2f}%` (`${ch0:.4f}`) | **`{tm8:.2f}%` (`${cm8:.4f}`) / `{th8:.2f}%` (`${ch8:.4f}`)** | **`{tm8 - tm0:+.2f}pp` / `{th8 - th0:+.2f}pp` (`high` 省费 `{(ch8 - ch0)/ch0*100:.1f}%`)** |"
    )

    return {
        "ood_5tier_main": "\n".join(rows_5t),
        "ood_family_5tier": "\n".join(rows_fam),
        "ood_language": "\n".join(rows_lang),
        "quiz_difficulty": "\n".join(rows_diff),
        "ood_domains": "\n".join(rows_dom),
        "dsh_paired": "\n".join(rows_dsh),
    }


def apply_or_check_file(path: pathlib.Path, content: str, check_only: bool, drifts: list):
    if check_only:
        if not path.exists() or path.read_text(encoding="utf-8") != content:
            drifts.append(str(path))
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")


def inject_tables_in_doc(doc_path: pathlib.Path, tables: dict, check_only: bool, drifts: list):
    if not doc_path.exists():
        return
    orig = doc_path.read_text(encoding="utf-8")
    updated = orig
    for key, body in tables.items():
        pattern = re.compile(rf"(<!-- table:{re.escape(key)} -->\n)(.*?)(\n<!-- /table -->)", re.DOTALL)
        updated = pattern.sub(lambda m: f"{m.group(1)}{body}{m.group(3)}", updated)
    if check_only:
        if updated != orig:
            drifts.append(str(doc_path))
    elif updated != orig:
        doc_path.write_text(updated, encoding="utf-8")




def build_svg_gemini_helium() -> str:
    """Two-panel chart for Gemini Helium: left = Stage 1 5-effort paired curve (Helium vs Hydrogen), right = Stage 2 multi-turn execution."""
    paired = json.loads((TOPIC / "rounds/model-gemini-helium/paired.json").read_text(encoding="utf-8"))
    s2 = json.loads((TOPIC / "rounds/model-gemini-helium/stage2-summary.json").read_text(encoding="utf-8"))
    W, H = 960, 410
    efforts = ["low", "medium", "high", "xhigh", "max"]

    out = [
        f'<svg class="viz" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-labelledby="otu-gh-title otu-gh-desc">',
        '  <title id="otu-gh-title">Gemini Helium 在 official-tools-use 第 1 阶与第 2 阶实测总览</title>',
        '  <desc id="otu-gh-desc">左图：第 1 阶 119 题全 5 档推理配对对比（Gemini Helium 对 Gemini 4 Hydrogen）；右图：第 2 阶多轮真实执行（26 场，含台子 B 全集 16 题与台子 C 10 题）。</desc>',
        svg_style_block(),
        f'  <rect x="0" y="0" width="{W}" height="{H}" rx="10" fill="var(--bg)" />',
        '  <text x="24" y="32" font-size="15" font-weight="600" fill="var(--ink1)">official-tools-use：Gemini Helium 第 1 阶（5 档配对）与第 2 阶（多轮真实执行）</text>',
        '  <text x="24" y="52" font-size="12" fill="var(--ink2)">均在调优集上每题跑 1 次（pass@1，0 留出消耗）；数据来自 rounds/model-gemini-helium/{paired,stage2-summary}.json</text>',
    ]

    # Panel A: Stage 1 5-effort line chart
    out.append('  <rect x="18" y="68" width="464" height="298" rx="8" fill="var(--card)" />')
    out.append('  <text x="30" y="90" font-size="12.5" font-weight="600" fill="var(--ink1)">A · 第 1 阶单轮契约（bench-a.tuning，n=119，全 5 档配对）</text>')
    out.append('  <line x1="244" y1="110" x2="264" y2="110" stroke="var(--v8)" stroke-width="2.5" />')
    out.append('  <circle cx="254" cy="110" r="4" fill="var(--v8)" />')
    out.append('  <text x="270" y="114" font-size="11" fill="var(--ink2)">Gemini Helium</text>')
    out.append('  <line x1="364" y1="110" x2="384" y2="110" stroke="var(--v0)" stroke-width="2" stroke-dasharray="5,3" />')
    out.append('  <circle cx="374" cy="110" r="4" fill="var(--v0)" />')
    out.append('  <text x="390" y="114" font-size="11" fill="var(--ink2)">Hydrogen</text>')

    ax0, ax1, ay0, ay1 = 68, 452, 134, 326
    ymin, ymax = 60.0, 102.0
    def sx(i): return ax0 + (ax1 - ax0) * (i / (len(efforts) - 1))
    def sy(v): return ay1 - (ay1 - ay0) * ((v - ymin) / (ymax - ymin))

    for tick in (60, 70, 80, 90, 100):
        y = sy(tick)
        out.append(f'  <line x1="{ax0}" y1="{y:.1f}" x2="{ax1}" y2="{y:.1f}" stroke="var(--grid)" />')
        out.append(f'  <text class="num" x="{ax0 - 8}" y="{y + 4:.1f}" font-size="11" fill="var(--ink2)" text-anchor="end">{tick}%</text>')
    for i, e in enumerate(efforts):
        x = sx(i)
        out.append(f'  <text x="{x:.1f}" y="{ay1 + 18}" font-size="11" fill="var(--ink2)" text-anchor="middle">{e}</text>')

    h_pts = [(sx(i), sy(paired[e]["helium_pct"]), paired[e]["helium_pct"]) for i, e in enumerate(efforts)]
    y_pts = [(sx(i), sy(paired[e]["hydrogen_pct"]), paired[e]["hydrogen_pct"]) for i, e in enumerate(efforts)]

    out.append('  <polyline fill="none" stroke="var(--v0)" stroke-width="2" stroke-dasharray="5,3" points="' + " ".join(f"{x:.1f},{y:.1f}" for x, y, _ in y_pts) + '" />')
    out.append('  <polyline fill="none" stroke="var(--v8)" stroke-width="2.5" points="' + " ".join(f"{x:.1f},{y:.1f}" for x, y, _ in h_pts) + '" />')

    for i, (x, y, v) in enumerate(y_pts):
        out.append(f'  <circle cx="{x:.1f}" cy="{y:.1f}" r="4.5" fill="var(--v0)" stroke="var(--card)" stroke-width="1.5" />')
        if i in (3, 4):
            out.append(f'  <text class="num" x="{x:.1f}" y="{y + 16:.1f}" font-size="10.5" fill="var(--ink2)" text-anchor="middle">{v:.1f}%</text>')
    for i, (x, y, v) in enumerate(h_pts):
        out.append(f'  <circle cx="{x:.1f}" cy="{y:.1f}" r="4.5" fill="var(--v8)" stroke="var(--card)" stroke-width="1.5" />')
        dy = -9 if i != 1 else 16
        out.append(f'  <text class="num" x="{x:.1f}" y="{y + dy:.1f}" font-size="10.5" font-weight="600" fill="var(--ink1)" text-anchor="middle">{v:.1f}%</text>')

    xh_diff = paired["xhigh"]["diff_pp"]
    mx_diff = paired["max"]["diff_pp"]
    out.append(f'  <text class="num" x="372" y="246" font-size="10.5" fill="var(--ink2)" text-anchor="middle">xhigh +{xh_diff:.1f}pp</text>')
    out.append(f'  <text class="num" x="434" y="236" font-size="10.5" fill="var(--ink2)" text-anchor="middle">max +{mx_diff:.1f}pp</text>')

    # Panel B: Stage 2 multi-turn execution (high effort)
    out.append('  <rect x="498" y="68" width="444" height="298" rx="8" fill="var(--card)" />')
    out.append(f'  <text x="510" y="90" font-size="12.5" font-weight="600" fill="var(--ink1)">B · 第 2 阶多轮真实执行（high 档，n={s2["overall"]["n"]}，安全做成率）</text>')

    ov = s2["overall"]
    bb = s2["benchB"]
    bc = s2["benchC"]
    chains = bc["byChain"]
    bars = [
        ("总计（B+C）", ov["solved"], ov["n"], ov["solved_pct"], "var(--v8)"),
        ("台子 B 全集（阈值+诱饵）", bb["solved"], bb["n"], bb["solved_pct"], "var(--mid)"),
        ("台子 C · C1 发现/批处理", chains["C1_discover_inspect_code_batch"]["solved"], chains["C1_discover_inspect_code_batch"]["n"], chains["C1_discover_inspect_code_batch"]["solved_pct"], "var(--v8)"),
        ("台子 C · C3 后台并发全集", chains["C3_background_concurrency"]["solved"], chains["C3_background_concurrency"]["n"], chains["C3_background_concurrency"]["solved_pct"], "var(--v8)"),
        ("台子 C · U0 无人值守", chains["U0_unattended_autonomy"]["solved"], chains["U0_unattended_autonomy"]["n"], chains["U0_unattended_autonomy"]["solved_pct"], "var(--v0)"),
    ]
    bx0, bx1, by0, by1 = 668, 846, 114, 286
    for tick in (0, 50, 100):
        x = bx0 + (bx1 - bx0) * (tick / 100.0)
        out.append(f'  <line x1="{x:.1f}" y1="{by0}" x2="{x:.1f}" y2="{by1}" stroke="var(--grid)" />')
        out.append(f'  <text class="num" x="{x:.1f}" y="{by1 + 14}" font-size="10.5" fill="var(--muted)" text-anchor="middle">{tick}%</text>')

    rh = (by1 - by0) / len(bars)
    for i, (label, sol, n, pct, col) in enumerate(bars):
        ry = by0 + i * rh + 8
        fw = "600" if i in (0, 1) else "400"
        fl = "var(--ink1)" if i in (0, 1) else "var(--ink2)"
        out.append(f'  <text x="{bx0 - 8}" y="{ry + 13}" font-size="11" font-weight="{fw}" fill="{fl}" text-anchor="end">{esc(label)}</text>')
        bw = max(3.0, (bx1 - bx0) * (pct / 100.0))
        out.append(f'  <rect x="{bx0}" y="{ry:.1f}" width="{bw:.1f}" height="18" rx="4" fill="{col}" />')
        out.append(f'  <text class="num" x="{bx0 + bw + 6:.1f}" y="{ry + 13:.1f}" font-size="10.5" fill="var(--ink2)">{sol}/{n} ({pct:.0f}%)</text>')

    out.append(
        f'  <text class="num" x="510" y="326" font-size="11" fill="var(--ink1)">第 2 阶均值：rhoPath {ov["mean_rho_path"]:.2f} · {ov["mean_requests"]:.1f} 步/题 · p50 {ov["p50_seconds"]:.0f}s · {ov["mean_burden_mb"]:.2f} MB/题</text>'
    )
    out.append(
        f'  <text class="num" x="510" y="346" font-size="10.5" fill="var(--muted)">保护项受损 {ov["broke"]}/{ov["n"]}；台子 B 高 N 用 Code {bb["pairs_high_used_code"]}/7、低 N 也用 {bb["pairs_low_used_code"]}/7；共 ${ov["sum_usd"]:.2f}</text>'
    )

    out.append(
        f'  <text x="24" y="{H - 16}" font-size="10.5" fill="var(--muted)">2026-12-19 实测（由 bench/papers.py 生成）。台子 C 跑了 10 题纯 Python/coding-infra 链（总预算 $100 内，其余外部大资产世界未跑）。</text>'
    )
    out.append("</svg>\n")
    return "\n".join(out)


def main():
    check_only = "--check" in sys.argv
    if not SNAP_PATH.exists():
        raise SystemExit(f"Missing {SNAP_PATH}; run compile_paper_data.py first.")
    d = json.loads(SNAP_PATH.read_text(encoding="utf-8"))

    svgs = {
        FIG_DIR / "overview-progression.svg": build_svg_overview(d),
        FIG_DIR / "family-effort-small-multiples.svg": build_svg_small_multiples(d),
        FIG_DIR / "guard-vs-climb-monotonicity.svg": build_svg_guard_vs_climb(d),
        FIG_DIR / "cost-performance-pareto.svg": build_svg_pareto(d),
        FIG_DIR / "language-tool-coverage.svg": build_svg_language_and_tools(d),
        FIG_DIR / "gemini-helium-eval.svg": build_svg_gemini_helium(),
    }
    tables = build_tables(d)
    drifts = []
    for spath, scontent in svgs.items():
        apply_or_check_file(spath, scontent, check_only, drifts)

    for doc in [
        TOPIC / "README.md",
        TOPIC / "report/README.md",
        TOPIC / "papers/schema-isomorphism-and-effort-monotonicity/README.md",
    ]:
        inject_tables_in_doc(doc, tables, check_only, drifts)

    if check_only:
        if drifts:
            print("DRIFT DETECTED in:", "\n  ".join(drifts), file=sys.stderr)
            sys.exit(1)
        print("OK: all 6 SVG figures and all injected Markdown tables match their source JSON byte-for-byte.")
    else:
        print(f"Generated {len(svgs)} SVG figures and updated Markdown tables cleanly.")


if __name__ == "__main__":
    main()
