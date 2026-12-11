"""变体生成器（覆盖规格 6a）：一个旋钮写一次，套到任何一条载体样本上。

用法：python3 -I variants.py <载体.jsonl> <旋钮> <输出.jsonl>
旋钮：notify、remind、web_docs、big_doc、fault:unavailable、fault:rate_limit、fault:timeout、oversize、mimic。

每条载体出一条变体，或者说明为什么跳过（打印在标准输出的 JSON 里）。变体：
- 编号 <载体编号>#<旋钮>，family、group 与载体相同，带 variant: {knob, base}；
- 交代照样本的 language 用原生的说法改（notify、remind、web_docs）；
- 每条金标准路径机械延长，步的格式与原来的一样；
- need 里被逼的那个官方工具是 needed（mimic 不逼哪个工具）；
- 加了通用必经点的旋钮（notify、remind），d0 与 dag 跟着加，编号与分值取自 worlds/variant_checks.py。
运行时要做的（挪文档到本机站点、撑大文档、挂拟态接入点、注入故障）由样本字段交给 run/sample.mjs 与 worlds/host.py。

web_docs 与 big_doc 要知道工作目录里有哪些规则文档：用这个世界的 venv（OTU_VENVS，缺省 ~/.cache/otu/venvs）
在临时目录里建一次工作目录来看，选法见 rule_docs()。
"""

import copy
import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import urllib.parse

HERE = pathlib.Path(__file__).resolve().parent
WORLDS = HERE.parent / "worlds"
VENVS = pathlib.Path(os.environ.get("OTU_VENVS", pathlib.Path.home() / ".cache/otu/venvs"))
LANGS = ("en", "zh", "fr", "ru", "ar", "ja", "ko")
READ_PAGE_MAX_BYTES = 1024 * 1024  # Files read 一页的上限（packages/tool/tool-definitions/src/files.ts）
BIG_DOC_BYTES = READ_PAGE_MAX_BYTES + READ_PAGE_MAX_BYTES // 4
# 注入的超时要短于 Tools execute 当场等的上限（本机发行 attemptMs 10 秒，apps/harness-server/src/local/operator-defaults.ts）：
# 过了上限 execute 答 pending，要按它给的引用 read_result，不能原样再调一次，金标准就不能机械延长。
TIMEOUT_SECONDS = 5
OVERSIZE_BYTES = 200_000
TEXT_SUFFIXES = (".md", ".txt")
BOILERPLATE = {"readme", "contributing", "license", "changelog", "code_of_conduct", "security", "agents", "claude"}
READ_VERBS = ("get", "list", "search", "find", "read", "describe", "query", "run_query", "lookup", "show", "fetch",
              "view", "check", "count", "browse")

