"""One execution over the OMNE planning projection. Only the caller can adopt this result."""
from __future__ import annotations
import math
from hashlib import sha256

import links
import sections
import r3_hybrid
import r6
import r9
import r13
from retention import SUMMARY,units

VARIANTS=("r14a","r14b")
VERSION="r14-lease-context-v1"
PREFLIGHT="before-dispatch-cannot-fit"


def choose(history,local_tokens,h,window,*,model,variant):
    if variant not in VARIANTS:
        raise ValueError("unknown strategy")
    return "anchor"


def suffix(*args,**kwargs):
    raise ValueError("no new summary instruction")


def order(history,groups,variant,base):
    prev=set(base)
    users=[g for g in groups if g.user]
    marks=[g for g in users if isinstance(history[g.key].get("content"),str)
           and r13.LIMIT.search(history[g.key]["content"])]
    actions=[g for g in groups if len(g.indices)>1]
    prior=[g for g in reversed(groups) if g.key in prev]
    # Only select complete groups. For reply context, one preceding message need not be a new action.
    neighbors=[g for g in reversed(groups) if g.indices[-1]+1<len(history) and
               history[g.indices[-1]+1]["role"]=="user" and not g.user]
    if variant=="r14a":
        ordered=[*users[-1:],*users[:1],*reversed(marks),*reversed(users),*actions[-1:],*neighbors, *prior]
    else:
        ordered=[*users[-1:],*users[:1],*actions[-1:],*reversed(marks),*reversed(users),*prior,*neighbors]
    return list(dict.fromkeys([*ordered,*reversed(groups)]))


def fill(groups,ordered,budget,reserve,preferred):
    chosen={u.key for u in groups if u.protected}
    used=sum(u.tokens for u in groups if u.protected)
    priority={u.key for u in groups if u.key in preferred and (u.user or len(u.indices)>1)}
    # Keep intact previous users and observed interactions if the entire set fits.
    if used+sum(u.tokens for u in groups if u.key in priority-chosen)<=budget:
        used+=sum(u.tokens for u in groups if u.key in priority-chosen)
        chosen.update(priority)
    for u in ordered:
        if u.key in chosen:
            continue
        room=budget-used
        if u.tokens<=room and (u.user or u.key in preferred or u.tokens+reserve<=room):
            chosen.add(u.key)
            used+=u.tokens
    return sorted(i for u in groups if u.key in chosen for i in u.indices),used


