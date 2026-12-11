import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FigureLabel, ObservationFrame, type FigureLabelLine } from '@omne-harness/ui-kit'
import './observe.css'

type Rect = Readonly<{ x: number; y: number; width: number; height: number }>
type At = Readonly<{ x: number; y: number }>
type Look = 'watching' | 'paused'
type Hover =
  | Readonly<{ kind: 'window'; name: string; rect: Rect; covered: readonly Rect[] }>
  | Readonly<{ kind: 'own' }>
  | Readonly<{ kind: 'none' }>
type Pointed = Readonly<{ x: number; y: number; words: string }>
type Marked = Readonly<{
  lend: string
  rect: Rect
  covered: readonly Rect[]
  look: Look
  point: Pointed | null
}>
type View = Readonly<{
  app: string
  pick: Readonly<{ why: string; at: At | null; hover: Hover | null }> | null
  marks: readonly Marked[]
}>

const HOST = '/device/observe/host'
const ticket = new URLSearchParams(window.location.search).get('ticket') ?? ''
const NOTHING: View = { app: '', pick: null, marks: [] }
/** How far the slip keeps from the pointer, and how far the tag sits in from the corner of its window. */
const POINTER = 14
const TAG_INSET = 12
/** The room a tag needs over its window to sit on the frame's top edge; with less it sits just inside. */
const TAG_ROOM = 40
/** The ring drawn where the agent pointed, and how far its words sit from it. */
const RING = 22
const RING_WORDS = 10

const post = (what: string, body?: unknown) =>
  fetch(`${HOST}/${what}?ticket=${encodeURIComponent(ticket)}`, {
    method: 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => undefined)

/** What the main process tells this layer to draw; the layer asks once it can hear. */
function useView(): View {
  const [view, keep] = useState<View>(NOTHING)
  useEffect(() => {
    Object.defineProperty(window, 'omneObserve', { value: keep, configurable: true })
    void post('ready')
  }, [])
  return view
}

const viewport = (): Rect => ({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight })
const around = ({ x, y }: At, by: number): Rect => ({
  x: x - by,
  y: y - by,
  width: by * 2,
  height: by * 2,
})

function wordsOf(app: string, why: string, hover: Hover | null): readonly FigureLabelLine[] {
  const asked: FigureLabelLine[] = why === '' ? [] : [{ text: why }]
  if (hover === null || hover.kind === 'none')
    return [{ text: '这里没有可看的窗口' }, { text: '按 Esc 不选了' }, ...asked]
  if (hover.kind === 'own') return [{ text: `${app} 自己的窗口不给看` }, { text: '点一下不选了' }]
  return [{ text: hover.name }, { text: '点一下让它看 · 按住 ⇧ 接着选', tone: 'hint' }, ...asked]
}

/** The window under the pointer, in the figure's own ink, and a slip beside the pointer saying what a click does. */
function Picking({ app, pick }: Readonly<{ app: string; pick: NonNullable<View['pick']> }>) {
  const { at, hover, why } = pick
  const pointer = useMemo(() => (at === null ? null : around(at, POINTER)), [at])
  const rect = hover?.kind === 'window' ? hover.rect : null
  return (
    <>
      <ObservationFrame
        data-observe="pick"
        rect={rect}
        covered={hover?.kind === 'window' ? hover.covered : []}
        figure={pointer ?? around({ x: 0, y: 0 }, POINTER)}
      />
      {pointer === null ? null : (
        <FigureLabel
          data-observe="slip"
          figure={pointer}
          bounds={viewport()}
          lines={wordsOf(app, why, hover)}
        />
      )}
    </>
  )
}

/**
 * Where the agent pointed, inside a window it is watching: the same ink frame the host draws around a watched
 * window, small, around the place, with the words the agent called it.
 *
 * It is the host's mark, like the window's frame: the page cannot draw it anywhere else, it takes no pointer,
 * and it leaves on its own. The person sees it over their own window, so it says as little as it can.
 */
function Pointing({ at }: Readonly<{ at: Pointed }>) {
  const rect = useMemo(
    () => ({ x: at.x - RING, y: at.y - RING, width: RING * 2, height: RING * 2 }),
    [at.x, at.y],
  )
  const corner = useMemo(() => ({ x: rect.x, y: rect.y, width: 0, height: 0 }), [rect.x, rect.y])
  return (
    <>
      <ObservationFrame data-observe="point" rect={rect} covered={[]} figure={corner} closed />
      {at.words === '' ? null : (
        <p
          className="omne-figure-label observe-point-words"
          data-observe="point-words"
          style={{ left: at.x, top: rect.y + rect.height }}
        >
          <span className="omne-figure-label-line">{at.words}</span>
        </p>
      )}
    </>
  )
}

/** One lent window: the frame shut around it while it is watched, open and faint while it is paused. */
function Mark({ app, mark }: Readonly<{ app: string; mark: Marked }>) {
  const { lend, rect, covered, look } = mark
  const corner = useMemo(
    () => ({ x: rect.x + TAG_INSET, y: rect.y, width: 0, height: 0 }),
    [rect.x, rect.y],
  )
  const told = useRef(false)
  useEffect(() => {
    if (told.current) return undefined
    let frame = 0
    const look = () => {
      const written = document.querySelector(
        `[data-observe-lend="${lend}"][data-state]:not([data-state="writing"])`,
      )
      if (written === null) {
        frame = requestAnimationFrame(look)
        return
      }
      told.current = true
      void post('drawn', { lend })
    }
    frame = requestAnimationFrame(look)
    return () => cancelAnimationFrame(frame)
  }, [lend, rect])
  return (
    <div className="observe-mark" data-look={look}>
      <ObservationFrame
        data-observe="mark"
        data-observe-lend={lend}
        rect={rect}
        covered={covered}
        figure={corner}
        closed={look === 'watching'}
      />
      {mark.point === null ? null : <Pointing at={mark.point} />}
      <p
        className="omne-figure-label observe-tag"
        data-observe="tag"
        data-above={rect.y >= TAG_ROOM ? 'true' : 'false'}
        style={{ left: corner.x, top: rect.y }}
      >
        <span className="omne-figure-label-line">
          {look === 'watching' ? `${app} 在看` : `${app} 先不看了`}
        </span>
      </p>
    </div>
  )
}

function Layer() {
  const view = useView()
  const picking = view.pick !== null
  const last = useRef(0)
  useEffect(() => {
    if (!picking) return undefined
    const moved = (event: PointerEvent) => {
      cancelAnimationFrame(last.current)
      const at = { x: event.clientX, y: event.clientY }
      last.current = requestAnimationFrame(() => void post('point', at))
    }
    const pressed = (event: PointerEvent) => {
      if (event.button !== 0) return
      void post('click', { x: event.clientX, y: event.clientY, more: event.shiftKey })
    }
    const keyed = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void post('escape')
    }
    window.addEventListener('pointermove', moved)
    window.addEventListener('pointerdown', pressed)
    window.addEventListener('keydown', keyed)
    return () => {
      cancelAnimationFrame(last.current)
      window.removeEventListener('pointermove', moved)
      window.removeEventListener('pointerdown', pressed)
      window.removeEventListener('keydown', keyed)
    }
  }, [picking])
  return (
    <main className="observe-layer" data-picking={picking ? 'true' : 'false'}>
      {view.marks.map(mark => (
        <Mark key={mark.lend} app={view.app} mark={mark} />
      ))}
      {view.pick === null ? null : <Picking app={view.app} pick={view.pick} />}
    </main>
  )
}

const root = document.getElementById('root')
if (root !== null) createRoot(root).render(<Layer />)
