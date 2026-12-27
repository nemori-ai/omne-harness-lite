import json,re,sys,collections
sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from plan_data import *
T=__import__('os').path.dirname(__import__('os').path.abspath(__file__))+'/'
ev=json.load(open(T+'plan_evidence.json'))['evidence']; item={}
for k,p in (('看与改','A'),('挂与指','B'),('自动合','C'),('按约定看','D')):
    for i,x in enumerate(ev[k]['items']): item[f'{p}{i}']=x['size']['lines']
SPLIT={'A7'}|{k for k,c in collections.Counter((i[0] if isinstance(i,tuple) else i) for s in SEGS for i in s['items']).items() if c>1}
err=[]; used=collections.defaultdict(int)
for s in SEGS:
    n=0
    for it in s['items']:
        k,l=(it if isinstance(it,tuple) else (it,item[it])); used[k]+=l; n+=l
        if k not in item: err.append('没有这件：'+k)
    n+=sum(l for _,l in s.get('extra',[])); s['lines']=n; s['hours']=round(n/RATE,1); s['wall']=s['hours']*WALLX
for k,l in item.items():
    if k not in used: err.append('没归段：'+k)
    elif used[k]!=l and k not in SPLIT: err.append(f'{k} 行数 {used[k]}≠{l}')
acc=open(T+'acceptance.md').read(); steps=set(); und=set()
for sec in re.split(r'\n## ',acc)[1:]:
    k=sec.split('：')[0]; steps|={f'{k}{m}' for m in re.findall(r'\n\| (\d+) ',sec)}
    m=re.search(r'演示没画、同样要过的：(.*)',sec); und|={f'{k}.{i+1}' for i in range(len(m[1].rstrip('。').split('；')))}
def cover(name,want,got):
    c=collections.Counter(got)
    for x in sorted(want-set(c)): err.append(f'{name} 没着落：{x}')
    for x in sorted(set(c)-want): err.append(f'{name} 不存在：{x}')
    for x,v in c.items():
        if v>1: err.append(f'{name} 重复：{x}')
cover('演示步',steps,[x for s in SEGS for x in s['steps']]); cover('没画',und,[x for s in SEGS for x in s['undrawn']])
cover('C 验收',{f'C{i}' for i in range(1,17)},[x for s in SEGS for x in s['c']])
inv=set('INV-WS29 INV-WS30 INV-WS31 INV-WS32 INV-WS33 INV-WS34 INV-WS35 INV-WS36 INV-WS37 INV-WS38 INV-WS39 INV-WS40 INV-WS03 INV-WS24 EX-21 EX-22 EX-23 FE-I78 PL-I44 PL-I45 PL-I46 SE-55 SE-56 SE-57 DP-12 DP-16 DP-17 DP-18 DP-19 DP-20 DP-21 AG-73 AG-74 GL-19 ID-60 ME-14 C-I17 TL-93 TL-94 TL-95 TL-96 TL-97'.split())|{f'FV-{i}' for i in range(1,12)}|{f'MN-{i}' for i in range(1,11)}|{f'DRB-{i}' for i in range(23,34)}
cover('不变式',inv,[x for s in SEGS for x in s['inv'].split()])
by={s['id']:s for s in SEGS}
def code(k,d):
    if k[0]=='B':
        m=re.match(r'([ABC])(\d+)$',d); return None if not m else 'B'+str({'A':-1,'B':23,'C':35}[m[1]]+int(m[2]))
    if k[0]=='C': m=re.match(r'(\d\d)$',d); return 'C'+str(int(m[1])-1) if m else None
    g={'A':'看与改','D':'按约定看'}[k[0]]
    if d.startswith('第 ') or d=='其余全部': return None
    norm=lambda t: re.sub(r'[\s：、「」`（）]','',t); best=(0,None)
    for i,x in enumerate(ev[g]['items']):
        w,q=norm(x['what']),norm(d); n=0
        while n<min(len(w),len(q)) and w[n]==q[n]: n+=1
        if n>best[0]: best=(n,f'{k[0]}{i}')
    alias={'工作区改动记录':'A24','文件工具的收场事实':'A25','口的调用者':'D7','obsidian-vault三件':'D16','obsidian-vault的核心':'D15','obsidian-vault的工具':'D17','file-drive':'D18'}
    for a,v in alias.items():
        if norm(d).startswith(a) and v[0]==k[0]: return v
    return best[1] if best[0]>=4 else None
def before(x,acc=None):
    acc=acc if acc is not None else {x}
    for d in by[x]['deps']:
        if d not in acc: acc.add(d); before(d,acc)
    return acc
