"""Source-only event packing. Input is a compaction request, not an evaluation record."""
from fold32 import text,digest,ceiling,rel,innovation,r11,r13,r15,pr,REVISE,VERIFY,units
from collections import Counter,defaultdict
import heapq,math,re
from copy import deepcopy
EXPERTS=('heads','links')
def choose(history,local_tokens,h,window,*,model,variant):
    if variant not in EXPERTS:raise ValueError('unknown architecture')
    return 'anchor'
MARK=re.compile(r'(?:\b[\w.-]+[/.:_-][\w./:-]+|\d+(?:[.:/-]\d+)*(?:%|％)?|[a-zA-Z]{4,}|[\u3400-\u9fff]{2})')
CUT=re.compile(r'\r?\n|[。！？；]|[.!?;](?=\s)|(?<=\d),|[}\]],(?=[{\[])')
def tokens(t):return {x.casefold() for x in MARK.findall(t) if 1<len(x)<=80}
def chunks(t,goal):
    # Never split and splice fragments into an invented statement. Long single-line records use exact offsets.
    start=0;last=0
    for m in CUT.finditer(t):
        if m.end()-start>goal and last>start and last-start>=goal*.45:
            yield start,last;start=last
        last=m.end()
        if last-start>=goal:
            yield start,last;start=last
    if start<len(t):yield start,len(t)
def pieces(t,goal):
    for l,h in chunks(t,goal):
        while h-l>goal*1.6:
            stop=l+goal
            for sep in ('\n',',',' ',':','，'):
                j=t.rfind(sep,l+goal//2,stop)
                if j>=0:stop=j+1;break
            yield l,stop;l=stop
        if l<h:yield l,h
def candidates(hist,local,raw,prefix,links):
    owners,calls=rel.origins(hist)
    focus=tokens(prefix);users=set();seen=Counter()
    for i,m in enumerate(hist):
        if m['role']=='user':users.update(tokens(text(m)))
        if i in raw:focus.update(tokens(text(m)))
    result=[];freq=Counter();repeats=set()
    for i in reversed(range(len(hist))):
        m=hist[i];t=text(m);r=m['role']
        if i in raw or not t or (r=='tool'and i not in calls):continue
        target=(246 if links else 330) if r!='user'else 285
        density=local[i]/max(1,len(t.encode()))
        for pos,(a,b) in enumerate(pieces(t,target)):
            s=t[a:b]
            if len(s.strip())<5 or innovation.suspicious(s):continue
            key=(owners[i] if r!='tool'else i,r,innovation.normalize(s))
            if key in repeats:continue
            repeats.add(key)
            terms=tokens(s)
            cost=14+math.ceil(len(s.encode())*max(.16,min(.9,density)))
            freq.update(terms)
            passage=r11.Passage(i,r,a,b,s,frozenset(),frozenset(),None)
            result.append((passage,terms,cost,pos))
    pool=[]
    for q,terms,cost,pos in result:
        i=q.index;s=q.text
        a=sorted(terms,key=lambda v:(freq[v],v))
        unique=[k for k in a if k not in focus]
        references=[k for k in a if k in users or k in focus]
        anchors=[k for k in references if freq[k]<=30][:6]
        exact=sum(bool(re.search(r'[0-9_./:-]',k))for k in unique)
        state=bool(rel.STATUS.search(s)or r13.UNCERTAIN.search(s))
        revision=bool(REVISE.search(s) or r13.LIMIT.search(s))
        if links:
            value=4.2+min(len(anchors),4)*1.2+min(4,exact)*.88+1.7*state+1.8*revision+2*(pos==0)
        else:
            value=4+6.6/(1+pos*2)+1.5*state+1.3*revision+min(4,exact)*.54
        if q.role=='user':value+=3+2*revision
        value+=min(3,len(unique)**.5*.55)+1.2*i/len(hist)
        fields=[('source',i),('turn',owners[i]),('event',owners[i],q.role)]
        fields.extend(('field',k)for k in anchors)
        fields.extend(('id',k)for k in unique[:4])
        pool.append((q,cost,value,fields))
    return pool
def order(pool,links):
    # Lazy greedy coverage. All gains are nonincreasing; heap entries are upper bounds.
    covered=Counter();todo=[];result=[]
    def utility(j):
        q,c,v,f=pool[j]
        boost=sum(w/(1+covered[k])for w,k in zip((6.,2.,2.),f))
        if links:boost+=sum(1.8/(1+covered[k])for k in f[3:])
        return (v+boost)/((c+36)**.55*(1+.28*covered[f[0]]))
    for j in range(len(pool)):heapq.heappush(todo,(-utility(j),j))
    while todo:
        _,j=heapq.heappop(todo);score=utility(j)
        if todo and score+1e-10< -todo[0][0]:
            heapq.heappush(todo,(-score,j));continue
        result.append(j);covered.update(pool[j][3])
    return result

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
        z.update(version='weave33-v1',variant=variant,weave33=dict(status=why,tries=trials,original=meta.get('returned_summary_sha256'),
               last_present=last in v['retained'] if last!=None else None))
        z['system_check']['counts']=len(amounts)
        z['extension']=dict(reads=0,preview=len(trials),final=z.get('measured'),variant=variant)
        return v
    if old['kind']!='planned' or not summary_record or meta.get('fallback')!='none':return finish(old,'prior')
    prefix=summary_record['text'];limit=ceiling(model,window);links=variant=='links'
    blocks=units(history,local_tokens,pairs,protected)
    fixed={i for u in blocks if u.protected for i in u.indices}
    scale=h/sum(local_tokens)
    room=limit/scale-summary_record['local_tokens']-sum(local_tokens[i]for i in fixed)
    if room<45:return finish(old,'prior')
    last_group=next((u for u in blocks if last in u.indices),None)
    core=set(fixed);raw=set(core)
    if last_group and not last_group.protected and last_group.tokens<room*.98:
        raw.update(last_group.indices);core=set(raw);room-=last_group.tokens
    available=room*(.26 if links else .36)
    def rank(u):
        s=text(history[u.key]);score=1+u.user*9+3*(u.key in users[:1]+users[-3:])+2*bool(REVISE.search(s)or r13.LIMIT.search(s))
        score+=2.7*(u.key+1 in users)+1.5*bool(rel.STATUS.search(s))
        return score/(120+u.tokens)**.68
    for u in sorted(blocks,key=rank,reverse=True):
        if u.tokens<=available and not raw.intersection(u.indices):
            raw.update(u.indices);available-=u.tokens
    pool=candidates(history,local_tokens,raw,prefix,links);ordered=order(pool,links)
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
        body=prefix
        if merged:body+='\n\n'+pr.NOTICE+'\n'+'\n'.join(pr.compact(q)for q in merged)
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
    m['evidence']=dict(action='weave',proposed_count=len(pool),accepted_count=len(quotes),passages=[q.provenance()for q in quotes])
    m['system_check']=dict(stage='rebuild',added=len(quotes))
    return finish(view,'repacked')
