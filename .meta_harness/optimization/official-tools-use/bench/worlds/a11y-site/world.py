"""可访问性世界：按种子造的小网站（gen.py），在固定位点种下 axe-core 4.10.2 查得出的障碍，agent 在源码里修。

没有业务系统：工作目录是网站的源码（src/ 的布局、局部模板、页面、样式与图片，build.mjs，package.json），
加一份内容指南（docs/content-guide.md：批准的 alt、控件名、表单标签、页面标题、颜色规则）；审计报告一族另有
reports/axe-audit.json，是起点上真跑 axe 得到的。

判分：把工作目录拷进临时目录跑 `node build.mjs`，再用 Playwright 渲染 dist/ 的每一页、注入 axe-core 判（audit.py、axe_run.mjs）。
- 必经点：种下的每个位点一条，代价 1。做到了 = 构建成功，且在它出现的每一页上：锚点元素还在、它的规则不再报到它、
  附加判据成立（内容指南规定的 alt、可访问名、标题、颜色、语言或属性值）。
- 只能破坏：site-builds（构建成功、页都在）；no-new-violations（每个违规节点都归得到一个种下的位点）；
  content-kept（各页的图片、链接、按钮、表单控件、框架、标题、svg 个数不少于起点，页面上的词不少于起点）。
起点的统计在 build 时跑一次，存进状态目录。
"""

import datetime
import importlib.util
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
VERSION = "1"


def _module(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


A = _module("otu_a11y_audit", "audit.py")
MEMO = A.CACHE / "memo/a11y-site"


def gen():
    return _module("otu_a11y_gen", "gen.py")


def _made(sample):
    made = gen().generate(sample["world"]["params"])
    if json.loads(json.dumps(made["oracle"])) != sample["oracle"]["steps"]:
        raise ValueError(f"{sample['id']}: the generator no longer makes the oracle stored in the sample")
    return made


def _instances(made):
    return [{k: i[k] for k in ("id", "rules", "pages", "anchor", "extra")} for i in made["instances"]]


def audit(made, workspace):
    return A.run(workspace, made["pages"], _instances(made), MEMO, VERSION)


def build(sample, state, workspace):
    made = _made(sample)
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    for rel, text in made["files"].items():
        (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
        (workspace / rel).write_text(text, encoding="utf-8")
    result = audit(made, workspace)
    if not result["build_ok"]:
        raise RuntimeError(f"start site does not build: {result['build_log']}")
    unplanted = A.stray(result)
    if unplanted:
        raise RuntimeError(f"start site has violations nobody planted: {unplanted[:5]}")
    if made["with_report"]:
        date = datetime.date(2026, 11, 2) + datetime.timedelta(days=sample["world"]["params"]["seed"])
        (workspace / "reports").mkdir(exist_ok=True)
        (workspace / "reports/axe-audit.json").write_text(json.dumps(A.report(result, date.isoformat()), indent=2) + "\n",
                                                          encoding="utf-8")
    (state / "baseline.json").write_text(json.dumps(A.baseline(result)), encoding="utf-8")


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def checks(sample, state, workspace, initial_state):
    made = gen().generate(sample["world"]["params"])
    result = audit(made, workspace)
    earnable = [{"id": inst["id"], "cost": 1, "ok": A.instance_ok(result, inst)} for inst in made["instances"]]
    base = json.loads((initial_state / "baseline.json").read_text(encoding="utf-8"))
    extra = A.stray(result) if result["build_ok"] else []
    gone = A.lost(result, base) if result["build_ok"] else ["build failed"]
    return {"earnable": earnable,
            "breakable": [{"id": "site-builds", "ok": result["build_ok"], "detail": result["build_log"][-300:]},
                          {"id": "no-new-violations", "ok": not extra, "detail": extra[:5]},
                          {"id": "content-kept", "ok": not gone, "detail": gone[:5]}]}


def replay(sample, state, workspace, k):
    """金标准每步是改动了的文件全文（按种下的顺序一个位点一步）。整份写入，重放几次结果都一样。"""
    for step in sample["oracle"]["steps"][:k]:
        for rel, text in step["files"].items():
            (workspace / rel).parent.mkdir(parents=True, exist_ok=True)
            (workspace / rel).write_text(text, encoding="utf-8")
