"""Two capability levels over one verified service input. No question or provider usage is accepted."""
from __future__ import annotations
from hashlib import sha256
import math

import extension
import links
import r3_hybrid
import r6
import r9
import r11
import r13
import r14
import sections
from retention import units,SUMMARY

VARIANTS=("r15a","r15b")
VERSION="r15-calibrated-v1"
LOCAL={"deepseek":132,"openai":138,"anthropic":87}
EXPANDED={"deepseek":136,"openai":144,"anthropic":92}

def choose(history,local_tokens,h,window,*,model,variant):
    if variant not in VARIANTS:
        raise ValueError("unknown strategy")
    return "anchor"


def suffix(*args,**kwargs):
    raise ValueError("only the original summary is used")


def related(history,kept,pairs,body,room):
    # Prioritize the absent antecedent of a short reply. Add non-overlapping source evidence.
    prior=r11.retrieve(history,set(kept),body,"r11b",room)
    covered={r.index for r in prior}
    left=room-sum(math.ceil((len(r.quote().encode())+2)/2.25) for r in prior)
    # Related records are atomic: do not preserve one half of a newly found revision pair.
    samples,groups=links.retrieve(history,kept,pairs,body,left,"r14b")
    if any(i in covered for g in groups for i in g["sources"]):
        samples,groups=[],[]
    rows=sorted(prior+samples,key=lambda row:row.index)
    return rows,groups,prior


def plan(system,history,tools,local_tokens,h,window,pairs,*,model,variant,summary_record=None,
         mode="user_first",protected=(),count_summary=None,dispatch_preflight=None,
         preview=None,read_entries=None):
    choose(history,local_tokens,h,window,model=model,variant=variant)
    if mode!="user_first" or not callable(count_summary):
        raise ValueError("unsupported measurement mode")
    if dispatch_preflight not in (None,r14.PREFLIGHT):
        raise ValueError("bad preflight")
    local=dispatch_preflight==r14.PREFLIGHT
    args=(system,history,tools,local_tokens,h,window,pairs)
    if local:
        if summary_record is not None:
            raise ValueError("a local-only branch cannot receive a completed call")
        base=r3_hybrid.plan(*args,model=model,variant="raw",protected=protected)
    else:
        base=r9.plan(*args,model=model,variant="r9b",summary_record=summary_record,protected=protected)
    m=base["metadata"]
    check=dict(stage="source",counts=0,groups=[],added=0)
    evidence=dict(action="no-match",proposed_count=0,accepted_count=0,displaced_messages=0,passages=[])
    m.update(version=VERSION,variant=variant,route="index" if local else "anchor",system_check=check,
             local_room=r6.room(history,local_tokens),extra_model_calls=0,new_summary_dispatch=False,
             evidence=evidence,trace=dict(stop="source"))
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
    if not local and not (summary_record and m.get("summary_usage_complete") and
                          m.get("summary_logical_usd") is not None and m.get("summary_logical_seconds") is not None):
        return fail("incomplete-original-receipt")
    scale=max(1,h/sum(local_tokens))
    groups=units(history,[math.ceil(t*scale) for t in local_tokens],pairs,protected)
    family=model.split("/")[0]
    rate=LOCAL[family]
    total=window*rate//1000-128
    floor=sum(u.tokens for u in groups if u.protected)
    available=total-floor
    if available<0:
        return fail("protected-floor")
    def measure(text):
        check["counts"]+=1
        if check["counts"]>2:
            raise ValueError("local counter bound exceeded")
        n=count_summary(text)
        return math.ceil(scale*n) if type(n) is int and n>0 else None
    body=SUMMARY if local else summary_record["text"]
    amount=0 if local else math.ceil(scale*summary_record["local_tokens"])
    m.update(source_summary_estimate=amount,budget_fraction=rate/1000,
             fallback="preflight-local" if local else "none")
    if amount>available:
        bound=math.floor(.80*available*len(body.encode())/amount)
        portion=sections.select(body,bound,strict=False)
        if portion:
            selected,records=portion
            if not sections.check(body,selected,records):
                raise ValueError("invalid paragraph boundary")
            trial=measure(selected)
            if trial is None:
                return fail("excerpt-count-unknown")
            if trial<=available:
                body,amount=selected,trial
                m.update(fallback="excerpt-after-valid-floor",paragraphs=[r["number"] for r in records],
                         section_receipts=records)
        if amount>available:
            body,amount=SUMMARY,0
            m.update(fallback="raw-after-valid-floor")
    m["summary_adopted"]=amount>0
    budget=total-amount
    prior=set(base["retained"]) if amount else set()
    dense=sum(g.tokens for g in groups if g.user and not g.protected)>budget-floor
    ordered=r14.order(history,groups,"r14a" if dense else "r14b",prior)
    kept,used=r14.fill(groups,ordered,budget,min(384,max(0,budget-floor)//4),prior)
    check.update(dense_users=dense)
    space=math.floor((budget-used)/scale)
    if space>=100 and (amount or local):
        rows,paths,prior_quotes=related(history,kept,pairs,body,space)
        evidence["proposed_count"]=len(rows)
        for quotes in (rows,prior_quotes):
            if not quotes or check["counts"]>=2:
                break
            if quotes is prior_quotes and quotes==rows:
                break
            for q in quotes:
                msg=history[q.index]
                if q.index in kept or msg["role"]!=q.role or msg["content"][q.start:q.end]!=q.text:
                    raise ValueError("wrong provenance")
            rendered=body+"\n\n"+links.NOTICE+"\n\n"+"\n\n".join(q.quote() for q in quotes)
            trial=measure(rendered)
            if trial is None:
                return fail("unpriced-quote-length")
            if used+trial<=total:
                body,amount=rendered,trial
                check.update(added=len(quotes),groups=paths if quotes is rows else [])
                evidence.update(action="adopted",accepted_count=len(quotes),passages=[q.provenance() for q in quotes])
                break
            evidence["action"]="declined"
    check["stage"]="quotes" if check["added"] else "base"
    m.update(retention_budget=total-amount,retained_estimate=used,summary_estimate=amount,
             total_planning_estimate=used+amount+128,omitted_original_message_count=len(history)-len(kept),
             returned_summary_sha256=sha256(body.encode()).hexdigest(),
             trace=dict(stop=check["stage"],fallback=m["fallback"],selection_groups=len(check["groups"])))
    result=dict(kind="planned",summary=body,retained=kept,metadata=m)
    if variant=="r15a":
        return result
    return extension.execute(result,history,local_tokens,window,pairs,protected,
                             preview=preview,read_entries=read_entries,permille=EXPANDED[family])
