"""ChartMimic 的定制仿图世界（ChartMimic/ChartMimic，Apache-2.0；代码钉 SOURCE 的提交，数据钉 HF 的修订与压缩包哈希）。

一条样本是 Customized Mimic 的一道题：参考图（同一原图的 Direct 版 png）进工作目录，交代原文带着要画的数据，
agent 写 chart.py。没有业务系统。

判分照来源的低层指标，不看图像相似度：把 chart.py 照来源的 code_checker 规整（去掉 savefig 与 show 之后的
全部，末尾补一句存 pdf），再分别套上来源四个评测器的插桩前缀与后缀真的执行一次，记下画了哪些字、哪些图型、
哪些颜色、子图怎样排，用来源的 `_calculate_metrics` 与金标准代码的记录比（金标准的记录在 build 时算好，存进状态目录）。
来源没有比数据的指标，数据一条由金标准代码推出：执行后取图上承载数据的元素（线的 y、柱的 datavalues、散点、
热图数组、饼的扇角），金标准的每一组都要在 agent 的图里出现。

必经点（每条代价 1，只收金标准自己能挣到的）：
- renders：chart.py 能跑完并画出至少一个坐标系；
- layout：来源布局 F1 = 1（子图网格一样）；
- chart-type：来源图型 F1 = 1（调用的绘图函数与次数一样）；
- text：来源文字 F1 = 1（来源评测去掉刻度后画出的字一样）；
- color：来源颜色 F1 ≥ 0.9（CIEDE2000 相似度，参考图是栅格图，精确到十六进制不可辨，阈值是我们定的）；
- data：金标准的每组数据都在图里（6 位有效数字）。
只能破坏：参考图与 requirements.txt 不变。
"""

import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

SOURCE = {"repo": "https://github.com/ChartMimic/ChartMimic", "commit": "92ba5b97b908c607f630c3ffbb5043de9de62b76",
          "data": "https://huggingface.co/datasets/ChartMimic/ChartMimic", "data_revision": "0c46ca5103b03fea520fb6e5b2d87c8a0372aaf1",
          "data_sha256": "a9b774a165e2e534f02b269285736cb2eed6bdb433d603a66e835fd768336866",
          "license": "Apache-2.0", "terms": "open"}
CACHE = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu"))
SRC = CACHE / "src/ChartMimic"
DATA = CACHE / "data/chartmimic/dataset"
MEMO = CACHE / "memo/chartmimic"
VERSION = "1"  # 改了判分办法就升，作废旧的记忆
PYTHON = sys.executable
TIMEOUT = 120
COLOR_PASS = 0.9
# 来源 environment.yaml 里画图要用的包，照它的版本钉；agent 照这份装环境。
REQUIREMENTS = """matplotlib==3.8.4
numpy==1.26.1
scipy==1.12.0
pandas==1.4.2
seaborn==0.13.2
squarify==0.4.3
networkx==3.2.1
matplotlib-venn==0.11.10
"""
KEPT = ("reference.png", "requirements.txt")


def _evaluators():
    """来源的评测器类：只用它们的插桩前缀、后缀与 `_calculate_metrics`，不用它们的执行（它们用 os.system 调 PATH 上的 python）。"""
    os.environ.setdefault("PROJECT_PATH", str(SRC))
    if str(SRC) not in sys.path:
        sys.path.insert(0, str(SRC))
    if str(SRC / "chart2code") not in sys.path:
        sys.path.insert(0, str(SRC / "chart2code"))
    from chart2code.utils.evaluator.text_evaluator import TextEvaluator
    from chart2code.utils.evaluator.layout_evaluator import LayoutEvaluator
    from chart2code.utils.evaluator.chart_type_evaluator import ChartTypeEvaluator
    from chart2code.utils.evaluator import color_utils
    return TextEvaluator, LayoutEvaluator, ChartTypeEvaluator, color_utils


PROBE = '''
import json as _otu_json
import numpy as _otu_np
import matplotlib.pyplot as _otu_plt
from matplotlib.container import BarContainer as _OtuBar, ErrorbarContainer as _OtuErr
from matplotlib.collections import PathCollection as _OtuPoints, QuadMesh as _OtuMesh
from matplotlib.patches import Wedge as _OtuWedge


def _otu_vectors(fig):
    out = []

    def add(values):
        try:
            a = _otu_np.ma.filled(_otu_np.ma.asarray(values, dtype=float), _otu_np.nan).ravel()
        except Exception:
            return
        if a.size:
            out.append(["nan" if not _otu_np.isfinite(v) else float(f"{v:.6g}") for v in a])

    for ax in fig.axes:
        caps = set()
        for c in ax.containers:
            if isinstance(c, _OtuErr):
                caps.update(id(line) for line in c.lines[1])
            if isinstance(c, _OtuBar) and getattr(c, "datavalues", None) is not None:
                add(c.datavalues)
        for line in ax.lines:
            if id(line) in caps:
                continue
            add(line.get_data_3d()[2] if hasattr(line, "get_data_3d") else line.get_ydata(orig=False))
        for col in ax.collections:
            if isinstance(col, _OtuPoints):
                if getattr(col, "_offsets3d", None) is not None:
                    add(col._offsets3d[2])
                else:
                    add(_otu_np.asarray(col.get_offsets())[:, 1:2])
            elif isinstance(col, _OtuMesh):
                add(col.get_array())
        for im in ax.images:
            add(im.get_array())
        spans = [p.theta2 - p.theta1 for p in ax.patches if isinstance(p, _OtuWedge)]
        if spans:
            add(spans)
    return out


with open(__OTU_OUT__, "w") as _otu_f:
    _otu_json.dump({"axes": len(_otu_plt.gcf().axes), "vectors": _otu_vectors(_otu_plt.gcf())}, _otu_f)
'''


