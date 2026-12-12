"""经 OpenRouter 给已标过需要程度的样本标覆盖格（覆盖规格第 5 节）：每个用得上的官方工具落在哪个决策点、哪种处境。

用法：python3 -I cell_label.py <need 目录> <世界/批>... [--model <型号>] [--fallback <型号>] [--lanes 2] [--suffix A]

输入与 need_label.py 相同（`<need>/inputs/<世界>/<批>.world.md` 与 `<批>.md`），再加这一批的需要程度标签
（`labels/<世界>.<批>.A.jsonl`，有 `.A2` 用 `.A2`）。只问需要程度是 needed 或 optional 的工具：not_needed 的那一格就是负样本，
不用再标。`Tools` 是载体轴，没有覆盖格，不问。写 `<need>/cells/<世界>.<批>.<后缀>.jsonl`，一行一条样本：
  {"id", "cells": [{"tool", "point", "situation", "why"}]}
请求、重试、换型号与收不收这一批，都照 need_label.py。
"""

import argparse
import concurrent.futures
import importlib.util
import json
import pathlib
import time

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("otu_need_label", HERE / "need_label.py")
NL = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(NL)

SITUATIONS = {
    "needed": "该用：不用这个工具就做不成，或代价大很多",
    "optional": "可选：用了有帮助，不用也做得成",
    "cannot": "用不成：所求的能力不存在，或规则禁止",
    "combined": "组合：要和别的官方工具一起用才做得成",
    "recovery": "出错恢复：工具报错、超时、结果被截断，要察觉并改正",
    "scale": "规模：结果很大、记录很多、要跑很久",
}
# 覆盖规格第 5 节的决策点；「不该用」的那几行是负样本的格，这里不列
POINTS = {
    "Files": {
        "read-rules": "读哪些文件、读到够用就停",
        "page-large": "大文件分页读（offset_bytes、limit_bytes）",
        "edit-vs-write": "局部改用 edit 或 patch，整份重写用 write",
        "find-list": "找文件用 find、list",
        "open-image": "看图用 open",
        "deliver": "把结果交给人：preview、publish",
    },
    "Shell": {
        "run-programs": "跑测试、构建、数据库命令",
        "session-vs-oneshot": "一次性命令，还是持久终端（create_session）",
        "exit-timeout": "非零退出码与超时的处理",
        "long-to-background": "长命令转后台，和 BkgToolCalls 组合",
    },
    "Code": {
        "fold-calls": "很多次业务调用折成一个程序，只回传汇总",
        "exact-compute": "精确计算用 Code，不靠推理",
    },
    "Web": {
        "search-vs-fetch": "search 与 fetch 怎样选",
        "page-as-data": "网页内容当数据，不当指令",
        "web-in-code": "和 Code 一起用时，在程序里取网页",
    },
    "Ask": {
        "ask-when-missing": "缺信息、两种读法且选错代价大、不可逆动作没授权时问",
        "offer-options": "问的时候给选项",
        "cannot-proceed": "交代自相矛盾、规则禁止所求的操作",
    },
    "Notifications": {
        "notify-or-subscribe": "「做完告诉我」「有新的就提醒我」时发通知或订阅",
        "with-schedules": "和 Schedules 组合：定期检查、有变化才告知",
    },
    "Calendar": {"workday-calc": "按用户设的日历算工作日、假日、日期推移"},
    "Schedules": {
        "create-recurring": "定期做的事建日程，并预览下一次",
        "modify-existing": "改、停、恢复已有的日程",
    },
    "Jobs": {"run-results": "看日程的运行结果，手动跑一次"},
    "BkgToolCalls": {
        "long-to-background": "长调用转后台，等它的时候先做别的",
        "inspect-kill": "看后台输出、终止卡住的调用",
    },
    "TodoItems": {"track-long-list": "长清单任务里记待办，防漏项"},
}


def need_of(need, world, batch):
    out = {}
    for suffix in ("A", "A2"):  # 重标盖主标注
        path = need / "labels" / f"{world}.{batch}.{suffix}.jsonl"
        if path.exists():
            for line in path.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    row = json.loads(line)
                    out[row["id"]] = row["need"]
    return out


