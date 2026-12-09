import { readJsonText, type JsonLimits, type JsonValue } from '@omne-harness/json-text'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}

/** A plain value as the protocol carries JSON: the tree `json-text` reads. */
export function treeOf(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error(`not JSON: ${read.kind}`)
  return read.value
}
