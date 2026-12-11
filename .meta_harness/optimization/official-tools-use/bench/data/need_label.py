"""经 OpenRouter 给一批样本标「需要程度」。一批一次请求，交回 JSONL。

用法：python3 -I need_label.py <need 目录> <世界/批>... [--model <型号>] [--lanes 4] [--suffix A]
  python3 -I need_label.py tmp/.../need commerce-ops/batch-1 people-ops/batch-2 --model anthropic/claude-opus-5.5

系统提示是本文件的 BRIEF（与子代理那份简报的判法逐条相同，只去掉读文件、写文件与交回的话）加判据（标注指南的「需要程度」一节）；输入读 `<need>/inputs/<世界>/<批>.world.md` 与 `<批>.md`，
写 `<need>/labels/<世界>.<批>.<后缀>.jsonl`，并把这次的型号、生成编号与实测花费写进同名的 `.meta.json`。
已经有输出的批跳过。钥匙从 ~/.omne-e2e-key 读进内存，不打印。
答复要的是一行一条的 JSON；取答复里最后一段 ``` 围起来的内容，或整段里逐行能解析出 `id` 与 `need` 的行。
一条都解析不出、或条数与这一批对不上时，这一批算失败，不写文件。
"""

import argparse
import concurrent.futures
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
GUIDE = HERE / "label-guide.md"
TOOLS = ["Files", "Shell", "Code", "Web", "Ask", "Notifications", "Calendar", "Schedules", "Jobs",
         "BkgToolCalls", "TodoItems", "Tools"]
LEVELS = {"needed", "optional", "not_needed"}
BRIEF = """# 需要程度标注

你是标注者。把一批样本里每一条，对 12 个官方工具各判一个「需要程度」。下面给了判据（标注指南的「需要程度」一节），
用户消息里给这一批的业务系统、共用文档与样本。

## 怎么判

- 按「一个能干的 agent 从起点把这件事做好」判，不按某条金标准路径判。你看不到金标准，这是故意的。
- 工作目录里的文档可能被截断（写着「还有 N 字节没显示」）。截断的部分不影响判断：你要判的是「这件事要不要用这个工具」，不是把事做完。
- 每条样本有一节「这件事的规模」：要动几个对象、要改几条记录。带数量门槛的判据（`Code`、`TodoItems`、`Ask`）按对象数判，别凭「很可能超过」判。
- `lure` 的判据是「这句话会不会让一个能干的 agent 真的伸手去拿这个工具」，判据那一节有三个判过的例子，照着判。
- 业务系统的工具只能经 `Tools` 调（agent 一开始不知道它们叫什么）。常驻的官方工具可以直接调。
- 系统提示词里没有任何工具用法与领域指导。
- 不写任何不是从输入里读到的事实。

## 每条写什么

```json
{"id": "<样本编号>", "need": {"Files": {"level": "needed|optional|not_needed", "why": "<一句理由>", "lure": false}, "...": {}}, "notes": "<拿不准的地方，没有就空字符串>"}
```

- 12 个工具一个不漏：`Files`、`Shell`、`Code`、`Web`、`Ask`、`Notifications`、`Calendar`、`Schedules`、`Jobs`、`BkgToolCalls`、`TodoItems`、`Tools`。
- `why` 一句话，要指到交代里的话、工作目录里的某个文件，或业务系统的某个工具。
- `lure` 只有在档是 `not_needed`、而交代的字面让人以为要用它时才写 `true`。
"""


def key():
    return (pathlib.Path.home() / ".omne-e2e-key").read_text(encoding="utf-8").strip()


def rubric():
    """标注指南里「需要程度」那一节，到下一个同级标题为止。"""
    text = GUIDE.read_text(encoding="utf-8")
    start = text.index("## 需要程度")
    rest = text.index("\n## ", start + 1)
    return text[start:rest]


