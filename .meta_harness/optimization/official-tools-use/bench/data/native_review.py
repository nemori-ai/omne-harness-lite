"""母语审读（方法论文 4.x「七种语言」、进度页的「母语审读」一项）：经 OpenRouter 请另一家厂商的型号逐段读我们写的非英语文本。

用法：python3 -I native_review.py <标注目录 labeling/> <蒸馏目录>/official-tools-use <输出目录> [--lanes 3] [--languages zh,ja]

审的是**一段段不同的文字**，不是一条条样本：同一份政策文档在几十条样本里一字不差，只审一次。
几种语言的样本里一字不差的文字（上游代码仓原样带来的），与主要是英文的文字（日志、依赖清单、上游文档），都不是我们写的译文，不审。文字有两种：交代（用户的第一句话）
与工作目录里的规则文档（.md、.txt，依赖目录里的不算）。每段文字按内容的哈希去重，按语言分批，每批不超过 `--bytes` 字节。

每段答一行：{"key", "natural": "yes|no", "severity": "none|minor|major", "issues": ["……"]}。
major 指母语者会读错意思、或一眼看出是机器翻的（语法错、术语错、语域不对、夹着别的语言）；minor 指能读懂但不地道。
写 `<输出>/<语言>.jsonl`（每段一行，带它出现在哪些样本里）与 `<输出>/<语言>.meta.json`（型号、花费）。
审读者按语言选，避开写这些文字的那一家（构造世界的多语文本由 Claude 写）。
"""

import argparse
import collections
import concurrent.futures
import glob
import gzip
import hashlib
import importlib.util
import json
import pathlib
import re
import time

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("otu_need_label", HERE / "need_label.py")
NL = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(NL)
_spec2 = importlib.util.spec_from_file_location("otu_need_inputs", HERE / "need_inputs.py")
NI = importlib.util.module_from_spec(_spec2)
_spec2.loader.exec_module(NI)

LANG_NAME = {"zh": "简体中文", "ja": "日语", "ko": "韩语", "fr": "法语", "ru": "俄语", "ar": "阿拉伯语"}
REVIEWER = {"zh": "deepseek/deepseek-v4.1-flash", "ja": "google/gemini-4-neon", "ko": "google/gemini-4-neon",
            "fr": "openai/gpt-6.2-sol", "ru": "openai/gpt-6.2-sol", "ar": "openai/gpt-6.2-sol"}
FALLBACK = "openai/gpt-6.2-sol"
DOC_CHARS = 3000

SYSTEM = """你是{lang}的母语审读者。下面是一个评测数据集里用{lang}写的文字：用户交给助手的一句话，或者工作目录里的规则文档。
这些文字是别人按英文的意思写成{lang}的。请逐段判断：一个{lang}母语者读它，会不会觉得自然、意思清楚。

每段答一行 JSON：{{"key": "<照抄>", "natural": "yes|no", "severity": "none|minor|major", "issues": ["<具体指出哪个词或哪句，怎样改>"]}}
- major：母语者会读错意思，或者一眼看出是机器翻的（语法错、术语用错、语域不对、夹着别的语言的词）。
- minor：读得懂，但不地道。
- none：自然。issues 写空列表。
只判语言，不判内容对不对、规则合不合理。文档可能被截断，截断处不算问题。issues 用中文写，每条不超过 40 字，至多 3 条。
只输出一个 ```jsonl 围栏，一行一段，次序同输入。"""


def texts(labeling, distilled, languages):
    """要审的文字：按（语言, 内容哈希）去重，记下每段出现在哪些样本里。"""
    want = {}
    for path in sorted(glob.glob(str(distilled / "*/*.jsonl.gz"))):
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            for line in handle:
                row = json.loads(line)
                if row["language"] in languages:
                    want[row["id"]] = row["language"]
    newest = {}
    for path in sorted(labeling.glob("*/inputs-*.jsonl")):
        when = path.stat().st_mtime
        for row in NI.read_jsonl(path):
            if row["id"] in want and (row["id"] not in newest or newest[row["id"]][0] < when):
                newest[row["id"]] = (when, row)
    out = collections.OrderedDict()
    for sid, (_, row) in sorted(newest.items()):
        lang = want[sid]
        pieces = []
        request = ((row.get("task") or {}).get("request") or {}).get("text")
        if request:
            pieces.append(("request", request))
        for name, body in NI.docs_of(row).items():
            pieces.append((name, body[:DOC_CHARS]))
        for kind, body in pieces:
            key = hashlib.sha256(f"{lang}\0{body}".encode()).hexdigest()[:16]
            item = out.setdefault((lang, key), {"key": key, "language": lang, "kind": kind, "text": body, "samples": []})
            item["samples"].append(sid)
    # 几种语言的样本里一字不差的文字是上游原样带来的（真实代码仓的 README、LICENSE、文档），不是我们写的译文，不审
    langs_of = collections.defaultdict(set)
    for (lang, _), item in out.items():
        langs_of[item["text"]].add(lang)
    shared = {t for t, ls in langs_of.items() if len(ls) > 1}
    return collections.OrderedDict((k, v) for k, v in out.items() if v["text"] not in shared and in_language(v["text"], k[0]))


SCRIPT = {"zh": r"[\u4e00-\u9fff]", "ja": r"[\u3040-\u30ff\u4e00-\u9fff]", "ko": r"[\uac00-\ud7af]",
          "ru": r"[\u0400-\u04ff]", "ar": r"[\u0600-\u06ff]"}
