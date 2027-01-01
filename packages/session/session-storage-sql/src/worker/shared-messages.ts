import { readJsonText, type JsonLimits } from '@omne-harness/json-text'
import type { HistoryEntry } from '@omne-harness/session-contract'
import { blobDigest, canonicalText, plainOf } from '../codec.ts'
import { readEntryText, writeEntryText } from '../entry-codec.ts'
import { heldShared, readSharedBlob } from './shared-blobs.ts'
import type { Executor } from './support.ts'

const LIMITS: JsonLimits = {
  maxBytes: Number.MAX_SAFE_INTEGER,
  maxDepth: Number.MAX_SAFE_INTEGER,
  maxItems: Number.MAX_SAFE_INTEGER,
  maxMembers: Number.MAX_SAFE_INTEGER,
  maxStringLength: Number.MAX_SAFE_INTEGER,
  maxNumberLength: Number.MAX_SAFE_INTEGER,
}

export function sharedEntryText(port: Executor, tenant: string, entry: HistoryEntry): string {
  if (entry.payload.kind !== 'object') return writeEntryText(entry)
  const value = entry.payload.entries.find(item => item.key === 'message')
  if (value?.value.kind !== 'object') return writeEntryText(entry)
  if (entry.payload.entries.some(item => item.key === 'messageBody'))
    throw new TypeError('the entry carries its message and names it too')
  const digest = heldMessage(port, tenant, canonicalText(plainOf(value.value)))
  if (digest === null && entry.kind === 'message.compaction')
    throw new TypeError('the compaction message has no durable custody body')
  if (digest === null) return writeEntryText(entry)
  return writeEntryText({
    ...entry,
    payload: {
      kind: 'object',
      entries: entry.payload.entries.map(item =>
        item.key === 'message'
          ? { key: 'messageBody', value: { kind: 'string', value: digest } }
          : item,
      ),
    },
  })
}

export function heldMessage(port: Executor, tenant: string, payload: string): string | null {
  const digest = blobDigest(payload)
  return heldShared(port, tenant, digest) ? digest : null
}

const BODY_DIGEST = /"messageBody":"([^"]+)"/gu

export function sharedBodyDigests(encoded: string): readonly string[] {
  const digests = new Set<string>()
  for (const match of encoded.matchAll(BODY_DIGEST)) {
    const digest = match[1]
    if (digest !== undefined) digests.add(digest)
  }
  return [...digests]
}

/** The entry with its message in it, wherever the message is kept. */
export const withSharedBody = (port: Executor, tenant: string, entry: HistoryEntry): HistoryEntry =>
  expandedShared(port, tenant, entry) ?? entry

/** The entry with its shared body read in, or null when it names no shared body. */
function expandedShared(port: Executor, tenant: string, entry: HistoryEntry): HistoryEntry | null {
  if (entry.payload.kind !== 'object') return null
  const reference = entry.payload.entries.find(item => item.key === 'messageBody')
  if (reference === undefined) return null
  if (
    reference.value.kind !== 'string' ||
    entry.payload.entries.some(item => item.key === 'message')
  )
    throw new TypeError('the entry is not in the shared-body encoding')
  const body = readSharedBlob(port, tenant, reference.value.value)
  if (body === null) throw new TypeError('the message body of the entry is missing')
  const parsed = readJsonText(body.payload, LIMITS)
  if (parsed.kind !== 'ok') throw new TypeError('the message body of the entry is not strict JSON')
  return {
    ...entry,
    payload: {
      kind: 'object',
      entries: entry.payload.entries.map(item =>
        item.key === 'messageBody' ? { key: 'message', value: parsed.value } : item,
      ),
    },
  }
}

export function readSharedEntry(port: Executor, tenant: string, encoded: string): HistoryEntry {
  return withSharedBody(port, tenant, readEntryText(encoded))
}

/** The entry's text with its shared body read in; an entry that names no shared body keeps its text as stored. */
export function readHistoryEntryText(port: Executor, tenant: string, encoded: string): string {
  if (!encoded.includes('"messageBody"')) return encoded
  const entry = readEntryText(encoded)
  const expanded = expandedShared(port, tenant, entry)
  return expanded === null ? encoded : writeEntryText(expanded)
}

const MESSAGE_KEYS: ReadonlySet<string> = new Set(['message', 'messageBody'])

/** The entry's text without its message, wherever the message is kept. */
export function leanEntryText(encoded: string): string {
  const entry = readEntryText(encoded)
  if (entry.payload.kind !== 'object') return encoded
  const entries = entry.payload.entries.filter(({ key }) => !MESSAGE_KEYS.has(key))
  return writeEntryText({ ...entry, payload: { kind: 'object', entries } })
}

export function viewMessageText(port: Executor, tenant: string, encoded: string): string {
  if (!encoded.startsWith('sha256:')) return encoded
  const body = readSharedBlob(port, tenant, encoded)
  if (body === null) throw new TypeError('the model view message body is missing')
  return body.payload
}
