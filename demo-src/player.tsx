import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Scene } from './scene.tsx'
import { JOURNEYS } from './journeys.ts'
import { base, type Act, type Journey, type Look, type S } from './state.ts'
import { PlayIcon, PauseIcon, BackIcon, RetryIcon } from '../../../packages/frontend/ui-kit/src/icons/index.ts'

const W = 1440; const H = 810
const CAM: Record<Look, string> = { all: 'none', talk: 'translate(-330px, -60px) scale(1.34)', both: 'translate(-250px, 0) scale(1.174)', side: 'translate(-1080px, -10px) scale(1.75)', doc: 'translate(-792px, -104px) scale(1.55)', draw: 'translate(-475px, -124px) scale(1.33)', lanes: 'translate(-533px, -96px) scale(1.37)', type: 'translate(-66px, -405px) scale(1.5)' }
const CLOSE = new Set<Look>(['side', 'doc', 'draw', 'lanes'])
const reading = (x: { say: string; more?: string }) => 1300 + (x.say.length + (x.more?.length ?? 0)) * 165
export function stateAt(j: Journey, step: number): S { const s = base(); j.start(s); for (const x of j.steps.slice(0, step)) for (const a of x.acts) { if (a.a === 'set') a.f(s); else if (a.a === 'click') a.f?.(s); else if (a.a === 'type') a.f(s, a.text) } return s }
type Hand = { x: number; y: number; ms: number; seen: boolean; down: number }

