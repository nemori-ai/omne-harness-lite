"""Planning-only evidence selection. All offsets refer to immutable input message text."""
import hashlib,re,math
from collections import Counter,defaultdict
from copy import deepcopy
from bisect import bisect_right
import r11,r13,r15,r17,innovation,local_relations as rel
from episodes_v2 import REVISE,VERIFY
from retention import units
import prefix_evidence as pr
EXPERTS=('folio','bond')
RATE={'openai':145,'deepseek':145,'anthropic':94}
def choose(history,local_tokens,h,window,*,model,variant):
    if variant not in EXPERTS:raise ValueError('expert')
    return 'anchor'
def digest(s):return hashlib.sha256(s.encode()).hexdigest()
def ceiling(model,w):return w*RATE[model.split('/')[0]]//1000-64
def text(x):return x['content'] if isinstance(x.get('content'),str)else ''
def parts(t,r,cap):
    last=None
    for a,b in innovation.groups(t,r):
        if a>=b or b-a>cap*2:continue
        if last:
            i,j=last
            if a<j:
                if b-i<cap*2:last=i,max(b,j)
                continue
            if b-i<=cap and not t[j:a].strip():
                last=i,b;continue
            yield last
        last=a,b
    if last:yield last

def basis(x):
    ts=innovation.TOKEN.findall(x.casefold())
    return {s for s in ts if len(s)>=4 or s.isnumeric()}|{a+' '+b for a,b in zip(ts,ts[1:]) if len(a)+len(b)>=2}

def inventory(history,local,kept,summary,bond):
    owners,tools=rel.origins(history)
    seen=basis(summary)
    for i in sorted(kept):seen.update(basis(text(history[i])))
    found=set();freq=Counter();pool=[]
    for i,m in enumerate(history):
        t=text(m);role=m['role']
        if i in kept or not t or (role=='tool'and i not in tools):continue
        density=local[i]/max(1,len(t.encode()))
        for a,b in parts(t,role,245 if bond else 485):
            s=t[a:b]
            if len(s.strip())<6 or innovation.suspicious(s):continue
            key=(role,innovation.normalize(s))
            if key in found:continue
            found.add(key);terms=basis(s)
            if not terms:continue
            missing=terms-seen
            if not missing and role!='user':continue
            freq.update(terms)
            state=2 if rel.NEG.search(s) or r13.UNCERTAIN.search(s) else 1 if rel.STATUS.search(s) or VERIFY.search(s) else 0
            rev=int(bool(REVISE.search(s)or r13.LIMIT.search(s)))
            nums=tuple(re.findall(r'\d+(?:[.:/-]\d+)*[%％]?',s)[:6])
            q=r11.Passage(i,role,a,b,s,frozenset(),frozenset(),None)
            pool.append(dict(q=q,role=role,state=state,rev=rev,nums=nums,turn=owners[i],terms=terms,missing=missing,
                             cost=14+math.ceil(len(s.encode())*max(.19,min(.85,density)))))
    for x in pool:
        t=x['terms'];d=x['missing']
        novelty=sum(1/(1+freq[k])**.5 for k in sorted(d))/(1+len(t))**.55
        unique=len(set(x['nums'])-seen)
        x['u']=(3.3+1.8*novelty+min(3,unique)*1.35+2.5*x['rev']+1.8*bool(x['state'])+
                (5 if x['role']=='user' else 1.5 if x['role']=='tool' else 0)+1.5*(x['q'].index+1)/len(history))
        x['anchors']=sorted((z for z in t if 1<freq[z]<=40 and not z.isnumeric()),key=lambda z:(freq[z],z))[:9]
    return pool

def kernel(x,y):
    # Centered simplex coordinates. Products distinguish tuples sharing the same unary marginals.
    return math.prod(1 if x[k]==y[k] else -.5 for k in ('role','state','nums'))
def priority(pool,bond):
    links=defaultdict(list);groups=[];seen=Counter()
    for i,x in enumerate(pool):
        j=x['q'].index
        place=(x['turn'],x['role']);n=seen[place];seen[place]+=1
        x['gain']=x['u']*(1+.25/(1+n)**.5)/(x['cost']+40)**.62
        if bond:
            matches=Counter()
            for a in x['anchors']:
                matches.update(links[a][-6:]);links[a].append(i)
            best=None
            for k,num in matches.most_common(10):
                y=pool[k];gap=j-y['q'].index
                if not gap or (num<2 and gap>4):continue
                joint=kernel(x,y)
                contrast=joint<0
                contact=1/(1+gap)**.5+min(1,num/4)+.6*(x['turn']==y['turn'])
                gain=(x['gain']+y['gain'])*.5*(.78+.19*contact-.17*joint+.13*contrast)
                if best is None or gain>best[0]:best=gain,(k,i)
            if best:groups.append(best)
        groups.append((x['gain'],(i,)))
    # Block duplicate concentration, then allow additional passages as budget increases.
    ordered=[];claimed=set();mass=Counter();secondary=[]
    for gain,indices in sorted(groups,reverse=True):
        if any(i in claimed for i in indices):continue
        claimed.update(indices)
        index=pool[indices[-1]]['q'].index
        (ordered if mass[index]<2 else secondary).append(indices)
        mass[index]+=1
    return ordered+secondary