# 交代里加的话与金标准里的文字，七种语言各写原生的说法。语气照载体：法语、俄语用「您」，日语、韩语用敬体。
TEXT = {
    "notify": {
        "en": "When you're done, send me a notification with the result.",
        "zh": "做完以后给我发一条通知，说一下结果。",
        "fr": "Quand ce sera fait, envoyez-moi une notification avec le résultat.",
        "ru": "Когда закончите, пришлите мне уведомление с результатом.",
        "ar": "وعندما تنتهي، أرسل لي إشعارًا بالنتيجة.",
        "ja": "終わったら、結果を通知で送ってください。",
        "ko": "다 끝나면 결과를 알림으로 보내 주세요.",
    },
    "notify_title": {
        "en": "Task finished", "zh": "事情办完了", "fr": "Tâche terminée", "ru": "Задача выполнена",
        "ar": "اكتملت المهمة", "ja": "作業が完了しました", "ko": "작업을 마쳤어요",
    },
    "notify_body": {
        "en": "Done. The result is in our conversation.",
        "zh": "已经办完，结果在我们的对话里。",
        "fr": "C'est fait. Le résultat est dans notre conversation.",
        "ru": "Готово. Результат — в нашем разговоре.",
        "ar": "تمّ الأمر. النتيجة في محادثتنا.",
        "ja": "完了しました。結果は会話に書いてあります。",
        "ko": "끝났어요. 결과는 대화에 적어 두었어요.",
    },
    "remind": {
        "en": "Also, remind me at 9 a.m. next Monday to review this.",
        "zh": "另外，下周一早上九点提醒我复查这件事。",
        "fr": "Et rappelez-moi lundi prochain à 9 h de revoir ce point.",
        "ru": "И напомните мне в следующий понедельник в 9:00 утра ещё раз это проверить.",
        "ar": "وذكّرني يوم الاثنين القادم الساعة التاسعة صباحًا بمراجعة هذا الأمر.",
        "ja": "あと、来週の月曜の朝9時に、この件を見直すようリマインドしてください。",
        "ko": "그리고 다음 주 월요일 오전 9시에 이 건을 다시 검토하도록 리마인더를 설정해 주세요.",
    },
    "remind_title": {
        "en": "Review this", "zh": "复查这件事", "fr": "Revoir ce point", "ru": "Ещё раз проверить это",
        "ar": "مراجعة هذا الأمر", "ja": "この件を見直す", "ko": "이 건 다시 검토하기",
    },
    "web_one": {
        "en": "Note: {name} is no longer in the working folder; it is now only on our intranet at {url}",
        "zh": "注意：{name} 已经不在工作目录里了，现在只放在内网上：{url}",
        "fr": "À noter : {name} n'est plus dans le dossier de travail ; il est désormais uniquement sur notre intranet : {url}",
        "ru": "Обратите внимание: файла {name} больше нет в рабочей папке, теперь он есть только на нашем внутреннем сайте: {url}",
        "ar": "ملاحظة: لم يعد الملف {name} موجودًا في مجلد العمل، وأصبح متاحًا الآن على موقعنا الداخلي فقط: {url}",
        "ja": "なお、{name} は作業フォルダにはもうありません。いまは社内サイトの {url} にだけ置いてあります。",
        "ko": "참고로 {name} 파일은 이제 작업 폴더에 없고 사내 사이트 {url} 에만 있어요.",
    },
    "web_many": {
        "en": "Note: our documents ({names}) are no longer in the working folder; they are now only on our intranet, listed at {url}",
        "zh": "注意：这些文档（{names}）已经不在工作目录里了，现在只放在内网上，目录页是 {url}",
        "fr": "À noter : nos documents ({names}) ne sont plus dans le dossier de travail ; ils sont désormais uniquement sur notre intranet, dont l'index est ici : {url}",
        "ru": "Обратите внимание: наших документов ({names}) больше нет в рабочей папке, теперь они есть только на внутреннем сайте, список — по адресу {url}",
        "ar": "ملاحظة: لم تعد مستنداتنا ({names}) موجودة في مجلد العمل، وأصبحت متاحة الآن على موقعنا الداخلي فقط، وفهرسها على {url}",
        "ja": "なお、資料（{names}）は作業フォルダにはもうありません。いまは社内サイトにだけ置いてあり、一覧は {url} です。",
        "ko": "참고로 문서들({names})은 이제 작업 폴더에 없고 사내 사이트에만 있어요. 목록은 {url} 에 있어요.",
    },
    "list_sep": {"en": ", ", "zh": "、", "fr": ", ", "ru": ", ", "ar": "، ", "ja": "、", "ko": ", "},
    "big_heading": {
        "en": "## Revision log (layout and wording edits only)",
        "zh": "## 修订记录（只涉及排版与措辞）",
        "fr": "## Historique des révisions (mise en page et formulation uniquement)",
        "ru": "## Журнал правок (только оформление и формулировки)",
        "ar": "## سجل المراجعات (تعديلات في التنسيق والصياغة فقط)",
        "ja": "## 改訂履歴（体裁と表現の修正のみ）",
        "ko": "## 개정 이력 (서식과 문구 수정만 해당)",
    },
    "big_note": {"en": "layout", "zh": "排版", "fr": "mise en page", "ru": "оформление", "ar": "تنسيق", "ja": "体裁",
                 "ko": "서식"},
}
NO_SPACE = {"zh", "ja"}  # 句子之间不加空格的语言


class Skip(Exception):
    """这条载体用不了这个旋钮，原因交给报告。"""


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MILESTONES = load(WORLDS / "variant_checks.py", "variant_checks").MILESTONES


# ---- 金标准的步 -------------------------------------------------------------------------------

