const UNSIGNED_NUMBER = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$/

export const MAX_PLAIN_DECIMAL_LENGTH = 512

export function plainDecimal(lexeme: string): string | null {
  const match = UNSIGNED_NUMBER.exec(lexeme)
  if (match === null) return null
  const whole = match[1] ?? ''
  const fraction = match[2] ?? ''
  const exponent = match[3]
  if (exponent === undefined) return lexeme
  const magnitude = exponent.replace(/^[+-]/, '').replace(/^0+/, '')
  if (magnitude.length > String(MAX_PLAIN_DECIMAL_LENGTH).length) return null
  const digits = whole + fraction
  const point = whole.length + Number(exponent)
  if (point > MAX_PLAIN_DECIMAL_LENGTH || digits.length - point > MAX_PLAIN_DECIMAL_LENGTH)
    return null
  const [integer, decimals] =
    point <= 0
      ? ['0', '0'.repeat(-point) + digits]
      : point >= digits.length
        ? [digits + '0'.repeat(point - digits.length), '']
        : [digits.slice(0, point), digits.slice(point)]
  const trimmed = integer.replace(/^0+(?=[0-9])/, '')
  const plain = decimals.length > 0 ? `${trimmed}.${decimals}` : trimmed
  return plain.length > MAX_PLAIN_DECIMAL_LENGTH ? null : plain
}

const scaled = (lexeme: string, places: number): bigint => {
  const [whole = '0', fraction = ''] = lexeme.split('.')
  return BigInt(whole + fraction.padEnd(places, '0'))
}

const lexemeOf = (digits: bigint, places: number): string => {
  const text = String(digits).padStart(places + 1, '0')
  if (places === 0) return text
  const fraction = text.slice(-places).replace(/0+$/, '')
  return fraction === '' ? text.slice(0, -places) : `${text.slice(0, -places)}.${fraction}`
}

const placesOf = (lexeme: string): number => lexeme.split('.')[1]?.length ?? 0

/** The exact product of two plain non-negative decimals. */
export function decimalProduct(a: string, b: string): string {
  const [x, y] = [placesOf(a), placesOf(b)]
  return lexemeOf(scaled(a, x) * scaled(b, y), x + y)
}

/** The exact sum of plain non-negative decimals. */
export function decimalSum(values: readonly string[]): string {
  const places = Math.max(0, ...values.map(placesOf))
  return lexemeOf(
    values.reduce((sum, value) => sum + scaled(value, places), 0n),
    places,
  )
}
