import type { Codec } from '@omne-harness/public-contract'
import type { ChartRow, ChartSeries, SharePart } from '@omne-harness/ui-kit'
import type { UsageProtocol } from '@omne-harness/usage-protocol'

type Operations = UsageProtocol['operations']
type ValueOf<C> = C extends Codec<infer T> ? T : never
export type QueryBody = ValueOf<Operations['query-usage']['body']>
export type QueryResult = ValueOf<Operations['query-usage']['outcomes']['succeeded']>
export type Measures = QueryResult['total']
export type Occupancy = ValueOf<Operations['read-context-occupancy']['outcomes']['succeeded']>

export type SeriesData = Readonly<{ series: readonly ChartSeries[]; rows: readonly ChartRow[] }>
export type BreakdownData = Readonly<{ parts: readonly SharePart[] }>
export type ReadingData = Readonly<{ percent: number; mark: number | null; caption: string }>
export type ShapeData = Readonly<{
  series: SeriesData
  breakdown: BreakdownData
  reading: ReadingData
}>

type Sum = Measures['tokens']['input']

/** A sum with nothing known in it is unknown; a partly known sum shows what is known. */
export const valueOf = (sum: Sum): number | null =>
  sum.known === '0' && sum.unknown > 0 ? null : Number(sum.known)

export const tokensOf = (measures: Measures): number | null => {
  const parts = [measures.tokens.input, measures.tokens.output].map(valueOf)
  return parts.every(part => part === null)
    ? null
    : parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
}

const TOKEN_SERIES: readonly (ChartSeries & { key: keyof Measures['tokens'] })[] = [
  { key: 'input', label: '输入' },
  { key: 'cache-read', label: '缓存读' },
  { key: 'cache-write', label: '缓存写' },
  { key: 'output', label: '输出' },
  { key: 'reasoning', label: '推理' },
]

export function tokensByBucket(
  result: QueryResult,
  labelOf: (start: unknown) => string,
): SeriesData {
  return {
    series: TOKEN_SERIES,
    rows: result.buckets.map(bucket => ({
      label: labelOf(bucket.start),
      values: Object.fromEntries(
        TOKEN_SERIES.map(item => [item.key, valueOf(bucket.total.tokens[item.key])]),
      ),
    })),
  }
}

export function cacheByBucket(
  result: QueryResult,
  labelOf: (start: unknown) => string,
): SeriesData {
  const series = TOKEN_SERIES.filter(
    item => item.key === 'cache-read' || item.key === 'cache-write',
  )
  return {
    series,
    rows: result.buckets.map(bucket => ({
      label: labelOf(bucket.start),
      values: Object.fromEntries(
        series.map(item => [item.key, valueOf(bucket.total.tokens[item.key])]),
      ),
    })),
  }
}

export function latencyByBucket(
  result: QueryResult,
  labelOf: (start: unknown) => string,
): SeriesData {
  return {
    series: [
      { key: 'first', label: '首字延迟（中位，毫秒）' },
      { key: 'whole', label: '整次耗时（中位，毫秒）' },
    ],
    rows: result.buckets.map(bucket => {
      // A tool's own run is no part of how long the model took to answer.
      const requests = bucket.groups.find(cell => cell.key[0] === 'model')?.measures.duration
      return {
        label: labelOf(bucket.start),
        values: {
          first: requests?.toFirstContent.p50 ?? null,
          whole: requests?.whole.p50 ?? null,
        },
      }
    }),
  }
}

export function toolsByBucket(
  result: QueryResult,
  labelOf: (start: unknown) => string,
): SeriesData {
  return {
    series: [{ key: 'calls', label: '工具执行' }],
    rows: result.buckets.map(bucket => ({
      label: labelOf(bucket.start),
      values: {
        calls: bucket.groups.find(cell => cell.key[0] === 'tool')?.measures.calls ?? 0,
      },
    })),
  }
}

export function tokensByModel(result: QueryResult): BreakdownData {
  return {
    parts: result.groups
      .filter(cell => cell.key[0] === 'model')
      .map(cell => ({
        key: cell.key[1] ?? '',
        label: cell.key[1] ?? '没记下型号的请求',
        value: tokensOf(cell.measures),
      })),
  }
}

/** Only a known occupancy is a reading: none yet, an unknown usage and an unknown window are none at all. */
export function occupancyReading(
  answer: Occupancy,
  timeOf: (at: unknown) => string,
): ReadingData | null {
  if (answer.kind !== 'known') return null
  const model = answer.asOf.model === null ? '' : ` · ${answer.asOf.model}`
  return {
    percent: Number(answer.percent),
    mark: answer.compactAtPercent === null ? null : Number(answer.compactAtPercent),
    caption: `截至上一次请求（${timeOf(answer.asOf.at)}${model}）`,
  }
}
