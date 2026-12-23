export const UNKNOWN_TEXT = '—'

const grouped = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat('zh-CN')
const cents = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const small = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 2 })
const DECIMAL = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/

const known = (value: number | null): value is number => value !== null && Number.isFinite(value)

export function formatNumber(value: number | null, options: { compact?: boolean } = {}): string {
  if (!known(value)) return UNKNOWN_TEXT
  return (options.compact === true && Math.abs(value) >= 10_000 ? compact : grouped).format(value)
}

export function formatPercent(ratio: number | null): string {
  return known(ratio) ? percent.format(ratio) : UNKNOWN_TEXT
}

const KIB = 1024
const SIZES = ['KB', 'MB', 'GB'] as const

export function formatBytes(bytes: number | null): string {
  if (!known(bytes)) return UNKNOWN_TEXT
  if (Math.abs(bytes) < KIB) return `${integer.format(bytes)} 字节`
  let size = bytes / KIB
  let unit = 0
  while (Math.abs(size) >= KIB && unit < SIZES.length - 1) {
    size /= KIB
    unit += 1
  }
  return `${grouped.format(Number(size.toFixed(1)))} ${SIZES[unit]}`
}

export function formatAmount(lexeme: string | null, unit = ''): string {
  if (lexeme === null || !DECIMAL.test(lexeme)) return UNKNOWN_TEXT
  const digits = (Math.abs(Number(lexeme)) < 0.1 ? small : cents).format(
    lexeme as Intl.StringNumericLiteral,
  )
  return unit === '' ? digits : `${digits} ${unit}`
}
