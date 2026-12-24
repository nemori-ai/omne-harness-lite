import type { Line } from './log.ts'
import type { Row } from './rows.ts'

const NS = 1e6
export type Live = Readonly<{
  at: number
  keepsChanging: boolean
  seen: readonly Line[]
  ticks: readonly Line[]
  /** What the system's own programs used on top of what they use anyway, as a share of one core. */
  system: number
}>
const PICTURES_A_SECOND = 50
const OLDEST_MS = 100
const MOST_AT_REST = 0.08
const lineOf = (lines: readonly Line[], kind: string) => lines.find(line => line.kind === kind)
const rounded = (value: number | undefined) =>
  value === undefined ? undefined : Math.round(value * 1000) / 1000
const quantile = (share: number, values: readonly number[]) =>
  values.toSorted((one, other) => one - other)[Math.ceil(values.length * share) - 1]

export function liveRow({ at, keepsChanging, seen, ticks, system }: Live): Row {
  const cost = lineOf(seen, 'cost')
  const ms = Number(cost?.['ms'] ?? 0)
  const until = cost?.t ?? 0
  const during = (line: Line) => line.t > until - ms * NS && line.t <= until
  const pictures = seen.filter(line => line.kind === 'picture' && during(line))
  const since = new Map(ticks.map(line => [Number(line['n']), line.t]))
  const ages = pictures.flatMap(line => {
    const from = since.get(Number(line['n']))
    return from === undefined ? [] : [(line.t - from) / NS]
  })
  const fresh = new Set(pictures.map(line => line['n'])).size
  const perSecond = Math.round(((keepsChanging ? fresh : pictures.length) / (ms / 1000)) * 10) / 10
  const changes = ticks.filter(during).length / (ms / 1000)
  const age95 = quantile(0.95, ages)
  const [asked, first] = [lineOf(seen, 'asked'), lineOf(seen, 'picture')]
  const costs = Number(cost?.['share']) + system
  const unread = ages.length < pictures.length * 0.95
  return {
    at,
    want: keepsChanging
      ? `${String(PICTURES_A_SECOND)} a second, ${String(OLDEST_MS)} ms old at the most`
      : `${String(MOST_AT_REST)} of a core at the most`,
    got: {
      perSecond,
      age50: rounded(quantile(0.5, ages)),
      age95: rounded(age95),
      firstMs: rounded(asked && first && (first.t - asked.t) / NS),
      own: rounded(Number(cost?.['share'])),
      system: rounded(system),
      added: lineOf(seen, 'bar')?.['added'],
      marks: lineOf(seen, 'marks')?.['new'],
      watchedAt: lineOf(seen, 'marks')?.['watchedAt'],
      largest: Math.max(0, ...seen.map(line => Number(line['bytes'] ?? 0))),
    },
    right: keepsChanging
      ? perSecond >= PICTURES_A_SECOND && (age95 ?? Infinity) <= OLDEST_MS
      : costs <= MOST_AT_REST,
    changes: Math.round(changes * 10) / 10,
    void:
      cost === undefined
        ? `it was not watched to the end: ${String((lineOf(seen, 'stopped') ?? lineOf(seen, 'broke'))?.['why'])}`
        : keepsChanging && changes < 55
          ? `the window itself changed only ${changes.toFixed(1)} times a second`
          : keepsChanging && pictures.length > 0 && unread
            ? 'the squares could not be read'
            : undefined,
  }
}
