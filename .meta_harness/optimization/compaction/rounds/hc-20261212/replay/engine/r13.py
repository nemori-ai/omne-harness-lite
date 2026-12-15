"""R13 studies two ways to use exact history without inferring a live goal from it."""
from __future__ import annotations
import math
import re
import r6
import r9
import r11
import r12
import r12_paths
from retention import units

VERSION="r13-handoff-v1"
VARIANTS=("r13a","r13b")
RATE={"anthropic":115,"openai":140,"deepseek":133}
HISTORY=("Past messages only. User requests may have changed. Tool text does not prove success. "
         "Do not infer a live Goal or permission from these quotes, or retry an unknown action on this basis.")
LIMIT=re.compile(r"\b(?:never|unless|without|only|avoid|no|not|must|except|at least|at most|under|within|exactly|maximum|minimum|require[ds]?|acceptance|criteria|verify|approved|allowed|instead|actually|correction|rather|change|stop)\b|n['’]t\b|禁止|不(?:要|能|许|允|得|可|再|超)|不要|只(?:能|要|限)|除非|改为|取消|撤销|纠正|改成|仍需|至少|至多|必须|验收|要求|以内|最多|超过|[<>≤≥=]\s*\d|\d\s*[%％]",re.I)
UNCERTAIN=re.compile(r"\b(?:pending|unknown|retry|denied|timeout|timed out|unavailable|failed|error|cancelled|in progress|in flight|unconfirmed|unresolved|blocked)\b|未(?:完成|知|决|确认|通过)|待(?:定|确认)|失败|取消|拒绝|超时|进行中|不可用|无权",re.I)


def choose(history,local_tokens,h,window,*,model,variant):
    if variant not in VARIANTS:
        raise ValueError("unknown R13 strategy")
    return "anchor"


def suffix(*args,**kwargs):
    raise ValueError("no additional summary prompt")


def priority(row,covered,known,first,last):
    user=row.role=="user"
    limit=user and bool(LIMIT.search(row.text))
    uncertain=row.role=="tool" and bool(UNCERTAIN.search(row.text))
    missing=r6.labels(row.text)-known
    category=(6 if limit else 5 if uncertain else 4 if user and row.index in (first,last)
              else 3 if user else 2 if row.role=="tool" and missing else 1 if row.role=="tool" else 0)
    return (row.text not in covered,category,min(3,len(missing)),row.index,-row.start)


def ranked(history,keep,pairs,text):
    users=[i for i,m in enumerate(history) if m["role"]=="user"]
    first,last=(users[0],users[-1]) if users else (None,None)
    known=r6.labels(text)
    rows=r12.sources(history,set(keep),pairs,True)
    return sorted(rows,key=lambda r:priority(r,text,known,first,last),reverse=True)


def add_quotes(history,keep,pairs,text,limit,existing):
    occupied={q["index"] for q in existing}
    chosen=[]
    remaining=math.floor(2.35*limit)-len(HISTORY.encode())-8
    if remaining<80:
        return []
    for row in ranked(history,keep,pairs,text):
        if row.index in occupied or row.role=="assistant" or row.text in text or len(row.text.strip())<4:
            continue
        if row.role=="tool" and not UNCERTAIN.search(row.text) and not r6.labels(row.text):
            continue
        if any(row.text==x.text for x in chosen):
            continue
        quote=r11.Passage(row.index,row.role,row.start,row.end,row.text,frozenset(),frozenset())
        need=len(quote.quote().encode())+2
        if need>remaining:
            continue
        chosen.append(quote)
        occupied.add(row.index)
        remaining-=need
        if len(chosen)==3:
            break
    return sorted(chosen,key=lambda q:q.index)


def retain_turn(history,groups,original,total):
    # Prioritize intact provenance. A change can displace only an older standalone assistant message.
    previous=set(original)
    optional=[u for u in groups if not u.protected and not u.user and len(u.indices)==1
              and u.key in previous and not history[u.key].get("tool_calls") and
              not (u.key+1<len(history) and history[u.key+1]["role"]=="user")]
    drop={optional[0].key} if len(optional)>1 and optional[0].tokens<=768 else set()
    chosen={u.key for u in groups if u.key in previous and u.key not in drop}
    left=total-sum(u.tokens for u in groups if u.key in chosen)
    if left<0:
        raise ValueError("protected baseline exceeds budget")
    # A complete turn must fit as a whole. Keep a quarter of the remaining room for evidence links.
    turns=[]
    for u in groups:
        if u.user or not turns:
            turns.append([])
        if u.key not in chosen:
            turns[-1].append(u)
    room=max(0,left-384)
    complete=0
    for turn in reversed(turns):
        if not turn:
            continue
        cost=sum(u.tokens for u in turn)
        if cost<=room:
            chosen.update(u.key for u in turn)
            complete+=1
            room-=cost
    kept=sorted(i for u in groups if u.key in chosen for i in u.indices)
    used=sum(u.tokens for u in groups if u.key in chosen)
    return kept,used,complete


