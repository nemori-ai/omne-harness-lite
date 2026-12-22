import type { ChartRow } from '@omne-harness/ui-kit'
import type { Measures, QueryResult, SeriesData } from './shapes.ts'
import { tokensOf } from './shapes.ts'

export const MEASURES = ['cost', 'tokens', 'calls', 'tools'] as const
export type Measure = (typeof MEASURES)[number]

/** What the money can be split by. A split by tool is of the tools' own runs, the others of model requests. */
export const SPLITS = ['model', 'purpose', 'provider', 'tool'] as const
export type Split = (typeof SPLITS)[number]

const MODEL = 'model'
const TOOL = 'tool'
export const sourceOf = (split: Split): string => (split === 'tool' ? TOOL : MODEL)

export const ofSource = (
  groups: QueryResult['groups'],
  source: string,
): QueryResult['groups'][number]['measures'][] =>
  groups.filter(cell => cell.key[0] === source).map(cell => cell.measures)

/** What was spent, unit by unit: what is known and what was reckoned from the published prices, together. */
export const spentOf = ({
  cost,
}: Measures): readonly Readonly<{ unit: string; amount: string }>[] =>
  cost.sums.flatMap(({ unit, known, estimated }) => {
    const amount = minus(known, `-${estimated ?? '0'}`) ?? known
    return amount === '0' ? [] : [{ unit, amount }]
  })

/** The unit the costs of a period are compared in: the only one there is, or none when there are several. */
export function unitOf(measures: Measures): string | null {
  const spent = spentOf(measures)
  return spent.length === 1 ? spent[0]!.unit : null
}

const costIn = (measures: Measures, unit: string | null): number | null => {
  const sum = spentOf(measures).find(item => item.unit === unit)
  if (sum !== undefined) return Number(sum.amount)
  return measures.cost.unknown > (measures.cost.estimated ?? 0) ? null : 0
}

const added = (values: readonly (number | null)[]): number | null =>
  values.length > 0 && values.every(value => value === null)
    ? null
    : values.reduce<number>((sum, value) => sum + (value ?? 0), 0)

/** One measure of some groups together; nothing known in any of them is unknown, no group at all is zero. */
export function amountOf(
  groups: QueryResult['groups'],
  measure: Measure,
  unit: string | null,
): number | null {
  if (measure === 'tools') return added(ofSource(groups, TOOL).map(item => item.calls))
  const requests = ofSource(groups, MODEL)
  if (measure === 'calls') return added(requests.map(item => item.calls))
  if (measure === 'tokens') return added(requests.map(tokensOf))
  return added(requests.map(item => costIn(item, unit)))
}

export type Line = Readonly<{ name: string | null; measures: Measures }>

export function linesOf(result: QueryResult, split: Split): readonly Line[] {
  const unit = unitOf(result.total)
  const weight = ({ measures }: Line): readonly [number, number, number] => [
    costIn(measures, unit) ?? 0,
    tokensOf(measures) ?? 0,
    measures.calls,
  ]
  return result.groups
    .filter(cell => cell.key[0] === sourceOf(split))
    .map(cell => ({ name: cell.key[1] ?? null, measures: cell.measures }))
    .toSorted((a, b) => {
      const [left, right] = [weight(a), weight(b)]
      const at = left.findIndex((value, i) => value !== right[i])
      if (a.name === null || b.name === null)
        return Number(a.name === null) - Number(b.name === null)
      return at < 0 ? a.name.localeCompare(b.name) : right[at]! - left[at]!
    })
}

/** How many lines keep a colour of their own; the rest are drawn together, so no two lines share one. */
export const COLOURED = 5
export const REST = 'rest'

export type Named = (name: string | null) => string