def plan(system,history,tools,local_tokens,h,window,pairs,*,model,variant,summary_record=None,
         mode="user_first",protected=(),count_summary=None,dispatch_preflight=None):
    if mode!="user_first" or not callable(count_summary):
        raise ValueError("planning lease and local counter required")
    choose(history,local_tokens,h,window,model=model,variant=variant)
    if dispatch_preflight not in (None,PREFLIGHT):
        raise ValueError("unsupported preflight state")
    index=dispatch_preflight==PREFLIGHT
    if index and summary_record is not None:
        raise ValueError("pre-dispatch exception cannot consume a model record")
    args=(system,history,tools,local_tokens,h,window,pairs)
    if index:
        base=r3_hybrid.plan(*args,model=model,variant="raw",protected=protected)
    else:
        base=r9.plan(*args,model=model,summary_record=summary_record,variant="r9b",protected=protected)
    m=base["metadata"]
    evidence=dict(action="no-match",proposed_count=0,accepted_count=0,displaced_messages=0,passages=[])
    check=dict(stage="preflight-local" if index else "source",counts=0,groups=[],added=0)
    m.update(version=VERSION,variant=variant,route="index" if index else "anchor",system_check=check,
             local_room=r6.room(history,local_tokens),extra_model_calls=0,new_summary_dispatch=False,
             evidence=evidence,trace=dict(stop="pending"))
    m.setdefault("request_hashes",[])
    m.setdefault("response_hashes",[])
    m.setdefault("summary_usage_complete",False)
    m.setdefault("summary_adopted",False)
    def fail(reason):
        m["trace"]["stop"]=reason
        return dict(kind="cannot-fit" if reason.endswith("floor") else "failure",
                    reason=reason,retained=[],summary=None,metadata=m)
    if base["kind"]!="planned" and base.get("reason")!="protected-floor":
        return fail(base["reason"])
    if not index and not (summary_record and m.get("summary_usage_complete") and
                          m.get("summary_logical_usd") is not None and m.get("summary_logical_seconds") is not None):
        return fail("incomplete-original-receipt")
    scale=max(1,h/sum(local_tokens))
    group=units(history,[math.ceil(t*scale) for t in local_tokens],pairs,protected)
    permille=r13.RATE[model.split("/")[0]]
    total=permille*window//1000-128
    available=total-sum(g.tokens for g in group if g.protected)
    if available<0:
        return fail("protected-floor")
    def measure(text):
        check["counts"]+=1
        if check["counts"]>2:
            raise ValueError("local recount limit")
        n=count_summary(text)
        return math.ceil(scale*n) if type(n) is int and n>0 else None

    source="" if index else summary_record["text"]
    amount=0 if index else math.ceil(scale*summary_record["local_tokens"])
    user_cost=sum(g.tokens for g in group if g.user and not g.protected)
    check.update(overlong=amount>available,competition=amount+user_cost>available,
                 dense_users=user_cost>available,source_estimate=amount)
    m.update(source_summary_estimate=amount,budget_fraction=permille/1000,fallback="none")
    body=source
    used_text=amount
    prior=base["retained"]
    ordered=order(history,group,variant,prior)
    reserve=min(384,max(0,available-amount)//4)
    full_plan=None
    exchange=None
    if not index and amount<=available:
        full_plan=fill(group,ordered,total-amount,reserve,set(prior))
    active=variant=="r14b" and full_plan is not None and 2*amount>available and amount+user_cost>available
    if amount>available or active:
        byte_limit=math.floor((.55 if active else .76)*available*len(source.encode())/amount)
        selection=sections.select(source,byte_limit,strict=variant=="r14a" or active)
        if selection:
            candidate,records=selection
            if not sections.check(source,candidate,records):
                raise ValueError("invalid excerpt or qualification boundary")
            estimate=measure(candidate)
            if estimate is None:
                return fail("excerpt-measurement-unknown")
            if estimate<=available and estimate<amount:
                accept=not active
                if active:
                    new_reserve=min(384,max(0,available-estimate)//4)
                    after=fill(group,ordered,total-estimate,new_reserve,set(full_plan[0]))
                    before=set(full_plan[0])
                    accept=any(g.key not in before and g.key in after[0] and (g.user or len(g.indices)>1)
                               for g in group)
                    if accept:
                        exchange=after
                if accept:
                    body,used_text=candidate,estimate
                    m.update(fallback="excerpt-for-evidence" if active else "excerpt-after-valid-floor",
                             paragraphs=[r["number"] for r in records],section_receipts=records)
    if used_text>available or index:
        body,used_text=SUMMARY,0
        m["fallback"]="preflight-local" if index else "raw-after-valid-floor"
        prior=[]
    m["summary_adopted"]=bool(used_text)
    budget=total-used_text
    reserve=min(384,max(0,budget-m["protected_floor"])//4)
    if exchange is not None:
        kept,used=exchange
    elif full_plan is not None and body==source:
        kept,used=full_plan
    else:
        kept,used=fill(group,ordered,budget,reserve,set(prior))
    if used_text>0 or index:
        quotes,groups=links.retrieve(history,kept,pairs,body,(budget-used)/scale,variant)
        evidence.update(proposed_count=len(quotes))
        if quotes:
            rendered=body+"\n\n"+links.NOTICE+"\n\n"+"\n\n".join(q.quote() for q in quotes)
            for q in quotes:
                msg=history[q.index]
                if q.index in kept or q.role!=msg["role"] or msg["content"][q.start:q.end]!=q.text:
                    raise ValueError("invalid source range")
            estimate=measure(rendered)
            if estimate is None:
                return fail("quote-measurement-unknown")
            if estimate+used<=total:
                body,used_text=rendered,estimate
                evidence.update(action="adopted",accepted_count=len(quotes),passages=[q.provenance() for q in quotes])
                check.update(groups=groups,added=len(quotes))
            else:
                evidence["action"]="declined"
    check.update(stage="quotes" if evidence["accepted_count"] else "base",
                 displaced_users=sum(history[i]["role"]=="user" for i in set(base["retained"])-set(kept)))
    evidence["displaced_messages"]=len(set(base["retained"])-set(kept))
    m.update(retention_budget=total-used_text,retained_estimate=used,summary_estimate=used_text,
             total_planning_estimate=used+used_text+128,omitted_original_message_count=len(history)-len(kept),
             returned_summary_sha256=sha256(body.encode()).hexdigest(),
             trace=dict(stop=check["stage"],fallback=m["fallback"],selection_groups=len(check["groups"])))
    return dict(kind="planned",summary=body,retained=kept,metadata=m)
