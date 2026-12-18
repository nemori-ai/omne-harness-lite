import { commandTextBytes } from '@omne-harness/sql-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { blobDigest, canonicalText } from '../src/codec.ts'
import {
  expandContent,
  SHARED_MEDIA,
  splitContent,
  type StoredContent,
} from '../src/shared-content.ts'

const WHOLE = Number.MAX_SAFE_INTEGER

const message = {
  role: 'compaction',
  id: 'msg_abcdefghijklmnopqrstuv',
  blocks: [
    {
      kind: 'text',
      id: 'summary',
      text: 'unique summary body',
      visibility: { toModel: true, toHuman: true },
    },
  ],
  covers: { from: '1', to: '5' },
  retained: [],
  derivation: { owner: 'provider', record: 'r', revision: '1', digest: 'd' },
}

function storeOf(rows: readonly StoredContent[], store = new Map<string, StoredContent>()) {
  for (const row of rows) if (!store.has(row.digest)) store.set(row.digest, row)
  return store
}

const reader = (store: ReadonlyMap<string, StoredContent>) => (digest: string) => {
  const row = store.get(digest)
  if (row === undefined) throw new Error(`missing ${digest}`)
  return row
}

const rootOf = (rows: readonly StoredContent[]): StoredContent => {
  const root = rows.at(-1)
  if (root === undefined) throw new Error('no rows')
  return root
}

it('stores one complete message body for custody, handoff and its outcome without changing their logical content', () => {
  const values = [
    { outcome: { kind: 'completed', message } },
    { candidate: message, source: { transition: { message } } },
    { request: { candidate: message }, decision: { message } },
  ]
  const store = new Map<string, StoredContent>()
  const roots = values.map(value => {
    const original = canonicalText(value)
    const rows = splitContent(original, 'application/json', WHOLE)
    storeOf(rows, store)
    expect(rootOf(rows).payload).not.toContain('unique summary body')
    return { original, root: rootOf(rows) }
  })
  expect([...store.values()].filter(row => row.media !== SHARED_MEDIA)).toEqual([
    {
      digest: blobDigest(canonicalText(message)),
      media: 'application/json',
      size: Buffer.byteLength(canonicalText(message)),
      payload: canonicalText(message),
    },
  ])
  for (const { original, root } of roots) {
    expect(root.digest).toBe(blobDigest(original))
    expect(expandContent(root, reader(store))).toEqual({
      payload: original,
      media: 'application/json',
    })
  }
})

it('keeps a content within the budget that holds no shared node as one plain row', () => {
  const original = canonicalText({ text: 'short' })
  expect(splitContent(original, 'application/json', 4096)).toEqual([
    {
      digest: blobDigest(original),
      media: 'application/json',
      size: Buffer.byteLength(original),
      payload: original,
    },
  ])
  expect(splitContent('not json', 'text/plain', 4096)).toHaveLength(1)
})

it('preserves user-shaped markers and refuses a missing or changed shared body', () => {
  const original = canonicalText({
    message,
    user: { digest: blobDigest('fake'), size: 4, text: 'x', segments: [] },
  })
  const rows = splitContent(original, 'application/json', WHOLE)
  const root = rootOf(rows)
  const store = storeOf(rows)
  expect(() => expandContent(root, reader(new Map()))).toThrow('missing')
  const child = blobDigest(canonicalText(message))
  const changed = canonicalText({ ...message, retained: ['1'] })
  expect(() =>
    expandContent(root, digest =>
      digest === child ? { ...reader(store)(digest), payload: changed } : reader(store)(digest),
    ),
  ).toThrow('differs')
  expect(expandContent(root, reader(store)).payload).toBe(original)
})

it('refuses a row whose digest, size or envelope is not that of its content', () => {
  const original = canonicalText({ text: 'x'.repeat(600) })
  const rows = splitContent(original, 'application/json', 128)
  const root = rootOf(rows)
  const store = storeOf(rows)
  expect(root.media).toBe(SHARED_MEDIA)
  expect(() => expandContent({ ...root, size: root.size + 1 }, reader(store))).toThrow('differs')
  expect(() => expandContent({ ...root, digest: blobDigest('another') }, reader(store))).toThrow(
    'differs',
  )
  expect(() => expandContent({ ...root, payload: '{"format":"other"}' }, reader(store))).toThrow(
    'invalid shared content',
  )
  expect(() => splitContent(root.payload, SHARED_MEDIA, 128)).toThrow('private storage encoding')
})