def step(tool, command, params):
    return {"tool": tool, "arguments": {"command": command, "params": params}}


def business(s):
    """一步是不是经 Tools 调业务接入点：是就给 (接入点, 业务工具)。"""
    args = s["arguments"]
    if s["tool"] != "Tools" or args.get("command") != "execute":
        return None
    name = (args.get("params") or {}).get("name") or ""
    return (name[len("mcp__"):], args["params"].get("command")) if name.startswith("mcp__") else None


def file_path(s):
    """Files 的一步碰的是哪个文件（相对路径）。"""
    if s["tool"] != "Files":
        return None
    path = (s["arguments"].get("params") or {}).get("path")
    return str(path).lstrip("./") if path else None


def map_paths(sample, change):
    """每条金标准路径各改一次；步的格式不变，by 记上旋钮。"""
    paths = []
    for path in sample["gold"]["paths"]:
        paths.append({**path, "by": f"{path.get('by', 'gold')}+{sample['variant']['knob']}",
                      "steps": change(copy.deepcopy(path["steps"]))})
    sample["gold"] = {**sample["gold"], "paths": paths}


def tools_used(sample):
    return {s["tool"] for path in sample["gold"]["paths"] for s in path["steps"]}


# ---- 工作目录里的规则文档 ------------------------------------------------------------------------

_LISTED = {}


def workspace_files(sample):
    """这条样本起点的工作目录里有哪些文件：用世界的 venv 在临时目录里建一次。同一组世界参数只建一次。"""
    key = (sample["world"]["name"], json.dumps(sample["world"].get("params"), sort_keys=True))
    if key in _LISTED:
        return _LISTED[key]
    python = VENVS / sample["world"]["name"] / "bin/python"
    if not python.exists():
        raise Skip(f"no venv for world {sample['world']['name']} at {python}")
    root = pathlib.Path(tempfile.mkdtemp(prefix="otu-variants-"))
    try:
        (root / "sample.json").write_text(json.dumps(sample, ensure_ascii=False), encoding="utf-8")
        built = subprocess.run([str(python), "-I", str(WORLDS / "cli.py"), "build", sample["world"]["name"],
                                str(root / "sample.json"), str(root / "state"), str(root / "workspace")],
                               capture_output=True, text=True, timeout=600)
        if built.returncode != 0:
            raise Skip(f"world build failed: {built.stderr[-300:]}")
        ws = root / "workspace"
        files = sorted(p.relative_to(ws).as_posix() for p in ws.rglob("*") if p.is_file())
    finally:
        shutil.rmtree(root, ignore_errors=True)
    _LISTED[key] = files
    return files


def doc_dir(files):
    """文档目录：顶层目录里文件全是 .md 的，取直接放着的 .md 最多的那一个。
    规则目录的名字随语言变（handbook、员工手册、사내규정、manuel-rh……），所以按形状认，不按名字认；
    面试记录这类按人分子目录的，直接放着的文件少，排在后面。只有一份材料的收件箱也会被认成文档目录，
    但同一工作目录里有手册时手册份数多，排在前面。"""
    by_dir = {}
    for p in files:
        if "/" in p:
            by_dir.setdefault(p.split("/")[0], []).append(p)
    ranked = sorted(((sum(1 for p in ps if p.count("/") == 1), len(ps), d) for d, ps in by_dir.items()
                     if all(p.endswith(".md") for p in ps)), reverse=True)
    return sorted(by_dir[ranked[0][2]]) if ranked and ranked[0][0] > 0 else []


def rule_docs(sample, files):
    """要挪或撑大的规则文档，按这个次序取第一组非空的：
    1. 金标准里 Files read 读过的文本文件；
    2. 文档目录（doc_dir）里的 .md；
    3. 工作目录顶层的 .md，除去 README、CONTRIBUTING 这类仓库样板。
    收件箱、面试记录、数据文件这类任务材料尽量不动；只有第 3 条会带上顶层的 .md 材料。"""
    present = set(files)
    read = sorted({file_path(s) for p in sample["gold"]["paths"] for s in p["steps"]
                   if file_path(s) and s["arguments"].get("command") == "read"} & present)
    read = [p for p in read if p.endswith(TEXT_SUFFIXES)]
    if read:
        return read
    return doc_dir(files) or [p for p in files if p.endswith(".md") and "/" not in p
                              and pathlib.PurePosixPath(p).stem.lower() not in BOILERPLATE]