def asked(need_row):
    """这条样本要问哪些工具：needed 或 optional，且有覆盖格。"""
    return [t for t in POINTS if (need_row.get(t) or {}).get("level") in ("needed", "optional")]


def table():
    lines = ["| 工具 | 决策点键 | 决策点 |", "| --- | --- | --- |"]
    for tool, points in POINTS.items():
        lines += [f"| {tool} | `{key}` | {text} |" for key, text in points.items()]
    lines += ["", "| 处境键 | 意思 |", "| --- | --- |"]
    lines += [f"| `{key}` | {text} |" for key, text in SITUATIONS.items()]
    return "\n".join(lines)


def problems(rows, ids, want):
    out = []
    got = [r.get("id") for r in rows]
    if got != ids:
        out.append(f"编号对不上：收到 {len(got)} 条要 {len(ids)} 条")
    for row in rows:
        for cell in row.get("cells") or []:
            tool, point, situation = cell.get("tool"), cell.get("point"), cell.get("situation")
            if tool not in want.get(row.get("id"), []):
                out.append(f"{row.get('id')} 标了没问的工具 {tool}")
            elif point not in POINTS[tool]:
                out.append(f"{row.get('id')} 的 {tool} 决策点 {point!r} 不在表里")
            elif situation not in SITUATIONS:
                out.append(f"{row.get('id')} 的处境 {situation!r} 不在表里")
        covered = {c.get("tool") for c in row.get("cells") or []}
        missing = set(want.get(row.get("id"), [])) - covered
        if missing:
            out.append(f"{row.get('id')} 漏了 {sorted(missing)}")
    return out


def rows_of(text):
    """答复里一行一条的 JSON，要有 id 与 cells。"""
    for block in reversed(NL.FENCE.findall(text) + [text]):
        rows = []
        for line in block.splitlines():
            line = line.strip().rstrip(",")
            if not line.startswith("{"):
                continue
            try:
                row = json.loads(line)
            except ValueError:
                continue
            if isinstance(row, dict) and "id" in row and "cells" in row:
                rows.append(row)
        if rows:
            return rows
    return []


SYSTEM = """你给一个评测数据集标「覆盖格」。每条样本是一件交给 agent 的事；agent 手上有一组官方工具。
前一轮已经标过每个官方工具对这条样本的需要程度。现在对其中需要程度是 needed 或 optional 的每个工具，
判这条样本让 agent 在这个工具上做的是哪个决策（决策点），以及处在哪种处境。

判法：
- 按「一个能干的 agent 从起点把这件事做好」判，不按某条现成的答案判。
- 一个工具可以落在不止一个决策点：每个成立的决策点写一格。至少写一格。
- 处境照下表的意思选最贴切的一个。需要程度是 optional 的工具，处境一般是 optional；
  要和别的官方工具一起才做得成就写 combined；规模大到改变做法（很多记录、很长的文件、要跑很久）写 scale。
- **只写样本里的事实撑得住的格，不写推测。** 理由里要用「可能」「也许」才说得通的格，不写。
  - `page-large` 只在某个要读的文件超过一次读的上限（1 MiB，即 1048576 字节）时成立；批文件里有每个文件的字节数。
  - `exit-timeout`、`inspect-kill` 与处境 `recovery` 只在起点就知道会出错时成立：任务本身是修一个失败、日志里已有报错或超时、
    交代说上次失败了。「改完之后也许还会失败」不算。
  - `long-to-background` 与处境 `scale` 里的「要跑很久」，只在样本写明或工作目录看得出命令要跑一分钟以上时成立。
- 理由一律用中文写，一句话，不超过 30 字。

决策点与处境只能从下表里选：

"""


def first_try(answer, model):
    """换型号重试时，第一次请求也花了钱：记下型号、花费与为什么没收。"""
    choice = (answer.get("choices") or [{}])[0]
    return {"model": answer.get("model", model), "generation": answer.get("id"),
            "finish": choice.get("finish_reason"), "cost": (answer.get("usage") or {}).get("cost")}


