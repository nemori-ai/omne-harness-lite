"""Pack source-complete turns according to missing conversational coverage or validated execution evidence."""
from __future__ import annotations
from hashlib import sha256
import math
import re
import extension
import r6
import r11
import r13
import r15
import r16
from task_resources import Pending

VERSION="r17-temporal-coverage-v1"
VARIANTS=("r17a","r17b")
GUARD_ZH="以下为历史原话，按来源顺序列出。用户要求可能已经修订，助手意见可能尚未执行，工具文字只提供当时观察。旧要求与结果均不授予重试权限。"
GUARD_EN="Historical excerpts in source order. User requirements may have changed. Assistant statements may describe proposals. Tool text records observations only. These excerpts do not authorize retries."
GOAL=re.compile(r"\b(?:need|want|criteria|criterion|accept|allow|actually|final|deliver|require|expect|prefer|revised|must|satisfy|provided|target|success|limit|ensure|unless|budget)\b|想要|目标|希望|优先|要求|验收|通过条件|确认|预算|必须|结果|上限|至少|实际|不要|限制|不许|不再|只要|才能|除非|为准|记住",re.I)
def choose(history,local_tokens,h,window,*,model,variant):
    if variant not in VARIANTS:
        raise ValueError("unknown strategy")
    return "anchor"
def suffix(*args,**kwargs):
    raise ValueError("no new model text")

