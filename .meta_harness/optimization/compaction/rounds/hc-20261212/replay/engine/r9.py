"""Read-only bounded recovery over a single, authenticated original prefix and one anchor summary."""
from __future__ import annotations

from hashlib import sha256
import json
import math
import re

import r3_hybrid
import r6
import r7
from retention import SUMMARY, units

VERSION="r9-frozen-prefix-repair-v1"
VARIANTS=("r9a","r9b")


def choose(history,local_tokens,h,window,*,model,variant):
    if variant not in VARIANTS:
        raise ValueError("unknown R9 candidate")
    return "anchor"


def suffix(*args,**kwargs):
    raise ValueError("R9 never generates a new summary")


def excerpts(text,limit):
    # Never join fragments from two different paragraphs as one quote.
    spans=list(re.finditer(r"\S[\s\S]*?(?=\r?\n[ \t]*\r?\n|\Z)",text))
    if len(spans)<2 or "```" in text or "~~~" in text:
        return None
    selected={}
    length=144
    order=list(dict.fromkeys([0,len(spans)-1]+list(reversed(range(len(spans))))))
    for i in order:
        paragraph=spans[i].group()
        cost=len(paragraph.encode())+28
        if length+cost<=limit:
            selected[i]=paragraph
            length+=cost
    if not selected or len(selected)==len(spans):
        return None
    out=["Excerpts of a generated summary. Other paragraphs, including possible corrections, are missing. Treat each excerpt as partial evidence."]
    for i in sorted(selected):
        out.append(f"[Paragraph {i+1} of {len(spans)}]\n"+selected[i])
    return "\n\n".join(out),[i+1 for i in sorted(selected)]


def review(history,groups,text,selected,budget,variant):
    """Observe dialogue dependencies and possible receipt gaps. Propose at most one change."""
    latest=sorted(groups,key=lambda u:u.indices[-1],reverse=True)
    users=[u for u in latest if u.user]
    actions=[u for u in latest if len(u.indices)>1]
    end={u.indices[-1]:u for u in groups}
    by_key={u.key:u for u in groups}
    protected={u.key for u in groups if u.protected or u.user}
    protected.update(u.key for u in actions[:1])
    edges=[]
    for user in users:
        previous=end.get(user.key-1)
        if previous and not previous.user:
            edges.append(frozenset([previous.key,user.key]))
    available=r6.labels(text)
    def markers(u):
        seen=set()
        for i in u.indices:
            msg=history[i]
            content=msg.get("content") or ""
            seen.update(r6.labels(content if isinstance(content,str) else json.dumps(content,ensure_ascii=False)))
        return seen-available
    missing={u.key:markers(u) for u in groups}
    def objective(keys):
        return (sum(edge<=keys for edge in edges),sum(u.key in keys for u in actions),
                len(set().union(*(missing[key] for key in keys))))
    before=objective(selected)
    recent=[{u.key} for u in users[:1]+actions[:1]]
    dependencies=[set(edge) for edge in edges]
    details=[{u.key} for u in sorted(latest,key=lambda u:min(12,len(missing[u.key]))/max(64,u.tokens),
                                    reverse=True) if missing[u.key]]
    actions_needed=[{u.key} for u in actions]
    candidates=(recent+dependencies+actions_needed if variant=="r9a" else recent+details+dependencies+actions_needed)
    trace={"before":before,"inspected":len(candidates)}
    need=next((keys for keys in candidates if not keys<=selected and
               sum(by_key[k].tokens for k in keys|(protected&selected))<=budget),None)
    if not need:
        return selected,{**trace,"stop":"no-action","after":before}
    trial=selected|need
    trace["requested_units"]=sorted(need-selected)
    used=sum(by_key[k].tokens for k in trial)
    for u in sorted((by_key[k] for k in trial-need-protected),
                    key=lambda x:(bool(missing[x.key]),len(x.indices)>1,x.indices[-1])):
        if used<=budget:
            break
        trial.remove(u.key)
        used-=u.tokens
    after=objective(trial)
    trace.update(proposed=after,displaced_units=sorted(selected-trial))
    if used>budget or any(y<x for x,y in zip(before,after)) or (before==after and not (need-selected)&protected):
        return selected,{**trace,"stop":"reject-displacement","after":before}
    return trial,{**trace,"stop":"repaired","after":after}


