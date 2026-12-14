import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fewOf, twoOf, type Summary } from './cache-stats.ts'

/** One walk of the real journey of the cache, as `live-journey` leaves it in `journey.json`. */
export type JourneyRun = Readonly<{
  commit: string
  model: string
  walkedOn: string | null
  options: unknown
  readings: Readonly<Record<string, number | null>>
}>

export type JourneyReference = Readonly<{ schema: 1; runs: readonly JourneyRun[] }>

type Kind = 'share' | 'tokens' | 'usd'
type Quantity = Readonly<{
  name: string
  kind: Kind
  of: (readings: JourneyRun['readings']) => number | null
}>

const LOSSES = [
  'cache lost for a reason given',
  'cache lost as expired',
  'cache lost to the upstream',
  'cache lost for no reason given',
] as const
const UNEXPLAINED = 'cache lost for no reason given'

const sumOf = (readings: JourneyRun['readings'], names: readonly string[]): number | null => {
  const values = names.map(name => readings[name])
  return values.some(value => typeof value !== 'number')
    ? null
    : (values as number[]).reduce((sum, value) => sum + value, 0)
}

// What two versions are compared by. The ratios move with how many requests the model made; what was lost does not.
export const QUANTITIES: readonly Quantity[] = [
  { name: 'hit efficiency', kind: 'share', of: readings => readings['hit efficiency'] ?? null },
  {
    name: 'hit efficiency, the session itself',
    kind: 'share',
    of: readings => readings['hit efficiency, the session itself'] ?? null,
  },
  { name: 'cache lost, of every kind', kind: 'tokens', of: readings => sumOf(readings, LOSSES) },
  { name: 'cache written', kind: 'tokens', of: readings => readings['cache written'] ?? null },
  {
    name: 'share read by the first request of the forked session',
    kind: 'share',
    of: readings => {
      const read = readings['read by the first request of the forked session']
      const left = readings['left to it by the call it continues']
      return typeof read !== 'number' || typeof left !== 'number' || left === 0 ? null : read / left
    },
  },
  {
    name: 'cost less the keep-alives, USD',
    kind: 'usd',
    of: readings => {
      const cost = readings['cost reported by the upstream, USD']
      const kept = readings['keep-alives, cost USD, those with an account'] ?? 0
      return typeof cost !== 'number' ? null : cost - kept
    },
  },
]

/** The walk a directory holds, or why it gives none: one that did not reach the compaction and the fork is no reading of a version. */
export function runOf(directory: string): JourneyRun | Readonly<{ refused: string }> {
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(readFileSync(join(directory, 'journey.json'), 'utf8')) as typeof parsed
  } catch {
    return { refused: `no readable journey.json in ${directory}` }
  }
  if (parsed['outcome'] !== 'walked')
    return { refused: `the journey in ${directory} ended ${String(parsed['outcome'])}` }
  const readings = parsed['readings'] as readonly Readonly<{ name: string; value: number | null }>[]
  const first = (parsed['requests'] as readonly Readonly<{ at?: string | null }>[] | undefined)?.[0]
  return {
    commit: String(parsed['commit']),
    model: String(parsed['model']),
    walkedOn: typeof first?.at === 'string' ? first.at.slice(0, 10) : null,
    options: parsed['options'] ?? null,
    readings: Object.fromEntries(readings.map(reading => [reading.name, reading.value])),
  }
}

const shown = (kind: Kind, value: number): string =>
  kind === 'share'
    ? `${(value * 100).toFixed(1)}%`
    : kind === 'usd'
      ? value.toFixed(4)
      : Math.round(value).toLocaleString('en-US')

const moved = (kind: Kind, value: number): string => {
  const sign = value >= 0 ? '+' : '-'
  const size = Math.abs(value)
  return kind === 'share'
    ? `${sign}${(size * 100).toFixed(2)} points`
    : `${sign}${shown(kind, size)}`
}