def role_sources(history,kept,blocked,body,room,paired):
    if room<98:
        return [],[],None
    owner=r16.owners(history)
    users=[i for i,m in enumerate(history) if m["role"]=="user"]
    guard=GUARD_ZH if any(r16.CN.search(r16.text(history[i])) for i in users[-3:]) else GUARD_EN
    remaining=math.floor(room*2.1)-len(guard.encode())-4
    omitted=set(kept)|blocked
    candidates=r16.candidates(history,omitted,body,"r16b")
    # A long exact utterance may lack any explicit date, quantity, or correction word.
    for i in users:
        if i in omitted or i in candidates:
            continue
        t=r16.text(history[i])
        if not 12<=len(t.encode())<=900 or t in body or r16.TAG.search(t) or "```" in t or "~~~" in t:
            continue
        candidates[i]=((1,0,0),r11.Passage(i,"user",0,len(t),t,frozenset(),frozenset()))
    order={u:k for k,u in enumerate(users)}
    n=max(1,len(users))
    bins=lambda i:min(4,5*order.get(owner[i],0)//n)
    covered={bins(i) for i in kept if history[i]["role"]=="user"}
    proposals=[]
    for i,(features,q) in candidates.items():
        root=owner[i]
        group=[i]
        marked=bool(GOAL.search(q.text) or r16.CHANGE.search(q.text))
        if q.role=="user":
            if i and i-1 in candidates and history[i-1]["role"]=="assistant" and (marked or len(q.text.encode())<196):
                group.insert(0,i-1)
            if i+1 in candidates and history[i+1]["role"]=="assistant" and not marked and not paired:
                group.append(i+1)
        elif root in candidates:
            group.insert(0,root)
        elif root not in omitted and q.role=="assistant":
            continue
        # Favor primary sources outside the already represented epochs. Never label a proposal as accepted.
        score=features[0]+7*(q.role=="user")+6*marked+6*(bins(i) not in covered)
        if paired:
            score+=8*(q.role=="tool")+5*bool(r13.UNCERTAIN.search(q.text))
        elif q.role=="assistant":
            score+=3*(i+1 in kept and history[i+1]["role"]=="user")
        proposals.append((score,i,group))
    selected={}
    seen_text=set()
    records=[]
    seen_bins=set()
    ordered=sorted(proposals,key=lambda p:(p[0],p[1]),reverse=True)
    for once in (True,False):
        for _,i,ids in ordered:
            if i in selected or (once and bins(i) in seen_bins):
                continue
            batch=[candidates[j][1] for j in ids if j not in selected]
            if not batch or len(selected)+len(batch)>8:
                continue
            words={r.text for r in batch}
            if len(words)<len(batch) or words&seen_text:
                continue
            cost=sum(len(r.quote().encode())+2 for r in batch)
            if cost>remaining:
                continue
            remaining-=cost
            selected.update({r.index:r for r in batch})
            seen_text.update(words)
            seen_bins.add(bins(i))
            records.append(dict(kind="prior-turn" if len(ids)>1 else "source",sources=ids))
    return sorted(selected.values(),key=lambda q:q.index),records,guard

def pool(history,local,pairs,protected,base,remaining,blocked):
    prior=extension.propose(history,local,pairs,protected,base,remaining)
    original=set(base["retained"])
    ranked=[]
    for rank,time,role,batch in prior:
        items=[j for g in batch for j in g.indices]
        context="\n".join(r16.text(history[i]) for i in items)
        score=rank+int(bool(GOAL.search(context)))+2*int(bool(r13.UNCERTAIN.search(context)))
        ranked.append((score,time,role,batch))
    ordered=sorted(ranked,key=lambda q:q[:2],reverse=True)
    extra=set()
    groups=[]
    for _,_,role,batch in ordered:
        ids={i for g in batch for i in g.indices}-extra-original
        if not ids or ids&blocked or len(ids|extra)>16 or sum(local[i] for i in ids|extra)>remaining:
            continue
        extra.update(ids)
        groups.append((role,ids))
    return groups

def plan(system,history,tools,local_tokens,h,window,pairs,*,model,variant,summary_record=None,
         mode="user_first",protected=(),count_summary=None,dispatch_preflight=None,
         preview=None,read_entries=None):
    choose(history,local_tokens,h,window,model=model,variant=variant)
    base=r15.plan(system,history,tools,local_tokens,h,window,pairs,model=model,variant='r15a',
                  summary_record=summary_record,mode=mode,protected=protected,
                  count_summary=count_summary,dispatch_preflight=dispatch_preflight)
    m=base["metadata"]
    m.update(version=VERSION,variant=variant)
    if base["kind"]!="planned":
        return base
    extension_used=variant=="r17b"
    check=m["system_check"]
    ev=m["evidence"]
    kept=set(base["retained"])
    blocked={p["index"] for p in ev["passages"]}
    task=Pending(history,local_tokens,preview=preview,read_entries=read_entries)
    trace=dict(preview=0,reads=0,entries=0,added=0,stop="unused",groups=[])
    if extension_used:
        m["extension"]=trace
    def finish(reason):
        trace.update(preview=task.previews,reads=task.reads,entries=len(task.visible),stop=reason)
        return base
    scale=max(1,h/sum(local_tokens))
    rate=r15.EXPANDED[model.split("/")[0]]
    limit=window*rate//1000-128
    current=m['total_planning_estimate']-128
    body=base['summary']
    if not m["summary_adopted"]:
        return finish("no-model-source")
    def trial(ids,summary):
        return task.preview(dict(kind="planned",retained=sorted(ids),summary=summary))
    bundle=[]
    if extension_used:
        initial=trial(kept,body)
        if not initial['ok'] or not initial['fits'] or initial['totalTokens']>initial['goal']:
            return finish('unavailable')
        trace['initial']=initial['historyAmount']
        spare=min(limit-initial['historyAmount'],math.floor((limit-current)/scale))
        if spare<24:
            return finish('no-room')
        bundle=pool(history,local_tokens,pairs,protected,base,spare,blocked)
        requested=sorted(i for _,ids in bundle for i in ids)
        if requested and not task.read(requested)['ok']:
            return finish('read-mismatch')
    add=set().union(*(ids for _,ids in bundle))
    used=m["retained_estimate"]+sum(math.ceil(scale*local_tokens[i]) for i in add)
    free=math.floor((limit-used-m['summary_estimate'])/scale)
    rows,paths,guard=role_sources(history,kept|add,blocked,body,free,bool(pairs))
    ev['proposed_count']+=len(rows)
    original=m["summary_estimate"]
    estimate=original
    rendered=body
    if rows and check['counts']<3:
        candidate=body+'\n\n'+guard+'\n\n'+'\n\n'.join(q.quote() for q in rows)
        check['counts']+=1
        value=count_summary(candidate)
        if type(value)is int and value>0 and math.ceil(value*scale)+used<=limit:
            rendered=candidate
            estimate=math.ceil(value*scale)
    if rendered==body:
        rows,paths=[],[]
    for _ in range(2):
        if not add and not rows:
            return finish('no-complete-addition')
        static=used+estimate
        if extension_used:
            view=trial(kept|add,rendered)
            if not view['ok']:
                return finish('measurement-unknown')
            amount=view['historyAmount']
            fits=view['fits'] and view['totalTokens']<=view['goal']
        else:
            amount=static
            fits=True
        if fits and max(static,amount)<=limit:
            if extension_used:
                assert add<=task.visible
                trace.update(added=len(add),groups=[kind for kind,_ in bundle],final=amount)
                m.update(local_estimate_after_extension=static+128,prior_local_estimate=current+128,
                         measurement="extension-preview-history-amount")
            if rows:
                for q in rows:
                    assert q.index not in kept|add|blocked and history[q.index]["role"]==q.role
                    assert r16.text(history[q.index])[q.start:q.end]==q.text
                ev['passages'].extend(r.provenance() for r in rows)
                ev['accepted_count']+=len(rows)
                ev['action']='adopted'
                check['added']+=len(rows)
                check['groups'].extend(paths)
                check['stage']='quotes'
            check["added_original"]=len(add)
            m.update(budget_fraction=rate/1000,retention_budget=limit-estimate,retained_estimate=used,
                     summary_estimate=estimate,total_planning_estimate=amount+128,
                     omitted_original_message_count=len(history)-len(kept|add),
                     returned_summary_sha256=sha256(rendered.encode()).hexdigest(),
                     trace=dict(stop=check['stage'],fallback=m['fallback'],selection_groups=len(check['groups'])))
            base.update(retained=sorted(kept|add),summary=rendered)
            return finish('adopted' if add else 'quotes-only')
        if rows:
            rows,paths=[],[]
            estimate,rendered=original,body
        elif bundle:
            _,remove=bundle.pop()
            add-=remove
            used-=sum(math.ceil(scale*local_tokens[i]) for i in remove)
    return finish('over-budget')
