"""照母语审读的 major 意见改我们自己写的多语文本：改模板源，不改渲染出的某一份（母语审读之后的一步）。

用法（在工作目录 tmp/official-tools-use 下）：
  python3 -I l10n_fix.py locate <审读目录> <输出目录>          找每条意见出自哪份模板源、哪几段
  python3 -I l10n_fix.py propose <输出目录> [--lanes 3]        请非 Anthropic 的型号写成精确的查找/替换对，过硬性检查
  python3 -I l10n_fix.py apply <输出目录>                      把过了检查的对写进模板源
  python3 -I l10n_fix.py rereview <审读目录> <输出目录>        把改过的文本重新渲染，交同一个审读者再读

审读目录是 native_review.py 的输出（<语言>.jsonl 与 major-ours.json）。改的只有 bench/worlds/<世界>/ 下的模板源；
样本里存的参数、oracle 与交代不动。每一对都要过硬性检查（check_pair）：旧串在源里恰好出现一次；新旧两串里的
数字串、{占位符}、反引号片段、规则与条款编号、网址作为多重集完全相同；不改代码块里的内容。规则文档是规则的唯一
出处，所以只许改措辞，不许挪意思。钥匙从 ~/.omne-e2e-key 读进内存，不打印。
"""

import argparse
import ast
import collections
import concurrent.futures
import hashlib
import importlib.util
import json
import pathlib
import re
import sys
import unicodedata

HERE = pathlib.Path(__file__).resolve().parent
WORLDS = HERE.parent / "worlds"


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


NL = _load("otu_need_label", HERE / "need_label.py")
NR = _load("otu_native_review", HERE / "native_review.py")

# 改写用审读同一家的型号；它答不出时换另一家，都不是 Anthropic（构造世界的多语文本由 Claude 写）
WRITER = dict(NR.REVIEWER)
FALLBACK = {"openai": "google/gemini-4-neon", "google": "openai/gpt-6.2-sol", "deepseek": "openai/gpt-6.2-sol"}
SCRIPT = {"zh": r"一-鿿", "ja": r"぀-ヿ一-鿿", "ko": r"가-힯",
          "ru": r"Ѐ-ӿ", "ar": r"؀-ۿ", "fr": r"A-Za-zÀ-ÿŒœ"}
QUOTES = re.compile(r"«\s*([^»]+?)\s*»|“([^”]+)”|「([^」]+)」|『([^』]+)』|‘([^’]+)’|\"([^\"]+)\"")
EXCERPT_CHARS = 9000


# ---- 找模板源 -------------------------------------------------------------------------------------

def sources_of(world, lang):
    """这个世界、这门语言的模板源：<语言>/ 目录下的 .md，名字是这门语言的 .py，和装着这门语言大段文字的多语 .py。"""
    root = WORLDS / world
    out = []
    for path in sorted(root.rglob("*")):
        if "__pycache__" in path.parts or not path.is_file() or path.parent == root and path.name == "README.md":
            continue
        rel = path.relative_to(root)
        if path.suffix in (".md", ".txt") and lang in rel.parts[:-1]:
            out.append(path)
        elif path.suffix == ".py":
            if path.stem == lang or path.stem.endswith(f"_{lang}"):
                out.append(path)
            elif lang != "fr" and len(re.findall(f"[{SCRIPT[lang]}]", path.read_text(encoding="utf-8"))) >= 200:
                out.append(path)
            elif lang == "fr" and re.search(r"[\"']fr[\"']\s*:", path.read_text(encoding="utf-8")):
                out.append(path)
    return out


def segments(path):
    """一份源切成段：.py 是每个字符串常量（隐式拼接的算一个）及它占的行；.md 是每一行。"""
    text = path.read_text(encoding="utf-8")
    if path.suffix != ".py":
        return [(i, i, line) for i, line in enumerate(text.splitlines(), 1) if line.strip()]
    out = []
    for node in ast.walk(ast.parse(text)):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and len(node.value) >= 4:
            out.append((node.lineno, node.end_lineno, node.value))
    return out


