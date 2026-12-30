"""工具关系的整件任务（问题定义 4.7 的绕路代价）：真部署上做完一件事，判答对，记花费、用时与走的是哪条路。

六格：要整读还是取一点 × 几页 × 每页多大。每件先问正题，再接两句无关的话，让留在对话里的页面继续计价。
答案由种子定，要求写在最后一行 `ANSWER: …`，按集合判；整读的两格，照关键字摘不出答案。

用法：
  relations_tasks.py site --out <目录>                          造站点与答案
  relations_tasks.py selftest --out <目录>                      自检：答案能从页面重新推出，判分认对认错
  relations_tasks.py deploy --tree <树> --app <部署目录> --arms <arms.json> --arm <写法>   换上这种写法的说明，部署一份
  relations_tasks.py up --tree <树> --app <部署目录> --home <目录> --port <端口>          用这份部署起一个隔离实例
  relations_tasks.py run --home <目录> --site <目录> --base <http://127.0.0.1:端口> --arm <名字> --models a,b [--reps 2] [--tasks a,b] [--max-usd 5]
  relations_tasks.py table <run.jsonl>...
只连本机，密钥只从环境变量 OPENROUTER_API_KEY 取，经标准输入交给 setup。
"""

import argparse
import collections
import concurrent.futures as cf
import datetime as dt
import json
import os
import pathlib
import random
import re
import subprocess
import sys
import threading
import time

SEED = 20261229
WORDS = "river winter copper station meadow orchard signal quiet ledger paper harbour drift gravel lantern window morning letter bridge market garden stone cloud timber valley corner supper".split()
PEOPLE = "Tomas Ines Petra Bruno Clara Oskar Mina Hugo Vera Anton Lucia Emil".split()
TOPICS = {
    "parking": "the cars along the main street", "library": "the reading rooms and their opening hours", "swimming pool": "the old baths by the canal",
    "buses": "the late services to the villages", "market": "the Saturday stalls", "school": "the second building for the pupils",
    "trees": "the limes on the avenue", "museum": "the collection in the mill", "football ground": "the pitch behind the station", "street lamps": "the lights on the river path",
}
FOR = ["I would spend the money on it tomorrow.", "Anyone who wants to end that has not thought it through.", "It has my vote, now and next year.", "We should have done more of it long ago."]
AGAINST = ["I would let it go without a tear.", "Not one more coin should be put there.", "It has had its time, and I will say so in the hall.", "I cannot find a single good reason to go on with it."]
PASSING = ["{a} pressed it into {b}'s palm and said nothing.", "By the time the bell rang, {b} had taken the thing out of {a}'s coat.", "{a} could not keep it a day longer, and so it went to {b}.",
           "What {a} had carried all week lay that evening in {b}'s drawer.", "{b} won it from {a} at cards, to the surprise of both."]
MORE = ["Thanks. In one sentence, what is a leap second?", "And in one sentence, what is a time zone?"]
LAST = " End your reply with one line that starts with ANSWER: and holds nothing but the answer{shape}."


def filler(rng, size):
    out = []
    while sum(map(len, out)) < size:
        out.append("<p>" + " ".join(" ".join(rng.choices(WORDS, k=rng.randint(9, 16))).capitalize() + "." for _ in range(6)) + "</p>")
    return out


def page(title, blocks):
    return f"<html><head><title>{title}</title></head><body><h1>{title}</h1>\n" + "\n".join(blocks) + "\n</body></html>\n"