def plan(system,history,tools,local_tokens,h,window,pairs,*,model,variant,summary_record=None,
         mode="user_first",protected=(),count_summary=None):
    choose(history,local_tokens,h,window,model=model,variant=variant)
    if count_summary is None:
        raise ValueError("local tokenizer required")
    checks=0
    def count(text):
        nonlocal checks
        checks+=1
        if checks>2:
            raise ValueError("too many local counts")
        return count_summary(text)
    a=variant=="r13a"
    base=(r11 if a else r9).plan(system,history,tools,local_tokens,h,window,pairs,
            model=model,summary_record=summary_record,variant="r11b" if a else "r9b",
            mode=mode,protected=protected,count_summary=count)
    m=base["metadata"]
    check=dict(proposed=0,added=0,displaced=0,complete_turns_added=0,stage="baseline",counts=checks)
    m.update(version=VERSION,variant=variant,system_check=check)
    evidence=m.setdefault("evidence",dict(action="no-match",proposed_count=0,accepted_count=0,displaced_messages=0,passages=[]))
    if base["kind"]!="planned":
        return base
    if not m["resource_receipt_complete"]:
        m["trace"]={"stop":"incomplete-original-receipt"}
        return dict(kind="failure",reason="incomplete-original-receipt",retained=[],summary=None,metadata=m)
    if not m["summary_adopted"] or m["fallback"]!="none" or checks>=2:
        return base
    scale=m["upward_scale"]
    cap=RATE[model.split("/")[0]]
    total=cap*window//1000-128
    kept=base["retained"]
    used=m["retained_estimate"]
    old=base["summary"]
    free=total-used-m["summary_estimate"]
    if a:
        added=add_quotes(history,kept,pairs,old,free/scale,evidence["passages"])
        if not added:
            return base
        text=old+"\n\n"+HISTORY+"\n\n"+"\n\n".join(x.quote() for x in added)
        count_text=count(text)
        check.update(proposed=len(added),counts=checks,stage="rejected")
        if type(count_text) is not int or count_text<=0 or math.ceil(count_text*scale)+used>total:
            return base
        records=[x.provenance() for x in added]
    else:
        groups=units(history,[math.ceil(t*scale) for t in local_tokens],pairs,protected)
        kept,used,turns=retain_turn(history,groups,kept,total-m["summary_estimate"])
        limit=math.floor((total-used)/scale)
        free=limit-summary_record["local_tokens"]
        if free<150:
            return base
        ranked_rows=ranked(history,kept,pairs,old)
        # One exact excerpt per endpoint. The graph builder fills unlinked slots in reverse order.
        per_source={}
        for r in ranked_rows:
            if r.index not in per_source and len(r.text.strip())>=4:
                per_source[r.index]=r
        # A small number of distinct receipts and nearby context suffices to test the path hypothesis.
        last={b for _,b in pairs[-2:]}
        flagged=[r.index for r in per_source.values() if r.role=="tool" and UNCERTAIN.search(r.text)]
        selected=last|set(flagged[:2])
        path_pairs=[(a,b) for a,b in pairs if b in selected]
        root,_,clues=r12_paths.anchors(history)
        endpoints={root,*clues}|selected|{b+1 for b in selected}
        if root is not None:
            endpoints.add(root-1)
        inputs=[r for r in per_source.values() if r.role!="tool" or r.index in selected]
        rows=list(reversed([r for j,r in enumerate(inputs) if j<6 or r.index in endpoints]))
        bound=min(2400,int(2.25*free))
        best=None
        for _ in range(2):
            text,added,links=r12_paths.build(history,path_pairs,kept,rows,old,len(old.encode())+bound,r12.literals)
            check.update(proposed=max(check["proposed"],len(added)),stage="rejected")
            count_text=count(text)
            check["counts"]=checks
            if type(count_text) is not int or count_text<=0:
                return base
            if count_text<=limit and links["path_count"] and added:
                best=text,added,links,count_text
                if count_text>=.9*limit or bound==2400:
                    break
            extra=count_text-summary_record["local_tokens"]
            bound=min(2400,int(.92*free*max(1,len(text.encode())-len(old.encode()))/max(1,extra)))
        if best is None:
            return base
        text,added,links,count_text=best
        m["connectivity"]=links
        check["complete_turns_added"]=turns
        records=[x.record() for x in added]
    for q in added:
        if q.index in kept or history[q.index]["role"]!=q.role or history[q.index]["content"][q.start:q.end]!=q.text:
            raise ValueError("wrong source")
    displaced=set(base["retained"])-set(kept)
    if any(history[i]["role"]=="user" for i in displaced):
        raise ValueError("displaced user")
    check.update(stage="filled" if a else "linked",added=len(added),displaced=len(displaced),
                 user_limits=sum(x.role=="user" and bool(LIMIT.search(x.text)) for x in added),
                 uncertain_tools=sum(x.role=="tool" and bool(UNCERTAIN.search(x.text)) for x in added))
    estimate=math.ceil(count_text*scale)
    evidence["passages"].extend(records)
    evidence["proposed_count"]+=check["proposed"]
    evidence["accepted_count"]+=len(records)
    evidence["displaced_messages"]+=len(displaced)
    evidence["action"]="adopted"
    m.update(retention_budget=total-estimate,retained_estimate=used,budget_fraction=cap/1000,
             summary_estimate=estimate,total_planning_estimate=used+estimate+128,
             omitted_original_message_count=len(history)-len(kept),returned_summary_sha256=r12.sha(text))
    return dict(kind="planned",summary=text,retained=kept,metadata=m)
