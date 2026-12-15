from __future__ import annotations

import collections
import json
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

SHORT = 8000
SCREEN_MODEL = "deepseek/deepseek-v4.1-flash"


def verdicts(record: dict) -> dict:
    b = record.get("branches") or {}
    if not all(k in b for k in ("full", "full@2", "none", "tail")):
        return {}
    out = {}
    for pid in b["full"]["scores"]:
        f1, f2 = b["full"]["scores"].get(pid, 0), b["full@2"]["scores"].get(pid, 0)
        none, tail = b["none"]["scores"].get(pid, 0), b["tail"]["scores"].get(pid, 0)
        if f1 != f2:
            v = "noisy"
        elif not f1:
            v = "unsupported"
        elif none:
            v = "no-history"
        else:
            v = "kept-tail-safe" if tail else "kept-tail-hurt"
        out[pid] = v
    return out


def score_results(results: Path, out: Path) -> None:
    rows, tally, items = [], collections.Counter(), collections.Counter()
    for line in results.read_text().splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        v = verdicts(r)
        status = r.get("status") or ("ok" if v else "incomplete")
        if status == "ok" and (r.get("h") or 0) < SHORT:
            status = "short-prefix"
        sensitive = status == "ok" and any(x.startswith("kept") for x in v.values())
        kept = sorted(p for p, x in v.items() if x.startswith("kept")) if status == "ok" else []
        rows.append(
            {
                "id": r["id"],
                "status": status,
                "verdicts": v,
                "kept": kept,
                "sensitive": sensitive,
                "h": r.get("h"),
                "window": r.get("window"),
                "upper_kind": r.get("upper_kind", "direct-full"),
            }
        )
        tally.update(v.values())
        items["sensitive" if sensitive else status if status != "ok" else "not-sensitive"] += 1
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in rows))
    print("probes:", dict(tally))
    print("items:", dict(items))


def _evidence_neighborhood_upper(runs_dir: Path, bridge, task: dict, model: str, replica: str) -> dict:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from scale_eval import LookupBudget, run_bounded_lookup_qa
    from strategies import atomic_unit_ends, task_to_sandbox_entries

    system, entries, pairs, _sid = task_to_sandbox_entries(task)
    offset = 1 if system else 0
    unit_ends = atomic_unit_ends(entries, pairs)
    unit_ranges: list[tuple[int, int]] = []
    prev = 0
    for u in unit_ends:
        unit_ranges.append((prev, u))
        prev = u + 1

    msg_to_unit: dict[int, int] = {}
    for uidx, (lo, hi) in enumerate(unit_ranges):
        for m in range(lo, hi + 1):
            msg_to_unit[m] = uidx

    keep_units: set[int] = set()
    if unit_ranges:
        keep_units.add(0)
    has_unindexed = False
    for p in task.get("probes") or []:
        m_idx = p.get("message")
        if isinstance(m_idx, int) and m_idx >= offset:
            u = msg_to_unit.get(m_idx - offset)
            if u is not None:
                for nb in range(max(0, u - 2), min(len(unit_ranges), u + 3)):
                    keep_units.add(nb)
        else:
            has_unindexed = True

    def u_toks(uidx: int) -> int:
        lo, hi = unit_ranges[uidx]
        return sum(entries[k]["tokens"] for k in range(lo, hi + 1))

    used = sum(u_toks(u) for u in keep_units)
    for uidx in range(len(unit_ranges) - 1, -1, -1):
        if uidx in keep_units:
            continue
        ut = u_toks(uidx)
        if used + ut <= 96_000:
            keep_units.add(uidx)
            used += ut
        if used >= 64_000 and not has_unindexed:
            break

    if has_unindexed and used < 120_000 and len(unit_ranges) > 4:
        q_words = {
            w.lower().strip("?.,!\"'()[]{}")
            for p in (task.get("probes") or [])
            for w in p.get("question", "").split()
            if len(w) >= 4 and w.isascii()
        }
        scored_u = []
        for uidx, (lo, hi) in enumerate(unit_ranges):
            if uidx in keep_units:
                continue
            txt_low = " ".join(entries[k]["text"][:2000] for k in range(lo, hi + 1)).lower()
            hits = sum(1 for w in q_words if w in txt_low)
            if hits > 0:
                scored_u.append((hits, uidx))
        scored_u.sort(reverse=True)
        for _hits, uidx in scored_u[:45]:
            ut = u_toks(uidx)
            if used + ut <= 125_000:
                keep_units.add(uidx)
                used += ut

    chosen_wire = [
        entries[k]["wireMessage"]
        for uidx in sorted(keep_units)
        for k in range(unit_ranges[uidx][0], unit_ranges[uidx][1] + 1)
    ]
    res = run_bounded_lookup_qa(
        runs_dir=runs_dir,
        bridge=bridge,
        sandbox_id=None,
        model=model,
        task=task,
        system=system,
        wire_messages=chosen_wire,
        arm="no-lookup",
        budget=LookupBudget(max_steps=1),
        replica=replica,
    )
    return {"kind": "evidence-window", **res}


