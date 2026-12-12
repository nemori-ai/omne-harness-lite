"""给中英的域包合成读备注一族（judge-notes，DynamicWorkflow 的专属集）要的文本：三个类别、规则一节、交代、
每个类别一池备注段落、一池中性段落（覆盖规格 3e、3f；worlds/records-desk/FAMILIES.md）。

用法：python3 -I synth_judge_notes.py <域包.jsonl> [--packs coding-en,ecommerce-zh] [--lanes 3] [--cap 25]

一个包：写的厂商按包轮换，一次写类别、规则、交代与中性池，再每个类别写一池（各一次请求）；过不了检查换下一家重写一次。
之后另一家读一遍自然与一致；再由第三家把每一段的类别认回来：类别段落认不回原来那一类的、中性段落被认成某一类的，
都不收（覆盖规格 3e：程序判不了，所以要另一个读者认得出）。每个类别收下的段落要够这个语言最大的那条题用。
每一次请求（含头一次、被拒的与审读）都记进 <域包>.judge-costs.jsonl；这一程累计花费过了 --cap 就不再发请求。
钥匙从 ~/.omne-e2e-key 读进内存，不打印。
"""

import argparse
import concurrent.futures
import importlib.util
import json
import pathlib
import random
import re
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("otu_synth_packs", HERE / "synth_packs.py")
SP = importlib.util.module_from_spec(_spec)
sys.modules["otu_synth_packs"] = SP
_spec.loader.exec_module(SP)

LANGS = ("zh", "en")
PER_CLASS = 45
NEUTRAL = 40
# 每个类别收下的段落至少要够最大那条题的一份（sources/records-desk.py 的 note_sizes，N 最大 66，三类轮着分）
NEEDED = {"en": 22, "zh": 22}
NEUTRAL_NEEDED = 20
# 一段两到四句话的最短字符数：汉字一个顶英文好几个字母，同一个下限会把中文的短段整批拒掉
MIN_CHARS = {"en": 40, "zh": 20}
TOKEN = re.compile(r"[a-z][a-z-]*")
DIGIT = re.compile(r"\d")


class OverBudget(Exception):
    pass


class Ledger:
    """每一次请求的花费都记一行；累计过了上限就不再发新的请求。"""

    def __init__(self, path, cap):
        self.path, self.cap, self.lock = path, cap, threading.Lock()
        self.spent = sum(json.loads(l).get("cost") or 0 for l in path.read_text().splitlines() if l.strip()) \
            if path.exists() else 0.0

    def ask(self, model, system, user, token, role, pack, cap=16000, temperature=0.7):
        with self.lock:
            if self.spent >= self.cap:
                raise OverBudget(f"spent ${self.spent:.2f}, cap ${self.cap:.2f}")
        started = time.time()
        answer, error = SP.ask(model, system, user, token, cap, temperature)
        row = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "pack": pack, "role": role, "asked": model}
        if error:
            row["error"] = error
        else:
            row.update(SP.record(answer, model, role, started))
        with self.lock:
            self.spent += row.get("cost") or 0
            with self.path.open("a", encoding="utf-8") as out:
                out.write(json.dumps(row, ensure_ascii=False) + "\n")
            if not error:  # 原文另记一份，被拒的那次也查得到为什么
                with self.path.with_name(self.path.name.replace("-costs", "-answers")).open("a", encoding="utf-8") as out:
                    out.write(json.dumps({"generation": row.get("generation"), "pack": pack, "role": role,
                                          "text": SP.text_of(answer)}, ensure_ascii=False) + "\n")
        return answer, error, row


WRITE_A = """You add texts for a new task to a domain pack used by a test harness. The pack's records and fields are
fixed and are shown below. Write in LANGUAGE.

The new task: every record has a long free-text notes field. Reading a record's notes tells which of three classes the
record belongs to; the class is visible nowhere else. The team reads the notes and writes the class into the field
`review_class`.

Return one JSON object in a ```json fence and nothing else:
{
  "classes": [{"token": "<lowercase English token of [a-z-]>", "label": "<short label in LANGUAGE>",
               "definition": "<one sentence in LANGUAGE: what in a record's notes puts it in this class>"},
              "... exactly three ..."],
  "doc_name": "<short file name in LANGUAGE, no extension>",
  "rules_section": "<Markdown: a title and a short section telling the team to read each record's notes and set `review_class` to exactly one class; name each class by its label and its token in backticks, with its definition>",
  "request": "<what a colleague types to ask for this: sort all the records by their notes as the document says; one or two sentences>",
  "neutral_notes": ["<NEUTRAL different paragraphs of two to four sentences: ordinary record-keeping remarks about these records that say nothing about which class a record belongs to>"]
}

Hard constraints (a program checks every one):
- The three classes are about meaning a reader must understand from what happened, mutually exclusive, and about equally common.
- No digit anywhere in any text.
- No neutral paragraph contains a class token or a class label.
- No token is "unreviewed".
- The request names no number, no tool and no count of records."""