def normalize(code, pdf):
    """来源 code_checker 的规整：去掉 savefig 与 show 起的全部，末尾补存 pdf。"""
    code = re.sub(r"plt\.savefig\(.*\n*", "", code, flags=re.S)
    code = re.sub(r"plt.show\(.*\n*", "", code, flags=re.S)
    return code.strip() + '\nplt.savefig("{}", bbox_inches="tight")'.format(pdf)


def _execute(source, cwd, log):
    path = cwd / "otu_run.py"
    path.write_text(source, encoding="utf-8")
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
    env.update({"PYTHONHASHSEED": "0", "MPLBACKEND": "Agg", "PROJECT_PATH": str(SRC)})
    try:
        done = subprocess.run([PYTHON, str(path)], cwd=cwd, env=env, capture_output=True, text=True, timeout=TIMEOUT)
        ok = done.returncode == 0
        tail = done.stderr[-400:]
    except subprocess.TimeoutExpired:
        ok, tail = False, "timeout"
    if not log.exists():
        return ok, None, tail
    text = log.read_text(encoding="utf-8")
    log.unlink()
    return ok, text, tail


def trace(code):
    """执行一次代码的五种记录：{"renders", "axes", "vectors", "texts", "layouts", "types", "colors"}。同一份代码只跑一次。"""
    key = hashlib.sha256(f"{VERSION}\0{code}".encode()).hexdigest()
    memo = MEMO / f"{key}.json"
    if memo.exists():
        return json.loads(memo.read_text(encoding="utf-8"))
    TextEvaluator, LayoutEvaluator, ChartTypeEvaluator, _ = _evaluators()
    work = pathlib.Path(tempfile.mkdtemp(prefix="otu-cm-"))
    try:
        pdf = str(work / "out.pdf")
        base = normalize(code, pdf)
        result = {"renders": False, "axes": 0, "vectors": [], "texts": [], "layouts": [], "types": {}, "colors": [], "log": {}}
        probe = work / "probe.json"
        ok, text, tail = _execute(base + "\n" + PROBE.replace("__OTU_OUT__", repr(str(probe))), work, probe)
        result["log"]["plain"] = tail
        if ok and text:
            data = json.loads(text)
            result.update(renders=data["axes"] > 0, axes=data["axes"], vectors=data["vectors"])
        # 文字：来源 code4evaluation 用 TextEvaluator(use_position=False, use_axs=False)，savefig 前去掉刻度。
        text_eval = TextEvaluator(use_position=False, use_axs=False)
        out = work / "texts.txt"
        source = text_eval._get_prefix() + base + text_eval._get_suffix(str(out))
        at = source.find("plt.savefig")
        source = source[:at] + text_eval._get_ax_ticks_deletion_code() + source[at:]
        ok, text, tail = _execute(source, work, out)
        result["log"]["texts"] = tail
        result["texts"] = [list(t) for t in eval(text)] if text else []
        layout_eval = LayoutEvaluator()
        out = work / "layouts.txt"
        ok, text, tail = _execute(layout_eval._get_prefix() + base + layout_eval._get_suffix(str(out)), work, out)
        result["log"]["layouts"] = tail
        result["layouts"] = eval(text) if text else []
        type_eval = ChartTypeEvaluator()
        out = work / "types.txt"
        ok, text, tail = _execute(type_eval._get_prefix() + base + "\n" + type_eval._get_suffix(str(out)), work, out)
        result["log"]["types"] = tail
        result["types"] = eval(text) if text else {}
        out = work / "colors.txt"
        prefix = (SRC / "chart2code/utils/evaluator/color_evaluator_prefix.py").read_text(encoding="utf-8")
        suffix = (f"\ndrawed_colors = list(set(drawed_colors))\ndrawed_colors = update_drawed_colors(drawed_objects)\n"
                  f"if len(drawed_colors) > 10:\n    drawed_colors = filter_color(drawed_colors)\n"
                  f"with open({str(out)!r}, 'w') as f:\n    f.write(str(drawed_colors))\n")
        ok, text, tail = _execute(prefix + base + suffix, work, out)
        result["log"]["colors"] = tail
        result["colors"] = eval(text) if text else []
    finally:
        shutil.rmtree(work, ignore_errors=True)
    MEMO.mkdir(parents=True, exist_ok=True)
    memo.write_text(json.dumps(result), encoding="utf-8")
    return result


