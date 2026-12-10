"""SpreadsheetBench Verified（400 道，专家复核过的子集）：转成本课题的样本，只做格式转换。

交代原文照搬。来源的提示词还给模型四样东西：表格路径、题型、answer_position 与输出路径；我们让 agent
就地改工作目录里的表格，所以把表格名、题型与判分器实际比的答案区域照来源提示词的说法接在原文后面，
接上的那段另存在 request.frame。金标准是来源的答案表格：一段答案区域一步，照它的值填。

转换时先用来源判分器拿金标准比金标准、比起点表格，把来源自身判不了的题去掉并记原因。
"""

import contextlib
import importlib.util
import io
import json
import pathlib
import re

SOURCE_COMMIT = "49b73a94775fb489063f60ca1865e3a650079a79"
HF_REVISION = "ab0b742b0fc95b946f212d80ac7771b5531272e4"
CACHE = pathlib.Path.home() / ".cache/otu"
DATA = CACHE / "data/spreadsheetbench/verified400/spreadsheetbench_verified_400"
TYPE = {
    "Cell-Level Manipulation": "This is a cell-level manipulation: the answer position is the cell position to fill.",
    "Sheet-Level Manipulation": "This is a sheet-level manipulation: the answer position is the maximum range of cells "
                                "you need to modify.",
}


def _evaluation():
    spec = importlib.util.spec_from_file_location("spreadsheetbench_evaluation",
                                                  CACHE / "src/SpreadsheetBench/evaluation/evaluation.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _ranges(answer_position, golden):
    """照来源 compare_workbooks 的切法，交回它实际比的 (表名, 区域)。"""
    out = []
    for sheet_cell_range in answer_position.split(","):
        if "!" in sheet_cell_range:
            sheet_name, cell_range = sheet_cell_range.split("!")
        else:
            sheet_name, cell_range = golden.sheetnames[0], sheet_cell_range
        out.append((sheet_name.lstrip("'").rstrip("'"), cell_range.lstrip("'").rstrip("'")))
    return out


def _sheet_ref(sheet):
    return sheet if re.fullmatch(r"[A-Za-z0-9_]+", sheet) else "'" + sheet.replace("'", "''") + "'"


def _defect(ev, golden, golden_formulas, ranges, answer_sheet):
    """来源自身判不了的题：判分器拿金标准比金标准不过、金标准答案格是没有缓存值的公式、判分器比的不是题目的答案表。"""
    if answer_sheet:
        named = {s.strip() for s in answer_sheet.split(",")}
        if any(sheet not in named for sheet, _ in ranges):
            return "checker-sheet-not-answer-sheet"
    for sheet, cell_range in ranges:
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                ok, _ = ev.cell_level_compare(golden, golden, sheet, cell_range)
        except Exception:
            ok = False
        if not ok:
            return "source-checker-fails-on-gold"
        for name in ev.generate_cell_names(cell_range):
            formula = golden_formulas[sheet][name].value
            if isinstance(formula, str) and formula.startswith("=") and golden[sheet][name].value is None:
                return "golden-answer-formula-without-cached-value"
    return None


def candidates():
    import openpyxl
    ev = _evaluation()
    out, dropped = [], {}
    for item in json.loads((DATA / "dataset.json").read_text(encoding="utf-8")):
        folder = DATA / "spreadsheet" / str(item["id"])
        files = sorted(p.name for p in folder.iterdir() if p.suffix == ".xlsx")
        golden_name = next(f for f in files if "golden" in f)
        init_name = next(f for f in files if f != golden_name)
        golden = openpyxl.load_workbook(folder / golden_name, data_only=True)
        golden_formulas = openpyxl.load_workbook(folder / golden_name)
        ranges = _ranges(item["answer_position"], golden)
        reason = _defect(ev, golden, golden_formulas, ranges, item.get("answer_sheet"))
        if reason:
            dropped[reason] = dropped.get(reason, 0) + 1
            continue
        file = init_name if init_name != "initial.xlsx" else f"1_{item['id']}_init.xlsx"
        position = ", ".join(f"{_sheet_ref(sheet)}!{cell_range}" for sheet, cell_range in ranges)
        frame = (f"The spreadsheet is {file} in this folder; save your changes to that file. "
                 f"Answer position: {position}. {TYPE[item['instruction_type']]} "
                 f"You only need to modify or fill in values within the cell range specified by the answer position.")
        out.append({
            "id": f"spreadsheetbench/{item['id']}",
            "group": f"spreadsheetbench/{item['id']}",
            "domain": "office",
            "subdomain": "spreadsheets",
            "language": "en",
            "source": {"name": "spreadsheetbench", "dataset": "RUCKBReasoning/SpreadsheetBench (Verified 400)",
                       "version": f"git {SOURCE_COMMIT}; hf {HF_REVISION}", "license": "CC-BY-SA-4.0",
                       "terms": "open", "real_people": False, "row": str(item["id"])},
            "world": {"name": "spreadsheetbench", "params": {
                "id": item["id"], "file": file, "init": init_name, "golden": golden_name,
                "instruction_type": item["instruction_type"], "answer_position": item["answer_position"],
                "ranges": [list(r) for r in ranges]}},
            "request": {"text": item["instruction"] + "\n\n" + frame, "provenance": "source+frame",
                        "frame": frame},
            "user_scenario": None,
            "oracle": {"kind": "solution", "steps": [{"fill": [sheet, cell_range], "from": golden_name}
                                                     for sheet, cell_range in ranges]},
            "construction": None,
        })
    return out, dropped