def anchors(issues, lang):
    """审读意见里引出来的原文：引号里的，以及（非中文时）意见里这门语言的文字片段。"""
    found = set()
    for issue in issues:
        for groups in QUOTES.findall(issue):
            for g in groups:
                if g and len(g.strip()) >= 3:
                    found.add(g.strip())
        if lang not in ("zh", "ja"):
            for run in re.findall(f"[{SCRIPT[lang]}][{SCRIPT[lang]}\\s'’\\-]{{3,}}", issue):
                if len(run.strip()) >= 4:
                    found.add(run.strip())
    return sorted(found)


def runs(text, lang):
    """渲染出的文字里不带数字的长片段：模板里的原句大多原样在里面（填进去的数字、名字把它们隔开）。"""
    return sorted({r.strip() for r in re.split(r"[\d\n|`*#>{}\[\]()]+", text)
                   if len(r.strip()) >= 12 and re.search(f"[{SCRIPT[lang]}]", r)})


def locate_one(world, lang, finding, rendered, exclude=()):
    """这条意见在哪份源、哪几段：先比命中了几条审读者引出的原文，再比总分（引出的原文命中记 3 分，渲染文字的片段
    命中记 1 分）。一份文档可能由几份源拼成（coding-infra），渲染文字的片段多不等于审读者说的那句在这里。"""
    quoted, pieces = anchors(finding["issues"], lang), runs(rendered, lang)
    best = None
    for path in sources_of(world, lang):
        if str(path.relative_to(WORLDS)) in exclude:
            continue
        segs = segments(path)
        scored = []
        for start, end, value in segs:
            hits_q = [a for a in quoted if a in value]
            hits_r = [p for p in pieces if p in value]
            score = 3 * len(hits_q) + len(hits_r)
            if score:
                scored.append((score, start, end, hits_q))
        total = sum(s[0] for s in scored)
        rank = (len({a for s in scored for a in s[3]}), total)
        if total and (best is None or rank > best[0]):
            best = (rank, path, scored)
    if best is None:
        return None
    (_, total), path, scored = best
    scored.sort(key=lambda s: (-len(s[3]), -s[0], s[1]))
    lines = path.read_text(encoding="utf-8").splitlines()
    spans, size = [], 0
    for score, start, end, _ in scored:
        piece = sum(len(l) + 1 for l in lines[max(0, start - 2):end + 1])
        if spans and size + piece > EXCERPT_CHARS:
            break
        spans.append((max(1, start - 1), min(len(lines), end + 1)))
        size += piece
    spans.sort()
    merged = []
    for a, b in spans:
        if merged and a <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((a, b))
    return {"source": str(path.relative_to(WORLDS)), "score": total, "quoted": quoted,
            "quoted_found": sorted({a for s in scored for a in s[3]}), "windows": merged}


def cmd_locate(args):
    review, out = args.review, args.out
    major = json.loads((review / "major-ours.json").read_text(encoding="utf-8"))
    items = NR.texts(args.labeling, args.distilled, sorted({k.split("/")[1] for k in major}))
    text_of = {key: item for (_, key), item in items.items()}
    plan = []
    for wl, findings in sorted(major.items()):
        world, lang = wl.split("/")
        for finding in findings:
            item = text_of[finding["key"]]
            where = locate_one(world, lang, finding, item["text"])
            plan.append({"world": world, "lang": lang, "file": finding["file"], "key": finding["key"],
                         "issues": finding["issues"], "samples": item["samples"], "rendered": item["text"],
                         "where": where})
    out.mkdir(parents=True, exist_ok=True)
    (out / args.plan).write_text("".join(json.dumps(p, ensure_ascii=False) + "\n" for p in plan), encoding="utf-8")
    located = collections.Counter((p["world"], p["lang"], bool(p["where"])) for p in plan)
    print(json.dumps({"findings": len(plan), "located": sum(1 for p in plan if p["where"]),
                      "not_located": [f"{p['world']}/{p['lang']}:{p['file']}" for p in plan if not p["where"]]},
                     ensure_ascii=False))
    return located


# ---- 硬性检查 -------------------------------------------------------------------------------------

