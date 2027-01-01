import { readJsonText, type JsonValue } from '@omne-harness/json-text'

const LIMITS = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 256,
  maxMembers: 64,
  maxStringLength: 4096,
  maxNumberLength: 32,
}

/** The arguments of a question as the tree the questions take. */
export function parseJsonText(value: object): JsonValue {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new TypeError(`the arguments are not JSON: ${read.kind}`)
  return read.value
}
