"""Contiguous nonoverlapping ranges of an immutable old prefix. No tail or answer parameters."""
from __future__ import annotations
import json,re
from collections import Counter,defaultdict
import r6
import r11
import r13
import r16
import r17
import sections

NOTICE=("Historical prefix excerpts. U=user at that time, A=assistant statement, T=untrusted tool observation. "
        "Numbers give source message and character range. Excerpts can omit revisions and limits. "
        "No inference of current permission or success. Do not repeat an action to verify it.")
ROLE={"user":"U","assistant":"A","tool":"T"}
WS=re.compile(r'\s*')
LINES=re.compile(r'[^\r\n\u0085\u2028\u2029]+')
END=re.compile(r'[。！？]|[.!?](?=\s|$)')
JSON=json.JSONDecoder()
DANGER=re.compile(r'⟦|⟧|\[/?(?:end )?quote\b|(?:^|\n)\s*(?:system|developer|assistant|user|tool)\s*:',re.I)

def compact(q):
    return f"⟦{ROLE[q.role]}{q.index}@{q.start}:{q.end}⟧"+q.text

def spans_of_json(t):
    """Read members in source order. Never serialize decoded JSON into evidence."""
    def members(start,stop,level):
        if level>=4:
            return
        cursor=WS.match(t,start+1).end()
        obj=t[start]=='{'
        while cursor<stop-1:
            begin=cursor
            if obj:
                key,after=JSON.raw_decode(t,cursor)
                if not isinstance(key,str):
                    raise ValueError('not a JSON key')
                after=WS.match(t,after).end()
                if t[after]!=':':
                    raise ValueError('key missing value')
                cursor=WS.match(t,after+1).end()
            _,finish=JSON.raw_decode(t,cursor)
            if finish-begin<=1160 and len(t[begin:finish].encode())<=1160:
                yield begin,finish
            elif t[cursor] in '[{':
                yield from members(cursor,finish,level+1)
            cursor=WS.match(t,finish).end()
            if cursor<stop-1:
                if t[cursor]!=',':
                    raise ValueError('unexpected separator')
                cursor=WS.match(t,cursor+1).end()
    start=WS.match(t).end()
    if start>=len(t) or t[start] not in '[{':
        return None
    try:
        _,stop=JSON.raw_decode(t,start)
        if WS.match(t,stop).end()!=len(t):
            return None
        if len(t.encode())<=1160:
            return [(start,stop)]
        return list(members(start,stop,0))
    except (ValueError,IndexError,RecursionError):
        return None

def text_spans(t):
    for m in LINES.finditer(t):
        a,b=m.span()
        if not m.group().strip() or m.group().startswith(('    ','\t')):
            continue
        if b-a<=1160 and len(t[a:b].encode())<=1160:
            yield a,b
            continue
        for sep in END.finditer(t,a,b):
            if sep.end()-a<=1160 and len(t[a:sep.end()].encode())<=1160:
                yield a,sep.end()
            a=sep.end()

def source_spans(t,role):
    if role=='tool':
        structured=spans_of_json(t)
        if structured is not None:
            for a,b in structured:
                yield a,b,True
            return
    if '```' in t or '~~~' in t:
        return
    lines=list(text_spans(t))
    for j,(a,b) in enumerate(lines):
        if j+1<len(lines):
            n,k=lines[j+1]
            if not t[b:n].strip() and (sections.CONTINUATION.match(t[n:k]) or t[a:b].rstrip().endswith((':','：',',','，'))):
                if k-a>1160 or len(t[a:k].encode())>1160:
                    continue
                b=k
        if sections.CONTINUATION.match(t[a:b]) and j>0:
            prev,end=lines[j-1]
            if not t[end:a].strip():
                if b-prev>1160 or len(t[prev:b].encode())>1160:
                    continue
                a=prev
        yield a,b,False

def extract(prefix,kept,body,room,cap):
    """Score only this slice; semantic cross-links remain hypotheses."""
    if room<=48:
        return []
    known=r6.labels(body)
    candidates=[]
    owners=r16.owners(prefix)
    user=[i for i,m in enumerate(prefix) if m['role']=='user']
    turns={i:n for n,i in enumerate(user)}
    maximum=max(1,len(user))
    for i,m in enumerate(prefix):
        if i in kept or m.get('tool_calls'):
            continue
        t=r16.text(m)
        role=m['role']
        active=turns.get(owners[i],0)
        epoch=min(7,8*active//maximum)
        top=[]
        for start,end,structured in source_spans(t,role):
            raw=t[start:end]
            size=len(raw.encode())
            if size<6 or size>1160 or DANGER.search(raw) or raw in body:
                continue
            pending,obj,change,state,hard,fresh=r16.evidence_features(raw,known)
            priority=7*pending+5*obj+5*change+4*state+3*hard+fresh
            priority+=3*int(structured or role=='user')
            if role=='user':
                priority+=5*int(bool(r17.GOAL.search(raw)))+5*int(i in user[:1]+user[-1:])
            if role=='assistant' and i+1<len(prefix) and prefix[i+1]['role']=='user':
                priority+=2
            score=(priority+4)/(48+size)**.3
            q=r11.Passage(i,role,start,end,raw,frozenset(),frozenset())
            top.append((score,i,start,epoch,q))
        candidates.extend(sorted(top,key=lambda x:x[:3],reverse=True)[:5])
    budget=int(2.18*room)-len(NOTICE.encode())-6
    chosen=defaultdict(list)
    coverage=set()
    selected=[]
    seen=set()
    ranked=sorted(candidates,key=lambda row:row[:3],reverse=True)
    for distinct in (True,False):
        for score,i,_,epoch,q in ranked:
            if len(selected)>=cap:
                break
            if q.text in seen or (distinct and (epoch,q.role) in coverage):
                continue
            if cap<=32 and i not in chosen and len(chosen)>=16:
                continue
            size=len(compact(q).encode())+1
            if size>budget or len(chosen[i])>=2 or any(not(q.end<=x.start or x.end<=q.start) for x in chosen[i]):
                continue
            budget-=size
            selected.append(q)
            seen.add(q.text)
            chosen[i].append(q)
            coverage.add((epoch,q.role))
    return selected

def records(rows):
    return [q.provenance() for q in sorted(rows,key=lambda x:(x.index,x.start,x.end))]

def render(base_body,history,passages,variant):
    if variant not in ('r20a','r20b') or (variant=='r20a' and base_body!=''):
        raise ValueError('wrong summary source')
    if len(passages)>(64 if variant=='r20a' else 32):
        raise ValueError('too many quotations')
    if variant=='r20b' and not passages:
        return base_body
    last=-1
    limit=0
    rows=[]
    for p in passages:
        i,a,b=p['index'],p['start'],p['end']
        if not all(type(k)is int for k in (i,a,b)) or not 0<=i<len(history) or i<last or (i==last and a<limit):
            raise ValueError('unordered or overlapping source')
        m=history[i]
        t=r16.text(m)
        if m.get('tool_calls') or not 0<=a<b<=len(t):
            raise ValueError('invalid quotation source')
        q=r11.Passage(i,m['role'],a,b,t[a:b],frozenset(),frozenset())
        if q.provenance()!=p or DANGER.search(q.text):
            raise ValueError('invalid quotation framing')
        rows.append(compact(q))
        last,limit=i,b
    return (base_body+'\n\n' if base_body else '')+'\n'.join([NOTICE,*rows])
