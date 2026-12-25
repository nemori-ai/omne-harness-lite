import sys,json,html,re
sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from plan_build import *
ov=open(T+'overview.html').read(); css=ov[ov.index('<style>')+7:ov.index('</style>')]
h=lambda s: re.sub(r'`([^`]*)`',r'<code>\1</code>',html.escape(s))
DEMO='http://127.0.0.1:47831/demo/index.html#'
short={'5.2':'撞上返工，事后能退'}
end=max(E2.values()); LX=60; WX=900; X=lambda t: LX+t/end*WX
bars=[]; y={k:62+i*92 for i,k in enumerate(LANES)}
for t in range(0,int(end)+1,10): bars.append(f'<line x1="{X(t):.0f}" y1="34" x2="{X(t):.0f}" y2="{62+len(LANES)*92-18}" class="grid"/><text x="{X(t):.0f}" y="24" class="f-s" text-anchor="middle">{t} 小时</text>')
for k,v in LANES.items():
    bars.append(f'<text x="14" y="{y[k]+36}" class="f-t">{k}道</text>')
    for i in v:
        s=by[i]; x=X(S2[i]); w=X(E2[i])-x-3
        bars.append(f'<g class="bar r{s["run"]}" tabindex="0" role="button" data-s="{i}" aria-label="{i} {s["name"]}，约 {s["hours"]:g} 小时"><rect x="{x:.1f}" y="{y[k]}" width="{w:.1f}" height="62" rx="6"/><text x="{x+9:.1f}" y="{y[k]+25}" class="f-t">{i}</text><text x="{x+9:.1f}" y="{y[k]+46}" class="f-s">{html.escape(short.get(i,s["name"]))}</text></g>')
