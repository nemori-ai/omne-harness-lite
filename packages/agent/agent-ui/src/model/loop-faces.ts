import {
  STATE_LABELS,
  type LineEnd,
  type LineFaces,
  type LineLinkFace,
  type LineState,
  type LineStopFace,
} from '@omne-harness/ui-kit'
import type { Chart, ChartStop, LoopStep } from './loop-chart.ts'

export type RegionShown = Readonly<{
  path: readonly number[]
  node: string
  walked: readonly Readonly<{
    node: string
    exit: string
    route: number
    times: number
    max?: number
  }>[]
  shares?: readonly string[]
}>
export type ExitShown = Readonly<{ node: string; exit: string; to: string; times: number }>
export type ShareCount = Readonly<{
  node: string
  returned: number
  raised: number
  withdrawn: number
}>

/** What the map shows of where an execution is: none open, one open it cannot read, where a live one stands, or how one ended. */
export type Standing =
  | Readonly<{ kind: 'resting' }>
  | Readonly<{ kind: 'unread' }>
  | Readonly<{
      kind: 'live'
      regions: readonly RegionShown[]
      exits: readonly ExitShown[]
      detached: readonly Readonly<{ node: string; session?: string }>[]
    }>
  | Readonly<{
      kind: 'ended'
      exits: readonly ExitShown[]
      shares: readonly ShareCount[]
      stopped: readonly Readonly<{ node: string; times: number }>[]
    }>

const KINDS: Readonly<Record<string, readonly [glyph: string, words: string]>> = {
  take: ['intake', '取输入'],
  model: ['model', '模型调用'],
  act: ['act', '执行动作'],
  compact: ['compact', '压缩'],
  tool: ['tool', '工具调用'],
  code: ['code', '跑一段程序'],
  runtime_context: ['context', '读运行时上下文'],
  media: ['media', '取媒体'],
  chat: ['chat', '模型调用（对话）'],
  decide: ['decide', '模型调用（选一个）'],
  generate: ['generate', '生成'],
  embed: ['alike', '模型调用（找相近）'],
  rerank: ['ranked', '模型调用（排先后）'],
  live_open: ['call', '接通'],
  live_say: ['speak', '说'],
  live_end: ['hangup', '挂断'],
  agent: ['assistant', '派 agent'],
  workflow: ['workflow', '发起工作流'],
  finish: ['done', '完成'],
  choice: ['choice', '判断'],
  map: ['each', '各跑一份'],
}
const PERSON: readonly [string, string] = ['intake', '等人说话']
const END_WORDS = { fail: STATE_LABELS.failed, raise: '出错', return: '交回' } as const
const OFFICIAL_TITLES: Readonly<Record<string, string>> = {
  take: '取输入',
  model: '模型调用',
  wait_person: PERSON[1],
  act: '执行动作',
  compact: '压缩',
  finish: '完成',
}

const key = ({ node, exit, to }: LoopStep): string => `${node}\u0000${exit}\u0000${to}`
const joined = (path: readonly string[]): string => path.join('/')

type Tally = Readonly<{
  all: number
  running: number
  done: number
  failed: number
  stopped: number
}>
type Reading = Readonly<{
  counts: ReadonlyMap<string, number>
  reached: ReadonlySet<string>
  standing: ReadonlyMap<string, number>
  bounds: ReadonlyMap<string, readonly [times: number, max: number]>
  shares: ReadonlyMap<string, Tally>
  stopped: ReadonlySet<string>
  sent: ReadonlyMap<string, number>
}>
type Located = RegionShown & Readonly<{ at: string; within: string }>
type Place = Readonly<{ at: string; within: string; level: Chart; stop: ChartStop; top: boolean }>

const NOTHING: Reading = {
  counts: new Map(),
  reached: new Set(),
  standing: new Map(),
  bounds: new Map(),
  shares: new Map(),
  stopped: new Set(),
  sent: new Map(),
}

/** Where each region stands, by the path of the node it stands on, its maps' bodies under the map. */
function locations(regions: readonly RegionShown[]): Located[] {
  const placed = new Map<string, Located>()
  for (const region of regions.toSorted((one, other) => one.path.length - other.path.length)) {
    const parent =
      region.path.length === 0 ? null : placed.get(JSON.stringify(region.path.slice(0, -1)))!
    const within = parent === null ? '' : `${parent.at}/`
    placed.set(JSON.stringify(region.path), { ...region, at: `${within}${region.node}`, within })
  }
  return [...placed.values()]
}

