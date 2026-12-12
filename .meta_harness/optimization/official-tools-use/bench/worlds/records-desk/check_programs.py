"""自检：每条样本 agent 层金标准里的 Code 程序，在一个照 system.py 行为的内存接入点上跑一遍，结果要与业务层金标准一致。

程序在部署里只回放抽的几条；这里不起部署，几秒跑完全部，抓 JavaScript 与 Python 两边算法对不上（舍入、排序、筛选）。
用法：python -I check_programs.py <候选.jsonl>（要有 node）；打印 {"checked", "failed"}，有失败时退出码为 1。
"""

import importlib.util
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
RUNNER = r"""
const job = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const db = job.db, page = 25;
const rowOf = id => db.records.find(r => r.id === id) ?? (() => { throw new Error(`no record ${id}`); })();
const answer = value => [{ type: 'text', text: JSON.stringify(value) }];
const one = db.record.singular, many = db.record.plural;
const endpoint = {
  [`list_${many}`]: async ({ page: p }) => {
    const pages = Math.max(1, Math.ceil(db.records.length / page));
    const rows = db.records.slice((p - 1) * page, p * page)
      .map(r => Object.fromEntries(['id', ...db.listed].map(k => [k, r[k]])));
    return answer({ page: p, pages, total: db.records.length, rows });
  },
  [`get_${one}`]: async ({ id }) => answer(rowOf(id)),
  [`update_${one}`]: async ({ id, field, value }) => { rowOf(id)[field] = value; return answer({ id, field, value }); },
  submit_summary: async ({ value }) => { db.summary = value; return answer({ accepted: value }); },
};
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
new AsyncFunction(`mcp__${db.endpoint}`, job.code)(endpoint)
  .then(result => process.stdout.write(JSON.stringify({ result, records: db.records, summary: db.summary })))
  .catch(error => { process.stdout.write(JSON.stringify({ error: String(error) })); });
"""


def _module(name, file):
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, HERE / file)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


def check(sample):
    g, s = _module("otu_records_gen", "gen.py"), _module("otu_records_system", "system.py")
    code = next((st["arguments"]["code"] for st in sample["gold"]["paths"][0]["steps"] if st["tool"] == "Code"), None)
    if code is None:
        return None
    made = g.generate(sample["world"]["params"])
    ran = subprocess.run(["node", "-e", RUNNER], input=json.dumps({"db": made["db"], "code": code}),
                         capture_output=True, text=True, timeout=60)
    got = json.loads(ran.stdout or '{"error": "no output"}')
    if "error" in got:
        return got["error"]
    expect = json.loads(json.dumps(made["db"]))
    desk = s.Desk(expect)
    for step in sample["oracle"]["steps"]:
        getattr(desk, s.tools_of(expect)[step["tool"]][0])(**step["args"])
    after = {**made["db"], "records": got["records"], "summary": got["summary"]}
    want, have = s.project(expect), s.project(after)
    diff = sorted(k for k in set(want) | set(have) if want.get(k) != have.get(k))
    return f"{len(diff)} keys differ, e.g. {diff[:3]}" if diff else ""


def main():
    checked = failed = 0
    for line in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        sample = json.loads(line)
        problem = check(sample)
        if problem is None:
            continue
        checked += 1
        if problem:
            failed += 1
            print(json.dumps({"id": sample["id"], "problem": problem}, ensure_ascii=False))
    print(json.dumps({"checked": checked, "failed": failed}))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
