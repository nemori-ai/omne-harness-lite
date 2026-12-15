"""Choose new literal evidence from sources absent in the complete handoff. No score inputs."""
from __future__ import annotations
from dataclasses import dataclass
from collections import defaultdict,Counter
import re
import unicodedata
import r11,r13,r16,r17
import prefix_evidence as proof
import episodes_v2 as episodes

NUM=re.compile(r'(?:[<>]=?|≤|≥|[$¥€￥])?[-+]?\d+(?:[.,:/-]\d+)*(?:\s?(?:%|％|usd|cny|jpy|days?|hours?|months?|mg|kg|ml|mm|km|gb|mb|kb|元|天|周|年|分|次|份|岁|小时|分钟|公斤|毫升|毫克))?',re.I)
KEY=re.compile(r"(?:https?://[^\s<>\]\[()]{4,160}|\b[a-z0-9_.-]+\.[a-z]{2,8}\b|\b[a-z][a-z0-9]+[-_:/][a-z0-9_./-]{2,80})",re.I)
CHOICE=re.compile(r"\b(?:decided|chose|instead|agreed|rejected|selected|approved|recommend|avoid|accept|preference|prefer|prohibit|latest|conflict|replaced)\b|同意|决定|改为|改成|选用|选择|采用|去掉|舍弃|保留|确认|不再|不同意|没有|暂停|暂缓|不许|不要|撤销|替换|仍需|不能",re.I)

def normalize(t):
    return unicodedata.normalize('NFKC',t).casefold()
def atoms(t):
    return {normalize(x.group()) for pat in (NUM,KEY) for x in pat.finditer(t)}
def features(t):
    words=set(re.findall(r"[a-z][a-z0-9_.-]{3,48}",normalize(t)))
    for frag in re.findall(r'[\u3400-\u9fff]{2,}',t):
        words.update(frag[k:k+2] for k in range(len(frag)-1))
    return words

@dataclass(frozen=True)
class Item:
    q:r11.Passage
    score:int
    cost:int
    terms:frozenset
    values:frozenset
    risk:bool
    owner:int|None

def source_candidates(history,result,branch):
    prior=result['metadata']['evidence']['passages']
    visible=set(result['retained'])
    seen=visible|{p['index'] for p in prior}
    material=normalize(result['summary']+'\n'+'\n'.join(r16.text(history[i]) for i in sorted(visible)))
    old=atoms(material)
    known=features(material)
    owners=r16.owners(history)
    high=branch=='r23b'
    rows=[]
    for i,m in enumerate(history):
        if i in seen or m.get('tool_calls'):continue
        t=r16.text(m)
        best=[]
        for a,b,structured in proof.source_spans(t,m['role']):
            raw=t[a:b]
            size=len(raw.encode())
            if not 8<=size<=1160 or proof.DANGER.search(raw) or normalize(raw) in material:continue
            keys=atoms(raw)
            missing=keys-old
            terms=features(raw)
            user=m['role']=='user'
            exact_key=bool(KEY.search(raw))
            hard=bool(r13.LIMIT.search(raw))
            uncertain=bool(r13.UNCERTAIN.search(raw))
            next_state=bool(r16.STATE.search(raw))
            revision=bool(CHOICE.search(raw) or episodes.REVISE.search(raw))
            obj=bool(r16.OBJECT.search(raw))
            criterion=bool(r17.GOAL.search(raw))
            # New numbers without a surrounding decision or object are weak cues.
            if not any((missing,hard,uncertain,next_state,revision,obj,criterion,structured)):continue
            overlap=len(known&terms)
            gap=len(terms-known)
            if not gap and not missing and not (hard or uncertain or revision):continue
            if high:
                score=14*uncertain+13*revision+10*hard+7*next_state+8*criterion+7*user+3*min(overlap,3)+4*min(len(missing),2)
            else:
                score=(9*min(4,len(missing))+9*exact_key+6*obj+6*revision+5*uncertain+
                       3*next_state+4*criterion+6*hard+3*user+3*int(structured)+min(gap,5))
            q=r11.Passage(i,m['role'],a,b,raw,frozenset(),frozenset())
            cost=len(proof.compact(q).encode())+1
            candidate=Item(q,score,cost,frozenset(terms),frozenset(missing),uncertain or revision or hard or criterion,owners[i])
            best.append(candidate)
        rows.extend(sorted(best,key=lambda q:(q.score/(110+q.cost)**.34,q.q.start),reverse=True)[:3])
    return rows,seen

def bundles(history,result,branch,room):
    rows,seen=source_candidates(history,result,branch)
    if not rows:return []
    groups=[]
    if branch=='r23a':
        for item in rows:
            groups.append((item.score,[item]))
    else:
        by_index=defaultdict(list)
        prior={}
        by_term=Counter(t for row in rows for t in row.terms)
        for item in sorted(rows,key=lambda x:(x.q.index,x.q.start)):
            i=item.q.index
            candidates=set()
            if item.owner is not None and item.owner!=i:
                candidates.update(by_index[item.owner][:2])
            if item.q.role=='user' and i and history[i-1]['role']=='assistant':
                candidates.update(by_index[i-1][:1])
            overlap={t for t in item.terms if 2<=by_term[t]<=6}
            candidates.update(prior[t] for t in overlap if t in prior and prior[t].q.index<i)
            for t in overlap:prior[t]=item
            by_index[i].append(item)
            if item.risk:
                for alt in sorted(candidates,key=lambda x:(len(x.terms&item.terms),x.score,x.q.index,x.q.start),reverse=True)[:3]:
                    if alt.q.index==i or alt.q.text==item.q.text:continue
                    if alt.owner!=item.owner and len(alt.terms&item.terms)<2 and alt.q.index!=i-1:continue
                    score=item.score+alt.score+18+6*min(3,len(item.terms&alt.terms))
                    groups.append((score,[alt,item]))
            if item.risk and (item.owner in seen or item.q.role=='user' or i-1 in seen):
                groups.append((item.score,[item]))
    byte_limit=int(room*2.18)-len(proof.NOTICE.encode())-16
    out=[]
    used=set()
    phrases=set()
    covered=set()
    turns=set()
    # Group selection is monotone. No original text or better-ranked proposal is removed for a later one.
    for _ in range(12):
        best=None
        for score,group in groups:
            ids={e.q.index for e in group}
            texts={e.q.text for e in group}
            expense=sum(e.cost for e in group)
            if expense>byte_limit or ids&used or texts&phrases or len(ids)+len(used)>12:continue
            values=set().union(*(e.values for e in group))
            novelty=score-5*min(4,len(values&covered))+6*(group[-1].owner not in turns)
            rank=(novelty/(80+expense)**.49,group[-1].q.index,group[-1].q.start,group[0].q.index,group[0].q.start)
            if best is None or rank>best[0]:
                best=(rank,group,expense,ids,texts,values)
        if best is None:break
        _,selected,cost,ids,texts,values=best
        byte_limit-=cost
        used.update(ids)
        phrases.update(texts)
        covered.update(values)
        turns.add(selected[-1].owner)
        out.append([q.q for q in selected])
    return out