fx=X(max(E2[d] for d in FINAL['deps'])); bars.append(f'<rect x="{fx:.1f}" y="62" width="{max(X(end)-fx-2,8):.1f}" height="{(len(LANES)-1)*92+62}" rx="4" class="fin"/>')
def li(xs): return '<ul>'+''.join(f'<li>{h(x)}</li>' for x in xs)+'</ul>'
def seg(s):
    v=[]
    if s['steps']: v.append(rng(s['steps']))
    if s['undrawn']: v.append(rng(s['undrawn']))
    v+=s.get('extra_acc',[])
    wait='、'.join(f'{d} {by[d]["name"]}' for d in s['deps']) or '不等谁'
    if s.get('soft'): wait+='；'+s['soft']
    return f'''<article class="seg" id="s{s['id'].replace('.','-')}"><header><h3>{s['id']} {h(s['name'])}</h3><span class="muted">约 {span(s['hours'])} 小时；你验估约 {s['human'][0]} 分钟</span></header><p class="lead">{h(s['gets'])}。</p><dl class="kv">
<div><dt>你怎么验</dt><dd>{h(s['human'][1])}</dd></div>{'<div><dt>做完时还差</dt><dd>'+h(s['mid'])+'</dd></div>' if s.get('mid') else ''}<div><dt>等什么</dt><dd>{h(wait)}{'<br>圈外：'+h(s['ext']) if s['ext'] else ''}</dd></div><div><dt>做不完先砍</dt><dd>{h(s['cut'])}</dd></div><div><dt>开工先验</dt><dd>{li(s['probes'])}</dd></div></dl>
<details><summary>要做的 {len(s['todo'])} 件，与算过的标准</summary>{li(s['todo'])}<p>算过：{h('；'.join(v))}。</p></details></article>'''
rows=''.join(f'<tr><td><strong>{r["id"]} {r["name"]}</strong></td><td>{h(r["gets"])}</td><td><a href="{DEMO}{r["demo"]}">看演示</a></td><td>{len(ss)} 段</td><td class="n">{span(hh)}</td></tr>' for r,ss,hh,m in runs())
page=f'''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>工作区升级进度</title><style>{css}
.grid {{ stroke: var(--line); }} .fin {{ fill: var(--accent); }} .n {{ font-variant-numeric: tabular-nums; text-align: right; }}
.bar {{ cursor: pointer; }} .bar rect {{ stroke-width: 1.2; }} .bar:hover rect, .bar:focus rect {{ stroke-width: 3; }} .bar:focus {{ outline: none; }}
.r1 rect {{ fill: var(--accent-tint); stroke: var(--accent); }} .r2 rect {{ fill: var(--green-tint); stroke: var(--green); }} .r3 rect {{ fill: var(--orange-tint); stroke: var(--orange); }}
.r4 rect {{ fill: var(--inset); stroke: var(--line-strong); }} .r5 rect {{ fill: var(--red-tint); stroke: var(--red); }} .r6 rect {{ fill: var(--page); stroke: var(--ink-2); }}
.seg {{ background: var(--surface); border: 1px solid var(--line); border-radius: 6px; padding: 20px 22px; display: grid; gap: 14px; scroll-margin-top: 20px; min-width: 0; }}
.seg:target {{ border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }} .seg > * {{ margin: 0; min-width: 0; }}
.seg header {{ display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: baseline; justify-content: space-between; }} .seg h3 {{ margin: 0; padding: 0; font-size: 18px; }} .seg .lead {{ font-size: 16px; }}
.kv {{ display: grid; grid-template-columns: 1fr; gap: 10px; margin: 0; font-size: 14.5px; line-height: 1.7; }} .kv div {{ display: grid; grid-template-columns: 92px minmax(0,1fr); gap: 14px; }} .kv dt {{ color: var(--ink-3); }} .kv dd {{ margin: 0; }} .kv ul {{ gap: 3px; padding-left: 1.2em; margin: 0; }}
details {{ font-size: 14.5px; }} summary {{ cursor: pointer; color: var(--accent); }} details ul {{ margin: 10px 0; }}
@media (max-width: 900px) {{ .wrap {{ grid-template-columns: minmax(0,1fr); padding: 32px 18px 72px; gap: 32px; }} nav {{ position: static; }} .kv div {{ grid-template-columns: minmax(0,1fr); gap: 2px; }} }}
</style></head><body><div class="wrap"><nav aria-label="目录"><ol><li><a href="#now">现在到哪了</a></li><li><a href="#a">六程各是什么</a></li><li><a href="#b">先后与时间</a></li>{''.join(f'<li><a href="#r{r["id"]}">{r["id"]} {r["name"]}</a></li>' for r in RUNS)}<li><a href="#c">挡路的</a></li><li><a href="#d">数是怎样来的</a></li><li><a href="#e">你已经定的</a></li></ol></nav><main>
__NOW__
<section id="a"><h2>六程各是什么</h2><p class="lead">六段演示就是六程，<strong>走通一段演示才算做完一程</strong>。大的程再分几段，每段都多一样你当天用得上的东西。</p>
<div class="scroll"><table><thead><tr><th>程</th><th>你得到什么</th><th></th><th></th><th class="n">实做小时</th></tr></thead><tbody>{rows}<tr><td><strong>收尾</strong></td><td>{h(FINAL['text'])}</td><td></td><td></td><td class="n">约 {FINAL['hours']:g}</td></tr><tr><td><strong>合计</strong></td><td></td><td></td><td>{len(SEGS)} 段</td><td class="n">{span(out['hours']+FINAL['hours'],5)}</td></tr></tbody></table></div>
__TOP__</section>
<section id="b"><h2>先后与时间</h2><figure><div class="scroll"><svg viewBox="0 0 980 {62+len(LANES)*92}" role="group" aria-label="两条道的先后与时长">{''.join(bars)}</svg></div><figcaption>横轴是实做小时，按中位速度。点一段看它的内容。空着的地方在等另一条道，用来先做后面的试验。最右的窄条是六段演示重走。</figcaption></figure>
__SEQ__</section>
{''.join(f'<section id="r{r["id"]}"><h2>第 {r["id"]} 程 {r["name"]}</h2>'+''.join(seg(s) for s in ss)+'</section>' for r,ss,_,_ in runs())}
<section id="c"><h2>挡路的</h2><h3>别人手上的</h3><div class="scroll"><table><thead><tr><th>哪段要等</th><th>等什么</th></tr></thead><tbody>{''.join(f'<tr><td>{s["id"]} {h(s["name"])}</td><td>{h(s["ext"])}</td></tr>' for s in SEGS if s['ext'])}</tbody></table></div><h3>规格里还没写到的</h3><p>盘代码时发现的，由我在发对应的卡之前补完。</p><div class="scroll"><table><thead><tr><th>最晚在哪段之前</th><th>补什么</th></tr></thead><tbody>{''.join(f'<tr><td>{a}</td><td>{h(b)}</td></tr>' for a,b in SPEC_FIX)}</tbody></table></div></section>
__TAIL__</main></div><script>document.querySelectorAll('.bar').forEach(b=>{{const go=()=>{{location.hash='s'+b.dataset.s.replace('.','-')}};b.onclick=go;b.onkeydown=e=>{{if(e.key==='Enter'||e.key===' '){{e.preventDefault();go()}}}}}})</script></body></html>'''

