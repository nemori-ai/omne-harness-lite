"""Source-only event packing. Input is a compaction request, not an evaluation record."""
from fold32 import text,digest,rel,innovation,r11,r13,r15,pr,REVISE,VERIFY,units
from collections import Counter,defaultdict
import heapq,math,re
from copy import deepcopy
EXPERTS=('echo','pivot')
def choose(history,local_tokens,h,window,*,model,variant):
    if variant not in EXPERTS:raise ValueError('unknown architecture')
    return 'anchor'
from orbit35 import render,NOTICE,segments
from weave33 import tokens as legacy
def ceiling(model,w):
    return w*{'openai':151,'deepseek':161,'anthropic':99}[model.split('/')[0]]//1000-72
def terms(s):
    a=legacy(s)
    for run in re.findall(r'[\u3400-\u9fff]{3,}',s):
        a.update(run[k:k+2]for k in range(1,len(run)-1,2))
    return a
def candidates(hist,local,raw,prefix,echo):
    # Training examples come exclusively from the current history. A prior block is
    # useful if its distinctive terms predict a later mention by another speaker.
    owners,calls=rel.origins(hist);posts=defaultdict(list);seen=set();pieces=[]
    summary=terms(prefix);prompt=set();ctx=set();fixed=set()
    for i,m in enumerate(hist):
        role=m['role'];t=text(m)
        if not t:continue
        if role=='user':ctx=terms(t);prompt.update(ctx)
        if i in raw:fixed.update(terms(t))
        if role=='tool'and i not in calls:continue
        density=max(.15,min(.93,local[i]/len(t.encode())))
        cuts=list(segments(t,272 if role=='user'else (228 if echo else 156)))
        for pos,(a,b) in enumerate(cuts):
            s=t[a:b]
            if len(s.strip())<4 or innovation.suspicious(s):continue
            key=(owners[i],role,s.strip())
            if key in seen:continue
            seen.add(key)
            keys=terms(s)
            if not keys:continue
            j=len(pieces)
            for k in keys:posts[k].append(j)
            q=r11.Passage(i,role,a,b,s,frozenset(),frozenset(),None)
            pieces.append((q,keys,ctx,pos,len(cuts),math.ceil(len(s.encode())*density)+7))
    total=len(pieces);limit=min(80,max(6,math.ceil(total**.5)))
    labeled=[];count=Counter();hits=Counter();ns=0
    for j,(q,keys,ctx,pos,n,c) in enumerate(pieces):
        i=q.index;r=q.role;s=q.text
        unique=sorted((k for k in keys if len(posts[k])<=limit),key=lambda k:(len(posts[k]),k))
        assoc=[k for k in unique if k in summary or k in ctx or k in prompt]
        across=[];future=[];prior=[]
        for k in unique:
            idx=posts[k]
            if len(idx)<2:continue
            if any(pieces[v][0].role!=r for v in idx):across.append(k)
            if any(v>j and pieces[v][0].role!=r for v in idx):future.append(k)
            if any(v<j and pieces[v][0].role!=r for v in idx):prior.append(k)
        unknown=[k for k in unique if k not in summary and k not in fixed]
        valued=[k for k in unknown if re.search(r'[0-9_.@%/-]',k)]
        revise=bool(REVISE.search(s)or r13.LIMIT.search(s)or rel.NEG.search(s))
        state=bool(rel.STATUS.search(s)or r13.UNCERTAIN.search(s))
        struct=('|' in s or '{'in s or '=' in s or ':'in s or '：'in s)
        categorical=(r,pos==0,pos==n-1,min(3,len(valued)),min(2,len(ctx&keys)),state,revise,struct,c>=80,len(unknown)>=5)
        feats=tuple(enumerate(categorical))
        label=len(future)>=2 or any(k in summary for k in unique)
        count.update(feats);ns+=label
        if label:hits.update(feats)
        if i not in raw:labeled.append((q,c,feats,assoc,unknown,valued,across,future,prior))
    pool=[];rate=(ns+2)/(total+4)
    for q,c,f,assoc,unknown,valued,across,future,prior in labeled:
        i=q.index;r=q.role
        prior_gain=sum(math.log((hits[k]+10*rate)/(count[k]+10)/rate)for k in f)
        learn=max(-2.5,min(2.5,prior_gain))
        bridge=min(3,len(across))+min(3,len(future))*.55+1.4*bool(prior and future)
        fields=[('row',i),('turn',owners[i]),('event',owners[i],r)]
        a=dict(f);v=4.5+2.6*a[1]+a[2]+1.5*a[5]+2*a[6]+(3+2*a[6])*(r=='user')+1.1*i/len(hist)
        v+=min(4,len(assoc))*1.2+min(len(valued),4)*.9+min(3,len(unknown)**.5*.56)
        if echo:
            v+=bridge*1.55+learn*2.2
            fields.extend(('reuse',k)for k in across[:4])
        else:
            # Pair previously mentioned subjects with unique values and qualifications.
            v+=2.4*bool(assoc and valued)+1.6*bool(assoc and unknown)+1.4*bool(prior and unknown)
            v+=.7*learn+.9*bridge+1.8*bool(a[7] and valued)
            fields.extend(('value',k)for k in valued[:3])
        fields.extend(('link',k)for k in assoc[:5])
        fields.extend(('novel',k)for k in unknown[:4])
        pool.append((q,c,max(.05,v),fields))
    return pool
