import { readJsonText, type JsonLimits, type JsonRead } from '@omne-harness/json-text'

/** Reads back JSON this transport wrote itself, bounded by its own size alone: how big a request may be is judged once, by its byte limit, before this. */
export function readOwnJson(text: string, base: JsonLimits): JsonRead {
  // Each budget in the unit the reader counts it: bytes as UTF-8, the rest by characters, every one of which a value, member or level needs at least.
  const size = Math.max(text.length, 1)
  return readJsonText(text, {
    maxBytes: Math.max(base.maxBytes, Buffer.byteLength(text, 'utf8')),
    maxDepth: Math.max(base.maxDepth, size),
    maxItems: Math.max(base.maxItems, size),
    maxMembers: Math.max(base.maxMembers, size),
    maxStringLength: Math.max(base.maxStringLength, size),
    maxNumberLength: Math.max(base.maxNumberLength, size),
  })
}