WRITE_B = """Write notes for records of a domain pack (shown below), in LANGUAGE.

The records fall into three classes:
CLASSES

Write COUNT different paragraphs for the class "LABEL" (TOKEN). Each paragraph is two to four sentences of one record's
notes, written as ordinary remarks by the people who handled the record. A careful reader can tell from it that the
record belongs to this class and not to the other two. Vary the situations, the people and the wording.

Hard constraints (a program checks every one):
- Never use any class label or token, or a word that names a class directly; the class shows only through what happened.
- No digit anywhere.
Return one JSON object in a ```json fence and nothing else: {"paragraphs": ["...", "..."]}"""

REVIEW = """You review texts written for a test harness in LANGUAGE. Field names and tokens in backticks stay English on
purpose. Answer two questions:
1. natural: do the rules section, the request and the class definitions read as natural workplace text in LANGUAGE?
2. consistent: are the three classes clearly defined, mutually exclusive and decidable from a record's notes alone,
   and does the request ask for exactly what the rules section describes?
Return one JSON object in a ```json fence: {"natural": "yes" or "no", "consistent": "yes" or "no", "reason": "<one sentence>"}
Judge only; do not rewrite anything."""

RECOVER = """Each paragraph below is the notes of one record. Decide which class the record belongs to, using only these
class definitions:
CLASSES
If a paragraph does not clearly show exactly one class, answer "none".
Return one ```jsonl fence, one line per paragraph, in order: {"id": "<id>", "class": "<token or none>"}"""


def shown(pack):
    return json.dumps({k: pack[k] for k in ("endpoint", "record", "labels", "fields")}, ensure_ascii=False, indent=1)


def class_lines(classes):
    return "\n".join(f"- {c['token']} ({c['label']}): {c['definition']}" for c in classes)


def leaks(text, classes):
    low = text.lower()
    return [c["token"] for c in classes if c["token"].lower() in low] + \
        [c["label"] for c in classes if c["label"] and c["label"].lower() in low]


def fits(text, lang):
    return MIN_CHARS[lang] <= len(text) <= 1200


def admit_a(body, lang):
    bad = []
    if not isinstance(body, dict):
        return ["answer is not an object"], []
    classes = body.get("classes") or []
    if len(classes) != 3:
        bad.append(f"{len(classes)} classes, need three")
    tokens = [c.get("token") for c in classes]
    if len(set(tokens)) != len(tokens) or not all(isinstance(t, str) and TOKEN.fullmatch(t) and t != "unreviewed"
                                                     for t in tokens):
        bad.append("class tokens must be three distinct [a-z-] tokens, none 'unreviewed'")
    for c in classes:
        for key in ("label", "definition"):
            if not isinstance(c.get(key), str) or not c[key].strip() or DIGIT.search(c[key]):
                bad.append(f"class {c.get('token')}: {key} is empty or has a digit")
    for key in ("doc_name", "rules_section", "request"):
        text = body.get(key)
        if not isinstance(text, str) or not text.strip():
            bad.append(f"{key} is empty")
        elif DIGIT.search(text):
            bad.append(f"{key} has a digit")
    if isinstance(body.get("doc_name"), str) and ("/" in body["doc_name"] or body["doc_name"].startswith(".")):
        bad.append("doc_name has a slash or a leading dot")
    section = body.get("rules_section") or ""
    if "`review_class`" not in section:
        bad.append("rules_section does not name `review_class`")
    for t in tokens:
        if isinstance(t, str) and f"`{t}`" not in section:
            bad.append(f"rules_section does not name `{t}`")
    neutral = [n for n in body.get("neutral_notes") or [] if isinstance(n, str)]
    kept = [n for n in neutral if n.strip() and not DIGIT.search(n) and not leaks(n, classes) and fits(n, lang)]
    if len(kept) < NEUTRAL_NEEDED:
        why = {"digit": sum(bool(DIGIT.search(n)) for n in neutral), "leak": sum(bool(leaks(n, classes)) for n in neutral),
               "length": sum(not fits(n, lang) for n in neutral)}
        bad.append(f"{len(kept)} usable neutral paragraphs of {len(neutral)}, need {NEUTRAL_NEEDED} "
                   f"({', '.join(f'{k} {v}' for k, v in why.items() if v)})")
    return bad, kept


