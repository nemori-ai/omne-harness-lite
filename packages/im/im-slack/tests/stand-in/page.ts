import type { Colleague } from './slack.ts'

/** The page on which a person plays a colleague: rooms, threads, the buttons of a card. It is read again every second. */
export const page = (
  people: readonly Colleague[],
): string => `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>扮同事</title><style>
:root{--ink:#141413;--soft:#6b6a64;--line:#dedcd0;--page:#f5f4ed;--card:#fff;--mark:#1b365d}
@media(prefers-color-scheme:dark){:root{--ink:#eceadf;--soft:#aaa69a;--line:#393931;--page:#1c1c19;--card:#252521;--mark:#9bb8d8}}
body{font:15px/1.6 system-ui,"PingFang SC",sans-serif;max-width:820px;margin:24px auto;padding:0 16px;background:var(--page);color:var(--ink)}
section{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:14px 16px;margin:14px 0}h1{font-size:22px}h2{font-size:16px;margin:0 0 8px}
.m{margin:6px 0;white-space:pre-wrap;overflow-wrap:anywhere}.m b{margin-right:8px}.m.bot b{color:var(--mark)}.in{margin-left:28px;border-left:2px solid var(--line);padding-left:12px}
time,.hint{color:var(--soft);font-size:13px}button{font:inherit;font-size:13px;margin:2px 6px 2px 0;cursor:pointer}input,select{font:inherit;padding:5px 8px;border:1px solid var(--line);border-radius:6px;background:var(--page);color:var(--ink)}input{width:min(100%,520px)}
</style><h1>扮同事</h1><p>我现在是 <select id="as">${people.map(({ name, real }) => `<option value="${name}">${real}</option>`).join('')}</select> <button id="dm">跟助理私聊</button></p>
<p class="hint">在群里要点名，写「@助理」；点一条消息旁的「回在话题里」，就在它底下接着说。</p><main id="rooms"></main><script>
const $=i=>document.getElementById(i),threads={},act=(what,args={})=>fetch('/play/act',{method:'POST',body:JSON.stringify({as:$('as').value,what,...args})}).then(r=>r.json())
const el=(t,c,s)=>{const e=document.createElement(t);if(c)e.className=c;if(s)e.textContent=s;return e}
let last=''
async function show(force){if(!force&&document.activeElement?.tagName==='INPUT'&&document.activeElement.value)return;const rooms=await act('rooms'),now=JSON.stringify([rooms,threads]);if(now===last&&!force)return;last=now
const kept=document.activeElement?.dataset?.room;$('rooms').replaceChildren(...rooms.map(room=>{const s=el('section');s.append(el('h2','',room.name))
for(const m of room.messages){const p=el('div','m'+(m.who==='助理'?' bot':'')+(m.thread_ts&&m.thread_ts!==m.ts?' in':''));p.append(el('b','',m.who),el('span','',m.text.replaceAll('<@U_IM>','@助理').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&')+' '),el('time','',new Date(m.ts*1000).toLocaleTimeString('zh-CN')))
if(room.name.startsWith('#')||m.blocks){const b=el('button','','回在话题里');b.style.marginLeft='8px';b.onclick=()=>{threads[room.id]=m.thread_ts||m.ts;show(true)};p.append(b)}
for(const b of m.blocks??[])for(const e of b.elements??[])if(e.type==='button'){const k=el('button','',e.text.text);k.onclick=()=>act('press',{channel:room.id,ts:m.ts,action:e.action_id}).then(()=>show(true));p.append(document.createElement('br'),k)}
s.append(p)}
const i=el('input');i.dataset.room=room.id;i.placeholder=threads[room.id]?'在话题里说一句，回车发出':'说一句，回车发出'
i.onkeydown=async e=>{if(e.key!=='Enter'||e.isComposing||!i.value.trim())return;const text=i.value.replaceAll('@助理','<@U_IM>');i.value='';await act('say',{channel:room.id,text,...(threads[room.id]?{thread:threads[room.id]}:{})});setTimeout(()=>show(true),200)}
s.append(i);if(threads[room.id]){const x=el('button','','不在话题里了');x.onclick=()=>{delete threads[room.id];show(true)};s.append(x)}return s}))
if(kept)document.querySelector('[data-room="'+kept+'"]')?.focus()}
$('dm').onclick=()=>act('dm').then(()=>show(true));$('as').onchange=()=>show(true);show(true);setInterval(show,1000)</script></html>`