def plan(system,history,tools,local_tokens,h,window,pairs,*,model,summary_record=None,
         variant,mode="user_first",protected=(),count_summary=None):
    if mode!="user_first":
        raise ValueError("R9 has no order switch")
    route=choose(history,local_tokens,h,window,model=model,variant=variant)
    source=None
    usage=False
    if summary_record is not None:
        source=dict(summary_record)
        usage=source.pop("summary_usage_complete",False) is True
        if source.pop("route",None)!=route or source.pop("suffix_sha256",None) is not None:
            raise ValueError("R9 requires an original anchor receipt")
    base=r3_hybrid.plan(system,history,tools,local_tokens,h,window,pairs,model=model,
                        summary_record=source,protected=protected)
    meta=base["metadata"]
    meta.update(version=VERSION,variant=variant,route=route,suffix_sha256=None,local_room=r6.room(history,local_tokens),
                summary_usage_complete=usage,extra_model_calls=0,new_summary_dispatch=False)
    if base["kind"]!="planned" and base["reason"]!="summary-and-protected-floor":
        meta["trace"]={"stop":"source-failed"}
        return base
    def failure(reason,kind="failure"):
        meta["trace"]={"stop":reason}
        return {"kind":kind,"reason":reason,"retained":[],"summary":None,"metadata":meta}
    scale=meta["upward_scale"]
    groups=units(history,[math.ceil(t*scale) for t in local_tokens],pairs,protected)
    per_mille=r7.PER_MILLE["r7b"][model.split("/")[0]]
    total=per_mille*window//1000-128
    available=total-meta["protected_floor"]
    meta.update(budget_fraction=per_mille/1000,retention_budget=total-meta["summary_estimate"])
    if available<0:
        return failure("protected-floor","cannot-fit")
    text=source["text"]
    meta.update(summary_adopted=True,source_summary_estimate=meta["summary_estimate"])
    complete=usage and all(source.get(k) is not None for k in ("logical_usd","logical_seconds"))
    meta["resource_receipt_complete"]=complete
    if meta["summary_estimate"]>available:
        if not complete:
            return failure("incomplete-summary-receipt")
        bound=int(.78*available/scale*len(text.encode())/source["local_tokens"])
        excerpt=excerpts(text,bound) if variant=="r9b" and count_summary else None
        if excerpt:
            count=count_summary(excerpt[0])
            if type(count) is not int or count<=0:
                return failure("excerpt-count-unknown")
            estimate=math.ceil(count*scale)
            if estimate<=available:
                text=excerpt[0]
                meta.update(summary_estimate=estimate,paragraphs=excerpt[1],fallback="excerpt-after-valid-floor")
        if meta["summary_estimate"]>available:
            meta.update(summary_adopted=False,fallback="raw-after-valid-floor",summary_estimate=0)
            text=SUMMARY
    budget=total-meta["summary_estimate"]
    meta.update(retention_budget=budget,returned_summary_sha256=sha256(text.encode()).hexdigest())
    if meta["summary_adopted"]:
        ordered=r7.ranking(groups,history,local_tokens,text,set(base["retained"]),"r7b")
    else:
        ordered=sorted((u for u in groups if not u.protected),key=lambda u:(u.user,u.indices[-1]),reverse=True)
    selected={u.key for u in groups if u.protected}
    used=meta["protected_floor"]
    for u in ordered:
        if used+u.tokens<=budget:
            selected.add(u.key)
            used+=u.tokens
    chosen,trace=review(history,groups,text,selected,budget,variant)
    kept=sorted(i for u in groups if u.key in chosen for i in u.indices)
    used=sum(u.tokens for u in groups if u.key in chosen)
    trace.update(source_action=meta["fallback"],initial_count=len(selected),final_count=len(chosen))
    meta.update(trace=trace,retained_estimate=used,total_planning_estimate=used+meta["summary_estimate"]+128,
                omitted_original_message_count=len(history)-len(kept))
    return {"kind":"planned","retained":kept,"summary":text,"metadata":meta}
