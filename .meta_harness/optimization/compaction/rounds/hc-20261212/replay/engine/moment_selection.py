"""Choose a representative set without a future query. Compare means with co-occurrence moments."""
from __future__ import annotations
from dataclasses import dataclass
from collections import Counter,defaultdict
import json
import math
from hashlib import sha256
import re
import episodes_v2 as ep
import residual_evidence as residual
import prefix_evidence as proof
import r13,r16,r17

WITHDRAW=re.compile(r"\b(?:cancel|withdraw|stop|pause|revoke|ignore my previous|supersed\w*)\b|撤销|删除|撤回|取消|先停|暂停|不要再|不再|废弃|不用了",re.I)
PLAN=re.compile(r"\b(?:proposal|proposed|planning|could|will|might|recommend|draft)\b|建议|计划|打算|考虑|能否|是否|准备|拟议|草案",re.I)
VALID=re.compile(r"\b(?:verified|confirmed|approved|completed|sent|delivered|received|success)\b|已确认|已完成|成功|已发送|已核实|核验通过",re.I)

def signal(role,t):
    # These labels never become model-visible assertions.
    if role=='user':
        if WITHDRAW.search(t):return 'withdrawal-cue'
        if ep.REVISE.search(t):return 'revision-cue'
        if r13.LIMIT.search(t):return 'constraint-cue'
        return 'request'
    if r13.UNCERTAIN.search(t):return 'uncertain-cue'
    if PLAN.search(t):return 'proposal-cue'
    if VALID.search(t):return 'observation-cue' if role=='tool' else 'claim-cue'
    return 'observation' if role=='tool' else 'reply'

def sparse(values):
    # Each coordinate is typed and nonnegative. Normalize each entire record, never an inferred attribute.
    return frozenset(values)

def overlap(x,y):
    return len(x&y)/math.sqrt(len(x)*len(y))

def state_basis(history):
    previous='unknown'
    owner=None
    cue={}
    for i,m in enumerate(history):
        t=r16.text(m)
        if m['role']=='user':
            owner=i
            previous=signal('user',t)
        # Tool observations never replace user direction. Different attempts remain independent.
        cue[i]=(owner,previous)
    return cue

def encode(item,basis,n):
    q=item.q
    owner,prior=basis[q.index]
    tags={'role:'+q.role,'event:'+signal(q.role,q.text),'request:'+prior,'time:'+str(min(4,5*q.index//n))}
    if r13.LIMIT.search(q.text):tags.add('limit')
    if r17.GOAL.search(q.text):tags.add('acceptance')
    if r16.STATE.search(q.text):tags.add('status')
    if r16.OBJECT.search(q.text):tags.add('object')
    if r16.CHANGE.search(q.text):tags.add('change')
    if item.values:tags.add('literal')
    if owner is not None:tags.add('owner:'+str(owner))
    tags.update('object:'+x for x in sorted(item.values)[:3])
    return sparse(tags)

def orders(xs,weights,costs,sources,slots,limit=12):
    # K(x,x)=1, K1=<x,y>, K2=<x,y>^2. The second is the inner product of xx^T and yy^T.
    n=len(xs)
    if not n:return [],[]
    assert abs(sum(weights)-1)<1e-8 and all(w>=0 for w in weights)
    mat=[[overlap(x,y) for x in xs] for y in xs]
    def solve(power):
        K=mat if power==1 else [[x*x for x in row] for row in mat]
        support=[sum(w*k for w,k in zip(weights,row)) for row in K]
        target=sum(w*s for w,s in zip(weights,support))
        used=set()
        selected=[]
        cross=[0.]*n
        affinity=0.
        self_sum=0.
        left=slots
        while len(selected)<limit:
            m=len(selected)
            before=target if not m else target-2*affinity/m+self_sum/(m*m)
            best=None
            for j in range(n):
                if sources[j] in used or costs[j]>left:continue
                after=target-2*(affinity+support[j])/(m+1)+(self_sum+2*cross[j]+1)/(m+1)**2
                # The initial compulsory record minimizes error. Subsequent tradeoffs use actual byte increments.
                gain=before-after
                if m and gain<=1.e-10:continue
                rank=(round(gain/costs[j] if m else -after,12),-costs[j],sources[j],-j)
                if best is None or rank>best[0]:best=(rank,j)
            if best is None:break
            _,j=best
            selected.append(j)
            used.add(sources[j])
            affinity+=support[j]
            self_sum+=1+2*cross[j]
            cross=[v+w for v,w in zip(cross,K[j])]
            left-=costs[j]
        return selected
    return solve(1),solve(2)

def fingerprint(rows):
    return sha256(str([(q.index,q.start,q.end) for q in rows]).encode()).hexdigest()

def geometry(history,plan,free):
    slots=int(free*2.12)-len(proof.NOTICE.encode())-25
    blank=dict(pool=0,selected_a=0,selected_b=0,shared=0,changed=False)
    if slots<32:return [],[],blank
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
    if len(pool)<2:return [],[],dict(blank,pool=len(pool))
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
    qa,qb=records(a),records(b)
    canonical=[dict(source=t.q.provenance(),terms=sorted(x),cost=t.cost,mass=w)
               for t,x,w in zip(pool,vectors,weights)]
    digest=sha256(json.dumps(canonical,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    meta=dict(pool=len(pool),selected_a=len(a),selected_b=len(b),shared=len(set(a)&set(b)),changed=set(a)!=set(b),
              digest_a=fingerprint(qa),digest_b=fingerprint(qb),comparisons=len(pool)**2,turns=len(mass),
              pool_sha256=digest,pretrim_a=pretrim[0],pretrim_b=pretrim[1],
              bytes_a=sum(pool[i].cost for i in a),bytes_b=sum(pool[i].cost for i in b))
    return qa,qb,meta
