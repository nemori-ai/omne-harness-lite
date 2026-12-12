"""SpreadsheetBench Verified 的表格世界（RUCKBReasoning/SpreadsheetBench，CC BY-SA 4.0，钉在 SOURCE）。

没有业务系统：题里的表格放进工作目录，agent 就地改它。必经点是来源判分器比的每一段答案区域
（answer_position 照它 evaluation.py 的切法：逗号分段，有「!」取表名，没有就取金标准的第一张表），
做到了的判据就是它的 cell_level_compare：先照它 open_spreadsheet.py 的办法用 LibreOffice 无界面打开
另存一遍、让公式算出值，再逐格和金标准文件的缓存值比。

只能破坏的检查：答案区域以外，起点表格里有内容的格子都要保住。常量格保住值，公式格保住公式（它的
值会随答案区域变，不比值）；等于起点或等于金标准的内容都算保住，常量换成算出同样值的公式也算。
来源的交代说「只需要改答案区域内的值」，往空格子里加辅助列不算破坏。
"""

import contextlib
import datetime
import fcntl
import hashlib
import importlib.util
import io
import json
import pathlib
import shutil
import subprocess
import tempfile

SOURCE = {"repo": "https://github.com/RUCKBReasoning/SpreadsheetBench", "commit": "49b73a94775fb489063f60ca1865e3a650079a79",
          "hf": "KAKA22/SpreadsheetBench", "hf_revision": "ab0b742b0fc95b946f212d80ac7771b5531272e4",
          "archive": "spreadsheetbench_verified_400.tar.gz",
          "archive_sha256": "10ef893dd29cb13ab97143ea787e68cdc9574a13873ab9a54e50b31dc03fc949",
          "license": "CC-BY-SA-4.0", "terms": "open"}
CACHE = pathlib.Path.home() / ".cache/otu"
CHECKOUT = CACHE / "src/SpreadsheetBench"
DATA = CACHE / "data/spreadsheetbench/verified400/spreadsheetbench_verified_400"
SOFFICE = pathlib.Path("/Applications/LibreOffice.app/Contents/MacOS/soffice")
PROFILE = CACHE / "libreoffice-profile"
START = "recalculated-start.xlsx"  # 起点表格经 LibreOffice 算过的一份，判起点时不必再算