function tallyOf(shares: readonly string[]): Tally {
  const count = (...states: string[]) => shares.filter(share => states.includes(share)).length
  return {
    all: shares.length,
    running: count('open', 'withdrawing'),
    done: count('returned'),
    failed: count('raised'),
    stopped: count('withdrawn'),
  }
}

const enclosing = (node: string): string[] =>
  node.split('/').map((_, last, parts) => joined(parts.slice(0, last + 1)))

const arrivalOf = ({ node, to }: ExitShown): string =>
  `${node.slice(0, node.lastIndexOf('/') + 1)}${to}`

function countsOf(exits: readonly ExitShown[]): Pick<Reading, 'counts' | 'reached'> {
  return {
    counts: new Map(exits.map(count => [key(count), count.times])),
    reached: new Set(
      exits.filter(({ times }) => times > 0).flatMap(way => [way.node, arrivalOf(way)]),
    ),
  }
}

function liveReading(live: Extract<Standing, { kind: 'live' }>): Reading {
  const { regions, exits } = live
  const standing = new Map<string, number>()
  const bounds = new Map<string, readonly [number, number]>()
  const shares = new Map<string, Tally>()
  for (const region of locations(regions)) {
    standing.set(region.at, (standing.get(region.at) ?? 0) + 1)
    if (region.shares !== undefined) shares.set(region.at, tallyOf(region.shares))
    for (const { node, times, max } of region.walked) {
      if (max === undefined) continue
      const at = `${region.within}${node}`
      bounds.set(at, [Math.max(times, bounds.get(at)?.[0] ?? 0), max])
    }
  }
  const sent = new Map<string, number>()
  for (const [, path] of sentOut(live)) {
    const at = joined(path)
    sent.set(at, (sent.get(at) ?? 0) + 1)
  }
  return { ...NOTHING, ...countsOf(exits), standing, bounds, shares, sent }
}

function endedReading(ended: Extract<Standing, { kind: 'ended' }>): Reading {
  const shares = new Map(
    ended.shares.map(({ node, returned, raised, withdrawn }): [string, Tally] => [
      node,
      {
        all: returned + raised + withdrawn,
        running: 0,
        done: returned,
        failed: raised,
        stopped: withdrawn,
      },
    ]),
  )
  return {
    ...NOTHING,
    ...countsOf(ended.exits),
    shares,
    stopped: new Set(ended.stopped.flatMap(({ node }) => enclosing(node))),
  }
}

function readingOf(standing: Standing): Reading {
  switch (standing.kind) {
    case 'resting':
    case 'unread':
      return NOTHING
    case 'live':
      return liveReading(standing)
    case 'ended':
      return endedReading(standing)
  }
}

const levelAt = (chart: Chart, path: readonly string[]): Chart =>
  path.reduce((level, name) => level.stops.find(stop => stop.id === name)!.body!, chart)

function placeOf(chart: Chart, path: readonly string[]): Place {
  const outer = path.slice(0, -1)
  const level = levelAt(chart, outer)
  const stop = level.stops.find(held => held.id === path.at(-1))!
  return {
    at: joined(path),
    within: outer.length === 0 ? '' : `${joined(outer)}/`,
    level,
    stop,
    top: outer.length === 0,
  }
}

const counted = (reading: Reading, within: string, step: LoopStep): number =>
  reading.counts.get(key({ ...step, node: `${within}${step.node}` })) ?? 0

function stateOf(reading: Reading, { at, stop }: Place): LineState {
  if (reading.standing.has(at)) return stop.kind === 'take' ? 'waiting' : 'doing'
  if (reading.stopped.has(at)) return 'stopped'
  return reading.reached.has(at) ? 'walked' : 'ahead'
}

function sharesSaid({ all, running, done, failed, stopped }: Tally): string {
  const parts: readonly (readonly [number, string])[] = [
    [running, '在跑'],
    [done, '做完'],
    [failed, STATE_LABELS.failed],
    [stopped, '被停下'],
  ]
  const said = parts.filter(([count]) => count > 0).map(([count, word]) => `${word} ${count}`)
  return [`${all} 份`, ...said].join(' · ')
}

function roundsSaid(reading: Reading, { within, level, stop, top }: Place): string | null {
  const back = level.lines
    .filter(line => line.to === stop.id && line.back)
    .flatMap(line => line.arrivals)
    .reduce((sum, step) => sum + counted(reading, within, step), 0)
  if (back === 0) return null
  return top && level.start === stop.id ? `第 ${back + 1} 圈` : `×${back + 1}`
}

