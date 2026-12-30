import { objectText } from './keys-in-order.ts'
import { textOnce } from './kept-text.ts'

export { goesOn, grownBy, overGrowing } from './grown.ts'
export { HeldOnce } from './held-once.ts'
export { keepText } from './kept-text.ts'
export { keysInOrder, objectText } from './keys-in-order.ts'
export { isLasting, lastingCopy, oncePerLasting } from './lasting.ts'

function writeNumber(value: number, strictScalars: boolean): string {
  if (Number.isFinite(value)) return String(value)
  if (strictScalars) throw new TypeError('a non-finite number has no canonical JSON')
  return 'null'
}

function writeScalar(value: unknown, strictScalars: boolean): string | undefined | null {
  if (value === null) return 'null'
  if (value === undefined) return undefined
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return writeNumber(value, strictScalars)
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'bigint') throw new TypeError('a bigint has no canonical JSON')
  if (typeof value === 'function' || typeof value === 'symbol') {
    if (strictScalars) throw new TypeError(`a ${typeof value} has no canonical JSON`)
    return undefined
  }
  return null
}

function writeArray(value: readonly unknown[], strictScalars: boolean): string {
  let out = '['
  for (let index = 0; index < value.length; index += 1) {
    if (index > 0) out += ','
    out += writeMember(value[index], strictScalars) ?? 'null'
  }
  return `${out}]`
}

const writeStrict = (value: object): string =>
  Array.isArray(value)
    ? writeArray(value, true)
    : objectText(value, member => writeMember(member, true))

function writeMember(value: unknown, strictScalars: boolean): string | undefined {
  const scalar = writeScalar(value, strictScalars)
  if (scalar !== null) return scalar
  if (strictScalars) return textOnce(value as object, () => writeStrict(value as object))
  if (Array.isArray(value)) return writeArray(value, false)
  const record = value as Record<string, unknown>
  if (typeof record['toJSON'] === 'function')
    return writeMember((record['toJSON'] as () => unknown)(), false)
  return objectText(record, member => writeMember(member, false))
}

export function canonicalRecordText(
  value: unknown,
  options: Readonly<{ undefinedAsNull?: boolean; strictScalars?: boolean }> = {},
): string {
  if (value === undefined && options.undefinedAsNull === true) return 'null'
  const written = writeMember(value, options.strictScalars === true)
  return written ?? (undefined as unknown as string)
}
