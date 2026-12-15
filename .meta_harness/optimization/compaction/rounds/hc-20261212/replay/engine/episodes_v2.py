"""Prospective prefix segmentation. Boundaries depend only on the frozen request, never on future probes."""
from __future__ import annotations
import math
import re
from retention import units
import r13
import r15
import r16

NEW=re.compile(r'\b(?:new (?:topic|task|question|project)|another (?:question|task|issue)|separately|next task|switch to|move on|different subject|in addition|before we continue|unrelated|by the way)\b|换个|另一(?:个|项)|接下来|另有|另外|还有一件|新任务|新问题|新话题|顺便|下一项|重新开始|除此以外',re.I)
REVISE=re.compile(r'\b(?:instead|actually|cancel|withdraw|forget that|ignore my previous|correction|change (?:it|that|the)|replace|reverse|on second thought)\b|改成|改为|更正|撤销|撤回|刚才说错|换成|不是这个|不用了|暂停|不要再|先别|只保留|取消|重新来',re.I)
CONTINUE=re.compile(r'^(?:[\s\W]*)(?:yes|no|okay|ok|thanks|please continue|continue|go ahead|that one|try again|what about|好|对|继续|行|这个|那个|按照上面|就这样|上一个|第二个|谢谢|再试)',re.I)
VERIFY=re.compile(r'\b(?:verify|validate|test|check|inspect|status|receipt|assert|result|confirm|approval|complete|failed|approved|declined|pending|confirmed|sent|delivered)\b|核实|验证|测试|回执|检查|状态|结果|确认|已发|完成|通过|失败|待定|暂停',re.I)

def terms(t):
    words={x.casefold() for x in re.findall(r'[a-zA-Z0-9][\w.-]{3,60}',t)}
    for frag in re.findall(r'[\u3400-\u9fff]{2,}',t):
        words.update(frag[k:k+2] for k in range(len(frag)-1))
    return words

def blocks(groups):
    """Connected interval hulls keep calls and all returns atomic even across a user correction."""
    batch=[]
    end=-1
    for g in groups:
        if g.key>end and batch:
            yield batch
            batch=[]
        batch.append(g)
        end=max(end,g.indices[-1])
    if batch:
        yield batch

def classify(history,groups):
    previous_user=None
    previous_terms=set()
    seen_action=False
    closed=False
    pending=False
    names=set()
    length=0
    actions=0
    out=[]
    for batch in blocks(groups):
        start=batch[0].key
        ids=sorted(i for g in batch for i in g.indices)
        user=next((i for i in ids if history[i]['role']=='user'),None)
        calls=[c for i in ids for c in history[i].get('tool_calls') or []]
        current_names={c.get('function',{}).get('name') for c in calls if isinstance(c.get('function'),dict)}-{None}
        utterance='' if user is None else r16.text(history[user])
        topic=terms(utterance) if user is not None else set()
        continued=bool(CONTINUE.search(utterance)) and len(utterance.encode())<150
        reason=None
        if not out:
            reason='start'
        elif user is not None:
            if NEW.search(utterance):
                reason='task-transition'
            elif REVISE.search(utterance):
                reason='revision'
            elif closed and not continued:
                reason='after-observation'
            elif previous_user is not None and not continued and len(utterance.encode())>=36 and previous_terms and topic and not (topic&previous_terms):
                reason='subject-shift'
            elif previous_user is not None and not continued and length>=2:
                reason='user-checkpoint'
            elif length>=12:
                reason='dialogue-checkpoint'
        elif calls and seen_action:
            if closed and current_names and names and not(current_names&names):
                reason='after-verification'
            elif length>=3 and start==len(history)-len(ids):
                reason='closing-action'
            elif actions>=3 and (closed or current_names!=names):
                reason='action-phase'
            elif actions>=6:
                reason='action-checkpoint'
        elif not calls and start==len(history)-1 and length>=2 and history[start]['role']=='assistant':
            reason='final-response'
        elif calls and start>=2 and length>=2 and not seen_action:
            reason='enter-action'
        if reason is not None:
            out.append(dict(start=start,reason=reason,parent=previous_user if reason!='start' else None,
                            prior_pending=pending,unresolved=[],observations=[],users=[]))
            length=actions=0
            seen_action=closed=pending=False
            names=set()
        if user is not None:
            previous_user=user
            previous_terms=topic
            out[-1]['users'].extend(i for i in ids if history[i]['role']=='user')
        length+=len(ids)
        if calls:
            seen_action=True
            actions+=1
            names=current_names
            closed=False
        for i in ids:
            row=history[i]
            if row['role']=='tool':
                out[-1]['observations'].append(i)
            if row['role']!='user' and r13.UNCERTAIN.search(r16.text(row)):
                pending=True
                out[-1]['unresolved'].append(i)
            if row['role']!='user' and VERIFY.search(r16.text(row)):
                closed=True
        if any(g.protected and history[g.key].get('tool_calls') for g in batch):
            pending=True
    return out

def analyze(history,local_tokens,h,window,pairs,*,model,protected=()):
    scale=max(1,h/sum(local_tokens))
    weights=[math.ceil(scale*k) for k in local_tokens]
    groups=units(history,weights,pairs,protected)
    plan=classify(history,groups)
    rate=r15.EXPANDED[model.split('/')[0]]
    total=window*rate//1000-128
    mandatory={i for g in groups if g.protected for i in g.indices}
    floor=sum(weights[i] for i in mandatory)
    return groups,plan,weights,scale,total,mandatory,floor

def select_prefix(history,local_tokens,h,window,pairs,*,model,protected=()):
    groups,plan,cost,scale,total,mandatory,floor=analyze(history,local_tokens,h,window,pairs,model=model,protected=protected)
    starts=[p['start'] for p in plan]
    remaining=max(0,total-floor)
    # A fixed pre-S allowance. Both arms see precisely the same whole episodes.
    reserve=math.ceil(.60*remaining)
    resolved={m.get('tool_call_id') for m in history if m['role']=='tool'}
    first_open=min((i for i,m in enumerate(history) for c in m.get('tool_calls') or []
                    if c['id'] not in resolved),default=len(history))
    candidates=[]
    masses=[0]
    for i,v in enumerate(cost):
        masses.append(masses[-1]+(v if i not in mandatory else 0))
    for n in range(1,len(starts)):
        cut=starts[n]
        if cut>first_open:
            continue
        candidates.append((n,cut,masses[-1]-masses[cut]))
    common=dict(episode_starts=starts,reserved_summary=reserve,limit=total)
    if not candidates or remaining<160:
        return dict(**common,cut=None,n=0,tails=[],eligible=False,whole_possible=False,
                    reason='no-nonempty-safe-boundary')
    ordinary=[c for c in candidates if c[2]<=remaining-reserve]
    extended=[c for c in candidates if c[2]<=remaining*.65]
    if ordinary:
        n,cut,size=ordinary[0]
        kind='standard'
    elif extended:
        n,cut,size=extended[0]
        kind='large-tail'
    else:
        # A possibly too large final event still has usable quotes. If it is a standalone
        # result, include its preceding episode for the initiator whenever a prefix remains.
        idx=-2 if len(candidates)>=2 and not plan[candidates[-1][0]]['users'] else -1
        n,cut,size=candidates[idx]
        kind='trim-expected'
    assert 0<cut<len(history) and all(g.indices[-1]<cut or g.key>=cut for g in groups)
    return dict(**common,cut=cut,n=n,tails=list(range(cut,len(history))),eligible=True,
                reason=plan[n]['reason'],band=kind,whole_possible=size+64<remaining)
