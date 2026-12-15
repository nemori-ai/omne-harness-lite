"""Frozen research entry for F93/structured-different-revised/BA. Use run.py to compare other policies."""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run

POLICY = "F93/structured-different-revised/BA"


def plan(system, history, tools, local_tokens, h, window, pairs, **kwargs):
    """Plan with this branch's frozen policy and the caller's service callbacks."""
    return run.plan(POLICY, system, history, tools, local_tokens, h, window, pairs, **kwargs)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tools", action="store_true")
    parser.add_argument("--short", action="store_true")
    args = parser.parse_args()
    history, pairs = run.fixture(63 if args.short else 64, tools=args.tools)
    output = run.demo(POLICY, history, pairs)
    run.require(output["status"] == "repacked", "did not exercise the selected policy")
    print(json.dumps(output, ensure_ascii=False, indent=2))
