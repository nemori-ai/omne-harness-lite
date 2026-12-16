from __future__ import annotations

import math
import re
from collections import Counter
from pathlib import Path

from strategies import (
    EpochContext,
    SummaryDraft,
    ToolEvictionPointerStrategy,
    ValidatedPlan,
    _to_validated,
    count_o200k,
    run_product_summary_call,
)

WORD_RE = re.compile(r"\b[A-Za-z0-9_./:-]{3,56}\b")
UNICODE_SCRIPT_RE = re.compile(r"[À-ɏЀ-ӿ؀-ۿ぀-ヿ가-힯]{3,32}")
CJK_SEG_RE = re.compile(r"[一-鿿]{2,10}")

STOP_TERMS = {
    "the",
    "this",
    "that",
    "these",
    "those",
    "there",
    "their",
    "they",
    "what",
    "when",
    "where",
    "which",
    "while",
    "with",
    "from",
    "have",
    "here",
    "how",
    "into",
    "just",
    "like",
    "make",
    "more",
    "most",
    "much",
    "must",
    "need",
    "next",
    "none",
    "null",
    "only",
    "other",
    "over",
    "same",
    "some",
    "such",
    "sure",
    "take",
    "than",
    "then",
    "time",
    "true",
    "false",
    "user",
    "very",
    "want",
    "well",
    "were",
    "will",
    "work",
    "would",
    "your",
    "also",
    "after",
    "before",
    "about",
    "because",
    "between",
    "could",
    "first",
    "good",
    "great",
    "know",
    "let",
    "look",
    "many",
    "might",
    "please",
    "right",
    "should",
    "since",
    "still",
    "thank",
    "thanks",
    "think",
    "through",
    "today",
    "under",
    "using",
    "used",
    "file",
    "json",
    "http",
    "https",
    "dear",
    "sincerely",
    "company",
    "not",
    "our",
    "various",
    "given",
    "can",
    "are",
    "was",
    "for",
    "and",
    "but",
    "you",
    "yes",
    "step",
    "note",
    "tips",
    "tip",
    "part",
    "list",
    "item",
    "option",
    "options",
    "however",
    "overall",
    "example",
    "examples",
    "summary",
    "conclusion",
    "important",
    "additional",
    "specifically",
    "finally",
    "second",
    "third",
    "fourth",
    "fifth",
    "help",
    "find",
    "give",
    "tell",
    "keep",
    "mind",
    "later",
    "write",
    "plan",
    "planning",
    "assistant",
    "tool",
    "command",
    "params",
    "output",
    "result",
    "return",
    "returns",
    "string",
    "number",
    "object",
}


def sessions_syntax_card(active_session_id: str, multi_session: bool = False) -> str:
    if multi_session:
        return "\n".join(
            [
                "[Pre-compaction Multi-Session Log Access]",
                "This conversation spans multiple sub-sessions (`..._s1`, `..._s2`, ...). Call `Sessions` using ONLY these exact wrapped JSON shapes:",
                "1. Search across ALL sub-sessions (OMIT `sessions`; all words in `text` must appear in the same message, or use `regex` for `TermA|TermB`):",
                '   `{"command": "search", "params": {"text": ["DistinctiveTerm"], "limit": 20}}`',
                '   or `{"command": "search", "params": {"regex": "TermA|TermB", "limit": 20}}`',
                "2. Read a sub-session's messages verbatim (pass ONLY `session` — the exact sub-session id from the directory or search hit, e.g. `..._s144` — or pass `session` + `cursor` from a previous `read` page's `next` field; do NOT pass `limit` to `read`, and do NOT pass `after` unless the position is inside that same sub-session):",
                f'   `{{"command": "read", "params": {{"session": "{active_session_id}"}}}}`',
                "3. Chronological State Rule: when multiple sub-sessions mention a goal, schedule, preference, or number that changed over time, the LATER position (`e<larger>`) / later date supersedes earlier ones unless asked about the initial baseline.",
            ]
        )
    return "\n".join(
        [
            f'[Pre-compaction Session Log Access — Active session id: `"{active_session_id}"`.]',
            "Every omitted entry remains verbatim in the session log. Call `Sessions` using ONLY this exact wrapped JSON shape:",
            '1. Keyword search (all terms in `text` must appear in the same message; keep `text` to 1-2 distinctive terms or use `regex` for `termA|termB`):',
            '   `{"command": "search", "params": {"text": ["DistinctiveTerm"], "limit": 15}}`',
            '   or `{"command": "search", "params": {"regex": "TermA|TermB", "limit": 15}}`',
            "2. Verbatim page read starting right after position `e<N-1>` (returns ~32 KiB around `e<N>`..`e<N+K>`; NEVER combine `after` with `cursor`, `backward`, or `inherited`, and `read` has NO `limit` field):",
            f'   `{{"command": "read", "params": {{"session": "{active_session_id}", "after": "e0"}}}}`',
            '3. Continue reading next page from a `read` response `next` token (`next != "none"`):',
            f'   `{{"command": "read", "params": {{"session": "{active_session_id}", "cursor": "<next_token>"}}}}`',
        ]
    )


def _is_anchor_term(word: str) -> bool:
    if len(word) < 3 or len(word) > 38 or word.lower() in STOP_TERMS:
        return False
    if set(word) <= {"_", "-", ".", "/", ":"}:
        return False
    if word.startswith(("toolu_", "call_")) or (len(word) >= 22 and "/" not in word and "." not in word and sum(c.isupper() for c in word) >= 3 and sum(c.islower() for c in word) >= 3 and sum(c.isdigit() for c in word) >= 2):
        return False
    if word[0].isupper():
        return True
    if any(ch in word for ch in "_/.-:"):
        return True
    if any(ch.isdigit() for ch in word):
        return True
    return False


def _normalize_term(raw: str) -> str:
    w = raw.strip(".,:;()[]{}<>\"'_*#/-")
    if "/" in w and len(w) > 34:
        parts = [p for p in w.split("/") if p]
        w = "/".join(parts[-2:]) if len(parts) >= 2 else w[-34:]
    return w


