import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { SessionLoopBody } from '@omne-harness/agent-protocol'
import {
  InlineNotice,
  LineMap,
  LoadingIndicator,
  LoadingState,
  type LineFaces,
  type LineState,
} from '@omne-harness/ui-kit'
import { graphOf, isOfficial, nameOf, standingOf } from '../model/loop-body.ts'
import { regionOf, type Chart } from '../model/loop-chart.ts'
import { agentsAwaited, facesOf, nowStop, sentOut } from '../model/loop-faces.ts'
import type { LoopDriver } from '../model/loop-driver.ts'
import type { LoopView } from '../model/loop-machine.ts'
import { endedWords, PROBLEM_WORDS, rowOf } from '../model/loop-row.ts'

type Source = Pick<LoopDriver, 'subscribe' | 'view'>
/** Which stop sent each session the run dispatched: the session, and the title of the stop. */
export type OnDispatched = (sent: ReadonlyMap<string, string>) => void
/** The stop the person picked on the map, by its path, with its title and how it stands; none before a pick. */
export type Picked = Readonly<{ path: readonly string[]; title: string; state: LineState }>
export type OnSelect = (picked: Picked | null) => void
export type OnAwaiting = (count: number) => void
type Reports = Readonly<{
  onDispatched?: OnDispatched | undefined
  onSelect?: OnSelect | undefined
  onAwaiting?: OnAwaiting | undefined
}>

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

function nowOf(body: SessionLoopBody, faces: LineFaces, chart: Chart, ended: boolean): string {
  if (body.kind === 'undriven') return '这一次执行开着，读不出它站在哪。'
  if (body.kind === 'idle')
    return ended && body.last !== undefined
      ? endedWords(chart, faces, { kind: 'ended', ...body.last.standing })
      : '等你说话。'
  const here = nowStop(chart, faces)
  if (here === undefined) return '正在推进。'
  return here.state === 'waiting' ? '等你说话。' : `正在做：${here.title}。`
}

/** What the drawing tells its caller, each only when it changes: the sessions sent out, by stop; the stop picked; how many places the run waits at for a call that may have sent an agent. */
function useReports(
  faces: LineFaces | null,
  standing: ReturnType<typeof standingOf>,
  selected: readonly string[] | null,
  awaiting: number,
  { onDispatched, onSelect, onAwaiting }: Reports,
): void {
  useEffect(() => {
    onAwaiting?.(awaiting)
  }, [awaiting, onAwaiting])
  const sent = JSON.stringify(
    faces === null
      ? []
      : [...sentOut(standing)].map(([session, path]) => [session, faces.stop(path).title]),
  )
  useEffect(() => {
    onDispatched?.(new Map(JSON.parse(sent) as [string, string][]))
  }, [sent, onDispatched])
  const face = selected === null || faces === null ? null : faces.stop(selected)
  const picked = JSON.stringify(
    face === null ? null : { path: selected, title: face.title, state: face.state },
  )
  useEffect(() => {
    onSelect?.(JSON.parse(picked) as Picked | null)
  }, [picked, onSelect])
}

function Drawn({
  body,
  ended,
  live,
  reports,
}: {
  body: SessionLoopBody
  ended: boolean
  live: boolean
  reports: Reports
}) {
  const [selected, setSelected] = useState<readonly string[] | null>(null)
  const drawing = useMemo(() => {
    const chart = graphOf(body)
    return chart === null ? null : { chart, region: regionOf(chart) }
  }, [body])
  const standing = standingOf(body, ended)
  const shown =
    drawing === null
      ? null
      : { ...drawing, faces: facesOf(drawing.chart, standing, isOfficial(body)) }
  const awaiting = shown === null ? 0 : agentsAwaited(shown.chart, standing)
  useReports(shown?.faces ?? null, standing, selected, awaiting, reports)
  if (shown === null) return <InlineNotice tone="unknown" title="这张环图读不出。" still />
  const { chart, region, faces } = shown
  const name = nameOf(body)
  return (
    <>
      <p className="agent-loop-now">
        <span className="agent-loop-name">{name}</span>
        {live ? nowOf(body, faces, chart, ended) : '下面是断开之前的样子。'}
      </p>
      <LineMap
        label={`${name}的线路`}
        region={region}
        faces={live ? faces : stale(faces)}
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
  ...reports
}: Readonly<{ driver: Source; ended: boolean }> & Reports) {
  const view: LoopView = useSyncExternalStore(driver.subscribe, () => driver.view)
  const { shown, link, problem } = view
  return (
    <section className="agent-loop" aria-label="环">
      {link === 'lost' && problem !== 'denied' && (
        <InlineNotice tone="caution" title="连接断了，正在重连。" still />
      )}
      {problem !== null && <InlineNotice tone="unknown" title={PROBLEM_WORDS[problem]} still />}
      {shown === null ? (
        problem === null && <LoadingState label="正在读这个会话的环" />
      ) : (
        <Drawn body={shown} ended={ended} live={link !== 'lost'} reports={reports} />
      )}
    </section>
  )
}

/** One row of a session's loop: its name, where it stands or how it ended, three drops while it runs. */
export function SessionLoopRow({
  driver,
  onRunning,
}: {
  readonly driver: Source
  readonly onRunning?: ((running: boolean) => void) | undefined
}) {
  const row = rowOf(useSyncExternalStore(driver.subscribe, () => driver.view))
  const running = row.kind === 'said' && row.running
  useEffect(() => {
    onRunning?.(running)
  }, [running, onRunning])
  if (row.kind === 'reading') return <LoadingState label="正在读" className="agent-loop-row" />
  return (
    <span className="agent-loop-row">
      {row.name !== '' && <span className="agent-loop-name">{row.name}</span>}
      <span>{row.now}</span>
      {row.running && <LoadingIndicator size="sm" />}
    </span>
  )
}
