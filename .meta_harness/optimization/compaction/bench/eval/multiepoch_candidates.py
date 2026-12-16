from __future__ import annotations

import dataclasses
import json
import math
import re
from collections import Counter
from pathlib import Path

from candidates import (
    CJK_SEG_RE,
    UNICODE_SCRIPT_RE,
    WORD_RE,
    CompleteEpistemicSpineWzStrategy,
    _is_anchor_term,
    _normalize_term,
    plan_density_aware_retention,
    sessions_syntax_card,
)
from strategies import (
    CompactionStrategy,
    EpochContext,
    SummaryDraft,
    ValidatedPlan,
    count_o200k,
)

RECEIPT_EXIT_RE = re.compile(r"(?i)(?:exit\s+code[:\s]+(-?\d+)|exited\s+with\s+code\s+(-?\d+))")
RECEIPT_ERR_CODE_RE = re.compile(
    r"\b(?:TS\d{4}|E[A-Z0-9_]{3,20}|ERR_[A-Z0-9_]{3,28}|HTTP\s*[45]\d{2}|[A-Za-z0-9_]+Error|FAILED|FAIL|PASS|ok)\b"
)
QUANT_FACT_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:ms|s|sec|kB|KB|MB|GB|tok|tokens|%|pp|rows|items|files|tests|passed|failed)\b"
    r"|#[1-9]\d{2,5}\b"
    r"|\b[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-/]+\.(?:ts|tsx|js|mjs|py|md|json|tla|rs|go|sh|gz|mp4|svg)\b"
)
READ_ONLY_TOOLS = frozenset(
    {
        "read",
        "read_file",
        "grep",
        "glob",
        "ls",
        "find",
        "search",
        "list",
        "show",
        "sessions",
        "toolsearch",
    }
)


@dataclasses.dataclass(frozen=True)
class SpineTurnItem:
    pos_num: int
    pos: str
    session: str
    kind: str
    signal_score: float
    tokens: int
    line: str


def _is_prior_summary_or_baton(pos: str, entry: dict) -> bool:
    return entry["role"] == "compaction" or pos.startswith("b")


def _extract_call_target(tname: str, raw_args: str) -> str:
    try:
        obj = json.loads(raw_args) if raw_args else {}
    except (json.JSONDecodeError, TypeError):
        obj = {}
    if not isinstance(obj, dict):
        return tname
    for key in ("file_path", "path", "command", "cmd", "url", "pattern", "query", "skill", "description"):
        val = obj.get(key)
        if isinstance(val, str) and val.strip():
            s = " ".join(val.strip().split())
            if key in ("file_path", "path") and "/" in s:
                parts = s.split("/")
                s = "/".join(parts[-3:]) if len(parts) > 3 else s
            elif len(s) > 46:
                s = s[:43] + "..."
            return f"{tname}({s})"
    return tname


def _extract_tool_outcome_micro(tool_text: str) -> str:
    if not tool_text:
        return "empty"
    flat_lines = [ln.strip() for ln in tool_text.splitlines() if ln.strip()]
    if not flat_lines:
        return "empty"
    m_ex = RECEIPT_EXIT_RE.search(tool_text[:600]) or RECEIPT_EXIT_RE.search(tool_text[-600:])
    status = f"exit={m_ex.group(1) or m_ex.group(2)}" if m_ex else ("err" if tool_text.startswith(("[error]", "Error:")) else "ok")
    quants: list[str] = []
    for seg in (flat_lines[0], flat_lines[-1], flat_lines[-2] if len(flat_lines) >= 2 else ""):
        for qm in QUANT_FACT_RE.finditer(seg):
            qv = qm.group(0)
            if qv not in quants:
                quants.append(qv)
            if len(quants) >= 3:
                break
    errs = []
    for em in RECEIPT_ERR_CODE_RE.finditer(tool_text[:800] + " " + tool_text[-800:]):
        ev = em.group(0)
        if ev not in ("ok", "PASS") and ev not in errs:
            errs.append(ev)
        if len(errs) >= 2:
            break
    tail_snip = flat_lines[-1][:54]
    extras = ", ".join((errs + quants)[:3])
    if extras:
        return f"{status} [{extras}]"
    return f"{status} ({tail_snip})"


def _score_assistant_signal(text: str, has_mutating_call: bool) -> float:
    sc = 1.0
    if has_mutating_call:
        sc += 0.55
    q_hits = len(QUANT_FACT_RE.findall(text[:2400]))
    sc += min(1.8, q_hits * 0.35)
    low = text.lower()
    if any(
        k in low
        for k in (
            "root cause",
            "decided",
            "fixed",
            "merged",
            "rejected",
            "refused",
            "failed",
            "passed",
            "concluded",
            "根因",
            "结论",
            "决定",
            "采纳",
            "放弃",
            "回滚",
            "通过",
            "失败",
            "上限",
            "红线",
        )
    ):
        sc += 1.15
    if "=" in text or "`" in text:
        sc += 0.35
    return round(sc, 3)