def order(pool,echo):
    heap=[];used=Counter();out=[]
    def score(j):
        q,c,v,f=pool[j]
        breadth=sum(b/(1+used[k])for b,k in zip((7.,2.5,2.5),f))
        fresh=sum(1.65/(1+used[k])for k in f[3:])
        return (v+breadth+fresh)/((c+33)**.56*(1+(.26 if echo else .16)*used[f[0]]))
    for j in range(len(pool)):heapq.heappush(heap,(-score(j),j))
    while heap:
        _,j=heapq.heappop(heap);gain=score(j)
        if heap and gain<-heap[0][0]-1e-9:heapq.heappush(heap,(-gain,j));continue
        out.append(j);used.update(pool[j][3])
    return out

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
        z.update(version='pulse36-v1',variant=variant,pulse36=dict(status=why,tries=trials,original=meta.get('returned_summary_sha256'),
               last_present=last in v['retained'] if last!=None else None))
        z['system_check']['counts']=len(amounts)
        z['extension']=dict(reads=0,preview=len(trials),final=z.get('measured'),variant=variant)
        return v
    if old['kind']!='planned' or not summary_record or meta.get('fallback')!='none':return finish(old,'prior')
    prefix=summary_record['text'];limit=ceiling(model,window);echo=variant=='echo'
    blocks=units(history,local_tokens,pairs,protected)
    fixed={i for u in blocks if u.protected for i in u.indices}
    scale=h/sum(local_tokens)
    room=limit/scale-summary_record['local_tokens']-sum(local_tokens[i]for i in fixed)
    if room<45:return finish(old,'prior')
    last_group=next((u for u in blocks if last in u.indices),None)
    core=set(fixed);raw=set(core)
    if last_group and not last_group.protected and last_group.tokens<room*.98:
        raw.update(last_group.indices);core=set(raw);room-=last_group.tokens
    available=room*(.21 if echo else .09)
    def rank(u):
        s=text(history[u.key]);score=1+u.user*9+3*(u.key in users[:1]+users[-3:])+2*bool(REVISE.search(s)or r13.LIMIT.search(s))
        score+=2.7*(u.key+1 in users)+1.5*bool(rel.STATUS.search(s))
        return score/(120+u.tokens)**.68
    for u in sorted(blocks,key=rank,reverse=True):
        if u.tokens<=available and not raw.intersection(u.indices):
            raw.update(u.indices);available-=u.tokens
    pool=candidates(history,local_tokens,raw,prefix,echo);ordered=order(pool,echo)
    goal=max(0,int(room-sum(local_tokens[i]for i in raw-core)-80));best=None
    lo=-1;hi=None;submitted=set()
    for step in range(7):
        if step==4:enter_stage('append')
        if step==6 and best is None:raw=core;goal=0
        chosen=[];used=0
        for j in ordered:
            q,cost,*_=pool[j]
            if used+cost<=goal:chosen.append(q);used+=cost
            if goal-used<16:break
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
        goal=max(lo+1,goal+adjust)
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
