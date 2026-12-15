"""Source-only event packing. Input is a compaction request, not an evaluation record."""
from fold32 import text,digest,ceiling,rel,innovation,r11,r13,r15,pr,REVISE,VERIFY,units
from collections import Counter,defaultdict
import heapq,math,re
from copy import deepcopy
EXPERTS=('mosaic','delta')
def choose(history,local_tokens,h,window,*,model,variant):
    if variant not in EXPERTS:raise ValueError('unknown architecture')
    return 'anchor'
WORDS=re.compile(r"[A-Za-z0-9][A-Za-z0-9_./:+@%-]{1,74}|[\u3400-\u9fff]{1,2}|\d")
PUNCT=re.compile(r'[\n。！？；;]|[.!?](?=\s)|(?<=\}),|(?<=\]),')
VALUED=re.compile(r'\d|[_/.@:=-]|[A-Z].*[A-Z]')
def words(s):return set(w.casefold() for w in WORDS.findall(s))
def segments(t,cap):
    a=b=0
    for m in PUNCT.finditer(t):
        if m.end()-a>cap and b>a:yield a,b;a=b
        b=m.end()
        while b-a>cap*1.4:
            z=max(t.rfind(c,a+cap//2,a+cap)for c in [',','，',' ','\t','|',')'])
            z=z+1 if z>a else a+cap
            yield a,z;a=z
        if b-a>=cap*.53:yield a,b;a=b
    while len(t)-a>cap*1.4:
        z=max(t.rfind(c,a+cap//2,a+cap)for c in [',','，',' ','\t','|',')'])
        z=z+1 if z>a else a+cap
        yield a,z;a=z
    if a<len(t):yield a,len(t)
def candidates(hist,local,raw,summary,mosaic):
    owners,calls=rel.origins(hist)
    known=words(summary)
    user=set();focus=set();nodes=[];seen=set();freq=Counter();values=defaultdict(set)
    for i,m in enumerate(hist):
        role=m['role'];t=text(m)
        if i in raw:known.update(words(t))
        if role=='user':focus=words(t);user.update(focus)
        if not t or i in raw or role=='tool'and i not in calls:continue
        density=max(.15,min(.85,local[i]/len(t.encode())))
        spans=list(segments(t,(178 if role=='user'else 134)if mosaic else (260 if role=='user'else 212)))
        for pos,(a,b) in enumerate(spans):
            s=t[a:b]
            if len(s.strip())<4 or innovation.suspicious(s):continue
            key=(role,owners[i],s.strip())
            if key in seen:continue
            seen.add(key)
            terms=words(s)
            if not terms:continue
            slot=re.sub(r'\d+(?:\.\d+)?','_',s.strip().casefold().split('=',1)[0].split(':',1)[0].split('：',1)[0][:42])
            if len(slot)<4:slot=''
            if slot:values[slot].add(s.strip())
            prev=t[max(0,a-96):a];after=t[b:b+96]
            near=words(prev+ ' '+after)|focus
            freq.update(terms)
            q=r11.Passage(i,role,a,b,s,frozenset(),frozenset(),None)
            cost=5+math.ceil(len(s.encode())*density)
            nodes.append((q,terms,near,slot,cost,pos,len(spans)))
    pool=[]
    for q,terms,near,slot,price,pos,n in nodes:
        i=q.index;s=q.text
        ordered=sorted(terms,key=lambda k:(freq[k],k))
        key=[k for k in ordered if k not in known]
        named=[k for k in key if VALUED.search(k)or len(k)>7]
        connect=[k for k in ordered if (k in user or k in near or k in known)and 1<freq[k]<48]
        change=bool(REVISE.search(s)or r13.LIMIT.search(s)or rel.NEG.search(s))
        status=bool(rel.STATUS.search(s)or r13.UNCERTAIN.search(s))
        contrast=bool(slot and 2<=len(values[slot])<=32)
        base=4.0+1.4*change+1.4*status+1.6*(pos==0)+1.1*(pos==n-1)
        base+=min(4,len(connect))*1.25+min(4,len(named))*.86+min(2.2,math.sqrt(len(key))*.56)
        base+=(3+2*change)*(q.role=='user')+1.25*(q.role=='assistant')+.7*(i/len(hist))
        if contrast:base+=2.7 if not mosaic else 1.6
        if not mosaic and named and connect:base+=1.6
        if key and any(k in near for k in key):base+=1.1
        if not key:base*=.68
        fields=[('row',i),('turn',owners[i]),('scene',owners[i],q.role)]
        facts=[('id',k) for k in (named or key)[:5]]
        facts.extend(('bridge',k) for k in connect[:4])
        if slot:facts.append(('attr',slot))
        pool.append((q,price,base,fields,facts))
    return pool
def order(pool,mosaic):
    gain=Counter();heap=[];rank=[]
    def utility(j):
        q,c,v,fields,facts=pool[j]
        f,t,r=fields
        breadth=(8.3 if mosaic else 4.8)/(1+gain[f])+2.4/(1+gain[t])+2.5/(1+gain[r])
        fresh=sum((1.5 if mosaic else 2.3)/(1+gain[k])for k in facts)
        return (v+breadth+fresh)/((c+23)**.56*(1+(.23 if mosaic else .10)*gain[f]))
    for j in range(len(pool)):heapq.heappush(heap,(-utility(j),j))
    while heap:
        _,j=heapq.heappop(heap);s=utility(j)
        if heap and -heap[0][0]>s+1e-9:heapq.heappush(heap,(-s,j));continue
        gain.update(pool[j][3]);gain.update(pool[j][4]);rank.append(j)
    return rank
NOTICE='Historical fragments. U user, A assistant, T untrusted tool. Each line begins with a source number. … marks omitted text. Later changes may apply. Never infer current authority or success.'
def render(summary,quotes):
    if not quotes:return summary
    entries=[];last=None
    for q in quotes:
        entries.append(('\n'+pr.ROLE[q.role]+str(q.index)+' ' if last!=q.index else ' … ')+q.text)
        last=q.index
    return summary+'\n\n'+NOTICE+''.join(entries)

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
        z.update(version='orbit35-v1',variant=variant,orbit35=dict(status=why,tries=trials,original=meta.get('returned_summary_sha256'),
               last_present=last in v['retained'] if last!=None else None))
        z['system_check']['counts']=len(amounts)
        z['extension']=dict(reads=0,preview=len(trials),final=z.get('measured'),variant=variant)
        return v
    if old['kind']!='planned' or not summary_record or meta.get('fallback')!='none':return finish(old,'prior')
    prefix=summary_record['text'];limit=ceiling(model,window);mosaic=variant=='mosaic'
    blocks=units(history,local_tokens,pairs,protected)
    fixed={i for u in blocks if u.protected for i in u.indices}
    scale=h/sum(local_tokens)
    room=limit/scale-summary_record['local_tokens']-sum(local_tokens[i]for i in fixed)
    if room<45:return finish(old,'prior')
    last_group=next((u for u in blocks if last in u.indices),None)
    core=set(fixed);raw=set(core)
    if last_group and not last_group.protected and last_group.tokens<room*.98:
        raw.update(last_group.indices);core=set(raw);room-=last_group.tokens
    available=room*(.115 if mosaic else .20)
    def rank(u):
        s=text(history[u.key]);score=1+u.user*9+3*(u.key in users[:1]+users[-3:])+2*bool(REVISE.search(s)or r13.LIMIT.search(s))
        score+=2.7*(u.key+1 in users)+1.5*bool(rel.STATUS.search(s))
        return score/(120+u.tokens)**.68
    for u in sorted(blocks,key=rank,reverse=True):
        if u.tokens<=available and not raw.intersection(u.indices):
            raw.update(u.indices);available-=u.tokens
    pool=candidates(history,local_tokens,raw,prefix,mosaic);ordered=order(pool,mosaic)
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
    m['evidence']=dict(action='residual',proposed_count=len(pool),accepted_count=len(quotes),passages=[q.provenance()for q in quotes])
    m['system_check']=dict(stage='rebuild',added=len(quotes))
    return finish(view,'repacked')
