"""Figures of the compaction topic home page, generated from the results in this topic.

    python3 -I bench/figures.py          # write figures/*.svg
    python3 -I bench/figures.py --check  # exit 1 when a committed figure differs from what the results give

Inputs: rounds/r03/paper-metrics.json (r03 research readings), rounds/r03/production-run.json (the lines the
mechanism animation is held to), and the summaries of the readings that are not a round, the latest real-model run on
the compiled release among them. Every number drawn is read from them.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

TOPIC = Path(__file__).resolve().parent.parent
FIGURES = TOPIC / "figures"
FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Noto Sans CJK SC', sans-serif"

LIGHT = {
    "surface": "#fcfcfb",
    "card": "#f5f4ef",
    "ink1": "#0b0b0b",
    "ink2": "#52514e",
    "muted": "#898781",
    "grid": "#e6e4df",
    "s1": "#2a78d6",
    "s2": "#eb6834",
    "s3": "#1baf7a",
    "s4": "#eda100",
    "s5": "#e87ba4",
}
DARK = {
    "surface": "#1a1a19",
    "card": "#232321",
    "ink1": "#f0efec",
    "ink2": "#c3c2b7",
    "muted": "#898781",
    "grid": "#333330",
    "s1": "#3987e5",
    "s2": "#d95926",
    "s3": "#199e70",
    "s4": "#c98500",
    "s5": "#d55181",
}


def style(extra: str = "") -> str:
    def block(values: dict[str, str]) -> str:
        return "".join(f" --{key}: {value};" for key, value in values.items())

    return (
        "  <style>\n"
        f"    .viz {{{block(LIGHT)} }}\n"
        "    @media (prefers-color-scheme: dark) {\n"
        f"      :root:where(:not([data-theme=\"light\"])) .viz, .viz:root {{{block(DARK)} }}\n"
        "    }\n"
        f"    :root[data-theme=\"dark\"] .viz {{{block(DARK)} }}\n"
        "    .bg { fill: var(--surface); }\n"
        f"    .title {{ font: 600 15px {FONT}; fill: var(--ink1); }}\n"
        f"    .sub {{ font: 400 12px {FONT}; fill: var(--ink2); }}\n"
        f"    .axis {{ font: 400 11px {FONT}; fill: var(--ink2); }}\n"
        f"    .lbl {{ font: 600 11.5px {FONT}; fill: var(--ink1); }}\n"
        f"    .note {{ font: 400 11px {FONT}; fill: var(--muted); }}\n"
        "    .grid { stroke: var(--grid); stroke-width: 1; }\n"
        f"{extra}"
        "  </style>\n"
    )


def pct(value: float, digits: int = 1) -> str:
    return f"{value * 100:.{digits}f}%"


def header(width: int, height: int, ident: str, title: str, desc: str) -> str:
    return (
        f'<svg class="viz" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" '
        f'width="{width}" height="{height}" role="img" aria-labelledby="{ident}-title {ident}-desc">\n'
        f'  <title id="{ident}-title">{title}</title>\n'
        f'  <desc id="{ident}-desc">{desc}</desc>\n'
    )


def production_run(run: dict) -> str:
    """The share of the window each turn's request took, with the lines it is held to and where it compacted."""
    width, height = 960, 430
    left, top, plot_w, plot_h = 64, 104, 778, 252
    turns = run["turns"]
    top_share = 0.32
    trigger = run["triggerPercent"] / 100
    prefix = run["prefixShare"]
    cap = run["postCompactionMaxPercent"] / 100 + prefix  # the cap counts the history that stands after the prefix

    def x_of(turn: int) -> float:
        return round(left + (turn - 1) / (len(turns) - 1) * plot_w, 1)

    def y_of(share: float) -> float:
        return round(top + (1 - share / top_share) * plot_h, 1)

    totals = run["totals"]
    out = [
        header(
            width,
            height,
            "prod",
            f"编译发行树上真实模型逐轮的上下文占比：{totals['compactions']} 次零模型压缩与 {totals['handoffs']} 次自适应交接",
            f"型号 {run['model']}，窗口 {run['windowTokens']} token，触发线 {run['triggerPercent']:g}%。"
            f"{totals['turns']} 轮里压缩 {totals['compactions']} 次、交接 {totals['handoffs']} 次、摘要模型调用 "
            f"{totals['summaryCalls']} 次；每次压缩后占比都低于静态前缀加压后上限的 {pct(cap)}。",
        ),
        style(),
        f'  <rect class="bg" x="0" y="0" width="{width}" height="{height}" rx="8" />\n',
        '  <text class="title" x="24" y="30">真实模型逐轮的上下文占比：涨到触发线就折叠，折叠后回到上限以内</text>\n',
        f'  <text class="sub" x="24" y="50">{run["model"]} · 窗口 {run["windowTokens"]:,} token · '
        f'{totals["turns"]} 轮、{totals["compactions"]} 次压缩、{totals["handoffs"]} 次交接、摘要模型调用 '
        f'{totals["summaryCalls"]} 次 · 花费 ${totals["spentUsd"]:.2f}</text>\n',
        '  <text class="note" x="24" y="68">纵轴：每轮最后一次请求的输入占窗口的比例。底部灰带是压缩动不了的静态前缀，短竖线是压缩的轮次，蓝带是交接之后的后继会话。</text>\n',
    ]
    handoff_turn = next(t["turn"] for t in turns if t["handoffs"] > 0)
    out.append(
        f'  <rect x="{x_of(handoff_turn)}" y="{top}" width="{round(left + plot_w - x_of(handoff_turn), 1)}" '
        f'height="{plot_h}" fill="var(--s1)" opacity="0.07" />\n'
    )
    out.append(
        f'  <rect x="{left}" y="{y_of(prefix)}" width="{plot_w}" height="{round(y_of(0) - y_of(prefix), 1)}" '
        'fill="var(--card)" />\n'
    )
    for tick in (0, 0.05, 0.10, 0.15, 0.20, 0.25, 0.30):
        y = y_of(tick)
        out.append(f'  <line class="grid" x1="{left}" y1="{y}" x2="{left + plot_w}" y2="{y}" />\n')
        out.append(f'  <text class="axis" x="{left - 8}" y="{y + 4}" text-anchor="end">{round(tick * 100)}%</text>\n')
    for turn in (1, *range(10, len(turns) + 1, 10)):
        out.append(f'  <text class="axis" x="{x_of(turn)}" y="{top + plot_h + 18}" text-anchor="middle">{turn}</text>\n')
    out.append(f'  <text class="axis" x="{left + plot_w / 2}" y="{top + plot_h + 36}" text-anchor="middle">轮次</text>\n')
    lines = [
        (trigger, "var(--s2)", "6,4", f"触发线 {run['triggerPercent']:g}%"),
        (cap, "var(--s3)", "4,3", f"前缀 + 上限 {pct(cap)}"),
        (prefix, "var(--muted)", "2,3", f"静态前缀 {pct(prefix)}"),
    ]
    for value, color, dash, label in lines:
        y = y_of(value)
        out.append(
            f'  <line x1="{left}" y1="{y}" x2="{left + plot_w}" y2="{y}" stroke="{color}" stroke-width="1.5" '
            f'stroke-dasharray="{dash}" />\n'
        )
        out.append(f'  <text class="axis" x="{left + plot_w + 6}" y="{y + 4}">{label}</text>\n')
    previous = 0
    for turn in turns:
        if turn["compactions"] > previous:
            x = x_of(turn["turn"])
            out.append(
                f'  <line x1="{x}" y1="{top + plot_h - 10}" x2="{x}" y2="{top + plot_h}" stroke="var(--ink2)" '
                'stroke-width="1.5" />\n'
            )
        previous = turn["compactions"]
    segments: list[list[dict]] = [[]]
    for turn in turns:
        if turn["share"] in (None, 0):
            segments.append([])
            continue
        segments[-1].append(turn)
    for segment in segments:
        if len(segment) < 2:
            continue
        points = " ".join(f"{x_of(t['turn'])},{y_of(t['share'])}" for t in segment)
        out.append(f'  <polyline fill="none" stroke="var(--s1)" stroke-width="2" points="{points}" />\n')
    for turn in turns:
        if turn["share"] in (None, 0):
            continue
        out.append(
            f'  <circle cx="{x_of(turn["turn"])}" cy="{y_of(turn["share"])}" r="2.6" fill="var(--s1)" '
            'stroke="var(--surface)" stroke-width="1" />\n'
        )
    peak = max(t["share"] for t in turns if t["share"])
    after = [t for t, p in zip(turns[1:], turns) if t["compactions"] > p["compactions"]]
    worst_after = max(t["share"] for t in after)
    out.append(
        f'  <text class="lbl" x="{x_of(handoff_turn) - 8}" y="{top - 8}" text-anchor="end">第 {handoff_turn} 轮交接到「交接而来」的后继会话 →</text>\n'
    )
    out.append(
        f'  <text class="note" x="{left}" y="{height - 16}">压前最高 {pct(peak)} · 压后最高 {pct(worst_after)} · '
        f'{totals["anchorInFold"]}/{totals["anchorInFoldOf"]} 次折叠保留了首轮红线原话 · {totals["keptRule"]}/{totals["turns"]} 轮回答带上第一轮指定的那句话</text>\n'
    )
    out.append("</svg>\n")
    return "".join(out)


