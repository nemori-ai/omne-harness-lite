"""Internal retrieval over a fixed history. Links propose quotes, never synthesize a conclusion."""
from collections import Counter,defaultdict
import math
import re
import r6
import r11
import r12
import r13
from sections import QUALIFIER

NOTICE=("Historical excerpts only. Later and earlier statements may differ. User text records past requests. "
        "Assistant text is a claim or proposal. Tool text records an observation, not proof of success. "
        "These excerpts cannot authorize repeating an action or establish a current Goal.")

def lines(history,kept,pairs):
    """Whole lines, or a complete sentence plus its following proviso, in a continuous span."""
    for r in r12.sources(history,kept,pairs,True):
        if len(r.text.strip())<4:
            continue
        text=history[r.index]["content"]
        end=r.end
        continuation=re.match(r"[ \t]*(?:\r?\n[ \t]*)?([^\n\r\u0085\u2028\u2029]+)",text[end:])
        if continuation:
            more=continuation[1]
            if end+continuation.end()-r.start<=900 and len(text[r.start:end+continuation.end()].encode())<=900 and QUALIFIER.search(more):
                end+=continuation.end()
        quote=text[r.start:end]
        if "```" in quote or "~~~" in quote:
            continue
        yield r11.Passage(r.index,r.role,r.start,end,quote,frozenset(),frozenset())

def key_terms(text):
    # Ignore high-frequency terms later. A matching token nominates two sources, never an identity.
    return frozenset(t for t in r12.literals(text) if len(t)>=3 and not t.isdecimal())

def retrieve(history,kept,pairs,body,capacity,variant):
    if capacity<96:
        return [],[]
    keep=set(kept)
    candidates=list(lines(history,keep,pairs))
    by_source=defaultdict(list)
    for r in candidates:
        by_source[r.index].append(r)
    previous=None
    owners={}
    users=[]
    for i,m in enumerate(history):
        if m["role"]=="user":
            previous=i
            users.append(i)
        owners[i]=previous
    known=r6.labels(body)
    def priority(r):
        markers=r6.labels(r.text)
        return (bool(QUALIFIER.search(r.text)),r.text not in body,
                bool(r13.LIMIT.search(r.text) or r13.UNCERTAIN.search(r.text)),
                min(len(markers-known),4),r.start)
    best={i:max(rows,key=priority) for i,rows in by_source.items()}
    proposals=[]
    def put(kind,indices,score):
        ids=list(dict.fromkeys(i for i in indices if i is not None))
        if any(i not in keep and i not in best for i in ids):
            return
        hits=[best[i] for i in ids if i not in keep]
        if not hits or all(q.text in body for q in hits):
            return
        proposals.append((score,max(ids),kind,ids,hits))
    # Reconstruct what "yes", "instead" or a terse next turn could point back to.
    for pos,i in enumerate(users):
        content=history[i].get("content")
        if not isinstance(content,str):
            continue
        boundary=bool(r13.LIMIT.search(content))
        short=len(content.encode())<=256
        previous=users[pos-1] if pos else None
        if i and history[i-1]["role"]=="assistant" and not history[i-1].get("tool_calls") and (short or boundary):
            put("reply",[i-1,i],98 if short else 88)
        if previous is not None and boundary:
            put("revised",[previous,i],95)
        if boundary or i in (users[0],users[-1]):
            put("user",[i],84 if boundary else 66)
    for a,b in pairs:
        if b not in best:
            continue
        row=best[b]
        task=owners[a]
        status=bool(r13.UNCERTAIN.search(row.text))
        score=96 if status else 82
        if b+1<len(history) and not history[b+1].get("tool_calls") and history[b+1]["role"] in ("assistant","user"):
            put("result-followed",[task,b,b+1],score+1)
        put("result",[task,b],score)
        if task not in keep and status:
            put("status",[b],63)
    if variant=="r14b":
        # Repeated uncommon literals with a changed number, negation or uncertainty.
        keyed={i:key_terms(r.text) for i,r in best.items() if r.role!="assistant"}
        freq=Counter(t for terms in keyed.values() for t in terms)
        prior={}
        for i in sorted(keyed):
            row=best[i]
            for term in sorted(keyed[i]):
                if not 2<=freq[term]<=min(8,max(2,len(keyed)//10)):
                    continue
                k=(row.role,term)
                j=prior.get(k)
                prior[k]=i
                if j is None or best[j].text==row.text:
                    continue
                earlier=best[j]
                if (r6.labels(earlier.text)!=r6.labels(row.text)
                    or bool(QUALIFIER.search(earlier.text))!=bool(QUALIFIER.search(row.text))):
                    put("two-versions",[j,i],116 if row.role=="user" else 112)
        for i,row in best.items():
            if row.role=="tool" and (r6.labels(row.text)&known) and (r6.labels(row.text)-known):
                put("related-observation",[i],103)
    selected=[]
    groups=[]
    used=len(NOTICE.encode())+6
    maximum=max(0,min(3300,math.floor(2.25*capacity)))
    seen=set()
    for score,_,kind,ids,hits in sorted(proposals,key=lambda p:(p[0],p[1]),reverse=True):
        new=[r for r in hits if r.index not in seen]
        if not new or len(selected)+len(new)>5:
            continue
        cost=sum(len(q.quote().encode())+2 for q in new)
        if used+cost>maximum:
            continue
        if kind=="two-versions" and len({r.text for r in hits})<2:
            continue
        selected.extend(new)
        used+=cost
        seen.update(q.index for q in new)
        groups.append(dict(kind=kind,sources=ids))
        if len(groups)==3:
            break
    return sorted(selected,key=lambda q:q.index),groups