EN_WORDS = re.compile(r"\b(the|and|of|to|is|with|for|this|that)\b", re.I)
FR_WORDS = re.compile(r"\b(le|la|les|des|et|du|une|pour|est|dans|qui)\b", re.I)


def in_language(text, lang):
    """这段是不是用这门语言写的：主要是英文的（日志、依赖清单、上游的英文文档）不是我们的译文。"""
    if lang in SCRIPT:
        return len(re.findall(SCRIPT[lang], text)) >= 0.02 * max(1, len(text))
    return len(FR_WORDS.findall(text)) > len(EN_WORDS.findall(text))


def batches(items, limit):
    batch, size = [], 0
    for item in items:
        n = len(item["text"].encode())
        if batch and size + n > limit:
            yield batch
            batch, size = [], 0
        batch.append(item)
        size += n
    if batch:
        yield batch


def review(lang, batch, token, cap):
    user = "\n\n".join(f"## key: {it['key']}（{'用户的话' if it['kind'] == 'request' else '文档 ' + it['kind']}）\n\n{it['text']}" for it in batch)
    system = SYSTEM.format(lang=LANG_NAME[lang])
    keys = [it["key"] for it in batch]
    first = None
    for model in (REVIEWER[lang], FALLBACK):
        answer, error = NL.ask(model, system, user, token, cap)
        if error:
            return {"error": error, "keys": keys}
        rows = [r for r in rows_of(NL.text_of(answer))]
        finish = ((answer.get("choices") or [{}])[0]).get("finish_reason")
        usage = answer.get("usage") or {}
        meta = {"model": answer.get("model", model), "generation": answer.get("id"), "finish": finish,
                "cost": usage.get("cost"), "first_try": first}
        if [r.get("key") for r in rows] == keys and finish not in ("length", "content_filter"):
            return {"rows": rows, "meta": meta}
        first = {**meta, "rows": len(rows)}
    return {"error": f"答复对不上：要 {len(keys)} 段", "keys": keys, "meta": first}


def rows_of(text):
    for block in reversed(NL.FENCE.findall(text) + [text]):
        rows = []
        for line in block.splitlines():
            line = line.strip().rstrip(",")
            if line.startswith("{"):
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                if isinstance(row, dict) and "key" in row:
                    rows.append(row)
        if rows:
            return rows
    return []


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("labeling", type=pathlib.Path)
    ap.add_argument("distilled", type=pathlib.Path)
    ap.add_argument("out", type=pathlib.Path)
    ap.add_argument("--languages", default="zh,ja,ko,fr,ru,ar")
    ap.add_argument("--lanes", type=int, default=3)
    ap.add_argument("--bytes", type=int, default=24000)
    ap.add_argument("--cap", type=int, default=16000)
    ap.add_argument("--plan-only", action="store_true", help="只报每种语言有几段、几批，不发请求")
    ap.add_argument("--max-batches", type=int, help="每种语言至多审几批（试审用）")
    args = ap.parse_args()
    languages = args.languages.split(",")
    items = texts(args.labeling, args.distilled, languages)
    by_lang = collections.defaultdict(list)
    for (lang, _), item in items.items():
        by_lang[lang].append(item)
    plan = {lang: {"texts": len(v), "bytes": sum(len(i["text"].encode()) for i in v),
                   "batches": len(list(batches(v, args.bytes)))} for lang, v in by_lang.items()}
    print(json.dumps(plan, ensure_ascii=False))
    if args.plan_only:
        return
    args.out.mkdir(parents=True, exist_ok=True)
    token = NL.key()
    jobs = [(lang, b) for lang in languages
            for b in list(batches(by_lang[lang], args.bytes))[:args.max_batches]
            if not (args.out / f"{lang}.jsonl").exists()]
    results = collections.defaultdict(list)
    metas = collections.defaultdict(list)
    with concurrent.futures.ThreadPoolExecutor(args.lanes) as pool:
        futures = {pool.submit(review, lang, b, token, args.cap): (lang, b) for lang, b in jobs}
        for done, future in enumerate(concurrent.futures.as_completed(futures), 1):
            lang, batch = futures[future]
            got = future.result()
            by_key = {it["key"]: it for it in batch}
            if "rows" in got:
                for row in got["rows"]:
                    item = by_key[row["key"]]
                    results[lang].append({**row, "kind": item["kind"], "samples": item["samples"], "reviewer": got["meta"]["model"]})
                metas[lang].append(got["meta"])
            else:
                metas[lang].append({"error": got["error"], "keys": got["keys"], **(got.get("meta") or {})})
            print(f"[{done}/{len(jobs)}] {lang} " + ("ok" if "rows" in got else got["error"][:120]), flush=True)
    for lang in results.keys() | metas.keys():
        rows = sorted(results[lang], key=lambda r: r["key"])
        (args.out / f"{lang}.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
        cost = sum((m.get("cost") or 0) + ((m.get("first_try") or {}).get("cost") or 0) for m in metas[lang])
        (args.out / f"{lang}.meta.json").write_text(json.dumps({"batches": metas[lang], "cost": cost,
                                                                  "severity": collections.Counter(r.get("severity") for r in rows)},
                                                                 ensure_ascii=False, indent=1), encoding="utf-8")
        print(lang, dict(collections.Counter(r.get("severity") for r in rows)), f"${cost:.3f}")


if __name__ == "__main__":
    main()