def prescreen_one_unit(runs_dir: Path, bridge, task: dict, model: str = SCREEN_MODEL) -> dict:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from scale_eval import LookupBudget, run_bounded_lookup_qa
    from strategies import STRATEGIES, count_o200k, message_tokens, replay_task_compaction, task_to_sandbox_entries

    profile = bridge.profile_for(model)
    system, entries, _pairs, _active_sid = task_to_sandbox_entries(task)
    h_tok = sum(e["tokens"] for e in entries)
    if h_tok < SHORT:
        return {"id": task["id"], "model": model, "status": "short-prefix", "h": h_tok, "window": profile.window_tokens, "branches": {}}

    budget = LookupBudget(max_steps=1)
    none_res = run_bounded_lookup_qa(
        runs_dir=runs_dir,
        bridge=bridge,
        sandbox_id=None,
        model=model,
        task=task,
        system=system,
        wire_messages=[],
        arm="no-lookup",
        budget=budget,
        replica="r0",
    )
    fixed_est = sum(message_tokens(m) for m in system) + count_o200k(json.dumps(task.get("tools") or [])) + 1200
    max_in = profile.max_single_call_input(budget.answer_max_tokens)
    if h_tok + fixed_est <= min(240_000, int(max_in * 0.90)):
        wire_all = [e["wireMessage"] for e in entries]
        up1 = {"kind": "direct-full", **run_bounded_lookup_qa(runs_dir=runs_dir, bridge=bridge, sandbox_id=None, model=model, task=task, system=system, wire_messages=wire_all, arm="no-lookup", budget=budget, replica="r0")}
        up2 = {"kind": "direct-full", **run_bounded_lookup_qa(runs_dir=runs_dir, bridge=bridge, sandbox_id=None, model=model, task=task, system=system, wire_messages=wire_all, arm="no-lookup", budget=budget, replica="r1")}
    else:
        up1 = _evidence_neighborhood_upper(runs_dir, bridge, task, model, "r0")
        up2 = _evidence_neighborhood_upper(runs_dir, bridge, task, model, "r1")

    rep = replay_task_compaction(
        bridge=bridge,
        task=task,
        model=model,
        strategy=STRATEGIES["anchor"],
        trigger_mode="forced-at-end",
        runs_dir=None,
        precomputed=(system, entries, _pairs, _active_sid),
    )
    tail_wire = [m for pos, m in zip(rep.final_active_positions, rep.final_wire_messages) if not pos.startswith("c")]
    tail_res = run_bounded_lookup_qa(
        runs_dir=runs_dir,
        bridge=bridge,
        sandbox_id=None,
        model=model,
        task=task,
        system=system,
        wire_messages=tail_wire,
        arm="no-lookup",
        budget=budget,
        replica="r0",
    )
    return {
        "id": task["id"],
        "model": model,
        "status": "ok" if not up1.get("error") else "error",
        "h": h_tok,
        "window": profile.window_tokens,
        "upper_kind": up1.get("kind", "direct-full"),
        "branches": {
            "none": {"scores": none_res["scores"], "prompt": none_res.get("first_prompt_tokens"), "cost": none_res.get("cost_usd")},
            "full": {"scores": up1["scores"], "prompt": up1.get("first_prompt_tokens"), "cost": up1.get("cost_usd"), "parsed": up1.get("parsed")},
            "full@2": {"scores": up2["scores"], "prompt": up2.get("first_prompt_tokens"), "cost": up2.get("cost_usd"), "parsed": up2.get("parsed")},
            "tail": {"scores": tail_res["scores"], "prompt": tail_res.get("first_prompt_tokens"), "cost": tail_res.get("cost_usd")},
        },
    }


def run_prescreen(tasks_path: Path, probes_path: Path, runs_dir: Path, results_out: Path, verdicts_out: Path, ids_path: Path | None = None) -> None:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import orclient
    import stage1
    from profiles import ProductBridge

    tasks = stage1.load(tasks_path, probes_path if probes_path.exists() else None)
    if ids_path:
        wanted = set(ids_path.read_text().split())
        tasks = [t for t in tasks if t["id"] in wanted]
    tasks = [t for t in tasks if t.get("probes")]
    done = set()
    if results_out.exists():
        done = {json.loads(l)["id"] for l in results_out.read_text().splitlines() if l.strip()}
    todo = [t for t in tasks if t["id"] not in done]
    print(f"Prescreening {len(todo)} items on {SCREEN_MODEL} (real 1M window + oracle-lookup)", flush=True)
    results_out.parent.mkdir(parents=True, exist_ok=True)
    runs_dir.mkdir(parents=True, exist_ok=True)
    with ProductBridge() as bridge, results_out.open("a") as sink:
        def _safe(t: dict) -> dict:
            try:
                return prescreen_one_unit(runs_dir, bridge, t, SCREEN_MODEL)
            except Exception as exc:
                return {"id": t["id"], "model": SCREEN_MODEL, "status": "crashed", "error": f"{type(exc).__name__}: {exc}"[:400], "branches": {}}

        with ThreadPoolExecutor(16) as pool:
            futs = [pool.submit(_safe, t) for t in todo]
            for idx, fut in enumerate(as_completed(futs), 1):
                rec = fut.result()
                sink.write(json.dumps(rec, ensure_ascii=False) + "\n")
                sink.flush()
                if idx % 10 == 0 or idx == len(todo):
                    print(f"  prescreened {idx}/{len(todo)} spent=${orclient.spent(runs_dir):.4f}", flush=True)
    score_results(results_out, verdicts_out)


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "--run":
        ids_p = Path(sys.argv[7]) if len(sys.argv) > 7 else None
        run_prescreen(Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]), Path(sys.argv[5]), Path(sys.argv[6]), ids_p)
    else:
        score_results(Path(sys.argv[1]), Path(sys.argv[2]))
