"""Top-one routing on model-visible history only. Packet construction stays with the chosen OMNE specialist."""
import itertools,re
EXPERTS=('echo','pivot')
REVISION=re.compile(r'\b(?:instead|actually|cancel|withdraw|correction|replace|revised|change (?:it|that|the)|never|only|must|unless|not allowed|at most|no longer)\b|改为|换成|更正|只[能要]|不要|必须|撤销|撤回|暂停|先别|不得|不超过|确认后|待定|仅限|取消|验收',re.I)
def facts(history):
    tool=any(x.get('tool_calls')or x.get('role')=='tool'for x in history)
    user=[x['content'] for x in history if x.get('role')=='user'and isinstance(x.get('content'),str)]
    revised=any(REVISION.search(t)for t in user)
    long=len(history)>=64
    dense=len(user)>=8
    structured=any((x.get('content')or'').lstrip().startswith(('{','['))or (chr(96)*3)in(x.get('content')or'') or (x.get('content')or'').count('|')>=6 for x in history if isinstance(x.get('content'),str))
    largeuser=max(map(len,user),default=0)>900
    return dict(structured=int(structured),largeuser=int(largeuser),tool=int(tool),long=int(long),dense=int(dense),revised=int(revised))
import math
ACTIONS=EXPERTS+('folio','bond','links')
KEYS=('tool','structured','revised','dense','long','largeuser')
POLICIES={'features':[1,3,5,7,12,22],'steps':[1,12,48],'penalty':[0,.025],'rate':2.0,'reward':'guarded'}
def vector(f):
    u=[2*f[k]-1 for k in KEYS]
    return [1.]+u+[a*b for a,b in itertools.combinations(u,2)]
def state(f):return sum(f[k]<<i for i,k in enumerate(KEYS))
def F(n):return {k:(n>>i)&1 for i,k in enumerate(KEYS)}
PRIOR=['links', 'links', 'links', 'links', 'bond', 'links', 'links', 'links', 'bond', 'links', 'folio', 'links', 'bond', 'bond', 'bond', 'links', 'links', 'links', 'links', 'links', 'bond', 'links', 'links', 'links', 'bond', 'links', 'folio', 'links', 'bond', 'bond', 'bond', 'links', 'links', 'links', 'links', 'links', 'bond', 'links', 'links', 'links', 'bond', 'links', 'folio', 'links', 'bond', 'bond', 'bond', 'links', 'links', 'links', 'links', 'links', 'bond', 'links', 'links', 'links', 'bond', 'links', 'folio', 'links', 'bond', 'bond', 'bond', 'links']
def prior(f):return PRIOR[state(f)]
def fit(obs):
    result={};weights={}
    mass=[sum(w for f,_,w in obs if f['long']==i)for i in range(2)]
    assert min(mass)>0
    for mode,size,penalty in itertools.product('GR',POLICIES['features'],POLICIES['penalty']):
        w=[[0.]*size for _ in ACTIONS]
        for step in range(1,max(POLICIES['steps'])+1):
            gradient=[[-penalty*v for v in g]for g in w]
            terms=[];delta=[0.,0.]
            for f,rewards,weight in obs:
                x=vector(f)[:size];i=f['long']
                l=[sum(a*b for a,b in zip(g,x))for g in w]
                exp=[math.exp(a-max(l))for a in l]
                p=[a/sum(exp)for a in exp]
                baseline=sum(a*b for a,b in zip(p,rewards))
                delta[i]+=weight*(baseline-rewards[ACTIONS.index(prior(f))])/mass[i]
                terms.append((i,x,rewards,weight,p,baseline))
            focus=[math.exp(-a/.05)for a in delta]
            for i,x,rewards,weight,p,baseline in terms:
                if mode=='R':weight*=focus[i]/sum(focus)/mass[i]
                for j,pr in enumerate(p):
                    for k,v in enumerate(x):gradient[j][k]+=weight*pr*(rewards[j]-baseline)*v
            w=[[v+POLICIES['rate']*dv for v,dv in zip(a,b)]for a,b in zip(w,gradient)]
            if step not in POLICIES['steps']:continue
            name=mode+'%02d-%02d-%d'%(size,step,int(penalty!=0))
            weights[name]=w
            result[name]=[ACTIONS[max(range(len(ACTIONS)),key=lambda j:sum(a*b for a,b in zip(w[j],vector(F(n)))))]for n in range(64)]
    for a in ACTIONS:result['U-'+a]=[a]*64
    for flag in KEYS:
        for a,b in itertools.permutations(ACTIONS,2):
            result['H-'+flag+'-'+a+'-'+b]=[(a,b)[F(n)[flag]]for n in range(64)]
    result['F33']=PRIOR
    return result,weights
def physical(expert,f):return expert
def route(policy,f):return physical(policy[state(f)],f)
