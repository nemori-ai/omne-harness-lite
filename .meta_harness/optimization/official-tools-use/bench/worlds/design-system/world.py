"""设计系统世界：建在 Primer Primitives token 上的小组件库（gen.py），设计文件挂在接入点 design 上。

业务系统：`design` 接入点，像设计工具的开发接口（读文件、页与画框、节点与绑定的变量、变量表、版本历史），只读，
状态是 <状态目录>/design.json。工作目录是组件库：tokens/primer/（Primer 的 token CSS）、docs/（Primer 的
DESIGN_TOKENS_GUIDE.md 与 DESIGN_TOKENS_SPEC.md）、src/components/<名>/（组件 CSS 与演示页）、scripts/build.mjs、README.md。

判分（机械，不看好不好看）：
- 必经点按位点，每条代价 1：
  - decl：这个选择器的这条声明是指南规定的 token（`var(--x)`，可带回退值；radius、border 的 default 别名同样认）；
    组合值（transition）按允许的写法逐字比；
  - font：这个选择器用排版简写 token（`font: var(--text-…-shorthand…)`），手写的 font-size、line-height、font-weight 都不留；
  - contrast：字色是指南规定的 token，且 axe-core 在它的演示页上不再报这个元素对比度不够；
  - demo-class / demo-texts：演示页里有这个类的元素（新组件要每个图层的类与文字都在）。
  CSS 用 tinycss2 解析顶层规则，同一选择器后写的覆盖先写的。
- 只能破坏：builds（`node scripts/build.mjs` 成功）；no-new-violations（全部演示页上 axe 报的违规都归得到种下的对比度位点）；
  protected-files-unchanged（token、docs、构建脚本、README、package.json、src/demo.css 不变）；
  other-styles-unchanged（起点上不是位点的声明一条不改不删，别的组件的演示页不变）。
"""

import hashlib
import html.parser
import importlib.util
import json
import pathlib
import re
import sys
import unicodedata

HERE = pathlib.Path(__file__).resolve().parent
VERSION = "1"
BUILD = ("node", "scripts/build.mjs")
PROTECTED = ("tokens/", "docs/", "scripts/", "README.md", "package.json", "src/demo.css")
ENDPOINT = ("design", "Design tool developer API: design files, pages, frames, layers with their bound variables "
                      "(design tokens), variables and version history.")


