"""Load every subset and split a topic's dataset card declares, offline, and check the row counts against manifest.json.

usage: uv run --no-project --with datasets==5.2.0 python -I protocol/tools/load_check.py <topic>/data
Exits 1 when a subset does not load, a data file is still a Git LFS pointer, or a count differs from the manifest.
Every run builds into a new empty cache: with a warm cache, datasets answers with the rows of an earlier build of the same files.
"""

import json
import os
import sys
import tempfile
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_DATASETS_OFFLINE"] = "1"

import yaml  # noqa: E402  (installed with datasets)
from datasets import load_dataset  # noqa: E402

LFS_POINTER = b"version https://git-lfs.github.com/spec/v1"


def card_configs(data: Path) -> list[dict]:
    text = (data / "README.md").read_text(encoding="utf-8")
    if not text.startswith("---\n"):
        raise SystemExit(f"{data}/README.md has no YAML header")
    return yaml.safe_load(text.split("---\n", 2)[1])["configs"]


def main(data: Path, cache: str) -> int:
    files = json.loads((data / "manifest.json").read_text(encoding="utf-8"))["files"]
    failures = 0
    for config in card_configs(data):
        for split in config["data_files"]:
            paths = split["path"] if isinstance(split["path"], list) else [split["path"]]
            pointers = [p for p in paths if (data / p).read_bytes()[: len(LFS_POINTER)] == LFS_POINTER]
            if pointers:
                print(f"FAIL {config['config_name']}/{split['split']}: Git LFS pointers, run git lfs pull: {pointers}")
                failures += 1
                continue
            try:
                rows = load_dataset(str(data), config["config_name"], split=split["split"], cache_dir=cache).num_rows
            except Exception as error:  # report every subset, not only the first that breaks
                print(f"FAIL {config['config_name']}/{split['split']}: {type(error).__name__}: {error}")
                failures += 1
                continue
            counts = [files.get(p, {}).get("lines") for p in paths]
            expected = sum(counts) if None not in counts else None
            mismatch = expected not in (None, rows)
            failures += mismatch
            tail = f", manifest says {expected}" if mismatch else ""
            print(f"{'FAIL' if mismatch else 'ok'} {config['config_name']}/{split['split']}: {rows} rows{tail}")
    return 1 if failures else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    with tempfile.TemporaryDirectory(prefix="load-check-") as cache:
        code = main(Path(sys.argv[1]).resolve(), cache)
    sys.exit(code)