KEPT = {
    "digits": re.compile(r"\d+"),
    "placeholders": re.compile(r"\{[^{}\s]*\}"),
    "backticks": re.compile(r"`[^`\n]*`"),
    "ids": re.compile(r"\b[A-Z][A-Z0-9]*-\d+[A-Za-z0-9]*\b"),
    "urls": re.compile(r"https?://[^\s\"')\]>]+"),
}
FENCE = re.compile(r"```.*?```", re.S)


def check_pair(source, old, new):
    """一对能不能用：旧串在源里恰好一次；五类不许动的东西作为多重集新旧相同；不碰代码块。返回不合格的原因，空表就是收。"""
    bad = []
    if not old or old == new:
        bad.append("empty or unchanged")
        return bad
    count = source.count(old)
    if count != 1:
        bad.append(f"old occurs {count} times in the source")
    for name, pattern in KEPT.items():
        if collections.Counter(pattern.findall(old)) != collections.Counter(pattern.findall(new)):
            bad.append(f"{name} differ: {sorted(pattern.findall(old))} -> {sorted(pattern.findall(new))}")
    if "```" in old or "```" in new:
        bad.append("touches a code fence")
    at = source.find(old)
    if count == 1 and any(m.start() < at + len(old) and at < m.end() for m in FENCE.finditer(source)):
        bad.append("inside a code block")
    return bad


def parses(path, text):
    """改完的 .py 要还能解析，字符串常量的个数不变（引号没被挪）。"""
    if path.suffix != ".py":
        return True
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return False
    before = ast.parse(path.read_text(encoding="utf-8"))
    count = lambda t: sum(isinstance(n, ast.Constant) and isinstance(n.value, str) for n in ast.walk(t))
    return count(tree) == count(before)


# ---- 请型号写查找/替换对 --------------------------------------------------------------------------

LANG_EN = {"zh": "Simplified Chinese", "ja": "Japanese", "ko": "Korean", "fr": "French", "ru": "Russian", "ar": "Arabic"}
SYSTEM = """You fix the wording of localized templates in a test dataset. A native-speaker reviewer flagged problems in
LANGUAGE text that these templates render. You get the reviewer's issues (written in Chinese, quoting the LANGUAGE text),
the rendered documents for context, and excerpts of the template source file. Return exact find/replace pairs against
the source file.

Rules:
- "old" is copied character for character from the source excerpt. It may span lines; in a Python file that includes
  the quotes, indentation and line breaks between implicitly concatenated literals. It must occur exactly once in the
  file, so include enough surrounding words.
- "new" changes wording only. Keep every number, every {placeholder}, every `backticked` span, every rule or section ID
  (like PAY-4, DB-06, CK-2886), every URL and every code block exactly as they are, the same number of times. The
  documents are the only source of the rules: what a rule says, its conditions, thresholds and actions, must not move.
  Only make the LANGUAGE text read naturally so that a native speaker understands it the same way.
- In a Python file keep the literal syntax valid: the same quote characters, escapes and implicit concatenation.
- Keep pairs small: one phrase or one sentence each. Fix every issue you can; skip an issue when fixing it would need a
  different number, ID or meaning, or when its text is not in the excerpt.
- Text that is not LANGUAGE (English identifiers, config keys, commands) stays as it is.

Return one ```json fence and nothing else:
{"pairs": [{"issue": <issue number>, "old": "<exact source text>", "new": "<replacement>"}],
 "skipped": [{"issue": <issue number>, "why": "<one sentence>"}]}"""
RENDERED_CHARS = 2000


def excerpt(path, windows):
    lines = path.read_text(encoding="utf-8").splitlines()
    return "\n…\n".join("\n".join(lines[a - 1:b]) for a, b in windows)


def merged_windows(findings):
    spans = sorted({tuple(w) for f in findings for w in f["where"]["windows"]})
    merged = []
    for a, b in spans:
        if merged and a <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((a, b))
    return merged


