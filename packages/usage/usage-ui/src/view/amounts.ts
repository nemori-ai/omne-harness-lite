import { formatAmount, formatNumber, formatPercent, UNKNOWN_TEXT } from '@omne-harness/ui-kit'
import { spentOf } from '../model/figures.ts'
import { tokensOf, type Measures } from '../model/shapes.ts'

/** Nothing was spent only where the usage it is reckoned on is known: with the tokens unknown, so is the cost. */
export function costText(measures: Measures, headed: string | null = null): string | null {
  const sums = spentOf(measures)
  const said = (known: string, unit: string) => formatAmount(known, unit === headed ? '' : unit)
  if (sums.length > 0) return sums.map(sum => said(sum.amount, sum.unit)).join(' + ')
  const known = tokensOf(measures) !== null && measures.cost.unknown === 0
  return known ? said('0', headed ?? 'USD') : null
}

/** What the cost has in it that is not a bill: how much was reckoned, and how many are not known at all. */
export function costNotes({ cost }: Measures): readonly string[] {
  const estimated = cost.estimated ?? 0
  const guessed = cost.sums.flatMap(sum =>
    sum.estimated === undefined ? [] : [formatAmount(sum.estimated, sum.unit)],
  )
  const blind = cost.unknown - estimated
  return [
    ...(estimated > 0 ? [`其中估算 ${guessed.join(' + ')}（${estimated} 笔，按公布单价）`] : []),
    ...(blind > 0 ? [`${blind} 笔费用不知道`] : []),
  ]
}

const LOST: readonly (readonly [keyof NonNullable<Measures['cacheLost']>, string])[] = [
  ['expired', '过期了'],
  ['declared', '内容换过'],
  ['upstream', '供应商没认'],
  ['unexplained', '说不清'],
]

/** What should have been read from the cache and was not, by cause; causes with nothing are left out. */
export const lostParts = (measures: Measures) =>
  LOST.flatMap(([key, label]) => {
    const value = Number(measures.cacheLost?.[key] ?? '0')
    return value > 0 ? [{ key, label, value }] : []
  })

/** The share of what should have been read that was, and what was not; null where there is no telling. */
export function efficiencyText(measures: Measures): string | null {
  const efficiency = measures.rates.cacheEfficiency
  if (efficiency?.kind !== 'known') return null
  const line = `命中效率 ${formatPercent(Number(efficiency.value))}`
  const lost = lostParts(measures).map(
    part => `${part.label} ${formatNumber(part.value, { compact: true })}`,
  )
  return lost.length === 0 ? line : `${line}；没读到：${lost.join('、')}`
}

/** What keeping the cache warm read back and cost; null where Model kept nothing warm. */
export function warmthText(measures: Measures): string | null {
  const kept = measures.keepAlive
  if (kept === undefined || kept.units === 0) return null
  const spent = kept.cost.filter(sum => sum.known !== '0')
  const read = `读回 ${formatNumber(Number(kept.read), { compact: true })} token`
  const cost = spent.map(sum => formatAmount(sum.known, sum.unit)).join(' + ')
  return cost === '' ? read : `${read}，${cost}`
}

/** A wait as a person says it: tenths of a second, a dash where it is not known. */
export function secondsText(ms: number | null): string {
  if (ms === null) return UNKNOWN_TEXT
  return ms > 0 && ms < 50 ? '不到 0.1 秒' : `${formatNumber(Math.round(ms / 100) / 10)} 秒`
}