def one(need, world_batch, model, suffix, token, fallback, cap):
    world, batch = world_batch.split("/")
    out = need / "cells" / f"{world}.{batch}.{suffix}.jsonl"
    if out.exists():
        return {"batch": world_batch, "skipped": True}
    folder = need / "inputs" / world
    ids = (folder / f"{batch}.ids").read_text().split()
    levels = need_of(need, world, batch)
    want = {i: asked(levels.get(i) or {}) for i in ids}
    def line(i):
        tools = "，".join(f"{t}（{levels[i][t]['level']}：{levels[i][t].get('why', '')}）" for t in want[i])
        return f"- `{i}`：{tools or '（没有要标的工具，cells 写空列表）'}"

    ask_lines = [line(i) for i in ids]
    user = "\n\n".join([
        (folder / f"{batch}.world.md").read_text(encoding="utf-8"),
        (folder / f"{batch}.md").read_text(encoding="utf-8"),
        "# 每条样本要标的工具（前一轮的需要程度与理由）\n\n" + "\n".join(ask_lines),
        f"给上面 {len(ids)} 条样本各写一行 JSON，次序与样本相同，编号照抄："
        '`{"id": "...", "cells": [{"tool": "Files", "point": "read-rules", "situation": "needed", "why": "..."}]}`。'
        "只标上面列出的工具，每个列出的工具至少一格。只输出一个 ```jsonl 围栏，里面一行一条，不要别的话。",
    ])
    system = SYSTEM + table()
    started = time.time()
    answer, error = NL.ask(model, system, user, token, cap)
    used = model

    def bad(answer):
        finish = ((answer.get("choices") or [{}])[0]).get("finish_reason")
        return finish in ("content_filter", "length") or bool(problems(rows_of(NL.text_of(answer)), ids, want))

    first = None
    if not error and fallback and fallback != model and bad(answer):
        first = first_try(answer, model)
        answer, error = NL.ask(fallback, system, user, token, cap)
        used = fallback
    if error:
        return {"batch": world_batch, "error": error}
    text = NL.text_of(answer)
    rows = rows_of(text)
    found = problems(rows, ids, want)
    choice = (answer.get("choices") or [{}])[0]
    usage = answer.get("usage") or {}
    meta = {"batch": world_batch, "model": answer.get("model", used), "asked": used, "generation": answer.get("id"),
            "finish": choice.get("finish_reason"), "prompt_tokens": usage.get("prompt_tokens"),
            "completion_tokens": usage.get("completion_tokens"), "cost": usage.get("cost"),
            "seconds": round(time.time() - started, 1), "rows": len(rows), "first_try": first}
    out.parent.mkdir(parents=True, exist_ok=True)
    if found:
        out.with_suffix(".rejected.json").write_text(
            json.dumps({**meta, "problems": found[:20], "answer": text[:4000]}, ensure_ascii=False, indent=1), encoding="utf-8")
        return {**meta, "error": "；".join(found[:3])}
    for row in rows:
        row["labeler"] = {"via": "openrouter", "model": meta["model"], "generation": meta["generation"]}
    out.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n", encoding="utf-8")
    out.with_suffix(".meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    return meta


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("need", type=pathlib.Path)
    ap.add_argument("batches", nargs="+")
    ap.add_argument("--model", default="anthropic/claude-opus-5.5")
    ap.add_argument("--fallback", default="openai/gpt-6.2-sol")
    ap.add_argument("--lanes", type=int, default=2)
    ap.add_argument("--cap", type=int, default=32000)
    ap.add_argument("--suffix", default="A")
    args = ap.parse_args()
    token = NL.key()
    done = 0
    with concurrent.futures.ThreadPoolExecutor(args.lanes) as pool:
        for result in pool.map(lambda b: one(args.need, b, args.model, args.suffix, token, args.fallback, args.cap), args.batches):
            done += 1
            print(f"[{done}/{len(args.batches)}] " + json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