def propose_group(group, token):
    """一份源、一门语言的全部意见一次问；答复里的每一对过 check_pair。"""
    source, lang, findings = group["source"], group["lang"], group["findings"]
    path = WORLDS / source
    text = path.read_text(encoding="utf-8")
    issues, number = [], 0
    for f in findings:
        for issue in f["issues"]:
            number += 1
            issues.append(f"{number}. [{f['file']}] {issue}")
    rendered = "\n\n".join(f"### {f['file']} (rendered, first {RENDERED_CHARS} characters)\n{f['rendered'][:RENDERED_CHARS]}"
                           for f in {f['key']: f for f in findings}.values())
    user = (f"Issues:\n" + "\n".join(issues) + f"\n\nRendered documents:\n\n{rendered}\n\n"
            f"Source file {source} (excerpts separated by …):\n```\n{excerpt(path, merged_windows(findings))}\n```")
    system = SYSTEM.replace("LANGUAGE", LANG_EN[lang])
    calls = []
    for model in (WRITER[lang], FALLBACK[WRITER[lang].split("/")[0]]):
        answer, error = NL.ask(model, system, user, token, 16000)
        if error:
            calls.append({"model": model, "error": error})
            continue
        usage = answer.get("usage") or {}
        finish = ((answer.get("choices") or [{}])[0]).get("finish_reason")
        calls.append({"model": answer.get("model", model), "generation": answer.get("id"), "finish": finish,
                      "cost": usage.get("cost")})
        try:
            body = json_of(NL.text_of(answer))
        except ValueError:
            body = None
        if isinstance(body, dict) and isinstance(body.get("pairs"), list) and finish not in ("length", "content_filter"):
            break
        body = None
    pairs = []
    for pair in (body or {}).get("pairs", []):
        old, new = str(pair.get("old", "")), str(pair.get("new", ""))
        problems = check_pair(text, old, new)
        pairs.append({"issue": pair.get("issue"), "old": old, "new": new, "problems": problems})
    return {"source": source, "lang": lang, "keys": [f["key"] for f in findings], "issues": issues, "calls": calls,
            "pairs": pairs, "skipped": (body or {}).get("skipped", []), "answered": body is not None}


def json_of(text):
    for block in reversed(re.findall(r"```(?:json)?\s*\n(.*?)```", text, re.S)):
        try:
            return json.loads(block)
        except ValueError:
            continue
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("no JSON object")
    return json.loads(text[start:end + 1])


def groups_of(plan):
    by = collections.OrderedDict()
    for f in plan:
        by.setdefault((f["where"]["source"], f["lang"]), []).append(f)
    return [{"source": s, "lang": l, "findings": fs} for (s, l), fs in by.items()]


def cmd_propose(args):
    plan = [json.loads(l) for l in (args.out / args.plan).read_text(encoding="utf-8").splitlines() if l.strip()]
    only = set(args.only.read_text().split()) if args.only else None
    plan = [p for p in plan if p["where"] and (only is None or p["key"] in only)]
    done_path = args.out / f"proposals{args.tag}.jsonl"
    done = {}
    if done_path.exists():
        for line in done_path.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            if row["answered"]:
                done[(row["source"], row["lang"])] = row
    todo = [g for g in groups_of(plan) if (g["source"], g["lang"]) not in done]
    token = NL.key()
    with concurrent.futures.ThreadPoolExecutor(args.lanes) as pool:
        for row in pool.map(lambda g: propose_group(g, token), todo):
            done[(row["source"], row["lang"])] = row
            ok = sum(not p["problems"] for p in row["pairs"])
            print(json.dumps({"source": row["source"], "lang": row["lang"], "pairs": len(row["pairs"]), "ok": ok,
                              "skipped": len(row["skipped"]), "cost": round(sum(c.get("cost") or 0 for c in row["calls"]), 4)},
                             ensure_ascii=False), flush=True)
            done_path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in done.values()), encoding="utf-8")


# 判意思的型号：与写的那家不同，也不是 Anthropic；第一家读不出判词就换第二家
JUDGE = {"openai": ("google/gemini-4-neon", "deepseek/deepseek-v4.1-flash"),
         "google": ("openai/gpt-6.2-sol", "deepseek/deepseek-v4.1-flash"),
         "deepseek": ("openai/gpt-6.2-sol", "google/gemini-4-neon")}
VERIFY = """Each pair below is one change to a rules document template written in LANGUAGE. The documents are the only
source of the rules, so a change may improve wording but must not change what a rule says. For each pair decide whether
"old" and "new" state the same thing: the same conditions, the same comparisons (including whether a boundary value is
included), the same quantities, the same actors, deadlines and obligations (must, may, should), the same scope and the
same references. Different wording, word order or register is fine.
Return one ```jsonl fence, one line per pair in order: {"pair": <number>, "same": "yes" or "no", "why": "<one sentence>"}"""


