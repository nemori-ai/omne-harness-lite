"""Offline acceptance for the published research package. No quizzes or credentials."""
from itertools import product
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))


def deny_external(event, args):
    if event in {"socket.connect", "socket.getaddrinfo", "subprocess.Popen", "os.system"}:
        raise RuntimeError(event)


sys.addaudithook(deny_external)
from run import MODELS, POLICIES, choose, demo, digest, fixture, ranked, read, require


def ranking():
    files = read(ROOT / "origins.json")
    require(set(files) == {p.name for p in (ROOT / "engine").glob("*.py")}, "file set")
    for name, meta in files.items():
        require(digest((ROOT / "engine" / name).read_bytes()) == meta["sha256"], name)
    for name, sha in read(ROOT.parent / "evidence" / "digests.json").items():
        require(digest((ROOT.parent / "evidence" / name).read_bytes()) == sha, name)
    ordered = ranked()
    lines = (ROOT.parent / "top10.md").read_text().splitlines()
    for i, (name, row) in enumerate(ordered[:10], 1):
        prefix = f"| {i} | `{name}` | {row['hard']:.6%} | {row['eligible']} |"
        require(sum(line.startswith(prefix) for line in lines) == 1, name)
    print(f"OK: {len(files)} sources, {len(ordered)} comparable entries, 10 published ranks")


def boundaries():
    # Independent truth table for the four discriminators. Exactly 900 characters is short.
    for long, large, structured, revised in product((False, True), repeat=4):
        h = [dict(role="user", content="x" * (900 + int(large)))]
        h.extend(dict(role="assistant", content="p") for _ in range(60 + int(long)))
        h.extend([dict(role="assistant", content="{}" if structured else "plain"),
                  dict(role="user", content="暂停" if revised else "继续")])
        expected = ("echo", "A" if long else "B", "A" if structured != revised else "B",
                    "A", "B" if large else "A", "pivot", "A" if long != large else "B",
                    "echo" if long else "links", "B" if long != large else "A", "A" if large else "B")
        for name, code in zip(POLICIES, expected):
            require(choose(name, h) == {"A": "breadth", "B": "lineage"}.get(code, code), name)
    print("OK: 160 routing checks across 63/64 messages and 900/901 characters")


def exercise():
    for name in POLICIES:
        for model in MODELS:
            for has_tools in (False, True):
                h, pairs = fixture(64 if has_tools else 63, tools=has_tools,
                                   structured=has_tools, revised=True, large=model in MODELS[:2])
                view = demo(name, h, pairs, model, protected=(1,) if has_tools else ())
                require(view["kind"] == "planned" and view["status"] == "repacked", (name, model))
                kept = view["retained"]
                require(kept == sorted(set(kept)) and len(kept) < len(h), "retained indices")
                notice = "Historical prefix excerpts." if view["action"] == "links" else "Historical fragments."
                require(view["summary"].startswith("Two groups") and notice in view["summary"], name)
                if has_tools:
                    require({1, 2}.issubset(kept), "lost protected call or receipt")
        require(demo(name, *fixture(), bad_source=True)["kind"] != "planned", "unverified source")
    print("OK: 80 synthetic plans, including 40 protected tool groups, 10 mismatched receipts")
    print("No paid calls. The synthetic counters do not validate provider billing, QA or production integration.")


if __name__ == "__main__":
    ranking()
    boundaries()
    exercise()
