"""Fixed feasible plans from R25, compared through explicit typed task-local records.
Read only the live request. No output category, label, future question or model call is used.
"""
import re,math,json
from collections import Counter,defaultdict
from hashlib import sha256
import r13,r16,r17
import episodes_v2 as episodes
from contact_order import KEY,VERSION,UNIT
import moment_selection as old
from moment_selection import overlap,orders,fingerprint,state_basis,encode
import prefix_evidence as proof
import residual_evidence as residual

STATUS=re.compile(r"\b(?:fail(?:ed|ure)?|reject(?:ed)?|denied|not (?:done|sent|approved)|unavailable|pending|unknown|success(?:ful)?|confirmed|sent|approved|verified|completed)\b|未完成|未批准|未确认|已确认|已完成|已发|失败|待定|成功|不明|拒绝",re.I)
SPLIT=re.compile(r'[;；。！？\n]|(?<=[.!?])\s+')
SLOT=re.compile(r'^\s*(?:"([^"\n]{1,40})"|([\w.-]{2,40}))\s*[:：=]')
NEG=re.compile(r"\b(?:not|never|unless|cannot|won't|no|without)\b|不得|不许|不要|禁止|未|不可|不能|并非",re.I)
def digest(m):
    return sha256(json.dumps(m,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()

def origins(history):
    owner=r16.owners(history)
    calls=defaultdict(list)
    receipts=Counter()
    for i,message in enumerate(history):
        for c in message.get('tool_calls') or ():
            key=c.get('id')
            f=c.get('function',{})
            if type(key)is str and key and f.get('name'):calls[key].append((i,owner[i],f['name']))
        if message['role']=='tool':receipts[message.get('tool_call_id')]+=1
    verified={}
    for i,message in enumerate(history):
        if message['role']!='tool':continue
        key=message.get('tool_call_id')
        if key and len(calls[key])==receipts[key]==1 and calls[key][0][0]<i:
            j,u,name=calls[key][0]
            verified[i]=(j,u,name,key)
    return owner,verified

def representation(history,pool):
    owner,calls=origins(history)
    basis=state_basis(history)
    summary=Counter(exact_calls=0,keyed=0,weak=0,revisions=0,conflicts=0)
    features=[]
    for row in pool:
        q=row.q
        i=q.index
        u=owner[i]
        operation=('speech',q.role)
        call=None
        if i in calls:
            j,u,name,call=calls[i]
            operation=('function',name)
            summary['exact_calls']+=1
        task=('user',u) if u is not None else ('unassigned',i)
        intention=basis[u][1] if u is not None else 'unknown'
        context=('scope',task,intention)
        tags={('source',q.role),context,('history',task,operation),('message',task,i,q.role)}
        if call is not None:
            tags.add(('request-result',task,operation,call,j,i))
            if owner[i]!=u:
                tags.add(('later-user-before-observation',task,owner[i],call))
                summary['conflicts']+=1
        verified_key=False
        for segment in SPLIT.split(q.text)[:12]:
            part=segment.strip()
            if not part:continue
            # An explicit identity must have a single spelling in the local clause.
            names=set(KEY.findall(part))
            version=set(VERSION.findall(part))
            unit=set(UNIT.findall(part))
            slot=SLOT.match(part)
            statuses=tuple(x.group().casefold() for x in STATUS.finditer(part))[:3]
            event=old.signal(q.role,part)
            revise=q.role=='user' and bool(episodes.REVISE.search(part) or old.WITHDRAW.search(part))
            operation_state=(operation,event,statuses,bool(NEG.search(part)))
            action=('action',task,operation_state)
            tags.add(action)
            if revise:
                summary['revisions']+=1
                tags.add(('revision',task,i,event))
            if len(names)>1 or len(version)>1 or len(unit)>1 or len(set(statuses))>1:
                tags.add(('ambiguous',task,i,q.start,part[:24]))
                summary['conflicts']+=1
                continue
            if names:
                obj=('named',next(iter(names)))
                verified_key=True
            elif slot:
                obj=('field',call if call is not None else i,slot[1] or slot[2])
                verified_key=True
            elif call is not None:
                obj=('call',call)
            else:
                # Retain the actual statement as its own node, without claiming entity identity.
                obj=('utterance',i)
            node=(task,obj,tuple(version),tuple(unit))
            tags.update({('node',node),('record',node,operation_state),('issued',context,node,operation)})
            if call is not None:tags.add(('return',call,node,operation_state))
            if revise:tags.add(('changed',node,i,event))
            if r13.LIMIT.search(part):tags.add(('limit',node,bool(NEG.search(part))))
            if r17.GOAL.search(part):tags.add(('criteria',node))
            for value in sorted(residual.atoms(part))[:3]:
                tags.add(('value',node,operation_state,value))
        if verified_key:summary['keyed']+=1
        elif call is None:summary['weak']+=1
        features.append(frozenset(tags))
    return features,dict(summary)

def rerank(xs,weights,costs,alternatives,power):
    k=len(alternatives[0])
    K=[[overlap(x,y)**power for y in xs] for x in xs]
    support=[sum(w*v for w,v in zip(weights,row)) for row in K]
    center=sum(w*v for w,v in zip(weights,support))
    def loss(ids):
        return center-2*sum(support[i] for i in ids)/k+sum(K[i][j] for i in ids for j in ids)/(k*k)
    scores={ids:loss(ids) for ids in alternatives}
    winner=min(alternatives,key=lambda ids:(round(scores[ids],12),sum(costs[i] for i in ids),ids))
    return winner,scores

TOL=1e-10

def refine(xs,weights,costs,sources,slots,left,right):
    # Equality of cardinality and feasible slot constraints is maintained at every swap.
    n=len(xs)
    k=len(left)
    assert k==len(right)>0
    mat=[[overlap(x,y) for x in xs] for y in xs]
    alternatives={tuple(sorted(left)),tuple(sorted(right))}
    seeds=sorted(alternatives)
    audit=dict(seed_same=len(seeds)==1)
    objectives=[]
    for p in (1,2):
        K=mat if p==1 else [[v*v for v in row] for row in mat]
        mu=[sum(w*v for w,v in zip(weights,row)) for row in K]
        target=sum(w*x for w,x in zip(weights,mu))
        def objective(ids,K=K,mu=mu,target=target):
            return target-2*sum(mu[i] for i in ids)/k+sum(K[i][j] for i in ids for j in ids)/(k*k)
        objectives.append(objective)
        steps=0
        for seed in seeds:
            current=seed
            for step in range(min(k,6)):
                active=set(current)
                taken={sources[i] for i in active}
                spare=slots-sum(costs[i] for i in active)
                assert len(active)==len(taken)==k and spare>=0
                affinity=[sum(row[i] for i in current) for row in K]
                best=None
                for i in current:
                    for j in range(n):
                        if j in active or costs[j]>spare+costs[i]:continue
                        if sources[j]!=sources[i] and sources[j] in taken:continue
                        delta=-2*(mu[j]-mu[i])/k+2*(affinity[j]-K[i][j]-affinity[i]+1)/(k*k)
                        if delta>=-TOL:continue
                        rank=(round(delta,12),costs[j]-costs[i],j,i)
                        if best is None or rank<best:best=rank
                if best is None:break
                _,_,j,i=best
                new=tuple(sorted((active-{i})|{j}))
                assert objective(current)-objective(new)>TOL*.99
                alternatives.add(new)
                current=new
                steps+=1
        audit['steps'+str(p)]=steps
    return sorted(alternatives)

def geometry(history,plan,free):
    slots=int(free*2.12)-len(proof.NOTICE.encode())-25
    blank=dict(pool=0,selected_a=0,selected_b=0,shared=0,changed=False)
    if slots<32:return [],[],[],[],blank
    items,_=residual.source_candidates(history,plan,'r23a')
    # Remove duplicated prose and bound the quadratic solver. Preserve distinct competing observations.
    unique=set()
    pool=[]
    per=Counter()
    for item in sorted(items,key=lambda x:(x.score/(100+x.cost)**.33,x.q.index,-x.q.start),reverse=True):
        if item.q.text in unique or per[item.q.index]>=2 or item.cost>slots:continue
        unique.add(item.q.text)
        pool.append(item)
        per[item.q.index]+=1
        if len(pool)==128:break
    if len(pool)<2:return [],[],[],[],dict(blank,pool=len(pool))
    basis=state_basis(history)
    vectors=[encode(x,basis,len(history)) for x in pool]
    sources=[x.q.index for x in pool]
    # Give equal mass to each controlling user turn and each distinct source in a turn.
    mass=defaultdict(set)
    for row in pool:mass[row.owner].add(row.q.index)
    weights=[1/(len(mass)*len(mass[t.owner])*per[t.q.index]) for t in pool]
    a,b=orders(vectors,weights,[x.cost for x in pool],sources,slots)
    def records(ids):
        return sorted([pool[i].q for i in ids],key=lambda q:(q.index,q.start))
    # Equal numbers of whole records. No arm obtains extra slots for being uncertain.
    pretrim=(len(a),len(b))
    k=min(pretrim)
    a,b=a[:k],b[:k]

    if k:
        alternatives=refine(vectors,weights,[x.cost for x in pool],sources,slots,a,b)
    else:
        return [],[],[],[],dict(blank,pool=len(pool))
    costs=[x.cost for x in pool]
    left,s1=rerank(vectors,weights,costs,alternatives,1)
    right,s2=rerank(vectors,weights,costs,alternatives,2)
    if min(s1[right]-s1[left],s2[left]-s2[right])<=TOL:right=left
    a,b=list(left),list(right)
    swap=dict(strict=left!=right,firstadv=s1[right]-s1[left],secondadv=s2[left]-s2[right])
    qa,qb=records(a),records(b)
    canonical=[dict(source=t.q.provenance(),terms=sorted(x),cost=t.cost,mass=w)
               for t,x,w in zip(pool,vectors,weights)]
    digest=sha256(json.dumps(canonical,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    meta=dict(exchange=swap,pool=len(pool),selected_a=len(a),selected_b=len(b),shared=len(set(a)&set(b)),changed=set(a)!=set(b),
              digest_a=fingerprint(qa),digest_b=fingerprint(qb),comparisons=len(pool)**2,turns=len(mass),
              pool_sha256=digest,pretrim_a=pretrim[0],pretrim_b=pretrim[1],
              bytes_a=sum(pool[i].cost for i in a),bytes_b=sum(pool[i].cost for i in b))

    if not meta['changed']:return qa,qb,qa,qb,meta
    coordinates,stats=representation(history,pool)
    x,t1=rerank(coordinates,weights,costs,alternatives,1)
    y,t2=rerank(coordinates,weights,costs,alternatives,2)
    pa,pb=records(x),records(y)
    # Same support, same weights, no hidden rearrangement or forced difference.
    stats.update(pool_sha256=digest,support_sha256=sha256(str(alternatives).encode()).hexdigest(),
        selections=len(alternatives),candidates=len(pool),digest_a=fingerprint(pa),digest_b=fingerprint(pb),
        old_a_changed=left!=x,old_b_changed=right!=y,distinct=x!=y,firstadv=t1[left]-t1[x],secondadv=t2[right]-t2[y],
        cross_firstadv=t1[y]-t1[x],cross_secondadv=t2[x]-t2[y],shared=len(set(x)&set(y)))
    assert min(stats['firstadv'],stats['secondadv'])>=-TOL
    meta['relation']=stats
    return qa,qb,pa,pb,meta
