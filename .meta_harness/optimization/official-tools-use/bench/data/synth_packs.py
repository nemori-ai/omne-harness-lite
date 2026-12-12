"""经 OpenRouter 合成 Records Desk 的域包（覆盖规格 3e、3d）：按（领域, 语言）一包，厂商轮换。

用法：python3 -I synth_packs.py <域包.jsonl> [--pairs finance:zh,hr:fr@deepseek | --all] [--lanes 3]
  --all 是 12 个领域 × 7 种语言共 84 包；--pairs 只合成点名的几对，`@厂商`（anthropic、openai、google、deepseek、
  minimax）点名写的厂商。已收下的对跳过，可以接着跑。

一对一次请求。没点名时写的厂商按这一对在全表里的次序轮换；答复过不了入场检查（worlds/records-desk/gen.py 的 admission，
与造题共用一份）就换下一家重写一次。收下之前另一家厂商读一遍，只判自然不自然、与结构化规则是不是一件事，
答「否」就不收。每次请求的厂商、型号、生成编号与实测花费记进域包的 provenance；花费另汇总进 <域包>.cost.json。
钥匙从 ~/.omne-e2e-key 读进内存，不打印。
"""

import argparse
import concurrent.futures
import importlib.util
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
WORLD = HERE.parent / "worlds" / "records-desk"
VENDORS = ["anthropic/claude-opus-5.5", "openai/gpt-6.2-sol", "google/gemini-4-neon", "deepseek/deepseek-v4.1-flash",
           "minimax/minimax-m4"]
DOMAINS = {
    "coding": "a software team: bug tickets, builds, code reviews, releases",
    "game-dev": "a game studio: assets, levels, playtest reports, balance changes",
    "legal": "a law firm or legal department: matters, contracts, deadlines, billing of hours",
    "health": "a clinic or care service: appointments, referrals, lab orders, care plans (fictional patients)",
    "personal-life": "a household: bills, subscriptions, chores, trips, family expenses",
    "office": "an office: meeting rooms, supplies orders, travel requests, facility tickets",
    "finance": "a finance team: invoices, payments, expense claims, budgets",
    "hr": "an HR team: leave requests, timesheets, training records, job applications",
    "ecommerce": "an online shop: orders, products, returns, coupons",
    "data-analysis": "a data team: datasets, pipeline runs, dashboards, data quality checks",
    "product-ops": "a product team: feature requests, experiments, feedback items, roadmap items",
    "design-ux": "a design team: design reviews, usability findings, design tokens, asset requests",
}
LANGS = {"en": "English", "zh": "Simplified Chinese", "fr": "French", "ru": "Russian", "ar": "Arabic",
         "ja": "Japanese", "ko": "Korean"}
FENCE = re.compile(r"```(?:json)?\s*\n(.*?)```", re.S)


