"""Writes the data set of this topic for the private repository: python3 -I distill.py <parts.json> <out dir>.

parts.json names, by split, the files a round left: items (with their meta), and the replies of the small models kept so
that a run can be told again without paying. A session, a question or a reply is written as it is; people are numbers.
"""
import gzip
import hashlib
import json
import pathlib
import sys

parts, out = json.loads(pathlib.Path(sys.argv[1]).read_text()), pathlib.Path(sys.argv[2])
files = {}


def write(name, rows):
    path = out / name
    path.parent.mkdir(parents=True, exist_ok=True)
    text = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
    path.write_bytes(gzip.compress(text.encode(), 9, mtime=0))
    data = path.read_bytes()
    files[name] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "lines": text.count("\n")}


def lines(path):
    opened = gzip.open(path, "rt") if str(path).endswith(".gz") else open(path)
    with opened as rows:
        return [json.loads(row) for row in rows]


for name, path in parts["sessions"].items():
    write(f"sessions/sessions.{name}.jsonl.gz", lines(path))
for split, part in parts["splits"].items():
    items, seen = [], set()
    for item in lines(part["items"]):
        if item["id"] not in seen:
            seen.add(item["id"])
            items.append(item)
    write(f"items/items.{split}.jsonl.gz", items)
    if "also" in part:
        write(f"also/also.{split}.jsonl.gz", lines(part["also"]))
    for reply, path in part.get("replies", {}).items():
        rows = [{"id": row["id"], "reply": row["reply"]} for row in lines(path) if row["id"] in seen]
        write(f"replies/{reply}.{split}.jsonl.gz", rows)
(out / "manifest.json").write_text(
    json.dumps({"generated_by": "bench/distill.py", "files": files}, ensure_ascii=False, indent=2) + "\n"
)