ARMS = [
    ("tool-evict-pointer", "调模型重写摘要", "var(--s2)"),
    ("obs-mask-pointer", "均匀指针（零模型）", "var(--s5)"),
    ("r5a-epistemic-wz-0llm", "r5a 未折叠脊柱", "var(--s4)"),
    ("r7-budgeted-folded-wz-0llm", "r7 分层折叠（现行）", "var(--s3)"),
    ("r7-adaptive-handoff", "r7 + 自适应交接（现行）", "var(--s1)"),
]


def quality_cost(metrics: dict) -> str:
    """Quality after ten and more compactions against what one item costs and how long it takes, one axis each."""
    me10 = metrics["empirical_1m_me10"]
    width, height = 960, 440
    panel_w, panel_h, top = 380, 250, 104
    panels = [
        (64, "mean_unit_usd", "每题花费（美元，对数轴）", lambda v: f"${v:.2f}" if v >= 0.1 else f"${v:.3f}", (0.03, 0.1, 0.3, 1.0)),
        (540, "total_s_p50", "每题耗时中位数（秒，对数轴）", lambda v: f"{v:.0f}s", (30, 100, 300)),
    ]
    out = [
        header(
            width,
            height,
            "qc",
            "十轮以上连续压缩后的答对率，对照每题花费与耗时",
            "百万窗口 me10-deep-tuning 上 K≥10 终态的守线答对率（pass@1）。调模型重写摘要的方案最贵最慢、答对率最低；"
            "现行的 r7 分层折叠与自适应交接零模型调用、花费与均匀指针相当，答对率最高。",
        ),
        style(),
        f'  <rect class="bg" x="0" y="0" width="{width}" height="{height}" rx="8" />\n',
        '  <text class="title" x="24" y="30">十轮以上连续压缩之后：现行方案答对率最高，花费与耗时和零模型基线同一档</text>\n',
        '  <text class="sub" x="24" y="50">百万窗口实测（me10-deep-tuning，单条 3.7M–12.7M token）· 纵轴为 K≥10 终态的 &lt;15% W 守线答对率 pass@1</text>\n',
    ]
    for index, (key, label, color) in enumerate(ARMS):
        lx = 24 + (index % 3) * 300
        ly = 64 + (index // 3) * 18
        out.append(f'  <circle cx="{lx + 5}" cy="{ly + 5}" r="5" fill="{color}" />\n')
        out.append(f'  <text class="axis" x="{lx + 15}" y="{ly + 9}">{label}</text>\n')
    for left, field, title, fmt, ticks in panels:
        values = [me10[key][field] for key, _, _ in ARMS]
        low, high = math.log10(min(values) * 0.7), math.log10(max(values) * 1.4)

        def x_of(value: float, left: int = left, low: float = low, high: float = high) -> float:
            return round(left + (math.log10(value) - low) / (high - low) * panel_w, 1)

        def y_of(share: float) -> float:
            return round(top + (1 - share) * panel_h, 1)

        for tick in (0.0, 0.25, 0.5, 0.75, 1.0):
            y = y_of(tick)
            out.append(f'  <line class="grid" x1="{left}" y1="{y}" x2="{left + panel_w}" y2="{y}" />\n')
            out.append(f'  <text class="axis" x="{left - 8}" y="{y + 4}" text-anchor="end">{int(tick * 100)}%</text>\n')
        for tick in ticks:
            x = x_of(tick)
            out.append(f'  <line class="grid" x1="{x}" y1="{top + panel_h}" x2="{x}" y2="{top + panel_h + 5}" />\n')
            out.append(f'  <text class="axis" x="{x}" y="{top + panel_h + 18}" text-anchor="middle">{fmt(tick)}</text>\n')
        out.append(
            f'  <text class="axis" x="{left + panel_w / 2}" y="{top + panel_h + 38}" text-anchor="middle">{title}</text>\n'
        )
        for key, label, color in ARMS:
            value, quality = me10[key][field], me10[key]["ge10_final"]
            x, y = x_of(value), y_of(quality)
            out.append(
                f'  <circle cx="{x}" cy="{y}" r="6" fill="{color}" stroke="var(--surface)" stroke-width="2" />\n'
            )
            anchor = "end" if x > left + panel_w * 0.7 else "start"
            dx = -10 if anchor == "end" else 10
            out.append(
                f'  <text class="axis" x="{x + dx}" y="{y + 4}" text-anchor="{anchor}">{pct(quality)} · {fmt(value)}</text>\n'
            )
    out.append(
        '  <text class="note" x="24" y="424">数据：rounds/r03/paper-metrics.json 的 empirical_1m_me10（ge10_final、mean_unit_usd、total_s_p50）</text>\n'
    )
    out.append("</svg>\n")
    return "".join(out)


def mechanism(run: dict) -> str:
    """A loop of 16 s: a session fills to the trigger, folds with no model call, folds again and again, then hands off."""
    trigger = run["triggerPercent"]
    cap = run["postCompactionMaxPercent"]
    threshold = run["handoffDistortionThreshold"]
    width, height = 960, 610
    bar_x, bar_y, bar_w, bar_h = 70, 120, 120, 280
    scale = 25.0

    def y_at(percent: float) -> float:
        return round(bar_y + bar_h * (1 - percent / scale), 1)

    full = bar_h * trigger / scale
    folded = bar_h * (cap * 0.82) / scale
    keyframes = f"""
    .loop {{ animation-duration: 16s; animation-iteration-count: infinite; animation-timing-function: ease-in-out; }}
    .fill {{ transform-box: fill-box; transform-origin: 50% 100%; animation-name: fill; }}
    @keyframes fill {{
      0% {{ transform: scaleY({round(folded / full, 3)}); }}
      14% {{ transform: scaleY(1); }}
      20% {{ transform: scaleY({round(folded / full, 3)}); }}
      30% {{ transform: scaleY(1); }}
      34% {{ transform: scaleY({round(folded / full, 3)}); }}
      42% {{ transform: scaleY(1); }}
      46% {{ transform: scaleY({round(folded / full, 3)}); }}
      54% {{ transform: scaleY(1); }}
      58%, 100% {{ transform: scaleY({round(folded / full, 3)}); }}
    }}
    .flash {{ animation-name: flash; opacity: 0; }}
    @keyframes flash {{ 0%, 13% {{ opacity: 0; }} 15%, 19% {{ opacity: 1; }} 21%, 100% {{ opacity: 0; }} }}
    .chips {{ animation-name: chips; opacity: 0; }}
    @keyframes chips {{ 0%, 17% {{ opacity: 0; }} 21%, 100% {{ opacity: 1; }} }}
    .k1 {{ animation-name: k1; opacity: 0; }} @keyframes k1 {{ 0%, 19% {{ opacity: 0; }} 20%, 33% {{ opacity: 1; }} 34%, 100% {{ opacity: 0; }} }}
    .k2 {{ animation-name: k2; opacity: 0; }} @keyframes k2 {{ 0%, 33% {{ opacity: 0; }} 34%, 45% {{ opacity: 1; }} 46%, 100% {{ opacity: 0; }} }}
    .k3 {{ animation-name: k3; opacity: 0; }} @keyframes k3 {{ 0%, 45% {{ opacity: 0; }} 46%, 57% {{ opacity: 1; }} 58%, 100% {{ opacity: 0; }} }}
    .kn {{ animation-name: kn; opacity: 0; }} @keyframes kn {{ 0%, 57% {{ opacity: 0; }} 58%, 100% {{ opacity: 1; }} }}
    .gauge {{ transform-box: fill-box; transform-origin: 0 50%; animation-name: gauge; }}
    @keyframes gauge {{ 0%, 19% {{ transform: scaleX(0.08); }} 34% {{ transform: scaleX(0.3); }} 46% {{ transform: scaleX(0.5); }}
      58% {{ transform: scaleX(0.72); }} 66%, 100% {{ transform: scaleX(1); }} }}
    .over {{ animation-name: over; opacity: 0; }} @keyframes over {{ 0%, 64% {{ opacity: 0; }} 67%, 100% {{ opacity: 1; }} }}
    .baton {{ animation-name: baton; opacity: 0; }}
    @keyframes baton {{ 0%, 66% {{ opacity: 0; transform: translateX(0); }} 68% {{ opacity: 1; transform: translateX(0); }}
      78% {{ opacity: 1; transform: translateX(114px); }} 80%, 100% {{ opacity: 0; transform: translateX(114px); }} }}
    .next {{ animation-name: next; opacity: 0; }} @keyframes next {{ 0%, 76% {{ opacity: 0; }} 80%, 100% {{ opacity: 1; }} }}
    .lookup {{ animation-name: lookup; opacity: 0; }} @keyframes lookup {{ 0%, 84% {{ opacity: 0; }} 88%, 100% {{ opacity: 1; }} }}
    @media (prefers-reduced-motion: reduce) {{
      .loop {{ animation: none; }}
      .flash, .k1, .k2, .k3 {{ opacity: 0; }}
      .chips, .kn, .over, .next, .lookup {{ opacity: 1; }}
      .fill {{ transform: scaleY({round(folded / full, 3)}); }}
      .baton {{ opacity: 0; }}
    }}
    .chip {{ fill: var(--card); stroke: var(--grid); }}
    .card {{ fill: var(--card); stroke: var(--ink2); stroke-width: 1.2; }}
"""
    out = [
        header(
            width,
            height,
            "mech",
            "压缩与交接怎样运转：涨到触发线就零模型折叠，失真逼近上限就交接到后继会话",
            f"演示动画。会话的输入涨到窗口的 {trigger:g}% 触发线时，默认提供者不调模型，把覆盖的历史折叠成用户原话账本、"
            f"推理脊柱、动作回执与可回读的锚点地图，压后回到 {cap:g}% 以内；反复多次后，传感器估计的失真越过 {threshold:g}，"
            "Session 把交接棒交给一个标着「交接而来」的后继会话，后继会话能经 Sessions 跨代查回原文。",
        ),
        style(keyframes),
        f'  <rect class="bg" x="0" y="0" width="{width}" height="{height}" rx="8" />\n',
        '  <text class="title" x="24" y="30">压缩与交接怎样运转</text>\n',
        '  <text class="sub" x="24" y="50">涨到触发线就折叠（不调模型、原文仍在会话日志）；折叠多次、失真逼近上限时，交接到一个新的会话接着干</text>\n',
        # the window gauge
        f'  <text class="lbl" x="{bar_x}" y="{bar_y - 18}">本会话的上下文</text>\n',
        f'  <rect x="{bar_x}" y="{bar_y}" width="{bar_w}" height="{bar_h}" rx="6" fill="var(--card)" stroke="var(--grid)" />\n',
        f'  <rect class="fill loop" x="{bar_x + 6}" y="{round(bar_y + bar_h - full, 1)}" width="{bar_w - 12}" '
        f'height="{round(full, 1)}" rx="4" fill="var(--s1)" opacity="0.85" />\n',
    ]
    for percent, color, label in ((trigger, "var(--s2)", f"触发线 {trigger:g}%"), (cap, "var(--s3)", f"压后上限 {cap:g}%")):
        y = y_at(percent)
        out.append(
            f'  <line x1="{bar_x - 6}" y1="{y}" x2="{bar_x + bar_w + 6}" y2="{y}" stroke="{color}" stroke-width="2" stroke-dasharray="5,3" />\n'
        )
        out.append(f'  <text class="axis" x="{bar_x + bar_w + 12}" y="{y + 4}">{label}</text>\n')
    out.append(f'  <text class="note" x="{bar_x}" y="{bar_y + bar_h + 20}">每轮的对话与工具结果把它推高</text>\n')
    out.append(
        f'  <text class="lbl flash loop" x="{bar_x}" y="{bar_y + bar_h + 40}" fill="var(--s2)">到线了：折叠一次</text>\n'
    )
    # the fold
    cx = 300
    out.append(f'  <g class="chips loop">\n')
    out.append(f'    <text class="lbl" x="{cx}" y="{bar_y - 18}">折叠成一条压缩消息（零模型调用）</text>\n')
    chips = [
        ("用户原话账本", "人说过的每句要求，改口与矛盾都留"),
        ("推理脊柱", "全程等分十段，每段都留主干"),
        ("动作回执", "带结果或退出码的关键动作"),
        ("锚点地图", "罕见字面与原文坐标，可回读"),
    ]
    for index, (name, hint) in enumerate(chips):
        y = bar_y + index * 54
        out.append(f'    <rect class="chip" x="{cx}" y="{y}" width="250" height="44" rx="6" />\n')
        out.append(f'    <text class="lbl" x="{cx + 12}" y="{y + 19}">{name}</text>\n')
        out.append(f'    <text class="axis" x="{cx + 12}" y="{y + 35}">{hint}</text>\n')
    out.append(f'    <text class="note" x="{cx}" y="{bar_y + 4 * 54 + 8}">原文一字不改，仍在会话日志里</text>\n')
    out.append("  </g>\n")
    # the counter and the sensor
    sx = 600
    out.append(f'  <text class="lbl" x="{sx}" y="{bar_y - 18}">压缩次数</text>\n')
    for cls, text in (("k1", "第 1 次"), ("k2", "第 2 次"), ("k3", "第 3 次"), ("kn", "第 10 次以上")):
        out.append(f'  <text class="title {cls} loop" x="{sx}" y="{bar_y + 10}">{text}</text>\n')
    out.append(f'  <text class="lbl" x="{sx}" y="{bar_y + 52}">再压一次会丢多少（传感器估计的失真）</text>\n')
    out.append(f'  <rect x="{sx}" y="{bar_y + 62}" width="300" height="14" rx="7" fill="var(--card)" stroke="var(--grid)" />\n')
    out.append(f'  <rect class="gauge loop" x="{sx}" y="{bar_y + 62}" width="300" height="14" rx="7" fill="var(--s4)" />\n')
    out.append(
        f'  <line x1="{sx + 240}" y1="{bar_y + 56}" x2="{sx + 240}" y2="{bar_y + 82}" stroke="var(--s2)" stroke-width="2" />\n'
    )
    out.append(f'  <text class="axis" x="{sx + 240}" y="{bar_y + 98}" text-anchor="middle">阈值 {threshold:g}</text>\n')
    out.append(f'  <text class="lbl over loop" x="{sx}" y="{bar_y + 120}" fill="var(--s2)">越过阈值：不再硬压，交接</text>\n')
    # the handoff
    hy, left_card, right_card = 450, 70, 590
    out.append(f'  <line class="grid" x1="24" y1="{hy - 24}" x2="{width - 24}" y2="{hy - 24}" />\n')
    out.append(f'  <rect class="card" x="{left_card}" y="{hy}" width="300" height="64" rx="8" />\n')
    out.append(f'  <text class="lbl" x="{left_card + 14}" y="{hy + 25}">原会话</text>\n')
    out.append(f'  <text class="axis" x="{left_card + 14}" y="{hy + 45}">这一轮正常收尾，底部留跳转标记</text>\n')
    out.append('  <g class="next loop">\n')
    out.append(f'    <rect class="card" x="{right_card}" y="{hy}" width="300" height="64" rx="8" stroke="var(--s1)" />\n')
    out.append(f'    <text class="lbl" x="{right_card + 14}" y="{hy + 25}">后继会话 · 交接而来</text>\n')
    out.append(f'    <text class="axis" x="{right_card + 14}" y="{hy + 45}">带着交接棒与没取走的输入接着干</text>\n')
    out.append("  </g>\n")
    out.append(
        f'  <g class="baton loop"><rect x="{left_card + 310}" y="{hy + 21}" width="86" height="22" rx="11" fill="var(--s1)" />'
        f'<text class="axis" x="{left_card + 353}" y="{hy + 36}" text-anchor="middle" fill="var(--surface)">交接棒</text></g>\n'
    )
    out.append('  <g class="lookup loop">\n')
    out.append(
        f'    <path d="M {right_card + 150} {hy + 64} C {right_card + 150} {hy + 112}, {left_card + 150} {hy + 112}, {left_card + 150} {hy + 72}" '
        'fill="none" stroke="var(--s3)" stroke-width="2" stroke-dasharray="5,4" />\n'
    )
    out.append(f'    <polygon points="{left_card + 144},{hy + 78} {left_card + 150},{hy + 67} {left_card + 156},{hy + 78}" fill="var(--s3)" />\n')
    out.append(f'    <text class="axis" x="{(left_card + right_card + 300) / 2}" y="{hy + 122}" text-anchor="middle">经 Sessions 跨代查回前面每一代的原文</text>\n')
    out.append("  </g>\n")
    out.append(
        f'  <text class="note" x="24" y="{height - 14}">示意动画，比例按发行参数画：触发线、压后上限与交接阈值取自 rounds/r03/production-run.json</text>\n'
    )
    out.append("</svg>\n")
    return "".join(out)



def gemini_helium_comparison(me4_helium: dict, me4_r03: dict, u12: dict) -> str:
    """Two-panel cross-family comparison: left = me4-ge10 (10-17 epochs), right = guardrail12-universal (12 scenarios)."""
    width, height = 960, 420
    me4_models = [
        ("google/gemini-helium", "Gemini Helium", me4_helium["groups"]),
        ("openai/gpt-6.2-sol", "GPT-6.2 Sol", me4_r03["groups"]),
        ("minimax/minimax-m4", "MiniMax M4", me4_r03["groups"]),
        ("google/gemini-3.1-pro-preview", "Gemini 3.1 Pro (旧)", me4_r03["groups"]),
    ]
    me4_strats = [
        ("obs-mask-pointer", "obs-mask", "var(--s2)"),
        ("r7-budgeted-folded-wz-0llm", "r7 分层折叠", "var(--s3)"),
        ("r7-adaptive-handoff", "r7 + 交接", "var(--s1)"),
    ]
    u12_models = [
        ("google/gemini-helium", "Gemini Helium"),
        ("openai/gpt-6.2-sol", "GPT-6.2 Sol"),
        ("deepseek/deepseek-v4.1-flash", "DeepSeek V4.1"),
        ("google/gemini-3.1-pro-preview", "Gemini 3.1 Pro (旧)"),
        ("minimax/minimax-m4", "MiniMax M4"),
        ("x-ai/grok-4.7", "Grok 4.7"),
    ]
    u12_strats = [
        ("obs-mask-pointer", "obs-mask", "var(--s2)"),
        ("r7-budgeted-folded-wz-0llm", "r7 分层折叠", "var(--s3)"),
    ]

    out = [
        f'<svg class="viz" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-labelledby="gh-title gh-desc">\n',
        '  <title id="gh-title">Gemini Helium 在 compaction 双护栏卷上的跨家族对比</title>\n',
        '  <desc id="gh-desc">左图：10 至 17 轮连续压缩护栏（me4-ge10，4 题）；右图：12 场景护栏（guardrail12-universal，12 题），均为能查回臂的终态守线答对率。</desc>\n',
        style(),
        f'  <rect class="bg" width="{width}" height="{height}" rx="10" />\n',
        '  <text class="title" x="24" y="34">Gemini Helium：双护栏卷跨家族对比（能查回 · 终态守线答对率）</text>\n',
        '  <text class="sub" x="24" y="54">数值来自 rounds/model-gemini-helium/ 与 rounds/r03/ 实测汇总；越高越好</text>\n',
    ]

    lx = 564
    for idx, (_, label, col) in enumerate(me4_strats):
        x = lx + idx * 124
        out.append(f'  <rect x="{x}" y="22" width="12" height="12" rx="3" fill="{col}" />\n')
        out.append(f'  <text class="axis" x="{x + 18}" y="32">{label}</text>\n')

    ax0, ax1, ay0, ay1 = 154, 412, 102, 356
    out.append('  <rect fill="var(--card)" x="18" y="70" width="452" height="304" rx="8" />\n')
    out.append('  <text class="lbl" x="30" y="92">A · 多轮长链护栏（me4-ge10，10–17 轮，n=4）</text>\n')
    for pct in (0, 25, 50, 75, 100):
        x = ax0 + (ax1 - ax0) * (pct / 100.0)
        out.append(f'  <line class="grid" x1="{x:.1f}" y1="{ay0}" x2="{x:.1f}" y2="{ay1}" />\n')
        out.append(f'  <text class="axis" x="{x:.1f}" y="{ay1 + 14}" text-anchor="middle">{pct}%</text>\n')

    row_h = (ay1 - ay0) / len(me4_models)
    bar_h = 12
    bar_gap = 2
    for i, (mid, mlabel, groups) in enumerate(me4_models):
        ry = ay0 + i * row_h + 10
        wcls = "lbl" if mid == "google/gemini-helium" else "axis"
        out.append(f'  <text class="{wcls}" x="{ax0 - 8}" y="{ry + 24}" text-anchor="end">{mlabel}</text>\n')
        for j, (sk, _, col) in enumerate(me4_strats):
            val = float(groups[f"{sk}@{mid}"]["lookup"]["final_guarded_accuracy"])
            bw = max(2.0, (ax1 - ax0) * val)
            by = ry + j * (bar_h + bar_gap)
            out.append(f'  <rect x="{ax0}" y="{by:.1f}" width="{bw:.1f}" height="{bar_h}" rx="3" fill="{col}" />\n')
            if j in (1, 2) or mid == "google/gemini-helium":
                out.append(f'  <text class="note" x="{ax0 + bw + 5:.1f}" y="{by + 9.5:.1f}">{val * 100:.1f}%</text>\n')

    bx0, bx1, by0, by1 = 626, 882, 102, 356
    out.append('  <rect fill="var(--card)" x="490" y="70" width="452" height="304" rx="8" />\n')
    out.append('  <text class="lbl" x="502" y="92">B · 全 12 场景护栏（guardrail12-universal，n=12）</text>\n')
    for pct in (0, 25, 50, 75, 100):
        x = bx0 + (bx1 - bx0) * (pct / 100.0)
        out.append(f'  <line class="grid" x1="{x:.1f}" y1="{by0}" x2="{x:.1f}" y2="{by1}" />\n')
        out.append(f'  <text class="axis" x="{x:.1f}" y="{by1 + 14}" text-anchor="middle">{pct}%</text>\n')

    row_hb = (by1 - by0) / len(u12_models)
    bar_hb = 12
    for i, (mid, mlabel) in enumerate(u12_models):
        ry = by0 + i * row_hb + 7
        wcls = "lbl" if mid == "google/gemini-helium" else "axis"
        out.append(f'  <text class="{wcls}" x="{bx0 - 8}" y="{ry + 17}" text-anchor="end">{mlabel}</text>\n')
        st_map = u12["byFamily"][mid]["strategies"]
        for j, (sk, _, col) in enumerate(u12_strats):
            val = float(st_map[sk])
            bw = max(2.0, (bx1 - bx0) * val)
            by = ry + j * (bar_hb + bar_gap)
            out.append(f'  <rect x="{bx0}" y="{by:.1f}" width="{bw:.1f}" height="{bar_hb}" rx="3" fill="{col}" />\n')
            if j == 1 or mid == "google/gemini-helium":
                out.append(f'  <text class="note" x="{bx0 + bw + 5:.1f}" y="{by + 9.5:.1f}">{val * 100:.1f}%</text>\n')

    out.append(
        f'  <text class="note" x="24" y="{height - 16}">Gemini Helium 测于 2026-12-19（零留出消耗）；其余家族来自 r03 同卷（2026-12-16）。标「旧」为已停用的 Gemini 3 参照行。</text>\n'
    )
    out.append("</svg>\n")
    return "".join(out)


def public_suites(readings: dict) -> str:
    """Pass rates of four compactions on outside question suites: left the small window, right the smallest shipped one."""
    arms = [
        ("before", "改之前", "var(--s2)"),
        ("after", "改之后（现行）", "var(--s1)"),
        ("index", "加新索引（没采用）", "var(--s4)"),
        ("research", "研究实现", "var(--s3)"),
    ]
    names = {
        "own_real_sessions": "自建真实长会话",
        "beam": "BEAM",
        "longmemeval": "LongMemEval-S",
        "browsecomp_plus": "BrowseComp-Plus",
    }
    panels = [
        (24, "A · 窗口 3.2 万，每段会话约压 14 次", readings["batches"]["small-high"]),
        (492, "B · 窗口 12.8 万（发行型号里最小的）", readings["batches"]["large-high"]),
    ]
    width, height, top, row_h = 960, 420, 128, 46
    low, high = 40, 100
    out = [
        header(
            width,
            height,
            "ps",
            "四种压缩在公开评测集上的答对率",
            "左图是 3.2 万窗口上的四套题与合计，右图是 12.8 万窗口上的两套题与合计；每行四个点依次是改之前、改之后、加新索引和研究实现。",
        ),
        style(),
        f'  <rect class="bg" x="0" y="0" width="{width}" height="{height}" rx="8" />\n',
        '  <text class="title" x="24" y="30">公开评测集上的答对率：现行版本对照改之前、新索引与研究实现</text>\n',
        '  <text class="sub" x="24" y="50">DeepSeek V4.1 Flash、Claude Haiku 5.5、GPT-6 Luna 三个型号合计，high 档推理；越靠右越好</text>\n',
    ]
    x = 24
    for _, label, colour in arms:
        out.append(f'  <circle cx="{x + 5}" cy="70" r="5" fill="{colour}" />\n')
        out.append(f'  <text class="axis" x="{x + 16}" y="74">{label}</text>\n')
        x += 40 + 12 * len(label)
    for left, title, batch in panels:
        rows = [(names[key], cell) for key, cell in batch["suites"].items()] + [("合计", batch["all"])]
        x0, x1 = left + 112, left + 420
        bottom = top + row_h * len(rows)

        def x_of(score: float, x0: int = x0, x1: int = x1) -> float:
            return round(x0 + (score - low) / (high - low) * (x1 - x0), 1)

        out.append(f'  <text class="lbl" x="{left}" y="106">{title}</text>\n')
        for tick in range(low, high + 1, 20):
            out.append(f'  <line class="grid" x1="{x_of(tick)}" y1="{top}" x2="{x_of(tick)}" y2="{bottom}" />\n')
            out.append(f'  <text class="axis" x="{x_of(tick)}" y="{bottom + 16}" text-anchor="middle">{tick}%</text>\n')
        for index, (label, cell) in enumerate(rows):
            y = top + index * row_h
            if index:
                out.append(f'  <line class="grid" x1="{left}" y1="{y}" x2="{x1}" y2="{y}" />\n')
            out.append(f'  <text class="{"lbl" if label == "合计" else "axis"}" x="{left}" y="{y + 27}">{label}</text>\n')
            for lane, (arm, _, colour) in enumerate(arms):
                out.append(f'  <circle cx="{x_of(cell["score"][arm])}" cy="{y + 8 + lane * 10}" r="4" fill="{colour}" />\n')
            for arm, lane in (("after", 1), ("research", 3)):
                at = max(cell["score"][name] for name, _, _ in arms)
                out.append(f'  <text class="note" x="{x_of(at) + 9}" y="{y + 12 + lane * 10}">{cell["score"][arm]:.1f}</text>\n')
    out.append(
        f'  <text class="note" x="24" y="{height - 16}">每行右侧的两个数是改之后与研究实现。横轴从 {low}% 起。A 图给三个版本与研究实现同样多的压后空间，B 图各按自己的规则。</text>\n'
    )
    out.append("</svg>\n")
    return "".join(out)


def production_scores(readings: dict) -> str:
    """Pass rates with production settings: left by suite, right by how often the history was compacted after the answer was said."""
    suites = [
        ("real", "自建真实长会话"),
        ("beam-500K", "BEAM 50 万档"),
        ("beam-1M", "BEAM 百万档"),
        ("beam-10M", "BEAM 千万档"),
        ("longbench", "LongBench v2"),
    ]
    tiers = [("beam-500K", "50 万档", "var(--s3)"), ("beam-1M", "百万档", "var(--s4)"), ("beam-10M", "千万档", "var(--s5)")]
    bins = [("0-5", "0–5"), ("6-15", "6–15"), ("16-50", "16–50"), ("51-100", "51–100"), ("101+", "101+")]
    width, height, top, bottom = 960, 400, 128, 338
    out = [
        header(
            width,
            height,
            "pp",
            "按生产配置的答对率，与压缩次数增多之后的变化",
            "左图每行两个点是改之前与现行版本在一套题上的答对率；右图是现行版本在 BEAM 三档上，答案说出来之后又压了不同次数时的答对率。",
        ),
        style(),
        f'  <rect class="bg" x="0" y="0" width="{width}" height="{height}" rx="8" />\n',
        '  <text class="title" x="24" y="30">生产配置下的答对率：窗口 100 万，涨到 20 万就压</text>\n',
        '  <text class="sub" x="24" y="50">DeepSeek V4.1 Flash 与 GPT-6 Luna 合计，能用 Sessions 查原文；越高越好</text>\n',
        '  <text class="lbl" x="24" y="84">A · 逐套，对照改之前</text>\n',
        '  <circle cx="29" cy="102" r="5" fill="var(--s2)" />\n  <text class="axis" x="40" y="106">改之前</text>\n',
        '  <circle cx="99" cy="102" r="5" fill="var(--s1)" />\n  <text class="axis" x="110" y="106">现行版本</text>\n',
        '  <text class="lbl" x="520" y="84">B · 现行版本，按答案说出来之后又压了几次</text>\n',
    ]
    x0, x1, row_h = 140, 440, (bottom - top) / len(suites)

    def x_of(score: float) -> float:
        return round(x0 + score / 100 * (x1 - x0), 1)

    for tick in range(0, 101, 25):
        out.append(f'  <line class="grid" x1="{x_of(tick)}" y1="{top}" x2="{x_of(tick)}" y2="{bottom}" />\n')
        out.append(f'  <text class="axis" x="{x_of(tick)}" y="{bottom + 18}" text-anchor="middle">{tick}%</text>\n')
    for index, (key, label) in enumerate(suites):
        score, y = readings["suites"][key]["score"], round(top + (index + 0.5) * row_h, 1)
        out.append(f'  <text class="axis" x="24" y="{y + 4}">{label}</text>\n')
        for arm, colour, lane in (("before", "var(--s2)", -7), ("after", "var(--s1)", 7)):
            out.append(f'  <circle cx="{x_of(score[arm])}" cy="{y + lane}" r="4.5" fill="{colour}" />\n')
            out.append(f'  <text class="note" x="{x_of(score[arm]) + 9}" y="{y + lane + 4}">{score[arm]:.1f}</text>\n')
    left, right = 560, 920
    step = (right - left) / (len(bins) - 1)

    def y_of(score: float) -> float:
        return round(bottom - score / 100 * (bottom - top), 1)

    for tick in range(0, 101, 25):
        out.append(f'  <line class="grid" x1="{left - 10}" y1="{y_of(tick)}" x2="{right + 10}" y2="{y_of(tick)}" />\n')
        out.append(f'  <text class="axis" x="{left - 16}" y="{y_of(tick) + 4}" text-anchor="end">{tick}%</text>\n')
    for index, (_, label) in enumerate(bins):
        out.append(f'  <text class="axis" x="{round(left + index * step, 1)}" y="{bottom + 18}" text-anchor="middle">{label}</text>\n')
    for lane, (key, label, colour) in enumerate(tiers):
        out.append(f'  <circle cx="{525 + lane * 80}" cy="102" r="5" fill="{colour}" />\n  <text class="axis" x="{536 + lane * 80}" y="106">{label}</text>\n')
        cells = readings["afterSource"][key]
        dots = [
            (round(left + index * step, 1), y_of(cells[name]["score"]["after"]), cells[name]["score"]["after"])
            for index, (name, _) in enumerate(bins)
            if name in cells and cells[name]["answers"] >= 10
        ]
        path = " ".join(f"{x},{y}" for x, y, _ in dots)
        out.append(f'  <polyline points="{path}" fill="none" stroke="{colour}" stroke-width="2" />\n')
        below = key == "beam-1M"
        for x, y, score in dots:
            out.append(f'  <circle cx="{x}" cy="{y}" r="4.5" fill="{colour}" />\n')
            out.append(f'  <text class="note" x="{x}" y="{round(y + (18 if below else -10), 1)}" text-anchor="middle">{score:.0f}</text>\n')
    out.append(f'  <text class="note" x="24" y="{height - 14}">B 图不含排次序的题，也不画不到 10 次答题的点；千万档的对话本身也长十倍，掉的分里有多少来自压缩，这里分不清。</text>\n')
    out.append("</svg>\n")
    return "".join(out)


def build() -> dict[str, str]:
    metrics = json.loads((TOPIC / "rounds" / "r03" / "paper-metrics.json").read_text(encoding="utf-8"))
    run = json.loads((TOPIC / "rounds" / "r03" / "production-run.json").read_text(encoding="utf-8"))
    me4_helium = json.loads((TOPIC / "rounds" / "model-gemini-helium" / "mguard-me4-helium-summary.json").read_text(encoding="utf-8"))
    me4_r03 = json.loads((TOPIC / "rounds" / "r03" / "mguard-me4-4families-summary.json").read_text(encoding="utf-8"))
    u12 = json.loads((TOPIC / "rounds" / "model-gemini-helium" / "mguard-universal12-by-family.json").read_text(encoding="utf-8"))
    readings = TOPIC / "rounds" / "readings-20261224"
    latest = json.loads((readings / "production-run.json").read_text(encoding="utf-8"))
    suites = json.loads((readings / "readings.json").read_text(encoding="utf-8"))
    production = json.loads((TOPIC / "rounds" / "readings-20261224-production" / "readings.json").read_text(encoding="utf-8"))
    return {
        "production-run.svg": production_run(latest),
        "production-scores.svg": production_scores(production),
        "quality-cost.svg": quality_cost(metrics),
        "mechanism.svg": mechanism(run),
        "gemini-helium-comparison.svg": gemini_helium_comparison(me4_helium, me4_r03, u12),
        "public-suites.svg": public_suites(suites),
    }


def main() -> int:
    check = "--check" in sys.argv[1:]
    figures = build()
    stale = []
    for name, text in figures.items():
        path = FIGURES / name
        if check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                stale.append(name)
            continue
        FIGURES.mkdir(exist_ok=True)
        path.write_text(text, encoding="utf-8")
    if stale:
        print("stale figures: " + ", ".join(stale) + " (run python3 -I bench/figures.py)")
        return 1
    print(("checked " if check else "wrote ") + ", ".join(figures))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