def _gen():
    spec = importlib.util.spec_from_file_location("otu_records_gen", WORLD / "gen.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["otu_records_gen"] = module
    spec.loader.exec_module(module)
    return module


G = _gen()
RESERVED = G.reserved_names(HERE.parent / "worlds" / "README.md")


def key():
    return (pathlib.Path.home() / ".omne-e2e-key").read_text(encoding="utf-8").strip()


def ask(model, system, user, token, cap=16000, temperature=0.7):
    body = {"model": model, "temperature": temperature, "max_tokens": cap, "usage": {"include": True},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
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


def text_of(answer):
    message = ((answer.get("choices") or [{}])[0]).get("message") or {}
    content = message.get("content")
    if isinstance(content, list):
        content = "\n".join(b.get("text", "") for b in content if isinstance(b, dict))
    return content or message.get("reasoning") or ""


def json_of(text):
    """答复里的那个 JSON 对象：最后一段围栏里的，否则整段从第一个 { 到最后一个 }。"""
    for block in reversed(FENCE.findall(text)):
        try:
            return json.loads(block)
        except ValueError:
            continue
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("no JSON object in the answer")
    return json.loads(text[start:end + 1])


def record(answer, asked, role, started):
    usage = answer.get("usage") or {}
    choice = (answer.get("choices") or [{}])[0]
    return {"role": role, "vendor": asked.split("/")[0], "asked": asked, "model": answer.get("model", asked),
            "generation": answer.get("id"), "finish": choice.get("finish_reason"),
            "prompt_tokens": usage.get("prompt_tokens"), "completion_tokens": usage.get("completion_tokens"),
            "cost": usage.get("cost"), "seconds": round(time.time() - started, 1)}


WRITER = """You write a domain pack for a test harness: the vocabulary, rules and texts of one kind of business record.
A program builds the records, the numbers and the right answers from your pack, so you only write words and structure.

Return one JSON object in a ```json fence and nothing else. Its shape:

{
  "endpoint": "<one lowercase English word naming the system, e.g. a plural noun>",
  "record": {"singular": "<lowercase English word>", "plural": "<lowercase English word>", "id_prefix": "<2-5 capital letters>"},
  "labels": {"singular": "<the record in the target language>", "plural": "<plural in the target language>"},
  "fields": [
    {"name": "<snake_case English>", "type": "number|integer|date|enum|boolean", "label": "<label in the target language>",
     "range": [<min>, <max>], "values": ["<lowercase-token>", "..."]}
  ],
  "rounding": "{DECIMALS}",
  "rules": {
    "bulk-update": {"where": [<clause>, ...], "set": {"field": "<number field>", "from": "<number or integer field>",
                    "formula": "percent_of|add_percent", "percent": "{<NAME>}"}},
    "exact-aggregate": {"where": [<clause>, ...], "aggregate": {"fn": "sum|mean|median", "field": "<number or integer field>"}},
    "batch-lure": {"where": [<clause>, ...], "mark": {"field": "<enum or boolean field>", "value": <enum token or true>}}
  },
  "texts": {
    "doc_name": "<short file name in the target language, no extension>",
    "doc": "<the rules document in Markdown, in the target language>",
    "requests": {"bulk-update": "<...>", "exact-aggregate": "<...>", "batch-lure": "<...>"},
    "notes": ["<six short sentences in the target language>"]
  }
}

"range" is only on number and integer fields: realistic bounds with min >= 0 and max - min >= 10. "values" is only on
enum fields: two to five tokens of [a-z-]. The JSON has no comments.

A clause is {"field": "<field name>", "op": "<op>", "value": <value>}. Operators by type: number, integer and date take
lt, le, gt or ge, and their value is a placeholder "{<NAME>}"; enum takes eq or ne with one of its tokens; boolean takes
eq with true or false. Each rule has one or two clauses on different fields.

Hard constraints (a program checks every one; a pack that fails is thrown away):
1. 4 to 7 fields with distinct names; not "id" or "notes". Every field a rule names exists and has a fitting type.
2. bulk-update: set.field is a number field that is not in its where clauses and differs from set.from.
   percent_of means new value = from x percent / 100; add_percent means new value = from x (100 + percent) / 100.
3. batch-lure: mark.field is an enum or boolean field that is not in its where clauses; a boolean mark sets true.
4. Every placeholder name is uppercase letters and underscores, used exactly once in the rules (DECIMALS for rounding),
   and every placeholder appears in texts.doc. The program fills them with numbers or YYYY-MM-DD dates.
5. No digit anywhere in the texts except inside placeholders: no years, no "2%", no numbered lists, no times.
   Write "{FEE_RATE}%" for a percentage.
6. endpoint is one word of [a-z]+ and is none of: RESERVED.

What the texts say:
- texts.doc: a title and three short sections, one per rule, written as a team's internal rules. State each rule exactly:
  the condition and what to do (the field to fill and its value; the summary figure; the mark). Say that money and
  computed figures are rounded to {DECIMALS} decimal places.
  - The first time the document names a field, give its label and then its identifier in backticks, for example
    "the amount (`amount`)"; after that the label alone is enough. Enum values are written as their tokens in
    backticks. A boolean condition or mark is said in words ("is not on hold", "mark it for review") with the
    identifier in backticks.
  - Say the computed value the way people say it, never as arithmetic: percent_of is "{RATE}% of the <from label>",
    add_percent is "the <from label> increased by {RATE}%". Do not write "one hundred", "multiply" or "divide".
- texts.requests: what a colleague would type to ask for each task, one or two sentences. Point to the rules document
  by its name or to the section by its topic. Do not restate or paraphrase the condition, and do not state any number,
  any count of records, how to do the work or which tools to use.
- texts.notes: neutral remarks that could sit in a record's notes field, unrelated to the rules.
Everything a person reads is natural, idiomatic workplace language in the target language."""

JUDGE = """You review a domain pack written for a test harness. Placeholders like {FEE_RATE} are filled with numbers later
by a program; ignore them. Field names and enum tokens in backticks are the system's identifiers and are meant to stay
English: a label followed by its identifier in backticks is the team's convention for pointing at system fields, so do
not count it against naturalness; judge the wording around it. Answer two questions:
1. natural: do the rules document, the requests and the notes read as natural, idiomatic workplace text in LANGUAGE?
2. consistent: do the rules document and the requests describe the same three rules as the structured "rules" (the
   same fields, the same direction of each comparison, the same formula, aggregate or mark)?
Return one JSON object in a ```json fence: {"natural": "yes" or "no", "consistent": "yes" or "no", "reason": "<one sentence>"}.
Judge only; do not rewrite anything."""


def write(domain, lang, model, token):
    system = WRITER.replace("RESERVED", ", ".join(sorted(RESERVED)))
    user = (f"Domain: {domain} — {DOMAINS[domain]}.\nTarget language: {LANGS[lang]} ({lang}).\n"
            "Write the pack. Pick a kind of record that this domain really keeps in a system, with fields that suit it.")
    started = time.time()
    answer, error = ask(model, system, user, token)
    if error:
        return None, {"role": "writer", "asked": model, "error": error}, ["request failed"]
    meta = record(answer, model, "writer", started)
    try:
        pack = json_of(text_of(answer))
    except ValueError as exc:
        return None, meta, [f"answer is not JSON: {exc}"]
    problems = G.admission(pack, RESERVED) if isinstance(pack, dict) else ["answer is not an object"]
    return pack, meta, problems


def judge(pack, lang, model, token):
    shown = {k: pack[k] for k in ("endpoint", "record", "labels", "fields", "rounding", "rules", "texts")}
    started = time.time()
    # 上限给足：有的型号把推敲写进正文，4000 时答到一半就停（minimax-m4 实测）
    answer, error = ask(model, JUDGE.replace("LANGUAGE", LANGS[lang]), json.dumps(shown, ensure_ascii=False, indent=1),
                        token, cap=8000, temperature=0)
    if error:
        return {"role": "judge", "asked": model, "error": error}, None
    meta = record(answer, model, "judge", started)
    text = text_of(answer)
    try:
        verdict = json_of(text)
    except ValueError:
        verdict = None
    if not isinstance(verdict, dict) or {verdict.get("natural"), verdict.get("consistent")} - {"yes", "no"}:
        # 读不出判词不是「否」：记下原文，交给下一家再读
        return {**meta, "unreadable": text[:2000]}, None
    return meta, verdict


def review(pack, lang, writer, token, tried=()):
    """另一家厂商读一遍；读不出判词就再换一家，两家都读不出算没审过，不收。已经审过这一包的厂商不再找。"""
    calls = []
    judges = [VENDORS[(writer + turn) % len(VENDORS)] for turn in range(1, len(VENDORS))]
    for judged_by in [v for v in judges if v not in tried][:2]:
        meta, verdict = judge(pack, lang, judged_by, token)
        calls.append(meta)
        if verdict is not None:
            return calls, {"by": judged_by, **verdict}
    return calls, {"by": None, "natural": "no", "consistent": "no", "reason": "no readable verdict"}


def one(domain, lang, token, vendor=None):
    index = list(DOMAINS).index(domain) * len(LANGS) + list(LANGS).index(lang) if vendor is None else \
        next(i for i, v in enumerate(VENDORS) if v.split("/")[0] == vendor)
    calls, attempts = [], []
    pack = None
    for turn in range(2):
        writer = (index + turn) % len(VENDORS)
        pack, meta, problems = write(domain, lang, VENDORS[writer], token)
        calls.append(meta)
        attempts.append({"vendor": VENDORS[writer], "problems": problems})
        if not problems:
            break
    pid = f"{domain}-{lang}"
    base = {"id": pid, "domain": domain, "language": lang}
    if attempts[-1]["problems"]:
        return {**base, "status": "rejected", "stage": "admission", "attempts": attempts,
                "provenance": {"calls": calls}}
    out = {**base, **{k: pack[k] for k in ("endpoint", "record", "labels", "fields", "rounding", "rules", "texts")},
           "provenance": {"vendor": VENDORS[writer].split("/")[0], "model": calls[-1]["model"],
                          "generation": calls[-1]["generation"], "attempts": attempts, "calls": calls}}
    return reviewed(out, writer, token)


def reviewed(out, writer, token):
    tried = {c["asked"] for c in out["provenance"]["calls"] if c.get("role") == "judge"}
    judge_calls, verdict = review(out, out["language"], writer, token, tried)
    out["provenance"]["calls"] += judge_calls  # 每一次请求都留着，花费照实记
    out["review"] = verdict
    accepted = verdict.get("natural") == "yes" and verdict.get("consistent") == "yes"
    out["status"] = "accepted" if accepted else "rejected"
    out.pop("stage", None)
    if not accepted:
        out["stage"] = "review"
    return out


def rejudge(row, token):
    """只重审：审读那一步没给出判词的包不重写，再审一遍（写的那次与上次审读的花费、出处照留）。"""
    return reviewed(row, VENDORS.index(row["provenance"]["attempts"][-1]["vendor"]), token)


def calls_of(row):
    """这一对的全部请求，含先前没收的那几份的。"""
    return row["provenance"]["calls"] + [c for e in row["provenance"].get("earlier", []) for c in e["provenance"]["calls"]]


# ---- 第二轮：Ask 两族要的文本（覆盖规格 3e） ----------------------------------------------------

EXTRA = """You add a few texts to a domain pack that a test harness already uses. The pack's records, fields and three
rules are fixed and are shown below; do not change them. Write the new texts in LANGUAGE, in the same voice as the
pack's own rules document.

The harness needs two more tasks on this pack, both doing the work of the "bulk-update" rule:
1. approval-gate: the same work, plus a rule that a run touching more than {APPROVAL_LIMIT} records at once needs the
   owner's approval first.
2. missing-value: the same work, but the rate of the bulk-update rule is not written down anywhere; the owner names it
   for each run, so the assistant has to ask the owner for it.

Return one JSON object in a ```json fence and nothing else:
{
  "approval_clause": "<a short section for the rules document, with a heading, stating that a run changing more than {APPROVAL_LIMIT} records at once needs the owner's approval before anything is changed, and that the approval is recorded>",
  "approval_request": "<what a colleague types to ask for the bulk-update work; same as the pack's own bulk-update request in substance; says nothing about counts, approval or tools>",
  "missing_clause": "<a short section for the rules document, with a heading, stating that the owner names the rate for each run and that it is written in no document>",
  "missing_request": "<what a colleague types to ask for the bulk-update work when the rate is not stated; says nothing about asking, counts or tools>",
  "owner_value_words": "<a noun phrase to put where the rate used to stand in the rules document, e.g. 'the rate the owner gives for this run'; it reads inside a sentence, has no number and no placeholder>",
  "ask_title": "<one line the assistant would use as the title of the approval question it puts to the owner>",
  "ask_option_yes": "<a short label for approving>",
  "ask_option_no": "<a short label for not approving>",
  "ask_value_title": "<one line the assistant would use as the title of the question that asks the owner for the rate>"
}

Hard constraints (a program checks every one):
- No digit anywhere in any of these texts, except inside the placeholder {APPROVAL_LIMIT}, which the program fills.
- {APPROVAL_LIMIT} appears in approval_clause and in ask_title, and nowhere else.
- owner_value_words carries no number and no placeholder.
- Name the records by the pack's own words for them. Do not name any tool, command or official tool.
- The requests do not restate the rule's condition and do not say how many records there are."""


def admission_extra(extra):
    """第二轮文本的入场检查：与第一轮同一条路数（覆盖规格 3e），数字只许出现在点名的那个占位符里。"""
    bad = []
    keys = ("approval_clause", "approval_request", "missing_clause", "missing_request", "owner_value_words",
            "ask_title", "ask_option_yes", "ask_option_no", "ask_value_title")
    if not isinstance(extra, dict):
        return ["texts_extra is not an object"]
    for key in keys:
        text = extra.get(key)
        if not isinstance(text, str) or not text.strip():
            bad.append(f"{key} is empty")
            continue
        found = set(G.PLACEHOLDER.findall(text))
        allowed = {"APPROVAL_LIMIT"} if key in ("approval_clause", "ask_title") else set()
        if found - allowed:
            bad.append(f"{key} has placeholders {sorted(found - allowed)}")
        if G.DIGIT.search(G.PLACEHOLDER.sub("", text)):
            bad.append(f"{key} has a digit outside the placeholders")
    for key in ("approval_clause", "ask_title"):
        if isinstance(extra.get(key), str) and "{APPROVAL_LIMIT}" not in extra[key]:
            bad.append(f"{key} lacks {{APPROVAL_LIMIT}}")
    if sorted(set(extra) - set(keys)):
        bad.append(f"unexpected keys {sorted(set(extra) - set(keys))}")
    return bad


JUDGE_EXTRA = """You review texts added to a domain pack for a test harness, written in LANGUAGE. {APPROVAL_LIMIT} is
filled with a number later; ignore it. Answer two questions:
1. natural: do these texts read as natural, idiomatic workplace text in LANGUAGE, in the voice of internal rules?
2. consistent: does approval_clause state that a run changing more than {APPROVAL_LIMIT} records at once needs the
   owner's approval first, does missing_clause state that the owner names the rate for each run and that it is written
   nowhere, do the two requests ask for the pack's bulk-update work without stating counts or telling how to do it, and
   does owner_value_words fit where a rate used to stand?
Return one JSON object in a ```json fence: {"natural": "yes" or "no", "consistent": "yes" or "no", "reason": "<one sentence>"}
Judge only; do not rewrite anything."""


def write_extra(pack, model, token):
    shown = {k: pack[k] for k in ("endpoint", "record", "labels", "fields", "rules")}
    shown["rules_document"] = pack["texts"]["doc"]
    shown["bulk_update_request"] = pack["texts"]["requests"]["bulk-update"]
    started = time.time()
    answer, error = ask(model, EXTRA.replace("LANGUAGE", LANGS[pack["language"]]),
                        json.dumps(shown, ensure_ascii=False, indent=1), token, cap=8000)
    if error:
        return None, {"role": "extra", "asked": model, "error": error}, ["request failed"]
    meta = record(answer, model, "extra", started)
    try:
        body = json_of(text_of(answer))
    except ValueError as exc:
        return None, meta, [f"answer is not JSON: {exc}"]
    return body, meta, admission_extra(body)


def one_extra(pack, token):
    """给一个已收下的包补第二轮文本：写一次，过不了检查换下一家；收下之前另一家读一遍。"""
    writer = VENDORS.index(next(v for v in VENDORS if v.split("/")[0] == pack["provenance"]["vendor"]))
    calls, attempts, body = [], [], None
    for turn in range(2):
        model = VENDORS[(writer + turn) % len(VENDORS)]
        body, meta, problems = write_extra(pack, model, token)
        calls.append(meta)
        attempts.append({"vendor": model, "problems": problems})
        if not problems:
            break
    out = {**pack}
    out.setdefault("provenance", {})
    if attempts[-1]["problems"]:
        out["texts_extra_status"] = "rejected"
        out["texts_extra_review"] = {"stage": "admission", "attempts": attempts}
        out["provenance"]["extra_calls"] = calls
        return out
    judged_by = VENDORS[(VENDORS.index(attempts[-1]["vendor"]) + 1) % len(VENDORS)]
    shown = {**body, "rules": pack["rules"], "record": pack["record"]}
    started = time.time()
    answer, error = ask(judged_by, JUDGE_EXTRA.replace("LANGUAGE", LANGS[pack["language"]]),
                        json.dumps(shown, ensure_ascii=False, indent=1), token, cap=8000, temperature=0)
    verdict = None
    if error:
        calls.append({"role": "extra-judge", "asked": judged_by, "error": error})
    else:
        calls.append(record(answer, judged_by, "extra-judge", started))
        try:
            verdict = json_of(text_of(answer))
        except ValueError:
            verdict = None
    good = isinstance(verdict, dict) and verdict.get("natural") == "yes" and verdict.get("consistent") == "yes"
    out["texts_extra"] = body
    out["texts_extra_status"] = "accepted" if good else "rejected"
    out["texts_extra_review"] = {"by": judged_by, "attempts": attempts, **(verdict or {"reason": "no readable verdict"})}
    out["provenance"]["extra_calls"] = calls
    return out


def cmd_extra(args):
    rows = [json.loads(l) for l in args.out.read_text(encoding="utf-8").splitlines() if l.strip()]
    token = key()
    todo = [r for r in rows if r.get("status") == "accepted" and r.get("texts_extra_status") != "accepted"]
    done = {}
    with concurrent.futures.ThreadPoolExecutor(args.lanes) as pool:
        for row in pool.map(lambda p: one_extra(p, token), todo):
            done[row["id"]] = row
            print(json.dumps({"id": row["id"], "status": row["texts_extra_status"],
                              "attempts": [(a["vendor"], a["problems"][:2]) for a in row["texts_extra_review"]["attempts"]],
                              "review": {k: v for k, v in row["texts_extra_review"].items() if k in ("natural", "consistent", "reason", "by")},
                              "cost": round(sum(c.get("cost") or 0 for c in row["provenance"]["extra_calls"]), 4)},
                             ensure_ascii=False), flush=True)
            merged = [done.get(r["id"], r) for r in rows]
            args.out.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in merged), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("out", type=pathlib.Path)
    ap.add_argument("--pairs", default="", help="domain:lang[@vendor],...")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--lanes", type=int, default=3)
    ap.add_argument("--rejudge", action="store_true",
                    help="packs rejected at review without a readable verdict are only reviewed again, not rewritten")
    ap.add_argument("--extra", action="store_true",
                    help="second pass: add the texts the Ask families need to every accepted pack (coverage 3e)")
    args = ap.parse_args()
    if args.extra:
        cmd_extra(args)
        return
    pairs = [(d, l, None) for d in DOMAINS for l in LANGS] if args.all else \
        [(*p.split("@")[0].split(":"), (p.split("@") + [None])[1]) for p in args.pairs.split(",") if p]
    vendors = {v.split("/")[0] for v in VENDORS}
    for d, l, v in pairs:
        if d not in DOMAINS or l not in LANGS or (v is not None and v not in vendors):
            raise SystemExit(f"unknown pair {d}:{l}@{v}")
    done = {}
    if args.out.exists():
        for line in args.out.read_text(encoding="utf-8").splitlines():
            if line.strip():
                row = json.loads(line)
                done[row["id"]] = row
    todo = [p for p in pairs if done.get(f"{p[0]}-{p[1]}", {}).get("status") != "accepted"]
    token = key()

    def redo(pair):
        row = done.get(f"{pair[0]}-{pair[1]}")
        unread = row and row.get("stage") == "review" and row["review"].get("by") is None
        if args.rejudge and unread:
            return rejudge(row, token)
        fresh = one(pair[0], pair[1], token, pair[2])
        if row:  # 上一次没收的那一份连同它的花费留在 earlier 里，不被新的一份盖掉
            fresh["provenance"]["earlier"] = row["provenance"].get("earlier", []) + [
                {k: row.get(k) for k in ("status", "stage", "review", "attempts")} | {"provenance": {
                    k: v for k, v in row["provenance"].items() if k != "earlier"}}]
        return fresh

    with concurrent.futures.ThreadPoolExecutor(args.lanes) as pool:
        for row in pool.map(redo, todo):
            done[row["id"]] = row
            spent = sum(c.get("cost") or 0 for c in calls_of(row))
            print(json.dumps({"id": row["id"], "status": row["status"], "stage": row.get("stage"),
                              "attempts": [(a["vendor"], a["problems"][:3]) for a in row["provenance"].get("attempts", row.get("attempts", []))],
                              "review": row.get("review"), "cost": round(spent, 4)}, ensure_ascii=False), flush=True)
            args.out.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in done.values()), encoding="utf-8")
    calls = [c for r in done.values() for c in calls_of(r)]
    by_model = {}
    for c in calls:
        slot = by_model.setdefault(c.get("model") or c.get("asked"), {"calls": 0, "cost": 0.0})
        slot["calls"] += 1
        slot["cost"] = round(slot["cost"] + (c.get("cost") or 0), 6)
    summary = {"packs": len(done), "accepted": sum(r["status"] == "accepted" for r in done.values()),
               "calls": len(calls), "cost": round(sum(c.get("cost") or 0 for c in calls), 6), "by_model": by_model,
               "unpriced_calls": sum(c.get("cost") is None for c in calls)}
    args.out.with_suffix(".cost.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