mile=''.join(f'<tr><td>第 {int(W2[i]//24)+1} 天</td><td>{h(t)}</td><td class="muted">{"" if i=="收尾" else i}</td></tr>' for i,t in sorted(MILE,key=lambda m:W2[m[0]]))
TOP=f"""<p><strong>两条道同时做</strong>，开工前估机器连着跑大约 <strong>{days(out['wall2'])}</strong>全部走通。只走一条道是 {days(out['wall1'])}。</p>
<h3>开工前估的：多久拿到什么</h3><p class="muted">这是开工前按两条道、中位速度算的，还没有用实际用时校准。眼下比它慢，见最上面「比估的快还是慢」。</p><div class="scroll"><table><tbody>{mile}</tbody></table></div>"""
SEQ="""<ul><li><strong>甲道最长，它晚全线就晚。</strong>所以开第三条道也省不下时间。</li><li><strong>不停下来等你。</strong>每段先由做的会话把演示走完、录好屏，再合进轨道。你随时上手，亲手做一两步就行；不满意的，插进下一段最前面先修。</li><li><strong>做完两段就重新对表。</strong>1.1 与 2.1 做完，用实际用时校准后面的数。</li></ul>"""
from progress_data import ASK_DONE
ask=li(ASK_DONE)
TAIL=f"""<section id="d"><h2>数是怎样来的</h2><ul><li>拿规格逐节对现有代码，盘出 {len(item)} 件活，约 {tot/10000:.1f} 万行源码与用例。单件可能差三到五成。</li><li>同一口径量了近一个月 10 个大交付的实际产出，中位每小时 {RATE} 行，中间一半在 {HIGH} 到 {LOW} 之间。范围就是这么来的。</li><li>我之前给第 1 程写的 12 小时偏低。按盘出来的量它要 30 小时以上，所以拆成了现在的第 1 程与第 3 程。</li><li>有没有漏由脚本核：演示 {len(steps)} 步、「演示没画、同样要过的」{len(und)} 条、不变式 {len(inv)} 条，每一条都有唯一的段；{sum(map(len,DEP.values()))} 条先后依赖，没有一条要等后面的段。</li></ul></section>
<section id="e"><h2>你已经定的</h2>{ask}</section>"""
page=page.replace('__TOP__',TOP).replace('__SEQ__',SEQ).replace('__TAIL__',TAIL).replace('__NOW__',open(T+'progress_section.html').read())
open(T+'../site/roadmap.html','w').write(page); print('html',len(page))