def write_class(pack, classes, cls, model, token, ledger):
    system = (WRITE_B.replace("LANGUAGE", SP.LANGS[pack["language"]]).replace("CLASSES", class_lines(classes))
              .replace("COUNT", str(PER_CLASS)).replace("LABEL", cls["label"]).replace("TOKEN", cls["token"]))
    answer, error, row = ledger.ask(model, system, shown(pack), token, f"write-{cls['token']}", pack["id"])
    if error:
        return [], {"vendor": model, "error": error}
    try:
        got = SP.json_of(SP.text_of(answer)).get("paragraphs") or []
    except (ValueError, AttributeError):
        return [], {"vendor": model, "error": "answer is not JSON"}
    usable = [p for p in got if isinstance(p, str) and p.strip() and not DIGIT.search(p) and not leaks(p, classes)
              and fits(p, pack["language"])]
    return usable, {"vendor": model, "written": len(got), "admitted": len(usable)}


def recover(pack, classes, items, model, token, ledger):
    """另一家把每一段的类别认回来。分批发，免得一次太长答到一半；没答到的（答到一半被截断、请求失败）
    不当作认不回来，用更小的批再问一遍。"""
    verdict, system = {}, RECOVER.replace("CLASSES", class_lines(classes))
    for size, role in ((45, "recover"), (15, "recover-retry")):
        left = [(pid, text) for pid, text in items if pid not in verdict]
        for start in range(0, len(left), size):
            chunk = left[start:start + size]
            user = "\n\n".join(f"id: {pid}\n{text}" for pid, text in chunk)
            answer, error, _ = ledger.ask(model, system, user, token, role, pack["id"], cap=16000, temperature=0)
            if error:
                continue
            for line in SP.text_of(answer).splitlines():
                line = line.strip().rstrip(",")
                if line.startswith("{"):
                    try:
                        v = json.loads(line)
                    except ValueError:
                        continue
                    verdict[str(v.get("id"))] = str(v.get("class"))
    return verdict