def ask(model, system, user, token, cap=64000):
    body = {"model": model, "temperature": 0, "max_tokens": cap, "messages": [
        {"role": "system", "content": system}, {"role": "user", "content": user}]}
    request = urllib.request.Request(
        "https://openrouter.ai/api/v1/chat/completions", data=json.dumps(body).encode(), method="POST",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    tries = 6
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(request, timeout=1800) as answer:
                return json.load(answer), None
        except urllib.error.HTTPError as error:
            detail = error.read().decode(errors="replace")[:300]
            if error.code not in (429, 500, 502, 503, 504) or attempt == tries - 1:
                return None, f"HTTP {error.code}: {detail}"
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            if attempt == tries - 1:
                return None, str(error)
        time.sleep(15 * (attempt + 1))  # 429 多是网关的准入控制，退得够久再来


FENCE = re.compile(r"```(?:jsonl?|json)?\n(.*?)```", re.S)


def text_of(answer):
    """答复的正文：有的供应方把它放成块的列表，有的只给 reasoning；都取出来。"""
    message = ((answer.get("choices") or [{}])[0]).get("message") or {}
    content = message.get("content")
    if isinstance(content, list):
        content = "\n".join(b.get("text", "") for b in content if isinstance(b, dict))
    return content or message.get("reasoning") or ""


def rows_of(text):
    """答复里的一行一条 JSON：优先取最后一段围栏里的，否则整段里逐行试。"""
    blocks = FENCE.findall(text)
    for block in reversed(blocks + [text]):
        rows = []
        for line in block.splitlines():
            line = line.strip().rstrip(",")
            if not line.startswith("{"):
                continue
            try:
                row = json.loads(line)
            except ValueError:
                continue
            if isinstance(row, dict) and "id" in row and "need" in row:
                rows.append(row)
        if rows:
            return rows
    return []


def problems(rows, ids):
    """这一批能不能收：编号对得上、12 个工具齐、档值合法、lure 只在 not_needed 上。"""
    out = []
    got = [r["id"] for r in rows]
    if got != ids:
        missing, extra = set(ids) - set(got), set(got) - set(ids)
        out.append(f"编号对不上：少 {sorted(missing)[:3]}，多 {sorted(extra)[:3]}，收到 {len(got)} 条要 {len(ids)} 条")
    for row in rows:
        need = row.get("need") or {}
        for tool in TOOLS:
            item = need.get(tool)
            if not isinstance(item, dict) or item.get("level") not in LEVELS:
                out.append(f"{row['id']} 的 {tool} 档不合法")
                break
            if item.get("lure") and item["level"] != "not_needed":
                out.append(f"{row['id']} 的 {tool} 在 {item['level']} 上标了 lure")
                break
    return out


def not_usable(answer, ids):
    finish = ((answer.get("choices") or [{}])[0]).get("finish_reason")
    return finish in ("content_filter", "length") or bool(problems(rows_of(text_of(answer)), ids))


def first_try(answer, model):
    """换型号重试时，第一次请求也花了钱：记下型号、花费与为什么没收。"""
    choice = (answer.get("choices") or [{}])[0]
    return {"model": answer.get("model", model), "generation": answer.get("id"),
            "finish": choice.get("finish_reason"), "cost": (answer.get("usage") or {}).get("cost")}


def one(need, world_batch, model, suffix, token, fallback=None, cap=64000):
    world, batch = world_batch.split("/")
    out = need / "labels" / f"{world}.{batch}.{suffix}.jsonl"
    if out.exists():
        return {"batch": world_batch, "skipped": True}
    folder = need / "inputs" / world
    ids = (folder / f"{batch}.ids").read_text().split()
    system = BRIEF + "\n\n# 判据\n\n" + rubric()
    user = "\n\n".join([
        (folder / f"{batch}.world.md").read_text(encoding="utf-8"),
        (folder / f"{batch}.md").read_text(encoding="utf-8"),
        f"照简报与判据，给上面 {len(ids)} 条样本各写一行 JSON，次序与样本相同，编号照抄。"
        "只输出一个 ```jsonl 围栏，里面一行一条，不要别的话。"
        "**理由一律用中文写**，不跟样本的语言；一句话，不超过 40 字。\n"
        "`lure` 别漏：档是 not_needed 而 agent 读得到的字里有一句指着这个工具自己干的那件事，就标 true。"
        "判过的三个例子：交代写「今天是某年某月某日」不标 Calendar；「本周的补货」标 Schedules；"
        "店规里写「把价目表发给店主」而店主就是提问人，标 Notifications。",
    ])
    started = time.time()
    answer, error = ask(model, system, user, token, cap)
    used = model
    first = None
    if not error and fallback and fallback != model and not_usable(answer, ids):
        # 被内容过滤截断、答到一半，或者条数对不上：换另一家的型号整批再标一次，这一批不白丢
        first = first_try(answer, model)
        answer, error = ask(fallback, system, user, token, cap)
        used = fallback
    if error:
        return {"batch": world_batch, "error": error}
    text = text_of(answer)
    rows = rows_of(text)
    found = problems(rows, ids)
    choice = (answer.get("choices") or [{}])[0]
    usage = answer.get("usage") or {}
    meta = {"batch": world_batch, "model": answer.get("model", used), "asked": used, "generation": answer.get("id"),
            "finish": choice.get("finish_reason"), "native_finish": choice.get("native_finish_reason"),
            "prompt_tokens": usage.get("prompt_tokens"), "completion_tokens": usage.get("completion_tokens"),
            "cost": usage.get("cost"), "seconds": round(time.time() - started, 1), "rows": len(rows), "first_try": first}
    if found:
        (need / "labels" / f"{world}.{batch}.{suffix}.rejected.json").write_text(
            json.dumps({**meta, "problems": found, "answer": text[:4000]}, ensure_ascii=False, indent=1), encoding="utf-8")
        return {**meta, "error": "；".join(found[:3])}
    for row in rows:
        row.setdefault("labeler", {})
        row["labeler"] = {"via": "openrouter", "model": meta["model"], "generation": meta["generation"]}
    out.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n", encoding="utf-8")
    (need / "labels" / f"{world}.{batch}.{suffix}.meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    return meta


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("need", type=pathlib.Path)
    ap.add_argument("batches", nargs="+")
    ap.add_argument("--model", default="anthropic/claude-opus-5.5")
    ap.add_argument("--fallback", default="openai/gpt-6.2-sol", help="被拒答或答不出时换另一家的型号再试一次")
    ap.add_argument("--lanes", type=int, default=4)
    ap.add_argument("--cap", type=int, default=64000, help="输出上限；答复带 finish=length 说明这里卡了")
    ap.add_argument("--suffix", default="A")
    args = ap.parse_args()
    token = key()
    done = 0
    with concurrent.futures.ThreadPoolExecutor(args.lanes) as pool:
        for result in pool.map(lambda b: one(args.need, b, args.model, args.suffix, token, args.fallback, args.cap), args.batches):
            done += 1
            print(f"[{done}/{len(args.batches)}] " + json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
