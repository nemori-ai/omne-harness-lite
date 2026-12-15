"""Prospective R15 pending-only executor extension. Read and preview do not delegate a model call."""
from __future__ import annotations
from copy import deepcopy
import math

import r13
from retention import units


def propose(history,local,pairs,protected,base,spare):
    # Query using legal shape and original chronology. Never ask a retained quote to execute a command.
    seen=set(base["retained"])
    quotes={q["index"] for q in base["metadata"].get("evidence",{}).get("passages",[])}
    reserved=seen|quotes
    groups=units(history,local,pairs,protected)
    users=[g for g in groups if g.user]
    owner=None
    before={}
    for g in groups:
        if g.user:
            owner=g
        before[g.key]=owner
    options=[]
    for g in groups:
        if g.protected or reserved.intersection(g.indices) or g.tokens>spare:
            continue
        if g.user:
            role="request"
            priority=6 if r13.LIMIT.search(str(history[g.key].get("content") or "")) else 4
            if g in users[:1]+users[-1:]:
                priority+=2
        elif len(g.indices)>1:
            role="action"
            priority=5
        elif g.indices[-1]+1 in seen and history[g.indices[-1]+1]["role"]=="user":
            role="antecedent"
            priority=5
        else:
            continue
        candidate=[g]
        # Restore an omitted action only alongside its request or an already visible request.
        if role=="action":
            initiator=before[g.key]
            if initiator and initiator.key not in seen:
                if initiator.key in quotes:
                    continue
                candidate.insert(0,initiator)
        if sum(u.tokens for u in candidate)<=spare:
            options.append((priority,g.indices[-1],role,candidate))
    return sorted(options,key=lambda o:o[:2],reverse=True)


def valid_measurement(value):
    return (isinstance(value,dict) and value.get("ok") is True and type(value.get("fits")) is bool and
            all(type(value.get(k)) is int and value[k]>=0 for k in
                ("historyAmount","totalAmount","historyTokens","totalTokens","goal")) and
            0<value["historyAmount"]<=value["historyTokens"] and 0<value["totalAmount"]<=value["totalTokens"] and
            value["goal"]>0)


def execute(base,history,local,window,pairs,protected,*,preview=None,read_entries=None,permille=140):
    if base.get("kind")!="planned":
        return base
    baseline=deepcopy(base)
    meta=baseline["metadata"]
    trace=dict(preview=0,reads=0,entries=0,stop="unavailable",added=0,groups=[])
    meta["extension"]=trace
    def unchanged(reason):
        trace["stop"]=reason
        return baseline
    if not callable(preview) or not callable(read_entries):
        return unchanged("unavailable")
    def test(kept):
        trace["preview"]+=1
        view=dict(kind="planned",retained=sorted(kept),summary=baseline["summary"])
        return preview(view)
    # Use real model measurements while reserving room for possible mismatch with provider billing.
    limit=window*permille//1000-128
    keep=set(baseline["retained"])
    measured=test(keep)
    if not valid_measurement(measured):
        return unchanged("baseline-measurement-unknown")
    trace.update(initial=measured["historyAmount"])
    if not measured["fits"] or measured["totalTokens"]>measured["goal"]:
        return unchanged("baseline-needs-assessment")
    scale=meta["upward_scale"]
    static=meta["total_planning_estimate"]-128
    spare=min(limit-measured["historyAmount"],math.floor((limit-static)/scale))
    if spare<24:
        return unchanged("no-room")
    options=propose(history,local,pairs,protected,baseline,spare)
    selected=[]
    requested=set()
    for _,_,role,batch in options:
        added={i for g in batch for i in g.indices}-keep-requested
        if not added or len(requested|added)>16 or sum(local[i] for i in requested|added)>spare:
            continue
        selected.append((role,sorted(added)))
        requested|=added
    if not requested:
        return unchanged("no-complete-addition")
    indices=sorted(requested)
    trace["reads"]+=1
    source=read_entries(indices)
    if not isinstance(source,dict) or source.get("ok") is not True:
        return unchanged("read-unavailable")
    rows=source.get("entries")
    if not isinstance(rows,list) or len(rows)!=len(indices):
        return unchanged("read-incomplete")
    for i,row in zip(indices,rows):
        if (not isinstance(row,dict) or type(row.get("index")) is not int or row["index"]!=i or
            row.get("message")!=history[i] or row.get("local")!=local[i]):
            return unchanged("read-mismatch")
    trace["entries"]=len(rows)
    for _ in range(2):
        extra={i for _,ids in selected for i in ids}
        if not extra:
            return unchanged("over-budget")
        current=test(keep|extra)
        if not valid_measurement(current) or current["goal"]!=measured["goal"]:
            return unchanged("trial-unavailable")
        computed=static+sum(math.ceil(local[i]*scale) for i in extra)
        if (current["fits"] and current["totalTokens"]<=current["goal"]
            and max(current["historyAmount"],computed)<=limit):
            trace.update(stop="adopted",added=len(extra),groups=[g for g,_ in selected],final=current["historyAmount"])
            baseline["retained"]=sorted(keep|extra)
            meta["omitted_original_message_count"]=len(history)-len(baseline["retained"])
            meta["prior_local_estimate"]=meta["total_planning_estimate"]
            meta["total_planning_estimate"]=current["historyAmount"]+128
            meta["budget_fraction"]=permille/1000
            meta["local_estimate_after_extension"]=computed+128
            meta["retention_budget"]=limit-meta["summary_estimate"]
            meta["retained_estimate"]=sum(math.ceil(local[i]*meta["upward_scale"]) for i in baseline["retained"])
            meta["measurement"]="extension-preview-history-amount"
            return baseline
        # Undo the last complete proposal. No sentence truncation or hand-edited tool result.
        selected.pop()
    return unchanged("over-budget")
