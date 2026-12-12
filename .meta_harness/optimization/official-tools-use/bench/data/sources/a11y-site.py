"""可访问性：按种子造的网站题（见 worlds/a11y-site/）。没有现成的「带障碍的页 + 修好的页」可收（S-source-plan 第 12 节：
AIMAC 只有出页的提示词，没有页面），所以照构造附则造：障碍写法取 GDS accessibility-tool-audit 的测试页（MIT），
比例照 WebAIM Million 2026，网站类别取 AIMAC 的 28 类（MIT），判分器是 axe-core 4.10.2（MPL-2.0）。
八个家族，每族 COUNT_PER_FAMILY 个种子；一个种子一个网站一条题。
"""

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SUBDOMAIN = "accessibility"


def _gen():
    spec = importlib.util.spec_from_file_location("otu_a11y_gen", HERE.parent.parent / "worlds/a11y-site/gen.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["otu_a11y_gen"] = module
    spec.loader.exec_module(module)
    return module


def candidates():
    g = _gen()
    out, dropped = [], {}
    for family in g.FAMILIES:
        for seed in range(g.COUNT_PER_FAMILY):
            params = {"family": family, "seed": seed, "generator": g.GEN_VERSION}
            try:
                made = g.generate(params)
            except ValueError as exc:
                key = f"{family}:{exc}"
                dropped[key] = dropped.get(key, 0) + 1
                continue
            site = made["site"]
            out.append({
                "id": f"a11y-site/{family}/{seed:03d}",
                "group": f"a11y-site/{family}/{seed:03d}",
                "family": f"a11y-site/{family}",
                "domain": "design-ux",
                "subdomain": SUBDOMAIN,
                "language": "en",
                "source": {"name": "a11y-site", "dataset": "constructed: seeded static sites with planted axe-core violations",
                           "version": g.GEN_VERSION, "license": "our generator; materials MIT (GDS audit tests, AIMAC categories), "
                           "grader axe-core MPL-2.0", "terms": "open", "real_people": False, "row": f"{family} seed {seed}"},
                "world": {"name": "a11y-site", "params": params},
                "request": {"text": made["request"], "provenance": "constructed"},
                "user_scenario": None,
                "oracle": {"kind": "patch", "steps": made["oracle"]},
                "construction": {
                    "built": "A static site (layout, header and footer partials, four pages, stylesheet, SVG images, a "
                             "dependency-free node build script) and a content guide with the approved alt texts, control names, "
                             "form labels, page titles and text colours. Barriers are planted at fixed spots; the oracle fixes them "
                             "one spot per step.",
                    "material": {"barrier_patterns": g.SOURCE["gds"], "categories": g.SOURCE["aimac"], "mix": g.SOURCE["webaim"],
                                 "category": site["slug"]},
                    "task_type": g.G_TASK, "generator": g.GEN_VERSION, "family": family, "seed": seed,
                    "planted": [{k: i[k] for k in ("id", "rules", "impact", "webaim", "gds")} for i in made["instances"]],
                    "rules": "Approved copy and colour rules live in the workspace docs/content-guide.md; the request carries "
                             "no rules or tool hints.",
                },
            })
    return out, dropped