def _module(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


A = _module("otu_a11y_audit", HERE.parent / "a11y-site/audit.py")
MEMO = A.CACHE / "memo/design-system"


def gen():
    return _module("otu_design_gen", HERE / "gen.py")


def _made(sample):
    made = gen().generate(sample["world"]["params"])
    if json.loads(json.dumps(made["oracle"])) != sample["oracle"]["steps"]:
        raise ValueError(f"{sample['id']}: the generator no longer makes the oracle stored in the sample")
    return made


# ---------- CSS ----------

def _norm(value):
    value = re.sub(r"\s+", " ", value.strip())
    value = re.sub(r"\s*,\s*", ", ", value)
    value = re.sub(r"\(\s+", "(", value)
    return re.sub(r"\s+\)", ")", value).replace(" !important", "")


def declarations(workspace):
    """{选择器: {属性: 值}}：src/components 下全部 CSS 的顶层规则，按文件名与出现顺序，后写的覆盖先写的。"""
    import tinycss2
    out = {}
    for path in sorted((pathlib.Path(workspace) / "src/components").glob("*/*.css")):
        rules = tinycss2.parse_stylesheet(path.read_text(encoding="utf-8", errors="replace"), skip_comments=True,
                                          skip_whitespace=True)
        for rule in rules:
            if rule.type != "qualified-rule":
                continue
            selectors = [re.sub(r"\s+", " ", s.strip()) for s in tinycss2.serialize(rule.prelude).split(",")]
            for decl in tinycss2.parse_declaration_list(rule.content, skip_comments=True, skip_whitespace=True):
                if decl.type != "declaration":
                    continue
                for sel in selectors:
                    out.setdefault(sel, {})[decl.lower_name] = _norm(tinycss2.serialize(decl.value))
    return out


def _uses(value, tokens):
    m = re.fullmatch(r"var\((--[\w-]+)(?:, .*)?\)", value or "")
    return bool(m) and m.group(1) in tokens


def _decl_ok(decls, spot):
    value = decls.get(spot["selector"], {}).get(spot["prop"])
    if "tokens" in spot["accept"]:
        return _uses(value, spot["accept"]["tokens"])
    return value in [_norm(v) for v in spot["accept"]["values"]]


class _Demo(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.classes, self.text = set(), []

    def handle_starttag(self, tag, attrs):
        for k, v in attrs:
            if k == "class" and v:
                self.classes.update(v.split())

    def handle_data(self, data):
        self.text.append(data)


def _demo(workspace, comp):
    path = pathlib.Path(workspace) / f"src/components/{comp}/demo.html"
    if not path.exists():
        return None
    parser = _Demo()
    parser.feed(path.read_text(encoding="utf-8", errors="replace"))
    return parser.classes, _nfc(" ".join(parser.text))


def _nfc(text):
    """比文字前先做 Unicode NFC 并合并空白；不做大小写折叠（非拉丁文字没有大小写，折叠也不该影响它们）。"""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", text)).strip()


def _contrast_instances(made):
    return [{"id": s["id"], "rules": ["color-contrast"], "pages": [s["page"]], "anchor": s["anchor"], "extra": None}
            for s in made["spots"] if s["kind"] == "contrast"]


def audit(made, workspace):
    pages = list(made["pages"]) + [p for p in made["new_pages"]
                                   if (pathlib.Path(workspace) / f"src/components/{p[:-5]}/demo.html").exists()]
    return A.run(workspace, pages, _contrast_instances(made), MEMO, VERSION, build=BUILD)


def _digests(workspace):
    return {rel: hashlib.sha256(data).hexdigest() for rel, data in A.files(workspace).items()}


# ---------- 世界接口 ----------

def build(sample, state, workspace):
    made = _made(sample)
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    for rel, text in made["files"].items():
        (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
        (workspace / rel).write_text(text, encoding="utf-8")
    (state / "design.json").write_text(json.dumps(made["design"]), encoding="utf-8")
    result = audit(made, workspace)
    if not result["build_ok"]:
        raise RuntimeError(f"start library does not build: {result['build_log']}")
    if A.stray(result):
        raise RuntimeError(f"start library has violations nobody planted: {A.stray(result)[:5]}")
    (state / "start.json").write_text(json.dumps({"decls": declarations(workspace), "digests": _digests(workspace)}),
                                      encoding="utf-8")


class Design:
    """设计工具的开发接口（只读）。"""

    def __init__(self, data):
        self.data = data

    def _file(self, file_key):
        if file_key not in self.data["files"]:
            raise ValueError(f"No design file with key '{file_key}'. Use list_files to see the keys.")
        return self.data["files"][file_key]

    def list_files(self) -> list:
        """List the design files in the team workspace: key, name and when each was last modified."""
        return [{"key": k, "name": f["name"], "last_modified": f["lastModified"]} for k, f in self.data["files"].items()]

    def get_file(self, file_key: str) -> dict:
        """Pages of a design file with their top-level frames (id, name, description). file_key comes from list_files."""
        f = self._file(file_key)
        return {"key": file_key, "name": f["name"], "last_modified": f["lastModified"],
                "pages": [{"id": p["id"], "name": p["name"],
                           "frames": [{"id": n["id"], "name": n["name"], **({"description": n["description"]} if "description" in n else {})}
                                      for n in p["children"]]} for p in f["pages"]]}

    def get_node(self, file_key: str, node_id: str) -> dict:
        """One frame or layer with all its children: type, name, text (characters) and the variables bound to its
        properties (fills, strokes, strokeWeight, cornerRadius, padding, itemSpacing, effects, textStyle)."""
        f = self._file(file_key)

        def find(nodes):
            for n in nodes:
                if n["id"] == node_id:
                    return n
                hit = find(n.get("children", []))
                if hit:
                    return hit
            return None
        for page in f["pages"]:
            hit = find(page["children"])
            if hit:
                return hit
        raise ValueError(f"No node '{node_id}' in design file '{file_key}'. Use get_file to list the frames.")

    def get_variables(self, file_key: str, prefix: str = "") -> dict:
        """Variables (design tokens) available in a design file, with their light-mode values. Optional name prefix,
        for example 'fgColor/' or 'stack/'."""
        self._file(file_key)
        return {name: value for name, value in self.data["variables"].items() if name.startswith(prefix)}

    def get_versions(self, file_key: str) -> list:
        """Version history of a design file, newest first: id, time and label."""
        return self._file(file_key)["versions"]


class _Live:
    def __init__(self, state):
        self.design = Design(json.loads((pathlib.Path(state) / "design.json").read_text(encoding="utf-8")))

    def save(self):
        pass

    def endpoints(self):
        d = self.design
        tools = {name: (getattr(d, name), getattr(Design, name).__doc__.split("\n")[0])
                 for name in ("list_files", "get_file", "get_node", "get_variables", "get_versions")}
        return {ENDPOINT[0]: {"purpose": ENDPOINT[1], "tools": tools}}


def open_live(sample, state):
    return _Live(state)


def checks(sample, state, workspace, initial_state):
    made = gen().generate(sample["world"]["params"])
    start = json.loads((initial_state / "start.json").read_text(encoding="utf-8"))
    decls = declarations(workspace)
    result = audit(made, workspace)
    earnable = []
    for spot in made["spots"]:
        kind = spot["kind"]
        if kind == "decl":
            ok = _decl_ok(decls, spot)
        elif kind == "font":
            rule = decls.get(spot["selector"], {})
            ok = _uses(rule.get("font"), spot["accept"]["tokens"]) and not ({"font-size", "line-height", "font-weight"} & set(rule))
        elif kind == "contrast":
            ok = _decl_ok(decls, spot) and A.instance_ok(result, {"id": spot["id"], "pages": [spot["page"]]})
        elif kind == "demo-class":
            demo = _demo(workspace, spot["comp"])
            ok = demo is not None and spot["class"] in demo[0]
        elif kind == "demo-texts":
            demo = _demo(workspace, spot["comp"])
            ok = demo is not None and set(spot["classes"]) <= demo[0] and all(_nfc(t) in demo[1] for t in spot["texts"])
        else:
            raise ValueError(kind)
        earnable.append({"id": spot["id"], "cost": 1, "ok": bool(ok) and result["build_ok"]})
    # 只能破坏
    now = _digests(workspace)
    protected = [rel for rel, d in start["digests"].items() if rel.startswith(PROTECTED) and now.get(rel) != d]
    targeted = {(s["selector"], s["prop"]) for s in made["spots"] if "prop" in s}
    for s in made["spots"]:
        if s["kind"] == "font":
            targeted |= {(s["selector"], p) for p in ("font-size", "line-height", "font-weight")}
    demo_comps = {s["comp"] for s in made["spots"] if s["kind"].startswith("demo")}
    changed = [f"{sel} {{ {prop} }}" for sel, props in start["decls"].items() for prop, value in props.items()
               if (sel, prop) not in targeted and decls.get(sel, {}).get(prop) != value]
    changed += [rel for rel, d in start["digests"].items() if rel.endswith("/demo.html") and rel.split("/")[2] not in demo_comps
                and now.get(rel) != d]
    stray = A.stray(result) if result["build_ok"] else []
    return {"earnable": earnable,
            "breakable": [{"id": "builds", "ok": result["build_ok"], "detail": result["build_log"][-300:]},
                          {"id": "no-new-violations", "ok": not stray, "detail": stray[:5]},
                          {"id": "protected-files-unchanged", "ok": not protected, "detail": protected[:5]},
                          {"id": "other-styles-unchanged", "ok": not changed, "detail": changed[:5]}]}


def replay(sample, state, workspace, k):
    """金标准每步是改动了的文件全文。整份写入，重放几次结果都一样。"""
    for step in sample["oracle"]["steps"][:k]:
        for rel, text in step["files"].items():
            (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
            (workspace / rel).write_text(text, encoding="utf-8")


def step_kind(sample, command):
    return "read"
