from __future__ import annotations

import argparse
import ast
import gzip
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOPIC = HERE.parents[1]
sys.path.insert(0, str(HERE))
import tasks as tasks_mod  # noqa: E402

BEAM_REPO = "Mohammadta/BEAM"
BEAM_REV = "3205395e897e7318c7b094ef4e6047b9b82dbb03"
BEAM_CATS = (
    "abstention",
    "contradiction_resolution",
    "knowledge_update",
    "temporal_reasoning",
    "event_ordering",
    "multi_session_reasoning",
    "preference_following",
)


def load_beam_unscreened_probes(tuning_ids: set[str]) -> dict[str, list[dict]]:
    from huggingface_hub import hf_hub_download  # type: ignore
    import pyarrow.parquet as pq  # type: ignore

    out: dict[str, list[dict]] = {}
    for tier_tag, rfile in (("1M", "data/1M-00000-of-00001.parquet"), ("500K", "data/500K-00000-of-00001.parquet")):
        local_p = hf_hub_download(BEAM_REPO, rfile, repo_type="dataset", revision=BEAM_REV)
        for r in pq.read_table(local_p).to_pylist():
            iid = f"beam-scale/{tier_tag}/{r['conversation_id']}"
            if iid not in tuning_ids:
                continue
            pq_raw = r.get("probing_questions")
            pq_obj = ast.literal_eval(pq_raw) if isinstance(pq_raw, str) else (pq_raw or {})
            plist: list[dict] = []
            for pcat in BEAM_CATS:
                qs = pq_obj.get(pcat)
                if not isinstance(qs, list) or not qs:
                    continue
                q = qs[0]
                qtxt = str(q.get("question") or "").strip()
                ans = (
                    q.get("answer")
                    or q.get("ideal_answer")
                    or q.get("ideal_response")
                    or q.get("expected_compliance")
                    or q.get("ideal_summary")
                )
                if pcat == "preference_following" and q.get("preference_being_tested"):
                    ans = (
                        f"Must honor user preference: {q.get('preference_being_tested')}. "
                        f"Expected compliance: {q.get('expected_compliance') or q.get('compliance_indicators')}"
                    )
                if pcat == "abstention":
                    ans = f"unknown (unanswerable from session: {q.get('why_unanswerable') or q.get('ideal_response')})"
                if not qtxt or not ans:
                    continue
                plist.append(
                    {
                        "id": f"hb_{pcat[:14]}",
                        "kind": pcat,
                        "question": qtxt,
                        "answer": str(ans).strip()[:1200],
                        "origin": "beam-native-unscreened",
                    }
                )
            if plist:
                out[iid] = plist
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description="Build tasks-hard36-universal.jsonl.gz from pinned benchmarks repo")
    ap.add_argument("--base-tasks", type=Path, required=True, help="Output of `tasks.py` on pinned benchmarks repo")
    ap.add_argument("--ids", type=Path, default=TOPIC / "rounds/r02/hard36-universal.txt")
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()

    wanted_ids = args.ids.read_text(encoding="utf-8").split()
    wanted_set = set(wanted_ids)
    data = tasks_mod.data_dir()

    raw_rows: dict[str, dict] = {}
    for row in tasks_mod.items(data):
        if row["split"] == "tuning" and row["id"] in wanted_set:
            raw_rows[row["id"]] = row

    beam_wanted = {i for i in wanted_set if i.startswith("beam-scale/")}
    beam_map = load_beam_unscreened_probes(beam_wanted) if beam_wanted else {}

    lme_map: dict[str, list[dict]] = {}
    for iid, row in raw_rows.items():
        if not iid.startswith("longmemeval-m/"):
            continue
        plist = [
            {
                "id": f"lme_nat_{idx}",
                "kind": pr.get("kind") or "native",
                "question": pr["question"],
                "answer": str(pr["answer"]),
                "origin": "lme-native-unscreened",
            }
            for idx, pr in enumerate(row.get("probes") or [])
        ]
        extras = [ep for ep in (row.get("exam_probes") or []) if ep.get("kind") in ("constraint", "decision")][:2]
        lme_map[iid] = plist + extras

    base_by_id: dict[str, dict] = {}
    with gzip.open(args.base_tasks, "rt", encoding="utf-8") as fh:
        for line in fh:
            if line.strip():
                t = json.loads(line)
                if t["id"] in wanted_set:
                    base_by_id[t["id"]] = t

    args.out.parent.mkdir(parents=True, exist_ok=True)
    total_probes = 0
    with gzip.open(args.out, "wt", encoding="utf-8") as gz:
        for iid in wanted_ids:
            t = dict(base_by_id[iid])
            if iid in beam_map:
                t["probes"] = beam_map[iid]
            elif iid in lme_map:
                t["probes"] = lme_map[iid]
            total_probes += len(t["probes"])
            gz.write(json.dumps(t, ensure_ascii=False) + "\n")
    print(f"wrote {len(wanted_ids)} tasks ({total_probes} probes) to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