const leaf = fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 300 }),
  fc.integer(),
  fc.boolean(),
  fc.constant(null),
)
const compactionOf = (text: string) => ({ ...message, blocks: [{ kind: 'text', text }] })
const tree = fc.letrec<{ node: unknown }>(tie => ({
  node: fc.oneof(
    { depthSize: 'small', maxDepth: 4 },
    leaf,
    fc.string({ unit: 'grapheme', maxLength: 300 }).map(compactionOf),
    fc.array(tie('node'), { maxLength: 4 }),
    fc.dictionary(fc.string({ maxLength: 6 }), tie('node'), { maxKeys: 4 }),
  ),
})).node

describe('any content at any budget', () => {
  it('expands to the content it was split from, with its children before it and each child stored once', () => {
    fc.assert(
      fc.property(tree, fc.integer({ min: 64, max: 2000 }), (value, budget) => {
        const original = canonicalText(value)
        const rows = splitContent(original, 'application/json', budget)
        const root = rootOf(rows)
        expect(root.digest).toBe(blobDigest(original))
        expect(root.size).toBe(Buffer.byteLength(original))
        expect(new Set(rows.map(row => row.digest)).size).toBe(rows.length)
        const seen = new Map<string, StoredContent>()
        for (const row of rows) {
          expect(expandContent(row, reader(seen)).payload.length).toBeGreaterThanOrEqual(0)
          seen.set(row.digest, row)
        }
        expect(expandContent(root, reader(seen))).toEqual({
          payload: original,
          media: 'application/json',
        })
      }),
    )
  })

  it('writes no row above the budget but an envelope, whose bytes follow the count of its segments and not the size of the content', () => {
    fc.assert(
      fc.property(tree, fc.integer({ min: 64, max: 2000 }), (value, budget) => {
        for (const row of splitContent(canonicalText(value), 'application/json', budget)) {
          if (row.media !== SHARED_MEDIA) {
            expect(commandTextBytes(row.payload)).toBeLessThanOrEqual(budget)
            continue
          }
          const { segments } = JSON.parse(row.payload) as { segments: readonly unknown[] }
          const inline = Math.min(budget, 4096)
          expect(commandTextBytes(row.payload)).toBeLessThanOrEqual(
            256 + segments.length * (2 * inline + 256),
          )
        }
      }),
    )
  })

  it('stores a long text two contents hold once, whatever each holds around it', () => {
    const text = 'a line of the arguments of one call\n'.repeat(12_000)
    const budget = 64 * 1024
    const bytes = (store: ReadonlyMap<string, StoredContent>) =>
      [...store.values()].reduce((sum, row) => sum + Buffer.byteLength(row.payload), 0)
    const material = canonicalText({ parts: [{ kind: 'tool-arguments', index: 0, text }] })
    const request = canonicalText({ effectiveArguments: text, original: { callId: 'call_1' } })
    const store = storeOf(splitContent(material, 'application/json', budget))
    const held = bytes(store)
    const second = splitContent(request, 'application/json', budget)
    storeOf(second, store)
    expect(held).toBeGreaterThan(text.length)
    expect(bytes(store) - held).toBeLessThan(1024)
    expect(expandContent(rootOf(second), reader(store)).payload).toBe(request)
  })

  it('stores a chunk that repeats once', () => {
    const rows = splitContent('ab'.repeat(4000), 'text/plain', 1002)
    expect(rows).toHaveLength(2)
    expect(expandContent(rootOf(rows), reader(storeOf(rows))).payload).toBe('ab'.repeat(4000))
  })

  it('stores a text of 2 MiB as chunks within the budget and an envelope of a few hundred bytes a chunk', () => {
    const text = Array.from({ length: 150_000 }, (_, at) => `第 ${String(at)} 段 `).join('')
    const original = canonicalText({ role: 'assistant', text })
    expect(Buffer.byteLength(original)).toBeGreaterThan(2 * 1024 * 1024)
    const budget = 256 * 1024
    const rows = splitContent(original, 'application/json', budget)
    const root = rootOf(rows)
    expect(rows.length).toBeGreaterThanOrEqual(Math.ceil(Buffer.byteLength(original) / budget) + 1)
    for (const row of rows.slice(0, -1))
      expect(commandTextBytes(row.payload)).toBeLessThanOrEqual(budget)
    expect(Buffer.byteLength(root.payload)).toBeLessThan(200 * rows.length)
    expect(expandContent(root, reader(storeOf(rows))).payload).toBe(original)
  })
})
