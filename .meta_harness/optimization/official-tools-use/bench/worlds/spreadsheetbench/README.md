# SpreadsheetBench 世界：搭建指南

表格题，取 [RUCKBReasoning/SpreadsheetBench](https://github.com/RUCKBReasoning/SpreadsheetBench) 的 Verified 400（专家复核过的子集，CC BY-SA 4.0）。GitHub 钉在提交 `49b73a94775fb489063f60ca1865e3a650079a79`；同一个压缩包在 Hugging Face `KAKA22/SpreadsheetBench` 的修订 `ab0b742b0fc95b946f212d80ac7771b5531272e4` 里，LFS 的 sha256 与 GitHub 那份相同。判分照来源 `evaluation/evaluation.py`，公式重算照来源 `evaluation/open_spreadsheet.py` 的 LibreOffice 办法。

## 装

```sh
mkdir -p ~/.cache/otu/src && cd ~/.cache/otu/src
git clone https://github.com/RUCKBReasoning/SpreadsheetBench.git
git -C SpreadsheetBench checkout 49b73a94775fb489063f60ca1865e3a650079a79
mkdir -p ~/.cache/otu/data/spreadsheetbench/verified400
tar -xzf ~/.cache/otu/src/SpreadsheetBench/data/spreadsheetbench_verified_400.tar.gz -C ~/.cache/otu/data/spreadsheetbench/verified400
HOMEBREW_NO_AUTO_UPDATE=1 brew install --cask libreoffice
cd ~/.cache/otu
uv venv --python 3.12 venvs/spreadsheetbench
VIRTUAL_ENV=~/.cache/otu/venvs/spreadsheetbench uv pip install "openpyxl==3.1.3" "tqdm==4.66.3" "numpy==1.26.4" "mcp==2.3.0" "uvicorn==0.56.0"
```

openpyxl 与 tqdm 的版本照来源 `requirements.txt`；它钉的 numpy 1.22.2 在 Python 3.12 上装不上，判分模块只 import 它不用它，换成 1.26.4。LibreOffice 装的是 cask 当时的版本，世界里写死路径 `/Applications/LibreOffice.app/Contents/MacOS/soffice`，配置目录用 `~/.cache/otu/libreoffice-profile`，调用加文件锁。

## 自检

```sh
shasum -a 256 ~/.cache/otu/src/SpreadsheetBench/data/spreadsheetbench_verified_400.tar.gz
# 10ef893dd29cb13ab97143ea787e68cdc9574a13873ab9a54e50b31dc03fc949
shasum -a 256 ~/.cache/otu/data/spreadsheetbench/verified400/spreadsheetbench_verified_400/dataset.json
# bcecaa89a005bd4e3bbe98da150a86e8062c27f262e575d5e47bd9861b3525e7
cd ~/.cache/otu/data/spreadsheetbench/verified400/spreadsheetbench_verified_400 && find spreadsheet -type f -name "*.xlsx" | sort | xargs shasum -a 256 | shasum -a 256
# d058484a2c2b9cf1f6baac9555ae1d81b85b87028f91c2abec11b8548696b150  -（800 个文件）
/Applications/LibreOffice.app/Contents/MacOS/soffice --version
# LibreOffice 26.8.3.1 082986e0cae7a351ff1aec9515dba3c453aec5c0
```

## 这个世界给什么

- 业务系统：没有。`endpoints()` 交回空。
- 工作目录：题里的起点表格，用来源的文件名（5 个叫 `initial.xlsx` 的改成 `1_<编号>_init.xlsx`），agent 就地改它。
- 交代：来源的 instruction 原文，后面接一段从来源提示词字段来的说明：表格名、题型、判分器实际比的答案区域，以及来源提示词里「只需改答案区域内的值」那句。接上的那段另存在 `request.frame`。
- 状态：`start.json`（起点表格的哈希与要保住的格子）与 `recalculated-start.xlsx`（起点表格经 LibreOffice 算过的一份）。
- 判据：每段答案区域一个必经点，代价 1。判法是来源的 `cell_level_compare`：表格先经 LibreOffice 另存一遍算出公式值，再逐格比金标准文件的缓存值（数值保留两位小数）。答案区域照来源的切法：逗号分段，有「!」取表名，没有就取金标准的第一张表。只能破坏的检查一条 `input-data-kept`：答案区域以外起点有内容的格子，常量要保住值，公式要保住公式；等于起点或金标准的内容都算保住，常量换成算出同样值的公式也算，往空格子里加东西不算破坏。
- 回放：一段答案区域一步，照金标准缓存值填（只填值），金标准把答案区域里的合并格拆开了就照它拆。
- `checks()` 的耗时（本机量，随机 20 道已过自检的题）：表格没动过时不调 LibreOffice，中位 0.05 秒、最长 1.0 秒；动过之后调一次 LibreOffice，中位 1.38 秒、最长 2.19 秒。

## 已知的限制

- 回放只填值，验不到公式：LibreOffice 不认的 Excel 函数，agent 写对了公式也可能算不出金标准的值。
- 来源管线本身带的两种失败照实留着：LibreOffice 把名为 `sheet1` 的表另存成 `sheet1_2`（22-47，起点就判不过）；LibreOffice 按 15 位有效数字写数，金标准的 `5279.174999999999` 写回来成了 `5279.175`，保留两位后不等（341-40）。
- 起点表格里的易变函数（`TODAY()` 之类）只在比值时受影响；保住检查比的是公式文本，不受影响。
