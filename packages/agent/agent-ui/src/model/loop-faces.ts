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

/** What the map shows of where an execution is: nothing yet, where a live one stands, or how one ended. */
export type Standing =
  | Readonly<{ kind: 'resting' }>
  | Readonly<{ kind: 'live'; regions: readonly RegionShown[]; exits: readonly ExitShown[] }>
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
  left: ReadonlySet<string>
  standing: ReadonlyMap<string, number>
  walked: ReadonlyMap<string, readonly [number, number]>
  shares: ReadonlyMap<string, Tally>
  stopped: ReadonlySet<string>
}>

/** Where each region stands, by the path of the node it stands on, its maps' bodies under the map. */
function locations(
  regions: readonly RegionShown[],
): Map<string, RegionShown & { at: string; within: string }> {
  const placed = new Map<string, RegionShown & { at: string; within: string }>()
  for (const region of regions) {
    const parent =
      region.path.length === 0 ? null : placed.get(JSON.stringify(region.path.slice(0, -1)))
    const within = parent === undefined ? null : parent === null ? '' : `${parent.at}/`
    if (within === null) continue
    placed.set(JSON.stringify(region.path), { ...region, at: `${within}${region.node}`, within })
  }
  return placed
}

function readingOf(standing: Standing): Reading {
  const exits = standing.kind === 'resting' ? [] : standing.exits
  const counts = new Map(exits.map(count => [key(count), count.times]))
  const left = new Set(exits.filter(({ times }) => times > 0).map(({ node }) => node))
  const standingAt = new Map<string, number>()
  const walked = new Map<string, readonly [number, number]>()
  const shares = new Map<string, Tally>()
  if (standing.kind === 'live')
    for (const region of locations(standing.regions).values()) {
      standingAt.set(region.at, (standingAt.get(region.at) ?? 0) + 1)
      for (const route of region.walked)
        if (route.max !== undefined) {
          const at = `${region.within}${route.node}`
          const held = walked.get(at)
          if (held === undefined || route.times > held[0]) walked.set(at, [route.times, route.max])
        }
      if (region.shares !== undefined) {
        const running = region.shares.filter(
          share => share === 'open' || share === 'withdrawing',
        ).length
        const count = (end: string) => region.shares!.filter(share => share === end).length
        shares.set(region.at, {
          all: region.shares.length,
          running,
          done: count('returned'),
          failed: count('raised'),
          stopped: count('withdrawn'),
        })
      }
    }
  if (standing.kind === 'ended')
    for (const { node, returned, raised, withdrawn } of standing.shares)
      shares.set(node, {
        all: returned + raised + withdrawn,
        running: 0,
        done: returned,
        failed: raised,
        stopped: withdrawn,
      })
  const stopped = new Set(standing.kind === 'ended' ? standing.stopped.map(({ node }) => node) : [])
  return { counts, left, standing: standingAt, walked, shares, stopped }
}

function stopAt(chart: Chart, path: readonly string[]): ChartStop | null {
  let region: Chart | null = chart
  let found: ChartStop | null = null
  for (const name of path) {
    found = region?.stops.find(stop => stop.id === name) ?? null
    region = found?.body ?? null
  }
  return found
}

function stateOf(reading: Reading, at: string, stop: ChartStop): LineState {
  if (reading.standing.has(at)) return stop.kind === 'take' ? 'waiting' : 'doing'
  if (reading.stopped.has(at)) return 'stopped'
  return reading.left.has(at) ? 'walked' : 'ahead'
}

type Place = Readonly<{ at: string; within: string; level: Chart; stop: ChartStop; top: boolean }>

function placeOf(chart: Chart, path: readonly string[]): Place {
  const level = path.length === 1 ? chart : stopAt(chart, path.slice(0, -1))!.body!
  const stop = level.stops.find(held => held.id === path.at(-1))!
  const within = path.length === 1 ? '' : `${joined(path.slice(0, -1))}/`
  return { at: joined(path), within, level, stop, top: path.length === 1 }
}

const counted = (reading: Reading, within: string, step: LoopStep): number =>
  reading.counts.get(key({ ...step, node: `${within}${step.node}` })) ?? 0

function tailOf(reading: Reading, { at, within, level, stop, top }: Place): string | null {
  const shares = reading.shares.get(at)
  if (shares !== undefined) {
    const { all, running, done, failed, stopped } = shares
    const said = [
      running > 0 ? `在跑 ${running}` : null,
      done > 0 ? `做完 ${done}` : null,
      failed > 0 ? `${STATE_LABELS.failed} ${failed}` : null,
      stopped > 0 ? `被停下 ${stopped}` : null,
    ].filter(part => part !== null)
    return [`${all} 份`, ...said].join(' · ')
  }
  const here = reading.standing.get(at) ?? 0
  if (here > 1) return `${here} 份`
  const bound = reading.walked.get(at)
  if (bound !== undefined) return `回 ${bound[0]}/${bound[1]}`
  if (reading.stopped.has(at)) return '被停下'
  const back = level.lines
    .filter(line => line.to === stop.id && line.back)
    .flatMap(line => line.arrivals)
    .reduce((sum, step) => sum + counted(reading, within, step), 0)
  if (back === 0) return null
  return top && level.start === stop.id ? `第 ${back + 1} 圈` : `×${back + 1}`
}

/** The faces of a chart under a standing: each stop's state, words and tail, each line walked or not. */
export function facesOf(chart: Chart, standing: Standing, official: boolean): LineFaces {
  const reading = readingOf(standing)
  const resting = standing.kind === 'resting'
  return {
    stop(path) {
      const place = placeOf(chart, path)
      const { at, within, stop, top } = place
      const [icon, words] = stop.person ? PERSON : (KINDS[stop.kind] ?? ['unknown', stop.kind])
      const asked = resting && top && stop.id === chart.start && stop.kind === 'take'
      const state = asked ? 'waiting' : stateOf(reading, at, stop)
      const kinds = [...new Set(stop.ends.map(({ kind }) => kind))]
      const ends: LineEnd[] = kinds.map(kind => {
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
      const named = official && top ? (OFFICIAL_TITLES[stop.kind] ?? null) : null
      const title =
        state === 'waiting' ? '等你说话' : stop.person && official ? PERSON[1] : (named ?? stop.id)
      const face: LineStopFace = {
        title,
        icon,
        hint: words,
        aside: null,
        ends,
        state,
        tail: tailOf(reading, place),
      }
      return face
    },
    link(path, { from, to, back }) {
      const level = path.length === 0 ? chart : stopAt(chart, path)!.body!
      const line = level.lines.find(
        held => held.from === from && held.to === to && held.back === back,
      )
      const within = path.length === 0 ? '' : `${joined(path)}/`
      const where = (point: string): 'doing' | 'walked' | 'ahead' =>
        reading.standing.has(`${within}${point}`)
          ? 'doing'
          : reading.left.has(`${within}${point}`)
            ? 'walked'
            : 'ahead'
      const face: LineLinkFace = {
        walked: (line?.arrivals ?? []).some(step => counted(reading, within, step) > 0),
        beads: (line?.beads ?? []).map(bead => ({
          key: bead.point,
          hint: `环的点：${bead.name}`,
          state: where(bead.point),
        })),
        hint: null,
      }
      return face
    },
  }
}
