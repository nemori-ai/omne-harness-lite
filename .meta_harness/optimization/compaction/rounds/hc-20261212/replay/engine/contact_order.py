"""Sparse, auditable evidence proximity. No labels, embeddings or claims of a ground-truth contact map."""
from __future__ import annotations
from hashlib import sha256
import re
from collections import defaultdict
import episodes_v2 as ep
import r13,r16,r17

KEY=re.compile(r"https?://[^\s<>\]\[()，。；]{5,160}|\b[a-zA-Z0-9_./-]{2,60}\.(?:csv|pdf|json|xlsx?|ts|py|md|docx?|html|png|txt|zip)\b|\b[a-zA-Z]{2,25}[-_:#][a-zA-Z0-9_.-]{1,40}\d[a-zA-Z0-9_.-]{0,20}\b|《[^》\n]{2,48}》|「[^」\n]{2,48}」")
VERSION=re.compile(r'(?i)\b(?:version|ver\.?|v|revision|rev\.?)\s*\d+(?:\.\d+)*|第[0-9一二三四五六七八九十]+版')
UNIT=re.compile(r'(?i)\d\s*(usd|gbp|eur|cny|jpy|kg|mg|ml|km|cm|mm|hours?|months?|days?|元|亿元|万元|天|小时|周|年|岁|分钟|公里|公斤|毫克|毫升|%|％)')
def digest(s):
    return sha256(s.encode()).hexdigest()

def contacts(history,ps):
    owner=r16.owners(history)
    facts=[]
    last={}
    for k,p in enumerate(ps):
        i=p['index']
        t=r16.text(history[i])[p['start']:p['end']]
        if digest(t)!=p['sha256'] or p['role']!=history[i]['role']:
            raise ValueError('source mismatch')
        keys=set(KEY.findall(t))
        units={x.lower() for x in UNIT.findall(t)}
        versions={x.lower() for x in VERSION.findall(t)}
        facts.append(dict(i=i,u=owner[i],role=p['role'],keys=keys,units=units,versions=versions,
                          change=bool(ep.REVISE.search(t) or r16.CHANGE.search(t)),
                          condition=bool(r13.LIMIT.search(t) or r17.GOAL.search(t)),
                          state=bool(ep.VERIFY.search(t) or r13.UNCERTAIN.search(t) or r16.STATE.search(t))))
    edges=[]
    for j,b in enumerate(facts):
        pool={last[x] for x in b['keys'] if x in last}
        if b['u'] is not None:
            pool.update(i for i,a in enumerate(facts[:j]) if a['i']==b['u'] and a['u']==b['u'])
        for x in b['keys']:
            last[x]=j
        for i in sorted(pool):
            a=facts[i]
            if j-i<=1 or a['i']>=b['i'] or a['u'] is None or b['u'] is None:continue
            if any(a[k] and b[k] and a[k].isdisjoint(b[k]) for k in ('keys','versions','units')):continue
            if a['role']==b['role']=='tool':
                if history[a['i']].get('tool_call_id')!=history[b['i']].get('tool_call_id'):continue
            common=a['keys']&b['keys']
            if a['u']==b['u']:
                if not common and not (a['role']=='user' and b['role']!='user' and (a['condition'] or a['change']) and b['state']):continue
                typ='same-key' if common else 'same-turn'
            else:
                if not common or not (b['change'] and (a['condition'] or a['state'] or a['role']=='user')):continue
                typ='cross-key-change'
            # Bring the earlier clue to its partner. Do not reverse another declared version,
            # introduce split records, or cross an explicit change concerning the same object.
            mid=facts[i+1:j]
            if any(x['i'] in (a['i'],b['i']) or x['keys']&(a['keys']|b['keys'])
                   or x['change'] and x['u']==a['u'] for x in mid):continue
            score=5+6*bool(common)+4*a['condition']+4*b['state']+5*b['change']+min(6,j-i-1)
            edges.append(dict(type=typ,pair=[i,j],key_sha256=sorted(digest(x) for x in common),exact_id=False,score=score))
    return edges

def groups(history,ps):
    edges=contacts(history,ps)
    ending=defaultdict(list)
    for e in edges:ending[e['pair'][1]].append(e)
    best=[(0,[])]
    for j in range(len(ps)):
        options=[best[-1]]
        for e in ending[j]:
            i=e['pair'][0]
            score,prev=best[i]
            options.append((score+e['score'],prev+[e]))
        best.append(max(options,key=lambda v:v[0]))
    chosen=best[-1][1]
    removed={e['pair'][0] for e in chosen}
    pairs={e['pair'][1]:e['pair'] for e in chosen}
    return [[k] if k not in pairs else pairs[k] for k in range(len(ps)) if k not in removed],chosen
