"""Rebuild the published development ranking and exercise a frozen compactor offline."""
import argparse
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
SCORES = ROOT.parent / "evidence"
sys.path.insert(0, str(ROOT / "engine"))
import loom93
import pulse36
import r3_hybrid
import router
import weave33

# Rank is just a label. Entrypoints are bound by name and never consult evaluation outcomes.
POLICIES = (
    "F36/echo",
    "F93/long/BA",
    "F93/structured-different-revised/BA",
    "F93/A",
    "F93/largeuser/AB",
    "F36/pivot",
    "F93/long-different-largeuser/BA",
    "F36/F36top",
    "F93/long-different-largeuser/AB",
    "F93/largeuser/BA",
)
MODELS = ("deepseek/deepseek-v4.1-flash", "anthropic/claude-haiku-5.5",
          "openai/gpt-6-luna", "openai/gpt-6.1-terra")
ENGINES = {"echo": pulse36, "pivot": pulse36, "links": weave33,
           "breadth": loom93, "lineage": loom93}


def choose(name, history):
    if name not in POLICIES:
        raise ValueError("unknown frozen policy")
    facts = router.facts(history)
    if name == "F36/F36top":
        return "echo" if facts["long"] else "links"
    if name.startswith("F36/"):
        return name.split("/")[1]
    if name == "F93/A":
        return "breadth"
    _, condition, arms = name.split("/")
    bit = 0
    for field in condition.split("-different-"):
        bit ^= facts[field]
    return {"A": "breadth", "B": "lineage"}[arms[bit]]


def plan(name, system, history, tools, local_tokens, h, window, pairs, **kwargs):
    """Forward the original service planning input, including caller-provided callbacks."""
    action = choose(name, history)
    return ENGINES[action].plan(system, history, tools, local_tokens, h, window, pairs,
                                variant=action, **kwargs)


def read(path):
    return json.loads(path.read_bytes())


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def ranked():
    merged = {}
    for label, file in (("F36", "common-final"), ("F37", "F37-complete"), ("F93", "F93-complete")):
        data = read(SCORES / (file + ".json"))
        require(data["verified"] and (data.get("full") or data.get("stage") == "common"), file)
        if label == "F93":
            require(data["control"] == digest((SCORES / "common-final.json").read_bytes()), "baseline")
        for key, row in data["scores"].items():
            if key in {"none", "full", "tail", "anchor@aa"}:
                continue
            if key in {"echo", "F33", "anchor"} and label != "F36":
                other = merged["F36/" + key]
                require(all(row[f] == other[f] for f in ("raw", "hard", "delivered", "eligible")),
                        "inconsistent control " + key)
                continue
            require(0 <= row["eligible"] <= row["delivered"] <= 604, key)
            require(0 <= row["hard"] <= row["raw"] <= 1 and set(row["by_model"]) == set(MODELS), key)
            for field in ("hard", "raw"):
                avg = sum(v[field] for v in row["by_model"].values()) / len(MODELS)
                require(abs(avg - row[field]) < 1e-10, file + " model mean " + key)
            merged[label + "/" + key] = row
    del merged["F36/anchor"]
    require(len(merged) == 27, "candidate count")
    ordered = sorted(merged.items(), key=lambda pair: (-pair[1]["hard"], pair[0]))
    require(tuple(k for k, _ in ordered[:10]) == POLICIES, "ranking drift")
    return ordered


def fixture(size=64, *, tools=False, revised=True, large=False, structured=False):
    # Invented history only. No real model receipt or tokenizer is used.
    note = "Prepare two schedules for the orchard. " + ("Please wait for approval. " * 38 if large else "")
    history = [dict(role="user", content=note)]
    pairs = []
    if tools:
        history.extend([
            dict(role="assistant", content=None, tool_calls=[
                dict(id="lookup", type="function", function=dict(name="check", arguments="{}"))]),
            dict(role="tool", tool_call_id="lookup", content="Lake group reservation is pending."),
        ])
        pairs.append([1, 2])
    for i in range(len(history), size - 2):
        text = (f"Section {i}. The lake group meets on Friday at {10 + i % 7}:30. "
                f"The orchard group uses gate {i % 4}. Keep the route card {i} with this section. ")
        history.append(dict(role="assistant", content=text * 3))
    history.append(dict(role="assistant", content=("{" if structured else "") +
                        "Friday is still the default for both groups."))
    history.append(dict(role="user", content="Correction: orchard on Saturday. Do not send." if revised
                        else "List both groups and the pending decision."))
    return history, pairs


def demo(name, history, pairs, model=MODELS[2], protected=(), *, bad_source=False):
    def count(text):
        return max(1, (len((text or "").encode()) + 3) // 4)

    tokens = [count(msg["content"]) for msg in history]
    window = 8192
    stages = []
    summary = "Two groups are preparing visits. Check the latest scheduling instructions."
    receipt = dict(model=model, route="anchor", text=summary, local_tokens=count(summary),
                   prefix_sha256="0" * 64 if bad_source else r3_hybrid.prefix_digest([], history, []),
                   attempt_shapes=["original"], request_hashes=["a" * 64], response_hashes=["b" * 64],
                   logical_usd=0, logical_seconds=0, completed=True, summary_usage_complete=True)

    def preview(view):
        n = count(view["summary"]) + sum(tokens[i] for i in view["retained"])
        return dict(ok=True, historyAmount=n, fits=n <= window * 95 // 100, totalTokens=n, goal=window * 95 // 100)

    action = choose(name, history)
    result = plan(name, [], history, [], tokens, sum(tokens), window, pairs, model=model,
                  protected=protected, summary_record=receipt, count_summary=count,
                  preview=preview, enter_stage=stages.append)
    state = result["metadata"][ENGINES[action].__name__]["status"]
    out = dict(fixture=True, policy=name, action=action, status=state, kind=result["kind"],
               retained=result["retained"], stages=stages)
    if result["kind"] == "planned":
        out["summary"] = result["summary"]
    return out


def main(default=None):
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--rank", type=int, choices=range(1, 11))
    group.add_argument("--table", action="store_true")
    parser.add_argument("--short", action="store_true")
    parser.add_argument("--tools", action="store_true")
    args = parser.parse_args()
    if args.table:
        for i, (key, row) in enumerate(ranked(), 1):
            print(f"{i:2d} {key:44s} {row['hard']:10.6%} {row['eligible']:3d}/604")
        return
    name = POLICIES[args.rank - 1] if args.rank else default or POLICIES[0]
    result = demo(name, *fixture(63 if args.short else 64, tools=args.tools))
    require(result["status"] == "repacked", "fixture did not exercise selected compactor")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