def build_folded_spine_and_receipts(
    ctx: EpochContext,
    summarized_positions: tuple[str, ...],
    max_tokens_budget: int,
    *,
    include_micro_receipts: bool = True,
    fold_historical: bool = True,
    multi_session: bool = False,
    receipt_max_share: float = 1.0,
    adaptive_asst_clip: bool = False,
) -> str:
    if not summarized_positions or max_tokens_budget < 500:
        return ""
    by_p = ctx.by_pos
    call_to_res: dict[str, list[str]] = {}
    for c_pos, r_pos in ctx.pairs:
        call_to_res.setdefault(c_pos, []).append(r_pos)

    carried_by_pos: dict[int, SpineTurnItem] = {}
    fresh_positions: list[str] = []
    for pos in summarized_positions:
        e = by_p.get(pos)
        if not e:
            continue
        if _is_prior_summary_or_baton(pos, e):
            for ln in e["text"].splitlines():
                if ln.startswith("[e") and (" USER" in ln[:44] or " ASST" in ln[:44] or " ACT" in ln[:44]):
                    tag_end = ln.find(" ")
                    p_str = ln[1:tag_end] if tag_end > 1 else ""
                    if p_str.startswith("e") and p_str[1:].isdigit():
                        p_num = int(p_str[1:])
                        orig_sess = by_p[p_str]["session"] if p_str in by_p else ctx.active_session_id
                        kind = "user" if " USER" in ln[:44] else ("receipt" if " ACT" in ln[:44] else "assistant")
                        sig = 6.0 if kind == "user" else _score_assistant_signal(ln, "->" in ln[:56])
                        carried_by_pos[p_num] = SpineTurnItem(
                            pos_num=p_num,
                            pos=p_str,
                            session=orig_sess,
                            kind=kind,
                            signal_score=sig,
                            tokens=count_o200k(ln) + 1,
                            line=ln,
                        )
        else:
            fresh_positions.append(pos)

    ro_run_names: list[str] = []
    ro_start_pos: str | None = None

    def flush_ro() -> None:
        nonlocal ro_run_names, ro_start_pos
        if include_micro_receipts and len(ro_run_names) >= 3 and ro_start_pos is not None:
            p_num = int(ro_start_pos[1:]) if ro_start_pos[1:].isdigit() else len(carried_by_pos)
            rsess = by_p[ro_start_pos]["session"] if ro_start_pos in by_p else ctx.active_session_id
            stag = f" ({rsess})" if multi_session else ""
            uniq = list(dict.fromkeys(ro_run_names))[:4]
            ln = f"[{ro_start_pos} ACT{stag}]: Read/Search x{len(ro_run_names)} ({', '.join(uniq)})"
            carried_by_pos[p_num] = SpineTurnItem(
                pos_num=p_num,
                pos=ro_start_pos,
                session=rsess,
                kind="receipt",
                signal_score=0.65,
                tokens=count_o200k(ln) + 1,
                line=ln,
            )
        ro_run_names = []
        ro_start_pos = None

    for pos in fresh_positions:
        e = by_p.get(pos)
        if not e:
            continue
        role = e["role"]
        if role not in ("user", "assistant"):
            continue
        p_num = int(pos[1:]) if pos[1:].isdigit() else len(carried_by_pos)
        raw_txt = (e.get("text") or "").strip()
        stag = f" ({e['session']})" if multi_session else ""

        if role == "user":
            flush_ro()
            if (
                not raw_txt
                or raw_txt == "[Request interrupted by user]"
                or raw_txt.startswith(("<task-notification>", "<command-message>loop", "[SYSTEM NOTIFICATION"))
            ):
                continue
            clipped = raw_txt if len(raw_txt) <= 1800 else (raw_txt[:1200] + f" ...[full at {pos}]... " + raw_txt[-500:])
            ln = f"[{pos} USER ({e['session']})]: {' '.join(clipped.split())}"
            carried_by_pos[p_num] = SpineTurnItem(
                pos_num=p_num,
                pos=pos,
                session=e["session"],
                kind="user",
                signal_score=6.0,
                tokens=count_o200k(ln) + 1,
                line=ln,
            )
            continue

        calls = e.get("calls") or []
        is_all_ro = bool(calls) and all(c["name"].lower() in READ_ONLY_TOOLS for c in calls)
        if not raw_txt and is_all_ro:
            if ro_start_pos is None:
                ro_start_pos = pos
            for c in calls[:2]:
                ro_run_names.append(_extract_call_target(c["name"], c["arguments"]))
            continue

        flush_ro()
        mut_receipts: list[str] = []
        if calls:
            res_positions = call_to_res.get(pos) or []
            for idx_c, c in enumerate(calls[:4]):
                is_ro = c["name"].lower() in READ_ONLY_TOOLS
                if is_ro and raw_txt:
                    continue
                tgt = _extract_call_target(c["name"], c["arguments"])
                if include_micro_receipts and idx_c < len(res_positions) and res_positions[idx_c] in by_p:
                    out_m = _extract_tool_outcome_micro(by_p[res_positions[idx_c]]["text"])
                    mut_receipts.append(f"{tgt}->{out_m}")
                else:
                    mut_receipts.append(tgt)

        if not raw_txt and not mut_receipts:
            continue

        if not raw_txt and include_micro_receipts:
            ln = f"[{pos} ACT{stag}]: {'; '.join(mut_receipts)}"
            has_q_or_err = bool(QUANT_FACT_RE.search(ln)) or ("exit=" in ln and "exit=0" not in ln) or ("err" in ln)
            act_sig = 2.15 if has_q_or_err else 0.95
            carried_by_pos[p_num] = SpineTurnItem(
                pos_num=p_num,
                pos=pos,
                session=e["session"],
                kind="receipt",
                signal_score=act_sig,
                tokens=count_o200k(ln) + 1,
                line=ln,
            )
        elif raw_txt:
            call_tag = f" [->{', '.join(c['name'] for c in calls[:4])}]" if calls else ""
            rc_suffix = f" | outcome: {'; '.join(mut_receipts[:2])}" if (include_micro_receipts and mut_receipts) else ""
            flat_t = " ".join(raw_txt.split())
            if adaptive_asst_clip:
                clip_lim = max(920, 2200 - max(0, ctx.epoch - 1) * 90)
                if len(flat_t) > clip_lim:
                    head_k = int(clip_lim * 0.68)
                    tail_k = clip_lim - head_k - 10
                    flat_t = flat_t[:head_k] + " ... " + flat_t[-max(180, tail_k):]
            elif fold_historical and len(flat_t) > 560:
                flat_t = flat_t[:380] + " ... " + flat_t[-160:]
            elif not fold_historical and len(flat_t) > 1800:
                flat_t = flat_t[:1200] + " ... " + flat_t[-500:]
            ln = f"[{pos} ASST{stag}{call_tag}]: {flat_t}{rc_suffix}"
            carried_by_pos[p_num] = SpineTurnItem(
                pos_num=p_num,
                pos=pos,
                session=e["session"],
                kind="assistant",
                signal_score=_score_assistant_signal(raw_txt + rc_suffix, bool(mut_receipts)) + 0.65,
                tokens=count_o200k(ln) + 1,
                line=ln,
            )

    flush_ro()
    ordered = [carried_by_pos[k] for k in sorted(carried_by_pos)]
    if not ordered:
        return ""

    header = "## Folded Chronological User, Milestone Reasoning & Action-Outcome Spine (cold details via Sessions)"
    avail = max(400, max_tokens_budget - count_o200k(header) - 24)
    receipt_cap = int(avail * receipt_max_share)
    if receipt_max_share < 0.99:
        non_rc_tok = sum(it.tokens for it in ordered if it.kind != "receipt")
        rc_items = [it for it in ordered if it.kind == "receipt"]
        rc_tok = sum(it.tokens for it in rc_items)
        if non_rc_tok + min(rc_tok, receipt_cap) <= avail and rc_tok > receipt_cap:
            rc_sorted = sorted(rc_items, key=lambda x: (-x.signal_score, -x.pos_num))
            kept_rc_pos: set[int] = set()
            rc_u = 0
            for it in rc_sorted:
                if rc_u + it.tokens <= receipt_cap:
                    kept_rc_pos.add(it.pos_num)
                    rc_u += it.tokens
            ordered = [it for it in ordered if it.kind != "receipt" or it.pos_num in kept_rc_pos]

    tot_tok = sum(it.tokens for it in ordered)
    if tot_tok <= avail:
        return header + "\n" + "\n".join(it.line for it in ordered)

    n_items = len(ordered)
    max_pos = max(1, ordered[-1].pos_num)
    n_deciles = 10
    kept_idxs: set[int] = set()
    used = 0
    used_rc = 0

    def _can_take(idx_item: int, cap_here: int) -> bool:
        it_here = ordered[idx_item]
        if used + it_here.tokens > cap_here:
            return False
        if it_here.kind == "receipt" and used_rc + it_here.tokens > receipt_cap:
            return False
        return True

    def _take(idx_item: int) -> None:
        nonlocal used, used_rc
        it_here = ordered[idx_item]
        kept_idxs.add(idx_item)
        used += it_here.tokens
        if it_here.kind == "receipt":
            used_rc += it_here.tokens

    user_idxs = [0] + [i for i in range(n_items - 1, 0, -1) if ordered[i].kind == "user"]
    for i in dict.fromkeys(user_idxs):
        if i < n_items and ordered[i].kind == "user" and _can_take(i, int(avail * 0.34)):
            _take(i)

    if receipt_max_share < 0.99:
        rc_reserve = max(160, int(avail * min(0.08, receipt_max_share * 0.65)))
        per_d_rc = max(24, rc_reserve // n_deciles)
        for d in range(n_deciles):
            rc_in_d = sorted(
                [
                    i
                    for i in range(n_items)
                    if i not in kept_idxs
                    and ordered[i].kind == "receipt"
                    and min(n_deciles - 1, int((ordered[i].pos_num / (max_pos + 1)) * n_deciles)) == d
                ],
                key=lambda i: (-ordered[i].signal_score, -ordered[i].pos_num),
            )
            d_rc_u = 0
            for i in rc_in_d:
                if d_rc_u + ordered[i].tokens <= per_d_rc and _can_take(i, avail):
                    _take(i)
                    d_rc_u += ordered[i].tokens

    recent_floor = int(n_items * 0.82)
    for i in range(n_items - 1, recent_floor - 1, -1):
        if i not in kept_idxs and ordered[i].kind != "receipt" and _can_take(i, int(avail * 0.56)):
            _take(i)

    rem_budget = max(0, avail - used)
    per_decile_cap = max(120, rem_budget // n_deciles)
    by_decile: list[list[int]] = [[] for _ in range(n_deciles)]
    for i, it in enumerate(ordered):
        if i not in kept_idxs:
            d = min(n_deciles - 1, int((it.pos_num / (max_pos + 1)) * n_deciles))
            by_decile[d].append(i)

    for d in range(n_deciles):
        cands = sorted(
            by_decile[d],
            key=lambda i: (0 if ordered[i].kind != "receipt" else 1, -ordered[i].signal_score, -ordered[i].pos_num),
        )
        d_used = 0
        for i in cands:
            if d_used + ordered[i].tokens <= per_decile_cap and _can_take(i, avail):
                _take(i)
                d_used += ordered[i].tokens

    if used < avail:
        leftover = sorted(
            [i for i in range(n_items) if i not in kept_idxs],
            key=lambda i: (0 if ordered[i].kind != "receipt" else 1, -ordered[i].signal_score, -ordered[i].pos_num),
        )
        for i in leftover:
            if _can_take(i, avail):
                _take(i)

    chosen_lines = [ordered[i].line for i in sorted(kept_idxs)]
    return header + "\n" + "\n".join(chosen_lines)


def _build_fresh_episode_lines(ctx: EpochContext, fresh_positions: list[str]) -> list[tuple[int, str]]:
    if not fresh_positions:
        return []
    by_p = ctx.by_pos
    sess_groups: list[tuple[str, list[str]]] = []
    cur_s: str | None = None
    cur_list: list[str] = []
    for pos in fresh_positions:
        if pos not in by_p:
            continue
        s = by_p[pos]["session"]
        if s != cur_s and cur_list and cur_s is not None:
            sess_groups.append((cur_s, cur_list))
            cur_list = []
        cur_s = s
        cur_list.append(pos)
    if cur_list and cur_s is not None:
        sess_groups.append((cur_s, cur_list))

    multi_subsession = len(sess_groups) >= 20
    episodes: list[tuple[str, list[str]]] = []
    if multi_subsession:
        episodes = sess_groups
    else:
        target_ep = min(90, max(16, len(fresh_positions) // 20))
        for sid, plist in sess_groups:
            ep_share = max(1, round(target_ep * len(plist) / max(1, len(fresh_positions))))
            step = max(1, (len(plist) + ep_share - 1) // ep_share)
            for st in range(0, len(plist), step):
                episodes.append((sid, plist[st : st + step]))

    ep_df: Counter[str] = Counter()
    ep_data: list[tuple[str, list[str], Counter[str], dict[str, str]]] = []
    for sid, plist in episodes:
        tf: Counter[str] = Counter()
        surface: dict[str, str] = {}
        for p in plist:
            e = by_p[p]
            role = e["role"]
            wt = 3.4 if role == "user" else (1.5 if role == "assistant" else 0.85)
            txt = e["text"]
            if role == "user":
                scan = txt[:8000]
            elif role == "assistant":
                scan = txt[:3500] + (" " + txt[-1500:] if len(txt) > 3500 else "")
            else:
                scan = txt[:1600] + (" " + txt[-800:] if len(txt) > 1600 else "")
            if e.get("calls"):
                call_parts = []
                for c in e["calls"]:
                    ca = c["arguments"]
                    if len(ca) <= 2400:
                        ca_scan = ca
                    else:
                        mid = len(ca) // 2
                        ca_scan = f"{ca[:1200]} {ca[mid - 600 : mid + 600]} {ca[-1000:]}"
                    call_parts.append(f"{c['name']} {ca_scan}")
                scan += " " + " ".join(call_parts)
            for m in WORD_RE.finditer(scan):
                w = _normalize_term(m.group(0))
                if not _is_anchor_term(w):
                    continue
                wl = w.lower()
                tf[wl] += wt
                if wl not in surface or sum(c.isupper() for c in w) > sum(c.isupper() for c in surface[wl]):
                    surface[wl] = w
            for um in UNICODE_SCRIPT_RE.finditer(scan[:4000]):
                uw = um.group(0)
                uwl = uw.lower()
                tf[uwl] += wt * 1.15
                surface.setdefault(uwl, uw)
            if role in ("user", "assistant"):
                for cm in CJK_SEG_RE.finditer(scan[:2500]):
                    cw = cm.group(0)
                    if len(cw) >= 2:
                        tf[cw] += wt * 0.85
                        surface[cw] = cw
        for wl in tf:
            ep_df[wl] += 1
        ep_data.append((sid, plist, tf, surface))

    n_eps = max(1, len(ep_data))
    k_terms = 7 if multi_subsession else 9
    out: list[tuple[int, str]] = []
    for sid, plist, tf, surface in ep_data:
        scored: list[tuple[float, str]] = []
        for wl, tf_val in tf.items():
            w = surface[wl]
            if n_eps >= 10 and ep_df[wl] > int(n_eps * 0.45):
                continue
            spec = 1.0
            if any(c in w for c in "_/.:"):
                spec += 0.85
            if any(c.isdigit() for c in w) and any(c.isalpha() for c in w):
                spec += 0.85
            if sum(1 for c in w if c.isupper()) >= 2:
                spec += 0.75
            idf = math.log(1.0 + n_eps / (1.0 + ep_df[wl]))
            scored.append((math.log1p(tf_val) * spec * idf, w))
        scored.sort(key=lambda x: -x[0])
        anchors = ", ".join(w for _s, w in scored[:k_terms])

        u_snips: list[str] = []
        a_snips: list[str] = []
        for p in plist:
            e = by_p[p]
            clean = " ".join(e["text"].split())
            if (
                not clean
                or clean.startswith(("<task-notification>", "<command-message>loop", "[SYSTEM NOTIFICATION"))
                or clean == "[Request interrupted by user]"
            ):
                continue
            if e["role"] == "user":
                u_snips.append(clean[:42] if multi_subsession else f"{p} U:{clean[:78]}")
            elif not multi_subsession and e["role"] == "assistant" and not e.get("calls") and len(a_snips) < 1:
                a_snips.append(f"{p} A:{clean[:78]}")

        st_num = int(plist[0][1:]) if plist[0][1:].isdigit() else 0
        prev_idx = max(0, st_num - 1)
        prev_pos_str = f"e{prev_idx}"
        same_sess_prev = (plist[0] != "e0") and (prev_pos_str in by_p) and (by_p[prev_pos_str]["session"] == sid)
        if multi_subsession:
            u_preview = " | ".join(u_snips[:2] if len(u_snips) <= 2 else [u_snips[0], u_snips[-1]])
            ln = f'- {plist[0]}..{plist[-1]} (session="{sid}"): [{anchors}] {u_preview}'
        else:
            picked_u = u_snips[:2] if len(u_snips) <= 2 else [u_snips[0], u_snips[-1]]
            notes = " ; ".join(picked_u + a_snips[:1])
            loc_tag = f'session="{sid}", after="{prev_pos_str}"' if same_sess_prev else f'session="{sid}"'
            ln = f"- {plist[0]}..{plist[-1]} ({loc_tag}): [{anchors}] {notes}"
        out.append((st_num, ln))
    return out


def build_decile_stratified_bm25_map(
    ctx: EpochContext,
    summarized_positions: tuple[str, ...],
    max_tokens_budget: int,
) -> str:
    if not summarized_positions or max_tokens_budget < 500:
        return ""
    by_p = ctx.by_pos
    prior_map_by_start: dict[int, str] = {}
    fresh_positions: list[str] = []

    for pos in summarized_positions:
        e = by_p.get(pos)
        if not e:
            continue
        if _is_prior_summary_or_baton(pos, e):
            for ln in e["text"].splitlines():
                if ln.startswith("- e") and ("session=" in ln or ": [" in ln):
                    head_seg = ln[2:].split(" ", 1)[0]
                    start_tag = head_seg.split("..", 1)[0]
                    if start_tag.startswith("e") and start_tag[1:].isdigit():
                        prior_map_by_start[int(start_tag[1:])] = ln
        else:
            fresh_positions.append(pos)

    for st_num, ln in _build_fresh_episode_lines(ctx, fresh_positions):
        prior_map_by_start[st_num] = ln

    if not prior_map_by_start:
        return ""

    all_starts = sorted(prior_map_by_start)
    all_lines = [(st, count_o200k(prior_map_by_start[st]) + 1, prior_map_by_start[st]) for st in all_starts]
    header = "## Whole-Timeline Stratified BM25 Episode Map & Versioned Cold-Log Coordinates"
    avail = max(400, max_tokens_budget - count_o200k(header) - 24)
    tot_tok = sum(x[1] for x in all_lines)
    if tot_tok <= avail:
        return header + "\n" + "\n".join(x[2] for x in all_lines)

    max_pos = max(1, all_starts[-1])
    n_deciles = 10
    per_decile = max(100, avail // n_deciles)
    buckets: list[list[tuple[int, int, str]]] = [[] for _ in range(n_deciles)]
    for item in all_lines:
        d = min(n_deciles - 1, int((item[0] / (max_pos + 1)) * n_deciles))
        buckets[d].append(item)

    kept_starts: set[int] = set()
    used = 0
    for d in range(n_deciles):
        b = buckets[d]
        if not b:
            continue
        b_tok = sum(x[1] for x in b)
        if b_tok <= per_decile:
            for st, tk, _ln in b:
                if used + tk <= avail:
                    kept_starts.add(st)
                    used += tk
        else:
            avg_tk = max(18, b_tok // len(b))
            want_k = max(1, per_decile // avg_tk)
            idxs = sorted(
                {0, len(b) - 1}
                | {min(len(b) - 1, int(round(i * (len(b) - 1) / max(1, want_k - 1)))) for i in range(want_k)}
            )
            for idx_b in idxs:
                st, tk, _ln = b[idx_b]
                if st not in kept_starts and used + tk <= avail:
                    kept_starts.add(st)
                    used += tk

    if used < avail:
        for st, tk, _ln in reversed(all_lines):
            if st not in kept_starts and used + tk <= avail:
                kept_starts.add(st)
                used += tk

    final_lns = [prior_map_by_start[st] for st in sorted(kept_starts)]
    return header + "\n" + "\n".join(final_lns)


def build_session_handoff_baton(
    ctx: EpochContext,
    active_positions: tuple[str, ...],
    next_session_id: str,
    origin_chain: tuple[str, ...],
    sensor_reason: str,
    *,
    include_micro_receipts: bool = True,
    carry_live_tail_share: float = 0.0,
) -> tuple[str, int]:
    baton_budget = min(68_000, int(ctx.profile.window_tokens * (0.118 if carry_live_tail_share > 0 else 0.082)))
    chain_str = " -> ".join(list(origin_chain) + [next_session_id])
    header = "\n".join(
        [
            f"[Kernel Session Handoff Baton — Active session: `{next_session_id}` | relation=`handoff` | origin=`{origin_chain[-1]}`]",
            f"Lineage chain (`origin_chain`): `{chain_str}` (triggered by online Compaction degradation sensor: `{sensor_reason}`).",
            "All ancestor session logs remain immutable and searchable/readable verbatim in this tenant via `Sessions`:",
            '1. Search across ALL ancestor + current sessions (OMIT `sessions`): `{"command": "search", "params": {"text": ["DistinctiveTerm"], "limit": 20}}`',
            '2. Read any ancestor or current session verbatim around a map coordinate (pass the exact `session` id from the coordinate or search hit, and `after="e<prev>"` only when inside that same session; `read` has NO `limit` field):',
            f'   `{{"command": "read", "params": {{"session": "{origin_chain[0]}", "after": "e0"}}}}`',
            "3. Chronological State Rule: later positions (`e<larger>`) supersede earlier ones when a value or plan was revised.",
        ]
    )
    tail_block = ""
    if carry_live_tail_share > 0.0:
        tail_cap = min(22_000, int(ctx.profile.window_tokens * carry_live_tail_share))
        tail_lines: list[str] = []
        used_t = 0
        for p in reversed(active_positions):
            e = ctx.by_pos.get(p)
            if not e or _is_prior_summary_or_baton(p, e):
                continue
            role = e["role"]
            txt = " ".join((e.get("text") or "").strip().split())
            if role == "tool":
                if not txt:
                    continue
                snip = txt if len(txt) <= 700 else (txt[:420] + " ... " + txt[-240:])
                ln = f"  [{p} TOOL]: {snip}"
            elif role in ("user", "assistant"):
                calls = e.get("calls") or []
                ctag = f" [->{','.join(_extract_call_target(c['name'], c['arguments']) for c in calls[:3])}]" if calls else ""
                if not txt and not ctag:
                    continue
                snip = txt if len(txt) <= 1400 else (txt[:950] + " ... " + txt[-400:])
                ln = f"  [{p} {role.upper()}{ctag}]: {snip}"
            else:
                continue
            lt = count_o200k(ln) + 1
            if used_t + lt > tail_cap:
                if used_t > 0:
                    break
                continue
            tail_lines.append(ln)
            used_t += lt
        if tail_lines:
            tail_lines.reverse()
            tail_block = "## Immediate Pre-Handoff Live Working Context (verbatim recent turns from origin session)\n" + "\n".join(tail_lines)

    room = max(2400, baton_budget - count_o200k(header) - count_o200k(tail_block) - 240)
    map_budget = int(room * 0.36)
    ep_map = build_decile_stratified_bm25_map(ctx, active_positions, max_tokens_budget=map_budget)
    spine_budget = max(1200, room - count_o200k(ep_map))
    spine_txt = build_folded_spine_and_receipts(
        ctx,
        active_positions,
        max_tokens_budget=spine_budget,
        include_micro_receipts=include_micro_receipts,
        fold_historical=True,
        multi_session=True,
        receipt_max_share=0.14 if carry_live_tail_share > 0 else 1.0,
        adaptive_asst_clip=carry_live_tail_share > 0,
    )
    body = "\n\n".join(p for p in (header, spine_txt, tail_block, ep_map) if p).strip()
    return body, count_o200k(body)


class DecileFoldedSpineWzStrategy:
    adaptive_session_handoff = False

    def __init__(
        self,
        name: str,
        *,
        traj_retain_share: float = 0.088,
        include_micro_receipts: bool = True,
        fold_historical: bool = True,
        receipt_max_share: float = 1.0,
        adaptive_asst_clip: bool = False,
        map_room_share: float = 0.46,
        parallel_lookup_hint: bool = False,
    ) -> None:
        self.name = name
        self.traj_retain_share = traj_retain_share
        self.include_micro_receipts = include_micro_receipts
        self.fold_historical = fold_historical
        self.receipt_max_share = receipt_max_share
        self.adaptive_asst_clip = adaptive_asst_clip
        self.map_room_share = map_room_share
        self.parallel_lookup_hint = parallel_lookup_hint
        self._dialogue_delegate = CompleteEpistemicSpineWzStrategy()

    def _is_dialogue(self, ctx: EpochContext, positions: list[str] | tuple[str, ...]) -> bool:
        tot_tok = sum(ctx.by_pos[p]["tokens"] for p in positions if p in ctx.by_pos)
        tool_tok = sum(
            ctx.by_pos[p]["tokens"]
            for p in positions
            if p in ctx.by_pos and (ctx.by_pos[p]["role"] == "tool" or bool(ctx.by_pos[p].get("calls")))
        )
        return (tool_tok / max(1, tot_tok)) < 0.25

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        budget_view = ctx.bridge.check_budget(ctx.sandbox_id, ctx.fixed_frame_tokens, ctx.up_to_index)
        active_pos = list(budget_view["activePositions"])
        if self._is_dialogue(ctx, active_pos):
            return self._dialogue_delegate.plan_epoch(ctx)
        eff_ret = min(self.traj_retain_share, 0.078) if ctx.model.startswith("google/") else self.traj_retain_share
        return plan_density_aware_retention(
            ctx,
            retain_share=eff_ret,
            tail_fraction=0.56,
            keep_short_assistant_conclusions=True,
        )

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        if self._is_dialogue(ctx, plan.summarized_positions):
            return self._dialogue_delegate.build_summary(ctx, plan, runs_dir, replica)

        sids = {ctx.by_pos[p]["session"] for p in plan.summarized_positions if p in ctx.by_pos}
        sids.add(ctx.active_session_id)
        multi_sess = len(sids) > 1
        header = sessions_syntax_card(ctx.active_session_id, multi_session=multi_sess)
        if self.parallel_lookup_hint:
            header += (
                "\n[Multi-Epoch Parallel Verification Rule]: When verifying historical facts or answering retrospective questions across a multi-epoch log, "
                "issue up to 3-4 parallel `Sessions` (`search` or `read` around the map's `after=\"e<N>\"` coordinate) calls in the same turn, "
                "and once a search hit points to `e<K>`, call `read` with `after=\"e<K-3>\"` to inspect surrounding command arguments and reasoning. "
                "When directly continuing an ongoing task whose active files and immediate next action are already clear in the retained tail, act directly without redundant `Sessions` searches."
            )
        safe_share = 0.125 if ctx.model.startswith("google/") else 0.138
        safe_guard = int(ctx.profile.window_tokens * safe_share)
        total_room = max(1600, safe_guard - plan.retained_tokens - count_o200k(header) - 320)

        map_budget = min(int(ctx.profile.window_tokens * (0.020 if self.map_room_share < 0.40 else 0.025)), int(total_room * self.map_room_share))
        ep_map = build_decile_stratified_bm25_map(ctx, plan.summarized_positions, max_tokens_budget=map_budget)
        used_map = count_o200k(ep_map)

        spine_budget = max(800, total_room - used_map)
        spine_txt = build_folded_spine_and_receipts(
            ctx,
            plan.summarized_positions,
            max_tokens_budget=spine_budget,
            include_micro_receipts=self.include_micro_receipts,
            fold_historical=self.fold_historical,
            multi_session=multi_sess,
            receipt_max_share=self.receipt_max_share,
            adaptive_asst_clip=self.adaptive_asst_clip,
        )
        parts = [p for p in (header, spine_txt, ep_map) if p]
        body = "\n\n".join(parts).strip()
        return SummaryDraft(text=body, summary_tokens=count_o200k(body), attempts=(), outcome="completed")


class AdaptiveSessionHandoffStrategyWrapper:
    adaptive_session_handoff = True

    def __init__(
        self,
        name: str,
        inner: CompactionStrategy,
        *,
        epsilon: float = 0.05,
        state_folding_mu: float = 0.82,
        include_micro_receipts: bool = True,
        carry_live_tail_share: float = 0.0,
    ) -> None:
        self.name = name
        self.inner = inner
        self.handoff_epsilon = epsilon
        self.state_folding_mu = state_folding_mu
        self.include_micro_receipts = include_micro_receipts
        self.carry_live_tail_share = carry_live_tail_share

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        return self.inner.plan_epoch(ctx)

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        return self.inner.build_summary(ctx, plan, runs_dir, replica)

    def build_handoff_baton(
        self,
        ctx: EpochContext,
        active_positions: tuple[str, ...],
        next_session_id: str,
        origin_chain: tuple[str, ...],
        sensor_reason: str,
    ) -> tuple[str, int]:
        return build_session_handoff_baton(
            ctx,
            active_positions,
            next_session_id,
            origin_chain,
            sensor_reason,
            include_micro_receipts=self.include_micro_receipts,
            carry_live_tail_share=self.carry_live_tail_share,
        )


_R6B = DecileFoldedSpineWzStrategy(
    "r6b-folded-receipt-wz-0llm",
    traj_retain_share=0.088,
    include_micro_receipts=True,
    fold_historical=True,
)
_R5A = CompleteEpistemicSpineWzStrategy()

_R7 = DecileFoldedSpineWzStrategy(
    "r7-budgeted-folded-wz-0llm",
    traj_retain_share=0.085,
    include_micro_receipts=True,
    fold_historical=True,
    receipt_max_share=0.14,
    adaptive_asst_clip=True,
    map_room_share=0.33,
    parallel_lookup_hint=True,
)
_R8 = DecileFoldedSpineWzStrategy(
    "r8-tail94-folded-wz-0llm",
    traj_retain_share=0.094,
    include_micro_receipts=True,
    fold_historical=True,
    receipt_max_share=0.14,
    adaptive_asst_clip=True,
    map_room_share=0.33,
    parallel_lookup_hint=True,
)

MULTIEPOCH_CANDIDATES: dict[str, CompactionStrategy] = {
    "r6a-decile-map-wz-0llm": DecileFoldedSpineWzStrategy(
        "r6a-decile-map-wz-0llm",
        traj_retain_share=0.078,
        include_micro_receipts=False,
        fold_historical=True,
    ),
    "r6b-folded-receipt-wz-0llm": _R6B,
    "r7-budgeted-folded-wz-0llm": _R7,
    "r8-tail94-folded-wz-0llm": _R8,
    "ablate-r6b-no-folding": DecileFoldedSpineWzStrategy(
        "ablate-r6b-no-folding",
        traj_retain_share=0.088,
        include_micro_receipts=True,
        fold_historical=False,
    ),
    "ablate-r6b-no-receipts": DecileFoldedSpineWzStrategy(
        "ablate-r6b-no-receipts",
        traj_retain_share=0.088,
        include_micro_receipts=False,
        fold_historical=True,
    ),
    "r5a-adaptive-handoff": AdaptiveSessionHandoffStrategyWrapper(
        "r5a-adaptive-handoff",
        _R5A,
        epsilon=0.05,
        state_folding_mu=0.08,
        include_micro_receipts=False,
    ),
    "r6b-adaptive-handoff": AdaptiveSessionHandoffStrategyWrapper(
        "r6b-adaptive-handoff",
        _R6B,
        epsilon=0.05,
        state_folding_mu=0.82,
        include_micro_receipts=True,
    ),
    "r7-adaptive-handoff": AdaptiveSessionHandoffStrategyWrapper(
        "r7-adaptive-handoff",
        _R7,
        epsilon=0.05,
        state_folding_mu=0.84,
        include_micro_receipts=True,
    ),
    "r8-adaptive-handoff": AdaptiveSessionHandoffStrategyWrapper(
        "r8-adaptive-handoff",
        _R8,
        epsilon=0.05,
        state_folding_mu=0.84,
        include_micro_receipts=True,
        carry_live_tail_share=0.032,
    ),
}
