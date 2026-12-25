# 生成 progress.json：手写的进度加上自动取的提交与动静。`--loop` 每分钟写一次。
import json,glob,os,subprocess,sys,time,datetime as D,importlib
T=__import__('os').path.dirname(__import__('os').path.abspath(__file__))+'/'; sys.path.insert(0,T)
W=os.environ.get('OMNE_TREES','.')+'/'; OUT=T+'progress.json'
B=os.environ.get('OMNE_RUNS','.')+'/'
from plan_data import SEGS,LANES,RATE,FINAL
import progress_data as P
ev={k:v['lines'] for k,v in json.load(open(T+'items.json')).items()}
iso=lambda t: D.datetime.fromtimestamp(t,D.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
def lines(s): return sum(i[1] if isinstance(i,tuple) else ev[i] for i in s['items'])+sum(l for _,l in s.get('extra',[]))
def git(tree,*a): return subprocess.run(['git','-C',W+tree,*a],capture_output=True,text=True).stdout.strip()
def lane(k):
    d=B+P.RUNS_NOW[k]; J=[json.loads(l) for l in open(d+'/journal.jsonl')]; st=[x for x in J if x.get('type')=='started' and (k not in P.LABELS or x.get('label') in P.LABELS[k])]; done={x.get('agentId') for x in J if x.get('type')=='result'}
    r=dict(name=P.NAMES[k],doing='',state='idle',active=None)
    if st:
        x=st[-1]; f=f"{d}/agent-{x['agentId']}.jsonl"; m=os.path.getmtime(f) if os.path.exists(f) else 0
        r['doing']=P.STEP.get(x['label'],x['label']); r['active']=iso(m)
        r['state']='handed' if x['agentId'] in done else 'working' if time.time()-m<1500 else 'quiet'
    t=P.TREES[k]; r['commits']=int(git(t,'rev-list','--count','--no-merges','1f4340f8be..HEAD') or 0); r['lastCommit']=git(t,'log','-1','--format=%cI')
    r['seg']=P.NOW_SEG[k]; return r
def build():
    importlib.reload(P); by={s['id']:s for s in SEGS}; segs=[]; tot=dn=0
    for s in SEGS:
        g=P.SEG.get(s['id']); L=lines(s); tot+=L; size={(i[0] if isinstance(i,tuple) else i):(i[1] if isinstance(i,tuple) else ev[i]) for i in s['items']}; c=0; items=[]
        if g:
            seen=[i for ks,_,_ in g['items'] for i in ks]; assert sorted(seen)==sorted(size),(s['id'],set(seen)^set(size))
            for ks,v,t in g['items']: items.append(dict(s=v,t=t)); c+=sum(size[i] for i in ks) if v==2 else 0
        dn+=c; stg=g['stages'] if g else [0]*5
        segs.append(dict(id=s['id'],name=s['name'],gets=s['gets'],run=s['run'],pct=round(100*c/L),stages=stg,items=items,state='merged' if stg[-1]==2 else 'doing' if any(stg) else 'todo'))
    h=lambda a: (D.datetime.fromisoformat(a[1])-D.datetime.fromisoformat(a[0])).total_seconds()/3600
    pace=[dict(name=k+'道',est=round(sum(i[1] if isinstance(i,tuple) else ev[i] for i in P.WORKED_ITEMS[k])/RATE,1),act=round(sum(map(h,P.WORKED[k])),1)) for k in P.WORKED]
    o=dict(at=iso(time.time()),pct=round(100*dn/tot),merged=sum(s['state']=='merged' for s in segs),segs=segs,lanes=[lane(k) for k in P.RUNS_NOW],stageNames=P.STAGES,
      log=[dict(at=a+':00Z',t=t) for a,t in P.LOG],owed=P.OWED,ask=P.ASK_OPEN,askDone=P.ASK_DONE,pace=pace,paceNote=P.PACE_NOTE)
    json.dump(o,open(OUT+'.tmp','w'),ensure_ascii=False); os.replace(OUT+'.tmp',OUT); return o
if __name__=='__main__':
    if '--loop' not in sys.argv: print(json.dumps(build(),ensure_ascii=False)[:2500])
    else:
        while True:
            try: build()
            except Exception as e: print(iso(time.time()),repr(e),flush=True)
            time.sleep(60)
