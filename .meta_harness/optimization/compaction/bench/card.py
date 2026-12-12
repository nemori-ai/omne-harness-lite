"""Write manifest.json and the generated parts of README.md from sources.json, in the data repository's compaction/.

usage: python3 -I bench/card.py <omne-harness-benchmarks checkout>/compaction

The card header (configs: which file belongs to which subset and split) and the tables between the
`<!-- generated:... -->` markers are rewritten; the hand-written prose around them is kept.
Every number in those tables comes from sources.json; none is typed by hand.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

ORDER = ["coding", "data-analysis", "product-ops", "legal", "finance", "office", "health",
         "daily-life", "design", "game-dev", "general-research", "academic-research", "unlabeled"]
NAMES = {"coding": "编程", "data-analysis": "大数据分析", "product-ops": "产品运营", "legal": "法律", "finance": "财务",
         "office": "日常办公", "health": "医疗问诊与心理咨询", "daily-life": "个人日常生活", "design": "设计与审美",
         "game-dev": "游戏设计与开发", "general-research": "通用深度调研", "academic-research": "学术深度调研",
         "unlabeled": "未标场景"}
TERMS = {"open": "开放许可", "noncommercial": "非商用", "no-licence": "没有许可", "research-only": "仅限研究"}
LANG_ORDER = ["zh", "en", "fr", "ru", "ar", "ja", "ko"]


# The column types of each subset. Declared here so `datasets` does not guess them from the first file it reads
# (a file whose probes are all empty would otherwise make the column null-typed). bench/collect.py writes these columns.
STR, INT, BOOL = "string", "int64", "bool"
SOURCE = [("name", STR), ("dataset", STR), ("license", STR), ("terms", STR), ("real_people", BOOL)]
GRADER = [("kind", STR), ("detail", STR)]
COMMON = [("id", STR), ("family", STR), ("scenario", STR), ("subscenario", STR), ("language", STR), ("source_row", STR),
          ("source", ("struct", SOURCE)), ("grader", ("struct", GRADER))]
FEATURES = {
    "sessions": COMMON + [("shape", STR), ("approx_tokens", INT), ("continuation", STR), ("session_breaks", STR),
                          ("messages", ("list", [("role", STR), ("content", STR), ("name", STR), ("tool_call_id", STR),
                                                 ("tool_calls", ("list", [("id", STR), ("name", STR), ("arguments", STR)]))])),
                          ("probes", ("list", [("question", STR), ("answer", STR), ("kind", STR), ("evidence", STR), ("asked_at", STR)])),
                          # bench/slice.py adds the screened exam probes, the panel's difficulty and the user category.
                          ("sensitive", BOOL), ("difficulty", STR), ("difficulty_panel", STR), ("user_category", STR),
                          ("exam_probes", ("list", [("id", STR), ("kind", STR), ("question", STR), ("answer", STR), ("evidence", STR),
                                                    ("origin", STR), ("message", INT), ("verdict", STR)]))],
    "tasks": COMMON + [("task", STR), ("task_role", STR), ("environment", STR)],
}


def feature_lines(fields: list, indent: str) -> list[str]:
    lines = []
    for name, kind in fields:
        lines.append(f"{indent}- name: {name}")
        if isinstance(kind, str):
            lines.append(f"{indent}  dtype: {kind}")
        else:
            lines.append(f"{indent}  {kind[0]}:")
            lines += feature_lines(kind[1], indent + "  ")
    return lines


def ordered_langs(sources: dict) -> list[str]:
    return sorted({l for s in sources.values() for l in s["by_language"]}, key=lambda l: (LANG_ORDER.index(l) if l in LANG_ORDER else 99, l))


def header(sources: dict) -> str:
    lines = ["---", "pretty_name: compaction 测评集", "language:"] + [f"- {l}" for l in ordered_langs(sources)]
    lines += ["tags:", "- text", "- agent", "- context-compaction", "configs:"]
    for subset in ("sessions", "tasks"):
        opened = False
        for split in ("diagnostic", "tuning", "holdout"):
            files = sorted(p for s in sources.values() if s["subset"] == subset for p in s["files"] if p.endswith(f".{split}.jsonl.gz"))
            if not files:
                continue
            if not opened:
                lines += [f"- config_name: {subset}", "  data_files:"]
                opened = True
            lines += [f"  - split: {split}", "    path:"] + [f"    - {p}" for p in files]
    lines.append("dataset_info:")
    for subset, fields in FEATURES.items():
        if any(s["subset"] == subset for s in sources.values()):
            lines += [f"- config_name: {subset}", "  features:"] + feature_lines(fields, "  ")
    return "\n".join(lines + ["---"]) + "\n"


def count(sources: dict, scenario: str | None = None, lang: str | None = None, **where) -> int:
    total = 0
    for s in sources.values():
        if any(s[k] != v for k, v in where.items()):
            continue
        total += s["by_scenario"].get(scenario, 0) if scenario else s["by_language"].get(lang, 0) if lang else s["rows"]
    return total


def table_scenarios(sources: dict) -> str:
    head = "| 场景 | 条数 | " + " | ".join(TERMS.values()) + " | 含真人对话 | 来源 |"
    rows = [head, "| --- | ---: | " + "---: | " * len(TERMS) + "---: | --- |"]
    for scenario in ORDER:
        if not any(scenario in s["by_scenario"] for s in sources.values()):
            if scenario == "unlabeled":
                continue
            rows.append(f"| {NAMES[scenario]} | 0 | " + "0 | " * len(TERMS) + "0 | — |")
            continue
        cells = [count(sources, scenario)]
        cells += [count(sources, scenario, terms=t) for t in TERMS] + [count(sources, scenario, real_people=True)]
        names = sorted(n for n, s in sources.items() if scenario in s["by_scenario"])
        rows.append(f"| {NAMES[scenario]} | " + " | ".join(map(str, cells)) + f" | {'、'.join(names)} |")
    totals = [count(sources)] + [count(sources, terms=t) for t in TERMS] + [count(sources, real_people=True)]
    rows.append("| 合计 | " + " | ".join(map(str, totals)) + " | |")
    return "\n".join(rows)


def table_languages(sources: dict) -> str:
    rows = ["| 语言 | 条数 |", "| --- | ---: |"]
    for lang in ordered_langs(sources):
        rows.append(f"| {lang} | {count(sources, lang=lang)} |")
    return "\n".join(rows)


def table_areas(selection: dict) -> str:
    rows = ["| 场景 | 子领域 | 选中 | 候选 |", "| --- | --- | ---: | ---: |"]
    for scenario in ORDER:
        for area, n in (selection["by_scenario_and_area"].get(scenario) or {}).items():
            rows.append(f"| {NAMES[scenario]} | {area} | {n['chosen']} | {n['candidates']} |")
    return "\n".join(rows)


def table_sources(sources: dict) -> str:
    rows = ["| 来源 | 子集 | 许可类别 | 真人 | 条数 | 许可 | 说明 |", "| --- | --- | --- | --- | ---: | --- | --- |"]
    for name, s in sources.items():
        people = "是" if s["real_people"] else "否"
        rows.append(f"| {name}（`{s['dataset']}`） | {s['subset']} | {TERMS[s['terms']]} | {people} | {s['rows']} | {s['license']} | {s['terms_note']} |")
    return "\n".join(rows)


def table_pointers(pointers: list) -> str:
    rows = ["| 来源 | 场景 | 为什么没取 | 取了能用来做什么 |", "| --- | --- | --- | --- |"]
    rows += [f"| {p['name']}（`{p['dataset']}`） | {NAMES.get(p['scenario'], p['scenario'])} | {p['why']} | {p['use']} |" for p in pointers]
    return "\n".join(rows)


def splice(text: str, key: str, body: str) -> str:
    pattern = re.compile(rf"(<!-- generated:{key} -->\n)(?:.*?\n)?(<!-- /generated:{key} -->)", re.S)
    if not pattern.search(text):
        raise SystemExit(f"README.md has no generated:{key} markers")
    return pattern.sub(lambda m: m.group(1) + body + "\n" + m.group(2), text)


def main(data: Path) -> int:
    record = json.loads((data / "sources.json").read_text(encoding="utf-8"))
    sources = record["sources"]
    files = {}
    for s in sources.values():
        for rel, meta in s["files"].items():
            blob = (data / rel).read_bytes()
            if hashlib.sha256(blob).hexdigest() != meta["sha256"]:
                raise SystemExit(f"{rel}: sha256 differs from sources.json; rerun collect.py")
            files[rel] = meta
    slicing = record.get("slicing") or {"seed": record["seed"], "holdout_share": record["holdout_share"]}
    manifest = {"generatedBy": "bench/card.py from sources.json", "seed": slicing["seed"],
                "holdoutShare": slicing["holdout_share"], "files": dict(sorted(files.items()))}
    (data / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    readme = data / "README.md"
    text = readme.read_text(encoding="utf-8")
    body = text.split("---\n", 2)[2] if text.startswith("---\n") else text
    body = splice(body, "scenarios", table_scenarios(sources))
    body = splice(body, "languages", table_languages(sources))
    body = splice(body, "areas", table_areas(record["selection"]))
    body = splice(body, "sources", table_sources(sources))
    body = splice(body, "pointers", table_pointers(record["pointers"]))
    readme.write_text(header(sources) + body, encoding="utf-8")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    sys.exit(main(Path(sys.argv[1]).resolve()))
