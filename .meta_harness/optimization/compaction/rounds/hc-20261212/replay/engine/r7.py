"""R7: reuse the short handoff and change the reserve, evidence order and successful oversize policy."""
from hashlib import sha256
import math

import r3_hybrid
import r4_action_order
import r6
from retention import SUMMARY, units

VERSION = "r7-joint-v1"
VARIANTS = ("r7a", "r7b", "r7c")
MIDDLE = (
    "Use the language of the task. Preserve the original request, corrections, final decisions and their reasons. "
    "Bind exact names, values, dates, units, quoted terms and exceptions to the right person or item. "
    "Distinguish rejected options from choices still in force. For each important action keep the observed result "
    "or unresolved status and the reference needed to check it without repeating the action. "
    "Keep the next safe step. Use compact entries and cut repetition before cutting these details. "
    "Aim for at most eight hundred and ninety six tokens."
)
PER_MILLE = {
    "r7b": {"openai":135,"deepseek":125,"anthropic":115},
    "r7c": {"openai":140,"deepseek":135,"anthropic":120},
}


def choose(history, local_tokens, h, window, *, model, variant):
    if variant not in VARIANTS:
        raise ValueError("unknown R7 candidate")
    return "new" if r6.room(history, local_tokens) < (2048 if variant == "r7c" else 1280) else "anchor"


def suffix(history, local_tokens, h, window, *, model, variant):
    if choose(history, local_tokens, h, window, model=model, variant=variant) != "new":
        raise ValueError("no new suffix on this route")
    if r6.room(history, local_tokens) < 1280:
        return r6.suffix(history, local_tokens, h, window, model=model, variant="r6b")
    return MIDDLE


def ranking(groups, history, local_tokens, text, base_kept, variant):
    by_time = sorted((u for u in groups if not u.protected),key=lambda u:u.indices[-1],reverse=True)
    users = [u for u in by_time if u.user]
    calls = [u for u in by_time if len(u.indices)>1]
    if variant == "r7b":
        state = [u for u in by_time if not u.user and len(u.indices)==1
                 and local_tokens[u.key]>=32 and history[u.key].get("content")]
        fixed = [u for u in users if u.key in base_kept]
        priority = fixed + calls[:1] + state[:1] + users + by_time
    else:
        priority = users[:1] + users[-1:] + calls[:1] + r6.rank(groups, history, text, "r6b")
    return list(dict.fromkeys(priority))


def plan(system, history, tools, local_tokens, h, window, pairs, *, model, summary_record=None,
         variant, mode="user_first", protected=()):
    if mode != "user_first":
        raise ValueError("R7 has no independent order toggle")
    args = (system, history, tools, local_tokens, h, window, pairs)
    route = choose(history,local_tokens,h,window,model=model,variant=variant)
    signature = None
    if route == "new":
        signature = sha256(suffix(history,local_tokens,h,window,model=model,variant=variant).encode()).hexdigest()
    source = None
    if summary_record is not None:
        source = dict(summary_record)
        if source.pop("route",None) != route or source.pop("suffix_sha256",None) != signature:
            raise ValueError("wrong R7 summary source")
    if variant == "r7a" and route == "new":
        result = r6.plan(*args,model=model,protected=protected,variant="r6b",summary_record=summary_record)
    elif variant == "r7a":
        result = r4_action_order.plan(*args,model=model,protected=protected,summary_record=source)
    else:
        result = r3_hybrid.plan(*args,model=model,protected=protected,summary_record=source)
    meta = result["metadata"]
    meta.update(version=VERSION,variant=variant,route=route,suffix_sha256=signature,
                local_room=r6.room(history,local_tokens),new_summary_dispatch=None)
    if variant=="r7a" or (result["kind"]!="planned" and result["reason"]!="summary-and-protected-floor"):
        return result
    per_mille = PER_MILLE[variant][model.split("/")[0]]
    total = per_mille * window // 1000 - 128
    budget = total - meta["summary_estimate"]
    meta.update(budget_fraction=per_mille/1000,retention_budget=budget)
    used = meta["protected_floor"]
    if used > budget:
        meta.update(fallback="raw-after-valid-floor",rejected_summary_estimate=meta["summary_estimate"],
                    retention_budget=total,summary_estimate=0,summary_adopted=False)
        if used > total:
            return {"kind":"cannot-fit","reason":"protected-floor","summary":None,"retained":[],"metadata":meta}
        text = SUMMARY
    else:
        text = source["text"]
        meta.update(summary_adopted=True)
    groups = units(history,[math.ceil(t * meta["upward_scale"]) for t in local_tokens],pairs,protected)
    if meta["summary_adopted"]:
        ordered = ranking(groups,history,local_tokens,text,set(result["retained"]),variant)
    else:
        ordered = sorted((u for u in groups if not u.protected),key=lambda u:(u.user,u.indices[-1]),reverse=True)
    kept = [i for u in groups if u.protected for i in u.indices]
    for u in ordered:
        if used + u.tokens <= meta["retention_budget"]:
            used += u.tokens
            kept.extend(u.indices)
    meta.update(retained_estimate=used,total_planning_estimate=used+meta["summary_estimate"]+128,
                omitted_original_message_count=len(history)-len(kept))
    return {"kind":"planned","retained":sorted(kept),"summary":text,"metadata":meta}