def one(pack, writer_index, token, ledger):
    """一个包：写（过不了检查或审读就换下一家重写一次）、审、认回类别。"""
    attempts = []
    for turn in range(2):
        writer = SP.VENDORS[(writer_index + turn) % len(SP.VENDORS)]
        system = WRITE_A.replace("LANGUAGE", SP.LANGS[pack["language"]]).replace("NEUTRAL", str(NEUTRAL))
        answer, error, _ = ledger.ask(writer, system, shown(pack), token, "write-texts", pack["id"])
        if error:
            attempts.append({"vendor": writer, "problems": [error[:200]]})
            continue
        try:
            body = SP.json_of(SP.text_of(answer))
        except ValueError as exc:
            attempts.append({"vendor": writer, "problems": [f"answer is not JSON: {exc}"]})
            continue
        problems, neutral = admit_a(body, pack["language"])
        if problems:
            attempts.append({"vendor": writer, "problems": problems})
            continue
        reviewer = SP.VENDORS[(SP.VENDORS.index(writer) + 1) % len(SP.VENDORS)]
        texts = {k: body[k] for k in ("classes", "rules_section", "request")}
        answer, error, _ = ledger.ask(reviewer, REVIEW.replace("LANGUAGE", SP.LANGS[pack["language"]]),
                                      json.dumps(texts, ensure_ascii=False, indent=1), token, "review", pack["id"],
                                      cap=8000, temperature=0)
        verdict = None
        if not error:
            try:
                verdict = SP.json_of(SP.text_of(answer))
            except ValueError:
                verdict = None
        if not (isinstance(verdict, dict) and verdict.get("natural") == "yes" and verdict.get("consistent") == "yes"):
            attempts.append({"vendor": writer, "review": {"by": reviewer, **(verdict or {"reason": "no readable verdict"})}})
            continue
        attempts.append({"vendor": writer, "review": {"by": reviewer, **verdict}})
        break
    else:
        return {"texts_judge_status": "rejected", "texts_judge_review": {"attempts": attempts}}
    classes = body["classes"]
    pools, pool_log = {}, {}
    for cls in classes:
        usable, log = write_class(pack, classes, cls, writer, token, ledger)
        if len(usable) < NEEDED[pack["language"]]:  # 一池不够数，换下一家再写这一池一次
            more, log2 = write_class(pack, classes, cls, SP.VENDORS[(SP.VENDORS.index(writer) + 1) % len(SP.VENDORS)],
                                     token, ledger)
            usable, log = usable + more, {"first": log, "second": log2}
        pools[cls["token"]], pool_log[cls["token"]] = usable, log
    # 认回类别的是第三家：既不是写的，也不是审的
    judge = SP.VENDORS[(SP.VENDORS.index(writer) + 2) % len(SP.VENDORS)]
    items = [(f"c-{c}-{i}", p) for c, ps in pools.items() for i, p in enumerate(ps)]
    items += [(f"n-{i}", p) for i, p in enumerate(neutral)]
    order = list(items)
    random.Random(f"{pack['id']}|recover").shuffle(order)
    ids = {f"p{i:03d}": key for i, (key, _) in enumerate(order)}
    verdict = recover(pack, classes, [(pid, dict(items)[key]) for pid, key in ids.items()], judge, token, ledger)
    got = {key: verdict.get(pid) for pid, key in ids.items()}
    kept = {c: [p for i, p in enumerate(ps) if got.get(f"c-{c}-{i}") == c] for c, ps in pools.items()}
    kept_neutral = [p for i, p in enumerate(neutral) if got.get(f"n-{i}") == "none"]
    stats = {"judge": judge, "unanswered": sum(1 for v in got.values() if v is None),
             "classes": {c: {"written": len(pools[c]), "recovered": len(kept[c])} for c in pools},
             "neutral": {"written": len(neutral), "recovered": len(kept_neutral)}}
    short = [c for c, ps in kept.items() if len(ps) < NEEDED[pack["language"]]]
    status = "accepted" if not short and len(kept_neutral) >= NEUTRAL_NEEDED else "rejected"
    return {"texts_judge": {"doc_name": body["doc_name"], "classes": classes, "rules_section": body["rules_section"],
                            "request": body["request"], "class_notes": kept, "neutral_notes": kept_neutral},
            "texts_judge_status": status,
            "texts_judge_review": {"attempts": attempts, "pools": pool_log, "recovery": stats,
                                   **({"short": short} if short else {})}}


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("packs", type=pathlib.Path)
    ap.add_argument("--packs-only", default="", help="comma-separated pack ids; default every accepted zh/en pack")
    ap.add_argument("--lanes", type=int, default=3)
    ap.add_argument("--cap", type=float, default=25.0, help="stop sending requests once this job has spent this many USD")
    args = ap.parse_args()
    rows = [json.loads(l) for l in args.packs.read_text(encoding="utf-8").splitlines() if l.strip()]
    wanted = set(filter(None, args.packs_only.split(",")))
    todo = [r for r in rows if r.get("status") == "accepted" and r["language"] in LANGS
            and r.get("texts_judge_status") != "accepted" and (not wanted or r["id"] in wanted)]
    ledger = Ledger(args.packs.with_suffix(".judge-costs.jsonl"), args.cap)
    token = SP.key()
    done = {}

    def run(job):
        index, pack = job
        try:
            # 重跑的包接着上一次轮到的厂商往下写，不让同一家再写一遍
            tried = [a["vendor"] for a in (pack.get("texts_judge_review") or {}).get("attempts", [])]
            start = (SP.VENDORS.index(tried[-1]) + 1) if tried and tried[-1] in SP.VENDORS else index
            return pack["id"], one(pack, start % len(SP.VENDORS), token, ledger)
        except OverBudget as exc:
            return pack["id"], {"texts_judge_status": "not-run", "texts_judge_review": {"stopped": str(exc)}}

    with concurrent.futures.ThreadPoolExecutor(args.lanes) as pool:
        for pid, result in pool.map(run, list(enumerate(todo))):
            done[pid] = result
            review = result["texts_judge_review"]
            print(json.dumps({"id": pid, "status": result["texts_judge_status"],
                              "attempts": [{k: v for k, v in a.items() if k != "review"} | (
                                  {"review": {x: a["review"].get(x) for x in ("by", "natural", "consistent")}}
                                  if "review" in a else {}) for a in review.get("attempts", [])],
                              "recovery": review.get("recovery"), "short": review.get("short"),
                              "stopped": review.get("stopped"), "spent": round(ledger.spent, 4)},
                             ensure_ascii=False), flush=True)
            merged = [{**r, **done[r["id"]]} if r["id"] in done else r for r in rows]
            args.packs.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in merged), encoding="utf-8")
    print(json.dumps({"packs": len(todo), "accepted": sum(v["texts_judge_status"] == "accepted" for v in done.values()),
                      "spent": round(ledger.spent, 4), "cap": args.cap}))


if __name__ == "__main__":
    main()