where=collections.defaultdict(set)
for s in SEGS:
    for i in s['items']: where[i[0] if isinstance(i,tuple) else i].add(s['id'])
DEP={}; unmatched=[]
for g,p in (('看与改','A'),('挂与指','B'),('自动合','C'),('按约定看','D')):
    for i,x in enumerate(ev[g]['items']):
        for d in x['dependsOn']:
            c=code(f'{p}{i}',d)
            if c: DEP.setdefault(f'{p}{i}',set()).add(c)
            else: unmatched.append((f'{p}{i}',d))
for k in ('C0','C7','C27','C29','B24','B27','D1','D3','D5','D6','D7','D10','D11','D17','D19','C6','C20','C21','C26','C12','C5'):
    DEP.setdefault(k,set()).update({'C0':{'A16'},'C7':{'A17'},'C27':{'A32'},'C29':{'A29'},'B24':{'A38'},'B27':{'A6'},'D1':{'A19'},'D3':{'A33'},'D5':{'A11'},'D6':{'B3'},'D7':{'B14'},'D10':{'A12','A4'},'D11':{'A12','B23'},'D17':{'A29'},'D19':{'A33','A35'},'C6':{'B3'},'C20':{'B15'},'C21':{'B5','B6'},'C26':{'A12'},'C12':{'A26'},'C5':{'A26'}}[k])
DEP.setdefault('C9',set()).add('A26'); DEP.setdefault('C30',set()).add('B19'); DEP.setdefault('D8',set()).add('A8')
WALK={'A41','B36','C32','C33','D20'}  # 走查与故障用例各段走各段的，不算倒置
SOFT={('B23','2.2'),('D1','6.1')}
for k,ds in DEP.items():
    if k in WALK: continue
    for sid in where[k]:
        b=before(sid)
        for d in ds:
            if not (where[d]&b) and (k,sid) not in ORDER_OK and (k,sid) not in SOFT: err.append(f'先后倒了：{sid} 的 {k} 要 {d}，它在 {where[d]}')
def schedule(lanes,key):
    end={}; start={}; todo={k:list(v) for k,v in lanes.items()}; t={k:0 for k in lanes}
    while any(todo.values()):
        moved=False
        for k,v in todo.items():
            if v and all(d in end for d in by[v[0]]['deps']):
                x=v.pop(0); st=max([t[k]]+[end[d] for d in by[x]['deps']]); start[x]=st; end[x]=t[k]=st+by[x][key]; moved=True
        if not moved: err.append('排不下去：依赖成环'); break
    return start,end
one=['2.1','1.1','1.2','1.3','2.2','3.1','4.1','5.1','5.2','6.1','6.2','6.3','6.4']
S1,E1=schedule({'甲':one},'hours'); S2,E2=schedule(LANES,'hours'); W1=schedule({'甲':one},'wall')[1]; W2=schedule(LANES,'wall')[1]
for E,k in ((E1,1),(E2,1),(W1,WALLX),(W2,WALLX)): E['收尾']=max(E[d] for d in FINAL['deps'])+FINAL['hours']*k
tot=sum(s['lines'] for s in SEGS)
out=dict(total=tot,hours=round(tot/RATE),wall1=round(max(W1.values())),wall2=round(max(W2.values())),hours2=round(max(E2.values()),1),start=S2,end=E2,errors=err)

NAME={'watch':'看着它干','attach':'随挂随换','view':'装上就能看','mention':'指给它','crew':'三路一起做','vault':'知识库'}
def rng(xs):
    g=collections.defaultdict(list)
    for x in xs:
        m=re.match(r'([a-z]+)(\.?)(\d+)',x); g[(m[1],m[2])].append(int(m[3]))
    o=[]
    for (k,d),v in g.items():
        v.sort(); parts=[]; i=0
        while i<len(v):
            j=i
            while j+1<len(v) and v[j+1]==v[j]+1: j+=1
            parts.append(str(v[i]) if i==j else f'{v[i]}、{v[j]}' if j==i+1 else f'{v[i]} 到 {v[j]}'); i=j+1
        o.append(f"`{k}` 第 {'、'.join(parts)} "+('条「没画」' if d else '步'))
    return '，'.join(o)
def runs():
    for r in RUNS:
        ss=[s for s in SEGS if s['run']==r['id']]; yield r,ss,round(sum(s['lines'] for s in ss)/RATE,1),sum(s['human'][0] for s in ss)