def verdicts_of(text):
    """判词一行一条；pair 写成字符串的也认。"""
    out = {}
    for line in text.splitlines():
        line = line.strip().rstrip(",")
        if not line.startswith("{"):
            continue
        try:
            v = json.loads(line)
            out[int(v.get("pair"))] = v
        except (ValueError, TypeError):
            continue
    return out


def cmd_verify(args):
    """另一家（也不是 Anthropic）判每一对新旧是不是同一个意思；判「否」的不写进源。已有判词（是或否）的对不再问；
    读不出判词时换第二家；原文与收尾原因记进调用记录，好查为什么读不出。"""
    token = NL.key()
    for name in args.files:
        path = args.out / name
        rows = [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]
        for row in rows:
            candidates = [p for p in row["pairs"]
                          if not p["problems"] and (p.get("meaning") or {}).get("same") not in ("yes", "no")]
            if not candidates:
                continue
            writer = next((c["model"] for c in row["calls"] if c.get("generation") and c.get("role") != "verify"),
                          WRITER[row["lang"]])
            user = "\n\n".join(f"Pair {i}:\nold: {p['old']}\nnew: {p['new']}" for i, p in enumerate(candidates, 1))
            system = VERIFY.replace("LANGUAGE", LANG_EN[row["lang"]])
            for judge in JUDGE[writer.split("/")[0]]:
                answer, error = NL.ask(judge, system, user, token, 16000)
                if error:
                    row["calls"].append({"model": judge, "role": "verify", "error": error})
                    continue
                usage = answer.get("usage") or {}
                finish = ((answer.get("choices") or [{}])[0]).get("finish_reason")
                text = NL.text_of(answer)
                verdicts = verdicts_of(text)
                call = {"model": answer.get("model", judge), "generation": answer.get("id"), "role": "verify",
                        "finish": finish, "cost": usage.get("cost")}
                if len(verdicts) < len(candidates):
                    call["unread"] = text[:3000]
                row["calls"].append(call)
                for i, p in enumerate(candidates, 1):
                    v = verdicts.get(i)
                    if v and v.get("same") in ("yes", "no"):
                        p["meaning"] = {"by": judge, "same": v["same"], "why": v.get("why")}
                    else:
                        p["meaning"] = {"by": judge, "same": "unread", "why": finish}
                if all(p["meaning"]["same"] in ("yes", "no") for p in candidates):
                    break
                candidates = [p for p in candidates if p["meaning"]["same"] not in ("yes", "no")]
                user = "\n\n".join(f"Pair {i}:\nold: {p['old']}\nnew: {p['new']}" for i, p in enumerate(candidates, 1))
            done = [p for p in row["pairs"] if p.get("meaning")]
            print(json.dumps({"source": row["source"], "lang": row["lang"], "pairs": len(done),
                              "same": sum(p["meaning"]["same"] == "yes" for p in done),
                              "no": sum(p["meaning"]["same"] == "no" for p in done)}, ensure_ascii=False), flush=True)
            path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")


def cmd_apply(args):
    """按源文件依次写：每一对在写的时候再查一遍（前面的对可能已经改掉了它的旧串）；.py 每写一对就核一次能不能解析。
    只写过了硬性检查、并被另一家判为同一个意思的对。"""
    rows = [json.loads(l) for name in args.files
            for l in (args.out / name).read_text(encoding="utf-8").splitlines() if l.strip()]
    applied, outcome = collections.defaultdict(list), []
    for row in rows:
        path = WORLDS / row["source"]
        for pair in row["pairs"]:
            pair["new"] = unicodedata.normalize("NFC", pair["new"])  # 世界的自检要求文字是 NFC（阿拉伯文的附加符号次序）
            text = path.read_text(encoding="utf-8")
            problems = pair["problems"] or check_pair(text, pair["old"], pair["new"])
            meaning = pair.get("meaning") or {}
            if not problems and meaning.get("same") != "yes":
                problems = [f"meaning not confirmed ({meaning.get('same', 'not verified')}): {meaning.get('why')}"]
            if not problems:
                changed = text.replace(pair["old"], pair["new"], 1)
                if not parses(path, changed):
                    problems = ["breaks the Python source"]
                else:
                    path.write_text(changed, encoding="utf-8")
                    applied[row["source"]].append(pair)
            outcome.append({"source": row["source"], "lang": row["lang"], "issue": pair["issue"],
                            "old": pair["old"], "new": pair["new"], "problems": problems})
    (args.out / "applied.jsonl").write_text("".join(json.dumps(o, ensure_ascii=False) + "\n" for o in outcome),
                                            encoding="utf-8")
    print(json.dumps({"pairs": len(outcome), "applied": sum(not o["problems"] for o in outcome),
                      "files": sorted(applied)}, ensure_ascii=False))