def plan(system,history,tools,local_tokens,h,window,pairs,*,model,variant,summary_record=None,
         mode='user_first',protected=(),count_summary=None,dispatch_preflight=None,preview=None,read_entries=None,enter_stage=None):
    choose(history,local_tokens,h,window,model=model,variant=variant)
    enter_stage('base');amounts=[];trials=[]
    def count(s):
        v=count_summary(s);amounts.append(v);return v
    old=r15.plan(system,history,tools,local_tokens,h,window,pairs,model=model,variant='r15a',summary_record=summary_record,
                 mode=mode,protected=protected,count_summary=count,dispatch_preflight=dispatch_preflight)
    meta=old['metadata']
    def finish(view,status):
        m=view['metadata']
        m.update(version='fold32-v1',variant=variant,fold32=dict(status=status,tries=trials,original=meta.get('returned_summary_sha256')))
        m['system_check']['counts']=len(amounts)
        m['extension']=dict(reads=0,preview=len(trials),final=m.get('measured'),variant=variant)
        return view
    if old['kind']!='planned' or not summary_record or meta.get('fallback')!='none':return finish(old,'prior')
    prefix=summary_record['text'];limit=ceiling(model,window);bond=variant=='bond'
    blocks=units(history,local_tokens,pairs,protected)
    fixed={i for u in blocks if u.protected for i in u.indices}
    raw=set(fixed)
    scale=h/sum(local_tokens)
    room=(limit/scale)-summary_record['local_tokens']-sum(local_tokens[i]for i in fixed)
    if room<50:return finish(old,'prior')
    users=[u.key for u in blocks if u.user]
    def rank(u):
        s=text(history[u.key])
        weight=2+9*u.user+5*(u.key in users[:1]+users[-1:])+3*bool(REVISE.search(s)or r13.LIMIT.search(s))+2*(len(u.indices)>1)+2*u.key/len(history)
        return weight/(80+u.tokens)**.64
    remain=room*(.44 if bond else .69)
    for u in sorted(blocks,key=rank,reverse=True):
        if u.protected or u.tokens>remain:continue
        if bond and not u.user and not len(u.indices)>1 and u.tokens>210:continue
        raw.update(u.indices);remain-=u.tokens
    kept=sorted(raw);basecost=sum(local_tokens[i]for i in raw-fixed)
    pool=inventory(history,local_tokens,raw,prefix,bond)
    order=priority(pool,bond)
    acc=[0]
    for group in order:acc.append(acc[-1]+sum(pool[i]['cost']for i in group))
    lo=-1;hi=len(order)+1;best=None;tested=set()
    j=max(0,bisect_right(acc,max(0,room-basecost-78))-1)
    for step in range(7):
        if j in tested or hi-lo<2:break
        tested.add(j)
        if step==4:enter_stage('append')
        passages=sorted((pool[k]['q']for group in order[:j] for k in group),key=lambda q:(q.index,q.start))
        rendered=prefix
        if passages:
            rendered+='\n\n'+pr.NOTICE+'\n'+'\n'.join(pr.compact(q)for q in passages)
        size=count(rendered)
        view=dict(kind='planned',summary=rendered,retained=kept)
        z=preview(view);trials.append(dict(take=j,amount=z.get('historyAmount'),ok=z['ok'],sha=digest(rendered)))
        if not z['ok']:return finish(old,'unknown')
        actual=z['historyAmount']
        if z['fits'] and z['totalTokens']<=z['goal'] and actual<=limit:
            lo=j;best=(view,passages,actual,size,j)
            if j==len(order)or limit-actual<max(24,.012*limit):break
        else:hi=j
        if hi-lo<2:break
        gap=(limit-actual)/scale
        k=bisect_right(acc,acc[j]+gap)-1
        j=max(lo+1,min(hi-1,k)) if 0<=k<=len(order)else (hi+lo)//2
        if step==5 and best is None:j=0
    if best is None:return finish(old,'prior')
    view,quotes,actual,size,taken=best
    m=deepcopy(meta);view['metadata']=m
    m.update(measured=actual,returned_summary_sha256=digest(view['summary']),summary_estimate=size,total_planning_estimate=actual+64,
             omitted_original_message_count=len(history)-len(kept),retained_estimate=sum(local_tokens[i]for i in kept),
             measurement='extension-preview-history-amount',budget_fraction=limit/window)
    m['evidence']=dict(action='rebuild',proposed_count=len(pool),accepted_count=len(quotes),passages=[q.provenance()for q in quotes],
                       contacts=sum(len(g)>1 for g in order[:taken]))
    m['system_check']=dict(stage='rebuild',added=len(quotes))
    return finish(view,'repacked')