export function trendOf(
  result: QueryResult,
  measure: Measure,
  labels: Readonly<{ of: (start: unknown) => string; name: Named; split: Split }>,
  before?: QueryResult,
): SeriesData {
  const unit = unitOf(result.total)
  const mark = (index: number): Pick<ChartRow, 'mark'> => {
    const bucket = before?.buckets[index]
    return before === undefined
      ? {}
      : { mark: bucket === undefined ? null : amountOf(bucket.groups, measure, unit) }
  }
  if (measure === 'tools')
    return {
      series: [{ key: TOOL, label: '工具执行' }],
      rows: result.buckets.map((bucket, index) => ({
        label: labels.of(bucket.start),
        values: { [TOOL]: amountOf(bucket.groups, measure, unit) },
        ...mark(index),
      })),
    }
  const lines = linesOf(result, labels.split)
  const own = lines.slice(0, COLOURED)
  const rest = new Set(lines.slice(COLOURED).map(line => line.name))
  const keyOf = (index: number): string => `line-${String(index)}`
  return {
    series: [
      ...own.map((line, index) => ({ key: keyOf(index), label: labels.name(line.name) })),
      ...(rest.size === 0 ? [] : [{ key: REST, label: `其余 ${String(rest.size)} 个` }]),
    ],
    rows: result.buckets.map((bucket, index) => {
      const amount = (named: (name: string | null) => boolean): number | null =>
        amountOf(
          bucket.groups.filter(cell => cell.key[0] === MODEL && named(cell.key[1] ?? null)),
          measure,
          unit,
        )
      return {
        label: labels.of(bucket.start),
        values: {
          ...Object.fromEntries(
            own.map((line, at) => [keyOf(at), amount(name => name === line.name)]),
          ),
          ...(rest.size === 0 ? {} : { [REST]: amount(name => rest.has(name)) }),
        },
        ...mark(index),
      }
    }),
  }
}

export function shareOf(line: Line, result: QueryResult): number | null {
  const unit = unitOf(result.total)
  const [part, whole] =
    unit === null
      ? [tokensOf(line.measures), tokensOf(result.total)]
      : [costIn(line.measures, unit), costIn(result.total, unit)]
  return part === null || whole === null || whole === 0 ? null : part / whole
}

const LEXEME = /^(-?)(\d+)(?:\.(\d+))?$/u
type Exact = Readonly<{ digits: bigint; places: number }>
const exactOf = (lexeme: string): Exact | null => {
  const match = LEXEME.exec(lexeme)
  if (match === null) return null
  const [, sign = '', whole = '0', fraction = ''] = match
  return { digits: BigInt(`${sign}${whole}${fraction}`), places: fraction.length }
}
const at = (value: Exact, places: number): bigint =>
  value.digits * 10n ** BigInt(places - value.places)

/** `left − right`, digit for digit: money is never subtracted as a float. */
export function minus(left: string, right: string): string | null {
  const [a, b] = [exactOf(left), exactOf(right)]
  if (a === null || b === null) return null
  const places = Math.max(a.places, b.places)
  const digits = at(a, places) - at(b, places)
  const text = String(digits < 0n ? -digits : digits).padStart(places + 1, '0')
  const whole = text.slice(0, text.length - places)
  const fraction = text.slice(text.length - places).replace(/0+$/u, '')
  return `${digits < 0n ? '-' : ''}${whole}${fraction === '' ? '' : `.${fraction}`}`
}

export type Against =
  | Readonly<{ kind: 'nothing-before' }>
  | Readonly<{ kind: 'same' }>
  | Readonly<{ kind: 'more' | 'less'; by: string; unit: string }>

export function costAgainst(now: Measures, before: Measures): Against | null {
  if (before.units === 0) return { kind: 'nothing-before' }
  const unit = unitOf(now) ?? unitOf(before)
  if (unit === null) return null
  const known = (measures: Measures): string | null => {
    const spent = spentOf(measures)
    return spent.some(sum => sum.unit !== unit) ? null : (spent[0]?.amount ?? '0')
  }
  const [left, right] = [known(now), known(before)]
  const by = left === null || right === null ? null : minus(left, right)
  if (by === null) return null
  if (by === '0') return { kind: 'same' }
  return by.startsWith('-') ? { kind: 'less', by: by.slice(1), unit } : { kind: 'more', by, unit }
}
