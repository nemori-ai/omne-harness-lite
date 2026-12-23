import type { JsonValue } from '@omne-harness/sql-contract'
import { canonicalJson, type LedgerRecord } from '@omne-harness/tool'
import { ARGUMENTS_CHUNK_BYTES } from './worker/facts.ts'
import { argumentsRefOf, refOf, type ArgumentsText } from './kept-text.ts'
import { isObject } from './worker/support.ts'

type JsonObject = Readonly<Record<string, JsonValue>>

/** Where a record keeps the program data of a result: the final a source reported, and the result settled from it. */
const PLACES: Readonly<Partial<Record<LedgerRecord['kind'], readonly string[]>>> = {
  'fact-event': ['fact', 'fact', 'result', 'data'],
  result: ['result', 'value', 'data'],
}

function placeOf(record: JsonValue): readonly string[] | undefined {
  return isObject(record) && typeof record['kind'] === 'string'
    ? PLACES[record['kind'] as LedgerRecord['kind']]
    : undefined
}

function dataOf(record: JsonValue): JsonObject | null {
  let found: JsonValue | undefined = record
  const place = placeOf(record)
  if (place === undefined) return null
  for (const step of place) found = isObject(found) ? found[step] : undefined
  return isObject(found) && found['kind'] === 'json' ? found : null
}

function withData(record: JsonValue, data: JsonObject, place = placeOf(record) ?? []): JsonValue {
  const [step, ...rest] = place
  if (step === undefined || !isObject(record)) return data
  return { ...record, [step]: withData(record[step] ?? null, data, rest) }
}

/** Program data over one chunk leaves the record, which keeps its digest and size: the text is stored once in the call, for every record that carries it. */
export function takeProgramData(
  record: JsonValue,
): Readonly<{ record: JsonValue; text: ArgumentsText | null }> {
  const data = dataOf(record)
  if (data === null || data['value'] === undefined) return { record, text: null }
  const text = canonicalJson(data['value'])
  const kept = argumentsRefOf(text)
  if (kept.bytes <= ARGUMENTS_CHUNK_BYTES) return { record, text: null }
  const { value: _value, ...rest } = data
  const program = isObject(record) && record['kind'] === 'fact-event' ? 'first' : 'again'
  return {
    record: withData(record, { ...rest, text: { ...kept } }),
    text: { key: programKey(kept.digest), ...kept, text, program },
  }
}

export const programKey = (digest: string): string => `program:${digest}`

/** The text a stored record left out; null when it holds its data itself or has none. */
export function keptProgramData(record: JsonValue) {
  return refOf(dataOf(record)?.['text'])
}

export function withProgramData(record: JsonValue, text: string): JsonValue {
  const data = dataOf(record)
  if (data === null) return record
  const { text: _text, ...rest } = data
  return withData(record, { ...rest, value: JSON.parse(text) as JsonValue })
}