const between = (kind: Kind, interval: Summary['interval'], as: typeof shown): string =>
  interval === null
    ? 'no interval under two'
    : `${as(kind, interval.low)} to ${as(kind, interval.high)}`

const valuesOf = (runs: readonly JourneyRun[], quantity: Quantity): number[] =>
  runs.flatMap(run => {
    const value = quantity.of(run.readings)
    return value === null ? [] : [value]
  })

const walksOf = (runs: readonly JourneyRun[]): string => {
  const commits = [...new Set(runs.map(run => run.commit.slice(0, 10)))].join(', ')
  const models = [...new Set(runs.map(run => run.model))].join(', ')
  return `${String(runs.length)} walked at ${commits} on ${models}`
}

/** The walks of one version: each quantity with every value, the mean and its interval of Student. */
export function journeysPage(label: string, runs: readonly JourneyRun[]): string {
  const requests = runs.map(run => String(run.readings['requests'] ?? 'unknown')).join(', ')
  const unexplained = runs.filter(run => (run.readings[UNEXPLAINED] ?? 0) > 0).length
  const rows = QUANTITIES.flatMap(quantity => {
    const values = valuesOf(runs, quantity)
    if (values.length === 0) return []
    const few = fewOf(values)
    const each = values.map(value => shown(quantity.kind, value)).join(', ')
    return [
      `| ${quantity.name} | ${each} | ${shown(quantity.kind, few.mean)} | ${between(quantity.kind, few.interval, shown)} |`,
    ]
  })
  return [
    `## ${label}: ${walksOf(runs)}`,
    '',
    `- Requests of each: ${requests}. A walk of more requests reads more of what is already written: the ratios move with it, what was lost does not.`,
    `- Walks with a loss for no reason given: **${String(unexplained)} of ${String(runs.length)}**.`,
    '',
    '| reading | each walk | mean | interval at 95 of 100 |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n')
}

/** Why the walks of two versions are not to be compared, or null: another model or other options is another journey. */
export function unlike(
  base: readonly JourneyRun[],
  candidate: readonly JourneyRun[],
): string | null {
  const said = (runs: readonly JourneyRun[], of: (run: JourneyRun) => unknown): string[] => [
    ...new Set(runs.map(run => JSON.stringify(of(run)))),
  ]
  const models = said([...base, ...candidate], run => run.model)
  if (models.length > 1) return `the walks ran on different models: ${models.join(', ')}`
  const options = said([...base, ...candidate], run => run.options).filter(each => each !== 'null')
  return options.length > 1
    ? `the walks ran with different options: ${options.join(' and ')}`
    : null
}

/** Two versions, each walked a few times: the difference of each quantity, its interval, and whether it is shown. */
export function journeysCompared(
  base: readonly JourneyRun[],
  candidate: readonly JourneyRun[],
): string {
  const head = '## The candidate against the base, a handful of walks each'
  const apart = unlike(base, candidate)
  if (apart !== null) return [head, '', `- Not compared: ${apart}.`, ''].join('\n')
  const rows = QUANTITIES.flatMap(quantity => {
    const [from, to] = [valuesOf(base, quantity), valuesOf(candidate, quantity)]
    if (from.length === 0 || to.length === 0) return []
    const two = twoOf(from, to)
    const { kind, name } = quantity
    return [
      `| ${name} | ${shown(kind, two.base.mean)} of ${String(two.base.n)} | ${shown(kind, two.candidate.mean)} of ${String(two.candidate.n)} | ${moved(kind, two.difference.mean)} | ${between(kind, two.difference.interval, moved)} | ${two.chance.toFixed(4)} | ${two.verdict} |`,
    ]
  })
  return [
    head,
    '',
    '- A difference whose interval holds nought is not written as better or worse. The last number is the share of the ways to split the pooled walks that set the two means at least as far apart.',
    '',
    '| reading | base, mean | candidate, mean | candidate less base | interval at 95 of 100 | splits as far apart | verdict |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n')
}