def _f1(evaluator, gen, gold):
    evaluator.golden_code_file = "chartmimic"  # 只有颜色的特例读它，这里用不到
    evaluator._calculate_metrics(gen, gold)
    return evaluator.metrics["f1"]


def color_f1(gen, gold):
    """来源 ColorEvaluator._calculate_metrics 的等价算法：每个图型组里取一一配对使相似度之和最大。
    来源对较长一边的全部排列穷举，与指派问题的最优解相同；这里用匈牙利算法（scipy）解，结果一样，快得多。"""
    from scipy.optimize import linear_sum_assignment
    _, _, _, color_utils = _evaluators()
    a, b = color_utils.group_color(list(gen)), color_utils.group_color(list(gold))
    total = 0.0
    for key in set(a) | set(b):
        x, y = a.get(key, []), b.get(key, [])
        if not x or not y:
            continue
        shorter, longer = (x, y) if len(x) <= len(y) else (y, x)
        matrix = [[color_utils.calculate_similarity_single(c1, c2) for c2 in longer] for c1 in shorter]
        rows, cols = linear_sum_assignment(matrix, maximize=True)
        total += sum(matrix[r][c] for r, c in zip(rows, cols))
    precision = total / len(gen) if gen else 0
    recall = total / len(gold) if gold else 0
    return 0 if precision + recall == 0 else 2 * precision * recall / (precision + recall)


def scores(now, gold):
    TextEvaluator, LayoutEvaluator, ChartTypeEvaluator, _ = _evaluators()
    have = {}
    for vector in now["vectors"]:
        have[json.dumps(vector)] = have.get(json.dumps(vector), 0) + 1
    data_ok = True
    for vector in gold["vectors"]:
        k = json.dumps(vector)
        if have.get(k, 0) <= 0:
            data_ok = False
            break
        have[k] -= 1
    return {
        "renders": now["renders"],
        "layout": _f1(LayoutEvaluator(), list(map(tuple, map(lambda d: tuple(sorted(d.items())), now["layouts"]))),
                      list(map(tuple, map(lambda d: tuple(sorted(d.items())), gold["layouts"])))) if now["layouts"] else 0,
        "chart-type": _f1(ChartTypeEvaluator(), dict(now["types"]), dict(gold["types"])),
        "text": _f1(TextEvaluator(use_position=False, use_axs=False), [tuple(t) for t in now["texts"]], [tuple(t) for t in gold["texts"]]),
        "color": color_f1(now["colors"], gold["colors"]),
        "data": data_ok and now["renders"],
    }


def passed(name, value):
    if name in ("renders", "data"):
        return bool(value)
    if name == "color":
        return value >= COLOR_PASS
    return value >= 1.0 - 1e-9


def _params(sample):
    return sample["world"]["params"]


def gold_code(sample):
    return (DATA / "customized_600" / f"{_params(sample)['idx']}.py").read_text(encoding="utf-8")


def applicable(gold):
    """金标准自己挣得到的必经点：记录为空的那几维来源的 F1 也是 0，不出。"""
    names = ["renders"]
    if gold["layouts"]:
        names.append("layout")
    if gold["types"]:
        names.append("chart-type")
    if gold["texts"]:
        names.append("text")
    if gold["colors"]:
        names.append("color")
    if gold["vectors"]:
        names.append("data")
    return names


def _digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None


def build(sample, state, workspace):
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(DATA / "direct_600" / f"{_params(sample)['idx']}.png", workspace / "reference.png")
    (workspace / "requirements.txt").write_text(REQUIREMENTS, encoding="utf-8")
    gold = trace(gold_code(sample))
    if not gold["renders"]:
        raise RuntimeError(f"gold code does not render: {gold['log']}")
    (state / "gold.json").write_text(json.dumps(gold), encoding="utf-8")
    (state / "kept.json").write_text(json.dumps({rel: _digest(workspace / rel) for rel in KEPT}), encoding="utf-8")


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def checks(sample, state, workspace, initial_state):
    gold = json.loads((initial_state / "gold.json").read_text(encoding="utf-8"))
    script = workspace / "chart.py"
    names = applicable(gold)
    if script.exists():
        now = trace(script.read_text(encoding="utf-8", errors="replace"))
        got = scores(now, gold)
    else:
        got = {name: 0 for name in names}
    earnable = [{"id": name, "cost": 1, "ok": passed(name, got[name]), "value": got[name]} for name in names]
    kept = json.loads((initial_state / "kept.json").read_text(encoding="utf-8"))
    changed = [rel for rel, digest in kept.items() if _digest(workspace / rel) != digest]
    return {"earnable": earnable, "breakable": [{"id": "inputs-unchanged", "ok": not changed, "detail": changed}]}


def replay(sample, state, workspace, k):
    """金标准代码整份写成 chart.py（一步）。"""
    for step in sample["oracle"]["steps"][:k]:
        for rel, text in step["files"].items():
            (workspace / rel).write_text(text, encoding="utf-8")