def build_bm25_episode_index(
    ctx: EpochContext,
    summarized_positions: tuple[str, ...],
    max_tokens_budget: int,
) -> str:
    if not summarized_positions or max_tokens_budget < 400:
        return ""

    by_p = ctx.by_pos
    prior_comp_blocks: list[str] = []
    regular_positions: list[str] = []
    for pos in summarized_positions:
        e = by_p.get(pos)
        if not e:
            continue
        if e["role"] == "compaction":
            prior_comp_blocks.append(e["text"])
        else:
            regular_positions.append(pos)

    carry_header = ""
    if prior_comp_blocks:
        carry_cap = int(max_tokens_budget * 0.42)
        map_lines_only = [
            ln
            for blk in prior_comp_blocks[-2:]
            for ln in blk.splitlines()
            if ln.startswith("- e") and ("session=" in ln or "after=" in ln or ": [" in ln)
        ]
        joined_prior = "\n".join(map_lines_only)
        if count_o200k(joined_prior) > carry_cap and map_lines_only:
            stride_p = max(1, (count_o200k(joined_prior) + carry_cap - 1) // max(1, carry_cap))
            joined_prior = "\n".join(map_lines_only[::stride_p])
        if joined_prior:
            carry_header = "## Earlier Compacted Epochs Index\n" + joined_prior + "\n\n"
            max_tokens_budget = max(600, max_tokens_budget - count_o200k(carry_header))

    if not regular_positions:
        return carry_header.strip()

    sess_groups: list[tuple[str, list[str]]] = []
    cur_s: str | None = None
    cur_list: list[str] = []
    for pos in regular_positions:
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
        target_ep = min(115, max(20, len(regular_positions) // 18))
        for sid, plist in sess_groups:
            ep_share = max(1, round(target_ep * len(plist) / max(1, len(regular_positions))))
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
    lines = ["## Chronological Session Map & Literal Search Anchors (omitted range)"]
    k_terms = 7 if multi_subsession else 9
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
                or clean.startswith("<task-notification>")
                or clean.startswith("<command-message>loop")
                or clean == "[Request interrupted by user]"
            ):
                continue
            if e["role"] == "user":
                u_snips.append(clean[:42] if multi_subsession else f"{p} U:{clean[:78]}")
            elif not multi_subsession and e["role"] == "assistant" and not e.get("calls") and len(a_snips) < 1:
                a_snips.append(f"{p} A:{clean[:78]}")

        prev_idx = max(0, int(plist[0][1:]) - 1) if plist[0][1:].isdigit() else 0
        if multi_subsession:
            u_preview = " | ".join(u_snips[:2] if len(u_snips) <= 2 else [u_snips[0], u_snips[-1]])
            lines.append(f'- {plist[0]}..{plist[-1]} (session="{sid}"): [{anchors}] {u_preview}')
        else:
            picked_u = u_snips[:2] if len(u_snips) <= 2 else [u_snips[0], u_snips[-1]]
            notes = " ; ".join(picked_u + a_snips[:1])
            first_of_sess = plist[0] == regular_positions[0] or by_p[plist[0]]["session"] != by_p[regular_positions[max(0, regular_positions.index(plist[0]) - 1)]]["session"]
            loc_tag = f'session="{sid}"' if first_of_sess else f'session="{sid}", after="e{prev_idx}"'
            lines.append(f"- {plist[0]}..{plist[-1]} ({loc_tag}): [{anchors}] {notes}")

    rendered = "\n".join(lines)
    if count_o200k(rendered) > max_tokens_budget and len(lines) > 12:
        header_line, body_lines = lines[0], lines[1:]
        ratio = max_tokens_budget / max(1, count_o200k(rendered))
        keep_n = max(10, int(len(body_lines) * ratio * 0.94))
        if keep_n < len(body_lines):
            idxs = sorted({min(len(body_lines) - 1, int(round(i * (len(body_lines) - 1) / max(1, keep_n - 1)))) for i in range(keep_n)})
            rendered = "\n".join([header_line] + [body_lines[i] for i in idxs])
    return (carry_header + rendered).strip()


def plan_density_aware_retention(
    ctx: EpochContext,
    *,
    retain_share: float = 0.102,
    tail_fraction: float = 0.50,
    keep_short_assistant_conclusions: bool = True,
) -> ValidatedPlan:
    budget_view = ctx.bridge.check_budget(ctx.sandbox_id, ctx.fixed_frame_tokens, ctx.up_to_index)
    active_pos = list(budget_view["activePositions"])
    if len(active_pos) <= 2:
        return _to_validated(
            ctx.bridge.plan_epoch(ctx.sandbox_id, fixed_frame_tokens=ctx.fixed_frame_tokens, up_to_index=ctx.up_to_index)
        )
    pos_set = set(active_pos)
    parent = {p: p for p in active_pos}

    def find(x: str) -> str:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for c, r in ctx.pairs:
        if c in pos_set and r in pos_set:
            parent[find(r)] = find(c)
    units_map: dict[str, list[str]] = {}
    for p in active_pos:
        units_map.setdefault(find(p), []).append(p)
    ordered_units = list(units_map.values())

    target_budget = int(ctx.profile.window_tokens * retain_share)
    kept_units: set[int] = set()
    used = 0

    def unit_tokens(u: list[str]) -> int:
        return sum(ctx.by_pos[p]["tokens"] if p in ctx.by_pos else 1200 for p in u)

    total_active_tok = sum(unit_tokens(u) for u in ordered_units)
    if total_active_tok <= target_budget and len(ordered_units) > 1:
        first_ut = unit_tokens(ordered_units[0])
        target_budget = max(512, min(target_budget, int((total_active_tok - first_ut) * 0.90)))

    tail_cap = int(target_budget * tail_fraction)
    for idx in range(len(ordered_units) - 1, -1, -1):
        ut = unit_tokens(ordered_units[idx])
        if used + ut <= tail_cap:
            kept_units.add(idx)
            used += ut
        elif ut < 14_000 and not kept_units:
            kept_units.add(idx)
            used += ut
        else:
            break

    distinct_sessions = len({ctx.by_pos[p]["session"] for p in active_pos if p in ctx.by_pos})
    user_share_cap = 0.62 if distinct_sessions >= 20 else 0.82
    user_cap = int(target_budget * user_share_cap)
    candidate_user_idxs = [0] + list(range(len(ordered_units) - 1, 0, -1))
    for idx in candidate_user_idxs:
        if idx in kept_units or idx >= len(ordered_units):
            continue
        u = ordered_units[idx]
        if len(u) == 1 and u[0] in ctx.by_pos and ctx.by_pos[u[0]]["role"] == "user":
            txt = ctx.by_pos[u[0]]["text"].strip()
            if txt == "[Request interrupted by user]" or txt.startswith("<task-notification>"):
                continue
            ut = unit_tokens(u)
            if (idx == 0 and ut <= int(target_budget * 0.25)) or (ut <= 6_500 and used + ut <= user_cap):
                kept_units.add(idx)
                used += ut

    if keep_short_assistant_conclusions and distinct_sessions < 20 and used < target_budget:
        asst_candidates: list[tuple[float, int, int]] = []
        for idx in range(len(ordered_units) - 1, -1, -1):
            if idx in kept_units:
                continue
            u = ordered_units[idx]
            if len(u) == 1 and u[0] in ctx.by_pos and ctx.by_pos[u[0]]["role"] == "assistant":
                ut = unit_tokens(u)
                if 35 <= ut <= 2_400:
                    txt = ctx.by_pos[u[0]]["text"]
                    recency = 0.65 + 0.35 * (idx / max(1, len(ordered_units)))
                    has_struct = 1.25 if ("=" in txt or "`" in txt or ":" in txt) else 1.0
                    density = (recency * has_struct) / math.sqrt(max(40, ut))
                    asst_candidates.append((density, idx, ut))
        asst_candidates.sort(key=lambda x: -x[0])
        for _sc, idx, ut in asst_candidates:
            if used + ut <= target_budget:
                kept_units.add(idx)
                used += ut

    if len(kept_units) == len(ordered_units) and ordered_units:
        for drop_cand in range(len(ordered_units)):
            if drop_cand in kept_units:
                kept_units.discard(drop_cand)
                break

    pos_rank = {p: i for i, p in enumerate(active_pos)}
    chosen = sorted(
        [p for idx, u in enumerate(ordered_units) if idx in kept_units for p in u],
        key=lambda p: pos_rank[p],
    )
    return _to_validated(
        ctx.bridge.plan_epoch(
            ctx.sandbox_id,
            fixed_frame_tokens=ctx.fixed_frame_tokens,
            up_to_index=ctx.up_to_index,
            custom_retained=chosen,
            custom_cover_to=active_pos[-1],
        )
    )


class SyntaxCardObsMaskStrategy:
    name = "r1a-syntax-obsmask"

    def __init__(self, retain_share: float = 0.115) -> None:
        self._delegate = ToolEvictionPointerStrategy(retain_share=retain_share, max_pointer_lines=120)

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        return self._delegate.plan_epoch(ctx)

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        sids = {ctx.by_pos[p]["session"] for p in plan.summarized_positions if p in ctx.by_pos}
        lines = [
            sessions_syntax_card(ctx.active_session_id, multi_session=len(sids) > 1),
            "",
            "Omitted entries index:",
        ]
        step = max(1, len(plan.summarized_positions) // 140)
        for pos in plan.summarized_positions[::step]:
            e = ctx.by_pos.get(pos)
            if not e:
                continue
            head = " ".join(e["text"].split())[:120]
            lines.append(f"- {pos} ({e['session']}, {e['role']}, {len(e['text'])}c): {head}")
        body = "\n".join(lines)
        return SummaryDraft(text=body, summary_tokens=count_o200k(body), attempts=(), outcome="completed")


class ZeroLlmWynerZivMapStrategy:
    name = "r1b-wyner-ziv-0llm"

    def __init__(self, retain_share: float = 0.096, index_share: float = 0.032) -> None:
        self.retain_share = retain_share
        self.index_share = index_share

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        return plan_density_aware_retention(
            ctx,
            retain_share=self.retain_share,
            tail_fraction=0.50,
            keep_short_assistant_conclusions=True,
        )

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        sids = {ctx.by_pos[p]["session"] for p in plan.summarized_positions if p in ctx.by_pos}
        header = sessions_syntax_card(ctx.active_session_id, multi_session=len(sids) > 1)
        safe_guard = int(ctx.profile.window_tokens * 0.134)
        avail_for_index = min(
            int(ctx.profile.window_tokens * self.index_share),
            max(800, safe_guard - plan.retained_tokens - count_o200k(header) - 250),
        )
        ep_map = build_bm25_episode_index(ctx, plan.summarized_positions, max_tokens_budget=avail_for_index)
        body = f"{header}\n\n{ep_map}".strip()
        return SummaryDraft(text=body, summary_tokens=count_o200k(body), attempts=(), outcome="completed")


class AdaptiveBimodalLedgerStrategy:
    name = "r2a-adaptive-ledger"

    def __init__(self, retain_share: float = 0.092, index_share: float = 0.026) -> None:
        self.retain_share = retain_share
        self.index_share = index_share

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        return plan_density_aware_retention(
            ctx,
            retain_share=self.retain_share,
            tail_fraction=0.48,
            keep_short_assistant_conclusions=True,
        )

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        sids = {ctx.by_pos[p]["session"] for p in plan.summarized_positions if p in ctx.by_pos}
        header = sessions_syntax_card(ctx.active_session_id, multi_session=len(sids) > 1)
        safe_guard = int(ctx.profile.window_tokens * 0.134)
        reserve_for_llm = min(3_800, max(1_200, int(ctx.profile.window_tokens * 0.012)))
        avail_for_index = min(
            int(ctx.profile.window_tokens * self.index_share),
            max(600, safe_guard - plan.retained_tokens - count_o200k(header) - reserve_for_llm - 300),
        )
        ep_map = build_bm25_episode_index(ctx, plan.summarized_positions, max_tokens_budget=avail_for_index)
        footer = f"{header}\n\n{ep_map}".strip()

        if runs_dir is None:
            stub = f"[Stage-0 dry-run adaptive ledger covering {len(plan.summarized_positions)} entries]\n\n{footer}"
            return SummaryDraft(text=stub, summary_tokens=count_o200k(stub), attempts=(), outcome="stage0-dry-run")

        import orclient
        from strategies import _wire_body

        skel_cap = min(190_000, int(ctx.profile.max_single_call_input(16_000) * 0.45))
        raw_skel: list[tuple[int, str, int, str]] = []
        for idx_p, pos in enumerate(plan.summarized_positions):
            e = ctx.by_pos.get(pos)
            if not e:
                continue
            role = e["role"]
            txt = e["text"].strip()
            if role == "compaction":
                rendered = f"[{pos} PRIOR_COMPACTION]\n{txt[:12000]}"
            elif role == "user":
                if txt == "[Request interrupted by user]" or txt.startswith("<task-notification>"):
                    continue
                rendered = f"[{pos} USER ({e['session']})]: {txt[:6000]}"
            elif role == "assistant":
                call_Desc = ""
                if e.get("calls"):
                    call_Desc = " calls=" + ",".join(f"{c['name']}({c['arguments'][:180]})" for c in e["calls"][:4])
                if not txt and not call_Desc:
                    continue
                rendered = f"[{pos} ASSISTANT]{call_Desc}: {txt[:3200]}"
            else:
                if not txt:
                    continue
                flat = " ".join(txt.split())
                preview = flat[:220] + (" ... " + flat[-140:] if len(flat) > 400 else "")
                rendered = f"[{pos} TOOL]: {preview}"
            raw_skel.append((idx_p, role, count_o200k(rendered) + 4, rendered))

        total_sk = sum(x[2] for x in raw_skel)
        if total_sk <= skel_cap:
            chosen_lines = [x[3] for x in raw_skel]
        else:
            kept: set[int] = set()
            used_sk = 0
            for target_roles, cap_share in ((("compaction", "user"), 0.50), (("assistant",), 0.85), (("tool",), 1.0)):
                cand = [i for i, (_ip, r, _t, _s) in enumerate(raw_skel) if r in target_roles and i not in kept]
                if not cand:
                    continue
                budget_here = int(skel_cap * cap_share) - used_sk
                if budget_here <= 0:
                    continue
                sum_c = sum(raw_skel[i][2] for i in cand)
                stride = 1 if sum_c <= budget_here else max(1, int(round(sum_c / max(1, budget_here))))
                for i in cand[::stride]:
                    if used_sk + raw_skel[i][2] <= int(skel_cap * cap_share):
                        kept.add(i)
                        used_sk += raw_skel[i][2]
            chosen_lines = [raw_skel[i][3] for i in sorted(kept)]

        ledger_inst = (
            "Write a compact, factual State & Evolution Ledger (strictly under 1,400 words) for the omitted session history above. "
            "Do NOT write filler prose. Use these exact 4 sections:\n"
            "1. **Goals & Active Constraints**: User's original request and every later rule, override, exception, or persona/format constraint (quote exact numbers/identifiers; explicitly mark if a later rule overrode an earlier one).\n"
            "2. **State Evolution & Cancelled/Superseded Approaches**: Chronological timeline distinguishing baseline values vs final tuned values, and approaches tried then cancelled/backed out with the exact technical reason.\n"
            "3. **Concrete Artifacts, Configs & Quantitative Findings**: Exact file paths, theorem/function names, env vars with values, dates, names, and benchmark numbers.\n"
            "4. **Completed vs Remaining Work**: What is finished and verified vs open next steps."
        )
        prompt_msg = {"role": "user", "content": "\n".join(chosen_lines) + "\n\n" + ledger_inst}
        body = _wire_body(ctx.model, [], [prompt_msg], [], None, 8_192)
        reply = orclient.call(runs_dir, "summary", body, f"{replica}#e{ctx.epoch}ledger")
        attempt_info = {
            "shape": "skeleton-ledger",
            "ok": not bool(reply["error"]),
            "error": reply["error"],
            "finish": reply["finish"],
            "prompt": reply["usage"].get("prompt_tokens"),
            "completion": reply["usage"].get("completion_tokens"),
            "cached": (reply["usage"].get("prompt_tokens_details") or {}).get("cached_tokens"),
            "cost": reply.get("cost"),
            "elapsed": reply.get("elapsed"),
        }
        llm_txt = (reply.get("text") or "").strip() if not reply["error"] else ""
        if not llm_txt:
            return SummaryDraft(text=footer, summary_tokens=count_o200k(footer), attempts=(attempt_info,), outcome="completed")
        if count_o200k(llm_txt) > reserve_for_llm:
            words = llm_txt.splitlines()
            trimmed_lines: list[str] = []
            used_l = 0
            for ln in words:
                lt = count_o200k(ln) + 1
                if used_l + lt > reserve_for_llm:
                    break
                trimmed_lines.append(ln)
                used_l += lt
            llm_txt = "\n".join(trimmed_lines)
        full_text = f"## Session State & Evolution Ledger\n{llm_txt}\n\n{footer}".strip()
        return SummaryDraft(
            text=full_text,
            summary_tokens=count_o200k(full_text),
            attempts=(attempt_info,),
            outcome="completed",
        )


def extract_reasoning_spine(
    ctx: EpochContext,
    summarized_positions: tuple[str, ...],
    max_tokens_budget: int,
) -> str:
    if not summarized_positions or max_tokens_budget < 500:
        return ""
    by_p = ctx.by_pos
    prior_spine_lines: list[str] = []
    for pos in summarized_positions:
        e = by_p.get(pos)
        if e and e["role"] == "compaction":
            for ln in e["text"].splitlines():
                if ln.startswith("[e") and (" USER" in ln[:28] or " ASST" in ln[:28]):
                    prior_spine_lines.append(ln)
    carry_spine_prefix = ""
    if prior_spine_lines:
        carry_cap_s = int(max_tokens_budget * 0.42)
        joined_s = "\n".join(prior_spine_lines)
        if count_o200k(joined_s) > carry_cap_s:
            u_lns = [(i, l) for i, l in enumerate(prior_spine_lines) if " USER" in l[:28]]
            a_lns = [(i, l) for i, l in enumerate(prior_spine_lines) if " USER" not in l[:28]]
            kept_l: dict[int, str] = {}
            used_l = 0
            for i, l in u_lns:
                lt = count_o200k(l) + 1
                if used_l + lt <= int(carry_cap_s * 0.60):
                    kept_l[i] = l
                    used_l += lt
            if a_lns and used_l < carry_cap_s:
                rem_b = carry_cap_s - used_l
                tot_a = sum(count_o200k(l) + 1 for _i, l in a_lns)
                st_a = max(1, int(round(tot_a / max(1, rem_b))))
                for i, l in a_lns[::st_a]:
                    lt = count_o200k(l) + 1
                    if used_l + lt <= carry_cap_s:
                        kept_l[i] = l
                        used_l += lt
            joined_s = "\n".join(kept_l[i] for i in sorted(kept_l))
        carry_spine_prefix = "## Earlier Epochs Reasoning Spine\n" + joined_s + "\n\n"
        max_tokens_budget = max(400, max_tokens_budget - count_o200k(carry_spine_prefix))

    spine_items: list[tuple[int, str, int, str]] = []
    for idx, pos in enumerate(summarized_positions):
        e = by_p.get(pos)
        if not e:
            continue
        role = e["role"]
        if role not in ("user", "assistant"):
            continue
        raw_txt = (e["text"] or "").strip()
        if role == "user":
            if (
                not raw_txt
                or raw_txt == "[Request interrupted by user]"
                or raw_txt.startswith("<task-notification>")
                or raw_txt.startswith("<command-message>loop")
            ):
                continue
            clipped = raw_txt if len(raw_txt) <= 3600 else (raw_txt[:2400] + "\n...[pasted block clipped; full text at " + pos + "]...\n" + raw_txt[-900:])
            rendered = f"[{pos} USER ({e['session']})]: {clipped}"
            spine_items.append((idx, "user", count_o200k(rendered) + 2, rendered))
        else:
            call_tags = ""
            if e.get("calls"):
                names = [c["name"] for c in e["calls"][:5]]
                call_tags = f" [->{','.join(names)}]"
            if not raw_txt:
                continue
            clipped = raw_txt if len(raw_txt) <= 2200 else (raw_txt[:1450] + " ... " + raw_txt[-650:])
            rendered = f"[{pos} ASST{call_tags}]: {clipped}"
            spine_items.append((idx, "assistant", count_o200k(rendered) + 2, rendered))

    if not spine_items:
        return carry_spine_prefix.strip()

    tot_tok = sum(x[2] for x in spine_items)
    header = "## Chronological Verbatim User & Assistant Reasoning Spine (tool outputs omitted; read via Sessions)"
    avail = max(300, max_tokens_budget - count_o200k(header) - 20)
    if tot_tok <= avail:
        chosen = [x[3] for x in spine_items]
    else:
        kept: set[int] = set()
        used = 0
        u_idxs = [0] + [i for i in range(len(spine_items) - 1, 0, -1) if spine_items[i][1] == "user"]
        seen_u: set[int] = set()
        for i in u_idxs:
            if i < len(spine_items) and i not in seen_u and spine_items[i][1] == "user":
                seen_u.add(i)
                if used + spine_items[i][2] <= int(avail * 0.48):
                    kept.add(i)
                    used += spine_items[i][2]
        rem_a = [i for i in range(len(spine_items)) if i not in kept]
        if rem_a and used < avail:
            rem_tok = sum(spine_items[i][2] for i in rem_a)
            if rem_tok <= (avail - used):
                kept.update(rem_a)
            else:
                tail_n = max(2, len(rem_a) // 5)
                for i in rem_a[-tail_n:]:
                    if used + spine_items[i][2] <= int(avail * 0.72):
                        kept.add(i)
                        used += spine_items[i][2]
                earlier = [i for i in rem_a[:-tail_n] if i not in kept]
                if earlier and used < avail:
                    avg_t = max(25, sum(spine_items[i][2] for i in earlier) // len(earlier))
                    slots = max(1, (avail - used) // avg_t)
                    stride = max(1, len(earlier) // slots)
                    for i in earlier[::stride]:
                        if used + spine_items[i][2] <= avail:
                            kept.add(i)
                            used += spine_items[i][2]
        chosen = [spine_items[i][3] for i in sorted(kept)]

    return (carry_spine_prefix + header + "\n" + "\n".join(chosen)).strip()


class ZeroLlmReasoningSpineWzStrategy:
    name = "r1c-spine-wz-0llm"

    def __init__(self, retain_share: float = 0.078, spine_share: float = 0.030, index_share: float = 0.024) -> None:
        self.retain_share = retain_share
        self.spine_share = spine_share
        self.index_share = index_share

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        return plan_density_aware_retention(
            ctx,
            retain_share=self.retain_share,
            tail_fraction=0.52,
            keep_short_assistant_conclusions=True,
        )

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        sids = {ctx.by_pos[p]["session"] for p in plan.summarized_positions if p in ctx.by_pos}
        multi_sess = len(sids) >= 20
        header = sessions_syntax_card(ctx.active_session_id, multi_session=len(sids) > 1)
        safe_guard = int(ctx.profile.window_tokens * 0.134)
        total_room = max(1200, safe_guard - plan.retained_tokens - count_o200k(header) - 300)

        if multi_sess:
            idx_budget = min(int(ctx.profile.window_tokens * 0.036), int(total_room * 0.72))
            spine_budget = max(400, total_room - idx_budget)
        else:
            spine_budget = min(int(ctx.profile.window_tokens * self.spine_share), int(total_room * 0.56))
            idx_budget = max(600, total_room - spine_budget)

        ep_map = build_bm25_episode_index(ctx, plan.summarized_positions, max_tokens_budget=idx_budget)
        used_map = count_o200k(ep_map)
        spine_txt = extract_reasoning_spine(
            ctx,
            plan.summarized_positions,
            max_tokens_budget=max(400, total_room - used_map),
        )
        parts = [p for p in (header, spine_txt, ep_map) if p]
        body = "\n\n".join(parts).strip()
        return SummaryDraft(text=body, summary_tokens=count_o200k(body), attempts=(), outcome="completed")


class AdaptiveSpineConversationLedgerStrategy:
    name = "r2b-hybrid-spine-ledger"

    def __init__(self) -> None:
        self._zero_llm = ZeroLlmReasoningSpineWzStrategy(retain_share=0.078, spine_share=0.030, index_share=0.024)
        self._llm_ledger = AdaptiveBimodalLedgerStrategy(retain_share=0.082, index_share=0.028)

    def _tool_token_share(self, ctx: EpochContext, positions: tuple[str, ...]) -> float:
        tot = 0
        tool_t = 0
        for p in positions:
            e = ctx.by_pos.get(p)
            if not e:
                continue
            tok = e["tokens"]
            tot += tok
            if e["role"] == "tool" or (e["role"] == "assistant" and e.get("calls")):
                prose_t = count_o200k(e["text"]) if e["role"] == "assistant" else 0
                tool_t += max(0, tok - prose_t)
        return tool_t / max(1, tot)

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        return self._zero_llm.plan_epoch(ctx)

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        t_share = self._tool_token_share(ctx, plan.summarized_positions)
        if t_share >= 0.45:
            return self._zero_llm.build_summary(ctx, plan, runs_dir, replica)
        return self._llm_ledger.build_summary(ctx, plan, runs_dir, replica)


class AblateNoSyntaxSpineWzStrategy(ZeroLlmReasoningSpineWzStrategy):
    name = "ablate-no-syntax"

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        draft = super().build_summary(ctx, plan, runs_dir, replica)
        text = draft.text or ""
        idx = text.find("## ")
        stripped = (
            f"[Earlier history compacted. Session `{ctx.active_session_id}` log is readable via `Sessions`.]\n\n"
            + (text[idx:] if idx >= 0 else text)
        )
        return SummaryDraft(text=stripped, summary_tokens=count_o200k(stripped), attempts=draft.attempts, outcome=draft.outcome)


class AblateNoBm25MapStrategy(ZeroLlmReasoningSpineWzStrategy):
    name = "ablate-no-bm25-map"

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        sids = {ctx.by_pos[p]["session"] for p in plan.summarized_positions if p in ctx.by_pos}
        header = sessions_syntax_card(ctx.active_session_id, multi_session=len(sids) > 1)
        safe_guard = int(ctx.profile.window_tokens * 0.134)
        total_room = max(800, safe_guard - plan.retained_tokens - count_o200k(header) - 300)
        spine_txt = extract_reasoning_spine(ctx, plan.summarized_positions, max_tokens_budget=min(int(ctx.profile.window_tokens * 0.052), total_room))
        body = "\n\n".join(p for p in (header, spine_txt) if p).strip()
        return SummaryDraft(text=body, summary_tokens=count_o200k(body), attempts=(), outcome="completed")


class AblateNoSpineStrategy(ZeroLlmWynerZivMapStrategy):
    name = "ablate-no-spine"


class CompleteUserSpineWzStrategy:
    name = "r4a-user-spine-wz-0llm"

    def plan_epoch(self, ctx: EpochContext) -> ValidatedPlan:
        budget_view = ctx.bridge.check_budget(ctx.sandbox_id, ctx.fixed_frame_tokens, ctx.up_to_index)
        active_pos = list(budget_view["activePositions"])
        tot_tok = sum(ctx.by_pos[p]["tokens"] for p in active_pos if p in ctx.by_pos)
        tool_tok = sum(
            ctx.by_pos[p]["tokens"]
            for p in active_pos
            if p in ctx.by_pos and (ctx.by_pos[p]["role"] == "tool" or bool(ctx.by_pos[p].get("calls")))
        )
        is_dialogue = (tool_tok / max(1, tot_tok)) < 0.25
        return plan_density_aware_retention(
            ctx,
            retain_share=0.054 if is_dialogue else 0.076,
            tail_fraction=0.72 if is_dialogue else 0.52,
            keep_short_assistant_conclusions=not is_dialogue,
        )

    def _build_complete_user_ledger(self, ctx: EpochContext, summarized_positions: tuple[str, ...], budget_tokens: int) -> str:
        if budget_tokens < 400:
            return ""
        by_p = ctx.by_pos
        prior_u: list[str] = []
        cur_u: list[tuple[str, int, str]] = []
        for pos in summarized_positions:
            e = by_p.get(pos)
            if not e:
                continue
            if e["role"] == "compaction":
                for ln in e["text"].splitlines():
                    if ln.startswith("- e") and " U(" in ln[:36]:
                        prior_u.append(ln)
            elif e["role"] == "user":
                raw = " ".join(e["text"].split())
                if (
                    not raw
                    or raw == "[Request interrupted by user]"
                    or raw.startswith(("<task-notification>", "<command-message>", "# /loop", "This session is being continued", "A session-scoped Stop hook"))
                ):
                    continue
                # Strip synthetic BEAM pointer suffix ` ->-> X,Y` if present, keeping pure user utterance
                raw = re.sub(r"\s*->->\s*\d+,\d+\s*$", "", raw)
                clipped = raw if len(raw) <= 260 else (raw[:190] + " ... " + raw[-65:])
                line = f'- {pos} U({e["session"]}): {clipped}'
                cur_u.append((pos, count_o200k(line) + 1, line))

        carry_txt = ""
        if prior_u:
            cap_p = int(budget_tokens * 0.35)
            joined_p = "\n".join(prior_u)
            if count_o200k(joined_p) > cap_p:
                st = max(1, (count_o200k(joined_p) + cap_p - 1) // max(1, cap_p))
                joined_p = "\n".join(prior_u[::st])
            carry_txt = joined_p + "\n"
            budget_tokens = max(300, budget_tokens - count_o200k(carry_txt))

        if not cur_u and not carry_txt:
            return ""

        header = "## Complete Chronological User-Turn & State-Update Ledger (later entries override earlier goals/dates/preferences)"
        avail = max(250, budget_tokens - count_o200k(header) - 20)
        tot_u = sum(x[1] for x in cur_u)
        if tot_u <= avail:
            picked = [x[2] for x in cur_u]
        else:
            kept_idx: set[int] = set()
            used = 0
            n = len(cur_u)
            high_signal = [
                i
                for i, (_p, _t, ln) in enumerate(cur_u)
                if any(ch.isdigit() for ch in ln)
                or any(k in ln.lower() for k in ("prefer", "goal", "decid", "chose", "choose", "start with", "go with", "reschedul", "chang", "updat", "cancel", "instead", "must", "never", "always", "only"))
            ]
            for i in reversed(high_signal):
                if used + cur_u[i][1] <= int(avail * 0.72):
                    kept_idx.add(i)
                    used += cur_u[i][1]
            rem = [i for i in range(n) if i not in kept_idx]
            if rem and used < avail:
                avg_t = max(16, sum(cur_u[i][1] for i in rem) // len(rem))
                slots = max(1, (avail - used) // avg_t)
                stride = max(1, len(rem) // slots)
                for i in rem[::stride]:
                    if used + cur_u[i][1] <= avail:
                        kept_idx.add(i)
                        used += cur_u[i][1]
            picked = [cur_u[i][2] for i in sorted(kept_idx)]

        return (header + "\n" + carry_txt + "\n".join(picked)).strip()

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        sids = {ctx.by_pos[p]["session"] for p in plan.summarized_positions if p in ctx.by_pos}
        multi_sess = len(sids) > 1
        header = sessions_syntax_card(ctx.active_session_id, multi_session=multi_sess)
        safe_guard = int(ctx.profile.window_tokens * 0.135)
        total_room = max(1200, safe_guard - plan.retained_tokens - count_o200k(header) - 300)

        tot_tok = sum(ctx.by_pos[p]["tokens"] for p in plan.summarized_positions if p in ctx.by_pos)
        tool_tok = sum(
            ctx.by_pos[p]["tokens"]
            for p in plan.summarized_positions
            if p in ctx.by_pos and (ctx.by_pos[p]["role"] == "tool" or bool(ctx.by_pos[p].get("calls")))
        )
        is_dialogue = (tool_tok / max(1, tot_tok)) < 0.25

        if is_dialogue:
            u_budget = int(total_room * 0.54)
            idx_budget = int(total_room * 0.36)
        else:
            u_budget = int(total_room * 0.26)
            idx_budget = int(total_room * 0.34)

        u_ledger = self._build_complete_user_ledger(ctx, plan.summarized_positions, u_budget)
        used_u = count_o200k(u_ledger)
        ep_map = build_bm25_episode_index(ctx, plan.summarized_positions, max_tokens_budget=min(idx_budget, max(600, total_room - used_u - 400)))
        used_map = count_o200k(ep_map)
        spine_room = max(400, total_room - used_u - used_map)
        spine_txt = extract_reasoning_spine(ctx, plan.summarized_positions, max_tokens_budget=spine_room)

        parts = [p for p in (header, u_ledger, spine_txt, ep_map) if p]
        body = "\n\n".join(parts).strip()
        return SummaryDraft(text=body, summary_tokens=count_o200k(body), attempts=(), outcome="completed")


class CompleteEpistemicSpineWzStrategy:
    name = "r5a-epistemic-wz-0llm"

    def __init__(self) -> None:
        self._traj_delegate = ZeroLlmReasoningSpineWzStrategy(retain_share=0.078, spine_share=0.030, index_share=0.024)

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
        if not self._is_dialogue(ctx, active_pos):
            return self._traj_delegate.plan_epoch(ctx)
        return plan_density_aware_retention(
            ctx,
            retain_share=0.030,
            tail_fraction=0.90,
            keep_short_assistant_conclusions=False,
        )

    def _epistemic_header(self, active_session_id: str, multi_session: bool) -> str:
        base = sessions_syntax_card(active_session_id, multi_session=multi_session)
        epistemic_rules = "\n".join(
            [
                "Epistemic & Attribution Rules for Session Recall:",
                "- **User-Stated vs Assistant-Suggested**: `e<k>:` lines under the User-Turn Ledger are what the USER stated, chose, or did; assistant replies often list extra options/examples the user never adopted. Count or attribute only what the user stated/confirmed (call `Sessions read` on that `session` whenever full assistant text or exact multi-turn context is needed).",
                "- **State Updates vs Self-Contradictions**: When a mutable metric, schedule, or target evolved over time, report the latest state; HOWEVER, if the user made two mutually incompatible claims about past history (e.g., claiming to have done/used X in one turn and claiming *never* to have done/used X in another), explicitly report BOTH conflicting statements.",
                "- **Whole-Timeline Macro Progression**: When asked how a topic, project, or focus evolved in order across the conversation (e.g. N items), synthesize macro-stages spanning the ENTIRE timeline from the earliest session (`_s1`) through the latest session (`_sN`/retained tail), rather than listing micro-turns from only the first 1-2 sub-sessions.",
                '- **No Hallucination**: If a requested detail, personal reaction, or premise was never stated in the session (even after `Sessions search`/`read`), answer `"unknown"`.',
            ]
        )
        return f"{base}\n\n{epistemic_rules}"

    def _build_grouped_user_ledger(self, ctx: EpochContext, summarized_positions: tuple[str, ...], budget_tokens: int) -> str:
        if budget_tokens < 600:
            return ""
        by_p = ctx.by_pos
        turns: list[tuple[str, str, int, str]] = []
        for pos in summarized_positions:
            e = by_p.get(pos)
            if not e:
                continue
            if e["role"] == "compaction":
                carry_sid = ctx.active_session_id
                for ln in e["text"].splitlines():
                    if ln.startswith('### session="') and ln.endswith('"'):
                        carry_sid = ln[len('### session="') : -1]
                    elif ln.startswith("e") and ": " in ln[:14]:
                        p_tag = ln.split(": ", 1)[0]
                        if p_tag[1:].isdigit():
                            turns.append((carry_sid, p_tag, count_o200k(ln) + 1, ln))
            elif e["role"] == "user":
                raw = " ".join(e["text"].split())
                if (
                    not raw
                    or raw == "[Request interrupted by user]"
                    or raw.startswith(("<task-notification>", "<command-message>", "# /loop", "This session is being continued", "A session-scoped Stop hook"))
                ):
                    continue
                raw = re.sub(r"\s*->->\s*\d+,\d+\s*$", "", raw)
                clipped = raw if len(raw) <= 360 else (raw[:265] + " ... " + raw[-85:])
                line = f"{pos}: {clipped}"
                turns.append((e["session"], pos, count_o200k(line) + 1, line))

        dedup_by_pos: dict[int, tuple[str, str, int, str]] = {}
        for item_t in turns:
            p_num = int(item_t[1][1:]) if item_t[1][1:].isdigit() else len(dedup_by_pos)
            dedup_by_pos[p_num] = item_t
        turns = [dedup_by_pos[k] for k in sorted(dedup_by_pos)]

        header = "## Chronological User-Turn Ledger (grouped by sub-session; exact user statements in order)"
        avail = max(400, budget_tokens - count_o200k(header) - 40)
        tot_tok = sum(t[2] for t in turns) + len({t[0] for t in turns}) * 10

        kept_indices: set[int]
        if tot_tok <= avail:
            kept_indices = set(range(len(turns)))
        else:
            kept_indices = set()
            used = len({t[0] for t in turns}) * 9
            high_sig = [
                i
                for i, (_s, _p, _tk, ln) in enumerate(turns)
                if any(ch.isdigit() for ch in ln)
                or any(
                    kw in ln.lower()
                    for kw in (
                        "never",
                        "prefer",
                        "goal",
                        "decid",
                        "chose",
                        "choose",
                        "start with",
                        "go with",
                        "reschedul",
                        "chang",
                        "updat",
                        "cancel",
                        "instead",
                        "must",
                        "always",
                        "only",
                        "reject",
                        "bought",
                        "paid",
                        "spent",
                    )
                )
            ]
            for i in reversed(high_sig):
                if used + turns[i][2] <= int(avail * 0.78):
                    kept_indices.add(i)
                    used += turns[i][2]
            rem = [i for i in range(len(turns)) if i not in kept_indices]
            if rem and used < avail:
                avg_t = max(14, sum(turns[i][2] for i in rem) // len(rem))
                slots = max(1, (avail - used) // avg_t)
                stride = max(1, len(rem) // slots)
                for i in rem[::stride]:
                    if used + turns[i][2] <= avail:
                        kept_indices.add(i)
                        used += turns[i][2]

        out_lines = [header]
        cur_sid: str | None = None
        skipped = 0
        for idx, (sid, _pos, _tk, line) in enumerate(turns):
            if idx not in kept_indices:
                skipped += 1
                continue
            if sid != cur_sid:
                if skipped > 0 and cur_sid is not None:
                    out_lines.append(f"  ...[{skipped} user turns omitted; call Sessions read/search if needed]...")
                    skipped = 0
                out_lines.append(f'### session="{sid}"')
                cur_sid = sid
            elif skipped > 0:
                out_lines.append(f"  ...[{skipped} user turns omitted in {sid}; call Sessions read on {sid} if needed]...")
                skipped = 0
            out_lines.append(line)
        if skipped > 0:
            out_lines.append(f"  ...[{skipped} user turns omitted; call Sessions read/search if needed]...")
        return "\n".join(out_lines)

    def build_summary(self, ctx: EpochContext, plan: ValidatedPlan, runs_dir: Path | None, replica: str) -> SummaryDraft:
        if not self._is_dialogue(ctx, plan.summarized_positions):
            return self._traj_delegate.build_summary(ctx, plan, runs_dir, replica)

        sids = {ctx.by_pos[p]["session"] for p in plan.summarized_positions if p in ctx.by_pos}
        header = self._epistemic_header(ctx.active_session_id, multi_session=len(sids) > 1)
        safe_guard = int(ctx.profile.window_tokens * 0.135)
        total_room = max(1500, safe_guard - plan.retained_tokens - count_o200k(header) - 350)

        u_budget = int(total_room * 0.68)
        u_ledger = self._build_grouped_user_ledger(ctx, plan.summarized_positions, u_budget)
        used_u = count_o200k(u_ledger)
        rem_for_map = max(800, total_room - used_u)
        ep_map = build_bm25_episode_index(ctx, plan.summarized_positions, max_tokens_budget=rem_for_map)

        parts = [p for p in (header, u_ledger, ep_map) if p]
        body = "\n\n".join(parts).strip()
        return SummaryDraft(text=body, summary_tokens=count_o200k(body), attempts=(), outcome="completed")


CANDIDATE_STRATEGIES = {
    "r1a-syntax-obsmask": SyntaxCardObsMaskStrategy(),
    "r1b-wyner-ziv-0llm": ZeroLlmWynerZivMapStrategy(),
    "r1c-spine-wz-0llm": ZeroLlmReasoningSpineWzStrategy(),
    "r2a-adaptive-ledger": AdaptiveBimodalLedgerStrategy(),
    "r2b-hybrid-spine-ledger": AdaptiveSpineConversationLedgerStrategy(),
    "r4a-user-spine-wz-0llm": CompleteUserSpineWzStrategy(),
    "r5a-epistemic-wz-0llm": CompleteEpistemicSpineWzStrategy(),
    "ablate-no-syntax": AblateNoSyntaxSpineWzStrategy(),
    "ablate-no-bm25-map": AblateNoBm25MapStrategy(),
    "ablate-no-spine": AblateNoSpineStrategy(),
}
