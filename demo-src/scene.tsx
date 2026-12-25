import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import * as I from '../../../packages/frontend/ui-kit/src/icons/index.ts'
import type { Clash, Doc, Lane, Msg, Pick, Row, S } from './state.ts'

const NAV = [[I.AwaitingIcon, '待你决定'], [I.MailIcon, '通知'], [I.TimeIcon, '日程'], [I.FolderIcon, '工作区'], [I.MaterialIcon, '资产']] as const
const TOOL: Record<string, I.Icon> = { DRB: I.FolderIcon, Files: I.FileIcon, Shell: I.CommandsIcon, Skills: I.ReadingIcon, OmneExtensions: I.ConnectionIcon }

function Ring({ busy }: { busy: boolean }) {
  return <svg className="ring" data-busy={busy} viewBox="0 0 48 48" aria-hidden="true"><path d="M30 6.5C20 3 8.5 10 7 21c-1.6 12 7.6 21 18.400 20.600C36 41 43 32 41.500 21.500 40.700 15.500 38 11 34.500 8.800" /></svg>
}
function Side({ s }: { s: S }) {
  return <aside className="nav"><div className="nav-top"><I.FoldIcon size={18} /></div>{NAV.map(([N, t]) => <div key={t} className="nav-row"><N size={17} />{t}</div>)}
    <div className="nav-row new"><I.AddIcon size={17} />新建会话</div>
    {s.sessions.map(x => <div key={x.name} className="ses" data-on={x.on}><b>{x.name}</b><i>{x.sub}</i></div>)}</aside>
}
const Dots = () => <span className="dots" aria-hidden="true"><i /><i /><i /></span>
function Crew({ lanes }: { lanes: Lane[] }) {
  return <div className="crew">{lanes.map(l => <div key={l.name} className="crew-row" data-tone={l.tone}><b>{l.name}</b><span className="crew-log" key={l.log}>{l.log}</span><em>{l.tone === 'run' || l.tone === 'redo' ? <Dots /> : l.tone === 'back' ? <I.UndoIcon size={15} /> : <I.DoneIcon size={15} />}{l.word}</em></div>)}</div>
}
function Message({ m, s }: { m: Msg; s: S }) {
  if (m.kind === 'you') return <div className="you"><Rich t={m.text} /></div>
  if (m.kind === 'here') return <div className="here"><I.FolderIcon size={14} />{m.text}</div>
  if (m.kind === 'agent') return <div className="agent">{m.text}</div>
  if (m.kind === 'heard') return <div className="heard"><I.ViewIcon size={15} /><span>agent 感知到：{m.text}</span></div>
  if (m.kind === 'crew') return <Crew lanes={s.lanes} />
  if (m.kind === 'file') return <div className="file" data-t={`file-${m.id}`}><I.FileIcon size={18} /><b>{m.name}</b><span>交付的文件</span><I.ViewIcon size={16} /></div>
  const N = TOOL[m.name] ?? I.ProcessIcon
  return <div className="tool" data-state={m.state}><N size={16} /><code>{m.name}</code><span>{m.text}</span>{m.state === 'ok' && m.end && <em>{m.end}</em>}</div>
}
const Rich = ({ t }: { t: string }) => <>{t.split(/(⟦[^⟧]*⟧)/).map((x, i) => x.startsWith('⟦') ? <b key={i} className="chip" data-bad={x[1] === '!'}>@{x.slice(x[1] === '!' ? 2 : 1, -1)}</b> : x)}</>
const KIND = { file: I.FileIcon, dir: I.FolderIcon, ws: I.FolderIcon, add: I.AddIcon }
function Picker({ p }: { p: Pick }) {
  return <div className="pick" role="listbox">{p.q !== '' && <div className="pick-q"><I.SearchIcon size={14} />{p.q}</div>}{p.groups.map(g => <div key={g.h}><h6>{g.h}</h6>{g.items.map(x => { const N = KIND[x.kind ?? 'file']; return <div key={x.key} className="opt" role="option" aria-selected={x.key === p.at} data-off={x.off} data-t={`pick-${x.key}`}><N size={15} /><b>{x.t}</b>{x.sub && <span>{x.sub}</span>}</div> })}</div>)}{p.foot && <footer>{p.foot}</footer>}</div>
}
function Attached({ s }: { s: S }) {
  return <span className="ws">{s.ws.map((w, i) => <button key={w.key} data-main={i === 0} data-t={`ws-${w.key}`}>{w.name}{w.ro && <em>只读</em>}</button>)}<button className="more" aria-label="再挂一个工作区" data-t="ws-add"><I.AddIcon size={14} /></button></span>
}
function Talk({ s }: { s: S }) {
  const end = useRef<HTMLDivElement>(null)
  const mark = s.msgs.length + s.msgs.map(m => ('text' in m ? m.text.length : 0)).reduce((a, b) => a + b, 0)
  useLayoutEffect(() => { const box = end.current; if (box) box.scrollTop = box.scrollHeight }, [mark])
  return <section className="talk"><header><span>{s.title}</span><strong><Ring busy={s.busy} />Agent</strong><button className="icon" data-t="side" data-on={s.side} aria-label="侧边栏"><I.FoldIcon size={18} data-icon-reversed="" /></button></header>
    <div className="log" ref={end}><div className="log-in">{s.msgs.map(m => <Message key={m.id} m={m} s={s} />)}</div></div>
    <div className="composer" data-t="composer">{s.pick && <Picker p={s.pick} />}{s.wsMenu !== '' && <div className="ws-menu"><button data-t="ws-main">设为主工作区</button><button data-t="ws-ro">只当参考，不许改</button><button data-t="ws-off">拿掉</button></div>}{s.seeing !== '' && <span className="seeing"><I.ViewIcon size={14} />在看 {s.seeing}<I.CloseIcon size={11} /></span>}<p data-empty={s.draft === ''}>{s.draft === '' ? '发消息给 Agent' : <Rich t={s.draft} />}{s.draft !== '' && <span className="caret" />}</p>{s.note !== '' && <small className="note-line">{s.note}</small>}<div><I.AttachIcon size={17} /><I.MicrophoneIcon size={17} /><Attached s={s} /><span className="send" data-t="send" data-ready={s.draft !== ''}><I.SendIcon size={17} /></span></div></div></section>
}
function Seg({ items, on, t }: { items: string[]; on: string; t: string }) {
  const box = useRef<HTMLDivElement>(null); const [at, put] = useState<{ l: number; w: number } | null>(null)
  useLayoutEffect(() => { const el = box.current?.querySelector<HTMLElement>('[data-on=true]'); if (el) put({ l: el.offsetLeft, w: el.offsetWidth }) }, [on, items.join()])
  return <div className="seg" ref={box}>{at && <span className="seg-thumb" style={{ left: at.l, width: at.w }} />}{items.map(x => <button key={x} data-t={`${t}-${x}`} data-on={x === on}>{x}</button>)}</div>
}
function TreeRow({ r, on }: { r: Row; on: boolean }) {
  if (r.root) return <div className="root-row" data-t={`row-${r.key}`}><I.FolderIcon size={15} />{r.name}{r.ro && <em>只读</em>}</div>
  return <div className="row" data-t={`row-${r.key}`} data-on={on} style={{ paddingLeft: 14 + r.depth * 20 }}>{r.dir ? <I.FolderIcon size={16} /> : <I.FileIcon size={16} />}<span className="row-name" key={r.name}>{r.name}</span>{r.badge && <button className="badge" data-t={`badge-${r.key}`}>{r.badge}</button>}{r.suggest && <span className="suggest">像一个 Obsidian 库<button data-t="suggest">按知识库看</button></span>}{r.mark && <em className="mark">{r.mark}</em>}</div>
}
const X = (p: number) => 78 + p * 4.85
function Lanes({ s }: { s: S }) {
  const top = 34; const gap = 62; const y = (i: number) => top + gap * (i + 1)
  const v = { '--dur': `${s.dur}ms` } as React.CSSProperties
  return <div className="lanes" style={v}><div className="lane-name main" style={{ top: top - 11 }}>shop</div><div className="bar main" style={{ top, left: X(0), width: X(s.main) - X(0) }} />
    <svg viewBox="0 0 596 262" aria-hidden="true">{s.lanes.map((l, i) => <g key={l.name} data-tone={l.tone}><path className="link" d={`M${X(2)} ${top}C${X(5)} ${top} ${X(4)} ${y(i)} ${X(8)} ${y(i)}`} />
      {l.ups.map(p => <g key={'u' + p} data-gone={l.tone === 'back'}><path className="link up" pathLength={1} d={`M${X(p)} ${y(i)}C${X(p) + 14} ${y(i)} ${X(p) + 4} ${top} ${X(p) + 18} ${top}`} /><circle className="hit-main" cx={X(p) + 18} cy={top} r="6" /></g>)}
      {l.downs.map(p => <path key={'d' + p} className="link down" d={`M${X(p)} ${top}C${X(p) + 10} ${top} ${X(p)} ${y(i)} ${X(p) + 10} ${y(i)}`} />)}
      {l.hits.map(p => <g key={'h' + p} className="clash"><circle cx={X(p)} cy={y(i)} r="9" /><path d={`M${X(p) - 3.500} ${y(i) - 3.500}l7 7m0-7l-7 7`} /></g>)}</g>)}</svg>
    {s.lanes.map((l, i) => <div key={l.name} data-tone={l.tone}><div className="lane-name" style={{ top: y(i) - 11 }}>{l.name}</div><div className="bar" data-tone={l.tone} style={{ top: y(i), left: X(8), width: X(l.to) - X(8) }} /><div className="lane-log" data-tone={l.tone} key={l.log} style={{ top: y(i) + 9 }}><b>{l.word}</b>{l.log}</div></div>)}</div>
}
function Both({ c }: { c: Clash }) {
  return <div className="both"><h4>{c.done ? '两边都留住了' : `${c.file}，两边改了同一行`}</h4>{c.done ? <pre data-done="true"><span>{paint(c.done)}</span></pre> : c.sides.map(x => <pre key={x.who}><b>{x.who}</b><span>{paint(x.t)}</span></pre>)}</div>
}
function Files({ s }: { s: S }) {
  const changes = s.crew || s.view === '改动'
  return <div className="files">{s.rows[0]?.root ? null : <div className="where"><I.FolderIcon size={15} />{s.where}<span>工作区</span></div>}{changes && <div className="bar-row"><Seg items={['全部', '改动']} on={s.view} t="view" /></div>}
    {s.view === '全部' ? <><div className="find"><I.SearchIcon size={15} />按名字或内容找</div><div className="tree">{s.rows.map(r => <TreeRow key={r.key} r={r} on={s.on === r.key && s.tabs.includes(r.key)} />)}</div></>
      : s.lanes.length === 0 ? <p className="none">还没有谁在改</p> : <><Lanes s={s} />{s.clash && <Both c={s.clash} />}<h4>合进来的</h4>{s.merges.length === 0 && <p className="none">还没有</p>}{s.merges.map(m => <div key={m.id} className="merge" data-undone={m.undone}><div data-t={`merge-${m.id}`}><b>{m.who}</b><span>{m.what}</span></div>{m.undone ? <em>退回了</em> : <button data-t={`undo-${m.id}`}><I.UndoIcon size={15} />退回</button>}</div>)}</>}</div>
}
const WORD = /(import|from|export|function|const|return|as)\b|('[^']*')|("[^"]*")|(\b\d+\b)/g
function paint(t: string): ReactNode[] { const out: ReactNode[] = []; let at = 0; for (const m of t.matchAll(WORD)) { out.push(t.slice(at, m.index)); out.push(<span key={m.index} className={m[1] ? 'k' : m[4] ? 'd' : 's'}>{m[0]}</span>); at = m.index + m[0].length } out.push(t.slice(at)); return out }
function Sketch({ next }: { next?: boolean }) {
  const box = (x: number, y: number, w: number, t: string, i: number, hot = false) => <g key={t} data-hot={hot} style={{ '--i': i } as React.CSSProperties}><path className="pen" pathLength={1} d={`M${x + 3} ${y + 1}C${x + w * .4} ${y - 2} ${x + w * .7} ${y + 2} ${x + w} ${y}c2 14-1 30 1 45-${w * .3} 3-${w * .7}-2-${w} 1-2-15 1-30 0-46`} /><text x={x + w / 2} y={y + 29}>{t}</text></g>
  const arrow = (d: string, i: number) => <path key={d} className="pen thin" pathLength={1} style={{ '--i': i } as React.CSSProperties} d={d} />
  return <svg className="sketch" viewBox="0 0 440 430" role="img" aria-label="结算流程图">{box(150, 18, 140, '购物车', 0)}{arrow('M220 66c-2 14 1 26 0 38m-7-9 7 10 8-10', 1)}
    <g style={{ '--i': 2 } as React.CSSProperties}><path className="pen" pathLength={1} d="M221 108c28 13 52 24 78 37-25 14-52 25-79 38-27-13-53-24-79-37 26-14 53-25 80-38" /><text x="220" y="150">有优惠券？</text></g>
    {arrow('M300 146c22 1 36 0 52 1 2 20-1 38 0 58m-8-10 8 11 7-11', 3)}{arrow('M140 146c-20 0-34 1-50 0-2 20 1 38 0 58m-8-10 8 11 7-11', 3)}<text className="small" x="326" y="138">有</text><text className="small" x="116" y="138">没有</text>
    {box(290, 210, 126, next ? '减到 0 为止' : '先减优惠', 4, next)}{box(24, 210, 126, '按原价', 4)}{arrow('M352 258c0 26-1 44-2 60-22 2-34 0-46 1m10-8-10 8 10 8', 5)}{arrow('M88 258c0 26 1 44 2 60 20 2 32 0 44 1m-10-8 10 8-10 8', 5)}{box(140, 296, 158, '加税与运费', 6)}{arrow('M220 344c-1 12 0 22 0 32m-7-9 7 10 8-10', 7)}<text className="total" x="220" y="404">付款</text></svg>
}
function Body({ d }: { d: Doc }) {
  if (d.kind === 'drawing') return <Sketch next={d.next === true} />
  if (d.kind === 'diff') return <pre className="code">{d.rows.map((r, i) => <div key={i} className="ln" data-diff={r.s}><i>{r.s === ' ' ? '' : r.s === '+' ? '+' : '−'}</i><span>{paint(r.t)}</span></div>)}</pre>
  if (d.kind === 'note') return <article className="note" key={d.title}><h3 key={d.title}>{d.title}</h3><small>标签 {d.tags}</small>{d.body.map((p, i) => <p key={i}>{p.map((x, j) => typeof x === 'string' ? x : <a key={j} data-fresh={x.fresh}>{x.link}</a>)}</p>)}{d.back.length > 0 && <section><h5>链到这一篇的</h5>{d.back.map(b => <div key={b.name} data-t={`back-${b.name}`}><a>{b.name}</a><span data-fresh={b.fresh} key={b.text}>{b.text}</span></div>)}</section>}</article>
  return <pre className="code">{d.lines.map((l, i) => <div key={l.id} className="ln" data-t={`line-${l.id}`} data-by={l.by} data-caret={d.caret === l.id} data-sel={d.sel?.includes(l.id)}><i>{i + 1}</i><span key={l.by === 'agent' ? l.t : l.id}>{paint(l.t)}{d.caret === l.id && <span className="caret" />}</span>{l.by && <u>{l.by === 'you' ? '你' : 'agent'}</u>}{d.sel?.at(-1) === l.id && <button className="point" data-t="point">指给 agent<kbd>⇧⌘L</kbd></button>}</div>)}</pre>
}
function Preview({ s }: { s: S }) {
  const d = s.docs[s.on]; if (d === undefined) return null
  const pick = s.on.startsWith('draw')
  return <div className="preview"><div className="strip">{s.tabs.map(t => <span key={t} data-on={t === s.on}>{s.docs[t]!.kind === 'note' ? 'Obsidian 库' : s.docs[t]!.title}{(s.docs[t] as { dirty?: boolean }).dirty ? <i className="dot" /> : <I.CloseIcon size={12} />}</span>)}</div>
    <div className="doc-head"><div><b key={d.title}>{d.kind === 'note' ? d.path.replace('docs/', '') : d.title}</b><span>{d.path}</span></div>{d.kind === 'code' && d.saved && <em className="saved"><I.DoneIcon size={16} />{d.saved}</em>}
      {pick && <button className="with" data-t="with">用别的打开<svg className="chev" viewBox="0 0 12 12" width="12" height="12"><path d="M2.5 4.300 6 8l3.500-3.700" /></svg></button>}{d.kind === 'code' && (d.dirty || d.saved) && <button className="save" data-t="save" data-ready={d.dirty === true}>保存</button>}
      {s.menu && <div className="menu">{s.menu.items.map(m => <button key={m.key} data-t={`menu-${m.key}`}>{m.t}{m.key === s.menu!.now && <I.DoneIcon size={14} />}</button>)}</div>}</div>
    {d.kind === 'code' && d.strip && <div className="notice" data-tone={d.strip.tone} key={d.strip.text}>{d.strip.text}</div>}<div className="doc" key={s.on + d.kind}><Body d={d} /></div></div>
}
export function Scene({ s }: { s: S }) {
  return <div className="app" lang="zh-CN"><Side s={s} /><Talk s={s} /><section className="side" data-open={s.side}><div className="side-in"><header><Seg items={s.tabs.length > 0 ? ['文件', '浏览器', '用量', '环', '预览'] : ['文件', '浏览器', '用量', '环']} on={s.tab} t="tab" /></header>{s.tab === '文件' ? <Files s={s} /> : <Preview s={s} />}</div></section></div>
}