# ---- 改完之后：重建回放、重新审读 -----------------------------------------------------------------

VENVS = pathlib.Path.home() / ".cache/otu/venvs"
RENDER = r"""
import importlib.util, json, pathlib, sys, tempfile, shutil
world_name, jobs = sys.argv[1], json.loads(sys.stdin.read())
spec = importlib.util.spec_from_file_location("world_" + world_name, pathlib.Path(sys.argv[2]) / world_name / "world.py")
world = importlib.util.module_from_spec(spec); spec.loader.exec_module(world)
out = {}
for job in jobs:
    root = pathlib.Path(tempfile.mkdtemp(prefix="otu-l10n-"))
    try:
        world.build(job["sample"], root / "state", root / "workspace")
        for rel in job["files"]:
            if rel == "request":
                made = world._gen().generate(job["sample"]["world"]["params"]) if hasattr(world, "_gen") else world._made(job["sample"])
                text = made["request"]
                out[job["key"]] = text["text"] if isinstance(text, dict) else text
            else:
                out[job["key"]] = (root / "workspace" / rel).read_text(encoding="utf-8")
    finally:
        shutil.rmtree(root, ignore_errors=True)
print(json.dumps(out, ensure_ascii=False))
"""


def touched(out):
    """有一对写进了源的那些组里的意见。"""
    applied = [json.loads(l) for l in (out / "applied.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    sources = {(a["source"], a["lang"]) for a in applied if not a["problems"]}
    plan = [json.loads(l) for l in (out / "plan.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    return [p for p in plan if p["where"] and (p["where"]["source"], p["lang"]) in sources]


def samples_by_id(selection):
    return {s["id"]: s for s in (json.loads(l) for l in selection.read_text(encoding="utf-8").splitlines() if l.strip())}


def cmd_check(args):
    """每个改过的（世界, 语言）取一条样本，用世界的 build 重建、照 validate.py 回放到 d = 0。"""
    import subprocess
    found = samples_by_id(args.selection)
    picked = {}
    for p in touched(args.out):
        picked.setdefault((p["world"], p["lang"]), found[p["samples"][0]])
    results = []
    for (world, lang), sample in sorted(picked.items()):
        tmp = args.out / "check" / f"{world}.{lang}.jsonl"
        tmp.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_text(json.dumps(sample, ensure_ascii=False) + "\n", encoding="utf-8")
        verdicts = tmp.with_suffix(".validate.jsonl")
        done = subprocess.run([str(VENVS / world / "bin/python"), "-I", str(HERE / "validate.py"), world, str(tmp),
                               str(verdicts)], capture_output=True, text=True, timeout=3600)
        row = json.loads(verdicts.read_text(encoding="utf-8").splitlines()[0]) if verdicts.exists() else {
            "id": sample["id"], "ok": False, "reason": done.stderr[-300:]}
        results.append({"world": world, "lang": lang, "id": row["id"], "ok": row["ok"], "reason": row.get("reason"),
                        "d0": row.get("d0"), "d_end": (row.get("curve") or [None])[-1]})
        print(json.dumps(results[-1], ensure_ascii=False), flush=True)
    (args.out / "check.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in results),
                                          encoding="utf-8")


def cmd_rereview(args):
    """改过的文本重新渲染（文档照世界的 build，交代照生成器），交同一个审读者、用同一份提示再读一遍。"""
    import subprocess
    found = samples_by_id(args.selection)
    findings = touched(args.out)
    rendered = {}
    for world in sorted({p["world"] for p in findings}):
        jobs = [{"key": p["key"], "sample": found[p["samples"][0]], "files": [p["file"]]} for p in findings if p["world"] == world]
        done = subprocess.run([str(VENVS / world / "bin/python"), "-I", "-c", RENDER, world, str(WORLDS)],
                              input=json.dumps(jobs, ensure_ascii=False), capture_output=True, text=True, timeout=3600)
        if done.returncode != 0:
            raise SystemExit(f"render {world}: {done.stderr[-500:]}")
        rendered.update(json.loads(done.stdout))
    items = collections.defaultdict(list)
    for p in findings:
        text = rendered[p["key"]] if p["file"] == "request" else rendered[p["key"]][:NR.DOC_CHARS]
        key = hashlib.sha256(f"{p['lang']}\0{text}".encode()).hexdigest()[:16]
        items[p["lang"]].append({"key": key, "old_key": p["key"], "world": p["world"], "file": p["file"],
                                 "kind": p["file"], "text": text, "unchanged": key == p["key"]})
    token = NL.key()
    rows, cost = [], 0.0
    for lang, batch_items in sorted(items.items()):
        for batch in NR.batches(batch_items, 24000):
            got = NR.review(lang, batch, token, 16000)
            meta = got.get("meta") or {}
            cost += (meta.get("cost") or 0) + ((meta.get("first_try") or {}).get("cost") or 0)
            if "rows" not in got:
                rows += [{**{k: it[k] for k in ("old_key", "world", "file", "unchanged")}, "lang": lang, "severity": "error",
                          "issues": [got["error"]]} for it in batch]
                continue
            by_key = {it["key"]: it for it in batch}
            for row in got["rows"]:
                it = by_key[row["key"]]
                rows.append({"lang": lang, "world": it["world"], "file": it["file"], "old_key": it["old_key"],
                             "new_key": row["key"], "unchanged": it["unchanged"], "severity": row.get("severity"),
                             "issues": row.get("issues"), "reviewer": meta.get("model")})
    (args.out / "rereview.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
    after = collections.Counter((r["world"], r["lang"], r["severity"]) for r in rows)
    print(json.dumps({"rereviewed": len(rows), "cost": round(cost, 4),
                      "after": {f"{w}/{l}": {s: n for (w2, l2, s), n in after.items() if (w2, l2) == (w, l)}
                                for w, l in sorted({(r["world"], r["lang"]) for r in rows})}}, ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("locate")
    p.add_argument("review", type=pathlib.Path)
    p.add_argument("out", type=pathlib.Path)
    p.add_argument("--plan", default="plan.jsonl", help="plan file to write in <out>")
    p.add_argument("--labeling", type=pathlib.Path, default=pathlib.Path("labeling"))
    p.add_argument("--distilled", type=pathlib.Path, default=pathlib.Path("distill-out/official-tools-use"))
    p = sub.add_parser("propose")
    p.add_argument("out", type=pathlib.Path)
    p.add_argument("--lanes", type=int, default=3)
    p.add_argument("--plan", default="plan.jsonl", help="plan file in <out>")
    p.add_argument("--only", type=pathlib.Path, help="file of finding keys to propose (one per line)")
    p.add_argument("--tag", default="", help="suffix of the proposals file, e.g. 2 for proposals2.jsonl")
    for name in ("verify", "apply"):
        p = sub.add_parser(name)
        p.add_argument("out", type=pathlib.Path)
        p.add_argument("files", nargs="*", default=["proposals.jsonl"], help="proposal files in <out>, in order")
    for name in ("check", "rereview"):
        p = sub.add_parser(name)
        p.add_argument("out", type=pathlib.Path)
        p.add_argument("--selection", type=pathlib.Path, default=pathlib.Path("selected/all-r14.jsonl"))
    args = ap.parse_args()
    {"locate": cmd_locate, "propose": cmd_propose, "verify": cmd_verify, "apply": cmd_apply, "check": cmd_check,
     "rereview": cmd_rereview}[args.cmd](args)


if __name__ == "__main__":
    main()