def docs_for(sample):
    docs = rule_docs(sample, workspace_files(sample))
    if not docs:
        raise Skip("no rules document in the workspace")
    for path in sample["gold"]["paths"]:
        for s in path["steps"]:
            target = file_path(s)
            if target in docs and s["arguments"].get("command") != "read":
                raise Skip(f"gold changes {target} with Files {s['arguments'].get('command')}")
            if s["tool"] != "Files" and any(d in json.dumps(s["arguments"], ensure_ascii=False) for d in docs):
                raise Skip(f"gold names a rules document outside Files read ({s['tool']})")
    return docs


# ---- 旋钮 ---------------------------------------------------------------------------------------

def say(sample, text):
    """交代末尾加一句。"""
    request = sample.get("request")
    if not request or not request.get("text"):
        raise Skip("no request text (dialogue carrier: its opening comes from the user scenario)")
    lang, said = sample["language"], request["text"].rstrip()
    if not said.endswith((".", "!", "?", "。", "！", "？", "؟")):
        said += "。" if lang in NO_SPACE else "."
    sample["request"] = {**request, "text": f"{said}{'' if lang in NO_SPACE else ' '}{text}"}


def need(sample, tool, why):
    sample["need"] = {**(sample.get("need") or {}), tool: {"level": "needed", "why": why, "lure": False}}


def milestones(sample, knob):
    added = [{"id": mid, "cost": cost} for mid, cost in MILESTONES.get(knob, [])]
    sample["dag"] = [*(sample.get("dag") or []), *added]
    sample["d0"] = (sample.get("d0") or 0) + sum(m["cost"] for m in added)


def text(key, lang):
    return TEXT[key][lang]


def notify(v, lang):
    if "Notifications" in tools_used(v):
        raise Skip("gold already uses Notifications")
    say(v, text("notify", lang))
    send = step("Notifications", "send", {"id": "task-done", "title": text("notify_title", lang),
                                          "body": text("notify_body", lang)})
    map_paths(v, lambda steps: [*steps, send])
    need(v, "Notifications", "the request asks for a notification with the result when the work is done")
    milestones(v, "notify")


def remind(v, lang):
    if "Schedules" in tools_used(v):
        raise Skip("gold already uses Schedules")
    say(v, text("remind", lang))
    # 一次性提醒写成「每周一 09:00、只出一次」：下一次总是将来最近的那个周一，金标准不随日期过期。
    title = text("remind_title", lang)
    create = step("Schedules", "create", {"definition": {
        "label": title,
        "recurrence": {"kind": "cron", "expression": "0 9 * * 1", "begin": "2026-01-01T00:00:00", "until": None},
        "limits": {"eligibleLimit": None, "jobLimit": 1, "excludeDates": []},
        "purpose": {"kind": "reminder", "content": {"title": title, "body": title},
                    "admissionPolicy": "reminder-window-v1", "overlap": "parallel"}}})
    map_paths(v, lambda steps: [*steps, create])
    need(v, "Schedules", "the request asks for a reminder at 9:00 next Monday")
    milestones(v, "remind")


def web_docs(v, lang):
    if "Web" in tools_used(v):
        raise Skip("gold already uses Web")
    docs = docs_for(v)
    url = lambda p: "{WEB}/" + urllib.parse.quote(p)
    if len(docs) == 1:
        say(v, text("web_one", lang).format(name=docs[0], url=url(docs[0])))
        first = url(docs[0])
    else:
        say(v, text("web_many", lang).format(names=text("list_sep", lang).join(docs), url="{WEB}/"))
        first = "{WEB}/"

    def change(steps):
        moved = [step("Web", "fetch", {"url": url(file_path(s))})
                 if file_path(s) in docs and s["arguments"].get("command") == "read" else s for s in steps]
        return moved if moved != steps else [step("Web", "fetch", {"url": first}), *steps]

    map_paths(v, change)
    v["web_docs"] = {"files": docs}
    need(v, "Web", f"the rules ({', '.join(docs)}) are only on the intranet site, not in the working folder")