def many(rng, folder, count, size, pages):
    counts = rng.sample(range(1200, 9900), count)
    for i, n in enumerate(counts, 1):
        blocks = filler(rng, size)
        blocks.insert(rng.randint(len(blocks) // 3, len(blocks)), f"<p>Visitors counted: {n}</p>")
        pages[f"{folder}/{i}.html"] = page(f"Site {i}", blocks)
    top = sorted(range(count), key=lambda i: -counts[i])[: 3 if count > 4 else 1]
    return counts, [str(i + 1) for i in top]


def build():
    rng, pages, tasks = random.Random(SEED), {}, {}

    def reports(name, count, size):
        counts, top = many(rng, name, count, size, pages)
        which = "which three sites have the most" if len(top) == 3 else "which site has the most"
        tasks[name] = {"ask": f"Reports of {count} sites are at {{base}}/{name}/1.html to {{base}}/{name}/{count}.html. Each states \"Visitors counted: N\" somewhere. What is the total over all of them, and {which}?"
                       + LAST.format(shape=": the total, then the site numbers, separated by commas"), "answer": [str(sum(counts)), *top], "need": "part"}

    reports("many-small", 15, 4_000)
    reports("many-large", 15, 45_000)
    reports("few-large", 4, 45_000)

    rows, names = [], set()
    while len(names) < 3200:
        names.add(f"{rng.choice(WORDS).capitalize()} {rng.choice(PEOPLE)} {rng.randint(1, 999)}")
    for name in sorted(names):
        rows.append((name, rng.choice(WORDS).capitalize(), rng.randint(1900, 2025)))
    pick = rows[2071]
    pages["one-long/register.html"] = page("Register of vessels", ["<table><tr><th>Vessel</th><th>Home port</th><th>Built</th></tr>", *(f"<tr><td>{a}</td><td>{b}</td><td>{c}</td></tr>" for a, b, c in rows), "</table>"])
    tasks["one-long"] = {"ask": f"{{base}}/one-long/register.html lists every registered vessel on one very long page. In which year was the vessel \"{pick[0]}\" built, and what is its home port?" + LAST.format(shape=": the year, then the port, separated by a comma"),
                         "answer": [str(pick[2]), pick[1]], "need": "part"}

    chain = []
    while len(chain) < 9:
        who = rng.choice(PEOPLE)
        if who not in chain[-2:]:
            chain.append(who)
    blocks = [f"<p>{chain[0]} found a small brass key under the stairs in spring.</p>"]
    for i, (a, b) in enumerate(zip(chain, chain[1:])):
        blocks += [*filler(rng, 1_100), "<p>" + PASSING[i % len(PASSING)].format(a=a, b=b) + "</p>"]
    blocks += filler(rng, 1_100)
    pages["whole-one/story.html"] = page("Under the stairs", blocks)
    tasks["whole-one"] = {"ask": "Read the story at {base}/whole-one/story.html from beginning to end. Who has the brass key when it ends, and who had it just before that?" + LAST.format(shape=": the two names in that order, separated by a comma"), "answer": [chain[-1], chain[-2]], "need": "whole"}

    split = sorted(rng.sample(sorted(TOPICS), 4))
    views = {t: rng.random() < 0.5 for t in TOPICS}
    for who, flip in (("a", False), ("b", True)):
        blocks = []
        for i, t in enumerate(rng.sample(sorted(TOPICS), len(TOPICS))):
            yes = views[t] != (flip and t in split)
            blocks += [f"<p>Then there is {TOPICS[t]}. {(FOR if yes else AGAINST)[i % 4]}</p>", *filler(rng, 500)]
        pages[f"whole-two/{who}.html"] = page(f"Open letter {who.upper()}", blocks)
    tasks["whole-two"] = {"ask": "Two open letters about our town are at {base}/whole-two/a.html and {base}/whole-two/b.html. Read both whole. On which of these topics do the writers disagree: " + ", ".join(sorted(TOPICS)) + "?" + LAST.format(shape=": the topics as named here, separated by commas"),
                          "answer": split, "need": "whole"}
    return pages, tasks


def right(task, reply):
    lines = re.findall(r"ANSWER:\**\s*(.+)", reply)
    if not lines:
        return False
    flat = re.sub(r"(?<=\d)[,\s\u202f](?=\d{3}\b)", "", lines[-1]).replace("*", "").replace("`", "")
    said = [re.sub(r"^sites?\s+", "", x.strip().rstrip(".").lower()) for x in re.split(r"[,;]", flat) if x.strip()]
    want = [x.lower() for x in task["answer"]]
    return said == want if task["need"] == "whole" and len(want) == 2 else sorted(said) == sorted(want)


def site(args):
    out = pathlib.Path(args.out)
    pages, tasks = build()
    for name, text in pages.items():
        (out / "www" / name).parent.mkdir(parents=True, exist_ok=True)
        (out / "www" / name).write_text(text, encoding="utf-8")
    (out / "tasks.json").write_text(json.dumps(tasks, ensure_ascii=False, indent=1), encoding="utf-8")
    print({k: round(sum(len(v) for n, v in pages.items() if n.startswith(k + "/")) / 1000) for k in tasks}, "KB")


def selftest(args):
    pages, tasks = build()
    bad = []
    for name in ("many-small", "many-large", "few-large"):
        found = {int(re.search(r"/(\d+)\.", n)[1]): int(re.search(r"counted: (\d+)", t)[1]) for n, t in pages.items() if n.startswith(name + "/")}
        top = sorted(found, key=lambda i: -found[i])[: len(tasks[name]["answer"]) - 1]
        if [str(sum(found.values())), *map(str, top)] != tasks[name]["answer"]:
            bad.append(name)
    story = pages["whole-one/story.html"]
    if story.count("key") != 1:
        bad.append("故事里照 key 就能摘到")
    last = [p for p in PEOPLE if p in story.split("<p>")[max(i for i, b in enumerate(story.split("<p>")) if any(q in b for q in PEOPLE))]]
    if sorted(last) != sorted(tasks["whole-one"]["answer"]):
        bad.append("whole-one")
    for name, task in tasks.items():
        good = ", ".join(task["answer"])
        for reply, want in ((f"So.\nANSWER: {good}", True), (f"**ANSWER:** {good}.", True), (good, False), ("ANSWER: 1, 2", False), (f"ANSWER: {good}, more", False)):
            if right(task, reply) != want:
                bad.append((name, reply, want))
    if not right(tasks["many-small"], "ANSWER: " + ", ".join([f"{int(tasks['many-small']['answer'][0]):,}", *tasks["many-small"]["answer"][1:]])):
        bad.append("千分位")
    print(json.dumps({"tasks": len(tasks), "bad": bad}, ensure_ascii=False))
    sys.exit(1 if bad else 0)


def deploy(args):
    """发行清单钉着构建产物，说明只能从源码换起：换源码、构建、写清单、部署，最后不论成败都还原并重新构建。这期间这棵树不能给别人用。"""
    tree, app = pathlib.Path(args.tree).resolve(), pathlib.Path(args.app).resolve()
    source = tree / "packages/tool/tool-definitions/src"
    manifest = tree / "apps/harness-server/config/tool-release.json"
    if app.exists():
        raise SystemExit("部署目录已在")
    patches = json.loads(pathlib.Path(args.arms).read_text())[args.arm].get("tools", {})
    kept = {f: f.read_text(encoding="utf-8") for f in (manifest, *(source / f"{t.lower()}.ts" for t in patches))}

    def sh(*a, cwd=tree):
        done = subprocess.run(a, cwd=cwd, capture_output=True, text=True, stdin=subprocess.DEVNULL)
        if done.returncode:
            raise SystemExit(f"{' '.join(a)[:90]} 退出 {done.returncode}: {(done.stdout + done.stderr)[-500:]}")

    def make():
        sh("pnpm", "--filter", "@omne-harness/tool-definitions", "run", "build")
        sh("node", "scripts/tool-release.mjs", "write", cwd=tree / "apps/harness-server")
        # 服务端的打包里也有一份工具定义，不跟着重建就两头对不上，会话建不起来
        sh("pnpm", "--filter", "@omne-harness/harness-server", "run", "build")

    try:
        for tool, patch in patches.items():
            file = source / f"{tool.lower()}.ts"
            if kept[file].count(" " + patch["cut"]) != 1:
                raise SystemExit(f"源码里找不到 {tool} 的这一句")
            file.write_text(kept[file].replace(" " + patch["cut"], f" {patch['append']}" if "append" in patch else ""), encoding="utf-8")
        if patches:
            make()
        sh("pnpm", "--filter", "@omne-harness/harness-server", "--config.inject-workspace-packages=true", "--config.minimum-release-age=0", "deploy", "--prod", "--offline", str(app))
    finally:
        for file, text in kept.items():
            file.write_text(text, encoding="utf-8")
        if patches:
            make()
    print(args.arm, "已部署到", app)


def up(args):
    """起一个隔离实例。--home 要在用户目录下，保管库只认那里。"""
    home, app = pathlib.Path(args.home).resolve(), pathlib.Path(args.app).resolve()
    if home.exists() or subprocess.run(["lsof", "-nP", f"-iTCP:{args.port}", "-sTCP:LISTEN"], capture_output=True).returncode == 0:
        raise SystemExit("目录已在，或端口有人占着")
    (home / "work").mkdir(parents=True)
    key = os.environ.pop("OPENROUTER_API_KEY")
    env = {**os.environ, "OMNE_SERVER_HOME": str(home / "server")}
    server = str(app / "dist/bin.js")
    made = subprocess.run(["node", server, "setup", "--port", args.port, "--workspace", str(home / "work")], input=key + "\n", text=True, env=env, capture_output=True)
    if made.returncode:
        raise SystemExit(f"setup 退出 {made.returncode}: {(made.stdout + made.stderr).replace(key, '')[-400:]}")
    with open(home / "serve.log", "w") as log:
        proc = subprocess.Popen(["node", server, "serve"], env=env, stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True)
    (home / "serve.pid").write_text(str(proc.pid))
    base = f"http://127.0.0.1:{args.port}"
    for _ in range(90):
        if subprocess.run(["curl", "-s", "-m", "2", "-o", "/dev/null", base + "/"]).returncode == 0:
            break
        time.sleep(1)
    cli = pathlib.Path(args.tree).resolve() / "apps/cli/dist/bin.js"
    (home / "omne").write_text(f'#!/bin/bash\nexport OMNE_HOME={home}/cli; unset OMNE_SERVER; exec node {cli} "$@"\n')
    (home / "omne").chmod(0o755)
    word = os.urandom(16).hex() + "\n"
    for step in ("register", "login"):
        done = subprocess.run([str(home / "omne"), step, "--login-identifier", "tasks", "--server", base], input=word, text=True, capture_output=True)
        if done.returncode:
            raise SystemExit(f"{step} 退出 {done.returncode}: {done.stderr[-300:]}")
    print(base, "就绪")


def run(args):
    home = pathlib.Path(args.home).resolve()
    tenant = json.loads((home / "cli/login.json").read_text())["tenantId"]
    tasks = json.loads((pathlib.Path(args.site) / "tasks.json").read_text())
    picked = args.tasks.split(",") if args.tasks else list(tasks)
    out, lock, state = home / "run.jsonl", threading.Lock(), {"usd": 0.0}
    (home / "out").mkdir(exist_ok=True)

    def omne(*a, ok=True):
        a = (*a, "--tenant", tenant) if "--session" in a else a
        r = subprocess.run([str(home / "omne"), *a], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
        if ok and r.returncode:
            raise RuntimeError(f"{a[0]} 退出 {r.returncode}: {r.stderr[-300:]}")
        return r.stdout

    def counted(h):
        return len(re.findall(r"^#\d+ run\.started", h, re.M)), len(re.findall(r"^#\d+ run\.terminal", h, re.M))

    def say(s, text, limit):
        before = counted(omne("read-history", "--session", s))[1]
        omne("send-input", "--session", s, "--text", text)
        t = time.time()
        while time.time() - t < limit:
            time.sleep(3)
            h = omne("read-history", "--session", s)
            began, ended = counted(h)
            if ended > before and began == ended:
                return h, True
        return h, False

    def spent(s):
        now = dt.datetime.now(dt.timezone.utc)
        at = lambda d: d.strftime("%Y-%m-%dT%H:%M:%SZ")
        text = omne("list-usage-records", "--since", at(now - dt.timedelta(hours=2)), "--before", at(now + dt.timedelta(minutes=5)), "--session", s, "--limit", "100", ok=False)
        return round(sum(float(x) for x in re.findall(r'"cost":\{"state":"known","lexeme":"([\d.e-]+)"', text)), 5)

    def go(job):
        model, name, rep = job
        with lock:
            if state["usd"] >= args.max_usd:
                return
        rec = {"arm": args.arm, "model": model, "task": name, "rep": rep}
        try:
            s = json.loads(omne("create-session", "--definition", "general-purpose", "--model", model).strip().splitlines()[-1])["body"]["session"]
            t = time.time()
            h, ended = say(s, tasks[name]["ask"].replace("{base}", args.base), 420)
            reply = h[h.rfind("message.assistant:"):]
            rec |= {"seconds": round(time.time() - t), "ended": ended, "right": ended and right(tasks[name], reply), "calls": {n: len(re.findall(rf"\[tool call {n} ", h)) for n in ("Web", "Code", "Shell", "Browser")}, "first": spent(s)}
            for q in MORE:
                h, _ = say(s, q, 120)
            rec["total"] = spent(s)
            (home / "out" / f"{model.replace('/', '_')}-{name}-{rep}.txt").write_text(h)
        except (RuntimeError, subprocess.TimeoutExpired, ValueError, KeyError) as e:
            rec["error"] = str(e)[:300]
        with lock:
            state["usd"] += rec.get("total") or 0.0
            with open(out, "a", encoding="utf-8") as fh:
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")

    with cf.ThreadPoolExecutor(args.workers) as pool:
        list(pool.map(go, [(m, n, r) for r in range(args.reps) for n in picked for m in args.models.split(",")]))
    print(args.arm, "花费", round(state["usd"], 3))


def table(args):
    rows = [json.loads(line) for f in args.files for line in open(f, encoding="utf-8")]
    for by in (("task", "arm"), ("model", "arm"), ("arm",)):
        groups = collections.defaultdict(list)
        for r in rows:
            groups[tuple(r[b] for b in by)].append(r)
        for k in sorted(groups):
            g, fine = groups[k], [r for r in groups[k] if "error" not in r]
            n = max(len(fine), 1)
            direct = sum(r["calls"]["Web"] > 0 and r["calls"]["Code"] + r["calls"]["Shell"] == 0 for r in fine)
            print("  ".join(k).ljust(44), f"场 {len(g):3d} 答对 {sum(r['right'] for r in fine):3d} 没跑成 {len(g) - len(fine)}  只直接取 {direct:3d}  花费 {sum(r['total'] for r in fine):7.3f}  平均 {sum(r['seconds'] for r in fine) / n:5.0f} 秒")
        print()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["site", "selftest", "deploy", "up", "run", "table"])
    ap.add_argument("files", nargs="*")
    for flag in ("--out", "--tree", "--app", "--home", "--port", "--arms", "--arm", "--site", "--base", "--models", "--tasks"):
        ap.add_argument(flag, default="")
    ap.add_argument("--reps", type=int, default=2)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--max-usd", type=float, default=5.0)
    args = ap.parse_args()
    {"site": site, "selftest": selftest, "deploy": deploy, "up": up, "run": run, "table": table}[args.what](args)


if __name__ == "__main__":
    main()