export function Player() {
  const still = useRef(matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [who, setWho] = useState(() => Math.max(0, JOURNEYS.findIndex(j => '#' + j.key === location.hash)))
  const [step, setStep] = useState(0); const [on, setOn] = useState(!still.current); const [speed, setSpeed] = useState(1); const [done, setDone] = useState(false); const [intro, setIntro] = useState(false)
  const j = JOURNEYS[who]!; const [s, setS] = useState(() => stateAt(j, 0)); const [hand, setHand] = useState<Hand>({ x: 760, y: 560, ms: 0, seen: false, down: 0 })
  const cam = useRef<HTMLDivElement>(null); const frame = useRef<HTMLDivElement>(null); const [k, setK] = useState(1)
  const live = useRef({ on, speed, run: 0 }); live.current.on = on; live.current.speed = speed
  useLayoutEffect(() => { const fit = () => { const b = frame.current!.getBoundingClientRect(); setK(Math.min(b.width / W, b.height / H)) }; fit(); const o = new ResizeObserver(fit); o.observe(frame.current!); return () => o.disconnect() }, [])
  const sleep = useCallback((ms: number, run: number) => new Promise<boolean>(go => { let left = ms; let was = performance.now(); const tick = (now: number) => { if (live.current.run !== run) return go(false); if (live.current.on) left -= (now - was) * live.current.speed; was = now; if (left <= 0) go(true); else requestAnimationFrame(tick) }; requestAnimationFrame(tick) }), [])
  const spot = (t: string) => { const el = cam.current?.querySelector(`[data-t="${CSS.escape(t)}"]`); if (!el || !cam.current) return null; const a = el.getBoundingClientRect(); const b = cam.current.getBoundingClientRect(); const z = b.width / W; return { x: (a.left - b.left + Math.min(a.width * .5, t.startsWith('line') ? 180 : 150)) / z, y: (a.top - b.top + a.height * .55) / z } }
  const play = useCallback(async (jo: Journey, from: number) => {
    const run = ++live.current.run; const cur = stateAt(jo, from); const show = () => setS(structuredClone(cur)); show(); setDone(false); setHand(h => ({ ...h, seen: false }))
    let at = { x: 760, y: 560 }
    const go = async (t: string) => { const p = spot(t); if (!p) return true; const ms = Math.min(1000, 320 + Math.hypot(p.x - at.x, p.y - at.y) * .75); at = p; setHand(h => ({ ...p, ms: ms / live.current.speed, seen: true, down: h.down })); return sleep(ms + 120, run) }
    const act = async (a: Act): Promise<boolean> => {
      if (a.a === 'wait') return sleep(a.ms, run)
      if (a.a === 'hide') { setHand(h => ({ ...h, seen: false })); return true }
      if (a.a === 'to') return go(a.t)
      if (a.a === 'set') { a.f(cur); show(); return sleep(a.ms ?? 600, run) }
      if (a.a === 'click') { if (!(await go(a.t))) return false; setHand(h => ({ ...h, down: h.down + 1 })); if (!(await sleep(170, run))) return false; a.f?.(cur); show(); return sleep(380, run) }
      const all = [...a.text]; for (let i = 1; i <= all.length; i++) { a.f(cur, all.slice(0, i).join('')); show(); if (!(await sleep(1000 / (a.cps ?? 16), run))) return false } return sleep(250, run)
    }
    setIntro(from === 0); if (!(await sleep(from === 0 ? 900 + jo.line.length * 95 : 200, run))) return; setIntro(false)
    for (let i = from; i < jo.steps.length; i++) { setStep(i); const x = jo.steps[i]!; const t0 = performance.now(); if (!(await sleep(1300, run))) return; for (const a of x.acts) if (!(await act(a))) return; if (!(await sleep(Math.max(900, reading(x) - (performance.now() - t0) * live.current.speed), run))) return }
    if (live.current.run === run) { setDone(true); setOn(false) }
  }, [sleep])
  useEffect(() => { if (still.current) return; void play(JOURNEYS[who]!, 0); return () => { live.current.run++ } }, [])
  const jump = (w: number, n: number, keep = on) => { const jo = JOURNEYS[w]!; const at = Math.min(Math.max(n, 0), jo.steps.length - 1); setWho(w); setStep(at); history.replaceState(null, '', '#' + jo.key); if (still.current) { setS(stateAt(jo, at + 1)); setDone(at === jo.steps.length - 1); return } setOn(keep); void play(jo, at) }
  const toggle = () => { if (done) return jump(who, 0, true); if (still.current) return jump(who, step + 1); setOn(!on) }
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === ' ') { e.preventDefault(); toggle() } else if (e.key === 'ArrowRight') jump(who, step + 1, true); else if (e.key === 'ArrowLeft') jump(who, step - 1, true) }; addEventListener('keydown', key); return () => removeEventListener('keydown', key) })
  const now = j.steps[step]!; const next = JOURNEYS[(who + 1) % JOURNEYS.length]!
  return <main className="player" style={{ '--speed': speed } as React.CSSProperties} data-paused={!on}>
    <nav className="tabs" aria-label="旅程">{JOURNEYS.map((x, i) => <button key={x.key} aria-pressed={i === who} onClick={() => jump(i, 0, true)}>{x.name}</button>)}</nav>
    <div className="frame" ref={frame}><div className="stage" style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${k})` }}><div className="cam" ref={cam} data-close={!intro && CLOSE.has(now.look ?? 'all')} data-type={!intro && now.look === 'type'} style={{ transform: intro ? 'none' : CAM[now.look ?? 'all'] }}><Scene s={s} />
      <div className="hand" data-seen={hand.seen} style={{ transform: `translate(${hand.x}px, ${hand.y}px)`, transitionDuration: `${hand.ms}ms, 160ms` }}>{s.drag !== '' && <span className="drag">{s.drag}</span>}{hand.down > 0 && <span className="press" key={hand.down} />}<svg viewBox="0 0 24 24" width="30" height="30"><path d="M5 3l14 8.200-6.300 1.500L9.500 19z" /></svg></div></div></div></div>
    <footer>{intro ? <p className="say" data-intro="true" key={'i' + who}><span><strong>{j.line}</strong></span></p> : <p className="say" aria-live="polite"><b data-who={now.who} key={who + '-' + step + 'w'}>{now.who}</b><span key={who + '-' + step}><strong>{now.say}</strong>{now.more && <small>{now.more}</small>}</span></p>}
      <div className="ctl"><button aria-label="上一步" onClick={() => jump(who, step - 1, true)}><BackIcon size={18} /></button><button className="go" aria-label={done ? '重看' : on ? '暂停' : '播放'} onClick={toggle}>{done ? <RetryIcon size={20} /> : on ? <PauseIcon size={20} /> : <PlayIcon size={20} />}</button><button aria-label="下一步" onClick={() => jump(who, step + 1, true)}><BackIcon size={18} style={{ transform: 'scaleX(-1)' }} /></button>
        <ol>{j.steps.map((x, i) => <li key={i}><button aria-label={`第 ${i + 1} 步：${x.say}`} aria-current={i === step ? 'step' : undefined} data-past={i < step || done} onClick={() => jump(who, i, true)} /></li>)}</ol>
        <button className="speed" onClick={() => setSpeed(speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1)}>{speed} 倍</button>{done && <button className="next" onClick={() => jump((who + 1) % JOURNEYS.length, 0, true)}>接着看：{next.name}</button>}</div></footer></main>
}