lo=lambda x: x*RATE/LOW
hi=lambda x: x*RATE/HIGH
def span(x,step=1): return f'{round(lo(x)/step)*step} 到 {round(hi(x)/step)*step}'
def days(x): return f'{lo(x)/24:.1f} 到 {hi(x)/24:.1f} 天'
MILE=[('1.1','能在对话旁边翻项目文件'),('1.3','能和它一起改，你存了它就知道'),('2.2','一个会话能带几个项目'),('3.1','说一句就能看新格式'),('4.1','打 @ 就指给它'),('5.2','几路自动合，事后能退'),('6.2','知识库改名不断链'),('收尾','六段全部走通')]
ASK=[
 ('两条道同时做，每条道一张卡','两条道同时最多两个会话在做，每条道一份 spec、一份 plan，做完一段进一次轨道。只走一条道也行，总时长约翻一倍。','开工前'),
 ('三个私有仓库一次点名','第一个你已经点过头。`omne-obsidian-vault-plugin` 与 `omne-file-drive-plugin` 也一起准许建仓库、推代码、发版本，做到第 6 程就不用停下来问。造发行版的机器还要能读这三个仓库。','3.1 之前'),
 ('有没有一台 Mac 可用','1.2 要改 Mac 上写文件的原生代码。没有 Mac 验，这部分就保留旧写法，写明 Mac 上还不防互相盖，不换没验过的。','1.2 之前'),
 ('每段做完要不要换到你在用的本机服务上','建议每段合入后我先问一句再换。不换也能用隔离的一套给你看，只是你平时用不到。','1.1 做完时'),
]
def md():
    L=[]; A=L.append; sec=out['wall2']; one_=out['wall1']
    A('## 目标\n\n人和 agent 在同一个应用里一起看、一起改工作区里的文件；一个会话随时挂几个工作区，随时把文件指给 agent；几路 agent 各改各的，由系统来合，人只在事后看与退回；官方发行只带文件与代码视图，别的看法靠装 Plugin。\n')
    A('做到什么样，以六段演示为准：只许比它好，不许比它退步。设计已由负责人认可并合进轨道（PR #2600）。\n')
    A(f'## 怎样分\n\n**六段演示就是六程，走通一段才算完一程。** 一程分一到三段，共 {len(SEGS)} 段，每段都多一样当天用得上的东西，各自进一次轨道。底层的活跟着第一个用到它的能力走，没有一段只做底座。\n')
    A('| 程 | 你得到什么 | 演示 | 段 | 实做小时 |\n| --- | --- | --- | --- | --- |')
    for r,ss,hh,m in runs(): A(f"| {r['id']} {r['name']} | {r['gets']} | `{r['demo']}` | {'、'.join(x['id'] for x in ss)} | {span(hh)} |")
    A(f"| 收尾 | {FINAL['text']} | 全部 | | 约 {FINAL['hours']:g} |")
    A(f"\n合计约 {tot/10000:.1f} 万行源码与用例，实做按中位产出约 {out['hours']+FINAL['hours']:.0f} 小时，{span(out['hours']+FINAL['hours'],5)} 小时都算正常。\n\n## 次序\n")
    for k,v in LANES.items(): A(f"- **{k}道：** {' → '.join(x+' '+by[x]['name'] for x in v)}")
    A(f"\n| 走法 | 从开工到六段全部走通（机器连着跑） |\n| --- | --- |\n| 两条道 | 中位约 {sec} 小时，{days(sec)} |\n| 一条道 | 中位约 {one_} 小时，{days(one_)} |\n\n这里含开工准备、检查与合入，不含等在途的卡和等人。最长的一条链是甲道再加收尾，只能一段接一段做，所以开第三条道一小时也省不下。\n")
    A('两条道、中位速度时，各样东西大约在开工后多久到手：\n\n| 到手的 | 段 | 开工后 |\n| --- | --- | --- |')
    for i,t in sorted(MILE,key=lambda m:W2[m[0]]): A(f'| {t} | {i} | 第 {int(W2[i]//24)+1} 天（约 {round(W2[i])} 小时） |')
    A('\n**做与验。** 段末由做的会话先把演示整段走完并录屏，再进轨道，不停下来等人；人随时上手，只需亲手做一两步。打回的插进下一段最前面先修。\n\n## 各段\n')
    for r,ss,hh,m in runs():
        A(f"### 第 {r['id']} 程 {r['name']}\n")
        for x in ss:
            A(f"#### {x['id']} {x['name']}（约 {x['hours']:.0f} 小时）\n\n{x['gets']}。\n")
            for t in x['todo']: A(f'- [ ] {t}')
            v=([rng(x['steps'])] if x['steps'] else [])+([rng(x['undrawn'])] if x['undrawn'] else [])+x.get('extra_acc',[])
            A(f"\n- **算过：** {'；'.join(v)}。在打好的包、真模型、缺省设置、全新租户上走，录屏。" + (f"第 1 程原 spec 的 {'、'.join(x['c'])}。" if x['c'] else ''))
            A(f"- **守住：** {'、'.join(x['inv'].split())}" + (f"；模型 {x['models']} 末尾列的检查在这里建" if x['models'] else ''))
            A(f"- **等什么：** {'、'.join(x['deps']) or '不等谁'}" + (f"；{x['soft']}" if x.get('soft') else '') + (f"。圈外：{x['ext']}" if x['ext'] else ''))
            A('- **开工先验：** '+'；'.join(x['probes'])); A(f"- **做不完先砍：** {x['cut']}")
            if x.get('mid'): A(f"- **这一段做完时还差：** {x['mid']}")
            A(f"- **人怎么验：** {x['human'][1]}，估约 {x['human'][0]} 分钟\n")
    A(f"### 收尾\n\n等 {'、'.join(FINAL['deps'])} 都进了轨道。{FINAL['text']}。人挑几步重看，估约 {FINAL['human']} 分钟。\n")
    A('## 要负责人定的\n\n| 定什么 | 建议与不答时 | 最晚 |\n| --- | --- | --- |')
    for x,y,z in ASK: A(f'| {x} | {y} | {z} |')
    A('\n## 开工之前要补的规格\n\n盘代码时发现规格有几处没写到，由设计会话补完再开那一段。\n\n| 最晚在哪段之前 | 要补什么 |\n| --- | --- |')
    for x,y in SPEC_FIX: A(f'| {x} | {y} |')
    A('\n## 圈外挡路的\n\n没人在修、又挡着演示的几处并进本线，当那一段的头一件活，工时已算进去：#2595（3.1）、#2225 与 #1982（5.1）、#2601（5.2）。别的只等或对齐：\n\n| 段 | 等什么 |\n| --- | --- |')
    for x in SEGS:
        if x['ext']: A(f"| {x['id']} {x['name']} | {x['ext']} |")
    A('\n在途的卡没合入时，先做同一段里不碰那批文件的活；都做完还没等到，就跳到本道下一段的开工先验。\n\n## 工时怎样算的\n')
    A(f"- 拿规格逐节对现有代码，盘出 {len(item)} 件活，再加走查与要并进来的修复，约 {tot} 行源码与用例。多数按仓库里的同类实现估；`@` 的搜索、输入框里的枚、「文件」页签里几个根没有同类可比，把握最小。单件可能差三到五成。")
    A(f"- 同一口径重量了近一个月 10 个跨服务端与界面的大交付：中位每小时 {RATE} 行，中间一半在 {HIGH} 到 {LOW} 之间。上面的范围就是这么来的。日程另乘 {WALLX}，是从实做到合入的历史倍数。")
    A('- 1.1 与 2.1 做完就用实际用时校准后面全部的数，写回这张卡。')
    A('- 第 1 程卡上原写的 12 小时偏低。那一程按盘出来的量要 30 小时以上，所以拆成了现在的第 1 程与第 3 程。\n\n## 有没有漏\n')
    A(f"脚本核对，漏一条、重一条或先后倒了就报错：{len(item)} 件活都归了段（其中 {len(SPLIT)-1} 件拆在两段以上）；演示 {len(steps)} 步与「演示没画、同样要过的」{len(und)} 条、新增与改动的不变式 {len(inv)} 条各有唯一的段；活与活之间 {sum(map(len,DEP.values()))} 条依赖，没有一条要等后面的段，{len(ORDER_OK)} 处拆开做的写明了怎样拆：\n")
    for (k,sid),t in ORDER_OK.items(): A(f'- {sid}：{t}')
    A(''); return '\n'.join(L)
if __name__=='__main__':
    for s in SEGS: print(s['id'],s['name'],s['lines'],'行',s['hours'],'h | 起',round(S2.get(s['id'],-1),1),'止',round(E2.get(s['id'],-1),1),'| 人',s['human'][0])
    print({k:v for k,v in out.items() if k not in('start','end')}); print(len(item),len(steps),len(und),len(inv),'依赖条数',sum(map(len,DEP.values())),'没对上的',unmatched)
    if err: sys.exit(1)
    open(T+'roadmap.md','w').write('# 路线图：工作区系统性升级\n\n'+md()); print('写好',len(md()))
