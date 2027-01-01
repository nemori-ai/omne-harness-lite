import type { OfficePackage } from './package.ts'
import { attributeOf, readXml } from './xml.ts'

export type NumberKind = 'plain' | 'date' | 'time' | 'date-time' | 'elapsed' | 'percent'

const BUILT_IN: ReadonlyMap<number, NumberKind> = new Map([
  ...[9, 10].map(id => [id, 'percent'] as const),
  ...[14, 15, 16, 17, 27, 28, 29, 30, 31, 36, 50, 51, 52, 53, 54, 57, 58].map(
    id => [id, 'date'] as const,
  ),
  ...[18, 19, 20, 21, 32, 33, 34, 35, 45, 47, 55, 56].map(id => [id, 'time'] as const),
  [22, 'date-time'],
  [46, 'elapsed'],
])

/** The codes the numbers below 50 stand for, as they are written out where a file does so. */
export const BUILT_IN_CODES: ReadonlyMap<number, string> = new Map([
  [0, 'General'],
  [1, '0'],
  [2, '0.00'],
  [3, '#,##0'],
  [4, '#,##0.00'],
  [9, '0%'],
  [10, '0.00%'],
  [11, '0.00E+00'],
  [12, '# ?/?'],
  [13, '# ??/??'],
  [14, 'mm-dd-yy'],
  [15, 'd-mmm-yy'],
  [16, 'd-mmm'],
  [17, 'mmm-yy'],
  [18, 'h:mm AM/PM'],
  [19, 'h:mm:ss AM/PM'],
  [20, 'h:mm'],
  [21, 'h:mm:ss'],
  [22, 'm/d/yy h:mm'],
  [37, '#,##0_);(#,##0)'],
  [38, '#,##0_);[Red](#,##0)'],
  [39, '#,##0.00_);(#,##0.00)'],
  [40, '#,##0.00_);[Red](#,##0.00)'],
  [45, 'mm:ss'],
  [46, '[h]:mm:ss'],
  [47, 'mmss.0'],
  [48, '##0.0E+0'],
  [49, '@'],
])

/** What kind of number a format code writes: colors, quoted words and escaped characters say nothing of it. */
export function kindOfFormat(code: string): NumberKind {
  const bare = code
    .replace(/"[^"]*"|\\.|_.|\*.|general/giu, '')
    .replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/giu, '')
    .split(';')[0]!
    .toLowerCase()
  if (/\[[hms]/u.test(bare)) return 'elapsed'
  const hasClock = /[hs]/u.test(bare)
  const hasDay = /[yde]/u.test(bare.replace(/e[+-]/gu, '')) || (/m/u.test(bare) && !hasClock)
  if (hasDay) return hasClock ? 'date-time' : 'date'
  if (hasClock) return 'time'
  return bare.includes('%') ? 'percent' : 'plain'
}

/** The kind of number each style of a workbook writes, by the index a cell names it with. */
export function numberKinds(
  pack: OfficePackage,
  path: string | undefined,
): (style: string | undefined) => NumberKind {
  const codes = new Map<number, string>()
  const kinds: NumberKind[] = []
  let isInCells = false
  const source = path === undefined ? undefined : pack.text(path)
  if (source !== undefined)
    readXml(source, {
      open(tag) {
        if (tag.name === 'numFmt')
          codes.set(Number(attributeOf(tag, 'numFmtId')), attributeOf(tag, 'formatCode') ?? '')
        if (tag.name === 'cellXfs') isInCells = true
        if (tag.name !== 'xf' || !isInCells) return
        const id = Number(attributeOf(tag, 'numFmtId') ?? 0)
        const code = codes.get(id)
        kinds.push(code === undefined ? (BUILT_IN.get(id) ?? 'plain') : kindOfFormat(code))
      },
      close(name) {
        if (name === 'cellXfs') isInCells = false
      },
    })
  return style => kinds[Number(style ?? 0)] ?? 'plain'
}

const DAY_MS = 86_400_000
/** Day 0 of each of the two calendars a workbook may count in. The first holds a 29 February 1900 that never was. */
const START = { 1900: Date.UTC(1899, 11, 30), 1904: Date.UTC(1904, 0, 1) }

/** The day and the clock of a stored number, or undefined when it is no day of the calendar. */
function dayOf(number: number, calendar: 1900 | 1904): readonly [string, string] | undefined {
  const days = calendar === 1900 && number < 60 ? number + 1 : number
  const at = new Date(START[calendar] + Math.round(days * DAY_MS))
  if (number < 0 || Number.isNaN(at.getTime())) return undefined
  const [date, clock] = at.toISOString().split('T') as [string, string]
  return [date, clock.slice(0, 8)]
}

/** A stored number as a person sees it, where the number alone does not say it. */
export function shownNumber(value: string, kind: NumberKind, calendar: 1900 | 1904): string {
  const number = Number(value)
  if (kind === 'plain' || value === '' || !Number.isFinite(number)) return value
  if (kind === 'percent') return `${String(Number((number * 100).toPrecision(12)))}%`
  const day = dayOf(number, calendar)
  if (day === undefined) return value
  const [date, clock] = day
  if (kind === 'elapsed') return `${String(Math.floor(number * 24 + 1e-9))}${clock.slice(2)}`
  if (kind === 'time' && number < 1) return clock
  return kind === 'date' && clock === '00:00:00' ? date : `${date} ${clock}`
}