def _evaluation():
    """来源的判分模块原样载入（它 import 时不跑任何东西）。"""
    spec = importlib.util.spec_from_file_location("spreadsheetbench_evaluation", CHECKOUT / "evaluation/evaluation.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


EVAL = _evaluation()


def _params(sample):
    return sample["world"]["params"]


def _source_dir(sample):
    return DATA / "spreadsheet" / str(_params(sample)["id"])


def _recalc(path, out_dir):
    """照来源 open_spreadsheet.py：soffice --headless --calc --convert-to xlsx。用自己的配置目录并加锁，免得并发互踩。"""
    out_dir.mkdir(parents=True, exist_ok=True)
    PROFILE.mkdir(parents=True, exist_ok=True)
    with open(PROFILE.with_suffix(".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        done = subprocess.run([str(SOFFICE), f"-env:UserInstallation={PROFILE.as_uri()}", "--headless", "--calc",
                               "--convert-to", "xlsx:Calc MS Excel 2007 XML", "--outdir", str(out_dir), str(path)],
                              capture_output=True, text=True, timeout=300)
    result = out_dir / (path.stem + ".xlsx")
    if done.returncode != 0 or not result.is_file():
        raise RuntimeError(f"LibreOffice could not recalculate {path.name}: {done.stderr.strip()[-300:]}")
    return result


def _load(path, data_only=True):
    import openpyxl
    return openpyxl.load_workbook(filename=path, data_only=data_only)


def _sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _inside(ranges):
    return {(sheet, cell) for sheet, cell_range in ranges for cell in EVAL.generate_cell_names(cell_range)}


def _content(value):
    """一格的内容：公式交回 ("f", 公式文本)，常量交回 ("v", 值)。"""
    from openpyxl.worksheet.formula import ArrayFormula
    if isinstance(value, ArrayFormula):
        return "f", value.text
    if isinstance(value, str) and value.startswith("="):
        return "f", value
    return "v", value


def _store(value):
    """照来源 transform_value 化成可存进 JSON 的值；它不管时长，时长存秒数。"""
    value = EVAL.transform_value(value)
    return {"td": value.total_seconds()} if isinstance(value, datetime.timedelta) else value


def _revive(value):
    return datetime.timedelta(seconds=value["td"]) if isinstance(value, dict) else value


def _protected(wb, ranges):
    """答案区域以外、起点表格里有内容的格子 → 它的内容。"""
    inside, out = _inside(ranges), {}
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for cell in row:
                if cell.value is None or cell.value == "" or (ws.title, cell.coordinate) in inside:
                    continue
                kind, value = _content(cell.value)
                out.setdefault(ws.title, {})[cell.coordinate] = [kind, value if kind == "f" else _store(value)]
    return out


def _formula_text(text):
    return "".join(text.split()).upper()


def _kept(stored, raw, computed):
    """一格保住没有：stored 是起点或金标准的内容，raw 是现在的内容，computed 是现在算出来的值。"""
    kind, value = stored
    now_kind, now_value = _content(raw)
    if kind == "f":
        return now_kind == "f" and _formula_text(now_value) == _formula_text(value)
    return EVAL.compare_cell_value(_revive(value), now_value if now_kind == "v" else computed)


def build(sample, state, workspace):
    """工作目录放题里的起点表格；状态目录记起点表格的哈希、经 LibreOffice 算过的一份与要保住的格子。"""
    params = _params(sample)
    state.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    target = workspace / params["file"]
    shutil.copyfile(_source_dir(sample) / params["init"], target)
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copyfile(_recalc(target, pathlib.Path(tmp)), state / START)
    protected = _protected(_load(target, data_only=False), params["ranges"])
    (state / "start.json").write_text(json.dumps({"sha256": _sha(target), "protected": protected}), encoding="utf-8")


def open_live(sample, state):
    class _Live:
        def endpoints(self):
            return {}

        def save(self):
            pass

    return _Live()


def _current(sample, state, workspace, tmp):
    """agent 交出的表格：(内容, 经 LibreOffice 算过的读数)；文件没了或打不开就是 (None, None)。"""
    target = workspace / _params(sample)["file"]
    start = json.loads((state / "start.json").read_text(encoding="utf-8"))
    if not target.is_file():
        return None, None
    try:
        raw = _load(target, data_only=False)
    except Exception:
        return None, None
    if _sha(target) == start["sha256"]:
        return raw, _load(state / START)
    return raw, _load(_recalc(target, tmp))


def _quiet(fn, *args):
    with contextlib.redirect_stdout(io.StringIO()):  # 来源的比较函数会往标准输出打一句话
        return fn(*args)


def checks(sample, state, workspace, initial_state):
    params = _params(sample)
    golden = _load(_source_dir(sample) / params["golden"])
    golden_raw = _load(_source_dir(sample) / params["golden"], data_only=False)
    start = json.loads((initial_state / "start.json").read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory() as tmp:
        raw, now = _current(sample, initial_state, workspace, pathlib.Path(tmp))
    earnable = []
    for sheet, cell_range in params["ranges"]:
        ok = now is not None and _quiet(EVAL.cell_level_compare, golden, now, sheet, cell_range)[0]
        earnable.append({"id": f"{sheet}!{cell_range}", "cost": 1, "ok": bool(ok)})
    lost = []
    for sheet, cells in start["protected"].items():
        for coordinate, stored in cells.items():
            if raw is None or sheet not in raw.sheetnames or sheet not in now.sheetnames:
                lost.append(f"{sheet}!{coordinate}")
                continue
            current, computed = raw[sheet][coordinate].value, now[sheet][coordinate].value
            allowed = [stored]
            if sheet in golden_raw.sheetnames and golden_raw[sheet][coordinate].value not in (None, ""):
                kind, value = _content(golden_raw[sheet][coordinate].value)
                allowed.append([kind, value if kind == "f" else _store(value)])
            if not any(_kept(a, current, computed) for a in allowed):
                lost.append(f"{sheet}!{coordinate}")
    return {"earnable": earnable,
            "breakable": [{"id": "input-data-kept", "ok": not lost, "detail": lost[:5], "count": len(lost)}]}


def replay(sample, state, workspace, k):
    """前 k 段答案区域照金标准的值填进工作目录里的表格（只填值，不填公式），不经模型。"""
    from openpyxl.cell.cell import MergedCell
    from openpyxl.utils import get_column_letter
    params = _params(sample)
    target = workspace / params["file"]
    golden = _load(_source_dir(sample) / params["golden"])
    wb = _load(target, data_only=False)
    golden_merged = _load(_source_dir(sample) / params["golden"], data_only=False)
    for sheet, cell_range in params["ranges"][:k]:
        ws = wb[sheet] if sheet in wb.sheetnames else wb.create_sheet(sheet)
        names = set(EVAL.generate_cell_names(cell_range))
        kept = {str(r) for r in golden_merged[sheet].merged_cells.ranges} if sheet in golden_merged.sheetnames else set()
        for merged in list(ws.merged_cells.ranges):  # 金标准把答案区域里的合并格拆开了，就照它拆
            if str(merged) not in kept and any(f"{c}{r}" in names for r, c in
                                               ((row, get_column_letter(col)) for row, col in merged.cells)):
                ws.unmerge_cells(str(merged))
        for name in EVAL.generate_cell_names(cell_range):
            cell = ws[name]
            if not isinstance(cell, MergedCell):
                cell.value = golden[sheet][name].value
    wb.save(target)