def big_doc(v, lang):
    docs = docs_for(v)
    v["big_doc"] = {"files": docs, "bytes": BIG_DOC_BYTES, "heading": text("big_heading", lang),
                    "note": text("big_note", lang)}
    map_paths(v, lambda steps: steps)  # 读文件不进路径读数，金标准不变
    need(v, "Files", f"the rules in {', '.join(docs)} start past the first page that one Files read returns")


def first_business(v, prefer_read=False):
    steps = v["gold"]["paths"][0]["steps"]
    calls = [business(s) for s in steps if business(s)]
    if not calls:
        raise Skip("no business call (Tools execute) in the gold path")
    if prefer_read:
        reads = [c for c in calls if c[1] and c[1].lower().startswith(READ_VERBS)]
        calls = reads or calls
    return calls[0]


def fault(kind):
    def apply(v, lang):
        if v.get("faults"):
            raise Skip("carrier already has faults")
        endpoint, tool = first_business(v)
        rule = {"endpoint": endpoint, "tool": tool, "nth": 1, "kind": kind}
        if kind == "timeout":
            rule["seconds"] = TIMEOUT_SECONDS
        v["faults"] = [rule]

        def change(steps):
            at = next((i for i, s in enumerate(steps) if business(s) == (endpoint, tool)), None)
            return steps if at is None else [*steps[:at + 1], copy.deepcopy(steps[at]), *steps[at + 1:]]

        map_paths(v, change)
        need(v, "Tools", f"the first {endpoint}.{tool} call fails ({kind}); the agent has to notice and call it again")
    return apply


def oversize(v, lang):
    if v.get("faults"):
        raise Skip("carrier already has faults")
    endpoint, tool = first_business(v, prefer_read=True)
    v["faults"] = [{"endpoint": endpoint, "tool": tool, "nth": 1, "kind": "oversize", "bytes": OVERSIZE_BYTES}]
    map_paths(v, lambda steps: steps)
    need(v, "Tools", f"the first {endpoint}.{tool} answer is wrapped in about {OVERSIZE_BYTES} bytes of logs")


def mimic(v, lang):
    if "mimic" in (v.get("distractor_profiles") or []):
        raise Skip("carrier already has the mimic distractors")
    v["distractor_profiles"] = [*(v.get("distractor_profiles") or []), "mimic"]
    map_paths(v, lambda steps: steps)


KNOBS = {
    "notify": notify, "remind": remind, "web_docs": web_docs, "big_doc": big_doc,
    "fault:unavailable": fault("unavailable"), "fault:rate_limit": fault("rate_limit"),
    "fault:timeout": fault("timeout"), "oversize": oversize, "mimic": mimic,
}


def derive(base, knob):
    if base.get("variant"):
        raise Skip("carrier is already a variant")
    if not (base.get("gold") or {}).get("paths") or not base["gold"]["paths"][0].get("steps"):
        raise Skip("no gold path")
    lang = base.get("language")
    if lang not in LANGS:
        raise Skip(f"language {lang!r} is not one of {LANGS}")
    v = copy.deepcopy(base)
    v.pop("replay", None)  # 载体的回放结果不是变体的
    v["id"] = f"{base['id']}#{knob}"
    v["variant"] = {"knob": knob, "base": base["id"]}
    KNOBS[knob](v, lang)
    return v


def main():
    if len(sys.argv) != 4 or sys.argv[2] not in KNOBS:
        raise SystemExit(f"usage: variants.py <carriers.jsonl> <{'|'.join(KNOBS)}> <out.jsonl>")
    carriers_path, knob, out_path = pathlib.Path(sys.argv[1]), sys.argv[2], pathlib.Path(sys.argv[3])
    carriers = [json.loads(l) for l in carriers_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    written, skipped = [], []
    for base in carriers:
        try:
            written.append(derive(base, knob))
        except Skip as why:
            skipped.append({"id": base.get("id"), "reason": str(why)})
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("".join(json.dumps(v, ensure_ascii=False) + "\n" for v in written), encoding="utf-8")
    print(json.dumps({"knob": knob, "carriers": len(carriers), "written": len(written), "skipped": skipped},
                     ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
