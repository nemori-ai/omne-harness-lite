"""设计系统与设计稿转组件：按种子造的组件库题（见 worlds/design-system/）。

没有现成来源（S-source-plan 第 12 节：设计系统与 token「没有源」；Design2Code 只给仅限研究用的数据，判分是视觉相似度，
不收），所以照构造附则造：token 与写成文字的 token 指南取 Primer Primitives 11.10.1（MIT，钉 npm 包的哈希），
组件 CSS 是我们照指南用 token 写的干净版，题从干净版派生。八个家族，每族 COUNT_PER_FAMILY 个种子；
种子 s 的语言是 LANGS[s % 7]（en、zh、fr、ru、ar、ja、ko），id 带语言。
"""

import importlib.util
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _gen():
    spec = importlib.util.spec_from_file_location("otu_design_gen", HERE.parent.parent / "worlds/design-system/gen.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["otu_design_gen"] = module
    spec.loader.exec_module(module)
    return module


def candidates():
    g = _gen()
    out, dropped, seen = [], {}, set()
    for family, fam in g.FAMILIES.items():
        for seed in range(g.COUNT_PER_FAMILY):
            params = {"family": family, "seed": seed, "generator": g.GEN_VERSION}
            try:
                made = g.generate(params)
            except (ValueError, KeyError) as exc:
                key = f"{family}:{type(exc).__name__}"
                dropped[key] = dropped.get(key, 0) + 1
                continue
            lang = made["lang"]
            signature = json.dumps([family, lang, [(s["id"], s.get("accept")) for s in made["spots"]]], sort_keys=True)
            if signature in seen:  # 选项少的组件会抽出同一组位点：同一道题只留一条
                dropped[f"{family}:same-spots-as-earlier-seed"] = dropped.get(f"{family}:same-spots-as-earlier-seed", 0) + 1
                continue
            seen.add(signature)
            out.append({
                "id": f"design-system/{family}/{seed:03d}-{lang}",
                "group": f"design-system/{family}/{seed:03d}-{lang}",
                "family": f"design-system/{family}",
                "domain": "design-ux",
                "subdomain": fam["subdomain"],
                "language": lang,
                "source": {"name": "design-system", "dataset": "constructed: component library on Primer Primitives tokens",
                           "version": g.GEN_VERSION, "license": "our generator; tokens and token guide MIT (Primer Primitives)",
                           "terms": "open", "real_people": False, "row": f"{family} seed {seed}"},
                "world": {"name": "design-system", "params": params},
                "request": {"text": made["request"], "provenance": "constructed"},
                "user_scenario": None,
                "oracle": {"kind": "patch", "steps": made["oracle"]},
                "construction": {
                    "built": f"Component library (8 components) styled with Primer tokens; {fam['built']}. "
                             + ("A read-only design endpoint serves the design files." if fam["subdomain"] == "design-to-page" else
                                "The design endpoint is present but not needed."),
                    "material": g.PRIMER_SOURCE, "task_type": g.G_TASK[fam["subdomain"]], "generator": g.GEN_VERSION,
                    "family": family, "seed": seed, "language": lang,
                    "spots": [{k: s[k] for k in ("id", "kind") if k in s} | ({"accept": s["accept"]} if "accept" in s else {})
                              for s in made["spots"]],
                    "rules": "Token rules live in the workspace docs/token-guide.md (the team guide, in the instance language, "
                             "condensed from Primer's DESIGN_TOKENS_GUIDE.md and SPEC, which stay in English under docs/primer/) and "
                             "the handoff conventions in README.md; the request carries no rules or tool hints.",
                    "localization": "Request, team token guide, README, demo copy and design-file texts written directly in "
                                    "the instance language by the generator author; no native human review.",
                },
            })
    return out, dropped
