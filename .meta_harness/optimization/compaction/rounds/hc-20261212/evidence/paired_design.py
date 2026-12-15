"""Small development design. It knows only opaque family identities, scenarios and action rewards."""
from collections import Counter
from fractions import Fraction as Q
from itertools import combinations,product
from math import fsum,isfinite
from random import Random

ARMS=tuple(product((-1,1),repeat=3))
TERMS=tuple(k for size in range(1,4) for k in combinations(range(3),size))
def dist(x,y):return sum(a!=b for a,b in zip(x,y))
def parity(x,s):
    a=1
    for j in s:a*=x[j]
    return a
def contrast(x,y,s):return (parity(x,s)-parity(y,s))//2
PAIRS=tuple(pair for pair in combinations(ARMS,2)for _ in range({1:0,2:1,3:3}[dist(*pair)]))
SUPPORT={s:sum(contrast(x,y,s)**2 for x,y in PAIRS)for s in TERMS}
def assign(ids,seed):
    keys=sorted(ids)
    if len(keys)!=24 or len(set(keys))!=24:raise ValueError('24 independent families required')
    pairs=list(PAIRS);Random(seed).shuffle(pairs)
    return dict(zip(keys,pairs))
def estimate(records):
    # Each row is the family mean across four models (guard failures count zero).
    # No fitted contrast is interpreted as an independent per-model observation.
    if len(records)!=24 or Counter((x,y) for x,y,_,_,_ in records)!=Counter(PAIRS):
        raise ValueError('locked pairs incomplete or changed')
    if abs(sum(w for _,_,_,_,w in records)-1)>1e-10:raise ValueError('weights do not sum to one')
    if any(not isfinite(float(w)) or w<=0 or not all(isfinite(float(v)) and -1<=v<=1 for v in (r,t))for _,_,r,t,w in records):
        raise ValueError('invalid family weights or rewards')
    coeff={():sum(w*(r+t)/2 for x,y,r,t,w in records)}
    for s in TERMS:
        coeff[s]=sum(24*w*contrast(x,y,s)*(r-t)/2 for x,y,r,t,w in records)/SUPPORT[s]
    return coeff
def predict(coef,arm,shrink=(1,1,Q(1,2),Q(1,4))):
    return sum(shrink[len(s)]*v*parity(arm,s)for s,v in coef.items())
def select(records):
    full=estimate(records)
    # Drop one family's contribution at a time. The original denominator is retained.
    views=[full]
    for i in range(24):
        x,y,_,_,w=records[i]
        views.append(estimate(records[:i]+[(x,y,0,0,w)]+records[i+1:]))
    def floor(a):return min(predict(c,a)for c in views)
    first=max(ARMS,key=lambda a:(floor(a),predict(full,a)))
    mutations=[b for b in ARMS if dist(first,b)==2]
    def relative(b):return min(predict(c,b)-predict(c,first) for c in views)
    alternate=max(mutations,key=lambda b:(relative(b),floor(b)))
    return first,alternate
def verify():
    assert len(PAIRS)==24 and Counter(x for pair in PAIRS for x in pair)==Counter({arm:6 for arm in ARMS})
    assert Counter(dist(x,y) for x,y in PAIRS)=={2:12,3:12}
    assert list(SUPPORT.values())==[20,20,20,8,8,8,12]
    for s,t in product(TERMS,repeat=2):
        assert sum(contrast(x,y,s)*contrast(x,y,t)for x,y in PAIRS)==(SUPPORT[s]if s==t else 0)
    for target in ((),)+TERMS:
        rows=[(x,y,Q(parity(x,target),3),Q(parity(y,target),3),Q(1,24))for x,y in PAIRS]
        c=estimate(rows)
        assert all(v==(Q(1,3) if s==target else 0)for s,v in c.items())
        assert all(predict(c,x,(1,1,1,1))==Q(parity(x,target),3)for x in ARMS)
        a,b=select(rows);assert dist(a,b)==2
    # Heterogeneous family weights: average across a rotation over all paired assignments.
    w=[Q(1,48)]*12+[Q(1,16)]*12
    def r(i,x):return Q(((i*9+ARMS.index(x)*13+4)%23)-11,20)
    means={s:0 for s in ((),)+TERMS}
    for p in range(24):
        pairs=PAIRS[p:]+PAIRS[:p]
        c=estimate([(x,y,r(i,x),r(i,y),w[i]) for i,(x,y) in enumerate(pairs)])
        for s in c:means[s]+=c[s]/24
    assert all(predict(means,x,(1,1,1,1))==sum(w[i]*r(i,x)for i in range(24))for x in ARMS)
    for invalid in [rows[:-1],rows[:-1]+[rows[0]]]:
        try:estimate(invalid)
        except ValueError:continue
        else:raise AssertionError('invalid design passed')
    print('24 pairs, 6 appearances per arm, 7 orthogonal contrasts, 8 basis recoveries, heterogeneous weighted rotation and rejection checks passed')
if __name__=='__main__':verify()
