import { textOnce } from './kept-text.ts'

export { keepText } from './kept-text.ts'
export { isLasting, lastingCopy } from './lasting.ts'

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

function writeStrictObject(record: Record<string, unknown>): string {
  const keys = Object.keys(record).sort()
  let out = '{'
  let first = true
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index]!
    const written = writeMember(Reflect.get(record, key), true)
    if (written === undefined) continue
    if (!first) out += ','
    first = false
    out += `${JSON.stringify(key)}:${written}`
  }
  return `${out}}`
}

function writeLooseObject(record: Record<string, unknown>): string {
  const entries = Object.entries(record).sort(([left], [right]) => (left < right ? -1 : 1))
  let out = '{'
  let first = true
  for (let index = 0; index < entries.length; index += 1) {
    const [key, member] = entries[index]!
    const written = writeMember(member, false)
    if (written === undefined) continue
    if (!first) out += ','
    first = false
    out += `${JSON.stringify(key)}:${written}`
  }
  return `${out}}`
}

const writeStrict = (value: object): string =>
  Array.isArray(value)
    ? writeArray(value, true)
    : writeStrictObject(value as Record<string, unknown>)

function writeMember(value: unknown, strictScalars: boolean): string | undefined {
  const scalar = writeScalar(value, strictScalars)
  if (scalar !== null) return scalar
  if (strictScalars) return textOnce(value as object, () => writeStrict(value as object))
  if (Array.isArray(value)) return writeArray(value, false)
  const record = value as Record<string, unknown>
  if (typeof record['toJSON'] === 'function')
    return writeMember((record['toJSON'] as () => unknown)(), false)
  return writeLooseObject(record)
}

export function canonicalRecordText(
  value: unknown,
  options: Readonly<{ undefinedAsNull?: boolean; strictScalars?: boolean }> = {},
): string {
  if (value === undefined && options.undefinedAsNull === true) return 'null'
  const written = writeMember(value, options.strictScalars === true)
  return written ?? (undefined as unknown as string)
}