function tailOf(reading: Reading, place: Place): string | null {
  if (reading.stopped.has(place.at)) return '被停下'
  const shares = reading.shares.get(place.at)
  if (shares !== undefined) return sharesSaid(shares)
  const sent = reading.sent.get(place.at)
  if (sent !== undefined) return `派出 ${sent}`
  const here = reading.standing.get(place.at) ?? 0
  if (here > 1) return `${here} 份`
  const bound = reading.bounds.get(place.at)
  if (bound !== undefined) return `回 ${bound[0]}/${bound[1]}`
  return roundsSaid(reading, place)
}

function endsOf(reading: Reading, { within, stop, top }: Place): LineEnd[] {
  return [...new Set(stop.ends.map(({ kind }) => kind))].map(kind => {
    const mine = stop.ends.filter(end => end.kind === kind)
    const times = mine.reduce((sum, end) => sum + counted(reading, within, end.arrival), 0)
    return {
      key: kind,
      label: END_WORDS[kind],
      tone: kind === 'return' ? 'plain' : 'failed',
      walked: times > 0,
      count: times > 1 || (times > 0 && !top) ? times : null,
      hint: mine.some(end => end.vetoed) ? '被否决' : null,
    }
  })
}

function titleOf({ stop, top }: Place, state: LineState, official: boolean): string {
  if (state === 'waiting') return '等你说话'
  return (official && top ? OFFICIAL_TITLES[stop.id] : undefined) ?? stop.id
}

/** Which stop sent each session a live run dispatched, by the path of the stop. */
export function sentOut(standing: Standing): ReadonlyMap<string, readonly string[]> {
  const sent = new Map<string, readonly string[]>()
  if (standing.kind !== 'live') return sent
  for (const { node, session } of standing.detached)
    if (session !== undefined) sent.set(session, node.split('/'))
  return sent
}

/** Where a live run stands now on the top line: a stop waiting for a person first, else a stop at work. */
export function nowStop(chart: Chart, faces: LineFaces): LineStopFace | undefined {
  const top = chart.stops.map(stop => faces.stop([stop.id]))
  return top.find(face => face.state === 'waiting') ?? top.find(face => face.state === 'doing')
}

const SENDING: ReadonlySet<string> = new Set(['agent', 'workflow', 'act', 'tool'])

export function agentsAwaited(chart: Chart, standing: Standing): number {
  if (standing.kind !== 'live') return 0
  return locations(standing.regions).filter(({ at }) => {
    const path = at.split('/')
    const stop = levelAt(chart, path.slice(0, -1)).stops.find(held => held.id === path.at(-1))
    return stop !== undefined && SENDING.has(stop.kind)
  }).length
}

/** How a run ended, by what its top ends and its stopped calls say. */
export function endedAs(
  chart: Chart,
  ended: Extract<Standing, { kind: 'ended' }>,
): 'done' | 'failed' | 'stopped' {
  if (ended.stopped.length > 0) return 'stopped'
  const reading = endedReading(ended)
  const failed = chart.stops.some(stop =>
    stop.ends.some(end => counted(reading, '', end.arrival) > 0),
  )
  return failed ? 'failed' : 'done'
}

/** The faces of a chart under a standing: each stop's state, words and tail, each line walked or not. */
export function facesOf(chart: Chart, standing: Standing, official: boolean): LineFaces {
  const reading = readingOf(standing)
  const asking = (place: Place): boolean =>
    standing.kind === 'resting' &&
    place.top &&
    place.stop.id === chart.start &&
    place.stop.kind === 'take'
  return {
    stop(path): LineStopFace {
      const place = placeOf(chart, path)
      const [icon, words] = place.stop.person
        ? PERSON
        : (KINDS[place.stop.kind] ?? ['unknown', place.stop.kind])
      const state = asking(place) ? 'waiting' : stateOf(reading, place)
      const title = titleOf(place, state, official)
      return {
        title,
        icon,
        hint: words,
        aside: null,
        ends: endsOf(reading, place),
        state,
        tail: tailOf(reading, place),
      }
    },
    link(path, { from, to, back }): LineLinkFace {
      const line = levelAt(chart, path).lines.find(
        held => held.from === from && held.to === to && held.back === back,
      )!
      const within = path.length === 0 ? '' : `${joined(path)}/`
      const where = (point: string): 'doing' | 'walked' | 'ahead' =>
        reading.standing.has(`${within}${point}`)
          ? 'doing'
          : reading.reached.has(`${within}${point}`)
            ? 'walked'
            : 'ahead'
      return {
        walked: line.arrivals.some(step => counted(reading, within, step) > 0),
        beads: line.beads.map(bead => ({
          key: bead.point,
          hint: `环的点：${bead.name}`,
          state: where(bead.point),
        })),
        hint: null,
      }
    },
  }
}
