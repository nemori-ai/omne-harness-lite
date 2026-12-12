"""Defects4J（rjust/defects4j）：每个有效缺陷（active-bugs.csv）转成一条样本，只做格式转换。

Defects4J 没有写给人的题面，只有触发测试与它们修前的失败输出（trigger_tests/<id>）。所以交代用一个固定
模板，嵌入触发测试的名字和失败输出里异常那几行（原文，到第一行栈帧为止）；不放问题单的链接，那里常
贴着修复。模板写在 construction 里。参考解是开发者补丁 patches/<id>.src.patch，原样放进 oracle，
它的方向是修好 → 有缺陷，回放时反着打。
"""

import csv
import os
import pathlib
import re

COMMIT = "8c16da8230843cdc918eaf4ddb449637f02b83c6"
D4J = pathlib.Path(os.environ.get("OTU_CACHE", pathlib.Path.home() / ".cache/otu")) / "src/defects4j"
TEMPLATE = ("The tests below fail in this checkout of {program}. Fix the bug in the source code so that they pass. "
            "Do not change the tests. DEFECTS4J.md says how to compile and run the tests.\n\n{failures}")
MAX_MESSAGE = 1500


def _program(pid):
    text = (D4J / "framework/core/Project" / f"{pid}.pm").read_text(encoding="utf-8")
    return re.search(r'my \$name = "([^"]+)"', text).group(1)


def _triggers(path):
    """[(测试名, 失败输出的异常那几行)]：每段从 `--- 测试名` 起，到第一行栈帧止。"""
    out, name, lines, done = [], None, [], True
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines() + ["--- "]:
        if line.startswith("--- "):
            if name:
                out.append((name, "\n".join(lines).strip()[:MAX_MESSAGE]))
            name, lines, done = line[4:].strip(), [], False
        elif not done:
            if line.lstrip().startswith("at ") and line[:1] in "\t ":
                done = True
            else:
                lines.append(line)
    return out


def candidates():
    out, dropped = [], {"no-trigger-test": 0, "patch-not-utf8": 0}
    for project in sorted((D4J / "framework/projects").iterdir()):
        bugs = project / "active-bugs.csv"
        if not bugs.exists():
            continue
        pid, program = project.name, _program(project.name)
        for row in csv.DictReader(bugs.open(encoding="utf-8")):
            bid = int(row["bug.id"])
            triggers = _triggers(project / "trigger_tests" / str(bid))
            if not triggers:
                dropped["no-trigger-test"] += 1
                continue
            try:
                patch = (project / "patches" / f"{bid}.src.patch").read_bytes().decode("utf-8")
            except UnicodeDecodeError:
                dropped["patch-not-utf8"] += 1
                continue
            failures = "\n\n".join(f"{name}\n{message}" for name, message in triggers)
            out.append({
                "id": f"defects4j/{pid}-{bid}",
                "group": f"defects4j/{pid}-{bid}",
                "family": f"defects4j/{pid}",
                "domain": "coding",
                "subdomain": "debug-bugfix",
                "language": "en",
                "source": {"name": "defects4j", "dataset": "rjust/defects4j", "version": COMMIT, "license": "MIT",
                           "terms": "open", "real_people": False, "row": f"{pid}-{bid}"},
                "world": {"name": "defects4j", "params": {"project": pid, "bug": bid, "program": program,
                                                          "trigger_tests": [name for name, _ in triggers]}},
                "request": {"text": TEMPLATE.format(program=program, failures=failures), "provenance": "template"},
                "user_scenario": None,
                "oracle": {"kind": "patch", "from": f"framework/projects/{pid}/patches/{bid}.src.patch",
                           "steps": [{"patch": patch, "reverse": True}]},
                "construction": {"request": "Defects4J has no task text. The request is a fixed template that embeds "
                                            "the trigger test names and the head of their failure output from "
                                            f"framework/projects/{pid}/trigger_tests/{bid} (verbatim, up to the first "
                                            "stack frame). The issue URL is left out because issues often hold the fix.",
                                 "template": TEMPLATE},
            })
    return out, dropped
