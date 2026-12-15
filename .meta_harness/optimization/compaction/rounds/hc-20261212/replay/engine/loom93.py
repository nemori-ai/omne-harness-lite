"""Spend the same frozen summary once. Each selected fact keeps its own role and offsets."""
from pulse36 import (text, digest, rel, innovation, r11, r13, r15, REVISE, units, ceiling,
                     terms, render, segments, NOTICE)
from collections import Counter,defaultdict
from copy import deepcopy
import heapq, math, re
EXPERTS=('breadth','lineage')
def choose(history,local_tokens,h,window,*,model,variant):
    if variant not in EXPERTS:raise ValueError('variant')
    return 'anchor'
VALUE=re.compile(r'\d|[@#]|[^\W\d_]+[=:/][^\s]|[A-Z][a-z]+ [A-Z]',re.U)
HEADER=re.compile(r'(?m)^\s*(?:#{1,5} |[•*-] |[^\n]{2,48}[:：]\s*$)')
SENTENCE=re.compile(r'(?<=[。？！])|\r?\n|(?<=[.!?])\s+|(?<=[;；])')
def cuts(t,role,branch):
    goal=(216 if branch=='breadth'else 133)+(28 if role=='user'else 0)
    # A short final action travels with preceding text. Never strip source whitespace.
    spans=list(segments(t,goal))
    if len(spans)>1 and len(t[spans[-1][0]:].strip())<24:
        spans[-2:]=[(spans[-2][0],len(t))]
    for l,r in spans:
        if role=='tool'or r-l<100:
            yield l,r;continue
        # Split at sentence boundaries. Do not split the last clause off its local qualifier.
        prev=l
        for m in SENTENCE.finditer(t,l,r):
            c=m.end()
            if c-prev<(.57 if branch=='breadth'else .41)*goal or r-c<40:continue
            if r13.LIMIT.search(t[prev:c])or rel.NEG.search(t[c:min(r,c+20)]):continue
            yield prev,c;prev=c
        yield prev,r
def inventory(h,local,raw,S,branch):
    owner,links=rel.origins(h)
    fixed=terms(S);user=set();idx=[];counts=Counter();byrow=defaultdict(Counter);seen=set()
    for i,m in enumerate(h):
        t=text(m);r=m['role']
        if r=='user':user.update(terms(t))
        if i in raw:fixed.update(terms(t));continue
        if not t or (r=='tool'and i not in links):continue
        if NOTICE in t or re.search(r'(?m)^[ \t]*[UAT][0-9]+(?:@[0-9]+)?(?:[ \t]|$)',t):continue
        density=min(.96,max(.12,local[i]/len(t.encode())))
        for l,u in cuts(t,r,branch):
            s=t[l:u]
            if not s.strip() or innovation.suspicious(s) or re.match(r'^[ 	]*[UAT][0-9]+(?:@[0-9]+)?(?:[ 	]|$)',s):continue
            if (i,s) in seen and len(s)>60:continue
            seen.add((i,s))
            w=terms(s)
            k=r11.Passage(i,r,l,u,s,frozenset(),frozenset(),None)
            n=math.ceil(density*len(s.encode()))+8
            idx.append((k,n,w));byrow[i].update(w);counts.update(w)
    limit=max(4,min(36,math.isqrt(len(idx))))
    last={};records=[];recent=None
    for pos,(q,c,w) in enumerate(idx):
        r=q.role;i=q.index;s=q.text
        anchors=sorted((k for k in w if counts[k]<=limit),key=lambda k:(k not in user,counts[k],k))
        facts=[k for k in anchors if k not in fixed]
        boundary=q.start==0 or q.end==len(text(h[i]))
        correction=bool(REVISE.search(s)or r13.LIMIT.search(s)or rel.NEG.search(s))
        state=bool(rel.STATUS.search(s)or r13.UNCERTAIN.search(s))
        unique=sum(byrow[i][k]==1 for k in w)/max(1,len(w))
        score=4+4*(r=='user')+2.2*correction+1.3*state+1.7*boundary+1.1*(i+1)/len(h)
        if r=='assistant'and owner[i]in raw and not h[i].get('tool_calls') and (i+1==len(h)or h[i+1]['role']=='user'):
            if q.start==0 and q.end==len(text(h[i]))and c<=96:score+=19
        score+=1.4*bool(HEADER.search(s))+1.6*bool(VALUE.search(s))+min(4,len(facts)*.44)
        score+=min(5,sum(k in user or k in fixed for k in anchors))
        hits=Counter()
        for k in anchors:
            if k in last:
                prev=last[k];old=idx[prev][0]
                if old.index!=i:hits[prev]+=(1.8 if k in user else 1)/math.sqrt(counts[k])
            last[k]=pos
        peers=()
        if branch=='lineage':
            score+=unique*2.2+min(3,len(hits)*.6)+1.3*correction
            if hits:
                j,amount=hits.most_common(1)[0]
                if amount>=1.20:peers=(j,)
            if not peers and recent is not None and correction and idx[recent][0].index==i and idx[recent][0].end==q.start:
                peers=(recent,)
        recent=pos
        channels=[('msg',i),('origin',owner[i]),('role',owner[i],r)]
        channels.extend(('term',k)for k in anchors[:2]);channels.extend(('single',k)for k in facts[:3])
        records.append((q,c,score,channels,peers))
    return records
