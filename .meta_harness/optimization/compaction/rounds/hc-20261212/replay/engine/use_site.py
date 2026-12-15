"""Look backwards from already visible uses. No future query, labels or quote resolution service."""
from collections import Counter, defaultdict
from math import log
import re
import unicodedata

import prefix_evidence as proof
import r11
import r16
import sections

FENCE = re.compile(r'^[ \t]*(~{3,}|' + chr(96) + r'{3,})(.*)$')
SENTENCE = re.compile(r'[。！？]+|[.!?]+(?=\s|$)')
WORD = re.compile(r'[\u3400-\u9fff]+|[^\W\d_][\w-]*')
VERSION = re.compile(r'(?<![a-z0-9])(?:v(?:ersion)?\.?\s*|版本\s*)(\d+(?:\.\d+)*)',re.I)
COMMON = frozenset("this that those these later about their then them where have with from would could should there which when after your into before other used only same using more some will than what were also they does been please".split())


def norm(t):
    return ' '.join(unicodedata.normalize('NFKC',t).casefold().split())


def clauses(text, join_conditions=True):
    """Only contiguous prose outside fenced regions. Incomplete/unmatched fences fail closed."""
    lines=[]
    opened=None
    for line in proof.LINES.finditer(text):
        s=line.group()
        fence=FENCE.fullmatch(s)
        if opened:
            if fence and fence[1].startswith(opened) and not fence[2].strip():
                opened=None
            continue
        if fence:
            opened=fence[1]
            continue
        if (chr(96)*3 in s or '~~~' in s):
            return
        if s.startswith(('    ','\t')) or not s.strip() or proof.DANGER.search(s):
            continue
        begin=line.start()
        for end in [p.end() for p in SENTENCE.finditer(text,begin,line.end())]+[line.end()]:
            part=text[begin:end]
            if part.strip():
                lines.append((begin+len(part)-len(part.lstrip()),end))
            begin=end
    if opened:
        return
    merged=[]
    for start,end in lines:
        if merged and join_conditions:
            a,b=merged[-1]
            if not text[b:start].strip() and (sections.CONTINUATION.match(text[start:end]) or
                    text[a:b].rstrip().endswith((':','：',',','，'))):
                merged[-1]=(a,end)
                continue
        merged.append((start,end))
    yield from merged


def terms(t):
    # A pair must not be two overlapping bigrams of a single three-character string.
    spans={}
    for m in WORD.finditer(t):
        w=m.group()
        if '\u3400'<=w[0]<='\u9fff':
            for i in range(len(w)-1):
                spans.setdefault(w[i:i+2],(m.start()+i,m.start()+i+2))
        elif 4<=len(w)<=48 and w not in COMMON:
            spans.setdefault(w,m.span())
    return spans


def disjoint(x,y):
    return x[1]<=y[0] or y[1]<=x[0]


def select(history,view,free,method):
    """Use the R26 local allowance, then require R26's independent full count and pending preview."""
    if method not in ('local','global'):
        raise ValueError('unknown use-site selector')
    slots=int(free*2.0)-len(proof.NOTICE.encode())-18
    if slots<32:
        return []
    raw=set(view['retained'])
    prior=view['metadata']['evidence']['passages']
    excluded=raw|{p['index'] for p in prior}
    visible=norm(view['summary']+'\n'+'\n'.join(r16.text(history[i]) for i in sorted(raw)))
    # Strip the rendered quotation area. Repeated summary prose counts as one use, never as a user.
    body=view['summary']
    for name in ('Historical prefix excerpts.', 'Later episode excerpts.', 'Additional historical excerpts.'):
        body=body.split('\n\n'+name+' U=user at that time,',1)[0]
    uses=[]
    df=Counter()
    seen=set()
    pool=[]
    def collect(t,i,role):
        for a,b in clauses(t, join_conditions=i not in raw and role!='summary'):
            original=t[a:b]
            s=norm(original)
            if len(original.encode())>1160:
                continue
            tokens=terms(s)
            if len(tokens)<2:
                continue
            if s not in seen:
                seen.add(s)
                df.update(tokens.keys())
            versions=frozenset(VERSION.findall(s))
            if i in raw or role=='summary':
                uses.append((i,s,tokens,versions))
            elif i not in excluded and s not in visible and not proof.DANGER.search(original):
                q=r11.Passage(i,role,a,b,original,frozenset(),frozenset())
                cost=len(proof.compact(q).encode())+1
                if cost<=slots and len(versions)<=1:
                    pool.append((q,s,tokens,versions,cost))
    for i,row in enumerate(history):
        if row['role'] in ('user','assistant') and not row.get('tool_calls'):
            collect(r16.text(row),i,row['role'])
    collect(body,len(history),'summary')
    if not uses or not pool:
        return []
    rare={w:log(1+len(seen)/n) for w,n in df.items() if 2<=n<=max(4,len(seen)//8)}
    inverted=defaultdict(list)
    nodes={}
    for i,s,tokens,versions in uses:
        if len(versions)>1:
            continue
        if s not in nodes:
            for w in tokens.keys() & rare.keys():
                inverted[w].append(s)
        nodes[s]=(i,tokens,versions)
    visible_terms=set(terms(visible))
    candidates=[]
    for q,s,tokens,versions,cost in pool:
        novel=tokens.keys()-visible_terms
        if not novel and not sections.QUALIFIER.search(q.text):
            continue
        links=defaultdict(set)
        keys=sorted(tokens.keys() & inverted.keys(),key=lambda w:(-rare[w],w))[:20]
        for w in keys:
            for clause in inverted[w]:
                index,other,v=nodes[clause]
                if index>q.index and (not versions or not v or versions==v):
                    links[w].add(clause)
        best=None
        for j,x in enumerate(keys):
            if not links[x]:
                continue
            for y in keys[j+1:]:
                if not links[y] or not disjoint(tokens[x],tokens[y]):
                    continue
                both=[c for c in links[x]&links[y] if disjoint(nodes[c][1][x],nodes[c][1][y])]
                if method=='local' and not both:
                    continue
                # Repetition of one identical sentence, even across different messages, counts once.
                repeat=min(3,len({nodes[c][0] for c in both})) if method=='local' else min(3,len(links[x]),len(links[y]))
                score=(rare[x]+rare[y])*(1+0.14*max(0,repeat-1))
                if best is None or score>best[0]:
                    best=(score,(x,y))
        if not best:
            continue
        user=q.role=='user'
        correction=user and bool(r16.CHANGE.search(q.text) or sections.QUALIFIER.search(q.text))
        strength=best[0]*(1+0.1*min(5,len(novel))+0.2*user+0.5*correction)
        candidates.append((best[1],correction,strength/(cost+80)**.45,q.index,q.start,q,cost,s))
    # For a competing pair prefer a later explicit user correction, otherwise its first definition.
    by_pair={}
    for row in candidates:
        key,correction,_,i,_,q,cost,_=row
        if key not in by_pair or correction:
            by_pair[key]=row
    out=[]
    used=set()
    texts=set()
    for _,_,_,i,_,q,cost,s in sorted(by_pair.values(),key=lambda r:(-r[2],r[3],r[4])):
        if i not in used and s not in texts and cost<=slots:
            out.append(q)
            used.add(i)
            texts.add(s)
            slots-=cost
            if len(out)>=6:
                break
    return out
