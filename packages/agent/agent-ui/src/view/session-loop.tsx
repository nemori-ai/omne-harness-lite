import { useMemo, useState, useSyncExternalStore } from 'react'
import type { SessionLoopBody } from '@omne-harness/agent-protocol'
import { writeJsonText } from '@omne-harness/json-text'
import { InlineNotice, LineMap, LoadingState, type LineFaces } from '@omne-harness/ui-kit'
import { chartOf, regionOf, type Chart } from '../model/loop-chart.ts'
import { facesOf, type Standing } from '../model/loop-faces.ts'
import type { LoopDriver } from '../model/loop-driver.ts'
import type { LoopView } from '../model/loop-machine.ts'

const OFFICIAL = 'default'

type Pin = Extract<SessionLoopBody, { kind: 'idle' }>['next']['pin']

const nameOf = (pin: Pin): string =>
  pin.kind === 'graph' ? '交来的图' : pin.name === OFFICIAL ? '官方环' : pin.name

function pinOf(body: SessionLoopBody): Pin {
  return body.kind === 'idle' ? body.next.pin : body.loop.pin
}

function graphOf(body: SessionLoopBody): Chart | null {
  const graph = body.kind === 'idle' ? body.next.graph : body.loop.graph
  return chartOf(JSON.parse(writeJsonText(graph)))
}

function standingOf(body: SessionLoopBody, ended: boolean): Standing {
  if (body.kind === 'driven') return { kind: 'live', ...body.standing }
  if (body.kind === 'undriven') return { kind: 'unread' }
  if (body.kind === 'idle' && ended && body.last !== undefined)
    return { kind: 'ended', ...body.last.standing }
  return { kind: 'resting' }
}

/** While the frames do not come, nothing on the map says it is happening now: what stood is drawn as walked. */
function stale(faces: LineFaces): LineFaces {
  return {
    stop: path => {
      const face = faces.stop(path)
      return face.state === 'doing' || face.state === 'waiting'
        ? { ...face, state: 'walked', tail: null }
        : face
    },
    link: (path, link) => {
      const face = faces.link(path, link)
      return {
        ...face,
        beads: face.beads.map(bead =>
          bead.state === 'doing' ? { ...bead, state: 'walked' } : bead,
        ),
      }
    },
  }
}

const PROBLEMS = {
  'not-found': '这个会话不在了。',
  denied: '没有权限看这个会话的环。',
  unreadable: '现在读不出这个会话的环，过一会儿再试。',
} as const

function nowOf(body: SessionLoopBody, faces: LineFaces, chart: Chart, ended: boolean): string {
  if (body.kind === 'undriven') return '这一次执行开着，读不出它站在哪。'
  if (body.kind === 'idle')
    return ended && body.last !== undefined ? '上一次走过的路。' : '等你说话。'
  const states = chart.stops.map(stop => [stop.id, faces.stop([stop.id])] as const)
  if (states.some(([, face]) => face.state === 'waiting')) return '等你说话。'
  const doing = states.find(([, face]) => face.state === 'doing')
  return doing === undefined ? '正在推进。' : `正在做：${doing[1].title}。`
}

function Drawn({ body, ended, live }: { body: SessionLoopBody; ended: boolean; live: boolean }) {
  const [selected, setSelected] = useState<readonly string[] | null>(null)
  const chart = useMemo(() => graphOf(body), [body])
  const region = useMemo(() => (chart === null ? null : regionOf(chart)), [chart])
  if (chart === null || region === null)
    return <InlineNotice tone="unknown" title="这张环图读不出。" still />
  const pin = pinOf(body)
  const official = pin.kind === 'named' && pin.name === OFFICIAL
  const faces = facesOf(chart, standingOf(body, ended), official)
  const shown = live ? faces : stale(faces)
  return (
    <>
      <p className="agent-loop-now">
        <span className="agent-loop-name">{nameOf(pin)}</span>
        {live ? nowOf(body, faces, chart, ended) : '下面是断开之前的样子。'}
      </p>
      <LineMap
        label={`${nameOf(pin)}的线路`}
        region={region}
        faces={shown}
        selected={selected}
        onSelect={setSelected}
      />
    </>
  )
}

/** The loop of one session, as the server says it stands: drawn by the line map of the shared kit. */
export function SessionLoop({
  driver,
  ended,
}: {
  readonly driver: Pick<LoopDriver, 'subscribe' | 'view'>
  readonly ended: boolean
}) {
  const view: LoopView = useSyncExternalStore(driver.subscribe, () => driver.view)
  const { shown, link, problem } = view
  return (
    <section className="agent-loop" aria-label="环">
      {link === 'lost' && problem !== 'denied' && (
        <InlineNotice tone="caution" title="连接断了，正在重连。" still />
      )}
      {problem !== null && <InlineNotice tone="unknown" title={PROBLEMS[problem]} still />}
      {shown === null ? (
        problem === null && <LoadingState label="正在读这个会话的环" />
      ) : (
        <Drawn body={shown} ended={ended} live={link !== 'lost'} />
      )}
    </section>
  )
}