def fill(pool,limit,branch):
    covered=Counter();used=set();queue=[];weight=0
    wide=branch=='breadth'
    def value(j):
        q,c,b,keys,peers=pool[j]
        novelty=sum(p/(1+covered[k])for p,k in zip((10 if wide else 4,6 if wide else 2,3),keys))
        details=sum((1.3 if wide else 2.6)/(1+covered[k])for k in keys[3:])
        return (b+novelty+details)/((c+36)**(.51 if wide else .58)*(1+(.28 if wide else .08)*covered[keys[0]]))
    for j in range(len(pool)):queue.append((-value(j),j))
    heapq.heapify(queue)
    while queue and weight<limit:
        _,j=heapq.heappop(queue)
        if j in used or weight+pool[j][1]>limit:continue
        score=value(j)
        if queue and score<-queue[0][0]-1e-9:
            heapq.heappush(queue,(-score,j));continue
        for x in (j,*pool[j][4]):
            if x in used or weight+pool[x][1]>limit:continue
            used.add(x);weight+=pool[x][1];covered.update(pool[x][3])
    return [pool[x][0]for x in sorted(used)],weight

def plan(system,history,tools,local_tokens,h,window,pairs,*,model,variant,summary_record=None,
         mode='user_first',protected=(),count_summary=None,dispatch_preflight=None,preview=None,read_entries=None,enter_stage=None):
    choose(history,local_tokens,h,window,model=model,variant=variant)
    enter_stage('base');amounts=[];trials=[];users=[i for i,m in enumerate(history)if m['role']=='user']
    last=users[-1]if users else None
    def count(s):
        n=count_summary(s);amounts.append(n);return n
    old=r15.plan(system,history,tools,local_tokens,h,window,pairs,model=model,variant='r15a',summary_record=summary_record,
                 mode=mode,protected=protected,count_summary=count,dispatch_preflight=dispatch_preflight)
    meta=old['metadata']
    def finish(v,why):
        z=v['metadata']
        z.update(version='loom93-v1',variant=variant,loom93=dict(status=why,tries=trials,original=meta.get('returned_summary_sha256'),
               last_present=last in v['retained'] if last!=None else None))
        z['system_check']['counts']=len(amounts)
        z['extension']=dict(reads=0,preview=len(trials),final=z.get('measured'),variant=variant)
        return v
    if old['kind']!='planned' or not summary_record or meta.get('fallback')!='none':return finish(old,'prior')
    prefix=summary_record['text'];limit=ceiling(model,window);wide=variant=='breadth'
    blocks=units(history,local_tokens,pairs,protected)
    fixed={i for u in blocks if u.protected for i in u.indices}
    scale=h/sum(local_tokens)
    room=limit/scale-summary_record['local_tokens']-sum(local_tokens[i]for i in fixed)
    if room<45:return finish(old,'prior')
    last_group=next((u for u in blocks if last in u.indices),None)
    core=set(fixed);raw=set(core)
    if last_group and not last_group.protected and last_group.tokens<room*.98:
        raw.update(last_group.indices);core=set(raw);room-=last_group.tokens
    available=room*(.18 if wide else .115)
    def rank(u):
        s=text(history[u.key]);score=1+u.user*9+3*(u.key in users[:1]+users[-3:])+2*bool(REVISE.search(s)or r13.LIMIT.search(s))
        score+=2.7*(u.key+1 in users)+1.5*bool(rel.STATUS.search(s))
        return score/(120+u.tokens)**.68
    for u in sorted(blocks,key=rank,reverse=True):
        if u.tokens<=available and not raw.intersection(u.indices):
            raw.update(u.indices);available-=u.tokens
    pool=inventory(history,local_tokens,raw,prefix,variant)
    goal=max(0,int(room-sum(local_tokens[i]for i in raw-core)-80));best=None
    lo=-1;hi=None;submitted=set()
    for step in range(7):
        if step==4:enter_stage('append')
        if step==6 and best is None:raw=core;goal=0
        chosen,used=fill(pool,goal,variant)
        kept=sorted(raw);quotes=sorted(chosen,key=lambda q:(q.index,q.start))
        merged=[]
        for q in quotes:
            if merged and merged[-1].index==q.index and merged[-1].end==q.start:
                r=merged.pop();q=r11.Passage(q.index,q.role,r.start,q.end,r.text+q.text,frozenset(),frozenset(),None)
            merged.append(q)
        body=render(prefix,merged)
        key=digest(body),tuple(kept)
        if key in submitted:
            if best:break
            goal=max(0,goal//2);continue
        submitted.add(key)
        n=count(body)
        view=dict(kind='planned',summary=body,retained=kept)
        response=preview(view)
        trials.append(dict(n=len(merged),ok=response['ok'],amount=response.get('historyAmount'),sha=key[0]))
        if not response['ok']:return finish(old,'unknown')
        actual=response['historyAmount']
        if response['fits'] and response['totalTokens']<=response['goal'] and actual<=limit:
            if best is None or actual>best[0]:best=(actual,view,merged,n)
            lo=goal
            if limit-actual<max(28,.012*limit)or len(chosen)==len(pool):break
        else:hi=goal
        if hi!=None and hi<=lo+5 and best:break
        adjust=int((limit-actual)/scale)
        goal=max(lo+1,(min(goal,used)if adjust<0 else goal)+adjust)
        if hi!=None and goal>=hi:goal=max(0,(lo+hi)//2)
    if best is None:return finish(old,'prior')
    actual,view,quotes,size=best
    m=deepcopy(meta);view['metadata']=m;kept=view['retained']
    m.update(measured=actual,returned_summary_sha256=digest(view['summary']),summary_estimate=size,total_planning_estimate=actual+64,
             omitted_original_message_count=len(history)-len(kept),retained_estimate=sum(local_tokens[i] for i in kept),
             measurement='extension-preview-history-amount',budget_fraction=limit/window)
    m['evidence']=dict(action='cross-role',proposed_count=len(pool),accepted_count=len(quotes),passages=[q.provenance()for q in quotes])
    m['system_check']=dict(stage='rebuild',added=len(quotes))
    return finish(view,'repacked')
